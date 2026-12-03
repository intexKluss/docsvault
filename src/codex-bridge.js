import { randomUUID } from 'node:crypto';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Codex } from '@openai/codex-sdk';
import { buildSystemPrompt } from './system-prompt.js';
import { resolveCodexModel } from './codex-model.js';

var MCP_CWD = resolve(dirname(fileURLToPath(import.meta.url)), '..');
var CODEX_DEBUG = process.env.CODEX_DEBUG === '1' || process.env.CODEX_DEBUG === 'true';
var FAST_MODE_PREFIX = '[SCHNELL] Der Nutzer will eine zügige Antwort. Recherchiere gezielt und vermeide unnötige Tool-Aufrufe, aber kürze nie auf Kosten von Vollständigkeit oder fachlicher Präzision.\n\n';
var THOROUGH_MODE_PREFIX = '[GRÜNDLICH] Recherchiere gründlich. Lies alle nach dem Recherche-Protokoll relevanten Dokumente vollständig. Prüfe Voraussetzungen, Versionshinweise und Konsistenz, bevor du antwortest.\n\n';

export class CodexBridge {
  constructor(vaultRegistry, mcpPort, resolveModel = resolveCodexModel) {
    this.resolveModel = resolveModel;
    this.vaultRegistry = vaultRegistry;

    var noProxy = '127.0.0.1,localhost';
    var existingNoProxy = process.env.NO_PROXY || process.env.no_proxy;
    if (existingNoProxy) {
      noProxy = existingNoProxy + ',' + noProxy;
    }
    this.codexEnv = { ...process.env, NO_PROXY: noProxy, no_proxy: noProxy };

    var mcpServer = { url: `http://127.0.0.1:${mcpPort}/mcp`, required: true };
    var apiToken = (process.env.API_TOKEN || '').trim();
    if (apiToken) {
      mcpServer.bearer_token_env_var = 'API_TOKEN';
      this.codexEnv.API_TOKEN = apiToken;
    }
    this.codexConfig = { features: { shell_tool: false }, mcp_servers: { docsvault_chat: mcpServer } };
  }

