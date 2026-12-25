/* ---------- chop page: a classic sampler's slice editor ----------
   A big zoomable waveform with coloured slice regions and numbered markers, an overview strip on top,
   and a strip of slice pads below that light up (with a playhead on the waveform) as slices play.
   D-pad on the waveform: ←→ pick a slice and play it, ↑↓ zoom, hold OK + ←→ move its start, Del removes it. */
const CHOP_BY = ['t', 'e', 'm'], OV_H = 16;
const CV = { cv: null, W: 0, H: 0, pi: -1, a: 0, b: 1, ph: null, raf: 0, drag: null, pinch: null, byWas: null };
const sliceCol = k => PAD_COLORS[((k % PAD_COLORS.length) + PAD_COLORS.length) % PAD_COLORS.length];
function sliceAt(c, f) { let k = -1; for (let i = 0; i < c.pts.length; i++) if (c.pts[i] <= f) k = i; return k; }
const msFrac = (s, ms) => ms / 1000 * s.sr / s.frames;
// how fast the sound goes by, against its own time (k: a slice, with its own pitch): a stretched one keeps its speed whatever the pitch
function sliceRate(pad, k = -1) { if (pad.stx && stretchNeeded(pad)) return Math.pow(2, sliceOwn(k < 0 ? null : pad.chop, k).p / 12) / stretchRatio(pad, P.bpm); return Math.pow(2, (pad.pitch + pad.fine / 100 + sliceOwn(k < 0 ? null : pad.chop, k).p) / 12) * (pad.tempo ? P.bpm / pad.tempo : 1); }
// where a slice starts, in beats when the sound's tempo is known, else in seconds; and what is its own: turned round, up or down
function sliceName(pi, k) { const pad = P.pads[pi], s = SAMPLES.get(pad.sample), t = (pad.chop.pts[k] - pad.start) * s.frames / s.sr; if (!(pad.tempo > 0)) return t.toFixed(2) + ' s';
  const x = 1 + t * pad.tempo / 60, r = Math.round(x * 4) / 4; return 'Beat ' + (Math.abs(x - r) < .06 ? String(r) : x.toFixed(2)); }
function sliceMark(c, k) { const q = sliceOwn(c, k); return [q.r ? '◀' : '', q.p ? (q.p > 0 ? '+' : '−') + Math.abs(q.p) : ''].filter(Boolean).join(' '); }

// the slice waveform: on the Sound view's Chop page, and above the pads when the Pads screen is in Chop mode
function chopWave(pi) {
  const c = chopOf(pi); if (CV.pi !== pi) { CV.pi = pi; CV.a = 0; CV.b = 1; CV.ph = null; }
  if (c) UI.slice = clamp(UI.slice || 0, 0, c.pts.length - 1);
  const disp = h('div', 'scr disp chopwave'), cv = h('canvas', 'navc'); cv.setAttribute('aria-label', 'Slices'); disp.append(cv);
  const zb = h('div', 'zbtns'), zo = btn('−', () => chopZoom(2), 'key sm ic'), zi = btn('+', () => chopZoom(.5), 'key sm ic');
  zo.setAttribute('aria-label', 'Zoom out'); zi.setAttribute('aria-label', 'Zoom in'); zb.append(zo, zi); disp.append(zb);
  CV.cv = cv; bindChop(cv); return disp;
}
const chopShown = () => (UI.view === 'sound' && sndPg() === PG.CHOP) || (UI.view === 'pads' && !!padChop());
function chopAmt(pi, k) { const pad = P.pads[pi], c = pad.chop, t = k === 'sens';
  return makeCtl({ label: t ? 'Sensitivity' : 'Slices', key: pi + ':chop' + k, scope: 'pad:' + pi, min: t ? 0 : 2, max: t ? 1 : MAX_SLICES, step: t ? .01 : 1, coarse: t ? .05 : 1, big: t ? .2 : 4, def: t ? .5 : 16,
    fmt: v => t ? Math.round(v * 100) + '%' : String(v), get: () => c[k], set: v => { c[k] = v; if (t) c.by = 't'; chopLater(pi); },   // slices placed by hand or tapped in: turning it finds the hits again
    onStart: dpad => { if (!dpad) pushUndo('pad:' + pi); touchPad(pi); } }, 'knob'); }
