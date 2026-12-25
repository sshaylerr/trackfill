/* ---------- Sweep: the four lines it draws over time, its pictures, and Shuffle ----------
   Pitch, filter, level and speed each run from the note to the drop. A patch from before the lines had them as Curve, Path and Fade: its lines are
   worked out from those, and become its own the first time one is touched (S.xc: p, f, l, r; points as an LFO's, the first at 0, the last at 1). */
const XL_KEYS = [['p', 'Pitch'], ['f', 'Filter'], ['l', 'Level'], ['r', 'Speed']], XL = { lane: 'p', kind: 'Riser', tmp: new WeakMap() };
const X_BEATS = { '1 beat': 1, '2 beats': 2, '1 bar': 4, '2 bars': 8, '4 bars': 16, '8 bars': 32, '16 bars': 64 };
function xLanes(S) { if (S.xc) return S.xc; const v = id => S.p[id] ?? TFSYN_ID[id].d, sig = [v('xsc'), v('xdi'), v('xlv')].join(), had = XL.tmp.get(S); if (had && had.sig === sig) return had.x;
  const x = sweepLanes(v('xsc'), v('xdi') === 'Return', v('xlv')); XL.tmp.set(S, { sig, x }); return x; }
const xBeats = S => { const v = id => S.p[id] ?? TFSYN_ID[id].d; return v('xsm') === 'Bars' ? X_BEATS[v('xbl')] : 0; };
const xLaneSrc = pi => ({ ends: true, top: 17, pad: 27, draw: drawSynDisp, pts: () => xLanes(synOf(pi))[XL.lane],
  undo: () => { const S = synOf(pi), x = xLanes(S); pushUndo('pad:' + pi); touchPad(pi); S.xc = x; },
  changed: () => { const S = synOf(pi); if (XL.lane === 'r' && !(S.p.xru ?? 0)) { S.p.xru = 1; const k = document.querySelector('[data-syn="xru"]'); if (k && k._reg) k._reg.upd(); } syncPad(pi); markDirty(); drawSynDisp(); },
  snap: x => { const b = xBeats(synOf(pi)); if (!b) return x; const n = b > 16 ? b / 4 : b, g = Math.round(x * n) / n; return Math.abs(g - x) < .014 ? g : x; } });   // a line's points settle on the beats
function xLaneKeys(pi) { const row = h('div', 'drchips cats'); for (const [k, n] of XL_KEYS) row.append(btn(n, () => { XL.lane = k; LFOED.sel = 0; renderView(); }, 'pchip' + (k === XL.lane ? ' on' : ''))); return row; }
const xSame = (a, b) => a.length === b.length && a.every((q, i) => Math.abs(q.x - b[i].x) < .004 && Math.abs(q.y - b[i].y) < .004 && (i === a.length - 1 || Math.abs((q.c || 0) - (b[i].c || 0)) < .02));
const xShapeName = pts => Object.keys(SWEEP_SHAPES).find(n => xSame(pts, SWEEP_SHAPES[n])) || 'Drawn';
function openXShapes(pi) { const nm = XL_KEYS.find(k => k[0] === XL.lane)[1];
  openSheet(nm + ' shape', card => { const g = h('div', 'lb c2'), src = xLaneSrc(pi), now = xShapeName(src.pts()), put = pts => { src.undo(); synOf(pi).xc[XL.lane] = pts.map(q => Object.assign({ c: 0 }, q)); LFOED.sel = 0; src.changed(); closeSheet(); renderView(); audition(pi); };
    for (const n in SWEEP_SHAPES) g.append(osItem(n, n === now, () => put(SWEEP_SHAPES[n]))); g.append(osItem('Random', false, () => put(sweepRandomLine()))); card.append(g); }); }
