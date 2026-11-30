import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { SSEServerTransport } from '@modelcontextprotocol/sdk/server/sse.js';
import { z } from 'zod';
import { readIntEnv } from './env.js';
import { handleListPaged, DEFAULT_LIST_LIMIT, MAX_LIST_LIMIT } from './tools/list.js';
import { handleOverview } from './tools/overview.js';
import { handleRead, MAX_MCP_READ_LENGTH } from './tools/read.js';
import { handleSearch } from './tools/search.js';
import { handleStatus } from './tools/status.js';
import {
  DEFAULT_READ_LENGTH,
  DEFAULT_MAX_RESULTS,
  MAX_RESULTS,
  DEFAULT_CONTEXT_LINES,
  MAX_CONTEXT_LINES,
  MIN_TOKEN_BUDGET,
  MAX_TOKEN_BUDGET,
  CHARS_PER_TOKEN,
} from './tools/vault.js';

var MAX_SSE_SESSIONS = readIntEnv('MAX_SSE_SESSIONS', 100);
// without readOnlyHint the codex cli moves calls from a read-only sandbox into an approval flow and cancels them headless
var READONLY_TOOL = { readOnlyHint: true, openWorldHint: false };
var MAX_RESULTS_SCHEMA = z.number().int().min(1).max(MAX_RESULTS).optional();
var CONTEXT_LINES_SCHEMA = z.number().int().min(0).max(MAX_CONTEXT_LINES).optional();
var RESPONSE_FORMAT_SCHEMA = z.enum(['concise', 'detailed']).optional();
var MAX_TOKENS_SCHEMA = z.number().int().min(MIN_TOKEN_BUDGET).max(MAX_TOKEN_BUDGET).optional();
var BASE_INSTRUCTIONS = `Read-only documentation vaults. Each vault has its own tool prefix.

Flow: <prefix>_overview for section names, <prefix>_search for the term, <prefix>_read for the page.

Search results are section-level. Each hit is { file, title, headings, locator, snippet, score }.
Pass "file" verbatim as _read's "path" and "locator" as its "locator" to get the exact section.
The heading fallback stays supported. Reading without either value returns intro plus a table of contents.

Rules:
- Never guess or construct a path. Only use "file"/"path" values a tool returned.
- Snippets are pointers, not the answer. Open the page before answering.
- Thin results: search again with other words (synonym, German and English, method and concept name).
- Concept/handbook, API reference and properties/config pages answer different parts of a question.
  Check every relevant type, not just the first hit.
- Tight context budget: set max_tokens on search and read.`;

var sseSessions = new Map();

export function createMcpServer(vaultRegistry) {
  var server = new McpServer({ name: 'docsvault', version: '0.2.0' }, { instructions: buildInstructions(vaultRegistry) });
  for (var vaultIndex = 0; vaultIndex < vaultRegistry.length; vaultIndex++) {
    registerVaultTools(server, vaultRegistry[vaultIndex]);
  }
  return server;
}

export async function handleSseGet(req, res, vaultRegistry) {
  if (sseSessions.size >= MAX_SSE_SESSIONS) {
    res.status(503).json({ error: 'Too many active SSE sessions. Try again later.' });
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
    res.status(400).json({ error: 'Missing sessionId parameter' });
    return;
  }

  var transport = sseSessions.get(sessionId);
  if (!transport) {
    res.status(400).json({ error: 'No active SSE session' });
    return;
  }

  await transport.handlePostMessage(req, res);
}

