import { spawn, spawnSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { dirname } from 'node:path';
import { createInterface } from 'node:readline';
import { fileURLToPath } from 'node:url';

var SCRIPT_PATH = fileURLToPath(import.meta.url);
var DEFAULT_CODEX_MODEL = 'gpt-5.6-luna';

export async function resolveCodexModel(options = {}) {
  var runtime = options.runtime || process;
  var environment = runtime.env || process.env;
  var preferredModel = environment.CODEX_MODEL || DEFAULT_CODEX_MODEL;
  var preferredEffort = environment.CODEX_REASONING_EFFORT || 'low';
  var command = environment.CODEX_PATH;
  var args = ['app-server', '--listen', 'stdio://'];
  if (!command) {
    var require = createRequire(import.meta.resolve('@openai/codex-sdk'));
    command = runtime.execPath;
    args.unshift(require.resolve('@openai/codex/bin/codex.js'));
  }

  var models = await readModelCatalog(options.spawn || spawn, command, args, environment, options.timeoutMs || 20000);

  var selected;
  var recommended;
  var firstVisible;
  for (var modelIndex = 0; modelIndex < models.length; modelIndex++) {
    var model = models[modelIndex];
    var acceptsText = !model.inputModalities || model.inputModalities.includes('text');
    if (!acceptsText || model.supportedReasoningEfforts.length === 0) {
      continue;
    }

    if (model.model === preferredModel) {
      selected = model;
    }
    if (model.hidden) {
      continue;
    }

    if (!firstVisible) {
      firstVisible = model;
    }
    if (model.isDefault) {
      recommended = model;
    }
  }
  selected = selected || recommended || firstVisible;
  if (!selected) {
    throw new Error('Codex meldet kein verfügbares Textmodell mit Reasoning Optionen.');
  }

  var reasoningEffort = selected.defaultReasoningEffort;
  var supported = false;
  for (var effortIndex = 0; effortIndex < selected.supportedReasoningEfforts.length; effortIndex++) {
    var effort = selected.supportedReasoningEfforts[effortIndex];
    if (effort.reasoningEffort === preferredEffort) {
      reasoningEffort = preferredEffort;
      supported = true;
      break;
    }
    if (effort.reasoningEffort === reasoningEffort) {
      supported = true;
    }
  }
  if (!supported) {
    reasoningEffort = selected.supportedReasoningEfforts[0].reasoningEffort;
  }

  if (selected.model !== preferredModel) {
    console.log(`Codex Modell ${preferredModel} ist nicht verfügbar. Verwende ${selected.model}.`);
  }
  if (reasoningEffort !== preferredEffort) {
    console.log(`Reasoning ${preferredEffort} wird nicht unterstützt. Verwende ${reasoningEffort}.`);
  }
  return { model: selected.model, reasoningEffort };
}

function readModelCatalog(spawnProcess, command, args, environment, timeoutMs) {
  return new Promise(function (resolve, reject) {
    var child = spawnProcess(command, args, {
      cwd: dirname(dirname(SCRIPT_PATH)),
      env: environment,
      stdio: ['pipe', 'pipe', 'ignore'],
      windowsHide: true,
      detached: process.platform !== 'win32',
    });
    var reader = createInterface({ input: child.stdout });
    var catalog = [];
    var seenCursors = new Set();
    var requestId = 0;
    var finished = false;
    var failure;
    var cleanupTimer;
    var timeoutTimer = setTimeout(function () {
      finish(new Error('Zeitlimit bei der Codex Modellprüfung überschritten.'));
    }, timeoutMs);

    child.on('error', finish);
    child.stdin.on('error', finish);
    reader.on('error', finish);
    child.on('close', function (code) {
      clearTimeout(timeoutTimer);
      clearTimeout(cleanupTimer);
      reader.close();
      if (failure) {
        reject(failure);
        return;
      }

      if (!finished || code !== 0) {
        reject(new Error(`Codex Modellprüfung wurde vorzeitig beendet (Exit ${code}).`));
        return;
      }

      resolve(catalog);
    });

    reader.on('line', function (line) {
      if (finished) {
        return;
      }

      try {
        var message = JSON.parse(line);
        if (message.id !== requestId) {
          return;
        }

        if (message.error) {
          throw new Error(message.error.message || 'Codex Modellprüfung fehlgeschlagen.');
        }

        if (!message.result) {
          throw new Error('Ungültige Antwort der Codex CLI.');
        }

        if (requestId === 0) {
          writeMessage(child, { method: 'initialized', params: {} });
          requestId++;
          writeMessage(child, { id: requestId, method: 'account/read', params: { refreshToken: true } });
          return;
        }

        if (requestId === 1) {
          if (!message.result.account && message.result.requiresOpenaiAuth !== false) {
            throw new Error('Codex Login fehlt. Melde dich mit codex login an und wiederhole die Modellprüfung.');
          }

          requestId++;
          writeMessage(child, { id: requestId, method: 'model/list', params: { limit: 100, includeHidden: true } });
          return;
        }

        if (!Array.isArray(message.result.data)) {
          throw new Error('Ungültige Modellantwort der Codex CLI.');
        }

        for (var modelIndex = 0; modelIndex < message.result.data.length; modelIndex++) {
          var model = message.result.data[modelIndex];
          if (!isValidModel(model)) {
            throw new Error('Ungültige Modellantwort der Codex CLI.');
          }

          catalog.push(model);
        }

        var cursor = message.result.nextCursor;
        if (cursor) {
          if (typeof cursor !== 'string' || seenCursors.has(cursor)) {
            throw new Error('Ungültige Seitennavigation der Codex Modellliste.');
          }

          seenCursors.add(cursor);
          requestId++;
          writeMessage(child, { id: requestId, method: 'model/list', params: { limit: 100, includeHidden: true, cursor } });
          return;
        }

        finish();
      } catch (err) {
        finish(err);
      }
    });

    writeMessage(child, {
      id: requestId,
      method: 'initialize',
      params: { clientInfo: { name: 'docsvault_model_check', version: '0.2.0' } },
    });

    function finish(err) {
      if (finished) {
        return;
      }

      finished = true;
      failure = err;
      clearTimeout(timeoutTimer);
      child.stdin.end();
      cleanupTimer = setTimeout(function () {
        // the npm launcher and its native child process have to be killed together
        try {
          if (process.platform === 'win32' && child.pid) {
            spawnSync('taskkill', ['/PID', String(child.pid), '/T', '/F'], { stdio: 'ignore', windowsHide: true, timeout: 5000 });
          } else if (child.pid) {
            process.kill(-child.pid, 'SIGKILL');
          } else {
            child.kill('SIGKILL');
          }
        } catch (killError) {
          if (!failure) {
            failure = killError;
          }
        } finally {
          reader.close();
          child.stdout.destroy();
          child.stdin.destroy();
          child.unref();
          reject(failure || new Error('Codex Modellprüfung konnte den CLI Prozess nicht rechtzeitig beenden.'));
        }
      }, 1000);
    }
  });
}

function writeMessage(child, message) {
  child.stdin.write(JSON.stringify(message) + '\n');
}

function isValidModel(model) {
  if (!model || typeof model.model !== 'string' || !model.model.trim()) {
    return false;
  }

  if (!Array.isArray(model.supportedReasoningEfforts)) {
    return false;
  }

  if (model.inputModalities && !Array.isArray(model.inputModalities)) {
    return false;
  }

  for (var effortIndex = 0; effortIndex < model.supportedReasoningEfforts.length; effortIndex++) {
    var effort = model.supportedReasoningEfforts[effortIndex];
    if (!effort || typeof effort.reasoningEffort !== 'string' || !effort.reasoningEffort.trim()) {
      return false;
    }
  }
  return true;
}

if (process.argv[1] === SCRIPT_PATH) {
  resolveCodexModel().then(function (selection) {
    console.log(`Codex Modell geprüft: ${selection.model}, Reasoning: ${selection.reasoningEffort}.`);
  }).catch(function (err) {
    console.error(err.message);
    process.exitCode = 1;
  });
}
