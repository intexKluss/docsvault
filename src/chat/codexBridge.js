import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { readIntEnv } from '../http/env.js';
import { AppServer } from './appServer.js';
import { formatBurnRate, formatResetTime } from './codexUsage.js';
import { buildSystemPrompt } from './systemPrompt.js';

var require = createRequire(import.meta.url);
var PACKAGE_VERSION = require('../../package.json').version;
var PROJECT_ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
var CODEX_DEBUG = process.env.CODEX_DEBUG === '1' || process.env.CODEX_DEBUG === 'true';
var DEFAULT_MODEL = 'gpt-6.2-sol';
var MCP_SERVER_NAME = 'docsvault_chat';
var REQUEST_TIMEOUT_MS = 30000;
var THREAD_TIMEOUT_MS = 60000;
var RESTART_DELAYS_MS = [1000, 2000, 5000, 10000, 30000];
var DISABLED_FEATURES = ['shell_tool', 'unified_exec', 'view_image', 'multi_agent', 'goals', 'image_generation', 'apps', 'plugins', 'browser_use', 'computer_use', 'tool_suggest'];
var FAST_MODE_PREFIX = '[SCHNELL] Der Nutzer will eine zügige Antwort. Recherchiere gezielt und vermeide unnötige Toolaufrufe, aber kürze nie auf Kosten von Vollständigkeit oder fachlicher Präzision.\n\n';
var THOROUGH_MODE_PREFIX = '[GRÜNDLICH] Recherchiere gründlich. Lies alle nach dem Rechercheprotokoll relevanten Dokumente vollständig. Prüfe Voraussetzungen, Versionshinweise und Konsistenz, bevor du antwortest.\n\n';
var STARTING_MESSAGE = 'Die KI startet gerade.';
var RESTARTING_MESSAGE = 'Die KI wird neu gestartet. Bitte warte einen Moment.';
var NOT_READY_MESSAGE = 'Die KI ist gerade nicht bereit. Bitte versuche es gleich noch einmal.';
var LOGIN_MESSAGE = 'Die Anmeldung für den KI Chat fehlt oder ist abgelaufen. Bitte informiere einen Administrator.';
export var RESTART_TURN_MESSAGE = 'Die KI wurde neu gestartet, die laufende Antwort ist verloren. Bitte frag noch einmal.';
var DOCS_UNREACHABLE_MESSAGE = 'Die KI erreicht die Doku gerade nicht. Bitte versuche es gleich noch einmal.';
var UNREACHABLE_MESSAGE = 'Der KI Dienst ist gerade nicht erreichbar. Bitte versuche es später erneut.';
var GENERIC_MESSAGE = 'Fehler bei der Verarbeitung. Bitte versuche es erneut.';
var STEER_FAILED_MESSAGE = 'Die Nachricht ließ sich nicht an die laufende Antwort anhängen. Bitte sende sie noch einmal.';
var INTERRUPT_FAILED_MESSAGE = 'Die Antwort ließ sich nicht abbrechen. Bitte versuche es noch einmal.';
var LIMIT_MESSAGE = 'Das KI Kontingent ist aufgebraucht.';
var TURN_ERROR_MESSAGES = {
  unauthorized: LOGIN_MESSAGE,
  httpConnectionFailed: UNREACHABLE_MESSAGE,
  responseStreamConnectionFailed: UNREACHABLE_MESSAGE,
  responseStreamDisconnected: UNREACHABLE_MESSAGE,
  responseTooManyFailedAttempts: UNREACHABLE_MESSAGE,
  contextWindowExceeded: 'Der Chat ist zu lang geworden. Starte bitte einen neuen Chat.',
  serverOverloaded: 'Die KI ist gerade überlastet. Bitte versuche es gleich noch einmal.',
};

export class CodexBridge {
  #vaultRegistry;
  #spawnProcess;
  #restartDelaysMs;
  #model;
  #command;
  #args;
  #env;
  #apiToken;
  #port = null;
  #server = null;
  #launching = null;
  #restartTimer = null;
  #restartCount = 0;
  #state = { state: 'starting', message: STARTING_MESSAGE };
  #rateLimits = null;
  #burnRate = null;
  #listeners = [];
  #loadedThreads = new Set();
  #activeTurns = new Map();
  #turnErrors = new Map();
  #mcpFailedThreads = new Set();
  #foreignConfigLogged = false;

