// Waypoint frontend — vanilla ES module, no deps.
// Running inside the Waypoint Mac app (WKWebView bridge)?
const NATIVE = !!window.webkit?.messageHandlers?.waypoint;
if (NATIVE) document.documentElement.classList.add('native');
const post = (o) => { try { window.webkit.messageHandlers.waypoint.postMessage(o); } catch {} };
import { mountGraph } from './graph.js';
const $ = (s, r = document) => r.querySelector(s);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const ls = {
  get: (k, d) => { try { const v = localStorage.getItem(k); return v == null ? d : JSON.parse(v); } catch { return d; } },
  set: (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch {} },
};

let S = null; // server state
const ui = { allBadges: false, closed: new Set(), editing: null, panelMod: null, pendingRender: false, learnFilter: '', learnQ: '', lpath: undefined, lmore: false, draft: '', editL: null, editPath: undefined, flash: false };

// ---------- api / toast / fx ----------
async function api(url, body, method) {
  let r;
  try {
    r = await fetch(url, { method: method || (body === undefined ? 'GET' : 'POST'), headers: { 'content-type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) });
  } catch (e) {
    setOffline(true);
    e.offline = true;
    throw e;
  }
  const j = await r.json().catch(() => ({}));
  if (!r.ok) { toast(j.error || 'Request failed', 'err'); throw new Error(j.error || r.status); }
  return j;
}
// Shown for as long as the server can't be reached.
function setOffline(on) {
  const el = $('#offline');
  el.hidden = !on;
  el.textContent = on ? `Can't reach Waypoint's server, so changes aren't being saved. ${NATIVE ? 'Quit and reopen Waypoint.' : 'Start it again with "npm start"; this page reconnects by itself.'}` : '';
}
function toast(msg, kind = '', ms = 3200, action = null) {
  const el = document.createElement('div');
  el.className = 'toast ' + kind;
  const sp = document.createElement('span'); sp.textContent = msg; el.append(sp);
  if (action) {
    const b = document.createElement('button');
    b.className = 'toast-act'; b.textContent = action.label;
    b.addEventListener('click', () => { el.remove(); action.fn(); });
    el.append(b);
  }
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
  // Self-heal: let go of a timer task that is finished or no longer exists
  // (it may have been ticked or deleted outside the app, e.g. by Claude).
  if (T?.task) {
    const tt = pathBySlug(T.task.slug)?.modules.flatMap((m) => m.tasks).find((x) => x.id === T.task.id);
    if (!tt || tt.status === 'done') { T.task = null; saveT(); }
  }
  if (prev) {
    const d = S.stats.totalXp - prev.stats.totalXp;
    if (d > 0) xpPop(d);
    if (S.stats.level > prev.stats.level) toast(`Level up. You're now level ${S.stats.level}, ${S.stats.title}`, 'good', 5000);
    const had = new Set(prev.stats.badges.filter((b) => b.got).map((b) => b.id));
    for (const b of S.stats.badges) if (b.got && !had.has(b.id)) toast(`Badge earned: ${b.name}`, 'good', 5000);
  }
  renderAll();
}
const act = async (url, body) => { await api(url, body); await refresh(); };
// Delete, then offer Undo when the server returns a token.
async function delUndo(url, body, msg, after) {
  const r = await api(url, body);
  await refresh();
  if (after) after();
  if (!r?.undo) return;
  toast(msg, '', 8000, { label: 'Undo', fn: async () => {
    try { const u = await api('/api/undo', { id: r.undo }); await refresh(); if (u?.slug && url === '/api/path/delete') nav(`#/path/${u.slug}`); toast('Restored'); } catch {}
  } });
}

// ---------- theme ----------
function applyTheme(t) {
  document.documentElement.dataset.theme = t;
  localStorage.setItem('wp-theme', t);
  const b = $('#theme-btn'), tip = t === 'dark' ? 'Switch to light theme' : 'Switch to dark theme';
  b.innerHTML = icon(t === 'dark' ? 'sun' : 'moon'); b.title = tip; b.setAttribute('aria-label', tip);
  if (NATIVE) post({ type: 'theme', theme: t });
}

// ---------- sidebar ----------
function setRail(on) {
  ls.set('wp-rail', on);
  $('#app').classList.toggle('rail', on);
  const b = $('#side-toggle'), tip = on ? 'Expand sidebar ([)' : 'Collapse sidebar ([)';
  b.innerHTML = icon('panel'); b.title = tip; b.setAttribute('aria-label', tip); b.setAttribute('aria-expanded', !on);
}

// ---------- motion ----------
const still = () => matchMedia('(prefers-reduced-motion: reduce)').matches;
const EASE = 'cubic-bezier(.2,.7,.2,1)';
const rectOf = (s) => $(s)?.getBoundingClientRect();
// Slide the highlight (a pseudo-element) from where the old active item was to the new one.
function glide(from, sel, pseudo, flat) {
  const el = $(sel);
  if (!from?.width || !el || still()) return;
  const to = el.getBoundingClientRect(), dx = from.left - to.left, dy = flat ? 0 : from.top - to.top, sx = from.width / to.width;
  if (Math.abs(dx) < 1 && Math.abs(dy) < 1) return;
  el.animate([{ transform: `translate(${dx}px,${dy}px) scaleX(${sx})` }, { transform: 'none' }], { duration: 240, easing: EASE, pseudoElement: pseudo });
}
// Fade new content in when you navigate, but not when the same screen just refreshes.
let shownPage = null, shownTab = null, animT = null;
function enter(r) {
  const page = `${r.name}/${r.slug || ''}`, tab = r.view || r.tab || '';
  const kind = page !== shownPage ? 'anim-page' : tab !== shownTab ? 'anim-tab' : null;
  shownPage = page; shownTab = tab;
  if (!kind) return;
  const v = $('#view');
  v.classList.remove('anim-page', 'anim-tab'); void v.offsetWidth; v.classList.add(kind);
  clearTimeout(animT); animT = setTimeout(() => v.classList.remove(kind), 320);
}
function switchTheme(t) {
  const go = () => { applyTheme(t); if (route().name === 'settings') renderView(); };
  if (document.startViewTransition && !still()) document.startViewTransition(go); else go();
}
function toggleModule(head, key) {
  const sec = head.closest('.module'), body = sec.querySelector('.mbody');
  const open = ui.closed.has(key);
  open ? ui.closed.delete(key) : ui.closed.add(key);
  const from = sec.classList.contains('closed') ? 0 : body.offsetHeight;
  body.getAnimations().forEach((a) => a.cancel());
  sec.classList.remove('closed', 'closing');
  if (still()) { sec.classList.toggle('closed', !open); return; }
  if (!open) sec.classList.add('closing'); // turns the chevron while the body is still shrinking
  const to = open ? body.scrollHeight : 0;
  body.style.overflow = 'hidden';
  body.animate([{ height: `${from}px`, opacity: from ? 1 : 0 }, { height: `${to}px`, opacity: to ? 1 : 0 }], { duration: 220, easing: EASE });
  // Settle on a timer, not on the animation's finish event, which can arrive after a newer click has taken over.
  clearTimeout(body.settle);
  body.settle = setTimeout(() => { body.getAnimations().forEach((a) => a.cancel()); body.style.overflow = ''; sec.classList.remove('closing'); sec.classList.toggle('closed', !open); }, 220);
}

// ---------- helpers ----------
const route = () => {
  const h = location.hash.replace(/^#\/?/, '').split('/').filter(Boolean);
  if (h[0] === 'path') return { name: 'path', slug: h[1], view: ['list', 'map', 'board', 'graph'].includes(h[2]) ? h[2] : 'list' };
  if (h[0] === 'settings') return { name: 'settings', tab: h[1] };
  return { name: h[0] || 'dashboard' };
};
const nav = (h) => { location.hash = h; };
const pathBySlug = (s) => S.paths.find((p) => p.slug === s);
const pct = (x) => Math.round(x * 100);
const ICONS = {
  play: '<path d="M5 3.5v9l7.5-4.5z"/>',
  pause: '<path d="M5.5 3.5v9M10.5 3.5v9"/>',
  skip: '<path d="M3.5 3.5v9l6-4.5zM12.5 3.5v9"/>',
  reset: '<path d="M3 8a5 5 0 1 0 1.6-3.7M3 2.5v3h3"/>',
  close: '<path d="M4 4l8 8M12 4l-8 8"/>',
  plus: '<path d="M8 3.5v9M3.5 8h9"/>',
  chevron: '<path d="M4 6l4 4 4-4"/>',
  check: '<path d="M3.5 8.5l3 3 6-7"/>',
  trash: '<path d="M3 4.5h10M6.5 4.5V3h3v1.5M4.5 4.5l.6 8h5.8l.6-8"/>',
  pencil: '<path d="M10.5 3l2.5 2.5L5.5 13H3v-2.5z"/>',
  expand: '<path d="M9.5 2.5h4v4M6.5 13.5h-4v-4M13.5 2.5L9 7M2.5 13.5L7 9"/>',
  collapse: '<path d="M13 6.5H9.5V3M3 9.5h3.5V13M9.5 6.5L14 2M6.5 9.5L2 14"/>',
  history: '<path d="M2.5 8a5.5 5.5 0 1 0 1.7-4M2.5 2.5v3h3M8 5v3.2l2 1.3"/>',
  today: '<path d="M2.5 7.5L8 3l5.5 4.5M4 6.5V13h8V6.5M6.8 13V9.8h2.4V13"/>',
  graph: '<circle cx="4" cy="4" r="1.8"/><circle cx="12" cy="6.5" r="1.8"/><circle cx="6" cy="12" r="1.8"/><path d="M5.7 4.5l4.6 1.5M4.5 5.7l1 4.6M10.7 7.8l-3.4 3"/>',
  book: '<path d="M8 4C6.5 2.9 4.5 2.8 2.5 3.2v9c2-.4 4-.3 5.5.8 1.500-1.100 3.500-1.200 5.500-.8v-9C11.500 2.800 9.500 2.900 8 4zM8 4v9"/>',
  sliders: '<path d="M2.5 4.5h6M11.5 4.5h2M2.5 11.5h2M7.5 11.5h6"/><circle cx="10" cy="4.5" r="1.5"/><circle cx="6" cy="11.5" r="1.5"/>',
  sun: '<circle cx="8" cy="8" r="3"/><path d="M8 1.5V3M8 13v1.5M1.500 8H3M13 8h1.500M3.400 3.400l1.100 1.100M11.500 11.500l1.100 1.100M12.600 3.400l-1.100 1.100M4.500 11.500l-1.100 1.100"/>',
  moon: '<path d="M13 9.500A5.500 5.500 0 0 1 6.500 3a5.500 5.500 0 1 0 6.500 6.500z"/>',
  panel: '<rect x="2" y="3" width="12" height="10" rx="1.500"/><path d="M6 3v10"/>',
  minus: '<path d="M3.500 8h9"/>',
  sparkle: '<path d="M8 2.5l1.3 3.7 3.7 1.3-3.7 1.3L8 12.5 6.7 8.8 3 7.5l3.7-1.3z"/>',
};
const icon = (n, s = 16) => `<svg class="ic" width="${s}" height="${s}" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${ICONS[n]}</svg>`;
const ib = (n, title, attrs = '') => `<button class="icon-btn" title="${esc(title)}" aria-label="${esc(title)}" ${attrs}>${icon(n)}</button>`;
const plain = (s) => String(s ?? '').replace(/`/g, '');
const titleHtml = (s) => esc(s).replace(/`([^`]+)`/g, '<code class="tc">$1</code>');
const SIZES = ['easy', 'short', 'deep'];
function metaHtml(t) {
  const parts = [];
  if (t.est) parts.push(`${t.est} min`);
  for (const g of t.tags) parts.push(SIZES.includes(g) ? `<span class="sz"><i class="dot ${g}"></i>${g}</span>` : esc('#' + g));
  if (t.pomos) parts.push(`${t.pomos} pomodoro${t.pomos === 1 ? '' : 's'}`);
  return parts.length ? `<span class="meta">${parts.join(' · ')}</span>` : '';
}
const linksHtml = (t) => (t.links || []).map((l) => `<a class="lnk" href="${esc(l.url)}" target="_blank" rel="noopener">${esc(l.label)}</a>`).join(' ');
const fmtDate = (d) => new Date(d + 'T12:00:00').toLocaleDateString(undefined, { weekday: 'long', month: 'long', day: 'numeric' });

// ---------- shell render ----------
function renderAll() {
  renderSide();
  const a = document.activeElement;
  if (a && /^(INPUT|TEXTAREA)$/.test(a.tagName) && !/^(checkbox|radio|button|submit)$/.test(a.type) && a.value && $('#view').contains(a)) { ui.pendingRender = true; return; }
  renderView();
}
const ring = (p) => `<svg class="ring" width="16" height="16" viewBox="0 0 16 16" aria-hidden="true"><circle cx="8" cy="8" r="6"/>${p > 0 ? `<circle class="on" cx="8" cy="8" r="6" pathLength="100" stroke-dasharray="${p} 100"/>` : ''}</svg>`;
function renderSide() {
  const r = route(), due = dueLearnings(Infinity).length, from = rectOf('#sidebar .side-link.on');
  const links = [['', 'Today', 'dashboard', 'today'], ['graph', 'Graph', 'graph', 'graph'], ['learnings', 'Learnings', 'learnings', 'book']];
  $('#nav').innerHTML = links.map(([h, n, k, ic]) => {
    const count = k === 'learnings' && due ? due : 0;
    return `<a class="side-link ${r.name === k ? 'on' : ''}" href="#/${h}" title="${n}${count ? ` · ${count} to review` : ''}" ${r.name === k ? 'aria-current="page"' : ''}>${icon(ic)}<span class="txt">${n}</span>${count ? `<span class="count">${count}</span>` : ''}</a>`;
  }).join('');
  $('#side-paths').innerHTML = S.paths.map((p) => {
    const n = pct(p.progress);
    return `<a class="side-link sp ${r.slug === p.slug ? 'on' : ''}" href="#/path/${esc(p.slug)}" title="${esc(p.title)} · ${n}%">${ring(n)}<span class="txt">${esc(p.title)}</span><span class="pc">${n}%</span></a>`;
  }).join('') || '<div class="dim side-none">No paths yet</div>';
  const s = S.stats, lp = s.span > 0 ? Math.min(100, Math.round((s.into / s.span) * 100)) : 0;
  $('#side-level').innerHTML = `<a class="lv" href="#/settings/progress" title="Level ${s.level} · ${esc(s.title)} · ${s.streak}-day streak">
    <span class="lv-num">${s.level}</span><span class="lv-body"><span class="lv-top"><b>${esc(s.title)}</b><span>${s.streak}-day streak</span></span><span class="bar"><i style="width:${lp}%"></i></span></span></a>`;
  const st = $('#side-settings');
  st.className = `side-link ${r.name === 'settings' ? 'on' : ''}`; st.title = 'Settings';
  st.innerHTML = `${icon('sliders')}<span class="txt">Settings</span>`;
  glide(from, '#sidebar .side-link.on', '::before');
}
function renderView() {
  ui.pendingRender = false;
  const r = route(), v = $('#view');
  if (r.name === 'path' && r.slug) ls.set('wp-last-path', r.slug);
  const tabFrom = rectOf('#view .tabs a.on'), snavFrom = rectOf('#view .snav a.on');
  const top = v.scrollTop, focusId = r.name === 'settings' && v.contains(document.activeElement) ? document.activeElement.id : '';
  if (r.name === 'path') v.innerHTML = pathPage(r);
  else if (r.name === 'learnings') v.innerHTML = learningsPage();
  else if (r.name === 'settings') v.innerHTML = settingsPage(r.tab);
  else if (r.name === 'graph') v.innerHTML = graphPage();
  else v.innerHTML = dashboard();
  v.scrollTop = top;
  enter(r);
  glide(tabFrom, '#view .tabs a.on', '::after', true);
  glide(snavFrom, '#view .snav a.on', '::before');
  if (focusId) document.getElementById(focusId)?.focus({ preventScroll: true });
  const g = v.querySelector('.graph');
  if (g) mountGraph(g, S, { slug: g.dataset.slug || null, selected: ui.graphSel, onSelect: (id) => { ui.graphSel = id; renderGraphPanel(); } });
  if (ui.editing) { const el = v.querySelector('[data-editor]'); if (el) el.focus(); }
  document.title = timerTitle() || 'Waypoint';
}

// ---------- today ----------
function heatmap() {
  const days = S.stats.days, end = new Date(); end.setHours(12);
  // fit as many weeks as the page width allows (12–53)
  const view = document.getElementById('view');
  const avail = Math.min(600, view ? view.clientWidth - 96 : 600);
  const weeks = ls.get('wp-heat-year', false) ? Math.max(12, Math.min(53, Math.floor(avail / 12))) : 12;
  const start = new Date(end); start.setDate(start.getDate() - 7 * (weeks - 1) - end.getDay());
  const cells = [], months = [];
  let lastM = -1;
  for (let d = new Date(start); d <= new Date(end.getTime() + 6 * 864e5); d.setDate(d.getDate() + 1)) {
    if (cells.length % 7 === 0 && d.getMonth() !== lastM) { lastM = d.getMonth(); months.push([cells.length / 7 + 1, d.toLocaleDateString(undefined, { month: 'short' })]); }
    const k = d.toLocaleDateString('en-CA'), x = days[k], fut = d > end;
    const lv = !x ? 0 : x.xp >= 80 ? 4 : x.xp >= 50 ? 3 : x.xp >= 20 ? 2 : 1;
    const tip = x ? `${k}: ${x.xp} XP · ${x.tasks} tasks · ${x.pomos} pomodoros · ${x.minutes}m focus · ${x.learnings} learnings` : `${k}: no activity`;
    cells.push(`<i class="l${lv}${fut ? ' future' : ''}" title="${esc(tip)}"></i>`);
  }
  const w = Math.ceil(cells.length / 7);
  if (months.length > 1 && months[1][0] - months[0][0] < 4) months.shift();
  return `<div class="heat-wrap"><div class="heat-m" style="grid-template-columns:repeat(${w},10px)">${months.map(([c, n]) => `<span style="grid-column:${c}">${n}</span>`).join('')}</div><div class="heat">${cells.join('')}</div></div>`;
}
function qwRow(t) {
  return `<div class="item"><input type="checkbox" class="cb ${t.status === 'doing' ? 'doing' : ''}" data-act="toggle" data-slug="${esc(t.slug)}" data-id="${esc(t.id)}" aria-label="Mark done" ${t.status === 'done' ? 'checked' : ''}>
  <div class="grow"><span class="ttl1">${titleHtml(t.title)}</span></div>
  <span class="where">${esc(t.pathTitle)}</span><span class="acts">${ib('play', 'Start pomodoro', `data-act="pomo-task" data-slug="${esc(t.slug)}" data-id="${esc(t.id)}"`)}</span></div>`;
}
const head = (label, right = '') => `<div class="sec-head"><span class="label">${label}</span>${right}</div>`;
const STARTER = 'how-to-use-waypoint';
function suggestions() {
  const act = {};
  for (const p of S.paths) for (const m of p.modules) for (const t of m.tasks) if (t.doneDate && t.doneDate > (act[p.slug] || '')) act[p.slug] = t.doneDate;
  for (const x of S.sessions || []) if (x.slug && x.date > (act[x.slug] || '')) act[x.slug] = x.date;
  const hasReal = S.paths.some((p) => p.slug !== STARTER);
  const order = S.paths.map((p, i) => [p, i]).sort((a, b) => ((act[b[0].slug] || '') > (act[a[0].slug] || '') ? 1 : (act[b[0].slug] || '') < (act[a[0].slug] || '') ? -1 : a[1] - b[1])).map(([p]) => p);
  const flat = (p) => p.modules.flatMap((m) => m.tasks).map((t) => ({ ...t, slug: p.slug, pathTitle: p.title }));
  const doing = S.paths.flatMap((p) => flat(p).filter((t) => t.status === 'doing'));
  const shown = new Set(doing.map((t) => t.slug + t.id));
  const next = [];
  for (const p of order) {
    if (hasReal && p.slug === STARTER) continue;
    const t = flat(p).find((x) => x.status !== 'done' && x.status !== 'doing' && !shown.has(x.slug + x.id));
    if (t) { next.push(t); shown.add(t.slug + t.id); }
  }
  const quick = [];
  for (const p of order) {
    if (hasReal && p.slug === STARTER) continue;
    for (const t of flat(p)) {
      if (quick.length >= 5) break;
      if (t.status === 'done' || shown.has(t.slug + t.id)) continue;
      if (t.tags.includes('easy') || t.tags.includes('short') || (t.est && t.est <= 15)) { quick.push(t); shown.add(t.slug + t.id); }
    }
  }
  return { doing, next, quick };
}
// ---------- week / review helpers ----------
const ymd = (d) => d.toLocaleDateString('en-CA');
function weekBlock() {
  const days = S.stats.days, now = new Date(); now.setHours(12);
  const mon = new Date(now); mon.setDate(now.getDate() - ((now.getDay() + 6) % 7));
  const wk = [];
  for (let i = 0; i < 7; i++) { const d = new Date(mon); d.setDate(mon.getDate() + i); wk.push({ k: ymd(d), x: days[ymd(d)] || { xp: 0, tasks: 0, minutes: 0, learnings: 0 }, n: d.toLocaleDateString(undefined, { weekday: 'narrow' }) }); }
  const sum = (f) => wk.reduce((a, d) => a + (d.x[f] || 0), 0), max = Math.max(20, ...wk.map((d) => d.x.xp)), today = ymd(now);
  const bars = wk.map((d) => `<div class="wd ${d.k === today ? 'today' : ''} ${d.k > today ? 'fut' : ''}" title="${esc(d.k)}: ${d.x.xp} XP"><div class="wb"><i style="height:${d.x.xp ? Math.max(8, Math.round(d.x.xp / max * 100)) : 3}%"></i></div><span>${d.n}</span></div>`).join('');
  return `<div>${head('This week')}<div class="week">${bars}</div><div class="dim week-line">${sum('tasks')} tasks · ${sum('minutes')} min focus · ${sum('learnings')} learnings</div><button class="btn text sm wk-btn" data-act="weekly">Weekly review with Claude</button></div>`;
}
const STEPS = [1, 3, 7, 14, 30, 60];
const hash = (s) => { let h = 0; for (const c of s) h = (h * 31 + c.charCodeAt(0)) | 0; return (h >>> 0).toString(36); };
const rkey = (l) => `${l.date}|${hash(l.text)}`;
function dueLearnings(limit = 3) {
  const rev = ls.get('wp-reviewed', {}), today = new Date(); today.setHours(12, 0, 0, 0);
  const out = [];
  for (const l of S.learnings) {
    const age = Math.floor((today - new Date(l.date + 'T12:00:00')) / 864e5);
    const step = STEPS.filter((x) => x <= age).pop();
    if (step && step > (rev[rkey(l)] || 0)) out.push({ ...l, step });
  }
  return out.slice(0, limit);
}
function reviewBlock() {
  const due = dueLearnings();
  if (!due.length) return '';
  return `<div class="tsec">${head('Review', '<a class="linkbtn" href="#/learnings">All learnings</a>')}${due.map((l) => `<div class="rv"><div class="rt">${esc(l.text)}</div><div class="rm"><time>${esc(new Date(l.date + 'T12:00:00').toLocaleDateString(undefined, { month: 'short', day: 'numeric' }))}</time><button class="btn text sm" data-act="rv-ok" data-key="${esc(rkey(l))}" data-step="${l.step}">Still clear</button><button class="btn text sm" data-act="rv-quiz" data-text="${esc(l.text)}">Quiz me</button></div></div>`).join('')}</div>`;
}
function nextTask() { const s = suggestions(); return s.doing[0] || s.next[0] || null; }
const workRunning = () => !!(T.running && T.mode === 'work' && T.task);
function upNextBlock(cand) {
  if (workRunning()) {
    const rt = T.task, p = pathBySlug(rt.slug), m = p?.modules.find((x) => x.tasks.some((y) => y.id === rt.id)), full = m?.tasks.find((y) => y.id === rt.id);
    return `<div class="tsec">${head('Up next')}<div class="up"><div class="up-where">${esc([p?.title, m?.title].filter(Boolean).join(' · '))}</div><div class="up-title">${titleHtml(rt.title)}</div>${full ? metaHtml(full) : ''}
    <div class="up-acts"><span class="up-run">Session running · <b class="up-left">${fmt(remaining())}</b> left</span><a class="btn text" href="#/path/${esc(rt.slug)}">Open path</a></div></div></div>`;
  }
  const t = cand.list[cand.i];
  if (!t) return `<div class="tsec">${head('Up next')}<div class="empty">All caught up. <button class="linkbtn" data-act="new-path">Create a path</button></div></div>`;
  const p = pathBySlug(t.slug), m = p?.modules.find((x) => x.tasks.some((y) => y.id === t.id));
  const mins = S.settings?.pomoWork || 25, a = `data-slug="${esc(t.slug)}" data-id="${esc(t.id)}"`;
  return `<div class="tsec">${head('Up next', cand.list.length > 1 ? `<span class="dim">${cand.i + 1} of ${cand.list.length}</span>` : '')}<div class="up"><div class="up-where">${esc([t.pathTitle, m?.title].filter(Boolean).join(' · '))}</div><div class="up-title">${titleHtml(t.title)}</div>${metaHtml(t)}
  <div class="up-acts"><button class="btn primary" data-act="start-up" ${a}>Start ${mins}-min session</button><button class="btn text" data-act="toggle" ${a}>Mark done</button>${cand.list.length > 1 ? '<button class="btn text" data-act="up-skip">Skip</button>' : ''}</div></div></div>`;
}
async function startNext() {
  if (!S || (T.running && T.mode === 'work')) return;
  const t = nextTask();
  if (t) await startPomoOn(t.slug, t.id);
}
function welcome() {
  return `<div class="welcome"><h2>Start with one small step.</h2><p class="muted">Pick something you want to learn. Waypoint turns it into short tasks you can finish in a sitting.</p><div class="row"><button class="btn primary" data-act="welcome-gen">Generate a path with Claude</button><button class="btn" data-act="welcome-tour">Take the 5-minute tour</button></div></div>`;
}
function badgesBlock() {
  const all = ui.allBadges, b = S.stats.badges, got = b.filter((x) => x.got), locked = b.filter((x) => !x.got), nb = locked[0];
  const list = all ? b.map((x) => `<div class="badge ${x.got ? '' : 'locked'}" title="${esc(x.desc)}"><i></i><span>${esc(x.name)}${x.got ? '' : `, ${esc(x.desc)}`}</span></div>`).join('') : '';
  return `<div>${head('Badges', `<span class="dim">${got.length} earned</span>`)}${nb ? `<div class="nb"><span class="muted">Next:</span> ${esc(nb.name)} · <span class="muted">${esc(nb.desc)}</span></div>` : '<div class="nb muted">All badges earned.</div>'}${b.length ? `<button class="linkbtn nb-btn" data-act="all-badges">${all ? 'Fewer' : 'All badges'}</button>` : ''}${all ? `<div style="padding-top:8px">${list}</div>` : ''}</div>`;
}
function dashboard() {
  const s = S.stats, goal = s.dailyGoal || 60, lp = s.span ? s.into / s.span : 0;
  const now = new Date(), td = s.days[now.toLocaleDateString('en-CA')] || { tasks: 0, pomos: 0 };
  const dateStr = `${now.toLocaleDateString('en-GB', { weekday: 'long' })}, ${now.getDate()} ${now.toLocaleDateString('en-GB', { month: 'long' })}`;
  const hr = now.getHours(), greet = hr < 12 ? 'Good morning.' : hr < 18 ? 'Good afternoon.' : 'Good evening.';
  const pl = (n, w) => `${n} ${w}${n === 1 ? '' : 's'}`;
  const sug = suggestions(), list = [...sug.doing, ...sug.next];
  if (ui.upLen !== list.length) { ui.upLen = list.length; ui.upIdx = 0; }
  const i = Math.min(ui.upIdx || 0, Math.max(0, list.length - 1));
  const fresh = s.totalXp === 0 && !(S.sessions || []).length;
  // The welcome box stands in for the Up next card, so that card's task stays in the list below.
  const shown = fresh || workRunning() ? null : list[i];
  const rest = list.filter((t) => t !== shown && !(workRunning() && t.slug === T.task.slug && t.id === T.task.id)).slice(0, 4);
  const year = ls.get('wp-heat-year', false);
  const learn = S.learnings.slice(0, 3), reached = s.todayXp >= goal;
  const summary = td.tasks || td.pomos || s.todayXp ? `${s.todayXp} of ${goal} XP so far. ${pl(td.tasks, 'task')} and ${pl(td.pomos, 'pomodoro')}.` : 'Nothing logged yet today. One small task is enough to keep the streak.';
  const hours = s.focusMinutes < 60 ? `${s.focusMinutes} min` : `${(s.focusMinutes / 60).toFixed(1)} h`;
  const date = (d) => esc(new Date(d + 'T12:00:00').toLocaleDateString(undefined, { month: 'short', day: 'numeric' }));
  return `<div class="page today">
  <div class="today-grid">
  <div class="today-main">
    <header class="greet"><div class="label">${dateStr}</div><h1>${greet}</h1><p class="lede muted">${summary}</p></header>
    <div class="goal"><div class="goal-top"><span class="dim">Daily goal</span>${reached ? '<span class="goal-hit">Goal reached</span>' : `<span class="dim">${s.todayXp} / ${goal} XP</span>`}</div><div class="goal-bar" role="progressbar" aria-valuemin="0" aria-valuemax="${goal}" aria-valuenow="${Math.min(goal, s.todayXp)}"><i style="width:${pct(Math.min(1, s.todayXp / goal))}%"></i></div></div>
    ${fresh ? welcome() : upNextBlock({ list, i })}
    ${rest.length || sug.quick.length ? `<div class="tsec">${rest.length ? `${head(fresh ? 'Up next' : 'Then')}${rest.map(qwRow).join('')}` : ''}${sug.quick.length ? `<div class="quick"><span class="dim">Got 10 minutes?</span>${sug.quick.slice(0, 4).map((t) => `<button class="qchip" data-act="pomo-task" data-slug="${esc(t.slug)}" data-id="${esc(t.id)}" title="Start a pomodoro on this">${titleHtml(t.title)}${t.est ? `<span class="dim"> · ${t.est}m</span>` : ''}</button>`).join('')}</div>` : ''}</div>` : ''}
    ${reviewBlock()}
    <div class="tsec">${head('Activity', `<button class="linkbtn" data-act="heat-toggle">${year ? 'Show 12 weeks' : 'Show year'}</button>`)}${heatmap()}</div>
  </div>
  <aside class="today-rail">
    <div>${head('Progress')}<div class="lvl">Level ${s.level} · ${esc(s.title)}</div><div class="bar thin"><i style="width:${pct(lp)}%"></i></div><div class="dim lvl-sub">${s.into} / ${s.span} XP to level ${s.level + 1}</div>
      <div class="figs"><div><div class="fig">${s.streak}-day streak</div><div class="dim">best ${s.bestStreak}</div></div><div><div class="fig">${hours} focus</div><div class="dim">${pl(s.pomoCount, 'pomodoro')}</div></div></div></div>
    ${weekBlock()}
    <div>${head('Paths', '<a class="linkbtn" href="#/graph">Graph</a>')}${S.paths.map((p) => `<a class="pl" href="#/path/${esc(p.slug)}"><div class="t"><span>${esc(p.title)}</span><span>${pct(p.progress)}%</span></div><div class="bar thin"><i style="width:${pct(p.progress)}%"></i></div></a>`).join('') || '<div class="empty">No paths yet.</div>'}</div>
    <div>${head('Recent learnings', '<a class="linkbtn" href="#/learnings">All learnings</a>')}${learn.map((l) => `<div class="rl"><time>${date(l.date)}</time><div class="rl-t">${esc(l.text)}</div></div>`).join('') || '<div class="empty">Nothing logged yet.</div>'}</div>
    ${badgesBlock()}
  </aside>
  </div></div>`;
}
setInterval(() => { const el = document.querySelector('.up-left'); if (el && S && T.running) el.textContent = fmt(remaining()); }, 1000);

// ---------- path page ----------
function annHtml(slug, notes) {
  return notes.map((n) => `<div class="ann"><span>${esc(n.text)}</span><button title="Delete annotation" aria-label="Delete annotation" data-act="del-note" data-slug="${esc(slug)}" data-line="${n.line}">${icon('close', 12)}</button></div>`).join('');
}
function taskRow(slug, t) {
  const done = t.status === 'done', ed = ui.editing, a = `data-slug="${esc(slug)}" data-id="${esc(t.id)}"`;
  return `<div class="task ${done ? 'done' : ''}" style="margin-left:${t.depth * 24}px">
    <input type="checkbox" class="cb ${t.status === 'doing' ? 'doing' : ''}" data-act="toggle" ${a} ${done ? 'checked' : ''}>
    <div class="tt"><div class="ttl"><span class="name">${titleHtml(t.title)}</span>${t.status === 'doing' ? `<button class="doing-tag" data-act="status" data-status="todo" ${a} title="Click to reset">in progress</button>` : ''}${metaHtml(t)}${linksHtml(t)}</div>
    ${annHtml(slug, t.notes)}
    ${ed === 'note:' + t.id ? `<div class="inline-form"><textarea data-editor rows="2" placeholder="Annotation… (Cmd/Ctrl+Enter to save)" data-save="note" ${a}></textarea><div class="row"><button class="btn sm primary" data-act="save-ed">Save</button><button class="btn sm text" data-act="cancel-ed">Cancel</button></div></div>` : ''}
    ${ed === 'sub:' + t.id ? `<div class="inline-form"><input data-editor placeholder="Subtask title, e.g. Read intro ~5m #easy" data-save="subtask" ${a}><div class="row"><button class="btn sm primary" data-act="save-ed">Add</button><button class="btn sm text" data-act="cancel-ed">Cancel</button></div></div>` : ''}
    </div>
    <div class="acts">
      ${ib('play', 'Start pomodoro', `data-act="pomo-task" ${a}`)}${ib('pencil', 'Add annotation', `data-act="edit" data-ed="note:${esc(t.id)}"`)}${ib('plus', 'Add subtask', `data-act="edit" data-ed="sub:${esc(t.id)}"`)}${ib('sparkle', 'Break down with Claude', `data-act="breakdown" ${a}`)}${ib('trash', 'Delete', `data-act="del-task" ${a}`)}
    </div></div>`;
}
function listView(p) {
  return p.modules.map((m) => `<section class="module ${ui.closed.has(p.slug + m.id) ? 'closed' : ''}">
    <div class="mhead" data-act="collapse" data-key="${esc(p.slug + m.id)}"><h3>${esc(m.title)}</h3>${ib('pencil', 'Add module annotation', `data-act="edit" data-ed="mnote:${esc(m.id)}"`)}<span class="cnt">${m.done}/${m.total}</span><span class="chev">${icon('chevron')}</span></div>
    <div class="mbody">${annHtml(p.slug, m.notes)}
    ${ui.editing === 'mnote:' + m.id ? `<div class="inline-form"><textarea data-editor rows="2" placeholder="Module annotation… (Cmd/Ctrl+Enter)" data-save="mnote" data-slug="${esc(p.slug)}" data-id="${esc(m.id)}"></textarea><div class="row"><button class="btn sm primary" data-act="save-ed">Save</button><button class="btn sm text" data-act="cancel-ed">Cancel</button></div></div>` : ''}
    ${m.tasks.map((t) => taskRow(p.slug, t)).join('')}
    <div class="addrow"><input placeholder="Add a task…" title="e.g. Read chapter 2 ~15m #short" data-addtask="${esc(m.id)}" data-slug="${esc(p.slug)}"></div></div></section>`).join('')
    + `<div class="addrow addmod"><input placeholder="Add module…" data-addmod="${esc(p.slug)}"></div>`;
}
function boardCard(p, m, t) {
  return `<div class="card-task" draggable="true" data-drag="${esc(t.id)}" data-slug="${esc(p.slug)}"><div class="mod">${esc(m.title)}</div>
  <div class="ct"><div>${titleHtml(t.title)}</div><div class="acts">${ib('play', 'Start pomodoro', `data-act="pomo-task" data-slug="${esc(p.slug)}" data-id="${esc(t.id)}"`)}</div></div>${metaHtml(t)}</div>`;
}
function boardView(p) {
  const cols = [['todo', 'Todo'], ['doing', 'Doing'], ['done', 'Done']];
  const all = p.modules.flatMap((m) => m.tasks.map((t) => [m, t]));
  return `<div class="board">${cols.map(([k, n]) => { const items = all.filter(([, t]) => t.status === k); return `<div class="col" data-col="${k}" data-slug="${esc(p.slug)}"><h3><span>${n}</span><span>${items.length}</span></h3>${items.map(([m, t]) => boardCard(p, m, t)).join('')}</div>`; }).join('')}</div>`;
}
function mapView(p) {
  const n = p.modules.length, W = 460, step = 112, top = 44, fy = top + n * step, H = fy + 90;
  const pos = p.modules.map((_, i) => [i % 2 ? 340 : 120, top + i * step]);
  const isDone = (m) => m.total > 0 && m.done === m.total;
  const cur = p.modules.findIndex((m) => m.done < m.total || m.total === 0);
  const seg = (x0, y0, x1, y1, solid) => `<path d="M${x0} ${y0} C${x0} ${(y0 + y1) / 2}, ${x1} ${(y0 + y1) / 2}, ${x1} ${y1}" fill="none" stroke="var(--rule-strong)" stroke-width="1.5" ${solid ? '' : 'stroke-dasharray="4 4"'}/>`;
  let lines = '';
  for (let i = 1; i < n; i++) lines += seg(pos[i - 1][0], pos[i - 1][1], pos[i][0], pos[i][1], isDone(p.modules[i - 1]) && isDone(p.modules[i]));
  if (n) lines += seg(pos[n - 1][0], pos[n - 1][1], W / 2, fy, p.modules.every(isDone));
  const nodes = p.modules.map((m, i) => {
    const [x, y] = pos[i], done = isDone(m), cls = done ? 'done' : i === cur ? 'cur' : 'future', side = x < W / 2 ? 1 : -1, anchor = side > 0 ? 'start' : 'end';
    const title = m.title.replace(/^\d+\.\s*/, ''), tx = x + side * 24;
    const circle = done ? `<circle cx="${x}" cy="${y}" r="11" fill="var(--accent)"/><path d="M${x - 4.5} ${y + .5}l3 3 6-6.5" fill="none" stroke="var(--on-accent)" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/>`
      : cls === 'cur' ? `<circle cx="${x}" cy="${y}" r="10" fill="var(--paper)" stroke="var(--accent)" stroke-width="2"/>`
      : `<circle cx="${x}" cy="${y}" r="10.25" fill="var(--paper)" stroke="var(--rule-strong)" stroke-width="1.5"/>`;
    return `<g class="node ${cls}" data-act="map-node" data-mod="${esc(m.id)}"><circle cx="${x}" cy="${y}" r="18" fill="transparent"/>${circle}
      <text class="rm-title" x="${tx}" y="${y - 1}" text-anchor="${anchor}">${i + 1}  ${esc(title.length > 32 ? title.slice(0, 31) + '…' : title)}</text>
      <text class="rm-sub" x="${tx}" y="${y + 16}" text-anchor="${anchor}">${m.done} of ${m.total}</text></g>`;
  }).join('');
  const flag = `<g transform="translate(${W / 2 - 7} ${fy - 11})"><path d="M1 0v24" stroke="var(--ink-2)" stroke-width="1.5" stroke-linecap="round"/><rect x="1" y="0" width="12" height="9" fill="var(--accent)"/></g>`;
  const sel = p.modules.find((m) => m.id === ui.panelMod);
  const panel = sel ? `<div class="sidepanel"><div class="ph"><h3>${esc(sel.title)}</h3>${ib('close', 'Close', 'data-act="close-panel"')}</div>${annHtml(p.slug, sel.notes)}<div>${sel.tasks.map((t) => `<div class="item" style="margin-left:${t.depth * 16}px"><input type="checkbox" class="cb" data-act="toggle" data-slug="${esc(p.slug)}" data-id="${esc(t.id)}" ${t.status === 'done' ? 'checked' : ''}><div class="grow ${t.status === 'done' ? 'muted' : ''}">${titleHtml(t.title)}${annHtml(p.slug, t.notes)}</div><span class="acts">${ib('play', 'Start pomodoro', `data-act="pomo-task" data-slug="${esc(p.slug)}" data-id="${esc(t.id)}"`)}</span></div>`).join('')}</div></div>` : `<div class="sidepanel hint">Select a stop on the trail to see its tasks.</div>`;
  return `<div class="roadmap"><svg viewBox="0 0 ${W} ${H}">${lines}${nodes}${flag}
    <text class="rm-goal" x="${W / 2}" y="${fy + 44}" text-anchor="middle">${esc((p.meta.goal || 'Goal').slice(0, 56))}</text></svg>${panel}</div>`;
}
function pathPage(r) {
  const p = pathBySlug(r.slug);
  if (!p) return `<div class="page"><h1>Path not found</h1><a class="more" href="#/">Back to today</a></div>`;
  const base = `#/path/${esc(p.slug)}/`;
  return `<div class="page"><div class="phead"><div style="flex:1;min-width:260px"><h1>${esc(p.title)}</h1><p class="lede">${esc(p.meta.goal || '')}</p></div>
    <div class="acts-r"><button class="btn" data-act="raw" data-slug="${esc(p.slug)}">Edit markdown</button><button class="btn" data-act="extend" data-slug="${esc(p.slug)}">Extend with Claude</button><button class="btn danger" data-act="del-path" data-slug="${esc(p.slug)}">Delete</button></div></div>
    <div class="pprog"><div class="bar big"><i style="width:${pct(p.progress)}%"></i></div><span>${p.done} of ${p.total} · ${pct(p.progress)}%</span></div>
    <div class="tabs">${[['list', 'List'], ['map', 'Roadmap'], ['graph', 'Graph'], ['board', 'Board']].map(([k, n]) => `<a href="${base}${k}" class="${r.view === k ? 'on' : ''}">${n}</a>`).join('')}</div>
    ${p.error ? `<div class="perr">Parse error: ${esc(p.error)}</div>` : ''}
    ${(p.notes || []).length ? `<div style="margin-top:16px">${annHtml(p.slug, p.notes)}</div>` : ''}
    ${r.view === 'graph' ? graphBox(p.slug) : r.view === 'map' ? mapView(p) : r.view === 'board' ? boardView(p) : listView(p)}</div>`;
}

// ---------- graph ----------
// The canvas is drawn by graph.js; the panel beside it is ordinary app HTML so data-act buttons work.
const graphBox = (slug) => `<div class="graph-layout"><div class="graph" data-slug="${esc(slug || '')}"></div><div class="sidepanel" id="graph-panel">${graphPanel()}</div></div>`;
function graphPage() {
  const tasks = S.paths.flatMap((p) => p.modules.flatMap((m) => m.tasks)), done = tasks.filter((t) => t.status === 'done').length;
  return `<div class="page wide"><h1>Graph</h1><p class="lede muted">${S.paths.length} paths · ${done} of ${tasks.length} tasks done. Drag to move, scroll to zoom, click a node.</p>${graphBox(null)}</div>`;
}
function graphPanel() {
  const id = ui.graphSel || '', [kind, slug, rest] = id.split('|'), p = slug && pathBySlug(slug);
  if (!p) return '<div class="hint">Click a node to see it here.</div>';
  const tRow = (t) => `<div class="item" style="margin-left:${t.depth * 16}px"><input type="checkbox" class="cb ${t.status === 'doing' ? 'doing' : ''}" data-act="toggle" data-slug="${esc(p.slug)}" data-id="${esc(t.id)}" ${t.status === 'done' ? 'checked' : ''}><div class="grow ${t.status === 'done' ? 'muted' : ''}"><div>${titleHtml(t.title)}</div>${metaHtml(t)}</div><span class="acts">${ib('play', 'Start pomodoro', `data-act="pomo-task" data-slug="${esc(p.slug)}" data-id="${esc(t.id)}"`)}</span></div>`;
  const open = `<a class="more" href="#/path/${esc(p.slug)}">Open path</a>`;
  if (kind === 'path') return `<div class="ph"><h3>${esc(p.title)}</h3></div><p class="muted small">${esc(p.meta.goal || '')}</p><div class="pprog"><div class="bar"><i style="width:${pct(p.progress)}%"></i></div><span>${p.done} of ${p.total}</span></div>${open}`;
  if (kind === 'mod') { const m = p.modules.find((x) => x.id === rest); if (!m) return ''; return `<div class="ph"><h3>${esc(m.title)}</h3></div><div class="label">${esc(p.title)} · ${m.done} of ${m.total}</div>${m.tasks.map(tRow).join('')}${open}`; }
  if (kind === 'task') { const m = p.modules.find((x) => x.tasks.some((t) => t.id === rest)), t = m?.tasks.find((x) => x.id === rest); if (!t) return ''; return `<div class="label">${esc(p.title)} · ${esc(m.title)}</div>${tRow(t)}${annHtml(p.slug, t.notes)}${open}`; }
  if (kind === 'learn') { const l = S.learnings.find((x) => String(x.line) === rest); if (!l) return ''; return `<div class="label">Learning · ${esc(fmtDate(l.date))}</div><p class="serif" style="font-size:16px">${esc(l.text)}</p><a class="more" href="#/learnings">All learnings</a>`; }
  return '';
}
function renderGraphPanel() { const el = $('#graph-panel'); if (el) el.innerHTML = graphPanel(); }

// ---------- learnings ----------
const PROMPTS = ['What clicked today?', 'Explain one idea as if to a friend.', 'What surprised you?', "What mistake won't you make again?", 'What would you tell yourself from yesterday?'];
const hl = (t, q) => q ? t.split(new RegExp('(' + q.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + ')', 'i')).map((x, i) => i % 2 ? `<mark>${esc(x)}</mark>` : esc(x)).join('') : esc(t);
const pchips = (sel, scope) => {
  const all = [{ slug: '', title: 'No path' }, ...S.paths], more = ui.lmore || scope === 'e' || all.length <= 6;
  const shown = more ? all : all.slice(0, 6);
  return `<div class="chips">${shown.map((p) => `<button type="button" class="chip ${p.slug === sel ? 'on' : ''}" data-act="lpath" data-scope="${scope}" data-slug="${esc(p.slug)}">${esc(p.title)}</button>`).join('')}${more ? '' : '<button type="button" class="linkbtn" data-act="lmore">More</button>'}</div>`;
};
function learningsPage() {
  const q = ui.learnQ.trim().toLowerCase(), now = new Date(), wk = ymd(new Date(now.getTime() - 7 * 864e5));
  const all = S.learnings, items = all.filter((l) => (!ui.learnFilter || l.path === ui.learnFilter) && (!q || l.text.toLowerCase().includes(q)));
  const sel = ui.lpath ?? ls.get('wp-last-path', ''), n7 = all.filter((l) => l.date > wk).length;
  const stat = [all.length && `${all.length} ${all.length === 1 ? 'note' : 'notes'}`, n7 && `${n7} this week`, S.paths.length && `${S.paths.length} ${S.paths.length === 1 ? 'path' : 'paths'}`].filter(Boolean).join(' · ');
  const due = dueLearnings(Infinity), active = !!(q || ui.learnFilter);
  const used = S.paths.filter((p) => all.some((l) => l.path === p.slug));
  const title = (slug) => slug ? (pathBySlug(slug)?.title || slug) : '';
  let last = '', lastMonth = '';
  const rows = items.map((l, i) => {
    const d = new Date(l.date + 'T12:00:00'), mo = d.toLocaleDateString(undefined, { month: 'long', year: 'numeric' }), first = l.date !== last;
    let h = '';
    if (mo !== lastMonth) { h = `<div class="lmonth">${head(mo)}</div>`; lastMonth = mo; }
    last = l.date;
    const editing = ui.editL === l.line;
    const gut = first ? `<div class="lday"><b>${d.getDate()}</b><span>${d.toLocaleDateString(undefined, { weekday: 'short' })}</span></div>` : '<div></div>';
    const body = editing
      ? `<div class="ledit"><textarea class="lin sm" id="learn-edit" rows="2" data-line="${l.line}">${esc(l.text)}</textarea>${pchips(ui.editPath ?? l.path ?? '', 'e')}<div class="row"><button class="btn primary sm" data-act="l-save" data-line="${l.line}">Save</button><button class="btn text sm" data-act="l-cancel">Cancel</button></div></div>`
      : `<div class="ltext">${hl(l.text, q)}</div><div class="lmeta">${l.path ? `<button class="linkbtn" data-act="lf" data-slug="${esc(l.path)}">${esc(title(l.path))}</button>` : ''}</div>`;
    const acts = editing ? '' : `<div class="lacts"><button class="btn text sm" data-act="l-edit" data-line="${l.line}">Edit</button><button class="btn text sm" data-act="rv-quiz" data-text="${esc(l.text)}">Quiz me</button><button class="btn text sm danger" data-act="l-del" data-line="${l.line}">Delete</button></div>`;
    return `${h}<div class="lj ${first ? 'first' : ''} ${ui.flash && i === 0 && !active ? 'flash' : ''}">${gut}<div class="lbody">${body}</div>${acts}</div>`;
  }).join('');
  const empty = !all.length
    ? `<div class="lempty"><p>Your notebook is empty. One line a day is enough: a fact, a surprise, a mistake you won't repeat.</p><ul><li>Closures capture variables, not values.</li><li>auto-fit collapses empty grid tracks; auto-fill keeps them.</li><li>Reviewing after 1, 3 and 7 days beats rereading.</li></ul></div>`
    : `<div class="empty">No learnings match. <button class="linkbtn" data-act="lclear">Clear</button></div>`;
  return `<div class="page narrow"><div class="lhead"><h1>Learnings</h1><span class="muted small">${esc(stat)}</span></div><p class="lede muted">Write down what clicked, in your own words. +5 XP each.</p>
  <div class="composer"><textarea class="lin" id="learn-in" rows="2" placeholder="${esc(PROMPTS[Math.floor(Math.random() * PROMPTS.length)])}">${esc(ui.draft || '')}</textarea>
  <div class="crow">${pchips(sel, 'c')}<div class="csave"><span class="muted small">⌘↵ to save</span><button class="btn primary sm" data-act="add-learning">Save</button></div></div></div>
  ${due.length ? `<div class="lreview">${head('Up for review', `<span class="muted small">${due.length} due${due.length > 3 ? ` · <button class="linkbtn" data-act="rv-all">${ui.rvAll ? 'Show fewer' : 'Show all'}</button>` : ''}</span>`)}${(ui.rvAll ? due : due.slice(0, 3)).map((l) => `<div class="rv"><div class="rt">${esc(l.text)}</div><div class="rm"><time>${esc(new Date(l.date + 'T12:00:00').toLocaleDateString(undefined, { month: 'short', day: 'numeric' }))}${l.path ? ' · ' + esc(title(l.path)) : ''}</time><button class="btn text sm" data-act="rv-ok" data-key="${esc(rkey(l))}" data-step="${l.step}">Still clear</button><button class="btn text sm" data-act="rv-quiz" data-text="${esc(l.text)}">Quiz me</button></div></div>`).join('')}</div>` : ''}
  ${all.length ? `<div class="lfilter"><input id="learn-q" placeholder="Search" value="${esc(ui.learnQ)}"><div class="chips"><button class="chip ${ui.learnFilter ? '' : 'on'}" data-act="lf" data-slug="">All</button>${used.map((p) => `<button class="chip ${ui.learnFilter === p.slug ? 'on' : ''}" data-act="lf" data-slug="${esc(p.slug)}">${esc(p.title)}</button>`).join('')}</div></div>${active ? `<div class="lcount muted small">${items.length} of ${all.length} · <button class="linkbtn" data-act="lclear">Clear</button></div>` : ''}` : ''}
  <div class="ljournal">${rows || empty}</div></div>`;
}

// ---------- settings ----------
const LIMITS = { dailyGoalXp: [10, 500], pomoWork: [1, 120], pomoBreak: [1, 30], pomoLong: [1, 60], longEvery: [2, 8] };
const TABS = [['general', 'General'], ['timer', 'Timer'], ['claude', 'Claude'], ['data', 'Data'], ['progress', 'XP & levels'], ['keys', 'Shortcuts']];
const RHYTHMS = [['Short', 15, 3, 10], ['Classic', 25, 5, 15], ['Deep', 50, 10, 30]];
const MODELS = [['sonnet', 'Sonnet', 'Fast, and uses less of your plan.'], ['opus', 'Opus', 'Most capable. Uses more of your plan.'], ['haiku', 'Haiku', 'Fastest and lightest.']];
const sRow = (label, hint, control, id) => `<div class="srow"><div class="sl">${id ? `<label for="${id}">${label}</label>` : `<span>${label}</span>`}${hint ? `<small>${hint}</small>` : ''}</div><div class="sc">${control}</div></div>`;
function stepper(key, unit, step, name) {
  const v = S.settings[key] ?? 4, [min, max] = LIMITS[key];
  const btn = (dir, ic, word) => `<button id="s-${key}-${word}" data-act="step" data-key="${key}" data-d="${dir * step}" aria-label="${word} ${name}" ${(dir < 0 ? v <= min : v >= max) ? 'disabled' : ''}>${icon(ic, 14)}</button>`;
  return `<div class="stepper">${btn(-1, 'minus', 'Decrease')}<input id="s-${key}" type="number" data-set="${key}" value="${esc(v)}" min="${min}" max="${max}">${btn(1, 'plus', 'Increase')}</div><span class="unit">${unit}</span>`;
}
const SETTINGS_TABS = {
  general() {
    const s = S.settings, theme = document.documentElement.dataset.theme;
    const themes = [['light', 'Light'], ['dark', 'Dark']].map(([k, n]) => `<button id="s-theme-${k}" class="swatch ${theme === k ? 'on' : ''}" data-act="set-theme" data-theme-name="${k}" aria-pressed="${theme === k}"><span class="pv" data-theme="${k}"><i></i><b></b><b></b><b></b></span><span>${n}</span></button>`).join('');
    const goals = [30, 60, 100, 150].map((g) => `<button id="s-goal-${g}" class="chip ${s.dailyGoalXp === g ? 'on' : ''}" data-act="set" data-key="dailyGoalXp" data-v="${g}" aria-pressed="${s.dailyGoalXp === g}">${g}</button>`).join('');
    return sRow('Appearance', '', `<div class="swatches">${themes}</div>`)
      + sRow('Daily goal', 'XP to earn each day. A short task is worth about 10.', `${stepper('dailyGoalXp', 'XP', 5, 'daily goal')}<div class="chips">${goals}</div>`, 's-dailyGoalXp');
  },
  timer() {
    const s = S.settings;
    const presets = RHYTHMS.map(([n, w, b, l]) => { const on = s.pomoWork === w && s.pomoBreak === b && s.pomoLong === l; return `<button id="s-rhythm-${w}" class="chip ${on ? 'on' : ''}" data-act="rhythm" data-w="${w}" data-b="${b}" data-l="${l}" aria-pressed="${on}">${n} <span>${w}/${b}</span></button>`; }).join('');
    return sRow('Rhythm', 'Pick a preset, or set each length below.', `<div class="chips">${presets}</div>`)
      + sRow('Focus', '', stepper('pomoWork', 'min', 5, 'focus length'), 's-pomoWork')
      + sRow('Short break', '', stepper('pomoBreak', 'min', 1, 'short break'), 's-pomoBreak')
      + sRow('Long break', '', stepper('pomoLong', 'min', 5, 'long break'), 's-pomoLong')
      + sRow('Long break after', '', stepper('longEvery', 'focus sessions', 1, 'sessions before a long break'), 's-longEvery');
  },
  claude() {
    const cur = S.settings.model || 'sonnet';
    const list = MODELS.some(([v]) => v === cur) ? MODELS : [...MODELS, [cur, 'Custom', cur]];
    return `<fieldset class="choices"><legend>Model used by the coach panel</legend>${list.map(([v, n, d]) => `<label class="choice"><input type="radio" name="model" id="s-model-${esc(v)}" data-set="model" value="${esc(v)}" ${v === cur ? 'checked' : ''}><span><b>${esc(n)}</b><small>${esc(d)}</small></span></label>`).join('')}</fieldset>
    <p class="dim">The coach runs through your Claude Code login, so no API key is needed.</p>`;
  },
  data() {
    const protectedDir = /\/(Desktop|Documents|Downloads)\//.test(S.dataDir);
    return sRow('Data folder', 'Plain markdown files. Edit them anywhere; Waypoint updates live.', `<code class="path-box">${esc(S.dataDir)}</code>
      ${NATIVE ? '<div class="btns"><button class="btn" data-act="data-change">Change folder…</button><button class="btn text" data-act="data-reveal">Reveal in Finder</button></div>' : '<small class="dim">Run with WAYPOINT_DATA=/path/to/folder to use another folder.</small>'}
      ${protectedDir ? '<small class="dim">macOS protects this folder, so it may ask Waypoint for access after updates. A folder like ~/Waypoint avoids that.</small>' : ''}`)
      + sRow('Version history', 'Keeps an undo history of your data folder, using git.', `<input type="checkbox" class="switch" role="switch" id="s-autoCommit" data-set="autoCommit" ${S.settings.autoCommit ? 'checked' : ''}>`, 's-autoCommit');
  },
  progress() {
    const s = S.stats, x = s.xpTable;
    return `<div class="lvl-card"><div class="lvl">Level ${s.level} · ${esc(s.title)}</div><div class="dim">${s.totalXp} XP in total · ${s.next - s.totalXp} to level ${s.level + 1} · level N starts at 50·N·(N−1) XP</div></div>
    <table class="xp">${[['#easy task', x.easy], ['#short task', x.short], ['Other task', x.normal], ['#deep task', x.deep], ['Pomodoro (25 min)', x.pomodoro], ['Learning logged', x.learning], ['Path completed', x.pathComplete]].map(([a, b]) => `<tr><td>${a}</td><td>+${b} XP</td></tr>`).join('')}</table>`;
  },
  keys() {
    const rows = (list) => `<table class="xp keys">${list.map(([a, k]) => `<tr><td>${a}</td><td>${k.map((c) => `<kbd>${c}</kbd>`).join(' ')}</td></tr>`).join('')}</table>`;
    return rows([['New path', ['N']], ['Start or pause the timer', ['Space']], ['Open or close Claude', ['C']], ['Claude fullscreen', ['F']], ['Collapse the sidebar', ['[']], ['Write a learning (on Learnings)', ['/']], ['Close or cancel', ['Esc']]])
      + (NATIVE ? `<div class="label keys-head">Mac menu</div>${rows([['Today', ['⌘', '1']], ['Learnings', ['⌘', '2']], ['Toggle Claude', ['⌘', 'K']], ['Settings', ['⌘', ',']], ['Start or pause the timer', ['⌥', '⌘', 'P']], ['Reload', ['⌘', 'R']]])}` : '');
  },
};
function settingsPage(tab) {
  const cur = TABS.some(([k]) => k === tab) ? tab : 'general';
  return `<div class="page settings"><div class="shead"><h1>Settings</h1><span class="saved ${Date.now() - (ui.savedAt || 0) < 2000 ? 'show' : ''}" role="status">Saved</span></div>
  <div class="sgrid"><nav class="snav" aria-label="Settings sections">${TABS.map(([k, n]) => `<a href="#/settings/${k}" class="${k === cur ? 'on' : ''}" ${k === cur ? 'aria-current="page"' : ''}>${n}</a>`).join('')}</nav>
  <section class="spanel"><h2>${TABS.find(([k]) => k === cur)[1]}</h2>${SETTINGS_TABS[cur]()}</section></div></div>`;
}
// Settings save as you change them. Saves run one at a time so quick clicks can't overwrite each other.
let saving = Promise.resolve(), savedT = null;
function saveSettings(patch) {
  Object.assign(S.settings, patch);
  saving = saving.then(async () => {
    try {
      await api('/api/settings', patch);
      if (Object.keys(patch).some((k) => k.startsWith('pomo')) && !T.running) { T.left = 0; saveT(); }
      ui.savedAt = Date.now();
    } catch { /* api() already showed why */ }
    await refresh();
    renderTimer(); pushTimer();
    clearTimeout(savedT); savedT = setTimeout(() => $('.saved')?.classList.remove('show'), 2000);
  }).catch(() => {});
  return saving;
}
document.addEventListener('change', (e) => {
  const t = e.target, k = t.dataset?.set;
  if (!k) return;
  if (t.type === 'checkbox') return saveSettings({ [k]: t.checked });
  if (t.type === 'radio') return saveSettings({ [k]: t.value });
  const [min, max] = LIMITS[k], n = Math.round(Number(t.value));
  if (!t.value || !Number.isFinite(n)) { t.value = S.settings[k]; return; }
  t.value = Math.min(max, Math.max(min, n));
  saveSettings({ [k]: +t.value });
});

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
    const b = modal(`<h2>Are you sure?</h2><p>${esc(msg)}</p><div class="acts-r"><button class="btn text" data-m="no">Cancel</button><button class="btn primary" data-m="yes">${esc(okLabel)}</button></div>`);
    b.addEventListener('click', (e) => { const m = e.target.closest('[data-m]'); if (m) { closeModal(); res(m.dataset.m === 'yes'); } });
  });
}
function sizeFor(t) {
  const [m, lo, hi] = /^15 /.test(t) ? ['3–4', 12, 16] : /^30 /.test(t) ? ['4–5', 16, 22] : ['5–6', 22, 30];
  return `${m} modules, about ${lo}–${hi} tasks. Keep the path to about ${hi} tasks: it's better to finish a small path and extend it later than to abandon a big one.`;
}
function newPathModal() {
  const b = modal(`<h2>New path</h2><div class="tabs"><button class="on" data-tab="blank">Blank</button><button data-tab="gen">Generate with Claude</button></div>
  <div id="tab-blank"><div class="field"><label>Title</label><input id="np-title" placeholder="Learn Rust"></div><div class="field"><label>Goal</label><input id="np-goal" placeholder="Build a small CLI tool by February"></div><div class="field"><label>Why</label><textarea id="np-why" rows="2"></textarea></div><div class="acts-r"><button class="btn primary" data-act="np-blank">Create path</button></div></div>
  <div id="tab-gen" hidden><div class="field"><label>Topic</label><input id="g-topic" placeholder="Linear algebra for ML"></div>
  <div class="fgrid"><div class="field"><label>Current level</label><select id="g-level"><option>Complete beginner</option><option>Some basics</option><option>Intermediate</option><option>Advanced</option></select></div>
  <div class="field"><label>Time per day</label><select id="g-time"><option>15 min</option><option selected>30 min</option><option>1 hour</option><option>2 hours</option><option>3+ hours</option></select></div></div>
  <div class="field"><label>Target date (optional)</label><input id="g-date" type="date"></div><div class="field"><label>Learning style notes</label><textarea id="g-style" rows="2" placeholder="Prefer videos + small projects…"></textarea></div><div class="acts-r"><button class="btn primary" data-act="np-gen">Generate</button></div></div>`);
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
const longEvery = () => S?.settings.longEvery || 4;
const dur = (m = T.mode) => 60 * (m === 'work' ? S?.settings.pomoWork || 25 : m === 'break' ? S?.settings.pomoBreak || 5 : S?.settings.pomoLong || 15);
function pushTimer() {
  if (!NATIVE) return;
  post({ type: 'timer', mode: T.mode, running: !!T.running, endsAt: T.running ? T.endsAt : null, remaining: remaining(), total: dur(), task: T.task ? plain(T.task.title) : null });
}
const saveT = () => { ls.set('wp-timer', T); pushTimer(); };
const remaining = () => (T.running ? Math.max(0, Math.round((T.endsAt - Date.now()) / 1000)) : T.left || dur());
const fmt = (s) => `${String(Math.floor(s / 60)).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`;
const MODE = { work: 'Focus', break: 'Break', long: 'Long break' };
const timerTitle = () => (T.running ? `${fmt(remaining())} · ${MODE[T.mode]} — Waypoint` : '');
let timerSig = '';
function renderTimer() {
  if (!S) return;
  const el = $('#timer');
  el.className = T.running ? (T.mode === 'work' ? 'run' : 'brk') : '';
  const sig = [T.mode, T.cycles, T.running, T.task?.title].join('|');
  if (sig !== timerSig) {
    timerSig = sig;
    el.innerHTML = `<span class="mode">${MODE[T.mode]}${T.cycles ? ` · ${(T.cycles - 1) % longEvery() + 1}/${longEvery()}` : ''}</span><span class="time"></span>
    ${T.task ? `<span class="att" title="${esc(plain(T.task.title))}"><span>${esc(plain(T.task.title))}</span><a href="#" data-act="detach" title="Detach task">${icon('close', 12)}</a></span>` : ''}
    <span class="tctl"><button class="icon-btn" data-act="t-toggle" title="Start / pause (space)">${icon(T.running ? 'pause' : 'play')}</button><button class="icon-btn" data-act="t-skip" title="Skip">${icon('skip')}</button><button class="icon-btn" data-act="t-reset" title="Reset">${icon('reset')}</button></span>`;
  }
  $('.time', el).textContent = fmt(remaining());
  if (T.running || document.title !== 'Waypoint') document.title = timerTitle() || 'Waypoint';
}
function tToggle() {
  if (T.running) { T.left = remaining(); T.running = false; }
  else {
    if (!NATIVE && typeof Notification !== 'undefined' && Notification.permission === 'default') Notification.requestPermission();
    const left = T.left || dur(); T.endsAt = Date.now() + left * 1000; T.running = true;
  }
  saveT(); renderTimer();
}
function setMode(m, start) { T.mode = m; T.left = 0; T.running = false; saveT(); if (start) tToggle(); else renderTimer(); }
function nextAfterWork() { return T.cycles % longEvery() === 0 ? 'long' : 'break'; }
async function tComplete() {
  const wasWork = T.mode === 'work';
  T.running = false; if (!NATIVE) chime();
  if (wasWork) {
    T.cycles++;
    const mins = Math.round(dur('work') / 60), task = T.task;
    if (!NATIVE && typeof Notification !== 'undefined' && Notification.permission === 'granted') new Notification('Focus session done', { body: 'Take a break!' });
    try { await api('/api/pomodoro', { minutes: mins, slug: task?.slug, taskId: task?.id, taskTitle: task?.title }); await refresh(); } catch {}
    setMode(nextAfterWork(), true);
  } else {
    if (!NATIVE && typeof Notification !== 'undefined' && Notification.permission === 'granted') new Notification('Break over', { body: 'Ready for another focus session?' });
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
  toast('Focus started: ' + plain(t.title));
}

// ---------- chat ----------
let msgs = [];
let busy = false, ctrl = null;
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
const toolLine = (t) => { const [n, ...r] = t.split(' · '); const verb = { Edit: 'edited', MultiEdit: 'edited', Write: 'wrote', Read: 'read', Glob: 'searched', Grep: 'searched' }[n] || n.toLowerCase(); return `${verb}${r.length ? ' ' + r.join(' · ') : ''}`; };
const CH = { id: null, title: '', usage: null, list: [], tot: null, today: null, hist: false, q: '', sel: null, full: !!ls.get('wp-chat-full', false) };
const fmtTok = (n) => { n = Number(n) || 0; return n >= 1e6 ? (n / 1e6).toFixed(1).replace(/\.0$/, '') + 'M' : n >= 1e3 ? (n / 1e3).toFixed(n >= 1e4 ? 0 : 1).replace(/\.0$/, '') + 'k' : String(n); };
const tokOf = (u) => (u ? (u.input || 0) + (u.output || 0) : 0);
const fromServer = (ms) => (ms || []).map((m) => m.role === 'user' ? { role: 'user', text: m.text, ...(m.display ? { display: m.display } : {}) } : { role: 'claude', text: m.text || '', tools: (m.tools || []).map((t) => `${t.name}${t.detail ? ' · ' + t.detail : ''}`), ...(m.error ? { error: true } : {}), ...(m.usage ? { usage: m.usage } : {}) });
async function loadChats() {
  try { const j = await api('/api/chats'); CH.list = j.chats || []; CH.tot = j.usage?.total || null; CH.today = j.usage?.today || null; if (j.current !== undefined) CH.id = j.current; const c = CH.list.find((x) => x.id === CH.id); if (c) { CH.title = c.title; CH.usage = c.usage; } } catch {}
  if (chatOpen()) renderChat();
}
async function loadOne(id) {
  const j = await api('/api/chats/one?id=' + encodeURIComponent(id));
  CH.id = j.id; CH.title = j.title || ''; CH.usage = j.usage || null; msgs = fromServer(j.messages);
}
async function initChat() {
  if (!ls.get('wp-chat-adopted', false)) {
    const old = ls.get('wp-chat', []);
    if (old.length) { try { await api('/api/chats/adopt', { messages: old.map((m) => ({ role: m.role === 'claude' ? 'assistant' : 'user', text: m.text, ...(m.display ? { display: m.display } : {}) })) }); } catch {} }
    ls.set('wp-chat', []); ls.set('wp-chat-adopted', true);
  }
  await loadChats();
  const id = S?.chatId || CH.id;
  if (id) { try { await loadOne(id); } catch { msgs = []; } }
  if (CH.full && chatOpen()) renderChat();
}
const dayKey = (t) => { const d = new Date(t); d.setHours(0, 0, 0, 0); return d.getTime(); };
function histGroups() {
  const q = CH.q.trim().toLowerCase(), now = dayKey(Date.now()), D = 864e5;
  const g = { Today: [], Yesterday: [], 'This week': [], Older: [] };
  for (const c of CH.list.filter((c) => !q || (c.title || '').toLowerCase().includes(q))) {
    const k = dayKey(c.updated);
    g[k >= now ? 'Today' : k >= now - D ? 'Yesterday' : k >= now - 6 * D ? 'This week' : 'Older'].push(c);
  }
  return g;
}
function histRows() {
  const g = histGroups(), sel = CH.sel;
  const out = Object.entries(g).filter(([, v]) => v.length).map(([k, v]) => `<div class="hist-grp label">${k}</div>` + v.map((c) => `<div class="hist-row${c.id === CH.id ? ' cur' : ''}" data-act="${sel ? 'chat-pick' : 'chat-open'}" data-id="${esc(c.id)}">${sel ? `<input type="checkbox" class="cb" tabindex="-1" ${sel.has(c.id) ? 'checked' : ''}>` : ''}<div class="hr-main"><div class="hr-title">${esc(c.title || 'Untitled')}</div><div class="hr-meta">${new Date(c.updated).toLocaleDateString(undefined, { month: 'short', day: 'numeric' })} · ${c.count} message${c.count === 1 ? '' : 's'} · ${fmtTok(tokOf(c.usage))} tokens</div></div>${sel ? '' : ib('trash', 'Delete chat', `data-act="chat-del" data-id="${esc(c.id)}"`)}</div>`).join('')).join('');
  return out || `<div class="chat-empty hist-empty">${CH.list.length ? 'No chats match.' : 'No chats yet. Start one below.'}</div>`;
}
function histHtml() {
  const old = CH.list.filter((c) => Date.now() - c.updated > 30 * 864e5).length;
  return `<div class="hist"><div class="hist-head"><b>Waypoint chats</b><span class="muted">${CH.list.length}</span><span class="grow"></span><button class="linkbtn" data-act="chat-select">${CH.sel ? 'Done' : 'Select'}</button></div>
  <input id="hist-q" class="hist-q" placeholder="Search chats" value="${esc(CH.q)}">
  <div class="hist-list">${histRows()}</div>
  ${CH.sel ? `<div class="hist-bar"><button class="btn danger sm" data-act="chat-del-sel" ${CH.sel.size ? '' : 'disabled'}>Delete ${CH.sel.size}</button><button class="btn text sm" data-act="chat-select">Cancel</button></div>` : old ? `<div class="hist-bar"><button class="linkbtn" data-act="chat-del-old">Delete chats older than 30 days (${old})</button></div>` : ''}</div>`;
}
function usageHtml() {
  const u = CH.usage, n = (CH.list.find((c) => c.id === CH.id) || {}).count ?? msgs.filter((m) => m.text || m.role === 'user').length;
  const tip = "Counts only chats started in Waypoint. Cost shown is the API-equivalent estimate; your Claude subscription is what's used.";
  return `<div class="chat-usage" title="${esc(tip)}"><span>${CH.id ? `This chat · ${fmtTok(tokOf(u))} tokens · ${n} message${n === 1 ? '' : 's'}` : 'New chat'}</span><span class="grow"></span><span>Today ${fmtTok(tokOf(CH.today))} · All Waypoint chats ${fmtTok(tokOf(CH.tot))}</span></div>`;
}
const msgHtml = (m) => `<div class="msg ${m.role}"><div class="who">${m.role === 'user' ? 'You' : 'Claude'}</div>${m.role === 'user' ? `<div class="body">${esc(m.display || m.text).replace(/\n/g, '<br>')}</div>` : (m.tools || []).map((t) => `<div class="tool">${esc(toolLine(t))}</div>`).join('') + `<div class="body">${m.text ? mdRender(m.text) : '<span class="dots muted">thinking</span>'}</div>` + (m.usage ? `<div class="msg-use">${fmtTok(m.usage.input)} in · ${fmtTok(m.usage.output)} out · ${Math.round((m.usage.ms || 0) / 1000)}s</div>` : '')}</div>`;
function renderChat() {
  const r = route();
  const q = ['Plan my session today', ...(r.name === 'path' ? ['Quiz me on this path'] : []), 'Summarize my learnings this week', 'Make tasks easier'];
  const el = $('#chat');
  el.classList.toggle('full', CH.full);
  const keep = $('.msgs', el)?.scrollTop, atBottom = !$('.msgs', el) || $('.msgs', el).scrollHeight - $('.msgs', el).scrollTop - $('.msgs', el).clientHeight < 60;
  const draft = $('#chat-in', el)?.value || '';
  const hq = document.activeElement?.id === 'hist-q';
  const showHist = CH.hist && !CH.full;
  const conv = `<div class="chat-head"><b title="${esc(CH.title || 'New chat')}">${esc(CH.title || 'New chat')}</b>${CH.full ? '' : ib('history', 'Chat history', `data-act="chat-hist" aria-pressed="${CH.hist}"`)}${ib(CH.full ? 'collapse' : 'expand', CH.full ? 'Exit fullscreen (Esc)' : 'Fullscreen (f)', 'data-act="chat-full"')}${ib('plus', 'New chat', 'data-act="chat-new"')}${ib('close', 'Close', 'data-act="toggle-chat"')}</div>
  ${usageHtml()}
  ${showHist ? histHtml() : `<div class="msgs"><div class="msgs-in">${msgs.map(msgHtml).join('') || '<div class="chat-empty">Ask Claude to build paths, split tasks, quiz you. It edits your markdown files directly.</div>'}</div></div>
  <div class="quick">${q.map((x) => `<button class="btn sm" data-act="quick" data-q="${esc(x)}">${esc(x)}</button>`).join('')}</div>
  <div class="chat-in"><div class="row"><textarea id="chat-in" rows="2" placeholder="Message Claude…  (Enter to send)">${esc(draft)}</textarea>${busy ? '<button class="btn" data-act="chat-stop">Stop</button>' : '<button class="btn primary" data-act="chat-send">Send</button>'}</div><div class="foot">Uses your Claude Code login — no API key.</div></div>`}`;
  el.innerHTML = CH.full ? `<div class="chat-cols"><aside class="chat-side">${histHtml()}</aside><div class="chat-main">${conv}</div></div>` : conv;
  const m = $('.msgs', el);
  if (m) m.scrollTop = atBottom ? m.scrollHeight : keep;
  if (hq) { const i = $('#hist-q', el); i.focus(); i.setSelectionRange(i.value.length, i.value.length); }
}
function setChatFull(on) { CH.full = on; ls.set('wp-chat-full', on); if (on) CH.hist = false; renderChat(); }
function setChat(open) { $('#chat').classList.toggle('closed', !open); $('#chat-toggle').classList.toggle('on', open); if (open) { renderChat(); setTimeout(() => $('#chat-in')?.focus(), 30); } }
const chatOpen = () => !$('#chat').classList.contains('closed');
async function chatDelete(ids) {
  if (!ids.length) return;
  const wasCur = ids.includes(CH.id);
  const j = await api('/api/chats/delete', { ids });
  toast(`Deleted ${j.removed ?? ids.length} chat${(j.removed ?? ids.length) === 1 ? '' : 's'}`);
  if (wasCur) { msgs = []; CH.id = null; CH.title = ''; CH.usage = null; }
  CH.sel = null;
  await loadChats();
}
async function chatOpenId(id) {
  if (busy) return toast('Wait for Claude to finish');
  if (id !== CH.id) { await api('/api/chats/open', { id }); await loadOne(id); }
  CH.hist = false; renderChat();
}
async function sendChat(text, display) {
  text = (text || '').trim();
  if (!text || busy) return;
  setChat(true);
  CH.hist = false;
  const r = route();
  msgs.push({ role: 'user', text, ...(display ? { display } : {}) });
  const reply = { role: 'claude', text: '', tools: [] };
  msgs.push(reply); busy = true; renderChat();
  ctrl = new AbortController();
  try {
    const res = await fetch('/api/chat', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ message: text, ...(display ? { display } : {}), context: r.name === 'path' ? { slug: r.slug } : {} }), signal: ctrl.signal });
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
          else if (ev.t === 'chat') { CH.id = ev.id; if (ev.title) CH.title = ev.title; }
          else if (ev.t === 'tool') reply.tools.push(`${ev.name}${ev.detail ? ' · ' + ev.detail : ''}`);
          else if (ev.t === 'usage') reply.usage = ev;
          else if (ev.t === 'error') reply.text += `\n\nError: ${ev.v}`;
        }
        renderChat();
      }
    }
  } catch (e) { if (e.name !== 'AbortError') reply.text += `\n\nError: ${e.message}`; }
  busy = false; ctrl = null;
  await loadChats();
  renderChat();
  await refresh().catch(() => {});
}

