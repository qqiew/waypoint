// Waypoint — local study app. Zero dependencies: `node server.js`.
import http from 'node:http';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { execFile } from 'node:child_process';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import * as md from './lib/md.js';
import { computeStats } from './lib/stats.js';
import * as claude from './lib/claude.js';
import * as v from './lib/validate.js';
import { store as chatStore } from './lib/chats.js';
import { refusal } from './lib/guard.js';

const ROOT = path.dirname(fileURLToPath(import.meta.url));
const DATA = path.resolve(process.env.WAYPOINT_DATA || path.join(ROOT, 'data'));
const PATHS = path.join(DATA, 'paths');
const PORT = Number(process.env.PORT || 4321);
const PROGRESS = path.join(DATA, 'progress.json');
const LEARNINGS = path.join(DATA, 'learnings.md');
const chats = chatStore(DATA);


// ---------- bootstrap data folder ----------
// sha256 of earlier seed/CLAUDE.md versions that are safe to replace when unedited.
const OLD_GUIDES = new Set(['59f37dcb14aee8e08385e91d8f2b7ee6d4647c1810e0b96b2c57b85286e33482']);

async function bootstrap() {
  // Fill in whatever is missing from seed/ without ever overwriting the user's files.
  // (The folder may already exist but be empty, e.g. one just picked in the Mac app.)
  const SEED = path.join(ROOT, 'seed');
  await fsp.mkdir(DATA, { recursive: true });
  for (const f of ['CLAUDE.md', 'learnings.md']) {
    if (!fs.existsSync(path.join(DATA, f))) await fsp.copyFile(path.join(SEED, f), path.join(DATA, f));
  }
  // Upgrade the format guide, but only if it is an unedited copy of an older version.
  const guide = path.join(DATA, 'CLAUDE.md');
  const sha = (t) => crypto.createHash('sha256').update(t).digest('hex');
  if (OLD_GUIDES.has(sha(await readText(guide)))) {
    await fsp.copyFile(path.join(SEED, 'CLAUDE.md'), guide);
    console.log('Updated CLAUDE.md to the latest format guide');
  }
  await fsp.mkdir(PATHS, { recursive: true });
  if (!(await fsp.readdir(PATHS)).some((f) => f.endsWith('.md'))) {
    await fsp.cp(path.join(SEED, 'paths'), PATHS, { recursive: true });
    console.log('Added the starter path to', DATA);
  }
  if (!fs.existsSync(PROGRESS)) await writeJson(PROGRESS, { settings: v.defaultSettings(), sessions: [] });
  if (!fs.existsSync(path.join(DATA, '.git'))) {
    await git(['init', '-q']).catch(() => {});
    await commit('waypoint: initial data');
  }
  // Waypoint's own chat history stays out of the data folder's git history, so deleting a chat really deletes it.
  const ex = path.join(DATA, '.git', 'info', 'exclude');
  if (fs.existsSync(path.join(DATA, '.git')) && !(await readText(ex)).includes('.waypoint/')) {
    await fsp.mkdir(path.dirname(ex), { recursive: true });
    await fsp.appendFile(ex, '\n.waypoint/\n');
  }
}

// ---------- helpers ----------
const readText = (f) => fsp.readFile(f, 'utf8').catch(() => '');
const writeJson = (f, o) => fsp.writeFile(f, JSON.stringify(o, null, 2) + '\n');
async function readProgress() {
  try {
    const p = JSON.parse(await fsp.readFile(PROGRESS, 'utf8'));
    p.settings = v.cleanStoredSettings(p.settings);
    p.sessions = Array.isArray(p.sessions) ? p.sessions : [];
    return p;
  } catch {
    return { settings: v.defaultSettings(), sessions: [] };
  }
}
const pathFile = (slug) => path.join(PATHS, v.slug(slug) + '.md');
const slugify = (s) =>
  s.toLowerCase().normalize('NFKD').replace(/[^\w\s-]/g, '').trim().replace(/[\s_]+/g, '-').slice(0, 48) || 'path';

function git(args) {
  return new Promise((res, rej) => execFile('git', args, { cwd: DATA }, (e, out) => (e ? rej(e) : res(out))));
}
let commitTimer = null;
async function commit(msg) {
  const p = await readProgress();
  if (!p.settings.autoCommit) return;
  try {
    await git(['add', '-A']);
    await git(['-c', 'user.name=Waypoint', '-c', 'user.email=waypoint@localhost', 'commit', '-q', '-m', msg]);
  } catch {
    /* nothing to commit or git missing */
  }
}
const commitSoon = (msg) => {
  clearTimeout(commitTimer);
  commitTimer = setTimeout(() => commit(msg), 30_000);
};

