/* ---------- chop page: a classic sampler's slice editor ----------
   A big zoomable waveform with coloured slice regions and numbered markers, an overview strip on top,
   and a strip of slice pads below that light up (with a playhead on the waveform) as slices play.
   D-pad on the waveform: ←→ pick a slice and play it, ↑↓ zoom, hold OK + ←→ move its start, Del removes it. */
const CHOP_BY = ['t', 'e', 'm'], OV_H = 16;
const CV = { cv: null, W: 0, H: 0, pi: -1, a: 0, b: 1, ph: null, raf: 0, drag: null, pinch: null, byWas: null };
const sliceCol = k => PAD_COLORS[((k % PAD_COLORS.length) + PAD_COLORS.length) % PAD_COLORS.length];
function sliceAt(c, f) { let k = -1; for (let i = 0; i < c.pts.length; i++) if (c.pts[i] <= f) k = i; return k; }
const msFrac = (s, ms) => ms / 1000 * s.sr / s.frames;
function sliceRate(pad) { return Math.pow(2, (pad.pitch + pad.fine / 100) / 12) * (pad.tempo ? P.bpm / pad.tempo : 1); }

// the slice waveform: on the Sound view's Chop page, and above the pads when the Pads screen is in Chop mode
function chopWave(pi) {
  const c = chopOf(pi); if (CV.pi !== pi) { CV.pi = pi; CV.a = 0; CV.b = 1; CV.ph = null; }
  if (c) UI.slice = clamp(UI.slice || 0, 0, c.pts.length - 1);
  const disp = h('div', 'scr disp chopwave'), cv = h('canvas', 'navc'); cv.setAttribute('aria-label', 'Slices'); disp.append(cv);
  const zb = h('div', 'zbtns'), zo = btn('−', () => chopZoom(2), 'key sm ic'), zi = btn('+', () => chopZoom(.5), 'key sm ic');
  zo.setAttribute('aria-label', 'Zoom out'); zi.setAttribute('aria-label', 'Zoom in'); zb.append(zo, zi); disp.append(zb);
  CV.cv = cv; bindChop(cv); return disp;
}
const chopShown = () => (UI.view === 'sound' && UI.snd === PG.CHOP) || (UI.view === 'pads' && !!padChop());
function chopAmt(pi, k) { const pad = P.pads[pi], c = pad.chop, t = k === 'sens';
  return makeCtl({ label: t ? 'Sensitivity' : 'Slices', key: pi + ':chop' + k, scope: 'pad:' + pi, min: t ? 0 : 2, max: t ? 1 : MAX_SLICES, step: t ? .01 : 1, coarse: t ? .05 : 1, big: t ? .2 : 4, def: t ? .5 : 16,
    fmt: v => t ? Math.round(v * 100) + '%' : String(v), get: () => c[k], set: v => { c[k] = v; chopLater(pi); },
    onStart: dpad => { if (!dpad) pushUndo('pad:' + pi); touchPad(pi); } }, 'knob'); }
// re-slicing reads the whole sound, so knob turns are gathered and done once the hand pauses
let chopT = 0;
function chopLater(pi) { clearTimeout(chopT); chopT = setTimeout(() => { const pad = P.pads[pi]; if (!pad.chop) return; rechop(pad, SAMPLES.get(pad.sample)); UI.slice = clamp(UI.slice, 0, pad.chop.pts.length - 1);
  syncPad(pi); markDirty(); refreshSlicePads(); drawChop(); UI.regs.forEach(r => r.upd && r.upd()); updatePanel(); }, 90); }
function setChop(pi, on) { const pad = P.pads[pi], s = SAMPLES.get(pad.sample); if (!s) { toast('Load a sound first'); return; }
  pushUndo('pad:' + pi); touchPad(pi); if (!pad.chop) { pad.chop = newChop(); rechop(pad, s); } pad.chop.on = on; UI.slice = 0; syncPad(pi); markDirty(); renderView(); }
