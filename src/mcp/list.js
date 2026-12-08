import { isVaultFolder } from '../vault/vaultRegistry.js';
import { listFiles, clampInt, normalizeSection, unknownSectionError } from '../vault/vault.js';

export var DEFAULT_LIST_LIMIT = 50;
export var MAX_LIST_LIMIT = 500;
var SECTION_MISSING_MESSAGE = 'Der Parameter section fehlt.';

export function handleList(vaultPath, params) {
  var section = normalizeSection(params.section);
  if (!section) {
    return { error: SECTION_MISSING_MESSAGE };
  }

  if (!isVaultFolder(vaultPath, section)) {
    return unknownSectionError(vaultPath, section);
  }

  var subfolder = normalizeSection(params.subfolder);
  if (subfolder && !isVaultFolder(vaultPath, `${section}/${subfolder}`)) {
    return { error: `Den Unterordner "${subfolder}" gibt es in "${section}" nicht. Unterordner zeigt overview.` };
  }

  var files = listFiles(vaultPath, section, subfolder);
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
