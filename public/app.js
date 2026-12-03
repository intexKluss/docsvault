import { renderMarkdown } from './markdown-renderer.js';

var TOOL_LABELS = {
  search: 'Durchsuche Dokumentation',
  read: 'Lese Dokument',
  list: 'Durchsuche Verzeichnis',
  overview: 'Lade Übersicht',
  status: 'Prüfe Status',
};

var TOOL_DONE_LABELS = {
  search: 'Dokumentation durchsucht',
  read: 'Dokument gelesen',
  list: 'Verzeichnis durchsucht',
  overview: 'Übersicht geladen',
  status: 'Status geprüft',
};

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
  'Suchst du die Nadel im Akten-Heuhaufen?',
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

var RECONNECTING_TEXT = 'Verbindung wird wiederhergestellt...';
var HLJS_LIGHT_THEME_URL = 'https://cdnjs.cloudflare.com/ajax/libs/highlight.js/11.9.0/styles/github.min.css';
var HLJS_DARK_THEME_URL = 'https://cdnjs.cloudflare.com/ajax/libs/highlight.js/11.9.0/styles/github-dark.min.css';
var STREAMING_EVENTS = { chunk: true, tool_use: true, done: true };

var CHARS_PER_TICK = 3;
var TICK_MS = 12;
var RENDER_MS = 60;
var FINISH_RETRY_MS = 50;
var FINISH_MAX_RETRIES = 200;
var RESPONSE_TIMEOUT_MS = 120000;
var MAX_RECONNECT_ATTEMPTS = 5;
var RECONNECT_BACKOFF_MS = 1000;
var STATUS_HIDE_DELAY_MS = 1500;
var COPY_FEEDBACK_MS = 1500;
var CLIENT_LOG_MAX = 200;
var CLIENT_LOG_TEXT_MAX = 500;
var LOG_EVENT_MESSAGE_MAX = 140;
var LOG_QUESTION_MAX = 80;
var REPORT_CONTEXT_ITEMS = 10;
var REPORT_CONTEXT_TEXT_MAX = 500;
var INPUT_MAX_HEIGHT_PX = 200;
var SCROLLED_UP_PX = 40;
var AT_BOTTOM_PX = 20;
var RESET_WITH_DATE_MS = 22 * 3600 * 1000;
// matches the server default of the MAX_MESSAGE_LENGTH env variable
var MAX_MESSAGE_LENGTH = 2000;

var SVG_SPINNER = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="12" cy="12" r="10"/><path d="M12 6v6l4 2"/></svg>';
var SVG_CHECK = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polyline points="20 6 9 17 4 12"/></svg>';
var SVG_CHEVRON = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polyline points="6 9 12 15 18 9"/></svg>';
var SVG_LIGHTNING = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polygon points="13 2 3 14 12 14 11 22 21 10 12 10 13 2"/></svg>';
var SVG_SEARCH = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="11" cy="11" r="8"/><line x1="21" y1="21" x2="16.65" y2="16.65"/></svg>';
var SVG_SEND = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><line x1="12" y1="19" x2="12" y2="5"/><polyline points="5 12 12 5 19 12"/></svg>';
var SVG_STOP = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><rect x="6" y="6" width="12" height="12" rx="1"/></svg>';
var SVG_COPY = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="9" y="9" width="13" height="13" rx="2"/><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"/></svg>';
var SVG_ALERT = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="10"/><line x1="12" y1="8" x2="12" y2="12"/><line x1="12" y1="16" x2="12.01" y2="16"/></svg>';
var SVG_SCROLL_DOWN = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><polyline points="6 9 12 15 18 9"/></svg>';
var SVG_SUN = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="5"/><line x1="12" y1="1" x2="12" y2="3"/><line x1="12" y1="21" x2="12" y2="23"/><line x1="4.22" y1="4.22" x2="5.64" y2="5.64"/><line x1="18.36" y1="18.36" x2="19.78" y2="19.78"/><line x1="1" y1="12" x2="3" y2="12"/><line x1="21" y1="12" x2="23" y2="12"/><line x1="4.22" y1="19.78" x2="5.64" y2="18.36"/><line x1="18.36" y1="5.64" x2="19.78" y2="4.22"/></svg>';
var SVG_MOON = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M21 12.79A9 9 0 1 1 11.21 3 7 7 0 0 0 21 12.79z"/></svg>';
var COPY_BUTTON_HTML = SVG_COPY + '<span>Kopieren</span>';

