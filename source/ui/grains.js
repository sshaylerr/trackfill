/* ---------- Granular's screen: the grains themselves ----------
   On top, the whole sound and where it is being read; the band is as wide as Spray reaches. Under it time runs from right to left, and every grain is the slice
   of sound it plays: as long as the grain, shaped by its window, near the top for the left side and near the bottom for the right, its colour how far it is off
   the note. While the pad sounds they are the engine's own grains (dsp/synth.inc says when each one starts); at rest, what the settings would play.
   Drag on the sound: Position, and up for Spray. Drag on the grains: Size, and up for Density. */
const GRS = { pi: -1, node: null, E: [], cv: null, ring: null, still: null, sKey: '', key: '', clr: 0, n: 0, raf: 0, say: '', drag: null, col: new Map(), pks: new Map() };
const GR_SPAN = 1.2, GR_AHEAD = 1.5, GR_TRAV = { Off: 0, '1 beat': 1, '2 beats': 2, '1 bar': 4, '2 bars': 8, '4 bars': 16, '8 bars': 32 };
const GR_INK = { main: [143, 243, 230], low: [92, 122, 255], high: [255, 150, 92] };
const grOnPage = () => UI.view === 'sound' && isGrPad(UI.pad) && /^g[cm]$/.test(synTab());
function grWatch(pi) { if (!ENG.node || (GRS.pi === pi && GRS.node === ENG.node)) return; GRS.pi = pi; GRS.node = ENG.node; GRS.E = []; GRS.key = ''; send({ t: 'grains', pad: pi }); }
// a report from the engine: eight numbers a grain, the first how long ago it started
function grTake(m) { if (!grOnPage() || GRS.pi !== UI.pad) { GRS.pi = -1; GRS.E = []; send({ t: 'grains', pad: -1 }); return; }
  const a = m.gv; for (let i = 0; i < a.length; i += 8) GRS.E.push({ t: m.time - a[i], p: a[i + 1], st: a[i + 2], r: a[i + 3], len: a[i + 4], pan: a[i + 5], a: a[i + 6], h: a[i + 7] });
  if (GRS.E.length > 2400) { GRS.E.splice(0, GRS.E.length - 2400); GRS.key = ''; } if (!GRS.raf) GRS.raf = requestAnimationFrame(grFrame); }
function grFrame() { GRS.raf = 0; const cv = GRS.cv; if (!cv || !cv.isConnected || !grOnPage()) { GRS.E = []; return; } if (document.hidden) return;
  const g = cv.getContext('2d'); drawGrainCloud(g, GRS.W, GRS.H, null, UI.pad, cv); if (GRS.E.length) GRS.raf = requestAnimationFrame(grFrame); }
// how loud the sound is along its length, in fine steps (kept for the last few sounds)
function grLevels(k) { const s = SAMPLES.get(k); if (!s || !s.data) return null; let q = GRS.pks.get(k); if (q && q.d === s.data) return q; const n = Math.max(64, Math.min(4096, s.frames >> 3)), v = new Float32Array(n); let top = 1e-4;
  for (let i = 0; i < n; i++) { const a = Math.floor(i * s.frames / n), b = Math.max(a + 1, Math.floor((i + 1) * s.frames / n)), st = Math.max(1, (b - a) >> 5); let m = 0; for (let j = a; j < b; j += st) { const x = Math.abs(s.data[j * s.ch]); if (x > m) m = x; } v[i] = m; top = Math.max(top, m); }
  for (let i = 0; i < n; i++) v[i] = Math.pow(v[i] / top, .7); q = { d: s.data, v, n, dur: s.frames / s.sr }; if (GRS.pks.size > 5) GRS.pks.delete(GRS.pks.keys().next().value); GRS.pks.set(k, q); return q; }
