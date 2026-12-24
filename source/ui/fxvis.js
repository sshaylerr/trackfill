/* ---------- effect displays: one picture per effect and mode ----------
   Curves are computed from the settings with the engine's own formulas, and drawn only when a setting changes.
   Live parts (spectrum behind EQ and Filter, gain-change meters, limiter history, multiband bands) come from the engine,
   only for the effect on screen. Colours come from the device's screen (each mode has its own look). */
const FXV_LIVE = new Set([FX_TYPES.EQ, FX_TYPES.FILTER, FX_TYPES.COMP, FX_TYPES.DUCK, FX_TYPES.CLIP, FX_TYPES.TRANS, FX_TYPES.LIMIT, FX_TYPES.MBAND, FX_TYPES.MBD, FX_TYPES.AIR, FX_TYPES.TAME, FX_TYPES.GATE, FX_TYPES.APAN, FX_TYPES.LFOT, FX_TYPES.VINYL, FX_TYPES.STEP, FX_TYPES.GRIN, FX_TYPES.INFL, FX_TYPES.RESO, FX_TYPES.PITCH, FX_TYPES.IMAGER, FX_TYPES.DEESS]);
const FXV_SPEC = new Set([FX_TYPES.EQ, FX_TYPES.FILTER, FX_TYPES.AIR, FX_TYPES.TAME, FX_TYPES.MBAND, FX_TYPES.DEESS]);   // these stand on the live spectrum
const fxSR = () => (ctx && ctx.sampleRate) || 48000;
// RBJ biquads exactly as engine.cpp bq_set builds them; returns |H| in dB at f
function bqDb(type, f0, Q, gdb, f) {
  const sr = fxSR(), w = 2 * Math.PI * Math.min(Math.max(f0, 10), .45 * sr) / sr, cw = Math.cos(w), sw = Math.sin(w), A = Math.pow(10, gdb / 40), al = sw / (2 * Q);
  let b0, b1, b2, a0, a1, a2;
  if (type === 'lp') { b0 = (1 - cw) / 2; b1 = 1 - cw; b2 = b0; a0 = 1 + al; a1 = -2 * cw; a2 = 1 - al; }
  else if (type === 'hp') { b0 = (1 + cw) / 2; b1 = -(1 + cw); b2 = b0; a0 = 1 + al; a1 = -2 * cw; a2 = 1 - al; }
  else if (type === 'peak') { b0 = 1 + al * A; b1 = -2 * cw; b2 = 1 - al * A; a0 = 1 + al / A; a1 = -2 * cw; a2 = 1 - al / A; }
  else { const sq = 2 * Math.sqrt(A) * al, s = type === 'ls' ? 1 : -1;
    b0 = A * ((A + 1) - s * (A - 1) * cw + sq); b1 = s * 2 * A * ((A - 1) - s * (A + 1) * cw); b2 = A * ((A + 1) - s * (A - 1) * cw - sq);
    a0 = (A + 1) + s * (A - 1) * cw + sq; a1 = -s * 2 * ((A - 1) + s * (A + 1) * cw); a2 = (A + 1) + s * (A - 1) * cw - sq; }
  const ww = 2 * Math.PI * f / sr, c1 = Math.cos(ww), s1 = Math.sin(ww), c2 = Math.cos(2 * ww), s2 = Math.sin(2 * ww);
  const nr = b0 + b1 * c1 + b2 * c2, ni = -(b1 * s1 + b2 * s2), dr = a0 + a1 * c1 + a2 * c2, di = -(a1 * s1 + a2 * s2);
  return 10 * Math.log10((nr * nr + ni * ni) / (dr * dr + di * di) + 1e-20);
}
// the newer Clean EQ follows the analog curve all the way up (engine: mPeak, mShelf); the same curve here
function anDb(type, f0, Q, gdb, f) {
  const x = f / f0, A = Math.pow(10, gdb / 40), r = Math.sqrt(A) / Q; let nr = 1, ni = 0, dr = 1 - x * x, di = x / Q;
  if (type === 'hp') nr = -x * x; else if (type === 'peak') { nr = dr; ni = x * A / Q; di = x / (A * Q); }
  else if (type === 'ls') { nr = A * (A - x * x); ni = A * r * x; dr = 1 - A * x * x; di = r * x; } else if (type === 'hs') { nr = A * (1 - A * x * x); ni = A * r * x; dr = A - x * x; di = r * x; }
  return 10 * Math.log10((nr * nr + ni * ni) / (dr * dr + di * di) + 1e-20);
}
// small complex helpers for analog filter sketches (s = j·f/fc)
const cx = (re, im = 0) => ({ re, im }), cadd = (a, b) => cx(a.re + b.re, a.im + b.im), cmul = (a, b) => cx(a.re * b.re - a.im * b.im, a.re * b.im + a.im * b.re);
const cdiv = (a, b) => { const d = b.re * b.re + b.im * b.im || 1e-30; return cx((a.re * b.re + a.im * b.im) / d, (a.im * b.re - a.re * b.im) / d); }, cpow = (a, n) => { let r = cx(1); for (let i = 0; i < n; i++) r = cmul(r, a); return r; };
const cdb = a => 10 * Math.log10(a.re * a.re + a.im * a.im + 1e-20);
const dB2y = (db, top, h, lo, hi) => top + h * (1 - (Math.max(lo, Math.min(hi, db)) - lo) / (hi - lo));
const fmtHz = f => f >= 1000 ? (f / 1000).toFixed(f >= 10000 ? 0 : 1) + 'k' : Math.round(f) + '';
// the same with its unit: 1.1 kHz, 141 Hz; and from one to another, the unit written once where it is the same
const unitHz = f => fmtHz(f).replace('k', '') + (f >= 1000 ? ' kHz' : ' Hz'), spanHz = (a, b) => (a >= 1000) === (b >= 1000) ? fmtHz(a).replace('k', '') + '–' + unitHz(b) : unitHz(a) + '–' + unitHz(b);
const lin = linmap, ex = expmap, dsc = (v, n) => Math.max(0, Math.min(n - 1, Math.round(v * (n - 1))));
// the engine's curves, for the pictures (fx_more.inc)
const distCurveJ = (m, u, ch) => { switch (m) { case 1: { const hh = Math.max(-1, Math.min(1, u)), sf = fsatJ(u); return sf + (hh - sf) * ch; } case 2: { let a = fsatJ(u + .18) - fsatJ(.18); return fsatJ(a * 3.2 + .08) - fsatJ(.08); }
  case 3: { const v = u * .5 + ch * .5, t = v - Math.floor(v * .25 + .25) * 4, tri = Math.abs(t) <= 1 ? t : (t > 0 ? 2 - t : -2 - t); return Math.sin(tri * Math.PI / 2); }
  case 4: { const half = Math.max(0, u), full = Math.abs(u); return fsatJ((half * 2 + (full - half * 2) * ch) * 1.2); } case 5: return fsatJ(u * 1.4) * .9 + Math.max(-1, Math.min(1, u)) * .1; default: { const b = ch * .45; return fsatJ(u + b) - fsatJ(b); } } };
const inflCurveJ = (x, cp, clip) => { let a = Math.abs(x); if (clip && a > 1) a = 1; const A = 1.5 + cp, B = -2 * cp, C = cp - .5, D = .0625 - cp * .25 + cp * cp * .25; const y = a < 1 ? A * a + B * a * a + C * a ** 3 - D * (a * a - 2 * a ** 3 + a ** 4) : a; return Math.sign(x) * y; };
// the Resonator's strings, as the engine tunes them (in the song's key)
function resoNotes(p) { const key = P.key || { root: 0, scale: 5 }, sc = scaleOf(key.scale)[1], notes = dsc(p[0], 5), range = 1 + dsc(p[1], 4), oct = dsc(p[2], 4) - 1, n = sc.length;
  const pc = notes === 0 ? [0] : notes === 1 ? [0, 7] : notes === 4 ? sc.slice() : Array.from({ length: notes === 2 ? 3 : 4 }, (_, d) => sc[(d * 2) % n] + 12 * Math.floor(d * 2 / n));
  const out = []; for (let o = 0; o < range && out.length < 8; o++) for (const k of pc) { if (out.length >= 8) break; out.push(48 + 12 * oct + key.root + k + 12 * o); } return out; }
const midiName = m => ['C', 'C♯', 'D', 'E♭', 'E', 'F', 'F♯', 'G', 'A♭', 'A', 'B♭', 'B'][((m % 12) + 12) % 12] + (Math.floor(m / 12) - 1);
const fsatJ = x => x > 3 ? 1 : x < -3 ? -1 : x * (27 + x * x) / (27 + 9 * x * x);

/* the screens that scroll: the last seconds stand on a strip of their own, one dot a knob pixel, which goes round like a tape. Each frame only the columns
   that are new are drawn on it, and the strip is laid on the screen in two pieces, the older one first (drawing the whole picture again took a third of the
   screen's time). cols: how many of the engine's columns it shows; sig: whatever else its look hangs on, so that a change draws all of it again;
   one(c, x, out, in, gain, was, row, R): draws a column from the loudest out and in and the lowest gain (dB) of its samples, row(y) is a height of the screen
   on the strip, R its height, was: what this gave back for the column before */
function roll(g, cv, x0, x1, top, h, cols, sig, one) { const w = SCOPE.wv, m = g.getTransform(), q = PXDRAW.cell(), N = Math.max(8, Math.round((x1 - x0) * m.a / q)), R = Math.max(8, Math.round(h * m.d / q)), per = cols / N, end = Math.floor(w.n / per), key = [N, R, cols, FM.gen, sig].join('|');
  let r = cv._roll; if (!r || r.key !== key || end < r.end) { r = cv._roll = { key, cv: document.createElement('canvas'), end: Math.max(0, end - N) }; r.cv.width = N; r.cv.height = R; r.cv._fmOf = cv; r.g = r.cv.getContext('2d'); }
  const c = r.g, row = y => Math.max(0, Math.min(R, Math.round((y - top) * R / h)));
  for (let i = Math.max(r.end, end - N); i < end; i++) { const j0 = Math.floor(i * per), j1 = Math.max(j0 + 1, Math.floor((i + 1) * per)), x = i % N; let a = 0, b = 0, d = 0;
    for (let j = Math.max(j0, w.n - 1024); j < j1; j++) { const o = (j % 1024) * 3; a = Math.max(a, w.buf[o]); b = Math.max(b, w.buf[o + 1]); d = Math.min(d, w.buf[o + 2]); }
    c.clearRect(x, 0, 1, R); c._fmBd = g._fmBd; r.was = one(c, x, a, b, d, r.was, row, R); }
  r.end = end; const s = end % N, X = Math.round((x0 * m.a + m.e) / q) * q, Y = Math.round((top * m.d + m.f) / q) * q;
  g.save(); g.setTransform(1, 0, 0, 1, 0, 0); g.imageSmoothingEnabled = false; g.drawImage(r.cv, s, 0, N - s, R, X, Y, (N - s) * q, R * q); if (s) g.drawImage(r.cv, 0, 0, s, R, X + (N - s) * q, Y, s * q, R * q); g.restore(); }
const rollBar = (c, x, y0, y1, col, al) => { if (y1 > y0) { c.globalAlpha = al; c.fillStyle = col; c.fillRect(x, y0, 1, y1 - y0); } };   // a column's filled part
const rollDot = (c, x, y, was, col, al, R) => { y = Math.min(R - 1, y); const p = was ?? y; rollBar(c, x, Math.min(p, y), Math.max(p, y) + 1, col, al); return y; };   // a line, joined to the column before
// the ducker's: the track (after the duck) filled, the key (the trigger pads, or the source channel) outlined in its pad's colour, and the duck gain as a
// thin line. Overlap where they meet is "bowtieing".
const DUCK_COLS = 440;   // columns shown (128 samples each): about 1.2 s
function duckWaves(g, cv, f, x0, x1, top, h, K, Y) {
  const yc = top + h / 2, A = h / 2 - 2, audio = Math.round(f.p[0]) === 1, kc = audio ? f.key : (f.trig || [])[0], kcol = kc != null && kc >= 0 && kc < NPADS && P.pads[kc] ? PAD_COLORS[P.pads[kc].color] : K.ink;
  roll(g, cv, x0, x1, top, h, DUCK_COLS, ['duck', K.alt, K.ink, kcol].join(), (c, x, out, key, d, was, row, R) => { const t = Math.min(1, out) * A, k = Math.min(1, key) * A, u = was || [];
    rollBar(c, x, row(yc - t), row(yc + t), K.alt, .3); rollBar(c, x, row(yc - k), row(yc + k), kcol, .22);
    return [rollDot(c, x, row(yc - k), u[0], kcol, .75, R), rollDot(c, x, row(yc + k), u[1], kcol, .75, R), rollDot(c, x, row(Y(Math.pow(10, d / 20))), u[2], K.ink, .55, R)]; });
}
/* The pictures. Each says what its effect does to the sound, with the settings drawn where they act; a line of words (18 px) sits above the
   picture on screens tall enough, never over it. A picture can carry handles (cv._grips, moved by ui/fxdrag.js):
     { id, x, y (where it is), px / py: the control it moves sideways / up and down (by name),
       xOf(v) / yOf(v): where that control's value v (0 to 1) sits on the screen, so the handle stays under the finger,
       any: the whole screen moves it, pq + pk: a pinch turns this control, wrap + kx: goes round (pixels a turn), dir: which way a finger
       pulls it when two handles lie on one spot, reset: what a double tap sets back, band: the band it belongs to, tap: what a tap does } */
