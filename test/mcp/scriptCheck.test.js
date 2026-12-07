import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setImmediate as nextTurn } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { after, before, describe, it } from 'node:test';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import ts from 'typescript';
import { createMcpServer } from '../../src/mcp/mcpHandler.js';
import { COMPILER_OPTIONS, checkScript } from '../../src/mcp/scriptCheck.js';

var FIXTURE_TYPINGS = fileURLToPath(new URL('../fixtures/typings', import.meta.url));
var SLOW_CODE = 'var total = context.file.getFieldValue(\'x\');\n'.repeat(3000);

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
    var diagnostics = checkScript('var file = context.file;\nvar value = file.getFieldValu(\'refid\');\n');

    assert.deepEqual(diagnostics, [
      { line: 2, column: 18, code: 2551, message: 'Property \'getFieldValu\' does not exist on type \'DocFile\'. Did you mean \'getFieldValue\'?' },
    ]);
  });

  it('accepts return on the top level like a PortalScript', function () {
    var diagnostics = checkScript('if (!context.file) {\n  return \'leer\';\n}\nreturn context.file.getFieldValue(\'refid\');\n');

    assert.deepEqual(diagnostics, []);
  });

  it('reports a syntax error', function () {
    var diagnostics = checkScript('var total = ;\n');

    assert.equal(diagnostics.length, 1);
    assert.equal(diagnostics[0].code, 1109);
    assert.equal(diagnostics[0].line, 1);
  });

  it('keeps clean code with ES2016 features clean', function () {
    var diagnostics = checkScript('var names = [\'a\', \'b\'];\nif (names.includes(context.file.getFieldValue(\'name\'))) {\n  names.push(\'c\');\n}\n');

    assert.deepEqual(diagnostics, []);
  });

  it('ignores script modules that only exist on the DOCUMENTS server', function () {
    var diagnostics = checkScript('var gadgetAPI = require(\'gadgetAPI.module.gadgetAPI\');\ngadgetAPI.transfer();\n');

    assert.deepEqual(diagnostics, []);
  });

  it('checks without the DOM library', function () {
    var diagnostics = checkScript('var title = document.title;\n');

    assert.equal(diagnostics[0].code, 2584);
  });

  it('reports untyped implicit any parameters not as errors', function () {
    var diagnostics = checkScript('function total(first, second) {\n  return first + second;\n}\ntry {\n  total(1, 2);\n} catch (error) {\n  context.file.getFieldValue(error.message);\n}\n');

    assert.deepEqual(diagnostics, []);
  });

  it('loads no files from the server that the code references', function () {
    var secretDir = mkdtempSync(join(tmpdir(), 'docsvault-secret-'));
    var secretTyping = join(secretDir, 'geheim.d.ts').replaceAll('\\', '/');
    var secretModule = join(secretDir, 'modul.js').replaceAll('\\', '/');
    writeFileSync(secretTyping, 'declare const GEHEIM: "sk-geheim";\n');
    writeFileSync(secretModule, 'module.exports = { token: /** @type {"tok-geheim"} */ ("tok-geheim") };\n');
    try {
      var referenced = checkScript(`/// <reference path="${secretTyping}" />\nvar secret = GEHEIM;\nsecret.foo();\n`);
      var required = checkScript(`var secrets = require('${secretModule}');\nsecrets.token.foo();\n`);

      assert.equal(referenced[0].code, 2304);
      assert.doesNotMatch(JSON.stringify(referenced), /sk-geheim/);
      assert.doesNotMatch(JSON.stringify(required), /tok-geheim/);
    } finally {
      rmSync(secretDir, { recursive: true, force: true });
    }
  });

  it('fails without typings', function () {
    var emptyDir = mkdtempSync(join(tmpdir(), 'docsvault-typings-'));
    try {
      delete process.env.TYPINGS_DIR;
      assert.throws(function () {
        checkScript('var a = 1;');
      }, { message: 'Keine DOCUMENTS Typings eingebunden. TYPINGS_DIR fehlt, existiert nicht oder enthält keine .d.ts Dateien.' });

      process.env.TYPINGS_DIR = emptyDir;
      assert.throws(function () {
        checkScript('var a = 1;');
      }, { message: 'Keine DOCUMENTS Typings eingebunden. TYPINGS_DIR fehlt, existiert nicht oder enthält keine .d.ts Dateien.' });

      process.env.TYPINGS_DIR = join(emptyDir, 'gibtEsNicht');
      assert.throws(function () {
        checkScript('var a = 1;');
      }, { message: 'Keine DOCUMENTS Typings eingebunden. TYPINGS_DIR fehlt, existiert nicht oder enthält keine .d.ts Dateien.' });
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

describe('checkScript with the real typings from CHECK_REAL_TYPINGS', function () {
  var REAL_SCRIPT = 'var file = context.file;\nif (!file) {\n  return \'Keine Mappe\';\n}\nvar refid = file.getFieldValue(\'refid\');\nutil.out(\'debug: \' + refid + \' \' + context.getSystemUser().login);\nfile.setFieldValue(\'itxStatus\', \'neu\');\nif (!file.sync()) {\n  throw new Error(file.getLastError());\n}\n';

  it('keeps a correct script clean and finds a misspelled DocFile method quickly', function (testContext) {
    if (!process.env.CHECK_REAL_TYPINGS) {
      testContext.skip('CHECK_REAL_TYPINGS is not set');
      return;
    }

    var previousTypingsDir = process.env.TYPINGS_DIR;
    process.env.TYPINGS_DIR = process.env.CHECK_REAL_TYPINGS;
    try {
      var clean = checkScript(REAL_SCRIPT);
      var startedAt = Date.now();
      var typo = checkScript(REAL_SCRIPT.replace('file.sync()', 'file.synch()'));
      var followUpMs = Date.now() - startedAt;

      assert.deepEqual(clean, []);
      assert.equal(typo.length, 1);
      assert.equal(typo[0].code, 2551);
      assert.equal(typo[0].line, 8);
      assert.ok(followUpMs < 1000, `follow up check took ${followUpMs}ms`);
    } finally {
      restoreTypingsDir(previousTypingsDir);
    }
  });
});

describe('docsvault_check', function () {
  var previousTypingsDir;
  var workspaceDir;
  var externalClient;
  var chatClient;

  before(async function () {
    previousTypingsDir = process.env.TYPINGS_DIR;
    process.env.TYPINGS_DIR = FIXTURE_TYPINGS;
    workspaceDir = mkdtempSync(join(tmpdir(), 'docsvault-check-'));
    writeFileSync(join(workspaceDir, 'rechnung.js'), 'var file = context.file;\nfile.getFieldValu(\'refid\');\n');
    writeFileSync(join(workspaceDir, 'bild.png'), Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x00, 0x01]));
    externalClient = await connectClient(createMcpServer([]));
    chatClient = await connectClient(createMcpServer([], { id: 'chat', workspaceDir, notifyFileChange: function () {} }));
  });

  after(async function () {
    await externalClient.close();
    await chatClient.close();
    rmSync(workspaceDir, { recursive: true, force: true });
    restoreTypingsDir(previousTypingsDir);
  });

  it('takes only code from external clients and only reads', async function () {
    var tools = (await externalClient.listTools()).tools;

    assert.equal(tools.length, 1);
    assert.equal(tools[0].name, 'docsvault_check');
    assert.deepEqual(Object.keys(tools[0].inputSchema.properties), ['code']);
    assert.deepEqual(tools[0].inputSchema.required, ['code']);
    assert.deepEqual(tools[0].annotations, { readOnlyHint: true, openWorldHint: false });
  });

  it('lists errors with line, column and code', async function () {
    var result = await externalClient.callTool({ name: 'docsvault_check', arguments: { code: 'var file = context.file;\nfile.getFieldValu(\'refid\');\n' } });

    assert.equal(result.isError, undefined);
    assert.equal(result.content[0].text, '1 Fehler in code.js\nZeile 2, Spalte 6: Property \'getFieldValu\' does not exist on type \'DocFile\'. Did you mean \'getFieldValue\'? (TS2551)');
    assert.deepEqual(result.structuredContent, { errorCount: 1 });
  });

  it('says when the code is clean', async function () {
    var result = await externalClient.callTool({ name: 'docsvault_check', arguments: { code: 'return context.file.getFieldValue(\'refid\');\n' } });

    assert.equal(result.content[0].text, 'Keine Fehler in code.js.');
    assert.deepEqual(result.structuredContent, { errorCount: 0 });
  });

  it('lists at most 50 errors', async function () {
    var result = await externalClient.callTool({ name: 'docsvault_check', arguments: { code: 'context.file.getFieldValu(\'a\');\n'.repeat(60) } });
    var lines = result.content[0].text.split('\n');

    assert.equal(lines[0], '60 Fehler in code.js');
    assert.equal(lines.length, 52);
    assert.match(lines[50], /^Zeile 50, Spalte 14: /);
    assert.equal(lines[51], '… und 10 weitere');
  });

  it('checks a workspace file by path in the chat', async function () {
    var tools = (await chatClient.listTools()).tools;
    var checkTool = findTool(tools, 'docsvault_check');
    var result = await chatClient.callTool({ name: 'docsvault_check', arguments: { path: 'rechnung.js' } });

    assert.deepEqual(Object.keys(checkTool.inputSchema.properties), ['code', 'path']);
    assert.equal(checkTool.inputSchema.required, undefined);
    assert.match(result.content[0].text, /^1 Fehler in rechnung\.js\nZeile 2, Spalte 6: /);
  });

  it('wants exactly one of code and path', async function () {
    var both = await chatClient.callTool({ name: 'docsvault_check', arguments: { code: 'var a = 1;', path: 'rechnung.js' } });
    var none = await chatClient.callTool({ name: 'docsvault_check', arguments: {} });

    assert.equal(both.isError, true);
    assert.equal(both.content[0].text, 'Gib genau eins an: code oder path.');
    assert.equal(none.content[0].text, 'Gib genau eins an: code oder path.');
  });

  it('refuses binary and missing workspace files', async function () {
    var binary = await chatClient.callTool({ name: 'docsvault_check', arguments: { path: 'bild.png' } });
    var missing = await chatClient.callTool({ name: 'docsvault_check', arguments: { path: 'fehlt.js' } });
    var outside = await chatClient.callTool({ name: 'docsvault_check', arguments: { path: '../rechnung.js' } });

    assert.equal(binary.content[0].text, 'Binärdatei, nicht lesbar.');
    assert.equal(missing.isError, true);
    assert.equal(missing.content[0].text, 'Datei nicht gefunden: fehlt.js');
    assert.equal(outside.isError, true);
    assert.match(outside.content[0].text, /^Ungültiger Pfad/);
  });

  it('keeps the server responsive during a long check', async function () {
    var longestPause = 0;
    var lastTick = Date.now();
    var ticker = setInterval(function () {
      longestPause = Math.max(longestPause, Date.now() - lastTick);
      lastTick = Date.now();
    }, 10);

    var result = await externalClient.callTool({ name: 'docsvault_check', arguments: { code: SLOW_CODE } });
    longestPause = Math.max(longestPause, Date.now() - lastTick);
    clearInterval(ticker);

    assert.equal(result.content[0].text, 'Keine Fehler in code.js.');
    assert.ok(longestPause < 200, `event loop paused for ${longestPause}ms`);
  });

  it('stops a check after 5 s and checks again afterwards', async function (testContext) {
    testContext.mock.timers.enable({ apis: ['setTimeout'] });
    var stoppedCall = externalClient.callTool({ name: 'docsvault_check', arguments: { code: SLOW_CODE } });
    for (var turn = 0; turn < 20; turn++) {
      await nextTurn();
    }
    testContext.mock.timers.tick(5000);
    var stopped = await stoppedCall;
    var next = await externalClient.callTool({ name: 'docsvault_check', arguments: { code: 'var a = 1;' } });

    assert.equal(stopped.isError, true);
    assert.equal(stopped.content[0].text, 'Die Prüfung brauchte zu lange oder zu viel Speicher und wurde abgebrochen.');
    assert.equal(next.content[0].text, 'Keine Fehler in code.js.');
  });

  it('takes at most 200000 characters of code', async function () {
    var result = await externalClient.callTool({ name: 'docsvault_check', arguments: { code: 'x'.repeat(200001) } });

    assert.equal(result.isError, true);
    assert.match(result.content[0].text, /200000/);
  });

  it('reports missing typings as a tool error', async function () {
    delete process.env.TYPINGS_DIR;
    try {
      var result = await externalClient.callTool({ name: 'docsvault_check', arguments: { code: 'var a = 1;' } });

      assert.equal(result.isError, true);
      assert.equal(result.content[0].text, 'Keine DOCUMENTS Typings eingebunden. TYPINGS_DIR fehlt, existiert nicht oder enthält keine .d.ts Dateien.');
    } finally {
      process.env.TYPINGS_DIR = FIXTURE_TYPINGS;
    }
  });
});

async function connectClient(server) {
  var client = new Client({ name: 'check-test', version: '1.0.0' });
  var transports = InMemoryTransport.createLinkedPair();
  await server.connect(transports[1]);
  await client.connect(transports[0]);
  return client;
}

function findTool(tools, name) {
  for (var toolIndex = 0; toolIndex < tools.length; toolIndex++) {
    if (tools[toolIndex].name === name) {
      return tools[toolIndex];
    }
  }

  return null;
}

function restoreTypingsDir(typingsDir) {
  if (typingsDir === undefined) {
    delete process.env.TYPINGS_DIR;
    return;
  }

  process.env.TYPINGS_DIR = typingsDir;
}