const grInk = st => { const t = clamp(Math.round(st * 4) / 48, -1, 1), id = t; let c = GRS.col.get(id); if (!c) { const A = GR_INK.main, B = t < 0 ? GR_INK.low : GR_INK.high, k = Math.pow(Math.abs(t), .7); c = `rgb(${A.map((a, i) => Math.round(a + (B[i] - a) * k)).join(',')})`; GRS.col.set(id, c); } return c; };
// one grain: columns two pixels apart, as tall as its window lets the sound through there
function grPacket(g, e, x, pps, H, q, sh, wrap) { const w = Math.max(3, e.len * pps), n = Math.max(2, Math.round(w / 2)), am = Math.min(20, H * .26), y = H / 2 + e.pan * (H / 2 - am - 1), lv = .45 + .55 * Math.min(1, e.a * 1.4); g.fillStyle = grInk(e.st); g.beginPath();
  for (let i = 0; i < n; i++) { const u = (i + .5) / n, d = Math.min(u, 1 - u), en = d < sh ? .5 - .5 * Math.cos(Math.PI * d / sh) : 1; let f = e.p + u * e.len * e.r / q.dur; f -= Math.floor(f); const a = Math.max(.5, en * (.22 + .78 * q.v[Math.min(q.n - 1, Math.floor(f * q.n))]) * am * lv); let X = x + i * 2; if (wrap && X >= wrap) X -= wrap; g.rect(X, y - a, 1.25, a * 2); }
  g.fill(); }
// at rest: the grains these settings would start, the same every time
function grStill(pi, dur, span) { const v = id => synV(pi, id), out = []; let sd = 77; const R = () => { sd = (sd * 16807) % 2147483647; return sd / 1073741823.5 - 1; };
  const str = v('gmo') === 'Stretch', lock = v('gtl'), size = v('gsz'), iv = str ? size * .25 : lock !== 'Off' ? ({ '1/8': .5, '1/16': .25 }[lock] || .125) * 60 / P.bpm : 1 / v('gde'), tv = GR_TRAV[v('gtv')], sc = v('gsc'), rate = tv ? (sc < 0 ? -1 : 1) * P.bpm / 60 / tv : sc / dur, sn = v('gpn'), key = scaleOf(P.key.scale)[1].map(x => (x + P.key.root) % 12);
  for (let t = 0, n = 0; t < span && n < 400; n++) { const rp = R(), rs = R(), rr = R() * .5 + .5, pan = R() * v('gst'); let st = str ? 0 : rs * v('gps'), len = str ? size : size * Math.exp(R() * v('gzr') * 1.0986);
    if (sn === 'Octaves') st = 12 * Math.round(st / 12); else if (sn === 'Fifths') st = [-12, -5, 0, 7, 12].reduce((a, b) => Math.abs(b - st) < Math.abs(a - st) ? b : a); else if (sn === 'Key') st = Math.abs(st) < .5 ? 0 : [0, -1, 1, -2, 2, -3, 3].map(k => Math.round(st) + k).find(k => key.includes(((k % 12) + 12) % 12)) ?? 0;
    let r = Math.pow(2, st / 12); if (rr < v('grv')) r = -r; const h = v('gpo') + t * rate; out.push({ t, p: h + (str ? 0 : rp * v('gsp') * .5 / dur) + (r < 0 ? len * -r / dur : 0), st, r, len, pan, a: .72, h: h - Math.floor(h) }); t += iv * (str || lock !== 'Off' ? 1 : .8 + .4 * (R() * .5 + .5)); }
  return out; }
