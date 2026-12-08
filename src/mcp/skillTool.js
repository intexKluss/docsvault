import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { z } from 'zod';
import { readFrontmatter } from '../vault/searchIndex.js';
import { READONLY_TOOL, textContent } from './toolShared.js';

var SKILL_DIRS = [fileURLToPath(new URL('../../codexSkills/', import.meta.url))];
if (process.env.SKILLS_DIR && existsSync(process.env.SKILLS_DIR)) {
  SKILL_DIRS.push(process.env.SKILLS_DIR);
} else if (process.env.SKILLS_DIR) {
  console.warn(`[skills] ${process.env.SKILLS_DIR} not found, only the built in skills are loaded`);
}

export var CODEX_SKILLS = [];
var skillNames = '';
for (var dirIndex = 0; dirIndex < SKILL_DIRS.length; dirIndex++) {
  var folderNames = readdirSync(SKILL_DIRS[dirIndex]).sort();
  for (var folderIndex = 0; folderIndex < folderNames.length; folderIndex++) {
    var skillFile = join(SKILL_DIRS[dirIndex], folderNames[folderIndex], 'SKILL.md');
    if (!existsSync(skillFile)) {
      continue;
    }

    var raw = readFileSync(skillFile, 'utf8');
    var lines = raw.split('\n');
    var frontmatter = readFrontmatter(lines);
    var bodyOffset = 0;
    for (var lineIndex = 0; lineIndex < frontmatter.bodyStart; lineIndex++) {
      bodyOffset += lines[lineIndex].length + 1;
    }
    CODEX_SKILLS.push({ name: frontmatter.fields.name, description: frontmatter.fields.description, text: raw.slice(bodyOffset).trim() });
    if (skillNames) {
      skillNames += ', ';
    }
    skillNames += frontmatter.fields.name;
  }
}

export function registerSkillTool(server) {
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
