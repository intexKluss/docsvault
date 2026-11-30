export class SessionManager {
  #sessions = new Map();
  #rateCounts = new Map();
  #bridge;
  #config;
  #cleanupInterval;

  constructor(bridge, config = {}) {
    this.#bridge = bridge;
    this.#config = {
      maxSessions: config.maxSessions ?? 50,
      rateLimitPerMin: config.rateLimitPerMin ?? 10,
      maxMessageLength: config.maxMessageLength ?? 2000,
    };

    this.#cleanupInterval = setInterval(() => {
      var now = Date.now();
      for (var [ip, entry] of this.#rateCounts) {
        if (now > entry.resetAt) {
          this.#rateCounts.delete(ip);
        }
      }
    }, 60000);
  }

  get sessionCount() {
    return this.#sessions.size;
  }

  async createAndWarmUp(clientId, toolPrefix) {
    if (this.#sessions.size >= this.#config.maxSessions) {
      throw new Error('Max sessions reached');
    }

    // der platzhalter belegt den slot synchron, damit parallele aufrufe gegen maxSessions zählen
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
        } catch {}
      }
      throw err;
    }
  }

  hasSession(clientId) {
    return this.#sessions.has(clientId);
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
      entry = { count: 0, resetAt: now + 60000 };
      this.#rateCounts.set(ip, entry);
    }

    entry.count++;
    if (entry.count > this.#config.rateLimitPerMin) {
      throw new Error('Du bist gerade etwas zu schnell unterwegs. Warte einen Moment.');
    }
  }

  async shutdown() {
    clearInterval(this.#cleanupInterval);

    var clientIds = Array.from(this.#sessions.keys());
    var removals = [];
    for (var clientIndex = 0; clientIndex < clientIds.length; clientIndex++) {
      removals.push(this.removeSession(clientIds[clientIndex]));
    }
    await Promise.allSettled(removals);
  }
}
