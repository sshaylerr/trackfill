/* ================= effect modes (second generation) =================
   Included into engine.cpp after the original effects. Mode 0 of every original effect is its original algorithm, untouched,
   so saved projects sound the same. Every mode reads its own parameter layout (all 0..1, mapped here; model.js holds the
   names, ranges and display formats, and must match). First-pass models built from how the originals are known to behave;
   they get tuned against measured captures later. */

static inline float fsat(float x) { if (x > 3.f) return 1.f; if (x < -3.f) return -1.f; float x2 = x * x; return x * (27.f + x2) / (27.f + 9.f * x2); }   // cheap tanh
INL f4 fsat(f4 x) { x = clampf(x, -3.f, 3.f); const f4 x2 = x * x; return x * (f4s(27.f) + x2) / (f4s(27.f) + f4s(9.f) * x2); }   // four at a time: at 3 the curve itself is exactly 1
static const auto FSAT = [](auto x) { return fsat(x); }; static const auto FSATI = [](auto x) { return fsatI(x); };
static inline float frnd(u32* s) { u32 x = *s ? *s : 0x9e3779b9u; x ^= x << 13; x ^= x >> 17; x ^= x << 5; *s = x; return (float)x * 4.6566129e-10f - 1.f; }
static inline float op1(float* z, float x, float a) { *z += (x - *z) * a; return *z; }   // one-pole low-pass, a = onepole(hz)

/* ---------- small biquad (direct form I, per channel) for the newer effects ---------- */
struct BQ2 { float b0, b1, b2, a1, a2, x1[2], x2[2], y1[2], y2[2]; };
static void bq2Set(BQ2* q, i32 type, float f, float Q, float gdb) { BQ t; t.on = 1; bq_set(&t, type, f, Q, gdb); q->b0 = t.b0; q->b1 = t.b1; q->b2 = t.b2; q->a1 = t.a1; q->a2 = t.a2; }
static inline float bq2(BQ2* q, i32 c, float x) { float y = q->b0 * x + q->b1 * q->x1[c] + q->b2 * q->x2[c] - q->a1 * q->y1[c] - q->a2 * q->y2[c]; q->x2[c] = q->x1[c]; q->x1[c] = x; q->y2[c] = q->y1[c]; q->y1[c] = y; return y; }

// both sides at once, its numbers and its memory in locals
struct BqP { f2 b0, b1, b2, a1, a2, x1, x2, y1, y2; };
INL BqP bqLoad(const BQ2* q) { return { f2s(q->b0), f2s(q->b1), f2s(q->b2), f2s(q->a1), f2s(q->a2), ld2(q->x1), ld2(q->x2), ld2(q->y1), ld2(q->y2) }; }
INL void bqSave(BQ2* q, const BqP& z) { st2(q->x1, z.x1); st2(q->x2, z.x2); st2(q->y1, z.y1); st2(q->y2, z.y2); }
INL f2 bqP(BqP& z, f2 x) { const f2 y = z.b0 * x + z.b1 * z.x1 + z.b2 * z.x2 - z.a1 * z.y1 - z.a2 * z.y2; z.x2 = z.x1; z.x1 = x; z.y2 = z.y1; z.y1 = y; return y; }
static NOINL void bq2Run1(BQ2* q, float* L, float* R, i32 n) { BqP z = bqLoad(q); for (i32 i = 0; i < n; i++) { const f2 y = bqP(z, (f2){ L[i], R[i] }); L[i] = y[0]; R[i] = y[1]; } bqSave(q, z); }
// two in a row, in step: the second works on the sample before (bqRun2 in engine.cpp)
static NOINL void bq2Run2(BQ2* p, BQ2* q, float* L, float* R, i32 n) {
  BqP a = bqLoad(p), b = bqLoad(q); f2 mid = bqP(a, (f2){ L[0], R[0] });
  f4 x1 = cat2(a.x1, b.x1), x2 = cat2(a.x2, b.x2), y1 = cat2(a.y1, b.y1), y2 = cat2(a.y2, b.y2); const f4 b0 = cat2(a.b0, b.b0), b1 = cat2(a.b1, b.b1), b2 = cat2(a.b2, b.b2), a1 = cat2(a.a1, b.a1), a2 = cat2(a.a2, b.a2);
  for (i32 i = 1; i < n; i++) { const f4 x = { L[i], R[i], mid[0], mid[1] }, y = b0 * x + b1 * x1 + b2 * x2 - a1 * y1 - a2 * y2; x2 = x1; x1 = x; y2 = y1; y1 = y; mid = lo2(y); L[i - 1] = y[2]; R[i - 1] = y[3]; }
  a.x1 = lo2(x1); a.x2 = lo2(x2); a.y1 = lo2(y1); a.y2 = lo2(y2); b.x1 = hi2(x1); b.x2 = hi2(x2); b.y1 = hi2(y1); b.y2 = hi2(y2);
  const f2 y = bqP(b, mid); L[n - 1] = y[0]; R[n - 1] = y[1]; bqSave(p, a); bqSave(q, b); }
static void bq2RunAll(BQ2** q, i32 nb, float* L, float* R, i32 n) { i32 b = 0; for (; b + 1 < nb; b += 2) bq2Run2(q[b], q[b + 1], L, R, n); if (b < nb) bq2Run1(q[b], L, R, n); }

/* ================= Compressor: Opto, FET, VCA ================= */
struct Comp2St { float env, charge, fb, z[2], hz[2]; SVF hp; float dc[2], dcy[2]; };
// gain computer with a soft knee: returns gain change in dB (<= 0)
static inline float gcomp(float ldb, float thr, float ratio, float knee) {
  float o = ldb - thr, sl = 1.f / ratio - 1.f;
  if (knee > 0.f && 2.f * fabsf_(o) <= knee) return sl * (o + knee * 0.5f) * (o + knee * 0.5f) / (2.f * knee);
  return o > 0.f ? sl * o : 0.f;
}
INL f4 gcomp4(f4 ldb, float thr, float ratio, float knee) { const f4 sl = f4s(1.f / ratio - 1.f), o = ldb - f4s(thr), zz = f4s(0.f), hard = o > zz ? sl * o : zz; if (knee <= 0.f) return hard;
  const f4 h = o + f4s(knee * 0.5f); return f4s(2.f) * abs4(o) <= f4s(knee) ? sl * h * h * f4s(1.f / (2.f * knee)) : hard; }
// Opto (an optical-cell leveller): params Peak reduction, Gain, Mode (comp/limit), Emphasis, Mix, Tube
static NOINL void fx_opto(Fx* f, float* L, float* R, i32 n) {
  Comp2St* c = (Comp2St*)f->st; float* s = f->s; float *g = lvBuf, *rl = lvL;
  const float thr = -6.f - 42.f * s[0], mk = db2lin(linmap(s[1], 0, 30)), ratio = disc(s[2], 2) ? 14.f : 3.2f, emph = s[3], mix = s[4], tube = s[5];
  const float dcA = 1.f - 6.28318531f * 10.f / SR, aA = fexp(-1.f / (0.010f * SR)), lpA = onepole(1500.f), chUp = 3.f / (1.2f * SR), chDn = 1.f / (5.f * SR);
  { f2 z = ld2(c->z); const f2 a = f2s(lpA), e = f2s(emph * 2.f); for (i32 i = 0; i < n; i++) { const f2 x = { L[i], R[i] }; z += (x - z) * a; st2(nO[0] + 2 * i, abs2(x + e * (x - z))); } st2(c->z, z); }   // emphasis: highs push the cell harder
  for (i32 i = 0; i < n; i += 4) { const f4 a = ld4(nO[0] + 2 * i), b = ld4(nO[0] + 2 * i + 4); st4(g + i, gcomp4(lin2db4(max4(SHUF(a, b, 0, 2, 4, 6), SHUF(a, b, 1, 3, 5, 7)) + f4s(1e-9f)), thr, ratio, 10.f)); }
  { float ch = c->charge; for (i32 i = 0; i < n; i++) { ch += g[i] < -3.f ? (1.f - ch) * chUp : -ch * chDn; rl[i] = ch; } c->charge = ch; }   // the cell "remembers" heavy compression
  for (i32 i = 0; i < n; i += 4) st4(rl + i, fexp4(f4s(-1.f) / ((f4s(0.06f) + f4s(1.9f) * ld4(rl + i)) * f4s(SR))));   // two-stage feel: quick at first, slower after hard work
  { float env = c->env; for (i32 i = 0; i < n; i++) { const float gr = g[i]; env = gr + (env - gr) * (gr < env ? aA : rl[i]); g[i] = env; } c->env = env; }
  { const f4 M = f4s(mk), k = f4s(1.f + 2.f * tube), ik = f4s(1.f / (1.f + 2.f * tube)), b = f4s(0.15f * tube), b0 = f4s(fsat(0.15f * tube)), t = f4s(tube);
    for (i32 i = 0; i < n; i += 4) { const f4 w = db2lin4(ld4(g + i)) * M; f4 yl = ld4(L + i) * w, yr = ld4(R + i) * w;
      if (tube > 0.001f) { yl += (fsat(yl * k + b) - b0) * ik * t - yl * t; yr += (fsat(yr * k + b) - b0) * ik * t - yr * t; }
      st4(nT[0] + i, yl); st4(nT[1] + i, yr); } }
  { f2 x1 = ld2(c->dc), y1 = ld2(c->dcy); const f2 a = f2s(dcA), m = f2s(mix);   // tube asymmetry adds a little DC: blocked on the wet part only, so Mix 0 is the dry sound exactly
    for (i32 i = 0; i < n; i++) { const f2 x = { nT[0][i], nT[1][i] }, y = x - x1 + a * y1, d = { L[i], R[i] }, o = d + (y - d) * m; x1 = x; y1 = y; L[i] = o[0]; R[i] = o[1]; } st2(c->dc, x1); st2(c->dcy, y1); }
  f->vis[0] = c->env;
}
// FET (a fast FET limiting amplifier): params Input, Output, Attack, Release, Ratio (4/8/12/20/All), Mix. Feedback detection, colour grows with gain reduction.
static NOINL void fx_fet(Fx* f, float* L, float* R, i32 n) {
  Comp2St* c = (Comp2St*)f->st; float* s = f->s;
  float in = db2lin(linmap(s[0], 0, 36)), out = db2lin(linmap(s[1], -24, 12)), atk = expmap(s[2], 0.00002f, 0.0008f), rel = expmap(s[3], 0.05f, 1.1f), mix = s[5];
  i32 r = disc(s[4], 5); const float ratios[5] = { 4.f, 8.f, 12.f, 20.f, 30.f }; float ratio = ratios[r], knee = r == 4 ? 0.f : 3.f, thr = -24.f;
  const float aA = fexp(-1.f / (atk * SR)), aR = fexp(-1.f / (rel * SR)), bite = r == 4 ? 1.25f : 1.f, dirt = r == 4 ? 1.6f : 0.6f, low = db2lin(thr - knee * 0.5f - 0.01f); const f2 m = f2s(mix), og = f2s(out); float env = c->env, fb = c->fb;
  for (i32 i = 0; i < n; i++) { const f2 x = { L[i], R[i] };
    const float gr = fb > low ? gcomp(lin2db(fb + 1e-9f), thr, ratio, knee) * bite : 0.f;   // all buttons: over-compresses and bites
    env = gr + (env - gr) * (gr < env ? aA : aR);
    const float d = clampf(-env / 18.f, 0.f, 1.f) * dirt; f2 y = x * f2s(db2lin(env) * in);
    if (d > 0.f) { const float k = 1.f + 2.f * d; const f2 z = y * f2s(k), z2 = z * z, q = abs2(z) > f2s(3.f) ? (z > f2s(0.f) ? f2s(1.f) : f2s(-1.f)) : z * (f2s(27.f) + z2) / (f2s(27.f) + f2s(9.f) * z2); y += (q * f2s(1.f / k) - y) * f2s(d); }
    const f2 a = abs2(y); fb = maxf(a[0], a[1]); const f2 o = x + (y * og - x) * m; L[i] = o[0]; R[i] = o[1]; }
  c->env = env; c->fb = fb;
  f->vis[0] = c->env;
}
// VCA (bus-compressor-like): params Threshold, Ratio (2/4/10), Attack (6 steps), Release (4 steps + Auto), Makeup, Mix, Key HPF
static NOINL void fx_vca(Fx* f, float* L, float* R, i32 n, const float* kL, const float* kR) {
  Comp2St* c = (Comp2St*)f->st; float* s = f->s;
  const float ratios[3] = { 2.f, 4.f, 10.f }, atks[6] = { 0.0001f, 0.0003f, 0.001f, 0.003f, 0.01f, 0.03f }, rels[4] = { 0.1f, 0.3f, 0.6f, 1.2f };
  float thr = linmap(s[0], -40, 0), ratio = ratios[disc(s[1], 3)], mk = db2lin(linmap(s[4], 0, 20)), mix = s[5];
  i32 ri = disc(s[3], 5); float aA = fexp(-1.f / (atks[disc(s[2], 6)] * SR));
  i32 hpOn = s[6] > 0.001f; float a1 = 0, a2 = 0, a3 = 0, k = 0; if (hpOn) svf_coef(expmap(s[6], 20, 500), 0.7071f, &a1, &a2, &a3, &k);
  const float chUp = 1.f / (0.8f * SR), chDn = 1.f / (3.f * SR);
  float *g = lvBuf, *rl = lvL; detLevel(&c->hp, hpOn, a1, a2, a3, k, kL ? kL : L, kR ? kR : R, g, n);
  for (i32 i = 0; i < n; i += 4) st4(g + i, gcomp4(ld4(g + i), thr, ratio, 3.f));
  { float ch = c->charge; for (i32 i = 0; i < n; i++) { ch += g[i] < -2.f ? (1.f - ch) * chUp : -ch * chDn; rl[i] = ch; } c->charge = ch; }
  if (ri == 4) for (i32 i = 0; i < n; i += 4) st4(rl + i, fexp4(f4s(-1.f) / ((f4s(0.12f) + f4s(1.1f) * ld4(rl + i)) * f4s(SR))));   // Auto: longer release after sustained compression
  else { const float aR = fexp(-1.f / (rels[ri] * SR)); for (i32 i = 0; i < n; i++) rl[i] = aR; }
  { float env = c->env; for (i32 i = 0; i < n; i++) { const float gr = g[i]; env = gr + (env - gr) * (gr < env ? aA : rl[i]); g[i] = env; } c->env = env; }
  { const f4 M = f4s(mk), X = f4s(mix), D = f4s(1.f - mix); for (i32 i = 0; i < n; i += 4) st4(g + i, X * (db2lin4(ld4(g + i)) * M) + D); }
  mulG(L, g, n); mulG(R, g, n);
  f->vis[0] = c->env;
}

