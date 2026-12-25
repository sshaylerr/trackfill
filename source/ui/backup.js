/* ---------- backups: every project and template, your sounds, your drums and synth presets ----------
   A backup is a zip: backup.json lists what is inside, each project is a small file of its own and each sound an ordinary WAV.
   It is written a megabyte at a time, by a worker, straight to the device's storage, so a big library needs no more memory than a
   small one (a phone closes a page that asks for too much). Past 64 MB it is cut into parts, because a phone loads a file whole to
   share it; every part restores on its own. Backups from before 2026-12-24 (one .json file) still open. */
const BK_PART = 64e6, BK_STEP = 1 << 20, BK = { busy: null, asked: false, stamp: null, reading: false, have: new Map() };

// a zip written as it goes. sink.put(bytes, own) adds bytes (own: the sink may keep them), sink.patch(bytes, at, head) fills in an entry's
// checksum once its bytes are through. The worker runs this same function from its source text, so it uses nothing from outside itself.
function zipStream(sink) {
  const T = new Int32Array(256), enc = new TextEncoder(), dir = [], d = new Date(); let off = 0, cur = null;
  const day = (d.getFullYear() - 1980) << 9 | (d.getMonth() + 1) << 5 | d.getDate(), time = d.getHours() << 11 | d.getMinutes() << 5 | d.getSeconds() >> 1;
  for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xEDB88320 ^ (c >>> 1) : c >>> 1; T[n] = c; }
  const put = (u, own) => { sink.put(u, own); off += u.length; };
  return {
    open(name, size) { const nm = enc.encode(name), hd = new Uint8Array(30 + nm.length), v = new DataView(hd.buffer);
      v.setUint32(0, 0x04034b50, true); v.setUint16(4, 20, true); v.setUint16(6, 0x0800, true); v.setUint16(10, time, true); v.setUint16(12, day, true); v.setUint32(18, size, true); v.setUint32(22, size, true); v.setUint16(26, nm.length, true); hd.set(nm, 30);
      cur = { nm, hd, size, at: off, crc: -1, got: 0 }; put(hd, true); },
    data(u) { let c = cur.crc; for (let i = 0; i < u.length; i++) c = T[(c ^ u[i]) & 255] ^ (c >>> 8); cur.crc = c; cur.got += u.length; put(u); },
    close() { if (cur.got !== cur.size) throw new Error('a sound changed while it was being copied'); cur.crc = ~cur.crc >>> 0;
      const c = new Uint8Array(4); new DataView(c.buffer).setUint32(0, cur.crc, true); sink.patch(c, cur.at + 14, cur.hd); cur.hd = null; dir.push(cur); cur = null; },
    end() { const at = off;
      for (const e of dir) { const u = new Uint8Array(46 + e.nm.length), v = new DataView(u.buffer); v.setUint32(0, 0x02014b50, true); v.setUint16(4, 20, true); v.setUint16(6, 20, true); v.setUint16(8, 0x0800, true); v.setUint16(12, time, true); v.setUint16(14, day, true);
        v.setUint32(16, e.crc, true); v.setUint32(20, e.size, true); v.setUint32(24, e.size, true); v.setUint16(28, e.nm.length, true); v.setUint32(42, e.at, true); u.set(e.nm, 46); put(u, true); }
      const size = off - at, u = new Uint8Array(22), v = new DataView(u.buffer); v.setUint32(0, 0x06054b50, true); v.setUint16(8, dir.length, true); v.setUint16(10, dir.length, true); v.setUint32(12, size, true); v.setUint32(16, at, true); put(u, true); } };
}
const BK_WORKER = () => `${zipStream}
let z, h, f, pos = 0;
const ops = {
  async start(m) { const d = await (await navigator.storage.getDirectory()).getDirectoryHandle('backup', { create: true }); f = await d.getFileHandle(m.file, { create: true }); h = await f.createSyncAccessHandle(); await h.truncate(0); pos = 0;
    z = zipStream({ put(u) { for (let o = 0; o < u.length;) { const n = h.write(u.subarray(o), { at: pos }); if (!(n > 0)) throw new Error('storage full'); o += n; pos += n; } }, patch(u, at) { h.write(u, { at }); } }); },
  open(m) { z.open(m.name, m.size); },
  data(m) { z.data(m.u.subarray(0, m.n)); return m.u; },
  close() { z.close(); },
  async end() { z.end(); await h.flush(); await h.close(); h = null; return f.getFile(); } };
onmessage = async e => { try { const r = await ops[e.data.op](e.data); postMessage({ ok: true, r }, r instanceof Uint8Array ? [r.buffer] : []); }
  catch (err) { try { if (h) await h.close(); } catch (x) {} h = null; postMessage({ ok: false, msg: String(err && err.message || err) }); } };`;

