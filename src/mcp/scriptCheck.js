import { readdirSync } from 'node:fs';
import { join } from 'node:path';
import ts from 'typescript';

export var COMPILER_OPTIONS = {
  allowJs: true,
  checkJs: true,
  noEmit: true,
  noResolve: true,
  strict: false,
  target: ts.ScriptTarget.ES2016,
  lib: ['lib.es2016.d.ts', 'lib.scripthost.d.ts'],
  skipLibCheck: true,
  types: [],
};
var CHECK_FILE_NAME = '/docsvaultCheck/script.js';
var IGNORED_CODES = [1108, 2307];
var NO_TYPINGS_MESSAGE = 'Keine DOCUMENTS Typings eingebunden (TYPINGS_DIR fehlt).';

var typings = null;

export function checkScript(code, fileName) {
  var startedAt = Date.now();
  var typingsDir = process.env.TYPINGS_DIR;
  if (!typingsDir) {
    throw new Error(NO_TYPINGS_MESSAGE);
  }
  if (!typings || typings.dir !== typingsDir) {
    typings = loadTypings(typingsDir);
  }
  if (typings.count === 0) {
    throw new Error(NO_TYPINGS_MESSAGE);
  }

  var host = {
    ...typings.host,
    getSourceFile: function (name, languageVersionOrOptions) {
      if (name === CHECK_FILE_NAME) {
        return ts.createSourceFile(name, code, languageVersionOrOptions);
      }

      return typings.host.getSourceFile(name, languageVersionOrOptions);
    },
  };
  var program = ts.createProgram({ rootNames: typings.rootNames, options: COMPILER_OPTIONS, host });
  var sourceFile = program.getSourceFile(CHECK_FILE_NAME);
  var found = program.getSyntacticDiagnostics(sourceFile).concat(program.getSemanticDiagnostics(sourceFile));
  found.sort(function (first, second) {
    return first.start - second.start;
  });

  var diagnostics = [];
  for (var foundIndex = 0; foundIndex < found.length; foundIndex++) {
    var diagnostic = found[foundIndex];
    if (diagnostic.category !== ts.DiagnosticCategory.Error && diagnostic.category !== ts.DiagnosticCategory.Warning) {
      continue;
    }
    if (IGNORED_CODES.includes(diagnostic.code)) {
      continue;
    }

    var position = sourceFile.getLineAndCharacterOfPosition(diagnostic.start);
    var message = ts.flattenDiagnosticMessageText(diagnostic.messageText, '\n').replace(/\s*\n\s*/g, ' ');
    diagnostics.push({ line: position.line + 1, column: position.character + 1, code: diagnostic.code, message });
  }

  console.log(`[check] ${fileName} ${diagnostics.length} Fehler in ${Date.now() - startedAt}ms`);
  return { diagnostics, typingsCount: typings.count };
}

function loadTypings(typingsDir) {
  var rootNames = [];
  var entries = readdirSync(typingsDir, { withFileTypes: true });
  for (var entryIndex = 0; entryIndex < entries.length; entryIndex++) {
    if (entries[entryIndex].isFile() && entries[entryIndex].name.endsWith('.d.ts')) {
      rootNames.push(join(typingsDir, entries[entryIndex].name));
    }
  }

  var count = rootNames.length;
  rootNames.push(CHECK_FILE_NAME);

  var sourceFiles = new Map();
  var host = ts.createCompilerHost(COMPILER_OPTIONS);
  var readSourceFile = host.getSourceFile;
  host.getSourceFile = function (name, languageVersionOrOptions) {
    if (!sourceFiles.has(name)) {
      sourceFiles.set(name, readSourceFile(name, languageVersionOrOptions));
    }

    return sourceFiles.get(name);
  };

  return { dir: typingsDir, count, rootNames, host };
}
