import { parentPort } from 'node:worker_threads';
import { checkScript } from './scriptCheck.js';

parentPort.on('message', function (code) {
  try {
    parentPort.postMessage({ diagnostics: checkScript(code).diagnostics });
  } catch (err) {
    parentPort.postMessage({ error: err.message });
  }
});
