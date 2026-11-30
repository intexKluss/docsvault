import { it, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';
import { join, resolve } from 'node:path';
import { createTempVaultsRoot } from './helpers/temp-vault.js';

var testVault = createTempVaultsRoot({
  traversal: {
    files: {
      'nested/Page.md': '# Page\n\nTraversalNeedle',
    },
  },
});
var VAULT_PATH = join(testVault.root, 'traversal');
after(testVault.cleanup);

it('reuses the manifestless change signature during the validation interval', async function () {
  var originalReaddirSync = fs.readdirSync;
  var originalNow = Date.now;
  var nestedReads = 0;
  fs.readdirSync = function (directory, options) {
    if (resolve(directory) === resolve(VAULT_PATH, 'nested')) {
      nestedReads++;
    }
    return originalReaddirSync(directory, options);
  };
  syncBuiltinESMExports();

  try {
    var searchTools = await import('../src/tools/search.js?cache-traversal');
    var warm = searchTools.handleSearch(VAULT_PATH, { query: 'TraversalNeedle', section: 'nested' });
    assert.equal(warm.length, 1);

    nestedReads = 0;
    var result = searchTools.handleSearch(VAULT_PATH, {
      query: 'TraversalNeedle',
      section: 'nested',
    });
    assert.equal(result.length, 1);
    assert.equal(nestedReads, 0);

    nestedReads = 0;
    var currentTime = originalNow();
    Date.now = function () {
      return currentTime - 5000;
    };
    result = searchTools.handleSearch(VAULT_PATH, { query: 'TraversalNeedle' });
    assert.equal(result.length, 1);
    assert.equal(nestedReads, 1);
  } finally {
    Date.now = originalNow;
    fs.readdirSync = originalReaddirSync;
    syncBuiltinESMExports();
  }
});