export async function handleStreamablePost(req, res, vaultRegistry) {
  // loaded on demand so the stdio server does not pull in the http transport
  var { StreamableHTTPServerTransport } = await import('@modelcontextprotocol/sdk/server/streamableHttp.js');
  var transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined });
  var server = createMcpServer(vaultRegistry);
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
  var hintReference = '';
  if (vault.searchHint) {
    hintReference = ` See this server's instructions for what lives where.`;
  }

  server.tool(
    `${vault.toolPrefix}_overview`,
    `Sections and page counts of: ${vault.description}\nStart here, then ${vault.toolPrefix}_search, then ${vault.toolPrefix}_read. With "section": its subfolders and their page counts.`,
    {
      section: z.string().optional().describe('Section name, exactly as listed without this parameter.'),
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
    `Full-text search in: ${vault.description}\nReturns hits as { file, title, headings, locator, snippet, score }, best first. Pass "file" and "locator" verbatim to ${vault.toolPrefix}_read.${hintReference}`,
    {
      query: z.string().describe('Search terms.'),
      section: z.string().optional().describe('Limit to one section.'),
      max_results: MAX_RESULTS_SCHEMA.describe(`Default ${DEFAULT_MAX_RESULTS}.`),
      context_lines: CONTEXT_LINES_SCHEMA.describe(`Only for "detailed". Default ${DEFAULT_CONTEXT_LINES}.`),
      response_format: RESPONSE_FORMAT_SCHEMA.describe('"detailed" adds every matching line.'),
      max_tokens: MAX_TOKENS_SCHEMA.describe('Hard response budget.'),
    },
    READONLY_TOOL,
    async function (params) {
      return searchContent(vault.path, params);
    }
  );

  if (vault.technicalSection) {
    server.tool(
      `${vault.toolPrefix}_technical_search`,
      `Exact technical API search in ${vault.technicalSection}.`,
      {
        query: z.string().describe('API term.'),
        max_results: MAX_RESULTS_SCHEMA,
        context_lines: CONTEXT_LINES_SCHEMA,
        response_format: RESPONSE_FORMAT_SCHEMA,
        max_tokens: MAX_TOKENS_SCHEMA,
      },
      READONLY_TOOL,
      async function (params) {
        return searchContent(vault.path, { ...params, section: vault.technicalSection });
      }
    );
  }

  server.tool(
    `${vault.toolPrefix}_read`,
    `Read one page of: ${vault.description}\nUse "file" and "locator" from ${vault.toolPrefix}_search verbatim. "heading" remains a fallback; without either, long pages return intro plus a table of contents.`,
    {
      path: z.string().describe('Exact "file" value from a search/list result, without .md.'),
      heading: z.string().optional().describe('Returns only that section. Preferred on API/properties pages.'),
      locator: z.string().optional().describe('Exact section locator from search.'),
      max_length: z.number().int().min(1).max(MAX_MCP_READ_LENGTH).optional().describe(`Characters. Default ${DEFAULT_READ_LENGTH}, capped at ${MAX_MCP_READ_LENGTH}.`),
      max_tokens: MAX_TOKENS_SCHEMA.describe('Hard response budget.'),
    },
    READONLY_TOOL,
    async function (params) {
      var doc = handleRead(vault.path, params, MAX_MCP_READ_LENGTH);
      if (doc.error) {
        return errorContent(doc.error);
      }

      var text = '';
      if (doc.title) {
        text += `# ${doc.title}\n\n`;
      }
      if (doc.source) {
        text += `Source: ${doc.source}\n\n`;
      }
      text += doc.content;
      // the other truncated modes already carry their follow-up hint in the text
      if (doc.truncated && doc.mode === 'heading') {
        text += '\n\n[section truncated, raise max_length]';
      }

      if (params.max_tokens) {
        var maxChars = params.max_tokens * CHARS_PER_TOKEN;
        if (text.length > maxChars && doc.content.includes('heading="')) {
          text = doc.content;
        }
        if (text.length > maxChars) {
          text = text.slice(0, maxChars);
        }
      }
      return textContent(text);
    }
  );

  server.tool(
    `${vault.toolPrefix}_list`,
    `Page titles in a section or subfolder of: ${vault.description}\nSection and subfolder names come from ${vault.toolPrefix}_overview. Long listings are capped.`,
    {
      section: z.string().describe('Section name.'),
      subfolder: z.string().optional().describe('Subfolder within the section.'),
      max_results: z.number().int().min(1).max(MAX_LIST_LIMIT).optional().describe(`Default ${DEFAULT_LIST_LIMIT}.`),
    },
    READONLY_TOOL,
    async function (params) {
      var listing = handleListPaged(vault.path, params);
      if (listing.error) {
        return errorContent(listing.error);
      }

      var text = JSON.stringify(listing.files);
      if (listing.truncated) {
        text += `\n${listing.note}`;
      }
      return textContent(text);
    }
  );

  server.tool(
    `${vault.toolPrefix}_status`,
    `Freshness of: ${vault.description}\nPage count, PDF count, vault age.`,
    {},
    READONLY_TOOL,
    async function () {
      return textContent(JSON.stringify(handleStatus(vault.path)));
    }
  );
}

function errorContent(text) {
  return { content: [{ type: 'text', text }], isError: true };
}

function textContent(text) {
  return { content: [{ type: 'text', text }] };
}

function searchContent(vaultPath, params) {
  var results = handleSearch(vaultPath, params);
  if (results.error) {
    return errorContent(results.error);
  }

  return textContent(JSON.stringify(results));
}
