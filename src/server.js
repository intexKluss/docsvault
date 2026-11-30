import { randomUUID } from 'node:crypto';
import { appendFile } from 'node:fs/promises';
import { createServer as createHttpServer } from 'node:http';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import express from 'express';
import { WebSocketServer } from 'ws';
import { requireToken, wsAuthOk } from './auth.js';
import { createApiRouter } from './api-routes.js';
import { trackVaultChanges } from './change-tracker.js';
import { CodexBridge } from './codex-bridge.js';
import { readBurnRate } from './codex-usage.js';
import { readIntEnv } from './env.js';
import { installLogCapture, recentLogs } from './log-buffer.js';
import { handleSseGet, handleSsePost, handleStreamablePost } from './mcp-handler.js';
import { SessionManager } from './session-manager.js';
import { warmSearchIndex } from './tools/vault-cache.js';
import { loadVaultRegistry, getToolSuffixes } from './vault-registry.js';

var MODULE_PATH = fileURLToPath(import.meta.url);
var PROJECT_ROOT = join(dirname(MODULE_PATH), '..');
var CONTENT_SECURITY_POLICY = "default-src 'self'; script-src 'self' cdnjs.cloudflare.com 'unsafe-inline'; style-src 'self' cdnjs.cloudflare.com fonts.googleapis.com 'unsafe-inline'; img-src 'self' data:; connect-src 'self' ws: wss:; font-src 'self' cdnjs.cloudflare.com fonts.gstatic.com data:";
var TOOL_COUNT_WARNING_VAULTS = 20;
var MAX_WS_PAYLOAD_BYTES = 16 * 1024;
var HEARTBEAT_INTERVAL_MS = 30000;
var BURN_RATE_INTERVAL_MS = 60000;
var SHUTDOWN_TIMEOUT_MS = 10000;
var MAX_QUEUED_MESSAGES = 20;
var MAX_REPORT_DESCRIPTION_LENGTH = 5000;
var REPORT_SERVER_LOG_LINES = 150;
var MAX_CONTEXT_ITEMS = 10;
var MAX_CONTEXT_ROLE_LENGTH = 20;
var MAX_CONTEXT_TEXT_LENGTH = 600;
var MAX_CLIENT_LOG_ENTRIES = 200;
var MAX_CLIENT_LOG_TIMESTAMP_LENGTH = 30;
var MAX_CLIENT_LOG_MESSAGE_LENGTH = 500;

