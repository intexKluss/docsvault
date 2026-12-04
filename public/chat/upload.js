import { apiFetch } from './api.js';
import { formatSize, readErrorMessage } from './fileApi.js';

var MAX_FILE_BYTES = 10 * 1024 * 1024;
var MAX_ATTACHMENTS = 10;
var IMAGE_NAME_PATTERN = /\.(png|jpe?g|gif|webp)$/i;
var TOO_LARGE_MESSAGE = 'Datei zu groß (max. 10 MB)';
var TOO_MANY_MESSAGE = 'Höchstens 10 Anhänge pro Nachricht';
var NO_CHAT_MESSAGE = 'Der Chat für den Upload konnte nicht angelegt werden.';
var UPLOAD_FAILED_MESSAGE = 'Upload fehlgeschlagen. Prüf die Verbindung.';

var SVG_FILE = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M14.5 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V7.5L14.5 2z"/><polyline points="14 2 14 8 20 8"/></svg>';
var SVG_SPINNER = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><circle cx="12" cy="12" r="10" stroke-dasharray="20 44"/></svg>';
var SVG_ALERT = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="10"/><line x1="12" y1="8" x2="12" y2="12"/><line x1="12" y1="16" x2="12.01" y2="16"/></svg>';
var SVG_CLOSE = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/></svg>';
var CHIP_ICONS = { uploading: SVG_SPINNER, done: SVG_FILE, error: SVG_ALERT };

var attachments = [];
var chipContainers = [];
var requestChat = null;
var notifyStateChange = null;

export function initUpload({ ensureChat, onStateChange }) {
  requestChat = ensureChat;
  notifyStateChange = onStateChange;
  chipContainers = [document.getElementById('landing-chips'), document.getElementById('chat-chips')];
  var fileInputEl = document.getElementById('file-input');
  var dropOverlayEl = document.getElementById('drop-overlay');

  document.getElementById('landing-attach').addEventListener('click', function () {
    fileInputEl.click();
  });
  document.getElementById('chat-attach').addEventListener('click', function () {
    fileInputEl.click();
  });
  fileInputEl.addEventListener('change', function () {
    addFiles(fileInputEl.files);
    fileInputEl.value = '';
  });

  document.getElementById('landing-input').addEventListener('paste', pasteFiles);
  document.getElementById('chat-input').addEventListener('paste', pasteFiles);

  document.addEventListener('dragenter', function (event) {
    if (!event.dataTransfer.types.includes('Files')) {
      return;
    }

    event.preventDefault();
    dropOverlayEl.classList.remove('hidden');
  });
  dropOverlayEl.addEventListener('dragover', function (event) {
    event.preventDefault();
    event.dataTransfer.dropEffect = 'copy';
  });
  dropOverlayEl.addEventListener('dragleave', function () {
    dropOverlayEl.classList.add('hidden');
  });
  dropOverlayEl.addEventListener('drop', function (event) {
    event.preventDefault();
    dropOverlayEl.classList.add('hidden');
    addFiles(event.dataTransfer.files);
  });
}

export function takeAttachments() {
  var taken = [];
  for (var attachmentIndex = 0; attachmentIndex < attachments.length; attachmentIndex++) {
    if (attachments[attachmentIndex].state === 'done') {
      taken.push(attachments[attachmentIndex]);
    }
  }

  attachments = [];
  renderChips();
  notifyStateChange();
  return taken;
}

export function restoreAttachments(restored) {
  attachments = restored.concat(attachments);
  renderChips();
  notifyStateChange();
}

export function isUploading() {
  for (var attachmentIndex = 0; attachmentIndex < attachments.length; attachmentIndex++) {
    if (attachments[attachmentIndex].state === 'uploading') {
      return true;
    }
  }
  return false;
}

export function clearAttachments() {
  attachments = [];
  renderChips();
  notifyStateChange();
}

function pasteFiles(event) {
  var clipboard = event.clipboardData;
  if (clipboard.files.length === 0 || clipboard.types.includes('text/plain')) {
    return;
  }

  event.preventDefault();
  addFiles(clipboard.files);
}

