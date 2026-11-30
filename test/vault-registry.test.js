import { describe, it, after } from 'node:test';
import assert from 'node:assert/strict';
import fs, { mkdirSync, symlinkSync, writeFileSync } from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';
import { join, resolve } from 'node:path';
import { slugify, loadVaultRegistry, getToolSuffixes, describeVaults, walkMarkdownTree } from '../src/vault-registry.js';
import { createTempVaultsRoot } from './helpers/temp-vault.js';

describe('slugify', function () {
  var cases = [
    ['otris', 'otris'],
    ['Intex Regeln', 'intex_regeln'],
    ['API v2.0', 'api_v2_0'],
    ['Kunden-Projekte', 'kunden_projekte'],
    ['---abc---', 'abc'],
    ['MixedCASE', 'mixedcase'],
    ['multiple   spaces', 'multiple_spaces'],
    ['with.dots.everywhere', 'with_dots_everywhere'],
  ];

  for (const [input, expected] of cases) {
    it(`"${input}" -> "${expected}"`, function () {
      assert.equal(slugify(input), expected);
    });
  }
});

describe('loadVaultRegistry: basic scan', function () {
  it('scans one vault with full _meta.json', function () {
    var { root, cleanup } = createTempVaultsRoot({
      otris: {
        meta: {
          name: 'otris DOCUMENTS API',
          description: 'Die otris API-Doku.',
          toolPrefix: 'otris',
        },
        files: { 'api/a.md': '# A' },
      },
    });
    after(cleanup);

    var registry = loadVaultRegistry(root);
    assert.equal(registry.length, 1);
    assert.equal(registry[0].name, 'otris DOCUMENTS API');
    assert.equal(registry[0].description, 'Die otris API-Doku.');
    assert.equal(registry[0].toolPrefix, 'otris');
    assert.ok(registry[0].path.endsWith('otris'));
  });

  it('scans multiple vaults, sorted by toolPrefix', function () {
    var { root, cleanup } = createTempVaultsRoot({
      zebra: { meta: { toolPrefix: 'zebra' }, files: { 'a.md': 'z' } },
      otris: { meta: { toolPrefix: 'otris' }, files: { 'a.md': 'o' } },
      'intex-regeln': { meta: { toolPrefix: 'intex_regeln' }, files: { 'a.md': 'i' } },
    });
    after(cleanup);

    assert.deepEqual(listToolPrefixes(loadVaultRegistry(root)), ['intex_regeln', 'otris', 'zebra']);
  });

  it('falls back when _meta.json is missing', function () {
    var { root, cleanup } = createTempVaultsRoot({
      'Intex Regeln': { files: { 'a.md': '#' } },
    });
    after(cleanup);

    var registry = loadVaultRegistry(root);
    assert.equal(registry.length, 1);
    assert.equal(registry[0].name, 'Intex Regeln');
    assert.equal(registry[0].toolPrefix, 'intex_regeln');
    assert.ok(registry[0].description.includes('Intex Regeln'));
  });

  it('falls back for partial _meta.json (only name)', function () {
    var { root, cleanup } = createTempVaultsRoot({
      foo: { meta: { name: 'Foo Docs' }, files: { 'a.md': '#' } },
    });
    after(cleanup);

    var vault = loadVaultRegistry(root)[0];
    assert.equal(vault.name, 'Foo Docs');
    assert.equal(vault.toolPrefix, 'foo');
    assert.ok(vault.description.length > 0);
  });

  it('ignores dotfiles and non-directories at top level', function () {
    var { root, cleanup } = createTempVaultsRoot({
      otris: { meta: { toolPrefix: 'otris' }, files: { 'a.md': '#' } },
      '.git': { files: { config: 'x' } },
    });
    after(cleanup);

    var registry = loadVaultRegistry(root);
    assert.equal(registry.length, 1);
    assert.equal(registry[0].toolPrefix, 'otris');
  });

  it('reads optional searchHint from _meta.json', function () {
    var { root, cleanup } = createTempVaultsRoot({
      otris: {
        meta: { toolPrefix: 'otris', searchHint: 'Check Properties first.' },
        files: { 'a.md': '#' },
      },
    });
    after(cleanup);

    assert.equal(loadVaultRegistry(root)[0].searchHint, 'Check Properties first.');
  });

  it('searchHint defaults to empty string when absent', function () {
    var { root, cleanup } = createTempVaultsRoot({
      otris: { meta: { toolPrefix: 'otris' }, files: { 'a.md': '#' } },
    });
    after(cleanup);

    assert.equal(loadVaultRegistry(root)[0].searchHint, '');
  });

  it('keeps a configured technical section for a renamed vault', function () {
    var { root, cleanup } = createTempVaultsRoot({
      'api-reference': {
        meta: { toolPrefix: 'api_reference', technicalSection: 'Reference/API' },
        files: { 'Reference/API/DocFile.md': '# DocFile' },
      },
    });
    after(cleanup);

    var vault = loadVaultRegistry(root)[0];
    assert.equal(vault.technicalSection, 'Reference/API');
    assert.ok(getToolSuffixes(vault).includes('technical_search'));
  });

  it('does not assign a technical section to otris without configuration', function () {
    var { root, cleanup } = createTempVaultsRoot({
      otris: {
        meta: { toolPrefix: 'otris' },
        files: { 'api/DocFile.md': '# DocFile' },
      },
    });
    after(cleanup);

    var vault = loadVaultRegistry(root)[0];
    assert.equal(vault.technicalSection, undefined);
    assert.ok(!getToolSuffixes(vault).includes('technical_search'));
  });

  it('detects the TERAS API section only when it exists', function () {
    var { root, cleanup } = createTempVaultsRoot({
      otris: {
        meta: { toolPrefix: 'otris' },
        files: { 'Scripting/TERAS API/DocFile.md': '# DocFile' },
      },
    });
    after(cleanup);

    var vault = loadVaultRegistry(root)[0];
    assert.equal(vault.technicalSection, 'Scripting/TERAS API');
    assert.ok(getToolSuffixes(vault).includes('technical_search'));
  });

  it('rejects non-canonical technical section paths', function () {
    var { root, cleanup } = createTempVaultsRoot({
      outside: { files: { 'Doc.md': '# Outside' } },
      parent: { files: { 'Guide.md': '# Guide' } },
      absolute: { files: { 'Guide.md': '# Guide' } },
      duplicate: { files: { 'Reference/API/Doc.md': '# Doc' } },
    });
    after(cleanup);

    writeFileSync(join(root, 'parent', '_meta.json'), JSON.stringify({ toolPrefix: 'parent', technicalSection: '../outside' }));
    writeFileSync(join(root, 'absolute', '_meta.json'), JSON.stringify({ toolPrefix: 'absolute', technicalSection: join(root, 'outside') }));
    writeFileSync(join(root, 'duplicate', '_meta.json'), JSON.stringify({ toolPrefix: 'duplicate', technicalSection: 'Reference//API' }));

    var registry = loadVaultRegistry(root);
    assert.equal(findVault(registry, 'parent').technicalSection, undefined);
    assert.equal(findVault(registry, 'absolute').technicalSection, undefined);
    assert.equal(findVault(registry, 'duplicate').technicalSection, undefined);
  });

  it('accepts a technical section only when the search accepts it as a section', function (testContext) {
    var { root, cleanup } = createTempVaultsRoot({
      'wrong-case': { files: { 'Reference/API/Doc.md': '# Doc' } },
      'trailing-slash': { files: { 'Reference/API/Doc.md': '# Doc' } },
      'skipped-part': { files: { '_internal/API/Doc.md': '# Doc', 'Guide.md': '# Guide' } },
    });
    testContext.after(cleanup);

    writeFileSync(join(root, 'wrong-case', '_meta.json'), JSON.stringify({ toolPrefix: 'wrong_case', technicalSection: 'reference/api' }));
    writeFileSync(join(root, 'trailing-slash', '_meta.json'), JSON.stringify({ toolPrefix: 'trailing_slash', technicalSection: 'Reference/API/' }));
    writeFileSync(join(root, 'skipped-part', '_meta.json'), JSON.stringify({ toolPrefix: 'skipped_part', technicalSection: '_internal/API' }));

    var registry = loadVaultRegistry(root);
    assert.equal(findVault(registry, 'wrong_case').technicalSection, undefined);
    assert.equal(findVault(registry, 'trailing_slash').technicalSection, undefined);
    assert.equal(findVault(registry, 'skipped_part').technicalSection, undefined);
  });

  it('rejects a technical section that escapes through a symbolic link', function (testContext) {
    var { root, cleanup } = createTempVaultsRoot({
      'api-reference': {
        meta: { toolPrefix: 'api_reference', technicalSection: 'Reference/API' },
        files: { 'Guide.md': '# Guide' },
      },
      outside: { files: { 'Doc.md': '# Outside' } },
    });
    after(cleanup);

    var sectionDir = join(root, 'api-reference', 'Reference');
    var linkType = 'dir';
    if (process.platform === 'win32') {
      linkType = 'junction';
    }
    mkdirSync(sectionDir, { recursive: true });

    try {
      symlinkSync(join(root, 'outside'), join(sectionDir, 'API'), linkType);
    } catch (err) {
      if (err.code !== 'EPERM' && err.code !== 'EACCES') {
        throw err;
      }

      testContext.skip(`symbolic links unavailable: ${err.code}`);
      return;
    }

    assert.equal(findVault(loadVaultRegistry(root), 'api_reference').technicalSection, undefined);
  });
});

