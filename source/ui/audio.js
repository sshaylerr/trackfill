/* ---------- Audio tracks: a pad whose sound is recordings laid along the song ----------
   A clip sits in the scene it starts in (copying or moving that scene takes it along) at a tick, and plays its stretch of the recording
   in seconds, running on across later scenes when it's long. Keys on an audio pad opens its editor: the timeline you know, laid along the
   whole song. Scenes across the top (tap one to jump there), each bank's notes as a row underneath so you can see what a word lands on,
   then the clips, on the same grid. Drag a clip to move it, its edges to trim; Split and Delete on the toolbar, the rest in Edit and on
   the Sound page (gain, fades, reverse, stretch). Nothing changes the recording itself. */
const AED = { sx: 0, zoom: 0, sel: null, cur: 0, cv: null, W: 0, H: 0, dpr: 1, drag: null, raf: 0, fitFor: null, follow: true };
const AUD_MAX_SEC = 600;   // recordings per project (all audio tracks together): ten minutes
const isAudioPad = pi => P.pads[pi] && P.pads[pi].src === 'audio';
const audOrder = () => { const o = tfSongOrder(P); return o.length ? o : [{ scene: UI.scene, reps: 1 }]; };
const audSceneSec = si => tfSceneSamples(P, si, 48000) / 48000, audTickSec = (si, t) => tfTickSamples(P, si, t, 48000) / 48000;
const audLen = c => tfClipLen(P, c);
function audLayout() { const out = []; let acc = 0; for (const o of audOrder()) { const L = audSceneSec(o.scene); out.push({ scene: o.scene, reps: o.reps, at: acc, len: L, end: acc + L * o.reps }); acc += L * o.reps; } return out; }
function audSceneAt(si, lay = audLayout()) { const e = lay.find(x => x.scene === si); return e ? e.at : null; }
// a moment of the song (s) → the scene it's in and the tick there (first time round)
function audPosOf(sec, lay = audLayout()) { if (!lay.length) return { scene: UI.scene, tick: 0 }; let e = lay.find(x => sec < x.at + x.len) || lay[lay.length - 1]; if (sec < 0) e = lay[0];
  const off = clamp(sec - e.at, 0, e.len - 1e-6), len = P.scenes[e.scene].bars * BAR; let lo = 0, hi = len; for (let k = 0; k < 30; k++) { const m = (lo + hi) / 2; if (audTickSec(e.scene, m) < off) lo = m; else hi = m; }
  return { scene: e.scene, tick: clamp(lo, 0, len - 1e-3) }; }
const audClipSec = (si, c, lay) => { const a = audSceneAt(si, lay); return a == null ? null : a + audTickSec(si, c.t); };
function audClips(pi, lay = audLayout()) { const out = []; P.scenes.forEach((sc, si) => (sc.clips && sc.clips[pi] || []).forEach((c, i) => { const at = audClipSec(si, c, lay); if (at != null) out.push({ si, i, c, at }); })); return out.sort((a, b) => a.at - b.at); }
function audUsedSec() { const seen = new Set(); let n = 0; for (const sc of P.scenes) for (const k in sc.clips || {}) for (const c of sc.clips[k]) if (!seen.has(c.s)) { seen.add(c.s); const s = SAMPLES.get(c.s); if (s) n += s.frames / s.sr; } return n; }
function audSyncAll() { P.scenes.forEach((_, i) => syncScene(i)); audStretchSoon(); }
// waveform peaks of a recording: 100 columns a second, worked out once
const AUD_PK = new Map();
function audPeaks(id) { let p = AUD_PK.get(id); if (p) return p; const s = SAMPLES.get(id); if (!s) return null; const per = Math.max(1, Math.round(s.sr / 100)), n = Math.ceil(s.frames / per), d = s.data, ch = s.ch; p = new Uint8Array(n);
  for (let k = 0; k < n; k++) { let m = 0; const a = k * per, b = Math.min(s.frames, a + per); for (let i = a; i < b; i += 2) { const v = Math.abs(d[i * ch]); if (v > m) m = v; } p[k] = Math.min(255, m >> 7); } AUD_PK.set(id, p); return p; }
// the clip being worked on: picked in the editor, or the first one in this scene (then in the song) when nothing is
function audSelInfo(pi = UI.pad) { let s = AED.sel; if (s) { const L = (P.scenes[s.si].clips || {})[pi] || [], i = L.indexOf(s.c); if (i >= 0) return { si: s.si, i, c: s.c, L }; }
  const all = audClips(pi), x = all.find(q => q.si === UI.scene) || all[0]; if (!x) return null; AED.sel = { si: x.si, c: x.c }; const L = P.scenes[x.si].clips[pi]; return { si: x.si, i: L.indexOf(x.c), c: x.c, L }; }
function audPut(si, c, pi = UI.pad) { const B = P.scenes[si]; B.clips = B.clips || {}; (B.clips[pi] = B.clips[pi] || []).push(c); }
function audMove(c, fromSi, toSi, tick) { if (fromSi !== toSi) { const A = P.scenes[fromSi].clips[UI.pad]; A.splice(A.indexOf(c), 1); if (!A.length) delete P.scenes[fromSi].clips[UI.pad]; audPut(toSi, c); } c.t = tick; }
/* ----- bringing recordings in ----- */
function makeAudioPad(pi) { pushUndo('pad:' + pi); touchPad(pi); Object.assign(P.pads[pi], { src: 'audio', sample: null, syn: null, drum: null, name: P.pads[pi].name || 'Audio', mode: 'one' }); syncPad(pi); markDirty(); }
function audImport(pi) { const inp = document.createElement('input'); inp.type = 'file'; inp.accept = AUDIO_ACCEPT; inp.onchange = () => audImportFile(pi, inp.files && inp.files[0]); inp.click(); }
async function audImportFile(pi, f) {
  if (!f) return; ensureAudio(); toast('Reading ' + tfName(f.name, 30) + '…'); let buf;
  try { const ab = await f.arrayBuffer(); buf = await new Promise((res, rej) => { const p = ctx.decodeAudioData(ab, res, rej); if (p && p.then) p.then(res, rej); }); } catch (e) { toast('That file isn\'t audio this browser can play'); return; }
  const left = AUD_MAX_SEC - audUsedSec(); if (left < 1) { alertNote(`Audio tracks hold ${AUD_MAX_SEC / 60} minutes of recordings per project, and that's used up`); return; }
  const secs = Math.min(buf.duration, left), chans = []; for (let c = 0; c < Math.min(2, buf.numberOfChannels); c++) chans.push(buf.getChannelData(c));
  const id = addUserSample(f.name.replace(/\.[^.]+$/, ''), buf.sampleRate, chans.length, interleave(chans, Math.floor(secs * buf.sampleRate)), { aud: 1 });
  const pos = audPosOf(AED.cur); pushUndo('all'); const c = { s: id, t: pos.tick, so: 0, d: secs, g: 0, fi: 0, fo: 0, rev: false, wm: 'off', bpm: 0 }; audPut(pos.scene, c, pi);
  AED.sel = { si: pos.scene, c }; syncScene(pos.scene); ensureSample(id); markDirty(); renderAll();
  toast(`${tfName(f.name, 30)} · ${secs.toFixed(1)} s, from scene ${pos.scene + 1}` + (secs < buf.duration - .05 ? ` (cut to fit the ${AUD_MAX_SEC / 60}-minute budget)` : '')); }
