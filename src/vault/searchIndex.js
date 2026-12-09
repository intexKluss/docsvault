import { readFileSync } from 'node:fs';
import { relative, basename, sep } from 'node:path';
import MiniSearch from 'minisearch';
import { walkMarkdownTree } from './vaultRegistry.js';
import { getPdfPages } from './pdfText.js';

var FIELD_BOOSTS = { title: 2, heading: 3, path: 1, body: 1 };
var INDEX_FIELDS = ['title', 'heading', 'path', 'body'];
var TOKEN = /\d+(?:\.\d+)+|[\p{L}\p{N}_$]+/gu;
var STOP_WORDS = new Set([
  'aber', 'als', 'am', 'an', 'auch', 'auf', 'aus', 'bei', 'bin', 'bis', 'bist', 'da', 'damit', 'dann', 'das', 'dass',
  'dem', 'den', 'der', 'des', 'die', 'dies', 'diese', 'dieser', 'dieses', 'doch', 'du', 'durch', 'ein', 'eine', 'einem',
  'einen', 'einer', 'eines', 'er', 'es', 'für', 'gibt', 'hat', 'haben', 'ich', 'ihr', 'im', 'in', 'ins', 'ist', 'ja',
  'kann', 'man', 'mit', 'muss', 'nach', 'noch', 'nur', 'ob', 'oder', 'sein', 'sich', 'sie', 'sind', 'so', 'soll', 'über',
  'um', 'und', 'uns', 'vom', 'von', 'vor', 'wann', 'warum', 'was', 'welche', 'welcher', 'welches', 'wenn', 'wer',
  'werden', 'wie', 'wieso', 'wir', 'wird', 'wo', 'zu', 'zum', 'zur',
  'and', 'are', 'as', 'at', 'be', 'by', 'can', 'do', 'does', 'for', 'from', 'how', 'if', 'is', 'it', 'of', 'on', 'or',
  'the', 'this', 'to', 'what', 'when', 'where', 'which', 'who', 'why', 'with',
]);
var FRONTMATTER_FIELD = /^(\w+)\s*:\s*"?(.+?)"?\s*$/;
var MIN_PDF_PAGE_CHARS = 50;
var PRINT_COPY_SHARE = 0.5;
var PHRASE_WORDS = 6;

export function foldText(text) {
  return String(text)
    .toLowerCase()
    .replace(/ä/g, 'ae')
    .replace(/ö/g, 'oe')
    .replace(/ü/g, 'ue')
    .replace(/ß/g, 'ss');
}

export function tokenize(text) {
  var parts = String(text).match(TOKEN) || [];
  var tokens = [];
  for (var partIndex = 0; partIndex < parts.length; partIndex++) {
    if (parts[partIndex].length >= 2) {
      tokens.push(parts[partIndex]);
    }
  }
  return tokens;
}

export function queryTerms(query) {
  var terms = new Set();
  var meaningfulTerms = new Set();
  var tokens = tokenize(query);
  for (var tokenIndex = 0; tokenIndex < tokens.length; tokenIndex++) {
    var term = foldText(tokens[tokenIndex]);
    terms.add(term);
    if (!STOP_WORDS.has(tokens[tokenIndex].toLowerCase())) {
      meaningfulTerms.add(term);
    }
  }
  if (meaningfulTerms.size === 0) {
    return Array.from(terms);
  }
  return Array.from(meaningfulTerms);
}

export function normalizeSlashes(filePath) {
  return filePath.replaceAll(sep, '/');
}

export function toDocPath(vaultPath, fullPath) {
  var docPath = normalizeSlashes(relative(vaultPath, fullPath));
  if (/\.pdf\.md$/i.test(docPath)) {
    return docPath;
  }

  return docPath.replace(/\.md$/, '');
}