/* ================= EQ: Passive, Punch, Console ================= */
struct EQ2St { BQ2 q[7]; float og, drive; f2 dc, dcy; OvP os; };
static const float PUL_LF[4] = { 20, 30, 60, 100 }, PUL_HF[7] = { 3000, 4000, 5000, 8000, 10000, 12000, 16000 }, PUL_AF[3] = { 5000, 10000, 20000 };
static const float PUNCH_LF[7] = { 30, 40, 50, 100, 200, 300, 400 }, PUNCH_MF[7] = { 200, 400, 600, 800, 1500, 3000, 5000 }, PUNCH_HF[7] = { 2500, 5000, 7500, 10000, 12500, 15000, 20000 };
static void eq2Coef(Fx* f, EQ2St* e) {
  float* s = f->s; for (i32 b = 0; b < 7; b++) { bq2Set(&e->q[b], BQ_PEAK, 1000.f, 1.f, 0.f); }
  if (f->mode == 1) {   // Passive (tube program EQ): boost and attenuation shelves at nearly the same corner make the bump-and-dip; broad top bell; top shelf cut
    float lf = PUL_LF[disc(s[0], 4)];
    bq2Set(&e->q[0], BQ_LS, lf, 0.7f, linmap(s[1], 0, 13.5f)); bq2Set(&e->q[1], BQ_LS, lf, 0.3f, -linmap(s[2], 0, 17.5f));   // same corner, different slopes: boost below, dip just above
    bq2Set(&e->q[2], BQ_PEAK, PUL_HF[disc(s[3], 7)], expmap(1.f - s[5], 0.45f, 2.5f), linmap(s[4], 0, 16));
    bq2Set(&e->q[3], BQ_HS, PUL_AF[disc(s[6], 3)], 0.6f, -linmap(s[7], 0, 16)); e->drive = s[8]; e->og = db2lin(linmap(s[9], -12, 12));
  } else if (f->mode == 2) {   // Punch (a classic console EQ): proportional Q (narrower the harder you push), stepped frequencies, optional shelves and band filter
    float gl = linmap(s[1], -12, 12), gm = linmap(s[3], -12, 12), gh = linmap(s[5], -12, 12), pq = 1.f / 12.f;
    bq2Set(&e->q[0], disc(s[6], 2) ? BQ_LS : BQ_PEAK, PUNCH_LF[disc(s[0], 7)], disc(s[6], 2) ? 0.7f : 0.45f + 1.4f * fabsf_(gl) * pq, gl);
    bq2Set(&e->q[1], BQ_PEAK, PUNCH_MF[disc(s[2], 7)], 0.45f + 1.6f * fabsf_(gm) * pq, gm);
    bq2Set(&e->q[2], disc(s[7], 2) ? BQ_HS : BQ_PEAK, PUNCH_HF[disc(s[4], 7)], disc(s[7], 2) ? 0.7f : 0.45f + 1.4f * fabsf_(gh) * pq, gh);
    if (disc(s[8], 2)) { bq2Set(&e->q[3], BQ_HP, 50.f, 0.7071f, 0); bq2Set(&e->q[4], BQ_LP, 15000.f, 0.7071f, 0); }
    e->og = db2lin(linmap(s[9], -12, 12)); e->drive = s[10] * 0.7f;
  } else {   // Console: HPF, LF shelf, two mid bells with Q, HF shelf
    if (s[0] > 0.001f) bq2Set(&e->q[0], BQ_HP, expmap(s[0], 16, 350), 0.7071f, 0);
    bq2Set(&e->q[1], BQ_LS, expmap(s[2], 30, 450), 0.7071f, linmap(s[1], -15, 15));
    bq2Set(&e->q[2], BQ_PEAK, expmap(s[4], 200, 2500), expmap(s[5], 0.5f, 2.5f), linmap(s[3], -15, 15));
    bq2Set(&e->q[3], BQ_PEAK, expmap(s[7], 600, 7000), expmap(s[8], 0.5f, 2.5f), linmap(s[6], -15, 15));
    bq2Set(&e->q[4], BQ_HS, expmap(s[10], 1500, 16000), 0.7071f, linmap(s[9], -15, 15)); e->og = db2lin(linmap(s[11], -12, 12)); e->drive = 0.08f;
  }
}
// a band at 0 dB, with nothing left ringing in it, passes the sound as it is
static inline i32 bq2Flat(const BQ2* q) { return q->b0 == 1.f && q->b1 == q->a1 && q->b2 == q->a2 && q->x1[0] == q->y1[0] && q->x1[1] == q->y1[1] && q->x2[0] == q->y2[0] && q->x2[1] == q->y2[1]; }
static NOINL void fx_eq2(Fx* f, float* L, float* R, i32 n) {
  EQ2St* e = (EQ2St*)f->st; i32 dirty = 0;
  for (i32 i = 0; i < NPARAM; i++) if (f->s[i] != f->last[i]) { dirty = 1; f->last[i] = f->s[i]; }
  if (dirty) eq2Coef(f, e);
  const float dcA = 1.f - 6.28318531f * 10.f / SR; const i32 nb = f->mode == 1 ? 4 : 5; const float k = 1.f + 3.f * e->drive, bias = 0.1f * e->drive, z = fsat(bias), ik = 1.f / k;
  BQ2* q[5]; i32 nq = 0, on[5]; for (i32 b = 0; b < nb; b++) { on[b] = n < 2 || !bq2Flat(&e->q[b]); if (on[b]) q[nq++] = &e->q[b]; } bq2RunAll(q, nq, L, R, n);
  if (nq < nb) { f2 x1 = { L[n - 1], R[n - 1] }, x2 = { L[n - 2], R[n - 2] };   // the ones left out remember what went by, so they join in without a step: what came out of the end, or went into the next one along
    for (i32 b = nb - 1; b >= 0; b--) { BQ2* z = &e->q[b]; if (on[b]) { x1 = ld2(z->x1); x2 = ld2(z->x2); } else { st2(z->x1, x1); st2(z->y1, x1); st2(z->x2, x2); st2(z->y2, x2); } } }
  if (e->drive > 0.001f) {   // the colour: what the curve adds, worked out at twice the rate and with its DC removed, then laid over the untouched sound
    Held<OvP> o = e->os; f2 dc = e->dc, dcy = e->dcy; const float dr = e->drive, og = e->og;
    for (i32 i = 0; i < n; i++) { const f2 y = { L[i], R[i] }; f4 u[1]; opUp<2>(o, y, u); u[0] = (fsat(u[0] * k + bias) - z) * ik - u[0]; const f2 r = opDown<2>(o, u) * dr; dcy = r - dc + dcA * dcy; dc = r; const f2 w = (y + dcy) * og; L[i] = w[0]; R[i] = w[1]; }
    e->os = o; e->dc = dc; e->dcy = dcy; }
  else { cpyG(L, L, n, e->og); cpyG(R, R, n, e->og); }
}

/* ================= Filter: Ladder, Diode, Screamer, Morph, Formant, Comb ================= */
enum { CBL = 4096 };
struct Filt2St { f2 st[4], fs[4], hpf; SVF sv[2], fm[3]; OvP os, dry; float cb[2][CBL]; u32 cw; float cz[2]; float ph, fol, dl; };
// shared motion: the LFO (a drawn shape, from the table; sine until one is drawn) and an envelope follower, in octaves; once per block.
// LFO sync: Off (free, at Rate) or a note length, when it follows the song like the Shaper
static const float FLT_SYNC[8] = { 0, 0.25f, 0.5f, 1.f, 2.f, 4.f, 8.f, 16.f };
static float filtMotion(Filt2St* t, const Fx* f, float rate, float depth, float env, i32 sync, const float* L, const float* R, i32 n) {
  float pk = 0; for (i32 i = 0; i < n; i++) pk = maxf(pk, maxf(fabsf_(L[i]), fabsf_(R[i])));
  float a = pk > t->fol ? 0.5f : 1.f - fexp(-(float)n / (0.15f * SR)); t->fol += (pk - t->fol) * a;
  if (sync > 0) { const double b = gBeat / FLT_SYNC[sync]; t->ph = (float)(b - (double)(long long)b); if (t->ph < 0.f) t->ph += 1.f; }
  else { t->ph += rate * n / SR; if (t->ph >= 1.f) t->ph -= floorf_(t->ph); }
  float lv; { const float* T = f->tab; float any = 0.f; for (i32 k = 0; k < 256; k += 32) any += fabsf_(T[k]);
    if (any > 0.f) { const float x = t->ph * 256.f; const i32 i0 = (i32)x; const float fr = x - i0; lv = (T[i0 & 255] + (T[(i0 + 1) & 255] - T[i0 & 255]) * fr) * 2.f - 1.f; } else lv = fsin(6.28318531f * t->ph); }
  return depth * lv + env * 4.f * clampf(t->fol * 2.f, 0.f, 1.f);
}
// Morph's and Formant's drive: at four times the rate, brought in over the control's first half dB (dw); the dry side of the Mix is kept in step
static inline float filtDw(float v) { return clampf((v * 24.f - 0.05f) * 2.f, 0.f, 1.f); }
static NOINL void filtDrive(Filt2St* t, float* L, float* R, float* yl, float* yr, i32 n, float dg, float dw, float mk, float mix) {   // L, R: the dry side; yl, yr: what goes into the filter
  if (dw <= 0.f) { cpy(yl, L, n); cpy(yr, R, n); return; }
  Held<OvP> o = t->os; for (i32 i = 0; i < n; i++) { const f2 x = { L[i], R[i] }; f4 u[2]; opUp<4>(o, x * dg + 1e-18f, u); u[0] = fsat(u[0]); u[1] = fsat(u[1]); f2 y = opDown<4>(o, u) * mk; if (dw < 1.f) y = x + (y - x) * dw; yl[i] = y[0]; yr[i] = y[1]; } t->os = o;
  if (mix > 0.f && mix < 0.9995f) opLate<4>(&t->dry, L, R, n, dw); }
INL void filtMix(float* L, float* R, const float* yl, const float* yr, i32 n, float mix) { if (mix > 0.f) for (i32 i = 0; i < n; i++) { L[i] += (yl[i] - L[i]) * mix; R[i] += (yr[i] - R[i]) * mix; } }
INL f4 fsat2(f2 a, f2 b) { return fsat(cat2(a, b)); }
INL f2 fsat(f2 x) { return lo2(fsat(cat2(x, x))); }
// the ladder: each stage's curve is worked out once and kept for the next step
template <i32 T> static NOINL void ladRun(Filt2St* t, const float* L, const float* R, i32 n, float dg, float g, float kq, float bk, float, float og) {
  Held<OvP> o = t->os; f2 a = t->st[0], b = t->st[1], c = t->st[2], d = t->st[3], sa = fsat(a), sb = fsat(b), sc = fsat(c), sd = fsat(d);
  for (i32 i = 0; i < n; i++) { const f2 x = { L[i], R[i] }; f4 u[1]; opUp<2>(o, x * dg + 1e-18f, u); f2 w[2];
    for (i32 j = 0; j < 2; j++) { const f2 v = { u[0][j], u[0][j + 2] }, in = fsat(v * bk - kq * d);
      a += g * (in - sa); sa = fsat(a); b += g * (sa - sb); sb = fsat(b); c += g * (sb - sc); sc = fsat(c); d += g * (sc - sd); sd = fsat(d);
      w[j] = T == 0 ? d : T == 1 ? b : T == 2 ? (b - d) * 2.f : v * 0.5f - 2.f * a + 3.f * b - 2.f * c + 0.5f * d; }
    u[0] = SHUF(w[0], w[1], 0, 2, 1, 3); const f2 y = opDown<2>(o, u) * og; wetL[i] = y[0]; wetR[i] = y[1]; }
  t->os = o; t->st[0] = a; t->st[1] = b; t->st[2] = c; t->st[3] = d; }
// the diode ladder: each stage is pulled toward the next one; at DC every stage settles on the input, so the passband is unity
static NOINL void diodeRun(Filt2St* t, const float* L, const float* R, i32 n, float dg, float g, float kq, float bk, float hpA, float og) {
  Held<OvP> o = t->os; f2 hp = t->hpf; f4 ab = cat2(t->st[0], t->st[1]), cd = cat2(t->st[2], t->st[3]); const f4 cu = { 0.4f, 0.4f, 0.f, 0.f };
  for (i32 i = 0; i < n; i++) { const f2 x = { L[i], R[i] }; f4 u[1]; opUp<2>(o, x * dg + 1e-18f, u); f2 w[2];
    for (i32 j = 0; j < 2; j++) { const f2 v = { u[0][j], u[0][j + 2] }, d = hi2(cd); hp += (d - hp) * hpA; const f2 in = fsat(v * bk - kq * (d - hp)); const f4 s = fsat(ab), r = fsat(cd);
      ab += g * (SHUF(cat2(in, in), s, 0, 1, 4, 5) - s + 0.4f * (SHUF(s, r, 2, 3, 4, 5) - s)); cd += g * (SHUF(s, r, 2, 3, 4, 5) - r + cu * (SHUF(r, r, 2, 3, 2, 3) - r));
      w[j] = (0.65f * lo2(cd) + 0.55f * hi2(cd)) * 0.833333f; }
    u[0] = SHUF(w[0], w[1], 0, 2, 1, 3); const f2 y = opDown<2>(o, u) * og; wetL[i] = y[0]; wetR[i] = y[1]; }
  t->os = o; t->hpf = hp; t->st[0] = lo2(ab); t->st[1] = hi2(ab); t->st[2] = lo2(cd); t->st[3] = hi2(cd); }
static NOINL void fx_filt2(Fx* f, float* L, float* R, i32 n) {
  Filt2St* t = (Filt2St*)f->st; float* s = f->s; const i32 m = f->mode;
  if (m == 6) {   // Comb: Freq, Feedback, Damping, Mix, Rate, Depth, Env
    float oct = filtMotion(t, f, expmap(s[4], 0.05f, 20.f), s[5] * 3.f, linmap(s[6], -1, 1), disc(s[7], 8), L, R, n);
    float fr = clampf(expmap(s[0], 20, 5000) * fexp(oct * 0.693147181f), 20.f, 8000.f);
    float fb = linmap(s[1], -0.97f, 0.97f), da = onepole(expmap(1.f - s[2], 800.f, 20000.f)), mix = s[3];
    const float dl = clampf(SR / fr - op1Late(da, fb < 0.f ? fr * 0.5f : fr), 2.f, (float)(CBL - 4)), d0 = t->dl > 0.f ? t->dl : dl, dd = (dl - d0) / n; t->dl = dl;   // the damping's own delay comes off the loop, so the note is in tune
    for (i32 i = 0; i < n; i++) { const float dn = d0 + dd * (i + 1);
      for (i32 c = 0; c < 2; c++) { float* x = c ? R : L, v = rdBack(t->cb[c], CBL - 1, t->cw, dn); v = op1(&t->cz[c], v, da);
        t->cb[c][t->cw] = fsat(x[i] + v * fb); x[i] += (v - x[i]) * mix; }
      t->cw = (t->cw + 1) & (CBL - 1); }
    return; }
  if (m == 5) {   // Formant: Vowel, Shift, Resonance, Mix, Drive, Rate, Depth, Env
    static const float FT[5][3] = { { 800, 1150, 2900 }, { 350, 2000, 2800 }, { 270, 2140, 2950 }, { 450, 800, 2830 }, { 325, 700, 2700 } }, FG[3] = { 1.f, 0.5f, 0.25f };
    float mv = filtMotion(t, f, expmap(s[5], 0.05f, 20.f), s[6], linmap(s[7], -1, 1) * 0.25f, disc(s[8], 8), L, R, n), v = clampf(s[0] + mv * 0.5f, 0.f, 1.f) * 3.999f;
    i32 vi = (i32)v; float vf = v - vi, sh = fexp(linmap(s[1], -1, 1) * 0.693147181f), Q = expmap(s[2], 2.f, 20.f), mix = s[3], dg = db2lin(linmap(s[4], 0, 24)), dw = filtDw(s[4]);
    float co[3][4]; for (i32 k = 0; k < 3; k++) { float fq = (FT[vi][k] + (FT[vi + 1][k] - FT[vi][k]) * vf) * sh; svf_coef(fq, Q, &co[k][0], &co[k][1], &co[k][2], &co[k][3]); }
    filtDrive(t, L, R, wetL, wetR, n, dg, dw, 1.f, mix); SvP z0 = svLoad(&t->fm[0]), z1 = svLoad(&t->fm[1]), z2 = svLoad(&t->fm[2]); const float g0 = co[0][3] * FG[0] * 5.f, g1 = co[1][3] * FG[1] * 5.f, g2 = co[2][3] * FG[2] * 5.f;   // three narrow bands pass little energy: +10 dB brings the vowel up to the dry level
    for (i32 i = 0; i < n; i++) { const f2 x = { wetL[i], wetR[i] }; f2 lp, b0, b1, b2; svfP(z0, x, co[0][0], co[0][1], co[0][2], lp, b0); svfP(z1, x, co[1][0], co[1][1], co[1][2], lp, b1); svfP(z2, x, co[2][0], co[2][1], co[2][2], lp, b2); const f2 y = b0 * g0 + b1 * g1 + b2 * g2; wetL[i] = y[0]; wetR[i] = y[1]; }
    svSave(&t->fm[0], z0); svSave(&t->fm[1], z1); svSave(&t->fm[2], z2); filtMix(L, R, wetL, wetR, n, mix); return; }
  // analog models (1 Ladder, 2 Diode, 3 Screamer, 4 Morph): Cutoff, Resonance, Drive, Type/Morph, Mix, Rate, Depth, Env, Bass
  float oct = filtMotion(t, f, expmap(s[5], 0.05f, 20.f), s[6] * 4.f, linmap(s[7], -1, 1), disc(s[m == 1 ? 9 : 8], 8), L, R, n);
  float fc = clampf(expmap(s[0], 20, 20000) * fexp(oct * 0.693147181f), 20.f, 0.42f * SR), res = s[1], dg = db2lin(linmap(s[2], 0, 24)), mix = s[4], mkup = 1.f / (1.f + 0.25f * (dg - 1.f));
  if (m == 4) {   // Morph (SEM-like 12 dB state-variable): low-pass through notch to high-pass
    float a1, a2, a3, k; svf_coef(fc, 0.5f + res * res * 19.5f, &a1, &a2, &a3, &k); const float mo = s[3], dw = filtDw(s[2]);
    filtDrive(t, L, R, wetL, wetR, n, dg, dw, mkup * 1.2f, mix); SvP z = svLoad(&t->sv[0]); const float cl = mo < 0.5f ? 1.f - 2.f * mo : 0.f, cn = mo < 0.5f ? 2.f * mo : 2.f - 2.f * mo, ch = mo < 0.5f ? 0.f : 2.f * mo - 1.f;
    for (i32 i = 0; i < n; i++) { const f2 x = { wetL[i], wetR[i] }; f2 lp, bp; svfP(z, x, a1, a2, a3, lp, bp); const f2 hp = x - k * bp - lp, y = lp * cl + (lp + hp) * cn + hp * ch; wetL[i] = y[0]; wetR[i] = y[1]; }
    svSave(&t->sv[0], z); filtMix(L, R, wetL, wetR, n, mix); return; }
  if (m == 3) {   // Screamer (a screaming semi-modular filter): 12 dB with the resonance fed back through a clipper; LP or HP
    float a1, a2, a3, k; svf_coef(fc * 0.5f, 0.6f + res * res * 30.f, &a1, &a2, &a3, &k); i32 hpOut = disc(s[3], 2);
    // run at 2x: coefficients for the doubled rate
    float g = ftan(3.14159265f * clampf(fc, 10.f, 0.45f * SR) / (2.f * SR)); k = 1.f / (0.6f + res * res * 30.f); a1 = 1.f / (1.f + g * (g + k)); a2 = g * a1; a3 = g * a2;
    { Held<OvP> o = t->os; SvP z = svLoad(&t->sv[0]); for (i32 i = 0; i < n; i++) { const f2 x = { L[i], R[i] }; f4 u[1]; opUp<2>(o, x * dg + 1e-18f, u); f2 w[2];
        for (i32 j = 0; j < 2; j++) { const f2 in = { u[0][j], u[0][j + 2] }; f2 lp, bp; svfP(z, in, a1, a2, a3, lp, bp); z.c1 = 1.4f * fsat(z.c1 / 1.4f);   // diodes clip the resonance
          w[j] = hpOut ? in - k * bp - lp : lp; }
        u[0] = SHUF(w[0], w[1], 0, 2, 1, 3); const f2 y = opDown<2>(o, u) * mkup; wetL[i] = y[0]; wetR[i] = y[1]; } t->os = o; svSave(&t->sv[0], z); }
    opMix<2>(&t->dry, L, R, wetL, wetR, n, mix); return; }
  // Ladder (transistor ladder, four saturating one-poles in a feedback loop) and Diode (a bass-line diode ladder: coupled stages, high-passed feedback), both at 2x
  const float g = 1.f - fexp(-6.28318531f * fc / (2.f * SR)), kq = res * 1.04f * minf(9.5f, 4.1f + 2.f * g + 14.f * g * g) * (m == 2 ? 0.92f : 1.f), hpA = onepole(m == 2 ? expmap(s[3], 40.f, 400.f) : 1.f) * 0.5f;   // diode: Squelch = how much low end the resonance ignores
  i32 typ = m == 1 ? disc(s[3], 4) : 0; float bass = m == 1 ? s[8] : 0.f;
  // resonance makeup: the ladder's feedback costs passband level (1 / (1 + k)); give most of it back so turning up resonance
  // doesn't make the sound fall away. The diode's feedback is high-passed, so its passband barely moves.
  const float rmk = m == 2 ? 1.f + kq * 0.5f : typ == 0 ? 1.f + kq * 0.9f : 1.f + kq * 0.4f;
  (m == 2 ? diodeRun : typ == 0 ? ladRun<0> : typ == 1 ? ladRun<1> : typ == 2 ? ladRun<2> : ladRun<3>)(t, L, R, n, dg, g, kq, 1.f + bass * kq * 0.25f, hpA, mkup * rmk);
  opMix<2>(&t->dry, L, R, wetL, wetR, n, mix);
}

