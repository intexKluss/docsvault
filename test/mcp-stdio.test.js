import { spawnSync } from 'node:child_process';
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { startMcpStdio } from '../src/mcp-stdio.js';

describe('mcp-stdio startup', () => {
  it('connects without touching the vault content first', async () => {
    var vaultPathRead = false;
    var connected = false;
    var vault = {
      toolPrefix: 'docs',
      get path() {
        vaultPathRead = true;
        return '/tmp/docs';
      },
    };
    await startMcpStdio({
      loadVaultRegistry: function () {
        return [vault];
      },
      createMcpServer: function () {
        return {
          async connect() {
            connected = true;
          },
        };
      },
      StdioServerTransport: class {},
    });

    assert.equal(connected, true);
    assert.equal(vaultPathRead, false, 'startup must not build a search index before the handshake');
  });

  it('starts when invoked with a relative script path', () => {
    var vaultsRoot = join(tmpdir(), `docsvault-missing-${process.pid}-${Date.now()}`);
    var result = spawnSync(process.execPath, [
      '--import', './test/helpers/force-relative-argv.js',
      'src/mcp-stdio.js',
    ], {
      cwd: process.cwd(),
      encoding: 'utf-8',
      env: { ...process.env, VAULTS_ROOT: vaultsRoot },
    });

    assert.equal(result.status, 0);
    assert.ok(result.stderr.includes('[mcp-stdio] WARNING: no vaults found under'));
  });
});
