import { Router } from 'express';
import { readChangeHistory, readChangeEntry } from './change-tracker.js';
import { readIntEnv } from './env.js';
import { handleList } from './tools/list.js';
import { handleOverview } from './tools/overview.js';
import { handleRead } from './tools/read.js';
import { handleSearch } from './tools/search.js';
import { handleStatus } from './tools/status.js';
import { DEFAULT_READ_LENGTH } from './tools/vault.js';

var API_RATE_LIMIT = readIntEnv('API_RATE_LIMIT_PER_MIN', 60);
var RATE_LIMIT_WINDOW_MS = 60000;
var REST_DEFAULT_MAX_RESULTS = 10;
var MAX_RESULTS_LIMIT = 100;
var DEFAULT_CONTEXT_LINES = 3;
var MAX_CONTEXT_LINES = 20;
var MIN_TOKEN_BUDGET = 50;
var MAX_TOKEN_BUDGET = 50000;
var MAX_READ_LENGTH = 200000;

var apiRateCounts = new Map();

setInterval(function () {
  var now = Date.now();
  for (var [ip, entry] of apiRateCounts) {
    if (now > entry.resetAt) {
      apiRateCounts.delete(ip);
    }
  }
}, RATE_LIMIT_WINDOW_MS).unref();

export function createApiRouter(vaultRegistry, dataDir) {
  var router = Router();
  router.use('/api', apiRateLimit);

  router.get('/api/health', function (req, res) {
    res.json({ status: 'ok', vaults: vaultRegistry.length });
  });

  var vaultSummaries = [];
  for (var vaultIndex = 0; vaultIndex < vaultRegistry.length; vaultIndex++) {
    var vault = vaultRegistry[vaultIndex];
    vaultSummaries.push({ toolPrefix: vault.toolPrefix, name: vault.name, description: vault.description });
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

function apiRateLimit(req, res, next) {
  var ip = req.ip || req.socket.remoteAddress || 'unknown';
  var now = Date.now();
  var entry = apiRateCounts.get(ip);
  if (!entry || now > entry.resetAt) {
    entry = { count: 0, resetAt: now + RATE_LIMIT_WINDOW_MS };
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

  router.get(`${base}/search`, function (req, res) {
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
      max_results: parseQueryInt(req.query.max_results, 1, MAX_RESULTS_LIMIT, REST_DEFAULT_MAX_RESULTS),
      context_lines: parseQueryInt(req.query.context_lines, 0, MAX_CONTEXT_LINES, DEFAULT_CONTEXT_LINES),
      response_format: responseFormat,
      max_tokens: parseQueryInt(req.query.max_tokens, MIN_TOKEN_BUDGET, MAX_TOKEN_BUDGET, undefined),
    });
    sendResult(res, results, 400);
  });

  router.get(`${base}/read`, function (req, res) {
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

    var doc = handleRead(vault.path, {
      path: docPath.trim(),
      heading: heading || undefined,
      locator: locator || undefined,
      max_length: parseQueryInt(req.query.max_length, 1, MAX_READ_LENGTH, DEFAULT_READ_LENGTH),
      max_tokens: parseQueryInt(req.query.max_tokens, MIN_TOKEN_BUDGET, MAX_TOKEN_BUDGET, undefined),
    });
    sendResult(res, doc, 404);
  });

  router.get(`${base}/list`, function (req, res) {
    var section = req.query.section;
    if (typeof section !== 'string' || !section.trim()) {
      return res.status(400).json({ error: 'section parameter required' });
    }

    var files = handleList(vault.path, {
      section: section.trim(),
      subfolder: req.query.subfolder || undefined,
    });
    sendResult(res, files, 400);
  });

  router.get(`${base}/overview`, function (req, res) {
    res.json({ text: handleOverview(vault.path, { section: req.query.section || undefined }, vault.name) });
  });

  router.get(`${base}/status`, function (req, res) {
    res.json(handleStatus(vault.path));
  });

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

function parseQueryInt(value, min, max, fallback) {
  var parsed = parseInt(value, 10);
  if (Number.isNaN(parsed)) {
    return fallback;
  }

  return Math.max(min, Math.min(max, parsed));
}

function sendResult(res, result, errorStatus) {
  if (result.error) {
    res.status(errorStatus).json(result);
    return;
  }

  res.json(result);
}
