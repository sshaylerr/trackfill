/* ---------- the d-pad panel, drawn as a small controller (2026-12-24) ----------
   A plate with a one-piece cross that tips in a round dish, keys that sink into their slots, and a bend wheel that turns under the finger.
   Everything is drawn pixel by pixel at the same size as the systems' own drawings (css/art.txt), and seen the same way: from slightly
   below, lit from the top left, so what stands up shows its front, and what is pressed loses it. */

// the plastics, a set for each finish: d dish, c cross (dark to light), e edges (dark, soft dark, soft light, light), w its front, r rim (dark, middle, light)
const DP_PAL = {
  desk: { d: ['#6E6E6E', '#8A8A8A', '#9C9C9C'], c: ['#1C1C1E', '#26262A', '#303035', '#3B3B41', '#47474E', '#55555D'], e: ['#0B0B0C', '#19191B', '#606069', '#9A9AA4'], w: ['#141416', '#09090A'], r: ['#808080', '#C0C0C0', '#FFFFFF'], k: '#000000' },
  deskdark: { d: ['#141414', '#1C1C1C', '#242424'], c: ['#26262A', '#303035', '#3A3A40', '#45454C', '#515159', '#5E5E67'], e: ['#111113', '#1F1F22', '#6B6B75', '#9C9CA6'], w: ['#1A1A1D', '#0D0D0E'], r: ['#1C1C1C', '#3A3A3A', '#6A6A6A'], k: '#000000' },
  mac: { d: ['#888888', '#A2A2A2', '#B4B4B4'], c: ['#222225', '#2C2C30', '#37373C', '#424248', '#4E4E55', '#5C5C64'], e: ['#111113', '#1F1F22', '#686872', '#A4A4AE'], w: ['#18181A', '#0B0B0C'], r: ['#888888', '#BBBBBB', '#FFFFFF'], k: '#000000' },
  macdark: { d: ['#121212', '#1A1A1A', '#222222'], c: ['#26262A', '#303035', '#3A3A40', '#45454C', '#515159', '#5E5E67'], e: ['#111113', '#1F1F22', '#6B6B75', '#9C9CA6'], w: ['#1A1A1D', '#0D0D0E'], r: ['#1A1A1A', '#404040', '#727272'], k: '#000000' } };
const dpHex = x => [1, 3, 5].map(i => parseInt(x.slice(i, i + 2), 16));

