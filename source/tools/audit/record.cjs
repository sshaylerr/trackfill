// recording what a finger does on an effect's screen:  node tools/audit/record.cjs [finish] [WxH]
// (a web server must serve dist/web: URL=http://localhost:8765/ by default)
// Real touches, with the song running and recording: a drag across the EQ writes both its controls as automation, playing it back moves them,
// Fine moves less, a tap on another handle switches the band while the d-pad is open, and undo takes a whole take back.
'use strict';
const { chromium } = require('playwright');
const [, , skin = 'deskdark', size = '430x932'] = process.argv, [W, H] = size.split('x').map(Number), URL = process.env.URL || 'http://localhost:8765/';
let bad = 0; const say = (ok, m) => { console.log((ok ? '  ✓ ' : '  ✗ ') + m); if (!ok) bad++; };
(async () => { const b = await chromium.launch({ args: ['--autoplay-policy=no-user-gesture-required'] }), c = await b.newContext({ viewport: { width: W, height: H }, deviceScaleFactor: 3, hasTouch: true, isMobile: true }), p = await c.newPage(); p.on('pageerror', e => say(false, 'page error: ' + e.message.slice(0, 200)));
  const cdp = await c.newCDPSession(p), touch = (type, x, y) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: type === 'touchEnd' ? [] : [{ x, y }] }), wait = ms => p.waitForTimeout(ms), ev = (f, a) => p.evaluate(f, a);
  const drag = async (x, y, dx, dy, steps = 24, ms = 25) => { await touch('touchStart', x, y); await wait(30); for (let i = 1; i <= steps; i++) { await touch('touchMove', x + dx * i / steps, y + dy * i / steps); await wait(ms); } await touch('touchEnd'); await wait(120); };
  const at = async id => ev(id => { const cv = document.querySelector('#view .pxscr canvas.fxc, #view .pxscr canvas'), g = [...document.querySelectorAll('#view .pxscr canvas')].find(k => k._grips); const r = g.getBoundingClientRect(), q = g._grips.find(k => k.id === id) || g._grips[0]; return { x: r.left + q.x, y: r.top + q.y, id: q.id, band: q.band, ids: g._grips.map(k => k.id) }; }, id);
  await p.goto(URL, { waitUntil: 'load' }); await wait(1200);
  await ev(sk => { document.querySelector('#gate')?.remove(); UI.pxSkin = sk; applyTheme(); renderAll(); ensureAudio(); }, skin); await wait(1500);
  await ev(() => { UI.countIn = 0; P.chans[0].fx = [newFx(FX_TYPES.EQ, null, 0)]; for (const s of P.scenes) for (const k in s.auto) if (k.startsWith('0.0.')) delete s.auto[k]; UI.eqBand = 1; syncChan(0); openFx(0, 'mix'); }); await wait(500);
  const g0 = await at(); const ids = g0.ids; say(ids.length >= 5, 'the EQ has handles: ' + ids.join(' '));
  const mid = ids.find(i => /3|mid$/i.test(i)) || ids[2], G = await at(mid);
  await touch('touchStart', G.x, G.y); await wait(40); await touch('touchEnd'); await wait(200);
  const band = await ev(() => UI.eqBand); say(band === G.band, `a touch on "${mid}" shows its band (${band})`);
  // record a take
  await ev(() => { T.rec = true; play(); }); await wait(900); say(await ev(() => T.playing && REP.playing), 'recording, song running');
  const G1 = await at(mid), n0 = await ev(() => JSON.stringify(P.chans[0].fx[0].p)); await drag(G1.x, G1.y, 70, -60, 30, 25);
  const rec = await ev(() => { const o = {}; for (const [i, s] of P.scenes.entries()) for (const k in s.auto) if (k.startsWith('0.0.')) o[i + ' ' + fxParams(P.chans[0].fx[0])[+k.split('.')[2]].n] = s.auto[k].map(q => [q.t, +q.v.toFixed(3)]); return o; });
  const keys = Object.keys(rec); say(keys.length === 2, 'both controls were written: ' + keys.map(k => `${k} (${rec[k].length} points)`).join(', '));
  for (const k of keys) { const v = rec[k].map(q => q[1]), up = v[v.length - 1] > v[0], ok = v.every((x, i) => !i || (up ? x >= v[i - 1] - 1e-6 : x <= v[i - 1] + 1e-6)); say(ok && rec[k].length >= 5 && rec[k].length < 200, `${k}: moves one way, ${v[0]} to ${v[v.length - 1]}, no more points than needed`);
    const t = rec[k].map(q => q[0]); say(t.every((x, i) => !i || x - t[i - 1] >= 3), `${k}: points at least 3 ticks apart`); }
  // a second take over the same bars replaces what was there
  await ev(() => { stop(); }); await wait(200); const before = await ev(() => { const s = P.scenes.find(s => Object.keys(s.auto).some(k => k.startsWith('0.0.'))); return Object.fromEntries(Object.entries(s.auto).filter(([k]) => k.startsWith('0.0.')).map(([k, a]) => [k, a.length])); });
  await ev(() => { T.rec = true; play(); }); await wait(900); const G2 = await at(mid); await drag(G2.x, G2.y, -60, 50, 30, 25); await ev(() => { stop(); T.rec = false; updateTransport(); }); await wait(200);
  const after = await ev(() => { const s = P.scenes.find(s => Object.keys(s.auto).some(k => k.startsWith('0.0.'))); return Object.entries(s.auto).filter(([k]) => k.startsWith('0.0.')).map(([k, a]) => { let flips = 0, last = 0; for (let i = 1; i < a.length; i++) { const d = Math.sign(+(a[i].v - a[i - 1].v).toFixed(4)); if (d && last && d !== last) flips++; if (d) last = d; } return [k, a.length, flips]; }); });
  say(after.every(a => a[2] <= 4), 'a second take replaces the first where it was played: ' + after.map(a => `${a[0]}: ${before[a[0]] || 0} then ${a[1]} points, ${a[2]} turns`).join('; '));
  // Fine
  await ev(() => { if (!UI.panel) togglePanel(); renderAll(); }); await wait(500);
  const dist = async fine => { await ev(f => { UI.fine = f; P.chans[0].fx[0].p = newFx(FX_TYPES.EQ, null, 0).p; syncChan(0); renderAll(); }, fine); await wait(250); const q = await at(mid), a = await ev(() => P.chans[0].fx[0].p.slice()); await drag(q.x, q.y, 40, 0, 12, 12); const z = await ev(() => P.chans[0].fx[0].p.slice()); return Math.max(...z.map((v, i) => Math.abs(v - a[i]))); };
  const d0 = await dist(0), d1 = await dist(1); await ev(() => { UI.fine = 0; }); say(d1 > 0 && d1 < d0 * .3, `Fine moves less: ${d1.toFixed(4)} instead of ${d0.toFixed(4)}`);
  // band switching with the d-pad open
  for (const id of ids.slice(0, 5)) { const q = await at(id); if (q.band == null) continue; await touch('touchStart', q.x, q.y); await wait(40); await touch('touchEnd'); await wait(180); const o = await ev(() => ({ b: UI.eqBand, n: document.querySelectorAll('#view .pxdev .kwin').length, over: document.querySelectorAll('#view .kwin.over').length, lit: ['Low', 'Lo-mid', 'Mid', 'Hi-mid', 'High'].indexOf(([...document.querySelectorAll('#view .pxdev .tk.on')].map(x => x.textContent.replace(/[^\w-]/g, '')).find(t => /^(Low|Lo-mid|Mid|Hi-mid|High)$/.test(t)) || '')) })); const ok = o.b === q.band && o.n > 3 && !o.over && o.lit === q.band; say(ok, `d-pad open: a touch on "${id}" shows band ${q.band}, its key lit` + (ok ? '' : ' ' + JSON.stringify(o))); }
  // one undo takes a drag back
  const u0 = await ev(() => JSON.stringify(P.chans[0].fx[0].p)), qz = await at(mid); await drag(qz.x, qz.y, 50, -40, 12, 12); const u1 = await ev(() => JSON.stringify(P.chans[0].fx[0].p)); await ev(() => undo()); await wait(200); const u2 = await ev(() => JSON.stringify(P.chans[0].fx[0].p)); say(u1 !== u0 && u2 === u0, 'one undo takes the whole drag back');
  await b.close(); console.log(bad ? `${bad} problem(s)` : 'all fine'); process.exit(bad ? 1 : 0); })();
