var WINDOW_NAMES = { 300: '5h', 10080: 'Woche' };

export function formatBurnRate(rateLimits) {
  var remaining = 100;
  var title = 'KI Kontingent';
  var usageWindows = [rateLimits.primary, rateLimits.secondary];
  for (var windowIndex = 0; windowIndex < usageWindows.length; windowIndex++) {
    var usage = usageWindows[windowIndex];
    if (!usage) {
      continue;
    }

    var windowRemaining = Math.max(0, Math.round(100 - usage.usedPercent));
    remaining = Math.min(remaining, windowRemaining);
    title += `\n${WINDOW_NAMES[usage.windowDurationMins] || Math.round(usage.windowDurationMins / 60) + 'h'}: ${windowRemaining}% frei`;
    if (usage.resetsAt) {
      title += ', Reset ' + formatResetTime(usage.resetsAt);
    }
  }
  return { remaining, title };
}

export function formatResetTime(resetsAt) {
  return new Date(resetsAt * 1000).toLocaleString('de-DE', { timeZone: 'Europe/Berlin', day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' });
}
