// Waypoint frontend — vanilla ES module, no deps.
const $ = (s, r = document) => r.querySelector(s);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const ls = {
  get: (k, d) => { try { const v = localStorage.getItem(k); return v == null ? d : JSON.parse(v); } catch { return d; } },
  set: (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch {} },
};

let S = null; // server state
const ui = { closed: new Set(), editing: null, panelMod: null, pendingRender: false, learnFilter: '', learnQ: '' };

// ---------- api / toast / fx ----------
async function api(url, body, method) {
  const r = await fetch(url, { method: method || (body === undefined ? 'GET' : 'POST'), headers: { 'content-type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) { toast(j.error || 'Request failed', 'err'); throw new Error(j.error || r.status); }
  return j;
}
function toast(msg, kind = '', ms = 3200) {
  const el = document.createElement('div');
  el.className = 'toast ' + kind; el.textContent = msg;
  $('#toasts').append(el);
  setTimeout(() => el.remove(), ms);
}
function xpPop(n) {
  const el = document.createElement('div');
  el.className = 'xp-pop'; el.textContent = `+${n} XP`;
  $('#fx').append(el);
  setTimeout(() => el.remove(), 1600);
}

async function refresh() {
  const prev = S;
  S = await api('/api/state');
  if (prev) {
    const d = S.stats.totalXp - prev.stats.totalXp;
    if (d > 0) xpPop(d);
    if (S.stats.level > prev.stats.level) toast(`🎉 Level up! You're now level ${S.stats.level} — ${S.stats.title}`, 'good', 5000);
    const had = new Set(prev.stats.badges.filter((b) => b.got).map((b) => b.id));
    for (const b of S.stats.badges) if (b.got && !had.has(b.id)) toast(`${b.icon} Badge earned: ${b.name}`, 'good', 5000);
  }
  renderAll();
}
const act = async (url, body) => { await api(url, body); await refresh(); };

// ---------- theme ----------
function applyTheme(t) {
  document.documentElement.dataset.theme = t;
  localStorage.setItem('wp-theme', t);
  $('#theme-btn').textContent = t === 'dark' ? '🌙' : '☀️';
}

// ---------- helpers ----------
const route = () => {
  const h = location.hash.replace(/^#\/?/, '').split('/').filter(Boolean);
  if (h[0] === 'path') return { name: 'path', slug: h[1], view: ['list', 'map', 'board'].includes(h[2]) ? h[2] : 'list' };
  return { name: h[0] || 'dashboard' };
};
const nav = (h) => { location.hash = h; };
const pathBySlug = (s) => S.paths.find((p) => p.slug === s);
const pct = (x) => Math.round(x * 100);
const tagChips = (t) => t.tags.map((g) => `<span class="chip ${esc(g)}">#${esc(g)}</span>`).join('');
const estChip = (t) => (t.est ? `<span class="chip">⏱ ${t.est}m</span>` : '');
const linksHtml = (t) => (t.links || []).map((l) => `<a class="lnk" href="${esc(l.url)}" target="_blank" rel="noopener">🔗 ${esc(l.label)}</a>`).join(' ');
const fmtDate = (d) => new Date(d + 'T12:00:00').toLocaleDateString(undefined, { weekday: 'short', month: 'short', day: 'numeric' });

function ringSvg(frac, size = 96, w = 9, color = 'var(--accent)') {
  const r = (size - w) / 2, c = 2 * Math.PI * r;
  return `<svg width="${size}" height="${size}"><circle cx="${size / 2}" cy="${size / 2}" r="${r}" fill="none" stroke="var(--line)" stroke-width="${w}"/><circle cx="${size / 2}" cy="${size / 2}" r="${r}" fill="none" stroke="${color}" stroke-width="${w}" stroke-linecap="round" stroke-dasharray="${c}" stroke-dashoffset="${c * (1 - Math.min(1, frac))}" style="transition:stroke-dashoffset .6s"/></svg>`;
}

// ---------- shell render ----------
function renderAll() {
  renderSide(); renderTop();
  const a = document.activeElement;
  if (a && /^(INPUT|TEXTAREA)$/.test(a.tagName) && a.value && $('#view').contains(a)) { ui.pendingRender = true; return; }
  renderView();
}
function renderSide() {
  const r = route();
  const links = [['', '🏠', 'Dashboard', 'dashboard'], ['learnings', '💡', 'Learnings', 'learnings'], ['settings', '⚙️', 'Settings', 'settings']];
  $('#nav').innerHTML = links.map(([h, i, n, k]) => `<a href="#/${h}" class="${r.name === k ? 'on' : ''}">${i} ${n}</a>`).join('');
  $('#side-paths').innerHTML = S.paths.map((p) => `<a class="sp ${r.slug === p.slug ? 'on' : ''}" href="#/path/${esc(p.slug)}"><div class="t"><span>${esc(p.title)}</span><span class="muted">${pct(p.progress)}%</span></div><div class="bar"><i style="width:${pct(p.progress)}%"></i></div></a>`).join('') || '<div class="muted small" style="padding:6px 10px">No paths yet</div>';
}
function renderTop() {
  const s = S.stats;
  $('#top-xp').innerHTML = `Lv ${s.level} · ${esc(s.title)} · 🔥 ${s.streak}`;
}
function renderView() {
  ui.pendingRender = false;
  const r = route(), v = $('#view');
  const top = v.scrollTop;
  if (r.name === 'path') v.innerHTML = pathPage(r);
  else if (r.name === 'learnings') v.innerHTML = learningsPage();
  else if (r.name === 'settings') v.innerHTML = settingsPage();
  else v.innerHTML = dashboard();
  v.scrollTop = top;
  if (ui.editing) { const el = v.querySelector('[data-editor]'); if (el) el.focus(); }
  document.title = timerTitle() || 'Waypoint';
}

// ---------- dashboard ----------
function heatmap() {
  const days = S.stats.days, end = new Date(); end.setHours(12);
  const start = new Date(end); start.setDate(start.getDate() - 7 * 19 - end.getDay());
  const cells = [];
  for (let d = new Date(start); d <= new Date(end.getTime() + 6 * 864e5); d.setDate(d.getDate() + 1)) {
    const k = d.toLocaleDateString('en-CA'), x = days[k], fut = d > end;
    const lv = !x ? 0 : x.xp >= 80 ? 4 : x.xp >= 50 ? 3 : x.xp >= 20 ? 2 : 1;
    const tip = x ? `${k}: ${x.xp} XP · ${x.tasks} tasks · ${x.pomos} 🍅 · ${x.minutes}m focus · ${x.learnings} learnings` : `${k}: no activity`;
    cells.push(`<i class="l${lv}${fut ? ' future' : ''}" title="${esc(tip)}"></i>`);
  }
  return `<div class="heat">${cells.join('')}</div>`;
}
function qwRow(t) {
  return `<div class="item"><input type="checkbox" class="cb ${t.status === 'doing' ? 'doing' : ''}" data-act="toggle" data-slug="${esc(t.slug)}" data-id="${esc(t.id)}" ${t.status === 'done' ? 'checked' : ''}>
  <div class="grow"><div>${esc(t.title)}</div><div class="sub">${esc(t.pathTitle)} · ${esc(t.module)}</div><div class="row wrap" style="margin-top:4px">${estChip(t)}${tagChips(t)}</div></div>
  <button class="icon-btn" title="Start pomodoro" data-act="pomo-task" data-slug="${esc(t.slug)}" data-id="${esc(t.id)}">▶</button></div>`;
}
function dashboard() {
  const s = S.stats, goal = s.dailyGoal || 60, lp = s.span ? s.into / s.span : 0;
  const learn = S.learnings.slice(0, 5);
  return `<div class="page">
  <h1>Welcome back 👋</h1><div class="muted" style="margin-bottom:18px">${s.tasksDone} tasks done · ${s.pomoCount} 🍅 · ${s.focusMinutes} focus minutes</div>
  <div class="grid g3">
    <div class="card"><div class="muted small">LEVEL</div><div class="row" style="margin:6px 0"><span class="stat-big">${s.level}</span><span style="font-size:18px;font-weight:600">${esc(s.title)}</span></div>
      <div class="bar big"><i style="width:${pct(lp)}%"></i></div><div class="muted small" style="margin-top:6px">${s.into} / ${s.span} XP to level ${s.level + 1} · ${s.totalXp} XP total</div></div>
    <div class="card"><div class="muted small">STREAK</div><div class="row" style="margin:6px 0"><span class="stat-big">🔥 ${s.streak}</span><span class="muted">day${s.streak === 1 ? '' : 's'}</span></div><div class="muted small">Best: ${s.bestStreak} days</div></div>
    <div class="card row"><div class="ring">${ringSvg(s.todayXp / goal)}<div class="c"><div>${s.todayXp}<div class="muted small">/ ${goal}</div></div></div></div><div><div class="muted small">TODAY'S GOAL</div><div>${s.todayXp >= goal ? '✅ Goal hit!' : `${goal - s.todayXp} XP to go`}</div></div></div>
  </div>
  <div class="card sec"><h2>Activity</h2>${heatmap()}</div>
  <div class="grid g2 sec">
    <div class="card"><h2>⚡ Quick wins</h2>${s.quickWins.map(qwRow).join('') || '<div class="muted">Nothing open — add a path!</div>'}</div>
    <div class="card"><h2>🧭 Next up</h2>${s.nextUp.map((t) => `<a class="item" href="#/path/${esc(t.slug)}"><div class="grow"><div>${esc(t.title)}</div><div class="sub">${esc(t.pathTitle)} · ${esc(t.module)}</div></div>${estChip(t)}</a>`).join('') || '<div class="muted">All caught up.</div>'}</div>
  </div>
  <div class="sec"><h2>Paths</h2><div class="grid g3">${S.paths.map((p) => `<a class="card pcard" href="#/path/${esc(p.slug)}"><h3>${esc(p.title)}</h3><div class="muted small" style="margin:4px 0 10px">${esc(p.meta.goal || '')}</div><div class="bar big"><i style="width:${pct(p.progress)}%"></i></div><div class="muted small" style="margin-top:6px">${p.done}/${p.total} tasks · ${pct(p.progress)}%</div></a>`).join('')}</div></div>
  <div class="grid g2 sec">
    <div class="card"><h2>💡 Recent learnings</h2>${learn.map((l) => `<div class="item"><div class="grow">${esc(l.text)}<div class="sub">${esc(l.date)}${l.path ? ' · ' + esc(l.path) : ''}</div></div></div>`).join('') || '<div class="muted">Nothing logged yet.</div>'}<a class="lnk small" href="#/learnings">All learnings →</a></div>
    <div class="card"><h2>🏅 Badges</h2><div class="badges">${s.badges.map((b) => `<div class="badge ${b.got ? '' : 'locked'}" title="${esc(b.desc)}"><div class="ic">${b.icon}</div><div>${esc(b.name)}</div><div class="muted small">${esc(b.desc)}</div></div>`).join('')}</div></div>
  </div></div>`;
}

// ---------- path page ----------
function annHtml(notes, kind) {
  return notes.map((n) => `<div class="ann"><span>${esc(n.text)}</span><button title="Delete annotation" data-act="del-note" data-line="${n.line}">×</button></div>`).join('');
}
function taskRow(slug, t) {
  const done = t.status === 'done';
  const ed = ui.editing;
  return `<div class="task ${done ? 'done' : ''}" style="margin-left:${t.depth * 26}px">
    <input type="checkbox" class="cb ${t.status === 'doing' ? 'doing' : ''}" data-act="toggle" data-slug="${esc(slug)}" data-id="${esc(t.id)}" ${done ? 'checked' : ''}>
    <div class="tt"><div class="ttl"><span class="name">${esc(t.title)}</span>${t.status === 'doing' ? `<span class="chip doing" data-act="status" data-status="todo" data-slug="${esc(slug)}" data-id="${esc(t.id)}" title="Click to reset">● doing</span>` : ''}${estChip(t)}${tagChips(t)}${t.pomos ? `<span class="chip">🍅 ${t.pomos}</span>` : ''}${linksHtml(t)}</div>
    ${annHtml(t.notes)}
    ${ed === 'note:' + t.id ? `<div class="inline-form"><textarea data-editor rows="2" placeholder="Annotation… (Cmd/Ctrl+Enter to save)" data-save="note" data-slug="${esc(slug)}" data-id="${esc(t.id)}"></textarea><div class="row"><button class="btn sm primary" data-act="save-ed">Save</button><button class="btn sm" data-act="cancel-ed">Cancel</button></div></div>` : ''}
    ${ed === 'sub:' + t.id ? `<div class="inline-form"><input data-editor placeholder="Subtask title, e.g. Read intro ~5m #easy" data-save="subtask" data-slug="${esc(slug)}" data-id="${esc(t.id)}"><div class="row"><button class="btn sm primary" data-act="save-ed">Add</button><button class="btn sm" data-act="cancel-ed">Cancel</button></div></div>` : ''}
    </div>
    <div class="acts">
      <button class="icon-btn" title="Start pomodoro" data-act="pomo-task" data-slug="${esc(slug)}" data-id="${esc(t.id)}">▶</button>
      <button class="icon-btn" title="Add annotation" data-act="edit" data-ed="note:${esc(t.id)}">✎</button>
      <button class="icon-btn" title="Add subtask" data-act="edit" data-ed="sub:${esc(t.id)}">＋</button>
      <button class="icon-btn" title="Break down with Claude" data-act="breakdown" data-slug="${esc(slug)}" data-id="${esc(t.id)}">✦</button>
      <button class="icon-btn" title="Delete" data-act="del-task" data-slug="${esc(slug)}" data-id="${esc(t.id)}">🗑</button>
    </div></div>`;
}
function listView(p) {
  return p.modules.map((m, i) => `<div class="card module ${ui.closed.has(p.slug + m.id) ? 'closed' : ''}">
    <div class="mhead" data-act="collapse" data-key="${esc(p.slug + m.id)}"><span class="caret">▾</span><h3 style="flex:1">${esc(m.title)}</h3><span class="chip">${m.done}/${m.total}</span><button class="icon-btn" title="Add module annotation" data-act="edit" data-ed="mnote:${esc(m.id)}">✎</button></div>
    <div class="mbody">${annHtml(m.notes)}
    ${ui.editing === 'mnote:' + m.id ? `<div class="inline-form"><textarea data-editor rows="2" placeholder="Module annotation… (Cmd/Ctrl+Enter)" data-save="mnote" data-slug="${esc(p.slug)}" data-id="${esc(m.id)}"></textarea><div class="row"><button class="btn sm primary" data-act="save-ed">Save</button><button class="btn sm" data-act="cancel-ed">Cancel</button></div></div>` : ''}
    ${m.tasks.map((t) => taskRow(p.slug, t)).join('')}
    <div class="addrow"><input placeholder="+ Add task (e.g. Read chapter 2 ~15m #short)" data-addtask="${esc(m.id)}" data-slug="${esc(p.slug)}"></div></div></div>`).join('')
    + `<div class="addrow" style="margin-top:16px"><input placeholder="+ Add module" data-addmod="${esc(p.slug)}"></div>`;
}
function boardCard(p, m, t) {
  return `<div class="card-task" draggable="true" data-drag="${esc(t.id)}" data-slug="${esc(p.slug)}"><div class="mod">${esc(m.title)}</div>
  <div class="row" style="align-items:flex-start;margin-top:3px"><div class="grow" style="flex:1">${esc(t.title)}</div><div class="acts"><button class="icon-btn" data-act="pomo-task" data-slug="${esc(p.slug)}" data-id="${esc(t.id)}" title="Start pomodoro">▶</button></div></div>
  <div class="row wrap" style="margin-top:6px">${estChip(t)}${tagChips(t)}${t.pomos ? `<span class="chip">🍅 ${t.pomos}</span>` : ''}</div></div>`;
}
function boardView(p) {
  const cols = [['todo', 'Todo'], ['doing', 'Doing'], ['done', 'Done']];
  const all = p.modules.flatMap((m) => m.tasks.map((t) => [m, t]));
  return `<div class="board">${cols.map(([k, n]) => { const items = all.filter(([, t]) => t.status === k); return `<div class="col" data-col="${k}" data-slug="${esc(p.slug)}"><h3><span>${n}</span><span>${items.length}</span></h3>${items.map(([m, t]) => boardCard(p, m, t)).join('')}</div>`; }).join('')}</div>`;
}
function mapView(p) {
  const n = p.modules.length, W = 460, step = 150, H = 120 + n * step + 90;
  const pos = p.modules.map((_, i) => [i % 2 ? 350 : 120, 90 + i * step]);
  const cur = p.modules.findIndex((m) => m.done < m.total || m.total === 0);
  let d = '';
  pos.forEach(([x, y], i) => { d += i === 0 ? `M${x} ${y}` : ` C${pos[i - 1][0]} ${y - step / 2}, ${x} ${y - step / 2}, ${x} ${y}`; });
  const fx = n % 2 ? 350 : 120, fy = 90 + n * step;
  if (n) d += ` C${pos[n - 1][0]} ${fy - step / 2}, ${W / 2} ${fy - step / 2}, ${W / 2} ${fy}`;
  const nodes = p.modules.map((m, i) => {
    const [x, y] = pos[i], fr = m.total ? m.done / m.total : 0, done = m.total > 0 && m.done === m.total, R = 38, C = 2 * Math.PI * (R + 5);
    const cls = done ? 'done' : i === cur ? 'cur' : 'future', side = x < W / 2 ? 1 : -1;
    const title = m.title.replace(/^\d+\.\s*/, '');
    return `<g class="node ${cls}" data-act="map-node" data-mod="${esc(m.id)}">
      ${i === cur ? `<circle class="pulse" cx="${x}" cy="${y}" r="44"/>` : ''}
      <circle class="base" cx="${x}" cy="${y}" r="${R}" fill="${done ? 'var(--accent)' : 'var(--card)'}" stroke="var(--line)" stroke-width="3"/>
      <circle cx="${x}" cy="${y}" r="${R + 5}" fill="none" stroke="var(--accent)" stroke-width="5" stroke-linecap="round" stroke-dasharray="${C}" stroke-dashoffset="${C * (1 - fr)}" transform="rotate(-90 ${x} ${y})"/>
      <text x="${x}" y="${y + 8}" text-anchor="middle" font-size="22" font-weight="700" style="fill:${done ? 'var(--accent-ink)' : 'var(--text)'}">${done ? '✓' : i + 1}</text>
      <text x="${x + side * 62}" y="${y - 2}" text-anchor="${side > 0 ? 'start' : 'end'}" font-size="14" font-weight="600">${esc(title.length > 24 ? title.slice(0, 23) + '…' : title)}</text>
      <text x="${x + side * 62}" y="${y + 16}" text-anchor="${side > 0 ? 'start' : 'end'}" font-size="12" style="fill:var(--muted)">${m.done}/${m.total} tasks</text></g>`;
  }).join('');
  const sel = p.modules.find((m) => m.id === ui.panelMod);
  const panel = sel ? `<div class="card sidepanel"><div class="row"><h3 style="flex:1">${esc(sel.title)}</h3><button class="icon-btn" data-act="close-panel">×</button></div>${annHtml(sel.notes)}<div style="margin-top:8px">${sel.tasks.map((t) => `<div class="item" style="padding-left:${8 + t.depth * 18}px"><input type="checkbox" class="cb" data-act="toggle" data-slug="${esc(p.slug)}" data-id="${esc(t.id)}" ${t.status === 'done' ? 'checked' : ''}><div class="grow ${t.status === 'done' ? 'muted' : ''}">${esc(t.title)}${annHtml(t.notes)}</div><button class="icon-btn" data-act="pomo-task" data-slug="${esc(p.slug)}" data-id="${esc(t.id)}">▶</button></div>`).join('')}</div></div>` : `<div class="card sidepanel muted">Click a stop on the trail to see its tasks.</div>`;
  return `<div class="roadmap"><svg viewBox="0 0 ${W} ${H}">
    <path d="${d}" fill="none" stroke="var(--line)" stroke-width="6" stroke-dasharray="2 12" stroke-linecap="round"/>${nodes}
    <text x="${W / 2}" y="${fy + 8}" text-anchor="middle" font-size="40">🏁</text>
    <text x="${W / 2}" y="${fy + 42}" text-anchor="middle" font-size="13" style="fill:var(--muted)">${esc((p.meta.goal || 'Goal').slice(0, 56))}</text></svg>${panel}</div>`;
}
function pathPage(r) {
  const p = pathBySlug(r.slug);
  if (!p) return `<div class="page"><h1>Path not found</h1><a class="lnk" href="#/">Back to dashboard</a></div>`;
  const base = `#/path/${esc(p.slug)}/`;
  return `<div class="page"><div class="phead"><div style="flex:1;min-width:260px"><h1>${esc(p.title)}</h1><div class="muted">${esc(p.meta.goal || '')}</div></div>
    <div class="row wrap"><button class="btn" data-act="raw" data-slug="${esc(p.slug)}">📝 Raw edit</button><button class="btn" data-act="extend" data-slug="${esc(p.slug)}">✦ Ask Claude to extend</button><button class="btn danger" data-act="del-path" data-slug="${esc(p.slug)}">🗑 Delete</button></div></div>
    <div class="row" style="margin-bottom:16px"><div class="bar big" style="flex:1;margin:0"><i style="width:${pct(p.progress)}%"></i></div><span class="muted">${p.done}/${p.total} · ${pct(p.progress)}%</span></div>
    <div class="tabs" style="margin-bottom:6px">${[['list', '☰ List'], ['map', '🗺 Roadmap'], ['board', '▦ Board']].map(([k, n]) => `<a href="${base}${k}" class="${r.view === k ? 'on' : ''}">${n}</a>`).join('')}</div>
    ${p.error ? `<div class="card" style="border-color:var(--red)">Parse error: ${esc(p.error)}</div>` : ''}
    ${(p.notes || []).length ? annHtml(p.notes) : ''}
    ${r.view === 'map' ? mapView(p) : r.view === 'board' ? boardView(p) : listView(p)}</div>`;
}

// ---------- learnings ----------
function learningsPage() {
  const q = ui.learnQ.toLowerCase();
  const items = S.learnings.filter((l) => (!ui.learnFilter || l.path === ui.learnFilter) && (!q || l.text.toLowerCase().includes(q)));
  const groups = {};
  items.forEach((l) => (groups[l.date] ||= []).push(l));
  return `<div class="page"><h1>Learnings</h1><div class="muted" style="margin-bottom:16px">Log what clicked today. +5 XP each.</div>
  <div class="card"><div class="row"><input id="learn-in" style="flex:1" placeholder="What did you learn?  (Enter to save)"><select id="learn-path"><option value="">no path</option>${S.paths.map((p) => `<option value="${esc(p.slug)}">${esc(p.title)}</option>`).join('')}</select><button class="btn primary" data-act="add-learning">Add</button></div></div>
  <div class="row sec"><input id="learn-q" placeholder="🔍 Search…" value="${esc(ui.learnQ)}" style="flex:1"><select id="learn-filter"><option value="">All paths</option>${S.paths.map((p) => `<option value="${esc(p.slug)}" ${ui.learnFilter === p.slug ? 'selected' : ''}>${esc(p.title)}</option>`).join('')}</select></div>
  ${Object.keys(groups).sort().reverse().map((d) => `<h2 class="sec">${fmtDate(d)}</h2><div class="card">${groups[d].map((l) => `<div class="item"><div class="grow">${esc(l.text)}</div>${l.path ? `<span class="chip">${esc(l.path)}</span>` : ''}</div>`).join('')}</div>`).join('') || '<div class="muted sec">Nothing here yet.</div>'}</div>`;
}

// ---------- settings ----------
function settingsPage() {
  const s = S.settings, x = S.stats.xpTable;
  const f = (id, label, val, type = 'number') => `<div class="field"><label>${label}</label><input id="${id}" type="${type}" value="${esc(val)}" ${type === 'number' ? 'min="1"' : ''}></div>`;
  return `<div class="page" style="max-width:720px"><h1>Settings</h1><div class="card sec">
  ${f('s-goal', 'Daily XP goal', s.dailyGoalXp)}<div class="grid g3">${f('s-work', 'Pomodoro focus (min)', s.pomoWork)}${f('s-break', 'Short break (min)', s.pomoBreak)}${f('s-long', 'Long break (min)', s.pomoLong)}</div>
  <div class="field"><label>Claude model</label><input id="s-model" list="models" value="${esc(s.model)}"><datalist id="models"><option value="sonnet"><option value="opus"><option value="haiku"></datalist></div>
  <label class="row" style="margin-bottom:14px"><input type="checkbox" id="s-commit" ${s.autoCommit ? 'checked' : ''}> Auto-commit data folder changes to git</label>
  <button class="btn primary" data-act="save-settings">Save settings</button></div>
  <div class="card sec"><h2>Data folder</h2><code>${esc(S.dataDir)}</code><div class="muted small" style="margin-top:6px">Plain markdown files — edit them anywhere; Waypoint updates live.</div></div>
  <div class="card sec"><h2>How XP works</h2><div class="muted">Level N starts at 50·N·(N−1) XP.</div><table style="width:100%;margin-top:8px;border-collapse:collapse">${[['#easy task', x.easy], ['#short task', x.short], ['Other task', x.normal], ['#deep task', x.deep], ['Pomodoro (25 min)', x.pomodoro], ['Learning logged', x.learning], ['Path completed', x.pathComplete]].map(([a, b]) => `<tr><td style="padding:5px 0;border-bottom:1px solid var(--line)">${a}</td><td style="text-align:right;border-bottom:1px solid var(--line)"><b>+${b}</b> XP</td></tr>`).join('')}</table></div></div>`;
}

// ---------- modals ----------
function modal(html, wide) {
  closeModal();
  const b = document.createElement('div');
  b.className = 'back'; b.innerHTML = `<div class="modal ${wide ? 'wide' : ''}">${html}</div>`;
  b.addEventListener('mousedown', (e) => { if (e.target === b) closeModal(); });
  $('#modal-root').append(b);
  return b;
}
const closeModal = () => ($('#modal-root').innerHTML = '');
function confirmModal(msg, okLabel = 'Delete') {
  return new Promise((res) => {
    const b = modal(`<h2>Are you sure?</h2><p>${esc(msg)}</p><div class="row" style="justify-content:flex-end"><button class="btn" data-m="no">Cancel</button><button class="btn primary" data-m="yes">${esc(okLabel)}</button></div>`);
    b.addEventListener('click', (e) => { const m = e.target.closest('[data-m]'); if (m) { closeModal(); res(m.dataset.m === 'yes'); } });
  });
}
function newPathModal() {
  const b = modal(`<h2>New path</h2><div class="tabs" style="margin-bottom:14px"><button class="on" data-tab="blank">Blank</button><button data-tab="gen">✦ Generate with Claude</button></div>
  <div id="tab-blank"><div class="field"><label>Title</label><input id="np-title" placeholder="Learn Rust"></div><div class="field"><label>Goal</label><input id="np-goal" placeholder="Build a small CLI tool by February"></div><div class="field"><label>Why</label><textarea id="np-why" rows="2"></textarea></div><button class="btn primary" data-act="np-blank">Create path</button></div>
  <div id="tab-gen" hidden><div class="field"><label>Topic</label><input id="g-topic" placeholder="Linear algebra for ML"></div>
  <div class="grid g2"><div class="field"><label>Current level</label><select id="g-level"><option>Complete beginner</option><option>Some basics</option><option>Intermediate</option><option>Advanced</option></select></div>
  <div class="field"><label>Time per day</label><select id="g-time"><option>15 min</option><option selected>30 min</option><option>1 hour</option><option>2 hours</option><option>3+ hours</option></select></div></div>
  <div class="field"><label>Target date (optional)</label><input id="g-date" type="date"></div><div class="field"><label>Learning style notes</label><textarea id="g-style" rows="2" placeholder="Prefer videos + small projects…"></textarea></div><button class="btn primary" data-act="np-gen">✦ Generate</button></div>`);
  b.addEventListener('click', (e) => {
    const t = e.target.closest('[data-tab]'); if (!t) return;
    b.querySelectorAll('[data-tab]').forEach((x) => x.classList.toggle('on', x === t));
    $('#tab-blank').hidden = t.dataset.tab !== 'blank'; $('#tab-gen').hidden = t.dataset.tab !== 'gen';
  });
  setTimeout(() => $('#np-title')?.focus(), 30);
}

// ---------- pomodoro timer ----------
const T0 = { mode: 'work', running: false, endsAt: 0, left: 0, task: null, cycles: 0 };
let T = { ...T0, ...ls.get('wp-timer', {}) };
const dur = (m = T.mode) => 60 * (m === 'work' ? S?.settings.pomoWork || 25 : m === 'break' ? S?.settings.pomoBreak || 5 : S?.settings.pomoLong || 15);
const saveT = () => ls.set('wp-timer', T);
const remaining = () => (T.running ? Math.max(0, Math.round((T.endsAt - Date.now()) / 1000)) : T.left || dur());
const fmt = (s) => `${String(Math.floor(s / 60)).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`;
const MODE = { work: 'Focus', break: 'Break', long: 'Long break' };
const timerTitle = () => (T.running ? `${fmt(remaining())} · ${MODE[T.mode]} — Waypoint` : '');
function renderTimer() {
  if (!S) return;
  const el = $('#timer');
  el.className = T.running ? (T.mode === 'work' ? 'run' : 'brk') : '';
  el.innerHTML = `<div><div class="mode">${MODE[T.mode]}${T.cycles ? ` · ${T.cycles % 4}/4` : ''}</div><div class="time">${fmt(remaining())}</div></div>
  ${T.task ? `<div class="att" title="${esc(T.task.title)}">🎯 ${esc(T.task.title)}<a href="#" data-act="detach" title="Detach"> ✕</a></div>` : ''}
  <button class="icon-btn" data-act="t-toggle" title="Start / pause (space)">${T.running ? '⏸' : '▶'}</button><button class="icon-btn" data-act="t-skip" title="Skip">⏭</button><button class="icon-btn" data-act="t-reset" title="Reset">↺</button>`;
  if (T.running || document.title !== 'Waypoint') document.title = timerTitle() || 'Waypoint';
}
function tToggle() {
  if (T.running) { T.left = remaining(); T.running = false; }
  else {
    if (typeof Notification !== 'undefined' && Notification.permission === 'default') Notification.requestPermission();
    const left = T.left || dur(); T.endsAt = Date.now() + left * 1000; T.running = true;
  }
  saveT(); renderTimer();
}
function setMode(m, start) { T.mode = m; T.left = 0; T.running = false; saveT(); if (start) tToggle(); else renderTimer(); }
function nextAfterWork() { return T.cycles % 4 === 0 ? 'long' : 'break'; }
async function tComplete() {
  const wasWork = T.mode === 'work';
  T.running = false; chime();
  if (wasWork) {
    T.cycles++;
    const mins = Math.round(dur('work') / 60), task = T.task;
    if (typeof Notification !== 'undefined' && Notification.permission === 'granted') new Notification('Focus session done 🍅', { body: 'Take a break!' });
    try { await api('/api/pomodoro', { minutes: mins, slug: task?.slug, taskId: task?.id, taskTitle: task?.title }); await refresh(); } catch {}
    setMode(nextAfterWork(), true);
  } else {
    if (typeof Notification !== 'undefined' && Notification.permission === 'granted') new Notification('Break over', { body: 'Ready for another focus session?' });
    toast('Break over — ready to focus?'); setMode('work', false);
  }
}
function chime() {
  try {
    const a = new (window.AudioContext || window.webkitAudioContext)();
    [660, 880, 1100].forEach((f, i) => {
      const o = a.createOscillator(), g = a.createGain();
      o.frequency.value = f; o.type = 'sine'; o.connect(g); g.connect(a.destination);
      const t = a.currentTime + i * 0.18;
      g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(0.25, t + 0.03); g.gain.exponentialRampToValueAtTime(0.0001, t + 0.5);
      o.start(t); o.stop(t + 0.55);
    });
  } catch {}
}
setInterval(() => { if (!S) return; if (T.running && remaining() <= 0) tComplete(); else { renderTimer(); if (T.running) document.title = timerTitle(); } }, 500);
async function startPomoOn(slug, id) {
  const p = pathBySlug(slug), t = p?.modules.flatMap((m) => m.tasks).find((x) => x.id === id);
  if (!t) return;
  if (t.status !== 'done' && t.status !== 'doing') await act('/api/task', { slug, id, action: 'status', value: 'doing' });
  T.task = { slug, id, title: t.title };
  T.mode = 'work'; T.left = 0; T.running = false; saveT(); tToggle();
  toast('🍅 Focus started: ' + t.title);
}

// ---------- chat ----------
let msgs = ls.get('wp-chat', []);
let busy = false, ctrl = null;
const saveChat = () => ls.set('wp-chat', msgs.slice(-60));
function mdRender(src) {
  const blocks = [];
  let t = esc(src).replace(/```(\w*)\n?([\s\S]*?)(```|$)/g, (_, l, c) => { blocks.push(`<pre><code>${c.replace(/\n$/, '')}</code></pre>`); return `\u0000${blocks.length - 1}\u0000`; });
  const inline = (s) => s.replace(/`([^`]+)`/g, '<code>$1</code>').replace(/\*\*([^*]+)\*\*/g, '<b>$1</b>').replace(/(^|[^*\w])\*([^*\n]+)\*(?!\w)/g, '$1<i>$2</i>').replace(/\[([^\]]+)\]\((https?:[^)\s]+)\)/g, '<a href="$2" target="_blank" rel="noopener">$1</a>');
  const out = []; let list = null;
  const close = () => { if (list) { out.push(`</${list}>`); list = null; } };
  for (const line of t.split('\n')) {
    let m;
    if ((m = line.match(/^(#{1,4})\s+(.*)/))) { close(); out.push(`<h${Math.min(5, m[1].length + 2)}>${inline(m[2])}</h${Math.min(5, m[1].length + 2)}>`); }
    else if ((m = line.match(/^\s*[-*]\s+(.*)/))) { if (list !== 'ul') { close(); out.push('<ul>'); list = 'ul'; } out.push(`<li>${inline(m[1])}</li>`); }
    else if ((m = line.match(/^\s*\d+\.\s+(.*)/))) { if (list !== 'ol') { close(); out.push('<ol>'); list = 'ol'; } out.push(`<li>${inline(m[1])}</li>`); }
    else if (!line.trim()) close();
    else { close(); out.push(`<p>${inline(line)}</p>`); }
  }
  close();
  return out.join('').replace(/\u0000(\d+)\u0000/g, (_, i) => blocks[i]).replace(/<p>(<pre>[\s\S]*?<\/pre>)<\/p>/g, '$1');
}
function renderChat() {
  const r = route();
  const q = ['Plan my session today', ...(r.name === 'path' ? ['Quiz me on this path'] : []), 'Summarize my learnings this week', 'Make tasks easier'];
  const el = $('#chat');
  const keep = $('.msgs', el)?.scrollTop, atBottom = !$('.msgs', el) || $('.msgs', el).scrollHeight - $('.msgs', el).scrollTop - $('.msgs', el).clientHeight < 60;
  const draft = $('#chat-in', el)?.value || '';
  el.innerHTML = `<div class="chat-head"><b style="flex:1">✦ Claude</b><button class="btn sm" data-act="chat-new">New chat</button><button class="icon-btn" data-act="toggle-chat">✕</button></div>
  <div class="msgs">${msgs.map((m) => `<div class="msg ${m.role}">${m.role === 'user' ? esc(m.text).replace(/\n/g, '<br>') : (m.tools || []).map((t) => `<span class="tool">${esc(t)}</span>`).join('') + (m.text ? mdRender(m.text) : '<span class="dots muted">thinking</span>')}</div>`).join('') || '<div class="muted small" style="margin:auto;text-align:center">Ask Claude to build paths, split tasks, quiz you…<br>It edits your markdown files directly.</div>'}</div>
  <div class="quick">${q.map((x) => `<button class="chip" data-act="quick" data-q="${esc(x)}" style="cursor:pointer">${esc(x)}</button>`).join('')}</div>
  <div class="chat-in"><div class="row"><textarea id="chat-in" rows="2" placeholder="Message Claude…  (Enter to send)">${esc(draft)}</textarea>${busy ? '<button class="btn" data-act="chat-stop">■ Stop</button>' : '<button class="btn primary" data-act="chat-send">Send</button>'}</div><div class="muted small" style="margin-top:6px">Uses your Claude Code login — no API key.</div></div>`;
  const m = $('.msgs', el);
  if (m) m.scrollTop = atBottom ? m.scrollHeight : keep;
}
function setChat(open) { $('#chat').classList.toggle('closed', !open); if (open) { renderChat(); setTimeout(() => $('#chat-in')?.focus(), 30); } }
const chatOpen = () => !$('#chat').classList.contains('closed');
async function sendChat(text) {
  text = (text || '').trim();
  if (!text || busy) return;
  setChat(true);
  const r = route();
  msgs.push({ role: 'user', text });
  const reply = { role: 'claude', text: '', tools: [] };
  msgs.push(reply); busy = true; renderChat();
  ctrl = new AbortController();
  try {
    const res = await fetch('/api/chat', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ message: text, context: r.name === 'path' ? { slug: r.slug } : {} }), signal: ctrl.signal });
    const rd = res.body.getReader(), dec = new TextDecoder();
    let buf = '';
    for (;;) {
      const { done, value } = await rd.read();
      if (done) break;
      buf += dec.decode(value, { stream: true });
      let i;
      while ((i = buf.indexOf('\n\n')) >= 0) {
        const chunk = buf.slice(0, i); buf = buf.slice(i + 2);
        for (const ln of chunk.split('\n')) {
          if (!ln.startsWith('data:')) continue;
          let ev; try { ev = JSON.parse(ln.slice(5)); } catch { continue; }
          if (ev.t === 'text') reply.text += ev.v;
          else if (ev.t === 'tool') reply.tools.push(`${ev.name}${ev.detail ? ' · ' + ev.detail : ''}`);
          else if (ev.t === 'error') reply.text += `\n\n⚠️ ${ev.v}`;
        }
        renderChat();
      }
    }
  } catch (e) { if (e.name !== 'AbortError') reply.text += `\n\n⚠️ ${e.message}`; }
  busy = false; ctrl = null; saveChat(); renderChat();
  await refresh().catch(() => {});
}

// ---------- events ----------
document.addEventListener('click', async (e) => {
  const el = e.target.closest('[data-act]');
  if (!el) return;
  const d = el.dataset, a = d.act;
  if (a === 'detach') e.preventDefault();
  try {
    if (a === 'toggle') { e.stopPropagation(); const p = pathBySlug(d.slug), t = p.modules.flatMap((m) => m.tasks).find((x) => x.id === d.id); await act('/api/task', { slug: d.slug, id: d.id, action: 'status', value: t.status === 'done' ? 'todo' : 'done' }); }
    else if (a === 'status') await act('/api/task', { slug: d.slug, id: d.id, action: 'status', value: d.status });
    else if (a === 'theme') applyTheme(document.documentElement.dataset.theme === 'dark' ? 'light' : 'dark');
    else if (a === 'new-path') newPathModal();
    else if (a === 'toggle-chat') setChat(!chatOpen());
    else if (a === 'collapse') { if (e.target.closest('button')) return; ui.closed.has(d.key) ? ui.closed.delete(d.key) : ui.closed.add(d.key); renderView(); }
    else if (a === 'edit') { e.stopPropagation(); ui.editing = ui.editing === d.ed ? null : d.ed; if (d.ed.startsWith('mnote')) ui.closed.delete(route().slug + d.ed.slice(6)); renderView(); }
    else if (a === 'cancel-ed') { ui.editing = null; renderView(); }
    else if (a === 'save-ed') await saveEditor($('[data-editor]'));
    else if (a === 'del-note') await act('/api/note/delete', { slug: route().slug, line: Number(d.line) });
    else if (a === 'del-task') { if (await confirmModal('Delete this task (and its subtasks/notes)?')) await act('/api/task', { slug: d.slug, id: d.id, action: 'delete' }); }
    else if (a === 'pomo-task') await startPomoOn(d.slug, d.id);
    else if (a === 'breakdown') {
      const p = pathBySlug(d.slug), t = p.modules.flatMap((m) => m.tasks).find((x) => x.id === d.id);
      sendChat(`Break down the task "${t.title}" in paths/${d.slug}.md into 3–6 small subtasks (5–20 min each, tagged and estimated). Add them as indented subtasks under it.`);
    }
    else if (a === 'extend') sendChat(`Extend the path in paths/${d.slug}.md: add 1–2 further modules that continue naturally from where it ends, following CLAUDE.md exactly. Keep tasks small (5–25 min) with ~Nm and #easy/#short/#deep tags. Reply with a short summary.`);
    else if (a === 'raw') { const { text } = await api('/api/raw?slug=' + encodeURIComponent(d.slug)); modal(`<h2>Raw markdown · ${esc(d.slug)}.md</h2><textarea id="raw-ta" class="mono" spellcheck="false">${esc(text)}</textarea><div class="row" style="justify-content:flex-end;margin-top:12px"><button class="btn" data-act="close-modal">Cancel</button><button class="btn primary" data-act="raw-save" data-slug="${esc(d.slug)}">Save</button></div>`, true); }
    else if (a === 'raw-save') { await api('/api/raw', { slug: d.slug, text: $('#raw-ta').value }, 'PUT'); closeModal(); toast('Saved'); await refresh(); }
    else if (a === 'close-modal') closeModal();
    else if (a === 'del-path') { if (await confirmModal(`Delete path "${pathBySlug(d.slug).title}"? It stays recoverable from the data folder's git history.`)) { await api('/api/path/delete', { slug: d.slug }); nav('#/'); await refresh(); } }
    else if (a === 'map-node') { ui.panelMod = d.mod; renderView(); }
    else if (a === 'close-panel') { ui.panelMod = null; renderView(); }
    else if (a === 'add-learning') await addLearning();
    else if (a === 'save-settings') {
      await api('/api/settings', { dailyGoalXp: +$('#s-goal').value, pomoWork: +$('#s-work').value, pomoBreak: +$('#s-break').value, pomoLong: +$('#s-long').value, model: $('#s-model').value.trim() || 'sonnet', autoCommit: $('#s-commit').checked });
      toast('Settings saved'); T.left = 0; saveT(); await refresh();
    }
    else if (a === 'np-blank') { const title = $('#np-title').value.trim(); if (!title) return toast('Give it a title', 'err'); const { slug } = await api('/api/path', { title, goal: $('#np-goal').value, why: $('#np-why').value }); closeModal(); await refresh(); nav(`#/path/${slug}`); }
    else if (a === 'np-gen') {
      const topic = $('#g-topic').value.trim(); if (!topic) return toast('Enter a topic', 'err');
      const msg = `Create a new learning path file in paths/ for: ${topic}. My level: ${$('#g-level').value}. Time available: ${$('#g-time').value}/day. Target: ${$('#g-date').value || 'none'}. Style: ${$('#g-style').value || 'no preference'}. Follow CLAUDE.md exactly: 4–8 modules, small tasks (5–25 min) with ~Nm and #easy/#short/#deep tags, real free resources as links, first module = very easy wins. Reply with a 3-line summary when done.`;
      closeModal();
      const before = new Set(S.paths.map((p) => p.slug));
      await sendChat(msg);
      const fresh = S.paths.filter((p) => !before.has(p.slug));
      if (fresh.length) nav(`#/path/${fresh[fresh.length - 1].slug}`);
    }
    else if (a === 't-toggle') tToggle();
    else if (a === 't-skip') { if (T.mode === 'work') setMode(nextAfterWork(), false); else setMode('work', false); }
    else if (a === 't-reset') { T.left = 0; T.running = false; saveT(); renderTimer(); }
    else if (a === 'detach') { T.task = null; saveT(); renderTimer(); }
    else if (a === 'chat-new') { if (busy) ctrl?.abort(); await api('/api/chat/reset', {}); msgs = []; saveChat(); renderChat(); }
    else if (a === 'chat-send') { const i = $('#chat-in'); const v = i.value; i.value = ''; sendChat(v); }
    else if (a === 'chat-stop') { await api('/api/chat/stop', {}); }
    else if (a === 'quick') sendChat(d.q + (route().name === 'path' ? ` (path: ${route().slug})` : ''));
  } catch (err) { console.error(err); }
});