var chatEl = document.getElementById('chat');
var messagesEl = document.getElementById('messages');
var landingInputEl = document.getElementById('landing-input');
var chatInputEl = document.getElementById('chat-input');
var landingSendButtonEl = document.getElementById('landing-send');
var chatSendButtonEl = document.getElementById('chat-send');
var landingSpeedButtonEl = document.getElementById('landing-speed');
var chatSpeedButtonEl = document.getElementById('chat-speed');
var installButtonEl = document.getElementById('btn-install');
var newChatButtonEl = document.getElementById('btn-new-chat');
var reportButtonEl = document.getElementById('btn-report');
var reportOverlayEl = document.getElementById('report-overlay');
var reportTextEl = document.getElementById('report-text');
var reportSendButtonEl = document.getElementById('report-send');
var reportCancelButtonEl = document.getElementById('report-cancel');
var reportErrorEl = document.getElementById('report-error');
var sessionStatusEl = document.getElementById('session-status');
var burnEls = document.querySelectorAll('[data-burn]');
var chatThemeButtonEl = document.getElementById('btn-theme');
var landingThemeButtonEl = document.getElementById('landing-theme');
var hljsThemeEl = document.getElementById('hljs-theme');
var vaultSelectorEl = document.getElementById('vault-selector');
var vaultBadgeEl = document.getElementById('vault-badge');
var vaultBadgeNameEl = vaultBadgeEl.querySelector('.vault-badge-name');
var scrollButtonEl = document.createElement('button');

var ws = null;
var isChat = false;
var sessionReady = false;
var currentAiMsg = null;
var currentAiText = '';
var isProcessing = false;
var cancelled = false;
var messageId = 0;
var vaults = [];
var activeVaultPrefix = null;
var vaultLocked = false;
var sessionStatusHideTimer = null;
var textBuffer = '';
var typewriterTimer = null;
var lastRenderTs = 0;
var reloading = false;
var reconnectAttempts = 0;
var reconnectTimer = null;
var reconnectNoticeEl = null;
var responseTimeoutTimer = null;
var responseStartTs = 0;
var reportPending = false;
var userScrolledUp = false;
var clientLog = [];
var apiToken = '';
try {
  apiToken = sessionStorage.getItem('docsvaultToken') || '';
} catch {
}

marked.setOptions({ gfm: true, breaks: true });

scrollButtonEl.className = 'scroll-to-bottom hidden';
scrollButtonEl.innerHTML = SVG_SCROLL_DOWN;
chatEl.appendChild(scrollButtonEl);

updateThemeButtons();
fetch('/api/vaults?token=' + encodeURIComponent(apiToken)).then(function (response) {
  if (response.status !== 401) {
    connect();
    return;
  }

  var enteredToken = prompt('Der Server verlangt einen API Token.');
  if (!enteredToken) {
    setSessionStatus('error', '', 'Ohne API Token ist der Chat gesperrt. Lade die Seite neu, um ihn einzugeben.');
    return;
  }

  try {
    sessionStorage.setItem('docsvaultToken', enteredToken.trim());
  } catch {
  }
  location.reload();
});

landingInputEl.addEventListener('input', function () {
  autoResize(landingInputEl);
  landingSendButtonEl.disabled = !sessionReady || !landingInputEl.value.trim();
  if (landingInputEl.value.trim().length <= MAX_MESSAGE_LENGTH) {
    clearLengthHint();
  }
});

chatInputEl.addEventListener('input', function () {
  autoResize(chatInputEl);
  chatSendButtonEl.disabled = !chatInputEl.value.trim();
  if (chatInputEl.value.trim().length <= MAX_MESSAGE_LENGTH) {
    clearLengthHint();
  }
});

landingInputEl.addEventListener('keydown', sendOnEnter);
chatInputEl.addEventListener('keydown', sendOnEnter);
landingSpeedButtonEl.addEventListener('click', toggleSpeed);
chatSpeedButtonEl.addEventListener('click', toggleSpeed);

landingSendButtonEl.addEventListener('click', function () {
  sendMessage(landingInputEl.value);
});

chatSendButtonEl.addEventListener('click', function () {
  if (isProcessing) {
    cancelRequest();
  } else {
    sendMessage(chatInputEl.value);
  }
});

installButtonEl.addEventListener('click', function () {
  window.open('/help/', '_blank');
});

newChatButtonEl.addEventListener('click', function () {
  reloading = true;
  location.reload();
});

chatThemeButtonEl.addEventListener('click', toggleTheme);
landingThemeButtonEl.addEventListener('click', toggleTheme);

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

messagesEl.addEventListener('click', copyCodeBlock);

messagesEl.addEventListener('wheel', function (event) {
  if (event.deltaY < 0) {
    userScrolledUp = true;
    updateScrollButton();
  }
}, { passive: true });

messagesEl.addEventListener('touchmove', function () {
  if (distanceFromBottom() > SCROLLED_UP_PX) {
    userScrolledUp = true;
    updateScrollButton();
  }
}, { passive: true });

