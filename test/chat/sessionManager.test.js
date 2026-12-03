import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { afterEach, beforeEach, describe, it } from 'node:test';
import { SessionManager } from '../../src/chat/sessionManager.js';
import { fakeBridge } from '../helpers/fake-bridge.js';

var TEST_CONFIG = { maxSessions: 3, rateLimitPerMin: 5, maxMessageLength: 100 };
var RACE_CONFIG = { maxSessions: 5, rateLimitPerMin: 100, maxMessageLength: 100 };

describe('SessionManager', function () {
  var bridge;
  var manager;

  beforeEach(function () {
    bridge = fakeBridge();
    manager = new SessionManager(bridge, TEST_CONFIG);
  });

  afterEach(async function () {
    await manager.shutdown();
  });

  describe('createAndWarmUp', function () {
    it('creates a session and warms it up', async function () {
      var session = await manager.createAndWarmUp('client-1');
      assert.ok(session);
      assert.equal(session.ready, true);
      assert.equal(manager.sessionCount, 1);
    });

    it('rejects when maxSessions reached', async function () {
      await manager.createAndWarmUp('c1');
      await manager.createAndWarmUp('c2');
      await manager.createAndWarmUp('c3');
      await assert.rejects(manager.createAndWarmUp('c4'), { message: 'Max sessions reached' });
    });

    it('cleans up on warmUp failure', async function (testContext) {
      var failingManager = createManager(testContext, fakeBridge('warmup failed'), TEST_CONFIG);
      await assert.rejects(failingManager.createAndWarmUp('fail-client'), { message: 'warmup failed' });
      assert.equal(failingManager.sessionCount, 0);
    });
  });

  describe('vault scoping', function () {
    it('passes the toolPrefix to the bridge', async function () {
      var session = await manager.createAndWarmUp('c1', 'otris');
      assert.equal(bridge.toolPrefixes[0], 'otris');
      assert.equal(session.toolPrefix, 'otris');
    });

    it('passes no toolPrefix when none is given', async function () {
      await manager.createAndWarmUp('c1');
      assert.equal(bridge.toolPrefixes[0], undefined);
    });
  });

  describe('getSession', function () {
    it('returns session after warmup', async function () {
      await manager.createAndWarmUp('client-1');
      var session = manager.getSession('client-1');
      assert.ok(session);
      assert.equal(session.ready, true);
    });

    it('returns null for unknown client', function () {
      assert.equal(manager.getSession('unknown'), null);
    });
  });

  describe('removeSession', function () {
    it('removes and destroys session', async function () {
      await manager.createAndWarmUp('client-1');
      assert.equal(manager.sessionCount, 1);
      await manager.removeSession('client-1');
      assert.equal(manager.sessionCount, 0);
    });

    it('handles removing non-existent session', async function () {
      await manager.removeSession('nonexistent');
      assert.equal(manager.sessionCount, 0);
    });
  });

  describe('validateMessage', function () {
    it('accepts valid string', function () {
      assert.doesNotThrow(function () {
        manager.validateMessage('hello');
      });
    });

    it('rejects null', function () {
      assert.throws(function () {
        manager.validateMessage(null);
      }, { message: /leer/i });
    });

    it('rejects undefined', function () {
      assert.throws(function () {
        manager.validateMessage(undefined);
      }, { message: /leer/i });
    });

    it('rejects non-string', function () {
      assert.throws(function () {
        manager.validateMessage(42);
      }, { message: /string/i });
      assert.throws(function () {
        manager.validateMessage({});
      }, { message: /string/i });
    });

    it('rejects empty string', function () {
      assert.throws(function () {
        manager.validateMessage('   ');
      }, { message: /leer/i });
    });

    it('rejects too long message', function () {
      assert.throws(function () {
        manager.validateMessage('a'.repeat(101));
      }, { message: /zu lang/i });
    });

    it('accepts message at exact limit', function () {
      assert.doesNotThrow(function () {
        manager.validateMessage('a'.repeat(100));
      });
    });
  });

  describe('checkRateLimit', function () {
    it('allows up to limit', function () {
      for (var attempt = 0; attempt < 5; attempt++) {
        assert.doesNotThrow(function () {
          manager.checkRateLimit('192.168.1.1');
        });
      }
    });

    it('blocks after limit exceeded', function () {
      for (var attempt = 0; attempt < 5; attempt++) {
        manager.checkRateLimit('192.168.1.1');
      }
      assert.throws(function () {
        manager.checkRateLimit('192.168.1.1');
      }, { message: /zu schnell/i });
    });

    it('tracks IPs independently', function () {
      for (var attempt = 0; attempt < 5; attempt++) {
        manager.checkRateLimit('192.168.1.1');
      }
      assert.doesNotThrow(function () {
        manager.checkRateLimit('192.168.1.2');
      });
    });
  });

  describe('shutdown', function () {
    it('removes all sessions', async function () {
      await manager.createAndWarmUp('s1');
      await manager.createAndWarmUp('s2');
      await manager.createAndWarmUp('s3');
      assert.equal(manager.sessionCount, 3);
      await manager.shutdown();
      assert.equal(manager.sessionCount, 0);
    });
  });

  describe('vault-switch ownership guard', function () {
    it('does not clobber the selected session with a late-resolving build', async function (testContext) {
      var controlledBridge = controllableBridge();
      var controlledManager = createManager(testContext, controlledBridge, RACE_CONFIG);

      var buildA = controlledManager.createAndWarmUp('c', 'vaultA');
      var sessionA = await controlledBridge.waitForStart(0);

      await controlledManager.removeSession('c');
      var buildB = controlledManager.createAndWarmUp('c', 'vaultB');
      var sessionB = await controlledBridge.waitForStart(1);

      sessionB.release();
      await buildB;

      sessionA.release();
      await assert.rejects(buildA);

      var current = controlledManager.getSessionRaw('c');
      assert.equal(current, sessionB, 'selected vault B must still own the slot');
      assert.equal(current.toolPrefix, 'vaultB');
      assert.equal(sessionA.destroyed, true, 'orphaned session A must be destroyed');
    });
  });

  describe('removeSession abort', function () {
    it('aborts a build that is still in the createSession phase', async function (testContext) {
      var controlledBridge = controllableBridge({ gateCreate: true });
      var controlledManager = createManager(testContext, controlledBridge, RACE_CONFIG);

      var build = controlledManager.createAndWarmUp('c', 'vaultA');
      assert.equal(controlledManager.sessionCount, 1);

      await controlledManager.removeSession('c');
      assert.equal(controlledManager.sessionCount, 0);

      controlledBridge.releaseCreate();
      await assert.rejects(build, { message: 'Session superseded' });
      assert.equal(controlledManager.sessionCount, 0);
      assert.equal(controlledBridge.created[0].destroyed, true, 'orphaned session must be destroyed');
    });

    it('does not leak a session when removeSession races a warming-up build', async function (testContext) {
      var controlledBridge = controllableBridge();
      var controlledManager = createManager(testContext, controlledBridge, RACE_CONFIG);

      var build = controlledManager.createAndWarmUp('c', 'vaultA');
      var sessionA = await controlledBridge.waitForStart(0);

      await controlledManager.removeSession('c');
      assert.equal(controlledManager.sessionCount, 0);
      assert.equal(sessionA.destroyed, true);

      sessionA.release();
      await assert.rejects(build);
      assert.equal(controlledManager.sessionCount, 0);
    });
  });

  describe('rate-limit reset window', function () {
    it('resets the counter after the window expires', function (testContext) {
      var realNow = Date.now;
      var fakeNow = 1_000_000;
      Date.now = function () {
        return fakeNow;
      };
      var limitedManager = createManager(testContext, fakeBridge(), { ...TEST_CONFIG, rateLimitPerMin: 2 });
      try {
        limitedManager.checkRateLimit('ip');
        limitedManager.checkRateLimit('ip');
        assert.throws(function () {
          limitedManager.checkRateLimit('ip');
        }, { message: /zu schnell/i });

        fakeNow += 60001;
        assert.doesNotThrow(function () {
          limitedManager.checkRateLimit('ip');
        });
      } finally {
        Date.now = realNow;
      }
    });
  });

  describe('cleanup interval', function () {
    it('does not keep the process alive without shutdown', function () {
      var moduleUrl = new URL('../../src/chat/sessionManager.js', import.meta.url).href;
      var result = spawnSync(process.execPath, [
        '--input-type=module',
        '--eval',
        `import { SessionManager } from '${moduleUrl}'; new SessionManager(null, {});`,
      ], { timeout: 5000 });

      assert.equal(result.status, 0);
    });
  });
});

