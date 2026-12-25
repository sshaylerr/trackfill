/* ---------- the Sound page for every kind of pad, drawn the way the synth pages are ----------
   Fine ink lines with the one that matters in the engine's colour, two captions under the picture, and a row of keys
   under the knobs for the page's switches. The sampler's own drawings (Sample, Amp, Filter), the Mix picture every
   pad shares, and the helpers the drum, audio and empty pages use. */
const engCol = pi => (ENG_COL[sndEngine(pi)] || ENG_COL.sample)[1];
const SPX = 10;   // the pictures' side margin
// a row of keys under the knobs: [label, fn, lit] (lit true or false: a lamp key; left out: a plain key), '|' a gap between groups
function sndKeys(w, list) { const r = h('div', 'abkeys sndkeys'); list = list.filter(Boolean);
  const n = list.filter(k => k !== '|').length, gi = list.indexOf('|'), tail = gi < 0 ? 0 : list.length - gi - 1;
  if (n <= 4) r.classList.add('g4');   // four keys or fewer sit on the faceplate's four columns; what follows the gap keeps to the right-hand columns
  let i = 0; for (const k of list) { if (k === '|') { r.append(h('i', 'kgap')); continue; } const [l, fn, on, cls, off] = k, b = btn(l, fn, 'key sm' + (on != null ? ' lamp' + (on ? ' on' : '') : '') + (cls ? ' ' + cls : ''));
    if (off) b.disabled = true; if (n <= 4 && gi >= 0 && list.indexOf(k) > gi) b.style.gridColumn = String(5 - tail + (list.indexOf(k) - gi - 1)); r.append(b); i++; }
  w.append(r); return r; }
// a page's parts, picked on the screen: outlined keys under its tabs, one tap each, like the Mixer's banks (2026-12-19)
// (no parts here, on a device whose other pages have some: the line alone, so nothing moves from tab to tab)
function sndSub(w, list) { const ks = list.filter(x => x && x !== '|'), sd = w.querySelector(':scope>.sd');
  if (!sd) {   // the pixel look: the faceplate's section line carries the page's parts as keys (Osc 1 · Osc 2 · Sub · Noise, Amp · Env 2 · Env 3, LFO 1 … Macros)
    const grid = w.querySelector('.pxdev > .kgrid'); if (!grid) return null; const sec = h('div', 'pxsec keys'); sec.setAttribute('role', 'group'); grid.before(sec);
    for (const [l, fn, on] of ks) { const b = btn(esc(l), fn, 'pxsk' + (on ? ' on' : '')); if (on) b.setAttribute('aria-pressed', 'true'); sec.append(b); } return sec; }
  const r = h('div', 'sdparts');
  for (const k of ks) { const [l, fn, on] = k, b = btn(esc(l), fn, 'tk' + (on ? ' on' : '')); if (on) b.setAttribute('aria-pressed', 'true'); r.append(b); }
  const at = sd.querySelector(':scope>.sdtabs'); if (at) at.after(r); else sd.append(r); return r; }
// the keys under a pad's controls: the page's own actions first, then Mute, Solo, Effects and Mixer, until there are four
function padActs(pi, own = []) { const C = P.chans[pi], ms = k => () => { pushUndo('chan:' + pi); C[k] = !C[k]; syncChan(pi); markDirty(); renderView(); };
  const std = [['Mute', ms('mute'), !!C.mute], ['Solo', ms('solo'), !!C.solo], ['Effects…', () => openFxAt(pi, 0)], ['Mixer', () => { UI.mixPage = Math.floor(pi / 8); UI.mixSel = pi; setView('mix'); }]];
  own = own.filter(Boolean); if (!own.length) return [std[0], std[1], '|', std[2], std[3]];
  return [...own, '|', ...std.slice(0, Math.max(0, 4 - own.length))]; }
// the captions under a picture: left says what it shows, right what to do or where it goes; the right one goes when they would meet
// (a screen too low for both keeps its picture)
const sndFoot = H => H < 60 ? 6 : 26;
function sndCap(g, W, H, l, r) { if (H < 60) return; g.font = `400 11px ${FONT_UI}`; g.textBaseline = 'alphabetic'; g.fillStyle = COL.mute;
  let lw = 0; if (l) { if (Array.isArray(l)) { let t = l[0]; for (let i = 1; i < l.length; i++) { const n = t + ' · ' + l[i]; if (g.measureText(n).width > W - 2 * SPX) break; t = n; } l = t; } g.textAlign = 'left'; g.fillText(l, SPX, H - 7); lw = g.measureText(l).width; }
  if (r && g.measureText(r).width + lw + 24 < W - 2 * SPX) { g.textAlign = 'right'; g.fillText(r, W - SPX, H - 7); } g.textAlign = 'left'; }
