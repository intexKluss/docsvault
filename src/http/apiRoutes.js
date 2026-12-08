import { Router } from 'express';
import { createRateLimit } from '../chat/rateLimiter.js';
import { readChangeHistory, readChangeEntry } from '../vault/changeTracker.js';
import { readIntEnv } from './env.js';
import { GENERIC_ERROR_MESSAGE } from './httpError.js';

var FILE_LIST_PATH = /^\/chats\/[^/]+\/files$/;
var TRACKING_DISABLED_MESSAGE = 'Der Änderungsverlauf ist abgeschaltet.';
var UNKNOWN_CHANGE_MESSAGE = 'Diesen Eintrag im Änderungsverlauf gibt es nicht.';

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
    console.error(`[api] ${req.method} ${req.baseUrl}${req.path} failed: ${err.message}`);
    res.status(500).json({ error: GENERIC_ERROR_MESSAGE });
  });

  return router;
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
      return res.status(404).json({ error: TRACKING_DISABLED_MESSAGE });
    }

    var entry = readChangeEntry(dataDir, vault.toolPrefix, req.params.id);
    if (!entry) {
      return res.status(404).json({ error: UNKNOWN_CHANGE_MESSAGE });
    }

    res.json(entry);
  });
}
