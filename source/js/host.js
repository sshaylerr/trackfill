'use strict';
/* Trackfill engine host.
   Runs inside the AudioWorklet for live playback, and on the main thread for exports, bounces and freezes,
   so every path produces identical audio. It owns a copy of the song plus sequencing, automation, routing
   and solo logic. The WASM module (engine.cpp) does all per-sample work.

   Timing: a lookahead cursor runs 20 ms ahead of the audio and pushes timestamped events into a heap.
   That lets note-triggered duckers start before the note itself (true lookahead, no added latency). */

const TF = { PPQ: 96, BAR: 384, NCH: 83, NPAD: 64, G0: 64, B0: 72, R0: 80, MASTER: 82, NSLOT: 8, SUB: 64,
  ARP_TAG: 1 << 24, FRZ_TAG: 1 << 20, AUD_TAG: 1 << 21, SPEAKER: 83, PREVIEW_TAG: (1 << 20) - 1, CLICK_TAG: (1 << 20) - 2 };

/* ---------- mixer tapers, matched to Live's mixer ----------
   Fader: 0 dB at 85% of its travel, +6 dB at the top; above -18 dB each 10% of travel is 4 dB, below that the taper steepens to
   -68 dB just above the bottom, which is silence. Sends: the same taper with the top at 0 dB (from silence to unity).
   Pan: constant power on sine/cosine curves, 0 dB at the centre and +3 dB on the near side when panned hard. */
const TF_FADER_LO = [-68, -48, -34, -24, -18];   // dB at 0.0, 0.1, 0.2, 0.3, 0.4
function tfFaderDb(v) { if (!(v > 0)) return -Infinity; if (v >= .4) return 40 * (Math.min(1, v) - .85); const k = Math.min(3, Math.floor(v * 10)), f = v * 10 - k; return TF_FADER_LO[k] + (TF_FADER_LO[k + 1] - TF_FADER_LO[k]) * f; }
function tfFaderGain(v) { return v > 0 ? Math.pow(10, tfFaderDb(v) / 20) : 0; }
function tfFaderPos(g) { if (!(g > 0)) return 0; const d = 20 * Math.log10(g); if (d >= -18) return Math.min(1, .85 + d / 40); if (d <= -68) return 0;
  let k = 3; while (k > 0 && d < TF_FADER_LO[k]) k--; return (k + (d - TF_FADER_LO[k]) / (TF_FADER_LO[k + 1] - TF_FADER_LO[k])) / 10; }
function tfSendGain(v) { return tfFaderGain(v * .85); }
function tfSendPos(g) { return Math.min(1, tfFaderPos(g) / .85); }
function tfPanGains(p) { const th = (Math.max(-1, Math.min(1, p)) + 1) * Math.PI / 4; return [Math.SQRT2 * Math.cos(th), Math.SQRT2 * Math.sin(th)]; }

/* ---------- synth parameters: the single list the engine (generated header), host and UI all use ----------
   [id, label, kind, a, b, default, tab]   kinds: lin a..b · exp a..b · int a..b · opt (a = labels) · bip -1..1 scaled to a..b · db (a..b dB, engine gets gain)
   Patches store physical values by id; the engine works on 0..1 per parameter so modulation is uniform. */
const TF_WAVES = ['Sine', 'Triangle', 'Saw', 'Square', 'Pulse'];
const TF_LFO_DIVS = [['4 bars', 16], ['2 bars', 8], ['1 bar', 4], ['1/2', 2], ['1/2 D', 3], ['1/2 T', 4 / 3], ['1/4', 1], ['1/4 D', 1.5], ['1/4 T', 2 / 3], ['1/8', .5], ['1/8 D', .75], ['1/8 T', 1 / 3], ['1/16', .25], ['1/16 T', 1 / 6], ['1/32', .125]];
// FM: algorithms as [name, targets of op 2, op 3, op 4 (bit k = feeds op k+1), carriers (bit k = op k+1 is heard)]; ops only feed lower-numbered ones
// envelope times in Sync: note values in beats (a knob's seconds at 120 BPM pick the nearest one; under 4 ms stays as it is, so snaps stay snappy)
const TF_ENV_DIVS = [['1/64', .0625], ['1/32 T', 1 / 12], ['1/32', .125], ['1/16 T', 1 / 6], ['1/16', .25], ['1/8 T', 1 / 3], ['1/16 D', .375], ['1/8', .5], ['1/4 T', 2 / 3], ['1/8 D', .75], ['1/4', 1], ['1/2 T', 4 / 3], ['1/4 D', 1.5], ['1/2', 2], ['1/2 D', 3], ['1 bar', 4], ['2 bars', 8], ['4 bars', 16], ['8 bars', 32]];
function tfEnvDiv(secs) { if (secs < .004) return -1; const b = secs * 2; let bi = 0, bd = 1e9; TF_ENV_DIVS.forEach((d, i) => { const e = Math.abs(Math.log(b / d[1])); if (e < bd) { bd = e; bi = i; } }); return bi; }
const TF_ALGS = [['Stack', 1, 2, 4, 1], ['Y', 1, 2, 2, 1], ['Fork', 1, 1, 4, 1], ['Two pairs', 1, 0, 4, 5], ['One to three', 0, 0, 7, 7], ['Stack + sine', 0, 2, 4, 3],
  ['Two into one + sine', 0, 2, 2, 3], ['Pair + two', 0, 0, 4, 7], ['Additive', 0, 0, 0, 15], ['Diamond', 1, 1, 6, 1], ['Three into one', 1, 1, 1, 1], ['Chain to two', 0, 3, 4, 3]];
const TF_ENGS = { analog: 'Analog', fm: 'FM', wt: 'Wavetable', gr: 'Granular', sub: 'Sub', ins: 'Instrument', sfx: 'FX' };
const TF_WARPS = ['Off', 'Sync', 'Bend', 'PWM', 'Mirror', 'Quantize', 'FM', 'AM', 'Ring'];   // FM, AM and Ring take the other oscillator
const TF_OPMODES = ['FM', 'Ring', 'Filter', 'Filter FM', 'Fold'];
const TF_FMWAVES = ['Sine', 'Digital', 'Triangle', 'Saw', 'Square', 'Sine 1+2', 'Sine 1+3', 'Saw 3', 'Square 3', 'Noise'];
// headphone corrections for monitoring: the average of the published measurements (AutoEq, MIT licence), smoothed and refitted (tools/monitor/phones.cjs)
const TF_PHONES = { 'Wired earbuds': { pre: -6.4, bands: [['LSC', 122, 6.4, .63], ['PK', 5915, -4.8, 1.09], ['PK', 2086, -3, 1.09], ['PK', 4057, 2.9, 1.46], ['PK', 3048, -1.8, 1.61], ['PK', 572, 1.9, .59], ['PK', 4178, 1, 1.95]] } };
function tfBiquad(t, f, g, q, sr) { const A = Math.pow(10, g / 40), w = 2 * Math.PI * f / sr, c = Math.cos(w), s = Math.sin(w), al = s / (2 * q); let b0, b1, b2, a0, a1, a2;
  if (t === 'PK') { b0 = 1 + al * A; b1 = -2 * c; b2 = 1 - al * A; a0 = 1 + al / A; a1 = -2 * c; a2 = 1 - al / A; }
  else { const sq = 2 * Math.sqrt(A) * al;
    if (t === 'LSC') { b0 = A * ((A + 1) - (A - 1) * c + sq); b1 = 2 * A * ((A - 1) - (A + 1) * c); b2 = A * ((A + 1) - (A - 1) * c - sq); a0 = (A + 1) + (A - 1) * c + sq; a1 = -2 * ((A - 1) + (A + 1) * c); a2 = (A + 1) + (A - 1) * c - sq; }
    else { b0 = A * ((A + 1) + (A - 1) * c + sq); b1 = -2 * A * ((A - 1) + (A + 1) * c); b2 = A * ((A + 1) + (A - 1) * c - sq); a0 = (A + 1) - (A - 1) * c + sq; a1 = 2 * ((A - 1) - (A + 1) * c); a2 = (A + 1) - (A - 1) * c - sq; } }
  return [b0 / a0, b1 / a0, b2 / a0, a1 / a0, a2 / a0]; }
