/* ---------- The sound browser (the round 4 mockup's "Sounds" page) ----------
   Every sound in one list on the Sound page's display: all the engines' presets, yours, your samples and the built-in packs.
   Search across them, narrow to a kind (Drums, Loops, Bass, Lead, Pad, Keys, FX), and to your favorites (the star) or your own (Yours). Each row: the engine's colour, the
   name, what it is, a small drawing of how it sounds, and a star.
   With Preview on, tapping a row plays it on the pad straight away (the pad wears it for now); Load into keeps it, with one undo step.
   Leaving any other way puts the pad back exactly as it was. */
const SB = { on: false, pi: 0, q: '', cat: 'All', star: false, mine: false, loops: null, sel: null, hear: true, fav: new Set(), keep: null, waves: new Map(), wq: [], busy: false, top: 0 };
const SB_CATS = ['All', 'Drums', 'Loops', 'Bass', 'Lead', 'Pad', 'Keys', 'FX'];
async function sbLoad() { try { const v = await DB.get('kv', 'sndFav'); if (Array.isArray(v)) SB.fav = new Set(v.filter(k => typeof k === 'string')); } catch (e) {} }
function sbSaveFav() { DB.put('kv', 'sndFav', [...SB.fav]); }
if (typeof DB !== 'undefined') setTimeout(sbLoad, 0);

// what kind of sound a preset is, from its group, and its name where the group says less
function sbCat(g, n) { const N = n.toLowerCase(), G = g.toLowerCase();
  if (/future bass|chord/.test(N)) return 'Keys';
  if (/bass/.test(N)) return 'Bass';
  if (/laser|zap|pew|woop|siren|alarm/.test(N)) return 'FX';
  if (/kick|snare|metal hit|timpani/.test(N)) return 'Drums';
  if (/impact|cymbal|swell/.test(N) && /hits/.test(G)) return 'FX';
  if (/stab|pluck|organ|chord/.test(N) && !/pad/.test(G)) return 'Keys';
  if (/drums/.test(G)) return 'Drums';
  if (/lead/.test(G)) return 'Lead';
  if (/pad|texture|stretch/.test(G)) return 'Pad';
  if (/key|pluck|stab|bell|melodic|hits/.test(G)) return 'Keys';
  if (/bass|growl|808|sub|drop|drum & bass/.test(G)) return 'Bass';
  return 'FX'; }
// an instrument's kind: by its place in a General MIDI set, else by its name
const GM_CATS = { K: 'Keys', B: 'Bass', P: 'Pad', L: 'Lead', F: 'FX', D: 'Drums' }, GM_KIND = 'K'.repeat(32) + 'B'.repeat(8) + 'LLLBPKKD' + 'PPPPPPPF' + 'L'.repeat(32) + 'P'.repeat(16) + 'KKKKKLLL' + 'KDKDDDDF' + 'F'.repeat(8);
function insCat(n, prog) { if (prog != null) return GM_CATS[GM_KIND[prog]] || 'Keys'; const N = n.toLowerCase();
  if (/\bkit\b|\bdrum(s|kit)?\b|taiko|timpani|\btoms?\b|conga|bongo|snare|kick|\bperc(ussion)?\b|cymbals?$|hi-?hat|tabla/.test(N) && !/steel|reverse/.test(N)) return 'Drums';
  if (/bass(?!oon)/.test(N)) return 'Bass';
  if (/\bhit\b|reverse|noise|\bfx\b|effect|sweep|riser|seashore|helicopter|applause|gun ?shot|telephone/.test(N)) return 'FX';
  if (/lead|trumpet|trombone|tuba|horn|brass|sax|oboe|clarinet|bassoon|piccolo|flute|recorder|bottle|shaku|whistle|ocarina|violin|viola|cello|fiddle|shana|bagpipe|solo/.test(N)) return 'Lead';
  if (/pad|string|choir|voice|vox|aah|ooh|halo|atmos|crystal|\brain|echo|glass|fantas|sweep|space|goblin|ensemble/.test(N) && !/guitar|steel string|nylon/.test(N)) return 'Pad';
  return 'Keys'; }
