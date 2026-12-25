/* ---------- where every control sits, on every device (2026-12-24) ----------
   One table per kind of page, one string per row, so a device's faceplate can be read here at a glance. The rules they follow:
   1. left to right is what the screen shows: low to high, attack to release, start to end;
   2. the controls of one band stand in one column, under that band;
   3. the main amount comes first, then what shapes it, then its tone (low cut before high cut), then Output, and Mix is always the last one;
   4. controls that belong together carry one name over them; a device of one idea needs none;
   5. a name is the whole word wherever it fits, else the short form in PNL_SHORT. It is never cut.
   'Threshold, Ratio' names the controls. '[Low] Low gain=Gain' puts "Low" over them and prints "Gain" (Gain/G: the shorter one where the first does not fit).
   '-' leaves a column empty, '~' half of one, a number in front fixes how many columns every row has (so bands line up from row to row), and 'keys:' are the
   keys along the bottom. '@time' and the like are made by the page. The engine, automation and saved songs keep their own order: this is only where things sit. */
const PNL_LFO = '[LFO] LFO rate=Rate, LFO sync=Sync, LFO depth=Depth | Envelope, Mix';
const PNL_FX = {
  '0:1': [5, '[Low] Low boost=Boost, Low atten=Atten | [High] High boost=Boost, Bandwidth=Bandwidth/Width, High atten=Atten', '~, Low freq=Freq, ~, High freq=Freq, -, Atten freq=Freq', '-, -, Tube, Output, Mix'],
  '0:2': [5, '[Low] Low gain=Gain | [Mid] Mid gain=Gain | [High] High gain=Gain | -, Color', 'Low freq=Freq, Mid freq=Freq, High freq=Freq, -, Output', 'Low shape=Shape, -, High shape=Shape, Filter, Mix'],
  '0:3': [5, '[LF] LF gain=Gain | [LMF] LMF gain=Gain | [HMF] HMF gain=Gain | [HF] HF gain=Gain | -', 'LF freq=Freq, LMF freq=Freq, HMF freq=Freq, HF freq=Freq, Output', 'HPF, LMF Q=Q, HMF Q=Q, -, Mix'],
  '1:0': ['Threshold, Ratio, Attack, Release', 'Knee, Key HPF, Makeup, Mix'],
  '1:1': ['Peak reduction, Emphasis, Tube', 'Mode, Makeup, Mix'],
  '1:2': ['Input, Attack, Release', 'Ratio, Output, Mix'],
  '1:3': ['Threshold, Ratio, Attack, Release', 'Key HPF, Makeup, Mix'],
  '2:0': ['Cutoff, Resonance, Drive', 'Type, Slope, Mix'],
  '2:1': ['Cutoff, Resonance, Type, Drive, Bass', PNL_LFO, 'keys: @lfo'],
  '2:2': ['Cutoff, Resonance, Squelch, Drive', PNL_LFO, 'keys: @lfo'],
  '2:3': ['Cutoff, Resonance, Type, Drive', PNL_LFO, 'keys: @lfo'],
  '2:4': ['Cutoff, Resonance, Morph, Drive', PNL_LFO, 'keys: @lfo'],
  '2:5': ['Vowel, Shift, Resonance, Drive', PNL_LFO, 'keys: @lfo'],
  '2:6': ['Frequency, Feedback, Damping', PNL_LFO, 'keys: @lfo'],
  '3:0': ['Drive, Type, Auto gain', 'Tone, Output, Mix'],
  3: ['Drive, Punish, Auto gain', 'Low cut, Tone, High cut, Output, Mix'],
  '4:0': ['@time, Sync, Feedback', 'Low cut, High cut, Ping-pong, Mix'],
  4: ['@time, Sync, Feedback', 'Drive, Wow, Flutter, Age', 'Low cut, High cut, Ping-pong, Mix'],
  '5:0': ['Predelay, Size, Decay', 'Low cut, Damping, Width, Mix'],
  '5:1': ['Predelay, Size, Decay, Mod', '[Low] Bass xover=Below, Bass mult=Decay | [High] High xover=Above, High mult=Decay', '[Early] Early size=Size, Depth | High cut, Mix'],
  '5:2': ['Predelay, Size, Decay, Mod', 'Low cut, High cut, Damping, Width, Mix'],
  '5:3': ['Predelay, Attack, Size, Decay', 'Era | [Movement] Mod rate=Rate, Mod depth=Depth', 'Low cut, Bass mult, High cut, Mix'],
  '5:4': ['Predelay, Size, Decay, Gravity, Freeze', '[Movement] Mod rate=Rate, Mod depth=Depth | Low cut, High cut, Mix'],
  6: ['Depth, Attack, Hold, Release, Curve', '@thr, Lookahead, Band, Split, Mix', 'keys: Trigger, @src'],
  7: ['Gain, Pan, Width, Bass mono'],
  '8:0': ['Rate, Depth, Delay, Feedback, Mix'],
  '8:3': ['Rate, Depth, Manual', 'Feedback, Stereo, Mix'],
  8: ['Mode, Mix'],
  '9:0': ['Drive, Softness, Ceiling, Mix'],
  9: ['Drive, Knee, Ceiling, Mix'],
  '10:0': ['Bits, Downsample, Mix'],
  '10:1': ['Drive, Filter, Resonance, Mix'],
  '10:2': ['Amount, Tone, Noise, Compress, Mix'],
  11: ['Attack, Sustain, Output, Mix'],
  '12:0': ['Rate, Depth, Center, Feedback, Mix'],
  '12:1': ['Rate, Voice, Mix'],
  13: ['Input, Lookahead, Release, True peak, Ceiling'],
  '14:0': ['[Above] Threshold, Ratio | [Below] Below thr=Threshold, Below ratio=Ratio', 'Attack, Release | [Splits] Low split=Low, High split=High', '[Gain] Low gain=Low, Mid gain=Mid, High gain=High | Output'],
  '14:1': ['Depth, Time, Upward, Downward', '[Splits] Low split=Low, High split=High | Input', '[Gain] Low gain=Low, Mid gain=Mid, High gain=High | Output'],
  15: ['Drive, Hiss, Bump, Tone', 'Wow, Flutter, Output, Mix'],
  16: ['Threshold, Hysteresis, Range', 'Attack, Hold, Release, Mix', 'keys: @key'],
  17: ['Amount, Frequency, Pinch, Mix'],
  18: ['@rate, Sync, Depth', 'Shape, Phase, Mix'],
  19: ['@rate, Sync, Depth, Filter', 'Smooth, Phase, Stereo, Mix', 'keys: @shape'],
  20: ['Crackle, Noise, Wear, Wow', '[Turntable] Stop, Stop time, Start time | Mix'],
  21: ['Steps, Repeat, Filter', 'Stop time, Smooth, Mix', 'keys: @pattern'],
  22: ['Amount, Auto, Tone, Mix'],
  23: ['Drive, @char', 'Low cut, Tone, Output, Mix'],
  24: ['Input, Effect, Curve', 'Bands, Clip 0 dB, Output, Mix'],
  25: ['Notes, Octave, Range, Arp', 'Decay, Bright, Motion, Mix'],
  '26:0': ['Pitch, Formant, Drive, Output, Mix'],
  '26:1': ['Note, Octave, Formant, Output, Mix'],
  '26:2': ['Down, Dry, Up, Formant, Mix'],
  27: ['Shift, Feedback, Stereo, Mix'],
  28: ['Frequency, Shape, Amount, Stereo, Mix'],
  29: [4, '[Width] Low width=Low, Low-mid width=Low-mid, High-mid width=High-mid, High width=High', '~ | [Split at] Low split=Low, Mid split=Mid, High split=High', '~, Stereoize, Output, Mix'],
  30: ['Frequency, Threshold, Range', 'Mode, Listen, Mix'],
  32: ['Mid air, Link, High air, Trim, Mix'],
  33: ['Depth, Threshold, Sharpness, Attack, Release', '[Focus] Focus low=Low, Focus high=High | Mode, Listen, Mix'],
  34: ['Voices, Detune, Rate, Spread', 'Low cut | [Dimension] Dimension=Amount, Size | Mix'] };