  constructor(vaultRegistry, options = {}) {
    this.#vaultRegistry = vaultRegistry;
    this.#spawnProcess = options.spawnProcess;
    this.#restartDelaysMs = options.restartDelaysMs || RESTART_DELAYS_MS;
    this.#model = process.env.CODEX_MODEL || DEFAULT_MODEL;

    var appServerArgs = ['app-server', '--listen', 'stdio://', '-c', 'web_search="disabled"', '-c', 'model_auto_compact_token_limit=' + readIntEnv('CODEX_AUTO_COMPACT_TOKENS', 400000)];
    for (var featureIndex = 0; featureIndex < DISABLED_FEATURES.length; featureIndex++) {
      appServerArgs.push('--disable', DISABLED_FEATURES[featureIndex]);
    }
    this.#command = process.execPath;
    this.#args = [require.resolve('@openai/codex/bin/codex.js')].concat(appServerArgs);
    if (process.env.CODEX_PATH) {
      this.#command = process.env.CODEX_PATH;
      this.#args = appServerArgs;
    }

    var noProxy = '127.0.0.1,localhost';
    var existingNoProxy = process.env.NO_PROXY || process.env.no_proxy;
    if (existingNoProxy) {
      noProxy = existingNoProxy + ',' + noProxy;
    }
    this.#env = { ...process.env, NO_PROXY: noProxy, no_proxy: noProxy };
    this.#apiToken = (process.env.API_TOKEN || '').trim();
    if (this.#apiToken) {
      this.#env.API_TOKEN = this.#apiToken;
    }
  }

  start(port) {
    this.#port = port;
    return this.#launch();
  }

