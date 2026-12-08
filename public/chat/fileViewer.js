import { apiFetch } from './api.js';
import { fileUrl, readErrorMessage } from './fileApi.js';
import { SVG_REFRESH } from './icons.js';

var MAX_HIGHLIGHT_LENGTH = 1024 * 1024;
var SAVED_STATUS_MS = 2000;
var DOWNLOAD_URL_LIFETIME_MS = 10000;
var LOAD_FAILED_MESSAGE = 'Die Datei konnte nicht geladen werden. Prüf die Verbindung.';
var SAVE_FAILED_MESSAGE = 'Speichern fehlgeschlagen. Prüf die Verbindung.';
var DOWNLOAD_FAILED_MESSAGE = 'Herunterladen fehlgeschlagen. Prüf die Verbindung.';
var PDF_HINT = 'Für PDFs gibt es keine Vorschau. Lade die Datei herunter, um sie anzusehen.';
var BINARY_HINT = 'Binärdatei, keine Vorschau möglich. Du kannst sie herunterladen.';

var viewerEl = document.getElementById('file-viewer');
var nameEl = document.getElementById('file-viewer-name');
var statusEl = document.getElementById('file-viewer-status');
var editButtonEl = document.getElementById('file-viewer-edit');
var saveButtonEl = document.getElementById('file-viewer-save');
var cancelButtonEl = document.getElementById('file-viewer-cancel');
var downloadButtonEl = document.getElementById('file-viewer-download');
var closeButtonEl = document.getElementById('file-viewer-close');
var bodyEl = document.getElementById('file-viewer-body');

var viewedChatId = null;
var viewedFile = null;
var loadedText = null;
var lineBreak = '\n';
var editing = false;
var saving = false;
var editorEl = null;
var loadRequestId = 0;
var statusTimer = null;

editButtonEl.addEventListener('click', startEditing);
saveButtonEl.addEventListener('click', saveText);
cancelButtonEl.addEventListener('click', discardEdits);
downloadButtonEl.addEventListener('click', downloadFile);

closeButtonEl.addEventListener('click', function () {
  if (isDirty() && !confirm('Deine Änderungen an ' + viewedFile.path + ' sind nicht gespeichert. Verwerfen?')) {
    return;
  }

  hideViewer();
});

window.addEventListener('beforeunload', function (event) {
  if (isDirty()) {
    event.preventDefault();
  }
});

export function openFileView(chatId, file) {
  var isSameFile = viewedFile && viewedChatId === chatId && viewedFile.path === file.path;
  if (isDirty() && (isSameFile || !confirm('Deine Änderungen an ' + viewedFile.path + ' sind nicht gespeichert. Verwerfen?'))) {
    return;
  }

  viewedChatId = chatId;
  viewedFile = file;
  loadedText = null;
  editing = false;
  nameEl.textContent = file.path;
  nameEl.title = file.path;
  viewerEl.classList.remove('hidden');
  loadFile();
}

export function closeFileViewUnlessDirty() {
  if (isDirty()) {
    return;
  }

  hideViewer();
}

export function noticeFileChange(chatId, fileChange) {
  if (!viewedFile || chatId !== viewedChatId || fileChange.path !== viewedFile.path) {
    return;
  }

  if (fileChange.source === 'user' && saving) {
    return;
  }

  if (isDirty()) {
    showConflict(fileChange.change);
    return;
  }

  if (fileChange.source === 'user' && fileChange.change === 'deleted') {
    hideViewer();
    return;
  }

  loadFile();
}

function discardEdits() {
  editing = false;
  loadFile();
}

function isDirty() {
  return editing && editorEl.value !== loadedText;
}

function hideViewer() {
  loadRequestId++;
  viewedChatId = null;
  viewedFile = null;
  loadedText = null;
  editing = false;
  editorEl = null;
  viewerEl.classList.add('hidden');
  bodyEl.replaceChildren();
  showStatus('', '');
}

function loadFile() {
  loadRequestId++;
  var requestId = loadRequestId;
  var file = viewedFile;
  if (file.type === 'pdf') {
    showStatus('', '');
    showMessage(PDF_HINT, '');
    return;
  }

  showStatus('Wird geladen...', '');
  apiFetch(fileUrl(viewedChatId, file.path)).then(function (response) {
    if (!response.ok) {
      return readErrorMessage(response).then(function (message) {
        return { error: message };
      });
    }
    if (file.type === 'image') {
      return response.blob().then(function (blob) {
        return new Promise(function (resolve, reject) {
          var reader = new FileReader();
          reader.onload = function () {
            resolve({ imageUrl: reader.result });
          };
          reader.onerror = reject;
          reader.readAsDataURL(blob);
        });
      });
    }
    if (!response.headers.get('Content-Type').startsWith('text/plain')) {
      return { binary: true };
    }

    return response.text().then(function (text) {
      return { text };
    });
  }).catch(function () {
    return { error: LOAD_FAILED_MESSAGE };
  }).then(function (loadResult) {
    if (requestId !== loadRequestId) {
      return;
    }

    if (isDirty()) {
      showConflict('updated');
      return;
    }

    showStatus('', '');
    if (loadResult.error) {
      showMessage(loadResult.error, 'error');
      return;
    }
    if (loadResult.imageUrl) {
      var frameEl = document.createElement('div');
      frameEl.className = 'file-image';
      var imageEl = document.createElement('img');
      imageEl.src = loadResult.imageUrl;
      imageEl.alt = viewedFile.path;
      frameEl.appendChild(imageEl);
      bodyEl.replaceChildren(frameEl);
      showButtons('none');
      return;
    }
    if (loadResult.binary) {
      showMessage(BINARY_HINT, '');
      return;
    }

    lineBreak = '\n';
    if (loadResult.text.includes('\r\n')) {
      lineBreak = '\r\n';
    }
    loadedText = loadResult.text.replace(/\r\n?/g, '\n');
    if (editing) {
      editorEl.value = loadedText;
      return;
    }
    showText();
  });
}

