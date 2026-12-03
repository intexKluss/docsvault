import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, it, after, before } from 'node:test';
import { loadPdfTexts } from '../../src/vault/pdfText.js';
import { listFiles, readDoc, searchDocs } from '../../src/vault/vault.js';
import { createTempVaultsRoot } from '../helpers/temp-vault.js';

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

describe('pdf edge cases', function () {
  var edgeVault = createTempVaultsRoot({
    edge: {
      files: {
        'x/Broken.pdf': createPdf(['Kaputter Seitenbaum mit Kaputtmarker und noch etwas mehr Text dazu.']).replace('/Kids [4 0 R ]', '/Kids [2 0 R ]'),
        'x/Good.pdf': createPdf(['Dieses PDF ist heil und enthält den Gutmarker in einem ganz normalen Satz.']),
        'x/Upper.PDF': createPdf(['Grossgeschriebene Endung mit dem Endungsmarker in einem ganz normalen Satz.']),
        'x/weird.pdf.md': '# Weird\n\nMarkdown Seite mit Seltsammarker im Namen.',
        'x/Same.pdf': createPdf(['Das PDF Gegenstueck traegt den Pdfzwillingmarker in einem ganz normalen Satz.']),
        'x/Same.pdf.md': '# Same\n\nDie Markdown Seite traegt den Mdzwillingmarker.',
        'x/Leer.pdf': createPdf(['   ']),
        'y/Page.md': '# Page\n\nEine Seite neben einem kurzen PDF.',
        'y/Kurz.pdf': createPdf(['Kurzpdfmarkerwort Superlangeswortnummerzwei Drittelangeswortimtext']),
      },
    },
  });
  var edgePath = join(edgeVault.root, 'edge');

  before(async function () {
    await loadPdfTexts(edgePath, join(mkdtempSync(join(tmpdir(), 'docsvault-pdf-')), 'missing', 'folder'));
  });

  after(edgeVault.cleanup);

  it('keeps the other pdfs when one has a broken page tree', function () {
    assert.equal(searchDocs(edgePath, 'Gutmarker')[0].file, 'x/Good.pdf');
  });

  it('treats an upper case extension like a pdf', function () {
    var results = searchDocs(edgePath, 'Endungsmarker');

    assert.equal(results[0].file, 'x/Upper.PDF');
    assert.match(readDoc(edgePath, results[0].file, 4000, { locator: results[0].locator }).content, /Endungsmarker/);
  });

  it('opens a markdown page whose name ends in .pdf', function () {
    var results = searchDocs(edgePath, 'Seltsammarker');

    assert.equal(results[0].file, 'x/weird.pdf.md');
    assert.match(readDoc(edgePath, results[0].file).content, /Seltsammarker/);
  });

  it('keeps a pdf and a markdown page of the same name apart', function () {
    var pdfHit = searchDocs(edgePath, 'Pdfzwillingmarker')[0];
    var markdownHit = searchDocs(edgePath, 'Mdzwillingmarker')[0];

    assert.equal(pdfHit.file, 'x/Same.pdf');
    assert.equal(markdownHit.file, 'x/Same.pdf.md');
    assert.match(readDoc(edgePath, markdownHit.file, 4000, { locator: markdownHit.locator }).content, /Mdzwillingmarker/);
  });

  it('says when a pdf has no readable text', function () {
    assert.match(readDoc(edgePath, 'x/Leer.pdf').content, /keinen lesbaren Text/);
  });

  it('searches a short pdf next to book pages', function () {
    assert.equal(searchDocs(edgePath, 'Kurzpdfmarkerwort')[0].file, 'y/Kurz.pdf');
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
