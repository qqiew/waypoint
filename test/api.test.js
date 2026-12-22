// Starts the real server on a throwaway data folder and exercises the API.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const DATA = fs.mkdtempSync(path.join(os.tmpdir(), 'waypoint-test-'));
const PORT = 4500 + Math.floor(Math.random() * 400);
const base = `http://127.0.0.1:${PORT}`;
let server;

const call = async (method, url, body) => {
  const r = await fetch(base + url, { method, headers: { 'content-type': 'application/json' }, body: body === undefined ? undefined : typeof body === 'string' ? body : JSON.stringify(body) });
  return { status: r.status, json: await r.json() };
};
const post = (url, body) => call('POST', url, body);
const state = async () => (await call('GET', '/api/state')).json;

before(async () => {
  // An unedited copy of the old format guide must be upgraded on start.
  fs.copyFileSync(path.join(ROOT, 'test/fixtures/CLAUDE.v1.md'), path.join(DATA, 'CLAUDE.md'));
  server = spawn(process.execPath, ['server.js'], { cwd: ROOT, env: { ...process.env, PORT: String(PORT), WAYPOINT_DATA: DATA }, stdio: 'ignore' });
  for (let i = 0; i < 100; i++) {
    try {
      if ((await fetch(base + '/api/state')).ok) return;
    } catch {}
    await new Promise((r) => setTimeout(r, 100));
  }
  throw new Error('server did not start');
});
after(() => {
  server?.kill();
  fs.rmSync(DATA, { recursive: true, force: true });
});

test('first run seeds the data folder', async () => {
  const s = await state();
  assert.equal(s.dataDir, DATA);
  assert.ok(s.paths.some((p) => p.slug === 'how-to-use-waypoint'));
  assert.ok(fs.existsSync(path.join(DATA, 'CLAUDE.md')));
  assert.equal(s.settings.model, 'sonnet');
});

test('create a path, add and complete a task, earn XP', async () => {
  const { json } = await post('/api/path', { title: 'Test Path', goal: 'Pass tests' });
  const slug = json.slug;
  let p = (await state()).paths.find((x) => x.slug === slug);
  const mod = p.modules[0];
  assert.equal((await post('/api/module', { slug, moduleId: mod.id, action: 'task', value: 'Write a test ~10m #easy' })).status, 200);
  p = (await state()).paths.find((x) => x.slug === slug);
  const t = p.modules[0].tasks.find((x) => x.title === 'Write a test');
  const xp0 = (await state()).stats.totalXp;
  assert.equal((await post('/api/task', { slug, id: t.id, action: 'status', value: 'done' })).status, 200);
  assert.equal((await state()).stats.totalXp, xp0 + 10);
});

test('invalid input is rejected with 400 and a readable message', async () => {
  const cases = [
    ['/api/settings', { pomoWork: '' }, /Focus length/],
    ['/api/settings', { dailyGoalXp: -5 }, /Daily XP goal/],
    ['/api/settings', { evil: 'x' }, /Unknown setting/],
    ['/api/settings', { model: '; rm -rf ~' }, /Claude model/],
    ['/api/pomodoro', { minutes: 'abc' }, /Minutes/],
    ['/api/learning', { text: '   ' }, /empty/],
    ['/api/path', { title: '' }, /Title/],
    ['/api/task', { slug: 'how-to-use-waypoint', id: 'nope', action: 'status', value: 'done' }, /Task not found/],
    ['/api/task', { slug: 'how-to-use-waypoint', id: 'x', action: 'status', value: 'finished' }, /Status/],
    ['/api/learning', '{bad json', /JSON object/],
  ];
  for (const [url, body, re] of cases) {
    const r = await post(url, body);
    assert.equal(r.status, 400, `${url} ${JSON.stringify(body)}`);
    assert.match(r.json.error, re);
  }
  const s = await state();
  assert.equal(s.settings.pomoWork, 25, 'rejected settings were not saved');
  assert.ok(!('evil' in s.settings));
});

test('path traversal through slugs is blocked', async () => {
  const r = await call('GET', '/api/raw?slug=../progress');
  assert.equal(r.status, 400);
});

test('valid settings and pomodoros are saved', async () => {
  assert.equal((await post('/api/settings', { pomoWork: 30, longEvery: 3 })).status, 200);
  const s = await state();
  assert.equal(s.settings.pomoWork, 30);
  assert.equal(s.settings.longEvery, 3);
  assert.equal((await post('/api/pomodoro', { minutes: 25 })).status, 200);
  assert.equal((await state()).stats.pomoCount, 1);
});

test('a corrupted settings file is repaired on read', async () => {
  const f = path.join(DATA, 'progress.json');
  const j = JSON.parse(fs.readFileSync(f, 'utf8'));
  j.settings.pomoWork = '';
  j.settings.junk = 1;
  fs.writeFileSync(f, JSON.stringify(j));
  const s = await state();
  assert.equal(s.settings.pomoWork, 25);
  assert.ok(!('junk' in s.settings));
});

test('an unedited old CLAUDE.md is upgraded to the current guide', async () => {
  assert.equal(fs.readFileSync(path.join(DATA, 'CLAUDE.md'), 'utf8'), fs.readFileSync(path.join(ROOT, 'seed/CLAUDE.md'), 'utf8'));
});

test('deletes can be undone exactly', async () => {
  const slug = 'how-to-use-waypoint';
  const file = path.join(DATA, 'paths', slug + '.md');
  const original = fs.readFileSync(file, 'utf8');
  const p = (await state()).paths.find((x) => x.slug === slug);

  const del = await post('/api/task', { slug, id: p.modules[0].tasks[0].id, action: 'delete' });
  assert.equal(del.status, 200);
  assert.ok(del.json.undo);
  assert.notEqual(fs.readFileSync(file, 'utf8'), original);
  assert.equal((await post('/api/undo', { id: del.json.undo })).status, 200);
  assert.equal(fs.readFileSync(file, 'utf8'), original);

  const note = p.modules[0].notes[0];
  const dn = await post('/api/note/delete', { slug, line: note.line });
  assert.ok(dn.json.undo);
  await post('/api/undo', { id: dn.json.undo });
  assert.equal(fs.readFileSync(file, 'utf8'), original);

  const dp = await post('/api/path/delete', { slug });
  assert.ok(!fs.existsSync(file));
  const r = await post('/api/undo', { id: dp.json.undo });
  assert.equal(r.json.slug, slug);
  assert.equal(fs.readFileSync(file, 'utf8'), original);

  const again = await post('/api/undo', { id: dp.json.undo });
  assert.equal(again.status, 400, 'a token works once');
  assert.match(again.json.error, /can't be undone/);
  assert.equal((await post('/api/undo', { id: 'bogus' })).status, 400);
});

test('edit, delete and undo a learning', async () => {
  assert.equal((await post('/api/learning', { text: 'Edit me', path: 'how-to-use-waypoint' })).status, 200);
  let l = (await state()).learnings.find((x) => x.text === 'Edit me');
  assert.equal((await post('/api/learning/edit', { line: l.line, text: 'Edited', path: null })).status, 200);
  l = (await state()).learnings.find((x) => x.text === 'Edited');
  assert.equal(l.path, null);
  const { json } = await post('/api/learning/delete', { line: l.line });
  assert.ok(!(await state()).learnings.some((x) => x.text === 'Edited'));
  assert.equal((await post('/api/undo', { id: json.undo })).status, 200);
  assert.ok((await state()).learnings.some((x) => x.text === 'Edited'));
  assert.equal((await post('/api/learning/delete', { line: 0 })).status, 400);
});