// the pages that show one band at a time: the picked band's controls, then what belongs to the whole
const PNL_EQ5 = [['Low freq', 'Low gain', ''], ['Low-mid freq', 'Low-mid gain', 'Low-mid Q'], ['Mid freq', 'Mid gain', 'Mid Q'], ['High-mid freq', 'High-mid gain', 'High-mid Q'], ['High freq', 'High gain', '']];
const pnlEq5 = k => { const [f, g, q] = PNL_EQ5[k]; return [4, `${f}=Freq, ${g}=Gain, ${q ? q + '=Q' : '-'}, Output`, 'Low cut, -, High cut, Mix']; };
const pnlMbd = k => { const all = '[All bands] Time, Output, Mix'; if (k === 3) return ['[Split at] Low split=Low, High split=High | [Bands] Low band=Low, High band=High', 'Knee, Detect, Solo', all, 'keys: @mbpreset'];
  const B = MBD_TABS[k]; return [`[Below] ${B} below=Threshold, ${B} below ratio=Ratio | [Above] ${B} above=Threshold, ${B} above ratio=Ratio`, `${B} attack=Attack, ${B} release=Release, ${B} input=Input, ${B} gain=Gain`, all, 'keys: @mbpreset']; };
function pnlFx(f) { const t = f.type, m = f.mode | 0; if (t === FX_TYPES.MBD) return pnlMbd(UI.mbBand == null ? 1 : UI.mbBand); if (t === 0 && !m) return pnlEq5(clamp(UI.eqBand | 0, 0, 4)); return PNL_FX[t + ':' + m] || PNL_FX[t] || []; }