// the cross in its dish, N pixels across, tipped towards dir ('' at rest) by amt (1 all the way)
function dpCross(N, pal, dir = '', amt = 1) {
  const cv = document.createElement('canvas'); cv.width = cv.height = N; const g = cv.getContext('2d'), im = g.createImageData(N, N), px = im.data, C = {}; for (const k in pal) C[k] = Array.isArray(pal[k]) ? pal[k].map(dpHex) : dpHex(pal[k]);
  const s = N / 78, cx = (N - 1) / 2, cy = cx, R = N / 2, L = 31.5 * s, A = 12 * s, rad = 4 * s, H = 4, base = cy + H - 1.5, AX = 21.5 * s;
  const D = ({ up: [0, -1], down: [0, 1], left: [-1, 0], right: [1, 0] }[dir] || [0, 0]).map(v => v * amt), put = (x, y, c) => { const i = (y * N + x) * 4; px[i] = c[0]; px[i + 1] = c[1]; px[i + 2] = c[2]; px[i + 3] = 255; };
  const box = (u, v, a, b) => { const x = Math.abs(u) - a + rad, y = Math.abs(v) - b + rad; return Math.min(Math.max(x, y), 0) + Math.hypot(Math.max(x, 0), Math.max(y, 0)) - rad; }, P = (u, v) => Math.min(box(u, v, L, A), box(u, v, A, L));
  const Z = (u, v) => { const k = clamp((u * D[0] + v * D[1]) / L, -1, 1); return H - (k > 0 ? 3 : 1.5) * k; };   // the height of its top at a point: the pressed side sinks, the far one rises a little
  const top = (x, y) => { const u = x - cx; let v = y - base + H; for (let i = 0; i < 4; i++) v = y - base + Z(u, v); return [u, v]; };
  const kind = new Uint8Array(N * N);   // 1 the cross's top, 2 its front
  for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) { const [u, v] = top(x, y); if (P(u, v) <= 0) { kind[y * N + x] = 1; continue; }
    for (let z = 0; z <= 6; z++) { const w = y - base + z; if (P(u, w) <= 0 && z <= Z(u, w)) { kind[y * N + x] = 2; break; } } }
  const at = (x, y) => x >= 0 && y >= 0 && x < N && y < N ? kind[y * N + x] : 0;
  const ARR = [['up', 0, -AX], ['down', 0, AX], ['left', -AX, 0], ['right', AX, 0]].map(([d, u, v]) => [d, cx + u, Math.round(base + v - Z(u, v))]);   // where each arrow sits, moved as one piece
  const arrow = (x, y) => { for (const [d, ax, ay] of ARR) { const dx = (x - ax) / s, dy = (y - ay) / s, a = (d === 'up' ? -dy : d === 'down' ? dy : d === 'left' ? -dx : dx) + 2.5, b = Math.abs(d === 'up' || d === 'down' ? dx : dy), side = d === 'up' || d === 'down' ? dx : dy;
      if (a > -.5 && a < 5.5 && b <= 5.2 - a) return 1; if (a > -.5 && a < 5.5 && side > 0 && b <= 6.3 - a) return 2; if (a > -1.5 && a <= -.5 && b <= 5.2 && (d === 'up' || d === 'left')) return 2; } return 0; };   // 1 cut in, 2 the lit edge of the cut
  for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) { const dx = x - cx, dy = y - cy, r = Math.hypot(dx, dy), t = r ? (dx + dy) / (r * Math.SQRT2) : 0, k = at(x, y);
    if (!k) { if (r > R) continue;
      if (r > R - 1.1) { put(x, y, C.r[t < -.25 ? 0 : t > .25 ? 2 : 1]); continue; }
      if (at(x - 1, y) || at(x + 1, y) || at(x, y - 1) || at(x, y + 1)) { put(x, y, C.k); continue; }
      put(x, y, P(dx - 2 * s, y - base - 2 * s) <= 1.5 * s || Math.hypot(dx - 2 * s, dy - 2 * s) > R - 3.5 * s && t < .5 ? C.d[0] : r > R - 3.2 && t > .5 ? C.d[2] : C.d[1]); continue; }   // the floor of the dish, with the cross's shadow and the rim's
    if (k === 2) { put(x, y, C.w[at(x, y + 1) === 2 && at(x, y + 2) === 2 ? 0 : 1]); continue; }
    const [u, v] = top(x, y), d = P(u, v), nx = P(u + .5, v) - P(u - .5, v), ny = P(u, v + .5) - P(u, v - .5), l = -(nx + ny) / Math.max(.01, Math.hypot(nx, ny)) / Math.SQRT2;   // l: how far this edge faces the light
    if (d > -1) { put(x, y, C.e[l > .2 ? 3 : l < -.2 ? 0 : 2]); continue; }
    if (d > -2) { put(x, y, C.e[l > .2 ? 2 : l < -.2 ? 1 : 2]); continue; }
    const q = arrow(x, y); if (q) { put(x, y, C.e[q === 1 ? 0 : 2]); continue; }
    const au = Math.abs(u), av = Math.abs(v), far = av > au ? v < 0 : u < 0, out = (Math.max(au, av) - A) / (L - A), lift = (u * D[0] + v * D[1]) / L, rc = Math.hypot(u, v) / s;
    if (rc < 6.4) { const q = (u + v) / Math.SQRT2 / 6.4 / s; put(x, y, rc > 5.4 ? C.e[q < -.3 ? 0 : q > .3 ? 2 : 1] : C.c[q < -.35 ? 1 : q > .35 ? 3 : 2]); continue; }   // the dimple in the middle
    const T = 2 + (out > .55 ? (far ? -1 : 1) : 0) + (lift > .3 ? -1 : lift < -.35 ? 1 : 0);   // its arms rise towards their ends: two turn away from the light, two face it
    put(x, y, C.c[clamp(T, 0, 5)]); }
  g.putImageData(im, 0, 0); return cv; }

