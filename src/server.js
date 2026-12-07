import { mkdirSync } from 'node:fs';
import { createServer as createHttpServer } from 'node:http';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import express from 'express';
import { WebSocketServer } from 'ws';
import { requireToken, wsAuthOk } from './http/auth.js';
import { createApiRouter } from './http/apiRoutes.js';
import { createWorkspaceRouter } from './http/workspaceRoutes.js';
import { trackVaultChanges } from './vault/changeTracker.js';
import { ChatService } from './chat/chatService.js';
import { handleChatSocket } from './chat/chatSocket.js';
import { ChatStore } from './chat/chatStore.js';
import { CodexBridge } from './chat/codexBridge.js';
import { readIntEnv } from './http/env.js';
import { installLogCapture } from './chat/logBuffer.js';
import { handleChatMcpPost, handleSseGet, handleSsePost, handleStreamablePost } from './mcp/mcpHandler.js';
import { createRateLimit, RateLimiter } from './chat/rateLimiter.js';
import { loadPdfTexts } from './vault/pdfText.js';
import { warmSearchIndex } from './vault/vaultCache.js';
import { loadVaultRegistry } from './vault/vaultRegistry.js';

var MODULE_PATH = fileURLToPath(import.meta.url);
var PROJECT_ROOT = join(dirname(MODULE_PATH), '..');
var CONTENT_SECURITY_POLICY = "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; connect-src 'self' ws: wss:; font-src 'self' data:";
var MAX_WS_PAYLOAD_BYTES = 64 * 1024;
var HEARTBEAT_INTERVAL_MS = 30000;
var SHUTDOWN_TIMEOUT_MS = 10000;
var FLOOD_LIMIT_PER_MIN = 120;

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

