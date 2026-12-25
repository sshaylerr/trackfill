/* ---------- SoundFonts that stay in the app ----------
   Keep all copies the whole file in, so every sound of it is there for any song, with no file to find again and no connection. It lies in a store of its own,
   a megabyte a piece, and only the pieces a sound needs are read. A song still carries the sounds it uses, so taking a file out again changes no song.
   A sound's id is made from what is in the file and its place there (u:f<file>_<place>): picked twice it is the same sound, and one that isn't in memory is made
   again from its file. What was only tried is never written to the device. */
const SFK = { db: null, files: [], open: new Map(), busy: null }, SF_PIECE = 1 << 20;
const sfkOpen = () => SFK.db || (SFK.db = new Promise((res, rej) => { const r = indexedDB.open('trackfill-soundfonts', 1);
  r.onupgradeneeded = () => { for (const n of ['files', 'pieces']) if (!r.result.objectStoreNames.contains(n)) r.result.createObjectStore(n); };
  r.onsuccess = () => { const d = r.result; d.onversionchange = () => { d.close(); SFK.db = null; }; d.onclose = () => { SFK.db = null; }; res(d); }; r.onerror = () => rej(r.error); r.onblocked = () => rej(new Error('blocked')); }).catch(e => { SFK.db = null; throw e; }));
async function sfkDo(store, mode, fn) { for (let again = 0; ; again = 1) { try { const db = await sfkOpen();
      return await new Promise((res, rej) => { const tx = db.transaction(store, mode, { durability: 'relaxed' }), q = fn(tx.objectStore(store)); tx.oncomplete = () => res(q && q.result); tx.onerror = tx.onabort = () => rej(tx.error || new Error('not stored')); }); }
    catch (e) { if (again || !/InvalidState|Unknown/.test(e.name)) throw e; SFK.db = null; } } }   // a phone may drop the connection while the app sleeps: once more, with a new one
const sfkWipe = id => sfkDo('pieces', 'readwrite', s => s.delete(IDBKeyRange.bound([id, 0], [id, Infinity])));
// the files there are, newest first; pieces of a copy that never finished go
async function sfkLoad() { try { const all = (await sfkDo('files', 'readonly', s => s.getAll())) || []; SFK.files = all.filter(f => f && typeof f.id === 'string' && f.size > 0 && Array.isArray(f.list) && f.list.length).sort((a, b) => b.added - a.added); SFK.files.forEach(sfkFold);
    sfkDo('pieces', 'readonly', s => s.getAllKeys()).then(ks => { for (const id of new Set((ks || []).map(k => k[0]))) if (!sfkGet(id) && !(SFK.busy && SFK.busy.id === id)) sfkWipe(id).catch(() => {}); }).catch(() => {}); } catch (e) { console.warn('soundfonts', e); SFK.files = []; } }
const sfkGet = id => SFK.files.find(f => f.id === id) || null;
const sfkFold = f => OS_SHUT.add('snd:' + f.title);   // on the Sounds page a file starts folded: some hold a thousand sounds
// two files of the same name, or one named like a group of the Sounds page, stay apart
const sfkTitle = t => { const no = new Set(['Yours', 'Drum & bass', 'Other styles', ...PACKS.map(p => p[0]), ...SFK.files.map(f => f.title)]); let n = t; for (let k = 2; no.has(n); k++) n = t + ' ' + k; return n; };
// a file in the store, read like any other: slice(a, b).arrayBuffer(). The last few pieces stay at hand, because a sound's waves lie side by side
function sfkFile(id, size) { const near = new Map(), piece = n => { let p = near.get(n); if (p) near.delete(n); else { p = sfkDo('pieces', 'readonly', s => s.get([id, n])).then(b => { if (!b) throw new Error('That SoundFont is incomplete'); return b; }); p.catch(() => near.delete(n)); } near.set(n, p); if (near.size > 6) near.delete(near.keys().next().value); return p; };
  const at = v => Math.max(0, Math.min(size, v)); return { size, slice(a, b = size) { a = at(a); b = Math.max(a, at(b)); return { size: b - a, async arrayBuffer() { const out = new Uint8Array(b - a);
    for (let n = Math.floor(a / SF_PIECE); n * SF_PIECE < b; n++) { const o = n * SF_PIECE, u = new Uint8Array(await piece(n)), s = Math.max(a, o), e = Math.min(b, o + u.length); if (e > s) out.set(u.subarray(s - o, e - o), s - a); } return out.buffer; } }; } }; }