// ---------- events ----------
document.addEventListener('click', async (e) => {
  const el = e.target.closest('[data-act]');
  if (!el) return;
  const d = el.dataset, a = d.act;
  if (a === 'detach') e.preventDefault();
  try {
    if (a === 'toggle') { e.stopPropagation(); const p = pathBySlug(d.slug), t = p.modules.flatMap((m) => m.tasks).find((x) => x.id === d.id); if (t.status !== 'done') detachIf(d.slug, d.id); await act('/api/task', { slug: d.slug, id: d.id, action: 'status', value: t.status === 'done' ? 'todo' : 'done' }); }
    else if (a === 'status') { if (d.status === 'done') detachIf(d.slug, d.id); await act('/api/task', { slug: d.slug, id: d.id, action: 'status', value: d.status }); }
    else if (a === 'theme') switchTheme(document.documentElement.dataset.theme === 'dark' ? 'light' : 'dark');
    else if (a === 'new-path') newPathModal();
    else if (a === 'toggle-chat') setChat(!chatOpen());
    else if (a === 'collapse') { if (e.target.closest('button')) return; toggleModule(el, d.key); }
    else if (a === 'edit') { e.stopPropagation(); ui.editing = ui.editing === d.ed ? null : d.ed; if (d.ed.startsWith('mnote')) ui.closed.delete(route().slug + d.ed.slice(6)); renderView(); }
    else if (a === 'cancel-ed') { ui.editing = null; renderView(); }
    else if (a === 'save-ed') await saveEditor($('[data-editor]'));
    else if (a === 'del-note') await delUndo('/api/note/delete', { slug: d.slug, line: Number(d.line) }, 'Note deleted');
    else if (a === 'del-task') { if (await confirmModal('Delete this task (and its subtasks/notes)?')) { detachIf(d.slug, d.id, true); await delUndo('/api/task', { slug: d.slug, id: d.id, action: 'delete' }, 'Task deleted'); } }
    else if (a === 'pomo-task') await startPomoOn(d.slug, d.id);
    else if (a === 'start-next') await startNext();
    else if (a === 'start-up') { if (!(T.running && T.mode === 'work')) await startPomoOn(d.slug, d.id); }
    else if (a === 'up-skip') { ui.upIdx = (ui.upIdx || 0) + 1; if (ui.upIdx >= (ui.upLen || 1)) ui.upIdx = 0; renderView(); }
    else if (a === 'heat-toggle') { ls.set('wp-heat-year', !ls.get('wp-heat-year', false)); renderView(); }
    else if (a === 'rv-all') { ui.rvAll = !ui.rvAll; renderView(); }
    else if (a === 'all-badges') { ui.allBadges = !ui.allBadges; renderView(); }
    else if (a === 'welcome-gen') { newPathModal(); document.querySelector('[data-tab=gen]')?.click(); }
    else if (a === 'welcome-tour') nav('#/path/' + STARTER);
    else if (a === 'weekly') sendChat('Read my path files in paths/ and learnings.md and write a short review of this week: what got done, what stalled, and a suggested focus for next week. Do not edit any files.', 'Weekly review');
    else if (a === 'lpath') { if (d.scope === 'e') ui.editPath = d.slug; else ui.lpath = d.slug; el.parentElement.querySelectorAll('.chip').forEach((c) => c.classList.toggle('on', c === el)); }
    else if (a === 'lmore') { ui.lmore = true; renderView(); $('#learn-in')?.focus(); }
    else if (a === 'lf') { ui.learnFilter = d.slug; renderView(); }
    else if (a === 'lclear') { ui.learnFilter = ''; ui.learnQ = ''; renderView(); }
    else if (a === 'l-edit') { ui.editL = Number(d.line); ui.editPath = undefined; renderView(); const t = $('#learn-edit'); if (t) { t.focus(); t.setSelectionRange(t.value.length, t.value.length); } }
    else if (a === 'l-cancel') { ui.editL = null; renderView(); }
    else if (a === 'l-save') await saveLearnEdit();
    else if (a === 'l-del') await delUndo('/api/learning/delete', { line: Number(d.line) }, 'Learning deleted');
    else if (a === 'rv-ok') { const r = ls.get('wp-reviewed', {}); r[d.key] = Number(d.step); ls.set('wp-reviewed', r); renderView(); }
    else if (a === 'rv-quiz') sendChat(`Quiz me on this learning with 2 short questions, one at a time, and wait for my answer: "${d.text}". Do not edit any files.`, `Quiz me: ${d.text.slice(0, 40)}`);
    else if (a === 'data-change') post({ type: 'chooseDataFolder' });
    else if (a === 'data-reveal') post({ type: 'revealDataFolder' });
    else if (a === 'breakdown') {
      const p = pathBySlug(d.slug), t = p.modules.flatMap((m) => m.tasks).find((x) => x.id === d.id);
      sendChat(`Break down the task "${plain(t.title)}" in paths/${d.slug}.md into 3–6 small subtasks (5–20 min each, tagged and estimated). Add them as indented subtasks under it.`, `Break down: ${plain(t.title)}`);
    }
    else if (a === 'extend') sendChat(`Extend the path in paths/${d.slug}.md: add the next module or two (about 5–10 tasks) building on what's done, following CLAUDE.md exactly. Keep it a small extension, not a big expansion. Keep tasks small (5–25 min) with ~Nm and #easy/#short/#deep tags. Reply with a short summary.`, `Extend this path: ${pathBySlug(d.slug)?.title || d.slug}`);
    else if (a === 'raw') { const { text } = await api('/api/raw?slug=' + encodeURIComponent(d.slug)); modal(`<h2>Edit markdown · ${esc(d.slug)}.md</h2><textarea id="raw-ta" class="mono" spellcheck="false">${esc(text)}</textarea><div class="acts-r"><button class="btn text" data-act="close-modal">Cancel</button><button class="btn primary" data-act="raw-save" data-slug="${esc(d.slug)}">Save</button></div>`, true); }
    else if (a === 'raw-save') { await api('/api/raw', { slug: d.slug, text: $('#raw-ta').value }, 'PUT'); closeModal(); toast('Saved'); await refresh(); }
    else if (a === 'close-modal') closeModal();
    else if (a === 'del-path') { if (await confirmModal(`Delete path "${pathBySlug(d.slug).title}"? It stays recoverable from the data folder's git history.`)) { nav('#/'); await delUndo('/api/path/delete', { slug: d.slug }, 'Path deleted'); } }
    else if (a === 'map-node') { ui.panelMod = d.mod; renderView(); }
    else if (a === 'close-panel') { ui.panelMod = null; renderView(); }
    else if (a === 'add-learning') await addLearning();
    else if (a === 'side-toggle') setRail(!$('#app').classList.contains('rail'));
    else if (a === 'set-theme') switchTheme(d.themeName);
    else if (a === 'set') await saveSettings({ [d.key]: +d.v });
    else if (a === 'step') { const [min, max] = LIMITS[d.key]; await saveSettings({ [d.key]: Math.min(max, Math.max(min, (S.settings[d.key] ?? 4) + +d.d)) }); }
    else if (a === 'rhythm') await saveSettings({ pomoWork: +d.w, pomoBreak: +d.b, pomoLong: +d.l });
    else if (a === 'np-blank') { const title = $('#np-title').value.trim(); if (!title) return toast('Give it a title', 'err'); const { slug } = await api('/api/path', { title, goal: $('#np-goal').value, why: $('#np-why').value }); closeModal(); await refresh(); nav(`#/path/${slug}`); }
    else if (a === 'np-gen') {
      const topic = $('#g-topic').value.trim(); if (!topic) return toast('Enter a topic', 'err');
      // Read every field before closeModal() removes the form.
      const level = $('#g-level').value, time = $('#g-time').value, date = $('#g-date').value, style = $('#g-style').value;
      const msg = `Create a new learning path file in paths/ for: ${topic}. My level: ${level}. Time available: ${time}/day. Target: ${date || 'none'}. Style: ${style || 'no preference'}. Follow CLAUDE.md exactly: ${sizeFor(time)} Small tasks (5–25 min) with ~Nm and #easy/#short/#deep tags, real free resources as links, first module = very easy wins. Reply with a 3-line summary when done.`;
      closeModal();
      const before = new Set(S.paths.map((p) => p.slug));
      await sendChat(msg, `Generate a path: ${topic} · ${level} · ${time}/day${date ? ' · by ' + date : ''}`);
      const fresh = S.paths.filter((p) => !before.has(p.slug));
      if (fresh.length) nav(`#/path/${fresh[fresh.length - 1].slug}`);
    }
    else if (a === 't-toggle') tToggle();
    else if (a === 't-skip') { if (T.mode === 'work') setMode(nextAfterWork(), false); else setMode('work', false); }
    else if (a === 't-reset') { T.left = 0; T.running = false; saveT(); renderTimer(); }
    else if (a === 'detach') { T.task = null; saveT(); renderTimer(); }
    else if (a === 'chat-new') { if (busy) ctrl?.abort(); await api('/api/chat/reset', {}); msgs = []; CH.id = null; CH.title = ''; CH.usage = null; CH.hist = false; renderChat(); loadChats(); }
    else if (a === 'chat-hist') { CH.hist = !CH.hist; CH.sel = null; renderChat(); }
    else if (a === 'chat-full') setChatFull(!CH.full);
    else if (a === 'chat-open') await chatOpenId(d.id);
    else if (a === 'chat-pick') { CH.sel.has(d.id) ? CH.sel.delete(d.id) : CH.sel.add(d.id); renderChat(); }
    else if (a === 'chat-select') { CH.sel = CH.sel ? null : new Set(); renderChat(); }
    else if (a === 'chat-del') { e.stopPropagation(); if (await confirmModal('Delete this chat? Its Claude Code session transcript is deleted too. This cannot be undone.')) await chatDelete([d.id]); }
    else if (a === 'chat-del-sel') { const ids = [...CH.sel]; if (ids.length && await confirmModal(`Delete ${ids.length} chat${ids.length === 1 ? '' : 's'}? Their Claude Code session transcripts are deleted too. This cannot be undone.`)) await chatDelete(ids); }
    else if (a === 'chat-del-old') { const ids = CH.list.filter((c) => Date.now() - c.updated > 30 * 864e5 && c.id !== CH.id).map((c) => c.id); if (ids.length && await confirmModal(`Delete ${ids.length} chat${ids.length === 1 ? '' : 's'} older than 30 days? Their Claude Code session transcripts are deleted too. This cannot be undone.`)) await chatDelete(ids); }
    else if (a === 'chat-send') { const i = $('#chat-in'); const v = i.value; i.value = ''; sendChat(v); }
    else if (a === 'chat-stop') { await api('/api/chat/stop', {}); }
    else if (a === 'quick') sendChat(d.q + (route().name === 'path' ? ` (path: ${route().slug})` : ''), d.q);
  } catch (err) {
    console.error(err);
    if (a === 'toggle') renderView(); // untick a box whose change wasn't saved
    if (!err.offline) toast(`Something went wrong: ${err.message}`, 'err');
    else toast('Not saved', 'err');
  }
});

