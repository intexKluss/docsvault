import { existsSync } from 'node:fs';
import { getCachedManifest, getCachedSections } from './vault-cache.js';
import { listFiles } from './vault.js';

var MS_PER_DAY = 1000 * 60 * 60 * 24;

export function handleStatus(vaultPath) {
  if (!existsSync(vaultPath)) {
    return {
      status: 'not_installed',
      message: 'No documentation found. Vault directory is missing.',
    };
  }

  var manifest = getCachedManifest(vaultPath);
  var sections = getCachedSections(vaultPath);
  if (!manifest) {
    var totalPages = countPages(vaultPath, sections);
    return {
      status: 'unknown',
      message: `Documentation found (${totalPages} pages, ${sections.length} sections) but no manifest.`,
      pages: totalPages,
      sections: sections.length,
    };
  }

  var pages = manifest.pageCount;
  if (pages == null) {
    pages = countPages(vaultPath, sections);
  }

  var daysOld = Math.floor((new Date() - new Date(manifest.crawledAt)) / MS_PER_DAY);
  var status = 'stale';
  var message = `Documentation is ${daysOld} days old, may be outdated.`;
  if (daysOld <= 7) {
    var age = `${daysOld} days ago`;
    if (daysOld === 0) {
      age = 'today';
    }
    status = 'current';
    message = `Documentation is up to date (updated ${age}).`;
  } else if (daysOld <= 30) {
    status = 'aging';
    message = `Documentation is ${daysOld} days old.`;
  }

  return {
    status,
    message,
    crawledAt: manifest.crawledAt,
    daysOld,
    pages,
    pdfs: manifest.pdfCount || 0,
    errors: manifest.errorCount || 0,
    sections: manifest.sections || sections,
    crawlerVersion: manifest.crawlerVersion || 'unknown',
  };
}

function countPages(vaultPath, sections) {
  var total = 0;
  for (var sectionIndex = 0; sectionIndex < sections.length; sectionIndex++) {
    total += listFiles(vaultPath, sections[sectionIndex]).length;
  }
  return total;
}
