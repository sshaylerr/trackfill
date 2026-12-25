/* ---------- the consoles: a project's mixer as a desk. Clean (a large-format British desk), Punchy (a discrete American desk), Warm (a classic British
   module desk), Crunchy (the compact mixer of the nineties and the cheap rack compressor beside it). Each has its own Drive (how hard its input stage is
   pushed), EQ and compressor; None has the EQ and Compressor from the effects list, and no Drive. Every channel has all of them.
   Switching console keeps each one's settings (and their automation) for when you come back to it: C.cx and scene.cxa.
   The EQ and the compressor are engine slots 8 and 9 (keys "c.8.i", "c.9.i"); Drive is the strip's "c.-1.4". Their pages: renderMixPxCon in ui/views.js. ---------- */
const conOn = () => tfConsoleOn(P);
const conName = () => (CONSOLES.find(k => k[0] === P.console) || CONSOLES[0])[1];
const CON_MODES = [['faders', 'Faders'], ['eq', 'EQ'], ['bus', 'Comp']];
const conV1 = () => conOn() && !(P.cv >= 2);   // a song mixed on the consoles as they were before 2026-12-25: it keeps them until one is picked
// another console's settings in, this one's set aside (each channel's EQ and compressor, and the automation of slots 8 and 9)
function conSwap(from, to) {
  P.chans.forEach(C => { const cx = C.cx || {}, mine = { eq: C.eq, bus: C.bus }, r = cx[to] || {}; delete cx[to]; if (conPlain(mine)) delete cx[from]; else cx[from] = mine;
    C.eq = r.eq || newCeq(to); C.bus = r.bus || newBusComp(to); if (Object.keys(cx).length) C.cx = cx; else delete C.cx; });
  for (const sc of P.scenes) { const a = sc.cxa || {}, keep = {}, mine = {};
    for (const k in sc.auto) (tfParseKey(k).s >= NSLOTS ? mine : keep)[k] = sc.auto[k];
    if (Object.keys(mine).length) a[from] = mine; else delete a[from];
    Object.assign(keep, a[to] || {}); delete a[to]; sc.auto = keep; if (Object.keys(a).length) sc.cxa = a; else delete sc.cxa; }
}
function setConsole(id) {
  if (id === (P.console || 'none') && !conV1()) return; pushUndo('all'); const own = conOfEq(P.chans[0].eq.type); if (id !== own) conSwap(own, id);
  P.console = id; P.cv = 2; conStamp(P); syncProject(); markDirty(); renderView(); hint(id === 'none' ? 'No console' : conName() + ' console');
}
function openConsolePicker() {
  openSheet('Console', card => { const list = h('div', 'list');
    for (const [id, name, sub] of CONSOLES) { const on = id === (P.console || 'none'), li = h('div', 'li' + (on ? ' on' : '')); li.innerHTML = `<div class="lt"><b>${esc(name)}</b><span>${esc(on && conV1() ? 'This song has the earlier version. Tap to update' : sub)}</span></div>`;
      li.onclick = () => { closeSheet(); setConsole(id); }; list.append(li); }
    card.append(list); });
}
// the screens' own colours
const CON_SCR = { clean: { bg: '#0d1012', grid: '#1f2427', ink: '#f2f4f6', mute: '#a9b0b8' }, punchy: { bg: '#0b1016', grid: '#162230', ink: '#eef4fa', mute: '#9fb0c2' },
  warm: { bg: '#0e0d0b', grid: '#221d16', ink: '#ffcf8a', mute: '#b8a48a' }, crunchy: { bg: '#070B08', grid: '#152018', ink: '#8CF08A', mute: '#6FA873' } };