const TFSYN = (() => {
  const L = [], osc = (n, def) => { const o = 'o' + n;
    L.push([o + 'w', 'Wave', 'opt', TF_WAVES, 0, def.w, o], [o + 'o', 'Octave', 'int', -2, 2, def.o || 0, o], [o + 's', 'Semi', 'lin', -12, 12, def.s || 0, o], [o + 'f', 'Fine', 'lin', -100, 100, def.f || 0, o],
      [o + 'l', 'Level', 'lin', 0, 1, def.l, o], [o + 'p', 'Width', 'lin', .05, .95, .5, o]); };
  osc(1, { w: 'Saw', l: .8 }); osc(2, { w: 'Saw', l: 0, f: 7 }); L.push(['o2y', 'Sync', 'opt', ['Off', 'On'], 0, 'Off', 'o2'], ['o2m', 'FM', 'lin', 0, 1, 0, 'o2']);
  osc(3, { w: 'Square', l: 0, o: -1 }); L.push(['o3x', 'Mode', 'opt', ['Audio', 'LFO'], 0, 'Audio', 'o3'], ['o3r', 'LFO rate', 'exp', .05, 20, 2, 'o3']);
  L.push(['dri', 'Drift', 'lin', 0, 1, .15, 'vo'], ['fbk', 'Feedback', 'lin', 0, 1, 0, 'vo'], ['uni', 'Unison', 'int', 1, 7, 1, 'vo'],
    ['det', 'Detune', 'lin', 0, 1, .25, 'vo'], ['spr', 'Spread', 'lin', 0, 1, .6, 'vo'], ['vel', 'Velocity', 'lin', 0, 1, .5, 'vo'], ['pit', 'Pitch', 'lin', -36, 36, 0, 'vo'], ['gan', 'Level', 'db', -24, 6, 0, 'vo']);
  L.push(['sbl', 'Sub', 'lin', 0, 1, 0, 'sb'], ['sbo', 'Octave', 'opt', ['0 oct', '−1 oct', '−2 oct'], 0, '−1 oct', 'sb'], ['sbw', 'Wave', 'opt', ['Sine', 'Triangle', 'Square'], 0, 'Sine', 'sb'],
    ['spl', 'Split', 'lin', 0, 1, 0, 'sb'], ['spn', 'Split below', 'int', 24, 96, 96, 'sb']);
  L.push(['nzn', 'Noise', 'lin', 0, 1, .7, 'nz'], ['nzt', 'Tone', 'lin', 0, 1, .6, 'nz'], ['nzb', 'Body', 'lin', 0, 1, .5, 'nz'], ['nzd', 'Drive', 'lin', 0, 1, .4, 'nz'],
    ['nzh', 'High-pass', 'exp', 100, 12000, 1500, 'nz'], ['nzl', 'Level', 'lin', 0, 1, 0, 'nz'], ['nzo', 'Body oct', 'opt', ['0', '−1 oct', '−2 oct'], 0, '−1 oct', 'nz'], ['nzk', 'Track', 'opt', ['Off', 'On'], 0, 'Off', 'nz']);
  L.push(['flt', 'Filter', 'opt', ['Off', 'Clean', 'Ladder', 'Diode', 'Screamer', 'Formant', 'Comb', 'Clean 24', 'Notch', 'Phaser'], 0, 'Ladder', 'fl'], ['cut', 'Cutoff', 'exp', 20, 20000, 6000, 'fl'], ['res', 'Resonance', 'lin', 0, 1, .15, 'fl'],
    ['drv', 'Drive', 'lin', 0, 1, 0, 'fl'], ['fen', 'Env 2', 'bip', -1, 1, 0, 'fl'], ['key', 'Key track', 'lin', 0, 1, .3, 'fl'], ['shp', 'Shape', 'lin', 0, 1, 0, 'fl']);
  for (const [e, n, dA, dD, dS, dR] of [['a', 'Amp', .002, .4, 1, .25], ['2', 'Env 2', .002, .35, 0, .3], ['3', 'Env 3', .002, .5, 0, .5]])
    L.push([e + 'a', 'Attack', 'exp', .0005, 10, dA, 'e' + e], [e + 'd', 'Decay', 'exp', .005, 10, dD, 'e' + e], [e + 's', 'Sustain', 'lin', 0, 1, dS, 'e' + e], [e + 'r', 'Release', 'exp', .005, 15, dR, 'e' + e],
      [e + 'c', 'Att curve', 'bip', -1, 1, 0, 'e' + e], [e + 'k', 'Curve', 'bip', -1, 1, -.5, 'e' + e]);
  for (let k = 1; k <= 4; k++) L.push(['l' + k + 'y', 'Sync', 'opt', ['Free', 'Sync'], 0, 'Sync', 'l' + k], ['l' + k + 'r', 'Rate', 'exp', .02, 40, 2, 'l' + k],
    ['l' + k + 'd', 'Rate', 'opt', TF_LFO_DIVS.map(d => d[0]), 0, '1/4', 'l' + k], ['l' + k + 'm', 'Mode', 'opt', ['Retrig', 'Free', 'One-shot'], 0, 'Retrig', 'l' + k],
    ['l' + k + 'o', 'Smooth', 'lin', 0, 1, 0, 'l' + k], ['l' + k + 'p', 'Phase', 'lin', 0, 1, 0, 'l' + k]);
  for (let k = 1; k <= 4; k++) L.push(['m' + k, 'Macro ' + k, 'lin', 0, 1, 0, 'mc']);
  // FM engine: four operators (op 1 is the bottom of every algorithm, op 4 the top, with feedback)
  L.push(['eng', 'Engine', 'opt', ['Analog', 'FM', 'Wavetable', 'Granular', 'Sub', 'Instrument', 'FX'], 0, 'Analog', 'en'], ['alg', 'Algorithm', 'opt', TF_ALGS.map(a => a[0]), 0, TF_ALGS[0][0], 'fa'],
    ['fmd', 'FM depth', 'lin', 0, 1, .5, 'fa'], ['ffb', 'Feedback', 'lin', 0, 1, 0, 'fa']);
  for (let k = 1; k <= 4; k++) { const f = 'f' + k, t = 'f' + k;
    L.push([f + 'm', 'Mode', 'opt', TF_OPMODES, 0, 'FM', t], [f + 'w', 'Wave', 'opt', TF_FMWAVES, 0, 'Sine', t], [f + 'c', 'Ratio', 'int', 0, 16, k === 1 ? 1 : k, t], [f + 'f', 'Fine', 'lin', 0, 1, 0, t],
      [f + 'x', 'Fixed', 'opt', ['Off', 'On'], 0, 'Off', t], [f + 'z', 'Freq', 'exp', 1, 12000, 440, t], [f + 'l', 'Level', 'lin', 0, 1, k === 1 ? .8 : 0, t], [f + 't', 'Amount', 'lin', 0, 1, .5, t],
      [f + 'q', 'Resonance', 'lin', 0, 1, .3, t], [f + 'a', 'Attack', 'exp', .0005, 10, .002, t], [f + 'd', 'Decay', 'exp', .005, 10, 1, t], [f + 's', 'Sustain', 'lin', 0, 1, 1, t], [f + 'r', 'Release', 'exp', .005, 15, .3, t]); }
  // Wavetable engine: oscillators A and B (the tables themselves are named in the patch, not parameters)
  for (const o of ['a', 'b']) { const w = 'w' + o, t = 'w' + o;
    L.push([w + 'p', 'Position', 'lin', 0, 1, 0, t], [w + 'o', 'Octave', 'int', -3, 3, 0, t], [w + 's', 'Semi', 'lin', -12, 12, 0, t], [w + 'f', 'Fine', 'lin', -100, 100, o === 'b' ? 7 : 0, t],
      [w + 'l', 'Level', 'lin', 0, 1, o === 'a' ? .8 : 0, t], [w + 'w', 'Warp', 'opt', TF_WARPS, 0, 'Off', t], [w + 'x', 'Warp amt', 'lin', 0, 1, 0, t], [w + 'h', 'Fundamental', 'opt', ['Keep', 'Remove'], 0, 'Keep', t]); }
  // Granular engine: grains read from a sound (named in the patch as gr.src)
  L.push(['gpo', 'Position', 'lin', 0, 1, .25, 'gr'], ['gsc', 'Scan', 'lin', -2, 2, 0, 'gr'], ['gsz', 'Size', 'exp', .01, .5, .08, 'gr'], ['gde', 'Density', 'exp', 2, 120, 24, 'gr'],
    ['gsp', 'Spray', 'lin', 0, 1, .1, 'gr'], ['gps', 'Pitch spread', 'lin', 0, 12, 0, 'gr'], ['gst', 'Stereo', 'lin', 0, 1, .5, 'gr'], ['gsh', 'Shape', 'lin', 0, 1, .3, 'gr'],
    ['gmo', 'Mode', 'opt', ['Cloud', 'Stretch'], 0, 'Cloud', 'g2'], ['grv', 'Reverse', 'lin', 0, 1, 0, 'g2'], ['gtl', 'Tempo lock', 'opt', ['Off', '1/8', '1/16', '1/32'], 0, 'Off', 'g2'], ['gkt', 'Key track', 'opt', ['Off', 'On'], 0, 'On', 'g2']);
  // Sub engine: a pure fundamental kept clean below the crossover; harmonics, shape and drive live above it; 808 pitch drop and click
  L.push(['sus', 'Shape', 'lin', 0, 1, 0, 'su'], ['suo', 'Octave', 'int', -3, 1, -2, 'su'], ['sul', 'Sub', 'lin', 0, 1, .9, 'su'], ['sup', 'Phase', 'opt', ['Reset', 'Free'], 0, 'Reset', 'su'],
    ['sxo', 'Crossover', 'exp', 40, 400, 120, 'su'], ['sdm', 'Drive mode', 'opt', ['Warm', 'Hard', 'Fold'], 0, 'Warm', 'su'], ['sdr', 'Drive', 'lin', 0, 1, 0, 'su'], ['sto', 'Tone', 'exp', 200, 16000, 6000, 'su'],
    ['sh2', '2nd', 'lin', 0, 1, 0, 'sh'], ['sh3', '3rd', 'lin', 0, 1, 0, 'sh'], ['sh4', '4th', 'lin', 0, 1, 0, 'sh'], ['sh5', '5th', 'lin', 0, 1, 0, 'sh'],
    ['shm', 'Amount', 'lin', 0, 1, 1, 'sh'], ['sho', 'Odd / even', 'bip', -1, 1, 0, 'sh'], ['sht', 'Tilt', 'bip', -1, 1, 0, 'sh'], ['shw', 'Width', 'lin', 0, 1, 0, 'sh'],
    ['spa', 'Drop', 'lin', 0, 36, 0, 's8'], ['spt', 'Drop time', 'exp', .005, 1, .06, 's8'], ['spc', 'Drop curve', 'bip', -1, 1, 0, 's8'], ['ckl', 'Click', 'lin', 0, 1, 0, 's8'], ['ckt', 'Click tone', 'exp', 300, 12000, 3000, 's8']);
  // Instrument engine: multisampled instruments (the zones come with the instrument, not the patch)
  L.push(['ioc', 'Octave', 'int', -3, 3, 0, 'in'], ['ise', 'Semi', 'lin', -12, 12, 0, 'in'], ['ifi', 'Fine', 'lin', -100, 100, 0, 'in'], ['ist', 'Start', 'lin', 0, 1, 0, 'in'],
    ['ivt', 'Vel → tone', 'lin', 0, 1, .4, 'in'], ['ilo', 'Loop', 'opt', ['On', 'Off'], 0, 'On', 'in'], ['iwd', 'Width', 'lin', 0, 1, 0, 'in']);
  // FX engine: one sweep (bars, free time or by hand) that everything follows: a noise band, a tone with its motion (laser, wobble, siren, stutter),
  // a hit (boom, crack, splash) at the start or the end, and Size (thin and close ↔ wide, stacked, with a sub and a space around it)
  L.push(['xsm', 'Mode', 'opt', ['Bars', 'Free', 'Manual'], 0, 'Bars', 'xs'], ['xbl', 'Length', 'opt', ['1 beat', '2 beats', '1 bar', '2 bars', '4 bars', '8 bars', '16 bars'], 0, '4 bars', 'xs'],
    ['xst', 'Time', 'exp', .02, 30, 2, 'xs'], ['xpo', 'Position', 'lin', 0, 1, 0, 'xs'], ['xdi', 'Path', 'opt', ['One way', 'Return'], 0, 'One way', 'xs'], ['xsc', 'Curve', 'bip', -1, 1, 0, 'xs'],
    ['xlv', 'Fade', 'bip', -1, 1, 0, 'xs'], ['xpl', 'Play', 'opt', ['Held', 'One-shot'], 0, 'Held', 'xs'], ['xtt', 'Tail', 'exp', .005, 15, .3, 'xs'],
    ['xnl', 'Level', 'lin', 0, 1, .8, 'xn'], ['xnf', 'Filter', 'opt', ['Band', 'Low', 'High'], 0, 'Band', 'xn'], ['xbf', 'From', 'exp', 30, 18000, 250, 'xn'], ['xbt', 'To', 'exp', 30, 18000, 8000, 'xn'],
    ['xbq', 'Width', 'lin', 0, 1, .5, 'xn'], ['xnc', 'Color', 'bip', -1, 1, 0, 'xn'],
    ['xol', 'Level', 'lin', 0, 1, 0, 'xo'], ['xwv', 'Wave', 'opt', TF_WAVES, 0, 'Saw', 'xo'], ['xpf', 'From', 'lin', -48, 48, 0, 'xo'], ['xpt', 'To', 'lin', -48, 48, 24, 'xo'],
    ['xmo', 'Motion', 'opt', ['Sustain', 'Laser', 'Wobble', 'Siren', 'Stutter', 'Woop', 'Tremolo', 'Scramble', 'Climb'], 0, 'Sustain', 'xo'], ['xmr', 'Rate', 'opt', TF_LFO_DIVS.map(d => d[0]), 0, '1/8', 'xo'], ['xma', 'Amount', 'lin', 0, 1, .5, 'xo'],
    ['xru', 'Speed up', 'bip', -1, 1, 0, 'xo'],
    ['xhl', 'Level', 'lin', 0, 1, 0, 'xh'], ['xht', 'Type', 'opt', ['Boom', 'Crack', 'Splash', 'Drop', 'Zap', 'Swell'], 0, 'Boom', 'xh'], ['xhn', 'Tone', 'lin', 0, 1, .5, 'xh'], ['xhd', 'Decay', 'exp', .03, 6, .8, 'xh'],
    ['xhw', 'When', 'opt', ['Start', 'End'], 0, 'Start', 'xh'],
    ['xsz', 'Size', 'lin', 0, 1, .5, 'xz'], ['xsp', 'Space', 'lin', 0, 1, 0, 'xz'], ['xdr', 'Drive', 'lin', 0, 1, 0, 'xz'], ['xgr', 'Grit', 'lin', 0, 1, 0, 'xz']);
  // start phase: where each oscillator begins on a new note (degrees), and how far each note scatters from it (0 = always the same, 100% = anywhere)
  L.push(['o1h', 'Osc 1 phase', 'lin', 0, 360, 0, 'ph'], ['o2h', 'Osc 2 phase', 'lin', 0, 360, 0, 'ph'], ['o3h', 'Osc 3 phase', 'lin', 0, 360, 0, 'ph'], ['rph', 'Random', 'lin', 0, 1, 0, 'ph'],
    ['wa9', 'Osc A phase', 'lin', 0, 360, 0, 'ph'], ['wb9', 'Osc B phase', 'lin', 0, 360, 0, 'ph'], ['f1h', 'Op 1 phase', 'lin', 0, 360, 0, 'ph'], ['f2h', 'Op 2 phase', 'lin', 0, 360, 0, 'ph'],
    ['f3h', 'Op 3 phase', 'lin', 0, 360, 0, 'ph'], ['f4h', 'Op 4 phase', 'lin', 0, 360, 0, 'ph']);
  for (const [e, n] of [['a', 'Amp'], ['2', 'Env 2'], ['3', 'Env 3']]) L.push([e + 'y', 'Sync', 'opt', ['Free', 'Sync'], 0, 'Free', 'e' + e], [e + 'm', 'Mode', 'opt', ['Normal', 'Loop', 'One-shot'], 0, 'Normal', 'e' + e]);   // envelope times in note values; loop attack–decay while held, or play the whole shape on any tap
  L.push(['sbf', 'Sub → filter', 'opt', ['Off', 'On'], 0, 'Off', 'sb'], ['nzf', 'Noise → filter', 'opt', ['Off', 'On'], 0, 'Off', 'nz']);   // route the sub and the noise through the filter
  // a looping envelope's whole cycle as one note value (Free: attack and decay keep their own times); attack and decay then share the cycle
  for (const e of ['a', '2', '3']) L.push([e + 'l', 'Rate', 'opt', ['Free'].concat(TF_ENV_DIVS.map(d => d[0])), 0, 'Free', 'e' + e]);
  // each oscillator's own free-running start (a new note starts it anywhere), the bottom of its Phase knob; Random (rph) still scatters every oscillator for older patches
  for (const k of ['o1', 'o2', 'o3', 'wa', 'wb', 'f1', 'f2', 'f3', 'f4']) L.push([k + 'j', 'Free phase', 'opt', ['Off', 'On'], 0, 'Off', 'ph']);
  // Sweep's later layers: what the noise is made of and its jet; the tone's notes, stack and gathering; a sound of yours; motion on the filter, a duck on every beat, a turn left and right; what the tail does
  L.push(['xnk', 'Kind', 'opt', ['White', 'Crackle', 'Digital', 'Metal', 'Wind'], 0, 'White', 'xn'], ['xjt', 'Jet', 'lin', 0, 1, 0, 'xn'],
    ['xch', 'Notes', 'opt', ['Single', 'Octaves', 'Fifth', 'Minor', 'Major', 'Sus', 'Minor 7', 'Cluster', 'Endless'], 0, 'Single', 'xo'], ['xus', 'Stack', 'int', 0, 7, 0, 'xo'], ['xgt', 'Gather', 'lin', 0, 1, 0, 'xo'], ['xtf', 'Filter', 'opt', ['Off', 'On'], 0, 'Off', 'xo'],
    ['xsl', 'Level', 'lin', 0, 1, 0, 'xk'], ['xsk', 'Play', 'opt', ['Stretch', 'Once', 'Loop', 'At the end'], 0, 'Stretch', 'xk'], ['xsv', 'Reverse', 'opt', ['Off', 'On'], 0, 'Off', 'xk'], ['xsa', 'Start', 'lin', 0, 1, 0, 'xk'], ['xsb', 'End', 'lin', 0, 1, 1, 'xk'],
    ['xsq', 'Pitch', 'lin', -24, 24, 0, 'xk'], ['xsf', 'Follow', 'opt', ['Nothing', 'Pitch', 'Filter', 'Both'], 0, 'Both', 'xk'],
    ['xmf', 'To filter', 'lin', 0, 1, 0, 'xm'], ['xpu', 'Pump', 'lin', 0, 1, 0, 'xm'], ['xpn', 'Spin', 'lin', 0, 1, 0, 'xm'], ['xtb', 'Tail bend', 'bip', -1, 1, 0, 'xs']);
  L.push(['ien', 'Shape', 'opt', ['Bank', 'Own'], 0, 'Bank', 'in']);   // an instrument from a sound bank: its own level shapes, or only the pad's envelope
  // Granular's later ones: the playhead crossing the sound in time, grains on notes, grains of different lengths
  L.push(['gtv', 'Travel', 'opt', ['Off', '1 beat', '2 beats', '1 bar', '2 bars', '4 bars', '8 bars'], 0, 'Off', 'g2'], ['gtf', 'From', 'opt', ['Note', 'Song'], 0, 'Note', 'g2'], ['gpn', 'Notes', 'opt', ['Free', 'Octaves', 'Fifths', 'Key'], 0, 'Free', 'g2'], ['gzr', 'Size spread', 'lin', 0, 1, 0, 'g2']);
  return L.map(([id, l, k, a, b, d, tab], i) => ({ i, id, l, k, a, b, d, tab }));
})();
const TFSYN_ID = Object.fromEntries(TFSYN.map(p => [p.id, p]));
// modulation sources, in engine order
const TF_SRC = ['Amp env', 'Env 2', 'Env 3', 'LFO 1', 'LFO 2', 'LFO 3', 'LFO 4', 'Velocity', 'Note', 'Random', 'Alternate', 'Osc 3', 'Macro 1', 'Macro 2', 'Macro 3', 'Macro 4', 'Bend'];
function tfSynNorm(p, v) {
  if (v == null) v = p.d;
  switch (p.k) {
    case 'opt': { const i = typeof v === 'number' ? v : p.a.indexOf(v); return p.a.length > 1 ? Math.max(0, i) / (p.a.length - 1) : 0; }
    case 'exp': return Math.max(0, Math.min(1, Math.log(Math.max(p.a, Math.min(p.b, v)) / p.a) / Math.log(p.b / p.a)));
    default: return Math.max(0, Math.min(1, (v - p.a) / (p.b - p.a)));
  }
}
function tfSynPhys(p, n) {
  n = Math.max(0, Math.min(1, n));
  switch (p.k) {
    case 'opt': return p.a[Math.round(n * (p.a.length - 1))];
    case 'int': return Math.round(p.a + (p.b - p.a) * n);
    case 'exp': return p.a * Math.pow(p.b / p.a, n);
    default: return p.a + (p.b - p.a) * n;
  }
}
// a drawn LFO shape: points {x, y, c} (x, y in 0..1, c = curve to the next point) → 256 values in -1..1
function tfLfoTable(pts) {
  const out = new Float32Array(256), P = (pts && pts.length ? pts : [{ x: 0, y: .5, c: 0 }, { x: .25, y: 1, c: 0 }, { x: .75, y: 0, c: 0 }]).slice().sort((a, b) => a.x - b.x);
  for (let i = 0; i < 256; i++) { const x = i / 256; let a = P[P.length - 1], b = P[0], ax = a.x - 1, bx = b.x;
    for (let k = 0; k < P.length; k++) { if (P[k].x <= x) { a = P[k]; ax = a.x; b = P[k + 1] || P[0]; bx = P[k + 1] ? b.x : b.x + 1; } }
    const f = bx - ax > 1e-6 ? (x - ax) / (bx - ax) : 0; out[i] = (a.y + (b.y - a.y) * tfCurve(Math.max(0, Math.min(1, f)), a.c || 0)) * 2 - 1; }
  return out;
}

// a sweep's lanes: pitch, filter, level, speed. Points from the note (x = 0) to the drop (x = 1), each segment bent by its first point's c
const TF_LANES = ['p', 'f', 'l', 'r'];
function tfLaneAt(P, x) { if (x <= P[0].x) return P[0].y; for (let k = 1; k < P.length; k++) if (x <= P[k].x) { const a = P[k - 1], b = P[k], w = b.x - a.x; return w > 1e-6 ? a.y + (b.y - a.y) * tfCurve((x - a.x) / w, a.c || 0) : b.y; } return P[P.length - 1].y; }
function tfLaneTable(P) { const out = new Float32Array(257); for (let i = 0; i <= 256; i++) out[i] = tfLaneAt(P, i / 256); return out; }

/* ---------- shared math (must match engine.cpp) ---------- */
function tfBezFast(x, w) {
  const k = 2 - 2 * w, A = x * k - 1, B = -x * k, C = x; let d = B * B - 4 * A * C; if (d < 0) d = 0;
  const den = -B + Math.sqrt(d); let s;
  if (den > 1e-12) s = 2 * C / den; else if (Math.abs(A) > 1e-12) s = (-B - Math.sqrt(d)) / (2 * A); else s = x;
  s = s < 0 ? 0 : s > 1 ? 1 : s;
  const D = (1 - s) * (1 - s) + 2 * w * s * (1 - s) + s * s;
  return (2 * w * s * (1 - s) + s * s) / D;
}
function tfCurve(x, c) {
  if (!c || x <= 0 || x >= 1) return x;
  const a = Math.min(0.97, Math.abs(c)), w = a / (1 - a);
  return c < 0 ? tfBezFast(x, w) : 1 - tfBezFast(1 - x, w);
}
function tfValueAt(pts, t) {
  if (!pts || !pts.length) return null;
  if (t <= pts[0].t) return pts[0].v;
  const L = pts[pts.length - 1]; if (t >= L.t) return L.v;
  let lo = 0, hi = pts.length - 1;
  while (hi - lo > 1) { const m = (lo + hi) >> 1; if (pts[m].t <= t) lo = m; else hi = m; }
  const a = pts[lo], b = pts[hi];
  return a.v + (b.v - a.v) * tfCurve((t - a.t) / Math.max(1e-9, b.t - a.t), a.c || 0);
}
/* Swing on a grid g (ticks: 48 = 1/8, 24 = 1/16, 12 = 1/32): each pair of steps is stretched so the second one lands later (0 = straight,
   1 = 75%, a dotted feel), and everything in between moves with it, so a roll inside the pair stays in order and evenly spread. */
