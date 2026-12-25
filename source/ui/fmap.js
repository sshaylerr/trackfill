/* ---------- the Desktop and Classic colours, worked out once (2026-12-23) ----------
   These two finishes used to recolour parts of the screen (the pad display, scenes, timeline) with a CSS filter: the phone re-ran
   that filter over those areas on every frame anything in them moved. Now the same colours are computed when the finish is picked: every style rule that colours something in those areas gets a recoloured
   copy, colours that come from further up are recoloured where the area starts, and canvases there draw in recoloured colours.
   The picture is the same to the pixel (the filter's maths is applied to each colour instead of to each pixel), and nothing
   is filtered while you play. */
const FM = { gen: 1, sk: null, chain: null, cache: new Map(), out: new Set(), style: null, roots: [], vars: [], kc: new Map(), lc: new Map() };
const FM_OWN = ['#000080', 'rgb(0, 0, 128)', '#333399', 'rgb(51, 51, 153)'];   // the systems' own accents (css/os.css), already right on white
const FM_WHITE = 'invert(1) hue-rotate(180deg) brightness(1.02) contrast(1.06)', FM_CHAINS = { desk: FM_WHITE, mac: FM_WHITE };   // both systems show a document on pure white
const FM_REG = {
  desk: ['#app :is(#dpad,.pdk,#scenes,.tlwrap,.padsView .chopwave)'],
  mac: ['#app :is(#dpad,.pdk,#scenes,.tlwrap,.padsView .chopwave)'] };   // Classic: the screens as white document wells
function fmChain(s) { const out = [], re = /([a-z-]+)\(([^)]*)\)/g; let m; while ((m = re.exec(s))) { const v = m[2].trim(); let n = parseFloat(v); if (v.endsWith('%')) n /= 100; if (v === '') n = 1; out.push([m[1], n]); } return out; }
// one colour through the filter, as the browser does it: in sRGB, each step clamped
function fmRGB(chain, r, g, b) { const cl = x => x < 0 ? 0 : x > 1 ? 1 : x; let c = [r / 255, g / 255, b / 255];
  const mat = M => { c = [cl(M[0] * c[0] + M[1] * c[1] + M[2] * c[2]), cl(M[3] * c[0] + M[4] * c[1] + M[5] * c[2]), cl(M[6] * c[0] + M[7] * c[1] + M[8] * c[2])]; };
  for (const [f, a] of chain) {
    if (f === 'grayscale') { const k = 1 - Math.min(1, a); mat([.2126 + .7874 * k, .7152 - .7152 * k, .0722 - .0722 * k, .2126 - .2126 * k, .7152 + .2848 * k, .0722 - .0722 * k, .2126 - .2126 * k, .7152 - .7152 * k, .0722 + .9278 * k]); }
    else if (f === 'sepia') { const k = 1 - Math.min(1, a); mat([.393 + .607 * k, .769 - .769 * k, .189 - .189 * k, .349 - .349 * k, .686 + .314 * k, .168 - .168 * k, .272 - .272 * k, .534 - .534 * k, .131 + .869 * k]); }
    else if (f === 'saturate') mat([.213 + .787 * a, .715 - .715 * a, .072 - .072 * a, .213 - .213 * a, .715 + .285 * a, .072 - .072 * a, .213 - .213 * a, .715 - .715 * a, .072 + .928 * a]);
    else if (f === 'hue-rotate') { const A = a * Math.PI / 180, C = Math.cos(A), S = Math.sin(A); mat([.213 + C * .787 - S * .213, .715 - C * .715 - S * .715, .072 - C * .072 + S * .928, .213 - C * .213 + S * .143, .715 + C * .285 + S * .140, .072 - C * .072 - S * .283, .213 - C * .213 - S * .787, .715 - C * .715 + S * .715, .072 + C * .928 + S * .072]); }
    else if (f === 'invert') c = c.map(x => cl(a * (1 - x) + (1 - a) * x));
    else if (f === 'brightness') c = c.map(x => cl(x * a));
    else if (f === 'contrast') c = c.map(x => cl((x - .5) * a + .5)); }
  return c.map(x => Math.round(x * 255)); }
