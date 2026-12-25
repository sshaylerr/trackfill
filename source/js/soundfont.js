'use strict';
/* Sound banks (SoundFont: .sf2, and .sf3, where the waves are squeezed). Lists the sounds a file holds and turns one of them into an instrument of the
   app's own: its waves back to back in one 16-bit stream, plus a table of zones the engine plays (dsp/layers.inc). Only the lists are read when a file is
   opened; waves are read when a sound is picked, so a bank of any size opens at once and only what is picked goes into a song. */
const SF_FRAMES = 9e6, SF_ZONES = 512;   // the most one sound may bring along: about 18 MB, 3½ minutes at full rate
const SF_DEF = (() => { const d = new Int32Array(61); d[8] = 13500; for (const k of [21, 23, 25, 26, 27, 28, 30, 33, 34, 35, 36, 38]) d[k] = -12000; d[56] = 100; d[58] = d[46] = d[47] = -1; return d; })();
const SF_OWN = new Set([0, 1, 2, 3, 4, 12, 45, 50, 46, 47, 54, 57, 58, 41, 43, 44, 53]);   // settings of a wave itself: a preset can't add to them
const sfSecs = tc => tc <= -11990 ? 0 : Math.min(100, Math.pow(2, tc / 1200)), sfHz = c => 8.1758 * Math.pow(2, c / 1200), sfId = (v, p) => String.fromCharCode(v.getUint8(p), v.getUint8(p + 1), v.getUint8(p + 2), v.getUint8(p + 3));
const sfText = (v, p, n) => { let s = ''; for (let i = 0; i < n; i++) { const c = v.getUint8(p + i); if (!c) break; s += c < 32 || c > 126 && c < 160 ? ' ' : String.fromCharCode(c); } return s.replace(/\s+/g, ' ').trim(); };

// what a file is known by: its lists, its size and a few looks at its waves, boiled down. The same file has the same mark every time, wherever it was opened from
function sfMark(size, views) { let a = 0x9E3779B9 ^ size, b = 0x85EBCA6B ^ size; for (const v of views) for (let i = 0, n = v.byteLength & ~3; i < n; i += 4) { const x = v.getUint32(i, true); a = Math.imul(a ^ x, 0x01000193); a ^= a >>> 15; b = Math.imul(b + x | 0, 0x2C1B3C6D); b ^= b >>> 13; }
  a = Math.imul(a ^ a >>> 16, 0x85EBCA6B); b = Math.imul(b ^ b >>> 14, 0xC2B2AE35) ^ a >>> 11; return ((a >>> 0) * 0x200000 + (b >>> 11)).toString(36).padStart(6, '0'); }

