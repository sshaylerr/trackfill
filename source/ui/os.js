/* ---------- the two desktops (2026-12-24) ----------
   Desktop and Classic each follow one late-90s system, down to the window: a real title bar with working boxes, dialogs with their
   own title bar, and the systems' own controls. The look is css/os.css; this file makes the parts the page didn't have. */
const osMac = () => document.documentElement.dataset.os === 'mac';
// the program's title bar. Desktop: "Demo - TurboTrack 2000" and the three boxes; Classic: the project's name between a close box and a collapse box.
// Close goes to Projects (the document is always saved), the middle box fills the screen where the phone allows it, and minimise or collapse folds the level line and the scenes away.
function osBar() { const app = $('#app'), mac = osMac(); let t = $('#tbar'); if (!t) { t = h('div', ''); t.id = 'tbar'; app.prepend(t); }
  if (t.dataset.os !== (mac ? 'mac' : 'win')) { t.dataset.os = mac ? 'mac' : 'win'; t.textContent = '';
    const box = (k, label, fn) => { const b = h('button', 'cbx'); b.dataset.b = k; b.setAttribute('aria-label', label); b.onclick = fn; return b; };
    const close = box('close', 'Projects', () => openProjects()), fold = box(mac ? 'shade' : 'min', 'Fold the level line and scenes', () => osFold());
    if (mac) t.append(close, h('i', 'rdg'), h('b', ''), h('i', 'rdg'), fold);
    else { const max = box('max', 'Full screen', osFull), c = h('div', 'cap'); max.disabled = !document.fullscreenEnabled; c.append(fold, max, close); t.append(h('i', 'ico'), h('b', ''), c); } }
  osTitle(); }
function osTitle() { const b = $('#tbar b'); if (!b || !P) return; const n = P.name || 'Untitled', s = osMac() ? n : n + ' - TurboTrack 2000'; if (b.textContent !== s) b.textContent = s; }
function osFold(on = !$('#app').classList.contains('fold')) { $('#app').classList.toggle('fold', on); const b = $('#tbar [data-b="min"],#tbar [data-b="shade"]'); if (b) b.classList.toggle('on', on); deckFit(); }
function osFull() { const d = document; try { (d.fullscreenElement ? d.exitFullscreen() : d.documentElement.requestFullscreen()).catch(() => {}); } catch (e) {} }

// ---------- the systems' controls ----------
// a drop-down list (Desktop) or pop-up menu (Classic), with its name in front: it opens what fn opens
function osCombo(label, val, fn, cls = 'btn') { const b = btn(`<b>${esc(val)}</b><i class="car">▾</i>`, fn, cls + ' cb'); b.setAttribute('aria-label', label + ': ' + val); if (!label) return b; const w = h('div', 'cbw'); w.append(h('span', '', esc(label)), b); return w; }
// the page a tab strip belongs to: a raised pane, with what the tabs show inside it
function osPane(...els) { const p = h('div', 'pane'); p.append(...els); return p; }
// ---------- dialogs ----------
// the caption of a small window: its name and, on Desktop, a close box (Classic's alerts have none; its other small windows do)
function osCaption(name, fn, alert) { const hd = h('div', 'shTitle'), t = h('div', 'shtt'), x = btn('', fn, 'cbx shx'); x.dataset.b = 'close'; x.setAttribute('aria-label', 'Close'); t.append(h('span', '', esc(name)));
  if (!osMac()) hd.append(t, x); else if (alert) hd.classList.add('none'); else hd.append(x, h('i', 'rdg'), t, h('i', 'rdg')); return hd; }
