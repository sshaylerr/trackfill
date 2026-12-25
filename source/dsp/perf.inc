/* ================= the bank of effects you play (2026-12-25) =================
   Sixteen effects on the whole mix, each one on for as long as its pad is held or a note of it lasts. They sit on the master's input, ahead of its
   own effects, always in this order: the ones that play the mix again (stutters, reverse, half speed, tape stop), gate and cut, crush, the filters,
   phaser, echo, wash, riser. Nothing is set aside or run until the bank is first used (tf_pfx_arm), and with every pad up the mix goes through
   untouched, bit for bit. The metronome and previews go round the outside.
   The ones that play the mix again read a ring of its last seconds. A slice runs from one line of the song's grid to the next, so a press that
   comes a little late still repeats from the line, with its hit whole, and one that comes just ahead of a line waits for it. Where one repeat meets
   the next they are blended ahead of the line and never across it: the first sample of a hit is always at full level.
   Knobs come in plain units (beats, Hz, 0 to 1); js/model.js has the table. */
enum { PFN = 16, PFLEN = 524288, PFHL = 147456, PFPRE = 256 };   // the ring (10.9 s at 48 kHz), a held slice (3 s), and what is kept from just before it
enum { PF_S8, PF_S16, PF_S32, PF_REV, PF_GATE, PF_HALF, PF_TAPE, PF_CUT, PF_LP, PF_HP, PF_BAND, PF_PHAS, PF_CRUSH, PF_ECHO, PF_WASH, PF_RISE };
typedef long long i64;
struct PfV {
  i32 on, seq, rep, h, st;        // its pad is down; the order they went down in (the last one replays); a stutter: 0 its slice is still passing, 1 it repeats; which copy it reads; the tape: 1 slowing, 2 stopped, 3 running up
  i64 a, a2, t0, nx, off;         // where its slice starts, and the one before; where this round began and the next one does; when it was let go. All in samples since the ring began
  double nd, rp; float sp, b, g, u; f2 z1, z2;   // the next round's exact time; the tape: where it is read and how fast; its length in beats; how much of it is in the mix; how far it has moved (filters, fades); its filter
};
struct PfEv { i32 k, on, off; };
static PfV pfV[PFN], pfO[PFN];    // the sixteen, and the last press of one that was pressed again, on its way out
static float pfP[PFN][4], pfQ[PFN][4], pfDry = 1.f;   // the knobs, and where they have eased to
static float *pfB[2] = { 0, 0 }, *pfH[2][2] = { { 0, 0 }, { 0, 0 } }; static i32 pfHn[2], pfHi = 0;
static i64 pfW = PFLEN, pfB0 = PFLEN; static i32 pfSeqN = 0, pfBusy = 0, pfNE = 0; static PfEv pfE[32];   // pfW: the next sample to be written; pfB0: the first there is
static Fx pfF[4]; static u32 pfZz[4];   // phaser, crush, echo and wash: the app's own effects, and how long each has been silent
static float pfYL[MAXN], pfYR[MAXN]; static f2 pfY[MAXN];
static SvP pfSv[3][2][2], pfNz[2]; static u32 pfRnd = 0x2545F491u;
static inline i32 pfReplays(i32 k) { return k <= PF_REV || k == PF_HALF || k == PF_TAPE; }

static i32 pfMake(Fx* f, i32 type, i32 mode, i32 gen) { zero(f, sizeof(*f)); f->type = type; f->mode = mode; f->gen = gen; f->on = 1; f->key = -1; f->fresh = f->fresh2 = 1; f->stBytes = fxStateBytes(type, mode, gen); f->st = tf_malloc(f->stBytes); if (!f->st) return 0; fxReset(f); return 1; }
static void pfClear() {
  zero(pfV, sizeof(pfV)); zero(pfO, sizeof(pfO)); zero(pfSv, sizeof(pfSv)); zero(pfNz, sizeof(pfNz)); pfDry = 1.f; pfBusy = pfNE = pfSeqN = 0; if (!pfArm) return;
  pfB0 = pfW; for (i32 k = 0; k < 4; k++) { fxReset(&pfF[k]); pfF[k].fresh = pfF[k].fresh2 = 1; pfZz[k] = 0; } }
