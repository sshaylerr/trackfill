/* ================= effect modes (second generation) =================
   Included into engine.cpp after the original effects. Mode 0 of every original effect is its original algorithm, untouched,
   so saved projects sound the same. Every mode reads its own parameter layout (all 0..1, mapped here; model.js holds the
   names, ranges and display formats, and must match). First-pass models built from how the originals are known to behave;
   they get tuned against measured captures later. */

static inline float fsat(float x) { if (x > 3.f) return 1.f; if (x < -3.f) return -1.f; float x2 = x * x; return x * (27.f + x2) / (27.f + 9.f * x2); }   // cheap tanh
static inline float frnd(u32* s) { u32 x = *s ? *s : 0x9e3779b9u; x ^= x << 13; x ^= x >> 17; x ^= x << 5; *s = x; return (float)x * 4.6566129e-10f - 1.f; }
static inline float op1(float* z, float x, float a) { *z += (x - *z) * a; return *z; }   // one-pole low-pass, a = onepole(hz)

/* ---------- small biquad (direct form I, per channel) for the newer effects ---------- */
struct BQ2 { float b0, b1, b2, a1, a2, x1[2], x2[2], y1[2], y2[2]; };
static void bq2Set(BQ2* q, i32 type, float f, float Q, float gdb) { BQ t; t.on = 1; bq_set(&t, type, f, Q, gdb); q->b0 = t.b0; q->b1 = t.b1; q->b2 = t.b2; q->a1 = t.a1; q->a2 = t.a2; }
static inline float bq2(BQ2* q, i32 c, float x) { float y = q->b0 * x + q->b1 * q->x1[c] + q->b2 * q->x2[c] - q->a1 * q->y1[c] - q->a2 * q->y2[c]; q->x2[c] = q->x1[c]; q->x1[c] = x; q->y2[c] = q->y1[c]; q->y1[c] = y; return y; }

/* ================= Compressor: Opto, FET, VCA ================= */
struct Comp2St { float env, charge, fb, z[2], hz[2]; SVF hp; float dc[2], dcy[2]; };
// gain computer with a soft knee: returns gain change in dB (<= 0)
static inline float gcomp(float ldb, float thr, float ratio, float knee) {
  float o = ldb - thr, sl = 1.f / ratio - 1.f;
  if (knee > 0.f && 2.f * fabsf_(o) <= knee) return sl * (o + knee * 0.5f) * (o + knee * 0.5f) / (2.f * knee);
  return o > 0.f ? sl * o : 0.f;
}
// Opto (an optical-cell leveller): params Peak reduction, Gain, Mode (comp/limit), Emphasis, Mix, Tube
static NOINL void fx_opto(Fx* f, float* L, float* R, i32 n) {
  Comp2St* c = (Comp2St*)f->st; float* s = f->s;
  float thr = -6.f - 42.f * s[0], mk = db2lin(linmap(s[1], 0, 30)), ratio = disc(s[2], 2) ? 14.f : 3.2f, emph = s[3], mix = s[4], tube = s[5];
  const float dcA = 1.f - 6.28318531f * 10.f / SR, aA = fexp(-1.f / (0.010f * SR)), lpA = onepole(1500.f), chUp = 1.f / (1.2f * SR), chDn = 1.f / (5.f * SR);
  float g0 = 0;
  for (i32 i = 0; i < n; i++) {
    float xl = L[i], xr = R[i];
    float el = xl + emph * 2.f * (xl - op1(&c->z[0], xl, lpA)), er = xr + emph * 2.f * (xr - op1(&c->z[1], xr, lpA));   // emphasis: highs push the cell harder
    float gr = gcomp(lin2db(maxf(fabsf_(el), fabsf_(er)) + 1e-9f), thr, ratio, 10.f);
    c->charge += (gr < -3.f ? (1.f - c->charge) * chUp * 3.f : -c->charge * chDn);   // the cell "remembers" heavy compression
    float relS = 0.06f + 1.9f * c->charge, aR = fexp(-1.f / (relS * SR));             // two-stage feel: quick at first, slower after hard work
    c->env = gr < c->env ? gr + (c->env - gr) * aA : gr + (c->env - gr) * aR;
    float g = db2lin(c->env) * mk, yl = xl * g, yr = xr * g;
    if (tube > 0.001f) { float k = 1.f + 2.f * tube; yl += (fsat(yl * k + 0.15f * tube) - fsat(0.15f * tube)) / k * tube - yl * tube; yr += (fsat(yr * k + 0.15f * tube) - fsat(0.15f * tube)) / k * tube - yr * tube; }
    { float x = yl; yl = x - c->dc[0] + dcA * c->dcy[0]; c->dc[0] = x; c->dcy[0] = yl; x = yr; yr = x - c->dc[1] + dcA * c->dcy[1]; c->dc[1] = x; c->dcy[1] = yr; }   // tube asymmetry adds a little DC: blocked on the wet part only, so Mix 0 is the dry sound exactly
    L[i] = xl + (yl - xl) * mix; R[i] = xr + (yr - xr) * mix; if (c->env < g0) g0 = c->env;
  }
  f->vis[0] = c->env;
}
// FET (a fast FET limiting amplifier): params Input, Output, Attack, Release, Ratio (4/8/12/20/All), Mix. Feedback detection, colour grows with gain reduction.
static NOINL void fx_fet(Fx* f, float* L, float* R, i32 n) {
  Comp2St* c = (Comp2St*)f->st; float* s = f->s;
  float in = db2lin(linmap(s[0], 0, 36)), out = db2lin(linmap(s[1], -24, 12)), atk = expmap(s[2], 0.00002f, 0.0008f), rel = expmap(s[3], 0.05f, 1.1f), mix = s[5];
  i32 r = disc(s[4], 5); const float ratios[5] = { 4.f, 8.f, 12.f, 20.f, 30.f }; float ratio = ratios[r], knee = r == 4 ? 0.f : 3.f, thr = -24.f;
  const float aA = fexp(-1.f / (atk * SR)), aR = fexp(-1.f / (rel * SR));
  for (i32 i = 0; i < n; i++) {
    float xl = L[i], xr = R[i];
    float gr = gcomp(lin2db(c->fb + 1e-9f), thr, ratio, knee);
    if (r == 4) gr *= 1.25f;                                                              // all buttons: over-compresses and bites
    c->env = gr < c->env ? gr + (c->env - gr) * aA : gr + (c->env - gr) * aR;
    float g = db2lin(c->env) * in, yl = xl * g, yr = xr * g, d = clampf(-c->env / 18.f, 0.f, 1.f) * (r == 4 ? 1.6f : 0.6f);
    if (d > 0.f) { float k = 1.f + 2.f * d; yl += (fsat(yl * k) / k - yl) * d; yr += (fsat(yr * k) / k - yr) * d; }
    c->fb = maxf(fabsf_(yl), fabsf_(yr));
    yl *= out; yr *= out; L[i] = xl + (yl - xl) * mix; R[i] = xr + (yr - xr) * mix;
  }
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
  for (i32 i = 0; i < n; i++) {
    float xl = kL ? kL[i] : L[i], xr = kR ? kR[i] : R[i];
    if (hpOn) { float lp, bp; svf_tick(&c->hp, 0, xl, a1, a2, a3, &lp, &bp); xl = xl - k * bp - lp; svf_tick(&c->hp, 1, xr, a1, a2, a3, &lp, &bp); xr = xr - k * bp - lp; }
    float gr = gcomp(lin2db(maxf(fabsf_(xl), fabsf_(xr)) + 1e-9f), thr, ratio, 3.f);
    c->charge += gr < -2.f ? (1.f - c->charge) * chUp : -c->charge * chDn;
    float relS = ri < 4 ? rels[ri] : 0.12f + 1.1f * c->charge, aR = fexp(-1.f / (relS * SR));   // Auto: longer release after sustained compression
    c->env = gr < c->env ? gr + (c->env - gr) * aA : gr + (c->env - gr) * aR;
    float g = db2lin(c->env) * mk, w = mix * g + (1.f - mix); L[i] *= w; R[i] *= w;
  }
  f->vis[0] = c->env;
}

/* ================= EQ: Passive, Punch, Console ================= */
struct EQ2St { BQ2 q[7]; float og, drive; float dc[2], dcy[2]; OvS os[2]; };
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
static NOINL void fx_eq2(Fx* f, float* L, float* R, i32 n) {
  EQ2St* e = (EQ2St*)f->st; i32 dirty = 0;
  for (i32 i = 0; i < NPARAM; i++) if (f->s[i] != f->last[i]) { dirty = 1; f->last[i] = f->s[i]; }
  if (dirty) eq2Coef(f, e);
  const float dcA = 1.f - 6.28318531f * 10.f / SR; const i32 nb = f->mode == 1 ? 4 : 5; const float k = 1.f + 3.f * e->drive, bias = 0.1f * e->drive, z = fsat(bias), ik = 1.f / k;
  for (i32 c = 0; c < 2; c++) { float* x = c ? R : L;
    for (i32 i = 0; i < n; i++) { float y = x[i]; for (i32 b = 0; b < nb; b++) y = bq2(&e->q[b], c, y);
      if (e->drive > 0.001f) {   // the colour: what the curve adds, worked out at twice the rate and with its DC removed, then laid over the untouched sound
        float u[2]; ovUp(&e->os[c], 2, y, u); for (i32 j = 0; j < 2; j++) u[j] = (fsat(u[j] * k + bias) - z) * ik - u[j];
        const float r = ovDown(&e->os[c], 2, u) * e->drive, o = r - e->dc[c] + dcA * e->dcy[c]; e->dc[c] = r; e->dcy[c] = o; y += o; }
      x[i] = y * e->og; } }
}

