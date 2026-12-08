var CONTEXT_WARN_PERCENT = 70;
var CONTEXT_CRITICAL_PERCENT = 90;
var LIMIT_WARN_REMAINING_PERCENT = 50;
var LIMIT_CRITICAL_REMAINING_PERCENT = 30;
var RING_GAP = 6;
var LEVEL_ORDER = ['unknown', 'ok', 'warn', 'critical'];
var RESET_FORMAT = { weekday: 'short', day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' };

export function renderUsageRing(usageEl, contextUsage, usageLimits, withContext) {
  var rows = usageRows(contextUsage, usageLimits, withContext);
  var ringEl = usageEl.querySelector('.usage-ring');
  var popoverEl = usageEl.querySelector('.usage-popover');
  var slotLength = 100 / rows.length;
  var trackLength = slotLength - RING_GAP;
  var arcs = '';
  var worstLevel = 'unknown';
  var label = '';
  popoverEl.replaceChildren();
  for (var rowIndex = 0; rowIndex < rows.length; rowIndex++) {
    var row = rows[rowIndex];
    var arcOffset = -(rowIndex * slotLength + RING_GAP / 2);
    arcs += '<circle class="usage-track" cx="12" cy="12" r="9" pathLength="100" stroke-dasharray="' + trackLength + ' 100" stroke-dashoffset="' + arcOffset + '"/>';
    if (row.usedPercent !== null) {
      arcs += '<circle class="usage-fill" data-level="' + row.level + '" cx="12" cy="12" r="9" pathLength="100" stroke-dasharray="' + (trackLength * row.usedPercent / 100) + ' 100" stroke-dashoffset="' + arcOffset + '"/>';
    }
    if (LEVEL_ORDER.indexOf(row.level) > LEVEL_ORDER.indexOf(worstLevel)) {
      worstLevel = row.level;
    }

    if (rowIndex > 0) {
      label += ', ';
    }
    label += row.name + ' ' + row.text;

    var rowEl = document.createElement('div');
    rowEl.className = 'usage-row';
    rowEl.dataset.level = row.level;
    rowEl.innerHTML = '<span class="usage-name"></span><span class="usage-text"></span><span class="usage-detail"></span>';
    rowEl.querySelector('.usage-name').textContent = row.name;
    rowEl.querySelector('.usage-text').textContent = row.text;
    rowEl.querySelector('.usage-detail').textContent = row.detail;
    popoverEl.appendChild(rowEl);
  }

  ringEl.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true"><g transform="rotate(-90 12 12)">' + arcs + '</g><circle class="usage-dot" data-level="' + worstLevel + '" cx="12" cy="12" r="2.5"/></svg>';
  ringEl.setAttribute('aria-label', label);
}

export function usageRows(contextUsage, usageLimits, withContext) {
  var contextRow = { name: 'Kontext', usedPercent: null, level: 'unknown', text: 'unbekannt', detail: '' };
  if (contextUsage) {
    contextRow.usedPercent = Math.round(contextUsage.contextPercent);
    contextRow.level = 'ok';
    contextRow.text = contextRow.usedPercent + ' % belegt';
    if (contextRow.usedPercent >= CONTEXT_WARN_PERCENT) {
      contextRow.level = 'warn';
    }
    if (contextRow.usedPercent >= CONTEXT_CRITICAL_PERCENT) {
      contextRow.level = 'critical';
    }
    if (contextUsage.windowTokens) {
      contextRow.detail = contextUsage.usedTokens.toLocaleString('de-DE') + ' von ' + contextUsage.windowTokens.toLocaleString('de-DE') + ' Tokens';
    }
  }

  var rows = [];
  if (withContext) {
    rows.push(contextRow);
  }

  var hourWindow = { name: '5 h', remainingPercent: null, resetsAt: null };
  var weekWindow = { name: 'Woche', remainingPercent: null, resetsAt: null };
  if (usageLimits) {
    for (var windowIndex = 0; windowIndex < usageLimits.windows.length; windowIndex++) {
      var usageWindow = usageLimits.windows[windowIndex];
      if (usageWindow.name === 'Woche') {
        weekWindow = usageWindow;
        continue;
      }

      hourWindow = usageWindow;
    }
  }

  var limitWindows = [hourWindow, weekWindow];
  for (var limitIndex = 0; limitIndex < limitWindows.length; limitIndex++) {
    var limitWindow = limitWindows[limitIndex];
    var limitRow = { name: 'Kontingent ' + limitWindow.name, usedPercent: null, level: 'unknown', text: 'unbekannt', detail: '' };
    rows.push(limitRow);
    if (limitWindow.remainingPercent === null) {
      continue;
    }

    limitRow.usedPercent = 100 - limitWindow.remainingPercent;
    limitRow.level = 'ok';
    limitRow.text = limitRow.usedPercent + ' % verbraucht';
    if (limitWindow.remainingPercent < LIMIT_WARN_REMAINING_PERCENT) {
      limitRow.level = 'warn';
    }
    if (limitWindow.remainingPercent <= LIMIT_CRITICAL_REMAINING_PERCENT) {
      limitRow.level = 'critical';
    }
    if (limitWindow.resetsAt) {
      limitRow.detail = 'Reset ' + new Date(limitWindow.resetsAt).toLocaleString('de-DE', RESET_FORMAT);
    }
  }
  return rows;
}