function detachIf(slug, id, subtree) {
  if (!T.task || T.task.slug !== slug) return;
  if (T.task.id === id) { T.task = null; saveT(); renderTimer(); }
}
async function saveEditor(el) {
  if (!el) return;
  const v = el.value.trim(), d = el.dataset;
  if (!v) { ui.editing = null; return renderView(); }
  const was = ui.editing;
  ui.editing = null; el.value = '';
  try {
  if (d.save === 'note') await act('/api/task', { slug: d.slug, id: d.id, action: 'note', value: v });
  else if (d.save === 'subtask') await act('/api/task', { slug: d.slug, id: d.id, action: 'subtask', value: v });
  else if (d.save === 'mnote') await act('/api/module', { slug: d.slug, moduleId: d.id, action: 'note', value: v });
  } catch (e) { el.value = v; ui.editing = was; throw e; }
}
async function saveLearnEdit() {
  const t = $('#learn-edit'), v = t?.value.trim();
  if (!v) return;
  const line = Number(t.dataset.line), l = S.learnings.find((x) => x.line === line), p = ui.editPath ?? l?.path ?? '';
  ui.editL = null; ui.editPath = undefined;
  await act('/api/learning/edit', { line, text: v, path: p || null });
  toast('Saved');
}
async function addLearning() {
  const i = $('#learn-in'), v = i.value.trim();
  if (!v) return;
  const p = ui.lpath ?? ls.get('wp-last-path', '');
  i.value = ''; ui.draft = ''; ui.lpath = p; ls.set('wp-last-path', p); ui.flash = true;
  try { await act('/api/learning', { text: v, path: p || undefined }); } catch (e) { i.value = v; ui.draft = v; throw e; } finally { ui.flash = false; }
  toast('Learning logged');
  $('#learn-in')?.focus();
}

