/* ================= the bank of effects you play (2026-12-25) =================
   A fifth bank of pads, after D. Its sixteen are effects on the whole mix, each one on for as long as its pad is held; they record as notes of their
   own (rows 64 to 79 of a scene, js/model.js) and show in the timeline as any bank does. UI.fxb says the bank is on screen and UI.pfx which of its pads
   is picked. The picked sound (UI.pad and UI.bank) stays as it was, so the pages that work on a pad know nothing of all this. */
const fxBank = () => !!UI.fxb && !UI.keys;
// the timeline's rows for the bank on screen: the first one, the picked one, and what each is called and drawn in
const row0 = () => UI.fxb ? PFX0 : UI.bank * 16, rowSel = () => UI.fxb ? PFX0 + UI.pfx : UI.pad, rowPick = pi => { if (pi >= PFX0) UI.pfx = pi - PFX0; else UI.pad = pi; };
const pfxName = k => k < 3 ? 'Stutter ' + pfxText(k, 0, P.pfx[k][0]) : PFX[k].n;   // a stutter is called by its rate, whatever its knob is set to
const noteCol = pi => pi >= PFX0 ? PFX_COL[pi - PFX0 >> 2] : PAD_COLORS[P.pads[pi].color], rowName = pi => pi >= PFX0 ? pfxName(pi - PFX0) : chanName(pi), rowUsed = pi => pi >= PFX0 || padUsed(P.pads[pi]);
const rowShort = pi => pi < PFX0 ? nm4(P.pads[pi].name || padLabel(pi)) : pi < PFX0 + 3 ? pfxText(pi - PFX0, 0, P.pfx[pi - PFX0][0]) : PFX[pi - PFX0].s;
const bankAt = () => UI.fxb ? 4 : UI.bank, bankNm = b => b > 3 ? 'FX' : BANKS[b];
function bankSet(b) { UI.fxb = b > 3; if (UI.fxb) { send({ t: 'pfArm' }); return; } UI.bank = b; UI.pad = b * 16 + UI.pad % 16; }
// show a pad's own bank (something was loaded onto it, or it was picked on another page)
function padShow(pi) { UI.pad = pi; UI.bank = Math.floor(pi / 16); UI.fxb = false; }

/* ----- playing them: down is on, up is off; while recording, a note as long as the hold ----- */
function pfxDown(k, hk) {
  if (UI.pfx !== k) { UI.pfx = k; padPicked(); } padRun();
  const tag = tagSeq++; send({ t: 'pfx', k, on: 1, tag }); queueMicrotask(() => { flashCell(k); pfxRun(); });
  const pi = PFX0 + k, rec = T.playing && T.rec ? recordNote(pi, 0, HIT_VEL) : null, cap = rec ? null : capHit(pi, 0, HIT_VEL);
  HELD[hk] = { tag, fx: k, rec: rec ? [rec] : [], cap: cap ? [cap] : [], pi, start: ctx ? ctx.currentTime : 0, ms: [0] }; return hk; }
function pfxUp(hd) { send({ t: 'pfx', k: hd.fx, on: 0, tag: hd.tag }); pfxRun();
  const s = UI.recSnap || 6, len = Math.max(s, Math.round(((ctx ? ctx.currentTime : 0) - hd.start) / spt() / s) * s); for (const c of hd.cap) c.len = len; for (const r of hd.rec) r.n.len = len;
  if (hd.rec.length) { syncScene(hd.rec[0].scene); markDirty(); } }
// notes that play them light their pads for as long as they last (the engine says which, with its position), and the picture of the one picked
const PFL = { m: 0, grid: null };
function pfxLit(m) { PFL.m = m; if (!fxBank() || UI.view !== 'pads') return; const g = document.querySelector('.padsView .grid'); if (!g) return;
  if (g !== PFL.grid || m !== PFL.was) { PFL.grid = g; PFL.was = m; for (const pd of g.children) { const c = +pd.dataset.cell; if (!PADHELD.has(c) && !FLASH.has(c)) pd.classList.toggle('hit', !!(m >> c & 1)); } pfxRun(); } }
function pfxRun() { const w = document.querySelector('#dpad .pdw.fxd'); if (w) w.classList.toggle('run', !!(PFL.m >> UI.pfx & 1) || Object.values(HELD).some(q => q.fx === UI.pfx)); }

