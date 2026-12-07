import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, it } from 'node:test';

var PROJECT_ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');

describe('docker image', function () {
  it('copies the codex skills and keeps them in the build context', function () {
    var dockerfile = readFileSync(join(PROJECT_ROOT, 'Dockerfile'), 'utf8');
    var ignoredPaths = readFileSync(join(PROJECT_ROOT, '.dockerignore'), 'utf8').split(/\r?\n/);

    assert.match(dockerfile, /^COPY codexSkills\/ \.\/codexSkills\/$/m);
    assert.equal(ignoredPaths.includes('codexSkills'), false);
    assert.equal(ignoredPaths.includes('codexSkills/'), false);
  });
});
