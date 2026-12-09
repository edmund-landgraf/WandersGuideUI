import fs from 'fs';
import os from 'os';
import path from 'path';
import test from 'node:test';
import assert from 'node:assert/strict';
import { portraitDisplayName, walkPortraitDirectory } from './portrait-catalog.mjs';

test('display names come from the filename', () => {
  assert.equal(portraitDisplayName('grippli-scout.jpg'), 'Grippli Scout');
  assert.equal(portraitDisplayName('mira-valen.webp'), 'Mira Valen');
});

test('walk keeps supported extensions in path order and records removal', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'portraits-'));
  fs.mkdirSync(path.join(root, 'pf2e-generated'));
  fs.writeFileSync(path.join(root, 'zeta.jpg'), 'a');
  fs.writeFileSync(path.join(root, 'pf2e-generated', 'ada.png'), 'b');
  fs.writeFileSync(path.join(root, 'pf2e-generated', 'bea.webp'), 'c');
  const first = walkPortraitDirectory(root).map((entry) => entry.url);
  assert.deepEqual(first, [
    '/portraits/pf2e-generated/ada.png',
    '/portraits/pf2e-generated/bea.webp',
    '/portraits/zeta.jpg',
  ]);
  fs.unlinkSync(path.join(root, 'pf2e-generated', 'ada.png'));
  const second = walkPortraitDirectory(root).map((entry) => entry.url);
  assert.deepEqual(second, ['/portraits/pf2e-generated/bea.webp', '/portraits/zeta.jpg']);
  fs.rmSync(root, { recursive: true, force: true });
});

test('an unsupported file fails the walk', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'portraits-'));
  fs.writeFileSync(path.join(root, 'notes.txt'), 'nope');
  assert.throws(() => walkPortraitDirectory(root), /Unsupported portrait file: notes\.txt/);
  fs.rmSync(root, { recursive: true, force: true });
});
