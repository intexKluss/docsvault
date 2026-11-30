var WAIT_TIMEOUT_MS = 4000;

export function waitForOpen(ws) {
  return new Promise(function (resolve, reject) {
    ws.on('open', resolve);
    ws.on('error', reject);
  });
}

export function waitForType(ws, wantedTypes) {
  var seenTypes = [];
  return new Promise(function (resolve, reject) {
    var timer = setTimeout(function () {
      ws.off('message', onMessage);
      reject(new Error(`timeout waiting for ${wantedTypes}, saw: ${seenTypes}`));
    }, WAIT_TIMEOUT_MS);

    function onMessage(rawMessage) {
      var message = JSON.parse(rawMessage.toString());
      seenTypes.push(message.type);
      if (!wantedTypes.includes(message.type)) {
        return;
      }

      clearTimeout(timer);
      ws.off('message', onMessage);
      resolve(message);
    }

    ws.on('message', onMessage);
  });
}
