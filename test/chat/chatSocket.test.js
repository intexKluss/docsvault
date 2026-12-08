import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { after, before, describe, it } from 'node:test';
import { WebSocket } from 'ws';
import { fakeBridge } from '../helpers/fakeBridge.js';
import { startTestServer } from '../helpers/testServer.js';
import { waitForOpen } from '../helpers/websocket.js';

var VAULTS = {
  otris: { meta: { name: 'otris', description: 'Test', toolPrefix: 'otris' }, files: { 'howtos/x.md': '# X\n\ninhalt' } },
};
var WAIT_TIMEOUT_MS = 3000;

describe('chat socket', { timeout: 10000 }, function () {
  var bridge;
  var testServer;
  var limitedServer;
  var clients = [];

  before(async function () {
    bridge = fakeBridge({ usageLimits: { windows: [{ name: '5 h', remainingPercent: 80, resetsAt: '2026-12-08T15:00:00.000Z' }] } });
    testServer = await startTestServer(VAULTS, bridge, { RATE_LIMIT_PER_MIN: '1000', MAX_MESSAGE_LENGTH: '50' });
  });

  after(function () {
    for (var clientIndex = 0; clientIndex < clients.length; clientIndex++) {
      clients[clientIndex].ws.close();
    }
    if (limitedServer) {
      limitedServer.close();
    }
    testServer.close();
  });

  async function connect(key, port = testServer.port) {
    var client = { ws: new WebSocket(`ws://127.0.0.1:${port}`), messages: [], checks: [] };
    clients.push(client);
    client.ws.on('message', function (rawMessage) {
      client.messages.push(JSON.parse(rawMessage.toString()));
      var pendingChecks = client.checks;
      client.checks = [];
      for (var checkIndex = 0; checkIndex < pendingChecks.length; checkIndex++) {
        if (!pendingChecks[checkIndex]()) {
          client.checks.push(pendingChecks[checkIndex]);
        }
      }
    });
    await waitForOpen(client.ws);
    if (!key) {
      return client;
    }

    send(client, { type: 'hello', protocol: 2, key });
    await waitForMessage(client, 'welcome');
    return client;
  }

  async function createChat(client) {
    var requestId = randomBytes(8).toString('hex');
    send(client, { type: 'create_chat', requestId });
    var created = await waitForMessage(client, 'chat_created', function (createdMessage) {
      return createdMessage.requestId === requestId;
    });
    return created.chat;
  }

  it('ignores everything but hello before a valid hello', async function () {
    var key = newKey();
    var client = await connect(null);

    send(client, { type: 'create_chat', requestId: 'zu früh' });
    send(client, { type: 'hello', protocol: 1, key });
    var protocolError = await waitForMessage(client, 'error');
    send(client, { type: 'hello', protocol: 2, key });
    var welcome = await waitForMessage(client, 'welcome');

    assert.equal(protocolError.message, 'Bitte lade die Seite neu, der Server wurde aktualisiert.');
    assert.deepEqual(welcome.chats, []);
    assert.deepEqual(messageTypes(client), ['error', 'welcome']);
  });

  it('closes the socket with 4001 on an invalid key', async function () {
    var client = await connect(null);
    var closed = new Promise(function (resolve) {
      client.ws.on('close', resolve);
    });

    send(client, { type: 'hello', protocol: 2, key: 'zu-kurz' });

    assert.equal(await closed, 4001);
    assert.equal(client.messages[0].type, 'error');
    assert.equal(client.messages[0].message, 'Ungültiger Schlüssel. Bitte lade die Seite neu.');
  });

  it('ignores invalid JSON before hello and answers it after hello', async function () {
    var client = await connect(null);
    client.ws.send('kein json');
    client.ws.send('null');
    client.ws.send('[1, 2]');
    send(client, { type: 'hello', protocol: 2, key: newKey() });
    await waitForMessage(client, 'welcome');
    client.ws.send('[1, 2]');
    await waitForMessage(client, 'error');

    assert.deepEqual(messageTypes(client), ['welcome', 'error']);
    assert.equal(client.messages[1].message, 'Ungültiges JSON');
  });

  it('welcomes with vaults, the chats of the key, ai status and usage limits', async function () {
    var key = newKey();
    var firstTab = await connect(key);
    var chat = await createChat(firstTab);

    var secondTab = await connect(key);
    var welcome = findMessages(secondTab, 'welcome')[0];

    assert.equal(welcome.protocol, 2);
    assert.deepEqual(welcome.vaults, [{ toolPrefix: 'otris', name: 'otris', description: 'Test', crawledAt: null }]);
    assert.deepEqual(welcome.chats, [chat]);
    assert.equal(welcome.chats[0].running, false);
    assert.deepEqual(welcome.aiStatus, { state: 'ready', message: '' });
    assert.deepEqual(welcome.usageLimits, { windows: [{ name: '5 h', remainingPercent: 80, resetsAt: '2026-12-08T15:00:00.000Z' }] });
    assert.equal('burnRate' in welcome, false);
  });

  it('keeps the chats of different keys apart', async function () {
    var owner = await connect(newKey());
    var stranger = await connect(newKey());
    var chat = await createChat(owner);

    send(stranger, { type: 'open_chat', chatId: chat.id });
    var openError = await waitForMessage(stranger, 'error');
    send(stranger, { type: 'message', chatId: chat.id, clientMessageId: 'm1', text: 'Hallo', mode: 'fast', attachments: [] });
    var messageError = await waitForMessage(stranger, 'error', null, 2);
    send(stranger, { type: 'delete_chat', chatId: chat.id });
    await waitForMessage(stranger, 'error', null, 3);

    assert.equal(openError.message, 'Diesen Chat gibt es nicht mehr.');
    assert.equal(openError.chatId, chat.id);
    assert.equal(messageError.clientMessageId, 'm1');
    assert.deepEqual(messageTypes(stranger), ['welcome', 'error', 'error', 'error']);
    send(owner, { type: 'open_chat', chatId: chat.id });
    await waitForMessage(owner, 'chat_opened');
  });

  it('sends chat list events to every tab of the key and turn events only to the tab with the chat open', async function () {
    var key = newKey();
    var activeTab = await connect(key);
    var otherTab = await connect(key);
    var chat = await createChat(activeTab);
    await waitForMessage(otherTab, 'chat_created');

    send(activeTab, { type: 'open_chat', chatId: chat.id });
    var opened = await waitForMessage(activeTab, 'chat_opened');
    send(activeTab, { type: 'message', chatId: chat.id, clientMessageId: 'm1', text: 'Wie geht das?', mode: 'fast', attachments: [] });
    var completed = await waitForMessage(activeTab, 'turn_completed');
    await waitForMessage(otherTab, 'chat_updated', function (updated) {
      return !updated.chat.running && updated.chat.title === 'Wie geht das?';
    });
    await roundTrip(otherTab);

    assert.deepEqual(opened.history, []);
    assert.equal(opened.live, null);
    assert.equal(completed.entry.status, 'completed');
    assert.deepEqual(typesBetween(activeTab, 'user_message', 'turn_completed'), [
      'user_message', 'chat_updated', 'turn_started', 'item_started', 'item_delta', 'item_completed', 'turn_completed',
    ]);
    assert.deepEqual(messageTypes(otherTab), ['welcome', 'chat_created', 'chat_updated', 'chat_updated', 'chat_updated', 'error']);

    send(otherTab, { type: 'rename_chat', chatId: chat.id, title: 'Umbenannt' });
    var renamed = await waitForMessage(activeTab, 'chat_updated', function (updated) {
      return updated.chat.title === 'Umbenannt';
    });
    send(otherTab, { type: 'delete_chat', chatId: chat.id });
    var deleted = await waitForMessage(activeTab, 'chat_deleted');
    await waitForMessage(otherTab, 'chat_deleted');

    assert.equal(renamed.chat.id, chat.id);
    assert.equal(deleted.chatId, chat.id);
  });

  it('reports request errors with the ids of the request', async function () {
    var client = await connect(newKey());
    var chat = await createChat(client);

    send(client, { type: 'message', chatId: chat.id, clientMessageId: 'leer', text: '   ', mode: 'fast', attachments: [] });
    send(client, { type: 'message', chatId: chat.id, clientMessageId: 'lang', text: 'x'.repeat(51), mode: 'fast', attachments: [] });
    send(client, { type: 'message', chatId: chat.id, clientMessageId: 'anhang', text: 'Schau', mode: 'fast', attachments: ['fehlt.js'] });
    send(client, { type: 'rename_chat', chatId: chat.id, title: '' });
    await waitForMessage(client, 'error', null, 4);

    var errors = findMessages(client, 'error');
    assert.deepEqual(errors[0], { type: 'error', message: 'Nachricht darf nicht leer sein', chatId: chat.id, clientMessageId: 'leer' });
    assert.equal(errors[1].message, 'Nachricht zu lang (max 50 Zeichen)');
    assert.equal(errors[1].clientMessageId, 'lang');
    assert.equal(errors[2].message, 'Anhang nicht gefunden: fehlt.js');
    assert.equal(errors[2].clientMessageId, 'anhang');
    assert.equal(errors[3].message, 'Der Titel muss 1 bis 80 Zeichen lang sein.');
    assert.equal(findMessages(client, 'user_message').length, 0);
  });

  it('sends ai status and usage limits to every socket', async function () {
    var firstClient = await connect(newKey());
    var secondClient = await connect(newKey());

    bridge.emit({ type: 'status', state: 'restarting', message: 'Neustart' });
    bridge.emit({ type: 'usageLimits', windows: [{ name: 'Woche', remainingPercent: 10, resetsAt: null }] });
    bridge.emit({ type: 'status', state: 'ready', message: '' });

    var clientsToCheck = [firstClient, secondClient];
    for (var clientIndex = 0; clientIndex < clientsToCheck.length; clientIndex++) {
      var status = await waitForMessage(clientsToCheck[clientIndex], 'ai_status');
      var usageLimits = await waitForMessage(clientsToCheck[clientIndex], 'usage_limits');
      assert.deepEqual(status, { type: 'ai_status', state: 'restarting', message: 'Neustart' });
      assert.deepEqual(usageLimits, { type: 'usage_limits', windows: [{ name: 'Woche', remainingPercent: 10, resetsAt: null }] });
    }
  });

  it('counts chat requests against the rate limit, open_chat and cancel only against the flood limit', async function () {
    limitedServer = await startTestServer(VAULTS, fakeBridge(), { RATE_LIMIT_PER_MIN: '2' });
    var client = await connect(newKey(), limitedServer.port);
    var chat = await createChat(client);

    for (var openIndex = 0; openIndex < 3; openIndex++) {
      send(client, { type: 'cancel', chatId: chat.id });
      send(client, { type: 'open_chat', chatId: chat.id });
      await waitForMessage(client, 'chat_opened', null, openIndex + 1);
    }
    send(client, { type: 'rename_chat', chatId: chat.id, title: 'Eins' });
    send(client, { type: 'create_chat', requestId: 'zu-viel' });
    var limitError = await waitForMessage(client, 'error');

    assert.match(limitError.message, /zu schnell/);
    assert.equal(limitError.requestId, 'zu-viel');
    assert.equal(findMessages(client, 'chat_created').length, 1);

    for (var floodIndex = 6; floodIndex < 120; floodIndex++) {
      await openUnknownChat(client, 'unbekannt-' + floodIndex);
    }
    var floodError = await openUnknownChat(client, 'zu-oft');

    assert.equal(findMessages(client, 'error').length, 116);
    assert.match(floodError.message, /zu schnell/);
  });
});

