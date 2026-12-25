'use strict';
/* Trackfill time-stretching. Stretched audio is rendered when something changes (tempo, mode, settings) and played as a plain
   sample, so quality never costs playback CPU. Modes:
   - Repitch: no render; the engine speeds the sample up or down (pitch moves with it).
   - Clean:   Signalsmith Stretch (MIT), rendered offline in the app; keeps pitch, transparent.
   - Beats:   slices at every hit (or a tempo grid); each slice plays at its own speed and pitch where it now falls.
              Transient Envelope fades each slice; Loop fills the gap when a slice runs out (off, forward, back and forth).
   - Vintage: the old hardware-sampler stretch: fixed windows jumped without phase alignment, crossfaded, with optional grit.
   Beats and Vintage are plain JavaScript here (shared with the tests); Clean needs Web Audio, so it lives in the app. */
const STRETCH_MODES = ['Repitch', 'Clean', 'Beats', 'Vintage'];
const BEATS_PRESERVE = ['Transients', '1/16', '1/8', '1/4'];
const BEATS_LOOP = ['Off', 'Forward', 'Back and forth'];
function stretchDefaults() { return { speed: 1, env: 100, loop: 'Off', preserve: 'Transients', sens: .5, win: 40, grit: 0 }; }
function stretchNormalize(w) { const d = stretchDefaults(); if (!w || typeof w !== 'object') return d; const n = (v, a, b, def) => typeof v === 'number' && v === v ? Math.max(a, Math.min(b, v)) : def;
  return { speed: n(w.speed, .25, 4, 1), env: n(w.env, 0, 100, 100), loop: BEATS_LOOP.includes(w.loop) ? w.loop : 'Off', preserve: BEATS_PRESERVE.includes(w.preserve) ? w.preserve : 'Transients',
    sens: n(w.sens, 0, 1, .5), win: n(w.win, 10, 120, 40), grit: n(w.grit, 0, 1, 0) }; }
// how much longer the result is than the source (2 = twice as long), and the transpose to bake in
function stretchRatio(pad, bpm) { return pad.tempo > 0 ? pad.tempo / bpm : 1 / ((pad.wp && pad.wp.speed) || 1); }
function stretchTranspose(pad) { return (pad.pitch || 0) + (pad.fine || 0) / 100; }
function toFloat(s) { const n = s.frames, ch = s.ch, L = new Float32Array(n), R = new Float32Array(n);
  for (let i = 0; i < n; i++) { L[i] = s.data[i * ch] / 32768; R[i] = s.data[i * ch + (ch === 2 ? 1 : 0)] / 32768; } return [L, R]; }
const readLin = (A, x) => { const i = Math.floor(x), f = x - i; if (i < 0 || i >= A.length) return 0; return A[i] + ((i + 1 < A.length ? A[i + 1] : 0) - A[i]) * f; };

/* ---------- finding a loop's tempo ----------
   The hits are read off the sound (4 ms frames in five bands, each against the frames just before it), then tempos are tried against them:
   how likely are hits at these times if they were played on beats, eighths and sixteenths (straight, swung or in threes) of this tempo, against
   hits anywhere? A loop cut to length is a whole number of beats, so those few tempos get a head start; one with silence round it (an mp3's
   padding) needs the full search. Either has to beat chance by a wide margin, so one-shots, pads and voices come back as null. */