// the first time the bank is shown, or a song that plays it is loaded: from here on the ring records the mix
EX i32 tf_pfx_arm() {
  if (pfArm) return 1; if (!rdOk) rdInit(); i32 ok = 1;
  for (i32 c = 0; c < 2; c++) { if (!pfB[c]) pfB[c] = (float*)tf_malloc(PFLEN * 4); ok &= pfB[c] != 0; for (i32 h = 0; h < 2; h++) { if (!pfH[h][c]) pfH[h][c] = (float*)tf_malloc((PFHL + PFPRE) * 4); ok &= pfH[h][c] != 0; } }
  static const i32 F[4][2] = { { FX_PHASER, 0 }, { FX_CRUSH, 0 }, { FX_DELAY, 1 }, { FX_REVERB, 1 } }; for (i32 k = 0; k < 4 && ok; k++) if (!pfF[k].st) ok = pfMake(&pfF[k], F[k][0], F[k][1], 2);
  if (!ok) return 0; pfArm = 1; pfClear(); for (i32 k = 0; k < PFN; k++) cpy(pfQ[k], pfP[k], 4); return 1; }
EX void tf_pfx_set(i32 k, i32 i, float v) { if (k >= 0 && k < PFN && i >= 0 && i < 4) { pfP[k][i] = sane(v, 0.f, 24000.f, 0.f); if (!pfBusy) pfQ[k][i] = pfP[k][i]; } }
EX void tf_pfx(i32 k, i32 on, i32 off) { if (!pfArm || k < 0 || k >= PFN || pfNE >= 32) return; pfE[pfNE++] = { k, on ? 1 : 0, off < 0 ? 0 : off }; }
EX void tf_pfx_reset() { pfClear(); }
EX i32 tf_pfx_on() { i32 m = 0; for (i32 k = 0; k < PFN; k++) m |= pfV[k].on << k; return m; }

static inline f2 pfAt(i64 i) { if (i < pfB0) return f2s(0.f); const u32 j = (u32)i & (PFLEN - 1); return (f2){ pfB[0][j], pfB[1][j] }; }
static f2 pfRead(double p) {   // the mix between two of its samples
  if (p < (double)pfB0 + 8.0) return f2s(0.f); const RdBank* B = rdB; const i64 i1 = (i64)p; const float x = (float)(p - (double)i1) * B->P; const i32 q = (i32)x, T = B->T; const float *c = B->c + q * 2 * T; const f4 t = f4s(x - q);
  const u32 a = (u32)(i1 - T / 2 + 1) & (PFLEN - 1); const float *l = pfB[0] + a, *r = pfB[1] + a; float w[2][16];
  if (a + T > PFLEN) { for (i32 k = 0; k < T; k++) { w[0][k] = pfB[0][(a + k) & (PFLEN - 1)]; w[1][k] = pfB[1][(a + k) & (PFLEN - 1)]; } l = w[0]; r = w[1]; }
  f4 sl = f4s(0.f), sr = sl; for (i32 k = 0; k < T; k += 4) { const f4 h = ld4(c + k) + ld4(c + T + k) * t; sl += h * ld4(l + k); sr += h * ld4(r + k); } return (f2){ sum4(sl), sum4(sr) }; }
