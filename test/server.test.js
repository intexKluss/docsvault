import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { createServer } from '../src/server.js';
import { clearVaultCache } from '../src/tools/vault-cache.js';
import { createTempVaultsRoot } from './helpers/temp-vault.js';

// minimaler fake-bridge für die ws-tests. warmUp ist sofort fertig, send liefert
// einen kurzen stream. deterministisch, keine echten subprozesse.
function fakeBridge(warmUpError) {
  return {
    async createSession(toolPrefix) {
      let ready = false;
      let destroyed = false;
      return {
        toolPrefix,
        get ready() { return ready; },
        get destroyed() { return destroyed; },
        async warmUp() {
          if (warmUpError) throw new Error(warmUpError);
          ready = true;
        },
        async *send() {
          yield { type: 'chunk', content: 'ok' };
          yield { type: 'done' };
        },
        async destroy() { destroyed = true; },
      };
    },
  };
}

// sammelt ws-frames bis ein frame mit einem der erwarteten typen kommt.
function waitForType(ws, types, timeoutMs = 3000) {
  const want = new Set(Array.isArray(types) ? types : [types]);
  const seen = [];
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      ws.off('message', onMsg);
      reject(new Error(`timeout waiting for ${[...want].join('|')}, saw: ${seen.map(m => m.type).join(',')}`));
    }, timeoutMs);
    function onMsg(data) {
      const msg = JSON.parse(data.toString());
      seen.push(msg);
      if (want.has(msg.type)) {
        clearTimeout(timer);
        ws.off('message', onMsg);
        resolve({ msg, seen });
      }
    }
    ws.on('message', onMsg);
  });
}

// server.test nutzt einen fixture-vault (otris-Content liegt nicht mehr im repo)
const { root: TEST_VAULTS_ROOT, cleanup: cleanupTestVaults } = createTempVaultsRoot({
  'otris': {
    meta: { name: 'otris', description: 'Test otris vault', toolPrefix: 'otris' },
    files: {
      'portalscript-api/DocFile.md': '# DocFile\n\nEine Klasse für Dateien.',
      'portalscript-api/FileType.md': '# FileType\n\nDateityp-Klasse.',
      'portalscript-api/Duplicate.md': '# Duplicate\n\n## First\n\n### Details\n\nFirst section body.\n\n## Second\n\n### Details\n\nNestedLocatorNeedle belongs to the second section.',
      'portalscript-api/Guide.md': '# Guide\n\nGeneric intro.\n\n## UniqueHeading\n\nGeneric body.',
      'portalscript-api/HeadingOnly.md': '# Heading Page\n\nGeneric intro.\n\n## UniqueHeading\n\nGeneric body.',
      'portalscript-api/MultiHeading.md': '# Heading Page\n\nGeneric intro.\n\n## Unique Heading Name\n\nGeneric body.',
      'portalscript-api/TopHeading.md': '# UniqueTopHeading\n\nGeneric body.',
      'SpecialFolder/Page.md': '# Page\n\nBodyNeedle appears without the parent folder name.',
      'howtos/upload.md': '# Upload\n\nDoc-Upload Anleitung.',
      'portalscript-api/Long.md': '# Long\n\n' + 'Langer REST-Inhalt. '.repeat(2000),
    },
  },
});

