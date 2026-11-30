import { createServer } from '../../src/server.js';
import { createTempVaultsRoot } from './temp-vault.js';

export async function startTestServer(vaults, bridge, extraEnv = {}) {
  var tempVaults = createTempVaultsRoot(vaults);
  var env = { ALLOW_NO_ORIGIN: 'true', VAULTS_ROOT: tempVaults.root, ...extraEnv };
  var previousEnv = {};
  for (var name in env) {
    previousEnv[name] = process.env[name];
    process.env[name] = env[name];
  }

  var started = await createServer({ port: 0, bridge });
  return {
    port: started.port,
    vaultsRoot: tempVaults.root,
    close() {
      started.server.close();
      tempVaults.cleanup();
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
