import { readdirSync, readFileSync, existsSync, statSync } from 'fs';
import { join, relative, basename } from 'path';
import { isSkippedDir } from '../vault-registry.js';
import { buildSearchIndex, normalizeSlashes, readTitle } from './search-index.js';

var MANIFESTLESS_VALIDATION_INTERVAL_MS = 1000;

var cache = new Map();

export function getCachedManifest(vaultPath) {
  var entry = getEntry(vaultPath);
  if (entry.manifest === undefined) {
    try {
      entry.manifest = JSON.parse(readFileSync(join(vaultPath, '_manifest.json'), 'utf-8'));
    } catch {
      entry.manifest = null;
    }
  }
  return entry.manifest;
}

export function getCachedSections(vaultPath) {
  var entry = getEntry(vaultPath);
  if (entry.sections === undefined) {
    try {
      var directoryEntries = readdirSync(vaultPath, { withFileTypes: true });
    } catch {
      directoryEntries = [];
    }

    entry.sections = [];
    for (var entryIndex = 0; entryIndex < directoryEntries.length; entryIndex++) {
      var directoryEntry = directoryEntries[entryIndex];
      if (directoryEntry.isDirectory() && !isSkippedDir(directoryEntry.name)) {
        entry.sections.push(directoryEntry.name);
      }
    }
    entry.sections.sort();
  }
  return entry.sections;
}

export function getCachedTitleIndex(vaultPath) {
  var entry = getEntry(vaultPath);
  if (entry.titleIndex === undefined) {
    entry.titleIndex = [];
    collectTitleEntries(vaultPath, vaultPath, entry.titleIndex);
  }
  return entry.titleIndex;
}

export function getCachedSearchIndex(vaultPath) {
  var entry = getEntry(vaultPath);
  if (entry.searchIndex === undefined) {
    entry.searchIndex = buildSearchIndex(vaultPath);
  }
  return entry.searchIndex;
}

export function warmSearchIndex(vaultPath) {
  try {
    return getCachedSearchIndex(vaultPath);
  } catch (err) {
    console.warn(`[vault-cache] index build failed for ${vaultPath}: ${err.message}`);
    return null;
  }
}

export function clearVaultCache(vaultPath) {
  if (vaultPath) {
    cache.delete(vaultPath);
  } else {
    cache.clear();
  }
}

function getEntry(vaultPath) {
  var entry = cache.get(vaultPath);
  var hasManifest = existsSync(join(vaultPath, '_manifest.json'));
  var now = Date.now();
  if (
    entry
    && !hasManifest
    && entry.manifestlessValidatedAt <= now
    && entry.manifestlessValidUntil > now
  ) {
    return entry;
  }

  var changeKey = vaultChangeKey(vaultPath, hasManifest);
  if (!entry || entry.changeKey !== changeKey) {
    entry = { changeKey, manifestlessValidatedAt: 0, manifestlessValidUntil: 0 };
    cache.set(vaultPath, entry);
  }
  if (!hasManifest) {
    entry.manifestlessValidatedAt = now;
    entry.manifestlessValidUntil = now + MANIFESTLESS_VALIDATION_INTERVAL_MS;
  }
  return entry;
}

// Gecrawlte Vaults ändern sich nur zusammen mit ihrem _manifest.json.
function vaultChangeKey(vaultPath, hasManifest) {
  if (hasManifest) {
    var manifestStats = statSync(join(vaultPath, '_manifest.json'));
    return `manifest:${manifestStats.mtimeMs}:${manifestStats.size}`;
  }
  if (!existsSync(vaultPath)) {
    return 'missing';
  }

  var changes = [];
  collectVaultChanges(vaultPath, changes);
  changes.sort();

  var changeKey = '';
  for (var changeIndex = 0; changeIndex < changes.length; changeIndex++) {
    changeKey += changes[changeIndex] + '\n';
  }
  return changeKey;
}

function collectVaultChanges(directory, changes) {
  var entries = readdirSync(directory, { withFileTypes: true });
  for (var entryIndex = 0; entryIndex < entries.length; entryIndex++) {
    var entry = entries[entryIndex];
    var fullPath = join(directory, entry.name);
    if (entry.isDirectory()) {
      if (!isSkippedDir(entry.name)) {
        changes.push(`directory:${fullPath}`);
        collectVaultChanges(fullPath, changes);
      }
      continue;
    }
    if (!entry.isFile() || !entry.name.endsWith('.md')) {
      continue;
    }

    var stats = statSync(fullPath);
    changes.push(`file:${fullPath}:${stats.mtimeMs}:${stats.size}`);
  }
}

function collectTitleEntries(vaultPath, directory, titleIndex) {
  try {
    var entries = readdirSync(directory, { withFileTypes: true });
  } catch {
    return;
  }

  for (var entryIndex = 0; entryIndex < entries.length; entryIndex++) {
    var entry = entries[entryIndex];
    var fullPath = join(directory, entry.name);
    if (entry.isDirectory()) {
      if (!isSkippedDir(entry.name)) {
        collectTitleEntries(vaultPath, fullPath, titleIndex);
      }
      continue;
    }
    if (!entry.isFile() || !entry.name.endsWith('.md')) {
      continue;
    }

    try {
      var raw = readFileSync(fullPath, 'utf-8');
    } catch {
      raw = '';
    }
    titleIndex.push({
      path: normalizeSlashes(relative(vaultPath, fullPath).replace(/\.md$/, '')),
      name: basename(entry.name, '.md'),
      title: readTitle(raw, ''),
    });
  }
}
