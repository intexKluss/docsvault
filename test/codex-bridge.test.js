import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Codex } from '@openai/codex-sdk';
import { CodexBridge } from '../src/codex-bridge.js';

test('uses the selected model and shares one check across concurrent sessions', async function (testContext) {
  testContext.mock.method(console, 'log', function () {});
  var threadOptions = [];
  testContext.mock.method(Codex.prototype, 'startThread', function (options) {
    threadOptions.push(options);
    return {};
  });
  var checks = 0;
  var bridge = new CodexBridge([], 3000, async function () {
    checks++;
    return { model: 'available-model', reasoningEffort: 'high' };
  });

  var sessions = await Promise.all([bridge.createSession(), bridge.createSession()]);

  assert.equal(checks, 1);
  assert.equal(threadOptions.length, 2);
  for (var options of threadOptions) {
    assert.equal(options.model, 'available-model');
    assert.equal(options.modelReasoningEffort, 'high');
    assert.equal(options.sandboxMode, 'read-only');
    assert.equal(options.webSearchEnabled, false);
  }
  for (var session of sessions) {
    await session.destroy();
  }
});

test('retries the model check after login or connection failure', async function (testContext) {
  testContext.mock.method(console, 'log', function () {});
  testContext.mock.method(Codex.prototype, 'startThread', function () {
    return {};
  });
  var checks = 0;
  var bridge = new CodexBridge([], 3000, async function () {
    checks++;
    if (checks === 1) {
      throw new Error('Codex Login fehlt');
    }

    return { model: 'available-model', reasoningEffort: 'low' };
  });

  await assert.rejects(bridge.createSession(), /Codex Login fehlt/);
  var session = await bridge.createSession();

  assert.equal(checks, 2);
  await session.destroy();
});

test('repeats the vault research rules for every user question', async function (testContext) {
  testContext.mock.method(console, 'log', function () {});
  var prompts = [];
  testContext.mock.method(Codex.prototype, 'startThread', function () {
    return {
      async run(prompt) {
        prompts.push(prompt);
      },
      async runStreamed(prompt) {
        prompts.push(prompt);
        return {
          events: createEvents([
            { type: 'item.completed', item: { type: 'agent_message', text: 'Antwort' } },
            { type: 'turn.completed' },
          ]),
        };
      },
    };
  });
  var bridge = new CodexBridge([
    { name: 'otris DOCUMENTS API', description: 'otris Doku.', toolPrefix: 'otris', path: '/x' },
  ], 3000, resolveAvailableModel('high'));
  var session = await bridge.createSession();

  await session.warmUp();
  var eventTypes = [];
  for await (var event of session.send('Was ist ein FormGadget?', 'fast')) {
    eventTypes.push(event.type);
  }

  assert.deepEqual(eventTypes, ['chunk', 'done']);
  assert.match(prompts[1], /Definitions- und Übersichtsfragen/);
  assert.match(prompts[1], /Code nur, wenn der Nutzer ausdrücklich danach fragt/);
  assert.match(prompts[1], /Was ist ein FormGadget\?/);
  await session.destroy();
});

test('points codex at the own /mcp endpoint as a required server', async function (testContext) {
  testContext.mock.method(console, 'log', function () {});
  var configs = [];
  var envs = [];
  testContext.mock.method(Codex.prototype, 'startThread', function () {
    configs.push(this.options.config);
    envs.push(this.options.env);
    return {};
  });
  restoreEnvAfter(testContext, 'API_TOKEN');

  delete process.env.API_TOKEN;
  var openSession = await new CodexBridge([], 3123, resolveAvailableModel('low')).createSession();
  process.env.API_TOKEN = 'secret \n';
  var tokenSession = await new CodexBridge([], 3123, resolveAvailableModel('low')).createSession();
  process.env.API_TOKEN = '   ';
  var blankTokenSession = await new CodexBridge([], 3123, resolveAvailableModel('low')).createSession();

  assert.deepEqual(configs[0], {
    features: { shell_tool: false },
    mcp_servers: { docsvault_chat: { url: 'http://127.0.0.1:3123/mcp', required: true } },
  });
  assert.deepEqual(configs[1], {
    features: { shell_tool: false },
    mcp_servers: {
      docsvault_chat: { url: 'http://127.0.0.1:3123/mcp', required: true, bearer_token_env_var: 'API_TOKEN' },
    },
  });
  assert.equal(envs[1].API_TOKEN, 'secret');
  assert.deepEqual(configs[2], configs[0]);
  await openSession.destroy();
  await tokenSession.destroy();
  await blankTokenSession.destroy();
});

