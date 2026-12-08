import { randomUUID } from 'node:crypto';
import { GENERIC_ERROR_MESSAGE, httpError } from '../http/httpError.js';
import { fileType, resolveWorkspacePath } from '../workspace/workspace.js';
import { DEFAULT_TITLE } from './chatStore.js';
import { RESTART_TURN_MESSAGE } from './codexBridge.js';

var MAX_TITLE_LENGTH = 80;
var AUTO_TITLE_LENGTH = 60;
var MAX_ATTACHMENTS = 10;
var MAX_CLIENT_MESSAGE_ID_LENGTH = 100;
var MAX_TOOL_TEXT_LENGTH = 2000;
var MAX_OPENED_HISTORY_ENTRIES = 500;
var MAX_CHANGED_FILES = 50;
var INACTIVE_CHAT_MS = 30 * 24 * 60 * 60 * 1000;
var CLEANUP_INTERVAL_MS = 6 * 60 * 60 * 1000;
var IDLE_THREAD_MS = 30 * 60 * 1000;
var IDLE_CHECK_INTERVAL_MS = 5 * 60 * 1000;
var CHAT_MISSING_MESSAGE = 'Diesen Chat gibt es nicht mehr.';
var TURN_STARTING_MESSAGE = 'Einen Moment, die Antwort startet gerade.';
var SERVER_RESTART_MESSAGE = 'Die Antwort wurde durch einen Neustart des Servers unterbrochen.';
var TITLE_LENGTH_MESSAGE = `Der Titel muss 1 bis ${MAX_TITLE_LENGTH} Zeichen lang sein.`;
var INVALID_INPUT_MESSAGE = 'Ungültige Nachricht.';
var EMPTY_TEXT_MESSAGE = 'Nachricht darf nicht leer sein';
var TEXT_NOT_STRING_MESSAGE = 'Nachricht muss ein String sein';
var TOO_MANY_ATTACHMENTS_MESSAGE = `Höchstens ${MAX_ATTACHMENTS} Anhänge pro Nachricht.`;
var BUSY_MESSAGE = 'Gerade sind sehr viele Anfragen unterwegs. Versuch es gleich noch einmal.';
var CONTEXT_LOST_MESSAGE = 'Der bisherige Gesprächskontext ist verloren gegangen.';

export class ChatService {
  #bridge;
  #chatStore;
  #maxActiveTurns;
  #maxMessageLength;
  #listeners = new Set();
  #turns = new Map();
  #deletingChats = new Set();
  #threadsToDelete = new Set();
  #threadLastUsed = new Map();
  #changedFiles = new Map();
  #cleanupTimer = null;
  #idleTimer = null;

  constructor({ bridge, chatStore, maxActiveTurns, maxMessageLength }) {
    this.#bridge = bridge;
    this.#chatStore = chatStore;
    this.#maxActiveTurns = maxActiveTurns;
    this.#maxMessageLength = maxMessageLength;
  }

