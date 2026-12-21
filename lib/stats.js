// XP, levels, streaks, badges and suggestions — all derived from the files,
// so anything Claude ticks off counts too.
import { today } from './md.js';

export const XP = { easy: 10, short: 15, normal: 20, deep: 40, pomodoro: 25, pathComplete: 150, learning: 5 };

export function taskXp(t) {
  if (t.tags.includes('deep')) return XP.deep;
  if (t.tags.includes('easy')) return XP.easy;
  if (t.tags.includes('short')) return XP.short;
  return XP.normal;
}

// Level L starts at 50*L*(L-1) XP: 0, 100, 300, 600, 1000, ...
export function levelInfo(xp) {
  let L = 1;
  while (50 * (L + 1) * L <= xp) L++;
  const start = 50 * L * (L - 1);
  const next = 50 * (L + 1) * L;
  return { level: L, into: xp - start, span: next - start, next };
}

const TITLES = ['Curious', 'Apprentice', 'Student', 'Practitioner', 'Scholar', 'Adept', 'Expert', 'Sage', 'Master', 'Polymath'];

function addDays(dateStr, n) {
  const d = new Date(dateStr + 'T12:00:00');
  d.setDate(d.getDate() + n);
  return d.toLocaleDateString('en-CA');
}

export function computeStats(paths, progress, learnings) {
  const days = {}; // date -> {xp, tasks, pomos, minutes}
  const bump = (date, k, xp, n = 1) => {
    const d = (days[date] ||= { xp: 0, tasks: 0, pomos: 0, minutes: 0, learnings: 0 });
    d.xp += xp;
    d[k] += n;
  };
  let totalXp = 0;
  let tasksDone = 0;
  let pathsDone = 0;

  for (const p of paths) {
    let lastDate = null;
    for (const m of p.modules)
      for (const t of m.tasks) {
        if (t.status !== 'done') continue;
        tasksDone++;
        const xp = taskXp(t);
        totalXp += xp;
        if (t.doneDate) {
          bump(t.doneDate, 'tasks', xp);
          if (!lastDate || t.doneDate > lastDate) lastDate = t.doneDate;
        }
      }
    if (p.total > 0 && p.done === p.total) {
      pathsDone++;
      totalXp += XP.pathComplete;
      if (lastDate) bump(lastDate, 'tasks', XP.pathComplete, 0);
    }
  }

  const sessions = progress.sessions || [];
  for (const s of sessions) {
    const xp = Math.max(5, Math.round((XP.pomodoro * (s.minutes || 25)) / 25));
    totalXp += xp;
    bump(s.date, 'pomos', xp);
    days[s.date].minutes += s.minutes || 25;
  }
  for (const l of learnings) {
    totalXp += XP.learning;
    bump(l.date, 'learnings', XP.learning);
  }

  // streaks: a day counts if you did anything
  const t0 = today();
  let streak = 0;
  let cursor = days[t0] ? t0 : addDays(t0, -1);
  while (days[cursor]) {
    streak++;
    cursor = addDays(cursor, -1);
  }
  let best = 0;
  let run = 0;
  let prev = null;
  for (const d of Object.keys(days).sort()) {
    run = prev && addDays(prev, 1) === d ? run + 1 : 1;
    best = Math.max(best, run);
    prev = d;
  }

  const lvl = levelInfo(totalXp);
  const goal = progress.settings?.dailyGoalXp ?? 60;
  const todayXp = days[t0]?.xp || 0;
  const pomoCount = sessions.length;
  const focusMinutes = sessions.reduce((a, s) => a + (s.minutes || 25), 0);

  const badges = [
    { id: 'first-step', icon: '👣', name: 'First step', desc: 'Complete a task', got: tasksDone >= 1 },
    { id: 'ten-tasks', icon: '🧱', name: 'Builder', desc: 'Complete 10 tasks', got: tasksDone >= 10 },
    { id: 'fifty-tasks', icon: '🏔️', name: 'Mountain mover', desc: 'Complete 50 tasks', got: tasksDone >= 50 },
    { id: 'first-pomo', icon: '🍅', name: 'Focused', desc: 'Finish a pomodoro', got: pomoCount >= 1 },
    { id: 'pomo-25', icon: '⏳', name: 'Deep worker', desc: '25 pomodoros', got: pomoCount >= 25 },
    { id: 'streak-3', icon: '🔥', name: 'On fire', desc: '3-day streak', got: best >= 3 },
    { id: 'streak-7', icon: '📅', name: 'Week warrior', desc: '7-day streak', got: best >= 7 },
    { id: 'streak-30', icon: '🌋', name: 'Unstoppable', desc: '30-day streak', got: best >= 30 },
    { id: 'path-done', icon: '🏁', name: 'Finisher', desc: 'Complete a path', got: pathsDone >= 1 },
    { id: 'learner', icon: '💡', name: 'Reflective', desc: 'Log 10 learnings', got: learnings.length >= 10 },
  ];

  // suggestions
  const open = [];
  for (const p of paths)
    for (const m of p.modules)
      for (const t of m.tasks)
        if (t.status !== 'done' && !m.tasks.some((c) => c.parent === t.id && c.status !== 'done'))
          open.push({ slug: p.slug, pathTitle: p.title, module: m.title, ...t });
  const rank = (t) => (t.status === 'doing' ? -100 : 0) + (t.est ?? (t.tags.includes('deep') ? 50 : t.tags.includes('easy') ? 10 : 25)) - (t.tags.includes('easy') ? 5 : 0);
  const quickWins = [...open].sort((a, b) => rank(a) - rank(b)).slice(0, 6);
  const nextUp = paths
    .map((p) => open.find((t) => t.slug === p.slug))
    .filter(Boolean);

  return {
    totalXp,
    ...lvl,
    title: TITLES[Math.min(lvl.level - 1, TITLES.length - 1)],
    streak,
    bestStreak: best,
    todayXp,
    dailyGoal: goal,
    tasksDone,
    pathsDone,
    pomoCount,
    focusMinutes,
    days,
    badges,
    quickWins,
    nextUp,
    xpTable: XP,
  };
}
