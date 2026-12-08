import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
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
    assert.equal(skillTool.inputSchema.properties.name.description, 'One of codeStyle, docsSearch.');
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
    var result = await client.callTool({ name: 'docsvault_skill', arguments: { name: 'gibtEsNicht' } });

    assert.equal(result.isError, true);
    assert.equal(result.content[0].text, 'Unbekannter Skill "gibtEsNicht". Gültig sind: codeStyle, docsSearch.');
  });
});

describe('SKILLS_DIR', function () {
  it('adds the skills of a deployment folder after the built in ones', async function () {
    var skillsDir = mkdtempSync(join(tmpdir(), 'docsvault-skills-'));
    mkdirSync(join(skillsDir, 'widgets'));
    writeFileSync(join(skillsDir, 'widgets', 'SKILL.md'), '---\nname: widgets\ndescription: Widgets bauen.\n---\n\n# Widgets\n\nText\n');
    mkdirSync(join(skillsDir, '.git'));
    mkdirSync(join(skillsDir, 'leer'));
    writeFileSync(join(skillsDir, 'README.md'), '# Skills\n');
    process.env.SKILLS_DIR = skillsDir;
    try {
      var { CODEX_SKILLS } = await import('../../src/mcp/skillTool.js?skillsDir');
      var names = [];
      for (var skillIndex = 0; skillIndex < CODEX_SKILLS.length; skillIndex++) {
        names.push(CODEX_SKILLS[skillIndex].name);
      }

      assert.deepEqual(names, ['codeStyle', 'docsSearch', 'widgets']);
      assert.equal(CODEX_SKILLS[2].text, '# Widgets\n\nText');
    } finally {
      delete process.env.SKILLS_DIR;
      rmSync(skillsDir, { recursive: true, force: true });
    }
  });

  it('starts with the built in skills when the folder does not exist', async function () {
    process.env.SKILLS_DIR = join(tmpdir(), 'docsvault-skills-gibtEsNicht');
    try {
      var { CODEX_SKILLS } = await import('../../src/mcp/skillTool.js?missingSkillsDir');

      assert.equal(CODEX_SKILLS.length, 2);
    } finally {
      delete process.env.SKILLS_DIR;
    }
  });
});
