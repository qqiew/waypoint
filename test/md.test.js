import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as md from '../lib/md.js';

const SAMPLE = `---
title: Learn Rust
goal: Build a CLI
---

# Learn Rust

Intro line.

## 1. Setup
> Module note.

- [ ] Install rustup ~10m #easy
- [/] Read chapter 1 ~25m #short [book](https://doc.rust-lang.org/book/#intro)
  > Task note.
  - [ ] Subtask ~5m #easy
- [x] Watch talk ~20m #deep ✓2026-12-20 🍅2

## 2. Ownership
- [ ] Run \`cargo check\` on the project ~15m #short
`;

const parse = (t = SAMPLE) => md.parsePath(t, 'learn-rust');
const task = (p, title) => p.modules.flatMap((m) => m.tasks).find((t) => t.title === title);

test('parses frontmatter, modules and counts', () => {
  const p = parse();
  assert.equal(p.title, 'Learn Rust');
  assert.equal(p.meta.goal, 'Build a CLI');
  assert.deepEqual(p.modules.map((m) => m.title), ['1. Setup', '2. Ownership']);
  assert.equal(p.total, 5);
  assert.equal(p.done, 1);
  assert.deepEqual(p.modules[0].notes.map((n) => n.text), ['Module note.']);
});

test('parses task tokens and strips them from the title', () => {
  const p = parse();
  const t = task(p, 'Read chapter 1');
  assert.ok(t, 'link must not stay in the title');
  assert.equal(t.status, 'doing');
  assert.equal(t.est, 25);
  assert.deepEqual(t.tags, ['short'], 'a URL #fragment is not a tag');
  assert.deepEqual(t.links, [{ label: 'book', url: 'https://doc.rust-lang.org/book/#intro' }]);
  assert.deepEqual(t.notes.map((n) => n.text), ['Task note.']);
  const done = task(p, 'Watch talk');
  assert.equal(done.doneDate, '2026-12-20');
  assert.equal(done.pomos, 2);
  assert.deepEqual(done.tags, ['deep']);
});

test('keeps inline code in titles', () => {
  assert.ok(task(parse(), 'Run `cargo check` on the project'));
});

test('subtasks point at their parent', () => {
  const p = parse();
  assert.equal(task(p, 'Subtask').parent, task(p, 'Read chapter 1').id);
});

test('task ids are stable across unrelated edits', () => {
  const before = task(parse(), 'Install rustup').id;
  const edited = SAMPLE.replace('Intro line.', 'Intro line, edited.\n\nMore text.');
  assert.equal(task(parse(edited), 'Install rustup').id, before);
});

test('setStatus done stamps today, todo removes the stamp', () => {
  const id = task(parse(), 'Install rustup').id;
  const done = md.setStatus(SAMPLE, 'learn-rust', id, 'done');
  assert.match(done, new RegExp(`- \\[x\\] Install rustup ~10m #easy ✓${md.today()}`));
  const back = md.setStatus(done, 'learn-rust', id, 'todo');
  assert.match(back, /- \[ \] Install rustup ~10m #easy\n/);
});

test('setStatus keeps an existing completion date', () => {
  const id = task(parse(), 'Watch talk').id;
  const again = md.setStatus(SAMPLE, 'learn-rust', id, 'done');
  assert.match(again, /✓2026-12-20/);
  assert.equal((again.match(/✓/g) || []).length, 1);
});

test('addPomo increments the counter', () => {
  const id = task(parse(), 'Watch talk').id;
  assert.match(md.addPomo(SAMPLE, 'learn-rust', id), /🍅3/);
  const id2 = task(parse(), 'Install rustup').id;
  assert.match(md.addPomo(SAMPLE, 'learn-rust', id2), /Install rustup ~10m #easy 🍅1/);
});

test('notes, subtasks and module notes land in the right place and re-parse', () => {
  let t = SAMPLE;
  const p = parse(t);
  t = md.addTaskNote(t, 'learn-rust', task(p, 'Install rustup').id, 'Remember the PATH.');
  t = md.addTask(t, 'learn-rust', null, 'New subtask', task(parse(t), 'Read chapter 1').id);
  t = md.addModuleNote(t, 'learn-rust', parse(t).modules[1].id, 'Second module note.');
  t = md.addTask(t, 'learn-rust', parse(t).modules[1].id, 'Appended task ~5m #easy');
  const q = parse(t);
  assert.deepEqual(task(q, 'Install rustup').notes.map((n) => n.text), ['Remember the PATH.']);
  assert.equal(task(q, 'New subtask').parent, task(q, 'Read chapter 1').id);
  assert.deepEqual(q.modules[1].notes.map((n) => n.text), ['Second module note.']);
  assert.deepEqual(q.modules[1].tasks.map((x) => x.title), ['Run `cargo check` on the project', 'Appended task']);
  assert.equal(q.total, 7);
});

test('deleteTask removes the task with its notes and subtasks', () => {
  const t = md.deleteTask(SAMPLE, 'learn-rust', task(parse(), 'Read chapter 1').id);
  assert.doesNotMatch(t, /Read chapter 1|Task note|Subtask/);
  assert.equal(parse(t).total, 3);
});

test('deleteNote only deletes note lines', () => {
  const p = parse();
  const line = p.modules[0].notes[0].line;
  assert.doesNotMatch(md.deleteNote(SAMPLE, line), /Module note/);
  assert.throws(() => md.deleteNote(SAMPLE, task(p, 'Install rustup').line));
});

test('stale task ids fail clearly instead of editing the wrong line', () => {
  assert.throws(() => md.setStatus(SAMPLE, 'learn-rust', 'tdoesnotexist', 'done'), /Task not found/);
});

test('stampUndatedDone dates boxes ticked outside the app, and is idempotent', () => {
  const t = SAMPLE.replace('- [ ] Install rustup', '- [x] Install rustup');
  const fixed = md.stampUndatedDone(t);
  assert.match(fixed, new RegExp(`Install rustup ~10m #easy ✓${md.today()}`));
  assert.equal(md.stampUndatedDone(fixed), null);
});

test('a file with no headings still yields tasks', () => {
  const p = md.parsePath('- [ ] Lonely task\n', 'x');
  assert.equal(p.total, 1);
  assert.equal(p.modules[0].title, 'Tasks');
});

test('new path template parses', () => {
  const p = md.parsePath(md.newPathTemplate({ title: 'Spanish', goal: 'Chat for 5 min' }), 'spanish');
  assert.equal(p.title, 'Spanish');
  assert.equal(p.meta.goal, 'Chat for 5 min');
  assert.ok(p.total > 0);
});

test('learnings round-trip, newest first', () => {
  let t = md.appendLearning('', { path: 'learn-rust', text: 'First' });
  t = md.appendLearning(t, { path: null, text: 'Second\nline' });
  const l = md.parseLearnings(t);
  assert.deepEqual(l.map((x) => [x.text, x.path]), [['Second line', null], ['First', 'learn-rust']]);
});

test('learnings can be edited and deleted by line, keeping their date', () => {
  const t = '# Learnings\n- 2026-01-02 · [a] One\n- 2026-01-03 · Two\n';
  const e = md.editLearning(t, 1, { path: null, text: 'Uno' });
  assert.equal(e, '# Learnings\n- 2026-01-02 · Uno\n- 2026-01-03 · Two\n');
  assert.equal(md.deleteLearning(t, 2), '# Learnings\n- 2026-01-02 · [a] One\n');
  assert.throws(() => md.deleteLearning(t, 0), /not found/);
  assert.throws(() => md.editLearning(t, 9, { text: 'x' }), /not found/);
});
