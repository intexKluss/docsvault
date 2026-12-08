import { createRequire } from 'node:module';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { SSEServerTransport } from '@modelcontextprotocol/sdk/server/sse.js';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import { z } from 'zod';
import { readIntEnv } from '../http/env.js';
import { registerCheckTool } from './checkTool.js';
import { handleList, DEFAULT_LIST_LIMIT, MAX_LIST_LIMIT } from './list.js';
import { handleOverview } from './overview.js';
import { handleRead } from './read.js';
import { handleSearch } from './search.js';
import { registerSkillTool } from './skillTool.js';
import { READONLY_TOOL, textContent } from './toolShared.js';
import { registerWorkspaceTools } from './workspaceTools.js';
import { DEFAULT_READ_LENGTH, DEFAULT_MAX_RESULTS, MAX_READ_LENGTH, MAX_RESULTS } from '../vault/vault.js';

var require = createRequire(import.meta.url);
var PACKAGE_VERSION = require('../../package.json').version;
var MAX_SSE_SESSIONS = readIntEnv('MAX_SSE_SESSIONS', 100);
var LOOPBACK_ADDRESSES = ['127.0.0.1', '::1', '::ffff:127.0.0.1'];
var TOO_MANY_SSE_SESSIONS_MESSAGE = 'Zu viele offene SSE Verbindungen. Versuch es später noch einmal.';
var MISSING_SESSION_ID_MESSAGE = 'Der Parameter sessionId fehlt.';
var UNKNOWN_SSE_SESSION_MESSAGE = 'Diese SSE Sitzung gibt es nicht.';
var NO_HITS_MESSAGE = 'Keine Treffer.';
var BASE_INSTRUCTIONS = `Read-only documentation. Every vault has its own tool prefix.
<prefix>_overview lists the sections, <prefix>_search finds sections, <prefix>_read opens one.
A search hit is two lines: the path, then locator, heading and snippet. Pass path and locator verbatim to _read.

Rules:
- Never construct a path, only use paths a tool returned.
- Snippets only point to the answer, read the section before answering.
- Weak hits: search again with other words, German and English.
- Handbooks, API reference and properties answer different parts of a question, check each relevant type.`;

var sseSessions = new Map();

export function createMcpServer(vaultRegistry, chat) {
  var server = new McpServer({ name: 'docsvault', version: PACKAGE_VERSION }, { instructions: buildInstructions(vaultRegistry) });
  for (var vaultIndex = 0; vaultIndex < vaultRegistry.length; vaultIndex++) {
    registerVaultTools(server, vaultRegistry[vaultIndex]);
  }
  registerCheckTool(server, chat);
  if (chat) {
    registerWorkspaceTools(server, chat);
    registerSkillTool(server);
  }
  return server;
}

export async function handleSseGet(req, res, vaultRegistry) {
  if (sseSessions.size >= MAX_SSE_SESSIONS) {
    res.status(503).json({ error: TOO_MANY_SSE_SESSIONS_MESSAGE });
    return;
  }

  var transport = new SSEServerTransport('/messages', res);
  var server = createMcpServer(vaultRegistry);
  sseSessions.set(transport.sessionId, transport);
  res.on('close', function () {
    sseSessions.delete(transport.sessionId);
    transport.close().catch(function () {});
    server.close().catch(function () {});
  });

  await server.connect(transport);
}

export async function handleSsePost(req, res) {
  var sessionId = req.query.sessionId;
  if (!sessionId || typeof sessionId !== 'string') {
    res.status(400).json({ error: MISSING_SESSION_ID_MESSAGE });
    return;
  }

  var transport = sseSessions.get(sessionId);
  if (!transport) {
    res.status(400).json({ error: UNKNOWN_SSE_SESSION_MESSAGE });
    return;
  }

  await transport.handlePostMessage(req, res);
}

export async function handleStreamablePost(req, res, vaultRegistry) {
  var transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined });
  var server = createMcpServer(vaultRegistry);
  await server.connect(transport);
  await transport.handleRequest(req, res);
}