// where a menu opens: the main one under its key, a drop-down's list under the drop-down (over it when there's no room below), never off the screen
function osDrop(card) { const at = card._at || $('#bMenu'), r = at.getBoundingClientRect(), S = $('#sheet').getBoundingClientRect(), set = (k, v) => card.style.setProperty(k, v, 'important'), lim = $('#tabs').getBoundingClientRect().bottom;
  set('max-height', 'none'); set('min-width', card._at ? Math.round(r.width) + 'px' : '0'); set('width', 'max-content'); const w = card.offsetWidth, ht = card.offsetHeight, below = lim - r.bottom, up = card._at && below < ht && r.top - S.top > below;
  const x = card._at ? clamp(r.left, 5, innerWidth - w - 5) : clamp(r.right - w, 5, innerWidth - w - 5); set('left', Math.round(x - S.left) + 'px'); set('right', 'auto'); set('bottom', 'auto');
  const mx = up ? r.top - S.top - 4 : below, H = Math.min(ht, mx); set('max-height', Math.floor(mx) + 'px'); set('top', Math.round((up ? r.top - H : r.bottom) - S.top) + 'px'); }
// a sheet's title bar (one line: "Keys - Hoover", as a document's window names its document) and the row of keys at its foot: Back when it was opened from another dialog, and Close
function osDialog(card, hd, title, from) { const tt = h('div', 'shtt'), x = btn('', closeSheet, 'cbx shx'); x.dataset.b = 'close'; x.setAttribute('aria-label', 'Close'); tt.append(h('span', '', esc(title.replace(/ · /g, ' - '))));
  if (osMac()) hd.append(x, h('i', 'rdg'), tt, h('i', 'rdg')); else hd.append(tt, x); card.append(hd);
  const row = h('div', 'shBtns'); if (from && !from.menu) { const bk = btn('< Back', UI.sheetBack, 'btn shBack'); bk.setAttribute('aria-label', 'Back to ' + from.title); row.append(bk); }
  row.append(btn('Close', closeSheet, 'btn shClose')); card.append(row); }
// a section's name and what follows it, up to the next name, share a group box. Lists have their own frame: their name just sits above them.
function osGroups(bd) { for (const p of [bd, ...bd.querySelectorAll('.stack,.diag')]) { if (p.closest('.gb')) continue; let g = null;
    for (const e of [...p.children]) { if (e.matches('.gb,.tree')) { g = null; continue; }
      if (e.classList.contains('sec')) { g = h('div', 'gb'); e.before(g); g.append(e); } else if (g) g.append(e); }
    for (const b of p.querySelectorAll(':scope > .gb')) { const k = [...b.children].slice(1).filter(x => !x.hidden); b.classList.toggle('plain', !k.length || k.every(x => x.matches('.list,.lb,.osw,p.note,.btn:not(.rg,.ck)'))); } } }