// the style it belongs to: drum & bass first (the songs this is made for), then everything else
const sbStyle = g => /dnb|drum & bass/i.test(g) ? 'Drum & bass' : 'Other styles';
// a third word, where the group says something the kind doesn't: "growl", "808", "risers"
function sbWord(g, cat) { const w = g.replace(/^DnB( · |\s)?/i, '').toLowerCase(); return !w || w === 'drum & bass' || w.startsWith(cat.toLowerCase()) || cat.toLowerCase().startsWith(w.replace(/s$/, '')) ? '' : w.replace(/ and /, ' & '); }
// the same from a sound's name alone (built-in hits, your own sounds); other: where a name that says nothing goes
function sbSampleCat(n, other = 'Drums') { const N = n.toLowerCase();
  if (/kick|snare|clap|cowbell|shaker|crash|cymbal|break|drum|\b(hat|hats|rim|tom|toms|ride|perc|ghost)\b/.test(N)) return 'Drums';
  if (/bass|sub|reese|808|growl|wub/.test(N)) return 'Bass';
  if (/pad|atmos|choir|string/.test(N)) return 'Pad';
  if (/lead|hoover|\bhorn/.test(N)) return 'Lead';
  if (/key|piano|chord|stab|pluck|organ|bell/.test(N)) return 'Keys';
  if (/riser|lifter|rewind|fx|sweep|impact|noise|vinyl|siren|laser|vox|vocal|voice|\bhey\b/.test(N)) return 'FX';
  return other; }
const SB_ENG_CAT = { sub: 'Bass', sfx: 'FX', ins: 'Keys', gr: 'Pad' };   // a synth sound of yours is never filed as a drum just because its name says nothing
// a name the pad got from its sound (a preset, a drum, a hit, one of yours): the next sound's name replaces it; a name you typed stays
function padAutoName(n) { if (!n || n === 'Init' || n === 'Synth') return true; const is = x => x.slice(0, 12) === n;
  return SB_LISTS().some(([, L]) => L.some(p => is(p.n))) || USER_PRESETS.some(u => is(u.n)) || Object.values(DRUM_MODS).some(m => Object.values(m.types).some(t => is(t.n)))
    || SFK.files.some(f => f.list.some(x => is(tfName(x[0], 24)))) || ALL_BUILTINS.some(k => is(sbHitName(k))) || [...SAMPLES.values()].some(s => (sbMine(s) || s.zn) && is(s.name)); }
// loops of yours: the ones a tempo was found in, looked for a few at a time while the list is open, and remembered
async function sbLoops() { if (!SB.loops) { const v = await DB.get('kv', 'sndLoops').catch(() => null); SB.loops = v && typeof v === 'object' ? v : {}; }
  const todo = [...SAMPLES.values()].filter(s => sbMine(s) && SB.loops[s.id] == null); let n = 0; for (const s of todo) { if (!SB.on) break; const d = s.frames / s.sr; SB.loops[s.id] = d >= 1.2 && d <= 60 && s.data && loopTempo(s) ? 1 : 0; n += SB.loops[s.id]; await new Promise(r => setTimeout(r, 30)); }
  if (todo.length) DB.put('kv', 'sndLoops', SB.loops); return n; }
const sbHitName = kit => kit[1].replace(/ \((classic|jungle)\)$/, ''), sbMine = s => !s.builtin && !s.frz && !s.wt && !s.drum && !s.x && !s.ins && !s.zn && !s.aud && !(s.id || '').startsWith('b:');