export async function handleChatMcpPost(req, res, vaultRegistry, chatStore, chatService) {
  if (!LOOPBACK_ADDRESSES.includes(req.socket.remoteAddress) || !LOOPBACK_ADDRESSES.includes(req.ip)) {
    res.writeHead(403).end();
    return;
  }

  var chatEntry = chatStore.findChatByMcpToken(req.params.mcpToken);
  if (!chatEntry) {
    res.writeHead(404).end();
    return;
  }

  var chat = {
    id: chatEntry.meta.id,
    workspaceDir: chatStore.workspaceDir(chatEntry.keyHash, chatEntry.meta.id),
    notifyFileChange: function (change) {
      chatService.notifyFileChange(chatEntry.keyHash, chatEntry.meta.id, change, 'agent');
    },
  };
  var transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined });
  var server = createMcpServer(vaultRegistry, chat);
  await server.connect(transport);
  await transport.handleRequest(req, res);
}

function buildInstructions(vaultRegistry) {
  var instructions = BASE_INSTRUCTIONS;
  if (vaultRegistry.length) {
    instructions += '\n\nVaults:';
    for (var vaultIndex = 0; vaultIndex < vaultRegistry.length; vaultIndex++) {
      var vault = vaultRegistry[vaultIndex];
      instructions += `\n- ${vault.toolPrefix}_*: ${vault.description}`;
      if (vault.searchHint) {
        instructions += `\n  ${vault.searchHint}`;
      }
    }
  }
  return instructions;
}

function registerVaultTools(server, vault) {
  server.tool(
    `${vault.toolPrefix}_overview`,
    `Sections of ${vault.description}\nStart here. With section: its subfolders.`,
    {
      section: z.string().optional().describe('Section name as listed.'),
    },
    READONLY_TOOL,
    async function (params) {
      var overview = handleOverview(vault.path, params, vault.name);
      if (overview.error) {
        return errorContent(overview.error);
      }

      return textContent(overview);
    }
  );

  server.tool(
    `${vault.toolPrefix}_search`,
    `Search ${vault.name}. Best hits first.`,
    {
      query: z.string().max(300).describe('Search terms.'),
      section: z.string().optional().describe('Limit to one section.'),
      max_results: z.number().optional().describe(`Default ${DEFAULT_MAX_RESULTS}, at most ${MAX_RESULTS}.`),
    },
    READONLY_TOOL,
    async function (params) {
      var results = handleSearch(vault.path, params);
      if (results.error) {
        return errorContent(results.error);
      }

      if (results.length === 0) {
        return textContent(NO_HITS_MESSAGE);
      }

      var text = '';
      for (var resultIndex = 0; resultIndex < results.length; resultIndex++) {
        var hit = results[resultIndex];
        text += `${hit.file}\n  ${hit.locator} ${hit.heading}: ${hit.snippet}\n`;
      }
      return textContent(text.trimEnd());
    }
  );

  server.tool(
    `${vault.toolPrefix}_read`,
    `Read a page of ${vault.name}. Without locator long pages return intro and section list.`,
    {
      path: z.string().describe('Path from search or list.'),
      locator: z.string().optional().describe('Locator from search or the section list.'),
      heading: z.string().optional().describe('Section heading, alternative to locator.'),
      max_length: z.number().optional().describe(`Characters, default ${DEFAULT_READ_LENGTH}, at most ${MAX_READ_LENGTH}.`),
    },
    READONLY_TOOL,
    async function (params) {
      var doc = handleRead(vault.path, params);
      if (doc.error) {
        return errorContent(doc.error);
      }

      var text = doc.content;
      if (doc.source) {
        text = `Quelle: ${doc.source}\n\n${text}`;
      }
      if (doc.truncated && doc.mode === 'heading') {
        text += '\n\n[Abschnitt gekürzt, max_length erhöhen]';
      }
      return textContent(text);
    }
  );

  server.tool(
    `${vault.toolPrefix}_list`,
    `Pages in a section or subfolder of ${vault.name}.`,
    {
      section: z.string().describe('Section name.'),
      subfolder: z.string().optional().describe('Subfolder within the section.'),
      max_results: z.number().optional().describe(`Default ${DEFAULT_LIST_LIMIT}, at most ${MAX_LIST_LIMIT}.`),
    },
    READONLY_TOOL,
    async function (params) {
      var listing = handleList(vault.path, params);
      if (listing.error) {
        return errorContent(listing.error);
      }

      var text = '';
      for (var fileIndex = 0; fileIndex < listing.files.length; fileIndex++) {
        text += listing.files[fileIndex].path + '\n';
      }
      if (listing.truncated) {
        text += listing.note;
      }
      return textContent(text.trimEnd());
    }
  );
}

function errorContent(text) {
  return { content: [{ type: 'text', text }], isError: true };
}
