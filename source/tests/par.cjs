// The whole of run.cjs, split by section over a few processes at once: node tests/par.cjs [processes] [words from section names]
// Every section stands alone except for the lines at the top level (the demo song and its render), which each process does for itself.
const fs = require('fs'), path = require('path'), os = require('os'), { spawn } = require('child_process');
const src = fs.readFileSync(path.join(__dirname, 'run.cjs'), 'utf8'), A = src.indexOf('(async () => {') + 14, Z = src.indexOf("  console.log(fails ?");
const parts = src.slice(A, Z).split(/\n(?=  console\.log\(')/).filter(s => s.trim()), name = s => (/console\.log\('([^']*)'/.exec(s) || [])[1];
const args = process.argv.slice(2), N = +args[0] > 0 ? +args.shift() : Math.min(4, os.cpus().length), want = args.map(a => a.toLowerCase());
const top = parts.find(s => name(s) === 'demo song').split('\n').filter(l => /^  const /.test(l)).join('\n');
const list = parts.filter(s => !want.length || want.some(w => name(s).toLowerCase().includes(w)));
const LONG = { 'every effect and mode': 9, 'demo song': 6, synth: 6, 'synth to effects': 4, 'rhythm effects': 5, mixer: 8, golden: 5, console: 14, 'console, first version': 6, 'drum synth': 5, 'granular synth': 5, 'instruments': 5, 'wavetable synth': 5 }, jobs = Array.from({ length: N }, () => ({ w: 0, s: [] }));
list.map(s => [LONG[name(s)] || 1 + s.length / 6000, s]).sort((x, y) => y[0] - x[0]).forEach(([w, s]) => { const j = jobs.reduce((x, y) => y.w < x.w ? y : x); j.w += w; j.s.push(s); });
let bad = 0, left = 0; const t0 = Date.now(), files = [];
jobs.filter(j => j.s.length).forEach((j, i) => { left++; const own = j.s.some(s => name(s) === 'demo song'), body = src.slice(0, A) + '\n' + (own ? '' : top + '\n') + parts.filter(s => j.s.includes(s)).map(s => `  { const _t = Date.now();\n`.replace(/^/, name(s) === 'demo song' ? '  //' : '') + s + (name(s) === 'demo song' ? '' : `\n  console.log('    (' + ((Date.now() - _t) / 1000).toFixed(0) + ' s)'); }`)).join('\n') + '\n' + src.slice(Z);
  const f = path.join(__dirname, `.part${i}-${process.pid}.cjs`); files.push(f); fs.writeFileSync(f, body); let out = ''; const p = spawn(process.execPath, [f], { cwd: path.join(__dirname, '..') });
  p.stdout.on('data', d => { out += d; }); p.stderr.on('data', d => { out += d; });
  p.on('close', c => { fs.unlinkSync(f); console.log(`--- part ${i + 1}, ${((Date.now() - t0) / 1000).toFixed(0)} s\n` + out); if (c) bad++; if (!--left) { console.log(bad ? `${bad} part(s) FAILED` : `all ${list.length} sections passed, ${((Date.now() - t0) / 1000).toFixed(0)} s`); process.exit(bad ? 1 : 0); } }); });
