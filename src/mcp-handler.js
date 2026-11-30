import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { SSEServerTransport } from '@modelcontextprotocol/sdk/server/sse.js';
import { z } from 'zod';
import { handleOverview } from './tools/overview.js';
import { handleSearch } from './tools/search.js';
import { handleRead, MAX_MCP_READ_LENGTH } from './tools/read.js';
import { handleListPaged } from './tools/list.js';
import { handleStatus } from './tools/status.js';

var MAX_SSE_SESSIONS = parseInt(process.env.MAX_SSE_SESSIONS || '100', 10);
// Ohne readOnlyHint schiebt die Codex CLI die Calls unter read-only Sandbox in einen Approval-Flow und bricht sie headless ab.
var READONLY_TOOL = { readOnlyHint: true, openWorldHint: false };

var sseSessions = new Map();

export function createMcpServer(vaultRegistry) {
  var server = new McpServer(
    {
      name: 'docsvault',
      version: '0.2.0',
    },
    {
      instructions: buildInstructions(vaultRegistry),
    }
  );

  for (var vaultIndex = 0; vaultIndex < vaultRegistry.length; vaultIndex++) {
    registerVaultTools(server, vaultRegistry[vaultIndex]);
  }

  return server;
}

export function buildInstructions(vaultRegistry) {
  var instructions = 'Read-only documentation vaults. Each vault has its own tool prefix.\n\n';
  instructions += 'Flow: <prefix>_overview for section names, <prefix>_search for the term, <prefix>_read for the page.\n\n';
  instructions += 'Search results are section-level. Each hit is { file, title, headings, locator, snippet, score }.\n';
  instructions += 'Pass "file" verbatim as _read\'s "path" and "locator" as its "locator" to get the exact section.\n';
  instructions += 'The heading fallback stays supported. Reading without either value returns intro plus a table of contents.\n\n';
  instructions += 'Rules:\n';
  instructions += '- Never guess or construct a path. Only use "file"/"path" values a tool returned.\n';
  instructions += '- Snippets are pointers, not the answer. Open the page before answering.\n';
  instructions += '- Thin results: search again with other words (synonym, German and English, method and concept name).\n';
  instructions += '- Concept/handbook, API reference and properties/config pages answer different parts of a question.\n';
  instructions += '  Check every relevant type, not just the first hit.\n';
  instructions += '- Tight context budget: set max_tokens on search and read.';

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
  try {
    var { StreamableHTTPServerTransport } = await import('@modelcontextprotocol/sdk/server/streamableHttp.js');
  } catch {
    res.status(500).json({ error: 'StreamableHTTPServerTransport not available in this SDK version' });
    return;
  }

  var transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined });
  var server = createMcpServer(vaultRegistry);
  await server.connect(transport);
  await transport.handleRequest(req, res);
}

