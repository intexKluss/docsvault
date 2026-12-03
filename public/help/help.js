(function () {
  'use strict';

  var chapters = [];
  // hold full markdown for every chapter: search needs full text, dropping would force re-fetches
  var chapterTexts = Object.create(null);
  var currentId = null;
  var chaptersReady = false;
  var activeNavEl = null;
  var scrollHeadingTimer = null;

  var $nav      = document.querySelector('.help-nav');
  var $article  = document.querySelector('.help-article');
  var $toc      = document.querySelector('.help-toc-bar');
  var $tocMobile     = document.querySelector('.help-toc-mobile');
  var $tocMobileList = document.querySelector('.help-toc-mobile-list');
  var $footer   = document.querySelector('.help-footer');
  var $sidebar  = document.querySelector('.help-sidebar');
  var $overlay  = document.querySelector('.help-sidebar-overlay');
  var $toggle   = document.querySelector('.help-sidebar-toggle');
  var $theme    = document.querySelector('.help-theme-toggle');
  var $search   = document.querySelector('.help-search');
  var $results  = document.querySelector('.help-search-results');
  var $main     = document.querySelector('main');

  loadConfig();
  initArticleDelegation();
  initTocDelegation();

  function loadConfig() {
    fetch('chapters.json')
      .then(function (r) {
        if (!r.ok) throw new Error('Failed to load chapters.json');
        return r.json();
      })
      .then(function (data) {
        buildNav(data.chapters, $nav);
        flattenChapters(data.chapters);
        preloadChapters();
        navigateFromHash();
        if (chapters.length === 0) document.documentElement.classList.add('help-ready');
        $footer.innerHTML = 'made by intex' +
          (data.version ? ' &middot; ' + escapeHtml(data.version) : '');
      })
      .catch(function () {
        $article.innerHTML = '<p>Die Kapitel konnten nicht geladen werden.</p>';
        document.documentElement.classList.add('help-ready');
      });
  }

  function buildNav(items, parent) {
    items.forEach(function (item) {
      var li = document.createElement('li');

      if (item.children && item.children.length > 0) {
        var btn = document.createElement('button');
        btn.className = 'help-nav-item help-nav-group-toggle';
        btn.setAttribute('aria-expanded', 'false');
        btn.innerHTML = '<svg class="chevron" width="12" height="12" viewBox="0 0 12 12" fill="currentColor"><path d="M4 2l4 4-4 4"/></svg> ' + escapeHtml(item.title);
        if (item.file) btn.dataset.id = item.id;
        var ul = document.createElement('ul');
        ul.className = 'help-nav-children';
        btn.addEventListener('click', function (e) {
          var clickedChevron = !!e.target.closest('.chevron');
          if (clickedChevron || !item.file) {
            var expanded = btn.classList.toggle('expanded');
            ul.classList.toggle('expanded');
            btn.setAttribute('aria-expanded', expanded ? 'true' : 'false');
          } else {
            btn.classList.add('expanded');
            ul.classList.add('expanded');
            btn.setAttribute('aria-expanded', 'true');
            navigate(item.id);
          }
        });
        li.appendChild(btn);

        buildNav(item.children, ul);
        li.appendChild(ul);
      } else {
        var a = document.createElement('a');
        a.className = 'help-nav-item';
        a.href = '#' + item.id;
        a.textContent = item.title;
        a.dataset.id = item.id;
        a.addEventListener('click', function (e) {
          e.preventDefault();
          navigate(item.id);
        });
        li.appendChild(a);
      }

      parent.appendChild(li);
    });
  }

  function flattenChapters(items) {
    items.forEach(function (item) {
      if (item.file && isSafeChapterFile(item.file)) {
        chapters.push({ id: item.id, title: item.title, file: item.file });
      }
      if (item.children) {
        flattenChapters(item.children);
      }
    });
  }

  function isSafeChapterFile(file) {
    if (typeof file !== 'string') return false;
    if (!/^[\w./-]+\.md$/.test(file)) return false;
    // reject path traversal escaping the docs root
    var parts = file.split('/');
    var depth = 0;
    for (var i = 0; i < parts.length; i++) {
      var p = parts[i];
      if (p === '' || p === '.') continue;
      if (p === '..') { depth--; if (depth < 0) return false; }
      else depth++;
    }
    return true;
  }

  function preloadChapters() {
    var promises = chapters.map(function (ch) {
      return fetch(ch.file)
        .then(function (r) { return r.ok ? r.text() : ''; })
        .then(function (text) { chapterTexts[ch.id] = text; })
        .catch(function () { chapterTexts[ch.id] = ''; });
    });
    Promise.all(promises).then(function () { chaptersReady = true; });
  }

  function setActiveNav(id) {
    if (activeNavEl) activeNavEl.classList.remove('active');
    var el = $nav.querySelector('[data-id="' + CSS.escape(id) + '"]');
    if (el) {
      el.classList.add('active');
      expandParents(el);
      activeNavEl = el;
    }
  }

  function navigate(id) {
    var ch = chapters.find(function (c) { return c.id === id; });
    if (!ch) {
      if (chapters.length > 0) navigate(chapters[0].id);
      return;
    }

    // set currentId before hash update so hashchange handler can bail without redundant fetch
    currentId = id;
    if (window.location.hash.slice(1) !== id) {
      window.location.hash = id;
    }
    closeSidebar();
    setActiveNav(id);

    var navId = id; // race guard: snapshot for stale-fetch detection below
    var cached = chapterTexts[id];
    var promise = Promise.resolve(cached);
    if (!cached) {
      promise = fetch(ch.file).then(function (response) {
        if (!response.ok) {
          return '# Nicht gefunden';
        }

        return response.text();
      });
    }

    promise
      .then(function (md) {
        // bail if user navigated elsewhere while fetch was in flight
        if (navId !== currentId) return;
        chapterTexts[id] = md;
        // must lock before programmatic scroll, else IntersectionObserver flips active H2 mid-render
        scrollSpyLocked = true;
        renderMarkdown(md);
        buildToc();
        buildPrevNext();
        document.documentElement.classList.add('help-ready');
        window.scrollTo(0, 0);
        if ($main && typeof $main.focus === 'function') {
          $main.focus({ preventScroll: true });
        }
      })
      .catch(function () {
        if (navId !== currentId) return;
        $article.innerHTML = '<p>Das Kapitel konnte nicht geladen werden.</p>';
        document.documentElement.classList.add('help-ready');
      });
  }

  function expandParents(el) {
    var parent = el.closest('.help-nav-children');
    while (parent) {
      parent.classList.add('expanded');
      var toggle = parent.previousElementSibling;
      if (toggle && toggle.classList.contains('help-nav-group-toggle')) {
        toggle.classList.add('expanded');
        toggle.setAttribute('aria-expanded', 'true');
      }
      parent = parent.parentElement.closest('.help-nav-children');
    }
  }

  function navigateFromHash() {
    var hash = window.location.hash.slice(1);
    try { hash = decodeURIComponent(hash); } catch (e) { /* leave raw */ }
    if (hash && chapters.find(function (c) { return c.id === hash; })) {
      navigate(hash);
    } else if (chapters.length > 0) {
      navigate(chapters[0].id);
    }
  }

  window.addEventListener('hashchange', function () {
    var hash = window.location.hash.slice(1);
    try { hash = decodeURIComponent(hash); } catch (e) { /* leave raw */ }
    if (hash !== currentId) navigateFromHash();
  });

  function renderMarkdown(md) {
    var clean = DOMPurify.sanitize(marked.parse(md), {
      ALLOWED_URI_REGEXP: /^(?:https?|mailto|tel|#|\/|\.\/|\.\.\/)/i,
      FORBID_TAGS: ['svg', 'math', 'form', 'iframe', 'object', 'embed'],
      FORBID_ATTR: ['style'],
      ADD_ATTR: ['target', 'rel'],
    });
    $article.innerHTML = clean;

    // todo: demote first H1 to H2 (multiple H1s per SPA view): skipped, chapter css targets h1 explicitly
    var usedIds = Object.create(null);
    var headings = $article.querySelectorAll('h1, h2, h3, h4');
    headings.forEach(function (h) {
      if (!h.id) {
        var base = h.textContent
          .toLowerCase()
          .replace(/[^a-z0-9]+/g, '-')
          .replace(/^-|-$/g, '');
        var id = base;
        var n = 1;
        while (usedIds[id]) { id = base + '-' + n++; }
        h.id = id;
      }
      usedIds[h.id] = true;
    });

    // click handler is delegated on $article, see initArticleDelegation
    var pres = $article.querySelectorAll('pre');
    pres.forEach(function (pre) {
      var btn = document.createElement('button');
      btn.className = 'help-copy-btn';
      btn.type = 'button';
      btn.textContent = 'Kopieren';
      pre.appendChild(btn);
    });
  }

  function initArticleDelegation() {
    if (!$article) return;
    $article.addEventListener('click', function (e) {
      var btn = e.target.closest('.help-copy-btn');
      if (!btn || !$article.contains(btn)) return;
      var pre = btn.closest('pre');
      if (!pre) return;
      var code = pre.querySelector('code');
      var text = code ? code.textContent : pre.textContent;
      if (navigator.clipboard && navigator.clipboard.writeText) {
        navigator.clipboard.writeText(text).then(function () {
          btn.textContent = 'Kopiert';
          setTimeout(function () { btn.textContent = 'Kopieren'; }, 1500);
        });
      }
    });
  }

  var tocObserver = null;
  var tocLinks = [];
  var tocLinkMap = Object.create(null); // O(1) lookup for scroll spy
  var activeTocLink = null;
  var scrollSpyLocked = false;

  var STICKY_OFFSET = 56;
  var HEADER_HEIGHT = 56;

  function buildToc() {
    if (tocObserver) { tocObserver.disconnect(); tocObserver = null; }
    tocLinks = [];
    tocLinkMap = Object.create(null);
    activeTocLink = null;

    var headings = $article.querySelectorAll('h2');
    if (headings.length < 2) {
      $toc.classList.remove('active');
      $toc.innerHTML = '';
      if ($tocMobile) $tocMobile.hidden = true;
      if ($tocMobileList) $tocMobileList.innerHTML = '';
      // release lock that navigate() set, since initScrollSpy() won't run to release it
      requestAnimationFrame(function () { scrollSpyLocked = false; });
      return;
    }

    var inner = document.createElement('div');
    inner.className = 'help-toc-bar-inner';
    if ($tocMobileList) $tocMobileList.innerHTML = '';
    headings.forEach(function (h) {
      var a = document.createElement('a');
      a.href = '#' + h.id;
      a.dataset.headingId = h.id;
      a.textContent = h.textContent;
      inner.appendChild(a);
      tocLinks.push(a);
      tocLinkMap[h.id] = a;

      if ($tocMobileList) {
        var li = document.createElement('li');
        var mobileLink = document.createElement('a');
        mobileLink.href = '#' + h.id;
        mobileLink.dataset.headingId = h.id;
        mobileLink.textContent = h.textContent;
        li.appendChild(mobileLink);
        $tocMobileList.appendChild(li);
      }
    });

    $toc.innerHTML = '';
    $toc.appendChild(inner);
    $toc.classList.add('active');
    if ($tocMobile) $tocMobile.hidden = false;

    initScrollSpy(headings);
  }

  function initTocDelegation() {
    if ($toc) {
      $toc.addEventListener('click', function (e) {
        var a = e.target.closest('a[data-heading-id]');
        if (!a || !$toc.contains(a)) return;
        e.preventDefault();
        setActiveTocLink(a);
        scrollToHeading(a.dataset.headingId);
      });
    }
    if ($tocMobileList) {
      $tocMobileList.addEventListener('click', function (e) {
        var a = e.target.closest('a[data-heading-id]');
        if (!a) return;
        e.preventDefault();
        var headingId = a.dataset.headingId;
        var headerLink = tocLinkMap[headingId];
        if (headerLink) setActiveTocLink(headerLink);
        scrollToHeading(headingId);
        if ($tocMobile) $tocMobile.open = false;
      });
    }
  }

  function scrollToHeading(id) {
    var target = document.getElementById(id);
    if (!target) return;
    // lock during programmatic scroll to prevent active-link flicker
    scrollSpyLocked = true;
    if (scrollHeadingTimer) clearTimeout(scrollHeadingTimer);
    var top = target.getBoundingClientRect().top + window.scrollY - HEADER_HEIGHT - 16;
    window.scrollTo({ top: top, behavior: 'smooth' });
    scrollHeadingTimer = setTimeout(function () {
      scrollSpyLocked = false;
      scrollHeadingTimer = null;
    }, 600);
  }

  function setActiveTocLink(link) {
    if (activeTocLink === link) return;
    if (activeTocLink) activeTocLink.classList.remove('active');
    link.classList.add('active');
    activeTocLink = link;

    // only scroll bar when link not fully visible
    var barRect = $toc.getBoundingClientRect();
    var linkRect = link.getBoundingClientRect();
    if (linkRect.left < barRect.left || linkRect.right > barRect.right) {
      var offset = linkRect.left - barRect.left - (barRect.width / 2) + (linkRect.width / 2);
      $toc.scrollBy({ left: offset, behavior: 'smooth' });
    }
  }

  function initScrollSpy(headings) {
    if (!tocLinks.length) return;

    tocObserver = new IntersectionObserver(function (entries) {
      if (scrollSpyLocked) return;
      entries.forEach(function (entry) {
        if (entry.isIntersecting) {
          var link = tocLinkMap[entry.target.id];
          if (link) setActiveTocLink(link);
        }
      });
    }, { rootMargin: '-' + STICKY_OFFSET + 'px 0px -60% 0px' });

    headings.forEach(function (h) { tocObserver.observe(h); });

    // double-rAF: release lock from navigate() only after layout settles post scrollTo(0,0)
    requestAnimationFrame(function () {
      requestAnimationFrame(function () { scrollSpyLocked = false; });
    });
  }

  function buildPrevNext() {
    var old = document.querySelector('.help-prev-next');
    if (old) old.remove();

    var idx = chapters.findIndex(function (c) { return c.id === currentId; });
    var html = '';

    if (idx > 0) {
      var prev = chapters[idx - 1];
      html += '<a href="#' + encodeURIComponent(prev.id) + '" class="prev"><span class="prev-label">Zurück</span><br>' + escapeHtml(prev.title) + '</a>';
    }

    if (idx < chapters.length - 1) {
      var next = chapters[idx + 1];
      html += '<a href="#' + encodeURIComponent(next.id) + '" class="next"><span class="next-label">Weiter</span><br>' + escapeHtml(next.title) + '</a>';
    }

    if (html) {
      var nav = document.createElement('div');
      nav.className = 'help-prev-next';
      nav.innerHTML = html;
      $article.after(nav);
    }
  }

  var searchTimeout = null;

  $search.addEventListener('input', function () {
    clearTimeout(searchTimeout);
    var raw = $search.value.trim();
    if (raw.length > 200) raw = raw.slice(0, 200);
    var q = raw.toLocaleLowerCase('de');
    if (q.length < 2) {
      $results.classList.remove('active');
      $results.innerHTML = '';
      return;
    }
    if (!chaptersReady) {
      $results.innerHTML = '<div class="help-search-empty">Suche wird vorbereitet...</div>';
      $results.classList.add('active');
      return;
    }
    searchTimeout = setTimeout(function () { performSearch(q); }, 150);
  });

  $search.addEventListener('keydown', function (e) {
    if (e.key === 'Escape') {
      $search.value = '';
      $results.classList.remove('active');
      $search.blur();
    }
  });

  document.addEventListener('click', function (e) {
    if (!e.target.closest('.help-search-wrapper')) {
      $results.classList.remove('active');
    }
  });

  $results.addEventListener('click', function (e) {
    var result = e.target.closest('.help-search-result');
    if (!result) return;
    e.preventDefault();
    var id = result.getAttribute('href').slice(1);
    $search.value = '';
    $results.classList.remove('active');
    navigate(id);
  });

  function performSearch(query) {
    if (!chaptersReady) return;
    var results = [];

    chapters.forEach(function (ch) {
      var text = chapterTexts[ch.id] || '';
      var lower = text.toLocaleLowerCase('de');
      var idx = lower.indexOf(query);
      if (idx === -1) return;

      var start = Math.max(0, idx - 40);
      var end = Math.min(text.length, idx + query.length + 60);
      var snippet = (start > 0 ? '...' : '') +
        text.substring(start, end).replace(/\n/g, ' ') +
        (end < text.length ? '...' : '');

      var escaped = escapeHtml(snippet);
      var re = new RegExp('(' + escapeRegex(escapeHtml(query)) + ')', 'gi');
      escaped = escaped.replace(re, '<mark>$1</mark>');

      results.push({ id: ch.id, title: ch.title, snippet: escaped });
    });

    if (results.length === 0) {
      $results.innerHTML = '<div class="help-search-empty">Keine Treffer</div>';
    } else {
      $results.innerHTML = results.slice(0, 10).map(function (r) {
        return '<a class="help-search-result" href="#' + encodeURIComponent(r.id) + '">' +
          '<div class="help-search-result-title">' + escapeHtml(r.title) + '</div>' +
          '<div class="help-search-result-snippet">' + r.snippet + '</div></a>';
      }).join('');
    }

    $results.classList.add('active');
  }

  $toggle.addEventListener('click', function () {
    var open = $sidebar.classList.toggle('open');
    $toggle.setAttribute('aria-expanded', open ? 'true' : 'false');
  });

  $overlay.addEventListener('click', closeSidebar);

  function closeSidebar() {
    $sidebar.classList.remove('open');
    if ($toggle) $toggle.setAttribute('aria-expanded', 'false');
  }

  window.addEventListener('resize', function () {
    if (window.innerWidth > 768) closeSidebar();
  });

  $theme.addEventListener('click', function () {
    var theme = 'light';
    if (document.documentElement.getAttribute('data-theme') === 'light') {
      theme = 'dark';
    }

    document.documentElement.setAttribute('data-theme', theme);
    localStorage.setItem('theme', theme);
  });

  document.addEventListener('keydown', function (e) {
    if ((e.ctrlKey || e.metaKey) && e.key === 'k') {
      var t = e.target;
      // allow cmd+k from our own search input, skip when typing in other inputs
      if (t && t !== $search && t.matches && t.matches('input,textarea,[contenteditable],[contenteditable="true"]')) {
        return;
      }
      e.preventDefault();
      $search.focus();
    }
    if (e.key === 'Escape' && $sidebar && $sidebar.classList.contains('open')) {
      closeSidebar();
    }
  });

  function escapeHtml(str) {
    return String(str)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  function escapeRegex(str) {
    return str.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  }

})();