// copies an open one in, a piece at a time, so its size never matters to the memory; it is listed once every piece is there
async function sfkKeep(B, say) { const id = B.id, f = B.file, n = Math.ceil(f.size / SF_PIECE); if (sfkGet(id)) return sfkGet(id); if (SFK.busy) { await SFK.busy.job.catch(() => {}); if (sfkGet(id)) return sfkGet(id); }
  const put = (store, v, k) => sfkDo(store, 'readwrite', s => s.put(v, k)).catch(e => { throw new Error(/Quota/.test(e.name) ? 'room' : 'store'); });
  const job = (async () => { let est = null; try { est = await navigator.storage.estimate(); } catch (e) {} if (est && est.quota && est.quota - est.usage < f.size * 1.05 + 2e7) throw new Error('room');
    try { for (let i = 0; i < n; i++) { const b = await f.slice(i * SF_PIECE, Math.min(f.size, (i + 1) * SF_PIECE)).arrayBuffer(); await put('pieces', b, [id, i]); if (say) say((i + 1) / n); }
      const rec = { id, title: B.title = sfkTitle(B.title), size: f.size, added: Date.now(), list: B.list.map(x => [x.n, x.bank, x.prog]) }; await put('files', rec, id); SFK.files.unshift(rec); sfkFold(rec); B.file = sfkFile(id, f.size); return rec; }
    catch (e) { sfkWipe(id).catch(() => {}); throw e; } })();
  SFK.busy = { id, job }; try { return await job; } finally { SFK.busy = null; } }
// takes one out. The sounds this song uses are its own from here on; other songs have theirs already
async function sfkRemove(id) { await sfStore(P, true, id); for (const k of [...SFN.keys()]) if (sfAt(k).id === id) sfDrop(k); SFK.files = SFK.files.filter(f => f.id !== id); SFK.open.delete(id); if (SFB.bank && SFB.bank.id === id) SFB.bank = null;
  await sfkDo('files', 'readwrite', s => s.delete(id)); await sfkWipe(id); }
const sfkMB = n => (n / 1e6 < 1 ? '1' : (n / 1e6).toFixed(0)) + ' MB';

/* ----- its sounds ----- */
const sfKey = (id, i) => 'u:f' + id + '_' + i.toString(36), sfAt = key => { const m = /^u:f([0-9a-z]{4,16})_([0-9a-z]{1,5})$/.exec(key || ''); return m ? { id: m[1], i: parseInt(m[2], 36) } : null; };
const sfOpenNow = id => SFB.bank && SFB.bank.id === id ? SFB.bank : null, sfList = id => { const B = sfOpenNow(id), f = sfkGet(id); return B ? B.list : f ? f.list.map(([n, bank, prog], i) => ({ i, n, bank, prog })) : null; };
const sfHas = key => { const a = sfAt(key); return !!a && !!(sfkGet(a.id) || sfOpenNow(a.id)); };   // its file is here, so it can be made again
const insAway = key => !!key && !SAMPLES.has(key) && (key.startsWith('n:') || sfHas(key));   // not in memory, but on hand
function sfBankOf(id) { const B = sfOpenNow(id); if (B) return Promise.resolve(B); if (SFK.open.has(id)) return SFK.open.get(id); const f = sfkGet(id); if (!f) return Promise.reject(new Error('gone'));
  const p = sfOpen(sfkFile(id, f.size)).then(B => Object.assign(B, { id, title: f.title })); p.catch(() => SFK.open.delete(id)); SFK.open.set(id, p); if (SFK.open.size > 3) SFK.open.delete(SFK.open.keys().next().value); return p; }
