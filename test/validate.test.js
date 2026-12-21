import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as v from '../lib/validate.js';

test('settings: valid patch passes and numeric strings are coerced', () => {
  assert.deepEqual(v.settingsPatch({ pomoWork: '30', model: 'opus', autoCommit: false }), { pomoWork: 30, model: 'opus', autoCommit: false });
});

test('settings: bad values are rejected with readable messages', () => {
  assert.throws(() => v.settingsPatch({ pomoWork: '' }), /Focus length must be a whole number/);
  assert.throws(() => v.settingsPatch({ pomoWork: 0 }), /between 1 and 120/);
  assert.throws(() => v.settingsPatch({ dailyGoalXp: -5 }), /between 10 and 500/);
  assert.throws(() => v.settingsPatch({ pomoBreak: 2.5 }), /whole number/);
  assert.throws(() => v.settingsPatch({ model: '; rm -rf ~' }), /Claude model/);
  assert.throws(() => v.settingsPatch({ evil: 1 }), /Unknown setting: evil/);
  assert.throws(() => v.settingsPatch({ autoCommit: 'yes' }), /on or off/);
  assert.throws(() => v.settingsPatch([1]), /object/);
});

test('settings read from disk are repaired, never thrown', () => {
  const s = v.cleanStoredSettings({ pomoWork: '', dailyGoalXp: 90, model: 42, junk: true });
  assert.equal(s.pomoWork, 25);
  assert.equal(s.dailyGoalXp, 90);
  assert.equal(s.model, 'sonnet');
  assert.ok(!('junk' in s));
  assert.deepEqual(v.cleanStoredSettings(null), v.defaultSettings());
});

test('slugs block path traversal', () => {
  assert.equal(v.slug('learn-rust_2'), 'learn-rust_2');
  for (const bad of ['../progress', 'a/b', '', 'x'.repeat(81), null, 3]) assert.throws(() => v.slug(bad));
});

test('pomodoro minutes must be sane', () => {
  assert.equal(v.pomodoro({}).minutes, 25);
  assert.equal(v.pomodoro({ minutes: 50 }).minutes, 50);
  for (const m of ['abc', 0, -1, 999, 1.5]) assert.throws(() => v.pomodoro({ minutes: m }));
});

test('task actions validate status and text', () => {
  assert.equal(v.taskAction({ slug: 'a', id: 't1', action: 'status', value: 'done' }), 'done');
  assert.throws(() => v.taskAction({ slug: 'a', id: 't1', action: 'status', value: 'finished' }), /Status/);
  assert.throws(() => v.taskAction({ slug: 'a', id: 't1', action: 'note', value: '   ' }), /empty/);
  assert.throws(() => v.taskAction({ slug: 'a', id: 't1', action: 'subtask', value: 'two\nlines' }), /single line/);
  assert.throws(() => v.taskAction({ slug: 'a', id: 't1', action: 'explode' }), /Unknown/);
});

test('learnings and new paths require text', () => {
  assert.throws(() => v.learning({ text: '' }), /empty/);
  assert.deepEqual(v.learning({ text: ' hi ', path: 'p' }), { text: 'hi', path: 'p' });
  assert.throws(() => v.newPath({ title: '' }), /Title/);
  assert.equal(v.newPath({ title: 'Rust' }).goal, '');
});