/* ================= Filter: Ladder, Diode, Screamer, Morph, Formant, Comb ================= */
enum { CBL = 4096 };
struct Filt2St { float st[2][4], hpf[2]; SVF sv[2], fm[3]; OvS os[2], dry[2]; float cb[2][CBL]; u32 cw; float cz[2]; float ph, fol, dl; };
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
static inline float filtDrive(Filt2St* t, i32 c, float x, float dg, float dw, float mk, float mix, float* dry) {
  if (dw <= 0.f) return x; float u[4]; ovUp(&t->os[c], 4, x * dg + 1e-18f, u); for (i32 j = 0; j < 4; j++) u[j] = fsat(u[j]);
  const float y = ovDown(&t->os[c], 4, u) * mk; if (mix < 0.9995f) *dry = ovLate(&t->dry[c], 4, x, dw); return dw < 1.f ? x + (y - x) * dw : y; }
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
    for (i32 c = 0; c < 2; c++) { float* x = c ? R : L;
      for (i32 i = 0; i < n; i++) { const float raw = x[i]; float dry = raw, in = filtDrive(t, c, raw, dg, dw, 1.f, mix, &dry), y = 0;
        for (i32 k = 0; k < 3; k++) { float lp, bp; svf_tick(&t->fm[k], c, in, co[k][0], co[k][1], co[k][2], &lp, &bp); y += bp * co[k][3] * FG[k] * 5.f; }   // three narrow bands pass little energy: +10 dB brings the vowel up to the dry level
        x[i] = mix <= 0.f ? raw : dry + (y - dry) * mix; } }
    return; }
  // analog models (1 Ladder, 2 Diode, 3 Screamer, 4 Morph): Cutoff, Resonance, Drive, Type/Morph, Mix, Rate, Depth, Env, Bass
  float oct = filtMotion(t, f, expmap(s[5], 0.05f, 20.f), s[6] * 4.f, linmap(s[7], -1, 1), disc(s[m == 1 ? 9 : 8], 8), L, R, n);
  float fc = clampf(expmap(s[0], 20, 20000) * fexp(oct * 0.693147181f), 20.f, 0.42f * SR), res = s[1], dg = db2lin(linmap(s[2], 0, 24)), mix = s[4], mkup = 1.f / (1.f + 0.25f * (dg - 1.f));
  if (m == 4) {   // Morph (SEM-like 12 dB state-variable): low-pass through notch to high-pass
    float a1, a2, a3, k; svf_coef(fc, 0.5f + res * res * 19.5f, &a1, &a2, &a3, &k); const float mo = s[3], dw = filtDw(s[2]);
    for (i32 c = 0; c < 2; c++) { float* x = c ? R : L;
      for (i32 i = 0; i < n; i++) { const float raw = x[i]; float dry = raw, in = filtDrive(t, c, raw, dg, dw, mkup * 1.2f, mix, &dry), lp, bp; svf_tick(&t->sv[0], c, in, a1, a2, a3, &lp, &bp); float hp = in - k * bp - lp;
        float y = mo < 0.5f ? lp * (1.f - 2.f * mo) + (lp + hp) * 2.f * mo : (lp + hp) * (2.f - 2.f * mo) + hp * (2.f * mo - 1.f); x[i] = mix <= 0.f ? raw : dry + (y - dry) * mix; } }
    return; }
  if (m == 3) {   // Screamer (a screaming semi-modular filter): 12 dB with the resonance fed back through a clipper; LP or HP
    float a1, a2, a3, k; svf_coef(fc * 0.5f, 0.6f + res * res * 30.f, &a1, &a2, &a3, &k); i32 hpOut = disc(s[3], 2);
    // run at 2x: coefficients for the doubled rate
    float g = ftan(3.14159265f * clampf(fc, 10.f, 0.45f * SR) / (2.f * SR)); k = 1.f / (0.6f + res * res * 30.f); a1 = 1.f / (1.f + g * (g + k)); a2 = g * a1; a3 = g * a2;
    for (i32 c = 0; c < 2; c++) { float* x = c ? R : L;
      for (i32 i = 0; i < n; i++) { float u[2], o[2]; ovUp(&t->os[c], 2, x[i] * dg + 1e-18f, u);
        for (i32 j = 0; j < 2; j++) { float lp, bp; svf_tick(&t->sv[0], c, u[j], a1, a2, a3, &lp, &bp); t->sv[0].ic1[c] = 1.4f * fsat(t->sv[0].ic1[c] / 1.4f);   // diodes clip the resonance
          o[j] = hpOut ? u[j] - k * bp - lp : lp; }
        x[i] = ovMix(&t->dry[c], 2, x[i], ovDown(&t->os[c], 2, o) * mkup, mix); } }
    return; }
  // Ladder (transistor ladder, four saturating one-poles in a feedback loop) and Diode (a bass-line diode ladder: coupled stages, high-passed feedback), both at 2x
  const float g = 1.f - fexp(-6.28318531f * fc / (2.f * SR)), kq = res * 1.04f * minf(9.5f, 4.1f + 2.f * g + 14.f * g * g) * (m == 2 ? 0.92f : 1.f), hpA = onepole(m == 2 ? expmap(s[3], 40.f, 400.f) : 1.f) * 0.5f;   // diode: Squelch = how much low end the resonance ignores
  i32 typ = m == 1 ? disc(s[3], 4) : 0; float bass = m == 1 ? s[8] : 0.f;
  // resonance makeup: the ladder's feedback costs passband level (1 / (1 + k)); give most of it back so turning up resonance
  // doesn't make the sound fall away. The diode's feedback is high-passed, so its passband barely moves.
  const float rmk = m == 2 ? 1.f + kq * 0.5f : typ == 0 ? 1.f + kq * 0.9f : 1.f + kq * 0.4f;
  for (i32 c = 0; c < 2; c++) { float* x = c ? R : L, *y4 = t->st[c];
    for (i32 i = 0; i < n; i++) { float u[2], o[2]; ovUp(&t->os[c], 2, x[i] * dg + 1e-18f, u);
      for (i32 j = 0; j < 2; j++) {
        float fbs = y4[3]; if (m == 2) { t->hpf[c] += (fbs - t->hpf[c]) * hpA; fbs -= t->hpf[c]; }
        float in = fsat(u[j] * (1.f + bass * kq * 0.25f) - kq * fbs);
        if (m == 2) {   // diode coupling: each stage also feels the next one
          // (each stage is pulled toward the next one; at DC every stage settles on the input, so the passband is unity)
          const float s0 = fsat(y4[0]), s1 = fsat(y4[1]), s2 = fsat(y4[2]), s3 = fsat(y4[3]);
          y4[0] += g * (in - s0 + 0.4f * (s1 - s0)); y4[1] += g * (s0 - s1 + 0.4f * (s2 - s1)); y4[2] += g * (s1 - s2 + 0.4f * (s3 - s2)); y4[3] += g * (s2 - s3);
          o[j] = (0.65f * y4[2] + 0.55f * y4[3]) * 0.833333f;
        } else {
          y4[0] += g * (in - fsat(y4[0])); y4[1] += g * (fsat(y4[0]) - fsat(y4[1])); y4[2] += g * (fsat(y4[1]) - fsat(y4[2])); y4[3] += g * (fsat(y4[2]) - fsat(y4[3]));
          o[j] = typ == 0 ? y4[3] : typ == 1 ? y4[1] : typ == 2 ? (y4[1] - y4[3]) * 2.f : u[j] * 0.5f - 2.f * y4[0] + 3.f * y4[1] - 2.f * y4[2] + 0.5f * y4[3];
        } }
      x[i] = ovMix(&t->dry[c], 2, x[i], ovDown(&t->os[c], 2, o) * mkup * rmk, mix); } }
}

/* ================= Saturation: Tube, Tape, Transistor, Console, Fuzz (oversampled) ================= */
#ifndef SATF
#define SATF 4
#endif
struct Sat2St { OvS os[2], dry[2]; Stp ls[2]; float hp[2], lp[2], tl[2], em[2], de[2], dc[2], dcy[2]; };
static inline float sat2Curve(i32 m, float a) {
  switch (m) { case 1: return fsat(a + 0.25f) - fsat(0.25f);                                   // tube: asymmetric, even harmonics
    case 2: return fsat(a * 0.8f) * 1.25f;                                                  // tape: soft and round
    case 3: return clampf(a * 1.1f, -1.f, 1.f) * 0.6f + fsat(a * 1.6f) * 0.4f;              // transistor: harder knee
    case 4: return fsat(a * 0.6f) / 0.6f * 0.8f + a * 0.2f / (1.f + fabsf_(a) * 0.2f);      // console: gentle
    default: return clampf(a * 3.f + 0.35f * fabsf_(a), -1.f, 1.f) * 0.8f; }                // fuzz: square-ish, asymmetric
}
// the same curves averaged over each step (overStep in os.inc)
static inline float sat2Step(i32 m, float u, Stp* ls) {
  auto cv = [m](float x) { return sat2Curve(m, x); };
  switch (m) { case 1: return overStep(u, ls, cv, [](float x) { return fsatI(x + 0.25f) - 0.244925f * x; });   // fsat(0.25)
    case 2: return overStep(u, ls, cv, [](float x) { return fsatI(x * 0.8f) * 1.5625f; });
    case 3: return overStep(u, ls, cv, [](float x) { return clipI(x * 1.1f) * (0.6f / 1.1f) + fsatI(x * 1.6f) * 0.25f; });
    case 5: return overStep(u, ls, cv, [](float x) { return x > 0.f ? clipI(x * 3.35f) * (0.8f / 3.35f) : clipI(x * 2.65f) * (0.8f / 2.65f); });
    default: return sat2Curve(m, u); }
}
// Auto gain: drive changes the tone, not the level. A static gain (no envelope, nothing pumps) matched at -12 dBFS, about where
// mixes sit: quieter material gets a little louder as it saturates, louder material a little quieter.
static float satAuto(i32 m, float dg, i32 classic) {
  const float A = 0.25f; float y;
  if (classic) { float a = A * dg; y = m == 1 ? minf(a, 1.f) : m == 2 ? 0.5f * (fabsf_(ftanh(a + 0.25f) - ftanh(0.25f)) + fabsf_(ftanh(-a + 0.25f) - ftanh(0.25f))) : ftanh(a); }   // fold measured as soft
  else y = 0.5f * (fabsf_(sat2Curve(m, A * dg)) + fabsf_(sat2Curve(m, -A * dg)));
  return clampf(A / maxf(y, 1e-6f), 1.f / dg, 1.f);
}
static NOINL void fx_sat2(Fx* f, float* L, float* R, i32 n) {
  Sat2St* t = (Sat2St*)f->st; float* s = f->s; const i32 m = f->mode;
  float dg = db2lin(linmap(s[0], 0, 36) + (disc(s[2], 2) ? 20.f : 0.f)), tone = linmap(s[1], -1, 1), mix = s[3], og = db2lin(linmap(s[4], -24, 6));
  float hpA = s[5] > 0.001f ? onepole(expmap(s[5], 20, 500)) : 0.f, lpA = onepole(expmap(s[6], 1000, 20000)), tlA = onepole(900.f), emA = onepole(3000.f), dcA = 1.f - 6.28318531f * 10.f / SR;
  const float comp = s[7] > 0.5f ? satAuto(m, dg, 0) : 1.f;
  for (i32 c = 0; c < 2; c++) { float* x = c ? R : L; t->ls[c].i = OVNEW;
    for (i32 i = 0; i < n; i++) { float dry = x[i], v = dry; if (hpA > 0.f) v -= op1(&t->hp[c], v, hpA);
      if (m == 2) v += 1.2f * (v - op1(&t->em[c], v, emA));   // tape: pre-emphasis, so highs distort less once de-emphasised
      float u[SATF]; ovUp(&t->os[c], SATF, v * dg + 1e-18f, u);
      for (i32 j = 0; j < SATF; j++) u[j] = sat2Step(m, u[j], &t->ls[c]);
      float y = ovDown(&t->os[c], SATF, u);
      if (m == 2) { float lo = op1(&t->de[c], y, emA); y = lo + (y - lo) / 2.2f; }   // de-emphasis
      { float o = y - t->dc[c] + dcA * t->dcy[c]; t->dc[c] = y; t->dcy[c] = o; y = o; }
      float lo = op1(&t->tl[c], y, tlA); y = lo * (1.f - 0.6f * tone) + (y - lo) * (1.f + 0.8f * tone);   // tilt
      y = op1(&t->lp[c], y, lpA) * og * comp;
      x[i] = ovMix(&t->dry[c], SATF, dry, y, mix); } }
}

