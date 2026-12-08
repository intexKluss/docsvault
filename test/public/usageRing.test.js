import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { usageRows } from '../../public/chat/usageRing.js';

var RESET_AT = new Date(2026, 11, 8, 14, 30).toISOString();
var USAGE_LIMITS = {
  windows: [
    { name: '5 h', remainingPercent: 64, resetsAt: RESET_AT },
    { name: 'Woche', remainingPercent: 95, resetsAt: null },
  ],
};

describe('usageRows', function () {
  it('shows context, 5 h and week as used share with tokens and reset time', function () {
    var contextUsage = { type: 'context_usage', chatId: 'c1', contextPercent: 19, usedTokens: 92000, windowTokens: 475000 };

    assert.deepEqual(usageRows(contextUsage, USAGE_LIMITS, true), [
      { name: 'Kontext', usedPercent: 19, level: 'ok', text: '19 % belegt', detail: '92.000 von 475.000 Tokens' },
      { name: 'Kontingent 5 h', usedPercent: 36, level: 'ok', text: '36 % verbraucht', detail: 'Reset Di., 08.12., 14:30' },
      { name: 'Kontingent Woche', usedPercent: 5, level: 'ok', text: '5 % verbraucht', detail: '' },
    ]);
  });

  it('leaves out the context on the start page', function () {
    var rows = usageRows(null, USAGE_LIMITS, false);

    assert.deepEqual([rows[0].name, rows[1].name], ['Kontingent 5 h', 'Kontingent Woche']);
    assert.equal(rows.length, 2);
  });

  it('marks missing values as unknown and keeps all three slots', function () {
    assert.deepEqual(usageRows(null, null, true), [
      { name: 'Kontext', usedPercent: null, level: 'unknown', text: 'unbekannt', detail: '' },
      { name: 'Kontingent 5 h', usedPercent: null, level: 'unknown', text: 'unbekannt', detail: '' },
      { name: 'Kontingent Woche', usedPercent: null, level: 'unknown', text: 'unbekannt', detail: '' },
    ]);
  });

  it('puts a lone week into its own slot and names another hour window after the server', function () {
    var onlyWeek = usageRows(null, { windows: [{ name: 'Woche', remainingPercent: 40, resetsAt: null }] }, false);
    assert.deepEqual([onlyWeek[0].level, onlyWeek[1].usedPercent], ['unknown', 60]);

    var dayWindow = usageRows(null, { windows: [{ name: '24 h', remainingPercent: 80, resetsAt: null }] }, false);
    assert.equal(dayWindow[0].name, 'Kontingent 24 h');
    assert.equal(dayWindow[1].level, 'unknown');
  });

  it('shows only the percent for a context from the history without tokens', function () {
    var rows = usageRows({ contextPercent: 33.6 }, null, true);

    assert.deepEqual(rows[0], { name: 'Kontext', usedPercent: 34, level: 'ok', text: '34 % belegt', detail: '' });
  });

  it('warns from 70 % context and turns critical from 90 %', function () {
    assert.equal(usageRows({ contextPercent: 69 }, null, true)[0].level, 'ok');
    assert.equal(usageRows({ contextPercent: 70 }, null, true)[0].level, 'warn');
    assert.equal(usageRows({ contextPercent: 90 }, null, true)[0].level, 'critical');
  });

  it('warns below 50 % remaining quota and turns critical at 30 %', function () {
    var levels = [];
    var remainingValues = [50, 49, 31, 30, 0];
    for (var valueIndex = 0; valueIndex < remainingValues.length; valueIndex++) {
      var rows = usageRows(null, { windows: [{ name: '5 h', remainingPercent: remainingValues[valueIndex], resetsAt: null }] }, false);
      levels.push(rows[0].level);
    }

    assert.deepEqual(levels, ['ok', 'warn', 'warn', 'critical', 'critical']);
  });
});