function addFiles(fileList) {
  var activeCount = 0;
  for (var attachmentIndex = 0; attachmentIndex < attachments.length; attachmentIndex++) {
    if (attachments[attachmentIndex].state !== 'error') {
      activeCount++;
    }
  }

  var uploads = [];
  for (var fileIndex = 0; fileIndex < fileList.length; fileIndex++) {
    var file = fileList[fileIndex];
    var attachment = { path: null, name: file.name, isImage: IMAGE_NAME_PATTERN.test(file.name), size: file.size, state: 'uploading', error: '', previewUrl: '' };
    attachments.push(attachment);
    if (file.size > MAX_FILE_BYTES) {
      failAttachment(attachment, TOO_LARGE_MESSAGE);
      continue;
    }
    if (activeCount >= MAX_ATTACHMENTS) {
      failAttachment(attachment, TOO_MANY_MESSAGE);
      continue;
    }

    activeCount++;
    if (attachment.isImage) {
      readPreview(attachment, file);
    }
    uploads.push({ attachment, file });
  }

  renderChips();
  notifyStateChange();
  if (uploads.length === 0) {
    return;
  }

  requestChat().then(function (chatId) {
    for (var uploadIndex = 0; uploadIndex < uploads.length; uploadIndex++) {
      uploadFile(chatId, uploads[uploadIndex].attachment, uploads[uploadIndex].file);
    }
  }, function () {
    for (var uploadIndex = 0; uploadIndex < uploads.length; uploadIndex++) {
      failAttachment(uploads[uploadIndex].attachment, NO_CHAT_MESSAGE);
    }
    renderChips();
    notifyStateChange();
  });
}

function failAttachment(attachment, message) {
  attachment.state = 'error';
  attachment.error = message;
}

function readPreview(attachment, file) {
  var reader = new FileReader();
  reader.onload = function () {
    attachment.previewUrl = reader.result;
    renderChips();
  };
  reader.readAsDataURL(file);
}

function renderChips() {
  for (var containerIndex = 0; containerIndex < chipContainers.length; containerIndex++) {
    var containerEl = chipContainers[containerIndex];
    containerEl.replaceChildren();
    for (var attachmentIndex = 0; attachmentIndex < attachments.length; attachmentIndex++) {
      containerEl.appendChild(createChip(attachments[attachmentIndex]));
    }
  }
}

function createChip(attachment) {
  var chipEl = document.createElement('span');
  chipEl.className = 'attachment-chip';
  chipEl.dataset.state = attachment.state;
  if (attachment.path) {
    chipEl.dataset.path = attachment.path;
  }

  var iconEl = document.createElement('span');
  iconEl.className = 'attachment-chip-icon';
  iconEl.innerHTML = CHIP_ICONS[attachment.state];
  if (attachment.previewUrl && attachment.state !== 'error') {
    var thumbnailEl = document.createElement('img');
    thumbnailEl.src = attachment.previewUrl;
    thumbnailEl.alt = '';
    iconEl.replaceChildren(thumbnailEl);
  }

  var textEl = document.createElement('span');
  textEl.className = 'attachment-chip-text';
  var nameEl = document.createElement('span');
  nameEl.className = 'attachment-chip-name';
  nameEl.textContent = attachment.name;
  var detailEl = document.createElement('span');
  detailEl.className = 'attachment-chip-detail';
  detailEl.textContent = attachment.error || formatSize(attachment.size);
  textEl.append(nameEl, detailEl);
  chipEl.title = attachment.name + ', ' + detailEl.textContent;

  var removeButton = document.createElement('button');
  removeButton.type = 'button';
  removeButton.className = 'attachment-chip-remove';
  removeButton.title = 'Anhang entfernen';
  removeButton.setAttribute('aria-label', attachment.name + ' entfernen');
  removeButton.innerHTML = SVG_CLOSE;
  removeButton.addEventListener('click', function () {
    attachments.splice(attachments.indexOf(attachment), 1);
    renderChips();
    notifyStateChange();
  });

  chipEl.append(iconEl, textEl, removeButton);
  return chipEl;
}

function uploadFile(chatId, attachment, file) {
  var uploadUrl = '/api/chats/' + encodeURIComponent(chatId) + '/uploads?name=' + encodeURIComponent(file.name);
  apiFetch(uploadUrl, { method: 'POST', body: file }).then(function (response) {
    if (!response.ok) {
      return readErrorMessage(response).then(function (message) {
        failAttachment(attachment, message);
      });
    }

    return response.json().then(function (result) {
      attachment.state = 'done';
      attachment.path = result.file.path;
      attachment.name = result.file.path;
      attachment.isImage = result.file.type === 'image';
    });
  }).catch(function () {
    failAttachment(attachment, UPLOAD_FAILED_MESSAGE);
  }).then(function () {
    renderChips();
    notifyStateChange();
  });
}
