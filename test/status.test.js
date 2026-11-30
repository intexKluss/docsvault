import { describe, it, after } from 'node:test';
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { handleStatus } from '../src/tools/status.js';
import { createTempVaultsRoot } from './helpers/temp-vault.js';

var testVault = createTempVaultsRoot({
  withmanifest: {
    meta: { toolPrefix: 'withmanifest' },
    files: {
      'api/A.md': '# A\n\nbody',
      'api/B.md': '# B\n\nbody',
      '_manifest.json': JSON.stringify({
        crawledAt: new Date().toISOString(),
        pageCount: 999,
        pdfCount: 3,
        errorCount: 0,
        sections: ['api'],
        crawlerVersion: '1.2.3',
      }),
    },
  },
  nomanifest: {
    meta: { toolPrefix: 'nomanifest' },
    files: {
      'api/A.md': '# A\n\nbody',
    },
  },
});
after(testVault.cleanup);

describe('handleStatus', function () {
  it('uses manifest.pageCount without walking the tree', function () {
    var result = handleStatus(join(testVault.root, 'withmanifest'));
    assert.equal(result.pages, 999, 'pageCount aus manifest muss gewinnen, nicht der walk (=2)');
    assert.equal(result.status, 'current');
    assert.equal(result.crawlerVersion, '1.2.3');
  });

  it('falls back to walking when manifest is missing', function () {
    var result = handleStatus(join(testVault.root, 'nomanifest'));
    assert.equal(result.status, 'unknown');
    assert.equal(result.pages, 1);
  });

  it('reports not_installed for a missing vault', function () {
    var result = handleStatus(join(testVault.root, 'does-not-exist'));
    assert.equal(result.status, 'not_installed');
  });
});