  start() {
    var chatService = this;
    this.#bridge.onEvent(function (event) {
      chatService.#handleBridgeEvent(event);
    });

    this.#removeInactiveChats();
    this.#cleanupTimer = setInterval(function () {
      chatService.#removeInactiveChats();
    }, CLEANUP_INTERVAL_MS);
    this.#cleanupTimer.unref();
    this.#idleTimer = setInterval(function () {
      chatService.#unloadIdleThreads();
    }, IDLE_CHECK_INTERVAL_MS);
    this.#idleTimer.unref();
  }

  shutdown() {
    clearInterval(this.#cleanupTimer);
    clearInterval(this.#idleTimer);
  }

  subscribe(listener) {
    var listeners = this.#listeners;
    listeners.add(listener);
    return function () {
      listeners.delete(listener);
    };
  }

  listChats(keyHash) {
    var metas = this.#chatStore.listChats(keyHash);
    var chats = [];
    for (var metaIndex = 0; metaIndex < metas.length; metaIndex++) {
      chats.push(this.#summarize(metas[metaIndex]));
    }
    return chats;
  }

  createChat(keyHash, requestId) {
    var meta = this.#chatStore.createChat(keyHash);
    var chat = this.#summarize(meta);
    this.#emit(keyHash, { type: 'chat_created', requestId, chat });
    return chat;
  }

  openChat(keyHash, chatId) {
    if (!this.#findChat(keyHash, chatId)) {
      throw httpError(404, CHAT_MISSING_MESSAGE);
    }

    var history = this.#chatStore.readHistory(keyHash, chatId);
    var turn = this.#turns.get(chatId);
    var turnOpen = false;
    var lastTurnId = null;
    for (var entryIndex = 0; entryIndex < history.length; entryIndex++) {
      var entry = history[entryIndex];
      if (entry.kind === 'user' && !entry.steered) {
        turnOpen = true;
        lastTurnId = null;
      }
      if (entry.kind === 'turnEnd') {
        turnOpen = false;
      }
      if (entry.turnId) {
        lastTurnId = entry.turnId;
      }
    }
    if (turnOpen && !turn) {
      var repairEntry = {
        kind: 'turnEnd',
        turnId: lastTurnId,
        status: 'interrupted',
        durationMs: null,
        contextPercent: null,
        error: { message: SERVER_RESTART_MESSAGE },
        at: new Date().toISOString(),
      };
      this.#chatStore.appendHistory(keyHash, chatId, repairEntry);
      history.push(repairEntry);
    }

    var meta = this.#chatStore.updateChat(keyHash, chatId, { lastActiveAt: new Date().toISOString() });
    var chat = this.#summarize(meta);
    this.#emit(keyHash, { type: 'chat_updated', chat });

    var live = null;
    if (turn) {
      live = { turnId: turn.turnId, mode: turn.mode, startedAt: turn.startedAt, contextPercent: turn.contextPercent, items: turn.items };
    }
    return { chat, history: history.slice(-MAX_OPENED_HISTORY_ENTRIES), live };
  }

  renameChat(keyHash, chatId, title) {
    var cleanTitle = '';
    if (typeof title === 'string') {
      cleanTitle = title.trim();
    }
    if (cleanTitle.length < 1 || cleanTitle.length > MAX_TITLE_LENGTH) {
      throw httpError(400, TITLE_LENGTH_MESSAGE);
    }

    var meta = this.#chatStore.updateChat(keyHash, chatId, { title: cleanTitle });
    if (!meta) {
      throw httpError(404, CHAT_MISSING_MESSAGE);
    }

    this.#emit(keyHash, { type: 'chat_updated', chat: this.#summarize(meta) });
  }

  async deleteChat(keyHash, chatId) {
    if (!this.#findChat(keyHash, chatId)) {
      throw httpError(404, CHAT_MISSING_MESSAGE);
    }

    var turn = this.#turns.get(chatId);
    if (turn && !turn.turnId) {
      throw httpError(409, TURN_STARTING_MESSAGE);
    }

    if (turn) {
      this.#deletingChats.add(chatId);
      await this.#bridge.interruptTurn(turn.threadId, turn.turnId).catch(function () {});
      this.#deletingChats.delete(chatId);
    }

    if (this.#turns.get(chatId) === turn) {
      this.#turns.delete(chatId);
    }
    this.#changedFiles.delete(chatId);
    var meta = this.#chatStore.deleteChat(keyHash, chatId);
    if (!meta) {
      return;
    }

    this.#emit(keyHash, { type: 'chat_deleted', chatId });
    if (!meta.threadId) {
      return;
    }

    await this.#deleteThread(meta.threadId);
  }

  async sendMessage(keyHash, chatId, { clientMessageId, text, mode, attachments }) {
    var chat = this.#findChat(keyHash, chatId);
    if (!chat) {
      throw httpError(404, CHAT_MISSING_MESSAGE);
    }
    if (typeof clientMessageId !== 'string' || clientMessageId.length < 1 || clientMessageId.length > MAX_CLIENT_MESSAGE_ID_LENGTH || !Array.isArray(attachments)) {
      throw httpError(400, INVALID_INPUT_MESSAGE);
    }
    if (text == null) {
      throw httpError(400, EMPTY_TEXT_MESSAGE);
    }
    if (typeof text !== 'string') {
      throw httpError(400, TEXT_NOT_STRING_MESSAGE);
    }
    if (text.trim().length === 0) {
      throw httpError(400, EMPTY_TEXT_MESSAGE);
    }
    if (text.length > this.#maxMessageLength) {
      throw httpError(400, `Nachricht zu lang (max ${this.#maxMessageLength} Zeichen)`);
    }
    if (attachments.length > MAX_ATTACHMENTS) {
      throw httpError(400, TOO_MANY_ATTACHMENTS_MESSAGE);
    }

    var workspaceDir = this.#chatStore.workspaceDir(keyHash, chatId);
    var turnAttachments = [];
    var entryAttachments = [];
    for (var attachmentIndex = 0; attachmentIndex < attachments.length; attachmentIndex++) {
      var attachment = resolveWorkspacePath(workspaceDir, attachments[attachmentIndex]);
      if (!attachment.stats || !attachment.stats.isFile()) {
        throw httpError(400, `Anhang nicht gefunden: ${attachment.workspacePath}`);
      }

      var isImage = fileType(attachment.workspacePath) === 'image';
      turnAttachments.push({ path: attachment.workspacePath, absPath: attachment.absolutePath, isImage });
      entryAttachments.push({ path: attachment.workspacePath, isImage });
    }

    var status = this.#bridge.status;
    if (status.state === 'starting' || status.state === 'restarting') {
      throw httpError(503, status.message);
    }

    var turnMode = 'thorough';
    if (mode === 'fast') {
      turnMode = 'fast';
    }

    var runningTurn = this.#turns.get(chatId);
    if (runningTurn) {
      if (!runningTurn.turnId) {
        throw httpError(409, TURN_STARTING_MESSAGE);
      }

      try {
        await this.#bridge.steerTurn(runningTurn.threadId, runningTurn.turnId, {
          clientMessageId,
          text,
          attachments: turnAttachments,
          changedFiles: this.#changedFiles.get(chatId) || [],
        });
      } catch (err) {
        if (err.stillActive) {
          throw err;
        }
        var steerError = err;
      }

      chat = this.#findChat(keyHash, chatId);
      if (!chat) {
        throw httpError(404, CHAT_MISSING_MESSAGE);
      }
      if (!steerError) {
        this.#changedFiles.delete(chatId);
        var steeredEntry = { kind: 'user', id: clientMessageId, text, attachments: entryAttachments, steered: true, at: new Date().toISOString() };
        this.#chatStore.appendHistory(keyHash, chatId, steeredEntry);
        this.#emit(keyHash, { type: 'user_message', chatId, entry: steeredEntry });
        var steeredMeta = this.#chatStore.updateChat(keyHash, chatId, { lastActiveAt: steeredEntry.at });
        this.#emit(keyHash, { type: 'chat_updated', chat: this.#summarize(steeredMeta) });
        return;
      }
      if (this.#turns.has(chatId)) {
        throw steerError;
      }
    }

    if (this.#turns.size >= this.#maxActiveTurns) {
      throw httpError(503, BUSY_MESSAGE);
    }

    var now = new Date().toISOString();
    var entry = { kind: 'user', id: clientMessageId, text, attachments: entryAttachments, steered: false, at: now };
    this.#chatStore.appendHistory(keyHash, chatId, entry);
    this.#emit(keyHash, { type: 'user_message', chatId, entry });

    var fields = { lastActiveAt: now };
    if (chat.title === DEFAULT_TITLE) {
      fields.title = text.trim().split('\n')[0].trim().slice(0, AUTO_TITLE_LENGTH);
    }
    var meta = this.#chatStore.updateChat(keyHash, chatId, fields);
    var turn = {
      keyHash,
      chatId,
      threadId: null,
      turnId: null,
      mode: turnMode,
      startedAt: now,
      items: [],
      contextPercent: null,
      cancelRequested: false,
    };
    this.#turns.set(chatId, turn);
    this.#emit(keyHash, { type: 'chat_updated', chat: this.#summarize(meta) });
    this.#runTurn(turn, meta, { clientMessageId, text, mode: turnMode, attachments: turnAttachments }).catch(function (err) {
      console.error(`[chat] ${chatId} turn handling failed: ${err.message}`);
    });
  }

  async cancel(keyHash, chatId) {
    if (!this.#findChat(keyHash, chatId)) {
      throw httpError(404, CHAT_MISSING_MESSAGE);
    }

    var turn = this.#turns.get(chatId);
    if (!turn) {
      return;
    }
    if (!turn.turnId) {
      turn.cancelRequested = true;
      return;
    }

    await this.#interrupt(turn);
  }

  notifyFileChange(keyHash, chatId, change, source) {
    var turn = this.#turns.get(chatId);
    if (source === 'agent' && turn) {
      this.#chatStore.appendHistory(keyHash, chatId, {
        kind: 'fileChange',
        id: randomUUID(),
        turnId: turn.turnId,
        path: change.path,
        change: change.kind,
        size: change.size,
        diff: change.diff,
        at: new Date().toISOString(),
      });
    }

    if (source === 'user') {
      var changedFiles = this.#changedFiles.get(chatId) || [];
      if (changedFiles.length < MAX_CHANGED_FILES && !changedFiles.includes(change.path)) {
        changedFiles.push(change.path);
      }
      this.#changedFiles.set(chatId, changedFiles);
    }

    this.#emit(keyHash, { type: 'file_changed', chatId, source, path: change.path, change: change.kind, size: change.size, diff: change.diff });
  }

  #handleBridgeEvent(event) {
    if (event.type === 'status') {
      this.#emit(null, { type: 'ai_status', state: event.state, message: event.message });
      if (event.state === 'restarting') {
        for (var runningTurn of this.#turns.values()) {
          this.#finishTurn(runningTurn, 'failed', null, { message: RESTART_TURN_MESSAGE });
        }
      }
      return;
    }
    if (event.type === 'usageLimits') {
      this.#emit(null, { type: 'usage_limits', windows: event.windows });
      return;
    }

    var turn = this.#turnForThread(event.threadId);
    if (!turn) {
      return;
    }
    if (event.type === 'turnStarted') {
      this.#applyTurnId(turn, event.turnId);
      return;
    }
    if (event.turnId !== turn.turnId) {
      return;
    }

    switch (event.type) {
      case 'itemStarted':
        var item = event.item;
        var liveItem = {
          id: item.id,
          turnId: event.turnId,
          kind: item.kind,
          phase: item.phase,
          server: item.server,
          tool: item.tool,
          arguments: clipArguments(item.arguments),
          text: '',
          part: 0,
        };
        turn.items.push(liveItem);
        this.#emit(turn.keyHash, { type: 'item_started', chatId: turn.chatId, item: liveItem });
        return;
      case 'itemDelta':
        var deltaItem = findLiveItem(turn, event.itemId);
        if (!deltaItem) {
          return;
        }
        if (event.part > deltaItem.part) {
          deltaItem.text += '\n\n';
          deltaItem.part = event.part;
        }
        deltaItem.text += event.delta;
        this.#emit(turn.keyHash, { type: 'item_delta', chatId: turn.chatId, itemId: event.itemId, kind: event.kind, delta: event.delta, part: event.part });
        return;
      case 'toolProgress':
        this.#emit(turn.keyHash, { type: 'tool_progress', chatId: turn.chatId, itemId: event.itemId, message: event.message });
        return;
      case 'itemCompleted':
        var startedItem = findLiveItem(turn, event.item.id);
        if (startedItem) {
          turn.items.splice(turn.items.indexOf(startedItem), 1);
        }
        this.#completeItem(turn, event.item);
        return;
      case 'contextUsage':
        if (event.windowTokens <= 0) {
          return;
        }
        var contextPercent = Math.round(event.usedTokens / event.windowTokens * 100);
        if (contextPercent === turn.contextPercent) {
          return;
        }
        turn.contextPercent = contextPercent;
        this.#emit(turn.keyHash, { type: 'context_usage', chatId: turn.chatId, contextPercent, usedTokens: event.usedTokens, windowTokens: event.windowTokens });
        return;
      case 'turnCompleted':
        this.#finishTurn(turn, event.status, event.durationMs, event.error);
        return;
    }
  }

  #summarize(meta) {
    return { id: meta.id, title: meta.title, createdAt: meta.createdAt, lastActiveAt: meta.lastActiveAt, running: this.#turns.has(meta.id) };
  }

  #emit(keyHash, event) {
    for (var listener of this.#listeners) {
      listener(keyHash, event);
    }
  }

  #findChat(keyHash, chatId) {
    if (this.#deletingChats.has(chatId)) {
      return null;
    }

    return this.#chatStore.getChat(keyHash, chatId);
  }

  #removeInactiveChats() {
    for (var threadId of this.#threadsToDelete) {
      this.#deleteThread(threadId);
    }

    var removedChats = this.#chatStore.removeInactiveChats(Date.now(), INACTIVE_CHAT_MS, this.#turns);
    for (var removedIndex = 0; removedIndex < removedChats.length; removedIndex++) {
      var meta = removedChats[removedIndex].meta;
      this.#changedFiles.delete(meta.id);
      this.#emit(removedChats[removedIndex].keyHash, { type: 'chat_deleted', chatId: meta.id });
      if (meta.threadId) {
        this.#deleteThread(meta.threadId);
      }
    }
    if (removedChats.length > 0) {
      console.log(`[chat] removed ${removedChats.length} inactive chats`);
    }
  }

  #deleteThread(threadId) {
    this.#threadLastUsed.delete(threadId);
    var threadsToDelete = this.#threadsToDelete;
    return this.#bridge.deleteThread(threadId).then(function () {
      threadsToDelete.delete(threadId);
    }, function (err) {
      threadsToDelete.add(threadId);
      console.warn(`[chat] thread ${threadId} delete failed, retrying at the next cleanup: ${err.message}`);
    });
  }

  #unloadIdleThreads() {
    var now = Date.now();
    for (var [threadId, lastUsedAt] of this.#threadLastUsed) {
      if (now - lastUsedAt < IDLE_THREAD_MS || this.#turnForThread(threadId)) {
        continue;
      }

      this.#threadLastUsed.delete(threadId);
      this.#bridge.unloadThread(threadId).catch(function (err) {
        console.warn(`[chat] thread ${threadId} unload failed: ${err.message}`);
      });
    }
  }

  async #interrupt(turn) {
    try {
      await this.#bridge.interruptTurn(turn.threadId, turn.turnId);
    } catch (err) {
      if (err.stillActive) {
        throw err;
      }

      this.#finishTurn(turn, 'interrupted', null, null);
    }
  }

  async #runTurn(turn, chat, input) {
    try {
      var threadId = await this.#bridge.ensureThread(chat);
      turn.threadId = threadId;
      this.#threadLastUsed.set(threadId, Date.now());
      if (threadId !== chat.threadId) {
        this.#chatStore.updateChat(turn.keyHash, turn.chatId, { threadId });
      }
      if (chat.threadId && threadId !== chat.threadId) {
        var notice = { kind: 'notice', id: randomUUID(), text: CONTEXT_LOST_MESSAGE, at: new Date().toISOString() };
        this.#chatStore.appendHistory(turn.keyHash, turn.chatId, notice);
        this.#emit(turn.keyHash, { type: 'item_completed', chatId: turn.chatId, entry: notice });
      }

      if (this.#turns.get(turn.chatId) !== turn) {
        return;
      }

      var turnId = await this.#bridge.startTurn(threadId, { ...input, changedFiles: this.#changedFiles.get(turn.chatId) || [] });
      this.#changedFiles.delete(turn.chatId);
    } catch (err) {
      var errorMessage = err.message;
      if (!err.status) {
        console.error(`[chat] ${turn.chatId} turn start failed: ${err.message}`);
        errorMessage = GENERIC_ERROR_MESSAGE;
      }
      this.#finishTurn(turn, 'failed', null, { message: errorMessage });
      return;
    }

    this.#applyTurnId(turn, turnId);
  }

  #applyTurnId(turn, turnId) {
    if (turn.turnId || this.#turns.get(turn.chatId) !== turn) {
      return;
    }

    turn.turnId = turnId;
    this.#emit(turn.keyHash, { type: 'turn_started', chatId: turn.chatId, turnId, mode: turn.mode, startedAt: turn.startedAt });
    if (turn.cancelRequested) {
      this.#interrupt(turn).catch(function () {});
    }
  }

  #turnForThread(threadId) {
    for (var turn of this.#turns.values()) {
      if (turn.threadId === threadId) {
        return turn;
      }
    }
    return null;
  }

  #completeItem(turn, item) {
    var entry = { kind: item.kind, id: item.id, turnId: turn.turnId };
    if (item.kind === 'agentText') {
      entry.phase = item.phase ?? null;
      entry.text = item.text;
    }
    if (item.kind === 'reasoning') {
      entry.text = item.text;
    }
    if (item.kind === 'tool') {
      entry.server = item.server;
      entry.tool = item.tool;
      entry.arguments = clipArguments(item.arguments);
      entry.status = item.status;
      entry.result = item.result ?? null;
      if (entry.result) {
        entry.result = entry.result.slice(0, MAX_TOOL_TEXT_LENGTH);
      }
      entry.structuredContent = item.structuredContent ?? null;
      entry.error = item.error ?? null;
      entry.durationMs = item.durationMs ?? null;
    }
    entry.at = new Date().toISOString();

    this.#chatStore.appendHistory(turn.keyHash, turn.chatId, entry);
    this.#emit(turn.keyHash, { type: 'item_completed', chatId: turn.chatId, entry });
  }

  #finishTurn(turn, status, durationMs, error) {
    if (this.#turns.get(turn.chatId) !== turn) {
      return;
    }

    this.#turns.delete(turn.chatId);
    if (turn.threadId) {
      this.#threadLastUsed.set(turn.threadId, Date.now());
    }
    for (var itemIndex = 0; itemIndex < turn.items.length; itemIndex++) {
      var openItem = turn.items[itemIndex];
      if (openItem.kind === 'tool') {
        openItem.status = 'failed';
      }
      this.#completeItem(turn, openItem);
    }
    turn.items = [];

    var entry = { kind: 'turnEnd', turnId: turn.turnId, status, durationMs, contextPercent: turn.contextPercent, error, at: new Date().toISOString() };
    this.#chatStore.appendHistory(turn.keyHash, turn.chatId, entry);
    this.#emit(turn.keyHash, { type: 'turn_completed', chatId: turn.chatId, entry });

    var meta = this.#chatStore.updateChat(turn.keyHash, turn.chatId, { lastActiveAt: entry.at });
    if (!meta) {
      return;
    }

    this.#emit(turn.keyHash, { type: 'chat_updated', chat: this.#summarize(meta) });
  }
}

function clipArguments(toolArguments) {
  if (!toolArguments) {
    return toolArguments;
  }

  var clipped = {};
  for (var name in toolArguments) {
    clipped[name] = toolArguments[name];
    if (typeof toolArguments[name] === 'string') {
      clipped[name] = toolArguments[name].slice(0, MAX_TOOL_TEXT_LENGTH);
    }
  }
  return clipped;
}

function findLiveItem(turn, itemId) {
  for (var itemIndex = 0; itemIndex < turn.items.length; itemIndex++) {
    if (turn.items[itemIndex].id === itemId) {
      return turn.items[itemIndex];
    }
  }
  return null;
}