function drawGrainCloud(g, W, H, col, pi, cv) { g.clearRect(0, 0, W, H); const S = synOf(pi), k = S.gr && S.gr.src; if (!k) return; if (!SAMPLES.get(k) && k.startsWith('b:')) buildBuiltin(k.slice(2)); const q = grLevels(k); if (!q) return;
  const own = cv && grOnPage(); if (own) { cv._own = true; GRS.cv = cv; GRS.W = W; GRS.H = H; grWatch(pi); }
  const v = id => synV(pi, id), dpr = Math.min(3, window.devicePixelRatio || 1), h1 = Math.round(Math.max(16, H * .3)), y0 = h1 + 4, F = H - y0, pps = W / GR_SPAN, sh = .5 * (1 - v('gsh')) + .01, dim = 'rgba(143,243,230,', now = heardTime() + DISP_LEAD, dur = q.dur, thick = v('gmo') === 'Stretch' ? 4 : v('gde') * v('gsz'), see = clamp(1.05 / Math.sqrt(Math.max(1, thick)), .3, .85);   // the more they overlap, the fainter each one
  const E = own ? GRS.E : []; while (E.length && E[0].t + E[0].len < now - GR_SPAN) { E.shift(); if (GRS.n) GRS.n--; } const live = E.length > 0;
  // the sound, brighter where grains are being read, and the band Spray reaches over
  let head = v('gpo'); if (live) { let e = E[0]; for (const x of E) if (x.t <= now) e = x; head = e.h; } const sp = v('gmo') === 'Stretch' ? 0 : v('gsp') * .5 / dur, a = head - sp, b = head + sp + v('gsz') / dur, cols = Math.floor(W / 2), mid = h1 / 2;
  for (const pass of [0, 1]) { g.fillStyle = dim + (pass ? '.95)' : '.34)'); g.beginPath(); for (let i = 0; i < cols; i++) { const f = i / cols, inb = (f >= a && f <= b) || f + 1 <= b || f - 1 >= a; if (+inb !== pass) continue; const i0 = Math.floor(f * q.n), i1 = Math.max(i0 + 1, Math.floor((i + 1) / cols * q.n)); let m = 0; for (let j = i0; j < i1; j++) if (q.v[j] > m) m = q.v[j]; const h = Math.max(.5, m * (mid - 1)); g.rect(i * 2, mid - h, 1.25, h * 2); } g.fill(); }
  g.fillStyle = dim + '.1)'; const x0 = Math.max(0, a * W), x1 = Math.min(W, b * W); g.fillRect(x0, 0, Math.max(1, x1 - x0), h1); if (a < 0) g.fillRect((a + 1) * W, 0, -a * W, h1); if (b > 1) g.fillRect(0, 0, (b - 1) * W, h1);
  g.fillStyle = dim + '1)'; g.fillRect(Math.round(head * W * dpr) / dpr - .5, 0, 1.5, h1); { const x = Math.round(v('gpo') * W); g.beginPath(); g.moveTo(x - 4, h1 + 3.5); g.lineTo(x + 4, h1 + 3.5); g.lineTo(x, h1 - 1); g.fill(); }
  if (live) for (const e of E) { const t = now - e.t; if (t < 0 || t > e.len) continue; let f = e.p + t * e.r / dur; f -= Math.floor(f); g.fillStyle = grInk(e.st); g.fillRect(f * W - 1, mid + e.pan * (mid - 3) - 1.5, 3, 3); }
  // the grains
  g.save(); g.beginPath(); g.rect(0, y0, W, F); g.clip(); g.fillStyle = dim + '.16)'; g.fillRect(0, Math.round(y0 + F / 2), W, 1);
  if (!live) { const id = [k, W, H, dpr, P.bpm, P.key.root, P.key.scale, ...['gpo', 'gsc', 'gsz', 'gde', 'gsp', 'gps', 'gst', 'gsh', 'gmo', 'grv', 'gtl', 'gtv', 'gpn', 'gzr'].map(v)].join(); GRS.key = '';
    if (GRS.sKey !== id) { GRS.sKey = id; const c = GRS.still || (GRS.still = document.createElement('canvas')); c.width = Math.round(W * dpr); c.height = Math.round(F * dpr); const z = c.getContext('2d'); z.setTransform(dpr, 0, 0, dpr, 0, 0); z.globalCompositeOperation = 'lighter'; z.globalAlpha = see * .8; for (const e of grStill(pi, dur, GR_SPAN)) grPacket(z, e, e.t * pps, pps, F, q, sh); }
    g.drawImage(GRS.still, 0, y0, W, F); }
  else { const RW = Math.ceil(W + GR_AHEAD * pps), A = now * pps, id = [k, W, H, dpr].join(); let z;   // a strip that runs round: each grain is drawn on it once, and a frame only copies it
    if (GRS.key !== id) { GRS.key = id; const c = GRS.ring || (GRS.ring = document.createElement('canvas')); c.width = Math.round(RW * dpr); c.height = Math.round(F * dpr); GRS.n = 0; GRS.clr = A + RW - W; z = c.getContext('2d'); z.setTransform(dpr, 0, 0, dpr, 0, 0); z.globalCompositeOperation = 'lighter'; }
    z = z || GRS.ring.getContext('2d'); const to = A + RW - W; if (to > GRS.clr) { const n = Math.min(RW, to - GRS.clr), x = GRS.clr % RW; z.clearRect(x, 0, Math.min(n, RW - x), F); if (n > RW - x) z.clearRect(0, 0, n - (RW - x), F); GRS.clr = to; }
    z.globalAlpha = see; for (; GRS.n < E.length; GRS.n++) { const e = E[GRS.n]; if (e.t * pps < A - W - 8) continue; grPacket(z, e, (e.t * pps) % RW, pps, F, q, sh, RW); }
    const x = ((A - W) % RW + RW) % RW, n = Math.min(W, RW - x), px = Math.round(x * dpr); g.drawImage(GRS.ring, px, 0, Math.round(n * dpr), Math.round(F * dpr), 0, y0, n, F); if (n < W) g.drawImage(GRS.ring, 0, 0, Math.round((W - n) * dpr), Math.round(F * dpr), n, y0, W - n, F); }
  g.fillStyle = dim + '.55)'; g.font = `400 9px ${FONT_LCD}`; g.textBaseline = 'middle'; g.textAlign = 'left'; g.fillText('L', 1, y0 + 5); g.fillText('R', 1, H - 5);
  g.restore(); }
