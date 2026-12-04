import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { fileUrl, formatSize, readErrorMessage } from '../../public/chat/fileApi.js';

describe('fileUrl', function () {
  it('encodes every path segment and keeps the slashes', function () {
    var url = fileUrl('c1', 'skripte/Prüfung #2/a b?.js');

    assert.equal(url, '/api/chats/c1/files/skripte/Pr%C3%BCfung%20%232/a%20b%3F.js');
  });

  it('encodes the chat id', function () {
    assert.equal(fileUrl('a/b', 'x.txt'), '/api/chats/a%2Fb/files/x.txt');
  });
});

describe('readErrorMessage', function () {
  it('returns the error of the json body', async function () {
    var response = jsonResponse(413, { error: 'Datei zu groß (max. 10 MB)' });

    assert.equal(await readErrorMessage(response), 'Datei zu groß (max. 10 MB)');
  });

  it('falls back to the status without a json error', async function () {
    assert.equal(await readErrorMessage(new Response('<html>', { status: 413 })), 'Die Anfrage ist fehlgeschlagen (Status 413).');
    assert.equal(await readErrorMessage(jsonResponse(400, {})), 'Die Anfrage ist fehlgeschlagen (Status 400).');
    assert.equal(await readErrorMessage(new Response('null', { status: 404 })), 'Die Anfrage ist fehlgeschlagen (Status 404).');
  });

  it('replaces the english messages of the rate limit and server errors', async function () {
    var rateLimited = jsonResponse(429, { error: 'Rate limit exceeded. Try again later.' });
    var failed = jsonResponse(500, { error: 'Internal server error' });

    assert.equal(await readErrorMessage(rateLimited), 'Zu viele Anfragen. Warte kurz und versuch es dann noch einmal.');
    assert.equal(await readErrorMessage(failed), 'Der Server hat einen Fehler gemeldet. Versuch es bitte noch einmal.');
  });
});

describe('formatSize', function () {
  it('formats bytes, kilobytes and megabytes with a german decimal comma', function () {
    assert.equal(formatSize(0), '0 B');
    assert.equal(formatSize(1023), '1023 B');
    assert.equal(formatSize(1024), '1 KB');
    assert.equal(formatSize(12595), '12,3 KB');
    assert.equal(formatSize(3355443), '3,2 MB');
    assert.equal(formatSize(50 * 1024 * 1024), '50 MB');
  });
});

function jsonResponse(status, body) {
  return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
}
