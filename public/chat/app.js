import { apiFetch, apiToken, setApiToken } from './api.js';
import { getBrowserKey } from './browserKey.js';
import { renderChatList } from './chatList.js';
import { initTurnView, renderChat, addUserMessage, confirmUserMessage, removeUserMessage, startTurn, startItem, appendDelta, showToolProgress, completeItem, showFileChange, finishTurn, appendNotice, scrollToBottom } from './turnView.js';
import { showChatFiles, applyFileChange } from './filePanel.js';
import { initUpload, takeAttachments, restoreAttachments, isUploading, clearAttachments } from './upload.js';
import { makeResizable } from './panelResize.js';
import { SVG_SPINNER, SVG_CHECK, SVG_ALERT } from './icons.js';

var PLACEHOLDERS = [
  'Wo stehst du auf dem Schlauch?',
  'Was möchtest du wissen?',
  'Wie kann ich helfen?',
  'Stell mir eine Frage zur Doku...',
  'Was suchst du in der Dokumentation?',
  'Wobei brauchst du Hilfe?',
  'Welches Dokument versteckt sich vor dir?',
  'Bevor du den Aktenkeller durchwühlst: frag mich',
  'Welche Akte raubt dir gerade den Schlaf?',
  'Papierstau im Kopf? Einfach fragen.',
  'Suchst du die Nadel im Aktenheuhaufen?',
  'Welches PDF macht dir gerade Ärger?',
];

var INIT_MESSAGES = [
  'Wir richten alles für dich ein...',
  'Einen kleinen Moment noch...',
  'Wird alles vorbereitet...',
  'Gleich kann es losgehen...',
  'Wir sortieren noch schnell die Akten...',
  'Der Aktenschrank wird aufgeschlossen...',
  'Wir heften alles sauber ab...',
  'Noch schnell den Locher nachladen...',
  'Wir wischen den Staub vom Archiv...',
];

var TURN_EVENTS = {
  turn_started: true,
  user_message: true,
  item_started: true,
  item_delta: true,
  tool_progress: true,
  item_completed: true,
  file_changed: true,
  turn_completed: true,
};

var RECONNECTING_TEXT = 'Verbindung wird wiederhergestellt...';
var PROTOCOL_VERSION = 2;
var INVALID_KEY_CLOSE_CODE = 4001;
var MAX_RECONNECT_DELAY_S = 10;
var STATUS_HIDE_DELAY_MS = 1500;
var CLIENT_LOG_MAX = 200;
var CLIENT_LOG_TEXT_MAX = 500;
var LOG_EVENT_MESSAGE_MAX = 140;
var LOG_QUESTION_MAX = 80;
var REPORT_CONTEXT_ITEMS = 10;
var REPORT_CONTEXT_TEXT_MAX = 500;
var INPUT_MAX_HEIGHT_PX = 200;
var MAX_MESSAGE_LENGTH = 20000;
var CONTEXT_WARN_PERCENT = 70;
var CONTEXT_FULL_PERCENT = 90;
var VAULT_STORAGE_KEY = 'docsvaultVault';
var PREFERRED_VAULT = 'otris';
var KEY_NOTICE_STORAGE_KEY = 'docsvaultKeyNotice';

var SVG_LIGHTNING = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polygon points="13 2 3 14 12 14 11 22 21 10 12 10 13 2"/></svg>';
var SVG_SEARCH = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="11" cy="11" r="8"/><line x1="21" y1="21" x2="16.65" y2="16.65"/></svg>';
var SVG_SEND = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><line x1="12" y1="19" x2="12" y2="5"/><polyline points="5 12 12 5 19 12"/></svg>';
var SVG_STOP = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><rect x="6" y="6" width="12" height="12" rx="1"/></svg>';
var SVG_SUN = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="5"/><line x1="12" y1="1" x2="12" y2="3"/><line x1="12" y1="21" x2="12" y2="23"/><line x1="4.22" y1="4.22" x2="5.64" y2="5.64"/><line x1="18.36" y1="18.36" x2="19.78" y2="19.78"/><line x1="1" y1="12" x2="3" y2="12"/><line x1="21" y1="12" x2="23" y2="12"/><line x1="4.22" y1="19.78" x2="5.64" y2="18.36"/><line x1="18.36" y1="5.64" x2="19.78" y2="4.22"/></svg>';
var SVG_MOON = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M21 12.79A9 9 0 1 1 11.21 3 7 7 0 0 0 21 12.79z"/></svg>';
var STATUS_ICONS = {
  loading: SVG_SPINNER,
  ready: SVG_CHECK,
  error: SVG_ALERT,
};

