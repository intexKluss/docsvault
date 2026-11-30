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
    }, fakeBridge(), { REPORTS_PATH: reportsFile, RATE_LIMIT_PER_MIN: '3' });
  });

  after(function () {
    testServer.close();
    rmSync(reportsDir, { recursive: true, force: true });
  });

  async function connect() {
    var ws = new WebSocket(`ws://127.0.0.1:${testServer.port}`);
    await waitForOpen(ws);
    return ws;
  }

  it('stores the report with an ISO timestamp and a readable localTime', async function () {
    var ws = await connect();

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

  it('marks an invalid report as a report error', async function () {
    var ws = await connect();

    var errorWait = waitForType(ws, ['error']);
    ws.send(JSON.stringify({ type: 'report', description: '   ' }));
    var error = await errorWait;
    ws.close();

    assert.equal(error.message, 'Ungültiger Bug-Report.');
    assert.equal(error.source, 'report');
  });

  it('marks a failed save as a report error', async function () {
    var ws = await connect();
    process.env.REPORTS_PATH = reportsDir;
    try {
      var errorWait = waitForType(ws, ['error']);
      ws.send(JSON.stringify({ type: 'report', description: 'test bug' }));
      var error = await errorWait;

      assert.equal(error.message, 'Report konnte nicht gespeichert werden.');
      assert.equal(error.source, 'report');
    } finally {
      process.env.REPORTS_PATH = reportsFile;
      ws.close();
    }
  });

  it('marks the report rate limit as a report error', async function () {
    var ws = await connect();
    var throttleError = null;
    for (var attempt = 0; attempt < 5; attempt++) {
      var answerWait = waitForType(ws, ['report_saved', 'error']);
      ws.send(JSON.stringify({ type: 'report', description: 'test bug' }));
      var answer = await answerWait;
      if (answer.type === 'error') {
        throttleError = answer;
        break;
      }
    }
    ws.close();

    assert.ok(throttleError, 'report spam must hit the rate limit');
    assert.match(throttleError.message, /zu schnell/i);
    assert.equal(throttleError.source, 'report');
  });
});
