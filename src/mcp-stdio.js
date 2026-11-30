import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createMcpServer } from './mcp-handler.js';
import { loadVaultRegistry } from './vault-registry.js';

var MODULE_PATH = fileURLToPath(import.meta.url);
var VAULTS_ROOT = process.env.VAULTS_ROOT || resolve(dirname(MODULE_PATH), '..', 'vaults');

export async function startMcpStdio(options = {}) {
  var vaultsRoot = options.vaultsRoot || VAULTS_ROOT;
  var loadRegistry = options.loadVaultRegistry || loadVaultRegistry;
  var createServer = options.createMcpServer || createMcpServer;
  var Transport = options.StdioServerTransport || StdioServerTransport;

  var vaultRegistry = loadRegistry(vaultsRoot);
  if (vaultRegistry.length === 0) {
    console.error(`[mcp-stdio] WARNING: no vaults found under ${vaultsRoot}`);
  }

  var server = createServer(vaultRegistry);
  await server.connect(new Transport());
}

if (process.argv[1] && resolve(process.argv[1]) === MODULE_PATH) {
  if (process.env.VAULT_PATH && !process.env.VAULTS_ROOT) {
    console.error('[mcp-stdio] VAULT_PATH is deprecated, use VAULTS_ROOT (pointing to the parent dir containing vault folders).');
  }

  try {
    await startMcpStdio();
  } catch (err) {
    console.error(`[mcp-stdio] failed to start: ${err.message}`);
    process.exit(1);
  }
}
