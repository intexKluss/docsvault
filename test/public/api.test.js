import { before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { apiFetch } from '../../public/chat/api.js';

var BROWSER_KEY = 'AbCdEfGhIjKlMnOpQrStUvWxYz0123456789-_AbCdE';

describe('apiFetch', function () {
  before(function () {
    setGlobal('localStorage', createStorage({ docsvaultKey: BROWSER_KEY }));
  });

  it('sends the browser key and the api token with the caller options', async function (testContext) {
    setGlobal('sessionStorage', createStorage({ docsvaultToken: 'geheim' }));
    var fetchMock = testContext.mock.method(globalThis, 'fetch', async function () {
      return new Response('{}');
    });

    var response = await apiFetch('/api/chats/c1/files/a.js', {
      method: 'PUT',
      body: 'inhalt',
      headers: { 'Content-Type': 'text/plain; charset=utf-8' },
    });

    assert.equal(response.status, 200);
    var fetchArguments = fetchMock.mock.calls[0].arguments;
    assert.equal(fetchArguments[0], '/api/chats/c1/files/a.js');
    assert.equal(fetchArguments[1].method, 'PUT');
    assert.equal(fetchArguments[1].body, 'inhalt');
    assert.equal(fetchArguments[1].headers.get('X-Docsvault-Key'), BROWSER_KEY);
    assert.equal(fetchArguments[1].headers.get('Authorization'), 'Bearer geheim');
    assert.equal(fetchArguments[1].headers.get('Content-Type'), 'text/plain; charset=utf-8');
  });

  it('leaves out the authorization header without an api token', async function (testContext) {
    setGlobal('sessionStorage', createStorage({}));
    var fetchMock = testContext.mock.method(globalThis, 'fetch', async function () {
      return new Response('{}');
    });

    await apiFetch('/api/chats/c1/files');

    var headers = fetchMock.mock.calls[0].arguments[1].headers;
    assert.equal(headers.get('X-Docsvault-Key'), BROWSER_KEY);
    assert.equal(headers.has('Authorization'), false);
  });

  it('works without sessionStorage access', async function (testContext) {
    setGlobal('sessionStorage', {
      getItem: function () {
        throw new Error('blocked');
      },
    });
    var fetchMock = testContext.mock.method(globalThis, 'fetch', async function () {
      return new Response('{}');
    });

    await apiFetch('/api/chats/c1/files');

    var headers = fetchMock.mock.calls[0].arguments[1].headers;
    assert.equal(headers.get('X-Docsvault-Key'), BROWSER_KEY);
    assert.equal(headers.has('Authorization'), false);
  });
});

function setGlobal(name, value) {
  Object.defineProperty(globalThis, name, { value, configurable: true, writable: true });
}

function createStorage(items) {
  return {
    getItem: function (name) {
      if (!Object.hasOwn(items, name)) {
        return null;
      }
      return items[name];
    },
  };
}
