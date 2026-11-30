import { readdirSync, readFileSync, existsSync, statSync } from 'node:fs';
import { join, basename } from 'node:path';
import { isSkippedDir, walkMarkdownTree } from '../vault-registry.js';
import { buildSearchIndex, readFrontmatter, toDocPath } from './search-index.js';

var MANIFESTLESS_VALIDATION_INTERVAL_MS = 1000;

var cache = new Map();

export function getCachedManifest(vaultPath) {
  var entry = getEntry(vaultPath);
  if (entry.manifest === undefined) {
    try {
      entry.manifest = JSON.parse(readFileSync(join(vaultPath, '_manifest.json'), 'utf8'));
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
    entry.titleIndex = buildTitleIndex(vaultPath);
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

// crawled vaults only change together with their _manifest.json
function vaultChangeKey(vaultPath, hasManifest) {
  if (hasManifest) {
    var manifestStats = statSync(join(vaultPath, '_manifest.json'));
    return `manifest:${manifestStats.mtimeMs}:${manifestStats.size}`;
  }

  if (!existsSync(vaultPath)) {
    return 'missing';
  }

  var tree = walkMarkdownTree(vaultPath);
  var changes = [];
  for (var directoryIndex = 0; directoryIndex < tree.directories.length; directoryIndex++) {
    changes.push(`directory:${tree.directories[directoryIndex]}`);
  }
  for (var fileIndex = 0; fileIndex < tree.files.length; fileIndex++) {
    var stats = statSync(tree.files[fileIndex]);
    changes.push(`file:${tree.files[fileIndex]}:${stats.mtimeMs}:${stats.size}`);
  }
  changes.sort();

  var changeKey = '';
  for (var changeIndex = 0; changeIndex < changes.length; changeIndex++) {
    changeKey += changes[changeIndex] + '\n';
  }
  return changeKey;
}

function buildTitleIndex(vaultPath) {
  if (!existsSync(vaultPath)) {
    return [];
  }

  var files = walkMarkdownTree(vaultPath).files;
  var titleIndex = [];
  for (var fileIndex = 0; fileIndex < files.length; fileIndex++) {
    var raw = readFileSync(files[fileIndex], 'utf8');
    titleIndex.push({
      path: toDocPath(vaultPath, files[fileIndex]),
      name: basename(files[fileIndex], '.md'),
      title: readFrontmatter(raw.split(/\r?\n/)).fields.title || '',
    });
  }
  return titleIndex;
}
