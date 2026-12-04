import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

var STORED_KEY = 'AbCdEfGhIjKlMnOpQrStUvWxYz0123456789-_AbCdE';
var moduleInstance = 0;

describe('getBrowserKey', function () {
  it('creates a base64url key from 32 random bytes and stores it', async function () {
    var items = {};
    setGlobal('localStorage', createStorage(items));
    var getBrowserKey = await loadGetBrowserKey();

    var browserKey = getBrowserKey();

    assert.match(browserKey, /^[A-Za-z0-9_-]{43}$/);
    assert.equal(Buffer.from(browserKey, 'base64url').length, 32);
    assert.equal(items.docsvaultKey, browserKey);
    assert.equal(getBrowserKey(), browserKey);
  });

  it('reuses a valid stored key', async function () {
    var items = { docsvaultKey: STORED_KEY };
    setGlobal('localStorage', createStorage(items));
    var getBrowserKey = await loadGetBrowserKey();

    assert.equal(getBrowserKey(), STORED_KEY);
    assert.equal(items.docsvaultKey, STORED_KEY);
  });

  it('replaces a stored key with the wrong format', async function () {
    var items = { docsvaultKey: STORED_KEY + 'x' };
    setGlobal('localStorage', createStorage(items));
    var getBrowserKey = await loadGetBrowserKey();

    var browserKey = getBrowserKey();

    assert.match(browserKey, /^[A-Za-z0-9_-]{43}$/);
    assert.notEqual(browserKey, STORED_KEY);
    assert.equal(items.docsvaultKey, browserKey);
  });

  it('keeps one key per page when localStorage is blocked', async function () {
    setGlobal('localStorage', {
      getItem: function () {
        throw new Error('blocked');
      },
      setItem: function () {
        throw new Error('blocked');
      },
    });
    var getBrowserKey = await loadGetBrowserKey();

    var browserKey = getBrowserKey();

    assert.match(browserKey, /^[A-Za-z0-9_-]{43}$/);
    assert.equal(getBrowserKey(), browserKey);
  });
});

async function loadGetBrowserKey() {
  moduleInstance++;
  var browserKeyModule = await import('../../public/chat/browserKey.js?instance=' + moduleInstance);
  return browserKeyModule.getBrowserKey;
}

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
      items[name] = String(value);
    },
  };
}
