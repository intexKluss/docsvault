import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, beforeEach, describe, it } from 'node:test';
import { constants, deflateRawSync } from 'node:zlib';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { createMcpServer } from '../../src/mcp/mcpHandler.js';

describe('workspace tools', function () {
  var workDir;
  var workspaceDir;
  var changes = [];
  var client;

  before(async function () {
    workDir = mkdtempSync(join(tmpdir(), 'docsvault-tools-'));
    workspaceDir = join(workDir, 'files');
    var chat = {
      id: 'chat-1',
      workspaceDir,
      notifyFileChange: function (change) {
        changes.push(change);
      },
    };
    client = new Client({ name: 'workspace-test', version: '1.0.0' });
    var transports = InMemoryTransport.createLinkedPair();
    await createMcpServer([], chat).connect(transports[1]);
    await client.connect(transports[0]);
  });

  beforeEach(function () {
    rmSync(workspaceDir, { recursive: true, force: true });
    mkdirSync(workspaceDir);
    writeFileSync(join(workDir, 'secret.txt'), 'geheim');
    changes.length = 0;
  });

  after(async function () {
    await client.close();
    rmSync(workDir, { recursive: true, force: true });
  });

  it('offers the four workspace tools with honest annotations', async function () {
    var tools = (await client.listTools()).tools;
    var annotations = {};
    for (var toolIndex = 0; toolIndex < tools.length; toolIndex++) {
      annotations[tools[toolIndex].name] = tools[toolIndex].annotations;
    }

    assert.deepEqual(Object.keys(annotations).sort(), ['docsvault_check', 'docsvault_skill', 'workspace_delete', 'workspace_list', 'workspace_read', 'workspace_write']);
    assert.deepEqual(annotations.workspace_list, { readOnlyHint: true, openWorldHint: false });
    assert.deepEqual(annotations.workspace_read, { readOnlyHint: true, openWorldHint: false });
    assert.deepEqual(annotations.workspace_write, { readOnlyHint: false, destructiveHint: true, openWorldHint: false });
    assert.deepEqual(annotations.workspace_delete, { readOnlyHint: false, destructiveHint: true, openWorldHint: false });
  });

  describe('workspace_list', function () {
    it('says when the folder is empty', async function () {
      assert.equal(await callText('workspace_list', {}), 'Der Arbeitsordner ist leer.');
    });

    it('lists every file with its size and the used space', async function () {
      writeFileSync(join(workspaceDir, 'a.js'), 'var a = 1;\n');
      mkdirSync(join(workspaceDir, 'sub'));
      writeFileSync(join(workspaceDir, 'sub', 'b.txt'), Buffer.alloc(1536, 0x61));

      assert.equal(await callText('workspace_list', {}), 'a.js  11 Bytes\nsub/b.txt  1,5 KB\n1,5 KB von 50 MB belegt');
    });
  });

  describe('workspace_read', function () {
    it('returns text unchanged', async function () {
      writeFileSync(join(workspaceDir, 'a.js'), 'eins\r\nzwei\n');

      assert.equal(await callText('workspace_read', { path: 'a.js' }), 'eins\r\nzwei\n');
    });

    it('reads a window of lines with offset and limit', async function () {
      writeFileSync(join(workspaceDir, 'a.txt'), 'eins\nzwei\ndrei\nvier\n');

      assert.equal(await callText('workspace_read', { path: 'a.txt', offset: 2, limit: 2 }), 'zwei\ndrei');
      assert.equal(await callText('workspace_read', { path: 'a.txt', offset: 3 }), 'drei\nvier\n');
    });

    it('takes a limit beyond 5000 lines instead of rejecting the call', async function () {
      writeFileSync(join(workspaceDir, 'a.txt'), 'eins\nzwei\n');

      assert.equal(await callText('workspace_read', { path: 'a.txt', limit: 20000 }), 'eins\nzwei\n');
    });

    it('clamps offset and limit below 1 and cuts fractions instead of rejecting the call', async function () {
      writeFileSync(join(workspaceDir, 'a.txt'), 'eins\nzwei\ndrei\n');

      assert.equal(await callText('workspace_read', { path: 'a.txt', offset: 0, limit: 0 }), 'eins');
      assert.equal(await callText('workspace_read', { path: 'a.txt', offset: -3, limit: -1 }), 'eins');
      assert.equal(await callText('workspace_read', { path: 'a.txt', offset: 2.7, limit: 1.9 }), 'zwei');
    });

    it('cuts long files at a line and names the line to go on with', async function () {
      writeFileSync(join(workspaceDir, 'long.txt'), ('x'.repeat(49) + '\n').repeat(1999) + 'x'.repeat(49));

      var text = await callText('workspace_read', { path: 'long.txt' });
      var next = await callText('workspace_read', { path: 'long.txt', offset: 1201 });

      assert.ok(text.endsWith('x\n[Gekürzt bei Zeile 1201 von 2000, mit offset weiterlesen]'));
      assert.equal(text.length, 1200 * 50 - 1 + '\n[Gekürzt bei Zeile 1201 von 2000, mit offset weiterlesen]'.length);
      assert.equal(next.split('\n').length, 800);
    });

    it('says honestly that a single line is longer than the limit', async function () {
      writeFileSync(join(workspaceDir, 'min.js'), 'y'.repeat(70000) + '\nzwei');
      writeFileSync(join(workspaceDir, 'ende.js'), 'eins\n' + 'y'.repeat(70000));

      var text = await callText('workspace_read', { path: 'min.js' });
      var next = await callText('workspace_read', { path: 'min.js', offset: 2 });
      var last = await callText('workspace_read', { path: 'ende.js', offset: 2 });

      assert.equal(text, 'y'.repeat(60000) + '\n[Zeile 1 ist länger als 60.000 Zeichen und wurde gekürzt, mit offset 2 weiterlesen]');
      assert.equal(next, 'zwei');
      assert.equal(last, 'y'.repeat(60000) + '\n[Zeile 2 ist länger als 60.000 Zeichen und wurde gekürzt]');
    });

    it('cuts before a long line that follows short ones', async function () {
      writeFileSync(join(workspaceDir, 'mix.js'), 'eins\nzwei\n' + 'y'.repeat(70000));

      assert.equal(await callText('workspace_read', { path: 'mix.js' }), 'eins\nzwei\n[Gekürzt bei Zeile 3 von 3, mit offset weiterlesen]');
    });

    it('says when the offset lies behind the end', async function () {
      writeFileSync(join(workspaceDir, 'a.txt'), 'eins\nzwei');
      writeFileSync(join(workspaceDir, 'b.txt'), 'eins');

      assert.deepEqual(await callTool('workspace_read', { path: 'a.txt', offset: 3 }), { isError: true, text: 'Die Datei hat nur 2 Zeilen.' });
      assert.deepEqual(await callTool('workspace_read', { path: 'b.txt', offset: 2 }), { isError: true, text: 'Die Datei hat nur eine Zeile.' });
    });

    it('reads pdfs page by page', async function () {
      writeFileSync(join(workspaceDir, 'bericht.pdf'), createPdf(['Erste Seite mit Text.', 'Zweite Seite mit Text.']));

      assert.equal(await callText('workspace_read', { path: 'bericht.pdf' }), '--- Seite 1 ---\nErste Seite mit Text.\n\n--- Seite 2 ---\nZweite Seite mit Text.');
    });

    it('stops reading a long pdf once the answer is full', async function () {
      var pageTexts = [];
      for (var pageIndex = 0; pageIndex < 600; pageIndex++) {
        pageTexts.push('Text '.repeat(400));
      }
      writeFileSync(join(workspaceDir, 'lang.pdf'), createPdf(pageTexts));

      var text = await callText('workspace_read', { path: 'lang.pdf' });

      assert.match(text, /\n\[Gekürzt bei Zeile \d+, mit offset weiterlesen\]$/);
    });

    it('reads at most 500 pages without holding the server', async function () {
      var pageTexts = [];
      for (var pageIndex = 1; pageIndex <= 3000; pageIndex++) {
        pageTexts.push(`Seite ${pageIndex}`);
      }
      writeFileSync(join(workspaceDir, 'viele.pdf'), createPdf(pageTexts));
      var longestPause = 0;
      var lastTick = Date.now();
      var ticker = setInterval(function () {
        longestPause = Math.max(longestPause, Date.now() - lastTick);
        lastTick = Date.now();
      }, 10);

      var text = await callText('workspace_read', { path: 'viele.pdf', offset: 1501 });
      longestPause = Math.max(longestPause, Date.now() - lastTick);
      clearInterval(ticker);

      assert.equal(text, '--- Ab Seite 501 nicht gelesen, das PDF hat 3000 Seiten ---');
      assert.ok(longestPause < 200, `event loop paused for ${longestPause}ms`);
    });

    it('logs why a pdf is not readable', async function (testContext) {
      var warn = testContext.mock.method(console, 'warn', function () {});
      writeFileSync(join(workspaceDir, 'kaputt.pdf'), 'kein pdf');

      await callTool('workspace_read', { path: 'kaputt.pdf' });

      assert.equal(warn.mock.callCount(), 1);
      assert.match(warn.mock.calls[0].arguments[0], /^\[workspace\] chat-1 kaputt\.pdf pdf not readable: \S/);
    });

    it('stops a pdf that unpacks into too much memory', async function () {
      writeFileSync(join(workspaceDir, 'bombe.pdf'), createInflatingPdf(1024));

      assert.deepEqual(await callTool('workspace_read', { path: 'bombe.pdf' }), { isError: true, text: 'Das PDF ist nicht lesbar.' });
    });

    it('refuses images, binaries, broken pdfs and missing files', async function () {
      writeFileSync(join(workspaceDir, 'bild.png'), Buffer.from([0x89, 0x50, 0x4e, 0x47]));
      writeFileSync(join(workspaceDir, 'daten.bin'), Buffer.from([0x00, 0x01, 0x02]));
      writeFileSync(join(workspaceDir, 'kaputt.pdf'), 'kein pdf');

      assert.deepEqual(await callTool('workspace_read', { path: 'bild.png' }), { isError: true, text: 'Bilder sehe ich nur, wenn der Nutzer sie an eine Nachricht anhängt.' });
      assert.deepEqual(await callTool('workspace_read', { path: 'daten.bin' }), { isError: true, text: 'Binärdatei, nicht lesbar.' });
      assert.deepEqual(await callTool('workspace_read', { path: 'kaputt.pdf' }), { isError: true, text: 'Das PDF ist nicht lesbar.' });
      assert.deepEqual(await callTool('workspace_read', { path: 'fehlt.txt' }), { isError: true, text: 'Datei nicht gefunden: fehlt.txt' });
    });

    it('stays inside the workspace', async function () {
      var result = await callTool('workspace_read', { path: '../secret.txt' });

      assert.equal(result.isError, true);
      assert.match(result.text, /^Ungültiger Pfad/);
    });
  });

  describe('workspace_write', function () {
    it('creates a file and reports the change', async function () {
      assert.equal(await callText('workspace_write', { path: 'neu/a.js', content: 'var ä = 1;\n' }), 'Gespeichert: neu/a.js (neu, 12 Bytes)');
      assert.equal(readFileSync(join(workspaceDir, 'neu', 'a.js'), 'utf8'), 'var ä = 1;\n');
      assert.equal(changes.length, 1);
      assert.equal(changes[0].path, 'neu/a.js');
      assert.equal(changes[0].kind, 'created');
    });

    it('overwrites a file and counts the changed lines', async function () {
      writeFileSync(join(workspaceDir, 'a.js'), 'eins\nzwei\n');

      assert.equal(await callText('workspace_write', { path: 'a.js', content: 'eins\nZWEI\ndrei\n' }), 'Gespeichert: a.js (+2 −1 Zeilen)');
      assert.equal(changes[0].kind, 'updated');
      assert.deepEqual([changes[0].diff.additions, changes[0].diff.deletions], [2, 1]);
    });

    it('names only the size when a binary file becomes text', async function () {
      writeFileSync(join(workspaceDir, 'a.bin'), Buffer.from([0x00, 0x01]));

      assert.equal(await callText('workspace_write', { path: 'a.bin', content: 'text' }), 'Gespeichert: a.bin (4 Bytes)');
    });

    it('rejects paths outside the workspace without notifying', async function () {
      var result = await callTool('workspace_write', { path: '../secret.txt', content: 'überschrieben' });

      assert.equal(result.isError, true);
      assert.equal(readFileSync(join(workDir, 'secret.txt'), 'utf8'), 'geheim');
      assert.deepEqual(changes, []);
    });
  });

  describe('workspace_delete', function () {
    it('deletes a file and reports the change', async function () {
      writeFileSync(join(workspaceDir, 'a.js'), 'x');

      assert.equal(await callText('workspace_delete', { path: 'a.js' }), 'Gelöscht: a.js');
      assert.equal(existsSync(join(workspaceDir, 'a.js')), false);
      assert.deepEqual(changes, [{ path: 'a.js', kind: 'deleted', size: 0, diff: null }]);
    });

    it('reports a missing file without notifying', async function () {
      assert.deepEqual(await callTool('workspace_delete', { path: 'fehlt.js' }), { isError: true, text: 'Datei nicht gefunden: fehlt.js' });
      assert.deepEqual(changes, []);
    });
  });

  async function callTool(name, args) {
    var result = await client.callTool({ name, arguments: args });
    return { isError: result.isError, text: result.content[0].text };
  }

  async function callText(name, args) {
    var result = await callTool(name, args);
    assert.equal(result.isError, undefined, result.text);
    return result.text;
  }
});

