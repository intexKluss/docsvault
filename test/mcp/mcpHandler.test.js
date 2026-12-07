import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { describe, it, after } from 'node:test';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { createMcpServer } from '../../src/mcp/mcpHandler.js';
import { createTempVaultsRoot } from '../helpers/tempVault.js';

var REGISTRY = [
  { name: 'otris', description: 'otris Docs', toolPrefix: 'otris', path: '/tmp/otris' },
  { name: 'Intex Regeln', description: 'Firmenregeln', toolPrefix: 'intex_regeln', path: '/tmp/intex' },
];
var LONG_TOC_HEADING = 'Eine außergewöhnlich lange Überschrift die im finalen MCP Text niemals abgeschnitten werden darf';
var mcpVault = createTempVaultsRoot({
  otris: {
    files: {
      'general/Other.md': '# Other\n\nMCP general documentation.',
      'long/Read.md': '---\ntitle: Ein außergewöhnlich langer MCP Titel für das harte Antwortbudget\nsource: https://example.com/eine/außergewöhnlich/lange/source/unter/engem/budget\n---\n# Read\n\n## ' + LONG_TOC_HEADING + '\n\n' + 'Inhalt '.repeat(100) + '\n\n## Zwei\n\nInhalt.\n\n## Drei\n\nInhalt.\n\n## Vier\n\nInhalt.\n\n## Fünf\n\nInhalt.',
    },
  },
});
var MCP_VAULT_ROOT = mcpVault.root;
var registryTools = createMcpServer(REGISTRY)._registeredTools;
after(mcpVault.cleanup);