async function loadPaths() {
  const files = (await fsp.readdir(PATHS).catch(() => [])).filter((f) => f.endsWith('.md'));
  const out = [];
  for (const f of files) {
    const slug = f.slice(0, -3);
    try {
      out.push(md.parsePath(await readText(path.join(PATHS, f)), slug));
    } catch (e) {
      out.push({ slug, title: slug, error: String(e), modules: [], total: 0, done: 0, progress: 0, meta: {} });
    }
  }
  return out.sort((a, b) => (a.meta.order ?? 99) - (b.meta.order ?? 99) || a.title.localeCompare(b.title));
}

async function state() {
  const [paths, progress, ltext] = await Promise.all([loadPaths(), readProgress(), readText(LEARNINGS)]);
  const learnings = md.parseLearnings(ltext);
  return {
    dataDir: DATA,
    paths,
    learnings,
    settings: progress.settings,
    sessions: progress.sessions.slice(-200),
    chatId: (await chats.list()).current,
    claudeBusy: claude.isBusy(),
    stats: computeStats(paths, progress, learnings),
  };
}

async function editPath(slug, fn) {
  const f = pathFile(slug);
  const text = await readText(f);
  if (!text) throw new Error('Path not found: ' + slug);
  await fsp.writeFile(f, fn(text));
  commitSoon('waypoint: update ' + slug);
  return text; // the previous content, for undo
}

// ---------- undo (in memory, last 30 destructive edits) ----------
const undos = new Map(); // id -> { slug, file, text }
function remember(slug, text, file = pathFile(slug)) {
  const id = crypto.randomUUID().slice(0, 12);
  undos.set(id, { slug, file, text });
  while (undos.size > 30) undos.delete(undos.keys().next().value);
  return id;
}

// ---------- live updates (SSE) ----------
const clients = new Set();
function broadcast(ev, data = {}) {
  const msg = `event: ${ev}\ndata: ${JSON.stringify(data)}\n\n`;
  for (const res of clients) res.write(msg);
}
let changeTimer = null;
function watchData() {
  try {
    fs.watch(DATA, { recursive: true }, (_e, file) => {
      if (!file || file.startsWith('.git') || file.startsWith('.waypoint')) return;
      clearTimeout(changeTimer);
      changeTimer = setTimeout(async () => {
        // stamp dates on boxes ticked outside the app (by Claude or an editor)
        for (const f of (await fsp.readdir(PATHS).catch(() => [])).filter((x) => x.endsWith('.md'))) {
          const fp = path.join(PATHS, f);
          const fixed = md.stampUndatedDone(await readText(fp));
          if (fixed) await fsp.writeFile(fp, fixed);
        }
        broadcast('change', { file });
      }, 150);
    });
  } catch (e) {
    console.warn('File watching unavailable:', e.message);
  }
}

// ---------- HTTP ----------
const MIME = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.png': 'image/png', '.ico': 'image/x-icon', '.json': 'application/json' };

async function body(req) {
  let s = '';
  for await (const c of req) {
    s += c;
    if (s.length > 2_000_000) throw new v.ValidationError('Request is too large.');
  }
  if (!s) return {};
  try {
    const parsed = JSON.parse(s);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw new Error();
    return parsed;
  } catch {
    throw new v.ValidationError('Request body must be a JSON object.');
  }
}
function json(res, code, obj) {
  res.writeHead(code, { 'content-type': 'application/json' });
  res.end(JSON.stringify(obj));
}

