import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, it, mock } from 'node:test';
import { ChatService } from '../../src/chat/chatService.js';
import { ChatStore, hashBrowserKey } from '../../src/chat/chatStore.js';
import { writeWorkspaceFile } from '../../src/workspace/workspace.js';
import { fakeBridge } from '../helpers/fakeBridge.js';

var VALID_KEY = 'abcdefghijklmnopqrstuvwxyzABCDEFGHIJ0123-_x';
var OTHER_KEY = 'ZYXWVUTSRQPONMLKJIHGFEDCBAzyxwvutsrqponmlkj';
var VAULTS = [{ toolPrefix: 'otris', name: 'otris', description: 'Test' }];
var DAY_MS = 24 * 60 * 60 * 1000;
var MINUTE_MS = 60 * 1000;
var WAIT_TIMEOUT_MS = 2000;

describe('ChatService', function () {
  var dataDir;
  var chatStore;
  var keyHash;
  var runningServices;

  beforeEach(function () {
    dataDir = mkdtempSync(join(tmpdir(), 'docsvault-service-'));
    chatStore = new ChatStore(dataDir);
    chatStore.loadIndex();
    keyHash = hashBrowserKey(VALID_KEY);
    runningServices = [];
  });

  afterEach(async function () {
    for (var serviceIndex = 0; serviceIndex < runningServices.length; serviceIndex++) {
      await runningServices[serviceIndex].shutdown();
    }
    mock.timers.reset();
    rmSync(dataDir, { recursive: true, force: true });
  });

  function startService(bridgeOptions = {}, maxActiveTurns = 5) {
    var bridge = fakeBridge(bridgeOptions);
    var service = new ChatService({ bridge, chatStore, vaultRegistry: VAULTS, maxActiveTurns });
    var watcher = watchEvents(service);
    service.start();
    runningServices.push(service);
    return { bridge, service, watcher };
  }

  function message(clientMessageId, text, extra = {}) {
    return { clientMessageId, text, mode: 'fast', attachments: [], ...extra };
  }

  describe('sending', function () {
    it('runs a turn, stores the history in order and sets the title from the first line', async function () {
      var { bridge, service, watcher } = startService();
      var chat = service.createChat(keyHash, 'otris', 'request-1');
      var storedThreadIdAtStart = 'not called';
      var startTurn = bridge.startTurn;
      bridge.startTurn = function (threadId, input) {
        storedThreadIdAtStart = chatStore.getChat(keyHash, chat.id).threadId;
        return startTurn(threadId, input);
      };

      await service.sendMessage(keyHash, chat.id, message('m1', '  Wie lese ich ein Feld?\r\nZweite Zeile'));
      var completed = await waitForEvent(watcher, 'turn_completed');

      assert.equal(storedThreadIdAtStart, 'thread-1');
      assert.equal(completed.entry.status, 'completed');
      assert.equal(completed.entry.turnId, 'turn-1');
      assert.deepEqual(historyKinds(chatStore.readHistory(keyHash, chat.id)), ['user', 'agentText', 'turnEnd']);
      assert.deepEqual(eventTypes(watcher), [
        'chat_created', 'user_message', 'chat_updated', 'turn_started', 'item_started', 'item_delta', 'item_completed', 'turn_completed', 'chat_updated',
      ]);

      var chatUpdates = eventsOfType(watcher, 'chat_updated');
      assert.equal(chatUpdates[0].chat.running, true);
      assert.equal(chatUpdates[0].chat.title, 'Wie lese ich ein Feld?');
      assert.equal(chatUpdates[1].chat.running, false);
      assert.equal(chatStore.getChat(keyHash, chat.id).title, 'Wie lese ich ein Feld?');

      var startInput = callsOf(bridge, 'startTurn')[0].args[1];
      assert.equal(startInput.clientMessageId, 'm1');
      assert.equal(startInput.mode, 'fast');
      assert.deepEqual(startInput.attachments, []);
      assert.deepEqual(startInput.changedFiles, []);

      var userEntry = eventsOfType(watcher, 'user_message')[0].entry;
      assert.equal(userEntry.id, 'm1');
      assert.equal(userEntry.steered, false);
    });

    it('keeps the title after the first message and a title renamed before it', async function () {
      var { service, watcher } = startService();
      var chat = service.createChat(keyHash, 'otris', 'request-1');
      service.renameChat(keyHash, chat.id, 'Mein Titel');

      await service.sendMessage(keyHash, chat.id, message('m1', 'Erste Frage'));
      await waitForEvent(watcher, 'turn_completed');
      await service.sendMessage(keyHash, chat.id, message('m2', 'Zweite Frage', { mode: 'irgendwas' }));
      await waitForEvent(watcher, 'turn_completed', 2);

      assert.equal(chatStore.getChat(keyHash, chat.id).title, 'Mein Titel');
    });

    it('steers a message into the running turn', async function () {
      var { bridge, service, watcher } = startService({ holdTurns: true });
      var chat = service.createChat(keyHash, 'otris', 'request-1');
      await service.sendMessage(keyHash, chat.id, message('m1', 'Erste Frage'));
      await waitForEvent(watcher, 'turn_started');

      await service.sendMessage(keyHash, chat.id, message('m2', 'Noch was'));

      var steerCall = callsOf(bridge, 'steerTurn')[0];
      assert.deepEqual(steerCall.args, ['thread-1', 'turn-1', { clientMessageId: 'm2', text: 'Noch was', attachments: [], changedFiles: [] }]);
      assert.equal(eventsOfType(watcher, 'user_message')[1].entry.steered, true);
      assert.equal(callsOf(bridge, 'startTurn').length, 1);

      bridge.emit({ type: 'contextUsage', threadId: 'thread-1', usedTokens: 34, windowTokens: 100 });
      bridge.emit({ type: 'turnCompleted', threadId: 'thread-1', turnId: 'turn-1', status: 'completed', durationMs: 1200, error: null });
      var history = chatStore.readHistory(keyHash, chat.id);
      assert.deepEqual(historyKinds(history), ['user', 'user', 'turnEnd']);
      assert.equal(history[1].steered, true);
      assert.equal(history[2].contextPercent, 34);
      assert.equal(history[2].durationMs, 1200);
    });

    it('starts a new turn when the steer fails because the turn just ended', async function () {
      var { bridge, service, watcher } = startService({ holdTurns: true, steerFails: 'ended' });
      var chat = service.createChat(keyHash, 'otris', 'request-1');
      await service.sendMessage(keyHash, chat.id, message('m1', 'Erste Frage'));
      await waitForEvent(watcher, 'turn_started');
      var steerTurn = bridge.steerTurn;
      bridge.steerTurn = function (threadId, turnId, input) {
        bridge.emit({ type: 'turnCompleted', threadId, turnId, status: 'completed', durationMs: 5, error: null });
        return steerTurn(threadId, turnId, input);
      };

      await service.sendMessage(keyHash, chat.id, message('m2', 'Zu spät'));
      var secondStart = await waitForEvent(watcher, 'turn_started', 2);

      assert.equal(secondStart.turnId, 'turn-2');
      assert.equal(callsOf(bridge, 'startTurn').length, 2);
      assert.equal(callsOf(bridge, 'startTurn')[1].args[1].clientMessageId, 'm2');
      var history = chatStore.readHistory(keyHash, chat.id);
      assert.deepEqual(historyKinds(history), ['user', 'turnEnd', 'user']);
      assert.equal(history[2].steered, false);
    });

    it('rejects a message when the steer fails in a still running turn and stores nothing', async function () {
      var { service, watcher } = startService({ holdTurns: true, steerFails: 'active' });
      var chat = service.createChat(keyHash, 'otris', 'request-1');
      await service.sendMessage(keyHash, chat.id, message('m1', 'Erste Frage'));
      await waitForEvent(watcher, 'turn_started');

      await assert.rejects(service.sendMessage(keyHash, chat.id, message('m2', 'Noch was')), { status: 409, message: /noch einmal/ });
      assert.deepEqual(historyKinds(chatStore.readHistory(keyHash, chat.id)), ['user']);
      assert.equal(eventsOfType(watcher, 'user_message').length, 1);
    });

    it('asks to wait while the turn is still starting', async function () {
      var { bridge, service } = startService({ holdTurns: true });
      var chat = service.createChat(keyHash, 'otris', 'request-1');
      var threadStart = deferred();
      bridge.ensureThread = function () {
        return threadStart.promise;
      };

      await service.sendMessage(keyHash, chat.id, message('m1', 'Erste Frage'));

      await assert.rejects(service.sendMessage(keyHash, chat.id, message('m2', 'Noch was')), { status: 409, message: /Einen Moment/ });
      await assert.rejects(service.deleteChat(keyHash, chat.id), { status: 409, message: /Einen Moment/ });
      threadStart.resolve('thread-1');
    });

    it('limits the running turns to maxActiveTurns', async function () {
      var { service } = startService({ holdTurns: true }, 1);
      var firstChat = service.createChat(keyHash, 'otris', 'request-1');
      var secondChat = service.createChat(keyHash, 'otris', 'request-2');
      await service.sendMessage(keyHash, firstChat.id, message('m1', 'Erste Frage'));

      await assert.rejects(service.sendMessage(keyHash, secondChat.id, message('m2', 'Zweite Frage')), { status: 503, message: /sehr viele Anfragen/ });
      assert.deepEqual(chatStore.readHistory(keyHash, secondChat.id), []);
    });

    it('fails the turn with a generic message when the start fails', async function () {
      var { service, watcher } = startService({ failStart: true });
      var chat = service.createChat(keyHash, 'otris', 'request-1');

      await service.sendMessage(keyHash, chat.id, message('m1', 'Erste Frage'));
      var completed = await waitForEvent(watcher, 'turn_completed');

      assert.equal(completed.entry.status, 'failed');
      assert.equal(completed.entry.turnId, null);
      assert.equal(completed.entry.error.message, 'Fehler bei der Verarbeitung. Bitte versuche es erneut.');
      assert.deepEqual(historyKinds(chatStore.readHistory(keyHash, chat.id)), ['user', 'turnEnd']);
      assert.equal(service.listChats(keyHash)[0].running, false);
    });

    it('shows the user message of a bridge error when the thread cannot start', async function () {
      var { bridge, service, watcher } = startService();
      var chat = service.createChat(keyHash, 'otris', 'request-1');
      bridge.ensureThread = async function () {
        var startError = new Error('required MCP servers failed to initialize');
        startError.userMessage = 'Doku nicht erreichbar';
        throw startError;
      };

      await service.sendMessage(keyHash, chat.id, message('m1', 'Erste Frage'));
      var completed = await waitForEvent(watcher, 'turn_completed');

      assert.equal(completed.entry.error.message, 'Doku nicht erreichbar');
      assert.equal(chatStore.getChat(keyHash, chat.id).threadId, null);
    });

    it('adds a notice when the thread had to be started anew', async function () {
      var { bridge, service, watcher } = startService();
      var chat = service.createChat(keyHash, 'otris', 'request-1');
      chatStore.updateChat(keyHash, chat.id, { threadId: 'thread-old' });
      bridge.ensureThread = async function () {
        return 'thread-new';
      };

      await service.sendMessage(keyHash, chat.id, message('m1', 'Erste Frage'));
      await waitForEvent(watcher, 'turn_completed');

      var history = chatStore.readHistory(keyHash, chat.id);
      assert.deepEqual(historyKinds(history), ['user', 'notice', 'agentText', 'turnEnd']);
      assert.equal(history[1].text, 'Der bisherige Gesprächskontext ist verloren gegangen.');
      assert.equal(eventsOfType(watcher, 'item_completed')[0].entry.kind, 'notice');
      assert.equal(chatStore.getChat(keyHash, chat.id).threadId, 'thread-new');
    });

    it('validates attachments, the ai status and the vault before storing anything', async function () {
      var { bridge, service } = startService({ holdTurns: true });
      var chat = service.createChat(keyHash, 'otris', 'request-1');
      var workspaceDir = chatStore.workspaceDir(keyHash, chat.id);
      writeWorkspaceFile(workspaceDir, 'bild.png', Buffer.from('png'));
      var tooMany = [];
      for (var attachmentIndex = 0; attachmentIndex < 11; attachmentIndex++) {
        tooMany.push('bild.png');
      }

      await assert.rejects(service.sendMessage(keyHash, chat.id, message('m1', 'Frage', { attachments: ['fehlt.js'] })), { status: 400, message: 'Anhang nicht gefunden: fehlt.js' });
      await assert.rejects(service.sendMessage(keyHash, chat.id, message('m1', 'Frage', { attachments: ['../meta.json'] })), { status: 400 });
      await assert.rejects(service.sendMessage(keyHash, chat.id, message('m1', 'Frage', { attachments: tooMany })), { status: 400, message: /10 Anhänge/ });
      await assert.rejects(service.sendMessage(keyHash, chat.id, message('m1', 'Frage', { attachments: 'bild.png' })), { status: 400, message: 'Ungültige Nachricht.' });
      await assert.rejects(service.sendMessage(keyHash, chat.id, message('', 'Frage')), { status: 400, message: 'Ungültige Nachricht.' });
      await assert.rejects(service.sendMessage(hashBrowserKey(OTHER_KEY), chat.id, message('m1', 'Frage')), { status: 404 });

      var goneChat = chatStore.createChat(keyHash, 'gone');
      await assert.rejects(service.sendMessage(keyHash, goneChat.id, message('m1', 'Frage')), { status: 400, message: /Vault/ });
      assert.deepEqual(chatStore.readHistory(keyHash, chat.id), []);
      assert.equal(callsOf(bridge, 'ensureThread').length, 0);

      await service.sendMessage(keyHash, chat.id, message('m1', 'Frage', { attachments: ['bild.png'] }));
      var userEntry = chatStore.readHistory(keyHash, chat.id)[0];
      assert.deepEqual(userEntry.attachments, [{ path: 'bild.png', isImage: true }]);
      await waitForCall(bridge, 'startTurn');
      var startInput = callsOf(bridge, 'startTurn')[0].args[1];
      assert.equal(startInput.attachments[0].path, 'bild.png');
      assert.equal(startInput.attachments[0].isImage, true);
      assert.equal(startInput.attachments[0].absPath, join(workspaceDir, 'bild.png'));
    });

    it('rejects messages while the ai is not ready', async function () {
      var { service } = startService({ status: { state: 'restarting', message: 'Die KI startet neu.' } });
      var chat = service.createChat(keyHash, 'otris', 'request-1');

      await assert.rejects(service.sendMessage(keyHash, chat.id, message('m1', 'Frage')), { status: 503, message: 'Die KI startet neu.' });
      assert.deepEqual(chatStore.readHistory(keyHash, chat.id), []);
    });
  });

  describe('cancel', function () {
    it('interrupts a turn with a known turn id', async function () {
      var { bridge, service, watcher } = startService({ holdTurns: true });
      var chat = service.createChat(keyHash, 'otris', 'request-1');
      await service.sendMessage(keyHash, chat.id, message('m1', 'Frage'));
      await waitForEvent(watcher, 'turn_started');

      await service.cancel(keyHash, chat.id);
      var completed = await waitForEvent(watcher, 'turn_completed');

      assert.deepEqual(callsOf(bridge, 'interruptTurn')[0].args, ['thread-1', 'turn-1']);
      assert.equal(completed.entry.status, 'interrupted');
    });

    it('remembers a cancel before the turn id is known', async function () {
      var { bridge, service, watcher } = startService({ holdTurns: true });
      var chat = service.createChat(keyHash, 'otris', 'request-1');
      var threadStart = deferred();
      bridge.ensureThread = function () {
        return threadStart.promise;
      };
      await service.sendMessage(keyHash, chat.id, message('m1', 'Frage'));

      await service.cancel(keyHash, chat.id);
      assert.equal(callsOf(bridge, 'interruptTurn').length, 0);
      threadStart.resolve('thread-1');
      var completed = await waitForEvent(watcher, 'turn_completed');

      assert.deepEqual(callsOf(bridge, 'interruptTurn')[0].args, ['thread-1', 'turn-1']);
      assert.equal(completed.entry.status, 'interrupted');
    });

    it('closes open items from the collected deltas when the turn is interrupted', async function () {
      var { bridge, service, watcher } = startService({ holdTurns: true });
      var chat = service.createChat(keyHash, 'otris', 'request-1');
      await service.sendMessage(keyHash, chat.id, message('m1', 'Frage'));
      await waitForEvent(watcher, 'turn_started');
      emitOpenItems(bridge);

      await service.cancel(keyHash, chat.id);
      await waitForEvent(watcher, 'turn_completed');

      var history = chatStore.readHistory(keyHash, chat.id);
      assert.deepEqual(historyKinds(history), ['user', 'reasoning', 'agentText', 'tool', 'turnEnd']);
      assert.equal(history[1].text, 'Erst\n\nDann');
      assert.equal(history[2].text, 'Teilantwort');
      assert.equal(history[2].phase, 'final_answer');
      assert.equal(history[3].status, 'failed');
      assert.equal(history[3].result, null);
      assert.equal(history[4].status, 'interrupted');
      assert.equal(eventsOfType(watcher, 'item_completed').length, 3);
    });

    it('rejects a cancel for a chat of another key', async function () {
      var { service } = startService();
      var chat = service.createChat(keyHash, 'otris', 'request-1');

      await assert.rejects(service.cancel(hashBrowserKey(OTHER_KEY), chat.id), { status: 404 });
    });
  });

  describe('items', function () {
    it('clips tool arguments and results to 2000 characters', async function () {
      var { bridge, service, watcher } = startService({ holdTurns: true });
      var chat = service.createChat(keyHash, 'otris', 'request-1');
      await service.sendMessage(keyHash, chat.id, message('m1', 'Frage'));
      await waitForEvent(watcher, 'turn_started');

      var toolItem = { id: 't1', kind: 'tool', server: 'docsvault_chat', tool: 'workspace_write', arguments: { path: 'a.js', content: 'x'.repeat(3000), limit: 5 } };
      bridge.emit({ type: 'itemStarted', threadId: 'thread-1', turnId: 'turn-1', item: toolItem });
      bridge.emit({ type: 'toolProgress', threadId: 'thread-1', itemId: 't1', message: 'läuft' });
      bridge.emit({ type: 'itemCompleted', threadId: 'thread-1', turnId: 'turn-1', item: { ...toolItem, status: 'completed', result: 'y'.repeat(3000), error: null, durationMs: 12 } });

      var started = eventsOfType(watcher, 'item_started')[0].item;
      assert.equal(started.arguments.content.length, 2000);
      assert.equal(started.arguments.limit, 5);
      assert.equal(eventsOfType(watcher, 'tool_progress')[0].message, 'läuft');

      var entry = eventsOfType(watcher, 'item_completed')[0].entry;
      assert.equal(entry.kind, 'tool');
      assert.equal(entry.turnId, 'turn-1');
      assert.equal(entry.status, 'completed');
      assert.equal(entry.durationMs, 12);
      assert.equal(entry.arguments.content.length, 2000);
      assert.equal(entry.arguments.path, 'a.js');
      assert.equal(entry.result.length, 2000);
      assert.deepEqual(chatStore.readHistory(keyHash, chat.id)[1], entry);
      assert.equal(toolItem.arguments.content.length, 3000);
    });
  });

  describe('openChat', function () {
    it('returns the history and a live snapshot with collected deltas and reasoning parts', async function () {
      var { bridge, service, watcher } = startService({ holdTurns: true });
      var chat = service.createChat(keyHash, 'otris', 'request-1');
      await service.sendMessage(keyHash, chat.id, message('m1', 'Frage', { mode: 'thorough' }));
      await waitForEvent(watcher, 'turn_started');
      emitOpenItems(bridge);

      var opened = service.openChat(keyHash, chat.id);

      assert.equal(opened.chat.id, chat.id);
      assert.equal(opened.chat.running, true);
      assert.equal('mcpToken' in opened.chat, false);
      assert.equal('threadId' in opened.chat, false);
      assert.deepEqual(historyKinds(opened.history), ['user']);
      assert.equal(opened.live.turnId, 'turn-1');
      assert.equal(opened.live.mode, 'thorough');
      assert.equal(opened.live.items.length, 3);
      assert.equal(opened.live.items[0].kind, 'reasoning');
      assert.equal(opened.live.items[0].text, 'Erst\n\nDann');
      assert.equal(opened.live.items[1].text, 'Teilantwort');
      assert.equal(opened.live.items[1].phase, 'final_answer');
      assert.equal(opened.live.items[2].tool, 'otris_search');
      assert.deepEqual(opened.live.items[2].arguments, { query: 'DocFile' });
    });

    it('appends an interrupted turn end when the history stops without one', async function () {
      var chat = chatStore.createChat(keyHash, 'otris');
      chatStore.appendHistory(keyHash, chat.id, { kind: 'user', id: 'm1', text: 'Frage', attachments: [], steered: false, at: chat.createdAt });
      chatStore.appendHistory(keyHash, chat.id, { kind: 'agentText', id: 'a1', turnId: 'turn-9', phase: 'final_answer', text: 'Teil', at: chat.createdAt });
      var { service, watcher } = startService();

      var opened = service.openChat(keyHash, chat.id);
      var lastEntry = opened.history[opened.history.length - 1];

      assert.equal(lastEntry.kind, 'turnEnd');
      assert.equal(lastEntry.turnId, 'turn-9');
      assert.equal(lastEntry.status, 'interrupted');
      assert.equal(lastEntry.error.message, 'Die Antwort wurde durch einen Neustart des Servers unterbrochen.');
      assert.equal(opened.live, null);
      assert.deepEqual(historyKinds(chatStore.readHistory(keyHash, chat.id)), ['user', 'agentText', 'turnEnd']);
      assert.equal(eventsOfType(watcher, 'chat_updated').length, 1);

      service.openChat(keyHash, chat.id);
      assert.deepEqual(historyKinds(chatStore.readHistory(keyHash, chat.id)), ['user', 'agentText', 'turnEnd']);
    });

    it('updates lastActiveAt and rejects chats of another key', async function () {
      var chat = chatStore.createChat(keyHash, 'otris');
      chatStore.updateChat(keyHash, chat.id, { lastActiveAt: new Date(Date.now() - DAY_MS).toISOString() });
      var { service } = startService();

      var opened = service.openChat(keyHash, chat.id);

      assert.ok(Date.now() - Date.parse(opened.chat.lastActiveAt) < MINUTE_MS);
      assert.throws(function () {
        service.openChat(hashBrowserKey(OTHER_KEY), chat.id);
      }, { status: 404 });
    });
  });

  describe('chat list', function () {
    it('creates, renames and deletes chats with events for the key', async function () {
      var { bridge, service, watcher } = startService();

      var chat = service.createChat(keyHash, 'otris', 'request-1');
      assert.throws(function () {
        service.createChat(keyHash, 'gone', 'request-2');
      }, { status: 400 });
      assert.throws(function () {
        service.renameChat(keyHash, chat.id, '   ');
      }, { status: 400 });
      assert.throws(function () {
        service.renameChat(keyHash, chat.id, 'x'.repeat(81));
      }, { status: 400 });
      service.renameChat(keyHash, chat.id, '  Neuer Name  ');
      await service.deleteChat(keyHash, chat.id);

      var created = eventsOfType(watcher, 'chat_created')[0];
      assert.equal(created.requestId, 'request-1');
      assert.deepEqual(Object.keys(created.chat).sort(), ['createdAt', 'id', 'lastActiveAt', 'running', 'title', 'vault']);
      assert.equal(eventsOfType(watcher, 'chat_updated')[0].chat.title, 'Neuer Name');
      assert.equal(eventsOfType(watcher, 'chat_deleted')[0].chatId, chat.id);
      assert.equal(chatStore.getChat(keyHash, chat.id), null);
      assert.equal(callsOf(bridge, 'deleteThread').length, 0);
    });

    it('interrupts a running chat before deleting it and deletes its thread', async function () {
      var { bridge, service, watcher } = startService({ holdTurns: true });
      var chat = service.createChat(keyHash, 'otris', 'request-1');
      await service.sendMessage(keyHash, chat.id, message('m1', 'Frage'));
      await waitForEvent(watcher, 'turn_started');
      var chatExistedAtInterrupt = false;
      var interruptTurn = bridge.interruptTurn;
      bridge.interruptTurn = function (threadId, turnId) {
        chatExistedAtInterrupt = chatStore.getChat(keyHash, chat.id) !== null;
        return interruptTurn(threadId, turnId);
      };

      await service.deleteChat(keyHash, chat.id);

      assert.equal(chatExistedAtInterrupt, true);
      assert.deepEqual(callsOf(bridge, 'interruptTurn')[0].args, ['thread-1', 'turn-1']);
      assert.deepEqual(callsOf(bridge, 'deleteThread')[0].args, ['thread-1']);
      assert.equal(chatStore.getChat(keyHash, chat.id), null);
      assert.equal(service.listChats(keyHash).length, 0);
    });

    it('lists only the chats of the key with their running state', async function () {
      var { service } = startService({ holdTurns: true });
      var chat = service.createChat(keyHash, 'otris', 'request-1');
      service.createChat(hashBrowserKey(OTHER_KEY), 'otris', 'request-2');
      await service.sendMessage(keyHash, chat.id, message('m1', 'Frage'));

      var chats = service.listChats(keyHash);
      assert.equal(chats.length, 1);
      assert.equal(chats[0].id, chat.id);
      assert.equal(chats[0].running, true);
    });
  });

  describe('file changes', function () {
    it('passes user changes to the next turn once and announces them', async function () {
      var { bridge, service, watcher } = startService();
      var chat = service.createChat(keyHash, 'otris', 'request-1');

      service.notifyFileChange(keyHash, chat.id, { path: 'a.js', kind: 'updated', size: 4, diff: null }, 'user');
      service.notifyFileChange(keyHash, chat.id, { path: 'a.js', kind: 'updated', size: 5, diff: null }, 'user');
      service.notifyFileChange(keyHash, chat.id, { path: 'b.js', kind: 'deleted', size: 0, diff: null }, 'user');
      await service.sendMessage(keyHash, chat.id, message('m1', 'Frage'));
      await waitForEvent(watcher, 'turn_completed');
      await service.sendMessage(keyHash, chat.id, message('m2', 'Noch eine'));
      await waitForEvent(watcher, 'turn_completed', 2);

      var startCalls = callsOf(bridge, 'startTurn');
      assert.deepEqual(startCalls[0].args[1].changedFiles, ['a.js', 'b.js']);
      assert.deepEqual(startCalls[1].args[1].changedFiles, []);
      var fileEvent = eventsOfType(watcher, 'file_changed')[2];
      assert.deepEqual(fileEvent, { type: 'file_changed', chatId: chat.id, source: 'user', path: 'b.js', change: 'deleted', size: 0, diff: null });
      assert.deepEqual(historyKinds(chatStore.readHistory(keyHash, chat.id)), ['user', 'agentText', 'turnEnd', 'user', 'agentText', 'turnEnd']);
    });

    it('passes user changes into a steer', async function () {
      var { bridge, service, watcher } = startService({ holdTurns: true });
      var chat = service.createChat(keyHash, 'otris', 'request-1');
      await service.sendMessage(keyHash, chat.id, message('m1', 'Frage'));
      await waitForEvent(watcher, 'turn_started');

      service.notifyFileChange(keyHash, chat.id, { path: 'a.js', kind: 'created', size: 4, diff: null }, 'user');
      await service.sendMessage(keyHash, chat.id, message('m2', 'Schau mal'));
      bridge.emit({ type: 'turnCompleted', threadId: 'thread-1', turnId: 'turn-1', status: 'completed', durationMs: 1, error: null });
      await service.sendMessage(keyHash, chat.id, message('m3', 'Und jetzt'));

      assert.deepEqual(callsOf(bridge, 'steerTurn')[0].args[2].changedFiles, ['a.js']);
      await waitForCall(bridge, 'startTurn', 2);
      assert.deepEqual(callsOf(bridge, 'startTurn')[1].args[1].changedFiles, []);
    });

    it('stores agent changes during a turn in the history', async function () {
      var { service, watcher } = startService({ holdTurns: true });
      var chat = service.createChat(keyHash, 'otris', 'request-1');
      await service.sendMessage(keyHash, chat.id, message('m1', 'Frage'));
      await waitForEvent(watcher, 'turn_started');
      var diff = { lines: [], additions: 3, deletions: 1, truncated: false };

      service.notifyFileChange(keyHash, chat.id, { path: 'a.js', kind: 'updated', size: 40, diff }, 'agent');

      var entry = chatStore.readHistory(keyHash, chat.id)[1];
      assert.equal(entry.kind, 'fileChange');
      assert.equal(entry.turnId, 'turn-1');
      assert.equal(entry.path, 'a.js');
      assert.equal(entry.change, 'updated');
      assert.equal(entry.size, 40);
      assert.deepEqual(entry.diff, diff);
      var fileEvent = eventsOfType(watcher, 'file_changed')[0];
      assert.equal(fileEvent.source, 'agent');
      assert.equal(fileEvent.change, 'updated');
    });
  });

  describe('bridge status', function () {
    it('forwards ai status and burn rate to every key', function () {
      var { bridge, service } = startService();
      var received = [];
      service.subscribe(function (eventKeyHash, event) {
        received.push({ keyHash: eventKeyHash, event });
      });

      bridge.emit({ type: 'status', state: 'restarting', message: 'Neustart' });
      bridge.emit({ type: 'burnRate', remaining: 42, title: 'Noch 42 %' });
      bridge.emit({ type: 'turnStarted', threadId: 'unknown', turnId: 'turn-x' });

      assert.deepEqual(received, [
        { keyHash: null, event: { type: 'ai_status', state: 'restarting', message: 'Neustart' } },
        { keyHash: null, event: { type: 'burn_rate', remaining: 42, title: 'Noch 42 %' } },
      ]);
    });

    it('stops delivering events after unsubscribe', function () {
      var { bridge, service } = startService();
      var received = [];
      var unsubscribe = service.subscribe(function (eventKeyHash, event) {
        received.push(event);
      });

      unsubscribe();
      bridge.emit({ type: 'status', state: 'ready', message: '' });

      assert.deepEqual(received, []);
    });
  });

  describe('housekeeping', function () {
    it('removes chats inactive for more than 30 days on start and deletes their threads', function () {
      var oldChat = chatStore.createChat(keyHash, 'otris');
      chatStore.updateChat(keyHash, oldChat.id, { threadId: 'thread-old', lastActiveAt: new Date(Date.now() - 31 * DAY_MS).toISOString() });
      var freshChat = chatStore.createChat(keyHash, 'otris');

      var { bridge } = startService();

      assert.equal(chatStore.getChat(keyHash, oldChat.id), null);
      assert.notEqual(chatStore.getChat(keyHash, freshChat.id), null);
      assert.deepEqual(callsOf(bridge, 'deleteThread')[0].args, ['thread-old']);
    });

    it('repeats the cleanup every 6 hours', function () {
      mock.timers.enable({ apis: ['setInterval', 'Date'], now: Date.now() });
      var { bridge } = startService();
      var chat = chatStore.createChat(keyHash, 'otris');
      chatStore.updateChat(keyHash, chat.id, { threadId: 'thread-old' });

      mock.timers.tick(31 * DAY_MS);

      assert.equal(chatStore.getChat(keyHash, chat.id), null);
      assert.deepEqual(callsOf(bridge, 'deleteThread')[0].args, ['thread-old']);
    });

    it('unloads threads after 30 idle minutes but not while a turn runs', async function () {
      mock.timers.enable({ apis: ['setInterval', 'Date'], now: Date.now() });
      var { bridge, service, watcher } = startService({ holdTurns: true });
      var idleChat = service.createChat(keyHash, 'otris', 'request-1');
      var busyChat = service.createChat(keyHash, 'otris', 'request-2');
      await service.sendMessage(keyHash, idleChat.id, message('m1', 'Frage'));
      await waitForEvent(watcher, 'turn_started');
      bridge.emit({ type: 'turnCompleted', threadId: 'thread-1', turnId: 'turn-1', status: 'completed', durationMs: 1, error: null });
      await service.sendMessage(keyHash, busyChat.id, message('m2', 'Frage'));
      await waitForEvent(watcher, 'turn_started', 2);

      mock.timers.tick(25 * MINUTE_MS);
      assert.equal(callsOf(bridge, 'unloadThread').length, 0);

      mock.timers.tick(10 * MINUTE_MS);
      var unloadCalls = callsOf(bridge, 'unloadThread');
      assert.equal(unloadCalls.length, 1);
      assert.deepEqual(unloadCalls[0].args, ['thread-1']);

      mock.timers.tick(10 * MINUTE_MS);
      assert.equal(callsOf(bridge, 'unloadThread').length, 1);
    });

    it('updates lastActiveAt when sending and at the end of a turn', async function () {
      var { bridge, service, watcher } = startService({ holdTurns: true });
      var chat = service.createChat(keyHash, 'otris', 'request-1');
      chatStore.updateChat(keyHash, chat.id, { lastActiveAt: new Date(Date.now() - DAY_MS).toISOString() });

      await service.sendMessage(keyHash, chat.id, message('m1', 'Frage'));
      await waitForEvent(watcher, 'turn_started');
      var sentAt = chatStore.getChat(keyHash, chat.id).lastActiveAt;
      chatStore.updateChat(keyHash, chat.id, { lastActiveAt: new Date(Date.now() - DAY_MS).toISOString() });
      bridge.emit({ type: 'turnCompleted', threadId: 'thread-1', turnId: 'turn-1', status: 'completed', durationMs: 1, error: null });

      assert.ok(Date.now() - Date.parse(sentAt) < MINUTE_MS);
      assert.ok(Date.now() - Date.parse(chatStore.getChat(keyHash, chat.id).lastActiveAt) < MINUTE_MS);
    });
  });
});

