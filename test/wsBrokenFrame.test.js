import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import net from 'node:net';
import { after, before, describe, it } from 'node:test';
import { startTestServer } from './helpers/testServer.js';

var VAULTS = {
  otris: { meta: { name: 'otris', description: 'otris', toolPrefix: 'otris' }, files: { 'x/a.md': '# A' } },
};

describe('broken websocket frame', function () {
  var testServer;

  before(async function () {
    testServer = await startTestServer(VAULTS);
  });

  after(function () {
    testServer.close();
  });

  it('drops the client and keeps the server running', async function () {
    var port = testServer.port;
    var socket = net.connect(port, '127.0.0.1');
    await new Promise(function (resolve) {
      socket.on('connect', resolve);
    });
    socket.write(`GET / HTTP/1.1\r\nHost: 127.0.0.1:${port}\r\nOrigin: http://127.0.0.1:${port}\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Key: ${randomBytes(16).toString('base64')}\r\nSec-WebSocket-Version: 13\r\n\r\n`);
    await new Promise(function (resolve) {
      socket.once('data', resolve);
    });

    var closed = new Promise(function (resolve) {
      socket.on('close', resolve);
    });
    socket.write(Buffer.from([0x83, 0x80, 1, 2, 3, 4]));
    await closed;

    var health = await fetch(`http://127.0.0.1:${port}/api/health`);
    assert.equal(health.status, 200);
  });
});
