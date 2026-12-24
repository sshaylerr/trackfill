// How hard the page works while the song plays, screen by screen, on a processor slowed four times (430x932 at 3x).
// node tools/perf/screens.cjs [url] [finish] [all]     (serve dist/web on port 8765 first; run it against the live build and the new one side by side)
// Prints the main thread's share of the time and the frames drawn per second. Below about 50 frames a second here, a phone will show it too.
const { chromium } = require('playwright');
(async () => {
  const [, , url = 'http://localhost:8765/', skin = 'mac', all] = process.argv;
  const b = await chromium.launch({ args: ['--autoplay-policy=no-user-gesture-required'] });
  const c = await b.newContext({ viewport: { width: 430, height: 932 }, deviceScaleFactor: 3, hasTouch: true, isMobile: true });
  const p = await c.newPage(), cdp = await c.newCDPSession(p);
  await p.goto(url, { waitUntil: 'load' }); await p.waitForTimeout(1500);
  await p.mouse.click(215, 466); await p.waitForTimeout(1200);   // tap to start the sound
  await p.evaluate(s => { WAKE.off = true; UI.pxSkin = s; applyTheme(); renderAll(); }, skin); await p.waitForTimeout(400);
  await cdp.send('Performance.enable');
  const read = async () => Object.fromEntries((await cdp.send('Performance.getMetrics')).metrics.map(m => [m.name, m.value]));
  await p.evaluate(() => { if (!T.playing) document.querySelector('#bPlay').click(); }); await p.waitForTimeout(600);
  await cdp.send('Emulation.setCPUThrottlingRate', { rate: 4 });
  const fx = (type, mode = 0) => `P.chans[82].fx=[newFx(${type},null,${mode})];syncChan(82);openFx(82,'mix')`;
  const screens = {
    'mixer EQ': "setConsole('punchy');UI.mixMode='eq';setView('mix')", 'EQ': fx(0), 'Compressor': fx(1), 'Limiter': fx(13), 'Clipper': fx(9),
    'Gate': fx(16), 'Ducker': fx(6), 'Multiband': fx(14), 'Shaper': fx(19),
    ...(all ? { 'pads': "setView('pads')", 'sound': "setView('sound')", 'timeline': "setView('seq')", 'mixer': "UI.mixMode='faders';setView('mix')" } : {}),
  };
  console.log(skin, 'playing:', await p.evaluate(() => !!T.playing));
  for (const name in screens) {
    await p.evaluate(js => { (0, eval)(js); renderAll(); }, screens[name]).catch(e => console.log(name, 'could not be opened:', e.message.slice(0, 80)));
    await p.waitForTimeout(700);
    const t0 = await p.evaluate(() => { window._n = 0; const f = () => { window._n++; window._r = requestAnimationFrame(f); }; f(); return performance.now(); }), a = await read();
    await p.waitForTimeout(2500);
    const z = await read(), [n, t1] = await p.evaluate(() => { cancelAnimationFrame(window._r); return [window._n, performance.now()]; }), s = (t1 - t0) / 1000;
    const share = (...k) => (100 * k.reduce((x, m) => x + z[m] - a[m], 0) / s).toFixed(0) + '%';
    console.log(`  ${name.padEnd(12)} busy ${share('TaskDuration')}  script ${share('ScriptDuration')}  layout ${share('RecalcStyleDuration', 'LayoutDuration')}  frames ${(n / s).toFixed(0)}/s`);
  }
  await b.close();
})();