// re-slicing reads the whole sound, so knob turns are gathered and done once the hand pauses
let chopT = 0;
function chopLater(pi) { clearTimeout(chopT); chopT = setTimeout(() => { const pad = P.pads[pi]; if (!pad.chop) return; rechop(pad, SAMPLES.get(pad.sample)); UI.slice = clamp(UI.slice, 0, pad.chop.pts.length - 1);
  syncPad(pi); markDirty(); refreshSlicePads(); drawChop(); UI.regs.forEach(r => r.upd && r.upd()); updatePanel(); }, 90); }
function setChop(pi, on) { const pad = P.pads[pi], s = SAMPLES.get(pad.sample); if (!s) { toast('Load a sound first'); return; }
  pushUndo('pad:' + pi); touchPad(pi); if (!pad.chop) { pad.chop = newChop(); rechop(pad, s); } pad.chop.on = on; UI.slice = 0; syncPad(pi); markDirty(); renderView(); }
function refreshSlicePads() { const c = chopOf(UI.pad), sp = document.querySelector('.sndpads'); if (sp && c && Math.floor(UI.slice / 8) !== +sp.dataset.bank) { const q = sndSlices(UI.pad); if (q) sp.replaceWith(q); return; }   // a slice picked on the screen in the other bank brings that bank up (only the strip: the screen may be under a finger)
  document.querySelectorAll('.spad, .slp').forEach(b => { const k = +b.dataset.k, off = !c || k >= c.pts.length; b.disabled = off; b.classList.toggle('empty', off); b.classList.toggle('on', k === UI.slice); b.classList.toggle('sel', k === UI.slice);
    const nm = b.querySelector('.nm'), mk = b.querySelector('.mk'); if (nm) nm.textContent = k + 1; if (mk) mk.textContent = off ? '' : sliceMark(c, k); }); }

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
  const [a, b] = sliceRange(pad, k); CV.ph = { k, t0: performance.now() + delayMs, dur: (b - a) * s.frames / s.sr / sliceRate(pad, k) * 1000 };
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
  const r = innerBox(cv.parentNode), dpr = Math.min(3, window.devicePixelRatio || 1), W = Math.max(1, Math.round(r.width)), H = Math.max(1, Math.round(r.height)), small = H < 96;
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
  if (isPx()) { sFill(g, wp, 0, W - 1, Xi, mid, amp, COL.ink, c ? .3 : .5, 1); if (c) sFill(g, wp, Math.max(0, Math.floor(X(sa))), Math.min(W - 1, Math.ceil(X(sb))), Xi, mid, amp, acc, 1, 1); }   // the pixel look: solid shapes, as on the Sample page
  else { sOutline(g, wp, 0, W - 1, Xi, mid, amp, COL.ink, 1, c ? .42 : .55);
    if (c) sOutline(g, wp, Math.max(0, Math.floor(X(sa))), Math.min(W - 1, Math.ceil(X(sb))), Xi, mid, amp, acc, 1.4, 1); }
  g.fillStyle = 'rgba(0,0,0,.55)'; const xs = X(pad.start), xe = X(pad.end); if (xs > 0) g.fillRect(0, top, xs, bot - top); if (xe < W) g.fillRect(xe, top, W - xe, bot - top);
  if (c) c.pts.forEach((v, k) => { const x = Math.round(X(v)); if (x < -20 || x > W) return; const on = k === sel;
    g.fillStyle = on ? acc : COL.ink; g.globalAlpha = on ? 1 : .45; g.fillRect(x - (on ? .5 : 0), top, on ? 1.5 : 1, bot - top); g.globalAlpha = 1;
    txt(String(k + 1), x + 3, top + 7, on ? acc : COL.mute, 'left', 10);
    if (on && NAV.held) { g.fillStyle = acc; g.beginPath(); g.moveTo(x - 6, bot - 14); g.lineTo(x - 13, bot - 9); g.lineTo(x - 6, bot - 4); g.moveTo(x + 6, bot - 14); g.lineTo(x + 13, bot - 9); g.lineTo(x + 6, bot - 4); g.fill(); } });
  const ph = CV.ph; if (ph && c) { const f = (performance.now() - ph.t0) / ph.dur; if (f >= 0 && f <= 1) { const [a, b] = sliceRange(pad, ph.k), x = X(sliceOwn(c, ph.k).r !== !!pad.reverse ? b - (b - a) * f : a + (b - a) * f); g.fillStyle = COL.ink; g.fillRect(x - .75, top, 1.5, bot - top); } }
  if (!FOOT) return;
  const by = c ? ({ t: 'by hits', e: 'even', m: 'moved by hand' })[c.by] : '', sec = v => ((v - pad.start) * s.frames / s.sr).toFixed(2) + ' s';
  if (c) sndCap(g, W, H, [`${c.pts.length} slices`, by, ...(c.choke ? ['choke'] : []), ...(pad.tempo ? [`${pad.tempo} → ${P.bpm} bpm`] : [])], `slice ${sel + 1} · ${sec(sa)}`);
  else sndCap(g, W, H, 'not chopped', pad.tempo ? `${pad.tempo} → ${P.bpm} bpm` : '');
}

