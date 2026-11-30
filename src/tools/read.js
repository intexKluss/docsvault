import { readDoc, DEFAULT_READ_LENGTH, MAX_READ_LENGTH } from './vault.js';

export var MAX_MCP_READ_LENGTH = 25000;

export function handleRead(vaultPath, params, maxReadLength = MAX_READ_LENGTH) {
  if (!params.path.trim()) {
    return { error: 'path parameter required' };
  }

  var maxLength = Math.min(params.max_length || DEFAULT_READ_LENGTH, maxReadLength);
  var doc = readDoc(vaultPath, params.path, maxLength, {
    heading: params.heading,
    locator: params.locator,
    maxTokens: params.max_tokens,
  });
  if (!doc) {
    return { error: `Document not found: ${params.path}` };
  }

  if (!doc.error) {
    return doc;
  }

  var error = doc.error;
  for (var candidateIndex = 0; candidateIndex < doc.candidates.length; candidateIndex++) {
    error += `\n${doc.candidates[candidateIndex]}`;
  }
  return { error };
}
