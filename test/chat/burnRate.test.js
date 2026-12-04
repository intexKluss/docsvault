import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { formatBurnRate, formatResetTime } from '../../src/chat/codexUsage.js';

var FIVE_HOUR_RESET = Date.UTC(2026, 11, 4, 14, 30) / 1000;
var WEEK_RESET = Date.UTC(2026, 11, 9, 8, 5) / 1000;

describe('codex usage formatBurnRate', function () {
  it('reports the tighter window and both windows in the title', function () {
    var burnRate = formatBurnRate({
      primary: { usedPercent: 28, windowDurationMins: 300, resetsAt: FIVE_HOUR_RESET },
      secondary: { usedPercent: 5, windowDurationMins: 10080, resetsAt: WEEK_RESET },
    });

    assert.equal(burnRate.remaining, 72);
    assert.equal(burnRate.title, 'KI Kontingent\n5h: 72% frei, Reset 04.12., 15:30\nWoche: 95% frei, Reset 09.12., 09:05');
  });

  it('names unknown windows by hours and skips a missing window and reset', function () {
    var burnRate = formatBurnRate({ primary: null, secondary: { usedPercent: 60.4, windowDurationMins: 1440, resetsAt: null } });

    assert.equal(burnRate.remaining, 40);
    assert.equal(burnRate.title, 'KI Kontingent\n24h: 40% frei');
  });

  it('never reports less than zero percent', function () {
    var burnRate = formatBurnRate({ primary: { usedPercent: 104, windowDurationMins: 300, resetsAt: null }, secondary: null });

    assert.equal(burnRate.remaining, 0);
  });

  it('returns the full quota without windows', function () {
    assert.deepEqual(formatBurnRate({ primary: null, secondary: null }), { remaining: 100, title: 'KI Kontingent' });
  });

  it('formats reset times in Europe/Berlin', function () {
    assert.equal(formatResetTime(Date.UTC(2026, 6, 1, 22, 15) / 1000), '02.07., 00:15');
  });
});