document.addEventListener('keydown', async (e) => {
  const t = e.target, typing = /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName);
  if (e.key === 'Escape') { if ($('#modal-root').firstChild) closeModal(); else if (CH.full && chatOpen()) setChatFull(false); else if (ui.editing || ui.editL != null) { ui.editing = null; ui.editL = null; renderView(); } return; }
  if (typing) {
    if (t.dataset.editor !== undefined && ((e.key === 'Enter' && (e.metaKey || e.ctrlKey)) || (e.key === 'Enter' && t.tagName === 'INPUT'))) { e.preventDefault(); return saveEditor(t); }
    if (t.dataset.addtask !== undefined && e.key === 'Enter' && t.value.trim()) { const v = t.value.trim(); t.value = ''; return act('/api/module', { slug: t.dataset.slug, moduleId: t.dataset.addtask, action: 'task', value: v }).catch(() => { t.value = v; }); }
    if (t.dataset.addmod !== undefined && e.key === 'Enter' && t.value.trim()) { const v = t.value.trim(); t.value = ''; return act('/api/module', { slug: t.dataset.addmod, action: 'add', value: v }).catch(() => { t.value = v; }); }
    if (t.id === 'learn-in' && e.key === 'Enter' && !e.shiftKey && !e.isComposing) { e.preventDefault(); return addLearning(); }
    if (t.id === 'learn-edit' && e.key === 'Enter' && !e.shiftKey && !e.isComposing) { e.preventDefault(); return saveLearnEdit(); }
    if (t.id === 'chat-in' && e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); const v = t.value; t.value = ''; return sendChat(v); }
    if (t.id === 'np-title' && e.key === 'Enter') return $('[data-act=np-blank]').click();
    return;
  }
  if (e.metaKey || e.ctrlKey || e.altKey) return;
  if (e.key === ' ' && t.closest?.('.settings button')) return;
  if (e.key === 'n') { e.preventDefault(); newPathModal(); }
  else if (e.key === 'c') setChat(!chatOpen());
  else if (e.key === '[') setRail(!$('#app').classList.contains('rail'));
  else if (e.key === 'f' && chatOpen()) setChatFull(!CH.full);
  else if (e.key === ' ') { e.preventDefault(); tToggle(); }
  else if (e.key === '/' && route().name === 'learnings') { e.preventDefault(); $('#learn-in')?.focus(); }
});
document.addEventListener('input', (e) => {
  if (e.target.classList?.contains('lin')) { const t = e.target; if (t.id === 'learn-in') ui.draft = t.value; t.style.height = 'auto'; t.style.height = Math.min(t.scrollHeight + 2, t.classList.contains('sm') ? 120 : 160) + 'px'; }
  if (e.target.id === 'hist-q') { CH.q = e.target.value; document.querySelectorAll('#chat .hist-list').forEach((l) => { l.innerHTML = histRows(); }); }
  if (e.target.id === 'learn-q') { ui.learnQ = e.target.value; const pos = e.target.selectionStart; renderView(); const q = $('#learn-q'); q.focus(); q.setSelectionRange(pos, pos); }
});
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
  if (t && c.dataset.col === 'done') detachIf(c.dataset.slug, id);
  if (t && t.status !== c.dataset.col) await act('/api/task', { slug: c.dataset.slug, id, action: 'status', value: c.dataset.col });
});

