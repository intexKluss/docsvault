import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { appendFileSync, existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, it } from 'node:test';
import { ChatStore, hashBrowserKey } from '../../src/chat/chatStore.js';

var VALID_KEY = 'abcdefghijklmnopqrstuvwxyzABCDEFGHIJ0123-_x';
var OTHER_KEY = 'ZYXWVUTSRQPONMLKJIHGFEDCBAzyxwvutsrqponmlkj';
var DAY_MS = 24 * 60 * 60 * 1000;

describe('hashBrowserKey', function () {
  it('hashes a 43 character base64url key to the first 32 hex characters of sha256', function () {
    var expected = createHash('sha256').update(VALID_KEY).digest('hex').slice(0, 32);
    assert.equal(hashBrowserKey(VALID_KEY), expected);
    assert.match(hashBrowserKey(VALID_KEY), /^[0-9a-f]{32}$/);
    assert.notEqual(hashBrowserKey(OTHER_KEY), hashBrowserKey(VALID_KEY));
  });

  it('rejects keys with 42 or 44 characters', function () {
    assert.equal(hashBrowserKey(VALID_KEY.slice(0, 42)), null);
    assert.equal(hashBrowserKey(VALID_KEY + 'a'), null);
  });

  it('rejects keys with characters outside base64url', function () {
    assert.equal(hashBrowserKey(VALID_KEY.slice(0, 42) + '+'), null);
    assert.equal(hashBrowserKey(VALID_KEY.slice(0, 42) + '/'), null);
    assert.equal(hashBrowserKey(VALID_KEY.slice(0, 42) + '='), null);
    assert.equal(hashBrowserKey(VALID_KEY.slice(0, 42) + ' '), null);
    assert.equal(hashBrowserKey(VALID_KEY.slice(0, 42) + 'ä'), null);
    assert.equal(hashBrowserKey(VALID_KEY + '\n'), null);
  });

  it('rejects values that are not strings', function () {
    assert.equal(hashBrowserKey(undefined), null);
    assert.equal(hashBrowserKey(null), null);
    assert.equal(hashBrowserKey([VALID_KEY]), null);
  });
});

