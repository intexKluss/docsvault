import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, describe, it } from 'node:test';
import { WebSocket } from 'ws';
import { fakeBridge } from './helpers/fake-bridge.js';
import { startTestServer } from './helpers/test-server.js';
import { waitForOpen, waitForType } from './helpers/websocket.js';

describe('Server bug report', function () {
  var reportsDir;
  var reportsFile;
  var testServer;

  before(async function () {
    reportsDir = mkdtempSync(join(tmpdir(), 'reports-'));
    reportsFile = join(reportsDir, 'reports.json');
    testServer = await startTestServer({
      otris: { meta: { name: 'otris', description: 'Test', toolPrefix: 'otris' }, files: { 'howtos/x.md': '# X\n\ninhalt' } },
    }, fakeBridge(), { REPORTS_PATH: reportsFile });
  });

  after(function () {
    testServer.close();
    rmSync(reportsDir, { recursive: true, force: true });
  });

  it('stores the report with an ISO timestamp and a readable localTime', async function () {
    var ws = new WebSocket(`ws://127.0.0.1:${testServer.port}`);
    await waitForOpen(ws);

    var savedWait = waitForType(ws, ['report_saved']);
    ws.send(JSON.stringify({
      type: 'report',
      description: 'test bug',
      chatContext: [
        { role: 'user', text: 'frage' },
        { role: 'assistant', text: 'antwort' },
      ],
      clientLog: [],
    }));
    await savedWait;
    ws.close();

    var lines = readFileSync(reportsFile, 'utf8').trim().split('\n');
    var report = JSON.parse(lines[lines.length - 1]);

    assert.ok(report.timestamp, 'ISO timestamp present');
    assert.match(report.localTime, /\d{2}\.\d{2}\.\d{4}/, 'readable german date');
    assert.equal(report.chatContext.length, 2);
    assert.equal(report.chatContext[0].role, 'user');
    assert.equal(report.chatContext[1].role, 'assistant');
  });
});