// one file. fill(z) writes what belongs in it, through a worker onto the device's storage; where that isn't allowed, or it runs out of
// room there, fill runs again and the pieces go to the browser one by one instead
async function bkFile(file, fill) {
  if (typeof Worker !== 'undefined' && navigator.storage && navigator.storage.getDirectory) {
    let w = null, url = null;
    try { url = URL.createObjectURL(new Blob([BK_WORKER()], { type: 'text/javascript' })); w = new Worker(url); let buf = new Uint8Array(BK_STEP);   // one buffer goes back and forth, so nothing piles up
      const ask = (op, m, move) => new Promise((res, rej) => { const t = setTimeout(() => rej(new Error('no answer')), 30000);
        w.onmessage = e => { clearTimeout(t); if (e.data.ok) res(e.data.r); else rej(new Error(e.data.msg)); }; w.onerror = e => { clearTimeout(t); rej(new Error(e.message || 'no worker')); }; w.postMessage(Object.assign({ op }, m), move || []); });
      await ask('start', { file });
      await fill({ open: (name, size) => ask('open', { name, size }), close: () => ask('close'),
        async data(u) { for (let o = 0; o < u.length; o += BK_STEP) { const n = Math.min(BK_STEP, u.length - o); buf.set(u.subarray(o, o + n)); buf = await ask('data', { u: buf, n }, [buf.buffer]); } } });
      const f = await ask('end'), v = new DataView(await f.slice(-22).arrayBuffer());
      if (v.byteLength === 22 && v.getUint32(0, true) === 0x06054b50) return f;
    } catch (e) { console.warn('backup: not written to storage (' + e.message + ')'); } finally { if (w) w.terminate(); if (url) URL.revokeObjectURL(url); }
    try { await (await (await navigator.storage.getDirectory()).getDirectoryHandle('backup')).removeEntry(file); } catch (e) {} }   // what was written of it gives its room back
  const bits = [], z = zipStream({ put(u, own) { bits.push(own ? u : new Blob([u])); }, patch(u, at, head) { head.set(u, 14); } });
  await fill({ open: async (name, size) => z.open(name, size), close: async () => z.close(),
    async data(u) { for (let o = 0; o < u.length; o += BK_STEP) { z.data(u.subarray(o, o + BK_STEP)); await new Promise(r => setTimeout(r, 0)); } } });
  z.end(); return new Blob(bits, { type: 'application/zip' });
}
// clears the copies kept in storage: one backup's, or all but the newest one's
async function bkClean(only) { try { const d = await (await navigator.storage.getDirectory()).getDirectoryHandle('backup'), all = []; for await (const k of d.keys()) all.push(k);
  for (const k of all) if (only ? k.startsWith(only) : !BK.stamp || !k.startsWith(BK.stamp)) await d.removeEntry(k).catch(() => {}); } catch (e) {} }
const bkGone = () => { const s = BK.stamp; if (s) setTimeout(() => bkClean(s), 5 * 60000); };   // handed over: its copy goes once whatever took it has surely finished reading

function wavHead(bytes, sr, ch) { const u = new Uint8Array(44), v = new DataView(u.buffer), ws = (o, t) => { for (let i = 0; i < 4; i++) u[o + i] = t.charCodeAt(i); };
  ws(0, 'RIFF'); v.setUint32(4, 36 + bytes, true); ws(8, 'WAVE'); ws(12, 'fmt '); v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, ch, true); v.setUint32(24, sr, true); v.setUint32(28, sr * ch * 2, true); v.setUint16(32, ch * 2, true); v.setUint16(34, 16, true); ws(36, 'data'); v.setUint32(40, bytes, true); return u; }
