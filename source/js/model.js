'use strict';
/* Trackfill project model: built-in sounds, effect definitions, project format (v2) and migration.
   Shared by the app and the automated tests. */

const NPADS = 64, NSCENES = 16, MAX_SCENES = 64,   /* a new project starts with 16 scenes; add or remove them, 1 to 64 */
  NCHANS = 83, G0 = 64, B0 = 72, R0 = 80, MASTER = 82, NSLOTS = 8, MAX_DUCKERS = 8, BAR = 384, BEAT = 96;
const BANKS = 'ABCD';
const PROJECT_VERSION = 4;

/* ---------- built-in sounds (synthesized, deterministic) ---------- */
const KIT_SR = 44100;
let rngS = 1;
const noise = () => { rngS ^= rngS << 13; rngS ^= rngS >>> 17; rngS ^= rngS << 5; return ((rngS >>> 0) / 4294967296) * 2 - 1; };
function gen(sec, fn) { const a = new Float32Array(Math.floor(sec * KIT_SR)); for (let i = 0; i < a.length; i++) a[i] = fn(i / KIT_SR); return a; }
function finish(a, peak = 0.9, fade = 0.004) {
  let m = 0; for (let i = 0; i < a.length; i++) { const x = Math.abs(a[i]); if (x > m) m = x; }
  if (m > 0) { const k = peak / m; for (let i = 0; i < a.length; i++) a[i] *= k; }
  const n = Math.min(a.length, Math.floor(fade * KIT_SR)); for (let i = 0; i < n; i++) a[a.length - 1 - i] *= i / n;
  return a;
}
function biquad(type, f, q) {
  const w = 2 * Math.PI * f / KIT_SR, cs = Math.cos(w), sn = Math.sin(w), al = sn / (2 * q); let b0, b1, b2;
  if (type === 'lp') { b0 = (1 - cs) / 2; b1 = 1 - cs; b2 = (1 - cs) / 2; } else if (type === 'hp') { b0 = (1 + cs) / 2; b1 = -(1 + cs); b2 = (1 + cs) / 2; } else { b0 = al; b1 = 0; b2 = -al; }
  const a0 = 1 + al, a1 = -2 * cs, a2 = 1 - al, B0 = b0 / a0, B1 = b1 / a0, B2 = b2 / a0, A1 = a1 / a0, A2 = a2 / a0; let x1 = 0, x2 = 0, y1 = 0, y2 = 0;
  return x => { const y = B0 * x + B1 * x1 + B2 * x2 - A1 * y1 - A2 * y2; x2 = x1; x1 = x; y2 = y1; y1 = y; return y; };
}
const SOUNDS = {
  kick() { let ph = 0; return finish(gen(.55, t => { ph += 2 * Math.PI * (46 + 110 * Math.exp(-t * 30)) / KIT_SR; return Math.tanh(1.6 * Math.sin(ph) * Math.exp(-t * 6)) + (t < .003 ? noise() * .3 : 0); })); },
  snare() { const hp = biquad('hp', 1500, .7); let ph = 0; return finish(gen(.32, t => { ph += 2 * Math.PI * (185 + 60 * Math.exp(-t * 50)) / KIT_SR; return hp(noise()) * .75 * Math.exp(-t * 15) + Math.sin(ph) * .6 * Math.exp(-t * 25); })); },
  clap() { const bp = biquad('bp', 1150, 1.4); return finish(gen(.4, t => { let e = 0; for (const o of [0, .011, .023]) if (t >= o) e += Math.exp(-(t - o) * 170); if (t > .03) e += .55 * Math.exp(-(t - .03) * 13); return bp(noise()) * e; })); },
  chat() { const hp = biquad('hp', 7500, .8); return finish(gen(.11, t => hp(noise()) * Math.exp(-t * 48)), .7); },
  ohat() { const hp = biquad('hp', 6800, .8); return finish(gen(.55, t => hp(noise()) * Math.exp(-t * 6.5)), .6, .03); },
  rim() { const bp = biquad('bp', 1800, 6); return finish(gen(.09, t => bp(t < .002 ? noise() : 0) * 3 + Math.sin(2 * Math.PI * 820 * t) * Math.exp(-t * 70) * .5), .8); },
  tom() { let ph = 0; return finish(gen(.5, t => { ph += 2 * Math.PI * (92 + 70 * Math.exp(-t * 22)) / KIT_SR; return Math.sin(ph) * Math.exp(-t * 7); })); },
  shake() { const hp = biquad('hp', 5200, .7); return finish(gen(.15, t => hp(noise()) * (t < .018 ? t / .018 : Math.exp(-(t - .018) * 34))), .55); },
  '808'() { let ph = 0; return finish(gen(1.6, t => { ph += 2 * Math.PI * (65.41 * (1 + .25 * Math.exp(-t * 25))) / KIT_SR; return Math.tanh(1.3 * Math.sin(ph)) * Math.exp(-t * 1.6); }), .9, .05); },
  bass() { const lp = biquad('lp', 700, 1.1), lp2 = biquad('lp', 900, .7); let p1 = 0, p2 = 0; const f = 65.41;
    return finish(gen(2.2, t => { p1 = (p1 + f / KIT_SR) % 1; p2 = (p2 + f * 1.006 / KIT_SR) % 1; const s = (p1 * 2 - 1) + (p2 * 2 - 1) * .7; return lp2(lp(s)) * (t < .005 ? t / .005 : 1) * (.6 + .4 * Math.exp(-t * 5)); }), .85, .08); },
  stab() { const fr = [261.63, 311.13, 392, 466.16]; return finish(gen(1.3, t => { let s = 0; for (const f of fr) s += Math.sin(2 * Math.PI * f * t) + .35 * Math.sin(4 * Math.PI * f * t) * Math.exp(-t * 6); return s * Math.exp(-t * 3.2) * (t < .004 ? t / .004 : 1); }), .8, .05); },
  pluck() { const N = Math.round(KIT_SR / 261.63), ring = new Float32Array(N); for (let i = 0; i < N; i++) ring[i] = noise(); let idx = 0;
    return finish(gen(1.6, () => { const nx = (idx + 1) % N, v = ring[idx]; ring[idx] = (v + ring[nx]) * .4985; idx = nx; return v; }), .8, .05); },
  pad() { const fr = [130.81, 155.56, 196, 261.63], ph = fr.map(() => [(noise() + 1) / 2, (noise() + 1) / 2]), lp = biquad('lp', 1600, .7), L = 3.6;
    return finish(gen(L, t => { let s = 0; for (let k = 0; k < fr.length; k++) { const f = fr[k]; ph[k][0] = (ph[k][0] + f * .996 / KIT_SR) % 1; ph[k][1] = (ph[k][1] + f * 1.004 / KIT_SR) % 1; s += ph[k][0] + ph[k][1] - 1; } return lp(s) * Math.min(1, t / .5) * Math.min(1, (L - t) / .8); }), .7, .02); },
  bell() { const fc = 523.25; return finish(gen(2.6, t => { const I = 3.5 * Math.exp(-t * 2.5); return Math.sin(2 * Math.PI * fc * t + I * Math.sin(2 * Math.PI * fc * 3.5 * t)) * Math.exp(-t * 1.7) * (t < .002 ? t / .002 : 1); }), .75, .05); },
  vox() { const f0 = 130.81, bps = [[800, 9, 1], [1150, 10, .55], [2900, 12, .25]].map(([f, q, g]) => [biquad('bp', f, q), g]); let ph = 0; const L = 1.6;
    return finish(gen(L, t => { ph = (ph + f0 * (1 + .006 * Math.sin(2 * Math.PI * 5.2 * t) * Math.min(1, t / .3)) / KIT_SR) % 1; const src = ph * 2 - 1; let s = 0; for (const [b, g] of bps) s += b(src) * g; return s * Math.min(1, t / .07) * Math.min(1, (L - t) / .25); }), .8, .02); },
  rise() { let lo = 0, bp = 0; const L = 2.6; return finish(gen(L, t => { const f = 250 * Math.pow(28, t / L), F = 2 * Math.sin(Math.PI * Math.min(f, KIT_SR / 6) / KIT_SR), hi = noise() - lo - .25 * bp; bp += F * hi; lo += F * bp; return bp * Math.pow(t / L, 1.5) * Math.min(1, (L - t) / .05); }), .7, .01); },
};
// time-varying state-variable filter for moving basses (stable below ~fs/6)
function svfMod() { let lo = 0, bp = 0; return (x, f, q) => { const F = 2 * Math.sin(Math.PI * Math.min(f, KIT_SR / 6.5) / KIT_SR), hi = x - lo - q * bp; bp += F * hi; lo += F * bp; return { lo, bp, hi }; }; }
const saw = ph => ph * 2 - 1;
function metal(t, f0) { let s = 0; for (const r of [1, 1.342, 1.2312, 1.6532, 1.9523, 2.1523]) s += Math.sin(2 * Math.PI * f0 * r * t) > 0 ? 1 : -1; return s / 6; }
Object.assign(SOUNDS, {
  dkick() { let ph = 0; const hp = biquad('hp', 2500, .7); return finish(gen(.42, t => { ph += 2 * Math.PI * (48 + 190 * Math.exp(-t * 55) + 40 * Math.exp(-t * 9)) / KIT_SR;
    return Math.tanh(2.4 * Math.sin(ph) * Math.exp(-t * 7.5) * (t < .001 ? t / .001 : 1)) + (t < .004 ? hp(noise()) * .5 * (1 - t / .004) : 0); }), .95); },
  dsnare() { const bp = biquad('bp', 4200, .9), hp = biquad('hp', 1800, .7); let p1 = 0, p2 = 0;
    return finish(gen(.3, t => { p1 += 2 * Math.PI * (200 + 50 * Math.exp(-t * 60)) / KIT_SR; p2 += 2 * Math.PI * 335 / KIT_SR;
      const body = (Math.sin(p1) * .8 + Math.sin(p2) * .35) * Math.exp(-t * 28), n = hp(bp(noise()) * 1.4 + noise() * .25) * Math.exp(-t * 13);
      return Math.tanh(1.8 * (body + n * .9)); }), .95); },
  dclap() { const bp = biquad('bp', 1600, 1.6); return finish(gen(.3, t => { let e = 0; for (const o of [0, .008, .016]) if (t >= o) e += Math.exp(-(t - o) * 230); if (t > .022) e += .7 * Math.exp(-(t - .022) * 18); return Math.tanh(2 * bp(noise()) * e); }), .9); },
  dhat() { const hp = biquad('hp', 8000, .9); return finish(gen(.07, t => hp(metal(t, 410) * .6 + noise() * .5) * Math.exp(-t * 70)), .65); },
  dohat() { const hp = biquad('hp', 7000, .8); return finish(gen(.42, t => hp(metal(t, 400) * .6 + noise() * .45) * Math.exp(-t * 8) * (t < .002 ? t / .002 : 1)), .55, .04); },
  dride() { const bp = biquad('bp', 6500, .8); return finish(gen(1.4, t => bp(metal(t, 520) * .7 + noise() * .15) * (Math.exp(-t * 2.4) * .7 + Math.exp(-t * 30) * .3)), .5, .1); },
  dperc() { let ph = 0; return finish(gen(.12, t => { ph += 2 * Math.PI * (820 + 300 * Math.exp(-t * 80)) / KIT_SR; return Math.sin(ph) * Math.exp(-t * 38); }), .75); },
  impact() { let ph = 0; const lp = biquad('lp', 900, .7); return finish(gen(2.2, t => { ph += 2 * Math.PI * (30 + 110 * Math.exp(-t * 6)) / KIT_SR;
    return Math.tanh(1.6 * Math.sin(ph) * Math.exp(-t * 1.6)) * .8 + lp(noise()) * Math.exp(-t * 2.2) * .7 * (t < .003 ? t / .003 : 1); }), .9, .1); },
  dsub() { let ph = 0; return finish(gen(2.2, t => { ph += 2 * Math.PI * 65.41 / KIT_SR; const x = Math.sin(ph) + .12 * Math.sin(2 * ph); return Math.tanh(1.2 * x) * (t < .004 ? t / .004 : 1); }), .9, .05); },
  reese() { const f = svfMod(); let a = 0, b = 0, c = 0; return finish(gen(2.4, t => { a = (a + 65.41 * .993 / KIT_SR) % 1; b = (b + 65.41 * 1.007 / KIT_SR) % 1; c = (c + 32.7 / KIT_SR) % 1;
    const x = saw(a) + saw(b) + .5 * Math.sin(2 * Math.PI * c), cut = 500 + 260 * Math.sin(2 * Math.PI * .7 * t); return Math.tanh(1.5 * f(x, cut, .55).lo) * (t < .006 ? t / .006 : 1); }), .85, .06); },
  growl() { const f = svfMod(), g = svfMod(); let ph = 0, m = 0; return finish(gen(1.6, t => { ph = (ph + 65.41 / KIT_SR) % 1; m += 2 * Math.PI * 130.8 / KIT_SR;
    const lfo = .5 + .5 * Math.sin(2 * Math.PI * 5.1 * t - 1.6), fm = Math.sin(m + 3 * lfo * Math.sin(2 * Math.PI * ph));
    const x = saw(ph) * .7 + fm * .6, v = f(x, 350 + 2100 * lfo, .35).bp + g(x, 900 + 1500 * lfo, .4).bp * .7; return Math.tanh(2.6 * v) * (t < .005 ? t / .005 : 1); }), .85, .05); },
  fog() { const f = svfMod(); let ph = 0; return finish(gen(1.4, t => { ph = (ph + 65.41 * Math.pow(2, (-1.5 * Math.exp(-t * 18)) / 12) / KIT_SR) % 1; const sq = ph < .5 ? 1 : -1;
    return Math.tanh(1.8 * f(sq + saw(ph) * .4, 700 + 900 * Math.exp(-t * 6), .6).lo) * (t < .004 ? t / .004 : 1); }), .85, .05); },
  hoover() { const f = svfMod(); const ph = [0, 0, 0, 0], det = [.988, .996, 1.004, 1.013]; return finish(gen(1.6, t => { const bend = Math.pow(2, (-7 * Math.exp(-t * 9)) / 12); let x = 0;
    for (let k = 0; k < 4; k++) { ph[k] = (ph[k] + 130.81 * det[k] * bend * (1 + .004 * Math.sin(2 * Math.PI * 5 * t + k)) / KIT_SR) % 1; x += ph[k] < .5 + .3 * Math.sin(2 * Math.PI * .9 * t + k) ? 1 : -1; }
    return f(x * .25 + noise() * .02, 2600, .6).lo * Math.min(1, t / .02) * Math.min(1, (1.6 - t) / .3); }), .8, .02); },
  rave() { const f = svfMod(); const fr = [261.63, 311.13, 392, 523.25], ph = [0, 0, 0, 0]; return finish(gen(.6, t => { let x = 0; for (let k = 0; k < 4; k++) { ph[k] = (ph[k] + fr[k] * 1.003 / KIT_SR) % 1; x += saw(ph[k]); }
    return Math.tanh(1.2 * f(x * .3, 400 + 5000 * Math.exp(-t * 9), .45).lo) * Math.exp(-t * 4) * (t < .003 ? t / .003 : 1); }), .85, .05); },
  hey() { const L = .38, F = [[700, 1220, 2600], [400, 2000, 2800]], bp = [0, 1, 2].map(() => svfMod()); let ph = 0;
    return finish(gen(L, t => { const k = Math.min(1, t / L * 1.4), f0 = 210 - 40 * t / L; ph = (ph + f0 / KIT_SR) % 1; const src = saw(ph) * (t < .03 ? t / .03 : 1) + (t < .035 ? noise() * .6 * (1 - t / .035) : 0);
      let y = 0; for (let j = 0; j < 3; j++) y += bp[j](src, F[0][j] + (F[1][j] - F[0][j]) * k, .12).bp * [1, .6, .3][j]; return Math.tanh(2 * y) * Math.min(1, (L - t) / .06); }), .85, .02); },
  siren() { let ph = 0; return finish(gen(2.4, t => { const f = 880 * Math.pow(2, (Math.sin(2 * Math.PI * 1.1 * t) * 3 + t * 2) / 12); ph = (ph + f / KIT_SR) % 1;
    return (Math.sin(2 * Math.PI * ph) * .7 + (ph < .5 ? .25 : -.25)) * Math.min(1, t / .05) * Math.min(1, (2.4 - t) / .2); }), .6, .02); },
  riser2() { const f = svfMod(); let ph = 0; const L = 3.2; return finish(gen(L, t => { const u = t / L, fr = 220 * Math.pow(4, u); ph = (ph + fr / KIT_SR) % 1;
    return (f(noise(), 300 * Math.pow(30, u), .3).bp * .8 + saw(ph) * .18 * u) * Math.pow(u, 1.6) * Math.min(1, (L - t) / .03); }), .75, .01); },
  // a two-bar break at 170 BPM, built from the kit voices, for chopping tests
  break170() { const spb = 60 / 170, L = spb * 8, out = new Float32Array(Math.floor(L * KIT_SR)); const k = SOUNDS.dkick(), sn = SOUNDS.dsnare(), h = SOUNDS.dhat(), oh = SOUNDS.dohat();
    const put = (src, beat, g) => { const o = Math.floor(beat * spb * KIT_SR); for (let i = 0; i < src.length && o + i < out.length; i++) out[o + i] += src[i] * g; };
    for (const b of [0, 2.5, 4, 5.5, 6.75]) put(k, b, .8); for (const b of [1, 3, 5, 7.5]) put(sn, b, .7); for (const b of [3.75, 5.25, 6.25, 7.25]) put(sn, b, .22);
    for (let b = 0; b < 8; b += .5) put(b % 1 ? h : h, b, b % 1 ? .3 : .42); put(oh, 7, .3);
    let m = 0; for (const v of out) m = Math.max(m, Math.abs(v)); for (let i = 0; i < out.length; i++) out[i] = Math.tanh(1.3 * out[i] / m) * .9; return out; },
});
// key, name, color, mode, release
const CLASSIC = [['kick', 'Kick', 0, 'one', .05], ['snare', 'Snare', 1, 'one', .05], ['clap', 'Clap', 1, 'one', .05], ['chat', 'Hat', 2, 'one', .02],
  ['ohat', 'Open Hat', 2, 'one', .05], ['rim', 'Rim', 7, 'one', .02], ['tom', 'Tom', 0, 'one', .05], ['shake', 'Shaker', 7, 'one', .02],
  ['808', '808', 3, 'gate', .15], ['bass', 'Bass', 3, 'gate', .12], ['stab', 'Stab', 4, 'one', .1], ['pluck', 'Pluck', 5, 'one', .1],
  ['pad', 'Pad', 5, 'gate', .6], ['bell', 'Bell', 6, 'one', .2], ['vox', 'Vox', 6, 'gate', .25], ['rise', 'Riser', 4, 'one', .05]];
// bank A on a new project: dancefloor drum & bass kit
const KIT = [['dkick', 'Kick', 0, 'one', .03], ['dsnare', 'Snare', 1, 'one', .04], ['dclap', 'Clap', 1, 'one', .04], ['dhat', 'Hat', 2, 'one', .02],
  ['dohat', 'Open Hat', 2, 'one', .05], ['dride', 'Ride', 7, 'one', .1], ['dperc', 'Perc', 7, 'one', .02], ['impact', 'Impact', 0, 'one', .2],
  ['dsub', 'Sub', 3, 'gate', .08], ['reese', 'Reese', 3, 'gate', .1], ['growl', 'Growl', 4, 'gate', .08], ['fog', 'Horn', 4, 'gate', .08],
  ['hoover', 'Hoover', 5, 'gate', .25], ['rave', 'Rave Stab', 5, 'one', .1], ['hey', 'Hey', 6, 'one', .05], ['riser2', 'Riser', 6, 'one', .05]];
