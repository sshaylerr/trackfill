// A small SoundFont made from scratch, for the tests: two sounds with layers and a loop, a drum kit, and one that points past the end of everything
const w16 = v => [v & 255, v >> 8 & 255], w32 = v => [v & 255, v >>> 8 & 255, v >>> 16 & 255, v >>> 24 & 255], str = (s, n) => Array.from({ length: n }, (_, i) => i < s.length ? s.charCodeAt(i) : 0);
const chunk = (id, b) => [...str(id, 4), ...w32(b.length), ...b, ...(b.length & 1 ? [0] : [])], list = (id, parts) => chunk('LIST', [...str(id, 4), ...parts.flat()]);
// more: that many further sounds, named Extra 1, Extra 2 and so on. first: what the first sound is called
function sfMake(more = 0, first = 'Two Layers') {
  const SR = 24000, hz = 261.6256, per = SR / hz, waves = [], add = (n, f) => { const d = new Int16Array(n); for (let i = 0; i < n; i++) d[i] = Math.round(f(i) * 20000); waves.push(d); return waves.length - 1; };
  const P = 20 * per, L0 = 2000, sine = add(9000, i => Math.sin(2 * Math.PI * i / per)), sq = add(9000, i => Math.sin(2 * Math.PI * i / per) > 0 ? .5 : -.5), hit = add(3000, i => Math.exp(-i / 400) * Math.sin(2 * Math.PI * i / 120));
  const pcm = [], sh = []; for (const [k, d] of waves.entries()) { const st = pcm.length; for (const x of d) pcm.push(x); for (let i = 0; i < 46; i++) pcm.push(0); sh.push([['Sine', 'Square', 'Hit'][k], st, st + d.length, st + (k === hit ? 8 : L0), st + (k === hit ? 9 : L0 + Math.round(P)), SR, 60, 0]); }
  // instruments: zones as lists of [generator, amount or [lo, hi]]
  const inst = [['Layers', [[[43, [0, 127]], [44, [0, 79]], [54, 1], [38, -2400], [53, sine]], [[43, [0, 127]], [44, [80, 127]], [54, 1], [38, -2400], [53, sq]]]], ['Kit', [[[43, [36, 36]], [58, 36], [53, hit]], [[43, [38, 40]], [58, 38], [53, hit]]]], ['Broken', [[[43, [0, 127]], [53, 77]], [[43, [90, 20]], [0, 32000], [53, sine]]]]];
  const pres = [[first, 0, 0, 0], ['Broken', 1, 0, 2], ['Small Kit', 0, 128, 1], ...Array.from({ length: more }, (_, i) => ['Extra ' + (i + 1), i % 128, 1 + (i >> 7), i & 1])];
  const gen = q => q.flatMap(([g, a]) => [...w16(g), ...(Array.isArray(a) ? [a[0], a[1]] : w16(a & 65535))]);
  const phdr = [], pbag = [], pgen = []; pres.forEach(([n, prog, bank, i]) => { phdr.push(...str(n, 20), ...w16(prog), ...w16(bank), ...w16(pbag.length / 4), ...w32(0), ...w32(0), ...w32(0)); pbag.push(...w16(pgen.length / 4), ...w16(0)); pgen.push(...gen([[41, i]])); }); phdr.push(...str('EOP', 20), 0, 0, 0, 0, ...w16(pbag.length / 4), ...w32(0), ...w32(0), ...w32(0)); pbag.push(...w16(pgen.length / 4), 0, 0); pgen.push(0, 0, 0, 0);
  const ih = [], ibag = [], igen = []; for (const [n, zs] of inst) { ih.push(...str(n, 20), ...w16(ibag.length / 4)); for (const z of zs) { ibag.push(...w16(igen.length / 4), 0, 0); igen.push(...gen(z)); } } ih.push(...str('EOI', 20), ...w16(ibag.length / 4)); ibag.push(...w16(igen.length / 4), 0, 0); igen.push(0, 0, 0, 0);
  const shdr = sh.flatMap(([n, a, b, c, d, r, k, t]) => [...str(n, 20), ...w32(a), ...w32(b), ...w32(c), ...w32(d), ...w32(r), k, t, ...w16(0), ...w16(1)]).concat(str('EOS', 46)), mod = Array(10).fill(0);
  const body = [...str('sfbk', 4), ...list('INFO', [chunk('ifil', [2, 0, 1, 0]), chunk('isng', str('Tests', 6)), chunk('INAM', str('Test bank', 10))]), ...list('sdta', [chunk('smpl', pcm.flatMap(x => w16(x & 65535)))]),
    ...list('pdta', [chunk('phdr', phdr), chunk('pbag', pbag), chunk('pmod', mod), chunk('pgen', pgen), chunk('inst', ih), chunk('ibag', ibag), chunk('imod', mod), chunk('igen', igen), chunk('shdr', shdr)])];
  return Uint8Array.from([...str('RIFF', 4), ...w32(body.length), ...body]); }
module.exports = { sfMake };
