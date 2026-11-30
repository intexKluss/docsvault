import { readdirSync, readFileSync, existsSync, statSync } from 'fs';
import { join, relative, basename, sep, resolve } from 'path';
import { getCachedManifest, getCachedSections, getCachedTitleIndex, getCachedSearchIndex } from './vault-cache.js';
import { foldText, tokenize, queryTerms, splitIntoSections, normalizeSlashes } from './search-index.js';

export { foldText, getCachedSections as getSections, getCachedManifest as getManifest };

export var DEFAULT_READ_LENGTH = 8000;
export var MAX_READ_LENGTH = 200000;
var MAX_MATCHES_PER_FILE = 10;
var MAX_HEADINGS_PER_RESULT = 3;
var MAX_SNIPPET_CHARS = 300;
var MAX_SNIPPET_LINE_CHARS = 200;
var MAX_HEAL_CANDIDATES = 8;
var TOC_MIN_HEADINGS = 5;
var MAX_TOC_ENTRIES = 200;
var STALE_SOURCE_FACTOR = 0.5;
var STALE_SOURCE_PATTERNS = [
  /(^|\/)samples?(\/|$)/i,
  /(^|\/)archiv(\/|$)/i,
];

export function listFiles(vaultPath, section, subfolder) {
  var searchDirectory = join(vaultPath, section);
  if (subfolder) {
    searchDirectory = join(vaultPath, section, subfolder);
  }
  if (
    !isInsideVault(vaultPath, searchDirectory)
    || !existsSync(searchDirectory)
    || !statSync(searchDirectory).isDirectory()
  ) {
    return [];
  }

  var files = [];
  collectMdFiles(searchDirectory, vaultPath, files);
  files.sort(function (first, second) {
    return first.name.localeCompare(second.name);
  });
  return files;
}

