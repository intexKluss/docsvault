import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createServer } from '../../src/server.js';
import { fakeBridge } from './fakeBridge.js';
import { createTempVaultsRoot } from './tempVault.js';

export async function startTestServer(vaults, bridge, extraEnv = {}) {
  var tempVaults = createTempVaultsRoot(vaults);
  var dataDir = mkdtempSync(join(tmpdir(), 'docsvault-data-'));
  var env = { ALLOW_NO_ORIGIN: 'true', VAULTS_ROOT: tempVaults.root, ...extraEnv };
  var previousEnv = {};
  for (var name in env) {
    previousEnv[name] = process.env[name];
    process.env[name] = env[name];
  }

  var started = await createServer({ port: 0, bridge: bridge || fakeBridge(), dataDir });
  return {
    port: started.port,
    vaultsRoot: tempVaults.root,
    dataDir,
    close() {
      started.server.close();
      tempVaults.cleanup();
      rmSync(dataDir, { recursive: true, force: true });
      for (var previousName in previousEnv) {
        if (previousEnv[previousName] === undefined) {
          delete process.env[previousName];
        } else {
          process.env[previousName] = previousEnv[previousName];
        }
      }
    },
  };
}