var messagesEl = document.getElementById('messages');
var landingInputEl = document.getElementById('landing-input');
var chatInputEl = document.getElementById('chat-input');
var landingSendButtonEl = document.getElementById('landing-send');
var chatSendButtonEl = document.getElementById('chat-send');
var landingSpeedButtonEl = document.getElementById('landing-speed');
var chatSpeedButtonEl = document.getElementById('chat-speed');
var installButtonEl = document.getElementById('btn-install');
var newChatButtonEl = document.getElementById('btn-new-chat');
var sidebarNewChatButtonEl = document.getElementById('sidebar-new-chat');
var sidebarCloseButtonEl = document.getElementById('sidebar-close');
var landingSidebarOpenButtonEl = document.getElementById('landing-sidebar-open');
var chatSidebarOpenButtonEl = document.getElementById('chat-sidebar-open');
var sidebarBackdropEl = document.getElementById('sidebar-backdrop');
var chatListEl = document.getElementById('chat-list');
var keyNoticeEl = document.getElementById('key-notice');
var keyNoticeOkButtonEl = document.getElementById('key-notice-ok');
var reportButtonEl = document.getElementById('btn-report');
var reportOverlayEl = document.getElementById('report-overlay');
var reportTextEl = document.getElementById('report-text');
var reportSendButtonEl = document.getElementById('report-send');
var reportCancelButtonEl = document.getElementById('report-cancel');
var reportErrorEl = document.getElementById('report-error');
var sessionStatusEl = document.getElementById('session-status');
var chatStatusEl = document.getElementById('chat-status');
var burnRateEl = document.getElementById('burn-rate');
var contextUsageEl = document.getElementById('context-usage');
var chatThemeButtonEl = document.getElementById('btn-theme');
var landingThemeButtonEl = document.getElementById('landing-theme');
var vaultSelectorEl = document.getElementById('vault-selector');
var mobileQuery = matchMedia('(max-width: 800px)');
var chatListHandlers = { onOpen: openChat, onRename: renameChat, onDelete: deleteChat };

var ws = null;
var connected = false;
var isChat = false;
var vaults = [];
var chats = [];
var selectedVault = null;
var activeChatId = null;
var runningTurnId = null;
var cancelRequested = false;
var aiStatus = { state: 'starting', message: '' };
var chatCreation = null;
var pendingMessages = [];
var reconnectAttempts = 0;
var statusHideTimer = null;
var reportPending = false;
var clientLog = [];
var chosenVault = null;
try {
  chosenVault = localStorage.getItem(VAULT_STORAGE_KEY);
} catch {
}

initTurnView(messagesEl);
makeResizable(document.getElementById('sidebar-resize'), { cssVar: '--sidebar-width', storageKey: 'docsvaultSidebarWidth', min: 200, max: 480, growsTo: 'right' });
makeResizable(document.getElementById('files-resize'), { cssVar: '--files-width', storageKey: 'docsvaultFilesWidth', min: 200, max: 520, growsTo: 'left' });
makeResizable(document.getElementById('viewer-resize'), { cssVar: '--file-viewer-width', storageKey: 'docsvaultViewerWidth', min: 280, max: 1200, growsTo: 'left' });
initUpload({ ensureChat, onStateChange: updateSendButtons });
updateThemeButtons();
try {
  keyNoticeEl.classList.toggle('hidden', Boolean(localStorage.getItem(KEY_NOTICE_STORAGE_KEY)));
} catch {
  keyNoticeEl.classList.remove('hidden');
}
if (mobileQuery.matches) {
  document.body.classList.add('sidebar-hidden');
}
setStatus('loading', randomFrom(INIT_MESSAGES));

apiFetch('/api/vaults').then(function (response) {
  if (response.status !== 401) {
    connect();
    return;
  }

  var enteredToken = prompt('Der Server verlangt einen API Token.');
  if (!enteredToken) {
    setStatus('error', 'Ohne API Token ist der Chat gesperrt. Lade die Seite neu, um ihn einzugeben.');
    return;
  }

  setApiToken(enteredToken.trim());
  connect();
}).catch(connect);

landingInputEl.addEventListener('input', handleInput);
chatInputEl.addEventListener('input', handleInput);
landingInputEl.addEventListener('keydown', sendOnEnter);
chatInputEl.addEventListener('keydown', sendOnEnter);
landingSpeedButtonEl.addEventListener('click', toggleSpeed);
chatSpeedButtonEl.addEventListener('click', toggleSpeed);
landingSendButtonEl.addEventListener('click', sendMessage);

chatSendButtonEl.addEventListener('click', function () {
  if (isTurnRunning() && !chatInputEl.value.trim()) {
    cancelTurn();
    return;
  }

  sendMessage();
});

installButtonEl.addEventListener('click', function () {
  window.open('/help/', '_blank');
});

