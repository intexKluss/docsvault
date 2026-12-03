import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, it, after, before } from 'node:test';
import { loadPdfTexts } from '../src/tools/pdfText.js';
import { listFiles, readDoc, searchDocs } from '../src/tools/vault.js';
import { createTempVaultsRoot } from './helpers/temp-vault.js';

var FIRST_PAGE = 'Die erste Seite beschreibt nur das Vorwort und sonst gar nichts Wichtiges.';
var SECOND_PAGE = 'Die Stoppwortliste wpl.swl liegt im Volltextindex Ordner des Servers bereit.';
var testVault = createTempVaultsRoot({
  docs: {
    files: {
      'api/Page.md': '# Page\n\nNormale Seite ohne PDF Inhalt.',
      'Handbuch/Volltext.pdf': createPdf([FIRST_PAGE, SECOND_PAGE]),
      'Buch/Kapitel.md': '# Kapitel\n\nDas Kapitel beschreibt die Ablage der Belege im Archiv und die Fristen fuer die Loeschung nach zehn Jahren.',
      'Buch/Druckfassung.pdf': createPdf(['Kapitel Das Kapitel beschreibt die Ablage der Belege im Archiv und die Fristen fuer die Loeschung nach zehn Jahren. Kopiermarker']),
      'Buch/Anhang.pdf': createPdf(['Der Anhang bringt eigene Tabellen mit Anhangmarker und steht so nirgends auf den Seiten des Buchs.']),
    },
  },
});
var vaultPath = join(testVault.root, 'docs');
var dataDir = mkdtempSync(join(tmpdir(), 'docsvault-pdf-'));
var firstLoad;

before(async function () {
  firstLoad = await loadPdfTexts(vaultPath, dataDir);
});

after(testVault.cleanup);

describe('pdf text', function () {
  it('finds a pdf page by its text and points to the page', function () {
    var results = searchDocs(vaultPath, 'Stoppwortliste wpl.swl');

    assert.equal(results[0].file, 'Handbuch/Volltext.pdf');
    assert.equal(results[0].locator, 'S2');
    assert.match(results[0].snippet, /Stoppwortliste/);
  });

  it('reads one page by its locator', function () {
    var doc = readDoc(vaultPath, 'Handbuch/Volltext.pdf', 4000, { locator: 'S2' });

    assert.match(doc.content, /Seite 2 von 2/);
    assert.match(doc.content, /wpl\.swl/);
    assert.doesNotMatch(doc.content, /Vorwort/);
  });

  it('keeps a print copy of a book readable but out of the search', function () {
    var results = searchDocs(vaultPath, 'Kopiermarker');
    var doc = readDoc(vaultPath, 'Buch/Druckfassung.pdf', 4000);

    assert.deepEqual(results, []);
    assert.match(doc.content, /Kopiermarker/);
  });

  it('searches a pdf next to book pages when its text is its own', function () {
    var results = searchDocs(vaultPath, 'Anhangmarker');

    assert.equal(results[0].file, 'Buch/Anhang.pdf');
  });

  it('lists pdfs next to the pages', function () {
    var files = listFiles(vaultPath, 'Buch');
    var paths = [];
    for (var fileIndex = 0; fileIndex < files.length; fileIndex++) {
      paths.push(files[fileIndex].path);
    }

    assert.deepEqual(paths.sort(), ['Buch/Anhang.pdf', 'Buch/Druckfassung.pdf', 'Buch/Kapitel']);
  });

  it('reads the text only once and then from the cache', async function () {
    var secondLoad = await loadPdfTexts(vaultPath, dataDir);

    assert.deepEqual(firstLoad, { pdfCount: 3, extracted: 3 });
    assert.deepEqual(secondLoad, { pdfCount: 3, extracted: 0 });
  });
});

function createPdf(pageTexts) {
  var objects = ['<< /Type /Catalog /Pages 2 0 R >>'];
  var kids = '';
  for (var pageIndex = 0; pageIndex < pageTexts.length; pageIndex++) {
    kids += `${4 + pageIndex * 2} 0 R `;
  }
  objects.push(`<< /Type /Pages /Kids [${kids}] /Count ${pageTexts.length} >>`);
  objects.push('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>');
  for (var textIndex = 0; textIndex < pageTexts.length; textIndex++) {
    var stream = `BT /F1 6 Tf 20 720 Td (${pageTexts[textIndex]}) Tj ET`;
    objects.push(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 3 0 R >> >> /Contents ${5 + textIndex * 2} 0 R >>`);
    objects.push(`<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`);
  }

  var pdf = '%PDF-1.4\n';
  var offsets = [];
  for (var objectIndex = 0; objectIndex < objects.length; objectIndex++) {
    offsets.push(pdf.length);
    pdf += `${objectIndex + 1} 0 obj\n${objects[objectIndex]}\nendobj\n`;
  }
  var xrefOffset = pdf.length;
  pdf += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  for (var offsetIndex = 0; offsetIndex < offsets.length; offsetIndex++) {
    pdf += `${String(offsets[offsetIndex]).padStart(10, '0')} 00000 n \n`;
  }
  pdf += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xrefOffset}\n%%EOF`;
  return pdf;
}
