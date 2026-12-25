/* ---------- Instrument: the app's own sounds, fetched when picked, and SoundFonts of yours ----------
   A SoundFont is opened from Files: its list is read, a tap puts one sound on the pad and plays it. Keep leaves that sound on the pad; Keep all copies the whole file
   into the app (ui/banks.js). A song carries only the sounds it uses, each with its zones beside it. */
const SF_SITE = 'https://musical-artifacts.com/artifacts?formats=sf2';   // a library of them, opened in the browser when asked for
const SFB = { bank: null, want: null, now: null, was: null, step: null };   // the file open now, what waits to be heard, the sound being tried, the pad before that, and where the arrows are
let VBX = null;   // the decoder for squeezed waves, started when one is first needed (dsp/vorbis.c)
let VBT = 0;   // the hands come first: a pause between waves, so a big sound never holds up a tap
async function vorbisDecode(u8) { if (performance.now() - VBT > 12) { await new Promise(r => setTimeout(r, 0)); VBT = performance.now(); } const ex = await (VBX || (VBX = WebAssembly.instantiate(Uint8Array.from(atob(VORBIS_WASM), c => c.charCodeAt(0))).then(r => r.instance.exports)));
  try { const p = ex.vb_in(u8.length); if (!p) throw new Error('no room'); new Uint8Array(ex.memory.buffer).set(u8, p); const n = ex.vb_open(p, u8.length); if (n < 1 || n > 6e7) throw new Error('a wave in it is damaged'); const o = ex.vb_out(n); if (!o) throw new Error('no room'); return new Int16Array(ex.memory.buffer, o, ex.vb_read(o, n)).slice(); }
  catch (e) { VBX = null; throw e; } }
const INSW = new Map(), INSH = new Set();   // instruments on their way, and the ones a song waits for: one that is only being tried is given up as soon as another is tapped
function insFetch(key, trying) { if (SAMPLES.has(key)) return Promise.resolve(true); const b = insBank(key); if (!b && !sfHas(key)) return Promise.resolve(false); if (!trying) INSH.add(key); if (INSW.has(key)) return INSW.get(key);
  const job = (async () => { try { if (!b) { SAMPLES.set(key, await sfMake(key, () => !INSH.has(key) && SFB.now !== key)); SFN.set(key, false); return true; }
      const r = await fetch('snd/' + b[0] + '.ins'); if (!r.ok) throw new Error('answer ' + r.status); const q = await insUnpack(await r.arrayBuffer(), vorbisDecode), zn = insZonesClean(q.zn, q.frames); if (!zn) throw new Error('empty'); SAMPLES.set(key, Object.assign(q, { id: key, zn, builtin: true, ins: true })); return true; }
    catch (e) { if (e.message === 'dropped') return false; console.warn('instrument', key, e); toast(b ? `${b[1]} couldn’t be fetched` + (navigator.onLine === false ? ': no connection' : '') : /^That/.test(e.message) ? e.message : 'That sound couldn’t be read'); return false; } finally { INSW.delete(key); INSH.delete(key); } })(); INSW.set(key, job); return job; }
// one being tried from a list: its line shows that it is on its way, if that takes longer than a moment
async function insWait(row, key) { const t = SAMPLES.has(key) ? 0 : setTimeout(() => { if (SFB.now === key) row.classList.add('busy'); }, 150); try { return await insFetch(key, true); } finally { clearTimeout(t); row.classList.remove('busy'); } }
// everything a set of pads needs that isn't in memory yet, before it is rendered off to the side
const insAll = pads => Promise.all([...new Set((pads || []).map(insOf).filter(insAway))].map(k => insFetch(k)));
function insArrived(key) { for (let i = 0; i < P.pads.length; i++) if (insOf(P.pads[i]) === key) { syncPad(i); } const w = SFB.want; if (w && w.key === key && Date.now() - w.at < 9000 && insOf(P.pads[w.pi]) === key) audition(w.pi); SFB.want = null; for (const [k, x] of SB.waves) if (x === null) SB.waves.delete(k); if (!UI.sheet) renderView(); }

