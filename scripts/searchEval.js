import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { createMcpServer } from '../src/mcp/mcpHandler.js';
import { loadPdfTexts } from '../src/vault/pdfText.js';
import { searchDocs } from '../src/vault/vault.js';

var TOP_COUNT = 3;
var QUERIES_PATH = new URL('../eval/searchQueries.json', import.meta.url);

if (!process.argv[2]) {
  console.error('Aufruf: npm run eval -- <Vault Ordner>');
  process.exit(1);
}

var vaultPath = resolve(process.argv[2]);
await loadPdfTexts(vaultPath, process.env.DATA_DIR);
var queries = JSON.parse(readFileSync(QUERIES_PATH, 'utf8'));
var tools = createMcpServer([{ name: 'eval', description: 'eval', toolPrefix: 'eval', path: vaultPath }])._registeredTools;
var topOne = 0;
var topThree = 0;
var failures = 0;
var searchChars = 0;
var sectionChars = 0;
var pageChars = 0;
var readCount = 0;
var report = '';
for (var queryIndex = 0; queryIndex < queries.length; queryIndex++) {
  var query = queries[queryIndex];
  var hits = searchDocs(vaultPath, query.query);
  var rank = 0;
  for (var hitIndex = 0; hitIndex < hits.length; hitIndex++) {
    if (query.expected.includes(hits[hitIndex].file.replace(/\.pdf$/i, ''))) {
      rank = hitIndex + 1;
      break;
    }
  }

  var searchResult = await tools.eval_search.handler({ query: query.query });
  searchChars += searchResult.content[0].text.length;
  if (hits.length > 0) {
    var sectionResult = await tools.eval_read.handler({ path: hits[0].file, locator: hits[0].locator });
    var pageResult = await tools.eval_read.handler({ path: hits[0].file });
    sectionChars += sectionResult.content[0].text.length;
    pageChars += pageResult.content[0].text.length;
    readCount++;
  }

  if (rank === 1) {
    topOne++;
  }
  if (rank >= 1 && rank <= TOP_COUNT) {
    topThree++;
    report += `   ${rank}  ${query.query}\n`;
    continue;
  }

  var marker = ' ! ';
  if (query.knownWeak) {
    marker = ' ~ ';
  } else {
    failures++;
  }
  var topFile = 'nichts';
  if (hits.length > 0) {
    topFile = hits[0].file;
  }
  report += `${marker}${rank}  ${query.query}  (oben: ${topFile})\n`;
}

console.log(`Suchprüfung mit ${queries.length} Fragen gegen ${vaultPath}`);
console.log(`Platz 1: ${topOne}, Top ${TOP_COUNT}: ${topThree}, verfehlt: ${queries.length - topThree} (davon bekannt schwach: ${queries.length - topThree - failures})`);
console.log(`Zeichen im Schnitt: search ${Math.round(searchChars / queries.length)}, read Abschnitt ${Math.round(sectionChars / Math.max(readCount, 1))}, read Seite ${Math.round(pageChars / Math.max(readCount, 1))}`);
console.log(`\nRang pro Frage (0 = nicht in den ersten Treffern, ! verfehlt, ~ bekannt schwach)\n${report}`);
if (failures > 0) {
  process.exitCode = 1;
}
