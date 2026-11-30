import { existsSync, statSync } from 'node:fs';
import { join, normalize } from 'node:path';
import { isSkippedDir } from '../vault-registry.js';
import { searchDocs } from './vault.js';

export function handleSearch(vaultPath, params) {
  if (!existsSync(vaultPath) || !statSync(vaultPath).isDirectory()) {
    console.error('[search] index unavailable: Vault path is not a directory');
    return { error: 'Search index unavailable.' };
  }

  var section = params.section;
  try {
    if (section) {
      var normalizedSection = normalize(section).replace(/\\/g, '/');
      var rawParts = normalizedSection.split('/');
      var parts = [];
      for (var partIndex = 0; partIndex < rawParts.length; partIndex++) {
        if (rawParts[partIndex]) {
          parts.push(rawParts[partIndex]);
        }
      }
      var sectionPath = join(vaultPath, ...parts);
      if (
        normalizedSection !== section
        || !parts.length
        || isSkippedDir(parts[0])
        || !existsSync(sectionPath)
        || !statSync(sectionPath).isDirectory()
      ) {
        return { error: `Section "${section}" not found. Use the overview tool to see valid sections.` };
      }
    }

    return searchDocs(vaultPath, params.query, {
      section,
      maxResults: params.max_results,
      contextLines: params.context_lines,
      detailed: params.response_format === 'detailed',
      maxTokens: params.max_tokens,
    });
  } catch (err) {
    console.error(`[search] index unavailable: ${err.message}`);
    return { error: 'Search index unavailable.' };
  }
}
