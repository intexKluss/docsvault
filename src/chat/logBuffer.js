var MAX_ENTRIES = 500;
var MAX_MESSAGE_LENGTH = 2000;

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

export function recentLogs(count, sessionId) {
  if (!sessionId) {
    return logEntries.slice(-count);
  }

  var sessionEntries = [];
  for (var entryIndex = 0; entryIndex < logEntries.length; entryIndex++) {
    var entry = logEntries[entryIndex];
    if (entry.msg.includes(sessionId) || entry.msg.startsWith('[server]')) {
      sessionEntries.push(entry);
    }
  }
  return sessionEntries.slice(-count);
}

function captureConsoleLevel(level) {
  var originalWrite = console[level].bind(console);
  console[level] = function (...args) {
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