function refreshSlicePads() { const c = chopOf(UI.pad), sp = document.querySelector('.sndpads'); if (sp && c && Math.floor(UI.slice / 8) !== +sp.dataset.bank) { renderView(); return; }   // a slice picked on the screen in the other bank brings that bank up
  document.querySelectorAll('.spad, .slp').forEach(b => { const k = +b.dataset.k, off = !c || k >= c.pts.length; b.disabled = off; b.classList.toggle('empty', off); b.classList.toggle('on', k === UI.slice); b.classList.toggle('sel', k === UI.slice);
    const nm = b.querySelector('.nm'); if (nm) { const pad = P.pads[UI.pad], sm = SAMPLES.get(pad.sample); nm.textContent = off || !sm ? '' : ((c.pts[k] - pad.start) * sm.frames / sm.sr).toFixed(2) + ' s'; } }); }

/* ---------- playing, selecting, zooming ---------- */
function playSlice(pi, k, gate) {
  ensureAudio(); const pad = P.pads[pi]; if (!pad.sample) return 0; ensureSample(pad.sample, true); const tag = tagSeq++;
  send({ t: 'hit', pad: pi, semi: k, vel: .9, tag, gate });
  if (T.playing && T.rec) recordNote(pi, k); else capHit(pi, k, .9);
  selectSlice(k); slicePlayed(pi, k, 0); return tag;
}
function selectSlice(k) { const c = chopOf(UI.pad); if (!c) return; UI.slice = clamp(k, 0, c.pts.length - 1); chopShow(UI.slice); refreshSlicePads(); if (UI.view === 'pads') refreshPadDots(); drawChop(); UI.regs.forEach(r => r.upd && r.upd()); updatePanel(); }
// the playhead runs across a slice for as long as it sounds (choke: a new slice takes over)
function slicePlayed(pi, k, delayMs) {
  if (!chopShown() || pi !== UI.pad) return; const pad = P.pads[pi], s = SAMPLES.get(pad.sample), c = chopOf(pi); if (!s || !c || k >= c.pts.length) return;
  const [a, b] = sliceRange(pad, k); CV.ph = { k, t0: performance.now() + delayMs, dur: (b - a) * s.frames / s.sr / sliceRate(pad) * 1000 };
  const el = UI.view === 'pads' ? document.querySelector(`.grid .pad[data-cell="${k}"]`) : document.querySelector(`.slp[data-k="${k}"], .spad[data-k="${k}"]`); if (el) { el.classList.add('hit'); clearTimeout(el._f); el._f = setTimeout(() => el.classList.remove('hit'), Math.max(90, delayMs + 90)); }
  if (!CV.raf) CV.raf = requestAnimationFrame(chopTick);
}
function chopTick() { CV.raf = 0; const ph = CV.ph; drawChop(); if (ph && performance.now() < ph.t0 + ph.dur) CV.raf = requestAnimationFrame(chopTick); else if (ph) { CV.ph = null; drawChop(); } }
function chopZoom(f) {
  const pad = P.pads[UI.pad], s = SAMPLES.get(pad.sample), c = chopOf(UI.pad); if (!s) return;
  let mid = (CV.a + CV.b) / 2; if (c) { const [a, b] = sliceRange(pad, UI.slice); mid = (a + b) / 2; }
  const wdt = clamp((CV.b - CV.a) * f, chopMinW(), 1); CV.a = clamp(mid - wdt / 2, 0, 1 - wdt); CV.b = CV.a + wdt; drawChop(); updatePanel();
}
function chopShow(k) { const pad = P.pads[UI.pad], c = chopOf(UI.pad); if (!c) return; const [a, b] = sliceRange(pad, k), wdt = CV.b - CV.a;
  if (a < CV.a || a > CV.b - wdt * .1) { CV.a = clamp(a - wdt * .25, 0, 1 - wdt); CV.b = CV.a + wdt; } }
function windowPeaks(s, a, b, W) {
  const key = a + ':' + b + ':' + W; if (s._wp && s._wp.key === key) return s._wp.arr;
  const d = s.data, ch = s.ch, n = s.frames, arr = new Float32Array(W * 2), i0 = a * n, span = (b - a) * n, stride = Math.max(1, Math.floor(span / W / 200));
  for (let x = 0; x < W; x++) { const j0 = Math.floor(i0 + x * span / W), j1 = Math.max(j0 + 1, Math.floor(i0 + (x + 1) * span / W)); let mn = 0, mx = 0;
    for (let i = j0; i < j1 && i < n; i += stride) { const v = d[i * ch] / 32768; if (v < mn) mn = v; if (v > mx) mx = v; } arr[x * 2] = mn; arr[x * 2 + 1] = mx; }
  s._wp = { key, arr }; return arr;
}

