import { readdirSync, readFileSync, existsSync } from 'node:fs';
import { join, resolve } from 'node:path';

var SKIP_DIRS = new Set(['crawl', 'node_modules']);
var TOOL_PREFIX_PATTERN = /^[a-z][a-z0-9_]*$/;

var reportedUnreadableFolders = new Set();

export function loadVaultRegistry(vaultsRoot) {
  var absoluteRoot = resolve(vaultsRoot);
  if (!existsSync(absoluteRoot)) {
    console.warn(`[vault-registry] VAULTS_ROOT does not exist: ${absoluteRoot}`);
    return [];
  }

  try {
    var rootEntries = readdirSync(absoluteRoot, { withFileTypes: true });
  } catch (err) {
    console.warn(`[vault-registry] cannot read VAULTS_ROOT ${absoluteRoot}: ${err.message}`);
    return [];
  }

  var folderNames = [];
  for (var entryIndex = 0; entryIndex < rootEntries.length; entryIndex++) {
    var rootEntry = rootEntries[entryIndex];
    if (!rootEntry.isDirectory() || rootEntry.name.startsWith('.')) {
      continue;
    }

    folderNames.push(rootEntry.name);
  }
  folderNames.sort();

  var registry = [];
  var folderByPrefix = new Map();
  for (var folderIndex = 0; folderIndex < folderNames.length; folderIndex++) {
    var folderName = folderNames[folderIndex];
    var vaultDir = join(absoluteRoot, folderName);
    var meta = readJsonObject(join(vaultDir, '_meta.json'));
    var name = readMetaText(meta, 'name', folderName);
    var vault = {
      name,
      description: readMetaText(meta, 'description', `Documentation vault '${name}'.`),
      toolPrefix: readMetaText(meta, 'toolPrefix', slugify(folderName)),
      searchHint: readMetaText(meta, 'searchHint', ''),
      crawledAt: readMetaText(readJsonObject(join(vaultDir, 'manifest.json')), 'crawledAt', null),
      path: vaultDir,
    };

    if (!TOOL_PREFIX_PATTERN.test(vault.toolPrefix)) {
      console.warn(`[vault-registry] skip '${folderName}': invalid toolPrefix '${vault.toolPrefix}' (must match ${TOOL_PREFIX_PATTERN})`);
      continue;
    }

    if (folderByPrefix.has(vault.toolPrefix)) {
      console.warn(`[vault-registry] skip '${folderName}': toolPrefix '${vault.toolPrefix}' already used by '${folderByPrefix.get(vault.toolPrefix)}'`);
      continue;
    }

    try {
      var markdownFiles = walkMarkdownTree(vaultDir).files;
    } catch (err) {
      console.warn(`[vault-registry] skip '${folderName}': ${err.message}`);
      continue;
    }

    if (markdownFiles.length === 0) {
      console.warn(`[vault-registry] skip '${folderName}': no .md files found`);
      continue;
    }

    folderByPrefix.set(vault.toolPrefix, folderName);
    registry.push(vault);
  }

  registry.sort(function (firstVault, secondVault) {
    return firstVault.toolPrefix.localeCompare(secondVault.toolPrefix);
  });
  return registry;
}

export function describeVaults(registry) {
  var vaultList = '';
  for (var vaultIndex = 0; vaultIndex < registry.length; vaultIndex++) {
    var vault = registry[vaultIndex];
    var prefix = vault.toolPrefix;
    if (vaultIndex > 0) {
      vaultList += '\n\n';
    }
    vaultList += `- **${vault.name}**: ${vault.description}\n  Tools: ${prefix}_overview, ${prefix}_search, ${prefix}_read, ${prefix}_list`;
  }

  return vaultList;
}

export function isSkippedDir(name) {
  return name.startsWith('.') || name.startsWith('_') || SKIP_DIRS.has(name);
}

export function slugify(name) {
  return String(name)
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '');
}

export function isVaultFolder(vaultDir, folderPath) {
  var parts = folderPath.split('/');
  var directory = vaultDir;
  for (var partIndex = 0; partIndex < parts.length; partIndex++) {
    if (isSkippedDir(parts[partIndex]) || !hasSubdirectory(directory, parts[partIndex])) {
      return false;
    }

    directory = join(directory, parts[partIndex]);
  }
  return true;
}

export function walkMarkdownTree(rootDir) {
  try {
    var rootEntries = readdirSync(rootDir, { withFileTypes: true });
  } catch (error) {
    throw new Error(`Failed to read directory "${rootDir}": ${error.message}`);
  }

  var tree = { directories: [], files: [], pdfs: [] };
  collectMarkdownEntries(rootDir, rootEntries, tree);
  return tree;
}

function readJsonObject(filePath) {
  if (!existsSync(filePath)) {
    return null;
  }

  try {
    var content = JSON.parse(readFileSync(filePath, 'utf8'));
  } catch (err) {
    console.warn(`[vault-registry] ${filePath}: invalid JSON (${err.message}), ignoring`);
    return null;
  }

  if (!content || typeof content !== 'object' || Array.isArray(content)) {
    console.warn(`[vault-registry] ${filePath}: must be an object, ignoring`);
    return null;
  }

  return content;
}

function readMetaText(meta, key, fallback) {
  if (!meta || !meta[key]) {
    return fallback;
  }

  return String(meta[key]).trim() || fallback;
}

function hasSubdirectory(directory, name) {
  try {
    var entries = readdirSync(directory, { withFileTypes: true });
  } catch {
    return false;
  }

  for (var entryIndex = 0; entryIndex < entries.length; entryIndex++) {
    if (entries[entryIndex].name === name && entries[entryIndex].isDirectory()) {
      return true;
    }
  }
  return false;
}

function collectMarkdownEntries(directory, entries, tree) {
  for (var entryIndex = 0; entryIndex < entries.length; entryIndex++) {
    var entry = entries[entryIndex];
    if (entry.isSymbolicLink()) {
      continue;
    }

    var fullPath = join(directory, entry.name);
    if (entry.isFile() && entry.name.endsWith('.md')) {
      tree.files.push(fullPath);
      continue;
    }

    if (entry.isFile() && /\.pdf$/i.test(entry.name)) {
      tree.pdfs.push(fullPath);
      continue;
    }

    if (!entry.isDirectory() || isSkippedDir(entry.name)) {
      continue;
    }

    try {
      var folderEntries = readdirSync(fullPath, { withFileTypes: true });
    } catch (error) {
      reportUnreadableFolder(fullPath, error);
      continue;
    }

    tree.directories.push(fullPath);
    collectMarkdownEntries(fullPath, folderEntries, tree);
  }
}

function reportUnreadableFolder(folderPath, error) {
  if (reportedUnreadableFolders.has(folderPath)) {
    return;
  }

  reportedUnreadableFolders.add(folderPath);
  console.warn(`[vault-registry] skip unreadable folder ${folderPath}: ${error.message}`);
}
