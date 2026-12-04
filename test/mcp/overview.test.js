import { describe, it, after } from 'node:test';
import assert from 'node:assert/strict';
import { symlinkSync } from 'node:fs';
import { join } from 'node:path';
import { handleOverview } from '../../src/mcp/overview.js';
import { handleList, DEFAULT_LIST_LIMIT } from '../../src/mcp/list.js';
import { createTempVaultsRoot } from '../helpers/tempVault.js';

var bigFiles = {};
for (var folderIndex = 1; folderIndex <= 12; folderIndex++) {
  var subfolder = `sub${String(folderIndex).padStart(2, '0')}`;
  for (var pageIndex = 1; pageIndex <= 6; pageIndex++) {
    bigFiles[`big/${subfolder}/page${pageIndex}.md`] = `# Page ${folderIndex}-${pageIndex}\n\nbody`;
  }
}
var smallFiles = {
  'small/alpha/a.md': '# A\n\nbody',
  'small/beta/b.md': '# B\n\nbody',
};
var directFiles = {};
for (var directIndex = 1; directIndex <= 41; directIndex++) {
  directFiles[`direct/page${directIndex}.md`] = `# Direct Page ${directIndex}\n\nbody`;
}
var testVault = createTempVaultsRoot({
  ov: {
    meta: { toolPrefix: 'ov' },
    files: { ...bigFiles, ...smallFiles, ...directFiles },
  },
});
var VAULT_PATH = join(testVault.root, 'ov');
after(testVault.cleanup);

