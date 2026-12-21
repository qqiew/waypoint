// Markdown <-> model for learning-path files.
// The .md file is the source of truth; every mutation is a small line edit
// so formatting written by you or by Claude is preserved.

export const today = () => new Date().toLocaleDateString('en-CA'); // YYYY-MM-DD local

const TASK_RE = /^(\s*)- \[( |x|X|\/)\]\s?(.*)$/;
const NOTE_RE = /^(\s*)> ?(.*)$/;
const H2_RE = /^## (.+)$/;

function hash(s) {
  let h = 5381;
  for (let i = 0; i < s.length; i++) h = ((h << 5) + h + s.charCodeAt(i)) >>> 0;
  return h.toString(36);
}

export function parseFrontmatter(text) {
  const meta = {};
  let body = text;
  let fmLines = 0;
  if (text.startsWith('---\n')) {
    const end = text.indexOf('\n---', 4);
    if (end !== -1) {
      const fm = text.slice(4, end);
      for (const line of fm.split('\n')) {
        const m = line.match(/^([\w-]+):\s*(.*)$/);
        if (m) meta[m[1]] = m[2].replace(/^["']|["']$/g, '');
      }
      const after = text.indexOf('\n', end + 4);
      body = after === -1 ? '' : text.slice(after + 1);
      fmLines = text.slice(0, after === -1 ? text.length : after + 1).split('\n').length - 1;
    }
  }
  return { meta, body, fmLines };
}

function parseTaskText(raw) {
  let text = raw;
  const est = text.match(/(?:^|\s)~(\d+)\s?m\b/);
  const pomo = text.match(/🍅\s?(\d+)/);
  const done = text.match(/✓\s?(\d{4}-\d{2}-\d{2})/);
  const tags = [...text.matchAll(/(?:^|\s)#([\w-]+)/g)].map((m) => m[1].toLowerCase());
  const links = [...text.matchAll(/\[([^\]]+)\]\(([^)]+)\)/g)].map((m) => ({ label: m[1], url: m[2] }));
  const title = text
    .replace(/\[([^\]]+)\]\(([^)]+)\)/g, ' ')
    .replace(/(?:^|\s)~\d+\s?m\b/g, ' ')
    .replace(/🍅\s?\d+/g, ' ')
    .replace(/✓\s?\d{4}-\d{2}-\d{2}/g, ' ')
    .replace(/(?:^|\s)#[\w-]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  return {
    title,
    est: est ? Number(est[1]) : null,
    pomos: pomo ? Number(pomo[1]) : 0,
    doneDate: done ? done[1] : null,
    tags,
    links,
  };
}

export function parsePath(text, slug) {
  const { meta, fmLines } = parseFrontmatter(text);
  const lines = text.split('\n');
  const path = {
    slug,
    title: meta.title || slug,
    meta,
    intro: [],
    notes: [],
    modules: [],
  };
  let mod = null;
  let lastTask = null;
  let lastTopTask = null;
  const seen = {};

  for (let i = fmLines; i < lines.length; i++) {
    const line = lines[i];
    const h = line.match(H2_RE);
    if (h) {
      const title = h[1].trim();
      mod = { id: 'm' + hash(title + (seen[title] = (seen[title] || 0) + 1)), title, line: i, notes: [], tasks: [] };
      path.modules.push(mod);
      lastTask = null;
      lastTopTask = null;
      continue;
    }
    if (/^# /.test(line) && !mod) {
      if (!meta.title) path.title = line.slice(2).trim();
      continue;
    }
    const t = line.match(TASK_RE);
    if (t) {
      if (!mod) {
        mod = { id: 'm_default', title: 'Tasks', line: -1, notes: [], tasks: [] };
        path.modules.push(mod);
      }
      const depth = Math.floor(t[1].replace(/\t/g, '  ').length / 2);
      const info = parseTaskText(t[3]);
      const key = mod.title + '|' + info.title;
      seen[key] = (seen[key] || 0) + 1;
      const task = {
        id: 't' + hash(key + seen[key]),
        moduleId: mod.id,
        status: t[2] === ' ' ? 'todo' : t[2] === '/' ? 'doing' : 'done',
        depth,
        parent: depth > 0 && lastTopTask ? lastTopTask.id : null,
        line: i,
        notes: [],
        ...info,
      };
      mod.tasks.push(task);
      lastTask = task;
      if (depth === 0) lastTopTask = task;
      continue;
    }
    const n = line.match(NOTE_RE);
    if (n) {
      if (lastTask && n[1].length > 0) lastTask.notes.push({ text: n[2], line: i });
      else if (mod) mod.notes.push({ text: n[2], line: i });
      else path.notes.push({ text: n[2], line: i });
      continue;
    }
    if (!mod && line.trim()) path.intro.push(line);
    if (line.trim() && !/^\s/.test(line)) lastTask = null;
  }

  const all = path.modules.flatMap((m) => m.tasks);
  path.total = all.length;
  path.done = all.filter((t) => t.status === 'done').length;
  path.progress = path.total ? path.done / path.total : 0;
  for (const m of path.modules) {
    m.total = m.tasks.length;
    m.done = m.tasks.filter((t) => t.status === 'done').length;
  }
  return path;
}