  stop() {
    clearTimeout(this.#restartTimer);
    this.#restartTimer = null;
    var server = this.#server;
    this.#server = null;
    if (!server) {
      return Promise.resolve();
    }

    return server.stop();
  }

  get status() {
    return this.#state;
  }

  get burnRate() {
    return this.#burnRate;
  }

  onEvent(listener) {
    this.#listeners.push(listener);
  }

  async ensureThread(chat) {
    if (this.#state.state === 'error' && !this.#launching) {
      console.log('[codex] checking the codex login again');
      this.#launch();
    }
    await this.#waitForReady();
    if (chat.threadId && this.#loadedThreads.has(chat.threadId)) {
      return chat.threadId;
    }

    var chatVaults = [];
    for (var vaultIndex = 0; vaultIndex < this.#vaultRegistry.length; vaultIndex++) {
      if (this.#vaultRegistry[vaultIndex].toolPrefix === chat.vault) {
        chatVaults.push(this.#vaultRegistry[vaultIndex]);
      }
    }
    var mcpServer = { url: 'http://127.0.0.1:' + this.#port + '/mcp/chat/' + chat.mcpToken, required: true };
    if (this.#apiToken) {
      mcpServer.bearer_token_env_var = 'API_TOKEN';
    }
    var threadParams = {
      model: this.#model,
      cwd: PROJECT_ROOT,
      approvalPolicy: 'on-request',
      approvalsReviewer: 'user',
      sandbox: 'read-only',
      developerInstructions: buildSystemPrompt(chatVaults),
      config: { mcp_servers: { [MCP_SERVER_NAME]: mcpServer } },
    };

    var loaded = null;
    if (chat.threadId) {
      try {
        loaded = await this.#request('thread/resume', { threadId: chat.threadId, excludeTurns: true, ...threadParams }, THREAD_TIMEOUT_MS);
      } catch (err) {
        if (!err.message.includes('no rollout found')) {
          throw describeThreadError(err);
        }
        console.warn(`[codex] thread ${chat.threadId} has no rollout, starting a new thread`);
      }
    }
    if (!loaded) {
      try {
        loaded = await this.#request('thread/start', threadParams, THREAD_TIMEOUT_MS);
      } catch (err) {
        throw describeThreadError(err);
      }
    }

    var threadId = loaded.thread.id;
    this.#loadedThreads.add(threadId);
    console.log(`[codex] thread ${threadId} loaded for chat ${chat.id}`);
    if (loaded.instructionSources.length > 0) {
      this.#warnForeignConfig(loaded.instructionSources[0]);
    }
    return threadId;
  }

  async startTurn(threadId, { clientMessageId, text, mode, attachments, changedFiles }) {
    var modePrefix = THOROUGH_MODE_PREFIX;
    var effort = 'high';
    if (mode === 'fast') {
      modePrefix = FAST_MODE_PREFIX;
      effort = 'low';
    }

    var turnParams = {
      threadId,
      clientUserMessageId: clientMessageId,
      input: buildInput(modePrefix + text, attachments, changedFiles),
      model: this.#model,
      effort,
      summary: 'auto',
    };
    try {
      var started = await this.#request('turn/start', turnParams, REQUEST_TIMEOUT_MS);
    } catch (err) {
      console.error(`[codex] thread ${threadId} turn/start failed: ${err.message}`);
      throw new Error(GENERIC_MESSAGE, { cause: err });
    }
    return started.turn.id;
  }

  async steerTurn(threadId, turnId, { clientMessageId, text, attachments, changedFiles }) {
    var steerParams = {
      threadId,
      expectedTurnId: turnId,
      clientUserMessageId: clientMessageId,
      input: buildInput(text, attachments, changedFiles),
    };
    try {
      var steered = await this.#request('turn/steer', steerParams, REQUEST_TIMEOUT_MS);
    } catch (err) {
      console.warn(`[codex] thread ${threadId} turn/steer failed: ${err.message}`);
      var steerError = new Error(STEER_FAILED_MESSAGE, { cause: err });
      steerError.stillActive = this.#activeTurns.get(threadId) === turnId;
      throw steerError;
    }
    return steered.turnId;
  }

  async interruptTurn(threadId, turnId) {
    try {
      await this.#request('turn/interrupt', { threadId, turnId }, REQUEST_TIMEOUT_MS);
    } catch (err) {
      console.warn(`[codex] thread ${threadId} turn/interrupt failed: ${err.message}`);
      var interruptError = new Error(INTERRUPT_FAILED_MESSAGE, { cause: err });
      interruptError.stillActive = this.#activeTurns.get(threadId) === turnId;
      throw interruptError;
    }
  }

  async unloadThread(threadId) {
    if (!this.#loadedThreads.has(threadId)) {
      return;
    }

    this.#loadedThreads.delete(threadId);
    await this.#request('thread/unsubscribe', { threadId }, REQUEST_TIMEOUT_MS);
  }

  async deleteThread(threadId) {
    this.#loadedThreads.delete(threadId);
    await this.#request('thread/delete', { threadId }, REQUEST_TIMEOUT_MS);
  }

  #launch() {
    var bridge = this;
    var server = new AppServer({ command: this.#command, args: this.#args, env: this.#env, spawnProcess: this.#spawnProcess });
    this.#server = server;
    server.onNotification(function (method, params) {
      bridge.#handleNotification(method, params);
    });
    server.onServerRequest(function (method, params) {
      return bridge.#answerServerRequest(method, params);
    });
    server.onExit(function (code, signal) {
      bridge.#handleExit(server, code, signal);
    });
    server.start();

    var launching = this.#handshake(server).finally(function () {
      if (bridge.#launching === launching) {
        bridge.#launching = null;
      }
    });
    this.#launching = launching;
    return launching;
  }

  async #handshake(server) {
    try {
      await server.request('initialize', { clientInfo: { name: 'docsvault', title: 'docsvault', version: PACKAGE_VERSION }, capabilities: { experimentalApi: false, requestAttestation: false } }, REQUEST_TIMEOUT_MS);
      server.notify('initialized');
      var accountInfo = await server.request('account/read', { refreshToken: false }, REQUEST_TIMEOUT_MS);
    } catch (err) {
      if (server === this.#server) {
        console.error(`[codex] handshake failed: ${err.message}`);
        server.stop();
      }
      return;
    }
    if (server !== this.#server) {
      return;
    }

    if (!accountInfo.account && accountInfo.requiresOpenaiAuth) {
      console.error('[codex] no codex login in this CODEX_HOME, the chat stays off until codex login ran');
      this.#server = null;
      server.stop();
      this.#setStatus('error', LOGIN_MESSAGE);
      return;
    }

    try {
      var limits = await server.request('account/rateLimits/read', undefined, REQUEST_TIMEOUT_MS);
      this.#updateRateLimits(limits.rateLimits);
    } catch (err) {
      console.warn(`[codex] rate limits unavailable: ${err.message}`);
    }
    if (server !== this.#server) {
      return;
    }

    console.log('[codex] app-server ready');
    this.#restartCount = 0;
    this.#setStatus('ready', '');
  }

  #handleNotification(method, params) {
    switch (method) {
      case 'turn/started':
        this.#activeTurns.set(params.threadId, params.turn.id);
        console.log(`[codex] thread ${params.threadId} turn ${params.turn.id} started`);
        this.#emit({ type: 'turnStarted', threadId: params.threadId, turnId: params.turn.id });
        return;

      case 'item/started':
        var startedItem = normalizeItem(params.item);
        if (!startedItem) {
          logIgnored(method, params);
          return;
        }

        this.#emit({ type: 'itemStarted', threadId: params.threadId, turnId: params.turnId, item: startedItem });
        return;

      case 'item/agentMessage/delta':
        this.#emit({ type: 'itemDelta', threadId: params.threadId, turnId: params.turnId, itemId: params.itemId, kind: 'agentText', delta: params.delta, part: 0 });
        return;

      case 'item/reasoning/summaryTextDelta':
        this.#emit({ type: 'itemDelta', threadId: params.threadId, turnId: params.turnId, itemId: params.itemId, kind: 'reasoning', delta: params.delta, part: params.summaryIndex });
        return;

      case 'item/mcpToolCall/progress':
        this.#emit({ type: 'toolProgress', threadId: params.threadId, turnId: params.turnId, itemId: params.itemId, message: params.message });
        return;

      case 'item/completed':
        var completedItem = normalizeItem(params.item);
        if (!completedItem) {
          if (params.item.type !== 'userMessage') {
            console.warn(`[codex] thread ${params.threadId} ignored item ${params.item.type}`);
          }
          return;
        }

        if (completedItem.kind === 'tool') {
          console.log(`[codex] thread ${params.threadId} tool ${completedItem.server}/${completedItem.tool} ${completedItem.status} in ${completedItem.durationMs} ms`);
        }
        this.#emit({ type: 'itemCompleted', threadId: params.threadId, turnId: params.turnId, item: completedItem });
        return;

      case 'thread/tokenUsage/updated':
        this.#emit({ type: 'contextUsage', threadId: params.threadId, turnId: params.turnId, usedTokens: params.tokenUsage.last.totalTokens, windowTokens: params.tokenUsage.modelContextWindow });
        return;

      case 'error':
        if (params.willRetry) {
          console.log(`[codex] thread ${params.threadId} retrying: ${params.error.message.slice(0, 300)}`);
          return;
        }

        console.error(`[codex] thread ${params.threadId} turn ${params.turnId} error: ${params.error.message.slice(0, 300)}`);
        if (!this.#turnErrors.has(params.turnId)) {
          this.#turnErrors.set(params.turnId, params.error);
        }
        return;

      case 'turn/completed':
        this.#completeTurn(params.threadId, params.turn);
        return;

      case 'account/rateLimits/updated':
        this.#updateRateLimits(params.rateLimits);
        return;

      case 'mcpServer/startupStatus/updated':
        if (params.name !== MCP_SERVER_NAME) {
          this.#warnForeignConfig('the MCP server ' + params.name);
          return;
        }

        if (params.status === 'failed') {
          console.error(`[codex] thread ${params.threadId} ${MCP_SERVER_NAME} failed: ${params.error}`);
          this.#mcpFailedThreads.add(params.threadId);
        }
        return;

      case 'thread/compacted':
      case 'warning':
      case 'configWarning':
      case 'deprecationNotice':
      case 'model/rerouted':
        console.warn(`[codex] ${method}: ${JSON.stringify(params).slice(0, 500)}`);
        return;

      default:
        logIgnored(method, params);
    }
  }

