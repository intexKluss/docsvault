import { readdirSync, readFileSync, writeFileSync, mkdirSync, existsSync, rmSync, renameSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { isSkippedDir } from './vault-registry.js';
import { diffLines, buildHunks } from './line-diff.js';

var MAX_ENTRIES = 30;
var MAX_DIFF_LINES_PER_FILE = 400;

export function trackVaultChanges(vault, dataDir) {
  var stateDir = getStateDir(dataDir, vault.toolPrefix);
  var snapshotDir = join(stateDir, 'snapshot');
  var currentPaths = listMarkdownFiles(vault.path);
  if (!existsSync(snapshotDir)) {
    copyFiles(vault.path, snapshotDir, currentPaths);
    writeJson(join(stateDir, 'history.json'), []);
    return null;
  }

  var snapshotPaths = listMarkdownFiles(snapshotDir);
  var snapshotSet = new Set(snapshotPaths);
  var currentSet = new Set(currentPaths);

  var added = [];
  var changed = [];
  var modifiedPaths = [];
  var diffs = {};
  for (var currentIndex = 0; currentIndex < currentPaths.length; currentIndex++) {
    var currentPath = currentPaths[currentIndex];
    if (!snapshotSet.has(currentPath)) {
      added.push(currentPath);
      continue;
    }

    var oldText = readFileSync(join(snapshotDir, currentPath), 'utf8');
    var newText = readFileSync(join(vault.path, currentPath), 'utf8');
    if (oldText === newText) {
      continue;
    }

    var hunks = buildHunks(diffLines(oldText, newText), MAX_DIFF_LINES_PER_FILE);
    changed.push({ path: currentPath, additions: hunks.additions, deletions: hunks.deletions });
    modifiedPaths.push(currentPath);
    diffs[currentPath] = { lines: hunks.lines, truncated: hunks.truncated };
  }

  var removed = [];
  for (var snapshotIndex = 0; snapshotIndex < snapshotPaths.length; snapshotIndex++) {
    if (!currentSet.has(snapshotPaths[snapshotIndex])) {
      removed.push(snapshotPaths[snapshotIndex]);
    }
  }

  if (added.length === 0 && removed.length === 0 && changed.length === 0) {
    return null;
  }

  var history = readHistory(stateDir);
  var entry = { id: createEntryId(history), at: new Date().toISOString(), added, removed, changed };

  // history before snapshot: a crash in between records the change twice instead of losing it
  writeJson(getDiffPath(stateDir, entry.id), diffs);
  history.unshift(entry);
  var droppedEntries = history.splice(MAX_ENTRIES);
  for (var droppedIndex = 0; droppedIndex < droppedEntries.length; droppedIndex++) {
    rmSync(getDiffPath(stateDir, droppedEntries[droppedIndex].id), { force: true });
  }
  writeJson(join(stateDir, 'history.json'), history);

  copyFiles(vault.path, snapshotDir, added.concat(modifiedPaths));
  for (var removedIndex = 0; removedIndex < removed.length; removedIndex++) {
    rmSync(join(snapshotDir, removed[removedIndex]), { force: true });
  }

  return entry;
}

export function readChangeHistory(dataDir, toolPrefix) {
  return readHistory(getStateDir(dataDir, toolPrefix));
}

// only ids that exist in the history are served, so the id never reaches the file system unchecked
export function readChangeEntry(dataDir, toolPrefix, id) {
  var stateDir = getStateDir(dataDir, toolPrefix);
  var history = readHistory(stateDir);
  for (var entryIndex = 0; entryIndex < history.length; entryIndex++) {
    var entry = history[entryIndex];
    if (entry.id === id) {
      return { ...entry, diffs: readJson(getDiffPath(stateDir, entry.id), {}) };
    }
  }

  return null;
}

function getStateDir(dataDir, toolPrefix) {
  return join(dataDir, 'changes', toolPrefix);
}

function listMarkdownFiles(rootDir) {
  var paths = [];
  collectMarkdownFiles(rootDir, '', paths);
  paths.sort();
  return paths;
}

function collectMarkdownFiles(rootDir, relativeDir, paths) {
  var entries = readdirSync(join(rootDir, relativeDir), { withFileTypes: true });
  for (var entryIndex = 0; entryIndex < entries.length; entryIndex++) {
    var entry = entries[entryIndex];
    if (entry.isSymbolicLink() || isSkippedDir(entry.name)) {
      continue;
    }

    var relativePath = entry.name;
    if (relativeDir) {
      relativePath = `${relativeDir}/${entry.name}`;
    }

    if (entry.isDirectory()) {
      collectMarkdownFiles(rootDir, relativePath, paths);
    } else if (entry.isFile() && entry.name.toLowerCase().endsWith('.md')) {
      paths.push(relativePath);
    }
  }
}

function copyFiles(fromDir, toDir, relativePaths) {
  for (var pathIndex = 0; pathIndex < relativePaths.length; pathIndex++) {
    var targetPath = join(toDir, relativePaths[pathIndex]);
    mkdirSync(dirname(targetPath), { recursive: true });
    writeFileSync(targetPath, readFileSync(join(fromDir, relativePaths[pathIndex])));
  }
}

function writeJson(path, value) {
  mkdirSync(dirname(path), { recursive: true });
  var temporaryPath = `${path}.tmp`;
  writeFileSync(temporaryPath, JSON.stringify(value));
  renameSync(temporaryPath, path);
}

function readHistory(stateDir) {
  return readJson(join(stateDir, 'history.json'), []);
}

function readJson(path, fallback) {
  try {
    return JSON.parse(readFileSync(path, 'utf8'));
  } catch {
    return fallback;
  }
}

function createEntryId(history) {
  var baseId = new Date().toISOString().replace(/[-:]/g, '').replace(/\.\d+Z$/, 'Z');
  var takenIds = new Set();
  for (var entryIndex = 0; entryIndex < history.length; entryIndex++) {
    takenIds.add(history[entryIndex].id);
  }

  var entryId = baseId;
  var suffix = 2;
  while (takenIds.has(entryId)) {
    entryId = `${baseId}-${suffix}`;
    suffix++;
  }

  return entryId;
}

function getDiffPath(stateDir, entryId) {
  return join(stateDir, 'diffs', `${entryId}.json`);
}
