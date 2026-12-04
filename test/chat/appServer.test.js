import assert from 'node:assert/strict';
import { afterEach, beforeEach, describe, it, mock } from 'node:test';
import { AppServer } from '../../src/chat/appServer.js';
import { fakeAppServer, hangingHandler, rpcError } from '../helpers/fakeAppServer.js';

describe('AppServer', function () {
  var fake;
  var appServer;
  var warnings;

  beforeEach(function () {
    fake = fakeAppServer();
    appServer = new AppServer({ command: 'node', args: ['codex.js', 'app-server'], env: { A: '1' }, spawnProcess: fake.spawnProcess });
    warnings = [];
    mock.method(console, 'warn', function (message) {
      warnings.push(message);
    });
    mock.method(console, 'error', function (message) {
      warnings.push(message);
    });
  });

  afterEach(function () {
    mock.restoreAll();
  });

  it('spawns the command with args, env and piped stdio', function () {
    appServer.start();

    assert.equal(fake.spawns.length, 1);
    assert.equal(fake.spawns[0].command, 'node');
    assert.deepEqual(fake.spawns[0].args, ['codex.js', 'app-server']);
    assert.deepEqual(fake.spawns[0].options.env, { A: '1' });
    assert.deepEqual(fake.spawns[0].options.stdio, ['pipe', 'pipe', 'pipe']);
  });

  it('reads messages split over chunks, several messages per chunk and skips garbage lines', async function () {
    var notifications = [];
    appServer.onNotification(function (method, params) {
      notifications.push({ method, params });
    });
    appServer.start();

    fake.writeRaw('{"method":"first","par');
    fake.writeRaw('ams":{"part":1}}\n{"method":"second","params":{"part":2}}\n');
    fake.writeRaw('kein json\n\n{"method":"third"}\r\n');
    await settle();

    assert.deepEqual(notifications, [
      { method: 'first', params: { part: 1 } },
      { method: 'second', params: { part: 2 } },
      { method: 'third', params: undefined },
    ]);
    assert.deepEqual(warnings, ['[codex] unreadable line: kein json']);
  });

  it('matches responses by id, starting at id 0, and writes one json line per request', async function () {
    fake.onRequest('echo', function (params) {
      return { echoed: params.value };
    });
    appServer.start();

    var first = appServer.request('echo', { value: 'a' }, 1000);
    var second = appServer.request('echo', { value: 'b' }, 1000);

    assert.deepEqual(await first, { echoed: 'a' });
    assert.deepEqual(await second, { echoed: 'b' });
    assert.deepEqual(fake.requests, [{ method: 'echo', params: { value: 'a' } }, { method: 'echo', params: { value: 'b' } }]);
  });

  it('answers out of order responses to the right request', async function () {
    fake.onRequest('slow', hangingHandler);
    fake.onRequest('fast', hangingHandler);
    appServer.start();

    var slow = appServer.request('slow', {}, 1000);
    var fast = appServer.request('fast', {}, 1000);
    await settle();
    fake.writeRaw('{"id":1,"result":{"name":"fast"}}\n{"id":0,"result":{"name":"slow"}}\n');

    assert.deepEqual(await fast, { name: 'fast' });
    assert.deepEqual(await slow, { name: 'slow' });
  });

  it('rejects on an error response with the json rpc code', async function () {
    fake.onRequest('thread/resume', function () {
      throw rpcError('no rollout found for thread id x', -32600);
    });
    appServer.start();

    await assert.rejects(appServer.request('thread/resume', { threadId: 'x' }, 1000), function (err) {
      assert.equal(err.message, 'thread/resume: no rollout found for thread id x');
      assert.equal(err.code, -32600);
      return true;
    });
  });

  it('rejects after the timeout and ignores a late response', async function () {
    fake.onRequest('slow', hangingHandler);
    appServer.start();

    await assert.rejects(appServer.request('slow', {}, 20), /slow timed out after 20 ms/);
    fake.writeRaw('{"id":0,"result":{}}\n');
    await settle();

    assert.deepEqual(warnings, ['[codex] response for unknown request 0']);
  });

  it('sends notifications without id and omits missing params', async function () {
    appServer.start();

    appServer.notify('initialized');
    await settle();

    assert.deepEqual(fake.clientNotifications, [{ method: 'initialized' }]);
  });

  it('answers server requests with the listener result and the same id, starting at id 0', async function () {
    var seen = [];
    appServer.onServerRequest(function (method, params) {
      seen.push({ method, params });
      return { decision: 'decline' };
    });
    appServer.start();

    var answer = await fake.request('item/fileChange/requestApproval', { threadId: 't' });

    assert.deepEqual(answer, { id: 0, result: { decision: 'decline' } });
    assert.deepEqual(seen, [{ method: 'item/fileChange/requestApproval', params: { threadId: 't' } }]);
  });

  it('answers server requests without result as not supported', async function () {
    appServer.onServerRequest(function () {
      return null;
    });
    appServer.start();

    var answer = await fake.request('item/tool/call', {});

    assert.deepEqual(answer, { id: 0, error: { code: -32601, message: 'not supported by docsvault' } });
  });

  it('keeps reading when a listener throws', async function () {
    var notifications = [];
    appServer.onNotification(function (method) {
      if (method === 'bad') {
        throw new Error('listener broke');
      }
      notifications.push(method);
    });
    appServer.start();

    fake.notify('bad', {});
    fake.notify('good', {});
    await settle();

    assert.deepEqual(notifications, ['good']);
    assert.match(warnings[0], /^\[codex\] handling bad failed: Error: listener broke/);
  });

  it('logs stderr line by line without terminal colors', async function () {
    appServer.start();

    fake.writeStderr('erste Zeile\n\x1b[2m2026-12-04T14:15:13Z\x1b[0m \x1b[31mERROR\x1b[0m zweite Zeile\n');
    await settle();

    assert.deepEqual(warnings, ['[codex] erste Zeile', '[codex] 2026-12-04T14:15:13Z ERROR zweite Zeile']);
  });

  it('rejects pending requests and reports the exit once', async function () {
    var exits = [];
    appServer.onExit(function (code, signal) {
      exits.push({ code, signal });
    });
    fake.onRequest('slow', hangingHandler);
    appServer.start();

    var pending = appServer.request('slow', {}, 1000);
    await settle();
    fake.crash(3);
    fake.crash(4);

    await assert.rejects(pending, /slow: app-server exited/);
    await assert.rejects(appServer.request('later', {}, 1000), /later: app-server is not running/);
    assert.deepEqual(exits, [{ code: 3, signal: null }]);
  });

  it('treats a spawn error as exit', async function () {
    var exits = [];
    appServer.onExit(function (code, signal) {
      exits.push({ code, signal });
    });
    appServer.start();

    fake.child.emit('error', new Error('spawn ENOENT'));

    assert.deepEqual(exits, [{ code: null, signal: null }]);
  });

  it('stop ends stdin and resolves after the exit', async function () {
    appServer.start();

    await appServer.stop();

    assert.equal(fake.child.stdin.writableEnded, true);
    assert.equal(fake.child.exited, true);
    assert.equal(fake.child.killed, false);
  });

  it('stop kills the process when it ignores the end of stdin for 5 seconds', async function () {
    mock.timers.enable({ apis: ['setTimeout'] });
    fake.ignoreStdinEnd = true;
    appServer.start();

    var stopped = appServer.stop();
    await settle();
    mock.timers.tick(4999);
    assert.equal(fake.child.killed, false);
    mock.timers.tick(1);
    await stopped;

    assert.equal(fake.child.killed, true);
  });
});

async function settle() {
  for (var round = 0; round < 10; round++) {
    await new Promise(function (resolve) {
      setImmediate(resolve);
    });
  }
}
