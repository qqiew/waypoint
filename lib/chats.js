// Waypoint's own chat history. Only sessions started by Waypoint are recorded here,
// so listing and deleting never touches the user's other Claude Code sessions.
import fsp from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';

const ZERO = () => ({ input: 0, output: 0, cost: 0, turns: 0, messages: 0 });

export function store(dataDir) {
  const dir = path.join(dataDir, '.waypoint');
  const file = path.join(dir, 'chats.json');
  let cache = null;

  async function load() {
    if (cache) return cache;
    try {
      const j = JSON.parse(await fsp.readFile(file, 'utf8'));
      cache = { current: j.current || null, chats: Array.isArray(j.chats) ? j.chats : [], usage: j.usage && typeof j.usage === 'object' ? j.usage : null };
    } catch {
      cache = { current: null, chats: [], usage: null };
    }
    return cache;
  }
  async function save() {
    await fsp.mkdir(dir, { recursive: true });
    const tmp = file + '.tmp';
    await fsp.writeFile(tmp, JSON.stringify(cache, null, 2) + '\n');
    await fsp.rename(tmp, file);
  }
  // Usage across every Waypoint chat ever, including deleted ones.
  const usageOf = (d) => {
    if (!d.usage) {
      d.usage = { total: ZERO(), daily: {} };
      for (const c of d.chats) {
        for (const k of Object.keys(d.usage.total)) d.usage.total[k] += c.usage?.[k] || 0;
        for (const [day, v] of Object.entries(c.daily || {})) { const x = (d.usage.daily[day] ||= ZERO()); for (const k of Object.keys(x)) x[k] += v[k] || 0; }
      }
    }
    return d.usage;
  };
  const summary = (c) => ({ id: c.id, title: c.title, created: c.created, updated: c.updated, count: c.messages.length, usage: c.usage });

  return {
    async list() {
      const d = await load();
      const chats = [...d.chats].sort((a, b) => (b.updated > a.updated ? 1 : -1)).map(summary);
      const u = usageOf(d), today = new Date().toISOString().slice(0, 10);
      return { current: d.current, chats, usage: { total: u.total, today: u.daily[today] || ZERO() } };
    },
    async get(id) {
      const d = await load();
      return d.chats.find((c) => c.id === id) || null;
    },
    async current() {
      const d = await load();
      return d.chats.find((c) => c.id === d.current) || null;
    },
    async setCurrent(id) {
      const d = await load();
      if (id && !d.chats.some((c) => c.id === id)) throw new Error('Chat not found.');
      d.current = id || null;
      await save();
    },
    // Start a chat (when none is current) and record the user's message.
    async begin(message, display) {
      const d = await load();
      let c = d.chats.find((x) => x.id === d.current);
      const now = new Date().toISOString();
      if (!c) {
        const t = String(display || message).replace(/\s+/g, ' ').trim();
        c = { id: crypto.randomUUID().slice(0, 12), title: t.length > 60 ? t.slice(0, 59) + '…' : t, created: now, updated: now, sessionId: null, sessionIds: [], messages: [], usage: ZERO(), daily: {} };
        d.chats.push(c);
        d.current = c.id;
      }
      c.messages.push({ role: 'user', text: message, ...(display ? { display } : {}), at: now });
      c.updated = now;
      await save();
      return c;
    },
    async finish(id, { sessionId, text, tools, usage, error }) {
      const d = await load();
      const c = d.chats.find((x) => x.id === id);
      if (!c) return;
      usageOf(d); // set up lifetime totals before this turn is added
      if (sessionId) {
        c.sessionId = sessionId;
        if (!c.sessionIds.includes(sessionId)) c.sessionIds.push(sessionId);
      }
      c.messages.push({ role: 'assistant', text: text || '', tools: tools || [], ...(error ? { error } : {}), ...(usage ? { usage: { input: usage.input || 0, output: usage.output || 0, ms: usage.ms || 0 } } : {}), at: new Date().toISOString() });
      const day = new Date().toISOString().slice(0, 10), dd = (c.daily[day] ||= ZERO());
      for (const k of ['input', 'output', 'cost', 'turns']) { c.usage[k] += usage?.[k] || 0; dd[k] += usage?.[k] || 0; }
      c.usage.messages++; dd.messages++;
      const u = usageOf(d), ud = (u.daily[day] ||= ZERO());
      for (const k of ['input', 'output', 'cost', 'turns']) { u.total[k] += usage?.[k] || 0; ud[k] += usage?.[k] || 0; }
      u.total.messages++; ud.messages++;
      c.updated = new Date().toISOString();
      await save();
    },
    // Adopt a chat from before chats were stored server-side.
    async adopt({ sessionId, messages }) {
      const d = await load();
      if (d.chats.length || !sessionId) return null;
      const now = new Date().toISOString(), first = messages?.find((m) => m.role === 'user');
      const t = String(first?.display || first?.text || 'Earlier chat').replace(/\s+/g, ' ').trim();
      const c = { id: crypto.randomUUID().slice(0, 12), title: t.length > 60 ? t.slice(0, 59) + '…' : t, created: now, updated: now, sessionId, sessionIds: [sessionId], messages: (messages || []).slice(-200).map((m) => ({ role: m.role === 'user' ? 'user' : 'assistant', text: String(m.text || ''), ...(m.display ? { display: String(m.display) } : {}), ...(m.tools ? { tools: m.tools } : {}) })), usage: ZERO(), daily: {} };
      d.chats.push(c);
      d.current = c.id;
      await save();
      return c.id;
    },
    // Remove chats and the Claude Code transcripts of the sessions Waypoint started for them.
    async remove(ids, cwd) {
      const d = await load();
      const gone = d.chats.filter((c) => ids.includes(c.id));
      d.chats = d.chats.filter((c) => !ids.includes(c.id));
      if (gone.some((c) => c.id === d.current)) d.current = null;
      await save();
      let files = 0;
      for (const c of gone) for (const sid of c.sessionIds || []) files += await deleteTranscript(sid, cwd);
      return { removed: gone.length, files };
    },
  };
}

// Claude Code keeps a session at ~/.claude/projects/<cwd with non-alphanumerics as "-">/<session id>.jsonl.
export function projectDirs(cwd, home = os.homedir()) {
  const enc = (p) => p.replace(/[^a-zA-Z0-9]/g, '-');
  const base = path.join(process.env.CLAUDE_CONFIG_DIR || path.join(home, '.claude'), 'projects');
  return [...new Set([cwd, path.resolve(cwd)].map((p) => path.join(base, enc(p))))];
}
async function deleteTranscript(sid, cwd) {
  if (!/^[0-9a-f-]{8,64}$/i.test(sid)) return 0; // only ever a plain session id, never a path
  let n = 0;
  for (const dir of projectDirs(cwd)) {
    try { await fsp.unlink(path.join(dir, sid + '.jsonl')); n++; } catch {}
    await fsp.rm(path.join(dir, sid), { recursive: true, force: true }).catch(() => {}); // per-session sidecar folder, if any
  }
  return n;
}
