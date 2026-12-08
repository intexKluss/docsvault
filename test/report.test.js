import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, describe, it } from 'node:test';
import { WebSocket } from 'ws';
import { fakeBridge } from './helpers/fakeBridge.js';
import { startTestServer } from './helpers/testServer.js';
import { waitForOpen, waitForType } from './helpers/websocket.js';

var BROWSER_KEY = 'abcdefghijklmnopqrstuvwxyzABCDEFGHIJ0123-_x';

describe('Server bug report', function () {
  var reportsDir;
  var reportsFile;
  var testServer;

  before(async function () {
    reportsDir = mkdtempSync(join(tmpdir(), 'reports-'));
    reportsFile = join(reportsDir, 'reports.json');
    testServer = await startTestServer({
      otris: { meta: { name: 'otris', description: 'Test', toolPrefix: 'otris' }, files: { 'howtos/x.md': '# X\n\ninhalt' } },
    }, fakeBridge(), { REPORTS_PATH: reportsFile, RATE_LIMIT_PER_MIN: '10' });
  });

  after(function () {
    testServer.close();
    rmSync(reportsDir, { recursive: true, force: true });
  });

  async function connect() {
    var ws = new WebSocket(`ws://127.0.0.1:${testServer.port}`);
    await waitForOpen(ws);
    var welcomeWait = waitForType(ws, ['welcome']);
    ws.send(JSON.stringify({ type: 'hello', protocol: 2, key: BROWSER_KEY }));
    await welcomeWait;
    return ws;
  }

  function readLastReport() {
    var lines = readFileSync(reportsFile, 'utf8').trim().split('\n');
    return JSON.parse(lines[lines.length - 1]);
  }

  it('ignores a report before hello', async function () {
    var ws = new WebSocket(`ws://127.0.0.1:${testServer.port}`);
    await waitForOpen(ws);
    var seenTypes = [];
    ws.on('message', function (rawMessage) {
      seenTypes.push(JSON.parse(rawMessage.toString()).type);
    });
    try {
      var welcomeWait = waitForType(ws, ['welcome']);
      ws.send(JSON.stringify({ type: 'report', description: 'zu früh' }));
      ws.send(JSON.stringify({ type: 'hello', protocol: 2, key: BROWSER_KEY }));
      await welcomeWait;
    } finally {
      ws.close();
    }

    assert.deepEqual(seenTypes, ['welcome']);
  });

  it('stores the chat id and only the log lines of that chat', async function () {
    var ws = await connect();
    try {
      var createdWait = waitForType(ws, ['chat_created']);
      ws.send(JSON.stringify({ type: 'create_chat', requestId: 'r1' }));
      var created = await createdWait;
      console.log(`[chat] ${created.chat.id} report test line`);
      console.log('[chat] other-chat report test line');

      var savedWait = waitForType(ws, ['report_saved']);
      ws.send(JSON.stringify({ type: 'report', description: 'mit chat', chatId: created.chat.id }));
      await savedWait;
    } finally {
      ws.close();
    }

    var report = readLastReport();
    assert.equal(report.chatId, created.chat.id);
    var chatLines = 0;
    for (var lineIndex = 0; lineIndex < report.serverLog.length; lineIndex++) {
      assert.doesNotMatch(report.serverLog[lineIndex].msg, /other-chat/);
      if (report.serverLog[lineIndex].msg.includes(created.chat.id)) {
        chatLines++;
      }
    }
    assert.equal(chatLines, 1);
  });

  it('adds the log lines of the reporting client', async function () {
    var ws = await connect();
    try {
      var firstWait = waitForType(ws, ['report_saved']);
      ws.send(JSON.stringify({ type: 'report', description: 'erster' }));
      await firstWait;
      var clientId = readLastReport().clientId;
      console.error(`[ws] client ${clientId} open_chat failed: EACCES`);
      console.error('[ws] client other-client open_chat failed: EACCES');

      var secondWait = waitForType(ws, ['report_saved']);
      ws.send(JSON.stringify({ type: 'report', description: 'zweiter' }));
      await secondWait;
    } finally {
      ws.close();
    }

    var serverLog = JSON.stringify(readLastReport().serverLog);
    assert.equal(serverLog.includes(`[ws] client ${clientId} open_chat failed: EACCES`), true);
    assert.equal(serverLog.includes('other-client'), false);
  });

  it('ignores a chat id of another key and adds no log lines of other chats', async function () {
    var ws = await connect();
    try {
      console.log('[chat] some-chat line for nobody');
      var savedWait = waitForType(ws, ['report_saved']);
      ws.send(JSON.stringify({ type: 'report', description: 'fremder chat', chatId: 'not-mine' }));
      await savedWait;
    } finally {
      ws.close();
    }

    var report = readLastReport();
    assert.equal(report.chatId, null);
    for (var lineIndex = 0; lineIndex < report.serverLog.length; lineIndex++) {
      assert.match(report.serverLog[lineIndex].msg, /^\[server\]/);
    }
  });

  it('logs no mcp token and keeps every server log line short', async function () {
    var ws = await connect();
    var token = 'a'.repeat(64);
    try {
      console.warn(`[server] mcp failed for http://127.0.0.1:3000/mcp/chat/${token}: connection refused`);
      console.warn('[server] ' + 'x'.repeat(3000));
      var savedWait = waitForType(ws, ['report_saved']);
      ws.send(JSON.stringify({ type: 'report', description: 'token' }));
      await savedWait;
    } finally {
      ws.close();
    }

    var serverLog = readLastReport().serverLog;
    var tokenLine = serverLog[serverLog.length - 2].msg;
    assert.equal(tokenLine, '[server] mcp failed for http://127.0.0.1:3000/mcp/chat/<token>: connection refused');
    assert.equal(serverLog[serverLog.length - 1].msg.length, 500);
    assert.equal(JSON.stringify(serverLog).includes(token), false);
  });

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

    assert.equal(error.message, 'Ungültiger Bugreport.');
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
    for (var attempt = 0; attempt < 10; attempt++) {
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
