import assert from 'node:assert/strict';
import { test } from 'node:test';
import { ancestryFromDetails, classLabelFromDetails, maskEmail, rowFromCharacter } from '../_wgui-ext/admin-character-list.ts';

test('maskEmail matches the admin player list mask', () => {
  assert.equal(maskEmail('player@example.com'), 'p***@example.com');
  assert.equal(maskEmail(''), null);
  assert.equal(maskEmail('bad'), null);
});

test('rowFromCharacter extracts ancestry and class', () => {
  const row = rowFromCharacter(
    {
      id: 42,
      user_id: 'cccccccc-cccc-4ccc-8ccc-cccccccccccc',
      name: 'Hero',
      details: { ancestry: { name: 'Human' }, class: { name: 'Fighter' } },
    },
    'Player',
    'p***@example.com',
  );
  assert.equal(row.ancestry, 'Human');
  assert.equal(row.class_label, 'Fighter');
  assert.equal(row.owner_display_name, 'Player');
});

test('classLabelFromDetails prefers primary class', () => {
  assert.equal(classLabelFromDetails({ class: { name: 'Wizard' } }), 'Wizard');
  assert.equal(classLabelFromDetails({ class_2: { name: 'Rogue' } }), 'Rogue');
  assert.equal(ancestryFromDetails({ ancestry: { name: 'Elf' } }), 'Elf');
});