export function buildSearchIndex(vaultPath) {
  var started = Date.now();
  var tree = walkMarkdownTree(vaultPath);
  var files = tree.files;
  files.sort();

  var sources = [];
  var markdownPhrases = new Set();
  for (var fileIndex = 0; fileIndex < files.length; fileIndex++) {
    var fullPath = files[fileIndex];
    try {
      var raw = readFileSync(fullPath, 'utf8');
    } catch (error) {
      throw new Error(`Failed to read Markdown file "${fullPath}": ${error.message}`);
    }

    var markdownSections = splitIntoSections(raw);
    for (var markdownIndex = 0; markdownIndex < markdownSections.length; markdownIndex++) {
      var markdownSection = markdownSections[markdownIndex];
      markdownSection.locator = `L${markdownSection.startLine}`;
      var sectionWords = tokenize(foldText(`${markdownSection.heading}\n${markdownSection.body}`.replace(/\]\([^)]*\)/g, ']')));
      for (var sectionWordIndex = PHRASE_WORDS - 1; sectionWordIndex < sectionWords.length; sectionWordIndex++) {
        var sectionPhrase = sectionWords[sectionWordIndex];
        for (var sectionBack = 1; sectionBack < PHRASE_WORDS; sectionBack++) {
          sectionPhrase = `${sectionWords[sectionWordIndex - sectionBack]} ${sectionPhrase}`;
        }
        markdownPhrases.add(sectionPhrase);
      }
    }
    sources.push({
      file: toDocPath(vaultPath, fullPath),
      title: readFrontmatter(raw.split(/\r?\n/)).fields.title || basename(fullPath, '.md'),
      sections: markdownSections,
    });
  }

  for (var pdfIndex = 0; pdfIndex < tree.pdfs.length; pdfIndex++) {
    var pdfPath = tree.pdfs[pdfIndex];
    var pdfFile = toDocPath(vaultPath, pdfPath);
    var pages = getPdfPages(vaultPath, pdfFile);
    if (!pages) {
      continue;
    }

    var pdfText = '';
    for (var textIndex = 0; textIndex < pages.length; textIndex++) {
      pdfText += pages[textIndex] + '\n';
    }
    var pdfWords = tokenize(foldText(pdfText));
    var copiedPhrases = 0;
    for (var pdfWordIndex = PHRASE_WORDS - 1; pdfWordIndex < pdfWords.length; pdfWordIndex++) {
      var pdfPhrase = pdfWords[pdfWordIndex];
      for (var pdfBack = 1; pdfBack < PHRASE_WORDS; pdfBack++) {
        pdfPhrase = `${pdfWords[pdfWordIndex - pdfBack]} ${pdfPhrase}`;
      }
      if (markdownPhrases.has(pdfPhrase)) {
        copiedPhrases++;
      }
    }
    if (pdfWords.length >= PHRASE_WORDS && copiedPhrases >= (pdfWords.length - PHRASE_WORDS + 1) * PRINT_COPY_SHARE) {
      continue;
    }

    var pdfSections = [];
    var lineOffset = 0;
    for (var pageIndex = 0; pageIndex < pages.length; pageIndex++) {
      var lineCount = pages[pageIndex].split('\n').length;
      if (pages[pageIndex].length >= MIN_PDF_PAGE_CHARS) {
        pdfSections.push({ heading: '', level: 0, body: pages[pageIndex], locator: `S${pageIndex + 1}`, startLine: lineOffset + 1, endLine: lineOffset + lineCount });
      }
      lineOffset += lineCount;
    }
    sources.push({ file: pdfFile, title: basename(pdfPath).replace(/\.pdf$/i, ''), sections: pdfSections });
  }

  var documents = [];
  var segments = new Map();
  var documentFrequency = new Map();
  for (var sourceIndex = 0; sourceIndex < sources.length; sourceIndex++) {
    var source = sources[sourceIndex];
    var title = source.title;
    var pathWords = source.file.replace(/\//g, ' ');
    var sections = source.sections;
    for (var sectionIndex = 0; sectionIndex < sections.length; sectionIndex++) {
      var section = sections[sectionIndex];
      var indexedHeading = section.heading;
      var indexedBody = section.body;
      if (section.level === 1) {
        indexedHeading = '';
        indexedBody = section.heading;
        if (section.body) {
          indexedBody += '\n' + section.body;
        }
      }

      var id = documents.length;
      var document = {
        id,
        title,
        heading: indexedHeading,
        path: pathWords,
        body: indexedBody,
      };
      documents.push(document);
      segments.set(id, {
        file: source.file,
        title,
        heading: section.heading,
        level: section.level,
        locator: section.locator,
        startLine: section.startLine,
        endLine: section.endLine,
      });

      var documentTokens = new Set();
      for (var fieldIndex = 0; fieldIndex < INDEX_FIELDS.length; fieldIndex++) {
        var fieldTokens = tokenize(document[INDEX_FIELDS[fieldIndex]]);
        for (var tokenIndex = 0; tokenIndex < fieldTokens.length; tokenIndex++) {
          documentTokens.add(foldText(fieldTokens[tokenIndex]));
        }
      }
      for (var token of documentTokens) {
        documentFrequency.set(token, (documentFrequency.get(token) || 0) + 1);
      }
    }
  }

  var miniSearch = new MiniSearch({
    fields: INDEX_FIELDS,
    storeFields: [],
    tokenize,
    processTerm,
    searchOptions: { boost: FIELD_BOOSTS, combineWith: 'OR' },
  });
  miniSearch.addAll(documents);

  var idfSegmentCount = segments.size || 1;
  return {
    mini: miniSearch,
    segments,
    fileCount: files.length,
    segmentCount: segments.size,
    idf: function (term) {
      var frequency = documentFrequency.get(term) || 0;
      return Math.log(1 + (idfSegmentCount - frequency + 0.5) / (frequency + 0.5));
    },
    hasTerm: function (term) {
      return documentFrequency.has(term);
    },
    buildMs: Date.now() - started,
  };
}