const SB_LISTS = () => [['analog', SYN_PRESETS], ['fm', FM_PRESETS], ['wt', WT_PRESETS], ['gr', GR_PRESETS], ['sub', SU_PRESETS], ['ins', IN_PRESETS], ['sfx', SFX_PRESETS]];
function sbItems() {
  const out = [], first = P.pads[SB.pi] && P.pads[SB.pi].src === 'synth' && P.pads[SB.pi].syn ? engOf(SB.pi) : null;
  for (const u of USER_PRESETS) { const eng = u.eng || 'analog', cat = sbSampleCat(u.n, SB_ENG_CAT[eng] || 'Lead'); out.push({ key: 'u:' + u.n, kind: 'user', pr: Object.assign({ user: true }, u), name: u.n, eng, cat, sec: 'Yours', tag: [ENG_COL[eng][0], 'yours'] }); }
  for (const s of insYours()) out.push({ key: 's:' + s.id, kind: 'ins', id: s.id, name: s.name, eng: 'ins', cat: insCat(s.name), sec: 'Yours', tag: [ENG_COL.ins[0], 'yours'] });
  for (const s of SAMPLES.values()) if (sbMine(s)) out.push({ key: 's:' + s.id, kind: 'sample', id: s.id, name: s.name, eng: 'sample', cat: /loop/i.test(s.name) || (SB.loops && SB.loops[s.id]) ? 'Loops' : sbSampleCat(s.name), sec: 'Yours', tag: ['Sample', (s.frames / s.sr).toFixed(1) + ' s'], added: s.added || 0 });
  for (const f of SFK.files) { const gm = sfGm(f.list.map(x => ({ bank: x[1] }))); f.list.forEach(([n, bank, prog], i) => { const cat = bank === 128 ? 'Drums' : insCat(n, gm ? prog : null); out.push({ key: 'f:' + f.id + ':' + i, kind: 'ins', id: sfKey(f.id, i), name: n, eng: 'ins', cat, sec: f.title, own: true, tag: [ENG_COL.ins[0], cat.toLowerCase()] }); }); }   // the SoundFonts that stay
  const lists = SB_LISTS().sort((a, b) => (b[0] === first) - (a[0] === first));   // the pad's own engine first
  for (const sec of ['Drum & bass', 'Other styles']) for (const [eng, L] of lists) for (const pr of L) { if (sbStyle(pr.g) !== sec) continue; const cat = eng === 'ins' ? insCat(pr.n) : sbCat(pr.g, pr.n), w = sbWord(pr.g, cat);
    out.push({ key: 'p:' + eng + ':' + pr.n, kind: 'preset', pr, name: pr.n, eng, cat, sec, tag: [ENG_COL[eng][0], cat.toLowerCase(), w].filter(Boolean) }); }
  for (const [title, keys] of PACKS) for (const k of keys) { const kit = ALL_BUILTINS.find(x => x[0] === k); if (!kit) continue; const name = sbHitName(kit);
    out.push({ key: 's:b:' + k, kind: 'sample', id: 'b:' + k, kit, name, eng: 'sample', cat: /break/i.test(name) ? 'Loops' : sbSampleCat(name), sec: title, tag: ['Sample', kit[3] === 'loop' || /break/i.test(name) ? 'loop' : 'hit'] }); }
  return out; }
function sbFilter(all) { const words = SB.q.trim().toLowerCase().split(/\s+/).filter(Boolean);
  return all.filter(x => (SB.cat === 'All' || x.cat === SB.cat) && (!SB.star || SB.fav.has(x.key)) && (!SB.mine || x.sec === 'Yours' || x.own) && words.every(w => (x.name + ' ' + x.tag.join(' ') + ' ' + x.cat + ' ' + x.sec).toLowerCase().includes(w))); }
const sbCol = x => (ENG_COL[x.eng] || ENG_COL.sample)[1];

/* ----- trying a sound on the pad, and putting the pad back ----- */
// the edit functions do their usual work, but leave no undo step, no save and no page rebuild behind: this is only a try
function sbQuiet(fn) { const a = pushUndo, b = renderAll, c = markDirty; pushUndo = () => {}; renderAll = () => {}; markDirty = () => {}; try { fn(); } finally { pushUndo = a; renderAll = b; markDirty = c; } }
function sbTry(x) { const pi = SB.pi, pad = P.pads[pi], C = P.chans[pi];
  if (!SB.keep) SB.keep = { pad: JSON.stringify(pad), fx: JSON.stringify(C.fx), pfx: C.pfx };
  sbQuiet(() => x.kind === 'ins' ? insUse(pi, x.id) : x.kind === 'user' ? applyUserPreset(pi, x.pr) : applySynthPreset(pi, x.pr)); if (x.kind === 'ins') sfTidy(); }
