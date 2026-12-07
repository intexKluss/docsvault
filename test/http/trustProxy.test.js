import assert from 'node:assert/strict';
import { afterEach, describe, it } from 'node:test';
import { WebSocket } from 'ws';
import { waitForOpen, waitForType } from '../helpers/websocket.js';

process.env.API_RATE_LIMIT_PER_MIN = '1';
var { startTestServer } = await import('../helpers/testServer.js');

var VAULTS = {
  otris: { meta: { name: 'otris', description: 'Test', toolPrefix: 'otris' }, files: { 'x/a.md': '# A' } },
};
var KEY = 'abcdefghijklmnopqrstuvwxyzABCDEFGHIJ0123-_x';

describe('TRUST_PROXY', function () {
  var testServer;
  var sockets = [];

  afterEach(function () {
    for (var socketIndex = 0; socketIndex < sockets.length; socketIndex++) {
      sockets[socketIndex].close();
    }
    sockets = [];
    testServer.close();
  });

  it('takes the client ip from X-Forwarded-For with a numeric hop count', async function () {
    testServer = await startTestServer(VAULTS, null, { TRUST_PROXY: '1' });
    var healthUrl = `http://127.0.0.1:${testServer.port}/api/health`;

    var first = await fetch(healthUrl, { headers: { 'X-Forwarded-For': '203.0.113.1' } });
    var second = await fetch(healthUrl, { headers: { 'X-Forwarded-For': '203.0.113.2' } });
    var firstAgain = await fetch(healthUrl, { headers: { 'X-Forwarded-For': '203.0.113.1' } });

    assert.equal(first.status, 200);
    assert.equal(second.status, 200);
    assert.equal(firstAgain.status, 429);
  });

  it('counts websocket requests for the address the trusted proxy saw, not a forged one', async function () {
    testServer = await startTestServer(VAULTS, null, { TRUST_PROXY: 'loopback', RATE_LIMIT_PER_MIN: '1' });

    var firstError = await createChatVia('198.51.100.7, 203.0.113.9');
    var secondError = await createChatVia('198.51.100.8, 203.0.113.9');

    assert.equal(firstError, null);
    assert.match(secondError, /zu schnell/);
  });

  async function createChatVia(forwardedFor) {
    var ws = new WebSocket(`ws://127.0.0.1:${testServer.port}`, { headers: { 'X-Forwarded-For': forwardedFor } });
    sockets.push(ws);
    await waitForOpen(ws);
    ws.send(JSON.stringify({ type: 'hello', protocol: 2, key: KEY }));
    await waitForType(ws, ['welcome']);
    ws.send(JSON.stringify({ type: 'create_chat', requestId: 'r1', vault: 'otris' }));
    var answer = await waitForType(ws, ['chat_created', 'error']);
    if (answer.type === 'chat_created') {
      return null;
    }

    return answer.message;
  }
});
