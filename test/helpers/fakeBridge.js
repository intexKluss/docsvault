import { httpError } from '../../src/http/httpError.js';

export function fakeBridge(options = {}) {
  var listeners = [];
  var threadCount = 0;
  var turnCount = 0;

  var bridge = {
    calls: [],

    get status() {
      return options.status || { state: 'ready', message: '' };
    },

    get usageLimits() {
      return options.usageLimits || null;
    },

    async start(port) {
      bridge.calls.push({ method: 'start', args: [port] });
    },

    stop() {
      bridge.calls.push({ method: 'stop', args: [] });
    },

    onEvent(listener) {
      listeners.push(listener);
    },

    emit(event) {
      for (var listenerIndex = 0; listenerIndex < listeners.length; listenerIndex++) {
        listeners[listenerIndex](event);
      }
    },

    async ensureThread(chat) {
      bridge.calls.push({ method: 'ensureThread', args: [chat] });
      if (chat.threadId) {
        return chat.threadId;
      }

      threadCount++;
      return 'thread-' + threadCount;
    },

    async startTurn(threadId, input) {
      bridge.calls.push({ method: 'startTurn', args: [threadId, input] });
      if (options.failStart) {
        throw httpError(502, 'turn/start failed');
      }

      turnCount++;
      var turnId = 'turn-' + turnCount;
      if (!options.holdTurns) {
        setImmediate(function () {
          emitAnswer(bridge, threadId, turnId);
        });
      }
      return turnId;
    },

    async steerTurn(threadId, turnId, input) {
      bridge.calls.push({ method: 'steerTurn', args: [threadId, turnId, input] });
      if (options.steerFails) {
        var steerError = httpError(409, 'turn/steer failed');
        steerError.stillActive = options.steerFails === 'active';
        throw steerError;
      }
    },

    async interruptTurn(threadId, turnId) {
      bridge.calls.push({ method: 'interruptTurn', args: [threadId, turnId] });
      setImmediate(function () {
        bridge.emit({ type: 'turnCompleted', threadId, turnId, status: 'interrupted', durationMs: 1, error: null });
      });
    },

    async unloadThread(threadId) {
      bridge.calls.push({ method: 'unloadThread', args: [threadId] });
    },

    async deleteThread(threadId) {
      bridge.calls.push({ method: 'deleteThread', args: [threadId] });
    },
  };
  return bridge;
}

function emitAnswer(bridge, threadId, turnId) {
  var itemId = 'item-' + turnId;
  bridge.emit({ type: 'turnStarted', threadId, turnId });
  bridge.emit({ type: 'itemStarted', threadId, turnId, item: { id: itemId, kind: 'agentText', phase: 'final_answer' } });
  bridge.emit({ type: 'itemDelta', threadId, turnId, itemId, kind: 'agentText', delta: 'ok', part: 0 });
  bridge.emit({ type: 'itemCompleted', threadId, turnId, item: { id: itemId, kind: 'agentText', phase: 'final_answer', text: 'ok' } });
  bridge.emit({ type: 'turnCompleted', threadId, turnId, status: 'completed', durationMs: 1, error: null });
}
