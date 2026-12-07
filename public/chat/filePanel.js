import { apiFetch } from './api.js';
import { fileUrl, formatSize, readErrorMessage } from './fileApi.js';
import { closeFileViewUnlessDirty, noticeFileChange, openFileView } from './fileViewer.js';
import { SVG_CHEVRON, SVG_FILE, SVG_TRASH } from './icons.js';

var CHANGED_HIGHLIGHT_MS = 2000;
var LIST_FAILED_MESSAGE = 'Die Dateien konnten nicht geladen werden. Prüf die Verbindung.';
var DELETE_FAILED_MESSAGE = 'Löschen fehlgeschlagen. Prüf die Verbindung.';
var EMPTY_LIST_TEXT = 'Noch keine Dateien. Zieh Dateien in den Chat oder nutze die Büroklammer.';

var SVG_PDF = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M14.5 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V7.5L14.5 2z"/><polyline points="14 2 14 8 20 8"/><line x1="16" y1="13" x2="8" y2="13"/><line x1="16" y1="17" x2="8" y2="17"/></svg>';
var SVG_IMAGE = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="3" width="18" height="18" rx="2"/><circle cx="8.5" cy="8.5" r="1.5"/><polyline points="21 15 16 10 5 21"/></svg>';
var SVG_FOLDER = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M22 19a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h5l2 3h9a2 2 0 0 1 2 2z"/></svg>';
var FILE_ICONS = { file: SVG_FILE, pdf: SVG_PDF, image: SVG_IMAGE };

var toggleButtons = document.querySelectorAll('.files-toggle');
var countEls = document.querySelectorAll('.files-count');
var closeButtonEl = document.getElementById('file-sidebar-close');
var backdropEl = document.getElementById('file-sidebar-backdrop');
var fileListEl = document.getElementById('file-list');
var usageEl = document.getElementById('file-usage');
var mobileQuery = matchMedia('(max-width: 800px)');

var currentChatId = null;
var listLoading = false;
var listReloadPending = false;
var changedUntil = {};
var collapsedFolders = {};

for (var toggleIndex = 0; toggleIndex < toggleButtons.length; toggleIndex++) {
  toggleButtons[toggleIndex].addEventListener('click', function () {
    setSidebarOpen(!document.body.classList.contains('files-open'));
  });
}

closeButtonEl.addEventListener('click', function () {
  setSidebarOpen(false);
});

backdropEl.addEventListener('click', function () {
  setSidebarOpen(false);
});

export function showChatFiles(chatId) {
  if (chatId !== currentChatId) {
    closeFileViewUnlessDirty();
    currentChatId = chatId;
    changedUntil = {};
    collapsedFolders = {};
    fileListEl.replaceChildren();
    showCount('');
    usageEl.textContent = '';
  }

  for (var buttonIndex = 0; buttonIndex < toggleButtons.length; buttonIndex++) {
    toggleButtons[buttonIndex].classList.toggle('hidden', !chatId);
  }
  if (!chatId) {
    setSidebarOpen(false);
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

function setSidebarOpen(open) {
  document.body.classList.add('files-animate');
  document.body.classList.toggle('files-open', open);
  for (var buttonIndex = 0; buttonIndex < toggleButtons.length; buttonIndex++) {
    toggleButtons[buttonIndex].setAttribute('aria-expanded', String(open));
  }
}

function showCount(text) {
  for (var countIndex = 0; countIndex < countEls.length; countIndex++) {
    countEls[countIndex].textContent = text;
  }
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
  var root = { folders: [], files: [] };
  for (var fileIndex = 0; fileIndex < listing.files.length; fileIndex++) {
    var file = listing.files[fileIndex];
    var parts = file.path.split('/');
    var folder = root;
    var folderPath = '';
    for (var partIndex = 0; partIndex < parts.length - 1; partIndex++) {
      folderPath += parts[partIndex] + '/';
      folder = childFolder(folder, parts[partIndex], folderPath);
    }
    folder.files.push(file);
  }

  fileListEl.replaceChildren();
  renderFolderContent(root, fileListEl);
  if (listing.files.length === 0) {
    var emptyEl = document.createElement('li');
    emptyEl.className = 'file-list-empty';
    emptyEl.textContent = EMPTY_LIST_TEXT;
    fileListEl.appendChild(emptyEl);
  }

  showCount('');
  if (listing.files.length > 0) {
    showCount(String(listing.files.length));
  }
  usageEl.textContent = formatSize(listing.usedBytes) + ' von ' + formatSize(listing.maxBytes) + ' belegt';
  usageEl.dataset.kind = '';
}

function childFolder(parent, name, path) {
  for (var folderIndex = 0; folderIndex < parent.folders.length; folderIndex++) {
    if (parent.folders[folderIndex].name === name) {
      return parent.folders[folderIndex];
    }
  }

  var folder = { name, path, folders: [], files: [] };
  parent.folders.push(folder);
  return folder;
}

function renderFolderContent(folder, listEl) {
  for (var folderIndex = 0; folderIndex < folder.folders.length; folderIndex++) {
    listEl.appendChild(createFolder(folder.folders[folderIndex]));
  }
  for (var fileIndex = 0; fileIndex < folder.files.length; fileIndex++) {
    listEl.appendChild(createEntry(folder.files[fileIndex]));
  }
}

function createFolder(folder) {
  var folderEl = document.createElement('li');
  folderEl.className = 'file-folder';
  var detailsEl = document.createElement('details');
  detailsEl.open = !collapsedFolders[folder.path];
  detailsEl.innerHTML = '<summary>' + SVG_CHEVRON + SVG_FOLDER + '<span class="file-folder-name"></span></summary><ul class="file-tree-group"></ul>';
  detailsEl.querySelector('summary').title = folder.path;
  detailsEl.querySelector('.file-folder-name').textContent = folder.name;
  detailsEl.addEventListener('toggle', function () {
    collapsedFolders[folder.path] = !detailsEl.open;
  });
  renderFolderContent(folder, detailsEl.querySelector('ul'));
  folderEl.appendChild(detailsEl);
  return folderEl;
}

function createEntry(file) {
  var entryEl = document.createElement('li');
  entryEl.className = 'file-entry';

  var openButton = document.createElement('button');
  openButton.type = 'button';
  openButton.className = 'file-entry-open';
  openButton.title = file.path;
  openButton.innerHTML = FILE_ICONS[file.type];
  var nameEl = document.createElement('span');
  nameEl.className = 'file-entry-name';
  nameEl.textContent = file.path.split('/').pop();
  var sizeEl = document.createElement('span');
  sizeEl.className = 'file-entry-size';
  sizeEl.textContent = formatSize(file.size);
  openButton.append(nameEl, sizeEl);
  openButton.addEventListener('click', function () {
    openFileView(currentChatId, file);
    if (mobileQuery.matches) {
      setSidebarOpen(false);
    }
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
  }).catch(function () {
    showPanelError(DELETE_FAILED_MESSAGE);
  });
}
