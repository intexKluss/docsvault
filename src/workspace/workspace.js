import { existsSync, lstatSync, mkdirSync, readdirSync, readFileSync, rmdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { dirname, extname, join, resolve, sep } from 'node:path';
import { isUtf8 } from 'node:buffer';
import { httpError } from '../http/httpError.js';
import { buildHunks, diffLines } from '../vault/lineDiff.js';

export var MAX_FILE_BYTES = 10 * 1024 * 1024;
export var MAX_WORKSPACE_BYTES = 50 * 1024 * 1024;
export var FILE_TOO_LARGE_MESSAGE = `Datei zu groß (max. ${MAX_FILE_BYTES / 1024 / 1024} MB)`;
var MAX_FILES = 500;
var MAX_PATH_LENGTH = 300;
var MAX_SEGMENTS = 5;
var MAX_UPLOAD_NAME_LENGTH = 90;
var MAX_KEPT_EXTENSION_LENGTH = 10;
var MAX_DIFF_LINES = 400;
var TEXT_SNIFF_BYTES = 8000;
var SEGMENT_PATTERN = /^[\p{L}\p{N} ._()\[\]+@,'&=!#$%~-]{1,100}$/u;
var DISALLOWED_NAME_CHARACTERS = /[^\p{L}\p{N} ._()\[\]+@,'&=!#$%~-]/gu;
var RESERVED_NAME_PATTERN = /^(con|prn|aux|nul|conin\$|conout\$|com[0-9¹²³]|lpt[0-9¹²³]) *(\.|$)/i;
export var IMAGE_CONTENT_TYPES = { '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.gif': 'image/gif', '.webp': 'image/webp' };
var INVALID_PATH_MESSAGE = 'Ungültiger Pfad. Erwartet wird ein relativer Pfad wie ordner/datei.js.';
var SYMLINK_MESSAGE = 'Ungültiger Pfad: Verknüpfungen im Arbeitsordner werden nicht verfolgt.';
var WORKSPACE_BYTES_FULL_MESSAGE = `Arbeitsordner voll (max. ${MAX_WORKSPACE_BYTES / 1024 / 1024} MB pro Chat)`;
var WORKSPACE_FILES_FULL_MESSAGE = `Arbeitsordner voll (max. ${MAX_FILES} Dateien pro Chat)`;
export var CHAT_NOT_FOUND_MESSAGE = 'Chat nicht gefunden.';

export function resolveWorkspacePath(workspaceDir, relativePath) {
  if (typeof relativePath !== 'string' || relativePath.length < 1 || relativePath.length > MAX_PATH_LENGTH) {
    throw httpError(400, INVALID_PATH_MESSAGE);
  }

  var workspacePath = relativePath.replaceAll('\\', '/');
  var segments = workspacePath.split('/');
  if (segments.length > MAX_SEGMENTS) {
    throw httpError(400, INVALID_PATH_MESSAGE);
  }
  for (var segmentIndex = 0; segmentIndex < segments.length; segmentIndex++) {
    var segment = segments[segmentIndex];
    if (!SEGMENT_PATTERN.test(segment) || /[. ]$/.test(segment) || RESERVED_NAME_PATTERN.test(segment)) {
      throw httpError(400, INVALID_PATH_MESSAGE);
    }
  }

  var root = resolve(workspaceDir);
  var absolutePath = resolve(root, ...segments);
  if (!absolutePath.startsWith(root + sep)) {
    throw httpError(400, INVALID_PATH_MESSAGE);
  }

  var levelPath = root;
  for (var levelIndex = 0; levelIndex < segments.length; levelIndex++) {
    levelPath = join(levelPath, segments[levelIndex]);
    var stats = lstatSync(levelPath, { throwIfNoEntry: false });
    if (!stats) {
      break;
    }
    if (stats.isSymbolicLink()) {
      throw httpError(400, SYMLINK_MESSAGE);
    }
    if (levelIndex < segments.length - 1 && !stats.isDirectory()) {
      throw httpError(400, `Ungültiger Pfad: ${segments[levelIndex]} ist kein Ordner.`);
    }
  }

  return { absolutePath, workspacePath, stats };
}

export function fileType(relativePath) {
  var extension = extname(relativePath).toLowerCase();
  if (Object.hasOwn(IMAGE_CONTENT_TYPES, extension)) {
    return 'image';
  }
  if (extension === '.pdf') {
    return 'pdf';
  }

  return 'file';
}

export function listWorkspace(workspaceDir) {
  var listing = { files: [], usedBytes: 0 };
  if (!existsSync(workspaceDir)) {
    return listing;
  }

  collectFiles(workspaceDir, '', listing);
  listing.files.sort(function (first, second) {
    return first.path.localeCompare(second.path);
  });
  return listing;
}

export function readWorkspaceFile(workspaceDir, relativePath) {
  var { absolutePath, workspacePath, stats } = resolveWorkspacePath(workspaceDir, relativePath);
  if (!stats || !stats.isFile()) {
    throw httpError(404, `Datei nicht gefunden: ${workspacePath}`);
  }

  var buffer = readFileSync(absolutePath);
  return { path: workspacePath, buffer, size: buffer.length, type: fileType(workspacePath), isText: isTextBuffer(buffer) };
}

export function writeWorkspaceFile(workspaceDir, relativePath, buffer) {
  var { absolutePath, workspacePath, stats } = resolveWorkspacePath(workspaceDir, relativePath);
  if (buffer.length > MAX_FILE_BYTES) {
    throw httpError(413, FILE_TOO_LARGE_MESSAGE);
  }
  if (stats && !stats.isFile()) {
    throw httpError(400, `${workspacePath} ist keine Datei.`);
  }

  var workspace = listWorkspace(workspaceDir);
  var change = { path: workspacePath, kind: 'created', size: buffer.length, diff: null };
  var oldBuffer = Buffer.alloc(0);
  if (stats) {
    change.kind = 'updated';
    oldBuffer = readFileSync(absolutePath);
  }
  if (workspace.usedBytes - oldBuffer.length + buffer.length > MAX_WORKSPACE_BYTES) {
    throw httpError(413, WORKSPACE_BYTES_FULL_MESSAGE);
  }
  if (!stats && workspace.files.length >= MAX_FILES) {
    throw httpError(413, WORKSPACE_FILES_FULL_MESSAGE);
  }

  if (isTextBuffer(oldBuffer) && isTextBuffer(buffer)) {
    change.diff = buildHunks(diffLines(oldBuffer.toString('utf8'), buffer.toString('utf8')), MAX_DIFF_LINES);
  }

  if (!existsSync(dirname(workspaceDir))) {
    throw httpError(404, CHAT_NOT_FOUND_MESSAGE);
  }
  mkdirSync(dirname(absolutePath), { recursive: true });
  writeFileSync(absolutePath, buffer);
  return change;
}

export function deleteWorkspaceFile(workspaceDir, relativePath) {
  var { absolutePath, workspacePath, stats } = resolveWorkspacePath(workspaceDir, relativePath);
  if (!stats || !stats.isFile()) {
    throw httpError(404, `Datei nicht gefunden: ${workspacePath}`);
  }

  rmSync(absolutePath);
  var folder = dirname(absolutePath);
  while (folder !== resolve(workspaceDir) && readdirSync(folder).length === 0) {
    rmdirSync(folder);
    folder = dirname(folder);
  }
  return { path: workspacePath, kind: 'deleted', size: 0, diff: null };
}

export function uniqueWorkspaceName(workspaceDir, fileName) {
  var baseName = fileName.replaceAll('\\', '/').split('/').pop();
  var cleanName = baseName.normalize('NFC').replace(DISALLOWED_NAME_CHARACTERS, '_');
  if (cleanName.length > MAX_UPLOAD_NAME_LENGTH) {
    var keptExtension = extname(cleanName);
    if (keptExtension.length > MAX_KEPT_EXTENSION_LENGTH) {
      keptExtension = '';
    }
    var keptLength = MAX_UPLOAD_NAME_LENGTH - keptExtension.length;
    if (cleanName.codePointAt(keptLength - 1) > 0xffff) {
      keptLength--;
    }
    cleanName = cleanName.slice(0, keptLength) + keptExtension;
  }
  cleanName = cleanName.trim().replace(/[. ]+$/, '');
  if (!cleanName) {
    cleanName = 'datei';
  }
  if (RESERVED_NAME_PATTERN.test(cleanName)) {
    cleanName = '_' + cleanName;
  }

  var extension = extname(cleanName);
  var stem = cleanName.slice(0, cleanName.length - extension.length);
  var candidate = cleanName;
  var counter = 2;
  while (existsSync(join(workspaceDir, candidate))) {
    candidate = `${stem} (${counter})${extension}`;
    counter++;
  }

  return candidate;
}

function collectFiles(directory, prefix, listing) {
  var entries = readdirSync(directory, { withFileTypes: true });
  for (var entryIndex = 0; entryIndex < entries.length; entryIndex++) {
    var entry = entries[entryIndex];
    if (entry.isSymbolicLink()) {
      continue;
    }

    var entryPath = join(directory, entry.name);
    if (entry.isDirectory()) {
      collectFiles(entryPath, prefix + entry.name + '/', listing);
      continue;
    }
    if (!entry.isFile()) {
      continue;
    }

    var stats = statSync(entryPath);
    listing.files.push({ path: prefix + entry.name, size: stats.size, type: fileType(entry.name) });
    listing.usedBytes += stats.size;
  }
}

function isTextBuffer(buffer) {
  return !buffer.subarray(0, TEXT_SNIFF_BYTES).includes(0) && isUtf8(buffer);
}
