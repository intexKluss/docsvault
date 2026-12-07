import { SVG_PENCIL, SVG_SPINNER, SVG_TRASH } from './icons.js';

var WEEK_DAYS = 7;

export function renderChatList(listEl, chats, activeChatId) {
  listEl.textContent = '';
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

    var chatItemEl = document.createElement('div');
    chatItemEl.className = 'chat-item';
    chatItemEl.classList.toggle('active', chat.id === activeChatId);
    chatItemEl.dataset.chatId = chat.id;
    chatItemEl.innerHTML = '<button type="button" class="chat-item-open" data-action="open"><span class="chat-item-title"></span></button>'
      + '<button type="button" class="chat-item-action" data-action="rename" title="Umbenennen" aria-label="Chat umbenennen">' + SVG_PENCIL + '</button>'
      + '<button type="button" class="chat-item-action" data-action="delete" title="Löschen" aria-label="Chat löschen">' + SVG_TRASH + '</button>';

    var openButton = chatItemEl.querySelector('.chat-item-open');
    openButton.title = chat.title;
    openButton.querySelector('.chat-item-title').textContent = chat.title;
    if (chat.running) {
      openButton.insertAdjacentHTML('afterbegin', '<span class="chat-item-spinner" title="Antwortet gerade">' + SVG_SPINNER + '</span>');
    }
    listEl.appendChild(chatItemEl);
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
