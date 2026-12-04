import { randomUUID } from 'node:crypto';
import { appendFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { recentLogs } from './logBuffer.js';

var PROJECT_ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
var MAX_QUEUED_MESSAGES = 20;
var MAX_REPORT_DESCRIPTION_LENGTH = 5000;
var REPORT_SERVER_LOG_LINES = 150;
var MAX_CONTEXT_ITEMS = 10;
var MAX_CONTEXT_ROLE_LENGTH = 20;
var MAX_CONTEXT_TEXT_LENGTH = 600;
var MAX_CLIENT_LOG_ENTRIES = 200;
var MAX_CLIENT_LOG_TIMESTAMP_LENGTH = 30;
var MAX_CLIENT_LOG_MESSAGE_LENGTH = 500;

export function handleChatSocket(ws, req, { chatService, rateLimiter, vaultRegistry, config }) {
  ws.clientId = randomUUID();
  ws.messageQueue = [];
  ws.processing = false;

  ws.on('message', function (rawMessage) {
    if (ws.messageQueue.length >= MAX_QUEUED_MESSAGES) {
      sendJson(ws, { type: 'error', message: 'Zu viele Nachrichten auf einmal. Warte kurz.' });
      return;
    }

    ws.messageQueue.push(rawMessage);
    processQueue(ws, req, rateLimiter);
  });
}

function sendJson(ws, payload) {
  if (ws.readyState !== ws.OPEN) {
    return;
  }

  ws.send(JSON.stringify(payload));
}

async function processQueue(ws, req, rateLimiter) {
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
      await handleMessage(ws, req, ws.messageQueue.shift(), rateLimiter);
    } catch (err) {
      console.error(`[server] message handling error: ${err?.message ?? err}`);
      sendJson(ws, { type: 'error', message: 'Fehler bei der Verarbeitung. Bitte versuche es erneut.' });
    }
  }
  ws.processing = false;
}

async function handleMessage(ws, req, rawMessage, rateLimiter) {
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

  if (msg.type !== 'report') {
    return;
  }

  try {
    rateLimiter.checkRateLimit(getClientIp(req));
  } catch (err) {
    sendReportError(ws, err.message);
    return;
  }

  await handleReport(ws, msg);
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

async function handleReport(ws, msg) {
  var description = '';
  if (typeof msg.description === 'string') {
    description = msg.description.trim();
  }
  if (!description || description.length > MAX_REPORT_DESCRIPTION_LENGTH) {
    sendReportError(ws, 'Ungültiger Bugreport.');
    return;
  }

  var now = new Date();
  var report = {
    timestamp: now.toISOString(),
    localTime: now.toLocaleString('de-DE', { timeZone: 'Europe/Berlin', dateStyle: 'medium', timeStyle: 'medium' }),
    description,
    chatContext: sanitizeChatContext(msg.chatContext),
    clientLog: sanitizeClientLog(msg.clientLog),
    serverLog: recentLogs(REPORT_SERVER_LOG_LINES),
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