// in the library only: extra sounds and the original kit (kept so older projects still play)
const EXTRA = [['break170', 'Break 170', 2, 'one', .02], ['siren', 'Siren', 6, 'gate', .2]];
/* ---------- Liquid jungle pack: crisp drums, a funk break, long natural-sounding keys and pads tuned to C, loopable sustains, FX ---------- */
const NC2 = 65.41, NC3 = 130.81, NC4 = 261.63;
// decaying sine partials as rotating phasors (cheap): parts = [[freq, amp, decay per second], ...]
function partials(L, parts) {
  const n = Math.floor(L * KIT_SR), out = new Float32Array(n);
  for (const [f, a, d] of parts) { if (f >= KIT_SR * .45) continue; const w = 2 * Math.PI * f / KIT_SR, cw = Math.cos(w), sw = Math.sin(w), k = Math.exp(-d / KIT_SR);
    let c = Math.cos(f), s = Math.sin(f), g = a; for (let i = 0; i < n; i++) { out[i] += s * g; const c2 = c * cw - s * sw; s = c * sw + s * cw; c = c2; g *= k; } }
  return out;
}
// small Schroeder room for the break
function room(x, fb = .72, damp = .35, mix = .14) {
  const combs = [1116, 1188, 1277, 1356].map(n => ({ b: new Float32Array(n), i: 0, z: 0 })), aps = [556, 441].map(n => ({ b: new Float32Array(n), i: 0 })), out = new Float32Array(x.length);
  for (let t = 0; t < x.length; t++) { let s = 0; const inp = x[t] * .25;
    for (const c of combs) { const y = c.b[c.i]; c.z = y * (1 - damp) + c.z * damp; c.b[c.i] = inp + c.z * fb; c.i = (c.i + 1) % c.b.length; s += y; }
    for (const a of aps) { const y = a.b[a.i]; a.b[a.i] = s + y * .5; s = y - s * .5; a.i = (a.i + 1) % a.b.length; }
    out[t] = x[t] + s * mix; }
  return out;
}
const env1 = (t, a) => t < a ? t / a : 1;
// loopable sounds are built so the loop is seamless: every oscillator and LFO completes a whole number of cycles over the loop (Ll seconds)
const cyc = (f, Ll) => Math.max(1, Math.round(f * Ll)) / Ll;
Object.assign(SOUNDS, {
  jkick() { let ph = 0; const hp = biquad('hp', 3000, .7); return finish(gen(.4, t => { ph += 2 * Math.PI * (50 + 165 * Math.exp(-t * 45) + 28 * Math.exp(-t * 9)) / KIT_SR;
    return Math.tanh(2.1 * Math.sin(ph) * Math.exp(-t * 8.5) * env1(t, .0008)) + (t < .005 ? hp(noise()) * .45 * (1 - t / .005) : 0); }), .95); },
  jsnare() { const bp = biquad('bp', 5200, .8), hp = biquad('hp', 1500, .7); let p1 = 0, p2 = 0; const x = gen(.45, t => { p1 += 2 * Math.PI * (195 + 45 * Math.exp(-t * 55)) / KIT_SR; p2 += 2 * Math.PI * 340 / KIT_SR;
      const body = (Math.sin(p1) * .85 + Math.sin(p2) * .3) * Math.exp(-t * 30), n = hp(bp(noise()) * 1.3 + noise() * .3) * (Math.exp(-t * 17) * .85 + Math.exp(-t * 7) * .15);
      return Math.tanh(1.7 * (body + n)); });
    return finish(room(x, .6, .4, .1), .95, .03); },
  jghost() { const hp = biquad('hp', 2200, .7); let p = 0; return finish(gen(.16, t => { p += 2 * Math.PI * 230 / KIT_SR; return (hp(noise()) * .9 + Math.sin(p) * .25) * Math.exp(-t * 32) * env1(t, .001); }), .45); },
  jrim() { const bp = biquad('bp', 3800, 1.2); let p = 0; return finish(gen(.25, t => { p += 2 * Math.PI * (300 + 80 * Math.exp(-t * 70)) / KIT_SR;
    return Math.tanh(1.5 * (Math.sin(p) * Math.exp(-t * 34) * .8 + bp(noise()) * Math.exp(-t * 22) * 1.4)); }), .9); },
  jhat() { const hp = biquad('hp', 8800, .8); return finish(gen(.07, t => hp(metal(t, 455) * .55 + noise() * .55) * Math.exp(-t * 62)), .62); },
  johat() { const hp = biquad('hp', 7600, .8); return finish(gen(.5, t => hp(metal(t, 430) * .55 + noise() * .5) * Math.exp(-t * 7) * env1(t, .002)), .5, .05); },
  jshaker() { const bp = biquad('bp', 6500, .9); return finish(gen(.12, t => bp(noise()) * (t < .012 ? t / .012 : Math.exp(-(t - .012) * 40))), .45); },
  jride() { const bp = biquad('bp', 7000, .7); let p = 0; return finish(gen(1.8, t => { p += 2 * Math.PI * 2650 / KIT_SR;
    return bp(metal(t, 560) * .65 + noise() * .12) * (Math.exp(-t * 2) * .6 + Math.exp(-t * 25) * .4) + Math.sin(p) * .12 * Math.exp(-t * 4); }), .45, .12); },
  // the break's own drums: rounder, roomier, like a real kit
  bkick() { let ph = 0; const bp = biquad('bp', 3000, 1); return finish(gen(.35, t => { ph += 2 * Math.PI * (58 + 85 * Math.exp(-t * 32)) / KIT_SR;
    return Math.sin(ph) * Math.exp(-t * 11) * env1(t, .001) + bp(t < .004 ? noise() : 0) * 1.5; }), .95); },
  bsnare() { const bp = biquad('bp', 3400, .7), hp = biquad('hp', 900, .7); let p1 = 0, p2 = 0; return finish(gen(.5, t => { p1 += 2 * Math.PI * (210 + 30 * Math.exp(-t * 40)) / KIT_SR; p2 += 2 * Math.PI * 365 / KIT_SR;
    return Math.tanh(1.4 * ((Math.sin(p1) * .7 + Math.sin(p2) * .3) * Math.exp(-t * 22) + hp(bp(noise())) * 1.4 * (Math.exp(-t * 12) * .8 + Math.exp(-t * 6) * .2))); }), .95); },
  // a funky two-bar break at 170 BPM: ghost notes, swung hats, an open hat, a bit of room. Our own pattern, in the spirit of the classic funk breaks
  jbreak() { const spb = 60 / 170, st = spb / 4, L = spb * 8 + .5, out = new Float32Array(Math.floor(L * KIT_SR));
    const bk = SOUNDS.bkick(), bs = SOUNDS.bsnare(), gh = SOUNDS.jghost(), hh = SOUNDS.jhat(), oh = SOUNDS.johat();
    const put = (src, step, g) => { const o = Math.floor((step * st + (step % 2 ? st * .16 : 0)) * KIT_SR); for (let i = 0; i < src.length && o + i < out.length; i++) out[o + i] += src[i] * g; };
    for (const [s, g] of [[0, 1], [10, .82], [16, 1], [19, .55], [22, .85], [26, .8]]) put(bk, s, g);
    for (const [s, g] of [[4, 1], [12, .97], [20, 1], [28, 1]]) put(bs, s, g);
    for (const [s, g] of [[7, .5], [9, .42], [15, .55], [23, .45], [25, .5], [30, .4], [31, .6]]) put(gh, s, g);
    for (let s = 0; s < 32; s++) { if (s === 14 || s === 30) { put(oh, s, .42); continue; } put(hh, s, s % 2 ? (s % 4 === 3 ? .3 : .2) : (s % 4 ? .42 : .55)); }
    const lp = biquad('lp', 11000, .7), w = room(out, .7, .45, .16); let m = 0; for (const v of w) m = Math.max(m, Math.abs(v));
    for (let i = 0; i < w.length; i++) w[i] = Math.tanh(1.25 * lp(w[i] / m)) * .92;
    return finish(w, .92, .05); },
  // keys and pads: long, so chord notes held at any pitch end together (when you let go, not when the sample runs out)
  jpiano() { const parts = [], B = .00035;
    for (let n = 1; n <= 22; n++) { const f = n * NC3 * Math.sqrt(1 + B * n * n), a = Math.pow(n, -1.1) * (1 + .7 * Math.exp(-n / 2.5)) * (n === 1 ? .7 : 1), d = .38 + .06 * Math.pow(n, 1.55);
      parts.push([f, a * .6, d], [f * 1.0006, a * .4, d * .2 + .06]); }   // two strings: a quick first decay and a long, slightly detuned tail
    const x = partials(7.5, parts), bp = biquad('bp', 2200, 1.1); let th = 0;
    for (let i = 0; i < x.length; i++) { const t = i / KIT_SR; th += 2 * Math.PI * 85 / KIT_SR; x[i] = Math.tanh(1.15 * (x[i] * env1(t, .0015) + bp(noise()) * .2 * Math.exp(-t * 85) + Math.sin(th) * .12 * Math.exp(-t * 35))); }
    return finish(x, .85, .4); },
  jkeys() { let pc = 0, pt = 0; return finish(gen(6.5, t => { pc += 2 * Math.PI * NC3 / KIT_SR; pt += 2 * Math.PI * NC3 * 7 / KIT_SR;
    const I = .25 + 1.7 * Math.exp(-t * 3.2), body = Math.sin(pc + I * Math.sin(pc)) * (Math.exp(-t * .5) * .72 + Math.exp(-t * 2.4) * .28);
    const tine = Math.sin(pt + .9 * Math.exp(-t * 18) * Math.sin(pc)) * Math.exp(-t * 8) * .24;
    return Math.tanh(1.25 * (body + tine)) * (1 + .05 * Math.sin(2 * Math.PI * 4.2 * t) * Math.min(1, t / 1)) * env1(t, .0015); }), .85, .4); },
  jorgan() { const dr = [[.5, .5], [1, 1], [1.5, .4], [2, .55], [3, .18], [4, .3]], ph = dr.map(() => 0), Ll = 2.4, f0 = cyc(NC3 / 2, Ll) * 2, vr = cyc(6.3, Ll);
    return finish(gen(3, t => { const v = 1 + .0022 * Math.sin(2 * Math.PI * vr * t); let s = 0; dr.forEach(([r, a], k) => { ph[k] += 2 * Math.PI * f0 * r * v / KIT_SR; s += Math.sin(ph[k]) * a; });
      return Math.tanh(.6 * (s + Math.sin(ph[3] * 1.5) * .45 * Math.exp(-t * 7))) * env1(t, .003) + (t < .006 ? noise() * .2 * (1 - t / .006) : 0); }), .8, 0); },
  jstrings() { const Ll = 4.8, det = [-.011, -.006, -.0025, 0, .0025, .006, .011], fr = det.map(d => cyc(NC3 * (1 + d), Ll)), vr = det.map((_, k) => cyc(5 + k * .21, Ll)), ph = det.map(() => (noise() + 1) / 2), lp = biquad('lp', 3000, .6), lp2 = biquad('lp', 4800, .5);
    return finish(gen(6, t => { let s = 0; for (let k = 0; k < det.length; k++) { const vib = 1 + .0028 * Math.sin(2 * Math.PI * vr[k] * t + k); ph[k] = (ph[k] + fr[k] * vib / KIT_SR) % 1; s += saw(ph[k]); }
      return lp2(lp(s * .2)) * env1(t, .04); }), .75, 0); },
  jatmos() { const Ll = 7.5, det = [-.008, -.003, .003, .008], fr = det.map((d, k) => cyc(NC3 * (1 + d) * (k % 2 ? 2 : 1), Ll)), ph = det.map(() => (noise() + 1) / 2), f = svfMod(), air = svfMod(), fs = cyc(NC3, Ll), l1 = 1 / Ll, l2 = 2 / Ll; let sub = 0;
    return finish(gen(10, t => { let s = 0; for (let k = 0; k < 4; k++) { ph[k] = (ph[k] + fr[k] / KIT_SR) % 1; s += saw(ph[k]); }
      sub += 2 * Math.PI * fs / KIT_SR; const cut = 750 + 450 * Math.sin(2 * Math.PI * l1 * t - 1.5) + 220 * Math.sin(2 * Math.PI * l2 * t);
      return (f(s * .25, cut, .7).lo + Math.sin(sub) * .14 + air(noise(), 3200 + 1400 * Math.sin(2 * Math.PI * l1 * t), .5).bp * .05) * env1(t, .08); }), .7, 0); },
  jpluck() { const f = svfMod(); let a = 0, b = 0; return finish(gen(2, t => { a = (a + NC4 / KIT_SR) % 1; b = (b + NC4 * 1.004 / KIT_SR) % 1;
    return f(saw(a) * .6 + (b < .5 ? .45 : -.45), 260 + 6200 * Math.exp(-t * 16) + 600 * Math.exp(-t * 3), .45).lo * Math.exp(-t * 2.6) * env1(t, .0015); }), .85, .05); },
  jvox() { const F = [[800, .11, 1], [1150, .12, .6], [2900, .14, .25], [3300, .16, .15]].map(([fr, q, g]) => [svfMod(), fr, q, g]), Ll = 2.8, f0 = cyc(NC4, Ll), vr = cyc(5.3, Ll); let ph = 0;
    return finish(gen(4, t => { const vib = 1 + .011 * Math.sin(2 * Math.PI * vr * t) * Math.min(1, t / .6); ph = (ph + f0 * vib / KIT_SR) % 1;
      const src = (saw(ph) - .6 * Math.sin(2 * Math.PI * ph)) * .7 + noise() * .05; let y = 0; for (const [s, fr, q, g] of F) y += s(src, fr, q).bp * g;
      return Math.tanh(2 * y) * env1(t, .06); }), .8, 0); },
  // bass: long and loopable
  jreese() { const f = svfMod(), Ll = 6.8, fa = cyc(NC2 * .9935, Ll), fb = cyc(NC2 * 1.0068, Ll), fc = cyc(NC2 * 1.0015, Ll), fs = cyc(NC2, Ll), l1 = 2 / Ll, l2 = 4 / Ll; let a = 0, b = 0, c = 0, s = 0;
    return finish(gen(8, t => { a = (a + fa / KIT_SR) % 1; b = (b + fb / KIT_SR) % 1; c = (c + fc / KIT_SR) % 1; s += 2 * Math.PI * fs / KIT_SR;
    const cut = 650 + 280 * Math.sin(2 * Math.PI * l1 * t) + 120 * Math.sin(2 * Math.PI * l2 * t + 1);
    return Math.tanh(1.4 * f((saw(a) + saw(b) + .6 * saw(c)) * .5, cut, .5).lo + .55 * Math.sin(s)) * env1(t, .006); }), .85, 0); },
  j808() { let ph = 0; return finish(gen(4, t => { ph += 2 * Math.PI * NC2 * Math.pow(2, 7 * Math.exp(-t * 28) / 12) / KIT_SR;
    return Math.tanh(2.2 * Math.sin(ph) * Math.exp(-t * .6) * env1(t, .002)) * (.85 + .15 * Math.exp(-t * 8)); }), .9, .2); },
  jsub() { let ph = 0; const f = cyc(NC2, 2.4); return finish(gen(3, t => { ph += 2 * Math.PI * f / KIT_SR; return (Math.sin(ph) + .08 * Math.sin(2 * ph)) * env1(t, .004); }), .9, 0); },
  // FX
  jriser() { const f = svfMod(); let ph = 0; const L = 4; return finish(gen(L, t => { const u = t / L; ph = (ph + 180 * Math.pow(4, u) / KIT_SR) % 1;
    return (f(noise(), 300 * Math.pow(32, u * u), .35).bp + saw(ph) * .15 * u) * Math.pow(u, 1.7) * Math.min(1, (L - t) / .02); }), .75, .01); },
  jdown() { const f = svfMod(); let ph = 0; const L = 3; return finish(gen(L, t => { const u = t / L; ph += 2 * Math.PI * (40 + 860 * Math.pow(1 - u, 2.5)) / KIT_SR;
    return (f(noise(), 150 + 8000 * Math.pow(1 - u, 2), .6).lo * .6 + Math.sin(ph) * .5) * Math.exp(-t * 1.1) * env1(t, .01); }), .8, .1); },
  jimpact() { let ph = 0; const hp = biquad('hp', 3000, .7), lp = biquad('lp', 1200, .7); return finish(gen(3.5, t => { ph += 2 * Math.PI * (28 + 40 * Math.exp(-t * 5)) / KIT_SR;
    return Math.tanh(1.6 * Math.sin(ph) * Math.exp(-t * 1.2)) * .8 + hp(noise()) * .35 * Math.exp(-t * 1.5) + lp(noise()) * .5 * Math.exp(-t * 5); }), .9, .2); },
  // a jungle rewind: the break spun backwards, speeding up, then slowing to a stop
  jrewind() { const b = SOUNDS.jbreak(), L = 1.8, n = Math.floor(L * KIT_SR), out = new Float32Array(n); let pos = b.length - 1;
    for (let i = 0; i < n; i++) { const u = i / n, v = u < .7 ? .6 + 7 * Math.pow(u / .7, 2) : 7.6 * Math.pow(1 - (u - .7) / .3, 2); pos -= v; if (pos < 1) pos += b.length - 2;
      const k = Math.floor(pos), fr = pos - k; out[i] = (b[k] * (1 - fr) + b[k + 1] * fr) * Math.min(1, (n - i) / 2000); }
    const lp = biquad('lp', 6000, .7); for (let i = 0; i < n; i++) out[i] = lp(out[i]); return finish(out, .85, .02); },
  jvinyl() { const hp = biquad('hp', 900, .7), lp = biquad('lp', 5000, .7); let pop = 0;
    return finish(gen(6, t => { if (noise() > .9985) pop = noise() * (noise() > .9 ? 1 : .4); pop *= .82; return hp(pop) + lp(noise()) * .035; }), .35, .02); },
});
// key, name, color, mode, release
const JUNGLE = [['jkick', 'Kick', 0, 'one', .03], ['jsnare', 'Snare', 1, 'one', .04], ['jghost', 'Ghost', 1, 'one', .02], ['jrim', 'Rim', 1, 'one', .02],
  ['jhat', 'Hat', 2, 'one', .02], ['johat', 'Open Hat', 2, 'one', .05], ['jshaker', 'Shaker', 2, 'one', .02], ['jride', 'Ride', 7, 'one', .1],
  ['jbreak', 'Funk Break', 2, 'one', .02], ['j808', 'Jungle 808', 3, 'gate', .12], ['jreese', 'Reese', 3, 'loop', .1], ['jsub', 'Sub', 3, 'loop', .06],
  ['jriser', 'Riser', 6, 'one', .05], ['jdown', 'Downlifter', 6, 'one', .1], ['jimpact', 'Impact', 0, 'one', .2], ['jrewind', 'Rewind', 6, 'one', .02],
  ['jpiano', 'Piano', 1, 'gate', .45], ['jkeys', 'E-Piano', 1, 'gate', .4], ['jorgan', 'Organ', 5, 'loop', .12], ['jstrings', 'Strings', 5, 'loop', .7],
  ['jatmos', 'Atmosphere', 5, 'loop', 1.6], ['jpluck', 'Pluck', 0, 'gate', .18], ['jvox', 'Vox Ah', 6, 'loop', .35], ['jvinyl', 'Vinyl', 7, 'loop', .3]];
// where each loopable sound's loop starts (fraction of the sample) and its crossfade (seconds), plus attack
// (the synth loops are seamless by construction, so they only need a tiny crossfade; the noisy ones get a longer one)
const JUNGLE_PAD = { jreese: { loopS: .15, xf: .005 }, jsub: { loopS: .2, xf: .005 }, jorgan: { loopS: .2, xf: .005 }, jstrings: { loopS: .2, xf: .005, atk: .25 },
  jatmos: { loopS: .25, xf: .02, atk: .9 }, jvox: { loopS: .3, xf: .02, atk: .06 }, jvinyl: { loopS: .05, xf: .3 } };

// A starter project with the jungle pack: kit and break on bank A, keys and pads on bank B (set up for Chords), F minor at 174
// the starter songs are written with the v2 mixer values and go through the same migration as saved projects
const v2Base = p => { p.chans.forEach(c => { c.vol = .7; }); return p; };   // the v2 default fader
const asV2 = p => { const q = migrate(Object.assign(p, { v: 2 })); q.pads.forEach(d => { if (d.atk === ATK_OLD) d.atk = 0; }); return q; };   // written in the second version's numbers, but its hits open at once, as in any new song
function jungleProject() { return asV2(jungleV2()); }
function jungleV2() {
  const p = v2Base(newProject(true)), HM = HMN(), prog = n => HM.PROGS.findIndex(x => x.n === n) + 1; p.name = 'Liquid jungle'; p.bpm = 174; p.key = { root: 5, scale: 5 };
  JUNGLE.forEach(([k, name, color, mode, rel], i) => Object.assign(p.pads[i], { name, sample: 'b:' + k, color, mode, rel }, JUNGLE_PAD[k] || {}));
  const kx = (pi, o) => { p.pads[pi].kx = HM.normalizeKx(Object.assign({ mode: 'chords' }, o)); p.pads[pi].poly = 12; };
  kx(16, { prog: prog('Liquid roll'), voicing: 'piano', strum: 10, feel: .6 }); kx(17, { prog: prog('Two of a kind'), voicing: 'rootless', feel: .6 });
  kx(18, { prog: prog('Deep stabs'), voicing: 'stab', colour: 'seventh' }); kx(19, { prog: prog('Night drive'), voicing: 'wide' }); kx(20, { prog: prog('Liquid roll'), voicing: 'wide' });
  kx(21, { prog: prog('Liquid roll'), voicing: 'close', arp: true, apat: 'updown', arate: 24, aoct: 2, agate: .45, latch: true }); p.pads[22].kx = HM.normalizeKx({ mode: 'scale' });
  const S = p.scenes, q = 24, add = (s, pi, t, len, pp = 0, v = .9) => { (S[s].notes[pi] = S[s].notes[pi] || []).push({ t, len, p: pp, v }); };
  Object.assign(S[0], { name: 'Intro' }); Object.assign(S[1], { name: 'Roller', repeat: 2 });
  // the break, chopped by its hits and following the song tempo
  const brk = buildKitSample('jbreak', 'Funk Break'), bp = p.pads[8]; Object.assign(bp, { tempo: 170, chop: newChop() }); rechop(bp, brk);
  const beats = bp.chop.pts.map(v => v * brk.frames / brk.sr * 170 / 60);
  for (const b of [0, 2]) beats.forEach((x, k) => { if (x < 7.98) add(1, 8, b * BAR + Math.round(x * 4) * q, 12, k, .85); });
  // chords: the Liquid roll in F minor on the piano, voiced and voice-led as the pad plays it, a whole bar each, held so they end together
  const chords = HM.chordPads(p.key, p.pads[16].kx).slice(0, 4); let prev = null;
  chords.forEach((c, b) => { const n = HM.voiceChord(c, 'piano', prev, { centre: 5 }); prev = n;
    n.forEach((semi, i) => { for (const s of [0, 1]) add(s, 16, b * BAR + i * 2, BAR - 30 - i * 2, semi, +(.72 + (i === n.length - 1 ? .12 : 0) - (i % 2) * .05).toFixed(2)); });
    add(0, 20, b * BAR, BAR, c.root - 5 + 5, .7);   // atmosphere: the root, a pad underneath
    const root = ((c.root + 6) % 12) - 6;   // bass root near C2
    for (const [st, l] of [[0, 10], [10, 4], [14, 2]]) add(1, 10, b * BAR + st * q, l * q - 6, root, .9);
    add(1, 9, b * BAR, 6 * q, root, .9); });
  add(0, 23, 0, 4 * BAR, 0, .8); add(0, 12, 2 * BAR, 2 * BAR, 0, .75); add(1, 14, 0, 48, 0, .8);
  for (let b = 0; b < 4; b++) { const o = b * BAR; add(1, 0, o, 24); add(1, 0, o + 10 * q, 24, 0, .85); add(1, 1, o + 4 * q, 24, 0, .95); add(1, 1, o + 12 * q, 24, 0, .95);
    for (let i = 2; i < 16; i += 4) add(1, 5, o + i * q, 12, 0, .4); for (let i = 0; i < 16; i++) add(1, 6, o + i * q, 12, 0, i % 4 === 2 ? .5 : .28); }
  // mix: drums and break on the drum bus, bass on a group, keys and pads to the returns
  const C = p.chans, duck = Object.assign(newFx(FX_TYPES.DUCK, { 1: .45, 3: .05, 4: .5, 6: .25 }), { trig: [0, 1] });
  for (const pi of [0, 1, 2, 3, 4, 5, 6, 7, 8]) C[pi].out = B0;
  Object.assign(C[8], { vol: .55, fx: [newFx(FX_TYPES.EQ, { 0: .5, 6: .55 })] }); Object.assign(C[2], { vol: .5 }); Object.assign(C[6], { vol: .42 }); Object.assign(C[7], { vol: .45 });
  Object.assign(C[B0], { name: 'Drums', fx: [newFx(FX_TYPES.COMP, { 0: .76, 1: .35, 2: .55, 3: .4, 6: .7 }), newFx(FX_TYPES.CLIP, { 0: .1, 1: .96, 2: .3 })] });
  for (const pi of [9, 10, 11]) C[pi].out = G0;
  Object.assign(C[G0], { name: 'Bass', vol: .62, fx: [newFx(FX_TYPES.EQ, { 0: .3 }), duck] });
  Object.assign(C[10], { vol: .62, fx: [newFx(FX_TYPES.SAT, { 0: .22, 3: .6 }, 2)] }); Object.assign(C[9], { vol: .6 });
  Object.assign(C[16], { sb: .3, sa: .08, vol: .5 }); Object.assign(C[17], { sb: .28, vol: .55 }); Object.assign(C[18], { sb: .2, sa: .15, vol: .5 });
  Object.assign(C[19], { sb: .35, vol: .45 }); Object.assign(C[20], { sb: .3, vol: .42 }); Object.assign(C[21], { sa: .3, sb: .25, vol: .45 }); Object.assign(C[22], { sb: .35, sa: .2, vol: .5 }); Object.assign(C[23], { vol: .35 });
  Object.assign(C[12], { sb: .3, vol: .5 }); Object.assign(C[13], { sb: .3, vol: .5 }); Object.assign(C[15], { vol: .55 });
  C[R0 + 1].fx = [newFx(FX_TYPES.REVERB, { 0: 1, 2: .5 }, 2)];
  // bank B, second row: a few synth pads to try (Analog engine)
  const SPM = SPN(); if (SPM.SYN_PRESETS) [['Reese', 24, 3], ['Supersaw', 25, 4], ['Trance Pluck', 26, 0], ['Chorus Strings', 27, 5]].forEach(([n, pi, col]) => { const pr = SPM.SYN_PRESETS.find(x => x.n === n) || SPM.FM_PRESETS.find(x => x.n === n); if (!pr) return;
    Object.assign(p.pads[pi], { name: n.slice(0, 12), src: 'synth', syn: SPM.synPatch(pr), mode: 'gate', color: col, voice: pr.voice || 'poly', glide: pr.glide != null ? pr.glide : .08, poly: 8 });
    if (pr.fx) C[pi].fx = pr.fx.map(f => newFx(f.type, null, f.mode || 0)); Object.assign(C[pi], { sb: .25, vol: .5 }); });
  C[MASTER].fx = [newFx(FX_TYPES.LIMIT, null, 0)]; C[MASTER].vol = .62;
  return p;
}