const TF_SWQ = [48, 24, 12];
function tfSwing(t, sw, g = 24) { if (!sw) return 0; const r = ((t % (2 * g)) + 2 * g) % (2 * g), s = sw * g / 2; return (r <= g ? r : 2 * g - r) / g * s; }
// a pad's groove: its own swing and grid, or the song's
function tfGroove(P, pad) { const own = pad && pad.swg != null; return { sw: own ? pad.swg : P.swing || 0, g: (own && pad.swq) || P.swq || 24 }; }
function tfDest(P, c) {
  if (c === TF.MASTER) return -1;
  const o = P.chans[c].out;
  if (o === TF.SPEAKER && c < TF.R0) return TF.SPEAKER;   // straight to the speaker, past the master
  if (c < TF.G0) return (o >= TF.G0 && o < TF.R0) || o === TF.MASTER ? o : TF.MASTER;
  if (c < TF.B0) return (o >= TF.B0 && o < TF.R0) || o === TF.MASTER ? o : TF.MASTER;
  return TF.MASTER;
}
// Automation / parameter keys: "channel.slot.index". slot -1 = channel strip (vol, pan, send A, send B),
// slot -2 = pad sound (cutoff, resonance), slot 0..7 = insert effect parameter.
// a synth route onto an insert effect: 'fx:<slot>:<param>' → { s, i } (null for an ordinary synth control)
function tfFxTarget(d) { const m = /^fx:(\d+):(\d+)$/.exec(d || ''); return m ? { s: +m[1], i: +m[2] } : null; }
function tfParseKey(k) { const a = k.split('.'); return { c: +a[0], s: +a[1], i: +a[2] }; }
// an effect's on/off lane ('c.s.-1'): it steps (holds each point until the next) instead of ramping
const tfIsToggle = k => { const { s, i } = tfParseKey(k); return s >= 0 && i === -1; };
function tfStepAt(pts, t) { if (!pts || !pts.length) return null; let v = pts[0].v; for (const p of pts) { if (p.t <= t) v = p.v; else break; } return v; }
// song tempo as an automation lane on the master ('82.-4.0'): 0..1 covers 60–200 BPM
const TF_TEMPO_KEY = TF.MASTER + '.-4.0', tfTempoV = bpm => Math.max(0, Math.min(1, (bpm - 60) / 140)), tfTempoBpm = v => 60 + v * 140;
function tfBpmAt(P, si, tick) { const sc = P.scenes[si], pts = sc && sc.auto && sc.auto[TF_TEMPO_KEY]; return pts && pts.length ? tfTempoBpm(tfValueAt(pts, tick)) : P.bpm; }
// a scene's length in samples, following its tempo lane (exports and bounces use it)
function tfSceneSamples(P, si, sr) { const sc = P.scenes[si], len = sc.bars * TF.BAR, cum = tfTempoCum(P, si, sr); return cum ? Math.ceil(cum[len]) : Math.ceil(len / (P.bpm * TF.PPQ / (60 * sr))); }
// samples up to each tick of a scene with a tempo lane, built once per lane shape (the audio editor and the engine's catch-up ask often)
const TF_CUM = new WeakMap();
function tfTempoCum(P, si, sr) { const sc = P.scenes[si], pts = sc && sc.auto && sc.auto[TF_TEMPO_KEY]; if (!pts || !pts.length) return null;
  const len = sc.bars * TF.BAR; let sig = len * 7 + sr + P.bpm; for (const q of pts) sig = (sig * 31 + q.t * 13 + q.v * 1e5 + (q.c || 0) * 977) % 1e15;
  const hit = TF_CUM.get(pts); if (hit && hit.sig === sig) return hit.cum;
  const cum = new Float64Array(len + 1); let n = 0; for (let t = 0; t < len; t++) { n += 60 * sr / (tfBpmAt(P, si, t + .5) * TF.PPQ); cum[t + 1] = n; } TF_CUM.set(pts, { sig, cum }); return cum; }
// an effect slot by number: the inserts (0–7), then the console's channel EQ (8) and bus compressor (9), which exist only while the project has a console
const tfConsoleOn = P => !!P && !!P.console && P.console !== 'none';
function tfSlotFx(P, C, s) { return s < TF.NSLOT ? C.fx[s] : !tfConsoleOn(P) && !(P.cv >= 2) ? null : s === TF.NSLOT ? C.eq || null : s === TF.NSLOT + 1 ? C.bus || null : null; }
// a channel's EQ or compressor that changes nothing as it stands (g: gains that have to sit at 0; lo, hi: filters that are off at that end). Every channel has both, so the
// engine's slot stays empty until one is used: a plain channel costs nothing and is bit for bit what it was
const TF_CON_FLAT = { 0: { g: [1, 3, 6, 9, 11, 14], lo: [0], hi: [8] }, 40: { g: [2, 5, 8, 11], lo: [0], hi: [1] }, 42: { g: [1, 4, 6], lo: [8], hi: [] }, 43: { g: [2, 4, 6], lo: [0], hi: [] }, 46: { g: [0, 1, 3], lo: [4], hi: [] } };
function tfConIdle(f) { if (!f.on) return true; const q = TF_CON_FLAT[f.type]; return !!q && q.g.every(i => f.p[i] === .5) && q.lo.every(i => f.p[i] <= .001) && q.hi.every(i => f.p[i] >= .999); }
const TF_FT = ['lp', 'hp', 'bp', 'off'];   // a pad's filter: lowpass (the default), highpass, bandpass, off
function tfBase(P, k) {
  const { c, s, i } = tfParseKey(k), C = P.chans[c]; if (!C) return null;
  if (s === -4) return tfTempoV(P.bpm);
  if (s === -1) return [C.vol, C.pan, C.sa, C.sb, C.drv || 0, C.pdl == null ? .85 : C.pdl, C.pwl == null ? .85 : C.pwl][i];
  if (s === -2) { const p = P.pads[c]; return p ? [p.cut, p.res, p.bend == null ? .5 : p.bend][i] : null; }
  if (s === -3) { const p = P.pads[c], d = TFSYN[i]; return p && p.syn && d ? tfSynNorm(d, p.syn.p[d.id]) : null; }   // synth parameter i
  const f = tfSlotFx(P, C, s); return f ? (i === -1 ? (f.on ? 1 : 0) : f.p[i]) : null;
}
function tfSetBase(P, k, v) {
  const { c, s, i } = tfParseKey(k), C = P.chans[c]; if (!C) return;
  if (s === -4) { P.bpm = Math.round(tfTempoBpm(v) * 10) / 10; return; }
  if (s === -1) C[['vol', 'pan', 'sa', 'sb', 'drv', 'pdl', 'pwl'][i]] = v;
  else if (s === -2) { const p = P.pads[c]; if (p) p[['cut', 'res', 'bend'][i]] = v; }
  else if (s === -3) { const p = P.pads[c], d = TFSYN[i]; if (p && p.syn && d) p.syn.p[d.id] = tfSynPhys(d, v); }
  else { const f = tfSlotFx(P, C, s); if (f) f.p[i] = v; }
}
// a played effect's knob in the engine's own units (dsp/perf.inc): Hz and bits worked out from 0 to 1; lengths are in beats as they are
const TF_PF_HZ = { tone: [200, 20000], sweep: [40, 18000], crush: [1000, 24000], wet: [1000, 20000] }, TF_PF_MAP = { '0.1': 'tone', '1.1': 'tone', '2.1': 'tone', '3.1': 'tone', '5.1': 'tone', '8.0': 'sweep', '9.0': 'sweep', '10.0': 'sweep', '12.0': 'crush', '13.2': 'wet', '14.1': 'wet' };
const tfPfxReal = (k, i, v) => { const r = TF_PF_HZ[TF_PF_MAP[k + '.' + i]]; return r ? r[0] * Math.pow(r[1] / r[0], v) : k === 12 && i === 1 ? 2 + 14 * v : v; };
const tfPfxNotes = sc => { if (sc && sc.notes) for (let k = 64; k < 80; k++) if (sc.notes[k] && sc.notes[k].length) return true; return false; };   // notes of the bank of played effects
function tfHasNotes(sc) { for (const k in sc.notes) if (sc.notes[k].length) return true; for (const k in sc.clips || {}) if (sc.clips[k].length) return true; return false; }
/* ---------- audio clips: each sits in a scene (its anchor) at a tick, and plays its stretch of a recording in seconds, past the scene's end if it is long ---------- */
// samples from a scene's start to one of its ticks (following a tempo lane if it has one)
function tfTickSamples(P, si, tick, sr) { const cum = tfTempoCum(P, si, sr); if (!cum) return tick * 60 * sr / (P.bpm * TF.PPQ);
  if (tick <= 0) return 0; const L = cum.length - 1, f = Math.min(L - 1, Math.floor(tick)); if (tick >= L) return cum[L] + (tick - L) * 60 * sr / (tfBpmAt(P, si, L - .5) * TF.PPQ);
  return cum[f] + (tick - f) * (cum[f + 1] - cum[f]); }
// a clip's stretch: Repitch plays it faster or slower, Clean plays a render that keeps the pitch (made on the page, key below); both follow the project's tempo
const tfClipRate = (P, c) => c.wm && c.wm !== 'off' && c.bpm > 0 ? Math.max(.25, Math.min(4, P.bpm / c.bpm)) : 1;
const tfClipLen = (P, c) => c.d / tfClipRate(P, c);   // seconds it lasts on the song
const tfClipKey = (P, c) => c.wm === 'clean' && c.bpm > 0 ? 'x:c:' + c.s + ':' + (+c.so).toFixed(4) + ':' + (+c.d).toFixed(4) + ':' + tfClipRate(P, c).toFixed(5) : null;
// the song: the scenes with something in them, in order, each with its repeats
function tfSongOrder(P) { const o = []; P.scenes.forEach((s, i) => { if (tfHasNotes(s)) o.push({ scene: i, reps: Math.max(1, s.repeat | 0 || 1) }); }); return o; }

/* ---------- analyzer: 2048-point FFT folded into 64 log-spaced bands (25 Hz to 20 kHz), in dBFS ---------- */
class TFSpectrum {
  constructor(sr) {
    const N = this.N = 2048; this.re = new Float32Array(N); this.im = new Float32Array(N); this.out = new Float32Array(64);
    this.win = new Float32Array(N); for (let i = 0; i < N; i++) this.win[i] = .5 - .5 * Math.cos(2 * Math.PI * i / (N - 1));
    this.rev = new Uint16Array(N); for (let i = 0, j = 0; i < N; i++) { this.rev[i] = j; let b = N >> 1; while (j & b) { j ^= b; b >>= 1; } j |= b; }
    this.cs = new Float32Array(N / 2); this.sn = new Float32Array(N / 2); for (let i = 0; i < N / 2; i++) { this.cs[i] = Math.cos(2 * Math.PI * i / N); this.sn[i] = -Math.sin(2 * Math.PI * i / N); }
    this.k0 = new Uint16Array(64); this.k1 = new Uint16Array(64);
    for (let b = 0; b < 64; b++) { const f0 = 25 * Math.pow(800, b / 64), f1 = 25 * Math.pow(800, (b + 1) / 64);
      this.k0[b] = Math.max(1, Math.round(f0 * N / sr)); this.k1[b] = Math.max(this.k0[b], Math.min(N / 2 - 1, Math.round(f1 * N / sr))); }
  }
  run(buf, w) {
    const N = this.N, re = this.re, im = this.im, mask = N - 1;
    for (let i = 0; i < N; i++) { const j = this.rev[i]; re[j] = buf[(w + i) & mask] * this.win[i]; im[j] = 0; }
    for (let size = 2; size <= N; size <<= 1) { const half = size >> 1, step = N / size;
      for (let s = 0; s < N; s += size) for (let k = 0; k < half; k++) { const c = this.cs[k * step], sn = this.sn[k * step], a = s + k, b = a + half;
        const tr = re[b] * c - im[b] * sn, ti = re[b] * sn + im[b] * c; re[b] = re[a] - tr; im[b] = im[a] - ti; re[a] += tr; im[a] += ti; } }
    for (let b = 0; b < 64; b++) { let m = 0; for (let k = this.k0[b]; k <= this.k1[b]; k++) { const v = re[k] * re[k] + im[k] * im[k]; if (v > m) m = v; }
      this.out[b] = 20 * Math.log10(Math.sqrt(m) * 4 / N + 1e-9); }   // a full-scale sine reads 0 dB
    return this.out;
  }
}

/* ---------- the full analyzer (only while its sheet is open; each panel's work only while that panel is open) ----------
   mask: 1 loudness · 2 spectrum · 4 spectrogram (uses the spectrum) · 8 waveform · 16 stereo · 32 the spectrum's side line
   Loudness follows ITU-R BS.1770 / EBU R128: K-weighting, 400 ms momentary, 3 s short-term, gated integrated (−70 LUFS absolute, −10 LU relative),
   loudness range (EBU Tech 3342: short-term values, −20 LU relative gate, 10th to 95th percentile) and true peak (4× oversampled). */
function tfFFT(N) { const rev = new Uint16Array(N), cs = new Float32Array(N / 2), sn = new Float32Array(N / 2);
  for (let i = 0, j = 0; i < N; i++) { rev[i] = j; let b = N >> 1; while (j & b) { j ^= b; b >>= 1; } j |= b; }
  for (let i = 0; i < N / 2; i++) { cs[i] = Math.cos(2 * Math.PI * i / N); sn[i] = -Math.sin(2 * Math.PI * i / N); }
  return (re, im) => { for (let size = 2; size <= N; size <<= 1) { const half = size >> 1, step = N / size;
    for (let s = 0; s < N; s += size) for (let k = 0; k < half; k++) { const c = cs[k * step], si = sn[k * step], a = s + k, b = a + half;
      const tr = re[b] * c - im[b] * si, ti = re[b] * si + im[b] * c; re[b] = re[a] - tr; im[b] = im[a] - ti; re[a] += tr; im[a] += ti; } } }; }
