import assert from 'node:assert/strict';
import fs from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';
import { join, resolve } from 'node:path';
import { describe, it, after } from 'node:test';
import { handleList } from '../src/tools/list.js';
import { handleRead } from '../src/tools/read.js';
import { splitIntoSections } from '../src/tools/search-index.js';
import { handleSearch } from '../src/tools/search.js';
import { getCachedManifest, getCachedSearchIndex, getCachedSections } from '../src/tools/vault-cache.js';
import { listFiles, readDoc, searchDocs, DEFAULT_MAX_RESULTS } from '../src/tools/vault.js';
import { createTempVaultsRoot } from './helpers/temp-vault.js';

var testVault = createTempVaultsRoot({
  otris: {
    meta: { toolPrefix: 'otris' },
    files: {
      'api/DocFile.md': '---\ntitle: DocFile\nsource: https://example.com\n---\n# DocFile\n\n## Methoden\n\nEine Klasse für Dateien. Hat function upload() method.',
      'api/Interface.md': '# Interface\n\nJede Klasse hat Methoden und function-Definitionen.',
      'howtos/upload.md': '# Upload\n\nSo lädst du etwas hoch. function upload() benutzen.',
      'api/Crlf.md': '---\r\ntitle: CrlfPage\r\nsource: https://example.com\r\n---\r\n# CrlfPage\r\n\r\nDiese Seite nutzt carriage returns überall.\r\n',
      'crawl/crawler.md': '# crawler internals\n\nfunction crawl() läuft hier.',
      'otris-teras-build/output/HTML.md': '# interne TERAS Build-Datei\n\nappendHtml internals.',
      'api/Uebersicht.md': '---\ntitle: Übersicht\n---\n# Übersicht\n\nDiese Seite ist eine Übersicht ueber alles.',
      'Scripting/PortalscriptAPI/classes/context.md': '---\ntitle: context\n---\n# context\n\nDie Klasse context stellt getDocument bereit.\n\n## getDocument\n\ncontext.getDocument() liefert das aktuelle Dokument.',
      'Scripting/TERAS API/Gadget API/HTML.md': '# HTML\n\nappendHtml(newHtml: string): void',
      'api/FrontOnly.md': '---\ntitle: SonderBegriffXyz\n---\n# Heading One\n\nIrgendein Fließtext ohne den Begriff im Body.',
      'examples/ex01.md': '# Example 1\n\nNutzt context irgendwo. Am Mappentyp wird die Eigenschaft gesetzt.',
      'examples/ex02.md': '# Example 2\n\nNutzt context irgendwo. Am Mappentyp wird die Eigenschaft gesetzt.',
      'examples/ex03.md': '# Example 3\n\nNutzt context irgendwo. Am Mappentyp wird die Eigenschaft gesetzt.',
      'examples/ex04.md': '# Example 4\n\nNutzt context irgendwo. Am Mappentyp wird die Eigenschaft gesetzt.',
      'examples/ex05.md': '# Example 5\n\nNutzt context irgendwo. Am Mappentyp wird die Eigenschaft gesetzt.',
      'api/Many.md': '# Many\n\n' + 'token\n'.repeat(14) + 'token',
      'guides/Sections.md': '---\ntitle: Sections\n---\n# Sections\n\nIntro text.\n\n## Alpha\n\nAlpha body line.\n\n### Sub\n\nSub body.\n\n## Beta\n\nBeta body line.',
      'Properties/DlcFile.md': '---\ntitle: "Properties: DlcFile"\n---\n# Properties: DlcFile\n\nEigenschaften am Mappentyp.\n\n## enableAlpha\n\n- **Typ:** enum\n\nSchaltet Alpha ein.\n\n## hasInvoicePlugin\n\n- **Objekte:** DlcFile\n- **Typ:** enum\n\nDas Invoice Plugin kann hiermit aktiviert werden.\n\n## zetaMode\n\n- **Typ:** string\n\nSteuert Zeta.',
      'Handbuch/Mappentyp Konfiguration.md': '# Mappentyp Konfiguration\n\n## Eigenschaft setzen\n\nJeder Mappentyp hat Eigenschaften. Die Eigenschaft wird am Mappentyp gepflegt. Eigenschaft und Mappentyp gehören zusammen.\n\n## Weitere Eigenschaft\n\nNoch eine Eigenschaft am Mappentyp.',
      'Handbuch/Eigenschaften und Felder.md': '# Eigenschaften und Felder\n\n## Eigenschaft am Mappentyp\n\nEine Eigenschaft am Mappentyp steuert das Verhalten. Mappentyp, Eigenschaft, Eigenschaft, Mappentyp.',
      'HowTos/Mappentyp Eigenschaft pflegen.md': '# Mappentyp Eigenschaft pflegen\n\n## Eigenschaft anlegen\n\nSo legst du eine Eigenschaft an einem Mappentyp an. Mappentyp Eigenschaft Mappentyp Eigenschaft.',
      'guides/Many Sections.md': '---\ntitle: Many Sections\n---\n# Many Sections\n\nIntro der Seite mit reichlich Text damit das Intro nicht leer ist.\n\n## Ein\n\nInhalt eins mit genug Text um das Limit zu sprengen.\n\n## Zwei\n\nInhalt zwei mit genug Text um das Limit zu sprengen.\n\n## Drei\n\nInhalt drei mit genug Text um das Limit zu sprengen.\n\n## Vier\n\nInhalt vier mit genug Text um das Limit zu sprengen.\n\n## Fünf\n\nInhalt fünf mit genug Text um das Limit zu sprengen.\n\n## Sechs\n\nInhalt sechs mit genug Text um das Limit zu sprengen.',
      'guides/Long Flat.md': '---\ntitle: Long Flat\n---\n# Long Flat\n\n' + 'Fließtext der einfach immer weiter geht und geht. '.repeat(20) + '\n\n## Hinten\n\nDer hintere Abschnitt.',
      'budget/very-long-path-name-that-must-remain-verbatim-in-search-results.md': '---\ntitle: Ein außergewöhnlich langer Dokumenttitel der das kleine Antwortbudget deutlich übersteigt\n---\n# Budget\n\n## Eine außergewöhnlich lange Überschrift die nicht abgeschnitten werden darf\n\nBudgetMarker',
      'guides/Very Long Navigation.md': '# Navigation\n\nIntro.\n\n## Eine außergewöhnlich lange Überschrift für das enge Antwortbudget Nummer eins\n\nText.\n\n## Eine außergewöhnlich lange Überschrift für das enge Antwortbudget Nummer zwei\n\nText.\n\n## Eine außergewöhnlich lange Überschrift für das enge Antwortbudget Nummer drei\n\nText.\n\n## Eine außergewöhnlich lange Überschrift für das enge Antwortbudget Nummer vier\n\nText.\n\n## Eine außergewöhnlich lange Überschrift für das enge Antwortbudget Nummer fünf\n\nText.',
      'guides/Fenced Headings.md': '# Fenced Headings\n\nIntro.\n\n## Real One\n\n' + 'Long section content. '.repeat(80) + '\n\n```js\n## Backtick Fake\nBacktick hidden body.\n```\n\n~~~text\n### Tilde Fake\nTilde hidden body.\n~~~\n\n## Real Two\n\nBody two.\n\n## Real Three\n\nBody three.\n\n## Real Four\n\nBody four.\n\n## Real Five\n\nBody five.',
      'guides/H1 Boundaries.md': '# First Page\n\nFirst H1 body.\n\n## Child Section\n\nChild body.\n\n# Second Page\n\nSecond H1 body.',
      'scope/Page.md': '# Scoped Page\n\nSectionBoundaryNeedle',
      'scope.md': '# Scope Landing Page\n\nSectionBoundaryNeedle',
      'fuzzy/Target.md': '# Target\n\nCommonSearchToken RareCorrectedNeedle',
      'fuzzy/Noise.md': '# Noise\n\n' + 'CommonSearchToken '.repeat(20),
      'stable/alpha.md': '# Alpha\n\nStableOrderNeedle',
      'stable/zeta.md': '# Zeta\n\nStableOrderNeedle',
    },
  },
});
var VAULT_PATH = join(testVault.root, 'otris');
after(testVault.cleanup);