function sLine(g, pts, col, lw, al = 1, dash) { if (pts.length < 2) return; g.beginPath(); g.moveTo(pts[0][0], pts[0][1]); for (let i = 1; i < pts.length; i++) g.lineTo(pts[i][0], pts[i][1]);
  g.strokeStyle = col; g.lineWidth = lw; g.globalAlpha = al; if (dash) g.setLineDash(dash); g.stroke(); g.setLineDash([]); g.globalAlpha = 1; }
const sDot = (g, x, y, r = 3.5, col = COL.ink) => { g.fillStyle = col; g.beginPath(); g.arc(x, y, r, 0, 7); g.fill(); };
// a sound as an outline: its top and bottom edges as two fine lines, columns i0..i1 of its peaks
function sOutline(g, pk, i0, i1, X, mid, A, col, lw, al) { const up = [], dn = []; for (let i = Math.max(0, i0); i <= i1 && i * 2 + 1 < pk.length; i++) { up.push([X(i), mid - pk[i * 2 + 1] * A]); dn.push([X(i), mid - pk[i * 2] * A]); }
  sLine(g, up, col, lw, al); sLine(g, dn, col, lw, al); }
// a sound as a filled shape (the pixel look): its loudness, mirrored about the middle and solid, so a kick reads as one clean body
// rather than a comb of cycles. Each column takes the loudest of its neighbours (R either side).
function sFill(g, pk, i0, i1, X, mid, A, col, al, R = 3) { const n = pk.length >> 1, amp = k => Math.max(Math.abs(pk[k * 2]), Math.abs(pk[k * 2 + 1])); g.fillStyle = col; g.globalAlpha = al;
  for (let i = Math.max(0, i0); i <= i1 && i < n; i++) { let a = 0; for (let k = Math.max(0, i - R); k <= Math.min(n - 1, i + R); k++) a = Math.max(a, amp(k)); const hh = Math.max(1, Math.round(a * A)); g.fillRect(Math.round(X(i)), Math.round(mid) - hh, 1, hh * 2); } g.globalAlpha = 1; }
function sndCanvas(cv) { const r = innerBox(cv.parentNode), dpr = Math.min(3, window.devicePixelRatio || 1), W = Math.max(1, Math.round(r.width)), H = Math.max(1, Math.round(r.height));
  if (cv.width !== W * dpr || cv.height !== H * dpr) { cv.width = W * dpr; cv.height = H * dpr; } const g = cv.getContext('2d'); g.setTransform(dpr, 0, 0, dpr, 0, 0); g.fillStyle = COL.bg; g.fillRect(0, 0, W, H); return { g, W, H }; }
// a canvas in the Sound page's display: at most two pixels per point, like the rest of it
function sndPrep(cv) { const r = cv.getBoundingClientRect(), dpr = Math.min(3, window.devicePixelRatio || 1), W = Math.max(1, Math.round(r.width)), H = Math.max(1, Math.round(r.height));
  if (cv.width !== Math.round(W * dpr) || cv.height !== Math.round(H * dpr)) { cv.width = Math.round(W * dpr); cv.height = Math.round(H * dpr); } const g = cv.getContext('2d'); g.setTransform(dpr, 0, 0, dpr, 0, 0); return { g, W, H }; }
const sndEmpty = (g, W, H, t) => vText(g, t, W / 2, H / 2, COL.dim, 'center', 11, 400);