const TF_AN_BANDS = 160, TF_AN_LO = 20, TF_AN_HI = 20000;
class TFAnalyzer {
  constructor(sr) {
    this.sr = sr; const N = this.N = 4096; this.rL = new Float32Array(N); this.rR = new Float32Array(N); this.w = 0;
    this.fft = tfFFT(N); this.rev = new Uint16Array(N); for (let i = 0, j = 0; i < N; i++) { this.rev[i] = j; let b = N >> 1; while (j & b) { j ^= b; b >>= 1; } j |= b; }
    this.win = new Float32Array(N); let ws = 0; for (let i = 0; i < N; i++) { this.win[i] = .5 - .5 * Math.cos(2 * Math.PI * i / (N - 1)); ws += this.win[i]; } this.wsum = ws;
    this.re = new Float32Array(N); this.im = new Float32Array(N); this.pM = new Float32Array(N / 2); this.pS = new Float32Array(N / 2);
    this.qL = new Float32Array(N); this.qR = new Float32Array(N); this.qw = 0; this.pQ = new Float32Array(N / 2); this.qOn = false;   // a reference channel's signal, for its spectrum laid over the mix
    this.bf = new Float32Array(TF_AN_BANDS + 1); for (let b = 0; b <= TF_AN_BANDS; b++) this.bf[b] = TF_AN_LO * Math.pow(TF_AN_HI / TF_AN_LO, b / TF_AN_BANDS) * N / sr;   // band edges in bins
    // K-weighting (the sample-rate-independent form of the BS.1770 filters)
    { let f0 = 1681.974450955533, G = 3.999843853973347, Q = .7071752369554196, K = Math.tan(Math.PI * f0 / sr), Vh = Math.pow(10, G / 20), Vb = Math.pow(Vh, .4996667741545416), a0 = 1 + K / Q + K * K;
      this.k1 = [(Vh + Vb * K / Q + K * K) / a0, 2 * (K * K - Vh) / a0, (Vh - Vb * K / Q + K * K) / a0, 2 * (K * K - 1) / a0, (1 - K / Q + K * K) / a0];
      f0 = 38.13547087602444; Q = .5003270373238773; K = Math.tan(Math.PI * f0 / sr); const d = 1 + K / Q + K * K;
      this.k2 = [1, -2, 1, 2 * (K * K - 1) / d, (1 - K / Q + K * K) / d]; }
    this.kz = new Float64Array(8); this.bl = Math.round(sr * .1);
    // true peak: 4× polyphase interpolation (48-tap windowed sinc)
    const T = 48; this.tp = new Float32Array(T); for (let n = 0; n < T; n++) { const x = (n - (T - 1) / 2) / 4, w = .42 - .5 * Math.cos(2 * Math.PI * n / (T - 1)) + .08 * Math.cos(4 * Math.PI * n / (T - 1)); this.tp[n] = (x === 0 ? 1 : Math.sin(Math.PI * x) / (Math.PI * x)) * w; }
    this.tH = [new Float32Array(T / 2), new Float32Array(T / 2)]; this.tw = 0;   // each channel's last 12 samples, stored twice so a window never wraps
    this.colN = Math.max(64, Math.round(sr * .005)); this.vs = new Float32Array(2048); this.vw = 0;
    this.resetLoud(); this.resetCols();
  }
  resetLoud() { this.blk = 0; this.bn = 0; this.bE = new Float64Array(30); this.bW = 0; this.bc = 0; this.hI = new Float64Array(900); this.hIe = new Float64Array(900); this.hS = new Float64Array(900); this.hSe = new Float64Array(900);
    this.tpMax = 0; this.spMax = 0; this.hist = []; }
  resetCols() { this.cAcc = 0; this.cMin = 1; this.cMax = -1; this.cLo = 0; this.cMid = 0; this.cHi = 0; this.l1 = 0; this.l2 = 0; this.cols = []; this.cLL = 0; this.cRR = 0; this.cLR = 0; this.cMM = 0; this.cSS = 0; }
  feed(L, R, m, mask) {
    const k1 = this.k1, k2 = this.k2, z = this.kz, rL = this.rL, rR = this.rR, Nm = this.N - 1, tp = this.tp, tH = this.tH;
    const aLo = 1 - Math.exp(-2 * Math.PI * 250 / this.sr), aHi = 1 - Math.exp(-2 * Math.PI * 4000 / this.sr);
    for (let i = 0; i < m; i++) { const l = L[i], r = R[i]; rL[this.w] = l; rR[this.w] = r; this.w = (this.w + 1) & Nm;
      if (mask & 1) {   // K-weighted energy into 100 ms blocks, and the true peak
        let e = 0; for (let c = 0; c < 2; c++) { const x = c ? r : l, o = c * 4;
          const y1 = k1[0] * x + z[o]; z[o] = k1[1] * x - k1[3] * y1 + z[o + 1]; z[o + 1] = k1[2] * x - k1[4] * y1;
          const y2 = y1 + z[o + 2]; z[o + 2] = -2 * y1 - k2[3] * y2 + z[o + 3]; z[o + 3] = y1 - k2[4] * y2; e += y2 * y2; }
        this.blk += e; if (++this.bn >= this.bl) this.block();
        const a = Math.max(Math.abs(l), Math.abs(r)); if (a > this.spMax) this.spMax = a;
        const P = 12, w0 = this.tw; tH[0][w0] = tH[0][w0 + P] = l; tH[1][w0] = tH[1][w0 + P] = r; this.tw = (w0 + 1) % P;
        if (a > this.tpMax * .7) for (let c = 0; c < 2; c++) { const hb = tH[c], e = w0 + P; for (let ph = 0; ph < 4; ph++) { let acc = 0; for (let k = 0; k < P; k++) acc += tp[k * 4 + ph] * hb[e - k]; if (acc < 0) acc = -acc; if (acc > this.tpMax) this.tpMax = acc; } } }   // only near the running peak can a new true peak hide
      if (mask & 8) { const mo = (l + r) * .5; this.l1 += (mo - this.l1) * aLo; this.l2 += (mo - this.l2) * aHi; const lo = this.l1, hi = mo - this.l2, mi = this.l2 - this.l1;
        if (mo < this.cMin) this.cMin = mo; if (mo > this.cMax) this.cMax = mo; this.cLo += lo * lo; this.cMid += mi * mi; this.cHi += hi * hi;
        if (++this.cAcc >= this.colN) { if (this.cols.length < 600) this.cols.push(this.cMin, this.cMax, Math.sqrt(this.cLo / this.cAcc), Math.sqrt(this.cMid / this.cAcc), Math.sqrt(this.cHi / this.cAcc)); this.cAcc = 0; this.cMin = 1; this.cMax = -1; this.cLo = this.cMid = this.cHi = 0; } }
      if (mask & 16) { this.cLL += l * l; this.cRR += r * r; this.cLR += l * r; const M = (l + r) * .5, S = (l - r) * .5; this.cMM += M * M; this.cSS += S * S;
        if (i & 1) { this.vs[this.vw] = l; this.vs[this.vw + 1] = r; this.vw = (this.vw + 2) & 2047; } } }
  }
  block() {   // every 100 ms: momentary (last 4 blocks) feeds the integrated gate, short-term (last 30) the range
    const L = x => -.691 + 10 * Math.log10(x + 1e-20), bin = l => Math.max(0, Math.min(899, Math.round((l + 80) * 10)));
    this.bE[this.bW] = this.blk / this.bn; this.bW = (this.bW + 1) % 30; this.bc++; this.blk = 0; this.bn = 0;
    const mean = n => { let s = 0; for (let k = 1; k <= n; k++) s += this.bE[(this.bW - k + 30) % 30]; return s / n; };
    if (this.bc >= 4) { const e = mean(4), l = L(e); this.mom = l; if (l > -70) { const b = bin(l); this.hI[b]++; this.hIe[b] += e; } } else this.mom = -120;
    if (this.bc >= 30) { const e = mean(30), l = L(e); this.st = l; if (l > -70) { const b = bin(l); this.hS[b]++; this.hSe[b] += e; } } else this.st = this.bc >= 4 ? L(mean(this.bc)) : -120;
    this.hist.push(this.st, this.mom);
  }
  integrated() { const L = x => -.691 + 10 * Math.log10(x + 1e-20); let n = 0, e = 0; for (let b = 0; b < 900; b++) { n += this.hI[b]; e += this.hIe[b]; } if (!n) return -120;
    const rel = L(e / n) - 10, b0 = Math.max(0, Math.round((rel + 80) * 10)); n = 0; e = 0; for (let b = b0; b < 900; b++) { n += this.hI[b]; e += this.hIe[b]; } return n ? L(e / n) : -120; }
  range() { const L = x => -.691 + 10 * Math.log10(x + 1e-20); let n = 0, e = 0; for (let b = 0; b < 900; b++) { n += this.hS[b]; e += this.hSe[b]; } if (n < 2) return 0;
    const b0 = Math.max(0, Math.round((L(e / n) - 20 + 80) * 10)); let tot = 0; for (let b = b0; b < 900; b++) tot += this.hS[b]; if (tot < 2) return 0;
    const pc = q => { let acc = 0; for (let b = b0; b < 900; b++) { acc += this.hS[b]; if (acc >= q * tot) return b / 10 - 80; } return 0; }; return pc(.95) - pc(.10); }
  feedRef(L, R, m) { const Nm = this.N - 1; for (let i = 0; i < m; i++) { this.qL[this.qw] = L[i]; this.qR[this.qw] = R[i]; this.qw = (this.qw + 1) & Nm; } this.qOn = true; }
  spectrum(side, ref) {   // mid and side power (side only when it's shown) and the reference's mid, smoothed into 160 log bands (bands narrower than a bin read the bins around them)
    const N = this.N, re = this.re, im = this.im, win = this.win, rev = this.rev, g = 2 / this.wsum, out = new Float32Array(TF_AN_BANDS * (ref ? 3 : 2));
    const runs = [[0, this.pM]]; if (side) runs.push([1, this.pS]); if (ref) runs.push([2, this.pQ]);
    for (const [k, pw] of runs) { const rl = k === 2 ? this.qL : this.rL, rr = k === 2 ? this.qR : this.rR, w = k === 2 ? this.qw : this.w;
      for (let i = 0; i < N; i++) { const j = rev[i], a = rl[(w + i) & (N - 1)], b = rr[(w + i) & (N - 1)]; re[j] = (k === 1 ? (a - b) : (a + b)) * .5 * win[i]; im[j] = 0; }
      this.fft(re, im); for (let i = 0; i < N / 2; i++) pw[i] = (re[i] * re[i] + im[i] * im[i]) * g * g;
      for (let b = 0; b < TF_AN_BANDS; b++) { const a = this.bf[b], c = this.bf[b + 1]; let p;
        if (c - a < 1) { const x = (a + c) / 2, i0 = Math.floor(x), f = x - i0; p = pw[i0] + (pw[Math.min(N / 2 - 1, i0 + 1)] - pw[i0]) * f; }
        else { let s = 0, n = 0; for (let i = Math.ceil(a); i < c; i++) { s += pw[i]; n++; } p = n ? s / n : pw[Math.round(a)]; }
        out[k * TF_AN_BANDS + b] = 10 * Math.log10(p + 1e-12); } }
    return out; }
  report(mask) {
    const r = { mask };
    if (mask & 1) { r.loud = [this.mom ?? -120, this.st ?? -120, this.integrated(), this.range(), 20 * Math.log10(this.tpMax + 1e-9), 20 * Math.log10(this.spMax + 1e-9)]; r.hist = this.hist; this.hist = []; }
    if (mask & 6) r.spec = this.spectrum(mask & 32, this.qOn);
    if (mask & 8) { r.cols = this.cols; this.cols = []; }
    if (mask & 16) { const d = Math.sqrt(this.cLL * this.cRR); r.st = [d > 1e-12 ? this.cLR / d : 0, this.cMM + this.cSS > 1e-12 ? this.cSS / (this.cMM + this.cSS) : 0, this.cLL + this.cRR > 1e-12 ? (this.cRR - this.cLL) / (this.cLL + this.cRR) : 0];
      this.cLL = this.cRR = this.cLR = this.cMM = this.cSS = 0; r.vs = Array.from(this.vs); }
    return r; }
}

class TFHeap {
  constructor() { this.a = []; }
  get size() { return this.a.length; }
  clear() { this.a.length = 0; }
  peek() { return this.a[0]; }
  push(e) { const a = this.a; a.push(e); let i = a.length - 1; while (i > 0) { const p = (i - 1) >> 1; if (a[p].time <= e.time) break; a[i] = a[p]; i = p; } a[i] = e; }
  pop() {
    const a = this.a, top = a[0], last = a.pop();
    if (a.length) {
      let i = 0; const n = a.length;
      for (;;) { const l = 2 * i + 1, r = l + 1; let m = -1, mt = last.time;
        if (l < n && a[l].time < mt) { m = l; mt = a[l].time; }
        if (r < n && a[r].time < mt) m = r;
        if (m < 0) break; a[i] = a[m]; i = m; }
      a[i] = last;
    }
    return top;
  }
}