const ALL_BUILTINS = KIT.concat(EXTRA, CLASSIC.map(k => [k[0], k[1] + ' (classic)', k[2], k[3], k[4]]), JUNGLE.map(k => [k[0], k[1] + ' (jungle)', k[2], k[3], k[4]]));
// which pack each built-in belongs to, for the library
const PACKS = [['Liquid jungle', JUNGLE.map(k => k[0])], ['Dancefloor kit', KIT.concat(EXTRA).map(k => k[0])], ['Classic', CLASSIC.map(k => k[0])]];
function toInt16(f) { const o = new Int16Array(f.length); for (let i = 0; i < f.length; i++) { const s = f[i] < -1 ? -1 : f[i] > 1 ? 1 : f[i]; o[i] = s < 0 ? s * 32768 : s * 32767; } return o; }
// Sample records: { id, name, sr, ch, frames, data: Int16Array interleaved, builtin? }
function buildKitSample(key, name) { rngS = 1 + [...key].reduce((a, c) => a * 31 + c.charCodeAt(0), 7) % 99991; const f = SOUNDS[key](); return { id: 'b:' + key, name, sr: KIT_SR, ch: 1, frames: f.length, data: toInt16(f), builtin: true }; }

/* ---------- effects ---------- */
const expmap = (v, a, b) => a * Math.pow(b / a, v), linmap = (v, a, b) => a + (b - a) * v;
const fHz = f => f >= 1000 ? (f / 1000).toFixed(f >= 10000 ? 1 : 2) + ' kHz' : Math.round(f) + ' Hz';
const fDb = d => (d > 0.05 ? '+' : '') + d.toFixed(1) + ' dB';
const fMs = m => m >= 1000 ? (m / 1000).toFixed(2) + ' s' : (m < 10 ? m.toFixed(1) : Math.round(m)) + ' ms';
const fPct = v => Math.round(v * 100) + '%';
const fPan = v => { const p = Math.round((v * 2 - 1) * 100); return p === 0 ? 'C' : (p < 0 ? 'L' + (-p) : 'R' + p); };
// a value as it is written everywhere: a real minus, and no sign on a zero
const numTxt = s => typeof s === 'string' ? s.replace(/^-(?=[\d.∞])/, '−').replace(/^[+−](0(?:\.0+)?)(?![\d.])/, '$1') : s;
const P_ = (n, d, f, opts) => ({ n, d, f: f && (v => numTxt(f(v))), opts });
const fSign = (v, a, b) => { const d = linmap(v, a, b); return (d > 0.05 ? '+' : '') + d.toFixed(1) + ' dB'; };
const fRatio = v => expmap(v, 1, 20).toFixed(1) + ':1', fHzOff = (a, b) => v => v <= .001 ? 'Off' : fHz(expmap(v, a, b));
const ROOMF = P_('Mix', .3, fPct), PRE = (mx = 200) => P_('Predelay', .05, v => fMs(linmap(v, 0, mx)));
const DELAY_P = [P_('Sync', 1, null, ['Off', 'On']), P_('Division', .7, null, ['1/32', '1/16T', '1/16', '1/8T', '1/16D', '1/8', '1/4T', '1/8D', '1/4', '1/4D', '1/2']), P_('Time', .726, v => fMs(expmap(v, 1, 2000))),
  P_('Feedback', .42, v => fPct(linmap(v, 0, .95))), P_('Mix', .35, fPct), P_('Ping-pong', 0, null, ['Off', 'On']), P_('Low cut', .35, v => fHz(expmap(v, 20, 2000))), P_('High cut', .598, v => fHz(expmap(v, 1000, 20000)))];
const ANALOG_FILT = third => [P_('Cutoff', .7, v => fHz(expmap(v, 20, 20000))), P_('Resonance', .3, fPct), P_('Drive', 0, v => fDb(linmap(v, 0, 24))), third, P_('Mix', 1, fPct),
  P_('LFO rate', .5, v => expmap(v, .05, 20).toFixed(2) + ' Hz'), P_('LFO depth', 0, v => linmap(v, 0, 4).toFixed(1) + ' oct'), P_('Envelope', .5, v => { const o = linmap(v, -4, 4); return (o > 0.05 ? '+' : '') + o.toFixed(1) + ' oct'; })];
const SAT_P = [P_('Drive', .333, v => fDb(linmap(v, 0, 36))), P_('Tone', .5, v => { const t = Math.round((v * 2 - 1) * 100); return t === 0 ? '0' : (t > 0 ? '+' : '−') + Math.abs(t); }), P_('Punish', 0, null, ['Off', 'On']),
  P_('Mix', 1, fPct), P_('Output', .8, v => fDb(linmap(v, -24, 6))), P_('Low cut', 0, fHzOff(20, 500)), P_('High cut', 1, v => fHz(expmap(v, 1000, 20000))), P_('Auto gain', 1, null, ['Off', 'On'])];
const CLIP_P = [P_('Drive', 0, v => fDb(linmap(v, 0, 24))), P_('Ceiling', 1, v => fDb(linmap(v, -24, 0))), P_('Knee', .2, fPct), P_('Mix', 1, fPct)];
const LIM_P = [P_('Input', 0, v => '+' + linmap(v, 0, 24).toFixed(1) + ' dB'), P_('Ceiling', .975, v => fDb(linmap(v, -12, 0))), P_('Release', .5, v => fMs(expmap(v, 1, 1000))), P_('Lookahead', .692, v => fMs(expmap(v, .1, 5))), P_('True peak', 1, null, ['Off', 'On'])];
const XO = [P_('Low split', .5, v => fHz(expmap(v, 60, 600))), P_('High split', .5, v => fHz(expmap(v, 1000, 10000)))];
const BANDG = ['Low gain', 'Mid gain', 'High gain'].map(n => P_(n, .5, v => fSign(v, -24, 24)));
const MB_CLASSIC = [...XO, P_('Threshold', .6, v => fDb(linmap(v, -60, 0))), P_('Ratio', .463, fRatio), P_('Below thr', 0, v => fDb(linmap(v, -80, -20))), P_('Below ratio', 0, v => '1:' + expmap(v, 1, 4).toFixed(2)),
  P_('Attack', .5, v => fMs(expmap(v, .5, 100))), P_('Release', .5, v => fMs(expmap(v, 10, 1000))), ...BANDG, P_('Output', .5, v => fSign(v, -24, 24))];
// Multiband dynamics: the same maps as fx_mbd in the engine
const mbdAbove = v => { if (v >= .995) return '∞:1'; if (v < .2) return '1:' + (1 + (.2 - v) / .2).toFixed(2) + ' up'; const r = expmap((v - .2) / .8, 1, 100); return (r < 10 ? r.toFixed(1) : Math.round(r)) + ':1'; };
const mbdBelow = v => { if (Math.abs(v - .5) < .004) return '1:1'; if (v > .5) { const r = expmap((v - .5) * 2, 1, 8); return r.toFixed(1) + ':1 up'; } if (v <= .005) return 'Gate'; return '1:' + expmap((.5 - v) * 2, 1, 8).toFixed(1) + ' down'; };
const MBD_BAND = b => [P_(b + ' input', .5, v => fSign(v, -24, 24)), P_(b + ' above', 2 / 3, v => fDb(linmap(v, -60, 0))), P_(b + ' above ratio', .3204, mbdAbove),
  P_(b + ' below', .5, v => fDb(linmap(v, -80, 0))), P_(b + ' below ratio', .5, mbdBelow), P_(b + ' attack', .575, v => fMs(expmap(v, .1, 300))), P_(b + ' release', .4748, v => fMs(expmap(v, 10, 3000))), P_(b + ' gain', .5, v => fSign(v, -24, 24))];
const MBD_P = [P_('Low split', .3413, v => fHz(expmap(v, 40, 1000))), P_('High split', .4207, v => fHz(expmap(v, 800, 12000))), P_('Mix', 1, fPct), P_('Time', .5, v => (expmap(v, .1, 10) * 100).toFixed(0) + '%'),
  P_('Output', .5, v => fSign(v, -24, 24)), P_('Knee', 1, null, ['Hard', 'Soft']), P_('Detect', 1, null, ['Peak', 'RMS']), P_('Solo', 0, null, ['Off', 'Low', 'Mid', 'High']),
  P_('Low band', 1, null, ['Off', 'On']), P_('High band', 1, null, ['Off', 'On']), ...MBD_BAND('Low'), ...MBD_BAND('Mid'), ...MBD_BAND('High')];
const TAPE_P = [P_('Drive', .3, v => fDb(linmap(v, -6, 24))), P_('Bump', .4, v => '+' + (v * 6).toFixed(1) + ' dB'), P_('Wow', .2, fPct), P_('Flutter', .2, fPct), P_('Hiss', .15, fPct), P_('Tone', .3, v => fHz(expmap(1 - v, 3000, 20000))), P_('Mix', 1, fPct), P_('Output', .5, v => fSign(v, -12, 12))];
// Distortion: the same six controls in every flavour; Character is named for what it does in that flavour
const fSt = v => { const x = linmap(v, -12, 12); return (x > .05 ? '+' : x < -.05 ? '−' : '') + Math.abs(x).toFixed(1) + ' st'; }, NOTE12 = ['C', 'C♯', 'D', 'E♭', 'E', 'F', 'F♯', 'G', 'A♭', 'A', 'B♭', 'B'];
const DIST_P = (ch, d, f = fPct) => [P_('Drive', .4, v => fDb(linmap(v, 0, 42))), P_('Tone', .6, v => fHz(expmap(v, 1500, 16000))), P_(ch, d, f),
  P_('Low cut', 0, v => v <= .001 ? 'Off' : fHz(expmap(v, 20, 800))), P_('Mix', 1, fPct), P_('Output', .8, v => fDb(linmap(v, -24, 6)))];