/* ================= Delay: Tape, Analog ================= */
struct Delay2St { float bL[DLEN], bR[DLEN]; u32 w; float d, hpL, hpR, lpL, lpR, wph, fph, fn, fnz; u32 rng; };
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
  for (i32 i = 0; i < n; i++) {
    d->d += (target - d->d) * 0.0005f;
    d->wph += (m == 1 ? 0.55f : 0.3f) / SR; if (d->wph >= 1.f) d->wph -= 1.f; d->fph += 7.f / SR; if (d->fph >= 1.f) d->fph -= 1.f;
    if ((i & 63) == 0) d->fn = frnd(&d->rng); d->fnz += (d->fn - d->fnz) * 0.002f;
    float mod = wowD * (0.5f + 0.5f * fsin(6.28318531f * d->wph)) + flD * (fsin(6.28318531f * d->fph) * 0.7f + d->fnz * 0.6f);
    float rl = rdBack(d->bL, DLEN - 1, d->w, d->d + mod), rr = rdBack(d->bR, DLEN - 1, d->w, d->d + mod);
    d->hpL += (rl - d->hpL) * lc; rl -= d->hpL; d->hpR += (rr - d->hpR) * lc; rr -= d->hpR;
    d->lpL += (rl - d->lpL) * hc; rl = d->lpL; d->lpR += (rr - d->lpR) * hc; rr = d->lpR;
    rl = fsat(rl * dk) / dk * (1.f + 0.15f * drive); rr = fsat(rr * dk) / dk * (1.f + 0.15f * drive);   // saturation in the loop: repeats thicken and stay bounded
    float xl = L[i], xr = R[i];
    if (pp) { d->bL[d->w] = (xl + xr) * 0.5f + rr * fb; d->bR[d->w] = rl * fb; } else { d->bL[d->w] = xl + rl * fb; d->bR[d->w] = xr + rr * fb; }
    d->w = (d->w + 1) & (DLEN - 1);
    L[i] = (xl + (rl - xl) * mix) * nrm; R[i] = (xr + (rr - xr) * mix) * nrm;
  }
}

/* ================= Reverb: Room, Vintage, Huge (16-line feedback network), Plate (Dattorro) ================= */
enum { ERL = 8192, DFL = 4096 };
struct FdnSt { u32 RL, w, pw, ew, dw[4]; float lpz[16], hpz[16], ph[16], dz[4], hp, wlp[2], whp[2], fe, se, hold; u32 rng;
  float pre[PLEN], er[ERL], dif[4][DFL]; float line[1]; /* 16 * RL floats follow */ };
struct Fdn2 { float pre[PLEN], er[ERL], dif[4][DFL], hp, len[16], gs[6]; };   // the newer design's right side: its own pre-delay, reflections and diffusion
static const float FDN_MS[16] = { 29.7f, 37.1f, 41.1f, 43.7f, 47.3f, 53.9f, 59.3f, 61.7f, 67.1f, 71.3f, 73.9f, 79.1f, 83.3f, 89.9f, 97.1f, 101.3f };
static const float ERT[2][8] = { { 7.1f, 11.3f, 17.9f, 23.3f, 31.7f, 41.9f, 53.3f, 67.1f }, { 8.3f, 13.1f, 19.7f, 26.9f, 34.1f, 45.7f, 57.9f, 71.9f } };
static const float DIF_MS[4] = { 4.77f, 3.59f, 12.73f, 9.3f };
static u32 fdnRL(i32 mode) { u32 base = mode == 4 ? 32768u : 8192u; if (SR > 50000.f) base *= 2u; if (SR > 100000.f) base *= 2u; return base; }
static u32 fdnBytes(i32 mode, i32 gen) { return (u32)sizeof(FdnSt) + 16u * fdnRL(mode) * 4u + (gen >= 2 ? (u32)sizeof(Fdn2) : 0u); }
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
static NOINL void fx_fdn(Fx* f, float* L, float* R, i32 n) {
  FdnSt* r = (FdnSt*)f->st; const i32 m = f->mode; const u32 RL = r->RL ? r->RL : (r->RL = fdnRL(m)); float* line = r->line;
  const FdnP P = fdnParams(f); const float mix = P.mix, pre = P.pre, decay = P.decay, size = P.size, hcut = P.hcut, lcut = P.lcut, depth = P.depth, esize = P.esize, bassM = P.bassM, bassX = P.bassX, highM = P.highM, highX = P.highX, modD = P.modD, modR = P.modR, grav = P.grav, diff = P.diff; const i32 color = P.color, freeze = P.freeze;
  const float lA = onepole(bassX), hA = onepole(highX), wlA = onepole(hcut), whA = onepole(lcut); const float nrm = epMix(mix);
  float gl[16], gm[16], gh[16], len[16];
  for (i32 k = 0; k < 16; k++) { float ln = clampf(FDN_MS[k] * 0.001f * SR * size, 16.f, (float)(RL - 64)); len[k] = ln;
    if (freeze) { gl[k] = gm[k] = gh[k] = 1.f; continue; }
    gm[k] = fexp(-6.90775528f * ln / (decay * SR)); gl[k] = fexp(-6.90775528f * ln / (decay * bassM * SR)); gh[k] = fexp(-6.90775528f * ln / (decay * highM * SR)); }
  u32 pd = (u32)clampf(pre * 0.001f * SR, 0.f, (float)(PLEN - 2)), dl[4]; for (i32 k = 0; k < 4; k++) dl[k] = (u32)clampf(DIF_MS[k] * 0.001f * SR * (m == 4 ? 2.f : 1.f), 8.f, (float)(DFL - 2));
  float eg = m == 1 ? (1.f - depth) * 1.3f : 0.f, lg = m == 1 ? 0.25f + 0.75f * depth : 1.f, inG = freeze ? 0.f : 1.f;
  const float modInc = 0.1f * modR / SR, q = color == 0 ? 2048.f : 0.f;
  // per block, not per sample: the early-reflection taps, and each line's slow modulation (its value at both ends of the block, then a straight line between)
  u32 eo[2][8]; if (m == 1) for (i32 c = 0; c < 2; c++) for (i32 k = 0; k < 8; k++) eo[c][k] = (u32)(ERT[c][k] * 0.001f * SR * esize);
  float md0[16], mdd[16];
  for (i32 k = 0; k < 16; k++) { const float inc = modInc * (0.6f + 0.09f * k), a = modD * (0.5f + 0.5f * fsin(6.28318531f * r->ph[k] + k)); r->ph[k] += inc * n; r->ph[k] -= floorf_(r->ph[k]);
    const float b = modD * (0.5f + 0.5f * fsin(6.28318531f * r->ph[k] + k)); md0[k] = a; mdd[k] = (b - a) / n; }
  for (i32 i = 0; i < n; i++) {
    float xl = L[i], xr = R[i], x = (xl + xr) * 0.5f * inG;
    r->hp += (x - r->hp) * whA; x -= r->hp;
    r->pre[r->pw] = x; float xi = r->pre[(r->pw - pd) & (PLEN - 1)]; r->pw = (r->pw + 1) & (PLEN - 1);
    // early reflections (Room only): two tapped lines from the predelayed input
    float el = 0, er = 0;
    if (m == 1) { r->er[r->ew] = xi; for (i32 k = 0; k < 8; k++) { float sg = (k & 1) ? -1.f : 1.f, a = (0.9f - 0.07f * k) * sg;
        el += a * r->er[(r->ew - eo[0][k]) & (ERL - 1)]; er += a * r->er[(r->ew - eo[1][k]) & (ERL - 1)]; }
      r->ew = (r->ew + 1) & (ERL - 1); el *= 0.35f; er *= 0.35f; }
    // input diffusion: four series allpasses smear the attack into a dense wash
    float v = xi; for (i32 k = 0; k < 4; k++) { float* b = r->dif[k]; float dv = b[(r->dw[k] - dl[k]) & (DFL - 1)], w = v + diff * dv; b[r->dw[k]] = w; v = dv - diff * w; r->dw[k] = (r->dw[k] + 1) & (DFL - 1); }
    // read the 16 lines (each slowly modulated), split into three bands with their own decay
    float o[16];
    for (i32 k = 0; k < 16; k++) { float* b = line + k * RL;
      float rp = (float)r->w - len[k] - (md0[k] + mdd[k] * i); while (rp < 0) rp += RL;
      u32 i0 = (u32)rp; float fr = rp - i0, a = b[i0 & (RL - 1)], c2 = b[(i0 + 1) & (RL - 1)], y = a + (c2 - a) * fr;
      float lo = op1(&r->lpz[k], y, lA), hi = y - op1(&r->hpz[k], y, hA), mid = y - lo - hi; o[k] = gl[k] * lo + gm[k] * mid + gh[k] * hi; }
    // mix with a 16-point Hadamard (every line feeds every other: dense, colourless)
    for (i32 h = 1; h < 16; h <<= 1) for (i32 a = 0; a < 16; a += h << 1) for (i32 b = a; b < a + h; b++) { float u = o[b], w = o[b + h]; o[b] = u + w; o[b + h] = u - w; }
    for (i32 k = 0; k < 16; k++) { float in = o[k] * 0.25f + v * ((k & 1) ? -0.5f : 0.5f); if (q > 0.f) in = floorf_(in * q + 0.5f) / q; line[k * RL + r->w] = in; }
    r->w = (r->w + 1) & (RL - 1);
    float wl = 0, wr = 0; for (i32 k = 0; k < 16; k += 2) { wl += o[k] * ((k & 2) ? -1.f : 1.f); wr += o[k + 1] * ((k & 2) ? -1.f : 1.f); }
    wl = wl * 0.09f * lg + el * eg; wr = wr * 0.09f * lg + er * eg;
    wl = op1(&r->wlp[0], wl, wlA); wr = op1(&r->wlp[1], wr, wlA);
    if (m == 3 && color < 2) { wl = fsat(wl * 1.4f) / 1.4f; wr = fsat(wr * 1.4f) / 1.4f; }
    if (grav < -0.01f) {   // Huge, negative gravity: the tail swells in instead of starting loud
      float a = maxf(fabsf_(wl), fabsf_(wr)); r->fe += (a - r->fe) * (a > r->fe ? 0.05f : 0.0005f); r->se += (a - r->se) * (1.f / (0.25f * decay * SR + 1.f));
      float k2 = clampf(r->se / (r->fe + 1e-6f), 0.f, 1.f), g = 1.f + (k2 - 1.f) * -grav; wl *= g; wr *= g; }
    L[i] = (xl + (wl - xl) * mix) * nrm; R[i] = (xr + (wr - xr) * mix) * nrm;
  }
}
/* The newer design (effects added since 2026-12-24), for Classic, Room, Vintage and Huge. The same network and the same controls, with four things done better:
   both channels go in on their own (each has its pre-delay, reflections and diffusion; the left feeds the even lines and the right the odd
   ones), so a sound panned or widened before the reverb is still where it was in its first reflections; the moving lines are read through four points,
   so a long tail keeps its air; Size glides instead of jumping; and Classic gets the 16-line network, dense within a few hundredths of a second. */