/* ----- Sample: the sound as an outline, in colour between Start and End, faint outside; the ends as ink markers with flags ----- */
function drawSamplePic(g, W, H, pi) {
  const pad = P.pads[pi], s = SAMPLES.get(pad.sample), acc = engCol(pi); if (!s) { sndEmpty(g, W, H, 'No sound yet · tap Browse'); return; }
  const n = Math.max(2, W - 2 * SPX), pk = samplePeaks(s, n), top = 6, bot = H - sndFoot(H) + 2, mid = (top + bot) / 2 + 2, A = (bot - top) / 2 * .92, X = i => SPX + i, F = f => SPX + f * n;
  g.fillStyle = COL.line; g.fillRect(SPX, Math.round(mid), n, 1);
  const a = Math.round(pad.start * n), b = Math.round(pad.end * n);
  if (isPx()) { sFill(g, pk, 0, a, X, mid, A, COL.ink, .28); sFill(g, pk, b, n - 1, X, mid, A, COL.ink, .28); sFill(g, pk, a, b, X, mid, A, acc, 1); }   // the pixel look: the sound as a solid shape, easier to read than two fine lines
  else { sOutline(g, pk, 0, a, X, mid, A, COL.ink, 1, .3); sOutline(g, pk, b, n - 1, X, mid, A, COL.ink, 1, .3); sOutline(g, pk, a, b, X, mid, A, acc, 1.3, 1); }
  if (pad.silB > pad.silA) { g.fillStyle = 'rgba(0,0,0,.6)'; g.fillRect(F(pad.silA), top, (pad.silB - pad.silA) * n, bot - top); vText(g, 'silent', F((pad.silA + pad.silB) / 2), top + 12, COL.mute, 'center', 10.5, 400); }
  const dur = s.frames / s.sr, xs = F(pad.start), xe = F(pad.end);
  if (pad.fin > 0) sLine(g, [[xs, bot], [xs + Math.min(xe - xs, pad.fin / dur * n), top + 4]], acc, 1, .7);
  if (pad.fout > 0) sLine(g, [[xe - Math.min(xe - xs, pad.fout / dur * n), top + 4], [xe, bot]], acc, 1, .7);
  if (pad.mode === 'loop') { const xl = F(clamp(pad.loopS, pad.start, pad.end)); g.fillStyle = COL.ink; g.globalAlpha = .5; g.fillRect(Math.round(xl), top + 18, 1, bot - top - 18); g.globalAlpha = 1; vText(g, 'loop', xl + 4, top + 24, COL.mute, 'left', 10.5, 400); }
  for (const [x, d] of [[xs, 1], [xe, -1]]) { g.fillStyle = COL.ink; g.fillRect(x - .6, top, 1.2, bot - top); g.beginPath(); g.moveTo(x, top); g.lineTo(x + 7 * d, top); g.lineTo(x, top + 7); g.fill(); }
  sndCap(g, W, H, [`${dur.toFixed(2)} s`, s.ch === 2 ? 'stereo' : 'mono', ...(pad.reverse ? ['reversed'] : []), ...(pad.fk ? [fkName(pad.fk)] : []), ...(pad.tempo > 0 || (pad.wm && pad.wm !== 'Repitch') ? [stretchLabel(pad)] : []), (s.sr / 1000).toFixed(1).replace('.0', '') + ' kHz']);
}

const tTxt = v => v < .00995 ? +(v * 1000).toFixed(1) + ' ms' : v < 1 ? Math.round(v * 1000) + ' ms' : v.toFixed(2) + ' s';   // a time, to the tenth of a millisecond where that can be heard
/* ----- Amp: the envelope as one line in colour over the trimmed sound's faint outline ----- */
function drawAmpPic(g, W, H, pi) {
  const pad = P.pads[pi], s = SAMPLES.get(pad.sample), acc = engCol(pi); if (!s) { sndEmpty(g, W, H, 'No sound yet · tap Browse'); return; }
  const rate = sliceRate(pad), seg = Math.max(.01, (pad.end - pad.start) * s.frames / s.sr / rate), gate = pad.mode === 'gate' || pad.mode === 'loop';
  const atk = pad.atk, rel = pad.rel, sus = pad.sus == null ? 1 : pad.sus, dec = pad.dec || PAD_ENV0.dec, hasD = sus < .9995, hd = pad.mode === 'loop' || !hasD ? 0 : pad.hold || 0, lev = t => t < atk ? t / atk : t < atk + hd ? 1 : sus + (1 - sus) * Math.exp(-(t - atk - hd) * 4 / dec), hold = Math.max(.25, atk, hasD ? hd + Math.min(dec * 1.4, 3) : 0), span = gate ? atk + hold + rel : seg, n = W - 2 * SPX, X = t => SPX + n * clamp(t / span, 0, 1), top = H < 60 ? 6 : 12, bot = H - sndFoot(H), Y = v => bot - (bot - top) * v;
  if (!gate) { const pk = samplePeaks(s, W), mx = Math.max(.02, pk.reduce((a, v) => Math.max(a, Math.abs(v)), 0)), a0 = Math.floor(pad.start * W), a1 = Math.ceil(pad.end * W), up = [];
    for (let x = 0; x <= n; x += 1) { const sx = a0 + Math.floor(x / n * (a1 - a0 - 1)), idx = pad.reverse ? a1 - 1 - (sx - a0) : sx, m = Math.max(Math.abs(pk[idx * 2] || 0), Math.abs(pk[idx * 2 + 1] || 0)); up.push([SPX + x, bot - m / mx * (bot - top) * .9]); }
    if (isPx()) { g.fillStyle = COL.ink; g.globalAlpha = .2; for (const [x, y] of up) g.fillRect(Math.round(x), Math.round(y), 1, Math.max(1, Math.round(bot - y))); g.globalAlpha = 1; } else sLine(g, up, COL.ink, 1, .35); }   // the pixel look: the sound's body filled under the envelope
  g.fillStyle = COL.line; g.fillRect(SPX, bot, n, 1);
  const relS = gate ? atk + hold : Math.max(atk, seg - Math.max(.005, Math.min(rel, seg / 2))), relE = gate ? relS + rel : seg;
  if (gate) { g.setLineDash([3, 4]); g.strokeStyle = COL.mute; g.lineWidth = 1; g.beginPath(); g.moveTo(X(atk), top); g.lineTo(X(atk), bot); g.moveTo(X(relS), top); g.lineTo(X(relS), bot); g.stroke(); g.setLineDash([]); vText(g, 'held', (X(atk) + X(relS)) / 2, top + 12, COL.mute, 'center', 10.5, 400); }
  const body = []; if (hasD) for (let x = X(atk) + 1; x < X(relS); x += 1.5) body.push([x, Y(lev(atk + (x - X(atk)) / n * span))]);   // the fall to Sustain, as the engine plays it
  const eS = hasD ? lev(relS) : 1; sLine(g, [[X(0), Y(0)], [X(atk), Y(1)], ...body, [X(relS), Y(eS)], [X(relE), Y(0)]], acc, 2); sDot(g, X(atk), Y(1)); sDot(g, X(relS), Y(eS)); sDot(g, X(relE), Y(0));
  if (hasD) sndCap(g, W, H, `attack ${tTxt(atk)} · ${hd ? `hold ${tTxt(hd)} · ` : ''}decay ${tTxt(dec)} · sustain ${Math.round(sus * 100)}%`, `release ${tTxt(rel)}`);
  else sndCap(g, W, H, `attack ${tTxt(atk)} · release ${tTxt(rel)}`, pad.mode === 'loop' ? 'loop · held' : gate ? 'gate · held' : 'one-shot · ' + seg.toFixed(2) + ' s');
}