/* ================= Saturation: Tube, Tape, Transistor, Console, Fuzz (oversampled) ================= */
#ifndef SATF
#define SATF 4
#endif
struct Sat2St { OvP os, dry; StP ls; f2 hp, lp, tl, em, de, dc, dcy; };
template <class T> INL T sat2Curve(i32 m, T a) {
  switch (m) { case 1: return fsat(a + 0.25f) - fsat(0.25f);                                   // tube: asymmetric, even harmonics
    case 2: return fsat(a * 0.8f) * 1.25f;                                                  // tape: soft and round
    case 3: return clampf(a * 1.1f, -1.f, 1.f) * 0.6f + fsat(a * 1.6f) * 0.4f;              // transistor: harder knee
    case 4: return fsat(a * 0.6f) / 0.6f * 0.8f + a * 0.2f / (1.f + fabsf_(a) * 0.2f);      // console: gentle
    default: return clampf(a * 3.f + 0.35f * fabsf_(a), -1.f, 1.f) * 0.8f; }                // fuzz: square-ish, asymmetric
}
// and their integrals, for the ones averaged over each step (opStep in os.inc); the console's curve is gentle enough to be sampled
template <class T> INL T sat2Int(i32 m, T x) {
  switch (m) { case 1: return fsatI(x + 0.25f) - 0.244925f * x;   // fsat(0.25)
    case 2: return fsatI(x * 0.8f) * 1.5625f;
    case 3: return clipI(x * 1.1f) * (0.6f / 1.1f) + fsatI(x * 1.6f) * 0.25f;
    default: return pick(x > 0.f, clipI(x * 3.35f) * (0.8f / 3.35f), clipI(x * 2.65f) * (0.8f / 2.65f)); }
}
// Auto gain: drive changes the tone, not the level. A static gain (no envelope, nothing pumps) matched at -12 dBFS, about where
// mixes sit: quieter material gets a little louder as it saturates, louder material a little quieter.
static float satAuto(i32 m, float dg, i32 classic) {
  const float A = 0.25f; float y;
  if (classic) { float a = A * dg; y = m == 1 ? minf(a, 1.f) : m == 2 ? 0.5f * (fabsf_(ftanh(a + 0.25f) - ftanh(0.25f)) + fabsf_(ftanh(-a + 0.25f) - ftanh(0.25f))) : ftanh(a); }   // fold measured as soft
  else y = 0.5f * (fabsf_(sat2Curve(m, A * dg)) + fabsf_(sat2Curve(m, -A * dg)));
  return clampf(A / maxf(y, 1e-6f), 1.f / dg, 1.f);
}
template <i32 M> static NOINL void sat2Run(Sat2St* t, const float* L, const float* R, float* wl, float* wr, i32 n, float dg, float hpA, float emA, float tlA, float lpA, float dcA, float tone, float og) {
  Held<OvP> o = t->os; Held<f2> hp = t->hp, em = t->em, de = t->de, dc = t->dc, dcy = t->dcy, tl = t->tl, lp = t->lp; const float gl = 1.f - 0.6f * tone, gh = 1.f + 0.8f * tone;
  auto cv = [](auto x) { return sat2Curve(M, x); }; auto in = [](auto x) { return sat2Int(M, x); }; StpP ls = opStart(t->ls, in);
  for (i32 i = 0; i < n; i++) { f2 v = { L[i], R[i] }; if (hpA > 0.f) { hp += (v - hp) * hpA; v -= hp; }
    if (M == 2) { em += (v - em) * emA; v += 1.2f * (v - em); }   // tape: pre-emphasis, so highs distort less once de-emphasised
    f4 u[SATF / 2]; opUp<SATF>(o, v * dg + 1e-18f, u);
    for (i32 j = 0; j < SATF / 2; j++) u[j] = M == 4 ? sat2Curve(4, u[j]) : opStep(u[j], ls, cv, in);
    f2 y = opDown<SATF>(o, u);
    if (M == 2) { de += (y - de) * emA; y = de + (y - de) / 2.2f; }   // de-emphasis
    dcy = y - dc + dcA * dcy; dc = y; y = dcy;
    tl += (y - tl) * tlA; y = tl * gl + (y - tl) * gh;   // tilt
    lp += (y - lp) * lpA; y = lp * og; wl[i] = y[0]; wr[i] = y[1]; }
  t->os = o; t->hp = hp; t->em = em; t->de = de; t->dc = dc; t->dcy = dcy; t->tl = tl; t->lp = lp; opStop(t->ls, ls); }
static NOINL void fx_sat2(Fx* f, float* L, float* R, i32 n) {
  Sat2St* t = (Sat2St*)f->st; float* s = f->s; const i32 m = f->mode;
  float dg = db2lin(linmap(s[0], 0, 36) + (disc(s[2], 2) ? 20.f : 0.f)), tone = linmap(s[1], -1, 1), mix = s[3], og = db2lin(linmap(s[4], -24, 6));
  float hpA = s[5] > 0.001f ? onepole(expmap(s[5], 20, 500)) : 0.f, lpA = onepole(expmap(s[6], 1000, 20000)), tlA = onepole(900.f), emA = onepole(3000.f), dcA = 1.f - 6.28318531f * 10.f / SR;
  og = og * (s[7] > 0.5f ? satAuto(m, dg, 0) : 1.f);
  (m == 1 ? sat2Run<1> : m == 2 ? sat2Run<2> : m == 3 ? sat2Run<3> : m == 4 ? sat2Run<4> : sat2Run<5>)(t, L, R, wetL, wetR, n, dg, hpA, emA, tlA, lpA, dcA, tone, og);
  opMix<SATF>(&t->dry, L, R, wetL, wetR, n, mix);
}

/* ================= Delay: Tape, Analog ================= */
struct Delay2St { float bL[DLEN + RGUARD], bR[DLEN + RGUARD]; u32 w; float d; f2 hp, lp; float wph, fph, fn, fnz; u32 rng; };
static NOINL void fx_delay2(Fx* f, float* L, float* R, i32 n) {
  Delay2St* d = (Delay2St*)f->st; float* s = f->s; const i32 m = f->mode;
  i32 sync = disc(s[0], 2), div = disc(s[1], 11), pp = disc(s[5], 2);
  float target = clampf(sync ? DIVS[div] * 60.f / BPM * SR : expmap(s[2], 1, 2000) * 0.001f * SR, 1.f, (float)(DLEN - 4 - 0.02f * SR));
  if (d->d < 1.f) d->d = target;
  float fb = linmap(s[3], 0, 0.95f), mix = s[4], drive = s[8], wow = s[9], flt = s[10], age = s[11]; const float nrm = epMix(mix);
  float hcHz = expmap(s[7], 1000, 20000) * (1.f - 0.75f * age);
  if (m == 2) hcHz = minf(hcHz, clampf(2400.f * sqrtf_(0.5f * SR / maxf(d->d, 1.f)), 1500.f, 12000.f));   // analog: darker as the delay gets longer, like a bucket brigade
  float hc = onepole(hcHz), lc = onepole(expmap(s[6], 20, 2000)), dk = 1.f + 3.f * drive;
  float wowD = wow * (m == 1 ? 0.004f : 0.0015f) * SR, flD = flt * (m == 1 ? 0.0005f : 0.0002f) * SR;
  phaseRun(&d->wph, (m == 1 ? 0.55f : 0.3f) / SR, nO[0], n); phaseRun(&d->fph, 7.f / SR, nO[1], n);   // the motor: wow, flutter and a little noise
  { float t = d->d, fn = d->fn, z = d->fnz; for (i32 i = 0; i < n; i++) { t += (target - t) * 0.0005f; if ((i & 63) == 0) fn = frnd(&d->rng); z += (fn - z) * 0.002f; dtL[i] = t; nO[2][i] = z; } d->d = t; d->fn = fn; d->fnz = z; }
  { const f4 tau = f4s(6.28318531f), h = f4s(0.5f); for (i32 i = 0; i < n; i += 4) st4(dtL + i, ld4(dtL + i) + (f4s(wowD) * (h + h * fsin4(tau * ld4(nO[0] + i))) + f4s(flD) * (fsin4(tau * ld4(nO[1] + i)) * f4s(0.7f) + ld4(nO[2] + i) * f4s(0.6f)))); }
  f2 hp = d->hp, lp = d->lp; const f2 la = f2s(lc), ha = f2s(hc), k = f2s(fb), mx = f2s(mix), g = f2s(nrm), dr = f2s(dk), up = f2s(1.f / dk * (1.f + 0.15f * drive));
  echoRun(d->bL, d->bR, DLEN - 1, d->w, dtL, dtL, n, [&](i32 i, i32 q) { for (const i32 e = i + q; i < e; i++) { f2 r = { nT[0][i], nT[1][i] }; hp += (r - hp) * la; r -= hp; lp += (r - lp) * ha; r = fsat(lp * dr) * up;   // saturation in the loop: repeats thicken and stay bounded
    const f2 x = { L[i], R[i] }, in = pp ? (f2){ (x[0] + x[1]) * 0.5f + r[1] * fb, r[0] * fb } : x + r * k, y = (x + (r - x) * mx) * g; nE[0][i] = in[0]; nE[1][i] = in[1]; L[i] = y[0]; R[i] = y[1]; } });
  d->hp = hp; d->lp = lp; d->w = (d->w + (u32)n) & (DLEN - 1);
}

/* ================= Reverb: Room, Vintage, Huge (16-line feedback network), Plate (Dattorro) ================= */
enum { ERL = 8192, DFL = 4096 };
struct FdnSt { u32 RL, w, pw, ew, dw[4]; float lpz[16], hpz[16], ph[16], dz[4], hp, wlp[2], whp[2], fe, se, hold; u32 rng;
  float pre[PLEN], er[ERL], dif[4][DFL]; float line[1]; /* 16 rings of RL + RGUARD floats follow */ };
struct Fdn2 { float pre[PLEN], er[ERL], dif[4][DFL], hp, len[16], gs[6]; };   // the newer design's right side: its own pre-delay, reflections and diffusion
static const float FDN_MS[16] = { 29.7f, 37.1f, 41.1f, 43.7f, 47.3f, 53.9f, 59.3f, 61.7f, 67.1f, 71.3f, 73.9f, 79.1f, 83.3f, 89.9f, 97.1f, 101.3f };
static const float ERT[2][8] = { { 7.1f, 11.3f, 17.9f, 23.3f, 31.7f, 41.9f, 53.3f, 67.1f }, { 8.3f, 13.1f, 19.7f, 26.9f, 34.1f, 45.7f, 57.9f, 71.9f } };
static const float DIF_MS[4] = { 4.77f, 3.59f, 12.73f, 9.3f };
static u32 fdnRL(i32 mode) { u32 base = mode == 4 ? 32768u : 8192u; if (SR > 50000.f) base *= 2u; if (SR > 100000.f) base *= 2u; return base; }
static u32 fdnBytes(i32 mode, i32 gen) { return (u32)sizeof(FdnSt) + 16u * (fdnRL(mode) + RGUARD) * 4u + (gen >= 2 ? (u32)sizeof(Fdn2) : 0u); }
// params by mode — Room: Mix, Predelay, Decay, High cut, Depth, Size, Early size, Bass mult, Bass xover, High mult, High xover, Mod
//                  Vintage: Mix, Predelay, Decay, Size, Color (70s/80s/Now), Mod depth, Mod rate, High cut, Low cut, Bass mult, Attack
//                  Huge: Mix, Predelay, Size, Decay, Gravity, Mod depth, Mod rate, Low cut, High cut, Freeze
struct FdnP { float mix, pre, decay, size, hcut, lcut = 20.f, depth = 1.f, esize = 1.f, bassM = 1.f, bassX = 400.f, highM = 0.5f, highX = 6000.f, modD, modR, grav = 0.f, diff = 0.7f, width = 1.f; i32 color = 2, freeze = 0; };
static FdnP fdnParams(const Fx* f) { const float* s = f->s; const i32 m = f->mode; FdnP p;
  if (m == 0) { const float dh = expmap(s[2], 1000, 20000);   // Classic (the newer design only): Size, Decay, Damping, Predelay, Mix, Width, Low cut
    p.mix = s[4]; p.pre = linmap(s[3], 0, 200); p.decay = expmap(s[1], 0.2f, 20); p.size = (0.35f + 1.3f * s[0]) * 0.75f; p.width = s[5]; p.lcut = expmap(s[6], 20, 1000); p.hcut = minf(dh * 1.6f, 20000.f); p.highX = dh; p.highM = 0.35f; p.esize = 0.35f + 0.6f * s[0]; p.modD = 9.f; p.modR = 1.f; p.diff = 0.72f; }
  else if (m == 1) { p.mix = s[0]; p.pre = linmap(s[1], 0, 200); p.decay = expmap(s[2], 0.2f, 20); p.hcut = expmap(s[3], 1000, 20000); p.depth = s[4]; p.size = linmap(s[5], 0.3f, 1.6f); p.esize = linmap(s[6], 0.3f, 1.2f);
    p.bassM = expmap(s[7], 0.25f, 4.f); p.bassX = expmap(s[8], 100, 2000); p.highM = expmap(s[9], 0.1f, 1.5f); p.highX = expmap(s[10], 1000, 16000); p.modD = s[11] * 10.f; p.modR = 1.f; }
  else if (m == 3) { p.mix = s[0]; p.pre = linmap(s[1], 0, 200); p.decay = expmap(s[2], 0.2f, 20); p.size = linmap(s[3], 0.4f, 1.6f); p.color = disc(s[4], 3); p.modD = s[5] * 30.f; p.modR = expmap(s[6], 0.25f, 4.f);
    p.hcut = expmap(s[7], 1000, 20000) * (p.color == 0 ? 0.36f : p.color == 1 ? 0.55f : 0.85f); p.lcut = expmap(s[8], 20, 1000); p.bassM = expmap(s[9], 0.25f, 4.f); p.highM = p.color == 0 ? 0.35f : 0.5f; p.highX = 5000.f; p.diff = linmap(s[10], 0.3f, 0.78f); p.depth = 1.f; }
  else { p.mix = s[0]; p.pre = linmap(s[1], 0, 300); p.size = linmap(s[2], 0.5f, 3.5f); p.decay = expmap(s[3], 1.f, 100.f); p.grav = linmap(s[4], -1, 1); p.modD = s[5] * 24.f; p.modR = expmap(s[6], 0.25f, 4.f);
    p.lcut = expmap(s[7], 20, 1000); p.hcut = expmap(s[8], 1000, 20000); p.freeze = disc(s[9], 2); p.highM = 0.6f; p.highX = 7000.f; p.diff = 0.78f; p.depth = 1.f; }
  return p; }
// the lines' slow sway: how far each one is at the start (a) and at the end (b) of the block
static void fdnSway(FdnSt* r, float inc, float depth, i32 n, float* a, float* b) {
  const f4 h = f4s(0.5f), D = f4s(depth), tau = f4s(6.28318531f); for (i32 k = 0; k < 16; k += 4) { const f4 K = count4(k); f4 p = ld4(r->ph + k); st4(a + k, D * (h + h * fsin4(tau * p + K)));
    p += f4s(inc) * (f4s(0.6f) + f4s(0.09f) * K) * f4s((float)n); p -= floor4(p); st4(r->ph + k, p); st4(b + k, D * (h + h * fsin4(tau * p + K))); } }