function watchEvents(service) {
  var watcher = { events: [], checks: [] };
  service.subscribe(function (keyHash, event) {
    watcher.events.push(event);
    var pendingChecks = watcher.checks;
    watcher.checks = [];
    for (var checkIndex = 0; checkIndex < pendingChecks.length; checkIndex++) {
      if (!pendingChecks[checkIndex]()) {
        watcher.checks.push(pendingChecks[checkIndex]);
      }
    }
  });
  return watcher;
}

function waitForEvent(watcher, type, count = 1) {
  return new Promise(function (resolve, reject) {
    var timer = setTimeout(function () {
      reject(new Error(`timeout waiting for ${count} ${type}, saw: ${eventTypes(watcher)}`));
    }, WAIT_TIMEOUT_MS);

    function check() {
      var matches = eventsOfType(watcher, type);
      if (matches.length < count) {
        return false;
      }

      clearTimeout(timer);
      resolve(matches[count - 1]);
      return true;
    }

    if (!check()) {
      watcher.checks.push(check);
    }
  });
}

function eventsOfType(watcher, type) {
  var matches = [];
  for (var eventIndex = 0; eventIndex < watcher.events.length; eventIndex++) {
    if (watcher.events[eventIndex].type === type) {
      matches.push(watcher.events[eventIndex]);
    }
  }
  return matches;
}

