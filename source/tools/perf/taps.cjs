// From finger to note: fast taps on every pad while the song plays, on a processor slowed four times (430x932 at 3x).
// node tools/perf/taps.cjs [url] [finish] [slow]     (serve dist/web on port 8765 first)
// Prints how long a touch waited before its note was on its way to the engine, how many taps played nothing or the wrong pad, and the main thread's work per tap.
const { chromium } = require('playwright');
(async () => {
  const [, , url = 'http://localhost:8765/', skin = 'deskdark', slow = 4] = process.argv;
  const b = await chromium.launch({ args: ['--autoplay-policy=no-user-gesture-required'] });
  const c = await b.newContext({ viewport: { width: 430, height: 932 }, deviceScaleFactor: 3, hasTouch: true, isMobile: true });
  const p = await c.newPage(), cdp = await c.newCDPSession(p);
  await p.goto(url, { waitUntil: 'load' }); await p.waitForTimeout(1500);
  await p.mouse.click(215, 466); await p.waitForTimeout(1200);   // tap to start the sound
  await p.evaluate(s => { WAKE.off = true; UI.pxSkin = s; applyTheme(); UI.bank = 0; setView('pads'); renderAll(); }, skin); await p.waitForTimeout(500);
  await p.evaluate(() => { window.LOG = []; window.NOTE = null; const s = window.send; let t0 = 0;
    document.addEventListener('touchstart', e => { t0 = e.timeStamp; window.IN = performance.now(); }, true);
    window.send = m => { if (m.t === 'hit') LOG.push([m.pad, performance.now() - t0, IN - t0]); return s(m); }; });
  await cdp.send('Performance.enable');
  const busy = async () => { const m = Object.fromEntries((await cdp.send('Performance.getMetrics')).metrics.map(m => [m.name, m.value])); return m.TaskDuration; };
  const T0 = Date.now(); for (const play of [false, true]) {
    if (play) await p.evaluate(() => { if (!T.playing) document.querySelector('#bPlay').click(); }); await p.waitForTimeout(600);
    await cdp.send('Emulation.setCPUThrottlingRate', { rate: +slow }); await p.waitForTimeout(400);
    const at = await p.evaluate(() => [...document.querySelectorAll('#view .grid .pad')].map(e => { const r = e.getBoundingClientRect(); return [+e.dataset.cell, r.left + r.width / 2, r.top + r.height / 2]; }).filter(x => hasSound(P.pads[x[0]])));
    await p.evaluate(() => { LOG.length = 0; }); const b0 = await busy(), w0 = Date.now(), want = [];
    for (let k = 0; k < 4; k++) for (const [cell, x, y] of at) { want.push(cell); await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x, y }] }); await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] }); await p.waitForTimeout(45); }
    await p.waitForTimeout(300); const b1 = await busy(), w = (Date.now() - w0) / 1000, log = await p.evaluate(() => LOG), d = log.map(x => x[1]).sort((a, b) => a - b), q = log.map(x => x[2]).sort((a, b) => a - b), wrong = log.filter((x, i) => x[0] !== want[i]).length;
    const m = (a, f) => a.length ? a[Math.min(a.length - 1, Math.floor(a.length * f))].toFixed(1) : '-';
    console.log(`${skin} ${play ? 'playing' : 'stopped'}: ${want.length} taps, ${log.length} notes, ${wrong} on the wrong pad; touch to note ${m(d, .5)} ms (one in ten above ${m(d, .9)}, worst ${m(d, 1)}), of which waiting ${m(q, .5)} / ${m(q, .9)} / ${m(q, 1)}; main thread busy ${(100 * (b1 - b0) / w).toFixed(0)}%, ${want.length} taps in ${w.toFixed(1)} s`);
    await cdp.send('Emulation.setCPUThrottlingRate', { rate: 1 }); }
  await b.close();
})();
