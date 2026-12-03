import { readDoc } from '../vault/vault.js';

export function handleRead(vaultPath, params) {
  if (!params.path.trim()) {
    return { error: 'path parameter required' };
  }

  var doc = readDoc(vaultPath, params.path, params.max_length, {
    heading: params.heading,
    locator: params.locator,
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