function xShuffle(pi) { const S = synOf(pi); pushUndo('pad:' + pi); touchPad(pi); const n = sweepShuffle(XL.kind, S); S.p = n.p; S.xc = n.xc; S.mods = n.mods; S.name = XL.kind; S.sig = patchSig(S); if (padAutoName(P.pads[pi].name)) P.pads[pi].name = XL.kind; syncPad(pi); markDirty(); renderView(); audition(pi); }
function xSpecial(pi, what) {
  if (what === 'xshape') return cellBtn('Shape', xShapeName(xLanes(synOf(pi))[XL.lane]), () => openXShapes(pi));
  if (what === 'xkind') return selEl('Make a', SWEEP_KINDS, () => Math.max(0, SWEEP_KINDS.indexOf(XL.kind)), i => { XL.kind = SWEEP_KINDS[i]; });
  if (what === 'xshuf') return cellBtn('Shuffle', 'New sound', () => xShuffle(pi));
  if (what === 'xsrc') { const S = synOf(pi), k = S.gr && S.gr.src; return cellBtn('Sound', k ? soundName(k) : 'Pick a sound', () => openGrainSource(pi, k => { if ((S.p.xsl ?? 0) < .01) S.p.xsl = .8; })); }
  return null; }

// one view per part, all over the sweep's own time (bars marked): the lines; the noise band travelling (log frequency); the tone's notes with their motion;
// the sound of yours and where it is read; what the motion does; the hit; and the stereo field (voices, noise width, sub, space)
function drawXDisp(g, W, H, v, txt, col, grid, tab, S, pi) {
  const md = v('xsm'), bl = v('xbl'), beats = md === 'Bars' ? X_BEATS[bl] : md === 'Manual' ? 8 : null, beat = 60 / P.bpm, secs = beats ? beats * beat : v('xst'), L = xLanes(S);
  const at = k => x => tfLaneAt(L[k], x), swP = at('p'), swF = at('f'), lvl = at('l'), swR = at('r');
  const X0 = 8, X1 = W - 8, top = tab === 'xs' ? 17 : 22, bot = tab === 'xs' ? H - 10 : H - 6, Xp = x => X0 + (X1 - X0) * x, N = Math.max(120, Math.round(X1 - X0));
  const one = v('xpl') === 'One-shot' && md !== 'Manual', lenTxt = md === 'Manual' ? 'By hand' : (md === 'Bars' ? bl : secStr(secs)) + (one ? ' · one-shot' : ' · held');
  const timeGrid = () => { if (md === 'Manual') return; if (beats) { for (let b = 0; b <= beats; b++) { const bar = b % 4 === 0; if (beats > 16 && !bar) continue; g.fillStyle = COL.line; g.globalAlpha = bar ? 1 : .45; g.fillRect(Math.round(Xp(b / beats)), top, 1, bot - top); } g.globalAlpha = 1; }
    else { g.fillStyle = COL.line; g.fillRect(Math.round(X0), top, 1, bot - top); g.fillRect(Math.round(X1), top, 1, bot - top); } };
  const line = (fn, c, lw, a = 1) => { g.beginPath(); for (let i = 0; i <= N; i++) { const x = i / N, y = fn(x); i ? g.lineTo(Xp(x), y) : g.moveTo(Xp(x), y); } g.globalAlpha = a; g.strokeStyle = c; g.lineWidth = lw; g.lineJoin = 'round'; g.stroke(); g.globalAlpha = 1; };
  const posDot = y => { if (md !== 'Manual') return; const x = v('xpo'); g.fillStyle = col; g.beginPath(); g.arc(Xp(x), y(x), 4, 0, 7); g.fill(); };
  const hitMark = () => { if (v('xhl') < .0005) return; const x = v('xhw') === 'End' ? 1 : 0, xx = Xp(x); g.fillStyle = COL.accent; g.beginPath(); g.moveTo(xx - 5, top); g.lineTo(xx + 5, top); g.lineTo(xx, top + 7); g.fill(); };
  const st = x => (x > 0 ? '+' : x < 0 ? '−' : '') + Math.abs(Math.round(x)), pf = v('xpf'), pt = v('xpt'), f0 = v('xbf'), f1 = v('xbt'), tone = v('xol') > .0005, noise = v('xnl') > .0005, own = !!(S.gr && S.gr.src) && v('xsl') > .0005;
  txt(lenTxt, W - 8, 11, COL.mute, 'right');
  if (tab === 'xs') {   // the picked line with its points, the others faint behind it
    timeGrid(); const Y = k => bot - k * (bot - top), lane = XL.lane, i0 = TF_LFO_DIVS.findIndex(d => d[0] === v('xmr')), r8 = Math.pow(2, (v('xru') || 1) * 3);
    for (const [k] of XL_KEYS) if (k !== lane) line(x => Y(at(k)(x)), COL.mute, 1.2, .38);
    line(x => Y(at(lane)(x)), col, 2.2); posDot(x => Y(at(lane)(x))); hitMark();
    L[lane].forEach((q, i) => { const x = Xp(q.x), y = Y(q.y), on = i === Math.min(LFOED.sel, L[lane].length - 1); g.fillStyle = on ? col : COL.bg || '#000'; g.strokeStyle = col; g.lineWidth = 1.6; const r = on ? 5 : 4; g.beginPath(); g.rect(Math.round(x) - r, Math.round(y) - r, r * 2, r * 2); g.fill(); g.stroke(); });
    const far = lane === 'p' ? (tone || (own && /Pitch|Both/.test(v('xsf'))) || v('xnk') === 'Metal' ? `${st(pf)} to ${st(pt)} st` : 'the tone is off') : lane === 'f' ? (noise || (tone && v('xtf') === 'On') || (own && /Filter|Both/.test(v('xsf'))) ? `${hzStr(f0)} to ${hzStr(f1)}` : 'the noise is off') : lane === 'l' ? '0 to 100%' : v('xmo') === 'Sustain' && v('xpn') < .001 ? 'no motion' : `${v('xmr')} to ×${+r8.toFixed(1)}`;
    txt(XL_KEYS.find(k => k[0] === lane)[1] + ' · ' + far, 8, 11); return; }
  if (tab === 'xn') {   // log frequency up the side; the band (or the low/high-pass edge) travelling from From to To
    timeGrid(); const lo = Math.log(30), hi = Math.log(18000), Y = f => bot - (Math.log(Math.max(30, Math.min(18000, f))) - lo) / (hi - lo) * (bot - top);
    g.fillStyle = COL.line; for (const f of [100, 1000, 10000]) { g.fillRect(X0, Math.round(Y(f)), X1 - X0, 1); txt(f >= 1000 ? f / 1000 + 'k' : String(f), X0 + 2, Y(f) - 6, COL.dim); }
    const fl = v('xnf'), Q = .6 * Math.pow(14 / .6, 1 - v('xbq')), oct = Math.min(4, 1.44 / Q), fc = x => f0 * Math.pow(f1 / f0, swF(x)), on = noise;
    g.beginPath(); for (let i = 0; i <= N; i++) { const x = i / N, f = fl === 'Band' ? fc(x) * Math.pow(2, oct / 2) : fl === 'Low' ? fc(x) : 18000; i ? g.lineTo(Xp(x), Y(f)) : g.moveTo(Xp(x), Y(f)); }
    for (let i = N; i >= 0; i--) { const x = i / N, f = fl === 'Band' ? fc(x) / Math.pow(2, oct / 2) : fl === 'Low' ? 30 : fc(x); g.lineTo(Xp(x), Y(f)); }
    g.closePath(); g.fillStyle = on ? col : COL.dim; g.globalAlpha = .22; g.fill(); g.globalAlpha = 1;
    if (v('xjt') > .01 && on) for (let k = 1; k <= 4; k++) line(x => Y(fc(x) * k * .8), col, 1, v('xjt') * .5 / k);   // the jet's teeth
    line(x => Y(fc(x)), on ? col : COL.dim, 2); posDot(x => Y(fc(x)));
    txt(on ? `${v('xnk') === 'White' ? '' : v('xnk') + ' · '}${fl === 'Band' ? 'Band' : fl === 'Low' ? 'Low-pass' : 'High-pass'} · ${hzStr(f0)} → ${hzStr(f1)}` : 'Noise is off: raise its Level', 8, 11, on ? COL.ink : COL.dim); return; }
  if (tab === 'xo' || tab === 'xm') {   // the tone's notes along the sweep with their motion (lasers zap, sirens rock, stutter breaks the line, wobble thins it)
    timeGrid(); const mo = v('xmo'), amt = v('xma'), div = (TF_LFO_DIVS.find(d => d[0] === v('xmr')) || [0, .5])[1], ru = v('xru'), on = tab === 'xm' || tone, T = secs || 2;
    const ch = SWEEP_NOTES[v('xch')] || [0], far = v('xgt'), end = v('xch') === 'Endless', one1 = tab === 'xm', set = one1 ? [0] : ch, scr = [0, 3, 5, 7, 10, 12, 15, 17, 19, 22, 24], arp = [0, 7, 12, 19, 24, 31]; let ph = 0, cyc = 0, rnd = .4, mn = 1e9, mx = -1e9;
    const pts = []; for (let i = 0; i <= N; i++) { const x = i / N, rate = 1 / (div * beat) * Math.pow(2, ru * 3 * swR(x)); if (i) { ph += rate * T / N; if (ph >= 1) { cyc += Math.floor(ph); rnd = (Math.sin(cyc * 78.233) * 43758.5453 % 1 + 1) % 1; } ph %= 1; }
      const off = mo === 'Laser' ? amt * 36 * Math.exp(-ph * 7) : mo === 'Woop' ? amt * 36 * Math.exp(-(1 - ph) * 7) : mo === 'Siren' ? amt * 12 * Math.sin(2 * Math.PI * ph) : mo === 'Scramble' ? scr[Math.min(10, Math.floor(rnd * (1 + amt * 10)))] : mo === 'Climb' ? arp[cyc % (2 + Math.floor(amt * 4 + .5))] : 0, s = (one1 && !tone ? 0 : pf + (pt - pf) * swP(x)) + off;
      let a = mo === 'Stutter' ? (ph < .5 ? 1 : 1 - amt) : mo === 'Laser' ? Math.max(.05, 1 - amt * (1 - Math.exp(-ph * 4))) : mo === 'Woop' ? Math.max(.05, 1 - amt * (1 - Math.exp(-(1 - ph) * 4))) : mo === 'Wobble' ? 1 - amt * .8 * (.5 - .5 * Math.cos(2 * Math.PI * ph)) : mo === 'Tremolo' ? 1 - amt * (.5 - .5 * Math.cos(2 * Math.PI * ph)) : 1;
      if (v('xpu') > .001) { const q = 1 - (x * T / beat) % 1; a *= 1 - v('xpu') * q * q * q; } pts.push([x, s, a * lvl(x), i && ph < rate * T / N]); mn = Math.min(mn, s); mx = Math.max(mx, s); }
    const lo = mn + (end ? -24 : Math.min(...set)) - 2, hi = mx + (end ? 24 : Math.max(...set)) + 2 + far * 12, Y = s => bot - (s - lo) / Math.max(1, hi - lo) * (bot - top);
    if (lo < 0 && hi > 0) { g.fillStyle = COL.line; g.fillRect(X0, Math.round(Y(0)), X1 - X0, 1); }
    g.save(); g.beginPath(); g.rect(X0, top, X1 - X0, bot - top); g.clip(); g.lineWidth = 2; g.strokeStyle = on ? col : COL.dim; g.lineCap = 'round';
    const rungs = end ? [-48, -36, -24, -12, 0, 12, 24, 36, 48] : set; rungs.forEach((n, j) => { for (let i = 1; i < pts.length; i++) { const [xa, sa, aa] = pts[i - 1], [xb, sb, , jump] = pts[i]; if (jump && Math.abs(sb - sa) > 2 || Math.abs(sb - sa) > 6) continue;
      const gt = q => far * 36 * [-.83, .61, -.37, .92][j & 3] * Math.pow(1 - q, 1.5), ea = end ? Math.pow(Math.max(0, Math.cos(Math.PI * Math.max(-1, Math.min(1, ((sa + n) - (lo + hi) / 2) / (hi - lo))) / 2 * 1.6)), 2) : 1; g.globalAlpha = Math.max(.06, aa * ea); g.beginPath(); g.moveTo(Xp(xa), Y(sa + n + gt(xa))); g.lineTo(Xp(xb), Y(sb + n + gt(xb))); g.stroke(); } }); g.restore();
    g.globalAlpha = 1; if (!one1) posDot(x => Y(pf + (pt - pf) * swP(x)));
    if (tab === 'xm') { txt(mo === 'Sustain' ? (v('xpu') > .001 ? 'Pump on every beat' : 'No motion') : `${mo} · ${v('xmr')}${ru ? ` ${ru > 0 ? 'to' : 'down to'} ×${+(Math.pow(2, Math.abs(ru) * 3)).toFixed(1)}` : ''}`, 8, 11); return; }
    const nn = v('xus') | 0; txt(on ? `${v('xwv')}${v('xch') === 'Single' ? '' : ' · ' + v('xch').toLowerCase()}${nn > 1 ? ' · stack of ' + nn : ''} · ${st(pf)} → ${st(pt)} st` : 'Tone is off: raise its Level', 8, 11, on ? COL.ink : COL.dim); return; }
  if (tab === 'xk') {   // the sound of yours, the part in use lit, an arrow for the way it is read
    const k = S.gr && S.gr.src, sm = k && SAMPLES.get(k), a = Math.min(v('xsa'), v('xsb')), b = Math.max(v('xsa'), v('xsb')), mid = (top + bot) / 2, A = (bot - top) / 2 - 2, on = v('xsl') > .0005; if (!sm || !sm.data) { txt('Pick a sound', W / 2, H / 2, COL.dim, 'center'); return; }
    const pk = grPeaks(k, Math.max(40, Math.floor((X1 - X0) / 3))).p; pk.forEach((m, j) => { const x = j / pk.length, in1 = x >= a && x <= b, hh = Math.max(1, m * A); g.fillStyle = on ? (in1 ? col : COL.mute) : COL.dim; g.globalAlpha = in1 ? .9 : .3; g.fillRect(Xp(x), mid - hh, 2, hh * 2); }); g.globalAlpha = 1;
    g.fillStyle = col; for (const x of [a, b]) g.fillRect(Math.round(Xp(x)) - 1, top, 2, bot - top); const rv = v('xsv') === 'On', xx = Xp(rv ? b : a), d = rv ? -1 : 1; g.beginPath(); g.moveTo(xx, bot - 9); g.lineTo(xx + 8 * d, bot - 4.5); g.lineTo(xx, bot); g.fill();
    txt(on ? `${soundName(k)} · ${v('xsk').toLowerCase()}${rv ? ', reversed' : ''}` : 'The sound is off: raise its Level', 8, 11, on ? COL.ink : COL.dim); return; }
  if (tab === 'xh') {   // the hit over its own decay: a boom's falling sine, or the burst's envelope
    const ty = v('xht'), dec = v('xhd'), on = v('xhl') > .0005, tn = v('xhn'), span = dec * 1.1, Xt = t => X0 + (X1 - X0) * t / span, mid = (top + bot) / 2, A = (bot - top) / 2 - 2, tau = dec / 6.9;
    g.fillStyle = COL.line; g.fillRect(X0, Math.round(mid), X1 - X0, 1); const sine = ty === 'Boom' || ty === 'Drop' || ty === 'Zap';
    const env = t => ty === 'Swell' ? (t < dec ? Math.exp((t / dec - 1) * 5) : 0) : ty === 'Drop' ? Math.pow(Math.max(0, 1 - Math.pow(t / (dec * 1.2), 2)), 1.5) : Math.exp(-t / tau) * Math.min(1, t * (ty === 'Splash' ? 300 : 3000));
    g.beginPath(); for (let i = 0; i <= N; i++) { const t = span * i / N, y = mid - env(t) * A; i ? g.lineTo(Xt(t), y) : g.moveTo(Xt(t), y); } for (let i = N; i >= 0; i--) { const t = span * i / N; g.lineTo(Xt(t), mid + env(t) * A); }
    g.closePath(); g.fillStyle = on ? col : COL.dim; g.globalAlpha = .2; g.fill(); g.globalAlpha = 1;
    if (sine) { const f = 28 * Math.pow(110 / 28, tn), vis = ty === 'Zap' ? 1 : 18 / f; let ph = 0; line(x => { const t = span * x; ph += (ty === 'Boom' ? f * (1 + 3 * Math.exp(-t * 33)) * vis : ty === 'Drop' ? f * (.45 + 3.55 * Math.exp(-t * 3.2 / dec)) * vis : (4 + 60 * Math.exp(-t * 14 / dec)) / span) * span / N; return mid - Math.sin(2 * Math.PI * ph) * env(t) * A; }, on ? col : COL.dim, 1.6); }
    else line(x => mid - env(span * x) * A, on ? col : COL.dim, 1.6);
    const f = ty === 'Boom' || ty === 'Drop' ? Math.round(28 * Math.pow(110 / 28, tn)) + ' Hz' : ty === 'Zap' ? 'from ' + hzStr(1200 * Math.pow(10, tn)) : ty === 'Crack' ? 'from ' + hzStr(400 * Math.pow(5000 / 400, tn)) : 'from ' + hzStr(1500 * Math.pow(9000 / 1500, tn));
    txt(on ? `${ty} · ${f} · ${secStr(dec)} · ${ty === 'Swell' && v('xhw') === 'End' ? 'into the end' : 'at the ' + v('xhw').toLowerCase()}` : 'Hit is off: raise its Level', 8, 11, on ? COL.ink : COL.dim); return; }
  // Space: left to right is the stereo field. Tone voices as dots, the noise's width as a bar, the sub under the middle, the space as a halo
  const sz = v('xsz'), sp = v('xsp'), nt = (SWEEP_NOTES[v('xch')] || [0]).length, U = Math.min(16, (v('xus') || Math.min(4, 1 + Math.round(sz * 3))) * nt), mid = W / 2, half = (X1 - X0) / 2 - 6, yT = top + (bot - top) * .3, yN = top + (bot - top) * .58, yS = top + (bot - top) * .85;
  g.fillStyle = COL.line; g.fillRect(Math.round(mid), top, 1, bot - top); txt('L', X0, top + 2, COL.dim); txt('R', X1, top + 2, COL.dim, 'right');
  if (sp > .005) { g.fillStyle = col; for (let k = 1; k <= 4; k++) { g.globalAlpha = sp * .07; const w = half * (.35 + .65 * sp) * k / 4, hh = (bot - top - 10) * (.3 + .7 * sp) * k / 4; g.fillRect(mid - w, (top + bot) / 2 - hh / 2, w * 2, hh); } g.globalAlpha = 1; }   // the space: nested, fainter outward
  if (tone) { for (let u = 0; u < U; u++) { const q = U > 1 ? 2 * u / (U - 1) - 1 : 0; g.fillStyle = col; g.beginPath(); g.arc(mid + q * sz * half, yT, U > 8 ? 3 : 4, 0, 7); g.fill(); }
    if (sz > .45) { g.fillStyle = col; g.globalAlpha = .4 + (sz - .45); g.beginPath(); g.arc(mid, yS, 6, 0, 7); g.fill(); g.globalAlpha = 1; } }
  if (noise) { const w = Math.max(3, sz * half); g.fillStyle = col; g.globalAlpha = .6; g.fillRect(mid - w, yN - 3, w * 2, 6); g.globalAlpha = 1; }
  txt(`${sz < .02 ? 'Small' : sz > .98 ? 'Big' : 'Size ' + Math.round(sz * 100) + '%'}${tone ? ` · ${U} voice${U > 1 ? 's' : ''}${sz > .45 ? ' + sub' : ''}` : ''}${sp > .005 ? ' · space ' + Math.round(sp * 100) + '%' : ''}`, 8, 11);
}
