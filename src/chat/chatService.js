export class ChatService {
  constructor({ bridge, chatStore, vaultRegistry, maxActiveTurns }) {
    this.bridge = bridge;
    this.chatStore = chatStore;
    this.vaultRegistry = vaultRegistry;
    this.maxActiveTurns = maxActiveTurns;
    this.listeners = [];
  }

  start() {
  }

  async shutdown() {
  }

  subscribe(listener) {
    this.listeners.push(listener);
  }

  listChats(keyHash) {
    return [];
  }

  createChat(keyHash, vault) {
    return null;
  }

  openChat(keyHash, chatId) {
    return null;
  }

  renameChat(keyHash, chatId, title) {
    return null;
  }

  async deleteChat(keyHash, chatId) {
  }

  async sendMessage(keyHash, chatId, { clientMessageId, text, mode, attachments }) {
  }

  async cancel(keyHash, chatId) {
  }

  notifyFileChange(keyHash, chatId, change, source) {
  }
}
