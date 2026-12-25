/* ---------- the Sound page as one instrument (2026-11-28, phase 2) ----------
   One dark display you read: the sound's name, where it comes from, its presets, the pages as tabs, the picture, and every control's
   name and value in the column of the knob under it. Under the display, big knobs you turn and nothing else.
   The page renderers still build their own parts (tabs, picture, controls); sndInst() puts them in place, so every control keeps
   its behaviour: drag, d-pad, typing a value, double-tap to reset, automation, undo. */

// the scale printed around a knob: 11 ticks over 270°, the ends and the middle a little longer
const IK_TICKS = (n = 11) => { let s = ''; for (let i = 0; i < n; i++) { const a = (-135 + i * 270 / Math.max(1, n - 1)) * Math.PI / 180, sn = Math.sin(a), cs = -Math.cos(a), r1 = 20.2, r2 = n === 11 && i % 5 === 0 ? 23.4 : 22.4;
  s += `<line x1="${(24 + r1 * sn).toFixed(2)}" y1="${(24 + r1 * cs).toFixed(2)}" x2="${(24 + r2 * sn).toFixed(2)}" y2="${(24 + r2 * cs).toFixed(2)}"/>`; } return s; };
const IK_SCALE = IK_TICKS();
const IK_CAP = '<circle class="ksh" cx="24" cy="25.4" r="16.6"/>';

// a knob made by makeCtl, dressed as a machined one: the scale, a shadow and a bigger cap (its pointer still turns as before)
function ikDress(el) { const svg = el.querySelector('svg'); if (!svg || el.classList.contains('ik')) return; el.classList.add('ik');
  const kb = svg.querySelector('.kb'), ki = svg.querySelector('.ki'); if (kb) kb.setAttribute('r', '16.4'); if (ki) { ki.setAttribute('y1', '19.5'); ki.setAttribute('y2', '10.2'); }
  svg.insertAdjacentHTML('afterbegin', '<g class="kt">' + IK_SCALE + '</g>' + IK_CAP); const kw = h('span', 'kw'); svg.replaceWith(kw); kw.append(h('i', 'kcap'), svg); }   // the cap sits on the svg's own centre, whatever else the control holds

// a choice (selEl) under the display: a detent knob that clicks through its settings, or a round key where a tap opens something
function ikChoice(el) { const reg = el._reg, n = el._n || 2;
  if (!reg || !reg.edit) { el.classList.add('ipush'); el.insertAdjacentHTML('afterbegin', '<i class="pcap"></i>'); return; }
  el.classList.add('idet'); el.classList.toggle('itog', n === 2); el.insertAdjacentHTML('afterbegin', `<span class="kw"><i class="kcap"></i><svg viewBox="0 0 48 48" aria-hidden="true"><g class="kt">${IK_TICKS(Math.min(11, n))}</g>${IK_CAP}<circle class="kb" cx="24" cy="24" r="16.4"/><line class="ki" x1="24" y1="19.5" x2="24" y2="10.2"/></svg></span>`);
  const ki = el.querySelector('.ki'), paint = () => { const i = reg.get(); const r = -135 + 270 * (n > 1 ? clamp(i, 0, n - 1) / (n - 1) : 0); ki.setAttribute('transform', `rotate(${r} 24 24)`); el.style.setProperty('--kr', r + 'deg'); };
  paint(); el._paint = paint;
  // turn it: up or right steps on, down or left steps back, one setting per notch
  let d = null; el.addEventListener('pointerdown', e => { d = { y: e.clientY, x: e.clientX, moved: false, id: e.pointerId }; try { el.setPointerCapture(e.pointerId); } catch (_) {} });
  el.addEventListener('pointermove', e => { if (!d || e.pointerId !== d.id) return; const s = (e.clientX - d.x) - (e.clientY - d.y);
    if (Math.abs(s) >= 22) { const k = s > 0 ? 1 : -1; d.x = e.clientX; d.y = e.clientY; if (!d.moved) pushUndoFor(el); d.moved = true; reg.step(k); paint(); haptic(); } });
  const end = () => { if (d && d.moved) el._swallow = Date.now(); d = null; }; el.addEventListener('pointerup', end); el.addEventListener('pointercancel', end);
  el.addEventListener('click', e => { if (el._swallow && Date.now() - el._swallow < 400) { el._swallow = 0; e.stopImmediatePropagation(); e.preventDefault(); } else requestAnimationFrame(paint); }, true); }
function pushUndoFor(el) { if (UI.view === 'sound') pushUndo('pad:' + UI.pad); }

/* every control carries a small window on the faceplate, under it: its name and its value, read where your thumb is (2026-12-19). The name is the whole word, or
   its short form where that does not fit (PNL_SHORT in ui/panel.js); a value drops its unit before anything else. Widths are worked out from the font, so a page
   of controls is measured once and a turning knob never makes the page lay out. */
// the value, said short: no "dB" (the name says it), no ".0" on a percentage
const ikShort = t => (t || '').trim().replace(/\s*dB$/, '').replace(/^(-?\d+)\.0%$/, '$1%').replace(/^(-?\d+(?:\.\d*[1-9])?)\.?0*\s*kHz$/, '$1k').replace(/^(-?\d+)\.0+\s*(st|ct)$/, '$1 $2');
// a word that still does not fit, said shorter
const IK_VAB = { 'One-shot': '1-shot', Normal: 'Norm', Exponential: 'Exp', Logarithmic: 'Log', Linear: 'Lin', Options: 'More', 'Even = odd': 'Equal', 'All notes': 'All' };
const ikVals = t => { t = (t || '').trim(); const s = ikShort(t), L = [t, s]; if (IK_VAB[t]) L.push(IK_VAB[t]); if (s.includes(' · ')) { const q = s.replace(/\s*Hz/, ''); L.push(q, q.replace(' · ', ' ')); } if (/ (st|ct|oct|ms|Hz|voices?)$/.test(s)) L.push(s.replace(/ \S+$/, '')); return L; };
const ikNames = (full, ab) => { const L = ab ? ab.split('/') : [full], k = L[L.length - 1]; if (PNL_SHORT[k]) L.push(PNL_SHORT[k]); return L.map(x => x.toUpperCase()); };
const IKF = { ctx: null, w: new Map() };
function ikTw(font, t) { const k = font + t; let w = IKF.w.get(k); if (w === undefined) { if (!IKF.ctx) IKF.ctx = document.createElement('canvas').getContext('2d'); CV_FONT.call(IKF.ctx, font); w = IKF.ctx.measureText(t).width; if (IKF.w.size > 4000) IKF.w.clear(); IKF.w.set(k, w); } return w; }
function ikFit(mc) { if (!mc._room) return; const pick = (L, f) => L.find(t => ikTw(f, t) <= mc._room) ?? L[L.length - 1], n = pick(mc._names, mc._fa), v = pick(mc._vals, mc._fv);
  const wide = ikTw(mc._fv, v) > mc._room + .5, vt = wide ? ikCut(v, mc._fv, mc._room) : v; if (n !== mc._n) mc._ab.textContent = mc._n = n; if (vt !== mc._vt) mc._v.textContent = mc._vt = vt; mc.classList.toggle('over', wide || ikTw(mc._fa, n) > mc._room + .5); }
// a name that is too long at its shortest ends in dots, like everywhere else
const ikCut = (t, f, room) => { let k = t.length - 1; while (k > 1 && ikTw(f, t.slice(0, k).trim() + '…') > room) k--; return t.slice(0, k).trim() + '…'; };
// a page's windows, measured once it is on the screen (one of each width: every window of a row is the same size)
function ikRooms(g) { const m = g.querySelector('.mc.kwin'); if (!m || !m.clientWidth) return; const cs = getComputedStyle(m), pads = parseFloat(cs.paddingLeft) + parseFloat(cs.paddingRight), rooms = new Map(), roomOf = mc => { const k = mc.parentNode.style.getPropertyValue('--sp'); if (!rooms.has(k)) rooms.set(k, mc.clientWidth - pads); return rooms.get(k); }, ff = el => { const c = getComputedStyle(el); return `${c.fontWeight} ${c.fontSize} ${c.fontFamily}`; }, fa = ff(m._ab), fv = ff(m._v);
  for (const mc of g.querySelectorAll('.mc.kwin')) { mc._room = roomOf(mc); mc._fa = fa; mc._fv = fv; ikFit(mc); } }
