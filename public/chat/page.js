import * as icons from './icons.js';

export function initPage() {
  var iconElements = document.querySelectorAll('[data-icon]');
  for (var iconIndex = 0; iconIndex < iconElements.length; iconIndex++) {
    iconElements[iconIndex].insertAdjacentHTML('afterbegin', icons[iconElements[iconIndex].dataset.icon]);
  }

  var themeButtonEl = document.getElementById('btn-theme');
  showThemeButton(themeButtonEl);
  themeButtonEl.addEventListener('click', function () {
    var theme = 'light';
    if (document.documentElement.getAttribute('data-theme') === 'light') {
      theme = 'dark';
    }

    document.documentElement.setAttribute('data-theme', theme);
    try {
      localStorage.setItem('theme', theme);
    } catch {
    }
    showThemeButton(themeButtonEl);
  });
}

function showThemeButton(themeButtonEl) {
  var icon = icons.SVG_SUN;
  var title = 'Helles Design';
  if (document.documentElement.getAttribute('data-theme') === 'light') {
    icon = icons.SVG_MOON;
    title = 'Dunkles Design';
  }

  themeButtonEl.innerHTML = icon;
  themeButtonEl.title = title;
  themeButtonEl.setAttribute('aria-label', title);
}
