import { join } from 'node:path';
import { getCachedSections } from './vault-cache.js';
import { listFiles, clampInt, isInsideDirectory, normalizeSection, unknownSectionError } from './vault.js';

export var DEFAULT_LIST_LIMIT = 50;
export var MAX_LIST_LIMIT = 500;

export function handleList(vaultPath, params) {
  var section = normalizeSection(params.section);
  if (section && !getCachedSections(vaultPath).includes(section)) {
    return unknownSectionError(vaultPath, section);
  }

  var subfolder = params.subfolder;
  var sectionDirectory = join(vaultPath, section);
  if (subfolder && !isInsideDirectory(sectionDirectory, join(sectionDirectory, subfolder))) {
    return { error: `Subfolder "${subfolder}" is outside of section "${section}".` };
  }

  return listFiles(vaultPath, section, subfolder);
}

export function handleListPaged(vaultPath, params) {
  var files = handleList(vaultPath, params);
  if (!Array.isArray(files)) {
    return files;
  }

  var limit = clampInt(params.max_results, 1, MAX_LIST_LIMIT, DEFAULT_LIST_LIMIT);
  var shown = files.slice(0, limit);
  var rest = files.length - shown.length;
  var note = '';
  if (rest > 0) {
    if (params.subfolder) {
      note = `+${rest} weitere Seiten in diesem Subfolder, nutze max_results.`;
    } else {
      note = `+${rest} weitere Seiten, nutze subfolder=... (siehe overview("${params.section}")) oder max_results.`;
    }
  }

  return { files: shown, total: files.length, truncated: rest > 0, note };
}
