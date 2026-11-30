import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readIntEnv } from '../src/env.js';

test('reads a numeric value', function (testContext) {
  useEnv(testContext, 'DOCSVAULT_TEST_NUMBER', '42');

  assert.equal(readIntEnv('DOCSVAULT_TEST_NUMBER', 7), 42);
});

test('uses the fallback when the value is missing', function (testContext) {
  useEnv(testContext, 'DOCSVAULT_TEST_MISSING', undefined);

  assert.equal(readIntEnv('DOCSVAULT_TEST_MISSING', 7), 7);
});

test('uses the fallback and warns once when the value is not a number', function (testContext) {
  useEnv(testContext, 'DOCSVAULT_TEST_INVALID', 'abc');
  var warnMock = testContext.mock.method(console, 'warn', function () {});

  assert.equal(readIntEnv('DOCSVAULT_TEST_INVALID', 50), 50);
  assert.equal(readIntEnv('DOCSVAULT_TEST_INVALID', 50), 50);
  assert.equal(warnMock.mock.callCount(), 1);
  assert.match(warnMock.mock.calls[0].arguments[0], /DOCSVAULT_TEST_INVALID/);
  assert.match(warnMock.mock.calls[0].arguments[0], /abc/);
});

function useEnv(testContext, name, value) {
  var previousValue = process.env[name];
  testContext.after(function () {
    if (previousValue === undefined) {
      delete process.env[name];
    } else {
      process.env[name] = previousValue;
    }
  });

  if (value === undefined) {
    delete process.env[name];
  } else {
    process.env[name] = value;
  }
}