newChatButtonEl.addEventListener('click', startNewChat);
sidebarNewChatButtonEl.addEventListener('click', startNewChat);
sidebarCloseButtonEl.addEventListener('click', closeSidebar);
sidebarBackdropEl.addEventListener('click', closeSidebar);
landingSidebarOpenButtonEl.addEventListener('click', openSidebar);
chatSidebarOpenButtonEl.addEventListener('click', openSidebar);
chatThemeButtonEl.addEventListener('click', toggleTheme);
landingThemeButtonEl.addEventListener('click', toggleTheme);

keyNoticeOkButtonEl.addEventListener('click', function () {
  keyNoticeEl.classList.add('hidden');
  try {
    localStorage.setItem(KEY_NOTICE_STORAGE_KEY, '1');
  } catch {
  }
});

reportButtonEl.addEventListener('click', openReportOverlay);
reportCancelButtonEl.addEventListener('click', closeReportOverlay);
reportSendButtonEl.addEventListener('click', submitReport);

reportTextEl.addEventListener('input', function () {
  reportSendButtonEl.disabled = !reportTextEl.value.trim();
  clearReportError();
});

reportOverlayEl.addEventListener('click', function (event) {
  if (event.target === reportOverlayEl) {
    closeReportOverlay();
  }
});

function isTurnRunning() {
  var chatIndex = findChatIndex(activeChatId);
  return Boolean(runningTurnId) || (chatIndex > -1 && chats[chatIndex].running);
}

function openChat(chatId) {
  closeSidebarOnMobile();
  if (chatId === activeChatId) {
    return;
  }

  failChatCreation();
  activeChatId = chatId;
  runningTurnId = null;
  cancelRequested = false;
  pendingMessages = [];
  clearAttachments();
  renderChat([], null);
  showContextUsage(null);
  sendJson({ type: 'open_chat', chatId });
  renderChats();
  updateSendButtons();
}

function renameChat(chatId, title) {
  sendJson({ type: 'rename_chat', chatId, title });
}

function deleteChat(chatId) {
  sendJson({ type: 'delete_chat', chatId });
}

function ensureChat() {
  if (activeChatId) {
    return Promise.resolve(activeChatId);
  }

  if (chatCreation) {
    return chatCreation.promise;
  }

  if (!connected) {
    return Promise.reject();
  }

  var creation = { requestId: Date.now().toString(36) + Math.random().toString(36).slice(2) };
  creation.promise = new Promise(function (resolve, reject) {
    creation.resolve = resolve;
    creation.reject = reject;
  });
  chatCreation = creation;
  sendJson({ type: 'create_chat', requestId: creation.requestId, vault: selectedVault });
  return creation.promise;
}

function failChatCreation() {
  if (!chatCreation) {
    return;
  }

  chatCreation.reject();
  chatCreation = null;
}

function updateSendButtons() {
  var sendable = canSend();
  landingSendButtonEl.disabled = !sendable || !landingInputEl.value.trim();
  if (isTurnRunning() && !chatInputEl.value.trim()) {
    chatSendButtonEl.innerHTML = SVG_STOP;
    chatSendButtonEl.classList.add('stop-btn');
    chatSendButtonEl.title = 'Antwort stoppen';
    chatSendButtonEl.disabled = cancelRequested || !connected;
    return;
  }

  chatSendButtonEl.innerHTML = SVG_SEND;
  chatSendButtonEl.classList.remove('stop-btn');
  chatSendButtonEl.title = 'Senden';
  chatSendButtonEl.disabled = !sendable || !chatInputEl.value.trim();
}

function canSend() {
  var aiStarting = aiStatus.state === 'starting' || aiStatus.state === 'restarting';
  return connected && !aiStarting && !isUploading();
}

function updateThemeButtons() {
  var icon = SVG_SUN;
  var title = 'Light Mode';
  if (document.documentElement.getAttribute('data-theme') === 'light') {
    icon = SVG_MOON;
    title = 'Dark Mode';
  }

  chatThemeButtonEl.innerHTML = icon;
  chatThemeButtonEl.title = title;
  landingThemeButtonEl.innerHTML = icon;
  landingThemeButtonEl.title = title;
}

function setStatus(state, text) {
  clearTimeout(statusHideTimer);
  var statusElements = [sessionStatusEl, chatStatusEl];
  for (var statusIndex = 0; statusIndex < statusElements.length; statusIndex++) {
    var statusEl = statusElements[statusIndex];
    statusEl.classList.remove('loading', 'ready', 'error', 'faded', 'hidden');
    statusEl.classList.add(state);
    statusEl.innerHTML = STATUS_ICONS[state];

    var statusText = document.createElement('span');
    statusText.textContent = text;
    statusEl.appendChild(statusText);
  }

  if (state !== 'ready') {
    return;
  }

  chatStatusEl.classList.add('hidden');
  statusHideTimer = setTimeout(function () {
    sessionStatusEl.classList.add('faded');
  }, STATUS_HIDE_DELAY_MS);
}