function createPdf(pageTexts) {
  var objects = ['<< /Type /Catalog /Pages 2 0 R >>'];
  var kids = '';
  for (var pageIndex = 0; pageIndex < pageTexts.length; pageIndex++) {
    kids += `${4 + pageIndex * 2} 0 R `;
  }
  objects.push(`<< /Type /Pages /Kids [${kids}] /Count ${pageTexts.length} >>`);
  objects.push('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>');
  for (var textIndex = 0; textIndex < pageTexts.length; textIndex++) {
    var stream = `BT /F1 6 Tf 20 720 Td (${pageTexts[textIndex]}) Tj ET`;
    objects.push(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 3 0 R >> >> /Contents ${5 + textIndex * 2} 0 R >>`);
    objects.push(`<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`);
  }

  var pdf = '%PDF-1.4\n';
  var offsets = [];
  for (var objectIndex = 0; objectIndex < objects.length; objectIndex++) {
    offsets.push(pdf.length);
    pdf += `${objectIndex + 1} 0 obj\n${objects[objectIndex]}\nendobj\n`;
  }
  var xrefOffset = pdf.length;
  pdf += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  for (var offsetIndex = 0; offsetIndex < offsets.length; offsetIndex++) {
    pdf += `${String(offsets[offsetIndex]).padStart(10, '0')} 00000 n \n`;
  }
  pdf += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xrefOffset}\n%%EOF`;
  return pdf;
}

function createInflatingPdf(megabytes) {
  var zeroBlock = deflateRawSync(Buffer.alloc(1024 * 1024), { finishFlush: constants.Z_FULL_FLUSH });
  var streamParts = [Buffer.from([0x78, 0x9c])];
  for (var blockIndex = 0; blockIndex < megabytes; blockIndex++) {
    streamParts.push(zeroBlock);
  }
  streamParts.push(Buffer.from([0x03, 0x00]));
  var stream = Buffer.concat(streamParts);

  var head = '%PDF-1.4\n';
  var offsets = [head.length];
  head += '1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n';
  offsets.push(head.length);
  head += '2 0 obj\n<< /Type /Pages /Kids [3 0 R] /Count 1 >>\nendobj\n';
  offsets.push(head.length);
  head += '3 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents 4 0 R >>\nendobj\n';
  offsets.push(head.length);
  head += `4 0 obj\n<< /Length ${stream.length} /Filter /FlateDecode >>\nstream\n`;
  var tail = '\nendstream\nendobj\n';
  var xrefOffset = head.length + stream.length + tail.length;
  tail += 'xref\n0 5\n0000000000 65535 f \n';
  for (var offsetIndex = 0; offsetIndex < offsets.length; offsetIndex++) {
    tail += `${String(offsets[offsetIndex]).padStart(10, '0')} 00000 n \n`;
  }
  tail += `trailer\n<< /Size 5 /Root 1 0 R >>\nstartxref\n${xrefOffset}\n%%EOF`;
  return Buffer.concat([Buffer.from(head), stream, Buffer.from(tail)]);
}
