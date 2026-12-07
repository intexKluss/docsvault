import { renderMarkdown } from './markdownRenderer.js';
import { SVG_ALERT, SVG_BOOK, SVG_CHECK, SVG_CHEVRON, SVG_CLOSE, SVG_COPY, SVG_FILE, SVG_SCROLL_DOWN, SVG_SPINNER } from './icons.js';

var TOOL_LABELS = {
  search: 'Durchsuche Doku',
  read: 'Lese',
  list: 'Durchsuche Verzeichnis',
  overview: 'Lade Übersicht',
  workspace_list: 'Lese Arbeitsordner',
  workspace_read: 'Lese Datei',
  workspace_write: 'Schreibe Datei',
  workspace_delete: 'Lösche Datei',
  docsvault_check: 'Prüfe Code',
  docsvault_skill: 'Lese Skill',
};

var TOOL_DONE_LABELS = {
  search: 'Doku durchsucht',
  read: 'Gelesen',
  list: 'Verzeichnis durchsucht',
  overview: 'Übersicht geladen',
  workspace_list: 'Arbeitsordner gelesen',
  workspace_read: 'Datei gelesen',
  workspace_write: 'Datei geschrieben',
  workspace_delete: 'Datei gelöscht',
  docsvault_check: 'Code geprüft',
  docsvault_skill: 'Skill gelesen',
};

var VAULT_TOOL_LABELS = {
  search: 'Suche in ',
  read: 'Lese in ',
  list: 'Lade Verzeichnis von ',
  overview: 'Lade Übersicht von ',
};

var VAULT_TOOL_DONE_LABELS = {
  search: 'Suche in ',
  read: 'Gelesen in ',
  list: 'Verzeichnis von ',
  overview: 'Übersicht von ',
};

var FILE_CHANGE_LABELS = {
  created: 'erstellt',
  updated: 'geändert',
  deleted: 'gelöscht',
};

var COMPACTION_RUNNING_TEXT = 'Der Chat wird zusammengefasst, damit Platz für mehr bleibt...';
var COMPACTION_DONE_TEXT = 'Ältere Teile des Chats wurden zusammengefasst.';
var OPEN_DIFF_MAX_LINES = 40;
var SCROLLED_UP_PX = 40;
var AT_BOTTOM_PX = 20;
var COPY_FEEDBACK_MS = 1500;
var THOUGHT_TITLE_PATTERN = /^\*\*(.+?)\*\*/;

var COPY_BUTTON_HTML = SVG_COPY + '<span>Kopieren</span>';
var THINKING_HTML = '<div class="thinking-indicator">'
  + '<span class="thinking-dots"><span></span><span></span><span></span></span>'
  + '<span class="thinking-label">Antwort wird vorbereitet...</span>'
  + '</div>';
var TOOL_STATUS_ICONS = {
  inProgress: SVG_SPINNER,
  completed: SVG_CHECK,
  failed: SVG_CLOSE,
};

var messagesEl = null;
var scrollButtonEl = null;
var currentAiBlock = null;
var liveItems = {};
var dirtyItemIds = [];
var renderFrame = 0;
var userScrolledUp = false;
var vaultNames = {};

export function initTurnView(messagesElement) {
  messagesEl = messagesElement;
  marked.setOptions({ gfm: true, breaks: true });

  scrollButtonEl = document.createElement('button');
  scrollButtonEl.type = 'button';
  scrollButtonEl.className = 'scroll-to-bottom faded';
  scrollButtonEl.title = 'Nach unten';
  scrollButtonEl.setAttribute('aria-label', 'Nach unten');
  scrollButtonEl.innerHTML = SVG_SCROLL_DOWN;
  messagesEl.parentNode.appendChild(scrollButtonEl);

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
}

export function setVaults(vaults) {
  vaultNames = {};
  for (var vaultIndex = 0; vaultIndex < vaults.length; vaultIndex++) {
    vaultNames[vaults[vaultIndex].toolPrefix] = vaults[vaultIndex].name;
  }
}