const TF_WAVED = new Set([1, 9, 13, 16]);   // the effects whose screens scroll their last seconds: Compressor, Clipper, Limiter, Gate (the Ducker has its own)
class TFHost {
  constructor(ex, sr, post) {
    this.ex = ex; this.sr = sr; this.post = post || null; ex.tf_init(sr); if (ex.tf_warm) ex.tf_warm();
    this.P = null; this.sm = new Map();
    this.fxT = []; this.woke = new Set(); for (let c = 0; c < TF.NCH; c++) this.fxT.push([-1, -1, -1, -1, -1, -1, -1, -1, -1, -1]);
    this.duck = []; this.playing = false; this.loop = 'scene'; this.heap = new TFHeap(); this.fpend = new Map(); this.marks = []; this.arps = new Map(); this.arpOut = []; this.now = 0;
    this.ah = null; this.pending = null; this.LA = Math.round(0.02 * sr);
    this.live = new Set(); this.autoOn = new Set(); this.fresh = new Map(); this.pos = null; this.idx = []; this.pfHeld = Array.from({ length: 16 }, () => new Set()); this.pfReady = false; this.pfSeen = 0;
    this.click = { on: false, vol: .5 }; this.idleSent = false;   // the click is live-only: offline renders never turn it on
    this.flashes = []; this.flashT = []; this.cpuMs = 0; this.cpuBlocks = 0; this.lastReport = 0; this.tap = -1; this.buf = null;
  }
  views() {
    const ex = this.ex, b = ex.memory.buffer;
    if (b !== this.buf || this.vTap !== this.tap) {
      this.buf = b; this.vTap = this.tap;
      this.vL = new Float32Array(b, this.tap >= 0 ? ex.tf_key_l(this.tap) : ex.tf_out_l(), 128);
      this.vR = new Float32Array(b, this.tap >= 0 ? ex.tf_key_r(this.tap) : ex.tf_out_r(), 128);
      this.vPk = new Float32Array(b, ex.tf_ch_peaks(), TF.NCH * 2);   // left, right per channel
    }
  }
  msg(m) {
    const P = this.P;
    switch (m.t) {
      case 'project': this.P = m.P; this.idx = []; this.pfDrop(true); this.syncAll(); this.pfSync(); break;
      case 'scene': P.scenes[m.i] = m.v; this.idx[m.i] = null; this.fresh.set(m.i, this.now); if (!this.pfReady && tfPfxNotes(m.v)) this.pfArm(); break;
      case 'pad': { const o = P.pads[m.i]; if (!o || o.swg !== m.v.swg || o.swq !== m.v.swq || o.tim !== m.v.tim) this.idx = []; P.pads[m.i] = m.v; this.syncPad(m.i); break; }   // its groove changed: re-time the notes
      case 'chan': P.chans[m.i] = m.v; this.syncChan(m.i); this.syncMutes(); this.buildDuck(); break;
      case 'chans': for (const [i, v] of m.v) { P.chans[i] = v; this.syncChan(i); } this.syncMutes(); this.buildDuck(); break;
      case 'song': if (m.v.swing !== P.swing || (m.v.swq || 24) !== (P.swq || 24) || (m.v.bpm !== P.bpm && P.pads.some(p => p.tim))) this.idx = []; Object.assign(P, m.v); this.ex.tf_set_bpm(P.bpm); break;
      case 'sample': this.addSample(m.key, m.data, m.frames, m.ch, m.sr); break;
      case 'ins': this.setIns(m.key, m.zones); break;
      case 'wtable': this.addTable(m.key, m.F, m.lv, m.fund); break;
      case 'sampleDel': this.removeSample(m.key); break;
      case 'tableDel': { const id = this.wtm && this.wtm.get(m.key); if (id) { this.ex.tf_wt_free(id); this.wtm.delete(m.key); if (this.wtLeft) this.wtLeft.delete(m.key); } break; }
      // big sounds and tables arrive in pieces, a few per block, so copying them never holds up the sound
      case 'sampleStart': { this.removeSample(m.key); this.pendS = this.pendS || new Map(); const old = this.pendS.get(m.key); if (old) this.ex.tf_free(old.ptr);
        const ptr = this.ex.tf_malloc(m.n * 2); if (!ptr) { this.post && this.post({ t: 'oom', key: m.key }); break; } this.pendS.set(m.key, { ptr, n: m.n, frames: m.frames, ch: m.ch, sr: m.sr }); break; }
      case 'sampleData': { const q = this.pendS && this.pendS.get(m.key); if (q && m.off >= 0 && m.off + m.data.length <= q.n) new Int16Array(this.ex.memory.buffer, q.ptr + m.off * 2, m.data.length).set(m.data); break; }
      case 'sampleEnd': { const q = this.pendS && this.pendS.get(m.key); if (q) { this.pendS.delete(m.key); this.finishSample(m.key, q.ptr, q.frames, q.ch, q.sr); } break; }
      case 'wtNew': this.newTable(m.key, m.F, m.fund, m.levels); break;
      case 'wtLevel': this.tableLevel(m.key, m.l, m.data); break;
      case 'play': this.start(m.scene, m.loop, m.count || 0, m.from || 0, m.lead || 0); break;
      case 'range': this.range = m.v && m.v.b > m.v.a ? { scene: m.v.scene | 0, a: Math.max(0, +m.v.a), b: +m.v.b } : null; break;   // a loop range inside one scene (the timeline's loop)
      case 'click': this.click = { on: !!m.on, vol: Math.max(0, Math.min(1, +m.vol || 0)) }; if (m.on) this.makeClicks(); break;
      case 'stop': this.stop(false); break;
      case 'key': this.key = { root: +m.root || 0, iv: Array.isArray(m.iv) && m.iv.length ? m.iv.map(Number) : [0, 2, 3, 5, 7, 8, 10] }; if (this.ex.tf_syn_key) this.ex.tf_syn_key(this.key.iv.reduce((a, x) => a | 1 << ((this.key.root + x) % 12 + 12) % 12, 0)); if (P) P.chans.forEach((C, c) => (C.fx || []).forEach((f, s) => { if (f && f.type === 25) this.resoKey(c, s); })); break;
      case 'soft': break;   // (there used to be a fade-in on the first sound after waking: it softened that hit, so it's gone)
      case 'pending': this.pending = m.scene; break;
      case 'loop': this.loop = m.v; break;
      case 'hit': this.hit(m); break;
      case 'pfArm': this.pfArm(); break;
      case 'pfx': this.pfArm(); this.pfKey(m.k, m.on, 'l' + m.tag, 0); break;   // a played effect under a finger
      case 'pfv': P.pfx = m.v; this.pfSync(); break;
      case 'arp': this.arpStart(m); break;
      case 'arpStop': this.arps.delete(m.tag); break;
      case 'synp': { const pad = P.pads[m.pad], p = TFSYN_ID[m.id]; if (!p || !(Number.isFinite(m.v) || (p.k === 'opt' && p.a.includes(m.v)))) break; if (pad && pad.syn && p) { pad.syn.p[m.id] = m.v; this.ex.tf_syn_param(m.pad, p.i, tfSynNorm(p, m.v)); } break; }
      case 'rel': this.ex.tf_voice_release(m.tag, m.rel); for (const e of this.heap.a) if (e.k === 5 && e.tag === m.tag) e.dead = 1; break;
      case 'live': if (m.on) this.live.add(m.key); else this.live.delete(m.key); break;
      case 'param': if (!Number.isFinite(m.v)) break; tfSetBase(P, m.key, m.v); this.applyKey(m.key, m.v); break;
      case 'preview': this.preview(m.key); break;
      case 'panic': this.panic(); break;
      case 'scope': this.visErr = false; this.setScope(m); break;
      case 'grains': this.gw = m.pad == null ? -1 : m.pad | 0; this.gwE = []; if (this.ex.tf_syn_gwatch) this.ex.tf_syn_gwatch(this.gw); break;   // the Granular screen: this pad's grains as they start
      case 'anReset': if (this.an) this.an.resetLoud(); break;
      case 'monitor': { if (!this.ex.tf_mon) break; this.ex.tf_mon(m.mode | 0); const ph = TF_PHONES[m.phones];   // live output only: exports never get this message
        if (ph) { ph.bands.forEach((b, k) => this.ex.tf_mon_band(k, ...tfBiquad(b[0], b[1], b[2], b[3], this.sr))); this.ex.tf_mon_eq(ph.bands.length, Math.pow(10, ph.pre / 20)); } else this.ex.tf_mon_eq(0, 1); break; }
    }
  }
  /* ---------- the bank of effects you play (dsp/perf.inc) ----------
     Each one is on while anyone holds it: fingers ('l' and a tag) and notes of the song ('n' and one) count alike. */
  pfArm() { if (!this.pfReady && this.ex.tf_pfx_arm) this.pfReady = !!this.ex.tf_pfx_arm(); }
  pfSync() { if (!this.ex.tf_pfx_set) return; const v = this.P && this.P.pfx; if (Array.isArray(v)) v.forEach((a, k) => a.forEach((x, i) => this.ex.tf_pfx_set(k, i, tfPfxReal(k, i, x)))); if (!this.pfReady && this.P && this.P.scenes.some(tfPfxNotes)) this.pfArm(); }
  pfKey(k, on, tag, off) { if (!(k >= 0 && k < 16) || !this.pfReady) return; const H = this.pfHeld[k], was = H.size; if (on) { H.add(tag); if (tag[0] === 'n') this.pfSeen |= 1 << k; if (!was || tag[0] === 'l') this.ex.tf_pfx(k, 1, off); } else if (H.delete(tag) && !H.size) this.ex.tf_pfx(k, 0, off); }   // (a note never starts over what a finger is holding)
  pfNotes() { let m = this.pfSeen; this.pfSeen = 0; this.pfHeld.forEach((H, k) => { for (const t of H) if (t[0] === 'n') { m |= 1 << k; break; } }); return m; }   // which ones notes are playing, so their pads light
  pfDrop(all, off = 0) { this.pfHeld.forEach((H, k) => { const n = H.size; for (const t of [...H]) if (all || t[0] === 'n') H.delete(t); if (n && !H.size && this.pfReady) this.ex.tf_pfx(k, 0, off); }); }   // the song stops or jumps: its notes let go, fingers keep theirs
  /* ---------- parameters & routing ---------- */
  applyKey(k, v) {
    const { c, s, i } = tfParseKey(k), ex = this.ex;
    if (v == null || !(v === v) || s === -4) return;   // tempo is followed by the scheduler, not set here
    if (s === -1) { if (i === 0) ex.tf_ch_set(c, 0, tfFaderGain(v)); else if (i === 1) ex.tf_ch_set(c, 1, v * 2 - 1); else if (i === 4) ex.tf_ch_set(c, 9, tfConsoleOn(this.P) && !(c < TF.NPAD && this.frozen(c)) ? v : 0); else if (i === 5) ex.tf_ch_set(c, 11, tfFaderGain(v)); else if (i === 6) ex.tf_ch_set(c, 14, tfFaderGain(v)); else ex.tf_ch_set(c, i, tfSendGain(v)); }   // drive (i 4): a frozen pad has it in its render
    else if (s === -2 && i === 2) { const p = this.P.pads[c]; ex.tf_ch_bend(c, (v * 2 - 1) * ((p && p.bendR) || 2), v * 2 - 1); }   // pitch bend: ± the pad's bend range
    else if (s === -3) { if (ex.tf_syn_param) ex.tf_syn_param(c, i, v); }
    else if (s === -2) { if (this.frozen(c)) return; ex.tf_ch_set(c, i === 0 ? 5 : 6, i === 0 ? 20 * Math.pow(1000, v) : 0.7 + v * v * 18); }
    else { if (s >= TF.NSLOT && this.fxT[c][s] < 0 && !this.woke.has(c * 2 + s) && tfSlotFx(this.P, this.P.chans[c], s)) { this.woke.add(c * 2 + s); this.syncChan(c); }   // the first time it's used: its slot fills (and stays filled)
      if (i !== -1) ex.tf_fx_param(c, s, i, v); else if (!this.frozen(c)) ex.tf_fx_on(c, s, v >= .5 ? 1 : 0); }
  }
  // the song's key for the Resonator: root, then the scale's steps (sent by the page, which knows the scales)
  resoKey(c, s) { const ptr = this.ex.tf_fx_tab(c, s); if (!ptr) return; const T = new Float32Array(this.ex.memory.buffer, ptr, 256), k = this.key || { root: 0, iv: [0, 2, 3, 5, 7, 8, 10] };
    T.fill(0); T[0] = ((k.root | 0) % 12 + 12) % 12; T[1] = Math.min(12, k.iv.length); k.iv.slice(0, 12).forEach((v, i) => { T[2 + i] = v; }); }
  frozen(pi) { const p = this.P.pads[pi]; return !!(p && p.frz); }
  syncChan(c) {
    const ex = this.ex, C = this.P.chans[c], frz = c < TF.NPAD && this.frozen(c);
    ex.tf_ch_route(c, tfDest(this.P, c));
    for (let i = 0; i < 7; i++) this.applyKey(c + '.-1.' + i, [C.vol, C.pan, C.sa, C.sb, C.drv || 0, C.pdl == null ? .85 : C.pdl, C.pwl == null ? .85 : C.pwl][i]);
    ex.tf_ch_set(c, 12, C.par ? C.par[0] : -1); ex.tf_ch_set(c, 13, C.par ? C.par[1] : -1);   // the parallel section (slots, first to last)
    ex.tf_ch_set(c, 7, C.eq && C.eq.post ? 1 : 0); ex.tf_ch_set(c, 10, (this.P.cv >= 2 ? { clean: 4, punchy: 5, warm: 6, crunchy: 7 } : { punchy: 1, warm: 2 })[this.P.console] || 0);   // whose Drive it is
    for (let s = 0; s < TF.NSLOT + 2; s++) {
      let f = tfSlotFx(this.P, C, s); if (f && s >= TF.NSLOT && this.P.cv >= 2 && !this.woke.has(c * 2 + s) && tfConIdle(f)) f = null;
      const vca = f && s === TF.NSLOT + 1 && f.type === 1 && f.mode === 3, t = !f ? -1 : vca ? 41 : f.type, mode = f && !vca ? (f.mode | 0) : 0, gen = f ? (f.v | 0) & 15 : 0, id = t < 0 ? -1 : (gen << 12) + t * 16 + mode;   // an effect slot is identified by type and mode; Clean's compressor is its own design (41) with the VCA's controls
      if (id !== this.fxT[c][s]) { let ok = ex.tf_fx_type(c, s, t < 0 ? t : t | gen << 8); if (ok && t >= 0 && mode) ok = ex.tf_fx_mode(c, s, mode);
        this.fxT[c][s] = ok ? id : -1; if (!ok && t >= 0 && this.post) this.post({ t: 'oom' }); }
      if (f && ex.tf_fx_tab && f.type === 25) this.resoKey(c, s);   // the Resonator plays in the song's key
      if (f && ex.tf_fx_tab && f.type === 2) { const ptr = ex.tf_fx_tab(c, s); if (ptr) { const T = new Float32Array(ex.memory.buffer, ptr, 256); if (f.lfo && f.lfo.length) { const t = tfLfoTable(f.lfo); for (let i = 0; i < 256; i++) T[i] = (t[i] + 1) * .5; } else T.fill(0); } }   // a filter's drawn LFO (empty: a sine)
      if (f && ex.tf_fx_tab && (f.type === 19 || f.type === 21)) { const ptr = ex.tf_fx_tab(c, s); if (ptr) { const T = new Float32Array(ex.memory.buffer, ptr, 256);   // the Shaper's shape (0..1) or the Step FX pattern
        if (f.type === 19) { const t = tfLfoTable(f.lfo); for (let i = 0; i < 256; i++) T[i] = (t[i] + 1) * .5; } else { T.fill(0); (f.steps || []).forEach((v, i) => { if (i < 16) T[i] = v; }); } } }
      if (f) { for (let i = 0; i < f.p.length; i++) ex.tf_fx_param(c, s, i, f.p[i]); ex.tf_fx_on(c, s, f.on && !frz ? 1 : 0); ex.tf_fx_key(c, s, (f.type === 6 || f.type === 16) && f.key != null ? f.key : -1); }
    }
    if (c < TF.NPAD) this.syncFxRoutes(c);   // a synth pad's routes onto its effects follow the chain (moved, removed, changed)
  }
  syncPad(i) {
    const p = this.P.pads[i];
    if (this.frozen(i)) { this.ex.tf_ch_set(i, 5, 20000); this.ex.tf_ch_set(i, 6, 0.707); }
    else { this.applyKey(i + '.-2.0', p.cut); this.applyKey(i + '.-2.1', p.res); }
    this.applyKey(i + '.-2.2', p.bend == null ? .5 : p.bend);
    this.ex.tf_ch_fenv(i, p.fenv && !this.frozen(i) && (p.src === 'sample' || p.src === 'drum') ? p.fenv : 0, p.fdec || .3);   // the filter's envelope runs in a sample's own voices
    this.ex.tf_ch_set(i, 15, this.frozen(i) ? 3 : TF_FT.indexOf(p.ft) > 0 ? TF_FT.indexOf(p.ft) : 0);   // the filter's kind (a frozen pad has it in its render)
    this.syncChan(i);
    this.syncSynth(i);
  }
  syncMutes() {
    const P = this.P, C = P.chans, any = C.some(c => c.solo), keep = new Set();
    if (any) {
      const path = c => { const a = [c]; let d = tfDest(P, c); while (d >= 0 && d !== TF.SPEAKER) { a.push(d); d = tfDest(P, d); } return a; };
      const solo = new Set(); C.forEach((c, i) => { if (c.solo) solo.add(i); });
      for (let c = 0; c < TF.NCH; c++) { const p = path(c); if (p.some(x => solo.has(x))) p.forEach(x => keep.add(x)); }
      keep.add(TF.R0); keep.add(TF.R0 + 1); keep.add(TF.MASTER);
    }
    for (let c = 0; c < TF.NCH; c++) this.ex.tf_ch_set(c, 4, C[c].mute || (any && !keep.has(c)) ? 0 : 1);
  }
  buildDuck() {
    const d = []; for (let i = 0; i < TF.NPAD; i++) d.push(null);
    this.P.chans.forEach((C, c) => C.fx.forEach((f, s) => {
      if (!f || f.type !== 6 || !f.on || Math.round(f.p[0]) !== 0 || !f.trig) return;
      const la = Math.round(f.p[6] * 20 / 1000 * this.sr);
      for (const pi of f.trig) if (pi >= 0 && pi < TF.NPAD) (d[pi] = d[pi] || []).push({ c, s, la });
    }));
    this.duck = d;
  }
  syncAll() {
    this.ex.tf_set_bpm(this.P.bpm);
    this.woke.clear(); for (const s of this.P.scenes) for (const k in s.auto) { const q = tfParseKey(k); if (q.s >= TF.NSLOT) this.woke.add(q.c * 2 + q.s); }   // what the song itself moves is there from the start
    for (let c = 0; c < TF.NCH; c++) this.syncChan(c);
    for (let i = 0; i < TF.NPAD; i++) this.syncPad(i);
    this.syncMutes(); this.buildDuck();
  }
  /* ---------- samples & voices ---------- */
  addSample(key, data, frames, ch, sr) {
    this.removeSample(key);
    const ex = this.ex, ptr = ex.tf_malloc(data.byteLength); if (!ptr) { this.post && this.post({ t: 'oom', key }); return; }
    new Int16Array(ex.memory.buffer, ptr, data.length).set(data); this.finishSample(key, ptr, frames, ch, sr);
  }
  finishSample(key, ptr, frames, ch, sr) { const ex = this.ex;
    const id = ex.tf_sample_add(ptr, frames, ch, sr);
    if (id) this.sm.set(key, { id, frames, sr }); else ex.tf_free(ptr);
    if (id && this.P) this.P.pads.forEach((p, pi) => { if (p && p.src === 'synth' && p.syn && (((p.syn.eng === 'gr' || p.syn.eng === 'sfx') && p.syn.gr && p.syn.gr.src === key) || (p.syn.eng === 'ins' && p.syn.ins === key))) this.syncSynth(pi); });   // a granular source or an instrument arrived
  }
  /* ---------- wavetables (prepared on the main thread): copied into the engine once, shared by every pad that uses them ---------- */
  // a table in pieces: made empty with its fundamentals, then filled a level at a time; pads using it pick it up when the last level is in
  newTable(key, F, fund, levels) { const ex = this.ex; if (!ex.tf_wt_new) return; this.wtm = this.wtm || new Map(); const old = this.wtm.get(key); if (old) { ex.tf_wt_free(old); this.wtm.delete(key); }
    const id = ex.tf_wt_new(F); if (!id) { this.post && this.post({ t: 'oom', key }); return; } new Float32Array(ex.memory.buffer, ex.tf_wt_fund(id), F * 2).set(fund); this.wtm.set(key, id); (this.wtLeft = this.wtLeft || new Map()).set(key, levels); }
  tableLevel(key, l, data) { const id = this.wtm && this.wtm.get(key); if (!id) return; const ptr = this.ex.tf_wt_lv(id, l); if (ptr) new Float32Array(this.ex.memory.buffer, ptr, data.length).set(data);
    const left = (this.wtLeft.get(key) || 1) - 1; this.wtLeft.set(key, left);
    if (left <= 0 && this.P) this.P.pads.forEach((p, pi) => { if (p && p.src === 'synth' && p.syn && p.syn.eng === 'wt' && p.syn.wt && (p.syn.wt.a === key || p.syn.wt.b === key)) this.syncSynth(pi); }); }
  addTable(key, F, lv, fund) {
    const ex = this.ex; if (!ex.tf_wt_new) return; this.wtm = this.wtm || new Map(); const old = this.wtm.get(key); if (old) { ex.tf_wt_free(old); this.wtm.delete(key); }
    const id = ex.tf_wt_new(F); if (!id) { this.post && this.post({ t: 'oom', key }); return; }
    for (let l = 0; l < lv.length; l++) { const ptr = ex.tf_wt_lv(id, l); if (ptr) new Float32Array(ex.memory.buffer, ptr, lv[l].length).set(lv[l]); }
    new Float32Array(ex.memory.buffer, ex.tf_wt_fund(id), F * 2).set(fund); this.wtm.set(key, id);
    if (this.P) this.P.pads.forEach((p, pi) => { if (p && p.src === 'synth' && p.syn && p.syn.eng === 'wt' && p.syn.wt && (p.syn.wt.a === key || p.syn.wt.b === key)) this.syncSynth(pi); });
  }
  // instruments: one sample per instrument (zones back to back) plus its zone table, sent by the app before the sample
  setIns(key, zones) { (this.insZ = this.insZ || new Map()).set(key, zones); }
  removeSample(key) { const e = this.sm.get(key); if (e) { this.ex.tf_sample_remove(e.id); this.sm.delete(key); } const q = this.pendS && this.pendS.get(key); if (q) { this.ex.tf_free(q.ptr); this.pendS.delete(key); } }
  /* ---------- synth pads: push the patch into the engine (parameters 0..1, drawn LFOs as tables, routes) ---------- */
  syncSynth(pi) {
    const ex = this.ex, pad = this.P.pads[pi]; if (!ex.tf_syn_on) return;
    const on = !!(pad && pad.src === 'synth' && pad.syn); if (!on) { if (this.synOn && this.synOn[pi]) ex.tf_syn_on(pi, 0); if (this.synOn) this.synOn[pi] = 0; return; }
    (this.synOn = this.synOn || [])[pi] = 1; const S = pad.syn;
    for (const p of TFSYN) ex.tf_syn_param(pi, p.i, tfSynNorm(p, p.id === 'eng' ? (TF_ENGS[S.eng] || 'Analog') : S.p ? S.p[p.id] : undefined));
    if (ex.tf_syn_gr) { const g = S.gr && S.gr.src && this.sm.get(S.gr.src); ex.tf_syn_gr(pi, (S.eng === 'gr' || S.eng === 'sfx') && g ? g.id : 0); }
    if (ex.tf_syn_lane) { const X = S.eng === 'sfx' && S.xc; let m = 0; if (X) TF_LANES.forEach((k, i) => { if (!Array.isArray(X[k]) || X[k].length < 2) return; const ptr = ex.tf_syn_lane(pi, i); if (ptr) { new Float32Array(ex.memory.buffer, ptr, 257).set(tfLaneTable(X[k])); m |= 1 << i; } }); ex.tf_syn_lanes(pi, m); }
    if (ex.tf_syn_ins) { const e = S.eng === 'ins' && S.ins && this.sm.get(S.ins), Z = e && this.insZ && this.insZ.get(S.ins); ex.tf_syn_ins(pi, Z ? e.id : 0, Z ? Math.min(Z.length, 512) : 0);
      const many = !!(Z && Z[0] && Z[0].x && ex.tf_syn_insx); if (ex.tf_syn_insx) ex.tf_syn_insx(pi, many ? 1 : 0); const at = this.insAt = this.insAt || [];   // from a sound bank: its zones are layered and shaped (dsp/layers.inc)
      if (Z && at[pi] !== Z) { at[pi] = Z; Z.slice(0, 512).forEach((z, k) => { ex.tf_syn_zone(pi, k, z.root, z.lo, z.hi, z.vlo, z.vhi, z.st, z.en, z.ls, z.le, z.g == null ? 1 : z.g); if (many) { ex.tf_syn_zonex(pi, k, ...z.x); ex.tf_syn_zonef(pi, k, ...(z.f || [20000, .7071, 0, 0, 0, 0, 0, 1, 1])); if (z.m) for (const r of z.m) ex.tf_syn_zonem(pi, k, ...r); } }); } }
    if (ex.tf_syn_wt) { const W = S.wt || {}, id = k => (k && this.wtm && this.wtm.get(k)) || 0; ex.tf_syn_wt(pi, 0, id(W.a)); ex.tf_syn_wt(pi, 1, id(W.b)); }
    for (let k = 0; k < 4; k++) { const ptr = ex.tf_syn_lfo(pi, k); if (ptr) new Float32Array(ex.memory.buffer, ptr, 256).set(tfLfoTable(S.lfo && S.lfo[k])); }
    const mods = (S.mods || []).filter(r => TFSYN_ID[r.d] && r.s >= 0 && r.s < TF_SRC.length).slice(0, 32); ex.tf_syn_routes(pi, mods.length);
    mods.forEach((r, k) => ex.tf_syn_route(pi, k, r.s, TFSYN_ID[r.d].i, r.a || 0, r.c || 0, r.v == null ? -1 : r.v));
    this.syncFxRoutes(pi);
    ex.tf_syn_voice(pi, ['poly', 'mono', 'legato'].indexOf(pad.voice || 'poly'), pad.poly || 8, pad.glide || 0);
    ex.tf_syn_on(pi, 1 | ((S.v | 0) & 15) << 8);
  }
  // routes from a synth pad's sources onto its own insert effects: d = 'fx:<slot>:<param>'; one that points at nothing (a removed effect) is skipped
  syncFxRoutes(pi) { const ex = this.ex, pad = this.P && this.P.pads[pi]; if (!ex.tf_syn_fxroutes || !pad || pad.src !== 'synth' || !pad.syn) return;
    const C = this.P.chans[pi], rs = (pad.syn.mods || []).map(r => [r, tfFxTarget(r.d)]).filter(([r, t]) => t && r.s >= 0 && r.s < TF_SRC.length && C.fx[t.s] && t.i < C.fx[t.s].p.length).slice(0, 16);
    ex.tf_syn_fxroutes(pi, rs.length); rs.forEach(([r, t], k) => ex.tf_syn_fxroute(pi, k, r.s, t.s, t.i, r.a || 0, r.c || 0, r.v == null ? -1 : r.v)); }
  // Follow: a pad can play the notes of other pads (a sub under every mid bass); of notes that start together it takes the lowest
  voice(pi, off, semi, vel, gateSec, tag, chordN = 0, only) {
    if (!only) this.voice0(pi, off, semi, vel, gateSec, tag, chordN);
    const pads = this.P.pads; for (let f = 0; f < pads.length; f++) { const q = pads[f]; if (f === pi || !q || !q.follow || !q.follow.length || !q.follow.includes(pi) || this.frozen(f) || !(q.sample || q.src === 'synth')) continue;
      const k = f * 4096 + off, cur = this.fpend.get(k); if (!cur || semi < cur.semi) this.fpend.set(k, { f, off, semi, vel, gateSec, tag }); }
  }
  flushFollow() { if (!this.fpend.size) return; for (const x of this.fpend.values()) this.voice0(x.f, x.off, x.semi, x.vel, x.gateSec, x.tag, 0); this.fpend.clear(); }
  voice0(pi, off, semi, vel, gateSec, tag, chordN = 0) {
    const pad0 = this.P.pads[pi];
    if (pad0 && pad0.choke) this.P.pads.forEach((q, qi) => { if (qi !== pi && q && q.choke === pad0.choke) this.ex.tf_ch_release(qi, 0.004); });   // choke group: a closed hat cuts the open one
    if (pad0 && pad0.src === 'synth' && pad0.syn) { this.ex.tf_syn_note(pi, off, semi + (pad0.pitch || 0) + (pad0.fine || 0) / 100, vel, gateSec, tag, chordN); return; }
    const pad = pad0; if (!pad || !pad.sample) return;
    let nvE = null; if (pad.nv && !(pad.chop && pad.chop.on)) { const r = Math.round(semi), k = pad.nv[r]; if (k) { nvE = this.sm.get(k); if (nvE) semi -= r; } }   // a layered drum rendered for this note (its body keeps its length)
    const st = pad.wm && pad.wm !== 'Repitch' && pad.stx ? this.sm.get(pad.stx) : null, e = nvE || st || this.sm.get(pad.sample); if (!e) return;   // stretched: the render already has tempo and pitch baked in
    const ex = this.ex, ch = pad.chop, chopped = ch && ch.on && ch.pts.length, loop = pad.mode === 'loop' && !chopped, gate = pad.mode === 'gate' || loop ? gateSec : -1; let start = pad.start, end = pad.end, vm = pad.voice || 'poly', own = null;
    if (chopped) {   // chopped: the note number picks a slice; choke cuts the slice before it
      const n = ch.pts.length, k = Math.max(0, Math.min(n - 1, Math.round(semi) || 0)); start = ch.pts[k]; end = k + 1 < n ? ch.pts[k + 1] : pad.end; semi = 0; own = (ch.sl && ch.sl[k]) || null;   // its own pitch, level, pan and direction
      if (ch.choke) ex.tf_ch_release(pi, 0.004); if (vm === 'legato') vm = 'mono';   // a new slice is a new sound, so legato acts as mono
    }
    let rate = Math.pow(2, ((st ? 0 : pad.pitch + pad.fine / 100) + semi + (own ? own.p : 0)) / 12);
    if (!st && pad.tempo > 0) rate *= this.P.bpm / pad.tempo;   // follow the project tempo by repitching (or while a stretch is still rendering)
    // voicing: mono cuts the last note; legato hands a held note the new pitch (gliding) without restarting; poly keeps up to pad.poly notes
    if (chordN) vm = 'poly';   // a chord played live always sounds whole, whatever the pad's voicing
    if (vm === 'legato' && ex.tf_voice_legato(pi, rate, pad.glide || 0, gate, pad.rel, tag)) return;
    if (vm !== 'poly') ex.tf_ch_release(pi, 0.004); else ex.tf_ch_limit(pi, Math.max(0, Math.max(pad.poly || 8, chordN) - 1), 0.004);
    const eg = (pad.gain ? Math.pow(10, pad.gain / 20) : 1) * (pad.norm && pad.ng > 0 ? pad.ng : 1) * (own && own.g ? Math.pow(10, own.g / 20) : 1);   // edits: gain and normalising (worked out on the page from the region's peak)
    const vi = ex.tf_voice_start(pi, e.id, off, rate, start, end, loop || !pad.reverse === !(own && own.r) ? 0 : 1, vel * eg, Math.max(0, pad.atk), pad.rel, gate, tag, 0);
    if (vi >= 0 && (pad.fin > 0 || pad.fout > 0 || pad.silB > pad.silA) && ex.tf_voice_shape) ex.tf_voice_shape(vi, pad.fin || 0, pad.fout || 0, pad.silA || 0, pad.silB || 0);
    if (vi >= 0 && pad.sus < .9995) ex.tf_voice_env(vi, pad.dec || .3, pad.sus, loop ? 0 : pad.hold || 0); if (vi >= 0 && own && own.n !== .5) ex.tf_voice_pan(vi, own.n * 2 - 1);
    if (loop && vi >= 0) ex.tf_voice_loop(vi, Math.max(start, Math.min(end, pad.loopS == null ? start : pad.loopS)), pad.xf == null ? 0.08 : pad.xf, gate, pad.rel);
  }
  hit(m) {
    if (m.notes) {   // a chord: notes may be strummed (ms after now); a release before a late note starts cancels it
      const n = m.notes.length;
      for (const x of m.notes) { if (!(x.ms > 0)) this.voice(m.pad, 0, x.semi, x.vel, 3600, m.tag || 0, n);
        else this.heap.push({ time: this.now + x.ms * this.sr / 1000, k: 5, pi: m.pad, semi: x.semi, vel: x.vel, tag: m.tag || 0, n }); }
    } else this.voice(m.pad, 0, m.semi || 0, m.vel == null ? 0.9 : m.vel, m.gate == null ? 3600 : m.gate, m.tag || 0);
    const d = this.duck[m.pad]; if (d) for (const x of d) this.ex.tf_duck_trigger(x.c, x.s, 0);
  }
  preview(key) {
    this.ex.tf_voice_release(TF.PREVIEW_TAG, 0.01);
    const e = this.sm.get(key); if (e) this.ex.tf_voice_start(TF.MASTER, e.id, 0, 1, 0, 1, 0, 0.8, 0, 0.02, -1, TF.PREVIEW_TAG, 1);
  }
  /* ---------- analyzer: one channel at a time (the one on screen), after its effects and before its fader ---------- */
  // ch: the channel to analyze (or -1: no analyzer at all). fc/fs: an effect whose live gain change the screen shows (one number, no analysis).
  setScope(m) {
    this.visFx = m.fc != null && m.fc >= 0 ? [m.fc, m.fs] : null; if (this.ex.tf_fxio_ch) this.ex.tf_fxio_ch(this.visFx ? m.fc : -1);
    this.anMask = m.full | 0; if (!this.anMask) this.an = null;
    if (m.ch == null || m.ch < 0 || m.ch >= TF.NCH) { this.scope = null; this.an = null; return; }
    if (this.anMask && (!this.an || this.an.ch !== m.ch)) { this.an = new TFAnalyzer(this.sr); this.an.ch = m.ch; }
    const ref = m.ref != null && m.ref >= 0 && m.ref < TF.NCH && m.ref !== m.ch && (this.anMask & 2) ? m.ref : -1;   // a reference channel laid over the spectrum
    if (ref !== this.refCh) { this.refCh = ref; this.refV = null; if (this.an) { this.an.qOn = false; this.an.qL.fill(0); this.an.qR.fill(0); } }
    let s = this.scope; if (!s) { s = this.scope = { buf: new Float32Array(2048), w: 0, pkL: 0, pkR: 0, ssL: 0, ssR: 0, n: 0, mem: null }; if (!this.spec) this.spec = new TFSpectrum(this.sr); }
    if (s.ch !== m.ch) { s.ch = m.ch; s.mem = null; s.buf.fill(0); s.pkL = s.pkR = s.ssL = s.ssR = 0; s.n = 0; }   // never carry the last channel's levels over
    s.lite = !!m.lite; s.osc = !!m.osc;   // the pad page's little display: no spectrum unless it shows one; the wave itself for its scope
  }
  scopeFeed(m) {
    const s = this.scope, ex = this.ex, mem = ex.memory.buffer;
    const ptr = s.ch === TF.MASTER && ex.tf_mix_l ? ex.tf_mix_l() : ex.tf_key_l(s.ch);   // the master is read after its fader (the mix you hear, before any monitoring); others before theirs
    if (s.mem !== mem || s.ptr !== ptr) { s.mem = mem; s.ptr = ptr; s.vL = new Float32Array(mem, ptr, 128); s.vR = new Float32Array(mem, s.ch === TF.MASTER && ex.tf_mix_r ? ex.tf_mix_r() : ex.tf_key_r(s.ch), 128); }
    const L = s.vL, R = s.vR, buf = s.buf; let w = s.w, pl = s.pkL, pr = s.pkR, sl = 0, sr = 0;
    for (let i = 0; i < m; i++) { const l = L[i], r = R[i]; buf[w] = (l + r) * .5; w = (w + 1) & 2047; const al = l < 0 ? -l : l, ar = r < 0 ? -r : r; if (al > pl) pl = al; if (ar > pr) pr = ar; sl += l * l; sr += r * r; }
    s.w = w; s.pkL = pl; s.pkR = pr; s.ssL += sl; s.ssR += sr; s.n += m;
    if (this.an && this.anMask) this.an.feed(L, R, m, this.anMask);
    if (this.an && this.refCh >= 0) { let v = this.refV; if (!v || v.mem !== mem) v = this.refV = { mem, L: new Float32Array(mem, ex.tf_key_l(this.refCh), 128), R: new Float32Array(mem, ex.tf_key_r(this.refCh), 128) }; this.an.feedRef(v.L, v.R, m); }   // after its effects, before its fader: a muted reference still reads
  }
  /* the ducker's scrolling waveforms: per block, the peak of its channel (after the duck), the peak of its key (the trigger pads,
     or the source channel in Audio mode) and the duck gain. About 375 columns a second, sent with each report. */
  waveFeed(m) {
    const v = this.visFx, C = v && this.P && this.P.chans[v[0]], f = C && (v[1] < TF.NSLOT ? C.fx[v[1]] : v[1] === TF.NSLOT ? C.eq : C.bus); if (!f || !(f.type === 6 || TF_WAVED.has(f.type))) { this.wv = null; return; }
    const ex = this.ex, mem = ex.memory.buffer; let w = this.wv;
    if (!w || w.c !== v[0] || w.s !== v[1] || w.mem !== mem || w.t !== f.type) w = this.wv = { c: v[0], s: v[1], t: f.type, mem, ch: new Map(), cols: [], n: 0, a: 0, b: 0, g: 0, pk: [0, 0, 0, 0], io: null };
    if (f.type !== 6) { // a compressor, limiter, gate or clipper: what came out and what went in (the meters' own peaks, read as they come and kept for the report), and its gain
      const io = w.io || (w.io = ex.tf_fxio ? new Float32Array(mem, ex.tf_fxio() + v[1] * 16, 4) : new Float32Array(4)), k = w.pk; for (let i = 0; i < 4; i++) if (io[i] > k[i]) k[i] = io[i];
      w.b = Math.max(w.b, io[0], io[1]); w.a = Math.max(w.a, io[2], io[3]); io.fill(0); w.g = Math.min(w.g, ex.tf_fx_vis(w.c, w.s, 0)); w.n += m;
      if (w.n >= 256) { if (w.cols.length < 3 * 1024) w.cols.push(w.a, w.b, w.g); w.n = 0; w.a = w.b = w.g = 0; } return; }
    const pk = c => { let a = w.ch.get(c); if (!a) { a = [new Float32Array(mem, ex.tf_key_l(c), 128), new Float32Array(mem, ex.tf_key_r(c), 128)]; w.ch.set(c, a); }
      const [L, R] = a; let p = 0; for (let i = 0; i < m; i++) { const l = L[i] < 0 ? -L[i] : L[i], r = R[i] < 0 ? -R[i] : R[i]; if (l > p) p = l; if (r > p) p = r; } return p; };
    const keys = Math.round(f.p[0]) === 1 ? (f.key != null && f.key >= 0 ? [f.key] : []) : (f.trig || []);
    let k = 0; for (const c of keys) if (c >= 0 && c < TF.NCH) k = Math.max(k, pk(c));
    w.a = Math.max(w.a, pk(w.c)); w.b = Math.max(w.b, k); w.g = Math.min(w.g, ex.tf_fx_vis(w.c, w.s, 0)); w.n += m;
    if (w.n >= 128) { if (w.cols.length < 3 * 1024) w.cols.push(w.a, w.b, w.g); w.n = 0; w.a = w.b = w.g = 0; }
  }
  grainFeed(t0) { const ex = this.ex, k = ex.tf_syn_gcount(); if (!k) return; const a = new Float32Array(ex.memory.buffer, ex.tf_syn_gev(), 64 * 8), E = this.gwE; for (let i = 0; i < k && E.length < 1600; i++) { const o = i * 8; E.push(t0 + a[o + 6] * this.sr, a[o], a[o + 1], a[o + 2], a[o + 3], a[o + 4], a[o + 5], a[o + 7]); } }
  grainReport() { const E = this.gwE; if (!E || !E.length) return undefined; this.gwE = []; for (let i = 0; i < E.length; i += 8) E[i] = (this.now - E[i]) / this.sr; return E; }   // how long ago each started, in seconds
  scopeReport() {
    const s = this.scope, v = this.visFx, r = { ch: s ? s.ch : -1, vis: v ? this.ex.tf_fx_vis(v[0], v[1], 0) : 0, vis3: v ? [0, 1, 2, 3, 4, 5, 6, 7].map(i => this.ex.tf_fx_vis(v[0], v[1], i)) : null };
    if (this.an && this.anMask && s) r.an = this.an.report(this.anMask);
    if (v && this.ex.tf_fxio) { const a = new Float32Array(this.ex.memory.buffer, this.ex.tf_fxio(), 4 * (TF.NSLOT + 2)), o = v[1] * 4; r.io = [a[o], a[o + 1], a[o + 2], a[o + 3]]; a.fill(0); if (this.wv && this.wv.pk) for (let i = 0; i < 4; i++) { r.io[i] = Math.max(r.io[i], this.wv.pk[i]); this.wv.pk[i] = 0; } }   // the device's in/out peaks since the last report
    const w = this.wv; if (w && v && w.c === v[0] && w.s === v[1]) { if (w.cols.length) { r.wv = w.cols; for (let i = 2; i < w.cols.length; i += 3) r.vis = Math.min(r.vis, w.cols[i]); } w.cols = []; }   // the meter shows the deepest dip, however short
    if (s) { const loud = s.pkL > 1e-5 || s.pkR > 1e-5, n = Math.max(1, s.n);
      r.b = loud && !s.lite ? Array.from(this.spec.run(s.buf, s.w)) : null;
      if (s.osc && loud) { const o = new Array(512); for (let i = 0; i < 512; i++) o[i] = s.buf[(s.w - 1024 + 2 * i) & 2047]; r.osc = o; }   // the last 21 ms, every other sample
      r.pk = [s.pkL, s.pkR]; r.rms = [Math.sqrt(s.ssL / n), Math.sqrt(s.ssR / n)];
      s.pkL = s.pkR = s.ssL = s.ssR = 0; s.n = 0; }
    return r;
  }
  /* ---------- metronome ---------- */
  makeClicks() {   // two short sine blips, high for the downbeat; made once, at the engine's own rate
    if (this.sm.has('click:hi')) return; const sr = this.sr, n = Math.round(sr * .03);
    for (const [key, f] of [['click:hi', 2000], ['click:lo', 1300]]) { const d = new Int16Array(n);
      for (let i = 0; i < n; i++) { const t = i / sr; d[i] = Math.round(Math.sin(2 * Math.PI * f * t) * Math.exp(-t * 160) * Math.min(1, t / .0005) * .7 * 32767); }
      this.addSample(key, d, n, 1, sr); }
  }
  clicks(t, t0, t1, tps) {   // a click on every beat between ticks t0 and t1 (t = sample time of t0)
    for (let b = Math.ceil(t0 / TF.PPQ - 1e-9) * TF.PPQ; b < t1; b += TF.PPQ) this.heap.push({ time: t + (b - t0) / tps, k: 4, acc: b % TF.BAR === 0 });
  }
  /* ---------- transport ---------- */
  start(scene, loop, count, from = 0, lead = 0) {   // lead: extra ms before the first note (the sound has only just woken)
    if (this.an) this.an.resetLoud();   // integrated loudness and the true-peak hold measure from the moment playback starts
    this.stop(true);
    if (loop) this.loop = loop;
    this.playing = true; this.pending = null;
    const t = this.now + this.LA + Math.round(Math.max(0, Math.min(400, lead)) * this.sr / 1000), tps = this.P.bpm * TF.PPQ / (60 * this.sr), bars = Math.max(0, Math.min(2, count | 0));
    if (bars) { this.makeClicks(); this.clicks(t, 0, bars * TF.BAR, tps); }   // count-in: clicks only, then the scene starts
    const len = this.P.scenes[scene] ? this.P.scenes[scene].bars * TF.BAR : TF.BAR;
    this.ah = { scene, rep: 0, tick: Math.max(0, Math.min(len - 1, +from || 0)), t: t + Math.round(bars * TF.BAR / tps), started: false };   // from: the timeline's start point
    this.st0 = { scene, tick: this.ah.tick, t: this.ah.t, tps };   // where and when the song starts: the page places notes played just before it on its first beat
  }
  stop(soft) {
    this.bpmNow = null; this.ex.tf_set_bpm(this.P.bpm);   // a tempo lane lets go when the transport stops
    this.playing = false; this.heap.clear(); this.pfDrop(false); this.marks.length = 0; this.pos = null; this.st0 = null;
    if (!soft) this.ex.tf_release_all(0.005);
    this.restoreAuto();
  }
  panic() { this.stop(false); this.arps.clear(); this.pfHeld.forEach(H => H.clear()); this.ex.tf_reset_all(); }
  /* ---------- arpeggiator: runs here so it locks to the transport; notes it plays while recording are reported back ---------- */
  tickAt(T) { let m = null; for (const x of this.marks) { if (x.time <= T) m = x; else break; } return this.playing && m ? { scene: m.scene, tick: m.tick + (T - m.time) * m.tps, tps: m.tps } : null; }
  arpStart(m) {
    const base = m.notes.slice().sort((a, b) => a.semi - b.semi), seq = [];
    for (let o = 0; o < Math.max(1, Math.min(3, m.oct | 0)); o++) for (const x of base) seq.push({ semi: x.semi + 12 * o, vel: x.vel });
    let order = seq; if (m.pat === 'down') order = seq.slice().reverse(); else if (m.pat === 'updown') order = seq.concat(seq.slice(1, -1).reverse());
    const old = m.keep ? this.arps.get(m.tag) : null;   // notes joining or leaving a running pattern: it keeps its place and timing
    this.arps.set(m.tag, { pi: m.pad, seq, order, pat: m.pat, rate: Math.max(6, m.rate | 0), gate: Math.max(.05, Math.min(1, +m.gate || .5)), step: old ? old.step : 0, n: base.length, next: old ? old.next : this.now, last: -1, rs: old ? old.rs : (m.tag * 2654435761) >>> 0 });
  }
  runArps(end) {
    for (const [tag, a] of this.arps) {
      const pad = this.P.pads[a.pi]; if (!pad || !(pad.sample || pad.src === 'synth')) { this.arps.delete(tag); continue; }
      while (a.next < end) {
        const T = a.next, off = Math.max(0, Math.min(end - this.now - 1, Math.floor(T - this.now))), pos = this.tickAt(T);
        const tps = pos ? pos.tps : this.P.bpm * TF.PPQ / 60 / this.sr, stepF = a.rate / tps, lenF = stepF * a.gate;
        let notes;
        if (a.pat === 'chord') notes = a.seq.slice(a.n * (a.step % (a.seq.length / a.n)), a.n * (a.step % (a.seq.length / a.n) + 1));   // the whole chord, climbing octaves
        else if (a.pat === 'random') { let k; do { a.rs = (a.rs * 1664525 + 1013904223) >>> 0; k = a.rs % a.seq.length; } while (a.seq.length > 1 && k === a.last); a.last = k; notes = [a.seq[k]]; }
        else notes = [a.order[a.step % a.order.length]];
        a.step++;
        for (const x of notes) { const nt = TF.ARP_TAG + (this.arpN = ((this.arpN || 0) + 1) & 0xffffff);
          this.voice(a.pi, off, x.semi, x.vel, lenF / this.sr, nt, notes.length > 1 ? notes.length : 0);
          this.heap.push({ time: T + lenF, k: 6, tag: nt, rel: pad.rel });
          if (pos && this.arpOut.length < 256) this.arpOut.push([a.pi, x.semi, +x.vel.toFixed(3), pos.scene, +pos.tick.toFixed(3), Math.max(1, Math.round(a.rate * a.gate))]); }
        if (this.post && this.flashes.length < 64) { this.flashes.push(a.pi); this.flashT.push(this.now + off); }
        // the next step: on the transport's grid while playing (swing included), free-running from the tap when stopped
        if (pos) { let nt = (Math.floor(pos.tick / a.rate + 1e-6) + 1) * a.rate; if (nt - pos.tick < a.rate * .5) nt += a.rate; a.next = T + (nt + tfSwing(nt, tfGroove(this.P, pad).sw, tfGroove(this.P, pad).g) - pos.tick) / tps; }
        else a.next = T + stepF;
      }
    }
  }
  restoreAuto() { for (const k of this.autoOn) { const b = tfBase(this.P, k); if (b != null) this.applyKey(k, b); } this.autoOn.clear(); }
  nextSong(i) { for (let k = 1; k <= this.P.scenes.length; k++) { const j = (i + k) % this.P.scenes.length; if (tfHasNotes(this.P.scenes[j])) return j; } return i; }
  advance(n) {
    const P = this.P, a = this.ah; let t = a.t, remain = n, guard = 0;
    while (remain > 0 && guard++ < 64) {
      const sc = P.scenes[a.scene], sl = sc.bars * TF.BAR, tps = tfBpmAt(P, a.scene, a.tick) * TF.PPQ / (60 * this.sr);   // a tempo lane is read where the scheduler is
      // a loop range in this scene: play to its end and go round from its start (already past its end: play on to the scene's end, then round)
      const R = this.range && this.range.scene === a.scene && this.range.a < sl ? this.range : null, lpA = R ? R.a : 0, len = R && a.tick < Math.min(R.b, sl) - 1e-6 ? Math.min(R.b, sl) : sl;
      if (!a.started) { a.started = true; this.sceneStart(a.scene, t - a.tick / tps, a.nat); a.nat = false; }
      let span = Math.max(1, Math.ceil((len - a.tick) / tps - 1e-9)), sw = false, nb = len;
      if (this.pending != null) {
        if (this.pending === a.scene) this.pending = null;
        else { const b = (Math.floor(a.tick / TF.BAR + 1e-9) + 1) * TF.BAR, sb = Math.max(1, Math.ceil((b - a.tick) / tps - 1e-9));
          if (sb <= span && sb <= remain) { span = sb; sw = true; nb = b; } }
      }
      span = Math.min(span, remain);
      // blocks are whole samples but a loop rarely is: the part of a sample that runs past the loop's end is carried into the next one
      // (its first notes still play in this block), so loops never round up and the song stays on true tempo however long it plays
      const t0 = a.tick, tEnd = a.tick + span * tps, t1 = Math.min(len, nb, tEnd), lo = a.fresh ? a.lo0 || 0 : t0; a.fresh = false;
      this.marks.push({ time: t, scene: a.scene, tick: t0, tps });
      const tl = t + (lo - t0) / tps; this.emit(a.scene, sc, lo, t1, tl, tps, sl); if (this.click.on) this.clicks(tl, lo, t1, tps);
      a.tick = t1; t += span; remain -= span;
      if (sw) { this.cutClips(t); a.scene = this.pending; this.pending = null; a.rep = 0; a.tick = Math.max(0, tEnd - nb); a.lo0 = 0; a.fresh = true; a.started = false; }
      else if (a.tick >= len - 1e-6) {
        if (R) { a.tick = lpA + Math.max(0, tEnd - len); a.lo0 = lpA; a.fresh = true; a.started = false; }   // round the loop range: the song stays here
        else { if (this.loop === 'song') { a.rep++; if (a.rep >= sc.repeat) { a.rep = 0; const nx = this.nextSong(a.scene); a.nat = nx > a.scene; a.scene = nx; } else a.nat = true; } else a.rep = 0;   // nat: on into the song's next scene (or a repeat), clips keep playing
          const nl = P.scenes[a.scene].bars * TF.BAR; a.tick = Math.min(Math.max(0, tEnd - len), nl); a.lo0 = 0; a.fresh = true; a.started = false; }
      }
    }
    a.t = t;
  }
  noteIndex(si, sc, len) {   // all notes of a scene, swing applied, sorted by time; rebuilt only when the scene changes
    let ix = this.idx[si]; if (ix) return ix; ix = [];
    for (const k in sc.notes) { const pad = this.P.pads[k], { sw, g } = tfGroove(this.P, pad), ms = pad && pad.tim || 0;   // each pad's own swing, or the song's; and its timing offset
      for (const n of sc.notes[k]) { let nt = n.t + tfSwing(n.t, sw, g); if (ms) nt += ms / 1000 * tfBpmAt(this.P, si, n.t) * TF.PPQ / 60;
        nt = Math.max(0, Math.min(len - 1e-3, nt)); ix.push({ nt, pi: +k, n }); } }
    ix.sort((a, b) => a.nt - b.nt); this.idx[si] = ix; return ix;
  }
  emit(si, sc, t0, t1, time0, tps, len) {
    const ix = this.noteIndex(si, sc, len), fr = this.fresh.get(si), freshOk = fr != null && this.now - fr < this.sr * 0.5;
    let lo = 0, hi = ix.length; while (lo < hi) { const m = (lo + hi) >> 1; if (ix[m].nt < t0) lo = m + 1; else hi = m; }
    for (let j = lo; j < ix.length && ix[j].nt < t1; j++) {
      const { nt, pi, n } = ix[j], pad = this.P.pads[pi], ducks = this.duck[pi];
      if (n.f) { n.f = 0; if (freshOk) continue; }
      const time = time0 + (nt - t0) / tps;
      if (pi >= 64) { if (pi < 80) { const tag = 'n' + (this.pfN = ((this.pfN || 0) + 1) & 0xffffff), end = time + Math.min(n.len, len - nt) / tps - .5; this.heap.push({ time, k: 9, fx: pi - 64, on: 1, tag }); this.heap.push({ time: Math.max(time + 1, end), k: 9, fx: pi - 64, on: 0, tag }); } continue; }   // a played effect: on for the note's length, let go just ahead of the next one's start and never past the scene's end
      if (!this.frozen(pi) && pad && (pad.sample || pad.src === 'synth')) this.heap.push({ time, k: 0, pi, semi: n.p, vel: n.v, gate: n.len / tps / this.sr });
      else if (pad && this.frozen(pi)) this.heap.push({ time, k: 0, pi, semi: n.p, vel: n.v, gate: n.len / tps / this.sr, only: 1 });   // frozen: its followers still play
      if (ducks) for (const d of ducks) this.heap.push({ time: time - d.la, k: 1, c: d.c, s: d.s });
    }
  }
  sceneStart(si, t, natural) {
    this.P.pads.forEach((p, pi) => { if (p.frz && p.frz[si]) this.heap.push({ time: t, k: 2, pi, key: p.frz[si] }); });
    const P = this.P, sr = this.sr, audio = P.pads.map((p, pi) => p && p.src === 'audio' && !(p.mute) ? pi : -1).filter(pi => pi >= 0); if (!audio.length) return;
    // arriving any way but straight on from the scene before it in the song: what was playing stops, and long clips from earlier scenes that reach in here pick up where they'd be
    if (!natural) { for (const pi of audio) this.heap.push({ time: t - 1, k: 3, tag: TF.AUD_TAG + pi, rel: .006 });
      const order = tfSongOrder(P), at = order.findIndex(o => o.scene === si); let back = 0;
      for (let k = at - 1; k >= 0; k--) { const o = order[k], L = tfSceneSamples(P, o.scene, sr); back += L * o.reps; const start = t - back + L * (o.reps - 1), C = P.scenes[o.scene].clips || {};   // that scene's last repeat
        for (const pi of audio) for (const c of C[pi] || []) { const ct = start + tfTickSamples(P, o.scene, c.t, sr); if (ct + tfClipLen(P, c) * sr > t) this.heap.push({ time: t, at: ct, k: 8, pi, c }); } } }   // (queued at the scene's start, after the cut, playing from where it would be)
    const C = P.scenes[si].clips || {}; for (const pi of audio) for (const c of C[pi] || []) this.heap.push({ time: t + tfTickSamples(P, si, c.t, sr), k: 8, pi, c });
  }
  // an audio clip from where the song is: its start, or partway in when the song arrived after it began (fades as set, a short one when joining partway)
  clipStart(e, off) { const c = e.c, P = this.P; if (!(c.d > 0)) return; const r = tfClipRate(P, c), len = c.d / r, el = Math.max(0, (this.now + off - (e.at ?? e.time)) / this.sr), left = len - el; if (left <= .002) return;
    const xk = tfClipKey(P, c), x = xk && this.sm.get(xk), s = x || this.sm.get(c.s); if (!s) return;   // a Clean render once it's ready; until then, repitched
    const rate = x ? 1 : r, a = x ? 0 : c.so, srcEl = x ? el : el * r, srcD = x ? len : c.d;   // where in the source (render) the song is now, in its own seconds
    const g = Math.pow(10, (c.g || 0) / 20), fi = Math.max(0, c.fi || 0), fo = Math.max(.004, Math.min(c.fo || 0, left)), atk = el > .001 ? .004 : Math.max(.0005, fi);
    const first = c.rev ? a : a + srcEl, last = c.rev ? a + srcD - srcEl : a + srcD;   // reversed: it reads backwards from the end
    this.ex.tf_voice_frames(e.pi, s.id, off, rate, first * s.sr, last * s.sr, c.rev ? 1 : 0, g, atk, fo, Math.max(0, left - fo), TF.AUD_TAG + e.pi); }
  cutClips(t) { this.heap.push({ time: t - 1, k: 10 }); this.P.pads.forEach((p, pi) => { if (p.frz) this.heap.push({ time: t, k: 3, tag: TF.FRZ_TAG + pi }); }); }
  dispatch(e, off) {
    const ex = this.ex;
    if (e.k === 0) { this.voice(e.pi, off, e.semi, e.vel, e.gate, 0, 0, e.only); if (e.only) return;
      if (this.post && this.flashes.length < 64) { const c = this.P.pads[e.pi].chop, n = c && c.on ? c.pts.length : 0;   // pad | (slice + 1) << 8
        this.flashes.push(n ? e.pi | ((Math.max(0, Math.min(n - 1, Math.round(e.semi) || 0)) + 1) << 8) : e.pi); this.flashT.push(this.now + off); } }
    else if (e.k === 1) ex.tf_duck_trigger(e.c, e.s, off);
    else if (e.k === 6) ex.tf_voice_release(e.tag, e.rel);
    else if (e.k === 5) { if (!e.dead) this.voice(e.pi, off, e.semi, e.vel, 3600, e.tag, e.n); }
    else if (e.k === 2) { const s = this.sm.get(e.key), el = Math.max(0, this.now + off - e.time); if (s && el < s.frames) ex.tf_voice_start(e.pi, s.id, off, 1, el / s.frames, 1, 0, 1, el ? 0.003 : 0, 0.01, -1, TF.FRZ_TAG + e.pi, 1); }   // starting mid-scene: the clip joins where it is
    else if (e.k === 3) ex.tf_voice_release(e.tag, e.rel || 0.03);
    else if (e.k === 8) this.clipStart(e, off);
    else if (e.k === 9) { this.pfKey(e.fx, e.on, e.tag, off); }
    else if (e.k === 10) this.pfDrop(false, off);
    else if (e.k === 4) { const s = this.sm.get(e.acc ? 'click:hi' : 'click:lo'); if (s) ex.tf_voice_start(TF.MASTER, s.id, off, 1, 0, 1, 0, (e.acc ? 1 : .6) * (this.click.vol || .5), 0.0005, 0.005, -1, TF.CLICK_TAG, 1); }
  }
  automate(t) {
    const M = this.marks;
    while (M.length > 1 && M[1].time <= t) M.shift();
    if (!M.length || M[0].time > t) return;
    const m = M[0], tick = m.tick + (t - m.time) * m.tps, A = this.P.scenes[m.scene].auto || {};
    this.pos = { scene: m.scene, tick, tps: m.tps };
    const bpm = tfBpmAt(this.P, m.scene, tick); if (bpm !== this.bpmNow) { this.bpmNow = bpm; this.ex.tf_set_bpm(bpm); }   // synced effects and LFOs follow a tempo lane
    for (const k of this.autoOn) if (!A[k] || !A[k].length || this.live.has(k)) { const b = tfBase(this.P, k); if (b != null) this.applyKey(k, b); this.autoOn.delete(k); }
    for (const k in A) { const pts = A[k]; if (!pts || !pts.length || this.live.has(k)) continue; this.applyKey(k, tfIsToggle(k) ? tfStepAt(pts, tick) : tfValueAt(pts, tick)); this.autoOn.add(k); }
  }
  safeReport() { try { return this.scopeReport(); } catch (e) { this.visFail(e); return null; } }
  visFail(e) { this.scope = null; this.visFx = null; this.an = null; if (this.post && !this.visErr) { this.visErr = true; this.post({ t: 'err', msg: 'display data: ' + (e && e.message || e) }); } }   // the page asks again when a display opens
  render(n, L, R) {
    const ex = this.ex; let off = 0;
    while (off < n) {
      const m = Math.min(TF.SUB, n - off), end = this.now + m;
      if (this.playing) this.advance(m);
      if (this.arps.size) this.runArps(end);
      // an event plays on the first sample at or after its exact time (never early), so a loop's next note can't creep into the one before
      while (this.heap.size && Math.ceil(this.heap.peek().time - 1e-6) < end) { const e = this.heap.pop(); this.dispatch(e, Math.max(0, Math.min(m - 1, Math.ceil(e.time - this.now - 1e-6)))); }
      this.flushFollow();
      // the song position at the start of this slice, for the synced effects (Step FX, Autopan, LFO Tool…): read before automate() drops
      // the marks behind it, so it is the song's own position whenever the song plays (stopped, they count on by themselves)
      const songPos = this.playing && this.P && ex.tf_set_pos ? this.tickAt(this.now) : null;
      if (this.playing) this.automate(end);
      if (ex.tf_set_pos) { const pos = songPos; this.freeBeat = pos ? pos.tick / TF.PPQ + m / this.sr * this.P.bpm / 60 : (this.freeBeat || 0) + m / this.sr * (this.P ? this.P.bpm : 120) / 60;   // stopped, it counts on from where the song was (no jump)   // the song position for synced effects (free-running when stopped)
        ex.tf_set_pos(pos ? pos.tick / TF.PPQ : this.freeBeat, pos ? 1 : 0); }
      ex.tf_render(m); try { this.views(); if (this.gw >= 0) this.grainFeed(end - m); if (this.scope) this.scopeFeed(m); if (this.visFx) this.waveFeed(m); } catch (e) { this.visFail(e); }   // a display's numbers going wrong never stops the sound
      const vL = this.vL, vR = this.vR;
      for (let i = 0; i < m; i++) { L[off + i] = vL[i]; R[off + i] = vR[i]; }
      this.now = end; off += m;
    }
    const tr = ex.tf_trip();
    if (tr >= 0) { if (tr === TF.MASTER) this.stop(true); this.post && this.post({ t: 'trip', ch: tr, why: ex.tf_trip_why() }); }
    if (this.post && this.now - this.lastReport >= this.sr / 30) {
      this.lastReport = this.now;
      const blocksMs = this.cpuBlocks * n / this.sr * 1000, pk = [ex.tf_peak(0), ex.tf_peak(1)], voices = ex.tf_voices();
      // nothing playing and nothing sounding: one last report, then quiet until something happens (saves the page waking up 30 times a second)
      const idle = !this.playing && !voices && pk[0] < 1e-5 && pk[1] < 1e-5 && !this.flashes.length;
      if (!idle || !this.idleSent) this.post({ t: 'pos', time: (typeof currentTime !== 'undefined' ? currentTime : 0) + n / this.sr, playing: this.playing, pos: this.pos,
        st: !this.pos && this.st0 ? { scene: this.st0.scene, tick: this.st0.tick, in: (this.st0.t - this.now) / this.sr, tps: this.st0.tps } : undefined,
        pk, cm: Array.from(this.vPk), cpu: blocksMs > 0 ? this.cpuMs / blocksMs : 0, voices, fl: this.flashes.splice(0), fa: this.flashT.splice(0).map(s => this.now - s),   // fa: how many samples ago each flash's sound started (pads light when it's heard)
        arp: this.arpOut.length ? this.arpOut.splice(0) : undefined, pf: this.pfReady ? this.pfNotes() : undefined, sc: this.scope || this.visFx ? this.safeReport() : null, gv: this.gw >= 0 ? this.grainReport() : undefined });
      else if (this.scope || this.visFx) this.safeReport();
      this.idleSent = idle;
      this.vPk.fill(0); this.cpuMs = 0; this.cpuBlocks = 0;
    }
  }
}

