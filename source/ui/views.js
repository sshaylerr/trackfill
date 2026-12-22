/* ---------- icons ---------- */
const IC = {
  del: '<svg viewBox="0 0 24 24"><path d="M9 3h6l1 2h4v2H4V5h4zM6 9h12l-1 12H7z"/></svg>',
  draw: '<svg viewBox="0 0 24 24"><path d="M4 17.5V20h2.5L17 9.5 14.5 7zM19.7 6.8l-2.5-2.5-1.6 1.6 2.5 2.5z"/></svg>',
  select: '<svg viewBox="0 0 24 24"><path d="M3 3h4v2H5v2H3zm6 0h6v2H9zm8 0h4v4h-2V5h-2zM3 9h2v6H3zm16 0h2v4h-2zM3 17h2v2h2v2H3zm6 2h4v2H9zm5.5-6.5l7 2.6-3 1.2 2.6 2.6-1.4 1.4-2.6-2.6-1.2 3z"/></svg>',
  follow: '<svg viewBox="0 0 24 24"><path d="M5 3h2.2v18H5zM10 7l9 5-9 5z"/></svg>',
  split: '<svg viewBox="0 0 24 24"><path d="M11 2h2v20h-2zM3 7h6v10H3zM15 7h6v10h-6z" opacity=".95"/></svg>',
  shapes: '<svg viewBox="0 0 24 24"><path d="M2 18c4 0 5-12 10-12s6 12 10 12v2.2C17 20.2 16 8.2 12 8.2S7 20.2 2 20.2z"/></svg>',
  left: '<svg viewBox="0 0 24 24"><path d="M15 5l-8 7 8 7z"/></svg>', right: '<svg viewBox="0 0 24 24"><path d="M9 5l8 7-8 7z"/></svg>' };

/* ---------- pads ---------- */
function renderPads(V) {
  const w = h('div', 'padsView'), top = h('div', 'toolbar');
  const ck = () => chopOf(UI.pad) ? 'Chop' : 'Keys';
  // four columns over the pads' four: Repeat and the Keys (or Chop) key never move, whatever the pads are playing
  if (UI.keys && chopOf(UI.pad)) top.append(h('i', 'tgap'), rptKey(), btn('Chop', () => { UI.keys = false; renderView(); }, 'key sm on kbtn'));
  else if (UI.keys) { const oct = h('div', 'koct'); oct.append(btn(IC.left, () => keysOct(-1), 'key sm ic'), btn(IC.right, () => keysOct(1), 'key sm ic'));
    const ml = keysModeLabel(UI.pad), mb = btn('', () => openKeysSheet(UI.pad), 'key sm kmode'); mb.innerHTML = `<span class="lg">${ml} ▾</span><span class="sh">${ml === '16 Levels' ? 'Levels' : ml} ▾</span>`;
    top.append(oct, mb, rptKey(), btn('Keys', () => { UI.keys = false; stopLatch(); renderView(); }, 'key sm on kbtn')); }
  else top.append(seg(['A', 'B', 'C', 'D'], UI.bank, i => { UI.bank = i; UI.pad = i * 16 + UI.pad % 16; renderView(); savePrefs(); }), rptKey(), btn(ck(), () => { UI.keys = true; renderView(); }, 'key sm kbtn'));
  // Import and Capture live in Edit › Pad; the picked pad's name and waveform are on the display above
  const grid = h('div', 'grid');
  for (const cell of padOrder(16)) { const pd = h('div', 'pad' + (PADHELD.has(cell) ? ' held' : '')); pd.dataset.cell = cell;
    grid.append(pd); }
  bindPadGrid(grid);   // touches land on the grid and go to the nearest pad (see bindPadGrid)
  const chop = padChop(); if (chop) w.classList.add('chopping');
  const [pd, pk] = padInst(!!chop); const dp = $('#dpad'); dp.innerHTML = ''; dp.append(...pd.childNodes); dp._pi = pd._pi; dp.className = 'pdsp';   // the picked pad joins the song display; its 4 knobs sit under it (ui/inst.js)
  w.append(pk, top); if (chop) w.append(chopWave(UI.pad)); w.append(grid); V.append(w); refreshPadDots(); requestAnimationFrame(padArtFit); if (chop) requestAnimationFrame(drawChop); requestAnimationFrame(() => { padArtFit(); pdDraw(true); });
}

function impKey() { const b = btn('<span class="kl">Import</span><svg viewBox="0 0 24 24"><path d="M11 4h2v9.2l3.3-3.3 1.4 1.4L12 17l-5.7-5.7 1.4-1.4 3.3 3.3zM5 18h14v2H5z"/></svg>', () => pickAudio(null), 'key sm imp'); b.setAttribute('aria-label', 'Import'); return b; }   // narrow: just its icon

/* ---------- timeline ---------- */
function laneTitle(short) {   // short: what's left when the full title doesn't fit
  const tl = UI.tl; if (tl.lane === 'notes') { if (tl.mode === 'keys' && isAudioPad(UI.pad)) return short ? chanName(UI.pad) : 'Audio · ' + chanName(UI.pad);
    return short ? (tl.mode === 'keys' ? chanName(UI.pad) : 'Notes · ' + BANKS[UI.bank]) : 'Notes · ' + (tl.mode === 'keys' ? chanName(UI.pad) + (chopOf(UI.pad) ? ' slices' : '') : BANKS[UI.bank]); }
  return short ? keyMeta(tl.lane).label : keyMeta(tl.lane).label + ' · ' + chanName(tlTarget());
}
function renderSeq(V) {
  const w = h('div', 'seqView'), tl = UI.tl, tgt = tlTarget();
  if (tl.lane !== 'notes' && tfParseKey(tl.lane).c !== tgt) tl.lane = tgt < G0 ? 'notes' : tgt + '.-1.0';
  if (tl.lane === 'notes' && tgt >= G0) tl.lane = tgt + '.-1.0';
  const isNotes = tl.lane === 'notes', chop = !!chopOf(UI.pad), auto = !isNotes, aud = isNotes && tl.mode === 'keys' && isAudioPad(UI.pad);   // an audio track's Keys view is its audio editor, in the same screen
  // one screen, as on the Sound page: the song's line and scenes on top, then the tabs (with snap and the lane menu), then the timeline; the tools sit under it as keys
  const sd = h('div', 'sd tlsd'), row = h('div', 'tlrow'), tabs = h('div', 'sdtabs');
  const goNotes = keys => { tl.target = null; tl.lane = 'notes'; tl.mode = keys ? 'keys' : 'bank'; tl.sel = null; tl.sy = null; tl.cursor.row = keys ? (chopOf(UI.pad) ? 0 : KEY_HI) : UI.pad % 16; renderView(); };
  const goAuto = () => { if (auto) return; const k = TL.lastAuto && tfParseKey(TL.lastAuto).c === tgt ? TL.lastAuto : tgt + '.-1.0'; tl.lane = k; tl.selPt = -1; tl.sel = null; renderView(); };
  for (const [t, on, go, off] of [['Notes', isNotes && tl.mode === 'bank', () => goNotes(false), tgt >= G0], [isAudioPad(UI.pad) ? 'Audio' : chop ? 'Chop' : 'Keys', isNotes && tl.mode === 'keys', () => goNotes(true), tgt >= G0], [isPx() ? 'Auto' : 'Automation', auto, goAuto, false]]) {
    const b = btn(t, go, (on ? 'on' : '') + (off ? ' off' : '')); if (off) b.disabled = true; tabs.append(b); }
  if (auto) TL.lastAuto = tl.lane;
  const lb = h('button', 'tk lanebox'); lb.innerHTML = `<b data-alt="${esc(laneTitle(true))}"${tl.lane === 'notes' && tl.mode === 'keys' ? ` data-alt2="${padLabel(UI.pad)}"` : ''}>${esc(laneTitle())}</b><i>▾</i>`; lb.setAttribute('aria-label', 'Choose lane'); lb.onclick = () => openLaneSheet(tgt);   // cramped: the short title, then just the pad
  if (isPx()) { const sc = P.scenes[UI.scene] || {}, hd = h('div', 'tlhd'), nm = h('span'), dm = h('span', 'dm'); nm.textContent = sc.name || 'Scene ' + (UI.scene + 1); dm.textContent = (sc.bars || 1) * Math.max(1, sc.repeat || 1) + ' bars'; hd.append(nm, dm, lb); row.append(hd, tabs, btn(snapName(tl.snap), openSnap, 'tk')); }
  else row.append(tabs, btn(snapName(tl.snap), openSnap, 'tk'), lb);
  const bar = h('div', 'tlkeys');
  if (aud) { renderAudioEd(V, w, sd, row, bar); return; }
  const zoom = f => { if (UI.shift && isNotes) zoomV(f); else zoomTL(f); };   // Shift + zoom: row height
  const zo = btn('−', () => zoom(1 / 1.5), 'key lamp sq'), zi = btn('+', () => zoom(1.5), 'key lamp sq'); zo.setAttribute('aria-label', 'Zoom out'); zi.setAttribute('aria-label', 'Zoom in'); bar.append(zo, zi);
  { let held = false, t = 0; const fb = btn('Follow', () => { if (held) { held = false; return; } tlFollowTap(); }, 'key lamp follow'); TL.fbtn = fb; fb.setAttribute('aria-label', 'Follow playhead');   // follow the playhead (hold: look at it once)
    fb.addEventListener('pointerdown', () => { held = false; clearTimeout(t); t = setTimeout(() => { held = true; haptic(); tlToPlayhead(); }, 450); }); for (const ev of ['pointerup', 'pointercancel', 'pointerleave']) fb.addEventListener(ev, () => clearTimeout(t));
    bar.append(fb); requestAnimationFrame(tlFollowUpd); }
  if (isNotes) { let held = false, t = 0; const sk = btn('Select', () => { if (held) { held = false; return; } tl.selMode = !tl.selMode; tl.box = null; renderView(); }, 'key lamp selKey' + (tl.selMode ? ' on' : '')); sk.setAttribute('aria-label', 'Select (hold: select all)');   // long-press: select all
    sk.addEventListener('pointerdown', () => { held = false; clearTimeout(t); t = setTimeout(() => { held = true; selectAll(); }, 450); }); for (const ev of ['pointerup', 'pointercancel', 'pointerleave']) sk.addEventListener(ev, () => clearTimeout(t)); bar.append(sk); }
  else bar.append(btn('Draw', () => { tl.draw = !tl.draw; renderView(); }, 'key lamp' + (tl.draw ? ' on' : '')), btn('Shapes', openShapes, 'key lamp'));
  const del = btn('Delete', () => isNotes ? deleteSelNote() : autoCtl.del(), 'key lamp warn'); del.setAttribute('aria-label', 'Delete'); bar.append(del);
  const wrap = h('div', 'tlwrap' + (UI.tlSlide ? ' slide' + UI.tlSlide : '')), cv = h('canvas', 'navc'); UI.tlSlide = 0; cv.setAttribute('aria-label', 'Timeline'); TL.glow = h('div', 'tlglow'); TL.glow.append(h('div'), h('div')); TL.litSig = null; TL.head = h('i', 'tlhead'); TL.headOn = null; TL.headX = null; wrap.append(cv, TL.glow, TL.head);
  if (isPx()) sd.append(row, wrap); else sd.append($('#deck'), row, wrap); w.append(sd, bar); V.append(w); if (!isPx()) $('#deck').classList.add('inl');
  TL.cv = cv; TL.cx = cv.getContext('2d'); bindTL(cv); sizeTL();
}
// switch the bank the timeline shows (from the lane menu, a vertical swipe, or Shift + ↑↓); keeps the same row selected
function tlBank(b, why) { b = clamp(b, 0, 3); const tl = UI.tl; if (b === UI.bank && tl.mode === 'bank' && tl.lane === 'notes' && !tl.target) return false;
  if (b !== UI.bank && UI.view === 'seq') UI.tlSlide = b > UI.bank ? 'U' : 'D';   // the same short slide as the mixer's pages, vertically
  UI.bank = b; UI.pad = b * 16 + UI.pad % 16; tl.target = null; tl.lane = 'notes'; tl.mode = 'bank'; tl.sel = null; tl.selPt = -1; tl.cursor.row = UI.pad % 16;
  if (why) haptic(); savePrefs(); if (UI.view !== 'seq') setView('seq'); else renderView(); updatePanel(); return true; }
function chanUsed(c) { return P.chans.some((C, i) => i !== c && tfDest(P, i) === c); }
// The lane chip's menu follows the tab: Notes picks a bank, Keys picks a pad, Automation picks a channel, then a section, then a setting
function openLaneSheet(c) { const tl = UI.tl;
  if (tl.lane === 'notes' && c < G0) { if (tl.mode === 'keys') openPadSheet(); else openBankSheet(); return; }
  openAutoSheet(c); }
function openBankSheet() {
  const sc = P.scenes[UI.scene], L = Math.max(1, sceneLen(UI.scene));
  openSheet('Bank', card => { const wr = h('div', 'lnbk');
    for (let b = 0; b < 4; b++) { const used = [...Array(16)].map((_, k) => b * 16 + k).filter(pi => (sc.notes[pi] || []).length || (sc.clips && sc.clips[pi] && sc.clips[pi].length));
      const t = btn('', () => { closeSheet(); tlBank(b); }, 'lnb' + (b === UI.bank && tl0() ? ' on' : '') + (used.length ? '' : ' empty')); t.setAttribute('aria-label', 'Bank ' + BANKS[b]);
      const cv = h('canvas'), nm = h('div', 'nm'); t.append(h('div', 'L', BANKS[b]), cv, nm);
      nm.innerHTML = used.length ? used.map(pi => `<span style="color:${PAD_COLORS[P.pads[pi].color]}">${esc(P.pads[pi].name || padLabel(pi))}</span>`).join('') : 'Empty';
      wr.append(t);
      requestAnimationFrame(() => { const W = cv.clientWidth, H = cv.clientHeight, d = window.devicePixelRatio || 1; if (!W) return; cv.width = Math.round(W * d); cv.height = Math.round(H * d); const g = cv.getContext('2d'); g.scale(d, d);   // the bank in miniature: this scene's notes, pad 1 at the bottom
        g.fillStyle = tlA(COL.ink, .07); for (let bb = 1; bb < sc.bars; bb++) g.fillRect(Math.round(bb * BAR / L * W), 0, 1, H);
        const rh = (H - 4) / 16; for (let k = 0; k < 16; k++) { const pi = b * 16 + k, y = H - 2 - (k + 1) * rh; g.fillStyle = PAD_COLORS[P.pads[pi].color];
          for (const n of sc.notes[pi] || []) g.fillRect(n.t / L * W, y, Math.max(1.5, n.len / L * W - .5), Math.max(1, rh - .6));
          if (sc.clips && sc.clips[pi]) { g.globalAlpha = .5; for (const cl of sc.clips[pi]) { const x = cl.t / L * W; g.fillRect(x, y, Math.max(2, W - x), Math.max(1, rh - .6)); } g.globalAlpha = 1; } } }); }
    card.append(wr); }); }
