import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';

process.env.API_RATE_LIMIT_PER_MIN = '3';
var { startTestServer } = await import('../helpers/testServer.js');

var VAULTS = {
  otris: { meta: { name: 'otris', description: 'Test', toolPrefix: 'otris' }, files: { 'x/a.md': '# A' } },
};

describe('rate limit on the mcp endpoints', function () {
  var testServer;
  var baseUrl;

  before(async function () {
    testServer = await startTestServer(VAULTS);
    baseUrl = `http://127.0.0.1:${testServer.port}`;
  });

  after(function () {
    testServer.close();
  });

  it('counts /mcp, /sse and /messages against API_RATE_LIMIT_PER_MIN but not the chat endpoint', async function () {
    var statuses = [];
    for (var requestIndex = 0; requestIndex < 4; requestIndex++) {
      var response = await fetch(`${baseUrl}/mcp`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' });
      statuses.push(response.status);
    }
    var sseResponse = await fetch(`${baseUrl}/sse`);
    var messagesResponse = await fetch(`${baseUrl}/messages?sessionId=x`, { method: 'POST', body: '{}' });
    var chatResponse = await fetch(`${baseUrl}/mcp/chat/unknown`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' });

    assert.notEqual(statuses[2], 429);
    assert.equal(statuses[3], 429);
    assert.equal(sseResponse.status, 429);
    assert.equal(messagesResponse.status, 429);
    assert.notEqual(chatResponse.status, 429);
  });
});