// each line's own decay, for its lows, mids and highs: a quarter of it, as the mix makes four times as much
static void fdnDecay(float (*g)[16], const float* len, float mid, float low, float high, i32 freeze) {   // how long each lasts, in samples
  for (i32 k = 0; k < 16; k += 4) { const f4 q = f4s(0.25f), t = f4s(-6.90775528f) * ld4(len + k); if (freeze) { st4(g[0] + k, q); st4(g[1] + k, q); st4(g[2] + k, q); continue; }
    st4(g[0] + k, q * fexp4(t / f4s(low))); st4(g[1] + k, q * fexp4(t / f4s(mid))); st4(g[2] + k, q * fexp4(t / f4s(high))); } }
// the reflections: for each side eight taps of a ring, a and b being the ring they are read from (the other side's for every third one, where there is one)
static void fdnEarly(const float* a, const float* b, u32 w, float size, float g, float* to, i32 side, i32 n) {
  zero(to, n * 4); for (i32 h = 0; h < 8; h += 4) { const float* p[4]; float q[4]; for (i32 j = 0; j < 4; j++) { const i32 k = h + j; q[j] = (0.9f - 0.07f * k) * ((k & 1) ? -0.35f : 0.35f) * g; p[j] = ringAt(k % 3 == 2 ? b : a, ERL - 1, w - (u32)(ERT[side][k] * 0.001f * SR * size), nT[j], n); } fourTaps(to, p, q, n); } }
// the way out: the wet sound (in nT[0] and nT[1]) through its high cut, the old colours' drive, Gravity and Width, and into the mix
static void fdnOut(FdnSt* r, float* L, float* R, i32 n, float cut, i32 warm, float grav, float decay, float width, float mix, float nrm) {
  f2 lp = { r->wlp[0], r->wlp[1] }; const f2 a = f2s(cut), b = f2s(1.f - cut), m = f2s(mix), g = f2s(nrm), h = f2s(0.5f), sd = f2s(0.5f * width); const float sl = 1.f / (0.25f * decay * SR + 1.f);
  for (i32 i = 0; i < n; i++) { lp = lp * b + (f2){ nT[0][i], nT[1][i] } * a; f2 w = lp; if (warm) w = fsat(w * f2s(1.4f)) / f2s(1.4f);
    if (grav < -0.01f) {   // Huge, negative gravity: the tail swells in instead of starting loud
      const float v = maxf(fabsf_(w[0]), fabsf_(w[1])); r->fe += (v - r->fe) * (v > r->fe ? 0.05f : 0.0005f); r->se += (v - r->se) * sl;
      w *= f2s(1.f + (clampf(r->se / (r->fe + 1e-6f), 0.f, 1.f) - 1.f) * -grav); }
    if (width != 1.f) { const f2 o = SHUF(w, w, 1, 0); w = (w + o) * h + (w - o) * sd; }
    const f2 x = { L[i], R[i] }, y = (x + (w - x) * m) * g; L[i] = y[0]; R[i] = y[1]; }
  r->wlp[0] = lp[0]; r->wlp[1] = lp[1]; }
// from the lines (damped, in nO) into the lines, and their part of the wet sound: of all sixteen after the mix, half with a minus, only two are left
static void fdnTurn(FdnSt* r, u32 RL, u32 w, const float (*g)[16], float lA, float hA, float level, float q, i32 n) {
  for (i32 k = 0; k < 16; k += 4) fourDamp(nO + k, r->lpz + k, r->hpz + k, g[0] + k, g[1] + k, g[2] + k, lA, hA, n);
  const f4 o = f4s(level * 32.f); for (i32 i = 0; i < n; i += 4) { const f4 a = ld4(nO[2] + i), b = ld4(nO[3] + i); st4(nT[0] + i, (a + b) * o); st4(nT[1] + i, (a - b) * o); }
  sixteenMix(nO, nV[0], nV[1], r->line, RL + RGUARD, RL - 1, w, q, n); r->w = (w + (u32)n) & (RL - 1); }
static NOINL void fx_fdn(Fx* f, float* L, float* R, i32 n) {
  FdnSt* r = (FdnSt*)f->st; const i32 m = f->mode; const u32 RL = r->RL ? r->RL : (r->RL = fdnRL(m)); float* line = r->line;
  const FdnP P = fdnParams(f); const float mix = P.mix, pre = P.pre, decay = P.decay, size = P.size, hcut = P.hcut, lcut = P.lcut, depth = P.depth, esize = P.esize, bassM = P.bassM, bassX = P.bassX, highM = P.highM, highX = P.highX, modD = P.modD, modR = P.modR, grav = P.grav, diff = P.diff; const i32 color = P.color, freeze = P.freeze;
  const float lA = onepole(bassX), hA = onepole(highX), wlA = onepole(hcut), whA = onepole(lcut); const float nrm = epMix(mix);
  float g[3][16], len[16], a0[16], a1[16]; for (i32 k = 0; k < 16; k++) len[k] = clampf(FDN_MS[k] * 0.001f * SR * size, 16.f, (float)(RL - 64)); fdnDecay(g, len, decay * SR, decay * bassM * SR, decay * highM * SR, freeze);
  u32 pd = (u32)clampf(pre * 0.001f * SR, 0.f, (float)(PLEN - 2)), dl[4]; for (i32 k = 0; k < 4; k++) dl[k] = (u32)clampf(DIF_MS[k] * 0.001f * SR * (m == 4 ? 2.f : 1.f), 8.f, (float)(DFL - 2));
  float eg = m == 1 ? (1.f - depth) * 1.3f : 0.f, lg = m == 1 ? 0.25f + 0.75f * depth : 1.f, inG = freeze ? 0.f : 1.f;
  const float modInc = 0.1f * modR / SR, q = color == 0 ? 2048.f : 0.f; const u32 w0 = r->w;
  fdnSway(r, modInc, modD, n, a0, a1);
  for (i32 k = 0; k < 16; k++) { const f4 m0 = f4s(a0[k]), md = f4s((a1[k] - a0[k]) / n); slideLine(line + k * (RL + RGUARD), RL - 1, w0, len[k], [=](i32, f4 t) { return m0 + md * t; }, nO[k], n); }
  // the way in: low cut, pre-delay, the reflections (Room only), four all-passes that smear the attack into a dense wash
  float* x = nV[0]; { float hp = r->hp; for (i32 i = 0; i < n; i++) { const float v = (L[i] + R[i]) * 0.5f * inG; hp += (v - hp) * whA; x[i] = v - hp; } r->hp = hp; }
  ringPut(r->pre, PLEN - 1, r->pw, x, n); ringGet(r->pre, PLEN - 1, r->pw - pd, x, n); r->pw = (r->pw + (u32)n) & (PLEN - 1);
  if (m == 1) { ringPut(r->er, ERL - 1, r->ew, x, n); for (i32 c = 0; c < 2; c++) fdnEarly(r->er, r->er, r->ew, esize, eg, nE[c], c, n); r->ew = (r->ew + (u32)n) & (ERL - 1); }
  for (i32 k = 0; k < 4; k++) { apRun(r->dif[k], DFL - 1, r->dw[k], dl[k], diff, x, n); r->dw[k] = (r->dw[k] + (u32)n) & (DFL - 1); }
  for (i32 i = 0; i < n; i += 4) { const f4 v = ld4(x + i) * f4s(0.5f); st4(nV[0] + i, v); st4(nV[1] + i, -v); }
  fdnTurn(r, RL, w0, g, lA, hA, 0.09f * lg, q, n); if (m == 1) for (i32 c = 0; c < 2; c++) addTo(nT[c], nE[c], n);
  fdnOut(r, L, R, n, wlA, m == 3 && color < 2, grav, decay, 1.f, mix, nrm);
}
/* The newer design (effects added since 2026-12-24), for Classic, Room, Vintage and Huge. The same network and the same controls, with four things done better:
   both channels go in on their own (each has its pre-delay, reflections and diffusion; the left feeds the even lines and the right the odd
   ones), so a sound panned or widened before the reverb is still where it was in its first reflections; the moving lines are read through four points,
   so a long tail keeps its air; Size glides instead of jumping; and Classic gets the 16-line network, dense within a few hundredths of a second. */
static NOINL void fx_verb(Fx* f, float* L, float* R, i32 n) {
  FdnSt* r = (FdnSt*)f->st; const i32 m = f->mode; const u32 RL = r->RL ? r->RL : (r->RL = fdnRL(m)); float* line = r->line; Fdn2* r2 = (Fdn2*)(line + 16 * (RL + RGUARD));
  const FdnP P = fdnParams(f); const float mix = P.mix, nrm = epMix(mix), diff = P.diff, grav = P.grav; const i32 color = P.color;
  const float lA = onepole(P.bassX), hA = onepole(P.highX), wlA = onepole(P.hcut), whA = onepole(P.lcut), q = color == 0 ? 2048.f : 0.f, inG = P.freeze ? 0.f : 1.f;
  float g[3][16], a0[16], a1[16]; const u32 w0 = r->w; const f4 gA = f4s(1.f - fexp(-(float)n / (0.08f * SR))); fdnSway(r, 0.1f * P.modR / SR, P.modD, n, a0, a1);
  for (i32 k = 0; k < 16; k += 4) { const f4 want = clampf(ld4(FDN_MS + k) * f4s(0.001f) * f4s(SR) * f4s(P.size), 16.f, (float)(RL - 128)), was = ld4(r2->len + k), from = was > f4s(0.f) ? was : want, ln = abs4(want - from) < f4s(0.01f) ? want : from + (want - from) * gA;   // Size glides
    const f4 a = ld4(a0 + k), b = ld4(a1 + k); st4(r2->len + k, ln); st4(a0 + k, from + a); st4(a1 + k, (ln + b - from - a) / f4s((float)n)); }
  { const float t = P.decay * SR; fdnDecay(g, r2->len, t, t * P.bassM, t * P.highM, P.freeze); }
  // the lines first: even the shortest is longer than a block, so nothing written in this block is read in it
  for (i32 k = 0; k < 16; k++) { const f4 d0 = f4s(a0[k]), dd = f4s(a1[k]); slideRead(line + k * (RL + RGUARD), RL - 1, w0, [=](i32, f4 t) { return d0 + dd * t; }, nO[k], n); }
  const u32 pd = (u32)clampf(P.pre * 0.001f * SR, 0.f, (float)(PLEN - 2)); u32 dl[2][4];
  for (i32 k = 0; k < 4; k++) { const float d = DIF_MS[k] * 0.001f * SR * (m == 4 ? 2.f : 1.f); dl[0][k] = (u32)clampf(d, 8.f, (float)(DFL - 2)); dl[1][k] = (u32)clampf(d * 1.083f, 8.f, (float)(DFL - 2)); }
  // the reflections: Room's own balance (its Depth), a soft few under Classic, none elsewhere
  const float eg = m == 1 ? (1.f - P.depth) * 1.3f : m == 0 ? 0.42f : 0.f, lg = m == 1 ? 0.25f + 0.75f * P.depth : 1.f; const i32 early = eg > 0.f;
  // the way in: low cut, pre-delay, the reflections, four all-passes a side that smear the attack into a dense wash
  { f2 hp = { r->hp, r2->hp }; const f2 a = f2s(whA), gi = f2s(inG); for (i32 i = 0; i < n; i++) { f2 x = (f2){ L[i], R[i] } * gi; hp += (x - hp) * a; x -= hp; nV[0][i] = x[0]; nV[1][i] = x[1]; } r->hp = hp[0]; r2->hp = hp[1]; }
  for (i32 c = 0; c < 2; c++) { float* b = c ? r2->pre : r->pre; ringPut(b, PLEN - 1, r->pw, nV[c], n); ringGet(b, PLEN - 1, r->pw - pd, nV[c], n); } r->pw = (r->pw + (u32)n) & (PLEN - 1);
  if (early) { ringPut(r->er, ERL - 1, r->ew, nV[0], n); ringPut(r2->er, ERL - 1, r->ew, nV[1], n); fdnEarly(r->er, r2->er, r->ew, P.esize, eg, nE[0], 0, n); fdnEarly(r2->er, r->er, r->ew, P.esize, eg, nE[1], 1, n); r->ew = (r->ew + (u32)n) & (ERL - 1); }   // each side hears its own, and every third one of the other's
  for (i32 k = 0; k < 4; k++) { for (i32 c = 0; c < 2; c++) apRun(c ? r2->dif[k] : r->dif[k], DFL - 1, r->dw[k], dl[c][k], diff, nV[c], n); r->dw[k] = (r->dw[k] + (u32)n) & (DFL - 1); }
  for (i32 i = 0; i < n; i += 4) { const f4 a = ld4(nV[0] + i), b = ld4(nV[1] + i); st4(nV[0] + i, f4s(0.45f) * a + f4s(0.218f) * b); st4(nV[1] + i, f4s(-0.45f) * b - f4s(0.218f) * a); }   // a little of each side into the other's lines: dense from the start
  fdnTurn(r, RL, w0, g, lA, hA, 0.09f * lg, q, n); if (early) for (i32 c = 0; c < 2; c++) addTo(nT[c], nE[c], n);
  fdnOut(r, L, R, n, wlA, m == 3 && color < 2, grav, P.decay, P.width, mix, nrm);
}
// Plate (Dattorro's figure-of-eight tank). Params: Mix, Predelay, Decay, Damping, Bandwidth, Size, Mod, Low cut, Width
enum { PA = 2048, PB = 8192, PC = 16384, PD = 32768 };
struct PlateSt { float pre[PLEN]; u32 pw; float bw, hp, dampA, dampB, lA, lB; float ap[4][PA]; u32 apw[4]; float mA[PB + RGUARD], mB[PB + RGUARD]; u32 mw; float dA1[PD], dA2[PD], dB1[PD], dB2[PD]; u32 dw; float aA[PC], aB[PC]; u32 aw; float ph; };
struct Plate2St { PlateSt p; float pre[PLEN], ap[4][PA], bw, hp; };   // the newer design: the right side's own way in
static NOINL void fx_plate(Fx* f, float* L, float* R, i32 n) {
  Plate2St* p2 = f->gen >= 2 ? (Plate2St*)f->st : 0;
  PlateSt* p = (PlateSt*)f->st; float* s = f->s; const float sc = SR / 29761.f * linmap(s[5], 0.5f, 1.5f);
  float mix = s[0], nrm = epMix(mix), decay = expmap(s[2], 0.2f, 20.f), damp = onepole(expmap(s[3], 1000, 20000)), bw = onepole(expmap(s[4], 1000, 20000)), ex = s[6] * 16.f * SR / 48000.f, lc = onepole(expmap(s[7], 20, 1000)), width = s[8];
  u32 pd = (u32)clampf(linmap(s[1], 0, 200) * 0.001f * SR, 0.f, (float)(PLEN - 2));
  const float IL[4] = { 142, 107, 379, 277 }, IG[4] = { 0.75f, 0.75f, 0.625f, 0.625f };
  u32 il[4], ir[4]; for (i32 k = 0; k < 4; k++) { il[k] = (u32)clampf(IL[k] * sc, 4.f, PA - 2.f); ir[k] = (u32)clampf(IL[k] * sc * 1.09f, 4.f, PA - 2.f); }
  float lmA = clampf(672 * sc, 8.f, PB - 40.f), lmB = clampf(908 * sc, 8.f, PB - 40.f);
  u32 d1 = (u32)clampf(4453 * sc, 8.f, PD - 2.f), d2 = (u32)clampf(3720 * sc, 8.f, PD - 2.f), d3 = (u32)clampf(4217 * sc, 8.f, PD - 2.f), d4 = (u32)clampf(3163 * sc, 8.f, PD - 2.f);
  u32 a1 = (u32)clampf(1800 * sc, 8.f, PC - 2.f), a2 = (u32)clampf(2656 * sc, 8.f, PC - 2.f);
  float loop = (672 + 4453 + 1800 + 3720) * sc / SR / 1.8f, g = fexp(-6.90775528f * loop / decay); if (g > 0.98f) g = 0.98f;   // 1.8: the tank's allpasses and damping add their own loss (measured)
  float *x = nV[0], *y = nV[1]; const i32 sides = p2 ? 2 : 1; const u32 dw = p->dw, aw = p->aw, mw = p->mw;   // x, y: what goes into each half of the tank
  // the way in: low cut, pre-delay, bandwidth and four all-passes (in the newer design a set for each side)
  { f2 hp = { p->hp, p2 ? p2->hp : 0.f }; const f2 a = f2s(lc); for (i32 i = 0; i < n; i++) { f2 v = p2 ? (f2){ L[i], R[i] } : f2s((L[i] + R[i]) * 0.5f); hp += (v - hp) * a; v -= hp; x[i] = v[0]; y[i] = v[1]; } p->hp = hp[0]; if (p2) p2->hp = hp[1]; }
  for (i32 c = 0; c < sides; c++) { float* b = c ? p2->pre : p->pre; ringPut(b, PLEN - 1, p->pw, nV[c], n); ringGet(b, PLEN - 1, p->pw - pd, nV[c], n); } p->pw = (p->pw + (u32)n) & (PLEN - 1);
  { f2 z = { p->bw, p2 ? p2->bw : 0.f }; const f2 a = f2s(bw); for (i32 i = 0; i < n; i++) { z += ((f2){ x[i], y[i] } - z) * a; x[i] = z[0]; y[i] = z[1]; } p->bw = z[0]; if (p2) p2->bw = z[1]; }
  for (i32 k = 0; k < 4; k++) { for (i32 c = 0; c < sides; c++) apRun(c ? p2->ap[k] : p->ap[k], PA - 1, p->apw[k], c ? ir[k] : il[k], IG[k], nV[c], n); p->apw[k] = (p->apw[k] + (u32)n) & (PA - 1); }
  if (!p2) cpy(y, x, n); else for (i32 i = 0; i < n; i += 4) { const f4 a = ld4(x + i), b = ld4(y + i); st4(x + i, f4s(0.9f) * a + f4s(0.436f) * b); st4(y + i, f4s(0.9f) * b + f4s(0.436f) * a); }   // a little of each side into the other half: dense from the start
  // the tank: each half takes in the end of the other, a slowly moving all-pass, a long delay, damping, a second all-pass and another delay
  { float *mo = nT[0], ph = p->ph; for (i32 i = 0; i < n; i++) { ph += 1.f / SR; if (ph >= 1.f) ph -= 1.f; mo[i] = ph; } p->ph = ph; }
  for (i32 i = 0; i < n; i += 4) { const f4 q = f4s(6.28318531f) * ld4(nT[0] + i); st4(nT[0] + i, f4s(ex) * fsin4(q)); st4(nT[1] + i, f4s(ex) * fsin4(q + f4s(1.7f))); }
  for (i32 c = 0; c < 2; c++) { float* mm = c ? p->mB : p->mA; const float* mo = nT[c]; const float lm = c ? lmB : lmA; float *dv = nO[0], *w = nO[1];
    if (p2) slideRead(mm, PB - 1, mw, [=](i32 i, f4) { return f4s(lm) + ld4(mo + i); }, dv, n); else slideLine(mm, PB - 1, mw, lm, [=](i32 i, f4) { return ld4(mo + i); }, dv, n);
    const float* in = nV[c]; const float* back = ringAt(c ? p->dA2 : p->dB2, PD - 1, dw - (c ? d2 : d4), nT[2], n); const f4 G = f4s(g), k = f4s(0.7f);
    for (i32 i = 0; i < n; i += 4) { const f4 d = ld4(dv + i), v = ld4(in + i) + G * ld4(back + i) - k * d; st4(w + i, v); st4(dv + i, d + k * v); }
    ringPut(mm, PB - 1, mw, w, n); ringEnd(mm, PB - 1, mw, n); ringPut(c ? p->dB1 : p->dA1, PD - 1, dw, dv, n); }
  { const float *a = ringAt(p->dA1, PD - 1, dw - d1, nT[2], n), *b = ringAt(p->dB1, PD - 1, dw - d3, nT[3], n); f2 z = { p->lA, p->lB }; const f2 k = f2s(damp), G = f2s(g);
    for (i32 i = 0; i < n; i++) { z += ((f2){ a[i], b[i] } - z) * k; const f2 o = z * G; nO[0][i] = o[0]; nO[1][i] = o[1]; } p->lA = z[0]; p->lB = z[1]; }
  apRun(p->aA, PC - 1, aw, a1, 0.5f, nO[0], n); ringPut(p->dA2, PD - 1, dw, nO[0], n); apRun(p->aB, PC - 1, aw, a2, 0.5f, nO[1], n); ringPut(p->dB2, PD - 1, dw, nO[1], n);
  // the classic output taps
  auto taps = [&](float* to, const float* d1a, const float* d2a, const float* aa, const float* d1b, const float* d2b, const float* ab, const float (&t)[7]) {
    auto at = [&](const float* b, u32 M, u32 w, i32 k) { return ringAt(b, M, w - (u32)(t[k] * sc), nT[k], n); };
    const float *q0 = at(d1a, PD - 1, dw, 0), *q1 = at(d1a, PD - 1, dw, 1), *q2 = at(aa, PC - 1, aw, 2), *q3 = at(d2a, PD - 1, dw, 3), *q4 = at(d1b, PD - 1, dw, 4), *q5 = at(ab, PC - 1, aw, 5), *q6 = at(d2b, PD - 1, dw, 6);
    for (i32 i = 0; i < n; i += 4) st4(to + i, (ld4(q0 + i) + ld4(q1 + i) - ld4(q2 + i) + ld4(q3 + i) - ld4(q4 + i) - ld4(q5 + i) - ld4(q6 + i)) * f4s(0.6f)); };
  taps(nE[0], p->dA1, p->dA2, p->aA, p->dB1, p->dB2, p->aB, { 266, 2974, 1913, 1996, 1990, 187, 1066 }); taps(nE[1], p->dB1, p->dB2, p->aB, p->dA1, p->dA2, p->aA, { 353, 3627, 1228, 2673, 2111, 335, 121 });
  p->mw = (mw + (u32)n) & (PB - 1); p->dw = (dw + (u32)n) & (PD - 1); p->aw = (aw + (u32)n) & (PC - 1);
  wetMix(L, R, nE[0], nE[1], n, width, mix, nrm);
}