static NOINL void fx_verb(Fx* f, float* L, float* R, i32 n) {
  FdnSt* r = (FdnSt*)f->st; const i32 m = f->mode; const u32 RL = r->RL ? r->RL : (r->RL = fdnRL(m)), rm = RL - 1; float* line = r->line; Fdn2* r2 = (Fdn2*)(line + 16 * RL);
  const FdnP P = fdnParams(f); const float mix = P.mix, nrm = epMix(mix), diff = P.diff, grav = P.grav; const i32 color = P.color;
  const float lA = onepole(P.bassX), hA = onepole(P.highX), wlA = onepole(P.hcut), whA = onepole(P.lcut), q = color == 0 ? 2048.f : 0.f, inG = P.freeze ? 0.f : 1.f;
  float gl[16], gm[16], gh[16], d0[16], dd[16]; const float modInc = 0.1f * P.modR / SR, gA = 1.f - fexp(-(float)n / (0.08f * SR));
  for (i32 k = 0; k < 16; k++) {
    const float want = clampf(FDN_MS[k] * 0.001f * SR * P.size, 16.f, (float)(RL - 128)), from = r2->len[k] > 0.f ? r2->len[k] : want, ln = fabsf_(want - from) < 0.01f ? want : from + (want - from) * gA; r2->len[k] = ln;
    const float inc = modInc * (0.6f + 0.09f * k), a = P.modD * (0.5f + 0.5f * fsin(6.28318531f * r->ph[k] + k)); r->ph[k] += inc * n; r->ph[k] -= floorf_(r->ph[k]);
    const float b = P.modD * (0.5f + 0.5f * fsin(6.28318531f * r->ph[k] + k)); d0[k] = from + a; dd[k] = (ln + b - from - a) / n;
    if (P.freeze) { gl[k] = gm[k] = gh[k] = 1.f; continue; }
    const float t = -6.90775528f * ln / (P.decay * SR); gm[k] = fexp(t); gl[k] = fexp(t / P.bassM); gh[k] = fexp(t / P.highM); }
  const u32 pd = (u32)clampf(P.pre * 0.001f * SR, 0.f, (float)(PLEN - 2)); u32 dl[2][4];
  for (i32 k = 0; k < 4; k++) { const float d = DIF_MS[k] * 0.001f * SR * (m == 4 ? 2.f : 1.f); dl[0][k] = (u32)clampf(d, 8.f, (float)(DFL - 2)); dl[1][k] = (u32)clampf(d * 1.083f, 8.f, (float)(DFL - 2)); }
  // the reflections: Room's own balance (its Depth), a soft few under Classic, none elsewhere
  const float eg = m == 1 ? (1.f - P.depth) * 1.3f : m == 0 ? 0.42f : 0.f, lg = m == 1 ? 0.25f + 0.75f * P.depth : 1.f; const i32 early = eg > 0.f;
  u32 eo[2][8]; if (early) for (i32 c = 0; c < 2; c++) for (i32 k = 0; k < 8; k++) eo[c][k] = (u32)(ERT[c][k] * 0.001f * SR * P.esize);
  // the lines first, a block at a time (even the shortest is longer than a block, so nothing written in this block is read in it)
  static float o[16][MAXN], vi[2][MAXN], ei[2][MAXN]; const u32 w0 = r->w;
  for (i32 k = 0; k < 16; k++) { const float* b = line + k * RL; float lz = r->lpz[k], hz = r->hpz[k], *q1 = o[k]; const float d = d0[k], s = dd[k], cl = gl[k], cm = gm[k], ch = gh[k];
    for (i32 i = 0; i < n; i++) { const float y = rdBack(b, rm, w0 + i, d + s * i); lz += (y - lz) * lA; hz += (y - hz) * hA; const float hi = y - hz; q1[i] = cl * lz + cm * (y - lz - hi) + ch * hi; }
    r->lpz[k] = lz; r->hpz[k] = hz; }
  for (i32 h = 1; h < 16; h <<= 1) for (i32 a = 0; a < 16; a += h << 1) for (i32 b = a; b < a + h; b++) { float *x = o[b], *y = o[b + h]; for (i32 i = 0; i < n; i++) { const float u = x[i], w = y[i]; x[i] = u + w; y[i] = u - w; } }   // every line feeds every other
  // the way in: low cut, pre-delay, the reflections, four all-passes a side that smear the attack into a dense wash
  for (i32 i = 0; i < n; i++) { float al = L[i] * inG, ar = R[i] * inG;
    r->hp += (al - r->hp) * whA; al -= r->hp; r2->hp += (ar - r2->hp) * whA; ar -= r2->hp;
    r->pre[r->pw] = al; r2->pre[r->pw] = ar; const float pl = r->pre[(r->pw - pd) & (PLEN - 1)], pr = r2->pre[(r->pw - pd) & (PLEN - 1)]; r->pw = (r->pw + 1) & (PLEN - 1);
    if (early) { float el = 0.f, er = 0.f; r->er[r->ew] = pl; r2->er[r->ew] = pr;   // each side hears its own reflections, and every third one of the other's
      for (i32 k = 0; k < 8; k++) { const float a = (0.9f - 0.07f * k) * ((k & 1) ? -0.35f : 0.35f) * eg; const float* A = k % 3 == 2 ? r2->er : r->er, *B = k % 3 == 2 ? r->er : r2->er; el += a * A[(r->ew - eo[0][k]) & (ERL - 1)]; er += a * B[(r->ew - eo[1][k]) & (ERL - 1)]; }
      r->ew = (r->ew + 1) & (ERL - 1); ei[0][i] = el; ei[1][i] = er; }
    float v[2] = { pl, pr };
    for (i32 k = 0; k < 4; k++) { const u32 w = r->dw[k]; for (i32 c = 0; c < 2; c++) { float* b = c ? r2->dif[k] : r->dif[k]; const float dv = b[(w - dl[c][k]) & (DFL - 1)], x = v[c] + diff * dv; b[w] = x; v[c] = dv - diff * x; } r->dw[k] = (w + 1) & (DFL - 1); }
    vi[0][i] = 0.5f * (0.9f * v[0] + 0.436f * v[1]); vi[1][i] = -0.5f * (0.9f * v[1] + 0.436f * v[0]); }   // a little of each side into the other's lines: dense from the start
  for (i32 k = 0; k < 16; k++) { float* b = line + k * RL; const float *x = o[k], *y = vi[k & 1]; if (q > 0.f) for (i32 i = 0; i < n; i++) b[(w0 + i) & rm] = floorf_((x[i] * 0.25f + y[i]) * q + 0.5f) / q; else for (i32 i = 0; i < n; i++) b[(w0 + i) & rm] = x[i] * 0.25f + y[i]; }
  r->w = (w0 + n) & rm;
  for (i32 i = 0; i < n; i++) { const float xl = L[i], xr = R[i];
    float wl = (o[0][i] - o[2][i] + o[4][i] - o[6][i] + o[8][i] - o[10][i] + o[12][i] - o[14][i]) * 0.09f * lg, wr = (o[1][i] - o[3][i] + o[5][i] - o[7][i] + o[9][i] - o[11][i] + o[13][i] - o[15][i]) * 0.09f * lg;
    if (early) { wl += ei[0][i]; wr += ei[1][i]; }
    wl = op1(&r->wlp[0], wl, wlA); wr = op1(&r->wlp[1], wr, wlA);
    if (m == 3 && color < 2) { wl = fsat(wl * 1.4f) / 1.4f; wr = fsat(wr * 1.4f) / 1.4f; }
    if (grav < -0.01f) {   // Huge, negative gravity: the tail swells in instead of starting loud
      const float a = maxf(fabsf_(wl), fabsf_(wr)); r->fe += (a - r->fe) * (a > r->fe ? 0.05f : 0.0005f); r->se += (a - r->se) * (1.f / (0.25f * P.decay * SR + 1.f));
      const float k2 = clampf(r->se / (r->fe + 1e-6f), 0.f, 1.f), g = 1.f + (k2 - 1.f) * -grav; wl *= g; wr *= g; }
    if (P.width != 1.f) { const float mm = (wl + wr) * 0.5f, sd = (wl - wr) * 0.5f * P.width; wl = mm + sd; wr = mm - sd; }
    L[i] = (xl + (wl - xl) * mix) * nrm; R[i] = (xr + (wr - xr) * mix) * nrm;
  }
}
// Plate (Dattorro's figure-of-eight tank). Params: Mix, Predelay, Decay, Damping, Bandwidth, Size, Mod, Low cut, Width
enum { PA = 2048, PB = 8192, PC = 16384, PD = 32768 };
struct PlateSt { float pre[PLEN]; u32 pw; float bw, hp, dampA, dampB, lA, lB; float ap[4][PA]; u32 apw[4]; float mA[PB], mB[PB]; u32 mw; float dA1[PD], dA2[PD], dB1[PD], dB2[PD]; u32 dw; float aA[PC], aB[PC]; u32 aw; float ph; };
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
  auto tap = [&](const float* b, u32 mask, u32 w, float t) { return b[(w - (u32)(t * sc)) & mask]; };
  for (i32 i = 0; i < n; i++) {
    float xl = L[i], xr = R[i], x = p2 ? xl : (xl + xr) * 0.5f;
    p->hp += (x - p->hp) * lc; x -= p->hp;
    p->pre[p->pw] = x; x = p->pre[(p->pw - pd) & (PLEN - 1)]; p->pw = (p->pw + 1) & (PLEN - 1);
    p->bw += (x - p->bw) * bw; x = p->bw;
    float x2 = x;   // what goes into the tank's other half: the same sound, or in the newer design the right side
    if (p2) { x2 = xr; p2->hp += (x2 - p2->hp) * lc; x2 -= p2->hp; const u32 w0 = (p->pw - 1) & (PLEN - 1); p2->pre[w0] = x2; x2 = p2->pre[(w0 - pd) & (PLEN - 1)]; p2->bw += (x2 - p2->bw) * bw; x2 = p2->bw; }
    for (i32 k = 0; k < 4; k++) { float* b = p->ap[k]; const float dv = b[(p->apw[k] - il[k]) & (PA - 1)], w = x + IG[k] * dv; b[p->apw[k]] = w; x = dv - IG[k] * w;
      if (p2) { b = p2->ap[k]; const float dv2 = b[(p->apw[k] - ir[k]) & (PA - 1)], w2 = x2 + IG[k] * dv2; b[p->apw[k]] = w2; x2 = dv2 - IG[k] * w2; }
      p->apw[k] = (p->apw[k] + 1) & (PA - 1); }
    if (p2) { const float a = x, b = x2; x = 0.9f * a + 0.436f * b; x2 = 0.9f * b + 0.436f * a; } else x2 = x;   // a little of each side into the other half: dense from the start
    p->ph += 1.f / SR; if (p->ph >= 1.f) p->ph -= 1.f; float mo = ex * fsin(6.28318531f * p->ph), mo2 = ex * fsin(6.28318531f * p->ph + 1.7f);
    // tank A
    float inA = x + g * p->dB2[(p->dw - d4) & (PD - 1)];
    float dvA, dvB; if (p2) { dvA = rdBack(p->mA, PB - 1, p->mw, lmA + mo); dvB = rdBack(p->mB, PB - 1, p->mw, lmB + mo2); }
    else { float rp = (float)p->mw - lmA - mo; while (rp < 0) rp += PB; u32 i0 = (u32)rp; float fr = rp - i0; dvA = p->mA[i0 & (PB - 1)] + (p->mA[(i0 + 1) & (PB - 1)] - p->mA[i0 & (PB - 1)]) * fr;
      rp = (float)p->mw - lmB - mo2; while (rp < 0) rp += PB; i0 = (u32)rp; fr = rp - i0; dvB = p->mB[i0 & (PB - 1)] + (p->mB[(i0 + 1) & (PB - 1)] - p->mB[i0 & (PB - 1)]) * fr; }
    float wA = inA - 0.7f * dvA; p->mA[p->mw] = wA; float outA = dvA + 0.7f * wA;
    p->dA1[p->dw] = outA; float tA = p->dA1[(p->dw - d1) & (PD - 1)]; p->lA += (tA - p->lA) * damp; tA = p->lA * g;
    float dvA2 = p->aA[(p->aw - a1) & (PC - 1)], wA2 = tA + 0.5f * dvA2; p->aA[p->aw] = wA2; p->dA2[p->dw] = dvA2 - 0.5f * wA2;
    // tank B
    float inB = x2 + g * p->dA2[(p->dw - d2) & (PD - 1)];
    float wB = inB - 0.7f * dvB; p->mB[p->mw] = wB; float outB = dvB + 0.7f * wB;
    p->dB1[p->dw] = outB; float tB = p->dB1[(p->dw - d3) & (PD - 1)]; p->lB += (tB - p->lB) * damp; tB = p->lB * g;
    float dvB2 = p->aB[(p->aw - a2) & (PC - 1)], wB2 = tB + 0.5f * dvB2; p->aB[p->aw] = wB2; p->dB2[p->dw] = dvB2 - 0.5f * wB2;
    // the classic output taps
    float yl = tap(p->dA1, PD - 1, p->dw, 266) + tap(p->dA1, PD - 1, p->dw, 2974) - tap(p->aA, PC - 1, p->aw, 1913) + tap(p->dA2, PD - 1, p->dw, 1996) - tap(p->dB1, PD - 1, p->dw, 1990) - tap(p->aB, PC - 1, p->aw, 187) - tap(p->dB2, PD - 1, p->dw, 1066);
    float yr = tap(p->dB1, PD - 1, p->dw, 353) + tap(p->dB1, PD - 1, p->dw, 3627) - tap(p->aB, PC - 1, p->aw, 1228) + tap(p->dB2, PD - 1, p->dw, 2673) - tap(p->dA1, PD - 1, p->dw, 2111) - tap(p->aA, PC - 1, p->aw, 335) - tap(p->dA2, PD - 1, p->dw, 121);
    p->mw = (p->mw + 1) & (PB - 1); p->dw = (p->dw + 1) & (PD - 1); p->aw = (p->aw + 1) & (PC - 1);
    yl *= 0.6f; yr *= 0.6f; float mm = (yl + yr) * 0.5f, sd = (yl - yr) * 0.5f * width; yl = mm + sd; yr = mm - sd;
    L[i] = (xl + (yl - xl) * mix) * nrm; R[i] = (xr + (yr - xr) * mix) * nrm;
  }
}

