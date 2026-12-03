import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { advanceTypewriter } from '../../public/chat/typewriter.js';

var FRAME_MS = 1000 / 60;
var MAX_LAG_MS = 1000 + FRAME_MS;

describe('advanceTypewriter', function () {
  it('starts at once and reveals a big chunk completely after about one second', function () {
    var typewriter = { revealed: 0, speed: 0 };
    var visibleLengths = [];
    for (var frame = 0; frame < 61; frame++) {
      visibleLengths.push(advanceTypewriter(typewriter, 2500, FRAME_MS));
    }

    assert.ok(visibleLengths[0] > 0);
    assert.ok(visibleLengths[53] < 2500);
    assert.equal(visibleLengths[60], 2500);
  });

  it('never falls more than about one second behind and ends with the whole text', function () {
    var chunks = [
      { arrivesAtMs: 0, text: 'Kurzer Anfang. ' },
      { arrivesAtMs: 300, text: 'a'.repeat(3000) },
      { arrivesAtMs: 500, text: 'b'.repeat(5) },
      { arrivesAtMs: 1200, text: 'c'.repeat(800) },
      { arrivesAtMs: 1250, text: 'Ende.' },
    ];
    var typewriter = { revealed: 0, speed: 0 };
    var receivedText = '';
    var receivedChunks = 0;
    var chunkEnds = [];
    var visibleLength = 0;
    for (var nowMs = 0; nowMs < 3000; nowMs += FRAME_MS) {
      while (receivedChunks < chunks.length && chunks[receivedChunks].arrivesAtMs <= nowMs) {
        receivedText += chunks[receivedChunks].text;
        chunkEnds.push(receivedText.length);
        receivedChunks++;
      }

      var previousLength = visibleLength;
      visibleLength = advanceTypewriter(typewriter, receivedText.length, FRAME_MS);
      assert.ok(visibleLength >= previousLength);
      assert.ok(visibleLength <= receivedText.length);
      for (var chunkIndex = 0; chunkIndex < receivedChunks; chunkIndex++) {
        if (nowMs - chunks[chunkIndex].arrivesAtMs < MAX_LAG_MS) {
          continue;
        }

        assert.ok(visibleLength >= chunkEnds[chunkIndex], 'chunk ' + chunkIndex + ' is behind at ' + Math.round(nowMs) + ' ms');
      }
    }

    assert.equal(receivedText.slice(0, visibleLength), receivedText);
  });
});