const tl0 = () => UI.tl.lane === 'notes' && UI.tl.mode === 'bank';
function openPadSheet() {
  const sc = P.scenes[UI.scene]; let bank = UI.bank;
  openSheet('Pad', card => { const seg = h('div', 'lnseg'), grid = h('div', 'lnpads');
    const draw = () => { seg.innerHTML = ''; grid.innerHTML = '';
      for (let b = 0; b < 4; b++) seg.append(btn('Bank ' + BANKS[b], () => { bank = b; draw(); }, 'tk' + (b === bank ? ' on' : '')));
      for (const k of [12, 13, 14, 15, 8, 9, 10, 11, 4, 5, 6, 7, 0, 1, 2, 3]) { const pi = bank * 16 + k, pd = P.pads[pi], n = (sc.notes[pi] || []).length, cl = sc.clips && sc.clips[pi] ? sc.clips[pi].length : 0;   // laid out as on the Pads page
        const t = btn('', () => { UI.pad = pi; UI.bank = bank; UI.tl.target = null; UI.tl.lane = 'notes'; UI.tl.mode = 'keys'; UI.tl.sel = null; UI.tl.sy = null; UI.tl.cursor.row = chopOf(pi) ? 0 : KEY_HI; AED.sel = null; closeSheet(); if (UI.view !== 'seq') setView('seq'); else renderView(); }, 'lnpad' + (padUsed(pd) ? '' : ' dim') + (pi === UI.pad ? ' on' : ''));
        t.innerHTML = `<i style="background:${PAD_COLORS[pd.color]}"></i><span>${esc(pd.name || '—')}</span><small>${padLabel(pi)}${n ? ' · ' + n : cl ? ' · ' + cl + ' clip' + (cl > 1 ? 's' : '') : ''}</small>`; t.setAttribute('aria-label', padLabel(pi) + ' ' + (pd.name || 'empty')); grid.append(t); } };
    draw(); card.append(seg, grid); }); }
// the sections of a channel's automation: [title, [[key, name], ...]]
function autoSections(c) { const S = [];
  if (c === MASTER) S.push(['Song', [[TF_TEMPO_KEY, 'Tempo']]]);
  const strip = [0, 1, 2, 3].filter(i => i < 2 || c < R0).map(i => [c + '.-1.' + i, STRIP[i].label]);
  if (conOn()) strip.push([c + '.-1.4', 'Drive']);
  if (P.chans[c].par) strip.push([c + '.-1.5', 'Untouched level'], [c + '.-1.6', 'Processed level']);
  S.push(['Channel', strip]);
  if (c < G0) S.push(['Pad', [[c + '.-2.2', 'Pitch bend'], [c + '.-2.0', 'Cutoff'], [c + '.-2.1', 'Resonance']]]);
  if (c < G0 && P.pads[c].src === 'synth' && P.pads[c].syn) S.push(['Synth', synAutoIds(c).map(id => [c + '.-3.' + TFSYN_ID[id].i, TFSYN_ID[id].l])]);
  if (conOn()) { const C = P.chans[c]; S.push(['Console EQ', [[`${c}.8.-1`, 'In / out']].concat(conEqP(C.eq).map((p, i) => p.opts ? null : [`${c}.8.${i}`, p.n]).filter(Boolean))]);
    if (C.bus) S.push(['Bus comp', [[`${c}.9.-1`, 'In / out']].concat(conBusP(C.bus).map((p, i) => p.opts ? null : [`${c}.9.${i}`, p.n]).filter(Boolean))]); }
  P.chans[c].fx.forEach((f, s) => S.push([FX_DEFS[f.type].name, [[`${c}.${s}.-1`, 'On / off']].concat(fxParams(f).map((p, i) => p.opts ? null : [`${c}.${s}.${i}`, p.n]).filter(Boolean)), 'Insert ' + (s + 1)]));
  return S; }
const openChannelPicker = () => openAutoSheet(tlTarget());   // other channels are the tabs along the top of the Automate menu
function autoChans(c) { const L = [...Array(16)].map((_, i) => UI.bank * 16 + i).filter(i => padUsed(P.pads[i]));
  if (c < G0 && !L.includes(c)) L.unshift(c);
  for (let i = G0; i < R0; i++) if (P.chans[i].fx.length || chanUsed(i) || i === c) L.push(i);
  L.push(R0, R0 + 1, MASTER); return L; }
function openAutoSheet(c0) {
  const sc = P.scenes[UI.scene], has = k => !!(sc.auto[k] && sc.auto[k].length); let c = c0, sec = null;
  openSheet('Automate · ' + (UI.tl.lane !== 'notes' ? keyMeta(UI.tl.lane).label + ' · ' : '') + chanName(c0), card => { const box = h('div', 'lnauto'); card.append(box);
    let keep = null;   // where the tabs and each column were scrolled, so a redraw doesn't jump
    const draw = () => { const k0 = keep, rw0 = box.querySelector('.lnchs'), rl = rw0 ? rw0.scrollLeft : 0; keep = null; box.innerHTML = ''; const S = autoSections(c), cur = UI.tl.lane !== 'notes' && tlTarget() === c ? UI.tl.lane : null;
      if (sec == null || sec >= S.length) { sec = cur ? Math.max(0, S.findIndex(x => x[1].some(k => k[0] === cur))) : 0; if (!cur && TL.autoSec && TL.autoSec.c === c) sec = Math.min(S.length - 1, TL.autoSec.i); }
      // the channels: the picked one is a tab that opens into the panel below
      const row = h('div', 'lnchs'); for (const ch of autoChans(c)) { const t = btn('', () => { if (ch === c) return; keep = { l: 0, r: 0 }; c = ch; sec = null; draw(); }, 'lnch' + (ch === c ? ' on' : ''));
        t.innerHTML = `<i style="background:${ch < G0 ? PAD_COLORS[P.pads[ch].color] : COL.mute}"></i><span>${esc(chanName(ch))}</span>`; t.setAttribute('aria-label', 'Channel ' + chanLabel(ch) + ' ' + chanName(ch)); row.append(t); }
      const pn = h('div', 'lnpanel'), n = S.reduce((a, x) => a + x[1].filter(k => has(k[0])).length, 0), ph = h('div', 'lnph');
      ph.innerHTML = `<i style="background:${c < G0 ? PAD_COLORS[P.pads[c].color] : COL.mute}"></i><b>${esc(c < G0 ? chanLabel(c) + ' ' + chanName(c) : chanName(c))}</b><span>${n ? '· ' + n + ' automated in this scene' : '· none in this scene'}</span>`;
      const two = h('div', 'ln2'), l = h('div', 'l'), r = h('div', 'r');
      S.forEach(([t, items, sub], i) => { const b = btn('', () => { keep = { l: l.scrollTop, r: 0 }; sec = i; TL.autoSec = { c, i }; draw(); }, i === sec ? 'on' : ''); b.innerHTML = `<span class="n">${esc(t)}${sub ? `<small>${esc(sub)}</small>` : ''}</span>` + (items.some(k => has(k[0])) ? '<b></b>' : '') + (i === sec ? '<em>▸</em>' : ''); l.append(b); });
      const [st, items] = S[sec]; r.append(h('div', 'rt', st));
      for (const [k, nm] of items) { const b = btn('', () => { UI.tl.target = c === UI.pad ? null : c; UI.tl.lane = k; UI.tl.selPt = -1; UI.tl.sel = null; TL.autoSec = { c, i: sec }; closeSheet(); if (UI.view !== 'seq') setView('seq'); }, 'tk' + (k === cur ? ' on' : '')); b.innerHTML = `<span>${esc(nm)}</span>` + (has(k) ? '<b></b>' : ''); r.append(b); }
      two.append(l, r); pn.append(ph, two); box.append(row, pn);
      requestAnimationFrame(() => { const on = row.querySelector('.on'); if (k0) { row.scrollLeft = rl; l.scrollTop = k0.l; r.scrollTop = k0.r; return; }
        if (on) row.scrollLeft = Math.max(0, on.offsetLeft - 8); const lo = l.querySelector('.on'), lb = l.getBoundingClientRect(); if (lo && lo.getBoundingClientRect().bottom > lb.bottom) l.scrollTop += lo.getBoundingClientRect().top - lb.top - 8; }); };
    draw(); }); }
/* ---------- sound ---------- */
let dispCv = null;
const SND_PAGES = ['Sample', 'Chop', 'Amp', 'Filter', 'Mix'], PG = { SAMPLE: 0, CHOP: 1, AMP: 2, FILTER: 3, MIX: 4 };
function renderSound(V) {
  if (SB.on) { renderSoundBrowser(V); return; }   // the sound browser: its own page in the Sound page's display
  const pi = UI.pad, pad = P.pads[pi], C = P.chans[pi], w = h('div', 'soundView');
  const go = d => { UI.pad = (UI.pad + NPADS + d) % NPADS; UI.bank = Math.floor(UI.pad / 16); UI.tl.target = null; renderView(); };
  const head = h('div', 'shead'), nm = h('input'); nm.maxLength = 12; nm.value = pad.name; nm.placeholder = 'NAME THIS PAD'; nm.setAttribute('aria-label', 'Pad name');
  nm.onfocus = () => pushUndo('pad:' + pi); nm.oninput = () => { pad.name = tfName(nm.value, 12); markDirty(); }; nm.onblur = () => renderScenes();
  const badge = h('div', 'lcdbox', padLabel(pi)); badge.style.flex = '0 0 50px';
  head.append(btn(IC.left, () => go(-1), 'key ic'), badge, nm, synHeadKey(pi)); if (pad.src === 'synth') head.append(mapKey(pi)); head.append(btn(IC.right, () => go(1), 'key ic'));
  if (pad.src === 'synth' && pad.syn) { renderSynthSound(w, pi, head); V.append(w); return; }
  if (pad.src === 'audio') { renderAudioSound(w, pi, head); V.append(w); return; }
  if (pad.src === 'sample' && !pad.sample) { sndInst(w, pi, { kind: 'empty', body: [emptyPadView(pi)] }); w.classList.add('emptyPad');   // nothing on it yet: the ways to give it a sound
    sndKeys(w, [['Browse', () => openSoundBrowser(pi)], ['Import', () => pickAudio(pi)], ['Bounce', () => bounceScene()]]); V.append(w); return; }
  const pages = seg(pad.src === 'drum' && pad.drum ? ['Drum', ...SND_PAGES.slice(1)] : SND_PAGES, UI.snd, i => { UI.snd = i; renderView(); }); pages.style.display = 'grid'; pages.style.gridTemplateColumns = 'repeat(5,1fr)'; pages.querySelectorAll('.key').forEach(k => k.style.width = '100%');
  if (UI.snd === PG.SAMPLE && pad.src === 'drum' && pad.drum) { renderDrumPage(w, pi, head, pages); V.append(w); return; }
  if (UI.snd === PG.CHOP) { renderChopPage(w, pi, pages); V.append(w); return; }
  if (UI.snd === PG.MIX) { sndMixPage(w, pi, pages); V.append(w); return; }
  const disp = h('div', 'scr disp'), cv = h('canvas'); disp.append(cv); dispCv = cv; bindWave(cv); if (UI.snd === PG.FILTER) bindFiltDrag(cv, pi);
  const g = h('div', 'kgrid'), redraw = { after: () => drawDisp() }, setP = (k, v) => () => { pushUndo('pad:' + pi); touchPad(pi); pad[k] = v; syncPad(pi); markDirty(); renderView(); };
  const secs = v => v < .0005 ? 'Off' : v < 1 ? Math.round(v * 1000) + ' ms' : v.toFixed(2) + ' s';
  let keys = [];
  if (UI.snd === PG.SAMPLE) {
    g.append(padParam(pi, 'pitch', { label: 'Pitch', entry: ENTRY.st, min: -24, max: 24, step: 1, coarse: 1, big: 12, def: 0, bipolar: true, fmt: v => (v > 0 ? '+' : '') + v + ' st' }),
      padParam(pi, 'fine', { label: 'Fine', entry: ENTRY.ct, min: -100, max: 100, step: 1, coarse: 10, big: 50, def: 0, bipolar: true, fmt: v => (v > 0 ? '+' : '') + v + ' ct' }),
      padParam(pi, 'start', { label: 'Start', step: .001, coarse: .01, big: .05, def: 0, fmt: v => (v * 100).toFixed(1) + '%' }),
      padParam(pi, 'end', { label: 'End', step: .001, coarse: .01, big: .05, def: 1, fmt: v => (v * 100).toFixed(1) + '%' }),
      padParam(pi, 'gain', { label: 'Gain', min: -24, max: 24, step: .1, coarse: .5, big: 3, def: 0, bipolar: true, fmt: v => (v > 0 ? '+' : '') + v.toFixed(1) + ' dB' }),
      padParam(pi, 'fin', { label: 'Fade in', min: 0, max: 2, step: .001, coarse: .01, big: .1, def: 0, fmt: secs }),
      pad.mode === 'loop' ? padParam(pi, 'loopS', { label: 'Loop start', step: .001, coarse: .01, big: .05, def: .25, fmt: v => (v * 100).toFixed(1) + '%' }) : padParam(pi, 'fout', { label: 'Fade out', min: 0, max: 2, step: .001, coarse: .01, big: .1, def: 0, fmt: secs }),
      cellBtn('Stretch', stretchLabel(pad), () => openStretch(pi)));
    keys = [[{ one: 'One-shot', gate: 'Gate', loop: 'Loop' }[pad.mode] || 'Gate', () => setMode(pi, { one: 'gate', gate: 'loop', loop: 'one' }[pad.mode] || 'one'), null, 'mode'],   // one key steps through how the pad plays, so the row keeps four keys
      ['Reverse', setP('reverse', !pad.reverse), !!pad.reverse], '|', ['Tools ›', () => openSoundTools(pi)], ['Effects ›', () => openFxAt(pi, 0)]];
  } else if (UI.snd === PG.AMP) {
    g.append(padParam(pi, 'atk', { label: 'Attack', max: 2, step: .001, coarse: .02, big: .1, def: 0, fmt: v => Math.round(v * 1000) + ' ms' }),
      padParam(pi, 'rel', { label: 'Release', max: 4, step: .001, coarse: .02, big: .25, def: .05, fmt: v => Math.round(v * 1000) + ' ms' }),
      keyParam(pi + '.-1.0', Object.assign({ label: 'Volume' }, redraw)),
      pad.mode === 'loop' ? padParam(pi, 'xf', { label: 'Loop fade', max: 1, step: .001, coarse: .01, big: .05, def: .08, fmt: v => Math.round(v * 1000) + ' ms' }) : modeSel(pi),
      padParam(pi, 'poly', { label: 'Voices', min: 1, max: 16, step: 1, coarse: 1, big: 4, def: 8, fmt: v => String(v) }),
      padParam(pi, 'glide', { label: 'Glide', max: 1, step: .001, coarse: .01, big: .1, def: .08, fmt: v => Math.round(v * 1000) + ' ms' }),
      blankCell(), blankCell());
    keys = [['Poly', setP('voice', 'poly'), pad.voice === 'poly'], ['Mono', setP('voice', 'mono'), pad.voice === 'mono'], ['Legato', setP('voice', 'legato'), pad.voice === 'legato']];
  } else {
    g.append(keyParam(pi + '.-2.0', redraw), keyParam(pi + '.-2.1', redraw), keyParam(pi + '.-2.2', redraw), bendRangeSel(pi),
      selEl('Choke', ['Off', 'Group 1', 'Group 2', 'Group 3', 'Group 4'], () => pad.choke || 0, i => { pushUndo('pad:' + pi); touchPad(pi); pad.choke = i; syncPad(pi); markDirty(); }), blankCell(), blankCell(), blankCell());
    const ft = padFt(pad); keys = [['Lowpass', () => setPadFt(pi, 'lp'), ft === 'lp'], ['Highpass', () => setPadFt(pi, 'hp'), ft === 'hp'], ['Bandpass', () => setPadFt(pi, 'bp'), ft === 'bp'], '|', ['Off', () => setPadFt(pi, 'off'), ft === 'off']];
  }
  sndInst(w, pi, { tabs: pages, body: [disp], grid: g }); sndKeys(w, keys); V.append(w); requestAnimationFrame(drawDisp);
}
function setMode(pi, m) { const pad = P.pads[pi]; if (pad.mode === m) return; pushUndo('pad:' + pi); touchPad(pi); pad.mode = m; syncPad(pi); markDirty(); renderView(); }
// Mix, the same for every kind of pad: the strip as a picture with its effects as cards, the channel's controls on the knobs
function sndMixPage(w, pi, tabs, o = {}) { const C = P.chans[pi], pad = P.pads[pi], g = h('div', 'kgrid' + (o.synth ? ' synGrid' : ''));
  for (let i = 0; i < 4; i++) { const el = keyParam(pi + '.-1.' + i, { label: STRIP[i].label, after: () => drawMixLeft() }); el.dataset.col = i; g.append(el); }   // the picture follows the knobs
  g.append(cellBtn('Output', destName(pi), () => openOutputPicker(pi)), cellBtn('Effects', C.fx.length ? String(C.fx.length) : 'None', () => openFxAt(pi, 0)),
    cellBtn('Freeze', pad.frz ? 'Frozen' : 'Off', () => { if (pad.frz) { unfreeze(pi); renderView(); hint('Unfrozen'); } else freezePad(pi); }),
    o.synth ? cellBtn('Preset', synOf(pi).name || 'Init', () => openSoundBrowser(pi)) : cellBtn('Mixer', 'Open', () => { UI.mixPage = Math.floor(pi / 8); UI.mixSel = pi; setView('mix'); }));
  const ms = (k, v) => () => { pushUndo('chan:' + pi); C[k] = v; syncChan(pi); markDirty(); renderView(); };
  sndInst(w, pi, Object.assign({ tabs, body: [mixPic(pi)], grid: g }, o.inst || {}));
  if (o.sub) sndSub(w, o.sub); sndKeys(w, o.keys || padActs(pi));
  return g; }