/* ----- stretch: Clean renders made in the background (the engine repitches until one is ready) ----- */
const AUDX = { pend: new Set(), t: 0 };
function audStretchSoon() { clearTimeout(AUDX.t); AUDX.t = setTimeout(audStretchAll, 300); }
async function audStretchAll() { const want = new Map(); let held = 0;
  for (const sc of P.scenes) for (const k in sc.clips || {}) for (const c of sc.clips[k]) { const key = tfClipKey(P, c); if (key && !want.has(key)) want.set(key, c); }
  for (const k of [...SAMPLES.keys()]) if (k.startsWith('x:c:') && !want.has(k) && !AUDX.pend.has(k)) { SAMPLES.delete(k); send({ t: 'sampleDel', key: k }); ENG.sent.delete(k); }   // renders nothing uses go first
  const made = () => { let n = 0; for (const [k, x] of SAMPLES) if (k.startsWith('x:c:')) n += x.frames / x.sr; return n; };   // Clean renders have a budget of their own: the same ten minutes
  for (const [key, c] of want) { if (SAMPLES.has(key) || AUDX.pend.has(key)) continue; const s = SAMPLES.get(c.s); if (!s) continue; if (made() + tfClipLen(P, c) > AUD_MAX_SEC) { held++; continue; }
    AUDX.pend.add(key); stretchBusy(1);
    try { const a = Math.floor(c.so * s.sr), n = Math.max(1, Math.min(s.frames - a, Math.round(c.d * s.sr))), sub = { sr: s.sr, ch: s.ch, frames: n, data: s.data.subarray(a * s.ch, (a + n) * s.ch) };
      const r = await cleanStretch(sub, 1 / tfClipRate(P, c), 0); SAMPLES.set(key, { id: key, name: s.name + ' · stretched', sr: r.sr, ch: 2, frames: r.L.length, data: interleave([r.L, r.R], r.L.length), x: true }); ensureSample(key); }
    catch (e) { toast('Stretch could not render (those clips repitch): ' + (e.message || e)); break; } finally { AUDX.pend.delete(key); stretchBusy(-1); } }   // one message; the rest wait for the next change
  if (held && !AUDX.told) { AUDX.told = true; toast(`Clean stretch covers ${AUD_MAX_SEC / 60} minutes of clips; ${held === 1 ? 'one more repitches' : held + ' more repitch'} instead`); } }
/* ----- clip edits (toolbar, Edit sheet, Sound page and d-pad share these) ----- */
function audSplit() { const x = audSelInfo(); if (!x) { toast('Import a recording first'); return; } const lay = audLayout(), at = audClipSec(x.si, x.c, lay), L = audLen(x.c), cut = AED.cur - at;
  if (cut <= .01 || cut >= L - .01) { toast('Put the cursor inside the clip: tap where to cut'); return; }
  pushUndo('all'); const r = tfClipRate(P, x.c), srcCut = cut * r, b = Object.assign({}, x.c, { fi: 0 }), pos = audPosOf(AED.cur, lay);
  if (x.c.rev) { b.d = x.c.d - srcCut; x.c.so += x.c.d - srcCut; x.c.d = srcCut; } else { b.so = x.c.so + srcCut; b.d = x.c.d - srcCut; x.c.d = srcCut; } x.c.fo = 0;
  b.t = pos.tick; audPut(pos.scene, b); AED.sel = { si: pos.scene, c: b }; audSyncAll(); markDirty(); audRedraw(); hint('Split'); }
function audDelete() { const x = audSelInfo(); if (!x || !AED.sel) { toast('Tap a clip first'); return; } pushUndo('all'); x.L.splice(x.i, 1); if (!x.L.length) delete P.scenes[x.si].clips[UI.pad]; AED.sel = null; syncScene(x.si); markDirty(); audRedraw(); }
function audDuplicate() { const x = audSelInfo(); if (!x) return; pushUndo('all'); const lay = audLayout(), pos = audPosOf(audClipSec(x.si, x.c, lay) + audLen(x.c), lay), n = Object.assign({}, x.c, { t: pos.tick });
  audPut(pos.scene, n); AED.sel = { si: pos.scene, c: n }; AED.cur = audClipSec(pos.scene, n, lay); audSyncAll(); markDirty(); audRedraw(); hint('Duplicated after it'); }
function audSet(k, v) { const x = audSelInfo(); if (!x) return; x.c[k] = v; syncScene(x.si); if (k === 'wm' || k === 'bpm' || k === 'so' || k === 'd') audStretchSoon(); markDirty(); audRedraw(); }
function audCopy() { const x = audSelInfo(); if (!x) { toast('Tap a clip first'); return; } setClip('clip', (SAMPLES.get(x.c.s) || {}).name || 'Clip', x.c); }
function audPaste() { if (!clipIs('clip')) return; pushUndo('all'); const pos = audPosOf(AED.cur), c = Object.assign(clone(CLIP.data), { t: pos.tick }); audPut(pos.scene, c); AED.sel = { si: pos.scene, c }; audSyncAll(); markDirty(); audRedraw(); hint('Pasted at the cursor'); }
// the clip as its own sound on the next empty pad, to chop or play
function audToPad() { const x = audSelInfo(); if (!x) return; const s = SAMPLES.get(x.c.s); if (!s) return; const to = P.pads.findIndex((p, i) => i !== UI.pad && !hasSound(p) && p.src !== 'audio'); if (to < 0) { toast('No empty pad left'); return; }
  const a = Math.floor(x.c.so * s.sr), n = Math.max(1, Math.min(s.frames - a, Math.round(x.c.d * s.sr))), data = s.data.slice(a * s.ch, (a + n) * s.ch); if (x.c.rev) for (let i = 0, j = n - 1; i < j; i++, j--) for (let k = 0; k < s.ch; k++) { const t = data[i * s.ch + k]; data[i * s.ch + k] = data[j * s.ch + k]; data[j * s.ch + k] = t; }
  const id = addUserSample(s.name.slice(0, 18) + ' clip', s.sr, s.ch, data); pushUndo('all'); touchPad(to); Object.assign(P.pads[to], { src: 'sample', sample: id, name: s.name.slice(0, 12), start: 0, end: 1, reverse: false, frz: null }); syncPad(to); markDirty(); toast(`On ${padLabel(to)}: ready to chop or play`); }