// a sound just read from its file gets its picture
const sbShow = x => document.querySelectorAll('.sbli').forEach(r => { if (r._x === x && !SB.waves.has(x.key)) sbWant(r.querySelector('canvas')); });
function sbRestore() { if (!SB.keep) return; const k = SB.keep, pi = SB.pi, pad = P.pads[pi], C = P.chans[pi]; SB.keep = null;
  for (const f of Object.keys(pad)) delete pad[f]; Object.assign(pad, JSON.parse(k.pad));
  if (JSON.stringify(C.fx) !== k.fx) { C.fx = JSON.parse(k.fx); C.pfx = k.pfx; syncChan(pi); }
  syncPad(pi); }
function sbHear(x) { if (!x) return; ensureAudio();
  if (x.kind === 'sample') { if (x.kit) buildBuiltin(x.kit[0]); previewSample(x.id); const s = SAMPLES.get(x.id); sbRun(s ? Math.min(4, s.frames / s.sr) : 1); return; }
  if (P.pads[SB.pi].frz) { toast('Pad is frozen'); return; }
  const go = () => { if (SB.sel !== x || !SB.on) return; if (x.kind === 'ins' && !SAMPLES.has(x.id)) return; sbTry(x); const w = SB.waves.get(x.key); sbRun(w ? Math.max(.3, w.dur) : 1); };
  if (x.kind === 'ins' && !SAMPLES.has(x.id)) { const r = [...document.querySelectorAll('.sbli')].find(r => r._x === x) || h('i'); document.querySelectorAll('.sbli.busy').forEach(o => o.classList.remove('busy')); SFB.now = x.id; insWait(r, x.id).then(() => { go(); sbShow(x); }); return; }   // read from its file first
  const tk = sbTables(x); if (tk.some(k => !WTPREP.has(k))) wtReady(tk).then(go); else go(); }   // a wavetable it needs is made off to the side first
const sbTables = x => { const wt = x.kind === 'preset' ? x.pr.wt : x.kind === 'user' && x.pr.syn ? x.pr.syn.wt : null; return wt ? [wt.a, wt.b].filter(k => k && k.startsWith('w:')) : []; };
// the playing row's line runs along under it for as long as the sound lasts
function sbRun(sec) { const r = document.querySelector('.sbli.sel .pb'); if (!r) return; r.style.transition = 'none'; r.style.width = '0'; void r.offsetWidth; r.style.opacity = '1'; r.style.transition = `width ${sec.toFixed(2)}s linear`; r.style.width = '100%';
  clearTimeout(SB.runT); SB.runT = setTimeout(() => { if (r.isConnected) { r.style.transition = 'opacity .4s'; r.style.opacity = '0'; } }, sec * 1000 + 150); }   // gone once the sound is

/* ----- the page ----- */
function openSoundBrowser(pi = UI.pad) { closeSheet(); SB.on = true; SB.pi = pi; SB.sel = null; SB.top = 0; if (UI.view !== 'sound') { navReset(); UI.view = 'sound'; } renderView(); }
function sbClose(keepSel) { if (!SB.on) return; if (!keepSel) sbRestore(); SB.on = false; SB.sel = null; }
function sbLoadSel() { const x = SB.sel; if (!x) { toast('Pick a sound first'); return; } const pi = SB.pi; sbRestore();
  if (x.kind === 'sample') { pushUndo('pad:' + pi); touchPad(pi); if (x.kit) buildBuiltin(x.kit[0]); const pad = P.pads[pi], other = pad.sample !== x.id;
    Object.assign(pad, { src: 'sample', sample: x.id, name: x.name.slice(0, 12), start: 0, end: 1, reverse: false }, other ? { tempo: 0, wm: 'Repitch', stx: null, fk: null } : {}, x.kit ? Object.assign({ mode: x.kit[3], rel: x.kit[4] }, JUNGLE_PAD[x.kit[0]] || {}) : {});   // another sound: the last one's tempo and stretch go with it
    if (other) newSound(pad, SAMPLES.get(x.id)); if (!(other && x.cat === 'Loops' && fitLoaded(pi))) syncPad(pi); markDirty(); audition(pi); }
  else if (x.kind === 'ins') { if (!SAMPLES.has(x.id)) { insFetch(x.id).then(ok => { if (ok && SB.on && SB.sel === x) sbLoadSel(); }); return; } insUse(pi, x.id); }
  else loadPresetEntry(pi, x.pr);
  sbClose(true); UI.snd = 0; renderAll(); hint(`${x.name} loaded into ${padLabel(pi)}`); }

