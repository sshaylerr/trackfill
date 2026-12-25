// UI smoke crawl, part of every safety pass:  node tools/audit/smoke.cjs   (after ./build.sh)
// Drives the built app in a headless browser at three phone sizes and checks, from a user's side:
//   1. it starts with no script errors, and every page, Sound page (sample, drum, each synth engine), effect device and menu opens without one
//   2. nothing is wider than the screen, and the transport and tab bar never move between pages (no reflow)
//   3. the d-pad reaches every control on every page and menu it visits (from the default spot, using only the arrows)
//   4. a long play leaves no growing pile of page elements or memory, and no errors
'use strict';
const { chromium } = require('playwright'), path = require('path'), http = require('http'), fs = require('fs');
const HTML = process.env.TF_HTML || path.join(__dirname, '../../dist/trackfill.html');   // served over http: a page opened from a file can't load the audio worklet
let fails = 0; const ok = (c, m) => { console.log((c ? '  ✓ ' : '  ✗ ') + m); if (!c) fails++; };
const QUICK = process.argv.includes('--quick');   // deploy.sh: one phone size, no long play
const ANDROID = { label: 'Android phone (Chrome)', userAgent: 'Mozilla/5.0 (Linux; Android 14; Pixel 7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Mobile Safari/537.36', dpr: 2.625, mobile: true };
const SIZES = (QUICK ? [[390, 844]] : [[375, 667], [390, 844], [430, 932], [412, 915, ANDROID], [360, 780, Object.assign({}, ANDROID, { label: 'small Android phone (Chrome)', dpr: 3 })], [390, 844, null, true], [375, 667, null, true]]).filter(s => !process.env.TF_SIZE || s[0] + (s[3] ? 'd' : '') === process.env.TF_SIZE);   // TF_SIZE=430: one size only (390d: with the d-pad open), so the sizes can run side by side; TF_SKIN=mac: in that finish