export function readDoc(vaultPath, docPath, maxLength, options = {}) {
  maxLength = clampInt(maxLength, 200, MAX_READ_LENGTH, DEFAULT_READ_LENGTH);
  if (Number.isFinite(Number(options.maxTokens))) {
    maxLength = Math.min(maxLength, clampInt(options.maxTokens, 50, 50000, maxLength / 4) * 4);
  }

  var resolvedPath = docPath;
  var filePath = join(vaultPath, docPath + '.md');
  if (!isInsideVault(vaultPath, filePath) || !existsSync(filePath)) {
    var healed = healDocPath(vaultPath, docPath);
    if (healed && healed.candidates) {
      return { error: healed.error, candidates: healed.candidates };
    }
    if (!healed || !healed.path) {
      return null;
    }

    resolvedPath = healed.path;
    filePath = join(vaultPath, resolvedPath + '.md');
    if (!existsSync(filePath)) {
      return null;
    }
  }

  var raw = readFileSync(filePath, 'utf-8');
  var parsed = parseFrontmatter(raw);
  var body = parsed.body;
  var meta = {
    title: parsed.frontmatter.title || '',
    source: parsed.frontmatter.source || '',
    path: resolvedPath,
  };

  var bodySections = splitIntoSections(body);
  var subHeadings = [];
  for (var sectionIndex = 0; sectionIndex < bodySections.length; sectionIndex++) {
    var bodySection = bodySections[sectionIndex];
    if (bodySection.level < 2) {
      continue;
    }
    subHeadings.push({ text: bodySection.heading, line: bodySection.startLine - 1 });
  }

  var locator = options.locator;
  var heading = options.heading;
  if (locator || heading) {
    if (locator) {
      var section = extractLocatorSection(raw, locator);
      var missingText = `Abschnitt mit Locator "${locator}" existiert auf dieser Seite nicht.`;
    } else {
      var section = extractHeadingSection(body, heading, bodySections);
      var missingText = `Abschnitt "${heading}" existiert auf dieser Seite nicht.`;
    }

    if (section) {
      var cutSection = cutAtLineBoundary(section, maxLength);
      return {
        ...meta,
        content: cutSection,
        truncated: cutSection.length < section.length,
        mode: 'heading',
      };
    }

    var content = missingText + renderToc(subHeadings, `Seite: ${resolvedPath}`, maxLength - missingText.length);
    if (content.length > maxLength) {
      content = renderToc(subHeadings, `Seite: ${resolvedPath}`, maxLength);
    }
    return { ...meta, content, truncated: true, mode: 'heading-not-found' };
  }

  if (body.length <= maxLength) {
    return { ...meta, content: body, truncated: false, mode: 'full' };
  }

  if (subHeadings.length >= TOC_MIN_HEADINGS) {
    var bodyLines = body.split('\n');
    var introText = '';
    for (var lineIndex = 0; lineIndex < subHeadings[0].line; lineIndex++) {
      if (lineIndex > 0) {
        introText += '\n';
      }
      introText += bodyLines[lineIndex];
    }

    var intro = cutAtLineBoundary(introText.trimEnd(), Math.floor(maxLength / 3));
    if (!intro) {
      intro = `# ${meta.title || resolvedPath}`;
    }
    if (intro.length > maxLength) {
      intro = '';
    }
    var toc = renderToc(
      subHeadings,
      `Seite gekürzt (${body.length} Zeichen, ${subHeadings.length} Abschnitte). Nur Intro oben.`,
      maxLength - intro.length
    );
    return { ...meta, content: intro + toc, truncated: true, mode: 'toc' };
  }

  var cut = cutAtLineBoundary(body, Math.floor(maxLength / 2));
  var cutLine = cut.split('\n').length - 1;
  var remainingHeadings = [];
  for (var headingIndex = 0; headingIndex < subHeadings.length; headingIndex++) {
    if (subHeadings[headingIndex].line > cutLine) {
      remainingHeadings.push(subHeadings[headingIndex]);
    }
  }
  return {
    ...meta,
    content: cut + renderToc(remainingHeadings, `Ab hier gekürzt (${body.length} Zeichen gesamt).`, maxLength - cut.length),
    truncated: true,
    mode: 'truncated',
  };
}