function randomFrom(items) {
  return items[Math.floor(Math.random() * items.length)];
}

function connect() {
  var protocol = 'ws:';
  if (location.protocol === 'https:') {
    protocol = 'wss:';
  }
  var socket = new WebSocket(protocol + '//' + location.host + '/?token=' + encodeURIComponent(apiToken));
  ws = socket;

  socket.onopen = function () {
    logClient('ws open');
    socket.send(JSON.stringify({ type: 'hello', protocol: PROTOCOL_VERSION, key: getBrowserKey() }));
  };

  socket.onmessage = function (event) {
    handleEvent(JSON.parse(event.data));
  };

  socket.onclose = function (event) {
    if (socket !== ws) {
      return;
    }

    connected = false;
    logClient('ws close ' + event.code);
    updateSendButtons();
    failChatCreation();
    if (reportPending) {
      reportPending = false;
      reportErrorEl.textContent = 'Die Verbindung wurde unterbrochen. Bitte sende den Bugreport erneut.';
      reportErrorEl.classList.remove('hidden', 'success');
      reportSendButtonEl.disabled = !reportTextEl.value.trim();
    }
    if (event.code === INVALID_KEY_CLOSE_CODE) {
      setStatus('error', 'Der Server hat den Schlüssel dieses Browsers abgelehnt. Lade die Seite neu.');
      return;
    }

    reconnectAttempts++;
    setStatus('loading', RECONNECTING_TEXT);
    setTimeout(connect, Math.min(reconnectAttempts, MAX_RECONNECT_DELAY_S) * 1000);
  };

  socket.onerror = function () {
    if (socket !== ws) {
      return;
    }

    logClient('ws error');
    console.warn('[ws] connection error');
  };
}

function logClient(text) {
  clientLog.push({ ts: new Date().toISOString(), msg: text.slice(0, CLIENT_LOG_TEXT_MAX) });
  if (clientLog.length > CLIENT_LOG_MAX) {
    clientLog.shift();
  }
}

function handleEvent(msg) {
  if (msg.type !== 'item_delta') {
    var logLine = 'event ' + msg.type;
    if (msg.message) {
      logLine += ' ' + msg.message.slice(0, LOG_EVENT_MESSAGE_MAX);
    }
    logClient(logLine);
  }

  if (TURN_EVENTS[msg.type] && msg.chatId !== activeChatId) {
    return;
  }

  switch (msg.type) {
    case 'welcome':
      handleWelcome(msg);
      break;

    case 'ai_status':
      aiStatus = { state: msg.state, message: msg.message };
      showAiStatus();
      updateSendButtons();
      break;

    case 'burn_rate':
      updateBurnRate(msg);
      break;

    case 'chat_created':
      handleChatCreated(msg);
      break;

    case 'chat_updated':
      replaceChat(msg.chat);
      renderChats();
      updateSendButtons();
      break;

    case 'chat_deleted':
      var deletedIndex = findChatIndex(msg.chatId);
      if (deletedIndex > -1) {
        chats.splice(deletedIndex, 1);
      }
      if (msg.chatId === activeChatId) {
        startNewChat();
        break;
      }
      renderChats();
      break;

    case 'chat_opened':
      handleChatOpened(msg);
      break;

    case 'turn_started':
      runningTurnId = msg.turnId;
      startTurn(msg.turnId);
      updateSendButtons();
      break;

    case 'user_message':
      handleUserMessage(msg.entry);
      break;

    case 'item_started':
      startItem(msg.item);
      break;

    case 'item_delta':
      appendDelta(msg.itemId, msg.kind, msg.delta, msg.part);
      break;

    case 'tool_progress':
      showToolProgress(msg.itemId, msg.message);
      break;

    case 'item_completed':
      completeItem(msg.entry);
      break;

    case 'file_changed':
      applyFileChange(msg.chatId, msg);
      if (msg.source === 'agent') {
        showFileChange(msg, runningTurnId);
      }
      break;

    case 'turn_completed':
      runningTurnId = null;
      cancelRequested = false;
      finishTurn(msg.entry);
      if (typeof msg.entry.contextPercent === 'number') {
        showContextUsage(msg.entry.contextPercent);
      }
      updateSendButtons();
      break;

    case 'report_saved':
      reportPending = false;
      if (reportOverlayEl.classList.contains('hidden')) {
        appendNotice('msg-system', 'Bugreport gespeichert. Danke!');
        break;
      }

      reportTextEl.value = '';
      reportSendButtonEl.disabled = true;
      reportErrorEl.textContent = 'Gespeichert, danke! Du kannst direkt den nächsten Bug melden.';
      reportErrorEl.classList.remove('hidden');
      reportErrorEl.classList.add('success');
      reportTextEl.focus();
      break;

    case 'error':
      handleError(msg);
      break;
  }

  if (msg.type !== 'item_delta') {
    scrollToBottom(false);
  }
}

