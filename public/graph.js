// Node-graph view: paths -> modules -> tasks (+ learnings). Plain SVG + a tiny force simulation.
const NS = 'http://www.w3.org/2000/svg';
const cache = new Map(); // key -> { pos: Map(id -> {x,y,pinned}), view, alpha }
let raf = 0;

const svgEl = (tag, attrs = {}, cls) => { const e = document.createElementNS(NS, tag); for (const k in attrs) e.setAttribute(k, attrs[k]); if (cls) e.setAttribute('class', cls); return e; };
const plain = (s) => String(s || '').replace(/\[([^\]]*)\]\([^)]*\)/g, '$1').trim();
let cols = 2; // clusters per row, set from the canvas shape on mount
const home = (pi) => ({ x: (pi % cols) * 400, y: Math.floor(pi / cols) * 340 });
const trunc = (s, n) => (s.length > n ? s.slice(0, n - 1) + '…' : s);

function build(S, slug) {
  const nodes = [], edges = [], byId = new Map();
  const add = (n) => { n.x = n.y = 0; n.vx = n.vy = 0; nodes.push(n); byId.set(n.id, n); return n; };
  const link = (a, b, len, kind) => edges.push({ a, b, len, kind: kind || 'tree' });
  const paths = (S.paths || []).filter((p) => !slug || p.slug === slug);
  const statusOf = (done, total, doing) => (total > 0 && done >= total ? 'done' : doing || done > 0 ? 'doing' : 'todo');
  paths.forEach((p, pi) => {
    const anyDoing = p.modules.some((m) => m.tasks.some((t) => t.status === 'doing'));
    const pn = add({ id: `path|${p.slug}`, kind: 'path', r: 16, pi, label: plain(p.title), tip: plain(p.title), status: statusOf(p.done, p.total, anyDoing), progress: p.progress || 0 });
    let prev = null;
    p.modules.forEach((m, mi) => {
      const doing = m.tasks.some((t) => t.status === 'doing');
      const mn = add({ id: `mod|${p.slug}|${m.id}`, kind: 'mod', r: 9, pi, mi, parent: pn, label: plain(m.title).replace(/^\d+\.\s*/, ''), tip: plain(m.title), status: statusOf(m.done, m.total, doing), progress: m.total ? m.done / m.total : 0 });
      link(pn, mn, 90);
      if (prev) link(prev, mn, 80, 'spine');
      prev = mn;
      const stack = [];
      m.tasks.forEach((t, ti) => {
        const d = t.depth || 0;
        const tn = add({ id: `task|${p.slug}|${t.id}`, kind: d > 0 ? 'sub' : 'task', r: d > 0 ? 3.5 : 4.5, pi, mi, ti, label: trunc(plain(t.title), 34), tip: plain(t.title) + (t.est ? ` · ${t.est} min` : ''), status: t.status === 'done' ? 'done' : t.status === 'doing' ? 'doing' : 'todo' });
        stack.length = Math.min(stack.length, d);
        const parent = d > 0 && stack[d - 1] ? stack[d - 1] : mn;
        tn.parent = parent;
        link(parent, tn, d > 0 && parent !== mn ? 22 : 38);
        stack[d] = tn;
      });
    });
    (S.learnings || []).filter((l) => l.path === p.slug).forEach((l, li) => {
      const ln = add({ id: `learn|${p.slug}|${l.line}`, kind: 'learn', r: 5, pi, li, label: '', tip: `${l.date}\n${plain(l.text)}`, status: 'todo' });
      link(ln, pn, 60);
    });
  });
  return { nodes, edges, byId };
}

