import { getBrowserKey } from './browserKey.js';

export function apiFetch(path, options = {}) {
  var headers = new Headers(options.headers);
  headers.set('X-Docsvault-Key', getBrowserKey());

  var apiToken = '';
  try {
    apiToken = sessionStorage.getItem('docsvaultToken') || '';
  } catch {
  }
  if (apiToken) {
    headers.set('Authorization', 'Bearer ' + apiToken);
  }

  return fetch(path, { ...options, headers });
}
