import { isVaultFolder } from '../vault-registry.js';
import { getCachedSections } from './vault-cache.js';
import { listFiles, clampInt, normalizeSection, unknownSectionError } from './vault.js';

export var DEFAULT_LIST_LIMIT = 50;
export var MAX_LIST_LIMIT = 500;

export function handleList(vaultPath, params) {
  var section = normalizeSection(params.section);
  if (!section) {
    return { error: 'section parameter required' };
  }

  if (!getCachedSections(vaultPath).includes(section)) {
    return unknownSectionError(vaultPath, section);
  }

  var subfolder = normalizeSection(params.subfolder);
  if (subfolder && !isVaultFolder(vaultPath, `${section}/${subfolder}`)) {
    return { error: `Subfolder "${subfolder}" not found in section "${section}". Use the overview tool for subfolders.` };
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