export function searchDocs(vaultPath, query, options = {}) {
  var section = options.section;
  var detailed = options.detailed === true;
  var contextLines = clampInt(options.contextLines, 0, 20, 3);
  var maxResults = clampInt(options.maxResults, 1, 100, 5);
  if (section) {
    var sectionPath = join(vaultPath, section);
    if (!isInsideVault(vaultPath, sectionPath) || !existsSync(sectionPath)) {
      return [];
    }
  }
  if (!existsSync(vaultPath)) {
    return [];
  }

  var terms = queryTerms(query);
  if (terms.length === 0) {
    return [];
  }

  var index = getCachedSearchIndex(vaultPath);
  if (!index.segmentCount) {
    return [];
  }

  var filter;
  if (section) {
    var sectionPrefix = normalizeSlashes(section) + '/';
    filter = function (result) {
      return index.segments.get(result.id).file.startsWith(sectionPrefix);
    };
  }

  var hits = index.mini.search(query, { filter });
  var fuzzyQuery = '';
  for (var termIndex = 0; termIndex < terms.length; termIndex++) {
    if (index.hasTerm(terms[termIndex])) {
      continue;
    }
    if (fuzzyQuery) {
      fuzzyQuery += ' ';
    }
    fuzzyQuery += terms[termIndex];
  }
  if (!fuzzyQuery && hits.length === 0) {
    fuzzyQuery = query;
  }

  if (fuzzyQuery) {
    var hitsById = new Map();
    for (var hitIndex = 0; hitIndex < hits.length; hitIndex++) {
      hitsById.set(hits[hitIndex].id, hits[hitIndex]);
    }

    var fuzzyHits = index.mini.search(fuzzyQuery, { filter, fuzzy: 0.2, prefix: true });
    for (var fuzzyHitIndex = 0; fuzzyHitIndex < fuzzyHits.length; fuzzyHitIndex++) {
      var fuzzyHit = fuzzyHits[fuzzyHitIndex];
      var existingHit = hitsById.get(fuzzyHit.id);
      if (!existingHit) {
        hits.push(fuzzyHit);
        hitsById.set(fuzzyHit.id, fuzzyHit);
        continue;
      }

      existingHit.score += fuzzyHit.score;
      for (var fuzzyTermIndex = 0; fuzzyTermIndex < fuzzyHit.terms.length; fuzzyTermIndex++) {
        if (!existingHit.terms.includes(fuzzyHit.terms[fuzzyTermIndex])) {
          existingHit.terms.push(fuzzyHit.terms[fuzzyTermIndex]);
        }
      }
      for (var queryTermIndex = 0; queryTermIndex < fuzzyHit.queryTerms.length; queryTermIndex++) {
        if (!existingHit.queryTerms.includes(fuzzyHit.queryTerms[queryTermIndex])) {
          existingHit.queryTerms.push(fuzzyHit.queryTerms[queryTermIndex]);
        }
      }
    }
  }
  if (hits.length === 0) {
    return [];
  }

  var queryFold = foldText(query.trim());
  var ranked = aggregateByFile(hits, index, terms, queryFold);
  var snippetSpan = Math.min(contextLines, 1);
  if (detailed) {
    snippetSpan = 1;
  }

  var results = [];
  for (var resultIndex = 0; resultIndex < ranked.length && resultIndex < maxResults; resultIndex++) {
    var group = ranked[resultIndex].group;
    var filePath = join(vaultPath, group.file + '.md');
    try {
      var lines = readFileSync(filePath, 'utf-8').split('\n');
    } catch (error) {
      throw new Error(`Failed to read Markdown file "${filePath}": ${error.message}`);
    }

    var headings = [];
    for (var segmentIndex = 0; segmentIndex < group.segments.length; segmentIndex++) {
      var segment = group.segments[segmentIndex];
      if (segment.level >= 2 && !headings.includes(segment.heading)) {
        headings.push(segment.heading);
      }
      if (headings.length >= MAX_HEADINGS_PER_RESULT) {
        break;
      }
    }

    var topSegment = group.segments[0];
    var result = {
      file: group.file,
      title: group.title,
      headings,
      locator: topSegment.locator,
      snippet: buildSnippet(lines, topSegment, terms, index.idf, snippetSpan),
      score: Math.round(ranked[resultIndex].score * 10) / 10,
    };

    if (detailed) {
      var titleTerms = new Set(queryTerms(group.title));
      var pathTerms = new Set(queryTerms(group.file));
      var exactTitleMatch = foldText(group.title) === queryFold;
      var titleTermMatch = false;
      var pathTermMatch = false;
      for (var termIndex = 0; termIndex < terms.length; termIndex++) {
        if (titleTerms.has(terms[termIndex])) {
          titleTermMatch = true;
        }
        if (pathTerms.has(terms[termIndex])) {
          pathTermMatch = true;
        }
      }
      result.titleMatch = exactTitleMatch || titleTermMatch || pathTermMatch;
      result.matches = buildMatches(lines, group.segments.slice(0, 3), terms, index.idf, contextLines);

      if (result.matches.length === 0) {
        var headingTerms = new Set(queryTerms(topSegment.heading));
        var headingTermMatch = false;
        for (var matchedTermIndex = 0; matchedTermIndex < topSegment.matchedTerms.length; matchedTermIndex++) {
          if (headingTerms.has(foldText(topSegment.matchedTerms[matchedTermIndex]))) {
            headingTermMatch = true;
            break;
          }
        }

        var syntheticText = '';
        if (headingTermMatch) {
          syntheticText = topSegment.heading;
        } else if (exactTitleMatch || titleTermMatch) {
          syntheticText = group.title;
        } else if (pathTermMatch) {
          syntheticText = group.file;
        }
        if (!syntheticText) {
          syntheticText = result.snippet;
        }
        if (!syntheticText) {
          syntheticText = group.file;
        }
        result.matches.push({
          line: topSegment.startLine,
          text: syntheticText,
          heading: topSegment.heading,
        });
      }
    }
    results.push(result);
  }

  return applyTokenBudget(results, options.maxTokens);
}

