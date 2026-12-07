import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { chatGroupLabel } from '../../public/chat/chatList.js';

var NOW = new Date(2026, 11, 4, 15, 30);

describe('chatGroupLabel', function () {
  it('puts chats active since local midnight under Heute', function () {
    assert.equal(chatGroupLabel(new Date(2026, 11, 4, 0, 0).toISOString(), NOW), 'Heute');
    assert.equal(chatGroupLabel(new Date(2026, 11, 4, 15, 29).toISOString(), NOW), 'Heute');
  });

  it('puts the seven days before today under Letzte 7 Tage', function () {
    assert.equal(chatGroupLabel(new Date(2026, 11, 3, 23, 59).toISOString(), NOW), 'Letzte 7 Tage');
    assert.equal(chatGroupLabel(new Date(2026, 10, 27, 0, 0).toISOString(), NOW), 'Letzte 7 Tage');
  });

  it('puts everything before that under Älter', function () {
    assert.equal(chatGroupLabel(new Date(2026, 10, 26, 23, 59).toISOString(), NOW), 'Älter');
    assert.equal(chatGroupLabel(new Date(2025, 0, 1).toISOString(), NOW), 'Älter');
  });
});