/* ----- the page: the sixteen pads, and the picked one's picture and four knobs in the pads' display ----- */
function pfxDots(grid) { const sc = P.scenes[UI.scene];
  for (const pd of grid.children) { const c = +pd.dataset.cell, N = sc.notes[PFX0 + c], pc = PFX_COL[c >> 2];
    pd.classList.remove('kp', 'frz', 'muted', 'empty', 'cursor', 'klatch', 'kroot', 'kout', 'kchord', 'kprog'); pd.classList.toggle('sel', c === UI.pfx); pd.classList.toggle('has', !!(N && N.length));
    if (pd._pc !== pc) { pd._pc = pc; pd.style.setProperty('--pc', pc); }
    const html = `<i class="pf"></i><span class="pn"></span><span class="nm">${esc(pfxName(c))}</span>`; if (pd._h !== html) { pd.innerHTML = html; pd._h = html; pd._art = null; NMFIT.add(pd); } padArtWant(pd, -1); }
  if (NMFIT.size && !nmRaf) nmRaf = requestAnimationFrame(nmFitRun); }
const pdKey = () => fxBank() ? -2 - UI.pfx : UI.pad, pdMake = () => fxBank() ? pfxInst() : padInst(!!padChop());   // what the display belongs to: a pad, or (from -2 down) an effect
function pfxSet(k, i, v) { P.pfx[k][i] = v; send({ t: 'pfv', v: P.pfx }); markDirty(); pdDraw(true); if (k < 3 && !i) { const nm = pfxName(k), b = document.querySelector('#dpad .pdl b'), pd = padEl(k); if (b) b.textContent = nm; if (pd && fxBank()) refreshPadDots(); } }
function pfxCtl(k, i) { const o = PFX[k].k[i], l = o.l, at = v => { const j = l.findIndex(x => x[0] === v); return j < 0 ? 0 : j; }, base = { label: o.n, key: 'pfx' + k + '.' + i, scope: 'pfx', onStart: noU => { if (!noU) pushUndo('pfx'); } };
  return makeCtl(Object.assign(base, l ? { min: 0, max: l.length - 1, step: 1, coarse: 1, big: 2, def: at(o.d), fmt: v => l[Math.round(v)][1], get: () => at(P.pfx[k][i]), set: v => pfxSet(k, i, l[Math.round(v)][0]) }
    : { min: 0, max: 1, step: .005, coarse: .02, big: .1, def: o.d, fmt: v => pfxText(k, i, v), get: () => P.pfx[k][i], set: v => pfxSet(k, i, v) }), 'knob'); }
function pfxInst() { const k = UI.pfx, d = h('div', 'pdsp'), g = h('div', 'kgrid'), map = h('div'), hd = h('div', 'pdh'), L = h('div', 'pdl'), mix = pdMix(); d._pi = -2 - k;
  L.innerHTML = `<b>${esc(pfxName(k))}</b><span>on the whole mix</span>`;
  const vk = btn(mix ? 'Mix · ' + (PAD_SCOPES.find(x => x[0] === padScopeMode()) || PAD_SCOPES[0])[1] : 'Effect', pdNext, 'pdv'); vk.setAttribute('aria-label', 'Display: this effect or the mix'); hd.append(L, vk);
  const wv = h('div', 'pdw' + (mix ? ' mix' : ' fxd')), cv = h('canvas'); wv.append(cv); if (mix) { cv.onclick = padScopeNext; scopeView(cv, () => drawPadScope(cv)); }
  PFX[k].k.forEach((_, i) => g.append(pfxCtl(k, i))); ikMap(g, map); d.append(hd, wv, map); [...map.children].forEach((mc, i) => { mc._knob = g.children[i]; }); g.classList.add('pdk'); requestAnimationFrame(pfxRun); return [d, g]; }

