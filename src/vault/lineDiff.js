var MAX_DIFF_CELLS = 4_000_000;
var MAX_LINE_LENGTH = 500;
var CONTEXT_LINES = 3;

export function diffLines(oldText, newText) {
  var oldLines = splitLines(oldText);
  var newLines = splitLines(newText);

  var start = 0;
  while (start < oldLines.length && start < newLines.length && oldLines[start] === newLines[start]) {
    start++;
  }

  var oldEnd = oldLines.length;
  var newEnd = newLines.length;
  while (oldEnd > start && newEnd > start && oldLines[oldEnd - 1] === newLines[newEnd - 1]) {
    oldEnd--;
    newEnd--;
  }

  var ops = [];
  for (var prefixIndex = 0; prefixIndex < start; prefixIndex++) {
    ops.push({ type: ' ', line: oldLines[prefixIndex] });
  }
  appendMiddleDiff(oldLines.slice(start, oldEnd), newLines.slice(start, newEnd), ops);
  for (var suffixIndex = oldEnd; suffixIndex < oldLines.length; suffixIndex++) {
    ops.push({ type: ' ', line: oldLines[suffixIndex] });
  }

  return ops;
}

export function buildHunks(ops, maxLines) {
  var hunks = { lines: [], additions: 0, deletions: 0, truncated: false };
  var changedIndexes = [];
  var oldNumbers = [];
  var newNumbers = [];
  var oldNumber = 1;
  var newNumber = 1;
  for (var opIndex = 0; opIndex < ops.length; opIndex++) {
    oldNumbers.push(oldNumber);
    newNumbers.push(newNumber);

    var type = ops[opIndex].type;
    if (type === ' ') {
      oldNumber++;
      newNumber++;
      continue;
    }

    changedIndexes.push(opIndex);
    if (type === '+') {
      hunks.additions++;
      newNumber++;
    } else {
      hunks.deletions++;
      oldNumber++;
    }
  }

  var changeIndex = 0;
  while (changeIndex < changedIndexes.length) {
    var hunkStart = Math.max(0, changedIndexes[changeIndex] - CONTEXT_LINES);
    var hunkEnd = Math.min(ops.length - 1, changedIndexes[changeIndex] + CONTEXT_LINES);
    changeIndex++;
    while (changeIndex < changedIndexes.length && changedIndexes[changeIndex] - CONTEXT_LINES <= hunkEnd + 1) {
      hunkEnd = Math.min(ops.length - 1, changedIndexes[changeIndex] + CONTEXT_LINES);
      changeIndex++;
    }

    if (hunks.lines.length + 2 > maxLines) {
      hunks.truncated = true;
      return hunks;
    }

    hunks.lines.push(`@@ -${oldNumbers[hunkStart]} +${newNumbers[hunkStart]} @@`);
    for (var hunkIndex = hunkStart; hunkIndex <= hunkEnd; hunkIndex++) {
      if (hunks.lines.length === maxLines) {
        hunks.truncated = true;
        return hunks;
      }

      var line = ops[hunkIndex].line;
      if (line.length > MAX_LINE_LENGTH) {
        line = line.slice(0, MAX_LINE_LENGTH) + ' …';
      }
      hunks.lines.push(ops[hunkIndex].type + line);
    }
  }

  return hunks;
}

function splitLines(text) {
  if (text === '') {
    return [];
  }

  return text.split(/\r?\n/);
}

function appendMiddleDiff(oldLines, newLines, ops) {
  var oldIndex = 0;
  var newIndex = 0;
  if (oldLines.length * newLines.length <= MAX_DIFF_CELLS) {
    var rowWidth = newLines.length + 1;
    var commonLengths = new Uint32Array((oldLines.length + 1) * rowWidth);
    for (var oldRow = oldLines.length - 1; oldRow >= 0; oldRow--) {
      for (var newColumn = newLines.length - 1; newColumn >= 0; newColumn--) {
        var tableCell = oldRow * rowWidth + newColumn;
        if (oldLines[oldRow] === newLines[newColumn]) {
          commonLengths[tableCell] = commonLengths[tableCell + rowWidth + 1] + 1;
        } else {
          commonLengths[tableCell] = Math.max(commonLengths[tableCell + rowWidth], commonLengths[tableCell + 1]);
        }
      }
    }

    while (oldIndex < oldLines.length && newIndex < newLines.length) {
      var currentCell = oldIndex * rowWidth + newIndex;
      if (oldLines[oldIndex] === newLines[newIndex]) {
        ops.push({ type: ' ', line: oldLines[oldIndex] });
        oldIndex++;
        newIndex++;
      } else if (commonLengths[currentCell + rowWidth] >= commonLengths[currentCell + 1]) {
        ops.push({ type: '-', line: oldLines[oldIndex] });
        oldIndex++;
      } else {
        ops.push({ type: '+', line: newLines[newIndex] });
        newIndex++;
      }
    }
  }

  for (; oldIndex < oldLines.length; oldIndex++) {
    ops.push({ type: '-', line: oldLines[oldIndex] });
  }
  for (; newIndex < newLines.length; newIndex++) {
    ops.push({ type: '+', line: newLines[newIndex] });
  }
}
