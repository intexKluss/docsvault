var WEEK_DAYS = 7;
var MAX_TITLE_LENGTH = 80;
var PREFERRED_VAULT = 'otris';

var SVG_SPINNER = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><circle cx="12" cy="12" r="10" stroke-dasharray="20 44"/></svg>';
var SVG_PENCIL = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 20h9"/><path d="M16.5 3.5a2.12 2.12 0 0 1 3 3L7 19l-4 1 1-4L16.5 3.5z"/></svg>';
var SVG_TRASH = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polyline points="3 6 5 6 21 6"/><path d="M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6"/><path d="M10 11v6"/><path d="M14 11v6"/><path d="M9 6V4a1 1 0 0 1 1-1h4a1 1 0 0 1 1 1v2"/></svg>';

export function renderChatList(listEl, chats, activeChatId, handlers) {
  listEl.textContent = '';
  listEl.onclick = function (event) {
    handleChatListClick(event, handlers);
  };

  if (chats.length === 0) {
    var emptyNote = document.createElement('p');
    emptyNote.className = 'chat-list-empty';
    emptyNote.textContent = 'Noch keine Chats.';
    listEl.appendChild(emptyNote);
    return;
  }

  var now = new Date();
  var currentGroup = '';
  for (var chatIndex = 0; chatIndex < chats.length; chatIndex++) {
    var chat = chats[chatIndex];
    var group = chatGroupLabel(chat.lastActiveAt, now);
    if (group !== currentGroup) {
      var heading = document.createElement('h3');
      heading.className = 'chat-list-group';
      heading.textContent = group;
      listEl.appendChild(heading);
      currentGroup = group;
    }

    var item = document.createElement('div');
    item.className = 'chat-item';
    item.classList.toggle('active', chat.id === activeChatId);
    item.dataset.chatId = chat.id;
    item.innerHTML = '<button type="button" class="chat-item-open" data-action="open"><span class="chat-item-title"></span></button>'
      + '<button type="button" class="chat-item-action" data-action="rename" title="Umbenennen" aria-label="Chat umbenennen">' + SVG_PENCIL + '</button>'
      + '<button type="button" class="chat-item-action" data-action="delete" title="Löschen" aria-label="Chat löschen">' + SVG_TRASH + '</button>';

    var openButton = item.querySelector('.chat-item-open');
    openButton.title = chat.title;
    openButton.querySelector('.chat-item-title').textContent = chat.title;
    if (chat.running) {
      openButton.insertAdjacentHTML('afterbegin', '<span class="chat-item-spinner" title="Antwortet gerade">' + SVG_SPINNER + '</span>');
    }
    listEl.appendChild(item);
  }
}

export function chatGroupLabel(lastActiveAt, now) {
  var activeAt = new Date(lastActiveAt).getTime();
  var startOfToday = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  if (activeAt >= startOfToday) {
    return 'Heute';
  }

  var startOfWeek = new Date(now.getFullYear(), now.getMonth(), now.getDate() - WEEK_DAYS).getTime();
  if (activeAt >= startOfWeek) {
    return 'Letzte 7 Tage';
  }

  return 'Älter';
}

export function defaultVault(vaults, storedVault) {
  var fallbackVault = vaults[0].toolPrefix;
  for (var vaultIndex = 0; vaultIndex < vaults.length; vaultIndex++) {
    var toolPrefix = vaults[vaultIndex].toolPrefix;
    if (toolPrefix === storedVault) {
      return toolPrefix;
    }
    if (toolPrefix === PREFERRED_VAULT) {
      fallbackVault = toolPrefix;
    }
  }
  return fallbackVault;
}

function handleChatListClick(event, handlers) {
  var button = event.target.closest('button[data-action]');
  if (!button) {
    return;
  }

  var item = button.closest('.chat-item');
  var chatId = item.dataset.chatId;
  var title = item.querySelector('.chat-item-title').textContent;
  if (button.dataset.action === 'open') {
    handlers.onOpen(chatId);
    return;
  }

  if (button.dataset.action === 'rename') {
    var enteredTitle = prompt('Neuer Name für den Chat:', title);
    if (enteredTitle === null) {
      return;
    }

    var newTitle = enteredTitle.trim().slice(0, MAX_TITLE_LENGTH);
    if (!newTitle || newTitle === title) {
      return;
    }

    handlers.onRename(chatId, newTitle);
    return;
  }

  if (!confirm('Chat „' + title + '“ löschen? Verlauf und Dateien im Arbeitsordner gehen dabei verloren.')) {
    return;
  }

  handlers.onDelete(chatId);
}
