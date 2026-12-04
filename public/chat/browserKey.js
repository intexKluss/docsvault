var STORAGE_KEY = 'docsvaultKey';
var KEY_BYTES = 32;
var KEY_PATTERN = /^[A-Za-z0-9_-]{43}$/;

var browserKey = '';

export function getBrowserKey() {
  if (browserKey) {
    return browserKey;
  }

  try {
    browserKey = localStorage.getItem(STORAGE_KEY) || '';
  } catch {
  }
  if (KEY_PATTERN.test(browserKey)) {
    return browserKey;
  }

  var keyBytes = crypto.getRandomValues(new Uint8Array(KEY_BYTES));
  var binaryKey = '';
  for (var byteIndex = 0; byteIndex < keyBytes.length; byteIndex++) {
    binaryKey += String.fromCharCode(keyBytes[byteIndex]);
  }
  browserKey = btoa(binaryKey).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  try {
    localStorage.setItem(STORAGE_KEY, browserKey);
  } catch {
  }
  return browserKey;
}
