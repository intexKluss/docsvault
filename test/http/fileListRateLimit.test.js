import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';
import { WebSocket } from 'ws';
import { waitForOpen, waitForType } from '../helpers/websocket.js';

process.env.API_RATE_LIMIT_PER_MIN = '1';
var { startTestServer } = await import('../helpers/testServer.js');

var VAULTS = {
  otris: { meta: { name: 'otris', description: 'Test', toolPrefix: 'otris' }, files: { 'x/a.md': '# A' } },
};
var KEY = 'abcdefghijklmnopqrstuvwxyzABCDEFGHIJ0123-_y';
var FLOOD_LIMIT_PER_MIN = 120;

describe('rate limit on the file list of a chat', function () {
  var testServer;
  var baseUrl;
  var chatId;

  before(async function () {
    testServer = await startTestServer(VAULTS);
    baseUrl = `http://127.0.0.1:${testServer.port}`;
    var ws = new WebSocket(`ws://127.0.0.1:${testServer.port}`);
    await waitForOpen(ws);
    ws.send(JSON.stringify({ type: 'hello', protocol: 2, key: KEY }));
    await waitForType(ws, 'welcome');
    ws.send(JSON.stringify({ type: 'create_chat', requestId: 'r1' }));
    chatId = (await waitForType(ws, 'chat_created')).chat.id;
    ws.close();
  });

  after(function () {
    testServer.close();
  });

  it('counts GET files against the flood limit of 120 per minute instead of API_RATE_LIMIT_PER_MIN', async function () {
    var statuses = [];
    for (var requestIndex = 0; requestIndex <= FLOOD_LIMIT_PER_MIN; requestIndex++) {
      var response = await fetch(`${baseUrl}/api/chats/${chatId}/files`, { headers: { 'X-Docsvault-Key': KEY } });
      statuses.push(response.status);
    }
    var firstApiCall = await fetch(`${baseUrl}/api/vaults`);
    var secondApiCall = await fetch(`${baseUrl}/api/vaults`);

    assert.equal(statuses.indexOf(429), FLOOD_LIMIT_PER_MIN);
    assert.equal(firstApiCall.status, 200);
    assert.equal(secondApiCall.status, 429);
  });
});
