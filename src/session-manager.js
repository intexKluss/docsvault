var RATE_LIMIT_WINDOW_MS = 60000;

export class SessionManager {
  #sessions = new Map();
  #rateCounts = new Map();
  #bridge;
  #config;
  #cleanupInterval;

  constructor(bridge, config) {
    this.#bridge = bridge;
    this.#config = config;

    this.#cleanupInterval = setInterval(() => {
      var now = Date.now();
      for (var [ip, entry] of this.#rateCounts) {
        if (now > entry.resetAt) {
          this.#rateCounts.delete(ip);
        }
      }
    }, RATE_LIMIT_WINDOW_MS);
    this.#cleanupInterval.unref();
  }

  get sessionCount() {
    return this.#sessions.size;
  }

  async createAndWarmUp(clientId, toolPrefix) {
    if (this.#sessions.size >= this.#config.maxSessions) {
      throw new Error('Max sessions reached');
    }

    // the placeholder takes the slot synchronously so parallel calls count against maxSessions
    var abortController = new AbortController();
    var placeholder = { ready: false, destroyed: false, toolPrefix, abortController };
    this.#sessions.set(clientId, placeholder);

    var session;
    try {
      session = await this.#bridge.createSession(toolPrefix);
      if (this.#sessions.get(clientId) !== placeholder || abortController.signal.aborted) {
        throw new Error('Session superseded');
      }

      session.toolPrefix = toolPrefix;
      this.#sessions.set(clientId, session);
      await session.warmUp();
      if (this.#sessions.get(clientId) !== session) {
        throw new Error('Session superseded');
      }

      return session;
    } catch (err) {
      var current = this.#sessions.get(clientId);
      if (current === placeholder || current === session) {
        this.#sessions.delete(clientId);
      }
      if (session) {
        try {
          await session.destroy();
        } catch {
        }
      }
      throw err;
    }
  }

  getSessionRaw(clientId) {
    return this.#sessions.get(clientId);
  }

  getSession(clientId) {
    var session = this.#sessions.get(clientId);
    if (!session || session.ready === false) {
      return null;
    }

    return session;
  }

  async removeSession(clientId) {
    var session = this.#sessions.get(clientId);
    this.#sessions.delete(clientId);
    if (!session) {
      return;
    }

    if (session.abortController) {
      session.abortController.abort();
    }
    if (session.destroy) {
      await session.destroy();
    }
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

  async shutdown() {
    clearInterval(this.#cleanupInterval);

    var removals = [];
    for (var clientId of this.#sessions.keys()) {
      removals.push(this.removeSession(clientId));
    }
    await Promise.allSettled(removals);
  }
}