// sounds kept one by one: theirs is no file that stays in the app
const insYours = () => [...SAMPLES.values()].filter(s => s.zn && !s.builtin && !sfHas(s.id)).sort((a, b) => (b.added || 0) - (a.added || 0));
function insUse(pi, key) { const pr = IN_PRESETS.find(p => p.ins === key), r = SAMPLES.get(key); applySynthPreset(pi, pr || insPreset(r ? r.name : insName(key), key, r && r.inf)); }
function openInsPicker(pi) { const cur = (synOf(pi) || {}).ins, from = sfAt(cur), open = SFB.bank && !sfkGet(SFB.bank.id) ? [{ id: SFB.bank.id, title: SFB.bank.title, n: SFB.bank.list.length }] : [];
  openSheet('Instrument', card => { const g = h('div', 'g2'); g.append(btn('Open SoundFont…', () => { closeSheet(); sfPick(pi); }), btn('Find SoundFonts', () => window.open(SF_SITE, '_blank', 'noopener'))); card.append(g);
    const gs = [], add = (n, rows) => { if (rows.length) gs.push([n, rows]); };
    add('SoundFonts', [...open, ...SFK.files].map(f => { const b = osItem(`<b class="lt1">${esc(f.title)}</b><span class="lsub">${f.size ? sfkMB(f.size) : 'not kept'}</span>`, !!from && from.id === f.id, () => { closeSheet(); openSfList(pi, f.id, f.title); }); b.classList.add('wide'); return b; }));
    add('Yours', insYours().map(s => osItem(`<b class="lt1">${esc(s.name)}</b>`, cur === s.id, () => { closeSheet(); insUse(pi, s.id); })));
    for (const grp of INS_GROUPS) add(grp, insList().filter(x => x.g === grp).map(it => osItem(esc(it.n), cur === it.key, () => { closeSheet(); insUse(pi, it.key); })));
    if (cur && cur.startsWith('i:')) add('This song', [osItem(esc(insName(cur)), true, () => closeSheet())]);
    card.append(osTree(gs, 'ins', 2)); const on = card.querySelector('.li.on'); if (on) setTimeout(() => on.scrollIntoView({ block: 'center' }), 0);
    // the app's own ones all at once, so none of them needs a connection later
    const end = card.querySelector(':scope > .shBtns'), all = btn(`Load all (${INS_MB} MB)`, async () => { if (INSC.busy) return; all.textContent = 'Loading…'; try { await insLoadAll(p => { all.textContent = `Loading ${Math.floor(p * 100)}%`; }); all.textContent = 'All loaded'; all.disabled = true; toast('All instruments loaded'); }
      catch (e) { all.textContent = `Load all (${INS_MB} MB)`; toast(navigator.onLine === false ? 'No connection' : 'Loading stopped'); } }, 'btn shL'); all.hidden = true; end.prepend(all);
    insCount().then(n => { all.hidden = n >= INS_BANK.length && !INSC.busy; if (INSC.busy) all.textContent = 'Loading…'; }); }); }

function sfPick(pi) { ensureAudio(); const inp = h('input'); inp.type = 'file'; inp.multiple = true; inp.hidden = true; inp.oncancel = () => inp.remove(); document.body.append(inp);   // no list of kinds: iOS greys out files it has no name for
  inp.onchange = async () => { const fs = [...(inp.files || [])]; inp.remove(); if (fs.length) await sfLoad(pi, fs); }; inp.click(); }