export function parseRipgrepJson(vaultPath, output, maxResults) {
  var fileGroups = new Map();
  var lines = output.split(/\r?\n/);
  for (var lineIndex = 0; lineIndex < lines.length; lineIndex++) {
    if (!lines[lineIndex].trim()) {
      continue;
    }
    try {
      var event = JSON.parse(lines[lineIndex]);
    } catch {
      continue;
    }
    if (event.type !== 'match' && event.type !== 'context') {
      continue;
    }

    var data = event.data;
    if (!data || !data.path || typeof data.path.text !== 'string') {
      continue;
    }
    var relativePath = normalizeSlashes(relative(vaultPath, data.path.text).replace(/\.md$/, ''));
    if (!fileGroups.has(relativePath)) {
      if (fileGroups.size >= maxResults) {
        continue;
      }
      fileGroups.set(relativePath, { file: relativePath, title: '', matches: [] });
    }
    if (typeof data.line_number !== 'number') {
      continue;
    }

    var text = '';
    if (data.lines && typeof data.lines.text === 'string') {
      text = data.lines.text.replace(/\r?\n$/, '');
    }
    fileGroups.get(relativePath).matches.push({ line: data.line_number, text });
  }

  return Array.from(fileGroups.values());
}

function isInsideVault(vaultPath, targetPath) {
  var resolvedVault = resolve(vaultPath);
  var resolvedTarget = resolve(targetPath);
  return resolvedTarget.startsWith(resolvedVault + sep) || resolvedTarget === resolvedVault;
}

function collectMdFiles(directory, vaultRoot, results) {
  var entries = readdirSync(directory, { withFileTypes: true });
  for (var entryIndex = 0; entryIndex < entries.length; entryIndex++) {
    var entry = entries[entryIndex];
    var fullPath = join(directory, entry.name);
    if (entry.isDirectory()) {
      collectMdFiles(fullPath, vaultRoot, results);
      continue;
    }
    if (!entry.isFile() || !entry.name.endsWith('.md')) {
      continue;
    }

    results.push({
      name: basename(entry.name, '.md'),
      path: normalizeSlashes(relative(vaultRoot, fullPath).replace(/\.md$/, '')),
    });
  }
}

function clampInt(value, min, max, fallback) {
  var number = Number(value);
  if (!Number.isFinite(number)) {
    return fallback;
  }
  return Math.max(min, Math.min(max, Math.trunc(number)));
}

function healDocPath(vaultPath, docPath) {
  var titleIndex = getCachedTitleIndex(vaultPath);
  var wantedName = foldText(basename(docPath));
  var matches = [];
  for (var entryIndex = 0; entryIndex < titleIndex.length; entryIndex++) {
    var entry = titleIndex[entryIndex];
    if (foldText(entry.name) === wantedName || foldText(entry.title) === wantedName) {
      matches.push(entry);
    }
  }
  if (matches.length === 1) {
    return { path: matches[0].path };
  }

  if (matches.length === 0) {
    var wantedPath = foldText(normalizeSlashes(docPath));
    for (var entryIndex = 0; entryIndex < titleIndex.length; entryIndex++) {
      var entry = titleIndex[entryIndex];
      if (
        foldText(entry.name).includes(wantedName)
        || foldText(entry.title).includes(wantedName)
        || foldText(entry.path).includes(wantedPath)
      ) {
        matches.push(entry);
      }
    }
  }
  if (matches.length === 0) {
    return null;
  }

  var candidates = [];
  for (var matchIndex = 0; matchIndex < matches.length && matchIndex < MAX_HEAL_CANDIDATES; matchIndex++) {
    candidates.push(matches[matchIndex].path);
  }
  return {
    error: `Document not found: ${docPath}. Did you mean one of these?`,
    candidates,
  };
}