/* ----- the pictures: a bar of the song in grey, and what the effect makes of it while its pad is down; the filters as they cut; crush on a plain wave ----- */
const PFX_HITS = [[0, 1, .3, 0], [.5, .42, .12, 1], [1, .84, .24, .6], [1.5, .42, .12, 1], [2, .96, .3, 0], [2.5, .42, .12, 1], [2.75, .6, .16, 0], [3, .84, .24, .6], [3.5, .5, .2, 1]];   // beat, level, how long it rings, how bright it is
function pfxBar(t, open = 1) { t = ((t % 4) + 4) % 4; let v = .025; for (const [b, a, d, br] of PFX_HITS) { if (t < b) break; v = Math.max(v, a * (1 - br * (1 - open)) * Math.exp((b - t) / d)); } return v; }
function pfxPaint(g, k, W, H) { const v = P.pfx[k], hue = PFX_COL[k >> 2], mid = H / 2, A = H * .47, real = i => tfPfxReal(k, i, v[i]), rnd = x => { const s = Math.sin(x * 127.1 + 311.7) * 43758.5453; return s - Math.floor(s); }, open = q => clamp((q - .3) / .55, 0, 1);
  const col = (x, a, c, al) => { const y = Math.max(.5, Math.min(1, a) * A); g.fillStyle = c; g.globalAlpha = al; g.fillRect(x, mid - y, 1, y * 2); }, grey = (x, a, al = .8) => col(x, a, COL.mute, al), lit = (x, a) => col(x, a, hue, 1), fall = (t, b) => b > 0 ? Math.exp(-6.9 * t / b) : 0;
  const curve = (f, al, fill) => { g.beginPath(); for (let x = 0; x <= W; x += 2) { const db = 20 * Math.log10(Math.max(1e-5, f(20 * Math.pow(1000, x / W)))), y = clamp((15 - db) / 57, 0, 1) * H; if (x) g.lineTo(x, y); else g.moveTo(x, y); }
    g.strokeStyle = hue; g.lineWidth = 1.5; g.globalAlpha = al; g.stroke(); if (fill) { g.lineTo(W, H); g.lineTo(0, H); g.closePath(); g.fillStyle = hue; g.globalAlpha = fill; g.fill(); } };
  if (k <= 3 || k === 5) { const L = v[0], S = 4 * Math.max(1, L), p0 = S / 4, p1 = S * .8125, dep = v[2], tail = v[3], op = open(v[1]);   // what replays the mix: from the press, round after round
    for (let x = 0; x < W; x++) { const t = x / W * S, dry = pfxBar(t); if (t < p0 || t >= p1 + tail) { grey(x, dry); continue; }
      const u = (t - p0) % L, n = Math.floor((t - p0) / L), wet = pfxBar(k === 3 ? p0 + n * L - u : k === 5 ? p0 + n * L + u / 2 : p0 + u, op) * dep; if (t < p1) { if (dep < 1) grey(x, dry * (1 - dep), .5); lit(x, wet); } else { lit(x, wet * fall(t - p1, tail)); grey(x, dry); } } }
  else if (k === 4) { const R = v[0], S = 4 * Math.max(1, R), p0 = S / 4, p1 = S * .8125; for (let x = 0; x < W; x++) { const t = x / W * S, dry = pfxBar(t); if (t < p0 || t >= p1) { grey(x, dry); continue; }
      const u = ((t - p0) / R) % 1, len = Math.max(.05, v[1]), g0 = u < len * (1 - v[2]) ? 1 : u < len ? (len - u) / (len * v[2] + 1e-6) : 0; grey(x, dry, .22); lit(x, dry * (1 - v[3] * (1 - g0))); } }
  else if (k === 6) { const T = v[0], S = 4 * Math.max(1, T / 2), p0 = S / 4, p1 = p0 + T * 1.12, e = .4 + v[1] * 1.9, back = v[3]; let pos = p0; const dt = S / W;   // the read slows to nothing; let go, it runs up again or jumps back
    for (let x = 0; x < W; x++) { const t = x * dt, dry = pfxBar(t); if (t < p0 || t >= p1 + back) { grey(x, dry); continue; } const r = t < p1 ? Math.pow(Math.max(0, 1 - (t - p0) / T), e) : (t - p1) / back; pos += r * dt; const wet = pfxBar(t < p1 ? pos : t - (1 - r) * back * .5, 1) * Math.min(1, r * 3) * v[2]; if (v[2] < 1) grey(x, dry * (1 - v[2]), .5); lit(x, wet); } }
  else if (k === 7) { const p0 = 1, p1 = 3; for (let x = 0; x < W; x++) { const t = x / W * 4, dry = pfxBar(t); if (t < p0 || t >= p1 + v[3]) { grey(x, dry); continue; }
      const q = t < p1 ? 1 - v[1] * (v[0] > 0 ? Math.min(1, (t - p0) / v[0]) : 1) : 1 - v[1] * (1 - (t - p1) / v[3]); grey(x, dry, .22); lit(x, Math.max(dry * q, v[2] * pfxBar(t, 0) * v[1])); } }
  else if (k <= 10) { const f0 = real(0), rs = v[1], q2 = 1.3066 * Math.exp(rs * 1.6), wd = k === 10 ? 1.2 - .8 * rs : 0, lv = 1 / (1 + rs * .5), two = (w, Q, hp) => (hp ? w * w : 1) / Math.sqrt((1 - w * w) ** 2 + (w / Q) ** 2);
    const at = m => f => { let y = lv; const lo = f / Math.min(20000, f0 * 2 ** (m + wd)), hi = f / Math.max(16, f0 * 2 ** (m - wd)); if (k !== 9) y *= two(lo, .5412) * two(lo, q2); if (k !== 8) y *= two(hi, .5412, 1) * two(hi, q2, 1); return y; };
    g.fillStyle = COL.mute; g.globalAlpha = .35; g.fillRect(0, Math.round(15 / 57 * H), W, 1); if (v[2] > 0) { curve(at(-1.2), .4); curve(at(1.2), .4); } curve(at(0), 1, .22); }
  else if (k === 11) { const dp = v[2], fb = v[1] * .7, at = c => f => { const a = -12 * Math.atan(f / c), re = Math.cos(a) - fb, im = Math.sin(a), dr = 1 - fb * Math.cos(a), di = -fb * Math.sin(a), m = dr * dr + di * di, x = 1 + dp * (re * dr + im * di) / m, y = dp * (im * dr - re * di) / m; return Math.sqrt(x * x + y * y) / (1 + dp); };
    g.fillStyle = COL.mute; g.globalAlpha = .35; g.fillRect(0, Math.round(15 / 57 * H), W, 1); curve(at(1900), .4); curve(at(700), 1, .22); }
  else if (k === 12) { const n = Math.max(6, Math.round(10 * Math.pow(30, v[0]))), lv = Math.pow(2, Math.min(9, real(1)) - 1), f = x => Math.sin(x * Math.PI * 4) * .92; let last = -1, y = 0;
    for (let x = 0; x < W; x++) { const s = Math.floor(x / W * n); if (s !== last) { last = s; y = Math.round(f((s + .5) / n) * lv) / lv; } const w = f(x / W), z = w + (y - w) * v[2]; g.fillStyle = COL.mute; g.globalAlpha = .5; g.fillRect(x, mid - w * A - .5, 1, 1); g.fillStyle = hue; g.globalAlpha = 1; g.fillRect(x, mid - Math.max(0, z) * A, 1, Math.max(1, Math.abs(z) * A)); } }
  else if (k === 13) { const T = v[0], S = 4 * Math.max(1, Math.ceil(T)), p0 = 0, p1 = S * .4, fb = v[1], op = open(v[2] * .9 + .1); for (let x = 0; x < W; x++) { const t = x / W * S; let wet = 0, gn = v[3]; for (let n = 1; n < 40 && gn > .01; n++) { const q = t - n * T; if (q < p0) break; if (q < p1) wet = Math.max(wet, gn * pfxBar(q, op)); gn *= fb; }
      const dry = pfxBar(t); if (wet > dry) { lit(x, wet); grey(x, dry); } else { grey(x, dry); lit(x, wet); } } }
  else if (k === 14) { const S = 8, p1 = 2, D = (.3 + 4 * v[3] * v[3]) * (.6 + .6 * v[0]), up = Math.min(1, S / W / (.05 + .12 * v[0])); let w = 0; for (let x = 0; x < W; x++) { const t = x / W * S, dry = pfxBar(t); w *= Math.exp(-S / W / D); if (t < p1) w = Math.max(w, w + (dry * v[2] * 1.15 - w) * up); grey(x, dry, .5); lit(x, w * (.68 + .32 * rnd(x))); } }
  else { const T = v[0], S = T * 1.5, p0 = S * .1, p1 = p0 + T, tail = v[3]; for (let x = 0; x < W; x++) { const t = x / W * S, dry = pfxBar(t) * .55; grey(x, dry, .5); if (t < p0) continue; const r = Math.min(1, (t - p0) / T), a = v[2] * Math.pow(r, 1.7) * (.72 + .28 * rnd(x)) * (t < p1 ? 1 : tail > 0 ? fall(t - p1, tail) : 0); if (a > .004) lit(x, a); } }
  g.globalAlpha = 1; }
function pfxDraw(cv, W, H, k, force) { const sig = 'fx' + k + '|' + P.pfx[k].join(',') + '|' + W + '|' + H + '|' + COL.mute; if (!force && cv._sig === sig) return; cv._sig = sig;
  const dpr = Math.min(3, window.devicePixelRatio || 1); cv.width = W * dpr; cv.height = H * dpr; const g = cv.getContext('2d'); g.setTransform(dpr, 0, 0, dpr, 0, 0); g.clearRect(0, 0, W, H); pfxPaint(g, k, W, H); }

/* ----- the Mute key: while it is lit, a tap on a pad drops it out of the song or back in (padMuteTap in app.html) ----- */
function muteKey() { const b = btn('Mute', () => { UI.muteTap = !UI.muteTap; b.classList.toggle('on', UI.muteTap); b.setAttribute('aria-pressed', UI.muteTap ? 'true' : 'false'); hint(UI.muteTap ? 'Tap pads to mute them' : 'Mute off'); }, 'key sm mutk' + (UI.muteTap && !UI.fxb ? ' on' : ''));
  b.setAttribute('aria-pressed', UI.muteTap ? 'true' : 'false'); b.disabled = !!UI.fxb; return b; }