// runs inside the page: every state the crawl visits, as [name, setup]
const crawl = async () => {
  const sl = ms => new Promise(r => setTimeout(r, ms)), out = { errs: [], wide: [], moved: [], unreached: [], blurry: [], cut: [], text: [], states: 0, menus: 0, navd: 0, navs: 0 };
  const bars = () => ['#top', '#tabs'].map(s => { const e = document.querySelector(s); if (!e) return s + ':none'; const r = e.getBoundingClientRect(); return [s, Math.round(r.top), Math.round(r.height), Math.round(r.width)].join(':'); }).join(' ');
  const base = bars();
  const reach = () => { const items = navItems(); if (items.length < 2) return [];
    const sig = el => { const r = el.getBoundingClientRect(), o = (el.closest('#view') || document.body).getBoundingClientRect(); return el.tagName + '|' + Math.round(r.left - o.left) + ',' + Math.round(r.top - o.top); }, got = new Set(), isig = new Map(items.map(el => [el, sig(el)]));   /* a part rebuilt on the way (the Pads page's knobs follow the pad the d-pad lands on) still counts where it stands */
    const seen = new Set(), q = [navDefault() || items[0]]; seen.add(q[0]); got.add(sig(q[0])); const keep = NAV.el;
    while (q.length) { const el = q.shift(); for (const d of ['up', 'down', 'left', 'right']) { NAV.el = el; NAV.mode = 'nav'; el.scrollIntoView({ block: 'nearest' }); navMove(d); const n = NAV.el; if (n && !seen.has(n)) { seen.add(n); got.add(sig(n)); q.push(n); } } }
    out.navd += seen.size; out.navs++; setNav(keep, true); window.scrollTo(0, 0); document.querySelectorAll('.scr, #sheet .card').forEach(s => { s.scrollTop = 0; });
    return items.filter(el => !seen.has(el) && !got.has(isig.get(el))).map(el => (el.getAttribute('aria-label') || el.textContent || el.className || el.tagName).trim().replace(/\s+/g, ' ').slice(0, 30)); };
  // text that doesn't fit its box: wider than it (cut or ellipsised) or taller (clipped tops and tails)
  const MG = new OffscreenCanvas(8, 8).getContext('2d');
  const textCut = name => { for (const el of document.querySelectorAll('#view *, #top *, #tabs *, #sheet:not([hidden]) *')) {
      if (![...el.childNodes].some(n => n.nodeType === 3 && n.textContent.trim())) continue; const r = el.getBoundingClientRect(); if (!r.width || r.bottom < 0 || r.top > innerHeight) continue;
      const cs = getComputedStyle(el); if (cs.visibility === 'hidden' || +cs.opacity === 0) continue; const clipX = cs.overflowX !== 'visible' || cs.textOverflow === 'ellipsis', clipY = cs.overflowY !== 'visible';
      MG.font = cs.fontSize + ' ' + cs.fontFamily; const m = MG.measureText('x'), room = 2 + Math.max(0, (m.fontBoundingBoxAscent + m.fontBoundingBoxDescent - parseFloat(cs.fontSize)) / 2);   // a font's own box is taller than its letters
      const wide = clipX && el.scrollWidth > el.clientWidth + 1, tall = !el.matches('.sname b') && !/^[−+]$/.test(el.textContent.trim()) && clipY && cs.overflowY !== 'auto' && cs.overflowY !== 'scroll' && el.scrollHeight > el.clientHeight + room;
      if (wide && !tall && cs.textOverflow === 'ellipsis' && el.closest('.lt, .shTitle') && el.scrollWidth < el.clientWidth * 1.12) continue;   // a window's title or a list's second line may end in … on the smallest phone
      if (wide || tall) out.text.push(`${name}: "${el.textContent.trim().replace(/\s+/g, ' ').slice(0, 24)}" ${wide ? `${el.scrollWidth}>${el.clientWidth}w` : `${el.scrollHeight}>${el.clientHeight}h`} (${el.tagName.toLowerCase()}${el.className && typeof el.className === "string" ? "." + el.className.replace(/ /g, ".") : ""} ${el.style.fontSize})`); } };
  const check = async (name, dpad = true) => { out.states++; textCut(name);
    const W = innerWidth, sw = Math.max(document.documentElement.scrollWidth, document.body.scrollWidth); if (sw > W + 1) out.wide.push(`${name} (${sw}px)`);
    if (!UI.sheet && bars() !== base) out.moved.push(name);
    if (!UI.sheet) for (const tb of document.querySelectorAll('#view .toolbar')) { const R = tb.getBoundingClientRect(); for (const k of tb.children) { const r = k.getBoundingClientRect(); if (r.width && r.right > R.right + 1) out.cut.push(`${name}: ${(k.getAttribute('aria-label') || k.textContent || k.className).trim().slice(0, 16)}`); } }   // a toolbar key cut off at the edge
    for (const cv of document.querySelectorAll('canvas')) { const r = cv.getBoundingClientRect(), d = !isPx() && cv.closest('.sd, .pdsp:not(:has(.mix))') ? Math.min(2, devicePixelRatio) : devicePixelRatio;  /* the Sound page's big display draws at most two pixels per point, to keep the phone cool (the pixel look draws at the screen's own pixels so its steps land on them); pixel art drawn small and shown pixelated on purpose is skipped */ if (!r.width || !cv.width || cv.width < 8 || cv.closest('.pix') || cv.closest('.gone') || getComputedStyle(cv).imageRendering === 'pixelated') continue;   // a pixel screen is drawn at one point per pixel on purpose   // a canvas shown at its drawn size: no stretch (overlays line up, lines stay sharp)
      if (Math.abs(r.width * d - cv.width) > d + .5 || Math.abs(r.height * d - cv.height) > d + .5) out.blurry.push(`${name} ${cv.className || 'canvas'} ${r.width.toFixed(1)}×${r.height.toFixed(1)} drawn ${(cv.width / d).toFixed(1)}×${(cv.height / d).toFixed(1)}`); }
    if (dpad) { let u = reach(); if (u.length) { await sl(250); u = reach(); }   /* a page that redrew itself halfway is walked once more */ if (u.length) out.unreached.push(`${name}: ${u.slice(0, 4).join(' | ')}${u.length > 4 ? ` (+${u.length - 4})` : ''}`); } };
  const at = async (name, f, dpad) => { if (window.TF_ONLY && !new RegExp(window.TF_ONLY).test(name)) return; try { await f(); await sl(60); await check(name, dpad); } catch (e) { out.errs.push(name + ': ' + e.message); } };
  // long names, as people name things (pads hold 12 characters): nothing may be cut off
  ['Supersaw Pad', 'Jump Up Wobb', 'Rave Stab', 'Chorus Strng', 'Open Hat', 'Reese Bass 2'].forEach((n, i) => { P.pads[i].name = n; }); ['Chorus', 'Bridge', 'Drop 2'].forEach((n, i) => { if (P.scenes[i]) P.scenes[i].name = n; }); renderAll();
  for (const v of ['pads', 'seq', 'mix']) await at(v, () => setView(v));
  // the bank of played effects: its pads, its display on the mix, its rows on the timeline; and the pads being muted by tap
  await at('played effects', () => { setView('pads'); bankSet(4); renderAll(); }); await at('played effects, timeline', () => { P.scenes[UI.scene].notes[70] = [{ t: 0, len: 96, p: 0, v: .9 }]; UI.tl.lane = 'notes'; UI.tl.mode = 'bank'; setView('seq'); renderView(); }); delete P.scenes[UI.scene].notes[70]; bankSet(0);
  await at('muting pads', () => { UI.muteTap = true; P.chans[1].mute = true; setView('pads'); renderAll(); }); UI.muteTap = false; P.chans[1].mute = false;
  await at('mix, a pad straight to the speaker', () => { P.chans[1].out = TF.SPEAKER; renderAll(); setView('mix'); }); P.chans[1].out = MASTER; renderAll();
  await at('seq keys', () => { setView('seq'); UI.tl.mode = 'keys'; renderView(); }); UI.tl.mode = 'bank';
  await at('seq automation', () => { UI.tl.lane = 'auto'; renderView(); }); UI.tl.lane = 'notes';
  // Sound pages: a sample pad, a drum pad, and one pad per synth engine
  const samplePad = P.pads.findIndex(p => p.src !== 'synth' && p.src !== 'drum' && p.sample); UI.pad = samplePad; setView('sound');
  for (let k = 0; k < SND_PAGES.length; k++) await at('sound ' + SND_PAGES[k], () => { UI.snd = k; renderView(); });
  { const cut = P.pads.findIndex(p => p.chop && p.chop.on); if (cut >= 0) { UI.pad = cut; for (let k = 0; k < SND_PAGES.length; k++) await at('chopped, ' + SND_PAGES[k], () => { UI.snd = k; renderView(); }); await at('tap to chop', () => { UI.snd = PG.CHOP; renderView(); tapChopArm(cut); }); tapChopEnd(true); } }
  { const none = P.pads.findIndex(p => !padUsed(p)); if (none >= 0) { UI.pad = none; await at('empty pad', () => { UI.snd = 0; renderView(); }); } }
  const drumPad = P.pads.findIndex(p => p.src === 'drum'); if (drumPad >= 0) { UI.pad = drumPad; await at('drum page', () => { UI.snd = 0; renderView(); }); for (const [n, k] of [['env', PG.AMP], ['filter', PG.FILTER], ['mix', PG.MIX]]) await at('drum ' + n, () => { UI.snd = k; renderView(); });
    const was = JSON.parse(JSON.stringify(P.pads[drumPad])); for (const m of Object.keys(DRUM_MODS)) { makeDrumPad(drumPad, m, Object.keys(DRUM_MODS[m].types)[0]); for (const [n, k] of [['env', PG.AMP], ['filter', PG.FILTER]]) await at(`${m} ${n}`, () => { UI.snd = k; renderView(); }); } Object.assign(P.pads[drumPad], was); refreshDrum(drumPad, true); UI.snd = 0; }
  {   // a layered drum (Make from a sample): its body knobs, then its layer knobs
    const lp = drumPad >= 0 ? drumPad : 0, wasPad = JSON.parse(JSON.stringify(P.pads[lp])), ly = new Float32Array(9600).map((_, i) => Math.sin(i * .05) * Math.exp(-i / 2000));
    const enc = dvLyEncode(ly), id = drumAddUser('kick', 'Layered', { tL: 1, lyL: 1 }, 'kick', { bc: { t: [0, .05, .2], f: [200, 70, 50], a: [0, -2, -30], p0: 0 }, fs: 52, ly: enc.d, lyS: enc.s, x0: .006, x1: .01, n: 9600 });
    P.pads[lp].src = 'drum'; P.pads[lp].drum = drumDefault('kick', id, 1); refreshDrum(lp, true); UI.pad = lp;
    await at('layered drum, body', () => { UI.drumLy = -1; renderView(); }); await at('layered drum, layer', () => { UI.drumLy = lp; renderView(); });
    UI.drumLy = -1; Object.assign(P.pads[lp], wasPad); drumRemoveUser('kick', id); if (P.pads[lp].drum) refreshDrum(lp, true); }
  UI.snd = 0; const sp = 9; UI.pad = sp; applySynthPreset(sp, SYN_INIT);
  for (const E of SYN_ENGINES) { setEngine(sp, E.id); synEngPages(sp);
    for (let g = 0; g < SYN_PAGES.length; g++) for (const [tid] of SYN_PAGES[g].tabs || [[null]]) await at(`synth ${E.id} ${SYN_PAGES[g].n}${tid ? '/' + tid : ''}`, () => { SYN_ST.pg = g; if (tid) SYN_ST.tab[SYN_PAGES[g].n] = tid; setView('sound'); renderView(); }, false); }
  for (const E of SYN_ENGINES) { setEngine(sp, E.id); synEngPages(sp); SYN_ST.pg = 0; await at(`synth ${E.id} d-pad`, () => renderView()); }
  // every effect device, every mode
  for (let t = 0; t < FX_DEFS.length; t++) for (let m = 0; m < FX_DEFS[t].modes.length; m++) await at(`fx ${FX_DEFS[t].short || t}/${m}`, () => { P.chans[0].fx = [newFx(t, null, m)]; fxChanged(0); UI.fxCh = 0; UI.fxSlot = 0; UI.fxBack = 'mix'; setView('fx'); renderView(); }, m === 0);
  P.chans[0].fx = []; fxChanged(0); setView('mix');
  // the console: each view, on a pad page and on the groups page (a bus compressor of its own), then back to the plain mixer
  for (const [con, old] of [['none'], ['clean'], ['punchy'], ['warm'], ['crunchy'], ['clean', 1], ['punchy', 1], ['warm', 1]]) { setConsole(con); if (old) { P.cv = 0; conStamp(P); syncProject(); }   // old: a song that keeps the first version
    for (const [pg, sel] of [[0, 0], [8, G0]]) for (const m of ['faders', 'eq', 'bus']) await at(`console ${con}${old ? ', first version,' : ''} ${m} ${pg ? 'groups' : 'pads'}`, () => { UI.mixPage = pg; UI.mixSel = sel; UI.mixFollow = UI.pad; UI.mixMode = m; setView('mix'); renderView(); pxKnobs();   // (the fit runs before the next paint)
      const b = document.querySelector('#view .pxdev') || document.querySelector('#view .mxstrips, #view .mxp'); if (b && b.scrollHeight > b.clientHeight + 1) throw new Error(`the ${con} ${m} view needs scrolling (${b.scrollHeight} > ${b.clientHeight})`); }); }   // nothing scrolls, d-pad open or not
  setConsole('none'); UI.mixMode = 'faders'; setView('mix');
  // menus
  const menus = { openProjects, openMenu, openSettings, openRecording, openBankSheet: () => { setView('seq'); openBankSheet(); }, openSource: () => openSource(0), openSounds: () => openSoundBrowser(samplePad), openMixPages: () => { setView('mix'); openMixPages(); }, openFilterLfo: () => { P.chans[0].fx = [newFx(2, null, 1)]; syncChan(0); openFilterLfo(0, 0); }, openSceneSheet: () => openSceneSheet(0), openEdit, openExport,
    openDrumModules: () => drumPad >= 0 && openDrumModules(drumPad), openDrumTypes: () => drumPad >= 0 && openDrumTypes(drumPad), openDrumMachines: () => drumPad >= 0 && openDrumMachines(drumPad), openDrumMore: () => drumPad >= 0 && openDrumMore(drumPad),
    openChannelPicker, openLaneSheet: () => openLaneSheet(0), openFollow: () => openFollow(0), openOutputPicker: () => openOutputPicker(0), openDiag, openTempo, openAnalyzer: () => openAnalyzer(0), openAbout,
    openSnap, openShapes: () => { UI.tl.lane = '0.-1.0'; openShapes(); }, openConsolePicker, openPresetBrowser: () => openPresetBrowser(sp), openSourcePicker: () => { UI.pad = sp; UI.map = { target: null }; openSourcePicker(sp); }, openStretch: () => openStretch(samplePad),
    openKeysSheet: () => openKeysSheet(sp), openScalePicker: () => openScalePicker(sp, true) };
  for (const [n, f] of Object.entries(menus)) { out.menus++; await at('menu ' + n, async () => { setView('pads'); await f(); await sl(150); }); try { closeSheet(); } catch (e) {} UI.tl.lane = 'notes'; UI.map = null; }
  setView('pads'); return out; };

