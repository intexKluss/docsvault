import { z } from 'zod';
import { readWorkspaceFile } from '../workspace/workspace.js';
import { checkScript } from './scriptCheck.js';

var MAX_CODE_LENGTH = 500000;
var MAX_LISTED_DIAGNOSTICS = 50;
var CODE_FILE_NAME = 'code.js';
var READONLY_TOOL = { readOnlyHint: true, openWorldHint: false };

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
        throw new Error('Gib genau eins an: code oder path.');
      }
      if (hasCode) {
        return describeCheck(params.code, CODE_FILE_NAME);
      }

      var file = readWorkspaceFile(chat.workspaceDir, params.path);
      if (!file.isText) {
        throw new Error('Binärdatei, nicht lesbar.');
      }

      var code = file.buffer.toString('utf8');
      if (code.length > MAX_CODE_LENGTH) {
        throw new Error(`Die Datei ist zu groß für die Prüfung (max. ${MAX_CODE_LENGTH} Zeichen).`);
      }
      return describeCheck(code, file.path);
    }
  );
}

function describeCheck(code, fileName) {
  var diagnostics = checkScript(code, fileName).diagnostics;
  if (diagnostics.length === 0) {
    return { content: [{ type: 'text', text: `Keine Fehler in ${fileName}.` }] };
  }

  var text = `${diagnostics.length} Fehler in ${fileName}`;
  for (var diagnosticIndex = 0; diagnosticIndex < diagnostics.length && diagnosticIndex < MAX_LISTED_DIAGNOSTICS; diagnosticIndex++) {
    var diagnostic = diagnostics[diagnosticIndex];
    text += `\nZeile ${diagnostic.line}, Spalte ${diagnostic.column}: ${diagnostic.message} (TS${diagnostic.code})`;
  }
  if (diagnostics.length > MAX_LISTED_DIAGNOSTICS) {
    text += `\n… und ${diagnostics.length - MAX_LISTED_DIAGNOSTICS} weitere`;
  }
  return { content: [{ type: 'text', text }] };
}