export function renderChat(history, live) {
  cancelAnimationFrame(renderFrame);
  renderFrame = 0;
  messagesEl.textContent = '';
  currentAiBlock = null;
  liveItems = {};
  dirtyItemIds = [];

  for (var entryIndex = 0; entryIndex < history.length; entryIndex++) {
    var entry = history[entryIndex];
    if (entry.kind === 'user') {
      currentAiBlock = null;
      appendUserBubble(entry, false);
      continue;
    }

    if (entry.kind === 'fileChange') {
      showFileChange(entry, entry.turnId);
      continue;
    }

    if (entry.kind === 'turnEnd') {
      finishTurn(entry);
      continue;
    }

    completeItem(entry);
  }

  if (live) {
    startTurn(live.turnId);
    for (var itemIndex = 0; itemIndex < live.items.length; itemIndex++) {
      startItem(live.items[itemIndex]);
    }
  }

  userScrolledUp = false;
  messagesEl.scrollTop = messagesEl.scrollHeight;
  updateScrollButton();
}

export function addUserMessage(entry, pending) {
  var waitingBlock = null;
  if (currentAiBlock && currentAiBlock.querySelector('.thinking-indicator')) {
    waitingBlock = currentAiBlock;
  }

  appendUserBubble(entry, pending);
  if (waitingBlock) {
    messagesEl.appendChild(waitingBlock);
  } else {
    currentAiBlock = createAiBlock(null);
    currentAiBlock.innerHTML = THINKING_HTML;
  }
  scrollToBottom(true);
}

export function confirmUserMessage(messageId) {
  var userWrap = messagesEl.querySelector('.msg-user[data-message-id="' + CSS.escape(messageId) + '"]');
  if (userWrap) {
    userWrap.classList.remove('pending');
  }
}

export function removeUserMessage(messageId) {
  var userWrap = messagesEl.querySelector('.msg-user[data-message-id="' + CSS.escape(messageId) + '"]');
  if (!userWrap) {
    return;
  }

  var placeholder = userWrap.nextElementSibling;
  if (placeholder && placeholder === currentAiBlock && !placeholder.dataset.turnId && placeholder.querySelector('.thinking-indicator')) {
    placeholder.remove();
    currentAiBlock = null;
  }

  var previousEl = userWrap.previousElementSibling;
  if (!currentAiBlock && previousEl && previousEl.classList.contains('msg-ai') && !previousEl.classList.contains('finished')) {
    currentAiBlock = previousEl;
  }
  userWrap.remove();
}

export function startTurn(turnId) {
  if (currentAiBlock && !currentAiBlock.dataset.turnId) {
    currentAiBlock.dataset.turnId = turnId;
    return;
  }

  if (currentAiBlock && currentAiBlock.dataset.turnId === turnId) {
    return;
  }

  currentAiBlock = createAiBlock(turnId);
  currentAiBlock.innerHTML = THINKING_HTML;
}

export function startItem(item) {
  if (liveItems[item.id]) {
    return;
  }

  var block = blockForTurn(item.turnId);
  var liveItem = { kind: item.kind, text: item.text || '', part: item.part || 0, element: null };
  liveItems[item.id] = liveItem;

  if (item.kind === 'reasoning') {
    liveItem.element = document.createElement('details');
    liveItem.element.className = 'thought';
    liveItem.element.open = true;
    liveItem.element.innerHTML = '<summary>' + SVG_CHEVRON + '<span class="thought-title">Gedanke</span></summary><div class="thought-text"></div>';
    workStepsList(block).appendChild(liveItem.element);
  } else if (item.kind === 'tool') {
    liveItem.element = createToolCard(item);
    appendToolCard(workStepsList(block), liveItem.element);
  } else if (item.kind === 'compaction') {
    liveItem.element = createNotice('msg-notice', COMPACTION_RUNNING_TEXT);
    block.appendChild(liveItem.element);
  } else {
    liveItem.element = createAgentTextElement(block, item.phase);
  }

  liveItem.element.dataset.itemId = item.id;
  if (liveItem.text) {
    scheduleRender(item.id);
  }
}