/* ================= Chorus: Classic, Vintage (two-voice ensemble), Wide (four-depth ensemble), Flanger ================= */
struct Chorus2St { float bL[CLEN], bR[CLEN]; u32 w; float ph, lp[2], fb[2]; };
static inline float chRead(const float* b, u32 w, float d) { return rdBack(b, CLEN - 1, w, d); }
static inline float tri(float ph) { return ph < 0.5f ? ph * 4.f - 1.f : 3.f - ph * 4.f; }
static NOINL void fx_chorus2(Fx* f, float* L, float* R, i32 n) {
  Chorus2St* c = (Chorus2St*)f->st; float* s = f->s; const i32 m = f->mode; const float ms = 0.001f * SR;
  if (m == 3) {   // Flanger: Rate, Depth, Manual, Feedback, Mix, Stereo
    float rate = expmap(s[0], 0.02f, 5.f), dep = s[1], man = expmap(s[2], 0.1f, 10.f) * ms, fb = linmap(s[3], -0.95f, 0.95f), mix = s[4], st = s[5] * 0.5f;
    const float wp = 1.3f * mix * mix / (1.f - fb * fb), nrm = 1.f / sqrtf_(1.f + wp);   // dry and wet add up in power: keep the overall level where it was
    for (i32 i = 0; i < n; i++) { c->ph += rate / SR; if (c->ph >= 1.f) c->ph -= 1.f;
      float pl = c->ph, pr = c->ph + st; if (pr >= 1.f) pr -= 1.f;
      float dlv = clampf(man * (1.f + dep * 0.9f * tri(pl)), 1.f, CLEN - 4.f), drv = clampf(man * (1.f + dep * 0.9f * tri(pr)), 1.f, CLEN - 4.f);
      float ol = chRead(c->bL, c->w, dlv), orr = chRead(c->bR, c->w, drv), xl = L[i], xr = R[i];
      c->bL[c->w] = xl + fsat(ol * fb); c->bR[c->w] = xr + fsat(orr * fb); c->w = (c->w + 1) & (CLEN - 1);
      L[i] = (xl + ol * mix * 0.7f) * nrm; R[i] = (xr + orr * mix * 0.7f) * nrm; }
    return; }
  float rate, dep, base, mix = s[1], lpa = onepole(m == 1 ? 9000.f : 11000.f);
  const float nrm = 1.f / sqrtf_(1.f + mix * mix * (m == 1 ? 1.f : 0.78f));   // the same power balance for the ensemble modes
  if (m == 1) { i32 md = disc(s[0], 3); const float rt[3] = { 0.513f, 0.863f, 9.75f }, dp[3] = { 1.85f, 1.85f, 0.25f }; rate = rt[md]; dep = dp[md] * ms; base = 3.5f * ms; }   // the classic poly-synth chorus: I, II, I+II
  else { i32 md = disc(s[0], 4); const float dp[4] = { 0.35f, 0.6f, 0.9f, 1.3f }; rate = md < 3 ? 0.25f : 0.5f; dep = dp[md] * ms; base = 5.f * ms; }                     // ensemble depths 1-4
  for (i32 i = 0; i < n; i++) { c->ph += rate / SR; if (c->ph >= 1.f) c->ph -= 1.f; float t = tri(c->ph), xl = L[i], xr = R[i], mono = (xl + xr) * 0.5f;
    if (m == 1) {   // one bucket-brigade line, the second output reads it with the opposite LFO
      c->bL[c->w] = mono; float a = op1(&c->lp[0], chRead(c->bL, c->w, base + dep * t), lpa), b = op1(&c->lp[1], chRead(c->bL, c->w, base - dep * t), lpa);
      L[i] = (xl + a * mix) * nrm; R[i] = (xr + b * mix) * nrm; }
    else {          // two lines with opposite LFOs, cross-mixed: wide and still mono-safe
      c->bL[c->w] = xl; c->bR[c->w] = xr; float a = op1(&c->lp[0], chRead(c->bL, c->w, base + dep * t), lpa), b = op1(&c->lp[1], chRead(c->bR, c->w, base - dep * t), lpa);
      L[i] = (xl + (a - 0.45f * b) * mix * 0.8f) * nrm; R[i] = (xr + (b - 0.45f * a) * mix * 0.8f) * nrm; }
    c->w = (c->w + 1) & (CLEN - 1); }
}

/* ================= Clipper: Smooth and Warm (2x oversampled); same controls as Classic ================= */
struct Clip2St { OvS os[2], dry[2]; Stp ls[2]; float dc[2], dcy[2]; };
static NOINL void fx_clip2(Fx* f, float* L, float* R, i32 n) {
  Clip2St* t = (Clip2St*)f->st; float* s = f->s; float dg = db2lin(linmap(s[0], 0, 24)), ceil = db2lin(linmap(s[1], -24, 0)), knee = s[2], mix = s[3], ic = 1.f / ceil, pin = 0, pout = 0;
  const float dcA = 1.f - 6.28318531f * 10.f / SR, k = 0.05f + 0.6f * knee, lin = 1.f - k, ik = 1.f / k, wk = 1.f + knee, wz = fsat(0.12f), wn = 1.f / (1.f + knee * 0.2f);
  for (i32 c = 0; c < 2; c++) { float* x = c ? R : L; t->ls[c].i = OVNEW;
    for (i32 i = 0; i < n; i++) { float dry = x[i], u[SATF]; ovUp(&t->os[c], SATF, dry * dg * ic + 1e-18f, u);
      for (i32 j = 0; j < SATF; j++) { const float v = u[j], av = fabsf_(v); float y;   // both averaged over each step (overStep in os.inc)
        if (f->mode == 1) y = overStep(v, &t->ls[c], [&](float x) { const float a = fabsf_(x); return a <= lin ? x : (x > 0 ? 1.f : -1.f) * (lin + k * fsat((a - lin) * ik)); },   // smooth knee into a hard ceiling
          [&](float x) { const float a = fabsf_(x), e = a - lin; return a <= lin ? 0.5f * a * a : 0.5f * lin * lin + lin * e + k * k * fsatI(e * ik); });
        else y = overStep(v, &t->ls[c], [&](float x) { return (fsat(x * wk + 0.12f) - wz) * wn; }, [&](float x) { return (fsatI(x * wk + 0.12f) / wk - wz * x) * wn; });   // warm: asymmetric, rounder
        if (av > pin) { pin = av; pout = fabsf_(y); } u[j] = y; }
      float y = ovDown(&t->os[c], SATF, u) * ceil;
      if (f->mode == 2) { float o = y - t->dc[c] + dcA * t->dcy[c]; t->dc[c] = y; t->dcy[c] = o; y = o; }
      x[i] = ovMix(&t->dry[c], SATF, dry, y, mix); } }
  f->vis[0] = pin > 1e-6f ? lin2db(pout / pin + 1e-9f) : 0.f;
}

