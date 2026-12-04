export class CodexBridge {
  constructor(vaultRegistry, options = {}) {
    this.vaultRegistry = vaultRegistry;
    this.options = options;
    this.listeners = [];
  }

  async start(port) {
  }

  stop() {
  }

  get status() {
    return { state: 'starting', message: '' };
  }

  get burnRate() {
    return null;
  }

  onEvent(listener) {
    this.listeners.push(listener);
  }

  async ensureThread(chat) {
    return null;
  }

  async startTurn(threadId, { clientMessageId, text, mode, attachments, changedFiles }) {
    return null;
  }

  async steerTurn(threadId, turnId, { clientMessageId, text, attachments, changedFiles }) {
  }

  async interruptTurn(threadId, turnId) {
  }

  async unloadThread(threadId) {
  }

  async deleteThread(threadId) {
  }
}