/* ---------- drawing ---------- */
function drawChop() {
  const cv = CV.cv; if (!cv || !cv.isConnected || !chopShown()) return;
  const r = innerBox(cv.parentNode), dpr = Math.min(2, window.devicePixelRatio || 1), W = Math.max(1, Math.round(r.width)), H = Math.max(1, Math.round(r.height)), small = H < 96;
  const zoomed = CV.b - CV.a < .999, OV_H = CV.ov = zoomed ? (small ? 8 : 14) : 0, FOOT = small ? 0 : 22;   // the overview strip only while zoomed in; the captions under it
  if (cv.width !== W * dpr || cv.height !== H * dpr) { cv.width = W * dpr; cv.height = H * dpr; } CV.W = W; CV.H = H;
  const g = cv.getContext('2d'); g.setTransform(dpr, 0, 0, dpr, 0, 0); g.fillStyle = COL.bg; g.fillRect(0, 0, W, H);
  const pi = UI.pad, pad = P.pads[pi], s = SAMPLES.get(pad.sample), c = chopOf(pi), sel = UI.slice, acc = engCol(pi);
  const txt = (t, x, y, col = COL.mute, al = 'left', sz = 10.5) => vText(g, t, x, y, col, al, sz, 400);
  if (!s) { txt('No sound on this pad', W / 2, H / 2, COL.dim, 'center', 11); return; }
  if (zoomed) { const opk = samplePeaks(s, W); for (let x = 0; x < W; x++) { const m = Math.max(-opk[x * 2], opk[x * 2 + 1]), k = c ? sliceAt(c, (x + .5) / W) : -1;
      g.fillStyle = k === sel && c ? acc : COL.ink; g.globalAlpha = k === sel && c ? .9 : .35; g.fillRect(x, OV_H / 2 - m * (OV_H / 2 - 1), 1, Math.max(1, m * (OV_H - 2))); }
    g.globalAlpha = 1; g.strokeStyle = COL.ink; g.lineWidth = 1; g.strokeRect(Math.round(CV.a * W) + .5, .5, Math.max(4, (CV.b - CV.a) * W) - 1, OV_H - 1); }
  // the sound as one outline, the slice lines in ink, the picked slice in colour
  const top = OV_H + (zoomed ? 3 : 4), bot = H - FOOT - 2, mid = (top + 14 + bot) / 2, amp = (bot - top - 14) / 2 * .92, span = CV.b - CV.a, X = f => (f - CV.a) / span * W;
  g.fillStyle = COL.line; g.fillRect(0, Math.round(mid), W, 1);
  const wp = windowPeaks(s, CV.a, CV.b, W), Xi = i => i;
  const [sa, sb] = c ? sliceRange(pad, sel) : [0, 0];
  if (c) { const x1 = X(sa), x2 = X(sb); g.fillStyle = acc; g.globalAlpha = .07; g.fillRect(x1, top, x2 - x1, bot - top); g.globalAlpha = 1; }
  sOutline(g, wp, 0, W - 1, Xi, mid, amp, COL.ink, 1, c ? .42 : .55);
  if (c) sOutline(g, wp, Math.max(0, Math.floor(X(sa))), Math.min(W - 1, Math.ceil(X(sb))), Xi, mid, amp, acc, 1.4, 1);
  g.fillStyle = 'rgba(0,0,0,.55)'; const xs = X(pad.start), xe = X(pad.end); if (xs > 0) g.fillRect(0, top, xs, bot - top); if (xe < W) g.fillRect(xe, top, W - xe, bot - top);
  if (c) c.pts.forEach((v, k) => { const x = Math.round(X(v)); if (x < -20 || x > W) return; const on = k === sel;
    g.fillStyle = on ? acc : COL.ink; g.globalAlpha = on ? 1 : .45; g.fillRect(x - (on ? .5 : 0), top, on ? 1.5 : 1, bot - top); g.globalAlpha = 1;
    txt(String(k + 1), x + 3, top + 7, on ? acc : COL.mute, 'left', 10);
    if (on && NAV.held) { g.fillStyle = acc; g.beginPath(); g.moveTo(x - 6, bot - 14); g.lineTo(x - 13, bot - 9); g.lineTo(x - 6, bot - 4); g.moveTo(x + 6, bot - 14); g.lineTo(x + 13, bot - 9); g.lineTo(x + 6, bot - 4); g.fill(); } });
  const ph = CV.ph; if (ph && c) { const f = (performance.now() - ph.t0) / ph.dur; if (f >= 0 && f <= 1) { const [a, b] = sliceRange(pad, ph.k), x = X(a + (b - a) * f); g.fillStyle = COL.ink; g.fillRect(x - .75, top, 1.5, bot - top); } }
  if (!FOOT) return;
  const by = c ? ({ t: 'by hits', e: 'even', m: 'moved by hand' })[c.by] : '', sec = v => ((v - pad.start) * s.frames / s.sr).toFixed(2) + ' s';
  if (c) sndCap(g, W, H, [`${c.pts.length} slices`, by, ...(c.choke ? ['choke'] : []), ...(pad.tempo ? [`${pad.tempo} → ${P.bpm} bpm`] : [])], `slice ${sel + 1} · ${sec(sa)}`);
  else sndCap(g, W, H, 'not chopped · pick how to slice it below', pad.tempo ? `${pad.tempo} → ${P.bpm} bpm` : '');
}

