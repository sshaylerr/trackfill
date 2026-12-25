// Trackfill automated tests: node tests/run.cjs [--update-golden]
// Renders projects through the real WASM engine + host and checks safety, determinism and behavior.
const fs = require('fs'), path = require('path');
const H = require('../js/host.js'), M = require('../js/model.js'), HM = require('../js/harmony.js'), SP = require('../js/synthpresets.js'), WT = require('../js/wavetables.js'), DR = require('../js/drums.js'), ST = require('../js/stretch.js');
const wasm = new WebAssembly.Module(fs.readFileSync(path.join(__dirname, process.env.ENGINE === 'simd' ? '../build/engine-simd.wasm' : '../build/engine.wasm')));
const GOLD = path.join(__dirname, 'golden.json');
let fails = 0; const ok = (c, msg) => { console.log((c ? '  ✓ ' : '  ✗ ') + msg); if (!c) fails++; };

const kit = new Map(M.ALL_BUILTINS.map(([k, name]) => { const s = M.buildKitSample(k, name); return [s.id, s]; }));
const stats = (L, R, a = 0, b = L.length) => { let pk = 0, ss = 0, bad = 0; for (let i = a; i < b; i++) { const l = L[i], r = R[i]; if (!(l === l) || !(r === r)) bad++; const m = Math.max(Math.abs(l), Math.abs(r)); if (m > pk) pk = m; ss += l * l + r * r; } return { pk, rms: Math.sqrt(ss / (2 * (b - a))), bad }; };
const hash = a => { let h = 2166136261; for (let i = 0; i < a.length; i += 7) { h ^= Math.round(a[i] * 1e5); h = Math.imul(h, 16777619); } return h >>> 0; };
const order = P => { const o = []; P.scenes.forEach((s, i) => { if (Object.values(s.notes).some(a => a.length)) o.push({ scene: i, reps: s.repeat }); }); return o; };

