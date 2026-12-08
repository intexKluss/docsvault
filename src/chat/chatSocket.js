import { randomUUID } from 'node:crypto';
import { appendFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { GENERIC_ERROR_MESSAGE } from '../http/httpError.js';
import { hashBrowserKey } from './chatStore.js';
import { recentLogs } from './logBuffer.js';

var PROJECT_ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
var PROTOCOL_VERSION = 2;
var INVALID_KEY_CLOSE_CODE = 4001;
var RATE_LIMITED_TYPES = ['message', 'create_chat', 'rename_chat', 'delete_chat', 'report'];
var FLOOD_LIMITED_TYPES = ['open_chat', 'cancel'];
var CHAT_LIST_EVENTS = ['chat_created', 'chat_updated', 'chat_deleted'];
var MAX_QUEUED_MESSAGES = 20;
var MAX_REPORT_DESCRIPTION_LENGTH = 5000;
var REPORT_SERVER_LOG_LINES = 150;
var MAX_CONTEXT_ITEMS = 10;
var MAX_CONTEXT_ROLE_LENGTH = 20;
var MAX_CONTEXT_TEXT_LENGTH = 600;
var MAX_CLIENT_LOG_ENTRIES = 200;
var MAX_CLIENT_LOG_TIMESTAMP_LENGTH = 30;
var MAX_CLIENT_LOG_MESSAGE_LENGTH = 500;
var QUEUE_FULL_MESSAGE = 'Zu viele Nachrichten auf einmal. Warte kurz.';
var INVALID_JSON_MESSAGE = 'Ungültiges JSON';
var RELOAD_MESSAGE = 'Bitte lade die Seite neu, der Server wurde aktualisiert.';
var INVALID_KEY_MESSAGE = 'Ungültiger Schlüssel. Bitte lade die Seite neu.';
var INVALID_REPORT_MESSAGE = 'Ungültiger Bugreport.';
var REPORT_SAVE_FAILED_MESSAGE = 'Report konnte nicht gespeichert werden.';

export function handleChatSocket(ws, req, services) {
  ws.clientId = randomUUID();
  ws.messageQueue = [];
  ws.processing = false;

  ws.on('message', function (rawMessage) {
    if (ws.messageQueue.length >= MAX_QUEUED_MESSAGES) {
      sendJson(ws, { type: 'error', message: QUEUE_FULL_MESSAGE });
      return;
    }

    ws.messageQueue.push(rawMessage);
    processQueue(ws, req, services);
  });

  ws.on('error', function (err) {
    console.warn(`[ws] client ${ws.clientId} dropped: ${err.message}`);
    ws.terminate();
  });

  ws.on('close', function () {
    if (ws.unsubscribe) {
      ws.unsubscribe();
    }
  });
}

function sendJson(ws, payload) {
  if (ws.readyState !== ws.OPEN) {
    return;
  }

  ws.send(JSON.stringify(payload));
}

async function processQueue(ws, req, services) {
  if (ws.processing) {
    return;
  }

  ws.processing = true;
  while (ws.messageQueue.length > 0) {
    if (ws.readyState !== ws.OPEN) {
      ws.messageQueue.length = 0;
      break;
    }

    try {
      await handleMessage(ws, req, ws.messageQueue.shift(), services);
    } catch (err) {
      console.error(`[ws] client ${ws.clientId} message handling failed: ${err?.message ?? err}`);
      sendJson(ws, { type: 'error', message: GENERIC_ERROR_MESSAGE });
    }
  }
  ws.processing = false;
}

async function handleMessage(ws, req, rawMessage, services) {
  try {
    var msg = JSON.parse(rawMessage.toString());
  } catch {
    msg = null;
  }

  if (!ws.keyHash) {
    if (msg?.type === 'hello') {
      handleHello(ws, msg, services);
    }
    return;
  }

  if (typeof msg?.type !== 'string') {
    sendJson(ws, { type: 'error', message: INVALID_JSON_MESSAGE });
    return;
  }

  try {
    if (RATE_LIMITED_TYPES.includes(msg.type)) {
      services.rateLimiter.checkRateLimit(req.ip);
    }
    if (FLOOD_LIMITED_TYPES.includes(msg.type)) {
      services.floodLimiter.checkRateLimit(req.ip);
    }
  } catch (err) {
    if (msg.type === 'report') {
      sendReportError(ws, err.message);
      return;
    }

    sendError(ws, msg, err.message);
    return;
  }

  if (msg.type === 'report') {
    await handleReport(ws, msg, services.chatStore);
    return;
  }

  var chatService = services.chatService;
  try {
    switch (msg.type) {
      case 'create_chat':
        chatService.createChat(ws.keyHash, msg.requestId);
        return;
      case 'open_chat':
        var opened = chatService.openChat(ws.keyHash, msg.chatId);
        ws.openChatId = opened.chat.id;
        sendJson(ws, { type: 'chat_opened', chat: opened.chat, history: opened.history, live: opened.live });
        return;
      case 'rename_chat':
        chatService.renameChat(ws.keyHash, msg.chatId, msg.title);
        return;
      case 'delete_chat':
        await chatService.deleteChat(ws.keyHash, msg.chatId);
        return;
      case 'message':
        await chatService.sendMessage(ws.keyHash, msg.chatId, { clientMessageId: msg.clientMessageId, text: msg.text, mode: msg.mode, attachments: msg.attachments });
        return;
      case 'cancel':
        await chatService.cancel(ws.keyHash, msg.chatId);
        return;
    }
  } catch (err) {
    if (!err.status) {
      console.error(`[ws] client ${ws.clientId} ${msg.type} failed: ${err.message}`);
      sendError(ws, msg, GENERIC_ERROR_MESSAGE);
      return;
    }

    sendError(ws, msg, err.message);
  }
}

function handleHello(ws, msg, { chatService, bridge, vaultSummaries }) {
  if (msg.protocol !== PROTOCOL_VERSION) {
    sendJson(ws, { type: 'error', message: RELOAD_MESSAGE });
    return;
  }

  var keyHash = hashBrowserKey(msg.key);
  if (!keyHash) {
    sendJson(ws, { type: 'error', message: INVALID_KEY_MESSAGE });
    ws.close(INVALID_KEY_CLOSE_CODE);
    return;
  }

  ws.keyHash = keyHash;
  sendJson(ws, {
    type: 'welcome',
    protocol: PROTOCOL_VERSION,
    vaults: vaultSummaries,
    chats: chatService.listChats(keyHash),
    aiStatus: bridge.status,
    usageLimits: bridge.usageLimits,
  });
  ws.unsubscribe = chatService.subscribe(function (eventKeyHash, event) {
    if (eventKeyHash !== null && eventKeyHash !== keyHash) {
      return;
    }
    if (eventKeyHash !== null && !CHAT_LIST_EVENTS.includes(event.type) && event.chatId !== ws.openChatId) {
      return;
    }

    if (event.type === 'chat_deleted' && event.chatId === ws.openChatId) {
      ws.openChatId = null;
    }
    sendJson(ws, event);
  });
}

function sendReportError(ws, message) {
  sendJson(ws, { type: 'error', source: 'report', message });
}

async function handleReport(ws, msg, chatStore) {
  var description = '';
  if (typeof msg.description === 'string') {
    description = msg.description.trim();
  }
  if (!description || description.length > MAX_REPORT_DESCRIPTION_LENGTH) {
    sendReportError(ws, INVALID_REPORT_MESSAGE);
    return;
  }

  var chat = chatStore.getChat(ws.keyHash, msg.chatId);
  var chatId = null;
  var logIds = [ws.clientId];
  if (chat) {
    chatId = chat.id;
    logIds.push(chat.id);
  }
  if (chat && chat.threadId) {
    logIds.push(chat.threadId);
  }

  var now = new Date();
  var report = {
    timestamp: now.toISOString(),
    localTime: now.toLocaleString('de-DE', { timeZone: 'Europe/Berlin', dateStyle: 'medium', timeStyle: 'medium' }),
    description,
    chatContext: sanitizeChatContext(msg.chatContext),
    clientLog: sanitizeClientLog(msg.clientLog),
    serverLog: recentLogs(REPORT_SERVER_LOG_LINES, logIds),
    chatId,
    clientId: ws.clientId,
  };

  var reportsPath = process.env.REPORTS_PATH || join(PROJECT_ROOT, 'reports.json');
  try {
    await appendFile(reportsPath, JSON.stringify(report) + '\n');
    console.log(`[ws] client ${ws.clientId} bug report saved`);
    sendJson(ws, { type: 'report_saved' });
  } catch (err) {
    console.error(`[ws] client ${ws.clientId} bug report save failed: ${err.message}`);
    sendReportError(ws, REPORT_SAVE_FAILED_MESSAGE);
  }
}

function sanitizeChatContext(chatContext) {
  if (!Array.isArray(chatContext)) {
    return [];
  }

  var items = [];
  var itemCount = Math.min(chatContext.length, MAX_CONTEXT_ITEMS);
  for (var itemIndex = 0; itemIndex < itemCount; itemIndex++) {
    var contextItem = chatContext[itemIndex];
    if (typeof contextItem !== 'object' || contextItem === null) {
      continue;
    }

    items.push({
      role: clipString(contextItem.role, MAX_CONTEXT_ROLE_LENGTH, 'unknown'),
      text: clipString(contextItem.text, MAX_CONTEXT_TEXT_LENGTH, ''),
    });
  }
  return items;
}

function sanitizeClientLog(clientLog) {
  if (!Array.isArray(clientLog)) {
    return [];
  }

  var entries = [];
  for (var entryIndex = Math.max(clientLog.length - MAX_CLIENT_LOG_ENTRIES, 0); entryIndex < clientLog.length; entryIndex++) {
    var entry = clientLog[entryIndex];
    if (!entry) {
      continue;
    }

    if (typeof entry === 'string') {
      entries.push(entry.slice(0, MAX_CLIENT_LOG_MESSAGE_LENGTH));
      continue;
    }

    if (typeof entry !== 'object') {
      continue;
    }

    entries.push({
      ts: clipString(entry.ts, MAX_CLIENT_LOG_TIMESTAMP_LENGTH, ''),
      msg: clipString(entry.msg, MAX_CLIENT_LOG_MESSAGE_LENGTH, ''),
    });
  }
  return entries;
}

function clipString(value, maxLength, fallback) {
  if (typeof value !== 'string') {
    return fallback;
  }

  return value.slice(0, maxLength);
}

function sendError(ws, msg, message) {
  sendJson(ws, { type: 'error', message, chatId: msg.chatId, clientMessageId: msg.clientMessageId, requestId: msg.requestId });
}