describe('ChatStore', function () {
  var dataDir;
  var store;
  var keyHash;
  var otherKeyHash;

  beforeEach(function () {
    dataDir = mkdtempSync(join(tmpdir(), 'docsvault-chats-'));
    store = new ChatStore(dataDir);
    store.loadIndex();
    keyHash = hashBrowserKey(VALID_KEY);
    otherKeyHash = hashBrowserKey(OTHER_KEY);
  });

  afterEach(function () {
    rmSync(dataDir, { recursive: true, force: true });
  });

  it('starts with an empty index when the data directory has no chats yet', function () {
    assert.deepEqual(store.listChats(keyHash), []);
    assert.equal(existsSync(join(dataDir, 'chats')), false);
  });

  it('creates a chat with meta, workspace folder and index entries', function () {
    var meta = store.createChat(keyHash, 'otris');
    assert.match(meta.id, /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/);
    assert.equal(meta.title, 'Neuer Chat');
    assert.equal(meta.vault, 'otris');
    assert.equal(meta.threadId, null);
    assert.match(meta.mcpToken, /^[0-9a-f]{64}$/);
    assert.equal(meta.createdAt, new Date(meta.createdAt).toISOString());
    assert.equal(meta.lastActiveAt, meta.createdAt);

    var chatDir = join(dataDir, 'chats', keyHash, meta.id);
    assert.deepEqual(JSON.parse(readFileSync(join(chatDir, 'meta.json'), 'utf8')), meta);
    assert.equal(existsSync(join(chatDir, 'files')), true);
    assert.equal(store.workspaceDir(keyHash, meta.id), join(chatDir, 'files'));
    assert.deepEqual(store.getChat(keyHash, meta.id), meta);
    assert.deepEqual(store.listChats(keyHash), [meta]);
  });

  it('gives every chat its own id and token', function () {
    var first = store.createChat(keyHash, 'otris');
    var second = store.createChat(keyHash, 'otris');
    assert.notEqual(first.id, second.id);
    assert.notEqual(first.mcpToken, second.mcpToken);
  });

  it('lists the most recently active chat first', function () {
    var older = store.createChat(keyHash, 'otris');
    var newer = store.createChat(keyHash, 'otris');
    store.updateChat(keyHash, older.id, { lastActiveAt: '2026-01-01T00:00:00.000Z' });
    store.updateChat(keyHash, newer.id, { lastActiveAt: '2026-02-01T00:00:00.000Z' });

    var chats = store.listChats(keyHash);
    assert.equal(chats[0].id, newer.id);
    assert.equal(chats[1].id, older.id);
  });

  it('hides a chat from a foreign key', function () {
    var meta = store.createChat(keyHash, 'otris');
    store.appendHistory(keyHash, meta.id, { kind: 'notice', id: 'n1', text: 'hallo', at: meta.createdAt });

    assert.deepEqual(store.listChats(otherKeyHash), []);
    assert.equal(store.getChat(otherKeyHash, meta.id), null);
    assert.equal(store.readHistory(otherKeyHash, meta.id), null);
    assert.equal(store.workspaceDir(otherKeyHash, meta.id), null);
    assert.equal(store.appendHistory(otherKeyHash, meta.id, { kind: 'notice' }), false);
    assert.equal(store.updateChat(otherKeyHash, meta.id, { title: 'fremd' }), null);
    assert.equal(store.deleteChat(otherKeyHash, meta.id), null);

    assert.equal(store.getChat(keyHash, meta.id).title, 'Neuer Chat');
    assert.equal(store.readHistory(keyHash, meta.id).length, 1);
    assert.equal(existsSync(join(dataDir, 'chats', otherKeyHash)), false);
  });

  it('answers unknown chat ids without touching the disk', function () {
    assert.equal(store.getChat(keyHash, '../../etc'), null);
    assert.equal(store.workspaceDir(keyHash, '..'), null);
    assert.equal(store.readHistory(keyHash, 'unknown'), null);
    assert.equal(store.appendHistory(keyHash, 'unknown', { kind: 'notice' }), false);
    assert.equal(store.getChat(keyHash, { id: 'x' }), null);
    assert.equal(existsSync(join(dataDir, 'chats')), false);
  });

  it('rebuilds the index after a restart', function () {
    var meta = store.createChat(keyHash, 'otris');
    var otherMeta = store.createChat(otherKeyHash, 'intex');
    store.updateChat(keyHash, meta.id, { title: 'Rechnungsworkflow', threadId: 'thread-1' });
    store.appendHistory(keyHash, meta.id, { kind: 'notice', id: 'n1', text: 'hallo', at: meta.createdAt });

    var restarted = new ChatStore(dataDir);
    restarted.loadIndex();
    assert.equal(restarted.getChat(keyHash, meta.id).title, 'Rechnungsworkflow');
    assert.equal(restarted.getChat(keyHash, meta.id).threadId, 'thread-1');
    assert.deepEqual(restarted.getChat(otherKeyHash, otherMeta.id), otherMeta);
    assert.equal(restarted.getChat(otherKeyHash, meta.id), null);
    assert.equal(restarted.listChats(keyHash).length, 1);
    assert.deepEqual(restarted.readHistory(keyHash, meta.id), [{ kind: 'notice', id: 'n1', text: 'hallo', at: meta.createdAt }]);
    assert.equal(restarted.findChatByMcpToken(otherMeta.mcpToken).keyHash, otherKeyHash);
  });

  it('skips chat folders with a missing or broken meta.json on load', function (testContext) {
    var warn = testContext.mock.method(console, 'warn', function () {});
    var meta = store.createChat(keyHash, 'otris');
    var brokenMeta = store.createChat(keyHash, 'otris');
    var missingMeta = store.createChat(keyHash, 'otris');
    writeFileSync(join(dataDir, 'chats', keyHash, brokenMeta.id, 'meta.json'), '{"id":');
    rmSync(join(dataDir, 'chats', keyHash, missingMeta.id, 'meta.json'));

    var restarted = new ChatStore(dataDir);
    restarted.loadIndex();
    assert.equal(restarted.listChats(keyHash).length, 1);
    assert.equal(restarted.listChats(keyHash)[0].id, meta.id);
    assert.equal(restarted.findChatByMcpToken(brokenMeta.mcpToken), null);
    assert.equal(warn.mock.callCount(), 2);
  });

  it('finds a chat by its mcp token', function () {
    var meta = store.createChat(keyHash, 'otris');
    assert.deepEqual(store.findChatByMcpToken(meta.mcpToken), { keyHash, meta });
    assert.equal(store.findChatByMcpToken('0'.repeat(64)), null);
    assert.equal(store.findChatByMcpToken(undefined), null);

    store.deleteChat(keyHash, meta.id);
    assert.equal(store.findChatByMcpToken(meta.mcpToken), null);
  });

  it('writes meta atomically and leaves no temporary file behind', function () {
    var meta = store.createChat(keyHash, 'otris');
    var updated = store.updateChat(keyHash, meta.id, { title: 'Neu', lastActiveAt: '2026-03-01T00:00:00.000Z' });
    var chatDir = join(dataDir, 'chats', keyHash, meta.id);

    assert.equal(updated.title, 'Neu');
    assert.equal(updated.mcpToken, meta.mcpToken);
    assert.deepEqual(store.getChat(keyHash, meta.id), updated);
    assert.deepEqual(JSON.parse(readFileSync(join(chatDir, 'meta.json'), 'utf8')), updated);
    assert.deepEqual(readdirSync(chatDir).sort(), ['files', 'meta.json']);
  });

  it('keeps the last complete meta when a write stopped before the rename', function () {
    var meta = store.createChat(keyHash, 'otris');
    writeFileSync(join(dataDir, 'chats', keyHash, meta.id, 'meta.json.tmp'), '{"id":"half');

    var restarted = new ChatStore(dataDir);
    restarted.loadIndex();
    assert.deepEqual(restarted.getChat(keyHash, meta.id), meta);
  });

  it('reads the history in order and returns an empty list before the first entry', function () {
    var meta = store.createChat(keyHash, 'otris');
    assert.deepEqual(store.readHistory(keyHash, meta.id), []);

    var userEntry = { kind: 'user', id: 'm1', text: 'Wie geht das?\nZweite Zeile', attachments: [], steered: false, at: meta.createdAt };
    var answerEntry = { kind: 'agentText', id: 'i1', turnId: 't1', phase: 'final_answer', text: 'So.', at: meta.createdAt };
    assert.equal(store.appendHistory(keyHash, meta.id, userEntry), true);
    assert.equal(store.appendHistory(keyHash, meta.id, answerEntry), true);
    assert.deepEqual(store.readHistory(keyHash, meta.id), [userEntry, answerEntry]);
  });

  it('skips a half written last history line and starts the next entry on a new line', function (testContext) {
    var warn = testContext.mock.method(console, 'warn', function () {});
    var meta = store.createChat(keyHash, 'otris');
    var historyPath = join(dataDir, 'chats', keyHash, meta.id, 'history.jsonl');
    var firstEntry = { kind: 'notice', id: 'n1', text: 'eins', at: meta.createdAt };
    store.appendHistory(keyHash, meta.id, firstEntry);
    appendFileSync(historyPath, '{"kind":"agentText","text":"abgebro');

    assert.deepEqual(store.readHistory(keyHash, meta.id), [firstEntry]);

    var secondEntry = { kind: 'notice', id: 'n2', text: 'nach der kaputten Zeile', at: meta.createdAt };
    var thirdEntry = { kind: 'notice', id: 'n3', text: 'drei', at: meta.createdAt };
    store.appendHistory(keyHash, meta.id, secondEntry);
    store.appendHistory(keyHash, meta.id, thirdEntry);
    assert.deepEqual(store.readHistory(keyHash, meta.id), [firstEntry, secondEntry, thirdEntry]);
    assert.equal(warn.mock.callCount(), 2);
  });

  it('keeps only history lines that are objects with a string kind', function (testContext) {
    var warn = testContext.mock.method(console, 'warn', function () {});
    var meta = store.createChat(keyHash, 'otris');
    var entry = { kind: 'notice', id: 'n1', text: 'eins', at: meta.createdAt };
    writeFileSync(join(dataDir, 'chats', keyHash, meta.id, 'history.jsonl'), 'null\n5\n[]\n"text"\n{"kind":5}\n' + JSON.stringify(entry) + '\n');

    assert.deepEqual(store.readHistory(keyHash, meta.id), [entry]);
    assert.equal(warn.mock.callCount(), 5);
  });

  it('skips meta.json files that are no valid chat meta and keeps their folders', function (testContext) {
    var warn = testContext.mock.method(console, 'warn', function () {});
    var good = store.createChat(keyHash, 'otris');
    var brokenMetas = [
      'null',
      '123',
      JSON.stringify({ ...good, id: 'fremde-id' }),
      JSON.stringify({ ...good, mcpToken: undefined }),
      JSON.stringify({ ...good, lastActiveAt: undefined }),
      JSON.stringify({ ...good, lastActiveAt: 'gestern' }),
      JSON.stringify({ ...good, lastActiveAt: 0 }),
    ];
    var brokenDirs = [];
    for (var metaIndex = 0; metaIndex < brokenMetas.length; metaIndex++) {
      var broken = store.createChat(keyHash, 'otris');
      var brokenDir = join(dataDir, 'chats', keyHash, broken.id);
      writeFileSync(join(brokenDir, 'meta.json'), brokenMetas[metaIndex].replaceAll(good.id, broken.id));
      brokenDirs.push(brokenDir);
    }

    var restarted = new ChatStore(dataDir);
    restarted.loadIndex();
    restarted.removeInactiveChats(Date.now(), 30 * DAY_MS, new Set());

    assert.deepEqual(restarted.listChats(keyHash), [good]);
    assert.equal(warn.mock.callCount(), brokenMetas.length);
    for (var dirIndex = 0; dirIndex < brokenDirs.length; dirIndex++) {
      assert.equal(existsSync(brokenDirs[dirIndex]), true);
    }
  });

  it('deletes a chat with its files and removes the empty key folder', function () {
    var first = store.createChat(keyHash, 'otris');
    var second = store.createChat(keyHash, 'otris');
    writeFileSync(join(store.workspaceDir(keyHash, first.id), 'a.js'), 'var a = 1;');

    assert.deepEqual(store.deleteChat(keyHash, first.id), first);
    assert.equal(existsSync(join(dataDir, 'chats', keyHash, first.id)), false);
    assert.equal(store.getChat(keyHash, first.id), null);
    assert.equal(store.deleteChat(keyHash, first.id), null);
    assert.equal(existsSync(join(dataDir, 'chats', keyHash)), true);

    store.deleteChat(keyHash, second.id);
    assert.equal(existsSync(join(dataDir, 'chats', keyHash)), false);
    assert.deepEqual(store.listChats(keyHash), []);
  });

  it('refuses the 201st chat of a key', function () {
    for (var chatIndex = 0; chatIndex < 200; chatIndex++) {
      store.createChat(keyHash, 'otris');
    }

    assert.throws(function () {
      store.createChat(keyHash, 'otris');
    }, { status: 409, message: 'Du hast schon 200 Chats. Lösche alte Chats, um neue anzulegen.' });
    assert.equal(store.listChats(keyHash).length, 200);
    assert.equal(store.createChat(otherKeyHash, 'otris').vault, 'otris');
  });

  it('removes only chats inactive for longer than the maximum age', function () {
    var nowMs = Date.parse('2026-12-04T12:00:00.000Z');
    var maxAgeMs = 30 * DAY_MS;
    var atLimit = store.createChat(keyHash, 'otris');
    var pastLimit = store.createChat(keyHash, 'otris');
    var foreignPastLimit = store.createChat(otherKeyHash, 'otris');
    var recent = store.createChat(otherKeyHash, 'otris');
    store.updateChat(keyHash, atLimit.id, { lastActiveAt: new Date(nowMs - maxAgeMs).toISOString() });
    var expiredMeta = store.updateChat(keyHash, pastLimit.id, { lastActiveAt: new Date(nowMs - maxAgeMs - 1).toISOString() });
    var foreignExpiredMeta = store.updateChat(otherKeyHash, foreignPastLimit.id, { lastActiveAt: new Date(nowMs - 45 * DAY_MS).toISOString() });
    store.updateChat(otherKeyHash, recent.id, { lastActiveAt: new Date(nowMs - DAY_MS).toISOString() });

    var removed = store.removeInactiveChats(nowMs, maxAgeMs, new Set());
    assert.deepEqual(removed, [{ keyHash, meta: expiredMeta }, { keyHash: otherKeyHash, meta: foreignExpiredMeta }]);
    assert.equal(store.getChat(keyHash, pastLimit.id), null);
    assert.equal(existsSync(join(dataDir, 'chats', keyHash, pastLimit.id)), false);
    assert.equal(store.findChatByMcpToken(pastLimit.mcpToken), null);
    assert.notEqual(store.getChat(keyHash, atLimit.id), null);
    assert.notEqual(store.getChat(otherKeyHash, recent.id), null);
    assert.deepEqual(store.removeInactiveChats(nowMs, maxAgeMs, new Set()), []);
  });

  it('keeps inactive chats that are running', function () {
    var nowMs = Date.parse('2026-12-04T12:00:00.000Z');
    var running = store.createChat(keyHash, 'otris');
    store.updateChat(keyHash, running.id, { lastActiveAt: new Date(nowMs - 45 * DAY_MS).toISOString() });

    assert.deepEqual(store.removeInactiveChats(nowMs, 30 * DAY_MS, new Set([running.id])), []);
    assert.notEqual(store.getChat(keyHash, running.id), null);
  });

  it('removes chat folders without meta.json at the next cleanup and keeps folders with a broken one', function (testContext) {
    testContext.mock.method(console, 'warn', function () {});
    var chat = store.createChat(keyHash, 'otris');
    var orphan = store.createChat(keyHash, 'otris');
    var broken = store.createChat(otherKeyHash, 'otris');
    var orphanDir = join(dataDir, 'chats', keyHash, orphan.id);
    var brokenDir = join(dataDir, 'chats', otherKeyHash, broken.id);
    rmSync(join(orphanDir, 'meta.json'));
    writeFileSync(join(orphanDir, 'meta.json.tmp'), '{"id":');
    writeFileSync(join(brokenDir, 'meta.json'), '{"id":');

    var restarted = new ChatStore(dataDir);
    restarted.loadIndex();
    assert.equal(existsSync(orphanDir), true);
    restarted.removeInactiveChats(Date.now(), 30 * DAY_MS, new Set());

    assert.equal(existsSync(orphanDir), false);
    assert.equal(existsSync(brokenDir), true);
    assert.notEqual(restarted.getChat(keyHash, chat.id), null);
  });

  it('keeps removing other inactive chats when one cannot be deleted', function (testContext) {
    var warn = testContext.mock.method(console, 'warn', function () {});
    var nowMs = Date.parse('2026-12-04T12:00:00.000Z');
    var locked = store.createChat(keyHash, 'otris');
    var expired = store.createChat(keyHash, 'otris');
    store.updateChat(keyHash, locked.id, { lastActiveAt: new Date(nowMs - 31 * DAY_MS).toISOString() });
    var expiredMeta = store.updateChat(keyHash, expired.id, { lastActiveAt: new Date(nowMs - 31 * DAY_MS).toISOString() });
    var realDeleteChat = store.deleteChat;
    testContext.mock.method(store, 'deleteChat', function (chatKeyHash, chatId) {
      if (chatId === locked.id) {
        throw new Error('EBUSY: resource busy or locked');
      }

      return realDeleteChat.call(store, chatKeyHash, chatId);
    });

    assert.deepEqual(store.removeInactiveChats(nowMs, 30 * DAY_MS, new Set()), [{ keyHash, meta: expiredMeta }]);
    assert.notEqual(store.getChat(keyHash, locked.id), null);
    assert.equal(store.getChat(keyHash, expired.id), null);
    assert.equal(warn.mock.callCount(), 1);
  });

  it('removes the key folder when its last chat expires', function () {
    var nowMs = Date.parse('2026-12-04T12:00:00.000Z');
    var meta = store.createChat(keyHash, 'otris');
    store.updateChat(keyHash, meta.id, { lastActiveAt: new Date(nowMs - 31 * DAY_MS).toISOString() });

    store.removeInactiveChats(nowMs, 30 * DAY_MS, new Set());
    assert.equal(existsSync(join(dataDir, 'chats', keyHash)), false);
    assert.deepEqual(readdirSync(join(dataDir, 'chats')), []);
  });
});