function createManager(testContext, bridge, config) {
  var sessionManager = new SessionManager(bridge, config);
  testContext.after(function () {
    return sessionManager.shutdown();
  });
  return sessionManager;
}

function controllableBridge(options = {}) {
  var created = [];
  var releaseCreateGate;
  var createGate = new Promise(function (resolve) {
    releaseCreateGate = resolve;
  });

  return {
    created,
    async waitForStart(sessionIndex) {
      while (created.length <= sessionIndex) {
        await Promise.resolve();
      }

      await created[sessionIndex].startedPromise;
      return created[sessionIndex];
    },
    releaseCreate() {
      releaseCreateGate();
    },
    async createSession(toolPrefix) {
      if (options.gateCreate) {
        await createGate;
      }

      var releaseWarmUp;
      var warmUpGate = new Promise(function (resolve) {
        releaseWarmUp = resolve;
      });
      var markStarted;
      var startedPromise = new Promise(function (resolve) {
        markStarted = resolve;
      });
      var session = {
        id: `sess-${created.length}`,
        toolPrefix,
        destroyed: false,
        ready: false,
        release: releaseWarmUp,
        startedPromise,
        async warmUp() {
          markStarted();
          await warmUpGate;
          if (this.destroyed) {
            throw new Error('destroyed during warmUp');
          }

          this.ready = true;
        },
        async *send() {},
        async destroy() {
          this.destroyed = true;
        },
      };
      created.push(session);
      return session;
    },
  };
}