function loopHits(s, start = 0, end = 1) {
  const { data, ch, sr } = s, a = Math.floor(start * s.frames), b = Math.floor(end * s.frames), hop = Math.max(32, Math.round(sr * .004)), nF = Math.floor((b - a) / hop); if (nF < 50) return [];
  const B = 5, E = Array.from({ length: B }, () => new Float64Array(nF + 1)), kf = f => 1 - Math.exp(-2 * Math.PI * f / sr), ka = kf(120), kb = kf(400), kc = kf(1200), kd = kf(4000); let la = 0, lb = 0, lc = 0, ld = 0;
  for (let k = 0, i = a; k < nF; k++) { let e0 = 0, e1 = 0, e2 = 0, e3 = 0, e4 = 0;
    for (const e = i + hop; i < e; i++) { const x = (ch === 2 ? (data[i * 2] + data[i * 2 + 1]) * .5 : data[i]) / 32768; la += (x - la) * ka; lb += (x - lb) * kb; lc += (x - lc) * kc; ld += (x - ld) * kd; const p = lb - la, q = lc - lb, r = ld - lc, h = x - ld; e0 += la * la; e1 += p * p; e2 += q * q; e3 += r * r; e4 += h * h; }
    E[0][k] = e0; E[1][k] = e1; E[2][k] = e2; E[3][k] = e3; E[4][k] = e4; }
  for (const [q, w] of [[0, 5], [1, 4], [2, 2]]) { const x = E[q], y = Float64Array.from(x); for (let k = 0; k < nF; k++) { let m = 0; for (let j = 0; j < w; j++) m += y[Math.min(nF - 1, k + j)]; x[k] = m / w; } x[nF] = x[nF - 1]; }   // the low bands over a whole cycle or more, or every cycle would look like a hit
  const pk = E.map(x => x.reduce((m, v) => v > m ? v : m, 0)), all = Math.max(...pk); if (!(all > 1e-7 * hop)) return [];
  const o = new Float64Array(nF), eps = pk.map(p => Math.max(p * .01, all * 1e-4));   // a hit stands out from the loudest of the last 50 ms, so a beating chord or a tremolo is not a row of hits
  for (let q = 0; q < B; q++) { const x = E[q], ep = eps[q]; for (let k = 0; k < nF; k++) { let m = 0, mx = 0; for (let j = Math.max(0, k - 12); j < k; j++) { if (x[j] > mx) mx = x[j]; if (j >= k - 5) m += x[j]; } o[k] += Math.min(3, Math.max(0, Math.log(((x[k] + x[k + 1]) / 2 + ep) / (Math.max(m / 5, mx * .7) + ep)))); } }
  const top = Array.from(o).sort((x, y) => y - x)[Math.floor(nF * .008)], thr = Math.max(.9, top * .25), gap = Math.round(.045 * sr / hop), out = []; if (top < 2.4) return [];   // nothing in it that anyone would call a hit
  for (let k = 0; k < nF; k++) { if (o[k] < thr) continue; let best = true; for (let j = Math.max(0, k - gap); j <= Math.min(nF - 1, k + gap); j++) if (o[j] > o[k] || (o[j] === o[k] && j < k)) { best = false; break; } if (!best) continue;
    const p = k > 0 && k < nF - 1 ? (o[k - 1] - o[k + 1]) / (2 * (o[k - 1] - 2 * o[k] + o[k + 1]) || 1) : 0; out.push([(k + Math.max(-.5, Math.min(.5, p))) * hop / sr, Math.min(1, Math.sqrt(o[k] / top))]); }
  // how much of each hit is left just before the next one: near nothing in drums, most of it in chords and voices
  const tot = k => { let e = 0; for (let q = 0; q < B; q++) e += E[q][Math.min(nF, k)]; return e; }, left = [];
  for (let i = 0; i + 1 < out.length; i++) { const k0 = Math.round(out[i][0] * sr / hop), k1 = Math.round(out[i + 1][0] * sr / hop), q = Math.max(1, (k1 - k0) >> 2); let x = 0, y = 0; for (let j = 0; j < q; j++) { x += tot(k0 + j); y += tot(Math.max(k0, k1 - 2 - j)); } if (x > 0) left.push(y / x); }
  left.sort((x, y) => x - y); out.left = left.length ? left[left.length >> 1] : 1; return out; }