function modeSel(pi) { const pad = P.pads[pi]; return selEl('Mode', ['One-shot', 'Gate', 'Loop'], () => ['one', 'gate', 'loop'].indexOf(pad.mode), i => { pushUndo('pad:' + pi); touchPad(pi); const was = pad.mode; pad.mode = ['one', 'gate', 'loop'][i]; if ((was === 'loop') !== (pad.mode === 'loop') && UI.view === 'sound') setTimeout(renderView); syncPad(pi); markDirty(); drawDisp(); }); }
function samplePeaks(s, W) { if (s._pk && s._pk.w === W) return s._pk.a; const d = s.data, ch = s.ch, n = s.frames, a = new Float32Array(W * 2), stride = Math.max(1, Math.floor(n / W / 200));
  for (let x = 0; x < W; x++) { const i0 = Math.floor(x * n / W), i1 = Math.floor((x + 1) * n / W); let mn = 0, mx = 0; for (let i = i0; i < i1; i += stride) { const v = d[i * ch] / 32768; if (v < mn) mn = v; if (v > mx) mx = v; } a[x * 2] = mn; a[x * 2 + 1] = mx; }
  s._pk = { w: W, a }; return a; }
function drawDisp() {
  const cv = dispCv; if (!cv || !cv.isConnected || UI.view !== 'sound') return; const r = innerBox(cv.parentNode), dpr = Math.min(3, window.devicePixelRatio || 1), W = Math.max(1, Math.round(r.width)), H = r.height;
  if (cv.width !== W * dpr || cv.height !== H * dpr) { cv.width = W * dpr; cv.height = H * dpr; } const g = cv.getContext('2d'); g.setTransform(dpr, 0, 0, dpr, 0, 0); g.fillStyle = COL.bg; g.fillRect(0, 0, W, H);
  const pi = UI.pad, pad = P.pads[pi], s = SAMPLES.get(pad.sample), col = PAD_COLORS[pad.color];
  if (pad.src === 'audio') { drawAudioDisp(g, W, H); return; }
  const txt = (t, x, y, c = COL.mute, al = 'left', sz = 10.5) => { g.fillStyle = c; g.font = `500 ${sz}px ${FONT_LCD}`; g.textAlign = al; g.textBaseline = 'middle'; g.fillText(t, x, y); g.textAlign = 'left'; };
  const grid = (xs, ys) => { g.fillStyle = COL.line; for (const x of xs) g.fillRect(Math.round(x), 0, 1, H); for (const y of ys) g.fillRect(0, Math.round(y), W, 1); };
  if (UI.snd === PG.CHOP) { drawChop(); return; }
  if (UI.snd === PG.SAMPLE) { drawSamplePic(g, W, H, pi); return; }
  if (UI.snd === PG.AMP) { drawAmpPic(g, W, H, pi); return; }
  if (UI.snd === PG.FILTER) { drawFiltPic(g, W, H, pi); return; }
}
const drawWave = drawDisp;
function bindWave(cv) { let d = null;
  cv.addEventListener('pointerdown', e => {
    if (UI.snd !== PG.SAMPLE) return; e.preventDefault(); ensureAudio(); const pad = P.pads[UI.pad]; if (!pad.sample) return; try { cv.setPointerCapture(e.pointerId); } catch (_) {}
    const r = cv.getBoundingClientRect(), f = (e.clientX - r.left - SPX) / (r.width - 2 * SPX); d = { which: Math.abs(f - pad.start) < Math.abs(f - pad.end) ? 'start' : 'end', x0: e.clientX, moved: false, pushed: false }; });
  cv.addEventListener('pointermove', e => { if (!d) return; if (Math.abs(e.clientX - d.x0) > 4) d.moved = true; if (!d.moved) return;
    if (!d.pushed) { pushUndo('pad:' + UI.pad); touchPad(UI.pad); d.pushed = true; }
    const pad = P.pads[UI.pad], r = cv.getBoundingClientRect(), f = clamp((e.clientX - r.left - SPX) / (r.width - 2 * SPX), 0, 1);
    if (d.which === 'start') pad.start = Math.min(f, pad.end - .01); else pad.end = Math.max(f, pad.start + .01); if (pad.chop) chopLater(UI.pad); syncPad(UI.pad); drawDisp(); UI.regs.forEach(x => x.upd && x.upd()); markDirty(); });
  const up = () => { if (d && !d.moved) audition(UI.pad); d = null; }; cv.addEventListener('pointerup', up); cv.addEventListener('pointercancel', () => { d = null; });
  cv.addEventListener('click', () => { if (UI.snd !== PG.SAMPLE && UI.snd !== PG.FILTER) audition(UI.pad); }); }

/* ---------- mixer: a console page of 8 strips; the selected strip's details sit below ---------- */
const MIX_PAGES = ['A1', 'A2', 'B1', 'B2', 'C1', 'C2', 'D1', 'D2', 'Grp', 'Bus', 'Ret'];
const STRIP_METERS = [];
function destName(c) { const d = tfDest(P, c); return d < 0 ? '—' : d === MASTER ? 'Master' : d === TF.SPEAKER ? 'Speaker' : chanName(d); }
function mixChans(p) { return p < 8 ? [...Array(8)].map((_, i) => p * 8 + i) : p === 8 ? [...Array(8)].map((_, i) => G0 + i) : p === 9 ? [...Array(8)].map((_, i) => B0 + i) : [R0, R0 + 1, MASTER]; }
const shortDb = v => { const g = tfFaderGain(v); if (g <= .0001) return '-∞'; const d = 20 * Math.log10(g); return (d > .05 ? '+' : '') + d.toFixed(1); };
function renderMix(V) {
  // the mixer opens on the pad you're working on (whenever that pad changed since the mixer last showed it); otherwise it stays where you left it
  if (UI.mixFollow !== UI.pad) { UI.mixFollow = UI.pad; UI.mixPage = Math.floor(UI.pad / 8); UI.mixSel = UI.pad; }
  const w = h('div', 'mixView'), pages = h('div', 'pages'), chs = mixChans(UI.mixPage);
  MIX_PAGES.forEach((l, i) => pages.append(btn(l, () => { UI.mixPage = i; UI.mixSel = mixChans(i)[0]; renderView(); }, 'key' + (UI.mixPage === i ? ' on' : ''))));
  if (!chs.includes(UI.mixSel)) UI.mixSel = chs.includes(UI.pad) ? UI.pad : chs[0];
  STRIP_METERS.length = 0;
  if (!conOn() || (UI.mixMode || 'faders') === 'faders') { renderMix2(V, chs); return; }
  if (isPx()) { renderMixPxCon(V, chs); return; }   // the pixel look: the console's EQ or compressor as a faceplate   // the faders: one screen, as on the Sound page
  if (conOn()) { w.classList.add('cx'); w.dataset.con = P.console; w.append(pages, consoleWin(V, chs), detailEl(UI.mixSel, (UI.mixMode || 'faders') !== 'faders')); V.append(w); conFit(w); requestAnimationFrame(() => UI.regs.forEach(f => f.upd && f.upd())); return; }   // a console's own window (ui/console.js), fitted once it's on the page
  else { const con = h('div', 'scr console' + (UI.mixSlide ? ' slide' + UI.mixSlide : '')); UI.mixSlide = 0; bindSwipe(con);
    for (let k = 0; k < 8; k++) { const c = chs[k]; if (c == null) { con.append(h('div', 'strip empty')); continue; } con.append(stripEl(c)); }
    w.append(pages, con, detailEl(UI.mixSel)); } V.append(w); requestAnimationFrame(() => UI.regs.forEach(f => f.upd && f.upd()));
}
/* the mixer as one screen (2026-12-18): the console's name on top (tap it for the console menu), the bank under it, Faders / EQ / Comp
   as tabs, the eight strips drawn in the screen in the console's own colours, then the selected channel's controls as on the Sound page.
   A console's EQ and Comp views keep their own windows (renderMix, ui/console.js). */
const MIX_NAMES = p => p < 8 ? `Pads ${'ABCD'[p >> 1]} ${p % 2 ? '9–16' : '1–8'}` : ['Groups', 'Buses', 'Returns'][p - 8];
const chanCol = c => c < G0 ? PAD_COLORS[P.pads[c].color] : COL.mute;
function openMixPages() { openSheet('Channels', card => { const list = h('div', 'list');
  MIX_PAGES.forEach((_, i) => { const li = h('div', 'li' + (i === UI.mixPage ? ' on' : '')), cs = mixChans(i).filter(c => c != null), used = cs.filter(c => c >= G0 || padUsed(P.pads[c]));
    li.innerHTML = `<div class="lt"><b>${esc(MIX_NAMES(i))}</b><span>${used.length ? esc(used.slice(0, 4).map(c => c < G0 ? P.pads[c].name || chanLabel(c) : chanName(c)).join(' · ') + (used.length > 4 ? ' …' : '')) : 'Empty'}</span></div>`;
    li.onclick = () => { closeSheet(); UI.mixPage = i; UI.mixSel = mixChans(i)[0]; renderView(); }; list.append(li); });
  card.append(list); }); }
// the mixer's banks, one tap each: A B C D, the groups, buses and returns, then which half of a pad bank (2026-12-19)
function mixBanks() { const pg = UI.mixPage, half = pg < 8 ? pg % 2 : -1, bank = pg < 8 ? pg >> 1 : pg - 4, row = h('div', 'sds mxbank');
  const go = n => { if (n === UI.mixPage) return; const dir = n > UI.mixPage ? 'L' : 'R'; UI.mixPage = n; UI.mixSel = mixChans(n)[0]; UI.mixSlide = dir; haptic(); renderView(); };
  const key = (t, on, fn, lab) => { const b = btn(t, fn, 'tk' + (on ? ' on' : '')); b.setAttribute('aria-label', lab); if (on) b.setAttribute('aria-pressed', 'true'); row.append(b); return b; };
  ['A', 'B', 'C', 'D'].forEach((t, i) => key(t, bank === i, () => go(i * 2 + Math.max(0, half)), 'Pads ' + t));
  row.append(h('i', 'gap')); [['Grp', 'Groups'], ['Bus', 'Buses'], ['Ret', 'Returns']].forEach(([t, l], i) => key(t, bank === 4 + i, () => go(8 + i), l));
  row.append(h('i', 'gap')); ['1–8', '9–16'].forEach((t, i) => { const b = key(t, half === i, () => go(bank * 2 + i), 'Pads ' + t); if (half < 0) b.disabled = true; });
  return row; }
function renderMix2(V, chs) {
  if (isPx()) { renderMixPx(V, chs); return; }
  const con = conOn() ? P.console : 'none', c = UI.mixSel, C = P.chans[c], isPad = c < G0, col = chanCol(c);
  const w = h('div', 'soundView inst mx2'); w.dataset.con = con; w.dataset.eng = 'mix'; w.style.setProperty('--ec', col);
  const sd = h('div', 'sd'), hd = h('div', 'sdh'), L = h('div', 'sdl'), R = h('div', 'sdr'), map = h('div', 'sdmap');
  const tt = btn(`<i class="mxdot"></i><span>${con === 'none' ? 'No console' : esc(conName())}</span><span class="car">▾</span>`, openConsolePicker, 'sdn mxt'); tt.setAttribute('aria-label', 'Console: ' + (con === 'none' ? 'none' : conName()));
  L.append(tt, mixBanks()); hd.append(L, R);
  const tabs = h('div', 'sdtabs'); for (const [id, name] of CON_MODES) { const off = con === 'none' && id !== 'faders';
    const b = btn(name, () => { if (off) { openConsolePicker(); return; } if (id !== 'faders') { UI.mixMode = id; renderView(); } }, (id === 'faders' ? 'on' : '') + (off ? ' off' : '')); if (off) b.setAttribute('aria-label', name + ': pick a console first'); tabs.append(b); }
  const box = h('div', 'scr disp sdc mxs' + (UI.mixSlide ? ' slide' + UI.mixSlide : '')); UI.mixSlide = 0; bindSwipe(box);
  const fds = {}; for (let k = 0; k < 8; k++) { const ch = chs[k]; if (ch == null) { box.append(h('div', 'strip gap')); continue; } const st = strip2(ch, con, () => volK && volK._upd && volK._upd()); fds[ch] = st._fd; box.append(st); }
  // the selected channel: volume, pan and sends on the knobs; output, effects, drive and the analyzer under them
  const g = h('div', 'kgrid'), resync = () => { const f = fds[c]; if (f && f._upd) f._upd(); };
  let volK = null; for (let i = 0; i < 4; i++) { if (i > 1 && c >= R0) { g.append(blankCell()); continue; } const el = keyParam(c + '.-1.' + i, { label: STRIP[i].label, after: i ? null : resync }); el.dataset.col = i; if (!i) volK = el; g.append(el); }
  g.append(c < R0 ? cellBtn('Output', destName(c), () => openOutputPicker(c)) : blankCell(), cellBtn('Effects', C.fx.length ? String(C.fx.length) : 'None', () => openFx(c, 'mix')),
    cellBtn('Analyzer', 'Open', () => openAnalyzer(c)), conOn() ? keyParam(c + '.-1.4', { label: 'Drive' }) : blankCell());   // each control's short name and value sit in a window under it
  sd.append(h('div', 'sdsong'), hd, tabs, box); ikMap(g, map);
  w.append(sd, h('div', 'nplate', `<i></i>${esc(c === MASTER ? 'Master' : chanLabel(c) + ' · ' + (isPad ? P.pads[c].name || '—' : chanName(c)))}`), g);
  const ms = (k) => () => { pushUndo('chan:' + c); C[k] = !C[k]; syncChan(c); markDirty(); renderView(); };
  sndKeys(w, [c !== MASTER && ['Mute', ms('mute'), !!C.mute], c !== MASTER && ['Solo', ms('solo'), !!C.solo], c !== MASTER && '|', ['Effects ›', () => openFx(c, 'mix')], isPad && ['Sound ›', () => { UI.pad = c; UI.bank = Math.floor(c / 16); setView('sound'); }]]);
  V.append(w); fitFonts(box); requestAnimationFrame(() => UI.regs.forEach(f => f.upd && f.upd()));
}
/* the pixel look's mixer (2026-12-19), as its mockup: the console and the bank on a panel, Faders / EQ / Comp / Sends and Master on the next line,
   then eight full-height strips (pan or sends on top, the fader, mute and solo, effects, where it goes, its name), the banks under them.
   The selected strip's name opens its channel card: output, effects, analyzer, drive, its sound. */
