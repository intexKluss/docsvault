import { readdirSync, readFileSync, existsSync, statSync } from 'node:fs';
import { join, basename, sep, resolve } from 'node:path';
import { isSkippedDir, walkMarkdownTree } from '../vault-registry.js';
import { getCachedSections, getCachedTitleIndex, getCachedSearchIndex } from './vault-cache.js';
import { foldText, tokenize, queryTerms, splitIntoSections, normalizeSlashes, toDocPath, readFrontmatter } from './search-index.js';

export var DEFAULT_READ_LENGTH = 8000;
export var MAX_READ_LENGTH = 200000;
export var DEFAULT_MAX_RESULTS = 5;
export var MAX_RESULTS = 100;
export var DEFAULT_CONTEXT_LINES = 3;
export var MAX_CONTEXT_LINES = 20;
export var MIN_TOKEN_BUDGET = 50;
export var MAX_TOKEN_BUDGET = 50000;
export var CHARS_PER_TOKEN = 4;
var MIN_READ_LENGTH = 200;
var MAX_MATCH_SEGMENTS = 3;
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
    !isInsideDirectory(vaultPath, searchDirectory)
    || !existsSync(searchDirectory)
    || !statSync(searchDirectory).isDirectory()
  ) {
    return [];
  }

  var paths = walkMarkdownTree(searchDirectory).files;
  var files = [];
  for (var pathIndex = 0; pathIndex < paths.length; pathIndex++) {
    files.push({ name: basename(paths[pathIndex], '.md'), path: toDocPath(vaultPath, paths[pathIndex]) });
  }
  files.sort(function (first, second) {
    return first.name.localeCompare(second.name);
  });
  return files;
}

