import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { after, before, describe, it } from 'node:test';
import ts from 'typescript';
import { COMPILER_OPTIONS, checkScript } from '../../src/mcp/scriptCheck.js';

var FIXTURE_TYPINGS = fileURLToPath(new URL('../fixtures/typings', import.meta.url));

describe('checkScript', function () {
  var previousTypingsDir;

  before(function () {
    previousTypingsDir = process.env.TYPINGS_DIR;
    process.env.TYPINGS_DIR = FIXTURE_TYPINGS;
  });

  after(function () {
    restoreTypingsDir(previousTypingsDir);
  });

  it('finds a misspelled method with line and column', function () {
    var result = checkScript('var file = context.file;\nvar value = file.getFieldValu(\'refid\');\n', 'rechnung.js');

    assert.equal(result.typingsCount, 1);
    assert.deepEqual(result.diagnostics, [
      { line: 2, column: 18, code: 2551, message: 'Property \'getFieldValu\' does not exist on type \'DocFile\'. Did you mean \'getFieldValue\'?' },
    ]);
  });

  it('accepts return on the top level like a PortalScript', function () {
    var result = checkScript('if (!context.file) {\n  return \'leer\';\n}\nreturn context.file.getFieldValue(\'refid\');\n', 'a.js');

    assert.deepEqual(result.diagnostics, []);
  });

  it('reports a syntax error', function () {
    var result = checkScript('var total = ;\n', 'a.js');

    assert.equal(result.diagnostics.length, 1);
    assert.equal(result.diagnostics[0].code, 1109);
    assert.equal(result.diagnostics[0].line, 1);
  });

  it('keeps clean code with ES2016 features clean', function () {
    var result = checkScript('var names = [\'a\', \'b\'];\nif (names.includes(context.file.getFieldValue(\'name\'))) {\n  names.push(\'c\');\n}\n', 'a.js');

    assert.deepEqual(result.diagnostics, []);
  });

  it('ignores script modules that only exist on the DOCUMENTS server', function () {
    var result = checkScript('var gadgetAPI = require(\'gadgetAPI.module.gadgetAPI\');\ngadgetAPI.transfer();\n', 'a.js');

    assert.deepEqual(result.diagnostics, []);
  });

  it('checks without the DOM library', function () {
    var result = checkScript('var title = document.title;\n', 'a.js');

    assert.equal(result.diagnostics[0].code, 2584);
  });

  it('reports untyped implicit any parameters not as errors', function () {
    var result = checkScript('function total(first, second) {\n  return first + second;\n}\ntry {\n  total(1, 2);\n} catch (error) {\n  context.file.getFieldValue(error.message);\n}\n', 'a.js');

    assert.deepEqual(result.diagnostics, []);
  });

  it('fails without typings', function () {
    var emptyDir = mkdtempSync(join(tmpdir(), 'docsvault-typings-'));
    try {
      delete process.env.TYPINGS_DIR;
      assert.throws(function () {
        checkScript('var a = 1;', 'a.js');
      }, { message: 'Keine DOCUMENTS Typings eingebunden (TYPINGS_DIR fehlt).' });

      process.env.TYPINGS_DIR = emptyDir;
      assert.throws(function () {
        checkScript('var a = 1;', 'a.js');
      }, { message: 'Keine DOCUMENTS Typings eingebunden (TYPINGS_DIR fehlt).' });
    } finally {
      process.env.TYPINGS_DIR = FIXTURE_TYPINGS;
      rmSync(emptyDir, { recursive: true, force: true });
    }
  });

  it('uses compiler options without option or global diagnostics', function () {
    var program = ts.createProgram({ rootNames: [], options: COMPILER_OPTIONS });

    assert.deepEqual(program.getOptionsDiagnostics(), []);
    assert.deepEqual(program.getGlobalDiagnostics(), []);
  });
});

function restoreTypingsDir(typingsDir) {
  if (typingsDir === undefined) {
    delete process.env.TYPINGS_DIR;
    return;
  }

  process.env.TYPINGS_DIR = typingsDir;
}
