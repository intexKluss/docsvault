import { fork } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { Worker } from 'node:worker_threads';
import { extractPdfPages } from '../vault/pdfText.js';

var MODULE_PATH = fileURLToPath(import.meta.url);
var MAX_PAGES = 500;
var READ_TIMEOUT_MS = 10000;
var READER_MAX_RSS_BYTES = 512 * 1024 * 1024;
var MEMORY_WATCH = `setInterval(function () { if (process.memoryUsage.rss() > ${READER_MAX_RSS_BYTES}) { process.kill(process.pid); } }, 50);`;

if (process.argv[1] === MODULE_PATH) {
  new Worker(MEMORY_WATCH, { eval: true }).unref();
  process.on('message', async function (request) {
    var reply = { text: '', complete: true };
    var lineCount = 1;
    var windowStart = -1;
    try {
      await extractPdfPages(request.pdfBuffer, function (pageText, pageNumber, pageCount) {
        var chunk = `--- Seite ${pageNumber} ---\n${pageText}`;
        if (pageNumber > 1) {
          chunk = '\n\n' + chunk;
        }
        reply.text += chunk;
        lineCount += chunk.split('\n').length - 1;
        if (windowStart === -1 && lineCount > request.startIndex) {
          windowStart = reply.text.length;
        }

        if (pageNumber === pageCount) {
          return true;
        }
        if (pageNumber === MAX_PAGES) {
          reply.text += `\n\n--- Ab Seite ${MAX_PAGES + 1} nicht gelesen, das PDF hat ${pageCount} Seiten ---`;
          return true;
        }
        if (lineCount > request.endLine || (windowStart !== -1 && reply.text.length - windowStart > request.maxChars)) {
          reply.complete = false;
          return true;
        }

        return false;
      });
    } catch (err) {
      process.send({ error: err.message });
      return;
    }

    process.send(reply);
  });
}

export function readWorkspacePdf(pdfBuffer, startIndex, endLine, maxChars) {
  return new Promise(function (resolve, reject) {
    var reader = fork(MODULE_PATH, {
      execArgv: [],
      serialization: 'advanced',
      timeout: READ_TIMEOUT_MS,
    });
    reader.once('message', function (reply) {
      reader.kill();
      if (reply.error) {
        reject(new Error(reply.error));
        return;
      }

      resolve(reply);
    });
    reader.once('exit', function (code, signal) {
      reject(new Error(`pdf reader stopped with ${signal || code}`));
    });
    reader.on('error', reject);
    reader.send({ pdfBuffer, startIndex, endLine, maxChars });
  });
}