export function readDoc(vaultPath, docPath, maxLength, options = {}) {
  maxLength = clampInt(maxLength, MIN_READ_LENGTH, MAX_READ_LENGTH, DEFAULT_READ_LENGTH);
  var tokenBudget = clampInt(options.maxTokens, MIN_TOKEN_BUDGET, MAX_TOKEN_BUDGET, maxLength / CHARS_PER_TOKEN);
  maxLength = Math.min(maxLength, tokenBudget * CHARS_PER_TOKEN);

  var resolvedPath = docPath;
  var filePath = join(vaultPath, docPath + '.md');
  if (!isInsideDirectory(vaultPath, filePath) || !existsSync(filePath)) {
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

  var raw = readFileSync(filePath, 'utf8');
  var rawLines = raw.split('\n');
  var frontmatter = readFrontmatter(rawLines);
  var bodyOffset = 0;
  for (var lineIndex = 0; lineIndex < frontmatter.bodyStart; lineIndex++) {
    bodyOffset += rawLines[lineIndex].length + 1;
  }
  var body = raw.slice(bodyOffset);
  var meta = {
    title: frontmatter.fields.title || '',
    source: frontmatter.fields.source || '',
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

  if (options.locator) {
    var locatorSection = extractLocatorSection(raw, rawLines, options.locator);
    var missingLocator = `Abschnitt mit Locator "${options.locator}" existiert auf dieser Seite nicht.`;
    return buildSectionResult(meta, locatorSection, missingLocator, subHeadings, maxLength);
  }

  if (options.heading) {
    var headingSection = extractHeadingSection(body, options.heading, bodySections);
    var missingHeading = `Abschnitt "${options.heading}" existiert auf dieser Seite nicht.`;
    return buildSectionResult(meta, headingSection, missingHeading, subHeadings, maxLength);
  }

  if (body.length <= maxLength) {
    return { ...meta, content: body, truncated: false, mode: 'full' };
  }

  if (subHeadings.length >= TOC_MIN_HEADINGS) {
    var intro = cutAtLineBoundary(joinLines(body.split('\n'), 0, subHeadings[0].line), Math.floor(maxLength / 3));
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
  var contextLines = clampInt(options.contextLines, 0, MAX_CONTEXT_LINES, DEFAULT_CONTEXT_LINES);
  var maxResults = clampInt(options.maxResults, 1, MAX_RESULTS, DEFAULT_MAX_RESULTS);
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
    filter = function (hit) {
      return index.segments.get(hit.id).file.startsWith(sectionPrefix);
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
      for (var fuzzyQueryTermIndex = 0; fuzzyQueryTermIndex < fuzzyHit.queryTerms.length; fuzzyQueryTermIndex++) {
        if (!existingHit.queryTerms.includes(fuzzyHit.queryTerms[fuzzyQueryTermIndex])) {
          existingHit.queryTerms.push(fuzzyHit.queryTerms[fuzzyQueryTermIndex]);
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
      var lines = readFileSync(filePath, 'utf8').split(/\r?\n/);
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
      for (var matchTermIndex = 0; matchTermIndex < terms.length; matchTermIndex++) {
        if (titleTerms.has(terms[matchTermIndex])) {
          titleTermMatch = true;
        }
        if (pathTerms.has(terms[matchTermIndex])) {
          pathTermMatch = true;
        }
      }
      result.titleMatch = exactTitleMatch || titleTermMatch || pathTermMatch;
      result.matches = buildMatches(lines, group.segments.slice(0, MAX_MATCH_SEGMENTS), terms, index.idf, contextLines);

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

export function clampInt(value, min, max, fallback) {
  var number = Number(value);
  if (!Number.isFinite(number)) {
    return fallback;
  }

  return Math.max(min, Math.min(max, Math.trunc(number)));
}

export function isKnownSection(vaultPath, section) {
  var parts = section.split('/');
  if (!getCachedSections(vaultPath).includes(parts[0])) {
    return false;
  }

  var directory = join(vaultPath, parts[0]);
  for (var partIndex = 1; partIndex < parts.length; partIndex++) {
    if (isSkippedDir(parts[partIndex]) || !hasSubdirectory(directory, parts[partIndex])) {
      return false;
    }

    directory = join(directory, parts[partIndex]);
  }
  return true;
}

export function unknownSectionError(vaultPath, section) {
  var sections = getCachedSections(vaultPath);
  var validSections = '';
  for (var sectionIndex = 0; sectionIndex < sections.length; sectionIndex++) {
    if (validSections) {
      validSections += ', ';
    }
    validSections += sections[sectionIndex];
  }
  return { error: `Section "${section}" not found. Valid sections: ${validSections}. Use the overview tool for subfolders.` };
}

export function isInsideDirectory(directory, targetPath) {
  var resolvedDirectory = resolve(directory);
  var resolvedTarget = resolve(targetPath);
  return resolvedTarget.startsWith(resolvedDirectory + sep) || resolvedTarget === resolvedDirectory;
}

function hasSubdirectory(directory, name) {
  var entries = readdirSync(directory, { withFileTypes: true });
  for (var entryIndex = 0; entryIndex < entries.length; entryIndex++) {
    if (entries[entryIndex].name === name && entries[entryIndex].isDirectory()) {
      return true;
    }
  }
  return false;
}

function healDocPath(vaultPath, docPath) {
  var wantedName = foldText(basename(docPath));
  if (!wantedName) {
    return null;
  }

  var titleIndex = getCachedTitleIndex(vaultPath);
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
    for (var nearIndex = 0; nearIndex < titleIndex.length; nearIndex++) {
      var nearEntry = titleIndex[nearIndex];
      if (
        foldText(nearEntry.name).includes(wantedName)
        || foldText(nearEntry.title).includes(wantedName)
        || foldText(nearEntry.path).includes(wantedPath)
      ) {
        matches.push(nearEntry);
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

function extractLocatorSection(raw, rawLines, locator) {
  var locatorMatch = locator.match(/^L([1-9]\d*)$/);
  if (!locatorMatch) {
    return '';
  }

  var startLine = Number(locatorMatch[1]);
  var sections = splitIntoSections(raw);
  for (var sectionIndex = 0; sectionIndex < sections.length; sectionIndex++) {
    if (sections[sectionIndex].startLine === startLine) {
      return joinLines(rawLines, startLine - 1, sections[sectionIndex].endLine).replace(/^\n+/, '');
    }
  }
  return '';
}

function joinLines(lines, start, end) {
  var text = '';
  for (var lineIndex = start; lineIndex < end; lineIndex++) {
    if (lineIndex > start) {
      text += '\n';
    }
    text += lines[lineIndex];
  }
  return text.trimEnd();
}

function buildSectionResult(meta, section, missingText, subHeadings, maxLength) {
  if (section) {
    var cutSection = cutAtLineBoundary(section, maxLength);
    return {
      ...meta,
      content: cutSection,
      truncated: cutSection.length < section.length,
      mode: 'heading',
    };
  }

  var note = `Seite: ${meta.path}`;
  var content = missingText + renderToc(subHeadings, note, maxLength - missingText.length);
  if (content.length > maxLength) {
    content = renderToc(subHeadings, note, maxLength);
  }
  return { ...meta, content, truncated: true, mode: 'heading-not-found' };
}

function cutAtLineBoundary(text, maxLength) {
  if (text.length <= maxLength) {
    return text;
  }

  var head = text.slice(0, maxLength);
  var lastNewline = head.lastIndexOf('\n');
  if (lastNewline > maxLength * 0.5) {
    return head.slice(0, lastNewline);
  }

  return head;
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
  for (var nextIndex = matchedIndex + 1; nextIndex < sections.length; nextIndex++) {
    if (sections[nextIndex].level <= sections[matchedIndex].level) {
      endIndex = sections[nextIndex].startLine - 1;
      break;
    }
  }
  return joinLines(lines, sections[matchedIndex].startLine - 1, endIndex).replace(/^\n+/, '');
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
    for (var hitTermIndex = 0; hitTermIndex < hit.queryTerms.length; hitTermIndex++) {
      group.terms.add(hit.queryTerms[hitTermIndex]);
      matchedIdf += index.idf(hit.queryTerms[hitTermIndex]);
    }
    var segmentScore = hit.score * (matchedIdf / idfTotal) * headingBoost(segment, termSet, index, idfTotal);
    group.segments.push({ ...segment, score: segmentScore, matchedTerms: hit.terms });
  }

  var ranked = [];
  for (var fileGroup of files.values()) {
    fileGroup.segments.sort(function (first, second) {
      return second.score - first.score;
    });

    var coveredIdf = 0;
    for (var groupTerm of fileGroup.terms) {
      coveredIdf += index.idf(groupTerm);
    }
    var coverage = coveredIdf / idfTotal;
    var fileScore = fileGroup.segments[0].score * coverage * coverage;
    if (foldText(fileGroup.title) === queryFold) {
      fileScore *= 2;
    }
    fileScore *= staleFactor(fileGroup.file);
    ranked.push({ group: fileGroup, score: fileScore });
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
    if (isNoiseLine(lines[lineIndex])) {
      continue;
    }

    var weight = lineWeight(lines[lineIndex], terms, idf);
    if (weight > bestWeight) {
      bestWeight = weight;
      bestIndex = lineIndex;
    }
  }

  if (bestIndex === -1) {
    var longest = 0;
    for (var candidateIndex = start; candidateIndex < end; candidateIndex++) {
      var candidateText = lines[candidateIndex].trim();
      if (!isNoiseLine(candidateText) && candidateText.length > longest) {
        longest = candidateText.length;
        bestIndex = candidateIndex;
      }
    }
  }
  if (bestIndex === -1) {
    return '';
  }

  var snippet = '';
  var snippetStart = Math.max(start, bestIndex - span);
  var snippetEnd = Math.min(end, bestIndex + span + 1);
  for (var snippetIndex = snippetStart; snippetIndex < snippetEnd; snippetIndex++) {
    var snippetLine = lines[snippetIndex].trim();
    if (snippetIndex !== bestIndex && isNoiseLine(snippetLine)) {
      continue;
    }

    if (snippetLine.length > MAX_SNIPPET_LINE_CHARS) {
      snippetLine = snippetLine.slice(0, MAX_SNIPPET_LINE_CHARS) + '…';
    }
    if (snippet) {
      snippet += '\n';
    }
    snippet += snippetLine;
  }

  if (snippet.length > MAX_SNIPPET_CHARS) {
    snippet = snippet.slice(0, MAX_SNIPPET_CHARS) + '…';
  }
  return snippet;
}

function isNoiseLine(text) {
  var line = text.trim();
  return !line
    || /^`{3,}/.test(line)
    || /^#{1,6}(\s|$)/.test(line)
    || /^[|\-+:=_*~\s]+$/.test(line)
    || /^[<>{}[\]()]+$/.test(line);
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
      if (isNoiseLine(lines[lineIndex]) || lineWeight(lines[lineIndex], terms, idf) <= 0) {
        continue;
      }

      var contextStart = Math.max(from, lineIndex - contextLines);
      var contextEnd = Math.min(to - 1, lineIndex + contextLines);
      for (var contextIndex = contextStart; contextIndex <= contextEnd && matches.length < MAX_MATCHES_PER_FILE; contextIndex++) {
        if (seen.has(contextIndex) || lines[contextIndex].trim() === '') {
          continue;
        }

        seen.add(contextIndex);
        matches.push({ line: contextIndex + 1, text: lines[contextIndex], heading: segment.heading });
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
  if (!maxTokens) {
    return results;
  }

  var maxChars = maxTokens * CHARS_PER_TOKEN;
  while (results.length > 1 && JSON.stringify(results).length > maxChars) {
    results.pop();
  }
  if (JSON.stringify(results).length > maxChars) {
    return [];
  }

  return results;
}