function audRedraw() { audDraw(); if (UI.view === 'sound' && typeof drawDisp === 'function') drawDisp(); }
/* ----- the editor ----- */
const AUD_SB = 18;   // the scene band (px); each bank's row takes a share of what's left: audBR()
const audBR = () => clamp(Math.floor((AED.H - RULER_H - AUD_SB) * .4 / 4), 12, 30);
function renderAudioEd(V, w, sd, row, bar) {   // the Timeline's shell (deck, tabs, snap, lane) comes from renderSeq; this adds the editor and its keys
  const zo = btn('−', () => audZoom(1 / 1.5), 'key lamp sq'), zi = btn('+', () => audZoom(1.5), 'key lamp sq'); zo.setAttribute('aria-label', 'Zoom out'); zi.setAttribute('aria-label', 'Zoom in');
  let held = false, t = 0; const fb = btn('Follow', () => { if (held) { held = false; return; } AED.follow = !AED.follow; fb.classList.toggle('on', AED.follow); if (AED.follow) { audFollow(true); audDraw(); } }, 'key lamp follow' + (AED.follow ? ' on' : '')); fb.setAttribute('aria-label', 'Follow playhead');   // hold: look at the playhead once
  fb.addEventListener('pointerdown', () => { held = false; clearTimeout(t); t = setTimeout(() => { held = true; haptic(); const ph = audPlaySec(audLayout()); if (ph != null) { AED.sx = ph - (AED.W - LABEL_W) / 3 / AED.zoom; audClampX(); audDraw(); } }, 450); }); for (const ev of ['pointerup', 'pointercancel', 'pointerleave']) fb.addEventListener(ev, () => clearTimeout(t));
  const sp = btn('Split', audSplit, 'key lamp'); sp.setAttribute('aria-label', 'Split at the cursor'); const del = btn('Delete', audDelete, 'key lamp warn'); del.setAttribute('aria-label', 'Delete clip');
  bar.append(zo, zi, fb, sp, del);
  const wrap = h('div', 'tlwrap'), cv = h('canvas', 'navc'); cv.setAttribute('aria-label', 'Audio editor'); cv._ctl = audCtl; cv._draw = audDraw; wrap.append(cv);
  if (isPx()) sd.append(row, wrap); else sd.append($('#deck'), row, wrap); w.append(sd, bar); V.append(w); if (!isPx()) $('#deck').classList.add('inl');
  AED.cv = cv; audBind(cv); requestAnimationFrame(() => { audSize(); if (AED.fitFor !== UI.scene || !AED.zoom) audFitScene(UI.scene); audDraw(); }); }
function audSize() { const cv = AED.cv; if (!cv || !cv.isConnected) return; const r = innerBox(cv.parentNode); AED.dpr = Math.min(3, devicePixelRatio || 1); AED.W = r.width; AED.H = r.height; cv.width = Math.round(r.width * AED.dpr); cv.height = Math.round(r.height * AED.dpr); cv.style.width = r.width + 'px'; cv.style.height = r.height + 'px'; }
// the view: one scene across the width (as on the timeline), zoom out toward the whole song
function audFitScene(si) { const lay = audLayout(), e = lay.find(x => x.scene === si) || lay[0], vw = Math.max(40, AED.W - LABEL_W); AED.fitFor = si;
  if (!e) { AED.zoom = vw / 8; AED.sx = 0; return; } AED.zoom = vw / Math.max(.5, e.len * 1.02); AED.sx = e.at - e.len * .01; if (AED.cur < e.at || AED.cur > e.at + e.len * e.reps) AED.cur = e.at; }
function audSongLen() { const lay = audLayout(), end = lay.length ? lay[lay.length - 1].end : 8; let m = end; for (const x of audClips(UI.pad, lay)) m = Math.max(m, x.at + audLen(x.c)); return m; }
function audZoom(f, cx) { const vw = AED.W - LABEL_W, x = cx == null ? vw / 2 : cx - LABEL_W, s = AED.sx + x / AED.zoom; AED.zoom = clamp(AED.zoom * f, Math.max(1, vw / (audSongLen() * 1.05)), 4000); AED.sx = s - x / AED.zoom; audClampX(); audDraw(); }
function audClampX() { const vw = AED.W - LABEL_W; AED.sx = clamp(AED.sx, -vw * .02 / AED.zoom, Math.max(0, audSongLen() - vw * .9 / AED.zoom)); }
const audX = s => LABEL_W + (s - AED.sx) * AED.zoom, audS = x => AED.sx + (x - LABEL_W) / AED.zoom;
const audLane = () => { const y0 = RULER_H + AUD_SB + audBR() * 4 + 6; return { y0, y1: AED.H - 4 }; };
// drawn in two layers: everything but the playhead goes to a canvas kept aside, so while the song plays a frame is that picture plus one line
function audDraw(head) {
  const cv = AED.cv; if (!cv || !cv.isConnected || !AED.W) return; const W = AED.W, H = AED.H, key = AED.sx + ':' + AED.zoom + ':' + cv.width + ':' + cv.height;
  if (!head || AED.key !== key || !AED.off) { const o = AED.off = AED.off || document.createElement('canvas'); if (o.width !== cv.width || o.height !== cv.height) { o.width = cv.width; o.height = cv.height; } audDrawAll(o.getContext('2d')); AED.key = key; }
  const g = cv.getContext('2d'); g.setTransform(1, 0, 0, 1, 0, 0); g.drawImage(AED.off, 0, 0); g.setTransform(AED.dpr, 0, 0, AED.dpr, 0, 0);
  const ph = audPlaySec(audLayout()), px = ph == null ? -1 : Math.round(audX(ph)); if (px >= LABEL_W && px < W) { g.save(); g.shadowColor = tlA(COL.ink, .6); g.shadowBlur = 6; g.fillStyle = COL.ink; g.fillRect(px - .25, 0, 1.5, H); g.restore(); }
  if (T.playing && !AED.raf) AED.raf = setTimeout(() => { AED.raf = 0; if (UI.view === 'seq' && AED.cv && AED.cv.isConnected) { audFollow(); audDraw(true); } }, 50); }