// the synths' pages, by tab
const PNL_SYN = {
  o1: ['o1w, o1p, #ph:o1, dri', 'o1o, o1s, o1f, o1l'], o2: ['o2w, o2p, #ph:o2, o2m', 'o2o, o2s, o2f, o2l'], o3: ['o3w, o3p, #ph:o3, o3r', 'o3o, o3s, o3f, o3l'],
  wa: ['wap, waw, wax=Amount, #ph:wa', 'wao, was, waf, wal'], wb: ['wbp, wbw, wbx=Amount, #ph:wb', 'wbo, wbs, wbf, wbl'],
  fa: ['alg, fmd, ffb, #vel:fmd', '[Level] f1l=Op 1, f2l=Op 2, f3l=Op 3, f4l=Op 4'],
  sb: ['[Sub] sbw, sbo, sbf=Filter | [Noise] nzt, nzh', 'spl, spn, sbl | nzf=Filter, nzl=Level'], nz: ['nzn, nzb, nzo, nzk', 'nzd, nzt, nzh, nzl'],
  fl: ['cut, res, drv, flt', 'fen, key, shp, fbk'],
  ea: ['aa, ad, as, ar', 'ac, ak, ay@, am'], e2: ['2a, 2d, 2s, 2r', '2c, 2k, 2y@, 2m'], e3: ['3a, 3d, 3s, 3r', '3c, 3k, 3y@, 3m'],
  mc: ['m1, m2', 'm3, m4'],
  vo: ['uni, det, spr, #voices', 'pit, #glide, vel, gan'], sv: ['pit, #bendr, #glide, #voices', 'sup, vel, gan, #follow'],
  in: ['#ins, ien, ist, ilo', 'ioc, ise, ivt, iwd'],
  su: ['suo, sus, sup, sto', '[Drive] sdr=Amount, sdm=Mode, sxo=Above | sul'], sh: ['sh2, sh3, sh4, sh5', 'sho, sht, shw, shm'],
  s8: ['[Pitch drop] spa=Amount, spt=Time, spc=Curve, #vel:spa=Velocity', '[Click] ckl=Amount, ckt=Tone | #glide, #bendr'],
  gc: ['gpo, gsp, gsz, gde', 'gps, gst, gsh, gsc'], gm: ['gmo, gtv, gtf, gtl', 'gpn, gkt, grv, gzr'],
  xs: ['xsm, xs@, xpl, xtt', '#xshape, xtb, #xkind, #xshuf'], xn: ['xnk, xnf, xbf, xbt', 'xbq, xnc, xjt, xnl'], xo: ['xwv, xch, xpf, xpt', 'xus, xgt, xtf, xol'], xk: ['#xsrc, xsk, xsa, xsb', 'xsv, xsq, xsf, xsl'],
  xm: ['xmo, xmr, xru, xma', 'xmf, xpu, xpn'], xh: ['xht, xhn, xhd', 'xhw, xhl'],
  xz: ['xsz, xsp, xdr, xgr', 'pit, #poly, vel, gan'] };