function renderSoundBrowser(V) {
  if (SB.pi !== UI.pad) { sbRestore(); SB.pi = UI.pad; SB.sel = null; }   // another pad picked from the strip: the browser follows it
  const pi = SB.pi, w = h('div', 'soundView sbpg'), win = h('div', 'win'), bd = h('div', 'sbbd'), all = sbItems();
  // a window of its own over the page: closing it leaves the sound on the pad as it was
  const hd = osCaption(`Sounds - ${padLabel(pi)} ${P.pads[pi].name || ''}`.trim(), () => { sbClose(); renderView(); }); hd.querySelector('.shx').setAttribute('aria-label', 'Close the sound browser');
  const sr = h('div', 'sbq'), q = h('input', 'textin'); q.type = 'search'; q.placeholder = 'Search'; q.value = SB.q; q.setAttribute('aria-label', 'Search sounds');
  const sw = (l, k, name) => { const b = btn(l, () => { SB[k] = !SB[k]; b.classList.toggle('on', SB[k]); b.setAttribute('aria-pressed', String(SB[k])); SB.top = 0; fill(); }, 'btn sbsw' + (SB[k] ? ' on' : '')); b.setAttribute('aria-label', name); b.setAttribute('aria-pressed', String(SB[k])); return b; };
  const fv = sw('★', 'star', 'Only favorites'); fv.classList.add('sbst');
  sr.append(q, fv, sw('Yours', 'mine', 'Only your own'), btn('Import…', () => { sbClose(); pickAudio(pi); }));
  const list = h('div', 'lb tree sblist'), tabs = osTabs(SB_CATS, SB_CATS.indexOf(SB.cat), k => { SB.cat = SB_CATS[k]; SB.top = 0; [...tabs.children].forEach((b, m) => { b.classList.toggle('on', m === k); b.setAttribute('aria-pressed', String(m === k)); }); fill(); });
  const shut = sec => !SB.q.trim() && OS_SHUT.has('snd:' + sec);   // a style folded away stays folded, except while you search
  const head = sec => { const b = h('button', 'tg' + (shut(sec) ? ' shut' : ''), `<i></i><span>${esc(sec)}</span>`), id = 'snd:' + sec; b.setAttribute('aria-expanded', String(!shut(sec))); b.onclick = () => { OS_SHUT.has(id) ? OS_SHUT.delete(id) : OS_SHUT.add(id); SB.top = list.scrollTop; fill(); }; return b; };
  // the rows a screen shows go in at once, the rest just after, a batch a frame, so the page opens without a wait
  const cols = xs => { if (xs.length && list.isConnected) sbCols(list, xs); };
  let gen = 0; const fill = () => { list.innerHTML = ''; const xs = sbFilter(all), my = ++gen; let sec = null, i = 0;
    const put = n => { const f = document.createDocumentFragment(); for (const e = Math.min(xs.length, i + n); i < e; i++) { const x = xs[i]; if (x.sec !== sec) { sec = x.sec; f.append(head(sec)); } if (!shut(sec)) f.append(sbRow(x)); } list.append(f); };
    const more = () => { if (my !== gen || !list.isConnected) return; put(40); if (i < xs.length) requestAnimationFrame(more); else if (SB.top) list.scrollTop = SB.top; };
    put(Math.max(14, SB.top ? xs.length : 14)); if (i < xs.length) requestAnimationFrame(more); cols(xs);
    if (!xs.length) list.append(h('div', 'sbnone', SB.star && !SB.fav.size ? 'No favorites yet' : SB.mine && !all.some(x => x.sec === 'Yours') ? 'None of your own yet' : 'No sounds match'));
    list.scrollTop = SB.top; let j = 0; for (const x of xs) { if (j++ > 2) break; wtReady(sbTables(x)); } };   // the first sounds' wavetables get ready too
  q.oninput = () => { SB.q = q.value; SB.top = 0; fill(); };
  list.addEventListener('scroll', () => { SB.top = list.scrollTop; }, { passive: true });
  // along the foot: hear each sound as it's picked, delete one of yours, and put it on the pad (its star keeps it as a favorite)
  const kr = h('div', 'sbft'), hear = osCheck('Preview', SB.hear, () => { SB.hear = !SB.hear; hear.classList.toggle('on', SB.hear); hear.setAttribute('aria-checked', String(SB.hear)); if (!SB.hear) sbRestore(); });
  const del = confirmBtn('Delete', 'Again', () => { if (sbOwn()) sbDelete(SB.sel); }, 'btn sbdel'); del.disabled = !sbOwn();
  kr.append(hear, del, btn('Load', sbLoadSel, 'btn hot'));
  bd.append(sr, tabs, osPane(osScroll(list, 'fr')), kr); win.append(hd, bd); w.append(win); V.append(w); fill(); sbLoops().then(n => { if (n && SB.on && w.isConnected) renderView(); });
  new ResizeObserver(() => cols(sbFilter(all))).observe(list);
  requestAnimationFrame(() => { list.scrollTop = SB.top; const s = list.querySelector('.sbli.sel'); if (s && !SB.top) s.scrollIntoView({ block: 'nearest' }); });
}
// a sound or preset of yours, gone for good: only when nothing uses it, and it says what does
async function sbDelete(x) { sbRestore();
  if (x.kind === 'user') { USER_PRESETS = USER_PRESETS.filter(u => u.n !== x.pr.n); saveUserPresets(); }
  else { const at = (await projUses()).get(x.id); if (at) { toast(at === 'undo' ? 'Undo could still bring it back' : 'In use: ' + at); return; } deleteSample(x.id); }
  if (SB.fav.delete(x.key)) sbSaveFav(); SB.sel = null; if (SB.on) renderView(); hint(x.name + ' deleted'); }
