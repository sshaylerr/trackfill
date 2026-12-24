/* ---------- handles on the effect screens ----------
   The pictures (ui/fxvis.js) list what a finger can move (cv._grips); this moves it. A handle goes as far as the finger does, from where it is
   (it never jumps to the touch), and turns its knob along with it: the same undo, the same recording, Fine works too. The way the finger sets off
   leads; the other direction joins in only once it is clearly meant, so pulling a gain up does not nudge its frequency. */
const GRIP_R = 46, GRIP_GO = 4, GRIP_JOIN = 12;   // px: how near a touch must land, when a drag starts, when the second direction joins in
const CON_SLOT = 8, BUS_SLOT = 9;   // where a channel's console EQ and bus compressor sit among its effect slots
const slotFx = (c, s) => P.chans[c] && (s === CON_SLOT ? P.chans[c].eq : s === BUS_SLOT ? P.chans[c].bus : P.chans[c].fx[s]), slotParams = (f, s) => s === CON_SLOT ? conEqP(f) : s === BUS_SLOT ? conBusP(f) : fxParams(f);
const fxCtl = n => { for (const el of document.querySelectorAll('#view .pxdev [data-p]')) if (el.dataset.p === n) return el._reg || null; return null; };
function fxSetParam(c, s, i, v) { const f = slotFx(c, s), q = slotParams(f, s)[i], key = `${c}.${s}.${i}`, r = fxCtl(q.n);
  if (q.opts) { const n = q.opts.length, nv = optVal(clamp(Math.round(v * (n - 1)), 0, n - 1), n); if (Math.abs(nv - f.p[i]) < 1e-6) return; f.p[i] = nv; sendParam(key, nv); if (r) { r.upd(); if (r.el._paint) r.el._paint(); } markDirty(); haptic(); }
  else if (r && r.edit) r.setv(v); else { tfSetBase(P, key, v); sendParam(key, v); if (T.playing && T.rec) recAuto(key, v); markDirty(); }
  if (UI.panel) updatePanel(); }
// the value that stands at t: pos(v) runs one way as v goes from 0 to 1, or stops at each setting of a choice
function gripInv(pos, t, q) {
  if (q.opts) { let best = 0, bd = 1e9; const n = q.opts.length; for (let k = 0; k < n; k++) { const d = Math.abs(pos(optVal(k, n)) - t); if (d < bd) { bd = d; best = k; } } return optVal(best, n); }
  const a = pos(0), b = pos(1), up = b >= a; if (up ? t <= a : t >= a) return 0; if (up ? t >= b : t <= b) return 1;
  let lo = 0, hi = 1; for (let k = 0; k < 24; k++) { const m = (lo + hi) / 2; if ((pos(m) < t) === up) lo = m; else hi = m; } return (lo + hi) / 2; }