function audDrawAll(g) {   // drawn as the Timeline is: fine ink grid, the ruler and labels on the screen's own black, solid colour for what's there
  const W = AED.W, H = AED.H, lay = audLayout(), tl = UI.tl; g.setTransform(AED.dpr, 0, 0, AED.dpr, 0, 0);
  g.fillStyle = COL.bg; g.fillRect(0, 0, W, H); const { y0: ly0, y1: ly1 } = audLane(), rowsTop = RULER_H + AUD_SB + 2, BR_ = audBR();
  g.save(); g.beginPath(); g.rect(LABEL_W, 0, W - LABEL_W, H); g.clip();
  for (let b = 1; b < 4; b += 2) { g.fillStyle = tlA(COL.ink, .012); g.fillRect(LABEL_W, rowsTop + b * BR_, W, BR_); }
  for (const e of lay) for (let r = 0; r < e.reps; r++) { const sc = P.scenes[e.scene], a = e.at + r * e.len, x0 = audX(a), x1 = audX(a + e.len); if (x1 < LABEL_W || x0 > W) continue;
    // the grid, as on the timeline: bar lines, beats, then the grid's own steps where there's room
    const ts = AED.zoom * audTickSec(e.scene, 1), step = tl.snap && tl.snap * ts >= 7 ? tl.snap : 24 * ts >= 7 ? 24 : BEAT * ts >= 5 ? BEAT : BAR;
    for (let t = 0; t <= sc.bars * BAR; t += step) { const x = Math.round(audX(a + audTickSec(e.scene, t))) + .5; if (x < LABEL_W || x > W) continue; g.fillStyle = tlA(COL.ink, t === 0 ? .32 : t % BAR === 0 ? .2 : t % BEAT === 0 ? .085 : .035); g.fillRect(x - .5, RULER_H, 1, H - RULER_H); }
    // the scene above, as a slim bar in its colour, then each bank's notes (the scene in miniature)
    const on = e.scene === UI.scene, scol = PAD_COLORS[(sc.color ?? e.scene) % 8], bx = x0 + 2, bw = Math.max(1, x1 - x0 - 4), by = RULER_H + 3, bh = AUD_SB - 6;
    g.fillStyle = tlA(scol, on ? .28 : .14); g.beginPath(); g.roundRect(bx, by, bw, bh, 2); g.fill(); g.fillStyle = tlA(scol, on ? 1 : .55); g.fillRect(bx, by, Math.min(bw, 2), bh);
    g.save(); g.beginPath(); g.rect(x0, RULER_H, Math.max(0, x1 - x0 - 4), AUD_SB); g.clip(); g.fillStyle = on ? COL.ink : COL.mute; g.font = '500 10px ' + FONT_UI; g.textBaseline = 'middle'; g.fillText(`${e.scene + 1} ${sc.name || ''}${e.reps > 1 ? ' · ' + (r + 1) + '/' + e.reps : ''}`, bx + 7, by + bh / 2 + .5); g.restore();
    const lh = Math.max(1, (BR_ - 4) / 16); for (let b = 0; b < 4; b++) { const y = rowsTop + b * BR_;
      for (let k = 0; k < 16; k++) { const pi = b * 16 + k, ns = sc.notes[pi]; if (!ns || !ns.length || pi === UI.pad) continue; g.fillStyle = tlA(PAD_COLORS[P.pads[pi].color], on ? .85 : .5);   // pad 1 at the bottom of its bank's row, as on the pads
        const ry = y + BR_ - 2 - (k + 1) * lh, rh = Math.max(1, lh - .3); let r0 = 0, r1 = -1e9;   // notes closer than a pixel are drawn as one run (zoomed out, a scene is thousands of them)
        for (const n of ns) { const nx = audX(a + audTickSec(e.scene, n.t)), ne = Math.max(nx + 1.5, audX(a + audTickSec(e.scene, n.t + n.len)) - .5); if (nx > W || ne < LABEL_W) continue;
          if (nx < r1 + .25) { if (ne > r1) r1 = ne; } else { if (r1 > r0) g.fillRect(r0, ry, r1 - r0, rh); r0 = nx; r1 = ne; } }
        if (r1 > r0) g.fillRect(r0, ry, r1 - r0, rh); } } }
  g.fillStyle = COL.line; g.fillRect(LABEL_W, ly0 - 4, W, 1);   // the track's own lane starts here
  // the clips: a tinted body, the recording as a solid mirrored wave in the pad's colour, a fine edge (the picked one: a bright one)
  const mid = (ly0 + ly1) / 2, amp = (ly1 - ly0) / 2 - 8, pcol = PAD_COLORS[P.pads[UI.pad].color], clips = audClips(UI.pad, lay);
  for (const x of clips) { const c = x.c, L = audLen(c), r = tfClipRate(P, c), x0 = audX(x.at), x1 = audX(x.at + L); if (x1 < LABEL_W || x0 > W) continue; const sel = AED.sel && AED.sel.c === c, pk = audPeaks(c.s), gain = Math.pow(10, (c.g || 0) / 20);
    g.fillStyle = tlA(pcol, sel ? .14 : .08); g.beginPath(); g.roundRect(x0 + .5, ly0, Math.max(1, x1 - x0 - 1), ly1 - ly0, 3); g.fill();
    g.fillStyle = tlA(pcol, .3); g.fillRect(Math.max(LABEL_W, x0 + 1), Math.round(mid), Math.max(0, Math.min(W, x1 - 1) - Math.max(LABEL_W, x0 + 1)), 1);
    g.fillStyle = pcol; g.globalAlpha = sel ? 1 : .88;
    if (pk) { const a = Math.max(LABEL_W, Math.floor(x0 + 1)), b = Math.min(W, x1 - 1); for (let px = a; px < b; px++) { const tin = (px - x0) / AED.zoom, t0 = c.rev ? c.so + c.d - (tin + 1 / AED.zoom) * r : c.so + tin * r, t1 = t0 + r / AED.zoom; let m = 0; for (let k = Math.max(0, Math.floor(t0 * 100)); k <= Math.floor(t1 * 100) && k < pk.length; k++) if (pk[k] > m) m = pk[k];
      const f = Math.min(1, c.fi > 0 ? tin / c.fi : 1, c.fo > 0 ? (L - tin) / c.fo : 1), hh = Math.max(.5, Math.min(1, m / 255 * gain) * amp * Math.max(0, f)); g.fillRect(px, mid - hh, 1, hh * 2); } }
    g.globalAlpha = 1;
    if (c.fi > 0 || c.fo > 0) { g.strokeStyle = tlA(COL.ink, .35); g.lineWidth = 1; g.beginPath(); if (c.fi > 0) { g.moveTo(x0, ly1 - 2); g.lineTo(audX(x.at + c.fi), ly0 + 2); } if (c.fo > 0) { g.moveTo(audX(x.at + L - c.fo), ly0 + 2); g.lineTo(x1, ly1 - 2); } g.stroke(); }   // fades: a fine line, as a mixer would draw one
    g.strokeStyle = sel ? COL.ink : tlA(pcol, .55); g.lineWidth = sel ? 1.5 : 1; g.beginPath(); g.roundRect(x0 + (sel ? 1 : .5), ly0 + (sel ? .75 : .5), Math.max(1, x1 - x0 - (sel ? 2 : 1)), ly1 - ly0 - (sel ? 1.5 : 1), 3); g.stroke();
    if (sel && x1 - x0 > 36) { g.fillStyle = COL.ink; for (const hx of [x0 + 4, x1 - 6]) g.fillRect(hx, mid - 9, 2, 18); }   // the trim handles
    const s = SAMPLES.get(c.s), name = (s ? s.name : 'Missing recording') + (c.rev ? ' · reversed' : '') + (r !== 1 ? ' · ×' + r.toFixed(2) : ''); g.font = '500 10px ' + FONT_UI; g.textBaseline = 'middle';
    const tx = Math.max(LABEL_W + 4, x0 + 5), tw = Math.min(g.measureText(name).width + 10, x1 - tx - 3); if (tw > 30) { g.fillStyle = 'rgba(0,0,0,.55)'; g.beginPath(); g.roundRect(tx, ly0 + 4, tw, 15, 2); g.fill(); g.save(); g.beginPath(); g.rect(tx, ly0 + 4, tw - 4, 15); g.clip(); g.fillStyle = sel ? COL.ink : COL.mute; g.fillText(name, tx + 5, ly0 + 12); g.restore(); } }
  if (!clips.length) { g.fillStyle = COL.mute; g.font = '500 12px ' + FONT_UI; g.textBaseline = 'middle'; g.textAlign = 'center'; g.fillText('Tap where it should start, then Edit › Import', LABEL_W + (W - LABEL_W) / 2, mid); g.textAlign = 'left'; }
  // the cursor (where Import, Paste and Split work)
  const cx = Math.round(audX(AED.cur)) + .5; g.setLineDash([3, 3]); g.strokeStyle = COL.accent; g.lineWidth = 1; g.beginPath(); g.moveTo(cx, RULER_H); g.lineTo(cx, H); g.stroke(); g.setLineDash([]);
  g.fillStyle = COL.accent; g.beginPath(); g.moveTo(cx - 4, RULER_H); g.lineTo(cx + 4, RULER_H); g.lineTo(cx, RULER_H + 5); g.closePath(); g.fill();
  g.restore();
  // the ruler: every scene's bars, on black
  g.fillStyle = COL.bg; g.fillRect(0, 0, W, RULER_H); g.fillStyle = COL.line; g.fillRect(0, RULER_H - 1, W, 1); g.font = '400 11px ' + FONT_LCD; g.textBaseline = 'middle';
  g.save(); g.beginPath(); g.rect(LABEL_W, 0, W - LABEL_W, RULER_H); g.clip();
  for (const e of lay) for (let r = 0; r < e.reps; r++) { const sc = P.scenes[e.scene], a = e.at + r * e.len, bw = AED.zoom * e.len / sc.bars; for (let bb = 0; bb < sc.bars; bb++) { const x = Math.round(audX(a + audTickSec(e.scene, bb * BAR))); if (x < LABEL_W - 30 || x > W) continue;
    g.fillStyle = COL.line; g.fillRect(x, bb ? RULER_H - 5 : 0, 1, bb ? 5 : RULER_H); if (bw > 18 || bb === 0) { g.fillStyle = bb ? COL.mute : COL.ink; g.fillText(String(bb + 1), x + 4, RULER_H / 2 + 1); } } }
  g.restore();
  // the labels, as on the timeline
  g.fillStyle = COL.bg; g.fillRect(0, RULER_H, LABEL_W, H); g.fillStyle = COL.line; g.fillRect(LABEL_W - 1, 0, 1, H); g.fillRect(0, ly0 - 4, LABEL_W, 1);
  g.font = '400 11px ' + FONT_LCD; g.textBaseline = 'middle'; g.fillStyle = COL.mute; g.fillText('Scene', 6, RULER_H + AUD_SB / 2);
  for (let b = 0; b < 4; b++) g.fillText('Bank ' + BANKS[b], 6, rowsTop + b * BR_ + BR_ / 2);
  g.fillStyle = pcol; g.fillRect(4, mid - 4, 2.5, 8); g.fillStyle = COL.ink; g.fillText(fitText(g, P.pads[UI.pad].name || 'Audio', LABEL_W - 13), 10, mid + .5);
}
function audPlaySec(lay) { const pos = heardPos(); if (!pos) return null; const a = audSceneAt(pos.scene, lay); return a == null ? null : a + audTickSec(pos.scene, pos.tick); }
function audFollow(now) { if (!AED.follow || (!T.playing && !now) || AED.drag) return; const ph = audPlaySec(audLayout()); if (ph == null) return; const x = audX(ph); if (x > AED.W - 16 || x < LABEL_W) { AED.sx = ph - 8 / AED.zoom; audClampX(); } }
// snapping a moment to the grid of the scene it lands in
function audSnap(sec, lay) { if (UI.fine || !UI.tl.snap) return sec; const p = audPosOf(sec, lay), t = Math.round(p.tick / UI.tl.snap) * UI.tl.snap, a = audSceneAt(p.scene, lay); return a + audTickSec(p.scene, Math.min(t, P.scenes[p.scene].bars * BAR - 1e-3)); }
function audBind(cv) { const ptrs = new Map();
  cv.addEventListener('pointerdown', e => { e.preventDefault(); try { cv.setPointerCapture(e.pointerId); } catch (_) {} const r = cv.getBoundingClientRect(), x = e.clientX - r.left, y = e.clientY - r.top; ptrs.set(e.pointerId, { x, y });
    if (ptrs.size === 2) { const [a, b] = [...ptrs.values()]; AED.drag = { kind: 'pinch', d0: Math.abs(a.x - b.x) || 1, z0: AED.zoom, s0: audS((a.x + b.x) / 2) }; return; }
    const lay = audLayout(), { y0 } = audLane();
    if (y >= RULER_H && y < RULER_H + AUD_SB && x > LABEL_W) { AED.drag = { kind: 'scene', x0: x, y0: y, id: e.pointerId, sx0: AED.sx, moved: false }; return; }
    const hit = y >= y0 ? audClips(UI.pad, lay).find(q => x >= audX(q.at) - 6 && x <= audX(q.at + audLen(q.c)) + 6) : null;
    if (hit) { const x0 = audX(hit.at), x1 = audX(hit.at + audLen(hit.c)), edge = x1 - x0 > 36 ? (x - x0 < 14 ? 'l' : x1 - x < 14 ? 'r' : '') : '';
      AED.sel = { si: hit.si, c: hit.c }; AED.drag = { kind: edge ? 'trim' + edge : 'move', x0: x, hit, at0: hit.at, so0: hit.c.so, d0: hit.c.d, pushed: false, id: e.pointerId }; audDraw(); return; }
    AED.drag = { kind: 'pan', x0: x, y0: y, sx0: AED.sx, moved: false, id: e.pointerId }; });
  cv.addEventListener('pointermove', e => { const d = AED.drag; if (!d) return; const r = cv.getBoundingClientRect(), x = e.clientX - r.left, y = e.clientY - r.top; if (ptrs.has(e.pointerId)) ptrs.set(e.pointerId, { x, y });
    if (d.kind === 'pinch') { const [a, b] = [...ptrs.values()]; if (!b) return; AED.zoom = clamp(d.z0 * Math.abs(a.x - b.x) / d.d0, 1, 4000); AED.sx = d.s0 - ((a.x + b.x) / 2 - LABEL_W) / AED.zoom; audClampX(); audDraw(); return; }
    if (e.pointerId !== d.id) return; const ds = (x - d.x0) / AED.zoom;
    if (d.kind === 'pan' || d.kind === 'scene') { if (Math.abs(x - d.x0) > 6) d.moved = true; if (d.moved) { AED.sx = d.sx0 - ds; audClampX(); audDraw(); } return; }
    if (!d.pushed) { if (Math.abs(x - d.x0) < 4) return; pushUndo('all'); d.pushed = true; }
    const lay = audLayout(), c = d.hit.c, rt = tfClipRate(P, c), src = SAMPLES.get(c.s), full = src ? src.frames / src.sr : c.so + c.d;
    if (d.kind === 'move') { const at = audSnap(Math.max(0, d.at0 + ds), lay), p = audPosOf(at, lay); audMove(c, AED.sel.si, p.scene, p.tick); AED.sel = { si: p.scene, c }; AED.cur = at; }
    else if (d.kind === 'triml') { let at = audSnap(d.at0 + ds, lay); at = clamp(at, Math.max(0, d.at0 - (c.rev ? full - d.so0 - d.d0 : d.so0) / rt), d.at0 + d.d0 / rt - .02); const dd = (at - d.at0) * rt, p = audPosOf(at, lay); if (!c.rev) c.so = d.so0 + dd; c.d = d.d0 - dd; audMove(c, AED.sel.si, p.scene, p.tick); AED.sel = { si: p.scene, c }; }
    else if (d.kind === 'trimr') { const end = audSnap(d.at0 + d.d0 / rt + ds, lay), nd = clamp((end - d.at0) * rt, .02, c.rev ? d.so0 + d.d0 : full - c.so); if (c.rev) c.so = d.so0 + d.d0 - nd; c.d = nd; }
    audDraw(); });
  const up = e => { ptrs.delete(e.pointerId); const d = AED.drag; if (!d) return; if (d.kind === 'pinch') { if (!ptrs.size) AED.drag = null; return; } if (e.pointerId !== d.id) return; AED.drag = null; const r = cv.getBoundingClientRect(), x = e.clientX - r.left;
    if (d.kind === 'scene' && !d.moved) { const lay = audLayout(), s = audS(x), e2 = lay.find(q => s >= q.at && s < q.end); if (e2) { if (e2.scene !== UI.scene) selectScene(e2.scene); audFitScene(e2.scene); audDraw(); } return; }   // tap a scene: jump there
    if (d.kind === 'pan' && !d.moved) { AED.cur = Math.max(0, audSnap(audS(x), audLayout())); AED.sel = null; audDraw(); return; }
    if (d.kind === 'pan' || d.kind === 'scene') return;
    if (d.pushed) { audSyncAll(); markDirty(); haptic(); } else AED.cur = audSnap(audS(x), audLayout()); audRedraw(); };
  cv.addEventListener('pointerup', up); cv.addEventListener('pointercancel', up);
  cv.addEventListener('wheel', e => { e.preventDefault(); if (e.ctrlKey || e.metaKey) audZoom(Math.exp(-e.deltaY * .01), e.offsetX); else { AED.sx += (e.deltaX || e.deltaY) / AED.zoom; audClampX(); audDraw(); } }, { passive: false }); }