const GRIN_P = [P_('Amount', 0, fPct), P_('Auto', 0, null, ['Off', '1 bar', '2 bars', '4 bars', '8 bars', '16 bars']), P_('Tone', .5, v => { const t = Math.round((v * 2 - 1) * 100); return t === 0 ? '0' : (t > 0 ? '+' : '−') + Math.abs(t); }), P_('Mix', 1, fPct)];
// modes beyond each effect's original (mode 0). Names stay generic: what the circuit does, not whose it was.
const FX_MODES = {
  0: { mode0: ['Clean', 'Precise digital bands'], more: [
    ['Passive', 'Tube EQ: one low band, silky top', [P_('Low freq', .667, null, ['20', '30', '60', '100']), P_('Low boost', 0, v => '+' + linmap(v, 0, 13.5).toFixed(1) + ' dB'), P_('Low atten', 0, v => '−' + linmap(v, 0, 17.5).toFixed(1) + ' dB'),
      P_('High freq', .667, null, ['3k', '4k', '5k', '8k', '10k', '12k', '16k']), P_('High boost', 0, v => '+' + linmap(v, 0, 16).toFixed(1) + ' dB'), P_('Bandwidth', .5, v => v < .34 ? 'Sharp' : v > .66 ? 'Broad' : 'Medium'),
      P_('Atten freq', .5, null, ['5k', '10k', '20k']), P_('High atten', 0, v => '−' + linmap(v, 0, 16).toFixed(1) + ' dB'), P_('Tube', .3, fPct), P_('Output', .5, v => fSign(v, -12, 12))]],
    ['Punch', 'Gentle at first, focused when pushed', [P_('Low freq', .5, null, ['30', '40', '50', '100', '200', '300', '400']), P_('Low gain', .5, v => fSign(v, -12, 12)),
      P_('Mid freq', .667, null, ['200', '400', '600', '800', '1.5k', '3k', '5k']), P_('Mid gain', .5, v => fSign(v, -12, 12)), P_('High freq', .5, null, ['2.5k', '5k', '7.5k', '10k', '12.5k', '15k', '20k']), P_('High gain', .5, v => fSign(v, -12, 12)),
      P_('Low shape', 1, null, ['Bell', 'Shelf']), P_('High shape', 1, null, ['Bell', 'Shelf']), P_('Filter', 0, null, ['Off', 'On']), P_('Output', .5, v => fSign(v, -12, 12)), P_('Color', .3, fPct)]],
    ['Console', 'Shelves, two mids and a high-pass', [P_('HPF', 0, fHzOff(16, 350)), P_('LF gain', .5, v => fSign(v, -15, 15)), P_('LF freq', .5, v => fHz(expmap(v, 30, 450))),
      P_('LMF gain', .5, v => fSign(v, -15, 15)), P_('LMF freq', .5, v => fHz(expmap(v, 200, 2500))), P_('LMF Q', .5, v => expmap(v, .5, 2.5).toFixed(2)), P_('HMF gain', .5, v => fSign(v, -15, 15)), P_('HMF freq', .5, v => fHz(expmap(v, 600, 7000))),
      P_('HMF Q', .5, v => expmap(v, .5, 2.5).toFixed(2)), P_('HF gain', .5, v => fSign(v, -15, 15)), P_('HF freq', .5, v => fHz(expmap(v, 1500, 16000))), P_('Output', .5, v => fSign(v, -12, 12))]]] },
  1: { mode0: ['Digital', 'Clean and exact, sidechain high-pass'], more: [
    ['Opto', 'Smooth leveling for voices and bass', [P_('Peak reduction', .4, fPct), P_('Makeup', .2, v => '+' + linmap(v, 0, 30).toFixed(1) + ' dB'), P_('Mode', 0, null, ['Compress', 'Limit']), P_('Emphasis', .3, fPct), P_('Mix', 1, fPct), P_('Tube', .3, fPct)]],
    ['FET', 'Fast, aggressive, colors when pushed', [P_('Input', .35, v => '+' + linmap(v, 0, 36).toFixed(1) + ' dB'), P_('Output', .667, v => fSign(v, -24, 12)), P_('Attack', .5, v => Math.round(expmap(v, 20, 800)) + ' µs'),
      P_('Release', .4, v => fMs(expmap(v, 50, 1100))), P_('Ratio', 0, null, ['4', '8', '12', '20', 'All']), P_('Mix', 1, fPct)]],
    ['VCA', 'Bus glue: stepped controls, auto release', [P_('Threshold', .6, v => fDb(linmap(v, -40, 0))), P_('Ratio', .5, null, ['2', '4', '10']), P_('Attack', .6, null, ['0.1', '0.3', '1', '3', '10', '30']),
      P_('Release', 1, null, ['0.1', '0.3', '0.6', '1.2', 'Auto']), P_('Makeup', 0, v => '+' + linmap(v, 0, 20).toFixed(1) + ' dB'), P_('Mix', 1, fPct), P_('Key HPF', 0, fHzOff(20, 500))]]] },
  2: { mode0: ['Clean', 'Neutral state-variable filter'], more: [
    ['Ladder', 'Four warm poles that sing on their own', [...ANALOG_FILT(P_('Type', 0, null, ['LP24', 'LP12', 'BP', 'HP'])), P_('Bass', 0, fPct)]],
    ['Diode', 'Squelchy acid filter', ANALOG_FILT(P_('Squelch', .4, v => fHz(expmap(v, 40, 400))))],
    ['Screamer', 'Resonance that clips and screams', ANALOG_FILT(P_('Type', 0, null, ['LP', 'HP']))],
    ['Morph', 'Low-pass through notch to high-pass', ANALOG_FILT(P_('Morph', 0, v => v < .25 ? 'LP' : v > .75 ? 'HP' : v > .4 && v < .6 ? 'Notch' : fPct(v)))],
    ['Formant', 'Talking vowels', [P_('Vowel', 0, v => 'AEIOU'[Math.min(4, Math.round(v * 4))]), P_('Shift', .5, v => '×' + Math.pow(2, linmap(v, -1, 1)).toFixed(2)), P_('Resonance', .5, fPct), P_('Mix', 1, fPct), P_('Drive', 0, v => fDb(linmap(v, 0, 24))),
      P_('LFO rate', .5, v => expmap(v, .05, 20).toFixed(2) + ' Hz'), P_('LFO depth', 0, fPct), P_('Envelope', .5, v => { const t = Math.round((v * 2 - 1) * 100); return (t > 0 ? '+' : '') + t + '%'; })]],
    ['Comb', 'Tuned metallic resonance', [P_('Frequency', .5, v => fHz(expmap(v, 20, 5000))), P_('Feedback', .85, v => fPct(linmap(v, -.97, .97))), P_('Damping', .3, fPct), P_('Mix', .5, fPct),
      P_('LFO rate', .5, v => expmap(v, .05, 20).toFixed(2) + ' Hz'), P_('LFO depth', 0, v => linmap(v, 0, 3).toFixed(1) + ' oct'), P_('Envelope', .5, v => { const o = linmap(v, -4, 4); return (o > 0.05 ? '+' : '') + o.toFixed(1) + ' oct'; })]]] },
  3: { mode0: ['Classic', 'The original four curves'], more: [
    ['Tube', 'Warm, even harmonics', SAT_P], ['Tape', 'Round and soft; highs stay clean', SAT_P], ['Transistor', 'Harder edge, odd harmonics', SAT_P], ['Console', 'Gentle desk color', SAT_P], ['Fuzz', 'Square-wave grind', SAT_P]] },
  4: { mode0: ['Digital', 'Clean repeats'], more: [
    ['Tape', 'Repeats with wow, flutter and drive', [...DELAY_P, P_('Drive', .3, fPct), P_('Wow', .3, fPct), P_('Flutter', .3, fPct), P_('Age', .2, fPct)]],
    ['Analog', 'Dark, warm repeats that soften', [...DELAY_P, P_('Drive', .3, fPct), P_('Wow', .15, fPct), P_('Flutter', .1, fPct), P_('Age', .2, fPct)]]] },
  5: { mode0: ['Classic', 'The original compact reverb'], more: [
    ['Room', 'Early reflections and smooth tails', [ROOMF, PRE(), P_('Decay', .477, v => fMs(expmap(v, .2, 20) * 1000)), P_('High cut', .7, v => fHz(expmap(v, 1000, 20000))), P_('Depth', .7, v => 'Early ' + Math.round((1 - v) * 100) + '%'),
      P_('Size', .5, fPct), P_('Early size', .5, fPct), P_('Bass mult', .5, v => expmap(v, .25, 4).toFixed(2) + '×'), P_('Bass xover', .5, v => fHz(expmap(v, 100, 2000))), P_('High mult', .594, v => expmap(v, .1, 1.5).toFixed(2) + '×'),
      P_('High xover', .5, v => fHz(expmap(v, 1000, 16000))), P_('Mod', .3, fPct)]],
    ['Plate', 'Dense and bright from the first moment', [ROOMF, PRE(), P_('Decay', .45, v => fMs(expmap(v, .2, 20) * 1000)), P_('Damping', .7, v => fHz(expmap(v, 1000, 20000))), P_('High cut', .85, v => fHz(expmap(v, 1000, 20000))),
      P_('Size', .5, fPct), P_('Mod', .3, fPct), P_('Low cut', .3, v => fHz(expmap(v, 20, 1000))), P_('Width', 1, fPct)]],
    ['Vintage', 'Grainy, lush early digital reverb', [ROOMF, PRE(), P_('Decay', .55, v => fMs(expmap(v, .2, 20) * 1000)), P_('Size', .5, fPct), P_('Era', .5, null, ['1970s', '1980s', 'Now']), P_('Mod depth', .4, fPct),
      P_('Mod rate', .5, v => expmap(v, .25, 4).toFixed(2) + '×'), P_('High cut', .8, v => fHz(expmap(v, 1000, 20000))), P_('Low cut', .2, v => fHz(expmap(v, 20, 1000))), P_('Bass mult', .5, v => expmap(v, .25, 4).toFixed(2) + '×'), P_('Attack', .6, fPct)]],
    ['Huge', 'Enormous spaces, swells and freeze', [P_('Mix', .4, fPct), PRE(300), P_('Size', .6, fPct), P_('Decay', .5, v => { const s = expmap(v, 1, 100); return s < 10 ? s.toFixed(1) + ' s' : Math.round(s) + ' s'; }),
      P_('Gravity', .5, v => { const g = Math.round((v * 2 - 1) * 100); return (g > 0 ? '+' : '') + g; }), P_('Mod depth', .4, fPct), P_('Mod rate', .5, v => expmap(v, .25, 4).toFixed(2) + '×'), P_('Low cut', .3, v => fHz(expmap(v, 20, 1000))),
      P_('High cut', .7, v => fHz(expmap(v, 1000, 20000))), P_('Freeze', 0, null, ['Off', 'On'])]]] },
  8: { mode0: ['Classic', 'Two modulated delays'], more: [
    ['Vintage', 'Synth chorus: modes I, II and both', [P_('Mode', 0, null, ['I', 'II', 'I+II']), P_('Mix', 1, fPct)]],
    ['Wide', 'Subtle stereo shimmer, mono-safe', [P_('Mode', .333, null, ['1', '2', '3', '4']), P_('Mix', 1, fPct)]],
    ['Flanger', 'Jet sweeps with feedback', [P_('Rate', .3, v => expmap(v, .02, 5).toFixed(2) + ' Hz'), P_('Depth', .6, fPct), P_('Manual', .4, v => fMs(expmap(v, .1, 10))), P_('Feedback', .7, v => fPct(linmap(v, -.95, .95))), P_('Mix', .7, fPct), P_('Stereo', .5, v => Math.round(v * 180) + '°')]]] },
  9: { mode0: ['Classic', 'Hard ceiling with adjustable softness'], more: [['Smooth', 'Soft knee into the ceiling, oversampled', CLIP_P], ['Warm', 'Rounded, slightly asymmetric', CLIP_P]] },
  10: { mode0: ['Digital', 'Bits and sample rate'], more: [
    ['12-bit', '12-bit sampler grit, resonant filter', [P_('Drive', 0, v => '+' + linmap(v, 0, 18).toFixed(1) + ' dB'), P_('Filter', .7, v => fHz(expmap(v, 500, 18000))), P_('Resonance', .1, fPct), P_('Mix', 1, fPct)]],
    ['Lo-fi', 'Crunchy, squashed, a little noisy', [P_('Amount', .4, fPct), P_('Tone', .6, v => fHz(expmap(v, 800, 16000))), P_('Noise', .2, fPct), P_('Compress', .4, fPct), P_('Mix', 1, fPct)]]] },
  12: { mode0: ['Classic', 'Six stages, adjustable'], more: [['Vintage', 'Four-stage pedal swirl, one knob', [P_('Rate', .4, v => expmap(v, .1, 10).toFixed(2) + ' Hz'), P_('Mix', 1, fPct), P_('Voice', 0, null, ['Feedback', 'Clean'])]]] },
  13: { mode0: ['Transparent', 'Clean loudness'], more: [['Punchy', 'Keeps the hit of drums', LIM_P], ['Aggressive', 'Loud and forward, with a little clip', LIM_P], ['Safe', 'Slow, never crosses the ceiling', LIM_P]] },
  14: { mode0: ['Classic', 'Three bands, squeezed from both sides'], more: [['Squash', 'Heavy upward and downward squeeze', [...XO.map((p, i) => P_(p.n, i ? .398 : .166, p.f)), P_('Depth', 1, fPct), P_('Time', .5, v => expmap(v, .1, 10).toFixed(2) + '×'), P_('Upward', 1, fPct), P_('Downward', 1, fPct), P_('Input', .5, v => fSign(v, -24, 24)), ...BANDG, P_('Output', .594, v => fSign(v, -24, 24))]]] },   // +4.5 dB: at full depth it sits near unity on a mix
  22: { mode0: ['Classic', 'Filter up, echo, reverb and a little dirt'], more: [['Wash', 'A wall of reverb that swallows the mix', GRIN_P], ['Dub', 'Echoes running off into a narrow band', GRIN_P],
    ['Grit', 'Drive and crush, thinner as it climbs', GRIN_P], ['Space', 'Swirling phaser, wide and washed', GRIN_P], ['Pump', 'A quarter-note pump that digs in harder', GRIN_P]] },
  23: { mode0: ['Overdrive', 'Pedal drive: a mid push into a warm clip'], more: [['Distortion', 'Op-amp into diodes: tight, aggressive', DIST_P('Hardness', .6)], ['Amp', 'Two preamp stages into a speaker', DIST_P('Cabinet', .7)],
    ['Fold', 'Folds back when loud: growls and metal', DIST_P('Symmetry', 0)], ['Rectify', 'The wave flipped up: octave fuzz', DIST_P('Half–full', .5)], ['Bass', 'A driven top over clean, untouched lows', DIST_P('Split', .45, v => fHz(expmap(v, 60, 400)))]] },
  26: { mode0: ['Shift', 'Pitch and voice character, apart'], more: [['Robot', 'Every note on one pitch', [P_('Note', 0, null, NOTE12), P_('Octave', 1 / 3, null, ['2', '3', '4', '5']), P_('Formant', .5, fSt), P_('Mix', 1, fPct), P_('Output', .8, v => fDb(linmap(v, -24, 6)))]],
    ['Octaves', 'Layers an octave below and above', [P_('Down', .7, fPct), P_('Up', 0, fPct), P_('Dry', 1, fPct), P_('Formant', .5, fSt), P_('Mix', 1, fPct)]]] },
  15: { mode0: ['Studio', 'Pro reel-to-reel: warm and steady'], more: [['Cassette', 'Darker, wobblier, hissier', TAPE_P], ['Worn', 'Old tape: dull, wobbly, the odd dropout', TAPE_P]] },
};
const FX_DEFS = [
  { name: 'EQ', short: 'EQ', params: [P_('Low cut', 0, v => v <= .001 ? 'Off' : fHz(expmap(v, 20, 1000))), P_('Low gain', .5, v => fDb(linmap(v, -18, 18))), P_('Low freq', .343, v => fHz(expmap(v, 30, 1000))),
    P_('Mid gain', .5, v => fDb(linmap(v, -18, 18))), P_('Mid freq', .5, v => fHz(expmap(v, 100, 10000))), P_('Mid Q', .366, v => expmap(v, .3, 8).toFixed(2)),
    P_('High gain', .5, v => fDb(linmap(v, -18, 18))), P_('High freq', .646, v => fHz(expmap(v, 1000, 16000))), P_('High cut', 1, v => v >= .999 ? 'Off' : fHz(expmap(v, 1000, 20000))),
    P_('Output', .5, v => fDb(linmap(v, -18, 18)))] },
  { name: 'Compressor', short: 'Comp', params: [P_('Threshold', .7, v => fDb(linmap(v, -60, 0))), P_('Ratio', .463, v => expmap(v, 1, 20).toFixed(1) + ':1'), P_('Attack', .667, v => fMs(expmap(v, .1, 100))),
    P_('Release', .5, v => fMs(expmap(v, 10, 1000))), P_('Knee', .333, v => fDb(linmap(v, 0, 18))), P_('Makeup', 0, v => fDb(linmap(v, 0, 24))), P_('Mix', 1, fPct),
    P_('Key HPF', 0, v => v <= .001 ? 'Off' : fHz(expmap(v, 20, 500)))] },
  { name: 'Filter', short: 'Filter', params: [P_('Type', 0, null, ['LP', 'HP', 'BP', 'Notch']), P_('Cutoff', .7, v => fHz(expmap(v, 20, 20000))), P_('Resonance', .1, v => (0.5 + v * v * 19.5).toFixed(1)),
    P_('Slope', 0, null, ['12 dB', '24 dB']), P_('Drive', 0, v => fDb(linmap(v, 0, 24))), P_('Mix', 1, fPct)] },
  { name: 'Saturation', short: 'Sat', params: [P_('Type', 0, null, ['Soft', 'Hard', 'Tube', 'Fold']), P_('Drive', .333, v => fDb(linmap(v, 0, 36))), P_('Tone', .5, v => { const t = Math.round((v * 2 - 1) * 100); return t === 0 ? '0' : (t > 0 ? '+' : '−') + Math.abs(t); }),
    P_('Mix', 1, fPct), P_('Output', .8, v => fDb(linmap(v, -24, 6))), P_('Auto gain', 1, null, ['Off', 'On'])] },
  { name: 'Delay', short: 'Delay', params: [P_('Sync', 1, null, ['Off', 'On']), P_('Division', .7, null, ['1/32', '1/16T', '1/16', '1/8T', '1/16D', '1/8', '1/4T', '1/8D', '1/4', '1/4D', '1/2']), P_('Time', .726, v => fMs(expmap(v, 1, 2000))),
    P_('Feedback', .42, v => fPct(linmap(v, 0, .95))), P_('Mix', .35, fPct), P_('Ping-pong', 0, null, ['Off', 'On']), P_('Low cut', .35, v => fHz(expmap(v, 20, 2000))), P_('High cut', .598, v => fHz(expmap(v, 1000, 20000)))] },
  { name: 'Reverb', short: 'Verb', params: [P_('Size', .5, fPct), P_('Decay', .548, v => fMs(expmap(v, .2, 20) * 1000)), P_('Damping', .598, v => fHz(expmap(v, 1000, 20000))), P_('Predelay', .05, v => fMs(linmap(v, 0, 200))),
    P_('Mix', .3, fPct), P_('Width', 1, fPct), P_('Low cut', .515, v => fHz(expmap(v, 20, 1000)))] },
  { name: 'Ducker', short: 'Duck', key: true, params: [P_('Trigger', 0, null, ['Notes', 'Audio']), P_('Depth', .4, v => '−' + linmap(v, 0, 60).toFixed(1) + ' dB'), P_('Attack', .02, v => fMs(linmap(v, 0, 50))),
    P_('Hold', .08, v => fMs(linmap(v, 0, 500))), P_('Release', .628, v => fMs(expmap(v, 10, 1000))), P_('Curve', .65, v => (v * 2 - 1).toFixed(2)), P_('Lookahead', .25, v => fMs(linmap(v, 0, 20))),
    P_('Threshold', .6, v => fDb(linmap(v, -60, 0))), P_('Band', 0, null, ['Full', 'Lows', 'Highs']), P_('Split', .35, v => fHz(expmap(v, 40, 2000)))] },
  { name: 'Utility', short: 'Util', params: [P_('Gain', .5, v => fDb(linmap(v, -24, 24))), P_('Width', .5, v => fPct(linmap(v, 0, 2))), P_('Pan', .5, fPan)] },
  { name: 'Chorus', short: 'Chorus', params: [P_('Rate', .45, v => expmap(v, .05, 6).toFixed(2) + ' Hz'), P_('Depth', .5, fPct), P_('Delay', .35, v => fMs(linmap(v, 1, 25))), P_('Feedback', 0, v => fPct(linmap(v, 0, .7))), P_('Mix', .5, fPct)] },
  { name: 'Clipper', short: 'Clip', params: [P_('Drive', 0, v => fDb(linmap(v, 0, 24))), P_('Ceiling', 1, v => fDb(linmap(v, -24, 0))), P_('Softness', .2, fPct), P_('Mix', 1, fPct)] },
  { name: 'Bitcrush', short: 'Crush', params: [P_('Bits', .5, v => Math.round(linmap(v, 16, 2) * 10) / 10 + ' bit'), P_('Downsample', .3, v => '÷' + expmap(v, 1, 50).toFixed(1)), P_('Mix', 1, fPct)] },
  { name: 'Transient', short: 'Trans', params: [P_('Attack', .5, v => { const t = Math.round((v * 2 - 1) * 100); return (t > 0 ? '+' : '') + t + '%'; }), P_('Sustain', .5, v => { const t = Math.round((v * 2 - 1) * 100); return (t > 0 ? '+' : '') + t + '%'; }), P_('Output', .5, v => fDb(linmap(v, -12, 12)))] },
  { name: 'Phaser', short: 'Phase', params: [P_('Rate', .4, v => expmap(v, .03, 5).toFixed(2) + ' Hz'), P_('Depth', .6, fPct), P_('Feedback', .4, v => fPct(linmap(v, 0, .85))), P_('Mix', .5, fPct), P_('Center', .5, v => fHz(expmap(v, 200, 4000)))] },
  { name: 'Limiter', short: 'Limit', params: LIM_P },
  { name: 'Multiband (old)', logo: 'Multiband', short: 'Multi', legacy: true, params: MB_CLASSIC },   // kept so older projects play as they did; new ones get Multiband (31)
  { name: 'Tape', short: 'Tape', params: TAPE_P },
  { name: 'Gate', short: 'Gate', key: true, params: [P_('Threshold', .5, v => fDb(linmap(v, -80, 0))), P_('Range', 1, v => '−' + Math.round(linmap(v, 0, 80)) + ' dB'), P_('Attack', .3, v => fMs(expmap(v, .05, 50))),
    P_('Hold', .1, v => fMs(linmap(v, 0, 500))), P_('Release', .4, v => fMs(expmap(v, 5, 2000))), P_('Hysteresis', .333, v => linmap(v, 0, 12).toFixed(1) + ' dB')] },
  { name: 'Disperser', short: 'Disp', params: [P_('Amount', .5, v => Math.round(1 + v * 47) + ' stages'), P_('Frequency', .55, v => fHz(expmap(v, 20, 20000))), P_('Pinch', .5, v => expmap(v, .2, 8).toFixed(2)), P_('Mix', 1, fPct)] },
  { name: 'Autopan', short: 'Pan', params: [P_('Sync', 1, null, ['Off', 'On']), P_('Division', .4, null, ['1/16', '1/8', '1/4', '1/2', '1 bar', '2 bars']), P_('Rate', .5, v => expmap(v, .05, 20).toFixed(2) + ' Hz'),
    P_('Depth', .7, fPct), P_('Shape', 0, null, ['Sine', 'Triangle', 'Square']), P_('Phase', 0, v => Math.round(v * 360) + '°')] },
  { name: 'Shaper', short: 'Shape', params: [P_('Sync', 1, null, ['Off', 'On']), P_('Division', 3 / 7, null, ['1/32', '1/16', '1/8', '1/4', '1/2', '1 bar', '2 bars', '4 bars']), P_('Rate', .5, v => expmap(v, .05, 20).toFixed(2) + ' Hz'),
    P_('Depth', .8, fPct), P_('Filter', 0, v => v < .005 ? 'Off' : fPct(v)), P_('Smooth', .15, v => fMs(v * v * 50)), P_('Phase', 0, v => Math.round(v * 360) + '°'), P_('Stereo', 0, v => Math.round(v * 180) + '°')] },
  { name: 'Vinyl', short: 'Vinyl', params: [P_('Crackle', .3, fPct), P_('Noise', .2, fPct), P_('Wear', .3, fPct), P_('Wow', .15, fPct), P_('Stop', 0, null, ['Off', 'On']),
    P_('Stop time', .684, v => fMs(expmap(v, .05, 4) * 1000)), P_('Start time', .474, v => fMs(expmap(v, .05, 4) * 1000)), P_('Mix', 1, fPct)] },
  { name: 'Step FX', short: 'Steps', params: [P_('Steps', 0, null, ['1/16 · 1 bar', '1/8 · 2 bars', '1/32 · ½ bar']), P_('Repeat', 1 / 3, null, ['1/16', '1/32', '1/64', '1/8']),
    P_('Filter', .6, fPct), P_('Smooth', .3, v => fMs(.5 + v * v * 30)), P_('Mix', 1, fPct), P_('Stop time', 1, v => Math.round((.15 + .85 * v) * 100) + '%')] },   // Stop time: how much of a run of tape-stop steps the stop takes (less: a quicker stop, then silence)
  { name: 'Grin', short: 'Grin', params: GRIN_P },
  { name: 'Distortion', short: 'Dist', params: DIST_P('Asymmetry', .3) },
  { name: 'Inflate', short: 'Infl', params: [P_('Input', 1 / 3, v => fDb(linmap(v, -6, 12))), P_('Effect', .5, fPct), P_('Curve', .5, v => { const c = Math.round((v - .5) * 100); return c > 0 ? '+' + c : String(c); }),
    P_('Clip 0 dB', 1, null, ['Off', 'On']), P_('Bands', 0, null, ['One', 'Three']), P_('Output', 2 / 3, v => fDb(linmap(v, -12, 6)))] },
  { name: 'Resonator', short: 'Reso', params: [P_('Notes', .5, null, ['Root', 'Root + 5th', 'Chord', '7th chord', 'Scale']), P_('Range', 1 / 3, null, ['1 oct', '2 oct', '3 oct', '4 oct']), P_('Octave', 1 / 3, null, ['−1', '0', '+1', '+2']),
    P_('Decay', .55, v => { const t = expmap(v, .1, 10); return t < 1 ? Math.round(t * 1000) + ' ms' : t.toFixed(1) + ' s'; }), P_('Bright', .55, fPct), P_('Motion', .25, fPct), P_('Arp', 0, null, ['Off', '1/4', '1/8', '1/16']), P_('Mix', .35, fPct)] },
  { name: 'Pitch', short: 'Pitch', params: [P_('Pitch', .5, fSt), P_('Formant', .5, fSt), P_('Drive', 0, fPct), P_('Mix', 1, fPct), P_('Output', .8, v => fDb(linmap(v, -24, 6)))] },
  { name: 'Frequency shift', short: 'Shift', params: [P_('Shift', .6, v => { const x = linmap(v, -1, 1), hz = Math.sign(x) * x * x * 2000; return (hz > 0 ? '+' : hz < 0 ? '−' : '') + (Math.abs(hz) < 10 ? Math.abs(hz).toFixed(1) : Math.round(Math.abs(hz))) + ' Hz'; }),
    P_('Stereo', 0, v => v < .01 ? 'Same' : v > .99 ? 'Opposite' : fPct(v)), P_('Feedback', 0, fPct), P_('Mix', 1, fPct)] },
  { name: 'Ring mod', short: 'Ring', params: [P_('Frequency', .45, v => fHz(expmap(v, 20, 5000))), P_('Shape', 0, null, ['Sine', 'Triangle', 'Square']), P_('Amount', 1, v => v < .02 ? 'Tremolo' : v > .98 ? 'Ring' : fPct(v)), P_('Stereo', 0, v => Math.round(v * 180) + '°'), P_('Mix', .5, fPct)] },
  { name: 'Imager', short: 'Image', params: [P_('Low split', .5, v => fHz(expmap(v, 60, 600))), P_('Mid split', .5, v => fHz(expmap(v, 400, 4000))), P_('High split', .5, v => fHz(expmap(v, 2000, 16000))),
    P_('Low width', .5, v => Math.round(v * 200) + '%'), P_('Low-mid width', .5, v => Math.round(v * 200) + '%'), P_('High-mid width', .5, v => Math.round(v * 200) + '%'), P_('High width', .5, v => Math.round(v * 200) + '%'), P_('Stereoize', 0, fPct), P_('Output', .5, v => fDb(linmap(v, -12, 12)))] },
  { name: 'De-esser', short: 'De-ess', params: [P_('Frequency', .5, v => fHz(expmap(v, 3000, 12000))), P_('Threshold', .6, v => fDb(linmap(v, -50, 0))), P_('Range', .25, v => '−' + linmap(v, 0, 24).toFixed(1) + ' dB'), P_('Mode', 0, null, ['Split', 'Wide']), P_('Listen', 0, null, ['Off', 'On'])] },
  { name: 'Multiband', short: 'Multi', params: MBD_P },
  { name: 'Air', short: 'Air', params: [P_('Mid air', .3, fPct), P_('High air', .3, fPct), P_('Link', 0, null, ['Off', 'On']), P_('Trim', .5, v => fSign(v, -12, 12)), P_('Mix', 1, fPct)] },
  { name: 'Tame', short: 'Tame', params: [P_('Depth', .5, fPct), P_('Threshold', .5, v => linmap(v, 0, 12).toFixed(1) + ' dB'), P_('Sharpness', .5, fPct), P_('Focus low', .4745, v => fHz(expmap(v, 100, 8000))), P_('Focus high', .9255, v => fHz(expmap(v, 1000, 20000))),
    P_('Attack', .349, v => fMs(expmap(v, 1, 100))), P_('Release', .5315, v => fMs(expmap(v, 10, 500))), P_('Mode', 0, null, ['Stereo', 'Mid', 'Side']), P_('Listen', 0, null, ['Off', 'On']), P_('Mix', 1, fPct)] },
  { name: 'Hyper', short: 'Hyper', params: [P_('Rate', .5, v => expmap(v, .05, 5).toFixed(2) + ' Hz'), P_('Detune', .35, v => (v * 35).toFixed(1) + ' ct'), P_('Voices', 2 / 6, null, ['2', '3', '4', '5', '6', '7', '8']), P_('Spread', .8, fPct), P_('Mix', .5, fPct), P_('Low cut', .4, v => fHz(expmap(v, 20, 800))), P_('Size', .41176, v => Math.round(linmap(v, 30, 200)) + '%'), P_('Dimension', 0, fPct)] },
];
// Shaper shapes (the drawn curve: 1 = full level, 0 = the Depth's dip) and Step FX actions
const FX_LFO_SHAPES = { Pump: [{ x: 0, y: 0, c: -.65 }, { x: .55, y: 1, c: 0 }, { x: .97, y: 1, c: 0 }], 'Gate 1/8': [{ x: 0, y: 1, c: 0 }, { x: .45, y: 1, c: 0 }, { x: .5, y: 0, c: 0 }, { x: .95, y: 0, c: 0 }],
  Trance: [0, 1, 0, 1, 1, 0, 1, 0, 1, 1, 0, 1, 0, 1, 1, 0].flatMap((v, i) => [{ x: i / 16, y: v, c: 0 }, { x: i / 16 + .055, y: v, c: 0 }]), Sine: [{ x: 0, y: .5, c: -.19 }, { x: .25, y: 1, c: .19 }, { x: .5, y: .5, c: -.19 }, { x: .75, y: 0, c: .19 }],
  Triangle: [{ x: 0, y: 0, c: 0 }, { x: .5, y: 1, c: 0 }], 'Saw down': [{ x: 0, y: 1, c: 0 }, { x: .97, y: 0, c: 0 }], 'Saw up': [{ x: 0, y: 0, c: 0 }, { x: .97, y: 1, c: 0 }], Swell: [{ x: 0, y: 0, c: .6 }, { x: .97, y: 1, c: 0 }] };
const STEP_ACTS = [['Through', '#4a4a4f'], ['Mute', '#16161a'], ['Repeat', '#f2b544'], ['Reverse', '#5ec8e0'], ['Half', '#b48cff'], ['Filter', '#4fe0b0'], ['Tape stop', '#ff6b4a']];
const STEP_DEFAULT = [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 2, 2, 6, 6];
const FX_TYPES = { EQ: 0, COMP: 1, FILTER: 2, SAT: 3, DELAY: 4, REVERB: 5, DUCK: 6, UTIL: 7, CHORUS: 8, CLIP: 9, CRUSH: 10, TRANS: 11, PHASER: 12, LIMIT: 13, MBAND: 14, TAPE: 15, GATE: 16, DISP: 17, APAN: 18, LFOT: 19, VINYL: 20, STEP: 21, GRIN: 22, DIST: 23, INFL: 24, RESO: 25, PITCH: 26, FSHIFT: 27, RING: 28, IMAGER: 29, DEESS: 30, MBD: 31, AIR: 32, TAME: 33, HYPER: 34 };
// every effect lists its modes; mode 0 is the effect's original design (old projects play it unchanged)
FX_DEFS.forEach((d, t) => { const m = FX_MODES[t]; d.modes = [{ n: m ? m.mode0[0] : '', blurb: m ? m.mode0[1] : '', params: d.params }].concat(m ? m.more.map(([n, blurb, params]) => ({ n, blurb, params })) : []); });
FX_DEFS[7].params.push(P_('Bass mono', 0, fHzOff(20, 500)));
// the filters with an LFO can lock it to the song (Off: free, at LFO rate); its shape is drawn like the Shaper's (f.lfo)
// a dry/wet Mix on the effects that have none of their own (last control; the engine blends it, see genMix in dsp/engine.cpp).
// Not on Utility (its Gain is the same thing) or the Limiter (a blend would cross its ceiling).
const GEN_MIX = [0, 6, 11, 16, 18, 19, 24, 29, 30];
{ const seen = new Set(); FX_DEFS[2].modes.slice(1).forEach(m => { if (seen.has(m.params)) return; seen.add(m.params); m.params.push(P_('LFO sync', 0, null, ['Off', '1/16', '1/8', '1/4', '1/2', '1 bar', '2 bars', '4 bars'])); }); }
GEN_MIX.forEach(t => FX_DEFS[t].modes.forEach(m => { if (!m.params.some(p => p.n === 'Mix')) m.params.push(Object.assign(P_('Mix', 1, fPct), { gen: true })); }));
// the Clean EQ's five bands (2026-12-20): a low-mid and a high-mid bell join the low shelf, mid bell and high shelf. They go after Mix so every
// saved control keeps its place; flat by default, so a project made before sounds exactly the same.
FX_DEFS[0].params.push(P_('Low-mid gain', .5, v => fDb(linmap(v, -18, 18))), P_('Low-mid freq', .468, v => fHz(expmap(v, 40, 2000))), P_('Low-mid Q', .366, v => expmap(v, .3, 8).toFixed(2)),
  P_('High-mid gain', .5, v => fDb(linmap(v, -18, 18))), P_('High-mid freq', .49, v => fHz(expmap(v, 600, 16000))), P_('High-mid Q', .366, v => expmap(v, .3, 8).toFixed(2)));
