import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Codex } from '@openai/codex-sdk';
import { CodexBridge } from '../../src/chat/codexBridge.js';

test('uses the configured model and reasoning effort', async function (testContext) {
  testContext.mock.method(console, 'log', function () {});
  var threadOptions = [];
  testContext.mock.method(Codex.prototype, 'startThread', function (options) {
    threadOptions.push(options);
    return {};
  });
  restoreEnvAfter(testContext, 'CODEX_MODEL');
  restoreEnvAfter(testContext, 'CODEX_REASONING_EFFORT');

  delete process.env.CODEX_MODEL;
  delete process.env.CODEX_REASONING_EFFORT;
  var defaultSession = await new CodexBridge([], 3000).createSession();
  process.env.CODEX_MODEL = 'chosen-model';
  process.env.CODEX_REASONING_EFFORT = 'high';
  var chosenSession = await new CodexBridge([], 3000).createSession();

  assert.equal(threadOptions[0].model, 'gpt-5.6-luna');
  assert.equal(threadOptions[0].modelReasoningEffort, 'low');
  assert.equal(threadOptions[1].model, 'chosen-model');
  assert.equal(threadOptions[1].modelReasoningEffort, 'high');
  assert.equal(threadOptions[1].sandboxMode, 'read-only');
  assert.equal(threadOptions[1].webSearchEnabled, false);
  await defaultSession.destroy();
  await chosenSession.destroy();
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
  ], 3000);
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
  var openSession = await new CodexBridge([], 3123).createSession();
  process.env.API_TOKEN = 'secret \n';
  var tokenSession = await new CodexBridge([], 3123).createSession();
  process.env.API_TOKEN = '   ';
  var blankTokenSession = await new CodexBridge([], 3123).createSession();

  assert.deepEqual(configs[0], {
    features: { shell_tool: false, view_image: false, multi_agent: false, goals: false },
    mcp_servers: { docsvault_chat: { url: 'http://127.0.0.1:3123/mcp', required: true } },
  });
  assert.deepEqual(configs[1], {
    features: { shell_tool: false, view_image: false, multi_agent: false, goals: false },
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
  restoreEnvAfter(testContext, 'DOCSVAULT_ENV_MARKER');

  process.env.NO_PROXY = 'intern.example';
  process.env.DOCSVAULT_ENV_MARKER = 'inherited';
  var session = await new CodexBridge([], 3000).createSession();

  assert.equal(envs[0].NO_PROXY, 'intern.example,127.0.0.1,localhost');
  assert.equal(envs[0].no_proxy, 'intern.example,127.0.0.1,localhost');
  assert.equal(envs[0].DOCSVAULT_ENV_MARKER, 'inherited');
  await session.destroy();
});

test('names the usage limit and its reset time when the warm up fails on it', async function (testContext) {
  testContext.mock.method(console, 'log', function () {});
  testContext.mock.method(console, 'error', function () {});
  testContext.mock.method(Codex.prototype, 'startThread', function () {
    return {
      async run() {
        throw new Error("You've hit your usage limit. Upgrade to Pro or try again at 2:21 PM.");
      },
    };
  });
  var session = await new CodexBridge([], 3000).createSession();

  await assert.rejects(session.warmUp(), function (error) {
    assert.deepEqual(error.chatEvent, {
      type: 'error',
      kind: 'limit',
      message: 'Das KI Kontingent ist aufgebraucht (Codex Usage Limit). Neue Anfragen erst wieder ab 2:21 PM.',
    });
    return true;
  });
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
  var bridge = new CodexBridge([], 3000);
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