const sbOwn = () => !!SB.sel && SB.sel.sec === 'Yours';
function sbFav(x) { if (SB.fav.has(x.key)) SB.fav.delete(x.key); else SB.fav.add(x.key); sbSaveFav();
  document.querySelectorAll('.sbli').forEach(r => { if (r._x === x) r.querySelector('.st').classList.toggle('on', SB.fav.has(x.key)), r.querySelector('.st').textContent = SB.fav.has(x.key) ? '★' : '☆'; }); }
// the rows' two columns: a name gets the room the longest one needs, and the second column says as much as fits on every line: "Analog bass, growl", "Analog bass" or "Analog".
// On a narrow phone the little picture gives way first: a shorter one, then none
const sbTag = (x, lv) => lv === 2 ? x.tag[0] : x.tag[0] + ' ' + x.tag.slice(1, lv ? 2 : 9).join(', ');
function sbCols(list, xs) { const c = list.querySelector('.sbtx'); if (!c || !c.clientWidth) return; const wn = osTextW(c.firstChild), wt = osTextW(c.lastChild), max = (f, g) => Math.max(...xs.map(x => f(g(x))));
  const need = Math.ceil(max(wn, x => x.name)) + 1, least = max(wt, x => sbTag(x, 2)) + 1, gap = parseFloat(getComputedStyle(c).columnGap) || 0; let room = 0;
  for (const p of ['full', 'low', 'none']) { list.dataset.pic = p; room = c.clientWidth - gap; if (need + least <= room) break; }
  const n = Math.min(need, Math.floor(room - least)), lv = max(wt, x => sbTag(x, 0)) < room - n ? 0 : max(wt, x => sbTag(x, 1)) < room - n ? 1 : 2;
  list.style.setProperty('--sbn', n + 'px'); if (SB.lv !== lv) { SB.lv = lv; for (const r of list.querySelectorAll('.sbli')) r.querySelector('.sbtx').lastChild.textContent = sbTag(r._x, lv); } }