describe('Server', () => {
  let server, port, baseUrl;

  before(async () => {
    process.env.ALLOW_NO_ORIGIN = 'true';
    process.env.VAULTS_ROOT = TEST_VAULTS_ROOT;
    const result = await createServer({ port: 0 });
    server = result.server;
    port = result.port;
    baseUrl = `http://127.0.0.1:${port}`;
  });

  after(() => {
    delete process.env.ALLOW_NO_ORIGIN;
    delete process.env.VAULTS_ROOT;
    cleanupTestVaults();
    server.close();
    // force exit: bridge warmup keeps event loop alive
    setTimeout(() => process.exit(0), 500);
  });

  describe('Static files', () => {
    it('serves index.html at root', async () => {
      const res = await fetch(`${baseUrl}/`);
      assert.equal(res.status, 200);
      const text = await res.text();
      assert.ok(text.includes('<!DOCTYPE html>'));
      assert.ok(text.includes('docsvault'));
    });

    it('sets CSP header', async () => {
      const res = await fetch(`${baseUrl}/`);
      const csp = res.headers.get('content-security-policy');
      assert.ok(csp);
      assert.ok(csp.includes("default-src 'self'"));
    });
  });

  it('builds the search index before createServer returns', async () => {
    await new Promise(resolve => setImmediate(resolve));
    clearVaultCache(join(TEST_VAULTS_ROOT, 'otris'));

    var logs = [];
    var originalLog = console.log;
    console.log = function (message) {
      logs.push(message);
    };

    var result;
    try {
      result = await createServer({ port: 0, bridge: fakeBridge() });
    } finally {
      console.log = originalLog;
    }

    result.server.close();
    var sawIndex = false;
    for (var i = 0; i < logs.length; i++) {
      if (logs[i].startsWith('[server] otris: ')) sawIndex = true;
    }
    assert.ok(sawIndex);
  });

  describe('REST API', () => {
    it('GET /api/health returns ok', async () => {
      const res = await fetch(`${baseUrl}/api/health`);
      assert.equal(res.status, 200);
      const data = await res.json();
      assert.equal(data.status, 'ok');
    });

    it('GET /api/vaults lists available vaults', async () => {
      const res = await fetch(`${baseUrl}/api/vaults`);
      assert.equal(res.status, 200);
      const data = await res.json();
      assert.ok(Array.isArray(data.vaults));
      assert.ok(data.vaults.some(v => v.toolPrefix === 'otris'));
    });

    it('GET /api/otris/status returns vault status', async () => {
      const res = await fetch(`${baseUrl}/api/otris/status`);
      assert.equal(res.status, 200);
      const data = await res.json();
      assert.ok(data.status);
    });

    it('GET /api/otris/search requires query param', async () => {
      const res = await fetch(`${baseUrl}/api/otris/search`);
      assert.equal(res.status, 400);
    });

    it('GET /api/otris/search works with valid query', async () => {
      const res = await fetch(`${baseUrl}/api/otris/search?query=DocFile`);
      assert.equal(res.status, 200);
      const data = await res.json();
      assert.ok(Array.isArray(data));
      assert.ok(Array.isArray(data[0].matches));
      assert.ok(data[0].matches.length >= 1, 'title-only detailed hit needs a synthetic match');
    });

    it('keeps parent-folder path matches in the legacy detailed shape', async () => {
      var response = await fetch(`${baseUrl}/api/otris/search?query=SpecialFolder`);
      assert.equal(response.status, 200);
      var results = await response.json();
      var page;
      for (var resultIndex = 0; resultIndex < results.length; resultIndex++) {
        if (results[resultIndex].file === 'SpecialFolder/Page') page = results[resultIndex];
      }

      assert.ok(page);
      assert.equal(page.titleMatch, true);
      assert.ok(page.matches.length >= 1);
      assert.match(page.matches[0].text, /SpecialFolder/);
    });

    it('marks a mixed path and body query as a legacy titleMatch', async () => {
      var response = await fetch(`${baseUrl}/api/otris/search?query=SpecialFolder%20BodyNeedle`);
      assert.equal(response.status, 200);
      var results = await response.json();
      var page;
      for (var resultIndex = 0; resultIndex < results.length; resultIndex++) {
        if (results[resultIndex].file === 'SpecialFolder/Page') page = results[resultIndex];
      }

      assert.ok(page);
      assert.equal(page.titleMatch, true);
      var sawBodyNeedle = false;
      for (var matchIndex = 0; matchIndex < page.matches.length; matchIndex++) {
        if (/BodyNeedle/.test(page.matches[matchIndex].text)) sawBodyNeedle = true;
      }
      assert.equal(sawBodyNeedle, true);
    });

    it('does not mark partial path words as a legacy titleMatch', async () => {
      var response = await fetch(`${baseUrl}/api/otris/search?query=Special`);
      assert.equal(response.status, 200);
      var results = await response.json();
      var page;
      for (var resultIndex = 0; resultIndex < results.length; resultIndex++) {
        if (results[resultIndex].file === 'SpecialFolder/Page') page = results[resultIndex];
      }

      assert.ok(page);
      assert.equal(page.titleMatch, false);
    });

    it('returns a synthetic detailed match for a heading-only hit', async () => {
      var response = await fetch(`${baseUrl}/api/otris/search?query=UniqueHeading`);
      assert.equal(response.status, 200);
      var results = await response.json();
      var page;
      for (var resultIndex = 0; resultIndex < results.length; resultIndex++) {
        if (results[resultIndex].file === 'portalscript-api/HeadingOnly') page = results[resultIndex];
      }

      assert.ok(page);
      assert.equal(page.matches.length, 1);
      assert.equal(page.matches[0].text, 'UniqueHeading');
      assert.equal(page.matches[0].line, 5);
      assert.equal(page.matches[0].heading, 'UniqueHeading');
    });

    it('returns the structural H1 as a synthetic detailed match', async () => {
      var response = await fetch(`${baseUrl}/api/otris/search?query=UniqueTopHeading`);
      assert.equal(response.status, 200);
      var results = await response.json();
      var page;
      for (var resultIndex = 0; resultIndex < results.length; resultIndex++) {
        if (results[resultIndex].file === 'portalscript-api/TopHeading') page = results[resultIndex];
      }

      assert.ok(page);
      assert.equal(page.headings.length, 0);
      assert.equal(page.matches.length, 1);
      assert.equal(page.matches[0].text, 'UniqueTopHeading');
      assert.equal(page.matches[0].line, 1);
      assert.equal(page.matches[0].heading, 'UniqueTopHeading');
    });

    it('prefers a concrete H2 match over the title fallback', async () => {
      var response = await fetch(`${baseUrl}/api/otris/search?query=Guide%20UniqueHeading`);
      assert.equal(response.status, 200);
      var results = await response.json();
      var page;
      for (var resultIndex = 0; resultIndex < results.length; resultIndex++) {
        if (results[resultIndex].file === 'portalscript-api/Guide') page = results[resultIndex];
      }

      assert.ok(page);
      assert.equal(page.titleMatch, true);
      assert.equal(page.matches.length, 1);
      assert.equal(page.matches[0].text, 'UniqueHeading');
      assert.equal(page.matches[0].line, 5);
      assert.equal(page.matches[0].heading, 'UniqueHeading');
    });

    it('returns a partially matched multi-token heading as the synthetic match', async () => {
      var response = await fetch(`${baseUrl}/api/otris/search?query=Unique`);
      assert.equal(response.status, 200);
      var results = await response.json();
      var page;
      for (var resultIndex = 0; resultIndex < results.length; resultIndex++) {
        if (results[resultIndex].file === 'portalscript-api/MultiHeading') page = results[resultIndex];
      }

      assert.ok(page);
      assert.equal(page.matches.length, 1);
      assert.equal(page.matches[0].text, 'Unique Heading Name');
      assert.equal(page.matches[0].line, 5);
      assert.equal(page.matches[0].heading, 'Unique Heading Name');
    });

    it('GET /api/otris/search returns concise snippets on request', async () => {
      var res = await fetch(`${baseUrl}/api/otris/search?query=DocFile&response_format=concise`);
      assert.equal(res.status, 200);
      var data = await res.json();
      assert.ok(typeof data[0].snippet === 'string');
      assert.equal(data[0].matches, undefined);
    });

    it('chains a duplicate heading search result to the exact section', async () => {
      var searchResponse = await fetch(`${baseUrl}/api/otris/search?query=NestedLocatorNeedle&response_format=concise`);
      assert.equal(searchResponse.status, 200);
      var results = await searchResponse.json();
      assert.equal(results[0].file, 'portalscript-api/Duplicate');
      assert.equal(results[0].headings[0], 'Details');
      assert.equal(typeof results[0].locator, 'string');

      var path = encodeURIComponent(results[0].file);
      var locator = encodeURIComponent(results[0].locator);
      var readResponse = await fetch(`${baseUrl}/api/otris/read?path=${path}&locator=${locator}`);
      assert.equal(readResponse.status, 200);
      var doc = await readResponse.json();
      assert.match(doc.content, /NestedLocatorNeedle/);
      assert.doesNotMatch(doc.content, /First section body/);
    });

    it('GET /api/otris/search clamps max_results', async () => {
      const res = await fetch(`${baseUrl}/api/otris/search?query=test&max_results=999999`);
      assert.equal(res.status, 200);
    });

    it('GET /api/otris/search handles non-numeric max_results', async () => {
      const res = await fetch(`${baseUrl}/api/otris/search?query=test&max_results=abc`);
      assert.equal(res.status, 200);
    });

    it('GET /api/otris/search clamps fractional max_tokens to the minimum budget', async () => {
      var res = await fetch(`${baseUrl}/api/otris/search?query=FileType&response_format=concise&max_tokens=0.1`);
      assert.equal(res.status, 200);
      var data = await res.json();
      assert.equal(data.length, 1);
      assert.ok(JSON.stringify(data).length <= 50 * 4);
    });

    it('GET /api/otris/read requires path param', async () => {
      const res = await fetch(`${baseUrl}/api/otris/read`);
      assert.equal(res.status, 400);
    });

    it('GET /api/otris/read rejects repeated heading parameters', async () => {
      var response = await fetch(`${baseUrl}/api/otris/read?path=portalscript-api/Guide&heading=Guide&heading=UniqueHeading`);
      assert.equal(response.status, 400);
    });

    it('GET /api/otris/read rejects repeated locator parameters', async () => {
      var response = await fetch(`${baseUrl}/api/otris/read?path=portalscript-api/Guide&locator=L1&locator=L5`);
      assert.equal(response.status, 400);
    });

    it('GET /api/otris/read accepts a single heading parameter', async () => {
      var response = await fetch(`${baseUrl}/api/otris/read?path=portalscript-api/Guide&heading=UniqueHeading`);
      assert.equal(response.status, 200);
      var document = await response.json();
      assert.equal(document.mode, 'heading');
      assert.match(document.content, /Generic body/);
    });

    it('GET /api/otris/read accepts a single locator parameter', async () => {
      var response = await fetch(`${baseUrl}/api/otris/read?path=portalscript-api/Guide&locator=L5`);
      assert.equal(response.status, 200);
      var document = await response.json();
      assert.equal(document.mode, 'heading');
      assert.match(document.content, /UniqueHeading/);
    });

    it('GET /api/otris/read returns 404 for missing doc', async () => {
      const res = await fetch(`${baseUrl}/api/otris/read?path=nonexistent/doc`);
      assert.equal(res.status, 404);
    });

    it('GET /api/otris/read permits an explicit 200000 character REST read', async () => {
      var res = await fetch(`${baseUrl}/api/otris/read?path=portalscript-api/Long&max_length=200000`);
      assert.equal(res.status, 200);
      var data = await res.json();
      assert.ok(data.content.length > 25000);
    });

    it('GET /api/otris/list requires section param', async () => {
      const res = await fetch(`${baseUrl}/api/otris/list`);
      assert.equal(res.status, 400);
    });

    it('GET /api/otris/overview works without params', async () => {
      const res = await fetch(`${baseUrl}/api/otris/overview`);
      assert.equal(res.status, 200);
      const data = await res.json();
      assert.ok(data.text);
    });

    it('GET /api/otris/search rejects empty query', async () => {
      const res = await fetch(`${baseUrl}/api/otris/search?query=`);
      assert.equal(res.status, 400);
    });

    it('GET /api/otris/search rejects whitespace query', async () => {
      const res = await fetch(`${baseUrl}/api/otris/search?query=%20%20`);
      assert.equal(res.status, 400);
    });

    it('GET /api/otris/list returns array for valid section', async () => {
      const res = await fetch(`${baseUrl}/api/otris/list?section=portalscript-api`);
      assert.equal(res.status, 200);
      const data = await res.json();
      assert.ok(Array.isArray(data));
    });
  });

  describe('WebSocket', () => {
    it('accepts connections and sends session_init', async () => {
      const { default: WebSocket } = await import('ws');
      const ws = new WebSocket(`ws://127.0.0.1:${port}`);
      const msg = await new Promise((resolve, reject) => {
        ws.on('message', data => resolve(JSON.parse(data.toString())));
        ws.on('error', reject);
      });
      assert.equal(msg.type, 'session_init');
      ws.close();
    });

    // der server-ip-fall: seite wird über irgendeine ip/domain aufgerufen die
    // weder localhost noch ALLOWED_ORIGINS ist. same-origin (Origin-host ==
    // Host-header) muss trotzdem reinkommen, sonst ist der web-chat auf jedem
    // deployment ohne exakt passendes ALLOWED_ORIGINS tot.
    it('accepts same-origin connections for arbitrary hosts', async () => {
      const { default: WebSocket } = await import('ws');
      const ws = new WebSocket(`ws://127.0.0.1:${port}`, {
        headers: { Host: `testserver.intern:${port}` },
        origin: `http://testserver.intern:${port}`,
      });
      const msg = await new Promise((resolve, reject) => {
        ws.on('message', data => resolve(JSON.parse(data.toString())));
        ws.on('error', reject);
      });
      assert.equal(msg.type, 'session_init');
      ws.close();
    });

    it('rejects cross-origin connections', async () => {
      const { default: WebSocket } = await import('ws');
      const ws = new WebSocket(`ws://127.0.0.1:${port}`, {
        origin: 'http://evil.example',
      });
      const result = await new Promise((resolve) => {
        ws.on('unexpected-response', (_req, res) => resolve({ status: res.statusCode }));
        ws.on('error', () => resolve({ status: 'error' }));
        ws.on('open', () => resolve({ status: 'open' }));
      });
      assert.notEqual(result.status, 'open');
      ws.close();
    });
  });

  describe('MCP endpoints', () => {
    it('GET /mcp returns 405', async () => {
      const res = await fetch(`${baseUrl}/mcp`);
      assert.equal(res.status, 405);
    });

    it('DELETE /mcp returns 405', async () => {
      const res = await fetch(`${baseUrl}/mcp`, { method: 'DELETE' });
      assert.equal(res.status, 405);
    });
  });

  // eigener server mit injiziertem fake-bridge und 2 vaults (kein auto-warmup,
  // select_vault wird gebraucht). low rate-limit für den spam-test.
  describe('WebSocket select_vault + ordering', () => {
    let fbServer, fbPort;
    let fbCleanup;
    let WebSocket;

    before(async () => {
      ({ default: WebSocket } = await import('ws'));
      const { root, cleanup } = createTempVaultsRoot({
        'va': { meta: { name: 'va', description: 'Vault A', toolPrefix: 'va' }, files: { 'x/a.md': '# A' } },
        'vb': { meta: { name: 'vb', description: 'Vault B', toolPrefix: 'vb' }, files: { 'x/b.md': '# B' } },
      });
      fbCleanup = cleanup;
      process.env.VAULTS_ROOT = root;
      process.env.RATE_LIMIT_PER_MIN = '3';
      const result = await createServer({ port: 0, bridge: fakeBridge() });
      fbServer = result.server;
      fbPort = result.port;
    });

    after(() => {
      delete process.env.RATE_LIMIT_PER_MIN;
      process.env.VAULTS_ROOT = TEST_VAULTS_ROOT;
      fbCleanup();
      fbServer.close();
    });

    function connect() {
      return new Promise((resolve, reject) => {
        const ws = new WebSocket(`ws://127.0.0.1:${fbPort}`);
        ws.on('open', () => resolve(ws));
        ws.on('error', reject);
      });
    }

    // läuft VOR dem spam-test, damit das per-IP rate-limit noch budget hat.
    it('does not lock the vault selector after a rejected first message', async () => {
      const ws = await connect();
      // erste nachricht ist ungültig (leer) -> validierung schlägt fehl (vor dem
      // rate-limit, verbraucht also kein budget). messageSent darf NICHT gesetzt werden.
      const errP = waitForType(ws, ['error'], 3000);
      ws.send(JSON.stringify({ type: 'message', content: '   ' }));
      const { msg: err } = await errP;
      assert.match(err.message, /leer/i);

      // select_vault muss danach noch funktionieren (selector nicht gelockt).
      const readyP = waitForType(ws, ['session_ready', 'error'], 3000);
      ws.send(JSON.stringify({ type: 'select_vault', toolPrefix: 'va' }));
      const { msg: ready } = await readyP;
      assert.equal(ready.type, 'session_ready');
      assert.equal(ready.toolPrefix, 'va');
      ws.close();
    });

    it('rate-limits select_vault spam', async () => {
      const ws = await connect();
      // rate-limit ist 3/min pro IP. abwechselnd va/vb wählen, damit kein
      // duplikat-drop greift. sobald das budget aufgebraucht ist kommt der throttle.
      let throttled = false;
      for (let i = 0; i < 6; i++) {
        const prefix = i % 2 === 0 ? 'va' : 'vb';
        const p = waitForType(ws, ['session_ready', 'error'], 3000);
        ws.send(JSON.stringify({ type: 'select_vault', toolPrefix: prefix }));
        const { msg } = await p;
        if (msg.type === 'error' && /zu schnell/i.test(msg.message)) {
          throttled = true;
          break;
        }
      }
      assert.ok(throttled, 'select_vault spam must hit the rate limit');
      ws.close();
    });
  });

  describe('WebSocket warm-up errors', () => {
    it('sends a simple auth message to the frontend', async () => {
      var vaults = createTempVaultsRoot({
        'otris': { meta: { name: 'otris', description: 'otris', toolPrefix: 'otris' }, files: { 'x/a.md': '# A' } },
      });
      process.env.VAULTS_ROOT = vaults.root;
      var result = await createServer({
        port: 0,
        bridge: fakeBridge('Your access token could not be refreshed because your refresh token was revoked.'),
      });
      var WebSocket = (await import('ws')).default;
      var ws = new WebSocket(`ws://127.0.0.1:${result.port}`);
      var errorResult = waitForType(ws, 'error');
      await new Promise((resolve, reject) => {
        ws.on('open', resolve);
        ws.on('error', reject);
      });
      var waitResult = await errorResult;

      assert.equal(waitResult.msg.message, 'Die Anmeldung für den KI-Chat ist abgelaufen. Bitte informiere einen Administrator.');

      ws.close();
      result.server.close();
      vaults.cleanup();
      process.env.VAULTS_ROOT = TEST_VAULTS_ROOT;
    });

    it('tells the user when the chat cannot reach the docs', async () => {
      var vaults = createTempVaultsRoot({
        'otris': { meta: { name: 'otris', description: 'otris', toolPrefix: 'otris' }, files: { 'x/a.md': '# A' } },
      });
      process.env.VAULTS_ROOT = vaults.root;
      var result = await createServer({
        port: 0,
        bridge: fakeBridge('Codex Exec exited with code 1: Error: required MCP servers failed to initialize: docsvault_chat: handshaking with MCP server failed'),
      });
      var WebSocket = (await import('ws')).default;
      var ws = new WebSocket(`ws://127.0.0.1:${result.port}`);
      try {
        var errorResult = waitForType(ws, 'error');
        await new Promise((resolve, reject) => {
          ws.on('open', resolve);
          ws.on('error', reject);
        });
        var waitResult = await errorResult;

        assert.equal(waitResult.msg.message, 'Der KI-Chat erreicht die Dokumentation gerade nicht. Bitte informiere einen Administrator.');
      } finally {
        ws.close();
        result.server.close();
        vaults.cleanup();
        process.env.VAULTS_ROOT = TEST_VAULTS_ROOT;
      }
    });
  });
});