function pnlSyn(tab) { let m = /^l(\d)$/.exec(tab);
  if (m) { const k = m[1]; return [`l${k}@, l${k}y, l${k}m, #ldep:${k}`, `l${k}p, l${k}o, #snap, #shape`]; }
  m = /^f(\d)$/.exec(tab); if (m) { const f = 'f' + m[1]; return SYN_ST.opv ? [`${f}a, ${f}d, ${f}s, ${f}r`, `${f}x, ${f}z, #vel:${f}l, ${f}l`] : [`${f}c, ${f}f, ${f}w, #ph:${f}`, `${f}m, ${f}t, ${f}q, ${f}l`]; }
  return PNL_SYN[tab] || []; }

// the sampler, a chopped sound, an audio track, the drums and the channel page
const PNL_SND = {
  sample: ['start, fin, fout, end', 'pitch, fine, gain, norm'], sampleLoop: ['start, fin, loopS, end', 'pitch, fine, gain, norm'],
  amp: ['atk, hold, dec, sus', 'rel, poly, glide, choke'], ampLoop: ['atk, dec, sus, rel', 'poly, glide, xf, choke'], filter: ['[Filter] cut, res', '[Envelope] fenv=Amount, fdec=Decay'],
  chop: ['amt, a=Start, b=End', 'cp=Pitch, cl=Level, cn=Pan, cr=Reverse'], chopNot: ['start, end', 'tempo, stretch'],
  clip: ['clip, g, rev', 'so, fi, fo, d'], stretch: ['wm, bpm', 'keys: speed'],
  mix: ['0, 1, 2, 3', 'keys: out, frz'], drumEnv: ['atk, hold, dec, sus', 'rel, mode, voice, choke'],
  kick: ['tune, punch, click, @mach', 'decay, tone, drive, @opt'], snare: ['tune, body, wires, @mach', 'decay, tone, drive, @opt'], clap: ['spread, snap, room, @mach', 'decay, tone, drive, @opt'], hats: ['pitch, metal, width, @mach', 'decay, tone, drive, @opt'], perc: ['tune, snap, bend, @mach', 'decay, tone, drive, @opt'],
  body: ['drop, dropT, drift, @mach', 'atk, hold, dec, @opt'], atk: ['click, ctone, clen, @mach', 'wave, over, ring, @opt'], noise: ['nlc, nhc, nlvl, @mach', 'natk, ndec, tail, @opt'], layer: ['lvl, pit, flt, @mach', 'st, len, kt, @opt'] };