// a small fine-line drawing of how a way of chopping cuts a sound: lines on the hits of a beat, or evenly spaced
function chopGlyph(by, div) {
  const W = 96, H = 30, m = H / 2, hits = [0, .19, .31, .5, .62, .69, .81], lv = [1, .5, .8, .95, .45, .7, .55];
  const amp = x => { let a = .04; hits.forEach((t, i) => { const d = x / W - t; if (d >= 0) a = Math.max(a, lv[i] * Math.exp(-d * 13)); }); return a * (m - 2); };   // a beat's outline: each hit, then dying away
  let up = '', dn = ''; for (let x = 0; x <= W; x += 1) { const a = amp(x).toFixed(1); up += `${x ? 'L' : 'M'}${x} ${(m - a).toFixed(1)}`; dn = `L${x} ${(m + +a).toFixed(1)}` + dn; }
  const xs = by === 't' ? hits.map(t => t * W) : Array.from({ length: div }, (_, i) => i * W / div);
  return `<svg class="cgl" viewBox="0 0 ${W} ${H}" preserveAspectRatio="none" aria-hidden="true"><path d="${up}${dn}Z"/>${xs.map(x => `<line x1="${(x + .5).toFixed(1)}" y1="1" x2="${(x + .5).toFixed(1)}" y2="${H - 1}"/>`).join('')}</svg>`;
}

/* ----- the Chop page: the slices on the screen, how to slice on the keys, the picked slice on the knobs ----- */
function chopBy(pi, by, div) { const pad = P.pads[pi], s = SAMPLES.get(pad.sample); if (!s) { toast('Load a sound first'); return; } const c0 = chopOf(pi);
  pushUndo('pad:' + pi); touchPad(pi);
  if (c0 && c0.by === by && (by !== 'e' || c0.div === div)) { pad.chop.on = false; }   // the lit key again: chop off (the slices are kept for next time)
  else { if (!pad.chop) pad.chop = newChop(); const c = pad.chop; c.on = true; c.by = by; if (div) c.div = div; rechop(pad, s); UI.slice = 0; }
  syncPad(pi); markDirty(); renderView(); }
function sliceKnob(pi, end) { const pad = P.pads[pi], s = SAMPLES.get(pad.sample), c = chopOf(pi);
  const which = () => { const k = clamp(UI.slice, 0, c.pts.length - 1); return end ? (k + 1 < c.pts.length ? k + 1 : -1) : k; };   // -1: the last slice's end is the sound's End
  return makeCtl({ label: end ? 'Slice end' : 'Slice start', key: pi + ':slice' + (end ? 'b' : 'a'), scope: 'pad:' + pi, min: 0, max: 1, step: .0002, coarse: .002, big: .02, def: 0,
    fmt: v => ((v - pad.start) * s.frames / s.sr).toFixed(2) + ' s', get: () => { const j = which(); return j < 0 ? pad.end : c.pts[j]; },
    set: v => { const j = which(); if (j < 0) { pad.end = clamp(v, c.pts[c.pts.length - 1] + msFrac(s, 2), 1); syncPad(pi); markDirty(); drawChop(); return; } UI.pad = pi; moveSlice(j, v, true); },
    onStart: dpad => { if (!dpad) pushUndo('pad:' + pi); touchPad(pi); }, onEnd: () => renderView() }, 'knob'); }