export async function createServer(options = {}) {
  installLogCapture();
  var vaultsRoot = process.env.VAULTS_ROOT || join(PROJECT_ROOT, 'vaults');
  if (process.env.VAULT_PATH && !process.env.VAULTS_ROOT) {
    console.warn('[server] VAULT_PATH is deprecated, use VAULTS_ROOT (pointing to the parent dir containing vault folders).');
  }

  var config = {
    port: options.port ?? readIntEnv('PORT', 3000),
    maxSessions: readIntEnv('MAX_SESSIONS', 50),
    rateLimitPerMin: readIntEnv('RATE_LIMIT_PER_MIN', 10),
    maxMessageLength: readIntEnv('MAX_MESSAGE_LENGTH', 2000),
  };
  var dataDir = options.dataDir ?? process.env.DATA_DIR;

  var vaultRegistry = loadVaultRegistry(vaultsRoot);
  if (vaultRegistry.length === 0) {
    console.warn(`[server] WARNING: no vaults found under ${vaultsRoot}, LLM will have no tools.`);
  } else {
    var toolPrefixes = '';
    var toolCount = 0;
    for (var vaultIndex = 0; vaultIndex < vaultRegistry.length; vaultIndex++) {
      if (vaultIndex > 0) {
        toolPrefixes += ', ';
      }
      toolPrefixes += vaultRegistry[vaultIndex].toolPrefix;
      toolCount += getToolSuffixes(vaultRegistry[vaultIndex]).length;
    }
    console.log(`[server] loaded ${vaultRegistry.length} vault(s): ${toolPrefixes}`);
    if (vaultRegistry.length > TOOL_COUNT_WARNING_VAULTS) {
      console.warn(`[server] WARNING: ${vaultRegistry.length} vaults = ${toolCount} tools, some agents may hit tool-count limits.`);
    }
  }

  var vaultSummaries = [];
  for (var vault of vaultRegistry) {
    vaultSummaries.push({ toolPrefix: vault.toolPrefix, name: vault.name, description: vault.description });
    var searchIndex = warmSearchIndex(vault.path);
    if (searchIndex) {
      console.log(`[server] ${vault.toolPrefix}: ${searchIndex.fileCount} pages, ${searchIndex.segmentCount} sections indexed in ${searchIndex.buildMs}ms`);
    }
    recordChanges(vault, dataDir);
  }

  var manager = new SessionManager(options.bridge ?? new CodexBridge(vaultRegistry, config.port), config);

  var app = express();
  var trustProxy = process.env.TRUST_PROXY;
  if (trustProxy === 'true') {
    trustProxy = 'loopback';
  }
  if (trustProxy) {
    app.set('trust proxy', trustProxy);
  }

  app.use(function (req, res, next) {
    res.setHeader('Content-Security-Policy', CONTENT_SECURITY_POLICY);
    next();
  });

  // the docker HEALTHCHECK sends no token
  app.use(['/api', '/sse', '/messages', '/mcp'], function (req, res, next) {
    if (req.originalUrl.split('?')[0] === '/api/health') {
      return next();
    }

    requireToken(req, res, next);
  });

  app.use(createApiRouter(vaultRegistry, dataDir));
  app.get('/sse', catchRouteErrors('/sse', function (req, res) {
    return handleSseGet(req, res, vaultRegistry);
  }));
  app.post('/messages', catchRouteErrors('/messages', handleSsePost));
  app.post('/mcp', catchRouteErrors('/mcp', function (req, res) {
    return handleStreamablePost(req, res, vaultRegistry);
  }));
  app.get('/mcp', function (req, res) {
    res.writeHead(405).end();
  });
  app.delete('/mcp', function (req, res) {
    res.writeHead(405).end();
  });
  app.use(express.static(join(PROJECT_ROOT, 'public')));

  var server = createHttpServer(app);
  var wss = new WebSocketServer({
    server,
    maxPayload: MAX_WS_PAYLOAD_BYTES,
    verifyClient: function (info) {
      return isAllowedWsClient(info.req, config.port);
    },
  });

  var heartbeatInterval = setInterval(function () {
    for (var ws of wss.clients) {
      if (ws.isAlive === false) {
        ws.terminate();
        continue;
      }

      ws.isAlive = false;
      ws.ping();
    }
  }, HEARTBEAT_INTERVAL_MS);

  // the quota can also drop through other sessions
  var burnRateInterval = setInterval(async function () {
    try {
      var burnRate = await readBurnRate();
      if (!burnRate) {
        return;
      }

      var payload = JSON.stringify({ type: 'burn_rate', ...burnRate });
      for (var ws of wss.clients) {
        if (ws.readyState === ws.OPEN) {
          ws.send(payload);
        }
      }
    } catch (err) {
      console.error(`[server] burn-rate broadcast error: ${err.message}`);
    }
  }, BURN_RATE_INTERVAL_MS);
  burnRateInterval.unref();

  server.on('close', function () {
    clearInterval(heartbeatInterval);
    clearInterval(burnRateInterval);
    wss.close();
    manager.shutdown();
  });

  wss.on('connection', function (ws, req) {
    ws.isAlive = true;
    ws.clientId = randomUUID();
    ws.messageQueue = [];
    ws.processing = false;
    ws.messageSent = false;
    ws.warmUp = null;
    ws.on('pong', function () {
      ws.isAlive = true;
    });

    sendJson(ws, { type: 'session_init' });
    sendJson(ws, { type: 'vaults', list: vaultSummaries });
    if (vaultRegistry.length === 1) {
      warmUpSession(ws, manager, vaultRegistry[0].toolPrefix);
    }

    ws.on('message', function (rawMessage) {
      if (ws.messageQueue.length >= MAX_QUEUED_MESSAGES) {
        sendJson(ws, { type: 'error', message: 'Zu viele Nachrichten auf einmal. Warte kurz.' });
        return;
      }

      ws.messageQueue.push(rawMessage);
      processQueue(ws, manager, req, vaultRegistry);
    });

    ws.on('close', function () {
      removeSessionSafely(manager, ws.clientId, 'session cleanup');
    });
  });

  return new Promise(function (resolve) {
    server.listen(config.port, function () {
      resolve({ server, port: server.address().port });
    });
  });
}