const routes = {
  'GET /api/state': async () => state(),

  'POST /api/task': async (b) => {
    // {slug, id, action: status|pomo|note|delete|subtask, value}
    const val = v.taskAction(b);
    const before = await editPath(b.slug, (t) => {
      switch (b.action) {
        case 'status': return md.setStatus(t, b.slug, b.id, val);
        case 'pomo': return md.addPomo(t, b.slug, b.id);
        case 'note': return md.addTaskNote(t, b.slug, b.id, val);
        case 'delete': return md.deleteTask(t, b.slug, b.id);
        case 'subtask': return md.addTask(t, b.slug, null, val, b.id);
      }
    });
    return b.action === 'delete' ? { ok: true, undo: remember(b.slug, before) } : { ok: true };
  },
  'POST /api/note/delete': async (b) => {
    const line = Number(b.line);
    if (!Number.isInteger(line) || line < 0) throw new v.ValidationError('Note line is invalid.');
    const before = await editPath(b.slug, (t) => md.deleteNote(t, line));
    return { ok: true, undo: remember(b.slug, before) };
  },
  'POST /api/module': async (b) => {
    // {slug, moduleId?, action: note|task|add, value}
    const val = v.moduleAction(b);
    await editPath(b.slug, (t) => {
      if (b.action === 'note') return md.addModuleNote(t, b.slug, b.moduleId, val);
      if (b.action === 'task') return md.addTask(t, b.slug, b.moduleId, val);
      return md.addModule(t, val);
    });
    return { ok: true };
  },
  'POST /api/path': async (b) => {
    const np = v.newPath(b);
    let slug = slugify(np.title);
    let i = 2;
    while (fs.existsSync(path.join(PATHS, slug + '.md'))) slug = slugify(np.title) + '-' + i++;
    await fsp.writeFile(path.join(PATHS, slug + '.md'), md.newPathTemplate(np));
    commitSoon('waypoint: new path ' + slug);
    return { slug };
  },
  'GET /api/raw': async (_b, url) => ({ text: await readText(pathFile(url.searchParams.get('slug'))) }),
  'PUT /api/raw': async (b) => {
    await fsp.writeFile(pathFile(b.slug), v.rawText(b));
    commitSoon('waypoint: edit ' + b.slug);
    return { ok: true };
  },
  'POST /api/path/delete': async (b) => {
    const f = pathFile(b.slug);
    const before = await readText(f);
    if (!before) throw new Error('Path not found: ' + b.slug);
    await fsp.unlink(f); // also recoverable from the data folder's git history
    await commit('waypoint: delete path ' + b.slug);
    return { ok: true, undo: remember(b.slug, before) };
  },
  'POST /api/undo': async (b) => {
    const u = typeof b.id === 'string' && undos.get(b.id);
    if (!u) throw new v.ValidationError("That can't be undone any more.");
    await fsp.writeFile(u.file, u.text);
    undos.delete(b.id);
    commitSoon('waypoint: undo in ' + (u.slug || 'learnings'));
    return { ok: true, slug: u.slug };
  },
  'POST /api/pomodoro': async (b) => {
    const s = v.pomodoro(b);
    const p = await readProgress();
    p.sessions.push({ at: new Date().toISOString(), date: md.today(), ...s });
    await writeJson(PROGRESS, p);
    if (s.slug && s.taskId) await editPath(s.slug, (t) => md.addPomo(t, s.slug, s.taskId)).catch(() => {});
    commitSoon('waypoint: pomodoro');
    return { ok: true };
  },
  'POST /api/learning': async (b) => {
    const l = v.learning(b);
    await fsp.writeFile(LEARNINGS, md.appendLearning(await readText(LEARNINGS), l));
    commitSoon('waypoint: learning');
    return { ok: true };
  },
  'POST /api/learning/edit': async (b) => {
    const l = v.learning(b);
    const before = await readText(LEARNINGS);
    await fsp.writeFile(LEARNINGS, md.editLearning(before, Number(b.line), l));
    commitSoon('waypoint: edit learning');
    return { ok: true };
  },
  'POST /api/learning/delete': async (b) => {
    const before = await readText(LEARNINGS);
    await fsp.writeFile(LEARNINGS, md.deleteLearning(before, Number(b.line)));
    commitSoon('waypoint: delete learning');
    return { ok: true, undo: remember(null, before, LEARNINGS) };
  },
  'POST /api/settings': async (b) => {
    const patch = v.settingsPatch(b);
    const p = await readProgress();
    p.settings = { ...p.settings, ...patch };
    await writeJson(PROGRESS, p);
    return { ok: true };
  },
  'POST /api/chat/reset': async () => {
    await chats.setCurrent(null);
    return { ok: true };
  },
  'GET /api/chats': async () => chats.list(),
  'GET /api/chats/one': async (_b, url) => {
    const c = await chats.get(url.searchParams.get('id'));
    if (!c) throw new v.ValidationError('Chat not found.');
    return { id: c.id, title: c.title, created: c.created, updated: c.updated, usage: c.usage, messages: c.messages };
  },
  'POST /api/chats/open': async (b) => {
    if (claude.isBusy()) throw new v.ValidationError('Wait for Claude to finish first.');
    await chats.setCurrent(typeof b.id === 'string' ? b.id : null);
    return { ok: true };
  },
  'POST /api/chats/delete': async (b) => {
    const ids = Array.isArray(b.ids) ? b.ids.filter((x) => typeof x === 'string') : [];
    if (!ids.length) throw new v.ValidationError('No chats to delete.');
    const cur = (await chats.list()).current;
    if (claude.isBusy() && ids.includes(cur)) throw new v.ValidationError('Wait for Claude to finish first.');
    return chats.remove(ids, DATA);
  },
  // One-time move of the chat that lived only in the browser before chats were stored here.
  'POST /api/chats/adopt': async (b) => {
    const p = await readProgress();
    const id = await chats.adopt({ sessionId: p.chatSessionId, messages: Array.isArray(b.messages) ? b.messages : [] });
    if (id) { delete p.chatSessionId; await writeJson(PROGRESS, p); }
    return { id };
  },
  'POST /api/chat/stop': async () => {
    claude.stop();
    return { ok: true };
  },
};

