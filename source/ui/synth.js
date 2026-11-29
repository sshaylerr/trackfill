/* ---------- Synth pads: source switch, presets, the synth pages, the drawable LFO editor and Map mode ----------
   Pages: Osc (Osc 1, 2, 3, Voice) · Sub·Noise · Filter · Env (Amp, 2, 3) · LFO (1–4, Macros) · Mix.
   Every page is the same shape: page keys, a tab row, a screen, then a 4×2 grid of controls, so the d-pad always moves the same way. */
const SYN_PAGES = [
  { n: 'Osc', tabs: [['o1', 'Osc 1'], ['o2', 'Osc 2'], ['o3', 'Osc 3'], ['ph', 'Phase'], ['vo', 'Voice']] },
  { n: 'Sub·Noise', tabs: [['sb', 'Sub'], ['nz', 'Noise']] },
  { n: 'Filter', tabs: [['fl', 'Filter']] },
  { n: 'Env', tabs: [['ea', 'Amp'], ['e2', 'Env 2'], ['e3', 'Env 3']] },
  { n: 'LFO', tabs: [['l1', 'LFO 1'], ['l2', 'LFO 2'], ['l3', 'LFO 3'], ['l4', 'LFO 4'], ['mc', 'Macros']] },
  { n: 'Mix', tabs: [['mx', 'Channel']] }];
// FM swaps the Osc page for its own: the algorithm overview, one tab per operator (tone or envelope view), and Voice
SYN_PAGES[0].tabs = [['oa', 'Osc 1 · 2 · 3'], ['o1', 'Osc 1', 'h'], ['o2', 'Osc 2', 'h'], ['o3', 'Osc 3', 'h'], ['ph', 'Phase'], ['vo', 'Voice']];
const SYN_OSC_PAGE = SYN_PAGES[0], SYN_FM_PAGE = { n: 'FM', tabs: [['op', 'Operators'], ['fa', 'Algo'], ['f1', 'Op 1', 'h'], ['f2', 'Op 2', 'h'], ['f3', 'Op 3', 'h'], ['f4', 'Op 4', 'h'], ['fp', 'Phase'], ['vo', 'Voice']] };
const SYN_X_PAGE = { n: 'Sweep', tabs: [['xs', 'Sweep'], ['xn', 'Noise'], ['xo', 'Tone'], ['xh', 'Hit'], ['xz', 'Size']] }, SYN_IN_PAGE = { n: 'Instrument', tabs: [['in', 'Instrument'], ['sv', 'Voice']] }, SYN_SU_PAGE = { n: 'Sub', tabs: [['sc', 'Sub'], ['su', 'Tone'], ['sh', 'Harmonics'], ['s8', '808'], ['sv', 'Voice']] }, SYN_WT_PAGE = { n: 'Osc', tabs: [['ab', 'Osc A · B'], ['wp', 'Phase'], ['vo', 'Voice']] }, SYN_GR_PAGE = { n: 'Grains', tabs: [['gc', 'Grains'], ['gr', 'Source', 'h'], ['g2', 'More', 'h'], ['vo', 'Voice']] };
const engOf = pi => { const S = P.pads[pi] && P.pads[pi].syn; return S ? S.eng || 'analog' : 'analog'; };
const isFmPad = pi => engOf(pi) === 'fm', isWtPad = pi => engOf(pi) === 'wt', isGrPad = pi => engOf(pi) === 'gr', isSuPad = pi => engOf(pi) === 'sub', isInPad = pi => engOf(pi) === 'ins', isXPad = pi => engOf(pi) === 'sfx';
const SYN_ALL_PAGES = SYN_PAGES.slice();
// the Osc page also holds Sub and Noise (one page for everything that makes sound), so the tabs read Main, Osc, Filter, Env, LFO, Mix
const SYN_OSC_FULL = new Map(); const oscFull = pg => { if (!SYN_OSC_FULL.has(pg)) SYN_OSC_FULL.set(pg, { n: pg.n, tabs: [...pg.tabs, ['sb', pg === SYN_SU_PAGE ? 'Sub osc' : 'Sub'], ['nz', 'Noise']] }); return SYN_OSC_FULL.get(pg); };
const synMainTab = t => t && t.startsWith('m_');
function synEngPages(pi) { const e = engOf(pi), osc = isXPad(pi) ? SYN_X_PAGE : isInPad(pi) ? SYN_IN_PAGE : isSuPad(pi) ? SYN_SU_PAGE : isFmPad(pi) ? SYN_FM_PAGE : isWtPad(pi) ? SYN_WT_PAGE : isGrPad(pi) ? SYN_GR_PAGE : SYN_OSC_PAGE;
  const A = SYN_ALL_PAGES, want = isXPad(pi) ? [SYN_MAIN_PAGES.sfx, osc, A[4], A[5]] : [SYN_MAIN_PAGES[e] || SYN_MAIN_PAGES.analog, oscFull(osc), A[2], A[3], A[4], A[5]];
  if (SYN_PAGES.length !== want.length || SYN_PAGES.some((x, i) => x !== want[i])) { const was = SYN_PAGES[SYN_ST.pg], same = was && SYN_PAGES.length === want.length && SYN_PAGES.slice(2).every((x, i) => x === want[i + 2]);
    SYN_PAGES.splice(0, SYN_PAGES.length, ...want); if (!same) { SYN_ST.pg = Math.min(SYN_ST.pg, SYN_PAGES.length - 1); SYN_ST.tab = {}; } } }
const OPMODE_COL = { FM: '#4fd1c5', Ring: '#f2b544', Filter: '#7aa8ff', 'Filter FM': '#c58bff', Fold: '#ff7a7a' };
function synCells(tab) {   // (the controls of a tab, in reading order: see SYN_LAY for where they sit)
  if (/^f\d$/.test(tab)) { const f = tab; return SYN_ST.opv ? [f + 'a', f + 'd', f + 's', f + 'r', f + 'x', f + 'z', f + 'l', '#opv'] : [f + 'm', f + 'w', f + 'c', f + 'f', f + 'l', f + 't', f + 'q', '#opv']; }
  return SYN_CELLS[tab] || []; }
const SYN_CELLS = {
  o1: ['o1w', 'o1o', 'o1s', 'o1f', 'o1l', 'o1p', 'dri'], ph: ['o1h', 'o2h', 'o3h', 'rph'], wp: ['wa9', 'wb9', 'rph'], fp: ['f1h', 'f2h', 'f3h', 'f4h', 'rph'], o2: ['o2w', 'o2o', 'o2s', 'o2f', 'o2l', 'o2p', 'o2y', 'o2m'], o3: ['o3w', 'o3o', 'o3s', 'o3f', 'o3l', 'o3p', 'o3x', 'o3r'],
  vo: ['uni', 'det', 'spr', 'pit', 'vel', 'gan', '#glide', '#voices'], sb: ['sbl', 'sbo', 'sbw', 'spl', 'spn', 'sbf', 'nzf'], nz: ['nzn', 'nzt', 'nzb', 'nzd', 'nzh', 'nzl', 'nzo', 'nzk'],
  fl: ['flt', 'cut', 'res', 'drv', 'fen', 'key', 'shp', 'fbk'], ea: ['aa', 'ad', 'as', 'ar', 'ac', 'ak', 'ay@', 'am'], e2: ['2a', '2d', '2s', '2r', '2c', '2k', '2y@', '2m'], e3: ['3a', '3d', '3s', '3r', '3c', '3k', '3y@', '3m'],
  mc: ['m1', 'm2', 'm3', 'm4'],
  xs: ['xsm', 'xs@', 'xdi', 'xsc', 'xlv', 'xpl', 'xtt'], xn: ['xnl', 'xnf', 'xbf', 'xbt', 'xbq', 'xnc'], xo: ['xol', 'xwv', 'xpf', 'xpt', 'xmo', 'xmr', 'xma', 'xru'], xh: ['xhl', 'xht', 'xhn', 'xhd', 'xhw'], xz: ['xsz', 'xsp', 'xdr', 'xgr', 'pit', 'gan', 'vel', '#poly'],
  in: ['#ins', 'ioc', 'ise', 'ifi', 'ist', 'ivt', 'ilo', 'iwd'], su: ['sul', 'suo', 'sus', 'sup', 'sxo', 'sdm', 'sdr', 'sto'], sh: ['sh2', 'sh3', 'sh4', 'sh5', 'shm', 'sho', 'sht', 'shw'],
  oa: ['o1s', 'o2s', 'o3s', 'o1l', 'o2l', 'o3l', 'o1p', 'o2p', 'o3p', 'uni', 'det', 'spr', 'dri'], op: ['f1c', 'f2c', 'f3c', 'f4c', 'f1l', 'f2l', 'f3l', 'f4l', 'f1d', 'f2d', 'f3d', 'f4d'],
  gc: ['gpo', 'gsp', 'gsz', 'gde', 'gps', 'gst', 'gsh', 'gsc'], sc: ['suo', 'sto', 'sdr', 'sxo', 'sh2', 'sh3', 'sh4', 'sh5', 'spa', 'spt', 'ckl', 'ckt'],
  ab: ['wap', 'wax', 'wbp', 'wbx', 'wal', 'was', 'wbl', 'wbs', 'uni', 'det', 'spr', 'rph'],
  s8: ['spa', 'spt', 'spc', '#glide', 'ckl', 'ckt', '#bendr'], sv: ['pit', 'gan', 'vel', '#voices', '#follow', '#bendr'], gr: ['#grsrc', 'gpo', 'gsc', 'gsz', 'gde', 'gsp', 'gps', 'gst'], g2: ['gmo', 'gsh', 'grv', 'gtl', 'gkt'], wa: ['#tableA', 'wap', 'wal', 'wao', 'was', 'waf', 'waw', 'wax'], wb: ['#tableB', 'wbp', 'wbl', 'wbo', 'wbs', 'wbf', 'wbw', 'wbx'], fa: ['alg', 'fmd', 'ffb', 'f1l', 'f2l', 'f3l', 'f4l'] };
for (let k = 1; k <= 4; k++) SYN_CELLS['l' + k] = ['l' + k + 'y', 'l' + k + '@', 'l' + k + 'm', 'l' + k + 'o', 'l' + k + 'p', '#shape', '#snap'];
// colours for modulation sources: envelopes green, LFOs pink, performance sources gold, macros the theme accent
const SRC_COL = i => i <= 2 ? '#7fd49a' : i <= 6 ? '#ff7ac8' : i <= 11 || i === 16 ? '#e6c162' : 'var(--accent)';
const SYN_ST = { pg: 0, tab: {}, snap: 0, opv: 0 };
/* how each tab's controls sit in the 4 × 2 grid. Knobs make a block on the left; selectors, switches and buttons a column (or two) on the right.
   k: the knob rows (a shorter row is centred under the longer one); s: the right-hand columns, top to bottom (a lone control sits centred between the rows).
   rows: a hand-made 4 × 2 where that reads better (a full grid, or a row that belongs together, like Attack Decay Sustain Release). */
const SYN_LAY = {
  o1: { k: [['o1o', 'o1s', 'o1f'], ['o1l', 'o1p', 'dri']], s: [['o1w']] }, o2: { k: [['o2o', 'o2s', 'o2f'], ['o2l', 'o2p', 'o2m']], s: [['o2w', 'o2y']] }, o3: { k: [['o3o', 'o3s', 'o3f'], ['o3l', 'o3p', 'o3r']], s: [['o3w', 'o3x']] },
  ph: { k: [['o1h', 'o2h', 'o3h', 'rph']] }, wp: { k: [['wa9', 'wb9', 'rph']] }, fp: { k: [['f1h', 'f2h', 'f3h', 'f4h'], ['rph']] },
  vo: { rows: [['uni', 'det', 'spr', 'pit'], ['vel', 'gan', '#glide', '#voices']] },
  sb: { k: [['sbl'], ['spl', 'spn']], s: [['sbo', 'sbw'], ['sbf', 'nzf']] }, nz: { k: [['nzn', 'nzt', 'nzb'], ['nzd', 'nzh', 'nzl']], s: [['nzo', 'nzk']] },
  fl: { rows: [['cut', 'res', 'drv', 'flt'], ['fen', 'key', 'shp', 'fbk']] },
  ea: { rows: [['aa', 'ad', 'as', 'ar'], ['ac', 'ak', 'ay@', 'am']] }, e2: { rows: [['2a', '2d', '2s', '2r'], ['2c', '2k', '2y@', '2m']] }, e3: { rows: [['3a', '3d', '3s', '3r'], ['3c', '3k', '3y@', '3m']] },
  mc: { k: [['m1', 'm2', 'm3', 'm4']] },
  xs: { k: [['xs@', 'xsc'], ['xlv', 'xtt']], s: [['xsm'], ['xdi', 'xpl']] }, xn: { k: [['xnl', 'xbf', 'xbt'], ['xbq', 'xnc']], s: [['xnf']] },
  xo: { rows: [['xol', 'xpf', 'xpt', 'xwv'], ['xma', 'xru', 'xmr', 'xmo']] }, xh: { k: [['xhl'], ['xhn', 'xhd']], s: [['xht', 'xhw']] },
  xz: { rows: [['xsz', 'xsp', 'xdr', 'xgr'], ['pit', 'gan', 'vel', '#poly']] },
  in: { k: [['ioc', 'ise', 'ifi'], ['ist', 'ivt', 'iwd']], s: [['#ins', 'ilo']] }, su: { k: [['sul', 'suo', 'sus'], ['sxo', 'sdr', 'sto']], s: [['sup', 'sdm']] },
  sh: { rows: [['sh2', 'sh3', 'sh4', 'sh5'], ['shm', 'sho', 'sht', 'shw']] }, s8: { k: [['spa', 'spt', 'spc'], ['ckl', 'ckt', '#glide']], s: [['#bendr']] },
  sv: { k: [['pit', 'gan'], ['vel', '#voices']], s: [['#follow', '#bendr']] },
  gr: { rows: [['gpo', 'gsc', 'gsz', '#grsrc'], ['gde', 'gsp', 'gps', 'gst']] }, g2: { k: [['gsh'], ['grv']], s: [['gmo', 'gtl'], ['gkt']] },
  oa: { rows: [['o1s', 'o2s', 'o3s'], ['o1l', 'o2l', 'o3l'], ['o1p', 'o2p', 'o3p'], ['uni', 'det', 'spr', 'dri']] },
  op: { rows: [['f1c', 'f2c', 'f3c', 'f4c'], ['f1l', 'f2l', 'f3l', 'f4l'], ['f1d', 'f2d', 'f3d', 'f4d']] }, ope: { rows: [['f1a', 'f2a', 'f3a', 'f4a'], ['f1d', 'f2d', 'f3d', 'f4d'], ['f1r', 'f2r', 'f3r', 'f4r']] },
  gc: { rows: [['gpo', 'gsp', 'gsz', 'gde'], ['gps', 'gst', 'gsh', 'gsc']] },
  sc: { rows: [['suo', 'sto', 'sdr', 'sxo'], ['sh2', 'sh3', 'sh4', 'sh5'], ['spa', 'spt', 'ckl', 'ckt']] },
  ab: { rows: [['wap', 'wax', 'wbp', 'wbx'], ['wal', 'was', 'wbl', 'wbs'], ['uni', 'det', 'spr', 'rph']] },
  wa: { k: [['wap', 'wal', 'wao'], ['was', 'waf', 'wax']], s: [['#tableA', 'waw']] }, wb: { k: [['wbp', 'wbl', 'wbo'], ['wbs', 'wbf', 'wbx']], s: [['#tableB', 'wbw']] },
  fa: { rows: [['fmd', 'ffb', 'alg'], ['f1l', 'f2l', 'f3l', 'f4l']] } };
// the Main page: the engine's picture over its 8 most-used controls, as drawn. Two of the engine's own, then the shared six (FX has no filter or envelope pages, so it keeps its own 8)
const SYN_MAIN = { analog: ['o2s', 'det'], wt: ['wap', 'wax'], fm: ['fmd', 'ffb'], gr: ['gpo', 'gsz'], ins: ['ist', 'ivt'], sub: ['sdr', 'sto'] };
const SYN_MAIN_PIC = { analog: 'vo', wt: 'wa', fm: 'fa', gr: 'gr', ins: 'in', sub: 'su', sfx: 'xs' };
for (const [e, two] of Object.entries(SYN_MAIN)) { SYN_LAY['m_' + e] = { rows: [[...two, 'cut', 'res'], ['fen', 'drv', 'aa', 'ar']] }; SYN_CELLS['m_' + e] = [...SYN_LAY['m_' + e].rows[0], ...SYN_LAY['m_' + e].rows[1]]; }
SYN_LAY.m_sfx = { rows: [['xs@', 'xbf', 'xbt', 'xbq'], ['xsz', 'xsp', 'xdr', 'gan']] }; SYN_CELLS.m_sfx = [...SYN_LAY.m_sfx.rows[0], ...SYN_LAY.m_sfx.rows[1]];
const SYN_MAIN_PAGES = {}; for (const e of Object.keys(SYN_MAIN_PIC)) SYN_MAIN_PAGES[e] = { n: 'Main', tabs: [['m_' + e, 'Main']] };
function synLay(tab) { const l = /^l(\d)$/.exec(tab); if (l) { const k = 'l' + l[1]; return { k: [[k + '@'], [k + 'p', k + 'o']], s: [[k + 'y', k + 'm'], ['#shape', '#snap']] }; }
  if (/^f\d$/.test(tab)) { const f = tab; return SYN_ST.opv ? { rows: [[f + 'a', f + 'd', f + 's', f + 'r'], [f + 'l', f + 'z', f + 'x', '#opv']] } : { rows: [[f + 'c', f + 'f', f + 'l', f + 'm'], [f + 't', f + 'q', f + 'w', '#opv']] }; }
  if (tab === 'op' && SYN_ST.opv) return SYN_LAY.ope;
  return SYN_LAY[tab] || { rows: [] }; }
// where each control goes on the 8-column grid (every control spans two columns, so a short row can sit half a control in): [id, column, row, rows spanned]
function synPlace(tab) { const L = synLay(tab), out = [];
  if (L.rows) { L.rows.forEach((r, ri) => { const n = r.length, c0 = 1 + (4 - n); r.forEach((id, k) => { if (id) out.push([id, c0 + 2 * k, ri + 1, 1]); }); }); return out; }
  const cs = (L.s || []).length, ka = 4 - cs;
  (L.k || []).forEach((r, ri) => { const c0 = 1 + (ka - r.length); r.forEach((id, k) => out.push([id, c0 + 2 * k, ri + 1, 1])); });
  (L.s || []).forEach((col, j) => { const c = (ka + j) * 2 + 1; if (col.length === 1) out.push([col[0], c, 1, 2]); else col.forEach((id, ri) => out.push([id, c, ri + 1, 1])); });
  return out; }
// synth controls offered as automation lanes (the timeline): macros first, then the ones most often moved in a track
const SYN_AUTO = ['m1', 'm2', 'm3', 'm4', 'cut', 'res', 'drv', 'fen', 'pit', 'o1l', 'o2l', 'o2m', 'det', 'sbl', 'nzl', 'gan'];
const SYN_AUTO_FM = ['m1', 'm2', 'm3', 'm4', 'fmd', 'ffb', 'f1l', 'f2l', 'f3l', 'f4l', 'f1t', 'f2t', 'cut', 'res', 'pit', 'gan'];
const SYN_AUTO_WT = ['m1', 'm2', 'm3', 'm4', 'wap', 'wbp', 'wax', 'wbx', 'wal', 'wbl', 'cut', 'res', 'drv', 'pit', 'det', 'gan'];
const SYN_AUTO_GR = ['m1', 'm2', 'm3', 'm4', 'gpo', 'gsc', 'gsz', 'gde', 'gsp', 'gps', 'gst', 'cut', 'res', 'pit', 'gan'];
const SYN_AUTO_SU = ['m1', 'm2', 'm3', 'm4', 'sul', 'sdr', 'sto', 'shm', 'sh2', 'sh3', 'sus', 'spa', 'cut', 'pit', 'gan'];
const SYN_AUTO_IN = ['m1', 'm2', 'm3', 'm4', 'cut', 'res', 'ivt', 'iwd', 'ist', 'pit', 'gan'];
const SYN_AUTO_X = ['m1', 'm2', 'm3', 'm4', 'xpo', 'xnl', 'xbf', 'xbt', 'xbq', 'xol', 'xma', 'xsz', 'xsp', 'xdr', 'pit', 'gan'];
const synAutoIds = pi => isXPad(pi) ? SYN_AUTO_X : isInPad(pi) ? SYN_AUTO_IN : isSuPad(pi) ? SYN_AUTO_SU : isFmPad(pi) ? SYN_AUTO_FM : isWtPad(pi) ? SYN_AUTO_WT : isGrPad(pi) ? SYN_AUTO_GR : SYN_AUTO;
const BEND_RANGES = [1, 2, 3, 5, 7, 12, 24];
function bendRangeSel(pi) { const pad = P.pads[pi]; return selEl('Bend range', BEND_RANGES.map(r => '±' + r + ' st'), () => Math.max(0, BEND_RANGES.indexOf(pad.bendR || 2)), i => { pushUndo('pad:' + pi); pad.bendR = BEND_RANGES[i]; syncPad(pi); markDirty(); }); }
const synOf = pi => P.pads[pi].syn;
// a looping envelope's cycle as a note value ('1/8'), or null when it loops on its own times (or doesn't loop)
const envLoopRate = (S, e) => S && S.p[e + 'm'] === 'Loop' && S.p[e + 'l'] && S.p[e + 'l'] !== 'Free' ? S.p[e + 'l'] : null;
const synTab = () => { const pg = SYN_PAGES[SYN_ST.pg], t = SYN_ST.tab[SYN_ST.pg]; return t && pg.tabs.some(x => x[0] === t) ? t : pg.tabs[0][0]; };