const fxParams = f => (FX_DEFS[f.type].modes[f.mode | 0] || FX_DEFS[f.type].modes[0]).params;
// v: which design of the effect this is. An effect saved before 2026-12-24 has none (0) and keeps the sound it was saved with; new ones get the newer design
// where there is one (FX_NEWER: the Clean EQ, the reverbs, the limiters and the Resonator; see Fx.gen in dsp/engine.cpp).
const FXV = 2, FX_NEWER = { 0: [0], 5: [0, 1, 2, 3, 4], 13: [0, 1, 2, 3], 25: null }, fxHasNewer = f => f.type in FX_NEWER && (!FX_NEWER[f.type] || FX_NEWER[f.type].includes(f.mode | 0));
function newFx(type, over, mode = 0) { const f = { type, mode, v: FXV, on: true, p: FX_DEFS[type].modes[mode].params.map(p => p.d), key: null, trig: [] }; if (over) for (const k in over) f.p[+k] = over[k];
  if (type === 19) f.lfo = FX_LFO_SHAPES.Pump.map(q => Object.assign({}, q)); if (type === 21) f.steps = STEP_DEFAULT.slice(); return f; }
// switch modes: a control with the same name keeps its value (delay time, mix, crossovers); the rest start at the new mode's defaults
function setFxMode(f, mode) { const old = fxParams(f), neu = FX_DEFS[f.type].modes[mode].params, keep = {}; old.forEach((p, i) => { keep[p.n] = f.p[i]; });
  f.mode = mode; f.p = neu.map(p => keep[p.n] != null && !p.opts === !old.find(o => o.n === p.n).opts ? keep[p.n] : p.d); return f; }
const optVal = (k, n) => n > 1 ? k / (n - 1) : 0;
// an effect as a preset describes it: { type } or { fx: 'Distortion' } (by name), an optional mode (index or name) and settings by control name:
// a number is the knob position (0..1), a word picks that option ({ fx: 'Filter', mode: 'Formant', p: { Vowel: .3, 'LFO sync': '1/8' } })
function fxFromSpec(s) {
  const type = s.type != null ? s.type : FX_DEFS.findIndex(d => d.name === s.fx); if (!FX_DEFS[type]) throw new Error('no effect called ' + (s.fx || s.type));
  const modes = FX_DEFS[type].modes, mode = typeof s.mode === 'string' ? modes.findIndex(m => m.n === s.mode) : s.mode || 0; if (!modes[mode]) throw new Error(`${FX_DEFS[type].name} has no mode ${s.mode}`);
  const f = newFx(type, null, mode), ps = modes[mode].params;
  for (const k in s.p || {}) { const i = ps.findIndex(q => q.n === k), v = s.p[k]; if (i < 0) throw new Error(`${FX_DEFS[type].name} has no control ${k}`);
    if (typeof v === 'string') { const o = (ps[i].opts || []).indexOf(v); if (o < 0) throw new Error(`${FX_DEFS[type].name} ${k} has no option ${v}`); f.p[i] = optVal(o, ps[i].opts.length); } else f.p[i] = Math.max(0, Math.min(1, v)); }
  if (s.on === false) f.on = false; if (s.steps) f.steps = s.steps.slice(); if (s.lfo) f.lfo = s.lfo.map(q => Object.assign({ c: 0 }, q)); return f; }

/* ---------- channels ---------- */
function chanKind(c) { return c < G0 ? 'pad' : c < B0 ? 'group' : c < R0 ? 'bus' : c < MASTER ? 'return' : 'master'; }
function chanDefaultName(c) { const k = chanKind(c); return k === 'group' || k === 'bus' ? 'Group ' + (c - G0 + 1) : k === 'return' ? 'Return ' + 'AB'[c - R0] : k === 'master' ? 'Master' : ''; }
/* ---------- the console (a project's mixer can be a console; None keeps the plain mixer) ----------
   Every channel has a channel EQ (eq: before or after its inserts) and a compressor (bus: named for the days when only groups and the
   master had one), engine slots 8 and 9, so their automation keys are "c.8.i" and "c.9.i". A console adds its Drive (drv): gain into its own
   input stage. None has the plain, transparent EQ and Compressor from the effects list.
   P.cv is which version of the consoles a song has: 2 from 2026-12-25 on (dsp/desk.inc); 1 for a song that already used one, which keeps the
   sound it was mixed on until a console is picked again. Each part's v says the same to the engine (Fx::gen). */
const CONSOLES = [['none', 'None', 'Clean EQ and compressor'], ['clean', 'Clean', 'Four-band EQ, VCA compressor'],
  ['punchy', 'Punchy', 'Stepped EQ, punchy compressor'], ['warm', 'Warm', 'Fixed-point EQ, smooth compressor'], ['crunchy', 'Crunchy', 'Three-band EQ, compressor and gate']];
const CEQ_P = [P_('High-pass', 0, v => v <= .001 ? 'Off' : fHz(expmap(v, 16, 350))), P_('Low-pass', 1, v => v >= .999 ? 'Off' : fHz(expmap(v, 3000, 22000))),
  P_('HF gain', .5, v => fSign(v, -15, 15)), P_('HF freq', .706, v => fHz(expmap(v, 1500, 16000))), P_('HF shape', 0, null, ['Shelf', 'Bell']),
  P_('HMF gain', .5, v => fSign(v, -15, 15)), P_('HMF freq', .654, v => fHz(expmap(v, 600, 7000))), P_('HMF Q', .6476, v => expmap(v, .1, 3.5).toFixed(2)),
  P_('LMF gain', .5, v => fSign(v, -15, 15)), P_('LMF freq', .435, v => fHz(expmap(v, 200, 2500))), P_('LMF Q', .6476, v => expmap(v, .1, 3.5).toFixed(2)),
  P_('LF gain', .5, v => fSign(v, -15, 15)), P_('LF freq', .445, v => fHz(expmap(v, 30, 450))), P_('LF shape', 0, null, ['Shelf', 'Bell']), P_('Curve', 0, null, ['Classic', 'Modern'])];
// the EQ's curve as the desk draws it (the engine's filters follow it to within about a dB right up to 20 kHz): dB at f for parameters p
const ceqMidMax = (v, modern) => 15 + (modern ? 5 : 3) * v;   // the mids reach further as they narrow
function ceqBands(p) { const ex = (v, a, b) => a * Math.pow(b / a, v), ln = (v, a, b) => a + (b - a) * v, mod = p[14] >= .5, B = [];
  const gh = ln(p[2], -15, 15), gb = ln(p[11], -15, 15), mm = ceqMidMax(p[7], mod), ml = ceqMidMax(p[10], mod), gm = (p[5] * 2 - 1) * mm, gl = (p[8] * 2 - 1) * ml;
  if (Math.abs(gh) > .05) B.push(p[4] >= .5 ? ['pk', ex(p[3], 1500, 16000), mod ? .5 + Math.abs(gh) / 15 : .9, gh] : [mod ? 'hs' : 'hs1', ex(p[3], 1500, 16000), 1.1, gh]);
  if (Math.abs(gm) > .05) B.push(['pk', ex(p[6], 600, 7000), ex(p[7], .1, 3.5) * (mod ? .6 + 1.2 * Math.abs(gm) / mm : 1), gm]);
  if (Math.abs(gl) > .05) B.push(['pk', ex(p[9], 200, 2500), ex(p[10], .1, 3.5) * (mod ? .6 + 1.2 * Math.abs(gl) / ml : 1), gl]);
  if (Math.abs(gb) > .05) B.push(p[13] >= .5 ? ['pk', ex(p[12], 30, 450), mod ? .5 + Math.abs(gb) / 15 : .9, gb] : [mod ? 'ls' : 'ls1', ex(p[12], 30, 450), 1.1, gb]);
  return { B, hp: p[0] > .001 ? ex(p[0], 16, 350) : 0, lp: p[1] < .999 ? ex(p[1], 3000, 22000) : 0 }; }
// the second version's Clean (dsp/desk.inc): its bands share two amplifiers, HF with HMF and LMF with LF, so P holds them in pairs, each band drawn up as a boost with the way it goes
function ceqBands2(p) { const ex = (v, a, b) => a * Math.pow(b / a, v), ln = (v, a, b) => a + (b - a) * v, mod = p[14] >= .5;
  const gh = ln(p[2], -15, 15), gb = ln(p[11], -15, 15), mm = ceqMidMax(p[7], mod), ml = ceqMidMax(p[10], mod), gm = (p[5] * 2 - 1) * mm, gl = (p[8] * 2 - 1) * ml, on = g => Math.abs(g) > .05;
  const bell = (f, q, g, top) => [ceqDig('pk', f, q / Math.pow(10, (mod ? top : Math.abs(g)) / 40), Math.abs(g)), Math.sign(g)], shelf = (t, f, g) => [ceqDig(mod ? t : t + '1', f * Math.pow(10, (t === 'hs' ? -1 : 1) * Math.abs(g) / (mod ? 160 : 40)), 1.1, Math.abs(g)), Math.sign(g)], P = [[], []];   // (shelfAt)
  if (on(gh)) P[0].push(p[4] >= .5 ? bell(ex(p[3], 1500, 16000), 1.2, gh, 15) : shelf('hs', ex(p[3], 1500, 16000), gh)); if (on(gm)) P[0].push(bell(ex(p[6], 600, 7000), ex(p[7], .1, 3.5), gm, mm));
  if (on(gl)) P[1].push(bell(ex(p[9], 200, 2500), ex(p[10], .1, 3.5), gl, ml)); if (on(gb)) P[1].push(p[13] >= .5 ? bell(ex(p[12], 30, 450), 1.2, gb, 15) : shelf('ls', ex(p[12], 30, 450), gb));
  return { B: [], P: P.filter(q => q.length), hp: p[0] > .001 ? ex(p[0], 16, 350) : 0, lp: p[1] < .999 ? ex(p[1], 3000, 22000) : 0 }; }
// the second Warm, as in dsp/desk.inc: both its shelves are (D + X·N) / (D - X·N) with X = (G - 1) / (G + 1), and the high-pass has its own shape at each setting
const WLOW = [[.1421, 4.6139, 4.0523, 4.6667, 1.0976, 1.9569, 1.4316, 1.8995, 2.0879], [.1321, 3.0542, 3.1456, 3.2369, .8184, 2.0453, 1.2384, 1.9288, 2.1298], [.1575, 1.8569, 2.6753, 2.1923, .5814, 2.0391, .9144, 1.7602, 1.7445], [.278, 1.3838, 3.3333, 2.3342, .7244, 1.7553, .3088, .9045, .5059]];
const WHPF = [[.8397, .8404, .4294], [.8219, 1.1032, .9905], [.9298, 1.2952, 1.1442], [1.0353, 1.322, 1.084]], WMQ = [.27, .294, .283, .255, .41, .567], gainX = g => { const v = Math.pow(10, g / 20); return (v - 1) / (v + 1); };
function weqDb({ lo, gl, gh, hp }, f) { let d = 0; const db = (dr, di, nr, ni, X) => 10 * Math.log10(((dr + X * nr) ** 2 + (di + X * ni) ** 2) / ((dr - X * nr) ** 2 + (di - X * ni) ** 2));
  if (lo && Math.abs(gl) > .02) { const c = WLOW[lo - 1], X = gainX(gl), q = X * X, [n1, d2, d1, d0] = [0, 1, 2, 3].map(i => c[1 + i] * (1 + c[5 + i] * q)), w = f / (3 * WEQ_HZ.lf[lo]); d += db(d0 - d2 * w * w, (d1 - w * w) * w, d0 - c[0] * q * w * w, n1 * w, X); }
  if (Math.abs(gh) > .05) { const X = gainX(Math.abs(gh)), q = X * X, w = f / 1000; d += Math.sign(gh) * db(.4449 * (1 - .3474 * q) - w * w, 1.5599 * (1 + .402 * q) * w, -(1 + .0325 * X) * w * w, .0029 * (1 - 20.73 * q) * w, X); }
  if (hp) { const [a, Q, b] = WHPF[hp - 1], x = (f / WEQ_HZ.hp[hp] / a) ** 2, y = (f / WEQ_HZ.hp[hp] / b) ** 2; d += 10 * Math.log10(x * x / ((1 - x) ** 2 + x / Q / Q)) + 10 * Math.log10(y / (1 + y)); }
  return d; }
function conBands(eq) {   // the curve of whichever console's EQ this is
  const p = eq.p, v2 = eq.v >= 2; if (eq.type === 40) return v2 ? ceqBands2(p) : ceqBands(p); const B = [], ix = (v, n) => Math.max(0, Math.min(n - 1, Math.round(v * (n - 1))));
  if (eq.type === 42) { const g = i => PEQ_GAINS[ix(p[i], 11)], pq = g0 => v2 ? .56 + .045 * Math.abs(g0) : .4 + .12 * Math.abs(g0);
    const gh = g(1), gm = g(4), gl = g(6), fh = PEQ_HZ[0][ix(p[0], 5)], fm = PEQ_HZ[1][ix(p[3], 5)], fl = PEQ_HZ[2][ix(p[5], 5)];
    const at = g0 => v2 ? Math.pow(10, Math.abs(g0) / 80) : 1; if (gh) B.push(p[2] >= .5 ? ['hs', fh / at(gh), .7071, gh] : ['pk', fh, pq(gh), gh]); if (gm) B.push(['pk', fm, pq(gm), gm]); if (gl) B.push(p[7] >= .5 ? ['ls', fl * at(gl), .7071, gl] : ['pk', fl, pq(gl), gl]);
    if (p[8] >= .5) B.push(['hp2', 50, .7071, 0], ['lp2', 15000, .7071, 0]);
    return { B, hp: 0, lp: 0 }; }
  if (eq.type === 46) { const gh = (p[0] * 2 - 1) * 15, gm = (p[1] * 2 - 1) * 12, gl = (p[3] * 2 - 1) * 15, up = g => Math.pow(10, Math.abs(g) / 40);
    if (Math.abs(gh) > .05) B.push(['hs1', 12000 / up(gh), 1, gh]); if (Math.abs(gm) > .05) B.push(['pk', 100 * Math.pow(80, p[2]), .38 / up(gm), gm]); if (Math.abs(gl) > .05) B.push(['ls1', 80 * up(gl), 1, gl]);
    return { B, hp: p[4] >= .5 ? 75 : 0, lp: 0 }; }
  const hp = WEQ_HZ.hp[ix(p[0], 5)], lf = WEQ_HZ.lf[ix(p[1], 5)], gl = (p[2] * 2 - 1) * 16, fm = WEQ_HZ.mid[ix(p[3], 6)], gm = (p[4] * 2 - 1) * 18, gh = (p[6] * 2 - 1) * 16;
  if (v2) { const q = gainX(gm) ** 2; if (Math.abs(gm) > .05) B.push(['pk', fm, WMQ[ix(p[3], 6)] * (1 + .27 * q) / Math.sqrt(1 - q) * (p[5] >= .5 ? 2.6 : 1), gm]); return { B, W: { lo: ix(p[1], 5), gl, gh, hp: ix(p[0], 5) }, hp: 0, lp: 0 }; }
  if (lf && Math.abs(gl) > .05) B.push(['ls', lf, 1, gl]); if (Math.abs(gm) > .05) B.push(['pk', fm, p[5] >= .5 ? 2 : .7, gm]);
  if (Math.abs(gh) > .05) B.push(['hs1', 12000, 1, gh]);
  return { B, hp, lp: 0 }; }
const ceqMag2 = (t, w, Q, g) => { const A = Math.pow(10, g / 40), w2 = w * w;   // the analogue shape's power at w times its frequency
  if (t === 'pk') { const nr = 1 - w2, ni = w * A / Q, di = w / (A * Q); return (nr * nr + ni * ni) / (nr * nr + di * di); }
  if (t === 'hs' || t === 'ls') { const sq = Math.sqrt(A) / Q * w, nr = t === 'hs' ? 1 - A * w2 : A - w2, dr = t === 'hs' ? A - w2 : 1 - A * w2; return A * A * (nr * nr + sq * sq) / (dr * dr + sq * sq); }
  if (t === 'hp2' || t === 'lp2') { const nr = 1 - w2, ni = w / Q; return t === 'hp2' ? w2 * w2 / (nr * nr + ni * ni) : 1 / (nr * nr + ni * ni); }
  const a2 = A * A; return t === 'hs1' ? a2 * (a2 * w2 + 1) / (w2 + a2) : a2 * (w2 + a2) / (a2 * w2 + 1); };
/* bands that share an amplifier add with their phases, so for those the curve is worked out from the very filters the engine runs (mPeak and mShelf in
   dsp/engine.cpp), here for a boost of g dB: [b0, b1, b2, a1, a2] */
let ceqRate = 48000; const ceqSetRate = sr => { if (sr > 8000) ceqRate = sr; };
function ceqDig(t, f0, Q, g) { const sr = ceqRate, tp = 2 * Math.PI, sh = w => Math.sin(w / 2) ** 2, poles = (w0, q) => { const e = Math.exp(-q * w0); if (q <= 1) return [-2 * e * Math.cos(Math.sqrt(1 - q * q) * w0), e * e]; const y = Math.sqrt(q * q - 1) * w0; return [-e * (Math.exp(y) + Math.exp(-y)), e * e]; };
  if (t === 'pk') { const A = Math.pow(10, g / 40), G2 = A ** 4, w0 = tp * f0 / sr, [a1, a2] = poles(w0, 1 / (2 * A * Q)), A0 = (1 + a1 + a2) ** 2, A1 = (1 - a1 + a2) ** 2, A2 = -4 * a2, p1 = sh(w0), p0 = 1 - p1, p2 = 4 * p0 * p1;
    const R1 = (A0 * p0 + A1 * p1 + A2 * p2) * G2, R2 = (-A0 + A1 + 4 * (p0 - p1) * A2) * G2, B2 = (R1 - R2 * p1 - A0) / (4 * p1 * p1), B1 = R2 + A0 + 4 * (p1 - p0) * B2, r0 = Math.sqrt(A0), r1 = Math.sqrt(B1), W = (r0 + r1) / 2, b0 = (W + Math.sqrt(W * W + B2)) / 2; return [b0, (r0 - r1) / 2, -B2 / (4 * b0), a1, a2]; }
  const hi = t[0] === 'h', A = Math.pow(10, -g / 40), one = t.length > 2, rA = one ? A : Math.sqrt(A), fp = Math.min(.49 * sr, hi ? f0 * rA : f0 / rA), m = f => ceqMag2(t, f / f0, Q, -g); let b0, b1, b2 = 0, a1, a2 = 0;   // a shelf is drawn up as a cut and turned over
  if (one) { a1 = -Math.exp(-tp * fp / sr); const h0 = Math.sqrt(m(0)) * (1 + a1), hn = Math.sqrt(m(sr / 2)) * (1 - a1); b0 = (h0 + hn) / 2; b1 = (h0 - hn) / 2; }
  else { [a1, a2] = poles(tp * fp / sr, 1 / (2 * Q)); const fm = Math.min(f0, .45 * sr), p1 = sh(tp * fm / sr), p0 = 1 - p1, p2 = 4 * p0 * p1, A0 = (1 + a1 + a2) ** 2, A1 = (1 - a1 + a2) ** 2, B0 = A0 * m(0), B1 = A1 * m(sr / 2), B2 = (m(fm) * (A0 * p0 + A1 * p1 - 4 * a2 * p2) - B0 * p0 - B1 * p1) / p2;
    const r0 = Math.sqrt(B0), r1 = Math.sqrt(B1), W = (r0 + r1) / 2; b1 = (r0 - r1) / 2; b0 = (W + Math.sqrt(W * W + B2)) / 2; b2 = W - b0; }
  return [1 / b0, a1 / b0, a2 / b0, b1 / b0, b2 / b0]; }
function ceqDb(S, f) { let d = 0;
  for (const pair of S.P || []) { const w = 2 * Math.PI * Math.min(f, ceqRate / 2) / ceqRate, c = Math.cos(w), s = Math.sin(w), c2 = Math.cos(2 * w), s2 = Math.sin(2 * w); let ur = 1, ui = 0, dr = 1, di = 0;   // boosts add to the sound; cuts are the same sums turned over
    for (const [q, way] of pair) { const nr = q[0] + q[1] * c + q[2] * c2, ni = -q[1] * s - q[2] * s2, r = 1 + q[3] * c + q[4] * c2, i = -q[3] * s - q[4] * s2, n = r * r + i * i, hr = (nr * r + ni * i) / n - 1, hi = (ni * r - nr * i) / n; if (way > 0) { ur += hr; ui += hi; } else { dr += hr; di += hi; } }
    d += 10 * Math.log10((ur * ur + ui * ui) / (dr * dr + di * di)); }
  for (const [t, f0, Q, g] of S.B) d += 10 * Math.log10(ceqMag2(t, f / f0, Q, g));
  if (S.W) d += weqDb(S.W, f);
  if (S.hp) { const x = f / S.hp; d += 10 * Math.log10(x ** 4 / ((1 - x * x) ** 2 + x * x)) + 10 * Math.log10(x * x / (1 + x * x)); }   // 12 dB (Q 1) and a 6 dB pole: 18 dB an octave
  if (S.lp) { const x = f / S.lp; d += 10 * Math.log10(1 / ((1 - x * x) ** 2 + 2 * x * x)); }
  return d; }
/* Punchy (after the classic American discrete desk and its three-band EQ module): three bands at stepped frequencies, gain in steps
   (±2, 4, 6, 9, 12 dB) that narrows as it's pushed (proportional Q); the outer bands peak or shelf; a band-pass filter (50 Hz–15 kHz) */