// what a drag sets, said on the screen's title line while it lasts
const grSays = (pi, zone) => zone === 'src' ? `${pctStr(synV(pi, 'gpo'))} · ${pctStr(synV(pi, 'gsp'))} spray` : `${secStr(synV(pi, 'gsz'))} · ${synV(pi, 'gmo') === 'Stretch' ? 'stretch' : synV(pi, 'gtl') !== 'Off' ? synV(pi, 'gtl') : (synV(pi, 'gde') < 10 ? synV(pi, 'gde').toFixed(1) : Math.round(synV(pi, 'gde'))) + ' a second'}`;
function grSetN(pi, id, n) { const p = TFSYN_ID[id], S = synOf(pi); touchPad(pi); S.p[id] = tfSynPhys(p, clamp(n, 0, 1)); send({ t: 'synp', pad: pi, id, v: S.p[id] }); markDirty(); const k = document.querySelector(`#view [data-syn="${id}"]`); if (k && k._reg && k._reg.upd) k._reg.upd(); }
const grN = (pi, id) => tfSynNorm(TFSYN_ID[id], synV(pi, id));
function bindGrain(cv, pi) { let d = null;
  const go = e => { const r = cv.getBoundingClientRect(), dx = e.clientX - d.x, dy = d.y - e.clientY; if (Math.abs(dx) > 5) d.mx = 1; if (Math.abs(dy) > 9) d.my = 1;
    if (d.zone === 'src') { grSetN(pi, 'gpo', (e.clientX - r.left) / r.width); if (d.my) grSetN(pi, 'gsp', d.b + dy / 110); }
    else { if (d.mx) grSetN(pi, 'gsz', d.a + dx / r.width); if (d.my) grSetN(pi, 'gde', d.b + dy / 110); }
    GRS.say = grSays(pi, d.zone); drawSynDispSoon(); };
  cv.addEventListener('pointerdown', e => { e.preventDefault(); try { cv.setPointerCapture(e.pointerId); } catch (_) {} pushUndo('pad:' + pi); const r = cv.getBoundingClientRect(), src = e.clientY - r.top < r.height * .34; d = { zone: src ? 'src' : 'grains', x: e.clientX, y: e.clientY, a: grN(pi, 'gsz'), b: grN(pi, src ? 'gsp' : 'gde'), mx: 0, my: 0 }; go(e); });
  cv.addEventListener('pointermove', e => { if (d) go(e); });
  const up = () => { if (!d) return; d = null; GRS.say = ''; drawSynDispSoon(); }; cv.addEventListener('pointerup', up); cv.addEventListener('pointercancel', up); }
// with the d-pad: the arrows are Position and Spray, and with OK held, Size and Density
const grCtl = { hasSel() { return true; }, info() { return 'Grains\n←→ position · ↑↓ spray · hold OK: size, density'; }, heldInfo() { return 'Grains\n←→ size · ↑↓ density'; },
  nudge(a, b, s) { const pi = UI.pad, id = NAV.held ? b : a; grSetN(pi, id, grN(pi, id) + s * (UI.fine ? .002 : .02)); drawSynDispSoon(); },
  left() { this.nudge('gpo', 'gsz', -1); }, right() { this.nudge('gpo', 'gsz', 1); }, up() { this.nudge('gsp', 'gde', 1); }, down() { this.nudge('gsp', 'gde', -1); }, ok() {}, holdStart() { pushUndo('pad:' + UI.pad); }, holdEnd() {}, back() { return false; }, del() {} };