function newKey() {
  return randomBytes(32).toString('base64url');
}

function send(client, payload) {
  client.ws.send(JSON.stringify(payload));
}

function waitForMessage(client, type, matches, count = 1) {
  return new Promise(function (resolve, reject) {
    var timer = setTimeout(function () {
      reject(new Error(`timeout waiting for ${count} ${type}, saw: ${messageTypes(client)}`));
    }, WAIT_TIMEOUT_MS);

    function check() {
      var found = [];
      var candidates = findMessages(client, type);
      for (var candidateIndex = 0; candidateIndex < candidates.length; candidateIndex++) {
        if (!matches || matches(candidates[candidateIndex])) {
          found.push(candidates[candidateIndex]);
        }
      }
      if (found.length < count) {
        return false;
      }

      clearTimeout(timer);
      resolve(found[count - 1]);
      return true;
    }

    if (!check()) {
      client.checks.push(check);
    }
  });
}

function openUnknownChat(client, chatId) {
  send(client, { type: 'open_chat', chatId });
  return waitForMessage(client, 'error', function (errorMessage) {
    return errorMessage.chatId === chatId;
  });
}

async function roundTrip(client) {
  var barrierId = randomBytes(8).toString('hex');
  send(client, { type: 'open_chat', chatId: barrierId });
  await waitForMessage(client, 'error', function (errorMessage) {
    return errorMessage.chatId === barrierId;
  });
}

function findMessages(client, type) {
  var found = [];
  for (var messageIndex = 0; messageIndex < client.messages.length; messageIndex++) {
    if (client.messages[messageIndex].type === type) {
      found.push(client.messages[messageIndex]);
    }
  }
  return found;
}

function messageTypes(client) {
  var types = [];
  for (var messageIndex = 0; messageIndex < client.messages.length; messageIndex++) {
    types.push(client.messages[messageIndex].type);
  }
  return types;
}

function typesBetween(client, firstType, lastType) {
  var types = [];
  var collecting = false;
  for (var messageIndex = 0; messageIndex < client.messages.length; messageIndex++) {
    var type = client.messages[messageIndex].type;
    if (type === firstType) {
      collecting = true;
    }
    if (collecting) {
      types.push(type);
    }
    if (collecting && type === lastType) {
      return types;
    }
  }
  return types;
}
