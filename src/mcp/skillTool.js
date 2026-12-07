import { readdirSync, readFileSync } from 'node:fs';
import { z } from 'zod';
import { readFrontmatter } from '../vault/searchIndex.js';
import { READONLY_TOOL, textContent } from './toolShared.js';

var SKILLS_DIR = new URL('../../codexSkills/', import.meta.url);

export var CODEX_SKILLS = readCodexSkills();

export function registerSkillTool(server) {
  var skillNames = CODEX_SKILLS[0].name;
  for (var skillIndex = 1; skillIndex < CODEX_SKILLS.length; skillIndex++) {
    skillNames += ', ' + CODEX_SKILLS[skillIndex].name;
  }

  server.tool(
    'docsvault_skill',
    'Read the instructions of a skill listed in the system prompt.',
    {
      name: z.string().max(100).describe(`One of ${skillNames}.`),
    },
    READONLY_TOOL,
    async function (params) {
      for (var skillIndex = 0; skillIndex < CODEX_SKILLS.length; skillIndex++) {
        if (CODEX_SKILLS[skillIndex].name === params.name) {
          return textContent(CODEX_SKILLS[skillIndex].text);
        }
      }
      throw new Error(`Unbekannter Skill "${params.name}". Gültig sind: ${skillNames}.`);
    }
  );
}

function readCodexSkills() {
  var skills = [];
  var folderNames = readdirSync(SKILLS_DIR).sort();
  for (var folderIndex = 0; folderIndex < folderNames.length; folderIndex++) {
    var raw = readFileSync(new URL(`${folderNames[folderIndex]}/SKILL.md`, SKILLS_DIR), 'utf8');
    var lines = raw.split('\n');
    var frontmatter = readFrontmatter(lines);
    var bodyOffset = 0;
    for (var lineIndex = 0; lineIndex < frontmatter.bodyStart; lineIndex++) {
      bodyOffset += lines[lineIndex].length + 1;
    }
    skills.push({ name: frontmatter.fields.name, description: frontmatter.fields.description, text: raw.slice(bodyOffset).trim() });
  }
  return skills;
}