const PEQ_GAINS = [-12, -9, -6, -4, -2, 0, 2, 4, 6, 9, 12], fStep = v => { const g = PEQ_GAINS[Math.round(v * 10)]; return (g > 0 ? '+' : '') + g + ' dB'; };
const PEQ_P = [P_('HF freq', .5, null, ['5k', '7k', '10k', '12.5k', '15k']), P_('HF gain', .5, fStep), P_('HF shape', 0, null, ['Peak', 'Shelf']),
  P_('MF freq', .5, null, ['400', '800', '1.5k', '3k', '5k']), P_('MF gain', .5, fStep),
  P_('LF freq', .25, null, ['50', '100', '200', '300', '400']), P_('LF gain', .5, fStep), P_('LF shape', 0, null, ['Peak', 'Shelf']), P_('Filter', 0, null, ['Off', 'On'])];
for (const i of [1, 4, 6]) PEQ_P[i].steps = 11;   // the gains click through their steps
/* Warm (after the classic British channel module): a high-pass at fixed points (18 dB an octave), a low shelf at 35–220 Hz with its bump,
   a mid bell at fixed points (Hi-Q narrows it), a gentle high shelf at 12 kHz */
const WEQ_P = [P_('High-pass', 0, null, ['Off', '50', '80', '160', '300']), P_('LF freq', .5, null, ['Off', '35', '60', '110', '220']), P_('LF gain', .5, v => fSign(v, -16, 16)),
  P_('Mid freq', .6, null, ['360', '700', '1.6k', '3.2k', '4.8k', '7.2k']), P_('Mid gain', .5, v => fSign(v, -18, 18)), P_('Hi-Q', 0, null, ['Off', 'On']), P_('HF gain', .5, v => fSign(v, -16, 16))];
const PEQ_HZ = [[5000, 7000, 10000, 12500, 15000], [400, 800, 1500, 3000, 5000], [50, 100, 200, 300, 400]], WEQ_HZ = { hp: [0, 50, 80, 160, 300], lf: [0, 35, 60, 110, 220], mid: [360, 700, 1600, 3200, 4800, 7200] };
// the two other bus compressors. Punchy: threshold, stepped ratio, attack and release, knee, Thrust (a low cut before the detector, so the
// low end drives it less), feedback (Old) or feed-forward (New). Warm: ratio 1.5–6, fast or slow attack, recovery including two Autos,
// and a limiter beside it.
const PBUS_P = [P_('Threshold', .6, v => fDb(linmap(v, -30, 0))), P_('Ratio', .333, null, ['1.5', '2', '3', '4', '6', '10', '∞']), P_('Attack', .5, null, ['.03', '.1', '.3', '1', '3', '10', '30']),
  P_('Release', .4, null, ['.05', '.1', '.2', '.5', '1', '2']), P_('Knee', .5, null, ['Soft', 'Med', 'Hard']), P_('Thrust', 0, null, ['Norm', 'Med', 'Loud']), P_('Type', 0, null, ['Old', 'New']),
  P_('Makeup', 0, v => '+' + linmap(v, 0, 20).toFixed(1) + ' dB'), P_('Mix', 1, fPct)];
const WBUS_P = [P_('Threshold', .6, v => fDb(linmap(v, -30, 0))), P_('Ratio', .25, null, ['1.5', '2', '3', '4', '6']), P_('Attack', 0, null, ['Fast', 'Slow']),
  P_('Recovery', .8, null, ['100', '400', '800', '1.5k', 'A1', 'A2']), P_('Gain', 0, v => '+' + linmap(v, 0, 20).toFixed(1) + ' dB'), P_('Limit', 0, null, ['Off', 'On']),
  P_('Limit at', .75, v => fDb(linmap(v, -12, 0))), P_('Limit attack', 0, null, ['Fast', 'Slow']), P_('Limit recovery', .8, null, ['50', '100', '200', '800', 'A1', 'A2']), P_('Mix', 1, fPct)];
/* Crunchy (after the compact mixer half the nineties' dance records were made on, and the cheap rack compressor beside it): shelves at 80 Hz and 12 kHz,
   a very wide mid that sweeps, a low cut at 75 Hz; a compressor that follows either the signal's power or its peaks, with a gate */
const KEQ_P = [P_('High gain', .5, v => fSign(v, -15, 15)), P_('Mid gain', .5, v => fSign(v, -12, 12)), P_('Mid freq', Math.log(25) / Math.log(80), v => fHz(expmap(v, 100, 8000))), P_('Low gain', .5, v => fSign(v, -15, 15)), P_('Low cut', 0, null, ['Off', 'On'])];
const KBUS_P = [P_('Threshold', .5, v => fDb(linmap(v, -40, 0))), P_('Ratio', .75, v => v >= .995 ? '∞:1' : (1 / (1 - v)).toFixed(1) + ':1'), P_('Attack', .5, v => fMs(expmap(v, .1, 200))), P_('Release', .4, v => fMs(expmap(v, 50, 3000))),
  P_('Output', .5, v => fDb(linmap(v, -20, 20))), P_('Gate', 0, v => v <= .001 ? 'Off' : fDb(linmap(v, -80, -10))), P_('Gate rate', .4, v => fMs(expmap(v, 20, 2000))), P_('Mix', 1, fPct), P_('Detector', 0, null, ['RMS', 'Peak']), P_('Knee', 0, null, ['Soft', 'Hard'])];
// each console's parts: its EQ (engine type) and its compressor. Clean's is the VCA compressor's controls, run as its own design; None has the EQ and Compressor effects themselves
const CON_DEF = { none: { eq: 0, bus: 0 }, clean: { eq: 40, eqP: CEQ_P, bus: 3 }, punchy: { eq: 42, eqP: PEQ_P, bus: 44, busP: PBUS_P }, warm: { eq: 43, eqP: WEQ_P, bus: 45, busP: WBUS_P }, crunchy: { eq: 46, eqP: KEQ_P, bus: 47, busP: KBUS_P } };
const conOfEq = t => t === 0 ? 'none' : t === 42 ? 'punchy' : t === 43 ? 'warm' : t === 46 ? 'crunchy' : 'clean';
const conEqP = f => f.type === 0 ? FX_DEFS[0].modes[0].params : f.type === 42 ? PEQ_P : f.type === 43 ? WEQ_P : f.type === 46 ? KEQ_P : CEQ_P;
function conBusP(f) { return f.type === 44 ? PBUS_P : f.type === 45 ? WBUS_P : f.type === 47 ? KBUS_P : FX_DEFS[FX_TYPES.COMP].modes[f.mode === 3 ? 3 : 0].params; }
const CEQ_TYPE = 40;
const newCeq = (con = 'clean', v = 2) => { const D = CON_DEF[con] || CON_DEF.clean; return Object.assign(D.eq ? { type: D.eq, mode: 0, on: true, p: D.eqP.map(q => q.d) } : newFx(0), { v, post: false }); };
const newBusComp = (con = 'clean', v = 2) => { const D = CON_DEF[con] || CON_DEF.clean; return Object.assign(D.busP ? { type: D.bus, mode: 0, p: D.busP.map(q => q.d) } : newFx(FX_TYPES.COMP, null, D.bus), { v, on: false }); };
// a part as it comes, doing nothing: not worth keeping when a console is put away
const conPlain = r => { const at = (f, ps) => f.p.every((v, i) => v === ps[i].d); return !r || (!r.eq || (r.eq.on && !r.eq.post && at(r.eq, conEqP(r.eq)))) && (!r.bus || (!r.bus.on && at(r.bus, conBusP(r.bus)))); };
const pClean = (d, s) => d.map((v, i) => s && Array.isArray(s.p) && s.p[i] != null && isFinite(+s.p[i]) ? clamp01(+s.p[i]) : v);
function conParts(con, e, b) {   // one console's EQ and compressor from a file: known shapes only
  const eq = newCeq(con), ok = (x, t) => x && typeof x === 'object' && x.type === t; const out = {};
  out.eq = ok(e, eq.type) ? Object.assign(eq, { on: e.on !== false, post: !!e.post, p: pClean(eq.p, e) }) : eq;
  const nb = newBusComp(con); out.bus = ok(b, nb.type) && (nb.type !== FX_TYPES.COMP || (b.mode | 0) === nb.mode) ? Object.assign(nb, { on: !!b.on, p: pClean(nb.p, b) }) : nb;
  return out; }
function consoleClean(C, c, s, con) {   // a channel's console parts from a file. eq/bus are the console in use (or the last one used); cx keeps the others' settings
  const own = s && s.eq && typeof s.eq === 'object' ? conOfEq(s.eq.type) : 'none', cur = CON_DEF[con] ? con : 'none', cx = {};
  const src = cur === own ? s : s && s.cx && s.cx[cur], parts = conParts(cur, src && src.eq, src && src.bus), keep = (k, r) => { if (!conPlain(r)) cx[k] = r; };
  C.eq = parts.eq; C.bus = parts.bus;
  if (s && s.cx && typeof s.cx === 'object') for (const k of Object.keys(CON_DEF)) if (k !== cur && s.cx[k]) keep(k, conParts(k, s.cx[k].eq, s.cx[k].bus));
  if (s && own !== cur && s.eq) keep(own, conParts(own, s.eq, s.bus));
  if (Object.keys(cx).length) C.cx = cx; else delete C.cx;
  C.drv = clamp01(+(s && s.drv) || 0); return C; }
// which version of the consoles a song gets (see P.cv above): one that was saved with the first and really uses its console keeps it; the rest sound the same either way
function conVersion(n, saved) { if (+saved >= 2 || n.console === 'none') return 2;
  const flat = f => { const S = conBands({ type: f.type, p: f.p }); return !f.on || (!S.B.length && !S.hp && !S.lp); };
  const used = n.chans.some(C => C.drv > 0 || !flat(C.eq) || C.bus.on) || n.scenes.some(s => Object.keys(s.auto).some(k => /^\d+\.([89]\.|-1\.4$)/.test(k))); return used ? 1 : 2; }
const conStamp = p => { for (const C of p.chans) for (const f of [C.eq, C.bus]) if (f) f.v = p.cv >= 2 || !p.console || p.console === 'none' ? 2 : 0; return p; };
function defaultChan(c) {
  const ch = { name: chanDefaultName(c), vol: .85, pan: .5, sa: 0, sb: 0, mute: false, solo: false, out: MASTER, fx: [] }; consoleClean(ch, c, null);
  if (c === R0) ch.fx.push(newFx(FX_TYPES.DELAY, { 1: optVal(4, 11), 3: .368, 4: 1, 6: .4375, 7: .502 }));
  if (c === R0 + 1) ch.fx.push(newFx(FX_TYPES.REVERB, { 4: 1 }));
  return ch;
}
// tempo: the sound's own tempo in BPM (0 = off); when set, it is repitched to follow the project tempo.
// chop: slices of the sound. Notes on a chopped pad carry the slice number in 'p' instead of a pitch.
function defaultPad(i) { return { name: '', sample: null, color: i % 8, pitch: 0, fine: 0, start: 0, end: 1, swg: null, swq: null, tim: 0, gain: 0, norm: false, ng: 1, fin: 0, fout: 0, silA: 0, silB: 0, atk: 0, rel: .05, mode: 'one', reverse: false, cut: 1, res: 0, frz: null, tempo: 0, chop: null, voice: 'poly', poly: 8, glide: .08, kx: null, loopS: .25, xf: .08, src: 'sample', wm: 'Repitch', wp: null, stx: null, drum: null, choke: 0, syn: null, bend: .5, bendR: 2, fk: null, qk: null, dec: PAD_ENV0.dec, sus: PAD_ENV0.sus, hold: 0, fenv: PAD_ENV0.fenv, fdec: PAD_ENV0.fdec }; }
// a sample's level after its attack (Decay down to Sustain) and its filter's own envelope (how far, how fast): as they start, they change nothing
const PAD_ENV0 = { hold: 0, dec: .3, sus: 1, fenv: 0, fdec: .3 };
// songs from before version 4 opened every hit over half a millisecond: their pads keep that, as an Attack to turn down. Another sound on the pad starts from none.
// Their filters had a little resonance from the start, which kept even a fully open one running and softened a hit's first samples: a new sound has none.
const ATK_OLD = .0005, RES_OLD = .08;
// another sound lands on a pad: it opens at once, and what was sliced is sliced again the same way (cuts made by hand belonged to the old sound)
const openFilt = pad => { if (pad.res === RES_OLD && pad.cut >= 1 && !pad.ft && !pad.fenv) pad.res = 0; };
function newSound(pad, s) { if (pad.atk <= ATK_OLD) pad.atk = 0; openFilt(pad); const c = pad.chop; if (c) { delete c.sl; if (c.by === 'm') c.by = 't'; if (s && s.data) rechop(pad, s); else pad.chop = null; } }
const padEnv = p => p.sus != null && p.sus < .9995;

/* ---------- chopping ---------- */
const MAX_SLICES = 16;
function newChop() { return { on: true, by: 't', div: 16, sens: .5, choke: true, pts: [] }; }
/* A slice's own settings, in chop.sl beside its start in chop.pts: p pitch in semitones, g level in dB, n pan (0 to 1), r reversed. null: as the pad has it. */
const SL0 = { p: 0, g: 0, n: .5, r: false };
const sliceOwn = (c, k) => (c && c.sl && c.sl[k]) || SL0;
const slicePlain = q => !q || !(q.p || q.g || Math.abs(q.n - .5) > .001 || q.r);
function setSliceOwn(c, k, key, v) { const a = c.sl || (c.sl = []); while (a.length <= k) a.push(null); const q = Object.assign({}, SL0, a[k]); q[key] = v; a[k] = slicePlain(q) ? null : q; if (a.every(x => !x)) delete c.sl; }
// slicing again (a knob turned down and back up, another way of slicing and back): each setting goes to the slice that starts where its own did, within 25 ms;
// the ones with no slice there now wait in case it comes back
const SL_WAIT = new WeakMap();
function sliceCarry(c, was, s) { const now = (c.sl || []).map((q, k) => q && k < was.length ? [was[k], q] : null).filter(Boolean), all = [...now, ...(SL_WAIT.get(c) || []).filter(([f]) => !now.some(([g]) => Math.abs(f - g) < 1e-6))], tol = .025 * s.sr / s.frames, out = c.pts.map(() => null), wait = [];
  for (const [f, q] of all) { let b = -1; c.pts.forEach((v, i) => { if (!out[i] && Math.abs(v - f) <= tol && (b < 0 || Math.abs(v - f) < Math.abs(c.pts[b] - f))) b = i; }); if (b >= 0) out[b] = q; else wait.push([f, q]); }
  if (wait.length) SL_WAIT.set(c, wait); else SL_WAIT.delete(c); if (out.some(Boolean)) c.sl = out; else delete c.sl; }
function chopEqual(start, end, n) { n = Math.max(1, Math.min(MAX_SLICES, Math.round(n))); const a = []; for (let k = 0; k < n; k++) a.push(start + (end - start) * k / n); return a; }
// Transient detection: energy (weighted toward the attack) in 5 ms frames, compared with the frames just before.
// Strongest onsets win; each is moved back to the quiet point just before the hit so slices start cleanly.
function chopTransients(s, start, end, sens, max = MAX_SLICES) {
  const { data, ch, frames, sr } = s, a = Math.floor(clamp01(start) * frames), b = Math.floor(clamp01(end) * frames), hop = Math.max(32, Math.round(sr * .005)), nF = Math.floor((b - a) / hop);
  if (nF < 6) return [start];
  const at = j => (ch === 2 ? (data[j * 2] + data[j * 2 + 1]) / 2 : data[j]) / 32768, e = new Float64Array(nF); let peak = 0, prev = at(a);
  for (let k = 0; k < nF; k++) { let sum = 0; for (let i = 0; i < hop; i++) { const x = at(a + k * hop + i), d = x - prev; prev = x; sum += x * x + 4 * d * d; } e[k] = sum / hop; if (e[k] > peak) peak = e[k]; }
  if (!(peak > 0)) return [start];
  const eps = peak * 3e-4, o = new Float64Array(nF);
  for (let k = 1; k < nF; k++) { let m = 0, c = 0; for (let j = Math.max(0, k - 4); j < k; j++) { m += e[j]; c++; } o[k] = Math.log((e[k] + eps) / (m / c + eps)); }
  const s01 = clamp01(sens), thr = 2.6 - 2.2 * s01, gap = Math.round((.09 - .06 * s01) / .005), cand = [];
  for (let k = 1; k < nF; k++) { if (o[k] < thr || e[k] < peak * 1e-3) continue; let isMax = true; for (let j = Math.max(1, k - 2); j <= Math.min(nF - 1, k + 2); j++) if (o[j] > o[k] || (o[j] === o[k] && j < k)) { isMax = false; break; } if (isMax) cand.push(k); }
  cand.sort((x, y) => o[y] - o[x]); const keep = [0];
  for (const k of cand) { if (keep.length >= max) break; if (keep.every(q => Math.abs(q - k) >= gap)) keep.push(k); }
  keep.sort((x, y) => x - y);
  return keep.map(k => { if (k === 0) return start;
    const i0 = a + (k - 1) * hop, i1 = Math.min(b - 1, a + (k + 2) * hop); let mx = 0; for (let i = i0; i < i1; i++) mx = Math.max(mx, Math.abs(at(i)));
    let j = i0; while (j < i1 && Math.abs(at(j)) < mx * .2) j++;
    const lim = Math.max(a, j - Math.round(sr * .003)); let best = j, bv = Infinity;
    for (let i = j; i >= lim; i--) { const v = Math.abs(at(i)); if (v < bv) { bv = v; best = i; } if (i < j && at(i) * at(i + 1) <= 0) { best = i + 1; break; } }
    return best / frames; });
}
// Re-slice a pad from its settings; manual slices are left as they are.
function rechop(pad, s) { const c = pad.chop; if (!c || !s) return; if (c.by === 'm' && c.pts.length) return;
  const was = c.pts; c.pts = c.by === 'e' ? chopEqual(pad.start, pad.end, c.div) : chopTransients(s, pad.start, pad.end, c.sens); if (c.sl || SL_WAIT.has(c)) sliceCarry(c, was, s); }
function sliceRange(pad, k) { const p = pad.chop.pts, n = p.length; k = Math.max(0, Math.min(n - 1, k)); return [p[k], k + 1 < n ? p[k + 1] : pad.end]; }
/* The bank of effects you play (2026-12-25): sixteen on the whole mix, each on while its pad is held. Their notes are stored as those of pads 64 to 79,
   so recording, the timeline and undo treat them as any other bank; their four knobs each belong to the song (P.pfx). A knob with a list (l) stores
   the length itself in beats, so a list can grow; the others 0 to 1 (tfPfxReal in js/host.js turns that into what the engine wants, dsp/perf.inc). */
const PFX0 = 64, PFXN = 16, PF_BARS = [[4, '1 bar'], [8, '2 bars']];
const PF_RATE = [[2, '1/2'], [1, '1/4'], [2 / 3, '1/4T'], [.5, '1/8'], [1 / 3, '1/8T'], [.25, '1/16'], [1 / 6, '1/16T'], [.125, '1/32'], [.0625, '1/64'], [.03125, '1/128']],
  PF_ROUND = [[.25, '1/16'], [.5, '1/8'], [1, '1/4'], [2, '1/2'], ...PF_BARS], PF_TAIL = [[0, 'Off'], [.25, '1/16'], [.5, '1/8'], [1, '1/4'], [2, '1/2'], ...PF_BARS], PF_LFO = [[0, 'Off'], [8, '2 bars'], [4, '1 bar'], [2, '1/2'], [1, '1/4'], [.5, '1/8'], [.25, '1/16']],
  PF_ECHO = [[.125, '1/32'], [1 / 6, '1/16T'], [.25, '1/16'], [1 / 3, '1/8T'], [.375, '1/16D'], [.5, '1/8'], [2 / 3, '1/4T'], [.75, '1/8D'], [1, '1/4'], [1.5, '1/4D'], [2, '1/2']], PF_CLIMB = [[2, '1/2'], ...PF_BARS, [16, '4 bars'], [32, '8 bars']];
const pfL = (n, l, d) => ({ n, l, d }), pfC = (n, d, f = fPct) => ({ n, d, f }), pfHz = (n, d) => ({ n, d, f: fHz, real: true }), pfTone = () => pfHz('Filter', 1), pfTail = (d = 0) => pfL('Tail', PF_TAIL, d);
const pfStut = (n, d) => ({ n: 'Stutter ' + n, s: 'St ' + n, k: [pfL('Rate', PF_RATE, d), pfTone(), pfC('Depth', 1), pfTail()] }), pfSweep = (n, s, d) => ({ n, s, k: [pfHz('Cutoff', d), pfC('Resonance', .35), pfL('LFO', PF_LFO, 0), pfTail()] });
const PFX = [pfStut('1/8', .5), pfStut('1/16', .25), pfStut('1/32', .125), { n: 'Reverse', s: 'Rev', k: [pfL('Length', PF_ROUND, 1), pfTone(), pfC('Depth', 1), pfTail()] },
  { n: 'Gate', s: 'Gate', k: [pfL('Rate', PF_RATE, .25), pfC('Length', .5), pfC('Fade', 0), pfC('Depth', 1)] }, { n: 'Half speed', s: 'Half', k: [pfL('Length', PF_ROUND, 4), pfTone(), pfC('Depth', 1), pfTail()] },
  { n: 'Tape stop', s: 'Tape', k: [pfL('Time', PF_ROUND, 2), pfC('Curve', .5), pfC('Depth', 1), pfL('Back', PF_TAIL, 0)] }, { n: 'Cut', s: 'Cut', k: [pfL('Fade', PF_TAIL, 0), pfC('Depth', 1), pfC('Keep lows', 0), pfL('Back', PF_TAIL, 0)] },
  pfSweep('Low-pass', 'LP', .413), pfSweep('High-pass', 'HP', .443), pfSweep('Band', 'Band', .527), { n: 'Phaser', s: 'Phas', k: [pfL('Rate', [[16, '4 bars'], [8, '2 bars'], [4, '1 bar'], [2, '1/2'], [1, '1/4'], [.5, '1/8']], 4), pfC('Feedback', .5), pfC('Depth', 1), pfTail()] },
  { n: 'Crush', s: 'Crsh', k: [pfHz('Rate', .55), { n: 'Bits', d: .571, f: x => x.toFixed(0) + ' bit', real: true }, pfC('Depth', 1), pfTail()] }, { n: 'Echo', s: 'Echo', k: [pfL('Time', PF_ECHO, .75), pfC('Feedback', .55), pfHz('Filter', .7), pfC('Depth', .7)] },
  { n: 'Wash', s: 'Wash', k: [pfC('Size', .7), pfHz('Filter', .7), pfC('Depth', .7), pfC('Tail', .6)] }, { n: 'Riser', s: 'Rise', k: [pfL('Time', PF_CLIMB, 4), pfC('Tone', .5), pfC('Depth', .7), pfTail()] }];