function ikRefit() { IKF.w.clear(); document.querySelectorAll('.kgrid.ikg').forEach(ikRooms); }   // the font has arrived, or the window has another size
function ikWin(mc, lab, short) {
  const full = lab ? lab.textContent : ''; mc.classList.add('ikw'); mc._names = ikNames(full, short); mc._ab = h('b', 'ab', esc(mc._n = mc._names[0])); mc._v = h('span', 'v'); mc.prepend(mc._ab); mc.append(mc._v); if (lab) mc.setAttribute('aria-label', full);
  let last = null; const sync = () => { const src = (mc.classList.contains('amtv') && mc.querySelector('.kval.mamt')) || mc.querySelector('.kval:not(.mamt)') || mc.querySelector('.sw>span,.sw');
    const t = src ? src.textContent : ''; if (t === last) return; last = t; mc._vals = ikVals(t); if (mc._room) ikFit(mc); else mc._v.textContent = mc._vt = mc._vals[1]; };
  sync(); new MutationObserver(sync).observe(mc, { subtree: true, childList: true, characterData: true, attributes: true, attributeFilter: ['class'] });
  // a tap on the window does what a tap on the value in the display did; it never also reaches the control under it
  let g0 = null, slid = false; mc.addEventListener('pointerdown', e => { e.stopPropagation(); slid = false; g0 = mc.parentElement && mc.parentElement.classList.contains('knob') ? { id: e.pointerId, x: e.clientX, y: e.clientY } : null; });
  // a drag that starts on it turns the knob it belongs to, as one from the dial does: the knob takes the finger over
  mc.addEventListener('pointermove', e => { if (!g0 || e.pointerId !== g0.id || Math.hypot(e.clientX - g0.x, e.clientY - g0.y) < 6) return; g0 = null; slid = true;
    mc.parentElement.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, cancelable: true, pointerId: e.pointerId, pointerType: e.pointerType, isPrimary: e.isPrimary, clientX: e.clientX, clientY: e.clientY, button: 0, buttons: 1 })); });
  for (const t of ['pointerup', 'pointercancel']) mc.addEventListener(t, () => { g0 = null; });
  mc.addEventListener('click', e => { if (slid) { slid = false; e.stopImmediatePropagation(); e.stopPropagation(); } }, true); mc.addEventListener('click', e => e.stopPropagation()); }
function ikMap(g, map) {
  map.className = 'sdmap' + (g.classList.contains('k8') ? ' k8' : ''); map.innerHTML = '';
  const mirror = new MutationObserver(ms => { for (const m of ms) { const el = m.target, mc = el._mc; if (!mc) continue; for (const c of ['nf', 'ne', 'drag', 'modded']) mc.classList.toggle(c, el.classList.contains(c)); } });
  for (const el of [...g.children]) { if (el.classList.contains('pxgrp')) continue;
    const mc = h('div', 'mc');
    if (el.classList.contains('knob') && !el.classList.contains('blank')) { ikDress(el); const lab = el.querySelector('.klab'), val = el.querySelector('.kval');
      if (lab) mc.append(lab); if (val) mc.append(val); mc.onclick = () => { const r = el._reg; if (r && r.type) r.type(); }; el.append(mc); ikWin(mc, lab, el._ab); }
    else if (el.classList.contains('selr')) { const lab = el.querySelector('.klab'), sw = el.querySelector('.sw'); if (lab) mc.append(lab); if (sw) mc.append(sw); ikChoice(el);
      mc.onclick = () => { el.click(); if (el._paint) el._paint(); }; mc.classList.add('tap'); el.append(mc); ikWin(mc, lab, el._ab); }
    else { el.classList.add('iblank'); el.append(h('i', 'ikcap')); continue; }
    el._mc = mc; for (const c of ['modded']) mc.classList.toggle(c, el.classList.contains(c));
    mirror.observe(el, { attributes: true, attributeFilter: ['class'] });
  }
  g.classList.add('ikg');
}

const ENG_SHORT = { Wavetable: 'Wave', Instrument: 'Instr', Granular: 'Grain' };   // on a phone's row; the faceplate right below says it in full
/* the display's head: the pad's name, where its sound comes from, and (a synth) its presets. Nothing in it moves with what it says: the name and the preset have
   fields of a fixed width (css/os.css) and are cut when they're longer, so the arrows can be tapped again and again without looking */
function sndHeadInst(pi, kind) {
  const pad = P.pads[pi], hd = h('div', 'sdh'), L = h('div', 'sdl'), R = h('div', 'sdr');
  const nm = h('input', 'sdn'); nm.maxLength = 12; nm.value = pad.name; nm.placeholder = 'Pad name'; nm.setAttribute('aria-label', 'Pad name');
  nm.onfocus = () => pushUndo('pad:' + pi); nm.onblur = () => renderScenes();
  nm.oninput = () => { pad.name = tfName(nm.value, 12); markDirty(); };
  const go = d => { padShow((UI.pad + NPADS + d) % NPADS); UI.tl.target = null; renderView(); };
  // the line under the name: engine (in its colour) · pad · category, e.g. "Wavetable · A02 · Bass"
  const sub = h('div', 'sds'), pv = btn('', () => go(-1), 'tk ar lf'), nx = btn('', () => go(1), 'tk ar rt'); pv.setAttribute('aria-label', 'Previous pad'); nx.setAttribute('aria-label', 'Next pad');
  const id = sndEngine(pi, kind), ec = ENG_COL[id] || ['Sample'], dot = `<i class="edot"></i>`;
  const eb = btn(dot + (ENG_SHORT[ec[0]] ? `<b class="lg">${ec[0]}</b><b class="sh">${ENG_SHORT[ec[0]]}</b>` : `<b>${esc(ec[0])}</b>`) + '<span class="car">▾</span>', () => openSource(pi), 'sdk en cb'); eb.setAttribute('aria-label', 'Engine or sound source');
  if (kind === 'empty') { nm.placeholder = 'Empty pad'; const nav = h('div', 'pnav'), pl = btn(`<span>${padLabel(pi)}</span><i class="car">▾</i>`, () => openPadStrip(), 'tk pl cb'); pl.setAttribute('aria-label', 'Pad: ' + padLabel(pi)); nav.append(pv, pl, nx); R.append(nav); }
  else sub.append(eb, h('span', 'sdot', '·'), pv, btn(padLabel(pi), () => openPadStrip(), 'sdk pl'), nx);
  if (kind === 'synth') { const S = synOf(pi), pr = presetList(pi).find(x => x.n === S.name), g = pr && pr.g && pr.g !== 'Init' && pr.g.length > 3 ? pr.g : ''; if (g) { const c = h('span', 'sdcat', `<span class="sdot">·</span>${esc(g)}`); sub.append(c); requestAnimationFrame(() => { if (c.isConnected && c.scrollWidth > c.clientWidth + 1) c.remove(); }); } }   // the category goes when it does not fit whole
  L.append(nm, sub); hd.append(L, R);
  const keys = h('div', 'sdks');
  if (kind === 'synth') { const S = synOf(pi);
    keys.append(btn('Save', () => textSheet('Save this sound as a preset', S.name && S.name !== 'Init' ? S.name : '', v => { if (savePresetAs(pi, v)) renderView(); }), 'tk'),
      btn('Map', () => { UI.map = UI.map ? null : { src: -1 }; renderView(); }, 'tk' + (UI.map ? ' on' : '')), btn('Browse', () => openSoundBrowser(pi), 'tk'));
    if ((SKINS[engOf(pi)] || {}).play) { const pb = btn('Play', () => audition(pi), 'tk'); pb.setAttribute('aria-label', 'Play the sound'); keys.append(pb); }
    const nav = h('div', 'pnav');
    nav.append(btn('', () => stepPreset(pi, -1), 'tk ar lf'), btn(`<span>${esc(S.name || 'Init')}</span><i class="car">▾</i>`, () => openSoundBrowser(pi), 'tk pn cb'), btn('', () => stepPreset(pi, 1), 'tk ar rt'));
    nav.firstChild.setAttribute('aria-label', 'Previous preset'); nav.lastChild.setAttribute('aria-label', 'Next preset');
    R.append(keys, nav); if (UI.map) { const row = h('div', 'sdrow'); row.append(L, R); hd.classList.add('maph'); hd.append(row, mapStrip(pi)); } }   // Map: a second line, and the key that opened it stays where it is
  else if (kind === 'drum') { const d = pad.drum, types = drumTypesFor(d.mod, machOf(d)), step = k => { const i = types.indexOf(d.type); setDrumType(pi, types[(i + k + types.length) % types.length]); };
    const nav = h('div', 'pnav');
    nav.append(btn('', () => step(-1), 'tk ar lf'), btn(`<span>${esc(drumTypeName(d.mod, d.type))}</span><i class="car">▾</i>`, () => openDrumTypes(pi), 'tk pn cb'), btn('', () => step(1), 'tk ar rt')); nav.firstChild.setAttribute('aria-label', 'Previous type'); nav.lastChild.setAttribute('aria-label', 'Next type');
    R.append(nav); hd.classList.add('nk'); }   // no keys here: its type's name has their room
  else if (kind !== 'empty') { keys.append(pad.src === 'audio' ? btn('Import', () => audImport(pi), 'tk') : btn('Browse', () => openSoundBrowser(pi), 'tk')); R.append(keys); }
  return hd;
}

