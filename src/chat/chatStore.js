import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { appendFileSync, closeSync, existsSync, mkdirSync, openSync, readdirSync, readFileSync, readSync, renameSync, rmdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { httpError } from '../http/httpError.js';

var BROWSER_KEY_PATTERN = /^[A-Za-z0-9_-]{43}$/;
var MAX_CHATS_PER_KEY = 200;
var TOO_MANY_CHATS_MESSAGE = `Du hast schon ${MAX_CHATS_PER_KEY} Chats. Lösche alte Chats, um neue anzulegen.`;

export var DEFAULT_TITLE = 'Neuer Chat';

export class ChatStore {
  #chatsDir;
  #chats = new Map();
  #chatIdsByToken = new Map();
  #orphanDirs = [];

  constructor(dataDir) {
    this.#chatsDir = join(dataDir, 'chats');
  }

  loadIndex() {
    if (!existsSync(this.#chatsDir)) {
      return;
    }

    var keyDirs = readdirSync(this.#chatsDir, { withFileTypes: true });
    for (var keyIndex = 0; keyIndex < keyDirs.length; keyIndex++) {
      if (!keyDirs[keyIndex].isDirectory()) {
        continue;
      }

      var keyHash = keyDirs[keyIndex].name;
      var chatDirs = readdirSync(join(this.#chatsDir, keyHash), { withFileTypes: true });
      for (var chatIndex = 0; chatIndex < chatDirs.length; chatIndex++) {
        if (!chatDirs[chatIndex].isDirectory()) {
          continue;
        }

        var chatId = chatDirs[chatIndex].name;
        var metaPath = join(this.#chatsDir, keyHash, chatId, 'meta.json');
        if (!existsSync(metaPath)) {
          console.warn(`[chats] ${join(keyHash, chatId)} has no meta.json, the next cleanup removes it`);
          this.#orphanDirs.push({ keyHash, chatId });
          continue;
        }

        try {
          var meta = JSON.parse(readFileSync(metaPath, 'utf8'));
        } catch (err) {
          console.warn(`[chats] skipping ${metaPath}: ${err.message}`);
          continue;
        }
        var validMeta = typeof meta?.mcpToken === 'string' && meta.id === chatId && typeof meta.lastActiveAt === 'string' && !Number.isNaN(Date.parse(meta.lastActiveAt));
        if (!validMeta) {
          console.warn(`[chats] skipping ${metaPath}: id, mcpToken or lastActiveAt missing or invalid`);
          continue;
        }

        this.#chats.set(chatId, { keyHash, meta });
        this.#chatIdsByToken.set(meta.mcpToken, chatId);
      }
    }
  }

  listChats(keyHash) {
    var chats = [];
    for (var entry of this.#chats.values()) {
      if (entry.keyHash === keyHash) {
        chats.push(entry.meta);
      }
    }

    chats.sort(function (first, second) {
      return Date.parse(second.lastActiveAt) - Date.parse(first.lastActiveAt);
    });
    return chats;
  }

  getChat(keyHash, chatId) {
    var entry = this.#chats.get(chatId);
    if (!entry || entry.keyHash !== keyHash) {
      return null;
    }

    return entry.meta;
  }

  findChatByMcpToken(token) {
    var chatId = this.#chatIdsByToken.get(token);
    if (!chatId) {
      return null;
    }

    return this.#chats.get(chatId);
  }

  createChat(keyHash) {
    if (this.listChats(keyHash).length >= MAX_CHATS_PER_KEY) {
      throw httpError(409, TOO_MANY_CHATS_MESSAGE);
    }

    var now = new Date().toISOString();
    var meta = { id: randomUUID(), title: DEFAULT_TITLE, threadId: null, mcpToken: randomBytes(32).toString('hex'), createdAt: now, lastActiveAt: now };
    var chatDir = join(this.#chatsDir, keyHash, meta.id);
    var metaPath = join(chatDir, 'meta.json');
    mkdirSync(join(chatDir, 'files'), { recursive: true });
    writeFileSync(`${metaPath}.tmp`, JSON.stringify(meta));
    renameSync(`${metaPath}.tmp`, metaPath);

    this.#chats.set(meta.id, { keyHash, meta });
    this.#chatIdsByToken.set(meta.mcpToken, meta.id);
    return meta;
  }

  updateChat(keyHash, chatId, fields) {
    var oldMeta = this.getChat(keyHash, chatId);
    if (!oldMeta) {
      return null;
    }

    var meta = { ...oldMeta, ...fields };
    var metaPath = join(this.#chatsDir, keyHash, chatId, 'meta.json');
    writeFileSync(`${metaPath}.tmp`, JSON.stringify(meta));
    renameSync(`${metaPath}.tmp`, metaPath);

    this.#chats.get(chatId).meta = meta;
    return meta;
  }

  deleteChat(keyHash, chatId) {
    var meta = this.getChat(keyHash, chatId);
    if (!meta) {
      return null;
    }

    var keyDir = join(this.#chatsDir, keyHash);
    rmSync(join(keyDir, chatId), { recursive: true, force: true });
    this.#chats.delete(chatId);
    this.#chatIdsByToken.delete(meta.mcpToken);
    if (readdirSync(keyDir).length === 0) {
      rmdirSync(keyDir);
    }

    return meta;
  }

  appendHistory(keyHash, chatId, entry) {
    if (!this.getChat(keyHash, chatId)) {
      return;
    }

    var historyPath = join(this.#chatsDir, keyHash, chatId, 'history.jsonl');
    var line = JSON.stringify(entry) + '\n';
    var stats = statSync(historyPath, { throwIfNoEntry: false });
    if (stats && stats.size > 0) {
      var lastByte = Buffer.alloc(1);
      var fd = openSync(historyPath, 'r');
      readSync(fd, lastByte, 0, 1, stats.size - 1);
      closeSync(fd);
      if (lastByte[0] !== 0x0a) {
        line = '\n' + line;
      }
    }
    appendFileSync(historyPath, line);
  }

  readHistory(keyHash, chatId) {
    if (!this.getChat(keyHash, chatId)) {
      return null;
    }

    var historyPath = join(this.#chatsDir, keyHash, chatId, 'history.jsonl');
    if (!existsSync(historyPath)) {
      return [];
    }

    var lines = readFileSync(historyPath, 'utf8').split('\n');
    var history = [];
    for (var lineIndex = 0; lineIndex < lines.length; lineIndex++) {
      if (lines[lineIndex] === '') {
        continue;
      }

      try {
        var entry = JSON.parse(lines[lineIndex]);
      } catch {
        entry = null;
      }
      if (typeof entry?.kind !== 'string') {
        console.warn(`[chats] skipping broken line ${lineIndex + 1} in ${historyPath}`);
        continue;
      }

      history.push(entry);
    }

    return history;
  }

  workspaceDir(keyHash, chatId) {
    if (!this.getChat(keyHash, chatId)) {
      return null;
    }

    return join(this.#chatsDir, keyHash, chatId, 'files');
  }

  removeInactiveChats(nowMs, maxAgeMs, runningChatIds) {
    var removed = [];
    for (var [chatId, entry] of this.#chats) {
      if (runningChatIds.has(chatId) || nowMs - Date.parse(entry.meta.lastActiveAt) <= maxAgeMs) {
        continue;
      }

      try {
        this.deleteChat(entry.keyHash, chatId);
        removed.push(entry);
      } catch (err) {
        console.warn(`[chats] could not remove inactive chat ${chatId}: ${err.message}`);
      }
    }

    var orphanDirs = this.#orphanDirs;
    this.#orphanDirs = [];
    for (var orphanIndex = 0; orphanIndex < orphanDirs.length; orphanIndex++) {
      var orphan = orphanDirs[orphanIndex];
      var keyDir = join(this.#chatsDir, orphan.keyHash);
      try {
        rmSync(join(keyDir, orphan.chatId), { recursive: true, force: true });
        if (readdirSync(keyDir).length === 0) {
          rmdirSync(keyDir);
        }
      } catch (err) {
        console.warn(`[chats] could not remove orphan folder ${orphan.chatId}: ${err.message}`);
      }
    }

    return removed;
  }
}

export function hashBrowserKey(key) {
  if (typeof key !== 'string' || !BROWSER_KEY_PATTERN.test(key)) {
    return null;
  }

  return createHash('sha256').update(key).digest('hex').slice(0, 32);
}
