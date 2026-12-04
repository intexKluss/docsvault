import { apiFetch } from './api.js';
import { fileUrl, formatSize, readErrorMessage } from './fileApi.js';
import { closeFileViewUnlessDirty, noticeFileChange, openFileView } from './fileViewer.js';

var CHANGED_HIGHLIGHT_MS = 2000;
var LIST_FAILED_MESSAGE = 'Die Dateien konnten nicht geladen werden. Prüf die Verbindung.';
var DELETE_FAILED_MESSAGE = 'Löschen fehlgeschlagen. Prüf die Verbindung.';
var EMPTY_LIST_TEXT = 'Noch keine Dateien. Zieh Dateien in den Chat oder nutze die Büroklammer.';

var SVG_FILE = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M14.5 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V7.5L14.5 2z"/><polyline points="14 2 14 8 20 8"/></svg>';
var SVG_PDF = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M14.5 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V7.5L14.5 2z"/><polyline points="14 2 14 8 20 8"/><line x1="16" y1="13" x2="8" y2="13"/><line x1="16" y1="17" x2="8" y2="17"/></svg>';
var SVG_IMAGE = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="3" width="18" height="18" rx="2"/><circle cx="8.5" cy="8.5" r="1.5"/><polyline points="21 15 16 10 5 21"/></svg>';
var SVG_TRASH = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polyline points="3 6 5 6 21 6"/><path d="M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6"/><path d="M10 11v6"/><path d="M14 11v6"/><path d="M9 6V4a1 1 0 0 1 1-1h4a1 1 0 0 1 1 1v2"/></svg>';
var FILE_ICONS = { file: SVG_FILE, pdf: SVG_PDF, image: SVG_IMAGE };

var panelEl = document.getElementById('file-panel');
var toggleButtonEl = document.getElementById('file-panel-toggle');
var countEl = document.getElementById('file-panel-count');
var panelBodyEl = document.getElementById('file-panel-body');
var fileListEl = document.getElementById('file-list');
var usageEl = document.getElementById('file-usage');

var currentChatId = null;
var listLoading = false;
var listReloadPending = false;
var changedUntil = {};

toggleButtonEl.addEventListener('click', function () {
  var expanded = toggleButtonEl.getAttribute('aria-expanded') !== 'true';
  toggleButtonEl.setAttribute('aria-expanded', String(expanded));
  panelBodyEl.classList.toggle('hidden', !expanded);
});

export function showChatFiles(chatId) {
  if (chatId !== currentChatId) {
    closeFileViewUnlessDirty();
    currentChatId = chatId;
    changedUntil = {};
    fileListEl.replaceChildren();
    countEl.textContent = '';
    usageEl.textContent = '';
  }

  panelEl.classList.toggle('hidden', !chatId);
  if (!chatId) {
    return;
  }

  loadFiles();
}

export function applyFileChange(chatId, fileChange) {
  if (chatId !== currentChatId) {
    return;
  }

  if (fileChange.change !== 'deleted') {
    changedUntil[fileChange.path] = Date.now() + CHANGED_HIGHLIGHT_MS;
  }
  noticeFileChange(chatId, fileChange);
  loadFiles();
}

function loadFiles() {
  if (listLoading) {
    listReloadPending = true;
    return;
  }

  listLoading = true;
  listReloadPending = false;
  var chatId = currentChatId;
  apiFetch('/api/chats/' + encodeURIComponent(chatId) + '/files').then(function (response) {
    if (!response.ok) {
      return readErrorMessage(response).then(function (message) {
        return { error: message };
      });
    }
    return response.json();
  }).catch(function () {
    return { error: LIST_FAILED_MESSAGE };
  }).then(function (listing) {
    listLoading = false;
    if (listReloadPending && currentChatId) {
      loadFiles();
      return;
    }
    if (chatId !== currentChatId) {
      return;
    }

    if (listing.error) {
      showPanelError(listing.error);
      return;
    }
    renderFiles(listing);
  });
}

function showPanelError(message) {
  usageEl.textContent = message;
  usageEl.dataset.kind = 'error';
}

function renderFiles(listing) {
  listing.files.sort(function (first, second) {
    return first.path.localeCompare(second.path, 'de');
  });

  fileListEl.replaceChildren();
  for (var fileIndex = 0; fileIndex < listing.files.length; fileIndex++) {
    fileListEl.appendChild(createEntry(listing.files[fileIndex]));
  }

  if (listing.files.length === 0) {
    var emptyEl = document.createElement('li');
    emptyEl.className = 'file-list-empty';
    emptyEl.textContent = EMPTY_LIST_TEXT;
    fileListEl.appendChild(emptyEl);
  }

  countEl.textContent = '';
  if (listing.files.length > 0) {
    countEl.textContent = String(listing.files.length);
  }
  usageEl.textContent = formatSize(listing.usedBytes) + ' von ' + formatSize(listing.maxBytes) + ' belegt';
  usageEl.dataset.kind = '';
}

function createEntry(file) {
  var entryEl = document.createElement('li');
  entryEl.className = 'file-entry';
  entryEl.dataset.path = file.path;

  var openButton = document.createElement('button');
  openButton.type = 'button';
  openButton.className = 'file-entry-open';
  openButton.title = file.path;
  openButton.innerHTML = FILE_ICONS[file.type];
  var nameEl = document.createElement('span');
  nameEl.className = 'file-entry-name';
  nameEl.textContent = file.path;
  var sizeEl = document.createElement('span');
  sizeEl.className = 'file-entry-size';
  sizeEl.textContent = formatSize(file.size);
  openButton.append(nameEl, sizeEl);
  openButton.addEventListener('click', function () {
    openFileView(currentChatId, file);
  });

  var deleteButton = document.createElement('button');
  deleteButton.type = 'button';
  deleteButton.className = 'file-entry-delete';
  deleteButton.title = 'Löschen';
  deleteButton.setAttribute('aria-label', file.path + ' löschen');
  deleteButton.innerHTML = SVG_TRASH;
  deleteButton.addEventListener('click', function () {
    deleteFile(file.path);
  });

  entryEl.append(openButton, deleteButton);

  var highlightMs = (changedUntil[file.path] || 0) - Date.now();
  if (highlightMs > 0) {
    entryEl.classList.add('changed');
    setTimeout(function () {
      entryEl.classList.remove('changed');
    }, highlightMs);
  }
  return entryEl;
}

function deleteFile(path) {
  if (!confirm(path + ' aus dem Arbeitsordner löschen?')) {
    return;
  }

  var chatId = currentChatId;
  apiFetch(fileUrl(chatId, path), { method: 'DELETE' }).then(function (response) {
    if (!response.ok) {
      return readErrorMessage(response).then(showPanelError);
    }

    noticeFileChange(chatId, { path, change: 'deleted', source: 'user' });
    loadFiles();
  }).catch(function () {
    showPanelError(DELETE_FAILED_MESSAGE);
  });
}