// tabs in the display: the page renderers' page keys, shown as the display's own tabs
function sdTabs(el, cls = 'sdtabs') { if (!el) return null; el.className = cls; el.removeAttribute('style'); el.querySelectorAll('.key').forEach(k => { k.className = ['on', 'empty'].filter(c => k.classList.contains(c)).join(' '); k.removeAttribute('style'); }); return el; }

// a row to pick from at the top of the screen (an instrument's kinds, a drum's earlier versions): full-size keys, as on the drum's own pages
function subChips(el) { el.className = 'drchips' + (el.classList.contains('cats') ? ' cats' : ''); el.removeAttribute('style'); for (const k of el.children) { k.className = ['pchip', ...['on', 'empty'].filter(c => k.classList.contains(c))].join(' '); k.removeAttribute('style'); } return el; }

/* put a Sound page together: o = { kind, tabs, sub, body: [nodes in the display], after: [nodes between the display and the knobs], grid } */
function sndInst(w, pi, o) {
  w.classList.add('inst'); const sd = h('div', 'sd'), map = h('div', 'sdmap'); if (!o.kind && P.pads[pi].src === 'drum' && P.pads[pi].drum) o.kind = 'drum';   // a drum's every page carries its header
  sd.append(h('div', 'sdsong'), sndHeadInst(pi, o.kind)); if (o.tabs) sd.append(sdTabs(o.tabs));   // first, the song's line (scene, bar, tempo, menu): one display, as drawn
  if (o.sub) { const s = Array.isArray(o.sub) ? o.sub : [o.sub]; const row = h('div', 'sdsub'); s.filter(Boolean).forEach(x => { if (x.classList.contains('lcdbox')) { x.className = 'sdinfo'; row.append(x); } else if (x.childNodes.length) row.append(subChips(x)); }); if (row.childNodes.length) { if (!row.querySelector('button,.sdinfo')) row.classList.add('bare'); if (row.querySelector(':scope > .cats')) row.classList.add('hascats'); sd.append(row); } }
  if (o.top) o.top.forEach(r => sd.append(r));
  for (const b of o.body || []) { if (b.classList && b.classList.contains('disp')) b.classList.add('sdc'); sd.append(b); }
  if (o.grid) ikMap(o.grid, map);
  if (o.map) sd.classList.add('mapping');
  const id = sndEngine(pi, o.kind), ec = ENG_COL[id]; if (ec) { w.style.setProperty('--ec', ec[1]); w.dataset.eng = id; }
  if (isPx() && o.grid) { pxDevice(w, pi, o, sd, id); return; }
  w.append(sd, ...(o.after || [])); if (o.grid) { if (ec) w.append(h('div', 'nplate', `<i></i>${esc(ec[0])}`)); w.append(o.grid); }
}
/* the pixel look (2026-12-19): each engine's own faceplate, a crude, low-res nod to a kind of hardware. The name, engine and browsing sit above it
   on the app's own line; the faceplate holds the page keys, a lo-fi screen (the picture, then the knobs' names and values) and the knobs. */
const PX_DEV = {
  analog: { t: 'Analog', s: 'three oscillator', tf: 'vt', pl: '#141312', ch: '#6B3F22', lg: '#EFEAE0', bb: '#E7E2D6', bi: '#141312', bo: '#F2A43A', boi: '#141312', sb: '#1A0E05', si: '#F5A640', sm: '#5A3510', sf: '#000', kc: '#B8BABD', kl: '#141312', ke: '#000', kt: '#EFEAE0' },
  fm: { t: 'FM', s: 'four operator', tf: 's', pl: '#2A231E', lg: '#E6DCC8', bb: '#3E8E86', bi: '#E6F2EE', bo: '#C9A458', boi: '#2A231E', sb: '#8FA457', si: '#1F2A0C', sm: '#7A8D47', sf: '#0F0C0A', kc: '#3A322C', kl: '#E6DCC8', ke: '#0F0C0A', kt: 'transparent', lt: 1, st: 1 },
  wt: { t: 'Wavetable', s: '', tf: 'vt', pl: '#3D5670', ch: '#151617', lg: '#F0F2F4', bb: '#D8DDE2', bi: '#1B2836', bo: '#E8573A', boi: '#fff', sb: '#071007', si: '#7CE36A', sm: '#1F4A1A', sf: '#0F1722', kc: '#1C1E20', kl: '#F0F2F4', ke: '#0B0C0D', kt: '#C9D3DD' },
  gr: { t: 'Granular', s: 'grain module', tf: 's', pl: '#CBC7D6', lg: '#241C30', bb: '#3A3049', bi: '#EDE9F5', bo: '#7A5BC0', boi: '#fff', sb: '#07090F', si: '#8FF3E6', sm: '#1E3A40', sf: '#6E6880', kc: '#2B2437', kl: '#F2EEFA', ke: '#120D18', kt: '#241C30', rail: 1 },
  sub: { t: 'Sub', s: 'bass line', tf: 's', pl: '#C9C9C4', lg: '#151515', bb: '#E9E8E2', bi: '#151515', bo: '#151515', boi: '#E9E8E2', sb: '#1A0503', si: '#FF4A2A', sm: '#4A120A', sf: '#151515', kc: '#1C1C1C', kl: '#E9E8E2', ke: '#000', kt: '#151515' },
  ins: { t: 'Instrument', s: 'suitcase', tf: 'vt', pl: '#151413', lg: '#E7E2D7', bb: '#2A2826', bi: '#E7E2D7', bo: '#B3352B', boi: '#F3EDE2', sb: '#D9CFAE', si: '#3A2410', sm: '#B9AE8B', sf: '#0A0A09', kc: '#161514', kl: '#E7E2D7', ke: '#000', kt: '#8D8A84', lt: 1, rail: 2 },
  sfx: { t: 'Sweep', s: 'sweep generator', tf: 's', pl: '#5E6A55', lg: '#E9E4CC', bb: '#3E4638', bi: '#E9E4CC', bo: '#E9E4CC', boi: '#3E4638', sb: '#061206', si: '#6CFF7A', sm: '#14401A', sf: '#2C3228', kc: '#161616', kl: '#E9E4CC', ke: '#000', kt: '#E9E4CC' },
  drum: { t: 'Drum', s: 'rhythm composer', tf: 's', pl: '#2B2B2A', lg: '#E8E4D8', bb: '#ECE6D6', bi: '#2B2B2A', bo: '#C8382A', boi: '#fff', sb: '#120807', si: '#FF8A3A', sm: '#3D1E0F', sf: '#111', kc: '#D3CEC0', kl: '#2B2B2A', ke: '#111', kt: '#E8E4D8', st8: 1 },
  sample: { t: 'Sampler', s: 'midi production', tf: 's', pl: '#B9B5AC', lg: '#1E1D1B', bb: '#7E7A72', bi: '#F1EEE6', bo: '#C9372C', boi: '#fff', sb: '#9DB26A', si: '#1E2810', sm: '#879A58', sf: '#2C2B28', kc: '#262524', kl: '#F1EEE6', ke: '#111', kt: '#1E1D1B', lt: 1 } };