// the d-pad: ←→ moves the cursor a grid step (holding OK on a clip moves the clip), ↑↓ the clip before or after, OK picks the clip at the cursor
const audCtl = {
  hasSel() { return !!AED.sel; },
  step(sh) { const p = audPosOf(AED.cur), g = UI.fine ? 6 : (UI.tl.snap || 24); return audTickSec(p.scene, g) * (sh ? 4 : 1); },
  hz(d, sh) { const lay = audLayout(), x = AED.sel && audSelInfo(), st = this.step(sh);
    if (x && NAV.held) { if (NAV.selUndo < 0) { pushUndo('all'); NAV.selUndo = UNDO.length - 1; } const at = audSnap(Math.max(0, audClipSec(x.si, x.c, lay) + d * st), lay), p = audPosOf(at, lay); audMove(x.c, x.si, p.scene, p.tick); AED.sel = { si: p.scene, c: x.c }; AED.cur = at; audSyncAll(); markDirty(); }
    else AED.cur = Math.max(0, audSnap(AED.cur + d * st, lay)); audEnsure(); audDraw(); },
  left(sh) { this.hz(-1, sh); }, right(sh) { this.hz(1, sh); },
  vt(d) { const L = audClips(UI.pad); if (!L.length) return; let i = L.findIndex(q => AED.sel && q.c === AED.sel.c); i = i < 0 ? (d > 0 ? 0 : L.length - 1) : clamp(i + d, 0, L.length - 1); AED.sel = { si: L[i].si, c: L[i].c }; AED.cur = L[i].at; audEnsure(); audDraw(); },
  up() { this.vt(-1); }, down() { this.vt(1); },
  ok() { const hit = audClips(UI.pad).find(q => AED.cur >= q.at - .001 && AED.cur <= q.at + audLen(q.c)); AED.sel = hit ? { si: hit.si, c: hit.c } : null; NAV.selUndo = -1; audDraw(); },
  back() { if (!AED.sel) return false; AED.sel = null; audDraw(); return true; },
  del() { audDelete(); },
  info() { const x = AED.sel && audSelInfo(), p = audPosOf(AED.cur); return x ? `${(SAMPLES.get(x.c.s) || {}).name || 'Clip'} · ${audLen(x.c).toFixed(2)} s · hold OK + ←→ moves it · Del removes` : `Scene ${p.scene + 1} ${posStr(p.tick)} · OK picks the clip here · ↑↓ next clip`; },
  heldInfo() { return 'Moving the clip · ←→'; } };