  async createSession(toolPrefix) {
    var id = randomUUID();
    var registry = this.vaultRegistry;
    if (toolPrefix) {
      var scopedVault = null;
      for (var vaultIndex = 0; vaultIndex < registry.length; vaultIndex++) {
        if (registry[vaultIndex].toolPrefix === toolPrefix) {
          scopedVault = registry[vaultIndex];
          break;
        }
      }
      if (!scopedVault) {
        throw new Error(`Unknown vault: ${toolPrefix}`);
      }

      registry = [scopedVault];
    }

    var modelSelection = this.modelSelection;
    if (!modelSelection) {
      modelSelection = this.resolveModel();
      this.modelSelection = modelSelection;
    }
    try {
      var selection = await modelSelection;
    } catch (err) {
      if (this.modelSelection === modelSelection) {
        this.modelSelection = null;
      }
      throw err;
    }

    var systemPrompt = buildSystemPrompt(registry);
    var destroyed = false;
    var warmedUp = false;
    var warmingUp = false;
    var activeAbort = null;

    var thread = new Codex({
      codexPathOverride: process.env.CODEX_PATH,
      config: this.codexConfig,
      env: this.codexEnv,
    }).startThread({
      model: selection.model,
      modelReasoningEffort: selection.reasoningEffort,
      // reasoning effort 'minimal' fails while web_search is enabled
      webSearchEnabled: false,
      webSearchMode: 'disabled',
      workingDirectory: MCP_CWD,
      sandboxMode: 'read-only',
      approvalPolicy: 'never',
      skipGitRepoCheck: true,
    });

    var vaultPrefixes = '';
    for (var prefixIndex = 0; prefixIndex < registry.length; prefixIndex++) {
      if (prefixIndex > 0) {
        vaultPrefixes += ',';
      }
      vaultPrefixes += registry[prefixIndex].toolPrefix;
    }
    console.log(`[codex-sdk] session ${id} angelegt, model=${selection.model} (reasoning=${selection.reasoningEffort}), vaults=[${vaultPrefixes}]`);

    return {
      id,

      get destroyed() {
        return destroyed;
      },

      get ready() {
        return warmedUp;
      },

      async warmUp() {
        if (destroyed || warmedUp || warmingUp) {
          return;
        }

        warmingUp = true;
        console.log(`[codex-sdk] warming up session ${id}...`);
        var startTime = Date.now();
        var abort = new AbortController();
        activeAbort = abort;

        try {
          await thread.run(systemPrompt + '\n\nAntworte nur mit: Bereit.', { signal: abort.signal });
          if (destroyed) {
            return;
          }

          warmedUp = true;
          var elapsed = ((Date.now() - startTime) / 1000).toFixed(1);
          console.log(`[codex-sdk] warm-up fertig in ${elapsed}s, thread=${thread.id}`);
        } catch (err) {
          if (abort.signal.aborted) {
            console.log('[codex-sdk] warm-up abgebrochen');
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
        if (destroyed) {
          throw new Error('Session destroyed');
        }

        if (!warmedUp) {
          throw new Error('Session not ready');
        }

        if (typeof content !== 'string' || !content.trim()) {
          throw new Error('Invalid content');
        }

        var modePrefix = FAST_MODE_PREFIX;
        if (mode === 'thorough') {
          modePrefix = THOROUGH_MODE_PREFIX;
        }

        console.log(`[codex-sdk] ${id} frage (mode=${mode}, model=${selection.model}): "${truncate(content, 100)}"`);
        var startTime = Date.now();
        var abort = new AbortController();
        activeAbort = abort;
        var toolRunning = false;
        var currentToolName = null;
        var lastMessage = null;
        var toolCalls = 0;
        var answerChars = 0;
        var errorYielded = false;

        try {
          var { events } = await thread.runStreamed(systemPrompt + '\n\n' + modePrefix + content, { signal: abort.signal });

          for await (var event of events) {
            if (destroyed || abort.signal.aborted) {
              console.log(`[codex-sdk] ${id} schleife abgebrochen (destroyed=${destroyed}, aborted=${abort.signal.aborted}) nach ${toolCalls} tool-calls`);
              break;
            }

            if (CODEX_DEBUG) {
              var eventName = event.type;
              if (event.item?.type) {
                eventName += '/' + event.item.type;
              }
              console.log(`[codex-sdk] ${id} event: ${eventName}`);
            }

            if (event.type === 'item.started' && event.item.type === 'mcp_tool_call') {
              toolRunning = true;
              toolCalls++;
              currentToolName = event.item.tool;
              var toolArgs = '';
              if (event.item.arguments != null) {
                toolArgs = ' args=' + truncate(event.item.arguments, 120);
              }
              console.log(`[codex-sdk] ${id} tool-start #${toolCalls}: ${currentToolName}${toolArgs}`);
              yield { type: 'tool_use', tool: currentToolName, status: 'running' };
            }

            if (event.type === 'item.completed' && event.item.type === 'mcp_tool_call') {
              var toolResult = ' ok';
              if (event.item.error) {
                toolResult = ` FEHLER: ${truncate(event.item.error)}`;
              }
              console.log(`[codex-sdk] ${id} tool-done: ${currentToolName}${toolResult}`);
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
              answerChars += event.item.text.length;
            }

            if (event.type === 'turn.completed' && lastMessage) {
              yield { type: 'chunk', content: lastMessage };
              lastMessage = null;
            }

            if (event.type === 'error') {
              if (/^Reconnecting\.\.\. \d+\/\d+/.test(event.message)) {
                console.log(`[codex-sdk] ${id} ${truncate(event.message)}`);
                continue;
              }

              if (event.message.includes('waiting for network')) {
                console.error(`[codex-sdk] ${id} keine verbindung zur ki: ${truncate(event.message)}`);
                abort.abort();
                yield { type: 'error', message: 'Der KI-Dienst ist gerade nicht erreichbar. Bitte versuche es später erneut.' };
                return;
              }

              console.error(`[codex-sdk] ${id} error-event: ${truncate(event.message)}`);
              errorYielded = true;
              yield buildErrorEvent(event.message, 'Fehler bei der Verarbeitung. Bitte versuche es erneut.');
            }

            if (event.type === 'turn.failed') {
              console.error(`[codex-sdk] ${id} turn.failed: ${truncate(event.error.message)}`);
              if (errorYielded) {
                continue;
              }

              errorYielded = true;
              yield buildErrorEvent(event.error.message, 'Anfrage fehlgeschlagen. Bitte versuche es erneut.');
            }
          }

          if (toolRunning) {
            yield { type: 'tool_use', tool: currentToolName, status: 'done' };
          }
          var elapsed = ((Date.now() - startTime) / 1000).toFixed(1);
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
            yield buildErrorEvent(err.message, 'Fehler bei der Verarbeitung. Bitte versuche es erneut.');
          }
        } finally {
          activeAbort = null;
        }
      },

      async destroy() {
        if (activeAbort) {
          activeAbort.abort();
        }
        destroyed = true;
        warmedUp = false;
        console.log(`[codex-sdk] session ${id} destroyed`);
      },
    };
  }
}

function truncate(value, maxLength = 300) {
  var text = value;
  if (typeof value !== 'string') {
    text = JSON.stringify(value);
  }
  if (!text) {
    return '';
  }

  if (text.length > maxLength) {
    return text.slice(0, maxLength) + '…';
  }

  return text;
}

function buildErrorEvent(message, fallbackMessage) {
  if (!/usage limit|rate limit|quota|hit your[\s\S]*limit|Upgrade to Plus/i.test(message)) {
    return { type: 'error', message: fallbackMessage };
  }

  var limitMessage = 'Das KI-Kontingent ist aufgebraucht (Codex Usage-Limit).';
  var resetMatch = message.match(/try again at ([^."]+)/i);
  if (resetMatch) {
    limitMessage += ` Neue Anfragen erst wieder ab ${resetMatch[1].trim()}.`;
  }
  return { type: 'error', kind: 'limit', message: limitMessage };
}
