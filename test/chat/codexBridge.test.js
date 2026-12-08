import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, describe, it, mock } from 'node:test';
import { CodexBridge } from '../../src/chat/codexBridge.js';
import { formatResetTime } from '../../src/chat/codexUsage.js';
import { fakeAppServer, hangingHandler, rpcError } from '../helpers/fakeAppServer.js';

var PROJECT_ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
var CODEX_CWD = join(PROJECT_ROOT, 'data', 'codexCwd');
var PACKAGE_VERSION = JSON.parse(readFileSync(join(PROJECT_ROOT, 'package.json'), 'utf8')).version;
var ENV_NAMES = ['CODEX_MODEL', 'CODEX_PATH', 'CODEX_AUTO_COMPACT_TOKENS', 'API_TOKEN', 'NO_PROXY', 'no_proxy'];
var REGISTRY = [
  { name: 'otris DOCUMENTS API', description: 'otris Doku.', toolPrefix: 'otris', path: '/x' },
  { name: 'Intex Regeln', description: 'Firmenrichtlinien.', toolPrefix: 'intex_regeln', path: '/y' },
];
var CHAT = { id: 'chat-1', threadId: null, mcpToken: 'token1' };
var FAST_PREFIX = '[SCHNELL] Der Nutzer will eine zügige Antwort. Recherchiere gezielt und vermeide unnötige Toolaufrufe, aber kürze nie auf Kosten von Vollständigkeit oder fachlicher Präzision.\n\n';
var THOROUGH_PREFIX = '[GRÜNDLICH] Recherchiere gründlich. Lies alle nach dem Rechercheprotokoll relevanten Dokumente vollständig. Prüfe Voraussetzungen, Versionshinweise und Konsistenz, bevor du antwortest.\n\n';
var LOGIN_MESSAGE = 'Die Anmeldung für den KI Chat fehlt oder ist abgelaufen. Bitte informiere einen Administrator.';
var GENERIC_MESSAGE = 'Fehler bei der Verarbeitung. Bitte versuche es erneut.';
var DOCS_UNREACHABLE_MESSAGE = 'Die KI erreicht die Doku gerade nicht. Bitte versuche es gleich noch einmal.';
var RESTART_TURN_MESSAGE = 'Die KI wurde neu gestartet, die laufende Antwort ist verloren. Bitte frag noch einmal.';
var NO_TEXT = { attachments: [], changedFiles: [] };

