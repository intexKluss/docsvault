import { readdir, readFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { join } from 'node:path';

var WINDOW_NAMES = { 300: '5h', 10080: 'Woche' };
var SESSION_DEPTH = 4;

export async function readBurnRate() {
  var rolloutPath = join(process.env.CODEX_HOME || join(homedir(), '.codex'), 'sessions');
  try {
    for (var depth = 0; depth < SESSION_DEPTH; depth++) {
      var names = await readdir(rolloutPath);
      names.sort();
      rolloutPath = join(rolloutPath, names[names.length - 1]);
    }
    var lines = (await readFile(rolloutPath, 'utf8')).split('\n');
  } catch {
    return null;
  }

  for (var lineIndex = lines.length - 1; lineIndex >= 0; lineIndex--) {
    if (!lines[lineIndex].includes('"rate_limits"')) {
      continue;
    }

    try {
      var rateLimits = JSON.parse(lines[lineIndex]).payload.rate_limits;
    } catch {
      continue;
    }

    if (!rateLimits) {
      continue;
    }

    var remaining = 100;
    var title = 'KI Kontingent';
    var usageWindows = [rateLimits.primary, rateLimits.secondary];
    for (var windowIndex = 0; windowIndex < usageWindows.length; windowIndex++) {
      var usage = usageWindows[windowIndex];
      if (!usage || typeof usage.used_percent !== 'number') {
        continue;
      }

      var windowRemaining = Math.round(100 - usage.used_percent);
      remaining = Math.min(remaining, windowRemaining);
      title += `\n${WINDOW_NAMES[usage.window_minutes] || Math.round(usage.window_minutes / 60) + 'h'}: ${windowRemaining}% frei`;
      if (usage.resets_at) {
        title += ', Reset ' + new Date(usage.resets_at * 1000).toLocaleString('de-DE', { timeZone: 'Europe/Berlin', day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' });
      }
    }
    return { remaining, title };
  }
  return null;
}