// where hits fall inside a beat, as [place, share], each kind with what it costs: beats, eighths, sixteenths straight or swung (as swing per cent), and threes, which are rarer
const BEAT_FEEL = [[0, [[0, .92]]], [0, [[0, .5], [.5, .42]]], [0, [0, .25, .5, .75].map(x => [x, .23])], ...[50, 54, 58, 62, 66.7].map((s, i) => [i ? .7 : 0, [[0, .38], [.5, .28], [s / 200, .13], [.5 + s / 200, .13]]]), [2, [[0, .42], [1 / 3, .25], [2 / 3, .25]]]];
function loopTempo(s, song = 120, start = 0, end = 1) {
  const dur = (end - start) * s.frames / s.sr; if (!(dur >= .8 && dur <= 60)) return null;
  const H = loopHits(s, start, end), n = H.length; if (n < 4 || H[n - 1][0] - H[0][0] < dur * .3) return null;
  // the odds of the hits at a tempo and first beat: a tight and a loose spread round every place, and a few strays
  const S1 = .006, S2 = .018, SQ = 1 / Math.sqrt(2 * Math.PI), odds = (bpm, t0, feel) => { const b = bpm / 60, i1 = 1 / (S1 * b), i2 = 1 / (S2 * b); let L = 0, on = 0, nOn = 0, off = 0, nOff = 0; for (const [t, w] of H) { let x = (t - t0) * b; x -= Math.floor(x); if (Math.min(x, 1 - x) < .02 * b) { on += w; nOn++; } else { off += w; nOff++; } let p = .08; for (const [q, m] of feel) { let d = Math.abs(x - q); if (d > .5) d = 1 - d; p += m * SQ * (.6 * i1 * Math.exp(-.5 * d * d * i1 * i1) + .4 * i2 * Math.exp(-.5 * d * d * i2 * i2)); } L += w * Math.log(p); } return L + (nOn > 2 && nOff > 2 ? 9 * (on / nOn - off / nOff) : 0); };   // the strong hits tend to fall on the beats
  let cut = null, best = null; const put = (L, bpm, t0, feel) => { if (!best || L > best.L) best = { L, bpm, t0, feel }; };
  for (const beats of [1, 2, 4, 8, 16, 32, 64, 3, 6, 12, 24, 48]) { const bpm = beats * 60 / dur; if (bpm < 60 || bpm > 200) continue; for (const [c, feel] of BEAT_FEEL) for (const t0 of [-.004, .004]) put(odds(bpm, t0, feel) - (beats % 3 ? 0 : 3) - c, bpm, t0, feel); } cut = best; best = null;
  // the full search: the rates the hits repeat at first (whatever they are counted as), then each as eighths, sixteenths or threes from every line
  const span = H[n - 1][0] - H[0][0], sw = H.reduce((a, x) => a + x[1], 0), at = f => { let c = 0, q = 0; for (const [t, w] of H) { const x = 2 * Math.PI * t * f; c += w * Math.cos(x); q += w * Math.sin(x); } return [Math.hypot(c, q) / sw, Math.atan2(q, c) / (2 * Math.PI * f)]; };
  const R = [], st = .12 / Math.max(1, span); for (let f = 2; f < 16; f += st) R.push([f, at(f)[0]]);
  const tops = R.filter((x, i) => i && i < R.length - 1 && x[1] >= R[i - 1][1] && x[1] > R[i + 1][1]).sort((x, y) => y[1] - x[1]).slice(0, 10), cost = 1.5 + Math.log(Math.max(4, span * 4));
  for (const [f] of tops) { const ph = at(f)[1]; for (const u of [1, 2, 3, 4, 6]) { const bpm = f * 60 / u; if (bpm < 60 || bpm > 200) continue; for (let k = 0; k < u; k++) for (const [c, feel] of BEAT_FEEL) put(odds(bpm, ph + k / f, feel) - cost - c, bpm, ph + k / f, feel); } }
  let exact = !!cut; if (!best) { if (!cut) return null; best = cut; } let { L, bpm, t0, feel } = best;
  if (best !== cut) { for (let d = bpm * .01, e = .008; e > .0004; d /= 1.6, e /= 1.6) for (const [x, y] of [[d, 0], [-d, 0], [0, e], [0, -e], [d, e], [-d, -e], [d, -e], [-d, e]]) { const q = odds(bpm + x, t0 + y, feel) - cost; if (q > L) { L = q; bpm += x; t0 += y; } }
    const near = Math.round(bpm); if (Math.abs(near - bpm) / bpm * span < .012) bpm = near;   // tempos are nearly always whole numbers
    if (cut && L < cut.L + 3) { L = cut.L; bpm = cut.bpm; } else exact = false; }
  if (L < 5 + n * .12) return null;
  const out = { bpm: Math.round(tempoNear(bpm, song) * 100) / 100, beats: H.left < .22, start, end };
  if (!exact) {   // silence before the first beat, and what is over after the last whole bar, are left out: it starts on the beat and goes round in time
    const { data, ch, sr } = s, a = Math.floor(start * s.frames), b = Math.floor(end * s.frames), amp = i => Math.max(Math.abs(data[i * ch]), Math.abs(data[i * ch + ch - 1])); let pk = 0; for (let i = a; i < b; i++) { const v = amp(i); if (v > pk) pk = v; }
    let i0 = a; while (i0 < b && amp(i0) < pk * .02) i0++; const lead = (i0 - a) / sr, beat = 60 / bpm, off = ((lead - t0) / beat % 1 + 1.5) % 1 - .5, on = lead < .004 || (lead < .25 && Math.abs(off * beat) < .025); if (on) { const from = Math.max(0, lead - .001), len = Math.floor((dur - from + .012) / beat / 4) * 4 * beat, i1 = a + Math.round((from + len) * sr);
      if (lead >= .004) out.start = start + from / (s.frames / sr);
      if (len > 0 && i1 < b) { let tail = 0; for (let i = i1; i < b; i++) { const v = amp(i); if (v > tail) tail = v; } if (tail < pk * .1 || (b - i1) / sr < beat * .3) out.end = Math.min(end, i1 / s.frames); } } }
  return out; }
