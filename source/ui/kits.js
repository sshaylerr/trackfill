/* ---------- kits (2026-12-25): a bank's sixteen pads with their sounds, to use in any project ----------
   A kit is stored the way a template is: a small project with the pads on bank A and the groups they play into, marked 'kit'. So its
   sounds are looked after like any project's when old ones are cleared out, and a backup carries it. */
const KITS = { list: null, sel: 'b:0' };
const KIT_STOCK = [['Basic kit', () => newProject()], ['Dancefloor', () => demoProject()], ['Liquid jungle', () => jungleProject()]];
const kitPads = q => q.pads.slice(0, 16).filter(p => hasSound(p)).length;
// bank b as a kit: its pads (an audio track belongs to its song, so it stays behind), their channels, and the groups those play into
function bankKit(b, name) { const q = newProject(true), at = b * 16, keep = new Set();
  const inKit = c => c == null ? null : c >= at && c < at + 16 ? c - at : c >= G0 && keep.has(c) ? c : null;
  for (let i = 0; i < 16; i++) { const p = P.pads[at + i]; if (!hasSound(p)) continue; q.pads[i] = Object.assign(clone(p), { frz: null, stx: null }); q.chans[i] = clone(P.chans[at + i]); for (let d = tfDest(P, at + i); d >= G0 && d < R0; d = tfDest(P, d)) keep.add(d); }
  for (const k of keep) q.chans[k] = clone(P.chans[k]);
  for (const c of [...Array(16).keys(), ...keep]) for (const f of q.chans[c].fx) { if (f.trig) f.trig = f.trig.map(inKit).filter(x => x != null && x < 16); if (f.key != null) f.key = inKit(f.key); }
  if ((P.drumKits || {})[b]) q.drumKits = { 0: clone(P.drumKits[b]) };   // a kit made as one keeps its tuning and tone
  q.name = name || 'Bank ' + BANKS[b]; q.kitFrom = PROJ.id; return q; }
const kitSounds = q => { const u = new Set(); for (const p of q.pads.slice(0, 16)) { if (p.sample) u.add(p.sample); const g = grSrc(p); if (g) u.add(g); if (p.syn && p.syn.wt) { u.add(p.syn.wt.a); u.add(p.syn.wt.b); } const i = insOf(p); if (i) u.add(i); } return [...u].filter(id => String(id).startsWith('u:')); };
async function kitSave(b, name) { const q = bankKit(b, name), id = newId(), now = Date.now(), bytes = kitSounds(q).reduce((a, k) => { const s = SAMPLES.get(k); return a + (s ? s.data.byteLength : 0); }, 0);
  await sfStore(q, true); await DB.put('projects', id, { id, data: q }); await DB.put('pmeta', id, Object.assign(projMeta(q, 'kit'), { id, created: now, modified: now, pads: kitPads(q), size: bytes })); KITS.sel = id; await kitsRead(); return id; }
async function kitsRead() { KITS.list = (await projList('kit')).sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: 'base' })); return KITS.list; }
// a kit onto bank b: the notes there stay and play the new sounds. A group it needs is the one of that name here, or comes along with it
async function kitPut(b, q0) { const q = migrate(clone(q0)); await warmBuiltins(q); pushUndo('all'); const at = b * 16, same = q.kitFrom && q.kitFrom === PROJ.id, to = new Map();
  for (let i = 0; i < 16; i++) if (P.pads[at + i].frz) unfreeze(at + i);
  for (let i = 0; i < 16; i++) P.chans[at + i] = defaultChan(at + i);   // (the groups only the old bank played into count as free)
  const group = (k, c) => { if (to.has(k)) return to.get(k); const C = q.chans[k], nm = C.name, own = /^(Group|Bus) \d+$/.test(nm || '');
    let g = groupsUsed().find(x => grpFits(c, x) && P.chans[x].name === nm && (!own || same)); if (g == null) { g = newGroup(c); if (g < 0) { to.set(k, MASTER); return MASTER; } const name = own ? P.chans[g].name : nm; P.chans[g] = Object.assign(defaultChan(g), clone(C), { name, out: MASTER }); to.set(k, g); const d = C.out; if (d >= G0 && d < R0 && d !== k) P.chans[g].out = group(d, g); if (P.chans[g].out !== MASTER && !grpFits(g, P.chans[g].out)) P.chans[g].out = MASTER; fix(P.chans[g]); }
    to.set(k, g); return g; };
  const back = c => c == null ? null : c < 16 ? at + c : to.has(c) ? to.get(c) : null, fix = C => { for (const f of C.fx) { if (f.trig) f.trig = f.trig.map(back).filter(x => x != null); if (f.key != null) f.key = back(f.key); } };
  for (let i = 0; i < 16; i++) { const pi = at + i, src = q.pads[i]; P.pads[pi] = hasSound(src) ? Object.assign(defaultPad(pi), clone(src), { frz: null, stx: null }) : defaultPad(pi); if (!hasSound(src)) continue;
    const C = Object.assign(defaultChan(pi), clone(q.chans[i])), d = q.chans[i].out; C.out = MASTER; P.chans[pi] = C; C.out = d >= G0 && d < R0 ? group(d, pi) : d; }
  for (let i = 0; i < 16; i++) if (hasSound(P.pads[at + i])) fix(P.chans[at + i]);
  P.drumKits = P.drumKits || {}; if (q.drumKits && q.drumKits[0]) P.drumKits[b] = clone(q.drumKits[0]); else delete P.drumKits[b];
  ensureBuiltinsFor(P); syncProject(); stretchAllSoon(0); markDirty(); renderAll(); }
