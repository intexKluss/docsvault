import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, rmSync, utimesSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { WebSocket } from 'ws';
import { readBurnRate } from '../src/codex-usage.js';
import { createServer } from '../src/server.js';
import { createTempVaultsRoot } from './helpers/temp-vault.js';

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

  it('liest primary + secondary aus dem rollout', async function () {
    var burnRate = await readBurnRate({ force: true });

    assert.ok(burnRate, 'burn-rate sollte daten liefern');
    assert.equal(burnRate.primary.usedPercent, 28);
    assert.equal(burnRate.primary.remainingPercent, 72);
    assert.equal(burnRate.primary.windowMinutes, 300);
    assert.equal(burnRate.secondary.remainingPercent, 95);
    assert.equal(burnRate.planType, 'team');
  });

  it('binding = das fenster mit dem wenigsten rest', async function () {
    var burnRate = await readBurnRate({ force: true });

    assert.equal(burnRate.binding.remainingPercent, 72);
    assert.equal(burnRate.binding.windowMinutes, 300);
  });

  it('liefert null wenn kein rollout da ist', async function () {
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

  it('fällt auf die nächstältere datei zurück wenn die neueste keine quote hat', async function () {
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
      assert.ok(burnRate, 'fallback sollte die quote aus der älteren datei liefern');
      assert.equal(burnRate.binding.remainingPercent, 72);
    } finally {
      process.env.CODEX_HOME = home;
      rmSync(fallbackHome, { recursive: true, force: true });
    }
  });
});

describe('Server burn_rate push', function () {
  var server;
  var port;
  var home;
  var vaults;

  before(async function () {
    home = mkdtempSync(join(tmpdir(), 'codex-home-srv-'));
    writeRollout(home, RATE_LIMITS);
    vaults = createTempVaultsRoot({
      otris: {
        meta: { name: 'otris', description: 'Test', toolPrefix: 'otris' },
        files: { 'howtos/x.md': '# X\n\ninhalt' },
      },
    });
    process.env.CODEX_HOME = home;
    delete process.env.BRIDGE;
    process.env.ALLOW_NO_ORIGIN = 'true';
    process.env.VAULTS_ROOT = vaults.root;

    var result = await createServer({ port: 0, bridge: createFakeBridge() });
    server = result.server;
    port = result.port;
  });

  after(function () {
    delete process.env.CODEX_HOME;
    delete process.env.BRIDGE;
    delete process.env.ALLOW_NO_ORIGIN;
    delete process.env.VAULTS_ROOT;
    vaults.cleanup();
    rmSync(home, { recursive: true, force: true });
    server.close();
    setTimeout(function () {
      process.exit(0);
    }, 500);
  });

  it('sendet ein burn_rate-event nach session_ready', async function () {
    var ws = new WebSocket(`ws://127.0.0.1:${port}`);
    var burnRate = await new Promise(function (resolve, reject) {
      var timer = setTimeout(function () {
        reject(new Error('kein burn_rate event empfangen'));
      }, 4000);
      ws.on('message', function (data) {
        var msg = JSON.parse(data.toString());
        if (msg.type === 'burn_rate') {
          clearTimeout(timer);
          resolve(msg);
        }
      });
      ws.on('error', reject);
    });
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

function createFakeBridge() {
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
