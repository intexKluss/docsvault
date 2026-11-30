import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { WebSocket } from 'ws';
import { createServer } from '../src/server.js';
import { createTempVaultsRoot } from './helpers/temp-vault.js';
import { SessionManager } from '../src/session-manager.js';

describe('SessionManager vault scoping', () => {
  it('gibt toolPrefix an die Bridge weiter', async () => {
    var bridge = spyBridge();
    var manager = new SessionManager(bridge, { maxSessions: 3, rateLimitPerMin: 5, maxMessageLength: 100 });
    var session = await manager.createAndWarmUp('c1', 'otris');
    assert.equal(bridge.calls[0], 'otris');
    assert.equal(session.toolPrefix, 'otris');
    await manager.shutdown();
  });

  it('ohne toolPrefix bleibt alles beim alten', async () => {
    var bridge = spyBridge();
    var manager = new SessionManager(bridge, { maxSessions: 3, rateLimitPerMin: 5, maxMessageLength: 100 });
    await manager.createAndWarmUp('c1');
    assert.equal(bridge.calls[0], undefined);
    await manager.shutdown();
  });
});

describe('Server vault-selector websocket flow', () => {
  var vaults = createTempVaultsRoot({
    'otris': {
      meta: { name: 'otris', toolPrefix: 'otris', description: 'otris Docs' },
      files: { 'howtos/upload.md': '# Upload\n\nx.' },
    },
    'intex-regeln': {
      meta: { name: 'Intex Regeln', toolPrefix: 'intex_regeln', description: 'Regeln' },
      files: { 'regeln/sprache.md': '# Sprache\n\nDeutsch.' },
    },
  });
  var server;
  var port;

  before(async () => {
    process.env.ALLOW_NO_ORIGIN = 'true';
    process.env.VAULTS_ROOT = vaults.root;
    var result = await createServer({ port: 0, bridge: spyBridge() });
    server = result.server;
    port = result.port;
  });

  after(() => {
    delete process.env.ALLOW_NO_ORIGIN;
    delete process.env.VAULTS_ROOT;
    vaults.cleanup();
    server.close();
    setTimeout(() => process.exit(0), 500);
  });

  it('sendet vaults-Event mit allen konfigurierten Vaults', async () => {
    var ws = new WebSocket(`ws://127.0.0.1:${port}`);

    var messages = await collectMessages(ws, 2);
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

  it('select_vault mit unbekanntem Prefix liefert error-event', async () => {
    var ws = new WebSocket(`ws://127.0.0.1:${port}`);
    await collectMessages(ws, 2);

    ws.send(JSON.stringify({ type: 'select_vault', toolPrefix: 'does_not_exist' }));
    var next = await nextMessage(ws);
    ws.close();

    assert.equal(next.type, 'error');
    assert.match(next.message, /Unbekannter Vault/i);
  });
});

function spyBridge() {
  var calls = [];
  return {
    calls,
    async createSession(toolPrefix) {
      calls.push(toolPrefix);
      return {
        id: 'spy-' + calls.length,
        destroyed: false,
        ready: true,
        toolPrefix,
        async warmUp() {},
        async *send() {},
        async destroy() {
          this.destroyed = true;
        },
      };
    },
  };
}

function collectMessages(ws, count) {
  return new Promise((resolve, reject) => {
    var messages = [];
    ws.on('message', (data) => {
      messages.push(JSON.parse(data.toString()));
      if (messages.length >= count) {
        resolve(messages);
      }
    });
    ws.on('error', reject);
  });
}

function nextMessage(ws) {
  return new Promise((resolve, reject) => {
    ws.once('message', (data) => resolve(JSON.parse(data.toString())));
    ws.once('error', reject);
  });
}
