import { randomUUID } from 'node:crypto';
import { Codex } from '@openai/codex-sdk';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildSystemPrompt } from './system-prompt.js';
import { resolveCodexModel } from './codex-model.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);

const MCP_CWD = resolve(__dirname, '..');

// ausführliches session-logging fürs debugging. CODEX_DEBUG=1 schaltet zusätzlich
// jedes roh-event frei (sehr gesprächig), sonst nur tool-calls, modell und fehler.
const CODEX_DEBUG = process.env.CODEX_DEBUG === '1' || process.env.CODEX_DEBUG === 'true';

// langen text fürs log kappen, damit eine zeile lesbar bleibt
function truncate(v, n = 300) {
  const s = typeof v === 'string' ? v : JSON.stringify(v);
  return s && s.length > n ? s.slice(0, n) + '…' : (s || '');
}

// tool-argumente knapp anzeigen. je nach sdk-version liegen sie unter
// arguments/input/args, drum defensiv lesen statt auf ein feld zu wetten.
function previewToolArgs(item) {
  const raw = item?.arguments ?? item?.input ?? item?.args;
  if (raw == null) return '';
  return ' args=' + truncate(raw, 120);
}

// erkennt das codex usage/rate-limit und macht daraus eine klare deutsche meldung
// mit reset-zeit, statt es als generisches "nochmal versuchen" zu tarnen.
function rateLimitNotice(raw) {
  const text = typeof raw === 'string' ? raw : (raw && raw.message) || (raw ? JSON.stringify(raw) : '');
  if (!/usage limit|rate limit|quota|hit your[\s\S]*limit|Upgrade to Plus/i.test(text)) return null;
  const m = text.match(/try again at ([^."]+)/i);
  return `Das KI-Kontingent ist aufgebraucht (Codex Usage-Limit).${m ? ` Neue Anfragen erst wieder ab ${m[1].trim()}.` : ''}`;
}

export class CodexBridge {
  constructor(vaultRegistry, mcpPort, resolveModel = resolveCodexModel) {
    this.resolveModel = resolveModel;
    this.vaultRegistry = (vaultRegistry || []).filter(
      v => v && typeof v.toolPrefix === 'string' && v.toolPrefix.length > 0
    );
    var noProxy = '127.0.0.1,localhost';
    var existingNoProxy = process.env.NO_PROXY || process.env.no_proxy;
    if (existingNoProxy) noProxy = existingNoProxy + ',' + noProxy;
    this.codexEnv = { ...process.env, NO_PROXY: noProxy, no_proxy: noProxy };
    var mcpServer = { url: `http://127.0.0.1:${mcpPort}/mcp`, required: true };
    var apiToken = (process.env.API_TOKEN || '').trim();
    if (apiToken) {
      mcpServer.bearer_token_env_var = 'API_TOKEN';
      this.codexEnv.API_TOKEN = apiToken;
    }
    this.codexConfig = { mcp_servers: { docsvault_chat: mcpServer } };
  }

  async createSession(toolPrefix) {
    const id = randomUUID();
    let registry = this.vaultRegistry;
    if (toolPrefix) {
      const scoped = registry.find(v => v.toolPrefix === toolPrefix);
      if (!scoped) throw new Error(`Unknown vault: ${toolPrefix}`);
      registry = [scoped];
    }
    var modelSelection = this.modelSelection;
    if (!modelSelection) {
      modelSelection = this.resolveModel();
      this.modelSelection = modelSelection;
    }
    try {
      var selection = await modelSelection;
    } catch (error) {
      if (this.modelSelection === modelSelection) this.modelSelection = null;
      throw error;
    }
    const systemPrompt = buildSystemPrompt(registry);
    let destroyed = false;
    let warmedUp = false;
    let warmingUp = false;
    let activeAbort = null;
    let codex = new Codex({
      codexPathOverride: process.env.CODEX_PATH,
      config: this.codexConfig,
      env: this.codexEnv,
    });
    var model = selection.model;
    var reasoningEffort = selection.reasoningEffort;
    let thread = codex.startThread({
      model,
      modelReasoningEffort: reasoningEffort,
      // docsvault sucht nur in den otris-mcp-tools, kein web. ausschalten, sonst
      // bricht reasoning-effort 'minimal' (web_search ist mit minimal inkompatibel).
      webSearchEnabled: false,
      webSearchMode: 'disabled',
      workingDirectory: MCP_CWD,
      sandboxMode: 'read-only',
      approvalPolicy: 'never',
      skipGitRepoCheck: true,
    });
    console.log(`[codex-sdk] session ${id} angelegt, model=${model} (reasoning=${reasoningEffort}), vaults=[${registry.map(v => v.toolPrefix).join(',')}]`);

    return {
      id,
      get destroyed() { return destroyed; },
      get ready() { return warmedUp; },

      async warmUp() {
        if (destroyed || warmedUp || warmingUp) return;
        warmingUp = true;

        console.log(`[codex-sdk] warming up session ${id}...`);
        const startTime = Date.now();

        const abort = new AbortController();
        activeAbort = abort;

        try {
          await thread.run(systemPrompt + '\n\nAntworte nur mit: Bereit.', {
            signal: abort.signal,
          });
          if (destroyed) return;
          warmedUp = true;
          const elapsed = ((Date.now() - startTime) / 1000).toFixed(1);
          console.log(`[codex-sdk] warm-up fertig in ${elapsed}s, thread=${thread.id}`);
        } catch (err) {
          if (abort.signal.aborted) {
            console.log(`[codex-sdk] warm-up abgebrochen`);
            return;
          }
          console.error(`[codex-sdk] ${id} warm-up error: ${err.message}`);
          throw err;
        } finally {
          activeAbort = null;
          warmingUp = false;
        }
      },

      async *send(content, mode) {
        if (destroyed) throw new Error('Session destroyed');
        if (!warmedUp) throw new Error('Session not ready');
        if (typeof content !== 'string' || !content.trim()) throw new Error('Invalid content');

        var modePrefix = '[SCHNELL] Der Nutzer will eine zügige Antwort. Recherchiere gezielt und vermeide unnötige Tool-Aufrufe, aber kürze nie auf Kosten von Vollständigkeit oder fachlicher Präzision.\n\n';
        if (mode === 'thorough') {
          modePrefix = '[GRÜNDLICH] Recherchiere gründlich. Lies alle nach dem Recherche-Protokoll relevanten Dokumente vollständig. Prüfe Voraussetzungen, Versionshinweise und Konsistenz, bevor du antwortest.\n\n';
        }

        var fullPrompt = systemPrompt + '\n\n' + modePrefix + content;

        console.log(`[codex-sdk] ${id} frage (mode=${mode}, model=${model}): "${truncate(content, 100)}"`);
        const startTime = Date.now();

        const abort = new AbortController();
        activeAbort = abort;
        let toolRunning = false;
        let currentToolName = null;
        let lastMessage = null;
        let toolCalls = 0;
        let answerChars = 0;
        let errorYielded = false;

        try {
          const { events } = await thread.runStreamed(fullPrompt, {
            signal: abort.signal,
          });

          for await (const event of events) {
            if (destroyed || abort.signal.aborted) {
              console.log(`[codex-sdk] ${id} schleife abgebrochen (destroyed=${destroyed}, aborted=${abort.signal.aborted}) nach ${toolCalls} tool-calls`);
              break;
            }

            // roh-event-trace nur mit CODEX_DEBUG, sonst zu gesprächig
            if (CODEX_DEBUG) {
              console.log(`[codex-sdk] ${id} event: ${event.type}${event.item?.type ? '/' + event.item.type : ''}`);
            }

            if (event.type === 'item.started' && event.item.type === 'mcp_tool_call') {
              toolRunning = true;
              toolCalls++;
              currentToolName = event.item.tool || 'unknown';
              console.log(`[codex-sdk] ${id} tool-start #${toolCalls}: ${currentToolName}${previewToolArgs(event.item)}`);
              yield { type: 'tool_use', tool: currentToolName, status: 'running' };
            }

            if (event.type === 'item.completed' && event.item.type === 'mcp_tool_call') {
              const toolErr = event.item.error || event.item.is_error;
              console.log(`[codex-sdk] ${id} tool-done: ${currentToolName}` + (toolErr ? ` FEHLER: ${truncate(toolErr)}` : ' ok'));
              if (toolRunning) {
                yield { type: 'tool_use', tool: currentToolName, status: 'done' };
                toolRunning = false;
              }
            }

            if (event.type === 'item.completed' && event.item.type === 'agent_message') {
              if (toolRunning) {
                yield { type: 'tool_use', tool: currentToolName, status: 'done' };
                toolRunning = false;
              }
              lastMessage = event.item.text;
              answerChars += (event.item.text || '').length;
            }

            if (event.type === 'turn.completed') {
              if (lastMessage) {
                yield { type: 'chunk', content: lastMessage };
                lastMessage = null;
              }
            }

            if (event.type === 'error' && /^Reconnecting\.\.\. \d+\/\d+/.test(event.message || '')) {
              console.log(`[codex] ${id} ${truncate(event.message)}`);
              continue;
            }

            if (event.type === 'error' && (event.message || '').includes('waiting for network')) {
              console.error(`[codex] ${id} keine verbindung zur ki: ${truncate(event.message)}`);
              abort.abort();
              yield { type: 'error', message: 'Der KI-Dienst ist gerade nicht erreichbar. Bitte versuche es später erneut.' };
              return;
            }

            if (event.type === 'error') {
              console.error(`[codex] ${id} error-event:`, truncate(event.message || event));
              const limit = rateLimitNotice(event.message || event);
              errorYielded = true;
              yield limit
                ? { type: 'error', kind: 'limit', message: limit }
                : { type: 'error', message: 'Fehler bei der Verarbeitung. Bitte versuche es erneut.' };
            }

            if (event.type === 'turn.failed') {
              console.error(`[codex] ${id} turn.failed:`, truncate(event.error?.message || event.error || event));
              if (errorYielded) continue;
              const limit = rateLimitNotice(event.error?.message || event.error || event);
              errorYielded = true;
              yield limit
                ? { type: 'error', kind: 'limit', message: limit }
                : { type: 'error', message: 'Anfrage fehlgeschlagen. Bitte versuche es erneut.' };
            }
          }

          if (toolRunning) {
            yield { type: 'tool_use', tool: currentToolName, status: 'done' };
          }

          const elapsed = ((Date.now() - startTime) / 1000).toFixed(1);
          console.log(`[codex-sdk] ${id} fertig in ${elapsed}s, ${toolCalls} tool-calls, ${answerChars} antwort-zeichen`);

          yield { type: 'done' };
        } catch (err) {
          if (toolRunning) {
            yield { type: 'tool_use', tool: currentToolName, status: 'done' };
          }
          if (abort.signal.aborted) {
            console.log(`[codex-sdk] ${id} query abgebrochen nach ${toolCalls} tool-calls`);
            return;
          }
          console.error(`[codex-sdk] ${id} error nach ${toolCalls} tool-calls: ${err.message}`);
          if (!errorYielded) {
            const limit = rateLimitNotice(err && err.message);
            yield limit
              ? { type: 'error', kind: 'limit', message: limit }
              : { type: 'error', message: 'Fehler bei der Verarbeitung. Bitte versuche es erneut.' };
          }
        } finally {
          activeAbort = null;
          if (destroyed) {
            thread = null;
            codex = null;
          }
        }
      },

      async destroy() {
        if (activeAbort) {
          activeAbort.abort();
        }
        destroyed = true;
        warmedUp = false;
        console.log(`[codex-sdk] session ${id} destroyed`);
      }
    };
  }
}