// the bend wheel, W by H, turned by off: a ribbed cylinder seen edge on, with one light rib that shows where its middle is
function dpWheel(g, W, H, pal, off) {
  const im = g.createImageData(W, H), px = im.data, C = pal.c.map(dpHex), E = pal.e.map(dpHex), K = dpHex(pal.k), M = [255, 255, 255], R = H / 2 * .96;
  for (let y = 0; y < H; y++) { const t = (y + .5) / H * 2 - 1, s = Math.asin(t * .97) * R - off, m = ((s % 6) + 6) % 6 | 0, dim = Math.abs(t) > .86 ? 3 : Math.abs(t) > .66 ? 2 : Math.abs(t) > .4 ? 1 : 0, mark = s >= -1.5 && s < 2.5;
    const c = mark ? m > 4 || m < 2 ? M : null : null, col = c || (m === 0 ? dim > 2 ? E[1] : dim > 1 ? C[4] : dim ? E[2] : E[3] : m < 4 ? C[Math.max(0, (t < 0 ? 4 : 3) - dim)] : m === 4 ? E[1] : K);
    for (let x = 0; x < W; x++) { const q = x === 0 || x === W - 1 ? K : x === W - 2 && !c ? (m < 5 ? E[1] : K) : col, i = (y * W + x) * 4; px[i] = q[0]; px[i + 1] = q[1]; px[i + 2] = q[2]; px[i + 3] = 255; } }
  g.putImageData(im, 0, 0); }

const DP = { key: '', N: 0, k: 1, dir: '', at: 0, back: 0, art: {}, used: false, bend: .5 };
const dpPal = () => DP_PAL[pxSkinOf(UI.pxSkin)];
// a canvas drawn in the drawings' own pixels, each a whole number of the screen's
function dpArtSize(cv, w, hgt) { const d = realDpr() || 1, k = Math.max(1, Math.round(PXL * d)), W = Math.floor(w * d / k + .01), H = Math.floor(hgt * d / k + .01); return { d, k, W, H }; }
function dpFit() { if (!UI.panel) return; if (UI.strip) { dpBend(); return; } const el = $('#panel .dpad'), cv = el.firstElementChild, { d, k, W, H } = dpArtSize(cv, el.clientWidth, el.clientHeight), N = Math.min(W, H); if (!N) return;
  const key = [pxSkinOf(UI.pxSkin), N, k].join(); if (DP.key !== key) { DP.key = key; DP.N = N; DP.k = k; DP.art = {}; cv.width = cv.height = N * k; cv.style.width = cv.style.height = N * k / d + 'px'; }
  dpDraw(DP.dir); for (const dir of ['up', 'down', 'left', 'right']) setTimeout(() => { if (DP.key === key) dpArt(dir, 1); }, 60); }   // the tipped ones are ready before the first press
const dpArt = (dir, amt) => DP.art[dir + amt] || (DP.art[dir + amt] = dpCross(DP.N, dpPal(), dir, amt));
function dpDraw(dir, amt = 1) { if (!DP.N) return; const cv = $('#panel .dpad canvas'), g = cv.getContext('2d'); g.imageSmoothingEnabled = false; g.clearRect(0, 0, cv.width, cv.height); g.drawImage(dpArt(dir, amt), 0, 0, cv.width, cv.height); }
// tipped at once; let go, it stays down for the blink a real one would, then comes up through the halfway point
const DP_MIN = 70;
function dpTip(dir) { clearTimeout(DP.back); const was = DP.dir; if (dir) { DP.dir = dir; DP.at = performance.now(); dpDraw(dir); return; }
  DP.back = setTimeout(() => { DP.dir = ''; dpDraw(was, .5); DP.back = setTimeout(() => dpDraw(''), 35); }, Math.max(0, DP_MIN - (performance.now() - DP.at))); }
// a key: down at once, up when the finger lifts (never sooner than a blink), wherever it lifts. down and up do its work; a screen reader's tap does both.
function dpKey(el, down, up) { let id = null, at = -1e4, t = 0;
  el.addEventListener('pointerdown', e => { e.preventDefault(); if (id != null) return; id = e.pointerId; try { el.setPointerCapture(id); } catch (_) {} clearTimeout(t); at = performance.now(); el.classList.remove('half'); el.classList.add('down'); haptic(); if (down) down(); });
  const end = e => { if (e.pointerId !== id) return; id = null; clearTimeout(t); t = setTimeout(() => { el.classList.replace('down', 'half'); t = setTimeout(() => el.classList.remove('half'), 35); }, Math.max(0, DP_MIN - (performance.now() - at))); at = performance.now(); if (up) up(); };
  for (const ev of ['pointerup', 'pointercancel', 'lostpointercapture']) el.addEventListener(ev, end);
  dpAsk(el, () => at, () => { if (down) down(); if (up) up(); }); }