const PFX_COL = ['#F2B544', '#E98BC1', '#6FC3B2', '#7E9BE8'];   // a colour a row: what plays the mix again, what stops it, what sweeps it, what is laid over it
const pfxNear = (l, v) => l.reduce((a, x) => Math.abs(x[0] - v) < Math.abs(a[0] - v) ? x : a, l[0])[0];
const pfxClean = p => PFX.map((e, k) => e.k.map((o, i) => { const v = Array.isArray(p) && Array.isArray(p[k]) && Number.isFinite(p[k][i]) ? p[k][i] : o.d; return o.l ? pfxNear(o.l, v) : clamp01(v); }));
const pfxText = (k, i, v) => { const o = PFX[k].k[i]; return o.l ? (o.l.find(x => x[0] === v) || o.l[0])[1] : numTxt(o.f(o.real ? FDR().tfPfxReal(k, i, v) : v)); };
const pfxNotes = sc => { for (let k = 0; k < PFXN; k++) { const a = sc && sc.notes && sc.notes[PFX0 + k]; if (a && a.length) return true; } return false; };   // does this scene play any
const notesClean = o => { const n = {}; if (o && typeof o === 'object') for (const k in o) if (/^\d+$/.test(k) && +k < PFX0 + PFXN && Array.isArray(o[k])) n[k] = o[k]; return n; };   // a row for each pad and each played effect, nothing else
function emptyScene() { return { name: '', bars: 4, repeat: 1, notes: {}, auto: {}, clips: {} }; }
// audio clips (per pad, in the scene they start in): recording s, at tick t, its seconds so..so+d, gain g (dB), fades fi/fo (s), reversed, stretch (wm, its tempo bpm); anything odd is dropped
function clipsClean(c) { const o = {}; if (!c || typeof c !== 'object') return o; const num = (v, a, b, d) => Number.isFinite(+v) ? Math.min(b, Math.max(a, +v)) : d;
  for (const k in c) { const pi = +k; if (!(pi >= 0 && pi < NPADS) || !Array.isArray(c[k])) continue; const L = c[k].filter(x => x && typeof x.s === 'string' && /^[a-z]:[\w.-]{1,60}$/.test(x.s) && +x.d > 0).slice(0, 256)
    .map(x => ({ s: x.s, t: num(x.t, 0, 16 * BAR, 0), so: num(x.so, 0, 3600, 0), d: num(x.d, .001, 3600, 1), g: num(x.g, -60, 12, 0), fi: num(x.fi, 0, 60, 0), fo: num(x.fo, 0, 60, 0), rev: !!x.rev, wm: ['off', 'repitch', 'clean'].includes(x.wm) ? x.wm : 'off', bpm: num(x.bpm, 0, 300, 0) })); if (L.length) o[pi] = L; } return o; }
function newProject(blank) {
  const p = { v: PROJECT_VERSION, cv: 2, console: 'none', name: 'Untitled', bpm: 96, swing: 0, swq: 24, key: { root: 0, scale: 5 },
    pads: Array.from({ length: NPADS }, (_, i) => defaultPad(i)), chans: Array.from({ length: NCHANS }, (_, c) => defaultChan(c)),
    scenes: Array.from({ length: NSCENES }, emptyScene) };
  if (!blank) KIT.forEach(([k, name, col, mode, rel], i) => Object.assign(p.pads[i], { name, sample: 'b:' + k, color: col, mode, rel }));
  return p;
}
/* ---------- migration: every saved project passes through here ---------- */
// a name typed or loaded from a file: plain text only (no markup characters, no control characters), so it can never become part of the page
/* What a sound's file name says about it: tempo, key and a tidier name. Sample-shop names look like "XX_YYY_124_synth_loop_Fmin" or
   "Kick 01" or "Pad Loop 90bpm F# minor". A bare number only counts as a tempo when the sound lasts a whole number of bars at it;
   "120bpm" counts anyway. A key needs its quality (Fmin, F#m, C major): a lone letter is too often something else. */