function renderMixPx(V, chs) {
  const con = conOn() ? P.console : 'none', w = h('div', 'soundView inst mx2 mxp'); w.dataset.con = con; w.dataset.eng = 'mix';
  const hd = mixPxHead(con);
  const box = h('div', 'scr disp sdc mxs' + (UI.mixSlide ? ' slide' + UI.mixSlide : '')); UI.mixSlide = 0; bindSwipe(box);
  for (let k = 0; k < 8; k++) { const ch = chs[k]; if (ch == null) { box.append(h('div', 'strip gap')); continue; } box.append(strip2(ch, con, null)); }
  w.append(hd, box, mixBanks()); V.append(w); requestAnimationFrame(() => UI.regs.forEach(f => f.upd && f.upd()));
}
function mixPxHead(con) {
  const mode = UI.mixMode || 'faders', hd = h('div', 'mxhd'), r1 = h('div', 'mxr'), r2 = h('div', 'mxr');
  const tt = btn(`<span>${con === 'none' ? 'No console' : esc(conName())}</span><span class="car">▾</span>`, openConsolePicker, 'tk mxt'); tt.setAttribute('aria-label', 'Console: ' + (con === 'none' ? 'none' : conName()));
  const an = btn('Analyzer', () => openAnalyzer(UI.mixSel), 'tk man'); an.setAttribute('aria-label', 'Analyzer for the selected channel');
  r1.append(tt, h('span', 'dm', esc(MIX_NAMES(UI.mixPage))), an);
  const tabs = h('div', 'sdtabs mxtabs');   // the same tabs as the Timeline's Notes / Keys / Auto
  for (const [id, name] of [...CON_MODES, ['sends', 'Sends']]) { const off = con === 'none' && (id === 'eq' || id === 'bus'), on = id === 'sends' ? !!UI.mxSends && mode === 'faders' : id === mode && !(id === 'faders' && UI.mxSends);
    const b = btn(name, () => { if (off) { openConsolePicker(); return; } if (id === 'sends' || id === 'faders') { UI.mxSends = id === 'sends'; UI.mixMode = 'faders'; renderView(); return; } UI.mixMode = id; renderView(); }, (on ? 'on' : '') + (off ? ' off' : '')); if (off) b.setAttribute('aria-label', name + ': pick a console first'); tabs.append(b); }
  r2.append(tabs);
  const mb = btn('Master ›', () => { UI.mixPage = MIX_PAGES.length - 1; UI.mixSel = MASTER; renderView(); }, 'tk mst'); mb.setAttribute('aria-label', 'Master channel'); r2.append(mb);
  hd.append(r1, r2); return hd;
}
// a console's EQ or bus compressor in the pixel look: the bank's channels as a row to pick from, then the console's faceplate: the EQ's
// curve (or the compressor's meter) on its screen, a knob per setting with its own window, and its switches along the bottom
// the Clean console's knob caps, as on a large-format desk's channel EQ: HF red, HMF green, LMF blue, LF brown, the filters grey
const CEQ_CAPS = (() => { const R = ['#B8322B', '#fff'], G = ['#2E7D46', '#fff'], B = ['#2C5A9E', '#fff'], K = ['#4A3428', '#fff'], W = ['#C9CBC8', '#111'];
  return { 0: W, 1: W, 2: R, 3: R, 4: R, 5: G, 6: G, 7: G, 8: B, 9: B, 10: B, 11: K, 12: K }; })();
const PX_CON = { clean: { t: 'Clean', pl: '#3A3D40', lg: '#F0F1F2', bb: '#4A4E52', bi: '#F0F1F2', bo: '#F0F1F2', boi: '#0A0A09', sb: '#111315', si: '#ECEDEE', sm: '#3A3E42', sf: '#000', kc: '#1A1C1E', kl: '#E8EAEC', ke: '#000', kt: 'transparent' },
  punchy: { t: 'Punchy', pl: '#161616', lg: '#5FA0F0', bb: '#26282B', bi: '#DCE6F2', bo: '#5FA0F0', boi: '#0A0A09', sb: '#0A0F16', si: '#F2C94A', sm: '#4A3E14', sf: '#000', kc: '#C9CDD2', kl: '#161616', ke: '#000', kt: 'transparent' },
  warm: { t: 'Warm', pl: '#34465A', lg: '#F0EADB', bb: '#26384A', bi: '#F0EADB', bo: '#C8372D', boi: '#F3EDE2', sb: '#140D05', si: '#F2A640', sm: '#4A3010', sf: '#1C2834', kc: '#C2C7CC', kl: '#1C2834', ke: '#000', kt: 'transparent', ch: '#5A3A24' } };
function renderMixPxCon(V, chs) {
  const con = P.console, mode = UI.mixMode, w = h('div', 'soundView inst mx2 mxp mxpc'); w.dataset.con = con; w.dataset.eng = 'mix';
  const pick = h('div', 'sdh mxpick');
  for (let k = 0; k < 8; k++) { const ch = chs[k]; if (ch == null) { pick.append(h('span', 'gap')); continue; } const nm = (ch < G0 ? (P.pads[ch].name || chanLabel(ch)) : chanName(ch)).replace(/\s+/g, '').slice(0, 4).toUpperCase();
    const b = btn(esc(nm), () => { UI.mixSel = ch; if (ch < G0) UI.pad = ch; renderView(); }, 'tk' + (ch === UI.mixSel ? ' on' : '')); b.style.setProperty('--pc', chanCol(ch)); b.setAttribute('aria-label', chanLabel(ch) + ' ' + nm); pick.append(b); }
  const bus = mode === 'bus', c = bus ? (hasBusComp(UI.mixSel) ? UI.mixSel : MASTER) : UI.mixSel, C = P.chans[c], f = bus ? C.bus : C.eq, ps = bus ? conBusP(f) : conEqP(f), pre = bus ? 9 : 8;
  const frz = () => { if (c < G0 && P.pads[c].frz) touchPad(c); }, cv = h('canvas', 'pxccv'), scr = h('div', 'scr disp pxcscr'), redraw = () => { if (bus) drawVu(cv, c); else drawCeq(cv, C); refreshThumb(c); };
  scr.append(cv); if (bus) scopeView(cv, () => drawVu(cv, c)); requestAnimationFrame(redraw);
  const g = h('div', 'kgrid'), sw = h('div', 'pxcsw'), set = (i, v) => { pushUndo('chan:' + c); frz(); f.p[i] = v; sendParam(`${c}.${pre}.${i}`, v); markDirty(); redraw(); };
  const tog = (lab, on, fn, aria) => { const b = btn(lab, fn, 'tk' + (on ? ' on' : '')); b.setAttribute('aria-label', aria || lab); sw.append(b); };
  const flip = fn => () => { pushUndo('chan:' + c); frz(); fn(); syncChan(c); markDirty(); renderView(); };
  tog('In', f.on, flip(() => { f.on = !f.on; }), (bus ? 'Compressor' : 'EQ') + (f.on ? ' in' : ' out'));
  // each console's controls in its own order: rows by what they do (gains over frequencies, the band's Q under it)
  const LAY = bus ? (f.type === 44 ? [[0, 1, 2, 3], [4, 5, 7, 8]] : f.type === 45 ? [[0, 1, 3, 4], [6, 8, 9]] : [[0, 1, 2, 3], [4, 5, 6]])
    : f.type === 42 ? [[1, 4, 6], [0, 3, 5]] : f.type === 43 ? [[6, 4, 2], [0, 3, 1]] : [[2, 5, 8, 11], [3, 6, 9, 12], [0, 7, 10, 1]];
  const order = LAY.flat().filter(i => i < ps.length); ps.forEach((_, i) => { if (!order.includes(i)) order.push(i); });
  order.forEach(i => { const p = ps[i], key = `${c}.${pre}.${i}`;
    if (p.opts && p.opts.length === 2) { const on = f.p[i] >= .5; tog(p.opts.includes('On') ? p.n : (p.n.includes(' ') ? p.n.split(' ')[0] + ' ' : '') + p.opts[on ? 1 : 0], on && p.opts.includes('On'), () => { set(i, on ? 0 : 1); renderView(); }, p.n); return; }
    const el = p.opts ? selEl(p.n, p.opts, () => Math.round(f.p[i] * (p.opts.length - 1)), k => set(i, optVal(k, p.opts.length))) : keyParam(key, { label: p.n, after: redraw }); el.dataset.p = p.n;
    const cap = f.type === 40 && CEQ_CAPS[i]; if (cap) { el.style.setProperty('--cap', cap[0]); el.style.setProperty('--capl', cap[1]); }   // the Clean desk's knobs in their bands' colours
    g.append(el); });
  if (!bus) { tog('Pre', !f.post, flip(() => { f.post = false; }), 'EQ before the effects'); tog('Post', !!f.post, flip(() => { f.post = true; }), 'EQ after the effects'); }
  const sd = h('div', 'sd'), map = h('div'), id = Object.assign({}, PX_CON[con] || PX_CON.clean); id.s = bus ? (c === MASTER ? 'master bus compressor' : chanName(c) + ' bus compressor') : 'channel eq · ' + (c < G0 ? chanLabel(c) : chanName(c));
  sd.append(pick, scr); ikMap(g, map); const inner = h('div', 'mxpcw'); pxDevice(inner, c, { grid: g, after: [sw], rows: LAY.map(r => r.filter(i => i < ps.length && !(ps[i].opts && ps[i].opts.length === 2)).length) }, sd, id); if (!f.on) inner.classList.add('off');
  w.append(mixPxHead(con), ...inner.childNodes, mixBanks()); V.append(w); requestAnimationFrame(() => UI.regs.forEach(f => f.upd && f.upd()));
}
// a channel's card (the pixel look's mixer): what the old lower panel held
function openChanCard(c) { const C = P.chans[c], isPad = c < G0;
  openSheet(c === MASTER ? 'Master' : chanLabel(c) + ' · ' + (isPad ? P.pads[c].name || '—' : chanName(c)), card => { const list = h('div', 'list');
    const li = (t, v, fn) => { const e = h('div', 'li'); e.innerHTML = `<div class="lt"><b>${esc(t)}</b><span>${esc(v)}</span></div><span class="car">›</span>`; e.onclick = fn; list.append(e); };
    if (c < R0) li('Output', destName(c), () => { closeSheet(); openOutputPicker(c); });
    li('Effects', C.fx.length ? C.fx.length + ' on this channel' : 'None', () => { closeSheet(); openFx(c, 'mix'); });
    li('Analyzer', 'Open', () => { closeSheet(); openAnalyzer(c); });
    if (isPad) li('Sound', P.pads[c].name || 'Open its sound', () => { closeSheet(); UI.pad = c; UI.bank = Math.floor(c / 16); setView('sound'); });
    card.append(list);
    if (conOn()) { const g = h('div', 'kgrid mxdrv'), map = h('div'); g.append(keyParam(c + '.-1.4', { label: 'Drive' })); ikMap(g, map); card.append(g); } }); }
function strip2(c, con, after) {
  const C = P.chans[c], isPad = c < G0, used = !isPad || padUsed(P.pads[c]), col = chanCol(c);
  const el = h('div', 'strip' + (c === MASTER ? ' mst' : '') + (c === UI.mixSel ? ' sel' : '') + (used ? '' : ' empty') + (C.mute ? ' muted' : '')); el.style.setProperty('--sc', col);
  const pick = () => { if (UI.mixSel !== c) { UI.mixSel = c; if (isPad) UI.pad = c; UI.mixFollow = UI.pad; renderView(); } };
  const nm = h('button', 'sname'); nm.innerHTML = `<i></i><b>${esc(isPad ? (P.pads[c].name || (!used ? '—' : P.pads[c].src === 'synth' ? 'Synth' : P.pads[c].src === 'audio' ? 'Audio' : 'Sound')) : chanName(c))}</b>`; nm.setAttribute('aria-label', chanLabel(c) + ' ' + chanName(c)); nm.onclick = pick;
  const fd = keyParam(c + '.-1.0', { kind: 'fader', label: chanLabel(c) + ' volume', fmt: shortDb, unity: .85, onSwipe: mixSwipe, onTap: pick, after: c === UI.mixSel ? after : null });
  const m = { c, el: fd._meter, v: [0, 0] }; if (con === 'punchy') { m.pk = fd._meter.map(i => { const b = h('b', 'fpk'); i.parentElement.append(b); return b; }); m.pv = [0, 0]; } STRIP_METERS.push(m);
  const ms = h('div', 'ms2');
  if (c !== MASTER) { const mb = btn('M', () => { pushUndo('chan:' + c); C.mute = !C.mute; mb.classList.toggle('on', C.mute); el.classList.toggle('muted', C.mute); syncChan(c); markDirty(); if (c === UI.mixSel) renderView(); }, 'm' + (C.mute ? ' on' : ''));
    const sb = btn('S', () => { pushUndo('chan:' + c); C.solo = !C.solo; sb.classList.toggle('on', C.solo); syncChan(c); markDirty(); if (c === UI.mixSel) renderView(); }, 's' + (C.solo ? ' on' : ''));
    mb.setAttribute('aria-label', chanLabel(c) + ' mute'); sb.setAttribute('aria-label', chanLabel(c) + ' solo'); ms.append(mb, sb); }
  else ms.classList.add('none');
  if (isPx()) { const top = h('div', 'srings'); for (const i of UI.mxSends ? [2, 3] : [1]) { if (i > 1 && c >= R0) continue; const k = keyParam(c + '.-1.' + i, { label: STRIP[i].label }); ikDress(k); k.classList.add('sring'); top.append(k); } if (conOn() && !UI.mxSends) { const k = keyParam(c + '.-1.4', { label: 'Drive' }); ikDress(k); k.classList.add('sring', 'sdrv'); top.append(k); }
    nm.onclick = () => { if (UI.mixSel === c) openChanCard(c); else pick(); }; { const b = nm.querySelector('b'); b.textContent = b.textContent.replace(/\s+/g, '').slice(0, 4); }
    el.append(top, fd, ms, nm); el._fd = fd; }
  else { el.append(nm, fd, ms); el._fd = fd; }
  if (isPx() && c !== MASTER) { const n = (C.fx || []).length, fb = btn('FX' + n, () => openFx(c), 'sfx' + (n ? ' has' : '')); fb.setAttribute('aria-label', chanLabel(c) + ' effects');   // the pixel look: each strip's effects one tap away, and where it goes
    const d = tfDest(P, c), rt = btn(d === MASTER ? '>MST' : d === TF.SPEAKER ? '>SPK' : d < 0 || d >= NCHANS ? '-' : '>' + chanName(d).slice(0, 3).toUpperCase(), () => { if (c < R0) openOutputPicker(c); }, 'sroute'); rt.setAttribute('aria-label', chanLabel(c) + ' output'); el.insertBefore(fb, nm); el.insertBefore(rt, nm); }
  return el;
}
function mixSwipe(dir) { const n = clamp(UI.mixPage + dir, 0, MIX_PAGES.length - 1); if (n === UI.mixPage) return; UI.mixPage = n; UI.mixSel = mixChans(n)[0]; UI.mixSlide = dir > 0 ? 'L' : 'R'; haptic(); renderView(); }
function bindSwipe(el) { let s = null;
  el.addEventListener('pointerdown', e => { if (e.target.closest('.fader,.knob')) return; s = { x: e.clientX, y: e.clientY }; });
  el.addEventListener('pointerup', e => { if (!s) return; const dx = e.clientX - s.x, dy = e.clientY - s.y; s = null; if (Math.abs(dx) > 40 && Math.abs(dx) > Math.abs(dy) * 1.2) { el._swiped = true; mixSwipe(dx < 0 ? 1 : -1); } });
  el.addEventListener('click', e => { if (el._swiped) { e.stopPropagation(); e.preventDefault(); el._swiped = false; } }, true); }