/* ----- Filter: the response in colour, the sound's own spectrum faint behind it; drag to move the cutoff (and up and down for resonance) ----- */
const FT_N = { lp: 'Lowpass', hp: 'Highpass', bp: 'Bandpass', off: 'Off' };
const padFt = pad => pad.ft || 'lp';
function sFft(re, im) { const n = re.length; for (let i = 1, j = 0; i < n; i++) { let b = n >> 1; for (; j & b; b >>= 1) j ^= b; j ^= b; if (i < j) { let t = re[i]; re[i] = re[j]; re[j] = t; t = im[i]; im[i] = im[j]; im[j] = t; } }
  for (let len = 2; len <= n; len <<= 1) { const a = -2 * Math.PI / len, wr = Math.cos(a), wi = Math.sin(a); for (let i = 0; i < n; i += len) { let cr = 1, ci = 0;
    for (let k = 0; k < len / 2; k++) { const p = i + k, q = p + len / 2, xr = re[q] * cr - im[q] * ci, xi = re[q] * ci + im[q] * cr; re[q] = re[p] - xr; im[q] = im[p] - xi; re[p] += xr; im[p] += xi; const t = cr * wr - ci * wi; ci = cr * wi + ci * wr; cr = t; } } } }
// the sound's average spectrum (Start to End), in 96 bands from 20 Hz to 20 kHz, dB; worked out once per sound and trim
function sndSpectrum(s, a, b) { const key = a.toFixed(3) + ':' + b.toFixed(3); if (s._sp && s._sp.key === key) return s._sp.v;
  const N = 2048, B = 96, d = s.data, ch = s.ch, i0 = Math.floor(a * s.frames), i1 = Math.max(i0 + N, Math.floor(b * s.frames)), hops = Math.max(1, Math.min(24, Math.floor((i1 - i0) / N))), acc = new Float64Array(N / 2), re = new Float64Array(N), im = new Float64Array(N);
  for (let hI = 0; hI < hops; hI++) { const o = i0 + Math.floor(hI * Math.max(0, i1 - i0 - N) / Math.max(1, hops - 1)); im.fill(0);
    for (let i = 0; i < N; i++) { const j = o + i; re[i] = j < s.frames ? d[j * ch] / 32768 * (.5 - .5 * Math.cos(2 * Math.PI * i / N)) : 0; } sFft(re, im); for (let k = 0; k < N / 2; k++) acc[k] += re[k] * re[k] + im[k] * im[k]; }
  const v = new Float32Array(B); for (let k = 0; k < B; k++) { const f0 = 20 * Math.pow(1000, k / B), f1 = 20 * Math.pow(1000, (k + 1) / B); let k0 = Math.floor(f0 / s.sr * N), k1 = Math.max(k0 + 1, Math.ceil(f1 / s.sr * N)), m = 0, c = 0;
    for (let q = k0; q < k1 && q < N / 2; q++) { m += acc[q]; c++; } v[k] = 10 * Math.log10(m / Math.max(1, c) / hops + 1e-12); }
  const mx = Math.max(...v); for (let k = 0; k < B; k++) v[k] -= mx; s._sp = { key, v }; return v; }
function padFiltDb(pad, f, cut = pad.cut) { const ft = padFt(pad); if (ft === 'off') return 0; const fc = 20 * Math.pow(1000, cut), Q = .7 + pad.res * pad.res * 18, r = f / fc, den = (1 - r * r) ** 2 + (r / Q) ** 2;
  const m = ft === 'hp' ? r * r / Math.sqrt(den) : ft === 'bp' ? (r / Q) / Math.sqrt(den) : 1 / Math.sqrt(den); return 20 * Math.log10(m + 1e-9); }