async function saveEditor(el) {
  if (!el) return;
  const v = el.value.trim(), d = el.dataset;
  if (!v) { ui.editing = null; return renderView(); }
  ui.editing = null; el.value = '';
  if (d.save === 'note') await act('/api/task', { slug: d.slug, id: d.id, action: 'note', value: v });
  else if (d.save === 'subtask') await act('/api/task', { slug: d.slug, id: d.id, action: 'subtask', value: v });
  else if (d.save === 'mnote') await act('/api/module', { slug: d.slug, moduleId: d.id, action: 'note', value: v });
}
async function addLearning() {
  const i = $('#learn-in'), v = i.value.trim();
  if (!v) return;
  i.value = '';
  await act('/api/learning', { text: v, path: $('#learn-path').value || undefined });
  toast('Learning logged 💡');
  $('#learn-in')?.focus();
}

document.addEventListener('keydown', async (e) => {
  const t = e.target, typing = /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName);
  if (e.key === 'Escape') { if ($('#modal-root').firstChild) closeModal(); else if (ui.editing) { ui.editing = null; renderView(); } return; }
  if (typing) {
    if (t.dataset.editor !== undefined && ((e.key === 'Enter' && (e.metaKey || e.ctrlKey)) || (e.key === 'Enter' && t.tagName === 'INPUT'))) { e.preventDefault(); return saveEditor(t); }
    if (t.dataset.addtask !== undefined && e.key === 'Enter' && t.value.trim()) { const v = t.value.trim(); t.value = ''; return act('/api/module', { slug: t.dataset.slug, moduleId: t.dataset.addtask, action: 'task', value: v }); }
    if (t.dataset.addmod !== undefined && e.key === 'Enter' && t.value.trim()) { const v = t.value.trim(); t.value = ''; return act('/api/module', { slug: t.dataset.addmod, action: 'add', value: v }); }
    if (t.id === 'learn-in' && e.key === 'Enter') return addLearning();
    if (t.id === 'chat-in' && e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); const v = t.value; t.value = ''; return sendChat(v); }
    if (t.id === 'np-title' && e.key === 'Enter') return $('[data-act=np-blank]').click();
    return;
  }
  if (e.metaKey || e.ctrlKey || e.altKey) return;
  if (e.key === 'n') { e.preventDefault(); newPathModal(); }
  else if (e.key === 'c') setChat(!chatOpen());
  else if (e.key === ' ') { e.preventDefault(); tToggle(); }
  else if (e.key === '/' && route().name === 'learnings') { e.preventDefault(); $('#learn-in')?.focus(); }
});
document.addEventListener('input', (e) => {
  if (e.target.id === 'learn-q') { ui.learnQ = e.target.value; const pos = e.target.selectionStart; renderView(); const q = $('#learn-q'); q.focus(); q.setSelectionRange(pos, pos); }
});
document.addEventListener('change', (e) => { if (e.target.id === 'learn-filter') { ui.learnFilter = e.target.value; renderView(); } });
document.addEventListener('focusout', () => setTimeout(() => { if (ui.pendingRender && !document.activeElement?.value) renderView(); }, 50));

