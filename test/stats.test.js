import { test } from 'node:test';
import assert from 'node:assert/strict';
import { computeStats, levelInfo, taskXp } from '../lib/stats.js';
import { today } from '../lib/md.js';

const day = (n) => {
  const d = new Date();
  d.setDate(d.getDate() - n);
  return d.toLocaleDateString('en-CA');
};
const t = (over) => ({ id: Math.random().toString(36), status: 'todo', tags: [], est: null, doneDate: null, parent: null, ...over });
const path = (slug, tasks) => {
  const done = tasks.filter((x) => x.status === 'done').length;
  return { slug, title: slug, meta: {}, modules: [{ id: 'm', title: 'M', tasks }], total: tasks.length, done, progress: done / tasks.length };
};

test('task XP by size tag', () => {
  assert.equal(taskXp(t({ tags: ['easy'] })), 10);
  assert.equal(taskXp(t({ tags: ['short'] })), 15);
  assert.equal(taskXp(t({ tags: ['deep'] })), 40);
  assert.equal(taskXp(t({})), 20);
});

test('level thresholds: 0, 100, 300, 600', () => {
  assert.equal(levelInfo(0).level, 1);
  assert.equal(levelInfo(99).level, 1);
  assert.equal(levelInfo(100).level, 2);
  assert.equal(levelInfo(299).level, 2);
  assert.equal(levelInfo(300).level, 3);
  assert.deepEqual([levelInfo(150).into, levelInfo(150).span], [50, 200]);
});

test('streak counts back from today, or from yesterday if today is empty', () => {
  const p = [path('a', [t({ status: 'done', doneDate: day(1) }), t({ status: 'done', doneDate: day(2) }), t({ status: 'done', doneDate: day(4) })])];
  const s = computeStats(p, { sessions: [] }, []);
  assert.equal(s.streak, 2, 'yesterday + day before; the gap breaks it');
  assert.equal(s.bestStreak, 2);
  const s2 = computeStats(p, { sessions: [{ date: today(), minutes: 25 }] }, []);
  assert.equal(s2.streak, 3);
});

test('XP totals include tasks, pomodoros, learnings and a path-complete bonus', () => {
  const p = [path('a', [t({ status: 'done', doneDate: today(), tags: ['easy'] })])];
  const s = computeStats(p, { sessions: [{ date: today(), minutes: 25 }] }, [{ date: today(), text: 'x' }]);
  assert.equal(s.totalXp, 10 + 25 + 5 + 150);
  assert.equal(s.todayXp, s.totalXp);
  assert.equal(s.pathsDone, 1);
});

test('a short test pomodoro still earns at least 5 XP', () => {
  const s = computeStats([], { sessions: [{ date: today(), minutes: 1 }] }, []);
  assert.equal(s.totalXp, 5);
});

test('done tasks without a date count for XP but not for streaks', () => {
  const s = computeStats([path('a', [t({ status: 'done', tags: ['easy'] }), t({})])], { sessions: [] }, []);
  assert.equal(s.totalXp, 10);
  assert.equal(s.streak, 0);
});