/* ----- the Chop page: the slices on the screen, how to slice under its tabs, the picked slice on the knobs ----- */
function chopBy(pi, by, div) { const pad = P.pads[pi], s = SAMPLES.get(pad.sample); if (!s) { toast('Load a sound first'); return; } const c0 = chopOf(pi);
  pushUndo('pad:' + pi); touchPad(pi);
  if (c0 && c0.by === by && (by !== 'e' || c0.div === div)) return;   // already sliced this way
  else { if (!pad.chop) pad.chop = newChop(); const c = pad.chop; c.on = true; c.by = by; if (div) c.div = div; rechop(pad, s); UI.slice = 0; }
  syncPad(pi); markDirty(); renderView(); }
function sliceKnob(pi, end) { const pad = P.pads[pi], s = SAMPLES.get(pad.sample), c = chopOf(pi);
  const which = () => { const k = clamp(UI.slice, 0, c.pts.length - 1); return end ? (k + 1 < c.pts.length ? k + 1 : -1) : k; };   // -1: the last slice's end is the sound's End
  return makeCtl({ label: end ? 'Slice end' : 'Slice start', key: pi + ':slice' + (end ? 'b' : 'a'), scope: 'pad:' + pi, min: 0, max: 1, step: .0002, coarse: .002, big: .02, def: 0,
    fmt: v => ((v - pad.start) * s.frames / s.sr).toFixed(2) + ' s', get: () => { const j = which(); return j < 0 ? pad.end : c.pts[j]; },
    set: v => { const j = which(); if (j < 0) { pad.end = clamp(v, c.pts[c.pts.length - 1] + msFrac(s, 2), 1); syncPad(pi); markDirty(); drawChop(); return; } UI.pad = pi; moveSlice(j, v, true); },
    onStart: dpad => { if (!dpad) pushUndo('pad:' + pi); touchPad(pi); }, onEnd: () => renderView() }, 'knob'); }
// the picked slice's own pitch, level, pan and direction, over whatever the pad has
function sliceSet(pi, key, o) { const c = P.pads[pi].chop, k = () => clamp(UI.slice, 0, c.pts.length - 1), show = () => { refreshSlicePads(); drawChop(); };
  const set = v => { setSliceOwn(c, k(), key, v); syncPad(pi); markDirty(); show(); };
  if (key === 'r') return selEl('Reverse', ['Off', 'On'], () => sliceOwn(c, k()).r ? 1 : 0, i => { pushUndo('pad:' + pi); touchPad(pi); set(!!i); playSlice(pi, k(), .25); });
  return makeCtl(Object.assign({ key: pi + ':slice' + key, scope: 'pad:' + pi, get: () => sliceOwn(c, k())[key], set, bipolar: true, onStart: dpad => { if (!dpad) pushUndo('pad:' + pi); touchPad(pi); }, onEnd: () => { if (!T.playing) playSlice(pi, k(), .25); } }, o), 'knob'); }
/* The number of slices changed by hand: what was set on each slice stays with it, and the notes in every scene follow the slices they played, so a pattern keeps its sound.
   at: the slice split (its second half is a new slice after it) or taken out (it joins the one before) */
