import { mkdtempSync, writeFileSync, mkdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';

export function createTempVaultsRoot(vaults = {}) {
  var root = mkdtempSync(join(tmpdir(), 'otris-vaults-'));

  for (var folderName in vaults) {
    var vault = vaults[folderName];
    var vaultDir = join(root, folderName);
    mkdirSync(vaultDir, { recursive: true });

    if (typeof vault.meta === 'string') {
      writeFileSync(join(vaultDir, '_meta.json'), vault.meta);
    } else if (vault.meta !== undefined) {
      writeFileSync(join(vaultDir, '_meta.json'), JSON.stringify(vault.meta, null, 2));
    }

    var files = vault.files || {};
    for (var relativePath in files) {
      var filePath = join(vaultDir, relativePath);
      mkdirSync(dirname(filePath), { recursive: true });
      writeFileSync(filePath, files[relativePath]);
    }
  }

  return {
    root,
    cleanup() {
      rmSync(root, { recursive: true, force: true });
    },
  };
}
