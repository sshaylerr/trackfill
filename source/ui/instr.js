/* ---------- Instrument: the app's own sounds, fetched when picked, and SoundFonts of yours ----------
   A SoundFont is opened from Files and stays open until the app closes: its list is read, a tap loads one sound onto the pad and plays it, and the one
   on the pad when the list closes is kept. Only that sound goes into the song: it becomes one of your own sounds, with its zones beside it. */
const SF_SITE = 'https://musical-artifacts.com/artifacts?formats=sf2';   // a library of them, opened in the browser when asked for
const SFB = { bank: null, busy: 0, want: null };
let VBX = null;   // the decoder for squeezed waves, started when one is first needed (dsp/vorbis.c)
let VBT = 0;   // the hands come first: a pause between waves, so a big sound never holds up a tap
async function vorbisDecode(u8) { if (performance.now() - VBT > 12) { await new Promise(r => setTimeout(r, 0)); VBT = performance.now(); } const ex = await (VBX || (VBX = WebAssembly.instantiate(Uint8Array.from(atob(VORBIS_WASM), c => c.charCodeAt(0))).then(r => r.instance.exports)));
  try { const p = ex.vb_in(u8.length); if (!p) throw new Error('no room'); new Uint8Array(ex.memory.buffer).set(u8, p); const n = ex.vb_open(p, u8.length); if (n < 1 || n > 6e7) throw new Error('a wave in it is damaged'); const o = ex.vb_out(n); if (!o) throw new Error('no room'); return new Int16Array(ex.memory.buffer, o, ex.vb_read(o, n)).slice(); }
  catch (e) { VBX = null; throw e; } }
const INSW = new Map();   // the app's instruments on their way
function insFetch(key) { if (SAMPLES.has(key)) return Promise.resolve(true); if (INSW.has(key)) return INSW.get(key); const b = insBank(key); if (!b) return Promise.resolve(false);
  const job = (async () => { try { const r = await fetch('snd/' + b[0] + '.ins'); if (!r.ok) throw new Error('answer ' + r.status); const q = await insUnpack(await r.arrayBuffer(), vorbisDecode), zn = insZonesClean(q.zn, q.frames); if (!zn) throw new Error('empty'); SAMPLES.set(key, Object.assign(q, { id: key, zn, builtin: true, ins: true })); return true; }
    catch (e) { console.warn('instrument', key, e); toast(`${b[1]} couldn’t be fetched` + (navigator.onLine === false ? ': no connection' : '')); return false; } finally { INSW.delete(key); } })(); INSW.set(key, job); return job; }
// everything a set of pads needs from the app's site, before it is rendered off to the side
const insAll = pads => Promise.all([...new Set((pads || []).map(insOf).filter(k => k && k.startsWith('n:') && !SAMPLES.has(k)))].map(insFetch));
function insArrived(key) { for (let i = 0; i < P.pads.length; i++) if (insOf(P.pads[i]) === key) { syncPad(i); } const w = SFB.want; if (w && w.key === key && Date.now() - w.at < 9000 && insOf(P.pads[w.pi]) === key) audition(w.pi); SFB.want = null; for (const [k, x] of SB.waves) if (x === null) SB.waves.delete(k); if (!UI.sheet) renderView(); }

const insYours = () => [...SAMPLES.values()].filter(s => s.zn && !s.builtin).sort((a, b) => (b.added || 0) - (a.added || 0));
function insUse(pi, key) { const pr = IN_PRESETS.find(p => p.ins === key), r = SAMPLES.get(key); applySynthPreset(pi, pr || insPreset(r ? r.name : insName(key), key, r && r.inf)); }
function openInsPicker(pi) { const S = synOf(pi), cur = S.ins;
  openSheet('Instrument', card => { const g = h('div', 'g2'); g.append(btn('Open SoundFont…', () => { closeSheet(); sfPick(pi); }), btn('Find SoundFonts', () => window.open(SF_SITE, '_blank', 'noopener'))); card.append(g);
    if (SFB.bank) card.append(btn(esc(SFB.bank.title), () => { closeSheet(); openSfList(pi); }, 'btn wide'));
    const gs = [], add = (n, rows) => { if (rows.length) gs.push([n, rows]); }; add('Yours', insYours().map(s => osItem(esc(s.name), cur === s.id, () => { closeSheet(); insUse(pi, s.id); })));
    for (const grp of INS_GROUPS) add(grp, insList().filter(x => x.g === grp).map(it => osItem(esc(it.n), cur === it.key, () => { closeSheet(); insUse(pi, it.key); })));
    if (cur && cur.startsWith('i:')) add('This song', [osItem(esc(insName(cur)), true, () => closeSheet())]);
    card.append(osTree(gs, 'ins', 2)); const on = card.querySelector('.li.on'); if (on) setTimeout(() => on.scrollIntoView({ block: 'center' }), 0); }); }

