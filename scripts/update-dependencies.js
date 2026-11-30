import { spawnSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

var SCRIPT_PATH = fileURLToPath(import.meta.url);
var PACKAGE_JSON_PATH = fileURLToPath(new URL('../package.json', import.meta.url));
var MODEL_SCRIPT_PATH = fileURLToPath(new URL('../src/codex-model.js', import.meta.url));

if (process.argv[1] === SCRIPT_PATH) {
  var packageJson = JSON.parse(readFileSync(PACKAGE_JSON_PATH, 'utf8'));
  var directDependencies = { ...packageJson.dependencies, ...packageJson.devDependencies };
  process.exitCode = updateDependencies(process.argv.slice(2), directDependencies, spawnSync, process);
}

export function updateDependencies(packageNames, directDependencies, spawn, runtime) {
  if (packageNames.length === 0) {
    console.error('Usage: npm run deps:update -- <direct dependency> [...]');
    return 1;
  }

  var requestedPackages = [];
  var seenPackages = Object.create(null);
  for (var packageIndex = 0; packageIndex < packageNames.length; packageIndex++) {
    var packageName = packageNames[packageIndex];
    if (!Object.hasOwn(directDependencies, packageName)) {
      console.error(`'${packageName}' ist keine direkte Dependency in package.json.`);
      return 1;
    }
    if (seenPackages[packageName]) {
      continue;
    }
    seenPackages[packageName] = true;
    requestedPackages.push(`${packageName}@latest`);
  }

  console.log(`Aktualisiere ${requestedPackages.length} direkte Dependencies...`);
  var npmCommands = [
    ['install'].concat(requestedPackages),
    ['ls'],
    ['audit', '--omit=dev', '--audit-level=high'],
    ['test']
  ];
  for (var commandIndex = 0; commandIndex < npmCommands.length; commandIndex++) {
    var npmExitCode = runCommand('npm', npmCommands[commandIndex], 'npm', spawn, runtime);
    if (npmExitCode !== 0) {
      return npmExitCode;
    }
  }

  var modelExitCode = runCommand('node', [MODEL_SCRIPT_PATH], 'Codex Modellprüfung', spawn, runtime);
  if (modelExitCode !== 0) {
    return modelExitCode;
  }

  var imageTag = `docsvault-dependency-check:${randomUUID()}`;
  var buildExitCode = runCommand('docker', ['build', '--platform', 'linux/amd64', '-t', imageTag, '.'], 'docker', spawn, runtime);
  var cleanupExitCode = runCommand('docker', ['image', 'rm', imageTag], 'docker image rm', spawn, runtime);
  if (buildExitCode !== 0) {
    return buildExitCode;
  }
  if (cleanupExitCode !== 0) {
    return cleanupExitCode;
  }

  console.log('Dependency-Update geprüft. Prüfe jetzt package.json und package-lock.json vor dem Commit.');
  return 0;
}

function runCommand(command, args, label, spawn, runtime) {
  var executable = command;
  var commandArgs = args;
  if (command === 'node') {
    executable = runtime.execPath;
  }
  if (runtime.platform === 'win32' && command === 'npm') {
    executable = runtime.execPath;
    commandArgs = [resolve(dirname(runtime.execPath), 'node_modules', 'npm', 'bin', 'npm-cli.js')].concat(args);
  }

  var result = spawn(executable, commandArgs, { stdio: 'inherit' });
  if (result.error) {
    console.error(result.error.message);
    return 1;
  }
  if (typeof result.status !== 'number') {
    console.error(`${label} wurde ohne Exit-Code beendet.`);
    return 1;
  }
  return result.status;
}