function sliceEdit(pi, at, split) { const pad = P.pads[pi], c = pad.chop, s = SAMPLES.get(pad.sample), n = c.pts.length; if (split ? n >= MAX_SLICES : n < 2) { hint(split ? MAX_SLICES + ' slices is the most' : 'Only one slice left'); return; }
  pushUndo('all'); touchPad(pi); const sl = c.pts.map((_, k) => (c.sl && c.sl[k]) || null);
  if (split) { const [a, b] = sliceRange(pad, at), hits = chopTransients(s, a, b, .7, 2), gap = msFrac(s, 20); c.pts.splice(at + 1, 0, hits.length > 1 && hits[1] > a + gap && hits[1] < b - gap ? hits[1] : (a + b) / 2); sl.splice(at + 1, 0, sl[at] ? Object.assign({}, sl[at]) : null); UI.slice = at + 1; }   // at the loudest hit inside it, else in the middle
  else { c.pts.splice(at, 1); sl.splice(at, 1); UI.slice = Math.max(0, at - 1); }
  if (sl.some(Boolean)) c.sl = sl; else delete c.sl; c.by = 'm';
  P.scenes.forEach((sc, i) => { const N = sc.notes[pi]; if (!N || !N.length) return; let ch = false; for (const x of N) { const k = clamp(Math.round(x.p) || 0, 0, n - 1), to = split ? (k > at ? k + 1 : k) : k > at || (k === at && k) ? k - 1 : k; if (to !== x.p) { x.p = to; ch = true; } } if (ch) syncScene(i); });
  syncPad(pi); markDirty(); renderView(); playSlice(pi, UI.slice, .25); }
/* Tap: the sound plays from its start and every tap drops a slice where it was heard, pulled onto the hit it was meant for when there is one within 70 ms.
   The first tap starts the sound, so the finger is already there. */
let TAPC = null;
const tapChopOn = pi => !!TAPC && TAPC.pi === pi;
function tapChopArm(pi) { const pad = P.pads[pi], s = SAMPLES.get(pad.sample); if (!s) { toast('Load a sound first'); return; } if (tapChopOn(pi)) { tapChopEnd(); return; } if (T.playing) stop(); ensureAudio(); ensureSample(pad.sample, true); if (pad.stx) ensureSample(pad.stx, true); TAPC = { pi, on: false, n: 0 }; CV.a = 0; CV.b = 1; renderView(); }
function tapChopEnd(quiet) { const t = TAPC; if (!t) return; TAPC = null; clearTimeout(t.to); if (t.on) send({ t: 'rel', tag: t.tag, rel: .02 }); CV.ph = null; if (!quiet && UI.view === 'sound') renderView(); }
function tapChopHit(pi) { const pad = P.pads[pi], s = SAMPLES.get(pad.sample), t = TAPC; if (!t || !s) return; ensureAudio();
  if (!t.on) { const rate = sliceRate(pad) * s.sr / s.frames; t.on = true; t.tag = tagSeq++; t.at = ctx.currentTime; t.rate = rate; t.hits = chopTransients(s, pad.start, pad.end, .9, 96); t.pts = [pad.start]; send({ t: 'hit', pad: pi, semi: 0, vel: .9, tag: t.tag, whole: 1, gate: 3600 });
    const ms = (pad.end - pad.start) / rate * 1000; CV.ph = { k: -1, t0: performance.now() + Math.max(0, (ctx.currentTime - heardTime()) * 1000), dur: ms }; if (!CV.raf) CV.raf = requestAnimationFrame(chopTick); t.to = setTimeout(() => { if (TAPC === t) tapChopEnd(); }, ms + 250); tapChopPaint(); return; }
  const f0 = pad.start + (heardTime() - tapLag() - t.at) * t.rate, gap = msFrac(s, 30); let f = f0; for (const q of t.hits) if (Math.abs(q - f0) < Math.min(msFrac(s, 70), Math.abs(f - f0) || 1) || (f === f0 && Math.abs(q - f0) < msFrac(s, 70))) f = q;
  if (f <= pad.start || f >= pad.end - gap || t.pts.some(q => Math.abs(q - f) < gap)) return; if (t.pts.length >= MAX_SLICES) { hint(MAX_SLICES + ' slices is the most'); return; }
  if (!t.n) { pushUndo('pad:' + pi); touchPad(pi); } t.n++; t.pts.push(f); t.pts.sort((a, b) => a - b); const c = pad.chop = Object.assign(newChop(), pad.chop || {}, { on: true, by: 'm', pts: t.pts.slice() }); delete c.sl; UI.slice = c.pts.indexOf(f); syncPad(pi); markDirty(); tapChopPaint(); drawChop(); }