function renderChopPage(w, pi, tabs) {
  const pad = P.pads[pi], s = SAMPLES.get(pad.sample), c = chopOf(pi), disp = chopWave(pi), g = h('div', 'kgrid');
  const tempo = makeCtl({ label: 'Tempo', key: pi + ':tempo', scope: 'pad:' + pi, min: 0, max: 300, step: .1, coarse: 1, big: 10, def: 0, fmt: v => v < 20 ? 'Off' : v.toFixed(1) + ' bpm',
    get: () => pad.tempo, set: v => { touchPad(pi); pad.tempo = v < 20 ? 0 : v; syncPad(pi); markDirty(); drawChop(); }, onStart: dpad => { if (!dpad) pushUndo('pad:' + pi); } }, 'knob');
  // chopped: the slice's own knobs on top, and the slices to play as pads where the second row of knobs would be (Choke, Tempo and Stretch are in Tools)
  if (c) g.append(c.by === 'e' ? chopAmt(pi, 'div') : cellBtn('Slices', String(c.pts.length), () => openChopTools(pi)),
    c.by === 't' ? chopAmt(pi, 'sens') : selEl('Choke', ['Off', 'On'], () => c.choke ? 1 : 0, i => { pushUndo('pad:' + pi); c.choke = !!i; syncPad(pi); markDirty(); drawChop(); }), sliceKnob(pi, false), sliceKnob(pi, true));
  // not chopped: one row like the chopped page's: where in the sound to slice, and its tempo (Tools is on the keys)
  else g.append(padParam(pi, 'start', { label: 'Start', step: .001, coarse: .01, big: .05, def: 0, fmt: v => (v * 100).toFixed(1) + '%', after: drawChop }),
    padParam(pi, 'end', { label: 'End', step: .001, coarse: .01, big: .05, def: 1, fmt: v => (v * 100).toFixed(1) + '%', after: drawChop }), tempo, cellBtn('Stretch', stretchLabel(pad), () => openStretch(pi)));
  sndInst(w, pi, { tabs, body: [disp], grid: g });
  if (c) {   // the slices as pads, eight at a time (1–4 on the bottom row, like the Pads page), with the two banks' keys beside them
    const n = c.pts.length, bank = n > 8 ? clamp(Math.floor(UI.slice / 8), 0, 1) : 0, box = h('div', 'sndpads'), pads = h('div', 'spads'); box.dataset.bank = bank; box.style.setProperty('--pc', engCol(pi));
    for (const j of [4, 5, 6, 7, 0, 1, 2, 3]) { const k = bank * 8 + j;
      const off = k >= n, b = h('button', 'pad slp' + (k === UI.slice ? ' sel' : '') + (off ? ' empty' : ''), `<i class="pf"></i><span class="pn">${k + 1}</span><span class="nm">${off ? '' : ((c.pts[k] - pad.start) * s.frames / s.sr).toFixed(2) + ' s'}</span>`); b.dataset.k = k; b.disabled = off;   // drawn like the Pads page's pads: number, then where the slice starts b.setAttribute('aria-label', 'Slice ' + (k + 1));
      b.addEventListener('pointerdown', e => { e.preventDefault(); b._pd = Date.now(); b._tag = playSlice(pi, k); });
      const up = () => { if (b._tag && P.pads[pi].mode !== 'one') send({ t: 'rel', tag: b._tag, rel: P.pads[pi].rel }); b._tag = 0; };
      b.addEventListener('pointerup', up); b.addEventListener('pointercancel', up);
      b.addEventListener('click', () => { if (Date.now() - (b._pd || 0) < 800) return; playSlice(pi, k, .25); });   // d-pad OK, keyboard
      pads.append(b); }
    const bk = h('div', 'sbanks'); [['9–16', 1], ['1–8', 0]].forEach(([l, i]) => { const kb = btn(l, () => { if (Math.floor(UI.slice / 8) !== i) { UI.slice = Math.min(i * 8, n - 1); renderView(); } }, 'key sm lamp' + (bank === i ? ' on' : '')); kb.disabled = i === 1 && n <= 8; kb.setAttribute('aria-label', 'Slices ' + l); bk.append(kb); });
    box.append(pads, bk); w.append(box); }
  else {   // not chopped: the three ways to slice it as big pads where the slices will be, each drawn the way it cuts
    const box = h('div', 'sndpads chopgo'), pads = h('div', 'spads'); box.style.setProperty('--pc', engCol(pi));
    for (const [by, div, label] of [['t', 0, 'By hits'], ['e', 8, 'Even 8'], ['e', 16, 'Even 16']]) {
      const b = h('button', 'pad slp cgo', `<span class="pn">${by === 't' ? 'each hit' : div + ' equal'}</span>${chopGlyph(by, div)}<span class="nm">${label}</span>`);
      b.setAttribute('aria-label', 'Chop ' + label); b.addEventListener('click', () => chopBy(pi, by, div || undefined)); pads.append(b); }
    box.append(pads); w.append(box); }
  const on = (by, div) => !!c && c.by === by && (by !== 'e' || c.div === div);
  sndKeys(w, [['By hits', () => chopBy(pi, 't'), on('t')], ['Even 8', () => chopBy(pi, 'e', 8), on('e', 8)], ['Even 16', () => chopBy(pi, 'e', 16), on('e', 16)], '|', ['To pads', () => c ? spreadSlices(pi) : toast('Chop it first: By hits, Even 8 or Even 16')], ['Tools ›', () => openChopTools(pi)]]);
  requestAnimationFrame(drawChop);
}