/* ----- value formatting ----- */
function hzStr(v) { return v >= 1000 ? (v / 1000).toFixed(v >= 10000 ? 1 : 2) + ' kHz' : v >= 10 ? Math.round(v) + ' Hz' : v.toFixed(2) + ' Hz'; }
function secStr(v) { return v < .9995 ? Math.round(v * 1000) + ' ms' : v.toFixed(2) + ' s'; }
function synFmt(p, v) {
  if (p.k === 'opt') return v;
  const id = p.id, pct = x => Math.round(x * 100) + '%', sg = x => (x > 0 ? '+' : '') + x;
  if (/^(o\d|f\d)h$|^w[ab]9$/.test(id)) return Math.round(v) + '°';
  if (id === 'rph') return pct(v);
  if (/^o\do$/.test(id)) return sg(v) + ' oct';
  if (/^o\ds$/.test(id)) return sg(Math.round(v)) + ' st';
  if (/^o\df$/.test(id)) return sg(Math.round(v)) + ' ct';
  if (id === 'o3r' || /^l\dr$/.test(id) || id === 'cut' || id === 'nzh') return hzStr(v);
  if (/^[a23][adr]$/.test(id) || /^f\d[adr]$/.test(id)) return secStr(v);
  if (/^f\dc$/.test(id)) { const S = synOf(UI.pad), fine = S ? S.p[id[0] + id[1] + 'f'] ?? 0 : 0, r = (v < .5 ? .5 : v) * (1 + fine); return '×' + (+r.toFixed(r < 10 ? 3 : 2)); }
  if (/^f\df$/.test(id)) return '+' + Math.round(v * 1000) / 10 + '%';
  if (/^f\dz$/.test(id)) return hzStr(v);
  if (id === 'gsz') return Math.round(v * 1000) + ' ms';
  if (id === 'gde') return (v < 10 ? v.toFixed(1) : Math.round(v)) + ' /s';
  if (id === 'gsc') return Math.abs(v) < .005 ? 'Frozen' : (v > 0 ? '' : '−') + Math.abs(v).toFixed(2) + '×';
  if (id === 'gps') return v < .05 ? 'Off' : '±' + v.toFixed(1) + ' st';
  if (/^w[ab]o$/.test(id) || id === 'suo' || id === 'ioc') return sg(v) + ' oct';
  if (id === 'ise') return sg(Math.round(v)) + ' st';
  if (id === 'xst' || id === 'xtt' || id === 'xhd') return secStr(v);
  if (id === 'xbf' || id === 'xbt') return hzStr(v);
  if (id === 'xpf' || id === 'xpt') return sg(Math.round(v)) + ' st';
  if (id === 'xsc') return Math.abs(v) < .02 ? 'Straight' : (v > 0 ? 'Late ' : 'Early ') + Math.round(Math.abs(v) * 100) + '%';
  if (id === 'xlv') return Math.abs(v) < .02 ? 'Steady' : (v > 0 ? 'In ' : 'Out ') + Math.round(Math.abs(v) * 100) + '%';
  if (id === 'xru') return Math.abs(v) < .02 ? 'Steady' : (v > 0 ? 'Up ×' : 'Down ÷') + +Math.pow(2, Math.abs(v) * 3).toFixed(1);
  if (id === 'xnc') return Math.abs(v) < .02 ? 'White' : (v > 0 ? 'Bright ' : 'Dark ') + Math.round(Math.abs(v) * 100) + '%';
  if (id === 'xbq') return v < .02 ? 'Narrow' : v > .98 ? 'Wide' : pct(v);
  if (id === 'xsz') return v < .02 ? 'Small' : v > .98 ? 'Big' : pct(v);
  if (id === 'xol' || id === 'xnl' || id === 'xhl') return v < .0005 ? 'Off' : pct(v);
  if (id === 'ifi') return sg(Math.round(v)) + ' ct';
  if (id === 'sxo' || id === 'sto' || id === 'ckt') return hzStr(v);
  if (id === 'spa') return v < .05 ? 'Off' : '+' + v.toFixed(1) + ' st';
  if (id === 'spt') return secStr(v);
  if (id === 'sho') return Math.abs(v) < .02 ? 'Even = odd' : (v > 0 ? 'Even ' : 'Odd ') + '+' + Math.round(Math.abs(v) * 100) + '%';
  if (id === 'sht' || id === 'spc') return sg(+v.toFixed(2));
  if (/^w[ab]s$/.test(id)) return sg(Math.round(v)) + ' st';
  if (/^w[ab]f$/.test(id)) return sg(Math.round(v)) + ' ct';
  if (/^w[ab]p$/.test(id)) { const S = synOf(UI.pad), t = S && S.wt && tableFor(S.wt[id[1]]); return t && t.F > 1 ? (1 + Math.round(v * (t.F - 1))) + ' / ' + t.F : pct(v); }
  if (/^w[ab]x$/.test(id)) { const S = synOf(UI.pad), w = S ? S.p[id.slice(0, 2) + 'w'] ?? 'Off' : 'Off'; return w === 'Off' ? '—' : pct(v); }
  if (/^f\dt$/.test(id)) { const S = synOf(UI.pad), md = S ? S.p[id[0] + id[1] + 'm'] ?? 'FM' : 'FM'; if (md === 'FM') return '—';
    if (md === 'Filter') return v < .2 ? 'Low-pass' : v < .4 ? 'Low → band' : v < .6 ? 'Band-pass' : v < .8 ? 'Band → high' : 'High-pass'; return pct(v); }
  if (/^[a23][ck]$/.test(id)) return sg(+v.toFixed(2));
  if (id === 'uni') return v + (v > 1 ? ' voices' : ' voice');
  if (id === 'pit') return sg(+v.toFixed(1)) + ' st';
  if (id === 'gan') return sg(+v.toFixed(1)) + ' dB';
  if (id === 'spl') return v < .001 ? 'Off' : Math.round(v * 100) + '%';
  if (id === 'spn') return v >= 96 ? 'All notes' : 'Below ' + noteName(v - 48);
  if (id === 'fen') return sg(Math.round(v * 100)) + '%';
  return pct(v);
}
/* ----- one control for one parameter (a knob, or a switch for choices) ----- */
function synSet(pi, id, v) { const S = synOf(pi); touchPad(pi); S.p[id] = v; send({ t: 'synp', pad: pi, id, v }); markDirty(); drawSynDisp(); }
function synCtl(pi, id) {
  const S = synOf(pi);
  if (id.startsWith('#')) return synSpecial(pi, id.slice(1));
  if (id === 'xs@') { const md = S.p.xsm ?? 'Bars'; return synCtl(pi, md === 'Free' ? 'xst' : md === 'Manual' ? 'xpo' : 'xbl'); }
  if (/^[a23]y@$/.test(id)) return synCtl(pi, id[0] + (S.p[id[0] + 'm'] === 'Loop' ? 'l' : 'y'));   // looping: the cell is the cycle's Rate instead of Sync
  if (/^l\d@$/.test(id)) { const k = id[1], sync = (S.p['l' + k + 'y'] ?? 'Sync') === 'Sync'; return synCtl(pi, 'l' + k + (sync ? 'd' : 'r')); }
  const p0 = TFSYN_ID[id]; let el, p = p0;
  if (/^f\d[tq]$/.test(id)) { const md = S.p[id[0] + id[1] + 'm'] ?? 'FM', lab = id[2] === 't' ? ({ FM: 'Amount', Ring: 'Ring', Filter: 'Type', 'Filter FM': 'Depth', Fold: 'Fold' })[md] : 'Resonance';
    p = Object.assign({}, p0, { l: lab }); }
  if (/^f\dl$/.test(id) && synTab() === 'fa') p = Object.assign({}, p0, { l: 'Op ' + id[1] });
  const cur = () => S.p[id] ?? p.d;
  const sk = synSkin(pi), swk = sk && p.k === 'opt' ? (SW_FITS(sk.sw, p.a) ? sk.sw : SEL_FITS(sk.sel, p.a) ? sk.sel : null) : null;   // the faceplate's own switch where the settings fit one
  if (p.k === 'opt') {
    el = selEl(p.l, p.a, () => Math.max(0, p.a.indexOf(cur())), i => { pushUndo('pad:' + pi); synSet(pi, id, p.a[i]); if (/^l\dy$/.test(id) || /^[a23][yml]$/.test(id) || id === 'xsm' || id === 'flt' || id === 'o3x' || /^f\d[mx]$/.test(id) || /^w[ab]w$/.test(id)) setTimeout(renderView); }, swk ? { paint: swk === 'rotary' ? skinRotary(p.a) : skinSwitch(swk, p.a) } : {});
    if (swk) el.classList.add('swk', 'sw-' + swk);
  } else {
    const intish = p.k === 'int' || /^o\ds$/.test(id) || /^w[ab]s$/.test(id), step = intish ? 1 / (p.b - p.a) : .001;
    el = makeCtl({ label: p.l, min: 0, max: 1, step, coarse: intish ? step : .02, big: intish ? step * 4 : .1, def: tfSynNorm(p, p.d), bipolar: p.k === 'bip' || id === 'gsc' || /^o\d[sf]$/.test(id) || /^w[ab][sf]$/.test(id) || id === 'pit' || id === 'gan',
      key: 'syn:' + pi + ':' + id, scope: 'pad:' + pi, skin: sk && sk.knob, fmt: n => { const v = tfSynPhys(p, n); const lr = envLoopRate(S, id[0]); if (/^[a23][ad]$/.test(id) && lr) { const o = S.p[id[0] + (id[1] === 'a' ? 'd' : 'a')] ?? TFSYN_ID[id[0] + (id[1] === 'a' ? 'd' : 'a')].d; return Math.round(v / (v + o) * 100) + '%'; }   // a share of the cycle
        if (/^[a23][adr]$/.test(id) && S.p[id[0] + 'y'] === 'Sync') { const k = tfEnvDiv(v); if (k >= 0) return TF_ENV_DIVS[k][0]; } return synFmt(p, v); },
      get: () => tfSynNorm(p, cur()), set: n => { let v = tfSynPhys(p, n); if (intish) v = Math.round(v); synSet(pi, id, v); if (T.playing && T.rec) recAuto(pi + '.-3.' + p.i, tfSynNorm(p, v)); },
      onStart: dpad => { if (!dpad) pushUndo('pad:' + pi); send({ t: 'live', key: pi + '.-3.' + p.i, on: true }); }, onEnd: () => { send({ t: 'live', key: pi + '.-3.' + p.i, on: false }); UI.autoRec = null; } }, 'knob');
  }
  const SHORT = { 'Noise → filter': 'Noise → flt', 'Sub → filter': 'Sub → flt' }, kl = el.querySelector('.klab'); if (kl && SHORT[kl.textContent]) kl.dataset.alt = SHORT[kl.textContent];   // cramped: the short name
  el.dataset.syn = id; return el;
}
function synSpecial(pi, what) {
  const pad = P.pads[pi], resync = () => { syncPad(pi); markDirty(); };
  if (what === 'voices') {   // one knob: Legato, Mono, then 2–16 voices at once
    const nm = v => v < .5 ? 'Legato' : v < 1.5 ? 'Mono' : Math.round(v) + ' voices';
    return makeCtl({ label: 'Voices', min: 0, max: 16, step: 1, coarse: 1, big: 4, def: 8, fmt: nm, key: pi + ':voices', scope: 'pad:' + pi,
      get: () => pad.voice === 'legato' ? 0 : pad.voice === 'mono' ? 1 : Math.max(2, pad.poly | 0), onStart: dpad => { if (!dpad) pushUndo('pad:' + pi); },
      set: v => { v = Math.round(v); touchPad(pi); if (v <= 0) pad.voice = 'legato'; else if (v === 1) pad.voice = 'mono'; else { pad.voice = 'poly'; pad.poly = v; } resync(); } }, 'knob'); }
  if (what === 'voice') return selEl('Voicing', ['Poly', 'Mono', 'Legato'], () => ['poly', 'mono', 'legato'].indexOf(pad.voice), i => { pushUndo('pad:' + pi); pad.voice = ['poly', 'mono', 'legato'][i]; resync(); });
  if (what === 'poly') return padParam(pi, 'poly', { label: 'Voices', min: 1, max: 16, step: 1, coarse: 1, big: 4, def: 8, fmt: v => String(v) });
  if (what === 'glide') return padParam(pi, 'glide', { label: 'Glide', max: 1, step: .001, coarse: .01, big: .1, def: .08, fmt: v => Math.round(v * 1000) + ' ms' });
  if (what === 'bendr') return bendRangeSel(pi);
  if (what === 'shape') return cellBtn('Shape', 'Pick', () => openLfoShapes(pi, +synTab()[1] - 1));
  if (what === 'grsrc') { const S = synOf(pi), k = S.gr && S.gr.src; return cellBtn('Source', k ? soundName(k) : 'Pick a sound', () => openGrainSource(pi)); }
  if (what === 'tableA' || what === 'tableB') { const o = what === 'tableA' ? 'a' : 'b', S = synOf(pi), key = S.wt && S.wt[o];
    // tap steps through the tables (factory, then yours), like the Analog wave; a long press (or holding OK) opens the table menu
    const keys = tableKeysAll(), at = () => Math.max(0, keys.indexOf((synOf(pi).wt || {})[o] || 'w:Basic Shapes')), noF = (S.p['w' + o + 'h'] ?? 'Keep') === 'Remove';
    return selEl('Table ' + o.toUpperCase(), keys.map(k => tableName(k) + (noF ? ' −F' : '')), at, i => setTableQuiet(pi, o, keys[i]), { onHold: () => openTablePicker(pi, o) }); }
  if (what === 'ins') { const S = synOf(pi); return cellBtn('Instrument', insName(S.ins), () => openInsPicker(pi)); }
  if (what === 'follow') { const f = pad.follow || []; return cellBtn('Follow', f.length ? f.length === 1 ? padLabel(f[0]) + ' ' + (P.pads[f[0]].name || '') : f.length + ' pads' : 'Off', () => openFollow(pi)); }
  if (what === 'opv') return cellBtn('Showing', SYN_ST.opv ? 'Envelope' : 'Tone', () => { SYN_ST.opv = SYN_ST.opv ? 0 : 1; renderView(); });
  if (what === 'snap') return selEl('Snap', ['Off', '1/4', '1/8', '1/16'], () => SYN_ST.snap, i => { SYN_ST.snap = i; drawSynDisp(); });
  return blankCell();
}

/* ----- the synth Sound page ----- */
let synCv = null;
// engines: one faceplate each
const SYN_ENGINES = [{ id: 'analog', n: 'Analog', blurb: 'Three oscillators into a ladder: basses, leads, pads', look: { face: '#1b1a19', face2: '#121212', cap: '#e6dcc6', ind: '#1a1714', ring: '#f2b544', track: '#050505', ink: '#ece5d4', ink2: '#a59c88', scr: '#0c0d0e', sw: '#0b0b0c', swInk: '#f0c35a', tex: 'none' } },
  { id: 'fm', n: 'FM', blurb: 'Four operators with modes: keys, bells, growls', look: { face: '#15171a', face2: '#0c0d0f', cap: '#2b2f35', ind: '#e9edf0', ring: '#4fd1c5', track: '#050607', ink: '#e4e8eb', ink2: '#87909a', scr: '#06090a', sw: '#1b1e23', swInk: '#4fd1c5', tex: 'none' } }, { id: 'wt', n: 'Wavetable', blurb: 'Two morphing wavetables: growls, pads, leads', look: { face: '#17161d', face2: '#0e0d12', cap: '#2c2a36', ind: '#ece9ff', ring: '#9b8cff', track: '#060509', ink: '#e8e6f2', ink2: '#8d89a3', scr: '#07060b', sw: '#1c1a24', swInk: '#9b8cff', tex: 'none' } },
  { id: 'gr', n: 'Granular', blurb: 'Grains from any sound: textures, stretches', look: { face: '#141917', face2: '#0c100e', cap: '#28302c', ind: '#e6f2ec', ring: '#5fd3a0', track: '#050706', ink: '#e3ece7', ink2: '#86978e', scr: '#060908', sw: '#19201c', swInk: '#5fd3a0', tex: 'none' } },
  { id: 'sub', n: 'Sub', blurb: 'Clean sub with harmonics above it: subs and 808s', look: { face: '#1b1517', face2: '#120d0f', cap: '#33272b', ind: '#f6e7ea', ring: '#ff6b81', track: '#070405', ink: '#f0e4e7', ink2: '#a3878e', scr: '#0a0607', sw: '#21181b', swInk: '#ff6b81', tex: 'none' } },
  { id: 'ins', n: 'Instrument', blurb: 'Pianos, stabs, strings, choirs, keys and basses', look: { face: '#1a1814', face2: '#110f0c', cap: '#2e2a22', ind: '#f3ead7', ring: '#e8c37a', track: '#060504', ink: '#efe6d4', ink2: '#a3977e', scr: '#0a0907', sw: '#1f1c16', swInk: '#e8c37a', tex: 'none' } },
  { id: 'sfx', n: 'FX', blurb: 'One sweep: risers, drops, impacts, lasers', look: { face: '#14181d', face2: '#0d1014', cap: '#252b33', ind: '#e6f0ff', ring: '#5aa9ff', track: '#05070a', ink: '#e3eaf3', ink2: '#8494a8', scr: '#06080b', sw: '#191e25', swInk: '#5aa9ff', tex: 'none' } }];
function openEnginePicker(pi) {
  openSheet('Synth engine', card => { const st = h('div', 'stack');
    for (const e of SYN_ENGINES) { const b = btn(`<b>${e.n}</b><i>${esc(e.blurb)}</i>`, () => { closeSheet(); setEngine(pi, e.id); }, 'btn prow' + (e.id === (synOf(pi).eng || 'analog') ? ' on' : '')); st.append(b); }
    st.append(btn('<b>Not a synth</b><i>Sample, drum or audio track</i>', () => { closeSheet(); openSynthSource(pi); }, 'btn prow')); card.append(st); });
}
// a new engine keeps the shared frame (sub, noise, filter, envelopes, LFOs, macros, modulation) and starts from its own Init
function setEngine(pi, id) { const S = synOf(pi); if ((S.eng || 'analog') === id) return; pushUndo('pad:' + pi); touchPad(pi); S.eng = id; S.name = 'Init'; if (id === 'wt' && !S.wt) S.wt = { a: 'w:Basic Shapes', b: 'w:Basic Shapes' }; if (id === 'gr' && !(S.gr && S.gr.src)) S.gr = { src: P.pads[pi].sample || 'b:jvox' }; if (id === 'sfx') S.p.flt = S.p.flt || 'Off'; if (id === 'ins' && !S.ins) S.ins = 'i:house'; if (id === 'ins') { S.p.flt = 'Off'; S.p.as = S.p.as ?? 1; } if (id === 'sub') { S.p.flt = 'Off'; if (P.pads[pi].voice === 'poly') P.pads[pi].voice = 'mono'; } S.sig = patchSig(S); SYN_ST.pg = 0;
  syncPad(pi); markDirty(); renderView(); audition(pi); }
function renderSynthSound(w, pi, head) {
  synEngPages(pi); const pad = P.pads[pi], pg = SYN_PAGES[SYN_ST.pg], tab = synTab(), eng = SYN_ENGINES.find(e => e.id === (synOf(pi).eng || 'analog')) || SYN_ENGINES[0];
  // the faceplate: engine logo and selector, then tabs, screen and controls (page keys and the Map bar sit above it)
  const dev = h('div', 'dev synDev'), sk = null; dev.dataset.eng = eng.id;   // the parts are built here and set in place by sndInst (ui/inst.js)
  const mb = UI.map ? mapInst(pi) : null;
  { const pages = seg(SYN_PAGES.map(x => x.n), SYN_ST.pg, i => { SYN_ST.pg = i; renderView(); }); pages.classList.add('synPages'); [...pages.children].forEach(k => { const alt = { 'Sub·Noise': 'Sub·Nz', Instrument: 'Instr' }[k.textContent]; if (alt) k.dataset.alt = alt; }); dev.append(pages); }
  const tabs = h('div', 'keys synTabs'); for (const [id, l, hid] of pg.tabs) { if (hid) continue; const b = btn(l, () => { SYN_ST.tab[SYN_ST.pg] = id; renderView(); }, 'key sm' + (id === tab ? ' on' : '')); tabs.append(b); }
  if (pg.n === 'Main') tabs.innerHTML = '';
  let tabKeys = null;   // Env, LFO and Sweep pick their part on lamp keys under the knobs; Filter's keys switch it and pick its model
  if (pg.n === 'Env' || pg.n === 'LFO' || pg.n === 'Sweep') { tabKeys = pg.tabs.filter(t => !t[2]).map(([id, l]) => [l, () => { SYN_ST.tab[SYN_ST.pg] = id; renderView(); }, id === tab]); tabs.innerHTML = ''; }
  if (pg.n === 'Filter') { tabs.innerHTML = ''; const S = synOf(pi), m = S.p.flt ?? 'Ladder', mem = OSC_MEM.get(S) || {}; OSC_MEM.set(S, mem);
    tabKeys = [['On', () => { pushUndo('pad:' + pi); if (m !== 'Off') { mem.flt = m; synSet(pi, 'flt', 'Off'); } else synSet(pi, 'flt', mem.flt || 'Ladder'); syncPad(pi); renderView(); }, m !== 'Off'], [(m === 'Off' ? mem.flt || 'Ladder' : m) + ' ›', () => openFltModel(pi)]]; }
  if (tab === 'mx') { sndMixPage(w, pi, dev.querySelector('.synPages'), { synth: true, inst: { kind: 'synth' } }); return; }
  dev.append(tabs); const cats = (SKINS[engOf(pi)] || {}).cats && tab === 'in' ? insCats(pi) : null; if (cats) dev.append(cats);
  const disp = h('div', 'scr disp' + (sk && sk.screen.pixel ? ' pix' : '')), cv = h('canvas', tab[0] === 'l' && tab !== 'l' ? 'navc' : ''); disp.append(cv); synCv = cv;
  if (/^l\d$/.test(tab)) { cv.classList.add('navc'); cv.setAttribute('aria-label', 'LFO shape'); cv._ctl = lfoCtl; cv._draw = drawSynDisp; bindLfo(cv, lfoSynSrc(pi)); }
  if (isWtPad(pi) && (tab === 'wa' || tab === 'wb' || tab === 'm_wt')) { cv.setAttribute('aria-label', 'Wavetable position'); cv.style.touchAction = 'none'; bindWtScan(cv, pi, tab === 'wb' ? 'b' : 'a'); }
  if (isGrPad(pi) && (tab === 'gr' || tab === 'g2' || tab === 'm_gr')) { cv.classList.add('navc'); cv.setAttribute('aria-label', 'Grain position and spray'); cv._ctl = grCtl; cv._draw = drawSynDisp; bindGrain(cv, pi); }
  const g = h('div', 'kgrid synGrid'); CTL_SKIN = sk ? sk.knob : null; try {
  if (tab === 'mx') { const C = P.chans[pi], redraw = { after: () => {} };
    for (let i = 0; i < 4; i++) { const el = keyParam(pi + '.-1.' + i, Object.assign({ label: STRIP[i].label }, redraw)); el.dataset.col = i; g.append(el); }
    g.append(cellBtn('Output', destName(pi), () => openOutputPicker(pi)), cellBtn('Effects', C.fx.length ? C.fx.map(f => FX_DEFS[f.type].short).join(' ') : 'None', () => openFx(pi, 'sound')),
      cellBtn('Freeze', pad.frz ? 'Frozen' : 'Off', () => { if (pad.frz) { unfreeze(pi); renderView(); hint('Unfrozen'); } else freezePad(pi); }), cellBtn('Preset', synOf(pi).name || 'Init', () => openSynthSource(pi)));
  } else { g.classList.add('k8'); const place = synPlace(tab); g.style.gridTemplateRows = `repeat(${Math.max(2, (synLay(tab).rows || []).length)}, var(--synrow))`;   // always two rows, so every page is the same height
    place.sort((x, y) => x[2] - y[2] || x[1] - y[1]).forEach(([id, c, r, span]) => { const el = synCtl(pi, id); el.style.gridColumn = c + ' / span 2'; el.style.gridRow = r + ' / span ' + span; if (span > 1) el.classList.add('span2'); el.dataset.col = (c - 1) >> 1; g.append(el); }); }
  } finally { CTL_SKIN = null; }
  g.addEventListener('pointerdown', e => { if (!UI.map) return; const c = e.target.closest('[data-syn]'); if (!c) return; e.preventDefault(); e.stopPropagation(); mapPick(pi, c.dataset.syn); }, true);
  g.addEventListener('click', e => { if (UI.map && e.target.closest('[data-syn]')) { e.stopPropagation(); e.preventDefault(); } }, true);
  let abk = null; if (SYN_OSCV[tab]) { w.classList.add('abpg', 'ov-' + tab); abk = oscKeys(pi, tab); }
  if (tab === 'ab') { w.classList.add('abpg'); const kr = abk = h('div', 'abkeys'), mem = OSC_MEM.get(synOf(pi)) || {}; OSC_MEM.set(synOf(pi), mem);
    const tog = (lab, id, offV, onDef) => { const S = synOf(pi), on = (S.p[id] ?? TFSYN_ID[id].d) !== offV; return btn(lab, () => { pushUndo('pad:' + pi); const cur = S.p[id] ?? TFSYN_ID[id].d; if (cur !== offV) { mem[id] = cur; synSet(pi, id, offV); } else synSet(pi, id, mem[id] ?? onDef); syncPad(pi); renderView(); }, 'key sm lamp' + (on ? ' on' : '')); };
    kr.append(tog('Osc A', 'wal', 0, .8), tog('Osc B', 'wbl', 0, .8), tog('Unison', 'uni', 1, 4)); }
  if (synMainTab(tab)) { w.classList.add('mainpg'); const fe = g.querySelector('[data-syn="fen"] .klab'); if (fe) fe.textContent = 'Env amount'; const sd = g.querySelector('[data-syn="sdr"] .klab'); if (sd) sd.textContent = 'Sub drive'; }   // Main, as drawn: bigger knobs, and the filter envelope by what it does
  const pk = dev.querySelector('.synPages');
  sndInst(w, pi, { kind: 'synth', tabs: pk, sub: [tabs, cats], top: mb ? mb.top : null, body: [tab === 'ab' ? wtAB(pi) : SYN_OSCV[tab] ? oscView(pi, tab) : disp], grid: g, grid2: mb ? mb.amts : null, map: mb }); paintMods(g, pi); if (abk) w.append(abk); if (tabKeys) sndKeys(w, tabKeys); requestAnimationFrame(drawSynDisp); setTimeout(drawSynDisp, 0);   // (a frame can be late when the page is busy; the timer makes sure the screen is drawn)
}
function openFltModel(pi) { const S = synOf(pi), cur = S.p.flt ?? 'Ladder', opts = TFSYN_ID.flt.a;
  openSheet('Filter model', card => { const g = h('div', 'g3'); opts.filter(m => m !== 'Off').forEach(m => g.append(btn(m, () => { pushUndo('pad:' + pi); synSet(pi, 'flt', m); syncPad(pi); closeSheet(); renderView(); }, 'btn' + (cur === m ? ' on' : '')))); card.append(g); }); }