/* ================= Bitcrush: Digital, 12-bit, Lo-fi ================= */
struct Crush2St { float hL, hR, cnt, comp; SVF sv[2]; u32 rng; float nz, ng; };
static NOINL void fx_crush2(Fx* f, float* L, float* R, i32 n) {
  Crush2St* c = (Crush2St*)f->st; float* s = f->s;
  if (f->mode == 1) {   // 12-bit (the classic hip-hop sampler): 26.04 kHz with no anti-alias filter, 12-bit, then a 4-pole low-pass. Params Drive, Filter, Resonance, Mix
    float dg = db2lin(linmap(s[0], 0, 18)), mix = s[3], step = 26040.f / SR, a1, a2, a3, k; svf_coef(expmap(s[1], 500, 18000), 0.6f + s[2] * 4.f, &a1, &a2, &a3, &k);
    for (i32 i = 0; i < n; i++) { c->cnt += step; if (c->cnt >= 1.f) { c->cnt -= floorf_(c->cnt); c->hL = floorf_(clampf(L[i] * dg, -1.f, 1.f) * 2047.f + 0.5f) / 2047.f; c->hR = floorf_(clampf(R[i] * dg, -1.f, 1.f) * 2047.f + 0.5f) / 2047.f; }
      float lp, bp, yl, yr; svf_tick(&c->sv[0], 0, c->hL, a1, a2, a3, &lp, &bp); svf_tick(&c->sv[1], 0, lp, a1, a2, a3, &yl, &bp); svf_tick(&c->sv[0], 1, c->hR, a1, a2, a3, &lp, &bp); svf_tick(&c->sv[1], 1, lp, a1, a2, a3, &yr, &bp);
      L[i] += (yl - L[i]) * mix; R[i] += (yr - R[i]) * mix; }
    return; }
  // Lo-fi (a compact sampler's lo-fi effect): Amount (bits and rate), Tone, Noise, Compress, Mix
  float amt = s[0], bits = linmap(amt, 14, 6), steps = fexp(bits * 0.693147181f) * 0.5f, step = expmap(1.f - amt, 6000.f, 44100.f) / SR, mix = s[4], noise = s[2] * s[2] * 0.03f * noiseGate(&c->ng, L, R, n), cmp = s[3];
  float a1, a2, a3, k; svf_coef(expmap(s[1], 800, 16000), 0.707f, &a1, &a2, &a3, &k);
  for (i32 i = 0; i < n; i++) {
    float lvl = maxf(fabsf_(L[i]), fabsf_(R[i])); c->comp += (lvl - c->comp) * (lvl > c->comp ? 0.01f : 0.0002f); float g = cmp > 0.001f ? 1.f / (1.f + cmp * 4.f * c->comp) * (1.f + cmp) : 1.f;
    c->cnt += step; if (c->cnt >= 1.f) { c->cnt -= floorf_(c->cnt); c->hL = floorf_(L[i] * g * steps + 0.5f) / steps; c->hR = floorf_(R[i] * g * steps + 0.5f) / steps; }
    c->nz += (frnd(&c->rng) - c->nz) * 0.3f; float nz = c->nz * noise + (frnd(&c->rng) > 0.9996f ? frnd(&c->rng) * noise * 8.f : 0.f);
    float lp, bp, yl, yr; svf_tick(&c->sv[0], 0, c->hL + nz, a1, a2, a3, &yl, &bp); svf_tick(&c->sv[0], 1, c->hR + nz, a1, a2, a3, &yr, &bp); (void)lp;
    L[i] += (yl - L[i]) * mix; R[i] += (yr - R[i]) * mix; }
}

/* ================= Phaser: Phase 90 ================= */
static NOINL void fx_phase90(Fx* f, float* L, float* R, i32 n) {
  PhaserSt* p = (PhaserSt*)f->st; float* s = f->s; float rate = expmap(s[0], 0.1f, 10.f), mix = s[1], fb = disc(s[2], 2) ? 0.0f : 0.35f;   // script logo: with feedback; block logo: without
  p->ph += rate * n / SR; if (p->ph >= 1.f) p->ph -= floorf_(p->ph);
  float lfo = 0.5f + 0.5f * fsin(6.28318531f * p->ph), fc = 250.f * fexp(lfo * 2.1f), tn = ftan(3.14159265f * fc / SR), a = (tn - 1.f) / (tn + 1.f);
  for (i32 c = 0; c < 2; c++) { float* x = c ? R : L;
    for (i32 i = 0; i < n; i++) { float dry = x[i], v = dry + p->fb[c] * fb; for (i32 k = 0; k < 4; k++) { float y = a * v + p->z[c][k]; p->z[c][k] = v - a * y; v = y; }
      p->fb[c] = v; x[i] = dry * (1.f - mix * 0.5f) + v * mix * 0.5f; } }
}

/* ================= Limiter: lookahead, true peak, styles (Transparent, Punchy, Aggressive, Safe) ================= */
enum { LBUF = 2048 };
// One look-ahead gain: the lowest gain the last W samples asked for, averaged over W samples, so it is all the way down exactly when the peak it is for comes out
struct LimWin { float gq[LBUF], box[LBUF]; u32 qi[LBUF], qh, qt, t, bw, W; double sum; };
static void limWinSet(LimWin* l, u32 W) { if (W == l->W) return; l->W = W; l->qh = l->qt = 0; for (u32 k = 0; k < LBUF; k++) l->box[k] = 1.f; l->sum = (double)W; }
static inline float limWin(LimWin* l, float g) { enum { M = LBUF - 1 };
  while (l->qh != l->qt && l->gq[(l->qt - 1) & M] >= g) l->qt--;
  l->gq[l->qt & M] = g; l->qi[l->qt & M] = l->t; l->qt++; while (l->qh != l->qt && l->t - l->qi[l->qh & M] >= l->W) l->qh++; l->t++;
  const float held = l->gq[l->qh & M]; l->sum += held - l->box[(l->bw - l->W) & M]; l->box[l->bw] = held; l->bw = (l->bw + 1) & M; return minf(1.f, (float)(l->sum / l->W)); }
struct LimSt { float bL[LBUF], bR[LBUF]; u32 w, hw; LimWin a, b; float rel, slow, rel2, h[2][2][24], d4[2][4], d2[2][64]; OvS os[2]; Stp ls[2]; i32 loud[2]; };
// the wave between the samples, a quarter, a half and three quarters of the way along: twelve-point windowed sinc filters, worked out once
static float TPK[3][6]; static i32 tpkReady = 0;   // the quarter and three-quarter ones mirror each other, so they are kept as their even and odd halves: TPK[0] ± TPK[2]; the half-way one is even
static void tpkInit() { double h[12]; for (i32 q = 0; q < 2; q++) { double sum = 0; for (i32 k = 0; k < 12; k++) { const double x = (k - 5) - (q + 1) * 0.25, px = 3.141592653589793 * x, w = x / 6.5, sn = dcos_(px - 1.5707963267948966); h[k] = (x == 0 ? 1 : sn / px) * (0.42 + 0.5 * dcos_(3.141592653589793 * w) + 0.08 * dcos_(6.283185307179586 * w)); sum += h[k]; }
    for (i32 k = 0; k < 6; k++) { TPK[q][k] = (float)((h[k] + h[11 - k]) * 0.5 / sum); if (!q) TPK[2][k] = (float)((h[k] - h[11 - k]) * 0.5 / sum); } } tpkReady = 1; }
enum { TPD = 6, LW2 = 32 };   // how many samples late the detector is; the last stage's window
static inline float tpeak(float (*h)[24], u32 w, i32* loud, float quiet, float xl, float xr) {   // the wave's highest point TPD samples ago, between the samples as well as at them
  if (maxf(fabsf_(xl), fabsf_(xr)) > quiet) *loud = 12; float pk = 0.f; for (i32 c = 0; c < 2; c++) { float* b = h[c]; b[w] = b[w + 12] = c ? xr : xl; pk = maxf(pk, fabsf_(b[w + 6])); }
  if (!*loud) return pk; (*loud)--;   // twelve samples in a row under half the ceiling can't reach it in between either (the filters' weights add up to 1.7 at most)
  for (i32 c = 0; c < 2; c++) { const float* b = h[c] + w + 1; float e = 0.f, o = 0.f, m = 0.f; for (i32 k = 0; k < 6; k++) { const float s = b[k] + b[11 - k]; e += s * TPK[0][k]; m += s * TPK[1][k]; o += (b[k] - b[11 - k]) * TPK[2][k]; } pk = maxf(pk, maxf(fabsf_(m), fabsf_(e) + fabsf_(o))); }   // the larger of |e + o| and |e - o|
  return pk; }
static inline float limSoft(float x) { const float a = fabsf_(x); return a <= 0.5f ? x : (x > 0.f ? 0.5f : -0.5f) * (1.f + fsat(2.f * a - 1.f)); }   // straight up to half way, then round
static inline float limSoftI(float x) { const float a = fabsf_(x); return a <= 0.5f ? 0.5f * a * a : 0.125f + 0.5f * (a - 0.5f) + 0.25f * fsatI(2.f * a - 1.f); }
static inline u32 limW(const Fx* f) { return (u32)clampf(expmap(f->s[3], 0.1f, 5.f) * 0.001f * SR * (f->mode == 1 ? 0.6f : 1.f), 1.f, (float)(LBUF / 2)); }   // the look-ahead in samples
static inline float limLate(const Fx* f) { const i32 tp = disc(f->s[4], 2), clip = f->mode == 1 || f->mode == 2; return (float)(limW(f) - 1 + (tp ? TPD : 0) + (clip ? 4 + (tp ? LW2 - 1 + TPD : 0) : 0)); }   // how late the sound comes out
// params: Gain, Ceiling, Release, Lookahead, True peak
static NOINL void fx_limit(Fx* f, float* L, float* R, i32 n) {
  LimSt* l = (LimSt*)f->st; float* s = f->s; const i32 st = f->mode, clip = st == 1 || st == 2, even = f->gen >= 2; if (!tpkReady) tpkInit();
  const float gain = db2lin(linmap(s[0], 0, 24)), ceil = db2lin(linmap(s[1], -12, 0)), relMs = expmap(s[2], 1, 1000); const i32 tp = disc(s[4], 2);
  const u32 W = limW(f); if (W != l->a.W) { limWinSet(&l->a, W); l->rel = 1.f; l->slow = 0.f; }
  if (!l->b.W) { limWinSet(&l->b, LW2); l->rel2 = 1.f; }
  const float relS = relMs * 0.001f * (st == 2 ? 0.35f : st == 3 ? 2.f : 1.f), ra = onepole(0.159154943f / relS), rb = onepole(0.159154943f / 0.03f), sa = onepole(0.159154943f / (relS * 3.f)), sr = onepole(0.159154943f / (relS * 8.f)); float mn = 1.f;
  const float aim = tp ? ceil * 0.987f : ceil, iaim = 1.f / aim; const u32 late = W - 1 + (tp ? TPD : 0);
  for (i32 i = 0; i < n; i++) {
    const float xl = L[i] * gain, xr = R[i] * gain; l->hw = l->hw ? l->hw - 1 : 11; const u32 hw = 11 - l->hw;
    const float pk = tp ? tpeak(l->h[0], hw, &l->loud[0], aim * 0.5f, xl, xr) : maxf(fabsf_(xl), fabsf_(xr)); float tgt = pk > aim ? aim / pk : 1.f;
    if (clip) tgt = tgt < 1.f ? tgt * (1.f + 0.06f * (1.f - tgt)) : 1.f;   // Punchy and Aggressive let a little through to the final clip
    l->rel = tgt < l->rel ? tgt : l->rel + (tgt - l->rel) * ra;            // down at once, back up at the release rate
    float g = l->rel; if (even && st != 2) { const float red = 1.f - g; l->slow += (red - l->slow) * (red > l->slow ? sa : sr); g = minf(g, 1.f - l->slow); }   // the newer design lets go slowly after a long push, so held bass stays clean, and at once after a short peak
    g = limWin(&l->a, g); if (g < mn) mn = g;
    l->bL[l->w & (LBUF - 1)] = xl; l->bR[l->w & (LBUF - 1)] = xr;
    float y[2] = { l->bL[(l->w - late) & (LBUF - 1)] * g, l->bR[(l->w - late) & (LBUF - 1)] * g }; const u32 w = l->w++;
    if (clip) {   // rounds off what the gain let through, at four times the rate; only what the curve takes away goes through the filters, so a quiet passage is untouched
      for (i32 c = 0; c < 2; c++) { float u[4]; ovUp(&l->os[c], 4, y[c] * iaim, u);
        for (i32 j = 0; j < 4; j++) { const float line = 0.5f * (u[j] + l->ls[c].x);
          u[j] = (st == 1 ? overStep(u[j], &l->ls[c], [](float a) { return clampf(a, -1.f, 1.f); }, clipI) : even ? overStep(u[j], &l->ls[c], limSoft, limSoftI)
            : overStep(u[j], &l->ls[c], [](float a) { return fsat(a * 1.2f) * 0.83333333f; }, [](float a) { return fsatI(a * 1.2f) * 0.69444444f; })) - line; }
        const float d = l->d4[c][w & 3]; l->d4[c][w & 3] = y[c]; y[c] = d + ovDown(&l->os[c], 4, u) * aim; }
      if (tp) {   // the clip can leave new peaks between the samples: a short, clean second look catches them
        const float p2 = tpeak(l->h[1], hw, &l->loud[1], aim * 0.5f, y[0], y[1]), t2 = p2 > aim ? aim / p2 : 1.f; l->rel2 = t2 < l->rel2 ? t2 : l->rel2 + (t2 - l->rel2) * rb; const float g2 = limWin(&l->b, l->rel2);
        for (i32 c = 0; c < 2; c++) { const float d = l->d2[c][(w - (LW2 - 1 + TPD)) & 63]; l->d2[c][w & 63] = y[c]; y[c] = d * g2; } } }
    L[i] = clampf(y[0], -ceil, ceil); R[i] = clampf(y[1], -ceil, ceil);   // the ceiling is never crossed
  }
  f->vis[0] = lin2db(mn + 1e-9f);
}

