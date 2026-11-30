import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { WebSocket } from 'ws';
import { createServer } from '../src/server.js';
import { createTempVaultsRoot } from './helpers/temp-vault.js';

describe('Server bug report', () => {
  var server;
  var port;
  var vaults;
  var reportsDir;
  var reportsFile;

  before(async () => {
    reportsDir = mkdtempSync(join(tmpdir(), 'reports-'));
    reportsFile = join(reportsDir, 'reports.json');
    vaults = createTempVaultsRoot({
      otris: { meta: { name: 'otris', description: 'Test', toolPrefix: 'otris' }, files: { 'howtos/x.md': '# X\n\ninhalt' } },
    });
    process.env.ALLOW_NO_ORIGIN = 'true';
    process.env.VAULTS_ROOT = vaults.root;
    process.env.REPORTS_PATH = reportsFile;
    var result = await createServer({ port: 0, bridge: fakeBridge() });
    server = result.server;
    port = result.port;
  });

  after(() => {
    delete process.env.ALLOW_NO_ORIGIN;
    delete process.env.VAULTS_ROOT;
    delete process.env.REPORTS_PATH;
    vaults.cleanup();
    rmSync(reportsDir, { recursive: true, force: true });
    server.close();
    setTimeout(() => process.exit(0), 500);
  });

  it('speichert report mit ISO-timestamp und lesbarer localTime', async () => {
    var ws = new WebSocket(`ws://127.0.0.1:${port}`);
    await new Promise((resolve, reject) => {
      ws.on('open', resolve);
      ws.on('error', reject);
    });

    var saved = new Promise((resolve, reject) => {
      var timer = setTimeout(() => reject(new Error('kein report_saved empfangen')), 4000);
      ws.on('message', (data) => {
        var message = JSON.parse(data.toString());
        if (message.type === 'report_saved') {
          clearTimeout(timer);
          resolve();
        }
      });
    });

    ws.send(JSON.stringify({
      type: 'report',
      description: 'test bug',
      chatContext: [
        { role: 'user', text: 'frage' },
        { role: 'assistant', text: 'antwort' },
      ],
      clientLog: [],
    }));

    await saved;
    ws.close();

    var lines = readFileSync(reportsFile, 'utf8').trim().split('\n');
    var report = JSON.parse(lines[lines.length - 1]);

    assert.ok(report.timestamp, 'ISO timestamp vorhanden');
    assert.ok(report.localTime && /\d{2}\.\d{2}\.\d{4}/.test(report.localTime), 'lesbares deutsches datum');
    assert.equal(report.chatContext.length, 2);
    assert.equal(report.chatContext[0].role, 'user');
    assert.equal(report.chatContext[1].role, 'assistant');
  });
});

function fakeBridge() {
  return {
    async createSession(toolPrefix) {
      var ready = false;
      return {
        toolPrefix,
        get ready() {
          return ready;
        },
        get destroyed() {
          return false;
        },
        async warmUp() {
          ready = true;
        },
        async *send() {
          yield { type: 'chunk', content: 'ok' };
          yield { type: 'done' };
        },
        async destroy() {},
      };
    },
  };
}
