import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { WebSocket } from 'ws';
import { createServer } from '../src/server.js';
import { clearVaultCache } from '../src/tools/vault-cache.js';
import { createTempVaultsRoot } from './helpers/temp-vault.js';

var TEST_VAULTS = createTempVaultsRoot({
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
  var server;
  var port;
  var baseUrl;

  before(async () => {
    process.env.ALLOW_NO_ORIGIN = 'true';
    process.env.VAULTS_ROOT = TEST_VAULTS.root;
    var result = await createServer({ port: 0 });
    server = result.server;
    port = result.port;
    baseUrl = `http://127.0.0.1:${port}`;
  });

  after(() => {
    delete process.env.ALLOW_NO_ORIGIN;
    delete process.env.VAULTS_ROOT;
    TEST_VAULTS.cleanup();
    server.close();
    // der warm-up der echten bridge hält die event loop offen
    setTimeout(() => process.exit(0), 500);
  });

  describe('Static files', () => {
    it('serves index.html at root', async () => {
      var res = await fetch(`${baseUrl}/`);
      assert.equal(res.status, 200);
      var text = await res.text();
      assert.ok(text.includes('<!DOCTYPE html>'));
      assert.ok(text.includes('docsvault'));
    });

    it('sets CSP header', async () => {
      var res = await fetch(`${baseUrl}/`);
      var csp = res.headers.get('content-security-policy');
      assert.ok(csp);
      assert.ok(csp.includes("default-src 'self'"));
    });
  });

  it('builds the search index before createServer returns', async () => {
    await new Promise(resolve => setImmediate(resolve));
    clearVaultCache(join(TEST_VAULTS.root, 'otris'));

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
    for (var logIndex = 0; logIndex < logs.length; logIndex++) {
      if (logs[logIndex].startsWith('[server] otris: ')) {
        sawIndex = true;
      }
    }
    assert.ok(sawIndex);
  });

  describe('REST API', () => {
    it('GET /api/health returns ok', async () => {
      var res = await fetch(`${baseUrl}/api/health`);
      assert.equal(res.status, 200);
      var data = await res.json();
      assert.equal(data.status, 'ok');
    });

    it('GET /api/vaults lists available vaults', async () => {
      var res = await fetch(`${baseUrl}/api/vaults`);
      assert.equal(res.status, 200);
      var data = await res.json();
      assert.ok(Array.isArray(data.vaults));

      var listsOtris = false;
      for (var vaultIndex = 0; vaultIndex < data.vaults.length; vaultIndex++) {
        if (data.vaults[vaultIndex].toolPrefix === 'otris') {
          listsOtris = true;
        }
      }
      assert.ok(listsOtris);
    });

    it('GET /api/otris/status returns vault status', async () => {
      var res = await fetch(`${baseUrl}/api/otris/status`);
      assert.equal(res.status, 200);
      var data = await res.json();
      assert.ok(data.status);
    });

    it('GET /api/otris/search requires query param', async () => {
      var res = await fetch(`${baseUrl}/api/otris/search`);
      assert.equal(res.status, 400);
    });

    it('GET /api/otris/search works with valid query', async () => {
      var res = await fetch(`${baseUrl}/api/otris/search?query=DocFile`);
      assert.equal(res.status, 200);
      var data = await res.json();
      assert.ok(Array.isArray(data));
      assert.ok(Array.isArray(data[0].matches));
      assert.ok(data[0].matches.length >= 1, 'title-only detailed hit needs a synthetic match');
    });

    it('keeps parent-folder path matches in the legacy detailed shape', async () => {
      var response = await fetch(`${baseUrl}/api/otris/search?query=SpecialFolder`);
      assert.equal(response.status, 200);
      var page = findPage(await response.json(), 'SpecialFolder/Page');

      assert.ok(page);
      assert.equal(page.titleMatch, true);
      assert.ok(page.matches.length >= 1);
      assert.match(page.matches[0].text, /SpecialFolder/);
    });

    it('marks a mixed path and body query as a legacy titleMatch', async () => {
      var response = await fetch(`${baseUrl}/api/otris/search?query=SpecialFolder%20BodyNeedle`);
      assert.equal(response.status, 200);
      var page = findPage(await response.json(), 'SpecialFolder/Page');

      assert.ok(page);
      assert.equal(page.titleMatch, true);
      var sawBodyNeedle = false;
      for (var matchIndex = 0; matchIndex < page.matches.length; matchIndex++) {
        if (/BodyNeedle/.test(page.matches[matchIndex].text)) {
          sawBodyNeedle = true;
        }
      }
      assert.equal(sawBodyNeedle, true);
    });

    it('does not mark partial path words as a legacy titleMatch', async () => {
      var response = await fetch(`${baseUrl}/api/otris/search?query=Special`);
      assert.equal(response.status, 200);
      var page = findPage(await response.json(), 'SpecialFolder/Page');

      assert.ok(page);
      assert.equal(page.titleMatch, false);
    });

    it('returns a synthetic detailed match for a heading-only hit', async () => {
      var response = await fetch(`${baseUrl}/api/otris/search?query=UniqueHeading`);
      assert.equal(response.status, 200);
      var page = findPage(await response.json(), 'portalscript-api/HeadingOnly');

      assert.ok(page);
      assert.equal(page.matches.length, 1);
      assert.equal(page.matches[0].text, 'UniqueHeading');
      assert.equal(page.matches[0].line, 5);
      assert.equal(page.matches[0].heading, 'UniqueHeading');
    });

    it('returns the structural H1 as a synthetic detailed match', async () => {
      var response = await fetch(`${baseUrl}/api/otris/search?query=UniqueTopHeading`);
      assert.equal(response.status, 200);
      var page = findPage(await response.json(), 'portalscript-api/TopHeading');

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
      var page = findPage(await response.json(), 'portalscript-api/Guide');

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
      var page = findPage(await response.json(), 'portalscript-api/MultiHeading');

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
      var res = await fetch(`${baseUrl}/api/otris/search?query=test&max_results=999999`);
      assert.equal(res.status, 200);
    });

    it('GET /api/otris/search handles non-numeric max_results', async () => {
      var res = await fetch(`${baseUrl}/api/otris/search?query=test&max_results=abc`);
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
      var res = await fetch(`${baseUrl}/api/otris/read`);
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
      var res = await fetch(`${baseUrl}/api/otris/read?path=nonexistent/doc`);
      assert.equal(res.status, 404);
    });

    it('GET /api/otris/read permits an explicit 200000 character REST read', async () => {
      var res = await fetch(`${baseUrl}/api/otris/read?path=portalscript-api/Long&max_length=200000`);
      assert.equal(res.status, 200);
      var data = await res.json();
      assert.ok(data.content.length > 25000);
    });

    it('GET /api/otris/list requires section param', async () => {
      var res = await fetch(`${baseUrl}/api/otris/list`);
      assert.equal(res.status, 400);
    });

    it('GET /api/otris/overview works without params', async () => {
      var res = await fetch(`${baseUrl}/api/otris/overview`);
      assert.equal(res.status, 200);
      var data = await res.json();
      assert.ok(data.text);
    });

    it('GET /api/otris/search rejects empty query', async () => {
      var res = await fetch(`${baseUrl}/api/otris/search?query=`);
      assert.equal(res.status, 400);
    });

    it('GET /api/otris/search rejects whitespace query', async () => {
      var res = await fetch(`${baseUrl}/api/otris/search?query=%20%20`);
      assert.equal(res.status, 400);
    });

    it('GET /api/otris/list returns array for valid section', async () => {
      var res = await fetch(`${baseUrl}/api/otris/list?section=portalscript-api`);
      assert.equal(res.status, 200);
      var data = await res.json();
      assert.ok(Array.isArray(data));
    });
  });

  describe('WebSocket', () => {
    it('accepts connections and sends session_init', async () => {
      var ws = new WebSocket(`ws://127.0.0.1:${port}`);
      var msg = await new Promise((resolve, reject) => {
        ws.on('message', data => resolve(JSON.parse(data.toString())));
        ws.on('error', reject);
      });
      assert.equal(msg.type, 'session_init');
      ws.close();
    });

    // seite über eine ip oder domain ohne ALLOWED_ORIGINS-eintrag, same origin muss trotzdem durchgehen
    it('accepts same-origin connections for arbitrary hosts', async () => {
      var ws = new WebSocket(`ws://127.0.0.1:${port}`, {
        headers: { Host: `testserver.intern:${port}` },
        origin: `http://testserver.intern:${port}`,
      });
      var msg = await new Promise((resolve, reject) => {
        ws.on('message', data => resolve(JSON.parse(data.toString())));
        ws.on('error', reject);
      });
      assert.equal(msg.type, 'session_init');
      ws.close();
    });

    it('rejects cross-origin connections', async () => {
      var ws = new WebSocket(`ws://127.0.0.1:${port}`, {
        origin: 'http://evil.example',
      });
      var result = await new Promise((resolve) => {
        ws.on('unexpected-response', (request, response) => resolve({ status: response.statusCode }));
        ws.on('error', () => resolve({ status: 'error' }));
        ws.on('open', () => resolve({ status: 'open' }));
      });
      assert.notEqual(result.status, 'open');
      ws.close();
    });
  });

  describe('MCP endpoints', () => {
    it('GET /mcp returns 405', async () => {
      var res = await fetch(`${baseUrl}/mcp`);
      assert.equal(res.status, 405);
    });

    it('DELETE /mcp returns 405', async () => {
      var res = await fetch(`${baseUrl}/mcp`, { method: 'DELETE' });
      assert.equal(res.status, 405);
    });
  });

  // zwei vaults, damit kein auto-warm-up läuft und select_vault gebraucht wird
  describe('WebSocket select_vault + ordering', () => {
    var selectServer;
    var selectPort;
    var selectVaults;

    before(async () => {
      selectVaults = createTempVaultsRoot({
        'va': { meta: { name: 'va', description: 'Vault A', toolPrefix: 'va' }, files: { 'x/a.md': '# A' } },
        'vb': { meta: { name: 'vb', description: 'Vault B', toolPrefix: 'vb' }, files: { 'x/b.md': '# B' } },
      });
      process.env.VAULTS_ROOT = selectVaults.root;
      process.env.RATE_LIMIT_PER_MIN = '3';
      var result = await createServer({ port: 0, bridge: fakeBridge() });
      selectServer = result.server;
      selectPort = result.port;
    });

    after(() => {
      delete process.env.RATE_LIMIT_PER_MIN;
      process.env.VAULTS_ROOT = TEST_VAULTS.root;
      selectVaults.cleanup();
      selectServer.close();
    });

    function connect() {
      return new Promise((resolve, reject) => {
        var ws = new WebSocket(`ws://127.0.0.1:${selectPort}`);
        ws.on('open', () => resolve(ws));
        ws.on('error', reject);
      });
    }

    // muss vor dem spam-test laufen, solange das rate-limit pro ip noch budget hat
    it('does not lock the vault selector after a rejected first message', async () => {
      var ws = await connect();
      var errorWait = waitForType(ws, ['error']);
      ws.send(JSON.stringify({ type: 'message', content: '   ' }));
      var error = await errorWait;
      assert.match(error.message, /leer/i);

      var readyWait = waitForType(ws, ['session_ready', 'error']);
      ws.send(JSON.stringify({ type: 'select_vault', toolPrefix: 'va' }));
      var ready = await readyWait;
      assert.equal(ready.type, 'session_ready');
      assert.equal(ready.toolPrefix, 'va');
      ws.close();
    });

    it('rate-limits select_vault spam', async () => {
      var ws = await connect();
      // abwechselnd va und vb, damit kein duplikat-drop greift
      var throttled = false;
      for (var attempt = 0; attempt < 6; attempt++) {
        var toolPrefix = 'vb';
        if (attempt % 2 === 0) {
          toolPrefix = 'va';
        }
        var answerWait = waitForType(ws, ['session_ready', 'error']);
        ws.send(JSON.stringify({ type: 'select_vault', toolPrefix }));
        var answer = await answerWait;
        if (answer.type === 'error' && /zu schnell/i.test(answer.message)) {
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
      var ws = new WebSocket(`ws://127.0.0.1:${result.port}`);
      var errorWait = waitForType(ws, ['error']);
      await new Promise((resolve, reject) => {
        ws.on('open', resolve);
        ws.on('error', reject);
      });
      var error = await errorWait;

      assert.equal(error.message, 'Die Anmeldung für den KI-Chat ist abgelaufen. Bitte informiere einen Administrator.');

      ws.close();
      result.server.close();
      vaults.cleanup();
      process.env.VAULTS_ROOT = TEST_VAULTS.root;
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
      var ws = new WebSocket(`ws://127.0.0.1:${result.port}`);
      try {
        var errorWait = waitForType(ws, ['error']);
        await new Promise((resolve, reject) => {
          ws.on('open', resolve);
          ws.on('error', reject);
        });
        var error = await errorWait;

        assert.equal(error.message, 'Der KI-Chat erreicht die Dokumentation gerade nicht. Bitte informiere einen Administrator.');
      } finally {
        ws.close();
        result.server.close();
        vaults.cleanup();
        process.env.VAULTS_ROOT = TEST_VAULTS.root;
      }
    });
  });
});

function fakeBridge(warmUpError) {
  return {
    async createSession(toolPrefix) {
      var ready = false;
      var destroyed = false;
      return {
        toolPrefix,
        get ready() {
          return ready;
        },
        get destroyed() {
          return destroyed;
        },
        async warmUp() {
          if (warmUpError) {
            throw new Error(warmUpError);
          }
          ready = true;
        },
        async *send() {
          yield { type: 'chunk', content: 'ok' };
          yield { type: 'done' };
        },
        async destroy() {
          destroyed = true;
        },
      };
    },
  };
}

function findPage(results, file) {
  for (var resultIndex = 0; resultIndex < results.length; resultIndex++) {
    if (results[resultIndex].file === file) {
      return results[resultIndex];
    }
  }
  return undefined;
}

function waitForType(ws, wantedTypes) {
  var seenTypes = [];
  return new Promise((resolve, reject) => {
    var timer = setTimeout(() => {
      ws.off('message', onMessage);
      reject(new Error(`timeout waiting for ${wantedTypes}, saw: ${seenTypes}`));
    }, 3000);

    function onMessage(data) {
      var msg = JSON.parse(data.toString());
      seenTypes.push(msg.type);
      if (wantedTypes.includes(msg.type)) {
        clearTimeout(timer);
        ws.off('message', onMessage);
        resolve(msg);
      }
    }

    ws.on('message', onMessage);
  });
}
