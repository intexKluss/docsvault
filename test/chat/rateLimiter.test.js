import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { beforeEach, describe, it } from 'node:test';
import { RateLimiter } from '../../src/chat/rateLimiter.js';

var TEST_CONFIG = { rateLimitPerMin: 5, maxMessageLength: 100 };

describe('RateLimiter', function () {
  var rateLimiter;

  beforeEach(function () {
    rateLimiter = new RateLimiter(TEST_CONFIG);
  });

  describe('validateMessage', function () {
    it('accepts valid string', function () {
      assert.doesNotThrow(function () {
        rateLimiter.validateMessage('hello');
      });
    });

    it('rejects null', function () {
      assert.throws(function () {
        rateLimiter.validateMessage(null);
      }, { message: /leer/i });
    });

    it('rejects undefined', function () {
      assert.throws(function () {
        rateLimiter.validateMessage(undefined);
      }, { message: /leer/i });
    });

    it('rejects non-string', function () {
      assert.throws(function () {
        rateLimiter.validateMessage(42);
      }, { message: /string/i });
      assert.throws(function () {
        rateLimiter.validateMessage({});
      }, { message: /string/i });
    });

    it('rejects empty string', function () {
      assert.throws(function () {
        rateLimiter.validateMessage('   ');
      }, { message: /leer/i });
    });

    it('rejects too long message', function () {
      assert.throws(function () {
        rateLimiter.validateMessage('a'.repeat(101));
      }, { message: /zu lang/i });
    });

    it('accepts message at exact limit', function () {
      assert.doesNotThrow(function () {
        rateLimiter.validateMessage('a'.repeat(100));
      });
    });
  });

  describe('checkRateLimit', function () {
    it('allows up to limit', function () {
      for (var attempt = 0; attempt < 5; attempt++) {
        assert.doesNotThrow(function () {
          rateLimiter.checkRateLimit('192.168.1.1');
        });
      }
    });

    it('blocks after limit exceeded', function () {
      for (var attempt = 0; attempt < 5; attempt++) {
        rateLimiter.checkRateLimit('192.168.1.1');
      }
      assert.throws(function () {
        rateLimiter.checkRateLimit('192.168.1.1');
      }, { message: /zu schnell/i });
    });

    it('tracks IPs independently', function () {
      for (var attempt = 0; attempt < 5; attempt++) {
        rateLimiter.checkRateLimit('192.168.1.1');
      }
      assert.doesNotThrow(function () {
        rateLimiter.checkRateLimit('192.168.1.2');
      });
    });
  });

  describe('rate-limit reset window', function () {
    it('resets the counter after the window expires', function () {
      var realNow = Date.now;
      var fakeNow = 1_000_000;
      Date.now = function () {
        return fakeNow;
      };
      var limitedRateLimiter = new RateLimiter({ ...TEST_CONFIG, rateLimitPerMin: 2 });
      try {
        limitedRateLimiter.checkRateLimit('ip');
        limitedRateLimiter.checkRateLimit('ip');
        assert.throws(function () {
          limitedRateLimiter.checkRateLimit('ip');
        }, { message: /zu schnell/i });

        fakeNow += 60001;
        assert.doesNotThrow(function () {
          limitedRateLimiter.checkRateLimit('ip');
        });
      } finally {
        Date.now = realNow;
      }
    });
  });

  describe('cleanup interval', function () {
    it('does not keep the process alive', function () {
      var moduleUrl = new URL('../../src/chat/rateLimiter.js', import.meta.url).href;
      var result = spawnSync(process.execPath, [
        '--input-type=module',
        '--eval',
        `import { RateLimiter } from '${moduleUrl}'; new RateLimiter({});`,
      ], { timeout: 5000 });

      assert.equal(result.status, 0);
    });
  });
});
