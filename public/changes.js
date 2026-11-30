(function () {
  var ICONS = {
    history: '<path d="M3 3v5h5"/><path d="M3.05 13A9 9 0 1 0 6 5.3L3 8"/><polyline points="12 7 12 12 16 14"/>',
    arrowLeft: '<line x1="19" y1="12" x2="5" y2="12"/><polyline points="12 19 5 12 12 5"/>',
    sun: '<circle cx="12" cy="12" r="5"/><line x1="12" y1="1" x2="12" y2="3"/><line x1="12" y1="21" x2="12" y2="23"/><line x1="4.22" y1="4.22" x2="5.64" y2="5.64"/><line x1="18.36" y1="18.36" x2="19.78" y2="19.78"/><line x1="1" y1="12" x2="3" y2="12"/><line x1="21" y1="12" x2="23" y2="12"/><line x1="4.22" y1="19.78" x2="5.64" y2="18.36"/><line x1="18.36" y1="5.64" x2="19.78" y2="4.22"/>',
    moon: '<path d="M21 12.79A9 9 0 1 1 11.21 3 7 7 0 0 0 21 12.79z"/>',
    filePlus: '<path d="M14.5 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V7.5L14.5 2z"/><polyline points="14 2 14 8 20 8"/><line x1="12" y1="18" x2="12" y2="12"/><line x1="9" y1="15" x2="15" y2="15"/>',
    fileMinus: '<path d="M14.5 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V7.5L14.5 2z"/><polyline points="14 2 14 8 20 8"/><line x1="9" y1="15" x2="15" y2="15"/>',
    pencil: '<path d="M12 20h9"/><path d="M16.5 3.5a2.12 2.12 0 0 1 3 3L7 19l-4 1 1-4L16.5 3.5z"/>',
    chevron: '<polyline points="9 18 15 12 9 6"/>',
    search: '<circle cx="11" cy="11" r="8"/><line x1="21" y1="21" x2="16.65" y2="16.65"/>',
    expand: '<polyline points="7 13 12 18 17 13"/><polyline points="7 6 12 11 17 6"/>',
    collapse: '<polyline points="17 11 12 6 7 11"/><polyline points="17 18 12 13 7 18"/>',
    lock: '<rect x="3" y="11" width="18" height="11" rx="2" ry="2"/><path d="M7 11V7a5 5 0 0 1 10 0v4"/>',
    alert: '<circle cx="12" cy="12" r="10"/><line x1="12" y1="8" x2="12" y2="12"/><line x1="12" y1="16" x2="12.01" y2="16"/>'
  };

  var vaultSelector = document.getElementById('vault-selector');
  var entryList = document.getElementById('entry-list');
  var detail = document.getElementById('detail');
  var themeButton = document.getElementById('btn-theme');
  var token = readToken();
  var currentPrefix = '';
  var currentEntry = null;
  var filterText = '';

  var badge = document.getElementById('page-badge');
  badge.appendChild(createIcon('history'));
  badge.appendChild(createText('span', 'Änderungen'));

  var chatButton = document.getElementById('btn-chat');
  chatButton.appendChild(createIcon('arrowLeft'));
  chatButton.appendChild(createText('span', 'Zum Chat'));

  themeButton.addEventListener('click', function () {
    var nextTheme = 'light';
    if (document.documentElement.getAttribute('data-theme') === 'light') {
      nextTheme = 'dark';
    }

    document.documentElement.setAttribute('data-theme', nextTheme);
    try {
      localStorage.setItem('theme', nextTheme);
    } catch {}
    updateThemeButton();
  });
  updateThemeButton();

  apiGet('/api/vaults').then(function (vaultResponse) {
    if (!vaultResponse) {
      return;
    }
    if (vaultResponse.vaults.length === 0) {
      showState(detail, 'alert', 'Keine Vaults', 'Der Server hat keine Vaults geladen.');
      return;
    }

    for (var vaultIndex = 0; vaultIndex < vaultResponse.vaults.length; vaultIndex++) {
      vaultSelector.appendChild(createVaultSegment(vaultResponse.vaults[vaultIndex]));
    }
    vaultSelector.classList.remove('hidden');
    vaultSelector.firstChild.click();
  });

  function readToken() {
    try {
      return sessionStorage.getItem('docsvaultToken');
    } catch {
      return null;
    }
  }

  function updateThemeButton() {
    clear(themeButton);
    if (document.documentElement.getAttribute('data-theme') === 'light') {
      themeButton.appendChild(createIcon('moon'));
      themeButton.title = 'Dark Mode';
      return;
    }

    themeButton.appendChild(createIcon('sun'));
    themeButton.title = 'Light Mode';
  }

  function apiGet(url) {
    var headers = {};
    if (token) {
      headers.Authorization = 'Bearer ' + token;
    }

    return fetch(url, { headers: headers }).then(function (response) {
      if (response.status === 401) {
        askForToken();
        return null;
      }
      if (!response.ok) {
        showState(detail, 'alert', 'Fehler beim Laden', 'Der Server antwortete mit Status ' + response.status + '.');
        return null;
      }

      return response.json();
    }).catch(function () {
      showState(detail, 'alert', 'Server nicht erreichbar', 'Prüfe die Verbindung und lade die Seite neu.');
      return null;
    });
  }

  function askForToken() {
    clear(entryList);
    showState(detail, 'lock', 'API Token erforderlich', 'Der Server verlangt einen Token, um den Verlauf anzuzeigen.');

    var box = document.createElement('div');
    box.className = 'token-box';
    var input = document.createElement('input');
    input.type = 'password';
    input.placeholder = 'API_TOKEN';
    box.appendChild(input);

    var button = createText('button', 'Weiter');
    button.addEventListener('click', function () {
      try {
        sessionStorage.setItem('docsvaultToken', input.value.trim());
      } catch {}
      window.location.reload();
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
    clear(entryList);
    clear(detail);

    apiGet('/api/' + prefix + '/changes').then(function (historyResponse) {
      if (!historyResponse) {
        return;
      }
      if (!historyResponse.enabled) {
        clear(entryList);
        entryList.appendChild(createText('div', 'Verlauf deaktiviert.', 'sidebar-note'));
        showState(detail, 'alert', 'Änderungsverlauf ist nicht aktiviert', 'Setze auf dem Server die Umgebungsvariable DATA_DIR und mounte dafür ein Volume.');
        return;
      }
      if (historyResponse.entries.length === 0) {
        clear(entryList);
        entryList.appendChild(createText('div', 'Noch keine Einträge.', 'sidebar-note'));
        showState(detail, 'history', 'Noch keine Änderungen', 'Der Verlauf beginnt mit dem nächsten Deploy, bei dem sich der Inhalt dieses Vaults ändert.');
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
    chips.appendChild(createChip('added', 'filePlus', entry.added.length));
    chips.appendChild(createChip('changed', 'pencil', entry.changed.length));
    chips.appendChild(createChip('removed', 'fileMinus', entry.removed.length));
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
    var prefix = currentPrefix;
    apiGet('/api/' + prefix + '/changes/' + encodeURIComponent(id)).then(function (entry) {
      if (!entry || prefix !== currentPrefix) {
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
    tiles.appendChild(createTile('added', 'filePlus', currentEntry.added.length, 'Neue Seiten'));
    tiles.appendChild(createTile('changed', 'pencil', currentEntry.changed.length, 'Geänderte Seiten'));
    tiles.appendChild(createTile('removed', 'fileMinus', currentEntry.removed.length, 'Entfernte Seiten'));
    detail.appendChild(tiles);

    var toolbar = document.createElement('div');
    toolbar.className = 'toolbar';
    var searchBox = document.createElement('label');
    searchBox.className = 'search-box';
    searchBox.appendChild(createIcon('search'));
    var input = document.createElement('input');
    input.type = 'search';
    input.placeholder = 'Seiten filtern';
    input.addEventListener('input', function () {
      filterText = input.value.trim().toLowerCase();
      renderGroups();
    });
    searchBox.appendChild(input);
    toolbar.appendChild(searchBox);
    toolbar.appendChild(createToolbarButton('expand', 'Alle öffnen', true));
    toolbar.appendChild(createToolbarButton('collapse', 'Alle schließen', false));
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
      showState(groups, 'search', 'Keine Treffer', 'Kein Dateipfad enthält diesen Filter.');
      return;
    }

    if (added.length > 0) {
      groups.appendChild(createPathGroup('added', 'filePlus', 'Neue Seiten', added));
    }
    if (changed.length > 0) {
      var changedGroup = createGroup('changed', 'pencil', 'Geänderte Seiten', changed.length);
      for (var fileIndex = 0; fileIndex < changed.length; fileIndex++) {
        changedGroup.appendChild(createFileBlock(changed[fileIndex], currentEntry.diffs[changed[fileIndex].path]));
      }
      groups.appendChild(changedGroup);
    }
    if (removed.length > 0) {
      groups.appendChild(createPathGroup('removed', 'fileMinus', 'Entfernte Seiten', removed));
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
    return !filterText || path.toLowerCase().indexOf(filterText) !== -1;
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
    var chevron = createIcon('chevron');
    chevron.classList.add('chevron');
    summary.appendChild(chevron);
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
      if (line.indexOf('@@') === 0) {
        lineElement.className = 'line-hunk';
      } else if (line.charAt(0) === '+') {
        lineElement.className = 'line-add';
      } else if (line.charAt(0) === '-') {
        lineElement.className = 'line-del';
      }
      body.appendChild(lineElement);
    }
    if (diff.truncated) {
      body.appendChild(createText('div', 'Diff gekürzt, weitere Änderungen werden nicht angezeigt.', 'line-note'));
    }
    return body;
  }

  // icon markup comes from the constant table above, never from server data
  function createIcon(name) {
    var template = document.createElement('template');
    template.innerHTML = '<svg class="icon" viewBox="0 0 24 24" aria-hidden="true">' + ICONS[name] + '</svg>';
    return template.content.firstChild;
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
})();