static inline double pfSpb() { return 60.0 * SR / BPM; }
// how long a round of effect k is, in beats: halved until it fits what is kept (slow songs, high rates)
static float pfBeats(i32 k) { float b = maxf(pfP[k][0], 0.01f); const double top = k <= PF_S32 ? PFHL - 1024.0 : k == PF_REV ? PFLEN * 0.5 - 2048.0 : PFLEN - 4096.0; while (b * pfSpb() > top) b *= 0.5f; return b; }
// sample i of this block on a grid of b beats: samples since the last line, and until the next. A stopped song has no lines: the press is one
static void pfGrid(i32 i, float b, double* since, double* until) { const double S = b * pfSpb(); if (!gPlay) { *since = 0; *until = S; return; } double x = beatAt(i) / b; x -= floor_dd(x); *since = x * S; *until = (1.0 - x) * S; }
static inline void pfNext(PfV* v, double t) { v->nd = t; v->nx = (i64)t; if ((double)v->nx < t) v->nx++; }
// a stutter's slice, copied out of the ring (which goes on recording) with the moment before it. e: the last sample written
static void pfGrab(PfV* v, i64 len, i64 e) {
  if (v->a - PFPRE < e - PFLEN + 1) return; if (len > PFHL) len = PFHL; if (len > e + 1 - v->a) len = e + 1 - v->a; if (len < 1) return; const i32 h = pfHi ^= 1;
  for (i32 k = 0; k <= PF_S32; k++) { if (pfO[k].g > 0.f && pfO[k].rep && pfO[k].h == h) pfO[k].g = 0.f; if (&pfV[k] != v && !pfV[k].on && pfV[k].g > 0.f && pfV[k].rep && pfV[k].h == h) pfV[k].g = 0.f; }   // a tail still reading the copy this one replaces
  const i64 none = pfB0 - (v->a - PFPRE); for (i32 c = 0; c < 2; c++) { u32 r = (u32)(v->a - PFPRE) & (PFLEN - 1); i32 n = (i32)len + PFPRE; float* o = pfH[h][c]; while (n > 0) { const i32 m = n < (i32)(PFLEN - r) ? n : (i32)(PFLEN - r); __builtin_memcpy(o, pfB[c] + r, m * 4); o += m; n -= m; r = 0; } if (none > 0) zero(pfH[h][c], (none < len + PFPRE ? none : len + PFPRE) * 4); }
  v->h = h; pfHn[h] = (i32)len; }

static void pfPress(i32 k, i32 i, i64 e) {
  PfV* v = &pfV[k]; const i64 T = pfW + i; double s, u;
  if (pfReplays(k)) {
    if (v->g > 0.001f) { pfO[k] = *v; pfO[k].on = 0; } v->g = 0.f; v->z1 = v->z2 = f2s(0.f); v->a2 = 0;
    if (k == PF_TAPE) { v->st = 1; v->rp = (double)T - 9.0; v->sp = 1.f; v->t0 = T; }
    else { const float b = v->b = pfBeats(k); pfGrid(i, b, &s, &u); const double S = s + u;
      if (k <= PF_S32) {
        // one stutter straight after another, or on top of it, keeps the hit that is being held: 1/8, 1/16, 1/32 roll the same one
        PfV* w = 0; for (i32 j = 0; j <= PF_S32; j++) if (j != k && pfV[j].rep && (pfV[j].on || (pfV[j].off && T - pfV[j].off < (i64)(0.03f * SR))) && (!w || pfV[j].seq > w->seq)) w = &pfV[j];
        if (w) { v->a = w->a; v->h = w->h; v->rep = 1; v->t0 = T - (gPlay ? (i64)s : 0); pfNext(v, T + u); if (S > pfHn[v->h] + 64) pfGrab(v, (i64)S + 1, e); }
        else { v->rep = 0; const i32 early = gPlay && u < 0.35 * S && u < 0.07 * SR; v->a = gPlay ? (i64)(T + (early ? u : -s) + 0.5) : T; pfNext(v, early ? T + u + S : T + u); } }
      else { v->a = v->t0 = T; pfNext(v, gPlay && u < 0.35 * S ? T + u + S : T + u); } } }
  else if (k == PF_GATE || k == PF_RISE) v->t0 = T;
  v->on = 1; v->off = 0; v->seq = ++pfSeqN; }
static void pfLift(i32 k, i32 i) { PfV* v = &pfV[k]; if (!v->on) return; v->on = 0; v->off = pfW + i;
  if (k == PF_TAPE) { if (pfP[k][3] > 0.f) { if (v->st == 2) { v->rp = (double)(pfW + i) - 9.0; v->sp = 0.f; } v->st = 3; } } }

