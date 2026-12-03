import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, rmSync, utimesSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, describe, it } from 'node:test';
import { WebSocket } from 'ws';
import { readBurnRate } from '../../src/chat/codexUsage.js';
import { fakeBridge } from '../helpers/fake-bridge.js';
import { startTestServer } from '../helpers/test-server.js';
import { waitForType } from '../helpers/websocket.js';

var RATE_LIMITS = {
  limit_id: 'codex',
  primary: { used_percent: 28, window_minutes: 300, resets_at: 1782416513 },
  secondary: { used_percent: 5, window_minutes: 10080, resets_at: 1783003313 },
  plan_type: 'team',
};

describe('codex-usage readBurnRate', function () {
  var home;

  before(function () {
    home = mkdtempSync(join(tmpdir(), 'codex-home-'));
    process.env.CODEX_HOME = home;
    writeRollout(home, RATE_LIMITS);
  });

  after(function () {
    delete process.env.CODEX_HOME;
    rmSync(home, { recursive: true, force: true });
  });

  it('reads primary and secondary from the rollout', async function () {
    var burnRate = await readBurnRate({ force: true });

    assert.ok(burnRate, 'burn rate should return data');
    assert.equal(burnRate.primary.usedPercent, 28);
    assert.equal(burnRate.primary.remainingPercent, 72);
    assert.equal(burnRate.primary.windowMinutes, 300);
    assert.equal(burnRate.secondary.remainingPercent, 95);
    assert.equal(burnRate.planType, 'team');
  });

  it('binds to the window with the least remaining quota', async function () {
    var burnRate = await readBurnRate({ force: true });

    assert.equal(burnRate.binding.remainingPercent, 72);
    assert.equal(burnRate.binding.windowMinutes, 300);
  });

  it('returns null without a rollout', async function () {
    var emptyHome = mkdtempSync(join(tmpdir(), 'codex-empty-'));
    process.env.CODEX_HOME = emptyHome;
    try {
      var burnRate = await readBurnRate({ force: true });
      assert.equal(burnRate, null);
    } finally {
      process.env.CODEX_HOME = home;
      rmSync(emptyHome, { recursive: true, force: true });
    }
  });

  it('falls back to the next older file when the newest has no quota', async function () {
    var fallbackHome = mkdtempSync(join(tmpdir(), 'codex-fallback-'));
    var dayDir = join(fallbackHome, 'sessions', '2026', '06', '25');
    mkdirSync(dayDir, { recursive: true });

    var olderRollout = join(dayDir, 'rollout-2026-06-25T09-00-00-old.jsonl');
    writeFileSync(olderRollout, JSON.stringify({
      type: 'event_msg',
      payload: { type: 'token_count', info: null, rate_limits: RATE_LIMITS },
    }) + '\n');
    var freshRollout = join(dayDir, 'rollout-2026-06-25T11-00-00-fresh.jsonl');
    writeFileSync(freshRollout, JSON.stringify({ type: 'session_meta', payload: { id: 'x' } }) + '\n');
    utimesSync(olderRollout, new Date(1000000), new Date(1000000));
    utimesSync(freshRollout, new Date(2000000), new Date(2000000));

    process.env.CODEX_HOME = fallbackHome;
    try {
      var burnRate = await readBurnRate({ force: true });
      assert.ok(burnRate, 'fallback should return the quota from the older file');
      assert.equal(burnRate.binding.remainingPercent, 72);
    } finally {
      process.env.CODEX_HOME = home;
      rmSync(fallbackHome, { recursive: true, force: true });
    }
  });
});

describe('Server burn_rate push', function () {
  var home;
  var testServer;

  before(async function () {
    home = mkdtempSync(join(tmpdir(), 'codex-home-srv-'));
    writeRollout(home, RATE_LIMITS);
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

    assert.equal(burnRate.binding.remainingPercent, 72);
    assert.equal(burnRate.planType, 'team');
  });
});

function writeRollout(home, rateLimits) {
  var dayDir = join(home, 'sessions', '2026', '06', '25');
  mkdirSync(dayDir, { recursive: true });
  var line = JSON.stringify({
    timestamp: '2026-06-25T10:00:00.000Z',
    type: 'event_msg',
    payload: { type: 'token_count', info: null, rate_limits: rateLimits },
  });
  writeFileSync(join(dayDir, 'rollout-2026-06-25T10-00-00-test.jsonl'), line + '\n');
}
