import { mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { basename, join } from 'node:path';
import { getDocument, version } from 'pdfjs-dist/legacy/build/pdf.mjs';
import { walkMarkdownTree } from '../vault-registry.js';
import { toDocPath } from './search-index.js';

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
      console.warn(`[pdf] skip ${pdfPaths[pathIndex]}: ${error.message}`);
      continue;
    }

    var entry = cached[docPath];
    if (!entry || entry.size !== stats.size || entry.mtimeMs !== stats.mtimeMs) {
      entry = { size: stats.size, mtimeMs: stats.mtimeMs, pages: await extractPages(pdfPaths[pathIndex]) };
      extracted++;
    }

    current[docPath] = entry;
    texts.set(docPath, entry.pages);
  }
  pdfTexts.set(vaultPath, texts);

  if (cachePath && extracted > 0) {
    mkdirSync(dataDir, { recursive: true });
    writeFileSync(cachePath, JSON.stringify(current));
  }
  return { pdfCount: pdfPaths.length, extracted };
}

export function getPdfPages(vaultPath, docPath) {
  var texts = pdfTexts.get(vaultPath);
  if (!texts) {
    return undefined;
  }

  return texts.get(docPath);
}

async function extractPages(fullPath) {
  var pages = [];
  try {
    var loadingTask = getDocument({ data: new Uint8Array(readFileSync(fullPath)), verbosity: 0, isEvalSupported: false });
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
      pages.push(text.replace(/[ \t]+/g, ' ').replace(/\n{3,}/g, '\n\n').trim());
      page.cleanup();
    }
  } catch (error) {
    console.warn(`[pdf] ${fullPath} stops after ${pages.length} readable pages: ${error.message}`);
  }

  if (loadingTask) {
    await loadingTask.destroy();
  }
  return pages;
}