// ---------- mutations (return new text) ----------

function findTask(text, slug, id) {
  const p = parsePath(text, slug);
  for (const m of p.modules) for (const t of m.tasks) if (t.id === id) return { p, m, t };
  throw new Error('Task not found (the file may have changed): ' + id);
}

function setToken(line, re, token) {
  if (re.test(line)) return token ? line.replace(re, token) : line.replace(re, '').replace(/\s+$/, '');
  return token ? line.replace(/\s+$/, '') + ' ' + token : line;
}

export function setStatus(text, slug, id, status) {
  const { t } = findTask(text, slug, id);
  const lines = text.split('\n');
  const mark = status === 'done' ? 'x' : status === 'doing' ? '/' : ' ';
  let line = lines[t.line].replace(/- \[( |x|X|\/)\]/, `- [${mark}]`);
  line = setToken(line, /\s?✓\s?\d{4}-\d{2}-\d{2}/, status === 'done' ? (t.doneDate ? `✓${t.doneDate}` : `✓${today()}`) : '');
  if (status === 'done' && !/✓/.test(line)) line += ` ✓${today()}`;
  lines[t.line] = line;
  return lines.join('\n');
}

export function addPomo(text, slug, id) {
  const { t } = findTask(text, slug, id);
  const lines = text.split('\n');
  lines[t.line] = setToken(lines[t.line], /🍅\s?\d+/, `🍅${t.pomos + 1}`);
  return lines.join('\n');
}

function blockEnd(lines, start, indent) {
  // last line index belonging to the block that starts at `start` (more-indented lines / notes)
  let end = start;
  for (let i = start + 1; i < lines.length; i++) {
    const l = lines[i];
    if (!l.trim()) break;
    const ind = l.match(/^(\s*)/)[1].length;
    if (ind > indent) end = i;
    else break;
  }
  return end;
}

export function addTaskNote(text, slug, id, note) {
  const { t } = findTask(text, slug, id);
  const lines = text.split('\n');
  const indent = lines[t.line].match(/^(\s*)/)[1].length;
  // notes go right after the task line and its existing notes (before subtasks)
  let at = t.line;
  while (at + 1 < lines.length && NOTE_RE.test(lines[at + 1]) && lines[at + 1].match(/^(\s*)/)[1].length > indent) at++;
  const pad = ' '.repeat(indent + 2);
  const noteLines = note.split('\n').map((l) => `${pad}> ${l}`);
  lines.splice(at + 1, 0, ...noteLines);
  return lines.join('\n');
}

export function addModuleNote(text, slug, moduleId, note) {
  const p = parsePath(text, slug);
  const m = p.modules.find((x) => x.id === moduleId);
  if (!m || m.line < 0) throw new Error('Module not found');
  const lines = text.split('\n');
  const lastNote = lastModuleNoteLine(lines, m.line);
  const noteLines = note.split('\n').map((l) => `> ${l}`);
  if (lastNote >= 0) lines.splice(lastNote + 1, 0, ...noteLines);
  else lines.splice(m.line + 1, 0, '', ...noteLines, ...(lines[m.line + 1]?.trim() ? [''] : []));
  return lines.join('\n');
}