function synHeadKey(pi) { const pad = P.pads[pi], k = btn(pad.src === 'synth' ? 'Synth' : pad.src === 'drum' ? 'Drum' : pad.src === 'audio' ? 'Audio' : 'Sample', () => openSynthSource(pi), 'key sm srcKey' + (pad.src !== 'sample' ? ' on' : '')); return k; }
function mapKey(pi) { return btn('Map', () => { UI.map = UI.map ? null : { target: null, route: -1, armed: -1 }; renderView(); }, 'key sm mapKey' + (UI.map ? ' on' : '')); }

/* ----- source and presets ----- */
function applySynthPreset(pi, pr) {
  pushUndo('all'); const pad = P.pads[pi]; touchPad(pi); pad.src = 'synth'; pad.syn = synPatch(pr); pad.syn.sig = patchSig(pad.syn); pad.mode = 'gate';
  if (pr.voice) pad.voice = pr.voice; else if (![SYN_INIT, SYN_FM_INIT, SYN_WT_INIT, SYN_GR_INIT, SYN_SU_INIT, SYN_IN_INIT, SYN_FX_INIT].includes(pr)) pad.voice = 'poly'; pad.glide = pr.glide != null ? pr.glide : pad.glide; pad.poly = Math.max(pad.poly || 8, 8);
  if (!pad.name || SYN_PRESETS.some(x => x.n === pad.name) || FM_PRESETS.some(x => x.n === pad.name) || WT_PRESETS.some(x => x.n === pad.name) || GR_PRESETS.some(x => x.n === pad.name) || SU_PRESETS.some(x => x.n === pad.name) || IN_PRESETS.some(x => x.n === pad.name) || SFX_PRESETS.some(x => x.n === pad.name) || pad.name === 'Init' || pad.name === 'Synth') pad.name = pr.n.slice(0, 12);
  const C = P.chans[pi], fromPreset = C.fx.length && C.pfx === JSON.stringify(C.fx);
  if (pr.fx && (!C.fx.length || fromPreset)) { C.fx = pr.fx.map(fxFromSpec); C.pfx = JSON.stringify(C.fx); syncChan(pi); } else if (!pr.fx && fromPreset) { C.fx = []; C.pfx = null; syncChan(pi); }   // a preset brings its effects; they replace the last preset's, never ones you added or changed
  syncPad(pi); markDirty(); renderAll(); audition(pi);
}
// the sound source: a pad plays its sample or a synth (presets live inside the synth, on the faceplate)
function openSynthSource(pi) {
  const pad = P.pads[pi], smp = pad.sample ? (SAMPLES.get(pad.sample) || {}).name || 'Sound' : 'none loaded';
  openSheet('Sound source · ' + padLabel(pi), card => { const st = h('div', 'stack');
    st.append(btn(`Sample <span class="lsub">${esc(smp)}</span>`, () => { if (pad.src === 'sample') { closeSheet(); return; } pushUndo('pad:' + pi); pad.src = 'sample'; syncPad(pi); markDirty(); closeSheet(); renderAll(); }, 'btn' + (pad.src === 'sample' ? ' on' : '')),
      btn(`Synth <span class="lsub">${pad.syn ? (TF_ENGS[pad.syn.eng] || 'Analog') + ' · ' + esc(pad.syn.name || 'Init') : 'Analog · Init'}</span>`, () => { closeSheet(); if (pad.src === 'synth' && pad.syn) return; if (pad.syn) { pushUndo('pad:' + pi); pad.src = 'synth'; pad.mode = 'gate'; syncPad(pi); markDirty(); renderAll(); } else applySynthPreset(pi, SYN_INIT); }, 'btn' + (pad.src === 'synth' ? ' on' : '')));
    st.append(btn(`Drum <span class="lsub">${pad.drum ? esc(DRUM_MODS[pad.drum.mod].n + ' · ' + drumTypeName(pad.drum.mod, pad.drum.type)) : 'Kick, snare, clap, hats, perc · or a whole kit'}</span>`, () => { closeSheet(); if (pad.src === 'drum') return;
      if (pad.drum) { pushUndo('pad:' + pi); pad.src = 'drum'; pad.mode = 'one'; refreshDrum(pi); renderAll(); } else { makeDrumPad(pi, 'kick', 'DnB Punch'); UI.snd = 0; renderAll(); } }, 'btn' + (pad.src === 'drum' ? ' on' : '')));
    st.append(btn(`Audio track <span class="lsub">recordings along the song: vocals, a reference</span>`, () => { closeSheet(); if (pad.src !== 'audio') makeAudioPad(pi); renderAll(); }, 'btn' + (pad.src === 'audio' ? ' on' : '')));
    st.append(h('div', 'sec', 'Clear')); const cl = h('div', 'g3'); const b = Math.floor(pi / 16);
    cl.append(confirmBtn('Pad', 'Again', () => { closeSheet(); clearPad(pi); }), confirmBtn('Bank ' + BANKS[b], 'Again', () => { closeSheet(); clearPads(Array.from({ length: 16 }, (_, k) => b * 16 + k), 'Bank ' + BANKS[b]); }),
      confirmBtn('All pads', 'Again', () => { closeSheet(); clearPads(Array.from({ length: 64 }, (_, k) => k), 'All pads'); }));
    st.append(cl); card.append(st); });
}
/* ----- presets: factory ones per engine, plus your own (kept on this device for every project) ----- */
let USER_PRESETS = [];
async function loadUserPresets() { const v = await DB.get('kv', 'synPresets'); USER_PRESETS = Array.isArray(v) ? v.filter(x => x && x.n && x.syn).map(x => Object.assign(x, { n: tfName(x.n, 30) })) : []; }
function saveUserPresets() { DB.put('kv', 'synPresets', USER_PRESETS); }
const patchSig = s => { const j = JSON.stringify([s.p, s.mods, s.lfo, s.wt || null, s.gr || null, s.ins || null]); let hsh = 0; for (let i = 0; i < j.length; i++) hsh = (hsh * 31 + j.charCodeAt(i)) | 0; return hsh; };
const engPresets = pi => isXPad(pi) ? [SYN_FX_INIT, ...SFX_PRESETS] : isInPad(pi) ? [SYN_IN_INIT, ...IN_PRESETS] : isSuPad(pi) ? [SYN_SU_INIT, ...SU_PRESETS] : isFmPad(pi) ? [SYN_FM_INIT, ...FM_PRESETS] : isWtPad(pi) ? [SYN_WT_INIT, ...WT_PRESETS] : isGrPad(pi) ? [SYN_GR_INIT, ...GR_PRESETS] : [SYN_INIT, ...SYN_PRESETS];
const sameEng = (u, pi) => (u.eng || 'analog') === engOf(pi);
function presetList(pi) { return [engPresets(pi)[0], ...USER_PRESETS.filter(u => sameEng(u, pi)).map(u => Object.assign({ user: true }, u)), ...engPresets(pi).slice(1)]; }
function loadPresetEntry(pi, pr) { if (pr.user) applyUserPreset(pi, pr); else applySynthPreset(pi, pr); }
function applyUserPreset(pi, u) {
  pushUndo('all'); const pad = P.pads[pi]; touchPad(pi); pad.src = 'synth'; pad.mode = 'gate'; pad.syn = normalizeSyn(JSON.parse(JSON.stringify(u.syn))); pad.syn.name = u.n; pad.syn.sig = patchSig(pad.syn);
  if (u.voice) pad.voice = u.voice; if (u.glide != null) pad.glide = u.glide; syncPad(pi); markDirty(); renderAll(); audition(pi);
}
function stepPreset(pi, d) { const L = presetList(pi), cur = synOf(pi).name, i = L.findIndex(x => x.n === cur), pr = L[(i < 0 ? 0 : i + d + L.length) % L.length];
  const wt = pr.user ? pr.syn && pr.syn.wt : pr.wt, tk = wt ? [wt.a, wt.b].filter(Boolean) : [];   // a factory wavetable it needs is made off to the side first
  if (typeof wtReady === 'function' && tk.some(k => k.startsWith('w:') && !WTPREP.has(k))) wtReady(tk).then(() => loadPresetEntry(pi, pr)); else loadPresetEntry(pi, pr); }
function savePresetAs(pi, name) {
  const pad = P.pads[pi], S = synOf(pi); name = (name || '').trim().slice(0, 24); if (!name) { toast('Give the preset a name'); return false; }
  const ex = USER_PRESETS.findIndex(x => x.n === name), rec = { n: name, g: 'Yours', eng: S.eng || 'analog', voice: pad.voice, glide: pad.glide, syn: JSON.parse(JSON.stringify({ eng: S.eng, p: S.p, mods: S.mods, lfo: S.lfo, wt: S.wt, gr: S.gr })), t: Date.now() };
  if (ex >= 0) USER_PRESETS[ex] = rec; else USER_PRESETS.unshift(rec); saveUserPresets();
  S.name = name; S.sig = patchSig(S); markDirty(); toast(ex >= 0 ? `Updated preset "${name}"` : `Saved preset "${name}"`); return true;
}
function openPresetBrowser(pi) {
  const S = synOf(pi), eng = (SYN_ENGINES.find(e => e.id === (S.eng || 'analog')) || SYN_ENGINES[0]).n; let editing = false;
  openSheet(eng + ' presets', card => { const st = h('div', 'stack'); card.append(st);
    const draw = () => { st.innerHTML = ''; const changed = S.sig != null && patchSig(S) !== S.sig;
      // save: type a name and save, or update the preset you started from
      const sv = h('div', 'saveRow'), inp = h('input', 'textin'); inp.value = S.name && S.name !== 'Init' ? S.name : ''; inp.placeholder = 'Name your sound'; inp.maxLength = 24;
      const go = () => { if (savePresetAs(pi, inp.value)) { closeSheet(); renderView(); } }; inp.onkeydown = e => { if (e.key === 'Enter') go(); };
      sv.append(inp, btn('Save', go, 'btn on')); st.append(h('div', 'sec', changed ? 'Save · this sound has changes' : 'Save'), sv);
      const mine = USER_PRESETS.filter(u => sameEng(u, pi));
      if (mine.length) { st.append(h('div', 'sec', 'Yours')); const l = h('div', 'g2');
        for (const u of mine) l.append(btn(editing ? `${esc(u.n)} <span class="lsub warn">remove</span>` : esc(u.n), () => { if (editing) { USER_PRESETS = USER_PRESETS.filter(x => x !== u); saveUserPresets(); draw(); return; } closeSheet(); applyUserPreset(pi, u); }, 'btn' + (S.name === u.n ? ' on' : '')));
        l.append(btn(editing ? 'Done removing' : 'Remove presets…', () => { editing = !editing; draw(); }, 'btn warn')); st.append(l); }
      let grp = null, l = null;
      for (const pr of engPresets(pi)) { if (pr.g !== grp) { grp = pr.g; st.append(h('div', 'sec', grp)); l = h('div', 'g2'); st.append(l); }
        l.append(btn(esc(pr.n), () => { closeSheet(); applySynthPreset(pi, pr); }, 'btn' + (S.name === pr.n ? ' on' : ''))); } };
    draw(); });
}
/* ----- the screen ----- */
// each engine's screen has its own palette and typeface (ui/skins.js): the drawings below read COL and FONT_LCD, so they're lent the screen's for the draw;
// a glowing screen gets a soft glow on everything, a pixel screen draws at one point per pixel and is shown blocky
function drawSynDisp() { if (UI.view === 'sound' && synOf(UI.pad) && isWtPad(UI.pad) && synTab() === 'ab') return drawWtAB(); if (UI.view === 'sound' && synOf(UI.pad) && SYN_OSCV[synTab()]) return drawOscView(); const cv = synCv; if (!cv || !cv.isConnected) return; const S = synOf(UI.pad); if (!S) return;
  const sk = synSkin(UI.pad), sc = sk && sk.screen; if (!sc) return drawSynDisp0(cv, null);
  const keep = [COL, FONT_LCD]; COL = Object.assign({}, COL, { bg: sc.bg, ink: sc.ink, mute: sc.mute, dim: sc.dim, line: sc.line, accent: sc.accent }); FONT_LCD = sc.font;
  try { drawSynDisp0(cv, sc); } finally { COL = keep[0]; FONT_LCD = keep[1]; } }
