import { existsSync, statSync } from 'node:fs';
import { isVaultFolder } from '../vault/vaultRegistry.js';
import { normalizeSection, searchDocs, unknownSectionError } from '../vault/vault.js';

var SEARCH_UNAVAILABLE_MESSAGE = 'Der Suchindex ist gerade nicht verfügbar.';

export function handleSearch(vaultPath, params) {
  if (!existsSync(vaultPath) || !statSync(vaultPath).isDirectory()) {
    console.error('[search] index unavailable: Vault path is not a directory');
    return { error: SEARCH_UNAVAILABLE_MESSAGE };
  }

  var section = normalizeSection(params.section);
  try {
    if (section && !isVaultFolder(vaultPath, section)) {
      return unknownSectionError(vaultPath, section);
    }

    return searchDocs(vaultPath, params.query, {
      section,
      maxResults: params.max_results,
    });
  } catch (err) {
    console.error(`[search] index unavailable: ${err.message}`);
    return { error: SEARCH_UNAVAILABLE_MESSAGE };
  }
}
