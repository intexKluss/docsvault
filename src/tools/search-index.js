import { readdirSync, readFileSync } from 'node:fs';
import { join, relative, basename, sep } from 'node:path';
import MiniSearch from 'minisearch';
import { isSkippedDir } from '../vault-registry.js';

var FIELD_BOOSTS = { title: 2, heading: 3, path: 1, body: 1 };
var INDEX_FIELDS = ['title', 'heading', 'path', 'body'];
var TOKEN_SPLIT = /[^\p{L}\p{N}_$]+/u;
var FRONTMATTER_FIELD = /^(\w+)\s*:\s*"?(.+?)"?\s*$/;

export function foldText(text) {
  return String(text)
    .toLowerCase()
    .replace(/ä/g, 'ae')
    .replace(/ö/g, 'oe')
    .replace(/ü/g, 'ue')
    .replace(/ß/g, 'ss');
}

export function tokenize(text) {
  var parts = String(text).split(TOKEN_SPLIT);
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
  var tokens = tokenize(query);
  for (var tokenIndex = 0; tokenIndex < tokens.length; tokenIndex++) {
    terms.add(foldText(tokens[tokenIndex]));
  }
  return Array.from(terms);
}

export function normalizeSlashes(filePath) {
  return filePath.replaceAll(sep, '/');
}

export function toDocPath(vaultPath, fullPath) {
  return normalizeSlashes(relative(vaultPath, fullPath).replace(/\.md$/, ''));
}

export function buildSearchIndex(vaultPath) {
  var started = Date.now();
  var files = [];
  collectMdFilePaths(vaultPath, files);
  files.sort();

  var documents = [];
  var segments = new Map();
  var documentFrequency = new Map();
  for (var fileIndex = 0; fileIndex < files.length; fileIndex++) {
    var fullPath = files[fileIndex];
    try {
      var raw = readFileSync(fullPath, 'utf8');
    } catch (error) {
      throw new Error(`Failed to read Markdown file "${fullPath}": ${error.message}`);
    }

    var relativePath = toDocPath(vaultPath, fullPath);
    var title = readFrontmatter(raw.split(/\r?\n/)).fields.title || basename(fullPath, '.md');
    var pathWords = relativePath.replace(/\//g, ' ');
    var sections = splitIntoSections(raw);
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
        file: relativePath,
        title,
        heading: section.heading,
        level: section.level,
        locator: `L${section.startLine}`,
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

function collectMdFilePaths(directory, results) {
  try {
    var entries = readdirSync(directory, { withFileTypes: true });
  } catch (error) {
    throw new Error(`Failed to read directory "${directory}": ${error.message}`);
  }

  for (var entryIndex = 0; entryIndex < entries.length; entryIndex++) {
    var entry = entries[entryIndex];
    var fullPath = join(directory, entry.name);
    if (entry.isDirectory()) {
      if (!isSkippedDir(entry.name)) {
        collectMdFilePaths(fullPath, results);
      }
      continue;
    }

    if (entry.isFile() && entry.name.endsWith('.md')) {
      results.push(fullPath);
    }
  }
}

function processTerm(term) {
  var folded = foldText(term);
  if (folded.length < 2) {
    return null;
  }

  return folded;
}
