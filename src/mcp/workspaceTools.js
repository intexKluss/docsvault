import { z } from 'zod';
import { MAX_WORKSPACE_BYTES, deleteWorkspaceFile, listWorkspace, readWorkspaceFile, writeWorkspaceFile } from '../workspace/workspace.js';
import { readWorkspacePdf } from '../workspace/workspacePdf.js';
import { READONLY_TOOL, textContent } from './toolShared.js';

var MAX_READ_CHARS = 60000;
var WRITING_TOOL = { readOnlyHint: false, destructiveHint: true, openWorldHint: false };
var PATH_SCHEMA = z.string().describe('Relative path like ordner/datei.js.');
var IMAGE_MESSAGE = 'Bilder sehe ich nur, wenn der Nutzer sie an eine Nachricht anhängt.';
export var BINARY_FILE_MESSAGE = 'Binärdatei, nicht lesbar.';
var PDF_UNREADABLE_MESSAGE = 'Das PDF ist nicht lesbar.';
var SINGLE_LINE_MESSAGE = 'Die Datei hat nur eine Zeile.';

export function registerWorkspaceTools(server, chat) {
  server.tool(
    'workspace_list',
    'Files in the chat workspace with their size.',
    {},
    READONLY_TOOL,
    async function () {
      var workspace = listWorkspace(chat.workspaceDir);
      if (workspace.files.length === 0) {
        return textContent('Der Arbeitsordner ist leer.');
      }

      var text = '';
      for (var fileIndex = 0; fileIndex < workspace.files.length; fileIndex++) {
        var file = workspace.files[fileIndex];
        text += `${file.path}  ${formatSize(file.size)}\n`;
      }
      text += `${formatSize(workspace.usedBytes)} von ${formatSize(MAX_WORKSPACE_BYTES)} belegt`;
      return textContent(text);
    }
  );

  server.tool(
    'workspace_read',
    'Read a workspace file. Text by lines, PDFs as page text.',
    {
      path: PATH_SCHEMA,
      offset: z.number().int().min(1).optional().describe('First line, default 1.'),
      limit: z.number().int().min(1).optional().describe('Number of lines, output stops at 60000 characters.'),
    },
    READONLY_TOOL,
    async function (params) {
      var file = readWorkspaceFile(chat.workspaceDir, params.path);
      if (file.type === 'image') {
        throw new Error(IMAGE_MESSAGE);
      }
      if (file.type !== 'pdf' && !file.isText) {
        throw new Error(BINARY_FILE_MESSAGE);
      }

      var startIndex = (params.offset || 1) - 1;
      var text = '';
      var complete = true;
      if (file.type === 'pdf') {
        var endLine = Infinity;
        if (params.limit) {
          endLine = startIndex + params.limit;
        }
        try {
          var pdf = await readWorkspacePdf(file.buffer, startIndex, endLine, MAX_READ_CHARS);
        } catch (err) {
          console.warn(`[workspace] ${chat.id} ${file.path} pdf not readable: ${err.message}`);
          throw new Error(PDF_UNREADABLE_MESSAGE);
        }

        text = pdf.text;
        complete = pdf.complete;
      } else {
        text = file.buffer.toString('utf8');
      }

      var lines = text.split('\n');
      if (startIndex >= lines.length) {
        if (lines.length === 1) {
          throw new Error(SINGLE_LINE_MESSAGE);
        }
        throw new Error(`Die Datei hat nur ${lines.length} Zeilen.`);
      }

      var endIndex = lines.length;
      if (params.limit && startIndex + params.limit < endIndex) {
        endIndex = startIndex + params.limit;
      }

      var output = lines[startIndex];
      for (var lineIndex = startIndex + 1; lineIndex < endIndex && output.length <= MAX_READ_CHARS; lineIndex++) {
        output += '\n' + lines[lineIndex];
      }
      if (output.length <= MAX_READ_CHARS) {
        return textContent(output);
      }

      var cutIndex = output.lastIndexOf('\n', MAX_READ_CHARS);
      if (cutIndex === -1) {
        var longLineNote = `Zeile ${startIndex + 1} ist länger als ${MAX_READ_CHARS.toLocaleString('de-DE')} Zeichen und wurde gekürzt`;
        if (startIndex + 1 < lines.length || !complete) {
          longLineNote += `, mit offset ${startIndex + 2} weiterlesen`;
        }
        return textContent(`${output.slice(0, MAX_READ_CHARS)}\n[${longLineNote}]`);
      }

      var keptText = output.slice(0, cutIndex);
      var nextLine = startIndex + keptText.split('\n').length + 1;
      var lineTotal = '';
      if (complete) {
        lineTotal = ` von ${lines.length}`;
      }
      return textContent(`${keptText}\n[Gekürzt bei Zeile ${nextLine}${lineTotal}, mit offset weiterlesen]`);
    }
  );

  server.tool(
    'workspace_write',
    'Create or overwrite a workspace file with its full content.',
    {
      path: PATH_SCHEMA,
      content: z.string().max(1000000).describe('Complete new file content.'),
    },
    WRITING_TOOL,
    async function (params) {
      var change = writeWorkspaceFile(chat.workspaceDir, params.path, Buffer.from(params.content, 'utf8'));
      chat.notifyFileChange(change);
      if (change.kind === 'created') {
        return textContent(`Gespeichert: ${change.path} (neu, ${change.size} Bytes)`);
      }
      if (!change.diff) {
        return textContent(`Gespeichert: ${change.path} (${change.size} Bytes)`);
      }

      return textContent(`Gespeichert: ${change.path} (+${change.diff.additions} −${change.diff.deletions} Zeilen)`);
    }
  );

  server.tool(
    'workspace_delete',
    'Delete a workspace file.',
    {
      path: PATH_SCHEMA,
    },
    WRITING_TOOL,
    async function (params) {
      var change = deleteWorkspaceFile(chat.workspaceDir, params.path);
      chat.notifyFileChange(change);
      return textContent(`Gelöscht: ${change.path}`);
    }
  );
}

function formatSize(bytes) {
  if (bytes < 1024) {
    return `${bytes} Bytes`;
  }
  if (bytes < 1024 * 1024) {
    return `${(bytes / 1024).toLocaleString('de-DE', { maximumFractionDigits: 1 })} KB`;
  }

  return `${(bytes / 1024 / 1024).toLocaleString('de-DE', { maximumFractionDigits: 1 })} MB`;
}