function handleWelcome(msg) {
  connected = true;
  reconnectAttempts = 0;
  vaults = msg.vaults;
  chats = msg.chats;
  aiStatus = msg.aiStatus;
  if (msg.burnRate) {
    updateBurnRate(msg.burnRate);
  }
  if (vaults.length === 0) {
    landingInputEl.placeholder = 'Keine Dokumentation verfügbar';
    setStatus('error', 'Keine Dokumentation verfügbar. Bitte den Administrator kontaktieren.');
    renderChats();
    return;
  }

  if (!activeChatId) {
    selectedVault = defaultVault();
  }
  renderVaultSelector();
  renderChats();
  landingInputEl.disabled = false;
  landingInputEl.placeholder = buildInputPlaceholder();
  showAiStatus();
  updateSendButtons();

  var chatId = activeChatId;
  if (!chatId) {
    chatId = chatIdFromHash();
  }
  if (chatId && findChatIndex(chatId) > -1) {
    activeChatId = chatId;
    sendJson({ type: 'open_chat', chatId });
    renderChats();
    return;
  }

  if (activeChatId) {
    startNewChat();
    return;
  }
  landingInputEl.focus();
}

function defaultVault() {
  var fallbackVault = vaults[0].toolPrefix;
  for (var vaultIndex = 0; vaultIndex < vaults.length; vaultIndex++) {
    var toolPrefix = vaults[vaultIndex].toolPrefix;
    if (toolPrefix === chosenVault) {
      return toolPrefix;
    }
    if (toolPrefix === PREFERRED_VAULT) {
      fallbackVault = toolPrefix;
    }
  }
  return fallbackVault;
}

function showAiStatus() {
  if (!connected) {
    return;
  }

  if (aiStatus.state === 'ready') {
    setStatus('ready', 'Bereit');
    return;
  }

  var state = 'loading';
  if (aiStatus.state === 'error') {
    state = 'error';
  }
  setStatus(state, aiStatus.message);
}

function updateBurnRate(burnRate) {
  var level = 'ok';
  if (burnRate.remaining < 50) {
    level = 'warn';
  }
  if (burnRate.remaining <= 30) {
    level = 'low';
  }

  burnRateEl.classList.remove('hidden');
  burnRateEl.dataset.level = level;
  burnRateEl.title = burnRate.title;
  burnRateEl.querySelector('.burn-rate-fill').style.width = burnRate.remaining + '%';
  burnRateEl.querySelector('.burn-rate-label').textContent = 'übrig: ' + burnRate.remaining + '%';
}

function showContextUsage(contextPercent) {
  if (contextPercent === null) {
    contextUsageEl.classList.add('hidden');
    return;
  }

  var percent = Math.round(contextPercent);
  var level = 'ok';
  if (percent >= CONTEXT_WARN_PERCENT) {
    level = 'warn';
  }
  if (percent >= CONTEXT_FULL_PERCENT) {
    level = 'low';
  }

  contextUsageEl.classList.remove('hidden');
  contextUsageEl.dataset.level = level;
  contextUsageEl.title = 'Kontext dieses Chats zu ' + percent + ' % belegt';
  contextUsageEl.querySelector('.burn-rate-fill').style.width = percent + '%';
  contextUsageEl.querySelector('.burn-rate-label').textContent = 'Kontext: ' + percent + '%';
}

function handleChatCreated(msg) {
  replaceChat(msg.chat);
  if (!chatCreation || msg.requestId !== chatCreation.requestId) {
    renderChats();
    return;
  }

  activeChatId = msg.chat.id;
  sendJson({ type: 'open_chat', chatId: activeChatId });
  chatCreation.resolve(activeChatId);
  chatCreation = null;
  renderVaultSelector();
  renderChats();
}

function replaceChat(chat) {
  var chatIndex = findChatIndex(chat.id);
  if (chatIndex === -1) {
    chats.push(chat);
    return;
  }

  chats[chatIndex] = chat;
}

function findChatIndex(chatId) {
  for (var chatIndex = 0; chatIndex < chats.length; chatIndex++) {
    if (chats[chatIndex].id === chatId) {
      return chatIndex;
    }
  }
  return -1;
}

