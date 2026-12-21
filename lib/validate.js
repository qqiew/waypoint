// Input validation at the API boundary. Every value that reaches the data
// folder goes through here first, so bad input fails loudly with a clear
// message instead of being saved and breaking the timer or chat later.

export class ValidationError extends Error {}

const fail = (msg) => {
  throw new ValidationError(msg);
};

const int = (v, name, min, max) => {
  const n = typeof v === 'string' && v.trim() !== '' ? Number(v) : v;
  if (typeof n !== 'number' || !Number.isFinite(n) || !Number.isInteger(n)) fail(`${name} must be a whole number.`);
  if (n < min || n > max) fail(`${name} must be between ${min} and ${max}.`);
  return n;
};

const text = (v, name, { max = 2000, required = true, oneLine = false } = {}) => {
  if (v == null || v === '') {
    if (required) fail(`${name} can't be empty.`);
    return '';
  }
  if (typeof v !== 'string') fail(`${name} must be text.`);
  const s = v.trim();
  if (required && !s) fail(`${name} can't be empty.`);
  if (s.length > max) fail(`${name} is too long (max ${max} characters).`);
  if (oneLine && /[\r\n]/.test(s)) fail(`${name} must be a single line.`);
  return s;
};

export const SETTINGS = {
  dailyGoalXp: { default: 60, check: (v) => int(v, 'Daily XP goal', 10, 500) },
  pomoWork: { default: 25, check: (v) => int(v, 'Focus length', 1, 120) },
  pomoBreak: { default: 5, check: (v) => int(v, 'Short break', 1, 30) },
  pomoLong: { default: 15, check: (v) => int(v, 'Long break', 1, 60) },
  longEvery: { default: 4, check: (v) => int(v, 'Long break interval', 2, 8) },
  model: {
    default: 'sonnet',
    check: (v) => {
      const s = text(v, 'Claude model', { max: 64, oneLine: true });
      if (!/^(sonnet|opus|haiku|claude-[a-z0-9.-]+)$/.test(s)) fail('Claude model must be sonnet, opus, haiku or a claude-… model id.');
      return s;
    },
  },
  autoCommit: {
    default: true,
    check: (v) => {
      if (typeof v !== 'boolean') fail('Version history must be on or off.');
      return v;
    },
  },
};

export const defaultSettings = () => Object.fromEntries(Object.entries(SETTINGS).map(([k, s]) => [k, s.default]));

/** Validate a partial settings update from the UI. Throws on any bad or unknown key. */
export function settingsPatch(body) {
  if (!body || typeof body !== 'object' || Array.isArray(body)) fail('Settings must be an object.');
  const out = {};
  for (const [k, v] of Object.entries(body)) {
    if (!SETTINGS[k]) fail(`Unknown setting: ${k}`);
    out[k] = SETTINGS[k].check(v);
  }
  return out;
}

/** Clean settings read from disk: drop unknown keys, replace invalid values with defaults. Never throws. */
export function cleanStoredSettings(stored) {
  const out = defaultSettings();
  if (stored && typeof stored === 'object') {
    for (const k of Object.keys(SETTINGS)) {
      if (!(k in stored)) continue;
      try {
        out[k] = SETTINGS[k].check(stored[k]);
      } catch {
        /* keep default */
      }
    }
  }
  return out;
}

export const slug = (v, name = 'Path') => {
  if (typeof v !== 'string' || !/^[\w-]{1,80}$/.test(v)) fail(`${name} id is invalid.`);
  return v;
};

export const optionalSlug = (v) => (v == null || v === '' ? null : slug(v));

export const STATUSES = ['todo', 'doing', 'done'];

export function taskAction(b) {
  slug(b.slug);
  text(b.id, 'Task id', { max: 40, oneLine: true });
  switch (b.action) {
    case 'status':
      if (!STATUSES.includes(b.value)) fail(`Status must be one of ${STATUSES.join(', ')}.`);
      return b.value;
    case 'note':
      return text(b.value, 'Note', { max: 4000 });
    case 'subtask':
      return text(b.value, 'Subtask', { max: 300, oneLine: true });
    case 'pomo':
    case 'delete':
      return null;
    default:
      fail('Unknown task action.');
  }
}

export function moduleAction(b) {
  slug(b.slug);
  if (b.action === 'add') return text(b.value, 'Module title', { max: 200, oneLine: true });
  text(b.moduleId, 'Module id', { max: 40, oneLine: true });
  if (b.action === 'note') return text(b.value, 'Note', { max: 4000 });
  if (b.action === 'task') return text(b.value, 'Task', { max: 300, oneLine: true });
  fail('Unknown module action.');
}

export const pomodoro = (b) => ({
  minutes: int(b.minutes ?? 25, 'Minutes', 1, 180),
  slug: optionalSlug(b.slug),
  taskId: b.taskId ? text(b.taskId, 'Task id', { max: 40, oneLine: true }) : null,
  taskTitle: b.taskTitle ? text(b.taskTitle, 'Task title', { max: 300 }) : null,
});

export const learning = (b) => ({
  text: text(b.text, 'Learning', { max: 1000 }),
  path: optionalSlug(b.path),
});

export const newPath = (b) => ({
  title: text(b.title, 'Title', { max: 120, oneLine: true }),
  goal: text(b.goal, 'Goal', { max: 300, required: false, oneLine: true }),
  why: text(b.why, 'Why', { max: 1000, required: false }),
});

export const rawText = (b) => {
  slug(b.slug);
  if (typeof b.text !== 'string') fail('File text must be text.');
  if (b.text.length > 1_000_000) fail('File is too large.');
  return b.text;
};