// the system's scroll bar beside something that scrolls: its lift follows the content, and can be dragged; the arrows step, the lane pages. Shown only when there is more to see.
function osScroll(sc, cls) { const w = h('div', 'osw' + (cls ? ' ' + cls : '')), bar = h('div', 'osb'), up = h('i', 'sbu'), tr = h('i', 'sbt'), th = h('b', ''), dn = h('i', 'sbd'); tr.append(th); bar.append(up, tr, dn); bar.setAttribute('aria-hidden', 'true');
  if (sc.parentNode) sc.replaceWith(w); w.append(sc, bar); let raf = 0, T = 1, t = 1, first = sc.classList.contains('shBody');
  const upd = () => { raf = 0; const H = sc.clientHeight, S = sc.scrollHeight; let over = S > H + 1;
    if (first && H) { first = false; if (over && S - H < 64) { w.classList.add('snugb'); over = sc.scrollHeight > sc.clientHeight + 1; if (over) w.classList.remove('snugb'); } }   // a few pixels too tall: closer together, and no scroll bar
    if (w.classList.contains('has') !== over) { w.classList.toggle('has', over); fitFonts(sc); osRgFit(sc); } if (!over) return;
    T = tr.clientHeight; t = Math.min(T, Math.max(20, Math.round(T * H / S))); th.style.height = t + 'px'; th.style.transform = `translateY(${Math.round((T - t) * sc.scrollTop / Math.max(1, S - H))}px)`; }, soon = () => { if (!raf) raf = requestAnimationFrame(upd); };
  sc.addEventListener('scroll', soon, { passive: true }); new ResizeObserver(soon).observe(sc); new MutationObserver(soon).observe(sc, { childList: true, subtree: true, attributes: true, attributeFilter: ['hidden', 'class'] }); soon();
  let drag = null, rep = 0; const stop = () => { drag = null; clearInterval(rep); bar.querySelectorAll('.dn').forEach(x => x.classList.remove('dn')); };
  bar.addEventListener('pointerdown', e => { e.preventDefault(); e.stopPropagation(); stop(); try { bar.setPointerCapture(e.pointerId); } catch (_) {} const b = th.getBoundingClientRect(), y = e.clientY;
    if (e.target === up || e.target === dn) { const d = e.target === up ? -34 : 34, go = () => { sc.scrollTop += d; }; e.target.classList.add('dn'); go(); rep = setInterval(go, 90); return; }
    if (y < b.top - 6 || y > b.bottom + 6) sc.scrollTop += (y < b.top ? -1 : 1) * sc.clientHeight * .9; drag = { y, s: sc.scrollTop }; });
  bar.addEventListener('pointermove', e => { if (drag) sc.scrollTop = drag.s + (e.clientY - drag.y) * (sc.scrollHeight - sc.clientHeight) / Math.max(1, T - t); });
  for (const ev of ['pointerup', 'pointercancel', 'lostpointercapture']) bar.addEventListener(ev, stop); return w; }
// a list under headings that fold: the plus and minus boxes of a device list (Desktop), the triangles of a list view (Classic). What you fold stays folded while the app is open.
const OS_SHUT = new Set();
function osTree(groups, key, cols) { const lb = h('div', 'lb tree' + (cols ? ' c' + cols : ''));
  for (const [title, rows] of groups) { if (cols === 2) rows.forEach((r, i) => { if (i & 1 && !r.classList.contains('wide')) r.classList.add('rt'); });   // the right-hand column
    const id = key + ':' + title, b = h('button', 'tg', `<i></i><span>${esc(title)}</span>`), set = () => { const s = OS_SHUT.has(id); b.classList.toggle('shut', s); b.setAttribute('aria-expanded', String(!s)); for (const r of rows) r.hidden = s; };
    b.onclick = () => { OS_SHUT.has(id) ? OS_SHUT.delete(id) : OS_SHUT.add(id); set(); }; set(); lb.append(b, ...rows); }
  return lb; }
// the same mark on a drawing, its left edge at x and its middle at y
function osFoldMark(g, x, y, open, col) { const m = PXL || 1; g.fillStyle = col;
  if (osMac()) { for (let i = 0; i < 5; i++) open ? g.fillRect(x + i * m, y + (i - 2) * m, (9 - 2 * i) * m, m) : g.fillRect(x + (i + 2) * m, y + (i - 4) * m, m, (9 - 2 * i) * m); return; }
  const t = y - 4 * m; g.fillRect(x, t, 9 * m, m); g.fillRect(x, t + 8 * m, 9 * m, m); g.fillRect(x, t, m, 9 * m); g.fillRect(x + 8 * m, t, m, 9 * m); g.fillRect(x + 2 * m, t + 4 * m, 5 * m, m); if (!open) g.fillRect(x + 4 * m, t + 2 * m, m, 5 * m); }