function seed(g, cached) {
  const fresh = [];
  const pathPos = new Map();
  const cnt = {};
  for (const n of g.nodes) {
    const c = cached.get(n.id);
    if (c) { n.x = c.x; n.y = c.y; n.pinned = c.pinned; continue; }
    fresh.push(n);
  }
  const place = (n, x, y) => { n.x = x; n.y = y; };
  const parentOf = new Map();
  for (const e of g.edges) if (e.kind === 'tree' && e.a.kind !== 'learn') if (!parentOf.has(e.b)) parentOf.set(e.b, e.a);
  const modsOf = {}; g.nodes.forEach((n) => { if (n.kind === 'mod') modsOf[n.pi] = (modsOf[n.pi] || 0) + 1; });
  for (const n of g.nodes) if (n.kind === 'path') pathPos.set(n.pi, n);
  for (const n of fresh) {
    const pn = pathPos.get(n.pi);
    if (n.kind === 'path') { { const h = home(n.pi); place(n, h.x, h.y); } continue; }
    if (n.kind === 'mod') { const a = -Math.PI / 2 + (n.mi + 1) * (Math.PI * 1.6 / (modsOf[n.pi] + 1)) ; const rr = 70 + n.mi * 38; place(n, pn.x + Math.cos(a) * rr, pn.y + Math.sin(a) * rr + 40); continue; }
    if (n.kind === 'learn') { const a = n.li * 2.4; place(n, pn.x + Math.cos(a) * 60, pn.y + Math.sin(a) * 60); continue; }
    const par = parentOf.get(n) || pn;
    const key = par.id; cnt[key] = (cnt[key] || 0) + 1;
    const a = cnt[key] * 2.399, rr = n.kind === 'sub' ? 22 : 38;
    place(n, par.x + Math.cos(a) * rr, par.y + Math.sin(a) * rr);
  }
  return fresh.length;
}

