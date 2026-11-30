import { describe, it, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { SessionManager } from '../src/session-manager.js';

var MOCK_BRIDGE = {
  async createSession() {
    return {
      id: 'test-id',
      destroyed: false,
      ready: true,
      async warmUp() {},
      async *send() {
        yield { type: 'chunk', content: 'test' };
        yield { type: 'done' };
      },
      async destroy() {
        this.destroyed = true;
      },
    };
  },
};

describe('SessionManager', () => {
  var manager;

  beforeEach(() => {
    manager = new SessionManager(MOCK_BRIDGE, {
      maxSessions: 3,
      rateLimitPerMin: 5,
      maxMessageLength: 100,
    });
  });

  afterEach(async () => {
    await manager.shutdown();
  });

  describe('createAndWarmUp', () => {
    it('creates a session and warms it up', async () => {
      var session = await manager.createAndWarmUp('client-1');
      assert.ok(session);
      assert.equal(session.ready, true);
      assert.equal(manager.sessionCount, 1);
    });

    it('rejects when maxSessions reached', async () => {
      await manager.createAndWarmUp('c1');
      await manager.createAndWarmUp('c2');
      await manager.createAndWarmUp('c3');
      await assert.rejects(
        () => manager.createAndWarmUp('c4'),
        { message: 'Max sessions reached' }
      );
    });

    it('cleans up on warmUp failure', async () => {
      var failingManager = new SessionManager(failingBridge('warmup failed'), {
        maxSessions: 3,
        rateLimitPerMin: 5,
        maxMessageLength: 100,
      });
      await assert.rejects(
        () => failingManager.createAndWarmUp('fail-client'),
        { message: 'warmup failed' }
      );
      assert.equal(failingManager.sessionCount, 0);
      await failingManager.shutdown();
    });
  });

  describe('getSession', () => {
    it('returns session after warmup', async () => {
      await manager.createAndWarmUp('client-1');
      var session = manager.getSession('client-1');
      assert.ok(session);
      assert.equal(session.ready, true);
    });

    it('returns null for unknown client', () => {
      assert.equal(manager.getSession('unknown'), null);
    });
  });

  describe('removeSession', () => {
    it('removes and destroys session', async () => {
      await manager.createAndWarmUp('client-1');
      assert.equal(manager.sessionCount, 1);
      await manager.removeSession('client-1');
      assert.equal(manager.sessionCount, 0);
    });

    it('handles removing non-existent session', async () => {
      await manager.removeSession('nonexistent');
      assert.equal(manager.sessionCount, 0);
    });
  });

  describe('validateMessage', () => {
    it('accepts valid string', () => {
      assert.doesNotThrow(() => manager.validateMessage('hello'));
    });

    it('rejects null', () => {
      assert.throws(
        () => manager.validateMessage(null),
        { message: /leer/i }
      );
    });

    it('rejects undefined', () => {
      assert.throws(
        () => manager.validateMessage(undefined),
        { message: /leer/i }
      );
    });

    it('rejects non-string', () => {
      assert.throws(
        () => manager.validateMessage(42),
        { message: /string/i }
      );
      assert.throws(
        () => manager.validateMessage({}),
        { message: /string/i }
      );
    });

    it('rejects empty string', () => {
      assert.throws(
        () => manager.validateMessage('   '),
        { message: /leer/i }
      );
    });

    it('rejects too long message', () => {
      assert.throws(
        () => manager.validateMessage('a'.repeat(101)),
        { message: /zu lang/i }
      );
    });

    it('accepts message at exact limit', () => {
      assert.doesNotThrow(() => manager.validateMessage('a'.repeat(100)));
    });
  });

  describe('checkRateLimit', () => {
    it('allows up to limit', () => {
      for (var attempt = 0; attempt < 5; attempt++) {
        assert.doesNotThrow(() => manager.checkRateLimit('192.168.1.1'));
      }
    });

    it('blocks after limit exceeded', () => {
      for (var attempt = 0; attempt < 5; attempt++) {
        manager.checkRateLimit('192.168.1.1');
      }
      assert.throws(
        () => manager.checkRateLimit('192.168.1.1'),
        { message: /zu schnell/i }
      );
    });

    it('tracks IPs independently', () => {
      for (var attempt = 0; attempt < 5; attempt++) {
        manager.checkRateLimit('192.168.1.1');
      }
      assert.doesNotThrow(() => manager.checkRateLimit('192.168.1.2'));
    });
  });

  describe('shutdown', () => {
    it('removes all sessions', async () => {
      await manager.createAndWarmUp('s1');
      await manager.createAndWarmUp('s2');
      await manager.createAndWarmUp('s3');
      assert.equal(manager.sessionCount, 3);
      await manager.shutdown();
      assert.equal(manager.sessionCount, 0);
    });
  });

  describe('vault-switch ownership guard', () => {
    it('does not clobber the selected session with a late-resolving build', async () => {
      var bridge = controllableBridge();
      var controlledManager = new SessionManager(bridge, { maxSessions: 5, rateLimitPerMin: 100, maxMessageLength: 100 });

      var buildA = controlledManager.createAndWarmUp('c', 'vaultA');
      var sessionA = await bridge.waitForStart(0);

      await controlledManager.removeSession('c');
      var buildB = controlledManager.createAndWarmUp('c', 'vaultB');
      var sessionB = await bridge.waitForStart(1);

      sessionB.release();
      await buildB;

      sessionA.release();
      await assert.rejects(() => buildA);

      var current = controlledManager.getSessionRaw('c');
      assert.equal(current, sessionB, 'selected vault B must still own the slot');
      assert.equal(current.toolPrefix, 'vaultB');
      assert.equal(sessionA.destroyed, true, 'orphaned session A must be destroyed');
      await controlledManager.shutdown();
    });
  });

  describe('removeSession abort', () => {
    it('aborts a build that is still in the createSession phase', async () => {
      var bridge = controllableBridge({ gateCreate: true });
      var controlledManager = new SessionManager(bridge, { maxSessions: 5, rateLimitPerMin: 100, maxMessageLength: 100 });

      var build = controlledManager.createAndWarmUp('c', 'vaultA');
      assert.equal(controlledManager.sessionCount, 1);

      await controlledManager.removeSession('c');
      assert.equal(controlledManager.sessionCount, 0);

      bridge.releaseCreate();
      await assert.rejects(() => build, { message: 'Session superseded' });
      assert.equal(controlledManager.sessionCount, 0);
      assert.equal(bridge.created[0].destroyed, true, 'orphaned session must be destroyed');
      await controlledManager.shutdown();
    });

    it('does not leak a session when removeSession races a warming-up build', async () => {
      var bridge = controllableBridge();
      var controlledManager = new SessionManager(bridge, { maxSessions: 5, rateLimitPerMin: 100, maxMessageLength: 100 });

      var build = controlledManager.createAndWarmUp('c', 'vaultA');
      var sessionA = await bridge.waitForStart(0);

      await controlledManager.removeSession('c');
      assert.equal(controlledManager.sessionCount, 0);
      assert.equal(sessionA.destroyed, true);

      sessionA.release();
      await assert.rejects(() => build);
      assert.equal(controlledManager.sessionCount, 0);
      await controlledManager.shutdown();
    });
  });

  describe('rate-limit reset window', () => {
    it('resets the counter after the window expires', async () => {
      var realNow = Date.now;
      var fakeNow = 1_000_000;
      Date.now = () => fakeNow;
      var limitedManager = new SessionManager(MOCK_BRIDGE, { maxSessions: 3, rateLimitPerMin: 2, maxMessageLength: 100 });
      try {
        limitedManager.checkRateLimit('ip');
        limitedManager.checkRateLimit('ip');
        assert.throws(() => limitedManager.checkRateLimit('ip'), { message: /zu schnell/i });

        fakeNow += 60001;
        assert.doesNotThrow(() => limitedManager.checkRateLimit('ip'));
      } finally {
        Date.now = realNow;
        await limitedManager.shutdown();
      }
    });
  });
});

function failingBridge(errorMessage) {
  return {
    async createSession() {
      return {
        id: 'fail-id',
        destroyed: false,
        ready: false,
        async warmUp() {
          throw new Error(errorMessage);
        },
        async *send() {},
        async destroy() {
          this.destroyed = true;
        },
      };
    },
  };
}

function controllableBridge(options = {}) {
  var created = [];
  var releaseCreateGate;
  var createGate = new Promise((resolve) => {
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
      var warmUpGate = new Promise((resolve) => {
        releaseWarmUp = resolve;
      });
      var markStarted;
      var startedPromise = new Promise((resolve) => {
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