/* ---------- offline rendering (main thread / tests) ----------
   order: [{scene, reps}], tail seconds, tap: channel index to capture pre-fader (freeze) or -1 for the master. */
async function tfRenderOffline(module, P, samples, opts) {
  const sr = opts.sr || 48000, inst = new WebAssembly.Instance(module, {}), host = new TFHost(inst.exports, sr, null);
  host.msg({ t: 'project', P: JSON.parse(JSON.stringify(P)) });
  if (opts.key) host.msg(Object.assign({ t: 'key' }, opts.key));   // the song's key: the Resonator's notes, and grains kept in key
  if (opts.zones) for (const [key, z] of opts.zones) host.msg({ t: 'ins', key, zones: z });   // instruments: their zones, before their sounds (a pad picks both up when the sound lands)
  for (const [key, s] of samples) host.msg({ t: 'sample', key, data: s.data, frames: s.frames, ch: s.ch, sr: s.sr });
  if (opts.tables) for (const [key, t] of opts.tables) host.msg({ t: 'wtable', key, F: t.F, lv: t.lv, fund: t.fund });
  host.tap = opts.tap == null ? -1 : opts.tap; if (inst.exports.tf_direct_mute) inst.exports.tf_direct_mute(1);   // what goes straight to the speaker (a reference) stays out of exports
  if (opts.stem != null && inst.exports.tf_stem) inst.exports.tf_stem(opts.stem);   // one stem: only this source feeds the master
  const tps = P.bpm * TF.PPQ / (60 * sr), order = opts.order;
  let total = 0; for (const o of order) total += tfSceneSamples(P, o.scene, sr) * o.reps;
  if (opts.maxSec) total = Math.min(total, Math.round(opts.maxSec * sr));   // a timing test: only the first few seconds
  const tail = Math.round((opts.tail || 0) * sr), N = total + tail;
  if (N > sr * 600) throw new Error('longer than 10 minutes');
  const L = new Float32Array(N), R = new Float32Array(N), sL = new Float32Array(128), sR = new Float32Array(128);
  host.start(order[0].scene, order.length === 1 && order[0].reps === 1 ? 'scene' : 'song');
  let pre = host.LA; while (pre > 0) { const m = Math.min(128, pre); host.render(m, sL, sR); pre -= m; }   // pre-roll the lookahead
  let done = 0, blocks = 0, busy = 0; const clock = opts.time && typeof performance !== 'undefined';   // time: how long the engine itself took (pauses for the screen left out)
  while (done < N) {
    if (done >= total && host.playing) host.stop(true);
    const m = Math.min(128, N - done, done < total ? total - done : N - done);
    const c0 = clock ? performance.now() : 0; host.render(m, sL, sR); if (clock) busy += performance.now() - c0; L.set(sL.subarray(0, m), done); R.set(sR.subarray(0, m), done); done += m;
    if (++blocks % 400 === 0) { if (opts.onProgress) opts.onProgress(done / N); await new Promise(r => setTimeout(r, 0)); }
  }
  return { L, R, sr, busy: busy / 1000 / (N / sr) };   // busy: the share of real time the engine needed
}
/* Warm the engine's code before the first note: a throwaway instance of the same compiled module plays a sample voice and a note on each
   synth engine into nowhere. Browsers compile (or interpret) WebAssembly lazily, so without this the first hits after starting the audio
   ran on slow, not-yet-optimised code and came out different. The compiled code is shared with the real engine, which is then started fresh. */