function renderChats() {
  chats.sort(function (left, right) {
    return Date.parse(right.lastActiveAt) - Date.parse(left.lastActiveAt);
  });
  renderChatList(chatListEl, chats, activeChatId, chatListHandlers);
}

function startNewChat() {
  closeSidebarOnMobile();
  failChatCreation();
  activeChatId = null;
  runningTurnId = null;
  cancelRequested = false;
  pendingMessages = [];
  if (vaults.length > 0) {
    selectedVault = defaultVault();
  }
  renderChat([], null);
  showContextUsage(null);
  showChatFiles(null);
  clearAttachments();
  history.replaceState(null, '', location.pathname + location.search);
  renderVaultSelector();
  landingInputEl.placeholder = buildInputPlaceholder();
  showLanding();
  renderChats();
  updateSendButtons();
  landingInputEl.focus();
}

function handleChatOpened(msg) {
  var chat = msg.chat;
  if (chat.id !== activeChatId) {
    return;
  }

  replaceChat(chat);
  runningTurnId = null;
  if (msg.live) {
    runningTurnId = msg.live.turnId;
  }
  cancelRequested = false;
  selectedVault = chat.vault;
  renderChat(msg.history, msg.live);
  var contextPercent = null;
  for (var historyIndex = 0; historyIndex < msg.history.length; historyIndex++) {
    if (typeof msg.history[historyIndex].contextPercent === 'number') {
      contextPercent = msg.history[historyIndex].contextPercent;
    }
  }
  showContextUsage(contextPercent);

  var sentMessages = pendingMessages;
  var messageLost = false;
  pendingMessages = [];
  for (var pendingIndex = 0; pendingIndex < sentMessages.length; pendingIndex++) {
    var pending = sentMessages[pendingIndex];
    if (pending.socket === ws) {
      pendingMessages.push(pending);
      addUserMessage({ id: pending.clientMessageId, text: pending.text, attachments: pending.attachments }, true);
      continue;
    }

    if (!historyHasEntry(msg.history, pending.clientMessageId)) {
      messageLost = true;
      showChatView();
      restoreMessage(pending);
      appendNotice('msg-error', 'Deine Nachricht kam wegen der unterbrochenen Verbindung nicht an. Sende sie bitte noch einmal.');
    }
  }

  showChatFiles(chat.id);
  history.replaceState(null, '', '#chat/' + encodeURIComponent(chat.id));
  renderVaultSelector();
  showAiStatus();
  if (msg.history.length > 0 || msg.live || pendingMessages.length > 0 || messageLost) {
    showChatView();
  } else {
    showLanding();
  }
  renderChats();
  updateSendButtons();
}

function historyHasEntry(history, entryId) {
  for (var entryIndex = 0; entryIndex < history.length; entryIndex++) {
    if (history[entryIndex].kind === 'user' && history[entryIndex].id === entryId) {
      return true;
    }
  }
  return false;
}

function restoreMessage(pending) {
  var pendingIndex = pendingMessages.indexOf(pending);
  if (pendingIndex > -1) {
    pendingMessages.splice(pendingIndex, 1);
  }
  removeUserMessage(pending.clientMessageId);

  var inputEl = currentInputEl();
  if (inputEl.value) {
    inputEl.value = pending.text + '\n\n' + inputEl.value;
  } else {
    inputEl.value = pending.text;
  }
  autoResize(inputEl);
  if (pending.attachments.length > 0) {
    restoreAttachments(pending.attachments);
  }
  updateSendButtons();
}

function currentInputEl() {
  if (isChat) {
    return chatInputEl;
  }
  return landingInputEl;
}

function autoResize(textarea) {
  textarea.style.height = 'auto';
  textarea.style.height = Math.min(textarea.scrollHeight, INPUT_MAX_HEIGHT_PX) + 'px';
}

function showChatView() {
  if (isChat) {
    return;
  }

  isChat = true;
  chatSpeedButtonEl.dataset.mode = landingSpeedButtonEl.dataset.mode;
  updateSpeedDisplay(chatSpeedButtonEl);
  chatInputEl.placeholder = buildInputPlaceholder();
  if (!document.startViewTransition) {
    enterChatLayout();
    return;
  }

  document.startViewTransition(enterChatLayout);
}

function enterChatLayout() {
  document.body.classList.replace('landing', 'chat');
  messagesEl.scrollTop = messagesEl.scrollHeight;
  chatInputEl.focus();
}

function updateSpeedDisplay(speedButton) {
  if (speedButton.dataset.mode === 'fast') {
    speedButton.innerHTML = SVG_LIGHTNING + '<span>Schnell</span>';
    speedButton.title = 'Schnell';
  } else {
    speedButton.innerHTML = SVG_SEARCH + '<span>Gründlich</span>';
    speedButton.title = 'Gründlich';
  }
}