export function mountGraph(el, S, { slug, selected, onSelect } = {}) {
  cancelAnimationFrame(raf);
  const key = slug || '*';
  const store = cache.get(key) || { pos: new Map(), view: null, alpha: 0 };
  cache.set(key, store);
  el.textContent = '';
  el.tabIndex = 0;
  const g = build(S, slug);
  if (!g.nodes.length) { const d = document.createElement('div'); d.className = 'g-empty'; d.textContent = 'No paths yet.'; el.appendChild(d); return; }

  const nPaths = g.nodes.filter((n) => n.kind === 'path').length, aspect = (el.clientWidth || 800) / (el.clientHeight || 500);
  cols = Math.max(1, Math.min(nPaths, Math.round(Math.sqrt(nPaths * aspect * 340 / 400))));
  const nFresh = seed(g, store.pos);
  const anchors = new Map(); g.nodes.forEach((n) => { if (n.kind === 'path') anchors.set(n.pi, home(n.pi)); });
  let alpha = nFresh === g.nodes.length ? 1 : nFresh ? 0.4 : Math.max(store.alpha, 0);
  if (nFresh === 0 && alpha < 0.005) alpha = 0;

  // ----- DOM -----
  const svg = svgEl('svg'); const root = svgEl('g');
  const edgeG = svgEl('g'), nodeG = svgEl('g');
  root.append(edgeG, nodeG); svg.appendChild(root); el.appendChild(svg);
  const tip = document.createElement('div'); tip.className = 'g-tip';
  const legend = document.createElement('div'); legend.className = 'g-legend';
  legend.innerHTML = '<span><i class="lg-done"></i>done</span><span><i class="lg-doing"></i>in progress</span><span><i class="lg-todo"></i>to do</span><span><i class="lg-learn"></i>learning</span>';
  const fitBtn = document.createElement('button'); fitBtn.type = 'button'; fitBtn.className = 'g-fit'; fitBtn.textContent = 'Fit';
  el.append(tip, legend, fitBtn);

  for (const e of g.edges) {
    e.el = svgEl('line', {}, 'g-edge' + (e.kind === 'spine' ? ' spine' : '') + (e.b.status === 'done' || (e.kind === 'spine' && e.b.status === 'done') ? ' to-done' : ''));
    edgeG.appendChild(e.el);
  }
  const ringR = (n) => n.r + 4;
  for (const n of g.nodes) {
    const ng = svgEl('g', { 'data-id': n.id }, `g-node ${n.kind} ${n.status}`);
    const body = svgEl('g', {}, 'g-body');
    if (n.kind === 'learn') {
      body.appendChild(svgEl('path', { d: 'M0 -6 L5 0 L0 6 L-5 0 Z' }, 'g-base'));
      ng.appendChild(svgEl('path', { d: 'M0 -9 L8 0 L0 9 L-8 0 Z' }, 'g-sel'));
    } else {
      body.appendChild(svgEl('circle', { r: n.r }, 'g-base'));
      if (n.kind === 'path' || n.kind === 'mod') {
        const rr = n.r + 3, C = 2 * Math.PI * rr;
        body.appendChild(svgEl('circle', { r: rr }, 'g-track'));
        body.appendChild(svgEl('circle', { r: rr, 'stroke-dasharray': `${C * Math.min(1, n.progress)} ${C}`, transform: 'rotate(-90)' }, 'g-ring'));
      }
      ng.appendChild(svgEl('circle', { r: (n.kind === 'path' || n.kind === 'mod' ? ringR(n) + 2 : n.r + 3) }, 'g-sel'));
    }
    ng.prepend(body);
    if (n.label) {
      // Labels live in a group scaled by 1/zoom so they keep a fixed on-screen size; layoutLabels() places or hides them.
      const lg = svgEl('g', {}, 'g-lab'), t = svgEl('text', {}, 'g-label');
      t.textContent = n.label; lg.appendChild(t); ng.appendChild(lg);
      n.lg = lg; n.tx = t; n.fs = n.kind === 'path' ? 15 : n.kind === 'mod' ? 12 : 11;
    }
    n.el = ng; nodeG.appendChild(ng);
  }
  const byEl = (t) => { const e = t.closest && t.closest('.g-node'); return e ? g.byId.get(e.getAttribute('data-id')) : null; };

  let sel = selected || null, hot = null;

  // ----- labels: greedy placement, no overlaps -----
  // Each label tries a few spots around its node (outward from its parent first) and is hidden if every
  // spot would cover another label or node. Selected/hovered labels go first, then paths, modules, tasks.
  let labK = 0;
  const layoutLabels = () => {
    if (!view) return;
    const k = view.k, gap = 4, pad = 3, boxes = [];
    const scr = (n) => [n.x * k + view.x, n.y * k + view.y];
    const nodeR = (n) => (n.kind === 'path' || n.kind === 'mod' ? ringR(n) : n.r + 1) * k;
    for (const n of g.nodes) { const [x, y] = scr(n), R = nodeR(n); boxes.push([x - R, y - R, x + R, y + R, n]); }
    const hits = (b, own) => { for (const o of boxes) if (o[4] !== own && b[0] < o[2] && b[2] > o[0] && b[1] < o[3] && b[3] > o[1]) return true; return false; };
    const rank = (n) => (n.id === sel || n === hot ? 0 : n.kind === 'path' ? 1 : n.kind === 'mod' ? 2 : n.status === 'doing' ? 3 : n.kind === 'task' ? 4 : 5);
    const labeled = g.nodes.filter((n) => n.lg).sort((a, b) => rank(a) - rank(b));
    const setK = k !== labK; labK = k;
    for (const n of labeled) {
      if (setK) n.lg.setAttribute('transform', `scale(${1 / k})`);
      if (!n.lw) n.lw = n.tx.getComputedTextLength();
      const [x, y] = scr(n), R = nodeR(n), w = n.lw, h = n.fs * 1.2;
      const forced = n.id === sel || n === hot;
      const off = x < -300 || x > W + 300 || y < -100 || y > H + 100;
      let pick = null;
      if (!off && (forced || n.kind === 'path' || n.kind === 'mod' || k >= 0.9)) {
        const c = {
          below: { x: 0, y: R + gap + h / 2, a: 'middle', b: [-w / 2, R + gap, w / 2, R + gap + h] },
          above: { x: 0, y: -(R + gap + h / 2), a: 'middle', b: [-w / 2, -(R + gap + h), w / 2, -(R + gap)] },
          right: { x: R + gap, y: 0, a: 'start', b: [R + gap, -h / 2, R + gap + w, h / 2] },
          left: { x: -(R + gap), y: 0, a: 'end', b: [-(R + gap + w), -h / 2, -(R + gap), h / 2] },
        };
        let order = ['below', 'above', 'right', 'left'];
        if (n.parent) {
          const dx = n.x - n.parent.x, dy = n.y - n.parent.y;
          order = Math.abs(dx) >= Math.abs(dy) ? (dx > 0 ? ['right', 'below', 'above', 'left'] : ['left', 'below', 'above', 'right'])
            : (dy > 0 ? ['below', 'right', 'left', 'above'] : ['above', 'right', 'left', 'below']);
        }
        for (const o of order) {
          const b = c[o].b, bb = [x + b[0] - pad, y + b[1] - pad, x + b[2] + pad, y + b[3] + pad];
          if (forced || !hits(bb, n)) { pick = c[o]; boxes.push([...bb, n]); break; }
        }
      }
      const key = pick ? `${pick.x.toFixed(1)}|${pick.y.toFixed(1)}|${pick.a}` : '';
      if (key === n.lkey) continue;
      n.lkey = key;
      n.lg.classList.toggle('off', !pick);
      if (pick) { n.tx.setAttribute('x', pick.x.toFixed(1)); n.tx.setAttribute('y', pick.y.toFixed(1)); n.tx.setAttribute('text-anchor', pick.a); }
    }
  };

  // ----- view -----
  let W = el.clientWidth || 800, H = el.clientHeight || 500;
  let view = store.view || null;
  const applyView = () => {
    root.setAttribute('transform', `translate(${view.x} ${view.y}) scale(${view.k})`);
    store.view = view;
    layoutLabels();
  };
  const fit = () => {
    let x0 = 1e9, y0 = 1e9, x1 = -1e9, y1 = -1e9;
    for (const n of g.nodes) { x0 = Math.min(x0, n.x - 40); x1 = Math.max(x1, n.x + 40); y0 = Math.min(y0, n.y - 40); y1 = Math.max(y1, n.y + 50); }
    const k = Math.max(0.3, Math.min(4, Math.min((W - 60) / (x1 - x0), (H - 60) / (y1 - y0), 1.6)));
    view = { k, x: W / 2 - ((x0 + x1) / 2) * k, y: H / 2 - ((y0 + y1) / 2) * k };
    applyView();
  };
  const ro = new ResizeObserver(() => {
    const w0 = W, h0 = H;
    W = el.clientWidth || W; H = el.clientHeight || H;
    svg.setAttribute('viewBox', `0 0 ${W} ${H}`);
    if (view && (W !== w0 || H !== h0)) { view.x += (W - w0) / 2; view.y += (H - h0) / 2; applyView(); } // keep the middle in the middle
    const sn = view && sel && g.byId.get(sel);
    if (sn) { const sx = sn.x * view.k + view.x, sy = sn.y * view.k + view.y; if (sx < 40 || sx > W - 40 || sy < 40 || sy > H - 40) { view.x = W / 2 - sn.x * view.k; view.y = H / 2 - sn.y * view.k; applyView(); } }
    if (!el.isConnected) ro.disconnect();
  });
  svg.setAttribute('viewBox', `0 0 ${W} ${H}`); ro.observe(el);

  // ----- drawing -----
  const draw = () => {
    for (const n of g.nodes) n.el.setAttribute('transform', `translate(${n.x.toFixed(1)} ${n.y.toFixed(1)})`);
    for (const e of g.edges) { e.el.setAttribute('x1', e.a.x.toFixed(1)); e.el.setAttribute('y1', e.a.y.toFixed(1)); e.el.setAttribute('x2', e.b.x.toFixed(1)); e.el.setAttribute('y2', e.b.y.toFixed(1)); }
    for (const n of g.nodes) store.pos.set(n.id, { x: n.x, y: n.y, pinned: n.pinned });
    store.alpha = alpha;
    layoutLabels();
  };

  // ----- simulation -----
  const step = () => {
    const N = g.nodes, n = N.length;
    for (const e of g.edges) {
      const dx = e.b.x - e.a.x, dy = e.b.y - e.a.y, d = Math.hypot(dx, dy) || 0.01;
      const f = ((d - e.len) / d) * (e.kind === 'spine' ? 0.12 : 0.3) * alpha, fx = dx * f, fy = dy * f;
      const wa = e.a.pinned ? 0 : 0.5, wb = e.b.pinned ? 0 : 0.5;
      e.a.vx += fx * wa * 2; e.a.vy += fy * wa * 2; e.b.vx -= fx * wb * 2; e.b.vy -= fy * wb * 2;
    }
    for (let i = 0; i < n; i++) {
      const a = N[i];
      for (let j = i + 1; j < n; j++) {
        const b = N[j];
        let dx = b.x - a.x, dy = b.y - a.y, d2 = dx * dx + dy * dy;
        if (d2 > 90000) continue;
        if (d2 < 1) { dx = Math.random() - 0.5; dy = Math.random() - 0.5; d2 = 1; }
        const d = Math.sqrt(d2), rs = a.r + b.r;
        const f = (150 * rs * alpha) / Math.max(d2, 100), fx = (dx / d) * f, fy = (dy / d) * f;
        a.vx -= fx; a.vy -= fy; b.vx += fx; b.vy += fy;
        const m = rs + 4;
        if (d < m) { const o = ((m - d) / d) * 0.5; if (!a.pinned) { a.x -= dx * o; a.y -= dy * o; } if (!b.pinned) { b.x += dx * o; b.y += dy * o; } }
      }
    }
    for (const a of N) {
      const an = anchors.get(a.pi); if (an) { a.vx += (an.x - a.x) * 0.012 * alpha; a.vy += (an.y - a.y) * 0.012 * alpha; }
      if (a.pinned || a === dragNode) { a.vx = a.vy = 0; continue; }
      a.vx *= 0.6; a.vy *= 0.6; a.x += a.vx; a.y += a.vy;
    }
    alpha *= 0.97;
  };

  const reduced = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  let dragNode = null;
  const loop = () => {
    if (!el.isConnected) return;
    if (alpha < 0.005) { alpha = 0; raf = 0; draw(); return; }
    if (!store.fitted && alpha < 0.08) { store.fitted = true; fit(); }
    step(); step(); draw();
    raf = requestAnimationFrame(loop);
  };
  const wake = (a) => { alpha = Math.max(alpha, a); if (!raf && !reduced) raf = requestAnimationFrame(loop); };
  const settle = () => { for (let i = 0; i < 300 && alpha >= 0.005; i++) { step(); alpha = Math.max(alpha, 0); } alpha = 0; };

  if (alpha > 0) { if (reduced) { const a0 = alpha; alpha = Math.max(a0, 1); settle(); } }
  if (!view) { fit(); } else applyView();
  if (reduced || alpha === 0) store.fitted = true;
  draw();
  if (alpha > 0 && !reduced) raf = requestAnimationFrame(loop);

  // ----- highlight -----
  const setSel = (id) => { sel = id || null; for (const n of g.nodes) n.el.classList.toggle('sel', n.id === sel); layoutLabels(); };
  const setHot = (n) => {
    if (hot === n) return; hot = n;
    el.classList.toggle('has-hot', !!n);
    const nb = new Set(); if (n) { nb.add(n); for (const e of g.edges) { if (e.a === n) nb.add(e.b); if (e.b === n) nb.add(e.a); } }
    for (const m of g.nodes) { m.el.classList.toggle('hl', nb.has(m)); m.el.classList.toggle('hot', m === n); }
    for (const e of g.edges) e.el.classList.toggle('hl', !!n && (e.a === n || e.b === n));
    layoutLabels();
    if (!n) tip.style.display = 'none';
  };
  const showTip = (n, ev) => {
    tip.textContent = n.tip; tip.style.display = 'block';
    const r = el.getBoundingClientRect();
    let x = ev.clientX - r.left + 14, y = ev.clientY - r.top + 14;
    x = Math.min(x, r.width - tip.offsetWidth - 6); y = Math.min(y, r.height - tip.offsetHeight - 6);
    tip.style.left = Math.max(4, x) + 'px'; tip.style.top = Math.max(4, y) + 'px';
  };
  setSel(sel);

  // ----- interaction -----
  const toWorld = (ev) => { const r = el.getBoundingClientRect(); return { x: (ev.clientX - r.left - view.x) / view.k, y: (ev.clientY - r.top - view.y) / view.k }; };
  let down = null;
  el.addEventListener('pointerdown', (ev) => {
    if (ev.target === fitBtn || ev.button > 0) return;
    const n = byEl(ev.target);
    down = { n, sx: ev.clientX, sy: ev.clientY, moved: false, vx: view.x, vy: view.y, off: null };
    if (n) { const w = toWorld(ev); down.off = { x: n.x - w.x, y: n.y - w.y }; }
    el.setPointerCapture(ev.pointerId); el.focus({ preventScroll: true });
  });
  el.addEventListener('pointermove', (ev) => {
    if (down) {
      const dx = ev.clientX - down.sx, dy = ev.clientY - down.sy;
      if (!down.moved && Math.hypot(dx, dy) > 4) { down.moved = true; if (down.n) { dragNode = down.n; setHot(down.n); tip.style.display = 'none'; } else el.classList.add('panning'); }
      if (down.moved) {
        if (down.n) { const w = toWorld(ev); down.n.x = w.x + down.off.x; down.n.y = w.y + down.off.y; down.n.pinned = true; wake(0.3); if (reduced) draw(); }
        else { view.x = down.vx + dx; view.y = down.vy + dy; applyView(); }
      }
      return;
    }
    const n = byEl(ev.target); setHot(n); if (n) showTip(n, ev);
  });
  const up = (ev) => {
    if (!down) return;
    const d = down; down = null; dragNode = null; el.classList.remove('panning');
    try { el.releasePointerCapture(ev.pointerId); } catch (e) {}
    if (d.moved) { draw(); return; }
    if (d.n) { setSel(d.n.id); onSelect && onSelect(d.n.id); } else { setSel(null); onSelect && onSelect(null); }
  };
  el.addEventListener('pointerup', up);
  el.addEventListener('pointercancel', up);
  el.addEventListener('pointerleave', () => { if (!down) setHot(null); });
  el.addEventListener('dblclick', (ev) => { const n = byEl(ev.target); if (n && n.pinned) { n.pinned = false; wake(0.3); draw(); } });
  el.addEventListener('wheel', (ev) => {
    ev.preventDefault();
    const r = el.getBoundingClientRect(), mx = ev.clientX - r.left, my = ev.clientY - r.top;
    const k = Math.max(0.3, Math.min(4, view.k * Math.exp(-ev.deltaY * (ev.ctrlKey ? 0.01 : 0.0015))));
    view.x = mx - ((mx - view.x) / view.k) * k; view.y = my - ((my - view.y) / view.k) * k; view.k = k;
    applyView();
  }, { passive: false });
  fitBtn.addEventListener('click', (ev) => { ev.stopPropagation(); fit(); });
  fitBtn.addEventListener('pointerdown', (ev) => ev.stopPropagation());
  el.addEventListener('keydown', (ev) => {
    if (ev.key === 'f' && !ev.metaKey && !ev.ctrlKey) fit();
    else if (ev.key === 'Escape') { setSel(null); onSelect && onSelect(null); }
  });
}