// one of several (round) and on or off (square), each with its words beside it
// radio buttons in columns; a set with a label too long for its column flows across the row instead, each as wide as it needs
// options stand in even columns, so rows above each other line up; where a label needs more than its share, each column is as wide as its own label instead
function osRgEven(root) { if (isPx()) for (const g of root.querySelectorAll('.g2,.g3,.g4,.g5')) { const k = [...g.children].filter(b => b.matches('.rg,.ck')); if (!k.length) continue; g.classList.remove('rga', 'rgw'); if (k.some(b => b.scrollWidth > b.clientWidth + 1)) g.classList.add('rga'); } }
function osRgFit(root) { if (isPx()) for (const g of root.querySelectorAll('.g2,.g3,.g4,.g5')) { const k = [...g.children].filter(b => b.matches('.rg,.ck')); if (!k.length) continue; g.classList.remove('rgw'); if (k.some(b => b.scrollWidth > b.clientWidth + 1)) g.classList.add('rgw'); } }
// a line that lists things shows the ones that fit, whole, and counts the rest: "Clean · Ladder · Diode +4". Nothing is cut in the middle of a word.
const osList = (xs, sep = ' · ') => `<span data-fl="${esc(JSON.stringify([sep, ...xs]))}">${esc(xs.join(sep))}</span>`;
const OS_MT = document.createElement('canvas').getContext('2d');
function osTextW(el) { const c = getComputedStyle(el), f = `${c.fontWeight} ${c.fontSize} ${c.fontFamily}`, ls = parseFloat(c.letterSpacing) || 0, up = c.textTransform === 'uppercase'; return s => { if (OS_MT._f !== f) CV_FONT.call(OS_MT, OS_MT._f = f); return OS_MT.measureText(up ? s.toUpperCase() : s).width + ls * s.length; }; }
function osFitLists(root) { const els = [...root.querySelectorAll('[data-fl]')].map(el => [el, el.clientWidth]).filter(e => e[1]), put = []; let w = null, like = null;
  for (const [el, W] of els) { const [sep, ...xs] = JSON.parse(el.dataset.fl); if (el.parentNode.className !== like) { like = el.parentNode.className; w = osTextW(el); }
    let n = xs.length, s = xs.join(sep); while (n > 1 && w(s) > W - 1) { n--; s = xs.slice(0, n).join(sep) + ' +' + (xs.length - n); } put.push([el, s]); }
  for (const [el, s] of put) if (el.textContent !== s) el.textContent = s; }
// one face per set: where one of a row of keys or options needs the small face, they all take it
function osFace(root) { if (isPx()) for (const g of root.querySelectorAll('.g2,.g3,.g4')) { const k = [...g.children].filter(b => b.matches('.btn')); if (k.some(b => b.classList.contains('nar'))) for (const b of k) if (!b.classList.contains('nar')) { b.classList.add('nar'); b.style.fontSize = ''; } } }
const osRadio = (label, on, fn) => { const b = btn(label, fn, 'btn rg' + (on ? ' on' : '')); b.setAttribute('role', 'radio'); b.setAttribute('aria-checked', String(!!on)); return b; };
const osCheck = (label, on, fn) => { const b = btn(label, fn, 'btn ck' + (on ? ' on' : '')); b.setAttribute('role', 'checkbox'); b.setAttribute('aria-checked', String(!!on)); return b; };
// a line of a list box that is picked and done with, and one with a second line under its name
const osItem = (label, on, fn) => btn(label, fn, 'li one' + (on ? ' on' : ''));
const osRow = (title, sub, on, fn, more) => { const li = h('div', 'li' + (on ? ' on' : ''), `<div class="lt"><b>${title}</b>${sub ? (sub.startsWith('<span data-fl') ? sub : `<span>${sub}</span>`) : ''}${more ? `<span class="more">${more}</span>` : ''}</div>`); li.onclick = fn; return li; };
// a tab strip, and a pad's cell in a picker: its name under a line of its colour
const osTabs = (labels, cur, fn) => { const s = h('div', 'keys sdtabs'); labels.forEach((l, i) => { const b = btn(l, () => fn(i), 'key sm' + (i === cur ? ' on' : '')); b.setAttribute('aria-pressed', String(i === cur)); s.append(b); }); return s; };
const osCell = (b, p) => { b.style.setProperty('--pc', PAD_COLORS[p.color] || 'transparent'); if (!hasSound(p)) b.classList.add('empty'); };
