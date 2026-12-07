import { before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { apiFetch, setApiToken } from '../../public/chat/api.js';

var BROWSER_KEY = 'AbCdEfGhIjKlMnOpQrStUvWxYz0123456789-_AbCdE';

describe('apiFetch', function () {
  before(function () {
    setGlobal('localStorage', createStorage({ docsvaultKey: BROWSER_KEY }));
  });

  it('leaves out the authorization header without an api token', async function (testContext) {
    var fetchMock = testContext.mock.method(globalThis, 'fetch', async function () {
      return new Response('{}');
    });

    await apiFetch('/api/chats/c1/files');

    var headers = fetchMock.mock.calls[0].arguments[1].headers;
    assert.equal(headers.get('X-Docsvault-Key'), BROWSER_KEY);
    assert.equal(headers.has('Authorization'), false);
  });

  it('sends the browser key and the token from setApiToken with the caller options', async function (testContext) {
    var storage = createStorage({});
    setGlobal('sessionStorage', storage);
    var fetchMock = testContext.mock.method(globalThis, 'fetch', async function () {
      return new Response('{}');
    });

    setApiToken('geheim');
    var response = await apiFetch('/api/chats/c1/files/a.js', {
      method: 'PUT',
      body: 'inhalt',
      headers: { 'Content-Type': 'text/plain; charset=utf-8' },
    });

    assert.equal(response.status, 200);
    assert.equal(storage.getItem('docsvaultToken'), 'geheim');
    var fetchArguments = fetchMock.mock.calls[0].arguments;
    assert.equal(fetchArguments[0], '/api/chats/c1/files/a.js');
    assert.equal(fetchArguments[1].method, 'PUT');
    assert.equal(fetchArguments[1].body, 'inhalt');
    assert.equal(fetchArguments[1].headers.get('X-Docsvault-Key'), BROWSER_KEY);
    assert.equal(fetchArguments[1].headers.get('Authorization'), 'Bearer geheim');
    assert.equal(fetchArguments[1].headers.get('Content-Type'), 'text/plain; charset=utf-8');
  });

  it('keeps the token without sessionStorage access', async function (testContext) {
    setGlobal('sessionStorage', {
      setItem: function () {
        throw new Error('blocked');
      },
    });
    var fetchMock = testContext.mock.method(globalThis, 'fetch', async function () {
      return new Response('{}');
    });

    setApiToken('anders');
    await apiFetch('/api/chats/c1/files');

    assert.equal(fetchMock.mock.calls[0].arguments[1].headers.get('Authorization'), 'Bearer anders');
  });

  it('reads the stored token once when the module loads', async function () {
    setGlobal('sessionStorage', createStorage({ docsvaultToken: 'gespeichert' }));

    var api = await import('../../public/chat/api.js?stored');

    assert.equal(api.apiToken, 'gespeichert');
  });

  it('starts without a token when sessionStorage is blocked', async function () {
    setGlobal('sessionStorage', {
      getItem: function () {
        throw new Error('blocked');
      },
    });

    var api = await import('../../public/chat/api.js?blocked');

    assert.equal(api.apiToken, '');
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
    setItem: function (name, value) {
      items[name] = value;
    },
  };
}