function sbRow(x) { const r = h('div', 'li sbli' + (SB.sel && SB.sel.key === x.key ? ' sel' : '')); r._x = x; r.style.setProperty('--rc', sbCol(x));
  const cv = h('canvas', 'sbw'); cv.width = 140; cv.height = 48; cv._x = x;
  const st = btn(SB.fav.has(x.key) ? '★' : '☆', e => { e.stopPropagation(); sbFav(x); }, 'st' + (SB.fav.has(x.key) ? ' on' : '')); st.setAttribute('aria-label', 'Favorite ' + x.name);
  r.append(h('i', 'dic'), h('div', 'sbtx', `<b>${esc(x.name)}</b><span>${esc(sbTag(x, SB.lv || 0))}</span>`), cv, st, h('i', 'pb'));
  r.onclick = () => { document.querySelectorAll('.sbli.sel').forEach(o => { o.classList.remove('sel'); const pb = o.querySelector('.pb'); pb.style.transition = 'none'; pb.style.width = '0'; }); r.classList.add('sel'); SB.sel = x;
    const dl = document.querySelector('.sbdel'); if (dl) dl.disabled = !sbOwn(); haptic(); if (SB.hear) sbHear(x);
    let n = r.nextElementSibling, j = 0; while (n && j < 2) { if (n._x) { wtReady(sbTables(n._x)); j++; } n = n.nextElementSibling; } };   // the next sounds down get their tables ready too
  if (sbSeen) sbSeen.observe(cv); else sbWant(cv);
  return r; }

/* ----- each row's drawing: the sound itself, rendered off to the side (the pads' drawings do the same), one at a time, kept ----- */
const sbSeen = typeof IntersectionObserver === 'function' ? new IntersectionObserver(es => { for (const e of es) if (e.isIntersecting) { sbSeen.unobserve(e.target); sbWant(e.target); } }, { rootMargin: '120px' }) : null;
function sbWant(cv) { const x = cv._x; if (!SB.waves.has(x.key)) { const bk = typeof SB_BAKED !== 'undefined' && SB_BAKED[x.key];
    if (bk && bk[0] === sbBakeSig(x)) SB.waves.set(x.key, { bars: Uint8Array.from(bk[2].match(/../g), v => parseInt(v, 16)), dur: bk[1] / 100 });   // the factory sounds' drawings come with the app
    else if (x.kind === 'sample') { const s = SAMPLES.get(x.id); if (s) SB.waves.set(x.key, sbFromSample(s)); } }
  if (SB.waves.has(x.key) || x.kind === 'sample' || x.kind === 'ins' && !SAMPLES.has(x.id)) { sbDraw(cv, SB.waves.get(x.key)); return; }   // (a sound still in its file has no picture until it is heard)
  sbDraw(cv, null); SB.wq.push(cv); if (!SB.busy) setTimeout(sbPump, 60); }
// a preset's text, boiled down: a drawing made for an older version of a preset isn't used
const sbHash = pr => { const j = JSON.stringify(pr); let k = 0; for (let i = 0; i < j.length; i++) k = (k * 31 + j.charCodeAt(i)) | 0; return (k >>> 0).toString(36); };
const SB_BARS = 28;
const sbBakeSig = x => x.kit ? sbHash(String(builtinVer(x.kit[0]))) : x.kind === 'preset' ? sbHash(x.pr) : '';   // what a made-ahead drawing must match
function sbBars(pk) { const m = pk.length / 2, out = new Uint8Array(SB_BARS);
  for (let i = 0; i < SB_BARS; i++) { let v = 0; const a = Math.floor(i * m / SB_BARS), b = Math.max(a + 1, Math.floor((i + 1) * m / SB_BARS)); for (let k = a; k < b; k++) v = Math.max(v, -pk[k * 2], pk[k * 2 + 1]); out[i] = Math.round(Math.min(1, v) * 255); }
  return out; }
