import { mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { basename, join } from 'node:path';
import { getDocument, version } from 'pdfjs-dist/legacy/build/pdf.mjs';
import { walkMarkdownTree } from './vaultRegistry.js';
import { toDocPath } from './searchIndex.js';

var pdfTexts = new Map();

export async function loadPdfTexts(vaultPath, dataDir) {
  var cachePath = '';
  var cached = {};
  if (dataDir) {
    cachePath = join(dataDir, `pdfText.${basename(vaultPath)}.${version}.json`);
    try {
      cached = JSON.parse(readFileSync(cachePath, 'utf8')) || {};
    } catch {
      cached = {};
    }
  }

  var pdfPaths = walkMarkdownTree(vaultPath).pdfs;
  var texts = new Map();
  var current = {};
  var extracted = 0;
  for (var pathIndex = 0; pathIndex < pdfPaths.length; pathIndex++) {
    var docPath = toDocPath(vaultPath, pdfPaths[pathIndex]);
    try {
      var stats = statSync(pdfPaths[pathIndex]);
    } catch (error) {
      console.warn(`[pdf] ${pdfPaths[pathIndex]} skipped: ${error.message}`);
      continue;
    }

    var entry = cached[docPath];
    if (entry && entry.size === stats.size && entry.mtimeMs === stats.mtimeMs) {
      current[docPath] = entry;
      texts.set(docPath, entry.pages);
      continue;
    }

    var pages = [];
    try {
      pages = await extractPdfPages(readFileSync(pdfPaths[pathIndex]));
    } catch (error) {
      if (error.pages) {
        pages = error.pages;
      }
      console.warn(`[pdf] ${pdfPaths[pathIndex]} stops after ${pages.length} readable pages: ${error.message}`);
    }

    current[docPath] = { size: stats.size, mtimeMs: stats.mtimeMs, pages };
    texts.set(docPath, pages);
    extracted++;
  }
  pdfTexts.set(vaultPath, texts);

  if (cachePath && extracted > 0) {
    mkdirSync(dataDir, { recursive: true });
    writeFileSync(cachePath, JSON.stringify(current));
  }
  return { pdfCount: pdfPaths.length, extracted };
}

export async function extractPdfPages(pdfBuffer, onPage) {
  var pages = [];
  var loadingTask = getDocument({ data: new Uint8Array(pdfBuffer), verbosity: 0, isEvalSupported: false });
  try {
    var pdf = await loadingTask.promise;
    for (var pageNumber = 1; pageNumber <= pdf.numPages; pageNumber++) {
      var page = await pdf.getPage(pageNumber);
      var content = await page.getTextContent();
      var text = '';
      for (var itemIndex = 0; itemIndex < content.items.length; itemIndex++) {
        text += content.items[itemIndex].str;
        if (content.items[itemIndex].hasEOL) {
          text += '\n';
        }
      }
      var pageText = text.replace(/[ \t]+/g, ' ').replace(/\n{3,}/g, '\n\n').trim();
      pages.push(pageText);
      page.cleanup();
      if (!onPage) {
        continue;
      }

      var stopReading = onPage(pageText, pageNumber, pdf.numPages);
      if (stopReading) {
        break;
      }
    }
  } catch (error) {
    error.pages = pages;
    throw error;
  } finally {
    await loadingTask.destroy();
  }

  return pages;
}

export function getPdfPages(vaultPath, docPath) {
  var texts = pdfTexts.get(vaultPath);
  if (!texts) {
    return undefined;
  }

  return texts.get(docPath);
}
