import { spawn } from 'node:child_process';
import { createInterface } from 'node:readline';

var STOP_TIMEOUT_MS = 5000;
var ANSI_CODES = /\x1b\[[0-9;]*m/g;
var NOT_SUPPORTED = { code: -32601, message: 'not supported by docsvault' };

export class AppServer {
  #command;
  #args;
  #env;
  #spawnProcess;
  #child = null;
  #exited = false;
  #nextId = 0;
  #pending = new Map();
  #notificationListeners = [];
  #serverRequestListener = null;
  #exitListeners = [];

  constructor({ command, args, env, spawnProcess }) {
    this.#command = command;
    this.#args = args;
    this.#env = env;
    this.#spawnProcess = spawnProcess || spawn;
  }

  start() {
    var appServer = this;
    var child = this.#spawnProcess(this.#command, this.#args, { env: this.#env, stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true });
    this.#child = child;

    createInterface({ input: child.stdout, crlfDelay: Infinity }).on('line', function (line) {
      appServer.#handleLine(line);
    });
    createInterface({ input: child.stderr, crlfDelay: Infinity }).on('line', function (line) {
      console.warn(`[codex] ${line.replace(ANSI_CODES, '')}`);
    });
    child.stdin.on('error', function (err) {
      console.warn(`[codex] stdin: ${err.message}`);
    });
    child.on('error', function (err) {
      console.error(`[codex] app-server process error: ${err.message}`);
      appServer.#handleExit(null, null);
    });
    child.on('exit', function (code, signal) {
      appServer.#handleExit(code, signal);
    });
  }

  request(method, params, timeoutMs) {
    if (!this.#child || this.#exited) {
      return Promise.reject(new Error(`${method}: app-server is not running`));
    }

    var id = this.#nextId++;
    var pending = this.#pending;
    var promise = new Promise(function (resolve, reject) {
      var timer = setTimeout(function () {
        pending.delete(id);
        reject(new Error(`${method} timed out after ${timeoutMs} ms`));
      }, timeoutMs);
      pending.set(id, { method, resolve, reject, timer });
    });
    this.#write({ id, method, params });
    return promise;
  }

  notify(method, params) {
    this.#write({ method, params });
  }

  onNotification(listener) {
    this.#notificationListeners.push(listener);
  }

  onServerRequest(listener) {
    this.#serverRequestListener = listener;
  }

  onExit(listener) {
    this.#exitListeners.push(listener);
  }

  stop() {
    var child = this.#child;
    if (!child || this.#exited) {
      return Promise.resolve();
    }

    var exited = new Promise(function (resolve) {
      var killTimer = setTimeout(function () {
        child.kill();
      }, STOP_TIMEOUT_MS);
      child.once('exit', function () {
        clearTimeout(killTimer);
        resolve();
      });
    });
    child.stdin.end();
    return exited;
  }

  #write(message) {
    if (!this.#child || this.#exited) {
      return;
    }

    this.#child.stdin.write(JSON.stringify(message) + '\n');
  }

  #handleLine(line) {
    if (!line.trim()) {
      return;
    }

    try {
      var message = JSON.parse(line);
    } catch {
      console.warn(`[codex] unreadable line: ${line.slice(0, 300)}`);
      return;
    }

    try {
      if (message.id !== undefined && message.method !== undefined) {
        this.#answerServerRequest(message);
        return;
      }

      if (message.id !== undefined) {
        this.#settleRequest(message);
        return;
      }

      for (var listenerIndex = 0; listenerIndex < this.#notificationListeners.length; listenerIndex++) {
        this.#notificationListeners[listenerIndex](message.method, message.params);
      }
    } catch (err) {
      console.error(`[codex] handling ${message.method || 'response ' + message.id} failed: ${err.stack}`);
    }
  }

  #answerServerRequest(message) {
    var result = null;
    if (this.#serverRequestListener) {
      result = this.#serverRequestListener(message.method, message.params);
    }

    if (!result) {
      this.#write({ id: message.id, error: NOT_SUPPORTED });
      return;
    }

    this.#write({ id: message.id, result });
  }

  #settleRequest(message) {
    var pending = this.#pending.get(message.id);
    if (!pending) {
      console.warn(`[codex] response for unknown request ${message.id}`);
      return;
    }

    this.#pending.delete(message.id);
    clearTimeout(pending.timer);
    if (message.error) {
      var requestError = new Error(`${pending.method}: ${message.error.message}`);
      requestError.code = message.error.code;
      pending.reject(requestError);
      return;
    }

    pending.resolve(message.result);
  }

  #handleExit(code, signal) {
    if (this.#exited) {
      return;
    }

    this.#exited = true;
    for (var pending of this.#pending.values()) {
      clearTimeout(pending.timer);
      pending.reject(new Error(`${pending.method}: app-server exited`));
    }
    this.#pending.clear();

    for (var listenerIndex = 0; listenerIndex < this.#exitListeners.length; listenerIndex++) {
      this.#exitListeners[listenerIndex](code, signal);
    }
  }
}