function sbFromSample(s) { const n = 300, pk = new Float32Array(n * 2), N = Math.min(s.frames, s.sr * 4), ch = s.ch || 1; let top = 1e-6;
  for (let i = 0; i < n; i++) { let lo = 0, hi = 0; const a = Math.floor(i * N / n), b = Math.max(a + 1, Math.floor((i + 1) * N / n)), st = Math.max(1, Math.floor((b - a) / 64));
    for (let k = a; k < b; k += st) { const v = s.data[k * ch] / 32768; if (v < lo) lo = v; if (v > hi) hi = v; } pk[i * 2] = lo; pk[i * 2 + 1] = hi; top = Math.max(top, hi, -lo); }
  for (let i = 0; i < pk.length; i++) pk[i] /= top; return { bars: sbBars(pk), dur: N / s.sr }; }
// one preset, played offline on the pad's channel (in the render worker), boiled down to its bars
async function sbRender(x, pi = SB.pi) { const s = x.kind === 'ins' && SAMPLES.get(x.id); if (x.kind === 'ins' && !s) return null; const pad = JSON.parse(JSON.stringify(P.pads[pi])), pr = s ? insPreset(s.name, x.id, s.inf) : x.pr;
  Object.assign(pad, { src: 'synth', mode: 'gate', frz: null, syn: x.kind === 'user' ? normalizeSyn(JSON.parse(JSON.stringify(pr.syn))) : synPatch(pr) }); if (pr.voice) pad.voice = pr.voice;
  const ik = insOf(pad); if (insAway(ik)) return null; if (ik && !SAMPLES.has(ik)) { const s = insSample(ik); if (s) SAMPLES.set(ik, s); }   // (an instrument still to be fetched has no picture yet)
  const gs = grSrc(pad); if (gs && gs.startsWith('b:')) buildBuiltin(gs.slice(2));
  const chans = P.chans.slice(); chans[pi] = Object.assign({}, P.chans[pi], { fx: (pr.fx || []).map(fxFromSpec) });
  const pads = P.pads.slice(); pads[pi] = pad; const sc = Object.assign(emptyScene(), { bars: 1, notes: { [pi]: [{ t: 0, len: PDSYN_LEN, p: 0, v: .8 }] } });
  const a = await renderPadArt(pi, Object.assign({}, P, { pads, chans, scenes: [sc] }), { order: [{ scene: 0, reps: 1 }], tail: 1.5, tap: pi, sr: 16000, maxSec: 2.5 });
  return { bars: sbBars(a.pk), dur: a.dur }; }
async function sbPump() { if (SB.busy) return; let cv = null; while (SB.wq.length) { const c = SB.wq.shift(); if (c.isConnected && !SB.waves.has(c._x.key)) { cv = c; break; } if (c.isConnected) sbDraw(c, SB.waves.get(c._x.key)); } if (!cv) return;
  SB.busy = true; const x = cv._x;
  try { const w = await sbRender(x); if (w || x.kind !== 'ins') SB.waves.set(x.key, w); } catch (e) { SB.waves.set(x.key, null); }
  SB.busy = false; document.querySelectorAll('canvas.sbw').forEach(c => { if (c._x.key === x.key) sbDraw(c, SB.waves.get(x.key)); });
  if (SB.wq.length) setTimeout(sbPump, 16); }
// bars, like the mockup: the loudest point in each slice of the sound, in the engine's colour
function sbDraw(cv, wv) { const g = cv.getContext('2d'), W = cv.width, H = cv.height, n = SB_BARS, bw = W / n, col = sbCol(cv._x);
  g.clearRect(0, 0, W, H); g.fillStyle = col;
  if (!wv || !wv.bars) { g.globalAlpha = .25; for (let i = 0; i < n; i++) g.fillRect(Math.round(i * bw + bw * .3), H / 2 - 1, Math.max(2, Math.round(bw * .4)), 2); g.globalAlpha = 1; return; }
  for (let i = 0; i < n; i++) { const bh = Math.max(2, wv.bars[i] / 255 * (H - 4)); g.fillRect(Math.round(i * bw + bw * .3), Math.round((H - bh) / 2), Math.max(2, Math.round(bw * .42)), Math.round(bh)); } }