// drag & drop (board)
let dragId = null;
document.addEventListener('dragstart', (e) => { const c = e.target.closest?.('[data-drag]'); if (!c) return; dragId = c.dataset.drag; c.classList.add('drag'); e.dataTransfer.effectAllowed = 'move'; e.dataTransfer.setData('text/plain', dragId); });
document.addEventListener('dragend', (e) => { e.target.classList?.remove('drag'); document.querySelectorAll('.col.over').forEach((c) => c.classList.remove('over')); });
document.addEventListener('dragover', (e) => { const c = e.target.closest?.('[data-col]'); if (c && dragId) { e.preventDefault(); document.querySelectorAll('.col.over').forEach((x) => x !== c && x.classList.remove('over')); c.classList.add('over'); } });
document.addEventListener('drop', async (e) => {
  const c = e.target.closest?.('[data-col]'); if (!c || !dragId) return;
  e.preventDefault(); c.classList.remove('over');
  const id = dragId; dragId = null;
  const t = pathBySlug(c.dataset.slug).modules.flatMap((m) => m.tasks).find((x) => x.id === id);
  if (t && t.status !== c.dataset.col) await act('/api/task', { slug: c.dataset.slug, id, action: 'status', value: c.dataset.col });
});

window.addEventListener('hashchange', () => { ui.editing = null; ui.panelMod = null; renderAll(); if (chatOpen()) renderChat(); $('#view').scrollTop = 0; });

// ---------- boot ----------
let rt = null;
function connectEvents() {
  const es = new EventSource('/api/events');
  es.addEventListener('change', () => { clearTimeout(rt); rt = setTimeout(() => refresh().catch(() => {}), 200); });
  es.addEventListener('claude', (ev) => { try { const b = JSON.parse(ev.data).busy; if (!b) clearTimeout(rt), (rt = setTimeout(() => refresh().catch(() => {}), 200)); } catch {} });
}
applyTheme(document.documentElement.dataset.theme || 'dark');
await refresh();
renderTimer();
if (msgs.length) renderChat();
connectEvents();