// the keys along the bottom: what opens something (Output, Effects, a picker), its name on the left and what it is set to on the right
function pxKeys(els) { const row = h('div', 'pxkeys');
  for (const el of els) { const r = el._reg || {}, lab = r.label || '', b = btn('', () => el.click(), 'pxkey'),
      paint = () => { const v = r.valText ? r.valText() : ''; b.innerHTML = `<small>${esc(lab)}</small><span>${esc(v)}</span>`; b.setAttribute('aria-label', lab + ': ' + v); };
    paint(); if (r.upd) { const u = r.upd; r.upd = () => { u(); paint(); }; } row.append(b); }
  return row; }
function pxDevice(w, pi, o, sd, id) {
  const d = typeof id === 'object' ? id : PX_DEV[id] || PX_DEV.sample, plate = h('div', 'pxdev' + (d.lt ? ' lt' : '') + (d.ch ? ' ch' : '') + (d.rail ? ' rail' + d.rail : '')), hd = sd.querySelector('.sdh');
  plate.dataset.dev = typeof id === 'object' ? 'fx' : PX_DEV[id] ? id : 'sample'; if (d.con) plate.dataset.con = d.con; w.classList.add('pxw');
  for (const k of ['pl', 'ch', 'lg', 'bb', 'bi', 'bo', 'boi', 'sb', 'si', 'sm', 'sf', 'kc', 'kl', 'ke', 'kt', 'kd', 'ao']) if (d[k]) plate.style.setProperty('--d' + k, d[k]);
  const ttl = h('div', 'pxttl' + (d.tf === 'vt' ? ' vt' : ''), `<b>${esc(d.t)}</b><span>${esc(d.s)}</span>`), tabs = sd.querySelector(':scope > .sdtabs');
  if (tabs) { const SH = { Instrument: 'Play', Wavetable: 'Osc', Analog: 'Osc', Granular: 'Grain', Sub: 'Tone', FX: 'Sweep' }; for (const b of tabs.querySelectorAll('button')) { const t = b.textContent.trim(); if (SH[t]) { b.setAttribute('aria-label', t); b.textContent = SH[t]; } } }
  plate.append(ttl); if (d.st) plate.append(h('div', 'pxstripe', '<i></i><i></i><i></i>')); if (tabs) plate.append(tabs);
  // the screen: the page's own picture, then the knobs' short names and values (the knobs on the plate carry no print)
  const lcd = h('div', 'pxlcd'); for (const n of [...sd.children]) if (n !== hd && !n.classList.contains('sdsong') && !n.classList.contains('sdsub') && n !== tabs) lcd.append(n);
  for (const el of o.grid.children) if (el._mc) { el._mc.classList.add('kwin'); el.append(el._mc); }
  sd.append(lcd); sd.classList.add('pxscr'); plate.append(sd);
  for (const n of o.after || []) plate.append(n);
  if (o.grid.dataset.fr) plate.dataset.fr = 1; plate.append(o.grid); if (o.keys && o.keys.length) { o.grid.dataset.ks = 1; plate.append(pxKeys(o.keys)); } requestAnimationFrame(() => ikRooms(o.grid));
  if (d.st8) plate.append(h('div', 'pxst8', Array.from({ length: 16 }, (_, i) => `<i class="c${i >> 2}${[0, 4, 8, 10, 12].includes(i) ? ' on' : ''}"></i>`).join('')));
  const pn = hd.querySelector('.pnav'); if (pn) { const bk = [...hd.querySelectorAll('.sdks .tk')].find(b => b.textContent === 'Browse'); if (bk) bk.remove(); }   // the preset's name opens the browser
  w.append(hd, plate); const sl = typeof id === 'string' && sndSlices(pi); if (sl) { w.append(sl); w.classList.add('hassp'); }   // a sound cut into slices: they are there to play on its every page
}
// each sound engine has its own colour, printed on the body (its name above the knobs) and used for the knobs' pointers, the page
// tab and the arcs of what modulates a control, so you know an analog from a wavetable at a glance. The sounds' own colours stay theirs.
const ENG_COL = { analog: ['Analog', '#D98A3D'], fm: ['FM', '#9A86D0'], wt: ['Wavetable', '#43ADA5'], gr: ['Granular', '#86AD55'], sub: ['Sub', '#C95E4E'], ins: ['Instrument', '#BFA064'], sfx: ['Sweep', '#5F93CC'], drum: ['Drum', '#C7846A'], sample: ['Sampler', '#C9839B'], audio: ['Audio track', '#C9839B'] };
function sndEngine(pi, kind) { const p = P.pads[pi]; return kind === 'synth' || (p.src === 'synth' && p.syn) ? (synOf(pi).eng || 'analog') : p.src === 'drum' ? 'drum' : p.src === 'audio' ? 'audio' : 'sample'; }

/* the pad strip: hold the Pads key (or tap the pad's number in the display) to pick another pad without leaving the page */
function openPadStrip() {
  let bank = UI.bank;
  openSheet('Pick a pad', card => { const top = h('div', 'ptabs'), grid = h('div', 'tgrid');
    const draw = () => { top.innerHTML = ''; top.append(osTabs([...BANKS].map(b => 'Bank ' + b), bank, i => { bank = i; draw(); })); grid.innerHTML = '';
      for (const i of padOrder(16)) { const q = bank * 16 + i, p = P.pads[q], b = btn(esc(p.name || padLabel(q)), () => { closeSheet(); padShow(q); UI.tl.target = null; renderView(); }, q === UI.pad ? 'on' : '');
        osCell(b, p); grid.append(b); }
      if (grid.isConnected) fitFonts(grid); };
    draw(); card.append(top, osPane(grid)); });
}

/* ---------- Map mode: the page stays as it is; one line of sources takes the place of the line under the name ----------
   Light a source, then turn any knob: you set how far that source moves it (the knob's own setting stays put). Tap a value in the
   display for that control's connections: amount, curve, Via, remove. Tap the lit source again to turn knobs normally. */
const MAP_CHIPS = [0, 1, 2, 3, 4, 5, 6, 11, 7, 8, 9, 10, 16, 12, 13, 14, 15];
function mapStrip(pi) {
  const M = UI.map, S = synOf(pi), st = h('div', 'mstrip');
  for (const s of MAP_CHIPS) { const used = (S.mods || []).some(m => m.s === s), b = btn(`<i></i>${esc(SRC_SHORT[s])}`, () => { M.src = M.src === s ? -1 : s; renderView(); }, 'tk mch' + (M.src === s ? ' on' : '') + (used ? ' used' : ''));
    b.style.setProperty('--sc', SRC_COL(s)); b.setAttribute('aria-label', TF_SRC[s]); b.setAttribute('aria-pressed', M.src === s ? 'true' : 'false'); st.append(b); }
  if (P.chans[pi].fx.length) st.append(btn('Effects<svg class="chev" viewBox="0 0 6 10" aria-hidden="true"><path d="M1 1l4 4-4 4"/></svg>', () => openFxTargets(pi), 'tk mch mfxk'));
  st.addEventListener('scroll', () => { M.sx = st.scrollLeft; }, { passive: true });
  requestAnimationFrame(() => { if (!st.isConnected) return; if (M.sx) st.scrollLeft = M.sx; const on = st.querySelector('.on'); if (on && (on.offsetLeft < st.scrollLeft || on.offsetLeft + on.offsetWidth > st.scrollLeft + st.clientWidth)) st.scrollLeft = on.offsetLeft - 12; });
  return st;
}