async function sfOpen(file) {
  const get = async (a, n) => new DataView(await file.slice(a, a + n).arrayBuffer()), h = await get(0, 12); if (h.byteLength < 12 || sfId(h, 0) !== 'RIFF' || sfId(h, 8) !== 'sfbk') throw new Error('That file isn’t a SoundFont');
  const B = { file, name: '', by: '', smpl: 0, smplLen: 0, list: [], T: {} }; let pd = null;
  for (let pos = 12, k = 0; pos + 12 <= file.size && k < 64; k++) { const c = await get(pos, 12), n = c.getUint32(4, true); if (sfId(c, 0) === 'LIST') { const t = sfId(c, 8);
      if (t === 'sdta') for (let p = pos + 12, e = Math.min(file.size, pos + 8 + n), j = 0; p + 8 <= e && j < 8; j++) { const s = await get(p, 8), m = s.getUint32(4, true); if (sfId(s, 0) === 'smpl') { B.smpl = p + 8; B.smplLen = Math.min(m, file.size - p - 8); } p += 8 + m + (m & 1); }
      else if (t === 'pdta') pd = await get(pos + 12, n - 4);
      else if (t === 'INFO' && n < 1e6) { const v = await get(pos + 12, n - 4); for (let p = 0; p + 8 <= v.byteLength;) { const id = sfId(v, p), m = Math.min(v.getUint32(p + 4, true), v.byteLength - p - 8); if (id === 'INAM') B.name = sfText(v, p + 8, m); if (id === 'ICOP') B.by = sfText(v, p + 8, m); p += 8 + m + (m & 1); } } }
    pos += 8 + n + (n & 1); }
  if (!pd || !B.smpl) throw new Error('That SoundFont is incomplete');
  for (let p = 0; p + 8 <= pd.byteLength;) { const m = Math.min(pd.getUint32(p + 4, true), pd.byteLength - p - 8); B.T[sfId(pd, p)] = new DataView(pd.buffer, pd.byteOffset + p + 8, m); p += 8 + m + (m & 1); }
  const T = B.T; for (const k of ['phdr', 'pbag', 'pgen', 'inst', 'ibag', 'igen', 'shdr']) if (!T[k]) throw new Error('That SoundFont is incomplete');
  for (let i = 0, n = Math.floor(T.phdr.byteLength / 38) - 1; i < n; i++) { const p = i * 38, a = T.phdr.getUint16(p + 24, true), b = T.phdr.getUint16(p + 38 + 24, true); if (b > a) B.list.push({ i: B.list.length, n: sfText(T.phdr, p, 20) || 'Sound', prog: T.phdr.getUint16(p + 20, true), bank: T.phdr.getUint16(p + 22, true), a, b }); }
  if (!B.list.length) throw new Error('That SoundFont has no sounds in it'); B.list.sort((x, y) => x.bank - y.bank || x.prog - y.prog); B.list.forEach((x, i) => { x.i = i; });
  const look = [pd]; for (const at of [0, .5, 1]) look.push(await get(B.smpl + Math.floor(Math.max(0, B.smplLen - 4096) * at), Math.min(4096, B.smplLen))); B.id = sfMark(file.size, look); return B;
}
// a rule: what a source (velocity, key, a wheel or pedal at rest) does to a setting. Wheels and pedals stand still here, so theirs are worked out once
const SF_REST = { 7: 100, 10: 64, 11: 127 }, SF_RULES = new Set([0, 7, 8, 9, 11, 26, 27, 28, 34, 35, 36, 37, 48, 51, 52]);
const sfConc = y => y >= .9999 ? 1 : Math.min(1, -40 / 96 * Math.log10(1 - y));
function sfSrc(c) { const i = c & 127, cc = c & 128, neg = c >> 8 & 1, bi = c >> 9 & 1, t = c >> 10 & 3; if (!cc && i === 0) return { k: 1 }; if (!cc && (i === 2 || i === 3)) return { c: (i === 2 ? 1 : 2) | neg << 2 | bi << 3 | t << 4 };
  let x = cc ? (SF_REST[i] || 0) / 127 : i === 14 ? .5 : i === 16 ? 2 / 127 : 0; if (neg) x = 1 - x; const y = x * 2 - 1, m = Math.abs(y), s = y < 0 ? -1 : 1; return { k: bi ? (t === 0 ? y : t === 1 ? s * sfConc(m) : t === 2 ? s * (1 - sfConc(1 - m)) : s) : t === 0 ? x : t === 1 ? sfConc(x) : t === 2 ? 1 - sfConc(1 - x) : x >= .5 ? 1 : 0 }; }
function sfMods(bag, mod, k, into) { const n = Math.floor(mod.byteLength / 10); for (let j = bag.getUint16(k * 4 + 2, true), e = Math.min(n, bag.getUint16(k * 4 + 6, true)); j < e; j++) { const s = mod.getUint16(j * 10, true), d = mod.getUint16(j * 10 + 2, true), a = mod.getInt16(j * 10 + 4, true), b = mod.getUint16(j * 10 + 6, true); if (d < 61) into.set(s + ':' + d + ':' + b, [s, d, a, b]); } return into; }
// the settings of the parts a to b of a list, the first one without a target being shared by all of them
function sfParts(bag, gen, a, b, target, mod) { const out = []; let all = null, rules = new Map(); const nb = Math.floor(bag.byteLength / 4), ng = Math.floor(gen.byteLength / 4);
  for (let k = a; k < b && k + 1 < nb; k++) { const g = new Map(all || []); let hit = -1; for (let j = bag.getUint16(k * 4, true), e = Math.min(ng, bag.getUint16(k * 4 + 4, true)); j < e; j++) { const o = gen.getUint16(j * 4, true); if (o > 60) continue; if (o === 43 || o === 44) g.set(o, [gen.getUint8(j * 4 + 2), gen.getUint8(j * 4 + 3)]); else g.set(o, gen.getInt16(j * 4 + 2, true)); if (o === target) { hit = gen.getUint16(j * 4 + 2, true); break; } }
    const r = mod ? sfMods(bag, mod, k, new Map(rules)) : rules; if (hit >= 0) out.push([hit, g, r]); else if (k === a) { all = g; rules = r; } } return out; }
