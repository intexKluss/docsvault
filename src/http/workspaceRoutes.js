import { basename, extname } from 'node:path';
import express, { Router } from 'express';
import { hashBrowserKey } from '../chat/chatStore.js';
import { CHAT_NOT_FOUND_MESSAGE, FILE_TOO_LARGE_MESSAGE, IMAGE_CONTENT_TYPES, MAX_FILE_BYTES, MAX_WORKSPACE_BYTES, deleteWorkspaceFile, fileType, listWorkspace, readWorkspaceFile, uniqueWorkspaceName, writeWorkspaceFile } from '../workspace/workspace.js';
import { GENERIC_ERROR_MESSAGE } from './httpError.js';

var INVALID_KEY_MESSAGE = 'Kein gültiger Schlüssel.';
var MISSING_NAME_MESSAGE = 'Dateiname fehlt.';
var UNSUPPORTED_ENCODING_MESSAGE = 'Diese Kodierung des Uploads wird nicht unterstützt.';
var INVALID_URL_MESSAGE = 'Ungültige Zeichen in der Adresse.';

export function createWorkspaceRouter(chatStore, chatService) {
  var router = Router();
  var readBody = express.raw({
    type: function () {
      return true;
    },
    limit: MAX_FILE_BYTES,
  });

  router.use('/api/chats/:chatId', function (req, res, next) {
    var keyHash = hashBrowserKey(req.get('X-Docsvault-Key'));
    if (!keyHash) {
      return res.status(401).json({ error: INVALID_KEY_MESSAGE });
    }

    var workspaceDir = chatStore.workspaceDir(keyHash, req.params.chatId);
    if (!workspaceDir) {
      return res.status(404).json({ error: CHAT_NOT_FOUND_MESSAGE });
    }

    res.locals.keyHash = keyHash;
    res.locals.workspaceDir = workspaceDir;
    next();
  });

  router.get('/api/chats/:chatId/files', function (req, res) {
    var workspace = listWorkspace(res.locals.workspaceDir);
    res.json({ files: workspace.files, usedBytes: workspace.usedBytes, maxBytes: MAX_WORKSPACE_BYTES });
  });

  router.get('/api/chats/:chatId/files/*path', function (req, res) {
    var file = readWorkspaceFile(res.locals.workspaceDir, workspacePath(req.params.path));
    var contentType = 'application/octet-stream';
    if (file.type === 'image') {
      contentType = IMAGE_CONTENT_TYPES[extname(file.path).toLowerCase()];
    } else if (file.type === 'pdf') {
      contentType = 'application/pdf';
    } else if (file.isText) {
      contentType = 'text/plain; charset=utf-8';
    }

    res.set({ 'Content-Type': contentType, 'X-Content-Type-Options': 'nosniff', 'Cache-Control': 'no-store' });
    if (req.query.download === '1') {
      var encodedName = encodeURIComponent(basename(file.path)).replace(/['()*]/g, function (character) {
        return '%' + character.charCodeAt(0).toString(16).toUpperCase();
      });
      res.set('Content-Disposition', `attachment; filename*=UTF-8''${encodedName}`);
    }
    res.send(file.buffer);
  });

  router.put('/api/chats/:chatId/files/*path', readBody, function (req, res) {
    var change = writeWorkspaceFile(res.locals.workspaceDir, workspacePath(req.params.path), req.body || Buffer.alloc(0));
    chatService.notifyFileChange(res.locals.keyHash, req.params.chatId, change, 'user');
    res.json({ change });
  });

  router.post('/api/chats/:chatId/uploads', readBody, function (req, res) {
    var fileName = req.query.name;
    if (typeof fileName !== 'string' || !fileName) {
      return res.status(400).json({ error: MISSING_NAME_MESSAGE });
    }

    var uploadPath = uniqueWorkspaceName(res.locals.workspaceDir, fileName);
    var change = writeWorkspaceFile(res.locals.workspaceDir, uploadPath, req.body || Buffer.alloc(0));
    chatService.notifyFileChange(res.locals.keyHash, req.params.chatId, change, 'user');
    res.status(201).json({ file: { path: change.path, size: change.size, type: fileType(change.path) } });
  });

  router.delete('/api/chats/:chatId/files/*path', function (req, res) {
    var change = deleteWorkspaceFile(res.locals.workspaceDir, workspacePath(req.params.path));
    chatService.notifyFileChange(res.locals.keyHash, req.params.chatId, change, 'user');
    res.json({ change });
  });

  router.use('/api/chats', function (err, req, res, next) {
    if (err.type === 'entity.too.large') {
      return res.status(413).json({ error: FILE_TOO_LARGE_MESSAGE });
    }
    if (err.type === 'encoding.unsupported') {
      return res.status(415).json({ error: UNSUPPORTED_ENCODING_MESSAGE });
    }
    if (err instanceof URIError) {
      return res.status(400).json({ error: INVALID_URL_MESSAGE });
    }
    if (!err.status || err.status >= 500) {
      console.error(`[workspace] ${req.method} ${req.baseUrl}${req.path} failed: ${err.message}`);
      return res.status(500).json({ error: GENERIC_ERROR_MESSAGE });
    }

    res.status(err.status).json({ error: err.message });
  });

  return router;
}

function workspacePath(segments) {
  var relativePath = segments[0];
  for (var segmentIndex = 1; segmentIndex < segments.length; segmentIndex++) {
    relativePath += '/' + segments[segmentIndex];
  }

  return relativePath;
}