describe('CodexBridge', function () {
  var fake;
  var bridge;
  var events;
  var logs;
  var savedEnv;

  beforeEach(function () {
    savedEnv = {};
    for (var nameIndex = 0; nameIndex < ENV_NAMES.length; nameIndex++) {
      savedEnv[ENV_NAMES[nameIndex]] = process.env[ENV_NAMES[nameIndex]];
      delete process.env[ENV_NAMES[nameIndex]];
    }
    fake = fakeAppServer();
    events = [];
    logs = [];
    mock.method(console, 'log', function (message) {
      logs.push(message);
    });
    mock.method(console, 'warn', function (message) {
      logs.push(message);
    });
    mock.method(console, 'error', function (message) {
      logs.push(message);
    });
  });

  afterEach(async function () {
    if (bridge) {
      await bridge.stop();
      bridge = null;
    }
    mock.restoreAll();
    for (var name in savedEnv) {
      if (savedEnv[name] === undefined) {
        delete process.env[name];
      } else {
        process.env[name] = savedEnv[name];
      }
    }
  });

  async function startBridge() {
    bridge = new CodexBridge(REGISTRY, { cwd: CODEX_CWD, spawnProcess: fake.spawnProcess, restartDelaysMs: [5, 20] });
    bridge.onEvent(function (event) {
      events.push(event);
    });
    await bridge.start(3123);
    return bridge;
  }

  function eventsOfType(type) {
    var matches = [];
    for (var eventIndex = 0; eventIndex < events.length; eventIndex++) {
      if (events[eventIndex].type === type) {
        matches.push(events[eventIndex]);
      }
    }
    return matches;
  }

  describe('process', function () {
    it('starts the codex launcher from @openai/codex with the app-server args', async function () {
      await startBridge();

      var spawned = fake.spawns[0];
      assert.equal(spawned.command, process.execPath);
      assert.match(spawned.args[0].replace(/\\/g, '/'), /node_modules\/@openai\/codex\/bin\/codex\.js$/);
      assert.deepEqual(spawned.args.slice(1), [
        'app-server', '--listen', 'stdio://', '-c', 'web_search="disabled"', '-c', 'model_auto_compact_token_limit=400000', '-c', 'features.multi_agent_v2.disable_native_tools=true', '-c', 'features.multi_agent_v2.root_agent_usage_hint_text=""', '-c', 'skills.include_instructions=false', '-c', 'skills.bundled.enabled=false',
        '--disable', 'shell_tool', '--disable', 'unified_exec', '--disable', 'view_image', '--disable', 'multi_agent', '--disable', 'goals',
        '--disable', 'image_generation', '--disable', 'apps', '--disable', 'plugins', '--disable', 'browser_use', '--disable', 'computer_use', '--disable', 'tool_suggest',
        '--disable', 'skill_search', '--disable', 'skill_mcp_dependency_install', '--disable', 'sleep_tool', '--disable', 'hooks', '--disable', 'memories',
      ]);
    });

    it('starts CODEX_PATH directly and takes the compact limit from CODEX_AUTO_COMPACT_TOKENS', async function () {
      process.env.CODEX_PATH = '/opt/codex/codex';
      process.env.CODEX_AUTO_COMPACT_TOKENS = '20000';
      await startBridge();

      var spawned = fake.spawns[0];
      assert.equal(spawned.command, '/opt/codex/codex');
      assert.equal(spawned.args[0], 'app-server');
      assert.ok(spawned.args.includes('model_auto_compact_token_limit=20000'));
    });

    it('keeps loopback out of the proxy and passes a trimmed API_TOKEN', async function () {
      process.env.NO_PROXY = 'proxy.intern';
      process.env.API_TOKEN = '  geheim  ';
      await startBridge();

      var env = fake.spawns[0].options.env;
      assert.equal(env.NO_PROXY, 'proxy.intern,127.0.0.1,localhost');
      assert.equal(env.no_proxy, 'proxy.intern,127.0.0.1,localhost');
      assert.equal(env.API_TOKEN, 'geheim');

      await bridge.ensureThread(CHAT);
      assert.equal(fake.requestsFor('thread/start')[0].config.mcp_servers.docsvault_chat.bearer_token_env_var, 'API_TOKEN');
    });

    it('treats a blank API_TOKEN like none', async function () {
      process.env.API_TOKEN = '   ';
      await startBridge();

      assert.equal(fake.spawns[0].options.env.NO_PROXY, '127.0.0.1,localhost');
      await bridge.ensureThread(CHAT);
      assert.equal(fake.requestsFor('thread/start')[0].config.mcp_servers.docsvault_chat.bearer_token_env_var, undefined);
    });

    it('ends stdin on stop and does not restart', async function () {
      await startBridge();

      await bridge.stop();
      await wait(30);

      assert.equal(fake.child.stdin.writableEnded, true);
      assert.equal(fake.spawns.length, 1);
      assert.deepEqual(eventsOfType('status'), [{ type: 'status', state: 'ready', message: '' }]);
    });
  });

  describe('handshake', function () {
    it('initializes, reads the account and the rate limits, then is ready', async function () {
      assert.deepEqual(new CodexBridge(REGISTRY, { spawnProcess: fake.spawnProcess }).status, { state: 'starting', message: 'Die KI startet gerade.' });
      await startBridge();

      assert.deepEqual(fake.order, ['initialize', 'initialized', 'account/read', 'account/rateLimits/read']);
      assert.deepEqual(fake.requestsFor('initialize')[0], { clientInfo: { name: 'docsvault', title: 'docsvault', version: PACKAGE_VERSION }, capabilities: { experimentalApi: false, requestAttestation: false } });
      assert.deepEqual(fake.requestsFor('account/read')[0], { refreshToken: false });
      assert.deepEqual(bridge.status, { state: 'ready', message: '' });
      var windows = [
        { name: '5 h', remainingPercent: 80, resetsAt: new Date(1796392880000).toISOString() },
        { name: 'Woche', remainingPercent: 95, resetsAt: new Date(1796979680000).toISOString() },
      ];
      assert.deepEqual(bridge.usageLimits, { windows });
      assert.deepEqual(eventsOfType('usageLimits'), [{ type: 'usageLimits', windows }]);
      assert.deepEqual(eventsOfType('status'), [{ type: 'status', state: 'ready', message: '' }]);
      for (var logIndex = 0; logIndex < logs.length; logIndex++) {
        assert.doesNotMatch(logs[logIndex], /someone@example\.com/);
      }
    });

    it('is ready without rate limits when reading them fails', async function () {
      fake.onRequest('account/rateLimits/read', function () {
        throw rpcError('backend down');
      });
      await startBridge();

      assert.equal(bridge.status.state, 'ready');
      assert.equal(bridge.usageLimits, null);
    });

    it('goes to error without login, stops the process and checks again on the next thread', async function () {
      var loggedIn = false;
      fake.onRequest('account/read', function () {
        if (loggedIn) {
          return { account: { type: 'chatgpt', planType: 'plus' }, requiresOpenaiAuth: true };
        }
        return { account: null, requiresOpenaiAuth: true };
      });
      await startBridge();

      assert.deepEqual(bridge.status, { state: 'error', message: LOGIN_MESSAGE });
      assert.equal(fake.requestsFor('account/rateLimits/read').length, 0);
      assert.equal(fake.spawns[0].child.stdin.writableEnded, true);
      await assert.rejects(bridge.ensureThread(CHAT), new Error(LOGIN_MESSAGE));
      assert.equal(fake.spawns.length, 2);

      loggedIn = true;
      assert.equal(await bridge.ensureThread(CHAT), 'thread-1');
      assert.equal(fake.spawns.length, 3);
      assert.equal(bridge.status.state, 'ready');
    });

    it('lets requests wait for a running handshake', async function () {
      var releaseInitialize;
      fake.onRequest('initialize', function () {
        return new Promise(function (resolve) {
          releaseInitialize = resolve;
        });
      });
      bridge = new CodexBridge(REGISTRY, { spawnProcess: fake.spawnProcess });
      var started = bridge.start(3123);

      var deleted = bridge.deleteThread('old-thread');
      await wait(5);
      releaseInitialize({ userAgent: 'x', codexHome: '/x', platformFamily: 'unix', platformOs: 'linux' });
      await started;
      await deleted;

      assert.deepEqual(fake.requestsFor('thread/delete'), [{ threadId: 'old-thread' }]);
    });
  });

  describe('threads', function () {
    it('starts a thread with model, sandbox, approvals, the chat mcp server and the system prompt of all vaults', async function () {
      await startBridge();

      assert.equal(await bridge.ensureThread(CHAT), 'thread-1');

      var params = fake.requestsFor('thread/start')[0];
      assert.equal(params.model, 'gpt-6.2-sol');
      assert.equal(params.cwd, CODEX_CWD);
      assert.equal(params.approvalPolicy, 'on-request');
      assert.equal(params.approvalsReviewer, 'user');
      assert.equal(params.sandbox, 'read-only');
      assert.deepEqual(params.config, { mcp_servers: { docsvault_chat: { url: 'http://127.0.0.1:3123/mcp/chat/token1', required: true } } });
      assert.match(params.developerInstructions, /otris DOCUMENTS API/);
      assert.match(params.developerInstructions, /Intex Regeln/);
      assert.match(params.developerInstructions, /intex_regeln_search/);
      assert.match(params.developerInstructions, /ARBEITSORDNER/);
      assert.match(params.developerInstructions, /CODEPRÜFUNG/);
    });

    it('takes the model from CODEX_MODEL', async function () {
      process.env.CODEX_MODEL = 'gpt-6.1-sol';
      await startBridge();

      await bridge.ensureThread(CHAT);
      await bridge.startTurn('thread-1', { clientMessageId: 'm1', text: 'Frage', mode: 'fast', ...NO_TEXT });

      assert.equal(fake.requestsFor('thread/start')[0].model, 'gpt-6.1-sol');
      assert.equal(fake.requestsFor('turn/start')[0].model, 'gpt-6.1-sol');
    });

    it('returns a loaded thread without a request', async function () {
      await startBridge();

      var threadId = await bridge.ensureThread(CHAT);
      assert.equal(await bridge.ensureThread({ ...CHAT, threadId }), threadId);

      assert.equal(fake.requestsFor('thread/start').length, 1);
      assert.equal(fake.requestsFor('thread/resume').length, 0);
    });

    it('resumes an unloaded thread with the same params and approvals', async function () {
      await startBridge();

      assert.equal(await bridge.ensureThread({ ...CHAT, threadId: 'old-thread' }), 'old-thread');

      var params = fake.requestsFor('thread/resume')[0];
      assert.equal(params.threadId, 'old-thread');
      assert.equal(params.excludeTurns, true);
      assert.equal(params.approvalPolicy, 'on-request');
      assert.equal(params.approvalsReviewer, 'user');
      assert.equal(params.config.mcp_servers.docsvault_chat.url, 'http://127.0.0.1:3123/mcp/chat/token1');
      assert.equal(fake.requestsFor('thread/start').length, 0);
    });

    it('starts a new thread when the rollout is missing', async function () {
      fake.onRequest('thread/resume', function (params) {
        throw rpcError('no rollout found for thread id ' + params.threadId);
      });
      await startBridge();

      assert.equal(await bridge.ensureThread({ ...CHAT, threadId: 'lost-thread' }), 'thread-1');
      assert.equal(fake.requestsFor('thread/start').length, 1);
    });

    it('reports an unreachable required mcp server as unreachable docs', async function () {
      fake.onRequest('thread/start', function () {
        throw rpcError('error creating thread: Fatal error: Failed to initialize session: required MCP servers failed to initialize: docsvault_chat: 404', -32603);
      });
      await startBridge();

      await assert.rejects(bridge.ensureThread(CHAT), { status: 503, message: DOCS_UNREACHABLE_MESSAGE });
      assert.deepEqual(matching(logs, /thread failed/), ['[codex] chat chat-1 thread failed: thread/start: error creating thread: Fatal error: Failed to initialize session: required MCP servers failed to initialize: docsvault_chat: 404']);
    });

    it('does not start a new thread for other resume errors', async function () {
      fake.onRequest('thread/resume', function () {
        throw rpcError('something else broke');
      });
      await startBridge();

      await assert.rejects(bridge.ensureThread({ ...CHAT, threadId: 'old-thread' }), function (err) {
        assert.equal(err.status, 502);
        assert.equal(err.message, GENERIC_MESSAGE);
        assert.match(err.cause.message, /something else broke/);
        return true;
      });
      assert.equal(fake.requestsFor('thread/start').length, 0);
    });

    it('unsubscribes a loaded thread once and resumes it next time', async function () {
      await startBridge();
      var threadId = await bridge.ensureThread(CHAT);

      await bridge.unloadThread(threadId);
      await bridge.unloadThread(threadId);
      await bridge.ensureThread({ ...CHAT, threadId });

      assert.deepEqual(fake.requestsFor('thread/unsubscribe'), [{ threadId }]);
      assert.equal(fake.requestsFor('thread/resume').length, 1);
    });

    it('deletes a thread and forgets it', async function () {
      await startBridge();
      var threadId = await bridge.ensureThread(CHAT);

      await bridge.deleteThread(threadId);
      await bridge.ensureThread({ ...CHAT, threadId });

      assert.deepEqual(fake.requestsFor('thread/delete'), [{ threadId }]);
      assert.equal(fake.requestsFor('thread/resume').length, 1);
    });

    it('warns once when threads load foreign instructions or mcp servers', async function () {
      fake.onRequest('thread/start', function () {
        return { thread: { id: 'thread-x' }, instructionSources: ['/home/me/.codex/AGENTS.md'] };
      });
      await startBridge();

      await bridge.ensureThread(CHAT);
      fake.notify('mcpServer/startupStatus/updated', { threadId: 'thread-x', name: 'papmcp', status: 'starting', error: null });
      await wait(5);

      var warnings = matching(logs, /give docsvault its own CODEX_HOME/);
      assert.equal(warnings.length, 1);
      assert.match(warnings[0], /\/home\/me\/\.codex\/AGENTS\.md/);
    });
  });

  describe('turns', function () {
    it('starts a fast turn with prefix, low effort, attachments, images and changed files', async function () {
      await startBridge();

      var turnId = await bridge.startTurn('thread-1', {
        clientMessageId: 'm1',
        text: 'Prüf das Skript',
        mode: 'fast',
        attachments: [{ path: 'a.js', absPath: '/w/a.js', isImage: false }, { path: 'bild.png', absPath: '/w/bild.png', isImage: true }],
        changedFiles: ['b.js', 'ordner/c.js'],
      });

      assert.equal(turnId, 'turn-1');
      assert.deepEqual(fake.requestsFor('turn/start')[0], {
        threadId: 'thread-1',
        clientUserMessageId: 'm1',
        input: [
          { type: 'text', text: FAST_PREFIX + 'Prüf das Skript\n\nAngehängt (im Arbeitsordner): a.js, bild.png (als Bild beigefügt)\n\nDer Nutzer hat seit deiner letzten Antwort diese Dateien geändert: b.js, ordner/c.js', text_elements: [] },
          { type: 'localImage', path: '/w/bild.png' },
        ],
        model: 'gpt-6.2-sol',
        effort: 'low',
        summary: 'auto',
      });
    });

    it('starts a thorough turn with high effort and the plain text', async function () {
      await startBridge();

      await bridge.startTurn('thread-1', { clientMessageId: 'm1', text: 'Frage', mode: 'thorough', ...NO_TEXT });

      var params = fake.requestsFor('turn/start')[0];
      assert.equal(params.effort, 'high');
      assert.deepEqual(params.input, [{ type: 'text', text: THOROUGH_PREFIX + 'Frage', text_elements: [] }]);
    });

    it('throws a german error when the turn does not start', async function () {
      fake.onRequest('turn/start', function () {
        throw rpcError('thread not found');
      });
      await startBridge();

      await assert.rejects(bridge.startTurn('thread-1', { clientMessageId: 'm1', text: 'Frage', mode: 'fast', ...NO_TEXT }), { status: 502, message: GENERIC_MESSAGE });
    });

    it('steers with the expected turn id and without the mode prefix', async function () {
      await startBridge();

      await bridge.steerTurn('thread-1', 'turn-7', { clientMessageId: 'm2', text: 'Noch was', attachments: [], changedFiles: ['a.js'] });

      assert.deepEqual(fake.requestsFor('turn/steer')[0], {
        threadId: 'thread-1',
        expectedTurnId: 'turn-7',
        clientUserMessageId: 'm2',
        input: [{ type: 'text', text: 'Noch was\n\nDer Nutzer hat seit deiner letzten Antwort diese Dateien geändert: a.js', text_elements: [] }],
      });
    });

    it('marks a failed steer as still active only while the turn runs', async function () {
      fake.onRequest('turn/steer', function () {
        throw rpcError('no active turn to steer');
      });
      await startBridge();
      fake.notify('turn/started', { threadId: 'thread-1', turn: { id: 'turn-7' } });
      await wait(5);

      await assert.rejects(bridge.steerTurn('thread-1', 'turn-7', { clientMessageId: 'm2', text: 'x', ...NO_TEXT }), function (err) {
        assert.equal(err.stillActive, true);
        assert.equal(err.status, 409);
        assert.match(err.message, /laufende Antwort/);
        return true;
      });

      fake.notify('turn/completed', { threadId: 'thread-1', turn: { id: 'turn-7', status: 'completed', error: null, durationMs: 10 } });
      await wait(5);
      await assert.rejects(bridge.steerTurn('thread-1', 'turn-7', { clientMessageId: 'm3', text: 'x', ...NO_TEXT }), function (err) {
        assert.equal(err.stillActive, false);
        return true;
      });
    });

    it('interrupts with thread and turn id', async function () {
      await startBridge();

      await bridge.interruptTurn('thread-1', 'turn-7');

      assert.deepEqual(fake.requestsFor('turn/interrupt'), [{ threadId: 'thread-1', turnId: 'turn-7' }]);
    });

    it('marks a failed interrupt as still active only while the turn runs', async function () {
      fake.onRequest('turn/interrupt', function () {
        throw rpcError('no active turn to interrupt');
      });
      await startBridge();
      fake.notify('turn/started', { threadId: 'thread-1', turn: { id: 'turn-7' } });
      await wait(5);

      await assert.rejects(bridge.interruptTurn('thread-1', 'turn-7'), function (err) {
        assert.equal(err.stillActive, true);
        assert.equal(err.status, 502);
        assert.equal(err.message, 'Die Antwort ließ sich nicht abbrechen. Bitte versuche es noch einmal.');
        assert.match(err.cause.message, /no active turn/);
        return true;
      });

      fake.notify('turn/completed', { threadId: 'thread-1', turn: { id: 'turn-7', status: 'completed', error: null, durationMs: 10 } });
      await wait(5);
      await assert.rejects(bridge.interruptTurn('thread-1', 'turn-7'), function (err) {
        assert.equal(err.stillActive, false);
        return true;
      });
    });
  });

  describe('events', function () {
    it('turns app-server notifications into bridge events', async function () {
      await startBridge();
      events = [];
      var base = { threadId: 't1', turnId: 'u1' };

      fake.notify('turn/started', { threadId: 't1', turn: { id: 'u1', status: 'inProgress' } });
      fake.notify('item/started', { ...base, item: { type: 'userMessage', id: 'user1', clientId: 'm1', content: [] } });
      fake.notify('item/started', { ...base, item: { type: 'reasoning', id: 'r1', summary: [], content: [] } });
      fake.notify('item/reasoning/summaryTextDelta', { ...base, itemId: 'r1', delta: 'Erst', summaryIndex: 0 });
      fake.notify('item/reasoning/summaryTextDelta', { ...base, itemId: 'r1', delta: 'Dann', summaryIndex: 1 });
      fake.notify('item/completed', { ...base, item: { type: 'reasoning', id: 'r1', summary: ['Erst', 'Dann'], content: [] } });
      fake.notify('item/started', { ...base, item: { type: 'mcpToolCall', id: 'c1', server: 'docsvault_chat', tool: 'otris_search', status: 'inProgress', arguments: { query: 'Mappe' }, result: null, error: null, durationMs: null } });
      fake.notify('item/mcpToolCall/progress', { ...base, itemId: 'c1', message: 'sucht' });
      fake.notify('item/completed', { ...base, item: { type: 'mcpToolCall', id: 'c1', server: 'docsvault_chat', tool: 'otris_search', status: 'completed', arguments: { query: 'Mappe' }, result: { content: [{ type: 'text', text: 'Treffer 1' }, { type: 'image', data: 'x' }, { type: 'text', text: 'Treffer 2' }], structuredContent: null, _meta: null }, error: null, durationMs: 42 } });
      fake.notify('item/started', { ...base, item: { type: 'contextCompaction', id: 'k1' } });
      fake.notify('item/completed', { ...base, item: { type: 'contextCompaction', id: 'k1' } });
      fake.notify('item/started', { ...base, item: { type: 'agentMessage', id: 'a1', text: '', phase: 'final_answer' } });
      fake.notify('item/agentMessage/delta', { ...base, itemId: 'a1', delta: 'Antwort' });
      fake.notify('item/completed', { ...base, item: { type: 'agentMessage', id: 'a1', text: 'Antwort', phase: 'final_answer' } });
      fake.notify('item/completed', { ...base, item: { type: 'userMessage', id: 'user1', clientId: 'm1', content: [] } });
      fake.notify('thread/tokenUsage/updated', { ...base, tokenUsage: { total: { totalTokens: 90000 }, last: { totalTokens: 16744 }, modelContextWindow: 475000 } });
      fake.notify('thread/status/changed', { threadId: 't1', status: { type: 'idle' } });
      fake.notify('turn/completed', { threadId: 't1', turn: { id: 'u1', status: 'completed', error: null, durationMs: 1234 } });
      await wait(5);

      assert.deepEqual(events, [
        { type: 'turnStarted', threadId: 't1', turnId: 'u1' },
        { type: 'itemStarted', threadId: 't1', turnId: 'u1', item: { id: 'r1', kind: 'reasoning', text: '' } },
        { type: 'itemDelta', threadId: 't1', turnId: 'u1', itemId: 'r1', kind: 'reasoning', delta: 'Erst', part: 0 },
        { type: 'itemDelta', threadId: 't1', turnId: 'u1', itemId: 'r1', kind: 'reasoning', delta: 'Dann', part: 1 },
        { type: 'itemCompleted', threadId: 't1', turnId: 'u1', item: { id: 'r1', kind: 'reasoning', text: 'Erst\n\nDann' } },
        { type: 'itemStarted', threadId: 't1', turnId: 'u1', item: { id: 'c1', kind: 'tool', server: 'docsvault_chat', tool: 'otris_search', arguments: { query: 'Mappe' }, status: 'inProgress', result: null, structuredContent: null, error: null, durationMs: null } },
        { type: 'toolProgress', threadId: 't1', turnId: 'u1', itemId: 'c1', message: 'sucht' },
        { type: 'itemCompleted', threadId: 't1', turnId: 'u1', item: { id: 'c1', kind: 'tool', server: 'docsvault_chat', tool: 'otris_search', arguments: { query: 'Mappe' }, status: 'completed', result: 'Treffer 1\nTreffer 2', structuredContent: null, error: null, durationMs: 42 } },
        { type: 'itemStarted', threadId: 't1', turnId: 'u1', item: { id: 'k1', kind: 'compaction' } },
        { type: 'itemCompleted', threadId: 't1', turnId: 'u1', item: { id: 'k1', kind: 'compaction' } },
        { type: 'itemStarted', threadId: 't1', turnId: 'u1', item: { id: 'a1', kind: 'agentText', phase: 'final_answer', text: '' } },
        { type: 'itemDelta', threadId: 't1', turnId: 'u1', itemId: 'a1', kind: 'agentText', delta: 'Antwort', part: 0 },
        { type: 'itemCompleted', threadId: 't1', turnId: 'u1', item: { id: 'a1', kind: 'agentText', phase: 'final_answer', text: 'Antwort' } },
        { type: 'contextUsage', threadId: 't1', turnId: 'u1', usedTokens: 16744, windowTokens: 475000 },
        { type: 'turnCompleted', threadId: 't1', turnId: 'u1', status: 'completed', durationMs: 1234, error: null },
      ]);
    });

    it('reports a failed tool call with its error message', async function () {
      await startBridge();
      events = [];

      fake.notify('item/completed', { threadId: 't1', turnId: 'u1', item: { type: 'mcpToolCall', id: 'c2', server: 'docsvault_chat', tool: 'workspace_write', status: 'failed', arguments: {}, result: null, error: { message: 'Datei zu groß' }, durationMs: 3 } });
      await wait(5);

      assert.equal(events[0].item.status, 'failed');
      assert.equal(events[0].item.result, null);
      assert.equal(events[0].item.error, 'Datei zu groß');
    });

    it('passes the structured content of a tool result on', async function () {
      await startBridge();
      events = [];

      fake.notify('item/completed', { threadId: 't1', turnId: 'u1', item: { type: 'mcpToolCall', id: 'c3', server: 'docsvault_chat', tool: 'docsvault_check', status: 'completed', arguments: { path: 'a.js' }, result: { content: [{ type: 'text', text: '2 Fehler in a.js' }], structuredContent: { errorCount: 2 }, _meta: null }, error: null, durationMs: 9 } });
      await wait(5);

      assert.deepEqual(events[0].item.structuredContent, { errorCount: 2 });
    });

    it('merges sparse rate limit updates and emits the usage limits only on change', async function () {
      await startBridge();
      events = [];

      fake.notify('account/rateLimits/updated', { rateLimits: { primary: { usedPercent: 20, windowDurationMins: 300, resetsAt: 1796392880 }, secondary: null } });
      fake.notify('account/rateLimits/updated', { rateLimits: { primary: { usedPercent: 50, windowDurationMins: 300, resetsAt: 1796392880 }, secondary: null } });
      await wait(5);

      assert.equal(events.length, 1);
      assert.deepEqual(events[0].windows, [
        { name: '5 h', remainingPercent: 50, resetsAt: new Date(1796392880000).toISOString() },
        { name: 'Woche', remainingPercent: 95, resetsAt: new Date(1796979680000).toISOString() },
      ]);
      assert.deepEqual(bridge.usageLimits, { windows: events[0].windows });
    });
  });

  describe('turn errors', function () {
    async function failTurn(notifications, turn) {
      events = [];
      for (var notificationIndex = 0; notificationIndex < notifications.length; notificationIndex++) {
        fake.notify(notifications[notificationIndex].method, notifications[notificationIndex].params);
      }
      fake.notify('turn/completed', { threadId: 't1', turn: { id: 'u1', status: 'failed', error: null, durationMs: 5, ...turn } });
      await wait(5);
      return eventsOfType('turnCompleted')[0].error;
    }

    function errorNotification(message, codexErrorInfo, willRetry) {
      return { method: 'error', params: { threadId: 't1', turnId: 'u1', willRetry, error: { message, codexErrorInfo, additionalDetails: null } } };
    }

    it('names the reset time of the exhausted window for a usage limit', async function () {
      await startBridge();
      fake.notify('account/rateLimits/updated', { rateLimits: { primary: { usedPercent: 100, windowDurationMins: 300, resetsAt: 1796400000 }, secondary: { usedPercent: 40, windowDurationMins: 10080, resetsAt: 1796900000 } } });

      var error = await failTurn([errorNotification('You have hit your usage limit.', 'usageLimitExceeded', false)], {});

      assert.deepEqual(error, { message: 'Das KI Kontingent ist aufgebraucht. Neue Anfragen erst wieder ab ' + formatResetTime(1796400000) + '.', kind: 'limit' });
    });

    it('falls back to the time in the codex message for a rate limit', async function () {
      await startBridge();

      var error = await failTurn([], { error: { message: 'Rate limit reached, try again at 3:45 PM.', codexErrorInfo: 'rateLimitExceeded' } });

      assert.deepEqual(error, { message: 'Das KI Kontingent ist aufgebraucht. Neue Anfragen erst wieder ab 3:45 PM.', kind: 'limit' });
    });

    it('ignores retried errors and keeps the first final error of a turn', async function () {
      await startBridge();

      var error = await failTurn([
        errorNotification('Reconnecting... 1/5', { responseStreamDisconnected: { httpStatusCode: null } }, true),
        errorNotification('context too long', 'contextWindowExceeded', false),
        errorNotification('later', 'serverOverloaded', false),
      ], { error: { message: 'other', codexErrorInfo: 'other' } });

      assert.deepEqual(error, { message: 'Der Chat ist zu lang geworden. Starte bitte einen neuen Chat.' });
      assert.equal(matching(logs, /retrying: Reconnecting/).length, 1);
    });

    it('maps login, connection, overload and unknown errors', async function () {
      await startBridge();

      assert.deepEqual(await failTurn([], { error: { message: 'x', codexErrorInfo: 'unauthorized' } }), { message: LOGIN_MESSAGE });
      assert.deepEqual(await failTurn([], { error: { message: 'x', codexErrorInfo: { httpConnectionFailed: { httpStatusCode: 502 } } } }), { message: 'Der KI Dienst ist gerade nicht erreichbar. Bitte versuche es später erneut.' });
      assert.deepEqual(await failTurn([], { error: { message: 'x', codexErrorInfo: 'serverOverloaded' } }), { message: 'Die KI ist gerade überlastet. Bitte versuche es gleich noch einmal.' });
      assert.deepEqual(await failTurn([], { error: { message: 'x', codexErrorInfo: 'other' } }), { message: GENERIC_MESSAGE });
      assert.deepEqual(await failTurn([], {}), { message: GENERIC_MESSAGE });
    });

    it('reports no error for completed and interrupted turns', async function () {
      await startBridge();

      assert.equal(await failTurn([errorNotification('x', 'other', false)], { status: 'interrupted' }), null);
      assert.equal(await failTurn([], { status: 'completed' }), null);
    });

    it('turns the next failed turn after a failed docsvault_chat server into the docs message', async function () {
      await startBridge();
      fake.notify('mcpServer/startupStatus/updated', { threadId: 't1', name: 'docsvault_chat', status: 'failed', error: 'connection refused' });

      var error = await failTurn([], { error: { message: 'x', codexErrorInfo: 'other' } });

      assert.deepEqual(error, { message: DOCS_UNREACHABLE_MESSAGE });
      assert.deepEqual(await failTurn([], { error: { message: 'x', codexErrorInfo: 'other' } }), { message: GENERIC_MESSAGE });
    });
  });

  describe('server requests', function () {
    it('approves only mcp tool calls of docsvault_chat', async function () {
      await startBridge();
      var approval = { threadId: 't1', turnId: 'u1', serverName: 'docsvault_chat', mode: 'form', message: 'Allow the docsvault_chat MCP server to run tool "workspace_write"?', requestedSchema: { type: 'object', properties: {} }, _meta: { codex_approval_kind: 'mcp_tool_call', persist: ['session', 'always'] } };

      assert.deepEqual((await fake.request('mcpServer/elicitation/request', approval)).result, { action: 'accept', content: null, _meta: null });
      assert.deepEqual((await fake.request('mcpServer/elicitation/request', { ...approval, serverName: 'papmcp' })).result, { action: 'decline', content: null, _meta: null });
      assert.deepEqual((await fake.request('mcpServer/elicitation/request', { ...approval, _meta: { codex_approval_kind: 'other' } })).result, { action: 'decline', content: null, _meta: null });
      assert.deepEqual((await fake.request('mcpServer/elicitation/request', { ...approval, _meta: null })).result, { action: 'decline', content: null, _meta: null });
      assert.deepEqual(matching(logs, /approved/), ['[codex] thread t1 approved a docsvault_chat tool call']);
    });

    it('declines command and file change approvals and rejects everything else', async function () {
      await startBridge();

      assert.deepEqual((await fake.request('item/commandExecution/requestApproval', { threadId: 't1' })).result, { decision: 'decline' });
      assert.deepEqual((await fake.request('item/fileChange/requestApproval', { threadId: 't1' })).result, { decision: 'decline' });
      assert.deepEqual((await fake.request('item/tool/requestUserInput', { threadId: 't1' })).error, { code: -32601, message: 'not supported by docsvault' });
    });
  });

  describe('crash', function () {
    it('fails active turns, restarts, gets ready again and resumes threads', async function () {
      await startBridge();
      var threadId = await bridge.ensureThread(CHAT);
      fake.notify('turn/started', { threadId, turn: { id: 'turn-9' } });
      await wait(5);
      events = [];

      fake.crash(1);
      await until(function () {
        return bridge.status.state === 'ready';
      });

      assert.deepEqual(events.slice(0, 2), [
        { type: 'turnCompleted', threadId, turnId: 'turn-9', status: 'failed', durationMs: null, error: { message: RESTART_TURN_MESSAGE } },
        { type: 'status', state: 'restarting', message: 'Die KI wird neu gestartet. Bitte warte einen Moment.' },
      ]);
      assert.deepEqual(eventsOfType('status')[1], { type: 'status', state: 'ready', message: '' });
      assert.equal(fake.spawns.length, 2);

      await bridge.ensureThread({ ...CHAT, threadId });
      assert.deepEqual(fake.requestsFor('thread/resume')[0].threadId, threadId);
    });

    it('rejects requests while restarting', async function () {
      fake.onRequest('thread/delete', hangingHandler);
      await startBridge();

      var deleted = bridge.deleteThread('thread-1');
      await wait(5);
      fake.crash(1);

      await assert.rejects(deleted, /thread\/delete: app-server exited/);
      await assert.rejects(bridge.deleteThread('thread-1'), { status: 503, message: 'Die KI wird neu gestartet. Bitte warte einen Moment.' });
    });

    it('backs off on repeated crashes and resets after a good handshake', async function () {
      var initializeWorks = false;
      fake.onRequest('initialize', function () {
        if (initializeWorks) {
          return { userAgent: 'x', codexHome: '/x', platformFamily: 'unix', platformOs: 'linux' };
        }
        return new Promise(function () {});
      });
      bridge = new CodexBridge(REGISTRY, { spawnProcess: fake.spawnProcess, restartDelaysMs: [5, 20] });
      bridge.start(3123);
      await wait(5);

      fake.crash(1);
      await until(function () {
        return fake.spawns.length === 2;
      });
      fake.crash(1);
      await until(function () {
        return fake.spawns.length === 3;
      });
      initializeWorks = true;
      fake.crash(1);
      await until(function () {
        return bridge.status.state === 'ready';
      });
      fake.crash(1);
      await until(function () {
        return fake.spawns.length === 5;
      });

      assert.deepEqual(matching(logs, /restarting the app-server/), [
        '[codex] restarting the app-server in 5 ms',
        '[codex] restarting the app-server in 20 ms',
        '[codex] restarting the app-server in 20 ms',
        '[codex] restarting the app-server in 5 ms',
      ]);
    });
  });
});

function matching(lines, pattern) {
  var matches = [];
  for (var lineIndex = 0; lineIndex < lines.length; lineIndex++) {
    if (pattern.test(lines[lineIndex])) {
      matches.push(lines[lineIndex]);
    }
  }
  return matches;
}

function wait(ms) {
  return new Promise(function (resolve) {
    setTimeout(resolve, ms);
  });
}

async function until(check) {
  for (var round = 0; round < 200; round++) {
    if (check()) {
      return;
    }
    await wait(5);
  }
  throw new Error('condition not reached');
}
