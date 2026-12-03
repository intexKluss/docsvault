import { readdirSync, readFileSync, existsSync } from 'node:fs';
import { basename, join } from 'node:path';
import { isSkippedDir, walkMarkdownTree } from '../vault-registry.js';
import { buildSearchIndex, readFrontmatter, toDocPath } from './search-index.js';

var cache = new Map();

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
      if (!directoryEntry.isDirectory() || isSkippedDir(directoryEntry.name)) {
        continue;
      }

      var sectionTree = walkMarkdownTree(join(vaultPath, directoryEntry.name));
      if (sectionTree.files.length + sectionTree.pdfs.length > 0) {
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
  if (!entry) {
    entry = {};
    cache.set(vaultPath, entry);
  }
  return entry;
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