function drawFiltPic(g, W, H, pi) {
  const pad = P.pads[pi], s = SAMPLES.get(pad.sample), acc = engCol(pi), ft = padFt(pad), n = W - 2 * SPX, fx = f => SPX + n * Math.log(f / 20) / Math.log(1000), top = 8, bot = H - sndFoot(H), Y0 = top + (bot - top) * .3, Y = d => Y0 - d / 48 * (bot - top) * .62;
  g.fillStyle = COL.line; for (const f of [100, 1000, 10000]) g.fillRect(Math.round(fx(f)), top, 1, bot - top); g.fillRect(SPX, Math.round(Y0), n, 1);
  for (const [f, l] of [[100, '100'], [1000, '1k'], [10000, '10k']]) vText(g, l, fx(f) + 4, bot - 7, COL.dim, 'left', 10, 400);
  if (s) { const sp = sndSpectrum(s, pad.start, pad.end), pts = []; for (let k = 0; k < sp.length; k++) pts.push([SPX + n * (k + .5) / sp.length, Math.min(bot, Y(-8 + sp[k] * .55))]); sLine(g, pts, COL.ink, 1, .4); }
  if (ft === 'off') { sLine(g, [[SPX, Y0], [SPX + n, Y0]], acc, 2, .5); sndCap(g, W, H, 'filter off', ''); return; }
  const curve = cut => { const pts = []; for (let x = 0; x <= n; x += 2) { const f = 20 * Math.pow(1000, x / n); pts.push([SPX + x, Math.min(bot, Y(clamp(padFiltDb(pad, f, cut), -60, 30)))]); } return pts; };
  if (pad.fenv) sLine(g, curve(clamp(pad.cut + pad.fenv, 0, 1)), acc, 1.5, .75, [4, 4]);   // where a hit starts it
  sLine(g, curve(pad.cut), acc, 2);
  const fc = 20 * Math.pow(1000, pad.cut); sDot(g, fx(fc), Math.min(bot, Y(clamp(padFiltDb(pad, fc), -60, 30))), 4);
  const hz = v => v >= 1000 ? (v / 1000).toFixed(1).replace('.0', '') + ' kHz' : Math.round(v) + ' Hz', fp = 20 * Math.pow(1000, clamp(pad.cut + pad.fenv, 0, 1));
  sndCap(g, W, H, FT_N[ft].toLowerCase() + ' 12 dB', !pad.fenv ? '' : hz(fp) === hz(fc) ? `cutoff can’t go ${pad.fenv > 0 ? 'higher' : 'lower'}` : `each hit ${hz(fp)} to ${hz(fc)}`);
}
// the filter's kind, from its keys; the cutoff moves somewhere useful when it would silence the sound (a highpass fully up)
function setPadFt(pi, ft) { const pad = P.pads[pi], was = padFt(pad); if (was === ft) return; pushUndo('pad:' + pi); touchPad(pi);
  if (ft === 'lp') delete pad.ft; else pad.ft = ft;
  const k = pi + '.-2.0'; if (ft === 'hp' && pad.cut > .85) { tfSetBase(P, k, .25); sendParam(k, .25); } if (ft === 'bp' && (pad.cut > .9 || pad.cut < .1)) { tfSetBase(P, k, .5); sendParam(k, .5); } if (ft === 'lp' && was === 'hp' && pad.cut < .3) { tfSetBase(P, k, 1); sendParam(k, 1); }
  syncPad(pi); markDirty(); renderView(); }
function bindFiltDrag(cv, pi) { let d = null;
  cv.addEventListener('pointerdown', e => { if (sndPg() !== PG.FILTER || padFt(P.pads[pi]) === 'off') return; e.preventDefault(); try { cv.setPointerCapture(e.pointerId); } catch (_) {} d = { x0: e.clientX, y0: e.clientY, r0: P.pads[pi].res, moved: false }; });
  cv.addEventListener('pointermove', e => { if (!d) return; if (!d.moved && Math.hypot(e.clientX - d.x0, e.clientY - d.y0) < 5) return; if (!d.moved) { d.moved = true; pushUndo('pad:' + pi); touchPad(pi); }
    const r = cv.getBoundingClientRect(), cut = clamp((e.clientX - r.left - SPX) / (r.width - 2 * SPX), 0, 1), res = clamp(d.r0 + (d.y0 - e.clientY) / 140, 0, 1);
    for (const [k, v] of [[pi + '.-2.0', cut], [pi + '.-2.1', res]]) { tfSetBase(P, k, v); sendParam(k, v); if (T.playing && T.rec) recAuto(k, v); } drawDisp(); UI.regs.forEach(x => x.upd && x.upd()); markDirty(); });
  const up = () => { if (d && !d.moved) audition(pi); d = null; UI.autoRec = null; }; cv.addEventListener('pointerup', up); cv.addEventListener('pointercancel', () => { d = null; UI.autoRec = null; }); }

