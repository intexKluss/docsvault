import { readdirSync, readFileSync, existsSync, statSync, realpathSync } from 'node:fs';
import { join, resolve, relative, normalize, isAbsolute, sep } from 'node:path';

var SKIP_DIRS = new Set(['crawl', 'node_modules', 'otris-teras', 'otris-teras-build']);
var TOOL_PREFIX_PATTERN = /^[a-z][a-z0-9_]*$/;
var DEFAULT_TECHNICAL_SECTION = 'Scripting/TERAS API';

export var TOOL_SUFFIXES = ['search', 'read', 'list', 'overview', 'status'];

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
    var meta = readMeta(vaultDir);
    var name = readMetaText(meta, 'name', folderName);
    var vault = {
      name,
      description: readMetaText(meta, 'description', `Documentation vault '${name}'.`),
      toolPrefix: readMetaText(meta, 'toolPrefix', slugify(folderName)),
      searchHint: readMetaText(meta, 'searchHint', ''),
      technicalSection: findTechnicalSection(vaultDir, meta),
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

    if (!hasAnyMarkdown(vaultDir)) {
      console.warn(`[vault-registry] skip '${folderName}': no .md files found`);
      continue;
    }

    folderByPrefix.set(vault.toolPrefix, folderName);
    registry.push(vault);
  }

  registry.sort((firstVault, secondVault) => firstVault.toolPrefix.localeCompare(secondVault.toolPrefix));
  return registry;
}

export function getToolSuffixes(vault) {
  if (vault.technicalSection) {
    return ['search', 'technical_search', 'read', 'list', 'overview', 'status'];
  }

  return TOOL_SUFFIXES;
}

export function describeVaults(registry) {
  var vaultList = '';
  for (var vaultIndex = 0; vaultIndex < registry.length; vaultIndex++) {
    var vault = registry[vaultIndex];
    var suffixes = getToolSuffixes(vault);
    var tools = '';
    for (var suffixIndex = 0; suffixIndex < suffixes.length; suffixIndex++) {
      if (suffixIndex > 0) {
        tools += ', ';
      }
      tools += `${vault.toolPrefix}_${suffixes[suffixIndex]}`;
    }

    if (vaultIndex > 0) {
      vaultList += '\n\n';
    }
    vaultList += `- **${vault.name}**: ${vault.description}\n  Tools: ${tools}`;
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

function readMeta(vaultDir) {
  var metaPath = join(vaultDir, '_meta.json');
  if (!existsSync(metaPath)) {
    return null;
  }

  try {
    var meta = JSON.parse(readFileSync(metaPath, 'utf-8'));
  } catch (err) {
    console.warn(`[vault-registry] ${metaPath}: invalid JSON (${err.message}), ignoring`);
    return null;
  }

  if (!meta || typeof meta !== 'object' || Array.isArray(meta)) {
    console.warn(`[vault-registry] ${metaPath}: _meta.json must be an object, ignoring`);
    return null;
  }

  return meta;
}

function readMetaText(meta, key, fallback) {
  if (!meta || !meta[key]) {
    return fallback;
  }

  return String(meta[key]).trim() || fallback;
}

function findTechnicalSection(vaultDir, meta) {
  var section = DEFAULT_TECHNICAL_SECTION;
  if (meta && Object.hasOwn(meta, 'technicalSection')) {
    section = String(meta.technicalSection).trim();
  }

  var normalizedSection = normalize(section).replace(/\\/g, '/');
  if (!section || normalizedSection !== section) {
    return undefined;
  }

  var sectionPath = resolve(vaultDir, normalizedSection);
  var vaultRelativePath = relative(vaultDir, sectionPath);
  if (!vaultRelativePath || isAbsolute(vaultRelativePath)) {
    return undefined;
  }
  if (vaultRelativePath === '..' || vaultRelativePath.startsWith('..' + sep)) {
    return undefined;
  }

  try {
    if (!statSync(sectionPath).isDirectory()) {
      return undefined;
    }

    var realRelativePath = relative(realpathSync(vaultDir), realpathSync(sectionPath));
    if (!realRelativePath || isAbsolute(realRelativePath)) {
      return undefined;
    }
    if (realRelativePath === '..' || realRelativePath.startsWith('..' + sep)) {
      return undefined;
    }
  } catch {
    return undefined;
  }

  return normalizedSection;
}

function hasAnyMarkdown(dir) {
  try {
    var entries = readdirSync(dir, { withFileTypes: true });
  } catch {
    return false;
  }

  for (var entryIndex = 0; entryIndex < entries.length; entryIndex++) {
    var entry = entries[entryIndex];
    if (entry.isSymbolicLink() || isSkippedDir(entry.name)) {
      continue;
    }

    if (entry.isDirectory() && hasAnyMarkdown(join(dir, entry.name))) {
      return true;
    }
    if (entry.isFile() && entry.name.toLowerCase().endsWith('.md')) {
      return true;
    }
  }

  return false;
}
