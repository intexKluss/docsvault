import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { makeResizable } from '../../public/chat/panelResize.js';

var SIDEBAR = { cssVar: '--sidebar-width', storageKey: 'docsvaultSidebarWidth', min: 240, max: 480, growsTo: 'right' };

describe('makeResizable', function () {
  it('clamps a stored width that is too small or too large when it starts', function () {
    assert.equal(startWithStoredWidth('80px'), '240px');
    assert.equal(startWithStoredWidth('900px'), '480px');
    assert.equal(startWithStoredWidth('300px'), '300px');
  });

  it('keeps the default width when nothing is stored', function () {
    assert.equal(startWithStoredWidth(''), '');
  });
});

function startWithStoredWidth(storedWidth) {
  var properties = { '--sidebar-width': storedWidth };
  Object.defineProperty(globalThis, 'document', {
    value: {
      documentElement: {
        style: {
          getPropertyValue: function (name) {
            return properties[name] || '';
          },
          setProperty: function (name, value) {
            properties[name] = value;
          },
        },
      },
    },
    configurable: true,
    writable: true,
  });

  var handleEl = {
    parentElement: {},
    setAttribute: function () {},
    addEventListener: function () {},
  };
  makeResizable(handleEl, SIDEBAR);
  return properties['--sidebar-width'];
}