// picked with Import instead: the files that are SoundFonts, or zips of nothing else, and the pad they go to when none is named
async function sfAmong(files) { const out = []; for (const f of files) { let is = /\.sf[23]$/i.test(f.name); if (!is && isZip(f)) try { const ks = [...(await zipIndex(f)).keys()].filter(k => !/__MACOSX/.test(k)); is = ks.some(k => /\.sf[23]$/i.test(k)) && !ks.some(k => AUDIO_EXT.test(k)); } catch (e) {} if (is) out.push(f); } return out; }
function sfPad() { for (let k = 0; k < NPADS; k++) { const i = (UI.pad + k) % NPADS; if (!padUsed(P.pads[i])) return i; } return UI.pad; }
// the SoundFonts a picked file holds: itself, or the ones in the zip, each unpacked when its turn comes
async function sfInside(f) { if (!isZip(f)) return [{ nm: f.name, open: async () => f }]; const z = await zipIndex(f), out = [];
  for (const [k, e] of z) { if (!/\.sf[23]$/i.test(k) || /__MACOSX/.test(k)) continue; const v = new DataView(await f.slice(e.at, e.at + 30).arrayBuffer()), a = e.at + 30 + v.getUint16(26, true) + v.getUint16(28, true), raw = f.slice(a, a + e.packed);
    out.push({ nm: k.split('/').pop(), open: async () => e.method === 8 ? new Response(raw.stream().pipeThrough(new DecompressionStream('deflate-raw'))).blob() : raw }); }
  if (!out.length) throw new Error('There’s no SoundFont in that zip'); return out; }
async function sfRead(f) { const B = await sfOpen(await f.open()); B.title = tfName(f.nm.replace(/\.[a-z0-9]{2,4}$/i, ''), 40) || tfName(B.name, 40) || 'SoundFont'; return B; }
const sfWhy = e => e.message === 'room' ? 'There isn’t enough room on this device' : e.message === 'store' ? 'This browser didn’t let the app keep it' : /^That|^There/.test(e.message) ? e.message : 'That file couldn’t be read', sfSaid = () => { if (/…/.test(INFO.last || '') && INFO.el) noteDone(); };
// one: its list opens. Several: all of them are kept
async function sfLoad(pi, fs) { const slow = setTimeout(() => toast('Opening…'), 300), all = [], bad = [];
  for (const f of fs) try { all.push(...await sfInside(f)); } catch (e) { bad.push([f.name, e]); }
  if (all.length < 2) { let B = null; try { if (all.length) B = await sfRead(all[0]); } catch (e) { bad.push([all[0].nm, e]); } clearTimeout(slow); sfSaid(); if (B) { if (!sfkGet(B.id)) SFB.bank = B; openSfList(pi, B.id, B.title); } }
  else { clearTimeout(slow); let n = 0; for (const [i, f] of all.entries()) try { await sfkKeep(await sfRead(f), p => toast(`Keeping ${i + 1} of ${all.length}… ${Math.floor(p * 100)}%`)); n++; } catch (e) { bad.push([f.nm, e]); if (e.message === 'room') break; } sfSaid(); if (n) { toast(`${n} SoundFonts kept`); openInsPicker(pi); } }
  if (bad.length) { for (const [n, e] of bad) console.warn('soundfont', n, e); alertNote(bad.length > 1 ? `${bad.length} files couldn’t be read: ${bad.slice(0, 3).map(b => b[0]).join(', ')}${bad.length > 3 ? '…' : '.'}` : (fs.length > 1 || all.length > 1 ? tfName(bad[0][0], 40) + ': ' : '') + sfWhy(bad[0][1]) + '.'); } }