function stripEl(c) {
  const C = P.chans[c], isPad = c < G0, el = h('div', 'strip' + (c === MASTER ? ' mst' : '') + (c === UI.mixSel ? ' sel' : '') + (isPad && !padUsed(P.pads[c]) ? ' empty' : ''));
  const nm = h('button', 'sname'); nm.innerHTML = `<em>${chanLabel(c)}</em><b>${esc(isPad ? (P.pads[c].name || (!padUsed(P.pads[c]) ? '—' : P.pads[c].src === 'synth' ? 'Synth' : P.pads[c].src === 'audio' ? 'Audio' : 'Sound')) : chanName(c))}</b><i style="background:${isPad ? PAD_COLORS[P.pads[c].color] : 'var(--dim)'}"></i>`;
  nm.onclick = () => { UI.mixSel = c; if (isPad) UI.pad = c; renderView(); };
  const fd = keyParam(c + '.-1.0', { kind: 'fader', label: chanLabel(c) + ' volume', fmt: shortDb, unity: .85, onSwipe: mixSwipe, onTap: () => { if (UI.mixSel !== c) { UI.mixSel = c; if (isPad) UI.pad = c; renderView(); } } });
  STRIP_METERS.push({ c, el: fd._meter, v: [0, 0] });
  const pan = keyParam(c + '.-1.1', Object.assign({ cls: 'mini', label: chanLabel(c) + ' pan', onSwipe: mixSwipe }, conOn() ? { skin: conSkin() } : {})); pan.style.setProperty('--kc', P.console === 'warm' ? '#22325a' : P.console === 'punchy' ? '#4a4d52' : '#5a86e0');
  const ms = h('div', 'ms2'), cx = conOn();
  if (c !== MASTER) { const mb = btn(cx ? 'CUT' : 'M', () => { pushUndo('chan:' + c); C.mute = !C.mute; mb.classList.toggle('on', C.mute); syncChan(c); markDirty(); }, 'm' + (C.mute ? ' on' : ''));
    const sb = btn(cx ? 'SOLO' : 'S', () => { pushUndo('chan:' + c); C.solo = !C.solo; sb.classList.toggle('on', C.solo); syncChan(c); markDirty(); }, 's' + (C.solo ? ' on' : '')); ms.append(mb, sb); }
  else ms.style.height = '19px';
  if (cx && P.console === 'warm') { const t = conStripVu(c), m = STRIP_METERS[STRIP_METERS.length - 1]; m.vu = t.querySelector('.ndl'); m.vk = 'a'; m.vd = 0; el.append(nm, t, fd, pan, ms); }
  else if (cx) { const t = btn(ceqThumb(C), () => { UI.mixSel = c; if (isPad) UI.pad = c; UI.mixFollow = UI.pad; UI.mixMode = 'eq'; renderView(); }, 'eqt'); t.dataset.c = c; t.setAttribute('aria-label', chanLabel(c) + ' EQ'); el.append(nm, t, fd, pan, ms); }
  else el.append(nm, fd, pan, ms);
  if (isPx() && c !== MASTER) { const n = (C.fx || []).length, fb = btn('FX' + n, () => openFx(c), 'sfx' + (n ? ' has' : '')); fb.setAttribute('aria-label', chanLabel(c) + ' effects');   // the pixel look: each strip's effects one tap away, and where it goes
    const d = tfDest(P, c), rt = h('span', 'sroute', d === MASTER ? '>MST' : d === TF.SPEAKER ? '>SPK' : d < 0 ? '—' : '>' + chanName(d).slice(0, 3).toUpperCase()); el.insertBefore(rt, ms); el.insertBefore(fb, rt); }
  return el;
}
function detailEl(c, slim) {   // slim (a console's EQ and Comp views): the analyzer, output and effects in one row; sends, pan and drive are on the Faders view
  const C = P.chans[c], d = h('div', 'detail' + (slim ? ' slim' : '')), bt = h('div', 'dbtns'), dk = h('div', 'dk');
  bt.append(scopeBox(c));
  if (c < R0) bt.append(btn('→ ' + esc(destName(c)), () => openOutputPicker(c), 'key sm'));
  { const fb = btn(`FX ${C.fx.length} · ` + (C.fx.length ? C.fx.map(f => FX_DEFS[f.type].short).join(' ') : 'none'), () => openFx(c, 'mix'), 'key sm' + (C.fx.length ? ' on' : '')); fb.dataset.alt = 'FX ' + C.fx.length; bt.append(fb); }
  if (slim) { d.append(bt); return d; }
  const cx = conOn(), pk = P.console === 'punchy', cl = P.console === 'clean', cap = P.console === 'warm' ? '#9aa3ad' : '#d8d7d1', K = (key, label) => cx ? conKnob(key, pk ? (label === 'Pan' ? '#4a4d52' : '#2fae4a') : cl && label === 'Pan' ? '#5a86e0' : label === 'Pan' ? '#22325a' : cap, { label }) : keyParam(key, { label });   // Punchy: the sends' green caps, the pan's grey   // on a console the desk's knobs, and its drive
  if (c < R0) { dk.append(K(c + '.-1.2', 'Send A'), K(c + '.-1.3', 'Send B')); }
  else { dk.append(blankCell(), blankCell()); }
  dk.append(K(c + '.-1.1', 'Pan'));
  if (cx) dk.append(conKnob(c + '.-1.4', P.console === 'warm' ? '#a51c24' : pk ? '#3a78d4' : '#d6332a', { label: 'Drive' }));
  d.append(bt, dk); return d;
}
function openOutputPicker(c) {
  const opts = [MASTER, TF.SPEAKER].concat(c < G0 ? [...Array(8)].map((_, i) => G0 + i) : []).concat(c < B0 ? [...Array(8)].map((_, i) => B0 + i) : []);
  openSheet(`${chanLabel(c)} output`, card => { const list = h('div', 'list'), cur = tfDest(P, c);
    for (const o of opts) { const li = h('div', 'li' + (o === cur ? ' on' : '')), C = P.chans[o];
      li.innerHTML = o === TF.SPEAKER ? '<div class="lt"><b>Speaker (direct)</b><span>past the master; left out of exports</span></div>' : `<div class="lt"><b>${esc(chanLabel(o) + ' · ' + chanName(o))}</b><span>${o === MASTER ? 'straight to the master' : (C.fx.map(f => FX_DEFS[f.type].name).join(' · ') || 'no effects')}</span></div>`;
      li.onclick = () => { pushUndo('chan:' + c); P.chans[c].out = o; syncChan(c); markDirty(); closeSheet(); }; list.append(li); }
    card.append(list); });
}

/* ---------- effects: 8 slot keys, the selected effect's knobs below ---------- */
function openFx(c, back) { navReset(); UI.fxCh = c; UI.fxBack = back || 'mix'; UI.fxSlot = 0; UI.view = 'fx'; renderView(); }
/* A channel's parallel section: a run of its inserts that works on a copy of the sound, blended back with the untouched sound.
   One per channel; any first and last slot. */
function openParallel(c, s0) { const C = P.chans[c], n = Math.max(1, C.fx.length);
  openSheet('Parallel', card => { const st = h('div', 'stack'); card.append(st);
    st.append(h('p', 'note', 'Inserts in the section work on a copy of the sound, then the two are added back together, each at its own level.'));
    const set = p => { pushUndo('chan:' + c); C.par = p; fxChanged(c); closeSheet(); openParallel(c, s0); };
    const row = h('div', 'g2'); row.append(btn('Off', () => set(null), 'btn' + (C.par ? '' : ' on')), btn(C.par ? `Inserts ${C.par[0] + 1}–${C.par[1] + 1}` : `Start at insert ${s0 + 1}`, () => { if (!C.par) set([s0, s0]); }, 'btn' + (C.par ? ' on' : '')));
    st.append(h('div', 'sec', 'Section'), row);
    if (C.par) { const g = h('div', 'g2');
      g.append(paramEl({ label: 'First', min: 1, max: n, step: 1, coarse: 1, big: 2, get: () => C.par[0] + 1, set: v => { pushUndo('chan:' + c); C.par = [v - 1, Math.max(v - 1, C.par[1])]; fxChanged(c); }, def: 1, fmt: v => 'Insert ' + v, noFocus: true }),
        paramEl({ label: 'Last', min: 1, max: n, step: 1, coarse: 1, big: 2, get: () => C.par[1] + 1, set: v => { pushUndo('chan:' + c); C.par = [Math.min(v - 1, C.par[0]), v - 1]; fxChanged(c); }, def: n, fmt: v => 'Insert ' + v, noFocus: true }));
      const bl = h('div', 'g2'); bl.style.cssText = 'display:flex;flex-direction:row'; for (const [k, l] of [['5', 'Untouched'], ['6', 'Processed']]) { const e = keyParam(c + '.-1.' + k, { label: l }); e.style.cssText += ';flex:1 1 0;width:auto;min-width:0'; bl.append(e); }
      st.append(g, h('div', 'sec', 'Levels'), bl); }
  }); }
function remapSlots(c, map) {   // keep automation attached to the right effect when slots move: map[oldSlot] = newSlot or -1
  const S = c < NPADS && P.pads[c].src === 'synth' && P.pads[c].syn;   // and a synth pad's routes onto its effects
  if (S && S.mods) S.mods = S.mods.filter(m => { const t = tfFxTarget(m.d); if (!t) return true; const ns = map[t.s]; if (!(ns >= 0)) return false; m.d = `fx:${ns}:${t.i}`; return true; });
  const C = P.chans[c]; if (C.par) { const kept = []; for (let s = C.par[0]; s <= C.par[1]; s++) if (map[s] >= 0) kept.push(map[s]); C.par = kept.length ? [Math.min(...kept), Math.max(...kept)] : null; }   // the parallel section keeps its effects
  for (const sc of P.scenes) { const next = {}; for (const k in sc.auto) { const p = tfParseKey(k); if (p.c !== c || p.s < 0 || p.s >= TF.NSLOT) { next[k] = sc.auto[k]; continue; } const ns = map[p.s]; if (ns >= 0) next[`${c}.${ns}.${p.i}`] = sc.auto[k]; } sc.auto = next; }
}
function fxChanged(c) { if (c < NPADS && P.pads[c].src === 'synth') syncPad(c); syncChan(c); P.scenes.forEach((_, i) => syncScene(i)); if (c < G0 && P.pads[c].frz) touchPad(c); markDirty(); renderView(); }
// how the controls sit: rows of up to four; a shorter row is centred; '' leaves a gap so a band's controls stay in one column.
// '@src' is the Ducker's trigger source (pads or a channel), '@key' the Gate's. Only the layout changes: each control keeps its
// place in the engine, in automation and in saved projects, and anything a layout misses is added at the end.
const FX_LAY = {
  '32:0': [['Mid air', 'High air', 'Trim', 'Mix'], ['Link']],
  '34:0': [['Rate', 'Detune', 'Voices', 'Mix'], ['Spread', 'Low cut', 'Size', 'Dimension']],
  '33:0': [['Depth', 'Threshold', 'Sharpness', 'Mix'], ['Focus low', 'Focus high', 'Attack', 'Release'], ['Mode', 'Listen']],
  '0:0': [['Low freq', 'Mid freq', 'High freq', 'Low cut'], ['Low gain', 'Mid gain', 'High gain', 'High cut'], ['Low-mid freq', 'Low-mid gain', 'Low-mid Q', 'Mid Q'], ['High-mid freq', 'High-mid gain', 'High-mid Q', 'Output'], ['Mix']],
  '0:1': [['Low freq', 'Low boost', 'Low atten', 'Tube'], ['High freq', 'Bandwidth', 'High boost', 'Output'], ['Atten freq', 'High atten', '', 'Mix']],
  '0:2': [['Low freq', 'Mid freq', 'High freq', 'Filter'], ['Low gain', 'Mid gain', 'High gain', 'Colour'], ['Low shape', 'Mix', 'High shape', 'Output']],
  '0:3': [['LF freq', 'LMF freq', 'HMF freq', 'HF freq'], ['LF gain', 'LMF gain', 'HMF gain', 'HF gain'], ['HPF', 'LMF Q', 'HMF Q', 'Output'], ['', '', '', 'Mix']],
  '1:0': [['Threshold', 'Ratio', 'Attack', 'Release'], ['Knee', 'Key HPF', 'Makeup', 'Mix']],
  '1:1': [['Peak reduction', 'Makeup', 'Emphasis'], ['Mode', 'Tube', 'Mix']],
  '1:2': [['Input', 'Ratio', 'Output'], ['Attack', 'Release', 'Mix']],
  '1:3': [['Threshold', 'Ratio', 'Attack', 'Release'], ['Key HPF', 'Makeup', 'Mix']],
  '2:0': [['Cutoff', 'Resonance', 'Drive'], ['Type', 'Slope', 'Mix']],
  '2:1': [['Cutoff', 'Resonance', 'Type'], ['LFO rate', 'LFO sync', 'LFO depth', 'Envelope'], ['Drive', 'Bass', 'Mix']],
  '2:2': [['Cutoff', 'Resonance', 'Squelch'], ['LFO rate', 'LFO sync', 'LFO depth', 'Envelope'], ['Drive', 'Mix']],
  '2:3': [['Cutoff', 'Resonance', 'Type'], ['LFO rate', 'LFO sync', 'LFO depth', 'Envelope'], ['Drive', 'Mix']],
  '2:4': [['Cutoff', 'Resonance', 'Morph'], ['LFO rate', 'LFO sync', 'LFO depth', 'Envelope'], ['Drive', 'Mix']],
  '2:5': [['Vowel', 'Shift', 'Resonance'], ['LFO rate', 'LFO sync', 'LFO depth', 'Envelope'], ['Drive', 'Mix']],
  '2:6': [['Frequency', 'Feedback', 'Damping'], ['LFO rate', 'LFO sync', 'LFO depth', 'Envelope'], ['Mix']],
  '3:0': [['Type', 'Drive', 'Tone'], ['Auto gain', 'Output', 'Mix']],
  ...Object.fromEntries([1, 2, 3, 4, 5].map(m => ['3:' + m, [['Drive', 'Tone', 'Low cut', 'High cut'], ['Punish', 'Auto gain', 'Output', 'Mix']]])),
  '4:0': [['Sync', 'Division', 'Time', 'Feedback'], ['Ping-pong', 'Low cut', 'High cut', 'Mix']],
  ...Object.fromEntries([1, 2].map(m => ['4:' + m, [['Sync', 'Division', 'Time', 'Feedback'], ['Drive', 'Wow', 'Flutter', 'Age'], ['Ping-pong', 'Low cut', 'High cut', 'Mix']]])),
  '5:0': [['Size', 'Decay', 'Predelay', 'Damping'], ['Low cut', 'Width', 'Mix']],
  '5:1': [['Size', 'Decay', 'Predelay', 'Depth'], ['Bass mult', 'Bass xover', 'High mult', 'High xover'], ['Early size', 'Mod', 'High cut', 'Mix']],
  '5:2': [['Size', 'Decay', 'Predelay'], ['Damping', 'Bandwidth', 'Low cut'], ['Mod', 'Width', 'Mix']],
  '5:3': [['Size', 'Decay', 'Predelay', 'Era'], ['Mod depth', 'Mod rate', 'Attack', 'Bass mult'], ['Low cut', 'High cut', 'Mix']],
  '5:4': [['Size', 'Decay', 'Predelay', 'Gravity'], ['Mod depth', 'Mod rate', 'Low cut', 'High cut'], ['Freeze', 'Mix']],
  '6:0': [['Trigger', '@src', 'Threshold', 'Band'], ['Depth', 'Curve', 'Lookahead', 'Split'], ['Attack', 'Hold', 'Release', 'Mix']],
  '8:0': [['Rate', 'Depth', 'Delay'], ['Feedback', 'Mix']],
  '8:3': [['Rate', 'Depth', 'Manual'], ['Feedback', 'Stereo', 'Mix']],
  '10:2': [['Amount', 'Tone', 'Noise'], ['Compress', 'Mix']],
  '12:0': [['Rate', 'Depth', 'Center'], ['Feedback', 'Mix']],
  ...Object.fromEntries([0, 1, 2, 3].map(m => ['13:' + m, [['Input', 'Ceiling', 'True peak'], ['Release', 'Lookahead']]])),
  '14:0': [['Threshold', 'Ratio', 'Attack', 'Release'], ['Below thr', 'Below ratio', 'Low split', 'High split'], ['Low gain', 'Mid gain', 'High gain', 'Output']],
  '14:1': [['Depth', 'Time', 'Upward', 'Downward'], ['Low split', 'High split', 'Input', 'Output'], ['Low gain', 'Mid gain', 'High gain']],
  ...Object.fromEntries([0, 1, 2].map(m => ['15:' + m, [['Drive', 'Bump', 'Tone', 'Hiss'], ['Wow', 'Flutter', 'Output', 'Mix']]])),
  '16:0': [['Threshold', 'Range', 'Hysteresis', '@key'], ['Attack', 'Hold', 'Release', 'Mix']],
  '18:0': [['Sync', 'Division', 'Rate'], ['Depth', 'Shape', 'Phase', 'Mix']],
  '19:0': [['@shape', 'Depth', 'Filter'], ['Sync', 'Division', 'Rate'], ['Smooth', 'Phase', 'Stereo', 'Mix']],
  '20:0': [['Crackle', 'Noise', 'Wear', 'Wow'], ['Stop', 'Stop time', 'Start time', 'Mix']],
  '21:0': [['Steps', 'Repeat', 'Filter'], ['@pattern', 'Smooth', 'Mix']],
  ...Object.fromEntries([0, 1, 2, 3, 4, 5].map(m => ['22:' + m, [['Amount', 'Auto', 'Tone', 'Mix']]])),
};
// rows of cells: a param index, -1 for a gap, or '@src' / '@key'; the default is four to a row in the engine's order
// Multiband: one band's controls at a time (Low, Mid, High) or the setup (splits, bands, knee, detect, solo); Mix, Time and Output stay in reach
const MBD_TABS = ['Low', 'Mid', 'High', 'Setup'];
/* The Multiband's controls, close together and sized by importance (as in the big desktop studios): each band is a small panel of
   little knobs side by side (its on switch in the header; tap the name to light it on the screen), the splits and detector settings
   in a slim row under the screen, and the three that shape the whole sound as big knobs. Thresholds can also be dragged on the screen. */