/* ----- Mix, shared by every pad: one strip read left to right (level, pan, sends), then its effects as cards, then where it goes ----- */
const MIXPIC = { cv: null, pi: -1 };
const mixPicShown = () => !!(MIXPIC.cv && MIXPIC.cv.isConnected && UI.view === 'sound');
function openFxAt(c, s) { navReset(); UI.fxCh = c; UI.fxBack = 'sound'; UI.fxSlot = s; UI.view = 'fx'; renderView(); }
function mixPic(pi) {
  const C = P.chans[pi], box = h('div', 'scr disp mixpic'), left = h('canvas', 'mixl'), cards = h('div', 'mixfx'), n = C.fx.length; MIXPIC.cv = left; MIXPIC.pi = pi;
  left.setAttribute('aria-label', 'Level, pan and sends'); left.addEventListener('click', () => audition(pi));
  cards.classList.add(n > 4 ? 'two' : 'one'); cards.style.setProperty('--n', Math.max(1, n > 4 ? Math.ceil((n + (n < NSLOTS ? 1 : 0)) / 2) : n + (n < NSLOTS ? 1 : 0)));
  C.fx.forEach((f, s) => { const md = f.mode ? FX_DEFS[f.type].modes[f.mode].n : null, cur = s === (UI.fxCh === pi ? clamp(UI.fxSlot, 0, n - 1) : 0), b = h('button', 'mfx' + (f.on ? '' : ' off') + (cur ? ' cur' : '')), cv = h('canvas');
    b.innerHTML = `<span data-short="${esc(FX_DEFS[f.type].short)}">${esc(FX_DEFS[f.type].name || FX_DEFS[f.type].short)}</span>`; b.append(cv); b.onclick = () => openFxAt(pi, s); b.setAttribute('aria-label', 'Effect ' + (s + 1) + ': ' + (FX_DEFS[f.type].name || FX_DEFS[f.type].short) + (md ? ', ' + md : '')); cv._fx = s; cards.append(b); new ResizeObserver(() => { const ff = P.chans[pi].fx[s]; if (ff && cv.isConnected) drawFxThumb(cv, ff, cv.parentNode.classList.contains('cur') ? engCol(pi) : COL.ink); }).observe(cv); });
  if (n < NSLOTS) { const add = btn(isPx() || !n ? '+ Add effect' : '+ add', () => openFxAt(pi, n), 'mfx add'); add.setAttribute('aria-label', 'Add an effect'); cards.append(add); }
  const foot = h('div', 'mixcap'); let d = tfDest(P, pi); const path = []; while (d >= 0 && d !== TF.SPEAKER && path.length < 6) { path.push(chanName(d)); d = tfDest(P, d); } if (d === TF.SPEAKER) path.push('Speaker');
  foot.innerHTML = `<span>${esc([P.pads[pi].name || padLabel(pi), ...path].join(' › '))}</span>`;
  const row = h('div', 'mixrow'), lw = h('div', 'mixlw'); lw.append(left); row.append(lw, cards); box.append(row, foot);
  requestAnimationFrame(() => { drawMixCards(cards, pi); drawMixLeft(); }); scopeView(left, drawMixLeft); new ResizeObserver(() => { if (left.isConnected) drawMixLeft(); }).observe(left);
  new ResizeObserver(e => box.classList.toggle('short', e[e.length - 1].contentRect.height <= 140)).observe(box); return box;   // too low for all of it: the level and the effects' names
}
function drawMixCards(cards, pi) { if (!cards.isConnected) return; const C = P.chans[pi], acc = engCol(pi);
  cards.querySelectorAll('span[data-short]').forEach(sp => { if (sp.scrollWidth > sp.clientWidth + 1) sp.textContent = sp.dataset.short; });   // a long name gives way to its short one
  cards.querySelectorAll('canvas').forEach(cv => { const f = C.fx[cv._fx]; if (f) drawFxThumb(cv, f, cv.parentNode.classList.contains('cur') ? acc : COL.ink); }); }
// an effect's card: the shape of what it does, as one fine line (its full picture, with grid and words, is one tap away)
const FXT = (() => { const T = FX_TYPES, m = {}; const set = (k, ...ts) => ts.forEach(t => m[t] = k);
  set('eq', T.EQ, T.AIR, T.TAME, T.DEESS); set('sat', T.SAT, T.CLIP, T.TAPE, T.GRIN, T.DIST, T.INFL, T.LIMIT); set('comp', T.COMP, T.MBAND, T.MBD, T.DUCK, T.GATE, T.TRANS);
  set('filt', T.FILTER, T.RESO); set('dly', T.DELAY); set('verb', T.REVERB); set('wave', T.CHORUS, T.HYPER, T.PHASER, T.APAN, T.LFOT, T.FSHIFT, T.RING, T.PITCH, T.DISP, T.VINYL); set('steps', T.CRUSH, T.STEP); set('flat', T.UTIL, T.IMAGER); return m; })();
