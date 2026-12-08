import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';
import { startTestServer } from '../helpers/testServer.js';

var VAULTS = {
  otris: { meta: { name: 'otris', description: 'Test', toolPrefix: 'otris' }, files: { 'x/a.md': '# A' } },
};

describe('rate limit on /api', function () {
  var testServer;
  var baseUrl;

  before(async function () {
    testServer = await startTestServer(VAULTS, null, { API_RATE_LIMIT_PER_MIN: '1' });
    baseUrl = `http://127.0.0.1:${testServer.port}`;
  });

  after(function () {
    testServer.close();
  });

  it('reads API_RATE_LIMIT_PER_MIN when the server starts, not when the module loads', async function () {
    var firstCall = await fetch(`${baseUrl}/api/vaults`);
    var secondCall = await fetch(`${baseUrl}/api/vaults`);

    assert.equal(firstCall.status, 200);
    assert.equal(secondCall.status, 429);
    assert.deepEqual(await secondCall.json(), { error: 'Du bist gerade etwas zu schnell unterwegs. Warte einen Moment.' });
  });
});