async function sfMake(key, stop) { const a = sfAt(key), q = await sfBake(await sfBankOf(a.id), a.i, vorbisDecode, SF_FRAMES, 0, stop); delete q.cuts; return Object.assign({ id: key, added: Date.now() }, q, { name: tfName(q.name, 24) || 'Sound' }); }
// Sounds made since the app opened, and whether they are on the device yet. The ones on a pad go there with the song; of the ones only tried, the last few stay in memory.
const SFN = new Map(), sfWorn = () => { const s = new Set(); for (const p of P.pads) if (p.syn && p.syn.ins) s.add(p.syn.ins); return s; };
function sfDrop(k) { SAMPLES.delete(k); ENG.sent.delete('Z' + k); if (SFN.get(k)) DB.del('samples', k); SFN.delete(k); }
function sfTidy(room = 24e6) { if (!SFN.size) return; const on = sfWorn(), was = (SFB.was || '') + (SB.keep ? SB.keep.pad : ''), idle = [...SFN.keys()].filter(k => !on.has(k) && !was.includes('"' + k + '"')); let by = 0;
  for (const k of idle.reverse()) { const s = SAMPLES.get(k); by += s ? s.data.byteLength : 0; if (!s || by > room) sfDrop(k); } }
// writes the sounds a song uses. pin: something else counts on them now (a template, a kit, a copy, a preset), so they stay whatever this song does next
async function sfStore(p, pin, only) { for (const pd of (p && p.pads) || []) { const k = pd && pd.syn && pd.syn.ins, s = SFN.has(k) && SAMPLES.get(k); if (!s || only && sfAt(k).id !== only) continue; if (!SFN.get(k)) { SFN.set(k, true); await DB.put('samples', k, s); } if (pin) SFN.delete(k); } }
function sfLeave() { const on = sfWorn(); for (const k of [...SFN.keys()]) { if (!on.has(k)) sfDrop(k); SFN.delete(k); } }   // the song closes: its sounds are written, the rest go
// once in a while: sounds of files that are here, which no song uses any more, are let go. They can be made again
async function sfSweepUp() { const mine = [...SAMPLES.keys()].filter(k => !SFN.has(k) && sfAt(k) && sfkGet(sfAt(k).id)); if (!mine.length || T.playing) return 0; const used = await projUses(); let n = 0; for (const k of mine) if (!used.has(k) && !SFN.has(k)) { SAMPLES.delete(k); DB.del('samples', k); n++; } return n; }

/* ----- the app's own instruments, all at once: into the place where the ones you pick are kept (web/sw.js) ----- */
const INSC = { has: 0, busy: false }, insCaches = () => typeof caches !== 'undefined' && navigator.serviceWorker && navigator.serviceWorker.controller ? caches.open('trackfill-snd') : null;
async function insCount() { try { const c = await insCaches(); INSC.has = c ? (await c.keys()).filter(r => /\/snd\/[a-z0-9]+\.ins$/.test(r.url)).length : INS_BANK.length; } catch (e) { INSC.has = INS_BANK.length; } return INSC.has; }   // (where nothing is kept there is nothing to offer)
async function insLoadAll(say) { if (INSC.busy) return false; INSC.busy = true; try { const c = await insCaches(), left = []; for (const [id] of INS_BANK) if (!(await c.match('snd/' + id + '.ins'))) left.push(id); let n = INS_BANK.length - left.length; const one = async () => { for (let id; (id = left.shift());) { const r = await fetch('snd/' + id + '.ins'); if (!r.ok) throw new Error('answer ' + r.status); await c.put('snd/' + id + '.ins', r); INSC.has = ++n; if (say) say(n / INS_BANK.length); } };
    await Promise.all([one(), one(), one()]); await insCount(); return true; } finally { INSC.busy = false; } }
