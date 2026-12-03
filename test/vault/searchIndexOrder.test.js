import { it, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';
import { basename, join } from 'node:path';
import { createTempVaultsRoot } from '../helpers/temp-vault.js';

var testVault = createTempVaultsRoot({
  docs: {
    files: {
      'stable/alpha.md': '# Alpha\n\nStableOrderNeedle',
      'stable/zeta.md': '# Zeta\n\nStableOrderNeedle',
    },
  },
});
var VAULT_PATH = join(testVault.root, 'docs');
after(testVault.cleanup);

it('indexes Markdown files in stable path order', async function () {
  var originalReaddirSync = fs.readdirSync;
  fs.readdirSync = function (directory, options) {
    var entries = originalReaddirSync(directory, options);
    if (basename(directory) === 'stable') {
      entries.reverse();
    }
    return entries;
  };
  syncBuiltinESMExports();

  try {
    var searchIndex = await import('../../src/vault/searchIndex.js?stable-path-order');
    var index = searchIndex.buildSearchIndex(VAULT_PATH);
  } finally {
    fs.readdirSync = originalReaddirSync;
    syncBuiltinESMExports();
  }

  var files = [];
  for (var segment of index.segments.values()) {
    if (!files.includes(segment.file)) {
      files.push(segment.file);
    }
  }
  assert.deepEqual(files, ['stable/alpha', 'stable/zeta']);
});