/* ---------- the Pads page (phase 3): the selected pad on a display, 4 knobs you choose, and note repeat ----------
   The display shows the pad you last played: its name, where its sound comes from, and its waveform with the start and end.
   Under it, 4 knobs. Each pad keeps its own choice (pad.qk, relative keys like '.-2.0' or 'p:pitch'); null means the defaults. */
// A pad's times: a turn multiplies, so 5 milliseconds are as easy to set as 2 seconds
const tLaw = (mn, mx, t0) => { const k = Math.log1p((mx - mn) / t0); return { p: v => Math.log1p(Math.max(0, v - mn) / t0) / k, v: f => mn + t0 * Math.expm1(k * f) }; };
const tKnob = (label, mn, mx, t0, def, o) => Object.assign({ label, min: mn, max: mx, step: .0005, def, t0, law: tLaw(mn, mx, t0), fmt: v => tTxt(v), entry: { unit: 'ms', get: v => +(v * 1000).toFixed(1), set: n => n / 1000 } }, o);
const PAD_ENV = { atk: tKnob('Attack', 0, 2, .006, 0), hold: tKnob('Hold', 0, 1, .006, 0), dec: tKnob('Decay', .005, DEC_FULL, .015, DEC_FULL, { fmt: v => v > 4.2 ? 'Full' : tTxt(v), entry: { unit: 'ms', get: v => v > 4.2 ? '' : +(v * 1000).toFixed(1), set: n => n / 1000 } }),
  sus: { label: 'Sustain', step: .01, coarse: .02, big: .1, def: 1, fmt: v => Math.round(v * 100) + '%' }, rel: tKnob('Release', 0, 4, .01, .05),
  fenv: { label: 'Env amount', min: -1, max: 1, step: .01, coarse: .02, big: .1, def: 0, bipolar: true, fmt: v => (v > 0 ? '+' : '') + Math.round(v * 100) + '%' }, fdec: tKnob('Env decay', .005, 4, .015, PAD_ENV0.fdec),
  fin: tKnob('Fade in', 0, 2, .006, 0, { fmt: v => v < .0005 ? 'Off' : tTxt(v) }), fout: tKnob('Fade out', 0, 2, .006, 0, { fmt: v => v < .0005 ? 'Off' : tTxt(v) }), glide: tKnob('Glide', 0, 1, .01, .08) };
const QK_PAD = {
  pitch: { label: 'Tune', entry: ENTRY.st, min: -24, max: 24, step: 1, coarse: 1, big: 12, def: 0, bipolar: true, fmt: v => (v > 0 ? '+' : '') + v + ' st' },
  fine: { label: 'Fine', entry: ENTRY.ct, min: -100, max: 100, step: 1, coarse: 10, big: 50, def: 0, bipolar: true, fmt: v => (v > 0 ? '+' : '') + v + ' ct' },
  start: { label: 'Start', step: .001, coarse: .01, big: .05, def: 0, fmt: v => (v * 100).toFixed(1) + '%' },
  end: { label: 'End', step: .001, coarse: .01, big: .05, def: 1, fmt: v => (v * 100).toFixed(1) + '%' },
  atk: PAD_ENV.atk, hold: PAD_ENV.hold, dec: PAD_ENV.dec, sus: PAD_ENV.sus, rel: PAD_ENV.rel, fenv: PAD_ENV.fenv, fdec: PAD_ENV.fdec, glide: PAD_ENV.glide };
const qkHasPad = p => p.src === 'sample' || p.src === 'drum';   // the pad's own sound settings: samples and drums (a synth has its own)
function qkValid(pi, k) { const p = P.pads[pi]; if (typeof k !== 'string') return false;
  if (k.startsWith('p:')) return !!QK_PAD[k.slice(2)] && qkHasPad(p);
  const { s, i } = tfParseKey(pi + k); if (p.src === 'audio' && s < -1) return false;
  if (s === -1) return i >= 0 && i <= 3 || (i === 4 && conOn());
  if (s === -2) return i >= 0 && i <= 2;
  if (s === -3) return p.src === 'synth' && !!p.syn && synAutoIds(pi).some(id => TFSYN_ID[id].i === i);
  const f = P.chans[pi].fx[s]; return s >= 0 && s < NSLOTS && !!f && (i === -1 || (i >= 0 && !!fxParams(f)[i] && !fxParams(f)[i].opts)); }
function qkDefaults(pi) { const p = P.pads[pi];
  if (p.src === 'audio') return ['.-1.0', '.-1.1', '.-1.2', '.-1.3'];
  if (p.src === 'synth' && p.syn) { const m = synAutoIds(pi).filter(id => id[0] === 'm').map(id => '.-3.' + TFSYN_ID[id].i), c = [...new Set([...m, '.-2.0', '.-2.1'])]; return [c[0], c[1], c[2], '.-1.2']; }
  return ['p:pitch', p.src === 'drum' ? 'p:dec' : 'p:rel', '.-2.0', '.-1.2']; }
function qkList(pi) { const d = qkDefaults(pi), q = P.pads[pi].qk; return d.map((k, i) => q && q[i] && qkValid(pi, q[i]) ? q[i] : k); }
function qkCtl(pi, k, after) {
  if (k.startsWith('p:')) return padParam(pi, k.slice(2), Object.assign({}, QK_PAD[k.slice(2)], { after }));
  const m = keyMeta(pi + k), lab = tfParseKey(pi + k).s >= 0 ? m.short.replace(/^\d+·/, '') : m.short === 'Vol' ? 'Volume' : m.short;
  return keyParam(pi + k, { label: lab, after }); }
function qkName(pi, k) { if (k.startsWith('p:')) return QK_PAD[k.slice(2)].label; const m = keyMeta(pi + k); return m.label; }

// choose what one of the 4 knobs turns, from this pad's own settings, its channel, its synth and its effects
function openQkSheet(pi, slot) {
  const p = P.pads[pi], cur = qkList(pi)[slot];
  openSheet(`Knob ${slot + 1} · ${padLabel(pi)} ${p.name || ''}`.trim(), card => {
    const pick = k => { pushUndo('pad:' + pi); const q = qkList(pi); q[slot] = k; const d = qkDefaults(pi); p.qk = q.every((x, i) => x === d[i]) ? null : q; markDirty(); closeSheet(); renderView(); };
    const gs = [], list = (title, keys) => { keys = keys.filter(k => qkValid(pi, k)); if (keys.length) gs.push([title, keys.map(k => osItem(esc(k.endsWith('.-1') && k[1] !== '-' ? 'On / off' : qkName(pi, k)), k === cur, () => pick(k)))]); };
    list('Sound', Object.keys(QK_PAD).map(n => 'p:' + n));
    list('Filter', ['.-2.0', '.-2.1', '.-2.2']);
    list('Channel', [0, 1, 2, 3, 4].map(i => '.-1.' + i));
    if (p.src === 'synth' && p.syn) list('Synth', synAutoIds(pi).map(id => '.-3.' + TFSYN_ID[id].i));
    P.chans[pi].fx.forEach((f, s) => list(`Insert ${s + 1} · ${FX_DEFS[f.type].name}`, ['.' + s + '.-1'].concat(fxParams(f).map((_, i) => '.' + s + '.' + i))));
    card.append(btn('Type a value…', () => { const el = document.querySelector(`.pdsp .mc[data-slot="${slot}"]`), knob = el && el._knob; closeSheet(); if (knob && knob._reg && knob._reg.type) knob._reg.type(); }), osTree(gs, 'qk', 2));
    const d = qkDefaults(pi)[slot]; if (cur !== d) { const l = h('div', 'list'), li = h('div', 'li'); li.innerHTML = `<div class="lt"><b>Back to ${esc(qkName(pi, d))}</b><span>this knob's default</span></div>`; li.onclick = () => pick(d); l.append(li); card.append(h('div', 'sec', 'Default'), l); }
  });
}