const FM_PARSE = (() => { let g = null; return s => { if (!g) { const c = document.createElement('canvas'); c.width = c.height = 1; g = c.getContext('2d', { willReadFrequently: true }); }
  g.clearRect(0, 0, 1, 1); g.fillStyle = '#000'; g.fillStyle = s; const v = g.fillStyle; if (v[0] === '#') return [parseInt(v.slice(1, 3), 16), parseInt(v.slice(3, 5), 16), parseInt(v.slice(5, 7), 16), 1];
  const m = v.match(/[\d.]+/g); return m && m.length >= 3 ? [+m[0], +m[1], +m[2], m.length > 3 ? +m[3] : 1] : null; }; })();
// a colour written any way the page writes one, recoloured for the current finish ('' and keywords stay as they are)
function fmCol(s) { if (!FM.chain || typeof s !== 'string') return s; let v = FM.cache.get(s); if (v !== undefined) return v;
  const t = s.trim().toLowerCase(); if (!t || t === 'transparent' || t === 'currentcolor' || t === 'inherit' || t === 'none' || t.includes('var(')) v = s;
  else { const p = FM_PARSE(s); if (!p) v = s; else { const [r, g, b] = fmRGB(FM.chain, p[0], p[1], p[2]); v = p[3] >= 1 ? '#' + [r, g, b].map(x => x.toString(16).padStart(2, '0')).join('') : `rgba(${r},${g},${b},${+p[3].toFixed(3)})`; } }
  FM.cache.set(s, v); FM.out.add(v); if (v !== s) { const q = FM_PARSE(v); if (q) { FM.out.add(q[3] >= 1 ? `rgb(${q[0]}, ${q[1]}, ${q[2]})` : `rgba(${q[0]}, ${q[1]}, ${q[2]}, ${q[3]})`); } } return v; }   // the ways the page may write the result back, so it is never recoloured twice
// recolour what isn't recoloured yet (markup that already went through once keeps its colours)
const fmValOnce = v => v.replace(FM_LIT, m => FM.out.has(m) ? m : fmCol(m));
// a canvas colour that was read from an area's recoloured variables is already recoloured
const fmCv = s => FM.out.has(s) ? s : fmCol(s);
// every literal colour inside a CSS value (hex, rgb(), named black/white), recoloured; var() and keywords are left alone
const FM_LIT = /#[0-9a-fA-F]{3,8}\b|rgba?\([^()]*\)|\b(?:white|black)\b/g;
const fmVal = v => v.replace(FM_LIT, m => fmCol(m));
// a colour kept as bare numbers for rgba(var(--ink-rgb), .2): '236,231,220'
const FM_TRI = /^\s*(\d{1,3})\s*,\s*(\d{1,3})\s*,\s*(\d{1,3})\s*$/;
const fmTri = v => { const m = v.match(FM_TRI); if (!m || !FM.chain) return v; const k = 'tri:' + v; let o = FM.cache.get(k); if (!o) { o = fmRGB(FM.chain, +m[1], +m[2], +m[3]).join(','); FM.cache.set(k, o); } return o; };
// declarations that can paint a colour; a rule's other declarations are not copied, so the cascade for everything else is untouched
const FM_PROP = /^(?:--|color$|background|border(?!-(?:width|style|radius|image-(?:width|outset|slice|repeat)|collapse|spacing))|outline(?!-(?:width|style|offset))|box-shadow|text-shadow|fill|stroke(?!-(?:width|linecap|linejoin|dasharray|dashoffset|miterlimit))|caret-color|text-decoration|column-rule|accent-color|-webkit-text-stroke|-webkit-text-fill-color|-webkit-tap-highlight-color)/;
const fmSplit = t => { const out = []; let d = 0, cur = '', q = ''; for (const ch of t) { if (q) { if (ch === q) q = ''; } else if (ch === '"' || ch === "'") q = ch; else if (ch === '(' || ch === '[') d++; else if (ch === ')' || ch === ']') d--; else if (ch === ',' && !d) { out.push(cur); cur = ''; continue; } cur += ch; } out.push(cur); return out; };   // a selector list, split at its top-level commas
function fmDecls(text) { const out = []; let depth = 0, cur = '', q = '';   // split a rule's text into declarations, at semicolons outside brackets and quotes
  for (const ch of text) { if (q) { if (ch === q) q = ''; } else if (ch === '"' || ch === "'") q = ch; else if (ch === '(') depth++; else if (ch === ')') depth--; else if (ch === ';' && !depth) { out.push(cur); cur = ''; continue; } cur += ch; }
  if (cur.trim()) out.push(cur); return out.map(d => { const i = d.indexOf(':'); return i < 0 ? null : [d.slice(0, i).trim(), d.slice(i + 1).trim()]; }).filter(Boolean); }