(async () => {
  console.log('math');
  { const inst = new WebAssembly.Instance(wasm, {}); let e = 0; for (const c of [-.97, -.5, -.1, .2, .7, .97]) for (let i = 1; i < 50; i++) e = Math.max(e, Math.abs(inst.exports.tf_curve(i / 50, c) - H.tfCurve(i / 50, c)));
    ok(e < 1e-5, `engine and host curves agree (max diff ${e.toExponential(1)})`); }
  console.log('demo song');
  const P = M.demoProject();
  const t0 = Date.now(); const a = await H.tfRenderOffline(wasm, P, kit, { order: order(P), tail: 2 }); const ms = Date.now() - t0;
  const st = stats(a.L, a.R), secs = a.L.length / a.sr;
  ok(st.bad === 0, 'no invalid samples'); ok(st.pk <= 1, `never exceeds 0 dBFS (peak ${(20 * Math.log10(st.pk)).toFixed(2)} dBFS)`); ok(st.rms > .02, `not silent (rms ${st.rms.toFixed(3)})`);
  console.log(`    rendered ${secs.toFixed(1)} s in ${ms} ms → ${(ms / (secs * 1000) * 100).toFixed(1)}% of real time on this machine`);
  const b = await H.tfRenderOffline(wasm, P, kit, { order: order(P), tail: 2 });
  ok(hash(a.L) === hash(b.L) && hash(a.R) === hash(b.R), 'renders are deterministic');
  { const Q = M.newProject(); Q.scenes = Array.from({ length: 30 }, (_, i) => Object.assign(M.emptyScene ? M.emptyScene() : {}, { bars: 4, notes: i === 29 ? { 0: [{ t: 0, len: 24, p: 0, v: .9 }] } : {} }));
    const back = M.migrate(JSON.parse(JSON.stringify(Q))), big = M.migrate(Object.assign(M.newProject(), { scenes: Array.from({ length: 99 }, () => ({ bars: 4 })) }));
    ok(back.scenes.length === 30 && back.scenes[29].notes[0].length === 1 && big.scenes.length === M.MAX_SCENES && M.migrate({}).scenes.length === 16, `scenes: a project keeps however many it has (30 → ${back.scenes.length}; at most ${M.MAX_SCENES}; a new one starts with 16)`); }
  { // wavetables come out of the engine again: a hundred different ones, one after another, never fill it up
    const ex = new WebAssembly.Instance(wasm, {}).exports; let oom = 0; const host = new H.TFHost(ex, 48000, m => { if (m.t === 'oom') oom++; }); host.msg({ t: 'project', P: M.newProject() });
    const F = 64, lv = Array.from({ length: 9 }, (_, l) => new Float32Array(F * Math.max(64, 2048 >> l))), fund = new Float32Array(F * 2);
    for (let i = 0; i < 100; i++) { host.msg({ t: 'wtable', key: 'u:t' + i, F, lv, fund }); if (i) host.msg({ t: 'tableDel', key: 'u:t' + (i - 1) }); }
    let full = 0; const h2 = new H.TFHost(new WebAssembly.Instance(wasm, {}).exports, 48000, m => { if (m.t === 'oom') full++; }); h2.msg({ t: 'project', P: M.newProject() }); for (let i = 0; i < 60; i++) h2.msg({ t: 'wtable', key: 'u:t' + i, F, lv, fund });
    ok(oom === 0 && full > 0, `wavetables are freed when let go: 100 in turn, no shortage (${oom}); kept, the engine fills up (${full} refused), which is what the app's tidy-up now prevents`); }
  console.log('reading samples between their frames');
  { const sr = 48000, n = 16384, db = x => 20 * Math.log10(x + 1e-12), mk = () => { const ex = new WebAssembly.Instance(wasm, {}).exports; ex.tf_init(sr); return ex; };
    const put = (ex, f, rate = sr, ch = 1) => { const N = f.length / ch, q = ex.tf_malloc(N * 2 * ch), v = new Int16Array(ex.memory.buffer, q, N * ch); for (let i = 0; i < N * ch; i++) v[i] = Math.round(f[i] * 32767); return ex.tf_sample_add(q, N, ch, rate); };
    const run = (ex, m) => { const o = new Float32Array(m); for (let i = 0; i < m; i += 128) { ex.tf_render(128); o.set(new Float32Array(ex.memory.buffer, ex.tf_out_l(), 128), i); } return o; };
    const amp = (y, f) => { let c = 0, s = 0, w = 0; for (let i = 0; i < n; i++) { const h = .42 - .5 * Math.cos(2 * Math.PI * i / n) + .08 * Math.cos(4 * Math.PI * i / n); w += h; c += h * y[i] * Math.cos(2 * Math.PI * f * i / sr); s += h * y[i] * Math.sin(2 * Math.PI * f * i / sr); } return 2 * Math.hypot(c, s) / w; };
    const sine = (f, N = 60000, rate = sr) => Float32Array.from({ length: N }, (_, i) => .4 * Math.sin(2 * Math.PI * f * i / rate));
    { const ex = mk(), N = 40000, x = Float32Array.from({ length: N }, () => (Math.random() - .5) * .3), id = put(ex, x), k = Math.round(N * .123461); ex.tf_voice_start(H.TF.MASTER, id, 0, 1, .123461, 1, 0, .8, .0005, .01, -1, 1, 1);
      const y = run(ex, 12800); let g = 0, q = 0, e = 0; for (let i = 100; i < 12000; i++) { g += y[i] * x[k + i]; q += x[k + i] ** 2; } g /= q; for (let i = 100; i < 12000; i++) e = Math.max(e, Math.abs(y[i] - g * Math.round(x[k + i] * 32767) / 32768)); ok(e < 1e-4, `at its own speed a chop plays exactly as recorded, wherever it starts (off by ${e.toExponential(0)} at most)`); }
    { const at = (f, st, rate = sr) => { const ex = mk(), r = 2 ** (st / 12); ex.tf_voice_start(H.TF.MASTER, put(ex, sine(f, 90000, rate), rate), 0, r, 0, 1, 0, .5, .0005, .01, -1, 1, 1); const y = run(ex, n + 1024).subarray(1024 - 128), a = amp(y, f * r); let t = 0, w = 0; for (let i = 0; i < n; i++) { const h = .42 - .5 * Math.cos(2 * Math.PI * i / n) + .08 * Math.cos(4 * Math.PI * i / n); t += (h * y[i]) ** 2; w += h * h; } return [db(a), db(Math.sqrt(Math.max(1e-18, t / w - a * a / 2)) / a)]; };
      const ref = at(1000, 0)[0], rows = [[14000, -5], [14000, 3], [9000, 7], [8000, 12], [15000, 0, 44100]].map(q => { const [l, b] = at(...q); return [q, l - ref, b]; }), lo = Math.min(...rows.map(r => r[1])), bad = Math.max(...rows.map(r => r[2])), fold = at(17000, 12)[0] - ref;
      ok(lo > -1.5 && bad < -55, `pitched samples keep their top end (${lo.toFixed(1)} dB at worst up to 14 kHz) with nothing added (${bad.toFixed(0)} dB)`); ok(fold < -40, `what would fold back over the top is filtered out first (${fold.toFixed(0)} dB)`); }
    { const ex = mk(), id = put(ex, sine(480)), v = ex.tf_voice_start(H.TF.MASTER, id, 0, 1, 0, .4, 0, .5, .0005, .01, 2, 1, 1); ex.tf_voice_loop(v, .2, .05, 2, .05); const y = run(ex, 72064); let lo = 9, hi = 0; for (let i = 4800; i < 70000; i += 400) { let q = 0; for (let j = 0; j < 400; j++) q += y[i + j] ** 2; lo = Math.min(lo, q); hi = Math.max(hi, q); }
      ok(db(hi / lo) / 2 < .5, `a held loop stays level through its seam (within ${(db(hi / lo) / 2).toFixed(2)} dB)`); }
    { const IN = require('../js/instruments.js'), play = v => { const ex = new WebAssembly.Instance(wasm, {}).exports, h = new H.TFHost(ex, sr, null), Q = M.newProject(true), s = IN.insSample('i:strings'); Q.pads[0].src = 'synth'; Q.pads[0].syn = { eng: 'ins', ins: 'i:strings', v, p: {} }; h.msg({ t: 'project', P: Q }); h.msg({ t: 'ins', key: 'i:strings', zones: IN.insZones('i:strings') }); h.msg({ t: 'sample', key: 'i:strings', data: s.data, frames: s.frames, ch: 1, sr: s.sr }); h.msg({ t: 'project', P: Q });
        ex.tf_syn_note(0, 0, 0, .9, 6, 1, 0); const L = new Float32Array(128), R = new Float32Array(128); let j = 0, bad = 0, z = 0, p = 0, pk = 0; for (let i = 0; i < 2000; i++) { h.render(128, L, R); for (const x of L) { if (x !== x) bad++; if (i > 200) { j = Math.max(j, Math.abs(x - 2 * p + z)); pk = Math.max(pk, Math.abs(x)); } z = p; p = x; } } return [j / pk, bad, pk]; }, a = play(0), b = play(2);
      ok(!b[1] && b[2] > .01 && b[0] < a[0] * 1.6, `instruments: new patches loop as smoothly as old ones (sharpest bend ${b[0].toFixed(3)} of the peak, was ${a[0].toFixed(3)})`); }
  }
  console.log('audio clips');
  { // a clip sits in a scene at a tick and plays across into the next; looping the next scene picks it up partway; Speaker skips the master and exports
    const sr = 48000, N = sr * 20, d = new Int16Array(N); for (let i = 0; i < N; i++) d[i] = Math.round(Math.sin(i / sr * 2 * Math.PI * (200 + 100 * Math.floor(i / sr))) * 12000);   // the pitch says where in the file we are: 200 Hz in second 0, 300 in second 1…
    const mk = () => { const Q = M.newProject(true); Q.bpm = 120; Q.chans.forEach(c => { c.fx = []; }); Object.assign(Q.pads[5], { src: 'audio', name: 'Vox' });
      Q.scenes[0] = Object.assign(M.emptyScene(), { bars: 2, clips: { 5: [{ s: 'u:vox', t: 192, so: 1, d: 6, g: 0, fi: 0, fo: 0 }] } }); Q.scenes[1] = Object.assign(M.emptyScene(), { bars: 2, notes: { 0: [] }, clips: {} }); Q.scenes[1].clips[6] = []; return Q; };
    const host = (Q, scene, loop) => { const ex = new WebAssembly.Instance(wasm, {}).exports, h = new H.TFHost(ex, sr, null); h.msg({ t: 'project', P: Q }); h.msg({ t: 'sample', key: 'u:vox', data: d, frames: N, ch: 1, sr }); h.soft = false; h.msg({ t: 'play', scene, loop }); return h; };
    const grab = (h, secs) => { const L = new Float32Array(128), R = new Float32Array(128), o = []; for (let i = 0; i < Math.round(secs * sr / 128); i++) { h.render(128, L, R); for (let j = 0; j < 128; j++) o.push(L[j]); } return o; };
    const hz = (x, a, b) => { let z = 0; for (let i = Math.round(a * sr) + 1; i < Math.round(b * sr); i++) if (x[i - 1] < 0 && x[i] >= 0) z++; return z / (b - a); };
    const Q1 = mk(); Q1.scenes[1].clips = { 5: [] }; Q1.scenes[1].notes = { 0: [{ t: 0, len: 1, p: 0, v: 0 }] };
    const song = grab(host(Q1, 0, 'song'), 6), a = hz(song, .2, .9), b = hz(song, 1.1, 1.9), c = hz(song, 4.1, 4.9);   // clip from 1 s (300 Hz from its 1 s mark) at beat 2 = 1 s; scene 0 is 4 s
    const loop = grab(host(Q1, 1, 'scene'), 1.6), e = hz(loop, .2, .9);   // scene 1 alone: the clip is 3 s in when scene 1 starts, so it plays the file's 4 s mark (600 Hz)
    const Q2 = mk(); Q2.chans[5].out = H.TF.SPEAKER; Q2.scenes[1].notes = { 0: [{ t: 0, len: 1, p: 0, v: 0 }] }; const kitless = new Map([['u:vox', { id: 'u:vox', data: d, frames: N, ch: 1, sr }]]);
    const live = grab(host(Q2, 0, 'song'), 2), lv = hz(live, 1.1, 1.9), ex2 = await H.tfRenderOffline(wasm, Q2, kitless, { order: [{ scene: 0, reps: 1 }] }); let pk = 0; for (const v of ex2.L) pk = Math.max(pk, Math.abs(v));
    const Q3 = mk(); Q3.scenes[0].clips[5][0] = { s: 'u:vox', t: 0, so: 2, d: 2, g: 0, fi: 0, fo: 0, rev: true, wm: 'off', bpm: 0 }; Q3.scenes[1].notes = { 0: [{ t: 0, len: 1, p: 0, v: 0 }] };
    const rv = grab(host(Q3, 0, 'song'), 2), r1 = hz(rv, .1, .9), r2 = hz(rv, 1.1, 1.9);   // reversed: the file's 3 s mark (500 Hz) first, then 2 s (400 Hz)
    const Q4 = mk(); Q4.scenes[0].clips[5][0] = { s: 'u:vox', t: 0, so: 1, d: 4, g: 0, fi: 0, fo: 0, rev: false, wm: 'repitch', bpm: 60 }; Q4.scenes[1].notes = { 0: [{ t: 0, len: 1, p: 0, v: 0 }] };
    const rp = grab(host(Q4, 0, 'song'), 1.5), p1 = hz(rp, .1, .45), p2 = hz(rp, .6, .95);   // at 120 BPM a 60 BPM recording runs twice as fast: 600 Hz then 800 Hz, half a second each
    ok(Math.abs(r1 - 500) < 10 && Math.abs(r2 - 400) < 10 && Math.abs(p1 - 600) < 15 && Math.abs(p2 - 800) < 15, `clips reverse (${r1.toFixed(0)} then ${r2.toFixed(0)} Hz) and repitch to the tempo (${p1.toFixed(0)} then ${p2.toFixed(0)} Hz)`);
    ok(a < 5 && Math.abs(b - 300) < 8 && Math.abs(c - 600) < 8 && Math.abs(e - 600) < 8 && Math.abs(lv - 300) < 8 && pk < 1e-4, `audio clips: silent before (${a.toFixed(0)} Hz), in at beat 2 (${b.toFixed(0)}), on into the next scene (${c.toFixed(0)}); looping that scene alone picks it up partway (${e.toFixed(0)}); routed to the speaker it plays live (${lv.toFixed(0)}) and stays out of exports (peak ${pk.toExponential(0)})`); }
  { global.tfFFT = H.tfFFT; const W = require('../js/wavetables.js'), bad = W.WT_NAMES.filter(n => { const r = W.tfWtFactoryRaw(n); return JSON.stringify(W.wtAnalyze(r.raw, r.F, n)) !== JSON.stringify(W.WT_FACTORY_TAGS[n]); });
    ok(!bad.length, `factory wavetable tags are up to date${bad.length ? ' (out of date: ' + bad.join(', ') + ': regenerate WT_FACTORY_TAGS in js/wavetables.js)' : ''}`); }
  console.log('clock');
  { // 300 loops at awkward tempos and both common rates: loop starts stay within a sample of true tempo (loops never round up)
    let worst = 0; for (const [bpm, sr, bars] of [[174, 44100, 1], [140, 48000, 2], [123.4, 44100, 1]]) {
      const ex = new WebAssembly.Instance(wasm, {}).exports, host = new H.TFHost(ex, sr, null), Q = M.newProject(true); Q.bpm = bpm; Q.scenes[0].bars = bars; Q.pads[0].sample = 'b:kick'; Q.scenes[0].notes = { 0: [{ t: 0, len: 24, p: 0, v: .9 }] };
      host.msg({ t: 'project', P: Q }); const hits = [], d0 = host.dispatch.bind(host); host.dispatch = (e, off) => { if (e.k === 0) hits.push(host.now + off); return d0(e, off); };
      host.msg({ t: 'play', scene: 0, loop: 'scene' }); const L = new Float32Array(128), R = new Float32Array(128), per = bars * 4 * 60 / bpm * sr;
      for (let i = 0, n = Math.ceil(300 * per / 128) + 40; i < n; i++) host.render(128, L, R);
      hits.forEach((h, k) => { worst = Math.max(worst, Math.abs(h - (hits[0] + k * per))); }); }
    ok(worst < 1.5, `the song keeps true tempo: after 300 loops every loop still starts within ${worst.toFixed(2)} samples of where it should`); }
  console.log('tempo lane');
  { const Q = M.newProject(true); Q.bpm = 120; Q.pads[0].sample = 'b:kick'; Q.scenes[0].bars = 2; Q.scenes[0].notes = { 0: Array.from({ length: 8 }, (_, k) => ({ t: k * 96, len: 24, p: 0, v: .9 })) };
    Q.scenes[0].auto[H.TF_TEMPO_KEY] = [{ t: 0, v: 60 / 140, c: 0 }, { t: 768, v: 120 / 140, c: 0 }];
    const ex = new WebAssembly.Instance(wasm, {}).exports, host = new H.TFHost(ex, 48000, null); host.msg({ t: 'project', P: Q }); const hits = [], d0 = host.dispatch.bind(host); host.dispatch = (e, off) => { if (e.k === 0) hits.push(host.now + off); return d0(e, off); };
    host.msg({ t: 'play', scene: 0, loop: 'scene' }); const L = new Float32Array(128), R = new Float32Array(128); for (let i = 0; i < 375 * 4; i++) host.render(128, L, R);
    const first = 60 * 48000 / (hits[1] - hits[0]), last = 60 * 48000 / (hits[8] - hits[7]), span = hits[8] - hits[0], calc = H.tfSceneSamples(Q, 0, 48000);
    ok(first > 120 && first < 130 && last > 170 && last < 180 && Math.abs(span - calc) < 64, `a tempo lane ramps the song (${first.toFixed(0)} → ${last.toFixed(0)} BPM) and exports know its length (${calc} vs ${span} samples)`); }
  console.log('pad lights');
  { // each pad flash carries when its sound started, to the sample: pads and lit notes light when that sound is heard, not a report early
    const ex = new WebAssembly.Instance(wasm, {}).exports, reps = [], host = new H.TFHost(ex, 48000, m => { if (m.t === 'pos') reps.push({ end: host.now, fl: m.fl, fa: m.fa }); }), Q = M.newProject(true);
    Q.bpm = 137; Q.pads[0].sample = 'b:kick'; Q.scenes[0].notes = { 0: Array.from({ length: 16 }, (_, k) => ({ t: k * 96, len: 24, p: 0, v: .9 })) }; host.msg({ t: 'project', P: Q }); host.soft = false;
    host.msg({ t: 'play', scene: 0, loop: 'scene' }); const L = new Float32Array(128), R = new Float32Array(128); for (let i = 0; i < 1500; i++) host.render(128, L, R);
    const at = []; for (const r of reps) (r.fl || []).forEach((v, i) => at.push(r.end - r.fa[i])); const spb = 60 / 137 * 48000;
    const err = Math.max(...at.map((s, k) => Math.abs(s - (at[0] + k * spb)))); ok(at.length >= 9 && err <= 1, `${at.length} pad flashes, each stamped within ${err.toFixed(2)} samples of its note`); }
  console.log('first sound');
  { // the first sound after the audio wakes (or from a fresh engine) plays exactly as every later one: no fade-in softening its attack
    const mk = () => { const ex = new WebAssembly.Instance(wasm, {}).exports, host = new H.TFHost(ex, 48000, () => {}), Q = M.newProject(true); Q.pads[0].sample = 'b:kick';
      Q.scenes[0].notes = { 0: [{ t: 0, len: 24, p: 0, v: 1 }] }; const s = kit.get('b:kick'); host.msg({ t: 'project', P: Q }); host.msg({ t: 'sample', key: s.id, data: s.data, frames: s.frames, ch: s.ch, sr: s.sr }); return host; };
    const run = host => { host.msg({ t: 'soft' }); host.msg({ t: 'play', scene: 0, loop: 'scene' }); const L = new Float32Array(128), R = new Float32Array(128), out = []; for (let i = 0; i < 40; i++) { host.render(128, L, R); out.push(...L); } return out; };
    const h = mk(), a = run(h); h.msg({ t: 'stop' }); { const L = new Float32Array(128), R = new Float32Array(128); for (let i = 0; i < 1500; i++) h.render(128, L, R); }
    const b = run(h); let d = 0, pk = 0; for (let i = 0; i < a.length; i++) { d = Math.max(d, Math.abs(a[i] - b[i])); pk = Math.max(pk, Math.abs(b[i])); }
    ok(pk > .01 && d < pk * 1e-3, `the first hit after waking is the same as the next one (difference ${(20 * Math.log10(d / pk + 1e-12)).toFixed(0)} dB)`); }
  console.log('instruments offline');
  { // an instrument pad renders in exports, freezes and stems (its zones go to the offline engine with its sound)
    const I = require('../js/instruments.js'), SPI = require('../js/synthpresets.js'), Q = M.newProject(true); Q.chans.forEach(c => c.fx = []); const pad = Q.pads[20];
    Object.assign(pad, { src: 'synth', syn: SPI.synPatch(SPI.IN_OLD_PRESETS[1]), mode: 'gate', voice: 'poly', sample: null }); for (const k in Q.scenes[0].notes) Q.scenes[0].notes[k] = []; Q.scenes[0].bars = 1; Q.scenes[0].notes[20] = [{ t: 0, len: 200, p: 0, v: .8 }];
    const s = I.insSample(pad.syn.ins), r = await H.tfRenderOffline(wasm, Q, new Map([[s.id, s]]), { order: [{ scene: 0, reps: 1 }], tail: 0, zones: new Map([[s.id, I.insZones(s.id)]]) }); let pk = 0; for (const v of r.L) pk = Math.max(pk, Math.abs(v));
    ok(pk > .01, `an instrument pad sounds in an offline render (peak ${pk.toFixed(2)})`); }
  console.log('sounds sent in pieces');
  { const n = 300001 * 2, d = new Int16Array(n).map((_, i) => Math.round(Math.sin(i * .013) * 12000 + Math.sin(i * .0007) * 6000));
    const play = chunked => { const ex = new WebAssembly.Instance(wasm, {}).exports, host = new H.TFHost(ex, 48000, null), Q = M.newProject(true); Q.chans.forEach(c => { c.fx = []; c.vol = H.tfFaderPos(1); });
      Object.assign(Q.pads[0], { sample: 's', mode: 'one' }); host.msg({ t: 'project', P: Q });
      if (chunked) { host.msg({ t: 'sampleStart', key: 's', frames: n / 2, ch: 2, sr: 48000, n }); for (let o = 0; o < n; o += 65536) host.msg({ t: 'sampleData', key: 's', off: o, data: d.slice(o, o + 65536) }); host.msg({ t: 'sampleEnd', key: 's' }); }
      else host.msg({ t: 'sample', key: 's', data: d, frames: n / 2, ch: 2, sr: 48000 });
      host.msg({ t: 'hit', pad: 0, semi: 0, vel: 1, tag: 1 }); const L = new Float32Array(128), R = new Float32Array(128), o = []; for (let i = 0; i < 300; i++) { host.render(128, L, R); o.push(...L); } return o; };
    const a = play(false), b = play(true); let diff = 0, pk = 0; for (let i = 0; i < a.length; i++) { diff = Math.max(diff, Math.abs(a[i] - b[i])); pk = Math.max(pk, Math.abs(a[i])); }
    ok(pk > .1 && diff === 0, `a sound sent in pieces plays exactly as one sent whole (peak ${pk.toFixed(2)}, difference ${diff})`); }
  console.log('timeline playback');
  { const run = (setup, msgs = [], blocks = 900) => { const Q = M.newProject(true); Q.bpm = 120; Q.scenes[0].bars = 2; Q.pads[0].sample = 'b:kick'; Q.pads[1].sample = 'b:kick';
      Q.scenes[0].notes = { 0: [0, 24, 48, 72].map(t => ({ t, len: 12, p: 0, v: .9 })), 1: [0, 24].map(t => ({ t, len: 12, p: 0, v: .9 })) }; setup(Q);
      const ex = new WebAssembly.Instance(wasm, {}).exports, host = new H.TFHost(ex, 48000, null); host.msg({ t: 'project', P: Q }); const hits = [], d0 = host.dispatch.bind(host);
      host.dispatch = (e, off) => { if (e.k === 0) hits.push([e.pi, host.now + off]); d0(e, off); }; for (const m of msgs) host.msg(m);
      const L = new Float32Array(128), R = new Float32Array(128); for (let i = 0; i < blocks; i++) host.render(128, L, R); return hits; };
    const spt = 60 / 120 / 96 * 48000, rel = h => h.map(([pi, t]) => [pi, t - h[0][1]]);   // samples per tick at 120 BPM
    const a = rel(run(Q => { Q.swing = 0; Q.pads[0].swg = 1; Q.pads[0].tim = 10; }, [{ t: 'play', scene: 0, loop: 'scene' }]));
    const p0 = a.filter(x => x[0] === 0).map(x => x[1]), p1 = a.filter(x => x[0] === 1).map(x => x[1]);
    const swung = Math.abs((p0[1] - p0[0]) - 36 * spt) < 2, late = Math.abs(p0[0] - p1[0] - 480) < 2, straight = Math.abs((p1[1] - p1[0]) - 24 * spt) < 2;
    ok(swung && late && straight, `a pad's own swing and timing: its offbeat 16th lands ${((p0[1] - p0[0]) / spt).toFixed(1)} ticks after the downbeat, ${((p0[0] - p1[0]) / 48).toFixed(1)} ms after the other pad, which stays straight`);
    { // the swing grid: 1/8 pushes the offbeat 8th (and the 16ths inside the pair move with it, in order); a pad's own grid wins over the song's
      const at = setup => { const h = run(Q => { Q.scenes[0].notes = { 0: [0, 24, 48, 72, 96].map(t => ({ t, len: 6, p: 0, v: .9 })) }; setup(Q); }, [{ t: 'play', scene: 0, loop: 'scene' }]).filter(x => x[0] === 0); return h.slice(0, 5).map(x => Math.round((x[1] - h[0][1]) / spt)); };
      const e8 = at(Q => { Q.swing = 1; Q.swq = 48; }), e16 = at(Q => { Q.swing = 1; Q.swq = 24; }), e32 = at(Q => { Q.swing = 1; Q.swq = 12; }), own = at(Q => { Q.swing = 1; Q.swq = 24; Q.pads[0].swg = 1; Q.pads[0].swq = 48; });
      const want8 = [0, 36, 72, 84, 96], want16 = [0, 36, 48, 84, 96], want32 = [0, 24, 48, 72, 96], same = (a, b) => a.length === b.length && a.every((v, i) => v === b[i]);
      ok(same(e8, want8) && same(e16, want16) && same(e32, want32) && same(own, want8), `swing grids at 75%: 1/8 ${e8.join(' ')} · 1/16 ${e16.join(' ')} · 1/32 ${e32.join(' ')} (ticks) · a pad's own 1/8 over the song's 1/16 ${same(own, want8) ? 'works' : 'fails: ' + own.join(' ')}`); }
    const f = run(() => {}, [{ t: 'play', scene: 0, loop: 'scene', from: 48 }], 60), first = f.filter(x => x[0] === 0);
    const rg = run(() => {}, [{ t: 'range', v: { scene: 0, a: 24, b: 72 } }, { t: 'play', scene: 0, loop: 'scene', from: 24 }], 900).filter(x => x[0] === 0).slice(0, 5), gaps = rg.slice(1).map((x, i) => Math.round((x[1] - rg[i][1]) / spt));
    ok(first.length === 2 && f.every(x => x[0] === 0), `play from a start point: the first notes heard are the ones from there on (${first.length} of 4)`);
    ok(gaps.join(',') === '24,24,24,24', `a loop range goes round on time: the notes at 24 and 48 repeat every 24 ticks (${gaps.join(', ')})`); }
  console.log('sample edits');
  { const sr = 48000, n = sr, d = new Int16Array(n); for (let i = 0; i < n; i++) d[i] = Math.round(Math.sin(i * .05) * 8192);   // a 1 s tone at -12 dBFS
    const play = pad => { const ex = new WebAssembly.Instance(wasm, {}).exports, host = new H.TFHost(ex, sr, null), Q = M.newProject(true); Q.chans.forEach(c => { c.fx = []; c.vol = H.tfFaderPos(1); });
      Object.assign(Q.pads[0], { sample: 'tone', mode: 'one', atk: 0, rel: .001, start: 0, end: 1 }, pad); host.msg({ t: 'project', P: Q }); host.msg({ t: 'sample', key: 'tone', data: d, frames: n, ch: 1, sr });
      host.msg({ t: 'hit', pad: 0, semi: 0, vel: 1, tag: 1 }); const L = new Float32Array(128), R = new Float32Array(128), o = []; for (let i = 0; i < 375 * 1.1; i++) { host.render(128, L, R); o.push(...L); } return o; };
    const pk = (x, a, b) => { let m = 0; for (let i = Math.round(a * sr); i < Math.round(b * sr); i++) m = Math.max(m, Math.abs(x[i] || 0)); return m; };
    const base = play({}), gain = play({ gain: 6 }), fades = play({ fin: .2, fout: .2 }), sil = play({ silA: .4, silB: .6 }), norm = play({ norm: true, ng: .891 / .25 });
    const r6 = 20 * Math.log10(pk(gain, .3, .7) / pk(base, .3, .7)), fi = pk(fades, .02, .05) / pk(base, .3, .7), mid = pk(fades, .4, .6) / pk(base, .4, .6), s0 = pk(sil, .45, .55), s1 = pk(sil, .2, .3), nm = 20 * Math.log10(pk(norm, .3, .7) / pk(base, .3, .7));
    ok(Math.abs(r6 - 6) < .1 && fi < .3 && Math.abs(mid - 1) < .01 && s0 < 1e-6 && s1 > .1 && Math.abs(nm - 11) < .3, `edits work at playback: gain +${r6.toFixed(1)} dB, fade-in ${fi.toFixed(2)}× near the start and 1× after, silence ${s0.toExponential(0)} inside, normalise +${nm.toFixed(1)} dB`); }
  console.log('analyzer');
  { const run = (gen, sec, sr = 48000) => { const a = new H.TFAnalyzer(sr), L = new Float32Array(128), R = new Float32Array(128); let n = 0;
      for (let b = 0; b < Math.round(sec * sr / 128); b++) { for (let i = 0; i < 128; i++, n++) { const v = gen(n / sr); L[i] = R[i] = v; } a.feed(L, R, 128, 1); } return a.report(1).loud; };
    const sine = (f, db, ph = 0) => t => Math.pow(10, db / 20) * Math.sin(2 * Math.PI * f * t + ph);
    const a = run(sine(1000, -23), 20), a44 = run(sine(1000, -23), 20, 44100), g = run(t => sine(1000, t < 10 || t >= 70 ? -36 : -23)(t), 80), r = run(t => sine(1000, t < 20 ? -20 : -30)(t), 40), tp = run(sine(12000, 0, Math.PI / 4), 3);
    ok(Math.abs(a[2] + 23) < .05 && Math.abs(a44[2] + 23) < .05, `1 kHz at -23 dBFS reads -23.0 LUFS integrated at 48 and 44.1 kHz (${a[2].toFixed(2)}, ${a44[2].toFixed(2)})`);
    ok(Math.abs(g[2] + 23) < .1, `integrated loudness gates out the quiet parts (${g[2].toFixed(2)} LUFS)`);
    ok(Math.abs(r[3] - 10) < .3, `loudness range of -20 then -30 dBFS reads 10 LU (${r[3].toFixed(1)})`);
    ok(tp[4] > -.3 && Math.abs(tp[5] + 3.01) < .1, `true peak finds the peak between samples (${tp[4].toFixed(2)} dBTP where samples read ${tp[5].toFixed(2)})`); }
  console.log('source');
  { const re = /\/\/[^\n]*?(;\s*(const|let|var)\s+\w+\s*=|\)\s*\{\s*[\w.]+\(|;\s+[A-Za-z_$][\w.$]*\s*=\s*[^=\s]|;\s*(if|for|while)\s*\(|;\s*\}\s*(else\b|\)|$)|\)\s+[A-Za-z_$][\w$]*\.[\w.$]+\s*=\s*[^=\s]|\)\s+(if|for|const|let)\s*[\w(]|\s(if|for|while)\s*\([^)]*\)\s*\{\s*\w|[a-z]\s+[A-Za-z_$][\w$]*\.[\w$]+\s*=\s*[\[\w(]|[a-z]\s+(const|float|i32)\s+\w+\s*=)/, files = ['app.html', ...fs.readdirSync(path.join(__dirname, '../ui')).map(f => 'ui/' + f), ...fs.readdirSync(path.join(__dirname, '../js')).filter(f => f.endsWith('.js')).map(f => 'js/' + f), ...fs.readdirSync(path.join(__dirname, '../dsp')).filter(f => /\.(cpp|inc)$/.test(f)).map(f => 'dsp/' + f)], bad = [];   // also: a sentence running into an assignment or an if, and the engine's source
    for (const f of files) fs.readFileSync(path.join(__dirname, '..', f), 'utf8').split('\n').forEach((l, i) => { const k = l.indexOf('//'); if (k >= 0 && !/https?:$/.test(l.slice(Math.max(0, k - 6), k)) && !l.includes("'//'") && re.test(l.slice(k))) bad.push(f + ':' + (i + 1)); });
    ok(!bad.length, `no code hidden behind a line comment${bad.length ? ': ' + bad.join(', ') : ''}`); }
  console.log('backups');
  { const src = fs.readFileSync(path.join(__dirname, '../ui/backup.js'), 'utf8'), app = fs.readFileSync(path.join(__dirname, '../app.html'), 'utf8'), grab = (t, a, b) => { const i = t.indexOf(a), j = t.indexOf(b, i); if (i < 0 || j < 0) throw new Error('not found: ' + a); return t.slice(i, j); };
    const { zipStream, zipIndex, zipRead, wavHead } = new Function(grab(app, 'const CRC = ', 'function makeZip') + grab(src, 'function zipStream', 'const BK_WORKER') + grab(src, 'function wavHead', 'const bkSafe') + grab(src, 'async function zipIndex', '// drums, synth presets') + '; return { zipStream, zipIndex, zipRead, wavHead };')();
    const bits = [], z = zipStream({ put(u) { bits.push(u.slice()); }, patch(u, at) { let o = 0; for (const b of bits) { if (at >= o && at < o + b.length) { b.set(u, at - o); return; } o += b.length; } } });
    const wav = Int16Array.from({ length: 50000 }, (_, i) => Math.round(Math.sin(i * .02) * 20000)), raw = new Uint8Array(wav.buffer), js = new TextEncoder().encode('{"a":"é"}');
    z.open('sounds/0001 Käse.wav', 44 + raw.length); z.data(wavHead(raw.length, 44100, 2)); for (let o = 0; o < raw.length; o += 7001) z.data(raw.subarray(o, o + 7001)); z.close(); z.open('backup.json', js.length); z.data(js); z.close(); z.end();
    const all = Buffer.concat(bits), f = new Blob([all]), ix = await zipIndex(f), w = Buffer.from(await zipRead(f, ix.get('sounds/0001 Käse.wav'))), back = new Int16Array(w.buffer.slice(w.byteOffset + 44, w.byteOffset + w.length)), j = Buffer.from(await zipRead(f, ix.get('backup.json'))).toString();
    ok(ix.size === 2 && j === '{"a":"é"}' && back.length === wav.length && back.every((v, i) => v === wav[i]) && w.toString('latin1', 0, 4) === 'RIFF' && w.readUInt32LE(24) === 44100, 'a backup reads back exactly what was written into it, a sound at a time');
    const hurt = Buffer.from(all); hurt[300] ^= 255; const none = await zipRead(new Blob([hurt]), ix.get('sounds/0001 Käse.wav')), cut = await zipIndex(new Blob([all.subarray(0, all.length - 40)])).then(() => 'opened', e => e.message);
    ok(none === null && cut === 'it is incomplete', 'a damaged sound is noticed, and so is a file cut short');
    ok(!/btoa|readAsDataURL/.test(src) && !/JSON\.stringify\([^)]*samples/.test(src), 'sounds never go through text'); }
  console.log('every effect built the same way');
  { const vis = fs.readFileSync(path.join(__dirname, '../ui/fxvis.js'), 'utf8'), views = fs.readFileSync(path.join(__dirname, '../ui/views.js'), 'utf8'), dev = fs.readFileSync(path.join(__dirname, '../ui/devices.js'), 'utf8'), eng = fs.readFileSync(path.join(__dirname, '../dsp/engine.cpp'), 'utf8');
    const gm = views.match(/const FX_GROUPS = (\[[\s\S]*?\]\]\]), FX_KEYN/), groups = gm ? eval(gm[1]).flatMap(g => g[1]) : [], miss = { display: [], look: [], menu: [], engine: [], names: [] };
    const engCount = (eng.match(/enum \{ FX_EQ = 0,([^}]*)FX_COUNT \}/) || ['', ''])[1].split(',').filter(x => x.trim()).length + 1;
    for (const [k, t] of Object.entries(M.FX_TYPES)) { const d = M.FX_DEFS[t];
      if (!new RegExp('case T\\.' + k + '\\b').test(vis)) miss.display.push(d.name);
      if (!new RegExp(`'${t}:0'`).test(dev) && !/'\d+:0'/.test('')) { if (!dev.includes(`'${t}:0'`)) miss.look.push(d.name); }
      if (groups.filter(n => n === d.name).length !== (d.legacy ? 0 : 1)) miss.menu.push(d.name);
      for (const m of d.modes) for (const p of m.params) if (/^(Freq|Gain|Colour|Speed|In gain|Out gain)$/.test(p.n) && !(t === M.FX_TYPES.UTIL && p.n === 'Gain')) miss.names.push(d.name + '/' + p.n); }
    if (engCount !== Object.keys(M.FX_TYPES).length) miss.engine.push(`engine has ${engCount}, app ${Object.keys(M.FX_TYPES).length}`);
    const bad = Object.entries(miss).filter(([, v]) => v.length);
    ok(!bad.length, `every effect has its engine part, a display, a faceplate, a place in the add list and the shared control names${bad.length ? ': ' + bad.map(([k, v]) => k + ' missing for ' + v.join(', ')).join('; ') : ''}`); }
  console.log('security');
  { const evil = `"'><img src=x onerror=alert(1)>\u0000`, n = M.tfName(evil, 40), q = M.migrate(JSON.parse('{"v":3,"name":"x","__proto__":{"polluted":1},"pads":[{"name":"<b>hi</b>","__proto__":{"p":2}}],"scenes":[{"name":"<i>"}]}'));
    ok(!/[<>"\u0000]/.test(n) && ({}).polluted === undefined && q.pads[0].p === undefined && q.pads[0].name === 'bhi/b' && q.scenes[0].name === 'i', 'names are plain text and project files can\'t reach an object\'s prototype');
    const web = path.join(__dirname, '../dist/web/index.html');
    if (fs.existsSync(web)) { const html = fs.readFileSync(web, 'utf8'), csp = (/http-equiv="Content-Security-Policy" content="([^"]+)"/.exec(html) || [])[1] || '', script = (/script-src ([^;]+)/.exec(csp) || [])[1] || '';
      const urls = [...new Set((html.match(/https?:\/\/[a-z0-9.-]+/gi) || []).map(u => u.toLowerCase()))].filter(u => !['http://www.w3.org', 'http://www.mp3dev.org', 'https://developer.mozilla.org', 'https://musical-artifacts.com'].includes(u));   // inert strings: the SVG namespace, the MP3 library's version info, a doc comment (the browser audit checks real requests), and the library Find SoundFonts opens in the browser
      ok(csp && !/unsafe-inline/.test(script) && /connect-src 'self'/.test(csp) && /object-src 'none'/.test(csp) && !urls.length, `the web build runs only its own scripts and reaches no other site${urls.length ? ' (found ' + urls.join(', ') + ')' : ''}`); } }
  console.log('meters');
  { const sr = 48000, TF = H.TF, db = x => x > 1e-9 ? 20 * Math.log10(x) : -999, tone = n => { const d = new Int16Array(n); for (let i = 0; i < n; i++) d[i] = Math.round(Math.sin(i * 2 * Math.PI * 997 / sr) * .25 * 32767); return d; };
    const run = (setup, data = tone(sr), vis) => { const ex = new WebAssembly.Instance(wasm, {}).exports, host = new H.TFHost(ex, sr, null), Q = M.newProject(true), posts = [];
      Q.chans.forEach(c => { c.fx = []; c.vol = H.tfFaderPos(1); c.pan = .5; }); Object.assign(Q.pads[0], { sample: 'tone', mode: 'one', atk: 0, rel: .001, start: 0, end: 1 }); setup(Q); host.post = m => posts.push(m);
      host.msg({ t: 'project', P: Q }); host.msg({ t: 'sample', key: 'tone', data, frames: data.length, ch: 1, sr }); if (vis) host.msg(Object.assign({ t: 'scope' }, vis)); host.msg({ t: 'hit', pad: 0, semi: 0, vel: 1, tag: 1 });
      const L = new Float32Array(128), R = new Float32Array(128); let out = 0; for (let i = 0; i < 300; i++) { host.render(128, L, R); if (i > 40) for (let k = 0; k < 128; k++) out = Math.max(out, Math.abs(L[k])); }
      const rep = posts.filter(p => p.t === 'pos').slice(3), cm = (c, k = 0) => db(Math.max(...rep.map(p => p.cm[c * 2 + k]))), io = k => db(Math.max(0, ...rep.filter(p => p.sc && p.sc.io).map(p => p.sc.io[k])));
      return { cm, io, out: db(out), top: db(Math.max(...rep.map(p => p.pk[0]))) }; };
    const b = run(() => {}), f6 = run(Q => { Q.chans[0].vol = H.tfFaderPos(.5); }), hl = run(Q => { Q.chans[0].pan = 0; }), mu = run(Q => { Q.chans[0].mute = true; }), gr = run(Q => { Q.chans[0].out = TF.G0; Q.chans[TF.G0].vol = H.tfFaderPos(.5); });
    const rt = run(Q => { Q.chans[0].sa = H.tfSendPos(1); }), ut = run(Q => { Q.chans[0].fx = [M.newFx(M.FX_TYPES.UTIL, { 0: .5 + 6 / 48 })]; }, undefined, { ch: 0, fc: 0, fs: 0 }), click = new Int16Array(sr); click[20000] = 16384; const ck = run(() => {}, click);
    const near = (a, x) => Math.abs(a - x) < .05, checks = [near(b.cm(0), b.out), near(b.cm(TF.MASTER), b.out), near(b.top, b.out), near(f6.cm(0) - b.cm(0), -6.02), near(hl.cm(0) - b.cm(0), 3.01), hl.cm(0, 1) < -100, mu.cm(0) < -300,
      near(gr.cm(TF.G0) - gr.cm(0), -6.02), near(gr.cm(TF.MASTER), gr.out), near(rt.cm(TF.R0), rt.cm(0)), near(ut.io(0), b.cm(0)), near(ut.io(2) - ut.io(0), 6), near(ck.cm(0), ck.out)];
    ok(checks.every(Boolean), `meters read what is heard within 0.05 dB: pad, fader, pan law, mute, group, return, master, output, device in/out, a one-sample click (${checks.map(x => x ? '✓' : '·').join('')})`); }
  { // a display's numbers going wrong (an analyzer, a device meter) stops only that display: the sound and the mixer meters go on, one error is reported, and opening the display again brings it back
    const sr = 48000, ex = new WebAssembly.Instance(wasm, {}).exports, posts = [], host = new H.TFHost(ex, sr, m => posts.push(m)), Q = M.newProject(true), d = new Int16Array(sr * 2);
    for (let i = 0; i < d.length; i++) d[i] = Math.round(Math.sin(i * .13) * 8000); Object.assign(Q.pads[0], { sample: 'tone', mode: 'one' }); Q.chans[0].fx = [M.newFx(M.FX_TYPES.EQ)];
    host.msg({ t: 'project', P: Q }); host.msg({ t: 'sample', key: 'tone', data: d, frames: d.length, ch: 1, sr }); host.msg({ t: 'scope', ch: 0, fc: 0, fs: 0, full: 0 }); host.msg({ t: 'hit', pad: 0, semi: 0, vel: 1, tag: 1 });
    const L = new Float32Array(128), R = new Float32Array(128), go = n => { let pk = 0; for (let i = 0; i < n; i++) { host.render(128, L, R); for (let k = 0; k < 128; k++) pk = Math.max(pk, Math.abs(L[k])); } return pk; };
    go(40); const feed = host.scopeFeed; host.scopeFeed = () => { throw new Error('test'); }; posts.length = 0; const pk = go(60);
    const errs = posts.filter(p => p.t === 'err').length, meters = posts.filter(p => p.t === 'pos' && p.cm && p.cm[0] > 0).length;
    host.scopeFeed = feed; host.msg({ t: 'scope', ch: 0, fc: 0, fs: 0, full: 0 }); posts.length = 0; go(40); const back = posts.some(p => p.t === 'pos' && p.sc);
    ok(pk > .05 && errs === 1 && meters > 3 && back, `a display that fails stops only itself: sound and meters go on, one error, back when reopened (${errs} error, ${meters} meter reports, ${back ? 'back' : 'not back'})`); }
  { // the faceplates' layout table (ui/panel.js): every setting of every effect stands on its page exactly once, no row is over five wide, every synth id exists,
    // and the consoles' knobs and switches together are all their settings
    const read = f => fs.readFileSync(path.join(__dirname, '../ui', f), 'utf8'), UI = {}, SYN_ST = {}, tabs4 = eval(read('views.js').match(/const MBD_TABS = (\[[^\]]*\])/) ? read('views.js').match(/const MBD_TABS = (\[[^\]]*\])/)[1] : "['Low','Mid','High','Setup']");
    const X = new Function('FX_TYPES', 'MBD_TABS', 'clamp', 'UI', 'SYN_ST', read('panel.js') + '\nreturn { pnlFx, pnlSyn, pnlRow, PNL_SYN, PNL_CON, PNL_CON_SW, conRows };')(M.FX_TYPES, tabs4, (v, a, b) => Math.max(a, Math.min(b, v)), UI, SYN_ST), bad = [], T = M.FX_TYPES;
    const rows = L => L.filter(s => typeof s === 'string' && !s.startsWith('keys:')), ids = L => rows(L).flatMap(s => X.pnlRow(s).cells.map(c => c.id)), keys = L => L.filter(s => typeof s === 'string' && s.startsWith('keys:')).flatMap(s => s.slice(5).split(',').map(x => x.trim()));
    M.FX_DEFS.forEach((d, t) => d.modes.forEach((m, k) => { const f = { type: t, mode: k }, names = m.params.map(p => p.n), nm = d.name + (m.n ? '/' + m.n : ''), all = new Set(), stand = { '@time': ['Time', 'Division'], '@rate': ['Rate', 'Division'], '@char': [names[2]], '@thr': ['Threshold'] };
      const pages = t === T.MBD ? [0, 1, 2, 3].map(b => (UI.mbBand = b, X.pnlFx(f))) : t === T.EQ && !k ? [0, 1, 2, 3, 4].map(b => (UI.eqBand = b, X.pnlFx(f))) : [X.pnlFx(f)];
      for (const L of pages) { const got = ids(L).concat(keys(L)).flatMap(i => stand[i] || (i[0] === '@' ? [] : [i])); got.forEach((x, i) => { all.add(x); if (!names.includes(x)) bad.push(nm + ' has no ' + x); if (got.indexOf(x) !== i) bad.push(nm + ' twice ' + x); }); if (Math.max(0, ...rows(L).map(s => X.pnlRow(s).n)) > 5) bad.push(nm + ' too wide'); }
      names.forEach(n => { if (!all.has(n)) bad.push(nm + ' misses ' + n); }); }));
    const syn = new Set(H.TFSYN.map(d => d.id)); for (const v of [0, 1]) { SYN_ST.opv = v; for (const t of [...Object.keys(X.PNL_SYN), 'l1', 'l2', 'l3', 'l4', 'f1', 'f2', 'f3', 'f4']) { const g = ids(X.pnlSyn(t)); if (new Set(g).size !== g.length) bad.push(t + ' twice'); for (const i of g) if (i[0] !== '#' && !(i.endsWith('@') ? [...syn].some(a => a.startsWith(i.slice(0, -1))) : syn.has(i))) bad.push(t + ' has no ' + i); } }
    for (const con of Object.keys(M.CON_DEF)) for (const f of [M.newCeq(con), M.newBusComp(con)]) { const L = X.conRows(f), n = (f === null ? [] : f.type === 0 || (f.type >= 40 && f.type <= 43) || f.type === 46 ? M.conEqP(f) : M.conBusP(f)).length, gone = f.type === 0 ? [3, 4, 5, 9, 10] : [];   // the plain EQ's middle band, output and mix stay with the effect of that name
      if (L.ids.concat(gone).sort((a, b) => a - b).join() !== [...Array(n).keys()].join()) bad.push(`${con} ${f.type}: ${L.ids.join()}`); if (L.rows.length !== 2 || L.rows.some(s => X.pnlRow(s).n > 6) || L.sw.length > 3) bad.push(`${con} ${f.type} off its frame`); }
    ok(!bad.length, 'every setting of every device stands on its faceplate once, at most five to a row' + (bad.length ? ': ' + bad.slice(0, 8).join('; ') : '')); }
  console.log('monitoring');
  { const go = (msg) => { const ex = new WebAssembly.Instance(wasm, {}).exports, host = new H.TFHost(ex, 48000, null), Q = M.demoProject(); host.msg({ t: 'project', P: Q });
      for (const [key, sm] of kit) host.msg({ t: 'sample', key, data: sm.data, frames: sm.frames, ch: sm.ch, sr: sm.sr }); if (msg) host.msg(msg); host.msg({ t: 'play', scene: 1, loop: 'scene' });
      const L = new Float32Array(128), R = new Float32Array(128), o = { L: [], pk: 0, bad: 0, ms: 0 }; const t0 = Date.now();
      for (let i = 0; i < 750; i++) { host.render(128, L, R); for (let j = 0; j < 128; j++) { if (!(L[j] === L[j])) o.bad++; o.pk = Math.max(o.pk, Math.abs(L[j]), Math.abs(R[j])); if (i % 50 === 0) o.L.push(L[j]); } } o.ms = Date.now() - t0; return o; };
    const base = go(null), off = go({ t: 'monitor', mode: 0, phones: '' }), modes = [1, 2].map(mode => go({ t: 'monitor', mode, phones: 'Wired earbuds' }));
    ok(off.L.every((x, i) => x === base.L[i]), 'monitoring off is bit-identical to no monitoring at all (nothing runs)');
    ok(modes.every(r => !r.bad && r.pk <= 1 && r.pk > .05), `crossfeed and speakers with headphone correction stay finite and within 0 dBFS (peaks ${modes.map(r => r.pk.toFixed(2)).join(', ')})`); }
  console.log('ducker');
  { // sub alone, ducked by kick notes with 5 ms lookahead: gain must already be falling before each kick
    const Q = M.demoProject(); Q.chans.forEach((c, i) => { if (i !== 8 && i < 64) c.mute = true; });
    const sr = 48000, r = await H.tfRenderOffline(wasm, Q, kit, { order: [{ scene: 1, reps: 1 }] });
    const Q2 = JSON.parse(JSON.stringify(Q)); Q2.chans[8].fx = []; const r2 = await H.tfRenderOffline(wasm, Q2, kit, { order: [{ scene: 1, reps: 1 }] });
    const tps = Q.bpm * 96 / (60 * sr), kick = Math.round((384) / tps);   // kick at bar 2 beat 1
    const win = (x, c, d) => stats(x.L, x.R, c + d, c + d + 96).rms;
    const before = win(r, kick, -Math.round(.003 * sr)) / Math.max(1e-9, win(r2, kick, -Math.round(.003 * sr)));
    const after = win(r, kick, Math.round(.01 * sr)) / Math.max(1e-9, win(r2, kick, Math.round(.01 * sr)));
    ok(before < .9, `gain already reduced 3 ms before the kick (×${before.toFixed(2)})`);
    ok(after < .1, `deeply ducked just after the kick (×${after.toFixed(3)})`);
  }
  { // a ducker on a bus that was silent just before the kick (a gap in the bassline): the sleeping bus must still duck on time
    const Q = M.demoProject(), BUS = M.B0 + 1; Q.chans.forEach((c, i) => { if (i !== 8 && i < 64) c.mute = true; c.fx = c.fx.filter(f => f.type !== M.FX_TYPES.DUCK); }); Q.chans[8].out = BUS;
    const run = fx => { const R = JSON.parse(JSON.stringify(Q)); R.chans[BUS].fx = fx; return H.tfRenderOffline(wasm, R, kit, { order: [{ scene: 1, reps: 1 }] }); };
    const a = await run([Object.assign(M.newFx(M.FX_TYPES.DUCK, { 1: 1, 2: .134, 3: .032, 4: .04, 5: .25, 6: .5 }), { trig: [0] })]), b = await run([]);
    const sr = a.sr, k = Math.round(240 / (Q.bpm * 96 / (60 * sr))), c = k + Math.round(.002 * sr), g = stats(a.L, a.R, c, c + 96).rms / Math.max(1e-9, stats(b.L, b.R, c, c + 96).rms);
    ok(g < .01, `a ducker on a bus that was silent before the kick still ducks on time (×${g.toFixed(4)} 2 ms in)`); }
  { // an effect's On / off lane switches it at its points (steps, no ramp)
    const Q = M.demoProject(), BUS = M.B0 + 1; Q.chans.forEach((c, i) => { if (i !== 8 && i < 64) c.mute = true; c.fx = []; }); Q.chans[8].out = BUS;
    const run = auto => { const R = JSON.parse(JSON.stringify(Q)); R.chans[BUS].fx = [M.newFx(M.FX_TYPES.UTIL, { 0: 0 })]; if (auto) R.scenes[1].auto[BUS + '.0.-1'] = [{ t: 0, v: 0, c: 0 }, { t: 192, v: 1, c: 0 }]; return H.tfRenderOffline(wasm, R, kit, { order: [{ scene: 1, reps: 1 }] }); };
    const a = await run(true), b = await run(false), sr = a.sr, spt = 60 * sr / (Q.bpm * 96), e = (x, t0, t1) => stats(x.L, x.R, Math.round(t0 * spt), Math.round(t1 * spt)).rms;
    ok(e(a, 20, 180) > e(b, 20, 180) * 4 && e(a, 200, 370) < e(a, 20, 180) * .25 && H.tfIsToggle(BUS + '.0.-1'), `On / off lane: off for the first half (the utility passes ${(20 * Math.log10(e(a, 20, 180) / Math.max(1e-9, e(b, 20, 180)))).toFixed(0)} dB more), on for the second`); }
  { // Band: a ducker set to Lows ducks the low end and leaves the top alone (a held saw under the kick; harmonics measured one by one)
    const Q = M.demoProject(); Q.chans.forEach((c, i) => { if (i !== 20 && i < 64) c.mute = true; c.fx = []; }); Q.chans[20].mute = false;
    Object.assign(Q.pads[20], { src: 'synth', syn: SP.synPatch(SP.SYN_INIT), mode: 'gate', voice: 'poly', poly: 8 }); Q.scenes[1].notes[20] = [{ t: 0, len: 380, p: -12, v: 1 }];
    const run = band => { const R = JSON.parse(JSON.stringify(Q)); if (band != null) R.chans[20].fx = [Object.assign(M.newFx(M.FX_TYPES.DUCK, { 1: 1, 2: .134, 3: .2, 4: .2, 5: .25, 6: .5, 8: band, 9: .77 }), { trig: [0] })]; return H.tfRenderOffline(wasm, R, kit, { order: [{ scene: 1, reps: 1 }] }); };
    const lo = await run(.5), hi = await run(1), b = await run(null), sr = b.sr, k = Math.round(240 / (Q.bpm * 96 / (60 * sr))), c0 = k + Math.round(.015 * sr), N = Math.round(.05 * sr);
    const gz = (x, f) => { const w = 2 * Math.cos(2 * Math.PI * f / sr); let s1 = 0, s2 = 0; for (let i = 0; i < N; i++) { const v = (x.L[c0 + i] + x.R[c0 + i]) * .5 * (.5 - .5 * Math.cos(2 * Math.PI * i / N)), s0 = v + w * s1 - s2; s2 = s1; s1 = s0; } return s1 * s1 + s2 * s2 - w * s1 * s2; };
    const f0 = 130.81, band = (x, h0, h1) => { let e = 0; for (let h = h0; h <= h1; h++) e += gz(x, f0 * h); return e; }, db = (x, y) => 10 * Math.log10(x / y);
    const L0 = band(b, 1, 2), T0 = band(b, 30, 40), dLl = db(band(lo, 1, 2), L0), dLt = db(band(lo, 30, 40), T0), dHl = db(band(hi, 1, 2), L0), dHt = db(band(hi, 30, 40), T0);
    ok(dLl < -20 && dLt > -3 && dHt < -20 && dHl > -3, `ducker Band (split 800 Hz): Lows ducks the lows ${dLl.toFixed(0)} dB and leaves the top ${dLt.toFixed(1)} dB; Highs ducks the top ${dHt.toFixed(0)} dB and leaves the lows ${dHl.toFixed(1)} dB`); }
  console.log('safety');
  { const inst = new WebAssembly.Instance(wasm, {}), ex = inst.exports, host = new H.TFHost(ex, 48000, null); const Q = M.demoProject(); host.msg({ t: 'project', P: Q });
    for (const [key, s] of kit) host.msg({ t: 'sample', key, data: s.data, frames: s.frames, ch: s.ch, sr: s.sr });
    for (const v of [NaN, Infinity, -Infinity, 1e38]) { ex.tf_ch_set(0, 0, v); ex.tf_ch_set(0, 5, v); ex.tf_fx_param(72, 0, 0, v); }
    host.msg({ t: 'play', scene: 1, loop: 'scene' }); const L = new Float32Array(128), R = new Float32Array(128); let bad = 0, pk = 0;
    for (let i = 0; i < 2000; i++) { host.render(128, L, R); for (let j = 0; j < 128; j++) { if (!(L[j] === L[j])) bad++; pk = Math.max(pk, Math.abs(L[j]), Math.abs(R[j])); } }
    ok(bad === 0 && pk <= 1, 'invalid parameter values are sanitized; output stays finite and ≤ 0 dBFS');
    // extreme settings: max feedback delay + max resonance filter + max drive, hammered by notes
    const X = M.demoProject(); X.chans[1].fx = [M.newFx(4, { 3: 1, 4: 1 }), M.newFx(2, { 1: .05, 2: 1, 4: 1 }), M.newFx(3, { 1: 1 })]; X.chans[1].vol = 1;
    const r = await H.tfRenderOffline(wasm, X, kit, { order: [{ scene: 1, reps: 2 }], tail: 4 }); const s2 = stats(r.L, r.R);
    ok(s2.bad === 0 && s2.pk <= 1, `extreme effect settings stay finite and clipped (peak ${s2.pk.toFixed(2)})`);
  }
  console.log('every effect and mode');
  { let n = 0, bad = []; const cpu = [];
    for (const [t, d] of M.FX_DEFS.entries()) for (const [m, md] of d.modes.entries()) {
      if (t === M.FX_TYPES.DUCK) continue;
      for (const ext of ['min', 'max', 'default']) { const X = M.demoProject(), over = ext === 'default' ? null : Object.fromEntries(md.params.map((_, i) => [i, ext === 'max' ? 1 : 0]));
        X.chans[1].fx = [M.newFx(t, over, m)]; X.chans[1].vol = 1;
        const t0 = Date.now(), r = await H.tfRenderOffline(wasm, X, kit, { order: [{ scene: 1, reps: 1 }], tail: 1 }), st2 = stats(r.L, r.R); n++;
        if (st2.bad || st2.pk > 1 || st2.rms < .0005) bad.push(`${d.name} ${md.n || ''} ${ext} (bad ${st2.bad}, peak ${st2.pk.toFixed(2)}, rms ${st2.rms.toFixed(4)})`); } }
    ok(!bad.length, `${n} renders: every mode at minimum, maximum and default settings stays finite, within 0 dBFS and audible` + (bad.length ? '\n      ' + bad.join('\n      ') : ''));
  }
  console.log('distortion, inflate, resonator');
  { const ex = new WebAssembly.Instance(wasm, {}).exports, host = new H.TFHost(ex, 48000, null), Q = M.newProject(true);
    Q.pads[0].sample = 'b:kick'; Q.scenes[0].notes = { 0: [{ t: 0, len: 24, p: 0, v: 1 }] };
    const ring = async (root, notes) => { const P2 = JSON.parse(JSON.stringify(Q)); const f = M.newFx(25); f.p[0] = notes; f.p[1] = 0; f.p[3] = .9; f.p[7] = 1; f.p[5] = 0; P2.chans[0].fx = [f];
      const ex2 = new WebAssembly.Instance(wasm, {}).exports, h2 = new H.TFHost(ex2, 48000, null); h2.msg({ t: 'key', root, iv: [0, 2, 4, 5, 7, 9, 11] }); h2.msg({ t: 'project', P: P2 }); const s = kit.get('b:snare'); h2.msg({ t: 'sample', key: 'b:kick', data: s.data, frames: s.frames, ch: s.ch, sr: s.sr });
      h2.msg({ t: 'hit', pad: 0, semi: 0, vel: 1, tag: 1 }); const L = new Float32Array(128), R = new Float32Array(128), x = []; for (let i = 0; i < 400; i++) { h2.render(128, L, R); if (i > 120) x.push(...L); }
      const gz = hz => { let s0 = 0, s1 = 0, s2 = 0; const w = 2 * Math.cos(2 * Math.PI * hz / 48000); for (const v of x) { s0 = v + w * s1 - s2; s2 = s1; s1 = s0; } return Math.sqrt(s1 * s1 + s2 * s2 - w * s1 * s2); }; return gz; };
    const c = await ring(0, 0), d = await ring(2, 0), cHz = 130.81, dHz = 146.83;
    ok(c(cHz) > 5 * c(dHz) && d(dHz) > 5 * d(cHz), `Resonator rings in the song's key (key of C: ${(c(cHz) / c(dHz)).toFixed(0)}× more C than D; key of D: ${(d(dHz) / d(cHz)).toFixed(0)}× more D than C)`);
    const inf = (p) => { const P2 = JSON.parse(JSON.stringify(Q)); const f = M.newFx(24); Object.assign(f.p, p); P2.chans[0].fx = [f]; return H.tfRenderOffline(wasm, P2, kit, { order: [{ scene: 0, reps: 1 }], tail: 0 }); };
    const a0 = await inf({ 1: 0 }), dry = await H.tfRenderOffline(wasm, Q, kit, { order: [{ scene: 0, reps: 1 }], tail: 0 }), a1 = await inf({ 1: 1 });
    let diff = 0, pk = 0; for (let i = 0; i < dry.L.length; i++) { diff = Math.max(diff, Math.abs(a0.L[i] - dry.L[i])); pk = Math.max(pk, Math.abs(a1.L[i])); }
    const rms = a => Math.sqrt(a.L.reduce((s, v) => s + v * v, 0) / a.L.length);
    ok(diff < 1e-4 && pk <= 1.0001 && rms(a1) > rms(dry) * 1.1, `Inflate: at 0% it changes nothing (${diff.toExponential(1)}), at 100% it is ${(20 * Math.log10(rms(a1) / rms(dry))).toFixed(1)} dB denser and never passes 0 dBFS with Clip on`); }
  console.log('pitch, shift, ring, imager, de-esser');
  { const zc = (x, a, b) => { let n = 0, f = -1, l = -1; for (let i = a + 1; i < b; i++) if (x[i - 1] < 0 && x[i] >= 0) { const t = i - x[i] / (x[i] - x[i - 1]); if (f < 0) f = t; l = t; n++; } return 48000 * (n - 1) / (l - f); };
    const render = async (fx, pad) => { const Q = M.newProject(true); Object.assign(Q.pads[0], pad); Q.chans[0].fx = fx ? [fx] : []; Q.scenes[0].notes = { 0: [{ t: 0, len: 380, p: 0, v: .8 }] };
      return H.tfRenderOffline(wasm, Q, kit, { order: [{ scene: 0, reps: 1 }], tail: 0 }); };
    const sine = { src: 'synth', syn: SP.synPatch({ n: 't', p: { o1w: 'Sine', flt: 'Off', aa: .001, as: 1, dri: 0 } }), mode: 'gate' };
    const fs = M.newFx(27); fs.p[0] = .5 + .5 * Math.sqrt(100 / 2000);   // +100 Hz
    const a = await render(null, sine), b = await render(fs, sine), fa = zc(a.L, 24000, 72000), fb = zc(b.L, 24000, 72000);
    ok(Math.abs(fb - fa - 100) < 2, `Frequency shift moves a ${fa.toFixed(1)} Hz tone by +${(fb - fa).toFixed(1)} Hz`);
    const im = M.newFx(29); [3, 4, 5, 6].forEach(k => { im.p[k] = 0; }); const wide = await render(null, Object.assign({}, sine, { pan: 0 })), mono = await render(im, { sample: 'b:dhat', src: 'sample' }), same = await render(M.newFx(29), { sample: 'b:dhat', src: 'sample' }), ref = await render(null, { sample: 'b:dhat', src: 'sample' });
    let dm = 0, dsm = 0; for (let i = 0; i < mono.L.length; i++) { dm = Math.max(dm, Math.abs(mono.L[i] - mono.R[i])); dsm = Math.max(dsm, Math.abs(same.L[i] - ref.L[i])); }
    ok(dm < 1e-4 && dsm < 2e-3, `Imager: all widths at 0% is mono (${dm.toExponential(1)}), at 100% it leaves the sound as it was (${dsm.toExponential(1)})`);
    const de = M.newFx(30); de.p[1] = .2; de.p[2] = 1; const hat = await render(de, { sample: 'b:dhat', src: 'sample' }), rms = x => Math.sqrt(x.reduce((s, v) => s + v * v, 0) / x.length);
    ok(rms(hat.L) < rms(ref.L) * .7, `De-esser turns a bright hat down ${(20 * Math.log10(rms(hat.L) / rms(ref.L))).toFixed(1)} dB`);
    const ps = M.newFx(26); ps.p[0] = 19 / 24; const pv = await render(ps, Object.assign({}, sine)), fp = zc(pv.L, 30000, 72000);
    ok(Math.abs(fp / fa - Math.pow(2, 7 / 12)) < .01, `Pitch +7 st: ${fa.toFixed(1)} Hz → ${fp.toFixed(1)} Hz (a fifth up is ×1.498, got ×${(fp / fa).toFixed(3)})`); }
  console.log('synth to effects');
  { // a synth pad's sources move its own effects: Macro 1 at full, +25% onto Utility gain (0 dB → +12 dB), quiet enough not to reach the master's ceiling
    const rms = (x, a, b) => { let s = 0; for (let i = a; i < b; i++) s += x[i] * x[i]; return Math.sqrt(s / (b - a)); };
    const go = async (mods, m1, notes) => { const Q = M.newProject(true), syn = SP.synPatch({ n: 't', p: { o1w: 'Sine', flt: 'Off', aa: .001, as: 1, dri: 0, ar: .01 } }); syn.mods = mods; if (m1 != null) syn.p.m1 = m1;
      Object.assign(Q.pads[0], { src: 'synth', syn, mode: 'gate', sample: null }); const u = M.newFx(M.FX_TYPES.UTIL); Q.chans[0].fx = [M.newFx(M.FX_TYPES.EQ), u]; Q.scenes[0].notes = { 0: notes || [{ t: 0, len: 380, p: 0, v: .3 }] }; Q.bpm = 120;
      return (await H.tfRenderOffline(wasm, Q, kit, { order: [{ scene: 0, reps: 1 }], tail: 0 })).L; };
    const dry = await go([]), mac = await go([{ s: 12, d: 'fx:1:0', a: .25 }], 1), gone = await go([{ s: 12, d: 'fx:5:0', a: .25 }], 1);
    const lift = 20 * Math.log10(rms(mac, 24000, 72000) / rms(dry, 24000, 72000)), none = 20 * Math.log10(rms(gone, 24000, 72000) / rms(dry, 24000, 72000));
    ok(Math.abs(lift - 12) < .3 && Math.abs(none) < .05, `synth macros move the pad's effects: Macro 1 → Utility gain +25% lifts it ${lift.toFixed(2)} dB (want +12); a route to an empty slot does nothing (${none.toFixed(2)} dB)`); }
  console.log('envelope loop rate');
  { // a looping envelope at a note value: one cycle is exactly that long whatever attack and decay are (they keep their share of it)
    const per = async (aa, ad, rate, bpm) => { const Q = M.newProject(true), syn = SP.synPatch({ n: 't', p: { o1w: 'Sine', flt: 'Off', aa, ad, as: 0, am: 'Loop', al: rate, ay: 'Free', ar: .01, dri: 0 } });
      Object.assign(Q.pads[0], { src: 'synth', syn, mode: 'gate', sample: null }); Q.chans[0].fx = []; Q.scenes[0].notes = { 0: [{ t: 0, len: 380, p: 0, v: .5 }] }; Q.bpm = bpm;
      const L = (await H.tfRenderOffline(wasm, Q, kit, { order: [{ scene: 0, reps: 1 }], tail: 0 })).L, w = 96, env = []; for (let i = 0; i + w < 48000 * 1.6; i += w) { let m = 0; for (let j = i; j < i + w; j++) m = Math.max(m, Math.abs(L[j])); env.push(m); }
      const pk = []; for (let i = 2; i < env.length - 2; i++) if (env[i] > .3 * Math.max(...env) && env[i] >= env[i - 1] && env[i] > env[i + 1] && env[i] >= env[i - 2] && (!pk.length || i - pk[pk.length - 1] > 60)) pk.push(i);
      return pk.length > 2 ? (pk[pk.length - 1] - pk[1]) / (pk.length - 2) * w / 48000 : 0; };
    const a = await per(.01, .3, '1/8', 120), b = await per(.12, .05, '1/8', 120), c = await per(.01, .3, '1/16', 90);
    ok(Math.abs(a - .25) < .004 && Math.abs(b - .25) < .004 && Math.abs(c - 60 / 90 / 4) < .004, `a looping envelope at a note value repeats exactly that often (1/8 at 120: ${a.toFixed(3)} s and ${b.toFixed(3)} s with other attack and decay; 1/16 at 90: ${c.toFixed(3)} s)`); }
  console.log('filter LFO');
  { const fl = async (lfo, sync) => { const Q = M.newProject(true); Object.assign(Q.pads[0], { sample: 'b:dhat', src: 'sample' }); Q.scenes[0].notes = { 0: Array.from({ length: 16 }, (_, k) => ({ t: k * 24, len: 24, p: 0, v: .9 })) };
      const f = M.newFx(2, null, 1); f.p[6] = .5; f.p[0] = .5; f.p[9] = sync; if (lfo) f.lfo = M.FX_LFO_SHAPES[lfo].map(q => Object.assign({ c: 0 }, q)); Q.chans[0].fx = [f]; Q.bpm = 120;
      const r = await H.tfRenderOffline(wasm, Q, kit, { order: [{ scene: 0, reps: 1 }], tail: 0 }); return r.L; };
    const sine = await fl(null, 3 / 7), saw = await fl('Saw down', 3 / 7), sine2 = await fl(null, 3 / 7), free = await fl(null, 0); let d1 = 0, d2 = 0, d3 = 0;
    for (let i = 0; i < sine.length; i++) { d1 = Math.max(d1, Math.abs(sine[i] - saw[i])); d2 = Math.max(d2, Math.abs(sine[i] - sine2[i])); d3 = Math.max(d3, Math.abs(sine[i] - free[i])); }
    ok(d1 > .01 && d2 === 0 && d3 > .01, `a filter's LFO plays its drawn shape (${d1.toFixed(3)} from the sine), in time with the song when synced (${d3.toFixed(3)} from free-running), the same every time`); }
  console.log('rhythm effects');
  { // synced effects follow the song: Step FX starts its pattern with the song every time you press Play, however long it was stopped
    const ex = new WebAssembly.Instance(wasm, {}).exports, host = new H.TFHost(ex, 48000, () => {}), Q = M.newProject(true); host.soft = false;
    Q.bpm = 120; Q.pads[0] = Object.assign(Q.pads[0], { src: 'synth', syn: SP.synPatch({ n: 't', p: { o1w: 'Square', flt: 'Off', aa: .001, as: 1, ar: .01 } }), mode: 'gate' });
    Q.scenes[0].bars = 2; Q.scenes[0].notes = { 0: [{ t: 0, len: 768, p: 0, v: .9 }] }; const fx = M.newFx(21); fx.steps = [0, 0, 0, 0, 1, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0]; fx.p[4] = 1; Q.chans[0].fx = [fx]; host.msg({ t: 'project', P: Q });
    const L = new Float32Array(128), R = new Float32Array(128), take = b => { const o = []; for (let i = 0; i < b; i++) { host.render(128, L, R); o.push(...L); } return o; };
    const gaps = []; for (let k = 0; k < 4; k++) { take(41 + k * 67); const t0 = host.now; host.msg({ t: 'play', scene: 0, loop: 'scene' }); const x = take(500); host.msg({ t: 'stop' });
      let on = -1, mu = -1; for (let i = 0; i < x.length - 480 && mu < 0; i += 24) { let m = 0; for (let j = 0; j < 480; j++) m = Math.max(m, Math.abs(x[i + j])); if (m > .05 && on < 0) on = i; if (on >= 0 && m < .002) mu = i; }
      gaps.push(mu - on); }
    ok(gaps.every(g => g > 0 && Math.abs(g - gaps[0]) <= 48), `Step FX starts in step with the song on every Play (mute step lands ${gaps.map(g => (g / 48).toFixed(0)).join(', ')} ms after the sound starts)`);
    const quiet = st => { fx.steps = [0, 0, 0, 0, 0, 0, 0, 0, 6, 6, 6, 6, 6, 6, 6, 6]; fx.p[5] = st; host.msg({ t: 'project', P: Q }); take(400); host.msg({ t: 'play', scene: 0, loop: 'scene' }); const x = take(760); host.msg({ t: 'stop' });
      const run0 = x.findIndex(v => Math.abs(v) > .05) + 48000; for (let i = run0; i < x.length - 480; i += 48) { let m = 0; for (let j = 0; j < 480; j++) m = Math.max(m, Math.abs(x[i + j])); if (m < .003) return (i - run0) / 48000; } return 9; };
    const slow = quiet(1), fast = quiet(0);
    ok(fast < .3 && slow > .8, `Step FX tape stop speed: a half-bar run of tape stop falls silent after ${fast.toFixed(2)} s at the quickest, and plays out the whole run at the slowest`); }
  { // a steady sine on pad 20 (a held synth note) through one effect on its channel; returns per-16th levels and the L/R balance
    const mk = (fx, bpm = 120) => { const inst = new WebAssembly.Instance(wasm, {}), ex = inst.exports, host = new H.TFHost(ex, 48000, null), Q = M.demoProject(); Q.bpm = bpm; Q.chans.forEach(c => { c.fx = []; });
      Object.assign(Q.pads[20], { src: 'synth', syn: SP.synPatch({ p: { o1w: 'Sine', flt: 'Off', dri: 0, aa: .001, as: 1 } }), mode: 'gate', voice: 'poly' }); Q.chans[20].fx = [fx]; host.msg({ t: 'project', P: Q });
      host.msg({ t: 'hit', pad: 20, semi: 12, vel: 1, tag: 1 }); const L = new Float32Array(128), R = new Float32Array(128);
      const run = (secs, cb) => { const blocks = Math.round(secs * 48000 / 128), out = { L: [], R: [] }; for (let b = 0; b < blocks; b++) { if (cb) cb(b); host.render(128, L, R); out.L.push(...L); out.R.push(...R); } return out; };
      return { host, ex, run, Q }; };
    const rmsSeg = (x, a, b) => { let e = 0; for (let i = a; i < b; i++) e += x[i] * x[i]; return Math.sqrt(e / Math.max(1, b - a)); };
    const per16 = (x, bpm = 120) => { const n = Math.round(60 / bpm / 4 * 48000), o = []; for (let i = 0; i + n <= x.length; i += n) o.push(rmsSeg(x, i + n * .25, i + n * .75)); return o; };
    { const s = mk(M.newFx(18, { 0: 1, 1: .4, 3: 1 })), o = s.run(2); let lMax = 0, rMax = 0, both = 0; const n = 1200;
      for (let i = 0; i + n <= o.L.length; i += n) { const l = rmsSeg(o.L, i, i + n), r = rmsSeg(o.R, i, i + n); if (l > r * 3) lMax++; if (r > l * 3) rMax++; }
      ok(lMax > 1 && rMax > 1, `Autopan swings the sound left (${lMax}) and right (${rMax}) on the beat`); }
    { const f = M.newFx(19, { 0: 1, 1: 2 / 7, 3: 1, 5: 0 }); f.lfo = M.FX_LFO_SHAPES['Gate 1/8'].map(q => Object.assign({}, q)); const s = mk(f), o = s.run(2), l = per16(o.L).slice(2);
      const hi = l.filter(v => v > .05).length, lo = l.filter(v => v < .005).length;
      ok(hi >= 6 && lo >= 6, `Shaper gates on the grid (${hi} open sixteenths, ${lo} closed at full depth)`); }
    { const f = M.newFx(20, { 0: 0, 1: 0, 2: 0, 3: 0, 5: tfN(.3), 6: tfN(.3) }); function tfN(sec) { return Math.log(sec / .05) / Math.log(80); }
      const s = mk(f); let stopAt = Math.round(.5 * 48000 / 128), startAt = Math.round(1.5 * 48000 / 128);
      const o = s.run(2.5, b => { if (b === stopAt) { f.p[4] = 1; s.host.msg({ t: 'chan', i: 20, v: s.Q.chans[20] }); s.host.syncChan(20); } if (b === startAt) { f.p[4] = 0; s.host.syncChan(20); } });
      const before = rmsSeg(o.L, .2 * 48000, .45 * 48000), stopped = rmsSeg(o.L, 1.0 * 48000, 1.45 * 48000), after = rmsSeg(o.L, 2.1 * 48000, 2.4 * 48000);
      ok(before > .05 && stopped < before * .01 && after > before * .7, `Vinyl stop: the turntable stops (${(20 * Math.log10(stopped / before + 1e-9)).toFixed(0)} dB) and spins back up (${(20 * Math.log10(after / before)).toFixed(1)} dB)`); }
    { const f = M.newFx(21, { 4: 1 }); f.steps = [0, 1, 0, 1, 0, 1, 0, 1, 0, 0, 0, 0, 6, 6, 6, 6]; const s = mk(f), o = s.run(2.1), l = per16(o.L);
      const muted = [1, 3, 5, 7].map(k => l[k]), open = [0, 2, 4, 6].map(k => l[k]), n16 = 6000, zc = k => { let z = 0; for (let i = k * n16 + 1; i < (k + 1) * n16; i++) if ((o.L[i] > 0) !== (o.L[i - 1] > 0)) z++; return z; }, slow = zc(15) / zc(8);
      ok(muted.every(v => v < .01) && open.every(v => v > .05) && slow < .35, `Step FX: mutes where you paint them (${muted.map(v => v.toFixed(3)).join(' ')}), tape stop winds the pitch down by the last step (×${slow.toFixed(2)})`); }
  }
  { const H2 = H, run = (fx) => { const ex = new WebAssembly.Instance(wasm, {}).exports, host = new H2.TFHost(ex, 48000, null), Q = M.demoProject(); Q.chans.forEach(c => { c.fx = []; });
      Object.assign(Q.pads[20], { src: 'synth', syn: SP.synPatch({ p: { o1w: 'Sine', flt: 'Off', dri: 0, aa: .001, as: 1 } }), mode: 'gate', voice: 'poly' }); Q.chans[20].fx = [fx]; host.msg({ t: 'project', P: Q });
      host.msg({ t: 'hit', pad: 20, semi: 0, vel: 1, tag: 1 }); const L = new Float32Array(128), R = new Float32Array(128); let e = 0, bad = 0; for (let b = 0; b < 375; b++) { host.render(128, L, R); if (b > 150) for (let j = 0; j < 128; j++) { e += L[j] * L[j]; if (!(L[j] === L[j])) bad++; } } return { e, bad, ex }; };
    const lo = run(M.newFx(22, { 0: 0 })), hi = run(M.newFx(22, { 0: 1 })), modes = [1, 2, 3, 4, 5].map(m => run(M.newFx(22, { 0: 1 }, m)));
    ok(hi.e < lo.e * .2 && !hi.bad && modes.every(r => !r.bad && r.e > 0), `Grin: at full Amount the build-up thins the low end (${(10 * Math.log10(hi.e / lo.e)).toFixed(1)} dB on a C3 sine); every flavor stays finite`); }
  console.log('mode switching');
  { const f = M.newFx(M.FX_TYPES.DELAY); f.p[2] = .9; f.p[3] = .7; M.setFxMode(f, 1); ok(f.p.length === 12 && f.p[2] === .9 && f.p[3] === .7, 'switching Delay to Tape keeps Time and Feedback');
    const r = M.newFx(M.FX_TYPES.REVERB); r.p[4] = 1; M.setFxMode(r, 1); ok(r.p[0] === 1, 'switching Reverb to Room carries Mix across even though it moved');
    const old = M.normalize({ chans: [{ fx: [{ type: 1, p: [.5, .5, .5, .5, .5, 0, 1, 0] }] }] }); ok(old.chans[0].fx[0].mode === 0 && old.chans[0].fx[0].p.length === 8, 'effects saved before modes load as their original design'); }
  console.log('chopping');
  { const brk = kit.get('b:break170'), D = M.demoProject(), pad = D.pads[16];
    ok(pad.chop.pts.length >= 8 && pad.chop.pts.every((v, i, a) => !i || v > a[i - 1]), `transient slicing finds the hits of Break 170 (${pad.chop.pts.length} slices)`);
    const solo = (Q, notes) => { Q.chans.forEach((c, i) => { if (i < 64) { c.mute = i !== 16; c.fx = []; } }); Q.chans[72].fx = []; Q.chans[82].fx = []; Q.scenes[0] = Object.assign(M.emptyScene(), { bars: 1, notes: { 16: notes } }); return Q; };
    // a slice note must sound exactly like the same region played as a plain trimmed pad
    const k = 3, [a0, a1] = M.sliceRange(pad, k);
    const A = solo(M.demoProject(), [{ t: 0, len: 24, p: k, v: .9 }]), B = solo(M.demoProject(), [{ t: 0, len: 24, p: 0, v: .9 }]); Object.assign(B.pads[16], { chop: null, start: a0, end: a1 });
    const ra = await H.tfRenderOffline(wasm, A, kit, { order: [{ scene: 0, reps: 1 }] }), rb = await H.tfRenderOffline(wasm, B, kit, { order: [{ scene: 0, reps: 1 }] });
    let diff = 0; for (let i = 0; i < ra.L.length; i++) diff = Math.max(diff, Math.abs(ra.L[i] - rb.L[i])); ok(diff < 1e-6 && stats(ra.L, ra.R).rms > .001, 'a slice note plays exactly its slice');
    // choke: a long slice is cut when the next note starts; without choke it rings on
    const long = [{ t: 0, len: 24, p: 0, v: .9 }, { t: 48, len: 24, p: 0, v: .02 }], sr = 48000, at = Math.round(48 / (D.bpm * 96 / 60 / sr));
    const C1 = solo(M.demoProject(), long), C2 = solo(M.demoProject(), long); C2.pads[16].chop.choke = false;
    const r1 = await H.tfRenderOffline(wasm, C1, kit, { order: [{ scene: 0, reps: 1 }] }), r2 = await H.tfRenderOffline(wasm, C2, kit, { order: [{ scene: 0, reps: 1 }] });
    const e1 = stats(r1.L, r1.R, at + 400, at + 2400).rms, e2 = stats(r2.L, r2.R, at + 400, at + 2400).rms; ok(e1 < e2 * .2, `choke cuts the ringing slice (${(e1 / e2).toFixed(2)}× the energy without choke)`);
    // tempo follow: at double the sound's tempo the whole loop plays in half the time
    const len = (Q) => H.tfRenderOffline(wasm, Q, kit, { order: [{ scene: 0, reps: 1 }], tail: 2 }).then(r => { let last = 0; for (let i = 0; i < r.L.length; i++) if (Math.abs(r.L[i]) > 1e-4) last = i; return last / r.sr; });
    const T1 = solo(M.demoProject(), [{ t: 0, len: 24, p: 0, v: .9 }]); Object.assign(T1.pads[16], { chop: null, tempo: 87 }); T1.bpm = 174; T1.scenes[0].bars = 4;
    const T0 = JSON.parse(JSON.stringify(T1)); T0.pads[16].tempo = 0; const l1 = await len(T1), l0 = await len(T0);
    ok(Math.abs(l1 / l0 - .5) < .02, `a sound marked 87 BPM plays twice as fast at 174 BPM (${(l1 / l0).toFixed(3)}×)`);
    ok(M.normalize({ pads: [{ chop: { pts: [.5, NaN, -1, .2, .2, 2], by: 'x', div: 99 } }] }).pads[0].chop.pts.join() === '0.2,0.5', 'bad slice data is cleaned when a project loads');
  }
  console.log('voicing');
  { const live = mode => { const inst = new WebAssembly.Instance(wasm, {}), ex = inst.exports, host = new H.TFHost(ex, 48000, null), Q = M.demoProject();
      Q.chans.forEach(c => { c.fx = []; }); Object.assign(Q.pads[8], { voice: mode, poly: 2, glide: 0, mode: 'gate' }); host.msg({ t: 'project', P: Q });
      for (const [key, s] of kit) host.msg({ t: 'sample', key, data: s.data, frames: s.frames, ch: s.ch, sr: s.sr });
      const L = new Float32Array(128), R = new Float32Array(128), run = (n, rec) => { for (let i = 0; i < n; i++) { host.render(128, L, R); if (rec) rec.push(...L); } };
      return { ex, host, run }; };
    const voicesAfter = mode => { const v = live(mode); for (const semi of [0, 3, 7]) { v.host.msg({ t: 'hit', pad: 8, semi, vel: .9, tag: 0 }); v.run(4); } v.run(20); return v.ex.tf_voices(); };
    ok(voicesAfter('poly') === 2, 'Poly with a limit of 2 keeps the newest two notes'); ok(voicesAfter('mono') === 1, 'Mono keeps only the newest note');
    const v = live('legato'), a = [], b = []; v.host.msg({ t: 'hit', pad: 8, semi: 0, vel: .9, tag: 1 }); v.run(150, a); v.host.msg({ t: 'hit', pad: 8, semi: 12, vel: .9, tag: 2 }); v.run(150, b);
    const zc = x => { let n = 0; for (let i = 4800; i < x.length; i++) if ((x[i - 1] < 0) !== (x[i] < 0)) n++; return n; };
    ok(v.ex.tf_voices() === 1 && Math.abs(zc(b) / zc(a) - 2) < .15, `Legato moves the held note up an octave without a second voice (×${(zc(b) / zc(a)).toFixed(2)} pitch)`);
    v.host.msg({ t: 'rel', tag: 1, rel: .05 }); v.run(40); ok(v.ex.tf_voices() === 1, 'releasing the first key does not stop a legato note now owned by the second');
    v.host.msg({ t: 'rel', tag: 2, rel: .05 }); v.run(40); ok(v.ex.tf_voices() === 0, 'releasing the second key ends it');
  }
  console.log('hit fronts, hold and pad envelopes');
  { const sr = 48000, N = sr * 2, snd = f => ({ data: Int16Array.from({ length: N }, (_, i) => Math.round(f(i))), frames: N, ch: 1, sr }), level = snd(() => 16000), noise = (() => { let s = 7; return snd(() => { s = s * 16807 % 2147483647; return ((s & 8191) - 4096) * 4; }); })();
    const song = (pad, notes) => { const Q = M.newProject(true); Q.bpm = 120; Object.assign(Q.pads[0], { sample: 'u:x', mode: 'gate', atk: 0 }, pad); Q.scenes[0] = Object.assign(M.emptyScene(), { bars: 1, notes: { 0: notes || [{ t: 0, len: 192, p: 0, v: 1 }] } }); return Q; };
    const play = async (pad, x = level, notes) => (await H.tfRenderOffline(wasm, song(pad, notes), new Map([['u:x', x]]), { order: [{ scene: 0, reps: 1 }], sr })).L, full = (await play({}))[20000], at = (y, ms) => y[Math.round(ms * 48)] / full;
    { const y = await play({}, noise), k = y[100] / noise.data[100]; let d = 0; for (let i = 0; i < 40000; i++) d = Math.max(d, Math.abs(y[i] - noise.data[i] * k)); ok(d < 1e-6, `with no attack a hit is the sound itself from its very first sample (off by ${d.toExponential(1)} at most)`); }
    const cut = await play({ start: .3 }); ok(cut[0] < full * .05 && Math.abs(at(cut, .6) - 1) < .02, 'a start cut into the middle of a sound still opens over half a millisecond, so it doesn\'t click');
    const holds = []; for (const hold of [.02, .1, .25]) { const y = await play({ hold, dec: .1, sus: .2 }); let e = 0; while (y[e] > full * .995) e++; holds.push([hold * 1000, e / 48, y[40000] / full]); }
    ok(holds.every(([w, g, s]) => Math.abs(g - w) < 1 && Math.abs(s - .2) < .005), `Hold keeps a hit at full level for exactly as long as it says (${holds.map(h => h[1].toFixed(1)).join(', ')} ms), then it falls to Sustain`);
    const y1 = await play({ atk: .05, hold: .1, dec: .1, sus: .2 }), top = y1.findIndex(v => v > full * .995); let e1 = top; while (y1[e1] > full * .995) e1++; ok(Math.abs((e1 - top) / 48 - 100) < 5, 'with an attack, Hold counts from the top of it');
    const y2 = await play({ hold: .25, dec: .1, sus: .2, rel: .02 }, level, [{ t: 0, len: 12, p: 0, v: 1 }]); ok(at(y2, 62.5 + 40) < .02, 'a pad let go inside its hold still stops');
    let worst = 0; for (const [dec, sus] of [[.2, .4], [.05, 0], [1, .7]]) { const y = await play({ dec, sus }); for (const t of [dec / 4, dec / 2, dec, .8]) worst = Math.max(worst, Math.abs(at(y, t * 1000) - (sus + (1 - sus) * Math.exp(-t / (dec / 4))))); } ok(worst < .01, `Decay and Sustain follow the curve they draw (off by ${(worst * 100).toFixed(2)}% at most)`);
    // the filter coming in mid-sound, on a sweep down from fully open
    const low = snd(i => 24000 * Math.cos(2 * Math.PI * 60 * i / sr)), Q = song({}, [{ t: 0, len: 384, p: 0, v: 1 }]); Q.scenes[0].auto['0.-2.0'] = [{ t: 0, v: 1 }, { t: 384, v: .6 }]; const z = (await H.tfRenderOffline(wasm, Q, new Map([['u:x', low]]), { order: [{ scene: 0, reps: 1 }], sr })).L;
    let j = 0; for (let i = 100; i < 90000; i++) j = Math.max(j, Math.abs(z[i - 1] - 3 * z[i] + 3 * z[i + 1] - z[i + 2])); ok(j < .01, `sweeping the pad filter down from fully open doesn't tick (${j.toFixed(4)})`);
    // songs from before keep the half millisecond and the filter they had; another sound on the pad starts clean
    const old = M.migrate({ v: 3, pads: [{ sample: 'u:x', atk: 0, res: .08, cut: 1 }, { sample: 'u:x', atk: .2, cut: .5 }] }), was = old.pads.slice(0, 2).map(q => q.atk + '/' + q.res).join(' '); M.newSound(old.pads[0], null); M.newSound(old.pads[1], null);
    ok(was === '0.0005/0.08 0.2/0.08' && old.pads[0].atk === 0 && old.pads[0].res === 0 && old.pads[1].atk === .2 && old.pads[1].res === .08 && M.migrate(JSON.parse(JSON.stringify(old))).pads[0].atk === 0, 'pads in older songs keep their attack and filter; a new sound on one opens at once'); }
  console.log('filter envelope');
  { const sr = 48000, saw = { data: Int16Array.from({ length: sr * 4 }, (_, i) => Math.round(12000 * (((i >> 1) * 110 / sr) % 1 * 2 - 1))), frames: sr * 2, ch: 2, sr };
    const live = pad => { const ex = new WebAssembly.Instance(wasm, {}).exports, h = new H.TFHost(ex, sr, () => {}), Q = M.newProject(true); Object.assign(Q.pads[0], { sample: 'u:x', mode: 'gate' }, pad); h.msg({ t: 'sample', key: 'u:x', data: saw.data, ch: 2, frames: saw.frames, sr }); h.msg({ t: 'project', P: M.migrate(Q) }); h.msg({ t: 'hit', pad: 0, vel: 1, gate: 1, tag: 1 });
      const L = new Float32Array(48000), l = new Float32Array(128), r = new Float32Array(128); for (let i = 0; i < 48000; i += 128) { h.render(128, l, r); L.set(l, i); } return L; };
    const bright = (L, t) => { let d = 0, e = 0; for (let i = Math.round(t * sr); i < Math.round((t + .018) * sr); i++) { d += (L[i] - L[i - 1]) ** 2; e += L[i] ** 2; } return Math.sqrt(d / Math.max(e, 1e-12)); };
    const up = live({ cut: .4, fenv: .5, fdec: .2 }), dn = live({ cut: .8, fenv: -.4, fdec: .3 }), hp = live({ cut: .2, fenv: .5, fdec: .2, ft: 'hp' }), rest = live({ cut: .4 });
    ok(bright(up, .005) > bright(up, .06) * 1.5 && bright(up, .06) > bright(up, .4) && Math.abs(bright(up, .8) / bright(rest, .8) - 1) < .05, 'a hit opens the filter by the envelope\'s amount, and it falls back to the cutoff'); ok(bright(dn, .005) < bright(dn, .4) * .7, 'a negative amount closes it instead'); ok(bright(hp, .005) > bright(hp, .5), 'it moves the highpass too');
    const a = live({ cut: .5, res: .4 }), b = live({ cut: .5, res: .4, fenv: .0001, fdec: .3 }); let d = 0, e = 0; for (let i = 4800; i < 38400; i++) { d += (a[i] - b[i]) ** 2; e += a[i] ** 2; } ok(10 * Math.log10(d / e) < -60, `the filter sounds the same with an envelope as without (${(10 * Math.log10(d / e)).toFixed(0)} dB apart)`); }
  console.log('slices with their own settings');
  { const sr = 48000, tone = (ch, ramp) => { const n = sr, d = new Int16Array(n * ch); for (let i = 0; i < n; i++) for (let c = 0; c < ch; c++) d[i * ch + c] = Math.round(12000 * Math.sin(2 * Math.PI * 500 * i / sr) * (ramp ? i % 12000 / 12000 : 1)); return { data: d, frames: n, ch, sr }; };
    const go = async (sl, k = 1, x = tone(1), pad = {}) => { const Q = M.newProject(true); Q.bpm = 120; Object.assign(Q.pads[0], { sample: 'u:x', mode: 'one', chop: Object.assign(M.newChop(), { by: 'm', pts: [0, .25, .5, .75], sl }) }, pad); Q.scenes[0] = Object.assign(M.emptyScene(), { bars: 1, notes: { 0: [{ t: 0, len: 24, p: k, v: 1 }] } }); return H.tfRenderOffline(wasm, M.migrate(Q), new Map([['u:x', x]]), { order: [{ scene: 0, reps: 1 }], sr }); };
    const pk = (a, i, j) => { let m = 0; for (let k = i; k < j; k++) m = Math.max(m, Math.abs(a[k])); return m; }, rms = (a, i, j) => { let q = 0; for (let k = i; k < j; k++) q += a[k] * a[k]; return Math.sqrt(q / (j - i)); }, cross = a => { let z = 0; for (let i = 481; i < 4800; i++) if ((a[i] < 0) !== (a[i - 1] < 0)) z++; return z; };
    const o = x => Object.assign({ p: 0, g: 0, n: .5, r: false }, x), base = await go(null), top = pk(base.L, 960, 4800);
    const up = await go([null, o({ p: 12 })]), quiet = await go([null, o({ g: -6 })]), left = await go([null, o({ n: 0 })]), other = await go([null, o({ p: 12, g: -6, n: 0, r: true })], 2), plain2 = await go(null, 2);
    ok(Math.abs(cross(up.L) / cross(base.L) - 2) < .03, 'a slice has its own pitch'); ok(Math.abs(20 * Math.log10(pk(quiet.L, 960, 4800) / top) + 6) < .1, 'its own level'); ok(pk(left.R, 0, 4800) < 1e-4 && pk(left.L, 960, 4800) > top * .99, 'its own pan');
    let d = 0; for (let i = 0; i < other.L.length; i++) d = Math.max(d, Math.abs(other.L[i] - plain2.L[i])); ok(d === 0, 'and the other slices stay exactly as they were');
    const dir = async (rev, sl) => { const r = await go(sl, 1, tone(1, true), { reverse: rev }); return rms(r.L, 960, 3360) < rms(r.L, 8640, 11040); }, R = [null, o({ r: true })];
    ok(await dir(false, null) && !await dir(false, R) && !await dir(true, null) && await dir(true, R), 'it can play backwards, on its own or against a pad that does'); }
  console.log('loop tempo');
  { let seed = 5; const rnd = () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 4294967296; }, sr = 44100, pack = o => { let m = 1e-9; for (const v of o) m = Math.max(m, Math.abs(v)); return { data: Int16Array.from(o, v => Math.round(v / m * 30000)), frames: o.length, ch: 1, sr }; };
    const hit = (o, t, k, g) => { const i0 = Math.round(t * sr), n = (k === 'h' ? .06 : .2) * sr | 0; let ph = 0, l = 0; for (let i = 0; i < n && i0 + i < o.length; i++) { const w = rnd() * 2 - 1; l += (w - l) * .5; const s = i / sr; ph += 2 * Math.PI * (48 + 130 * Math.exp(-s / .025)) / sr; o[i0 + i] += g * (k === 'k' ? Math.sin(ph) * Math.exp(-s / .09) : k === 's' ? (w - l) * Math.exp(-s / .05) : (w - l) * .5 * Math.exp(-s / .02)); } };
    const beat = (bpm, bars, brk) => { const q = 60 / bpm, o = new Float64Array(Math.round(bars * 4 * q * sr)); for (let b = 0; b < bars; b++) { const t = b * 4 * q; for (const x of brk ? [0, 2.5] : [0, 2]) hit(o, t + x * q, 'k', 1); for (const x of [1, 3]) hit(o, t + x * q, 's', .9); for (let i = 0; i < 8; i++) hit(o, t + i / 2 * q, 'h', .3 + .1 * (i % 2)); } return pack(o); };
    const out = []; for (const [bpm, bars, song, brk] of [[90, 2, 96], [124, 2, 120], [140, 1, 140], [174, 2, 174, 1], [172, 4, 160, 1], [100, 1, 100]]) { const r = ST.loopTempo(beat(bpm, bars, brk), song); out.push([bpm, r ? r.bpm : 0]); } ok(out.every(([w, g]) => Math.abs(g - w) < w * .004), `finds a drum loop's tempo from its sound (${out.map(x => x[1].toFixed(1)).join(', ')} BPM)`);
    const one = new Float64Array(sr * 1.3 | 0); hit(one, 0, 'k', 1); const pad = new Float64Array(sr * 5 | 0); for (let i = 0; i < pad.length; i++) pad[i] = Math.sin(2 * Math.PI * 220 * i / sr) * Math.min(1, i / sr); ok(!ST.loopTempo(pack(one), 120) && !ST.loopTempo(pack(pad), 120), 'a single hit or a held note isn\'t taken for a loop'); }
  console.log('played effects');
  { const sr = 48000, N = sr * 4, noise = new Int16Array(N), tone = new Int16Array(N); { let s = 1; for (let i = 0; i < N; i++) { s = s * 16807 % 2147483647; noise[i] = ((s & 4095) - 2048) * 3; tone[i] = Math.round(9000 * Math.sin(2 * Math.PI * 440 * i / sr)); } }
    const song = (rows, pfx) => { const Q = M.newProject(true); Q.bpm = 120; Object.assign(Q.pads[0], { sample: 'u:x', atk: 0 }); Q.scenes[0] = Object.assign(M.emptyScene(), { bars: 2, notes: Object.assign({ 0: [{ t: 0, len: 768, p: 0, v: .9 }] }, rows) }); if (pfx) Q.pfx = Object.assign({}, Q.pfx, pfx); return M.migrate(Q); };
    const play = async (rows, x = noise, pfx) => (await H.tfRenderOffline(wasm, song(rows, pfx), new Map([['u:x', { data: x, frames: N, ch: 1, sr }]]), { order: [{ scene: 0, reps: 1 }], sr })).L, held = (k, t = 96, len = 96, x, pfx) => play({ [M.PFX0 + k]: [{ t, len, p: 0, v: .9 }] }, x, pfx), rms = (a, i, j) => { let q = 0; for (let k = i; k < j; k++) q += a[k] * a[k]; return Math.sqrt(q / (j - i)); };
    const dry = await play({}), dt = await play({}, tone), A = 24000, far = (y, a, b, i0, i1) => { let e = 0; for (let i = i0; i < i1; i++) e = Math.max(e, Math.abs(y[a + i] - dry[b + i])); return e; };
    ok(far(await play({ [M.PFX0]: [{ t: 767, len: 1, p: 0, v: .9 }] }), 0, 0, 0, 95000) === 0, 'in use but with nothing pressed, the song is untouched to the last bit');
    { const y = await held(1), S = 6000; let e = far(y, A, A, 0, S - 130); for (let r = 1; r < 4; r++) e = Math.max(e, far(y, A + r * S, A, 0, S - 130)); ok(e < 1e-6, 'a stutter repeats exactly the step it was pressed on'); ok(far(y, 48000, 48000, 400, 20000) < 1e-6, 'and letting go puts the song back where it would have been'); }
    ok(far(await held(1, 102, 90), A + 6000, A, 0, 5800) < 1e-6, 'pressed a little late, it still catches the whole step');
    { const y = await held(3, 96, 192); let e = 0; for (let i = 250; i < 23000; i++) e = Math.max(e, Math.abs(y[A + i] - dry[A - 1 - i])); ok(e < 1e-6, 'Reverse plays the last beat backwards'); }
    { const y = await held(5, 96, 192, tone); let z = 0; for (let i = 30000; i < 60000; i++) if (y[i - 1] < 0 && y[i] >= 0) z++; ok(Math.abs(z / (30000 / sr) - 220) < 4, 'Half speed drops the song an octave'); }
    { const y = await held(6, 96, 288, tone), zc = i => { let z = 0; for (let k = i; k < i + 6000; k++) if (y[k - 1] < 0 && y[k] >= 0) z++; return z; }; ok(zc(A) > zc(A + 15000) && zc(A + 15000) > zc(A + 30000) * 1.5 && rms(y, A + 50000, A + 70000) < rms(dt, 30000, 60000) * .02, 'Tape stop slows to nothing in the time it says'); }
    ok(rms(await held(7), A + 600, 47000) < rms(dry, A + 600, 47000) * .01, 'Cut silences the mix');
    const at = async (k, f) => { const x = Int16Array.from({ length: N }, (_, i) => Math.round(9000 * Math.sin(2 * Math.PI * f * i / sr))); return 20 * Math.log10(rms(await held(k, 96, 192, x), 48000, 70000) / rms(await play({}, x), 48000, 70000)); };
    ok(Math.abs(await at(8, 100)) < 2 && await at(8, 8000) < -40 && await at(9, 60) < -40 && Math.abs(await at(9, 8000)) < 2 && await at(10, 60) < -40 && await at(10, 9000) < -40, 'the filters keep what they should and cut the rest');
    let safe = true, clean = true; for (let k = 0; k < M.PFXN; k++) { const y = await held(k, 90, 200), e = await play({ [M.PFX0 + k]: [{ t: 90, len: 40, p: 0, v: .9 }] }); for (const v of y) if (!(v === v) || Math.abs(v) > 1) safe = false; if (k < 13 && Math.abs(rms(e, 80000, 95000) / rms(dry, 80000, 95000) - 1) > .02) clean = false; } ok(safe, 'all sixteen stay clean and under 0 dBFS'); ok(clean, 'and leave nothing behind but their own echo or tail');
    const J = M.migrate({ scenes: [{ notes: { 64: [{ t: 0, len: 24, p: 0, v: .9 }], 80: [{ t: 0 }], x: 1, 3: 'no' } }], pfx: { 2: { 0: 9 }, junk: 1 } }); const K = M.migrate({ pfx: [[9, 'x', -4, null], 7] }); ok(Object.keys(J.scenes[0].notes).join() === '64' && [J, K].every(q => q.pfx.length === M.PFXN && q.pfx.every((v, k) => v.length === M.PFX[k].k.length && v.every(x => Number.isFinite(x) && x >= 0 && x <= 4))), 'their notes and settings load safely from a file'); }
  console.log('scales and chords');
  { // every key, scale, progression and colour fills 16 named pads, and every voicing stays playable
    let short = 0, unnamed = 0, wild = 0, dup = 0;
    for (let r = 0; r < 12; r++) for (let s = 0; s < HM.SCALES.length; s++) for (let pr = 0; pr <= HM.PROGS.length; pr += r % 3 ? 7 : 1) for (const c of ['triad', 'seventh', 'rich']) {
      const pads = HM.chordPads({ root: r, scale: s }, HM.normalizeKx({ scale: s, prog: pr, colour: c, v: 2 })); if (pads.length < 16) short++; if (pads.some(x => x.name.includes('*'))) unnamed++;
      for (const [v] of HM.VOICINGS) { let prev = null; for (const ch of pads) { const n = HM.voiceChord(ch, v, prev, { centre: 5 }); prev = n; if (new Set(n).size !== n.length) dup++; if (n[0] < -26 || n[n.length - 1] > 34 || n[n.length - 1] - n[0] > (v === 'wide' ? 42 : 40)) wild++; } } }
    ok(!short && !unnamed, `every key, scale, progression and colour gives 16 named chords (${short} short, ${unnamed} unnamed)`);
    ok(!wild && !dup, `every voicing stays in a playable range with no doubled notes (${wild} out of range, ${dup} doubled)`);
    const cm = HM.chordPads({ root: 0, scale: 5 }, HM.normalizeKx({ colour: 'seventh' })).slice(0, 7).map(x => x.name).join(' ');
    ok(cm === 'Cm7 Dø7 E♭maj7 Fm7 Gm7 A♭maj7 B♭7', 'C minor sevenths are spelled right: ' + cm);
    const gm = HM.chordPads({ root: 7, scale: 0 }, HM.normalizeKx({ colour: 'rich', v: 2 })).slice(0, 7).map(x => x.name).join(' ');
    ok(gm === 'Gmaj9 Am9 Bm7(add11) Cmaj9♯11 D13 Em9 F♯ø11 '.trim(), 'G major rich chords avoid clashing extensions: ' + gm);
    const sc = HM.scalePads({ root: 9, scale: 16 }, HM.normalizeKx({}), 0).slice(0, 6).map(x => HM.noteLabel(x.semi, false)).join(' ');
    ok(sc === 'A2 C3 D3 E3 G3 A3', 'Scale mode lays A minor pentatonic up from the root: ' + sc);
    // voice leading: the Liquid roll in A minor moves less with smooth voice leading than in fixed shapes
    const lr = HM.chordPads({ root: 9, scale: 5 }, HM.normalizeKx({ prog: 1 })).slice(0, 4), move = lead => { let prev = null, m = 0; for (let k = 0; k < 8; k++) { const n = HM.voiceChord(lr[k % 4], 'close', prev, { lead, centre: 5 }); if (prev) m += Math.abs(n.reduce((a, b) => a + b) / n.length - prev.reduce((a, b) => a + b) / prev.length); prev = n; } return m; };
    ok(move(true) < move(false), `smooth voice leading moves less than fixed shapes (${move(true).toFixed(1)} vs ${move(false).toFixed(1)} semitones)`);
    // the register stays put: 300 random chord taps never drift the upper voices more than half an octave from the centre, and the bass hand never changes octave
    { let worst = 0, bassMoves = 0; for (const [v] of HM.VOICINGS) { const pads = HM.chordPads({ root: 5, scale: 5 }, HM.normalizeKx({ prog: 1 })); let prev = null, y = 7; const bass = {};
        for (let i = 0; i < 300; i++) { y = (y * 1103515245 + 12345) % 2147483648; const c = pads[y % 15], n = HM.voiceChord(c, v, prev, { centre: 5 }), keep = { rootless: 0, stab: 0 }[v] ?? ({ piano: 2, wide: 2 }[v] || 1), rh = n.slice(keep);
          worst = Math.max(worst, Math.abs(rh.reduce((a, b) => a + b, 0) / rh.length - 5 - ({ piano: 5, wide: 9, stab: 9 }[v] || 0)));
          if (keep) { const k = c.root + ':' + c.bass; if (bass[k] != null && bass[k] !== n[0]) bassMoves++; bass[k] = n[0]; } prev = n; } }
      ok(worst <= 6.5 && !bassMoves, `chords stay in one register while you play (furthest ${worst.toFixed(1)} semitones from centre, bass octave changes: ${bassMoves})`); }
    // Smooth off: each pad plays exactly the same notes whatever was played before it (on by default since 2026-11-15: it picks the inversion)
    { const kx = HM.normalizeKx({ smooth: false, v: 2 }), pads = HM.chordPads({ root: 5, scale: 5 }, kx); let prev = null, y = 3, diff = 0; const seen = {};
      for (const [v] of HM.VOICINGS) for (let i = 0; i < 200; i++) { y = (y * 1103515245 + 12345) % 2147483648; const k = y % 16, n = HM.voiceChord(pads[k], v, prev, { lead: kx.smooth, centre: 5, keyRoot: 5 }).join(); if (seen[v + k] && seen[v + k] !== n) diff++; seen[v + k] = n; prev = n.split(',').map(Number); }
      ok(HM.normalizeKx({}).smooth === true && !diff, `with Smooth off a chord pad plays the same notes every time (${diff} differed)`); }
    // the bass is always the chord's root (or slash bass) in the same key-relative window, so F minor's chords never drop an octave
    { let bad = 0, n = 0; for (const [key, kr] of [[{ root: 5, scale: 5 }, 5], [{ root: 0, scale: 0 }, 0], [{ root: 9, scale: 5 }, 9]]) for (const colour of ['triad', 'seventh', 'rich']) for (const v of ['close', 'open', 'drop2', 'shell', 'piano', 'wide', 'quartal']) {
        const pads = HM.chordPads(key, HM.normalizeKx({ colour, v: 2 })); let prev = null;
        for (const c of pads.concat(pads.slice().reverse())) { const o = HM.voiceChord(c, v, prev, { centre: 5, keyRoot: kr }); prev = o; n++; const want = c.bass != null ? c.bass : c.root, lo = kr - 12 - 5;
          if (((o[0] - want) % 12 + 12) % 12 || o[0] < lo || o[0] >= lo + 12 || o[o.length - 1] - o[0] > 38) bad++; } }
      ok(!bad, `chord bass notes follow the root in one window under the key (${n} voicings, ${bad} off)`); }
    let x = 1; const rnd = () => (x = (x * 16807) % 2147483647) / 2147483647, hz = HM.humanize([0, 4, 7, 11], { strum: 30, dir: 'up', feel: .5 }, rnd, false);
    ok(hz.every((n, i) => !i || n.ms > hz[i - 1].ms) && hz[3].ms > 80 && hz[3].vel > hz[1].vel, 'an upward strum plays low to high, and the top note sings');
    // the engine: a strummed chord starts its notes over time; letting go early cancels notes not yet started
    const inst = new WebAssembly.Instance(wasm, {}), ex = inst.exports, host = new H.TFHost(ex, 48000, null), Q = M.demoProject();
    Object.assign(Q.pads[11], { voice: 'mono', mode: 'gate' }); host.msg({ t: 'project', P: Q });
    for (const [key, s] of kit) host.msg({ t: 'sample', key, data: s.data, frames: s.frames, ch: s.ch, sr: s.sr });
    const L = new Float32Array(128), R = new Float32Array(128), run = n => { for (let i = 0; i < n; i++) host.render(128, L, R); };
    host.msg({ t: 'hit', pad: 11, tag: 7, notes: [0, 3, 7, 10, 14].map((semi, i) => ({ semi, vel: .9, ms: i * 40 })) });
    run(1); const v0 = ex.tf_voices(); run(60); const v1 = ex.tf_voices();
    ok(v0 === 1 && v1 === 5, `a strummed chord on a mono pad starts one note, then all five (${v0} → ${v1})`);
    host.msg({ t: 'hit', pad: 11, tag: 8, notes: [0, 3, 7, 10, 14].map((semi, i) => ({ semi: semi + 2, vel: .9, ms: i * 60 })) }); run(2); host.msg({ t: 'rel', tag: 8, rel: .02 }); run(80);
    ok(ex.tf_voices() === 5, `letting go mid-strum releases what started and cancels the rest (${ex.tf_voices()} voices left, the first chord's)`);
  }
  console.log('loops, arpeggiator and the jungle kit');
  { const J = M.jungleProject(), jk = new Map(kit); const inst = new WebAssembly.Instance(wasm, {}), ex = inst.exports, host = new H.TFHost(ex, 48000, null);
    J.chans.forEach(c => { c.fx = []; }); host.msg({ t: 'project', P: J }); for (const [key, s] of jk) host.msg({ t: 'sample', key, data: s.data, frames: s.frames, ch: s.ch, sr: s.sr });
    const L = new Float32Array(128), R = new Float32Array(128), run = n => { let e = 0; for (let i = 0; i < n; i++) { host.render(128, L, R); for (const v of L) e += v * v; } return e / (n * 128); };
    host.msg({ t: 'hit', pad: 10, semi: 0, vel: .9, tag: 3 }); run(375); const early = run(375); run(375 * 10); const late = run(375);
    ok(ex.tf_voices() === 1 && Math.abs(10 * Math.log10(late / early)) < 3, `a looped Reese holds for 13 s from an 8 s sample at an even level (${(10 * Math.log10(late / early)).toFixed(1)} dB)`);
    host.msg({ t: 'rel', tag: 3, rel: .1 }); run(60); ok(ex.tf_voices() === 0, 'letting go of a looped note ends it');
    const fl = []; host.post = m => { if (m.fl) fl.push(...m.fl); };
    host.msg({ t: 'arp', pad: 21, tag: 9, notes: [0, 3, 7].map(semi => ({ semi, vel: .9 })), pat: 'up', rate: 24, oct: 2, gate: .5 }); run(Math.round(2 * 48000 / 128)); host.msg({ t: 'arpStop', tag: 9 });
    const steps = fl.filter(x => x === 21).length; ok(steps >= 22 && steps <= 24, `the arpeggiator plays 1/16 steps at 174 BPM while stopped (${steps} in 2 s)`);
    run(20); const n0 = fl.filter(x => x === 21).length; run(200); ok(fl.filter(x => x === 21).length === n0, 'stopping the arpeggiator stops its steps');
    const r = await H.tfRenderOffline(wasm, M.jungleProject(), jk, { order: [{ scene: 0, reps: 1 }, { scene: 1, reps: 1 }], tail: 2 }), st = stats(r.L, r.R);
    ok(st.bad === 0 && st.pk <= 1 && st.rms > .03, `the Liquid jungle starter renders cleanly (peak ${(20 * Math.log10(st.pk)).toFixed(1)} dBFS)`);
  }
  console.log('synth');
  { const mk = (patch, pad = {}) => { const inst = new WebAssembly.Instance(wasm, {}), ex = inst.exports, host = new H.TFHost(ex, 48000, null), Q = M.demoProject();
      Q.chans.forEach(c => { c.fx = []; }); Object.assign(Q.pads[20], { src: 'synth', syn: patch, mode: 'gate', voice: 'poly', poly: 8, glide: 0 }, pad); host.msg({ t: 'project', P: Q });
      const L = new Float32Array(128), R = new Float32Array(128), run = (n, f) => { let e = 0, bad = 0, pk = 0; const blocks = []; for (let i = 0; i < n; i++) { host.render(128, L, R); let b = 0; for (let j = 0; j < 128; j++) { const v = L[j]; if (!(v === v)) bad++; b += v * v; pk = Math.max(pk, Math.abs(v)); } e += b; blocks.push(b); } return { e: e / (n * 128), bad, pk, blocks }; };
      return { ex, host, run, Q }; };
    { // the sub oscillator: in the same octave as osc 1, one under, or two under
      const hz = oct => { const { host } = mk(SP.synPatch({ n: 't', p: { o1l: 0, sbl: 1, sbo: oct, sbw: 'Sine', flt: 'Off', dri: 0, aa: .001, as: 1 } })); host.msg({ t: 'hit', pad: 20, semi: 0, vel: .8, tag: 3 });
        const L = new Float32Array(128), R = new Float32Array(128), x = []; for (let i = 0; i < 600; i++) { host.render(128, L, R); if (i > 150) x.push(...L); }
        let z = [], i0 = -1; for (let i = 1; i < x.length; i++) if (x[i - 1] < 0 && x[i] >= 0) z.push(i - x[i] / (x[i] - x[i - 1])); return 48000 * (z.length - 1) / (z[z.length - 1] - z[0]); };
      const f0 = hz('0 oct'), f1 = hz('−1 oct'), f2 = hz('−2 oct');
      ok(Math.abs(f0 / f1 - 2) < .01 && Math.abs(f1 / f2 - 2) < .01, `sub oscillator octaves: 0 → ${f0.toFixed(1)} Hz, −1 → ${f1.toFixed(1)} Hz, −2 → ${f2.toFixed(1)} Hz`); }
    // parameter maps: the engine and the app agree on every parameter
    { const { ex } = mk(SP.synPatch()); let worst = 0; for (const p of H.TFSYN) if (p.k !== 'opt') for (const n of [0, .13, .5, .77, 1]) { const a = ex.tf_syn_map(p.i, n), b = p.k === 'db' ? Math.pow(10, H.tfSynPhys(p, n) / 20) : H.tfSynPhys(p, n); worst = Math.max(worst, Math.abs(a - b) / Math.max(1, Math.abs(b))); }
      ok(worst < 2e-3, `engine and app read all ${H.TFSYN.length} synth parameters the same way (worst ${worst.toExponential(1)})`); }
    // start phase: Osc 1 at 90° starts a sine at its peak, at 0° at zero; Random 0 repeats exactly, Random 100% doesn't
    { const first = (p, n = 2) => { const out = [], s = mk(SP.synPatch({ p: Object.assign({ o1w: 'Sine', o2l: 0, flt: 'Off', dri: 0, aa: .001, as: 1, ar: .001, uni: 1 }, p) })), L = new Float32Array(128), R = new Float32Array(128);
          for (let k = 0; k < n; k++) { s.host.msg({ t: 'hit', pad: 20, semi: 0, vel: 1, tag: 3 + k }); s.host.render(128, L, R); const i = L.findIndex(x => x !== 0); out.push(L.slice(i, i + 64));
            s.ex.tf_release_all(.001); for (let b = 0; b < 40; b++) s.host.render(128, L, R); } return out; };
      const at0 = first({ o1h: 0 })[0], at90 = first({ o1h: 90 })[0], rnd = first({ rph: 1 }, 3).slice(1), fix = first({ rph: 0 }, 3).slice(1);   // (the first note after load meets settling smoothers)
      const same = (a, b) => a.every((x, i) => Math.abs(x - b[i]) < 1e-7);
      ok(Math.abs(at0[10]) < Math.abs(at90[10]) * .3 && same(fix[0], fix[1]) && !same(rnd[0], rnd[1]) && SP.normalizeSyn({ p: { ret: 'Off' } }).p.rph === 1,
        `oscillator start phase and Random work, and old Retrig Off patches become Random 100% (sample 10 at 0°: ${at0[10].toFixed(4)}, at 90°: ${at90[10].toFixed(4)}; fixed repeats ${same(fix[0], fix[1])}, random differs ${!same(rnd[0], rnd[1])})`); }
    // every preset plays cleanly and lets go
    { let bad = 0, silent = [], stuck = []; for (const pr of [SP.SYN_INIT, ...SP.SYN_PRESETS]) { const s = mk(SP.synPatch(pr), { voice: pr.voice || 'poly', glide: pr.glide || 0 });
        [0, 4, 7].forEach((semi, i) => s.host.msg({ t: 'hit', pad: 20, semi, vel: .85, tag: 10 + i })); const a = s.run(375); [0, 1, 2].forEach(i => s.host.msg({ t: 'rel', tag: 10 + i, rel: .1 })); s.run(375 * 4);
        bad += a.bad; if (a.e < 1e-7) silent.push(pr.n); if (s.ex.tf_voices()) stuck.push(pr.n); }
      ok(!bad && !silent.length && !stuck.length, `all ${SP.SYN_PRESETS.length} presets play, stay finite and release (${silent.length ? 'silent: ' + silent.join(', ') : ''}${stuck.length ? ' stuck: ' + stuck.join(', ') : ''})`); }
    // sub split: a sine engine at C2 loses its fundamental with Split on, and keeps it for notes above "Split below"
    { const sine = SP.synPatch({ p: { o1w: 'Sine', o1o: -1, flt: 'Off', dri: 0, spl: .5 } }), a = mk(sine), off = mk(SP.synPatch({ p: { o1w: 'Sine', o1o: -1, flt: 'Off', dri: 0 } }));
      a.host.msg({ t: 'hit', pad: 20, semi: 0, vel: 1, tag: 1 }); off.host.msg({ t: 'hit', pad: 20, semi: 0, vel: 1, tag: 1 }); a.run(40); off.run(40); const ea = a.run(200).e, eo = off.run(200).e;
      const hi = mk(SP.synPatch({ p: { o1w: 'Sine', o1o: -1, flt: 'Off', dri: 0, spl: .5, spn: 40 } })); hi.host.msg({ t: 'hit', pad: 20, semi: 0, vel: 1, tag: 1 }); hi.run(40); const eh = hi.run(200).e;
      ok(10 * Math.log10(ea / eo) < -20 && Math.abs(10 * Math.log10(eh / eo)) < .5, `sub split removes the engine's fundamental (${(10 * Math.log10(ea / eo)).toFixed(1)} dB) and skips notes above "Split below" (${(10 * Math.log10(eh / eo)).toFixed(2)} dB)`); }
    // Map: LFO 1 on the cutoff makes the level move; without the route it's steady
    { const base = { o1w: 'Saw', flt: 'Ladder', cut: 400, res: .1, dri: 0, l1y: 'Free', l1r: 4 }, var_ = s => { s.host.msg({ t: 'hit', pad: 20, semi: 12, vel: 1, tag: 1 }); s.run(60); const b = s.run(375).blocks, k = []; for (let i = 0; i < b.length; i += 12) k.push(b.slice(i, i + 12).reduce((x, y) => x + y, 0)); const m = k.reduce((x, y) => x + y, 0) / k.length; return Math.sqrt(k.reduce((x, y) => x + (y - m) * (y - m), 0) / k.length) / m; };
      const withR = var_(mk(SP.synPatch({ p: base, mods: [{ s: 3, d: 'cut', a: .4, c: 0 }] }))), without = var_(mk(SP.synPatch({ p: base })));
      ok(withR > without * 5, `a mapped LFO moves the filter (level wobble ${withR.toFixed(2)} vs ${without.toFixed(2)} unmapped)`); }
    // voicing: mono and legato keep one voice; poly keeps up to its limit; a chord sounds whole on a mono pad
    { const v = (voice, n, chord) => { const s = mk(SP.synPatch(), { voice, poly: 4 }); if (chord) s.host.msg({ t: 'hit', pad: 20, tag: 1, notes: [0, 4, 7, 11, 14].map(semi => ({ semi, vel: .8, ms: 0 })) }); else for (let k = 0; k < n; k++) { s.host.msg({ t: 'hit', pad: 20, semi: k, vel: .8, tag: k + 1 }); s.run(4); } s.run(20); return s.ex.tf_voices(); };
      ok(v('mono', 3) === 1 && v('legato', 3) === 1 && v('poly', 6) === 4 && v('mono', 0, true) === 5, 'synth voicing: mono and legato hold one note, poly keeps its limit, chords sound whole'); }
    // processing: 16 notes of a 2-oscillator ladder patch with 3-voice unison, measured here
    { const s = mk(SP.synPatch({ p: { o2l: .7, uni: 3, spr: .5 } }), { poly: 16 }); for (let k = 0; k < 16; k++) s.host.msg({ t: 'hit', pad: 20, semi: k - 8, vel: .8, tag: k + 1 });
      s.run(20); const t0 = Date.now(); s.run(375 * 2); const ms = Date.now() - t0; console.log(`    16 synth notes (2 osc, ladder, 3× unison): ${(ms / 20).toFixed(1)}% of real time on this machine`); ok(ms < 2000, 'synth processing stays well within real time'); }
  }
  console.log('fm synth');
  { const mk = (p, pad = {}) => { const inst = new WebAssembly.Instance(wasm, {}), ex = inst.exports, host = new H.TFHost(ex, 48000, null), Q = M.demoProject();
      Q.chans.forEach(c => { c.fx = []; }); Object.assign(Q.pads[20], { src: 'synth', syn: p.eng ? p : SP.synPatch({ eng: 'fm', p: Object.assign({ flt: 'Off', dri: 0 }, p) }), mode: 'gate', voice: 'poly', poly: 16, glide: 0 }, pad); host.msg({ t: 'project', P: Q });
      const L = new Float32Array(128), R = new Float32Array(128), run = n => { let e = 0, bad = 0, zc = 0, d = 0, last = 0; for (let i = 0; i < n; i++) { host.render(128, L, R); for (let j = 0; j < 128; j++) { const v = L[j]; if (!(v === v)) bad++; e += v * v; d += (v - last) * (v - last); if ((v > 0) !== (last > 0)) zc++; last = v; } } return { e: e / (n * 128), bad, zc, bright: d / Math.max(e, 1e-12) }; };
      return { ex, host, run }; };
    const hit = (s, semi = 0) => { s.host.msg({ t: 'hit', pad: 20, semi, vel: .9, tag: 1 }); s.run(20); };
    { let bad = 0, silent = [], stuck = []; for (const pr of [SP.SYN_FM_INIT, ...SP.FM_PRESETS]) { const s = mk(SP.synPatch(pr), { voice: pr.voice || 'poly', glide: pr.glide || 0 });
        [0, 4, 7].forEach((semi, i) => s.host.msg({ t: 'hit', pad: 20, semi, vel: .85, tag: 10 + i })); const a = s.run(375); [0, 1, 2].forEach(i => s.host.msg({ t: 'rel', tag: 10 + i, rel: .1 })); s.run(375 * 6);
        bad += a.bad; if (a.e < 1e-7) silent.push(pr.n); if (s.ex.tf_voices()) stuck.push(pr.n); }
      ok(!bad && !silent.length && !stuck.length, `all ${SP.FM_PRESETS.length} FM presets play, stay finite and release (${silent.length ? 'silent: ' + silent.join(', ') : ''}${stuck.length ? ' stuck: ' + stuck.join(', ') : ''})`); }
    { const a = mk({ f1c: 1 }), b = mk({ f1c: 2 }), c = mk({ f1c: 1, f1f: .5 }); hit(a); hit(b); hit(c); const za = a.run(375).zc, zb = b.run(375).zc, zcc = c.run(375).zc;
      ok(Math.abs(zb / za - 2) < .03 && Math.abs(zcc / za - 1.5) < .03, `operator ratios set the pitch (×2 → ${(zb / za).toFixed(2)}, ×1.5 → ${(zcc / za).toFixed(2)})`); }
    { const plain = mk({ alg: 'Stack' }), fmd = mk({ alg: 'Stack', f2l: .7 }), add = mk({ alg: 'Additive', f2l: .7, f2c: 1 }); hit(plain); hit(fmd); hit(add); const p0 = plain.run(200), p1 = fmd.run(200), p2 = add.run(200);
      ok(p1.bright > p0.bright * 3 && p2.e > p0.e * 1.5 && p2.bright < p0.bright * 1.5, `algorithms route operators: a modulator brightens (×${(p1.bright / p0.bright).toFixed(1)}), an extra carrier just adds level (×${(p2.e / p0.e).toFixed(1)})`); }
    { const base = { alg: 'Stack', f2l: .6, f2c: 2 }, out = {}; for (const m of H.TF_OPMODES) { const s = mk(Object.assign({}, base, { f1m: m, f1t: .7 })); hit(s); out[m] = s.run(200); }
      const distinct = H.TF_OPMODES.every((m, i) => H.TF_OPMODES.every((n, j) => i >= j || Math.abs(out[m].bright / out[n].bright - 1) > .05 || Math.abs(out[m].e / out[n].e - 1) > .05));
      ok(distinct && H.TF_OPMODES.every(m => out[m].e > 1e-6 && !out[m].bad), 'every operator mode (FM, Ring, Filter, Filter FM, Fold) sounds and sounds different'); }
    { const s = mk({ alg: 'Stack', f2l: .6, f3l: .6, f4l: .6, ffb: .4, f2m: 'Fold', f3m: 'Filter FM' }); for (let k = 0; k < 16; k++) s.host.msg({ t: 'hit', pad: 20, semi: k - 8, vel: .8, tag: k + 1 });
      s.run(20); const t0 = Date.now(); s.run(375 * 2); const ms = Date.now() - t0; console.log(`    16 FM notes (4 operators, fold, filter FM, feedback): ${(ms / 20).toFixed(1)}% of real time on this machine`); ok(ms < 2000, 'FM processing stays well within real time'); }
  }
  console.log('wavetable synth');
  { const prep = {}, tab = k => prep[k] || (prep[k] = (() => { const { raw, F } = WT.tfWtFactoryRaw(k.slice(2)); return WT.tfWtPrepare(raw, F); })());
    const mk = (patch, pad = {}) => { const inst = new WebAssembly.Instance(wasm, {}), ex = inst.exports, host = new H.TFHost(ex, 48000, null), Q = M.demoProject();
      Q.chans.forEach(c => { c.fx = []; }); Object.assign(Q.pads[20], { src: 'synth', syn: patch, mode: 'gate', voice: 'poly', poly: 16, glide: 0 }, pad); host.msg({ t: 'project', P: Q });
      for (const k of new Set([patch.wt.a, patch.wt.b])) { const t = tab(k); host.msg({ t: 'wtable', key: k, F: t.F, lv: t.lv, fund: t.fund }); }
      const L = new Float32Array(128), R = new Float32Array(128), run = n => { let e = 0, bad = 0, zc = 0, d = 0, last = 0; for (let i = 0; i < n; i++) { host.render(128, L, R); for (let j = 0; j < 128; j++) { const v = L[j]; if (!(v === v)) bad++; e += v * v; d += (v - last) * (v - last); if ((v > 0) !== (last > 0)) zc++; last = v; } } return { e: e / (n * 128), bad, zc, bright: d / Math.max(e, 1e-12) }; };
      return { ex, host, run }; };
    const pt = (p, wt = { a: 'w:Basic Shapes' }) => SP.synPatch({ eng: 'wt', p: Object.assign({ flt: 'Off', dri: 0 }, p), wt }), hit = s => { s.host.msg({ t: 'hit', pad: 20, semi: 0, vel: .9, tag: 1 }); s.run(20); };
    { let bad = 0, silent = [], stuck = []; for (const pr of [SP.SYN_WT_INIT, ...SP.WT_PRESETS]) { const s = mk(SP.synPatch(pr), { voice: pr.voice || 'poly', glide: pr.glide || 0 });
        [0, 4, 7].forEach((semi, i) => s.host.msg({ t: 'hit', pad: 20, semi, vel: .85, tag: 10 + i })); const a = s.run(375 * 2); [0, 1, 2].forEach(i => s.host.msg({ t: 'rel', tag: 10 + i, rel: .1 })); s.run(375 * 8);
        bad += a.bad; if (a.e < 1e-7) silent.push(pr.n); if (s.ex.tf_voices()) stuck.push(pr.n); }
      ok(!bad && !silent.length && !stuck.length, `all ${SP.WT_PRESETS.length} wavetable presets play, stay finite and release (${silent.length ? 'silent: ' + silent.join(', ') : ''}${stuck.length ? ' stuck: ' + stuck.join(', ') : ''})`); }
    { const a = mk(pt({ wap: 0 })), b = mk(pt({ wap: .66 })), c = mk(pt({ wap: .66, wah: 'Remove' })); hit(a); hit(b); hit(c); const ra = a.run(200), rb = b.run(200), rc = c.run(200);
      ok(rb.bright > ra.bright * 20 && Math.abs(rc.zc / rb.zc - 2) < 1.2 && rc.zc > rb.zc * 1.8, `position morphs the table (sine → saw, ×${(rb.bright / ra.bright).toFixed(0)} brighter); Remove fundamental takes out the lowest harmonic (zero crossings ×${(rc.zc / rb.zc).toFixed(2)})`); }
    { const out = {}; for (const w of H.TF_WARPS) { const s = mk(pt({ wap: .25, waw: w, wax: .7, wbl: .5, wbo: 1, wbp: .66 }, { a: 'w:Basic Shapes', b: 'w:Basic Shapes' })); hit(s); out[w] = s.run(150); }
      const changed = H.TF_WARPS.filter(w => w !== 'Off' && Math.abs(out[w].bright / out.Off.bright - 1) > .02 || Math.abs(out[w].e / out.Off.e - 1) > .02);
      ok(changed.length === H.TF_WARPS.length - 1 && H.TF_WARPS.every(w => !out[w].bad), `every warp changes the sound (${changed.length}/${H.TF_WARPS.length - 1})`); }
    { // a wavetable WAV with a 'clm ' frame-size chunk, and a table made from a plain sound
      const F = 8, N = 256, n = F * N, b = new ArrayBuffer(44 + 16 + n * 4), v = new DataView(b), ws = (o, t) => { for (let i = 0; i < t.length; i++) v.setUint8(o + i, t.charCodeAt(i)); };
      ws(0, 'RIFF'); v.setUint32(4, b.byteLength - 8, true); ws(8, 'WAVE'); ws(12, 'fmt '); v.setUint32(16, 16, true); v.setUint16(20, 3, true); v.setUint16(22, 1, true); v.setUint32(24, 48000, true); v.setUint32(28, 192000, true); v.setUint16(32, 4, true); v.setUint16(34, 32, true);
      ws(36, 'clm '); v.setUint32(40, 8, true); ws(44, '<!>256  '); ws(52, 'data'); v.setUint32(56, n * 4, true); for (let i = 0; i < n; i++) v.setFloat32(60 + i * 4, Math.sin(2 * Math.PI * (i % N) / N * (1 + Math.floor(i / N))), true);
      const r = WT.wtParseWav(b), t = WT.wtFromFrames(r.data, r.frameSize), sr = 48000, mono = new Float32Array(sr); for (let i = 0; i < sr; i++) mono[i] = ((i * 220 / sr) % 1) * 2 - 1;
      const fs2 = WT.wtFromSample(mono, sr), p8 = WT.tfWtPrepare(t.raw, t.F), sp = WT.wtSpectrum ? null : null;
      ok(r.frameSize === 256 && t.F === 8 && Math.abs(fs2.hz - 220) < 3 && p8.lv.length === WT.WT_LV, `wavetable import reads the frame size (${r.frameSize}, ${t.F} frames) and a plain sound becomes a table at its pitch (${fs2.hz.toFixed(1)} Hz)`); }
    { const s = mk(pt({ wap: .5, wbl: .6, uni: 3, det: .3, waw: 'FM', wax: .3 }, { a: 'w:Growl', b: 'w:Basic Shapes' })); for (let k = 0; k < 16; k++) s.host.msg({ t: 'hit', pad: 20, semi: k - 8, vel: .8, tag: k + 1 });
      s.run(20); const t0 = Date.now(); s.run(375 * 2); const ms = Date.now() - t0; console.log(`    16 wavetable notes (A + B, 3× unison, FM warp): ${(ms / 20).toFixed(1)}% of real time on this machine`); ok(ms < 2000, 'wavetable processing stays well within real time'); }
  }
  console.log('granular synth');
  { const mk = (patch, src) => { const inst = new WebAssembly.Instance(wasm, {}), ex = inst.exports, host = new H.TFHost(ex, 48000, null), Q = M.demoProject();
      Q.chans.forEach(c => { c.fx = []; }); Object.assign(Q.pads[20], { src: 'synth', syn: patch, mode: 'gate', voice: 'poly', poly: 16, glide: 0 }); host.msg({ t: 'project', P: Q });
      if (src) { const k = src.slice(2), b = M.ALL_BUILTINS.find(x => x[0] === k), sm = M.buildKitSample(k, b[1]); host.msg({ t: 'sample', key: src, data: sm.data, frames: sm.frames, ch: sm.ch, sr: sm.sr }); }
      const L = new Float32Array(128), R = new Float32Array(128), run = n => { let e = 0, bad = 0, side = 0; for (let i = 0; i < n; i++) { host.render(128, L, R); for (let j = 0; j < 128; j++) { if (!(L[j] === L[j])) bad++; e += L[j] * L[j]; side += (L[j] - R[j]) * (L[j] - R[j]); } } return { e: e / (n * 128), bad, side: side / (n * 128) }; };
      return { ex, host, run }; };
    { let bad = 0, silent = [], stuck = []; for (const pr of [SP.SYN_GR_INIT, ...SP.GR_PRESETS]) { const pt = SP.synPatch(pr), s = mk(pt, pt.gr.src);
        [0, 4, 7].forEach((semi, i) => s.host.msg({ t: 'hit', pad: 20, semi, vel: .85, tag: 10 + i })); const a = s.run(375 * 3); [0, 1, 2].forEach(i => s.host.msg({ t: 'rel', tag: 10 + i, rel: .1 })); s.run(375 * 8);
        bad += a.bad; if (a.e < 1e-7) silent.push(pr.n); if (s.ex.tf_voices()) stuck.push(pr.n); }
      ok(!bad && !silent.length && !stuck.length, `all ${SP.GR_PRESETS.length} granular presets play, stay finite and release (${silent.length ? 'silent: ' + silent.join(', ') : ''}${stuck.length ? ' stuck: ' + stuck.join(', ') : ''})`); }
    { const none = mk(SP.synPatch({ eng: 'gr', p: { flt: 'Off' } }), null); none.host.msg({ t: 'hit', pad: 20, semi: 0, vel: .9, tag: 1 }); const z = none.run(200).e;
      const mono = mk(SP.synPatch({ eng: 'gr', gr: { src: 'b:jvox' }, p: { flt: 'Off', gst: 0 } }), 'b:jvox'), wide = mk(SP.synPatch({ eng: 'gr', gr: { src: 'b:jvox' }, p: { flt: 'Off', gst: 1 } }), 'b:jvox');
      for (const s of [mono, wide]) s.host.msg({ t: 'hit', pad: 20, semi: 0, vel: .9, tag: 1 }); const m = mono.run(300), w = wide.run(300);
      ok(z === 0 && m.e > 1e-5 && w.side > m.side * 20, `granular: silent until it has a source, Stereo spreads the grains (side ${w.side.toExponential(1)} vs ${m.side.toExponential(1)})`); }
    { const s = mk(SP.synPatch({ eng: 'gr', gr: { src: 'b:jstrings' }, p: { flt: 'Off', gsz: .2, gde: 60, gsp: .4, gst: .9 } }), 'b:jstrings'); for (let k = 0; k < 16; k++) s.host.msg({ t: 'hit', pad: 20, semi: k - 8, vel: .8, tag: k + 1 });
      s.run(20); const t0 = Date.now(); s.run(375 * 2); const ms = Date.now() - t0; console.log(`    16 granular notes (60 grains/s, 200 ms grains, up to the shared ceiling): ${(ms / 20).toFixed(1)}% of real time on this machine`); ok(ms < 2000, 'granular processing stays well within real time'); }
  }
  console.log('sub synth');
  { const mk = (p, pad = {}) => { const inst = new WebAssembly.Instance(wasm, {}), ex = inst.exports, host = new H.TFHost(ex, 48000, null), Q = M.demoProject();
      Q.chans.forEach(c => { c.fx = []; }); Object.assign(Q.pads[20], { src: 'synth', syn: p.eng ? p : SP.synPatch({ eng: 'sub', p: Object.assign({ flt: 'Off' }, p) }), mode: 'gate', voice: 'mono', poly: 8, glide: 0 }, pad); host.msg({ t: 'project', P: Q });
      const L = new Float32Array(128), R = new Float32Array(128), run = n => { const o = { e: 0, bad: 0, side: 0, pk: 0, x: [] }; for (let i = 0; i < n; i++) { host.render(128, L, R); for (let j = 0; j < 128; j++) { if (!(L[j] === L[j])) o.bad++; o.e += L[j] * L[j]; o.side += (L[j] - R[j]) ** 2; o.pk = Math.max(o.pk, Math.abs(L[j])); o.x.push(L[j]); } } return o; };
      return { ex, host, run, Q }; };
    const hit = (s, semi = 0) => { s.host.msg({ t: 'hit', pad: 20, semi, vel: 1, tag: 1 }); s.run(20); };
    // the amplitude at one frequency (a single DFT bin over a whole number of cycles)
    const amp = (x, f) => { const n = Math.floor(Math.floor(x.length * f / 48000) * 48000 / f); let re = 0, im = 0; for (let i = 0; i < n; i++) { const w = 2 * Math.PI * f * i / 48000; re += x[i] * Math.cos(w); im += x[i] * Math.sin(w); } return 2 * Math.hypot(re, im) / n; };
    { let bad = 0, silent = [], stuck = []; for (const pr of [SP.SYN_SU_INIT, ...SP.SU_PRESETS]) { const s = mk(SP.synPatch(pr), { voice: pr.voice || 'mono', glide: pr.glide || 0 });
        s.host.msg({ t: 'hit', pad: 20, semi: 0, vel: .9, tag: 7 }); const a = s.run(375); s.host.msg({ t: 'rel', tag: 7, rel: .1 }); s.run(375 * 8);
        bad += a.bad; if (a.e < 1e-7) silent.push(pr.n); if (s.ex.tf_voices()) stuck.push(pr.n); }
      ok(!bad && !silent.length && !stuck.length, `all ${SP.SU_PRESETS.length} sub presets play, stay finite and release (${silent.length ? 'silent: ' + silent.join(', ') : ''}${stuck.length ? ' stuck: ' + stuck.join(', ') : ''})`); }
    { const f1 = 130.8128, pure = mk({ suo: 0 }), harm = mk({ suo: 0, sh2: 1, sh3: 1 }), drv = mk({ suo: 0, sh2: .5, sdr: .8, sdm: 'Hard', sxo: 400 }); hit(pure); hit(harm); hit(drv);
      const xp = pure.run(375).x, xh = harm.run(375).x, xd = drv.run(375).x, h2p = amp(xp, f1 * 2) / amp(xp, f1), h2h = amp(xh, f1 * 2) / amp(xh, f1), h3h = amp(xh, f1 * 3) / amp(xh, f1);
      const fd = amp(xd, f1) / amp(xp, f1);
      ok(h2p < .005 && h2h > .3 && h3h > .3 && Math.abs(20 * Math.log10(fd)) < 1.5, `sub: pure fundamental (2nd ${(h2p * 100).toFixed(2)}%), harmonics add up top (2nd ${(h2h * 100).toFixed(0)}%, 3rd ${(h3h * 100).toFixed(0)}%), heavy drive leaves the fundamental's level alone (${(20 * Math.log10(fd)).toFixed(2)} dB)`); }
    { const a = mk({ spa: 24, spt: .05 }), b = mk({}); hit(a); hit(b); const zc = x => { let z = 0; for (let i = 1; i < x.length; i++) if ((x[i] > 0) !== (x[i - 1] > 0)) z++; return z; };
      const early = mk({ spa: 24, spt: .05 }); early.host.msg({ t: 'hit', pad: 20, semi: 24, vel: 1, tag: 1 }); const e0 = zc(early.run(8).x), b0 = mk({}); b0.host.msg({ t: 'hit', pad: 20, semi: 24, vel: 1, tag: 1 }); const e1 = zc(b0.run(8).x);
      const late = zc(a.run(375).x) / zc(b.run(375).x);
      ok(e0 > e1 * 1.8 && Math.abs(late - 1) < .03, `808 drop: starts high (${e0} vs ${e1} crossings in the first 21 ms) and lands on the note (${late.toFixed(3)})`); }
    { const m = mk({ sh2: .6, sh3: .6, sdr: .4 }), w = mk({ sh2: .6, sh3: .6, sdr: .4, shw: 1 }); hit(m); hit(w); const om = m.run(200), ow = w.run(200);
      ok(om.side < 1e-9 && ow.side > ow.e * 1e-3, `width spreads only the harmonics (mono ${om.side.toExponential(1)}, wide ${(ow.side / ow.e).toExponential(1)} of the level)`); }
    // Follow: pad 21 follows pads 20 and 22; a chord on 20 gives the follower its lowest note; frozen sources still drive it
    { const inst = new WebAssembly.Instance(wasm, {}), ex = inst.exports, host = new H.TFHost(ex, 48000, null), Q = M.demoProject(); Q.chans.forEach(c => { c.fx = []; });
      const sub = SP.synPatch(SP.SU_PRESETS[0]); Object.assign(Q.pads[20], { src: 'synth', syn: SP.synPatch(), mode: 'gate', voice: 'poly' }); Object.assign(Q.pads[22], { src: 'synth', syn: SP.synPatch(), mode: 'gate', voice: 'poly' });
      Object.assign(Q.pads[21], { src: 'synth', syn: sub, mode: 'gate', voice: 'mono', follow: [20, 22] }); host.msg({ t: 'project', P: Q });
      const L = new Float32Array(128), R = new Float32Array(128); host.msg({ t: 'hit', pad: 20, tag: 3, notes: [7, 0, 4].map(semi => ({ semi, vel: .8, ms: 0 })) }); host.render(128, L, R);
      const v1 = ex.tf_voices(); host.msg({ t: 'hit', pad: 22, semi: 5, vel: .8, tag: 4 }); for (let k = 0; k < 4; k++) host.render(128, L, R); const v2 = ex.tf_voices();
      ok(v1 === 4 && v2 === 5, `Follow: a sub follows several pads, one note at a time (voices ${v1} after a 3-note chord, ${v2} after a note on the second pad)`); }
    { const s = mk(SP.synPatch(SP.SU_PRESETS[3]), { voice: 'poly', poly: 16 }); for (let k = 0; k < 16; k++) s.host.msg({ t: 'hit', pad: 20, semi: k - 8, vel: .8, tag: k + 1 });
      s.run(20); const t0 = Date.now(); s.run(375 * 2); const ms = Date.now() - t0; console.log(`    16 sub notes (harmonics, hard drive, width): ${(ms / 20).toFixed(1)}% of real time on this machine`); ok(ms < 2000, 'sub processing stays well within real time'); }
  }
  console.log('fx synth');
  { const mk = (pr) => { const ex = new WebAssembly.Instance(wasm, {}).exports, host = new H.TFHost(ex, 48000, null), Q = M.demoProject(); Q.chans.forEach(c => { c.fx = []; });
      Object.assign(Q.pads[20], { src: 'synth', syn: SP.synPatch(pr), mode: 'gate', voice: 'poly' }); host.msg({ t: 'project', P: Q }); if (pr.gr && pr.gr.src) { const k = pr.gr.src.slice(2), b = M.ALL_BUILTINS.find(x => x[0] === k), sm = M.buildKitSample(k, b[1]); host.msg({ t: 'sample', key: pr.gr.src, data: sm.data, frames: sm.frames, ch: sm.ch, sr: sm.sr }); } const L = new Float32Array(128), R = new Float32Array(128);
      const run = n => { const o = { e: 0, bad: 0, x: [] }; for (let i = 0; i < n; i++) { host.render(128, L, R); for (let j = 0; j < 128; j++) { if (!(L[j] === L[j])) o.bad++; o.e += L[j] * L[j]; o.x.push(L[j]); } } return o; }; return { ex, host, run }; };
    { let bad = 0, silent = [], stuck = []; for (const pr of [SP.SYN_FX_INIT, ...SP.SFX_PRESETS]) { const s = mk(pr); s.host.msg({ t: 'hit', pad: 20, semi: 0, vel: .9, tag: 3 }); const a = s.run(375 * 2); s.host.msg({ t: 'rel', tag: 3, rel: .1 }); s.run(375 * 8);
        bad += a.bad; if (a.e < 1e-6) silent.push(pr.n); if (s.ex.tf_voices()) stuck.push(pr.n); }
      ok(!bad && !silent.length && !stuck.length, `all ${SP.SFX_PRESETS.length} FX presets play, stay finite and let go (${silent.length ? 'silent: ' + silent.join(', ') : ''}${stuck.length ? ' stuck: ' + stuck.join(', ') : ''})`); }
    { const LB = require('../tools/instruments/lib.cjs'), s = mk({ n: 't', eng: 'sfx', p: { xnl: 0, xol: 1, xwv: 'Sine', xsz: 0, xsm: 'Free', xst: 1, xpf: 0, xpt: 24 } }); s.host.msg({ t: 'hit', pad: 20, semi: 0, vel: 1, tag: 1 });
      const zc = x => { let z = 0; for (let i = 1; i < x.length; i++) if ((x[i] > 0) !== (x[i - 1] > 0)) z++; return z / 2 / (x.length / 48000); }, a = s.run(375 * 2).x, mid = s.run(375).x, f0 = 130.81, f1 = zc(mid);
      ok(Math.abs(12 * Math.log2(f1 / f0) - 24) < .7, `a sweep rises by its amount and holds (${(12 * Math.log2(f1 / f0)).toFixed(1)} st after 1 s)`); }
    { // one-shot: a short tap still plays the whole sweep; held: letting go ends it
      const rms = x => Math.sqrt(x.reduce((q, y) => q + y * y, 0) / x.length), tap = pl => { const s = mk({ n: 't', eng: 'sfx', p: { xnl: .8, xsm: 'Free', xst: 1.5, xpl: pl, xtt: .05 } });
        s.host.msg({ t: 'hit', pad: 20, semi: 0, vel: .9, tag: 1 }); s.run(19); s.host.msg({ t: 'rel', tag: 1, rel: .05 }); s.run(375); return rms(s.run(19).x); };
      const one = tap('One-shot'), held = tap('Held'); ok(one > 1e-3 && held < 1e-5, `one-shot plays its whole sweep on a tap; held stops when let go (${one.toExponential(1)} vs ${held.toExponential(1)} at 1 s)`); }
    { // a hit at the end lands when the sweep finishes; the space rings on after the voice and then stops
      const s = mk({ n: 't', eng: 'sfx', p: { xnl: 0, xhl: 1, xht: 'Crack', xhd: .2, xhw: 'End', xsm: 'Free', xst: 1, xpl: 'One-shot', xsp: .6 } }); s.host.msg({ t: 'hit', pad: 20, semi: 0, vel: .9, tag: 1 });
      const pre = s.run(360).x, at = s.run(30).x, ring = s.run(375).x, pk = x => x.reduce((q, y) => Math.max(q, Math.abs(y)), 0); s.run(375 * 12); const end = s.run(40).x;
      ok(pk(pre) < 1e-4 && pk(at) > .05 && pk(ring) > 1e-3 && pk(end) < 1e-6, `a hit at the end lands on time; its space rings, then stops (${pk(pre).toExponential(0)} / ${pk(at).toFixed(2)} / ${pk(ring).toExponential(0)} / ${pk(end).toExponential(0)})`); }
  }
  { // envelope modes: Loop keeps a no-sustain envelope going while held; One-shot plays its decay out after a quick tap; Sync follows the tempo
    const mk = (p, bpm = 120) => { const ex = new WebAssembly.Instance(wasm, {}).exports, host = new H.TFHost(ex, 48000, null), Q = M.demoProject(); Q.chans.forEach(c => { c.fx = []; }); Q.bpm = bpm;
      const pr = Object.assign({}, SP.SYN_INIT, { p: Object.assign({}, SP.SYN_INIT.p, { aa: .005, ad: .2, as: 0, ar: .02 }, p) });
      Object.assign(Q.pads[20], { src: 'synth', syn: SP.synPatch(pr), mode: 'gate', voice: 'poly', poly: 8 }); host.msg({ t: 'project', P: Q }); host.soft = false; return host; };
    const L = new Float32Array(128), R = new Float32Array(128), en = (h, s) => { let e = 0; for (let i = 0; i < s * 375; i++) { h.render(128, L, R); for (let j = 0; j < 128; j++) e += L[j] * L[j]; } return e / (s * 48000); };
    const n = mk({}), lp = mk({ am: 'Loop' }); for (const h of [n, lp]) h.msg({ t: 'hit', pad: 20, semi: 0, vel: 1, tag: 1 }); en(n, .8); en(lp, .8); const eN = en(n, .4), eL = en(lp, .4);
    const os = mk({ am: 'One-shot' }), nr = mk({}); for (const h of [os, nr]) { h.msg({ t: 'hit', pad: 20, semi: 0, vel: 1, tag: 1 }); en(h, .01); h.msg({ t: 'rel', tag: 1, rel: .02 }); } const eO = en(os, .15), eR = en(nr, .15);
    const sy = mk({ ay: 'Sync', ad: 1 }), sy2 = mk({ ay: 'Sync', ad: 1 }, 60); for (const h of [sy, sy2]) h.msg({ t: 'hit', pad: 20, semi: 0, vel: 1, tag: 1 }); en(sy, 1.2); en(sy2, 1.2); const eS = en(sy, .3), eS2 = en(sy2, .3);
    ok(eL > eN * 100 && eO > eR * 10 && eS2 > eS * 10, `envelope modes: Loop keeps going while held (×${(eL / Math.max(eN, 1e-12)).toExponential(0)}), One-shot plays its decay after a tap (×${(eO / Math.max(eR, 1e-12)).toFixed(0)}), Sync stretches with a slower tempo (×${(eS2 / Math.max(eS, 1e-12)).toFixed(0)})`); }
  { // Pitch (Voice tab) moves the whole voice: +12 is an octave up
    const f = pit => { const ex = new WebAssembly.Instance(wasm, {}).exports, host = new H.TFHost(ex, 48000, null), Q = M.demoProject(); Q.chans.forEach(c => { c.fx = []; });
      const pr = Object.assign({}, SP.SYN_INIT, { p: Object.assign({}, SP.SYN_INIT.p, { o1w: 'Sine', flt: 'Off', pit }) }); Object.assign(Q.pads[20], { src: 'synth', syn: SP.synPatch(pr), mode: 'gate', voice: 'poly', poly: 8 });
      host.msg({ t: 'project', P: Q }); host.soft = false; host.msg({ t: 'hit', pad: 20, semi: 0, vel: 1, tag: 1 }); const L = new Float32Array(128), R = new Float32Array(128); let zc = 0, pv = 0, n = 0; for (let i = 0; i < 600; i++) { host.render(128, L, R); if (i > 100) for (const x of L) { if (pv < 0 && x >= 0) zc++; pv = x; n++; } } return zc / (n / 48000); };
    const a = f(0), b = f(12), c = f(-24); ok(Math.abs(b / a - 2) < .03 && Math.abs(a / c - 4) < .15, `Pitch moves the voice: 0 → ${a.toFixed(1)} Hz, +12 → ${b.toFixed(1)} Hz, −24 → ${c.toFixed(1)} Hz`); }
  { // switches (wave, filter type) reach the engine at once, as their own names
    const mk = () => { const ex = new WebAssembly.Instance(wasm, {}).exports, host = new H.TFHost(ex, 48000, null), Q = M.demoProject(); Q.chans.forEach(c => { c.fx = []; });
      Object.assign(Q.pads[20], { src: 'synth', syn: SP.synPatch(SP.SYN_INIT), mode: 'gate', voice: 'poly', poly: 8 }); host.msg({ t: 'project', P: Q }); host.soft = false; return host; };
    const play = host => { host.msg({ t: 'hit', pad: 20, semi: 0, vel: 1, tag: 1 }); const L = new Float32Array(128), R = new Float32Array(128), o = []; for (let i = 0; i < 100; i++) { host.render(128, L, R); o.push(...L); } return o; };
    const a = play(mk()), hb = mk(); hb.msg({ t: 'synp', pad: 20, id: 'o1w', v: 'Square' }); hb.msg({ t: 'synp', pad: 20, id: 'flt', v: 'Off' }); const b = play(hb);
    let d = 0, e = 0; for (let i = 0; i < a.length; i++) { d += (a[i] - b[i]) ** 2; e += a[i] ** 2; }
    ok(d / e > .1, `switches reach the engine when changed (wave and filter type changed the sound by ${(10 * Math.log10(d / e)).toFixed(0)} dB)`); }
  console.log('instruments');
  { const IN = require('../js/instruments.js');
    const mk = (pr, pad = {}) => { const inst = new WebAssembly.Instance(wasm, {}), ex = inst.exports, host = new H.TFHost(ex, 48000, null), Q = M.demoProject(); Q.chans.forEach(c => { c.fx = []; });
      const syn = SP.synPatch(pr); Object.assign(Q.pads[20], { src: 'synth', syn, mode: 'gate', voice: pr.voice || 'poly', poly: 8, glide: 0 }, pad);
      const smp = IN.insSample(syn.ins); host.msg({ t: 'ins', key: syn.ins, zones: IN.insZones(syn.ins) }); host.msg({ t: 'sample', key: syn.ins, data: smp.data, frames: smp.frames, ch: 1, sr: smp.sr }); host.msg({ t: 'project', P: Q });
      const L = new Float32Array(128), R = new Float32Array(128), run = n => { const o = { e: 0, bad: 0, x: [] }; for (let i = 0; i < n; i++) { host.render(128, L, R); for (let j = 0; j < 128; j++) { if (!(L[j] === L[j])) o.bad++; o.e += L[j] * L[j]; o.x.push(L[j]); } } return o; };
      return { ex, host, run }; };
    const P_ = id => SP.IN_OLD_PRESETS.find(p => p.ins === 'i:' + id);
    { let bad = 0, silent = [], stuck = []; for (const pr of SP.IN_OLD_PRESETS) { const s = mk(pr); s.host.msg({ t: 'hit', pad: 20, semi: 0, vel: .85, tag: 7 }); const a = s.run(300); s.host.msg({ t: 'rel', tag: 7, rel: .1 }); s.run(375 * 12);
        bad += a.bad; if (a.e < 1e-6) silent.push(pr.n); if (s.ex.tf_voices()) stuck.push(pr.n); }
      ok(!bad && !silent.length && !stuck.length, `all ${SP.IN_OLD_PRESETS.length} instruments play, stay finite and let go (${silent.length ? 'silent: ' + silent.join(', ') : ''}${stuck.length ? ' stuck: ' + stuck.join(', ') : ''})`); }
    { const LB = require('../tools/instruments/lib.cjs'), zc = x => LB.detectPitch(Float32Array.from(x), 48000, 60, 1000);
      const a = mk(P_('strmach')), b = mk(P_('strmach')); a.host.msg({ t: 'hit', pad: 20, semi: 0, vel: 1, tag: 1 }); b.host.msg({ t: 'hit', pad: 20, semi: 7, vel: 1, tag: 1 }); a.run(200); b.run(200);
      const fa = zc(a.run(375).x), fb = zc(b.run(375).x);
      ok(Math.abs(12 * Math.log2(fa / 130.81)) < .5 && Math.abs(12 * Math.log2(fb / fa) - 7) < .3, `zones play in tune: C3 at ${fa.toFixed(1)} Hz, a fifth up at ×${(fb / fa).toFixed(3)} (between zones)`); }
    { const st = mk(Object.assign({}, P_('strings'), { p: Object.assign({}, P_('strings').p, { iwd: 0 }) })); st.host.msg({ t: 'hit', pad: 20, semi: 0, vel: 1, tag: 1 }); st.run(375); const late = st.run(375 * 2).e / (375 * 2);
      const hp = mk(Object.assign({}, P_('house'), { p: Object.assign({}, P_('house').p, { as: 1 }) })); hp.host.msg({ t: 'hit', pad: 20, semi: 0, vel: 1, tag: 1 }); hp.run(375 * 2); const pLate = hp.run(375).e / 375;
      const oh = mk(P_('brassstab')); oh.host.msg({ t: 'hit', pad: 20, semi: 0, vel: 1, tag: 1 }); oh.run(375 * 2); const v = oh.ex.tf_voices();
      ok(late > 1e-4 && pLate > 1e-4 && v === 0, `loops hold a held note (strings ${(10 * Math.log10(late)).toFixed(0)} dB after 3 s, house piano with sustain ${(10 * Math.log10(pLate)).toFixed(0)} dB after 2 s); one-shots end on their own (brass stab voices after 2 s: ${v})`); }
    { const soft = mk(P_('grand')), loud = mk(P_('grand')); soft.host.msg({ t: 'hit', pad: 20, semi: 0, vel: .3, tag: 1 }); loud.host.msg({ t: 'hit', pad: 20, semi: 0, vel: 1, tag: 1 });
      const bright = x => { let d = 0, e = 0; for (let i = 1; i < x.length; i++) { d += (x[i] - x[i - 1]) ** 2; e += x[i] * x[i]; } return d / e; }, bs = bright(soft.run(100).x), bl = bright(loud.run(100).x);
      ok(bl > bs * 1.3, `velocity picks the layer and the tone: a hard grand note is brighter (×${(bl / bs).toFixed(2)})`); }
    { const n = Object.keys(require('../js/instdata.js').INST_DATA).length, kb = Object.values(require('../js/instdata.js').INST_DATA).reduce((a, d) => a + d.d.length, 0) / 1024;
      ok(n >= 21 && kb < 3000, `${n} instruments ship in ${(kb / 1024).toFixed(2)} MB`); }
  }
  console.log('drum synth');
  { let bad = 0, n = 0, lv = [], longest = 0; for (const mod in DR.DRUM_MODS) for (const type in DR.DRUM_MODS[mod].types) { const d = DR.drumDefault(mod, type, 3), r = DR.drumRender(d, { key: { root: 0 } }); n++;
      let pk = 0; for (let i = 0; i < r.L.length; i++) { if (!(r.L[i] === r.L[i]) || !(r.R[i] === r.R[i])) bad++; pk = Math.max(pk, Math.abs(r.L[i]), Math.abs(r.R[i])); } lv.push(20 * Math.log10(pk) - DR.DRUM_PEAK[DR.drumKind(d)]); longest = Math.max(longest, r.L.length / r.sr); }
    ok(!bad && lv.every(e => Math.abs(e) < .05) && longest <= 4.6, `all ${n} drum types render cleanly at their kind's level (kick ${DR.DRUM_PEAK.kick} dB … shaker ${DR.DRUM_PEAK.shaker} dB; longest ${longest.toFixed(1)} s)`); }
  { // every fitted type sits close to its measured reference (distance on log spectrograms: two settings of one classic snare are 6-10 apart)
    const P = require('../js/drumpresets.js').DRUM_PRESETS, ds = P.map(p => p[4]), worst = P.reduce((a, p) => p[4] > a[4] ? p : a, P[0]);
    ok(P.length >= 100 && Math.max(...ds) <= 10, `${P.length} drum types fitted to measured hits (median distance ${ds.slice().sort((a, b) => a - b)[ds.length >> 1].toFixed(1)}, worst ${worst[4]} for ${worst[2]} ${worst[1]})`); }
  { // machines: each classic box has its own kick and snare; machine kits use that box
    const missing = DR.DRUM_MACHINES.filter(mc => mc !== 'Yours').filter(mc => !DR.drumTypesFor('kick', mc).length || !DR.drumTypesFor('snare', mc).length), K = DR.drumKit('Analog Punch', 5);
    ok(!missing.length && K.pieces[0].d.mach === 'Punch' && K.pieces[1].d.mach === 'Punch', `every machine has kicks and snares (${DR.DRUM_MACHINES.map(mc => DR.DRUM_MACH_N[mc] + ' ' + Object.keys(DR.DRUM_MODS).reduce((a, m) => a + DR.drumTypesFor(m, mc).length, 0)).join(', ')}) and machine kits use their box`); }
  { // knobs: every knob at both ends renders cleanly and changes the sound
    let bad = 0, same = []; for (const mod in DR.DRUM_MODS) { const type = Object.keys(DR.DRUM_MODS[mod].types)[0], c = DR.drumRender(DR.drumDefault(mod, type, 3), {});
      for (const [id] of DR.DRUM_MODS[mod].knobs) for (const v of [0, 1]) { if (v === DR.knobDef(mod, id)) continue; const d = DR.drumDefault(mod, type, 3); d.k[id] = v; const r = DR.drumRender(d, {}); if (r.L.some(x => !isFinite(x))) bad++;
        if (r.L.length === c.L.length && r.L.every((x, i) => Math.abs(x - c.L[i]) < 1e-4) && r.R.every((x, i) => Math.abs(x - c.R[i]) < 1e-4)) same.push(mod + '.' + id + '=' + v); } }
    ok(!bad && !same.length, `every drum knob works at both ends${same.length ? ' (no change: ' + same.join(', ') + ')' : ''}`); }
  { // the edit pages: untouched (or all centred) is the drum exactly as before; every edit renders cleanly and changes the sound on some type
    const eq = (a, b) => a.L.length === b.L.length && a.L.every((x, i) => x === b.L[i]) && a.R.every((x, i) => x === b.R[i]);
    let same = 0, bad = 0, keyed = 0; const dead = [];
    for (const mod in DR.DRUM_EDIT) { const types = Object.keys(DR.DRUM_MODS[mod].types).filter(t => !DR.DRUM_MODS[mod].types[t].x), ids = DR.DRUM_EDIT[mod].flatMap(q => q[2].map(k => k[0]));
      for (const type of types) { const d = DR.drumDefault(mod, type, 3), c = DR.drumRender(d, {}), k0 = DR.drumKey(d, null, null), d2 = Object.assign({}, d, { e: Object.fromEntries(ids.map(id => [id, .5])) });
        if (!eq(c, DR.drumRender(d2, {}))) same++; if (DR.drumKey(d2, null, null) !== k0) keyed++; }
      for (const id of ids) { let moved = false; for (const type of types.slice(0, 12)) for (const v of [0, 1]) { const d = DR.drumDefault(mod, type, 3); d.e = { [id]: v }; const r = DR.drumRender(d, {});
          if (r.L.some(x => !isFinite(x)) || r.L.length < 32) bad++; if (!moved && !eq(r, DR.drumRender(DR.drumDefault(mod, type, 3), {}))) moved = true; } if (!moved) dead.push(mod + '.' + id); } }
    const d = DR.drumDefault('kick', Object.keys(DR.DRUM_MODS.kick.types)[0], 1); d.e = { dec: .8, nope: 1, drop: 'x' }; const n = DR.drumNormalize(JSON.parse(JSON.stringify(d))), s2 = DR.drumDefault('snare', Object.keys(DR.DRUM_MODS.snare.types)[0], 1);
    const hats = DR.drumDefault('hats', Object.keys(DR.DRUM_MODS.hats.types)[0], 1); hats.e = { dec: 1 }; const hn = DR.drumNormalize(hats);
    ok(!same && !keyed && !bad && !dead.length && n.e && n.e.dec === .8 && Object.keys(n.e).length === 1 && !s2.e && !hn.e, `drum edit pages: centred is the drum exactly as before on every kick, snare and perc (${same} differ, ${keyed} new keys), every edit renders cleanly and works${dead.length ? ' (no change: ' + dead.join(', ') + ')' : ''}, saved edits load back and stray ones are dropped`); }
  { const d = DR.drumDefault('kick', 'Boom Long', 1); d.key = 'Root'; const a = DR.drumHz(d, { key: { root: 7 } }), d2 = Object.assign({}, d, { key: 'Fifth' }), b = DR.drumHz(d2, { key: { root: 0 } });
    const m = x => ((Math.round(12 * Math.log2(x / 440) + 69) % 12) + 12) % 12; ok(m(a) === 7 && m(b) === 7, `tuned drums lock to the key (root G → ${a.toFixed(1)} Hz, fifth of C → ${b.toFixed(1)} Hz)`); }
  { const d = DR.drumDefault('snare', 'DnB Crack', 1); d.locks = ['tune', 'tone']; const v = DR.drumVariation(d, 12345); const moved = Object.keys(d.k).filter(id => Math.abs(v.k[id] - d.k[id]) > 1e-9);
    const a = DR.drumRender(d, {}), b = DR.drumRender(Object.assign({}, v, { k: d.k }), {});
    ok(!moved.includes('tune') && !moved.includes('tone') && moved.length >= 3 && v.vj > 0 && (a.L.length !== b.L.length || a.L.some((x, i) => Math.abs(x - b.L[i]) > 1e-3)), `More like this moves the unlocked knobs (${moved.join(', ')}), leaves locked ones alone and varies the voice itself`); }
  { const K = DR.drumKit('Jungle', 7), roles = K.pieces.map(p => p.d.mod + '/' + p.d.type); const again = DR.drumKit('Jungle', 7), same = JSON.stringify(K) === JSON.stringify(again);
    const bright = DR.drumRender(K.pieces[1].d, { kit: Object.assign({}, K.kit, { bright: 1 }) }), dark = DR.drumRender(K.pieces[1].d, { kit: Object.assign({}, K.kit, { bright: 0 }) });
    const hf = r => { let d = 0, e = 0; for (let i = 1; i < r.L.length; i++) { d += (r.L[i] - r.L[i - 1]) ** 2; e += r.L[i] ** 2; } return d / e; };
    const bad = DR.DRUM_VIBES.flatMap(V => V.slice(3, 12).map((t, i) => DR.DRUM_MODS[DR.KIT_ROLES[i][1]].types[t] ? null : V[0] + ':' + t)).filter(Boolean);
    ok(K.pieces.length === 9 && same && hf(bright) > hf(dark) * 1.2 && !bad.length, `a vibe builds a 9-piece kit (${roles.slice(0, 5).join(', ')}…), the same seed builds the same kit, Dark ↔ Bright works (×${(hf(bright) / hf(dark)).toFixed(1)})${bad.length ? '; unknown types: ' + bad.join(', ') : ''}`); }
  { // choke group: an open hat rings, then a closed hat in the same group cuts it
    const inst = new WebAssembly.Instance(wasm, {}), ex = inst.exports, host = new H.TFHost(ex, 48000, null), Q = M.demoProject(); Q.chans.forEach(c => { c.fx = []; }); Q.scenes.forEach(s => { s.notes = {}; s.auto = {}; });
    const mkS = (d) => { const r = DR.drumRender(d, {}); const n = r.L.length, o = new Int16Array(n * 2); for (let i = 0; i < n; i++) { o[i * 2] = r.L[i] * 32767; o[i * 2 + 1] = r.R[i] * 32767; } return { data: o, frames: n }; };
    const op = mkS(DR.drumDefault('hats', 'Long Open', 1)), cl = mkS(DR.drumDefault('hats', 'Garage Hat', 1));
    for (const [pi, key, s] of [[30, 'd:o', op], [31, 'd:c', cl]]) { Object.assign(Q.pads[pi], { sample: key, mode: 'one', choke: 1, src: 'sample' }); }
    host.msg({ t: 'project', P: Q }); host.msg({ t: 'sample', key: 'd:o', data: op.data, frames: op.frames, ch: 2, sr: 48000 }); host.msg({ t: 'sample', key: 'd:c', data: cl.data, frames: cl.frames, ch: 2, sr: 48000 });
    const L = new Float32Array(128), R = new Float32Array(128); host.msg({ t: 'hit', pad: 30, semi: 0, vel: .9, tag: 1 }); for (let i = 0; i < 40; i++) host.render(128, L, R); const v1 = ex.tf_voices();
    host.msg({ t: 'hit', pad: 31, semi: 0, vel: .9, tag: 2 }); for (let i = 0; i < 8; i++) host.render(128, L, R); const v2 = ex.tf_voices();
    ok(v1 === 1 && v2 === 1, `choke groups: the closed hat cuts the ringing open hat (voices ${v1} → ${v2})`); }
  console.log('make a drum from a sample');
  { const DF = require('../js/drumfit.js'), src = DR.drumDefault('kick', 'House', 1); Object.assign(src.k, { tune: .7, decay: .3, drive: .8 }); const x = DR.drumRender(src).L;
    const cands = Object.entries(DR.DRUM_MODS.kick.types).filter(([, t]) => t.kind === 'kick').map(([id, t]) => ({ id, v: t.v })), t0 = Date.now(); let near = null, steps = 0, done = null;
    for (const m of DF.dfSteps({ x, kind: 'kick', cands, iters: 6 })) { if (m.t === 'near') near = m; if (m.t === 'step') steps++; if (m.t === 'done') done = m; }
    ok(near && done && done.d < near.d && steps > 0, `a kick is fitted: nearest type ${near && DR.drumTypeName('kick', near.id)} (distance ${near && near.d}) → ${done && done.d} after ${steps} improvements (${Date.now() - t0} ms)`);
    const id = DR.drumAddUser('kick', 'Mine', done.p, 'kick'), d = DR.drumDefault('kick', id, 1), r1 = DR.drumRender(d), saved = JSON.parse(JSON.stringify(d));
    DR.drumRemoveUser('kick', id); const back = DR.drumNormalize(saved), r2 = back && DR.drumRender(back);
    ok(d.mach === 'Yours' && d.uv && back && back.type === id && r2.L.length === r1.L.length && r2.L.every((v, i) => v === r1.L[i]) && DR.drumMachinesFor('kick').includes('Yours'),
      `a drum of yours carries its voice: it opens (and sounds the same) where the type isn't in the library`); }
  console.log('time stretch');
  { const k = M.ALL_BUILTINS.find(x => x[0] === 'jbreak'), s = M.buildKitSample(k[0], k[1]), pad = { tempo: 170, wp: ST.stretchDefaults() }, dur = s.frames / s.sr, ratio = 170 / 140;
    const env = (r, n) => { const st = Math.floor(r.L.length / n), o = []; for (let i = 0; i < n; i++) { let m = 0; for (let j = 0; j < st; j++) m = Math.max(m, Math.abs(r.L[i * st + j])); o.push(m); } return o; };
    const b0 = ST.renderBeats(s, pad, ratio, 0, ST.stretchDefaults()), bE = ST.renderBeats(s, pad, ratio, 0, Object.assign(ST.stretchDefaults(), { env: 20 })), bL = ST.renderBeats(s, pad, ratio, 0, Object.assign(ST.stretchDefaults(), { loop: 'Forward' }));
    const quiet = r => env(r, 200).filter(x => x < .01).length, slices = ST.beatsPoints(s, pad, pad.wp).length;
    ok(Math.abs(b0.L.length / s.sr - dur * ratio) < .002 && quiet(bE) > quiet(b0) + 20 && quiet(bL) < quiet(b0), `Beats: ${slices} slices, the right length (${(b0.L.length / s.sr).toFixed(2)} s for ${dur.toFixed(2)} s at 170→140 BPM); Transient Envelope opens clean gaps (${quiet(b0)} → ${quiet(bE)} quiet spots) and Loop fills the gaps a slowed-down slice leaves (${quiet(b0)} → ${quiet(bL)})`);
    const v = ST.renderVintage(s, ratio, 0, Object.assign(ST.stretchDefaults(), { win: 30 })), vg = ST.renderVintage(s, ratio, 0, Object.assign(ST.stretchDefaults(), { win: 30, grit: 1 }));
    const levels = r => { const set = new Set(); for (let i = 0; i < 20000; i++) set.add(r.L[i * 3]); return set.size; }, bad = [...v.L, ...vg.L].some(x => !(x === x));
    ok(!bad && Math.abs(v.L.length / s.sr - dur * ratio) < .002 && levels(vg) < levels(v) / 4, `Vintage: the right length, finite, and Grit really drops the resolution (${levels(v)} → ${levels(vg)} distinct levels)`);
    // the engine plays the stretched render (tempo baked in) instead of repitching
    const inst = new WebAssembly.Instance(wasm, {}), ex = inst.exports, host = new H.TFHost(ex, 48000, null), Q = M.demoProject(); Q.chans.forEach(c => { c.fx = []; }); Q.scenes.forEach(sc => { sc.notes = {}; sc.auto = {}; }); Q.bpm = 140;
    const v2 = ST.renderVintage(s, 2, 0, ST.stretchDefaults()), n = v2.L.length, o = new Int16Array(n * 2); for (let i = 0; i < n; i++) { o[i * 2] = Math.max(-1, Math.min(1, v2.L[i])) * 32767; o[i * 2 + 1] = Math.max(-1, Math.min(1, v2.R[i])) * 32767; }   // a render twice as long: tells it apart from repitching
    Object.assign(Q.pads[5], { sample: 'b:jbreak', stx: 'x:test', wm: 'Vintage', tempo: 170, mode: 'one', chop: null, start: 0, end: 1, pitch: 0, fine: 0 }); host.msg({ t: 'project', P: Q });
    host.msg({ t: 'sample', key: 'b:jbreak', data: s.data, frames: s.frames, ch: s.ch, sr: s.sr }); host.msg({ t: 'sample', key: 'x:test', data: o, frames: n, ch: 2, sr: 48000 });
    host.msg({ t: 'hit', pad: 5, semi: 0, vel: .9, tag: 1 }); const L = new Float32Array(128), R = new Float32Array(128); let blocks = 0; while (ex.tf_voices() && blocks < 3000) { host.render(128, L, R); blocks++; }
    const played = blocks * 128 / 48000; ok(played > dur * ratio * 1.3, `a stretched pad plays its render as is (${played.toFixed(2)} s from a ${(2 * dur).toFixed(2)} s render; repitching the original would last ${(dur * ratio).toFixed(2)} s)`); }
  console.log('pitch bend');
  { // a sustained sample and a synth, bent up a full range of 12: both play an octave higher; automation drives it
    const zc = (x, a) => { let n = 0; for (let i = a + 1; i < x.length; i++) if ((x[i - 1] < 0) !== (x[i] < 0)) n++; return n; };
    const run = (pad, bend, auto) => { const inst = new WebAssembly.Instance(wasm, {}), ex = inst.exports, host = new H.TFHost(ex, 48000, null), Q = M.demoProject(); Q.chans.forEach(c => { c.fx = []; });
      Object.assign(Q.pads[20], pad, { bendR: 12, bend: .5 }); if (auto) { Q.scenes[0].notes = {}; Q.scenes[0].auto = { '20.-2.2': [{ t: 0, v: 1, c: 0 }] }; }
      host.msg({ t: 'project', P: Q }); for (const [key, s] of kit) host.msg({ t: 'sample', key, data: s.data, frames: s.frames, ch: s.ch, sr: s.sr });
      if (auto) host.msg({ t: 'play', scene: 0, loop: 'scene' }); if (bend != null) host.msg({ t: 'param', key: '20.-2.2', v: bend });
      host.msg({ t: 'hit', pad: 20, semi: 0, vel: .9, tag: 3 }); const L = new Float32Array(128), R = new Float32Array(128), out = []; for (let i = 0; i < 300; i++) { host.render(128, L, R); out.push(...L); } return zc(out, 4800); };
    const smp = { sample: 'b:jsub', mode: 'loop', loopS: .2, xf: .005 }, syn = { src: 'synth', syn: SP.synPatch({ p: { o1w: 'Sine', flt: 'Off', dri: 0 } }), mode: 'gate' };
    const a = run(smp, null) , b = run(smp, 1), c = run(syn, null), d = run(syn, 1), e = run(syn, null, true);
    ok(Math.abs(b / a - 2) < .05 && Math.abs(d / c - 2) < .05, `full bend up (±12) plays an octave higher on a sample (×${(b / a).toFixed(2)}) and a synth (×${(d / c).toFixed(2)})`);
    ok(Math.abs(e / c - 2) < .08, `a pitch bend automation lane bends the synth (×${(e / c).toFixed(2)})`); }
  console.log('metronome');
  { const run = (count, click) => { const inst = new WebAssembly.Instance(wasm, {}), ex = inst.exports, host = new H.TFHost(ex, 48000, () => {}), Q = M.demoProject();
      Q.chans.forEach((c, i) => { if (i < 64) c.mute = i !== 0; }); host.msg({ t: 'project', P: Q });
      for (const [key, s] of kit) host.msg({ t: 'sample', key, data: s.data, frames: s.frames, ch: s.ch, sr: s.sr });
      if (click) host.msg({ t: 'click', on: true, vol: .5 }); host.msg({ t: 'play', scene: 1, loop: 'scene', count });
      const out = [], L = new Float32Array(128), R = new Float32Array(128); for (let i = 0; i < 1500; i++) { host.render(128, L, R); out.push(...L); } return { out, host }; };
    const first = x => x.findIndex(v => Math.abs(v) > 1e-3), bar = Math.round(384 / (174 * 96 / 60 / 48000)), la = Math.round(.02 * 48000);
    const plain = run(0, false), counted = run(1, false), kickAt = first(plain.out);
    const kick2 = counted.out.findIndex((v, i) => i > kickAt + bar - 200 && Math.abs(v) > .05);
    ok(Math.abs(kick2 - (kickAt + bar)) < 64 && first(counted.out) < kickAt + 200, `count-in plays a bar of clicks, then the scene starts one bar later (${kick2 - kickAt - bar} samples off)`);
    const withClick = run(0, true), noClick = run(0, false); let diff = 0; for (let i = 0; i < withClick.out.length; i++) diff = Math.max(diff, Math.abs(withClick.out[i] - noClick.out[i]));
    ok(diff > .01, 'the click plays when switched on');
  }
  console.log('mixer');
  { // Live's tapers: fader 0 dB at 0.85, +6 at the top, 4 dB per 10% above -18 dB; sends top out at 0 dB; pan 0 dB centre, +3 dB hard over
    const f = [[1, 6], [.85, 0], [.7, -6], [.4, -18], [.2, -34], [.1, -48]].every(([v, d]) => Math.abs(H.tfFaderDb(v) - d) < .01) && H.tfFaderGain(0) === 0;
    let rt = 0; for (let v = .01; v <= 1; v += .01) rt = Math.max(rt, Math.abs(H.tfFaderPos(H.tfFaderGain(v)) - v));
    const [cl, cr] = H.tfPanGains(0), [hl, hr] = H.tfPanGains(1);
    ok(f && rt < 1e-9 && Math.abs(H.tfSendGain(1) - 1) < 1e-9 && Math.abs(cl - 1) < 1e-9 && Math.abs(cr - 1) < 1e-9 && hl < 1e-9 && Math.abs(20 * Math.log10(hr) - 3.01) < .01, 'fader, send and pan curves match Live (0 dB at 85%, +6 dB top, pan 0 dB centre / +3 dB hard)');
    // a new project's channels sit at exactly 0 dB, and the engine's pan matches the curve: render a 0 dBFS-peak tone through a pad panned 40% right
    const ex = new WebAssembly.Instance(wasm, {}).exports, host = new H.TFHost(ex, 48000, null), Q = M.newProject(true), n = 48000, d = new Int16Array(n); for (let i = 0; i < n; i++) d[i] = Math.round(16384 * Math.sin(2 * Math.PI * 440 * i / 48000));
    Q.pads[0].sample = 'tone'; Q.pads[0].mode = 'one'; Q.chans[0].pan = .7; host.msg({ t: 'project', P: Q }); host.msg({ t: 'sample', key: 'tone', data: d, frames: n, ch: 1, sr: 48000 });
    host.msg({ t: 'hit', pad: 0, semi: 0, vel: 1, tag: 3 }); const L = new Float32Array(128), R = new Float32Array(128); let pl = 0, pr = 0; for (let b = 0; b < 200; b++) { host.render(128, L, R); if (b > 20) for (let j = 0; j < 128; j++) { pl = Math.max(pl, Math.abs(L[j])); pr = Math.max(pr, Math.abs(R[j])); } }
    const [gl, gr] = H.tfPanGains(.4), want = 16384 / 32768;
    ok(Q.chans.every(c => Math.abs(H.tfFaderDb(c.vol)) < 1e-9) && Math.abs(pl - want * gl) < .002 && Math.abs(pr - want * gr) < .002, `new channels are at 0 dB and the engine pans on the same curve (L ${(pl / want).toFixed(3)} want ${gl.toFixed(3)}, R ${(pr / want).toFixed(3)} want ${gr.toFixed(3)})`); }
  { // every effect at its default settings keeps the level within 1.5 dB on pink noise at -18 dBFS RMS
    // (compressors and the multiband excepted: turning things down is their job; Fuzz is an extreme curve, allowed 4 dB; filters 2.5; Inflate makes things louder by design, 3)
    const n = 36000, d = new Int16Array(n); let x = 7, b0 = 0, b1 = 0, b2 = 0; const w = () => (x = (x * 16807) % 2147483647) / 2147483647 * 2 - 1, t = new Float32Array(n); let ss = 0;
    for (let i = 0; i < n; i++) { const v = w(); b0 = .99765 * b0 + v * .099046; b1 = .963 * b1 + v * .2965164; b2 = .57 * b2 + v * 1.0526913; t[i] = b0 + b1 + b2 + v * .1848; ss += t[i] ** 2; }
    const g = .1259 / Math.sqrt(ss / n); for (let i = 0; i < n; i++) d[i] = Math.round(t[i] * g * 32767);
    const lvl = async fx => { const Q = M.newProject(true); Object.assign(Q.pads[0], { sample: 'pn', mode: 'one', rel: .001 }); Q.chans[0].fx = fx ? [fx] : [];
      Q.scenes[0] = Object.assign(M.emptyScene(), { bars: 1, notes: { 0: [{ t: 0, len: 24, p: 0, v: 1 }] } }); Q.bpm = 120;
      const r = await H.tfRenderOffline(wasm, Q, new Map([['pn', { id: 'pn', data: d, frames: n, ch: 1, sr: 48000 }]]), { order: [{ scene: 0, reps: 1 }], tail: 0 }); return stats(r.L, r.R, 9600, 33600).rms; };
    const dry = await lvl(null), off = [];
    for (let ty = 0; ty < M.FX_DEFS.length; ty++) { if (ty === M.FX_TYPES.COMP || ty === M.FX_TYPES.MBAND || ty === M.FX_TYPES.MBD) continue;
      for (let mo = 0; mo < M.FX_DEFS[ty].modes.length; mo++) { const dd = 20 * Math.log10(await lvl(M.newFx(ty, null, mo)) / dry), lim = ty === M.FX_TYPES.SAT && mo === 5 ? 4 : ty === M.FX_TYPES.INFL ? 3 : ty === M.FX_TYPES.FILTER || ty === M.FX_TYPES.VINYL ? 2.5 : 1.5;   // filters and vinyl wear take away frequencies by design
        if (!(Math.abs(dd) <= lim)) off.push(`${M.FX_DEFS[ty].name}/${M.FX_DEFS[ty].modes[mo].n} ${dd.toFixed(1)} dB`); } }
    ok(!off.length, `every effect and mode at its defaults keeps the level (${off.length ? off.join(', ') : 'all within 1.5 dB'})`); }
  { // a channel goes to sleep once its effects fade below -120 dB, not after their worst-case tail; nothing audible is cut off,
    // and a delay keeps its repeats through the silence between them
    const tone = new Int16Array(4800); for (let i = 0; i < 4800; i++) tone[i] = Math.round(20000 * Math.sin(2 * Math.PI * 300 * i / 48000) * (1 - i / 4800));
    const rt = async (fx, tail) => { const Q = M.newProject(true); Object.assign(Q.pads[0], { sample: 'tn', mode: 'one', rel: .001 }); Q.chans[0].fx = [fx];
      Q.scenes[0] = Object.assign(M.emptyScene(), { bars: 1, notes: { 0: [{ t: 0, len: 24, p: 0, v: 1 }] } }); Q.bpm = 120;
      return H.tfRenderOffline(wasm, Q, new Map([['tn', { id: 'tn', data: tone, frames: 4800, ch: 1, sr: 48000 }]]), { order: [{ scene: 0, reps: 1 }], tail }); };
    const r = await rt(M.newFx(M.FX_TYPES.REVERB, { 4: 1 }, 4), 30), last = (() => { for (let i = r.L.length - 1; i >= 0; i--) if (r.L[i] !== 0 || r.R[i] !== 0) return i; return 0; })();
    const before = stats(r.L, r.R, Math.max(0, last - 4800), last).pk;
    // a 2 s delay at full feedback-free mix: the repeat 2 s later must still arrive although the output is silent in between
    const d = await rt(M.newFx(M.FX_TYPES.DELAY, { 0: 0, 2: 1, 3: 0, 4: 1 }, 0), 4), rep = stats(d.L, d.R, Math.round(2.0 * 48000), Math.round(2.2 * 48000)).pk;
    ok(last < r.L.length - 48000 && before < 1e-5 && rep > .1, `faded effects stop processing (silent ${((r.L.length - last) / 48000).toFixed(1)} s before the end, last level ${(20 * Math.log10(before + 1e-12)).toFixed(0)} dB) and delays keep their repeats (${rep.toFixed(2)})`); }
  { // Multiband (dynamics): each band's static curve as its controls say, Mix blends it with the dry sound, Solo and band-off route as labelled
    const sine = (hz, db) => { const n = 96000, d = new Int16Array(n), a = Math.pow(10, db / 20) * 32767; for (let i = 0; i < n; i++) d[i] = Math.round(a * Math.sin(2 * Math.PI * hz * i / 48000)); return d; };
    const T = M.FX_TYPES.MBD, ps = M.FX_DEFS[T].params, ix = n => ps.findIndex(p => p.n === n);
    const fxOf = set => { const f = M.newFx(T); f.p[ix('Low split')] = 0; f.p[ix('High split')] = 1; f.p[ix('Knee')] = 0; f.p[ix('Detect')] = 1; for (const B of ['Low', 'Mid', 'High']) { f.p[ix(B + ' above ratio')] = .2; f.p[ix(B + ' below ratio')] = .5; } for (const k in set) f.p[ix(k)] = set[k]; return f; };
    const out = async (fx, hz, db) => { const Q = M.newProject(true); Object.assign(Q.pads[0], { sample: 'sn', mode: 'one', rel: .001 }); Q.chans[0].fx = [fx];
      Q.scenes[0] = Object.assign(M.emptyScene(), { bars: 1, notes: { 0: [{ t: 0, len: 48, p: 0, v: 1 }] } }); Q.bpm = 120;
      const r = await H.tfRenderOffline(wasm, Q, new Map([['sn', { id: 'sn', data: sine(hz, db), frames: 96000, ch: 1, sr: 48000 }]]), { order: [{ scene: 0, reps: 1 }], tail: 0 });
      const st = stats(r.L, r.R, 48000, 72000); return 20 * Math.log10(st.pk / H.tfPanGains(.5)[0] + 1e-12); };
    const above = (thr, r) => ({ 'Mid above': (thr + 60) / 60, 'Mid above ratio': r === Infinity ? 1 : .2 + .8 * Math.log(r) / Math.log(100) });
    // splits at 40 Hz and 12 kHz so the test tone sits far from both crossovers (near a split, the next band's uncompressed edge adds back in, as in any multiband)
    // slopes, measured as the output change for a 6 dB input change (independent of the path's own gain): 4:1 → 1.5 dB, half Amount → 3.75 dB
    const step = async (fx, hz, a, b) => (await out(fx, hz, a)) - (await out(fx, hz, b));
    const dn = await step(fxOf(above(-30, 4)), 700, -6, -12), up = await step(fxOf({ 'Mid below': .5, 'Mid below ratio': .5 + .5 * Math.log(4) / Math.log(8) }), 700, -50, -56);
    const heavy = Object.assign(above(-30, 4), { 'Mid below': .5, 'Mid below ratio': 1, 'Mid gain': .8, Output: .8 }), half = (await out(fxOf(Object.assign({}, heavy, { Mix: 0 })), 700, -6)) - (await out(fxOf({}), 700, -6)), joined = await step(fxOf(Object.assign(above(-30, 4), { 'Low band': 0, 'Low split': .5 })), 60, -6, -12);
    const ref = await out(fxOf({}), 700, -6), solo = await out(fxOf({ Solo: 1 / 3 }), 700, -6) - ref, flat = Math.abs(ref - await out(fxOf({}), 60, -6)), lin = await step(fxOf({}), 700, -6, -12);
    ok(Math.abs(dn - 1.5) < .25 && Math.abs(up - 1.5) < .25 && Math.abs(half) < .05 && Math.abs(joined - 1.5) < .25 && solo < -40 && flat < .3 && Math.abs(lin - 6) < .05,
      `multiband follows its curves (output change for 6 dB in): 4:1 above ${dn.toFixed(2)} (want 1.5), 4:1 up below ${up.toFixed(2)} (want 1.5), Mix 0% matches the dry sound (${half.toFixed(2)} dB off), low band off joins the mid ${joined.toFixed(2)} (want 1.5), untouched ${lin.toFixed(2)}; low solo mutes the mid ${solo.toFixed(0)} dB; bands sum flat (${flat.toFixed(2)} dB apart)`); }
  { // Air lifts a quiet top end a lot, a loud one hardly at all, and leaves the lows alone
    const n = 48000, run = async (hz, dbfs, fx) => { const d = new Int16Array(n), a = 32767 * 10 ** (dbfs / 20); for (let i = 0; i < n; i++) d[i] = Math.round(a * Math.sin(2 * Math.PI * hz * i / 48000));
      const Q = M.newProject(true); Object.assign(Q.pads[0], { sample: 'tn', mode: 'one', rel: .001 }); Q.chans[0].fx = fx ? [fx] : []; Q.chans[0].vol = 1; Q.scenes[0] = Object.assign(M.emptyScene(), { bars: 1, notes: { 0: [{ t: 0, len: 24, p: 0, v: 1 }] } }); Q.bpm = 120;
      const r = await H.tfRenderOffline(wasm, Q, new Map([['tn', { id: 'tn', data: d, frames: n, ch: 1, sr: 48000 }]]), { order: [{ scene: 0, reps: 1 }], tail: 0 }); let e = 0; for (let i = 24000; i < 40000; i++) e += r.L[i] ** 2; return 10 * Math.log10(e / 16000 + 1e-30); };
    const air = () => { const f = M.newFx(M.FX_TYPES.AIR); f.p[0] = 1; f.p[1] = 1; return f; }, g = async (hz, db) => (await run(hz, db, air())) - (await run(hz, db, null));
    const quiet = await g(12000, -50), loud = await g(12000, -3), low = await g(200, -20), mid = await g(4000, -50);
    ok(quiet > 12 && quiet < 24 && loud < 2.5 && Math.abs(low) < .3 && mid > 6, `Air lifts a quiet top end and leaves loud peaks and the lows (12 kHz quiet +${quiet.toFixed(1)} dB, loud +${loud.toFixed(1)}; 4 kHz quiet +${mid.toFixed(1)}; 200 Hz ${low.toFixed(2)})`); }
  { // Tame dips a frequency ringing out above its surroundings and leaves the rest
    const n = 96000, d = new Int16Array(n); let x = 7, b0 = 0, b1 = 0, b2 = 0; const w = () => (x = (x * 16807) % 2147483647) / 2147483647 * 2 - 1;
    for (let i = 0; i < n; i++) { const wn = w(); b0 = .99765 * b0 + wn * .099; b1 = .963 * b1 + wn * .2965; b2 = .57 * b2 + wn * 1.0527; d[i] = Math.round((b0 + b1 + b2 + wn * .1848) * 2200 + 2500 * Math.sin(2 * Math.PI * 3000 * i / 48000)); }
    const run = async fx => { const Q = M.newProject(true); Object.assign(Q.pads[0], { sample: 'rs', mode: 'one', rel: .001 }); Q.chans[0].fx = fx ? [fx] : []; Q.scenes[0] = Object.assign(M.emptyScene(), { bars: 1, notes: { 0: [{ t: 0, len: 24, p: 0, v: 1 }] } }); Q.bpm = 120;
      return (await H.tfRenderOffline(wasm, Q, new Map([['rs', { id: 'rs', data: d, frames: n, ch: 1, sr: 48000 }]]), { order: [{ scene: 0, reps: 1 }], tail: 0 })).L; };
    const tone = (L, hz) => { let c = 0, s2 = 0; for (let i = 48000; i < 80000; i++) { c += L[i] * Math.cos(2 * Math.PI * hz * i / 48000); s2 += L[i] * Math.sin(2 * Math.PI * hz * i / 48000); } return 10 * Math.log10(c * c + s2 * s2 + 1e-30); };
    const band = (L, f0, f1) => { const N = 4096; let e = 0; for (let o = 48000; o + N < 80000; o += N) { const re = new Float64Array(N), im = new Float64Array(N); for (let i = 0; i < N; i++) re[i] = L[o + i] * (.5 - .5 * Math.cos(2 * Math.PI * i / N));
        for (let k = Math.round(f0 / 48000 * N); k < Math.round(f1 / 48000 * N); k++) { let a = 0, bb = 0; for (let i = 0; i < N; i += 2) { a += re[i] * Math.cos(2 * Math.PI * k * i / N); bb += re[i] * Math.sin(2 * Math.PI * k * i / N); } e += a * a + bb * bb; } } return 10 * Math.log10(e + 1e-30); };
    const dry = await run(null), f = M.newFx(M.FX_TYPES.TAME); f.p[0] = 1; const wet = await run(f), cut = tone(wet, 3000) - tone(dry, 3000), else1 = band(wet, 6000, 6400) - band(dry, 6000, 6400), else2 = band(wet, 1200, 1500) - band(dry, 1200, 1500);
    ok(cut < -6 && Math.abs(else1) < 1 && Math.abs(else2) < 1, `Tame dips a ringing 3 kHz by ${cut.toFixed(1)} dB and leaves the rest (${else2.toFixed(2)} dB at 1.2–1.5 kHz, ${else1.toFixed(2)} dB at 6–6.4 kHz)`); }
  { // Hyper thickens and widens at an even level; Low cut leaves the bass untouched; Dimension widens and keeps mono exactly as it came in
    const n = 96000, run = async (hz, fx) => { const d = new Int16Array(n); for (let i = 0; i < n; i++) d[i] = Math.round(6000 * Math.sin(2 * Math.PI * hz * i / 48000));
      const Q = M.newProject(true); Object.assign(Q.pads[0], { sample: 'hy', mode: 'one', rel: .001 }); Q.chans[0].fx = fx ? [fx] : []; Q.scenes[0] = Object.assign(M.emptyScene(), { bars: 1, notes: { 0: [{ t: 0, len: 24, p: 0, v: 1 }] } }); Q.bpm = 120;
      return H.tfRenderOffline(wasm, Q, new Map([['hy', { id: 'hy', data: d, frames: n, ch: 1, sr: 48000 }]]), { order: [{ scene: 0, reps: 1 }], tail: 0 }); };
    const db = (a, b) => { let e = 0, f = 0; for (let i = 48000; i < 88000; i++) { e += a[i] ** 2; f += b ? b[i] ** 2 : 0; } return 10 * Math.log10(e / (b ? f : 1) + 1e-30); };
    const tone = (L, hz) => { let c = 0, s2 = 0, e = 0; for (let i = 48000; i < 88000; i++) { c += L[i] * Math.cos(2 * Math.PI * hz * i / 48000); s2 += L[i] * Math.sin(2 * Math.PI * hz * i / 48000); e += L[i] ** 2; } return (c * c + s2 * s2) / (e * 20000); };
    const hy = o => { const f = M.newFx(M.FX_TYPES.HYPER); Object.assign(f.p, o); return f; }, dry = await run(440), dl = db(dry.L);
    const w = await run(440, hy({ 1: 1, 2: 1, 3: 1, 4: 1 })), lvl = (db(w.L) + db(w.R)) / 2 - dl, side = w.L.map((v, i) => v - w.R[i]), wid = db(side) - dl, pure = tone(w.L, 440);
    const lo = await run(60, hy({ 1: 1, 2: 1, 4: 1, 5: 1 })), lod = await run(60), loDiff = db(lo.L.map((v, i) => v - lod.L[i])) - db(lod.L);
    const dm = await run(440, hy({ 4: 0, 7: 1 })), mono = db(dm.L.map((v, i) => (v + dm.R[i]) / 2 - dry.L[i])) - dl, dwid = db(dm.L.map((v, i) => v - dm.R[i])) - dl;
    ok(Math.abs(lvl) < 1.5 && wid > -12 && pure < .9 && loDiff < -30 && mono < -80 && dwid > -20, `Hyper thickens at an even level and widens (level ${lvl.toFixed(2)} dB, sides ${wid.toFixed(1)} dB, pure tone ${(pure * 100).toFixed(0)}%), Low cut leaves 60 Hz dry (${loDiff.toFixed(1)} dB), Dimension keeps mono (${mono.toFixed(1)} dB) and widens (sides ${dwid.toFixed(1)} dB)`); }
  { // the old Multiband's Squash with every gain up and Downward off stays under the master's safety mute (it used to trip it); a normal setting is untouched by the ceiling
    const n = 96000, d = new Int16Array(n); for (let i = 0; i < n; i++) d[i] = Math.round(20000 * Math.sin(2 * Math.PI * 110 * i / 48000));
    const run = async p => { const Q = M.newProject(true); Object.assign(Q.pads[0], { sample: 'mb', mode: 'one', rel: .001 }); const f = M.newFx(M.FX_TYPES.MBAND, null, 1); Object.assign(f.p, p); Q.chans[0].fx = [f]; Q.scenes[0] = Object.assign(M.emptyScene(), { bars: 1, notes: { 0: [{ t: 0, len: 24, p: 0, v: 1 }] } }); Q.bpm = 120;
      return (await H.tfRenderOffline(wasm, Q, new Map([['mb', { id: 'mb', data: d, frames: n, ch: 1, sr: 48000 }]]), { order: [{ scene: 0, reps: 1 }], tail: 0 })).L; };
    const rms = L => { let e = 0; for (let i = 48000; i < 88000; i++) e += L[i] ** 2; return 10 * Math.log10(e / 40000 + 1e-30); };
    const hot = rms(await run({ 0: .272, 1: .037, 2: .578, 3: 0, 4: 0, 5: .006, 6: 1, 7: .8, 8: .584, 9: 0, 10: .8 })), plain = rms(await run({}));
    ok(hot > -6 && plain > -30, `Multiband Squash flat out keeps playing instead of tripping the safety mute (${hot.toFixed(1)} dB; default ${plain.toFixed(1)} dB)`); }
  { // a parallel section: its inserts work on a copy, blended back with the untouched sound (0 untouched only, 50% both full, 100% processed only)
    const n = 24000, d = new Int16Array(n); for (let i = 0; i < n; i++) d[i] = Math.round(4000 * Math.sin(2 * Math.PI * 440 * i / 48000));
    const run = async (par, lv) => { const Q = M.newProject(true); Object.assign(Q.pads[0], { sample: 'pt', mode: 'one', rel: .001 }); const u = M.newFx(M.FX_TYPES.UTIL); u.p[0] = .625; Q.chans[0].fx = [u]; Q.chans[0].par = par; Q.chans[0].pdl = lv[0]; Q.chans[0].pwl = lv[1];
      Q.scenes[0] = Object.assign(M.emptyScene(), { bars: 1, notes: { 0: [{ t: 0, len: 24, p: 0, v: 1 }] } }); Q.bpm = 120;
      const L = (await H.tfRenderOffline(wasm, Q, new Map([['pt', { id: 'pt', data: d, frames: n, ch: 1, sr: 48000 }]]), { order: [{ scene: 0, reps: 1 }], tail: 0 })).L; let e = 0; for (let i = 6000; i < 18000; i++) e += L[i] * L[i]; return 10 * Math.log10(e); };
    const H0 = require('../js/host.js'), u = H0.tfFaderPos(1), serial = await run(null, [u, u]), dry = await run([0, 0], [u, 0]) - serial, both = await run([0, 0], [u, u]) - serial, wet = await run([0, 0], [0, u]) - serial, half = await run([0, 0], [u, H0.tfFaderPos(.5)]) - serial;
    ok(Math.abs(dry + 6.02) < .1 && Math.abs(both - 3.52) < .1 && Math.abs(wet) < .1 && Math.abs(half) < .1, `a parallel section adds its inserts back to the untouched sound, each at its own level (against +6 dB in series: untouched only ${dry.toFixed(2)} dB, both ${both.toFixed(2)} dB, processed only ${wet.toFixed(2)} dB, processed at -6 dB ${half.toFixed(2)} dB)`); }
  { // a processed copy added back to the sound it came from (a parallel section, a send to a return) lines up with it: nothing cancels at the top
    const n = 48000, tones = [1600, 5000, 9000, 14000], one = 1800, d = new Int16Array(n); for (let i = 0; i < n; i++) { let v = 0; tones.forEach((hz, k) => v += Math.sin(2 * Math.PI * hz * i / 48000 + k)); d[i] = Math.round(one * v); }
    const u = H.tfFaderPos(1), level = L => tones.map(hz => { let c = 0, s2 = 0; for (let i = 12000; i < 36000; i++) { c += L[i] * Math.cos(2 * Math.PI * hz * i / 48000); s2 += L[i] * Math.sin(2 * Math.PI * hz * i / 48000); } return 20 * Math.log10(Math.hypot(c, s2) / 12000); });
    const run = async set => { const Q = M.newProject(true); Object.assign(Q.pads[0], { sample: 'lu', mode: 'one', rel: .001 }); Q.scenes[0] = Object.assign(M.emptyScene(), { bars: 1, notes: { 0: [{ t: 0, len: 24, p: 0, v: 1 }] } }); Q.bpm = 120; set(Q);
      return level((await H.tfRenderOffline(wasm, Q, new Map([['lu', { id: 'lu', data: d, frames: n, ch: 1, sr: 48000 }]]), { order: [{ scene: 0, reps: 1 }], tail: 0 })).L); };
    const T = M.FX_TYPES, make = (t, mode, p) => { const f = M.newFx(t, null, mode), ps = M.FX_DEFS[t].modes[mode].params; for (const k in p) { const i = ps.findIndex(q => q.n === k); if (i < 0) throw new Error('no ' + k); f.p[i] = p[k]; } return f; };
    const list = { 'Clipper Smooth': () => make(T.CLIP, 1, { Mix: 1 }), 'Saturation Console': () => make(T.SAT, 4, { Mix: 1, Drive: 0 }), 'Distortion Fold': () => make(T.DIST, 3, { Mix: 1, Drive: 0 }), Limiter: () => make(T.LIMIT, 0, {}), 'Limiter Aggressive': () => make(T.LIMIT, 2, {}) }, bad = [], said = [];
    for (const k in list) { let wet; for (const where of k.startsWith('Limiter') ? ['section'] : ['section', 'return']) {
      const put = (Q, dry, wet) => { if (where === 'section') { Q.chans[0].fx = [list[k]()]; Q.chans[0].par = [0, 0]; Q.chans[0].pdl = dry ? u : 0; Q.chans[0].pwl = wet ? u : 0; } else { Q.chans[80].fx = [list[k]()]; Q.chans[81].fx = []; Q.chans[0].sa = wet ? H.tfSendPos(1) : 0; } };
      const both = await run(Q => put(Q, 1, 1)), dry = await run(Q => put(Q, 1, 0)); if (!wet) wet = await run(Q => put(Q, 0, 1));
      const off = both.map((v, i) => v - 20 * Math.log10(10 ** (dry[i] / 20) + 10 ** (wet[i] / 20))), low = Math.min(...off); said.push(low.toFixed(1)); if (low < -.7) bad.push(`${k}, ${where}: ${off.map(v => v.toFixed(1)).join(' ')} dB`); } }
    ok(!bad.length, `an effect's copy lines up with the untouched sound in a parallel section and on a return (${bad.length ? bad.join('; ') : `at worst ${Math.min(...said.map(Number)).toFixed(1)} dB under a perfect sum, 1.6 to 14 kHz`})`); }
  { // adding or removing an effect while a sound plays: the untouched copy starts to wait for it, or stops, without a click
    const n = 96000, d = new Int16Array(n); for (let i = 0; i < n; i++) d[i] = Math.round(12000 * Math.sin(2 * Math.PI * 110 * i / 48000)); const said = [], bad = [], T = M.FX_TYPES;
    for (const [nm, ch, mk] of [['Saturation on a return', 80, () => M.newFx(T.SAT, null, 1)], ['Saturation in a parallel section', 0, () => M.newFx(T.SAT, null, 1)], ['Limiter in a parallel section', 0, () => M.newFx(T.LIMIT)], ['Tape in a parallel section', 0, () => M.newFx(T.TAPE)]]) {
      const ex = new WebAssembly.Instance(wasm, {}).exports, host = new H.TFHost(ex, 48000, null), Q = M.newProject(true); Object.assign(Q.pads[0], { sample: 'ck', mode: 'one', rel: .001 }); Q.chans.forEach(c => { c.fx = []; c.sa = c.sb = 0; });
      const lay = on => { const f = mk(); f.on = on; const C = JSON.parse(JSON.stringify(Q.chans[ch])); C.fx = on === null ? [] : [f]; if (!ch) { C.par = [0, 0]; C.pdl = H.tfFaderPos(1); C.pwl = 0; } return C; };   // only the untouched copy is heard
      Q.chans[ch] = lay(null); host.msg({ t: 'project', P: Q }); host.msg({ t: 'sample', key: 'ck', data: d, frames: n, ch: 1, sr: 48000 }); host.msg({ t: 'hit', pad: 0, semi: 0, vel: 1, tag: 1 });
      const L = new Float32Array(128), R = new Float32Array(128), o = []; for (let b = 0; b < 360; b++) { if (b === 120) host.msg({ t: 'chan', i: ch, v: lay(true) }); if (b === 240) host.msg({ t: 'chan', i: ch, v: lay(null) }); host.render(128, L, R); o.push(...L); }
      const bend = (a, b) => { let m = 0; for (let i = a * 128; i < b * 128; i++) m = Math.max(m, Math.abs(o[i] - 2 * o[i - 1] + o[i - 2])); return m; }, own = bend(60, 118), in_ = bend(120, 130) / own, out = bend(240, 250) / own; let pk = 0; for (let i = 180 * 128; i < 238 * 128; i++) pk = Math.max(pk, Math.abs(o[i]));
      said.push(`${in_.toFixed(0)} and ${out.toFixed(0)}`); if (in_ > 60 || out > 60 || Math.abs(pk - 12000 / 32768) > .01) bad.push(`${nm}: ${in_.toFixed(0)}× in, ${out.toFixed(0)}× out, level ${pk.toFixed(3)}`); }
    ok(!bad.length, `adding or removing an effect while a sound plays doesn't click in the untouched copy (sharpest bend against the tone's own: ${bad.length ? bad.join('; ') : said.join(', ')}; a click is a thousand and up)`); }
  { // Ring mod's square and triangle add no false tones; Hyper keeps the top end
    const n = 96000, run = async (d, fx) => { const Q = M.newProject(true); Object.assign(Q.pads[0], { sample: 'rm', mode: 'one', rel: .001 }); Q.chans[0].fx = fx ? [fx] : []; Q.scenes[0] = Object.assign(M.emptyScene(), { bars: 1, notes: { 0: [{ t: 0, len: 24, p: 0, v: 1 }] } }); Q.bpm = 120;
      return (await H.tfRenderOffline(wasm, Q, new Map([['rm', { id: 'rm', data: d, frames: n, ch: 1, sr: 48000 }]]), { order: [{ scene: 0, reps: 1 }], tail: 0 })).L; };
    const N = 32768, fft = H.tfFFT(N), flip = i => { let r = 0; for (let b = 0; b < 15; b++) r |= ((i >> b) & 1) << (14 - b); return r; };
    const spec = L => { const re = new Float64Array(N), im = new Float64Array(N); for (let i = 0; i < N; i++) re[flip(i)] = L[24000 + i] * (.42 - .5 * Math.cos(2 * Math.PI * i / N) + .08 * Math.cos(4 * Math.PI * i / N)); fft(re, im); return Array.from({ length: N / 2 }, (_, k) => re[k] ** 2 + im[k] ** 2); };
    const tone = new Int16Array(n), noise = new Int16Array(n); let x = 5; for (let i = 0; i < n; i++) { tone[i] = Math.round(9000 * Math.sin(2 * Math.PI * 6000.3 * i / 48000)); x = (x * 16807) % 2147483647; noise[i] = Math.round((x / 2147483647 * 2 - 1) * 6000); }
    const ring = async sh => { const f = M.newFx(M.FX_TYPES.RING); f.p[0] = Math.log(2591 / 20) / Math.log(250); f.p[1] = sh; f.p[2] = 1; f.p[4] = 1; const S = spec(await run(tone, f)), mine = new Uint8Array(N / 2); let all = 0, stray = 0;
      for (let h = -41; h <= 41; h += 2) { const c = Math.round(Math.abs(6000.3 + h * 2591) / 48000 * N); for (let k = Math.max(0, c - 5); k <= c + 5 && k < N / 2; k++) mine[k] = 1; } for (let k = 3; k < N * 20 / 48; k++) { all += S[k]; if (!mine[k]) stray += S[k]; } return 10 * Math.log10(stray / all); };
    const tri = await ring(.5), sq = await ring(1), hy = M.newFx(M.FX_TYPES.HYPER), ps = M.FX_DEFS[M.FX_TYPES.HYPER].modes[0].params, at = k => ps.findIndex(q => q.n === k); Object.assign(hy.p, { [at('Mix')]: 1, [at('Low cut')]: 0, [at('Dimension')]: 0 });
    const band = (S, a, b) => { let e = 0; for (let k = Math.round(a / 48000 * N); k < b / 48000 * N; k++) e += S[k]; return 10 * Math.log10(e); }, D = spec(await run(noise, null)), W = spec(await run(noise, hy)), top = band(W, 14000, 16000) - band(D, 14000, 16000) - band(W, 1000, 3000) + band(D, 1000, 3000);
    ok(tri < -50 && sq < -40 && top > -2, `Ring mod's false tones stay low (triangle ${tri.toFixed(0)} dB, square ${sq.toFixed(0)} dB) and Hyper keeps the top end (${top.toFixed(1)} dB at 15 kHz)`); }
  { // every Mix knob: at 0 the effect's output is the dry sound, sample for sample (the multiband's bands add back up through a phase shift, so its level is checked);
    // the effects with no Mix of their own get one from the engine at the same place the page shows it
    const n = 24000, d = new Int16Array(n); let x = 11; const w = () => (x = (x * 16807) % 2147483647) / 2147483647 * 2 - 1; for (let i = 0; i < n; i++) d[i] = Math.round(w() * 6000);
    const run = async fx => { const Q = M.newProject(true); Object.assign(Q.pads[0], { sample: 'wn', mode: 'one', rel: .001 }); Q.chans[0].fx = fx ? [fx] : [];
      Q.scenes[0] = Object.assign(M.emptyScene(), { bars: 1, notes: { 0: [{ t: 0, len: 24, p: 0, v: 1 }] } }); Q.bpm = 120;
      return H.tfRenderOffline(wasm, Q, new Map([['wn', { id: 'wn', data: d, frames: n, ch: 1, sr: 48000 }]]), { order: [{ scene: 0, reps: 1 }], tail: 0 }); };
    const dry = await run(null), bad = [], ex = new WebAssembly.Instance(wasm, {}).exports; let cnt = 0;
    for (let ty = 0; ty < M.FX_DEFS.length; ty++) { if (M.FX_DEFS[ty].legacy) continue;
      for (let mo = 0; mo < M.FX_DEFS[ty].modes.length; mo++) { const ps = M.FX_DEFS[ty].modes[mo].params, mi = ps.findIndex(p => p.n === 'Mix' || p.n === 'Dry/wet'), nm = `${M.FX_DEFS[ty].name}/${M.FX_DEFS[ty].modes[mo].n || '-'}`;
        const gi = ps.findIndex(p => p.gen); if (gi !== ex.tf_fx_genmix(ty, mo)) bad.push(`${nm}: page Mix ${gi}, engine ${ex.tf_fx_genmix(ty, mo)}`);
        if (mi < 0) { if (ty !== M.FX_TYPES.UTIL && ty !== M.FX_TYPES.LIMIT) bad.push(nm + ' has no Mix'); continue; }
        const f = M.newFx(ty, null, mo); f.p[mi] = 0; const r = await run(f); cnt++; let e = 0, s0 = 0, a = 0;
        for (let i = 2400; i < 20000; i++) { e += (r.L[i] - dry.L[i]) ** 2 + (r.R[i] - dry.R[i]) ** 2; s0 += dry.L[i] ** 2 + dry.R[i] ** 2; a += r.L[i] ** 2 + r.R[i] ** 2; }
        let res = 10 * Math.log10(e / s0 + 1e-15); const lv = 10 * Math.log10(a / s0);
        if (res > -50 && ty === M.FX_TYPES.PITCH) { let best = 0, bl = 0; for (let l = 0; l < 4000; l += 1) { let c = 0; for (let i = 8000; i < 12000; i++) c += r.L[i + l] * dry.L[i]; if (c > best) { best = c; bl = l; } }   // it runs behind (look-ahead), the dry part delayed to match
          e = 0; for (let i = 2400; i < 20000 - bl; i++) e += (r.L[i + bl] - dry.L[i]) ** 2 + (r.R[i + bl] - dry.R[i]) ** 2; res = 10 * Math.log10(e / s0 + 1e-15); }
        if (ty === M.FX_TYPES.VINYL) continue;   // Mix is how much record: the turntable (wow, stop) moves the whole sound
        if (ty === M.FX_TYPES.MBD ? Math.abs(lv) > .1 : res > -50) bad.push(`${nm} at Mix 0: ${ty === M.FX_TYPES.MBD ? lv.toFixed(2) + ' dB' : 'differs from dry by ' + res.toFixed(0) + ' dB'}`); } }
    ok(!bad.length, `every effect has a Mix, and at 0 it's the dry sound (${bad.length ? bad.join(', ') : cnt + ' effects and modes'})`); }
  { // silence in, silence out: no effect makes a click, thump or hiss on its own when nothing is playing (transport stopped)
    const noisy = []; for (let ty = 0; ty < M.FX_DEFS.length; ty++) for (let mo = 0; mo < M.FX_DEFS[ty].modes.length; mo++) {
      const ex = new WebAssembly.Instance(wasm, {}).exports, host = new H.TFHost(ex, 48000, null), Q = M.newProject(true); Q.chans[0].fx = [M.newFx(ty, null, mo)]; host.msg({ t: 'project', P: Q });
      const L = new Float32Array(128), R = new Float32Array(128); let pk = 0; for (let b = 0; b < 400; b++) { host.render(128, L, R); for (let j = 0; j < 128; j++) pk = Math.max(pk, Math.abs(L[j]), Math.abs(R[j])); }
      if (pk > 1e-6) noisy.push(`${M.FX_DEFS[ty].name}/${M.FX_DEFS[ty].modes[mo].n} ${(20 * Math.log10(pk)).toFixed(0)} dB`); }
    ok(!noisy.length, `every effect is silent on silence (${noisy.length ? noisy.join(', ') : 'all below -120 dB'})`); }
  { // file names: tempo and key read the way sample shops write them; a bare number only when the sound is that many whole bars long
    const T = (n, s) => M.nameTags(n, s), a = T('SO_CPP_124_synth_loop_Fmin.wav', 240 * 4 / 124), b = T('Pad Loop 90bpm F# minor.wav', 3), c = T('Drum_Loop_120.wav', 3), d = T('Take B.wav', 2), e = T('vox_Ebmaj_100.wav', 9.6);
    ok(a.bpm === 124 && a.key.r === 5 && a.key.m && a.name === 'Synth loop' && b.bpm === 90 && b.key.r === 6 && b.key.m && c.bpm === 0 && !c.key && !d.key && d.name === 'Take B' && e.bpm === 100 && e.key.r === 3 && !e.key.m,
      `file names give tempo and key (${[a, b, c, d, e].map(x => `${x.name}: ${x.bpm || '-'} ${x.key ? x.key.r + (x.key.m ? 'm' : '') : '-'}`).join(', ')})`); }
  console.log('migration');
  { const v1 = { name: 'Old', bpm: 100, master: { vol: .8, dlyTime: 3, dlyFb: .5, rvbSize: .2 }, pads: [{ name: 'K', sample: 'b:kick', vol: .5, pan: .2, dly: .3, rvb: .4, cut: .5 }],
      scenes: [{ name: 'A', bars: 2, notes: { 0: [{ t: 0, len: 24, p: 0, v: .9 }] }, auto: { 0: { cut: [{ t: 0, v: .1, c: 0 }], rvb: [{ t: 0, v: .5, c: 0 }] } } }] };
    const p = M.migrate(v1);
    ok(p.v === M.PROJECT_VERSION && p.chans.length === 83 && p.pads[0].cut === .5 && p.pads[0].res === .08 && p.pads[0].atk === M.ATK_OLD && Math.abs(H.tfFaderGain(p.chans[0].vol) - 2 * .25 * Math.SQRT1_2) < 1e-6 && Math.abs(H.tfSendGain(p.chans[0].sb) - .4) < 1e-6, 'v1 pad settings move to channel strips at the same levels');
    ok(p.scenes[0].auto['0.-2.0'] && p.scenes[0].auto['0.-1.3'], 'v1 automation keys are converted');
    ok(p.chans[80].fx[0].type === 4 && p.chans[81].fx[0].type === 5, 'v1 master delay/reverb become Return A/B');
    const r = await H.tfRenderOffline(wasm, p, kit, { order: [{ scene: 0, reps: 1 }] }); ok(stats(r.L, r.R).rms > 0, 'migrated project renders');
  }
  console.log('console, first version');
  { const sc = order(P)[0].scene, rend = async Q => { const r = await H.tfRenderOffline(wasm, Q, kit, { order: [{ scene: sc, reps: 1 }], tail: 1 }); return Object.assign(stats(r.L, r.R), { h: hash(r.L) ^ hash(r.R) }); };
    const cp = () => JSON.parse(JSON.stringify(P)), desk = (Q, con) => { Q.console = con; Q.cv = 1; for (const C of Q.chans) { C.eq = M.newCeq(con, 0); C.bus = M.newBusComp(con, 0); } return Q; }, boost = Q => { for (const C of Q.chans) { const p = C.eq.p; p[2] = p[5] = p[8] = p[11] = 1; } };
    const base = await rend(cp()), clean = await rend(desk(cp(), 'clean'));
    ok(base.h === clean.h, 'a console with its EQ flat, drive at 0 and the bus compressors off sounds exactly like the plain mixer');
    { const none = desk(cp(), 'clean'); boost(none); none.chans.forEach(C => { C.drv = 1; C.bus.on = true; }); none.scenes[sc].auto['0.8.2'] = [{ t: 0, v: 1, c: 0 }]; delete none.cv; none.console = 'none'; const n2 = M.migrate(none), C = n2.chans[0];   // a file from before 2026-12-25, back on None after trying Clean
      ok((await rend(n2)).h === base.h && n2.cv === 2 && C.eq.type === 0 && C.bus.type === 1 && !C.bus.on && C.cx.clean.eq.p[2] === 1 && C.cx.clean.bus.on && !n2.scenes[sc].auto['0.8.2'] && n2.scenes[sc].cxa.clean['0.8.2'], 'an older song with no console, but a console\'s settings left in it: they do nothing, and wait for that console'); }
    const hot = desk(cp(), 'clean'); boost(hot); hot.chans.forEach(C => { C.drv = 1; if (C.bus) { C.bus.on = true; C.bus.p[0] = 0; C.bus.p[1] = 1; } }); const hs = await rend(hot);
    ok(hs.bad === 0 && hs.pk <= 1, `every band at +15 dB, full drive and every bus compressor slammed: still clean and under 0 dBFS (peak ${(20 * Math.log10(hs.pk)).toFixed(2)} dBFS)`);
    { const lv = []; for (const d of [.3, 1]) { const q = desk(cp(), 'clean'); q.chans.forEach(C => { C.drv = d; }); const r = await H.tfRenderOffline(wasm, q, kit, { order: [{ scene: sc, reps: 1 }], tail: 1 }), s2 = stats(r.L, r.R);
        const b0 = await H.tfRenderOffline(wasm, cp(), kit, { order: [{ scene: sc, reps: 1 }], tail: 1 }); let e = 0, t = 0; for (let i = 0; i < r.L.length; i++) { e += (r.L[i] - b0.L[i]) ** 2; t += b0.L[i] ** 2; }
        lv.push([d, 20 * Math.log10(s2.rms / base.rms), 10 * Math.log10(e / t)]); }
      ok(lv.every(([, g]) => Math.abs(g) < 1.2) && lv[1][2] > -30 && lv[0][2] < lv[1][2], `drive is level-matched and you can hear it: ${lv.map(([d, g, x]) => `${d * 100}%: ${g >= 0 ? '+' : ''}${g.toFixed(2)} dB, change ${x.toFixed(0)} dB`).join('; ')}`); }
    const post = desk(cp(), 'clean'); post.chans[M.MASTER].eq.p[0] = .6; const pre = await rend(post); post.chans[M.MASTER].eq.post = true; const ps = await rend(post);
    ok(pre.rms < base.rms && ps.rms < base.rms && pre.bad === 0, 'the EQ works before and after the effects');
    const bc = desk(cp(), 'clean'); bc.chans[M.MASTER].bus.on = true; bc.chans[M.MASTER].bus.p[0] = .3; const bs = await rend(bc);
    ok(bs.pk < base.pk && bs.bad === 0, 'the master bus compressor, once in, holds the peaks down');
    { // one pad, one sound, through the console: the EQ's filters against the curve it draws, and the compressor's behaviour
      const SR = 48000, smp = fn => { const n = SR * 2, d = new Int16Array(n); for (let i = 0; i < n; i++) d[i] = Math.round(Math.max(-1, Math.min(1, fn(i / SR, i))) * 32767); return { id: 'x', data: d, frames: n, ch: 1, sr: SR }; };
      const one = async (s, set) => { const Q = M.newProject(true); Object.assign(Q.pads[0], { sample: 'x', mode: 'one', rel: .001 }); Q.chans[0].pan = .5; desk(Q, 'clean'); set(Q);
        Q.scenes[0] = Object.assign(M.emptyScene(), { bars: 2, notes: { 0: [{ t: 0, len: 24, p: 0, v: 1 }] } }); Q.bpm = 120; return (await H.tfRenderOffline(wasm, Q, new Map([['x', s]]), { order: [{ scene: 0, reps: 1 }], tail: 1 })).L; };
      const imp = smp((t, i) => i === 480 ? .25 : 0), dry = await one(imp, () => {}), d0 = dry.findIndex(v => Math.abs(v) > 1e-4), ref = dry.slice(d0);
      const mag = (ir, f) => { let re = 0, im = 0; for (let i = 0; i < 24000; i++) { re += ir[i] * Math.cos(2 * Math.PI * f * i / SR); im -= ir[i] * Math.sin(2 * Math.PI * f * i / SR); } return Math.hypot(re, im); };
      const flat = M.CEQ_P.map(q => q.d), lg = (f, a, b) => Math.log(f / a) / Math.log(b / a); let worst = 0;
      for (const o of [{ 2: 1, 3: 1 }, { 2: 1, 3: 1, 14: 1 }, { 2: 1, 3: 1, 4: 1 }, { 5: 1, 6: 1, 7: 1 }, { 5: 0, 6: .6, 14: 1 }, { 11: 1, 12: lg(60, 30, 450) }, { 11: 0, 12: lg(200, 30, 450), 14: 1 }, { 0: lg(80, 16, 350), 1: lg(10000, 3000, 22000) }]) {
        const p = flat.slice(); for (const k in o) p[k] = o[k]; const y = (await one(imp, Q => { Q.chans[0].eq.p = p; })).slice(d0), S = M.ceqBands(p);
        for (const f of [30, 60, 100, 200, 500, 1000, 2000, 4000, 8000, 12000, 16000, 20000]) worst = Math.max(worst, Math.abs(20 * Math.log10(mag(y, f) / mag(ref, f)) - M.ceqDb(S, f))); }
      ok(worst < 1.5, `the EQ sounds the way it's drawn, right up to 20 kHz (worst ${worst.toFixed(2)} dB, eight settings)`);
      const rd = (a, i0, i1) => { let q = 0; for (let i = i0; i < i1; i++) q += a[i] * a[i]; return 10 * Math.log10(q / (i1 - i0) + 1e-20); }, ov = (k, n) => k / (n - 1);
      const sine = smp(t => .316 * Math.sin(2 * Math.PI * 200 * t)), plain = await one(sine, () => {}), grs = [];
      for (const r of [0, 2]) { const y = await one(sine, Q => Object.assign(Q.chans[M.MASTER].bus, { on: true, p: [.5, ov(r, 3), ov(2, 6), ov(4, 5), 0, 1, 0] })); grs.push(rd(plain, SR, 1.5 * SR) - rd(y, SR, 1.5 * SR)); }
      ok(Math.abs(grs[0] - 5) < 1 && Math.abs(grs[1] - 6.75) < 1, `the bus compressor holds its ratios (10 dB over: ${grs[0].toFixed(1)} dB at 2:1, ${grs[1].toFixed(1)} dB at 10:1)`);
      const rel = []; for (const dur of [.03, 1]) { const b = smp(t => (t < dur ? .5 : .02) * Math.sin(2 * Math.PI * 200 * t)), r0 = await one(b, () => {}), y = await one(b, Q => Object.assign(Q.chans[M.MASTER].bus, { on: true, p: [.4, .5, .2, 1, 0, 1, 0] }));
        const i = Math.round((dur + .3) * SR) + 480; rel.push(rd(r0, i, i + 480) - rd(y, i, i + 480)); }
      ok(rel[0] < 1 && rel[1] > 2.5, `Auto release follows the music: 0.3 s after a short hit ${rel[0].toFixed(1)} dB still held, after a long one ${rel[1].toFixed(1)} dB`);
      const mix2 = smp(t => .1 * Math.sin(2 * Math.PI * 200 * t) + .02 * Math.sin(2 * Math.PI * 12000 * t)), part = (y, f) => { let re = 0, im = 0; for (let i = SR; i < 1.5 * SR; i++) { re += y[i] * Math.cos(2 * Math.PI * f * i / SR); im += y[i] * Math.sin(2 * Math.PI * f * i / SR); } return 20 * Math.log10(Math.hypot(re, im)); };
      const y0 = await one(mix2, Q => { Q.chans[0].drv = 0; }), y1 = await one(mix2, Q => { Q.chans[0].drv = 1; }), lift = (part(y1, 12000) - part(y0, 12000)) - (part(y1, 200) - part(y0, 200));
      ok(lift > 2 && lift < 4, `full drive lifts the top gently, as a pushed desk does (+${lift.toFixed(1)} dB at 12 kHz against 200 Hz)`); }
    for (const con of ['punchy', 'warm']) {   // the other two desks: flat is the plain mixer; everything pushed stays safe; switching keeps each one's settings
      const fs = await rend(desk(cp(), con));
      const hot = desk(cp(), con); hot.chans.forEach(C => { C.eq.p = C.eq.p.map((v, i) => (con === 'punchy' ? [1, 4, 6] : [2, 4, 6]).includes(i) ? 1 : v); C.drv = 1; if (C.bus) { C.bus.on = true; C.bus.p[0] = 0; C.bus.p[1] = 1; } });
      const hs2 = await rend(hot), drv = desk(cp(), con); drv.chans.forEach(C => { C.drv = 1; }); const dl = 20 * Math.log10((await rend(drv)).rms / base.rms);
      ok(fs.h === base.h && hs2.bad === 0 && hs2.pk <= 1 && Math.abs(dl) < 1, `${con}: flat sounds exactly like the plain mixer; every gain up, full drive, every compressor slammed stays under 0 dBFS (peak ${(20 * Math.log10(hs2.pk)).toFixed(2)} dBFS); full drive keeps the level (${dl >= 0 ? '+' : ''}${dl.toFixed(2)} dB)`); }
    { const Q = desk(cp(), 'warm'); delete Q.cv; for (const C of Q.chans) { delete C.eq.v; delete C.bus.v; } const flat = M.migrate(JSON.parse(JSON.stringify(Q))); Q.chans[3].drv = .2; const used = M.migrate(JSON.parse(JSON.stringify(Q))); Q.chans[3].drv = 0; Q.scenes[0].auto['3.9.0'] = [{ t: 0, v: .2, c: 0 }]; const auto = M.migrate(JSON.parse(JSON.stringify(Q)));
      ok(flat.cv === 2 && flat.chans[0].eq.v === 2 && used.cv === 1 && used.chans[0].eq.v === 0 && used.chans[0].bus.v === 0 && auto.cv === 1 && M.migrate(JSON.parse(JSON.stringify(used))).cv === 1, 'a song keeps the consoles it was mixed on; one that never used them gets the new ones'); }
  }
  console.log('console');
  { const sc = order(P)[0].scene, rend = async Q => { const r = await H.tfRenderOffline(wasm, Q, kit, { order: [{ scene: sc, reps: 1 }], tail: 1 }); const T2 = 96000; let q = 0; for (let i = T2; i < r.L.length; i++) q += r.L[i] ** 2; return Object.assign(stats(r.L, r.R), { h: hash(r.L) ^ hash(r.R), L: r.L, late: Math.sqrt(q / (r.L.length - T2)) }); };   // late: from 2 s on, once Drive's level match has heard the part
    const cp = () => JSON.parse(JSON.stringify(P)), desk = (Q, con) => { Q.console = con; Q.cv = 2; for (const C of Q.chans) { C.eq = M.newCeq(con); C.bus = M.newBusComp(con); } return Q; }, base = await rend(cp()), dB = v => 20 * Math.log10(v), sg = (v, d = 1) => (v >= 0 ? '+' : '') + v.toFixed(d);
    const CONS = ['none', 'clean', 'punchy', 'warm', 'crunchy'], GAINS = { none: [1, 6, 11, 14], clean: [2, 5, 8, 11], punchy: [1, 4, 6], warm: [2, 4, 6], crunchy: [0, 1, 3] }, SLAM = { none: { 0: 0, 1: 1 }, clean: { 0: 0, 1: 1 }, punchy: { 0: 0, 1: 1 }, warm: { 0: 0, 1: 1, 5: 1, 6: 0 }, crunchy: { 0: 0, 1: 1, 5: .5, 8: 1, 9: 1 } };
    for (const con of CONS) { const flat = await rend(desk(cp(), con)), hot = desk(cp(), con); hot.chans.forEach(C => { for (const i of GAINS[con]) C.eq.p[i] = 1; C.drv = 1; C.bus.on = true; for (const i in SLAM[con]) C.bus.p[i] = SLAM[con][i]; }); const hs = await rend(hot); let lv = '';
      let fine = true; if (con !== 'none') { const got = []; for (const d of [.3, 1]) { const q = desk(cp(), con); q.chans.forEach(C => { C.drv = d; }); const r = await rend(q); let e = 0, t = 0; for (let i = 0; i < r.L.length; i++) { e += (r.L[i] - base.L[i]) ** 2; t += base.L[i] ** 2; } got.push([30 * d, dB(r.late / base.late), 10 * Math.log10(e / t)]); }
        fine = Math.abs(got[0][1]) < .6 && Math.abs(got[1][1]) < 2 && got[1][2] > got[0][2] && got[1][2] > -30; lv = `; Drive on every channel keeps the level (${got.map(([d, g]) => `+${d} dB: ${sg(g, 2)} dB`).join(', ')})`; }
      ok(flat.h === base.h && hs.bad === 0 && hs.pk <= 1 && fine, `${con}: untouched is the plain mixer to the bit; every gain up, Drive full and every compressor slammed stays under 0 dBFS (peak ${dB(hs.pk).toFixed(2)})${lv}`); }
    { // one pad, one sound, straight through a console's parts
      const SR = 48000, smp = fn => { const n = SR * 2, d = new Int16Array(n); for (let i = 0; i < n; i++) d[i] = Math.round(Math.max(-1, Math.min(1, fn(i / SR, i))) * 32767); return { id: 'x', data: d, frames: n, ch: 1, sr: SR }; };
      const one = async (s, con, set, auto) => { const Q = M.newProject(true); Object.assign(Q.pads[0], { sample: 'x', mode: 'one', rel: .001 }); Q.chans[0].pan = .5; Q.chans[0].vol = .85; desk(Q, con); set(Q.chans[0]);
        Q.scenes[0] = Object.assign(M.emptyScene(), { bars: 2, notes: { 0: [{ t: 0, len: 24, p: 0, v: 1 }] }, auto: auto || {} }); Q.bpm = 120; return (await H.tfRenderOffline(wasm, Q, new Map([['x', s]]), { order: [{ scene: 0, reps: 1 }], tail: 1 })).L; };
      const imp = smp((t, i) => i === 480 ? .05 : 0), dry = await one(imp, 'none', () => {}), d0 = dry.findIndex(v => Math.abs(v) > 1e-5), ref = dry.slice(d0), lg = (f, a, b) => Math.log(f / a) / Math.log(b / a);
      const mag = (ir, f) => { let re = 0, im = 0; for (let i = 0; i < 24000; i++) { re += ir[i] * Math.cos(2 * Math.PI * f * i / SR); im -= ir[i] * Math.sin(2 * Math.PI * f * i / SR); } return Math.hypot(re, im); }; const worst = {};
      const SET = { clean: [{ 2: .9, 3: 1 }, { 2: 1, 3: .8, 5: .8, 6: .9, 14: 1 }, { 5: 0, 6: .6, 7: 1 }, { 11: 1, 12: lg(60, 30, 450), 8: .2, 9: .1 }, { 0: lg(80, 16, 350), 1: lg(10000, 3000, 22000) }], punchy: [{ 1: .7, 0: 1 }, { 1: .8, 2: 1, 6: .2, 7: 1 }, { 4: 1, 6: .7, 8: 1 }], warm: [{ 2: 1, 1: 1 }, { 2: .8, 4: 0, 5: 1, 6: .8 }, { 0: .5, 4: .8, 3: 1 }], crunchy: [{ 0: 1, 3: .8 }, { 1: 0, 2: .9 }, { 0: .2, 1: 1, 2: .3, 4: 1 }] };
      for (const con in SET) { worst[con] = 0; for (const o of SET[con]) { let S = null; const y = (await one(imp, con, C => { for (const k in o) C.eq.p[k] = o[k]; S = M.conBands(C.eq); })).slice(d0); for (const f of [30, 60, 100, 200, 500, 1000, 2000, 4000, 8000, 12000, 16000]) worst[con] = Math.max(worst[con], Math.abs(dB(mag(y, f) / mag(ref, f)) - M.ceqDb(S, f))); } }
      ok(Object.values(worst).every(w => w < 1.2), `every console's EQ sounds the way it's drawn, 30 Hz to 16 kHz (at worst ${Object.entries(worst).map(([k, w]) => `${k} ${w.toFixed(2)} dB`).join(', ')})`);
      const rms = (a, t0, t1) => { let q = 0; const i0 = Math.round(t0 * SR), i1 = Math.round(t1 * SR); for (let i = i0; i < i1; i++) q += a[i] * a[i]; return 10 * Math.log10(q / (i1 - i0) + 1e-20); }, sine = (db, f = 200) => smp(t => Math.pow(10, db / 20) * Math.sin(2 * Math.PI * f * t));
      const gr = async (con, s, set) => rms(await one(s, 'none', () => {}), 1, 1.5) - rms(await one(s, con, C => { C.bus.on = true; set(C.bus.p); }), 1, 1.5), at = (k, n) => k / (n - 1);
      { const c = [], w = []; for (const r of [0, 1, 2]) c.push(await gr('clean', sine(-12), p => { p[0] = .4; p[1] = at(r, 3); p[3] = at(1, 5); })); for (const r of [0, 1, 2, 3, 4]) w.push(await gr('warm', sine(-12), p => { p[0] = (-22 + 30) / 30; p[1] = at(r, 5); p[3] = 0; }) - await gr('warm', sine(-22), p => { p[0] = (-22 + 30) / 30; p[1] = at(r, 5); p[3] = 0; }));
        ok(c[0] > 4 && c[0] < c[1] && c[1] < c[2] && c[1] > 7 && c[1] < 9 && c[2] < 12, `Clean's compressor, 12 dB over: ${c.map((v, i) => [2, 4, 10][i] + ':1 takes ' + v.toFixed(1)).join(', ')} dB`); console.log('    Warm, 10 dB more in: ' + w.map(v => v.toFixed(1)).join(' ')); }
      { const lo = sine(-12, 60), hi = sine(-12, 5000), th = []; for (const t of [0, .5, 1]) th.push(await gr('punchy', hi, p => { p[0] = .4; p[5] = t; p[6] = 1; }) - await gr('punchy', lo, p => { p[0] = .4; p[5] = t; p[6] = 1; })); ok(Math.abs(th[0]) < 1 && th[1] > .5 && th[2] > th[1] + 1.5, `Punchy's Thrust lets the low end through: the top is held down ${th.map(v => sg(v)).join(' / ')} dB more than 60 Hz (Norm / Med / Loud)`); }
      { const spiky = smp(t => (t * 100 % 1 < .06 ? .5 : .02) * Math.sin(2 * Math.PI * 1000 * t)), g = async set => gr('crunchy', spiky, p => { p[0] = .5; set(p); }), rmsG = await g(() => {}), pkG = await g(p => { p[8] = 1; p[2] = 0; p[3] = 0; }), soft = await gr('crunchy', sine(-20), p => { p[0] = .5; p[8] = 1; p[2] = 0; }), hard = await gr('crunchy', sine(-20), p => { p[0] = .5; p[8] = 1; p[2] = 0; p[9] = 1; });
        const q = smp(t => (t < .5 ? .5 : .003) * Math.sin(2 * Math.PI * 300 * t)), g0 = await one(q, 'none', () => {}), g1 = await one(q, 'crunchy', C => { C.bus.on = true; C.bus.p[0] = 1; C.bus.p[5] = .5; C.bus.p[6] = 0; });
        ok(pkG > rmsG + 2 && soft > hard && hard < .6, `Crunchy: Peak catches what RMS lets by (${pkG.toFixed(1)} against ${rmsG.toFixed(1)} dB), a soft knee starts early (${soft.toFixed(2)} against ${hard.toFixed(2)} dB at the threshold)`);
        ok(Math.abs(rms(g1, .1, .4) - rms(g0, .1, .4)) < 1.2 && rms(g0, 1.2, 1.5) - rms(g1, 1.2, 1.5) > 30, `Crunchy's gate: open for the sound, shut after it (${(rms(g1, 1.2, 1.5) - rms(g0, 1.2, 1.5)).toFixed(0)} dB)`); }
      { // what Drive adds: each desk's own harmonics, on a 220 Hz tone at -12 dBFS
        const hm = async (con, d) => { const y = await one(sine(-12, 220), con, C => { C.drv = d / 30; }), a = f => { let re = 0, im = 0; for (let i = SR; i < 1.5 * SR; i++) { const w = .5 - .5 * Math.cos(2 * Math.PI * (i - SR) / (.5 * SR)); re += y[i] * w * Math.cos(2 * Math.PI * f * i / SR); im += y[i] * w * Math.sin(2 * Math.PI * f * i / SR); } return Math.hypot(re, im); }, a1 = a(220); return [2, 3, 5].map(k => dB(a(220 * k) / a1)); };
        const H1 = { clean: await hm('clean', 18), punchy: await hm('punchy', 6), punchy2: await hm('punchy', 18), warm: await hm('warm', 12), crunchy: await hm('crunchy', 18) }, f = a => a.map(v => v.toFixed(0)).join('/');
        ok(H1.clean[1] > H1.clean[0] + 6 && H1.clean[1] > -24 && H1.punchy[0] > H1.punchy[1] + 6 && H1.punchy2[1] > -24 && H1.warm[0] > H1.warm[1] - 1 && H1.warm[0] > -36 && H1.crunchy[1] > H1.crunchy[0] + 20 && H1.crunchy[1] > -24, `Drive has each desk's own colour (2nd/3rd/5th harmonic, dB): Clean +18 ${f(H1.clean)}, Punchy +6 ${f(H1.punchy)}, +18 ${f(H1.punchy2)}, Warm +12 ${f(H1.warm)}, Crunchy +18 ${f(H1.crunchy)}`);
        const al = {}; for (const con of CONS.slice(1)) { const y = await one(sine(-12, 9000), con, C => { C.drv = .5; }), N = 16000, r = Float64Array.from(y.subarray(SR, SR + N)), E = a => a.reduce((x, v) => x + v * v, 0), all = E(r);   // what is left once the tone and its octave are taken out
          for (const f of [0, 9000, 18000]) { let c = 0, q = 0; for (let i = 0; i < N; i++) { const w = 2 * Math.PI * f * i / SR; c += r[i] * Math.cos(w); q += r[i] * Math.sin(w); } const k = (f ? 2 : 1) / N; for (let i = 0; i < N; i++) { const w = 2 * Math.PI * f * i / SR; r[i] -= k * (c * Math.cos(w) + q * Math.sin(w)); } } al[con] = 10 * Math.log10(E(r) / all); }
        ok(Object.values(al).every(v => v < -38), `and folds nothing back: a 9 kHz tone at +15 dB (${Object.entries(al).map(([k, v]) => `${k} ${v.toFixed(0)} dB`).join(', ')})`); }
      { // a part nobody has touched isn't there, and comes in when it's first used: by a knob, or by automation
        const ex = new WebAssembly.Instance(wasm, {}).exports, host = new H.TFHost(ex, SR, null), Q = desk(M.demoProject(), 'warm'); host.msg({ t: 'project', P: Q }); const empty = host.fxT.every(f => f[8] === -1 && f[9] === -1); host.msg({ t: 'param', key: '3.8.2', v: .7 }); const knob = host.fxT[3][8] > 0 && host.fxT[3][9] === -1 && host.fxT[4][8] === -1;
        Q.scenes[0].auto['5.9.0'] = [{ t: 0, v: .5, c: 0 }]; host.msg({ t: 'project', P: Q }); const auto = host.fxT[5][9] > 0;
        const tone = sine(-12, 300), still = await one(tone, 'warm', () => {}), woke = await one(tone, 'warm', () => {}, { '0.8.2': [{ t: 0, v: .5, c: 0 }] }), moved = await one(tone, 'warm', () => {}, { '0.8.2': [{ t: 0, v: 1, c: 0 }] }); let e = 0; for (let i = 0; i < still.length; i++) e = Math.max(e, Math.abs(still[i] - woke[i]));
        if (!(empty && knob && auto)) console.log('    ', empty, knob, auto, rms(moved, 1, 1.5) - rms(still, 1, 1.5)); ok(empty && knob && auto && e < 1e-3 && rms(moved, 1, 1.5) > rms(still, 1, 1.5) + .1, `an untouched EQ or compressor costs nothing, and comes in when a knob or automation first moves it (it changes nothing by coming in: ${dB(e + 1e-9).toFixed(0)} dB)`); } }
    { const Q = M.migrate(Object.assign(cp(), { console: 'clean' })); Q.chans[0].eq.p[2] = .9; Q.scenes[0].auto['0.8.2'] = [{ t: 0, v: .2, c: 0 }];
      const own = M.conOfEq(Q.chans[0].eq.type);
      // what setConsole does (ui/console.js conSwap), here by hand: Clean set aside, Punchy in, then back
      const swap = (from, to) => { Q.chans.forEach((C, c) => { const cx = C.cx || {}; cx[from] = { eq: C.eq, bus: C.bus }; const r = cx[to] || {}; delete cx[to]; C.eq = r.eq || M.newCeq(to); C.bus = r.bus || M.newBusComp(to); C.cx = cx; });
        for (const sc of Q.scenes) { const a = sc.cxa || {}, keep = {}, mine = {}; for (const k in sc.auto) (H.tfParseKey(k).s >= 8 ? mine : keep)[k] = sc.auto[k]; if (Object.keys(mine).length) a[from] = mine; Object.assign(keep, a[to] || {}); delete a[to]; sc.auto = keep; sc.cxa = a; } };
      swap(own, 'punchy'); Q.console = 'punchy'; const mid = M.migrate(JSON.parse(JSON.stringify(Q))); swap('punchy', 'clean'); Q.console = 'clean'; const back2 = M.migrate(JSON.parse(JSON.stringify(Q)));
      ok(mid.chans[0].eq.type === 42 && mid.chans[0].cx.clean.eq.p[2] === .9 && !mid.scenes[0].auto['0.8.2'] && back2.chans[0].eq.type === 40 && back2.chans[0].eq.p[2] === .9 && back2.scenes[0].auto['0.8.2'] && back2.chans[70].bus.type === 1,
        'switching console keeps each one\'s settings and automation, through saving and loading'); }
    const back = M.migrate(JSON.parse(JSON.stringify(Object.assign(cp(), { console: 'clean' })))), junk = M.migrate(Object.assign(cp(), { console: 'brand x', chans: P.chans.map(C => Object.assign({}, C, { eq: { p: ['x', 9, null] }, bus: 'no', drv: 7 })) }));
    ok(back.console === 'clean' && junk.console === 'none' && junk.chans[0].eq.type === 0 && junk.chans[0].eq.p[0] === 0 && junk.chans[0].eq.p[1] === .5 && junk.chans[0].drv === 1 && junk.chans[0].bus.type === 1 && !junk.chans[0].bus.on && junk.chans[M.MASTER].bus.on === false, 'console settings load safely from a file');
    const k = desk(cp(), 'clean'); H.tfSetBase(k, M.MASTER + '.8.2', .9); H.tfSetBase(k, M.MASTER + '.-1.4', .4);
    ok(k.chans[M.MASTER].eq.p[2] === .9 && k.chans[M.MASTER].drv === .4 && H.tfBase(k, M.MASTER + '.9.0') === k.chans[M.MASTER].bus.p[0] && H.tfBase(cp(), '0.8.2') === cp().chans[0].eq.p[2], 'a channel\'s EQ, compressor and Drive are automatable, with a console and without');
  }
  console.log('envelope knobs');
  { const cut = (f, a, b) => { const s = fs.readFileSync(path.join(__dirname, '../ui/' + f), 'utf8'), i = s.indexOf(a), j = s.indexOf(b, i); if (i < 0 || j < 0) throw new Error(`${f}: ${a}`); return s.slice(i, j); };
    const P = { pads: [] }, SAMPLES = new Map([['hat', { frames: 12960, sr: 48000 }], ['long', { frames: 48000 * 6, sr: 48000 }]]), pad = o => Object.assign({ sample: 'hat', start: 0, end: 1, pitch: 0, mode: 'one', atk: 0, hold: 0, dec: .3, sus: 1, rel: .1 }, o);
    const K = new Function('P', 'SAMPLES', 'PAD_ENV0', `const none = () => {}, touchPad = none, syncPad = none, drawDisp = none, markDirty = none, pushUndo = none, UI = { regs: [] }, sliceRate = p => 2 ** (p.pitch / 12), makeCtl = o => o;\n`
      + cut('sndpg.js', 'const tTxt', '\n') + '\n' + cut('controls.js', 'const DEC_FULL', "document.addEventListener('pointerdown', psGlideStop") + cut('inst.js', 'const tLaw', 'const QK_PAD') + '; return { tLaw, tTxt, padLen, padLaw, padParam, PAD_ENV };')(P, SAMPLES, { fdec: .3 });
    const round = L => { let bad = 0, last = -1; for (let i = 0; i <= 200; i++) { const v = L.v(i / 200); if (Math.abs(L.p(v) - i / 200) > 1e-6 || v <= last) bad++; last = v; } return bad; }, knob = (p, k) => { P.pads[0] = p; return K.padParam(0, k, K.PAD_ENV[k]); };
    let bad = 0, ends = 0; for (const k of ['atk', 'hold', 'dec', 'rel', 'fdec', 'fin', 'fout']) for (const p of [pad(), pad({ sample: 'long' }), pad({ mode: 'loop' }), pad({ mode: 'gate' }), pad({ sample: 'none' })]) { const o = knob(p, k); bad += round(o.law); ends += Math.abs(o.law.v(0) - o.min) + Math.abs(o.law.v(1) - o.max); }
    ok(bad === 0 && ends < 1e-6, `every time knob reads back where it was put, from its shortest to its longest, on every kind of pad (${bad} off)`);
    const h = knob(pad(), 'dec').law, l = knob(pad({ sample: 'long' }), 'dec').law, lp = knob(pad({ mode: 'loop' }), 'dec').law, r = knob(pad(), 'rel').law, rg = knob(pad({ mode: 'gate' }), 'rel').law;
    ok(Math.abs(h.v(.9) - .54) < 1e-6 && h.v(.45) < .1 && Math.abs(l.v(1) - 4.4) < 1e-6 && Math.abs(l.v(.5) - lp.v(.5)) < 1e-6 && Math.abs(r.v(.9) - .135) < 1e-6 && rg.v(.9) > 1, `nine tenths of Decay's turn are twice a hat's length (${(h.v(.9) * 1000).toFixed(0)} ms), halfway is ${(h.v(.5) * 1000).toFixed(0)} ms; a long sound and a loop keep the whole range`);
    ok(Math.abs(K.padLen(pad({ start: .25, end: .75, pitch: 12 })) - .0675) < 1e-9 && Math.abs(K.padLen(pad({ chop: { on: true, pts: [0, .1, .6] } })) - .135) < 1e-9 && K.padLen(pad({ mode: 'loop' })) === Infinity, 'the length is what plays: the trimmed part, at its pitch, the longest slice');
    { const p = pad(), o = knob(p, 'dec'); const full = o.get(); o.onStart(); o.set(.2); const a = [p.dec, p.sus, o.get()]; o.set(4.4); const b = [p.dec, p.sus, o.get()]; o.set(.05); p.sus = .4; o.onStart(); o.set(.08); const c = [p.dec, p.sus];
      ok(full === 4.4 && o.fmt(full) === 'Full' && a.join() === '0.2,0,0.2' && b.join() === '0.3,1,4.4' && c.join() === '0.08,0.4', `Decay works on its own: down from Full it lets go of Sustain (${a.join(' ')}), back at Full it holds again (${b.join(' ')}), and a Sustain that's set stays (${c.join(' ')})`); }
    ok(K.tTxt(.0005) === '0.5 ms' && K.tTxt(.0095) === '9.5 ms' && K.tTxt(.00996) === '10 ms' && K.tTxt(.316) === '316 ms' && K.tTxt(1.5) === '1.50 s' && K.PAD_ENV.dec.entry.get(4.4) === '' && K.PAD_ENV.dec.entry.get(.0425) === 42.5, 'times read to the tenth of a millisecond under ten'); }
  console.log('sound banks');
  { const SF = require('../js/soundfont.js'), IN = require('../js/instruments.js'), { sfMake } = require('./sfmake.cjs'), raw = sfMake(), none = async () => { throw new Error('nothing squeezed in it'); }, B = await SF.sfOpen(new Blob([raw]));
    ok(B.list.map(x => x.n + ' ' + x.bank + ':' + x.prog).join() === 'Two Layers 0:0,Broken 0:1,Small Kit 128:0', 'a SoundFont\'s list is read: ' + B.list.length + ' sounds');
    const said = []; for (const j of [new Uint8Array(0), new Uint8Array(400), raw.slice(0, raw.length >> 1), raw.slice(0, 3000), Uint8Array.from(raw, (x, i) => i > 40000 ? (x * 7 + i) & 255 : x)]) { try { const b = await SF.sfOpen(new Blob([j])); for (const x of b.list) { try { await SF.sfBake(b, x.i, none); } catch (e) { said.push(e.message); } } } catch (e) { said.push(e.message); } } ok(said.length >= 4 && said.every(m => /^That/.test(m)), 'a broken file is refused in plain words, never half read');
    let e1 = ''; try { await SF.sfBake(B, B.list[1].i, none); } catch (e) { e1 = e.message; } ok(/^That/.test(e1), 'a sound that points past the end of the file is refused');
    const q = await SF.sfBake(B, B.list[0].i, none), kit = await SF.sfBake(B, B.list[2].i, none); ok(q.zn.length === 2 && q.zn.every(z => z.le > z.ls && z.en <= q.frames) && kit.zn.length === 2 && kit.inf.drum === 1 && kit.frames < 9000, 'one sound comes out with its two layers and loops, a kit with its keys, each without the rest of the file');
    const play = (r, semi, vel, sec = 1) => { const ex = new WebAssembly.Instance(wasm, {}).exports, h = new H.TFHost(ex, 48000, null), Q = M.newProject(true); Q.chans.forEach(c => { c.fx = []; }); Object.assign(Q.pads[20], { src: 'synth', syn: SP.synPatch(SP.insPreset('x', 'u:x', r.inf)), mode: 'gate', voice: 'poly' }); h.msg({ t: 'project', P: Q }); h.msg({ t: 'ins', key: 'u:x', zones: SF.insZonesClean(r.zn, r.frames) }); h.msg({ t: 'sample', key: 'u:x', data: r.data, frames: r.frames, ch: 1, sr: r.sr }); h.msg({ t: 'hit', pad: 20, semi, vel, tag: 5 });
      const L = new Float32Array(128), R = new Float32Array(128), o = []; for (let i = 0; i < sec * 375; i++) { h.render(128, L, R); o.push(...L); } h.msg({ t: 'rel', tag: 5 }); for (let i = 0; i < 700; i++) h.render(128, L, R); return { o, left: ex.tf_voices(), end: Math.abs(L[100]) }; };
    const zc = a => { let n = 0, f = -1, l = 0; for (let i = 24000; i < a.length; i++) if (a[i - 1] < 0 && a[i] >= 0) { const at = i - a[i] / (a[i] - a[i - 1]); if (f < 0) f = at; else n++; l = at; } return n / ((l - f) / 48000); }, soft = play(q, 12, .5), loud = play(q, 12, .95), up = play(q, 19, .5), crest = a => { let p = 0, e = 0; for (const x of a.slice(24000)) { p = Math.max(p, Math.abs(x)); e += x * x; } return p / Math.sqrt(e / 24000); };
    ok(Math.abs(1200 * Math.log2(zc(soft.o) / 261.63)) < 5 && Math.abs(1200 * Math.log2(zc(up.o) / 261.63) - 700) < 5 && !soft.left, `it plays in tune through its loop (C4 at ${zc(soft.o).toFixed(1)} Hz) and lets go`); ok(crest(soft.o) > 1.36 && crest(loud.o) < 1.25, `soft and hard hits play their own layers (crest ${crest(soft.o).toFixed(2)} and ${crest(loud.o).toFixed(2)})`);
    const junk = [null, 'x', [null], [{ root: NaN }], [{ root: 0, lo: 0, hi: 5, vlo: 0, vhi: 1, st: 0, en: 1e12, ls: 5, le: 3, g: 1 / 0, x: ['a'], m: [[1, 2]] }], Array(9999).fill(q.zn[0])].map(z => SF.insZonesClean(z, q.frames)); ok(junk.every(z => z === null || (z.length <= 512 && z.every(o => o.en <= q.frames && Object.values(o).flat(9).every(v => typeof v === 'number' && isFinite(v))))), 'zones out of a project file or a backup are checked before they are used');
    // a file that stays in the app (ui/banks.js): known by what is in it, read back in pieces, and its sounds have ids of their own
    { const again = await SF.sfOpen(new Blob([raw])), other = raw.slice(); const at = B.smpl + 40; other[at] ^= 1; const c1 = await SF.sfOpen(new Blob([other])), longer = await SF.sfOpen(new Blob([sfMake(1)])); ok(B.id === again.id && B.id !== c1.id && B.id !== longer.id && /^[0-9a-z]{4,16}$/.test(B.id), `the same file has the same mark, another one hasn't (${B.id}, ${c1.id}, ${longer.id})`);
      const src = fs.readFileSync(path.join(__dirname, '../ui/banks.js'), 'utf8'), PIECES = new Map(), K = new Function('sfOpen', 'OS_SHUT', 'PACKS', 'SFB', 'PIECES', src + "; sfkDo = async (store, mode, fn) => fn({ get: k => ({ result: PIECES.get(k.join()) }) }).result; return { sfkFile, sfKey, sfAt, sfkTitle, SFK, SF_PIECE, sfBankOf };")(SF.sfOpen, new Set(), M.PACKS || [['Classic', []]], { bank: null }, PIECES);
      const put = (id, u) => { for (let i = 0; i * K.SF_PIECE < u.length; i++) PIECES.set(id + ',' + i, u.slice(i * K.SF_PIECE, (i + 1) * K.SF_PIECE).buffer); }, big = new Uint8Array(K.SF_PIECE * 3 + 777); for (let i = 0, x = 7; i < big.length; i++) { x = (x * 1103515245 + 12345) >>> 0; big[i] = x >>> 16; } put('big', big);
      const f = K.sfkFile('big', big.length), n = K.SF_PIECE; let same = true; for (const [a, b] of [[0, 12], [n - 5, n + 5], [5, 3 * n + 9], [n, 2 * n], [3 * n, 3 * n + 777], [3 * n + 700, 9 * n], [40, 40], [9 * n, 9 * n + 4]]) same = same && Buffer.compare(Buffer.from(await f.slice(a, b).arrayBuffer()), Buffer.from(big.slice(a, b))) === 0; ok(same, 'read back in pieces, every stretch of a kept file is the one that went in');
      put(B.id, raw); K.SFK.files.push({ id: B.id, title: 'Tests', size: raw.length, list: B.list.map(x => [x.n, x.bank, x.prog]) }); const kept = await K.sfBankOf(B.id), q2 = await SF.sfBake(kept, 0, none); ok(kept.list.length === B.list.length && JSON.stringify(q2.zn) === JSON.stringify(q.zn) && Buffer.compare(Buffer.from(q2.data.buffer), Buffer.from(q.data.buffer)) === 0, 'a sound made from the kept file is the same, to the sample');
      ok([0, 35, 36, 1000, 59999].every(i => { const k = K.sfKey(B.id, i), a = K.sfAt(k); return a && a.id === B.id && a.i === i && /^u:[A-Za-z0-9_-]{1,40}$/.test(k); }) && !K.sfAt('u:ab12cd34') && !K.sfAt('n:harp') && !K.sfAt(null), 'its sounds\' ids lead back to it, and other sounds\' don\'t'); ok(K.sfkTitle('Tests') === 'Tests 2' && K.sfkTitle('Yours') === 'Yours 2' && K.sfkTitle('Strings') === 'Strings', 'two files of one name stay apart');
      const kinds = fs.readFileSync(path.join(__dirname, '../ui/sounds.js'), 'utf8').match(/GM_CATS = (\{[^}]*\}), GM_KIND = ([^;]*);/), KC = eval('(' + kinds[1] + ')'), KK = eval(kinds[2]); ok(KK.length === 128 && [...KK].every(c => KC[c]), 'each of the 128 General MIDI places has its kind on the Sounds page'); }
    // the app's own set: every file there, whole, and its zones usable
    const dir = path.join(__dirname, '../web/snd'), INF = require('../js/insinf.js').INS_INF, bad = [], ids = IN.INS_BANK.map(b => b[0]); for (const id of ids) { try { const f = fs.readFileSync(path.join(dir, id + '.ins')), n = f.readUInt32LE(4), h = JSON.parse(f.subarray(8, 8 + n)); if (f.subarray(0, 4).toString() !== 'TTIN' || !INF[id] || !SF.insZonesClean(h.zn, h.frames)) bad.push(id); } catch (e) { bad.push(id); } }
    ok(!bad.length && new Set(ids).size === ids.length && fs.readdirSync(dir).length === ids.length, `the app's own ${ids.length} instruments are all there${bad.length ? ': not ' + bad.join(', ') : ''}`); { const mb = ids.reduce((a, id) => a + fs.statSync(path.join(dir, id + '.ins')).size, 0) / 1e6; ok(Math.abs(mb - IN.INS_MB) < 1, `and weigh what Load all says (${mb.toFixed(1)} MB)`); }
    const vm = new WebAssembly.Instance(new WebAssembly.Module(fs.readFileSync(path.join(__dirname, '../build/vorbis.wasm'))), {}).exports, dec = async u8 => { const p = vm.vb_in(u8.length); new Uint8Array(vm.memory.buffer).set(u8, p); const n = vm.vb_open(p, u8.length), o = vm.vb_out(n); return new Int16Array(vm.memory.buffer, o, vm.vb_read(o, n)).slice(); };
    { const f = fs.readFileSync(path.join(dir, 'flute.ins')), r = await IN.insUnpack(f.buffer.slice(f.byteOffset, f.byteOffset + f.length), dec), a = play(r, 12, .8), hz = require('../tools/instruments/lib.cjs').detectPitch(Float32Array.from(a.o.slice(24000, 44000)), 48000, 60, 1000); ok(Math.abs(1200 * Math.log2(hz / 261.63)) < 25 && !a.left, `one of them unpacked and played: C4 at ${hz.toFixed(1)} Hz`); } }
  console.log('sweep lines');
  { const play = (syn, sec = 2.2) => { const ex = new WebAssembly.Instance(wasm, {}).exports, h = new H.TFHost(ex, 48000, null), Q = M.newProject(true); Q.bpm = 174; Q.chans.forEach(c => { c.fx = []; }); Object.assign(Q.pads[20], { src: 'synth', syn, mode: 'one', voice: 'poly' }); h.msg({ t: 'project', P: Q }); h.msg({ t: 'hit', pad: 20, semi: 0, vel: .85, tag: 5 }); const L = new Float32Array(128), R = new Float32Array(128), o = []; for (let i = 0; i < sec * 375; i++) { h.render(128, L, R); for (let j = 0; j < 128; j++) o.push(L[j], R[j]); } return o; };
    const len = { xsm: 'Free', xst: 1.5 }, S = o => SP.synPatch({ n: 't', eng: 'sfx', p: Object.assign({ xol: .7, xnl: .5 }, len, o) }), same = (a, b) => { let d = 0, e = 0; for (let i = 0; i < a.length; i++) { d += (a[i] - b[i]) ** 2; e += a[i] ** 2; } return 10 * Math.log10((d + 1e-20) / e); };
    const a = S({ xsc: 0 }), b = S({ xsc: 0 }), c = S({ xsc: 0 }); b.xc = SP.sweepLanes(0, false, 0); c.xc = JSON.parse(JSON.stringify(SP.sweepLanes(0, false, 0))); if (c.xc && c.xc.p) c.xc.p = [{ x: 0, y: 1, c: 0 }, { x: 1, y: 0, c: 0 }]; const pa = play(a), pb = play(b), pc = play(c), near = same(pa, pb), far = same(pa, pc);
    ok(near < -30 && far > -6, `a line drawn like the old curve sounds like it (${near.toFixed(0)} dB apart), and another shape does not (${far.toFixed(0)} dB)`);
    let bad = 0, silent = 0, lv = [], same2 = 0, last = ''; for (const kind of SP.SWEEP_KINDS.map(k => Array.isArray(k) ? k[0] : k.n || k)) for (let i = 0; i < 4; i++) { const s0 = SP.synPatch(SP.SYN_FX_INIT), r = SP.sweepShuffle(kind, s0), syn = Object.assign(SP.synPatch({ n: 't', eng: 'sfx', p: Object.assign({}, r.p, len), mods: r.mods || [], xc: r.xc })), y = play(syn), j = JSON.stringify([r.p, r.xc]); if (j === last) same2++; last = j; let pk = 0; for (const v of y) { if (!(Math.abs(v) < 8)) bad++; pk = Math.max(pk, Math.abs(v)); } if (pk < .02) silent++; lv.push(pk); }
    ok(!bad && !silent && !same2, `Shuffle: ${lv.length} new sweeps, all sound, none broken, no two alike (peaks ${Math.min(...lv).toFixed(2)} to ${Math.max(...lv).toFixed(2)})`);
    const jl = [null, 'x', { p: 5 }, { p: [{ x: NaN, y: 9 }] }, { p: Array(500).fill({ x: .5, y: .5, c: 9 }), f: [] }].map(x => SP.sweepLanesClean(x)); ok(jl.every(x => !x || Object.values(x).every(l => !Array.isArray(l) || (l.length <= 64 && l.every(q => q.x >= 0 && q.x <= 1 && q.y >= 0 && q.y <= 1)))), 'lines out of a project file are checked before they are used'); }
  console.log('granular grains');
  { const src = (() => { const n = 96000, d = new Int16Array(n); for (let i = 0; i < n; i++) d[i] = Math.round(Math.sin(2 * Math.PI * 130.81 * i / 48000) * 14000); return d; })();
    const ev = (p, o = {}) => { const ex = new WebAssembly.Instance(wasm, {}).exports, posts = [], h = new H.TFHost(ex, 48000, m => posts.push(m)), Q = M.newProject(true); h.post = m => posts.push(m); Q.bpm = 120; Object.assign(Q.pads[0], { src: 'synth', voice: 'poly', syn: SP.synPatch({ n: 't', eng: 'gr', gr: { src: 'x' }, p: Object.assign({ flt: 'Off', gsp: 0, gpo: 0, gde: 40 }, p) }) }); if (o.play) Q.scenes[0].notes[0] = [{ t: 0, len: 1536, p: 0, v: .8 }];
      h.msg({ t: 'project', P: Q }); h.msg({ t: 'sample', key: 'x', data: src, frames: src.length, ch: 1, sr: 48000 }); h.msg({ t: 'key', root: 2, iv: [0, 2, 3, 5, 7, 8, 10] }); h.msg({ t: 'grains', pad: 0 }); if (o.play) h.start(0, 'scene'); else h.msg({ t: 'hit', pad: 0, semi: o.note || 0, vel: .8, tag: 1 });
      const l = new Float32Array(128), r = new Float32Array(128), E = []; for (let b = 0; b < 375 * 3; b++) { if (o.at && b === 375) o.at(h); h.render(128, l, r); for (const m of posts.splice(0)) if (m.gv) for (let i = 0; i < m.gv.length; i += 8) E.push({ t: (b + 1) / 375 - m.gv[i], p: m.gv[i + 1], st: m.gv[i + 2], len: m.gv[i + 4], h: m.gv[i + 7] }); } return E; };
    const at = (E, t) => E.reduce((a, e) => Math.abs(e.t - t) < Math.abs(a.t - t) ? e : a).h, steps = E => [...new Set(E.map(e => Math.round(e.st * 100) / 100))].sort((a, b) => a - b).join(' ');
    const all = ev({}); ok(all.length > 100 && all.length < 140, `the screen gets every grain as it starts (${all.length} in 3 s at 40 a second)`);
    ok(steps(ev({ gps: 12, gpn: 'Octaves' })) === '-12 0 12' && steps(ev({ gps: 12, gpn: 'Fifths' })) === '-12 -5 0 7 12' && ev({ gps: 12, gpn: 'Key' }, { note: 2 }).every(e => [0, 2, 3, 5, 7, 8, 10].includes(((Math.round(e.st) % 12) + 12) % 12) && Math.abs(e.st - Math.round(e.st)) < 1e-3), 'Pitch spread lands on octaves, on fifths, and on the notes of the song\'s key');
    const tr = ev({ gtv: '1 bar' }), so = ev({ gtv: '2 bars', gtf: 'Song' }, { play: 1 }), back = ev({ gtv: '1 bar', gsc: -.01 }); ok(Math.abs(at(tr, .5) - .25) < .02 && Math.abs(at(tr, 1.5) - .75) < .02 && Math.abs(at(so, 2.05) - .5) < .02 && Math.abs(at(back, .5) - .75) < .02, 'Travel crosses the sound in so many bars, from the note or with the song, and backwards when Scan is turned left');
    const live = ev({}, { at: h => h.msg({ t: 'synp', pad: 0, id: 'gpo', v: .6 }) }); ok(at(live, .8) < .01 && Math.abs(at(live, 2) - .6) < .02, 'Position moves a note that is held');
    const z = ev({ gzr: 1, gsz: .1 }).map(e => e.len); ok(Math.min(...z) < .05 && Math.max(...z) > .2 && Math.max(...z) < .31, `Size spread makes grains of different lengths (${Math.round(Math.min(...z) * 1000)} to ${Math.round(Math.max(...z) * 1000)} ms around 100)`); }
  console.log('golden');
  { const g = {}; for (const o of order(P)) { const r = await H.tfRenderOffline(wasm, P, kit, { order: [{ scene: o.scene, reps: 1 }] }); const s = stats(r.L, r.R); g['scene' + o.scene] = { rms: +s.rms.toFixed(4), pk: +s.pk.toFixed(4) }; }
    if (process.argv.includes('--update-golden') || !fs.existsSync(GOLD)) { fs.writeFileSync(GOLD, JSON.stringify(g, null, 1)); console.log('    golden values written'); }
    else { const old = JSON.parse(fs.readFileSync(GOLD)); for (const k in g) ok(old[k] && Math.abs(old[k].rms - g[k].rms) < .002 && Math.abs(old[k].pk - g[k].pk) < .01, `${k} matches golden (rms ${g[k].rms})`); } }
  console.log(fails ? `\n${fails} FAILED` : '\nall passed'); process.exit(fails ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });
