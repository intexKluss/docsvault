import { httpError } from '../http/httpError.js';

var RATE_LIMIT_WINDOW_MS = 60000;
var RATE_LIMIT_MESSAGE = 'Du bist gerade etwas zu schnell unterwegs. Warte einen Moment.';

export class RateLimiter {
  #rateCounts = new Map();
  #limitPerMinute;

  constructor(limitPerMinute) {
    this.#limitPerMinute = limitPerMinute;

    var rateCounts = this.#rateCounts;
    setInterval(function () {
      var now = Date.now();
      for (var [ip, entry] of rateCounts) {
        if (now > entry.resetAt) {
          rateCounts.delete(ip);
        }
      }
    }, RATE_LIMIT_WINDOW_MS).unref();
  }

  checkRateLimit(ip) {
    var now = Date.now();
    var entry = this.#rateCounts.get(ip);
    if (!entry || now > entry.resetAt) {
      entry = { count: 0, resetAt: now + RATE_LIMIT_WINDOW_MS };
      this.#rateCounts.set(ip, entry);
    }

    entry.count++;
    if (entry.count > this.#limitPerMinute) {
      throw httpError(429, RATE_LIMIT_MESSAGE);
    }
  }
}

export function createRateLimit(limitPerMinute) {
  var rateLimiter = new RateLimiter(limitPerMinute);
  return function (req, res, next) {
    try {
      rateLimiter.checkRateLimit(req.ip || req.socket.remoteAddress || 'unknown');
    } catch (err) {
      return res.status(err.status).json({ error: err.message });
    }

    next();
  };
}