// one of the replaying effects by itself, n samples from i0 on
static NOINL void pfPlay(i32 k, PfV* v, i32 i0, i32 n, i64 e) {
  if (k <= PF_S32) { const i32 X = (i32)(0.0025f * SR); const float b = v->on ? pfBeats(k) : v->b;
    if (b != v->b) { double s, u; v->b = b; pfGrid(i0, b, &s, &u); const i64 T = pfW + i0; const double S = s + u;   // its rate knob, turned while it holds
      if (!v->rep) pfNext(v, maxd((double)v->a + S, (double)T)); else { pfNext(v, gPlay ? T + u : maxd((double)v->t0 + S, (double)T)); if (S > pfHn[v->h] + 64) pfGrab(v, (i64)S + 1, e); } }
    for (i32 i = 0; i < n; i++) { const i64 T = pfW + i0 + i;
      if (T >= v->nx) { double s, u; pfGrid(i0 + i, b, &s, &u); const double S = s + u; if (!v->rep) { pfGrab(v, v->nx - v->a, e); v->rep = 1; } v->t0 = T; pfNext(v, gPlay ? T + (u < 0.25 * S ? u + S : u) : v->nd + S); if (v->nx <= T) pfNext(v, T + S); }
      const float *hl = pfH[v->h][0] + PFPRE, *hr = pfH[v->h][1] + PFPRE; f2 y; if (!v->rep) y = pfAt(T); else { const i64 p = T - v->t0; y = p < pfHn[v->h] ? (f2){ hl[p], hr[p] } : f2s(0.f); }
      const i64 d = v->nx - T; if (d <= X && v->nx - (v->rep ? v->t0 : v->a) > 2 * X) { const f2 q = v->rep ? (f2){ hl[-d], hr[-d] } : pfAt(v->a - d); y += (q - y) * f2s(1.f - (float)d / (float)(X + 1)); }
      pfY[i] = y; } }
  else if (k == PF_REV || k == PF_HALF) { const i32 X = (i32)((k == PF_REV ? 0.004f : 0.0015f) * SR); const float b = v->on ? pfBeats(k) : v->b; if (b != v->b) { double s, u; v->b = b; pfGrid(i0, b, &s, &u); pfNext(v, pfW + i0 + u); }
    auto at = [&](i64 a, i64 T) { return k == PF_REV ? pfAt(a - 1 - (T - a)) : pfRead((double)a - 9.0 + (double)(T - a) * 0.5); };
    for (i32 i = 0; i < n; i++) { const i64 T = pfW + i0 + i;
      if (T >= v->nx) { double s, u; pfGrid(i0 + i, b, &s, &u); const double S = s + u; v->a2 = v->a; v->a = v->t0 = T; pfNext(v, gPlay ? T + (u < 0.25 * S ? u + S : u) : v->nd + S); if (v->nx <= T) pfNext(v, T + S); }
      f2 y = at(v->a, T); const i64 d = T - v->a; if (v->a2 && d < X) { const f2 o = at(v->a2, T); y = o + (y - o) * f2s(((float)d + 0.5f) / X); } pfY[i] = y; } }
  else {   // the tape: down to a stop, and back up when it is let go
    const float Ts = maxf(pfP[k][0] * (float)pfSpb(), 64.f), c = fexp((pfP[k][1] - 0.5f) * 2.f * 0.693147181f * 1.3f), up = 1.f / maxf(pfP[k][3] * (float)pfSpb(), 64.f);
    for (i32 i = 0; i < n; i++) { const i64 T = pfW + i0 + i;
      if (v->st == 1) { const float q = (float)(T - v->t0) / Ts; if (q >= 1.f) { v->st = 2; v->sp = 0.f; } else v->sp = c == 1.f ? 1.f - q : fexp(c * flog(1.f - q)); }
      else if (v->st == 3) { v->sp += up; if (v->sp >= 1.f) { v->sp = 1.f; v->st = 0; } }
      if (v->st == 2) { pfY[i] = f2s(0.f); continue; }
      v->rp = maxd(v->rp, (double)(T - PFLEN + 2048)); v->rp = mind(v->rp, (double)T - 9.0); pfY[i] = pfRead(v->rp) * f2s(minf(1.f, v->sp * 8.f)); v->rp += v->sp; } }
  if (k != PF_TAPE && pfQ[k][1] < 19500.f) { float a1, a2, a3, q; svf_coef(pfQ[k][1], 0.8f, &a1, &a2, &a3, &q); SvP z = { v->z1, v->z2 }; for (i32 i = 0; i < n; i++) { f2 lp, bp; svfP(z, pfY[i], a1, a2, a3, lp, bp); pfY[i] = lp; } v->z1 = z.c1; v->z2 = z.c2; } else v->z1 = v->z2 = f2s(0.f);
}
static inline float pfSlew(float g, float t, float st) { return g < t ? minf(t, g + st) : maxf(t, g - st); }
// how fast something let go dies away: down 60 dB over its tail (0: gone in 4 ms)
static inline float pfFall(float beats) { return beats > 0.f ? fexp(-6.9078f / (beats * (float)pfSpb())) : 0.f; }
// low-pass, high-pass, band: four poles each way, opening and closing by octaves
static NOINL void pfFilter(i32 k, float* L, float* R, i32 i0, i32 n) {
  PfV* v = &pfV[k]; SvP(*Z)[2] = pfSv[k - PF_LP]; const float hz = pfQ[k][0], rs = pfQ[k][1], lfo = pfP[k][2], q2 = 1.3066f * fexp(rs * 1.6f), wd = 1.2f - rs * 0.8f, lvl = 1.f / (1.f + rs * 0.5f), st = 1.f / (0.004f * SR), up = 1.f / (0.03f * SR), dn = 1.f / maxf(0.03f * SR, pfP[k][3] * (float)pfSpb());
  for (i32 j = 0; j < n; j += 8) { const i32 m = n - j < 8 ? n - j : 8; v->u = v->on ? minf(1.f, v->u + up * m) : maxf(0.f, v->u - dn * m); const float u = v->u;
    const double ph = lfo > 0.f ? beatAt(i0 + j) / lfo : 0.0, mv = lfo > 0.f ? 1.2f * fsin(6.28318531f * (float)(ph - floor_dd(ph))) : 0.f;
    const float ct = flog(hz) + (float)mv * 0.693147181f, lt = 9.90348755f, ht = 2.77258872f, lf = fexp(lt + (minf(lt, ct + (k == PF_BAND ? wd * 0.693147181f : 0.f)) - lt) * u), hf = fexp(ht + (maxf(ht, ct - (k == PF_BAND ? wd * 0.693147181f : 0.f)) - ht) * u);
    float a[4][4]; if (k != PF_HP) { svf_coef(lf, 0.5412f, a[0], a[0] + 1, a[0] + 2, a[0] + 3); svf_coef(lf, 1.3066f + (q2 - 1.3066f) * u, a[1], a[1] + 1, a[1] + 2, a[1] + 3); }
    if (k != PF_LP) { svf_coef(hf, 0.5412f, a[2], a[2] + 1, a[2] + 2, a[2] + 3); svf_coef(hf, 1.3066f + (q2 - 1.3066f) * u, a[3], a[3] + 1, a[3] + 2, a[3] + 3); }
    const float og = 1.f + (lvl - 1.f) * u, gt = u > 0.f ? 1.f : 0.f;
    for (i32 i = j; i < j + m; i++) { const f2 x = { L[i], R[i] }; f2 y = x, lp, bp;
      if (k != PF_HP) for (i32 q = 0; q < 2; q++) { svfP(Z[0][q], y, a[q][0], a[q][1], a[q][2], lp, bp); y = lp; }
      if (k != PF_LP) for (i32 q = 2; q < 4; q++) { svfP(Z[1][q - 2], y, a[q][0], a[q][1], a[q][2], lp, bp); y = y - f2s(a[q][3]) * bp - lp; }
      v->g = pfSlew(v->g, gt, st); y = x + (y * f2s(og) - x) * f2s(v->g); L[i] = y[0]; R[i] = y[1]; } }
  if (!v->on && v->g <= 0.f) zero(Z, sizeof(pfSv[0])); }