export function appendDelta(itemId, kind, delta, part) {
  var liveItem = liveItems[itemId];
  if (!liveItem) {
    return;
  }

  if (kind === 'reasoning' && part > liveItem.part) {
    liveItem.text += '\n\n';
    liveItem.part = part;
  }
  liveItem.text += delta;
  scheduleRender(itemId);
}

export function showToolProgress(itemId, message) {
  var liveItem = liveItems[itemId];
  if (!liveItem || liveItem.kind !== 'tool') {
    return;
  }

  liveItem.element.querySelector('.tool-card-progress').textContent = message;
}

export function completeItem(entry) {
  if (entry.kind === 'notice') {
    appendNotice('msg-notice', entry.text);
    return;
  }

  if (!liveItems[entry.id]) {
    startItem(entry);
  }

  var liveItem = liveItems[entry.id];
  delete liveItems[entry.id];
  var dirtyIndex = dirtyItemIds.indexOf(entry.id);
  if (dirtyIndex > -1) {
    dirtyItemIds.splice(dirtyIndex, 1);
  }

  if (entry.kind === 'tool') {
    finishToolCard(liveItem.element, entry);
  } else if (entry.kind === 'compaction') {
    liveItem.element.textContent = COMPACTION_DONE_TEXT;
  } else if (entry.kind === 'reasoning' && !entry.text.trim()) {
    liveItem.element.remove();
  } else if (entry.kind === 'reasoning') {
    var thoughtText = entry.text.trim().replace(THOUGHT_TITLE_PATTERN, '').trim();
    renderFinalMarkdown(liveItem.element.querySelector('.thought-text'), thoughtText);
    liveItem.element.querySelector('.thought-title').textContent = thoughtTitle(entry.text);
    liveItem.element.classList.toggle('empty', !thoughtText);
    liveItem.element.open = false;
  } else {
    var element = liveItem.element;
    var isCommentary = entry.phase === 'commentary';
    if (element.classList.contains('commentary') !== isCommentary) {
      element = createAgentTextElement(element.closest('.msg-ai'), entry.phase);
      element.dataset.itemId = entry.id;
      liveItem.element.remove();
    }
    renderFinalMarkdown(element, entry.text);
  }
}

export function showFileChange(change, turnId) {
  var block = blockForTurn(turnId);
  var card = document.createElement('details');
  card.className = 'file-change';
  card.dataset.change = change.change;
  card.innerHTML = '<summary>' + SVG_FILE + '<span class="file-change-path"></span><span class="file-change-kind"></span></summary>';
  card.querySelector('.file-change-path').textContent = change.path;
  card.querySelector('.file-change-kind').textContent = FILE_CHANGE_LABELS[change.change];

  if (change.diff) {
    var summary = card.querySelector('summary');
    summary.insertAdjacentHTML('beforeend', '<span class="stat plus"></span><span class="stat minus"></span>' + SVG_CHEVRON);
    summary.querySelector('.plus').textContent = '+' + change.diff.additions;
    summary.querySelector('.minus').textContent = '-' + change.diff.deletions;
    card.appendChild(createDiffBody(change.diff));
    card.open = change.diff.lines.length <= OPEN_DIFF_MAX_LINES;
  }

  block.appendChild(card);
}

