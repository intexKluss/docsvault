import { readdir, stat, open } from 'node:fs/promises';
import { homedir } from 'node:os';
import { join } from 'node:path';

var CACHE_TTL_MS = 5000;
var MAX_CANDIDATES = 10;
var cache = { at: 0, value: null };
var inFlight = null;

export async function readBurnRate({ force = false } = {}) {
  var now = Date.now();
  if (!force && cache.value !== null && now - cache.at < CACHE_TTL_MS) {
    return cache.value;
  }
  if (inFlight) {
    return inFlight;
  }

  inFlight = refreshBurnRate();
  return inFlight;
}

async function refreshBurnRate() {
  try {
    var value = await computeBurnRate();
    cache = { at: Date.now(), value };
    return value;
  } catch (err) {
    console.error(`[codex-usage] burn-rate read error: ${err.message}`);
    // letzten bekannten Stand behalten, damit die Anzeige nicht flackert
    return cache.value;
  } finally {
    inFlight = null;
  }
}

async function computeBurnRate() {
  // codex exec schreibt die account-globalen rate_limits nur in seine Rollout-Dateien, der SDK-Stream liefert sie nicht
  var rolloutFiles = await newestRolloutFiles();
  var rateLimits = null;
  for (var fileIndex = 0; fileIndex < rolloutFiles.length; fileIndex++) {
    try {
      rateLimits = await lastRateLimits(rolloutFiles[fileIndex].path);
    } catch {
      continue;
    }
    if (rateLimits) {
      break;
    }
  }
  if (!rateLimits) {
    return null;
  }

  var primary = normalizeWindow(rateLimits.primary);
  var secondary = normalizeWindow(rateLimits.secondary);
  if (!primary && !secondary) {
    return null;
  }

  var binding = primary || secondary;
  if (primary && secondary && secondary.remainingPercent < primary.remainingPercent) {
    binding = secondary;
  }
  return {
    primary,
    secondary,
    binding,
    planType: rateLimits.plan_type ?? null,
    capturedAt: Date.now(),
  };
}

async function newestRolloutFiles() {
  var sessionsDir = join(process.env.CODEX_HOME || join(homedir(), '.codex'), 'sessions');
  var dayDirs = await collectDayDirs(sessionsDir);
  // YYYY/MM/DD ist nullgepadded, lexikalisch sortiert heißt also chronologisch
  dayDirs.sort();
  var newestDayDirs = dayDirs.slice(-5);

  var files = [];
  for (var dirIndex = 0; dirIndex < newestDayDirs.length; dirIndex++) {
    var dayDir = newestDayDirs[dirIndex];
    try {
      var names = await readdir(dayDir);
    } catch {
      continue;
    }

    for (var nameIndex = 0; nameIndex < names.length; nameIndex++) {
      var name = names[nameIndex];
      if (!name.startsWith('rollout-') || !name.endsWith('.jsonl')) {
        continue;
      }

      var filePath = join(dayDir, name);
      try {
        var fileStat = await stat(filePath);
      } catch {
        continue;
      }
      files.push({ path: filePath, mtimeMs: fileStat.mtimeMs });
    }
  }

  files.sort(function (first, second) {
    return second.mtimeMs - first.mtimeMs;
  });
  return files.slice(0, MAX_CANDIDATES);
}

async function collectDayDirs(sessionsDir) {
  var dayDirs = [];
  var yearDirs = await listSubdirectories(sessionsDir);
  for (var yearIndex = 0; yearIndex < yearDirs.length; yearIndex++) {
    var monthDirs = await listSubdirectories(yearDirs[yearIndex]);
    for (var monthIndex = 0; monthIndex < monthDirs.length; monthIndex++) {
      var monthDayDirs = await listSubdirectories(monthDirs[monthIndex]);
      for (var dayIndex = 0; dayIndex < monthDayDirs.length; dayIndex++) {
        dayDirs.push(monthDayDirs[dayIndex]);
      }
    }
  }
  return dayDirs;
}

async function listSubdirectories(parentDir) {
  var subdirectories = [];
  try {
    var entries = await readdir(parentDir, { withFileTypes: true });
  } catch {
    return subdirectories;
  }

  for (var entryIndex = 0; entryIndex < entries.length; entryIndex++) {
    if (!entries[entryIndex].isDirectory()) {
      continue;
    }
    subdirectories.push(join(parentDir, entries[entryIndex].name));
  }
  return subdirectories;
}

async function lastRateLimits(path) {
  var fileHandle = await open(path, 'r');
  try {
    // Rollouts langer Sessions werden groß, die Quote steht nach jedem Turn nah am Ende
    var { size } = await fileHandle.stat();
    var length = Math.min(size, 2 * 1024 * 1024);
    var buffer = Buffer.alloc(length);
    await fileHandle.read(buffer, 0, length, size - length);

    var lines = buffer.toString('utf8').split('\n');
    for (var lineIndex = lines.length - 1; lineIndex >= 0; lineIndex--) {
      var line = lines[lineIndex];
      if (!line.includes('"rate_limits"')) {
        continue;
      }

      var entry = null;
      try {
        entry = JSON.parse(line);
      } catch {
        // die erste Zeile kann am Rand des gelesenen Stücks abgeschnitten sein
        continue;
      }
      var rateLimits = entry.payload.rate_limits;
      if (rateLimits && (rateLimits.primary || rateLimits.secondary)) {
        return rateLimits;
      }
    }
    return null;
  } finally {
    await fileHandle.close();
  }
}

function normalizeWindow(rateWindow) {
  if (!rateWindow || typeof rateWindow.used_percent !== 'number') {
    return null;
  }

  var used = Math.max(0, Math.min(100, rateWindow.used_percent));
  return {
    usedPercent: Math.round(used * 10) / 10,
    remainingPercent: Math.round((100 - used) * 10) / 10,
    windowMinutes: rateWindow.window_minutes ?? null,
    resetsAt: rateWindow.resets_at ?? null,
  };
}