describe('loadVaultRegistry: validation', function () {
  it('skips vault with invalid toolPrefix (starts with digit)', function () {
    var { root, cleanup } = createTempVaultsRoot({
      bad: { meta: { toolPrefix: '2fa' }, files: { 'a.md': '#' } },
      good: { meta: { toolPrefix: 'good' }, files: { 'a.md': '#' } },
    });
    after(cleanup);

    var registry = loadVaultRegistry(root);
    assert.equal(registry.length, 1);
    assert.equal(registry[0].toolPrefix, 'good');
  });

  it('skips vault with invalid toolPrefix (uppercase)', function () {
    var { root, cleanup } = createTempVaultsRoot({
      bad: { meta: { toolPrefix: 'BadOne' }, files: { 'a.md': '#' } },
    });
    after(cleanup);

    assert.equal(loadVaultRegistry(root).length, 0);
  });

  it('skips vault when derived slug is invalid (folder name all digits)', function () {
    var { root, cleanup } = createTempVaultsRoot({
      '2024-notes': { files: { 'a.md': '#' } },
    });
    after(cleanup);

    assert.equal(loadVaultRegistry(root).length, 0);
  });

  it('skips second vault on toolPrefix collision (alphabetic order by folder)', function () {
    var { root, cleanup } = createTempVaultsRoot({
      'a-first': { meta: { toolPrefix: 'shared' }, files: { 'a.md': '#' } },
      'b-second': { meta: { toolPrefix: 'shared' }, files: { 'a.md': '#' } },
    });
    after(cleanup);

    var registry = loadVaultRegistry(root);
    assert.equal(registry.length, 1);
    assert.ok(registry[0].path.endsWith('a-first'));
  });

  it('skips vault with no markdown files', function () {
    var { root, cleanup } = createTempVaultsRoot({
      empty: { meta: { toolPrefix: 'empty' }, files: {} },
      full: { meta: { toolPrefix: 'full' }, files: { 'a.md': '#' } },
    });
    after(cleanup);

    assert.deepEqual(listToolPrefixes(loadVaultRegistry(root)), ['full']);
  });

  it('ignores markdown that only lives in crawl/ or node_modules/', function () {
    var { root, cleanup } = createTempVaultsRoot({
      crawlonly: {
        meta: { toolPrefix: 'crawlonly' },
        files: { 'crawl/script.md': '# crawler', 'node_modules/dep/readme.md': '# dep' },
      },
      real: { meta: { toolPrefix: 'real' }, files: { 'doc.md': '# real' } },
    });
    after(cleanup);

    assert.deepEqual(listToolPrefixes(loadVaultRegistry(root)), ['real']);
  });

  it('skips a vault whose markdown only has an upper case extension', function () {
    var { root, cleanup } = createTempVaultsRoot({
      upper: { meta: { toolPrefix: 'upper' }, files: { 'doc/Page.MD': '# not searchable' } },
      real: { meta: { toolPrefix: 'real' }, files: { 'doc.md': '# real' } },
    });
    after(cleanup);

    assert.deepEqual(listToolPrefixes(loadVaultRegistry(root)), ['real']);
  });

  it('keeps a vault whose subfolder cannot be read and logs the reason', function (testContext) {
    var { root, cleanup } = createTempVaultsRoot({
      docs: { meta: { toolPrefix: 'docs' }, files: { 'locked/Hidden.md': '# locked', 'open/Page.md': '# open' } },
    });
    testContext.after(cleanup);
    var warnings = testContext.mock.method(console, 'warn', function () {});

    var registry = withUnreadableDirectory(join(root, 'docs', 'locked'), function () {
      return loadVaultRegistry(root);
    });
    assert.deepEqual(listToolPrefixes(registry), ['docs']);
    assert.match(warnings.mock.calls[0].arguments[0], /locked.*permission denied/);
  });

  it('finds nested markdown (recursive check)', function () {
    var { root, cleanup } = createTempVaultsRoot({
      nested: {
        meta: { toolPrefix: 'nested' },
        files: { 'sec/subsec/deep.md': '# deep' },
      },
    });
    after(cleanup);

    assert.equal(loadVaultRegistry(root).length, 1);
  });

  it('returns empty registry when VAULTS_ROOT does not exist', function () {
    assert.deepEqual(loadVaultRegistry('/absolutely/not/a/path'), []);
  });

  it('handles _meta.json that is not a JSON object (array)', function () {
    var { root, cleanup } = createTempVaultsRoot({
      arr: { meta: '[1,2,3]', files: { 'a.md': '#' } },
    });
    after(cleanup);

    var registry = loadVaultRegistry(root);
    assert.equal(registry.length, 1);
    assert.equal(registry[0].toolPrefix, 'arr');
    assert.equal(registry[0].name, 'arr');
  });

  it('handles invalid JSON in _meta.json', function () {
    var { root, cleanup } = createTempVaultsRoot({
      broken: { meta: '{nope', files: { 'a.md': '#' } },
    });
    after(cleanup);

    var registry = loadVaultRegistry(root);
    assert.equal(registry.length, 1);
    assert.equal(registry[0].toolPrefix, 'broken');
  });
});