function tfWarmEngine(module, sr) {
  const ex = new WebAssembly.Instance(module, {}).exports; ex.tf_init(sr); if (ex.tf_warm) ex.tf_warm();
  const N = 4800, ptr = ex.tf_malloc(N * 4); if (!ptr) return; const d = new Int16Array(ex.memory.buffer, ptr, N * 2); let s = 1; for (let i = 0; i < N * 2; i++) { s = (s * 16807) % 2147483647; d[i] = (s & 2047) - 1024; }
  const sid = ex.tf_sample_add(ptr, N, 2, sr), P = TFSYN_ID, set = (pad, id, v) => { const q = P[id]; if (q) ex.tf_syn_param(pad, q.i, tfSynNorm(q, v)); };
  for (const [k, eng] of [[0, 'Analog'], [1, 'FM'], [2, 'Sub'], [3, 'Analog']]) { ex.tf_syn_on(k, 1); set(k, 'eng', eng); set(k, 'o1l', .8); set(k, 'f1l', .8); set(k, 'f2l', .5); set(k, 'flt', ['Ladder', 'Clean', 'Diode', 'Clean 24'][k]); set(k, 'uni', 3); }
  for (let r = 0; r < 3; r++) { if (sid > 0) for (let c = 4; c < 8; c++) ex.tf_voice_start(c, sid, 0, 1 + c * .1, 0, 1, 0, .8, .0005, .05, -1, 1, 0);
    for (let k = 0; k < 4; k++) ex.tf_syn_note(k, 0, 0, .8, .3, 2 + k, 0); for (let b = 0; b < 100; b++) ex.tf_render(128); }
}
if (typeof module !== 'undefined') module.exports = { tfPfxReal, tfPfxNotes, tfFxTarget, tfSlotFx, tfConsoleOn, tfConIdle, tfClipRate, tfClipLen, tfClipKey, tfFFT, tfTickSamples, tfSongOrder, tfIsToggle, tfStepAt, TF_ENV_DIVS, tfEnvDiv, tfWarmEngine, TF_TEMPO_KEY, tfSwing, tfGroove, tfBpmAt, tfSceneSamples, TFAnalyzer, TF_AN_BANDS, TF_AN_LO, TF_AN_HI, TF_PHONES, tfBiquad, tfFaderDb, tfFaderGain, tfFaderPos, tfSendGain, tfSendPos, tfPanGains, TF_ENGS, TF_WARPS, TF_ALGS, TF_OPMODES, TF_FMWAVES, TFSYN, TFSYN_ID, TF_SRC, TF_WAVES, TF_LFO_DIVS, tfSynNorm, tfSynPhys, tfLfoTable, TFSpectrum, TF, TFHost, TFHeap, tfRenderOffline, tfCurve, tfValueAt, tfSwing, tfDest, tfParseKey, tfBase, tfSetBase };