const sfWave = (B, s) => { const v = B.T.shdr, p = s * 46; if (s < 0 || p + 92 > v.byteLength) return null; const u = o => v.getUint32(p + o, true), type = v.getUint16(p + 44, true); return { s, st: u(20), en: u(24), ls: u(28), le: u(32), sr: Math.max(400, Math.min(192000, u(36))), key: v.getUint8(p + 40), corr: v.getInt8(p + 41), type, vb: !!(type & 16) }; };
// every zone of a sound: what the instrument says, plus what the preset adds on top
function sfZones(B, i) { const P = B.list[i], T = B.T, out = [], ni = Math.floor(T.inst.byteLength / 22) - 1;
  for (const [ins, pg, pr] of sfParts(T.pbag, T.pgen, P.a, P.b, 41, T.pmod)) { if (ins >= ni) continue; const pk = pg.get(43) || [0, 127], pv = pg.get(44) || [0, 127];
    for (const [s, ig, ir] of sfParts(T.ibag, T.igen, T.inst.getUint16(ins * 22 + 20, true), T.inst.getUint16(ins * 22 + 42, true), 53, T.imod)) { const w = sfWave(B, s), ik = ig.get(43) || [0, 127], iv = ig.get(44) || [0, 127]; if (!w || w.type & 0x8000 || w.en <= w.st + 8) continue;
      const z = { klo: Math.max(pk[0], ik[0]), khi: Math.min(pk[1], ik[1]), vlo: Math.max(pv[0], iv[0]), vhi: Math.min(pv[1], iv[1]), w, g: Int32Array.from(SF_DEF) }; if (z.klo > z.khi || z.vlo > z.vhi) continue;
      for (const [k, v] of ig) if (typeof v === 'number') z.g[k] = v; for (const [k, v] of pg) if (typeof v === 'number' && !SF_OWN.has(k)) z.g[k] += v;
      const all = new Map([['1282:48:0', [1282, 48, 960, 0]]]); for (const [k, r] of ir) all.set(k, r); for (const [k, r] of pr) { const h = all.get(k); all.set(k, h ? [r[0], r[1], h[2] + r[2], r[3]] : r); }   // the instrument's rules replace, the preset's add
      z.r = []; z.va = 0; for (const [a, d, amt, b] of all.values()) { if (!amt || !SF_RULES.has(d)) continue; const x = sfSrc(a), y = sfSrc(b), k = amt * (x.k ?? 1) * (y.k ?? 1); if (!k) continue; if (d === 48 && a === 1282 && !b) { z.va += k; continue; } if (x.c == null && y.c == null) z.g[d] += Math.round(k); else z.r.push([d, x.c || 0, y.c || 0, k]); } out.push(z); } }
  return out; }