// one of the app's own effects on a copy, all wet
static void pfWet(i32 q, i32 n) { fx_run(MASTER, &pfF[q], pfYL, pfYR, n); }

static NOINL void pfSeg(float* L, float* R, i32 i0, i32 n, i64 e) {
  const float st = 1.f / (0.004f * SR); const double spb = pfSpb(); L += i0; R += i0;
  { i32 top = -1, q = 0, any = pfDry < 1.f; for (i32 k = 0; k <= PF_TAPE; k++) if (pfReplays(k)) { const PfV* v = &pfV[k]; any |= v->on || v->g > 0.f || pfO[k].g > 0.f || v->st == 3; if ((v->on || (k == PF_TAPE && v->st == 3)) && v->seq > q) { q = v->seq; top = k; } }
    if (any) { const float dt = top >= 0 ? 1.f - pfQ[top][2] : 1.f; for (i32 i = 0; i < n; i++) { pfDry = pfSlew(pfDry, dt, st); L[i] *= pfDry; R[i] *= pfDry; }
      for (i32 k = 0; k <= PF_TAPE; k++) if (pfReplays(k)) for (i32 w = 0; w < 2; w++) { PfV* v = w ? &pfO[k] : &pfV[k]; const i32 held = !w && (v->on || (k == PF_TAPE && v->st == 3)); if (!held && v->g <= 0.f) continue;
        pfPlay(k, v, i0, n, e); const float gt = held && k == top ? pfQ[k][2] : 0.f, fall = held || w || k == PF_TAPE ? 0.f : pfFall(pfP[k][3]); float g = v->g;
        for (i32 i = 0; i < n; i++) { if (fall > 0.f) { g *= fall; if (g < 1e-4f) g = 0.f; } else g = pfSlew(g, gt, st); L[i] += pfY[i][0] * g; R[i] += pfY[i][1] * g; } v->g = g; if (g <= 0.f && !held && !w && k == PF_TAPE) v->st = 0; } } }
  { PfV* v = &pfV[PF_GATE]; if (v->on || v->g > 0.f) { const float b = maxf(pfP[PF_GATE][0], 0.01f), ln = clampf(pfQ[PF_GATE][1], 0.02f, 1.f), fade = pfQ[PF_GATE][2], dep = pfQ[PF_GATE][3], S = b * (float)spb, E = minf(0.0015f * SR, S * 0.2f);
      for (i32 i = 0; i < n; i++) { double x = gPlay ? beatAt(i0 + i) / b : (double)(pfW + i0 + i - v->t0) / S; const float ph = (float)(x - floor_dd(x)); float o = 0.f;
        if (ph < ln) { o = 1.f - fade * ph / ln; o *= o; } else o = maxf(0.f, 1.f - (ph - ln) * S / E) * (1.f - fade) * (1.f - fade); if (ln >= 0.999f && fade <= 0.f) o = 1.f; o = maxf(o, 1.f - (1.f - ph) * S / E);   // open again just ahead of the line, so a hit on it is whole
        v->g = pfSlew(v->g, v->on ? 1.f : 0.f, st); const float m = 1.f - v->g * dep * (1.f - o); L[i] *= m; R[i] *= m; } } }
  { PfV* v = &pfV[PF_CUT]; if (v->on || v->u > 0.f) { const float dn = 1.f / maxf(0.003f * SR, pfP[PF_CUT][0] * (float)spb), up = 1.f / maxf(0.003f * SR, pfP[PF_CUT][3] * (float)spb), dep = pfQ[PF_CUT][1], low = pfQ[PF_CUT][2]; float a1, a2, a3, q; svf_coef(140.f, 0.7071f, &a1, &a2, &a3, &q); SvP z = { v->z1, v->z2 };
      for (i32 i = 0; i < n; i++) { v->u = v->on ? minf(1.f, v->u + dn) : maxf(0.f, v->u - up); const float o = 1.f - v->u, m = 1.f - dep * (1.f - o * o); const f2 x = { L[i], R[i] }; f2 lp, bp; svfP(z, x, a1, a2, a3, lp, bp); const f2 y = x * f2s(m) + lp * f2s((1.f - m) * low); L[i] = y[0]; R[i] = y[1]; }
      v->z1 = z.c1; v->z2 = z.c2; if (!v->on && v->u <= 0.f) v->z1 = v->z2 = f2s(0.f); } }
  { PfV* v = &pfV[PF_CRUSH]; if (v->on || v->g > 0.f) { Fx* f = &pfF[1]; f->p[0] = clampf((16.f - pfP[PF_CRUSH][1]) / 14.f, 0.f, 1.f); f->p[1] = clampf(flog(maxf(1.f, SR / maxf(pfP[PF_CRUSH][0], 200.f))) / 3.91202301f, 0.f, 1.f); f->p[2] = 1.f; cpy(pfYL, L, n); cpy(pfYR, R, n); pfWet(1, n);
      const float fall = v->on ? 0.f : pfFall(pfP[PF_CRUSH][3]), dep = pfQ[PF_CRUSH][2]; for (i32 i = 0; i < n; i++) { if (fall > 0.f) { v->g *= fall; if (v->g < 1e-4f) v->g = 0.f; } else v->g = pfSlew(v->g, v->on ? 1.f : 0.f, st); const float w = v->g * dep; L[i] += (pfYL[i] - L[i]) * w; R[i] += (pfYR[i] - R[i]) * w; } } }
  for (i32 k = PF_LP; k <= PF_BAND; k++) if (pfV[k].on || pfV[k].g > 0.f || pfV[k].u > 0.f) pfFilter(k, L, R, i0, n);
  { PfV* v = &pfV[PF_PHAS]; if (v->on || v->g > 0.f) { Fx* f = &pfF[0]; const float hz = 1.f / (maxf(pfP[PF_PHAS][0], 0.05f) * 60.f / BPM); f->p[0] = clampf(flog(hz / 0.03f) / 5.11599581f, 0.f, 1.f); f->p[1] = 0.85f; f->p[2] = pfP[PF_PHAS][1]; f->p[3] = 1.f; f->p[4] = 0.5f; cpy(pfYL, L, n); cpy(pfYR, R, n); pfWet(0, n);
      const float fall = v->on ? 0.f : pfFall(pfP[PF_PHAS][3]), dep = pfQ[PF_PHAS][2]; for (i32 i = 0; i < n; i++) { if (fall > 0.f) { v->g *= fall; if (v->g < 1e-4f) v->g = 0.f; } else v->g = pfSlew(v->g, v->on ? 1.f : 0.f, st); const float w = v->g * dep; L[i] += (pfYL[i] - L[i]) * w; R[i] += (pfYR[i] - R[i]) * w; } } }
  for (i32 k = PF_ECHO; k <= PF_WASH; k++) { PfV* v = &pfV[k]; const i32 q = k == PF_ECHO ? 2 : 3; if (!v->on && v->g <= 0.f && !pfZz[q]) continue; Fx* f = &pfF[q];   // fed while its pad is down; what is in it rings out by itself. pfZz: samples left to run once it has gone quiet
    if (k == PF_ECHO) { const float ms = clampf(pfP[k][0] * 60000.f / BPM, 1.f, 2000.f), hc = pfP[k][2], x = clampf(flog(maxf(hc, 1000.f) / 1000.f) / 2.99573227f, 0.f, 1.f); f->p[0] = 0.f; f->p[2] = flog(ms) / 7.60090246f; f->p[3] = pfP[k][1]; f->p[4] = 1.f; f->p[5] = 0.f; f->p[6] = clampf(flog((30.f + 370.f * (1.f - x)) / 20.f) / 4.60517019f, 0.f, 1.f); f->p[7] = x; f->p[8] = 0.15f; f->p[9] = 0.1f; f->p[10] = 0.1f; f->p[11] = 0.f; }
    else { const float x = clampf(flog(maxf(pfP[k][1], 1000.f) / 1000.f) / 2.99573227f, 0.f, 1.f); f->p[0] = 1.f; f->p[1] = 0.03f; f->p[2] = pfP[k][3]; f->p[3] = x; f->p[4] = 0.8f; f->p[5] = pfP[k][0]; f->p[6] = 0.6f; f->p[7] = 0.45f; f->p[8] = 0.5f; f->p[9] = 0.55f; f->p[10] = 0.5f; f->p[11] = 0.35f; }
    const float dep = pfQ[k][k == PF_ECHO ? 3 : 2], wet = k == PF_ECHO ? dep : dep * 1.6f; float g = v->g; for (i32 i = 0; i < n; i++) { g = pfSlew(g, v->on ? 1.f : 0.f, st); pfYL[i] = L[i] * g; pfYR[i] = R[i] * g; if (k == PF_WASH) { const float m = 1.f - 0.85f * dep * g; L[i] *= m; R[i] *= m; } } v->g = g;
    pfWet(q, n); float pk = 0.f; for (i32 i = 0; i < n; i++) { pk = maxf(pk, maxf(fabsf_(pfYL[i]), fabsf_(pfYR[i]))); L[i] += pfYL[i] * wet; R[i] += pfYR[i] * wet; }
    if (v->on || pk > 2e-6f) pfZz[q] = (u32)(k == PF_ECHO ? DLEN + 0.1f * SR : 0.6f * SR); else pfZz[q] = pfZz[q] > (u32)n ? pfZz[q] - n : 0; }
  { PfV* v = &pfV[PF_RISE]; if (v->on || v->g > 0.f || v->u > 1e-5f) {   // noise that climbs while the lows of the mix drain away under it
      const float T = maxf(pfP[PF_RISE][0] * (float)spb, 64.f), tone = pfQ[PF_RISE][1], dep = pfQ[PF_RISE][2], fall = v->on ? 0.f : pfP[PF_RISE][3] > 0.f ? pfFall(pfP[PF_RISE][3]) : fexp(-1.f / (0.004f * SR)); const i32 hiss = stemSrc < 0 || stemSrc == MASTER; SvP hz = { v->z1, v->z2 };
      for (i32 j = 0; j < n; j += 8) { const i32 m = n - j < 8 ? n - j : 8; const float p = minf(1.f, (float)((v->on ? pfW + i0 + j : v->off) - v->t0) / T), fc = expmap(p, 120.f + 280.f * tone, 3000.f + 10000.f * tone); float a1, a2, a3, k, b1, b2, b3, q; svf_coef(fc, 1.4f, &a1, &a2, &a3, &k); svf_coef(20.f * fexp(p * dep * 2.77258872f), 0.7071f, &b1, &b2, &b3, &q);
        const float lv = p * sqrtf_(p) * dep; for (i32 i = j; i < j + m; i++) { if (v->on) v->u += (lv - v->u) * 0.002f; else v->u *= fall; v->g = pfSlew(v->g, v->on ? 1.f : 0.f, st); f2 w; for (i32 c = 0; c < 2; c++) { pfRnd ^= pfRnd << 13; pfRnd ^= pfRnd >> 17; pfRnd ^= pfRnd << 5; w[c] = (float)(pfRnd & 0xffffff) / 8388608.f - 1.f; }
          const f2 x = { L[i], R[i] }; f2 lp, bp; svfP(hz, x, b1, b2, b3, lp, bp); f2 y = x + ((x - f2s(q) * bp - lp) - x) * f2s(v->g); svfP(pfNz[0], w, a1, a2, a3, lp, bp); svfP(pfNz[1], bp, a1, a2, a3, lp, bp); if (hiss) y += bp * f2s(v->u * 0.9f); L[i] = y[0]; R[i] = y[1]; } }
      v->z1 = hz.c1; v->z2 = hz.c2; if (!v->on && v->g <= 0.f && v->u < 1e-5f) { v->u = 0.f; v->z1 = v->z2 = f2s(0.f); zero(pfNz, sizeof(pfNz)); } } }
}
static NOINL void pfRun(i32 n) {
  float *L = inL[MASTER], *R = inR[MASTER]; const i64 e = pfW + n - 1;
  { const u32 r = (u32)pfW & (PFLEN - 1); const i32 m = n < (i32)(PFLEN - r) ? n : (i32)(PFLEN - r); for (i32 c = 0; c < 2; c++) { const float* x = c ? R : L; cpy(pfB[c] + r, x, m); if (m < n) cpy(pfB[c], x + m, n - m); } }
  if (pfNE || pfBusy) { dIn[MASTER] = 1; for (i32 k = 0; k < PFN; k++) for (i32 i = 0; i < 4; i++) pfQ[k][i] += (pfP[k][i] - pfQ[k][i]) * 0.35f; i32 at = 0, j = 0;
    while (at < n) { while (j < pfNE && (pfE[j].off <= at || at == n - 1)) { if (pfE[j].on) pfPress(pfE[j].k, at, e); else pfLift(pfE[j].k, at); j++; } i32 to = j < pfNE && pfE[j].off < n ? pfE[j].off : n; if (j < pfNE && to == n && pfE[j].off >= n) to = at < n - 1 ? n - 1 : n; pfSeg(L, R, at, to - at, e); at = to; }
    pfNE = 0; i32 busy = pfDry < 1.f || pfZz[2] || pfZz[3]; for (i32 k = 0; k < PFN; k++) busy |= pfV[k].on || pfV[k].g > 0.f || pfV[k].u > 0.f || pfO[k].g > 0.f || (k == PF_TAPE && pfV[k].st == 3); pfBusy = busy; }
  pfW += n; if (pfXd) { addTo(L, pfXL, n); addTo(R, pfXR, n); zero(pfXL, sizeof(pfXL)); zero(pfXR, sizeof(pfXR)); pfXd = 0; dIn[MASTER] = 1; }
}