function mbdPanel(c, s, f, redraw) { const ps = fxParams(f), ix = n => ps.findIndex(p => p.n === n), B = ['Low', 'Mid', 'High'], w = h('div', 'mbp');
  const knob = (n, label, cls) => { const i = ix(n), el = keyParam(`${c}.${s}.${i}`, { label, after: redraw, cls }); el.dataset.p = n; return el; };
  const pick = (n, say) => { const i = ix(n), prm = ps[i], el = selEl(n, prm.opts, () => Math.round(f.p[i] * (prm.opts.length - 1)), k => { pushUndo('chan:' + c); f.p[i] = optVal(k, prm.opts.length); sendParam(`${c}.${s}.${i}`, f.p[i]); redraw(); markDirty(); if (/band$/.test(n)) renderView(); }, say ? { paint: (sw, k) => { sw.innerHTML = '<span>' + esc(say(prm.opts[k])) + '</span>'; } } : {}); el.classList.add('msel'); el.dataset.p = n; return el; };
  const setup = h('div', 'mbset'); setup.append(knob('Low split', 'Low split', 'sm'), pick('Knee', v => v + ' knee'), pick('Detect', v => v), pick('Solo', v => v === 'Off' ? 'No solo' : 'Solo ' + v.toLowerCase()), knob('High split', 'High split', 'sm'));
  const bands = h('div', 'mbbands'), on = [f.p[ix('Low band')] >= .5, true, f.p[ix('High band')] >= .5];
  B.forEach((b, k) => { const col = h('div', 'mbband' + ((UI.mbBand ?? 1) === k ? ' cur' : '') + (on[k] ? '' : ' off')), hd = h('div', 'mbbh');
    const nm = h('button', 'mbbn', b.toUpperCase()); nm.setAttribute('aria-label', b + ' band'); nm.onclick = () => { UI.mbBand = k; renderView(); }; hd.append(nm);
    if (k !== 1) { const pw = btn(on[k] ? 'ON' : 'OFF', () => { const i = ix(b + ' band'); pushUndo('chan:' + c); f.p[i] = on[k] ? 0 : 1; sendParam(`${c}.${s}.${i}`, f.p[i]); markDirty(); renderView(); }, 'key sm mbpw' + (on[k] ? ' on' : '')); pw.setAttribute('aria-label', b + ' band on or off'); hd.append(pw); }
    const g = h('div', 'mbk'); for (const [sfx, l, cls] of [['above', 'Above', ''], ['above ratio', 'Ratio', 'sm'], ['below', 'Below', ''], ['below ratio', 'Ratio', 'sm'], ['attack', 'Attack', 'sm'], ['release', 'Release', 'sm'], ['input', 'Input', 'sm'], ['gain', 'Gain', '']]) g.append(knob(`${b} ${sfx}`, l, 'mk ' + cls));
    col.append(hd, g); bands.append(col); });
  const big = h('div', 'mbbig'); for (const n of ['Mix', 'Time', 'Output']) big.append(knob(n, n, 'big'));
  big.append(cellBtn('Preset', 'Pick', () => openMbdPresets(c, s))); w.append(setup, bands, big); return w; }
// Air's Link: moving one of the two air knobs moves the other by as much (each keeps its own setting)
function airLink(c, s, i, redraw) { const f = P.chans[c].fx[s]; let last = f.p[i];
  return v => { const d = v - last; last = v; if (f.p[2] > .5 && d) { const o = 1 - i; f.p[o] = clamp(f.p[o] + d, 0, 1); sendParam(`${c}.${s}.${o}`, f.p[o]); const el = document.querySelector(`.dev [data-p="${o ? 'High air' : 'Mid air'}"]`); if (el && el._upd) el._upd(); } redraw(); }; }
function mbdRows(f) { const ps = fxParams(f), ix = n => n === '' ? -1 : n[0] === '@' ? n : ps.findIndex(p => p.n === n), b = UI.mbBand == null ? 1 : UI.mbBand, B = MBD_TABS[b];
  const rows = b === 3 ? [['Low split', 'High split', 'Low band', 'High band'], ['Knee', 'Detect', 'Solo', '']]
    : [[B + ' input', B + ' above', B + ' above ratio', B + ' gain'], [B + ' below', B + ' below ratio', B + ' attack', B + ' release']];
  rows.push(['Mix', 'Time', 'Output', '@mbpreset']); return rows.map(r => r.map(ix)); }
// presets: settings by name in real units, turned into knob positions with the same maps the labels use
const mbI = { lin: (x, a, b) => (x - a) / (b - a), exp: (x, a, b) => Math.log(x / a) / Math.log(b / a) };
const mbAboveV = r => r === Infinity ? 1 : r >= 1 ? .2 + .8 * Math.log(r) / Math.log(100) : .2 - .2 * (1 / r - 1);
const mbBelowV = (r, up) => r <= 1 ? .5 : up ? .5 + .5 * Math.log(r) / Math.log(8) : .5 - .5 * Math.log(r) / Math.log(8);
function mbdPreset(o) { const v = { 'Low split': mbI.exp(o.split[0], 40, 1000), 'High split': mbI.exp(o.split[1], 800, 12000), Mix: o.mix ?? 1, Time: .5, Output: mbI.lin(o.out || 0, -24, 24), Knee: o.soft === false ? 0 : 1, Detect: o.rms === false ? 0 : 1, Solo: 0, 'Low band': 1, 'High band': 1 };
  ['Low', 'Mid', 'High'].forEach((B, b) => { const k = x => Array.isArray(x) ? x[b] : x;
    Object.assign(v, { [B + ' input']: .5, [B + ' above']: mbI.lin(k(o.above), -60, 0), [B + ' above ratio']: mbAboveV(k(o.ar)), [B + ' below']: mbI.lin(k(o.below), -80, 0), [B + ' below ratio']: mbBelowV(k(o.br), true),
      [B + ' attack']: mbI.exp(k(o.atk), .1, 300), [B + ' release']: mbI.exp(k(o.rel), 10, 3000), [B + ' gain']: mbI.lin(k(o.gain || 0), -24, 24) }); });
  return v; }
const MBD_PRESETS = [
  ['Gentle glue', 'All three bands, 2:1 above −18 dB', { split: [120, 2500], above: -18, ar: 2, below: -60, br: 1, atk: 20, rel: 200, out: 4.5 }],
  ['Over the top', 'Hard down above, lifted below, in every band', { split: [88.3, 2500], above: [-33.8, -30.2, -35.5], ar: Infinity, below: [-40.8, -41.8, -40.8], br: 4.17, atk: 13.5, rel: 132, gain: [10.3, 5.7, 10.3], rms: false, out: 11 }],
  ['Upward only', 'Lifts quiet details, leaves peaks alone', { split: [120, 2500], above: 0, ar: 1, below: -40, br: 3, atk: 10, rel: 150 }],
  ['Downward only', 'Classic three-band compression, 4:1', { split: [120, 2500], above: -24, ar: 4, below: -60, br: 1, atk: 10, rel: 150, out: 9 }],
  ['Tame highs', 'Holds back harsh tops, the rest untouched', { split: [120, 4000], above: [0, 0, -30], ar: [1, 1, 4], below: -60, br: 1, atk: [10, 10, 2], rel: [150, 150, 80] }],
  ['Tight lows', 'Steadies the low end, the rest untouched', { split: [150, 2500], above: [-24, 0, 0], ar: [4, 1, 1], below: -60, br: 1, atk: [30, 10, 10], rel: 120, out: 3.5 }],
  ['Clean slate', 'No gain changes: start from scratch', { split: [120, 2500], above: 0, ar: 1, below: -80, br: 1, atk: 10, rel: 150 }]];
function openMbdPresets(c, s) { const f = P.chans[c].fx[s];
  openSheet('Multiband preset', card => { const list = h('div', 'list');
    MBD_PRESETS.forEach(([n, blurb, o]) => { const li = h('div', 'li'); li.innerHTML = `<div class="lt"><b>${esc(n)}</b><span>${esc(blurb)}</span></div>`;
      li.onclick = () => { closeSheet(); pushUndo('chan:' + c); const v = mbdPreset(o), ps = fxParams(f); ps.forEach((p, i) => { if (v[p.n] != null) f.p[i] = Math.max(0, Math.min(1, v[p.n])); }); fxChanged(c); hint('Multiband: ' + n); }; list.append(li); });
    card.append(list); }); }
// the Clean EQ in the pixel look: five bands picked on the screen; the knobs are the picked band's (the outer bands carry their cut filter)
const EQ5 = [['Low', [2, 1, 0]], ['Lo-mid', [12, 11, 13]], ['Mid', [4, 3, 5]], ['Hi-mid', [15, 14, 16]], ['High', [7, 6, 8]]];
const EQ5_LAB = { 0: 'Low cut', 1: 'Gain', 2: 'Freq', 3: 'Gain', 4: 'Freq', 5: 'Q', 6: 'Gain', 7: 'Freq', 8: 'High cut', 11: 'Gain', 12: 'Freq', 13: 'Q', 14: 'Gain', 15: 'Freq', 16: 'Q' };
const eq5On = f => isPx() && f.type === 0 && (f.mode | 0) === 0;
function fxRows(f) { if (f.type === FX_TYPES.MBD) return mbdRows(f); if (eq5On(f)) return [EQ5[clamp(UI.eqBand | 0, 0, 4)][1], [9, 10]]; const ps = fxParams(f), L = FX_LAY[f.type + ':' + (f.mode | 0)], used = new Set();
  const rows = L ? L.map(r => r.map(n => n === '' ? -1 : n[0] === '@' ? n : ps.findIndex(p => p.n === n)).filter((i, k) => i !== -1 || r[k] === '')) : [];
  rows.flat().forEach(i => used.add(i)); const rest = ps.map((_, i) => i).filter(i => !used.has(i)); if (!L && (f.type === FX_TYPES.GATE)) rest.push('@key');
  for (let k = 0; k < rest.length; k += 4) rows.push(rest.slice(k, k + 4)); return rows; }
// the pixel look: an effect as a faceplate like the synths: its controls on the line above, then a plate in its own colour with the
// picture on a lo-fi screen and the knobs, each with its own window
function hexMix(a, b, t) { const p = x => [1, 3, 5].map(i => parseInt(x.slice(i, i + 2), 16)), A = p(a), B = p(b); return '#' + A.map((v, i) => Math.round(v + (B[i] - v) * t).toString(16).padStart(2, '0')).join(''); }
// how bright a colour reads (0 to 1): a dark ring's labels are darkened less, so they stay readable on its window
const ringLum = hx => { const v = [1, 3, 5].map(i => parseInt(hx.slice(i, i + 2), 16) / 255).map(c => c <= .03928 ? c / 12.92 : ((c + .055) / 1.055) ** 2.4); return .2126 * v[0] + .7152 * v[1] + .0722 * v[2]; };
function pxFxPlate(c, s, f, fh, dev, g, rows) {
  const D = FX_DEFS[f.type], m = f.mode | 0, md = D.modes[m] || D.modes[0], lk = fxLook(f.type, m), ring = /^#[0-9a-f]{6}$/i.test(lk.ring || '') ? lk.ring : '#E8913A';
  const id = { t: D.logo || D.name, s: md.n || '', tf: 's', pl: '#1A1A18', lg: '#E9E6DC', bb: '#2E2D29', bi: '#E9E6DC', bo: ring, boi: '#0A0A09', sb: hexMix(ring, '#000000', .9), si: ring, sm: hexMix(ring, '#000000', ringLum(ring) < .2 ? .45 : .65), sf: '#000', kc: '#2A2926', kl: '#E9E6DC', ke: '#000', kt: 'transparent' };
  const w = h('div', 'soundView inst fxpx'), sd = h('div', 'sd'), hd = h('div', 'sdh fxpxh'), map = h('div');
  const mk = dev.querySelector('.modeKey'); hd.append(...fh.children); if (mk) { mk.className = 'tk modeKey'; hd.insertBefore(mk, hd.children[2] || null); }
  for (const b of hd.querySelectorAll('.key')) b.classList.add('tk');
  const row = dev.querySelector('.fxvrow'); sd.append(hd); if (row) sd.append(row);
  const after = [...dev.children].filter(n => n !== g && !n.classList.contains('devHead') && n !== row);
  ikMap(g, map); pxDevice(w, c, { grid: g, after, rows }, sd, id); if (!f.on) w.classList.add('off'); return w; }
