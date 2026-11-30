import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';
import { WebSocket } from 'ws';
import { fakeBridge } from './helpers/fake-bridge.js';
import { startTestServer } from './helpers/test-server.js';
import { waitForType } from './helpers/websocket.js';

describe('Server vault-selector websocket flow', function () {
  var testServer;

  before(async function () {
    testServer = await startTestServer({
      otris: {
        meta: { name: 'otris', toolPrefix: 'otris', description: 'otris Docs' },
        files: { 'howtos/upload.md': '# Upload\n\nx.' },
      },
      'intex-regeln': {
        meta: { name: 'Intex Regeln', toolPrefix: 'intex_regeln', description: 'Regeln' },
        files: { 'regeln/sprache.md': '# Sprache\n\nDeutsch.' },
      },
    }, fakeBridge());
  });

  after(function () {
    testServer.close();
  });

  it('sends a vaults event with all configured vaults', async function () {
    var ws = new WebSocket(`ws://127.0.0.1:${testServer.port}`);
    var messages = [];
    await new Promise(function (resolve, reject) {
      ws.on('message', function (rawMessage) {
        messages.push(JSON.parse(rawMessage.toString()));
        if (messages.length === 2) {
          resolve();
        }
      });
      ws.on('error', reject);
    });
    ws.close();

    assert.equal(messages[0].type, 'session_init');
    assert.equal(messages[1].type, 'vaults');
    assert.ok(Array.isArray(messages[1].list));

    var toolPrefixes = [];
    var otrisVault = null;
    for (var vaultIndex = 0; vaultIndex < messages[1].list.length; vaultIndex++) {
      var listedVault = messages[1].list[vaultIndex];
      toolPrefixes.push(listedVault.toolPrefix);
      if (listedVault.toolPrefix === 'otris') {
        otrisVault = listedVault;
      }
    }
    toolPrefixes.sort();
    assert.deepEqual(toolPrefixes, ['intex_regeln', 'otris']);
    assert.equal(otrisVault.name, 'otris');
    assert.equal(otrisVault.description, 'otris Docs');
  });

  it('answers select_vault with an unknown prefix with an error event', async function () {
    var ws = new WebSocket(`ws://127.0.0.1:${testServer.port}`);
    await waitForType(ws, ['vaults']);

    var errorWait = waitForType(ws, ['error']);
    ws.send(JSON.stringify({ type: 'select_vault', toolPrefix: 'does_not_exist' }));
    var error = await errorWait;
    ws.close();

    assert.match(error.message, /Unbekannter Vault/i);
  });
});
