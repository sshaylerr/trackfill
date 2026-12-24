// every text on every page that is cut because it doesn't fit, with dots or by its box:  node tools/audit/dots.cjs <finish> [WxH[d]]
// (a web server must serve dist/web: URL=http://localhost:8765/ by default; "d" after the size opens the d-pad)
// The pages are the sweep's (tools/sweep/sweep.cjs). About 15 seconds a finish and size. One line is fine: "+ Scene" is a hidden name for screen readers.
'use strict';
const { chromium } = require('playwright'), { execFileSync } = require('child_process'), path = require('path');
const [, , skin = 'deskdark', size = '430x932'] = process.argv, dpad = /d$/.test(size), [W, H] = size.replace('d', '').split('x').map(Number);
const pages = what => execFileSync(process.execPath, [path.join(__dirname, '../webkit/pages.cjs'), skin, ...what], { maxBuffer: 1 << 24 }).toString();
const steps = pages([]).split(/^---$/m), names = pages(['names']).trim().split('\n');
// runs in the page: every element with text of its own that hides what sticks out, and whose text is wider than its room
const cut = () => { const out = [];
  for (const e of document.querySelectorAll('body *')) {
    if (e.children.length && ![...e.childNodes].some(n => n.nodeType === 3 && n.data.trim())) continue;
    const cs = getComputedStyle(e), q = e.getBoundingClientRect();
    if (cs.overflowX === 'visible' || /auto|scroll/.test(cs.overflowX) || q.width < 2 || q.height < 2 || cs.visibility === 'hidden' || cs.fontSize === '0px' || e.matches('input,.sdn')) continue;
    const r = document.createRange(); r.selectNodeContents(e);
    const w = r.getBoundingClientRect().width, room = q.width - ['paddingLeft', 'paddingRight', 'borderLeftWidth', 'borderRightWidth'].reduce((t, k) => t + parseFloat(cs[k]), 0), dots = cs.textOverflow === 'ellipsis';
    if (w <= room + (dots ? .05 : .6 + parseFloat(cs.paddingRight))) continue;   // a fraction of a pixel too wide already ends in dots; without dots, text may use the padding on its right
    let k = e, at = ''; while (k && k !== document.body && at.length < 60) { at = (k.id ? '#' + k.id : '.' + [...k.classList].slice(0, 2).join('.')) + ' ' + at; k = k.parentElement; }
    out.push({ text: e.textContent.trim().slice(0, 60), room: +room.toFixed(1), w: +w.toFixed(1), how: dots ? 'dots' : 'cut', at }); }
  return out; };
(async () => {
  const b = await chromium.launch(), p = await b.newPage({ viewport: { width: W, height: H }, hasTouch: true, isMobile: true, deviceScaleFactor: 3 }), seen = new Map();
  await p.goto(process.env.URL || 'http://localhost:8765/'); await p.waitForTimeout(900);
  for (let i = 0; i < steps.length; i++) {
    await p.evaluate(steps[i]).catch(() => {});
    if (dpad) await p.evaluate(() => { if (!UI.panel) { UI.panel = true; renderAll(); } }).catch(() => {});
    await p.waitForTimeout(40);
    for (const x of await p.evaluate(cut).catch(() => [])) { const k = x.text + '|' + x.at; if (!seen.has(k)) seen.set(k, [names[i] || i, x]); } }
  console.log(`== ${skin} ${size}: ${steps.length} pages, ${seen.size} cut`);
  for (const [page, x] of seen.values()) console.log(`${page} | ${x.text} | ${x.room} < ${x.w}, ${x.how} | ${x.at}`);
  await b.close();
})();