// a click no finger made (a screen reader, a keyboard): the ones that follow a touch have done their work already
function dpAsk(el, last, fn) { el.addEventListener('click', e => { if (performance.now() - last() > 700) fn(e); }); }

function setShift(v) { UI.shift = v; $('#pShift').classList.toggle('on', v); $('#panel').classList.toggle('sh', v); }
function setFine(v) { UI.fine = v; const b = $('#pFine'); b.classList.toggle('on', v > 0); b.classList.toggle('two', v > 1); b.querySelector('small span').textContent = ['', '1/64', '1 ms'][v]; b.setAttribute('aria-label', ['Fine: off', 'Fine: 1/64', 'Fine: 1 ms'][v]); }
function dpWire() {
  // the cross: one surface. Where the finger is says which way it tips, so it can roll from one side to another without lifting; held, it repeats.
  const cross = $('#panel .dpad'), cv = cross.firstElementChild; let id = null, cur = '', t1 = 0, t2 = 0, box = null, last = -1e4;
  const stop = () => { clearTimeout(t1); clearInterval(t2); }, step = () => { DP.used = true; navArrow(cur, UI.shift); updatePanel(); };
  const go = dir => { if (dir === cur) return; stop(); cur = dir; dpTip(dir); if (!dir) return; haptic(); step(); t1 = setTimeout(() => { t2 = setInterval(step, 70); }, 380); };
  const aim = e => { const x = e.clientX - box.x, y = e.clientY - box.y, ax = Math.abs(x), ay = Math.abs(y); if (Math.max(ax, ay) < box.r * .17) return cur;   // the middle does nothing
    return ax * (cur === 'left' || cur === 'right' ? 1.3 : cur ? .77 : 1) > ay ? x < 0 ? 'left' : 'right' : y < 0 ? 'up' : 'down'; };   // (on the diagonal it keeps the way it's tipped)
  cross.addEventListener('pointerdown', e => { e.preventDefault(); if (id != null) return; const r = cv.getBoundingClientRect(); box = { x: r.left + r.width / 2, y: r.top + r.height / 2, r: r.width / 2 }; id = e.pointerId; try { cross.setPointerCapture(id); } catch (_) {} go(aim(e)); });
  cross.addEventListener('pointermove', e => { if (e.pointerId === id) go(aim(e)); });
  for (const ev of ['pointerup', 'pointercancel', 'lostpointercapture']) cross.addEventListener(ev, e => { if (e.pointerId === id) { id = null; last = performance.now(); go(''); } });
  dpAsk(cross, () => id != null ? 1e9 : last, e => { const d = e.target.dataset.k; if (d) { navArrow(d, UI.shift); updatePanel(); } });
  // Fine and Shift stay on when tapped; held while another key does something, they let go with the finger
  let was = 0, held = false; dpKey($('#pFine'), () => { was = UI.fine; DP.used = false; setFine((UI.fine + 1) % 3); updatePanel(); hint(['Normal steps', 'Fine: 1/64 notes, smallest value steps', 'Extra fine: 1 ms nudges'][UI.fine]); }, () => { if (DP.used) { DP.used = false; setFine(was); updatePanel(); } });
  dpKey($('#pShift'), () => { held = true; DP.used = false; setShift(!UI.shift); updatePanel(); }, () => { held = false; if (DP.used) { DP.used = false; setShift(false); updatePanel(); } });
  // Back, and with Shift, Del (held, it keeps deleting); Shift lets go when the key does. Duplicate is in Edit (Shift + OK), or ⌘D
  let del = false, b1 = 0, b2 = 0; const wipe = () => { navDelOnly(); updatePanel(); };
  dpKey($('#pBack'), () => { DP.used = true; if (UI.shift && !UI.sheet && !UI.entry) { del = true; wipe(); b1 = setTimeout(() => { b2 = setInterval(wipe, 70); }, 380); return; } navBack(); updatePanel(); },
    () => { clearTimeout(b1); clearInterval(b2); if (del) { del = false; if (!held) setShift(false); updatePanel(); } });
  dpKey($('#pOk'), () => { DP.used = true; navOk(true); updatePanel(); }, () => { navOk(false); updatePanel(); });
  const st = $('#pStrip'); dpKey(st); st.addEventListener('click', toggleStrip);
  $('#pinfo').addEventListener('click', () => { if (INFO.el && INFO.el.id === 'pinfo') noteDone(); });
  addEventListener('resize', dpFit); }

