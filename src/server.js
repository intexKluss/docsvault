import { createServer as createHttpServer } from 'node:http';
import { appendFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { randomUUID } from 'node:crypto';
import express from 'express';
import { WebSocketServer } from 'ws';
import { SessionManager } from './session-manager.js';
import { handleSseGet, handleSsePost, handleStreamablePost } from './mcp-handler.js';
import { createApiRouter } from './api-routes.js';
import { loadVaultRegistry, getToolSuffixes } from './vault-registry.js';
import { warmSearchIndex } from './tools/vault-cache.js';
import { trackVaultChanges } from './change-tracker.js';
import { requireToken, wsAuthOk } from './auth.js';
import { installLogCapture, recentLogs } from './log-buffer.js';
import { readBurnRate } from './codex-usage.js';
import { CodexBridge } from './codex-bridge.js';

var MODULE_PATH = fileURLToPath(import.meta.url);
var PROJECT_ROOT = join(dirname(MODULE_PATH), '..');
var MAX_QUEUED_MESSAGES = 20;
var MAX_CONTEXT_ITEM_LENGTH = 600;
var CONTENT_SECURITY_POLICY = "default-src 'self'; script-src 'self' cdnjs.cloudflare.com 'unsafe-inline'; style-src 'self' cdnjs.cloudflare.com fonts.googleapis.com 'unsafe-inline'; img-src 'self' data:; connect-src 'self' ws: wss:; font-src 'self' cdnjs.cloudflare.com fonts.gstatic.com data:";

export async function createServer(opts = {}) {
  installLogCapture();
  var vaultsRoot = process.env.VAULTS_ROOT || join(PROJECT_ROOT, 'vaults');
  if (process.env.VAULT_PATH && !process.env.VAULTS_ROOT) {
    console.warn('[server] VAULT_PATH is deprecated, use VAULTS_ROOT (pointing to the parent dir containing vault folders).');
  }

  var config = {
    port: opts.port ?? parseInt(process.env.PORT || '3000', 10),
    maxSessions: parseInt(process.env.MAX_SESSIONS || '50', 10),
    rateLimitPerMin: parseInt(process.env.RATE_LIMIT_PER_MIN || '10', 10),
    maxMessageLength: parseInt(process.env.MAX_MESSAGE_LENGTH || '2000', 10),
  };
  var dataDir = opts.dataDir ?? process.env.DATA_DIR;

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
    if (vaultRegistry.length > 20) {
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

  var manager = new SessionManager(opts.bridge ?? new CodexBridge(vaultRegistry, config.port), config);

  var app = express();
  var trustProxy = process.env.TRUST_PROXY;
  if (trustProxy === 'true') {
    trustProxy = 'loopback';
  }
  if (trustProxy) {
    app.set('trust proxy', trustProxy);
  }

  app.use((req, res, next) => {
    res.setHeader('Content-Security-Policy', CONTENT_SECURITY_POLICY);
    next();
  });

  // der docker HEALTHCHECK schickt kein token
  app.use(['/api', '/sse', '/messages', '/mcp'], (req, res, next) => {
    if (req.originalUrl.split('?')[0] === '/api/health') {
      return next();
    }
    requireToken(req, res, next);
  });

  app.use(createApiRouter(vaultRegistry, dataDir));
  app.get('/sse', catchRouteErrors('/sse', (req, res) => handleSseGet(req, res, vaultRegistry)));
  app.post('/messages', catchRouteErrors('/messages', handleSsePost));
  app.post('/mcp', catchRouteErrors('/mcp', (req, res) => handleStreamablePost(req, res, vaultRegistry)));
  app.get('/mcp', (req, res) => {
    res.writeHead(405).end();
  });
  app.delete('/mcp', (req, res) => {
    res.writeHead(405).end();
  });
  app.use(express.static(join(PROJECT_ROOT, 'public')));

  var server = createHttpServer(app);
  var wss = new WebSocketServer({
    server,
    maxPayload: 16 * 1024,
    verifyClient: ({ req }) => isAllowedWsClient(req, config.port),
  });

  var heartbeatInterval = setInterval(() => {
    for (var ws of wss.clients) {
      if (ws.isAlive === false) {
        ws.terminate();
        continue;
      }
      ws.isAlive = false;
      ws.ping();
    }
  }, 30000);

  // das kontingent kann auch durch andere sessions sinken
  var burnRateInterval = setInterval(async () => {
    try {
      var burnRate = await readBurnRate();
      if (!burnRate) {
        return;
      }

      var payload = JSON.stringify({ type: 'burn_rate', ...burnRate });
      for (var ws of wss.clients) {
        if (ws.readyState === 1) {
          ws.send(payload);
        }
      }
    } catch (err) {
      console.error(`[server] burn-rate broadcast error: ${err.message}`);
    }
  }, 60000);
  burnRateInterval.unref();

  server.on('close', () => {
    clearInterval(heartbeatInterval);
    clearInterval(burnRateInterval);
    wss.close();
    manager.shutdown();
  });

  wss.on('connection', (ws, req) => {
    ws.isAlive = true;
    ws.clientId = randomUUID();
    ws.messageQueue = [];
    ws.processing = false;
    ws.messageSent = false;
    ws.warmUp = null;
    ws.on('pong', () => {
      ws.isAlive = true;
    });

    sendJson(ws, { type: 'session_init' });
    sendJson(ws, { type: 'vaults', list: vaultSummaries });
    if (vaultRegistry.length === 1) {
      warmUpSession(ws, manager, vaultRegistry[0].toolPrefix);
    }

    ws.on('message', (data) => {
      if (ws.messageQueue.length >= MAX_QUEUED_MESSAGES) {
        sendJson(ws, { type: 'error', message: 'Zu viele Nachrichten auf einmal. Warte kurz.' });
        return;
      }
      ws.messageQueue.push(data);
      processQueue(ws, manager, req, vaultRegistry);
    });

    ws.on('close', () => {
      manager.removeSession(ws.clientId).catch((err) => {
        console.error(`[server] session cleanup error: ${err.message}`);
      });
    });
  });

  return new Promise((resolve) => {
    server.listen(config.port, () => {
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
  return async (req, res) => {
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

  // das frontend verbindet zu location.host, same origin muss deshalb hinter jeder ip und domain durchgehen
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
  if (ws.readyState !== 1) {
    return;
  }

  ws.send(JSON.stringify(payload));
}

function warmUpSession(ws, manager, toolPrefix) {
  var warmUpPromise = manager.createAndWarmUp(ws.clientId, toolPrefix).then(() => {
    var current = manager.getSessionRaw(ws.clientId);
    if (!current || current.toolPrefix !== toolPrefix) {
      return;
    }

    sendJson(ws, { type: 'session_ready', toolPrefix });
    sendBurnRate(ws);
  }).catch((err) => {
    // superseded heißt, der user hat inzwischen einen anderen vault gewählt
    if (err.message === 'Session superseded') {
      return;
    }

    var userMessage = 'Die KI konnte nicht vorbereitet werden. Bitte versuche es später erneut oder informiere einen Administrator.';
    if (err.message.includes('refresh token was revoked')) {
      userMessage = 'Die Anmeldung für den KI-Chat ist abgelaufen. Bitte informiere einen Administrator.';
    }
    if (err.message.includes('required MCP servers failed to initialize')) {
      userMessage = 'Der KI-Chat erreicht die Dokumentation gerade nicht. Bitte informiere einen Administrator.';
    }
    console.error(`[server] warm-up failed for ${ws.clientId}: ${err.message}`);
    sendJson(ws, { type: 'error', message: userMessage });
  }).finally(() => {
    if (ws.warmUp && ws.warmUp.promise === warmUpPromise) {
      ws.warmUp = null;
    }
  });
  ws.warmUp = { toolPrefix, promise: warmUpPromise };
}

async function sendBurnRate(ws, force = false) {
  if (ws.readyState !== 1) {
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
  try {
    while (ws.messageQueue.length > 0) {
      if (ws.readyState !== 1) {
        ws.messageQueue.length = 0;
        break;
      }
      await handleMessage(ws, manager, req, ws.messageQueue.shift(), vaultRegistry);
    }
  } finally {
    ws.processing = false;
  }
}

async function handleMessage(ws, manager, req, rawMessage, vaultRegistry) {
  try {
    var msg = JSON.parse(rawMessage.toString());
  } catch {
    sendJson(ws, { type: 'error', message: 'Ungültiges JSON' });
    return;
  }

  if (msg.type !== 'report' && msg.type !== 'select_vault' && msg.type !== 'message') {
    return;
  }

  // validierung vor dem rate-limit, damit abgelehnte nachrichten kein budget verbrauchen
  try {
    if (msg.type === 'message') {
      manager.validateMessage(msg.content);
    }
    manager.checkRateLimit(getClientIp(req));
  } catch (err) {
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
  if (!session || !session.ready) {
    sendJson(ws, { type: 'error', message: 'Gleich gehts los, wird noch vorbereitet.' });
    return;
  }

  // erst nach allen prüfungen sperren, sonst blockiert eine abgelehnte erste nachricht den vault-selector
  ws.messageSent = true;

  var mode = 'thorough';
  if (msg.mode === 'fast') {
    mode = 'fast';
  }

  try {
    for await (var event of session.send(msg.content, mode)) {
      if (ws.readyState !== 1) {
        break;
      }
      sendJson(ws, event);
    }
    // der turn hat die quote gerade verändert
    sendBurnRate(ws, true);
  } catch (err) {
    console.error(`[server] query error: ${err.message}`);
    sendJson(ws, { type: 'error', message: 'Fehler bei der Verarbeitung. Bitte versuche es erneut.' });
    sendJson(ws, { type: 'done' });
  }
}

function getClientIp(req) {
  var peerAddress = req.socket.remoteAddress || 'unknown';
  // x-forwarded-for ist trivial fälschbar und zählt nur hinter einem konfigurierten reverse proxy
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

  // wie der trust-proxy-count von express: die n rechten einträge sind vertraute proxies
  var trustedHops = parseInt(process.env.TRUST_PROXY, 10);
  if (trustedHops > 0) {
    return forwardedChain[Math.max(forwardedChain.length - 1 - trustedHops, 0)];
  }
  return forwardedChain[0];
}

async function handleReport(ws, msg, manager) {
  var description = typeof msg.description === 'string' ? msg.description.trim() : '';
  if (!description || description.length > 5000) {
    sendJson(ws, { type: 'error', message: 'Ungültiger Bug-Report.' });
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
    serverLog: recentLogs(150, sessionId),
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
    sendJson(ws, { type: 'error', message: 'Report konnte nicht gespeichert werden.' });
  }
}

function sanitizeChatContext(chatContext) {
  if (!Array.isArray(chatContext)) {
    return [];
  }

  var items = [];
  var itemCount = Math.min(chatContext.length, 10);
  for (var itemIndex = 0; itemIndex < itemCount; itemIndex++) {
    var item = chatContext[itemIndex];
    if (typeof item !== 'object' || item === null) {
      continue;
    }

    var role = 'unknown';
    if (typeof item.role === 'string') {
      role = item.role.substring(0, 20);
    }
    var text = '';
    if (typeof item.text === 'string') {
      text = item.text.substring(0, MAX_CONTEXT_ITEM_LENGTH);
    }
    items.push({ role, text });
  }
  return items;
}

function sanitizeClientLog(clientLog) {
  if (!Array.isArray(clientLog)) {
    return [];
  }

  var entries = [];
  for (var entryIndex = Math.max(clientLog.length - 200, 0); entryIndex < clientLog.length; entryIndex++) {
    var entry = clientLog[entryIndex];
    if (!entry) {
      continue;
    }
    if (typeof entry === 'string') {
      entries.push(entry.slice(0, 500));
      continue;
    }
    if (typeof entry !== 'object') {
      continue;
    }

    var timestamp = '';
    if (typeof entry.ts === 'string') {
      timestamp = entry.ts.slice(0, 30);
    }
    var message = '';
    if (typeof entry.msg === 'string') {
      message = entry.msg.slice(0, 500);
    }
    entries.push({ ts: timestamp, msg: message });
  }
  return entries;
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

    // höchstens ein warm-up pro verbindung: den laufenden erst abbrechen und abwarten
    var previousWarmUp = ws.warmUp.promise;
    try {
      await manager.removeSession(ws.clientId);
    } catch (err) {
      console.error(`[server] session switch cleanup error: ${err.message}`);
    }
    try {
      await previousWarmUp;
    } catch {}
  }

  var existing = manager.getSessionRaw(ws.clientId);
  if (existing && existing.toolPrefix === msg.toolPrefix) {
    if (existing.ready) {
      sendJson(ws, { type: 'session_ready', toolPrefix: msg.toolPrefix });
    }
    return;
  }
  if (existing) {
    try {
      await manager.removeSession(ws.clientId);
    } catch (err) {
      console.error(`[server] session switch cleanup error: ${err.message}`);
    }
  }

  warmUpSession(ws, manager, msg.toolPrefix);
}

if (process.argv[1] === MODULE_PATH) {
  createServer().then(({ server, port }) => {
    console.log(`Server läuft auf http://localhost:${port}`);

    function shutdown(signal) {
      console.log(`[server] ${signal} received, shutting down...`);
      server.close(() => {
        console.log('[server] closed');
        process.exit(0);
      });
      setTimeout(() => {
        console.error('[server] forced shutdown after timeout');
        process.exit(1);
      }, 10000);
    }

    process.on('SIGTERM', () => shutdown('SIGTERM'));
    process.on('SIGINT', () => shutdown('SIGINT'));
  });
}