async function handleChat(req, res) {
  const b = await body(req);
  res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-cache', connection: 'keep-alive' });
  const out = (ev) => res.write(`data: ${JSON.stringify(ev)}\n\n`);
  const p = await readProgress();
  if (claude.isBusy()) { out({ t: 'error', v: 'Claude is still working on the previous message.' }); out({ t: 'done' }); return res.end(); }
  const reply = { text: '', tools: [], usage: null, error: null };
  const send = (ev) => {
    if (ev.t === 'text') reply.text += ev.v;
    else if (ev.t === 'tool') reply.tools.push({ name: ev.name, detail: ev.detail });
    else if (ev.t === 'usage') reply.usage = ev;
    else if (ev.t === 'error') reply.error = ev.v;
    out(ev);
  };
  broadcast('claude', { busy: true });
  try {
    if (typeof b.message !== 'string' || !b.message.trim()) throw new Error('Message is empty.');
    const c = await chats.begin(b.message, typeof b.display === 'string' ? b.display : undefined);
    out({ t: 'chat', id: c.id, title: c.title });
    const sid = await claude.chat(
      { message: b.message, sessionId: c.sessionId, cwd: DATA, ctx: b.context, model: p.settings.model || undefined },
      send,
    );
    await chats.finish(c.id, { sessionId: sid, ...reply });
    await commit('claude: ' + String(b.message).replace(/\s+/g, ' ').slice(0, 72));
  } catch (e) {
    send({ t: 'error', v: e.message });
    send({ t: 'done' });
  }
  broadcast('claude', { busy: false });
  broadcast('change', {});
  res.end();
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://localhost');
  try {
    const refused = refusal(req, PORT);
    if (refused) return json(res, 403, { error: refused });
    if (url.pathname === '/api/events') {
      res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-cache', connection: 'keep-alive' });
      res.write('event: hello\ndata: {}\n\n');
      clients.add(res);
      req.on('close', () => clients.delete(res));
      return;
    }
    if (req.method === 'POST' && url.pathname === '/api/chat') return await handleChat(req, res);
    const route = routes[`${req.method} ${url.pathname}`];
    if (route) return json(res, 200, await route(req.method === 'GET' ? {} : await body(req), url));
    if (url.pathname.startsWith('/api/')) return json(res, 404, { error: 'Not found' });

    // static
    const rel = url.pathname === '/' ? 'index.html' : decodeURIComponent(url.pathname).replace(/^\/+/, '');
    const file = path.join(ROOT, 'public', rel);
    if (!file.startsWith(path.join(ROOT, 'public'))) return json(res, 403, { error: 'Forbidden' });
    const data = await fsp.readFile(file).catch(() => fsp.readFile(path.join(ROOT, 'public', 'index.html')));
    res.writeHead(200, { 'content-type': MIME[path.extname(file)] || 'text/html', 'cache-control': 'no-cache' });
    res.end(data);
  } catch (e) {
    if (!(e instanceof v.ValidationError) && !/not found/i.test(e.message)) console.error(e);
    if (!res.headersSent) json(res, 400, { error: e.message });
  }
});

// When launched by the Mac app, exit if the app goes away (even on a crash).
const PARENT = Number(process.env.WAYPOINT_PARENT_PID || 0);
if (PARENT) {
  setInterval(() => {
    try {
      process.kill(PARENT, 0);
    } catch {
      claude.stop();
      process.exit(0);
    }
  }, 2000).unref();
}

await bootstrap();
watchData();
server.listen(PORT, '127.0.0.1', () => {
  console.log(`\n  Waypoint running → http://localhost:${PORT}\n  Data folder      → ${DATA}\n`);
});
