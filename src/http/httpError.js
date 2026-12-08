export var GENERIC_ERROR_MESSAGE = 'Fehler bei der Verarbeitung. Bitte versuche es erneut.';

export function httpError(status, message, cause) {
  var error = new Error(message, { cause });
  error.status = status;
  return error;
}
