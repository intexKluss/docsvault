import { getSections, listFiles, getManifest } from './vault.js';

var MAX_INLINE_SUBFOLDERS = 8;
var MAX_INLINE_TITLES = 40;

export function handleOverview(vaultPath, params, vaultName = 'Documentation') {
  if (params.section) {
    return renderSectionOverview(vaultPath, params.section);
  }

  var manifest = getManifest(vaultPath);
  var output = `# ${vaultName}`;
  if (manifest?.crawledAt) {
    output += ` (updated: ${manifest.crawledAt.split('T')[0]})`;
  }
  output += '\n\n';

  var sections = getSections(vaultPath);
  for (var sectionIndex = 0; sectionIndex < sections.length; sectionIndex++) {
    var sectionName = sections[sectionIndex];
    var files = listFiles(vaultPath, sectionName);
    var subfolderSet = new Set();
    var directPageCount = 0;
    for (var fileIndex = 0; fileIndex < files.length; fileIndex++) {
      var pathParts = files[fileIndex].path.split('/');
      if (pathParts.length <= 2) {
        directPageCount++;
        continue;
      }
      subfolderSet.add(pathParts[1]);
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
    output += `- ${sectionName}: ${files.length} pages${subfolderInfo}\n`;
  }
  return output;
}

function renderSectionOverview(vaultPath, section) {
  var files = listFiles(vaultPath, section);
  if (files.length === 0) {
    return `Section "${section}" not found or empty.`;
  }

  if (files.length <= MAX_INLINE_TITLES) {
    var namesByGroup = new Map();
    for (var fileIndex = 0; fileIndex < files.length; fileIndex++) {
      var pathParts = files[fileIndex].path.split('/');
      var group = '_root';
      if (pathParts.length > 2) {
        group = pathParts[1];
      }
      if (!namesByGroup.has(group)) {
        namesByGroup.set(group, []);
      }
      namesByGroup.get(group).push(files[fileIndex].name);
    }

    var listing = `## ${section} (${files.length} pages)\n\n`;
    var groupEntries = Array.from(namesByGroup.entries());
    groupEntries.sort();
    for (var entryIndex = 0; entryIndex < groupEntries.length; entryIndex++) {
      var names = groupEntries[entryIndex][1];
      names.sort();
      if (groupEntries[entryIndex][0] !== '_root') {
        listing += `### ${groupEntries[entryIndex][0]}\n`;
      }
      for (var nameIndex = 0; nameIndex < names.length; nameIndex++) {
        listing += `- ${names[nameIndex]}\n`;
      }
      listing += '\n';
    }
    return listing;
  }

  var pageCounts = new Map();
  var directPageCount = 0;
  for (var fileIndex = 0; fileIndex < files.length; fileIndex++) {
    var pathParts = files[fileIndex].path.split('/');
    if (pathParts.length <= 2) {
      directPageCount++;
      continue;
    }
    pageCounts.set(pathParts[1], (pageCounts.get(pathParts[1]) || 0) + 1);
  }
  var subfolders = Array.from(pageCounts.entries());
  subfolders.sort(function (first, second) {
    return first[0].localeCompare(second[0]);
  });

  var summary = `## ${section} (${files.length} pages, ${subfolders.length} subfolders)\n\n`;
  if (directPageCount > 0) {
    summary += `- (direkt in ${section}): ${directPageCount} pages\n`;
  }
  for (var subfolderIndex = 0; subfolderIndex < subfolders.length; subfolderIndex++) {
    summary += `- ${subfolders[subfolderIndex][0]}: ${subfolders[subfolderIndex][1]} pages\n`;
  }

  if (subfolders.length > 0) {
    summary += `\nSeitentitel: list(section="${section}", subfolder="${subfolders[0][0]}").`;
  } else {
    summary += `\nSeitentitel: list(section="${section}").`;
  }
  summary += '\nDirekt suchen ist meist schneller als durchblättern.';
  return summary;
}