function audEnsure() { const x = audX(AED.cur); if (x < LABEL_W + 12 || x > AED.W - 12) { AED.sx = AED.cur - (AED.W - LABEL_W) / 2 / AED.zoom; audClampX(); } }
/* ----- the Sound page of an audio track: the same shape as a sample's (pages, a screen, eight controls) ----- */
const AUD_PAGES = ['Clip', 'Stretch', 'Mix'];
function renderAudioSound(w, pi, head) {
  UI.audPg = clamp(UI.audPg || 0, 0, AUD_PAGES.length - 1); const pages = seg(AUD_PAGES, UI.audPg, i => { UI.audPg = i; renderView(); }); pages.style.display = 'grid'; pages.style.gridTemplateColumns = `repeat(${AUD_PAGES.length},1fr)`; pages.querySelectorAll('.key').forEach(k => k.style.width = '100%');
  if (UI.audPg === 2) { sndMixPage(w, pi, pages); return; }
  const disp = h('div', 'scr disp'), cv = h('canvas'); disp.append(cv); dispCv = cv; cv.setAttribute('aria-label', 'Clips in the scene'); bindAudioPic(cv, pi);
  const g = h('div', 'kgrid'), x = audSelInfo(pi), C = P.chans[pi], none = () => blankCell(), all = audClips(pi);
  const num = (label, k, o) => makeCtl(Object.assign({ label, key: 'aud:' + pi + ':' + k, get: () => { const y = audSelInfo(pi); return y ? y.c[k] : o.def; }, set: v => audSet(k, v), onStart: dpad => { if (!dpad) pushUndo('all'); } }, o), 'knob');
  if (UI.audPg === 0) {
    const src = x && SAMPLES.get(x.c.s), full = src ? src.frames / src.sr : 60;
    g.append(selEl('Clip', all.length ? all.map((q, i) => `${i + 1} of ${all.length}`) : ['None'], () => Math.max(0, all.findIndex(q => x && q.c === x.c)), i => { const q = all[i]; if (q) { AED.sel = { si: q.si, c: q.c }; AED.cur = q.at; renderView(); } }),
      x ? num('Gain', 'g', { min: -30, max: 12, step: .1, coarse: 1, big: 6, def: 0, bipolar: true, fmt: v => (v > 0 ? '+' : '') + v.toFixed(1) + ' dB' }) : none(),
      x ? num('Fade in', 'fi', { min: 0, max: 10, step: .005, coarse: .05, big: .5, def: 0, fmt: v => v < .001 ? 'Off' : v < 1 ? Math.round(v * 1000) + ' ms' : v.toFixed(2) + ' s' }) : none(),
      x ? num('Fade out', 'fo', { min: 0, max: 10, step: .005, coarse: .05, big: .5, def: 0, fmt: v => v < .001 ? 'Off' : v < 1 ? Math.round(v * 1000) + ' ms' : v.toFixed(2) + ' s' }) : none(),
      x ? num('Start', 'so', { min: 0, max: Math.max(.01, full - .02), step: .001, coarse: .05, big: 1, def: 0, fmt: v => v.toFixed(2) + ' s' }) : none(),
      x ? num('Length', 'd', { min: .02, max: Math.max(.03, full - x.c.so), step: .001, coarse: .05, big: 1, def: x.c.d, fmt: v => v.toFixed(2) + ' s' }) : none(),
      x ? selEl('Reverse', ['Off', 'On'], () => x.c.rev ? 1 : 0, i => { pushUndo('all'); audSet('rev', !!i); }) : none(),
      cellBtn('Tools', 'Open', () => { if (UI.view !== 'seq') { UI.tl.mode = 'keys'; UI.tl.lane = 'notes'; UI.tl.target = null; } openEdit(); }));
  } else if (UI.audPg === 1) {
    g.append(x ? selEl('Stretch', ['Off', 'Repitch', 'Clean'], () => ['off', 'repitch', 'clean'].indexOf(x.c.wm || 'off'), i => { pushUndo('all'); const wm = ['off', 'repitch', 'clean'][i]; if (wm !== 'off' && !(x.c.bpm > 0)) toast('Set the recording\'s tempo too'); audSet('wm', wm); renderView(); }) : none(),
      x ? num('Its tempo', 'bpm', { min: 0, max: 220, step: .1, coarse: 1, big: 10, def: 0, entry: ENTRY.bpm, fmt: v => v < 40 ? 'Not set' : (+v.toFixed(1)) + ' BPM' }) : none(),
      cellBtn('Speed', x && tfClipRate(P, x.c) !== 1 ? '×' + tfClipRate(P, x.c).toFixed(3) : 'As recorded', () => toast('Stretch follows your tempo (' + P.bpm + ' BPM)')), none(), none(), none(), none(), none());
  }
  const tools = () => { if (UI.view !== 'seq') { UI.tl.mode = 'keys'; UI.tl.lane = 'notes'; UI.tl.target = null; } openEdit(); };
  sndInst(w, pi, { tabs: pages, body: [disp], grid: g });
  sndKeys(w, [['Import', () => audImport(pi)], ['Split', () => { audSplit(); renderView(); }], ['Duplicate', () => { audDuplicate(); renderView(); }], '|', ['Tools ›', tools]]); requestAnimationFrame(drawDisp); }