let SYN_CAP = null;   // a screen's captions, drawn last on the screen's own colour so the picture never runs through them
function drawSynDisp0(cv, sc) { SYN_CAP = []; try { drawSynDisp1(cv, sc); } finally { const q = SYN_CAP; SYN_CAP = null; q.forEach(f => f()); } }
function drawSynDisp1(cv, sc) {
  const pi = UI.pad, S = synOf(pi);
  const r = innerBox(cv.parentNode), dpr = sc && sc.pixel ? 1 : Math.min(2, window.devicePixelRatio || 1), W = Math.max(1, Math.round(r.width)), H = Math.max(1, r.height);
  cv.parentNode.classList.toggle('gone', H < 34); if (H < 34) return;   // too small to read: the screen steps aside until there's room
  if (cv.width !== Math.round(W * dpr) || cv.height !== Math.round(H * dpr)) { cv.width = Math.round(W * dpr); cv.height = Math.round(H * dpr); }
  const g = cv.getContext('2d'); g.setTransform(dpr, 0, 0, dpr, 0, 0); g.shadowBlur = 0; g.fillStyle = COL.bg; g.fillRect(0, 0, W, H);
  if (sc && sc.bg2) { const gr = g.createLinearGradient(0, 0, 0, H); gr.addColorStop(0, sc.bg); gr.addColorStop(1, sc.bg2); g.fillStyle = gr; g.fillRect(0, 0, W, H); }
  if (sc && sc.glow) { g.shadowColor = sc.glowCol; g.shadowBlur = sc.glow; }
  const main = synMainTab(synTab()), fs = sc ? sc.fs : 1, v = id => S.p[id] ?? TFSYN_ID[id].d, tab = main ? SYN_MAIN_PIC[engOf(pi)] || 'vo' : synTab(), col = sc ? sc.trace : (ENG_COL[engOf(pi)] || [0, PAD_COLORS[P.pads[pi].color]])[1];
  const txt = (t, x, y, c = COL.mute, al = 'left') => { g.fillStyle = c; let sz = 10.5 * fs; g.font = `${sc ? 400 : 500} ${sz.toFixed(1)}px ${FONT_LCD}`; g.textAlign = al; g.textBaseline = 'middle';
    const room = al === 'left' ? W - x - 4 : al === 'right' ? x - 4 : W - 8, tw = g.measureText(t).width; if (tw > room && room > 20) { sz = Math.max(6, sz * room / tw); g.font = `${sc ? 400 : 500} ${sz.toFixed(1)}px ${FONT_LCD}`; }   // a long line gets smaller rather than running off the screen
    const sb = g.shadowBlur; if (sb > 1.5) g.shadowBlur = 1.5; if (y < Math.min(H / 2, 30) && SYN_CAP) { const st = { f: g.font, c: g.fillStyle }; SYN_CAP.push(() => { g.font = st.f; g.fillStyle = st.c; g.textAlign = al; g.textBaseline = 'middle'; const w2 = g.measureText(t).width, x0 = al === 'left' ? x : al === 'right' ? x - w2 : x - w2 / 2; g.shadowBlur = 0; g.globalAlpha = .85; g.fillStyle = COL.bg; g.fillRect(x0 - 3, y - sz * .62, w2 + 6, sz * 1.24); g.globalAlpha = 1; g.fillStyle = st.c; g.fillText(t, x, y); g.textAlign = 'left'; }); g.shadowBlur = sb; g.textAlign = 'left'; return; }
    g.fillText(t, x, y); g.shadowBlur = sb; g.textAlign = 'left'; };   // text keeps only a faint glow, so it stays crisp
  const grid = () => { g.fillStyle = COL.line; for (let k = 1; k < 4; k++) g.fillRect(Math.round(W * k / 4), 0, 1, H); g.fillRect(0, Math.round(H / 2), W, 1); };
  const line = (fn, c = col, lw = 2) => { g.beginPath(); for (let x = 0; x <= W; x++) { const y = fn(x / W); x ? g.lineTo(x, y) : g.moveTo(x, y); } g.strokeStyle = c; g.lineWidth = lw; g.stroke(); };
  const wave = (w, ph, pw) => { ph -= Math.floor(ph); switch (w) { case 'Sine': return Math.sin(ph * 2 * Math.PI); case 'Triangle': return ph < .5 ? 4 * ph - 1 : 3 - 4 * ph; case 'Saw': return 2 * ph - 1; case 'Square': return ph < .5 ? 1 : -1; default: return ph < pw ? 1 : -1; } };
  if (tab === 'ph' || tab === 'wp' || tab === 'fp') {   // start phase: how each oscillator begins a note (solid), and where Random can move it (faint copies)
    const lanes = tab === 'ph' ? [1, 2, 3].map(k => ({ n: 'Osc ' + k, h: v('o' + k + 'h'), w: v('o' + k + 'w'), pw: v('o' + k + 'p'), on: k === 1 || v('o' + k + 'l') > .0005 }))
      : tab === 'wp' ? ['a', 'b'].map(k => ({ n: 'Osc ' + k.toUpperCase(), h: v('w' + k + '9'), w: 'Sine', pw: .5, on: k === 'a' || v('w' + k + 'l') > .0005 }))
      : [1, 2, 3, 4].map(k => ({ n: 'Op ' + k, h: v('f' + k + 'h'), w: 'Sine', pw: .5, on: true }));
    const rph = v('rph'), lh = (H - 6) / lanes.length, X0 = 64;
    lanes.forEach((ln, k) => { const yc = 3 + lh * (k + .5), amp = lh * .36;
      g.fillStyle = COL.line; g.fillRect(X0, Math.round(yc), W - X0 - 6, 1);
      const draw = (ph0, c, lw, a) => { g.beginPath(); for (let x = X0; x <= W - 6; x++) { const y = yc - wave(ln.w, ph0 + (x - X0) / (W - X0 - 6) * 1.5, ln.pw) * amp; x > X0 ? g.lineTo(x, y) : g.moveTo(x, y); } g.globalAlpha = a; g.strokeStyle = c; g.lineWidth = lw; g.lineJoin = 'round'; g.stroke(); g.globalAlpha = 1; };
      if (rph > .005) for (let q = 1; q <= 6; q++) draw(ln.h / 360 + rph * q / 6, col, 1, .18);
      draw(ln.h / 360, ln.on ? col : COL.dim, 2);
      g.fillStyle = ln.on ? col : COL.dim; g.beginPath(); g.arc(X0, yc - wave(ln.w, ln.h / 360, ln.pw) * amp, 3, 0, 2 * Math.PI); g.fill();
      txt(ln.n, 8, yc - 7, ln.on ? COL.ink : COL.dim); txt(Math.round(ln.h) + '°', 8, yc + 7, COL.mute); });
    if (rph > .005) txt('Random ' + Math.round(rph * 100) + '%', W - 8, 10, COL.mute, 'right');
    return; }
  if (main && engOf(pi) === 'analog') { drawAnalogScope(g, W, H, v, txt, col, wave); return; }
  if (main && engOf(pi) === 'sub') { drawSubMain(g, W, H, v, txt, col, pi); return; }
  if (main && engOf(pi) === 'ins') { drawInsMain(g, W, H, v, txt, col, S); return; }
  if (main && engOf(pi) === 'fm') { drawFmMain(g, W, H, v, txt, col, pi); return; }
  if (main && SYN_MAIN_RIDGE[engOf(pi)]) { drawSoundRidge(g, W, H, txt, col, pi); return; }
  if (isFmPad(pi) && (tab === 'fa' || /^f\d$/.test(tab) || tab === 'vo')) { drawFmDisp(g, W, H, v, tab, txt, grid, col); return; }
  if (isWtPad(pi) && (tab === 'wa' || tab === 'wb' || tab === 'vo')) { drawWtDisp(g, W, H, v, tab, txt, grid, col, S); return; }
  if (isXPad(pi) && /^x[snohz]$/.test(tab)) { drawXDisp(g, W, H, v, txt, col, grid, tab); return; }
  if (isInPad(pi) && (tab === 'in' || tab === 'sv')) { drawInDisp(g, W, H, v, txt, col, synOf(pi)); return; }
  if (isSuPad(pi) && /^s[uh8v]$/.test(tab)) { drawSuDisp(g, W, H, v, tab, txt, grid, col); return; }
  if (isGrPad(pi) && (tab === 'gr' || tab === 'g2' || tab === 'vo')) { drawGrDisp(g, W, H, v, tab, txt, grid, col, S, cv); return; }
  if (/^o\d$/.test(tab) || tab === 'vo') {   // the oscillator mix: two cycles of what the three oscillators add up to
    grid(); const oscs = [1, 2, 3].map(k => ({ w: v('o' + k + 'w'), r: Math.pow(2, v('o' + k + 'o') + v('o' + k + 's') / 12), l: k === 3 && v('o3x') === 'LFO' ? 0 : v('o' + k + 'l'), pw: v('o' + k + 'p') }));
    const r0 = oscs[0].r, cyc = 2, N = Math.max(400, W * 2);   // osc 1 shows two cycles; the others are drawn relative to it
    const sum = x => oscs.reduce((a, o) => a + o.l * wave(o.w, x * cyc * o.r / r0, o.pw), 0); let mx = .3; for (let i = 0; i < 256; i++) mx = Math.max(mx, Math.abs(sum(i / 256)));
    const plot = (fn, c, lw, a = 1) => { g.beginPath(); for (let i = 0; i <= N; i++) { const x = i / N, y = H / 2 - fn(x) * H * .36; i ? g.lineTo(x * W, y) : g.moveTo(x * W, y); } g.globalAlpha = a; g.strokeStyle = c; g.lineWidth = lw; g.lineJoin = 'round'; g.stroke(); g.globalAlpha = 1; };
    if (tab !== 'vo') { const o = oscs[+tab[1] - 1]; plot(x => sum(x) / mx, COL.mute, 1.2, .5); if (o.l > .0005 || tab === 'o1') plot(x => wave(o.w, x * cyc * o.r / r0, o.pw), col, 2.2); else txt('This oscillator is off: raise its Level', W / 2, H / 2 + 18, COL.dim, 'center'); }
    else plot(x => sum(x) / mx, col, 2.2);
    const U = v('uni'); if (tab === 'vo' && U > 1 && !main) { const det = v('det'), spr = v('spr'); for (let u = 0; u < U; u++) { const x = (2 * u / (U - 1) - 1); g.fillStyle = COL.accent; g.fillRect(W / 2 + x * spr * W * .42 - 1, H - 14 - Math.abs(x) * det * 30, 3, 8); } txt(`${U} voices · detune ${Math.round(det * 100)}% · spread ${Math.round(spr * 100)}%`, 8, 12); }
    else txt(main ? 'Osc mix · ' + [1, 2, 3].filter(k => k === 1 || oscs[k - 1].l > .0005).map(k => v('o' + k + 'w')).join(' + ') : tab === 'vo' ? 'Voice: unison, feedback, pitch, level, glide' : `Osc ${tab[1]} · ${v('o' + tab[1] + 'w')}${tab === 'o3' && v('o3x') === 'LFO' ? ' · LFO' : ''}`, 8, 12);
    return;
  }
  if (tab === 'sb' || tab === 'nz') {
    grid(); const fx = f => Math.log(f / 20) / Math.log(1000) * W, yv = db => H * .15 + (-db / 36) * H * .7;
    if (tab === 'sb') { const spl = v('spl'), ratio = .6 + spl * 2.4, f0 = 65.4, fc = Math.max(30, Math.min(300, f0 * ratio));
      g.globalAlpha = .9; line(x => { const f = 20 * Math.pow(1000, x); if (spl < .001) return yv(0); const r4 = Math.pow(f / fc, 4); return yv(10 * Math.log10(r4 * r4 / (1 + r4 * r4) + 1e-9) / 1); }, col);
      if (v('sbl') > .001) { const fs = f0 * (v('sbo') === '−2 oct' ? .25 : v('sbo') === '0 oct' ? 1 : .5); g.fillStyle = COL.accent; const x = fx(fs); g.fillRect(x - 2, yv(0) + 4, 4, H * .7 * v('sbl')); txt('sub', x + 6, yv(0) + 14, COL.accent); }
      txt(spl < .001 ? 'Sub split off · the engine keeps its own low end' : `Engine cut below ${Math.round(fc)} Hz on a C2, following every note`, 8, 12); }
    else { const n = v('nzn'), b = v('nzb'), d = v('nzd'); let s = 7; const rnd = () => (s = (s * 16807) % 2147483647) / 2147483647 * 2 - 1;
      line(x => H / 2 - Math.tanh((rnd() * n * .8 + Math.sin(x * 12 * Math.PI) * b) * (1 + d * d * 24) * .5) * H * .32, col, 1.2);
      txt(v('nzl') < .001 ? 'Noise crunch off · raise Level to hear it' : `Noise ${Math.round(n * 100)}% + body ${Math.round(b * 100)}% → drive → high-pass ${hzStr(v('nzh'))}`, 8, 12); }
    return;
  }
  if (tab === 'fl') {   // approximate response of the chosen model
    const t = v('flt'), fc = v('cut'), res = v('res'), shp = v('shp'), fx = f => Math.log(f / 20) / Math.log(1000) * W, yv = db => H * .25 + (-db / 48) * H * .7, bot = H - 26;
    const mag = (f, fcc = fc) => { const w = f / fcc;
      switch (t) {
        case 'Off': return 0;
        case 'Clean': { const k = 2 - 1.96 * res, den = Math.hypot(1 - w * w, k * w), lp = 1 / den, bp = k * w / den, hp = w * w / den, m = shp < .5 ? lp + (bp - lp) * shp * 2 : bp + (hp - bp) * (shp - .5) * 2; return 20 * Math.log10(m + 1e-6); }
        case 'Clean 24': { const st = k => { const den = Math.hypot(1 - w * w, k * w); return [1 / den, k * w / den, w * w / den]; }, a = st(1.848), b = st(.765 - .755 * Math.pow(res, .75)), mo = q => shp < .5 ? q[0] + (q[1] - q[0]) * shp * 2 : q[1] + (q[2] - q[1]) * (shp - .5) * 2;
          b[1] *= .765 / (.765 - .755 * Math.pow(res, .75)); return 20 * Math.log10(mo(a) * mo(b) + 1e-6); }
        case 'Notch': { const k = 1.6 * (1 - .9 * res), r = Math.pow(2, shp), n = q => Math.abs(1 - q * q) / Math.hypot(1 - q * q, k * q); return 20 * Math.log10(n(f / (fcc / r)) * n(f / (fcc * r)) + 1e-6); }
        case 'Phaser': { const r = Math.pow(2, .35 + shp * 1.2), ph = q => -2 * Math.atan2(1.2 * q, 1 - q * q), p = ph(f / (fcc / r)) + ph(f / (fcc * r)), fb = res * .9;
          const re = Math.cos(p), im = Math.sin(p), dr = 1 - fb * re, di = -fb * im, yr = (re * dr + im * di) / (dr * dr + di * di), yi = (im * dr - re * di) / (dr * dr + di * di); return 20 * Math.log10(Math.hypot(1 + yr, yi) * .5 + 1e-6); }
        case 'Formant': { const V = [[800, 1150, 2900], [350, 2000, 2800], [270, 2140, 2950], [450, 800, 2830], [325, 700, 2700]], vv = shp * 3.999, vi = Math.floor(vv), vf = vv - vi; let m = 0;
          for (let k = 0; k < 3; k++) { const q = (V[vi][k] + (V[vi + 1][k] - V[vi][k]) * vf) * fcc / 1000, Q = 3 + res * 15, r = f / q; m += [1, .5, .25][k] / Math.hypot(1, Q * (r - 1 / r)); } return 20 * Math.log10(m + 1e-6); }
        case 'Comb': { const d = 1 / fcc, fb = res * .97 * (shp > .5 ? -1 : 1); return 20 * Math.log10(Math.abs(1 + Math.cos(2 * Math.PI * f * d)) * .5 / Math.abs(1 - fb * Math.cos(2 * Math.PI * f * d)) + 1e-6) * .5; }
        default: { const poles = t === 'Diode' ? 3 : t === 'Screamer' ? 2 : 4 - 2 * shp, lp = 1 / Math.pow(1 + w * w, poles / 2), bump = 1 + res * 3.2 * Math.exp(-Math.pow(Math.log(w), 2) * 10);
          const hp = t === 'Screamer' && shp > .5 ? w * w / Math.sqrt(1 + w * w * w * w) : 1; return 20 * Math.log10(lp * bump * (t === 'Screamer' && shp > .5 ? hp / Math.max(lp, 1e-6) * lp : 1) + 1e-6); } } };
    const fen = v('fen'); if (t !== 'Off' && Math.abs(fen) > .02) for (let k = 8; k >= 1; k--) { const fk = Math.max(20, Math.min(20000, fc * Math.pow(2, fen * 6 * k / 8))); g.globalAlpha = .14 + .025 * (8 - k); line(x => Math.max(2, Math.min(bot, yv(mag(20 * Math.pow(1000, x), fk)))), COL.ink, 1); g.globalAlpha = 1; }   // where Env 2 takes it: a faint ridge
    g.fillStyle = COL.line; g.fillRect(0, bot, W, 1);
    line(x => Math.max(2, Math.min(bot, yv(mag(20 * Math.pow(1000, x))))));
    if (t !== 'Off') { g.fillStyle = COL.ink; g.beginPath(); g.arc(fx(fc), Math.max(4, Math.min(bot, yv(mag(fc)))), 4, 0, 7); g.fill(); }
    const sw = t === 'Clean' || t === 'Clean 24' ? (shp < .2 ? 'low-pass' : shp < .4 ? 'low/band' : shp < .6 ? 'band-pass' : shp < .8 ? 'band/high' : 'high-pass') : t === 'Ladder' ? (shp < .5 ? '24 dB' : '12 dB') : t === 'Screamer' ? (shp < .5 ? 'low-pass' : 'high-pass')
      : t === 'Formant' ? 'vowel ' + 'AEIOU'[Math.min(4, Math.round(shp * 4))] : t === 'Comb' ? (shp > .5 ? 'hollow' : 'tuned') : t === 'Notch' ? (shp < .01 ? 'one notch' : `±${shp.toFixed(1)} oct`) : t === 'Phaser' ? `spread ${Math.round(shp * 100)}%` : `squelch ${Math.round(shp * 100)}%`;
    sndCap(g, W, H, t === 'Off' ? ['filter off', 'drive still works'] : [t, hzStr(fc), sw, 'after the oscillators'], t !== 'Off' && Math.abs(fen) > .02 ? 'Env 2 sweeps it' : ''); return;
  }
  if (/^e[a23]$/.test(tab)) {   // the envelope with its curves
    const e = tab === 'ea' ? 'a' : tab[1], A = v(e + 'a'), D = v(e + 'd'), Sus = v(e + 's'), R = v(e + 'r'), ca = v(e + 'c') * .85, ck = v(e + 'k') * .85, hold = Math.max(.15, (A + D) * .35), tot = A + D + hold + R;
    if (envLoopRate(S, e)) {   // looping at a note value: four cycles of the shape, each exactly one step of that value
      const cy = A + D, X = t => 10 + (W - 20) * t / (cy * 4), Y = y => H - 12 - (H - 40) * y; grid(); g.beginPath(); g.moveTo(X(0), Y(0));
      for (let c = 0; c < 4; c++) { const o = c * cy, f = c ? Sus : 0; for (let i = 1; i <= 30; i++) g.lineTo(X(o + A * i / 30), Y(f + (1 - f) * tfCurve(i / 30, ca))); for (let i = 1; i <= 30; i++) g.lineTo(X(o + A + D * i / 30), Y(1 + (Sus - 1) * tfCurve(i / 30, ck))); }
      g.strokeStyle = col; g.lineWidth = 2.2; g.stroke(); g.lineTo(X(cy * 4), Y(0)); g.lineTo(X(0), Y(0)); g.globalAlpha = .12; g.fillStyle = col; g.fill(); g.globalAlpha = 1;
      txt(`${tab === 'ea' ? 'Amp' : 'Env ' + e} · Loop every ${envLoopRate(S, e)} · A ${Math.round(A / cy * 100)}% · D ${Math.round(D / cy * 100)}% · S ${Math.round(Sus * 100)}%`, 8, 12); return; }
    // the picked envelope in colour, the other two as fine lines behind it, all on one time scale
    const env = q => { const a = v(q + 'a'), d = v(q + 'd'), su = v(q + 's'), r = v(q + 'r'), c1 = v(q + 'c') * .85, c2 = v(q + 'k') * .85, hd = Math.max(.15, (a + d) * .35); return { a, d, su, r, c1, c2, hd, tot: a + d + hd + r }; };
    const others = ['a', '2', '3'].filter(q => q !== e), tmax = Math.max(tot, ...others.map(q => env(q).tot)), bot = H - 26;
    const X = t => 12 + (W - 24) * t / tmax, Y = y => bot - (bot - 16) * y;
    const path = E => { const p = [[X(0), Y(0)]]; for (let i = 1; i <= 40; i++) p.push([X(E.a * i / 40), Y(tfCurve(i / 40, E.c1))]); for (let i = 1; i <= 40; i++) p.push([X(E.a + E.d * i / 40), Y(1 + (E.su - 1) * tfCurve(i / 40, E.c2))]);
      p.push([X(E.a + E.d + E.hd), Y(E.su)]); for (let i = 1; i <= 40; i++) p.push([X(E.a + E.d + E.hd + E.r * i / 40), Y(E.su * (1 - tfCurve(i / 40, E.c2)))]); return p; };
    g.fillStyle = COL.line; g.fillRect(12, Math.round(bot), W - 24, 1);
    others.forEach((q, k) => { const E = env(q), p = path(E); sLine(g, p, COL.ink, 1, .35); const at = p[Math.min(p.length - 1, k ? 95 : 50)]; vText(g, q === 'a' ? 'Amp' : 'Env ' + q, Math.min(W - 40, at[0] + 6), Math.max(12, at[1] - 8), COL.mute, 'left', 10, 400); });
    const me = path({ a: A, d: D, su: Sus, r: R, c1: ca, c2: ck, hd: hold }); sLine(g, me, col, 2); [[A, 1], [A + D, Sus], [A + D + hold, Sus]].forEach(([t, y]) => sDot(g, X(t), Y(y)));
    const ts = x => { if (v(e + 'y') === 'Sync') { const k = tfEnvDiv(x); if (k >= 0) return TF_ENV_DIVS[k][0]; } return secStr(x); };
    sndCap(g, W, H, [`${tab === 'ea' ? 'Amp' : 'Env ' + e} · A ${ts(A)} · D ${ts(D)} · S ${Math.round(Sus * 100)}% · R ${ts(R)}`, ...(v(e + 'm') !== 'Normal' ? [v(e + 'm')] : [])], others.map(q => q === 'a' ? 'Amp' : 'Env ' + q).join(' · ') + ' behind'); return;
  }
  if (tab === 'mc') { grid(); const routes = (S.mods || []).filter(m => m.s >= 12);
    [1, 2, 3, 4].forEach((k, i) => { const y = 18 + i * (H - 24) / 4, val = v('m' + k), mine = routes.filter(m => m.s === 11 + k);
      g.fillStyle = COL.raised2; g.fillRect(8, y - 5, W * .3, 10); g.fillStyle = COL.accent; g.fillRect(8, y - 5, W * .3 * val, 10);
      txt(`Macro ${k}` + (mine.length ? ' → ' + mine.map(m => (mapTgt(pi, m.d) || { l: m.d }).l + ' ' + (m.a > 0 ? '+' : '') + Math.round(m.a * 100) + '%').join(', ') : ' · not mapped (use Map)'), W * .3 + 16, y, mine.length ? COL.ink : COL.dim); });
    return; }
  if (/^l\d$/.test(tab)) {   // the drawn LFO: points, curves, and the grid when snapping
    const k = +tab[1] - 1, pts = S.lfo[k], T = tfLfoTable(pts), X = x => 8 + (W - 16) * x, Y = y => 24 + (H - 34) * (1 - y);
    g.fillStyle = COL.line; const sn = [0, 4, 8, 16][SYN_ST.snap]; if (sn) for (let i = 1; i < sn; i++) g.fillRect(Math.round(X(i / sn)), 0, 1, H); g.fillRect(0, Math.round(Y(.5)), W, 1);
    [0, 1, 2, 3].filter(j => j !== k && S.lfo[j] && JSON.stringify(S.lfo[j]) !== JSON.stringify(pts)).forEach(j => { const T2 = tfLfoTable(S.lfo[j]), p = []; for (let i = 0; i <= 128; i++) p.push([X(i / 128), Y((T2[(i * 2) & 255] + 1) / 2)]); sLine(g, p, COL.ink, 1, .28); const lx = .2 + .25 * j; vText(g, 'LFO ' + (j + 1), X(lx) + 4, Y((T2[Math.round(lx * 255)] + 1) / 2) - 8, COL.mute, 'left', 10, 400); });   // the other three, faint behind
    g.beginPath(); for (let i = 0; i <= 256; i++) { const y = (T[i & 255] + 1) / 2; i ? g.lineTo(X(i / 256), Y(y)) : g.moveTo(X(0), Y(y)); } g.strokeStyle = col; g.lineWidth = 2; g.stroke();
    pts.forEach((q, i) => { g.beginPath(); g.arc(X(q.x), Y(q.y), i === LFOED.sel ? 6.5 : 4.5, 0, 7); g.fillStyle = i === LFOED.sel ? COL.accent : COL.ink; g.fill(); });
    const uses = (S.mods || []).filter(m => m.s === 3 + k); txt(`LFO ${k + 1} · ${(S.p['l' + (k + 1) + 'y'] ?? 'Sync') === 'Sync' ? (S.p['l' + (k + 1) + 'd'] ?? '1/4') : hzStr(S.p['l' + (k + 1) + 'r'] ?? 2)} · ` + (uses.length ? '→ ' + uses.map(m => (mapTgt(pi, m.d) || { l: m.d }).l).join(', ') : 'not mapped yet (use Map)'), 8, 11, uses.length ? COL.mute : COL.dim);
    if (NAV.mode === 'canvas' && NAV.el === cv) { g.strokeStyle = COL.accent; g.setLineDash([4, 3]); g.strokeRect(1.5, 1.5, W - 3, H - 3); g.setLineDash([]); }
    return;
  }
  txt('Channel: level, pan, sends, output and effects', 8, 12);
}

/* ----- FM screens: the algorithm (who feeds whom, coloured by mode, brightness = level) and one operator's tone and envelope ----- */
function fmWave(w, ph) { ph -= Math.floor(ph); const a = 2 * Math.PI * ph, sn = Math.sin;
  switch (w) { case 'Digital': return Math.round(sn(a) * 7) / 7; case 'Triangle': return ph < .5 ? 4 * ph - 1 : 3 - 4 * ph; case 'Saw': return 2 * ph - 1; case 'Square': return ph < .5 ? 1 : -1;
    case 'Sine 1+2': return (sn(a) + .5 * sn(2 * a)) / 1.3; case 'Sine 1+3': return (sn(a) + .5 * sn(3 * a)) / 1.1; case 'Saw 3': return (sn(a) + sn(2 * a) / 2 + sn(3 * a) / 3) / 1.37; case 'Square 3': return (sn(a) + sn(3 * a) / 3 + sn(5 * a) / 5) / 1.0;
    case 'Noise': { const x = Math.sin(ph * 9973.1) * 43758.5; return (x - Math.floor(x)) * 2 - 1; } default: return sn(a); } }
function drawFmDisp(g, W, H, v, tab, txt, grid, col) {
  const al = TF_ALGS.find(a => a[0] === v('alg')) || TF_ALGS[0], tg = [0, al[1], al[2], al[3]], car = al[4];
  if (tab === 'vo') { grid(); const U = v('uni'), det = v('det'), spr = v('spr');
    if (U > 1) for (let u = 0; u < U; u++) { const x = (2 * u / (U - 1) - 1); g.fillStyle = COL.accent; g.fillRect(W / 2 + x * spr * W * .42 - 1, H - 14 - Math.abs(x) * det * 30, 3, 8); }
    txt(U > 1 ? `${U} voices · each stacks all four operators · detune ${Math.round(det * 100)}%` : 'Voice: unison, pitch, level, glide', 8, 12); return; }
  if (tab === 'fa') {
    const d = [0, 0, 0, 0]; for (let k = 1; k < 4; k++) for (let t = 0; t < k; t++) if ((tg[k] >> t) & 1) d[k] = Math.max(d[k], d[t] + 1);
    const maxD = Math.max(...d), rows = [...Array(maxD + 1)].map((_, r) => [0, 1, 2, 3].filter(k => d[k] === r)), top = 24, bot = H - 12, rowH = (bot - top) / (maxD + 1);
    const bw = Math.min(54, W / 5.5), bh = Math.max(12, Math.min(24, rowH * .62)), pos = [];
    rows.forEach((ks, r) => ks.forEach((k, i) => { pos[k] = { x: W * (i + 1) / (ks.length + 1), y: bot - rowH * (r + .5) }; }));
    g.lineWidth = 1.6; g.strokeStyle = COL.mute;
    for (let k = 0; k < 4; k++) { for (let t = 0; t < 4; t++) if ((tg[k] >> t) & 1) { g.beginPath(); g.moveTo(pos[k].x, pos[k].y + bh / 2); g.lineTo(pos[t].x, pos[t].y - bh / 2); g.stroke(); }
      if ((car >> k) & 1) { g.beginPath(); g.moveTo(pos[k].x, pos[k].y + bh / 2); g.lineTo(pos[k].x, H - 4); g.stroke(); } }
    g.fillStyle = COL.mute; g.fillRect(8, H - 4, W - 16, 2);
    if (v('ffb') > .001) { const q = pos[3]; g.beginPath(); g.arc(q.x + bw / 2 + 5, q.y, Math.min(9, bh * .45), -Math.PI * .8, Math.PI * .8); g.strokeStyle = OPMODE_COL[v('f4m')] || col; g.globalAlpha = .4 + .6 * v('ffb'); g.stroke(); g.globalAlpha = 1; }
    for (let k = 0; k < 4; k++) { const q = pos[k], md = v('f' + (k + 1) + 'm'), c = OPMODE_COL[md] || col, lv = v('f' + (k + 1) + 'l');
      g.globalAlpha = .15 + .7 * lv; g.fillStyle = c; g.fillRect(q.x - bw / 2, q.y - bh / 2, bw, bh); g.globalAlpha = 1; g.strokeStyle = c; g.lineWidth = 1.5; g.strokeRect(q.x - bw / 2 + .5, q.y - bh / 2 + .5, bw - 1, bh - 1);
      g.fillStyle = COL.ink; g.font = `600 ${bh > 18 ? 11 : 9.5}px ${FONT_LCD}`; g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillText(String(k + 1) + (md !== 'FM' && bw > 40 ? ' ' + ({ Ring: 'RNG', Filter: 'FLT', 'Filter FM': 'FFM', Fold: 'FLD' })[md] : ''), q.x, q.y + .5); g.textAlign = 'left'; }
    txt(`${al[0]} · depth ${Math.round(v('fmd') * 100)}%` + (v('ffb') > .001 ? ` · feedback ${Math.round(v('ffb') * 100)}%` : ''), 8, 11); return; }
  // one operator
  const k = +tab[1], f = 'f' + k, md = v(f + 'm'), w = v(f + 'w'), c = OPMODE_COL[md] || col, amt = v(f + 't'), split = Math.round(W * .62);
  grid(); g.save(); g.beginPath(); g.rect(0, 0, split, H); g.clip();
  if (md === 'Filter') { const fx = x => x, mag = x => { const wv = Math.pow(2, (x - .5) * 8), q = 2 - 1.96 * v(f + 'q'), den = Math.hypot(1 - wv * wv, q * wv), lp = 1 / den, bp = q * wv / den, hp = wv * wv / den; return amt < .5 ? lp + (bp - lp) * amt * 2 : bp + (hp - bp) * (amt - .5) * 2; };
    g.beginPath(); for (let i = 0; i <= split; i++) { const y = H * .62 - Math.log10(mag(i / split) + 1e-4) * 20 / 40 * H * .55; i ? g.lineTo(i, Math.max(2, Math.min(H - 2, y))) : g.moveTo(i, y); } g.strokeStyle = c; g.lineWidth = 2.2; g.stroke(); }
  else { const shape = ph => { let o = fmWave(w, ph); if (md === 'Fold') o = Math.sin(o * (1 + amt * 7) * Math.PI / 2); return o; };
    g.beginPath(); for (let i = 0; i <= split; i++) { const y = H / 2 - shape(i / split * 2) * H * .32; i ? g.lineTo(i, y) : g.moveTo(i, y); } g.strokeStyle = c; g.lineWidth = 2.2; g.lineJoin = 'round'; g.stroke(); }
  g.restore(); g.fillStyle = COL.line; g.fillRect(split, 0, 1, H);
  const A = v(f + 'a'), D = v(f + 'd'), Sus = v(f + 's'), R = v(f + 'r'), hold = Math.max(.15, (A + D) * .35), tot = A + D + hold + R, ex0 = split + 6, ew = W - ex0 - 6, X = t => ex0 + ew * t / tot, Y = y => H - 8 - (H - 26) * y;
  g.beginPath(); g.moveTo(X(0), Y(0)); g.lineTo(X(A), Y(1)); for (let i = 1; i <= 30; i++) g.lineTo(X(A + D * i / 30), Y(1 + (Sus - 1) * tfCurve(i / 30, -.6 * .85))); g.lineTo(X(A + D + hold), Y(Sus));
  for (let i = 1; i <= 30; i++) g.lineTo(X(A + D + hold + R * i / 30), Y(Sus * (1 - tfCurve(i / 30, -.6 * .85)))); g.strokeStyle = c; g.lineWidth = 1.8; g.stroke();
  const feeds = [0, 1, 2, 3].filter(t => (tg[k - 1] >> t) & 1).map(t => 'Op ' + (t + 1)), heard = (car >> (k - 1)) & 1, lv = v(f + 'l');
  const fq = v(f + 'x') === 'On' ? hzStr(v(f + 'z')) : '×' + (+((v(f + 'c') < .5 ? .5 : v(f + 'c')) * (1 + v(f + 'f'))).toFixed(3));
  txt(lv < .001 ? `Op ${k} is off: raise its Level` : `Op ${k} · ${md}${md === 'Filter' ? '' : ' · ' + w} · ${fq} · ` + (heard ? 'heard' : feeds.length ? '→ ' + feeds.join(', ') : 'not connected'), 8, 11, lv < .001 ? COL.dim : COL.mute);
}

