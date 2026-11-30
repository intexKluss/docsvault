import { Router } from 'express';
import { handleSearch } from './tools/search.js';
import { handleRead } from './tools/read.js';
import { DEFAULT_READ_LENGTH } from './tools/vault.js';
import { handleList } from './tools/list.js';
import { handleOverview } from './tools/overview.js';
import { handleStatus } from './tools/status.js';
import { readChangeHistory, readChangeEntry } from './change-tracker.js';

var API_RATE_LIMIT = parseInt(process.env.API_RATE_LIMIT_PER_MIN || '60', 10);
var REST_DEFAULT_MAX_RESULTS = 10;

var apiRateCounts = new Map();

setInterval(() => {
  var now = Date.now();
  for (var [ip, entry] of apiRateCounts) {
    if (now > entry.resetAt) {
      apiRateCounts.delete(ip);
    }
  }
}, 60000).unref();

export function createApiRouter(vaultRegistry, dataDir) {
  var router = Router();
  router.use('/api', apiRateLimit);

  router.get('/api/health', (req, res) => {
    res.json({ status: 'ok', vaults: vaultRegistry.length });
  });

  var vaultSummaries = [];
  for (var vaultIndex = 0; vaultIndex < vaultRegistry.length; vaultIndex++) {
    var vault = vaultRegistry[vaultIndex];
    vaultSummaries.push({ toolPrefix: vault.toolPrefix, name: vault.name, description: vault.description });
    registerVaultRoutes(router, vault, dataDir);
  }

  router.get('/api/vaults', (req, res) => {
    res.json({ vaults: vaultSummaries });
  });

  router.use('/api', (err, req, res, next) => {
    console.error(`[api] error: ${err.message}`);
    res.status(500).json({ error: 'Internal server error' });
  });

  return router;
}

function apiRateLimit(req, res, next) {
  var ip = req.ip || req.socket.remoteAddress || 'unknown';
  var now = Date.now();
  var entry = apiRateCounts.get(ip);
  if (!entry || now > entry.resetAt) {
    entry = { count: 0, resetAt: now + 60000 };
    apiRateCounts.set(ip, entry);
  }

  entry.count++;
  if (entry.count > API_RATE_LIMIT) {
    return res.status(429).json({ error: 'Rate limit exceeded. Try again later.' });
  }
  next();
}

function registerVaultRoutes(router, vault, dataDir) {
  var base = `/api/${vault.toolPrefix}`;

  router.get(`${base}/search`, (req, res) => {
    var query = req.query.query;
    if (typeof query !== 'string' || !query.trim()) {
      return res.status(400).json({ error: 'query parameter required' });
    }

    var responseFormat = 'detailed';
    if (req.query.response_format === 'concise') {
      responseFormat = 'concise';
    }

    var results = handleSearch(vault.path, {
      query: query.trim(),
      section: req.query.section || undefined,
      max_results: clampInt(req.query.max_results, 1, 100, REST_DEFAULT_MAX_RESULTS),
      context_lines: clampInt(req.query.context_lines, 0, 20, 3),
      response_format: responseFormat,
      max_tokens: clampInt(req.query.max_tokens, 50, 50000, undefined),
    });
    if (results.error) {
      return res.status(400).json(results);
    }
    res.json(results);
  });

  router.get(`${base}/read`, (req, res) => {
    var docPath = req.query.path;
    if (typeof docPath !== 'string' || !docPath.trim()) {
      return res.status(400).json({ error: 'path parameter required' });
    }

    var heading = req.query.heading;
    if (heading !== undefined && typeof heading !== 'string') {
      return res.status(400).json({ error: 'heading parameter must be a string' });
    }

    var locator = req.query.locator;
    if (locator !== undefined && typeof locator !== 'string') {
      return res.status(400).json({ error: 'locator parameter must be a string' });
    }

    var result = handleRead(vault.path, {
      path: docPath.trim(),
      heading: heading || undefined,
      locator: locator || undefined,
      max_length: clampInt(req.query.max_length, 1, 200000, DEFAULT_READ_LENGTH),
      max_tokens: clampInt(req.query.max_tokens, 50, 50000, undefined),
    });
    if (result.error) {
      return res.status(404).json(result);
    }
    res.json(result);
  });

  router.get(`${base}/list`, (req, res) => {
    var section = req.query.section;
    if (typeof section !== 'string' || !section.trim()) {
      return res.status(400).json({ error: 'section parameter required' });
    }

    var files = handleList(vault.path, {
      section: section.trim(),
      subfolder: req.query.subfolder || undefined,
    });
    if (files.error) {
      return res.status(400).json(files);
    }
    res.json(files);
  });

  router.get(`${base}/overview`, (req, res) => {
    res.json({ text: handleOverview(vault.path, { section: req.query.section || undefined }, vault.name) });
  });

  router.get(`${base}/status`, (req, res) => {
    res.json(handleStatus(vault.path));
  });

  router.get(`${base}/changes`, (req, res) => {
    if (!dataDir) {
      return res.json({ enabled: false, entries: [] });
    }
    res.json({ enabled: true, entries: readChangeHistory(dataDir, vault.toolPrefix) });
  });

  router.get(`${base}/changes/:id`, (req, res) => {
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

function clampInt(value, min, max, fallback) {
  var parsed = parseInt(value, 10);
  if (Number.isNaN(parsed)) {
    return fallback;
  }

  return Math.max(min, Math.min(max, parsed));
}
