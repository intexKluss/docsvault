import { Router } from 'express';
import { readChangeHistory, readChangeEntry } from '../vault/changeTracker.js';
import { readIntEnv } from './env.js';

var RATE_LIMIT_WINDOW_MS = 60000;
var FILE_LIST_PATH = /^\/chats\/[^/]+\/files$/;

var apiRateLimit = createRateLimit(readIntEnv('API_RATE_LIMIT_PER_MIN', 60));

export function createApiRouter(vaultRegistry, dataDir, fileListRateLimit) {
  var router = Router();
  router.use('/api', function (req, res, next) {
    if (req.method === 'GET' && FILE_LIST_PATH.test(req.path)) {
      fileListRateLimit(req, res, next);
      return;
    }

    apiRateLimit(req, res, next);
  });

  router.get('/api/health', function (req, res) {
    res.json({ status: 'ok', vaults: vaultRegistry.length });
  });

  var vaultSummaries = [];
  for (var vaultIndex = 0; vaultIndex < vaultRegistry.length; vaultIndex++) {
    var vault = vaultRegistry[vaultIndex];
    vaultSummaries.push({ toolPrefix: vault.toolPrefix, name: vault.name, description: vault.description, crawledAt: vault.crawledAt });
    registerVaultRoutes(router, vault, dataDir);
  }

  router.get('/api/vaults', function (req, res) {
    res.json({ vaults: vaultSummaries });
  });

  router.use('/api', function (err, req, res, next) {
    console.error(`[api] error: ${err.message}`);
    res.status(500).json({ error: 'Internal server error' });
  });

  return router;
}

export function createRateLimit(limitPerMinute) {
  var rateCounts = new Map();
  setInterval(function () {
    var now = Date.now();
    for (var [ip, entry] of rateCounts) {
      if (now > entry.resetAt) {
        rateCounts.delete(ip);
      }
    }
  }, RATE_LIMIT_WINDOW_MS).unref();

  return function (req, res, next) {
    var ip = req.ip || req.socket.remoteAddress || 'unknown';
    var now = Date.now();
    var entry = rateCounts.get(ip);
    if (!entry || now > entry.resetAt) {
      entry = { count: 0, resetAt: now + RATE_LIMIT_WINDOW_MS };
      rateCounts.set(ip, entry);
    }

    entry.count++;
    if (entry.count > limitPerMinute) {
      return res.status(429).json({ error: 'Rate limit exceeded. Try again later.' });
    }

    next();
  };
}

function registerVaultRoutes(router, vault, dataDir) {
  var base = `/api/${vault.toolPrefix}`;

  router.get(`${base}/changes`, function (req, res) {
    if (!dataDir) {
      return res.json({ enabled: false, entries: [] });
    }

    res.json({ enabled: true, entries: readChangeHistory(dataDir, vault.toolPrefix) });
  });

  router.get(`${base}/changes/:id`, function (req, res) {
    if (!dataDir) {
      return res.status(404).json({ error: 'change tracking is disabled' });
    }

    var entry = readChangeEntry(dataDir, vault.toolPrefix, req.params.id);
    if (!entry) {
      return res.status(404).json({ error: 'unknown change entry' });
    }

    res.json(entry);
  });
}
