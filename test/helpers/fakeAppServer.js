import { EventEmitter } from 'node:events';
import { createInterface } from 'node:readline';
import { PassThrough } from 'node:stream';

export var RATE_LIMITS = {
  limitId: 'codex',
  primary: { usedPercent: 20, windowDurationMins: 300, resetsAt: 1796392880 },
  secondary: { usedPercent: 5, windowDurationMins: 10080, resetsAt: 1796979680 },
};

export function fakeAppServer() {
  var handlers = new Map();
  var pendingServerRequests = new Map();
  var nextServerRequestId = 0;
  var threadCount = 0;
  var turnCount = 0;

  var fake = {
    spawns: [],
    requests: [],
    clientNotifications: [],
    order: [],
    child: null,
    ignoreStdinEnd: false,

    spawnProcess(command, args, options) {
      var child = new EventEmitter();
      child.pid = 4000 + fake.spawns.length;
      child.stdin = new PassThrough();
      child.stdout = new PassThrough();
      child.stderr = new PassThrough();
      child.killed = false;
      child.exited = false;
      child.kill = function (signal) {
        child.killed = true;
        exitChild(child, null, signal || 'SIGTERM');
      };
      child.stdin.on('finish', function () {
        if (!fake.ignoreStdinEnd) {
          setImmediate(function () {
            exitChild(child, 0, null);
          });
        }
      });
      createInterface({ input: child.stdin, crlfDelay: Infinity }).on('line', function (line) {
        handleClientLine(child, line);
      });

      fake.spawns.push({ command, args, options, child });
      fake.child = child;
      return child;
    },

    onRequest(method, handler) {
      handlers.set(method, handler);
    },

    notify(method, params) {
      fake.writeRaw(JSON.stringify({ method, params }) + '\n');
    },

    request(method, params) {
      var id = nextServerRequestId++;
      var answer = new Promise(function (resolve) {
        pendingServerRequests.set(id, resolve);
      });
      fake.writeRaw(JSON.stringify({ id, method, params }) + '\n');
      return answer;
    },

    writeRaw(text) {
      fake.child.stdout.write(text);
    },

    writeStderr(text) {
      fake.child.stderr.write(text);
    },

    crash(code) {
      exitChild(fake.child, code, null);
    },

    requestsFor(method) {
      var matches = [];
      for (var requestIndex = 0; requestIndex < fake.requests.length; requestIndex++) {
        if (fake.requests[requestIndex].method === method) {
          matches.push(fake.requests[requestIndex].params);
        }
      }
      return matches;
    },
  };

  handlers.set('initialize', function () {
    return { userAgent: 'docsvault/0.167.0', codexHome: '/tmp/codexHome', platformFamily: 'unix', platformOs: 'linux' };
  });
  handlers.set('account/read', function () {
    return { account: { type: 'chatgpt', email: 'someone@example.com', planType: 'plus' }, requiresOpenaiAuth: true };
  });
  handlers.set('account/rateLimits/read', function () {
    return { rateLimits: RATE_LIMITS, rateLimitsByLimitId: null };
  });
  handlers.set('thread/start', function () {
    threadCount++;
    return { thread: { id: 'thread-' + threadCount }, model: 'gpt-6.2-sol', instructionSources: [] };
  });
  handlers.set('thread/resume', function (params) {
    return { thread: { id: params.threadId }, model: 'gpt-6.2-sol', instructionSources: [] };
  });
  handlers.set('turn/start', function () {
    turnCount++;
    return { turn: { id: 'turn-' + turnCount, status: 'inProgress', items: [], error: null } };
  });
  handlers.set('turn/steer', function (params) {
    return { turnId: params.expectedTurnId };
  });
  handlers.set('turn/interrupt', function () {
    return {};
  });
  handlers.set('thread/unsubscribe', function () {
    return { status: 'unsubscribed' };
  });
  handlers.set('thread/delete', function () {
    return {};
  });

  return fake;

  async function handleClientLine(child, line) {
    var message = JSON.parse(line);
    if (message.id === undefined) {
      fake.order.push(message.method);
      fake.clientNotifications.push(message);
      return;
    }

    if (message.method === undefined) {
      var resolve = pendingServerRequests.get(message.id);
      pendingServerRequests.delete(message.id);
      resolve(message);
      return;
    }

    fake.order.push(message.method);
    fake.requests.push({ method: message.method, params: message.params });
    var handler = handlers.get(message.method);
    if (!handler) {
      writeTo(child, { id: message.id, error: { code: -32601, message: 'unknown method ' + message.method } });
      return;
    }

    try {
      var result = await handler(message.params);
    } catch (err) {
      writeTo(child, { id: message.id, error: { code: err.code || -32600, message: err.message } });
      return;
    }

    writeTo(child, { id: message.id, result });
  }
}

export function rpcError(message, code) {
  var error = new Error(message);
  error.code = code || -32600;
  return error;
}

export function hangingHandler() {
  return new Promise(function () {});
}

function writeTo(child, message) {
  if (child.exited) {
    return;
  }

  child.stdout.write(JSON.stringify(message) + '\n');
}

function exitChild(child, code, signal) {
  if (child.exited) {
    return;
  }

  child.exited = true;
  child.emit('exit', code, signal);
}