// the mixer's EQ and Comp pages, by the engine's type ('1.0': the effects list's own Compressor), by the number each setting has there; one with two positions is a
// switch, in the row over the knobs (PNL_CON_SW). All stand on one frame of two rows, so a console's screen and rows keep their places between its two pages.
const PNL_CON = {
  0: ['[Low] 1=Gain | [Lo-mid] 11=Gain, 13=Q | [Hi-mid] 16=Q, 14=Gain | [High] 6=Gain', '2=Freq, 12=Freq | [Filters] 0=HPF, 8=LPF | 15=Freq, 7=Freq'],
  40: ['[LF] 11=Gain | [LMF] 8=Gain, 10=Q | [HMF] 7=Q, 5=Gain | [HF] 2=Gain', '12=Freq, 9=Freq | [Filters] 0=HPF, 1=LPF | 6=Freq, 3=Freq'],
  42: ['[LF] 6=Gain | [MF] 4=Gain | [HF] 1=Gain', '5=Freq, 3=Freq, 0=Freq'],
  43: ['0 | [LF] 2=Gain | [Mid] 4=Gain | [HF] 6=Gain', '-, 1=Freq, 3=Freq, -'],
  46: ['[Low 80 Hz] 3=Gain | [Mid] 1=Gain | [High 12 kHz] 0=Gain', '-, 2=Freq, -'],
  '1.0': ['0, 1, 2, 3', '4, 7, 5, 6'], 1: ['0, 1, 2, 3', '6, 4, 5'], 44: ['0, 1, 2, 3', '4, 5, 7, 8'], 45: ['0, 1, 3', '[Limiter] 6=Level, 8=Recovery | 4, 9'],
  47: ['0, 1, 2, 3', '[Gate] 5=Level, 6=Rate | 4, 7'] };
const PNL_CON_M3 = { 0: ['1,11,14,6', '2,12,15,7', '0,13,16,8'], 40: ['11,8,5,2', '12,9,6,3', '0,10,7,1'] };   // with little room (the d-pad open), the six-wide ones: a band to a column, its filter or Q last
const PNL_CON_SW = { 40: [13, 4, 14], 42: [7, 2, 8], 43: [5], 44: [6], 45: [2, 5, 7], 46: [4], 47: [8, 9] };
const conRows = f => { const k = f.type === 1 && (f.mode | 0) !== 3 ? '1.0' : f.type, rows = PNL_CON[k], sw = PNL_CON_SW[k] || []; return { rows, sw, m3: PNL_CON_M3[k], ids: rows.flatMap(r => pnlRow(r).cells.map(c => +c.id)).concat(sw) }; };   // ids: every setting the page has

const PNL_SHORT = { Threshold: 'Thresh', Resonance: 'Reso', Frequency: 'Freq', 'Peak reduction': 'Reduction', Emphasis: 'Emph', Lookahead: 'Look', Hysteresis: 'Hyst', Sharpness: 'Sharp', Downsample: 'Rate', 'Pitch spread': 'Pitch ±', 'Size spread': 'Size ±', 'Tempo lock': 'Lock',
  'Sub drive': 'Drive', 'Split below': 'Below', 'Body oct': 'B oct', 'High-pass': 'HPF', 'Low-pass': 'LPF', Recovery: 'Recov', 'Drop time': 'D time', 'Drop curve': 'D curve', 'Click tone': 'Tone', 'Click length': 'Length', 'Vel → depth': 'Vel', 'Vel → level': 'Vel', 'Vel → tone': 'Vel', 'Att curve': 'A curve',
  'Key track': 'Key', 'Bend range': 'Range', 'Pitch bend': 'Bend', 'Slice start': 'Start', 'Slice end': 'End', 'Loop start': 'Loop', 'Stop time': 'Stop', 'Start time': 'Start', Stereoize: 'Stereo', 'Auto gain': 'Auto', 'True peak': 'TP', 'Ping-pong': 'P-pong',
  Asymmetry: 'Asym', Resolution: 'Res', Algorithm: 'Algo', Overtones: 'Over', Sensitivity: 'Sens', Crossover: 'Above', 'Drive mode': 'Mode', Velocity: 'Vel', Feedback: 'Fdbk', Division: 'Div', 'Bass mult': 'Bass', 'High cut': 'Hi cut', 'Low cut': 'Lo cut', 'High-mid': 'Hi-mid', 'Low-mid': 'Lo-mid',
  Compress: 'Comp', Envelope: 'Env', 'Fade out': 'Out', 'Fade in': 'In', 'Key HPF': 'HPF', Softness: 'Soft', Predelay: 'Pre', Damping: 'Damp', Dimension: 'Dim', 'Odd / even': 'Odd/even' };