(async () => {
  const srv = await new Promise(res => { const s = http.createServer((q, r) => { r.writeHead(200, { 'content-type': 'text/html; charset=utf-8' }); if (!/<meta name="viewport"/.test(fs.readFileSync(HTML, 'utf8').slice(0, 5000))) r.write('<!doctype html><meta name="viewport" content="width=device-width,initial-scale=1">'); fs.createReadStream(HTML).pipe(r); }).listen(0, () => res(s)); });
  const FILE = `http://localhost:${srv.address().port}/`;
  const b = await chromium.launch({ args: ['--autoplay-policy=no-user-gesture-required', '--enable-precise-memory-info'] });
  for (const [w, hgt, dev, dpad] of SIZES) {   // dpad: the same crawl with the d-pad panel open (every page is shorter)
    console.log(`${w}×${hgt}${dev ? ' · ' + dev.label : ' · iPhone size'}${dpad ? ' · d-pad open' : ''}`);
    const pg = await b.newPage(Object.assign({ viewport: { width: w, height: hgt }, deviceScaleFactor: dev ? dev.dpr : w < 380 ? 2 : 3, hasTouch: true }, dev ? { userAgent: dev.userAgent, isMobile: true } : {})), errs = [];
    pg.on('pageerror', e => errs.push(e.message)); pg.on('console', m => { if (m.type() === 'error' && !/favicon|ERR_FILE/.test(m.text())) errs.push('console: ' + m.text()); }); pg.on('dialog', d => d.dismiss());
    await pg.goto(FILE); await pg.waitForTimeout(2500); ok(!errs.length, 'starts with no errors' + (errs.length ? ': ' + errs.slice(0, 2).join(' / ') : ''));
    await pg.mouse.click(w / 2, hgt / 2); await pg.waitForFunction(() => { const g = document.querySelector('#gate'); return !g || !g.getClientRects().length; }, null, { timeout: 8000 }).catch(() => {}); await pg.waitForTimeout(500); await pg.evaluate(() => { WAKE.off = true; const s = document.getElementById('wakeShade'); if (s) s.remove(); });
    if (process.env.TF_SKIN) await pg.evaluate(k => { UI.pxSkin = k; applyTheme(); renderAll(); }, process.env.TF_SKIN);
    if (dpad) await pg.evaluate(() => { if (!UI.panel) togglePanel(); });
    if (process.env.TF_ONLY) await pg.evaluate(t => { window.TF_ONLY = t; }, process.env.TF_ONLY);   // TF_ONLY='fx Steps': just the pages with that in their name
    {   // a real tap on the menu key: Chrome's own click comes after ours and lands on whatever opened, which must not shut it
      const c = await pg.evaluate(() => { const q = document.querySelector('#bMenu').getBoundingClientRect(); return [q.left + q.width / 2, q.top + q.height / 2]; }); await pg.touchscreen.tap(...c); await pg.waitForTimeout(400);
      ok(await pg.evaluate(() => !document.querySelector('#sheet').hidden), 'a tap opens the menu and it stays open'); await pg.evaluate(() => closeSheet()); await pg.waitForTimeout(100); }
    {   // pages that were left are let go (their elements used to pile up, a few thousand for each effect opened)
      const cdp = await pg.context().newCDPSession(pg), nodes = async () => { for (let i = 0; i < 2; i++) { await cdp.send('HeapProfiler.collectGarbage'); await pg.waitForTimeout(120); } return (await cdp.send('Memory.getDOMCounters')).nodes; };
      const go = () => pg.evaluate(async () => { const was = JSON.stringify(P.chans[0].fx); for (const t of [0, 1, 2, 5]) { P.chans[0].fx = [newFx(t)]; fxChanged(0); openFx(0, 'mix'); await new Promise(q => setTimeout(q, 40)); setView('sound'); await new Promise(q => setTimeout(q, 40)); } P.chans[0].fx = JSON.parse(was); fxChanged(0); setView('pads'); await new Promise(q => setTimeout(q, 60)); });
      await go(); const a = await nodes(); for (let i = 0; i < 3; i++) await go(); const z = await nodes(); ok(z - a < 1200, `pages that were left are let go (${a} → ${z} elements in memory)`); }
    const r = await pg.evaluate(crawl);
    ok(!r.errs.length && !errs.length, `${r.states} pages and ${r.menus} menus open without errors` + (r.errs.length || errs.length ? ': ' + r.errs.concat(errs).slice(0, 4).join(' / ') : ''));
    ok(!r.wide.length, 'nothing wider than the screen' + (r.wide.length ? ': ' + r.wide.slice(0, 5).join(', ') : ''));
    ok(!r.cut.length, 'no toolbar key is cut off' + (r.cut.length ? ': ' + [...new Set(r.cut)].slice(0, 6).join(', ') : ''));
    if (process.env.SHOWTEXT) [...new Set(r.text)].forEach(t => console.log('      ' + t));
    ok(!r.text.length, 'no text is cut off' + (r.text.length ? ` (${new Set(r.text).size}): ` + [...new Set(r.text)].slice(0, 8).join(', ') : ''));
    ok(!r.blurry.length, 'every canvas is shown at the size it was drawn' + (r.blurry.length ? ': ' + [...new Set(r.blurry)].slice(0, 6).join(', ') : ''));
    ok(!r.moved.length, 'transport and tabs stay put on every page' + (r.moved.length ? ': ' + r.moved.slice(0, 5).join(', ') : ''));
    ok(!r.unreached.length, `the d-pad reaches every control (${r.navd} on ${r.navs} pages and menus)` + (r.unreached.length ? ':\n      ' + r.unreached.slice(0, 12).join('\n      ') + (r.unreached.length > 12 ? `\n      (+${r.unreached.length - 12} more)` : '') : ''));
    if (w === 390 && !QUICK && !dpad) { errs.length = 0;   // a long play on the busiest page: no growing pile of elements, memory, or errors
      const s = await pg.evaluate(async () => { const sl = ms => new Promise(r => setTimeout(r, ms)); setView('seq'); const n0 = document.getElementsByTagName('*').length; play(); await sl(3000);
        const n1 = document.getElementsByTagName('*').length, m1 = performance.memory ? performance.memory.usedJSHeapSize : 0; await sl(20000);
        const n2 = document.getElementsByTagName('*').length, m2 = performance.memory ? performance.memory.usedJSHeapSize : 0; stop(); return { n0, n1, n2, dm: (m2 - m1) / 1e6 }; });
      ok(s.n2 - s.n1 < 20 && s.dm < 8 && !errs.length, `20 s of playback: ${s.n2 - s.n1} new elements, memory ${s.dm >= 0 ? '+' : ''}${s.dm.toFixed(1)} MB, ${errs.length} errors`); }
    await pg.evaluate(() => { window.canon = o => JSON.stringify(o, (k, v) => v && typeof v === 'object' && !Array.isArray(v) ? Object.fromEntries(Object.keys(v).sort().map(x => [x, v[x]])) : v); });   // key order doesn't matter
    if (w === 390 && !QUICK && !dpad) {   // your work comes back exactly: edit, save, reload the page, compare
      const before = await pg.evaluate(async () => { const pad = P.pads[3]; pad.swg = .5; pad.tim = 12.5; pad.name = 'Round trip'; P.bpm = 174.5; P.swing = .36;
        P.scenes[0].notes[3] = [{ t: 7, len: 33, p: 2, v: .55 }, { t: 384, len: 96, p: -5, v: 1 }]; P.chans[3].vol = .61; renderAll(); markDirty(); await projSave();   /* renderAll: as after a rename in the app (a pad's colour follows its name) */ return canon(P); });
      await pg.reload(); await pg.waitForTimeout(2500); await pg.evaluate(() => { window.canon = o => JSON.stringify(o, (k, v) => v && typeof v === 'object' && !Array.isArray(v) ? Object.fromEntries(Object.keys(v).sort().map(x => [x, v[x]])) : v); }); const after = await pg.evaluate(() => canon(P));
      const bk = Buffer.from(await pg.evaluate(async () => { const f = (await buildBackup('project')).files[0], u = new Uint8Array(await f.arrayBuffer()); let s = ''; for (let i = 0; i < u.length; i += 32768) s += String.fromCharCode(...u.subarray(i, i + 32768)); return btoa(s); }), 'base64');
      const tmp = require('os').tmpdir() + '/tf-roundtrip.zip'; fs.writeFileSync(tmp, bk); await pg.evaluate(() => { P.bpm = 99; P.pads[3].name = 'changed'; });
      await pg.setInputFiles('#fileProj', tmp); await pg.waitForTimeout(1500); const back = await pg.evaluate(() => canon(P));
      ok(back === before, back === before ? 'a backup file brings the project back exactly' : `a backup changed the project: ${(() => { let i = 0; while (i < before.length && before[i] === back[i]) i++; return before.slice(Math.max(0, i - 60), i + 40) + '  ⟶  ' + back.slice(Math.max(0, i - 60), i + 40); })()}`);
      ok(before === after, before === after ? 'a saved project reopens exactly as it was' : `a saved project changed on reopening: ${(() => { let i = 0; while (i < before.length && before[i] === after[i]) i++; return before.slice(Math.max(0, i - 60), i + 40) + '  ⟶  ' + after.slice(Math.max(0, i - 60), i + 40); })()}`); }
    await pg.close(); }
  if (!QUICK && (!process.env.TF_SIZE || process.env.TF_SIZE === '430')) { console.log('older browsers');   // pretend to be a browser without real-time audio, then one without CSS colour mixing
    let pg = await b.newPage({ viewport: { width: 390, height: 844 } }), errs = []; pg.on('pageerror', e => errs.push(e.message)); await pg.addInitScript(() => { delete window.AudioWorkletNode; });
    await pg.goto(FILE); await pg.waitForTimeout(1500); const msg = await pg.evaluate(() => document.body.textContent);
    ok(/can’t run in this browser/.test(msg) && /iOS 14\.5/.test(msg) && !errs.length, 'a browser that can’t run the app gets a plain explanation of what works instead' + (errs.length ? ': ' + errs.join(' / ') : '') + (/iOS 14/.test(msg) ? '' : ' (no message)')); await pg.close();
    pg = await b.newPage({ viewport: { width: 390, height: 844 } }); errs = []; pg.on('pageerror', e => errs.push(e.message)); await pg.addInitScript(() => { const f = CSS.supports.bind(CSS); CSS.supports = (a, c) => /color-mix/.test(String(a) + String(c)) ? false : f(a, c); });
    await pg.goto(FILE); await pg.waitForTimeout(2500); const r = await pg.evaluate(async () => { const rows = await runChecks(); return { hi: getComputedStyle(document.documentElement).getPropertyValue('--accent-hi').trim(), row: rows[0] }; });
    ok(/^rgb\(/.test(r.hi) && r.row.st === 'warn' && /flatter/.test(r.row.detail) && !errs.length, `an older browser still runs, with its colours mixed for it, and Engine check says what's different (${r.hi})`); await pg.close(); }
  await b.close(); srv.close(); console.log(fails ? `\n${fails} failed` : '\nall passed'); process.exit(fails ? 1 : 0);
})();