function recordChanges(vault, dataDir) {
  if (!dataDir) {
    return;
  }

  try {
    var changeEntry = trackVaultChanges(vault, dataDir);
    if (!changeEntry) {
      return;
    }

    console.log(`[server] ${vault.toolPrefix}: ${changeEntry.added.length} added, ${changeEntry.changed.length} changed, ${changeEntry.removed.length} removed pages recorded`);
  } catch (err) {
    console.warn(`[server] ${vault.toolPrefix}: change tracking failed (${err.message})`);
  }
}

function catchRouteErrors(route, handler) {
  return async function (req, res) {
    try {
      await handler(req, res);
    } catch (err) {
      console.error(`[server] ${route} error: ${err.message}`);
      if (!res.headersSent) {
        res.status(500).json({ error: 'Internal error' });
      }
    }
  };
}

function isAllowedWsClient(req, port) {
  if (!wsAuthOk(req)) {
    return false;
  }

  var origin = req.headers.origin;
  if (!origin) {
    if (process.env.ALLOW_NO_ORIGIN) {
      return true;
    }

    console.warn('[server] ws rejected: kein Origin-Header (ALLOW_NO_ORIGIN nicht gesetzt)');
    return false;
  }

  try {
    var originHost = new URL(origin).host.toLowerCase();
  } catch {
    console.warn(`[server] ws rejected: unparsebarer Origin "${origin}"`);
    return false;
  }

  // the frontend connects to location.host, so same origin has to pass behind any ip or domain
  var requestHost = (req.headers.host || '').toLowerCase();
  if (requestHost && originHost === requestHost) {
    return true;
  }

  var allowedOrigins = [
    'http://localhost:' + port,
    'https://localhost:' + port,
    'http://127.0.0.1:' + port,
  ];
  if (process.env.ALLOWED_ORIGINS) {
    var configuredOrigins = process.env.ALLOWED_ORIGINS.split(',');
    for (var originIndex = 0; originIndex < configuredOrigins.length; originIndex++) {
      allowedOrigins.push(configuredOrigins[originIndex].trim());
    }
  }
  if (allowedOrigins.includes(origin)) {
    return true;
  }

  console.warn(`[server] ws rejected: Origin "${origin}" passt nicht zu Host "${req.headers.host}" und steht nicht in ALLOWED_ORIGINS`);
  return false;
}

function sendJson(ws, payload) {
  if (ws.readyState !== ws.OPEN) {
    return;
  }

  ws.send(JSON.stringify(payload));
}

function warmUpSession(ws, manager, toolPrefix) {
  var warmUpPromise = manager.createAndWarmUp(ws.clientId, toolPrefix).then(function () {
    var current = manager.getSessionRaw(ws.clientId);
    if (!current || current.toolPrefix !== toolPrefix) {
      return;
    }

    sendJson(ws, { type: 'session_ready', toolPrefix });
    sendBurnRate(ws);
  }).catch(function (err) {
    var errorText = err?.message ?? String(err);
    if (errorText === 'Session superseded') {
      return;
    }

    var userMessage = 'Die KI konnte nicht vorbereitet werden. Bitte versuche es später erneut oder informiere einen Administrator.';
    if (errorText.includes('refresh token was revoked')) {
      userMessage = 'Die Anmeldung für den KI-Chat ist abgelaufen. Bitte informiere einen Administrator.';
    }
    if (errorText.includes('required MCP servers failed to initialize')) {
      userMessage = 'Der KI-Chat erreicht die Dokumentation gerade nicht. Bitte informiere einen Administrator.';
    }
    console.error(`[server] warm-up failed for ${ws.clientId}: ${errorText}`);
    sendJson(ws, { type: 'error', message: userMessage });
  }).finally(function () {
    if (ws.warmUp && ws.warmUp.promise === warmUpPromise) {
      ws.warmUp = null;
    }
  });
  ws.warmUp = { toolPrefix, promise: warmUpPromise };
}

async function sendBurnRate(ws, force = false) {
  if (ws.readyState !== ws.OPEN) {
    return;
  }

  try {
    var burnRate = await readBurnRate({ force });
    if (!burnRate) {
      return;
    }

    sendJson(ws, { type: 'burn_rate', ...burnRate });
  } catch (err) {
    console.error(`[server] burn-rate send error: ${err.message}`);
  }
}