function lastModuleNoteLine(lines, headingLine) {
  let lastNote = -1;
  for (let i = headingLine + 1; i < lines.length; i++) {
    if (/^>/.test(lines[i])) lastNote = i;
    else if (lines[i].trim() !== '') break;
  }
  return lastNote;
}

export function deleteNote(text, line) {
  const lines = text.split('\n');
  if (!NOTE_RE.test(lines[line] || '')) throw new Error('Not a note line');
  lines.splice(line, 1);
  return lines.join('\n');
}

export function addTask(text, slug, moduleId, title, parentId) {
  const p = parsePath(text, slug);
  const lines = text.split('\n');
  if (parentId) {
    const { t } = findTask(text, slug, parentId);
    const indent = lines[t.line].match(/^(\s*)/)[1].length;
    const end = blockEnd(lines, t.line, indent);
    lines.splice(end + 1, 0, `${' '.repeat(indent + 2)}- [ ] ${title}`);
    return lines.join('\n');
  }
  const m = p.modules.find((x) => x.id === moduleId);
  if (!m) throw new Error('Module not found');
  let at;
  if (m.tasks.length) {
    const last = m.tasks[m.tasks.length - 1];
    at = blockEnd(lines, last.line, 0);
  } else {
    const lastNote = lastModuleNoteLine(lines, m.line);
    at = lastNote >= 0 ? lastNote : m.line;
    lines.splice(at + 1, 0, '');
    at++;
  }
  lines.splice(at + 1, 0, `- [ ] ${title}`);
  return lines.join('\n');
}

export function addModule(text, title) {
  return text.replace(/\s*$/, '') + `\n\n## ${title}\n\n`;
}

export function deleteTask(text, slug, id) {
  const { t } = findTask(text, slug, id);
  const lines = text.split('\n');
  const indent = lines[t.line].match(/^(\s*)/)[1].length;
  const end = blockEnd(lines, t.line, indent);
  lines.splice(t.line, end - t.line + 1);
  return lines.join('\n');
}

// Claude (or you, in an editor) may tick a box without a date: stamp today so XP/streaks count it.
export function stampUndatedDone(text) {
  let changed = false;
  const out = text.split('\n').map((l) => {
    const m = l.match(TASK_RE);
    if (m && /[xX]/.test(m[2]) && !/✓\s?\d{4}-\d{2}-\d{2}/.test(l)) {
      changed = true;
      return l.replace(/\s+$/, '') + ` ✓${today()}`;
    }
    return l;
  });
  return changed ? out.join('\n') : null;
}

export function newPathTemplate({ title, goal, why }) {
  return `---
title: ${title}
goal: ${goal || ''}
created: ${today()}
---

# ${title}

${why ? why + '\n\n' : ''}## Getting started

- [ ] Write down why you want to learn this ~5m #easy
- [ ] Find one good beginner resource ~15m #short
`;
}

// ---------- learnings.md ----------
const LEARN_RE = /^- (\d{4}-\d{2}-\d{2})\s*·\s*(?:\[([^\]]+)\]\s*)?(.*)$/;

export function parseLearnings(text) {
  const out = [];
  text.split('\n').forEach((l, i) => {
    const m = l.match(LEARN_RE);
    if (m) out.push({ date: m[1], path: m[2] || null, text: m[3], line: i });
  });
  return out.reverse();
}

// Replace or delete the learning on a given line (keeps its date). Throws if that line is not a learning.
function learningAt(lines, line) {
  const m = Number.isInteger(line) && lines[line] !== undefined && lines[line].match(LEARN_RE);
  if (!m) throw new Error('Learning not found (the file may have changed).');
  return m;
}
export function editLearning(text, line, { path, text: body }) {
  const lines = text.split('\n');
  const m = learningAt(lines, line);
  lines[line] = `- ${m[1]} · ${path ? `[${path}] ` : ''}${body.replace(/\n+/g, ' ')}`;
  return lines.join('\n');
}
export function deleteLearning(text, line) {
  const lines = text.split('\n');
  learningAt(lines, line);
  lines.splice(line, 1);
  return lines.join('\n');
}

export function appendLearning(text, { path, text: body }) {
  const base = text && text.trim() ? text.replace(/\s*$/, '') : '# Learnings';
  return `${base}\n- ${today()} · ${path ? `[${path}] ` : ''}${body.replace(/\n+/g, ' ')}\n`;
}
