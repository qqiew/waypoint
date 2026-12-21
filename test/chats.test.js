import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { store, projectDirs } from '../lib/chats.js';

test('chats: record turns, total usage, and delete only Waypoint sessions', async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'wp-chats-'));
  const data = path.join(tmp, 'data'), cfg = path.join(tmp, 'claude');
  process.env.CLAUDE_CONFIG_DIR = cfg;
  try {
    fs.mkdirSync(data);
    const s = store(data);
    const c = await s.begin('Plan my day', 'Plan my session today');
    await s.finish(c.id, { sessionId: 'aaaaaaaa-1111', text: 'Sure', tools: [], usage: { input: 100, output: 20, cost: 0.01, turns: 1 } });
    await s.begin('And tomorrow?');
    await s.finish(c.id, { sessionId: 'aaaaaaaa-2222', text: 'Ok', usage: { input: 50, output: 10, cost: 0.005, turns: 1 } });
    const l = await s.list();
    assert.equal(l.current, c.id);
    assert.equal(l.chats[0].title, 'Plan my session today');
    assert.equal(l.chats[0].count, 4);
    assert.equal(l.usage.total.input, 150);
    assert.equal(l.usage.today.messages, 2);

    // Transcripts: two from this chat, one from someone else's session in the same folder.
    const [dir] = projectDirs(data);
    fs.mkdirSync(dir, { recursive: true });
    for (const f of ['aaaaaaaa-1111', 'aaaaaaaa-2222', 'bbbbbbbb-9999']) fs.writeFileSync(path.join(dir, f + '.jsonl'), '{}');
    const r = await s.remove([c.id], data);
    assert.deepEqual(r, { removed: 1, files: 2 });
    assert.deepEqual(fs.readdirSync(dir), ['bbbbbbbb-9999.jsonl']);
    assert.equal((await s.list()).current, null);
    assert.equal((await s.list()).usage.total.input, 150); // usage outlives deleted chats
    assert.equal((await store(data).list()).chats.length, 0); // persisted
  } finally {
    delete process.env.CLAUDE_CONFIG_DIR;
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});