export function finishTurn(entry) {
  liveItems = {};
  dirtyItemIds = [];

  var blocks = [];
  if (entry.turnId) {
    var turnBlocks = messagesEl.querySelectorAll('.msg-ai[data-turn-id="' + CSS.escape(entry.turnId) + '"]');
    for (var turnBlockIndex = 0; turnBlockIndex < turnBlocks.length; turnBlockIndex++) {
      blocks.push(turnBlocks[turnBlockIndex]);
    }
  }
  if (blocks.length === 0 && currentAiBlock) {
    blocks.push(currentAiBlock);
  }
  if (blocks.length === 0) {
    blocks.push(createAiBlock(entry.turnId));
  }

  var lastBlock = blocks[blocks.length - 1];
  for (var blockIndex = 0; blockIndex < blocks.length; blockIndex++) {
    var block = blocks[blockIndex];
    block.classList.add('finished');
    var thinkingIndicator = block.querySelector('.thinking-indicator');
    if (thinkingIndicator) {
      thinkingIndicator.remove();
    }
    finishWorkSteps(block, entry.durationMs);
    if (block !== lastBlock && block.children.length === 0) {
      block.remove();
    }
  }

  if (entry.status === 'interrupted') {
    var interruptedText = 'Abgebrochen';
    if (entry.error) {
      interruptedText = entry.error.message;
    }
    lastBlock.appendChild(createNotice('msg-notice', interruptedText));
  }
  if (entry.status === 'failed' && entry.error && entry.error.kind === 'limit') {
    lastBlock.appendChild(createNotice('msg-limit', entry.error.message));
  } else if (entry.status === 'failed' && entry.error) {
    lastBlock.appendChild(createNotice('msg-error', entry.error.message));
  }

  var meta = '';
  if (typeof entry.durationMs === 'number') {
    meta = (entry.durationMs / 1000).toFixed(1) + 's';
  }
  if (typeof entry.contextPercent === 'number') {
    if (meta) {
      meta += ' · ';
    }
    meta += 'Kontext ' + Math.round(entry.contextPercent) + '%';
  }
  if (meta) {
    var metaEl = document.createElement('div');
    metaEl.className = 'msg-meta';
    metaEl.textContent = meta;
    lastBlock.appendChild(metaEl);
  }

  if (currentAiBlock && blocks.indexOf(currentAiBlock) === -1 && currentAiBlock.querySelector('.thinking-indicator')) {
    currentAiBlock.remove();
  }
  currentAiBlock = null;
}

export function appendNotice(className, text) {
  var wrap = document.createElement('div');
  wrap.className = 'msg-wrap';
  wrap.appendChild(createNotice(className, text));
  if (className === 'msg-notice' && currentAiBlock && currentAiBlock.querySelector('.thinking-indicator')) {
    messagesEl.insertBefore(wrap, currentAiBlock);
  } else {
    messagesEl.appendChild(wrap);
  }
}

export function scrollToBottom(force) {
  if (!force && userScrolledUp) {
    return;
  }

  var behavior = 'auto';
  if (force) {
    behavior = 'smooth';
  }
  messagesEl.scrollTo({ top: messagesEl.scrollHeight, behavior });
  userScrolledUp = false;
  updateScrollButton();
}

export function toolLabel(item) {
  var labelKey = item.tool;
  var vaultName = '';
  if (!Object.hasOwn(TOOL_LABELS, labelKey)) {
    var vaultToolMatch = item.tool.match(/^(.+)_(search|read|list|overview)$/);
    if (!vaultToolMatch) {
      return item.tool;
    }
    labelKey = vaultToolMatch[2];
    if (Object.hasOwn(vaultNames, vaultToolMatch[1])) {
      vaultName = vaultNames[vaultToolMatch[1]];
    }
  }

  var labels = TOOL_LABELS;
  var vaultLabels = VAULT_TOOL_LABELS;
  if (item.status === 'completed') {
    labels = TOOL_DONE_LABELS;
    vaultLabels = VAULT_TOOL_DONE_LABELS;
  }
  var label = labels[labelKey];
  if (vaultName) {
    label = vaultLabels[labelKey] + vaultName;
  }

  var toolArguments = item.arguments || {};
  if (labelKey === 'search' && toolArguments.query) {
    return label + ': ' + toolArguments.query;
  }
  if (labelKey === 'docsvault_check' && item.result) {
    return label + ': ' + item.result.split('\n')[0];
  }
  if (labelKey === 'docsvault_skill' && toolArguments.name) {
    return label + ': ' + toolArguments.name;
  }
  if (labelKey === 'read' && vaultName && toolArguments.path) {
    return label + ': ' + toolArguments.path.split('/').pop().replace(/\.md$/i, '');
  }
  if (toolArguments.path) {
    return label + ': ' + toolArguments.path;
  }
  if (toolArguments.section && toolArguments.subfolder) {
    return label + ': ' + toolArguments.section + '/' + toolArguments.subfolder;
  }
  if (toolArguments.section) {
    return label + ': ' + toolArguments.section;
  }
  return label;
}