const sfLate = z => z.g[0] + z.g[4] * 32768, sfMoves = z => z.w.vb || z.r.some(r => r[0] === 0);   // how far in it starts; and whether velocity or the key moves that
const sfSpan = z => { const g = z.g, w = z.w; if (w.vb) return [w.st, w.en]; return [Math.max(0, w.st + (sfMoves(z) ? 0 : sfLate(z))), w.en + g[1] + g[12] * 32768]; };
// how many frames a squeezed wave comes to: its last page says so
async function sfVbFrames(B, w) { if (w.fr) return w.fr; const a = B.smpl + w.st, b = B.smpl + w.en, v = new DataView(await B.file.slice(Math.max(a, b - 70000), b).arrayBuffer()); for (let i = v.byteLength - 27; i >= 0; i--) if (v.getUint32(i, false) === 0x4f676753) { w.fr = v.getUint32(i + 6, true); break; } return w.fr || (w.fr = (w.en - w.st) * 6); }
// too big for a phone: first fewer velocities, then every other key's recording, then shorter ones
async function sfThin(B, Z, max) { const size = async Q => { const m = new Map(); for (const z of Q) { const [a, b] = sfSpan(z); m.set(z.w.vb ? 'v' + z.w.s : a + ':' + b, z.w.vb ? await sfVbFrames(B, z.w) : b - a); } let n = 0; for (const x of m.values()) n += x; return n; };
  const over = async Q => Q.length > SF_ZONES || await size(Q) > max; let cut = 0; if (!(await over(Z))) return { Z, cut };
  const keepV = vs => { const out = []; for (const z of Z) { const same = Z.filter(q => q.klo <= z.khi && q.khi >= z.klo), hits = vs.map(v => v >= z.vlo && v <= z.vhi); if (hits.some(Boolean)) { const lo = Math.min(...vs.filter((v, i) => hits[i])), hi = Math.max(...vs.filter((v, i) => hits[i])), i0 = vs.indexOf(lo), i1 = vs.indexOf(hi); if (same.length < 2) out.push(z); else out.push(Object.assign({}, z, { vlo: i0 ? Math.round((vs[i0 - 1] + lo) / 2) + 1 : 0, vhi: i1 < vs.length - 1 ? Math.round((hi + vs[i1 + 1]) / 2) : 127 })); } } return out; };
  const full = Z; for (const vs of [[40, 80, 112], [56, 104], [100]]) { Z = full; const q = keepV(vs); if (q.length) Z = q; if (!(await over(Z))) return { Z, cut }; }
  for (let r = 0; r < 4 && await over(Z); r++) { const ks = [...new Set(Z.map(z => z.klo + ':' + z.khi))].map(k => k.split(':').map(Number)).sort((a, b) => a[0] - b[0]); if (ks.length < 4) break; const drop = new Set(ks.filter((k, i) => i & 1).map(k => k.join(':'))), next = k => ks.find((q, i) => !(i & 1) && q[0] > k); const Q = [];
    for (const z of Z) { if (drop.has(z.klo + ':' + z.khi)) continue; const i = ks.findIndex(k => k[0] === z.klo && k[1] === z.khi), after = ks[i + 1]; Q.push(after ? Object.assign({}, z, { khi: Math.max(z.khi, after[1]) }) : z); } Z = Q; }
  if (await over(Z)) cut = max; return { Z: Z.slice(0, SF_ZONES), cut }; }

