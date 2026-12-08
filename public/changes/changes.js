import { apiFetch, setApiToken } from '../chat/api.js';
import { SVG_ALERT, SVG_ARROW_LEFT, SVG_CHEVRON, SVG_COLLAPSE, SVG_EXPAND, SVG_FILE_MINUS, SVG_FILE_PLUS, SVG_HISTORY, SVG_LOCK, SVG_MOON, SVG_PENCIL, SVG_SEARCH, SVG_SUN } from '../chat/icons.js';

var vaultSelector = document.getElementById('vault-selector');
var entryList = document.getElementById('entry-list');
var detail = document.getElementById('detail');
var themeButton = document.getElementById('btn-theme');
var currentPrefix = '';
var entriesRequestId = 0;
var entryRequestId = 0;
var currentEntry = null;
var filterText = '';

var badge = document.getElementById('page-badge');
badge.appendChild(createIcon(SVG_HISTORY));
badge.appendChild(createText('span', 'Änderungen'));

var chatButton = document.getElementById('btn-chat');
chatButton.appendChild(createIcon(SVG_ARROW_LEFT));
chatButton.appendChild(createText('span', 'Zum Chat'));

themeButton.addEventListener('click', function () {
  var nextTheme = 'light';
  if (document.documentElement.getAttribute('data-theme') === 'light') {
    nextTheme = 'dark';
  }

  document.documentElement.setAttribute('data-theme', nextTheme);
  try {
    localStorage.setItem('theme', nextTheme);
  } catch {
  }
  updateThemeButton();
});
updateThemeButton();
loadVaults();

function updateThemeButton() {
  clear(themeButton);
  if (document.documentElement.getAttribute('data-theme') === 'light') {
    themeButton.appendChild(createIcon(SVG_MOON));
    themeButton.title = 'Dark Mode';
    return;
  }

  themeButton.appendChild(createIcon(SVG_SUN));
  themeButton.title = 'Light Mode';
}

function loadVaults() {
  apiGet('/api/vaults').then(function (vaultResponse) {
    if (!vaultResponse) {
      return;
    }

    if (vaultResponse.vaults.length === 0) {
      showState(detail, SVG_ALERT, 'Keine Vaults', 'Der Server hat keine Vaults geladen.');
      return;
    }

    clear(vaultSelector);
    for (var vaultIndex = 0; vaultIndex < vaultResponse.vaults.length; vaultIndex++) {
      vaultSelector.appendChild(createVaultSegment(vaultResponse.vaults[vaultIndex]));
    }
    vaultSelector.classList.remove('hidden');
    vaultSelector.firstChild.click();
  });
}

function apiGet(url) {
  return apiFetch(url).then(function (response) {
    if (response.status === 401) {
      askForToken();
      return null;
    }

    if (!response.ok) {
      showState(detail, SVG_ALERT, 'Fehler beim Laden', 'Der Server antwortete mit Status ' + response.status + '.');
      return null;
    }

    return response.json();
  }).catch(function () {
    showState(detail, SVG_ALERT, 'Server nicht erreichbar', 'Prüfe die Verbindung und lade die Seite neu.');
    return null;
  });
}

function askForToken() {
  clear(entryList);
  showState(detail, SVG_LOCK, 'API Token erforderlich', 'Der Server verlangt einen Token, um den Verlauf anzuzeigen.');

  var box = document.createElement('div');
  box.className = 'token-box';
  var input = document.createElement('input');
  input.type = 'password';
  input.placeholder = 'API_TOKEN';
  box.appendChild(input);

  var button = createText('button', 'Weiter');
  button.addEventListener('click', function () {
    setApiToken(input.value.trim());
    loadVaults();
  });
  box.appendChild(button);
  detail.firstChild.appendChild(box);
}

function showState(container, icon, title, message) {
  clear(container);
  var state = document.createElement('div');
  state.className = 'state';
  state.appendChild(createIcon(icon));
  state.appendChild(createText('h2', title));
  state.appendChild(createText('p', message));
  container.appendChild(state);
}

function createVaultSegment(vault) {
  var button = createText('button', vault.name, 'vault-segment');
  button.addEventListener('click', function () {
    var active = vaultSelector.querySelector('.vault-segment.active');
    if (active) {
      active.classList.remove('active');
    }
    button.classList.add('active');
    loadEntries(vault.toolPrefix);
  });
  return button;
}

function loadEntries(prefix) {
  currentPrefix = prefix;
  entriesRequestId++;
  entryRequestId++;
  var requestId = entriesRequestId;
  clear(entryList);
  clear(detail);

  apiGet('/api/' + prefix + '/changes').then(function (historyResponse) {
    if (!historyResponse || requestId !== entriesRequestId) {
      return;
    }

    if (!historyResponse.enabled) {
      entryList.appendChild(createText('div', 'Verlauf deaktiviert.', 'sidebar-note'));
      showState(detail, SVG_ALERT, 'Änderungsverlauf ist nicht aktiviert', 'Setze auf dem Server die Umgebungsvariable DATA_DIR und mounte dafür ein Volume.');
      return;
    }

    if (historyResponse.entries.length === 0) {
      entryList.appendChild(createText('div', 'Noch keine Einträge.', 'sidebar-note'));
      showState(detail, SVG_HISTORY, 'Noch keine Änderungen', 'Der Verlauf beginnt mit dem nächsten Deploy, bei dem sich der Inhalt dieses Vaults ändert.');
      return;
    }

    for (var entryIndex = 0; entryIndex < historyResponse.entries.length; entryIndex++) {
      entryList.appendChild(createEntryButton(historyResponse.entries[entryIndex]));
    }
    entryList.firstChild.click();
  });
}

