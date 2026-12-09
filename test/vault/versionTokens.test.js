import { it, after } from 'node:test';
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { tokenize } from '../../src/vault/searchIndex.js';
import { searchDocs } from '../../src/vault/vault.js';
import { createTempVaultsRoot } from '../helpers/tempVault.js';

var testVault = createTempVaultsRoot({
  docs: {
    files: {
      'changelog.md': '# Changelog\n\n## 8.2.12 (24.11.2025)\n\nNeues Feld im Belegleser\n\n## 8.2.11 (24.11.2025)\n\nFehler im Feld behoben\n\n## 7.2.1 (01.02.2020)\n\nAltes Feld\n',
    },
  },
});
var VAULT_PATH = join(testVault.root, 'docs');
after(testVault.cleanup);

it('keeps version numbers, dates and addresses as one token', function () {
  assert.deepEqual(tokenize('Version 8.2.12 vom 07.12.2021 auf 192.168.1.10'), ['Version', '8.2.12', 'vom', '07.12.2021', 'auf', '192.168.1.10']);
});

it('finds the section of an exact version', function () {
  var results = searchDocs(VAULT_PATH, 'Was ist neu in 8.2.12');
  assert.equal(results[0].heading, '8.2.12 (24.11.2025)');
});
