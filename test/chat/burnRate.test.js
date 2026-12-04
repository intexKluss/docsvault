import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, describe, it } from 'node:test';
import { WebSocket } from 'ws';
import { readBurnRate } from '../../src/chat/codexUsage.js';
import { fakeBridge } from '../helpers/fakeBridge.js';
import { startTestServer } from '../helpers/testServer.js';
import { waitForType } from '../helpers/websocket.js';

var RATE_LIMITS = {
  primary: { used_percent: 28, window_minutes: 300, resets_at: 1782416513 },
  secondary: { used_percent: 5, window_minutes: 10080, resets_at: 1783003313 },
};

describe('codex usage readBurnRate', function () {
  var home;

  before(function () {
    home = mkdtempSync(join(tmpdir(), 'codex-home-'));
    process.env.CODEX_HOME = home;
    writeRollout(home, '2026/06/24', 'rollout-2026-06-24T10-00-00-old.jsonl', { primary: { used_percent: 90, window_minutes: 300 } });
    writeRollout(home, '2026/06/25', 'rollout-2026-06-25T09-00-00-early.jsonl', { primary: { used_percent: 80, window_minutes: 300 } });
    writeRollout(home, '2026/06/25', 'rollout-2026-06-25T10-00-00-late.jsonl', RATE_LIMITS);
  });

  after(function () {
    delete process.env.CODEX_HOME;
    rmSync(home, { recursive: true, force: true });
  });

  it('reads only the newest rollout and reports the tighter window', async function () {
    var burnRate = await readBurnRate();

    assert.equal(burnRate.remaining, 72);
    assert.match(burnRate.title, /5h: 72% frei, Reset /);
    assert.match(burnRate.title, /Woche: 95% frei, Reset /);
  });

  it('returns null without any codex session', async function () {
    process.env.CODEX_HOME = join(home, 'missing');
    try {
      assert.equal(await readBurnRate(), null);
    } finally {
      process.env.CODEX_HOME = home;
    }
  });
});

describe('Server burn_rate push', function () {
  var home;
  var testServer;

  before(async function () {
    home = mkdtempSync(join(tmpdir(), 'codex-home-srv-'));
    writeRollout(home, '2026/06/25', 'rollout-2026-06-25T10-00-00-test.jsonl', RATE_LIMITS);
    testServer = await startTestServer({
      otris: {
        meta: { name: 'otris', description: 'Test', toolPrefix: 'otris' },
        files: { 'howtos/x.md': '# X\n\ninhalt' },
      },
    }, fakeBridge(), { CODEX_HOME: home });
  });

  after(function () {
    testServer.close();
    rmSync(home, { recursive: true, force: true });
  });

  it('sends a burn_rate event after session_ready', async function () {
    var ws = new WebSocket(`ws://127.0.0.1:${testServer.port}`);
    var burnRate = await waitForType(ws, ['burn_rate']);
    ws.close();

    assert.equal(burnRate.remaining, 72);
  });
});

function writeRollout(home, day, name, rateLimits) {
  var dayDir = join(home, 'sessions', day);
  mkdirSync(dayDir, { recursive: true });
  var line = JSON.stringify({ type: 'event_msg', payload: { type: 'token_count', rate_limits: rateLimits } });
  writeFileSync(join(dayDir, name), line + '\n');
}