async function processQueue(ws, manager, req, vaultRegistry) {
  if (ws.processing) {
    return;
  }

  ws.processing = true;
  while (ws.messageQueue.length > 0) {
    if (ws.readyState !== ws.OPEN) {
      ws.messageQueue.length = 0;
      break;
    }

    try {
      await handleMessage(ws, manager, req, ws.messageQueue.shift(), vaultRegistry);
    } catch (err) {
      console.error(`[server] message handling error: ${err?.message ?? err}`);
      sendJson(ws, { type: 'error', message: 'Fehler bei der Verarbeitung. Bitte versuche es erneut.' });
    }
  }
  ws.processing = false;
}

async function handleMessage(ws, manager, req, rawMessage, vaultRegistry) {
  try {
    var msg = JSON.parse(rawMessage.toString());
  } catch {
    sendJson(ws, { type: 'error', message: 'Ungültiges JSON' });
    return;
  }

  if (typeof msg !== 'object' || msg === null || typeof msg.type !== 'string') {
    sendJson(ws, { type: 'error', message: 'Ungültiges JSON' });
    return;
  }

  if (msg.type !== 'report' && msg.type !== 'select_vault' && msg.type !== 'message') {
    return;
  }

  // validate before the rate limit so rejected messages cost no budget
  try {
    if (msg.type === 'message') {
      manager.validateMessage(msg.content);
    }
    manager.checkRateLimit(getClientIp(req));
  } catch (err) {
    if (msg.type === 'report') {
      sendReportError(ws, err.message);
      return;
    }

    sendJson(ws, { type: 'error', message: err.message });
    return;
  }

  if (msg.type === 'report') {
    await handleReport(ws, msg, manager);
    return;
  }

  if (msg.type === 'select_vault') {
    await handleSelectVault(ws, manager, msg, vaultRegistry);
    return;
  }

  var session = manager.getSession(ws.clientId);
  if (!session) {
    sendJson(ws, { type: 'error', message: 'Gleich gehts los, wird noch vorbereitet.' });
    return;
  }

  // lock only after all checks, otherwise a rejected first message blocks the vault selector
  ws.messageSent = true;

  var mode = 'thorough';
  if (msg.mode === 'fast') {
    mode = 'fast';
  }

  try {
    for await (var event of session.send(msg.content, mode)) {
      if (ws.readyState !== ws.OPEN) {
        break;
      }

      sendJson(ws, event);
    }
    // the turn just changed the quota
    sendBurnRate(ws, true);
  } catch (err) {
    console.error(`[server] query error: ${err.message}`);
    sendJson(ws, { type: 'error', message: 'Fehler bei der Verarbeitung. Bitte versuche es erneut.' });
    sendJson(ws, { type: 'done' });
  }
}

function getClientIp(req) {
  var peerAddress = req.socket.remoteAddress || 'unknown';
  // x-forwarded-for is trivially spoofable and only counts behind a configured reverse proxy
  if (!process.env.TRUST_PROXY || !req.headers['x-forwarded-for']) {
    return peerAddress;
  }

  var forwardedChain = [];
  var forwardedParts = req.headers['x-forwarded-for'].split(',');
  for (var partIndex = 0; partIndex < forwardedParts.length; partIndex++) {
    var address = forwardedParts[partIndex].trim();
    if (address) {
      forwardedChain.push(address);
    }
  }
  if (forwardedChain.length === 0) {
    return peerAddress;
  }

  // like the express trust proxy hop count: the n rightmost entries are trusted proxies
  var trustedHops = parseInt(process.env.TRUST_PROXY, 10);
  if (trustedHops > 0) {
    return forwardedChain[Math.max(forwardedChain.length - 1 - trustedHops, 0)];
  }

  return forwardedChain[0];
}

function sendReportError(ws, message) {
  sendJson(ws, { type: 'error', source: 'report', message });
}

async function handleReport(ws, msg, manager) {
  var description = typeof msg.description === 'string' ? msg.description.trim() : '';
  if (!description || description.length > MAX_REPORT_DESCRIPTION_LENGTH) {
    sendReportError(ws, 'Ungültiger Bug-Report.');
    return;
  }

  var sessionId = manager.getSessionRaw(ws.clientId)?.id || null;
  var now = new Date();
  var report = {
    timestamp: now.toISOString(),
    localTime: now.toLocaleString('de-DE', { timeZone: 'Europe/Berlin', dateStyle: 'medium', timeStyle: 'medium' }),
    description,
    chatContext: sanitizeChatContext(msg.chatContext),
    clientLog: sanitizeClientLog(msg.clientLog),
    serverLog: recentLogs(REPORT_SERVER_LOG_LINES, sessionId),
    sessionId,
    clientId: ws.clientId,
  };

  var reportsPath = process.env.REPORTS_PATH || join(PROJECT_ROOT, 'reports.json');
  try {
    await appendFile(reportsPath, JSON.stringify(report) + '\n');
    console.log('[server] bug report saved');
    sendJson(ws, { type: 'report_saved' });
  } catch (err) {
    console.error(`[server] report save error: ${err.message}`);
    sendReportError(ws, 'Report konnte nicht gespeichert werden.');
  }
}