function sfPick(pi) { ensureAudio(); const inp = h('input'); inp.type = 'file'; inp.hidden = true; document.body.append(inp);   // no list of kinds: iOS greys out files it has no name for
  inp.onchange = async () => { const f = inp.files && inp.files[0]; inp.remove(); if (f) await sfLoad(pi, f); }; inp.click(); }
async function sfLoad(pi, f) { const slow = setTimeout(() => toast('Opening…'), 300);
  try { if (/\.zip$/i.test(f.name)) { const z = await zipIndex(f), k = [...z.keys()].find(n => /\.sf[23]$/i.test(n) && !/__MACOSX/.test(n)); if (!k) throw new Error('There’s no SoundFont in that zip'); const e = z.get(k), v = new DataView(await f.slice(e.at, e.at + 30).arrayBuffer()), a = e.at + 30 + v.getUint16(26, true) + v.getUint16(28, true), raw = f.slice(a, a + e.packed); f = Object.assign(e.method === 8 ? await new Response(raw.stream().pipeThrough(new DecompressionStream('deflate-raw'))).blob() : raw, { nm: k.split('/').pop() }); }
    const nm = f.nm || f.name || 'SoundFont', B = await sfOpen(f); B.title = tfName(nm.replace(/\.[a-z0-9]{2,4}$/i, ''), 40) || tfName(B.name, 40) || 'SoundFont'; SFB.bank = B; clearTimeout(slow); if (/…/.test(INFO.last || '') && INFO.el) noteDone(); openSfList(pi); }
  catch (e) { clearTimeout(slow); console.warn('soundfont', e); alertNote(/^That|^There/.test(e.message) ? e.message + '.' : 'That file couldn’t be read.'); } }
const GM_KINDS = ['Piano', 'Mallets', 'Organ', 'Guitar', 'Bass', 'Strings', 'Ensemble', 'Brass', 'Reed', 'Pipe', 'Synth lead', 'Synth pad', 'Synth effects', 'World', 'Percussion', 'Sound effects'];
// its sounds in groups: by family where it follows the General MIDI order, else by bank
function sfGroups(B) { const gs = new Map(), gm = B.list.filter(x => x.bank === 0).length >= 100, many = new Set(B.list.map(x => x.bank)).size > 1; for (const x of B.list) { const g = x.bank === 128 ? 'Drum kits' : gm ? (x.bank ? 'Variations: ' : '') + GM_KINDS[Math.min(15, x.prog >> 3)] : many ? 'Bank ' + x.bank : B.list.length > 60 ? `${(x.prog >> 4) * 16 + 1} to ${(x.prog >> 4) * 16 + 16}` : 'Sounds'; if (!gs.has(g)) gs.set(g, []); gs.get(g).push(x); } return [...gs]; }
function openSfList(pi) { const B = SFB.bank, was = JSON.stringify({ pad: P.pads[pi], fx: P.chans[pi].fx, pfx: P.chans[pi].pfx }), rows = new Map(); let got = null, first = true, run = 0;
  const drop = () => { if (got && !P.pads.some(p => insOf(p) === got.id)) { SAMPLES.delete(got.id); send({ t: 'sampleDel', key: got.id }); ENG.sent.delete(got.id); ENG.sent.delete('Z' + got.id); } };
  const pick = async x => { const me = ++run; for (const [k, b] of rows) b.classList.toggle('on', k === x.i); const b = rows.get(x.i); b.classList.add('busy');
    try { const q = await sfBake(B, x.i, vorbisDecode); if (me !== run || !UI.sheet) return; const id = 'u:' + uid(), old = got; got = Object.assign({ id, added: Date.now() }, q, { name: tfName(q.name, 24) || 'Sound' }); delete got.cuts; SAMPLES.set(id, got); if (first) pushUndo('all'); first = false; const u = UNDO.length; applySynthPreset(pi, insPreset(got.name, id, got.inf)); while (UNDO.length > u) UNDO.pop();
      if (old) { const keep = got; got = old; drop(); got = keep; } }
    catch (e) { console.warn('soundfont', e); if (me === run) toast(/^That/.test(e.message) ? e.message : 'That sound couldn’t be read'); } finally { b.classList.remove('busy'); } };
  const done = () => { run++; if (got && P.pads.some(p => insOf(p) === got.id)) { DB.put('samples', got.id, got); markDirty(); hint(got.name + ' kept'); } };
  openSheet(B.title, card => { rows.clear(); const back = () => { const o = JSON.parse(was); run++; if (got) { P.pads[pi] = o.pad; P.chans[pi].fx = o.fx; P.chans[pi].pfx = o.pfx; drop(); got = null; syncChan(pi); syncPad(pi); } closeSheet(); renderAll(); };
    const end = card.querySelector(':scope > .shBtns'); end.replaceChildren(btn('Cancel', back), btn('Keep', closeSheet, 'btn shClose'));
    const gs = sfGroups(B).map(([n, l]) => [n, l.map(x => { const b = osItem(esc(x.n), false, () => pick(x)); rows.set(x.i, b); return b; })]); card.append(osTree(gs, 'sf:' + B.title, 2)); }, done); }
