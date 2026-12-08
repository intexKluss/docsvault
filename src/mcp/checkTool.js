import { once } from 'node:events';
import { SHARE_ENV, Worker } from 'node:worker_threads';
import { z } from 'zod';
import { readWorkspaceFile } from '../workspace/workspace.js';
import { READONLY_TOOL, textContent } from './toolShared.js';
import { BINARY_FILE_MESSAGE } from './workspaceTools.js';

var MAX_CODE_LENGTH = 200000;
var MAX_LISTED_DIAGNOSTICS = 50;
var CHECK_TIMEOUT_MS = 5000;
var CHECK_WORKER_HEAP_MB = 512;
var CHECK_WORKER_URL = new URL('./checkWorker.js', import.meta.url);
var CODE_FILE_NAME = 'code.js';
var CODE_OR_PATH_MESSAGE = 'Gib genau eins an: code oder path.';
var CODE_TOO_LARGE_MESSAGE = `Die Datei ist zu groß für die Prüfung (max. ${MAX_CODE_LENGTH} Zeichen).`;
var CHECK_ABORTED_MESSAGE = 'Die Prüfung brauchte zu lange oder zu viel Speicher und wurde abgebrochen.';

var checkWorker = null;
var checkQueue = Promise.resolve();

export function registerCheckTool(server, chat) {
  var schema = {
    code: z.string().max(MAX_CODE_LENGTH).describe('JavaScript source.'),
  };
  if (chat) {
    schema = {
      code: z.string().max(MAX_CODE_LENGTH).optional().describe('JavaScript source.'),
      path: z.string().max(300).optional().describe('Workspace file instead of code.'),
    };
  }

  server.tool(
    'docsvault_check',
    'Type check DOCUMENTS PortalScript code against the typings. The code never runs.',
    schema,
    READONLY_TOOL,
    async function (params) {
      var hasCode = params.code !== undefined;
      var hasPath = params.path !== undefined;
      if (hasCode === hasPath) {
        throw new Error(CODE_OR_PATH_MESSAGE);
      }
      if (hasCode) {
        return describeCheck(params.code, CODE_FILE_NAME);
      }

      var file = readWorkspaceFile(chat.workspaceDir, params.path);
      if (!file.isText) {
        throw new Error(BINARY_FILE_MESSAGE);
      }

      var code = file.buffer.toString('utf8');
      if (code.length > MAX_CODE_LENGTH) {
        throw new Error(CODE_TOO_LARGE_MESSAGE);
      }
      return describeCheck(code, file.path);
    }
  );
}

async function describeCheck(code, fileName) {
  var startedAt = Date.now();
  var queuedCheck = checkQueue.then(function () {
    return checkInWorker(code);
  });
  checkQueue = queuedCheck.catch(function () {});
  var diagnostics = await queuedCheck;
  console.log(`[check] ${fileName} ${diagnostics.length} errors in ${Date.now() - startedAt} ms`);
  if (diagnostics.length === 0) {
    return { ...textContent(`Keine Fehler in ${fileName}.`), structuredContent: { errorCount: 0 } };
  }

  var text = `${diagnostics.length} Fehler in ${fileName}`;
  for (var diagnosticIndex = 0; diagnosticIndex < diagnostics.length && diagnosticIndex < MAX_LISTED_DIAGNOSTICS; diagnosticIndex++) {
    var diagnostic = diagnostics[diagnosticIndex];
    text += `\nZeile ${diagnostic.line}, Spalte ${diagnostic.column}: ${diagnostic.message} (TS${diagnostic.code})`;
  }
  if (diagnostics.length > MAX_LISTED_DIAGNOSTICS) {
    text += `\n… und ${diagnostics.length - MAX_LISTED_DIAGNOSTICS} weitere`;
  }
  return { ...textContent(text), structuredContent: { errorCount: diagnostics.length } };
}

async function checkInWorker(code) {
  if (!checkWorker) {
    checkWorker = new Worker(CHECK_WORKER_URL, { env: SHARE_ENV, resourceLimits: { maxOldGenerationSizeMb: CHECK_WORKER_HEAP_MB } });
  }

  var worker = checkWorker;
  var timeout = new AbortController();
  var timer = setTimeout(function () {
    timeout.abort();
  }, CHECK_TIMEOUT_MS);
  worker.ref();
  worker.postMessage(code);
  try {
    var [reply] = await once(worker, 'message', { signal: timeout.signal });
  } catch (err) {
    checkWorker = null;
    worker.terminate();
    console.warn(`[check] worker stopped: ${err.message}`);
    throw new Error(CHECK_ABORTED_MESSAGE);
  } finally {
    clearTimeout(timer);
    worker.unref();
  }

  if (reply.error) {
    throw new Error(reply.error);
  }
  return reply.diagnostics;
}