describe('walkMarkdownTree', function () {
  it('lists lower case markdown outside skipped folders and symbolic links', function (testContext) {
    var { root, cleanup } = createTempVaultsRoot({
      docs: {
        files: {
          'a/page.md': '# Page',
          'a/Upper.MD': '# Upper',
          'a/notes.txt': 'notes',
          'a/_draft/Draft.md': '# Draft',
          'a/.hidden/Hidden.md': '# Hidden',
          'a/crawl/Raw.md': '# Raw',
        },
      },
      outside: { files: { 'Linked.md': '# Linked' } },
    });
    testContext.after(cleanup);

    var vaultDir = join(root, 'docs');
    var linkType = 'dir';
    if (process.platform === 'win32') {
      linkType = 'junction';
    }
    try {
      symlinkSync(join(root, 'outside'), join(vaultDir, 'a', 'linked'), linkType);
    } catch (err) {
      if (err.code !== 'EPERM' && err.code !== 'EACCES') {
        throw err;
      }

      testContext.skip(`symbolic links unavailable: ${err.code}`);
      return;
    }

    var tree = walkMarkdownTree(vaultDir);
    assert.deepEqual(tree.files, [join(vaultDir, 'a', 'page.md')]);
    assert.deepEqual(tree.directories, [join(vaultDir, 'a')]);
  });

  it('skips an unreadable subfolder and logs the reason once', function (testContext) {
    var { root, cleanup } = createTempVaultsRoot({
      docs: { files: { 'a/Page.md': '# Page', 'a/locked/Hidden.md': '# Hidden' } },
    });
    testContext.after(cleanup);
    var vaultDir = join(root, 'docs');
    var warnings = testContext.mock.method(console, 'warn', function () {});

    var tree = withUnreadableDirectory(join(vaultDir, 'a', 'locked'), function () {
      walkMarkdownTree(vaultDir);
      return walkMarkdownTree(vaultDir);
    });
    assert.deepEqual(tree.files, [join(vaultDir, 'a', 'Page.md')]);
    assert.equal(warnings.mock.callCount(), 1);
    assert.match(warnings.mock.calls[0].arguments[0], /locked.*permission denied/);
  });

  it('throws read errors with the directory path', function () {
    assert.throws(function () {
      walkMarkdownTree('/absolutely/not/a/path');
    }, /Failed to read directory .*absolutely/);
  });
});