function showLanding() {
  if (!isChat) {
    return;
  }

  isChat = false;
  landingSpeedButtonEl.dataset.mode = chatSpeedButtonEl.dataset.mode;
  updateSpeedDisplay(landingSpeedButtonEl);
  document.body.classList.replace('chat', 'landing');
}

function handleUserMessage(entry) {
  var pendingIndex = findPendingIndex(entry.id);
  if (pendingIndex === -1) {
    addUserMessage(entry, false);
    return;
  }

  pendingMessages.splice(pendingIndex, 1);
  confirmUserMessage(entry.id);
}

function findPendingIndex(clientMessageId) {
  for (var pendingIndex = 0; pendingIndex < pendingMessages.length; pendingIndex++) {
    if (pendingMessages[pendingIndex].clientMessageId === clientMessageId) {
      return pendingIndex;
    }
  }
  return -1;
}

function handleError(msg) {
  if (msg.source === 'report') {
    reportPending = false;
    if (reportOverlayEl.classList.contains('hidden')) {
      appendNotice('msg-error', msg.message);
      return;
    }

    reportErrorEl.textContent = msg.message;
    reportErrorEl.classList.remove('hidden', 'success');
    reportSendButtonEl.disabled = !reportTextEl.value.trim();
    return;
  }

  if (msg.chatId === activeChatId) {
    cancelRequested = false;
    updateSendButtons();
  }

  if (msg.clientMessageId) {
    var pendingIndex = findPendingIndex(msg.clientMessageId);
    if (pendingIndex > -1) {
      restoreMessage(pendingMessages[pendingIndex]);
    }
  } else if (chatCreation && msg.requestId === chatCreation.requestId) {
    failChatCreation();
  }

  if (!isChat) {
    setStatus('error', msg.message);
    return;
  }
  appendNotice('msg-error', msg.message);
}