function fmBuild() { const ds = document.documentElement.dataset, px = 'px' in ds, sk = px ? ds.skin : null, key = sk === 'desk' && 'mac' in ds ? 'mac' : sk, chain = key && FM_CHAINS[key] && !('dk' in ds) ? fmChain(FM_CHAINS[key]) : null;   // Desktop dark keeps its screens dark, as they are drawn
  if (!FM.style) { FM.style = document.createElement('style'); FM.style.id = 'fmcss'; document.head.append(FM.style); }
  FM.gen++; FM.cache.clear(); FM.out.clear(); for (const c of FM_OWN) FM.out.add(c); FM.kc.clear(); FM.lc.clear(); FM.sk = chain ? key : null; FM.chain = chain; FM.roots.forEach(fmUnroot); FM.roots = [];
  lcdScan([document.body]); if (!chain) { FM.style.textContent = ''; return; }
  const pre = `html[data-skin="${sk}"][data-px] `, inside = '[data-fm] ', self = '[data-fm]';   // the areas themselves are marked with data-fm (fmRoots; an attribute, since some areas have their class names rewritten), so the copies stay short and quick to match
  FM.sel = FM_REG[key].map(s => pre + s).join(',');
  const out = [], vars = new Set();
  const rule = (r, wrapOpen, wrapClose) => { const ds = fmDecls(r.style.cssText).filter(([p]) => FM_PROP.test(p)); if (!ds.length) return;
    const body = ds.map(([p, v]) => { const im = /!\s*important\s*$/i.test(v); let val = im ? v.replace(/!\s*important\s*$/i, '').trim() : v; for (const m of val.matchAll(/var\(\s*(--(?![on]-)[\w-]+)/g)) vars.add(m[1]);   /* --o- and --n-: the systems' own colours, right as they are */ val = p.startsWith('--') && FM_TRI.test(val) ? fmTri(val) : fmVal(val); return `${p}:${val}${im ? '!important' : ''}`; }).join(';');
    const sels = fmSplit(r.selectorText).map(s => s.trim()).filter(Boolean); if (!sels.length) return;
    // in the area, or the area itself; pseudo-elements stay at the end of the selector
    const one = s => { const m = s.match(/(::?(?:before|after|placeholder|selection|-webkit-[\w-]+))+$/); const base = m ? s.slice(0, -m[0].length) : s, ps = m ? m[0] : ''; const b = base || '*'; return `${inside}:is(${b})${ps},${self}:is(${b})${ps}`; };
    out.push(wrapOpen + sels.map(one).join(',') + '{' + body + '}' + wrapClose); };
  const walk = (rules, o, c) => { for (const r of rules) { try {
    if (r.type === 1) rule(r, o, c); else if (r.type === 4) walk(r.cssRules, o + '@media ' + r.conditionText + '{', '}' + c); else if (r.type === 12) walk(r.cssRules, o + '@supports ' + r.conditionText + '{', '}' + c); } catch (e) {} } };
  for (const sh of document.styleSheets) { if (sh.ownerNode === FM.style) continue; let rs; try { rs = sh.cssRules; } catch (e) { continue; } walk(rs, '', ''); }
  FM.vars = [...vars]; FM.style.textContent = out.join('\n'); fmRoots(); }
// where an element sits, as far as the page's styles can tell: each ancestor's tag, id, classes, inline style and data attributes
function fmKey(el) { let k = ''; for (let a = el; a; a = a.parentElement) { k += a.tagName + '#' + a.id + '.' + (a.getAttribute('class') || '') + '{' + (a.getAttribute('style') || '') + '}';
    for (const at of a.attributes) if (at.name.startsWith('data-') && at.name !== 'data-fm') k += at.name + '=' + at.value + ';'; k += '>'; } return k; }
// colours an area takes from further up (the accent, the panel colours) are recoloured where the area starts, once, inline
function fmUnroot(el) { el.removeAttribute('data-fm'); if (el._fmv) { for (const k of el._fmv) el.style.removeProperty(k); el._fmv = null; } }
// (text colour is inherited from outside an area too, so the area's own colour is set with its variables)
function fmRoots() { if (!FM.chain) return; const now = [...document.querySelectorAll(FM.sel)], outer = now.filter(el => !now.some(o => o !== el && o.contains(el)));
  for (const el of FM.roots) if (!outer.includes(el)) fmUnroot(el);
  const todo = outer.filter(el => !(el._fmg === FM.gen && FM.roots.includes(el))); FM.roots = outer; if (!todo.length) return;
  todo.forEach(fmUnroot);   // without its mark an area reads its colours as written (the copied rules only reach marked areas)
  // an area in the same place as one seen before (same ancestors, classes and inline styles) takes the same colours, without asking the page
  const sets = todo.map(el => { const key = fmKey(el); let set = FM.kc.get(key); if (set) return set;
    const cs = getComputedStyle(el); set = [['color', fmCol(cs.color)]]; for (const k of FM.vars) { const v = cs.getPropertyValue(k).trim(); if (v && FM_TRI.test(v)) set.push([k, fmTri(v)]); else if (v && /#[0-9a-f]{3,8}\b|rgba?\(|\b(?:white|black)\b/i.test(v)) set.push([k, fmVal(v)]); }
    FM.kc.set(key, set); return set; });
  todo.forEach((el, i) => { for (const [k, v] of sets[i]) { el.style.setProperty(k, v); FM.out.add(v); } el._fmv = sets[i].map(x => x[0]); el._fmg = FM.gen; el.setAttribute('data-fm', ''); }); }
// an area that appears later (a page, a sheet) gets its colours on the next frame
let fmRootsT = 0; const fmRootsSoon = () => { if (!FM.chain || fmRootsT) return; fmRootsT = requestAnimationFrame(() => { fmRootsT = 0; fmRoots(); }); };
new MutationObserver(ms => { const add = []; for (const m of ms) for (const n of m.addedNodes) if (n.nodeType === 1) add.push(n); if (!add.length) return; lcdScan(add); if (!FM.chain) return; fmRoots(); fmPending(); fmAttrs(add); })
  .observe(document.documentElement, { childList: true, subtree: true });
// canvases in those areas draw in the recoloured colours (a canvas drawn off screen for one of them says so with _fmOf)
// what a canvas's colours go through: the LCD's two colours, the finish's recolouring, or both (an LCD inside a recoloured area); null for none
const fmOn = cv => { if (!cv) return null; const t = cv._fmOf || cv; if (cv._fmT === FM.gen) return cv._fm; if (!t.isConnected || !t.closest) return null;   // not on the page yet: asked again next time
  const l = t.closest('.pxdev .pxlcd'), lcd = l && 'px' in document.documentElement.dataset ? lcdOf(l) : null, reg = !!FM.chain && !!(t.closest('[data-fm]') || t.closest(FM.sel));
  cv._fmT = FM.gen; if (cv._own) { cv._lcd = null; return cv._fm = null; }   /* a screen with colours of its own (Granular's grains) */ cv._lcd = lcd; return cv._fm = lcd && reg ? (s => fmCv(lcd.col(s))) : lcd ? (s => lcd.col(s)) : reg ? fmCv : null; };
(() => { const C = CanvasRenderingContext2D.prototype;
  const FS = Object.getOwnPropertyDescriptor(C, 'fillStyle'), SS = Object.getOwnPropertyDescriptor(C, 'strokeStyle');   // the plain setters, kept before the hook below
  FM.rawFill = (g, v) => FS.set.call(g, v);   // for a colour read back off a canvas (already in its colours)
  for (const k of ['fillStyle', 'strokeStyle', 'shadowColor']) { const d = Object.getOwnPropertyDescriptor(C, k); if (!d || !d.set) continue;
    Object.defineProperty(C, k, { configurable: true, enumerable: d.enumerable, get: d.get, set(v) { const f = typeof v === 'string' ? fmOn(this.canvas) : null; if (this._fmSrc) this._fmSrc[k] = null; if (f && this.canvas._lcd) (this._fmSrc || (this._fmSrc = {}))[k] = v; d.set.call(this, f ? f(v) : v); } }); }
  // on a two-tone LCD a faded draw (globalAlpha) has to fade before it is put in the LCD's colours, as the screen used to
  for (const [k, kk] of [['fill', 'fillStyle'], ['fillRect', 'fillStyle'], ['fillText', 'fillStyle'], ['stroke', 'strokeStyle'], ['strokeRect', 'strokeStyle'], ['strokeText', 'strokeStyle']]) { const f = C[k], D = kk === 'fillStyle' ? FS : SS;
    // what it lands on counts too: the screen's own solid fill (a box over much of the canvas, or a shape in the screen's glass colour) since it was cleared, black when none
    C[k] = function () { const src = this._fmSrc && this._fmSrc[kk], L = src && this.canvas._lcd; if (!L) return f.apply(this, arguments);
      if (this.globalAlpha >= 1 && !L.see(src)) { if (k === 'fill') { if (L.col(src) === L.bgHex) this._fmBd = src; } else if (k === 'fillRect') { const A = Math.abs(arguments[2] * arguments[3]); if (A > 400) { const T = this.getTransform(); if (A * Math.abs(T.a * T.d) >= this.canvas.width * this.canvas.height * .4) this._fmBd = src; } } return f.apply(this, arguments); }
      const bd0 = this._fmBd || null;
      const keep = D.get.call(this), ga = this.globalAlpha; D.set.call(this, L.col(src, ga, bd0)); this.globalAlpha = 1; const r = f.apply(this, arguments); this.globalAlpha = ga; D.set.call(this, keep); return r; }; }
  const clr = C.clearRect; C.clearRect = function () { this._fmBd = null; return clr.apply(this, arguments); };
  for (const k of ['createLinearGradient', 'createRadialGradient', 'createConicGradient']) { const f = C[k]; if (!f) continue;
    C[k] = function () { const gr = f.apply(this, arguments), m = fmOn(this.canvas); if (m) { const a = gr.addColorStop; gr.addColorStop = function (o, c) { return a.call(this, o, m(c)); }; } return gr; }; }
  const pid = C.putImageData; C.putImageData = function (im) { if (FM.chain && fmOn(this.canvas) === fmCv && im && im.data) { im = new ImageData(new Uint8ClampedArray(im.data), im.width, im.height); const d = im.data, m = new Map(); for (let i = 0; i < d.length; i += 4) { const k = (d[i] << 16) | (d[i + 1] << 8) | d[i + 2]; let v = m.get(k); if (!v) { v = fmRGB(FM.chain, d[i], d[i + 1], d[i + 2]); m.set(k, v); } d[i] = v[0]; d[i + 1] = v[1]; d[i + 2] = v[2]; } } return pid.apply(this, [im, ...[].slice.call(arguments, 1)]); };
})();

// colours the page sets on one element (a pad's colour, a strip's name chip): recoloured when that element is in one of the areas.
// An element coloured before it is placed is looked at again once it is on the page.
const FM_LIT1 = /#[0-9a-fA-F]{3,8}\b|rgba?\(|\b(?:white|black)\b/;
const FM_SD = { own: new WeakMap(), pend: new Set(), inP: new WeakSet(), sp: CSSStyleDeclaration.prototype.setProperty };
// held weakly, so a page that is thrown away before it was ever shown can be let go
const fmWait = el => { if (FM_SD.inP.has(el)) return; FM_SD.inP.add(el); FM_SD.pend.add(typeof WeakRef === 'function' ? new WeakRef(el) : { deref: () => el }); };
(() => { const own = FM_SD.own, sp = FM_SD.sp;
  for (const P of [HTMLElement.prototype, SVGElement.prototype]) { const d = Object.getOwnPropertyDescriptor(P, 'style'); if (!d || !d.get) continue;
    Object.defineProperty(P, 'style', { configurable: true, enumerable: d.enumerable, get() { const st = d.get.call(this); own.set(st, this); return st; }, set: d.set }); }
  const map = (st, v) => { if (typeof v !== 'string' || !FM_LIT1.test(v)) return v; const el = own.get(st); if (!el) return v; if (!el.isConnected) { if (FM.chain) fmWait(el); return v; }
    const l = el.closest('.pxdev .pxlcd'); if (l && 'px' in document.documentElement.dataset) { const L = lcdOf(l); if (L) v = v.replace(FM_LIT, m => L.col(m)); }
    return FM.chain && el.closest('[data-fm]') ? fmValOnce(v) : v; };
  CSSStyleDeclaration.prototype.setProperty = function (k, v, pr) { return sp.call(this, k, map(this, v), pr); };
  const probe = document.createElement('div').style; let proto = Object.getPrototypeOf(probe);
  for (const k of ['color', 'background', 'backgroundColor', 'backgroundImage', 'borderColor', 'border', 'borderTopColor', 'borderBottomColor', 'borderLeftColor', 'borderRightColor', 'boxShadow', 'outlineColor', 'fill', 'stroke', 'textShadow']) {
    let o = proto, d = null; while (o && !(d = Object.getOwnPropertyDescriptor(o, k))) o = Object.getPrototypeOf(o); if (!d || !d.set) continue;
    Object.defineProperty(o, k, { configurable: true, enumerable: d.enumerable, get: d.get, set(v) { d.set.call(this, map(this, v)); } }); }
})();
function fmPending() { const pend = FM_SD.pend; if (!pend.size) return; for (const w of pend) { const el = w.deref(); if (el && !el.isConnected) continue; pend.delete(w); if (!el) continue; FM_SD.inP.delete(el); if (!el.closest('[data-fm]')) continue; const st = el.style;
    for (let i = 0; i < st.length; i++) { const k = st[i], v = st.getPropertyValue(k); if (v && FM_LIT1.test(v)) FM_SD.sp.call(st, k, fmValOnce(v), st.getPropertyPriority(k)); } }
  if (pend.size > 4000) { pend.clear(); FM_SD.inP = new WeakSet(); } }

// colours written into the page's markup (style="color: ..."), in what was just added to one of the areas
function fmAttrs(add) { for (const n of add) { if (!n.isConnected) continue; const inR = n.closest('[data-fm]'); const list = inR ? [n, ...n.querySelectorAll('[style]')] : [...n.querySelectorAll('[data-fm] [style], [data-fm][style]')];
  for (const el of list) { const a = el.getAttribute && el.getAttribute('style'); if (!a || !FM_LIT1.test(a)) continue; const b = fmValOnce(a); if (b !== a) el.setAttribute('style', b); } } }

/* the sound pages' two-tone LCD (sampler, instrument, FM): what the screen draws is shown in two colours, the screen's ink (--dsi)
   on its glass (--dsb), by brightness; the night screens are a little dimmer (--lcdk). It used to be a filter and two blend layers
   over a live canvas; now each colour is worked out once. */
const LCD_G = fmChain('grayscale(1) contrast(1.4) brightness(1.5)'), LCD_GI = fmChain('grayscale(1) contrast(1.4) brightness(1.5) invert(1)');
function lcdOf(l) { const dev = l.closest('.pxdev'); if (!dev) return null; const lt = dev.classList.contains('lt'); if (l._lcdG === FM.gen && l._lcd && l._lcdLt === lt) return l._lcd; l._lcdLt = lt;
  const key = lt + '|' + (l.getAttribute('class') || '') + '|' + fmKey(l.parentElement), hit = FM.lc.get(key);   // a screen like one seen before shares its colours
  if (hit) { l._lcdG = FM.gen; l._lcd = hit.L; lcdApply(l, hit.set); return hit.L; }
  const cs = getComputedStyle(dev);
  const P = s => FM_PARSE(cs.getPropertyValue(s).trim() || '#000') || [0, 0, 0, 1], L = lcdInk(P(lt ? '--dsb' : '--dsi'), P(lt ? '--dsi' : '--dsb'), parseFloat(getComputedStyle(l).getPropertyValue('--lcdk')) || 1, lt ? LCD_GI : LCD_G);
  l._lcdG = FM.gen; l._lcd = L; lcdApply(l, null); const set = lcdVars(l, L); set.push(['--lcdbg', `rgb(${L.bg.join(',')})`]); lcdApply(l, set); FM.lc.set(key, { L, set }); return L; }
// one screen's ink, glass and brightness as functions. Apart from lcdOf, because they are kept: in there they would keep the whole page they were first made on.
function lcdInk(ink, glass, k, ch) { const cache = new Map(), seeC = new Map();
  const rgb = (r, g, b) => { const v = fmRGB(ch, r, g, b); return [0, 1, 2].map(i => Math.round(Math.max(v[i] * ink[i] / 255, glass[i]) * k)); };
  const bg = rgb(0, 0, 0);
  // a see-through colour (its own alpha, or the canvas's globalAlpha as ga): the screen used to blend it over its black first and then
  // take the brightness, so a faint fill vanished into the glass. The colour given here lands on the glass where that blend would have.
  const col = (s, ga = 1, bd = null) => { const key = ga === 1 && !bd ? s : s + '@' + ga + '@' + bd; let o = cache.get(key); if (o !== undefined) return o; const p = FM_PARSE(s), A = p ? p[3] * ga : 1;
    if (!p) o = s; else if (A >= 1) o = '#' + rgb(p[0], p[1], p[2]).map(x => x.toString(16).padStart(2, '0')).join('');
    else { const a = Math.max(A, 1e-3), q = bd && FM_PARSE(bd) || [0, 0, 0], U = bd ? rgb(q[0], q[1], q[2]) : bg, M = rgb(p[0] * a + q[0] * (1 - a), p[1] * a + q[1] * (1 - a), p[2] * a + q[2] * (1 - a)), b = Math.min(1, Math.max(a, ...M.map((m, i) => m > U[i] ? (m - U[i]) / (255 - U[i] || 1) : U[i] > m ? (U[i] - m) / (U[i] || 1) : 0))),   // too bright or dark to reach at its own fade: drawn less faded
      x = M.map((m, i) => Math.round(Math.min(255, Math.max(0, (m - (1 - b) * U[i]) / b)))); o = `rgba(${x.join(',')},${+b.toFixed(3)})`; }
    cache.set(key, o); return o; };
  return { col, rgb, bg, bgHex: '#' + bg.map(x => x.toString(16).padStart(2, '0')).join(''), see: c => { let v = seeC.get(c); if (v === undefined) { const q = FM_PARSE(c); v = !!q && q[3] < 1; seeC.set(c, v); } return v; } }; }
function lcdScan(add) { if (!('px' in document.documentElement.dataset)) return; for (const n of add) { if (!n.isConnected) continue;
    for (const l of n.matches('.pxdev .pxlcd') ? [n] : n.querySelectorAll('.pxlcd')) if (l.closest('.pxdev')) lcdOf(l); } }
// every custom property the page's styles define, once (the LCD recolours the colour ones where it starts)
let FM_ALLV = null; const fmAllVars = () => { if (FM_ALLV) return FM_ALLV; const v = new Set();   // read from the text of the styles: walking their rules takes longer, and Safari 15.4 quits on a container rule inside a layer
  for (const e of document.querySelectorAll('style')) if (e.id !== 'fmcss') for (const m of e.textContent.matchAll(/(--[\w-]+)\s*:/g)) v.add(m[1]);
  for (let i = 0; i < document.documentElement.style.length; i++) { const k = document.documentElement.style[i]; if (k.startsWith('--')) v.add(k); } return FM_ALLV = [...v]; };
// the LCD's own parts (titles, boxes, an effect screen's meters) take their colours from variables: those are recoloured where the LCD starts
function lcdApply(l, set) { if (l._lcdV) for (const k of l._lcdV) l.style.removeProperty(k); l._lcdV = null; if (!set) return; for (const [k, v] of set) FM_SD.sp.call(l.style, k, v); l._lcdV = set.map(x => x[0]); }
function lcdVars(l, L) { const cs = getComputedStyle(l), set = [['color', L.col(cs.color)]];
  for (const k of fmAllVars()) { if (k === '--lcdbg' || k === '--lcdk') continue; const v = cs.getPropertyValue(k).trim(); if (!v) continue; if (FM_TRI.test(v)) { const m = v.match(FM_TRI); set.push([k, L.rgb(+m[1], +m[2], +m[3]).join(',')]); } else if (FM_LIT1.test(v)) set.push([k, v.replace(FM_LIT, x => L.col(x))]); }
  return set; }
