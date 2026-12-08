export function httpError(status, message) {
  var error = new Error(message);
  error.status = status;
  return error;
}
