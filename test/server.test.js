import assert from 'node:assert/strict';
import { mkdtempSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, describe, it } from 'node:test';
import { WebSocket } from 'ws';
import { createServer } from '../src/server.js';
import { fakeBridge } from './helpers/fakeBridge.js';
import { startTestServer } from './helpers/testServer.js';
import { waitForOpen } from './helpers/websocket.js';

var SEARCH_VAULTS = {
  otris: {
    meta: { name: 'otris', description: 'Test otris vault', toolPrefix: 'otris' },
    files: {
      'portalscript-api/DocFile.md': '# DocFile\n\nEine Klasse für Dateien.',
      'manifest.json': '{"crawledAt":"2026-12-03T13:46:35.993Z"}',
      'portalscript-api/FileType.md': '# FileType\n\nDateityp Klasse.',
      'portalscript-api/Duplicate.md': '# Duplicate\n\n## First\n\n### Details\n\nFirst section body.\n\n## Second\n\n### Details\n\nNestedLocatorNeedle belongs to the second section.',
      'portalscript-api/Guide.md': '# Guide\n\nGeneric intro.\n\n## UniqueHeading\n\nGeneric body.',
      'portalscript-api/HeadingOnly.md': '# Heading Page\n\nGeneric intro.\n\n## UniqueHeading\n\nGeneric body.',
      'portalscript-api/MultiHeading.md': '# Heading Page\n\nGeneric intro.\n\n## Unique Heading Name\n\nGeneric body.',
      'portalscript-api/TopHeading.md': '# UniqueTopHeading\n\nGeneric body.',
      'SpecialFolder/Page.md': '# Page\n\nBodyNeedle appears without the parent folder name.',
      'howtos/upload.md': '# Upload\n\nDoc Upload Anleitung.',
      'portalscript-api/Long.md': '# Long\n\n' + 'Langer REST Inhalt. '.repeat(2000),
    },
  },
};
describe('Server', function () {
  var testServer;
  var baseUrl;

  before(async function () {
    testServer = await startTestServer(SEARCH_VAULTS);
    baseUrl = `http://127.0.0.1:${testServer.port}`;
  });

  after(function () {
    testServer.close();
    setTimeout(function () {
      process.exit(0);
    }, 500);
  });

  describe('Static files', function () {
    it('serves index.html at root', async function () {
      var response = await fetch(`${baseUrl}/`);
      assert.equal(response.status, 200);
      var html = await response.text();
      assert.ok(html.includes('<!DOCTYPE html>'));
      assert.ok(html.includes('docsvault'));
    });

    it('sets CSP header', async function () {
      var response = await fetch(`${baseUrl}/`);
      var csp = response.headers.get('content-security-policy');
      assert.ok(csp);
      assert.ok(csp.includes("default-src 'self'"));
      assert.ok(csp.includes("script-src 'self';"));
    });
  });

  it('builds the search index before createServer returns', async function (testContext) {
    await new Promise(function (resolve) {
      setImmediate(resolve);
    });

    var logMock = testContext.mock.method(console, 'log', function () {});
    var dataDir = mkdtempSync(join(tmpdir(), 'docsvault-data-'));
    var started = await createServer({ port: 0, bridge: fakeBridge(), dataDir });
    started.server.close();
    rmSync(dataDir, { recursive: true, force: true });

    var sawIndex = false;
    for (var callIndex = 0; callIndex < logMock.mock.calls.length; callIndex++) {
      if (/^\[server\] otris \d+ pages, \d+ sections indexed in \d+ ms$/.test(logMock.mock.calls[callIndex].arguments[0])) {
        sawIndex = true;
        break;
      }
    }
    assert.ok(sawIndex);
  });

  it('gives codex an empty working folder under DATA_DIR', function () {
    assert.deepEqual(readdirSync(join(testServer.dataDir, 'codexCwd')), []);
  });

  describe('REST API', function () {
    it('GET /api/health returns ok', async function () {
      var response = await fetch(`${baseUrl}/api/health`);
      assert.equal(response.status, 200);
      var health = await response.json();
      assert.equal(health.status, 'ok');
    });

    it('GET /api/vaults lists available vaults', async function () {
      var response = await fetch(`${baseUrl}/api/vaults`);
      assert.equal(response.status, 200);
      var vaultListing = await response.json();
      assert.ok(Array.isArray(vaultListing.vaults));

      assert.deepEqual(vaultListing.vaults, [{ toolPrefix: 'otris', name: 'otris', description: 'Test otris vault', crawledAt: '2026-12-03T13:46:35.993Z' }]);
    });
  });

  describe('WebSocket', function () {
    it('accepts same-origin connections for arbitrary hosts', async function () {
      var ws = new WebSocket(`ws://127.0.0.1:${testServer.port}`, {
        headers: { Host: `testserver.intern:${testServer.port}` },
        origin: `http://testserver.intern:${testServer.port}`,
      });
      await waitForOpen(ws);
      ws.close();
    });

    it('rejects cross-origin connections', async function () {
      var ws = new WebSocket(`ws://127.0.0.1:${testServer.port}`, {
        origin: 'http://evil.example',
      });
      var outcome = await new Promise(function (resolve) {
        ws.on('unexpected-response', function (request, response) {
          resolve({ status: response.statusCode });
        });
        ws.on('error', function () {
          resolve({ status: 'error' });
        });
        ws.on('open', function () {
          resolve({ status: 'open' });
        });
      });
      assert.notEqual(outcome.status, 'open');
      ws.close();
    });
  });

  describe('MCP endpoints', function () {
    it('GET /mcp returns 405', async function () {
      var response = await fetch(`${baseUrl}/mcp`);
      assert.equal(response.status, 405);
    });

    it('DELETE /mcp returns 405', async function () {
      var response = await fetch(`${baseUrl}/mcp`, { method: 'DELETE' });
      assert.equal(response.status, 405);
    });

    it('GET and DELETE on the chat endpoint return 405', async function () {
      var getResponse = await fetch(`${baseUrl}/mcp/chat/abc`);
      var deleteResponse = await fetch(`${baseUrl}/mcp/chat/abc`, { method: 'DELETE' });
      assert.equal(getResponse.status, 405);
      assert.equal(deleteResponse.status, 405);
    });

    it('answers a missing or unknown sse session in German', async function () {
      var missingResponse = await fetch(`${baseUrl}/messages`, { method: 'POST', body: '{}' });
      var unknownResponse = await fetch(`${baseUrl}/messages?sessionId=x`, { method: 'POST', body: '{}' });

      assert.equal(missingResponse.status, 400);
      assert.deepEqual(await missingResponse.json(), { error: 'Der Parameter sessionId fehlt.' });
      assert.equal(unknownResponse.status, 400);
      assert.deepEqual(await unknownResponse.json(), { error: 'Diese SSE Sitzung gibt es nicht.' });
    });
  });
});
