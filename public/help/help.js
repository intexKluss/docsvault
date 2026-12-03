var STICKY_OFFSET = 56;
var HEADER_HEIGHT = 56;
var SANITIZE_OPTIONS = {
  ALLOWED_URI_REGEXP: /^(?:https?|mailto|tel|#|\/|\.\/|\.\.\/)/i,
  FORBID_TAGS: ['svg', 'math', 'form', 'iframe', 'object', 'embed'],
  FORBID_ATTR: ['style'],
  ADD_ATTR: ['target', 'rel'],
};

var navEl = document.querySelector('.help-nav');
var articleEl = document.querySelector('.help-article');
var tocEl = document.querySelector('.help-toc-bar');
var tocMobileEl = document.querySelector('.help-toc-mobile');
var tocMobileListEl = document.querySelector('.help-toc-mobile-list');
var footerEl = document.querySelector('.help-footer');
var sidebarEl = document.querySelector('.help-sidebar');
var overlayEl = document.querySelector('.help-sidebar-overlay');
var sidebarToggleEl = document.querySelector('.help-sidebar-toggle');
var themeButtonEl = document.querySelector('.help-theme-toggle');
var searchInputEl = document.querySelector('.help-search');
var searchResultsEl = document.querySelector('.help-search-results');
var mainEl = document.querySelector('main');

var chapters = [];
var chapterTexts = Object.create(null);
var currentId = null;
var chaptersReady = false;
var activeNavEl = null;
var scrollHeadingTimer = null;
var searchTimer = null;
var tocObserver = null;
var tocLinkMap = Object.create(null);
var activeTocLink = null;
var scrollSpyLocked = false;

fetch('chapters.json').then(function (response) {
  if (!response.ok) {
    throw new Error('Failed to load chapters.json');
  }

  return response.json();
}).then(function (config) {
  buildNav(config.chapters, navEl);
  flattenChapters(config.chapters);

  var preloads = [];
  for (var chapterIndex = 0; chapterIndex < chapters.length; chapterIndex++) {
    preloads.push(preloadChapterText(chapters[chapterIndex]));
  }
  Promise.all(preloads).then(function () {
    chaptersReady = true;
  });

  navigateFromHash();
  if (chapters.length === 0) {
    document.documentElement.classList.add('help-ready');
  }

  var footerHtml = 'made by intex';
  if (config.version) {
    footerHtml += ' &middot; ' + escapeHtml(config.version);
  }
  footerEl.innerHTML = footerHtml;
}).catch(function () {
  articleEl.innerHTML = '<p>Die Kapitel konnten nicht geladen werden.</p>';
  document.documentElement.classList.add('help-ready');
});

navEl.addEventListener('click', function (event) {
  var navItem = event.target.closest('.help-nav-item');
  if (!navItem) {
    return;
  }

  if (!navItem.classList.contains('help-nav-group-toggle')) {
    event.preventDefault();
    navigate(navItem.dataset.id);
    return;
  }

  var childList = navItem.nextElementSibling;
  if (event.target.closest('.chevron') || !navItem.dataset.id) {
    var expanded = navItem.classList.toggle('expanded');
    childList.classList.toggle('expanded');
    navItem.setAttribute('aria-expanded', String(expanded));
    return;
  }

  navItem.classList.add('expanded');
  childList.classList.add('expanded');
  navItem.setAttribute('aria-expanded', 'true');
  navigate(navItem.dataset.id);
});

window.addEventListener('hashchange', navigateFromHash);

articleEl.addEventListener('click', function (event) {
  var copyButton = event.target.closest('.help-copy-btn');
  if (!copyButton || !navigator.clipboard) {
    return;
  }

  var pre = copyButton.closest('pre');
  var code = pre.querySelector('code');
  var copyText = pre.textContent;
  if (code) {
    copyText = code.textContent;
  }

  navigator.clipboard.writeText(copyText).then(function () {
    copyButton.textContent = 'Kopiert';
    setTimeout(function () {
      copyButton.textContent = 'Kopieren';
    }, 1500);
  });
});

tocEl.addEventListener('click', function (event) {
  var tocLink = event.target.closest('a[data-heading-id]');
  if (!tocLink) {
    return;
  }

  event.preventDefault();
  setActiveTocLink(tocLink);
  scrollToHeading(tocLink.dataset.headingId);
});

tocMobileListEl.addEventListener('click', function (event) {
  var mobileLink = event.target.closest('a[data-heading-id]');
  if (!mobileLink) {
    return;
  }

  event.preventDefault();
  var headingId = mobileLink.dataset.headingId;
  setActiveTocLink(tocLinkMap[headingId]);
  scrollToHeading(headingId);
  tocMobileEl.open = false;
});

searchInputEl.addEventListener('input', function () {
  clearTimeout(searchTimer);
  var query = searchInputEl.value.trim().slice(0, 200).toLocaleLowerCase('de');
  if (query.length < 2) {
    searchResultsEl.classList.remove('active');
    searchResultsEl.innerHTML = '';
    return;
  }

  if (!chaptersReady) {
    searchResultsEl.innerHTML = '<div class="help-search-empty">Suche wird vorbereitet...</div>';
    searchResultsEl.classList.add('active');
    return;
  }

  searchTimer = setTimeout(function () {
    performSearch(query);
  }, 150);
});

searchInputEl.addEventListener('keydown', function (event) {
  if (event.key !== 'Escape') {
    return;
  }

  searchInputEl.value = '';
  searchResultsEl.classList.remove('active');
  searchInputEl.blur();
});

document.addEventListener('click', function (event) {
  if (event.target.closest('.help-search-wrapper')) {
    return;
  }

  searchResultsEl.classList.remove('active');
});

searchResultsEl.addEventListener('click', function (event) {
  var result = event.target.closest('.help-search-result');
  if (!result) {
    return;
  }

  event.preventDefault();
  searchInputEl.value = '';
  searchResultsEl.classList.remove('active');
  navigate(result.getAttribute('href').slice(1));
});

sidebarToggleEl.addEventListener('click', function () {
  var open = sidebarEl.classList.toggle('open');
  sidebarToggleEl.setAttribute('aria-expanded', String(open));
});

overlayEl.addEventListener('click', closeSidebar);

window.addEventListener('resize', function () {
  if (window.innerWidth > 768) {
    closeSidebar();
  }
});

themeButtonEl.addEventListener('click', function () {
  var theme = 'light';
  if (document.documentElement.getAttribute('data-theme') === 'light') {
    theme = 'dark';
  }

  document.documentElement.setAttribute('data-theme', theme);
  localStorage.setItem('theme', theme);
});

document.addEventListener('keydown', function (event) {
  if (event.key === 'Escape' && sidebarEl.classList.contains('open')) {
    closeSidebar();
    return;
  }

  var isSearchShortcut = (event.ctrlKey || event.metaKey) && event.key === 'k';
  if (!isSearchShortcut) {
    return;
  }

  if (event.target !== searchInputEl && event.target.matches('input,textarea,[contenteditable],[contenteditable="true"]')) {
    return;
  }

  event.preventDefault();
  searchInputEl.focus();
});

function buildNav(items, parentList) {
  for (var itemIndex = 0; itemIndex < items.length; itemIndex++) {
    var item = items[itemIndex];
    var listItem = document.createElement('li');
    if (!item.children || item.children.length === 0) {
      var link = document.createElement('a');
      link.className = 'help-nav-item';
      link.href = '#' + item.id;
      link.textContent = item.title;
      link.dataset.id = item.id;
      listItem.appendChild(link);
      parentList.appendChild(listItem);
      continue;
    }

    var groupToggle = document.createElement('button');
    groupToggle.className = 'help-nav-item help-nav-group-toggle';
    groupToggle.setAttribute('aria-expanded', 'false');
    groupToggle.innerHTML = '<svg class="chevron" width="12" height="12" viewBox="0 0 12 12" fill="currentColor"><path d="M4 2l4 4-4 4"/></svg> ' + escapeHtml(item.title);
    if (item.file) {
      groupToggle.dataset.id = item.id;
    }
    listItem.appendChild(groupToggle);

    var childList = document.createElement('ul');
    childList.className = 'help-nav-children';
    buildNav(item.children, childList);
    listItem.appendChild(childList);
    parentList.appendChild(listItem);
  }
}

function flattenChapters(items) {
  for (var itemIndex = 0; itemIndex < items.length; itemIndex++) {
    var item = items[itemIndex];
    if (item.file && isSafeChapterFile(item.file)) {
      chapters.push({ id: item.id, title: item.title, file: item.file });
    }
    if (item.children) {
      flattenChapters(item.children);
    }
  }
}

function isSafeChapterFile(file) {
  if (typeof file !== 'string') {
    return false;
  }

  if (!/^[\w./-]+\.md$/.test(file)) {
    return false;
  }

  var parts = file.split('/');
  var depth = 0;
  for (var partIndex = 0; partIndex < parts.length; partIndex++) {
    var part = parts[partIndex];
    if (part === '' || part === '.') {
      continue;
    }
    if (part !== '..') {
      depth++;
      continue;
    }

    depth--;
    if (depth < 0) {
      return false;
    }
  }
  return true;
}

function preloadChapterText(chapter) {
  return fetch(chapter.file).then(function (response) {
    if (!response.ok) {
      return '';
    }

    return response.text();
  }).then(function (text) {
    chapterTexts[chapter.id] = text;
  }).catch(function () {
    chapterTexts[chapter.id] = '';
  });
}

function navigateFromHash() {
  var hash = window.location.hash.slice(1);
  try {
    hash = decodeURIComponent(hash);
  } catch {
  }
  if (hash === currentId) {
    return;
  }

  navigate(hash);
}

function navigate(id) {
  var chapterIndex = -1;
  for (var index = 0; index < chapters.length; index++) {
    if (chapters[index].id === id) {
      chapterIndex = index;
      break;
    }
  }
  if (chapterIndex === -1) {
    if (chapters.length > 0) {
      navigate(chapters[0].id);
    }
    return;
  }

  var chapter = chapters[chapterIndex];
  currentId = id;
  if (window.location.hash.slice(1) !== id) {
    window.location.hash = id;
  }
  closeSidebar();
  setActiveNav(id);

  var cachedText = chapterTexts[id];
  var textRequest = Promise.resolve(cachedText);
  if (!cachedText) {
    textRequest = fetch(chapter.file).then(function (response) {
      if (!response.ok) {
        return '# Nicht gefunden';
      }

      return response.text();
    });
  }

  textRequest.then(function (markdown) {
    if (id !== currentId) {
      return;
    }

    chapterTexts[id] = markdown;
    scrollSpyLocked = true;
    renderMarkdown(markdown);
    buildToc();
    buildPrevNext(chapterIndex);
    document.documentElement.classList.add('help-ready');
    window.scrollTo(0, 0);
    mainEl.focus({ preventScroll: true });
  }).catch(function () {
    if (id !== currentId) {
      return;
    }

    articleEl.innerHTML = '<p>Das Kapitel konnte nicht geladen werden.</p>';
    document.documentElement.classList.add('help-ready');
  });
}

function closeSidebar() {
  sidebarEl.classList.remove('open');
  sidebarToggleEl.setAttribute('aria-expanded', 'false');
}

function setActiveNav(id) {
  if (activeNavEl) {
    activeNavEl.classList.remove('active');
  }

  var navItem = navEl.querySelector('[data-id="' + CSS.escape(id) + '"]');
  if (!navItem) {
    return;
  }

  navItem.classList.add('active');
  activeNavEl = navItem;
  var childList = navItem.closest('.help-nav-children');
  while (childList) {
    childList.classList.add('expanded');
    childList.previousElementSibling.classList.add('expanded');
    childList.previousElementSibling.setAttribute('aria-expanded', 'true');
    childList = childList.parentElement.closest('.help-nav-children');
  }
}

function renderMarkdown(markdown) {
  articleEl.innerHTML = DOMPurify.sanitize(marked.parse(markdown), SANITIZE_OPTIONS);

  var usedIds = Object.create(null);
  var headings = articleEl.querySelectorAll('h1, h2, h3, h4');
  for (var headingIndex = 0; headingIndex < headings.length; headingIndex++) {
    var heading = headings[headingIndex];
    if (heading.id) {
      usedIds[heading.id] = true;
      continue;
    }

    var slug = heading.textContent.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
    var headingId = slug;
    var suffix = 1;
    while (usedIds[headingId]) {
      headingId = slug + '-' + suffix;
      suffix++;
    }
    heading.id = headingId;
    usedIds[headingId] = true;
  }

  var preBlocks = articleEl.querySelectorAll('pre');
  for (var blockIndex = 0; blockIndex < preBlocks.length; blockIndex++) {
    var copyButton = document.createElement('button');
    copyButton.className = 'help-copy-btn';
    copyButton.type = 'button';
    copyButton.textContent = 'Kopieren';
    preBlocks[blockIndex].appendChild(copyButton);
  }
}

function buildToc() {
  if (tocObserver) {
    tocObserver.disconnect();
    tocObserver = null;
  }
  tocLinkMap = Object.create(null);
  activeTocLink = null;

  var headings = articleEl.querySelectorAll('h2');
  if (headings.length < 2) {
    tocEl.classList.remove('active');
    tocEl.innerHTML = '';
    tocMobileEl.hidden = true;
    tocMobileListEl.innerHTML = '';
    requestAnimationFrame(function () {
      scrollSpyLocked = false;
    });
    return;
  }

  var tocInner = document.createElement('div');
  tocInner.className = 'help-toc-bar-inner';
  tocMobileListEl.innerHTML = '';
  for (var headingIndex = 0; headingIndex < headings.length; headingIndex++) {
    var heading = headings[headingIndex];
    var tocLink = document.createElement('a');
    tocLink.href = '#' + heading.id;
    tocLink.dataset.headingId = heading.id;
    tocLink.textContent = heading.textContent;
    tocInner.appendChild(tocLink);
    tocLinkMap[heading.id] = tocLink;

    var mobileItem = document.createElement('li');
    var mobileLink = document.createElement('a');
    mobileLink.href = '#' + heading.id;
    mobileLink.dataset.headingId = heading.id;
    mobileLink.textContent = heading.textContent;
    mobileItem.appendChild(mobileLink);
    tocMobileListEl.appendChild(mobileItem);
  }

  tocEl.innerHTML = '';
  tocEl.appendChild(tocInner);
  tocEl.classList.add('active');
  tocMobileEl.hidden = false;

  tocObserver = new IntersectionObserver(function (entries) {
    if (scrollSpyLocked) {
      return;
    }

    for (var entryIndex = 0; entryIndex < entries.length; entryIndex++) {
      if (!entries[entryIndex].isIntersecting) {
        continue;
      }

      var visibleLink = tocLinkMap[entries[entryIndex].target.id];
      if (visibleLink) {
        setActiveTocLink(visibleLink);
      }
    }
  }, { rootMargin: '-' + STICKY_OFFSET + 'px 0px -60% 0px' });
  for (var observedIndex = 0; observedIndex < headings.length; observedIndex++) {
    tocObserver.observe(headings[observedIndex]);
  }

  requestAnimationFrame(function () {
    requestAnimationFrame(function () {
      scrollSpyLocked = false;
    });
  });
}

function setActiveTocLink(tocLink) {
  if (activeTocLink === tocLink) {
    return;
  }

  if (activeTocLink) {
    activeTocLink.classList.remove('active');
  }
  tocLink.classList.add('active');
  activeTocLink = tocLink;

  var barRect = tocEl.getBoundingClientRect();
  var linkRect = tocLink.getBoundingClientRect();
  if (linkRect.left >= barRect.left && linkRect.right <= barRect.right) {
    return;
  }

  var offset = linkRect.left - barRect.left - (barRect.width / 2) + (linkRect.width / 2);
  tocEl.scrollBy({ left: offset, behavior: 'smooth' });
}

function buildPrevNext(chapterIndex) {
  var oldPrevNext = document.querySelector('.help-prev-next');
  if (oldPrevNext) {
    oldPrevNext.remove();
  }

  var html = '';
  if (chapterIndex > 0) {
    var previousChapter = chapters[chapterIndex - 1];
    html += '<a href="#' + encodeURIComponent(previousChapter.id) + '" class="prev"><span class="prev-label">Zurück</span><br>' + escapeHtml(previousChapter.title) + '</a>';
  }
  if (chapterIndex < chapters.length - 1) {
    var nextChapter = chapters[chapterIndex + 1];
    html += '<a href="#' + encodeURIComponent(nextChapter.id) + '" class="next"><span class="next-label">Weiter</span><br>' + escapeHtml(nextChapter.title) + '</a>';
  }
  if (!html) {
    return;
  }

  var prevNext = document.createElement('div');
  prevNext.className = 'help-prev-next';
  prevNext.innerHTML = html;
  articleEl.after(prevNext);
}

function scrollToHeading(headingId) {
  var target = document.getElementById(headingId);
  if (!target) {
    return;
  }

  scrollSpyLocked = true;
  clearTimeout(scrollHeadingTimer);
  var top = target.getBoundingClientRect().top + window.scrollY - HEADER_HEIGHT - 16;
  window.scrollTo({ top: top, behavior: 'smooth' });
  scrollHeadingTimer = setTimeout(function () {
    scrollSpyLocked = false;
  }, 600);
}

function performSearch(query) {
  var queryPattern = new RegExp('(' + escapeHtml(query).replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + ')', 'gi');
  var resultsHtml = '';
  var resultCount = 0;
  for (var chapterIndex = 0; chapterIndex < chapters.length && resultCount < 10; chapterIndex++) {
    var chapter = chapters[chapterIndex];
    var text = chapterTexts[chapter.id];
    var matchIndex = text.toLocaleLowerCase('de').indexOf(query);
    if (matchIndex === -1) {
      continue;
    }

    var start = Math.max(0, matchIndex - 40);
    var end = Math.min(text.length, matchIndex + query.length + 60);
    var snippet = text.substring(start, end).replace(/\n/g, ' ');
    if (start > 0) {
      snippet = '...' + snippet;
    }
    if (end < text.length) {
      snippet += '...';
    }

    resultsHtml += '<a class="help-search-result" href="#' + encodeURIComponent(chapter.id) + '">'
      + '<div class="help-search-result-title">' + escapeHtml(chapter.title) + '</div>'
      + '<div class="help-search-result-snippet">' + escapeHtml(snippet).replace(queryPattern, '<mark>$1</mark>') + '</div></a>';
    resultCount++;
  }

  if (!resultsHtml) {
    resultsHtml = '<div class="help-search-empty">Keine Treffer</div>';
  }
  searchResultsEl.innerHTML = resultsHtml;
  searchResultsEl.classList.add('active');
}

function escapeHtml(text) {
  return String(text)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}