function bindGrips(cv, c, s, redraw) {
  const ps = new Map(), F = () => slotFx(c, s), PR = () => slotParams(F(), s), loc = (x, y) => { const r = cv.getBoundingClientRect(); return [x - r.left, y - r.top]; }, iOf = n => PR().findIndex(q => q.n === n); let d = null, tap = { t: 0, id: '' }, off = 0;
  const near = (x, y) => { const G = cv._grips || [], L = G.map(q => ({ q, d: q.zone ? (x >= q.zone[0] && x < q.zone[1] ? 0 : 1e9) : Math.hypot(q.x - x, q.y - y) })).filter(o => o.q.draw !== false && o.d <= (o.q.r || GRIP_R)).sort((a, b) => a.d - b.d).map(o => o.q);
    if (L.length) return [L[0], ...L.slice(1).filter(q => q.dir && L[0].dir && Math.hypot(q.x - L[0].x, q.y - L[0].y) < 16)]; const any = G.find(q => q.any); return any ? [any] : []; };   // two on one spot: which one, the first move says
  const show = (id, list, hold) => { clearTimeout(off); cv._drag = { id, show: list }; cv._hold = hold || 0; }, rest = () => { clearTimeout(off); cv._hold = 0; off = setTimeout(() => { cv._drag = null; if (cv.isConnected) redraw(); }, 700); redraw(); };
  const live = (i, on) => { if (!PR()[i].opts) send({ t: 'live', key: `${c}.${s}.${i}`, on }); };
  const wake = (a, to) => { a.on = true; a.acc = to; live(a.i, true); };
  const begin = (dx, dy) => { const flat = Math.abs(dx) > Math.abs(dy), way = flat ? (dx > 0 ? 'r' : 'l') : dy > 0 ? 'd' : 'u', q = d.q = d.L.find(q => q.dir === way) || d.L[0], pr = PR(), ax = [];
    if (q.px) { const i = iOf(q.px); if (i >= 0) ax.push({ i, x: true, q: pr[i], pos: q.xOf, wrap: q.wrap && q.kx }); } if (q.py) { const i = iOf(q.py); if (i >= 0) ax.push({ i, x: false, q: pr[i], pos: q.yOf }); }
    d.A = q.px && q.px === q.py ? ax.filter(a => a.x === flat) : ax; if (!d.A.length) return false; for (const a of d.A) { a.v0 = F().p[a.i] ?? a.q.d; a.p0 = a.wrap ? 0 : a.pos(a.v0); a.acc = 0; a.on = false; }
    pushUndo('chan:' + c); d.on = true; const lead = d.A.find(a => a.x === flat); if (lead) wake(lead, 0); show(q.id, d.A.map(a => a.i), q.hold); return true; };
  const move = (ex, ey) => { const fine = UI.fine === 2 ? .04 : UI.fine ? .12 : 1; for (const a of d.A) { a.acc += (a.x ? ex : ey) * fine; if (!a.on) { if (Math.abs(a.acc) < GRIP_JOIN * fine) continue; wake(a, 0); }
      const v = a.wrap ? (((a.v0 + a.acc / a.wrap) % 1) + 1) % 1 : gripInv(a.pos, a.p0 + a.acc, a.q); if (Math.abs(v - F().p[a.i]) > 1e-5) fxSetParam(c, s, a.i, v); } redraw(); };
  const finish = () => { if (d && d.on) { for (const a of d.A || []) if (a.on) live(a.i, false); if (d.pin) live(d.pin.i, false); UI.autoRec = null; rest(); } d = null; };
  const span = () => { const [a, b] = [...ps.values()]; return Math.max(12, Math.hypot(a[0] - b[0], a[1] - b[1])); };
  cv.style.touchAction = 'none';
  cv.addEventListener('pointerdown', e => { const f = F(); if (!f) return; e.preventDefault(); ps.set(e.pointerId, [e.clientX, e.clientY]); try { cv.setPointerCapture(e.pointerId); } catch (_) {}
    if (ps.size === 2) { // a second finger: pinch
      const [a, b] = [...ps.values()], mid = loc((a[0] + b[0]) / 2, (a[1] + b[1]) / 2), q = d && d.q && d.q.pq ? d.q : near(...mid)[0]; if (!q || !q.pq) return; const i = iOf(q.pq); if (i < 0) return;
      if (d && d.on) { for (const a of d.A) if (a.on) { live(a.i, false); a.on = false; } } else pushUndo('chan:' + c); d = { on: true, q, A: [], L: [q], pin: { i, v0: f.p[i], w: span() } }; live(i, true); show(q.id, [i], q.hold); redraw(); return; }
    if (ps.size > 2 || d) return; const [x, y] = loc(e.clientX, e.clientY), L = near(x, y); if (!L.length) return; d = { id: e.pointerId, L, q: L[0], x: e.clientX, y: e.clientY, lx: e.clientX, ly: e.clientY, on: false, at: [x, y] };
    if (L[0].pick) { const i = iOf(L[0].px); pushUndo('chan:' + c); fxSetParam(c, s, i, L[0].pick(x, y)); redraw(); }
    else if (L[0].band != null && (UI.eqBand | 0) !== L[0].band) { UI.eqBand = L[0].band; haptic(); fxRegrid(); redraw(); } });
  cv.addEventListener('pointermove', e => { const p = ps.get(e.pointerId); if (!p) return; p[0] = e.clientX; p[1] = e.clientY; if (!d || !F()) return;
    if (d.pin) { if (ps.size < 2) return; fxSetParam(c, s, d.pin.i, clamp(d.pin.v0 + d.q.pk * Math.log2(span() / d.pin.w), 0, 1)); redraw(); return; }
    if (e.pointerId !== d.id) return; if (d.q.pick) { fxSetParam(c, s, iOf(d.q.px), d.q.pick(...loc(e.clientX, e.clientY))); redraw(); return; }
    if (!d.on) { const dx = e.clientX - d.x, dy = e.clientY - d.y, far = Math.hypot(dx, dy); if (far < GRIP_GO || d.none) return; if (!begin(dx, dy)) { d.none = true; return; } d.lx = d.x + dx * GRIP_GO / far; d.ly = d.y + dy * GRIP_GO / far; }   // a quick finger loses only those first pixels
    move(e.clientX - d.lx, e.clientY - d.ly); d.lx = e.clientX; d.ly = e.clientY; });
  const up = e => { if (!ps.delete(e.pointerId) || !d) return; if (d.pin) { finish(); return; } if (e.pointerId !== d.id) return;
    if (!d.on && !d.none && e.type === 'pointerup') { const q = d.q, now = performance.now(), on = q.r || q.zone || Math.hypot(q.x - d.at[0], q.y - d.at[1]) <= GRIP_R;
      if (q.tap) { const r = fxCtl(q.tap); if (r) r.el.click(); redraw(); }
      else if (q.reset && on && tap.id === q.id && now - tap.t < 320) { const pr = PR(), L = q.reset.map(iOf).filter(i => i >= 0); pushUndo('chan:' + c); for (const i of L) fxSetParam(c, s, i, pr[i].d); show(q.id, L); rest(); hint(q.reset.join(' and ') + ' reset'); tap = { t: 0, id: '' }; d = null; return; }
      tap = { t: now, id: q.id }; }
    finish(); };
  cv.addEventListener('pointerup', up); cv.addEventListener('pointercancel', up);
}