// the screen: the scene the picked clip is in, its bars, and its clips as outlines; the picked one in colour. Tap a clip to pick it.
const AUDPIC = { boxes: [] };
function bindAudioPic(cv, pi) { cv.addEventListener('pointerdown', e => { const r = cv.getBoundingClientRect(), x = e.clientX - r.left, b = AUDPIC.boxes.find(q => x >= q.x0 - 4 && x <= q.x1 + 4);
  if (b) { AED.sel = { si: b.si, c: b.c }; AED.cur = b.at; renderView(); } else audition(pi); }); }
function drawAudioDisp(g, W, H) { const pi = UI.pad, x = audSelInfo(pi), acc = engCol(pi), lay = audLayout(); AUDPIC.boxes = [];
  if (!x) { sndEmpty(g, W, H, 'No clips yet · Import a recording, or place one in the Timeline'); return; }
  const si = x.si, e = lay.find(q => q.scene === si); if (!e) { sndEmpty(g, W, H, 'This clip\'s scene is not in the song'); return; }
  const sc = P.scenes[si], bars = sc.bars, top = 8, bot = H - 24, n = W - 2 * SPX, X = sec => SPX + n * (sec - e.at) / e.len, every = bars > 16 ? 4 : bars > 8 ? 2 : 1;
  for (let b = 0; b <= bars; b++) { const bx = Math.round(X(e.at + audTickSec(si, b * BAR))); g.fillStyle = COL.line; g.fillRect(bx, top, 1, bot - top); if (b < bars && b % every === 0) vText(g, String(b + 1), bx + 4, top + 8, COL.mute, 'left', 10, 400); }
  const clips = audClips(pi, lay).filter(q => q.si === si), y0 = top + 20, hh = Math.max(10, bot - y0 - 10);
  clips.forEach(q => { const c = q.c, on = c === x.c, len = audLen(c), x0 = Math.max(SPX, X(q.at) + 2), x1 = Math.min(W - SPX, X(q.at + len) - 2), pk = audPeaks(c.s); if (x1 <= x0) return;
    AUDPIC.boxes.push({ x0, x1, si, c, at: q.at }); g.strokeStyle = on ? acc : COL.line; g.lineWidth = 1; g.strokeRect(Math.round(x0) + .5, Math.round(y0) + .5, Math.round(x1 - x0), Math.round(hh));
    if (!pk) return; const up = [], dn = [], mid = y0 + hh / 2, A = hh * .44;
    for (let px = 0; px <= x1 - x0; px++) { const f = px / Math.max(1, x1 - x0), t = c.so + (c.rev ? 1 - f : f) * c.d, k = Math.floor(t * 100), m = (pk[k] || 0) / 255; up.push([x0 + px, mid - m * A]); dn.push([x0 + px, mid + m * A]); }
    if (isPx()) { g.fillStyle = on ? acc : COL.ink; g.globalAlpha = on ? 1 : .45; for (let i = 0; i < up.length; i++) { const hh2 = Math.max(1, Math.round(mid - up[i][1])); g.fillRect(Math.round(up[i][0]), Math.round(mid) - hh2, 1, hh2 * 2); } g.globalAlpha = 1; }   // the pixel look: solid, as every other sound shape
    else { sLine(g, up, on ? acc : COL.ink, 1, on ? 1 : .45); sLine(g, dn, on ? acc : COL.ink, 1, on ? 1 : .45); }
    if (on && (c.fi > 0 || c.fo > 0)) { const fw = v => v / len * (x1 - x0); sLine(g, [[x0, y0 + hh], [x0 + fw(c.fi), y0], [x1 - fw(c.fo), y0], [x1, y0 + hh]], acc, 1, .6); } });
  const k = clips.findIndex(q => q.c === x.c), bar = Math.floor(audPosOf(audClipSec(si, x.c, lay), lay).tick / BAR) + 1;
  sndCap(g, W, H, [`${clips.length} clip${clips.length === 1 ? '' : 's'} in ${sc.name || 'Scene ' + (si + 1)}`], `clip ${k + 1} · bar ${bar}`); }
