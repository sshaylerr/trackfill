// The sound browser's drawings of the factory presets, made ahead of time so the browser never renders them on the phone.
// Run after changing presets or the engine: ./build.sh && node tools/sbwaves/make.cjs && ./build.sh
// (A preset whose text no longer matches its drawing is drawn live, so a stale file is slower, never wrong.)
const { chromium } = require('playwright'), fs = require('fs'), path = require('path');
(async () => {
  const b = await chromium.launch(), p = await b.newPage();
  await p.goto('file://' + path.resolve(__dirname, '../../dist/trackfill.html')); await p.waitForTimeout(1500);
  const out = await p.evaluate(async () => { WAKE.off = true; const o = {}, pi = 0;
    // a plain pad and channel to play them on
    P.pads[pi] = Object.assign(P.pads[pi], { src: 'synth' }); P.chans[pi].fx = [];
    const put = (x, w) => { o[x.key] = [sbBakeSig(x), Math.round(w.dur * 100), [...w.bars].map(v => v.toString(16).padStart(2, '0')).join('')]; };
    for (const x of sbItems()) { if (x.kind === 'preset') put(x, await sbRender(x, pi)); else if (x.kit) { buildBuiltin(x.kit[0]); const s = SAMPLES.get(x.id); if (s) put(x, sbFromSample(s)); } }
    return o; });
  const keys = Object.keys(out).sort(), body = keys.map(k => `  ${JSON.stringify(k)}: ${JSON.stringify(out[k])}`).join(',\n');
  fs.writeFileSync(path.resolve(__dirname, '../../js/sbwaves.js'), `// made by tools/sbwaves/make.cjs: each factory preset's and built-in sound's drawing for the sound browser [text hash, length in 1/100 s, bars]\nconst SB_BAKED = {\n${body}\n};\n`);
  console.log(keys.length + ' drawings'); await b.close();
})();
