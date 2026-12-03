var CATCH_UP_MS = 1000;
var MIN_CHARS_PER_MS = 0.1;

export function advanceTypewriter(typewriter, receivedLength, elapsedMs) {
  var catchUpSpeed = (receivedLength - typewriter.revealed) / CATCH_UP_MS;
  typewriter.speed = Math.max(typewriter.speed, catchUpSpeed, MIN_CHARS_PER_MS);
  typewriter.revealed = Math.min(receivedLength, typewriter.revealed + typewriter.speed * elapsedMs);
  if (typewriter.revealed === receivedLength) {
    typewriter.speed = 0;
  }
  return Math.floor(typewriter.revealed);
}
