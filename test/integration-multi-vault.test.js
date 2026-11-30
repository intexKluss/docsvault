import { describe, it, after } from 'node:test';
import assert from 'node:assert/strict';
import { createTempVaultsRoot } from './helpers/temp-vault.js';
import { loadVaultRegistry, getToolSuffixes } from '../src/vault-registry.js';
import { createMcpServer } from '../src/mcp-handler.js';
import { handleSearch } from '../src/tools/search.js';

describe('Multi-vault integration', () => {
  var { root, cleanup } = createTempVaultsRoot({
    'otris': {
      meta: { name: 'otris', toolPrefix: 'otris', description: 'otris Doku', technicalSection: 'api/technical' },
      files: {
        'api/technical/DocApi.md': '# DocApi',
        'api/DocFile.md': '# DocFile\n\nDas ist eine otris-API-Klasse zur Dateiverwaltung.',
        'howtos/upload.md': '# Upload\n\nSo lädst du Dateien hoch.',
      },
    },
    'intex-regeln': {
      meta: { name: 'Intex Regeln', toolPrefix: 'intex_regeln', description: 'Firmenregeln' },
      files: {
        'regeln/commits.md': '# Commits\n\nAggressiv committen. Keine Co-Authored-By.',
        'regeln/sprache.md': '# Sprache\n\nAuf Deutsch antworten, direkt und kurz.',
      },
    },
  });
  after(cleanup);

  it('loads both vaults', () => {
    var registry = loadVaultRegistry(root);
    var toolPrefixes = [];
    for (var vaultIndex = 0; vaultIndex < registry.length; vaultIndex++) {
      toolPrefixes.push(registry[vaultIndex].toolPrefix);
    }

    assert.equal(registry.length, 2);
    assert.deepEqual(toolPrefixes.sort(), ['intex_regeln', 'otris']);
  });

  it('creates each vault\'s configured tools with correct prefixes', () => {
    var registry = loadVaultRegistry(root);
    var tools = createMcpServer(registry)._registeredTools;
    var toolCount = 0;
    for (var vaultIndex = 0; vaultIndex < registry.length; vaultIndex++) {
      var vault = registry[vaultIndex];
      var suffixes = getToolSuffixes(vault);
      toolCount += suffixes.length;
      for (var suffixIndex = 0; suffixIndex < suffixes.length; suffixIndex++) {
        var toolName = `${vault.toolPrefix}_${suffixes[suffixIndex]}`;
        assert.ok(tools[toolName], `missing tool ${toolName}`);
      }
    }

    assert.equal(Object.keys(tools).length, toolCount);
  });

  it('registers technical search only for the configured vault', () => {
    var tools = createMcpServer(loadVaultRegistry(root))._registeredTools;
    assert.ok(tools.otris_technical_search);
    assert.ok(!tools.intex_regeln_technical_search);
  });

  it('search isolates per-vault content', () => {
    var registry = loadVaultRegistry(root);
    var vaultPaths = {};
    for (var vaultIndex = 0; vaultIndex < registry.length; vaultIndex++) {
      vaultPaths[registry[vaultIndex].toolPrefix] = registry[vaultIndex].path;
    }

    assert.ok(handleSearch(vaultPaths.otris, { query: 'DocFile' }).length > 0, 'otris should find DocFile');
    assert.equal(handleSearch(vaultPaths.intex_regeln, { query: 'DocFile' }).length, 0, 'intex should NOT find DocFile');
    assert.ok(handleSearch(vaultPaths.intex_regeln, { query: 'commits' }).length > 0, 'intex should find commits');
    assert.equal(handleSearch(vaultPaths.otris, { query: 'commits' }).length, 0, 'otris should NOT find commits');
  });
});