/* ---------- touch: tap a slice to play it, drag a marker to move it, drag the overview or the wave to scroll; two fingers zoom and scroll, like the timeline ---------- */
// the shortest window: 256 frames
const chopMinW = () => { const s = SAMPLES.get(P.pads[UI.pad].sample); return s ? Math.min(1, 256 / s.frames) : 1; };
// zoom to a width, keeping the sample position f at screen fraction xf
function chopWindow(wdt, f, xf) { wdt = clamp(wdt, chopMinW(), 1); CV.a = clamp(f - xf * wdt, 0, 1 - wdt); CV.b = CV.a + wdt; drawChop(); }
function bindChop(cv) {
  const local = e => { const r = cv.getBoundingClientRect(); return { x: e.clientX - r.left, y: e.clientY - r.top }; }, ptrs = new Map();
  cv.addEventListener('pointerdown', e => { e.preventDefault(); ensureAudio(); try { cv.setPointerCapture(e.pointerId); } catch (_) {} const p0 = local(e); ptrs.set(e.pointerId, p0);
    if (ptrs.size === 2) { const d = CV.drag; if (d && d.pushed) { const u = UNDO.pop(); if (u) scopeSet(u.scope, JSON.parse(u.data)); }   // a marker drag that turned into a pinch is undone
      const [a, b] = [...ptrs.values()], span = CV.b - CV.a, cx = (a.x + b.x) / 2; CV.drag = null; CV.pinch = { dx0: Math.abs(a.x - b.x), w0: span, f0: CV.a + cx / CV.W * span }; return; }
    if (ptrs.size > 1 || CV.pinch) return;
    const { x, y } = p0, c = chopOf(UI.pad), span = CV.b - CV.a; let d = { id: e.pointerId, x0: x, a0: CV.a, moved: false, kind: 'tap' };
    if (CV.ov && y < CV.ov + 3) { d.kind = 'ov'; chopCenter(x / CV.W); }
    else if (c) { let best = 14, k = -1; c.pts.forEach((v, i) => { const dd = Math.abs((v - CV.a) / span * CV.W - x); if (dd < best) { best = dd; k = i; } });
      if (k >= 0) { d.kind = 'mk'; d.k = k; selectSlice(k); } }
    CV.drag = d; });
  cv.addEventListener('pointermove', e => { if (!ptrs.has(e.pointerId)) return; ptrs.set(e.pointerId, local(e));
    const pz = CV.pinch; if (pz) { if (ptrs.size < 2) return; const [a, b] = [...ptrs.values()], dx = Math.abs(a.x - b.x), cx = (a.x + b.x) / 2;
      chopWindow(pz.dx0 > 40 ? pz.w0 * pz.dx0 / Math.max(1, dx) : pz.w0, pz.f0, cx / CV.W); return; }
    const d = CV.drag; if (!d || e.pointerId !== d.id) return; const { x } = local(e); if (!d.moved && Math.abs(x - d.x0) > 6) d.moved = true; if (!d.moved) return;
    if (d.kind === 'ov') { chopCenter(x / CV.W); return; }
    if (d.kind === 'tap') { const span = CV.b - CV.a; CV.a = clamp(d.a0 - (x - d.x0) / CV.W * span, 0, 1 - span); CV.b = CV.a + span; drawChop(); return; }
    if (d.kind === 'mk') { if (!d.pushed) { pushUndo('pad:' + UI.pad); touchPad(UI.pad); d.pushed = true; d.by = chopOf(UI.pad).by; }
      moveSlice(d.k, CV.a + x / CV.W * (CV.b - CV.a), true); } });
  const up = e => { if (!ptrs.delete(e.pointerId)) return; if (CV.pinch) { if (!ptrs.size) { CV.pinch = null; updatePanel(); } return; }
    const d = CV.drag; if (!d || e.pointerId !== d.id) return; CV.drag = null; const { x } = local(e), c = chopOf(UI.pad);
    if (d.kind === 'tap' && !d.moved) { if (c) { const k = sliceAt(c, CV.a + x / CV.W * (CV.b - CV.a)); if (k >= 0) playSlice(UI.pad, k, .25); } else audition(UI.pad); }
    if (d.kind === 'mk') { if (d.pushed) { if (d.by !== 'm') renderView(); else UI.regs.forEach(r => r.upd && r.upd()); } playSlice(UI.pad, d.k, .25); } };
  cv.addEventListener('pointerup', up); cv.addEventListener('pointercancel', up);
  cv.addEventListener('wheel', e => { e.preventDefault(); const span = CV.b - CV.a, xf = clamp(local(e).x / CV.W, 0, 1);
    if (e.ctrlKey || e.metaKey) chopWindow(span * Math.exp(e.deltaY * .01), CV.a + xf * span, xf);
    else { const dd = Math.abs(e.deltaX) > Math.abs(e.deltaY) ? e.deltaX : e.deltaY; CV.a = clamp(CV.a + dd / CV.W * span, 0, 1 - span); CV.b = CV.a + span; drawChop(); } }, { passive: false });
}
function chopCenter(f) { const span = CV.b - CV.a; CV.a = clamp(f - span / 2, 0, 1 - span); CV.b = CV.a + span; drawChop(); }
// moves a slice start, keeping 2 ms clear of its neighbours; any hand edit makes the slicing manual
function moveSlice(k, f, absolute) {
  const pad = P.pads[UI.pad], c = pad.chop, s = SAMPLES.get(pad.sample), gap = msFrac(s, 2), n = c.pts.length;
  const lo = k > 0 ? c.pts[k - 1] + gap : 0, hi = k + 1 < n ? c.pts[k + 1] - gap : pad.end - gap;
  c.pts[k] = clamp(absolute ? f : c.pts[k] + f, lo, Math.max(lo, hi)); c.by = 'm'; syncPad(UI.pad); markDirty(); drawChop(); refreshSlicePads(); updatePanel();
}