function tapChopPaint() { const b = document.querySelector('.tappad'); if (b && TAPC) b.innerHTML = `<span>${TAPC.on ? 'Tap on each hit' : 'Tap to start'}</span>${TAPC.on ? `<span>${TAPC.pts.length}</span>` : ''}`; }
/* the slices as pads under the faceplate, in the picture's order: eight in a row, and a key for the other eight. A sound that is sliced has them on its every page, so they
   can be played while its envelope, filter or level is set, and its screen has one size throughout */
function sndSlices(pi) { const pad = P.pads[pi], c = chopOf(pi); if ((pad.src !== 'sample' && pad.src !== 'drum') || !c || !pad.sample) return null; const box = h('div', 'sndpads' + (tapChopOn(pi) ? ' wait' : '')); box.style.setProperty('--pc', engCol(pi));
  const n = c.pts.length, bank = n > 8 ? clamp(Math.floor(UI.slice / 8), 0, 1) : 0, pads = h('div', 'spads'); box.dataset.bank = bank;
  for (let j = 0; j < 8; j++) { const k = bank * 8 + j, off = k >= n, b = h('button', 'pad slp' + (k === UI.slice ? ' sel' : '') + (off ? ' empty' : ''), `<i class="pf"></i><span class="nm">${k + 1}</span><span class="mk">${off ? '' : sliceMark(c, k)}</span>`);
    b.dataset.k = k; b.disabled = off; b.setAttribute('aria-label', 'Slice ' + (k + 1));   // drawn like the Pads page's pads, with the number the picture gives it
    b.addEventListener('pointerdown', e => { e.preventDefault(); b._pd = Date.now(); b._tag = playSlice(pi, k); });
    const up = () => { if (b._tag && P.pads[pi].mode !== 'one') send({ t: 'rel', tag: b._tag, rel: P.pads[pi].rel }); b._tag = 0; };
    b.addEventListener('pointerup', up); b.addEventListener('pointercancel', up);
    b.addEventListener('click', () => { if (Date.now() - (b._pd || 0) < 800) return; playSlice(pi, k, .25); });   // d-pad OK, keyboard
    pads.append(b); }
  box.append(pads); if (n > 8) { const l = bank ? '1–8' : '9–16', kb = btn(l, () => { UI.slice = bank ? 0 : 8; renderView(); }, 'key sm sbank'); kb.setAttribute('aria-label', 'Slices ' + l); box.append(kb); }
  return box; }
