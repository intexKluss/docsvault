import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { isVaultFolder } from '../vault/vaultRegistry.js';
import { getCachedSections } from '../vault/vaultCache.js';
import { listFiles, normalizeSection, unknownSectionError } from '../vault/vault.js';

var MAX_INLINE_SUBFOLDERS = 8;
var MAX_INLINE_TITLES = 40;

export function handleOverview(vaultPath, params, vaultName = 'Documentation') {
  var section = normalizeSection(params.section);
  if (section) {
    return renderSectionOverview(vaultPath, section);
  }

  var output = `# ${vaultName}`;
  var manifestPath = join(vaultPath, 'manifest.json');
  if (existsSync(manifestPath)) {
    var crawledAt = JSON.parse(readFileSync(manifestPath, 'utf8')).crawledAt;
    output += ` (Stand ${new Date(crawledAt).toLocaleDateString('de-DE', { timeZone: 'Europe/Berlin', day: '2-digit', month: '2-digit', year: 'numeric' })})`;
  }
  output += '\n\n';

  var sections = getCachedSections(vaultPath);
  for (var sectionIndex = 0; sectionIndex < sections.length; sectionIndex++) {
    var sectionName = sections[sectionIndex];
    var files = listFiles(vaultPath, sectionName);
    var subfolderSet = new Set();
    var directPageCount = 0;
    for (var fileIndex = 0; fileIndex < files.length; fileIndex++) {
      var subfolder = subfolderOf(files[fileIndex], sectionName);
      if (!subfolder) {
        directPageCount++;
        continue;
      }

      subfolderSet.add(subfolder);
    }
    var subfolders = Array.from(subfolderSet);
    subfolders.sort();

    var shown = '';
    if (directPageCount > 0) {
      shown = `${directPageCount} direkt`;
    }
    for (var folderIndex = 0; folderIndex < subfolders.length && folderIndex < MAX_INLINE_SUBFOLDERS; folderIndex++) {
      if (shown) {
        shown += ', ';
      }
      shown += subfolders[folderIndex];
    }
    if (subfolders.length > MAX_INLINE_SUBFOLDERS) {
      shown += `, +${subfolders.length - MAX_INLINE_SUBFOLDERS} weitere, nutze overview(${sectionName})`;
    }

    var subfolderInfo = '';
    if (shown) {
      subfolderInfo = ` (${shown})`;
    }
    output += `- ${sectionName}: ${files.length} Seiten${subfolderInfo}\n`;
  }
  return output;
}

function renderSectionOverview(vaultPath, section) {
  if (!isVaultFolder(vaultPath, section)) {
    return unknownSectionError(vaultPath, section);
  }

  var files = listFiles(vaultPath, section);
  if (files.length === 0) {
    return `Der Bereich "${section}" ist leer.`;
  }

  if (files.length <= MAX_INLINE_TITLES) {
    return renderPageTitles(section, files);
  }

  var pageCounts = new Map();
  var directPageCount = 0;
  for (var fileIndex = 0; fileIndex < files.length; fileIndex++) {
    var subfolder = subfolderOf(files[fileIndex], section);
    if (!subfolder) {
      directPageCount++;
      continue;
    }

    pageCounts.set(subfolder, (pageCounts.get(subfolder) || 0) + 1);
  }
  var subfolderNames = Array.from(pageCounts.keys());
  subfolderNames.sort(function (first, second) {
    return first.localeCompare(second);
  });

  var summary = `## ${section} (${files.length} Seiten, ${subfolderNames.length} Unterordner)\n\n`;
  if (directPageCount > 0) {
    summary += `- (direkt in ${section}): ${directPageCount} Seiten\n`;
  }
  for (var nameIndex = 0; nameIndex < subfolderNames.length; nameIndex++) {
    summary += `- ${subfolderNames[nameIndex]}: ${pageCounts.get(subfolderNames[nameIndex])} Seiten\n`;
  }

  if (subfolderNames.length > 0) {
    summary += `\nSeitentitel: list(section="${section}", subfolder="${subfolderNames[0]}").`;
  } else {
    summary += `\nSeitentitel: list(section="${section}").`;
  }
  summary += '\nDirekt suchen ist meist schneller als durchblättern.';
  return summary;
}

function renderPageTitles(section, files) {
  var namesByGroup = new Map();
  for (var fileIndex = 0; fileIndex < files.length; fileIndex++) {
    var group = subfolderOf(files[fileIndex], section) || '_root';
    if (!namesByGroup.has(group)) {
      namesByGroup.set(group, []);
    }
    namesByGroup.get(group).push(files[fileIndex].name);
  }

  var listing = `## ${section} (${files.length} Seiten)\n\n`;
  var groupEntries = Array.from(namesByGroup.entries());
  groupEntries.sort();
  for (var entryIndex = 0; entryIndex < groupEntries.length; entryIndex++) {
    var groupName = groupEntries[entryIndex][0];
    var names = groupEntries[entryIndex][1];
    names.sort();
    if (groupName !== '_root') {
      listing += `### ${groupName}\n`;
    }
    for (var nameIndex = 0; nameIndex < names.length; nameIndex++) {
      listing += `- ${names[nameIndex]}\n`;
    }
    listing += '\n';
  }
  return listing;
}

function subfolderOf(file, section) {
  var pathParts = file.path.slice(section.length + 1).split('/');
  if (pathParts.length === 1) {
    return '';
  }

  return pathParts[0];
}
