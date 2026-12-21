// Waypoint — local study app. Zero dependencies: `node server.js`.
import http from 'node:http';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import * as md from './lib/md.js';
import { computeStats } from './lib/stats.js';
import * as claude from './lib/claude.js';

const ROOT = path.dirname(fileURLToPath(import.meta.url));
const DATA = path.resolve(process.env.WAYPOINT_DATA || path.join(ROOT, 'data'));
const PATHS = path.join(DATA, 'paths');
const PORT = Number(process.env.PORT || 4321);
const PROGRESS = path.join(DATA, 'progress.json');
const LEARNINGS = path.join(DATA, 'learnings.md');

const DEFAULT_SETTINGS = { dailyGoalXp: 60, pomoWork: 25, pomoBreak: 5, pomoLong: 15, model: 'sonnet', autoCommit: true };

// ---------- bootstrap data folder ----------
async function bootstrap() {
  if (!fs.existsSync(DATA)) {
    await fsp.cp(path.join(ROOT, 'seed'), DATA, { recursive: true });
    console.log('Created data folder from seed/:', DATA);
  }
  await fsp.mkdir(PATHS, { recursive: true });
  if (!fs.existsSync(PROGRESS)) await writeJson(PROGRESS, { settings: DEFAULT_SETTINGS, sessions: [] });
  if (!fs.existsSync(path.join(DATA, '.git'))) {
    await git(['init', '-q']).catch(() => {});
    await commit('waypoint: initial data');
  }
}

// ---------- helpers ----------
const readText = (f) => fsp.readFile(f, 'utf8').catch(() => '');
const writeJson = (f, o) => fsp.writeFile(f, JSON.stringify(o, null, 2) + '\n');
async function readProgress() {
  try {
    const p = JSON.parse(await fsp.readFile(PROGRESS, 'utf8'));
    p.settings = { ...DEFAULT_SETTINGS, ...(p.settings || {}) };
    p.sessions ||= [];
    return p;
  } catch {
    return { settings: { ...DEFAULT_SETTINGS }, sessions: [] };
  }
}
const slugOk = (s) => typeof s === 'string' && /^[\w-]+$/.test(s);
const pathFile = (slug) => {
  if (!slugOk(slug)) throw new Error('Bad slug');
  return path.join(PATHS, slug + '.md');
};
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
    chatSessionId: progress.chatSessionId || null,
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
      if (!file || file.startsWith('.git')) return;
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
  for await (const c of req) s += c;
  return s ? JSON.parse(s) : {};
}
function json(res, code, obj) {
  res.writeHead(code, { 'content-type': 'application/json' });
  res.end(JSON.stringify(obj));
}

const routes = {
  'GET /api/state': async () => state(),

  'POST /api/task': async (b) => {
    // {slug, id, action: status|pomo|note|delete|subtask, value}
    await editPath(b.slug, (t) => {
      switch (b.action) {
        case 'status': return md.setStatus(t, b.slug, b.id, b.value);
        case 'pomo': return md.addPomo(t, b.slug, b.id);
        case 'note': return md.addTaskNote(t, b.slug, b.id, String(b.value).trim());
        case 'delete': return md.deleteTask(t, b.slug, b.id);
        case 'subtask': return md.addTask(t, b.slug, null, String(b.value).trim(), b.id);
        default: throw new Error('Unknown action');
      }
    });
    return { ok: true };
  },
  'POST /api/note/delete': async (b) => {
    await editPath(b.slug, (t) => md.deleteNote(t, b.line));
    return { ok: true };
  },
  'POST /api/module': async (b) => {
    // {slug, moduleId?, action: note|task|add, value}
    await editPath(b.slug, (t) => {
      if (b.action === 'note') return md.addModuleNote(t, b.slug, b.moduleId, String(b.value).trim());
      if (b.action === 'task') return md.addTask(t, b.slug, b.moduleId, String(b.value).trim());
      if (b.action === 'add') return md.addModule(t, String(b.value).trim());
      throw new Error('Unknown action');
    });
    return { ok: true };
  },
  'POST /api/path': async (b) => {
    if (!b.title?.trim()) throw new Error('Title required');
    let slug = slugify(b.title);
    let i = 2;
    while (fs.existsSync(path.join(PATHS, slug + '.md'))) slug = slugify(b.title) + '-' + i++;
    await fsp.writeFile(path.join(PATHS, slug + '.md'), md.newPathTemplate(b));
    commitSoon('waypoint: new path ' + slug);
    return { slug };
  },
  'GET /api/raw': async (_b, url) => ({ text: await readText(pathFile(url.searchParams.get('slug'))) }),
  'PUT /api/raw': async (b) => {
    await fsp.writeFile(pathFile(b.slug), b.text);
    commitSoon('waypoint: edit ' + b.slug);
    return { ok: true };
  },
  'POST /api/path/delete': async (b) => {
    await fsp.unlink(pathFile(b.slug)); // recoverable from the data folder's git history
    await commit('waypoint: delete path ' + b.slug);
    return { ok: true };
  },
  'POST /api/pomodoro': async (b) => {
    const p = await readProgress();
    p.sessions.push({ at: new Date().toISOString(), date: md.today(), minutes: Number(b.minutes) || 25, slug: b.slug || null, taskId: b.taskId || null, taskTitle: b.taskTitle || null });
    await writeJson(PROGRESS, p);
    if (b.slug && b.taskId) await editPath(b.slug, (t) => md.addPomo(t, b.slug, b.taskId)).catch(() => {});
    commitSoon('waypoint: pomodoro');
    return { ok: true };
  },
  'POST /api/learning': async (b) => {
    if (!b.text?.trim()) throw new Error('Text required');
    await fsp.writeFile(LEARNINGS, md.appendLearning(await readText(LEARNINGS), { path: b.path, text: b.text.trim() }));
    commitSoon('waypoint: learning');
    return { ok: true };
  },
  'POST /api/settings': async (b) => {
    const p = await readProgress();
    p.settings = { ...p.settings, ...b };
    await writeJson(PROGRESS, p);
    return { ok: true };
  },
  'POST /api/chat/reset': async () => {
    const p = await readProgress();
    delete p.chatSessionId;
    await writeJson(PROGRESS, p);
    return { ok: true };
  },
  'POST /api/chat/stop': async () => {
    claude.stop();
    return { ok: true };
  },
};

async function handleChat(req, res) {
  const b = await body(req);
  res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-cache', connection: 'keep-alive' });
  const send = (ev) => res.write(`data: ${JSON.stringify(ev)}\n\n`);
  const p = await readProgress();
  broadcast('claude', { busy: true });
  try {
    const sid = await claude.chat(
      { message: b.message, sessionId: p.chatSessionId, cwd: DATA, ctx: b.context, model: p.settings.model || undefined },
      send,
    );
    const p2 = await readProgress();
    if (sid) p2.chatSessionId = sid;
    await writeJson(PROGRESS, p2);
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
    res.writeHead(200, { 'content-type': MIME[path.extname(file)] || 'text/html' });
    res.end(data);
  } catch (e) {
    json(res, 400, { error: e.message });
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