test('keeps loopback calls of codex away from an http proxy', async function (testContext) {
  testContext.mock.method(console, 'log', function () {});
  var envs = [];
  testContext.mock.method(Codex.prototype, 'startThread', function () {
    envs.push(this.options.env);
    return {};
  });
  restoreEnvAfter(testContext, 'NO_PROXY');

  process.env.NO_PROXY = 'intern.example';
  var session = await new CodexBridge([], 3000, resolveAvailableModel('low')).createSession();

  assert.equal(envs[0].NO_PROXY, 'intern.example,127.0.0.1,localhost');
  assert.equal(envs[0].no_proxy, 'intern.example,127.0.0.1,localhost');
  assert.equal(envs[0].PATH, process.env.PATH);
  await session.destroy();
});

test('does not report a counted reconnect attempt as an error', async function (testContext) {
  var result = await sendWithEvents(testContext, [
    { type: 'error', message: 'Reconnecting... 1/2 (stream disconnected)' },
    { type: 'item.completed', item: { type: 'agent_message', text: 'Antwort' } },
    { type: 'turn.completed' },
  ]);

  assert.deepEqual(result.types, ['chunk', 'done']);
});

test('still reports a real codex error', async function (testContext) {
  var result = await sendWithEvents(testContext, [
    { type: 'error', message: 'stream error: unexpected status 500' },
    { type: 'turn.completed' },
  ]);

  assert.deepEqual(result.types, ['error', 'done']);
});

test('stops the turn when codex waits for the network', async function (testContext) {
  var result = await sendWithEvents(testContext, [
    { type: 'error', message: 'Reconnecting... waiting for network (Connection failed: error sending request)' },
    { type: 'item.completed', item: { type: 'agent_message', text: 'Antwort' } },
    { type: 'turn.completed' },
  ]);

  assert.deepEqual(result.types, ['error']);
  assert.match(result.events[0].message, /nicht erreichbar/);
  assert.equal(result.signal.aborted, true);
});

test('reports a failed turn only once', async function (testContext) {
  var result = await sendWithEvents(testContext, [
    { type: 'error', message: 'stream error: unexpected status 500' },
    { type: 'turn.failed', error: { message: 'stream error: unexpected status 500' } },
  ]);

  assert.deepEqual(result.types, ['error', 'done']);
});

function resolveAvailableModel(reasoningEffort) {
  return async function () {
    return { model: 'available-model', reasoningEffort };
  };
}

function restoreEnvAfter(testContext, name) {
  var previousValue = process.env[name];
  testContext.after(function () {
    if (previousValue === undefined) {
      delete process.env[name];
    } else {
      process.env[name] = previousValue;
    }
  });
}

async function sendWithEvents(testContext, events) {
  testContext.mock.method(console, 'log', function () {});
  testContext.mock.method(console, 'error', function () {});
  var result = { types: [], events: [], signal: null };
  testContext.mock.method(Codex.prototype, 'startThread', function () {
    return {
      async run() {},
      async runStreamed(prompt, options) {
        result.signal = options.signal;
        return { events: createEvents(events) };
      },
    };
  });
  var bridge = new CodexBridge([], 3000, resolveAvailableModel('low'));
  var session = await bridge.createSession();
  await session.warmUp();

  for await (var event of session.send('Was ist ein FormGadget?', 'fast')) {
    result.types.push(event.type);
    result.events.push(event);
  }
  await session.destroy();
  return result;
}

async function* createEvents(events) {
  for (var eventIndex = 0; eventIndex < events.length; eventIndex++) {
    yield events[eventIndex];
  }
}