// the display and the knobs for the selected pad; rebuilt when another pad is picked
function padInst(chop) {
  const pi = UI.pad, p = P.pads[pi], d = h('div', 'pdsp'), g = h('div', 'kgrid'), map = h('div'); d._pi = pi;
  const hd = h('div', 'pdh'), L = h('button', 'pdl'), R = h('div', 'pdr'), s = SAMPLES.get(p.sample);
  const src = p.src === 'synth' ? 'Synth' : p.src === 'drum' ? 'Drum' : p.src === 'audio' ? 'Audio track' : padUsed(p) ? 'Sample' : 'Empty';
  L.innerHTML = `<b>${esc(p.name || (padUsed(p) ? src : 'Empty pad'))}</b><span>${esc([src, padLabel(pi), s && p.src !== 'synth' ? pdLen(s.frames / s.sr) : ''].filter(Boolean).join(' · '))}</span>`;
  L.setAttribute('aria-label', 'Open this pad\'s sound'); L.onclick = () => setView('sound');
  const mix = pdMix(), vk = btn(mix ? 'Mix · ' + (PAD_SCOPES.find(x => x[0] === padScopeMode()) || PAD_SCOPES[0])[1] : 'Pad', pdNext, 'pdv'); vk.setAttribute('aria-label', 'Display: this pad or the mix'); R.replaceWith(vk);
  hd.append(L, vk); d.append(hd);
  if (!chop || mix) { const wv = h('div', 'pdw' + (mix ? ' mix' : '')), cv = h('canvas'); wv.append(cv); d.append(wv); if (mix) { cv.onclick = padScopeNext; scopeView(cv, () => drawPadScope(cv)); } else { pdBindWave(cv); wv.append(h('i', 'pdph')); } }
  const redraw = () => pdDraw(true);
  qkList(pi).forEach((k, i) => { const el = qkCtl(pi, k, redraw); g.append(el); });
  ikMap(g, map); d.append(map);
  [...map.children].forEach((mc, i) => { mc.dataset.slot = i; mc._knob = g.children[i]; mc.onclick = () => openQkSheet(UI.pad, i); mc.setAttribute('role', 'button'); mc.setAttribute('aria-label', 'Choose what knob ' + (i + 1) + ' turns'); });
  g.classList.add('pdk');
  return [d, g];
}
// the display shows the picked pad's sound, or the mix (its rolling waveform, spectrum or scope); tap the key in its corner to change
const pdMix = () => (anPrefs().pdv || 'pad') === 'mix';
function pdNext() { const A = anPrefs(); if (!pdMix()) { A.pdv = 'mix'; A.pad = 'wave'; } else { const i = PAD_SCOPES.findIndex(x => x[0] === padScopeMode()); if (i >= PAD_SCOPES.length - 1) A.pdv = 'pad'; else A.pad = PAD_SCOPES[i + 1][0]; }
  SCOPE.osc = null; savePrefs(); const d = document.querySelector('.pdsp'); if (d) { d._pi = -1; pdFollowNow(); } scopeWant(); wake(); }
const pdTime = (f, dur) => { const v = f * dur, m = Math.floor(v / 60); return dur < 1 ? Math.round(v * 1000) + ' ms' : m + ':' + (v - m * 60).toFixed(2).padStart(5, '0'); };
const pdLen = v => v < 1 ? Math.round(v * 1000) + ' ms' : v.toFixed(1) + ' s';   // a short sound reads in ms: a kick is 180 ms, not 0.2 s
// the waveform: drawn when something about it changes, never per frame
function pdPeaks(g, pk, n, W, H, col, rev) { const mid = H / 2, A = H * .47, cols = Math.max(2, Math.round(W / 1.5));
  if (isPx()) { const m = new Float32Array(W * 2); for (let x = 0; x < W; x++) { let k0 = Math.floor(x / W * n), k1 = Math.max(k0 + 1, Math.floor((x + 1) / W * n)), a = 0; for (let k = k0; k < k1 && k < n; k++) { const j = rev ? n - 1 - k : k; a = Math.max(a, Math.abs(pk[j * 2]), Math.abs(pk[j * 2 + 1])); } m[x * 2] = -a; m[x * 2 + 1] = a; }
    sFill(g, m, 0, W - 1, x => x, mid, A, col, .85, 1); return; }   // the pixel look: the sound's body, solid and mirrored, as on the Sample page
  g.fillStyle = col; g.globalAlpha = .8; g.beginPath(); const at = c => Math.min(n - 1, Math.floor(c / cols * n)), rv = k => rev ? n - 1 - k : k;
  for (let c = 0; c < cols; c++) g.lineTo(W * c / cols, mid - Math.max(.02, pk[rv(at(c)) * 2 + 1]) * A);
  for (let c = cols - 1; c >= 0; c--) g.lineTo(W * c / cols, mid - Math.min(-.02, pk[rv(at(c)) * 2]) * A); g.closePath(); g.fill(); g.globalAlpha = 1; }
// a synth pad's sound, drawn: one note (a beat long, at the pad's own pitch) played offline through its channel, the way Freeze does.
// Kept per sound, so going back to a pad or a setting costs nothing; one at a time, the picked pad first, the rest of the bank after
// (for the pads' faces). While a knob turns, the last drawing stays up and the new one is made once it settles.
const PDSYN = { busy: false, tm: 0, q: [], last: new Map() }, SYNR = new Map(), PDSYN_LEN = BEAT;
function pdSynSig(pi) { const p = P.pads[pi]; return JSON.stringify([p, P.chans[pi], P.bpm]); }
function synRendered(pi) { const p = P.pads[pi]; return p && p.src === 'synth' && p.syn ? SYNR.get(pdSynSig(pi)) || null : null; }
function synWant(pi, first) { const k = PDSYN.q.indexOf(pi); if (k >= 0) PDSYN.q.splice(k, 1); if (first) PDSYN.q.unshift(pi); else PDSYN.q.push(pi); if (!PDSYN.busy) setTimeout(synPump, 0); }
function pdSynFor(pi) { const r = synRendered(pi); if (r) { PDSYN.last.set(pi, r); return r; } const old = PDSYN.last.get(pi);
  if (old) { clearTimeout(PDSYN.tm); PDSYN.tm = setTimeout(() => synWant(pi, true), 180); return old; }   // a knob is turning: keep the last drawing
  synWant(pi, true); return null; }