describe('handleOverview', function () {
  it('shows the crawl date from manifest.json as the doku version', function (testContext) {
    var stampedVault = createTempVaultsRoot({
      docs: { files: { 'api/Page.md': '# Page', 'manifest.json': '{ "crawledAt": "2026-12-03T13:46:35.993Z", "pages": 1, "pdfs": 0 }' } },
    });
    testContext.after(stampedVault.cleanup);

    assert.match(handleOverview(join(stampedVault.root, 'docs'), {}, 'Test'), /^# Test \(Stand 03\.12\.2026\)\n/);
  });

  it('caps inline subfolders for large sections', function () {
    var output = handleOverview(VAULT_PATH, {}, 'Test');
    assert.match(output, /\+4 weitere, nutze overview\(big\)/);
    assert.match(output, /sub08/);
    assert.doesNotMatch(output, /sub09/);
  });

  it('lists small sections fully', function () {
    var output = handleOverview(VAULT_PATH, {}, 'Test');
    assert.match(output, /small: 2 pages \(alpha, beta\)/);
  });

  it('returns a detailed listing for a given section', function () {
    var output = handleOverview(VAULT_PATH, { section: 'small' }, 'Test');
    assert.match(output, /## small/);
    assert.match(output, /### alpha/);
    assert.match(output, /### beta/);
  });

  it('reports an unknown section as an error with the valid sections', function () {
    var output = handleOverview(VAULT_PATH, { section: 'ghost' }, 'Test');
    assert.deepEqual(output, {
      error: 'Section "ghost" not found. Valid sections: big, direct, small. Use the overview tool for subfolders.',
    });
  });

  it('returns subfolder counts instead of page titles for large sections', function () {
    var output = handleOverview(VAULT_PATH, { section: 'big' }, 'Test');
    assert.match(output, /## big \(72 pages, 12 subfolders\)/);
    assert.match(output, /- sub01: 6 pages/);
    assert.match(output, /- sub12: 6 pages/);
    assert.doesNotMatch(output, /- Page 1-1/);
    assert.match(output, /list\(section="big", subfolder="sub01"\)/);
  });

  it('counts more than 40 direct pages without exposing _root as a subfolder', function () {
    var output = handleOverview(VAULT_PATH, { section: 'direct' }, 'Test');
    assert.match(output, /## direct \(41 pages, 0 subfolders\)/);
    assert.match(output, /\(direkt in direct\): 41 pages/);
    assert.match(output, /list\(section="direct"\)/);
    assert.doesNotMatch(output, /_root/);
    assert.doesNotMatch(output, /subfolder=/);

    var rootOutput = handleOverview(VAULT_PATH, {}, 'Test');
    assert.match(rootOutput, /direct: 41 pages \(41 direkt\)/);
    assert.doesNotMatch(rootOutput, /_root/);
  });
});

describe('nested sections', function () {
  it('groups pages by the subfolder below the requested section', function (testContext) {
    var nestedVault = createTempVaultsRoot({
      docs: {
        files: {
          'Scripting/TERAS API/Root.md': '# Root',
          'Scripting/TERAS API/Gadget API/HTML.md': '# HTML',
          'Scripting/TERAS API/Gadget API/Form.md': '# Form',
          'Scripting/Other/X.md': '# X',
        },
      },
    });
    testContext.after(nestedVault.cleanup);

    var output = handleOverview(join(nestedVault.root, 'docs'), { section: 'Scripting/TERAS API' }, 'Test');
    assert.equal(output, '## Scripting/TERAS API (3 pages)\n\n### Gadget API\n- Form\n- HTML\n\n- Root\n\n');
  });

  it('suggests a list call that list accepts', function (testContext) {
    var files = {};
    for (var pageIndex = 1; pageIndex <= 41; pageIndex++) {
      files[`Scripting/TERAS API/Gadget API/Page${pageIndex}.md`] = `# Page ${pageIndex}`;
    }
    var nestedVault = createTempVaultsRoot({ docs: { files } });
    testContext.after(nestedVault.cleanup);
    var vaultPath = join(nestedVault.root, 'docs');

    var output = handleOverview(vaultPath, { section: 'Scripting/TERAS API' }, 'Test');
    assert.match(output, /- Gadget API: 41 pages/);
    assert.match(output, /list\(section="Scripting\/TERAS API", subfolder="Gadget API"\)/);
    assert.equal(handleList(vaultPath, { section: 'Scripting/TERAS API', subfolder: 'Gadget API' }).total, 41);
  });
});

describe('trailing slash on sections', function () {
  it('is ignored by list and overview', function () {
    assert.deepEqual(handleList(VAULT_PATH, { section: 'small/' }), handleList(VAULT_PATH, { section: 'small' }));
    assert.equal(handleOverview(VAULT_PATH, { section: 'small/' }, 'Test'), handleOverview(VAULT_PATH, { section: 'small' }, 'Test'));
  });
});

describe('handleList', function () {
  it('skips hidden, underscore and crawl folders inside a section', function (testContext) {
    var skipVault = createTempVaultsRoot({
      skip: {
        files: {
          'a/page.md': '# Page',
          'a/_draft/Draft.md': '# Draft',
          'a/.hidden/Hidden.md': '# Hidden',
          'a/crawl/Raw.md': '# Raw',
        },
      },
    });
    testContext.after(skipVault.cleanup);

    var files = handleList(join(skipVault.root, 'skip'), { section: 'a' });
    assert.deepEqual(files.files, [{ name: 'page', path: 'a/page' }]);
  });

  it('rejects a subfolder outside of the section', function () {
    var result = handleList(VAULT_PATH, { section: 'small', subfolder: '..' });
    assert.deepEqual(result, { error: 'Subfolder ".." not found in section "small". Use the overview tool for subfolders.' });
  });

  it('rejects skipped folders and symbolic links as subfolder', function (testContext) {
    var skipVault = createTempVaultsRoot({
      skip: { files: { 'a/page.md': '# Page', 'a/_draft/Draft.md': '# Draft', 'a/crawl/Raw.md': '# Raw' } },
      outside: { files: { 'Linked.md': '# Linked' } },
    });
    testContext.after(skipVault.cleanup);
    var vaultPath = join(skipVault.root, 'skip');
    var subfolders = ['_draft', 'crawl'];
    try {
      symlinkSync(join(skipVault.root, 'outside'), join(vaultPath, 'a', 'linked'), 'junction');
      subfolders.push('linked');
    } catch (err) {
      if (err.code !== 'EPERM' && err.code !== 'EACCES') {
        throw err;
      }
    }

    for (var subfolderIndex = 0; subfolderIndex < subfolders.length; subfolderIndex++) {
      var result = handleList(vaultPath, { section: 'a', subfolder: subfolders[subfolderIndex] });
      assert.deepEqual(result, {
        error: `Subfolder "${subfolders[subfolderIndex]}" not found in section "a". Use the overview tool for subfolders.`,
      });
    }
  });

  it('rejects an empty section and trims the section like search does', function () {
    assert.deepEqual(handleList(VAULT_PATH, { section: '' }), { error: 'section parameter required' });
    assert.deepEqual(handleList(VAULT_PATH, { section: '  ' }), { error: 'section parameter required' });
    assert.deepEqual(handleList(VAULT_PATH, { section: ' small ' }), handleList(VAULT_PATH, { section: 'small' }));
  });

  it('uses the shared unknown section error', function () {
    var result = handleList(VAULT_PATH, { section: 'ghost' });
    assert.deepEqual(result, {
      error: 'Section "ghost" not found. Valid sections: big, direct, small. Use the overview tool for subfolders.',
    });
  });
});

describe('handleList paging', function () {
  it('caps the listing and reports how many are left', function () {
    var result = handleList(VAULT_PATH, { section: 'big' });
    assert.equal(result.files.length, DEFAULT_LIST_LIMIT);
    assert.equal(result.total, 72);
    assert.equal(result.truncated, true);
    assert.match(result.note, /\+22 weitere/);
    assert.match(result.note, /subfolder=/);
  });

  it('does not truncate a small listing', function () {
    var result = handleList(VAULT_PATH, { section: 'small' });
    assert.equal(result.truncated, false);
    assert.equal(result.note, '');
    assert.equal(result.files.length, 2);
  });

  it('honors max_results', function () {
    var result = handleList(VAULT_PATH, { section: 'big', max_results: 3 });
    assert.equal(result.files.length, 3);
    assert.equal(result.truncated, true);
  });

  it('passes the unknown-section error through', function () {
    var result = handleList(VAULT_PATH, { section: 'ghost' });
    assert.ok(result.error);
  });
});