/* ----- Wavetable: the table as stacked frames (the current position lit), and the table picker with import and one-tap tools ----- */
const tableName = key => !key ? 'None' : key.startsWith('w:') ? key.slice(2) : (SAMPLES.get(key) || {}).name || 'Missing';
// Sub: the waveform (clean fundamental faint behind it), the harmonics as bars (those below the crossover dimmed); 808: the pitch drop and the tail
// Instrument: its key map (zones as blocks along the keyboard, velocity layers stacked) and the zone a middle C plays, as a waveform
// FX: one view per tab, all over the sweep's own time (bars marked): the sweep and its fade; the noise band travelling (log frequency);
// the tone's pitch with its motion; the hit; Size as a stereo picture (voices, noise width, sub, space)
const X_BEATS = { '1 beat': 1, '2 beats': 2, '1 bar': 4, '2 bars': 8, '4 bars': 16, '8 bars': 32, '16 bars': 64 };
function drawXDisp(g, W, H, v, txt, col, grid, tab) {
  const md = v('xsm'), bl = v('xbl'), beats = md === 'Bars' ? X_BEATS[bl] : md === 'Manual' ? 8 : null, beat = 60 / P.bpm, secs = beats ? beats * beat : v('xst');
  const back = v('xdi') === 'Return', cc = v('xsc') * .85, sw = x => tfCurve(back ? (x < .5 ? x * 2 : 2 - x * 2) : x, cc);
  const fd = v('xlv'), lvl = x => { const k = sw(x); return fd >= 0 ? 1 - fd + fd * k : 1 + fd * k; };
  const X0 = 8, X1 = W - 8, top = 22, bot = H - 6, Xp = x => X0 + (X1 - X0) * x, N = Math.max(120, Math.round(X1 - X0));
  const one = v('xpl') === 'One-shot' && md !== 'Manual', lenTxt = md === 'Manual' ? 'By hand' : (md === 'Bars' ? bl : secStr(secs)) + (one ? ' · one-shot' : ' · held');
  const timeGrid = () => { if (md === 'Manual') return; if (beats) { for (let b = 0; b <= beats; b++) { const bar = b % 4 === 0; if (beats > 16 && !bar) continue; g.fillStyle = COL.line; g.globalAlpha = bar ? 1 : .45; g.fillRect(Math.round(Xp(b / beats)), top, 1, bot - top); } g.globalAlpha = 1; }
    else { g.fillStyle = COL.line; g.fillRect(Math.round(X0), top, 1, bot - top); g.fillRect(Math.round(X1), top, 1, bot - top); } };
  const line = (fn, c, lw, a = 1) => { g.beginPath(); for (let i = 0; i <= N; i++) { const x = i / N, y = fn(x); i ? g.lineTo(Xp(x), y) : g.moveTo(Xp(x), y); } g.globalAlpha = a; g.strokeStyle = c; g.lineWidth = lw; g.lineJoin = 'round'; g.stroke(); g.globalAlpha = 1; };
  const posDot = y => { if (md !== 'Manual') return; const x = v('xpo'); g.fillStyle = col; g.beginPath(); g.arc(Xp(x), y(x), 4, 0, 7); g.fill(); };
  const hitMark = () => { if (v('xhl') < .0005) return; const x = v('xhw') === 'End' ? (back ? .5 : 1) : 0, xx = Xp(x); g.fillStyle = COL.accent; g.beginPath(); g.moveTo(xx - 5, top); g.lineTo(xx + 5, top); g.lineTo(xx, top + 7); g.fill(); };
  txt(lenTxt, W - 8, 11, COL.mute, 'right');
  if (tab === 'xs') {   // the sweep (colour) and its level (faint), hit marked where it lands
    timeGrid(); const Y = k => bot - k * (bot - top - 4);
    line(x => Y(lvl(x)), COL.mute, 1.2, .55); line(x => Y(sw(x)), col, 2.2); posDot(x => Y(sw(x))); hitMark();
    txt(md === 'Manual' ? 'Position ' + Math.round(v('xpo') * 100) + '% · move it by hand or automate it' : (back ? 'Return' : 'One way') + (Math.abs(fd) > .02 ? ' · fades ' + (fd > 0 ? 'in' : 'out') : ''), 8, 11);
    return; }
  if (tab === 'xn') {   // log frequency up the side; the band (or the low/high-pass edge) travelling from From to To
    timeGrid(); const lo = Math.log(30), hi = Math.log(18000), Y = f => bot - (Math.log(Math.max(30, Math.min(18000, f))) - lo) / (hi - lo) * (bot - top);
    g.fillStyle = COL.line; for (const f of [100, 1000, 10000]) { g.fillRect(X0, Math.round(Y(f)), X1 - X0, 1); txt(f >= 1000 ? f / 1000 + 'k' : String(f), X0 + 2, Y(f) - 6, COL.dim); }
    const f0 = v('xbf'), f1 = v('xbt'), fl = v('xnf'), Q = .6 * Math.pow(14 / .6, 1 - v('xbq')), oct = Math.min(4, 1.44 / Q), fc = x => f0 * Math.pow(f1 / f0, sw(x)), on = v('xnl') > .0005;
    g.beginPath(); for (let i = 0; i <= N; i++) { const x = i / N, f = fl === 'Band' ? fc(x) * Math.pow(2, oct / 2) : fl === 'Low' ? fc(x) : 18000; i ? g.lineTo(Xp(x), Y(f)) : g.moveTo(Xp(x), Y(f)); }
    for (let i = N; i >= 0; i--) { const x = i / N, f = fl === 'Band' ? fc(x) / Math.pow(2, oct / 2) : fl === 'Low' ? 30 : fc(x); g.lineTo(Xp(x), Y(f)); }
    g.closePath(); g.fillStyle = on ? col : COL.dim; g.globalAlpha = .22; g.fill(); g.globalAlpha = 1;
    line(x => Y(fc(x)), on ? col : COL.dim, 2); posDot(x => Y(fc(x)));
    txt(on ? `${fl === 'Band' ? 'Band' : fl === 'Low' ? 'Low-pass' : 'High-pass'} · ${hzStr(f0)} → ${hzStr(f1)}` : 'Noise is off: raise its Level', 8, 11, on ? COL.ink : COL.dim);
    return; }
  if (tab === 'xo') {   // the tone's pitch along the sweep with its motion on it (lasers zap, sirens rock, stutter breaks the line, wobble thins it)
    timeGrid(); const pf = v('xpf'), pt = v('xpt'), mo = v('xmo'), amt = v('xma'), div = (TF_LFO_DIVS.find(d => d[0] === v('xmr')) || [0, .5])[1], ru = v('xru'), on = v('xol') > .0005;
    const pts = []; let ph = 0, mn = Math.min(pf, pt), mx = Math.max(pf, pt); const T = secs || 2;
    for (let i = 0; i <= N; i++) { const x = i / N, k = sw(x), rate = 1 / (div * beat) * Math.pow(2, ru * 3 * k); if (i) ph = (ph + rate * T / N) % 1;
      const off = mo === 'Laser' ? amt * 36 * Math.exp(-ph * 7) : mo === 'Woop' ? amt * 36 * Math.exp(-(1 - ph) * 7) : mo === 'Siren' ? amt * 12 * Math.sin(2 * Math.PI * ph) : 0, st = pf + (pt - pf) * k + off;
      const a = mo === 'Stutter' ? (ph < .5 ? 1 : 1 - amt) : mo === 'Laser' ? Math.max(.05, 1 - amt * (1 - Math.exp(-ph * 4))) : mo === 'Woop' ? Math.max(.05, 1 - amt * (1 - Math.exp(-(1 - ph) * 4))) : mo === 'Wobble' ? 1 - amt * .8 * (.5 - .5 * Math.cos(2 * Math.PI * ph)) : 1;
      pts.push([x, st, a * lvl(x)]); mn = Math.min(mn, st); mx = Math.max(mx, st); }
    mn -= 2; mx += 2; const Y = st => bot - (st - mn) / Math.max(1, mx - mn) * (bot - top);
    g.fillStyle = COL.line; g.fillRect(X0, Math.round(Y(0)), X1 - X0, 1);
    g.lineWidth = 2; g.strokeStyle = on ? col : COL.dim; g.lineCap = 'round';
    for (let i = 1; i < pts.length; i++) { const [xa, sa, aa] = pts[i - 1], [xb, sb] = pts[i]; if (Math.abs(sb - sa) > 6) continue; g.globalAlpha = Math.max(.08, aa); g.beginPath(); g.moveTo(Xp(xa), Y(sa)); g.lineTo(Xp(xb), Y(sb)); g.stroke(); }
    g.globalAlpha = 1; posDot(x => Y(pf + (pt - pf) * sw(x)));
    txt(on ? `${v('xwv')} · ${pf > 0 ? '+' : ''}${Math.round(pf)} → ${pt > 0 ? '+' : ''}${Math.round(pt)} st${mo !== 'Sustain' ? ' · ' + mo.toLowerCase() + ' ' + v('xmr') : ''}` : 'Tone is off: raise its Level', 8, 11, on ? COL.ink : COL.dim);
    return; }
  if (tab === 'xh') {   // the hit over its own decay: a boom's falling sine, or the burst's envelope
    const ty = v('xht'), dec = v('xhd'), on = v('xhl') > .0005, tn = v('xhn'), span = dec * 1.1, Xt = t => X0 + (X1 - X0) * t / span, mid = (top + bot) / 2, A = (bot - top) / 2 - 2, tau = dec / 6.9;
    g.fillStyle = COL.line; g.fillRect(X0, Math.round(mid), X1 - X0, 1);
    const env = t => Math.exp(-t / tau) * Math.min(1, t * (ty === 'Splash' ? 300 : 3000));
    g.beginPath(); for (let i = 0; i <= N; i++) { const t = span * i / N, y = mid - env(t) * A; i ? g.lineTo(Xt(t), y) : g.moveTo(Xt(t), y); } for (let i = N; i >= 0; i--) { const t = span * i / N; g.lineTo(Xt(t), mid + env(t) * A); }
    g.closePath(); g.fillStyle = on ? col : COL.dim; g.globalAlpha = .2; g.fill(); g.globalAlpha = 1;
    if (ty === 'Boom') { const f = 28 * Math.pow(110 / 28, tn), vis = 18 / f; let ph = 0; line(x => { const t = span * x; ph += f * (1 + 3 * Math.exp(-t * 33)) * vis * span / N; return mid - Math.sin(2 * Math.PI * ph) * env(t) * A; }, on ? col : COL.dim, 1.6); }
    else line(x => mid - env(span * x) * A, on ? col : COL.dim, 1.6);
    const f = ty === 'Boom' ? Math.round(28 * Math.pow(110 / 28, tn)) + ' Hz' : ty === 'Crack' ? 'from ' + hzStr(400 * Math.pow(5000 / 400, tn)) : 'from ' + hzStr(1500 * Math.pow(9000 / 1500, tn));
    txt(on ? `${ty} · ${f} · ${secStr(dec)} · at the ${v('xhw').toLowerCase()}` : 'Hit is off: raise its Level', 8, 11, on ? COL.ink : COL.dim);
    return; }
  // Size: left to right is the stereo field. Tone voices as dots, the noise's width as a bar, the sub under the middle, the space as a halo
  const sz = v('xsz'), sp = v('xsp'), U = Math.min(4, 1 + Math.round(sz * 3)), mid = W / 2, half = (X1 - X0) / 2 - 6, yT = top + (bot - top) * .3, yN = top + (bot - top) * .58, yS = top + (bot - top) * .85;
  g.fillStyle = COL.line; g.fillRect(Math.round(mid), top, 1, bot - top); txt('L', X0, top + 2, COL.dim); txt('R', X1, top + 2, COL.dim, 'right');
  if (sp > .005) { g.fillStyle = col; for (let k = 1; k <= 4; k++) { g.globalAlpha = sp * .07; const w = half * (.35 + .65 * sp) * k / 4, hh = (bot - top - 10) * (.3 + .7 * sp) * k / 4; g.fillRect(mid - w, (top + bot) / 2 - hh / 2, w * 2, hh); } g.globalAlpha = 1; }   // the space: nested, fainter outward
  if (v('xol') > .0005) { for (let u = 0; u < U; u++) { const q = U > 1 ? 2 * u / (U - 1) - 1 : 0; g.fillStyle = col; g.beginPath(); g.arc(mid + q * sz * half, yT, 4, 0, 7); g.fill(); }
    if (sz > .45) { g.fillStyle = col; g.globalAlpha = .4 + (sz - .45); g.beginPath(); g.arc(mid, yS, 6, 0, 7); g.fill(); g.globalAlpha = 1; } }
  if (v('xnl') > .0005) { const w = Math.max(3, sz * half); g.fillStyle = col; g.globalAlpha = .6; g.fillRect(mid - w, yN - 3, w * 2, 6); g.globalAlpha = 1; }
  txt(`${sz < .02 ? 'Small' : sz > .98 ? 'Big' : 'Size ' + Math.round(sz * 100) + '%'}${v('xol') > .0005 ? ` · ${U} voice${U > 1 ? 's' : ''}${sz > .45 ? ' + sub' : ''}` : ''}${sp > .005 ? ' · space ' + Math.round(sp * 100) + '%' : ''}`, 8, 11);
}
function drawInDisp(g, W, H, v, txt, col, S) {
  const key = S.ins, d = insInfo(key); if (!d) { txt('Pick an instrument', W / 2, H / 2, COL.dim, 'center'); return; }
  const Z = insZones(key), lo = Math.max(-48, Math.min(...Z.map(z => z.root)) - 12), hi = Math.min(60, Math.max(...Z.map(z => z.root)) + 12), X = n => 8 + (W - 16) * (n - lo) / (hi - lo);
  const layers = [...new Set(Z.map(z => z.vlo))].sort((a, b) => a - b), mapTop = H - 34, rowH = 18 / layers.length;
  for (let n = lo; n <= hi; n++) { const bk = [1, 3, 6, 8, 10].includes(((n % 12) + 12) % 12); g.fillStyle = bk ? COL.raised : COL.line; g.fillRect(X(n), H - 12, Math.max(1, X(n + 1) - X(n) - 1), 6); }
  Z.forEach(z => { const li = layers.indexOf(z.vlo), a = X(Math.max(lo, z.lo)), b = X(Math.min(hi, z.hi) + 1); g.fillStyle = col; g.globalAlpha = .25 + .25 * li; g.fillRect(a + 1, mapTop + li * rowH, Math.max(2, b - a - 2), rowH - 2); g.globalAlpha = 1;
    g.fillStyle = COL.ink; g.fillRect(X(z.root) + (X(z.root + 1) - X(z.root)) / 2, mapTop + li * rowH, 1, rowH - 2); });
  const s = SAMPLES.get(key), z = Z.filter(q => q.vlo === layers[layers.length - 1]).reduce((a, b) => Math.abs(b.root) < Math.abs(a.root) ? b : a);
  if (s && s.data) { const n = z.en - z.st, mid = (mapTop - 20) / 2 + 16, amp = (mapTop - 30) / 2; g.fillStyle = col;
    for (let x = 0; x < W; x++) { const a0 = z.st + Math.floor(n * x / W), a1 = z.st + Math.floor(n * (x + 1) / W); let mn = 0, mx = 0; for (let i = a0; i < a1; i += Math.max(1, (a1 - a0) >> 4)) { const q = s.data[i] / 32768; if (q < mn) mn = q; if (q > mx) mx = q; } g.fillRect(x, mid - mx * amp, 1, Math.max(1, (mx - mn) * amp)); }
    if (z.le) { g.fillStyle = COL.accent; g.globalAlpha = .18; g.fillRect(W * (z.ls - z.st) / n, 16, W * (z.le - z.ls) / n, mapTop - 20); g.globalAlpha = 1; } }
  txt(`${d.n} · ${Z.length} zone${Z.length > 1 ? 's' : ''}${layers.length > 1 ? ' · ' + layers.length + ' layers' : ''}`, 8, 10); txt(Z.some(q => q.le) ? (v('ilo') === 'Off' ? 'loop off' : 'looped') : 'one-shot', W - 8, 10, COL.mute, 'right');
}
function openInsPicker(pi) { const S = synOf(pi);
  openSheet('Instrument', card => { const st = h('div', 'stack'); card.append(st);
    for (const grp of INS_GROUPS) { const items = insList().filter(x => x.g === grp); if (!items.length) continue; st.append(h('div', 'sec', grp)); const l = h('div', 'list');
      for (const it of items) { const li = h('div', 'li' + (S.ins === it.key ? ' on' : '')); li.innerHTML = `<div class="lt"><b>${esc(it.n)}</b></div>`;
        li.onclick = () => { closeSheet(); const pr = IN_PRESETS.find(p => p.ins === it.key); if (pr) applySynthPreset(pi, pr); else { pushUndo('pad:' + pi); touchPad(pi); S.ins = it.key; syncPad(pi); markDirty(); renderView(); audition(pi); } }; l.append(li); }
      st.append(l); } }); }
function drawSuDisp(g, W, H, v, tab, txt, grid, col) {
  const oct = v('suo'), f1 = 130.8128 * Math.pow(2, oct), xo = v('sxo'), sh = v('sus'), amt = v('shm'), oe = v('sho'), tilt = v('sht'), note = NOTE_NAMES[0] + (3 + oct);
  const amps = [1]; for (let k = 2; k <= 10; k++) { let a = 0; if (k & 1) { const tri = ((k >> 1) & 1 ? -1 : 1) / (k * k), sq = 1 / k; a = sh <= .5 ? tri * sh * 2 : tri * (2 - sh * 2) + sq * (sh * 2 - 1); }
    if (k <= 5) a += v('sh' + k) * .6; a *= amt * ((k & 1) ? 1 - oe : 1 + oe) * Math.pow(k / 2, tilt * 1.5); amps.push(a); }
  if (tab === 's8') { const drop = v('spa'), T = v('spt'), c = v('spc') * .85, dec = v('as') > .02 ? null : v('ad'), span = Math.max(.25, Math.min(3, dec ? dec * 1.1 : T * 6));
    const cf = (x, c) => c === 0 ? x : (Math.exp(c * 4 * x) - 1) / (Math.exp(c * 4) - 1);   // same feel as the engine's curves
    grid(); const y = st => H - 14 - (H - 34) * Math.min(1, st / 36);
    g.beginPath(); for (let x = 0; x <= W; x += 2) { const t = x / W * span, s = drop * (1 - cf(Math.min(1, t / T), c)); x ? g.lineTo(x, y(s)) : g.moveTo(x, y(s)); } g.strokeStyle = col; g.lineWidth = 2; g.stroke();
    if (dec) { g.beginPath(); for (let x = 0; x <= W; x += 2) { const t = x / W * span, a = Math.exp(-3.2 * t / dec); x ? g.lineTo(x, H - 14 - (H - 34) * a) : g.moveTo(x, H - 14 - (H - 34) * a); } g.strokeStyle = COL.mute; g.lineWidth = 1.2; g.stroke(); }
    if (v('ckl') > .01) { g.fillStyle = COL.accent; g.fillRect(2, 20, 3, H - 34); }
    txt(drop < .05 ? 'No pitch drop' : `Drop ${drop.toFixed(1)} st over ${T < 1 ? Math.round(T * 1000) + ' ms' : T.toFixed(2) + ' s'}`, 8, 12); txt(dec ? 'tail ' + (dec < 1 ? Math.round(dec * 1000) + ' ms' : dec.toFixed(1) + ' s') : 'sustained', W - 8, 12, COL.mute, 'right'); return; }
  const top = H * .58; g.fillStyle = COL.line; g.fillRect(0, Math.round(top / 2 + 6), W, 1);
  const sum = x => { let y = 0; amps.forEach((a, i) => { y += a * Math.sin(2 * Math.PI * (i + 1) * x); }); const d = 1 + v('sdr') ** 2 * 24, m = v('sdm');
    if (v('sdr') < .001) return y; const z = y * d; return m === 'Hard' ? Math.max(-1, Math.min(1, z)) : m === 'Fold' ? Math.sin(Math.PI / 2 * z) : Math.tanh(z) / Math.tanh(d); };
  let mx = .3; for (let i = 0; i < 200; i++) mx = Math.max(mx, Math.abs(sum(i / 200)));
  const plot = (fn, c, lw, a) => { g.beginPath(); for (let x = 0; x <= W; x += 2) { const yy = top / 2 + 6 - fn(x / W * 2) * (top / 2 - 10); x ? g.lineTo(x, yy) : g.moveTo(x, yy); } g.globalAlpha = a; g.strokeStyle = c; g.lineWidth = lw; g.stroke(); g.globalAlpha = 1; };
  plot(x => Math.sin(2 * Math.PI * x) * v('sul') / Math.max(1, mx), COL.mute, 1.2, .6); plot(x => sum(x) / mx, col, 2.2, 1);
  const bw = W / 10, bt = top + 6, bh = H - bt - 16, xoK = xo / f1;
  amps.forEach((a, i) => { const hgt = Math.min(1, Math.abs(i ? a : v('sul'))) * bh, x = i * bw + bw * .2; g.fillStyle = i ? (i + 1 > xoK ? col : COL.dim) : COL.accent; g.fillRect(x, bt + bh - hgt, bw * .6, Math.max(1, hgt)); });
  txt(`${note} · ${f1.toFixed(1)} Hz`, 8, 12); txt('clean below ' + Math.round(xo) + ' Hz', W - 8, 12, COL.mute, 'right'); txt('1', bw * .5, H - 6, COL.dim, 'center'); txt('10', W - bw * .5, H - 6, COL.dim, 'center');
}
function drawWtDisp(g, W, H, v, tab, txt, grid, col, S) {
  if (tab === 'vo') { grid(); const U = v('uni'), det = v('det'), spr = v('spr');
    if (U > 1) for (let u = 0; u < U; u++) { const x = (2 * u / (U - 1) - 1); g.fillStyle = COL.accent; g.fillRect(W / 2 + x * spr * W * .42 - 1, H - 14 - Math.abs(x) * det * 30, 3, 8); }
    txt(U > 1 ? `${U} voices · both oscillators stacked · detune ${Math.round(det * 100)}%` : 'Voice: unison, pitch, level, glide', 8, 12); return; }
  const o = tab[1], key = S.wt && S.wt[o], t = tableFor(key), pos = v('w' + o + 'p'), lv = v('w' + o + 'l');
  if (!t) { txt('Table missing: tap Table to pick one', 8, 12, COL.dim); return; }
  // as drawn: the table's frames stacked back (top) to front (bottom), each one hiding what's behind it, and the frame playing now in colour
  const len = wtLen(3), rows = Math.min(t.F, 26), A = t.lv[3], X0 = 16, XW = W - 32, top = H * .14, span = H * .66, amp = Math.min(H * .19, 70), cap = H - 10;
  const pts = fi => { const f0 = Math.floor(fi), fr = fi - f0, f1 = Math.min(t.F - 1, f0 + 1), out = [];
    for (let i = 0; i <= 140; i++) { const x = i / 140, k = Math.floor(x * (len - 1)), yv = A[f0 * len + k] + (A[f1 * len + k] - A[f0 * len + k]) * fr; out.push([X0 + x * XW, yv * (.5 + .5 * Math.sin(Math.PI * x))]); } return out; };
  const draw = (fi, oy, c, a, lw) => { const P2 = pts(fi); g.beginPath(); P2.forEach(([x, y], i) => i ? g.lineTo(x, oy - y * amp) : g.moveTo(x, oy - y * amp)); g.lineTo(X0 + XW, H); g.lineTo(X0, H); g.closePath(); g.fillStyle = COL.bg; g.fill();
    g.beginPath(); P2.forEach(([x, y], i) => i ? g.lineTo(x, oy - y * amp) : g.moveTo(x, oy - y * amp)); g.globalAlpha = a; g.strokeStyle = c; g.lineWidth = lw; g.lineJoin = 'round'; g.stroke(); g.globalAlpha = 1; };
  const cur = pos * (rows - 1), off = lv < .001; let drawn = false;
  for (let r = 0; r < rows; r++) { if (!drawn && r > cur) { draw(pos * (t.F - 1), top + cur * span / Math.max(1, rows - 1), col, off ? .4 : 1, 2); drawn = true; }
    draw(r / Math.max(1, rows - 1) * (t.F - 1), top + r * span / Math.max(1, rows - 1), COL.ink, .48, 1); }
  if (!drawn) draw(pos * (t.F - 1), top + cur * span / Math.max(1, rows - 1), col, off ? .4 : 1, 2);
  txt(`Osc ${o.toUpperCase()} · ${tableName(key)} · frame ${1 + Math.round(pos * (t.F - 1))} of ${t.F}` + ((S.p['w' + o + 'h'] ?? 'Keep') === 'Remove' ? ' · no fundamental' : '') + (off ? ' · off: raise Level' : ''), 8, cap, off ? COL.dim : COL.mute);
  txt('drag to scan', W - 8, cap, COL.dim, 'right');
}
// drag up and down the stack to move through the table (Osc A on Main and on its own tab, Osc B on its tab)
function bindWtScan(cv, pi, o, full) { let d = false; const set = e => { const r = cv.getBoundingClientRect(), f = (e.clientY - r.top) / r.height, y = clamp(full ? f : (f - .14) / .66, 0, 1); synSet(pi, 'w' + o + 'p', y); };
  cv.addEventListener('pointerdown', e => { if (UI.map) return; e.preventDefault(); try { cv.setPointerCapture(e.pointerId); } catch (_) {} pushUndo('pad:' + pi); d = true; set(e); });
  cv.addEventListener('pointermove', e => { if (d) set(e); }); const up = () => { if (d) { d = false; renderView(); } }; cv.addEventListener('pointerup', up); cv.addEventListener('pointercancel', up); }