messagesEl.addEventListener('scroll', function () {
  if (distanceFromBottom() < AT_BOTTOM_PX && userScrolledUp) {
    userScrolledUp = false;
    updateScrollButton();
  }
});

scrollButtonEl.addEventListener('click', function () {
  scrollToBottom(true);
});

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

function connect() {
  var protocol = 'ws:';
  if (location.protocol === 'https:') {
    protocol = 'wss:';
  }
  var socket = new WebSocket(protocol + '//' + location.host + '/?token=' + encodeURIComponent(apiToken));
  ws = socket;

  socket.onmessage = function (event) {
    handleEvent(JSON.parse(event.data));
  };

  socket.onopen = function () {
    reconnectAttempts = 0;
    logClient('ws open');
  };

  socket.onclose = function () {
    if (socket !== ws || reloading) {
      logClient('ws close (gewollt)');
      return;
    }

    logClient('ws close (unerwartet)');
    finalizeActiveResponse();
    setInputEnabled(false);
    if (reportPending) {
      reportPending = false;
      reportErrorEl.textContent = 'Die Verbindung wurde unterbrochen. Bitte sende den Bug-Report erneut.';
      reportErrorEl.classList.remove('hidden', 'success');
      reportSendButtonEl.disabled = !reportTextEl.value.trim();
    }
    attemptReconnect();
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
  // after a cancel only drop streaming events, the session_ready of the new socket must get through
  if (cancelled && STREAMING_EVENTS[msg.type]) {
    return;
  }

  if (msg.type !== 'chunk') {
    var logLine = 'event ' + msg.type;
    if (msg.tool) {
      logLine += ' ' + msg.tool + '/' + msg.status;
    }
    if (msg.message) {
      logLine += ' ' + msg.message.slice(0, LOG_EVENT_MESSAGE_MAX);
    }
    logClient(logLine);
  }

  switch (msg.type) {
    case 'vaults':
      handleVaultsList(msg.list);
      break;

    case 'session_init':
      markSessionNotReady();
      setSessionStatus('loading', SVG_SPINNER, randomFrom(INIT_MESSAGES));
      break;

    case 'session_ready':
      // a quick vault switch can still deliver the session_ready of the previous warm-up
      if (msg.toolPrefix !== activeVaultPrefix) {
        break;
      }

      sessionReady = true;
      cancelled = false;
      reconnectAttempts = 0;
      if (reconnectNoticeEl) {
        reconnectNoticeEl.remove();
        reconnectNoticeEl = null;
      }
      if (isChat) {
        setInputEnabled(true);
      }

      setSessionStatus('ready', SVG_CHECK, 'Bereit');
      sessionStatusHideTimer = setTimeout(function () {
        sessionStatusEl.classList.add('hidden');
      }, STATUS_HIDE_DELAY_MS);
      landingInputEl.disabled = false;
      landingInputEl.placeholder = buildInputPlaceholder();
      landingInputEl.focus();
      break;

    case 'chunk':
    case 'tool_use':
      if (!currentAiMsg) {
        currentAiMsg = appendAiMessage();
        currentAiText = '';
      }
      var thinkingIndicator = currentAiMsg.querySelector('.thinking-indicator');
      if (thinkingIndicator) {
        thinkingIndicator.remove();
      }
      startResponseTimeout();

      if (msg.type === 'tool_use') {
        handleToolUse(msg);
        scrollToBottom();
        break;
      }

      textBuffer += msg.content;
      if (!typewriterTimer) {
        typewriterTimer = setInterval(typewriterTick, TICK_MS);
      }
      break;

    case 'done':
      clearTimeout(responseTimeoutTimer);
      var elapsedSeconds = ((Date.now() - responseStartTs) / 1000).toFixed(1);
      finishResponse(messageId, elapsedSeconds, 0);
      break;

    case 'burn_rate':
      updateBurnRate(msg);
      break;

    case 'report_saved':
      reportPending = false;
      if (reportOverlayEl.classList.contains('hidden')) {
        appendNotice('msg-system', 'Bug-Report gespeichert. Danke!');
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
      if (msg.source === 'report') {
        reportPending = false;
        if (reportOverlayEl.classList.contains('hidden')) {
          appendNotice('msg-error', msg.message);
          break;
        }

        reportErrorEl.textContent = msg.message;
        reportErrorEl.classList.remove('hidden', 'success');
        reportSendButtonEl.disabled = !reportTextEl.value.trim();
        break;
      }

      if (!isChat) {
        markSessionNotReady();
        setSessionStatus('error', '', msg.message);
        break;
      }

      finalizeActiveResponse();
      if (msg.kind === 'limit') {
        var limitBox = appendNotice('msg-limit', '');
        limitBox.innerHTML = SVG_ALERT + '<span></span>';
        limitBox.querySelector('span').textContent = msg.message;
      } else {
        appendNotice('msg-error', msg.message);
      }
      setInputEnabled(true);
      break;
  }
}

function handleVaultsList(vaultSummaries) {
  vaults = vaultSummaries;
  if (vaults.length === 0) {
    vaultSelectorEl.classList.add('hidden');
    landingInputEl.placeholder = 'Keine Dokumentation verfügbar';
    setSessionStatus('error', '', 'Keine Dokumentation verfügbar. Bitte den Administrator kontaktieren.');
    return;
  }

  if (!activeVault()) {
    activeVaultPrefix = vaults[0].toolPrefix;
  }

  if (vaults.length >= 2) {
    renderVaultSelector();
    vaultSelectorEl.classList.remove('hidden');
    sendSelectVault(activeVaultPrefix);
  } else {
    vaultSelectorEl.classList.add('hidden');
  }
  updateVaultBadge();
  landingInputEl.placeholder = randomFrom(INIT_MESSAGES);
}

function activeVault() {
  for (var vaultIndex = 0; vaultIndex < vaults.length; vaultIndex++) {
    if (vaults[vaultIndex].toolPrefix === activeVaultPrefix) {
      return vaults[vaultIndex];
    }
  }
  return null;
}

function renderVaultSelector() {
  vaultSelectorEl.innerHTML = '';
  for (var vaultIndex = 0; vaultIndex < vaults.length; vaultIndex++) {
    var vault = vaults[vaultIndex];
    var isActive = vault.toolPrefix === activeVaultPrefix;
    var segment = document.createElement('button');
    segment.type = 'button';
    segment.className = 'vault-segment';
    segment.classList.toggle('active', isActive);
    segment.textContent = vault.name;
    segment.title = vault.description;
    segment.dataset.toolPrefix = vault.toolPrefix;
    segment.setAttribute('role', 'tab');
    segment.setAttribute('aria-selected', String(isActive));
    segment.disabled = vaultLocked;
    segment.addEventListener('click', selectVault);
    vaultSelectorEl.appendChild(segment);
  }
}

function selectVault(event) {
  var toolPrefix = event.currentTarget.dataset.toolPrefix;
  if (toolPrefix === activeVaultPrefix && sessionReady) {
    return;
  }

  activeVaultPrefix = toolPrefix;
  var segments = vaultSelectorEl.querySelectorAll('.vault-segment');
  for (var segmentIndex = 0; segmentIndex < segments.length; segmentIndex++) {
    var isActive = segments[segmentIndex].dataset.toolPrefix === toolPrefix;
    segments[segmentIndex].classList.toggle('active', isActive);
    segments[segmentIndex].setAttribute('aria-selected', String(isActive));
  }
  updateVaultBadge();

  markSessionNotReady();
  setSessionStatus('loading', SVG_SPINNER, 'Wird auf ' + activeVault().name + ' umgestellt...');
  sendSelectVault(toolPrefix);
}

function sendSelectVault(toolPrefix) {
  if (ws.readyState !== ws.OPEN) {
    return;
  }

  ws.send(JSON.stringify({ type: 'select_vault', toolPrefix }));
}

function updateVaultBadge() {
  if (vaults.length < 2) {
    vaultBadgeEl.classList.add('hidden');
    return;
  }

  vaultBadgeNameEl.textContent = activeVault().name;
  vaultBadgeEl.classList.remove('hidden');
}

function markSessionNotReady() {
  sessionReady = false;
  landingInputEl.disabled = true;
  landingSendButtonEl.disabled = true;
}

function setSessionStatus(state, iconSvg, text) {
  clearTimeout(sessionStatusHideTimer);
  sessionStatusEl.classList.remove('loading', 'hidden', 'ready', 'error');
  sessionStatusEl.classList.add(state);
  sessionStatusEl.innerHTML = iconSvg;

  // never via innerHTML, the text can contain vault names from the server
  var statusText = document.createElement('span');
  statusText.textContent = text;
  sessionStatusEl.appendChild(statusText);
}

function randomFrom(items) {
  return items[Math.floor(Math.random() * items.length)];
}

function buildInputPlaceholder() {
  if (vaults.length >= 2) {
    return 'Was willst du zu ' + activeVault().name + ' wissen?';
  }

  return randomFrom(PLACEHOLDERS);
}

function appendAiMessage() {
  var aiMessage = document.createElement('div');
  aiMessage.className = 'msg-wrap msg-ai';
  aiMessage.innerHTML = '<div class="thinking-indicator">'
    + '<span class="thinking-dots"><span></span><span></span><span></span></span>'
    + '<span class="thinking-label">Antwort wird vorbereitet...</span>'
    + '</div>'
    + '<div class="msg-content"></div>';
  messagesEl.appendChild(aiMessage);
  return aiMessage;
}

function startResponseTimeout() {
  clearTimeout(responseTimeoutTimer);
  responseTimeoutTimer = setTimeout(function () {
    if (!isProcessing) {
      return;
    }

    finalizeActiveResponse();
    appendNotice('msg-error', 'Die Antwort hat zu lange gedauert. Bitte versuche es erneut.');
    setInputEnabled(true);
  }, RESPONSE_TIMEOUT_MS);
}

function handleToolUse(msg) {
  var block = getToolBlock(currentAiMsg);
  var details = block.querySelector('.tool-block-details');
  if (msg.status === 'running') {
    var runningItem = document.createElement('div');
    runningItem.className = 'tool-detail running';
    runningItem.dataset.tool = msg.tool;
    runningItem.innerHTML = SVG_SPINNER + '<span>' + toolLabel(msg.tool, TOOL_LABELS, 'Verarbeite Anfrage') + '...</span>';
    details.appendChild(runningItem);
    return;
  }

  var runningItems = details.querySelectorAll('.tool-detail.running[data-tool="' + CSS.escape(msg.tool) + '"]');
  var finishedItem = runningItems[runningItems.length - 1];
  if (finishedItem) {
    finishedItem.className = 'tool-detail done';
    finishedItem.innerHTML = SVG_CHECK + '<span>' + toolLabel(msg.tool, TOOL_DONE_LABELS, 'Anfrage verarbeitet') + '</span>';
  }

  if (details.querySelector('.tool-detail.running')) {
    var doneCount = details.querySelectorAll('.tool-detail.done').length;
    block.querySelector('.tool-block-label').textContent = 'Doku wird durchsucht... (' + doneCount + ' abgeschlossen)';
  }
}

function getToolBlock(aiMessage) {
  var block = aiMessage.querySelector('.tool-block');
  if (block) {
    return block;
  }

  block = document.createElement('div');
  block.className = 'tool-block';
  block.innerHTML = '<div class="tool-block-header">' + SVG_SPINNER
    + '<span class="tool-block-label">Doku wird durchsucht...</span>'
    + '<span class="tool-block-chevron">' + SVG_CHEVRON + '</span>'
    + '</div>'
    + '<div class="tool-block-details"></div>';
  block.querySelector('.tool-block-header').addEventListener('click', function () {
    block.classList.toggle('expanded');
  });
  aiMessage.insertBefore(block, aiMessage.querySelector('.msg-content'));
  return block;
}

function toolLabel(toolName, labels, fallback) {
  var suffixMatch = toolName.match(/_(search|read|list|overview|status)$/);
  if (!suffixMatch) {
    return fallback;
  }

  return labels[suffixMatch[1]];
}

function typewriterTick() {
  if (textBuffer.length === 0) {
    clearInterval(typewriterTimer);
    typewriterTimer = null;
    return;
  }

  currentAiText += textBuffer.slice(0, CHARS_PER_TICK);
  textBuffer = textBuffer.slice(CHARS_PER_TICK);
  if (Date.now() - lastRenderTs >= RENDER_MS) {
    renderAiContent();
    scrollToBottom();
  }
}

function renderAiContent() {
  var content = currentAiMsg.querySelector('.msg-content');
  content.innerHTML = renderMarkdown(currentAiText, marked, DOMPurify);

  var fenceCount = currentAiText.split('```').length - 1;
  decorateCodeBlocks(content, fenceCount % 2 === 1);
  lastRenderTs = Date.now();
}

function decorateCodeBlocks(container, skipLastBlock) {
  var preBlocks = container.querySelectorAll('pre');
  for (var blockIndex = 0; blockIndex < preBlocks.length; blockIndex++) {
    if (skipLastBlock && blockIndex === preBlocks.length - 1) {
      continue;
    }

    var pre = preBlocks[blockIndex];
    var code = pre.querySelector('code');
    if (window.hljs && code.dataset.highlighted !== 'yes') {
      hljs.highlightElement(code);
    }

    var nextElement = pre.nextElementSibling;
    if (nextElement && nextElement.classList.contains('code-copy-btn')) {
      continue;
    }

    var copyButton = document.createElement('button');
    copyButton.className = 'code-copy-btn';
    copyButton.type = 'button';
    copyButton.setAttribute('aria-label', 'Code kopieren');
    copyButton.innerHTML = COPY_BUTTON_HTML;
    pre.insertAdjacentElement('afterend', copyButton);
  }
}

function finishResponse(finishedMessageId, elapsedSeconds, retryCount) {
  if (finishedMessageId !== messageId) {
    return;
  }

  var stillTyping = textBuffer.length > 0 || typewriterTimer;
  if (stillTyping && retryCount < FINISH_MAX_RETRIES) {
    setTimeout(function () {
      finishResponse(finishedMessageId, elapsedSeconds, retryCount + 1);
    }, FINISH_RETRY_MS);
    return;
  }

  flushTypewriter();
  if (currentAiMsg) {
    if (!currentAiText && !currentAiMsg.querySelector('.tool-block')) {
      currentAiMsg.remove();
    } else {
      finalizeToolBlock(currentAiMsg);
      decorateCodeBlocks(currentAiMsg);
      var meta = document.createElement('div');
      meta.className = 'msg-meta';
      meta.textContent = elapsedSeconds + 's';
      currentAiMsg.appendChild(meta);
    }
  }

  currentAiMsg = null;
  currentAiText = '';
  setInputEnabled(true);
}

function flushTypewriter() {
  clearInterval(typewriterTimer);
  typewriterTimer = null;
  currentAiText += textBuffer;
  textBuffer = '';

  // render even with an empty buffer, the throttle may have skipped the latest state
  if (currentAiText) {
    renderAiContent();
    scrollToBottom();
  }
}

function finalizeToolBlock(aiMessage) {
  var block = aiMessage.querySelector('.tool-block');
  if (!block) {
    return;
  }

  var doneCount = block.querySelectorAll('.tool-detail.done').length;
  block.classList.add('finished');
  block.querySelector('.tool-block-label').textContent = doneCount + ' Quellen durchsucht';
  block.querySelector('.tool-block-header svg').outerHTML = SVG_CHECK;
}

function setInputEnabled(enabled) {
  isProcessing = !enabled;
  chatInputEl.disabled = !enabled;
  if (!enabled) {
    chatSendButtonEl.innerHTML = SVG_STOP;
    chatSendButtonEl.classList.add('stop-btn');
    chatSendButtonEl.disabled = false;
    return;
  }

  chatSendButtonEl.innerHTML = SVG_SEND;
  chatSendButtonEl.classList.remove('stop-btn');
  chatSendButtonEl.disabled = !chatInputEl.value.trim();
  if (isChat) {
    chatInputEl.focus();
  }
}

function updateBurnRate(burnRate) {
  var remaining = burnRate.binding.remainingPercent;
  var color = burnColor(remaining);
  var label = 'übrig: ' + Math.round(remaining) + '%';

  var title = '';
  if (burnRate.planType) {
    title = 'KI-Kontingent (' + burnRate.planType + ')';
  }
  var usageWindows = [burnRate.primary, burnRate.secondary];
  for (var windowIndex = 0; windowIndex < usageWindows.length; windowIndex++) {
    var usageWindow = usageWindows[windowIndex];
    if (!usageWindow) {
      continue;
    }

    if (title) {
      title += '\n';
    }
    title += burnWindowName(usageWindow.windowMinutes) + ': ' + Math.round(usageWindow.remainingPercent) + '% frei';
    if (usageWindow.resetsAt) {
      title += ', Reset ' + formatBurnReset(usageWindow.resetsAt);
    }
  }

  for (var burnIndex = 0; burnIndex < burnEls.length; burnIndex++) {
    var burnEl = burnEls[burnIndex];
    burnEl.classList.remove('hidden');
    burnEl.style.setProperty('--burn', color);
    burnEl.setAttribute('title', title);
    burnEl.querySelector('.burn-rate-fill').style.width = remaining + '%';
    burnEl.querySelector('.burn-rate-label').textContent = label;
  }
}

function burnColor(remaining) {
  var blue = [79, 143, 247];
  var amber = [230, 160, 40];
  var red = [222, 70, 66];
  var rgb;
  if (remaining >= 50) {
    rgb = blue;
  } else if (remaining <= 30) {
    rgb = red;
  } else if (remaining >= 42) {
    rgb = mixColor(blue, amber, (50 - remaining) / 8);
  } else {
    rgb = mixColor(amber, red, (42 - remaining) / 12);
  }
  return 'rgb(' + rgb[0] + ',' + rgb[1] + ',' + rgb[2] + ')';
}

function mixColor(from, to, ratio) {
  return [
    Math.round(from[0] + (to[0] - from[0]) * ratio),
    Math.round(from[1] + (to[1] - from[1]) * ratio),
    Math.round(from[2] + (to[2] - from[2]) * ratio),
  ];
}

function burnWindowName(minutes) {
  if (minutes === 300) {
    return '5h';
  }

  if (minutes === 10080) {
    return 'Woche';
  }

  if (minutes > 0) {
    return Math.round(minutes / 60) + 'h';
  }

  return 'Fenster';
}

function formatBurnReset(seconds) {
  var resetDate = new Date(seconds * 1000);
  var time = resetDate.toLocaleTimeString('de-DE', { hour: '2-digit', minute: '2-digit' });
  if (resetDate.getTime() - Date.now() > RESET_WITH_DATE_MS) {
    return resetDate.toLocaleDateString('de-DE', { day: '2-digit', month: '2-digit' }) + ' ' + time;
  }

  return time;
}

function appendNotice(className, text, wrapClass = 'msg-wrap') {
  var wrap = document.createElement('div');
  wrap.className = wrapClass;
  var box = document.createElement('div');
  box.className = className;
  box.textContent = text;
  wrap.appendChild(box);
  messagesEl.appendChild(wrap);
  scrollToBottom();
  return box;
}

function finalizeActiveResponse() {
  clearTimeout(responseTimeoutTimer);
  flushTypewriter();
  if (currentAiMsg) {
    var runningItems = currentAiMsg.querySelectorAll('.tool-detail.running');
    for (var itemIndex = 0; itemIndex < runningItems.length; itemIndex++) {
      runningItems[itemIndex].className = 'tool-detail done';
      runningItems[itemIndex].innerHTML = SVG_CHECK + '<span>Abgebrochen</span>';
    }

    finalizeToolBlock(currentAiMsg);
    if (currentAiText) {
      decorateCodeBlocks(currentAiMsg);
    } else if (!currentAiMsg.querySelector('.tool-block')) {
      currentAiMsg.remove();
    }
  }

  currentAiMsg = null;
  currentAiText = '';
}

function attemptReconnect() {
  if (reconnectTimer) {
    return;
  }

  if (reconnectAttempts >= MAX_RECONNECT_ATTEMPTS) {
    if (isChat) {
      appendNotice('msg-error', 'Die Verbindung wurde unterbrochen. Lade die Seite einfach neu.');
    }
    return;
  }

  reconnectAttempts++;
  if (isChat) {
    if (!reconnectNoticeEl) {
      reconnectNoticeEl = appendNotice('msg-system reconnecting', RECONNECTING_TEXT).parentNode;
    }
  } else {
    setSessionStatus('loading', SVG_SPINNER, RECONNECTING_TEXT);
  }

  reconnectTimer = setTimeout(function () {
    reconnectTimer = null;
    connect();
  }, reconnectAttempts * RECONNECT_BACKOFF_MS);
}

function scrollToBottom(force) {
  if (!force && userScrolledUp) {
    return;
  }

  requestAnimationFrame(function () {
    messagesEl.scrollTo({ top: messagesEl.scrollHeight, behavior: force ? 'smooth' : 'auto' });
    userScrolledUp = false;
    updateScrollButton();
  });
}

function updateScrollButton() {
  scrollButtonEl.classList.toggle('hidden', !userScrolledUp || !isChat);
}

function autoResize(textarea) {
  textarea.style.height = 'auto';
  textarea.style.height = Math.min(textarea.scrollHeight, INPUT_MAX_HEIGHT_PX) + 'px';
}

function clearLengthHint() {
  var hints = document.querySelectorAll('.length-hint');
  for (var hintIndex = 0; hintIndex < hints.length; hintIndex++) {
    hints[hintIndex].remove();
  }
}

function sendOnEnter(event) {
  if (event.key !== 'Enter' || event.shiftKey) {
    return;
  }

  event.preventDefault();
  sendMessage(event.currentTarget.value);
}

function sendMessage(text) {
  var question = text.trim();
  if (!question || ws.readyState !== ws.OPEN || !sessionReady) {
    return;
  }

  if (question.length > MAX_MESSAGE_LENGTH) {
    showLengthHint(question.length);
    return;
  }

  clearLengthHint();
  if (!isChat) {
    switchToChat();
  }
  lockVaultSelector();
  appendNotice('msg-bubble', question, 'msg-wrap msg-user');

  var mode = chatSpeedButtonEl.dataset.mode;
  responseStartTs = Date.now();
  logClient('frage senden (mode=' + mode + '): ' + question.slice(0, LOG_QUESTION_MAX));
  ws.send(JSON.stringify({ type: 'message', content: question, mode }));

  messageId++;
  currentAiMsg = appendAiMessage();
  currentAiText = '';
  startResponseTimeout();
  userScrolledUp = false;
  scrollToBottom();

  setInputEnabled(false);
  chatInputEl.value = '';
  autoResize(chatInputEl);
}

function showLengthHint(length) {
  var input = isChat ? chatInputEl : landingInputEl;
  var inputBox = input.closest('.input-box');
  var hint = inputBox.querySelector('.length-hint');
  if (!hint) {
    hint = document.createElement('div');
    hint.className = 'length-hint';
    inputBox.appendChild(hint);
  }
  hint.textContent = 'Nachricht zu lang: ' + length + ' / ' + MAX_MESSAGE_LENGTH + ' Zeichen';
}

function switchToChat() {
  isChat = true;
  document.body.classList.remove('landing');
  document.body.classList.add('chat');
  chatSpeedButtonEl.dataset.mode = landingSpeedButtonEl.dataset.mode;
  updateSpeedDisplay(chatSpeedButtonEl);
  if (vaults.length >= 2) {
    chatInputEl.placeholder = buildInputPlaceholder();
  }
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

function lockVaultSelector() {
  vaultLocked = true;
  var segments = vaultSelectorEl.querySelectorAll('.vault-segment');
  for (var segmentIndex = 0; segmentIndex < segments.length; segmentIndex++) {
    segments[segmentIndex].disabled = true;
  }
}

function cancelRequest() {
  cancelled = true;
  messageId++;
  finalizeActiveResponse();
  clearTimeout(reconnectTimer);
  reconnectTimer = null;
  ws.close();
  sessionReady = false;
  connect();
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

function toggleTheme() {
  var theme = 'light';
  var highlightStylesheet = HLJS_LIGHT_THEME_URL;
  if (document.documentElement.getAttribute('data-theme') === 'light') {
    theme = 'dark';
    highlightStylesheet = HLJS_DARK_THEME_URL;
  }

  document.documentElement.setAttribute('data-theme', theme);
  localStorage.setItem('theme', theme);
  hljsThemeEl.href = highlightStylesheet;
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
  if (!description || ws.readyState !== ws.OPEN) {
    return;
  }

  clearReportError();
  var chatContext = [];
  var messageWraps = messagesEl.querySelectorAll('.msg-wrap');
  for (var wrapIndex = 0; wrapIndex < messageWraps.length; wrapIndex++) {
    var userBubble = messageWraps[wrapIndex].querySelector('.msg-bubble');
    var aiContent = messageWraps[wrapIndex].querySelector('.msg-content');
    if (userBubble) {
      chatContext.push({ role: 'user', text: userBubble.textContent });
    } else if (aiContent) {
      chatContext.push({ role: 'assistant', text: aiContent.textContent.slice(0, REPORT_CONTEXT_TEXT_MAX) });
    }
  }

  reportPending = true;
  ws.send(JSON.stringify({
    type: 'report',
    description,
    chatContext: chatContext.slice(-REPORT_CONTEXT_ITEMS),
    clientLog,
  }));
  reportSendButtonEl.disabled = true;
}

function clearReportError() {
  reportErrorEl.textContent = '';
  reportErrorEl.classList.add('hidden');
  reportErrorEl.classList.remove('success');
}

function copyCodeBlock(event) {
  var copyButton = event.target.closest('.code-copy-btn');
  if (!copyButton) {
    return;
  }

  var code = copyButton.previousElementSibling.querySelector('code').textContent;
  if (!navigator.clipboard) {
    showCopyResult(copyButton, fallbackCopy(code));
    return;
  }

  navigator.clipboard.writeText(code).then(function () {
    showCopyResult(copyButton, true);
  }, function () {
    showCopyResult(copyButton, fallbackCopy(code));
  });
}

function showCopyResult(copyButton, copied) {
  copyButton.classList.remove('copied', 'failed');
  if (copied) {
    copyButton.classList.add('copied');
    copyButton.innerHTML = SVG_CHECK + '<span>Kopiert</span>';
  } else {
    copyButton.classList.add('failed');
    copyButton.innerHTML = SVG_COPY + '<span>Fehler</span>';
  }

  setTimeout(function () {
    copyButton.classList.remove('copied', 'failed');
    copyButton.innerHTML = COPY_BUTTON_HTML;
  }, COPY_FEEDBACK_MS);
}

// navigator.clipboard is missing outside a secure context, such as http on an ip address
function fallbackCopy(text) {
  var textarea = document.createElement('textarea');
  textarea.value = text;
  textarea.style.position = 'fixed';
  textarea.style.opacity = '0';
  document.body.appendChild(textarea);
  try {
    textarea.select();
    return document.execCommand('copy');
  } catch {
    return false;
  } finally {
    document.body.removeChild(textarea);
  }
}

function distanceFromBottom() {
  return messagesEl.scrollHeight - messagesEl.scrollTop - messagesEl.clientHeight;
}