export async function createServer(options = {}) {
  installLogCapture();
  var vaultsRoot = process.env.VAULTS_ROOT || join(PROJECT_ROOT, 'vaults');

  var config = {
    port: options.port ?? readIntEnv('PORT', 3000),
    maxSessions: readIntEnv('MAX_SESSIONS', 50),
    rateLimitPerMin: readIntEnv('RATE_LIMIT_PER_MIN', 10),
    maxMessageLength: readIntEnv('MAX_MESSAGE_LENGTH', 20000),
  };
  var dataDir = options.dataDir ?? process.env.DATA_DIR;
  var chatDataDir = dataDir || join(PROJECT_ROOT, 'data');

  var vaultRegistry = loadVaultRegistry(vaultsRoot);
  if (vaultRegistry.length === 0) {
    console.warn(`[server] WARNING: no vaults found under ${vaultsRoot}, LLM will have no tools.`);
  } else {
    var toolPrefixes = '';
    for (var vaultIndex = 0; vaultIndex < vaultRegistry.length; vaultIndex++) {
      if (vaultIndex > 0) {
        toolPrefixes += ', ';
      }
      toolPrefixes += vaultRegistry[vaultIndex].toolPrefix;
    }
    console.log(`[server] loaded ${vaultRegistry.length} vault(s): ${toolPrefixes}`);
  }

  var vaultSummaries = [];
  for (var registryIndex = 0; registryIndex < vaultRegistry.length; registryIndex++) {
    var vault = vaultRegistry[registryIndex];
    vaultSummaries.push({ toolPrefix: vault.toolPrefix, name: vault.name, description: vault.description, crawledAt: vault.crawledAt });
    try {
      var pdfs = await loadPdfTexts(vault.path, dataDir);
      console.log(`[server] ${vault.toolPrefix}: ${pdfs.pdfCount} pdfs, ${pdfs.extracted} read anew`);
    } catch (err) {
      console.warn(`[server] ${vault.toolPrefix}: pdf text failed (${err.message})`);
    }
    var searchIndex = warmSearchIndex(vault.path);
    if (searchIndex) {
      console.log(`[server] ${vault.toolPrefix}: ${searchIndex.fileCount} pages, ${searchIndex.segmentCount} sections indexed in ${searchIndex.buildMs}ms`);
    }
    recordChanges(vault, dataDir);
  }

  var chatStore = new ChatStore(chatDataDir);
  chatStore.loadIndex();
  var codexCwd = join(chatDataDir, 'codexCwd');
  mkdirSync(codexCwd, { recursive: true });
  var bridge = options.bridge ?? new CodexBridge(vaultRegistry, { cwd: codexCwd });
  var rateLimiter = new RateLimiter(config.rateLimitPerMin);
  var floodLimiter = new RateLimiter(FLOOD_LIMIT_PER_MIN);
  var mcpRateLimit = createRateLimit(readIntEnv('MCP_RATE_LIMIT_PER_MIN', 300));
  var chatService = new ChatService({ bridge, chatStore, maxActiveTurns: config.maxSessions, maxMessageLength: config.maxMessageLength });

  var app = express();
  var trustProxy = process.env.TRUST_PROXY;
  if (trustProxy === 'true') {
    trustProxy = 'loopback';
  }
  if (/^\d+$/.test(trustProxy)) {
    trustProxy = Number(trustProxy);
  }
  if (trustProxy) {
    app.set('trust proxy', trustProxy);
  }

  app.use(function (req, res, next) {
    res.setHeader('Content-Security-Policy', CONTENT_SECURITY_POLICY);
    next();
  });

  app.use(['/api', '/sse', '/messages', '/mcp'], function (req, res, next) {
    if (req.originalUrl.split('?')[0] === '/api/health') {
      return next();
    }

    requireToken(req, res, next);
  });

  app.use(createApiRouter(vaultRegistry, dataDir, createRateLimit(FLOOD_LIMIT_PER_MIN)));
  app.use(createWorkspaceRouter(chatStore, chatService));
  app.get('/sse', mcpRateLimit, catchRouteErrors('/sse', function (req, res) {
    return handleSseGet(req, res, vaultRegistry);
  }));
  app.post('/messages', mcpRateLimit, catchRouteErrors('/messages', handleSsePost));
  app.post('/mcp', mcpRateLimit, catchRouteErrors('/mcp', function (req, res) {
    return handleStreamablePost(req, res, vaultRegistry);
  }));
  app.get('/mcp', function (req, res) {
    res.writeHead(405).end();
  });
  app.delete('/mcp', function (req, res) {
    res.writeHead(405).end();
  });
  app.post('/mcp/chat/:mcpToken', catchRouteErrors('/mcp/chat', function (req, res) {
    return handleChatMcpPost(req, res, vaultRegistry, chatStore, chatService);
  }));
  app.get('/mcp/chat/:mcpToken', function (req, res) {
    res.writeHead(405).end();
  });
  app.delete('/mcp/chat/:mcpToken', function (req, res) {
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

  server.on('close', function () {
    clearInterval(heartbeatInterval);
    wss.close();
    chatService.shutdown();
    bridge.stop();
  });

  wss.on('connection', function (ws, req) {
    Object.setPrototypeOf(req, app.request);
    ws.isAlive = true;
    ws.on('pong', function () {
      ws.isAlive = true;
    });

    handleChatSocket(ws, req, { chatService, chatStore, bridge, rateLimiter, floodLimiter, vaultSummaries });
  });

  return new Promise(function (resolve) {
    server.listen(config.port, function () {
      var port = server.address().port;
      bridge.start(port).catch(function (err) {
        console.error(`[server] codex start failed: ${err.message}`);
      });
      chatService.start();
      resolve({ server, port });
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

    console.warn('[server] ws rejected: kein Origin Header (ALLOW_NO_ORIGIN nicht gesetzt)');
    return false;
  }

  try {
    var originHost = new URL(origin).host.toLowerCase();
  } catch {
    console.warn(`[server] ws rejected: unparsebarer Origin "${origin}"`);
    return false;
  }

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