export function splitIntoSections(raw) {
  var lines = raw.split(/\r?\n/);
  var start = readFrontmatter(lines).bodyStart;
  var sections = [];
  var heading = '';
  var level = 0;
  var sectionStart = start;
  var body = '';
  var bodyLineCount = 0;
  var fenceCharacter = '';
  var fenceLength = 0;
  for (var lineIndex = start; lineIndex < lines.length; lineIndex++) {
    var line = lines[lineIndex];
    var fenceMatch = line.match(/^ {0,3}(`{3,}|~{3,})(.*)$/);
    var headingMatch = null;
    if (fenceCharacter) {
      if (
        fenceMatch
        && fenceMatch[1][0] === fenceCharacter
        && fenceMatch[1].length >= fenceLength
        && fenceMatch[2].trim() === ''
      ) {
        fenceCharacter = '';
        fenceLength = 0;
      }
    } else if (fenceMatch) {
      fenceCharacter = fenceMatch[1][0];
      fenceLength = fenceMatch[1].length;
    } else {
      headingMatch = line.match(/^(#{1,6})\s+(.+?)\s*$/);
    }
    if (!headingMatch) {
      if (bodyLineCount > 0) {
        body += '\n';
      }
      body += line;
      bodyLineCount++;
      continue;
    }

    body = body.trim();
    if (body || heading) {
      sections.push({ heading, level, body, startLine: sectionStart + 1, endLine: lineIndex });
    }
    heading = headingMatch[2];
    level = headingMatch[1].length;
    sectionStart = lineIndex;
    body = '';
    bodyLineCount = 0;
  }

  body = body.trim();
  if (body || heading) {
    sections.push({ heading, level, body, startLine: sectionStart + 1, endLine: lines.length });
  }
  return sections;
}

export function readFrontmatter(lines) {
  if (lines[0].replace(/^\uFEFF/, '').replace(/\r$/, '') !== '---') {
    return { fields: {}, bodyStart: 0 };
  }

  var fields = {};
  for (var lineIndex = 1; lineIndex < lines.length; lineIndex++) {
    if (lines[lineIndex].replace(/\r$/, '') === '---') {
      return { fields, bodyStart: lineIndex + 1 };
    }

    var fieldMatch = lines[lineIndex].match(FRONTMATTER_FIELD);
    if (fieldMatch) {
      fields[fieldMatch[1]] = fieldMatch[2];
    }
  }
  return { fields: {}, bodyStart: 0 };
}

function processTerm(term) {
  var folded = foldText(term);
  if (folded.length < 2) {
    return null;
  }

  return folded;
}
