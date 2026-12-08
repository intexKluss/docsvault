import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { buildUsageLimits, formatResetTime } from '../../src/chat/codexUsage.js';

var FIVE_HOUR_RESET = Date.UTC(2026, 11, 4, 14, 30) / 1000;
var WEEK_RESET = Date.UTC(2026, 11, 9, 8, 5) / 1000;

describe('codex usage buildUsageLimits', function () {
  it('lists primary before secondary with name, remaining percent and reset as ISO', function () {
    var usageLimits = buildUsageLimits({
      primary: { usedPercent: 28, windowDurationMins: 300, resetsAt: FIVE_HOUR_RESET },
      secondary: { usedPercent: 5, windowDurationMins: 10080, resetsAt: WEEK_RESET },
    });

    assert.deepEqual(usageLimits, {
      windows: [
        { name: '5 h', remainingPercent: 72, resetsAt: '2026-12-04T14:30:00.000Z' },
        { name: 'Woche', remainingPercent: 95, resetsAt: '2026-12-09T08:05:00.000Z' },
      ],
    });
  });

  it('names other windows by hours, leaves out a missing window and keeps a missing reset as null', function () {
    var usageLimits = buildUsageLimits({ primary: null, secondary: { usedPercent: 60.4, windowDurationMins: 1440, resetsAt: null } });

    assert.deepEqual(usageLimits, { windows: [{ name: '24 h', remainingPercent: 40, resetsAt: null }] });
  });

  it('never reports less than zero percent', function () {
    var usageLimits = buildUsageLimits({ primary: { usedPercent: 104, windowDurationMins: 300, resetsAt: null }, secondary: null });

    assert.equal(usageLimits.windows[0].remainingPercent, 0);
  });

  it('returns no windows without windows', function () {
    assert.deepEqual(buildUsageLimits({ primary: null, secondary: null }), { windows: [] });
  });

  it('formats reset times in Europe/Berlin', function () {
    assert.equal(formatResetTime(Date.UTC(2026, 6, 1, 22, 15) / 1000), '02.07., 00:15');
  });
});