window.addEventListener('hashchange', () => { ui.editing = null; ui.panelMod = null; renderSide(); renderView(); if (chatOpen()) renderChat(); $('#view').scrollTop = 0; });

// ---------- boot ----------
let rt = null;
function connectEvents() {
  const es = new EventSource('/api/events');
  es.onerror = () => setOffline(true);
  es.onopen = () => { if ($('#offline').hidden) return; setOffline(false); refresh().catch(() => {}); };
  es.addEventListener('change', () => { clearTimeout(rt); rt = setTimeout(() => refresh().catch(() => {}), 200); });
  es.addEventListener('claude', (ev) => { try { const b = JSON.parse(ev.data).busy; if (!b) clearTimeout(rt), (rt = setTimeout(() => refresh().catch(() => {}), 200)); } catch {} });
}
applyTheme(document.documentElement.dataset.theme || 'light');
$('#new-path-btn').innerHTML = icon('plus', 14);
setRail(ls.get('wp-rail', false));
$('#chat-toggle').innerHTML = icon('sparkle', 14) + 'Claude';
await refresh();
renderTimer();
pushTimer();
await initChat();
if (msgs.length) renderChat();
connectEvents();

// re-fit the heatmap when the window is resized
let _rz; addEventListener('resize', () => { clearTimeout(_rz); _rz = setTimeout(() => { if (document.querySelector('.heat')) renderView(); }, 150); });

// ---------- native bridge (Swift -> JS) ----------
window.waypointNative = {
  toggle: () => tToggle(),
  skip: () => { if (T.mode === 'work') setMode(nextAfterWork(), false); else setMode('work', false); },
  reset: () => { T.left = 0; T.running = false; saveT(); renderTimer(); },
  tick: () => { if (S && T.running && T.endsAt - Date.now() <= 1000) return tComplete(); },
  go: (h) => nav(h),
  newPath: () => newPathModal(),
  toggleChat: () => setChat(!chatOpen()),
  startNext: () => startNext(),
};
