var KEY_STEP_PX = 16;

export function makeResizable(handleEl, panel) {
  var panelEl = handleEl.parentElement;
  handleEl.setAttribute('aria-valuemin', String(panel.min));
  handleEl.setAttribute('aria-valuemax', String(panel.max));
  var storedWidth = parseFloat(document.documentElement.style.getPropertyValue(panel.cssVar));
  if (storedWidth) {
    setWidth(handleEl, panel, storedWidth);
  }

  handleEl.addEventListener('pointerdown', function (event) {
    if (event.button !== 0) {
      return;
    }

    event.preventDefault();
    var startX = event.clientX;
    var startWidth = panelEl.getBoundingClientRect().width;
    var newWidth = 0;
    handleEl.setPointerCapture(event.pointerId);
    document.body.classList.add('resizing');

    function resize(moveEvent) {
      var delta = moveEvent.clientX - startX;
      if (panel.growsTo === 'left') {
        delta = -delta;
      }
      newWidth = setWidth(handleEl, panel, startWidth + delta);
    }

    function stop() {
      handleEl.removeEventListener('pointermove', resize);
      handleEl.removeEventListener('pointerup', stop);
      handleEl.removeEventListener('pointercancel', stop);
      document.body.classList.remove('resizing');
      if (newWidth) {
        saveWidth(panel, newWidth);
      }
    }

    handleEl.addEventListener('pointermove', resize);
    handleEl.addEventListener('pointerup', stop);
    handleEl.addEventListener('pointercancel', stop);
  });

  handleEl.addEventListener('keydown', function (event) {
    var step = 0;
    if (event.key === 'ArrowRight') {
      step = KEY_STEP_PX;
    }
    if (event.key === 'ArrowLeft') {
      step = -KEY_STEP_PX;
    }
    if (!step) {
      return;
    }

    event.preventDefault();
    if (panel.growsTo === 'left') {
      step = -step;
    }
    saveWidth(panel, setWidth(handleEl, panel, panelEl.getBoundingClientRect().width + step));
  });
}

function setWidth(handleEl, panel, width) {
  var clampedWidth = Math.round(Math.min(panel.max, Math.max(panel.min, width)));
  document.documentElement.style.setProperty(panel.cssVar, clampedWidth + 'px');
  handleEl.setAttribute('aria-valuenow', String(clampedWidth));
  return clampedWidth;
}

function saveWidth(panel, width) {
  try {
    localStorage.setItem(panel.storageKey, width + 'px');
  } catch {
  }
}