function chatIdFromHash() {
  var hashMatch = location.hash.match(/^#chat\/(.+)$/);
  if (!hashMatch) {
    return null;
  }

  try {
    return decodeURIComponent(hashMatch[1]);
  } catch {
    return null;
  }
}

function sendJson(payload) {
  if (!ws || ws.readyState !== WebSocket.OPEN) {
    return false;
  }

  ws.send(JSON.stringify(payload));
  return true;
}

function renderVaultSelector() {
  vaultSelectorEl.textContent = '';
  vaultSelectorEl.classList.toggle('hidden', vaults.length < 2);
  for (var vaultIndex = 0; vaultIndex < vaults.length; vaultIndex++) {
    var vault = vaults[vaultIndex];
    var isActive = vault.toolPrefix === selectedVault;
    var segment = document.createElement('button');
    segment.type = 'button';
    segment.className = 'vault-segment';
    segment.classList.toggle('active', isActive);
    segment.textContent = vault.name;
    segment.title = vault.description;
    segment.dataset.toolPrefix = vault.toolPrefix;
    segment.setAttribute('role', 'tab');
    segment.setAttribute('aria-selected', String(isActive));
    segment.disabled = Boolean(activeChatId);
    segment.addEventListener('click', selectVault);
    vaultSelectorEl.appendChild(segment);
  }
}

function selectVault(event) {
  selectedVault = event.currentTarget.dataset.toolPrefix;
  chosenVault = selectedVault;
  try {
    localStorage.setItem(VAULT_STORAGE_KEY, chosenVault);
  } catch {
  }
  renderVaultSelector();
  landingInputEl.placeholder = buildInputPlaceholder();
}

function activeVault() {
  for (var vaultIndex = 0; vaultIndex < vaults.length; vaultIndex++) {
    if (vaults[vaultIndex].toolPrefix === selectedVault) {
      return vaults[vaultIndex];
    }
  }
  return null;
}

function buildInputPlaceholder() {
  var vault = activeVault();
  if (vaults.length >= 2 && vault) {
    return 'Was willst du zu ' + vault.name + ' wissen?';
  }

  return randomFrom(PLACEHOLDERS);
}

function handleInput(event) {
  var inputEl = event.currentTarget;
  autoResize(inputEl);
  updateSendButtons();
  if (inputEl.value.trim().length <= MAX_MESSAGE_LENGTH) {
    clearLengthHint();
  }
}

function clearLengthHint() {
  var hints = document.querySelectorAll('.length-hint');
  for (var hintIndex = 0; hintIndex < hints.length; hintIndex++) {
    hints[hintIndex].remove();
  }
}

function sendOnEnter(event) {
  if (event.key !== 'Enter' || event.shiftKey || event.isComposing) {
    return;
  }

  event.preventDefault();
  sendMessage();
}

function sendMessage() {
  var inputEl = currentInputEl();
  var text = inputEl.value.trim();
  if (!text || !canSend()) {
    return;
  }

  if (text.length > MAX_MESSAGE_LENGTH) {
    showLengthHint(inputEl, text.length);
    return;
  }

  clearLengthHint();
  var speedButton = landingSpeedButtonEl;
  if (isChat) {
    speedButton = chatSpeedButtonEl;
  }
  var mode = speedButton.dataset.mode;
  var pending = {
    clientMessageId: Date.now().toString(36) + Math.random().toString(36).slice(2),
    text,
    attachments: takeAttachments(),
    socket: null,
  };
  pendingMessages.push(pending);
  inputEl.value = '';
  autoResize(inputEl);
  showChatView();
  addUserMessage({ id: pending.clientMessageId, text, attachments: pending.attachments }, true);
  updateSendButtons();
  logClient('frage senden (mode=' + mode + '): ' + text.slice(0, LOG_QUESTION_MAX));

  ensureChat().then(function (chatId) {
    var attachmentPaths = [];
    for (var attachmentIndex = 0; attachmentIndex < pending.attachments.length; attachmentIndex++) {
      attachmentPaths.push(pending.attachments[attachmentIndex].path);
    }
    pending.socket = ws;
    sendJson({ type: 'message', chatId, clientMessageId: pending.clientMessageId, text, mode, attachments: attachmentPaths });
  }, function () {
    restoreMessage(pending);
  });
}

function showLengthHint(inputEl, length) {
  var inputBox = inputEl.closest('.input-box');
  var hint = inputBox.querySelector('.length-hint');
  if (!hint) {
    hint = document.createElement('div');
    hint.className = 'length-hint';
    inputBox.appendChild(hint);
  }
  hint.textContent = 'Nachricht zu lang: ' + length + ' / ' + MAX_MESSAGE_LENGTH + ' Zeichen';
}

function cancelTurn() {
  cancelRequested = true;
  sendJson({ type: 'cancel', chatId: activeChatId });
  logClient('abbrechen');
  updateSendButtons();
}

function toggleSpeed(event) {
  var speedButton = event.currentTarget;
  if (speedButton.dataset.mode === 'fast') {
    speedButton.dataset.mode = 'thorough';
  } else {
    speedButton.dataset.mode = 'fast';
  }
  updateSpeedDisplay(speedButton);
}

function closeSidebar() {
  document.body.classList.add('sidebar-animate', 'sidebar-hidden');
}

function openSidebar() {
  document.body.classList.add('sidebar-animate');
  document.body.classList.remove('sidebar-hidden');
}

function closeSidebarOnMobile() {
  if (mobileQuery.matches) {
    closeSidebar();
  }
}

function toggleTheme() {
  var theme = 'light';
  if (document.documentElement.getAttribute('data-theme') === 'light') {
    theme = 'dark';
  }

  document.documentElement.setAttribute('data-theme', theme);
  try {
    localStorage.setItem('theme', theme);
  } catch {
  }
  updateThemeButtons();
}

function openReportOverlay() {
  reportTextEl.value = '';
  reportSendButtonEl.disabled = true;
  reportPending = false;
  clearReportError();
  reportOverlayEl.classList.remove('hidden');
  reportTextEl.focus();
}

function closeReportOverlay() {
  reportPending = false;
  reportOverlayEl.classList.add('hidden');
}

function submitReport() {
  var description = reportTextEl.value.trim();
  if (!description) {
    return;
  }

  var chatContext = [];
  var messageWraps = messagesEl.querySelectorAll('.msg-wrap');
  for (var wrapIndex = 0; wrapIndex < messageWraps.length; wrapIndex++) {
    var userBubble = messageWraps[wrapIndex].querySelector('.msg-bubble');
    var aiContent = messageWraps[wrapIndex].querySelector('.msg-content');
    if (userBubble) {
      chatContext.push({ role: 'user', text: userBubble.textContent.slice(0, REPORT_CONTEXT_TEXT_MAX) });
    } else if (aiContent) {
      chatContext.push({ role: 'assistant', text: aiContent.textContent.slice(0, REPORT_CONTEXT_TEXT_MAX) });
    }
  }

  var sent = sendJson({
    type: 'report',
    description,
    chatContext: chatContext.slice(-REPORT_CONTEXT_ITEMS),
    clientLog,
    chatId: activeChatId,
  });
  if (!sent) {
    return;
  }

  clearReportError();
  reportPending = true;
  reportSendButtonEl.disabled = true;
}

function clearReportError() {
  reportErrorEl.textContent = '';
  reportErrorEl.classList.add('hidden');
  reportErrorEl.classList.remove('success');
}