// a row's text read once: what stands where (in columns), and the names over them
const PNL_MEMO = new Map();
function pnlRow(src) { let r = PNL_MEMO.get(src); if (r) return r; const cells = [], groups = []; let at = 0;
  for (const part of src.split('|')) { const m = /^\s*(?:\[([^\]]+)\])?\s*(.*)$/.exec(part), a = at, c0 = cells.length;
    for (const x of m[2].split(',')) { const [id, ab] = x.trim().split('='); if (id === '~') { at += .5; continue; } if (id !== '-') cells.push({ id, ab, at }); at++; }
    if (m[1]) groups.push({ t: m[1], a, n: at - a, c0, c1: cells.length }); }
  r = { cells, groups, n: at }; PNL_MEMO.set(src, r); return r; }
/* the controls onto the faceplate. L: a device's rows; make(id) gives the control for a name (null: this one is not there now, and its row closes up).
   Every row of a device has the same pitch, a shorter row sits in the middle, and a group's name stands over its own columns. Returns the keys for the bottom row.
   fr: an instrument's page. All of an instrument's pages stand on one frame (css: [data-fr]), so its screen keeps its size and its rows keep their places from tab to
   tab: two rows of knobs, never more, each under a lane a group's name may use. A page with one row has its keys where the second row would be. */
function pnlGrid(g, L, make, fr, m3) { const fixed = typeof L[0] === 'number' ? L[0] : 0, rows = [], keys = [], at = {};
  for (const s of L) { if (typeof s === 'number') continue; if (s.startsWith('keys:')) { for (const id of s.slice(5).split(',')) { const el = make(id.trim()); if (el) keys.push(el); } continue; }
    const r = pnlRow(s), got = r.cells.map(c => [c, make(c.id)]); let gone = 0; const cells = [];
    for (const [c, el] of got) { if (!el) { if (!fixed) gone++; continue; } if (c.ab) el._ab = c.ab; at[c.id] = el; cells.push([el, c.at - gone]); }
    if (cells.length) rows.push({ cells, groups: r.groups.map(q => gone ? Object.assign({}, q, { n: q.n - gone }) : q).filter(q => q.n > 0), n: r.n - gone }); }
  const N = fixed || rows.reduce((a, r) => Math.max(a, r.n), 1), SP = n => n > 5 ? 20 : n > 4 ? 24 : n > 3 ? 30 : 40; g.classList.add('pnl'); if (fr) g.dataset.fr = 1; g.dataset.n = N; g.dataset.r = rows.length; if (fixed) g.dataset.fix = 1; else delete g.dataset.fix;
  rows.forEach((r, ri) => { const sp = SP(fr ? Math.max(4, r.n) : N), off = (120 - (fixed || r.n) * sp) / 2, put = (el, a, n, row) => { el.style.setProperty('--cs', 1 + off + a * sp); el.style.setProperty('--sp', n * sp); el.style.setProperty('--rw', row); g.append(el); };
    for (const q of r.groups) put(h('div', 'pxgrp', `<span>${esc(q.t)}</span>`), q.a, q.n, 2 * ri + 1);
    for (const [el, x] of r.cells) { el.classList.toggle('r1', !ri); put(el, x, 1, 2 * ri + 2); } });
  if (m3) { g.dataset.m3 = 1; const to = (el, c, r) => { el.style.setProperty('--ms', 1 + 30 * c); el.style.setProperty('--mw', r); }; m3.forEach((s, r) => s.split(',').forEach((id, c) => to(at[id], c, r + 2))); g.querySelectorAll('.pxgrp').forEach((q, i) => { if (i < 4) to(q, i, 1); else q.classList.add('m0'); }); }   // where they stand four across
  return keys; }