export function workStepsLabel(thoughtCount, toolCount, failedCount, durationMs) {
  var label = 'Arbeitsschritte';
  var separator = ': ';
  if (thoughtCount === 1) {
    label += separator + '1 Gedanke';
    separator = ', ';
  }
  if (thoughtCount > 1) {
    label += separator + thoughtCount + ' Gedanken';
    separator = ', ';
  }
  if (toolCount === 1) {
    label += separator + '1 Toolaufruf';
    separator = ', ';
  }
  if (toolCount > 1) {
    label += separator + toolCount + ' Toolaufrufe';
    separator = ', ';
  }
  if (failedCount > 0) {
    label += separator + failedCount + ' fehlgeschlagen';
    separator = ', ';
  }
  if (typeof durationMs !== 'number') {
    return label;
  }

  var seconds = Math.round(durationMs / 1000);
  if (seconds < 60) {
    return label + separator + seconds + ' s';
  }
  return label + separator + Math.floor(seconds / 60) + ' min ' + (seconds % 60) + ' s';
}

export function toolGroupLabel(tool, count) {
  return count + '× ' + toolLabel({ tool, status: 'completed', arguments: null });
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

function updateScrollButton() {
  scrollButtonEl.classList.toggle('faded', !userScrolledUp);
}

function appendUserBubble(entry, pending) {
  var userWrap = document.createElement('div');
  userWrap.className = 'msg-wrap msg-user';
  userWrap.classList.toggle('pending', pending);
  userWrap.dataset.messageId = entry.id;

  var bubble = document.createElement('div');
  bubble.className = 'msg-bubble';
  bubble.textContent = entry.text;
  userWrap.appendChild(bubble);

  if (entry.attachments.length > 0) {
    var attachmentsEl = document.createElement('div');
    attachmentsEl.className = 'msg-attachments';
    for (var attachmentIndex = 0; attachmentIndex < entry.attachments.length; attachmentIndex++) {
      var attachmentEl = document.createElement('span');
      attachmentEl.className = 'msg-attachment';
      attachmentEl.textContent = entry.attachments[attachmentIndex].path;
      attachmentsEl.appendChild(attachmentEl);
    }
    userWrap.appendChild(attachmentsEl);
  }
  messagesEl.appendChild(userWrap);
}

function createNotice(className, text) {
  var notice = document.createElement('div');
  notice.className = className;
  if (className !== 'msg-limit') {
    notice.textContent = text;
    return notice;
  }

  notice.innerHTML = SVG_ALERT + '<span></span>';
  notice.querySelector('span').textContent = text;
  return notice;
}

function createAiBlock(turnId) {
  var block = document.createElement('div');
  block.className = 'msg-wrap msg-ai';
  if (turnId) {
    block.dataset.turnId = turnId;
  }
  messagesEl.appendChild(block);
  return block;
}

function blockForTurn(turnId) {
  if (!currentAiBlock || (currentAiBlock.dataset.turnId && currentAiBlock.dataset.turnId !== turnId)) {
    currentAiBlock = createAiBlock(turnId);
  }
  if (turnId) {
    currentAiBlock.dataset.turnId = turnId;
  }

  var thinkingIndicator = currentAiBlock.querySelector('.thinking-indicator');
  if (thinkingIndicator) {
    thinkingIndicator.remove();
  }
  return currentAiBlock;
}

function workStepsList(block) {
  var workSteps = block.querySelector('.work-steps');
  if (!workSteps) {
    workSteps = document.createElement('details');
    workSteps.className = 'work-steps';
    workSteps.open = true;
    workSteps.innerHTML = '<summary><span class="work-steps-icon">' + SVG_SPINNER + '</span><span class="work-steps-label">Arbeitet...</span>' + SVG_CHEVRON + '</summary>'
      + '<div class="work-steps-list"></div>';
    block.prepend(workSteps);
  }
  return workSteps.querySelector('.work-steps-list');
}

function createToolCard(item) {
  var card = document.createElement('details');
  card.className = 'tool-card';
  card.dataset.status = 'inProgress';
  card.dataset.tool = item.tool;
  card.innerHTML = '<summary><span class="tool-card-icon">' + SVG_SPINNER + '</span><span class="tool-card-label"></span><span class="tool-card-time"></span>' + SVG_CHEVRON + '</summary>'
    + '<div class="tool-card-body"><div class="tool-card-progress"></div>'
    + '<h4>Parameter</h4><pre><code class="language-json"></code></pre>'
    + '<h4>Ergebnis</h4><pre class="tool-card-result"></pre></div>';

  var label = toolLabel(item);
  card.querySelector('.tool-card-label').textContent = label;
  card.querySelector('summary').title = label;
  var argumentsCode = card.querySelector('code');
  argumentsCode.textContent = JSON.stringify(item.arguments || {}, null, 2);
  hljs.highlightElement(argumentsCode);
  return card;
}

function appendToolCard(stepsList, card) {
  var lastStep = stepsList.lastElementChild;
  if (!lastStep || lastStep.dataset.tool !== card.dataset.tool) {
    stepsList.appendChild(card);
    return;
  }

  var group = lastStep;
  if (lastStep.classList.contains('tool-card')) {
    group = document.createElement('details');
    group.className = 'tool-group';
    group.dataset.tool = card.dataset.tool;
    group.innerHTML = '<summary><span class="tool-card-icon"></span><span class="tool-card-label"></span><span class="tool-group-failed"></span>' + SVG_CHEVRON + '</summary>'
      + '<div class="tool-group-list"></div>';
    lastStep.replaceWith(group);
    group.querySelector('.tool-group-list').appendChild(lastStep);
  }
  group.querySelector('.tool-group-list').appendChild(card);
  updateToolGroup(group);
}

function updateToolGroup(group) {
  var cards = group.querySelectorAll('.tool-card');
  var failedCount = group.querySelectorAll('.tool-card[data-status="failed"]').length;
  var status = 'completed';
  if (group.querySelector('.tool-card[data-status="inProgress"]')) {
    status = 'inProgress';
  } else if (failedCount === cards.length) {
    status = 'failed';
  }

  group.dataset.status = status;
  group.querySelector('.tool-card-icon').innerHTML = TOOL_STATUS_ICONS[status];
  group.querySelector('.tool-card-label').textContent = toolGroupLabel(group.dataset.tool, cards.length);
  group.querySelector('.tool-group-failed').textContent = '';
  if (failedCount > 0) {
    group.querySelector('.tool-group-failed').textContent = failedCount + ' fehlgeschlagen';
  }
}

function createAgentTextElement(block, phase) {
  var element = document.createElement('div');
  if (phase === 'commentary') {
    element.className = 'commentary';
    workStepsList(block).appendChild(element);
    return element;
  }

  element.className = 'msg-content';
  var workSteps = block.querySelector('.work-steps');
  if (workSteps) {
    workSteps.open = false;
  }
  block.appendChild(element);
  return element;
}

function scheduleRender(itemId) {
  if (dirtyItemIds.indexOf(itemId) === -1) {
    dirtyItemIds.push(itemId);
  }
  if (!renderFrame) {
    renderFrame = requestAnimationFrame(renderDirtyItems);
  }
}

function renderDirtyItems() {
  renderFrame = 0;
  for (var dirtyIndex = 0; dirtyIndex < dirtyItemIds.length; dirtyIndex++) {
    var liveItem = liveItems[dirtyItemIds[dirtyIndex]];
    if (!liveItem) {
      continue;
    }

    if (liveItem.kind === 'reasoning') {
      liveItem.element.querySelector('.thought-text').innerHTML = renderMarkdown(liveItem.text.trim().replace(THOUGHT_TITLE_PATTERN, ''), marked, DOMPurify);
      liveItem.element.querySelector('.thought-title').textContent = thoughtTitle(liveItem.text);
      continue;
    }

    liveItem.element.innerHTML = renderMarkdown(liveItem.text, marked, DOMPurify);
  }
  dirtyItemIds = [];
  scrollToBottom(false);
}

function thoughtTitle(text) {
  var titleMatch = text.trim().match(THOUGHT_TITLE_PATTERN);
  if (!titleMatch) {
    return 'Gedanke';
  }

  return 'Gedanke: ' + titleMatch[1];
}

function finishToolCard(card, entry) {
  card.dataset.status = entry.status;
  var statusIcon = SVG_ALERT;
  if (Object.hasOwn(TOOL_STATUS_ICONS, entry.status)) {
    statusIcon = TOOL_STATUS_ICONS[entry.status];
  }
  if (entry.tool === 'docsvault_skill' && entry.status === 'completed') {
    statusIcon = SVG_BOOK;
  }
  card.querySelector('.tool-card-icon').innerHTML = statusIcon;
  card.querySelector('.tool-card-progress').textContent = '';

  var label = toolLabel(entry);
  card.querySelector('.tool-card-label').textContent = label;
  card.querySelector('summary').title = label;
  if (typeof entry.durationMs === 'number') {
    card.querySelector('.tool-card-time').textContent = (entry.durationMs / 1000).toFixed(1) + 's';
  }

  var group = card.closest('.tool-group');
  if (group) {
    updateToolGroup(group);
  }

  if (entry.tool === 'docsvault_check' && entry.status === 'completed' && entry.result) {
    card.dataset.check = 'errors';
    if (entry.result.startsWith('Keine Fehler')) {
      card.dataset.check = 'clean';
    }
  }

  var resultEl = card.querySelector('.tool-card-result');
  if (entry.error) {
    resultEl.classList.add('error');
    resultEl.textContent = entry.error;
    return;
  }

  resultEl.textContent = entry.result || 'Kein Ergebnis.';
}

function renderFinalMarkdown(element, text) {
  element.innerHTML = renderMarkdown(text, marked, DOMPurify);
  var preBlocks = element.querySelectorAll('pre');
  for (var blockIndex = 0; blockIndex < preBlocks.length; blockIndex++) {
    var pre = preBlocks[blockIndex];
    hljs.highlightElement(pre.querySelector('code'));

    var copyButton = document.createElement('button');
    copyButton.className = 'code-copy-btn';
    copyButton.type = 'button';
    copyButton.setAttribute('aria-label', 'Code kopieren');
    copyButton.innerHTML = COPY_BUTTON_HTML;
    pre.insertAdjacentElement('afterend', copyButton);
  }
}

function createDiffBody(diff) {
  var diffEl = document.createElement('div');
  diffEl.className = 'diff';
  for (var lineIndex = 0; lineIndex < diff.lines.length; lineIndex++) {
    var line = diff.lines[lineIndex];
    var lineEl = document.createElement('div');
    lineEl.textContent = line;
    if (line.startsWith('@@')) {
      lineEl.className = 'line-hunk';
    } else if (line.startsWith('+')) {
      lineEl.className = 'line-add';
    } else if (line.startsWith('-')) {
      lineEl.className = 'line-del';
    }
    diffEl.appendChild(lineEl);
  }

  if (diff.truncated) {
    var noteEl = document.createElement('div');
    noteEl.className = 'line-note';
    noteEl.textContent = 'Diff gekürzt, weitere Änderungen werden nicht angezeigt.';
    diffEl.appendChild(noteEl);
  }
  return diffEl;
}

function finishWorkSteps(block, durationMs) {
  var workSteps = block.querySelector('.work-steps');
  if (!workSteps) {
    return;
  }

  var stepsList = workSteps.querySelector('.work-steps-list');
  if (stepsList.children.length === 0) {
    workSteps.remove();
    return;
  }

  workSteps.open = false;
  workSteps.classList.add('finished');
  workSteps.querySelector('.work-steps-icon').innerHTML = SVG_CHECK;
  var thoughtCount = stepsList.querySelectorAll('.thought').length;
  var toolCount = stepsList.querySelectorAll('.tool-card').length;
  var failedCount = stepsList.querySelectorAll('.tool-card[data-status="failed"]').length;
  workSteps.querySelector('.work-steps-label').textContent = workStepsLabel(thoughtCount, toolCount, failedCount, durationMs);
}