  #completeTurn(threadId, turn) {
    if (this.#activeTurns.get(threadId) === turn.id) {
      this.#activeTurns.delete(threadId);
    }
    var turnError = this.#turnErrors.get(turn.id) || turn.error;
    this.#turnErrors.delete(turn.id);
    var mcpFailed = this.#mcpFailedThreads.has(threadId);
    this.#mcpFailedThreads.delete(threadId);

    var error = null;
    if (turn.status === 'failed' && mcpFailed) {
      error = { message: DOCS_UNREACHABLE_MESSAGE };
    } else if (turn.status === 'failed' && turnError) {
      error = describeTurnError(turnError, this.#rateLimits);
    } else if (turn.status === 'failed') {
      error = { message: GENERIC_MESSAGE };
    }

    console.log(`[codex] thread ${threadId} turn ${turn.id} ${turn.status} in ${turn.durationMs} ms`);
    this.#emit({ type: 'turnCompleted', threadId, turnId: turn.id, status: turn.status, durationMs: turn.durationMs, error });
  }

  #answerServerRequest(method, params) {
    if (method === 'mcpServer/elicitation/request' && params.serverName === MCP_SERVER_NAME && params._meta?.codex_approval_kind === 'mcp_tool_call') {
      console.log(`[codex] thread ${params.threadId} approved: ${params.message}`);
      return { action: 'accept', content: null, _meta: null };
    }