describe('Vault', function () {
  describe('splitIntoSections', function () {
    it('splits sections with structural H1 headings', function () {
      var sections = splitIntoSections('# Page\n\nIntro\n\n## Details\n\nBody');
      assert.equal(sections.length, 2);
      assert.equal(sections[0].heading, 'Page');
      assert.equal(sections[0].level, 1);
      assert.equal(sections[0].body, 'Intro');
      assert.equal(sections[1].heading, 'Details');
      assert.equal(sections[1].body, 'Body');
    });

    it('ignores ATX headings inside backtick and tilde fences', function () {
      var raw = '# Page\n\n```js\n## Backtick Fake\n```\n\n## Real One\n\n~~~text\n### Tilde Fake\n~~~\n\n## Real Two\n\nBody';
      var sections = splitIntoSections(raw);
      var headings = [];
      for (var sectionIndex = 0; sectionIndex < sections.length; sectionIndex++) {
        headings.push(sections[sectionIndex].heading);
      }

      assert.ok(headings.includes('Real One'));
      assert.ok(headings.includes('Real Two'));
      assert.ok(!headings.includes('Backtick Fake'));
      assert.ok(!headings.includes('Tilde Fake'));
    });

    it('keeps a code fence directly after a heading in that section body', function () {
      var sections = splitIntoSections('# P\n\n## H\n```js\ncode\n```\nafter');
      assert.equal(sections.length, 2);
      assert.equal(sections[1].heading, 'H');
      assert.equal(sections[1].body, '```js\ncode\n```\nafter');
    });

    it('finds words from a code fence directly after a heading', function (testContext) {
      var codeVault = createTempVaultsRoot({
        code: {
          files: {
            'guides/Fenced Code.md': '# Fenced Code\n\n## Usage\n```js\nCodeBlockNeedle();\n```\nafter',
          },
        },
      });
      testContext.after(codeVault.cleanup);

      var results = searchDocs(join(codeVault.root, 'code'), 'CodeBlockNeedle');
      assert.deepEqual(collectFiles(results), ['guides/Fenced Code']);
    });
  });

  describe('getCachedSections', function () {
    it('returns array of section names', function () {
      var sections = getCachedSections(VAULT_PATH);
      assert.ok(Array.isArray(sections));
      assert.ok(sections.length > 0);
    });

    it('excludes dotfiles and underscore-prefixed', function () {
      var sections = getCachedSections(VAULT_PATH);
      for (var sectionIndex = 0; sectionIndex < sections.length; sectionIndex++) {
        assert.ok(!sections[sectionIndex].startsWith('.'));
        assert.ok(!sections[sectionIndex].startsWith('_'));
      }
    });

    it('returns empty array for nonexistent path', function () {
      var sections = getCachedSections('/nonexistent/path');
      assert.deepEqual(sections, []);
    });

    it('excludes crawl and node_modules dirs', function () {
      var sections = getCachedSections(VAULT_PATH);
      assert.ok(!sections.includes('crawl'));
      assert.ok(!sections.includes('node_modules'));
      assert.ok(!sections.includes('otris-teras-build'));
    });
  });

  describe('listFiles', function () {
    it('returns files for a valid section', function () {
      var sections = getCachedSections(VAULT_PATH);
      var files = listFiles(VAULT_PATH, sections[0]);
      assert.ok(Array.isArray(files));
      for (var fileIndex = 0; fileIndex < files.length; fileIndex++) {
        assert.ok(files[fileIndex].name);
        assert.ok(files[fileIndex].path);
        assert.ok(!files[fileIndex].path.endsWith('.md'));
      }
    });

    it('returns empty for nonexistent section', function () {
      var files = listFiles(VAULT_PATH, 'nonexistent-section');
      assert.deepEqual(files, []);
    });

    it('blocks path traversal', function () {
      var files = listFiles(VAULT_PATH, '..', 'src');
      assert.deepEqual(files, []);
    });
  });

  describe('readDoc', function () {
    it('reads a document and parses frontmatter', function () {
      var sections = getCachedSections(VAULT_PATH);
      var files = listFiles(VAULT_PATH, sections[0]);
      var doc = readDoc(VAULT_PATH, files[0].path);
      assert.ok(doc);
      assert.ok('title' in doc);
      assert.ok('content' in doc);
      assert.ok('truncated' in doc);
    });

    it('returns null for nonexistent doc', function () {
      var doc = readDoc(VAULT_PATH, 'nonexistent/doc-that-matches-nothing-zzz');
      assert.equal(doc, null);
    });

    it('blocks path traversal', function () {
      var doc = readDoc(VAULT_PATH, '../../package');
      assert.equal(doc, null);
    });

    it('truncates content when maxLength exceeded', function () {
      var doc = readDoc(VAULT_PATH, 'guides/Long Flat', 300);
      assert.ok(doc.content.length < 1000);
      assert.equal(doc.truncated, true);
    });

    it('returns only the requested heading section', function () {
      var doc = readDoc(VAULT_PATH, 'guides/Sections', 50000, { heading: 'Alpha' });
      assert.ok(doc);
      assert.match(doc.content, /## Alpha/);
      assert.match(doc.content, /Alpha body line/);
      assert.match(doc.content, /Sub body/);
      assert.doesNotMatch(doc.content, /Beta body line/);
      assert.doesNotMatch(doc.content, /Intro text/);
    });

    it('self-heals a wrong path via basename match', function () {
      var doc = readDoc(VAULT_PATH, 'wrongdir/DocFile');
      assert.ok(doc);
      assert.equal(doc.title, 'DocFile');
    });

    it('accepts a markdown link target with extension and anchor', function () {
      var linkTargets = ['guides/Sections.md', 'guides/Sections.MD', 'guides/Sections.md#alpha', 'Sections.md'];
      for (var targetIndex = 0; targetIndex < linkTargets.length; targetIndex++) {
        var doc = readDoc(VAULT_PATH, linkTargets[targetIndex]);
        assert.ok(doc, linkTargets[targetIndex]);
        assert.equal(doc.path, 'guides/Sections', linkTargets[targetIndex]);
      }
    });

    it('clamps maxLength defensively', function () {
      var doc = readDoc(VAULT_PATH, 'guides/Sections', 0);
      assert.ok(doc);
      assert.ok(doc.content.length > 0);
      var huge = readDoc(VAULT_PATH, 'guides/Long Flat', 999999);
      assert.ok(huge.content.length <= 25000);
    });
  });

  describe('searchDocs', function () {
    it('returns results for a common term', function () {
      var results = searchDocs(VAULT_PATH, 'function');
      assert.ok(Array.isArray(results));
    });

    it('returns empty for nonsense query', function () {
      var results = searchDocs(VAULT_PATH, 'xyzzy_impossible_term_42');
      assert.deepEqual(results, []);
    });

    it('respects maxResults', function () {
      var results = searchDocs(VAULT_PATH, 'function', { maxResults: 2 });
      assert.ok(results.length <= 2);
    });

    it('blocks path traversal in section', function () {
      var result = handleSearch(VAULT_PATH, { query: 'test', section: '../../src' });
      assert.ok(result.error);
    });

    it('does not return matches inside the frontmatter block', function () {
      var results = searchDocs(VAULT_PATH, 'DocFile', { detailed: true });
      var docFile = findByFile(results, 'api/DocFile');
      assert.ok(docFile, 'DocFile sollte gefunden werden (Titel im Heading)');
      for (var matchIndex = 0; matchIndex < docFile.matches.length; matchIndex++) {
        var text = docFile.matches[matchIndex].text;
        assert.notEqual(text.trim(), '---');
        assert.ok(!/^title\s*:/.test(text.trim()), `frontmatter title leaked: ${text}`);
        assert.ok(!/^source\s*:/.test(text.trim()), `frontmatter source leaked: ${text}`);
      }
    });

    it('attaches the nearest preceding heading to each match', function () {
      var results = searchDocs(VAULT_PATH, 'upload', { detailed: true });
      assert.ok(results.length > 0);
      for (var resultIndex = 0; resultIndex < results.length; resultIndex++) {
        var matches = results[resultIndex].matches;
        for (var matchIndex = 0; matchIndex < matches.length; matchIndex++) {
          assert.ok('heading' in matches[matchIndex], 'match braucht ein heading-Feld');
          assert.equal(typeof matches[matchIndex].heading, 'string');
        }
      }

      var docFile = findByFile(results, 'api/DocFile');
      assert.ok(docFile);
      var uploadHeadings = [];
      for (var docMatchIndex = 0; docMatchIndex < docFile.matches.length; docMatchIndex++) {
        if (/upload/i.test(docFile.matches[docMatchIndex].text)) {
          uploadHeadings.push(docFile.matches[docMatchIndex].heading);
        }
      }
      assert.equal(uploadHeadings[0], 'Methoden');
    });

    it('ranks title/path matches first with titleMatch flag', function () {
      var results = searchDocs(VAULT_PATH, 'Interface', { detailed: true });
      assert.ok(results.length > 0);
      assert.equal(results[0].file, 'api/Interface');
      assert.equal(results[0].titleMatch, true);
    });

    it('sets titleMatch flag on every detailed result', function () {
      var results = searchDocs(VAULT_PATH, 'function', { detailed: true });
      for (var resultIndex = 0; resultIndex < results.length; resultIndex++) {
        assert.ok('titleMatch' in results[resultIndex]);
        assert.equal(typeof results[resultIndex].titleMatch, 'boolean');
      }
    });

    it('exposes a numeric score on each result', function () {
      var results = searchDocs(VAULT_PATH, 'function');
      assert.ok(results.length > 0);
      for (var resultIndex = 0; resultIndex < results.length; resultIndex++) {
        assert.equal(typeof results[resultIndex].score, 'number');
      }
    });

    it('strips trailing carriage returns from match text', function () {
      var results = searchDocs(VAULT_PATH, 'carriage', { detailed: true });
      assert.ok(results.length > 0);
      for (var resultIndex = 0; resultIndex < results.length; resultIndex++) {
        var matches = results[resultIndex].matches;
        for (var matchIndex = 0; matchIndex < matches.length; matchIndex++) {
          assert.ok(!matches[matchIndex].text.endsWith('\r'), `CR leaked: ${JSON.stringify(matches[matchIndex].text)}`);
        }
      }
    });

    it('does not search inside the crawl directory', function () {
      var results = searchDocs(VAULT_PATH, 'internals');
      for (var resultIndex = 0; resultIndex < results.length; resultIndex++) {
        assert.ok(!results[resultIndex].file.startsWith('crawl/'));
      }
    });

    it('keeps the legacy result schema intact in detailed mode', function () {
      var results = searchDocs(VAULT_PATH, 'function', { detailed: true });
      assert.ok(results.length > 0);
      for (var resultIndex = 0; resultIndex < results.length; resultIndex++) {
        var result = results[resultIndex];
        assert.ok('file' in result);
        assert.ok('title' in result);
        assert.ok(Array.isArray(result.matches));
        for (var matchIndex = 0; matchIndex < result.matches.length; matchIndex++) {
          assert.ok('line' in result.matches[matchIndex]);
          assert.ok('text' in result.matches[matchIndex]);
          assert.equal(typeof result.matches[matchIndex].line, 'number');
        }
      }
    });

    it('returns the compact shape by default', function () {
      var results = searchDocs(VAULT_PATH, 'function');
      assert.ok(results.length > 0);
      for (var resultIndex = 0; resultIndex < results.length; resultIndex++) {
        assert.ok('file' in results[resultIndex]);
        assert.ok('title' in results[resultIndex]);
        assert.ok(Array.isArray(results[resultIndex].headings), 'headings fehlt');
        assert.equal(typeof results[resultIndex].snippet, 'string');
        assert.ok(!('matches' in results[resultIndex]), 'concise darf keine matches enthalten');
      }
    });

    it('defaults to five results', function () {
      var results = searchDocs(VAULT_PATH, 'function');
      assert.ok(results.length <= DEFAULT_MAX_RESULTS);
    });

    it('never uses bare code fences or blank lines as snippet', function () {
      var results = searchDocs(VAULT_PATH, 'function');
      for (var resultIndex = 0; resultIndex < results.length; resultIndex++) {
        var lines = results[resultIndex].snippet.split('\n');
        for (var lineIndex = 0; lineIndex < lines.length; lineIndex++) {
          assert.notEqual(lines[lineIndex].trim(), '');
          assert.ok(!/^`{3,}$/.test(lines[lineIndex].trim()), `code fence als snippet: ${results[resultIndex].file}`);
        }
      }
    });

    it('surfaces the canonical title page even with many example hits', function () {
      var results = searchDocs(VAULT_PATH, 'context', { maxResults: 3, detailed: true });
      var contextPage = findByFile(results, 'Scripting/PortalscriptAPI/classes/context');
      assert.ok(contextPage, 'die kanonische context-Klasse muss in den top results sein');
      assert.equal(contextPage.titleMatch, true);
    });

    it('caps matches per file and drops blank lines', function () {
      var results = searchDocs(VAULT_PATH, 'token', { detailed: true });
      var many = findByFile(results, 'api/Many');
      assert.ok(many);
      assert.ok(many.matches.length <= 10, `per-file cap verletzt: ${many.matches.length}`);
      for (var matchIndex = 0; matchIndex < many.matches.length; matchIndex++) {
        assert.notEqual(many.matches[matchIndex].text.trim(), '', 'leere zeile durchgerutscht');
      }
    });

    it('honors context_lines for multi-token queries', function () {
      var results = searchDocs(VAULT_PATH, 'Methoden upload', { contextLines: 2, detailed: true });
      var docFile = findByFile(results, 'api/DocFile');
      assert.ok(docFile);
      assert.ok(docFile.matches.length >= 2, 'multi-token ohne kontext zurückgegeben');
    });

    it('folds umlauts so ascii query finds umlaut doc', function () {
      var results = searchDocs(VAULT_PATH, 'uebersicht');
      assert.ok(findByFile(results, 'api/Uebersicht'), 'ue sollte ü matchen');
    });

    it('folds umlauts in the other direction too', function () {
      var results = searchDocs(VAULT_PATH, 'Übersicht');
      assert.ok(findByFile(results, 'api/Uebersicht'));
    });

    it('still returns a snippet when only the title matches', function () {
      var results = searchDocs(VAULT_PATH, 'SonderBegriffXyz');
      var frontOnly = findByFile(results, 'api/FrontOnly');
      assert.ok(frontOnly, 'titel-treffer darf nicht gedroppt werden');
      assert.notEqual(frontOnly.snippet.trim(), '', 'kein leerer snippet');
    });

    it('tokenizes dotted api names', function () {
      var results = searchDocs(VAULT_PATH, 'context.getDocument');
      var contextPage = findByFile(results, 'Scripting/PortalscriptAPI/classes/context');
      assert.ok(contextPage, 'context.getDocument muss die context-klasse finden');
    });

    it('clamps maxResults defensively', function () {
      var results = searchDocs(VAULT_PATH, 'context', { maxResults: 9999 });
      assert.ok(results.length <= 100);
    });

    it('honors max_tokens as a hard budget', function () {
      var budget = 60;
      var results = searchDocs(VAULT_PATH, 'function', { maxResults: 5, maxTokens: budget });
      assert.ok(results.length >= 1, 'budget darf nicht alles wegschneiden');
      assert.ok(
        JSON.stringify(results).length <= budget * 4,
        `budget verletzt: ${JSON.stringify(results).length} > ${budget * 4}`
      );
    });

    it('returns no result when a long path and heading cannot fit the exact budget', function () {
      var budget = 50;
      var full = searchDocs(VAULT_PATH, 'BudgetMarker');
      var results = searchDocs(VAULT_PATH, 'BudgetMarker', { maxTokens: budget });
      assert.equal(full.length, 1);
      assert.match(full[0].file, /very-long-path-name/);
      assert.match(full[0].headings[0], /außergewöhnlich lange Überschrift/i);
      assert.deepEqual(results, []);
      assert.ok(JSON.stringify(results).length <= budget * 4);
    });
  });

  describe('searchDocs BM25 ranking', function () {
    it('finds the canonical page for a rare single token', function () {
      var results = searchDocs(VAULT_PATH, 'hasInvoicePlugin');
      assert.equal(results[0].file, 'Properties/DlcFile');
    });

    it('lets the rare token win over frequent tokens (hasInvoicePlugin case)', function () {
      var results = searchDocs(VAULT_PATH, 'Mappentyp Eigenschaft hasInvoicePlugin');
      assert.equal(results[0].file, 'Properties/DlcFile', `falsches Top-Ergebnis: ${collectFiles(results)}`);
    });

    it('reports the matched heading so a follow-up read can target it', function () {
      var results = searchDocs(VAULT_PATH, 'Mappentyp Eigenschaft hasInvoicePlugin');
      assert.equal(results[0].headings[0], 'hasInvoicePlugin');
      var doc = readDoc(VAULT_PATH, results[0].file, 8000, { heading: results[0].headings[0] });
      assert.equal(doc.mode, 'heading');
      assert.match(doc.content, /Invoice Plugin/);
    });

    it('keeps the section scope', function () {
      var results = searchDocs(VAULT_PATH, 'Eigenschaft', { section: 'Properties' });
      assert.ok(results.length > 0);
      for (var resultIndex = 0; resultIndex < results.length; resultIndex++) {
        assert.ok(results[resultIndex].file.startsWith('Properties/'), `außerhalb der section: ${results[resultIndex].file}`);
      }
    });

    it('does not include a sibling page with the same name as the section', function () {
      var results = searchDocs(VAULT_PATH, 'SectionBoundaryNeedle', { section: 'scope' });
      assert.deepEqual(collectFiles(results), ['scope/Page']);
    });

    it('falls back to fuzzy matching only when the exact search finds nothing', function () {
      var typo = searchDocs(VAULT_PATH, 'hasInvoicePlugn');
      assert.ok(typo.length > 0, 'tippfehler sollte gerettet werden');
      assert.equal(typo[0].file, 'Properties/DlcFile');
    });

    it('fuzzy-matches an unknown term even when another term has exact hits', function () {
      var results = searchDocs(VAULT_PATH, 'CommonSearchToken RareCorrectedNeedl');
      assert.equal(results[0].file, 'fuzzy/Target');
    });

    it('does not score a fuzzy query above the equivalent exact query', function () {
      var fuzzyResults = searchDocs(VAULT_PATH, 'CommonSearchToken RareCorrectedNeedl');
      var exactResults = searchDocs(VAULT_PATH, 'CommonSearchToken RareCorrectedNeedle');
      assert.ok(fuzzyResults[0].score <= exactResults[0].score);
    });

    it('scores results in descending order', function () {
      var results = searchDocs(VAULT_PATH, 'Mappentyp Eigenschaft');
      for (var resultIndex = 1; resultIndex < results.length; resultIndex++) {
        assert.ok(results[resultIndex - 1].score >= results[resultIndex].score);
      }
    });

    it('sorts equal-score results by file path', function (testContext) {
      var index = getCachedSearchIndex(VAULT_PATH);
      var originalSearch = index.mini.search.bind(index.mini);
      testContext.mock.method(index.mini, 'search', function (query, options) {
        return originalSearch(query, options).reverse();
      });

      var results = searchDocs(VAULT_PATH, 'StableOrderNeedle', { section: 'stable' });
      assert.deepEqual(collectFiles(results), ['stable/alpha', 'stable/zeta']);
    });
  });

  describe('readDoc truncation and table of contents', function () {
    it('returns the full body when it fits the budget', function () {
      var doc = readDoc(VAULT_PATH, 'guides/Sections');
      assert.equal(doc.mode, 'full');
      assert.equal(doc.truncated, false);
      assert.match(doc.content, /Beta body line/);
    });

    it('returns only the requested section with heading', function () {
      var doc = readDoc(VAULT_PATH, 'guides/Sections', 8000, { heading: 'Beta' });
      assert.equal(doc.mode, 'heading');
      assert.match(doc.content, /Beta body line/);
      assert.ok(!/Alpha body line/.test(doc.content));
    });

    it('reads an H1 through the shared section analysis', function () {
      var doc = readDoc(VAULT_PATH, 'guides/H1 Boundaries', 8000, { heading: 'First Page' });
      assert.equal(doc.mode, 'heading');
      assert.match(doc.content, /First H1 body/);
      assert.match(doc.content, /Child body/);
      assert.doesNotMatch(doc.content, /Second H1 body/);
    });

    it('ends an H2 section at the next H1', function () {
      var doc = readDoc(VAULT_PATH, 'guides/H1 Boundaries', 8000, { heading: 'Child Section' });
      assert.equal(doc.mode, 'heading');
      assert.match(doc.content, /Child body/);
      assert.doesNotMatch(doc.content, /Second Page/);
      assert.doesNotMatch(doc.content, /Second H1 body/);
    });

    it('does not open headings inside backtick or tilde fences', function () {
      var backtick = readDoc(VAULT_PATH, 'guides/Fenced Headings', 8000, { heading: 'Backtick Fake' });
      assert.equal(backtick.mode, 'heading-not-found');
      assert.doesNotMatch(backtick.content, /Backtick hidden body/);

      var tilde = readDoc(VAULT_PATH, 'guides/Fenced Headings', 8000, { heading: 'Tilde Fake' });
      assert.equal(tilde.mode, 'heading-not-found');
      assert.doesNotMatch(tilde.content, /Tilde hidden body/);
    });

    it('does not offer fenced headings in the table of contents', function () {
      var doc = readDoc(VAULT_PATH, 'guides/Fenced Headings', 1000);
      assert.equal(doc.mode, 'toc');
      assert.doesNotMatch(doc.content, /Backtick Fake/);
      assert.doesNotMatch(doc.content, /Tilde Fake/);
      assert.match(doc.content, /Real Five/);
    });

    it('folds umlauts when matching a heading', function () {
      var doc = readDoc(VAULT_PATH, 'api/Uebersicht', 8000, { heading: 'Uebersicht' });
      assert.ok(doc);
    });

    it('offers the table of contents instead of the raw page for an unknown heading', function () {
      var doc = readDoc(VAULT_PATH, 'guides/Many Sections', 8000, { heading: 'GibtEsNicht' });
      assert.equal(doc.mode, 'heading-not-found');
      assert.ok(!/Inhalt eins/.test(doc.content), 'darf nicht den Seiteninhalt dumpen');
      assert.match(doc.content, /Ein \| Zwei \| Drei/);
      assert.match(doc.content, /heading=/);
    });

    it('returns intro plus toc for a long page with many sections', function () {
      var doc = readDoc(VAULT_PATH, 'guides/Many Sections', 200);
      assert.equal(doc.mode, 'toc');
      assert.equal(doc.truncated, true);
      assert.match(doc.content, /Abschnitte \(6\)/);
      assert.match(doc.content, /Ein \| Zwei \| Drei \| Vier \| Fünf \| Sechs/);
      assert.match(doc.content, /heading=/);
      assert.ok(!/Inhalt sechs/.test(doc.content), 'TOC-Modus darf keine Abschnittsinhalte enthalten');
    });

    it('lists the remaining headings when a flat page is cut off', function () {
      var doc = readDoc(VAULT_PATH, 'guides/Long Flat', 300);
      assert.equal(doc.mode, 'truncated');
      assert.equal(doc.truncated, true);
      assert.match(doc.content, /Hinten/);
      assert.match(doc.content, /heading=/);
    });

    it('honors max_tokens as a read budget', function () {
      var doc = readDoc(VAULT_PATH, 'guides/Long Flat', 8000, { maxTokens: 100 });
      assert.ok(doc.content.length <= 100 * 4 + 600, `budget verletzt: ${doc.content.length}`);
    });

    it('caps the table of contents by the budget too', function () {
      var wide = readDoc(VAULT_PATH, 'guides/Many Sections', 800);
      var tight = readDoc(VAULT_PATH, 'guides/Many Sections', 200);
      assert.ok(tight.content.length < wide.content.length, 'kleineres budget muss kürzer sein');
      assert.match(tight.content, /Abschnitte \(6\)/);
    });

    it('keeps long navigation content within the exact read budget', function () {
      var budget = 50;
      var doc = readDoc(VAULT_PATH, 'guides/Very Long Navigation', 8000, { maxTokens: budget });
      assert.ok(doc.content.length <= budget * 4, `budget verletzt: ${doc.content.length} > ${budget * 4}`);
    });
  });

  describe('handleSearch / handleList bad-section signal', function () {
    it('returns an error for an unknown section in search', function () {
      var result = handleSearch(VAULT_PATH, { query: 'function', section: 'nope-not-a-section' });
      assert.ok(result && result.error, 'unbekannte section sollte ein error-objekt liefern');
    });

    it('returns an array for a known section in search', function () {
      var result = handleSearch(VAULT_PATH, { query: 'function', section: 'api' });
      assert.ok(Array.isArray(result));
    });

    it('lists the valid sections for a misspelled section in search', function () {
      var sections = getCachedSections(VAULT_PATH);
      var validSections = '';
      for (var sectionIndex = 0; sectionIndex < sections.length; sectionIndex++) {
        if (validSections) {
          validSections += ', ';
        }
        validSections += sections[sectionIndex];
      }

      var misspelledSections = ['API', '/api', 'Scripting/teras api'];
      for (var misspelledIndex = 0; misspelledIndex < misspelledSections.length; misspelledIndex++) {
        var section = misspelledSections[misspelledIndex];
        var result = handleSearch(VAULT_PATH, { query: 'function', section });
        assert.deepEqual(result, {
          error: `Section "${section}" not found. Valid sections: ${validSections}. Use the overview tool for subfolders.`,
        });
      }
    });

    it('trims the section in search like list does', function () {
      assert.deepEqual(handleSearch(VAULT_PATH, { query: 'function', section: ' api ' }), handleSearch(VAULT_PATH, { query: 'function', section: 'api' }));
    });

    it('ignores a trailing slash on the section in search', function () {
      var plain = handleSearch(VAULT_PATH, { query: 'appendHtml', section: 'Scripting/TERAS API' });
      var withSlash = handleSearch(VAULT_PATH, { query: 'appendHtml', section: 'Scripting/TERAS API/' });
      assert.deepEqual(withSlash, plain);
      assert.deepEqual(handleSearch(VAULT_PATH, { query: 'function', section: 'api//' }), handleSearch(VAULT_PATH, { query: 'function', section: 'api' }));
    });

    it('accepts a nested technical section in search', function () {
      var result = handleSearch(VAULT_PATH, { query: 'appendHtml', section: 'Scripting/TERAS API' });
      assert.ok(Array.isArray(result));
      assert.equal(result[0].file, 'Scripting/TERAS API/Gadget API/HTML');
    });

    it('rejects a non-canonical nested section path', function () {
      var result = handleSearch(VAULT_PATH, { query: 'appendHtml', section: 'Scripting/../Scripting/TERAS API' });
      assert.ok(result && result.error, 'non-canonical section must return an error');
    });

    it('returns an index error for a file used as the vault path', function (testContext) {
      var errorLog = testContext.mock.method(console, 'error', function () {});

      var result = handleSearch(join(VAULT_PATH, 'api', 'DocFile.md'), { query: 'function' });
      assert.equal(result.error, 'Search index unavailable.');
      assert.match(errorLog.mock.calls[0].arguments[0], /Vault path is not a directory/);
    });

    it('returns an index error before validating a section on an invalid vault path', function (testContext) {
      testContext.mock.method(console, 'error', function () {});

      var result = handleSearch(join(VAULT_PATH, 'api', 'DocFile.md'), { query: 'function', section: 'api' });
      assert.equal(result.error, 'Search index unavailable.');
    });

    it('returns an error for an unknown section in list', function () {
      var result = handleList(VAULT_PATH, { section: 'nope-not-a-section' });
      assert.ok(result && result.error);
    });

    it('returns an array for a known section in list', function () {
      var result = handleList(VAULT_PATH, { section: 'api' });
      assert.ok(Array.isArray(result));
    });
  });

  describe('handleRead self-healing', function () {
    it('heals a wrong path to the right document', function () {
      var result = handleRead(VAULT_PATH, { path: 'totally/wrong/DocFile' });
      assert.ok(!result.error, `sollte heilen, nicht erroren: ${JSON.stringify(result)}`);
      assert.equal(result.title, 'DocFile');
    });

    it('returns a not-found error for a truly missing doc', function () {
      var result = handleRead(VAULT_PATH, { path: 'no-such-thing-zzz-qqq' });
      assert.ok(result.error);
    });

    it('rejects an empty path instead of offering arbitrary candidates', function () {
      assert.deepEqual(handleRead(VAULT_PATH, { path: '' }), { error: 'path parameter required' });
      assert.deepEqual(handleRead(VAULT_PATH, { path: '  ' }), { error: 'path parameter required' });
    });

    it('does not heal a path without a page name', function () {
      assert.equal(readDoc(VAULT_PATH, '/'), null);
    });

    it('answers not found instead of a server error when the title index cannot be built', function (testContext) {
      var brokenVault = createTempVaultsRoot({ docs: { files: { 'api/Page.md': '# Page', 'api/Gone.md': '# Gone' } } });
      testContext.after(brokenVault.cleanup);
      var vaultPath = join(brokenVault.root, 'docs');
      var gonePath = join(vaultPath, 'api', 'Gone.md');
      var warnings = testContext.mock.method(console, 'warn', function () {});

      var originalReadFileSync = fs.readFileSync;
      fs.readFileSync = function (filePath, options) {
        if (resolve(String(filePath)) === resolve(gonePath)) {
          throw new Error(`ENOENT: no such file or directory, open '${filePath}'`);
        }

        return originalReadFileSync(filePath, options);
      };
      syncBuiltinESMExports();
      try {
        var result = handleRead(vaultPath, { path: 'wrong/Page' });
      } finally {
        fs.readFileSync = originalReadFileSync;
        syncBuiltinESMExports();
      }

      assert.deepEqual(result, { error: 'Document not found: wrong/Page' });
      assert.match(warnings.mock.calls[0].arguments[0], /title index unavailable/);
    });

    it('does not open pages inside skipped folders but keeps underscore page names', function (testContext) {
      var skipVault = createTempVaultsRoot({
        docs: { files: { 'api/_helper.md': '# Helper', 'api/_drafts/Draft.md': '# Draft', 'crawl/Raw.md': '# Raw' } },
      });
      testContext.after(skipVault.cleanup);
      var vaultPath = join(skipVault.root, 'docs');

      assert.equal(readDoc(vaultPath, 'api/_helper').title, '');
      assert.match(readDoc(vaultPath, 'api/_helper').content, /# Helper/);
      assert.equal(readDoc(vaultPath, 'api/_drafts/Draft'), null);
      assert.equal(readDoc(vaultPath, 'crawl/Raw'), null);
    });
  });

  describe('locator', function () {
    it('opens exactly the section of a duplicate heading that search found', function (testContext) {
      var duplicateVault = createTempVaultsRoot({
        docs: { files: { 'api/Duplicate.md': '# Duplicate\n\n## First\n\n### Details\n\nFirst section body.\n\n## Second\n\n### Details\n\nNestedLocatorNeedle belongs to the second section.' } },
      });
      testContext.after(duplicateVault.cleanup);
      var vaultPath = join(duplicateVault.root, 'docs');

      var results = searchDocs(vaultPath, 'NestedLocatorNeedle');
      var doc = readDoc(vaultPath, results[0].file, 8000, { locator: results[0].locator });

      assert.equal(results[0].file, 'api/Duplicate');
      assert.equal(results[0].headings[0], 'Details');
      assert.match(doc.content, /NestedLocatorNeedle/);
      assert.doesNotMatch(doc.content, /First section body/);
    });
  });

  describe('getCachedManifest', function () {
    it('returns null for a vault without manifest', function () {
      assert.equal(getCachedManifest(VAULT_PATH), null);
    });
  });
});

function findByFile(results, file) {
  for (var resultIndex = 0; resultIndex < results.length; resultIndex++) {
    if (results[resultIndex].file === file) {
      return results[resultIndex];
    }
  }
}

function collectFiles(results) {
  var files = [];
  for (var resultIndex = 0; resultIndex < results.length; resultIndex++) {
    files.push(results[resultIndex].file);
  }
  return files;
}