function parseFrontmatter(raw) {
  var match = raw.match(/^﻿?---\r?\n([\s\S]*?)\r?\n---\r?\n?([\s\S]*)$/);
  if (!match) {
    return { frontmatter: {}, body: raw };
  }

  var frontmatter = {};
  var lines = match[1].split('\n');
  for (var lineIndex = 0; lineIndex < lines.length; lineIndex++) {
    var entry = lines[lineIndex].match(/^(\w+)\s*:\s*"?(.+?)"?\s*$/);
    if (entry) {
      frontmatter[entry[1]] = entry[2];
    }
  }
  return { frontmatter, body: match[2] };
}

function extractLocatorSection(raw, locator) {
  var locatorMatch = String(locator).match(/^L([1-9]\d*)$/);
  if (!locatorMatch) {
    return '';
  }

  var startLine = Number(locatorMatch[1]);
  var sections = splitIntoSections(raw);
  for (var sectionIndex = 0; sectionIndex < sections.length; sectionIndex++) {
    if (sections[sectionIndex].startLine !== startLine) {
      continue;
    }

    var lines = raw.split('\n');
    var section = '';
    for (var lineIndex = startLine - 1; lineIndex < sections[sectionIndex].endLine; lineIndex++) {
      if (section) {
        section += '\n';
      }
      section += lines[lineIndex];
    }
    return section.trimEnd();
  }
  return '';
}

function extractHeadingSection(body, heading, sections) {
  var wanted = foldText(heading.trim());
  var matchedIndex = -1;
  for (var sectionIndex = 0; sectionIndex < sections.length; sectionIndex++) {
    if (foldText(sections[sectionIndex].heading.trim()) === wanted) {
      matchedIndex = sectionIndex;
      break;
    }
  }
  if (matchedIndex === -1) {
    return '';
  }

  var lines = body.split('\n');
  var endIndex = lines.length;
  for (var sectionIndex = matchedIndex + 1; sectionIndex < sections.length; sectionIndex++) {
    if (sections[sectionIndex].level <= sections[matchedIndex].level) {
      endIndex = sections[sectionIndex].startLine - 1;
      break;
    }
  }

  var section = '';
  for (var lineIndex = sections[matchedIndex].startLine - 1; lineIndex < endIndex; lineIndex++) {
    if (section) {
      section += '\n';
    }
    section += lines[lineIndex];
  }
  return section.trimEnd();
}

function cutAtLineBoundary(text, maxLength) {
  if (text.length <= maxLength) {
    return text;
  }

  var slice = text.slice(0, maxLength);
  var lastNewline = slice.lastIndexOf('\n');
  if (lastNewline > maxLength * 0.5) {
    return slice.slice(0, lastNewline);
  }
  return slice;
}

function renderToc(headings, note, budget) {
  if (!headings.length) {
    return '';
  }

  var output = `\n\n---\n${note}\nWeiter mit heading="<name>", zum Beispiel heading="${headings[0].text}".\n\nAbschnitte (${headings.length}):\n`;
  if (output.length > budget) {
    output = `\n\nWeiter mit heading="${headings[0].text}".\n\nAbschnitte (${headings.length}):\n`;
  }
  if (output.length > budget) {
    output = `\n\nAbschnitte (${headings.length}):\n`;
  }

  var shown = 0;
  while (shown < headings.length && shown < MAX_TOC_ENTRIES) {
    var separator = '';
    if (shown > 0) {
      separator = ' | ';
    }
    if (output.length + separator.length + headings[shown].text.length > budget) {
      break;
    }
    output += separator + headings[shown].text;
    shown++;
  }

  var rest = headings.length - shown;
  var restText = ` | ... +${rest} weitere, hol sie mit einem größeren max_length`;
  if (rest > 0 && output.length + restText.length <= budget) {
    output += restText;
  }
  return output;
}