/* ---------- d-pad on the waveform ---------- */
const chopCtl = {
  c() { return chopOf(UI.pad); },
  okOnDown: true,
  hasSel() { return !!this.c(); },
  sec() { const pad = P.pads[UI.pad], s = SAMPLES.get(pad.sample); return ((this.c().pts[UI.slice] - pad.start) * s.frames / s.sr).toFixed(3) + 's'; },
  info() { const c = this.c(); if (!c) return 'Not chopped · By hits, Even 8 or Even 16 below'; return `Slice ${UI.slice + 1}/${c.pts.length} · ${this.sec()} · ←→ pick · ↑↓ zoom · hold OK to move`; },
  heldInfo() { return `Moving slice ${UI.slice + 1} · ${this.sec()} · ←→ ${UI.fine === 2 ? '0.1' : UI.fine ? '1' : '5'} ms, Shift 25 ms`; },
  hz(d, sh) { const c = this.c(); if (!c) return;
    if (NAV.held) { const s = SAMPLES.get(P.pads[UI.pad].sample); moveSlice(UI.slice, d * msFrac(s, UI.fine === 2 ? .1 : UI.fine ? 1 : sh ? 25 : 5)); chopShow(UI.slice); drawChop(); }
    else playSlice(UI.pad, clamp(UI.slice + d, 0, c.pts.length - 1), .25); },
  left(h, sh) { this.hz(-1, sh); }, right(h, sh) { this.hz(1, sh); },
  up() { if (!NAV.held) chopZoom(.5); }, down() { if (!NAV.held) chopZoom(2); },
  ok() { if (this.c()) playSlice(UI.pad, UI.slice, .25); },
  holdStart() { pushUndo('pad:' + UI.pad); touchPad(UI.pad); CV.byWas = this.c().by; },
  holdEnd() { const c = this.c(); if (c && CV.byWas !== c.by) renderView(); },
  back() { return false; },
  del() { const c = this.c(); if (!c || c.pts.length < 2) return; pushUndo('pad:' + UI.pad); touchPad(UI.pad); c.pts.splice(UI.slice, 1); c.by = 'm'; UI.slice = Math.max(0, UI.slice - 1); syncPad(UI.pad); markDirty(); renderView(); }
};