const MBD_X0 = 60;      // where the Multiband's level bars begin (its names stand to the left)
const FXV_WORDS = 96;   // screens at least this tall have the line of words
const HIST_N = 900;     // columns of the scrolling histories (256 samples each): about 4.8 s
// a colour at least this bright (0 to 1), whitened as far as it takes
const LITUP = new Map();
function litUp(c, lo) { if (!/^#[0-9a-f]{6}$/i.test(c)) return c; let r = LITUP.get(c + lo); if (r) return r; r = c; for (let k = 1; k <= 20 && ringLum(r) < lo; k++) r = '#' + [1, 3, 5].map(i => { const v = parseInt(c.slice(i, i + 2), 16); return Math.round(v + (255 - v) * k / 20).toString(16).padStart(2, '0'); }).join(''); LITUP.set(c + lo, r); return r; }
const NODE_DIG = ['', '..#..##...#...#...#...#.', '.##.#..#...#..#..#..####', '###....#.##....#...####.', '#..##..##..#####...#...#', '#####...###....#...####.', '.##.#...###.#..##..#.##.', '####...#..#...#..#...#..', '.##.#..#.##.#..##..#.##.', '.##.#..#.###...#...#.##.'];   // the handles' numbers, 4 by 6 dots each: always in the middle of their box
function drawFxVis(cv, c, s) {
  if (!cv || !cv.isConnected) return; const f = slotFx(c, s); if (!f) return;
  const { g, W, H } = prepCanvas(cv), p = f.p, T = FX_TYPES, m = f.mode | 0, lk = cv._lk || {}, prm = slotParams(f, s), D = cv._drag || null, grips = [];
  const K = { bg: lk.scr || COL.bg, ink: lk.scrInk || COL.ink, mute: lk.scrMute || COL.mute, line: lk.scrLine || COL.line, acc: lk.scrAcc || lk.ring || COL.accent, alt: lk.alt || COL.play };
  if (/^#[0-9a-f]{6}$/i.test(K.bg) && ringLum(K.bg) < .2) { K.line = '#454545'; K.acc = litUp(K.acc, .5); }   // the screens show brightness only: a darker grid would be lost in the glass, and a deep red or blue curve would be dimmer than what stands behind it
  g.fillStyle = K.bg; g.fillRect(0, 0, W, H);
  const live = SCOPE.fc === c && SCOPE.fs === s, gr = live ? SCOPE.visD : 0, vis = live && SCOPE.vis3 ? SCOPE.vis3 : null;
  let top = 6, h = H - 12, words = null, wordsUp = false;
  // the words: left, right (each may be a list, longest first); the right one goes when both do not fit
  const say = (l, r, lc = K.ink, rc = K.mute) => { words = [l, r, lc, rc]; }, wordLine = () => { if (H >= FXV_WORDS) { top = 24; h = H - 30; wordsUp = true; } };
  const T2 = (t, x, y, col = K.mute, al = 'left', sz = 10.5, wt = 500) => vText(g, t, x, y, col, al, sz, wt);
  const tw = (t, sz = 10.5, wt = 500) => { g.font = `${wt} ${sz}px ${FONT_LCD}`; return g.measureText(t).width; };
  const V = n => { const i = prm.findIndex(q => q.n === n); return i < 0 ? 0 : p[i] ?? prm[i].d; }, opt = n => { const q = prm.find(x => x.n === n); return dsc(V(n), q.opts.length); }, optT = n => prm.find(x => x.n === n).opts[opt(n)];
  const fit = (v, lo, hi) => Math.max(lo, Math.min(hi, v)), dbT = d => (Math.abs(d) < .05 ? '0.0' : (d > 0 ? '+' : '−') + Math.abs(d).toFixed(1)) + ' dB', lit = d => Math.abs(d) > .05 ? K.acc : K.mute;
  const memo = (key, fn) => { const k = `${f.type}.${m}|${W}|${h}|${p.join()}`, M = cv._memo || (cv._memo = {}); if (!M[key] || M[key].k !== k) M[key] = { k, v: fn() }; return M[key].v; };   // a live screen redraws while the sound runs: what only follows the settings is worked out once
  /* ----- parts ----- */
  const grip = o => { o.x = fit(o.x, 5, W - 5); o.y = fit(o.y, 5, H - 5); if (o.cross) { const [a, b, c2, d] = o.box || [8, top, W - 8, top + h]; if (o.px) dash(o.x, b, o.x, d, K.mute, .9); if (o.py && o.cross > 1) dash(a, o.y, c2, o.y, K.mute, .9); } grips.push(o); if (o.draw !== false) node(o.x, o.y, o); };
  const node = (x, y, o = {}) => { const on = D && D.id === o.id, r = (o.n ? (o.sel ? 6 : 5) : 4) + (on ? 2 : 0), X = Math.round(fit(x, r + 1, W - r - 1)), Y = Math.round(fit(y, r + 1, H - r - 1)), full = !o.n || o.sel || on;
    g.fillStyle = '#000'; g.fillRect(X - r - 1, Y - r - 1, 2 * r + 2, 2 * r + 2); g.fillStyle = on ? K.acc : K.ink; g.fillRect(X - r, Y - r, 2 * r, 2 * r); if (!full) { g.fillStyle = '#000'; g.fillRect(X - r + 1, Y - r + 1, 2 * r - 2, 2 * r - 2); }
    if (o.n) { g.fillStyle = full ? '#000' : K.ink; const d = NODE_DIG[o.n]; for (let i = 0; i < 24; i++) if (d[i] === '#') g.fillRect(X - 2 + i % 4, Y - 3 + (i >> 2), 1, 1); } };
  const cutGrip = (x, y, o) => { grips.push(Object.assign({ x, y }, o)); const on = D && D.id === o.id, X = Math.round(fit(x, 4, W - 4)), Y = Math.round(fit(y, top + 9, top + h - 9)), w = on ? 3 : 2;   // a low or high cut's handle: a slim bar
    g.fillStyle = '#000'; g.fillRect(X - w - 1, Y - 9, 2 * w + 2, 18); g.fillStyle = on ? K.acc : K.ink; g.fillRect(X - w, Y - 8, 2 * w, 16); };
  const hline = (y, col = K.line, x0 = 0, x1 = W) => { g.fillStyle = col; g.fillRect(x0, Math.round(y), x1 - x0, 1); }, vline = (x, col = K.line, y0 = top, y1 = top + h) => { g.fillStyle = col; g.fillRect(Math.round(x), y0, 1, y1 - y0); };
  const dash = (x0, y0, x1, y1, col = K.ink, al = .8) => { g.globalAlpha = al; g.strokeStyle = col; g.lineWidth = 1; g.setLineDash([3, 3]); g.beginPath(); g.moveTo(x0, y0); g.lineTo(x1, y1); g.stroke(); g.setLineDash([]); g.globalAlpha = 1; };
  const plot = (fn, x0 = 0, x1 = W, col = K.acc, w = 2, al = 1, step = 2) => { g.beginPath(); for (let x = x0, k = 0; ; x += step, k++) { if (x > x1) x = x1; const y = fn((x - x0) / (x1 - x0), x); k ? g.lineTo(x, y) : g.moveTo(x, y); if (x >= x1) break; } g.globalAlpha = al; g.strokeStyle = col; g.lineWidth = w; g.stroke(); g.globalAlpha = 1; };
  // a frequency picture: lines at 100 Hz, 1 kHz and 10 kHz (named where there is room), the response as a line filled to its base
  const FX = fr => specX(fr, 0, W), FH = x => SPEC_LO * Math.pow(SPEC_HI / SPEC_LO, x / W);
  const fgrid = (names = true, right = W) => { for (const [fr, t] of [[100, '100'], [1000, '1k'], [10000, '10k']]) { const x = Math.round(FX(fr)); vline(x, K.line, 0, H); if (h >= 90 && names) x + 24 > right ? T2(t, x - 4, H - 9, K.mute, 'right', 9) : T2(t, x + 4, H - 9, K.mute, 'left', 9); } };
  const hgrid = (lo, hi, step) => { for (let d = Math.ceil(lo / step) * step; d < hi; d += step) if (d > lo) hline(dB2y(d, top, h, lo, hi)); };
  const spec = () => { if (SCOPE.ch === c) drawSpectrum(g, 0, top, W, h, { alpha: .18, line: .5, col: K.acc }); };
  const curve = (fn, lo, hi, base, key = 'c') => { const make = () => { const a = []; for (let x = 0; x <= W + 1; x += 2) a.push(fn(FH(x))); return a; }, ys = key ? memo(key, make) : make();
    const yOf = d => top + h * (hi - fit(d, lo - 60, hi + 60)) / (hi - lo); g.save(); g.beginPath(); g.rect(0, top - 4, W, H - top + 4); g.clip(); g.beginPath(); ys.forEach((d, i) => { const y = yOf(d); i ? g.lineTo(i * 2, y) : g.moveTo(0, y); }); g.strokeStyle = K.acc; g.lineWidth = 2; g.stroke();
    if (base != null) { const yb = dB2y(base, top, h, lo, hi); g.lineTo(W, yb); g.lineTo(0, yb); g.closePath(); g.globalAlpha = .16; g.fillStyle = K.acc; g.fill(); g.globalAlpha = 1; } g.restore(); };
  // a level meter for gain taken away (down from the top) or added (up from the bottom), at the right edge
  const BAR = 18, gainBar = (db, range) => { const x = W - 13, len = Math.min(1, Math.abs(db) / range) * h; g.fillStyle = K.line; g.fillRect(x, top, 8, h); g.fillStyle = db < 0 ? K.acc : K.alt; g.fillRect(x, db < 0 ? top : top + h - len, 8, len); };
  // a moving-coil meter, 0 to 20 dB of gain reduction: the arc is as wide as the screen and as deep as its height allows
  const dial = db => { const w2 = W * .43, sg = fit(h * .3, 16, w2 * .66), R = (w2 * w2 + sg * sg) / (2 * sg), am = Math.asin(Math.min(1, w2 / R)), all = Math.min(h, R + 16), x0 = W / 2, y0 = top + (h - all) / 2 + 8 + R, ang = q => -Math.PI / 2 + am - 2 * am * Math.sqrt(fit(q, 0, 20) / 20), at = (a, r) => [x0 + Math.cos(a) * r, y0 + Math.sin(a) * r];
    g.save(); g.beginPath(); g.rect(0, top - 2, W, h + 6); g.clip(); g.strokeStyle = K.ink; g.lineWidth = 1.2; g.beginPath(); g.arc(x0, y0, R, -Math.PI / 2 - am, -Math.PI / 2 + am); g.stroke();
    for (const q of [0, 1, 2, 3, 4, 5, 6, 8, 10, 12, 14, 17, 20]) { const a = ang(q), big = [0, 2, 4, 6, 10, 14, 20].includes(q); g.beginPath(); g.moveTo(...at(a, R)); g.lineTo(...at(a, R - (big ? 9 : 5))); g.stroke(); if (big) T2(String(q), ...at(a, R - 21), K.ink, 'center', 10, 500); }
    const a = ang(-Math.min(0, db)); g.strokeStyle = K.ink; g.lineWidth = 2; g.beginPath(); g.moveTo(...at(a, Math.max(R * .12, R - h))); g.lineTo(...at(a, R + 2)); g.stroke();
    if (y0 < top + h + 12) { g.fillStyle = K.ink; g.beginPath(); g.arc(x0, y0, Math.min(R * .13, 18), 0, 7); g.fill(); } g.restore(); };
  // how loud comes out for how loud goes in, and a wave going through it: side by side, or one above the other on a tall screen
  const shape = (fn, lo, hi, o = {}) => { const stack = h > W * .8, S = stack ? Math.min(W - 16, h * .52) : Math.min(h, W * .46), x0 = stack ? (W - S) / 2 : 8, y0 = top, hh = stack ? S : h, X = q => x0 + S * (q - lo) / (hi - lo), Y = q => y0 + hh * (hi - q) / (hi - lo), cl = q => fit(q, lo, hi);
    hline(Y(0), K.line, x0, x0 + S); vline(X(0), K.line, y0, y0 + hh); dash(X(lo), Y(lo), X(hi), Y(hi), K.mute, .8); plot((u, x) => Y(cl(fn(lo + (hi - lo) * u))), x0, x0 + S);
    const wx0 = stack ? 8 : x0 + S + 14, wx1 = W - 8, wh = stack ? h - S - 12 : h, wy = stack ? y0 + S + 12 : y0, WY = q => wy + wh * (hi - q) / (hi - lo);
    if (!(o.past && o.past(wx0, wx1, WY))) { const a = o.amp ?? .7; hline(WY(0), K.line, wx0, wx1); plot(u => WY(a * Math.sin(u * 4 * Math.PI)), wx0, wx1, K.mute, 1); plot(u => WY(cl(fn(a * Math.sin(u * 4 * Math.PI)))), wx0, wx1, K.acc, 2, 1, 1); }
    return { X, Y, S, WY, wx0, wx1 }; };
  const tug = (n, S, fn, at, o = {}) => grip(Object.assign({ id: 'amt', x: S.X(at), y: S.Y(fit(fn(at), o.lo ?? -9, o.hi ?? 9)), py: n, yOf: v => -v * h * .9, any: true, reset: [n] }, o));   // the curve's own handle: pull it up for more
  // the last seconds (from the engine, one column per 256 samples) of what goes in, what comes out and the gain change; false while there are none
  const past = (x0, x1, y0, hh, one) => live && SCOPE.wv.n > 0 && (roll(g, cv, x0, x1, y0, hh, HIST_N, [f.type, m, c, s, K.mute, K.acc, K.ink].join(), one), true);
  const toDb = a => a > 1e-5 ? 20 * Math.log10(a) : -100;
  if (s === BUS_SLOT) { wordLine(); dial(gr); say('', dbT(gr), K.mute, gr < -.05 ? K.ink : K.mute); }   // a console's bus compressor: its meter
  else switch (f.type) {
    case T.EQ: { fgrid(); hgrid(-18, 18, 6); spec(); const Yd = d => top + h * (18 - d) / 36, og = m === 0 ? lin(V('Output'), -18, 18) : lin(V('Output'), -12, 12); let bands, nodes, cuts = [];
      const N = (id, fr, fx, gn, gx, o = {}) => Object.assign({ id, f: fx(V(fr)), g: gx ? gx(V(gn)) : 0, px: fr, xOf: v => FX(fx(v)), py: gn, yOf: gx && (v => Yd(gx(v) + og)), reset: [gn] }, o), of = (list, v) => list[dsc(v, list.length)];
      if (m === 0) { const g18 = v => lin(v, -18, 18), Q = n => ex(V(n), .3, 8), pk = -.3;
        nodes = [N('1', 'Low freq', v => ex(v, 30, 1000), 'Low gain', g18), N('2', 'Low-mid freq', v => ex(v, 40, 2000), 'Low-mid gain', g18, { pq: 'Low-mid Q', pk }), N('3', 'Mid freq', v => ex(v, 100, 10000), 'Mid gain', g18, { pq: 'Mid Q', pk }),
          N('4', 'High-mid freq', v => ex(v, 600, 16000), 'High-mid gain', g18, { pq: 'High-mid Q', pk }), N('5', 'High freq', v => ex(v, 1000, 16000), 'High gain', g18)];
        bands = nodes.map((n, k) => Math.abs(n.g) > .05 && [k === 0 ? 'ls' : k === 4 ? 'hs' : 'peak', n.f, n.pq ? Q(n.pq) : .7071, n.g]); const lc = V('Low cut'), hc = V('High cut');
        cuts = [['lc', 'Low cut', lc > .001, v => ex(v, 20, 1000), 0], ['hc', 'High cut', hc < .999, v => ex(v, 1000, 20000), W]]; if (lc > .001) bands.push(['hp', ex(lc, 20, 1000), .7071, 0]); if (hc < .999) bands.push(['lp', ex(hc, 1000, 20000), .7071, 0]); }
      else if (m === 1) { const lf = v => of([20, 30, 60, 100], v), hf = v => of([3000, 4000, 5000, 8000, 10000, 12000, 16000], v), af = v => of([5000, 10000, 20000], v);
        nodes = [N('lb', 'Low freq', lf, 'Low boost', v => lin(v, 0, 13.5), { dir: 'u' }), N('la', 'Low freq', lf, 'Low atten', v => -lin(v, 0, 17.5), { dir: 'd' }), N('hb', 'High freq', hf, 'High boost', v => lin(v, 0, 16), { dir: 'u' }), N('ha', 'Atten freq', af, 'High atten', v => -lin(v, 0, 16), { dir: 'd' })];
        bands = [['ls', nodes[0].f, .7, nodes[0].g], ['ls', nodes[1].f, .3, nodes[1].g], ['peak', nodes[2].f, ex(1 - V('Bandwidth'), .45, 2.5), nodes[2].g], ['hs', nodes[3].f, .6, nodes[3].g]]; }
      else if (m === 2) { const g12 = v => lin(v, -12, 12), sh = [opt('Low shape'), 0, opt('High shape')];
        nodes = [N('1', 'Low freq', v => of([30, 40, 50, 100, 200, 300, 400], v), 'Low gain', g12), N('2', 'Mid freq', v => of([200, 400, 600, 800, 1500, 3000, 5000], v), 'Mid gain', g12), N('3', 'High freq', v => of([2500, 5000, 7500, 10000, 12500, 15000, 20000], v), 'High gain', g12)];
        bands = nodes.map((n, k) => [sh[k] ? (k ? 'hs' : 'ls') : 'peak', n.f, sh[k] ? .7 : .45 + (k === 1 ? 1.6 : 1.4) * Math.abs(n.g) / 12, n.g]); if (opt('Filter')) bands.push(['hp', 50, .7071, 0], ['lp', 15000, .7071, 0]); }
      else { const g15 = v => lin(v, -15, 15), pk = -.3;
        nodes = [N('1', 'LF freq', v => ex(v, 30, 450), 'LF gain', g15), N('2', 'LMF freq', v => ex(v, 200, 2500), 'LMF gain', g15, { pq: 'LMF Q', pk }), N('3', 'HMF freq', v => ex(v, 600, 7000), 'HMF gain', g15, { pq: 'HMF Q', pk }), N('4', 'HF freq', v => ex(v, 1500, 16000), 'HF gain', g15)];
        bands = nodes.map((n, k) => [k === 0 ? 'ls' : k === 3 ? 'hs' : 'peak', n.f, n.pq ? ex(V(n.pq), .5, 2.5) : .7071, n.g]); const hp = V('HPF'); cuts = [['lc', 'HPF', hp > .001, v => ex(v, 16, 350), 0]]; if (hp > .001) bands.push(['hp', ex(hp, 16, 350), .7071, 0]); }
      const resp = m === 0 && f.v >= 2 ? anDb : bqDb, sum = fr => bands.reduce((a, b) => b ? a + resp(b[0], b[1], b[2], b[3], fr) : a, og); curve(sum, -18, 18, 0);
      const sel = m === 0 ? clamp(UI.eqBand | 0, 0, 4) : -1, Yn = d => fit(Yd(d), top + 7, top + h - 7);
      for (const [id, n, on, fx, edge] of cuts) { const x = on ? FX(fx(V(n))) : edge; cutGrip(fit(x, 5, W - 5), Yd(sum(on ? fx(V(n)) : FH(fit(x, 5, W - 5)))), { id, px: n, xOf: v => fit(FX(fx(v)), 5, W - 5), reset: [n], n: 0 }); }
      nodes.forEach(n => { const x = FX(n.f), a = Yn(n.g + og), b = Yn(sum(n.f)); if (Math.abs(a - b) > 9) dash(x, a, x, b, K.mute, .9); });   // a shelf's handle stands at its full gain, off the curve: tied to it
      nodes.map((n, k) => k).sort((a, b) => (a === sel) - (b === sel)).forEach(k => { const n = nodes[k]; grip(Object.assign({}, n, { x: FX(n.f), y: Yn(n.g + og), n: m === 1 ? 0 : k + 1, sel: k === sel, band: m === 0 ? k : undefined })); });
      break; }
    // the mixer consoles' own EQs: the same picture, with each console's bands and steps
    case 40: case 42: case 43: { fgrid(); hgrid(-18, 18, 6); spec(); const Yd = d => top + h * (18 - d) / 36, S = conBands(f), sum = fr => ceqDb(S, fr), of = (list, v) => list[dsc(v, list.length)], XF = fr => fr > 0 ? fit(FX(fr), 5, W - 5) : 5; let L, cuts = [];
      if (f.type === 40) { const mod = opt('Curve') === 1, mx = q => ceqMidMax(V(q), mod), pk = -.3;
        L = [['LF', v => ex(v, 30, 450), 15], ['LMF', v => ex(v, 200, 2500), mx('LMF Q'), { pq: 'LMF Q', pk }], ['HMF', v => ex(v, 600, 7000), mx('HMF Q'), { pq: 'HMF Q', pk }], ['HF', v => ex(v, 1500, 16000), 15]].map(([b, fq, r, o]) => [b + ' freq', fq, b + ' gain', v => lin(v, -r, r), o]);
        cuts = [['hp', 'High-pass', V('High-pass') > .001, v => ex(v, 16, 350), 5], ['lp', 'Low-pass', V('Low-pass') < .999, v => ex(v, 3000, 22000), W - 5]]; }
      else if (f.type === 42) L = [['LF', 2], ['MF', 1], ['HF', 0]].map(([b, k]) => [b + ' freq', v => of(PEQ_HZ[k], v), b + ' gain', v => of(PEQ_GAINS, v)]);
      else { L = [['LF freq', v => of(WEQ_HZ.lf, v), 'LF gain', v => lin(v, -16, 16)], ['Mid freq', v => of(WEQ_HZ.mid, v), 'Mid gain', v => lin(v, -18, 18)], [null, () => 12000, 'HF gain', v => lin(v, -16, 16)]]; cuts = [['hp', 'High-pass', opt('High-pass') > 0, v => of(WEQ_HZ.hp, v), 5]]; }
      curve(sum, -18, 18, 0);
      for (const [id, n, on, fx, edge] of cuts) { const x = on ? XF(fx(V(n))) : edge; cutGrip(x, Yd(on ? sum(fx(V(n))) : f.type === 43 ? -11 : sum(FH(edge))), { id, px: n, xOf: v => XF(fx(v)), reset: [n] }); }   // Warm's low band can be off too, at the same edge
      L.forEach(([fr, fx, gn, gx, o], k) => { const F0 = fx(fr ? V(fr) : 0), db = gx(V(gn)), x = XF(F0), y = Yd(fit(db, -17, 17)), b = Yd(fit(sum(Math.max(F0, SPEC_LO)), -17, 17)); if (Math.abs(y - b) > 9) dash(x, y, x, b, K.mute, .9);
        grip(Object.assign({ id: String(k + 1), n: k + 1, x, y, py: gn, yOf: v => Yd(gx(v)), reset: [gn] }, fr ? { px: fr, xOf: v => XF(fx(v)) } : {}, o || {})); });
      break; }
    case T.FILTER: { const lo = -36, hi = 12, Y = d => dB2y(d, top, h, lo, hi), mix = V('Mix'), blend = H2 => cdb(cadd(cx(1 - mix), cx(H2.re * mix, H2.im * mix))), push = v => top + h * (.92 - .84 * v);
      if (m === 5) { h -= 22; }   // the vowels stand along the bottom
      fgrid(); hgrid(lo, hi, 12); spec();
      if (m <= 4) { const cut = ex(V('Cutoff'), 20, 20000), res = V('Resonance'), typ = m === 0 ? opt('Type') : m === 1 ? opt('Type') : m === 3 ? opt('Type') : 0, mo = m === 4 ? V('Morph') : 0, n24 = m === 0 && opt('Slope');
        const F = fr => { const s1 = cx(0, fr / cut), one = cx(1), sq = cmul(s1, s1); let H2;
          if (m === 0) { const Q = .5 + res * res * 19.5, den = cadd(cadd(sq, cx(s1.re / Q, s1.im / Q)), one); H2 = cdiv(typ === 0 ? one : typ === 1 ? sq : typ === 2 ? cx(s1.re / Q, s1.im / Q) : cadd(sq, one), den); if (n24) H2 = cmul(H2, H2); }
          else if (m === 1) { const den = cadd(cpow(cadd(s1, one), 4), cx(res * 3.9)); H2 = cdiv(typ === 0 ? one : typ === 1 ? cpow(cadd(s1, one), 2) : typ === 2 ? cmul(cx(2), cmul(s1, cadd(s1, one))) : cpow(s1, 4), den); }
          else if (m === 2) H2 = cdiv(one, cadd(cmul(cpow(cadd(s1, one), 3), cadd(cx(.5), cx(.5 * s1.re, .5 * s1.im))), cx(res * 3.4)));
          else { const Q = Math.min(14, m === 3 ? .6 + res * res * 30 : .5 + res * res * 19.5), den = cadd(cadd(sq, cx(s1.re / Q, s1.im / Q)), one), lp = cdiv(one, den), hp = cdiv(sq, den), nt = cadd(lp, hp), mixc = (a, b, t) => cx(a.re * (1 - t) + b.re * t, a.im * (1 - t) + b.im * t);
            H2 = m === 3 ? (typ ? hp : lp) : mo < .5 ? mixc(lp, nt, 2 * mo) : mixc(nt, hp, 2 * mo - 1); }
          return blend(H2); };
        curve(F, lo, hi, lo); grip({ id: 'cut', x: FX(cut), y: fit(Y(F(cut * 1.0001)), top + 6, top + h - 6), px: 'Cutoff', xOf: v => FX(ex(v, 20, 20000)), py: 'Resonance', yOf: push, any: true, reset: ['Resonance'] }); }
      else if (m === 5) { const FT = [[800, 1150, 2900], [350, 2000, 2800], [270, 2140, 2950], [450, 800, 2830], [325, 700, 2700]], vo = V('Vowel'), v = Math.min(3.999, vo * 3.999), vi = Math.floor(v), vf = v - vi, sh = Math.pow(2, lin(V('Shift'), -1, 1)), Q = ex(V('Resonance'), 2, 20);
        const fqs = [0, 1, 2].map(k => (FT[vi][k] + (FT[vi + 1][k] - FT[vi][k]) * vf) * sh), gk = [1, .5, .25];
        curve(fr => { let sum = cx(0); fqs.forEach((fq, k) => { const s1 = cx(0, fr / fq), den = cadd(cadd(cmul(s1, s1), cx(s1.re / Q, s1.im / Q)), cx(1)), bp = cdiv(cx(s1.re / Q, s1.im / Q), den); sum = cadd(sum, cx(bp.re * gk[k] * 1.6, bp.im * gk[k] * 1.6)); }); return blend(sum); }, lo, hi, lo);
        const LX = u => W * (.1 + .8 * u), ly = top + h + 17; g.fillStyle = K.bg; g.fillRect(0, top + h + 3, W, H); hline(top + h + 3); 'AEIOU'.split('').forEach((t, k) => T2(t, LX(k / 4), ly, Math.abs(vo * 4 - k) < .3 ? K.acc : K.mute, 'center', 13, 600));
        grip({ id: 'vow', x: LX(vo), y: top + h + 3, px: 'Vowel', xOf: LX, py: 'Resonance', yOf: push, any: true, reset: ['Vowel'] }); }
      else { const fr0 = ex(V('Frequency'), 20, 5000), fb = lin(V('Feedback'), -.97, .97), sr = fxSR(), Dl = sr / fr0, F = fr => { const w = 2 * Math.PI * fr / sr, z = cx(Math.cos(w * Dl), -Math.sin(w * Dl)); return blend(cdiv(z, cadd(cx(1), cx(-fb * z.re, -fb * z.im)))); };
        const R = memo('comb', () => { const a = []; for (let x = 0; x <= W; x++) { let mn = 99, mx = -99; for (let k = 0; k < 8; k++) { const d = F(FH(x + k / 8)); mn = Math.min(mn, d); mx = Math.max(mx, d); } a.push([mn, mx]); } return a; });   // high up the teeth are closer than the pixels: each column shows the lowest and the highest
        g.fillStyle = K.acc; g.globalAlpha = .14; R.forEach(([, mx], x) => { const y = Y(mx); g.fillRect(x, y, 1, top + h - y); }); g.globalAlpha = 1; let py = null; R.forEach(([mn, mx], x) => { let a = Y(mx), b = Y(mn); if (py) { a = Math.min(a, py[1]); b = Math.max(b, py[0]); } g.fillRect(x, a - 1, 1, Math.max(2, b - a + 1)); py = [Y(mx), Y(mn)]; });
        grip({ id: 'comb', x: FX(fr0), y: fit(Y(F(fr0)), top + 6, top + h - 6), px: 'Frequency', xOf: v => FX(ex(v, 20, 5000)), py: 'Feedback', yOf: push, any: true, reset: ['Feedback'] }); }
      break; }
    case T.COMP: { wordLine();
      if (m === 1 || m === 2) { dial(gr); say('', dbT(gr), K.mute, gr < -.05 ? K.ink : K.mute); break; }
      // the curve on the left, the last seconds on the right, both on one scale of level: what stands above the threshold's line is pushed down
      const LO = m === 3 ? -48 : -60, thr = m === 3 ? lin(V('Threshold'), -40, 0) : lin(V('Threshold'), -60, 0), rOf = v => m === 3 ? [2, 4, 10][dsc(v, 3)] : ex(v, 1, 20), ratio = rOf(V('Ratio')), knee = m === 3 ? 3 : lin(V('Knee'), 0, 18), slope = 1 / ratio - 1;
      const beside = h < W * .55, x1 = W - BAR, S = beside ? h : x1 - 6, X = d => 6 + S * (d - LO) / -LO, Y = d => top + h * d / LO, out = d => { const o = d - thr; return d + (knee > 0 && 2 * Math.abs(o) <= knee ? slope * (o + knee / 2) ** 2 / (2 * knee) : o > 0 ? slope * o : 0); }, x0 = beside ? 6 + S + 8 : 6;
      for (let d = -12; d > LO; d -= 12) { vline(X(d)); hline(Y(d), K.line, 6, 6 + S); if (beside) hline(Y(d), K.line, x0, x1); }
      past(x0, x1, top, h, (c, x, out, inn, d, was, row, R) => { rollBar(c, x, row(Y(toDb(inn))), R, K.mute, .4); rollBar(c, x, row(Y(toDb(out))), R, K.acc, .5); return rollDot(c, x, row(top + h * Math.min(1, -d / 24)), was, K.ink, .7, R); });
      dash(X(LO), Y(LO), X(0), Y(0), K.mute, .7); plot(u => Y(out(LO - LO * u)), 6, 6 + S); dash(X(thr), Y(thr), x1, Y(thr));
      if (gr < -.05 && slope < 0) { const d = Math.min(0, thr + gr / slope); g.beginPath(); g.arc(X(d), Y(out(d)), 4, 0, 7); g.fillStyle = K.alt; g.fill(); }
      gainBar(gr, 24); say('', dbT(gr), K.mute, lit(gr));
      grip({ id: 'ratio', x: X(0), y: Y(out(0)), py: 'Ratio', yOf: thr < -9 ? v => Y(thr - thr / rOf(v)) : v => Y(0) + v * h * .5, reset: ['Ratio'] }); grip({ id: 'thr', x: X(thr), y: Y(out(thr)), px: 'Threshold', py: 'Threshold', xOf: v => X(lin(v, m === 3 ? -40 : -60, 0)), yOf: v => Y(lin(v, m === 3 ? -40 : -60, 0)), any: true, reset: ['Threshold'] }); break; }
    case T.DUCK: { wordLine(); const depth = lin(V('Depth'), 0, 60), fl = Math.pow(10, -depth / 20), ms = [lin(V('Attack'), 0, 50), lin(V('Hold'), 0, 500), ex(V('Release'), 10, 1000)], all = ms[0] + ms[1] + ms[2], cur = lin(V('Curve'), -1, 1) * .97, x1 = W - BAR;
      const span = cv._hold || [200, 400, 800, 2000].find(q => q >= all * 1.04) || 2000, X = t => 8 + (x1 - 8) * t / span, Y = gl => top + 4 + (h - 8) * (1 - gl), a = ms[0], b = a + ms[1], e = all, rel = u => 1 - (1 - fl) * (1 - tfCurve(u, cur));   // the time across is one of four, and stays while a handle is held
      if (live && SCOPE.wv.n) duckWaves(g, cv, f, 8, x1, top, h, K, Y); hline(Y(1), K.line, 8, x1); hline(Y(fl), K.line, 8, x1); for (let k = 1; k < 4; k++) vline(X(span * k / 4));
      g.beginPath(); g.moveTo(X(0), Y(1)); g.lineTo(X(a), Y(fl)); g.lineTo(X(b), Y(fl)); for (let k = 1; k <= 40; k++) g.lineTo(X(b + ms[2] * k / 40), Y(rel(k / 40))); g.lineTo(X(span), Y(1)); g.strokeStyle = K.acc; g.lineWidth = 2; g.stroke(); gainBar(gr, Math.max(6, depth));
      if (wordsUp) for (let k = 1; k < 4; k++) if (X(span * k / 4) < W - 70) T2(span < 2000 ? Math.round(span * k / 4) + (k === 1 ? ' ms' : '') : span * k / 4000 + (k === 1 ? ' s' : ''), X(span * k / 4), 13, K.mute, 'center', 9.5); say('', dbT(gr), K.mute, lit(gr)); const dY = v => Y(Math.pow(10, -lin(v, 0, 60) / 20));
      grip({ id: 'crv', x: X(b + ms[2] / 2), y: Y(rel(.5)), py: 'Curve', yOf: v => Y(1 - (1 - fl) * (1 - tfCurve(.5, lin(v, -1, 1) * .97))), reset: ['Curve'], hold: span }); grip({ id: 'rel', x: X(e), y: Y(1), px: 'Release', xOf: v => X(b + ex(v, 10, 1000)), reset: ['Release'], hold: span });
      grip({ id: 'hold', x: X(b), y: Y(fl), px: 'Hold', xOf: v => X(a + lin(v, 0, 500)), py: 'Depth', yOf: dY, dir: 'r', reset: ['Hold'], hold: span }); grip({ id: 'atk', x: X(a), y: Y(fl), px: 'Attack', xOf: v => X(lin(v, 0, 50)), py: 'Depth', yOf: dY, dir: 'l', any: true, reset: ['Attack', 'Depth'], hold: span }); break; }
    case T.SAT: { let fn; const mix = V('Mix'), og = Math.pow(10, lin(V('Output'), -24, 6) / 20), dr = lin(V('Drive'), 0, 36);
      if (m === 0) { const type = opt('Type'), dg = Math.pow(10, dr / 20); fn = x => { const v = x * dg, y = type === 0 ? Math.tanh(v) : type === 1 ? fit(v, -1, 1) : type === 2 ? Math.tanh(v + .25) - .24491866 : Math.sin(v); return (x + (y - x) * mix) * og; }; }
      else { const dg = Math.pow(10, (dr + (opt('Punish') ? 20 : 0)) / 20), cv2 = [null, a => fsatJ(a + .25) - .2449, a => fsatJ(a * .8) * 1.25, a => fit(a * 1.1, -1, 1) * .6 + fsatJ(a * 1.6) * .4, a => fsatJ(a * .6) / .6 * .8 + a * .2 / (1 + Math.abs(a) * .2), a => fit(a * 3 + .35 * Math.abs(a), -1, 1) * .8][m]; fn = x => (x + (cv2(x * dg) - x) * mix) * og; }
      const S = shape(fn, -1.2, 1.2); tug('Drive', S, fn, .16); break; }
    case T.CLIP: { wordLine(); const dg = Math.pow(10, lin(V('Drive'), 0, 24) / 20), ce = Math.pow(10, lin(V('Ceiling'), -24, 0) / 20), kn = V(m ? 'Knee' : 'Softness'), mix = V('Mix');
      const fn = x => { const v = x * dg / ce, av = Math.abs(v); let y; if (m === 0) { const hh = fit(v, -1, 1); y = kn > .001 ? hh + (Math.tanh(v) - hh) * kn : hh; } else if (m === 1) { const k = .05 + .6 * kn; y = av <= 1 - k ? v : Math.sign(v) * (1 - k + k * fsatJ((av - 1 + k) / k)); } else y = (fsatJ(v * (1 + kn) + .12) - fsatJ(.12)) / (1 + kn * .2); return x + (y * ce - x) * mix; };
      // beside the curve, the last seconds as a waveform on the same scale: what goes over the ceiling (dim) and what is left (bright)
      const wave = (x0, x1, Y) => { hline(Y(0), K.line, x0, x1); return past(x0, x1, Y(1.2), Y(-1.2) - Y(1.2), (c, x, out, inn, d, was, row) => { for (const [a, col, al] of [[inn * dg, K.mute, .55], [out, K.acc, .8]]) if (a > .002) rollBar(c, x, row(Y(Math.min(1.2, a))), row(Y(-Math.min(1.2, a))), col, al); }); };
      const S = shape(fn, -1.2, 1.2, { past: wave }); for (const k of [1, -1]) dash(S.X(0), S.Y(k * ce), S.wx0 > S.X(1) ? S.wx1 : S.X(1.2), S.Y(k * ce), K.ink, .7); say('', gr ? dbT(gr) : '', K.mute, lit(gr));
      grip({ id: 'clip', x: S.X(Math.min(1.1, ce / dg)), y: S.Y(ce), px: 'Drive', xOf: v => -v * S.S * .8, py: 'Ceiling', yOf: v => S.Y(Math.pow(10, lin(v, -24, 0) / 20)), any: true, reset: ['Ceiling'] }); break; }
    case T.DELAY: { wordLine(); const sync = V('Sync') > .5, DV = [.125, 1 / 6, .25, 1 / 3, .375, .5, 2 / 3, .75, 1, 1.5, 2], beat = 60000 / P.bpm, msOf = v => sync ? DV[Math.round(v * 10)] * beat : ex(v, 1, 2000), n = sync ? 'Division' : 'Time', ms = msOf(V(n)), fb = lin(V('Feedback'), 0, .95), pp = V('Ping-pong') > .5, age = m ? V('Age') : 0;
      const span = sync ? beat * 4.2 : cv._hold || (ms <= 280 ? 600 : 2400), x0 = pp ? 24 : 12, X = t => x0 + (W - x0 - 8) * t / span, lane = k => pp ? (k % 2 ? top + h / 2 - 3 : top + h) : top + h, LH = (pp ? h / 2 - 3 : h) - 4;   // left and right on their own lines, or one line for both
      for (let t = 0; t <= span; t += sync ? beat : span / 4) vline(X(t)); hline(top + h); if (pp) { hline(top + h / 2 - 3); T2('L', 8, top + h / 4, K.mute, 'left', 10); T2('R', 8, top + h * .75, K.mute, 'left', 10); }
      g.fillStyle = K.ink; g.fillRect(X(0) - 1.5, top + 4, 3, h - 4); if (pp) { g.fillStyle = K.bg; g.fillRect(X(0) - 1.5, top + h / 2 - 2, 3, 5); }
      for (let k = 1, a = 1; X(k * ms) < W - 2 && a > .02; k++, a *= fb * (1 - age * .25)) { const x = X(k * ms) + (m === 1 ? Math.sin(k * 1.7) * V('Wow') * 3 : 0); g.fillStyle = K.acc; g.globalAlpha = m === 2 ? Math.max(.35, 1 - k * .08) : 1; g.fillRect(x - 1.5, lane(k) - LH * a, 3, LH * a); } g.globalAlpha = 1;
      say('', `${Math.round(ms)} ms`); const two = Math.min(X(2 * ms), W - 8), drop = 1 - age * .25;
      grip({ id: 'fb', x: two, y: lane(2) - LH * fb * drop, py: 'Feedback', yOf: v => lane(2) - LH * lin(v, 0, .95) * drop, any: true, reset: ['Feedback'], hold: sync ? 0 : span }); grip({ id: 'time', x: X(ms), y: lane(1) - LH, px: n, xOf: v => X(msOf(v)), reset: [n], hold: sync ? 0 : span }); break; }
    case T.REVERB: { // level against time: 0 to -60 dB down, the seconds across drawn closer together the later they are
      wordLine(); const big = m === 4, Tm = big ? 115 : 22, X = t => 12 + (W - 24) * Math.pow(fit(t, 0, Tm) / Tm, .38), Y = d => top + 3 + (h - 6) * (1 - (Math.pow(10, d / 60) - .1) / .9), decOf = v => big ? ex(v, 1, 100) : ex(v, .2, 20), dec = decOf(V('Decay')), pre = lin(V('Predelay'), 0, big ? 300 : 200) / 1000;
      const ticks = big ? [1, 5, 10, 20, 50, 100] : [.1, .5, 1, 2, 5, 10, 20]; for (const d of [-20, -40]) hline(Y(d)); for (const t of ticks) { vline(X(t)); if (wordsUp) T2(t + (t === ticks[ticks.length - 1] ? ' s' : ''), X(t), 13, K.mute, 'center', 9.5); }
      const hiK = v => .16 + .84 * Math.pow(v, 1.25), er = m === 1 ? 1 - V('Depth') : 0, swell = big ? Math.max(0, -lin(V('Gravity'), -1, 1)) : 0, freeze = big && opt('Freeze') === 1, era = m === 3 && opt('Era') === 0, lines = [];
      if (m === 1) lines.push([ex(V('Bass mult'), .25, 4), K.alt, .6]); if (m === 0 || m === 2) lines.push([hiK(V('Damping')), K.alt, .6]); if (m === 1) lines.push([ex(V('High mult'), .1, 1.5), K.mute, .8]); if (m === 3) lines.push([ex(V('Bass mult'), .25, 4), K.alt, .6]); lines.push([1, K.acc, 1]);
      if (er > 0) { g.fillStyle = K.ink; for (let k = 0; k < 8; k++) { const t = pre + (7 + k * 8) / 1000 * lin(V('Early size'), .3, 1.2) * 2, y = Y(-6 - k * 2); g.globalAlpha = er * (.9 - k * .08); g.fillRect(X(t) - 1, y, 2, top + h - y); } g.globalAlpha = 1; }
      const at = (t, k) => { let d = freeze ? 0 : -60 * t / (dec * k); if (swell) d -= swell * 30 * Math.max(0, 1 - t / (dec * .3)); if (era) d = Math.round(d / 3) * 3; return Math.max(-60, d); };
      for (const [k, col, al] of lines) { g.beginPath(); g.moveTo(X(0), Y(-60)); g.lineTo(X(pre), Y(-60)); g.lineTo(X(pre), Y(at(0, k))); const x1 = freeze ? W - 12 : X(pre + dec * k); for (let x = X(pre); x < x1; x += 2) { const u = (x - 12) / (W - 24); g.lineTo(x, Y(at(Math.max(0, Math.pow(u, 1 / .38) * Tm - pre), k))); } g.lineTo(x1, Y(freeze ? 0 : -60)); g.globalAlpha = al; g.strokeStyle = col; g.lineWidth = 2; g.stroke(); if (k === 1) { g.lineTo(X(pre), Y(-60)); g.closePath(); g.globalAlpha = .12; g.fillStyle = col; g.fill(); } g.globalAlpha = 1; }
      const foot = (id, n, kf, d) => grip({ id, x: X(pre + dec * kf(V(n)) * d / 60), y: Y(-d), px: n, xOf: v => X(pre + dec * kf(v) * d / 60), reset: [n] });   // a line's handle sits where that line has fallen by d dB
      if (m === 1 || m === 3) foot('bass', 'Bass mult', v => ex(v, .25, 4), 40); if (m === 0 || m === 2) foot('damp', 'Damping', hiK, 22); if (m === 1) foot('high', 'High mult', v => ex(v, .1, 1.5), 20);
      grip({ id: 'pre', x: X(pre), y: Y(0), px: 'Predelay', xOf: v => X(lin(v, 0, big ? 300 : 200) / 1000), reset: ['Predelay'] }); grip({ id: 'dec', x: freeze ? W - 12 : X(pre + dec), y: Y(freeze ? 0 : -60), px: 'Decay', xOf: v => X(pre + decOf(v)), any: true, reset: ['Decay'] }); break; }
    case T.CHORUS: case T.PHASER: { // three seconds of the sweep; a crest stands on the handle, so sideways is faster or slower and up is deeper
      const span = 3, y0 = top + h / 2, A = h / 2 - 7, PX = u => 10 + (W - 20) * u; let waves, x, dp = 1, gp;
      if (f.type === T.CHORUS && m === 1 || f.type === T.CHORUS && m === 2) { const k = opt('Mode'), n = m === 1 ? 3 : 4, r = m === 1 ? [.513, .863, 9.75][k] : [.25, .25, .25, .5][k]; dp = m === 1 ? [1, 1, .25][k] : [.3, .5, .75, 1][k]; const at = q => PX((dsc(q, n) + .5) / n); x = at(V('Mode')); waves = [[r, 0, K.acc, 1], [r, .5, K.alt, 1]]; gp = { px: 'Mode', xOf: at, reset: ['Mode'] }; for (let q = 1; q < n; q++) vline(PX(q / n)); }
      else { const r = f.type === T.PHASER ? (m ? ex(V('Rate'), .1, 10) : ex(V('Rate'), .03, 5)) : m === 3 ? ex(V('Rate'), .02, 5) : ex(V('Rate'), .05, 6), dn = f.type === T.PHASER && m ? null : 'Depth'; dp = dn ? V('Depth') : .8; x = PX(V('Rate'));
        waves = [[r, 0, K.acc, m === 3]]; if (f.type === T.CHORUS) waves.push([r, m === 3 ? V('Stereo') * .5 : .25, K.alt, m === 3]); gp = { px: 'Rate', xOf: PX, py: dn, yOf: v => y0 - A * v, reset: ['Rate'] }; }
      hline(y0); waves.reverse().forEach(([r, ph, col, tri]) => plot((u, q) => { const t = r * (q - x) / (W - 20) * span + ph, k = t - Math.floor(t); return y0 - A * dp * (tri ? 1 - 4 * Math.min(k, 1 - k) : Math.cos(2 * Math.PI * k)); }, 10, W - 10, col, 2, 1, 1)); grip(Object.assign({ id: 'lfo', x, y: y0 - A * dp, any: true }, gp)); break; }
    case T.HYPER: { // each voice's pitch over time, coloured from left (ring) to right (alt) by where it sits; the grey line is in tune
      const rate = ex(V('Rate'), .05, 5), ct = V('Detune') * 35, N = 2 + opt('Voices'), RM = [1, .83, 1.19, .71, 1.31, .91, 1.09, .77], MS = [7.1, 12.3, 9.7, 14.9, 8.4, 16.2, 10.8, 11.6], P0 = [0, .37, .71, .13, .53, .89, .29, .61], y0 = top + h / 2, A = h / 2 - 6, PX = u => 10 + (W - 20) * u, x = PX(V('Rate')); hline(y0);
      for (let k = N - 1; k >= 0; k--) { const fr = rate * RM[k], dep = Math.min(ct / 1731.234 * 48000 / (2 * Math.PI * fr), Math.min(MS[k] * 48 - 96, 288)), q = dep * 2 * Math.PI * fr / 48000 * 1731.234, pos = N > 1 ? k / (N - 1) : .5; plot((u, xx) => y0 - A * (q / 35) * Math.cos(2 * Math.PI * (fr * (xx - x) / (W - 20) * 3 + P0[k])), 10, W - 10, hexMix(K.acc, K.alt, V('Spread') > .01 ? pos : .5), 2, .5 + .5 * pos); }
      grip({ id: 'lfo', x, y: y0 - A * V('Detune'), px: 'Rate', xOf: PX, py: 'Detune', yOf: v => y0 - A * v, any: true, reset: ['Detune'] }); break; }
    case T.CRUSH: { if (m === 1) { // the old sampler: its filter, with the 13 kHz above which its converter folds
        fgrid(); hgrid(-36, 12, 12); const fc = ex(V('Filter'), 500, 18000), q2 = .6 + V('Resonance') * 4, F = fr => { const s1 = cx(0, fr / fc), den = cadd(cadd(cmul(s1, s1), cx(s1.re / q2, s1.im / q2)), cx(1)); return 2 * cdb(cdiv(cx(1), den)); }; curve(F, -36, 12, -36); dash(FX(13020), top, FX(13020), top + h, K.mute);
        grip({ id: 'flt', x: FX(fc), y: fit(dB2y(F(fc), top, h, -36, 12), top + 6, top + h - 6), px: 'Filter', xOf: v => FX(ex(v, 500, 18000)), py: 'Resonance', yOf: v => top + h * (.92 - .84 * v), any: true, reset: ['Resonance'] }); break; }
      // a slow sine, held and rounded as the settings say: sideways a lower rate, up fewer bits
      const X = k => 10 + (W - 20) * k / 400, Y = q => top + h / 2 - (h / 2 - 6) * q, a = m ? V('Amount') : 0, bits = m ? lin(a, 14, 6) : lin(V('Bits'), 16, 2), hold = m ? 44100 / ex(1 - a, 6000, 44100) * 3 : ex(V('Downsample'), 1, 50), lv = Math.pow(2, bits) / 2, at = k => Math.sin(2 * Math.PI * k / 200);
      hline(Y(0)); plot(u => Y(at(u * 400)), 10, W - 10, K.mute, 1); g.beginPath(); let held = 0, nx = 0, was = 0; for (let k = 0; k <= 400; k += .5) { if (k >= nx) { nx += Math.max(.5, hold); held = Math.round(at(k) * lv) / lv; } const y = Y(held); if (k) { g.lineTo(X(k), was); g.lineTo(X(k), y); } else g.moveTo(X(k), y); was = y; } g.strokeStyle = K.acc; g.lineWidth = 2; g.stroke();
      if (m && V('Noise') > .02) { g.fillStyle = K.ink; for (let k = 0; k < 60 * V('Noise'); k++) g.fillRect(10 + ((k * 97) % (W - 20)), top + ((k * 53) % h), 1.5, 1.5); }
      const PX = u => 10 + (W - 20) * u, PY = v => top + h - 6 - (h - 12) * v; grip(m ? { id: 'pad', x: PX(V('Tone')), y: PY(a), px: 'Tone', xOf: PX, py: 'Amount', yOf: PY, any: true, reset: ['Amount'], cross: 2 } : { id: 'pad', x: PX(V('Downsample')), y: PY(V('Bits')), px: 'Downsample', xOf: PX, py: 'Bits', yOf: PY, any: true, reset: ['Bits', 'Downsample'], cross: 2 }); break; }
    case T.TRANS: { wordLine(); const M = 1.86, x1 = W - BAR, X = t => 10 + (x1 - 18) * t, Y = q => top + h - 2 - (h - 6) * q / M, env = t => t < .05 ? t / .05 : Math.exp(-(t - .05) * 2.3), aOf = v => 1 + lin(v, -1, 1) * .8, sOf = v => 1 + lin(v, -1, 1) * .6, aG = aOf(V('Attack')), sG = sOf(V('Sustain'));
      const G = t => { const u = fit((t - .05) / .18, 0, 1), k = u * u * (3 - 2 * u); return aG + (sG - aG) * k; }; hline(top + h - 1, K.line, 0, x1); plot(u => Y(env(u)), X(0), X(1), K.mute, 1, 1, 1); plot(u => Y(env(u) * G(u)), X(0), X(1), K.acc, 2, 1, 1); gainBar(gr, 12); say('', dbT(gr), K.mute, lit(gr)); T2('Attack', X(.05) + 12, Y(aG) - 1, K.mute); T2('Sustain', X(.5) + 8, Y(env(.5) * sG) - 9, K.mute);
      grip({ id: 'sus', x: X(.5), y: Y(env(.5) * sG), py: 'Sustain', yOf: v => Y(env(.5) * sOf(v)), reset: ['Sustain'] }); grip({ id: 'atk', x: X(.05), y: Y(aG), py: 'Attack', yOf: v => Y(aOf(v)), reset: ['Attack'] }); break; }
    case T.UTIL: { wordLine(); // the sound as seen from the listener: which way it points, how wide it opens, how far it reaches
      const x0 = W / 2, R = Math.min(W / 2 - 14, h - 10), y0 = Math.round(top + (h + R) / 2), rOf = v => R * (.3 + .7 * v), r = rOf(V('Gain')), pan = V('Pan') * 2 - 1, width = lin(V('Width'), 0, 2), a = -Math.PI / 2 + pan * Math.PI / 3, sp = Math.max(.015, width / 2 * Math.PI / 2 * .92), lo = Math.max(-Math.PI, a - sp), hi = Math.min(0, a + sp), at = (q, d) => [x0 + Math.cos(q) * d, y0 + Math.sin(q) * d];
      g.strokeStyle = K.line; g.lineWidth = 1; for (const q of [.5, 1]) { g.beginPath(); g.arc(x0, y0, rOf(q), Math.PI, 0); g.stroke(); } hline(y0, K.line, x0 - R, x0 + R); vline(x0, K.line, y0 - R, y0);
      g.beginPath(); g.moveTo(x0, y0); g.arc(x0, y0, r, lo, hi); g.closePath(); g.globalAlpha = .25; g.fillStyle = K.acc; g.fill(); g.globalAlpha = 1; g.strokeStyle = K.acc; g.lineWidth = 2; g.stroke();
      say(V('Bass mono') > .001 ? 'Mono below ' + fHz(ex(V('Bass mono'), 20, 500)) : '', '0 dB', K.mute); if (words) words[1] = ''; const e = at(hi, r * .72), n = at(a, r);
      grip({ id: 'wid', x: e[0], y: e[1], px: 'Width', xOf: v => { const q = a + lin(v, 0, 2) / 2 * Math.PI / 2 * .92; return x0 + r * .72 * (q < 0 ? Math.cos(q) : 1 + q); }, reset: ['Width'] }); grip({ id: 'pan', x: n[0], y: n[1], px: 'Pan', xOf: v => x0 + r * Math.sin((v * 2 - 1) * Math.PI / 3), py: 'Gain', yOf: v => y0 - rOf(v) * Math.cos(pan * Math.PI / 3), pq: 'Width', pk: .3, any: true, reset: ['Pan', 'Gain'] }); break; }
    case T.LIMIT: { wordLine(); const LO = -30, HI = 3, inp = lin(V('Input'), 0, 24), ce = lin(V('Ceiling'), -12, 0), Y = d => top + h * (HI - d) / (HI - LO), x1 = W - BAR;   // the last seconds: what comes in (dim), what is left under the ceiling (bright), how much is held back (from the top)
      for (const d of [0, -6, -12, -18, -24]) hline(Y(d), K.line, 0, x1); if (h >= 90) for (const d of [-12, -24]) T2('−' + -d, 4, Y(d) + 8, K.mute, 'left', 9);
      past(0, x1, top, h, (c, x, out, inn, d, was, row, R) => { rollBar(c, x, row(Y(toDb(inn) + inp)), R, K.mute, .4); rollBar(c, x, row(Y(toDb(out))), R, K.acc, .5); return rollDot(c, x, row(top + h * Math.min(1, -d / (HI - LO))), was, K.ink, .7, R); }); hline(Y(ce), K.ink, 0, x1); gainBar(gr, 18);
      say('', dbT(gr), K.mute, lit(gr)); grip({ id: 'in', x: 10, y: Y(-inp), py: 'Input', yOf: v => -v * h * .8, any: true, reset: ['Input'], draw: false }); grip({ id: 'ceil', x: x1 - 12, y: Y(ce), py: 'Ceiling', yOf: v => Y(lin(v, -12, 0)), reset: ['Ceiling'] }); break; }
    case T.MBAND: { // three bands along the frequencies: each one's level setting, and what is being done to it right now
      fgrid(); spec(); const xs = [ex(V('Low split'), 60, 600), ex(V('High split'), 1000, 10000)].map(FX), ed = [0, ...xs, W], Y = d => top + h * (24 - d) / 48; hline(Y(0)); ['Low', 'Mid', 'High'].forEach((n, b) => { const x0 = ed[b] + 2, x1 = ed[b + 1] - 1, gd = lin(V(n + ' gain'), -24, 24), d = vis ? fit(vis[b], -24, 24) : 0, y = Y(gd); g.globalAlpha = .1; g.fillStyle = K.acc; g.fillRect(x0, y, x1 - x0, top + h - y); g.globalAlpha = .6; g.fillStyle = d < 0 ? K.acc : K.alt; if (Math.abs(d) > .05) g.fillRect(x0, Math.min(y, Y(gd + d)), x1 - x0, Math.abs(Y(gd + d) - y)); g.globalAlpha = 1; g.fillStyle = K.acc; g.fillRect(x0, Math.round(y) - 1, x1 - x0, 2);
        T2(vis && Math.abs(d) > .05 ? dbT(d).replace(' dB', '') : n, (x0 + x1) / 2, top + 7, vis && Math.abs(d) > .05 ? (d < 0 ? K.acc : K.alt) : K.mute, 'center', 10); });
      [['Low split', 60, 600], ['High split', 1000, 10000]].forEach(([n, a, b], k) => { vline(xs[k], K.mute); cutGrip(xs[k], top + h * .74, { id: 's' + k, px: n, xOf: v => FX(ex(v, a, b)), reset: [n] }); });
      ['Low', 'Mid', 'High'].forEach((n, b) => grip({ id: 'g' + b, x: (ed[b] + ed[b + 1]) / 2, y: Y(lin(V(n + ' gain'), -24, 24)), py: n + ' gain', yOf: v => Y(lin(v, -24, 24)), reset: [n + ' gain'] })); break; }
    case T.MBD: { const sel = UI.mbBand == null ? 1 : UI.mbBand, rh = h / 3, x0 = MBD_X0, x1 = W - 44, LO = -72, HI = 0, X = d => x0 + (x1 - x0) * (fit(d, LO, HI) - LO) / (HI - LO), k1 = q => fmtHz(q);   // (its drag: mbdScreenDrag in ui/devices.js, same places)
      const on = [p[8] >= .5, true, p[9] >= .5], solo = dsc(p[7], 4), f1 = ex(p[0], 40, 1000), f2 = ex(p[1], 800, 12000), rng = [`< ${k1(f1)}`, `${k1(f1)}–${k1(f2)}`, `> ${k1(f2)}`];
      for (const d of [-60, -48, -36, -24, -12]) vline(X(d));
      [2, 1, 0].forEach((b, r) => { const y = top + r * rh, q = p.slice(10 + 8 * b, 18 + 8 * b), ta = lin(q[1], -60, 0), tb = Math.min(ta, lin(q[3], -80, 0)), yb = y + 3, bh = rh - 6, quiet = !on[b] || (solo && solo - 1 !== b);
        g.globalAlpha = quiet ? .35 : 1;
        if (b === sel) { g.fillStyle = K.line; g.globalAlpha *= .7; g.fillRect(0, y + 1, W, rh - 2); g.globalAlpha = quiet ? .35 : 1; }
        const up = q[4] > .504, dn = q[4] < .496, comp = q[2] > .2;
        if (up || dn) { g.fillStyle = up ? K.alt : K.mute; g.globalAlpha *= .35; g.fillRect(x0, yb, X(tb) - x0, bh); g.globalAlpha = quiet ? .35 : 1; }   // below the bottom threshold: lifted (or pushed down)
        g.fillStyle = comp ? K.acc : K.alt; g.globalAlpha *= .35; g.fillRect(X(ta), yb, x1 - X(ta), bh); g.globalAlpha = quiet ? .35 : 1;   // above the top one: pushed down (or up)
        const lv = vis ? vis[3 + b] : -120; if (lv > LO) { g.fillStyle = K.ink; g.fillRect(x0, yb + bh * .3, X(lv) - x0, bh * .4); }
        g.fillStyle = K.ink; g.fillRect(Math.round(X(ta)) - 1, yb, 2, bh); g.fillStyle = up ? K.alt : K.mute; g.fillRect(Math.round(X(tb)) - 1, yb, 2, bh);
        T2(['LOW', 'MID', 'HIGH'][b], 6, y + rh / 2 - (rh > 26 ? 6 : 0), b === sel ? K.ink : K.mute, 'left', 10, 700); if (rh > 26) T2(on[b] ? rng[b] : 'off', 6, y + rh / 2 + 7, K.mute, 'left', 8.5, 400);
        const d = vis && on[b] ? vis[b] : 0; T2((d > .05 ? '+' : '') + d.toFixed(1), W - 6, y + rh / 2, Math.abs(d) > .05 ? (d < 0 ? K.acc : K.alt) : K.mute, 'right', 10.5, 600);
        g.globalAlpha = 1; });
      if (solo) T2('Solo ' + ['', 'low', 'mid', 'high'][solo], (x0 + x1) / 2, top + 2, K.acc, 'center', 9, 600); break; }
    case T.TAPE: { const r = Math.min(h * .42, W * .2), y = top + Math.max(r + 2, h / 2 - r * .3), x1 = W / 2 - r * 1.35, x2 = W / 2 + r * 1.35, wow = V('Wow'), fl = V('Flutter'), wob = wow * 3 + fl * 1.5, yb = Math.min(top + h - 3, y + r * 1.6);   // two reels, the tape under them as unsteady as Wow and Flutter make it
      for (const [x, full] of [[x1, .9], [x2, .62]]) { g.beginPath(); g.arc(x, y, r * full, 0, 7); g.fillStyle = K.line; g.globalAlpha = .55; g.fill(); g.globalAlpha = 1; g.beginPath(); g.arc(x, y, r, 0, 7); g.strokeStyle = K.ink; g.lineWidth = 1.5; g.stroke(); g.beginPath(); g.arc(x, y, r * .28, 0, 7); g.fillStyle = K.bg; g.fill(); g.stroke();
        for (let k = 0; k < 3; k++) { const a = .4 + k * 2.094; g.beginPath(); g.moveTo(x + Math.cos(a) * r * .32, y + Math.sin(a) * r * .32); g.lineTo(x + Math.cos(a) * r * .85, y + Math.sin(a) * r * .85); g.stroke(); } }
      g.strokeStyle = K.acc; g.lineWidth = 2; g.beginPath(); g.moveTo(x1 - r * .9, y); g.lineTo(x1 - r * .55, yb - 3); for (let k = 0; k <= 60; k++) g.lineTo(x1 - r * .55 + (x2 - x1 + r * 1.1) * k / 60, yb - 3 + Math.sin(k * .75) * wob * (m + 1) * .6); g.lineTo(x2 + r * .62, y); g.stroke();
      grip({ id: 'drv', x: W / 2, y, py: 'Drive', yOf: v => -v * h * .9, any: true, draw: false, reset: ['Drive'] }); break; }
    case T.GATE: { wordLine(); const LO = -84, thr = lin(V('Threshold'), -80, 0), hy = lin(V('Hysteresis'), 0, 12), Y = d => top + h * d / LO, x1 = W - BAR;   // opens above the line, closes below the dashed one
      for (const d of [-20, -40, -60]) hline(Y(d), K.line, 0, x1); const q = past(0, x1, top, h, (c, x, out, inn, d, was, row, R) => { rollBar(c, x, row(Y(toDb(inn))), R, K.mute, .4); rollBar(c, x, row(Y(toDb(out))), R, K.acc, .55); }); hline(Y(thr), K.ink, 0, x1); if (hy > .05) dash(0, Y(thr - hy), x1, Y(thr - hy), K.ink, .6); gainBar(gr, 80); say(gr < -3 ? 'Closed' : live && q ? 'Open' : '', dbT(gr), gr < -3 ? K.mute : K.acc, lit(gr));
      grip({ id: 'hys', x: 12, y: Y(thr - hy), py: 'Hysteresis', yOf: v => Y(thr - lin(v, 0, 12)), reset: ['Hysteresis'] }); grip({ id: 'thr', x: x1 - 12, y: Y(thr), py: 'Threshold', yOf: v => Y(lin(v, -80, 0)), any: true, reset: ['Threshold'] }); break; }
    case T.DISP: { wordLine(); fgrid(); const n = Math.round(1 + V('Amount') * 47), fc = ex(V('Frequency'), 20, 20000), Q = ex(V('Pinch'), .2, 8), sr = fxSR(), w0 = 2 * Math.PI * Math.min(fc, .45 * sr) / sr, al = Math.sin(w0) / (2 * Q), a0 = 1 + al, a1 = -2 * Math.cos(w0) / a0, a2 = (1 - al) / a0;   // how much later each frequency arrives
      const ph = fr => { const w = 2 * Math.PI * fr / sr, num = cx(a2 + a1 * Math.cos(w) + Math.cos(2 * w), -(a1 * Math.sin(w) + Math.sin(2 * w))), den = cx(1 + a1 * Math.cos(w) + a2 * Math.cos(2 * w), -(a1 * Math.sin(w) + a2 * Math.sin(2 * w))); return Math.atan2(num.im, num.re) - Math.atan2(den.im, den.re); };
      const gd = fr => { const d = fr * .002; let dp = ph(fr + d) - ph(fr - d); while (dp > Math.PI) dp -= 2 * Math.PI; while (dp < -Math.PI) dp += 2 * Math.PI; return Math.max(0, -dp / (2 * Math.PI * 2 * d) * n * 1000); }, L = memo('gd', () => { const a = []; for (let x = 0; x <= W + 1; x += 2) a.push(gd(FH(x))); return a; }), mx = Math.max(.001, ...L), top1 = L.indexOf(Math.max(...L)) * 2, y0 = top + h - (h >= 90 ? 22 : 2), Ya = v => y0 - (y0 - top - 8) * (.1 + .9 * v);
      g.beginPath(); L.forEach((d, i) => { const y = y0 - (y0 - Ya(V('Amount'))) * d / mx; i ? g.lineTo(i * 2, y) : g.moveTo(0, y); }); g.strokeStyle = K.acc; g.lineWidth = 2; g.stroke(); g.lineTo(W, top + h); g.lineTo(0, top + h); g.closePath(); g.globalAlpha = .14; g.fillStyle = K.acc; g.fill(); g.globalAlpha = 1;
      say('', `up to ${mx < 10 ? mx.toFixed(1) : Math.round(mx)} ms late`); grip({ id: 'pk', x: top1, y: Ya(V('Amount')), px: 'Frequency', xOf: v => FX(ex(v, 20, 20000)), py: 'Amount', yOf: Ya, pq: 'Pinch', pk: -.3, any: true, reset: ['Amount'] }); break; }
    case T.APAN: { const sh = opt('Shape'), dp = V('Depth'), ps = V('Phase'), X = u => 10 + (W - 32) * u, Y = q => top + 5 + (h - 10) * (q + 1) / 2, osc = t => { const k = t - Math.floor(t); return sh === 0 ? Math.sin(2 * Math.PI * k) : sh === 1 ? (k < .25 ? 4 * k : k < .75 ? 2 - 4 * k : 4 * k - 4) : k < .5 ? 1 : -1; };   // two turns; up is left, down is right
      hline(Y(0), K.line, 10, X(1)); for (const u of [.25, .5, .75]) vline(X(u)); T2('L', W - 8, Y(-1) + 4, K.mute, 'right', 10); T2('R', W - 8, Y(1) - 4, K.mute, 'right', 10); const lf = u => { const q = sh === 1 ? u * 2 + ps : u * 2 + ps; return sh === 1 ? (k => k < .5 ? 4 * k - 1 : 3 - 4 * k)(q - Math.floor(q)) : osc(q); };
      plot(u => Y(lf(u) * dp), X(0), X(1), K.acc, 2, 1, 1); if (vis) { const k = ((vis[0] - ps) % 1 + 1) % 1; g.fillStyle = K.alt; g.beginPath(); g.arc(X(k / 2), Y(vis[1]), 4, 0, 7); g.fill(); }
      const lo = sh === 1 ? 0 : .75, tr = ((lo - ps) % 1 + 1) % 1;   // the handle stands on the second leftmost turn: up and down is depth, sideways slides the wave
      grip({ id: 'lfo', x: X((tr + (tr < .5 ? 1 : 0)) / 2), y: Y(-dp), px: 'Phase', wrap: true, kx: -(W - 32) / 2, py: 'Depth', yOf: v => Y(-v), any: true, reset: ['Depth', 'Phase'] }); break; }
    case T.LFOT: { const pts = f.lfo || [], tb = tfLfoTable(pts), depth = p[3], X = u => 8 + u * (W - 16), Y = v => 10 + (1 - v) * (H - 26);   // (its drag: bindLfo, same places)
      for (let k = 1; k < 4; k++) vline(X(k / 4), K.line, 4, H - 16); for (let k = 1; k < 16; k++) if (k % 4) vline(X(k / 16), K.line, H - 20, H - 16); hline(Y(0));
      g.beginPath(); for (let i = 0; i <= 256; i++) { const yv = 1 - depth * (1 - (tb[i % 256] + 1) / 2), x = X(i / 256), y = Y(yv); i ? g.lineTo(x, y) : g.moveTo(x, y); } g.lineTo(X(1), Y(0)); g.lineTo(X(0), Y(0)); g.closePath(); g.globalAlpha = .14; g.fillStyle = K.acc; g.fill(); g.globalAlpha = 1;
      g.beginPath(); for (let i = 0; i <= 256; i++) { const x = X(i / 256), y = Y((tb[i % 256] + 1) / 2); i ? g.lineTo(x, y) : g.moveTo(x, y); } g.strokeStyle = K.acc; g.lineWidth = 2; g.stroke();
      pts.forEach((q, i) => { const mine = LFOED.src && LFOED.src.pts() === pts && i === LFOED.sel; g.fillStyle = '#000'; const r = mine ? 5 : 4, x = Math.round(X(q.x)), y = Math.round(Y(q.y)); g.fillRect(x - r - 1, y - r - 1, 2 * r + 2, 2 * r + 2); g.fillStyle = mine ? K.acc : K.ink; g.fillRect(x - r, y - r, 2 * r, 2 * r); });
      if (vis) { g.fillStyle = K.ink; g.globalAlpha = .7; g.fillRect(Math.round(X(((vis[0] - p[6]) % 1 + 1) % 1)), 4, 1.5, H - 20); g.globalAlpha = 1; }
      T2(p[0] > .5 ? ['1/32', '1/16', '1/8', '1/4', '1/2', '1 bar', '2 bars', '4 bars'][dsc(p[1], 8)] : ex(p[2], .05, 20).toFixed(2) + ' Hz', W - 8, H - 7, K.mute, 'right', 10); break; }
    case T.VINYL: { wordLine(); const v3 = vis && (vis[0] > 0 || vis[1] > 0) ? vis : [p[4] > .5 ? 0 : 1, p[4] > .5 ? 2 : 0, 0], sp = v3[0], st = Math.round(v3[1]), R0 = Math.min(h / 2 - 1, W / 3), x0 = W / 2 - R0 * .2, y0 = top + h / 2;
      f._ang = ((f._ang || 0) + sp * .55) % (Math.PI * 2);
      g.beginPath(); g.arc(x0, y0, R0, 0, 7); g.fillStyle = '#050505'; g.fill(); g.strokeStyle = K.mute; g.lineWidth = 1; g.stroke();
      for (let r = R0 * .44; r < R0 - 3; r += R0 > 60 ? 6 : 4) { g.beginPath(); g.arc(x0, y0, r, 0, 7); g.globalAlpha = .35 + .4 * p[2]; g.stroke(); } g.globalAlpha = 1;
      g.beginPath(); g.arc(x0, y0, R0 * .36, 0, 7); g.fillStyle = K.acc; g.fill(); g.beginPath(); g.arc(x0, y0, 2.5, 0, 7); g.fillStyle = '#050505'; g.fill();
      g.strokeStyle = '#050505'; g.lineWidth = 2; g.beginPath(); g.moveTo(x0 + Math.cos(f._ang) * R0 * .1, y0 + Math.sin(f._ang) * R0 * .1); g.lineTo(x0 + Math.cos(f._ang) * R0 * .34, y0 + Math.sin(f._ang) * R0 * .34); g.stroke();
      const ax = x0 + R0 * 1.4, ay = top + Math.min(10, h * .1); g.strokeStyle = K.ink; g.lineWidth = 3; g.beginPath(); g.moveTo(ax, ay); g.lineTo(ax, y0 + R0 * .2); g.lineTo(x0 + R0 * .7, y0 + R0 * .5); g.stroke(); g.fillStyle = K.ink; g.beginPath(); g.arc(ax, ay, 6, 0, 7); g.fill(); g.fillRect(x0 + R0 * .7 - 6, y0 + R0 * .5 - 3, 10, 7);
      say(['Playing', 'Stopping', 'Stopped', 'Starting'][st] || 'Playing', Math.round(sp * 100) + '%', st ? K.acc : K.mute); grips.push({ id: 'rec', x: x0, y: y0, r: R0, tap: 'Stop' }); break; }
    case T.GRIN: { wordLine();   // the face: the bigger the amount, the bigger the grin (and it gets a bit much near the top)
      const autoOn = opt('Auto') > 0, a = vis && (autoOn || vis[0] > 0) ? vis[0] : p[0], R0 = Math.min(h / 2 - 7, W / 3), x0 = W / 2, y0 = top + (h - 10) / 2, wob = a > .85 ? Math.sin(performance.now() / 70) * (a - .85) * 10 : 0;
      g.save(); g.translate(x0 + wob, y0); g.rotate(wob * .02);
      g.beginPath(); g.arc(0, 0, R0, 0, 7); g.fillStyle = K.acc; g.fill(); g.lineWidth = 2; g.strokeStyle = '#000'; g.globalAlpha = .35; g.stroke(); g.globalAlpha = 1;
      if (a > .35) { g.fillStyle = '#ff6b8b'; g.globalAlpha = Math.min(.6, (a - .35) * 1.4); for (const sx of [-1, 1]) { g.beginPath(); g.ellipse(sx * R0 * .55, R0 * .2, R0 * .17, R0 * .1, 0, 0, 7); g.fill(); } g.globalAlpha = 1; }
      g.fillStyle = g.strokeStyle = '#1a1206'; g.lineWidth = Math.max(2, R0 * .09); g.lineCap = 'round';
      for (const sx of [-1, 1]) { const ex_ = sx * R0 * .33, ey = -R0 * .25;
        if (a < .6) { g.beginPath(); g.ellipse(ex_, ey, R0 * .08, R0 * (.14 - a * .08), 0, 0, 7); g.fill(); }
        else { g.beginPath(); g.moveTo(ex_ - R0 * .13, ey + R0 * .04); g.quadraticCurveTo(ex_, ey - R0 * .16, ex_ + R0 * .13, ey + R0 * .04); g.stroke(); } }   // squinting with joy
      const mw = R0 * (.35 + .3 * a), my = R0 * .22, cv2 = R0 * (-.05 + .75 * a);
      g.beginPath(); g.moveTo(-mw, my); g.quadraticCurveTo(0, my + cv2 * 2, mw, my);
      if (a > .5) { g.quadraticCurveTo(0, my + cv2 * .55, -mw, my); g.fillStyle = '#1a1206'; g.fill(); g.save(); g.clip(); g.fillStyle = '#ff6b6b'; g.beginPath(); g.ellipse(0, my + cv2 * 1.05, mw * .45, cv2 * .35, 0, 0, 7); g.fill(); g.restore(); } else g.stroke();
      if (a > .85) { g.fillStyle = '#9fd8ff'; for (const [sx, sy] of [[.82, -.55], [-.9, -.2]]) { g.beginPath(); g.moveTo(sx * R0, sy * R0 - R0 * .12); g.quadraticCurveTo(sx * R0 + R0 * .09, sy * R0, sx * R0, sy * R0 + R0 * .05); g.quadraticCurveTo(sx * R0 - R0 * .09, sy * R0, sx * R0, sy * R0 - R0 * .12); g.fill(); } }   // working up a sweat
      g.restore(); g.lineCap = 'butt'; g.fillStyle = K.line; g.fillRect(10, top + h - 3, W - 20, 3); g.fillStyle = K.acc; g.fillRect(10, top + h - 3, (W - 20) * a, 3);
      if (autoOn) say(Math.round(a * 100) + '%', 'Auto · ' + optT('Auto')); grip({ id: 'amt', x: x0, y: y0, py: 'Amount', yOf: v => -v * h * .9, any: true, draw: false, reset: ['Amount'] }); break; }
    case T.STEP: { const steps = f.steps || [], cw = (W - 4) / 8, ch = (H - 22) / 2, cur = vis ? Math.round(vis[0]) : -1;   // (its drag: bindSteps, same places)
      for (let k = 0; k < 16; k++) { const a = steps[k] | 0, x = 2 + (k % 8) * cw, y = 18 + Math.floor(k / 8) * ch;
        if (a > 1) { g.fillStyle = K.acc; g.globalAlpha = k === cur ? 1 : .78; g.fillRect(x + 2, y + 2, cw - 4, ch - 4); g.globalAlpha = 1; }   // a step that does something is lit; an empty one is an outline; a muted one is an outline with its word
        else { if (k === cur) { g.fillStyle = K.line; g.fillRect(x + 2, y + 2, cw - 4, ch - 4); } g.strokeStyle = a ? K.mute : K.line; g.lineWidth = 1; g.strokeRect(x + 2.5, y + 2.5, cw - 5, ch - 5); }
        if (k % 4 === 0) { g.fillStyle = a > 1 ? '#111' : K.mute; g.fillRect(x + 5, y + ch - 8, 6, 2); }
        if (a) T2(['', 'Mute', 'Rep', 'Rev', 'Half', 'Filt', 'Stop'][a], x + cw / 2, y + ch / 2, a === 1 ? K.mute : '#111', 'center', 9.5, 700);
        if (k === cur) { g.strokeStyle = K.ink; g.lineWidth = 2; g.strokeRect(x + 2, y + 2, cw - 4, ch - 4); }
        if (k === STEPED.cur && NAV.el && NAV.el === cv) { g.strokeStyle = K.acc; g.lineWidth = 2; g.setLineDash([3, 2]); g.strokeRect(x + 1, y + 1, cw - 2, ch - 2); g.setLineDash([]); } }
      T2(['1/16 steps · 1 bar', '1/8 steps · 2 bars', '1/32 steps · ½ bar'][dsc(p[0], 3)], 6, 9, K.mute, 'left', 10); T2('repeat ' + ['1/16', '1/32', '1/64', '1/8'][dsc(p[1], 4)], W - 6, 9, K.mute, 'right', 10); break; }
    case T.DIST: { const dg = Math.pow(10, lin(V('Drive'), 0, 42) / 20), ch = m === 5 ? 0 : p[2]; let mx = 1e-6; for (let k = 0; k <= 60; k++) mx = Math.max(mx, Math.abs(distCurveJ(m, (k / 30 - 1) * dg, ch)));   // the shape, filling the screen (the level is matched separately)
      if (m === 5) { wordLine(); say('', 'Clean below ' + fHz(ex(p[2], 60, 400))); } const fn = x => distCurveJ(m, x * dg, ch) / mx, S = shape(fn, -1.1, 1.1), side = { 0: 'Asymmetry', 1: 'Hardness', 3: 'Symmetry', 4: 'Half–full' }[m]; const at = v => .12 + .76 * v;   // sideways the handle runs along the curve
      if (m === 3) { const PX = u => S.X(0) + (S.X(1) - S.X(0)) * u, PY = v => S.Y(-1) + (S.Y(1) - S.Y(-1)) * v; grip({ id: 'amt', x: PX(V(side)), y: PY(V('Drive')), px: side, xOf: PX, py: 'Drive', yOf: PY, any: true, reset: ['Drive'], cross: 2, box: [S.X(-1.1), S.Y(1.1), S.X(1.1), S.Y(-1.1)] }); }   // a folding curve has no one height to hold on to
      else tug('Drive', S, fn, side ? at(V(side)) : .16, side ? { px: side, xOf: v => S.X(at(v)) } : {}); break; }
    case T.INFL: { wordLine(); const ig = Math.pow(10, lin(V('Input'), -6, 12) / 20), e = V('Effect'), cp = lin(V('Curve'), -.5, .5), clip = V('Clip 0 dB') > .5, fn = x => { const v = x * ig, w = inflCurveJ(v, cp, clip); let y = v + (w - v) * e; if (clip) y = fit(y, -1, 1); return y; };
      const S = shape(fn, -1.3, 1.3); say('', live ? dbT(gr) + ' at peaks' : '', K.mute, lit(gr)); tug('Effect', S, fn, .12 + .76 * V('Curve'), { px: 'Curve', xOf: v => S.X(.12 + .76 * v), reset: ['Effect', 'Curve'] }); break; }
    case T.RESO: { const ns = resoNotes(p), act = vis ? Math.round(vis[0]) : -1, lv = vis ? Math.min(1, vis[1] * 3) : 0, n = ns.length, sp = h / Math.max(1, n), t0 = performance.now() / 1000, dec = ex(V('Decay'), .1, 10), br = V('Bright'), x0 = 46, x1 = W - 8, reach = v => x0 + 24 + (x1 - x0 - 30) * v, xe = reach(V('Decay'));
      // one line per string: rung at the left, its wave dying away as Decay says and as full of overtones as Bright says
      ns.forEach((mi, k) => { const y = top + sp * (n - 1 - k) + sp / 2, on = lv > .02 && (act < 0 || act === k), A = Math.min(sp * .44, 15), am = .7 + (on ? lv * .3 : 0); hline(y, K.line, x0, x1); plot((u, x) => { const q = (x - x0) / Math.max(20, xe - x0), e = Math.exp(-2.6 * q) * fit(6 - 5 * q, 0, 1), w = (x - x0) * (.17 + k * .03) + Math.PI / 2 - (on ? t0 * (9 + k * 2) : 0); return y - A * am * e * (Math.sin(w) + br * .5 * Math.sin(3 * w) + br * br * .35 * Math.sin(5 * w)) / (1 + br * .4); }, x0, x1, on ? K.acc : K.mute, 1.5, 1, 1); T2(midiName(mi), 8, y, on ? K.ink : K.mute, 'left', 10.5, 600); });
      const PY = v => top + h - 6 - (h - 12) * v; grip({ id: 'str', x: xe, y: PY(br), px: 'Decay', xOf: reach, py: 'Bright', yOf: PY, any: true, reset: ['Decay', 'Bright'], cross: 1 }); break; }
    case T.PITCH: { wordLine(); const det = vis && vis[0] > 0 ? 69 + 12 * Math.log2(vis[0] / 440) : null, heard = det != null ? 'Hearing ' + midiName(Math.round(det)) : '';
      if (m === 2) { const bw = (W - 24) / 3, y0 = top + h - 14, H2 = h - 18; [['Down', 'Octave down'], ['Dry', 'As it is'], ['Up', 'Octave up']].forEach(([n, t], k) => { const x = 12 + k * bw + bw * .16, w = bw * .68, v = V(n), y = y0 - H2 * v; g.fillStyle = K.line; g.fillRect(x, y0 - H2, w, H2); g.fillStyle = K.acc; g.globalAlpha = .75; g.fillRect(x, y, w, y0 - y); g.globalAlpha = 1; T2(t, x + w / 2, top + h - 4, K.mute, 'center', 10); grip({ id: 'b' + k, x: x + w / 2, y, py: n, yOf: q => y0 - H2 * q, reset: [n], zone: [12 + k * bw, 12 + (k + 1) * bw] }); }); say('', heard, K.ink, K.ink); break; }
      if (m === 1) { // a keyboard: every note is sung on the lit key
        const nt = opt('Note'), wk = [0, 2, 4, 5, 7, 9, 11], bk = [1, 3, 6, 8, 10], bx = { 1: 1, 3: 2, 6: 4, 8: 5, 10: 6 }, kw = (W - 12) / 7, bw = kw * .62, bh = h * .6, cxOf = q => wk.includes(q) ? 6 + (wk.indexOf(q) + .5) * kw : 6 + bx[q] * kw;
        wk.forEach((q, k) => { g.fillStyle = q === nt ? K.acc : '#7c7c7c'; g.fillRect(6 + k * kw + 1, top, kw - 2, h); if (q === nt) T2(NOTE12[q] + (2 + opt('Octave')), 6 + (k + .5) * kw, top + h - 12, '#000', 'center', 13, 600); }); bk.forEach(q => { const x = cxOf(q) - bw / 2; g.fillStyle = K.bg; g.fillRect(x - 2, top, bw + 4, bh + 2); g.fillStyle = q === nt ? K.acc : K.line; g.fillRect(x, top, bw, bh); if (q === nt) T2(NOTE12[q] + (2 + opt('Octave')), cxOf(q), top + bh - 10, '#000', 'center', 10.5, 600); });
        say('', heard, K.ink, K.ink); grips.push({ id: 'key', x: cxOf(nt), y: top + h / 2, any: true, px: 'Note', pick: (x, y) => { const q = y < top + bh ? bk.find(b => Math.abs(cxOf(b) - x) <= bw / 2 + 2) : null; return (q ?? wk[fit(Math.floor((x - 6) / kw), 0, 6)]) / 11; } }); break; }
      const st = lin(V('Pitch'), -12, 12), fm = lin(V('Formant'), -12, 12), x0 = W * .06, x1 = W * .46, Y = q => top + h / 2 - q / 12 * (h / 2 - 5), step = h >= 150 ? 1 : 2;   // a ladder of semitones, an octave each way
      for (let q = -12; q <= 12; q += step) { const big = q % 12 === 0; g.fillStyle = big ? K.mute : K.line; g.fillRect(x0 + (big ? 0 : q % 6 === 0 ? 8 : 16), Math.round(Y(q)), x1 - x0 - (big ? 0 : q % 6 === 0 ? 16 : 32), 1); } g.fillStyle = K.acc; g.globalAlpha = .3; g.fillRect(x0 + 16, Math.min(Y(0), Y(st)), x1 - x0 - 32, Math.abs(Y(st) - Y(0))); g.globalAlpha = 1; g.fillRect(x0, Math.round(Y(st)) - 1, x1 - x0, 3);
      const sgn = q => (q > .05 ? '+' : q < -.05 ? '−' : '') + Math.abs(q).toFixed(1), bx = W * .74; g.save(); g.translate(bx, top + h / 2 - 9); g.scale(2, 2); T2(sgn(st), 0, 0, K.acc, 'center', 14, 600); g.restore(); T2('semitones', bx, top + h / 2 + 16, K.mute, 'center', 10); say(Math.abs(fm) > .05 ? 'Formant ' + sgn(fm) : '', heard, K.mute, K.ink);
      grip({ id: 'pit', x: (x0 + x1) / 2, y: Y(st), py: 'Pitch', yOf: v => Y(lin(v, -12, 12)), px: 'Formant', xOf: v => v * W * .8, any: true, reset: ['Pitch', 'Formant'] }); break; }
    case T.FSHIFT: { fgrid(); const sOf = v => { const x = lin(v, -1, 1); return Math.sign(x) * x * x * 2000; }, sh = sOf(V('Shift')), base = [110, 220, 330, 440, 660, 880, 1320, 1760, 2640, 3520, 5280];   // a sound's overtones (dim) and where they land (bright): the same number of Hz up or down for each
      base.forEach((fq, k) => { const hh = (h - 10) * (1 - k * .075); g.fillStyle = K.mute; g.globalAlpha = .55; g.fillRect(Math.round(FX(fq)), top + h - hh, 1, hh); g.globalAlpha = 1; const to = Math.abs(fq + sh); if (to > 25) { g.fillStyle = K.acc; g.fillRect(Math.round(FX(to)) - 1, top + h - hh, 2, hh); } });
      const k = 3, to = Math.max(26, Math.abs(base[k] + sh)); grip({ id: 'sh', x: FX(to), y: top + h - (h - 10) * (1 - k * .075), px: 'Shift', xOf: v => v * W * 1.1, any: true, reset: ['Shift'] }); break; }
    case T.RING: { const sh = opt('Shape'), amt = V('Amount'), PX = u => 10 + (W - 20) * u, x = PX(V('Frequency')), cyc = 1 + 13 * V('Frequency'), y0 = top + h / 2, A = h / 2 - 6, Y = q => y0 - A * q;   // the tone it multiplies by: a dip that only reaches the middle line is a tremolo, one that reaches the bottom a ring
      hline(y0); plot((u, q) => { const t = (q - x) / (W - 20) * cyc, k = t - Math.floor(t), car = sh === 0 ? -Math.cos(2 * Math.PI * k) : sh === 1 ? 4 * Math.min(k, 1 - k) - 1 : fit(-Math.cos(2 * Math.PI * k) * 6, -1, 1); return Y((1 - amt) * (.5 + .5 * car) + amt * car); }, 10, W - 10, K.acc, 2, 1, 1);
      grip({ id: 'ring', x, y: Y(-amt), px: 'Frequency', xOf: PX, py: 'Amount', yOf: v => Y(-v), any: true, reset: ['Amount'] }); break; }
    case T.IMAGER: { const RG = [['Low split', 60, 600], ['Mid split', 400, 4000], ['High split', 2000, 16000]], xs = RG.map(([n, a, b]) => FX(ex(V(n), a, b))), ed = [0, ...xs, W], cor = vis ? vis[0] : null, hb = h - 20, mid = top + hb / 2, WN = ['Low width', 'Low-mid width', 'High-mid width', 'High width'];   // each band as wide as it sounds; the line below reads the mix: +1 the same on both sides, under 0 it cancels in mono
      fgrid(false); WN.forEach((n, b) => { const v = V(n), x0 = ed[b] + 2, x1 = ed[b + 1] - 1, hh = Math.max(1, v * hb / 2); g.fillStyle = v > .501 ? K.alt : K.acc; g.globalAlpha = .4; g.fillRect(x0, mid - hh, x1 - x0, hh * 2); g.globalAlpha = 1; g.fillRect(x0, Math.round(mid - hh), x1 - x0, 1); g.fillRect(x0, Math.round(mid + hh), x1 - x0, 1); }); hline(mid);
      const cy = top + h - 4; hline(cy, K.mute, 30, W - 30); vline(W / 2, K.mute, cy - 3, cy + 4); T2('−1', 8, cy, K.mute, 'left', 9.5); T2('+1', W - 8, cy, K.mute, 'right', 9.5); if (cor != null) { const x = 30 + (W - 60) * (cor + 1) / 2; g.fillStyle = cor < 0 ? COL.rec : K.acc; g.fillRect(Math.round(x) - 2, cy - 5, 4, 10); }
      RG.forEach(([n, a, b], k) => { vline(xs[k], K.mute, top, top + hb); cutGrip(xs[k], mid + hb * .3, { id: 's' + k, px: n, xOf: v => FX(ex(v, a, b)), reset: [n] }); }); WN.forEach((n, b) => grip({ id: 'w' + b, x: (ed[b] + ed[b + 1]) / 2, y: mid - V(n) * hb / 2, py: n, yOf: v => mid - v * hb / 2, reset: [n] })); break; }
    case T.AIR: { wordLine(); const lo = -2, hi = 17, Y = d => dB2y(d, top, h, lo, hi), lm = vis ? vis[0] || 0 : 0, lh = vis ? vis[1] || 0 : 0, hp1 = fr => Math.pow(10, bqDb('hp', 3000, .6, 0, fr) / 20), hp2 = fr => Math.pow(10, bqDb('hp', 9000, .6, 0, fr) / 20), up = (fr, a, b) => 20 * Math.log10(1 + hp1(fr) * (Math.pow(10, a * .5) - 1) + hp2(fr) * (Math.pow(10, b * .6) - 1)), a = V('Mid air'), b = V('High air');
      fgrid(); hgrid(lo, hi, 5); spec(); const M = memo('air', () => { const q = []; for (let x = 0; x <= W + 1; x += 2) q.push(up(FH(x), a, b)); return q; }); g.strokeStyle = K.ink; g.lineWidth = 1; g.globalAlpha = .75; g.setLineDash([3, 3]); g.beginPath(); M.forEach((d, i) => i ? g.lineTo(i * 2, Y(d)) : g.moveTo(0, Y(d))); g.stroke(); g.setLineDash([]); g.globalAlpha = 1;   // dashed: the most it can lift, on a quiet sound
      const ga = Math.pow(10, lm / 20) - 1, gb = Math.pow(10, lh / 20) - 1; curve(fr => 20 * Math.log10(1 + hp1(fr) * ga + hp2(fr) * gb), lo, hi, 0, null);   // what it is lifting now
      say(`Mid ${dbT(lm)}`, `High ${dbT(lh)}`, lit(lm), lit(lh)); grip({ id: 'mid', x: FX(4200), y: Y(up(4200, a, b)), py: 'Mid air', yOf: v => Y(up(4200, v, 0)), reset: ['Mid air'] }); grip({ id: 'high', x: FX(13500), y: Y(up(13500, a, b)), py: 'High air', yOf: v => Y(up(13500, 0, v)), reset: ['High air'] }); break; }
    case T.TAME: { wordLine(); const lo = -21, hi = 3, Y = d => dB2y(d, top, h, lo, hi), f1 = ex(V('Focus low'), 100, 8000), f2 = ex(V('Focus high'), 1000, 20000), x1 = FX(f1), x2 = FX(f2), Q = lin(V('Sharpness'), 2.5, 12), dOf = v => -18 * v, dm = dOf(V('Depth'));
      fgrid(); hgrid(-18, 0, 6); spec(); g.fillStyle = K.acc; g.globalAlpha = .08; g.fillRect(x1, top, Math.max(0, x2 - x1), h); g.globalAlpha = 1; dash(x1, Y(dm), Math.max(x1, x2), Y(dm), K.ink, .6);   // where it listens, and how deep it may cut
      const cuts = (vis || []).map(x => [Math.floor(x || 0), -((x || 0) % 1) * 20]).filter(([fq, d]) => fq > 20 && d < -.1); let most = 0; cuts.forEach(([, d]) => { most = Math.min(most, d); }); curve(fr => cuts.reduce((a, [fq, d]) => a + bqDb('peak', fq, Q, d, fr), 0), lo, hi, 0, null);
      say(opt('Listen') ? 'Listening' : '', cuts.length ? dbT(most) : '', K.acc, K.acc); cutGrip(x1, top + h * .72, { id: 'f1', px: 'Focus low', xOf: v => FX(ex(v, 100, 8000)), reset: ['Focus low'] }); cutGrip(x2, top + h * .72, { id: 'f2', px: 'Focus high', xOf: v => FX(ex(v, 1000, 20000)), reset: ['Focus high'] }); grip({ id: 'dep', x: (x1 + Math.max(x1, x2)) / 2, y: Y(dm), py: 'Depth', yOf: v => Y(dOf(v)), any: true, reset: ['Depth'] }); break; }
    case T.DEESS: { wordLine(); const lo = -26, hi = 4, Y = d => dB2y(d, top, h, lo, hi), fq = ex(V('Frequency'), 3000, 12000), rg = -lin(V('Range'), 0, 24), wide = opt('Mode') === 1, x = FX(fq), x1 = W - BAR, dip = d => fr => wide ? d : d * (1 / (1 + Math.pow(fq / fr, 6)));   // from this frequency up (or everything, in Wide): never further down than the dashed line
      fgrid(true, x1); hgrid(-24, 0, 6); spec(); g.fillStyle = K.acc; g.globalAlpha = .08; g.fillRect(x, top, W - x, h); g.globalAlpha = 1; g.strokeStyle = K.ink; g.lineWidth = 1; g.globalAlpha = .7; g.setLineDash([3, 3]); g.beginPath(); const far = dip(rg); for (let q = 0; q <= W; q += 3) { const y = Y(far(FH(q))); q ? g.lineTo(q, y) : g.moveTo(q, y); } g.stroke(); g.setLineDash([]); g.globalAlpha = 1; curve(dip(gr), lo, hi, 0, null); gainBar(gr, 24);
      say(opt('Listen') ? 'Listening' : '', dbT(gr), K.acc, lit(gr)); grip({ id: 'ess', x, y: Y(far(fq)), px: 'Frequency', xOf: v => FX(ex(v, 3000, 12000)), py: 'Range', yOf: v => Y(-lin(v, 0, 24) * (wide ? 1 : .5)), any: true, reset: ['Range'] }); break; }
  }
  if (!f.on) { g.globalAlpha = .55; g.fillStyle = K.bg; g.fillRect(0, 0, W, H); g.globalAlpha = 1; T2('Bypassed', 8, H - 10, K.ink, 'left', 10.5, 600); }
  // while a handle is held, the words are the settings it moves
  if (D && D.show && D.show.length) { const t = D.show.map(i => { const q = prm[i]; return q ? q.n + ' ' + (q.opts ? q.opts[dsc(p[i], q.opts.length)] : q.f(p[i])) : ''; }); words = [t[0], t[1] || '', K.acc, K.acc]; }
  if (words) { const [l, r, lc, rc] = words, a = l ? tw(l) : 0, b = r ? tw(r) : 0, y = 13, both = a + b + 24 <= W, put = (t, x, w, col, al) => { if (!t) return; if (!wordsUp || D) { g.globalAlpha = .82; g.fillStyle = K.bg; g.fillRect(al === 'left' ? x - 3 : x - w - 3, y - 7, w + 6, 14); g.globalAlpha = 1; } T2(t, x, y, col, al); }; put(l, 8, a, lc, 'left'); if (both) put(r, W - 8, b, rc, 'right'); }
  cv._grips = grips; cv._geo = { W, H };
}