/* ================= Chorus: Classic, Vintage (two-voice ensemble), Wide (four-depth ensemble), Flanger ================= */
struct Chorus2St { float bL[CLEN + RGUARD], bR[CLEN + RGUARD]; u32 w; float ph; f2 lp; };
INL f4 tri4(f4 ph) { const f4 q = ph * f4s(4.f); return ph < f4s(0.5f) ? q - f4s(1.f) : f4s(3.f) - q; }
static NOINL void fx_chorus2(Fx* f, float* L, float* R, i32 n) {
  Chorus2St* c = (Chorus2St*)f->st; float* s = f->s; const i32 m = f->mode; const float ms = 0.001f * SR;
  if (m == 3) {   // Flanger: Rate, Depth, Manual, Feedback, Mix, Stereo
    float rate = expmap(s[0], 0.02f, 5.f), dep = s[1], man = expmap(s[2], 0.1f, 10.f) * ms, fb = linmap(s[3], -0.95f, 0.95f), mix = s[4], st = s[5] * 0.5f;
    const float wp = 1.3f * mix * mix / (1.f - fb * fb), nrm = 1.f / sqrtf_(1.f + wp);   // dry and wet add up in power: keep the overall level where it was
    phaseRun(&c->ph, rate / SR, dtL, n); const f4 one = f4s(1.f), M = f4s(man), dq = f4s(dep * 0.9f), k = f4s(fb), w = f4s(mix * 0.7f), g = f4s(nrm);
    for (i32 i = 0; i < n; i += 4) { const f4 p = ld4(dtL + i); f4 q = p + f4s(st); q = q >= one ? q - one : q; st4(dtL + i, clampf(M * (one + dq * tri4(p)), 1.f, CLEN - 4.f)); st4(dtR + i, clampf(M * (one + dq * tri4(q)), 1.f, CLEN - 4.f)); }
    echoRun(c->bL, c->bR, CLEN - 1, c->w, dtL, dtR, n, [&](i32 i0, i32 m) { for (i32 i = i0; i < i0 + m; i += 4) { const f4 x = ld4(L + i), y = ld4(R + i), a = ld4(nT[0] + i), b = ld4(nT[1] + i); st4(nE[0] + i, x + fsat(a * k)); st4(nE[1] + i, y + fsat(b * k)); st4n(L + i, (x + a * w) * g, i0 + m - i); st4n(R + i, (y + b * w) * g, i0 + m - i); } });
    c->w = (c->w + (u32)n) & (CLEN - 1);
    return; }
  float rate, dep, base, mix = s[1], lpa = onepole(m == 1 ? 9000.f : 11000.f);
  const float nrm = 1.f / sqrtf_(1.f + mix * mix * (m == 1 ? 1.f : 0.78f));   // the same power balance for the ensemble modes
  if (m == 1) { i32 md = disc(s[0], 3); const float rt[3] = { 0.513f, 0.863f, 9.75f }, dp[3] = { 1.85f, 1.85f, 0.25f }; rate = rt[md]; dep = dp[md] * ms; base = 3.5f * ms; }   // the classic poly-synth chorus: I, II, I+II
  else { i32 md = disc(s[0], 4); const float dp[4] = { 0.35f, 0.6f, 0.9f, 1.3f }; rate = md < 3 ? 0.25f : 0.5f; dep = dp[md] * ms; base = 5.f * ms; }                     // ensemble depths 1-4
  phaseRun(&c->ph, rate / SR, dtL, n); const f4 b0 = f4s(base), D = f4s(dep); for (i32 i = 0; i < n; i += 4) { const f4 t = D * tri4(ld4(dtL + i)); st4(dtL + i, b0 + t); st4(dtR + i, b0 - t); }
  const u32 w = c->w; float* r2 = c->bL;   // one bucket-brigade line, the second output reads it with the opposite LFO; or two lines with opposite LFOs, cross-mixed: wide and still mono-safe
  if (m == 1) { for (i32 i = 0; i < n; i += 4) st4(nE[0] + i, (ld4(L + i) + ld4(R + i)) * f4s(0.5f)); ringPut(c->bL, CLEN - 1, w, nE[0], n); } else { r2 = c->bR; ringPut(c->bL, CLEN - 1, w, L, n); ringPut(r2, CLEN - 1, w, R, n); ringEnd(r2, CLEN - 1, w, n); }
  ringEnd(c->bL, CLEN - 1, w, n); slideArr(c->bL, CLEN - 1, w, dtL, nT[0], n); slideArr(r2, CLEN - 1, w, dtR, nT[1], n);
  { f2 lp = c->lp; const f2 a = f2s(lpa), a1 = f2s(1.f - lpa), g = f2s(nrm), x = f2s(m == 1 ? 0.f : 0.45f), k = f2s(m == 1 ? mix : mix * 0.8f);
    for (i32 i = 0; i < n; i++) { lp = lp * a1 + (f2){ nT[0][i], nT[1][i] } * a; const f2 y = ((f2){ L[i], R[i] } + (lp - x * SHUF(lp, lp, 1, 0)) * k) * g; L[i] = y[0]; R[i] = y[1]; } c->lp = lp; }
  c->w = (w + (u32)n) & (CLEN - 1);
}

/* ================= Clipper: Smooth and Warm (2x oversampled); same controls as Classic ================= */
struct Clip2St { OvP os, dry; StP ls; f2 dc, dcy; };
static inline float clipKnee(float x, float lin, float k, float ik) { const float a = fabsf_(x); return a <= lin ? x : (x > 0 ? 1.f : -1.f) * (lin + k * fsat((a - lin) * ik)); }   // smooth knee into a hard ceiling
static inline float clipKneeI(float x, float lin, float k, float ik) { const float a = fabsf_(x), e = a - lin; return a <= lin ? 0.5f * a * a : 0.5f * lin * lin + lin * e + k * k * fsatI(e * ik); }
INL f4 clipKnee(f4 x, float lin, float k, float ik) { const f4 a = abs4(x), y = lin + k * fsat((a - lin) * ik); return a <= f4s(lin) ? x : (x > f4s(0.f) ? y : -y); }
INL f4 clipKneeI(f4 x, float lin, float k, float ik) { const f4 a = abs4(x), e = a - lin; return a <= f4s(lin) ? 0.5f * a * a : 0.5f * lin * lin + lin * e + k * k * fsatI(e * ik); }
// the loudest thing that went into a curve, and what came out of it (for the screen)
struct PkP { f4 in, out; };
INL void pkSee(PkP& p, f4 x, f4 y) { const f4 a = abs4(x); const i4 up = a > p.in; p.in = up ? a : p.in; p.out = up ? abs4(y) : p.out; }
INL float pkDb(const PkP& p) { i32 k = 0; for (i32 j = 1; j < 4; j++) if (p.in[j] > p.in[k]) k = j; return p.in[k] > 1e-6f ? lin2db(p.out[k] / p.in[k] + 1e-9f) : 0.f; }
template <i32 M> static NOINL float clip2Run(Clip2St* t, const float* L, const float* R, i32 n, float gi, float ceil, float knee) {
  const float dcA = 1.f - 6.28318531f * 10.f / SR, k = 0.05f + 0.6f * knee, lin = 1.f - k, ik = 1.f / k, wk = 1.f + knee, wz = fsat(0.12f), wn = 1.f / (1.f + knee * 0.2f), iwk = 1.f / wk;
  auto cv = [=](auto x) { if constexpr (M == 1) return clipKnee(x, lin, k, ik); else return (fsat(x * wk + 0.12f) - wz) * wn; };   // 2, warm: asymmetric, rounder
  auto in = [=](auto x) { if constexpr (M == 1) return clipKneeI(x, lin, k, ik); else return (fsatI(x * wk + 0.12f) * iwk - wz * x) * wn; };
  Held<OvP> o = t->os; StpP ls = opStart(t->ls, in); Held<f2> dc = t->dc, dcy = t->dcy; PkP pk = { f4s(0.f), f4s(0.f) };
  for (i32 i = 0; i < n; i++) { const f2 x = { L[i], R[i] }; f4 u[SATF / 2]; opUp<SATF>(o, x * gi + 1e-18f, u);
    for (i32 j = 0; j < SATF / 2; j++) { const f4 y = opStep(u[j], ls, cv, in); pkSee(pk, u[j], y); u[j] = y; }   // both averaged over each step (opStep in os.inc)
    f2 y = opDown<SATF>(o, u) * ceil; if (M == 2) { dcy = y - dc + dcA * dcy; dc = y; y = dcy; } wetL[i] = y[0]; wetR[i] = y[1]; }
  t->os = o; opStop(t->ls, ls); t->dc = dc; t->dcy = dcy; return pkDb(pk); }
static NOINL void fx_clip2(Fx* f, float* L, float* R, i32 n) {
  Clip2St* t = (Clip2St*)f->st; float* s = f->s; const float dg = db2lin(linmap(s[0], 0, 24)), ceil = db2lin(linmap(s[1], -24, 0)), knee = s[2], mix = s[3], gi = dg * (1.f / ceil);
  f->vis[0] = f->mode == 1 ? clip2Run<1>(t, L, R, n, gi, ceil, knee) : clip2Run<2>(t, L, R, n, gi, ceil, knee);
  opMix<SATF>(&t->dry, L, R, wetL, wetR, n, mix);
}

/* ================= Bitcrush: Digital, 12-bit, Lo-fi ================= */
struct Crush2St { float hL, hR, cnt, comp; SVF sv[2]; u32 rng; float nz, ng; };
static NOINL void fx_crush2(Fx* f, float* L, float* R, i32 n) {
  Crush2St* c = (Crush2St*)f->st; float* s = f->s;
  if (f->mode == 1) {   // 12-bit (the classic hip-hop sampler): 26.04 kHz with no anti-alias filter, 12-bit, then a 4-pole low-pass. Params Drive, Filter, Resonance, Mix
    float dg = db2lin(linmap(s[0], 0, 18)), mix = s[3], step = 26040.f / SR, a1, a2, a3, k; svf_coef(expmap(s[1], 500, 18000), 0.6f + s[2] * 4.f, &a1, &a2, &a3, &k);
    f2 h = { c->hL, c->hR }, lp, bp, y; SvP z0 = svLoad(&c->sv[0]), z1 = svLoad(&c->sv[1]); float cnt = c->cnt; const f2 m = f2s(mix), top = f2s(1.f), half = f2s(0.5f), q = f2s(2047.f), iq = f2s(1.f / 2047.f);
    for (i32 i = 0; i < n; i++) { const f2 x = { L[i], R[i] }; cnt += step; if (cnt >= 1.f) { cnt -= floorf_(cnt); f2 v = x * dg; v = v < -top ? -top : (v > top ? top : v); h = __builtin_elementwise_floor(v * q + half) * iq; }
      svfP(z0, h, a1, a2, a3, lp, bp); svfP(z1, lp, a1, a2, a3, y, bp); const f2 o = x + (y - x) * m; L[i] = o[0]; R[i] = o[1]; }
    c->hL = h[0]; c->hR = h[1]; c->cnt = cnt; svSave(&c->sv[0], z0); svSave(&c->sv[1], z1);
    return; }
  // Lo-fi (a compact sampler's lo-fi effect): Amount (bits and rate), Tone, Noise, Compress, Mix
  float amt = s[0], bits = linmap(amt, 14, 6), steps = fexp(bits * 0.693147181f) * 0.5f, step = expmap(1.f - amt, 6000.f, 44100.f) / SR, mix = s[4], noise = s[2] * s[2] * 0.03f * noiseGate(&c->ng, L, R, n), cmp = s[3];
  float a1, a2, a3, k; svf_coef(expmap(s[1], 800, 16000), 0.707f, &a1, &a2, &a3, &k);
  f2 h = { c->hL, c->hR }, y, bp; SvP z = svLoad(&c->sv[0]); float cnt = c->cnt, comp = c->comp, hiss = c->nz; const f2 m = f2s(mix), st = f2s(steps), is = f2s(1.f / steps), half = f2s(0.5f);
  for (i32 i = 0; i < n; i++) { const f2 x = { L[i], R[i] }, a = abs2(x);
    const float lvl = maxf(a[0], a[1]); comp += (lvl - comp) * (lvl > comp ? 0.01f : 0.0002f);
    cnt += step; if (cnt >= 1.f) { cnt -= floorf_(cnt); const float g = cmp > 0.001f ? 1.f / (1.f + cmp * 4.f * comp) * (1.f + cmp) : 1.f; h = __builtin_elementwise_floor(x * g * st + half) * is; }
    hiss += (frnd(&c->rng) - hiss) * 0.3f; const float nz = hiss * noise + (frnd(&c->rng) > 0.9996f ? frnd(&c->rng) * noise * 8.f : 0.f);
    svfP(z, h + nz, a1, a2, a3, y, bp); const f2 o = x + (y - x) * m; L[i] = o[0]; R[i] = o[1]; }
  c->hL = h[0]; c->hR = h[1]; c->cnt = cnt; c->comp = comp; c->nz = hiss; svSave(&c->sv[0], z);
}