/* its screen: a line for what is picked, with the value at the right, and a line for what the keys do */
function setInfo(txt, edit) { if (INFO.msg || UI.strip) return; const el = $('#pinfo'), k = txt + (edit ? '\r' : ''); if (el._k === k) return; el._k = k; const [a, b = ''] = txt.split('\n'), [n, v] = a.split('\t'); el.classList.remove('msg');
  el.innerHTML = `<p><b>${esc(n)}</b>${v == null ? '' : `<em${edit ? ' class="ed"' : ''}>${esc(v)}</em>`}</p><small>${esc(b.replace(/ · /g, '  '))}</small>`; }
function lcdMsg(msg) { const el = $('#pinfo'); el._k = null; el.classList.add('msg'); el.classList.remove('two'); el.innerHTML = `<p><b>${esc(msg)}</b></p>`; const b = el.querySelector('b'); if (b.scrollWidth > b.clientWidth + 1) el.classList.add('two'); }   // too long for one line: two small ones

/* the other half of the panel: 16 pads that play the selected pad the way Keys view does (notes, scale, chords, arpeggiator), so you can play while you design */
function buildStrip() {
  const s = $('#pstrip'), oct = $('#panel .soct'); s.innerHTML = oct.innerHTML = '';
  for (const [k, d, name] of [['up', 1, 'Octave up'], ['dn', -1, 'Octave down']]) { const b = h('button', 'hk m', `<span class="cap"><i class="${k}"></i></span>`); b.setAttribute('aria-label', name); dpKey(b, () => { keysOct(d); refreshStrip(); }); oct.append(b); }
  const g = h('div', 'sgrid'); for (let r = 1; r >= 0; r--) for (let c = 0; c < 8; c++) { const d = h('div', 'spk', '<span class="cap"><b></b><small></small></span>'); d.dataset.cell = r * 8 + c; g.append(d); }
  const spk = c => g.querySelector(`.spk[data-cell="${c}"]`);
  bindPadGrid(g, '.spk', c => { const k = stripDown(c); const d = spk(c); if (d) d.classList.add('hit'); return k; }, (c, k) => { padUp(k === undefined ? 's' + c : k); const d = spk(c); if (d) d.classList.remove('hit'); }, 10);   // same touch handling as the big pads
  // the bend wheel turns with the finger, wherever on it you start, and springs back when you let go (recorded as automation while recording)
  const bw = h('div', 'sbend', '<canvas aria-hidden="true"></canvas>'); let bd = null, spring = 0; bw.setAttribute('aria-label', 'Pitch bend');
  const setB = v => { const key = bd.pi + '.-2.2'; tfSetBase(P, key, v); sendParam(key, v); if (T.playing && T.rec) recAuto(key, v); DP.bend = v; dpBend(); };
  const done = () => { cancelAnimationFrame(spring); if (!bd) return; setB(.5); send({ t: 'live', key: bd.pi + '.-2.2', on: false }); UI.autoRec = null; markDirty(); bd = null; };
  bw.addEventListener('pointerdown', e => { e.preventDefault(); if (bd && bd.id != null) return; done(); try { bw.setPointerCapture(e.pointerId); } catch (_) {} bd = { id: e.pointerId, pi: UI.pad, y0: e.clientY, lp: setTimeout(() => { if (!bd || bd.moved) return; rel(); haptic(); openBendRange(UI.pad); }, 550) }; send({ t: 'live', key: bd.pi + '.-2.2', on: true }); });   // held still: the bend range
  bw.addEventListener('pointermove', e => { if (!bd || e.pointerId !== bd.id) return; if (Math.abs(e.clientY - bd.y0) > 6) bd.moved = true; if (bd.moved) setB(clamp(.5 + (bd.y0 - e.clientY) / 96, 0, 1)); });
  const rel = () => { if (!bd || bd.id == null) return; clearTimeout(bd.lp); bd.id = null; const v0 = DP.bend, t0 = performance.now(), back = () => { const q = (performance.now() - t0) / 80; if (q >= 1 || !bd) { done(); return; } setB(.5 + (v0 - .5) * (1 - q) * (1 - q)); spring = requestAnimationFrame(back); }; if (v0 === .5) done(); else back(); };
  for (const ev of ['pointerup', 'pointercancel', 'lostpointercapture']) bw.addEventListener(ev, e => { if (bd && e.pointerId === bd.id) rel(); });
  s.append(bw, g); refreshStrip(); dpBend(); }
