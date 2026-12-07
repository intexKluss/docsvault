import { getBrowserKey } from './browserKey.js';

var TOKEN_STORAGE_KEY = 'docsvaultToken';

export var apiToken = '';
try {
  apiToken = sessionStorage.getItem(TOKEN_STORAGE_KEY) || '';
} catch {
}

export function apiFetch(path, options = {}) {
  var headers = new Headers(options.headers);
  headers.set('X-Docsvault-Key', getBrowserKey());
  if (apiToken) {
    headers.set('Authorization', 'Bearer ' + apiToken);
  }

  return fetch(path, { ...options, headers });
}

export function setApiToken(token) {
  apiToken = token;
  try {
    sessionStorage.setItem(TOKEN_STORAGE_KEY, token);
  } catch {
  }
}