function sanitizeChatContext(chatContext) {
  if (!Array.isArray(chatContext)) {
    return [];
  }

  var items = [];
  var itemCount = Math.min(chatContext.length, MAX_CONTEXT_ITEMS);
  for (var itemIndex = 0; itemIndex < itemCount; itemIndex++) {
    var contextItem = chatContext[itemIndex];
    if (typeof contextItem !== 'object' || contextItem === null) {
      continue;
    }

    items.push({
      role: clipString(contextItem.role, MAX_CONTEXT_ROLE_LENGTH, 'unknown'),
      text: clipString(contextItem.text, MAX_CONTEXT_TEXT_LENGTH, ''),
    });
  }
  return items;
}

function sanitizeClientLog(clientLog) {
  if (!Array.isArray(clientLog)) {
    return [];
  }

  var entries = [];
  for (var entryIndex = Math.max(clientLog.length - MAX_CLIENT_LOG_ENTRIES, 0); entryIndex < clientLog.length; entryIndex++) {
    var entry = clientLog[entryIndex];
    if (!entry) {
      continue;
    }

    if (typeof entry === 'string') {
      entries.push(entry.slice(0, MAX_CLIENT_LOG_MESSAGE_LENGTH));
      continue;
    }

    if (typeof entry !== 'object') {
      continue;
    }

    entries.push({
      ts: clipString(entry.ts, MAX_CLIENT_LOG_TIMESTAMP_LENGTH, ''),
      msg: clipString(entry.msg, MAX_CLIENT_LOG_MESSAGE_LENGTH, ''),
    });
  }
  return entries;
}

function clipString(value, maxLength, fallback) {
  if (typeof value !== 'string') {
    return fallback;
  }

  return value.slice(0, maxLength);
}

async function handleSelectVault(ws, manager, msg, vaultRegistry) {
  var knownVault = false;
  for (var vaultIndex = 0; vaultIndex < vaultRegistry.length; vaultIndex++) {
    if (vaultRegistry[vaultIndex].toolPrefix === msg.toolPrefix) {
      knownVault = true;
      break;
    }
  }
  if (!knownVault) {
    sendJson(ws, { type: 'error', message: 'Unbekannter Vault.' });
    return;
  }

  if (ws.messageSent) {
    return;
  }

  if (ws.warmUp) {
    if (ws.warmUp.toolPrefix === msg.toolPrefix) {
      return;
    }

    // at most one warm-up per connection: cancel the running one and wait for it first
    var previousWarmUp = ws.warmUp.promise;
    await removeSessionSafely(manager, ws.clientId, 'session switch cleanup');
    await previousWarmUp;
  }

  var existing = manager.getSessionRaw(ws.clientId);
  if (existing && existing.toolPrefix === msg.toolPrefix) {
    if (existing.ready) {
      sendJson(ws, { type: 'session_ready', toolPrefix: msg.toolPrefix });
    }
    return;
  }

  if (existing) {
    await removeSessionSafely(manager, ws.clientId, 'session switch cleanup');
  }

  warmUpSession(ws, manager, msg.toolPrefix);
}

async function removeSessionSafely(manager, clientId, action) {
  try {
    await manager.removeSession(clientId);
  } catch (err) {
    console.error(`[server] ${action} error: ${err.message}`);
  }
}

if (process.argv[1] === MODULE_PATH) {
  createServer().then(function ({ server, port }) {
    console.log(`Server läuft auf http://localhost:${port}`);

    function shutdown(signal) {
      console.log(`[server] ${signal} received, shutting down...`);
      server.close(function () {
        console.log('[server] closed');
        process.exit(0);
      });
      setTimeout(function () {
        console.error('[server] forced shutdown after timeout');
        process.exit(1);
      }, SHUTDOWN_TIMEOUT_MS);
    }

    process.on('SIGTERM', function () {
      shutdown('SIGTERM');
    });
    process.on('SIGINT', function () {
      shutdown('SIGINT');
    });
  });
}
