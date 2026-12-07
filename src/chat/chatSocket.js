import { randomUUID } from 'node:crypto';
import { appendFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { hashBrowserKey } from './chatStore.js';
import { recentLogs } from './logBuffer.js';

var PROJECT_ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
var PROTOCOL_VERSION = 2;
var INVALID_KEY_CLOSE_CODE = 4001;
var RATE_LIMITED_TYPES = ['message', 'create_chat', 'rename_chat', 'delete_chat'];
var CHAT_LIST_EVENTS = ['chat_created', 'chat_updated', 'chat_deleted'];
var GENERIC_ERROR_MESSAGE = 'Fehler bei der Verarbeitung. Bitte versuche es erneut.';
var MAX_QUEUED_MESSAGES = 20;
var MAX_REPORT_DESCRIPTION_LENGTH = 5000;
var REPORT_SERVER_LOG_LINES = 150;
var MAX_CONTEXT_ITEMS = 10;
var MAX_CONTEXT_ROLE_LENGTH = 20;
var MAX_CONTEXT_TEXT_LENGTH = 600;
var MAX_CLIENT_LOG_ENTRIES = 200;
var MAX_CLIENT_LOG_TIMESTAMP_LENGTH = 30;
var MAX_CLIENT_LOG_MESSAGE_LENGTH = 500;

export function handleChatSocket(ws, req, services) {
  ws.clientId = randomUUID();
  ws.messageQueue = [];
  ws.processing = false;
  ws.keyHash = null;
  ws.openChatId = null;
  ws.unsubscribe = null;

  ws.on('message', function (rawMessage) {
    if (ws.messageQueue.length >= MAX_QUEUED_MESSAGES) {
      sendJson(ws, { type: 'error', message: 'Zu viele Nachrichten auf einmal. Warte kurz.' });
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
      console.error(`[server] message handling error: ${err?.message ?? err}`);
      sendJson(ws, { type: 'error', message: GENERIC_ERROR_MESSAGE });
    }
  }
  ws.processing = false;
}

async function handleMessage(ws, req, rawMessage, services) {
  try {
    var msg = JSON.parse(rawMessage.toString());
  } catch {
    sendJson(ws, { type: 'error', message: 'Ungültiges JSON' });
    return;
  }

  if (typeof msg !== 'object' || msg === null || typeof msg.type !== 'string') {
    sendJson(ws, { type: 'error', message: 'Ungültiges JSON' });
    return;
  }

  if (!ws.keyHash) {
    if (msg.type === 'hello') {
      handleHello(ws, msg, services);
    }
    return;
  }

  if (msg.type === 'report') {
    try {
      services.rateLimiter.checkRateLimit(getClientIp(req));
    } catch (err) {
      sendReportError(ws, err.message);
      return;
    }

    await handleReport(ws, msg, services.chatService);
    return;
  }

  try {
    if (RATE_LIMITED_TYPES.includes(msg.type)) {
      services.rateLimiter.checkRateLimit(getClientIp(req));
    }
    if (msg.type === 'message') {
      services.rateLimiter.validateMessage(msg.text);
    }
  } catch (err) {
    sendError(ws, msg, err.message);
    return;
  }

  var chatService = services.chatService;
  try {
    switch (msg.type) {
      case 'create_chat':
        chatService.createChat(ws.keyHash, msg.vault, msg.requestId);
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
      console.error(`[chat] ${msg.type} failed: ${err.message}`);
      sendError(ws, msg, GENERIC_ERROR_MESSAGE);
      return;
    }

    sendError(ws, msg, err.message);
  }
}

function handleHello(ws, msg, { chatService, vaultRegistry }) {
  if (msg.protocol !== PROTOCOL_VERSION) {
    sendJson(ws, { type: 'error', message: 'Bitte lade die Seite neu, der Server wurde aktualisiert.' });
    return;
  }

  var keyHash = hashBrowserKey(msg.key);
  if (!keyHash) {
    sendJson(ws, { type: 'error', message: 'Ungültiger Schlüssel. Bitte lade die Seite neu.' });
    ws.close(INVALID_KEY_CLOSE_CODE);
    return;
  }

  var vaults = [];
  for (var vaultIndex = 0; vaultIndex < vaultRegistry.length; vaultIndex++) {
    var vault = vaultRegistry[vaultIndex];
    vaults.push({ toolPrefix: vault.toolPrefix, name: vault.name, description: vault.description });
  }

  ws.keyHash = keyHash;
  sendJson(ws, {
    type: 'welcome',
    protocol: PROTOCOL_VERSION,
    vaults,
    chats: chatService.listChats(keyHash),
    aiStatus: chatService.bridge.status,
    burnRate: chatService.bridge.burnRate,
  });
  ws.unsubscribe = chatService.subscribe(function (eventKeyHash, event) {
    deliverEvent(ws, eventKeyHash, event);
  });
}

function deliverEvent(ws, keyHash, event) {
  if (keyHash !== null && keyHash !== ws.keyHash) {
    return;
  }
  if (keyHash !== null && !CHAT_LIST_EVENTS.includes(event.type) && event.chatId !== ws.openChatId) {
    return;
  }

  if (event.type === 'chat_deleted' && event.chatId === ws.openChatId) {
    ws.openChatId = null;
  }
  sendJson(ws, event);
}

function getClientIp(req) {
  var peerAddress = req.socket.remoteAddress || 'unknown';
  if (!process.env.TRUST_PROXY || !req.headers['x-forwarded-for']) {
    return peerAddress;
  }

  var forwardedChain = [];
  var forwardedParts = req.headers['x-forwarded-for'].split(',');
  for (var partIndex = 0; partIndex < forwardedParts.length; partIndex++) {
    var address = forwardedParts[partIndex].trim();
    if (address) {
      forwardedChain.push(address);
    }
  }
  if (forwardedChain.length === 0) {
    return peerAddress;
  }

  var trustedHops = parseInt(process.env.TRUST_PROXY, 10);
  if (trustedHops > 0) {
    return forwardedChain[Math.max(forwardedChain.length - 1 - trustedHops, 0)];
  }

  return forwardedChain[0];
}

function sendReportError(ws, message) {
  sendJson(ws, { type: 'error', source: 'report', message });
}

async function handleReport(ws, msg, chatService) {
  var description = '';
  if (typeof msg.description === 'string') {
    description = msg.description.trim();
  }
  if (!description || description.length > MAX_REPORT_DESCRIPTION_LENGTH) {
    sendReportError(ws, 'Ungültiger Bugreport.');
    return;
  }

  var chat = chatService.chatStore.getChat(ws.keyHash, msg.chatId);
  var chatId = null;
  var logIds = [];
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
    console.log('[server] bug report saved');
    sendJson(ws, { type: 'report_saved' });
  } catch (err) {
    console.error(`[server] report save error: ${err.message}`);
    sendReportError(ws, 'Report konnte nicht gespeichert werden.');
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