    if (method === 'mcpServer/elicitation/request') {
      console.warn(`[codex] thread ${params.threadId} declined elicitation from ${params.serverName}: ${params.message}`);
      return { action: 'decline', content: null, _meta: null };
    }

    if (method === 'item/commandExecution/requestApproval' || method === 'item/fileChange/requestApproval') {
      console.warn(`[codex] thread ${params.threadId} declined ${method}`);
      return { decision: 'decline' };
    }

    console.warn(`[codex] unsupported server request ${method}`);
    return null;
  }

  #handleExit(server, code, signal) {
    if (server !== this.#server) {
      return;
    }

    this.#server = null;
    console.error(`[codex] app-server exited unexpectedly (code ${code}, signal ${signal})`);
    var activeTurns = this.#activeTurns;
    this.#activeTurns = new Map();
    for (var [threadId, turnId] of activeTurns) {
      this.#emit({ type: 'turnCompleted', threadId, turnId, status: 'failed', durationMs: null, error: { message: RESTART_TURN_MESSAGE } });
    }
    this.#loadedThreads.clear();
    this.#turnErrors.clear();
    this.#mcpFailedThreads.clear();

    var bridge = this;
    var delayMs = this.#restartDelaysMs[Math.min(this.#restartCount, this.#restartDelaysMs.length - 1)];
    this.#restartCount++;
    this.#setStatus('restarting', RESTARTING_MESSAGE);
    console.log(`[codex] restarting the app-server in ${delayMs} ms`);
    this.#restartTimer = setTimeout(function () {
      bridge.#restartTimer = null;
      bridge.#launch();
    }, delayMs);
  }

  async #waitForReady() {
    if (this.#launching) {
      await this.#launching;
    }
    if (this.#server && this.#state.state === 'ready') {
      return;
    }

    throw new Error(this.#state.message || NOT_READY_MESSAGE);
  }

  async #request(method, params, timeoutMs) {
    await this.#waitForReady();
    return this.#server.request(method, params, timeoutMs);
  }

  #updateRateLimits(snapshot) {
    var rateLimits = { primary: snapshot.primary, secondary: snapshot.secondary };
    if (this.#rateLimits && !rateLimits.primary) {
      rateLimits.primary = this.#rateLimits.primary;
    }
    if (this.#rateLimits && !rateLimits.secondary) {
      rateLimits.secondary = this.#rateLimits.secondary;
    }
    this.#rateLimits = rateLimits;

    var burnRate = formatBurnRate(rateLimits);
    if (this.#burnRate && this.#burnRate.remaining === burnRate.remaining && this.#burnRate.title === burnRate.title) {
      return;
    }

    this.#burnRate = burnRate;
    this.#emit({ type: 'burnRate', remaining: burnRate.remaining, title: burnRate.title });
  }

  #setStatus(state, message) {
    if (this.#state.state === state && this.#state.message === message) {
      return;
    }

    this.#state = { state, message };
    this.#emit({ type: 'status', state, message });
  }

  #warnForeignConfig(source) {
    if (this.#foreignConfigLogged) {
      return;
    }

    this.#foreignConfigLogged = true;
    console.warn(`[codex] chat threads load ${source} from the codex config, give docsvault its own CODEX_HOME (docs/architecture.md, Chat Backend)`);
  }

  #emit(event) {
    for (var listenerIndex = 0; listenerIndex < this.#listeners.length; listenerIndex++) {
      this.#listeners[listenerIndex](event);
    }
  }
}