function createEntryButton(entry) {
  var button = document.createElement('button');
  button.className = 'entry';
  button.appendChild(createText('div', formatDate(entry.at), 'entry-date'));
  button.appendChild(createText('div', formatRelative(entry.at), 'entry-relative'));

  var chips = document.createElement('div');
  chips.className = 'chips';
  chips.appendChild(createChip('added', SVG_FILE_PLUS, entry.added.length));
  chips.appendChild(createChip('changed', SVG_PENCIL, entry.changed.length));
  chips.appendChild(createChip('removed', SVG_FILE_MINUS, entry.removed.length));
  button.appendChild(chips);

  button.addEventListener('click', function () {
    var active = entryList.querySelector('.entry.active');
    if (active) {
      active.classList.remove('active');
    }
    button.classList.add('active');
    loadEntry(entry.id);
  });
  return button;
}

function createChip(kind, icon, count) {
  var chip = document.createElement('span');
  chip.className = 'chip ' + kind;
  chip.appendChild(createIcon(icon));
  chip.appendChild(document.createTextNode(count));
  return chip;
}

function loadEntry(id) {
  entryRequestId++;
  var requestId = entryRequestId;
  apiGet('/api/' + currentPrefix + '/changes/' + encodeURIComponent(id)).then(function (entry) {
    if (!entry || requestId !== entryRequestId) {
      return;
    }

    currentEntry = entry;
    filterText = '';
    renderEntry();
  });
}

function renderEntry() {
  clear(detail);
  detail.scrollTop = 0;

  var head = document.createElement('div');
  head.className = 'detail-head';
  var titleBox = document.createElement('div');
  titleBox.appendChild(createText('h2', formatDate(currentEntry.at)));
  titleBox.appendChild(createText('div', formatRelative(currentEntry.at), 'sub'));
  head.appendChild(titleBox);
  detail.appendChild(head);

  var tiles = document.createElement('div');
  tiles.className = 'tiles';
  tiles.appendChild(createTile('added', SVG_FILE_PLUS, currentEntry.added.length, 'Neue Seiten'));
  tiles.appendChild(createTile('changed', SVG_PENCIL, currentEntry.changed.length, 'Geänderte Seiten'));
  tiles.appendChild(createTile('removed', SVG_FILE_MINUS, currentEntry.removed.length, 'Entfernte Seiten'));
  detail.appendChild(tiles);

  var toolbar = document.createElement('div');
  toolbar.className = 'toolbar';
  var searchBox = document.createElement('label');
  searchBox.className = 'search-box';
  searchBox.appendChild(createIcon(SVG_SEARCH));
  var input = document.createElement('input');
  input.type = 'search';
  input.placeholder = 'Seiten filtern';
  input.addEventListener('input', function () {
    filterText = input.value.trim().toLowerCase();
    renderGroups();
  });
  searchBox.appendChild(input);
  toolbar.appendChild(searchBox);
  toolbar.appendChild(createToolbarButton(SVG_EXPAND, 'Alle öffnen', true));
  toolbar.appendChild(createToolbarButton(SVG_COLLAPSE, 'Alle schließen', false));
  detail.appendChild(toolbar);

  var groups = document.createElement('div');
  groups.id = 'groups';
  detail.appendChild(groups);
  renderGroups();
}

function createTile(kind, icon, count, label) {
  var tile = document.createElement('div');
  tile.className = 'tile ' + kind;
  var iconWrap = document.createElement('div');
  iconWrap.className = 'icon-wrap';
  iconWrap.appendChild(createIcon(icon));
  tile.appendChild(iconWrap);

  var text = document.createElement('div');
  text.appendChild(createText('div', count, 'tile-count'));
  text.appendChild(createText('div', label, 'tile-label'));
  tile.appendChild(text);
  return tile;
}

function createToolbarButton(icon, label, open) {
  var button = document.createElement('button');
  button.className = 'header-btn';
  button.title = label;
  button.appendChild(createIcon(icon));
  button.appendChild(createText('span', label));
  button.addEventListener('click', function () {
    var files = document.querySelectorAll('details.file');
    for (var fileIndex = 0; fileIndex < files.length; fileIndex++) {
      files[fileIndex].open = open;
    }
  });
  return button;
}