// an audio pad's whole song at a glance (the pad display and the pad's face): its clips as filled waveforms in the pad's colour, laid
// along the song, the scenes as fine lines behind them (named on the display, the one you're in a touch lighter)
function audSongSig(pi) { const lay = audLayout(); return audClips(pi, lay).map(q => [q.at.toFixed(3), q.c.s, q.c.so, q.c.d, q.c.rev ? 1 : 0, q.c.g, AUD_PK.has(q.c.s) || SAMPLES.has(q.c.s) ? 1 : 0].join(',')).join(';') + '|' + lay.map(e => e.scene + 'x' + e.reps + '@' + e.len.toFixed(3)).join(',') + '|' + UI.scene; }
function audSongPaint(g, pi, x0, y0, W, H, col, o = {}) { const lay = audLayout(), clips = audClips(pi, lay); if (!clips.length) return false;
  const end = Math.max(lay.length ? lay[lay.length - 1].end : 0, ...clips.map(q => q.at + audLen(q.c))) || 1, s0 = o.fit ? clips[0].at : 0, s1 = o.fit ? Math.max(...clips.map(q => q.at + audLen(q.c))) : end, X = s => x0 + W * (s - s0) / Math.max(.01, s1 - s0);
  if (o.scenes) { const lbl = o.labels && H > 40; for (const e of lay) for (let r = 0; r < e.reps; r++) { const a = X(e.at + r * e.len), b = X(e.at + (r + 1) * e.len);
      if (e.scene === UI.scene) { g.fillStyle = COL.ink; g.globalAlpha = .045; g.fillRect(a, y0, b - a, H); g.globalAlpha = 1; }
      if (a > x0 + .5) { g.fillStyle = COL.line; g.globalAlpha = r ? .5 : 1; g.fillRect(Math.round(a), y0, 1, H); g.globalAlpha = 1; }
      if (lbl && r === 0 && b - a > 26) { g.save(); g.beginPath(); g.rect(a, y0, b - a - 3, 14); g.clip(); g.fillStyle = e.scene === UI.scene ? COL.ink : COL.mute; g.globalAlpha = e.scene === UI.scene ? .8 : .7; g.font = `400 10px ${FONT_LCD}`; g.textAlign = 'left'; g.textBaseline = 'top'; g.fillText(String(e.scene + 1) + (P.scenes[e.scene].name ? ' ' + P.scenes[e.scene].name : ''), a + 4, y0 + 3); g.restore(); } } }
  const top = y0 + (o.labels && H > 40 ? 16 : 0), hh = y0 + H - top - (o.foot && H > 40 ? 14 : 0), mid = top + hh / 2, A = hh * .46;
  g.fillStyle = col; g.globalAlpha = o.alpha || .8;
  for (const q of clips) { const c = q.c, len = audLen(c), a = X(q.at), b = Math.min(x0 + W, X(q.at + len)), pk = audPeaks(c.s), w = b - a; if (w < .5) continue;
    if (!pk) { g.fillRect(a, mid - .5, w, 1); continue; } const step = w > 300 ? 1.5 : 1, n = Math.max(1, Math.ceil(w / step)), gain = Math.min(1.6, Math.pow(10, (c.g || 0) / 20)), vol = f => { const t = c.so + (c.rev ? 1 - f : f) * c.d, k = Math.floor(t * 100); let m = 0; for (let j = k; j < k + Math.max(1, Math.ceil(c.d * 100 / n)); j++) m = Math.max(m, pk[j] || 0); return Math.max(.03, Math.min(1, m / 255 * gain)); };
    const v = []; for (let i = 0; i <= n; i++) v.push(vol(i / n)); g.beginPath(); for (let i = 0; i <= n; i++) g.lineTo(a + w * i / n, mid - v[i] * A); for (let i = n; i >= 0; i--) g.lineTo(a + w * i / n, mid + v[i] * A); g.closePath(); g.fill(); }
  g.globalAlpha = 1; if (o.foot && H > 40) { const t = `${clips.length} clip${clips.length === 1 ? '' : 's'} · ${Math.floor(end / 60)}:${String(Math.floor(end % 60)).padStart(2, '0')}`; g.font = `400 10.5px ${FONT_LCD}`; g.textAlign = 'right'; g.textBaseline = 'bottom'; const tw = g.measureText(t).width; g.fillStyle = 'rgba(0,0,0,.6)'; g.fillRect(x0 + W - tw - 8, y0 + H - 15, tw + 8, 15); g.fillStyle = COL.mute; g.fillText(t, x0 + W - 4, y0 + H - 2); }
  return true; }
