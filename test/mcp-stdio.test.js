import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, it } from 'node:test';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { startMcpStdio } from '../src/mcp-stdio.js';
import { createTempVaultsRoot } from './helpers/temp-vault.js';

describe('mcp-stdio startup', function () {
  it('connects without touching the vault content first', async function () {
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

  it('answers the handshake and a first search with a cold index', async function () {
    var vaults = createTempVaultsRoot({
      docs: {
        meta: { name: 'docs', description: 'docs', toolPrefix: 'docs' },
        files: { 'guide/forms.md': '# Formulare\n\nEin FormGadget zeigt Felder einer Mappe an.' },
      },
    });
    var client = new Client({ name: 'stdio-test', version: '1.0.0' });
    var transport = new StdioClientTransport({
      command: process.execPath,
      args: ['src/mcp-stdio.js'],
      cwd: process.cwd(),
      env: { ...process.env, VAULTS_ROOT: vaults.root },
      stderr: 'ignore',
    });

    try {
      await client.connect(transport);
      var tools = await client.listTools();
      var result = await client.callTool({ name: 'docs_search', arguments: { query: 'FormGadget' } });

      var hasSearchTool = false;
      for (var toolIndex = 0; toolIndex < tools.tools.length; toolIndex++) {
        if (tools.tools[toolIndex].name === 'docs_search') {
          hasSearchTool = true;
          break;
        }
      }
      assert.ok(hasSearchTool);
      assert.match(result.content[0].text, /forms/);
    } finally {
      await client.close();
      vaults.cleanup();
    }
  });

  it('starts when invoked with a relative script path', function () {
    var vaultsRoot = join(tmpdir(), `docsvault-missing-${process.pid}-${Date.now()}`);
    var result = spawnSync(process.execPath, [
      '--import', './test/helpers/force-relative-argv.js',
      'src/mcp-stdio.js',
    ], {
      cwd: process.cwd(),
      encoding: 'utf8',
      env: { ...process.env, VAULTS_ROOT: vaultsRoot },
    });

    assert.equal(result.status, 0);
    assert.ok(result.stderr.includes('[mcp-stdio] WARNING: no vaults found under'));
  });
});