function drawFxThumb(cv, f, acc) { const { g, W, H } = sndPrep(cv); g.clearRect(0, 0, W, H); if (W < 8 || H < 8) return; const k = FXT[f.type] || 'flat', col = acc, al = acc === COL.ink ? (f.on ? .75 : .35) : 1, pts = [], N = 48, X = u => 2 + u * (W - 4), Y = v => 3 + (1 - v) * (H - 6);
  const curve = fn => { for (let i = 0; i <= N; i++) { const u = i / N; pts.push([X(u), Y(fn(u))]); } sLine(g, pts, col, 1.3, al); };
  if (k === 'sat') { sLine(g, [[X(0), Y(0)], [X(1), Y(1)]], COL.ink, 1, .3, [2, 3]); curve(u => .5 + Math.tanh((u * 2 - 1) * 2.6) * .42); }
  else if (k === 'comp') { sLine(g, [[X(0), Y(0)], [X(1), Y(1)]], COL.ink, 1, .3, [2, 3]); curve(u => u < .55 ? u : .55 + (u - .55) * .3); }
  else if (k === 'eq') curve(u => .5 - .22 * Math.exp(-(((u - .3) / .12) ** 2)) + .2 * Math.exp(-(((u - .75) / .1) ** 2)));
  else if (k === 'filt') curve(u => u < .55 ? .72 + .08 * Math.exp(-(((u - .55) / .05) ** 2)) : Math.max(0, .8 - (u - .55) ** 2 * 6));
  else if (k === 'dly') { for (let i = 0; i < 6; i++) { const x = X(.08 + i * .17), v = Math.pow(.7, i); sLine(g, [[x, Y(0)], [x, Y(v * .9)]], col, 1.3, al); } return; }
  else if (k === 'verb') { sLine(g, [[X(0), Y(0)], [X(.05), Y(.9)]], col, 1.3, al); pts.length = 0; for (let i = 0; i <= N; i++) { const u = .05 + .95 * i / N; pts.push([X(u), Y(.9 * Math.exp(-(u - .05) * 3.4))]); } sLine(g, pts, col, 1.3, al); }
  else if (k === 'wave') curve(u => .5 + .36 * Math.sin(u * Math.PI * 4));
  else if (k === 'steps') curve(u => Math.round((.5 + .4 * Math.sin(u * Math.PI * 2)) * 5) / 5);
  else curve(() => .5);
}
function drawMixLeft() {
  const cv = MIXPIC.cv; if (!cv || !cv.isConnected) return; const pi = MIXPIC.pi, C = P.chans[pi], acc = engCol(pi), { g, W, H } = sndPrep(cv); g.clearRect(0, 0, W, H);
  const vdb = C.vol > 0 ? 20 * Math.log10(tfFaderGain(C.vol)) : -120;
  if (W < 40) {   // a low screen: the level alone, top to bottom, with the fader's mark; the rest is on the knobs
    const y0 = 5, hh = H - 10, Yd = db => y0 + hh * (1 - clamp((db + 48) / 54, 0, 1)), bw = Math.floor((W - 5) / 2);
    for (let k = 0; k < 2; k++) { const x = 2 + k * (bw + 1); g.fillStyle = COL.line; g.fillRect(x, y0, bw, hh); const r = SCOPE.ch === pi ? SCOPE.rms[k] : -120, p = SCOPE.ch === pi ? SCOPE.pk[k] : -120;
      g.fillStyle = COL.ink; g.globalAlpha = .3; g.fillRect(x, Yd(p), bw, y0 + hh - Yd(p)); g.globalAlpha = .8; g.fillRect(x, Yd(r), bw, y0 + hh - Yd(r)); g.globalAlpha = 1; }
    g.fillStyle = acc; g.fillRect(0, Math.round(Yd(vdb)) - 1, W, 2); return; }
  if (H < 90) {   // a short screen (the pixel look): level, pan and the two sends side by side, each named underneath
    const y0 = 5, hh = H - 19, lo = -48, hi = 6, Yd = db => y0 + hh * (1 - clamp((db - lo) / (hi - lo), 0, 1)), ly = H - 4;
    for (let k = 0; k < 2; k++) { const x = 6 + k * 7; g.fillStyle = COL.line; g.fillRect(x, y0, 5, hh); const r = SCOPE.ch === pi ? SCOPE.rms[k] : -120, p = SCOPE.ch === pi ? SCOPE.pk[k] : -120;
      g.fillStyle = COL.ink; g.globalAlpha = .3; g.fillRect(x, Yd(p), 5, y0 + hh - Yd(p)); g.globalAlpha = .8; g.fillRect(x, Yd(r), 5, y0 + hh - Yd(r)); g.globalAlpha = 1; }
    g.fillStyle = acc; g.fillRect(3, Math.round(Yd(vdb)) - 1, 18, 2); vText(g, 'lvl', 3, ly, COL.mute, 'left', 10.5, 400);
    const R = Math.max(7, Math.min(13, (hh - 2) / 2)), px = 42 + R, py = y0 + hh / 2; g.lineWidth = 3; g.beginPath(); g.arc(px, py, R, Math.PI * .75, Math.PI * 2.25); g.strokeStyle = COL.line; g.stroke();
    const a = Math.PI * 1.5 + (C.pan - .5) * Math.PI * 1.5; g.beginPath(); g.arc(px, py, R, Math.min(a, Math.PI * 1.5), Math.max(a, Math.PI * 1.5) + (Math.abs(C.pan - .5) < .01 ? .04 : 0)); g.strokeStyle = acc; g.stroke(); g.lineWidth = 1;
    vText(g, 'pan ' + panFmt(C.pan), 42, ly, COL.mute, 'left', 10.5, 400);
    const sx = Math.max(px + R + 12, 120), sw = W - sx - 6; if (sw > 14) { [['A', C.sa], ['B', C.sb]].forEach(([nm, v], k) => { const sy = y0 + hh * (k ? .72 : .3); vText(g, nm, sx, sy + 4, COL.mute, 'left', 10.5, 400); g.fillStyle = COL.line; g.fillRect(sx + 10, sy, sw - 10, 3); g.fillStyle = acc; g.fillRect(sx + 10, sy, (sw - 10) * clamp(v, 0, 1), 3); }); }
    return; }
  const y0 = 10, hh = H - 30, lo = -48, hi = 6, Yd = db => y0 + hh * (1 - clamp((db - lo) / (hi - lo), 0, 1));
  for (let k = 0; k < 2; k++) { const x = 8 + k * 9; g.fillStyle = isPx() ? COL.line : 'rgba(236,231,220,.08)'; g.fillRect(x, y0, 6, hh); const r = SCOPE.ch === pi ? SCOPE.rms[k] : -120, p = SCOPE.ch === pi ? SCOPE.pk[k] : -120;
    g.fillStyle = COL.ink; g.globalAlpha = .3; g.fillRect(x, Yd(p), 6, y0 + hh - Yd(p)); g.globalAlpha = .8; g.fillRect(x, Yd(r), 6, y0 + hh - Yd(r)); g.globalAlpha = 1; }
  g.fillStyle = acc; g.fillRect(4, Math.round(Yd(vdb)) - 1, 23, 2);
  vText(g, 'level', 4, H - 12, COL.mute, 'left', 10.5, 400);
  const px = Math.min(W - 26, 62), py = y0 + 24, R = Math.min(18, (W - 34) / 2 - 4); if (R > 8) { g.lineWidth = 3; g.beginPath(); g.arc(px, py, R, Math.PI * .75, Math.PI * 2.25); g.strokeStyle = COL.line; g.stroke();
    const a = Math.PI * 1.5 + (C.pan - .5) * Math.PI * 1.5; g.beginPath(); g.arc(px, py, R, Math.min(a, Math.PI * 1.5), Math.max(a, Math.PI * 1.5) + (Math.abs(C.pan - .5) < .01 ? .04 : 0)); g.strokeStyle = acc; g.stroke(); g.lineWidth = 1;
    vText(g, 'pan ' + panFmt(C.pan), px, py + R + 12, COL.mute, 'center', 10.5, 400); }
  [['A', C.sa], ['B', C.sb]].forEach(([nm, v], k) => { const sx = 34, sy = Math.min(y0 + hh * .62, py + R + 38) + k * 18, sw = Math.max(16, W - sx - 20); g.fillStyle = COL.line; g.fillRect(sx + 12, sy, sw, 3); g.fillStyle = COL.ink; g.globalAlpha = .8; g.fillRect(sx + 12, sy, sw * clamp(v, 0, 1), 3); g.globalAlpha = 1; vText(g, nm, sx, sy + 2, COL.mute, 'left', 10.5, 400); });
}

/* ----- the empty pad: the ways to give it a sound, one tap each ----- */
function emptyPadView(pi) { const box = h('div', 'emptypg'), group = (t, cls, ...bs) => { const g = h('div', 'gb' + cls), r = h('div', 'g2'); r.append(...bs); g.append(h('div', 'sec', t), r); box.append(g); };
  group('A sound', '', btn('Browse sounds…', () => openSoundBrowser(pi), 'btn hot'), btn('Import…', () => pickAudio(pi)));
  group('Make one', ' mk', ...PAD_SOURCES.filter(x => x[0] !== 'sample' && x[0] !== 'audio').map(([id, n, d]) => btn(`<b>${n}</b><span>${d}</span>`, () => padSource(pi, id), 'btn srcb')));
  group('From the song', '', btn('Audio track', () => padSource(pi, 'audio')), btn('Bounce scene', () => { UI.pad = pi; bounceScene(); })); return box; }
