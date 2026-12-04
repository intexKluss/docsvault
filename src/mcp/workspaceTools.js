import { z } from 'zod';
import { extractPdfPages } from '../vault/pdfText.js';
import { MAX_WORKSPACE_BYTES, deleteWorkspaceFile, listWorkspace, readWorkspaceFile, writeWorkspaceFile } from '../workspace/workspace.js';

var MAX_READ_CHARS = 60000;
var READONLY_TOOL = { readOnlyHint: true, openWorldHint: false };
var WRITING_TOOL = { readOnlyHint: false, destructiveHint: true, openWorldHint: false };
var PATH_SCHEMA = z.string().max(300).describe('Relative path like ordner/datei.js.');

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
      limit: z.number().int().min(1).max(5000).optional().describe('Number of lines.'),
    },
    READONLY_TOOL,
    async function (params) {
      var file = readWorkspaceFile(chat.workspaceDir, params.path);
      if (file.type === 'image') {
        throw new Error('Bilder sehe ich nur, wenn der Nutzer sie an eine Nachricht anhängt.');
      }

      var text = '';
      if (file.type === 'pdf') {
        try {
          var pages = await extractPdfPages(file.buffer);
        } catch {
          throw new Error('Das PDF ist nicht lesbar.');
        }

        for (var pageIndex = 0; pageIndex < pages.length; pageIndex++) {
          if (pageIndex > 0) {
            text += '\n\n';
          }
          text += `--- Seite ${pageIndex + 1} ---\n${pages[pageIndex]}`;
        }
      } else if (file.isText) {
        text = file.buffer.toString('utf8');
      } else {
        throw new Error('Binärdatei, nicht lesbar.');
      }

      var lines = text.split('\n');
      var startIndex = (params.offset || 1) - 1;
      if (startIndex >= lines.length) {
        throw new Error(`Die Datei hat nur ${lines.length} Zeilen.`);
      }

      var endIndex = lines.length;
      if (params.limit && startIndex + params.limit < endIndex) {
        endIndex = startIndex + params.limit;
      }

      var output = '';
      for (var lineIndex = startIndex; lineIndex < endIndex; lineIndex++) {
        var line = lines[lineIndex];
        if (lineIndex > startIndex) {
          line = '\n' + line;
        }
        if (output.length + line.length > MAX_READ_CHARS) {
          if (lineIndex === startIndex) {
            output = line.slice(0, MAX_READ_CHARS);
            lineIndex++;
          }
          return textContent(`${output}\n[Gekürzt bei Zeile ${lineIndex + 1} von ${lines.length}, mit offset weiterlesen]`);
        }
        output += line;
      }
      return textContent(output);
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

function textContent(text) {
  return { content: [{ type: 'text', text }] };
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