function describeThreadError(err) {
  console.error(`[codex] ${err.message}`);
  if (err.message.includes('required MCP servers failed to initialize')) {
    return new Error(DOCS_UNREACHABLE_MESSAGE, { cause: err });
  }

  return new Error(GENERIC_MESSAGE, { cause: err });
}

function buildInput(text, attachments, changedFiles) {
  var fullText = text;
  var images = [];
  if (attachments.length > 0) {
    fullText += '\n\nAngehängt (im Arbeitsordner): ';
    for (var attachmentIndex = 0; attachmentIndex < attachments.length; attachmentIndex++) {
      var attachment = attachments[attachmentIndex];
      if (attachmentIndex > 0) {
        fullText += ', ';
      }
      fullText += attachment.path;
      if (attachment.isImage) {
        fullText += ' (als Bild beigefügt)';
        images.push({ type: 'localImage', path: attachment.absPath });
      }
    }
  }

  if (changedFiles.length > 0) {
    fullText += '\n\nDer Nutzer hat seit deiner letzten Antwort diese Dateien geändert: ';
    for (var fileIndex = 0; fileIndex < changedFiles.length; fileIndex++) {
      if (fileIndex > 0) {
        fullText += ', ';
      }
      fullText += changedFiles[fileIndex];
    }
  }

  return [{ type: 'text', text: fullText, text_elements: [] }].concat(images);
}

function normalizeItem(item) {
  if (item.type === 'agentMessage') {
    return { id: item.id, kind: 'agentText', phase: item.phase, text: item.text };
  }

  if (item.type === 'reasoning') {
    var summaryText = '';
    for (var summaryIndex = 0; summaryIndex < item.summary.length; summaryIndex++) {
      if (summaryIndex > 0) {
        summaryText += '\n\n';
      }
      summaryText += item.summary[summaryIndex];
    }
    return { id: item.id, kind: 'reasoning', text: summaryText };
  }

  if (item.type === 'mcpToolCall') {
    var resultText = null;
    var resultContent = [];
    if (item.result) {
      resultText = '';
      resultContent = item.result.content;
    }
    for (var contentIndex = 0; contentIndex < resultContent.length; contentIndex++) {
      if (resultContent[contentIndex].type !== 'text') {
        continue;
      }

      if (resultText) {
        resultText += '\n';
      }
      resultText += resultContent[contentIndex].text;
    }

    var errorMessage = null;
    if (item.error) {
      errorMessage = item.error.message;
    }
    return { id: item.id, kind: 'tool', server: item.server, tool: item.tool, arguments: item.arguments, status: item.status, result: resultText, error: errorMessage, durationMs: item.durationMs };
  }

  if (item.type === 'contextCompaction') {
    return { id: item.id, kind: 'compaction' };
  }

  return null;
}

function logIgnored(method, params) {
  if (!CODEX_DEBUG) {
    return;
  }

  console.log(`[codex] ${method} ${JSON.stringify(params).slice(0, 500)}`);
}

function describeTurnError(turnError, rateLimits) {
  var errorKind = turnError.codexErrorInfo;
  if (errorKind && typeof errorKind === 'object') {
    errorKind = Object.keys(errorKind)[0];
  }

  if (errorKind !== 'usageLimitExceeded' && errorKind !== 'rateLimitExceeded') {
    return { message: TURN_ERROR_MESSAGES[errorKind] || GENERIC_MESSAGE };
  }

  var resetsAt = 0;
  var usageWindows = [];
  if (rateLimits) {
    usageWindows = [rateLimits.primary, rateLimits.secondary];
  }
  for (var windowIndex = 0; windowIndex < usageWindows.length; windowIndex++) {
    var usage = usageWindows[windowIndex];
    if (usage && usage.usedPercent >= 100 && usage.resetsAt > resetsAt) {
      resetsAt = usage.resetsAt;
    }
  }
  if (resetsAt) {
    return { message: `${LIMIT_MESSAGE} Neue Anfragen erst wieder ab ${formatResetTime(resetsAt)}.`, kind: 'limit' };
  }

  var resetMatch = turnError.message.match(/try again at ([^."]+)/i);
  if (resetMatch) {
    return { message: `${LIMIT_MESSAGE} Neue Anfragen erst wieder ab ${resetMatch[1].trim()}.`, kind: 'limit' };
  }

  return { message: LIMIT_MESSAGE, kind: 'limit' };
}
