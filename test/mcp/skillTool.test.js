import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { after, before, describe, it } from 'node:test';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { createMcpServer } from '../../src/mcp/mcpHandler.js';

var DOCS_SEARCH_FILE = new URL('../../codexSkills/docsSearch/SKILL.md', import.meta.url);

describe('docsvault_skill', function () {
  var client;

  before(async function () {
    client = new Client({ name: 'skill-test', version: '1.0.0' });
    var transports = InMemoryTransport.createLinkedPair();
    await createMcpServer([], { id: 'chat-1', workspaceDir: '/tmp/none', notifyFileChange: function () {} }).connect(transports[1]);
    await client.connect(transports[0]);
  });

  after(async function () {
    await client.close();
  });

  it('is read only and names the skills from codexSkills', async function () {
    var tools = (await client.listTools()).tools;
    var skillTool = null;
    for (var toolIndex = 0; toolIndex < tools.length; toolIndex++) {
      if (tools[toolIndex].name === 'docsvault_skill') {
        skillTool = tools[toolIndex];
      }
    }

    assert.deepEqual(skillTool.annotations, { readOnlyHint: true, openWorldHint: false });
    assert.equal(skillTool.inputSchema.properties.name.description, 'One of docsSearch, otrisGadgets.');
  });

  it('returns the skill text without the frontmatter', async function () {
    var result = await client.callTool({ name: 'docsvault_skill', arguments: { name: 'docsSearch' } });
    var text = result.content[0].text;

    assert.equal(result.isError, undefined);
    assert.ok(text.startsWith('# Doku systematisch durchsuchen'));
    assert.ok(readFileSync(DOCS_SEARCH_FILE, 'utf8').trimEnd().endsWith(text));
    assert.doesNotMatch(text, /^name:|^description:|^---/m);
  });

  it('answers an unknown name in German with the valid names', async function () {
    var result = await client.callTool({ name: 'docsvault_skill', arguments: { name: 'otris-gadgets' } });

    assert.equal(result.isError, true);
    assert.equal(result.content[0].text, 'Unbekannter Skill "otris-gadgets". Gültig sind: docsSearch, otrisGadgets.');
  });
});