describe('describeVaults', function () {
  it('returns empty string for empty registry', function () {
    assert.equal(describeVaults([]), '');
  });

  it('lists each vault with name, description and tools', function () {
    var description = describeVaults([
      { name: 'otris DOCUMENTS API', description: 'otris Doku.', toolPrefix: 'otris', path: '/x' },
      { name: 'Intex Regeln', description: 'Firmenregeln.', toolPrefix: 'intex_regeln', path: '/y' },
    ]);
    assert.ok(description.includes('otris DOCUMENTS API'));
    assert.ok(description.includes('otris Doku.'));
    assert.ok(description.includes('otris_search'));
    assert.ok(description.includes('otris_read'));
    assert.ok(description.includes('Intex Regeln'));
    assert.ok(description.includes('intex_regeln_search'));
  });
});

function listToolPrefixes(registry) {
  var toolPrefixes = [];
  for (var vaultIndex = 0; vaultIndex < registry.length; vaultIndex++) {
    toolPrefixes.push(registry[vaultIndex].toolPrefix);
  }

  return toolPrefixes;
}

function findVault(registry, toolPrefix) {
  for (var vaultIndex = 0; vaultIndex < registry.length; vaultIndex++) {
    if (registry[vaultIndex].toolPrefix === toolPrefix) {
      return registry[vaultIndex];
    }
  }

  return undefined;
}

function withUnreadableDirectory(lockedDirectory, action) {
  var originalReaddirSync = fs.readdirSync;
  fs.readdirSync = function (directory, options) {
    if (resolve(directory) === resolve(lockedDirectory)) {
      throw new Error(`EACCES: permission denied, scandir '${directory}'`);
    }

    return originalReaddirSync(directory, options);
  };
  syncBuiltinESMExports();

  try {
    return action();
  } finally {
    fs.readdirSync = originalReaddirSync;
    syncBuiltinESMExports();
  }
}
