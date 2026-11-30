import assert from 'node:assert/strict';
import { join } from 'node:path';
import { after, before, describe, it } from 'node:test';
import { WebSocket } from 'ws';
import { createServer } from '../src/server.js';
import { clearVaultCache } from '../src/tools/vault-cache.js';
import { fakeBridge } from './helpers/fake-bridge.js';
import { startTestServer } from './helpers/test-server.js';
import { waitForOpen, waitForType } from './helpers/websocket.js';

var SEARCH_VAULTS = {
  otris: {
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
};
var SINGLE_VAULT = {
  otris: { meta: { name: 'otris', description: 'otris', toolPrefix: 'otris' }, files: { 'x/a.md': '# A' } },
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
    // the warm-up of the real bridge keeps the event loop alive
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
    });
  });

  it('builds the search index before createServer returns', async function (testContext) {
    await new Promise(function (resolve) {
      setImmediate(resolve);
    });
    clearVaultCache(join(testServer.vaultsRoot, 'otris'));

    var logMock = testContext.mock.method(console, 'log', function () {});
    var started = await createServer({ port: 0, bridge: fakeBridge() });
    started.server.close();

    var sawIndex = false;
    for (var callIndex = 0; callIndex < logMock.mock.calls.length; callIndex++) {
      if (logMock.mock.calls[callIndex].arguments[0].startsWith('[server] otris: ')) {
        sawIndex = true;
        break;
      }
    }
    assert.ok(sawIndex);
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

      var listsOtris = false;
      for (var vaultIndex = 0; vaultIndex < vaultListing.vaults.length; vaultIndex++) {
        if (vaultListing.vaults[vaultIndex].toolPrefix === 'otris') {
          listsOtris = true;
          break;
        }
      }
      assert.ok(listsOtris);
    });

    it('GET /api/otris/status returns vault status', async function () {
      var response = await fetch(`${baseUrl}/api/otris/status`);
      assert.equal(response.status, 200);
      var vaultStatus = await response.json();
      assert.ok(vaultStatus.status);
    });

    it('GET /api/otris/search requires query param', async function () {
      var response = await fetch(`${baseUrl}/api/otris/search`);
      assert.equal(response.status, 400);
    });

    it('GET /api/otris/search works with valid query', async function () {
      var response = await fetch(`${baseUrl}/api/otris/search?query=DocFile`);
      assert.equal(response.status, 200);
      var results = await response.json();
      assert.ok(Array.isArray(results));
      assert.ok(Array.isArray(results[0].matches));
      assert.ok(results[0].matches.length >= 1, 'title-only detailed hit needs a synthetic match');
    });

    it('keeps parent-folder path matches in the legacy detailed shape', async function () {
      var response = await fetch(`${baseUrl}/api/otris/search?query=SpecialFolder`);
      assert.equal(response.status, 200);
      var page = findPage(await response.json(), 'SpecialFolder/Page');

      assert.ok(page);
      assert.equal(page.titleMatch, true);
      assert.ok(page.matches.length >= 1);
      assert.match(page.matches[0].text, /SpecialFolder/);
    });

    it('marks a mixed path and body query as a legacy titleMatch', async function () {
      var response = await fetch(`${baseUrl}/api/otris/search?query=SpecialFolder%20BodyNeedle`);
      assert.equal(response.status, 200);
      var page = findPage(await response.json(), 'SpecialFolder/Page');

      assert.ok(page);
      assert.equal(page.titleMatch, true);
      var sawBodyNeedle = false;
      for (var matchIndex = 0; matchIndex < page.matches.length; matchIndex++) {
        if (/BodyNeedle/.test(page.matches[matchIndex].text)) {
          sawBodyNeedle = true;
          break;
        }
      }
      assert.equal(sawBodyNeedle, true);
    });

    it('does not mark partial path words as a legacy titleMatch', async function () {
      var response = await fetch(`${baseUrl}/api/otris/search?query=Special`);
      assert.equal(response.status, 200);
      var page = findPage(await response.json(), 'SpecialFolder/Page');

      assert.ok(page);
      assert.equal(page.titleMatch, false);
    });

    it('returns a synthetic detailed match for a heading-only hit', async function () {
      var response = await fetch(`${baseUrl}/api/otris/search?query=UniqueHeading`);
      assert.equal(response.status, 200);
      var page = findPage(await response.json(), 'portalscript-api/HeadingOnly');

      assert.ok(page);
      assert.equal(page.matches.length, 1);
      assert.equal(page.matches[0].text, 'UniqueHeading');
      assert.equal(page.matches[0].line, 5);
      assert.equal(page.matches[0].heading, 'UniqueHeading');
    });

    it('returns the structural H1 as a synthetic detailed match', async function () {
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

    it('prefers a concrete H2 match over the title fallback', async function () {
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

    it('returns a partially matched multi-token heading as the synthetic match', async function () {
      var response = await fetch(`${baseUrl}/api/otris/search?query=Unique`);
      assert.equal(response.status, 200);
      var page = findPage(await response.json(), 'portalscript-api/MultiHeading');

      assert.ok(page);
      assert.equal(page.matches.length, 1);
      assert.equal(page.matches[0].text, 'Unique Heading Name');
      assert.equal(page.matches[0].line, 5);
      assert.equal(page.matches[0].heading, 'Unique Heading Name');
    });

    it('GET /api/otris/search returns concise snippets on request', async function () {
      var response = await fetch(`${baseUrl}/api/otris/search?query=DocFile&response_format=concise`);
      assert.equal(response.status, 200);
      var results = await response.json();
      assert.ok(typeof results[0].snippet === 'string');
      assert.equal(results[0].matches, undefined);
    });

    it('chains a duplicate heading search result to the exact section', async function () {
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

    it('GET /api/otris/search clamps max_results', async function () {
      var response = await fetch(`${baseUrl}/api/otris/search?query=test&max_results=999999`);
      assert.equal(response.status, 200);
    });

    it('GET /api/otris/search handles non-numeric max_results', async function () {
      var response = await fetch(`${baseUrl}/api/otris/search?query=test&max_results=abc`);
      assert.equal(response.status, 200);
    });

    it('GET /api/otris/search clamps fractional max_tokens to the minimum budget', async function () {
      var response = await fetch(`${baseUrl}/api/otris/search?query=FileType&response_format=concise&max_tokens=0.1`);
      assert.equal(response.status, 200);
      var results = await response.json();
      assert.equal(results.length, 1);
      assert.ok(JSON.stringify(results).length <= 50 * 4);
    });

    it('GET /api/otris/read requires path param', async function () {
      var response = await fetch(`${baseUrl}/api/otris/read`);
      assert.equal(response.status, 400);
    });

    it('GET /api/otris/read rejects repeated heading parameters', async function () {
      var response = await fetch(`${baseUrl}/api/otris/read?path=portalscript-api/Guide&heading=Guide&heading=UniqueHeading`);
      assert.equal(response.status, 400);
    });

    it('GET /api/otris/read rejects repeated locator parameters', async function () {
      var response = await fetch(`${baseUrl}/api/otris/read?path=portalscript-api/Guide&locator=L1&locator=L5`);
      assert.equal(response.status, 400);
    });

    it('GET /api/otris/read accepts a single heading parameter', async function () {
      var response = await fetch(`${baseUrl}/api/otris/read?path=portalscript-api/Guide&heading=UniqueHeading`);
      assert.equal(response.status, 200);
      var doc = await response.json();
      assert.equal(doc.mode, 'heading');
      assert.match(doc.content, /Generic body/);
    });

    it('GET /api/otris/read accepts a single locator parameter', async function () {
      var response = await fetch(`${baseUrl}/api/otris/read?path=portalscript-api/Guide&locator=L5`);
      assert.equal(response.status, 200);
      var doc = await response.json();
      assert.equal(doc.mode, 'heading');
      assert.match(doc.content, /UniqueHeading/);
    });

    it('GET /api/otris/read returns 404 for missing doc', async function () {
      var response = await fetch(`${baseUrl}/api/otris/read?path=nonexistent/doc`);
      assert.equal(response.status, 404);
    });

    it('GET /api/otris/read permits an explicit 200000 character REST read', async function () {
      var response = await fetch(`${baseUrl}/api/otris/read?path=portalscript-api/Long&max_length=200000`);
      assert.equal(response.status, 200);
      var doc = await response.json();
      assert.ok(doc.content.length > 25000);
    });

    it('GET /api/otris/list requires section param', async function () {
      var response = await fetch(`${baseUrl}/api/otris/list`);
      assert.equal(response.status, 400);
    });

    it('GET /api/otris/overview works without params', async function () {
      var response = await fetch(`${baseUrl}/api/otris/overview`);
      assert.equal(response.status, 200);
      var overview = await response.json();
      assert.ok(overview.text);
    });

    it('GET /api/otris/search rejects empty query', async function () {
      var response = await fetch(`${baseUrl}/api/otris/search?query=`);
      assert.equal(response.status, 400);
    });

    it('GET /api/otris/search rejects whitespace query', async function () {
      var response = await fetch(`${baseUrl}/api/otris/search?query=%20%20`);
      assert.equal(response.status, 400);
    });

    it('GET /api/otris/list returns array for valid section', async function () {
      var response = await fetch(`${baseUrl}/api/otris/list?section=portalscript-api`);
      assert.equal(response.status, 200);
      var files = await response.json();
      assert.ok(Array.isArray(files));
    });
  });

  describe('WebSocket', function () {
    it('accepts connections and sends session_init', async function () {
      var ws = new WebSocket(`ws://127.0.0.1:${testServer.port}`);
      var firstMessage = await new Promise(function (resolve, reject) {
        ws.on('message', function (rawMessage) {
          resolve(JSON.parse(rawMessage.toString()));
        });
        ws.on('error', reject);
      });
      assert.equal(firstMessage.type, 'session_init');
      ws.close();
    });

    // a page opened through an ip or domain outside ALLOWED_ORIGINS still has to pass as same origin
    it('accepts same-origin connections for arbitrary hosts', async function () {
      var ws = new WebSocket(`ws://127.0.0.1:${testServer.port}`, {
        headers: { Host: `testserver.intern:${testServer.port}` },
        origin: `http://testserver.intern:${testServer.port}`,
      });
      var firstMessage = await new Promise(function (resolve, reject) {
        ws.on('message', function (rawMessage) {
          resolve(JSON.parse(rawMessage.toString()));
        });
        ws.on('error', reject);
      });
      assert.equal(firstMessage.type, 'session_init');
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
  });

  // two vaults so no auto warm-up runs and select_vault is needed
  describe('WebSocket select_vault + ordering', function () {
    var selectServer;

    before(async function () {
      selectServer = await startTestServer({
        va: { meta: { name: 'va', description: 'Vault A', toolPrefix: 'va' }, files: { 'x/a.md': '# A' } },
        vb: { meta: { name: 'vb', description: 'Vault B', toolPrefix: 'vb' }, files: { 'x/b.md': '# B' } },
      }, fakeBridge(), { RATE_LIMIT_PER_MIN: '3' });
    });

    after(function () {
      selectServer.close();
    });

    async function connect() {
      var ws = new WebSocket(`ws://127.0.0.1:${selectServer.port}`);
      await waitForOpen(ws);
      return ws;
    }

    // has to run before the spam test while the per ip rate limit still has budget
    it('does not lock the vault selector after a rejected first message', async function () {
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

    it('rate-limits select_vault spam', async function () {
      var ws = await connect();
      // alternate va and vb so the duplicate drop does not apply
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

  describe('WebSocket warm-up errors', function () {
    it('sends a simple auth message to the frontend', async function () {
      var warmUpServer = await startTestServer(SINGLE_VAULT, fakeBridge('Your access token could not be refreshed because your refresh token was revoked.'));
      var ws = new WebSocket(`ws://127.0.0.1:${warmUpServer.port}`);
      try {
        var error = await waitForType(ws, ['error']);

        assert.equal(error.message, 'Die Anmeldung für den KI-Chat ist abgelaufen. Bitte informiere einen Administrator.');
      } finally {
        ws.close();
        warmUpServer.close();
      }
    });

    it('tells the user when the chat cannot reach the docs', async function () {
      var warmUpServer = await startTestServer(SINGLE_VAULT, fakeBridge('Codex Exec exited with code 1: Error: required MCP servers failed to initialize: docsvault_chat: handshaking with MCP server failed'));
      var ws = new WebSocket(`ws://127.0.0.1:${warmUpServer.port}`);
      try {
        var error = await waitForType(ws, ['error']);

        assert.equal(error.message, 'Der KI-Chat erreicht die Dokumentation gerade nicht. Bitte informiere einen Administrator.');
      } finally {
        ws.close();
        warmUpServer.close();
      }
    });
  });

  describe('WebSocket malformed messages', function () {
    it('rejects messages that are not objects with a string type and keeps answering', async function () {
      var malformedServer = await startTestServer(SINGLE_VAULT, fakeBridge());
      var ws = new WebSocket(`ws://127.0.0.1:${malformedServer.port}`);
      try {
        await waitForType(ws, ['session_ready']);

        var malformedMessages = ['null', '1', '"x"', '[]', '{}'];
        for (var messageIndex = 0; messageIndex < malformedMessages.length; messageIndex++) {
          var errorWait = waitForType(ws, ['error']);
          ws.send(malformedMessages[messageIndex]);
          var error = await errorWait;
          assert.equal(error.message, 'Ungültiges JSON', malformedMessages[messageIndex]);
        }

        var doneWait = waitForType(ws, ['done']);
        ws.send(JSON.stringify({ type: 'message', content: 'hallo' }));
        await doneWait;
      } finally {
        ws.close();
        malformedServer.close();
      }
    });
  });

  describe('WebSocket handler failures', function () {
    it('answers a message whose handling throws and keeps serving', async function (testContext) {
      var errorLogMock = testContext.mock.method(console, 'error', function () {});
      var failingServer = await startTestServer(SINGLE_VAULT, bridgeWithFailingReadyCheck());
      var ws = new WebSocket(`ws://127.0.0.1:${failingServer.port}`);
      try {
        await waitForType(ws, ['session_ready']);

        var errorWait = waitForType(ws, ['error']);
        ws.send(JSON.stringify({ type: 'message', content: 'hallo' }));
        var error = await errorWait;
        assert.equal(error.message, 'Fehler bei der Verarbeitung. Bitte versuche es erneut.');

        var loggedThrow = false;
        for (var callIndex = 0; callIndex < errorLogMock.mock.calls.length; callIndex++) {
          if (String(errorLogMock.mock.calls[callIndex].arguments[0]).includes('ready check failed')) {
            loggedThrow = true;
            break;
          }
        }
        assert.ok(loggedThrow, 'the thrown value must be logged');

        var doneWait = waitForType(ws, ['done']);
        ws.send(JSON.stringify({ type: 'message', content: 'hallo' }));
        await doneWait;
      } finally {
        ws.close();
        failingServer.close();
      }
    });

    it('reports a warm-up that rejects without an Error and keeps answering', async function () {
      var failingServer = await startTestServer(SINGLE_VAULT, bridgeRejectingWarmUpWithNull());
      var ws = new WebSocket(`ws://127.0.0.1:${failingServer.port}`);
      try {
        var warmUpError = await waitForType(ws, ['error']);
        assert.equal(warmUpError.message, 'Die KI konnte nicht vorbereitet werden. Bitte versuche es später erneut oder informiere einen Administrator.');

        var answerWait = waitForType(ws, ['error']);
        ws.send(JSON.stringify({ type: 'message', content: 'hallo' }));
        var answer = await answerWait;
        assert.equal(answer.message, 'Gleich gehts los, wird noch vorbereitet.');
      } finally {
        ws.close();
        failingServer.close();
      }
    });
  });
});

// throws a plain string to cover handlers that fail without an Error
function bridgeWithFailingReadyCheck() {
  return {
    async createSession(toolPrefix) {
      var warmedUp = false;
      var failedOnce = false;
      return {
        toolPrefix,
        get ready() {
          if (warmedUp && !failedOnce) {
            failedOnce = true;
            throw 'ready check failed';
          }

          return warmedUp;
        },
        async warmUp() {
          warmedUp = true;
        },
        async *send() {
          yield { type: 'done' };
        },
        async destroy() {},
      };
    },
  };
}

function bridgeRejectingWarmUpWithNull() {
  return {
    async createSession(toolPrefix) {
      return {
        toolPrefix,
        ready: false,
        async warmUp() {
          throw null;
        },
        async *send() {},
        async destroy() {},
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