function openChopTools(pi) {
  const pad = P.pads[pi], s = SAMPLES.get(pad.sample), c = chopOf(pi);
  if (!s) { toast('Load a sound first'); return; }
  openSheet(padLabel(pi) + ' chop tools', card => {
    const top = h('div', 'g2');
    top.append(btn(c ? 'Chop: on' : 'Chop: off', () => { closeSheet(); setChop(pi, !c); }, 'btn' + (c ? ' on' : '')));
    if (c) top.append(btn(c.choke ? 'Choke: on' : 'Choke: off', () => { pushUndo('pad:' + pi); c.choke = !c.choke; syncPad(pi); markDirty(); closeSheet(); drawChop(); }, 'btn' + (c.choke ? ' on' : '')));
    card.append(top);
    const dur = (pad.end - pad.start) * s.frames / s.sr; card.append(h('div', 'sec', 'Fit to tempo: how long is this sound?'));
    const fit = h('div', 'g2'); fit.append(btn('Off', () => { pushUndo('pad:' + pi); pad.tempo = 0; syncPad(pi); markDirty(); closeSheet(); renderView(); }, 'btn' + (pad.tempo ? '' : ' on')));
    for (const [beats, l] of [[1, '1 beat'], [2, '2 beats'], [4, '1 bar'], [8, '2 bars'], [16, '4 bars'], [32, '8 bars']]) { const bpm = beats * 60 / dur; if (bpm < 20 || bpm > 300) continue;
      fit.append(btn(`${l} · ${bpm.toFixed(1)} BPM`, () => { pushUndo('pad:' + pi); touchPad(pi); pad.tempo = Math.round(bpm * 10) / 10; syncPad(pi); markDirty(); closeSheet(); renderView(); toast(pad.wm && pad.wm !== 'Repitch' ? `Stretches (${pad.wm}) from ${pad.tempo} to ${P.bpm} BPM` : `Plays at ${P.bpm} BPM by repitching from ${pad.tempo}`); }, 'btn' + (Math.abs(pad.tempo - bpm) < .06 ? ' on' : ''))); }
    card.append(fit);
    { const sb = h('div', 'g2'); sb.append(btn('Stretch: ' + (pad.wm || 'Repitch'), () => { closeSheet(); openStretch(pi); }, 'btn' + (pad.wm && pad.wm !== 'Repitch' ? ' on' : ''))); card.append(sb); }
    if (!c) return;
    card.append(h('div', 'sec', 'Slices'));
    const g = h('div', 'g2'), n = c.pts.length, k = clamp(UI.slice, 0, n - 1);
    const manual = fn => () => { pushUndo('pad:' + pi); touchPad(pi); fn(); c.by = 'm'; syncPad(pi); markDirty(); closeSheet(); renderView(); };
    const add = btn(`Split slice ${k + 1}`, manual(() => { const [a, b] = sliceRange(pad, k); c.pts.splice(k + 1, 0, (a + b) / 2); UI.slice = k + 1; })); add.disabled = n >= MAX_SLICES;
    const rem = btn(`Remove slice ${k + 1}`, manual(() => { c.pts.splice(k, 1); UI.slice = Math.max(0, k - 1); })); rem.disabled = n < 2;
    g.append(add, rem, btn('Spread to pads', () => { closeSheet(); spreadSlices(pi); }));
    card.append(g);
  });
}