function showStatus(text, kind) {
  clearTimeout(statusTimer);
  statusEl.dataset.kind = kind;
  statusEl.textContent = text;
}

function showMessage(text, kind) {
  editing = false;
  var messageEl = document.createElement('p');
  messageEl.className = 'file-viewer-message';
  messageEl.dataset.kind = kind;
  messageEl.textContent = text;
  bodyEl.replaceChildren(messageEl);
  showButtons('none');
}

function showButtons(mode) {
  editButtonEl.classList.toggle('hidden', mode !== 'view');
  saveButtonEl.classList.toggle('hidden', mode !== 'edit');
  cancelButtonEl.classList.toggle('hidden', mode !== 'edit');
}

function showConflict(change) {
  if (change === 'deleted') {
    showStatus('Die Datei wurde gelöscht. Speichern legt sie neu an.', 'conflict');
    return;
  }

  showStatus('Die Datei wurde geändert.', 'conflict');
  var reloadButton = document.createElement('button');
  reloadButton.type = 'button';
  reloadButton.className = 'icon-btn';
  reloadButton.title = 'Neu laden';
  reloadButton.setAttribute('aria-label', 'Neu laden');
  reloadButton.innerHTML = SVG_REFRESH;
  reloadButton.addEventListener('click', discardEdits);
  statusEl.appendChild(reloadButton);
}

function startEditing() {
  editing = true;
  editorEl = document.createElement('textarea');
  editorEl.className = 'file-editor';
  editorEl.spellcheck = false;
  editorEl.setAttribute('wrap', 'off');
  editorEl.setAttribute('aria-label', viewedFile.path + ' bearbeiten');
  editorEl.value = loadedText;
  bodyEl.replaceChildren(editorEl);
  showButtons('edit');
  editorEl.focus();
}

function showText() {
  editing = false;
  editorEl = null;
  var preEl = document.createElement('pre');
  preEl.className = 'file-code';
  var codeEl = document.createElement('code');
  codeEl.textContent = loadedText;
  var language = viewedFile.path.split('.').pop().toLowerCase();
  if (loadedText.length < MAX_HIGHLIGHT_LENGTH && hljs.getLanguage(language)) {
    codeEl.className = 'language-' + language;
    hljs.highlightElement(codeEl);
  }
  preEl.appendChild(codeEl);
  bodyEl.replaceChildren(preEl);
  showButtons('view');
}

function saveText() {
  var chatId = viewedChatId;
  var file = viewedFile;
  var text = editorEl.value;
  editorEl.readOnly = true;
  saveButtonEl.disabled = true;
  cancelButtonEl.disabled = true;
  showStatus('Wird gespeichert...', '');
  saving = true;
  apiFetch(fileUrl(chatId, file.path), {
    method: 'PUT',
    headers: { 'Content-Type': 'text/plain; charset=utf-8' },
    body: text.replaceAll('\n', lineBreak),
  }).then(function (response) {
    if (!response.ok) {
      return readErrorMessage(response);
    }
    return '';
  }).catch(function () {
    return SAVE_FAILED_MESSAGE;
  }).then(function (errorMessage) {
    saving = false;
    saveButtonEl.disabled = false;
    cancelButtonEl.disabled = false;
    if (file !== viewedFile) {
      return;
    }

    if (errorMessage) {
      editorEl.readOnly = false;
      showStatus(errorMessage, 'error');
      return;
    }

    loadedText = text;
    showText();
    showStatus('Gespeichert', 'success');
    statusTimer = setTimeout(function () {
      showStatus('', '');
    }, SAVED_STATUS_MS);
  });
}

function downloadFile() {
  var file = viewedFile;
  apiFetch(fileUrl(viewedChatId, file.path) + '?download=1').then(function (response) {
    if (!response.ok) {
      return readErrorMessage(response).then(function (message) {
        showStatus(message, 'error');
      });
    }

    return response.blob().then(function (blob) {
      var linkEl = document.createElement('a');
      linkEl.href = URL.createObjectURL(blob);
      linkEl.download = file.path.split('/').pop();
      linkEl.click();
      setTimeout(function () {
        URL.revokeObjectURL(linkEl.href);
      }, DOWNLOAD_URL_LIFETIME_MS);
    });
  }).catch(function () {
    showStatus(DOWNLOAD_FAILED_MESSAGE, 'error');
  });
}