function renderChopPage(w, pi, tabs) {
  const pad = P.pads[pi], s = SAMPLES.get(pad.sample), c = chopOf(pi), disp = chopWave(pi), g = h('div', 'kgrid'), tapping = tapChopOn(pi); if (TAPC && !tapping) tapChopEnd(true);
  const tempo = makeCtl({ label: 'Tempo', key: pi + ':tempo', scope: 'pad:' + pi, min: 0, max: 300, step: .1, coarse: 1, big: 10, def: 0, fmt: v => v < 20 ? 'Off' : v.toFixed(1) + ' bpm',
    get: () => pad.tempo, set: v => { touchPad(pi); pad.tempo = v < 20 ? 0 : v; syncPad(pi); markDirty(); drawChop(); }, onStart: dpad => { if (!dpad) pushUndo('pad:' + pi); } }, 'knob');
  // chopped: how it is sliced and the picked slice's ends on top, what is that slice's own under it, then the slices to play as pads
  const part = (k, label, def) => () => padParam(pi, k, { label, step: .001, coarse: .01, big: .05, def, fmt: v => (v * 100).toFixed(1) + '%', after: drawChop }), sgn = v => (v > 0 ? '+' : v < 0 ? '−' : '');
  const E = c ? { amt: () => chopAmt(pi, c.by === 'e' ? 'div' : 'sens'), a: () => sliceKnob(pi, false), b: () => sliceKnob(pi, true),
      cp: () => sliceSet(pi, 'p', { label: 'Pitch', entry: ENTRY.st, min: -24, max: 24, step: 1, coarse: 1, big: 12, def: 0, fmt: v => sgn(v) + Math.abs(v) + ' st' }), cl: () => sliceSet(pi, 'g', { label: 'Level', min: -24, max: 24, step: .1, coarse: .5, big: 3, def: 0, fmt: v => sgn(v) + Math.abs(v).toFixed(1) + ' dB' }),
      cn: () => sliceSet(pi, 'n', { label: 'Pan', step: .01, coarse: .02, big: .1, def: .5, fmt: panFmt }), cr: () => sliceSet(pi, 'r') }
    // not chopped: where in the sound to slice, and its tempo
    : { start: part('start', 'Start', 0), end: part('end', 'End', 1), tempo: () => tempo, stretch: () => cellBtn('Stretch', stretchLabel(pad), () => openStretch(pi)) };
  const keys = pnlGrid(g, tapping ? [] : c ? PNL_SND.chop : PNL_SND.chopNot, id => E[id](), 1);
  sndInst(w, pi, { tabs, body: [disp], grid: g, keys });
  if (tapping) { const b = h('button', 'pad tappad'); b.type = 'button'; b.setAttribute('aria-label', 'Tap on each hit');   // while slices are tapped in, one big pad stands where the knobs do, and nothing else moves
    b.addEventListener('pointerdown', e => { e.preventDefault(); b._pd = Date.now(); b.classList.add('hit'); setTimeout(() => b.classList.remove('hit'), 90); tapChopHit(pi); }); b.addEventListener('click', () => { if (Date.now() - (b._pd || 0) > 800) tapChopHit(pi); });
    g.append(b); requestAnimationFrame(tapChopPaint); }
  const on = (by, div) => !tapping && !!c && c.by === by && (by !== 'e' || c.div === div), by = (b, d) => () => { tapChopEnd(true); chopBy(pi, b, d); };
  sndSub(w, [['Off', () => { tapChopEnd(true); if (c) setChop(pi, false); else renderView(); }, !tapping && !c], ['By hits', by('t'), on('t')], ['Even 8', by('e', 8), on('e', 8)], ['Even 16', by('e', 16), on('e', 16)], ['Tap', () => tapChopArm(pi), tapping]]);
  const need = fn => () => { tapChopEnd(true); if (chopOf(pi)) fn(); }, cut = !!c || tapping;   // (nothing to split or send before the sound is sliced)
  sndKeys(w, [['Split', need(() => sliceEdit(pi, clamp(UI.slice, 0, P.pads[pi].chop.pts.length - 1), true)), null, '', !cut], ['Remove', need(() => sliceEdit(pi, clamp(UI.slice, 0, P.pads[pi].chop.pts.length - 1), false)), null, '', !cut],
    ['Choke', need(() => { const q = P.pads[pi].chop; pushUndo('pad:' + pi); q.choke = !q.choke; syncPad(pi); markDirty(); renderView(); }), !!(c && c.choke), '', !cut], ['To pads', need(() => spreadSlices(pi)), null, '', !cut]]);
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
  info() { const c = this.c(); if (!c) return 'Not chopped\nBy hits, Even 8 or Even 16 above'; return `Slice ${UI.slice + 1}/${c.pts.length}\t${this.sec()}\n←→ pick · ↑↓ zoom · hold OK to move`; },
  heldInfo() { return `Moving slice ${UI.slice + 1}\t${this.sec()}\n←→ ${UI.fine === 2 ? '0.1' : UI.fine ? '1' : '5'} ms · Shift 25 ms`; },
  hz(d, sh) { const c = this.c(); if (!c) return;
    if (NAV.held) { const s = SAMPLES.get(P.pads[UI.pad].sample); moveSlice(UI.slice, d * msFrac(s, UI.fine === 2 ? .1 : UI.fine ? 1 : sh ? 25 : 5)); chopShow(UI.slice); drawChop(); }
    else playSlice(UI.pad, clamp(UI.slice + d, 0, c.pts.length - 1), .25); },
  left(h, sh) { this.hz(-1, sh); }, right(h, sh) { this.hz(1, sh); },
  up() { if (!NAV.held) chopZoom(.5); }, down() { if (!NAV.held) chopZoom(2); },
  ok() { if (this.c()) playSlice(UI.pad, UI.slice, .25); },
  holdStart() { pushUndo('pad:' + UI.pad); touchPad(UI.pad); CV.byWas = this.c().by; },
  holdEnd() { const c = this.c(); if (c && CV.byWas !== c.by) renderView(); },
  back() { return false; },
  del() { const c = this.c(); if (!c || c.pts.length < 2) return; sliceEdit(UI.pad, UI.slice, false); }
};