function dpBend() { const bw = $('#pstrip .sbend'); if (!bw || !bw.clientWidth) return; const cv = bw.firstElementChild, { d, k, W, H } = dpArtSize(cv, bw.clientWidth, bw.clientHeight); if (!W || !H) return;
  if (cv.width !== W * k || cv.height !== H * k) { cv.width = W * k; cv.height = H * k; cv.style.width = W * k / d + 'px'; cv.style.height = H * k / d + 'px'; }
  const o = DP.wh && DP.wh.width === W && DP.wh.height === H ? DP.wh : (DP.wh = Object.assign(document.createElement('canvas'), { width: W, height: H })); dpWheel(o.getContext('2d'), W, H, dpPal(), -(DP.bend - .5) * H * .84);
  const g = cv.getContext('2d'); g.imageSmoothingEnabled = false; g.drawImage(o, 0, 0, cv.width, cv.height); }
function openBendRange(pi) { openSheet('Pitch bend range', card => { const g = h('div', 'g4'); for (const r of BEND_RANGES) g.append(osRadio('±' + r + ' st', (P.pads[pi].bendR || 2) === r, () => { pushUndo('pad:' + pi); P.pads[pi].bendR = r; syncPad(pi); markDirty(); closeSheet(); })); card.append(g); }); }
function withKeys(fn) { const k = UI.keys; UI.keys = true; try { return fn(); } finally { UI.keys = k; } }
function stripDown(cell) { ensureAudio(); const k = withKeys(() => padDown(cell, 's' + cell)); if (UI.view === 'pads') { refreshPadDots(); if (!UI.keys && !UI.fxb && Math.floor(UI.pad / 16) === UI.bank) flashCell(UI.pad % 16); } return k; }
function refreshStrip() {
  const s = $('#pstrip'); if (!s || !UI.strip) return; if (!s.children.length) { buildStrip(); return; }
  const pi = UI.pad, pad = P.pads[pi], chop = withKeys(() => padChop()), has = hasSound(pad), chords = !chop && kxOf(pi).mode === 'chords', el = [...s.querySelectorAll('.spk')];
  const L = el.map(d => { const cell = +d.dataset.cell, kc = !chop && has ? withKeys(() => keyCell(cell)) : null, on = chop ? cell < chop.pts.length : !!kc && !kc.none; d.classList.toggle('root', !!(kc && kc.root)); d.classList.toggle('out', !!(kc && kc.out)); d.classList.toggle('none', !on); d.style.setProperty('--pc', chop ? sliceCol(cell) : PAD_COLORS[pad.color]);
    const q = on && chords && /^([A-G][♯♭#b]?)(.*)$/.exec(kc.name);   // a chord: its root large, its kind under it
    return { name: !on ? '' : chop ? String(cell + 1) : q ? q[1] : kc.name, sub: q ? q[2].replace(/[()]/g, '') : '', root: !!(kc && kc.root) }; });
  const k = JSON.stringify(L) + s.clientWidth; if (s._k === k) return; s._k = k; s.classList.toggle('chords', chords);
  const put = f => L.forEach((x, i) => { const [b, m] = el[i].firstElementChild.children; b.textContent = f(x); m.textContent = x.sub; }), room = el[0].clientWidth - 6 * PXL; put(x => x.name);
  if (chords) { if (el.some(d => d.firstElementChild.lastElementChild.offsetWidth > room)) { L.forEach(x => { x.sub = x.sub.replace('maj', 'M').replace('add', '+'); }); put(x => x.name); } }   // narrow pads: shorter names for the chords,
  else if (el.some(d => d.firstElementChild.firstElementChild.offsetWidth > room)) put(x => x.root ? x.name : x.name.replace(/^([A-G][♯♭#b]?)-?\d+$/, '$1')); }   // and the octave only on the key's own note
function stripShow() { $('#panel').classList.toggle('padsOn', !!UI.strip); $('#pStrip').setAttribute('aria-label', UI.strip ? 'D-pad' : 'Pads'); }
function toggleStrip() { if (UI.strip && INFO.el) noteDone(); UI.strip = !UI.strip; stripShow(); if (!UI.strip && INFO.msg) noteDone(); updatePanel(); dpFit(); savePrefs(); }