// what a pad's drawing needs from its render: the outline over time and a cycle pair every so often. Plain maths and nothing else, so the
// render worker runs it too (it gets this function's own text) and only the small results come back.
function synAnalyze(L, R, sr) { R = R || L;
    let end = L.length - 1; while (end > 0 && Math.abs(L[end]) < 1e-3 && Math.abs(R[end]) < 1e-3) end--; end = Math.max(Math.round(sr * .05), end + 1);
    const n = 600, pk = new Float32Array(n * 2); let top = 1e-6;
    for (let i = 0; i < n; i++) { let lo = 0, hi = 0; const a = Math.floor(i * end / n), b = Math.max(a + 1, Math.floor((i + 1) * end / n)); for (let k = a; k < b; k++) { const v = (L[k] + R[k]) * .5; if (v < lo) lo = v; if (v > hi) hi = v; } pk[i * 2] = lo; pk[i * 2 + 1] = hi; top = Math.max(top, hi, -lo); }
    for (let i = 0; i < pk.length; i++) pk[i] /= top;   // drawn full height, like a sample
    // the sound over time, for the Sound page's Main picture: one cycle pair every so often, from the attack to the tail (same scale throughout, so it fades as the sound does)
    const m = k => (L[k] + R[k]) * .5, CF = 24, CN = 128, cyc = new Float32Array(CF * CN); let per = 0;
    { const w0 = Math.min(end - 1, Math.round(sr * .03)), wn = Math.min(1400, end - w0 - 820); if (wn > 64) { const c = []; let mx = 0; for (let lag = 12; lag <= 800; lag++) { let a = 0, e0 = 0, e1 = 0; for (let i = 0; i < wn; i += 2) { const x = m(w0 + i), y = m(w0 + i + lag); a += x * y; e0 += x * x; e1 += y * y; } c[lag] = a / Math.sqrt(e0 * e1 + 1e-12); mx = Math.max(mx, c[lag]); }
      for (let lag = 13; lag < 800; lag++) if (c[lag] > .88 * mx && c[lag] >= c[lag - 1] && c[lag] >= c[lag + 1]) { per = lag; break; } } }
    if (!per) per = Math.round(sr / 261.63);
    for (let f = 0; f < CF; f++) { let a = Math.floor(f / (CF - 1) * Math.max(0, end - 2 * per - 2)); for (let k = 0; k < per && a + 1 < end; k++, a++) if (m(a) <= 0 && m(a + 1) > 0) break;
      for (let i = 0; i < CN; i++) { const x = a + i / CN * 2 * per, k = Math.floor(x), fr = x - k; cyc[f * CN + i] = k + 1 < L.length ? (m(k) + (m(k + 1) - m(k)) * fr) / top : 0; } }
    return { pk, dur: end / sr, cyc, cf: CF, cn: CN };
}
async function synPump() { if (PDSYN.busy) return; let pi; while (PDSYN.q.length) { pi = PDSYN.q.shift(); const p = P.pads[pi]; if (p && p.src === 'synth' && p.syn && !SYNR.has(pdSynSig(pi))) break; pi = null; } if (pi == null) return;
  PDSYN.busy = true; const sig = pdSynSig(pi);
  try { const ik = insOf(P.pads[pi]); if (ik) { await insAll([P.pads[pi]]); if (insAway(ik)) { PDSYN.busy = false; return; } }   // not fetched: no picture yet, asked for again when it is
    const sc = Object.assign(emptyScene(), { bars: 1, notes: { [pi]: [{ t: 0, len: PDSYN_LEN, p: 0, v: .8 }] } }), Q = Object.assign({}, P, { scenes: [sc] });
    const a = await renderPadArt(pi, Q, { order: [{ scene: 0, reps: 1 }], tail: 1.5, tap: pi, sr: 16000, maxSec: 2.5 });
    const res = Object.assign({ pi, off: PDSYN_LEN * 60 / (P.bpm * BEAT) }, a); SYNR.set(sig, res); PDSYN.last.set(pi, res); if (SYNR.size > 64) SYNR.delete(SYNR.keys().next().value);
  } catch (e) { SYNR.set(sig, null); }
  PDSYN.busy = false;
  if (UI.view === 'pads') { if (UI.pad === pi) pdDraw(true); if (UI.padArt === true) refreshPadDots(); }
  if (UI.view === 'sound' && UI.pad === pi && typeof drawSynDisp === 'function') drawSynDisp();
  if (PDSYN.q.length) setTimeout(synPump, 30); }
function pdDraw(force) {
  const d = document.querySelector('.pdsp'); if (!d) return; const wv = d.querySelector('.pdw:not(.mix)'), cv = wv && wv.firstChild; if (!cv) return;
  const W = Math.round(wv.clientWidth), H = Math.round(wv.clientHeight); wv.classList.toggle('gone', H < 22); if (H < 22 || W < 8) return; if (d._pi < -1) { pfxDraw(cv, W, H, -2 - d._pi, force); return; }   // a played effect's picture (ui/pfx.js)
  const p = P.pads[d._pi], sig = [padArtSig(p) || p.src, p.start, p.end, W, H, p.src === 'synth' ? pdSynSig(d._pi) + (synRendered(d._pi) ? 'r' : '') : p.src === 'audio' ? audSongSig(d._pi) : '', chopOf(d._pi) ? chopOf(d._pi).pts.join(',') : ''].join('|'); if (!force && cv._sig === sig) return; cv._sig = sig;
  const dpr = Math.min(3, window.devicePixelRatio || 1); cv.width = W * dpr; cv.height = H * dpr; const g = cv.getContext('2d'); g.setTransform(dpr, 0, 0, dpr, 0, 0); g.clearRect(0, 0, W, H);
  const s = SAMPLES.get(p.sample), col = PAD_COLORS[p.color];
  if (p.src === 'synth' && p.syn) { const r = pdSynFor(d._pi); if (!r) { padArtPaint(g, p, W, H, dpr); return; } pdPeaks(g, r.pk, r.pk.length / 2, W, H, col, false); return; }
  if (p.src === 'audio' && audSongPaint(g, d._pi, 0, 0, W, H, col, { scenes: 1, labels: 1, foot: 1 })) return;
  if (!s || p.src === 'audio') { g.fillStyle = COL.dim; g.font = `400 12px ${FONT_LCD}`; g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillText(p.src === 'audio' ? 'No clips' : 'Empty', W / 2, H / 2); return; }
  pdPeaks(g, samplePeaks(s, 600), 600, W, H, col, p.reverse);
  const ch = chopOf(d._pi); if (ch) { g.fillStyle = COL.ink; g.globalAlpha = .4; ch.pts.forEach((v, k) => { if (k) g.fillRect(Math.round(v * W), 0, 1, H); }); g.globalAlpha = 1; }   // a chopped pad: its slices as fine lines
  const xs = Math.round(p.start * W), xe = Math.round(p.end * W); g.fillStyle = 'rgba(0,0,0,.55)'; g.fillRect(0, 0, xs, H); g.fillRect(xe, 0, W - xe, H);
  g.fillStyle = COL.ink; g.fillRect(xs - 1, 0, 2, H); g.fillRect(xe - 1, 0, 2, H);
  if (p.start > 0 || p.end < 1) { const dur = s.frames / s.sr, t = pdTime(p.start, dur) + ' – ' + pdTime(p.end, dur); g.font = `400 10.5px ${FONT_LCD}`; g.textAlign = 'right'; g.textBaseline = 'bottom'; const tw = g.measureText(t).width; g.fillStyle = 'rgba(0,0,0,.6)'; g.fillRect(W - tw - 8, H - 15, tw + 8, 15); g.fillStyle = COL.mute; g.fillText(t, W - 4, H - 2); } }   // the trimmed part's times, only once it's trimmed
// on the waveform: drag near the start or the end to move it; a tap plays the pad
function pdBindWave(cv) { let d = null;
  cv.addEventListener('pointerdown', e => { ensureAudio(); const pi = UI.pad, p = P.pads[pi]; d = { x0: e.clientX, moved: false, pushed: false, pi };
    if (!p.sample || !qkHasPad(p)) return; try { cv.setPointerCapture(e.pointerId); } catch (_) {} const r = cv.getBoundingClientRect(), f = (e.clientX - r.left) / r.width; d.which = Math.abs(f - p.start) < Math.abs(f - p.end) ? 'start' : 'end'; });
  cv.addEventListener('pointermove', e => { if (!d || !d.which) return; if (Math.abs(e.clientX - d.x0) > 5) d.moved = true; if (!d.moved) return;
    if (!d.pushed) { pushUndo('pad:' + d.pi); touchPad(d.pi); d.pushed = true; } const p = P.pads[d.pi], r = cv.getBoundingClientRect(), f = clamp((e.clientX - r.left) / r.width, 0, 1);
    if (d.which === 'start') p.start = Math.min(f, p.end - .01); else p.end = Math.max(f, p.start + .01); if (p.chop) chopLater(d.pi); syncPad(d.pi); pdDraw(true); UI.regs.forEach(x => x.upd && x.upd()); markDirty(); });
  const up = () => { if (d && !d.moved) audition(d.pi); if (d && d.pushed) refreshPadDots(); d = null; }; cv.addEventListener('pointerup', up); cv.addEventListener('pointercancel', () => { d = null; }); }
// another pad picked (by playing it): the display and knobs follow
let pdRaf = 0;
function pdFollow() { if (!pdRaf) pdRaf = requestAnimationFrame(pdFollowNow); }   // once a frame at most: fast playing across pads rebuilds the knobs once
function pdFollowNow() { pdRaf = 0; const d = document.querySelector('.pdsp'); if (!d || UI.view !== 'pads') return; if (d._pi === pdKey()) { pdDraw(); return; }
  const k = document.querySelector('#view .pdk'), [nd, ng] = pdMake(); d.innerHTML = ''; d.append(...nd.childNodes); d._pi = nd._pi; if (k) k.replaceWith(ng); UI.regs = UI.regs.filter(r => r.el && r.el.isConnected); SCOPE.views = SCOPE.views.filter(v => v.cv.isConnected); requestAnimationFrame(() => pdDraw(true)); }