describe('MCP Handler', function () {
  it('accepts a vault registry', function () {
    var server = createMcpServer(REGISTRY);
    assert.ok(server);
    assert.ok(typeof server.tool === 'function');
  });

  it('registers the four tools for every vault and docsvault_check once', function () {
    var names = Object.keys(registryTools);
    var prefixes = ['otris', 'intex_regeln'];
    var suffixes = ['overview', 'search', 'read', 'list'];

    for (var prefixIndex = 0; prefixIndex < prefixes.length; prefixIndex++) {
      for (var suffixIndex = 0; suffixIndex < suffixes.length; suffixIndex++) {
        var toolName = `${prefixes[prefixIndex]}_${suffixes[suffixIndex]}`;
        assert.ok(names.includes(toolName), `missing ${toolName}`);
      }
    }
    assert.ok(names.includes('docsvault_check'));
    assert.equal(names.length, 9);
  });

  it('names the vault description only in the overview tool', function () {
    assert.ok(registryTools.otris_overview.description.includes('otris Docs'));
    assert.ok(registryTools.intex_regeln_overview.description.includes('Firmenregeln'));
    assert.ok(!registryTools.otris_search.description.includes('otris Docs'));
  });

  it('reports the version from package.json', async function () {
    var packageJson = JSON.parse(readFileSync(new URL('../../package.json', import.meta.url), 'utf8'));
    var client = new Client({ name: 'version-test', version: '1.0.0' });
    var transports = InMemoryTransport.createLinkedPair();
    await createMcpServer([]).connect(transports[1]);
    await client.connect(transports[0]);

    assert.deepEqual(client.getServerVersion(), { name: 'docsvault', version: packageJson.version });
    await client.close();
  });

  it('keeps docsvault_check with an empty registry', function () {
    var server = createMcpServer([]);
    assert.deepEqual(Object.keys(server._registeredTools), ['docsvault_check']);
  });

  it('keeps all tool descriptions of one vault under 300 tokens', function () {
    var names = Object.keys(registryTools);
    var chars = 0;
    for (var nameIndex = 0; nameIndex < names.length; nameIndex++) {
      if (!names[nameIndex].startsWith('otris_')) {
        continue;
      }

      var tool = registryTools[names[nameIndex]];
      chars += tool.description.length;
      var shape = tool.inputSchema.shape;
      var fields = Object.keys(shape);
      for (var fieldIndex = 0; fieldIndex < fields.length; fieldIndex++) {
        chars += (shape[fields[fieldIndex]].description || '').length;
      }
    }
    assert.ok(Math.round(chars / 4) < 300, `tool descriptions zu groß: ~${Math.round(chars / 4)} tokens`);
  });

  it('read accepts optional heading and locator params and any max_length', function () {
    var schema = registryTools.otris_read.inputSchema;
    assert.ok(schema, 'read tool should have an input schema');
    assert.ok(schema.shape.locator, 'read tool should declare locator');
    assert.ok(schema.safeParse({ path: 'a/b' }).success);
    assert.ok(schema.safeParse({ path: 'a/b', heading: 'Intro' }).success);
    assert.ok(schema.safeParse({ path: 'a/b', locator: 'L12' }).success);
    assert.ok(schema.safeParse({ path: 'a/b', max_length: 26000 }).success);
    assert.ok(schema.safeParse({ path: 'a/b', max_length: 0 }).success);
    assert.match(schema.shape.max_length.description, /at most 25000/);
  });

  it('search accepts any max_results and names the limit', function () {
    var schema = registryTools.otris_search.inputSchema;
    assert.ok(schema, 'search tool should have an input schema');
    assert.ok(schema.safeParse({ query: 'x' }).success);
    assert.ok(schema.safeParse({ query: 'x', max_results: 150 }).success);
    assert.ok(schema.safeParse({ query: 'x', max_results: 0 }).success);
    assert.match(schema.shape.max_results.description, /at most 100/);
  });

  it('clamps too large limits over the MCP protocol instead of failing the call', async function () {
    var vaultPath = `${MCP_VAULT_ROOT}/otris`;
    var server = createMcpServer([{ name: 'otris', description: 'otris Docs', toolPrefix: 'otris', path: vaultPath }]);
    var client = new Client({ name: 'clamp-test', version: '1.0.0' });
    var transports = InMemoryTransport.createLinkedPair();
    await server.connect(transports[1]);
    await client.connect(transports[0]);

    var read = await client.callTool({ name: 'otris_read', arguments: { path: 'general/Other', max_length: 26000 } });
    var search = await client.callTool({ name: 'otris_search', arguments: { query: 'general documentation', max_results: 500 } });
    var list = await client.callTool({ name: 'otris_list', arguments: { section: 'general', max_results: 9000 } });
    await client.close();

    assert.ok(!read.isError, read.content[0].text);
    assert.match(read.content[0].text, /MCP general documentation/);
    assert.ok(!search.isError, search.content[0].text);
    assert.equal(search.content[0].text, 'general/Other\n  L1 Other: MCP general documentation.');
    assert.ok(!list.isError, list.content[0].text);
    assert.equal(list.content[0].text, 'general/Other');
  });

  it('marks an unknown overview section as a tool error', async function () {
    var vaultPath = `${MCP_VAULT_ROOT}/otris`;
    var server = createMcpServer([{ name: 'otris', description: 'otris Docs', toolPrefix: 'otris', path: vaultPath }]);
    var result = await server._registeredTools.otris_overview.handler({ section: 'nope' });

    assert.equal(result.isError, true);
    assert.equal(result.content[0].text, 'Section "nope" not found. Valid sections: general, long. Use the overview tool for subfolders.');
  });

  it('returns search hits as a path line and a locator line', async function () {
    var vaultPath = `${MCP_VAULT_ROOT}/otris`;
    var server = createMcpServer([{ name: 'otris', description: 'otris Docs', toolPrefix: 'otris', path: vaultPath }]);
    var result = await server._registeredTools.otris_search.handler({ query: 'general documentation' });

    assert.equal(result.content[0].text, 'general/Other\n  L1 Other: MCP general documentation.');
  });

  it('lists the sections of a cut page with their locator', async function () {
    var vaultPath = `${MCP_VAULT_ROOT}/otris`;
    var server = createMcpServer([{ name: 'otris', description: 'otris Docs', toolPrefix: 'otris', path: vaultPath }]);
    var result = await server._registeredTools.otris_read.handler({ path: 'long/Read', max_length: 400 });
    var text = result.content[0].text;

    assert.match(text, /^Source: https:\/\/example\.com/);
    assert.ok(!text.includes('Ein außergewöhnlich langer MCP Titel'), 'der Titel steht schon als Überschrift auf der Seite');
    assert.ok(text.includes(LONG_TOC_HEADING), 'TOC Heading darf nicht abgeschnitten werden');
    assert.match(text, /\nL\d+ Zwei\n/);
  });

  it('list accepts any max_results and names the limit', function () {
    var schema = registryTools.otris_list.inputSchema;
    assert.ok(schema.safeParse({ section: 'a', max_results: 10 }).success);
    assert.ok(schema.safeParse({ section: 'a', max_results: 501 }).success);
    assert.match(schema.shape.max_results.description, /at most 500/);
  });

  describe('instructions', function () {
    it('carries the research method once per server', async function () {
      var text = await readInstructions(REGISTRY);
      assert.match(text, /Never construct a path/i);
      assert.match(text, /search again/i);
      assert.match(text, /check each relevant type/i);
      assert.match(text, /_overview.+_search.+_read/s);
    });

    it('embeds the vault-specific searchHint when present', async function () {
      var text = await readInstructions([
        { name: 'otris', description: 'otris Docs', toolPrefix: 'otris', searchHint: 'Check All Properties first.', path: '/tmp/otris' },
      ]);
      assert.ok(text.includes('Check All Properties first.'));
      assert.ok(text.includes('otris_*'));
    });

    it('omits vault guidance when no searchHint', async function () {
      var text = await readInstructions(REGISTRY);
      assert.ok(!text.includes('Check All Properties first.'));
    });
  });
});

async function readInstructions(registry) {
  var server = createMcpServer(registry);
  var client = new Client({ name: 'instructions-test', version: '1.0.0' });
  var transports = InMemoryTransport.createLinkedPair();
  await server.connect(transports[1]);
  await client.connect(transports[0]);

  var instructions = client.getInstructions();
  await client.close();
  return instructions;
}