function registerVaultTools(server, vault) {
  var toolPrefix = vault.toolPrefix;
  var description = vault.description;
  var vaultPath = vault.path;
  var hintReference = '';
  if (vault.searchHint) {
    hintReference = ` See this server's instructions for what lives where.`;
  }

  server.tool(
    `${toolPrefix}_overview`,
    `Sections and page counts of: ${description}\nStart here, then ${toolPrefix}_search, then ${toolPrefix}_read. With "section": its subfolders and their page counts.`,
    {
      section: z.string().optional().describe('Section name, exactly as listed without this parameter.'),
    },
    READONLY_TOOL,
    async function (params) {
      return textContent(handleOverview(vaultPath, params, vault.name));
    }
  );

  server.tool(
    `${toolPrefix}_search`,
    `Full-text search in: ${description}\nReturns hits as { file, title, headings, locator, snippet, score }, best first. Pass "file" and "locator" verbatim to ${toolPrefix}_read.${hintReference}`,
    {
      query: z.string().describe('Search terms.'),
      section: z.string().optional().describe('Limit to one section.'),
      max_results: z.number().int().min(1).max(100).optional().describe('Default 5.'),
      context_lines: z.number().int().min(0).max(20).optional().describe('Only for "detailed". Default 3.'),
      response_format: z.enum(['concise', 'detailed']).optional().describe('"detailed" adds every matching line.'),
      max_tokens: z.number().int().min(50).max(50000).optional().describe('Hard response budget.'),
    },
    READONLY_TOOL,
    async function (params) {
      return searchContent(vaultPath, params);
    }
  );

  if (vault.technicalSection) {
    server.tool(
      `${toolPrefix}_technical_search`,
      `Exact technical API search in ${vault.technicalSection}.`,
      {
        query: z.string().describe('API term.'),
        max_results: z.number().int().min(1).max(100).optional(),
        context_lines: z.number().int().min(0).max(20).optional(),
        response_format: z.enum(['concise', 'detailed']).optional(),
        max_tokens: z.number().int().min(50).max(50000).optional(),
      },
      READONLY_TOOL,
      async function (params) {
        return searchContent(vaultPath, { ...params, section: vault.technicalSection });
      }
    );
  }

  server.tool(
    `${toolPrefix}_read`,
    `Read one page of: ${description}\nUse "file" and "locator" from ${toolPrefix}_search verbatim. "heading" remains a fallback; without either, long pages return intro plus a table of contents.`,
    {
      path: z.string().describe('Exact "file" value from a search/list result, without .md.'),
      heading: z.string().optional().describe('Returns only that section. Preferred on API/properties pages.'),
      locator: z.string().optional().describe('Exact section locator from search.'),
      max_length: z.number().int().min(1).max(MAX_MCP_READ_LENGTH).optional().describe('Characters. Default 8000, capped at 25000.'),
      max_tokens: z.number().int().min(50).max(50000).optional().describe('Hard response budget.'),
    },
    READONLY_TOOL,
    async function (params) {
      var result = handleRead(vaultPath, params, MAX_MCP_READ_LENGTH);
      if (result.error) {
        return errorContent(result.error);
      }

      var text = '';
      if (result.title) {
        text += `# ${result.title}\n\n`;
      }
      if (result.source) {
        text += `Source: ${result.source}\n\n`;
      }
      text += result.content;
      // Die übrigen gekürzten Modi tragen ihren Weiter-Hinweis schon im Text.
      if (result.truncated && result.mode === 'heading') {
        text += '\n\n[section truncated, raise max_length]';
      }

      if (Number.isFinite(Number(params.max_tokens))) {
        var maxChars = Number(params.max_tokens) * 4;
        if (text.length > maxChars && result.content.includes('heading="')) {
          text = result.content;
        }
        if (text.length > maxChars) {
          text = text.slice(0, maxChars);
        }
      }
      return textContent(text);
    }
  );

  server.tool(
    `${toolPrefix}_list`,
    `Page titles in a section or subfolder of: ${description}\nSection and subfolder names come from ${toolPrefix}_overview. Long listings are capped.`,
    {
      section: z.string().describe('Section name.'),
      subfolder: z.string().optional().describe('Subfolder within the section.'),
      max_results: z.number().int().min(1).max(500).optional().describe('Default 50.'),
    },
    READONLY_TOOL,
    async function (params) {
      var result = handleListPaged(vaultPath, params);
      if (result.error) {
        return errorContent(result.error);
      }

      var text = JSON.stringify(result.files);
      if (result.truncated) {
        text += `\n${result.note}`;
      }
      return textContent(text);
    }
  );

  server.tool(
    `${toolPrefix}_status`,
    `Freshness of: ${description}\nPage count, PDF count, vault age.`,
    {},
    READONLY_TOOL,
    async function () {
      return textContent(JSON.stringify(handleStatus(vaultPath)));
    }
  );
}

function searchContent(vaultPath, params) {
  var results = handleSearch(vaultPath, params);
  if (results.error) {
    return errorContent(results.error);
  }
  return textContent(JSON.stringify(results));
}

function textContent(text) {
  return { content: [{ type: 'text', text }] };
}

function errorContent(text) {
  return { content: [{ type: 'text', text }], isError: true };
}
