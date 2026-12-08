var WINDOW_NAMES = { 300: '5 h', 10080: 'Woche' };

export function buildUsageLimits(rateLimits) {
  var windows = [];
  var usageWindows = [rateLimits.primary, rateLimits.secondary];
  for (var windowIndex = 0; windowIndex < usageWindows.length; windowIndex++) {
    var usage = usageWindows[windowIndex];
    if (!usage) {
      continue;
    }

    var resetsAt = null;
    if (usage.resetsAt) {
      resetsAt = new Date(usage.resetsAt * 1000).toISOString();
    }
    windows.push({
      name: WINDOW_NAMES[usage.windowDurationMins] || Math.round(usage.windowDurationMins / 60) + ' h',
      remainingPercent: Math.min(100, Math.max(0, Math.round(100 - usage.usedPercent))),
      resetsAt,
    });
  }
  return { windows };
}

export function formatResetTime(resetsAt) {
  return new Date(resetsAt * 1000).toLocaleString('de-DE', { timeZone: 'Europe/Berlin', day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' });
}