// one sound of an open bank, as an instrument. vorbis: turns a squeezed wave's bytes into 16-bit mono; stop: asked between waves, true gives the sound up
async function sfBake(B, i, vorbis, max = SF_FRAMES, sec = 0, stop = null) {
  const it = B.list[i], drum = it.bank === 128 || it.bank === 120, all = sfZones(B, i); if (!all.length) throw new Error('That sound is empty'); const { Z, cut } = await sfThin(B, all, max);
  const rates = new Map(); for (const z of Z) rates.set(z.w.sr, (rates.get(z.w.sr) || 0) + 1); const sr = Math.max(8000, [...rates].sort((a, b) => b[1] - a[1])[0][0]);
  const waves = new Map(), parts = []; let at = 0, share = cut ? Math.floor(cut / Math.max(1, new Set(Z.map(z => sfSpan(z).join())).size)) : 0;
  for (const z of Z) { const [a, b] = sfSpan(z), k = a + ':' + b; let q = waves.get(k); if (!q) { if (stop && stop()) throw new Error('dropped'); let d; if (z.w.vb) { d = await vorbis(new Uint8Array(await B.file.slice(B.smpl + a, B.smpl + b).arrayBuffer())); q = { base: 0 }; } else { d = new Int16Array(await B.file.slice(B.smpl + a * 2, B.smpl + Math.min(b * 2, B.smplLen & ~1)).arrayBuffer()); q = { base: a }; }
      const same = Z.filter(y => sfSpan(y).join(':') === k), lo = same.every(y => (y.g[54] & 3) === 1); let n = d.length; if (lo) { const e = Math.max(...same.map(y => sfLoop(y, q.base, n)[1])); if (e > 16) n = Math.min(n, e); } else { while (n > 64 && Math.abs(d[n - 1]) < 4) n--; }
      const top = share || (sec && !lo ? Math.round(sec * z.w.sr) : 0); if (top && n > top) { n = top; const f = Math.min(sec ? z.w.sr * 2 : 2000, n >> 1); d = d.slice(0, n); for (let j = 0; j < f; j++) d[n - 1 - j] = Math.round(d[n - 1 - j] * j / f); } q.at = at; q.n = n; parts.push(d.subarray(0, n)); at += n; waves.set(k, q); }
    z.q = q; }
  const data = new Int16Array(at); { let p = 0; for (const d of parts) { data.set(d, p); p += d.length; } }
  const lo = Math.min(...Z.map(z => z.klo)), hi = Math.max(...Z.map(z => z.khi)), r3 = x => Math.round(x * 1e4) / 1e4, zn = [];
  for (const z of Z) { const g = z.g, w = z.w, q = z.q; if (q.n < 4) continue; const key = Math.max(z.klo, Math.min(z.khi, g[58] >= 0 ? g[58] : w.key > 127 ? 60 : w.key)), root = g[58] >= 0 ? g[58] : w.key > 127 ? 60 : w.key, mid = Math.round((z.klo + z.khi) / 2); let [ls, le] = sfLoop(z, q.base, q.n), lm = g[54] & 3; if (lm === 2) lm = 0; let st = sfMoves(z) ? Math.max(0, Math.min(q.n - 4, sfLate(z))) : 0; if (le - ls < 2) { ls = le = 0; lm = 0; } else if (lm && st >= le) st = ls;
    const pan = Math.max(-1, Math.min(1, g[17] / 500)), th = (pan + 1) * Math.PI / 4, scl = (g[46] >= 0 ? 0 : g[56] / 100), tn = g[51] + (g[52] + w.corr) / 100 + 12 * Math.log2(w.sr / sr) + (g[46] >= 0 ? (g[46] - root) * g[56] / 100 : 0), kc = 60 - mid;
    const o = { root: root - 48, lo: (!drum && z.klo === lo ? 0 : z.klo) - 48, hi: (!drum && z.khi === hi ? 127 : z.khi) - 48, vlo: z.vlo <= 1 ? 0 : r3((z.vlo - .5) / 127), vhi: z.vhi >= 127 ? 1.01 : r3((z.vhi + .5) / 127), st: q.at, en: q.at + q.n, ls: lm ? q.at + ls : 0, le: lm ? q.at + le : 0, g: r3(Math.pow(10, -Math.max(0, Math.min(1440, g[48])) * .4 / 200)),
      x: [Math.SQRT2 * Math.cos(th), Math.SQRT2 * Math.sin(th), tn, scl, sfSecs(g[33]), sfSecs(g[34]), sfSecs(g[35] + g[39] * kc), Math.max(.001, sfSecs(g[36] + g[40] * kc)), g[37] >= 1000 ? 0 : Math.pow(10, -Math.max(0, g[37]) / 200), lm, st].map(r3) };
    if (o.x[4] < .002) o.x[4] = 0; const fc = Math.min(20000, sfHz(g[8])); if (fc < 19000 || g[11] || g[7]) o.f = [fc, Math.max(.5, Math.pow(10, (Math.max(0, Math.min(960, g[9])) / 10 - 3.01) / 20)), g[11], g[7], sfSecs(g[25]), sfSecs(g[26]), sfSecs(g[27] + g[31] * kc), Math.max(.001, sfSecs(g[28] + g[32] * kc)), 1 - Math.max(0, Math.min(1000, g[29])) / 1000].map(r3);
    if (z.r.length) o.m = z.r.slice(0, 6); zn.push(o); z.o = o; z.key = key; }
  if (!zn.length) throw new Error('That sound is empty');
  // an even level: how loud a firm note in the middle comes out, all its zones together
  const at60 = Z.filter(z => z.o && z.vlo <= 100 && z.vhi >= 100), near = at60.length ? at60 : Z.filter(z => z.o), k0 = near.reduce((a, z) => { const d = z.klo > 60 ? z.klo - 60 : z.khi < 60 ? 60 - z.khi : 0; return d < a[0] ? [d, Math.max(z.klo, Math.min(z.khi, 60))] : a; }, [999, 60])[1]; let e = 0, pk = 0;
  for (const z of near) if (z.klo <= k0 && z.khi >= k0) { const o = z.o, n = Math.min(o.en - o.st, Math.round(sr * .6)); let s = 0, p = 0, best = 0, w = Math.round(sr * .15), run = 0; for (let j = 0; j < n; j++) { const v = data[o.st + j] / 32768, a = Math.abs(v); if (a > p) p = a; run += v * v; if (j >= w) { const u = data[o.st + j - w] / 32768; run -= u * u; } if (run > best) best = run; } s = best / Math.min(w, n); e += s * o.g * o.g * (o.x[0] * o.x[0] + o.x[1] * o.x[1]) / 2; pk += p * o.g * Math.max(o.x[0], o.x[1]); }
  const G = Math.max(.05, Math.min(12, Math.min(.2 / Math.sqrt(e + 1e-9), 1.3 / (pk + 1e-6)))); for (const o of zn) o.g = r3(o.g * G);
  const main = near.find(z => z.klo <= k0 && z.khi >= k0) || Z[0]; for (const z of Z) if (z.o && z.va !== main.va) (z.o.m = (z.o.m || []).slice(0, 5)).push([48, 21, 0, z.va - main.va]);   // how velocity moves this layer against the others; the pad's own Velocity does the rest
  const rel = Math.max(...near.filter(z => z.klo <= k0 && z.khi >= k0).map(z => sfSecs(z.g[38])), .01), vib = main.g[6] ? { hz: Math.round(Math.max(.1, Math.min(20, sfHz(main.g[24]))) * 100) / 100, c: main.g[6], dl: sfSecs(main.g[23]) } : null;
  return { name: it.n, sr, ch: 1, frames: data.length, data, zn, inf: { rel: r3(Math.min(8, rel * .5)), drum: drum ? 1 : 0, vib }, cuts: [...waves.values()].map(q => [q.at, q.n]) };
}
const sfLoop = (z, base, n) => { const g = z.g, w = z.w, off = w.vb ? 0 : base; return [Math.max(0, Math.min(n, w.ls - off + g[2] + g[45] * 32768)), Math.max(0, Math.min(n, w.le - off + g[3] + g[50] * 32768))]; };
// zones from a file or the device's store: only as many as the engine takes, every number a sane one, every place inside the wave
function insZonesClean(Z, frames) { if (!Array.isArray(Z) || !Z.length) return null; const n = (v, lo, hi, d) => typeof v === 'number' && isFinite(v) ? Math.max(lo, Math.min(hi, v)) : d, out = [];
  for (const z of Z.slice(0, SF_ZONES)) { if (!z || typeof z !== 'object' || !Array.isArray(z.x)) continue; const st = Math.floor(n(z.st, 0, frames - 2, 0)), en = Math.floor(n(z.en, st + 2, frames, frames)), ls = Math.floor(n(z.ls, 0, en, 0)), le = Math.floor(n(z.le, 0, en, 0)), X = [[0, 2, 1], [0, 2, 1], [-120, 120, 0], [-12, 12, 1], [0, 20, 0], [0, 60, 0], [0, 60, 0], [.001, 200, 1], [0, 1, 1], [0, 3, 0], [0, 1e8, 0]], F = [[20, 20000, 20000], [.3, 100, .7071], [-12000, 12000, 0], [-12000, 12000, 0], [0, 20, 0], [0, 60, 0], [0, 60, 0], [.001, 200, 1], [0, 1, 1]];
    const o = { root: n(z.root, -48, 80, 12), lo: n(z.lo, -48, 80, -48), hi: n(z.hi, -48, 80, 79), vlo: n(z.vlo, 0, 1.01, 0), vhi: n(z.vhi, 0, 1.01, 1.01), st, en, ls: ls >= st && le > ls + 1 ? ls : 0, le: ls >= st && le > ls + 1 ? le : 0, g: n(z.g, 0, 32, 1), x: X.map(([a, b, d], i) => n(z.x[i], a, b, d)) }; if (!o.le) o.x[9] = 0; if (Array.isArray(z.f)) o.f = F.map(([a, b, d], i) => n(z.f[i], a, b, d));
    if (Array.isArray(z.m)) { const m = z.m.slice(0, 6).filter(r => Array.isArray(r) && SF_RULES.has(r[0])).map(r => [r[0], n(r[1], 0, 63, 0) | 0, n(r[2], 0, 63, 0) | 0, n(r[3], -24000, 24000, 0)]); if (m.length) o.m = m; } out.push(o); }
  return out.length ? out : null; }
if (typeof module !== 'undefined') module.exports = { sfOpen, sfMark, sfZones, sfBake, sfParts, sfWave, sfVbFrames, sfThin, insZonesClean, SF_FRAMES };