const GM_KINDS = ['Piano', 'Mallets', 'Organ', 'Guitar', 'Bass', 'Strings', 'Ensemble', 'Brass', 'Reed', 'Pipe', 'Synth lead', 'Synth pad', 'Synth effects', 'World', 'Percussion', 'Sound effects'];
// its sounds in groups: by family where it follows the General MIDI order, else by bank
const sfGm = L => L.filter(x => x.bank === 0).length >= 100;
function sfGroups(L) { const gs = new Map(), gm = sfGm(L), many = new Set(L.map(x => x.bank)).size > 1; for (const x of L) { const g = x.bank === 128 ? 'Drum kits' : gm ? (x.bank ? 'Variations: ' : '') + GM_KINDS[Math.min(15, x.prog >> 3)] : many ? 'Bank ' + x.bank : L.length > 60 ? `${(x.prog >> 4) * 16 + 1} to ${(x.prog >> 4) * 16 + 16}` : 'Sounds'; if (!gs.has(g)) gs.set(g, []); gs.get(g).push(x); } return [...gs]; }
function openSfList(pi, id, title) { const L = sfList(id); if (!L) return; if (UI.pad !== pi) padShow(pi); const C = P.chans[pi], was = JSON.stringify({ pad: P.pads[pi], fx: C.fx, pfx: C.pfx }), at = sfAt((synOf(pi) || {}).ins), rows = new Map(); let got = null, mark = -1;
  SFB.was = was;   // until this closes nothing is saved, and what the pad wore stays at hand
  const pick = async x => { const key = sfKey(id, x.i), b = rows.get(x.i); SFB.now = key; for (const [k, r] of rows) { r.classList.toggle('on', k === x.i); r.classList.remove('busy'); }
    const ok = await insWait(b, key); if (SFB.now !== key || SFB.was !== was || !ok) return;
    if (mark < 0) { pushUndo('all'); mark = UNDO.length; } insUse(pi, key); while (UNDO.length > mark) UNDO.pop(); got = key; sfTidy(); };
  const back = () => { if (got) { const o = JSON.parse(was); P.pads[pi] = o.pad; C.fx = o.fx; C.pfx = o.pfx; got = null; if (UNDO.length === mark) UNDO.pop(); syncChan(pi); syncPad(pi); } closeSheet(); renderAll(); };
  const done = () => { SFB.now = SFB.was = null; if (got) { const s = SAMPLES.get(got); if (s && !sfkGet(id)) { SFN.delete(got); DB.put('samples', got, s); } markDirty(); hint((s ? s.name : 'Sound') + ' kept'); } sfTidy(); };
  openSheet(title, card => { rows.clear(); const kept = sfkGet(id), fin = btn(kept ? 'OK' : 'Keep', closeSheet, 'btn shClose'), say = t => { if (all.isConnected) all.textContent = t; };
    const all = kept ? confirmBtn('Remove', 'Again', async () => { back(); await sfkRemove(id); toast(title + ' removed'); }, 'btn shL')
      : btn('Keep all', async () => { const B = sfOpenNow(id); if (!B || all.disabled) return; all.disabled = true; try { await sfkKeep(B, p => { say(`${Math.floor(p * 100)}%`); if (!all.isConnected) toast(`Keeping ${title}… ${Math.floor(p * 100)}%`); }); say('Kept'); fin.textContent = 'OK'; toast(L.length + ' sounds kept'); } catch (e) { console.warn('soundfont', e); say('Keep all'); all.disabled = false; alertNote(sfWhy(e) + '.'); } }, 'btn shL');
    card.querySelector(':scope > .shBtns').replaceChildren(all, btn('Cancel', back), fin);
    const gs = sfGroups(L).map(([n, l]) => [n, l.map(x => { const b = osItem(`<b class="lt1">${esc(x.n)}</b>`, !!at && at.id === id && at.i === x.i, () => pick(x)); rows.set(x.i, b); return b; })]); card.append(osTree(gs, 'sf:' + id, 2)); const on = card.querySelector('.li.on'); if (on) setTimeout(() => on.scrollIntoView({ block: 'center' }), 0); }, done); }
// the arrows beside the name, on a sound whose file is here: the next one in the file. Tapped quickly, only the last one is read
function sfStep(pi, d) { const S = synOf(pi), at = sfAt(S.ins), L = sfList(at.id), s = SFB.step, i = ((s && s.pi === pi && s.from === S.ins ? s.i : at.i) + d + L.length) % L.length, key = sfKey(at.id, i); SFB.step = { pi, from: S.ins, i }; SFB.now = key;
  document.querySelectorAll('.soundView .pn > span').forEach(e => { e.textContent = L[i].n; });
  insFetch(key, true).then(ok => { if (SFB.now !== key) return; SFB.now = null; if (ok && P.pads[pi].syn === S) { insUse(pi, key); sfTidy(); } }); }