// Main's picture for the engines without a table: the sound itself over time, drawn like the wavetable stack (early at the back, the tail at the front); the loudest moment in colour
const SYN_MAIN_RIDGE = {};   // (Sub and Instrument keep their own pictures until theirs are drawn)
function drawSoundRidge(g, W, H, txt, col, pi) { const r = pdSynFor(pi), cap = H - 10;
  if (!r || !r.cyc) { txt('drawing the sound…', W / 2, H / 2, COL.dim, 'center'); return; }
  const F = r.cf, N = r.cn, X0 = 16, XW = W - 32, amp = Math.min(H * .2, 74), top = Math.max(H * .14, amp + 4), span = Math.max(10, H - 24 - top);
  let hot = 0, hv = 0; for (let f = 0; f < F; f++) { let e = 0; for (let i = 0; i < N; i++) e = Math.max(e, Math.abs(r.cyc[f * N + i])); if (e > hv) { hv = e; hot = f; } }
  for (let f = 0; f < F; f++) { const oy = top + f * span / (F - 1), y = i => oy - r.cyc[f * N + i] * amp * (.5 + .5 * Math.sin(Math.PI * i / (N - 1)));
    g.beginPath(); for (let i = 0; i < N; i++) { const x = X0 + i / (N - 1) * XW; i ? g.lineTo(x, y(i)) : g.moveTo(x, y(i)); } g.lineTo(X0 + XW, H); g.lineTo(X0, H); g.closePath(); g.fillStyle = COL.bg; g.fill();
    g.beginPath(); for (let i = 0; i < N; i++) { const x = X0 + i / (N - 1) * XW; i ? g.lineTo(x, y(i)) : g.moveTo(x, y(i)); } g.globalAlpha = f === hot ? 1 : .48; g.strokeStyle = f === hot ? col : COL.ink; g.lineWidth = f === hot ? 2 : 1; g.lineJoin = 'round'; g.stroke(); g.globalAlpha = 1; }
  txt(`${(SYN_ENGINES.find(e => e.id === engOf(pi)) || {}).n || 'Synth'} · the sound over ${r.dur < 1 ? Math.round(r.dur * 1000) + ' ms' : r.dur.toFixed(1) + ' s'}`, 8, cap); txt('attack at the back', W - 8, cap, COL.dim, 'right'); }
// Analog's Main picture: a scope. The oscillators' mix as a bright trace, with the faint traces drift and detune leave behind it (like phosphor), over a scope's graticule
function drawAnalogScope(g, W, H, v, txt, col, wave) {
  const oscs = [1, 2, 3].map(k => ({ w: v('o' + k + 'w'), r: Math.pow(2, v('o' + k + 'o') + v('o' + k + 's') / 12), l: k === 1 ? Math.max(v('o1l'), .0001) : k === 3 && v('o3x') === 'LFO' ? 0 : v('o' + k + 'l'), pw: v('o' + k + 'p') }));
  const r0 = oscs[0].r, cyc = 2, top = 20, bot = H - 22, mid = (top + bot) / 2, amp = (bot - top) * .4, X0 = 10, XW = W - 20;
  const sum = (x, sh) => oscs.reduce((a, o, k) => a + o.l * wave(o.w, x * cyc * o.r / r0 + (k ? sh * k : 0), o.pw), 0); let mx = .3; for (let i = 0; i < 256; i++) mx = Math.max(mx, Math.abs(sum(i / 256, 0)));
  // graticule: 8 × 6 divisions, a finer scale along the centre lines
  g.fillStyle = COL.line; for (let i = 0; i <= 8; i++) g.fillRect(Math.round(X0 + XW * i / 8), top, 1, bot - top); for (let j = 0; j <= 6; j++) g.fillRect(X0, Math.round(top + (bot - top) * j / 6), XW, 1);
  for (let i = 0; i <= 40; i++) g.fillRect(Math.round(X0 + XW * i / 40), Math.round(mid) - 2, 1, 5); for (let j = 0; j <= 30; j++) g.fillRect(Math.round(X0 + XW / 2) - 2, Math.round(top + (bot - top) * j / 30), 5, 1);
  const N = Math.max(300, XW), plot = (sh, c, lw, a) => { g.beginPath(); for (let i = 0; i <= N; i++) { const x = i / N, y = mid - sum(x, sh) / mx * amp; i ? g.lineTo(X0 + x * XW, y) : g.moveTo(X0 + x * XW, y); } g.globalAlpha = a; g.strokeStyle = c; g.lineWidth = lw; g.lineJoin = 'round'; g.stroke(); g.globalAlpha = 1; };
  const spread = .04 + v('det') * .5 + v('dri') * .3, T = 14; for (let t = 1; t <= T; t++) plot(spread * (t / T - .5) * 2, COL.ink, 1, .1 + .25 * (1 - Math.abs(t / T - .5) * 2));
  plot(0, col, 2.2, 1);
  const heard = [1, 2, 3].filter(k => k === 1 || oscs[k - 1].l > .0005);
  txt('Osc mix · ' + heard.map(k => v('o' + k + 'w')).join(' + '), 8, 11); txt(`detune ${Math.round(v('det') * 100)}% · drift ${Math.round(v('dri') * 100)}%`, W - 8, 11, COL.dim, 'right'); }
// FM's Main picture: the algorithm, each operator drawn as its own little wave (its ratio's worth of cycles, as loud as its level), feeding down into the sound it makes
function drawFmMain(g, W, H, v, txt, col, pi) {
  const al = TF_ALGS.find(a => a[0] === v('alg')) || TF_ALGS[0], tg = [0, al[1], al[2], al[3]], car = al[4];
  const d = [0, 0, 0, 0]; for (let k = 1; k < 4; k++) for (let t = 0; t < k; t++) if ((tg[k] >> t) & 1) d[k] = Math.max(d[k], d[t] + 1);
  const maxD = Math.max(...d), outH = Math.max(40, H * .34), top = 24, bot = H - outH - 18, rowH = (bot - top) / (maxD + 1), wide = Math.max(...[...Array(maxD + 1)].map((_, r) => d.filter(x => x === r).length)), bw = Math.min(96, W / (wide + 1) - 10), bh = Math.max(18, Math.min(48, rowH * .72)), pos = [];
  [...Array(maxD + 1)].forEach((_, r) => { const ks = [0, 1, 2, 3].filter(k => d[k] === r); ks.forEach((k, i) => { pos[k] = { x: W * (i + 1) / (ks.length + 1), y: bot - rowH * (r + .5) }; }); });
  const oy = H - 16 - outH / 2;
  g.lineWidth = 1; g.strokeStyle = COL.mute; g.globalAlpha = .7;
  for (let k = 0; k < 4; k++) { for (let t = 0; t < 4; t++) if ((tg[k] >> t) & 1) { g.beginPath(); g.moveTo(pos[k].x, pos[k].y + bh / 2); g.lineTo(pos[t].x, pos[t].y - bh / 2); g.stroke(); }
    if ((car >> k) & 1) { g.beginPath(); g.moveTo(pos[k].x, pos[k].y + bh / 2); g.lineTo(pos[k].x, oy - outH / 2 + 2); g.stroke(); } }
  g.globalAlpha = 1;
  if (v('ffb') > .001) { const q = pos[3]; g.beginPath(); g.arc(q.x + bw / 2 + 6, q.y, Math.min(10, bh * .4), -Math.PI * .8, Math.PI * .8); g.strokeStyle = COL.ink; g.globalAlpha = .3 + .6 * v('ffb'); g.stroke(); g.globalAlpha = 1; }
  for (let k = 0; k < 4; k++) { const q = pos[k], f = 'f' + (k + 1), lv = v(f + 'l'), rat = Math.max(.5, v(f + 'c') + v(f + 'f')), x0 = q.x - bw / 2, y0 = q.y - bh / 2;
    g.fillStyle = COL.bg; g.fillRect(x0, y0, bw, bh); g.strokeStyle = COL.line; g.lineWidth = 1; g.strokeRect(x0 + .5, y0 + .5, bw - 1, bh - 1);
    g.beginPath(); for (let i = 0; i <= 60; i++) { const x = i / 60, y = q.y + 3 - fmWave(v(f + 'w'), x * Math.min(rat, 8)) * (bh * .3) * (.25 + .75 * lv); i ? g.lineTo(x0 + 4 + x * (bw - 8), y) : g.moveTo(x0 + 4 + x * (bw - 8), y); }
    g.strokeStyle = (car >> k) & 1 ? COL.ink : COL.mute; g.globalAlpha = .35 + .65 * lv; g.lineWidth = 1.2; g.stroke(); g.globalAlpha = 1;
    g.fillStyle = COL.mute; g.font = `500 9px ${FONT_LCD}`; g.textAlign = 'left'; g.textBaseline = 'top'; g.fillText(String(k + 1), x0 + 4, y0 + 3); g.textAlign = 'right'; g.fillText('×' + (Math.round(rat * 100) / 100), x0 + bw - 4, y0 + 3); g.textAlign = 'left'; }
  // the output: two cycles of the real sound at its loudest, in colour
  g.fillStyle = COL.line; g.fillRect(10, Math.round(oy), W - 20, 1);
  const r = pdSynFor(pi); if (r && r.cyc) { let hot = 0, hv = 0; for (let f = 0; f < r.cf; f++) { let e = 0; for (let i = 0; i < r.cn; i++) e = Math.max(e, Math.abs(r.cyc[f * r.cn + i])); if (e > hv) { hv = e; hot = f; } }
    const sc = (outH / 2 - 2) / Math.max(.05, hv); g.beginPath(); for (let i = 0; i < r.cn; i++) { const x = 10 + i / (r.cn - 1) * (W - 20), y = oy - r.cyc[hot * r.cn + i] * sc; i ? g.lineTo(x, y) : g.moveTo(x, y); } g.strokeStyle = col; g.lineWidth = 2.2; g.lineJoin = 'round'; g.stroke(); }
  txt(`${al[0]} · depth ${Math.round(v('fmd') * 100)}%` + (v('ffb') > .001 ? ` · feedback ${Math.round(v('ffb') * 100)}%` : ''), 8, 11); txt('what you hear', W - 8, H - 8, COL.dim, 'right'); }
// Sub's Main picture: two cycles of the real sound, big, over the pure sine it starts from (faint), and a comb of its harmonics below: what drive and the harmonics add
function drawSubMain(g, W, H, v, txt, col, pi) {
  const r = pdSynFor(pi), oct = v('suo'), f1 = 130.8128 * Math.pow(2, oct), combH = Math.max(36, H * .24), top = 22, bot = H - combH - 20, mid = (top + bot) / 2, amp = (bot - top) * .44, X0 = 12, XW = W - 24;
  g.fillStyle = COL.line; g.fillRect(X0, Math.round(mid), XW, 1);
  g.beginPath(); for (let i = 0; i <= 200; i++) { const x = i / 200, y = mid - Math.sin(x * 4 * Math.PI) * amp; i ? g.lineTo(X0 + x * XW, y) : g.moveTo(X0 + x * XW, y); } g.strokeStyle = COL.ink; g.globalAlpha = .3; g.lineWidth = 1; g.stroke(); g.globalAlpha = 1;
  if (!r || !r.cyc) { txt('drawing the sound…', W / 2, mid, COL.dim, 'center'); return; }
  let hot = 0, hv = 0; for (let f = 0; f < r.cf; f++) { let e = 0; for (let i = 0; i < r.cn; i++) e = Math.max(e, Math.abs(r.cyc[f * r.cn + i])); if (e > hv) { hv = e; hot = f; } }
  const c = i => r.cyc[hot * r.cn + i] / Math.max(.05, hv);
  // line the cycle up with the sine (start where it rises through zero) so the two can be compared
  g.beginPath(); for (let i = 0; i < r.cn; i++) { const x = i / (r.cn - 1), y = mid - c(i) * amp; i ? g.lineTo(X0 + x * XW, y) : g.moveTo(X0 + x * XW, y); } g.strokeStyle = col; g.lineWidth = 2.4; g.lineJoin = 'round'; g.stroke();
  // harmonics: a DFT of the two cycles (harmonic k sits in bin 2k)
  const N = r.cn, H16 = 16, mags = []; for (let k = 1; k <= H16; k++) { let re = 0, im = 0; for (let i = 0; i < N; i++) { const a = 2 * Math.PI * 2 * k * i / N; re += c(i) * Math.cos(a); im -= c(i) * Math.sin(a); } mags.push(Math.hypot(re, im) / (N / 2)); }
  const m1 = Math.max(1e-4, mags[0]), cy = H - 18, cw = XW / H16;
  g.fillStyle = COL.line; g.fillRect(X0, cy, XW, 1);
  mags.forEach((m, k) => { const db = Math.max(0, 1 + Math.log10(Math.max(1e-6, m / m1)) / 3), x = Math.round(X0 + cw * (k + .5)), hh = Math.max(1, db * (combH - 6)); g.fillStyle = k ? COL.ink : col; g.globalAlpha = k ? .65 : 1; g.fillRect(x, cy - hh, k ? 1 : 2, hh); g.globalAlpha = 1; });
  g.fillStyle = COL.dim; g.font = `400 9px ${FONT_LCD}`; g.textAlign = 'center'; g.textBaseline = 'top'; [1, 2, 3, 5, 8, 16].forEach(k => g.fillText(String(k), X0 + cw * (k - .5), cy + 3)); g.textAlign = 'left';
  const added = mags.slice(1).reduce((a, m) => a + m * m, 0) / (m1 * m1); txt(`${NOTE_NAMES[0] + (3 + oct)} · ${f1.toFixed(1)} Hz`, 8, 11); txt(added < .002 ? 'pure: nothing added' : `harmonics add ${Math.round(Math.sqrt(added) * 100)}%`, W - 8, 11, COL.dim, 'right'); }
// Instrument's Main picture: the sample in fine hairlines (the part before Start faint), Start as the line in colour, the loop bracketed, and the key zones as ticks on a keyboard below
function drawInsMain(g, W, H, v, txt, col, S) {
  const key = S.ins, d = insInfo(key); if (!d) { txt('Pick an instrument', W / 2, H / 2, COL.dim, 'center'); return; }
  const Z = insZones(key), layers = [...new Set(Z.map(z => z.vlo))].sort((a, b) => a - b), z = Z.filter(q => q.vlo === layers[layers.length - 1]).reduce((a, b) => Math.abs(b.root) < Math.abs(a.root) ? b : a), s = SAMPLES.get(key);
  const kbH = 16, top = 24, bot = H - kbH - 26, mid = (top + bot) / 2, amp = (bot - top) / 2, X0 = 12, XW = W - 24, st = v('ist');
  if (s && s.data) { const n = z.en - z.st; let peak = 1e-4; const cols = []; for (let x = 0; x < XW; x += 3) { const a0 = z.st + Math.floor(n * x / XW), a1 = z.st + Math.floor(n * (x + 3) / XW); let m = 0; for (let i = a0; i < a1; i += Math.max(1, (a1 - a0) >> 5)) m = Math.max(m, Math.abs(s.data[i] / 32768)); cols.push(m); peak = Math.max(peak, m); }
    cols.forEach((m, j) => { const x = X0 + j * 3, hh = Math.max(1, m / peak * amp), pre = x - X0 < st * XW; g.fillStyle = COL.ink; g.globalAlpha = pre ? .18 : .62; g.fillRect(x, mid - hh, 1, hh * 2); }); g.globalAlpha = 1;
    if (z.le && v('ilo') !== 'Off') { const a = X0 + XW * (z.ls - z.st) / n, b = X0 + XW * (z.le - z.st) / n; g.fillStyle = COL.mute; [a, b].forEach((x, k) => { g.fillRect(Math.round(x), top - 4, 1, bot - top + 8); g.fillRect(Math.round(x) + (k ? -5 : 0), top - 4, 6, 1); g.fillRect(Math.round(x) + (k ? -5 : 0), bot + 3, 6, 1); }); }
    const sx = Math.round(X0 + st * XW); g.fillStyle = col; g.fillRect(sx - 1, top - 2, 2, bot - top + 4); }
  const lo = Math.max(-48, Math.min(...Z.map(q => q.root)) - 12), hi = Math.min(60, Math.max(...Z.map(q => q.root)) + 12), K = nn => X0 + XW * (nn - lo) / (hi - lo + 1), ky = H - kbH - 6;
  for (let nn = lo; nn <= hi; nn++) { const bk = [1, 3, 6, 8, 10].includes(((nn % 12) + 12) % 12); g.fillStyle = bk ? COL.raised : COL.line; g.fillRect(K(nn), ky + (bk ? 0 : 4), Math.max(1, K(nn + 1) - K(nn) - 1), bk ? 8 : kbH - 4); }
  Z.forEach(q => { g.fillStyle = q === z ? col : COL.ink; g.globalAlpha = q === z ? 1 : .6; g.fillRect(Math.round(K(q.root) + (K(q.root + 1) - K(q.root)) / 2), ky - 6, q === z ? 2 : 1, 6); }); g.globalAlpha = 1;
  txt(`${d.n} · ${Z.length} zone${Z.length > 1 ? 's' : ''}${layers.length > 1 ? ' · ' + layers.length + ' layers' : ''}`, 8, 11); txt(Z.some(q => q.le) ? (v('ilo') === 'Off' ? 'loop off' : 'looped') : 'one-shot', W - 8, 11, COL.dim, 'right'); }
// Wavetable's Osc page, as drawn: Osc A and Osc B side by side, each with its table, the cycle it plays now, and its warp mode, octave and fine
const OSC_MEM = new WeakMap();   // the level an oscillator had before its key turned it off (this session only)
function wtAB(pi) { const S = synOf(pi), box = h('div', 'oscab');
  for (const o of ['a', 'b']) { const c = h('div', 'abcol'), hd = h('div', 'abhd'), key = S.wt && S.wt[o];
    hd.append(h('b', '', 'Osc ' + o.toUpperCase()), btn(esc(tableName(key) || 'Basic Shapes') + ' ›', () => openTablePicker(pi, o), 'abtab'));
    const cvw = h('div', 'abcv'), cv = h('canvas'); cv.dataset.o = o; cv.style.touchAction = 'none'; cvw.append(cv); bindWtScan(cv, pi, o, true);
    const ln = h('div', 'abln'), sel = synCtl(pi, 'w' + o + 'w'), vtxt = id => { const el = synCtl(pi, id), kv = el.querySelector('.kval'); return [el, kv ? kv.textContent : '']; };
    const wm = btn(`Warp <i>${esc(S.p['w' + o + 'w'] ?? 'Off')}</i>`, () => { sel.click(); renderView(); }, 'abk');
    const [oe, ov] = vtxt('w' + o + 'o'), [fe, fv] = vtxt('w' + o + 'f');
    ln.append(wm, btn(`Oct <i>${esc(ov)}</i>`, () => oe._reg && oe._reg.type && oe._reg.type(), 'abk'), btn(`Fine <i>${esc(fv)}</i>`, () => fe._reg && fe._reg.type && fe._reg.type(), 'abk'));
    c.append(hd, cvw, ln); box.append(c); }
  return box; }
