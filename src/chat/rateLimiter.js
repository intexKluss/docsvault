var RATE_LIMIT_WINDOW_MS = 60000;

export class RateLimiter {
  #rateCounts = new Map();
  #config;

  constructor(config) {
    this.#config = config;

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

  validateMessage(content) {
    if (content == null) {
      throw new Error('Nachricht darf nicht leer sein');
    }

    if (typeof content !== 'string') {
      throw new Error('Nachricht muss ein String sein');
    }

    if (content.trim().length === 0) {
      throw new Error('Nachricht darf nicht leer sein');
    }

    if (content.length > this.#config.maxMessageLength) {
      throw new Error(`Nachricht zu lang (max ${this.#config.maxMessageLength} Zeichen)`);
    }
  }

  checkRateLimit(ip) {
    var now = Date.now();
    var entry = this.#rateCounts.get(ip);
    if (!entry || now > entry.resetAt) {
      entry = { count: 0, resetAt: now + RATE_LIMIT_WINDOW_MS };
      this.#rateCounts.set(ip, entry);
    }

    entry.count++;
    if (entry.count > this.#config.rateLimitPerMin) {
      throw new Error('Du bist gerade etwas zu schnell unterwegs. Warte einen Moment.');
    }
  }
}