function eventTypes(watcher) {
  var types = [];
  for (var eventIndex = 0; eventIndex < watcher.events.length; eventIndex++) {
    types.push(watcher.events[eventIndex].type);
  }
  return types;
}

function historyKinds(history) {
  var kinds = [];
  for (var entryIndex = 0; entryIndex < history.length; entryIndex++) {
    kinds.push(history[entryIndex].kind);
  }
  return kinds;
}

function callsOf(bridge, method) {
  var calls = [];
  for (var callIndex = 0; callIndex < bridge.calls.length; callIndex++) {
    if (bridge.calls[callIndex].method === method) {
      calls.push(bridge.calls[callIndex]);
    }
  }
  return calls;
}

async function waitForCall(bridge, method, count = 1) {
  for (var attempt = 0; attempt < 100; attempt++) {
    if (callsOf(bridge, method).length >= count) {
      return;
    }
    await new Promise(function (resolve) {
      setImmediate(resolve);
    });
  }
  throw new Error(`${method} was not called ${count} times`);
}

function deferred() {
  var handle = {};
  handle.promise = new Promise(function (resolve, reject) {
    handle.resolve = resolve;
    handle.reject = reject;
  });
  return handle;
}

function emitOpenItems(bridge) {
  var base = { threadId: 'thread-1', turnId: 'turn-1' };
  bridge.emit({ ...base, type: 'itemStarted', item: { id: 'r1', kind: 'reasoning' } });
  bridge.emit({ ...base, type: 'itemDelta', itemId: 'r1', kind: 'reasoning', delta: 'Erst', part: 0 });
  bridge.emit({ ...base, type: 'itemDelta', itemId: 'r1', kind: 'reasoning', delta: 'Dann', part: 1 });
  bridge.emit({ ...base, type: 'itemStarted', item: { id: 'a1', kind: 'agentText', phase: 'final_answer' } });
  bridge.emit({ ...base, type: 'itemDelta', itemId: 'a1', kind: 'agentText', delta: 'Teil', part: 0 });
  bridge.emit({ ...base, type: 'itemDelta', itemId: 'a1', kind: 'agentText', delta: 'antwort', part: 0 });
  bridge.emit({ ...base, type: 'itemStarted', item: { id: 't1', kind: 'tool', server: 'docsvault_chat', tool: 'otris_search', arguments: { query: 'DocFile' } } });
}