function renderFx(V) {
  const c = UI.fxCh, C = P.chans[c], w = h('div', 'fxView'), head = h('div', 'shead');
  const badge = h('div', 'lcdbox', chanLabel(c)); badge.style.flex = '0 0 46px';
  head.append(btn((UI.fxBack === 'sound' ? 'Sound' : 'Mixer'), () => setView(UI.fxBack), 'key'), badge);
  if (c >= G0 && c < MASTER) { const nm = h('input'); nm.value = C.name; nm.maxLength = 14; nm.setAttribute('aria-label', 'Channel name'); nm.onfocus = () => pushUndo('chan:' + c); nm.oninput = () => { C.name = nm.value; markDirty(); }; head.append(nm); }
  else { const b = h('div', 'lcdbox', esc(chanName(c))); b.style.flex = '1'; head.append(b); }
  const slots = h('div', 'slots'); UI.fxSlot = clamp(UI.fxSlot, 0, Math.min(NSLOTS - 1, C.fx.length));
  for (let s = 0; s < NSLOTS; s++) { const f = C.fx[s], md = f && f.mode ? FX_DEFS[f.type].modes[f.mode].n : null, k = btn(`<span class="led"></span><span class="lcd" style="font-size:8px;color:var(--dim)">${s + 1}</span>${f ? fxSlotName(f, md) : (s === C.fx.length ? '+' : '')}`,
      () => { if (s <= C.fx.length) { UI.fxSlot = s; renderView(); } }, 'key' + (s === UI.fxSlot ? ' cur' : '') + (f && f.on ? ' lit' : ''));
    if (f) { const lk = fxLook(f.type, f.mode | 0); k.style.boxShadow = `inset 0 -3px 0 ${lk.ring}, 0 2px 0 #050506`; }
    if (C.par && s >= C.par[0] && s <= C.par[1]) { k.classList.add('par'); k.style.boxShadow = (k.style.boxShadow ? k.style.boxShadow + ', ' : '') + 'inset 0 3px 0 var(--accent)'; }   // the parallel section: a bar along the top of its slots
    if (s > C.fx.length) k.disabled = true; slots.append(k); }
  const panel = h('div', 'fxPanel'), f = C.fx[UI.fxSlot], s = UI.fxSlot;
  if (f) {
    const params = fxParams(f), fh = h('div', 'fxHead');
    const move = dir => { const t = s + dir; if (t < 0 || t >= C.fx.length) return; pushUndo('all'); [C.fx[s], C.fx[t]] = [C.fx[t], C.fx[s]]; const map = C.fx.map((_, i) => i); map[s] = t; map[t] = s; remapSlots(c, map); UI.fxSlot = t; fxChanged(c); };
    fh.append(btn(f.on ? 'On' : 'Off', () => { pushUndo('chan:' + c); f.on = !f.on; fxChanged(c); }, 'key sm' + (f.on ? ' on' : '')), h('div', 'lcdbox', `Insert ${s + 1}`),
      btn('PAR', () => openParallel(c, s), 'key sm' + (C.par && s >= C.par[0] && s <= C.par[1] ? ' on' : '')), btn(IC.left, () => move(-1), 'key sm ic'), btn(IC.right, () => move(1), 'key sm ic'),
      confirmBtn('✕', '?', () => { pushUndo('all'); C.fx.splice(s, 1); const map = []; for (let i = 0; i < NSLOTS; i++) map[i] = i < s ? i : i === s ? -1 : i - 1; remapSlots(c, map); UI.fxSlot = Math.max(0, s - 1); fxChanged(c); }, 'key sm ic warn'));
    const ref = {}, dev = deviceEl(c, s, f, ref), redrawVis = () => ref.fn && ref.fn();
    const g = h('div', 'kgrid k8'), notesDuck = f.type === FX_TYPES.DUCK && Math.round(f.p[0]) === 0;
    const cell = i => { if (i === -1) return blankCell();
      if (i === '@src') return notesDuck ? cellBtn('Triggers', f.trig.length ? f.trig.map(chanName).join(', ') : 'none', () => openTriggers(c, s)) : cellBtn('Listens to', f.key == null ? 'None' : chanLabel(f.key) + ' ' + chanName(f.key), () => openKeyPicker(c, s));
      if (i === '@shape') return cellBtn('Shape', 'Pick', () => openFxShapes(c, s));
      if (i === '@mbpreset') return cellBtn('Preset', 'Pick', () => openMbdPresets(c, s));
      if (i === '@pattern') return cellBtn('Pattern', 'Pick', () => openStepPatterns(c, s));
      if (i === '@key') return cellBtn('Listens to', f.key == null ? 'Itself' : chanLabel(f.key) + ' ' + chanName(f.key), () => openKeyPicker(c, s));
      if (notesDuck && i === 7) return null; const prm = params[i], key = `${c}.${s}.${i}`; let el;
      const lk = fxLook(f.type, f.mode | 0), rot = lk.rot && prm.opts && prm.opts.length > 2;   // a look with its own knobs (and selector knobs for three settings or more)
      if (prm.opts) { el = selEl(prm.n, prm.opts, () => Math.round(f.p[i] * (prm.opts.length - 1)), k => { pushUndo('chan:' + c); f.p[i] = optVal(k, prm.opts.length); sendParam(key, f.p[i]); redrawVis(); if (f.type === FX_TYPES.DUCK && i === 0) { syncChan(c); renderView(); } markDirty(); }, rot ? { paint: conRot(prm.opts, null, lk.rot) } : {}); if (rot) el.classList.add('swk', 'sw-rotary'); }
      else el = keyParam(key, Object.assign({ label: eq5On(f) && EQ5_LAB[i] ? EQ5_LAB[i] : f.type === FX_TYPES.MBD ? prm.n.replace(/^(Low|Mid|High) (.)/, (_, b, ch) => ch.toUpperCase()) : prm.n, after: f.type === FX_TYPES.AIR && i < 2 ? airLink(c, s, i, redrawVis) : redrawVis }, lk.knob ? { skin: lk.knob } : {}));
      if (c < NPADS && P.pads[c].src === 'synth' && P.pads[c].syn && (P.pads[c].syn.mods || []).some(m => m.d === `fx:${s}:${i}`)) el.classList.add('modded');   // moved by the pad's synth (Map)
      el.dataset.p = prm.n; return el; };
    if (f.type === FX_TYPES.STEP) dev.append(stepPalette(c, s));
    if (f.type === FX_TYPES.MBD && !isPx()) { dev.classList.add('mbdev'); dev.append(mbdPanel(c, s, f, redrawVis)); }
    else if (isPx()) for (const r of fxRows(f)) { const els = r.map(cell).filter(Boolean); els.forEach(el => g.append(el)); for (let k = els.length; k < 4; k++) g.append(blankCell()); }   // the pixel look: rows of four, as on the synths
    else for (const r of fxRows(f)) { const els = r.map(cell).filter(Boolean); els.forEach((el, k) => { el.style.gridColumn = (k ? 'auto' : (4 - els.length + 1)) + ' / span 2'; g.append(el); }); }   // a short row sits in the middle
    if (f.type !== FX_TYPES.MBD || isPx()) dev.append(g);
    if (f.type === FX_TYPES.MBD && isPx()) { const bk = h('div', 'pxcsw eqbands'), cur = UI.mbBand == null ? 1 : UI.mbBand;   // the pixel look: Low / Mid / High / Setup keys under the screen, as the EQ's bands
      MBD_TABS.forEach((n, k) => { const b = btn(esc(n), () => { UI.mbBand = k; renderView(); }, 'tk' + (k === cur ? ' on' : '')); b.setAttribute('aria-label', n === 'Setup' ? 'Splits and detector' : n + ' band'); bk.append(b); }); dev.append(bk); }
    if (f.type === FX_TYPES.FILTER && (f.mode | 0) > 0) { const r = h('div', 'g2 lfoRow'); r.append(btn('LFO shape… <span class="lsub">' + (f.lfo && f.lfo.length ? 'drawn' : 'sine') + '</span>', () => openFilterLfo(c, s), 'key')); dev.append(r); }   // the filter's LFO, drawn like the Shaper   // Step FX: pick an action, then tap steps on the screen
    if (eq5On(f)) { const bk = h('div', 'pxcsw eqbands'), cur = clamp(UI.eqBand | 0, 0, 4);   // the five band keys under the screen; a band that is doing something carries a dot
      EQ5.forEach(([n, ix], k) => { const gi = ix[1], live = Math.abs((f.p[gi] ?? .5) - .5) > .003, b = btn(esc(n) + (live ? '<i></i>' : ''), () => { UI.eqBand = k; renderView(); }, 'tk' + (k === cur ? ' on' : '')); b.setAttribute('aria-label', n + ' band'); bk.append(b); });
      dev.append(bk); }
    if (isPx()) panel.append(pxFxPlate(c, s, f, fh, dev, g, eq5On(f) ? [3, 2] : null)); else panel.append(fh, dev);
    if (c < G0 && P.pads[c].frz) panel.append(h('p', 'note', 'Frozen: changing effects unfreezes it.'));
  } else {
    panel.append(h('div', 'sec', 'Add a device to insert ' + (s + 1)));
    // one device per line, grouped, like every other menu: colour dot (the device's faceplate), name, and its modes or what it does
    const add = t => { pushUndo('chan:' + c); const nf = newFx(t); if (t === FX_TYPES.DUCK) { const kick = P.pads.findIndex(p => p.sample === 'b:dkick' || p.sample === 'b:kick'); if (kick >= 0 && kick !== c) nf.trig = [kick]; }
      C.fx.push(nf); UI.fxSlot = C.fx.length - 1; fxChanged(c); };
    const ABOUT = { Hyper: 'detuned voices for huge, wide sounds', Tame: 'finds the frequencies ringing out and dips just those', Air: 'brightness that lifts quiet detail more than loud peaks', Multiband: 'three bands, each pushed down above and lifted below: gentle glue to over-the-top', Autopan: 'moves the sound left and right', 'Shaper': 'a drawn shape on the volume: gate, pump, tremolo', Vinyl: 'crackle, wear and the turntable stop', 'Step FX': 'paint stutters, reverses and tape stops on a grid', Grin: 'one knob for the whole build-up', Ducker: 'ducks this channel when a pad plays or a sound gets loud', Utility: 'gain, pan, width, bass mono', Transient: 'more or less attack and sustain', Gate: 'cuts the sound below a threshold', Disperser: 'smears a band in time: zaps and thicker hits', Inflate: 'louder and denser, without squashing', Resonator: 'tuned strings that ring in the song\'s key', 'Frequency shift': 'moves every frequency by the same Hz: metallic, detuned', 'Ring mod': 'the sound times a tone: bells, robots, clangs', Imager: 'stereo width in four bands, mono-safe', 'De-esser': 'tames harsh s and t sounds' };
    const GROUPS = [['Tone', ['EQ', 'Air', 'Filter', 'Saturation', 'Distortion', 'Clipper', 'Bitcrush', 'Tape', 'Vinyl']], ['Dynamics', ['Compressor', 'Limiter', 'Multiband', 'Inflate', 'Transient', 'Gate', 'De-esser', 'Tame', 'Ducker']], ['Pitch and colour', ['Pitch', 'Frequency shift', 'Ring mod', 'Resonator']], ['Rhythm and build-ups', ['Step FX', 'Shaper', 'Autopan', 'Grin']], ['Space and movement', ['Delay', 'Reverb', 'Chorus', 'Hyper', 'Phaser', 'Disperser']], ['Stereo and utility', ['Imager', 'Utility']]];
    const seen = new Set();
    for (const [title, names] of GROUPS.concat([['More', FX_DEFS.filter(d => !d.legacy).map(d => d.name)]])) { const l = h('div', 'list');
      for (const n of names) { const t = FX_DEFS.findIndex(d => d.name === n); if (t < 0 || seen.has(t)) continue; seen.add(t); const d = FX_DEFS[t], full = t === FX_TYPES.DUCK && duckerCount() >= MAX_DUCKERS, lk = fxLook(t, 0);
        const li = h('div', 'li fxli' + (full ? ' off' : '')); li.innerHTML = `<span class="sdot" style="background:${lk.ring}"></span><div class="lt"><b>${esc(d.name)}</b><span>${esc(full ? 'all 8 duckers in use' : d.modes.length > 1 ? d.modes.map(m => m.n).join(' · ') : ABOUT[d.name] || '')}</span></div>`;
        if (!full) li.onclick = () => add(t); l.append(li); }
      if (l.children.length) panel.append(h('div', 'sec', title), l); }
    panel.append('');
  }
  w.append(head, slots, panel); V.append(w);
}
function openTriggers(c, s) {
  const f = P.chans[c].fx[s]; let bank = Math.floor((f.trig[0] ?? 0) / 16);
  openSheet('Duck on notes from', card => { const top = h('div', 'row'), grid = h('div', 'tgrid'); grid.style.marginTop = '10px';
    const draw = () => { top.innerHTML = ''; top.append(seg(['A', 'B', 'C', 'D'], bank, i => { bank = i; draw(); })); grid.innerHTML = '';
      for (const i of padOrder(16)) { const pi = bank * 16 + i, p = P.pads[pi], b = btn(esc(p.name || padLabel(pi)), () => { pushUndo('chan:' + c); const k = f.trig.indexOf(pi); if (k >= 0) f.trig.splice(k, 1); else f.trig.push(pi); syncChan(c); markDirty(); draw(); }, f.trig.includes(pi) ? 'on' : ''); grid.append(b); } };
    draw(); card.append(top, grid); });
}
function openKeyPicker(c, s) {
  const f = P.chans[c].fx[s];
  const gate = f.type === FX_TYPES.GATE;
  openSheet(gate ? 'Gate opens when this gets loud' : 'Duck when this gets loud', card => { const list = h('div', 'list');
    const add = (k, title, sub) => { const li = h('div', 'li' + ((f.key ?? null) === k ? ' on' : '')); li.innerHTML = `<div class="lt"><b>${esc(title)}</b><span>${esc(sub)}</span></div>`;
      li.onclick = () => { pushUndo('chan:' + c); f.key = k; syncChan(c); markDirty(); closeSheet(); }; list.append(li); };
    add(null, gate ? 'Itself' : 'None', gate ? 'the gate listens to its own channel' : 'the ducker does nothing in audio mode');
    for (let k = 0; k < NCHANS; k++) { if (k === c) continue; if (k < G0 && !padUsed(P.pads[k])) continue; if (k >= G0 && k < R0 && !chanUsed(k) && !P.chans[k].fx.length) continue;
      add(k, chanLabel(k) + ' · ' + chanName(k), k < G0 ? 'pad' : chanKind(k)); }
    card.append(list); });
}