// the same loop counted at half or double time, whichever is nearer the song's tempo; between two about as near, the one that is a usual tempo
function tempoNear(bpm, song) { let best = bpm, bd = 1e9; for (const k of [.25, .5, 1, 2, 4]) { const b = bpm * k; if (b < 50 || b > 220) continue; const d = Math.abs(Math.log2(b / song)) + (b < 72 || b > 180 ? .12 : 0); if (d < bd - 1e-9) { bd = d; best = b; } } return best; }

/* ---------- Beats ---------- */
// pts: slice starts as fractions of the sound (from transient detection or a tempo grid)
function beatsPoints(s, pad, wp) {
  if (wp.preserve !== 'Transients' && pad.tempo > 0) { const beats = { '1/16': .25, '1/8': .5, '1/4': 1 }[wp.preserve], step = beats * 60 / pad.tempo * s.sr, out = [];
    for (let x = 0; x < s.frames; x += step) out.push(x / s.frames); return out; }
  const pts = (typeof chopTransients === 'function' ? chopTransients : require('./model.js').chopTransients)(s, 0, 1, wp.sens, 256);
  return pts.length ? pts : [0];
}
function renderBeats(s, pad, ratio, semis, wp) {
  const [L, R] = toFloat(s), n = s.frames, N = Math.max(1, Math.round(n * ratio)), oL = new Float32Array(N), oR = new Float32Array(N), r = Math.pow(2, semis / 12), sr = s.sr;
  const pts = beatsPoints(s, pad, wp).map(p => Math.round(p * n)).filter((v, i, a) => i === 0 || v > a[i - 1]); if (pts[0] !== 0) pts.unshift(0);
  const fin = Math.round(sr * .0005), fout = Math.round(sr * .003), env = wp.env / 100, loop = wp.loop;
  for (let k = 0; k < pts.length; k++) {
    const a = pts[k], b = k + 1 < pts.length ? pts[k + 1] : n, oa = Math.round(a * ratio), olen = Math.max(1, Math.round((k + 1 < pts.length ? pts[k + 1] * ratio : N) - oa)), avail = (b - a) / r;
    const tau = env >= 1 ? 0 : olen * (.015 + env * env * 1.2), la = a + (b - a) * .5, lb = b;   // the loop region: the second half of the slice
    for (let j = 0; j < olen && oa + j < N; j++) {
      let x = a + j * r, g = 1;
      if (j >= avail) { if (loop === 'Off') break;
        const span = Math.max(8, lb - la), over = (x - lb) % (loop === 'Forward' ? span : 2 * span);
        x = loop === 'Forward' ? la + over : (over < span ? lb - over : la + (over - span)); }
      if (k > 0 && j < fin) g *= j / fin;                                                // tiny fade-in: no click at the cut
      const toEnd = Math.min(olen - j, loop === 'Off' ? avail - j : 1e9); if (toEnd < fout) g *= Math.max(0, toEnd) / fout;   // and out
      if (tau) g *= Math.exp(-j / tau);                                                  // Transient Envelope
      oL[oa + j] += readLin(L, x) * g; oR[oa + j] += readLin(R, x) * g; } }
  return { L: oL, R: oR, sr };
}

/* ---------- Vintage (old sampler) ---------- */
function renderVintage(s, ratio, semis, wp) {
  const [L, R] = toFloat(s), n = s.frames, sr = s.sr, N = Math.max(1, Math.round(n * ratio)), oL = new Float32Array(N), oR = new Float32Array(N), r = Math.pow(2, semis / 12);
  const W = Math.max(64, Math.round(wp.win / 1000 * sr)), C = Math.max(48, Math.round(W * .12));
  for (let o = 0, g = 0; o < N; o += W, g++) { const src = o / ratio;   // each window restarts where the time map says, phase be damned: that's the sound
    for (let j = 0; j < W + C && o + j < N; j++) { let w = 1; if (g > 0 && j < C) w = j / C; if (j >= W) w = 1 - (j - W) / C;
      const x = src + j * r; if (x >= n) break; oL[o + j] += readLin(L, x) * w; oR[o + j] += readLin(R, x) * w; } }
  if (wp.grit > .01) { const hold = 1 + Math.round(wp.grit * 2), q = Math.pow(2, 15 - wp.grit * 5);   // down to ~10 bits and a third of the rate
    let hl = 0, hr = 0; for (let i = 0; i < N; i++) { if (i % hold === 0) { hl = Math.round(oL[i] * q) / q; hr = Math.round(oR[i] * q) / q; } oL[i] = hl; oR[i] = hr; } }
  return { L: oL, R: oR, sr };
}
if (typeof module !== 'undefined') module.exports = { STRETCH_MODES, BEATS_PRESERVE, BEATS_LOOP, stretchDefaults, stretchNormalize, stretchRatio, stretchTranspose, renderBeats, renderVintage, beatsPoints, loopHits, loopTempo, tempoNear };