function renderGroups() {
  var groups = document.getElementById('groups');
  clear(groups);

  var added = filterPaths(currentEntry.added);
  var removed = filterPaths(currentEntry.removed);
  var changed = [];
  for (var changedIndex = 0; changedIndex < currentEntry.changed.length; changedIndex++) {
    var changedFile = currentEntry.changed[changedIndex];
    if (matchesFilter(changedFile.path)) {
      changed.push(changedFile);
    }
  }

  if (added.length + removed.length + changed.length === 0) {
    showState(groups, SVG_SEARCH, 'Keine Treffer', 'Kein Dateipfad enthält diesen Filter.');
    return;
  }

  if (added.length > 0) {
    groups.appendChild(createPathGroup('added', SVG_FILE_PLUS, 'Neue Seiten', added));
  }
  if (changed.length > 0) {
    var changedGroup = createGroup('changed', SVG_PENCIL, 'Geänderte Seiten', changed.length);
    for (var fileIndex = 0; fileIndex < changed.length; fileIndex++) {
      changedGroup.appendChild(createFileBlock(changed[fileIndex], currentEntry.diffs[changed[fileIndex].path]));
    }
    groups.appendChild(changedGroup);
  }
  if (removed.length > 0) {
    groups.appendChild(createPathGroup('removed', SVG_FILE_MINUS, 'Entfernte Seiten', removed));
  }
}

function filterPaths(paths) {
  var matchingPaths = [];
  for (var pathIndex = 0; pathIndex < paths.length; pathIndex++) {
    if (matchesFilter(paths[pathIndex])) {
      matchingPaths.push(paths[pathIndex]);
    }
  }
  return matchingPaths;
}

function matchesFilter(path) {
  return !filterText || path.toLowerCase().includes(filterText);
}

function createPathGroup(kind, icon, title, paths) {
  var group = createGroup(kind, icon, title, paths.length);
  for (var pathIndex = 0; pathIndex < paths.length; pathIndex++) {
    var row = document.createElement('div');
    row.className = 'path-row ' + kind;
    row.appendChild(createIcon(icon));
    row.appendChild(createText('span', paths[pathIndex]));
    group.appendChild(row);
  }
  return group;
}

function createGroup(kind, icon, title, count) {
  var group = document.createElement('div');
  group.className = 'group';
  var heading = document.createElement('div');
  heading.className = 'group-title ' + kind;
  heading.appendChild(createIcon(icon));
  heading.appendChild(document.createTextNode(title + ' (' + count + ')'));
  group.appendChild(heading);
  return group;
}

function createFileBlock(file, diff) {
  var block = document.createElement('details');
  block.className = 'file';

  var summary = document.createElement('summary');
  summary.appendChild(createIcon(SVG_CHEVRON));
  summary.appendChild(createText('span', file.path, 'path'));
  summary.appendChild(createText('span', '+' + file.additions, 'stat plus'));
  summary.appendChild(createText('span', '-' + file.deletions, 'stat minus'));
  block.appendChild(summary);

  var built = false;
  block.addEventListener('toggle', function () {
    if (!block.open || built) {
      return;
    }

    built = true;
    block.appendChild(createDiffBody(diff));
  });
  return block;
}

function createDiffBody(diff) {
  var body = document.createElement('div');
  body.className = 'diff';
  if (!diff) {
    return body;
  }

  for (var lineIndex = 0; lineIndex < diff.lines.length; lineIndex++) {
    var line = diff.lines[lineIndex];
    var lineElement = createText('div', line);
    if (line.startsWith('@@')) {
      lineElement.className = 'line-hunk';
    } else if (line.startsWith('+')) {
      lineElement.className = 'line-add';
    } else if (line.startsWith('-')) {
      lineElement.className = 'line-del';
    }
    body.appendChild(lineElement);
  }
  if (diff.truncated) {
    body.appendChild(createText('div', 'Diff gekürzt, weitere Änderungen werden nicht angezeigt.', 'line-note'));
  }
  return body;
}

function createIcon(svg) {
  var template = document.createElement('template');
  template.innerHTML = svg;
  var icon = template.content.firstChild;
  icon.classList.add('icon');
  icon.setAttribute('aria-hidden', 'true');
  return icon;
}

function createText(tag, text, className) {
  var element = document.createElement(tag);
  element.textContent = text;
  if (className) {
    element.className = className;
  }
  return element;
}

function clear(element) {
  while (element.firstChild) {
    element.removeChild(element.firstChild);
  }
}

function formatDate(iso) {
  return new Date(iso).toLocaleString('de-DE', { dateStyle: 'long', timeStyle: 'short' });
}

function formatRelative(iso) {
  var seconds = Math.round((new Date(iso).getTime() - Date.now()) / 1000);
  var formatter = new Intl.RelativeTimeFormat('de', { numeric: 'auto' });
  var units = [{ name: 'day', seconds: 86400 }, { name: 'hour', seconds: 3600 }, { name: 'minute', seconds: 60 }];
  for (var unitIndex = 0; unitIndex < units.length; unitIndex++) {
    var unit = units[unitIndex];
    if (Math.abs(seconds) >= unit.seconds) {
      return formatter.format(Math.round(seconds / unit.seconds), unit.name);
    }
  }
  return formatter.format(seconds, 'second');
}