async function kitLoad(b) { const s = KITS.sel; let q; if (s.startsWith('b:')) q = KIT_STOCK[+s.slice(2)][1](); else { const r = await DB.get('projects', s); if (!r || !r.data) { toast('That kit could not be read'); return; } q = r.data; }
  await kitPut(b, q); hint(`${q.name && !s.startsWith('b:') ? q.name : KIT_STOCK[+s.slice(2)][0]} on bank ${BANKS[b]}`); }
async function kitDelete(id) { const own = await projOwn(id); await DB.del('projects', id); await DB.del('pmeta', id); await projCleanSamples(own); if (KITS.sel === id) KITS.sel = 'b:0'; await kitsRead(); }
const kitMB = n => n > 0 ? (n / 1e6).toFixed(n < 1e7 ? 1 : 0) + ' MB' : '';
// Edit's Bank page: the bank as a whole, and the kits
function kitPage(body, b, grid, key, wide, draw) { const n = Array.from({ length: 16 }, (_, i) => P.pads[b * 16 + i]).filter(hasSound).length, L = BANKS[b];
  grid(key('Copy', () => setClip('bank', 'Bank ' + L, bankKit(b)), n > 0), key('Paste', () => { const q = CLIP.data; kitPut(b, q).then(() => hint('Pasted onto bank ' + L)); }, clipIs('bank')), wide(confirmBtn('Clear', 'Again', () => { closeSheet(); clearPads(Array.from({ length: 16 }, (_, i) => b * 16 + i), 'Bank ' + L); }), 4));
  const l = h('div', 'list kitl'), row = (id, name, sub) => { const li = h('div', 'li' + (KITS.sel === id ? ' on' : '')); li.innerHTML = `<div class="lt"><b>${esc(name)}</b><span>${esc(sub)}</span></div>`; li.onclick = () => { KITS.sel = id; draw(); }; l.append(li);
    if (!id.startsWith('b:')) li.append(confirmBtn('Delete', 'Again', async () => { await kitDelete(id); draw(); }, 'btn xs')); };
  for (const m of KITS.list || []) row(m.id, m.name, ['yours', m.pads + ' pads', kitMB(m.size)].filter(Boolean).join(' · ')); KIT_STOCK.forEach(([nm], i) => row('b:' + i, nm, '16 pads'));
  body.append(h('div', 'sec edsec', 'Kits'), l); const sc = l.scrollTop; requestAnimationFrame(() => { const on = l.querySelector('.on'); if (on) on.scrollIntoView({ block: 'nearest' }); else l.scrollTop = sc; });
  grid(wide(key(`Save bank ${L}…`, () => textSheet('Save bank ' + L + ' as a kit', '', async nm => { await kitSave(b, nm); openEdit('Bank'); hint('Kit saved: ' + nm); }), n > 0, { stay: 1 }), 6), wide(key(`Load on bank ${L}`, () => kitLoad(b), true, { cls: 'hot' }), 6));
  if (!KITS.list) kitsRead().then(() => { if (UI.sheet && l.isConnected) draw(); }); }