function openSoundTools(pi) {
  const pad = P.pads[pi];
  openSheet(padLabel(pi) + ' tools', card => {
    // sound in (load, pick, bounce), then its edits, then the pad's colour; clearing it comes last
    const g = h('div', 'g2');
    g.append(btn('Load files… <span class="lsub">from Files or Photos</span>', () => { closeSheet(); pickAudio(pi); }), btn('Library… <span class="lsub">built-in and your sounds</span>', () => { closeSheet(); openLibrary(); }), btn('Bounce scene here <span class="lsub">the scene as one sound</span>', () => { closeSheet(); bounceScene(); }));
    card.append(h('div', 'sec', 'Sound'), g);
    if (pad.sample && pad.src !== 'drum' && pad.src !== 'synth') {   // edits: settings on the pad, the sample itself never changes
      card.append(h('div', 'sec', 'Edits'));
      const e = h('div', 'kgrid'), redraw = () => drawDisp(), secs = v => v < .0005 ? 'Off' : v < 1 ? Math.round(v * 1000) + ' ms' : v.toFixed(2) + ' s', pc = v => (v * 100).toFixed(1) + '%';
      e.append(padParam(pi, 'gain', { label: 'Gain', min: -24, max: 24, step: .1, coarse: .5, big: 3, def: 0, bipolar: true, fmt: v => (v > 0 ? '+' : '') + v.toFixed(1) + ' dB' }),
        selEl('Normalise', ['Off', 'On'], () => pad.norm ? 1 : 0, k => { pushUndo('pad:' + pi); touchPad(pi); pad.norm = !!k; syncPad(pi); markDirty(); hint(pad.norm ? `Normalised: ${(20 * Math.log10(pad.ng)).toFixed(1)} dB to reach -1 dBFS` : 'Normalise off'); }),
        padParam(pi, 'fin', { label: 'Fade in', min: 0, max: 2, step: .001, coarse: .01, big: .1, def: 0, fmt: secs }), padParam(pi, 'fout', { label: 'Fade out', min: 0, max: 2, step: .001, coarse: .01, big: .1, def: 0, fmt: secs }),
        padParam(pi, 'silA', { label: 'Silence from', step: .001, coarse: .01, big: .05, def: 0, fmt: pc }), padParam(pi, 'silB', { label: 'Silence to', step: .001, coarse: .01, big: .05, def: 0, fmt: v => v <= pad.silA ? 'Off' : pc(v) }));
      const re = h('div', 'g2'); re.append(btn('Reset edits', () => { pushUndo('pad:' + pi); touchPad(pi); Object.assign(pad, { gain: 0, norm: false, ng: 1, fin: 0, fout: 0, silA: 0, silB: 0, start: 0, end: 1 }); syncPad(pi); markDirty(); closeSheet(); renderView(); hint('Edits reset'); }));
      card.append(e, h('p', 'note', 'Start and End crop it. Nothing here changes the sample: switch any of it off and the original is back.'), re); }
    card.append(h('div', 'sec', 'Pad colour'));
    const t = h('div', 'tgrid pcols'); PAD_COLORS.forEach((c, i) => { const b = btn(`<span style="display:block;height:6px;border-radius:1px;background:${c};box-shadow:0 0 6px ${c}"></span>`, () => { pushUndo('pad:' + pi); pad.color = i; pad.cman = true; markDirty(); closeSheet(); }, pad.color === i ? 'on' : ''); b.setAttribute('aria-label', 'Color ' + (i + 1)); t.append(b); });
    const cl = h('div', 'g2'); cl.append(confirmBtn('Clear pad', 'Tap again to clear', () => { pushUndo('pad:' + pi); touchPad(pi); pad.sample = null; syncPad(pi); markDirty(); closeSheet(); }));
    card.append(t, h('div', 'sec', 'Pad'), cl);
  });
}

/* ----- Shaper shapes and Step FX patterns ----- */
// a filter's LFO shape: drawn here like the Shaper's (it moves the cutoff by LFO depth, at LFO rate or in time with LFO sync)
function openFilterLfo(c, s) { const f = P.chans[c].fx[s]; if (!f) return;
  openSheet('Filter LFO', card => { if (!f.lfo || !f.lfo.length) f.lfo = FX_LFO_SHAPES.Sine.map(q => Object.assign({ c: 0 }, q));
    const box = h('div', 'scr fxvis'), cv = h('canvas', 'navc'); box.style.cssText = 'position:relative;height:170px'; cv.style.cssText = 'position:absolute;inset:0;width:100%;height:100%;touch-action:none'; box.append(cv); cv._redraw = () => draw();
    const draw = () => { if (!cv.isConnected) return; const { g, W, H } = prepCanvas(cv), pts = f.lfo, tb = tfLfoTable(pts), X = u => 8 + u * (W - 16), Y = v => 10 + (1 - v) * (H - 26);
      g.fillStyle = COL.bg; g.fillRect(0, 0, W, H); g.fillStyle = COL.line; for (let k = 1; k < 4; k++) g.fillRect(Math.round(X(k / 4)), 4, 1, H - 12); g.fillRect(8, Math.round(Y(.5)), W - 16, 1);
      g.beginPath(); for (let i = 0; i <= 256; i++) { const x = X(i / 256), y = Y((tb[i % 256] + 1) / 2); i ? g.lineTo(x, y) : g.moveTo(x, y); } g.strokeStyle = COL.accent; g.lineWidth = 2; g.stroke();
      pts.forEach((q, i) => { g.beginPath(); g.arc(X(q.x), Y(q.y), i === LFOED.sel ? 5 : 3.5, 0, 7); g.fillStyle = i === LFOED.sel ? COL.ink : COL.mute; g.fill(); });
      vText(g, 'up', 10, 14, COL.mute, 'left', 9.5); vText(g, 'down', 10, H - 22, COL.mute, 'left', 9.5); };
    cv._ctl = lfoCtl; cv._draw = draw; cv.setAttribute('aria-label', 'LFO shape');
    bindLfo(cv, { pts: () => f.lfo, changed: () => { syncChan(c); markDirty(); draw(); }, draw, undo: () => pushUndo('chan:' + c), snap: x => Math.round(x * 32) / 32 });
    const l = h('div', 'list'); for (const n in FX_LFO_SHAPES) { const li = h('div', 'li'); li.innerHTML = `<div class="lt"><b>${esc(n)}</b></div>`; li.onclick = () => { pushUndo('chan:' + c); f.lfo = FX_LFO_SHAPES[n].map(q => Object.assign({ c: 0 }, q)); LFOED.sel = 0; syncChan(c); markDirty(); draw(); }; l.append(li); }
    card.append(box, h('div', 'sec', 'Shapes'), l); requestAnimationFrame(draw); }); }
function openFxShapes(c, s) { const f = P.chans[c].fx[s];
  openSheet('Shaper shape', card => { const l = h('div', 'list');
    for (const n in FX_LFO_SHAPES) { const li = h('div', 'li'); li.innerHTML = `<div class="lt"><b>${esc(n)}</b></div>`; li.onclick = () => { pushUndo('chan:' + c); f.lfo = FX_LFO_SHAPES[n].map(q => Object.assign({ c: 0 }, q)); LFOED.sel = 0; syncChan(c); markDirty(); closeSheet(); }; l.append(li); }
    card.append(l); }); }
const STEP_PATTERNS = { Clear: Array(16).fill(0), 'Stutter end': [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 2, 2, 2, 2], 'Tape stop end': [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 6, 6, 6, 6],
  'Gate 8ths': [0, 0, 1, 1, 0, 0, 1, 1, 0, 0, 1, 1, 0, 0, 1, 1], 'Reverse fill': [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 3, 3, 3, 3], 'Half-time drop': [0, 0, 0, 0, 0, 0, 0, 0, 4, 4, 4, 4, 4, 4, 4, 4],
  'Filter sweep': [0, 0, 0, 0, 0, 0, 0, 0, 5, 5, 5, 5, 5, 5, 5, 5], 'Jungle chop': [0, 0, 2, 0, 0, 3, 0, 0, 0, 1, 2, 2, 0, 0, 6, 6] };
function openStepPatterns(c, s) { const f = P.chans[c].fx[s];
  openSheet('Step FX pattern', card => { const l = h('div', 'list');
    for (const n in STEP_PATTERNS) { const li = h('div', 'li'); li.innerHTML = `<div class="lt"><b>${esc(n)}</b></div>`; li.onclick = () => { pushUndo('chan:' + c); f.steps = STEP_PATTERNS[n].slice(); syncChan(c); markDirty(); closeSheet(); }; l.append(li); }
    card.append(l); }); }
// the action palette: one key per action, coloured like its steps on the screen
function stepPalette(c, s) { const row = h('div', 'keys stepPal'); if (UI.stepTool == null) UI.stepTool = 2;
  STEP_ACTS.forEach(([n, col], k) => { if (k === 0) return; const b = btn(`<i style="background:${col}"></i>${esc(n === 'Tape stop' ? 'Stop' : n)}`, () => { UI.stepTool = k; renderView(); }, 'key sm' + (UI.stepTool === k ? ' on' : '')); row.append(b); });
  return row; }

/* ---------- pad drawings: each pad shows its sound under the cap (a sample's waveform; a synth's note: its wave inside its amp envelope).
   Drawn once per change (a signature per pad), never per frame, and shown as a still image: a live canvas is a layer of its own, and
   sixteen of them doubled what a pad hit cost to put on screen. Off in Appearance. ---------- */
const PADART = { q: new Set(), raf: 0 };
function padArtSig(p) { if (!p || UI.padArt !== true) return ''; if (p.src === 'audio') { const pi = P.pads.indexOf(p), z = pi >= 0 ? audSongSig(pi) : ''; return z.split('|')[0] ? ['a', pi, z, p.color, document.documentElement.dataset.finish].join('|') : ''; }
  if (!hasSound(p)) return '';
  if (p.src === 'synth') { const pi = P.pads.indexOf(p), r = synRendered(pi); if (!r && pi >= 0) synWant(pi); if (r) return ['r', pi, pdSynSig(pi), p.color, document.documentElement.dataset.finish].join('|');   // its real sound once made; a sketch until then
    const q = p.syn.p || {}; return ['s', p.syn.eng, p.color, q.aa, q.ad, q.as, q.ar, document.documentElement.dataset.finish].join('|'); }
  const s = SAMPLES.get(p.sample); return s ? ['w', p.sample, p.color, p.start, p.end, p.reverse ? 1 : 0, s.frames, document.documentElement.dataset.finish].join('|') : ''; }
function padArtWant(pd, pi) { const p = P.pads[pi], sig = UI.keys ? '' : padArtSig(p); if (pd._art === sig && (!sig || pd.querySelector('.pw'))) return;
  pd._art = sig; pd._pi = pi; let cv = pd.querySelector('.pw'); if (!sig) { if (cv) cv.remove(); return; }
  if (!cv) { cv = h('img', 'pw'); cv.alt = ''; pd.prepend(cv); } PADART.q.add(pd); if (!PADART.raf) PADART.raf = requestAnimationFrame(padArtRun); }
function padArtRun() { PADART.raf = 0; for (const pd of PADART.q) if (pd.isConnected) guarded('padArt', () => padArtDraw(pd)); PADART.q.clear(); }
function padArtDraw(pd) {
  const img = pd.querySelector('.pw'), p = P.pads[pd._pi]; if (!img || !p) return; const dpr = Math.min(3, window.devicePixelRatio || 1), W = Math.round(img.clientWidth), H = Math.round(img.clientHeight); if (W < 8 || H < 8) return;
  const cv = PADART.cv || (PADART.cv = document.createElement('canvas')); cv.width = W * dpr; cv.height = H * dpr; const g = cv.getContext('2d'); padArtPaint(g, p, W, H, dpr); img.src = cv.toDataURL(); }
function padArtPaint(g, p, W, H, dpr) { g.setTransform(dpr, 0, 0, dpr, 0, 0); g.clearRect(0, 0, W, H); const col = PAD_COLORS[p.color], x0 = 2, w = W - 4, mid = H / 2, A = H * .46;
  if (p.src === 'audio') { audSongPaint(g, P.pads.indexOf(p), x0, 0, w, H, col, { fit: 1, alpha: document.documentElement.dataset.finish === 'silver' ? .8 : .55 }); return; }
  const sr = p.src === 'synth' ? synRendered(P.pads.indexOf(p)) : null; if (sr) { g.fillStyle = col; g.globalAlpha = document.documentElement.dataset.finish === 'silver' ? .8 : .55; g.beginPath(); const pk = sr.pk, n = pk.length / 2, cols = Math.max(2, Math.round(w / 1.5));
    for (let c = 0; c < cols; c++) g.lineTo(x0 + w * c / cols, mid - Math.max(.02, pk[Math.floor(c / cols * n) * 2 + 1]) * A); for (let c = cols - 1; c >= 0; c--) g.lineTo(x0 + w * c / cols, mid - Math.min(-.02, pk[Math.floor(c / cols * n) * 2]) * A); g.closePath(); g.fill(); return; }
  if (p.src === 'synth') { const q = p.syn.p || {}, at = q.aa ?? .002, dc = q.ad ?? .4, su = q.as ?? 1, rl = q.ar ?? .25, hold = Math.max(.25, at + dc), len = hold + rl;
    const env = t => t < at ? t / at : t < hold ? 1 - (1 - su) * Math.min(1, (t - at) / Math.max(dc, 1e-3)) : su * Math.max(0, 1 - (t - hold) / Math.max(rl, 1e-3));
    const e = p.syn.eng, cyc = e === 'sub' ? x => Math.sin(2 * Math.PI * x) : e === 'fm' ? x => Math.sin(2 * Math.PI * x + 1.6 * Math.sin(4 * Math.PI * x)) : e === 'wt' ? x => Math.tanh(2.6 * Math.sin(2 * Math.PI * x)) : e === 'analog' ? x => 2 * (x - Math.floor(x + .5)) : x => Math.sin(2 * Math.PI * x) * (.6 + .4 * Math.sin(17 * x));
    const N = e === 'sub' ? 5 : 7; g.strokeStyle = col; g.globalAlpha = document.documentElement.dataset.finish === 'silver' ? 1 : .8; g.lineWidth = 1.2; g.lineJoin = 'round'; g.beginPath();
    for (let i = 0; i <= 400; i++) { const f = i / 400, t = f * len, y = mid - env(t) * cyc((f * N) % 1) * A; i ? g.lineTo(x0 + w * f, y) : g.moveTo(x0, y); } g.stroke(); return; }
  const s = SAMPLES.get(p.sample); if (!s) return; const a = samplePeaks(s, 600), n = 600, i0 = Math.floor((p.start || 0) * n), i1 = Math.max(i0 + 2, Math.floor((p.end == null ? 1 : p.end) * n)), cols = Math.max(2, Math.round(w / 1.5));
  g.fillStyle = col; g.globalAlpha = document.documentElement.dataset.finish === 'silver' ? .8 : .55; g.beginPath(); const at = c => { let k = i0 + Math.floor(c / cols * (i1 - i0)); if (p.reverse) k = i1 - 1 - (k - i0); return k; };
  for (let c = 0; c < cols; c++) { const k = at(c); g.lineTo(x0 + w * c / cols, mid - Math.max(.02, a[k * 2 + 1]) * A); }
  for (let c = cols - 1; c >= 0; c--) { const k = at(c); g.lineTo(x0 + w * c / cols, mid - Math.min(-.02, a[k * 2]) * A); } g.closePath(); g.fill();
}

// an insert key's name: the mode if it has one, else the effect's short name; on a narrow key, the short name, then four letters
const FX_TINY = { Chorus: 'Chor', Filter: 'Filt', Delay: 'Dly', Crush: 'Crsh', Trans: 'Trns', Phase: 'Phas', Limit: 'Lim', Multi: 'MB', Steps: 'Stps', Vinyl: 'Vnyl', Shape: 'Shpe', Pitch: 'Ptch', Shift: 'Shft', Image: 'Img', 'De-ess': 'DeEs', Hyper: 'Hypr' };
function fxSlotName(f, md) { const sh = FX_DEFS[f.type].short, tiny = FX_TINY[sh] || sh, first = md || sh, alts = [sh, tiny].filter((x, i, a) => x !== first && a.indexOf(x) === i);
  return '<span class="fxn"' + (alts[0] ? ' data-alt="' + esc(alts[0]) + '"' : '') + (alts[1] ? ' data-alt2="' + esc(alts[1]) + '"' : '') + '>' + esc(first) + '</span>'; }