function drawWtAB() { const pi = UI.pad, S = synOf(pi); if (!S) return; const col = (ENG_COL.wt || [0, COL.accent])[1];
  document.querySelectorAll('.oscab canvas').forEach(cv => { const o = cv.dataset.o, r = cv.parentNode.getBoundingClientRect(), dpr = Math.min(2, window.devicePixelRatio || 1), W = Math.max(1, Math.round(r.width)), H = Math.max(1, Math.round(r.height));
    if (cv.width !== W * dpr || cv.height !== H * dpr) { cv.width = W * dpr; cv.height = H * dpr; } const g = cv.getContext('2d'); g.setTransform(dpr, 0, 0, dpr, 0, 0); g.clearRect(0, 0, W, H);
    g.fillStyle = COL.line; g.fillRect(0, Math.round(H / 2), W, 1);
    const t = tableFor(S.wt && S.wt[o]); if (!t) return; const v = id => S.p[id] ?? TFSYN_ID[id].d, pos = v('w' + o + 'p'), lv = v('w' + o + 'l'), len = wtLen(3), A = t.lv[3], fi = pos * (t.F - 1), f0 = Math.floor(fi), fr = fi - f0, f1 = Math.min(t.F - 1, f0 + 1);
    g.beginPath(); for (let i = 0; i <= 120; i++) { const k = Math.floor(i / 120 * (len - 1)), y = A[f0 * len + k] + (A[f1 * len + k] - A[f0 * len + k]) * fr, px = 4 + i / 120 * (W - 8), py = H / 2 - y * H * .4; i ? g.lineTo(px, py) : g.moveTo(px, py); }
    g.strokeStyle = lv < .001 ? COL.dim : o === 'a' ? col : COL.ink; g.lineWidth = 1.8; g.lineJoin = 'round'; g.stroke();
    g.fillStyle = COL.dim; g.font = `400 9.5px ${FONT_LCD}`; g.textAlign = 'right'; g.textBaseline = 'bottom'; g.fillText(lv < .001 ? 'off' : `frame ${1 + Math.round(fi)} of ${t.F}`, W - 2, H - 1); g.textAlign = 'left'; }); }
/* ----- the Osc pages of the other engines, in the same frame as Wavetable's: the parts side by side (or one window), controls grouped under them, keys that turn parts on and off ----- */
const anaWave = (w, ph, pw) => { ph -= Math.floor(ph); switch (w) { case 'Sine': return Math.sin(ph * 2 * Math.PI); case 'Triangle': return ph < .5 ? 4 * ph - 1 : 3 - 4 * ph; case 'Saw': return 2 * ph - 1; case 'Square': return ph < .5 ? 1 : -1; default: return ph < pw ? 1 : -1; } };
const synV = (pi, id) => { const S = synOf(pi); return S.p[id] ?? TFSYN_ID[id].d; };
// a line item under a part: a choice steps on tap, a value opens the number entry
function oscItem(pi, lab, id) { const el = synCtl(pi, id), kv = el.querySelector('.kval'), sw = el.querySelector('.sw'), val = kv ? kv.textContent : sw ? sw.textContent : String(synV(pi, id));
  return btn(`${lab} <i>${esc(val)}</i>`, () => { if (el.classList.contains('selr')) { el.click(); renderView(); } else if (el._reg && el._reg.type) el._reg.type(); }, 'abk'); }
function oscCol(pi, title, right, onTitle, onRight, line, draw) { const c = h('div', 'abcol'), hd = h('div', 'abhd'), tb = btn(esc(title) + (onTitle ? ' <span class="car">›</span>' : ''), onTitle || (() => {}), 'abtt');
  hd.append(tb, right != null ? btn(esc(right) + (onRight ? ' ›' : ''), onRight || (() => {}), 'abtab') : h('span')); const cvw = h('div', 'abcv'), cv = h('canvas'); cv._dw = draw; cvw.append(cv); const ln = h('div', 'abln'); line.forEach(x => ln.append(x)); c.append(hd, cvw, ln); return c; }
const goTab = id => () => { SYN_ST.tab[SYN_ST.pg] = id; renderView(); };
const SYN_OSCV = {
  oa: pi => [1, 2, 3].map(k => oscCol(pi, 'Osc ' + k, null, goTab('o' + k), null,
    [oscItem(pi, '', 'o' + k + 'w'), oscItem(pi, 'Oct', 'o' + k + 'o'), k === 1 ? oscItem(pi, 'Fine', 'o1f') : k === 2 ? oscItem(pi, 'Sync', 'o2y') : oscItem(pi, '', 'o3x')],
    (g, W, H, col) => { const on = k === 1 || synV(pi, 'o' + k + 'l') > .0005, w = synV(pi, 'o' + k + 'w'), pw = synV(pi, 'o' + k + 'p'); g.beginPath(); for (let i = 0; i <= 160; i++) { const x = i / 160, y = H / 2 - anaWave(w, x * 2, pw) * H * .36; i ? g.lineTo(4 + x * (W - 8), y) : g.moveTo(4 + x * (W - 8), y); } g.strokeStyle = !on ? COL.dim : k === 1 ? col : COL.ink; g.lineWidth = 1.8; g.lineJoin = 'round'; g.stroke(); if (!on) foot(g, W, H, 'off'); })),
  op: pi => { const al = TF_ALGS.find(a => a[0] === synV(pi, 'alg')) || TF_ALGS[0], tg = [0, al[1], al[2], al[3]], car = al[4];
    return [1, 2, 3, 4].map(k => { const f = 'f' + k, feeds = [0, 1, 2, 3].filter(t => (tg[k - 1] >> t) & 1).map(t => '→ ' + (t + 1)), heard = (car >> (k - 1)) & 1, rat = synV(pi, f + 'c') + synV(pi, f + 'f');
      return oscCol(pi, 'Op ' + k, '×' + (Math.round(rat * 100) / 100), goTab(f), null, [oscItem(pi, '', f + 'w'), h('span', 'abk', `<i>${heard ? 'Carrier' : feeds.join(' ') || '—'}</i>`)],
        (g, W, H, col) => { const lv = synV(pi, f + 'l'), r = Math.max(.5, Math.min(12, rat)); g.beginPath(); for (let i = 0; i <= 200; i++) { const x = i / 200, y = H / 2 - fmWave(synV(pi, f + 'w'), x * r) * H * .36 * (.25 + .75 * lv); i ? g.lineTo(4 + x * (W - 8), y) : g.moveTo(4 + x * (W - 8), y); }
          g.strokeStyle = lv < .001 ? COL.dim : heard ? col : COL.ink; g.lineWidth = 1.5; g.lineJoin = 'round'; g.stroke(); if (lv < .001) foot(g, W, H, 'off'); }); }); },
  gc: pi => { const S = synOf(pi), k = S.gr && S.gr.src; return [oscCol(pi, k ? soundName(k) : 'No source', null, () => openGrainSource(pi), null, [oscItem(pi, 'Mode', 'gmo'), oscItem(pi, 'Tempo lock', 'gtl'), oscItem(pi, 'Reverse', 'grv')], (g, W, H, col, cv) => drawGrainCloud(g, W, H, col, pi, cv))]; },
  sc: pi => [oscCol(pi, NOTE_NAMES[0] + (3 + synV(pi, 'suo')) + ' · ' + (130.8128 * Math.pow(2, synV(pi, 'suo'))).toFixed(1) + ' Hz', null, null, null, [oscItem(pi, 'Shape', 'sus'), oscItem(pi, 'Odd / even', 'sho'), oscItem(pi, 'Tilt', 'sht')], (g, W, H, col) => drawSubCone(g, W, H, col, pi))]
};
function foot(g, W, H, t) { g.fillStyle = COL.dim; g.font = `400 9.5px ${FONT_LCD}`; g.textAlign = 'right'; g.textBaseline = 'bottom'; g.fillText(t, W - 2, H - 1); g.textAlign = 'left'; }
function oscView(pi, tab) { const box = h('div', 'oscab'); box.dataset.v = tab; SYN_OSCV[tab](pi).forEach(c => box.append(c)); if (tab === 'gc') { const cv = box.querySelector('canvas'); cv.classList.add('navc'); cv.setAttribute('aria-label', 'Grain position and spray'); cv._ctl = grCtl; cv._draw = drawSynDisp; bindGrain(cv, pi); } return box; }
function drawOscView() { const pi = UI.pad, col = (ENG_COL[engOf(pi)] || [0, COL.accent])[1];
  document.querySelectorAll('.oscab canvas').forEach(cv => { if (!cv._dw) return; const r = cv.parentNode.getBoundingClientRect(), dpr = Math.min(2, window.devicePixelRatio || 1), W = Math.max(1, Math.round(r.width)), H = Math.max(1, Math.round(r.height)); if (H < 8) return;
    if (cv.width !== W * dpr || cv.height !== H * dpr) { cv.width = W * dpr; cv.height = H * dpr; } const g = cv.getContext('2d'); g.setTransform(dpr, 0, 0, dpr, 0, 0); g.clearRect(0, 0, W, H); g.fillStyle = COL.line; g.fillRect(0, Math.round(H / 2), W, 1); cv._dw(g, W, H, col, cv); }); }
// on/off keys: off puts the part's amount to zero (or its off value); on brings back what it had
function oscKeys(pi, tab) { const kr = h('div', 'abkeys'), S = synOf(pi), mem = OSC_MEM.get(S) || {}; OSC_MEM.set(S, mem);
  const tog = (lab, id, offV, onDef) => { const on = synV(pi, id) !== offV; return btn(lab, () => { pushUndo('pad:' + pi); const cur = synV(pi, id); if (cur !== offV) { mem[id] = cur; synSet(pi, id, offV); } else synSet(pi, id, mem[id] ?? onDef); syncPad(pi); renderView(); }, 'key sm lamp' + (on ? ' on' : '')); };
  if (tab === 'oa') kr.append(tog('Osc 1', 'o1l', 0, .8), tog('Osc 2', 'o2l', 0, .6), tog('Osc 3', 'o3l', 0, .4), tog('Unison', 'uni', 1, 4));
  if (tab === 'op') { for (let k = 1; k <= 4; k++) kr.append(tog('Op ' + k, 'f' + k + 'l', 0, .7)); kr.append(btn('Env', () => { SYN_ST.opv = SYN_ST.opv ? 0 : 1; renderView(); }, 'key sm lamp' + (SYN_ST.opv ? ' on' : ''))); }
  if (tab === 'gc') kr.append(tog('Scan', 'gsc', 0, .1), tog('Reverse', 'grv', 0, 1), tog('Tempo lock', 'gtl', 'Off', '1/16'), tog('Key track', 'gkt', 'Off', 'On'));
  if (tab === 'sc') kr.append(tog('Harmonics', 'shm', 0, .5), tog('Drop', 'spa', 0, 12), tog('Click', 'ckl', 0, .3));
  return kr; }
// Granular in one window: the source in hairlines, the grain window in colour, and the grains as dots (spread by Spray, lifted by Pitch spread, as many as Density, as wide as Size)
function drawGrainCloud(g, W, H, col, pi, cv) { const S = synOf(pi), k = S.gr && S.gr.src; g.clearRect(0, 0, W, H); if (!k) { foot(g, W, H, 'tap the name to pick a source'); return; }
  if (!SAMPLES.get(k) && k.startsWith('b:')) buildBuiltin(k.slice(2)); const N = Math.max(32, Math.min(300, Math.floor(W / 3))), pk = grPeaks(k, N); if (!pk) { foot(g, W, H, 'loading…'); return; }
  const mid = H * .55, amp = H * .3; g.fillStyle = COL.ink; for (let i = 0; i < N; i++) { const a = Math.max(.5, pk.r[i] * amp); g.globalAlpha = .3; g.fillRect(Math.round(i / N * W), mid - a, 1, a * 2); } g.globalAlpha = 1;
  const sm = SAMPLES.get(k), dur = sm ? sm.frames / sm.sr : 1, pos = synV(pi, 'gpo'), sp = synV(pi, 'gsp') * .5 / dur, sz = synV(pi, 'gsz') / dur, den = synV(pi, 'gde'), ps = synV(pi, 'gps'), x = pos * W;
  g.fillStyle = col; g.globalAlpha = .12; g.fillRect(x, 4, Math.max(2, (sp + sz) * W), H - 8); g.globalAlpha = 1; g.fillRect(x - 1, 4, 2, H - 8);
  let sd = 11; const rnd = () => { sd = (sd * 9301 + 49297) % 233280; return sd / 233280; }, n = Math.round(Math.min(60, 6 + den * .8)), rad = Math.max(1.2, Math.min(4, 1 + sz * W * .08));
  for (let i = 0; i < n; i++) { const gx = x + rnd() * Math.max(W * .05, sp * W) + rnd() * Math.max(4, sz * W), gy = mid - (rnd() - .5) * 2 * Math.min(1, ps / 12) * H * .38 - (rnd() - .5) * H * .28; g.beginPath(); g.arc(gx, gy, i ? rad : rad + .8, 0, 7); g.fillStyle = i ? COL.ink : col; g.globalAlpha = i ? .75 : 1; g.fill(); } g.globalAlpha = 1;
  foot(g, W, H, `${Math.round(den)} grains a second · ${Math.round(synV(pi, 'gsz') * 1000)} ms each`); }
// Sub as a cone: one cycle wrapped around a circle. The pure sine is a perfect ring; drive and harmonics push the edge into lobes. Drawn from the settings, so it moves as soon as a knob does
function drawSubCone(g, W, H, col, pi) { g.clearRect(0, 0, W, H); const v = id => synV(pi, id), sh = v('sus'), amt = v('shm'), oe = v('sho'), tilt = v('sht'), drv = v('sdr');
  const amps = [1]; for (let k = 2; k <= 10; k++) { let a = 0; if (k & 1) { const tri = ((k >> 1) & 1 ? -1 : 1) / (k * k), sq = 1 / k; a = sh <= .5 ? tri * sh * 2 : tri * (2 - sh * 2) + sq * (sh * 2 - 1); } if (k <= 5) a += v('sh' + k) * .6; a *= amt * ((k & 1) ? 1 - oe : 1 + oe) * Math.pow(k / 2, tilt * 1.5); amps.push(a); }
  const raw = t => amps.reduce((s, a, i) => s + a * Math.sin((i + 1) * t), 0), D = 1 + drv * 6, f = t => Math.tanh(D * raw(t)) / Math.tanh(D);
  const cx = W * .42, cy = H / 2, R = Math.min(W * .3, H * .3);
  g.strokeStyle = COL.line; g.lineWidth = 1; for (let r = 1; r <= 3; r++) { g.beginPath(); g.arc(cx, cy, R * r / 2.2, 0, 7); g.stroke(); }
  g.beginPath(); g.arc(cx, cy, R, 0, 7); g.strokeStyle = COL.ink; g.globalAlpha = .35; g.stroke(); g.globalAlpha = 1;
  for (let q = 5; q >= 0; q--) { g.beginPath(); for (let i = 0; i <= 360; i++) { const t = i / 360 * 2 * Math.PI, d = f(t) - Math.sin(t), r = R * (1 + .55 * d * (1 - q * .15)); i ? g.lineTo(cx + Math.cos(t - Math.PI / 2) * r, cy + Math.sin(t - Math.PI / 2) * r) : g.moveTo(cx + Math.cos(t - Math.PI / 2) * r, cy + Math.sin(t - Math.PI / 2) * r); } g.closePath(); g.strokeStyle = q ? COL.ink : col; g.globalAlpha = q ? .16 : 1; g.lineWidth = q ? 1 : 2.2; g.stroke(); g.globalAlpha = 1; }
  // the harmonics it ends up with, as a small comb on the right
  const N = 256, mags = []; for (let k = 1; k <= 8; k++) { let re = 0, im = 0; for (let i = 0; i < N; i++) { const t = i / N * 2 * Math.PI, y = f(t); re += y * Math.cos(k * t); im += y * Math.sin(k * t); } mags.push(Math.hypot(re, im) * 2 / N); }
  const bx = W * .78, bw = W * .2, by = H - 16, bh = H * .5; mags.forEach((m, k) => { const db = Math.max(0, 1 + Math.log10(Math.max(1e-6, m / Math.max(1e-4, mags[0]))) / 3), x = Math.round(bx + k * bw / 8); g.fillStyle = k ? COL.ink : col; g.globalAlpha = k ? .65 : 1; g.fillRect(x, by - db * bh, k ? 1 : 2, Math.max(1, db * bh)); }); g.globalAlpha = 1;
  g.fillStyle = COL.line; g.fillRect(bx - 2, by, bw, 1);
  const added = mags.slice(1).reduce((a, m) => a + m * m, 0) / Math.max(1e-8, mags[0] * mags[0]); foot(g, W, H, added < .002 ? 'pure: a perfect ring' : `harmonics add ${Math.round(Math.sqrt(added) * 100)}%`); }
function setTable(pi, o, key) { const S = synOf(pi); pushUndo('pad:' + pi); touchPad(pi); S.wt = Object.assign({ a: 'w:Basic Shapes', b: 'w:Basic Shapes' }, S.wt || {}, { [o]: key }); syncPad(pi); markDirty(); renderView(); audition(pi); }
const tableKeysAll = () => WT_NAMES.map(n => 'w:' + n).concat([...SAMPLES.values()].filter(x => x.wt).sort((a, b) => (b.added || 0) - (a.added || 0)).map(x => x.id));
// a table change without redrawing the page (so a tap or the d-pad can keep stepping)
function setTableQuiet(pi, o, key) { const S = synOf(pi); pushUndo('pad:' + pi); touchPad(pi); S.wt = Object.assign({ a: 'w:Basic Shapes', b: 'w:Basic Shapes' }, S.wt || {}, { [o]: key }); syncPad(pi); markDirty();
  if (typeof drawSynDisp === 'function') requestAnimationFrame(drawSynDisp); audition(pi); }