// a finger on the display or a knob in the moment they still show the pad before (see PICK): they follow at once and the finger has hold of the new pad's; a key keeps its place until it is let go
document.addEventListener('pointerdown', e => { const t = e.target; if (!PICK.due || !e.isTrusted || !t.closest || !t.closest('.pdsp,.pdk')) return;
  if (t.closest('button,[role=button]')) { clearTimeout(PICK.tm); PICK.tm = setTimeout(pickFollow, 500); return; }
  pickFollow(); pdFollowNow(); if (t.isConnected) return; e.stopPropagation(); const n = document.elementFromPoint(e.clientX, e.clientY);
  if (n) n.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, cancelable: true, composed: true, pointerId: e.pointerId, pointerType: e.pointerType, isPrimary: e.isPrimary, clientX: e.clientX, clientY: e.clientY, button: e.button, buttons: e.buttons })); }, true);

// note repeat: while on, a held pad plays again on the grid (the rate is held under the key); chords repeat whole
const RPT_RATES = [[96, '1/4'], [48, '1/8'], [32, '1/8T'], [24, '1/16'], [16, '1/16T'], [12, '1/32']];
const rptName = r => (RPT_RATES.find(x => x[0] === r) || RPT_RATES[3])[1];
// (lit, the key says its rate; it is as wide as its own name either way, so nothing beside it moves)
function rptKey() { let held = false, t = 0; const b = btn(`<i>Repeat</i><b>${UI.rpt ? rptName(UI.rpt) : 'Repeat'}</b>`, () => { if (held) { held = false; return; } UI.rpt = UI.rpt ? 0 : (UI.rptR || 24); hint(UI.rpt ? 'Repeat ' + rptName(UI.rpt) : 'Repeat off'); renderView(); }, 'key sm rpt' + (UI.rpt ? ' on' : ''));
  b.setAttribute('aria-label', 'Note repeat (hold: rate)');
  b.addEventListener('pointerdown', () => { held = false; clearTimeout(t); t = setTimeout(() => { held = true; haptic(); openRptSheet(); }, 450); }); for (const ev of ['pointerup', 'pointercancel', 'pointerleave']) b.addEventListener(ev, () => clearTimeout(t));
  return b; }
function openRptSheet() { openSheet('Repeat rate', card => { const l = h('div', 'g3');
  for (const [r, n] of RPT_RATES) l.append(osRadio(n, (UI.rpt || UI.rptR || 24) === r, () => { UI.rptR = r; UI.rpt = r; savePrefs(); closeSheet(); renderView(); }));
  card.append(h('div', 'sec', 'A held pad plays again every'), l); }); }

// the playhead on the pad's waveform: where the sound is, from when it started and how fast it plays (pitch, stretch); a line moved by
// transform, one frame at a time and only while a sound plays, so it costs almost nothing. A gate or loop stops when let go.
const PDPH = { on: null, raf: 0, el: null, W: 0 }; addEventListener('resize', () => { PDPH.W = 0; });
function pdPlay(pi, semi = 0, song = false) { const p = P.pads[pi], s = SAMPLES.get(p.sample); if (UI.view !== 'pads' || pi !== UI.pad || pdMix() || padChop() || fxBank()) return;
  const now = performance.now(); const o0 = PDPH.on; if (o0 && o0.pi === pi && (now - o0.t0 < 40 || (song && o0.held && !o0.done && now - o0.t0 < 400))) return;   // the same hit, heard back from the engine
  if (p.src === 'synth') { const r = synRendered(pi) || PDSYN.last.get(pi); if (!r) return; PDPH.on = { pi, t0: now, syn: r, held: !song, cyc: synAmpCycle(p.syn) }; if (!PDPH.raf) PDPH.raf = requestAnimationFrame(pdPhTick); return; }   // a synth: its rendered note, waiting at the note's end while held
  if (!s || !qkHasPad(p)) return;
  const c = chopOf(pi); if (c) { const k = clamp(Math.round(semi), 0, c.pts.length - 1), [a, b] = sliceRange(p, k);   // a chopped pad: the note is a slice number, and the playhead runs over that slice only
    PDPH.on = { pi, t0: now, rate: sliceRate(p), dur: s.frames / s.sr, held: p.mode === 'gate' && !song, a, b }; if (!PDPH.raf) PDPH.raf = requestAnimationFrame(pdPhTick); return; }
  const rate = Math.pow(2, (p.pitch + p.fine / 100 + semi) / 12) * (p.tempo > 0 ? P.bpm / p.tempo : 1), dur = s.frames / s.sr;
  PDPH.on = { pi, t0: now, rate, dur, held: p.mode !== 'one' }; if (!PDPH.raf) PDPH.raf = requestAnimationFrame(pdPhTick); }
// a looping amp envelope's cycle in seconds (as the engine times it: Sync rounds to note values, a Rate makes the whole cycle one), or 0
function synAmpCycle(S) { const v = id => S.p[id] ?? TFSYN_ID[id].d; if (v('am') !== 'Loop') return 0;
  const beat = 60 / P.bpm, rate = v('al'), sync = x => { const k = tfEnvDiv(x); return k < 0 ? x : TF_ENV_DIVS[k][1] * beat; };
  if (rate && rate !== 'Free') { const d = TF_ENV_DIVS.find(x => x[0] === rate); return d ? d[1] * beat : 0; }
  const A = v('aa'), D = v('ad'); return v('ay') === 'Sync' ? sync(A) + sync(D) : A + D; }
function pdPhStop(pi) { const o = PDPH.on; if (o && o.pi === pi && o.held && !o.done) { o.done = true; o.up = performance.now(); } }
function pdPhTick() { PDPH.raf = 0; const o = PDPH.on; let el = PDPH.el; if (!el || !el.isConnected) { el = PDPH.el = document.querySelector('.pdw .pdph'); PDPH.W = 0; } if (!o || !el || UI.pad !== o.pi) { if (el) el.style.opacity = 0; PDPH.on = null; return; }
  if (el.closest('.pdsp')._pi !== o.pi) { if (performance.now() - o.t0 < 1000) PDPH.raf = requestAnimationFrame(pdPhTick); else PDPH.on = null; return; }   // the display still shows the last pad: it follows in a moment
  const p = P.pads[o.pi], W = PDPH.W || (PDPH.W = el.parentNode.clientWidth);   // measured once, not on every frame: reading a size makes the browser lay the page out there and then
  if (o.syn) { const r = o.syn, now = performance.now(), off = r.off * 1000, cy = o.cyc * 1000, loop = o.held && cy > 20 && cy < off;   // a looping envelope starts its attack again every cycle while held, and so does the playhead
    const sec = (!o.held ? now - o.t0 : loop ? (o.done ? (o.up - o.t0 < cy ? o.up - o.t0 : off) + (now - o.up) : (now - o.t0) % cy) : o.done ? Math.min(o.up - o.t0, off) + (now - o.up) : Math.min(now - o.t0, off)) / 1000, f = sec / r.dur;   // let go after it looped: on into the release, where the drawing has it   // held past the rendered note: it waits there, and plays on through the release once let go
    if (f >= 1) { el.style.opacity = 0; PDPH.on = null; return; } el.style.transform = `translateX(${(f * W).toFixed(1)}px)`; el.style.opacity = 1; PDPH.raf = requestAnimationFrame(pdPhTick); return; }
  const t = (performance.now() - o.t0) / 1000 * o.rate / o.dur;   // fraction of the whole sample played
  const s0 = o.a != null ? o.a : p.start, s1 = o.b != null ? o.b : p.end;
  let f = s0 + t; if (p.mode === 'loop' && !o.done && o.a == null) { const a = clamp(p.loopS, p.start, p.end), L = Math.max(.001, p.end - a); if (f > p.end) f = a + ((f - a) % L); }
  if (f >= s1 || (o.done && p.mode !== 'one')) { el.style.opacity = 0; PDPH.on = null; return; }
  const x = (p.reverse ? s1 - (f - s0) : f) * W; el.style.transform = `translateX(${x.toFixed(1)}px)`; el.style.opacity = 1; PDPH.raf = requestAnimationFrame(pdPhTick); }
