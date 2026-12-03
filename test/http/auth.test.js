import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { test } from 'node:test';
import { wsAuthOk } from '../../src/http/auth.js';

test('accepts the token when API_TOKEN ends with whitespace', function (testContext) {
  useApiToken(testContext, 'secret \n');

  assert.equal(wsAuthOk({ headers: { authorization: 'Bearer secret' } }), true);
  assert.equal(wsAuthOk({ headers: { authorization: 'Bearer other' } }), false);
});

test('treats a whitespace only API_TOKEN as not set', function (testContext) {
  useApiToken(testContext, '   ');

  assert.equal(wsAuthOk({ headers: {} }), true);
});

test('compares tokens of any length in constant time', function (testContext) {
  useApiToken(testContext, 'secret');
  var compareMock = testContext.mock.method(crypto, 'timingSafeEqual');

  assert.equal(wsAuthOk({ headers: { authorization: 'Bearer a-much-longer-secret' } }), false);
  assert.equal(wsAuthOk({ headers: { authorization: 'Bearer s' } }), false);
  assert.equal(compareMock.mock.callCount(), 2);
});

function useApiToken(testContext, token) {
  var previousToken = process.env.API_TOKEN;
  testContext.after(function () {
    if (previousToken === undefined) {
      delete process.env.API_TOKEN;
    } else {
      process.env.API_TOKEN = previousToken;
    }
  });

  process.env.API_TOKEN = token;
}
