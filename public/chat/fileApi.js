var KILOBYTE = 1024;
var MEGABYTE = 1024 * 1024;
var SIZE_FORMAT = { maximumFractionDigits: 1 };
var RATE_LIMIT_MESSAGE = 'Zu viele Anfragen. Warte kurz und versuch es dann noch einmal.';
var SERVER_ERROR_MESSAGE = 'Der Server hat einen Fehler gemeldet. Versuch es bitte noch einmal.';

export function fileUrl(chatId, path) {
  var url = '/api/chats/' + encodeURIComponent(chatId) + '/files';
  var segments = path.split('/');
  for (var segmentIndex = 0; segmentIndex < segments.length; segmentIndex++) {
    url += '/' + encodeURIComponent(segments[segmentIndex]);
  }
  return url;
}

export function readErrorMessage(response) {
  if (response.status === 429) {
    return Promise.resolve(RATE_LIMIT_MESSAGE);
  }
  if (response.status >= 500) {
    return Promise.resolve(SERVER_ERROR_MESSAGE);
  }

  var fallbackMessage = 'Die Anfrage ist fehlgeschlagen (Status ' + response.status + ').';
  return response.json().then(function (body) {
    return body.error || fallbackMessage;
  }).catch(function () {
    return fallbackMessage;
  });
}

export function formatSize(bytes) {
  if (bytes < KILOBYTE) {
    return bytes + ' B';
  }
  if (bytes < MEGABYTE) {
    return (bytes / KILOBYTE).toLocaleString('de-DE', SIZE_FORMAT) + ' KB';
  }

  return (bytes / MEGABYTE).toLocaleString('de-DE', SIZE_FORMAT) + ' MB';
}