/* ================= Phaser: Phase 90 ================= */
static NOINL void fx_phase90(Fx* f, float* L, float* R, i32 n) {
  PhaserSt* p = (PhaserSt*)f->st; float* s = f->s; float rate = expmap(s[0], 0.1f, 10.f), mix = s[1], fb = disc(s[2], 2) ? 0.0f : 0.35f;   // script logo: with feedback; block logo: without
  p->ph += rate * n / SR; if (p->ph >= 1.f) p->ph -= floorf_(p->ph);
  float lfo = 0.5f + 0.5f * fsin(6.28318531f * p->ph), fc = 250.f * fexp(lfo * 2.1f), tn = ftan(3.14159265f * fc / SR), a = (tn - 1.f) / (tn + 1.f);
  allPasses<4>(p, L, R, n, f2s(a), fb, 1.f - mix * 0.5f, mix * 0.5f);
}

/* ================= Limiter: lookahead, true peak, styles (Transparent, Punchy, Aggressive, Safe) ================= */
enum { LBUF = 2048 };
// One look-ahead gain: the lowest gain the last W samples asked for, averaged over W samples, so it is all the way down exactly when the peak it is for comes out
struct LimWin { float gq[LBUF], box[LBUF]; u32 qi[LBUF], qh, qt, t, bw, W; double sum; };
static void limWinSet(LimWin* l, u32 W) { if (W == l->W) return; l->W = W; l->qh = l->qt = 0; for (u32 k = 0; k < LBUF; k++) l->box[k] = 1.f; l->sum = (double)W; }
// a block of gains, in place. The state rides in locals: the queue's last value and its first one's time are looked at every sample
static NOINL void limWin(LimWin* l, float* g, i32 n) { enum { M = LBUF - 1 };
  u32 qh = l->qh, qt = l->qt, t = l->t, bw = l->bw; const u32 W = l->W; double sum = l->sum; const double iw = 1.0 / W; float* const gq = l->gq; u32* const qi = l->qi; float* const box = l->box;
  float back = qh != qt ? gq[(qt - 1) & M] : -1.f, held = qh != qt ? gq[qh & M] : 0.f; u32 due = qh != qt ? qi[qh & M] + W : 0;      // back: the newest one waiting; held: the lowest, until due
  for (i32 i = 0; i < n; i++, t++) { const float x = g[i];
    if (qh != qt && t == due) { qh++; if (qh != qt) { held = gq[qh & M]; due = qi[qh & M] + W; } }
    while (qh != qt && back >= x) { qt--; back = gq[(qt - 1) & M]; }
    if (qh == qt) { held = x; due = t + W; } gq[qt & M] = back = x; qi[qt & M] = t; qt++;
    sum += held - box[(bw - W) & M]; box[bw] = held; bw = (bw + 1) & M; g[i] = minf(1.f, (float)(sum * iw)); }
  l->qh = qh; l->qt = qt; l->t = t; l->bw = bw; l->sum = sum; }
struct LimSt { float b[2][LBUF]; u32 w; LimWin a, z; float rel, slow, rel2, h[2][2][12], d4[2][4], d2[2][256]; OvP os; StP ls; };
// the wave between the samples, a quarter, a half and three quarters of the way along: twelve-point windowed sinc filters, worked out once
static float TPK[3][6]; static i32 tpkReady = 0;   // the quarter and three-quarter ones mirror each other, so they are kept as their even and odd halves: TPK[0] ± TPK[2]; the half-way one is even
static void tpkInit() { double h[12]; for (i32 q = 0; q < 2; q++) { double sum = 0; for (i32 k = 0; k < 12; k++) { const double x = (k - 5) - (q + 1) * 0.25, px = 3.141592653589793 * x, w = x / 6.5, sn = dcos_(px - 1.5707963267948966); h[k] = (x == 0 ? 1 : sn / px) * (0.42 + 0.5 * dcos_(3.141592653589793 * w) + 0.08 * dcos_(6.283185307179586 * w)); sum += h[k]; }
    for (i32 k = 0; k < 6; k++) { TPK[q][k] = (float)((h[k] + h[11 - k]) * 0.5 / sum); if (!q) TPK[2][k] = (float)((h[k] - h[11 - k]) * 0.5 / sum); } } tpkReady = 1; }
enum { TPD = 6, LW2 = 32, TPH = 11 };   // how many samples late the detector is; the last stage's window; how far back its filters reach
// the wave's highest point TPD samples ago, between the samples as well as at them, for a block. x: each side, with the TPH samples before the block in front
static NOINL void tpeak(const float (*x)[MAXN + 16], float* pk, i32 n, float quiet) {
  float mx = 0.f; { f4 m = f4s(0.f); for (i32 i = 0; i < n + TPH; i += 4) m = max4(m, max4(abs4(ld4(x[0] + i)), abs4(ld4(x[1] + i)))); mx = maxf(maxf(m[0], m[1]), maxf(m[2], m[3])); }
  for (i32 i = 0; i < n; i += 4) st4(pk + i, max4(abs4(ld4(x[0] + i + 5)), abs4(ld4(x[1] + i + 5))));
  if (mx <= quiet) return;   // all under half the ceiling: it can't be reached in between either (the filters' weights add up to 1.7 at most)
  const f4 e0 = f4s(TPK[0][0]), e1 = f4s(TPK[0][1]), e2 = f4s(TPK[0][2]), e3 = f4s(TPK[0][3]), e4 = f4s(TPK[0][4]), e5 = f4s(TPK[0][5]), m0 = f4s(TPK[1][0]), m1 = f4s(TPK[1][1]), m2 = f4s(TPK[1][2]), m3 = f4s(TPK[1][3]), m4 = f4s(TPK[1][4]), m5 = f4s(TPK[1][5]),
    o0 = f4s(TPK[2][0]), o1 = f4s(TPK[2][1]), o2 = f4s(TPK[2][2]), o3 = f4s(TPK[2][3]), o4 = f4s(TPK[2][4]), o5 = f4s(TPK[2][5]);
  for (i32 c = 0; c < 2; c++) for (i32 i = 0; i < n; i += 4) { const float* b = x[c] + i;
    const f4 a0 = ld4(b), z0 = ld4(b + 11), a1 = ld4(b + 1), z1 = ld4(b + 10), a2 = ld4(b + 2), z2 = ld4(b + 9), a3 = ld4(b + 3), z3 = ld4(b + 8), a4 = ld4(b + 4), z4 = ld4(b + 7), a5 = ld4(b + 5), z5 = ld4(b + 6);
    const f4 s0 = a0 + z0, s1 = a1 + z1, s2 = a2 + z2, s3 = a3 + z3, s4 = a4 + z4, s5 = a5 + z5;
    const f4 e = s0 * e0 + s1 * e1 + s2 * e2 + s3 * e3 + s4 * e4 + s5 * e5, m = s0 * m0 + s1 * m1 + s2 * m2 + s3 * m3 + s4 * m4 + s5 * m5, o = (a0 - z0) * o0 + (a1 - z1) * o1 + (a2 - z2) * o2 + (a3 - z3) * o3 + (a4 - z4) * o4 + (a5 - z5) * o5;
    st4(pk + i, max4(ld4(pk + i), max4(abs4(m), abs4(e) + abs4(o)))); } }   // the larger of |e + o| and |e - o|
// what each sample asks for: down at once, back up at the release rate
static inline void limAsk(const float* pk, float* g, i32 n, float aim, i32 loose) {
  const f4 A = f4s(aim), one = f4s(1.f); for (i32 i = 0; i < n; i += 4) { const f4 p = ld4(pk + i); f4 t = p > A ? A / p : one; if (loose) t = t < one ? t * (one + f4s(0.06f) * (one - t)) : one; st4(g + i, t); } }
static inline float limSoft(float x) { const float a = fabsf_(x); return a <= 0.5f ? x : (x > 0.f ? 0.5f : -0.5f) * (1.f + fsat(2.f * a - 1.f)); }   // straight up to half way, then round
static inline float limSoftI(float x) { const float a = fabsf_(x); return a <= 0.5f ? 0.5f * a * a : 0.125f + 0.5f * (a - 0.5f) + 0.25f * fsatI(2.f * a - 1.f); }
INL f4 limSoft(f4 x) { const f4 a = abs4(x), y = f4s(1.f) + fsat(2.f * a - 1.f); return a <= f4s(0.5f) ? x : (x > f4s(0.f) ? f4s(0.5f) : f4s(-0.5f)) * y; }
INL f4 limSoftI(f4 x) { const f4 a = abs4(x); return a <= f4s(0.5f) ? 0.5f * a * a : 0.125f + 0.5f * (a - 0.5f) + 0.25f * fsatI(2.f * a - 1.f); }
static inline u32 limW(const Fx* f) { return (u32)clampf(expmap(f->s[3], 0.1f, 5.f) * 0.001f * SR * (f->mode == 1 ? 0.6f : 1.f), 1.f, (float)(LBUF / 2)); }   // the look-ahead in samples
static inline float limLate(const Fx* f) { const i32 tp = disc(f->s[4], 2), clip = f->mode == 1 || f->mode == 2; return (float)(limW(f) - 1 + (tp ? TPD : 0) + (clip ? 4 + (tp ? LW2 - 1 + TPD : 0) : 0)); }   // how late the sound comes out
// what the final clip takes away, at four times the rate; the untouched sound waits four samples for it. S: 0 hard, 1 half straight and then round, 2 round
template <i32 S> static NOINL void limClip(LimSt* l, float* yl, float* yr, i32 n, float aim) {
  auto cv = [](auto x) { return S == 0 ? clampf(x, -1.f, 1.f) : S == 1 ? limSoft(x) : fsat(x * 1.2f) * 0.83333333f; }; auto in = [](auto x) { return S == 0 ? clipI(x) : S == 1 ? limSoftI(x) : fsatI(x * 1.2f) * 0.69444444f; };
  Held<OvP> o = l->os; StpP ls = opStart(l->ls, in); f2 last = l->ls.x; const f2 ia = f2s(1.f / aim); f2 d0 = { l->d4[0][0], l->d4[1][0] }, d1 = { l->d4[0][1], l->d4[1][1] }, d2 = { l->d4[0][2], l->d4[1][2] }, d3 = { l->d4[0][3], l->d4[1][3] };
  for (i32 i = 0; i < n; i++) { const f2 y = { yl[i], yr[i] }; f4 u[2]; opUp<4>(o, y * ia, u);
    const f4 p0 = SHUF(cat2(last, last), u[0], 0, 4, 1, 6), p1 = SHUF(u[0], u[1], 1, 4, 3, 6), v0 = opStep(u[0], ls, cv, in) - f4s(0.5f) * (u[0] + p0), v1 = opStep(u[1], ls, cv, in) - f4s(0.5f) * (u[1] + p1); last = SHUF(u[1], u[1], 1, 3); u[0] = v0; u[1] = v1;
    const f2 q = d0 + opDown<4>(o, u) * f2s(aim); d0 = d1; d1 = d2; d2 = d3; d3 = y; yl[i] = q[0]; yr[i] = q[1]; }
  l->os = o; opStop(l->ls, ls); for (i32 c = 0; c < 2; c++) { l->d4[c][0] = d0[c]; l->d4[c][1] = d1[c]; l->d4[c][2] = d2[c]; l->d4[c][3] = d3[c]; } }
// params: Gain, Ceiling, Release, Lookahead, True peak
static NOINL void fx_limit(Fx* f, float* L, float* R, i32 n) {
  static float x[2][MAXN + 16], y[2][MAXN + 16], g[MAXN + 4], pk[MAXN + 4]; enum { M = LBUF - 1, D2M = 255 };
  LimSt* l = (LimSt*)f->st; float* s = f->s; const i32 st = f->mode, clip = st == 1 || st == 2, even = f->gen >= 2; if (!tpkReady) tpkInit();
  const float gain = db2lin(linmap(s[0], 0, 24)), ceil = db2lin(linmap(s[1], -12, 0)), relMs = expmap(s[2], 1, 1000); const i32 tp = disc(s[4], 2);
  const u32 W = limW(f); if (W != l->a.W) { limWinSet(&l->a, W); l->rel = 1.f; l->slow = 0.f; }
  if (!l->z.W) { limWinSet(&l->z, LW2); l->rel2 = 1.f; }
  const float relS = relMs * 0.001f * (st == 2 ? 0.35f : st == 3 ? 2.f : 1.f), ra = onepole(0.159154943f / relS), rb = onepole(0.159154943f / 0.03f), sa = onepole(0.159154943f / (relS * 3.f)), sr = onepole(0.159154943f / (relS * 8.f)); float mn = 1.f;
  const float aim = tp ? ceil * 0.987f : ceil; const u32 late = W - 1 + (tp ? TPD : 0), w0 = l->w; l->w += n;
  for (i32 c = 0; c < 2; c++) { const float* io = c ? R : L; cpy(x[c], l->h[0][c], TPH); cpyG(x[c] + TPH, io, n, gain); cpy(l->h[0][c], x[c] + n, TPH); for (i32 i = 0; i < 4; i++) x[c][TPH + n + i] = 0.f; }
  if (tp) tpeak(x, pk, n, aim * 0.5f); else for (i32 i = 0; i < n; i++) pk[i] = maxf(fabsf_(x[0][TPH + i]), fabsf_(x[1][TPH + i]));
  limAsk(pk, g, n, aim, clip);   // Punchy and Aggressive let a little through to the final clip
  { float rel = l->rel, slow = l->slow; if (even && st != 2) for (i32 i = 0; i < n; i++) { const float t = g[i]; rel = t < rel ? t : rel + (t - rel) * ra;
      const float red = 1.f - rel; slow += (red - slow) * (red > slow ? sa : sr); g[i] = minf(rel, 1.f - slow); }   // the newer design lets go slowly after a long push, so held bass stays clean, and at once after a short peak
    else for (i32 i = 0; i < n; i++) { const float t = g[i]; rel = t < rel ? t : rel + (t - rel) * ra; g[i] = rel; } l->rel = rel; l->slow = slow; }
  limWin(&l->a, g, n); for (i32 i = 0; i < n; i++) if (g[i] < mn) mn = g[i];
  for (i32 c = 0; c < 2; c++) { ringPut(l->b[c], M, w0, x[c] + TPH, n); ringGet(l->b[c], M, w0 - late, y[c] + TPH, n); mulG(y[c] + TPH, g, n); }
  if (clip) { (st == 1 ? limClip<0> : even ? limClip<1> : limClip<2>)(l, y[0] + TPH, y[1] + TPH, n, aim);
    if (tp) {   // the clip can leave new peaks between the samples: a short, clean second look catches them
      for (i32 c = 0; c < 2; c++) { cpy(y[c], l->h[1][c], TPH); cpy(l->h[1][c], y[c] + n, TPH); for (i32 i = 0; i < 4; i++) y[c][TPH + n + i] = 0.f; }
      tpeak(y, pk, n, aim * 0.5f); limAsk(pk, g, n, aim, 0); float rel2 = l->rel2; for (i32 i = 0; i < n; i++) { const float t = g[i]; rel2 = t < rel2 ? t : rel2 + (t - rel2) * rb; g[i] = rel2; } l->rel2 = rel2; limWin(&l->z, g, n);
      for (i32 c = 0; c < 2; c++) { ringPut(l->d2[c], D2M, w0, y[c] + TPH, n); ringGet(l->d2[c], D2M, w0 - (LW2 - 1 + TPD), y[c] + TPH, n); mulG(y[c] + TPH, g, n); } } }
  for (i32 i = 0; i < n; i++) { L[i] = clampf(y[0][TPH + i], -ceil, ceil); R[i] = clampf(y[1][TPH + i], -ceil, ceil); }   // the ceiling is never crossed
  f->vis[0] = lin2db(mn + 1e-9f);
}

/* ================= Multiband: three bands (Linkwitz-Riley 24 dB), Classic and Squash ================= */
// Each split is two equal stages in a row, both sides and both halves at once: { low left, low right, high left, high right }
struct XoC { f4 b0, b1, b2, a1, a2; };                  // what a split's filters are
struct XoZ { f4 x1, x2, m1, m2, y1, y2; };              // what they last took in, passed on halfway, and gave
struct MbSt { XoC c1, c2; XoZ z1, z2; f2 p0, p1, px1, px2, py1, py2; float env[3], lastF[2], g[3], up[3]; i32 init; };
INL f4 xoStep(const XoC& c, XoZ& z, f4 x) {
  const f4 m = c.b0 * x + c.b1 * z.x1 + c.b2 * z.x2 - c.a1 * z.m1 - c.a2 * z.m2, y = c.b0 * m + c.b1 * z.m1 + c.b2 * z.m2 - c.a1 * z.y1 - c.a2 * z.y2;
  z.x2 = z.x1; z.x1 = x; z.m2 = z.m1; z.m1 = m; z.y2 = z.y1; z.y1 = y; return y; }