/* ================= Multiband: three bands (Linkwitz-Riley 24 dB), Classic and Squash ================= */
struct MbSt { BQ2 lp1[2], hp1[2], lp2[2], hp2[2], ap; float env[3], lastF[2], g[3], up[3]; i32 init; };
static void mbXover(MbSt* m, float f1, float f2) {
  if (m->lastF[0] == f1 && m->lastF[1] == f2) return; m->lastF[0] = f1; m->lastF[1] = f2;
  for (i32 k = 0; k < 2; k++) { bq2Set(&m->lp1[k], BQ_LP, f1, 0.7071f, 0); bq2Set(&m->hp1[k], BQ_HP, f1, 0.7071f, 0); bq2Set(&m->lp2[k], BQ_LP, f2, 0.7071f, 0); bq2Set(&m->hp2[k], BQ_HP, f2, 0.7071f, 0); }
  // the low band's phase match: an LR4 low + high pair summed is exactly one 2nd-order allpass at the same corner
  float w = 6.28318531f * clampf(f2, 10.f, 0.45f * SR) / SR, al = fsin(w) / (2.f * 0.70710678f), a0 = 1.f + al;
  m->ap.a1 = -2.f * fcos(w) / a0; m->ap.a2 = (1.f - al) / a0; m->ap.b0 = m->ap.a2; m->ap.b1 = m->ap.a1; m->ap.b2 = 1.f;
}
// Classic params: Low xover, High xover, Threshold, Ratio, Below thr, Below ratio, Attack, Release, Low gain, Mid gain, High gain, Output
// Squash params:     Low xover, High xover, Depth, Time, Upward, Downward, In gain, Low gain, Mid gain, High gain, Out gain
static inline float mbCeil(float x) { const float T = 8.f, K = 4.f; float a = fabsf_(x); if (a <= T) return x; float y = T + K * fsat((a - T) / K); return x < 0 ? -y : y; }
static NOINL void fx_mband(Fx* f, float* L, float* R, i32 n) {
  MbSt* m = (MbSt*)f->st; float* s = f->s; const i32 squash = f->mode == 1;
  float f1 = expmap(s[0], 60, 600), f2 = expmap(s[1], 1000, 10000); mbXover(m, f1, f2 < f1 * 2.f ? f1 * 2.f : f2);
  float thrA, rA, thrB, rB, atk, rel, gb[3], ing = 1.f, outg;
  if (squash) { float depth = s[2], tm = expmap(s[3], 0.1f, 10.f), up = s[4], dn = s[5];
    thrA = -24.f; rA = 1.f + 60.f * dn * depth; thrB = -40.f; rB = 1.f + 3.2f * up * depth; atk = 0.003f * tm; rel = 0.12f * tm;
    ing = db2lin(linmap(s[6], -24, 24)); for (i32 b = 0; b < 3; b++) gb[b] = db2lin(linmap(s[7 + b], -24, 24)); outg = db2lin(linmap(s[10], -24, 24)); }
  else { thrA = linmap(s[2], -60, 0); rA = expmap(s[3], 1, 20); thrB = linmap(s[4], -80, -20); rB = expmap(s[5], 1, 4); atk = expmap(s[6], 0.0005f, 0.1f); rel = expmap(s[7], 0.01f, 1.f);
    for (i32 b = 0; b < 3; b++) gb[b] = db2lin(linmap(s[8 + b], -24, 24)); outg = db2lin(linmap(s[11], -24, 24)); }
  const float aA = fexp(-1.f / (atk * SR)), aR = fexp(-1.f / (rel * SR)), slA = 1.f / rA - 1.f, slB = 1.f - 1.f / rB;
  enum { MBN = 64 };
  float bd[3][2][MBN];
  for (i32 o = 0; o < n; o += MBN) { const i32 nn = n - o < MBN ? n - o : MBN;
    // 1) split into bands and follow each band's level sample by sample
    for (i32 i = 0; i < nn; i++) {
      for (i32 c = 0; c < 2; c++) { float x = (c ? R[o + i] : L[o + i]) * ing;
        float lo = bq2(&m->lp1[1], c, bq2(&m->lp1[0], c, x)), rest = bq2(&m->hp1[1], c, bq2(&m->hp1[0], c, x));
        bd[1][c][i] = bq2(&m->lp2[1], c, bq2(&m->lp2[0], c, rest)); bd[2][c][i] = bq2(&m->hp2[1], c, bq2(&m->hp2[0], c, rest)); bd[0][c][i] = bq2(&m->ap, c, lo); }
      for (i32 b = 0; b < 3; b++) { float lv = maxf(fabsf_(bd[b][0][i]), fabsf_(bd[b][1][i])); m->env[b] = lv > m->env[b] ? lv + (m->env[b] - lv) * aA : lv + (m->env[b] - lv) * aR; }
    }
    // 2) gain curve once per block (the logs and exps), ramped smoothly across it
    for (i32 b = 0; b < 3; b++) {
      float ld = lin2db(m->env[b] + 1e-9f), gd = 0;
      if (ld > thrA) gd = slA * (ld - thrA);                                   // downward above the top threshold
      else if (ld < thrB) gd = minf(slB * (thrB - ld), 30.f) * clampf((ld + 80.f) * 0.05f, 0.f, 1.f);   // upward below the bottom one, fading out from -60 to -80 dB: never lifts the noise floor or true silence
      // upward gain rises only at the release speed and falls at once: a note starting out of silence is never caught mid-lift (it used to jump up to +12 dB for a block)
      if (gd > 0.f) { const float ru = 1.f - fexp(-(float)nn / (rel * SR)); gd = m->up[b] + (gd - m->up[b]) * ru; } m->up[b] = maxf(gd, 0.f);
      f->vis[b] = gd;
      float g1 = db2lin(gd) * gb[b] * outg, g0 = m->init ? m->g[b] : g1, dg = (g1 - g0) / nn; m->g[b] = g1;
      float* bl = bd[b][0]; float* br = bd[b][1];
      if (b == 0) for (i32 i = 0; i < nn; i++) { g0 += dg; L[o + i] = bl[i] * g0; R[o + i] = br[i] * g0; }
      else for (i32 i = 0; i < nn; i++) { g0 += dg; L[o + i] += bl[i] * g0; R[o + i] += br[i] * g0; }
    }
    m->init = 1;
  }
  // a ceiling far above any working level: with Input and the band and output gains all up and Downward off, the stack reaches +70 dB,
  // which the master would only cut off. Past +18 dBFS the output bends smoothly toward +21.6 dBFS; below it nothing changes.
  for (i32 i = 0; i < n; i++) { L[i] = mbCeil(L[i]); R[i] = mbCeil(R[i]); }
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
  float f1 = expmap(s[0], 40, 1000), f2 = expmap(s[1], 800, 12000); if (f2 < f1 * 1.5f) f2 = f1 * 1.5f; mbXover(&m->x, f1, f2);
  const float mix = s[2], tm = expmap(s[3], 0.1f, 10.f), outg = db2lin(linmap(s[4], -24, 24)), knee = s[5] >= 0.5f ? 6.f : 0.f;
  const i32 rms = s[6] >= 0.5f, solo = (i32)(s[7] * 3.f + 0.5f), lowOn = s[8] >= 0.5f, highOn = s[9] >= 0.5f;
  float ing[3], thA[3], slA[3], thB[3], slB[3], aA[3], aR[3], relS[3], gb[3];
  for (i32 b = 0; b < 3; b++) { const float* q = s + 10 + 8 * b;
    ing[b] = db2lin(linmap(q[0], -24, 24)); thA[b] = linmap(q[1], -60, 0); slA[b] = mbdAboveSlope(q[2]); thB[b] = linmap(q[3], -80, 0); if (thB[b] > thA[b]) thB[b] = thA[b]; slB[b] = mbdBelowSlope(q[4]);
    float at = expmap(q[5], 0.0001f, 0.3f) * tm, rl = expmap(q[6], 0.01f, 3.f) * tm; relS[b] = rl; aA[b] = fexp(-1.f / (at * SR)); aR[b] = fexp(-1.f / (rl * SR)); gb[b] = db2lin(linmap(q[7], -24, 24)); }
  const float aMs = fexp(-1.f / (0.01f * SR));   // the RMS window: 10 ms
  enum { MBN = 64 };
  float bd[3][2][MBN];
  for (i32 o = 0; o < n; o += MBN) { const i32 nn = n - o < MBN ? n - o : MBN;
    for (i32 i = 0; i < nn; i++) {
      for (i32 c = 0; c < 2; c++) { float x = c ? R[o + i] : L[o + i]; MbSt* X = &m->x;
        float lo = bq2(&X->lp1[1], c, bq2(&X->lp1[0], c, x)), rest = bq2(&X->hp1[1], c, bq2(&X->hp1[0], c, x));
        float mid = bq2(&X->lp2[1], c, bq2(&X->lp2[0], c, rest)), hi = bq2(&X->hp2[1], c, bq2(&X->hp2[0], c, rest)); lo = bq2(&X->ap, c, lo);
        if (!lowOn) { mid += lo; lo = 0.f; } if (!highOn) { mid += hi; hi = 0.f; }   // a band switched off joins the middle one
        bd[0][c][i] = lo * ing[0]; bd[1][c][i] = mid * ing[1]; bd[2][c][i] = hi * ing[2]; }
      for (i32 b = 0; b < 3; b++) { float l = bd[b][0][i], r = bd[b][1][i], lv;
        if (rms) { m->ms[b] = (l * l + r * r) * 0.5f + (m->ms[b] - (l * l + r * r) * 0.5f) * aMs; lv = sqrtf_(m->ms[b] * 2.f); } else lv = maxf(fabsf_(l), fabsf_(r));   // RMS reads a sine's peak level, like peak does
        m->env[b] = lv > m->env[b] ? lv + (m->env[b] - lv) * aA[b] : lv + (m->env[b] - lv) * aR[b]; }
    }
    for (i32 b = 0; b < 3; b++) {
      const i32 live = b == 1 || (b == 0 ? lowOn : highOn);
      float ld = lin2db(m->env[b] + 1e-9f), gd = 0.f;
      if (live) { gd = mbdKnee(ld - thA[b], slA[b], knee) + mbdKnee(thB[b] - ld, slB[b], knee); 
        if (gd > 0.f) gd = minf(gd, 30.f) * clampf((ld + 80.f) * 0.05f, 0.f, 1.f);   // lifts fade out from -60 to -80 dB: silence and the noise floor stay put
        gd = maxf(gd, -60.f);
        if (gd > 0.f) { const float ru = 1.f - fexp(-(float)nn / (relS[b] * SR)); gd = m->up[b] + (gd - m->up[b]) * ru; } m->up[b] = maxf(gd, 0.f); }   // a lift rises at the release speed: a note out of silence is never caught mid-lift
      f->vis[b] = gd; f->vis[3 + b] = live ? ld : -120.f;
      float g1 = live ? (1.f - mix) / ing[b] + mix * db2lin(gd) * gb[b] * outg : 0.f; if (solo && solo - 1 != b) g1 = 0.f;   // Mix blends each band with its own dry part: in phase, so no comb filtering at the splits
      float g0 = m->init ? m->g[b] : g1, dg = (g1 - g0) / nn; m->g[b] = g1;
      float* bl = bd[b][0]; float* br = bd[b][1];
      if (b == 0) for (i32 i = 0; i < nn; i++) { g0 += dg; L[o + i] = bl[i] * g0; R[o + i] = br[i] * g0; }
      else for (i32 i = 0; i < nn; i++) { g0 += dg; L[o + i] += bl[i] * g0; R[o + i] += br[i] * g0; }
    }
    m->init = 1;
  }
}

