import { describe, it, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, rmSync, existsSync, symlinkSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { tmpdir } from 'node:os';
import {
  MAX_FILE_BYTES,
  MAX_WORKSPACE_BYTES,
  resolveWorkspacePath,
  fileType,
  listWorkspace,
  readWorkspaceFile,
  writeWorkspaceFile,
  deleteWorkspaceFile,
  uniqueWorkspaceName,
} from '../../src/workspace/workspace.js';

describe('workspace', function () {
  var workDir;
  var workspaceDir;
  var outsideDir;

  beforeEach(function () {
    workDir = mkdtempSync(join(tmpdir(), 'docsvault-workspace-'));
    workspaceDir = join(workDir, 'files');
    outsideDir = join(workDir, 'outside');
    mkdirSync(workspaceDir);
    mkdirSync(outsideDir);
    writeFileSync(join(outsideDir, 'secret.txt'), 'geheim');
  });

  afterEach(function () {
    rmSync(workDir, { recursive: true, force: true });
  });

  describe('resolveWorkspacePath', function () {
    it('rejects paths that leave the folder or break the naming rules', function () {
      var badPaths = [
        '../a',
        'a/../../b',
        'a\\..\\b',
        '..',
        '.',
        './a.js',
        '/etc/passwd',
        '\\etc\\passwd',
        'C:\\x',
        'C:x',
        'c:/x',
        '\\\\server\\share\\x',
        '',
        'a\u0000b',
        'a/b/c/d/e/f',
        'con.txt',
        'CON',
        'con .txt',
        'a/nul/b.txt',
        'com1.js',
        'LPT9',
        'COM¹.txt',
        'conin$',
        'a.',
        'a ',
        'a./b',
        'a//b',
        'a/',
        'a:b',
        'a*b',
        'a?b',
        'a<b',
        'a|b',
        'a"b',
        'x'.repeat(101),
        'a'.repeat(100) + '/' + 'b'.repeat(100) + '/' + 'c'.repeat(100),
        undefined,
        42,
      ];
      for (var pathIndex = 0; pathIndex < badPaths.length; pathIndex++) {
        assert.throws(function () {
          resolveWorkspacePath(workspaceDir, badPaths[pathIndex]);
        }, { status: 400 }, String(badPaths[pathIndex]));
      }
    });

    it('resolves valid relative paths inside the folder', function () {
      assert.equal(resolveWorkspacePath(workspaceDir, 'a.js').absolutePath, resolve(workspaceDir, 'a.js'));
      assert.equal(resolveWorkspacePath(workspaceDir, 'a\\b.js').absolutePath, resolve(workspaceDir, 'a', 'b.js'));
      assert.equal(resolveWorkspacePath(workspaceDir, 'a/b/c/d/e.txt').absolutePath, resolve(workspaceDir, 'a', 'b', 'c', 'd', 'e.txt'));

      var goodPaths = [
        'ordner/bericht (2).pdf',
        'Übersicht.md',
        '.hidden',
        'console.js',
        'com10.txt',
        "o'neil & co #1 [x]+@,=!$%~-.txt",
        'x'.repeat(100),
      ];
      for (var pathIndex = 0; pathIndex < goodPaths.length; pathIndex++) {
        assert.equal(resolveWorkspacePath(workspaceDir, goodPaths[pathIndex]).absolutePath, resolve(workspaceDir, goodPaths[pathIndex]));
      }
    });

    it('returns the normalized path and the stats of an existing entry', function () {
      mkdirSync(join(workspaceDir, 'sub'));
      writeFileSync(join(workspaceDir, 'sub', 'a.js'), 'abc');

      var existing = resolveWorkspacePath(workspaceDir, 'sub\\a.js');
      var missing = resolveWorkspacePath(workspaceDir, 'neu/b.js');

      assert.equal(existing.workspacePath, 'sub/a.js');
      assert.equal(existing.stats.isFile(), true);
      assert.equal(existing.stats.size, 3);
      assert.equal(missing.workspacePath, 'neu/b.js');
      assert.equal(missing.stats, undefined);
    });

    it('rejects a path that runs through a file', function () {
      writeFileSync(join(workspaceDir, 'a.txt'), 'a');
      assert.throws(function () {
        resolveWorkspacePath(workspaceDir, 'a.txt/b.txt');
      }, { status: 400 });
    });
  });

  describe('links', function () {
    it('rejects a junction to an outside folder and skips it in the listing', function (testContext) {
      if (process.platform !== 'win32') {
        testContext.skip('junctions exist only on Windows');
        return;
      }

      createLinkOrSkip(testContext, outsideDir, join(workspaceDir, 'linked'), 'junction');
      assertLinkedFolderBlocked();
    });

    it('rejects a directory symlink to an outside folder and skips it in the listing', function (testContext) {
      if (!createLinkOrSkip(testContext, outsideDir, join(workspaceDir, 'linked'), 'dir')) {
        return;
      }

      assertLinkedFolderBlocked();
    });

    it('rejects a file symlink to an outside file and skips it in the listing', function (testContext) {
      if (!createLinkOrSkip(testContext, join(outsideDir, 'secret.txt'), join(workspaceDir, 'secret.txt'), 'file')) {
        return;
      }

      writeFileSync(join(workspaceDir, 'own.txt'), 'eigen');
      assert.throws(function () {
        readWorkspaceFile(workspaceDir, 'secret.txt');
      }, { status: 400 });
      assert.throws(function () {
        writeWorkspaceFile(workspaceDir, 'secret.txt', Buffer.from('überschrieben'));
      }, { status: 400 });
      assert.throws(function () {
        deleteWorkspaceFile(workspaceDir, 'secret.txt');
      }, { status: 400 });
      assert.equal(readFileSync(join(outsideDir, 'secret.txt'), 'utf8'), 'geheim');
      assert.deepEqual(listedPaths(), ['own.txt']);
      assert.equal(uniqueWorkspaceName(workspaceDir, 'secret.txt'), 'secret (2).txt');
    });
  });

  describe('fileType', function () {
    it('maps images, pdfs and everything else', function () {
      assert.equal(fileType('a/b.png'), 'image');
      assert.equal(fileType('B.JPG'), 'image');
      assert.equal(fileType('c.jpeg'), 'image');
      assert.equal(fileType('d.gif'), 'image');
      assert.equal(fileType('e.webp'), 'image');
      assert.equal(fileType('f.PDF'), 'pdf');
      assert.equal(fileType('g.svg'), 'file');
      assert.equal(fileType('h.js'), 'file');
      assert.equal(fileType('noextension'), 'file');
    });
  });

  describe('listWorkspace', function () {
    it('lists nested files sorted with size, type and used bytes', function () {
      mkdirSync(join(workspaceDir, 'sub'));
      writeFileSync(join(workspaceDir, 'sub', 'b.png'), 'png');
      writeFileSync(join(workspaceDir, 'a.js'), 'var a;');

      assert.deepEqual(listWorkspace(workspaceDir), {
        files: [
          { path: 'a.js', size: 6, type: 'file' },
          { path: 'sub/b.png', size: 3, type: 'image' },
        ],
        usedBytes: 9,
      });
    });

    it('returns an empty listing when the folder does not exist yet', function () {
      assert.deepEqual(listWorkspace(join(workDir, 'missing')), { files: [], usedBytes: 0 });
    });
  });

  describe('readWorkspaceFile', function () {
    it('reads text and recognizes it as text', function () {
      writeFileSync(join(workspaceDir, 'a.js'), 'var ä = 1;');
      var file = readWorkspaceFile(workspaceDir, 'a.js');
      assert.equal(file.path, 'a.js');
      assert.equal(file.buffer.toString('utf8'), 'var ä = 1;');
      assert.equal(file.size, 11);
      assert.equal(file.type, 'file');
      assert.equal(file.isText, true);
    });

    it('treats NUL bytes in the first 8000 bytes and invalid UTF-8 as binary', function () {
      writeFileSync(join(workspaceDir, 'zero.bin'), Buffer.from([0x61, 0x00, 0x62]));
      writeFileSync(join(workspaceDir, 'latin1.txt'), Buffer.from([0x66, 0xfc, 0x72]));
      writeFileSync(join(workspaceDir, 'late.txt'), Buffer.concat([Buffer.alloc(8000, 0x61), Buffer.from([0x00])]));
      writeFileSync(join(workspaceDir, 'empty.txt'), '');

      assert.equal(readWorkspaceFile(workspaceDir, 'zero.bin').isText, false);
      assert.equal(readWorkspaceFile(workspaceDir, 'latin1.txt').isText, false);
      assert.equal(readWorkspaceFile(workspaceDir, 'late.txt').isText, true);
      assert.equal(readWorkspaceFile(workspaceDir, 'empty.txt').isText, true);
    });

    it('normalizes backslashes in the returned path', function () {
      mkdirSync(join(workspaceDir, 'sub'));
      writeFileSync(join(workspaceDir, 'sub', 'a.pdf'), '%PDF');
      var file = readWorkspaceFile(workspaceDir, 'sub\\a.pdf');
      assert.equal(file.path, 'sub/a.pdf');
      assert.equal(file.type, 'pdf');
    });

    it('returns 404 for missing files and folders', function () {
      mkdirSync(join(workspaceDir, 'sub'));
      assert.throws(function () {
        readWorkspaceFile(workspaceDir, 'missing.txt');
      }, { status: 404, message: 'Datei nicht gefunden: missing.txt' });
      assert.throws(function () {
        readWorkspaceFile(workspaceDir, 'sub');
      }, { status: 404 });
    });
  });

  describe('writeWorkspaceFile', function () {
    it('creates a file with parent folders and a diff of the new lines', function () {
      var change = writeWorkspaceFile(workspaceDir, 'sub\\deep\\a.js', Buffer.from('a\nb'));
      assert.deepEqual(change, {
        path: 'sub/deep/a.js',
        kind: 'created',
        size: 3,
        diff: { lines: ['@@ -1 +1 @@', '+a', '+b'], additions: 2, deletions: 0, truncated: false },
      });
      assert.equal(readFileSync(join(workspaceDir, 'sub', 'deep', 'a.js'), 'utf8'), 'a\nb');
    });

    it('creates the workspace folder when it does not exist yet', function () {
      var freshDir = join(workDir, 'fresh', 'files');
      mkdirSync(join(workDir, 'fresh'));
      writeWorkspaceFile(freshDir, 'a.txt', Buffer.from('a'));
      assert.equal(readFileSync(join(freshDir, 'a.txt'), 'utf8'), 'a');
    });

    it('never brings back a deleted chat folder', function () {
      var deletedDir = join(workDir, 'deleted', 'files');
      assert.throws(function () {
        writeWorkspaceFile(deletedDir, 'sub/a.txt', Buffer.from('a'));
      }, { status: 404, message: 'Chat nicht gefunden.' });
      assert.equal(existsSync(join(workDir, 'deleted')), false);
    });

    it('updates a file and returns the line diff', function () {
      writeFileSync(join(workspaceDir, 'a.js'), 'one\ntwo\nthree');
      var change = writeWorkspaceFile(workspaceDir, 'a.js', Buffer.from('one\nTWO\nthree\nfour'));
      assert.equal(change.kind, 'updated');
      assert.equal(change.size, 18);
      assert.deepEqual(change.diff, {
        lines: ['@@ -1 +1 @@', ' one', '-two', '+TWO', ' three', '+four'],
        additions: 2,
        deletions: 1,
        truncated: false,
      });
    });

    it('returns no diff for binary content', function () {
      writeFileSync(join(workspaceDir, 'a.png'), 'text before');
      var change = writeWorkspaceFile(workspaceDir, 'a.png', Buffer.from([0x89, 0x50, 0x00, 0x47]));
      assert.equal(change.kind, 'updated');
      assert.equal(change.diff, null);
    });

    it('rejects writing onto a folder', function () {
      mkdirSync(join(workspaceDir, 'sub'));
      assert.throws(function () {
        writeWorkspaceFile(workspaceDir, 'sub', Buffer.from('a'));
      }, { status: 400 });
    });

    it('accepts 10 MB and rejects one byte more', function () {
      writeWorkspaceFile(workspaceDir, 'max.bin', Buffer.alloc(MAX_FILE_BYTES));
      assert.throws(function () {
        writeWorkspaceFile(workspaceDir, 'big.bin', Buffer.alloc(MAX_FILE_BYTES + 1));
      }, { status: 413, message: 'Datei zu groß (max. 10 MB)' });
      assert.equal(existsSync(join(workspaceDir, 'big.bin')), false);
    });

    it('counts the old size of an overwritten file against the 50 MB limit', function () {
      var fileCount = MAX_WORKSPACE_BYTES / MAX_FILE_BYTES;
      for (var fileIndex = 0; fileIndex < fileCount; fileIndex++) {
        writeFileSync(join(workspaceDir, `part${fileIndex}.bin`), Buffer.alloc(MAX_FILE_BYTES));
      }
      assert.equal(listWorkspace(workspaceDir).usedBytes, MAX_WORKSPACE_BYTES);

      assert.throws(function () {
        writeWorkspaceFile(workspaceDir, 'one.txt', Buffer.from('a'));
      }, { status: 413, message: 'Arbeitsordner voll (max. 50 MB pro Chat)' });
      assert.equal(writeWorkspaceFile(workspaceDir, 'part0.bin', Buffer.alloc(MAX_FILE_BYTES)).kind, 'updated');
      assert.throws(function () {
        writeWorkspaceFile(workspaceDir, 'part0.bin', Buffer.alloc(MAX_FILE_BYTES + 1));
      }, { status: 413 });
      assert.equal(writeWorkspaceFile(workspaceDir, 'part1.bin', Buffer.from('small')).kind, 'updated');
      assert.equal(writeWorkspaceFile(workspaceDir, 'one.txt', Buffer.from('a')).kind, 'created');
    });

    it('allows 500 files and overwriting them, but no new one', function () {
      for (var fileIndex = 0; fileIndex < 500; fileIndex++) {
        writeFileSync(join(workspaceDir, `f${fileIndex}.txt`), 'x');
      }

      assert.throws(function () {
        writeWorkspaceFile(workspaceDir, 'one-more.txt', Buffer.from('x'));
      }, { status: 413, message: 'Arbeitsordner voll (max. 500 Dateien pro Chat)' });
      assert.equal(writeWorkspaceFile(workspaceDir, 'f0.txt', Buffer.from('y')).kind, 'updated');
    });
  });

  describe('deleteWorkspaceFile', function () {
    it('deletes a file and reports the change', function () {
      writeFileSync(join(workspaceDir, 'a.js'), 'a');
      assert.deepEqual(deleteWorkspaceFile(workspaceDir, 'a.js'), { path: 'a.js', kind: 'deleted', size: 0, diff: null });
      assert.equal(existsSync(join(workspaceDir, 'a.js')), false);
    });

    it('removes folders the deletion left empty, up to the workspace', function () {
      mkdirSync(join(workspaceDir, 'a', 'b', 'c'), { recursive: true });
      writeFileSync(join(workspaceDir, 'a', 'b', 'c', 'tief.txt'), 'x');
      writeFileSync(join(workspaceDir, 'a', 'bleibt.txt'), 'y');
      mkdirSync(join(workspaceDir, 'solo'));
      writeFileSync(join(workspaceDir, 'solo', 'einzig.txt'), 'z');

      deleteWorkspaceFile(workspaceDir, 'a/b/c/tief.txt');
      deleteWorkspaceFile(workspaceDir, 'solo/einzig.txt');

      assert.equal(existsSync(join(workspaceDir, 'a', 'b')), false);
      assert.equal(existsSync(join(workspaceDir, 'a', 'bleibt.txt')), true);
      assert.equal(existsSync(join(workspaceDir, 'solo')), false);
      assert.equal(existsSync(workspaceDir), true);
    });

    it('returns 404 for missing files and folders', function () {
      mkdirSync(join(workspaceDir, 'sub'));
      assert.throws(function () {
        deleteWorkspaceFile(workspaceDir, 'missing.txt');
      }, { status: 404 });
      assert.throws(function () {
        deleteWorkspaceFile(workspaceDir, 'sub');
      }, { status: 404 });
      assert.ok(existsSync(join(workspaceDir, 'sub')));
    });
  });

  describe('uniqueWorkspaceName', function () {
    it('keeps a free name and numbers collisions', function () {
      assert.equal(uniqueWorkspaceName(workspaceDir, 'bericht.pdf'), 'bericht.pdf');
      writeFileSync(join(workspaceDir, 'bericht.pdf'), 'a');
      assert.equal(uniqueWorkspaceName(workspaceDir, 'bericht.pdf'), 'bericht (2).pdf');
      writeFileSync(join(workspaceDir, 'bericht (2).pdf'), 'b');
      assert.equal(uniqueWorkspaceName(workspaceDir, 'bericht.pdf'), 'bericht (3).pdf');
      mkdirSync(join(workspaceDir, 'notizen'));
      assert.equal(uniqueWorkspaceName(workspaceDir, 'notizen'), 'notizen (2)');
    });

    it('cleans special characters, folders and reserved names', function () {
      assert.equal(uniqueWorkspaceName(workspaceDir, '..\\..\\evil:name?.js'), 'evil_name_.js');
      assert.equal(uniqueWorkspaceName(workspaceDir, 'C:\\Users\\me\\Bericht <final>.pdf'), 'Bericht _final_.pdf');
      assert.equal(uniqueWorkspaceName(workspaceDir, '/etc/passwd'), 'passwd');
      assert.equal(uniqueWorkspaceName(workspaceDir, 'U\u0308bersicht.md'), 'Übersicht.md');
      assert.equal(uniqueWorkspaceName(workspaceDir, 'a\u0000b\u202e.txt'), 'a_b_.txt');
      assert.equal(uniqueWorkspaceName(workspaceDir, '  notiz. . '), 'notiz');
      assert.equal(uniqueWorkspaceName(workspaceDir, 'con.txt'), '_con.txt');
      assert.equal(uniqueWorkspaceName(workspaceDir, 'NUL'), '_NUL');
      assert.equal(uniqueWorkspaceName(workspaceDir, '...'), 'datei');
      assert.equal(uniqueWorkspaceName(workspaceDir, ''), 'datei');
      assert.equal(uniqueWorkspaceName(workspaceDir, 'ordner/'), 'datei');
    });

    it('shortens long names but keeps a short extension', function () {
      var longName = uniqueWorkspaceName(workspaceDir, 'x'.repeat(150) + '.pdf');
      assert.equal(longName, 'x'.repeat(86) + '.pdf');
      writeFileSync(join(workspaceDir, longName), 'a');
      assert.equal(uniqueWorkspaceName(workspaceDir, 'x'.repeat(150) + '.pdf'), 'x'.repeat(86) + ' (2).pdf');
      assert.equal(uniqueWorkspaceName(workspaceDir, 'a.' + 'y'.repeat(150)), 'a.' + 'y'.repeat(88));
      assert.equal(uniqueWorkspaceName(workspaceDir, 'z'.repeat(89) + ' .' + 'q'.repeat(20)), 'z'.repeat(89));
    });

    it('never cuts a letter outside the basic plane in half', function () {
      var cleanName = uniqueWorkspaceName(workspaceDir, 'a'.repeat(85) + '𝐀𝐀𝐀.txt');

      assert.equal(cleanName, 'a'.repeat(85) + '.txt');
      assert.equal(uniqueWorkspaceName(workspaceDir, 'a' + '𠀀'.repeat(60)), 'a' + '𠀀'.repeat(44));
      assert.equal(resolveWorkspacePath(workspaceDir, cleanName).absolutePath, resolve(workspaceDir, cleanName));
    });

    it('produces names that pass the path jail', function () {
      var names = ['..\\..\\evil:name?.js', 'a\u0000b', 'con', '  .  ', 'x'.repeat(150) + '.pdf', 'Bericht 2026|final*.docx'];
      for (var nameIndex = 0; nameIndex < names.length; nameIndex++) {
        var cleanName = uniqueWorkspaceName(workspaceDir, names[nameIndex]);
        assert.equal(resolveWorkspacePath(workspaceDir, cleanName).absolutePath, resolve(workspaceDir, cleanName));
      }
    });
  });

  function createLinkOrSkip(testContext, target, linkPath, linkType) {
    try {
      symlinkSync(target, linkPath, linkType);
    } catch (error) {
      if (error.code !== 'EPERM' && error.code !== 'EACCES') {
        throw error;
      }

      testContext.skip(`symbolic links unavailable: ${error.code}`);
      return false;
    }

    return true;
  }

  function assertLinkedFolderBlocked() {
    writeFileSync(join(workspaceDir, 'own.txt'), 'eigen');
    assert.throws(function () {
      resolveWorkspacePath(workspaceDir, 'linked/secret.txt');
    }, { status: 400 });
    assert.throws(function () {
      readWorkspaceFile(workspaceDir, 'linked/secret.txt');
    }, { status: 400 });
    assert.throws(function () {
      writeWorkspaceFile(workspaceDir, 'linked/new.txt', Buffer.from('neu'));
    }, { status: 400 });
    assert.throws(function () {
      deleteWorkspaceFile(workspaceDir, 'linked/secret.txt');
    }, { status: 400 });
    assert.throws(function () {
      deleteWorkspaceFile(workspaceDir, 'linked');
    }, { status: 400 });
    assert.equal(existsSync(join(outsideDir, 'new.txt')), false);
    assert.equal(readFileSync(join(outsideDir, 'secret.txt'), 'utf8'), 'geheim');
    assert.deepEqual(listedPaths(), ['own.txt']);
    assert.equal(listWorkspace(workspaceDir).usedBytes, 5);
  }

  function listedPaths() {
    var files = listWorkspace(workspaceDir).files;
    var paths = [];
    for (var fileIndex = 0; fileIndex < files.length; fileIndex++) {
      paths.push(files[fileIndex].path);
    }
    return paths;
  }
});