function aggregateByFile(hits, index, terms, queryFold) {
  var termSet = new Set(terms);
  var idfTotal = 0;
  for (var termIndex = 0; termIndex < terms.length; termIndex++) {
    idfTotal += index.idf(terms[termIndex]);
  }

  var files = new Map();
  for (var hitIndex = 0; hitIndex < hits.length; hitIndex++) {
    var hit = hits[hitIndex];
    var segment = index.segments.get(hit.id);
    var group = files.get(segment.file);
    if (!group) {
      group = { file: segment.file, title: segment.title, terms: new Set(), segments: [] };
      files.set(segment.file, group);
    }

    var matchedIdf = 0;
    for (var termIndex = 0; termIndex < hit.queryTerms.length; termIndex++) {
      group.terms.add(hit.queryTerms[termIndex]);
      matchedIdf += index.idf(hit.queryTerms[termIndex]);
    }
    var score = hit.score * (matchedIdf / idfTotal) * headingBoost(segment, termSet, index, idfTotal);
    group.segments.push({ ...segment, score, matchedTerms: hit.terms });
  }

  var ranked = [];
  var groups = Array.from(files.values());
  for (var groupIndex = 0; groupIndex < groups.length; groupIndex++) {
    var group = groups[groupIndex];
    group.segments.sort(function (first, second) {
      return second.score - first.score;
    });

    var groupTerms = Array.from(group.terms);
    var coveredIdf = 0;
    for (var termIndex = 0; termIndex < groupTerms.length; termIndex++) {
      coveredIdf += index.idf(groupTerms[termIndex]);
    }
    var coverage = coveredIdf / idfTotal;
    var score = group.segments[0].score * coverage * coverage;
    if (foldText(group.title) === queryFold) {
      score *= 2;
    }
    score *= staleFactor(group.file);
    ranked.push({ group, score });
  }

  ranked.sort(function (first, second) {
    var scoreDifference = second.score - first.score;
    if (scoreDifference !== 0) {
      return scoreDifference;
    }
    if (first.group.file < second.group.file) {
      return -1;
    }
    if (first.group.file > second.group.file) {
      return 1;
    }
    return 0;
  });
  return ranked;
}

function headingBoost(segment, termSet, index, idfTotal) {
  if (segment.level < 2) {
    return 1;
  }

  var headingTokens = tokenize(segment.heading);
  if (headingTokens.length === 0) {
    return 1;
  }

  var headingIdf = 0;
  for (var tokenIndex = 0; tokenIndex < headingTokens.length; tokenIndex++) {
    var token = foldText(headingTokens[tokenIndex]);
    if (!termSet.has(token)) {
      return 1;
    }
    headingIdf += index.idf(token);
  }
  return 1 + 3 * Math.min(1, headingIdf / idfTotal);
}

function staleFactor(filePath) {
  for (var patternIndex = 0; patternIndex < STALE_SOURCE_PATTERNS.length; patternIndex++) {
    if (STALE_SOURCE_PATTERNS[patternIndex].test(filePath)) {
      return STALE_SOURCE_FACTOR;
    }
  }
  return 1;
}