/* ================= Tape: Studio, Cassette, Worn ================= */
enum { TBL = 8192 };
struct TapeSt { OvS os[2], dry[2]; float dl[2][TBL]; float b[2][TBL]; u32 w; float em[2], de[2], lp[2], hp[2], wph, fph, wn, wnz, dz, drop; u32 rng; BQ2 bump; float lastBump, ng; };
static const float TAPEW = 0.0025f;   // how far the wow pulls the tape, in seconds
static inline float tapeLate(const Fx* f) { return (0.006f + f->s[2] * (f->mode == 0 ? 1.f : f->mode == 1 ? 2.2f : 3.5f) * TAPEW * 0.5f) * SR; }   // from one head to the other, at the middle of the wow
// params: Drive, Bump, Wow, Flutter, Hiss, Tone, Mix, Output
static NOINL void fx_tape(Fx* f, float* L, float* R, i32 n) {
  TapeSt* t = (TapeSt*)f->st; float* s = f->s; const i32 m = f->mode;
  float dg = db2lin(linmap(s[0], -6, 24)), wow = s[2] * (m == 0 ? 1.f : m == 1 ? 2.2f : 3.5f), flt = s[3] * (m == 0 ? 1.f : 2.f), hiss = s[4] * s[4] * (m == 1 ? 0.012f : 0.005f) * noiseGate(&t->ng, L, R, n);
  float lpHz = expmap(1.f - s[5], 3000.f, 20000.f) * (m == 0 ? 1.f : m == 1 ? 0.6f : 0.4f), mix = s[6], og = db2lin(linmap(s[7], -12, 12));
  float bump = s[1] * 6.f; if (bump != t->lastBump) { t->lastBump = bump; bq2Set(&t->bump, BQ_PEAK, 75.f, 0.9f, bump); }
  const float emA = onepole(2500.f), lpA = onepole(lpHz), hpA = onepole(25.f), base = 0.006f * SR, wD = wow * TAPEW * SR, fD = flt * 0.0003f * SR, idg = 1.f / sqrtf_(dg), mid = tapeLate(f);
  for (i32 i = 0; i < n; i++) {
    t->wph += 0.45f / SR; if (t->wph >= 1.f) t->wph -= 1.f; t->fph += 8.f / SR; if (t->fph >= 1.f) t->fph -= 1.f;
    if ((i & 31) == 0) t->wn = frnd(&t->rng); t->wnz += (t->wn - t->wnz) * 0.0015f;
    if (m == 2 && frnd(&t->rng) > 0.99995f) t->drop = 1.f; t->drop *= 0.9993f;                   // worn tape: the odd dropout
    float d = base + wD * (0.5f + 0.5f * fsin(6.28318531f * t->wph) + 0.4f * t->wnz) + fD * fsin(6.28318531f * t->fph);
    for (i32 c = 0; c < 2; c++) { float* x = c ? R : L, dry = x[i], v = dry;
      if (mix < 0.9995f) { t->dl[c][t->w] = ovDry(&t->dry[c], 4, dry); if (mix > 0.f) { const float late = rdBack(t->dl[c], TBL - 1, t->w, mid); dry += (late - dry) * minf(1.f, mix * 200.f); } }   // the untouched side waits as long as the tape (at the middle of its wow)
      v += 1.0f * (v - op1(&t->em[c], v, emA)); { float u[4]; ovUp(&t->os[c], 4, v * dg, u); for (i32 j = 0; j < 4; j++) u[j] = fsat(u[j]); v = ovDown(&t->os[c], 4, u) * idg; } { float lo = op1(&t->de[c], v, emA); v = lo + (v - lo) / 2.f; }
      v = bq2(&t->bump, c, v); v += frnd(&t->rng) * hiss;
      t->b[c][t->w] = v; float y = rdBack(t->b[c], TBL - 1, t->w, d);
      y = op1(&t->lp[c], y, lpA); y -= op1(&t->hp[c], y, hpA); y *= og * (1.f - 0.8f * t->drop);
      x[i] = dry + (y - dry) * mix; }
    t->w = (t->w + 1) & (TBL - 1);
  }
}

/* ================= Gate ================= */
struct GateSt { float env, g, hold; i32 open; };
// params: Threshold, Range, Attack, Hold, Release, Hysteresis
static NOINL void fx_gate(Fx* f, float* L, float* R, i32 n, const float* kL, const float* kR) {
  GateSt* g = (GateSt*)f->st; float* s = f->s;
  float thr = linmap(s[0], -80, 0), floorG = db2lin(-linmap(s[1], 0, 80)), atk = expmap(s[2], 0.05f, 50.f) * 0.001f, holdN = linmap(s[3], 0, 500) * 0.001f * SR, rel = expmap(s[4], 5.f, 2000.f) * 0.001f, hy = linmap(s[5], 0, 12);
  const float eA = fexp(-1.f / (0.0005f * SR)), eR = fexp(-1.f / (0.02f * SR)), gA = 1.f - fexp(-1.f / (atk * SR)), gR = 1.f - fexp(-1.f / (rel * SR));
  for (i32 i = 0; i < n; i++) {
    float lv = maxf(fabsf_(kL ? kL[i] : L[i]), fabsf_(kR ? kR[i] : R[i])); g->env = lv > g->env ? lv + (g->env - lv) * eA : lv + (g->env - lv) * eR;
    float ld = lin2db(g->env + 1e-9f);
    if (ld > thr) { g->open = 1; g->hold = holdN; } else if (ld < thr - hy) { if (g->hold > 0) g->hold -= 1.f; else g->open = 0; }
    float tgt = g->open ? 1.f : floorG; g->g += (tgt - g->g) * (tgt > g->g ? gA : gR);
    L[i] *= g->g; R[i] *= g->g;
  }
  f->vis[0] = lin2db(g->g + 1e-9f);
}

/* ================= Disperser: a chain of identical allpasses smears a band in time (zaps, lasers, thicker transients) ================= */
enum { DSPN = 48 };
// h1/h2[k] is the input history of stage k, which is also the output history of stage k-1: one shared pair per link,
// so each allpass costs two multiplies (y = a2(x - y2) + a1(x1 - y1) + x2). Both channels run side by side.
struct DispSt { float h1[DSPN + 1][2], h2[DSPN + 1][2]; };
// params: Amount, Frequency, Pinch, Mix
static NOINL void fx_disp(Fx* f, float* L, float* R, i32 n) {
  DispSt* d = (DispSt*)f->st; float* s = f->s; float st = 1.f + s[0] * (DSPN - 1); i32 ns = (i32)st; float frac = st - ns; if (ns >= DSPN) { ns = DSPN; frac = 0; }
  float fc = expmap(s[1], 20, 20000), Q = expmap(s[2], 0.2f, 8.f), mix = s[3];
  if (mix < 0.0005f) return;
  float w = 6.28318531f * clampf(fc, 20.f, 0.45f * SR) / SR, al = fsin(w) / (2.f * Q), a0 = 1.f + al, a1 = -2.f * fcos(w) / a0, a2 = (1.f - al) / a0;
  const i32 K = ns + (frac > 0.f ? 1 : 0) > DSPN ? DSPN : ns + (frac > 0.f ? 1 : 0);
  float (*h1)[2] = d->h1, (*h2)[2] = d->h2;
  for (i32 i = 0; i < n; i++) {
    float vl = L[i], vr = R[i], pl = vl, pr = vr;
    for (i32 k = 0; k < K; k++) {
      float yl = a2 * (vl - h2[k + 1][0]) + a1 * (h1[k][0] - h1[k + 1][0]) + h2[k][0];
      float yr = a2 * (vr - h2[k + 1][1]) + a1 * (h1[k][1] - h1[k + 1][1]) + h2[k][1];
      h2[k][0] = h1[k][0]; h1[k][0] = vl; h2[k][1] = h1[k][1]; h1[k][1] = vr;
      pl = vl; pr = vr; vl = yl; vr = yr;
    }
    h2[K][0] = h1[K][0]; h1[K][0] = vl; h2[K][1] = h1[K][1]; h1[K][1] = vr;
    if (frac > 0.f && ns < DSPN) { vl = pl + (vl - pl) * frac; vr = pr + (vr - pr) * frac; }
    L[i] += (vl - L[i]) * mix; R[i] += (vr - R[i]) * mix;
  }
}

/* ================= Utility: bass mono (added to the original; extra param 3) ================= */
struct UtilSt { float z1, z2; };
static NOINL void fx_util2(Fx* f, float* L, float* R, i32 n) {
  UtilSt* u = (UtilSt*)f->st; if (!u || f->s[3] < 0.001f) return; float a = onepole(expmap(f->s[3], 20, 500));
  for (i32 i = 0; i < n; i++) { float m = (L[i] + R[i]) * 0.5f, sd = (L[i] - R[i]) * 0.5f, lo = op1(&u->z2, op1(&u->z1, sd, a), a); sd -= lo; L[i] = m + sd; R[i] = m - sd; }
}
