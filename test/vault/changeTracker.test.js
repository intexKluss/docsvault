import { describe, it, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, rmSync, existsSync, mkdirSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { tmpdir } from 'node:os';
import express from 'express';
import { trackVaultChanges, readChangeHistory, readChangeEntry } from '../../src/vault/changeTracker.js';
import { createRateLimit } from '../../src/chat/rateLimiter.js';
import { createApiRouter } from '../../src/http/apiRoutes.js';

describe('change tracker', function () {
  var workDir;
  var vault;
  var dataDir;

  beforeEach(function () {
    workDir = mkdtempSync(join(tmpdir(), 'docsvault-changes-'));
    dataDir = join(workDir, 'data');
    vault = { toolPrefix: 'docs', name: 'Docs', description: '', path: join(workDir, 'docs') };
    mkdirSync(vault.path);
    writeVaultFile('intro/a.md', '# A\nline one\nline two');
    writeVaultFile('intro/b.md', '# B');
  });

  afterEach(function () {
    rmSync(workDir, { recursive: true, force: true });
  });

  it('creates only a baseline on the first start', function () {
    assert.equal(trackVaultChanges(vault, dataDir), null);
    assert.deepEqual(readChangeHistory(dataDir, 'docs'), []);
    assert.ok(existsSync(join(dataDir, 'changes', 'docs', 'snapshot', 'intro', 'a.md')));
  });

  it('records nothing when the vault is unchanged', function () {
    trackVaultChanges(vault, dataDir);
    assert.equal(trackVaultChanges(vault, dataDir), null);
    assert.deepEqual(readChangeHistory(dataDir, 'docs'), []);
  });

  it('records added, changed and removed pages with a diff', function () {
    trackVaultChanges(vault, dataDir);
    writeVaultFile('intro/a.md', '# A\nline one\nline TWO');
    writeVaultFile('intro/new.md', '# New');
    rmSync(join(vault.path, 'intro', 'b.md'));

    var entry = trackVaultChanges(vault, dataDir);
    assert.deepEqual(entry.added, ['intro/new.md']);
    assert.deepEqual(entry.removed, ['intro/b.md']);
    assert.deepEqual(entry.changed, [{ path: 'intro/a.md', additions: 1, deletions: 1 }]);

    var fullEntry = readChangeEntry(dataDir, 'docs', entry.id);
    assert.ok(fullEntry.diffs['intro/a.md'].lines.includes('-line two'));
    assert.ok(fullEntry.diffs['intro/a.md'].lines.includes('+line TWO'));
  });

  it('compares against the last recorded state, not the first baseline', function () {
    trackVaultChanges(vault, dataDir);
    writeVaultFile('intro/a.md', 'v2');
    trackVaultChanges(vault, dataDir);
    assert.equal(trackVaultChanges(vault, dataDir), null);

    writeVaultFile('intro/a.md', 'v3');
    var entry = trackVaultChanges(vault, dataDir);
    assert.equal(readChangeEntry(dataDir, 'docs', entry.id).diffs['intro/a.md'].lines.includes('-v2'), true);
    assert.equal(readChangeHistory(dataDir, 'docs').length, 2);
  });

  it('ignores non markdown files and skipped folders', function () {
    trackVaultChanges(vault, dataDir);
    writeVaultFile('intro/image.png', 'binary');
    writeVaultFile('_staging/x.md', '# hidden');
    writeVaultFile('crawl/y.md', '# crawler');
    assert.equal(trackVaultChanges(vault, dataDir), null);
  });

  it('tracks markdown files with an underscore name like the search does', function () {
    trackVaultChanges(vault, dataDir);
    writeVaultFile('intro/_helper.md', '# indexed by the search');
    assert.deepEqual(trackVaultChanges(vault, dataDir).added, ['intro/_helper.md']);
  });

  it('ignores markdown files with an upper case extension like the search does', function () {
    trackVaultChanges(vault, dataDir);
    writeVaultFile('intro/Upper.MD', '# not searchable');
    assert.equal(trackVaultChanges(vault, dataDir), null);
  });

  it('keeps entry ids unique when two runs share a second', function () {
    trackVaultChanges(vault, dataDir);
    writeVaultFile('intro/a.md', 'one');
    var firstEntry = trackVaultChanges(vault, dataDir);
    writeVaultFile('intro/a.md', 'two');
    var secondEntry = trackVaultChanges(vault, dataDir);
    assert.notEqual(firstEntry.id, secondEntry.id);
  });

  it('derives the entry id from the same moment as the timestamp', function (testContext) {
    trackVaultChanges(vault, dataDir);
    writeVaultFile('intro/a.md', 'changed');

    var RealDate = Date;
    var moments = [RealDate.parse('2026-01-01T00:00:00.999Z'), RealDate.parse('2026-01-01T00:00:01.000Z')];
    var momentIndex = 0;
    class SteppingDate extends RealDate {
      constructor(...args) {
        if (args.length > 0) {
          super(...args);
          return;
        }

        super(moments[Math.min(momentIndex, moments.length - 1)]);
        momentIndex++;
      }
    }
    testContext.mock.method(globalThis, 'Date', SteppingDate);

    var entry = trackVaultChanges(vault, dataDir);
    assert.equal(entry.id, entry.at.replace(/[-:]/g, '').replace(/\.\d+Z$/, 'Z'));
  });

  it('serves only ids that exist in the history', function () {
    trackVaultChanges(vault, dataDir);
    assert.equal(readChangeEntry(dataDir, 'docs', '../../history'), null);
    assert.equal(readChangeEntry(dataDir, 'docs', '20260101T000000Z'), null);
  });

  function writeVaultFile(relativePath, content) {
    var filePath = join(vault.path, relativePath);
    mkdirSync(dirname(filePath), { recursive: true });
    writeFileSync(filePath, content);
  }
});

describe('changes API', function () {
  var workDir;
  var server;
  var baseUrl;
  var vault;
  var dataDir;

  beforeEach(function () {
    workDir = mkdtempSync(join(tmpdir(), 'docsvault-changes-api-'));
    dataDir = join(workDir, 'data');
    vault = { toolPrefix: 'docs', name: 'Docs', description: '', path: join(workDir, 'docs') };
    mkdirSync(vault.path);
    writeFileSync(join(vault.path, 'a.md'), 'one');
  });

  afterEach(async function () {
    if (server) {
      await new Promise(function (resolve) {
        server.close(resolve);
      });
    }
    server = null;
    rmSync(workDir, { recursive: true, force: true });
  });

  it('reports tracking as disabled without a data directory', async function () {
    await startApi(null);
    var response = await fetch(`${baseUrl}/api/docs/changes`);
    assert.deepEqual(await response.json(), { enabled: false, entries: [] });
    var entryResponse = await fetch(`${baseUrl}/api/docs/changes/x`);
    assert.equal(entryResponse.status, 404);
    assert.deepEqual(await entryResponse.json(), { error: 'Der Änderungsverlauf ist abgeschaltet.' });
  });

  it('lists entries and serves one entry with its diffs', async function () {
    trackVaultChanges(vault, dataDir);
    writeFileSync(join(vault.path, 'a.md'), 'two');
    var entry = trackVaultChanges(vault, dataDir);
    await startApi(dataDir);

    var changeList = await (await fetch(`${baseUrl}/api/docs/changes`)).json();
    assert.equal(changeList.enabled, true);
    assert.equal(changeList.entries.length, 1);
    assert.equal(changeList.entries[0].id, entry.id);

    var detail = await (await fetch(`${baseUrl}/api/docs/changes/${entry.id}`)).json();
    assert.ok(detail.diffs['a.md'].lines.includes('+two'));

    var unknownResponse = await fetch(`${baseUrl}/api/docs/changes/unknown`);
    assert.equal(unknownResponse.status, 404);
    assert.deepEqual(await unknownResponse.json(), { error: 'Diesen Eintrag im Änderungsverlauf gibt es nicht.' });
  });

  async function startApi(dataDirOption) {
    var app = express();
    app.use(createApiRouter([vault], dataDirOption, createRateLimit(1000), createRateLimit(1000)));
    await new Promise(function (resolve) {
      server = app.listen(0, resolve);
    });
    baseUrl = `http://localhost:${server.address().port}`;
  }
});