function buildSnippet(lines, segment, terms, idf, span) {
  var start = Math.max(0, segment.startLine - 1);
  var end = Math.min(lines.length, segment.endLine);
  var bestIndex = -1;
  var bestWeight = 0;
  for (var lineIndex = start; lineIndex < end; lineIndex++) {
    var text = lines[lineIndex].replace(/\r$/, '');
    if (isNoiseLine(text)) {
      continue;
    }
    var weight = lineWeight(text, terms, idf);
    if (weight > bestWeight) {
      bestWeight = weight;
      bestIndex = lineIndex;
    }
  }

  if (bestIndex === -1) {
    var longest = 0;
    for (var lineIndex = start; lineIndex < end; lineIndex++) {
      var text = lines[lineIndex].replace(/\r$/, '').trim();
      if (!isNoiseLine(text) && text.length > longest) {
        longest = text.length;
        bestIndex = lineIndex;
      }
    }
  }
  if (bestIndex === -1) {
    return '';
  }

  var snippet = '';
  var snippetStart = Math.max(start, bestIndex - span);
  var snippetEnd = Math.min(end, bestIndex + span + 1);
  for (var lineIndex = snippetStart; lineIndex < snippetEnd; lineIndex++) {
    var text = lines[lineIndex].replace(/\r$/, '').trim();
    if (lineIndex !== bestIndex && isNoiseLine(text)) {
      continue;
    }
    if (text.length > MAX_SNIPPET_LINE_CHARS) {
      text = text.slice(0, MAX_SNIPPET_LINE_CHARS) + '…';
    }
    if (snippet) {
      snippet += '\n';
    }
    snippet += text;
  }

  if (snippet.length > MAX_SNIPPET_CHARS) {
    snippet = snippet.slice(0, MAX_SNIPPET_CHARS) + '…';
  }
  return snippet;
}

function isNoiseLine(text) {
  var line = String(text).trim();
  if (!line) {
    return true;
  }
  if (/^`{3,}/.test(line)) {
    return true;
  }
  if (/^#{1,6}(\s|$)/.test(line)) {
    return true;
  }
  if (/^[|\-+:=_*~\s]+$/.test(line)) {
    return true;
  }
  if (/^[<>{}[\]()]+$/.test(line)) {
    return true;
  }
  return false;
}

function lineWeight(line, terms, idf) {
  var folded = foldText(line);
  var weight = 0;
  for (var termIndex = 0; termIndex < terms.length; termIndex++) {
    if (folded.includes(terms[termIndex])) {
      weight += idf(terms[termIndex]);
    }
  }
  return weight;
}

function buildMatches(lines, segments, terms, idf, contextLines) {
  var seen = new Set();
  var matches = [];
  for (var segmentIndex = 0; segmentIndex < segments.length; segmentIndex++) {
    var segment = segments[segmentIndex];
    var from = Math.max(0, segment.startLine - 1);
    var to = Math.min(lines.length, segment.endLine);
    for (var lineIndex = from; lineIndex < to && matches.length < MAX_MATCHES_PER_FILE; lineIndex++) {
      var text = lines[lineIndex].replace(/\r$/, '');
      if (isNoiseLine(text) || lineWeight(text, terms, idf) <= 0) {
        continue;
      }

      var contextStart = Math.max(from, lineIndex - contextLines);
      var contextEnd = Math.min(to - 1, lineIndex + contextLines);
      for (var contextIndex = contextStart; contextIndex <= contextEnd && matches.length < MAX_MATCHES_PER_FILE; contextIndex++) {
        if (seen.has(contextIndex)) {
          continue;
        }
        var contextText = lines[contextIndex].replace(/\r$/, '');
        if (contextText.trim() === '') {
          continue;
        }
        seen.add(contextIndex);
        matches.push({ line: contextIndex + 1, text: contextText, heading: segment.heading });
      }
    }
    if (matches.length >= MAX_MATCHES_PER_FILE) {
      break;
    }
  }

  matches.sort(function (first, second) {
    return first.line - second.line;
  });
  return matches;
}

function applyTokenBudget(results, maxTokens) {
  var budget = Number(maxTokens);
  if (!Number.isFinite(budget) || budget <= 0) {
    return results;
  }

  var maxChars = Math.trunc(budget) * 4;
  while (results.length > 1 && JSON.stringify(results).length > maxChars) {
    results.pop();
  }
  if (JSON.stringify(results).length > maxChars) {
    return [];
  }
  return results;
}
