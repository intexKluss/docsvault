var MAX_ENTRIES = 500;
var MAX_MESSAGE_LENGTH = 500;
var MCP_CHAT_URL_PATTERN = /\/mcp\/chat\/[0-9a-f]+/g;

var logEntries = [];

export function installLogCapture() {
  if (console.__captured) {
    return;
  }

  captureConsoleLevel('log');
  captureConsoleLevel('error');
  captureConsoleLevel('warn');
  console.__captured = true;
}

export function recentLogs(count, ids) {
  var matchingEntries = [];
  for (var entryIndex = 0; entryIndex < logEntries.length; entryIndex++) {
    var entry = logEntries[entryIndex];
    if (entry.msg.startsWith('[server]')) {
      matchingEntries.push(entry);
      continue;
    }

    for (var idIndex = 0; idIndex < ids.length; idIndex++) {
      if (entry.msg.includes(ids[idIndex])) {
        matchingEntries.push(entry);
        break;
      }
    }
  }
  return matchingEntries.slice(-count);
}

function captureConsoleLevel(level) {
  var originalWrite = console[level].bind(console);
  console[level] = function (...args) {
    for (var argIndex = 0; argIndex < args.length; argIndex++) {
      if (typeof args[argIndex] === 'string') {
        args[argIndex] = args[argIndex].replace(MCP_CHAT_URL_PATTERN, '/mcp/chat/<token>');
      }
    }
    record(level, args);
    originalWrite(...args);
  };
}

function record(level, args) {
  var message = '';
  for (var argIndex = 0; argIndex < args.length; argIndex++) {
    if (argIndex > 0) {
      message += ' ';
    }
    message += formatLogArg(args[argIndex]);
  }

  logEntries.push({ ts: new Date().toISOString(), level, msg: message.slice(0, MAX_MESSAGE_LENGTH) });
  if (logEntries.length > MAX_ENTRIES) {
    logEntries.shift();
  }
}

function formatLogArg(value) {
  if (typeof value === 'string') {
    return value;
  }

  try {
    return JSON.stringify(value) ?? '';
  } catch {
    return String(value);
  }
}
