import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, describe, it } from 'node:test';
import express from 'express';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { ChatStore, hashBrowserKey } from '../../src/chat/chatStore.js';
import { handleChatMcpPost } from '../../src/mcp/mcpHandler.js';
import { startTestServer } from '../helpers/testServer.js';

var REGISTRY = [
  { name: 'otris', description: 'otris Docs', toolPrefix: 'otris', path: '/tmp/otris' },
  { name: 'Intex Regeln', description: 'Firmenregeln', toolPrefix: 'intex_regeln', path: '/tmp/intex' },
];
var BROWSER_KEY = 'a'.repeat(43);

describe('MCP chat endpoint', function () {
  var dataDir;
  var chatStore;
  var keyHash;
  var chat;
  var notified = [];
  var chatService = {
    notifyFileChange: function (changeKeyHash, chatId, change, source) {
      notified.push({ keyHash: changeKeyHash, chatId, change, source });
    },
  };
  var httpServer;
  var baseUrl;

  before(async function () {
    dataDir = mkdtempSync(join(tmpdir(), 'docsvault-chat-mcp-'));
    chatStore = new ChatStore(dataDir);
    keyHash = hashBrowserKey(BROWSER_KEY);
    chat = chatStore.createChat(keyHash);

    var app = express();
    app.post('/mcp/chat/:mcpToken', function (req, res) {
      return handleChatMcpPost(req, res, REGISTRY, chatStore, chatService);
    });
    await new Promise(function (resolve) {
      httpServer = app.listen(0, '127.0.0.1', resolve);
    });
    baseUrl = `http://127.0.0.1:${httpServer.address().port}`;
  });

  after(function () {
    httpServer.closeAllConnections();
    httpServer.close();
    rmSync(dataDir, { recursive: true, force: true });
  });

  it('answers 404 for an unknown token', async function () {
    var response = await fetch(`${baseUrl}/mcp/chat/${'0'.repeat(64)}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream' },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list' }),
    });

    assert.equal(response.status, 404);
  });

  it('answers 403 for callers that are not on loopback', async function () {
    var remote = await callDirectly('10.1.2.3', '10.1.2.3');
    var behindLocalProxy = await callDirectly('127.0.0.1', '10.1.2.3');

    assert.equal(remote, 403);
    assert.equal(behindLocalProxy, 403);
  });

  it('offers the tools of every vault, the workspace tools, docsvault_skill and docsvault_check', async function () {
    var client = await connectClient(`${baseUrl}/mcp/chat/${chat.mcpToken}`);
    var tools = (await client.listTools()).tools;
    await client.close();

    var names = [];
    for (var toolIndex = 0; toolIndex < tools.length; toolIndex++) {
      names.push(tools[toolIndex].name);
    }
    assert.deepEqual(names.sort(), [
      'docsvault_check',
      'docsvault_skill',
      'intex_regeln_list',
      'intex_regeln_overview',
      'intex_regeln_read',
      'intex_regeln_search',
      'otris_list',
      'otris_overview',
      'otris_read',
      'otris_search',
      'workspace_delete',
      'workspace_list',
      'workspace_read',
      'workspace_write',
    ]);
  });

  it('writes into the folder of the chat and tells the chat service', async function () {
    var client = await connectClient(`${baseUrl}/mcp/chat/${chat.mcpToken}`);
    var result = await client.callTool({ name: 'workspace_write', arguments: { path: 'a.js', content: 'var a = 1;' } });
    await client.close();

    assert.equal(result.content[0].text, 'Gespeichert: a.js (neu, 10 Bytes)');
    assert.equal(readFileSync(join(chatStore.workspaceDir(keyHash, chat.id), 'a.js'), 'utf8'), 'var a = 1;');
    assert.equal(notified.length, 1);
    assert.equal(notified[0].keyHash, keyHash);
    assert.equal(notified[0].chatId, chat.id);
    assert.equal(notified[0].source, 'agent');
    assert.equal(notified[0].change.path, 'a.js');
  });

  async function callDirectly(remoteAddress, ip) {
    var response = {
      status: 0,
      writeHead: function (status) {
        response.status = status;
        return response;
      },
      end: function () {},
    };
    var req = { socket: { remoteAddress }, ip, params: { mcpToken: chat.mcpToken } };
    await handleChatMcpPost(req, response, REGISTRY, chatStore, chatService);
    return response.status;
  }
});

describe('MCP for external clients', function () {
  var testServer;

  before(async function () {
    testServer = await startTestServer({
      otris: { meta: { name: 'otris', toolPrefix: 'otris', description: 'otris Doku' }, files: { 'api/DocFile.md': '# DocFile\n\nKlasse.' } },
    });
  });

  after(function () {
    testServer.close();
  });

  it('offers the vault tools and docsvault_check but no workspace tools', async function () {
    var client = await connectClient(`http://127.0.0.1:${testServer.port}/mcp`);
    var tools = (await client.listTools()).tools;
    await client.close();

    var names = [];
    for (var toolIndex = 0; toolIndex < tools.length; toolIndex++) {
      names.push(tools[toolIndex].name);
    }
    assert.deepEqual(names.sort(), ['docsvault_check', 'otris_list', 'otris_overview', 'otris_read', 'otris_search']);
  });

  it('answers 404 on the chat endpoint for an unknown token', async function () {
    var response = await fetch(`http://127.0.0.1:${testServer.port}/mcp/chat/${'0'.repeat(64)}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream' },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list' }),
    });

    assert.equal(response.status, 404);
  });
});

async function connectClient(url) {
  var client = new Client({ name: 'chat-endpoint-test', version: '1.0.0' });
  await client.connect(new StreamableHTTPClientTransport(new URL(url)));
  return client;
}
