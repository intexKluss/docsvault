import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { diffLines, buildHunks } from '../../src/vault/lineDiff.js';

describe('diffLines', function () {
  it('marks only the changed line', function () {
    assert.deepEqual(formatOps(diffLines('a\nb\nc', 'a\nB\nc')), [' a', '-b', '+B', ' c']);
  });

  it('handles insertions and deletions in the middle', function () {
    assert.deepEqual(formatOps(diffLines('a\nb\nc\nd', 'a\nc\nx\nd')), [' a', '-b', ' c', '+x', ' d']);
  });

  it('treats an empty old text as pure additions', function () {
    assert.deepEqual(formatOps(diffLines('', 'a\nb')), ['+a', '+b']);
  });

  it('ignores CRLF versus LF', function () {
    assert.deepEqual(formatOps(diffLines('a\r\nb', 'a\nb')), [' a', ' b']);
  });
});

describe('buildHunks', function () {
  it('returns no lines and zero counts when nothing differs', function () {
    var result = buildHunks(diffLines('a\nb', 'a\nb'), 100);
    assert.deepEqual(result, { lines: [], additions: 0, deletions: 0, truncated: false });
  });

  it('counts changes and adds a hunk header with context', function () {
    var oldText = 'l1\nl2\nl3\nl4\nl5\nl6\nl7\nl8';
    var newText = 'l1\nl2\nl3\nl4\nCHANGED\nl6\nl7\nl8';
    var result = buildHunks(diffLines(oldText, newText), 100);
    assert.equal(result.additions, 1);
    assert.equal(result.deletions, 1);
    assert.equal(result.lines[0], '@@ -2 +2 @@');
    assert.ok(result.lines.includes('-l5'));
    assert.ok(result.lines.includes('+CHANGED'));
  });

  it('splits distant changes into separate hunks', function () {
    var oldText = 'line1';
    for (var lineNumber = 2; lineNumber <= 30; lineNumber++) {
      oldText += '\nline' + lineNumber;
    }
    var newText = oldText.replace('\nline2\n', '\nfirst\n').replace('\nline28\n', '\nlast\n');

    var result = buildHunks(diffLines(oldText, newText), 100);
    var headerCount = 0;
    for (var lineIndex = 0; lineIndex < result.lines.length; lineIndex++) {
      if (result.lines[lineIndex].startsWith('@@')) {
        headerCount++;
      }
    }
    assert.equal(headerCount, 2);
  });

  it('truncates when the line budget is exceeded', function () {
    var oldText = 'old0';
    var newText = 'new0';
    for (var lineNumber = 1; lineNumber < 100; lineNumber++) {
      oldText += '\nold' + lineNumber;
      newText += '\nnew' + lineNumber;
    }

    var result = buildHunks(diffLines(oldText, newText), 20);
    assert.equal(result.truncated, true);
    assert.equal(result.additions, 100);
    assert.equal(result.deletions, 100);
  });

  it('shows the first lines of a new file that is too long', function () {
    var newText = 'zeile1';
    for (var lineNumber = 2; lineNumber <= 1000; lineNumber++) {
      newText += '\nzeile' + lineNumber;
    }

    var result = buildHunks(diffLines('', newText), 5);
    assert.deepEqual(result, { lines: ['@@ -1 +1 @@', '+zeile1', '+zeile2', '+zeile3', '+zeile4'], additions: 1000, deletions: 0, truncated: true });
  });

  it('cuts long lines', function () {
    var result = buildHunks(diffLines('kurz', 'x'.repeat(10000)), 10);
    assert.deepEqual(result.lines, ['@@ -1 +1 @@', '-kurz', '+' + 'x'.repeat(500) + ' …']);
  });
});

function formatOps(ops) {
  var formatted = [];
  for (var opIndex = 0; opIndex < ops.length; opIndex++) {
    formatted.push(ops[opIndex].type + ops[opIndex].line);
  }

  return formatted;
}