const bkSafe = (s, n) => String(s || '').replace(/[\\/:*?"<>|\u0000-\u001f]+/g, '-').slice(0, n).replace(/^[. ]+|[. ]+$/g, '') || 'Untitled';
const bkDate = () => { const d = new Date(), z = n => String(n).padStart(2, '0'); return `${d.getFullYear()}-${z(d.getMonth() + 1)}-${z(d.getDate())}`; };
// a sound as the list in a backup describes it (session-only renders and built-in sounds are never written)
const bkSound = (s, file) => ({ id: s.id, file, name: s.name, sr: s.sr, ch: s.ch, frz: !!s.frz, wt: s.wt || 0, folder: s.folder || '', tags: s.tags || [], atags: s.atags || [], aud: !!s.aud, added: s.added || 0, zn: s.zn, inf: s.inf });

// what: 'all', or 'project' for the open one and the sounds it uses. Gives { files, n: projects inside }
async function bkBuild(what, onP) {
  const all = what === 'all', enc = new TextEncoder(), saved = new Date().toISOString(), stamp = BK.stamp = Date.now().toString(36) + '-', base = all ? 'turbotrack-backup-' + bkDate() : slug(P.name) + '-project';
  await bkClean(); const list = all ? await DB.all('pmeta') : []; if (!list.some(m => m && m.id === PROJ.id)) list.push(Object.assign(projMeta(P), { id: PROJ.id, created: PROJ.created, modified: Date.now() }));   // a browser that keeps nothing still gets the open project
  const mine = (all ? [...SAMPLES.values()] : [...usedSampleIds()].map(id => SAMPLES.get(id))).filter(s => s && String(s.id).startsWith('u:') && s.data instanceof Int16Array && s.data.length).sort((a, b) => (a.added || 0) - (b.added || 0));
  const parts = [[]]; let size = 0; for (const s of mine) { const b = s.data.byteLength; if (size && size + b > BK_PART) { parts.push([]); size = 0; } parts[parts.length - 1].push(s); size += b; }
  const total = mine.reduce((a, s) => a + s.data.byteLength, 0), files = []; let done = 0, shown = -1, n = 0;
  for (let i = 0; i < parts.length; i++) { const from = done;
    const f = await bkFile(`${stamp}${i + 1}.zip`, async z => { done = from; n = i ? n : 0;
      const put = async (name, o) => { const u = enc.encode(JSON.stringify(o)); await z.open(name, u.length); await z.data(u); await z.close(); };
      const ix = { format: 'trackfill-zip', kind: what, version: PROJECT_VERSION, saved, part: i + 1, parts: parts.length, projects: [], sounds: [] };
      if (!i) { for (const m of list) { const d = m.id === PROJ.id ? P : ((await DB.get('projects', m.id)) || {}).data; if (!d) continue; const file = `projects/${String(++n).padStart(3, '0')} ${bkSafe(m.name, 40)}.json`; await put(file, d); ix.projects.push({ file, meta: m }); }
        if (all) { ix.userDrums = (await DB.get('kv', 'userDrums')) || []; ix.synPresets = (await DB.get('kv', 'synPresets')) || []; ix.wtBrowse = (await DB.get('kv', 'wtBrowse')) || null; } }
      let k = 0; for (const s of parts[i]) { const d = s.data, dir = s.folder ? s.folder.split('/').map(x => bkSafe(x, 30)).join('/') + '/' : '', file = `sounds/${dir}${String(++k).padStart(4, '0')} ${bkSafe(s.name, 40)}.wav`;
        await z.open(file, 44 + d.byteLength); await z.data(wavHead(d.byteLength, s.sr, s.ch)); await z.data(new Uint8Array(d.buffer, d.byteOffset, d.byteLength)); await z.close(); ix.sounds.push(bkSound(s, file));
        done += d.byteLength; const p = Math.floor(done / total * 20) * 5; if (onP && p > shown) onP(shown = p); }
      await put('backup.json', ix); });
    files.push(new File([f], base + (parts.length > 1 ? `-${i + 1}-of-${parts.length}` : '') + '.zip', { type: 'application/zip' })); }
  return { files, n };
}
async function buildBackup(what = 'all', onP) { while (BK.busy) await BK.busy.catch(() => {}); AB.ready = null; const p = BK.busy = bkBuild(what, onP); try { return await p; } finally { BK.busy = null; } }

// hands the files over: one tap each (an iPhone only lets a page save a file from a tap, and one at a time). done runs once every one has gone
const bkMB = f => (f.size / 1e6).toFixed(f.size < 1e7 ? 1 : 0) + ' MB';
async function bkGive(f) { return (await capDownloads()) ? saveFile(f.name, f) : handFile(f); }
function bkParts(b, done) { const n = b.files.length, gone = new Set(); noteDone();
  openSheet(n > 1 ? 'Save the backup' : 'Ready to save', card => { const st = h('div', 'stack'); card.append(st);
    b.files.forEach((f, i) => { const x = btn(`${n > 1 ? `Part ${i + 1} of ${n}` : 'Save or share'} <span class="lsub">${bkMB(f)}</span>`, async () => { if (await bkGive(f) === false) return;
      gone.add(i); x.querySelector('.lsub').textContent = 'Saved'; x.classList.remove('hot'); if (gone.size < n) return; bkGone(); if (done) done(); if (card.isConnected && UI.sheet) closeSheet(); hint('Backup saved'); }, 'btn hot'); x.style.minHeight = '56px'; st.append(x); });
    st.append(h('p', 'note', n > 1 ? 'Save every part. Together they are the whole backup.' : esc(b.files[0].name))); }); }
async function bkOffer(b, done) { if (b.files.length > 1 || !(await capDownloads())) return bkParts(b, done); if (await bkGive(b.files[0]) === false) return; bkGone(); if (done) done(); }
async function bkRun(what, done) { if (BK.asked) return; BK.asked = true; const say = (what === 'all' ? 'Backup' : 'Project file') + '…'; toast(say);
  try { if (what === 'all') await projSave(); await bkOffer(await buildBackup(what, p => toast(`${say} ${p}%`)), done); } catch (e) { console.error(e); alertNote('Couldn\'t make the file: ' + e.message); } BK.asked = false; }
const backupAll = () => bkRun('all', abDone), saveBackup = () => bkRun('project');

/* ---------- auto backup (optional): once a day or once a week, if anything changed, a backup is made in the background while nothing
   plays, then offered with one tap. Off by default. ---------- */
const AB = { every: 'off', last: 0, changed: 0, ready: null, busy: false, offered: 0 };
// the reference track (since replaced): clear the files it kept on the device
async function refCleanup() { bkClean(); if (!DB.ok || !DB.db) return; const keys = await DB.req('kv', 'readonly', s => s.getAllKeys()).catch(() => null); if (keys) for (const k of keys) if (typeof k === 'string' && k.startsWith('ref:')) DB.del('kv', k); }
async function abLoad() { const r = await DB.get('kv', 'autoBackup'); if (r && typeof r === 'object') { AB.every = ['off', 'day', 'week'].includes(r.every) ? r.every : 'off'; AB.last = +r.last || 0; AB.changed = +r.changed || 0; } }
const abStore = () => DB.put('kv', 'autoBackup', { every: AB.every, last: AB.last, changed: AB.changed });
function abTouched() { const n = Date.now(); if (n - AB.changed > 60000) { AB.changed = n; abStore(); } AB.ready = null; }   // something was saved (written at most once a minute)
function abDone() { AB.last = Date.now(); AB.ready = null; abStore(); }
const abDue = () => AB.every !== 'off' && AB.changed > AB.last && Date.now() - AB.last >= (AB.every === 'day' ? 20 * 36e5 : 6.5 * 864e5);
async function abTick() { if (!abDue() || AB.busy || BK.asked || T.playing || UI.sheet || document.visibilityState !== 'visible' || Date.now() - AB.offered < 3 * 36e5) return;
  AB.busy = true; try { await projSave(); const b = AB.ready || await buildBackup(); AB.ready = b;
    if (T.playing || UI.sheet || BK.asked) return;   // started playing or opened something meanwhile: offered at the next quiet moment
    AB.offered = Date.now(); openSheet('Backup ready', card => { const st = h('div', 'stack'); card.append(st);
      st.append(h('p', 'note', `${b.n} project${b.n === 1 ? '' : 's'}, your sounds, drums and presets: ${bkMB({ size: b.files.reduce((a, f) => a + f.size, 0) })}.` + (AB.last ? ' Last backup ' + ago(AB.last) + '.' : '')));
      const g = h('div', 'g2'); g.append(btn('Later', () => closeSheet()), btn('Save backup', async () => { closeSheet(); if (b.files.length > 1) return bkParts(b, abDone); if (await bkGive(b.files[0]) !== false) { bkGone(); abDone(); } }, 'btn hot')); st.append(g); });
  } catch (e) { console.warn('auto backup', e); } finally { AB.busy = false; } }

/* ---------- opening them again ---------- */
function b64ToI16(b) { const s = atob(b), u = new Uint8Array(s.length); for (let i = 0; i < s.length; i++) u[i] = s.charCodeAt(i); return new Int16Array(u.buffer); }
// a sound from a backup file: only your own sounds (u:…) are taken, never over one you already have, and only if it adds up
function sampleFromFile(id, s) { if (!/^u:[A-Za-z0-9_-]{1,40}$/.test(id) || SAMPLES.has(id) || !s || typeof s !== 'object') return null;
  const sr = +s.sr, ch = s.data ? s.ch | 0 : Array.isArray(s.chans) ? s.chans.length : 0; if (!(sr >= 8000 && sr <= 192000) || !(ch === 1 || ch === 2)) return null;
  let data; try { if (s.data instanceof Int16Array) data = s.data; else if (typeof s.data === 'string') data = b64ToI16(s.data); else if (Array.isArray(s.chans) && s.chans.every(b => typeof b === 'string')) { const chans = s.chans.map(b => { const i16 = b64ToI16(b), f32 = new Float32Array(i16.length); for (let i = 0; i < i16.length; i++) f32[i] = i16[i] / 32768; return f32; }); data = interleave(chans, chans[0].length); } } catch (e) { return null; }
  if (!data || !data.length || data.length % ch) return null;
  const rec = { id, name: tfName(s.name, 24) || 'Sound', sr, ch, frames: data.length / ch, data, added: +s.added > 0 ? +s.added : Date.now() }; if (s.frz === true || (s.frz && typeof s.frz === 'object')) rec.frz = s.frz;
  const wt = s.wt | 0; if (wt >= 1 && wt <= 64 && ch === 1 && data.length === wt * 2048) rec.wt = wt;   // a wavetable comes back as a wavetable, in its folder with its tags
  const tags = a => Array.isArray(a) ? a.filter(t => typeof t === 'string').slice(0, 40).map(t => tfName(t, 20)).filter(Boolean) : [];
  if (typeof s.folder === 'string' && s.folder) rec.folder = s.folder.split('/').map(p => tfName(p, 30)).filter(Boolean).slice(0, 6).join('/'); rec.tags = tags(s.tags); rec.atags = tags(s.atags); if (s.aud) rec.aud = 1;
  if (s.zn) { const z = ch === 1 && insZonesClean(s.zn, rec.frames); if (!z) return null; rec.zn = z; const f = s.inf && typeof s.inf === 'object' ? s.inf : {}, v = f.vib, num = (x, lo, hi, d) => typeof x === 'number' && isFinite(x) ? clamp(x, lo, hi) : d; rec.inf = { rel: num(f.rel, 0, 10, .1), drum: f.drum ? 1 : 0, vib: v && typeof v === 'object' ? { hz: num(v.hz, .1, 20, 5), c: num(v.c, -200, 200, 0), dl: num(v.dl, 0, 10, 0) } : null }; }   // an instrument from a SoundFont, with its zones
  return rec; }
// a zip's contents, from the list at its end; then one entry at a time, checked against its checksum. Nothing bigger than one sound is ever loaded
async function zipIndex(f) { const v = new DataView(await f.slice(Math.max(0, f.size - 65557)).arrayBuffer()); let e = -1; for (let i = v.byteLength - 22; i >= 0; i--) if (v.getUint32(i, true) === 0x06054b50) { e = i; break; }
  if (e < 0) throw new Error('it is incomplete'); const n = v.getUint16(e + 10, true), size = v.getUint32(e + 12, true), at = v.getUint32(e + 16, true); if (at + size > f.size) throw new Error('it is incomplete');
  const c = new DataView(await f.slice(at, at + size).arrayBuffer()), dec = new TextDecoder(), out = new Map();
  for (let k = 0, p = 0; k < n && p + 46 <= size && c.getUint32(p, true) === 0x02014b50; k++) { const nl = c.getUint16(p + 28, true); if (p + 46 + nl > size) break;
    out.set(dec.decode(new Uint8Array(c.buffer, p + 46, nl)).normalize('NFC'), { method: c.getUint16(p + 10, true), crc: c.getUint32(p + 16, true), packed: c.getUint32(p + 20, true), size: c.getUint32(p + 24, true), at: c.getUint32(p + 42, true) }); p += 46 + nl + c.getUint16(p + 30, true) + c.getUint16(p + 32, true); }
  return out; }
async function zipRead(f, e) { if (!e || e.size > 1e9) return null; const v = new DataView(await f.slice(e.at, e.at + 30).arrayBuffer()); if (v.byteLength < 30 || v.getUint32(0, true) !== 0x04034b50) return null;
  const a = e.at + 30 + v.getUint16(26, true) + v.getUint16(28, true), raw = f.slice(a, a + e.packed);
  const b = e.method === 0 ? await raw.arrayBuffer() : e.method === 8 && typeof DecompressionStream !== 'undefined' ? await new Response(raw.stream().pipeThrough(new DecompressionStream('deflate-raw'))).arrayBuffer() : null;   // (a backup that was unpacked and zipped again is squeezed)
  return b && b.byteLength === e.size && crc32(new Uint8Array(b)) === e.crc ? b : null; }
// drums, synth presets and favourite tables join the ones already here
function restoreExtras(d) {
  if (Array.isArray(d.userDrums)) { let k = 0; for (const u of d.userDrums.slice(0, 500)) { if (!u || typeof u !== 'object') continue; const id = drumAddUser(u.mod, u.n, u.v, u.kind, u.x); if (id && !DRUM_MODS[u.mod].types[id].lib) { DRUM_MODS[u.mod].types[id].lib = true; k++; } } if (k) userDrumsSave(); }
  if (Array.isArray(d.synPresets) && typeof USER_PRESETS !== 'undefined') { const have = new Set(USER_PRESETS.map(x => JSON.stringify(x.syn))); let k = 0;
    for (const x of d.synPresets.slice(0, 1000)) if (x && x.n && x.syn && typeof x.syn === 'object' && !have.has(JSON.stringify(x.syn))) { USER_PRESETS.push(Object.assign({}, x, { n: tfName(x.n, 30), syn: normalizeSyn(x.syn) })); have.add(JSON.stringify(x.syn)); k++; } if (k) saveUserPresets(); }
  if (d.wtBrowse && typeof d.wtBrowse === 'object') { for (const k of (d.wtBrowse.fav || [])) if (typeof k === 'string') BR.fav.add(k); BR.recent = [...new Set(BR.recent.concat((d.wtBrowse.recent || []).filter(k => typeof k === 'string')))].slice(0, 30); brSave(); } }
// opens one backup, several, or every part of one: sounds first, then the projects, each as its own entry. Nothing already here is replaced
async function restoreFiles(files) { files.sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true })); toast('Opening…');
  const kind = m => m && (m.kind === 'template' || m.kind === 'kit') ? m.kind : 'project', text = async (f, e) => { const b = await zipRead(f, e); if (!b) throw new Error('it is damaged'); return JSON.parse(new TextDecoder().decode(b)); };
  const later = [], waits = new Set(); let snd = 0, bad = 0, n = 0, open = null, full = false; const one = async p => { if (open) { await projCreate(open); n++; } open = p; };   // several project files: the last one opens, the others join the list
  const take = async (id, s) => { const rec = sampleFromFile(id, s); if (!rec) return false; SAMPLES.set(id, rec); ENG.sent.delete(id); if (await DB.put('samples', id, rec)) snd++; else full = true; return true; };
  for (const f of files) { const u = new Uint8Array(await f.slice(0, 4).arrayBuffer());
    if (u[0] === 0x50 && u[1] === 0x4B) { const z = await zipIndex(f), top = [...z.keys()].find(k => /(^|\/)backup\.json$/.test(k) && !/__MACOSX/.test(k)); if (!top) throw new Error('not a TurboTrack 2000 backup');
      const dir = top.slice(0, -11), ix = await text(f, z.get(top)), at = x => z.get((dir + String(x && x.file)).normalize('NFC')); if (!ix || ix.format !== 'trackfill-zip') throw new Error('not a TurboTrack 2000 backup');
      const all = (Array.isArray(ix.sounds) ? ix.sounds : []).slice(0, 65535); let k = 0, shown = 0;
      for (const m of all) { const p = Math.floor(++k / all.length * 20) * 5; if (p > shown) toast(`Restoring… ${shown = p}%`); if (full) break; if (!m || SAMPLES.has(m.id)) continue;
        const b = await zipRead(f, at(m)); if (!b || b.byteLength < 46 || !(await take(String(m.id), Object.assign({}, m, { data: new Int16Array(b.slice(44)) })))) bad++; }
      if (ix.parts > 1) { const h0 = BK.have.get(ix.saved) || new Set(); h0.add(ix.part); BK.have.set(ix.saved, h0); waits.add(ix); }
      later.push(async () => { for (const x of (Array.isArray(ix.projects) ? ix.projects : [])) { const p = migrate(await text(f, at(x))); if (ix.kind === 'project') await one(p); else { await projCreate(p, kind(x.meta), x.meta); if (kind(x.meta) !== 'kit') n++; } } restoreExtras(ix); }); }
    else { const d = JSON.parse(await f.text()), all = d.format === 'trackfill-all' && Array.isArray(d.projects); if (!all && (d.format !== 'trackfill' || !d.project)) throw new Error('not a TurboTrack 2000 backup');   // one from before 2026-12-24
      for (const id of Object.keys(d.samples || {})) { if (full) break; await take(id, d.samples[id]); delete d.samples[id]; }
      later.push(async () => { if (!all) return one(migrate(d.project)); for (const x of d.projects) if (x && x.data) { await projCreate(migrate(x.data), kind(x.meta), x.meta); n++; } restoreExtras(d); }); } }
  for (const go of later) await go();
  if (UI.sheet) closeSheet(); if (open) await projNew(open); const s = (k, w) => `${k} ${w}${k === 1 ? '' : 's'}`;
  const left = [...waits].map(ix => { const have = BK.have.get(ix.saved), out = []; for (let i = 1; i <= ix.parts && i <= 999; i++) if (!have.has(i)) out.push(i); return out.length ? ` Still to come: part ${out.join(', ')} of ${ix.parts}.` : ''; }).find(Boolean) || '';
  if (full) alertNote(`This device ran out of storage after ${s(snd, 'sound')}.`); else if (bad) alertNote(`${s(bad, 'sound')} in that backup ${bad === 1 ? 'is' : 'are'} damaged. Everything else is back.`);
  else toast(open ? 'Project opened' : `Restored ${n && snd ? s(n, 'project') + ' and ' + s(snd, 'sound') : snd ? s(snd, 'sound') : s(n, 'project')}.` + left); }
$('#fileProj').addEventListener('change', async e => { const files = [...(e.target.files || [])]; e.target.value = ''; if (!files.length || BK.reading) return; BK.reading = true;
  try { await restoreFiles(files); } catch (err) { console.error(err); alertNote('Couldn’t open that file: ' + err.message); } BK.reading = false; });