const NT_PC = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 };
function nameTags(file, secs) {
  const base = String(file || '').replace(/\.[a-z0-9]{2,5}$/i, ''), tok = base.split(/[\s_\-.()[\],]+/).filter(Boolean), used = new Set(); let bpm = 0, sure = false, key = null;
  const loopy = b => { if (!(secs > 0)) return false; const bars = secs * b / 240; return [.5, 1, 2, 4, 8, 16, 32].some(n => Math.abs(bars - n) < n * .02 + .01); };
  const keyOf = (t, nx) => { const m = /^([A-G])(#|♯|b|♭|s(?=h|m|maj|min|$))?(sharp|flat)?(m|min|minor|maj|major)?$/.exec(t); if (!m) return null;
    let q = m[4], extra = 0; if (!q && nx && /^(min|minor|maj|major)$/i.test(nx)) { q = nx.toLowerCase(); extra = 1; } if (!q) return null;
    const acc = m[2] || (m[3] === 'sharp' ? '#' : m[3] === 'flat' ? 'b' : ''); const r = (NT_PC[m[1]] + (/[#♯s]/.test(acc) ? 1 : /[b♭]/.test(acc) ? -1 : 0) + 12) % 12;
    return { r, m: /^m(in(or)?)?$/i.test(q) && q !== 'M', extra }; };
  for (let i = 0; i < tok.length; i++) { const t = tok[i], nx = tok[i + 1];
    let m = /^(\d{2,3}(?:\.\d+)?)bpm$/i.exec(t); if (!m && /^\d{2,3}(\.\d+)?$/.test(t) && nx && /^bpm$/i.test(nx)) { m = [t, t]; used.add(i + 1); }
    if (m && +m[1] >= 40 && +m[1] <= 250) { bpm = +m[1]; sure = true; used.add(i); continue; }
    if (!sure && !bpm && /^\d{2,3}$/.test(t) && +t >= 60 && +t <= 200 && loopy(+t)) { bpm = +t; used.add(i); continue; }
    if (/^bpm$/i.test(t)) { used.add(i); continue; }
    if (!key) { const k = keyOf(t, nx); if (k) { key = { r: k.r, m: k.m }; used.add(i); if (k.extra) used.add(i + 1); } } }
  if (bpm && !sure && !loopy(bpm)) bpm = 0;
  let rest = tok.filter((_, i) => !used.has(i)); while (rest.length > 2 && /^[A-Z0-9]{2,4}$/.test(rest[0]) && /[A-Z]/.test(rest[0])) rest = rest.slice(1);   // a shop's pack code in front
  const name = rest.join(' ').replace(/\s+/g, ' ').trim();
  return { bpm, key, name: name ? name[0].toUpperCase() + name.slice(1) : base.slice(0, 24) }; }
function tfName(s, max = 40) { return String(s ?? '').replace(/[<>"`\u0000-\u001f\u007f]/g, '').slice(0, max); }
function migrate(src) {
  let p = JSON.parse(JSON.stringify(src || {}), (k, v) => k === '__proto__' || k === 'constructor' || k === 'prototype' ? undefined : v);   // a project file's keys can't reach an object's prototype
  if (!p.v || p.v < 2) {   // v1 → v2: channel strips move out of pads; master delay/reverb become returns; automation keys
    const old = p.master || { vol: .8, dlyTime: 2, dlyFb: .35, rvbSize: .5 }, oldPads = p.pads || [];
    const n = newProject(true); n.name = p.name || 'Untitled'; n.bpm = p.bpm || 96; n.swing = p.swing || 0;
    n.pads = Array.from({ length: NPADS }, (_, i) => { const o = oldPads[i] || {}, d = defaultPad(i); if (o.sample) d.res = RES_OLD;
      for (const k of Object.keys(d)) if (o[k] !== undefined) d[k] = o[k]; return d; });
    for (let i = 0; i < NPADS; i++) { const o = oldPads[i] || {}, C = n.chans[i];
      if (o.vol != null) C.vol = o.vol; if (o.pan != null) C.pan = o.pan; C.sa = o.dly || 0; C.sb = o.rvb || 0; C.mute = !!o.mute; C.solo = !!o.solo; }
    const divMap = [2, 5, 4, 8, 9, 10];
    n.chans[R0].fx = [Object.assign(newFx(FX_TYPES.DELAY, { 1: optVal(divMap[old.dlyTime] ?? 4, 11), 3: clamp01(old.dlyFb), 4: 1, 6: .4375, 7: .502 }), { v: 0 })];
    const dec = .5 + (old.rvbSize ?? .5) * 3.5;
    n.chans[R0 + 1].fx = [Object.assign(newFx(FX_TYPES.REVERB, { 0: old.rvbSize ?? .5, 1: Math.log(dec / .2) / Math.log(100), 4: 1 }), { v: 0 })];
    n.chans[MASTER].vol = Math.sqrt(((old.vol ?? .8) ** 2 * 1.5) / 2);
    const keyOf = { vol: '.-1.0', pan: '.-1.1', dly: '.-1.2', rvb: '.-1.3', cut: '.-2.0', res: '.-2.1' };
    n.scenes = Array.from({ length: NSCENES }, (_, i) => { const s = Object.assign(emptyScene(), (p.scenes || [])[i] || {}), auto = {};
      for (const pi in (s.auto || {})) for (const prm in s.auto[pi]) if (keyOf[prm] && s.auto[pi][prm].length) auto[pi + keyOf[prm]] = s.auto[pi][prm];
      s.auto = auto; s.notes = s.notes || {}; return s; });
    p = n; p.v = 2;
  }
  if (p.v < 3) {   // v2 → v3: the mixer moved to Live's tapers and pan law; levels carry over exactly (pads were 3 dB down at centre)
    const F = FDR(), vol = (c, v) => F.tfFaderPos(2 * v * v * (c < G0 ? Math.SQRT1_2 : 1)), snd = v => F.tfSendPos(Math.max(0, v));
    (p.chans || []).forEach((C, c) => { if (!C) return; if (typeof C.vol === 'number') C.vol = vol(c, C.vol); if (typeof C.sa === 'number') C.sa = snd(C.sa); if (typeof C.sb === 'number') C.sb = snd(C.sb);
      (C.fx || []).forEach(f => { if (f && f.type === FX_TYPES.SAT && Array.isArray(f.p)) f.p[(f.mode | 0) ? 7 : 5] = 0; }); });   // saturators made before auto gain keep their level
    (p.scenes || []).forEach(s => { for (const k in (s && s.auto) || {}) { const m = /^(\d+)\.-1\.([023])$/.exec(k); if (!m) continue; const c = +m[1], i = +m[2];
      s.auto[k] = s.auto[k].map(q => Object.assign({}, q, { v: i === 0 ? vol(c, q.v) : snd(q.v) })); } });
    p.v = 3;
  }
  return normalize(p);
}
function clamp01(v) { return v < 0 ? 0 : v > 1 ? 1 : (v === v ? v : 0); }
// harmony helpers live in harmony.js (one script with this file in the app; a require in the tests)
const c01 = (v, d) => typeof v === 'number' && v === v ? Math.max(0, Math.min(1, v)) : d;
const STN = () => typeof stretchNormalize === 'function' ? { stretchNormalize } : require('./stretch.js');
const DRN = () => typeof drumNormalize === 'function' ? { drumNormalize } : require('./drums.js');
const SPN = () => typeof normalizeSyn === 'function' ? { normalizeSyn, SYN_PRESETS, FM_PRESETS, synPatch } : require('./synthpresets.js');
const FDR = () => typeof tfFaderPos === 'function' ? { tfFaderPos, tfSendPos, tfPfxReal } : require('./host.js');
const HMN = () => typeof normalizeKx === 'function' ? { normalizeKx, normalizeKey, PROGS, chordPads, voiceChord } : require('./harmony.js');
function normalize(p) {
  const old = !(+p.v >= 4), n = newProject(true); Object.assign(n, p); n.v = PROJECT_VERSION; n.name = tfName(n.name || 'Untitled', 40);
  n.key = HMN().normalizeKey(p.key);
  n.drumKits = {}; if (p.drumKits && typeof p.drumKits === 'object') for (const b of ['0', '1', '2', '3']) { const k = p.drumKits[b]; if (k && typeof k === 'object') n.drumKits[b] = { vibe: String(k.vibe || ''), seed: k.seed | 0, tune: c01(k.tune, .5), len: c01(k.len, .5), bright: c01(k.bright, .5), drive: c01(k.drive, .3), room: c01(k.room, .2) }; }
  n.pads = Array.from({ length: NPADS }, (_, i) => { const q0 = (p.pads || [])[i] || {}, d = Object.assign(defaultPad(i), q0); if (old && q0.res == null && (q0.sample || q0.src)) d.res = RES_OLD;
    d.name = tfName(d.name, 24); d.tempo = +d.tempo > 0 ? Math.min(300, Math.max(20, +d.tempo)) : 0;
    d.kx = d.kx ? HMN().normalizeKx(d.kx) : null;
    d.bend = d.bend == null ? .5 : clamp01(+d.bend); d.bendR = [1, 2, 3, 5, 7, 12, 24].includes(+d.bendR) ? +d.bendR : 2;
    delete d.nv;   // per-note renders of a layered drum: remade on load
    d.syn = d.syn ? SPN().normalizeSyn(d.syn) : null; d.drum = d.drum ? DRN().drumNormalize(d.drum) : null; d.src = d.src === 'synth' && d.syn ? 'synth' : d.src === 'drum' && d.drum ? 'drum' : d.src === 'audio' ? 'audio' : 'sample';
    d.choke = Math.max(0, Math.min(4, d.choke | 0));
    d.qk = Array.isArray(d.qk) && d.qk.length === 4 && d.qk.some(k => typeof k === 'string') ? d.qk.map(k => typeof k === 'string' && /^(p:[a-z]{2,8}|\.-?\d{1,2}\.-?\d{1,3})$/.test(k) ? k : null) : null;   // the Pads page's 4 knobs: what each turns, relative to the pad ('.-2.0', 'p:pitch'); null: the defaults
    if (d.ft != null && !['hp', 'bp', 'off'].includes(d.ft)) delete d.ft;   // the filter's kind: missing is the lowpass
    d.fk = d.fk && typeof d.fk === 'object' && +d.fk.r >= 0 && +d.fk.r < 12 ? { r: +d.fk.r | 0, m: !!d.fk.m } : null;   // the sound's own key, from its file name
    d.gain = Math.max(-24, Math.min(24, +d.gain || 0)); d.norm = !!d.norm; d.ng = Math.max(0, Math.min(16, +d.ng || 1)); d.fin = Math.max(0, Math.min(10, +d.fin || 0)); d.fout = Math.max(0, Math.min(10, +d.fout || 0));   // non-destructive edits
    d.swg = d.swg == null || d.swg === '' ? null : clamp01(+d.swg); d.swq = [48, 24, 12].includes(+d.swq) ? +d.swq : null; d.tim = Math.max(-40, Math.min(40, +d.tim || 0));   // groove: own swing (null: the song's) and a timing offset in ms
    d.silA = clamp01(+d.silA || 0); d.silB = Math.max(d.silA, clamp01(+d.silB || 0));
    d.follow = Array.isArray(d.follow) ? [...new Set(d.follow.map(x => x | 0).filter(x => x >= 0 && x < NPADS))].slice(0, 16) : [];
    d.wm = ['Repitch', 'Clean', 'Beats', 'Vintage'].includes(d.wm) ? d.wm : 'Repitch'; d.wp = STN().stretchNormalize(d.wp); d.stx = null;   // the stretched render is made again on load
    d.mode = ['one', 'gate', 'loop'].includes(d.mode) ? d.mode : 'one'; d.loopS = clamp01(+d.loopS || 0); d.xf = Math.max(0, Math.min(1, d.xf == null ? .08 : +d.xf || 0));   // Keys view settings: notes, scale or chords (null until first changed)
    d.voice = ['poly', 'mono', 'legato'].includes(d.voice) ? d.voice : 'poly'; d.poly = Math.max(1, Math.min(16, Math.round(+d.poly) || 8)); d.glide = Math.max(0, Math.min(1, +d.glide || 0));
    d.atk = Math.max(old && (d.sample || d.drum) ? ATK_OLD : 0, Math.min(10, +d.atk || 0)); d.hold = Math.max(0, Math.min(2, +d.hold || 0)); d.dec = Math.max(.005, Math.min(10, +d.dec || PAD_ENV0.dec)); d.sus = d.sus == null ? 1 : clamp01(+d.sus); d.fenv = Math.max(-1, Math.min(1, +d.fenv || 0)); d.fdec = Math.max(.005, Math.min(10, +d.fdec || PAD_ENV0.fdec));
    if (d.chop) { const c = Object.assign(newChop(), d.chop); c.by = ['t', 'e', 'm'].includes(c.by) ? c.by : 't'; c.div = Math.max(2, Math.min(MAX_SLICES, Math.round(+c.div) || 16)); c.sens = clamp01(+c.sens);
      c.on = !!c.on; c.choke = !!c.choke; c.pts = (Array.isArray(c.pts) ? c.pts : []).map(Number).filter(v => v >= 0 && v <= 1).sort((x, y) => x - y).filter((v, k, a) => !k || v - a[k - 1] > 1e-6).slice(0, MAX_SLICES);
      const sl = Array.isArray(c.sl) ? c.pts.map((_, k) => { const q = c.sl[k]; if (!q || typeof q !== 'object') return null; const o = { p: Math.max(-24, Math.min(24, Math.round(+q.p) || 0)), g: Math.max(-24, Math.min(24, +q.g || 0)), n: q.n == null ? .5 : clamp01(+q.n), r: !!q.r }; return slicePlain(o) ? null : o; }) : [];
      if (sl.some(Boolean)) c.sl = sl; else delete c.sl; d.chop = c; }
    return d; });
  n.chans = Array.from({ length: NCHANS }, (_, c) => { const d = defaultChan(c), s = (p.chans || [])[c]; if (!s) return d;
    const o = Object.assign(d, s); o.name = tfName(o.name, 24); o.fx = (s.fx || []).filter(f => f && FX_DEFS[f.type]).slice(0, NSLOTS).map(f => {
      const mode = Math.max(0, Math.min(FX_DEFS[f.type].modes.length - 1, f.mode | 0)), def = newFx(f.type, null, mode);
      const o = Object.assign(def, f, { mode, v: (f.v | 0) >= FXV ? FXV : 0, p: def.p.map((v, i) => f.p && f.p[i] != null ? clamp01(f.p[i]) : v), trig: (f.trig || []).filter(x => x >= 0 && x < NPADS) });
      if (o.type === 19) o.lfo = Array.isArray(f.lfo) && f.lfo.length >= 2 ? f.lfo.slice(0, 40).map(q => ({ x: clamp01(+q.x || 0), y: clamp01(+q.y || 0), c: Math.max(-.97, Math.min(.97, +q.c || 0)) })) : def.lfo;
      if (o.type === 21) o.steps = Array.from({ length: 16 }, (_, i) => Math.max(0, Math.min(6, (Array.isArray(f.steps) ? f.steps[i] : 0) | 0)));
      return o; });
    const pr = Array.isArray(s.par) ? s.par.map(v => v | 0) : null; o.par = pr && pr.length === 2 && pr[0] >= 0 && pr[1] >= pr[0] && pr[1] < NSLOTS ? pr : null;   // the parallel section: [first slot, last slot]
    if (s.pbl != null && s.pdl == null) { const b = clamp01(+s.pbl || 0); s.pdl = FDR().tfFaderPos(Math.min(1, 2 * (1 - b))); s.pwl = FDR().tfFaderPos(Math.min(1, 2 * b)); }   // the single Blend it had for a day: the same two levels
    o.pdl = s.pdl == null ? .85 : clamp01(+s.pdl || 0); o.pwl = s.pwl == null ? .85 : clamp01(+s.pwl || 0); delete o.pbl;   // the parallel section's levels: untouched, processed (fader positions)
    return consoleClean(o, c, s, CONSOLES.some(k => k[0] === p.console) ? p.console : 'none'); });
  n.scenes = Array.from({ length: Array.isArray(p.scenes) && p.scenes.length ? Math.min(MAX_SCENES, p.scenes.length) : NSCENES }, (_, i) => { const s = Object.assign(emptyScene(), (p.scenes || [])[i] || {}); s.name = tfName(s.name, 14); s.notes = notesClean(s.notes); s.auto = s.auto && typeof s.auto === 'object' ? s.auto : {}; s.clips = clipsClean(s.clips); return s; });
  n.pfx = pfxClean(p.pfx);
  n.console = CONSOLES.some(k => k[0] === p.console) ? p.console : 'none';
  const own0 = p.chans && p.chans[0] && p.chans[0].eq && typeof p.chans[0].eq === 'object' ? conOfEq(p.chans[0].eq.type) : 'none';
  if (own0 !== n.console) for (const s of n.scenes) { const mine = Object.keys(s.auto).filter(k => /^\d+\.[89]\./.test(k)); if (!mine.length) continue;   // None used to leave the last console's settings and automation where they were, unheard: now they are put away with it
    const a = s.cxa = Object.assign({}, s.cxa && typeof s.cxa === 'object' ? s.cxa : {}), auto = Object.assign({}, s.auto); a[own0] = Object.assign({}, a[own0]); for (const k of mine) { a[own0][k] = auto[k]; delete auto[k]; } s.auto = auto; }
  n.cv = conVersion(n, p.cv); conStamp(n);
  n.bpm = Math.min(220, Math.max(40, +n.bpm || 96)); n.swing = clamp01(+n.swing || 0); n.swq = [48, 24, 12].includes(+n.swq) ? +n.swq : 24;   // the swing grid: 1/8, 1/16 (the default) or 1/32
  return n;
}
function demoProject() { return asV2(demoV2()); }
function demoV2() {
  const p = v2Base(newProject()); p.name = 'Demo · 174'; p.bpm = 174; p.swing = 0; const S = p.scenes, q = 24;
  Object.assign(S[0], { name: 'Intro' }); Object.assign(S[1], { name: 'Drop', repeat: 2 }); Object.assign(S[2], { name: 'Drop 2', repeat: 2 }); Object.assign(S[3], { name: 'Outro' });
  const add = (s, pi, t, len, pp = 0, v = .9) => { (S[s].notes[pi] = S[s].notes[pi] || []).push({ t, len, p: pp, v }); };
  // pads: 0 kick 1 snare 2 clap 3 hat 4 open hat 5 ride 6 perc 7 impact 8 sub 9 reese 10 growl 11 horn 12 hoover 13 rave 14 hey 15 riser
  for (let b = 0; b < 4; b++) { const o = b * BAR; for (let i = 0; i < 16; i += 2) add(0, 3, o + i * q, 12, 0, i % 4 ? .45 : .6); add(0, 13, o, 2 * q, [0, 0, -2, -4][b], .75); for (const i of [0, 6, 10]) add(0, 5, o + i * q, 24, 0, .5); }
  add(0, 12, 0, 6 * q, 0, .7); add(0, 15, 2 * BAR, 2 * BAR, 0, .8);
  S[0].auto['13.-2.0'] = [{ t: 0, v: .45, c: .5 }, { t: 4 * BAR - 24, v: 1, c: 0 }]; p.pads[13].res = .08;
  for (const s of [1, 2]) {
    add(s, 7, 0, 48, 0, .85);
    for (let b = 0; b < 4; b++) { const o = b * BAR;
      add(s, 0, o, 24); add(s, 0, o + 10 * q, 24, 0, .85); add(s, 1, o + 4 * q, 24); add(s, 1, o + 12 * q, 24); if (b % 2) add(s, 1, o + 15 * q, 12, 0, .3);
      for (let i = 2; i < 16; i += 4) add(s, 3, o + i * q, 12, 0, .55); for (const i of [7, 13]) add(s, 3, o + i * q, 12, 0, .3); add(s, 6, o + 14 * q, 12, 0, .5);
      const bassPad = s === 1 ? 9 : (b % 2 ? 11 : 10), notes = s === 1 ? [[0, 0, 6], [10, 0, 3], [14, 3, 2]] : [[0, 0, 4], [6, 0, 2], [10, -2, 3], [14, 3, 2]];
      for (const [pos, pp, l] of notes) { add(s, bassPad, o + pos * q, l * q, pp + (b === 3 ? -2 : 0), .9); add(s, 8, o + pos * q, l * q, pp + (b === 3 ? -2 : 0), .9); } }
    add(s, 14, 3 * BAR + 12 * q, 2 * q, 0, .8); }
  for (let b = 0; b < 4; b++) { const o = b * BAR; for (let i = 0; i < 16; i += 2) add(3, 3, o + i * q, 12, 0, .5); if (b < 2) add(3, 13, o, 2 * q, -4, .7); }
  add(3, 7, 0, 48, 0, .7);
  // pad B1: the 170 BPM break, chopped by transients and repitched to follow the song tempo
  const BRK = 16, brk = buildKitSample('break170', 'Break 170'), bp = p.pads[BRK];
  Object.assign(bp, { name: 'Break', sample: brk.id, color: 2, mode: 'one', rel: .02, tempo: 170, chop: newChop() }); rechop(bp, brk);
  const srcBeat = bp.chop.pts.map(v => v * brk.frames / brk.sr * 170 / 60), sl = beat => { let k = 0; srcBeat.forEach((b, i) => { if (Math.abs(b - beat) < Math.abs(srcBeat[k] - beat)) k = i; }); return k; };
  const straight = (s, o, v) => srcBeat.forEach((b, k) => { if (b < 8) add(s, BRK, o + Math.round(b * 4) * q, 12, k, v); });
  straight(0, 0, .8); straight(0, 2 * BAR, .85);
  S[0].auto[BRK + '.-2.0'] = [{ t: 0, v: .38, c: .55 }, { t: 4 * BAR - 24, v: 1, c: 0 }]; bp.res = .08;
  straight(1, 0, .75); straight(1, 2 * BAR, .75);
  const chopA = [[0, 0], [4, 1], [7, 3.75], [10, 2.5], [12, 3], [14, 5.5]], chopB = [[0, 4], [2, 3.75], [4, 5], [6, 6.75], [10, 2.5], [12, 7.5], [14, 3], [15, 3]];
  for (let b = 0; b < 4; b++) { const pat = b % 2 ? chopB : chopA; for (const [st, beat] of pat) if (!(b === 3 && st >= 12)) add(2, BRK, b * BAR + st * q, 12, sl(beat), st % 4 ? .7 : .85); }
  for (let i = 0; i < 4; i++) add(2, BRK, 3 * BAR + (12 + i) * q, 12, sl(i < 2 ? 3 : 7.5), .55 + i * .12);   // snare roll into the repeat
  straight(3, 0, .7); S[3].auto[BRK + '.-2.0'] = [{ t: 0, v: 1, c: -.5 }, { t: 4 * BAR - 24, v: .3, c: 0 }];
  const C = p.chans, duckOn = trig => Object.assign(newFx(FX_TYPES.DUCK, { 1: .5, 3: .05, 4: .52, 6: .25 }), { trig });
  for (const pi of [0, 1, 2, 3, 4, 5, 6, BRK]) C[pi].out = B0;
  Object.assign(C[BRK], { vol: .56, fx: [newFx(FX_TYPES.EQ, { 0: .56, 6: .55 })] });
  Object.assign(C[B0], { name: 'Drums', fx: [newFx(FX_TYPES.TRANS, { 0: .62 }), newFx(FX_TYPES.COMP, { 0: .76, 1: .35, 2: .55, 3: .4, 6: .7 }), newFx(FX_TYPES.CLIP, { 0: .12, 1: .96, 2: .3 })] });
  for (const pi of [9, 10, 11]) C[pi].out = G0;
  Object.assign(C[G0], { name: 'Bass', vol: .66, fx: [newFx(FX_TYPES.SAT, { 1: .2, 3: .5 }), newFx(FX_TYPES.EQ, { 0: .32, 3: .55, 4: .62 }), duckOn([0, 1])] });
  C[8].fx = [duckOn([0, 1])]; C[8].vol = .62;
  Object.assign(C[12], { sb: .35, vol: .55 }); C[12].fx = [newFx(FX_TYPES.CHORUS, { 4: .4 })];
  Object.assign(C[13], { sa: .2, sb: .25, vol: .55 }); Object.assign(C[14], { sa: .3, vol: .6 }); Object.assign(C[15], { sb: .3, vol: .5 }); Object.assign(C[5], { vol: .45 });
  C[R0].fx[0].p[1] = optVal(5, 11);
  C[MASTER].fx = [newFx(FX_TYPES.CLIP, { 1: .985, 2: .5 })]; C[MASTER].vol = .6;
  return p;
}
/* A deliberately maxed-out project for measuring performance: all 64 pads in use (drums, the break, keys and pads on
   bank B, two banks of synths), dense patterns and big chords in every bar, heavy effects on every channel (oversampled
   saturation, multiband squash, 48-stage disperser, huge reverbs, limiters) and automation moving all the time. */
function stressProject() { return asV2(stressV2()); }
function stressV2() {
  const p = jungleV2(), SPM = SPN(), S = p.scenes, q = 24, F = FX_TYPES; p.name = 'Stress test';
  const add = (s, pi, t, len, pp = 0, v = .85) => { (S[s].notes[pi] = S[s].notes[pi] || []).push({ t, len, p: pp, v }); };
  const syn = ['Supersaw', 'Reese', 'Hoover Bass', 'Chorus Strings', 'Warm Pad', 'Trance Pad', 'Sweep Pad', 'Acid Line', 'Sync Lead', 'Brass Lead', 'Poly Stab', 'Rave Stab', '80s Poly Keys', 'Folded Bass', 'Wobble', 'Jump Up Wobble',
    'Trance Pluck', 'Tech Stab', 'Digital Brass', 'Glass Pad', 'Neuro Growl', 'Reese FM', 'E. Piano', 'Bells', 'Breath Pad'];   // Analog and FM
  syn.forEach((n, k) => { const pi = 28 + k; if (pi >= NPADS) return; const pr = SPM.SYN_PRESETS.find(x => x.n === n); if (!pr) return;
    Object.assign(p.pads[pi], { name: n.slice(0, 12), src: 'synth', syn: SPM.synPatch(pr), mode: 'gate', color: k % 8, voice: pr.voice || 'poly', glide: pr.glide || 0, poly: 8 }); });
  for (const sc of [0, 1]) Object.assign(S[sc], { bars: 4, repeat: 1 });
  S[0].name = 'Stress A'; S[1].name = 'Stress B';
  const chords = [[0, 3, 7, 10, 14], [-4, 0, 3, 7, 11], [-7, -4, 0, 3, 7], [-2, 2, 5, 9, 12]];
  for (const s of [0, 1]) for (let b = 0; b < 4; b++) { const o = b * BAR, ch = chords[b];
    for (let i = 0; i < 16; i++) { add(s, 0, o + i * q * 4 % BAR, 24); add(s, 5, o + i * q, 12, 0, .5); add(s, 6, o + i * q, 12, 0, .4); if (i % 4 === 2) add(s, 1, o + i * q, 24); if (i % 2) add(s, 2, o + i * q, 12, 0, .4); }
    for (const pi of [16, 17, 18, 19, 20, 21, 31, 33, 34, 40, 41, 43, 44, 46, 48]) for (const n of ch) add(s, pi, o, BAR - 12, n, .7);   // big held chords
    for (const pi of [29, 30, 35, 36, 42, 43, 44, 49, 50]) for (let i = 0; i < 16; i += 2) add(s, pi, o + i * q, 40, ch[i % ch.length] - 12, .8);   // busy lines
    for (let i = 0; i < 16; i++) add(s, 45, o + i * q, 18, ch[i % ch.length] + 12, .75); }
  // heavy effects on everything
  const heavy = c => [newFx(F.SAT, { 0: .4 }, 1), newFx(F.MBAND, null, 1), newFx(F.DISP, { 0: 1 }), newFx(F.EQ, null, 2), newFx(F.CHORUS, null, 2)];
  for (let c = 0; c < NPADS; c++) if (p.pads[c].sample || p.pads[c].src === 'synth') p.chans[c].fx = heavy(c).slice(0, c % 2 ? 5 : 3);
  for (let g = G0; g < R0; g++) p.chans[g].fx = [newFx(F.COMP, null, 3), newFx(F.TAPE, null, 1), newFx(F.LIMIT, null, 1)];
  for (let c = 28; c < NPADS; c++) p.chans[c].out = B0 + 1 + (c % 6);
  p.chans[R0].fx = [newFx(F.DELAY, null, 1), newFx(F.REVERB, { 0: 1 }, 4)]; p.chans[R0 + 1].fx = [newFx(F.REVERB, { 0: 1 }, 1), newFx(F.REVERB, { 0: 1 }, 3)];
  for (let c = 0; c < NPADS; c++) { p.chans[c].sa = .15; p.chans[c].sb = .2; p.chans[c].vol = .35; }
  p.chans[MASTER].fx = [newFx(F.MBAND, null, 1), newFx(F.LIMIT, null, 1), newFx(F.CLIP, null, 1)];
  // automation on many lanes at once (filters, sends, synth macros)
  const lane = pts => pts.map(([t, v]) => ({ t, v, c: 0 }));
  for (const s of [0, 1]) for (const c of [16, 17, 28, 29, 30, 31, 32, 33]) { S[s].auto[c + '.-2.0'] = lane([[0, .3], [2 * BAR, 1], [4 * BAR - 24, .4]]); S[s].auto[c + '.-1.2'] = lane([[0, 0], [4 * BAR - 24, .5]]); }
  return p;
}
/* ---------- Stress test 2: a dense finished DnB track that uses every engine and feature, for optimisation ----------
   Scene 1 "Full mix": a heavy but realistic arrangement (the one to tune for). Scene 2 "Worst case": the same with big chords and every voice busy.
   Bank A: the jungle kit (chopped, tempo-stretched break). Bank B: keys pads plus one of each synth engine. Bank C: FX sweeps, pads, lead. Bank D: a drum-synth kit. */
const SPA = () => typeof SFX_PRESETS !== 'undefined' ? { SYN_PRESETS, FM_PRESETS, WT_PRESETS, GR_PRESETS, SU_PRESETS, IN_OLD_PRESETS, SFX_PRESETS, synPatch } : require('./synthpresets.js');
const DRK = () => typeof drumKit === 'function' ? { drumKit, drumTypeName } : require('./drums.js');
function stress2Project() { return asV2(stress2V2()); }
function stress2V2() {
  const p = jungleV2(), SP = SPA(), DR = DRK(), S = p.scenes, F = FX_TYPES, q = 24; p.name = 'Stress test 2';
  for (let i = 0; i < NSCENES; i++) S[i] = emptyScene(); S[0].name = 'Full mix'; S[1].name = 'Worst case'; for (const sc of [0, 1]) Object.assign(S[sc], { bars: 8, repeat: 1 });
  const add = (s, pi, t, len, pp = 0, v = .85) => { (S[s].notes[pi] = S[s].notes[pi] || []).push({ t, len, p: pp, v }); };
  const syn = (pi, list, n, x) => { const pr = list.find(z => z.n === n) || list[0]; Object.assign(p.pads[pi], { name: n.slice(0, 12), src: 'synth', sample: null, syn: SP.synPatch(pr), mode: 'gate', voice: pr.voice || 'poly', glide: pr.glide || 0, poly: 8, color: pi % 8, kx: undefined }, x || {}); };
  syn(24, SP.SYN_PRESETS, 'Reese', { voice: 'mono' }); syn(25, SP.FM_PRESETS, 'E. Piano'); syn(26, SP.WT_PRESETS, 'Neuro Growl', { voice: 'mono' }); syn(27, SP.GR_PRESETS, SP.GR_PRESETS[0].n);
  syn(28, SP.SU_PRESETS, SP.SU_PRESETS[0].n, { voice: 'mono' }); syn(29, SP.IN_OLD_PRESETS, 'Strings'); syn(30, SP.IN_OLD_PRESETS, 'House Piano'); syn(31, SP.SYN_PRESETS, 'Supersaw');
  ['White Riser', 'Downlifter', 'Impact', 'Laser Riser', 'Washout', 'Woop'].forEach((n, k) => syn(32 + k, SP.SFX_PRESETS, n));
  syn(38, SP.SYN_PRESETS, 'Warm Pad'); syn(39, SP.FM_PRESETS, 'Bells'); syn(40, SP.WT_PRESETS, SP.WT_PRESETS[3] ? SP.WT_PRESETS[3].n : SP.WT_PRESETS[0].n); syn(41, SP.SYN_PRESETS, 'Acid Line', { voice: 'mono' });
  const K = DR.drumKit('Dancefloor', 7); p.drumKits = { 3: K.kit };
  K.pieces.slice(0, 9).forEach((pc, i) => Object.assign(p.pads[48 + i], { src: 'drum', drum: pc.d, sample: null, name: DR.drumTypeName(pc.d.mod, pc.d.type).slice(0, 12), mode: 'one', color: i % 8 }));
  // the arrangement: two-step drums (drum synth + break slices), bass and sub, chords, a lead in the second half, sweeps into and out of the drop
  const roots = [0, -4, 3, -2, 0, -4, 3, 5], chord = r => [r, r + 3, r + 7, r + 10];
  for (const s of [0, 1]) for (let b = 0; b < 8; b++) { const o = b * BAR, r = roots[b];
    add(s, 48, o, 24); add(s, 48, o + 240, 24); add(s, 49, o + 96, 24); add(s, 49, o + 288, 24); if (b % 2) add(s, 50, o + 288, 24, 0, .7);
    for (let i = 0; i < 8; i++) add(s, 51, o + i * 48, 12, 0, i % 2 ? .55 : .8); for (let i = 0; i < 4; i++) add(s, 53, o + i * 96, 24, 0, .5); add(s, 54, o + 168, 12, 0, .6); add(s, 56, o + 336, 24, 0, .6);
    for (let i = 0; i < 16; i++) add(s, 8, o + i * q, q, (i * 5 + b) % 16, .7); for (let i = 0; i < 16; i++) add(s, 6, o + i * q, 12, 0, i % 2 ? .35 : .5);
    add(s, 2, o + 168, 12, 0, .4); add(s, 2, o + 360, 12, 0, .35);
    add(s, 24, o, BAR / 2 - 12, r - 12, .8); add(s, 24, o + BAR / 2, BAR / 2 - 24, r - 12 + (b % 2 ? 7 : 0), .8); add(s, 28, o, BAR - 24, r - 12, .9);
    for (const n of chord(r)) { add(s, 25, o, BAR - 12, n, .6); add(s, 29, o, BAR, n, .5); }
    add(s, 27, o, BAR, r, .5); if (b % 2 === 0) for (const n of chord(r)) add(s, 30, o + 192, 96, n + 12, .55);
    if (b >= 4) { for (let i = 0; i < 8; i++) add(s, 31, o + i * 48, 36, r + 12 + [0, 3, 7, 10, 12, 10, 7, 3][i], .7); for (let i = 0; i < 8; i++) if (i % 3 !== 2) add(s, 26, o + i * 48, 40, r - 12, .8); }
    if (s === 1) { for (const pi of [38, 39, 40]) for (const n of [...chord(r), r + 14, r + 17]) add(s, pi, o, BAR - 12, n, .55); for (let i = 0; i < 16; i++) add(s, 41, o + i * q, 18, r + (i % 3) * 12 - 12, .75); } }
  for (const s of [0, 1]) { add(s, 33, 0, BAR * 2); add(s, 34, 0, 96); add(s, 36, 4 * BAR, BAR * 4); add(s, 32, 4 * BAR, BAR * 4); add(s, 35, 6 * BAR, BAR * 2); add(s, 37, 3 * BAR + 288, 96); }
  // routing: drums, bass and music groups; an FX bus; sends to the delay and reverb returns
  const C = p.chans, G = { drums: G0, bass: G0 + 1, music: G0 + 2, fx: G0 + 3 };
  for (const c of [0, 1, 2, 3, 4, 5, 6, 7, 8, 48, 49, 50, 51, 52, 53, 54, 55, 56]) C[c].out = G.drums;
  for (const c of [9, 10, 11, 24, 26, 28, 41]) C[c].out = G.bass;
  for (const c of [16, 17, 18, 19, 20, 21, 22, 25, 27, 29, 30, 31, 38, 39, 40]) { C[c].out = G.music; C[c].sa = .12; C[c].sb = .22; }
  for (const c of [12, 13, 14, 15, 32, 33, 34, 35, 36, 37]) { C[c].out = G.fx; C[c].sb = .15; }
  Object.assign(C[G.drums], { name: 'Drums' }); Object.assign(C[G.bass], { name: 'Bass' }); Object.assign(C[G.music], { name: 'Music' }); Object.assign(C[G.fx], { name: 'FX' });
  // effects: what a finished track carries, on every kind of channel
  const duck = trig => Object.assign(newFx(F.DUCK, { 1: .5, 3: .05, 4: .5, 6: .25 }), { trig });
  C[48].fx = [newFx(F.TRANS, null), newFx(F.EQ, { 0: .3 }), newFx(F.SAT, { 1: .3 }, 1)]; C[49].fx = [newFx(F.EQ, null, 1), newFx(F.COMP, null, 2), newFx(F.REVERB, { 0: .2 }, 1)];
  C[8].fx = [newFx(F.FILTER, null, 1), newFx(F.SAT, { 1: .25 }, 2), newFx(F.STEP, null)]; C[51].fx = [newFx(F.APAN, null), newFx(F.EQ, null)];
  C[G.drums].fx = [newFx(F.EQ, null, 3), newFx(F.COMP, null, 3), newFx(F.TAPE, null, 0), newFx(F.CLIP, null)];
  C[24].fx = [newFx(F.SAT, { 1: .3 }, 4), newFx(F.CHORUS, null, 1), newFx(F.EQ, null, 2)]; C[26].fx = [newFx(F.DISP, null), newFx(F.MBAND, null, 1), newFx(F.FILTER, null, 2)];
  C[G.bass].fx = [duck([0, 48]), newFx(F.EQ, null, 0), newFx(F.MBAND, null, 0), newFx(F.LIMIT, null, 3)];
  C[25].fx = [newFx(F.PHASER, null, 1), newFx(F.TAPE, null, 1)]; C[29].fx = [newFx(F.LFOT, null), newFx(F.EQ, null)]; C[30].fx = [newFx(F.VINYL, null), newFx(F.COMP, null, 1)];
  C[31].fx = [newFx(F.DELAY, null, 1), newFx(F.CHORUS, null, 3), newFx(F.REVERB, { 0: .25 }, 2)]; C[27].fx = [newFx(F.GATE, null), newFx(F.FILTER, null, 4)];
  C[G.music].fx = [duck([48]), newFx(F.EQ, null, 1), newFx(F.COMP, null, 0), newFx(F.SAT, { 1: .15 }, 3)];
  C[G.fx].fx = [newFx(F.GRIN, null, 1), newFx(F.EQ, null), newFx(F.LIMIT, null, 0)];
  C[R0].fx = [newFx(F.DELAY, null, 2), newFx(F.EQ, null)]; C[R0 + 1].fx = [newFx(F.REVERB, { 0: 1 }, 2), newFx(F.EQ, null)];
  C[MASTER].fx = [newFx(F.EQ, null, 3), newFx(F.MBAND, null, 1), newFx(F.TAPE, null, 0), newFx(F.LIMIT, null, 1)];
  for (let c = 0; c < NPADS; c++) if (p.pads[c].sample || p.pads[c].src === 'synth' || p.pads[c].src === 'drum') C[c].vol = Math.min(C[c].vol || .5, .5);
  // automation: a filter sweep on the break, the reese's macro, the lead's reverb send, the bass group's level
  const lane = pts => pts.map(([t, v]) => ({ t, v, c: 0 }));
  for (const s of [0, 1]) { S[s].auto['8.-2.0'] = lane([[0, .35], [4 * BAR, 1], [8 * BAR - 24, .5]]);     S[s].auto['31.-1.3'] = lane([[4 * BAR, 0], [8 * BAR - 24, .45]]); S[s].auto[G.bass + '.-1.0'] = lane([[0, .3], [BAR, .45], [8 * BAR - 24, .45]]); }
  return p;
}
if (typeof module !== 'undefined') module.exports = { PFX, PFX0, PFXN, PFX_COL, pfxClean, pfxText, pfxNotes, newSound, ATK_OLD, conEqP, PEQ_P, WEQ_P, PBUS_P, WBUS_P, PEQ_GAINS, PEQ_HZ, WEQ_HZ, CON_DEF, conOfEq, conBusP, conBands, ceqBands, ceqBands2, ceqDb, ceqSetRate, ceqMidMax, CONSOLES, CEQ_P, KEQ_P, KBUS_P, CEQ_TYPE, newCeq, newBusComp, conPlain, conStamp, clipsClean, MAX_SCENES, fxFromSpec, tfName, FX_LFO_SHAPES, STEP_ACTS, STEP_DEFAULT, stressProject, stress2Project, JUNGLE, JUNGLE_PAD, PACKS, jungleProject, MAX_SLICES, newChop, PAD_ENV0, padEnv, SL0, sliceOwn, setSliceOwn, chopEqual, chopTransients, rechop, sliceRange, CLASSIC, EXTRA, ALL_BUILTINS, NPADS, NSCENES, NCHANS, G0, B0, R0, MASTER, NSLOTS, MAX_DUCKERS, BAR, BEAT, BANKS, PROJECT_VERSION, KIT, KIT_SR, SOUNDS,
  buildKitSample, toInt16, nameTags, GEN_MIX, FX_DEFS, FX_TYPES, FX_MODES, fxParams, setFxMode, FXV, fxHasNewer, newFx, optVal, chanKind, chanDefaultName, defaultChan, defaultPad, emptyScene, newProject, migrate, normalize, demoProject, expmap, linmap };
