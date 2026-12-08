import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import http from 'node:http';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { after, before, beforeEach, describe, it } from 'node:test';
import express from 'express';
import { ChatStore, hashBrowserKey } from '../../src/chat/chatStore.js';
import { createWorkspaceRouter } from '../../src/http/workspaceRoutes.js';
import { MAX_FILE_BYTES, MAX_WORKSPACE_BYTES } from '../../src/workspace/workspace.js';
import { startTestServer } from '../helpers/testServer.js';

var BROWSER_KEY = 'k'.repeat(43);
var OTHER_KEY = 'o'.repeat(43);

describe('workspace routes', function () {
  var dataDir;
  var chatStore;
  var keyHash;
  var chat;
  var otherChat;
  var workspaceDir;
  var notified = [];
  var httpServer;
  var baseUrl;

  before(async function () {
    dataDir = mkdtempSync(join(tmpdir(), 'docsvault-routes-'));
    chatStore = new ChatStore(dataDir);
    keyHash = hashBrowserKey(BROWSER_KEY);
    var chatService = {
      notifyFileChange: function (changeKeyHash, chatId, change, source) {
        notified.push({ keyHash: changeKeyHash, chatId, change, source });
      },
    };

    var app = express();
    app.use(createWorkspaceRouter(chatStore, chatService));
    await new Promise(function (resolve) {
      httpServer = app.listen(0, '127.0.0.1', resolve);
    });
    baseUrl = `http://127.0.0.1:${httpServer.address().port}`;
  });

  beforeEach(function () {
    if (chat) {
      chatStore.deleteChat(keyHash, chat.id);
      chatStore.deleteChat(hashBrowserKey(OTHER_KEY), otherChat.id);
    }
    chat = chatStore.createChat(keyHash);
    otherChat = chatStore.createChat(hashBrowserKey(OTHER_KEY));
    workspaceDir = chatStore.workspaceDir(keyHash, chat.id);
    notified.length = 0;
  });

  after(function () {
    httpServer.closeAllConnections();
    httpServer.close();
    rmSync(dataDir, { recursive: true, force: true });
  });

  describe('access', function () {
    it('wants a valid browser key', async function () {
      var missing = await fetch(`${baseUrl}/api/chats/${chat.id}/files`);
      var broken = await request('GET', `/api/chats/${chat.id}/files`, { key: 'k'.repeat(42) });

      assert.equal(missing.status, 401);
      assert.deepEqual(await missing.json(), { error: 'Kein gültiger Schlüssel.' });
      assert.equal(broken.status, 401);
    });

    it('hides unknown chats and chats of other keys', async function () {
      var unknown = await request('GET', '/api/chats/nope/files');
      var foreign = await request('GET', `/api/chats/${otherChat.id}/files`);
      var foreignUpload = await request('POST', `/api/chats/${otherChat.id}/uploads?name=a.txt`, { body: 'x' });

      assert.equal(unknown.status, 404);
      assert.equal(foreign.status, 404);
      assert.equal(foreignUpload.status, 404);
      assert.equal(existsSync(join(chatStore.workspaceDir(hashBrowserKey(OTHER_KEY), otherChat.id), 'a.txt')), false);
      assert.deepEqual(notified, []);
    });
  });

  describe('listing and uploads', function () {
    it('lists the files with the limits', async function () {
      var empty = await request('GET', `/api/chats/${chat.id}/files`);
      writeFileSync(join(workspaceDir, 'a.js'), 'var a;');
      var listing = await (await request('GET', `/api/chats/${chat.id}/files`)).json();

      assert.deepEqual(await empty.json(), { files: [], usedBytes: 0, maxBytes: MAX_WORKSPACE_BYTES });
      assert.deepEqual(listing.files, [{ path: 'a.js', size: 6, type: 'file' }]);
      assert.equal(listing.usedBytes, 6);
    });

    it('uploads under a cleaned, free name and notifies the chat', async function () {
      var first = await request('POST', `/api/chats/${chat.id}/uploads?name=bericht.pdf`, { body: '%PDF eins' });
      var second = await request('POST', `/api/chats/${chat.id}/uploads?name=bericht.pdf`, { body: '%PDF zwei' });
      var cleaned = await request('POST', `/api/chats/${chat.id}/uploads?name=${encodeURIComponent('../böse:name.js')}`, { body: 'x' });

      assert.equal(first.status, 201);
      assert.deepEqual(await first.json(), { file: { path: 'bericht.pdf', size: 9, type: 'pdf' } });
      assert.deepEqual(await second.json(), { file: { path: 'bericht (2).pdf', size: 9, type: 'pdf' } });
      assert.deepEqual(await cleaned.json(), { file: { path: 'böse_name.js', size: 1, type: 'file' } });
      assert.equal(readFileSync(join(workspaceDir, 'bericht (2).pdf'), 'utf8'), '%PDF zwei');
      assert.equal(notified.length, 3);
      assert.equal(notified[1].keyHash, keyHash);
      assert.equal(notified[1].chatId, chat.id);
      assert.equal(notified[1].source, 'user');
      assert.equal(notified[1].change.path, 'bericht (2).pdf');
      assert.equal(notified[1].change.kind, 'created');
    });

    it('wants exactly one file name', async function () {
      var missing = await request('POST', `/api/chats/${chat.id}/uploads`, { body: 'x' });
      var twice = await request('POST', `/api/chats/${chat.id}/uploads?name=a.txt&name=b.txt`, { body: 'x' });

      assert.equal(missing.status, 400);
      assert.deepEqual(await missing.json(), { error: 'Dateiname fehlt.' });
      assert.equal(twice.status, 400);
      assert.deepEqual(notified, []);
    });

    it('rejects a file over 10 MB', async function () {
      var response = await request('POST', `/api/chats/${chat.id}/uploads?name=gross.bin`, { body: Buffer.alloc(MAX_FILE_BYTES + 1) });

      assert.equal(response.status, 413);
      assert.deepEqual(await response.json(), { error: 'Datei zu groß (max. 10 MB)' });
      assert.equal(existsSync(join(workspaceDir, 'gross.bin')), false);
    });

    it('rejects an upload into a full workspace', async function () {
      for (var partIndex = 0; partIndex < MAX_WORKSPACE_BYTES / MAX_FILE_BYTES; partIndex++) {
        writeFileSync(join(workspaceDir, `teil${partIndex}.bin`), Buffer.alloc(MAX_FILE_BYTES));
      }

      var response = await request('POST', `/api/chats/${chat.id}/uploads?name=a.txt`, { body: 'x' });

      assert.equal(response.status, 413);
      assert.deepEqual(await response.json(), { error: 'Arbeitsordner voll (max. 50 MB pro Chat)' });
      assert.deepEqual(notified, []);
    });

    it('does not bring back a chat deleted while the upload arrives', async function () {
      var chatDir = dirname(workspaceDir);
      var status = await new Promise(function (resolve) {
        var upload = http.request(`${baseUrl}/api/chats/${chat.id}/uploads?name=a.txt`, { method: 'POST', headers: { 'X-Docsvault-Key': BROWSER_KEY, 'Content-Length': 4 } }, function (response) {
          response.resume();
          resolve(response.statusCode);
        });
        upload.write('ab');
        setTimeout(function () {
          chatStore.deleteChat(keyHash, chat.id);
          upload.end('cd');
        }, 50);
      });

      assert.equal(status, 404);
      assert.equal(existsSync(chatDir), false);
      assert.deepEqual(notified, []);
    });
  });

  describe('reading files', function () {
    it('serves text, html and svg only as plain text', async function () {
      writeFileSync(join(workspaceDir, 'a.js'), 'var ä = 1;');
      writeFileSync(join(workspaceDir, 'seite.html'), '<script>alert(1)</script>');
      writeFileSync(join(workspaceDir, 'bild.svg'), '<svg onload="alert(1)"></svg>');

      var paths = ['a.js', 'seite.html', 'bild.svg'];
      for (var pathIndex = 0; pathIndex < paths.length; pathIndex++) {
        var response = await request('GET', `/api/chats/${chat.id}/files/${paths[pathIndex]}`);

        assert.equal(response.status, 200);
        assert.equal(response.headers.get('content-type'), 'text/plain; charset=utf-8');
        assert.equal(response.headers.get('x-content-type-options'), 'nosniff');
        assert.equal(response.headers.get('cache-control'), 'no-store');
      }
      assert.equal(await (await request('GET', `/api/chats/${chat.id}/files/a.js`)).text(), 'var ä = 1;');
    });

    it('serves images, pdfs and binaries with their own type', async function () {
      var pngBytes = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00]);
      writeFileSync(join(workspaceDir, 'bild.png'), pngBytes);
      writeFileSync(join(workspaceDir, 'foto.JPG'), Buffer.from([0xff, 0xd8, 0xff, 0x00]));
      writeFileSync(join(workspaceDir, 'bericht.pdf'), Buffer.from([0x25, 0x50, 0x44, 0x46, 0xe2, 0x00]));
      writeFileSync(join(workspaceDir, 'daten.bin'), Buffer.from([0x00, 0x01]));

      var png = await request('GET', `/api/chats/${chat.id}/files/bild.png`);
      var jpg = await request('GET', `/api/chats/${chat.id}/files/foto.JPG`);
      var pdf = await request('GET', `/api/chats/${chat.id}/files/bericht.pdf`);
      var binary = await request('GET', `/api/chats/${chat.id}/files/daten.bin`);

      assert.equal(png.headers.get('content-type'), 'image/png');
      assert.deepEqual(Buffer.from(await png.arrayBuffer()), pngBytes);
      assert.equal(jpg.headers.get('content-type'), 'image/jpeg');
      assert.equal(pdf.headers.get('content-type'), 'application/pdf');
      assert.equal(binary.headers.get('content-type'), 'application/octet-stream');
      assert.equal(binary.headers.get('x-content-type-options'), 'nosniff');
      assert.equal(binary.headers.get('content-disposition'), null);
    });

    it('offers a download with the encoded file name', async function () {
      writeFileSync(join(workspaceDir, 'Übersicht (2).txt'), 'x');

      var response = await request('GET', `/api/chats/${chat.id}/files/${encodeURIComponent('Übersicht (2).txt')}?download=1`);

      assert.equal(response.status, 200);
      assert.equal(response.headers.get('content-disposition'), 'attachment; filename*=UTF-8\'\'%C3%9Cbersicht%20%282%29.txt');
    });

    it('reads files in subfolders and reports missing ones', async function () {
      await request('PUT', `/api/chats/${chat.id}/files/sub/b.txt`, { body: 'unten' });

      var nested = await request('GET', `/api/chats/${chat.id}/files/sub/b.txt`);
      var missing = await request('GET', `/api/chats/${chat.id}/files/fehlt.txt`);

      assert.equal(await nested.text(), 'unten');
      assert.equal(missing.status, 404);
      assert.deepEqual(await missing.json(), { error: 'Datei nicht gefunden: fehlt.txt' });
    });

    it('rejects encoded slashes and backslashes that leave the folder', async function () {
      var slash = await request('GET', `/api/chats/${chat.id}/files/..%2Fmeta.json`);
      var backslash = await request('GET', `/api/chats/${chat.id}/files/..%5Cmeta.json`);
      var deeper = await request('GET', `/api/chats/${chat.id}/files/a/..%2F..%2Fmeta.json`);

      assert.equal(slash.status, 400);
      assert.match((await slash.json()).error, /^Ungültiger Pfad/);
      assert.equal(backslash.status, 400);
      assert.equal(deeper.status, 400);
    });
  });

  describe('changing files', function () {
    it('saves with a diff and notifies the chat', async function () {
      writeFileSync(join(workspaceDir, 'a.js'), 'eins\nzwei\n');

      var response = await request('PUT', `/api/chats/${chat.id}/files/a.js`, { body: 'eins\nZWEI\n', contentType: 'text/plain; charset=utf-8' });
      var result = await response.json();

      assert.equal(response.status, 200);
      assert.equal(result.change.path, 'a.js');
      assert.equal(result.change.kind, 'updated');
      assert.equal(result.change.size, 10);
      assert.deepEqual([result.change.diff.additions, result.change.diff.deletions], [1, 1]);
      assert.equal(readFileSync(join(workspaceDir, 'a.js'), 'utf8'), 'eins\nZWEI\n');
      assert.deepEqual(notified, [{ keyHash, chatId: chat.id, change: result.change, source: 'user' }]);
    });

    it('saves an empty file', async function () {
      var response = await request('PUT', `/api/chats/${chat.id}/files/leer.txt`, { body: '' });

      assert.equal(response.status, 200);
      assert.equal((await response.json()).change.kind, 'created');
      assert.equal(readFileSync(join(workspaceDir, 'leer.txt'), 'utf8'), '');
    });

    it('rejects a save over 10 MB and paths outside the folder', async function () {
      var big = await request('PUT', `/api/chats/${chat.id}/files/gross.txt`, { body: Buffer.alloc(MAX_FILE_BYTES + 1, 0x61) });
      var outside = await request('PUT', `/api/chats/${chat.id}/files/..%2Fmeta.json`, { body: '{}' });

      assert.equal(big.status, 413);
      assert.equal(outside.status, 400);
      assert.notEqual(readFileSync(join(workspaceDir, '..', 'meta.json'), 'utf8'), '{}');
      assert.deepEqual(notified, []);
    });

    it('deletes a file and notifies the chat', async function () {
      writeFileSync(join(workspaceDir, 'a.js'), 'x');

      var response = await request('DELETE', `/api/chats/${chat.id}/files/a.js`);
      var missing = await request('DELETE', `/api/chats/${chat.id}/files/a.js`);

      assert.equal(response.status, 200);
      assert.deepEqual(await response.json(), { change: { path: 'a.js', kind: 'deleted', size: 0, diff: null } });
      assert.equal(existsSync(join(workspaceDir, 'a.js')), false);
      assert.equal(missing.status, 404);
      assert.equal(notified.length, 1);
      assert.equal(notified[0].source, 'user');
    });

    it('answers an unexpected error with the generic message and logs it once with method and path', async function (testContext) {
      var errorLog = testContext.mock.method(console, 'error', function () {});
      testContext.mock.method(chatStore, 'workspaceDir', function () {
        throw new Error('EACCES: permission denied');
      });

      var response = await request('GET', `/api/chats/${chat.id}/files`);

      assert.equal(response.status, 500);
      assert.deepEqual(await response.json(), { error: 'Fehler bei der Verarbeitung. Bitte versuche es erneut.' });
      assert.deepEqual(errorLog.mock.calls[0].arguments, [`[workspace] GET /api/chats/${chat.id}/files failed: EACCES: permission denied`]);
      assert.equal(errorLog.mock.callCount(), 1);
    });

    it('answers an unknown encoding and a broken address in German', async function () {
      var encoded = await fetch(`${baseUrl}/api/chats/${chat.id}/files/a.txt`, { method: 'PUT', headers: { 'X-Docsvault-Key': BROWSER_KEY, 'Content-Encoding': 'evil' }, body: 'x' });
      var broken = await request('GET', `/api/chats/${chat.id}/files/%E0%A4%A`);

      assert.equal(encoded.status, 415);
      assert.deepEqual(await encoded.json(), { error: 'Diese Kodierung des Uploads wird nicht unterstützt.' });
      assert.equal(broken.status, 400);
      assert.deepEqual(await broken.json(), { error: 'Ungültige Zeichen in der Adresse.' });
    });
  });

  function request(method, path, options = {}) {
    var headers = { 'X-Docsvault-Key': options.key || BROWSER_KEY };
    if (options.contentType) {
      headers['Content-Type'] = options.contentType;
    }

    return fetch(baseUrl + path, { method, headers, body: options.body });
  }
});

describe('workspace routes in the server', function () {
  var testServer;

  before(async function () {
    testServer = await startTestServer({ otris: { meta: { name: 'otris', toolPrefix: 'otris', description: 'otris Doku' }, files: { 'a/A.md': '# A\n\nText.' } } });
  });

  after(function () {
    testServer.close();
  });

  it('are mounted under /api', async function () {
    var response = await fetch(`http://127.0.0.1:${testServer.port}/api/chats/nope/files`, { headers: { 'X-Docsvault-Key': BROWSER_KEY } });

    assert.equal(response.status, 404);
    assert.deepEqual(await response.json(), { error: 'Chat nicht gefunden.' });
  });
});
