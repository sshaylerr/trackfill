// The largest functions of an engine build. Safari's optimising compiler leaves a WebAssembly function of more than about 100 KB alone for good (it runs
// two to three times slower, for ever), so the build stops well before that. node tools/perf/fnsize.cjs <wasm> … [LIST=n]
const fs = require('fs'), LIMIT = 90000, N = +process.env.LIST || 0; let bad = false;
for (const f of process.argv.slice(2)) { const b = fs.readFileSync(f); let p = 8; const leb = () => { let r = 0, s = 0, x; do { x = b[p++]; r |= (x & 127) << s; s += 7; } while (x & 128); return r >>> 0; };
  const names = new Map(), sizes = []; let imports = 0;
  while (p < b.length) { const id = b[p++], len = leb(), end = p + len;
    if (id === 2) { const n = leb(); for (let i = 0; i < n; i++) { p += leb(); p += leb(); const k = b[p++]; if (k === 0) { leb(); imports++; } else throw new Error('an import that is not a function'); } }
    else if (id === 10) { const n = leb(); for (let i = 0; i < n; i++) { const z = leb(); sizes.push(z); p += z; } }
    else if (id === 0) { const l = leb(), nm = b.toString('utf8', p, p + l); p += l; if (nm === 'name') while (p < end) { const sub = b[p++], sl = leb(), se = p + sl; if (sub === 1) { const n = leb(); for (let i = 0; i < n; i++) { const ix = leb(), z = leb(); names.set(ix, b.toString('utf8', p, p + z)); p += z; } } p = se; } }
    p = end; }
  const top = sizes.map((z, i) => [z, names.get(i + imports) || '#' + i]).sort((x, y) => y[0] - x[0]);
  console.log(`${f}: ${(b.length / 1024).toFixed(0)} KB, largest function ${top[0][1].split('(')[0]} ${(top[0][0] / 1000).toFixed(1)} KB`); for (const [z, n] of top.slice(0, N)) console.log(String(z).padStart(8), n.slice(0, 100));
  if (top[0][0] > LIMIT) { bad = true; console.error(`${top.filter(t => t[0] > LIMIT).map(t => t[1]).join(', ')}: too large for Safari to optimise. Keep the compiler from folding other functions into it (NOINL)`); } }
process.exit(bad ? 1 : 0);