static void mbXover(MbSt* m, float f1, float f2) {
  if (m->lastF[0] == f1 && m->lastF[1] == f2) return; m->lastF[0] = f1; m->lastF[1] = f2;
  for (i32 k = 0; k < 2; k++) { BQ l, h; l.on = h.on = 1; bq_set(&l, BQ_LP, k ? f2 : f1, 0.7071f, 0); bq_set(&h, BQ_HP, k ? f2 : f1, 0.7071f, 0); auto v = [](float a, float b) { return (f4){ a, a, b, b }; };
    (k ? m->c2 : m->c1) = { v(l.b0, h.b0), v(l.b1, h.b1), v(l.b2, h.b2), v(l.a1, h.a1), v(l.a2, h.a2) }; }
  // the low band's phase match: an LR4 low + high pair summed is exactly one 2nd-order allpass at the same corner
  float w = 6.28318531f * clampf(f2, 10.f, 0.45f * SR) / SR, al = fsin(w) / (2.f * 0.70710678f), a0 = 1.f + al;
  m->p1 = f2s(-2.f * fcos(w) / a0); m->p0 = f2s((1.f - al) / a0);
}
// a block into its bands: lo gets { left, right } of the low one, mh { middle left, middle right, high left, high right }
#ifdef __wasm_simd128__
static NOINL void mbSplit(MbSt* m, const float* L, const float* R, float ing, float* lo, float* mh, i32 n) {
  const XoC c1 = m->c1, c2 = m->c2; XoZ z1 = m->z1, z2 = m->z2; const f2 g = f2s(ing), p0 = m->p0, p1 = m->p1; f2 px1 = m->px1, px2 = m->px2, py1 = m->py1, py2 = m->py2;
  for (i32 i = 0; i < n; i++) { const f2 x = (f2){ L[i], R[i] } * g; const f4 a = xoStep(c1, z1, cat2(x, x)); st4(mh + 4 * i, xoStep(c2, z2, SHUF(a, a, 2, 3, 2, 3)));
    const f2 l = lo2(a), y = p0 * l + p1 * px1 + px2 - p1 * py1 - p0 * py2; px2 = px1; px1 = l; py2 = py1; py1 = y; st2(lo + 2 * i, y); }
  m->z1 = z1; m->z2 = z2; m->px1 = px1; m->px2 = px2; m->py1 = py1; m->py2 = py2; }
#else
// without SIMD: one side through one split at a time, which is as many numbers as there are registers
static NOINL void xoSide(const XoC& c, XoZ& z, i32 s, const float* x, i32 xs, float g, float* lo, i32 ls, float* hi, i32 hs, i32 n) {
  const float b0 = c.b0[0], b1 = c.b1[0], b2 = c.b2[0], a1 = c.a1[0], a2 = c.a2[0], h0 = c.b0[2], h1 = c.b1[2], h2 = c.b2[2], g1 = c.a1[2], g2 = c.a2[2]; const i32 t = s + 2;
  float x1 = z.x1[s], x2 = z.x2[s], m1 = z.m1[s], m2 = z.m2[s], y1 = z.y1[s], y2 = z.y2[s], n1 = z.m1[t], n2 = z.m2[t], q1 = z.y1[t], q2 = z.y2[t];
  for (i32 i = 0; i < n; i++) { const float v = x[i * xs] * g, m = b0 * v + b1 * x1 + b2 * x2 - a1 * m1 - a2 * m2, y = b0 * m + b1 * m1 + b2 * m2 - a1 * y1 - a2 * y2; m2 = m1; m1 = m; y2 = y1; y1 = y;
    const float k = h0 * v + h1 * x1 + h2 * x2 - g1 * n1 - g2 * n2, q = h0 * k + h1 * n1 + h2 * n2 - g1 * q1 - g2 * q2; n2 = n1; n1 = k; q2 = q1; q1 = q; x2 = x1; x1 = v; lo[i * ls] = y; hi[i * hs] = q; }
  z.x1[s] = z.x1[t] = x1; z.x2[s] = z.x2[t] = x2; z.m1[s] = m1; z.m2[s] = m2; z.y1[s] = y1; z.y2[s] = y2; z.m1[t] = n1; z.m2[t] = n2; z.y1[t] = q1; z.y2[t] = q2; }
static NOINL void mbSplit(MbSt* m, const float* L, const float* R, float ing, float* lo, float* mh, i32 n) {
  for (i32 s = 0; s < 2; s++) { xoSide(m->c1, m->z1, s, s ? R : L, 1, ing, lo + s, 2, mh + s, 4, n); xoSide(m->c2, m->z2, s, mh + s, 4, 1.f, mh + s, 4, mh + s + 2, 4, n);
    const float p0 = m->p0[s], p1 = m->p1[s]; float x1 = m->px1[s], x2 = m->px2[s], y1 = m->py1[s], y2 = m->py2[s];
    for (i32 i = 0; i < n; i++) { float* o = lo + s + 2 * i; const float l = *o, y = p0 * l + p1 * x1 + x2 - p1 * y1 - p0 * y2; x2 = x1; x1 = l; y2 = y1; y1 = y; *o = y; }
    m->px1[s] = x1; m->px2[s] = x2; m->py1[s] = y1; m->py2[s] = y2; } }
#endif
INL f4 mbLvl(const float* lo, const float* mh, i32 i) { const f4 l = abs4(ld4(lo + 2 * i)), h = abs4(ld4(mh + 4 * i)); return max4(SHUF(l, h, 0, 4, 6, 6), SHUF(l, h, 1, 5, 7, 7)); }   // the louder side of each band
INL f4 mbEnv(f4 env, f4 lv, f4 aA, f4 aR) { return lv + (env - lv) * (lv > env ? aA : aR); }
// the bands put together again, each one's gain moving in a straight line through the block
static NOINL void mbJoin(float* L, float* R, const float* lo, const float* mh, i32 n, const float* from, const float* step) {
  f2 a = f2s(from[0]); f4 b = { from[1], from[1], from[2], from[2] }; const f2 da = f2s(step[0]); const f4 db = { step[1], step[1], step[2], step[2] };
  for (i32 i = 0; i < n; i++) { a += da; b += db; const f4 q = ld4(mh + 4 * i) * b; const f2 y = ld2(lo + 2 * i) * a + lo2(q) + hi2(q); L[i] = y[0]; R[i] = y[1]; } }
enum { MBN = 64 };
static float mbLo[2 * MBN + 4], mbMh[4 * MBN];
// Classic params: Low xover, High xover, Threshold, Ratio, Below thr, Below ratio, Attack, Release, Low gain, Mid gain, High gain, Output
// Squash params:     Low xover, High xover, Depth, Time, Upward, Downward, In gain, Low gain, Mid gain, High gain, Out gain
static inline float mbCeil(float x) { const float T = 8.f, K = 4.f; float a = fabsf_(x); if (a <= T) return x; float y = T + K * fsat((a - T) / K); return x < 0 ? -y : y; }
static NOINL void fx_mband(Fx* f, float* L, float* R, i32 n) {
  MbSt* m = (MbSt*)f->st; float* s = f->s; const i32 squash = f->mode == 1;
  const float loHz = expmap(s[0], 60, 600), hiHz = expmap(s[1], 1000, 10000); mbXover(m, loHz, maxf(hiHz, loHz * 2.f));
  float thrA, rA, thrB, rB, atk, rel, gb[3], ing = 1.f, outg;
  if (squash) { float depth = s[2], tm = expmap(s[3], 0.1f, 10.f), up = s[4], dn = s[5];
    thrA = -24.f; rA = 1.f + 60.f * dn * depth; thrB = -40.f; rB = 1.f + 3.2f * up * depth; atk = 0.003f * tm; rel = 0.12f * tm;
    ing = db2lin(linmap(s[6], -24, 24)); for (i32 b = 0; b < 3; b++) gb[b] = db2lin(linmap(s[7 + b], -24, 24)); outg = db2lin(linmap(s[10], -24, 24)); }
  else { thrA = linmap(s[2], -60, 0); rA = expmap(s[3], 1, 20); thrB = linmap(s[4], -80, -20); rB = expmap(s[5], 1, 4); atk = expmap(s[6], 0.0005f, 0.1f); rel = expmap(s[7], 0.01f, 1.f);
    for (i32 b = 0; b < 3; b++) gb[b] = db2lin(linmap(s[8 + b], -24, 24)); outg = db2lin(linmap(s[11], -24, 24)); }
  const float aA = fexp(-1.f / (atk * SR)), aR = fexp(-1.f / (rel * SR)), slA = 1.f / rA - 1.f, slB = 1.f - 1.f / rB;
  f4 env = { m->env[0], m->env[1], m->env[2], 0.f }; const f4 vA = f4s(aA), vR = f4s(aR); float from[3], step[3];
  for (i32 o = 0; o < n; o += MBN) { const i32 nn = n - o < MBN ? n - o : MBN;
    // 1) split into bands and follow each band's level sample by sample
    mbSplit(m, L + o, R + o, ing, mbLo, mbMh, nn); for (i32 i = 0; i < nn; i++) env = mbEnv(env, mbLvl(mbLo, mbMh, i), vA, vR); for (i32 b = 0; b < 3; b++) m->env[b] = env[b];
    // 2) gain curve once per block (the logs and exps), ramped smoothly across it
    for (i32 b = 0; b < 3; b++) {
      float ld = lin2db(m->env[b] + 1e-9f), gd = 0;
      if (ld > thrA) gd = slA * (ld - thrA);                                   // downward above the top threshold
      else if (ld < thrB) gd = minf(slB * (thrB - ld), 30.f) * clampf((ld + 80.f) * 0.05f, 0.f, 1.f);   // upward below the bottom one, fading out from -60 to -80 dB: never lifts the noise floor or true silence
      // upward gain rises only at the release speed and falls at once: a note starting out of silence is never caught mid-lift (it used to jump up to +12 dB for a block)
      if (gd > 0.f) { const float ru = 1.f - fexp(-(float)nn / (rel * SR)); gd = m->up[b] + (gd - m->up[b]) * ru; } m->up[b] = maxf(gd, 0.f);
      f->vis[b] = gd;
      const float g1 = db2lin(gd) * gb[b] * outg; from[b] = m->init ? m->g[b] : g1; step[b] = (g1 - from[b]) / nn; m->g[b] = g1;
    }
    m->init = 1; mbJoin(L + o, R + o, mbLo, mbMh, nn, from, step);
  }
  // a ceiling far above any working level: with Input and the band and output gains all up and Downward off, the stack reaches +70 dB,
  // which the master would only cut off. Past +18 dBFS the output bends smoothly toward +21.6 dBFS; below it nothing changes.
  if (loudest(L, R, n, 0.f, 0) > 8.f) for (i32 i = 0; i < n; i++) { L[i] = mbCeil(L[i]); R[i] = mbCeil(R[i]); }
}

/* ================= Multiband dynamics: three bands, each with its own above and below thresholds ================= 
   Above the top threshold a band is pushed down (ratio above 1) or up (below 1); below the bottom one it is lifted (upward compression)
   or pushed further down (expansion). Amount scales every gain change, Time every attack and release. Subtle glue through to the
   over-the-top squash. Params (40 max):
   0 Low split, 1 High split, 2 Amount, 3 Time, 4 Output, 5 Knee (hard/soft), 6 Detect (peak/RMS), 7 Solo (off/low/mid/high),
   8 Low band (off/on), 9 High band (off/on), then per band b (Low, Mid, High) at 10 + 8b:
   Input, Above, Above ratio, Below, Below ratio, Attack, Release, Gain */
struct MbdSt { MbSt x; float env[3], ms[3], up[3], g[3]; i32 init; };
// the ratio knobs (the same maps as the app's labels): above, 0..0.2 expands (1:2 .. 1:1), then 1:1 .. 100:1, the top is infinite
static float mbdAboveSlope(float v) { if (v < 0.2f) { float r = 1.f / (1.f + (0.2f - v) / 0.2f); return 1.f / r - 1.f; } if (v >= 0.995f) return -1.f; return 1.f / expmap((v - 0.2f) / 0.8f, 1.f, 100.f) - 1.f; }
// below: the middle is 1:1; above the middle lifts quiet parts (upward compression up to 8:1), below it pushes them down (to 1:8, then a gate)
static float mbdBelowSlope(float v) { if (v >= 0.5f) return 1.f - 1.f / expmap((v - 0.5f) * 2.f, 1.f, 8.f); if (v <= 0.005f) return -60.f; return -(expmap((0.5f - v) * 2.f, 1.f, 8.f) - 1.f); }
static inline float mbdKnee(float over, float slope, float k) {   // gain in dB, for a level `over` dB past a threshold, with a soft knee k dB wide
  if (k <= 0.f) return over > 0.f ? slope * over : 0.f; if (over <= -0.5f * k) return 0.f; if (over < 0.5f * k) { float t = over + 0.5f * k; return slope * t * t / (2.f * k); } return slope * over; }
static NOINL void fx_mbd(Fx* f, float* L, float* R, i32 n) {
  MbdSt* m = (MbdSt*)f->st; float* s = f->s;
  const float loHz = expmap(s[0], 40, 1000), hiHz = expmap(s[1], 800, 12000); mbXover(&m->x, loHz, maxf(hiHz, loHz * 1.5f));
  const float mix = s[2], tm = expmap(s[3], 0.1f, 10.f), outg = db2lin(linmap(s[4], -24, 24)), knee = s[5] >= 0.5f ? 6.f : 0.f;
  const i32 rms = s[6] >= 0.5f, solo = (i32)(s[7] * 3.f + 0.5f), lowOn = s[8] >= 0.5f, highOn = s[9] >= 0.5f;
  float ing[3], thA[3], slA[3], thB[3], slB[3], aA[3], aR[3], relS[3], gb[3];
  for (i32 b = 0; b < 3; b++) { const float* q = s + 10 + 8 * b;
    ing[b] = db2lin(linmap(q[0], -24, 24)); thA[b] = linmap(q[1], -60, 0); slA[b] = mbdAboveSlope(q[2]); thB[b] = linmap(q[3], -80, 0); if (thB[b] > thA[b]) thB[b] = thA[b]; slB[b] = mbdBelowSlope(q[4]);
    float at = expmap(q[5], 0.0001f, 0.3f) * tm, rl = expmap(q[6], 0.01f, 3.f) * tm; relS[b] = rl; aA[b] = fexp(-1.f / (at * SR)); aR[b] = fexp(-1.f / (rl * SR)); gb[b] = db2lin(linmap(q[7], -24, 24)); }
  const float aMs = fexp(-1.f / (0.01f * SR));   // the RMS window: 10 ms
  const f4 vA = { aA[0], aA[1], aA[2], 0.f }, vR = { aR[0], aR[1], aR[2], 0.f }, vM = f4s(aMs), in4 = { ing[1], ing[1], ing[2], ing[2] }; const f2 in2 = f2s(ing[0]); float from[3], step[3];
  f4 env = { m->env[0], m->env[1], m->env[2], 0.f }, ms = { m->ms[0], m->ms[1], m->ms[2], 0.f };
  for (i32 o = 0; o < n; o += MBN) { const i32 nn = n - o < MBN ? n - o : MBN; mbSplit(&m->x, L + o, R + o, 1.f, mbLo, mbMh, nn);
    if (!lowOn || !highOn) for (i32 i = 0; i < nn; i++) { f2 l = ld2(mbLo + 2 * i), d = ld2(mbMh + 4 * i), h = ld2(mbMh + 4 * i + 2); if (!lowOn) { d += l; l = f2s(0.f); } if (!highOn) { d += h; h = f2s(0.f); } st2(mbLo + 2 * i, l); st4(mbMh + 4 * i, cat2(d, h)); }   // a band switched off joins the middle one
    for (i32 i = 0; i < nn; i++) { st2(mbLo + 2 * i, ld2(mbLo + 2 * i) * in2); st4(mbMh + 4 * i, ld4(mbMh + 4 * i) * in4); }
    if (rms) for (i32 i = 0; i < nn; i++) { const f4 l = ld4(mbLo + 2 * i), h = ld4(mbMh + 4 * i), a = SHUF(l, h, 0, 4, 6, 6), b = SHUF(l, h, 1, 5, 7, 7), q = (a * a + b * b) * f4s(0.5f); ms = q + (ms - q) * vM; env = mbEnv(env, sqrt4(ms * f4s(2.f)), vA, vR); }   // RMS reads a sine's peak level, like peak does
    else for (i32 i = 0; i < nn; i++) env = mbEnv(env, mbLvl(mbLo, mbMh, i), vA, vR);
    for (i32 b = 0; b < 3; b++) { m->env[b] = env[b]; m->ms[b] = ms[b]; }
    for (i32 b = 0; b < 3; b++) {
      const i32 live = b == 1 || (b == 0 ? lowOn : highOn);
      float ld = lin2db(m->env[b] + 1e-9f), gd = 0.f;
      if (live) { gd = mbdKnee(ld - thA[b], slA[b], knee) + mbdKnee(thB[b] - ld, slB[b], knee); 
        if (gd > 0.f) gd = minf(gd, 30.f) * clampf((ld + 80.f) * 0.05f, 0.f, 1.f);   // lifts fade out from -60 to -80 dB: silence and the noise floor stay put
        gd = maxf(gd, -60.f);
        if (gd > 0.f) { const float ru = 1.f - fexp(-(float)nn / (relS[b] * SR)); gd = m->up[b] + (gd - m->up[b]) * ru; } m->up[b] = maxf(gd, 0.f); }   // a lift rises at the release speed: a note out of silence is never caught mid-lift
      f->vis[b] = gd; f->vis[3 + b] = live ? ld : -120.f;
      float g1 = live ? (1.f - mix) / ing[b] + mix * db2lin(gd) * gb[b] * outg : 0.f; if (solo && solo - 1 != b) g1 = 0.f;   // Mix blends each band with its own dry part: in phase, so no comb filtering at the splits
      from[b] = m->init ? m->g[b] : g1; step[b] = (g1 - from[b]) / nn; m->g[b] = g1;
    }
    m->init = 1; mbJoin(L + o, R + o, mbLo, mbMh, nn, from, step);
  }
}