function saveUserTable(name, raw, F, extra) { const e = extra || {}; return addUserSample(name, 48000, 1, interleave([raw], raw.length), { wt: F, folder: e.folder || '', tags: [], atags: wtAnalyze(raw, F, name) }); }
function tableRaw(key) { if (!key) return null; if (key.startsWith('w:')) return tfWtFactoryRaw(key.slice(2)); const s = SAMPLES.get(key); if (!s || !s.wt) return null; const raw = new Float32Array(s.data.length); for (let i = 0; i < raw.length; i++) raw[i] = s.data[i] / 32767; return { raw, F: s.wt }; }
// wavetable WAVs, one or many at once (or zip files of them): each becomes one of your tables; the first one goes on this oscillator
function pickTableFile(pi, o) {
  const inp = document.createElement('input'); inp.type = 'file'; inp.multiple = true; inp.accept = '.wav,.wave,audio/wav,audio/x-wav,.zip,application/zip'; inp.hidden = true; document.body.append(inp);
  inp.onchange = async () => { const picked = [...(inp.files || [])]; inp.remove(); if (!picked.length) return;
    const files = (await expandAudio(picked)).filter(f => /\.wave?$/i.test(f.name)); if (!files.length) { toast('No wavetable WAVs found'); return; }
    const got = [], unknown = [], bad = [];
    for (const f of files) { const r = wtParseWav(await f.arrayBuffer()), name = tfName(f.name.replace(/\.[^.]+$/, ''), 20);
      if (!r) { bad.push(name); continue; } const size = r.frameSize || (r.data.length % 2048 === 0 ? 2048 : 0), folder = f.tfPack ? [f.tfPack].concat(f.tfDir ? f.tfDir.split('/') : []).map(p => tfName(p, 30)).filter(Boolean).join('/') : 'Imported';   // a pack's tables land in its own folder (keeping its sub-folders)
      (size ? got : unknown).push({ name, mono: r.data, size, folder }); }
    const finish = list => { let first = null, n = 0; for (const x of list) { const t = wtFromFrames(x.mono, x.size); if (!t) { bad.push(x.name); continue; } const id = saveUserTable(x.name, t.raw, t.F, { folder: x.folder }); first = first || id; n++; }
      if (first) setTable(pi, o, first);
      toast(n === 1 && !bad.length ? `Imported "${list.find(x => x).name}"` : `Imported ${n} table${n === 1 ? '' : 's'}${bad.length ? ` · couldn't read ${bad.length}` : ''}`); };
    if (!unknown.length) return finish(got);
    openSheet(unknown.length === 1 ? 'Frame size for ' + unknown[0].name : `Frame size for ${unknown.length} files`, card => { const g2 = h('div', 'g2');
      for (const n of [256, 512, 1024, 2048, 4096]) g2.append(btn(n + ' samples', () => { closeSheet(); finish(got.concat(unknown.map(x => Object.assign(x, { size: n })))); }));
      card.append(g2, h('p', 'note', unknown.length === 1 ? 'Most files use 2048.' : 'These files don\'t say their frame size. Most use 2048.')); }); };
  inp.click(); }
function openTableFromSound(pi, o) {
  openSheet('Make a table from a sound', card => { const l = h('div', 'list'), all = [...SAMPLES.values()].filter(s => !s.frz && !s.wt && !s.drum && !s.ins).sort((a, b) => (b.added || 0) - (a.added || 0));
    for (const smp of all.slice(0, 60)) { const li = h('div', 'li'); li.innerHTML = `<div class="lt"><b>${esc(smp.name)}</b><span>${(smp.frames / smp.sr).toFixed(2)} s</span></div>`;
      li.onclick = () => { closeSheet(); const mono = new Float32Array(smp.frames); for (let i = 0; i < smp.frames; i++) { let a = 0; for (let c = 0; c < smp.ch; c++) a += smp.data[i * smp.ch + c]; mono[i] = a / smp.ch / 32767; }
        const t = wtFromSample(mono, smp.sr); if (!t) { toast('Could not find a steady pitch in that sound'); return; } const id = saveUserTable(smp.name.slice(0, 16) + ' table', t.raw, t.F); setTable(pi, o, id); toast(`Made a ${t.F}-frame table from "${smp.name}"`); };
      l.append(li); }
    card.append(all.length ? l : h('p', 'note', 'Import a sound first.')); });
}

/* ----- Granular: the source with the playhead, spray and grain size; drag (or the d-pad) to move Position and widen Spray ----- */
const soundName = k => k && k.startsWith('b:') ? ((ALL_BUILTINS.find(x => x[0] === k.slice(2)) || [0, 'Built-in'])[1]).replace(/ \((jungle|classic)\)/, '') : (SAMPLES.get(k) || {}).name || 'Missing';
const GRPEAK = new Map();
function grPeaks(k, n) { const id = k + ':' + n; let pk = GRPEAK.get(id); if (pk) return pk; const s = SAMPLES.get(k); if (!s) return null; pk = { p: new Float32Array(n), r: new Float32Array(n) };
  const per = Math.max(1, Math.floor(s.frames / n)); let top = 1e-6;
  for (let i = 0; i < n; i++) { let m = 0, e = 0, c = 0; const o = i * per; for (let j = 0; j < per; j += 4) { const v = Math.abs(s.data[(o + j) * s.ch] || 0); if (v > m) m = v; e += v * v; c++; } pk.p[i] = m; pk.r[i] = Math.sqrt(e / Math.max(1, c)); top = Math.max(top, m); }
  for (let i = 0; i < n; i++) { pk.p[i] /= top; pk.r[i] /= top; } GRPEAK.set(id, pk); return pk; }
let grAnim = 0;
function drawGrDisp(g, W, H, v, tab, txt, grid, col, S, cv) {
  if (tab === 'vo') { grid(); txt('Voice: pitch, level, glide (grains are already spread, so unison is not used)', 8, 12); return; }
  const k = S.gr && S.gr.src; if (!k) { txt('No source: tap Source to pick a sound', 8, 12, COL.dim); return; }
  if (!SAMPLES.get(k) && k.startsWith('b:')) buildBuiltin(k.slice(2)); const N = Math.max(32, Math.min(400, Math.floor(W))), pk = grPeaks(k, N);
  const top = 22, h = H - top - 8, mid = top + h / 2; if (!pk) { txt('Loading ' + soundName(k) + '…', 8, 12, COL.dim); return; }
  g.fillStyle = COL.mute; for (let i = 0; i < N; i++) { const a = pk.p[i] * h * .46, b = pk.r[i] * h * .46, x0 = i / N * W, w0 = Math.max(1, W / N); g.globalAlpha = .22; g.fillRect(x0, mid - a, w0, a * 2); g.globalAlpha = .6; g.fillRect(x0, mid - b, w0, b * 2); } g.globalAlpha = 1;
  const sm = SAMPLES.get(k), dur = sm ? sm.frames / sm.sr : 1, pos = v('gpo'), spray = v('gsp') * .5 / dur, size = v('gsz') / dur, x = pos * W;
  g.fillStyle = col; g.globalAlpha = .28; g.fillRect(x, top, Math.max(2, spray * W), h); g.globalAlpha = .45; g.fillRect(x, mid - 4, Math.max(2, size * W), 8); g.globalAlpha = 1; g.fillRect(x - 1, top, 2, h);
  // sparks while this pad is sounding (only while the screen is visible)
  const sounding = Object.values(HELD).some(hd => hd && hd.pi === UI.pad) || (T.playing && REP.voices > 0);
  if (sounding) { for (let i = 0; i < 14; i++) { const gx = x + Math.random() * (spray * W + size * W), gy = mid + (Math.random() - .5) * h * .8; g.fillStyle = col; g.globalAlpha = .4 + Math.random() * .6; g.fillRect(gx, gy, 2, 2); } g.globalAlpha = 1;
    if (!grAnim) grAnim = requestAnimationFrame(() => { grAnim = 0; if (cv.isConnected && !document.hidden) drawSynDisp(); }); }
  const sc = v('gsc'), mode = v('gmo'), nav = NAV.mode === 'canvas' && NAV.el === cv;
  txt(`${soundName(k)} · ${mode}` + (mode === 'Stretch' ? ` · speed ${sc.toFixed(2)}×` : Math.abs(sc) < .005 ? ' · frozen' : ` · scan ${sc.toFixed(2)}×`) + (nav ? ' · ←→ position · ↑↓ spray' : ''), 8, 11);
  if (nav) { g.strokeStyle = COL.accent; g.setLineDash([4, 3]); g.strokeRect(1.5, 1.5, W - 3, H - 3); g.setLineDash([]); }
}
const grCtl = { hasSel() { return false; }, info() { return 'Grains · ←→ position · ↑↓ spray · Fine for small steps'; }, heldInfo() { return ''; },
  nudge(id, d) { const pi = UI.pad, p = TFSYN_ID[id], S = synOf(pi), n = clamp(tfSynNorm(p, S.p[id] ?? p.d) + d * (UI.fine ? .002 : .02), 0, 1); synSet(pi, id, tfSynPhys(p, n)); },
  left() { this.nudge('gpo', -1); }, right() { this.nudge('gpo', 1); }, up() { this.nudge('gsp', 1); }, down() { this.nudge('gsp', -1); }, ok() {}, back() { return false; }, del() {} };
function bindGrain(cv, pi) {
  let d = null; const set = e => { const r = cv.getBoundingClientRect(), x = clamp((e.clientX - r.left) / r.width, 0, 1), y = clamp(1 - (e.clientY - r.top) / r.height, 0, 1); synSet(pi, 'gpo', x); if (d.moved) synSet(pi, 'gsp', y); };
  cv.addEventListener('pointerdown', e => { if (UI.map) return; e.preventDefault(); try { cv.setPointerCapture(e.pointerId); } catch (_) {} pushUndo('pad:' + pi); d = { y0: e.clientY, moved: false }; set(e); });
  cv.addEventListener('pointermove', e => { if (!d) return; if (Math.abs(e.clientY - d.y0) > 12) d.moved = true; set(e); });
  const up = () => { d = null; }; cv.addEventListener('pointerup', up); cv.addEventListener('pointercancel', up); }
function openGrainSource(pi) {
  const S = synOf(pi), cur = S.gr && S.gr.src, pick = k => { closeSheet(); if (k.startsWith('b:')) buildBuiltin(k.slice(2)); pushUndo('pad:' + pi); touchPad(pi); S.gr = { src: k }; GRPEAK.clear(); syncPad(pi); markDirty(); renderView(); audition(pi); };
  openSheet('Grain source', card => { const st = h('div', 'stack'); card.append(st);
    const onPads = [...new Set(P.pads.map(p => p.sample).filter(k => k && !k.startsWith('d:')))], mine = [...SAMPLES.values()].filter(x => !x.frz && !x.wt && !x.drum && !x.builtin && !x.ins).sort((a, b) => (b.added || 0) - (a.added || 0)).map(x => x.id);
    const sec = (title, keys) => { if (!keys.length) return; st.append(h('div', 'sec', title)); const l = h('div', 'list'); for (const k of keys) { const li = h('div', 'li' + (k === cur ? ' on' : '')); li.innerHTML = `<div class="lt"><b>${esc(soundName(k))}</b></div>`; li.onclick = () => pick(k); l.append(li); } st.append(l); };
    sec('On pads', onPads); sec('Your sounds', mine.filter(k => !onPads.includes(k)).slice(0, 40));
    for (const [title, keys] of PACKS) sec(title, keys.map(k => 'b:' + k).filter(k => !onPads.includes(k)));
    st.append(''); });
}

/* ----- LFO editor: drag points, tap to add, double-tap to remove, drag a line to bend it ----- */
// The editor works on a "source": the synth's LFOs or the Shaper effect (points, what to do after a change, how to redraw, undo key, snap)
const LFOED = { sel: 0, drag: null, last: { t: 0, i: -1 }, src: null };
function lfoPts(pi) { const k = +synTab()[1] - 1; return synOf(pi).lfo[k]; }
function lfoChanged(pi) { syncPad(pi); markDirty(); drawSynDisp(); }
function snapX(x) { const sn = [0, 4, 8, 16][SYN_ST.snap]; return sn ? Math.round(x * sn) / sn : x; }
const lfoSynSrc = pi => ({ pts: () => lfoPts(pi), changed: () => lfoChanged(pi), draw: drawSynDisp, undo: () => pushUndo('pad:' + pi), snap: snapX, top: 24, pad: 34 });   // the synth screen keeps its caption line clear of the shape
function bindLfo(cv, srcOrPi) {
  const src = typeof srcOrPi === 'number' ? lfoSynSrc(srcOrPi) : srcOrPi; LFOED.src = src;
  const pos = e => { const r = cv.getBoundingClientRect(); return { x: clamp((e.clientX - r.left - 8) / (r.width - 16), 0, 1), y: clamp(1 - (e.clientY - r.top - (src.top || 10)) / (r.height - (src.pad || 26)), 0, 1), r }; };
  cv.addEventListener('pointerdown', e => { if (UI.map) return; e.preventDefault(); try { cv.setPointerCapture(e.pointerId); } catch (_) {} LFOED.src = src;
    const pts = src.pts(), p = pos(e), W = p.r.width - 16, H = p.r.height - (src.pad || 26); let hit = -1, best = 18;
    pts.forEach((q, i) => { const d = Math.hypot((q.x - p.x) * W, (q.y - p.y) * H); if (d < best) { best = d; hit = i; } });
    src.undo(); const now = Date.now();
    if (hit >= 0) { if (LFOED.last.i === hit && now - LFOED.last.t < 320 && pts.length > 2) { pts.splice(hit, 1); LFOED.sel = Math.max(0, hit - 1); LFOED.last = { t: 0, i: -1 }; src.changed(); return; }
      LFOED.last = { t: now, i: hit }; LFOED.sel = hit; LFOED.drag = { kind: 'pt', i: hit }; src.draw(); return; }
    // on a line: drag up/down bends the segment; a quick tap adds a point
    let seg = 0; for (let i = 0; i < pts.length; i++) if (pts[i].x <= p.x) seg = i;
    LFOED.drag = { kind: 'seg', i: seg, y0: e.clientY, c0: pts[seg].c || 0, x: p.x, y: p.y, moved: false }; });
  cv.addEventListener('pointermove', e => { const d = LFOED.drag; if (!d) return; const pts = src.pts(), p = pos(e);
    if (d.kind === 'pt') { const q = pts[d.i], lo = d.i ? pts[d.i - 1].x + .005 : 0, hi = d.i < pts.length - 1 ? pts[d.i + 1].x - .005 : .999; q.x = d.i === 0 ? 0 : clamp(src.snap(p.x), lo, hi); q.y = p.y; src.changed(); }
    else { const dy = (d.y0 - e.clientY) / 120; if (Math.abs(d.y0 - e.clientY) > 5) d.moved = true; if (d.moved) { pts[d.i].c = clamp(d.c0 - dy, -.97, .97); src.changed(); } } });
  const up = () => { const d = LFOED.drag; LFOED.drag = null; if (d && d.kind === 'seg' && !d.moved) { const pts = src.pts(); if (pts.length < 32) { const x = src.snap(d.x); if (!pts.some(q => Math.abs(q.x - x) < .004)) { pts.push({ x, y: d.y, c: 0 }); pts.sort((a, b) => a.x - b.x); LFOED.sel = pts.findIndex(q => q.x === x); src.changed(); } } } };
  cv.addEventListener('pointerup', up); cv.addEventListener('pointercancel', up);
}
// with the d-pad: ←→ pick a point, ↑↓ bend the line after it; hold OK and the arrows move the point; Del removes it
const lfoCtl = {
  get s() { return LFOED.src || lfoSynSrc(UI.pad); },
  hasSel() { return true; },
  info() { const pts = this.s.pts(); return `Point ${LFOED.sel + 1}/${pts.length} · ←→ pick · ↑↓ bend · hold OK to move · Del removes`; },
  heldInfo() { return 'Moving point · arrows move it, Fine for small steps'; },
  mv(dx, dy) { const pts = this.s.pts(), i = LFOED.sel, q = pts[i], st = UI.fine ? .01 : .05; if (!q) return;
    if (dx) { const lo = i ? pts[i - 1].x + .005 : 0, hi = i < pts.length - 1 ? pts[i + 1].x - .005 : .999; q.x = i === 0 ? 0 : clamp(q.x + dx * st, lo, hi); }
    if (dy) q.y = clamp(q.y + dy * st, 0, 1); this.s.changed(); },
  left() { if (NAV.held) this.mv(-1, 0); else { LFOED.sel = Math.max(0, LFOED.sel - 1); this.s.draw(); } },
  right() { if (NAV.held) this.mv(1, 0); else { LFOED.sel = Math.min(this.s.pts().length - 1, LFOED.sel + 1); this.s.draw(); } },
  up() { if (NAV.held) this.mv(0, 1); else { const q = this.s.pts()[LFOED.sel]; if (q) { q.c = clamp((q.c || 0) - .1, -.97, .97); this.s.changed(); } } },
  down() { if (NAV.held) this.mv(0, -1); else { const q = this.s.pts()[LFOED.sel]; if (q) { q.c = clamp((q.c || 0) + .1, -.97, .97); this.s.changed(); } } },
  ok() {}, holdStart() { this.s.undo(); }, holdEnd() {},
  back() { return false; },
  del() { const pts = this.s.pts(); if (pts.length <= 2) return; this.s.undo(); pts.splice(LFOED.sel, 1); LFOED.sel = Math.max(0, LFOED.sel - 1); this.s.changed(); } };
function openLfoShapes(pi, k) {
  openSheet('LFO ' + (k + 1) + ' shape', card => { const g = h('div', 'g2');
    for (const n in LFO_SHAPES) g.append(btn(n, () => { pushUndo('pad:' + pi); synOf(pi).lfo[k] = LFO_SHAPES[n].map(q => Object.assign({ c: 0 }, q)); LFOED.sel = 0; lfoChanged(pi); closeSheet(); }));
    card.append(g); });
}

/* ----- Map mode: tap a control, pick a source, set the amount ----- */
// a map target: a synth control (its id) or a setting of one of the pad's insert effects ('fx:<slot>:<param>')
function mapTgt(pi, id) { if (!id) return null; if (TFSYN_ID[id]) return TFSYN_ID[id]; const t = tfFxTarget(id), f = t && P.chans[pi].fx[t.s], ps = f && fxParams(f);
  return ps && ps[t.i] ? { l: FX_DEFS[f.type].short + ' ' + ps[t.i].n.toLowerCase(), fx: true } : null; }
function routesFor(pi, id) { return (synOf(pi).mods || []).map((m, i) => [m, i]).filter(([m]) => m.d === id); }
function mapPick(pi, id) {
  const M = UI.map, S = synOf(pi); if (!M || !mapTgt(pi, id)) return;
  if (M.armed >= 0) {   // source first: connect the armed source to every control you tap
    if (!routesFor(pi, id).some(([m]) => m.s === M.armed)) { if (routesFor(pi, id).length >= 4) { toast('A control takes up to four sources'); return; } pushUndo('pad:' + pi); S.mods.push({ s: M.armed, d: id, a: .25, c: 0 }); syncPad(pi); markDirty(); }
    M.target = id; M.route = S.mods.findIndex(m => m.d === id && m.s === M.armed); renderView(); return; }
  M.target = id; const rs = routesFor(pi, id); M.route = rs.length ? rs[rs.length - 1][1] : -1; renderView();
}
const SRC_SHORT = ['Amp', 'Env 2', 'Env 3', 'LFO 1', 'LFO 2', 'LFO 3', 'LFO 4', 'Vel', 'Note', 'Rand', 'Alt', 'Osc 3', 'M1', 'M2', 'M3', 'M4', 'Bend'];
// Map bar (two fixed rows, nothing scrolls): ① the control and the selected connection's amount ② its connections and +
function mapBar(pi) {
  const M = UI.map, S = synOf(pi), bar = { querySelector: s => r2.querySelector(s) }, r1 = h('div', 'mapRow'), r2 = h('div', 'mapRow');
  const t = mapTgt(pi, M.target), m = t && M.route >= 0 ? S.mods[M.route] : null;
  r1.append(h('div', 'lcdbox mapLab', t ? esc(t.l) : M.armed >= 0 ? esc(SRC_SHORT[M.armed]) + ' →' : 'Map'));
  if (m) { const amt = paramEl({ label: TF_SRC[m.s], min: -1, max: 1, step: .01, coarse: .05, big: .2, def: 0, bipolar: true, fmt: x => (x > 0 ? '+' : '') + Math.round(x * 100) + '%', noFocus: true,
      get: () => m.a, set: x => { m.a = x; syncPad(pi); markDirty(); paintMods(document.querySelector('.synGrid'), pi); const c = bar.querySelector('.mchip.on b'); if (c) c.textContent = (x > 0 ? '+' : '') + Math.round(x * 100) + '%'; }, onStart: () => pushUndo('pad:' + pi) });
    amt.classList.add('mapAmt'); r1.append(amt); }
  else r1.append(h('div', 'mapHint', t ? 'Tap + to add a source' : M.armed >= 0 ? 'Tap controls to connect ' + esc(TF_SRC[M.armed]) : 'Tap a control to modulate it'));
  r1.append(btn('Done', () => { UI.map = null; renderView(); }, 'key sm mdone'));
  if (t) { for (const [q, i] of routesFor(pi, M.target)) r2.append(btn(`<i style="background:${SRC_COL(q.s)}"></i>${esc(SRC_SHORT[q.s])} <b>${q.a > 0 ? '+' : ''}${Math.round(q.a * 100)}%</b>`,
      () => { if (M.route === i) openRouteMore(pi, i); else { M.route = i; renderView(); } }, 'key sm mchip' + (M.route === i ? ' on' : '')));
    if (routesFor(pi, M.target).length < 4) r2.append(btn('+', () => openSourcePicker(pi), 'key sm madd'));
  }
  else r2.append(btn(M.armed >= 0 ? 'Source: ' + esc(TF_SRC[M.armed]) : 'Pick a source first…', () => openSourcePicker(pi), 'key sm madd' + (M.armed >= 0 ? ' on' : '')));
  if (!t && P.chans[pi].fx.length) r2.append(btn('Effects…', () => openFxTargets(pi), 'key sm madd'));   // the pad's own effects can be modulated too
  return [r1, r2];   // row 1 takes the page keys' place, row 2 the faceplate's logo line, so the layout barely moves
}
// the pad's insert effects and their settings as map targets (settings with a fixed set of choices are left out); a dot marks one already modulated
function openFxTargets(pi) {
  const M = UI.map, S = synOf(pi), C = P.chans[pi];
  openSheet('Modulate an effect', card => { const st = h('div', 'stack');
    C.fx.forEach((f, s) => { const d = FX_DEFS[f.type], md = f.mode ? d.modes[f.mode].n : '', ps = fxParams(f);
      st.append(h('div', 'sec', `${s + 1} · ${esc(d.name)}${md ? ' · ' + esc(md) : ''}`)); const g = h('div', 'g3');
      ps.forEach((p, i) => { if (p.opts) return; const id = `fx:${s}:${i}`, used = (S.mods || []).some(m => m.d === id);
        g.append(btn(`${used ? '<i class="sdot" style="background:' + SRC_COL((S.mods.find(m => m.d === id) || {}).s || 0) + '"></i>' : ''}${esc(p.n)}`, () => { closeSheet(); mapPick(pi, id); }, 'btn srcbtn' + (M.target === id ? ' on' : ''))); });
      st.append(g); });
    card.append(st); });
}
// every source in one sheet, grouped and coloured (no scrolling rows); with no control picked it arms the source instead
function openSourcePicker(pi) {
  const M = UI.map, S = synOf(pi), t = M.target;
  openSheet(t ? 'Modulate ' + mapTgt(pi, t).l + ' with…' : 'Pick a source', card => { const st = h('div', 'stack');
    for (const [title, ids] of [['Envelopes', [0, 1, 2]], ['LFOs', [3, 4, 5, 6, 11]], ['Playing', [7, 8, 9, 10, 16]], ['Macros', [12, 13, 14, 15]]]) {
      st.append(h('div', 'sec', title)); const g = h('div', 'g3');
      for (const s of ids) { const used = t && routesFor(pi, t).some(([q]) => q.s === s);
        g.append(btn(`<i class="sdot" style="background:${SRC_COL(s)}"></i>${esc(TF_SRC[s])}`, () => { closeSheet();
          if (t) { const ex = S.mods.findIndex(q => q.d === t && q.s === s); if (ex >= 0) M.route = ex; else { pushUndo('pad:' + pi); S.mods.push({ s, d: t, a: .25, c: 0 }); M.route = S.mods.length - 1; syncPad(pi); markDirty(); } }
          else M.armed = M.armed === s ? -1 : s; renderView(); }, 'btn srcbtn' + (used || M.armed === s ? ' on' : ''))); }
      st.append(g); }
    st.append(''); card.append(st); });
}
function openRouteMore(pi, ri) {
  const S = synOf(pi), m = S.mods[ri]; if (!m) return;
  openSheet(`${TF_SRC[m.s]} → ${(mapTgt(pi, m.d) || { l: '?' }).l}`, card => { const st = h('div', 'stack');
    st.append(h('div', 'sec', 'Response curve')); let g = h('div', 'g4');
    ['Linear', 'Exponential', 'Log', 'S-curve'].forEach((n, c) => g.append(btn(n, () => { pushUndo('pad:' + pi); m.c = c; syncPad(pi); markDirty(); closeSheet(); openRouteMore(pi, ri); }, 'btn' + ((m.c || 0) === c ? ' on' : '')))); st.append(g);
    st.append(h('div', 'sec', 'Via: scale this by another source')); g = h('div', 'g4');
    g.append(btn('None', () => { pushUndo('pad:' + pi); delete m.v; syncPad(pi); markDirty(); closeSheet(); openRouteMore(pi, ri); }, 'btn' + (m.v == null ? ' on' : '')));
    TF_SRC.forEach((n, s) => { if (s !== m.s) g.append(btn(esc(n), () => { pushUndo('pad:' + pi); m.v = s; syncPad(pi); markDirty(); closeSheet(); openRouteMore(pi, ri); }, 'btn' + (m.v === s ? ' on' : ''))); });
    st.append(g);
    const rm = h('div', 'g2'); rm.append(btn('Remove connection', () => { pushUndo('pad:' + pi); S.mods.splice(ri, 1); if (UI.map) UI.map.route = -1; syncPad(pi); markDirty(); closeSheet(); }, 'btn warn')); st.append(rm); card.append(st); });
}
// rings on modulated knobs: the range the modulation can reach, in the first source's colour
function paintMods(g, pi) {
  if (!g) return; const S = synOf(pi); if (!S) return;
  g.querySelectorAll('[data-syn]').forEach(el => { const id = el.dataset.syn, rs = (S.mods || []).filter(m => m.d === id), svg = el.querySelector('svg');
    el.classList.toggle('modded', rs.length > 0); el.classList.toggle('maptgt', !!(UI.map && UI.map.target === id));
    const old = el.querySelector('.km'); if (old) old.remove(); if (!rs.length || !svg || !el.classList.contains('knob')) return;
    const p = TFSYN_ID[id], base = tfSynNorm(p, S.p[id] ?? p.d), pos = rs.reduce((a, m) => a + Math.max(0, m.a), 0), neg = rs.reduce((a, m) => a + Math.min(0, m.a), 0);
    const lo = clamp(base + neg, 0, 1), hi = clamp(base + pos, 0, 1), c = document.createElementNS('http://www.w3.org/2000/svg', 'circle');
    c.setAttribute('class', 'km'); c.setAttribute('cx', 24); c.setAttribute('cy', 24); c.setAttribute('r', 23); c.setAttribute('pathLength', 100); c.setAttribute('transform', 'rotate(135 24 24)');
    c.style.stroke = SRC_COL(rs[0].s); c.style.strokeDasharray = `${Math.max(.6, (hi - lo) * 75)} 100`; c.style.strokeDashoffset = String(-lo * 75); svg.prepend(c); });
}

/* ----- Follow: this pad plays the notes of the pads you pick (of notes that start together, the lowest) ----- */
function openFollow(pi) {
  const pad = P.pads[pi]; let bank = Math.floor(((pad.follow || [])[0] ?? pi) / 16);
  openSheet('Follow · ' + padLabel(pi), card => { const top = h('div', 'row'), grid = h('div', 'tgrid'); grid.style.marginTop = '10px';
    const draw = () => { const f = pad.follow = pad.follow || []; top.innerHTML = ''; top.append(seg(['A', 'B', 'C', 'D'], bank, i => { bank = i; draw(); }), btn('Off', () => { pushUndo('pad:' + pi); pad.follow = []; syncPad(pi); markDirty(); draw(); }, 'key sm' + (f.length ? '' : ' on'))); grid.innerHTML = '';
      for (const i of padOrder(16)) { const q = bank * 16 + i, p = P.pads[q], b = btn(esc(p.name || padLabel(q)), () => { pushUndo('pad:' + pi); const k = f.indexOf(q); if (k >= 0) f.splice(k, 1); else if (f.length < 16) f.push(q); syncPad(pi); markDirty(); draw(); }, f.includes(q) ? 'on' : '');
        if (q === pi) b.disabled = true; grid.append(b); } if (grid.isConnected) fitFonts(grid); };
    draw(); card.append(top, grid); }, () => renderView());
}