/* ================= Tape: Studio, Cassette, Worn ================= */
enum { TBL = 8192 };
struct TapeSt { OvP os, dry; f2 em, de, lp, hp, x1, x2, y1, y2; float dl[2 * TBL], b[2 * TBL + 8]; u32 w; float wph, fph, wn, wnz, drop; u32 rng; BQ2 bump; float lastBump, ng; };   // the rings hold { left, right }; b's first few again at its end
static const float TAPEW = 0.0025f;   // how far the wow pulls the tape, in seconds
static inline float tapeLate(const Fx* f) { return (0.006f + f->s[2] * (f->mode == 0 ? 1.f : f->mode == 1 ? 2.2f : 3.5f) * TAPEW * 0.5f) * SR; }   // from one head to the other, at the middle of the wow
// params: Drive, Bump, Wow, Flutter, Hiss, Tone, Mix, Output
static NOINL void fx_tape(Fx* f, float* L, float* R, i32 n) {
  TapeSt* t = (TapeSt*)f->st; float* s = f->s; const i32 m = f->mode;
  float dg = db2lin(linmap(s[0], -6, 24)), wow = s[2] * (m == 0 ? 1.f : m == 1 ? 2.2f : 3.5f), flt = s[3] * (m == 0 ? 1.f : 2.f), hiss = s[4] * s[4] * (m == 1 ? 0.012f : 0.005f) * noiseGate(&t->ng, L, R, n);
  float lpHz = expmap(1.f - s[5], 3000.f, 20000.f) * (m == 0 ? 1.f : m == 1 ? 0.6f : 0.4f), mix = s[6], og = db2lin(linmap(s[7], -12, 12));
  float bump = s[1] * 6.f; if (bump != t->lastBump) { t->lastBump = bump; bq2Set(&t->bump, BQ_PEAK, 75.f, 0.9f, bump); }
  const float emA = onepole(2500.f), lpA = onepole(lpHz), hpA = onepole(25.f), base = 0.006f * SR, wD = wow * TAPEW * SR, fD = flt * 0.0003f * SR, idg = 1.f / sqrtf_(dg), mid = tapeLate(f);
  static float dt[MAXN + 4], wz[MAXN + 4], fp[MAXN + 4], dk[MAXN], nz[2 * MAXN], q[2 * MAXN + 16]; const u32 w0 = t->w; t->w = (w0 + (u32)n) & (TBL - 1);
  { float wph = t->wph, fph = t->fph, wn = t->wn, wnz = t->wnz, drop = t->drop; u32 r = t->rng;   // the motor and the hiss
    for (i32 i = 0; i < n; i++) { wph += 0.45f / SR; if (wph >= 1.f) wph -= 1.f; fph += 8.f / SR; if (fph >= 1.f) fph -= 1.f; dt[i] = wph; fp[i] = fph;
      if ((i & 31) == 0) wn = frnd(&r); wnz += (wn - wnz) * 0.0015f; wz[i] = wnz;
      if (m == 2 && frnd(&r) > 0.99995f) drop = 1.f; drop *= 0.9993f; dk[i] = og * (1.f - 0.8f * drop);   // worn tape: the odd dropout
      nz[2 * i] = frnd(&r) * hiss; nz[2 * i + 1] = frnd(&r) * hiss; }
    t->wph = wph; t->fph = fph; t->wn = wn; t->wnz = wnz; t->drop = drop; t->rng = r; }
  const f4 tau = f4s(6.28318531f), half = f4s(0.5f); for (i32 i = 0; i < n; i += 4) st4(dt + i, f4s(base) + f4s(wD) * (half + half * fsin4(tau * ld4(dt + i)) + f4s(0.4f) * ld4(wz + i)) + f4s(fD) * fsin4(tau * ld4(fp + i)));
  { OvP o = t->os; const BQ2 k = t->bump; const f2 b0 = f2s(k.b0), b1 = f2s(k.b1), b2 = f2s(k.b2), a1 = f2s(k.a1), a2 = f2s(k.a2), a = f2s(emA), g = f2s(dg), ig = f2s(idg), h = f2s(0.5f); f2 em = t->em, de = t->de, x1 = t->x1, x2 = t->x2, y1 = t->y1, y2 = t->y2;
    for (i32 i = 0; i < n; i++) { const f2 x = { L[i], R[i] }; em += (x - em) * a; f4 u[2]; opUp<4>(o, (x + (x - em)) * g, u); u[0] = fsat(u[0]); u[1] = fsat(u[1]); f2 v = opDown<4>(o, u) * ig; de += (v - de) * a; v = de + (v - de) * h;
      const f2 y = b0 * v + b1 * x1 + b2 * x2 - a1 * y1 - a2 * y2; x2 = x1; x1 = v; y2 = y1; y1 = y; st2(t->b + 2 * ((w0 + (u32)i) & (TBL - 1)), y + ld2(nz + 2 * i)); }
    cpy(t->b + 2 * TBL, t->b, 8); t->os = o; t->em = em; t->de = de; t->x1 = x1; t->x2 = x2; t->y1 = y1; t->y2 = y2; }
  if (mix < 0.9995f) {   // the untouched side waits as long as the tape (at the middle of its wow)
    Held<OvP> o = t->dry; for (i32 i = 0; i < n; i++) st2(q + 2 * i, opDry<4>(o, (f2){ L[i], R[i] })); t->dry = o; ringPut(t->dl, 2 * TBL - 1, 2 * w0, q, 2 * n);
    if (mix > 0.f) { const i32 k = (i32)mid; const float x = mid - (float)k; const f4 w = f4s(minf(1.f, mix * 200.f)); ringGet(t->dl, 2 * TBL - 1, 2 * (w0 - (u32)k - 2u), q, 2 * n + 6);
      for (i32 i = 0; i < n; i += 2) { f4 d = { L[i], R[i], L[i + 1], R[i + 1] }; d += (cubic(ld4(q + 2 * i), ld4(q + 2 * i + 2), ld4(q + 2 * i + 4), ld4(q + 2 * i + 6), f4s(x)) - d) * w; L[i] = d[0]; R[i] = d[1]; if (i + 1 < n) { L[i + 1] = d[2]; R[i + 1] = d[3]; } } } }
  f2 lp = t->lp, hp = t->hp; const f2 la = f2s(lpA), ha = f2s(hpA), mx = f2s(mix);
  for (i32 i = 0; i < n; i++) { const float d = dt[i]; const i32 k = (i32)d; const float* b = t->b + 2 * ((w0 + (u32)(i - k - 2)) & (TBL - 1)); const f4 p = ld4(b), c = ld4(b + 4);   // two before, one before | here, one after
    f2 y = cubic(lo2(p), hi2(p), lo2(c), hi2(c), f2s(d - (float)k)); lp += (y - lp) * la; y = lp; hp += (y - hp) * ha; y = (y - hp) * f2s(dk[i]); const f2 dry = { L[i], R[i] }; y = dry + (y - dry) * mx; L[i] = y[0]; R[i] = y[1]; }
  t->lp = lp; t->hp = hp;
}

/* ================= Gate ================= */
struct GateSt { float env, g, hold; i32 open; };
// params: Threshold, Range, Attack, Hold, Release, Hysteresis
static NOINL void fx_gate(Fx* f, float* L, float* R, i32 n, const float* kL, const float* kR) {
  GateSt* g = (GateSt*)f->st; float* s = f->s;
  float thr = linmap(s[0], -80, 0), floorG = db2lin(-linmap(s[1], 0, 80)), atk = expmap(s[2], 0.05f, 50.f) * 0.001f, holdN = linmap(s[3], 0, 500) * 0.001f * SR, rel = expmap(s[4], 5.f, 2000.f) * 0.001f, hy = linmap(s[5], 0, 12);
  const float eA = fexp(-1.f / (0.0005f * SR)), eR = fexp(-1.f / (0.02f * SR)), gA = 1.f - fexp(-1.f / (atk * SR)), gR = 1.f - fexp(-1.f / (rel * SR));
  const float *a = kL ? kL : L, *b = kR ? kR : R; float *lv = lvBuf; for (i32 i = 0; i < n; i += 4) st4(lv + i, max4(abs4(ld4(a + i)), abs4(ld4(b + i))));
  { float env = g->env; for (i32 i = 0; i < n; i++) { const float x = lv[i]; env = x + (env - x) * (x > env ? eA : eR); lv[i] = env; } g->env = env; }
  for (i32 i = 0; i < n; i += 4) st4(lv + i, lin2db4(ld4(lv + i) + f4s(1e-9f)));
  { float w = g->g, hold = g->hold; i32 open = g->open; const float shut = thr - hy;
    for (i32 i = 0; i < n; i++) { const float ld = lv[i]; if (ld > thr) { open = 1; hold = holdN; } else if (ld < shut) { if (hold > 0) hold -= 1.f; else open = 0; } const float tgt = open ? 1.f : floorG; w += (tgt - w) * (tgt > w ? gA : gR); lv[i] = w; }
    g->g = w; g->hold = hold; g->open = open; }
  mulG(L, lv, n); mulG(R, lv, n);
  f->vis[0] = lin2db(g->g + 1e-9f);
}

/* ================= Disperser: a chain of identical allpasses smears a band in time (zaps, lasers, thicker transients) ================= */
enum { DSPN = 48 };
// h1/h2[k] is the input history of stage k, which is also the output history of stage k-1: one shared pair per link,
// so each allpass costs two multiplies (y = a2(x - y2) + a1(x1 - y1) + x2). Both channels run side by side.
struct DispSt { float h1[DSPN + 1][2], h2[DSPN + 1][2]; };
struct DspZ { f2 x1, x2, y1, y2; };
INL f2 dspStep(DspZ& z, f2 x, f2 a1, f2 a2) { const f2 y = a2 * (x - z.y2) + a1 * (z.x1 - z.y1) + z.x2; z.x2 = z.x1; z.x1 = x; z.y2 = z.y1; z.y1 = y; return y; }
struct DspIn { f2 x1, x2; };   // what went into the next stage before this block (its own link already holds the end of it)
static NOINL void dspOne(DspIn& in, float (*h1)[2], float (*h2)[2], float c1, float c2, float* L, float* R, i32 n) {
  DspZ z = { in.x1, in.x2, ld2(h1[1]), ld2(h2[1]) }; const f2 a1 = f2s(c1), a2 = f2s(c2); in = { z.y1, z.y2 };
  for (i32 i = 0; i < n; i++) { const f2 y = dspStep(z, (f2){ L[i], R[i] }, a1, a2); L[i] = y[0]; R[i] = y[1]; }
  st2(h1[0], z.x1); st2(h2[0], z.x2); st2(h1[1], z.y1); st2(h2[1], z.y2); }
// 2V stages in step: each works one sample behind the stage before it, so they all run side by side. n is at least 2V.
// A vector holds stage v and stage v + V, so what goes into one vector is simply what the one before it last gave (only the first needs putting together)
template <i32 V> static NOINL void dspRun(DspIn& in, float (*h1)[2], float (*h2)[2], float c1, float c2, float* L, float* R, i32 n) {
  enum { S = 2 * V }; const f2 b1 = f2s(c1), b2 = f2s(c2); const f4 a1 = f4s(c1), a2 = f4s(c2); DspZ z[S]; f2 t[S + 1], m[S];
  for (i32 s = 0; s < S; s++) z[s] = { ld2(h1[s]), ld2(h2[s]), ld2(h1[s + 1]), ld2(h2[s + 1]) };
  z[0].x1 = in.x1; z[0].x2 = in.x2; in = { z[S - 1].y1, z[S - 1].y2 };
  for (i32 i = 0; i < S - 1; i++) t[i] = (f2){ L[i], R[i] };
  for (i32 s = 0; s < S - 1; s++) for (i32 i = 0; i < S - 1 - s; i++) t[i] = dspStep(z[s], t[i], b1, b2);   // the first ones get their head start
  f4 x1[V], x2[V], y1[V], y2[V]; for (i32 v = 0; v < V; v++) { const DspZ &a = z[v], &b = z[v + V]; x1[v] = cat2(a.x1, b.x1); x2[v] = cat2(a.x2, b.x2); y1[v] = cat2(a.y1, b.y1); y2[v] = cat2(a.y2, b.y2); }
  // one sample: a, c hold the last input and output, b, d the ones before; those give way to the new ones, so the two pairs change places every sample
  auto step = [&](f4* a, f4* b, f4* c, f4* d, i32 i) INLAM { const f4 q = { L[i], R[i], 0.f, 0.f }, first = SHUF(q, c[V - 1], 0, 1, 4, 5);
    for (i32 v = V - 1; v >= 0; v--) { const f4 x = v ? c[v - 1] : first, y = a2 * (x - d[v]) + a1 * (a[v] - c[v]) + b[v]; b[v] = x; d[v] = y; }
    L[i - S + 1] = d[V - 1][2]; R[i - S + 1] = d[V - 1][3]; };
  i32 i = S - 1; for (; i + 2 <= n; i += 2) { step(x1, x2, y1, y2, i); step(x2, x1, y2, y1, i + 1); }
  if (i < n) { step(x1, x2, y1, y2, i); for (i32 v = 0; v < V; v++) { f4 q = x1[v]; x1[v] = x2[v]; x2[v] = q; q = y1[v]; y1[v] = y2[v]; y2[v] = q; } }
  for (i32 v = 0; v < V; v++) { z[v] = { lo2(x1[v]), lo2(x2[v]), lo2(y1[v]), lo2(y2[v]) }; z[v + V] = { hi2(x1[v]), hi2(x2[v]), hi2(y1[v]), hi2(y2[v]) }; }
  for (i32 s = 0; s < S; s++) m[s] = z[s].y1;
  for (i32 s = 1; s < S; s++) { f2 x = m[s - 1]; for (i32 i = 1; i <= s; i++) { const f2 y = dspStep(z[s], x, b1, b2); x = t[i]; t[i] = y; } }   // and the later ones catch up
  for (i32 i = 1; i < S; i++) { L[n - S + i] = t[i][0]; R[n - S + i] = t[i][1]; }
  st2(h1[0], z[0].x1); st2(h2[0], z[0].x2); for (i32 s = 0; s < S; s++) { st2(h1[s + 1], z[s].y1); st2(h2[s + 1], z[s].y2); } }
// params: Amount, Frequency, Pinch, Mix
static NOINL void fx_disp(Fx* f, float* L, float* R, i32 n) {
  DispSt* d = (DispSt*)f->st; float* s = f->s; float st = 1.f + s[0] * (DSPN - 1); i32 ns = (i32)st; float frac = st - ns; if (ns >= DSPN) { ns = DSPN; frac = 0; }
  float fc = expmap(s[1], 20, 20000), Q = expmap(s[2], 0.2f, 8.f), mix = s[3];
  if (mix < 0.0005f) return;
  float w = 6.28318531f * clampf(fc, 20.f, 0.45f * SR) / SR, al = fsin(w) / (2.f * Q), a0 = 1.f + al, a1 = -2.f * fcos(w) / a0, a2 = (1.f - al) / a0;
  float (*h1)[2] = d->h1, (*h2)[2] = d->h2; i32 k = 0; DspIn in = { ld2(h1[0]), ld2(h2[0]) }; cpy(wetL, L, n); cpy(wetR, R, n);
  if (n >= 8) { if (SIMD) for (; k + 8 <= ns; k += 8) dspRun<4>(in, h1 + k, h2 + k, a1, a2, wetL, wetR, n); for (; k + 2 <= ns; k += 2) dspRun<1>(in, h1 + k, h2 + k, a1, a2, wetL, wetR, n); }
  for (; k < ns; k++) dspOne(in, h1 + k, h2 + k, a1, a2, wetL, wetR, n);
  const f4 m = f4s(mix), fr = f4s(frac);
  if (frac > 0.f) { float pL[MAXN], pR[MAXN]; cpy(pL, wetL, n); cpy(pR, wetR, n); dspOne(in, h1 + ns, h2 + ns, a1, a2, wetL, wetR, n);   // between two counts the last stage fades in
    for (i32 i = 0; i < n; i += 4) { const f4 a = ld4(pL + i), b = ld4(pR + i); st4(wetL + i, a + (ld4(wetL + i) - a) * fr); st4(wetR + i, b + (ld4(wetR + i) - b) * fr); } }
  for (i32 i = 0; i < n; i += 4) { const f4 a = ld4(L + i), b = ld4(R + i); st4n(L + i, a + (ld4(wetL + i) - a) * m, n - i); st4n(R + i, b + (ld4(wetR + i) - b) * m, n - i); }
}

/* ================= Utility: bass mono (added to the original; extra param 3) ================= */
struct UtilSt { float z1, z2; };
static NOINL void fx_util2(Fx* f, float* L, float* R, i32 n) {
  UtilSt* u = (UtilSt*)f->st; if (!u || f->s[3] < 0.001f) return; float a = onepole(expmap(f->s[3], 20, 500));
  for (i32 i = 0; i < n; i++) { float m = (L[i] + R[i]) * 0.5f, sd = (L[i] - R[i]) * 0.5f, lo = op1(&u->z2, op1(&u->z1, sd, a), a); sd -= lo; L[i] = m + sd; R[i] = m - sd; }
}
