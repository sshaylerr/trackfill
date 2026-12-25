/* ================= the consoles, second version (2026-12-25) =================
   Included by engine.cpp after the first version, which songs made with it keep (Fx::gen, Chan::ckind 0 to 2).

   Drive is gain into the desk's own input stage, 0 to +30 dB, and the loudness is held where it was. The stages stand on Airwindows' models of
   these kinds of desk (MIT licence, Copyright (c) 2018 Chris Johnson, https://github.com/airwindows/airwindows; the licence is in NOTICE):
   the coupling (a high-pass that leans with the signal), the curve, how fast the stage can move (the slew clamp) and how far up it reaches.
     Clean     its curve stays straight until just under the rail and then folds; odd harmonics; the fastest of the three
     Punchy    second harmonic first, third as it nears the rail; an output transformer that fills up at the bottom; its rail gives a little
               when it's held down (about 2 dB, after some 35 ms), so the front of a hit stands out
     Warm      a round curve that leans further to one side the harder it's pushed, so second and third come up together; a bigger transformer; the slowest
     Crunchy   a small mixer's trim: flat out to the rail, then a hard edge, and nothing much above 19 kHz
   The filters run at twice the rate, what bends the wave at four times, averaged over each step (opStep in os.inc), so what it adds doesn't fold back. */
enum { DK_CLEAN = 4, DK_PUNCHY, DK_WARM, DK_CRUNCHY };
struct DeskK { float rail, hp, lp, q1, q2, slew, coreHz, coreAt, lean; };   // rail: 0 dB of Drive clips at this times full scale (over the curve's own corner); hp: per step at 44.1 kHz; coreAt: 1 / the transformer's limit; lean: how far the coupling leans with the signal, which sets the stage off centre as it's pushed
static const DeskK DESK[4] = {
  { 1.5849f, 0.004913f * 0.5f, 23011.f, 1.61803399f, 0.61803399f, 0.84934656f, 0.f, 1.f, 0.06f },
  { 1.9953f, 0.004096f * 0.5f, 27216.f, 1.61803399f, 0.61803399f, 0.59969536f, 70.f, 1.1f, 0.1f },
  { 1.5849f, 0.005832f * 0.5f, 28811.f, 1.61803399f, 0.61803399f, 0.33362176f, 110.f, 1.5f, 0.25f },
  { 1.f, 0.001860867f, 19160.f, 0.431684982f, 1.1582298f, 0.f, 0.f, 1.f, 0.f } };
struct DeskSt { OvP os; StP ls; f2 hp, lf, a1, a2, a3, a4, b1, b2, b3, b4, sa, sb, sc, sk, dx, dy; float ca[3], cb[3], env, g, w, gl, ei, eo, cor; u32 cnt; i32 kind; };

INL f2 rail2(f2 x, float m) { const f2 v = x < f2s(-m) ? f2s(-m) : x; return v > f2s(m) ? f2s(m) : v; }
INL f2 rail01(f2 x) { const f2 v = x < f2s(0.f) ? f2s(0.f) : x; return v > f2s(1.f) ? f2s(1.f) : v; }
// the curves and their integrals. spir: sin(x|x|)/|x|, straight to within a fifth power, up to its top at 1.2533; quin: x - 0.1768 x^5 up to 1
template <class T> INL T spir(T x0) { const T x = clampf(x0, -1.25331414f, 1.25331414f), u = x * x, q = u * u; return x * (1.f + q * (-0.166666667f + q * (0.00833333333f + q * (-0.000198412698f + q * 2.75573192e-6f)))); }
template <class T> INL T spirI(T x) { const T a = fabsf_(x), c = clampf(a, 0.f, 1.25331414f), u = c * c, q = u * u; return u * (0.5f + q * (-0.0277777778f + q * (0.000833333333f + q * (-1.41723356e-5f + q * 1.53094369e-7f)))) + (a - c) * 0.797884561f; }
template <class T> INL T quin(T x0) { const T x = clampf(x0, -1.f, 1.f), u = x * x; return x * (1.f - 0.1768f * u * u); }
template <class T> INL T quinI(T x) { const T a = fabsf_(x), c = clampf(a, 0.f, 1.f), u = c * c; return u * (0.5f - 0.0294666667f * u * u) + (a - c) * 0.8232f; }
static const auto SPIR = [](auto x) { return spir(x); }; static const auto SPIRI = [](auto x) { return spirI(x); };
static const auto QUIN = [](auto x) { return quin(x); }; static const auto QUINI = [](auto x) { return quinI(x); };

static void deskLp(float* c, double fc, double Q) { if (fc > 0.9 * SR) fc = 0.9 * SR; const double w = 3.141592653589793 * fc / (2.0 * SR), K = dcos_(w - 1.5707963267948966) / dcos_(w), nm = 1 / (1 + K / Q + K * K);   // at twice the rate
  c[0] = (float)(K * K * nm); c[1] = (float)(2 * (K * K - 1) * nm); c[2] = (float)((1 - K / Q + K * K) * nm); }
// how much louder or quieter the stage alone makes a full, ordinary sound (a sine at -12 dB): the level match starts from here and learns the rest
static float deskLevel(i32 K, float g) { const float a = 0.25f * g / DESK[K - DK_CLEAN].rail; float s = 0.f;
  for (i32 i = 0; i < 8; i++) { const float x = a * fsin((i + 0.5f) * 0.196349541f), y = K == DK_WARM ? fsat(x) : K == DK_CRUNCHY ? quin(x) : spir(x); s += y * y; }
  return 0.176776695f / (sqrtf_(s * 0.125f) * DESK[K - DK_CLEAN].rail + 1e-9f); }

// how far past what it can move in a step the wave wants to go: nothing up to half of th, all of it from one and a half (and that curve's integral, so it's averaged over the step as well)
INL f2 slewR(f2 c, f2 it) { const f2 a = __builtin_elementwise_abs(c) * it - f2s(0.5f), e = rail01(a), v = f2s(0.5f) * e * e + (a > e ? a - e : f2s(0.f)); return c < f2s(0.f) ? -v : v; }
INL f2 slewI(f2 c, f2 it) { const f2 a = __builtin_elementwise_abs(c) * it - f2s(0.5f), e = rail01(a), t = a > e ? a - e : f2s(0.f); return e * e * e * f2s(0.166666667f) + t * f2s(0.5f) * (f2s(1.f) + t); }

template <i32 K> static NOINL void deskRun(DeskSt* d, float* L, float* R, i32 n, float g1, float w1) {
  const DeskK& k = DESK[K - DK_CLEAN]; Held<OvP> o = d->os; const f2 ir = f2s(1.f / k.rail), one = f2s(1.f), lean = f2s(k.lean), h5 = f2s(0.5f);
  f2 hp = d->hp, lf = d->lf, a1 = d->a1, a2 = d->a2, a3 = d->a3, a4 = d->a4, b1 = d->b1, b2 = d->b2, b3 = d->b3, b4 = d->b4, sa = d->sa, sb = d->sb, sc = d->sc, sk = d->sk, dx = d->dx, dy = d->dy;
  const f2 ha = f2s(k.hp * 44100.f / SR), la = f2s(1.f - fexp(-3.14159265f * k.coreHz / SR)), ca0 = f2s(d->ca[0]), ca1 = f2s(d->ca[1]), ca2 = f2s(d->ca[2]), cb0 = f2s(d->cb[0]), cb1 = f2s(d->cb[1]), cb2 = f2s(d->cb[2]);
  const float lim = k.slew * 0.125f; i32 past = 1; const f2 th = f2s(k.slew * 0.25f), it = f2s(K == DK_CRUNCHY ? 0.f : 4.f / k.slew), kc = f2s(k.coreAt), ikc = f2s(1.f / k.coreAt), dc = f2s(1.f - 6.28318531f * (K == DK_CRUNCHY ? 2.f : 5.f) / SR);
  const float up = 1.f - fexp(-1.f / ((K == DK_PUNCHY ? 0.035f : 0.012f) * SR)), dn = 1.f - fexp(-1.f / ((K == DK_PUNCHY ? 0.14f : 0.09f) * SR));
  const float gl1 = g1 == d->g ? d->gl : deskLevel(K, g1), dg = (g1 - d->g) / n, dl = (gl1 - d->gl) * k.rail / n, dw = (w1 - d->w) / n, cor = d->cor;
  const float al = 1.f / minf((float)d->cnt + 0.05f * SR, 2.f * SR);   // the level match listens over 2 s (from 50 ms at the start), so it follows the part, not the notes: a held note still leans on the stage
  float g = d->g, gl = d->gl * k.rail, w = d->w, env = d->env, ei = d->ei, eo = d->eo;
  StpP ls = K == DK_CLEAN || K == DK_PUNCHY ? opStart(d->ls, SPIRI) : K == DK_WARM ? opStart(d->ls, FSATI) : opStart(d->ls, QUINI);
  for (i32 i = 0; i < n; i++) {
    g += dg; gl += dl; w += dw; const f2 x0 = { L[i], R[i] }, x = x0 * ir * f2s(g);
    if (K == DK_CRUNCHY) hp += (x - hp) * ha; else hp += (x - hp) * (ha * (one - rail2(x, 1.25331414f) * lean));   // the coupling
    // to twice the rate for the filters, four times for what bends
    const f4 t = hp1(o.u1, dup2(x - hp + 1e-18f)); f2 v[2] = { SHUF(t, t, 0, 2), SHUF(t, t, 1, 3) }; f4 u[2]; float m = 0.f;
    for (i32 j = 0; j < 2; j++) { f2 y = ca0 * (v[j] + a1 + a1 + a2) - ca1 * a3 - ca2 * a4; a2 = a1; a1 = v[j]; a4 = a3; a3 = y;
      if (K == DK_PUNCHY || K == DK_WARM) { lf += (y - lf) * la; y += fsat(lf * kc) * ikc - lf; }   // the transformer: the bottom fills its core first
      u[j] = hp2(o.u2, dup2(y)); }
    if (K == DK_CLEAN) { u[0] = opStep(u[0], ls, SPIR, SPIRI); u[1] = opStep(u[1], ls, SPIR, SPIRI); }
    else if (K == DK_CRUNCHY) { u[0] = opStep(u[0], ls, QUIN, QUINI); u[1] = opStep(u[1], ls, QUIN, QUINI); }
    else if (K == DK_PUNCHY) { const float r = 1.f - 0.22f * env; const f4 r4 = f4s(r), ir4 = f4s(1.f / r), p = opStep(u[0] * ir4, ls, SPIR, SPIRI) * r4, q = opStep(u[1] * ir4, ls, SPIR, SPIRI) * r4, a = max4(abs4(p), abs4(q)); m = minf(1.f, maxf(maxf(a[0], a[1]), maxf(a[2], a[3])) * 1.2533f); u[0] = p + p * p * f4s(0.02f); u[1] = q + q * q * f4s(0.02f); }
    else { const float b = 0.02f + 0.4f * env * env, z = fsat(b); const f4 b4 = f4s(b), z4 = f4s(z), n4 = f4s(1.f / (1.f - z * z)), a = max4(abs4(u[0]), abs4(u[1])); m = minf(1.f, maxf(maxf(a[0], a[1]), maxf(a[2], a[3]))); u[0] = (opStep(u[0] + b4, ls, FSAT, FSATI) - z4) * n4; u[1] = (opStep(u[1] + b4, ls, FSAT, FSATI) - z4) * n4; }
    if (K == DK_PUNCHY || K == DK_WARM) env += (m - env) * (m > env ? up : dn);
    if (K != DK_CRUNCHY) for (i32 j = 0; j < 2; j++) { f2 q[2] = { SHUF(u[j], u[j], 0, 2), SHUF(u[j], u[j], 1, 3) };   // it can only move so fast
      for (i32 h = 0; h < 2; h++) { const f2 y = q[h], c = (sb - sc) * f2s(0.381966011f) - (sa - sb) * f2s(0.618033989f) + y - sa, ac = __builtin_elementwise_abs(c); const i32 on = ac[0] > lim || ac[1] > lim; f2 z = y;
        if (on || past) { const f2 dk = c - sk, r = slewR((c + sk) * h5, it), av = (slewI(c, it) - slewI(sk, it)) * th / dk; z = y - th * (__builtin_elementwise_abs(dk) < th * f2s(0.05f) ? r : av); }
        past = on; sk = c; sc = sb; sb = sa; sa = y + (z - y) * f2s(0.618033989f); q[h] = z; }
      u[j] = SHUF(q[0], q[1], 0, 2, 1, 3); }
    const f4 p = hp2<1>(o.d2, u[0]), q = hp2<1>(o.d2, u[1]); v[0] = (SHUF(p, p, 0, 2) + SHUF(p, p, 1, 3)) * h5; v[1] = (SHUF(q, q, 0, 2) + SHUF(q, q, 1, 3)) * h5;
    for (i32 j = 0; j < 2; j++) { const f2 z = cb0 * (v[j] + b1 + b1 + b2) - cb1 * b3 - cb2 * b4; b2 = b1; b1 = v[j]; b4 = b3; b3 = z; v[j] = z; }
    const f4 c = hp1<0>(o.d1, SHUF(v[1], v[0], 0, 2, 1, 3)); const f2 s = (SHUF(c, c, 0, 2) + SHUF(c, c, 1, 3)) * h5; dy = s - dx + dc * dy; dx = s;
    const f2 z = dy * f2s(gl), xx = x0 * x0, zz = z * z, y = x0 + (z * f2s(cor) - x0) * f2s(w); ei += (xx[0] + xx[1] - ei) * al; eo += (zz[0] + zz[1] - eo) * al; L[i] = y[0]; R[i] = y[1]; }
  d->os = o; opStop(d->ls, ls); d->hp = hp; d->lf = lf; d->a1 = a1; d->a2 = a2; d->a3 = a3; d->a4 = a4; d->b1 = b1; d->b2 = b2; d->b3 = b3; d->b4 = b4; d->sa = sa; d->sb = sb; d->sc = sc; d->sk = sk; d->dx = dx; d->dy = dy;
  d->env = env; d->g = g1; d->gl = gl1; d->w = w1; d->ei = ei; d->eo = eo; if (d->cnt < 0x7fffffffu) d->cnt += n;
  const float t = sqrtf_((ei + 1e-12f) / (eo + 1e-12f)); d->cor += (clampf(t, 0.25f, 4.f) - cor) * (1.f - fexp(-(float)n / (0.05f * SR)));
}
static void deskIn(Chan* C, float* L, float* R, i32 n) {
  DeskSt* d = C->desk; const float t = C->drv; if (t < 1e-4f && (!d || d->kind != C->ckind || d->w < 1e-3f)) { if (d) d->kind = 0; return; }   // off, and faded out: it costs nothing
  if (!d) { d = C->desk = (DeskSt*)tf_malloc(sizeof(DeskSt)); if (!d) return; d->kind = 0; }
  const float gt = db2lin(30.f * t);
  if (d->kind != C->ckind) { zero(d, sizeof(DeskSt)); d->kind = C->ckind; const DeskK& k = DESK[d->kind - DK_CLEAN]; deskLp(d->ca, k.lp, k.q1); deskLp(d->cb, k.lp, k.q2); d->g = gt; d->gl = deskLevel(d->kind, gt); d->ei = d->eo = 1e-4f; d->cor = 1.f; }
  const float s = 1.f - fexp(-(float)n / (0.008f * SR)), wt = t < 1e-4f ? 0.f : 1.f; float g1 = d->g + (gt - d->g) * s, w1 = d->w + (wt - d->w) * s; if (fabsf_(g1 - gt) < 1e-4f * gt) g1 = gt; if (fabsf_(w1 - wt) < 1e-4f) w1 = wt;
  (d->kind == DK_CLEAN ? deskRun<DK_CLEAN> : d->kind == DK_PUNCHY ? deskRun<DK_PUNCHY> : d->kind == DK_WARM ? deskRun<DK_WARM> : deskRun<DK_CRUNCHY>)(d, L, R, n, g1, w1);
}

/* ---------- the EQs, second version ----------
   Clean: on Classic a mid's Q stays what its knob says however far it's pushed; on Modern it opens up at small gains and reaches the knob's Q at full gain. The bands
   share two amplifiers, HF with HMF and LMF with LF, so two boosts at one place add as amounts, not as decibels (+15 and +15 make +20.5, not +30), and two cuts are that turned over.
   Punchy: its bells are about two octaves wide at 2 dB and one and a quarter at 12 (at half the gain).
   Warm: every band from the module's circuit (below). Clean's and Punchy's shelves stand where their filters do: nearly all the way at the printed frequency.
   Crunchy (type 46): first-order shelves, 3 dB short of full at 80 Hz and 12 kHz; a very wide bell (3.3 octaves), at 2.5 kHz unless it's moved; a low cut at 75 Hz, 18 dB an octave.
   Params: 0 high ±15, 1 mid ±12, 2 mid freq 100 Hz–8 kHz, 3 low ±15, 4 low cut. */
static inline float q40(float g) { return db2lin(fabsf_(g) * 0.5f); }   // 10^(g/40)
// a shelf's printed frequency is its filter's own corner, 3 dB short of all the way at full gain; the filters here are drawn up by the middle of the slope: how far apart the two are
static inline float shelfAt(float g, i32 order2) { return db2lin(fabsf_(g) * (order2 ? 0.125f : 0.5f)); }
static void ceqCoef2(Fx* f, CeqSt* e) {   // every band is drawn up as a boost; on is 1 for a boost, -1 for a cut
  const float* s = f->s; const i32 modern = s[14] >= 0.5f; ceqCoef(f, e); for (i32 b = 2; b < 6; b++) e->on[b] = 0;
  const float gh = linmap(s[2], -15, 15), gb = linmap(s[11], -15, 15), mm = ceqMidMax(s[7], modern), ml = ceqMidMax(s[10], modern), gm = (s[5] * 2.f - 1.f) * mm, gl = (s[8] * 2.f - 1.f) * ml;
  const auto bell = [&](i32 b, double fr, float q, float g, float top) { bqFrom(&e->q[b], mPeak(fr, q / q40(modern ? top : g), fabsf_(g))); e->on[b] = g > 0 ? 1 : -1; };
  if (fabsf_(gh) > 0.05f) { const double fr = expmap(s[3], 1500.f, 16000.f); if (s[4] >= 0.5f) bell(2, fr, 1.2f, gh, 15.f); else { bqFrom(&e->q[2], mShelf(1, modern, fr / shelfAt(gh, modern), 1.1, fabsf_(gh))); e->on[2] = gh > 0 ? 1 : -1; } }
  if (fabsf_(gm) > 0.05f) bell(3, expmap(s[6], 600.f, 7000.f), ceqQ(s[7]), gm, mm);
  if (fabsf_(gl) > 0.05f) bell(4, expmap(s[9], 200.f, 2500.f), ceqQ(s[10]), gl, ml);
  if (fabsf_(gb) > 0.05f) { const double fr = expmap(s[12], 30.f, 450.f); if (s[13] >= 0.5f) bell(5, fr, 1.2f, gb, 15.f); else { bqFrom(&e->q[5], mShelf(0, modern, fr * shelfAt(gb, modern), 1.1, fabsf_(gb))); e->on[5] = gb > 0 ? 1 : -1; } }
}
INL f2 bqPast(const BqP& z) { return z.b1 * z.x1 + z.b2 * z.x2 - z.a1 * z.y1 - z.a2 * z.y2; }
INL void bqTake(BqP& z, f2 x, f2 past) { z.x2 = z.x1; z.x1 = x; z.y2 = z.y1; z.y1 = z.b0 * x + past; }
static NOINL void ceqPairs(CeqSt* e, float* L, float* R, i32 n) {
  for (i32 p = 2; p < 6; p += 2) { const i32 A = e->on[p], B = e->on[p + 1]; if (!A && !B) continue;
    BqP a = bqLoad(&e->q[p]), b = bqLoad(&e->q[p + 1]); const f2 one = f2s(1.f); f2 dn = one; if (A < 0) dn += a.b0 - one; if (B < 0) dn += b.b0 - one; dn = one / dn;
    for (i32 i = 0; i < n; i++) { const f2 x = { L[i], R[i] }; f2 y = x; if (A > 0) y += bqP(a, x) - x; if (B > 0) y += bqP(b, x) - x;
      if (A < 0 || B < 0) { const f2 pa = bqPast(a), pb = bqPast(b); if (A < 0) y -= pa; if (B < 0) y -= pb; y *= dn; if (A < 0) bqTake(a, y, pa); if (B < 0) bqTake(b, y, pb); }   // what comes out, sent through the boosts, has to give what went in
      L[i] = y[0]; R[i] = y[1]; }
    bqSave(&e->q[p], a); bqSave(&e->q[p + 1], b); }
}
static inline float peqQ2(float g) { return 0.56f + 0.045f * fabsf_(g); }
/* Warm, from the module's own circuit (part values from the published schematic, solved node by node; the result stands within 0.3 dB of the curves measured on a
   replica built from it). A band around one amplifier, boosted from the input as much as it's cut from the output, is H = (1 + X·F) / (1 - X·F), X = (G - 1) / (G + 1)
   for a gain of G, and F what its network lets through. Both shelves are broad: what's printed is where they are nearly all the way, not half way.
   WLOW: the low network at 35, 60, 110 and 220 Hz, F = (n2 s² + n1 s + d0) / (s³ + d2 s² + d1 s + d0) with s in units of three times that frequency:
   n2 / X², n1, d2, d1, d0, and how much the last four grow with X² (the pot loads the network). */
static const float WLOW[4][9] = { { 0.1421f, 4.6139f, 4.0523f, 4.6667f, 1.0976f, 1.9569f, 1.4316f, 1.8995f, 2.0879f }, { 0.1321f, 3.0542f, 3.1456f, 3.2369f, 0.8184f, 2.0453f, 1.2384f, 1.9288f, 2.1298f },
  { 0.1575f, 1.8569f, 2.6753f, 2.1923f, 0.5814f, 2.0391f, 0.9144f, 1.7602f, 1.7445f }, { 0.278f, 1.3838f, 3.3333f, 2.3342f, 0.7244f, 1.7553f, 0.3088f, 0.9045f, 0.5059f } };
static const float WHPF[4][3] = { { 0.8397f, 0.8404f, 0.4294f }, { 0.8219f, 1.1032f, 0.9905f }, { 0.9298f, 1.2952f, 1.1442f }, { 1.0353f, 1.322f, 1.084f } };   // the high-pass, times the printed frequency (where it is 1 dB down): second-order corner, its Q, first-order corner
static const float WMQ[6] = { 0.27f, 0.294f, 0.283f, 0.255f, 0.41f, 0.567f };   // the mid's width at small gains, at 360 Hz to 7.2 kHz (its coils and capacitors go in uneven steps)
static inline float gainX(float g) { const float v = db2lin(g); return (v - 1.f) / (v + 1.f); }
// a second-order section from its analogue polynomials (n0 + n1 s + n2 s²) / (d0 + d1 s + d2 s²), s in units of fu: the poles exact, the size right at DC, at fm and at Nyquist
static C5 m2poly(const double* N, const double* D, double fu, double fm) {
  const auto m2 = [&](double f) { const double z = f / fu, a = N[0] - N[2] * z * z, b = N[1] * z, c = D[0] - D[2] * z * z, d = D[1] * z; return (a * a + b * b) / (c * c + d * d); };
  const double w0 = 6.283185307179586 * fu * dsqrt_(D[0] / D[2]) / SR, q = 0.5 * D[1] / dsqrt_(D[0] * D[2]); C5 c;
  if (q <= 1) c.a1 = -2 * dexp_(-q * w0) * dcos_(dsqrt_(1 - q * q) * w0); else { const double y = dsqrt_(q * q - 1) * w0; c.a1 = -(dexp_(y - q * w0) + dexp_(-y - q * w0)); } c.a2 = dexp_(-2 * q * w0);
  const double wm = 6.283185307179586 * fm / SR, p1 = dsin2h_(wm), p0 = 1 - p1, p2 = 4 * p0 * p1, A0 = (1 + c.a1 + c.a2) * (1 + c.a1 + c.a2), A1 = (1 - c.a1 + c.a2) * (1 - c.a1 + c.a2), A2 = -4 * c.a2;
  const double B0 = A0 * m2(0), B1 = A1 * m2(0.5 * SR), B2 = (m2(fm) * (A0 * p0 + A1 * p1 + A2 * p2) - B0 * p0 - B1 * p1) / p2, r0 = dsqrt_(B0), r1 = dsqrt_(B1), W = 0.5 * (r0 + r1);
  c.b1 = 0.5 * (r0 - r1); c.b0 = 0.5 * (W + dsqrt_(W * W + B2)); c.b2 = W - c.b0; return c; }
static void weqCoef2(Fx* f, CeqSt* e) {
  const float* s = f->s; for (i32 b = 0; b < 6; b++) e->on[b] = 0; const i32 hi = disc(s[0], 5), li = disc(s[1], 5), mi = disc(s[3], 6); const float gl = linmap(s[2], -16, 16), gm = linmap(s[4], -18, 18), gh = linmap(s[6], -16, 16);
  e->h1 = hi > 0; if (e->h1) { const float* c = WHPF[hi - 1]; bq2Set(&e->q[0], BQ_HP, c[0] * WEQ_HP[hi], c[1], 0); e->on[0] = 1; e->ha = fexp(-6.28318531f * c[2] * WEQ_HP[hi] / SR); }
  if (li > 0 && fabsf_(gl) > 0.02f) { const float* c = WLOW[li - 1]; const float x = gainX(gl), q = x * x; if (e->lx == 0.f) zero(e->lz, sizeof(e->lz)); e->lx = x; e->lg = ftan(3.14159265f * 3.f * WEQ_LF[li] / SR); e->ln[0] = c[0] * q; for (i32 i = 0; i < 4; i++) (i ? e->ld[i - 1] : e->ln[1]) = c[1 + i] * (1.f + c[5 + i] * q); } else e->lx = 0.f;
  if (fabsf_(gm) > 0.05f) { const float x = gainX(gm), q = x * x; bqFrom(&e->q[3], mPeak(WEQ_MID[mi], WMQ[mi] * (1.f + 0.27f * q) / sqrtf_(1.f - q) * (s[5] >= 0.5f ? 2.6f : 1.f), gm)); e->on[3] = 1; }
  if (fabsf_(gh) > 0.05f) { const double x = gainX(fabsf_(gh)), q = x * x, n2 = x * (1 + 0.0325 * x), n1 = x * 0.0029 * (1 - 20.73 * q), d1 = 1.5599 * (1 + 0.402 * q), d0 = 0.4449 * (1 - 0.3474 * q);   // drawn up as a cut, turned over for a boost
    const double N[3] = { d0, d1 - n1, 1 - n2 }, D[3] = { d0, d1 + n1, 1 + n2 }; const C5 c = m2poly(N, D, 1000, 5000); bqFrom(&e->q[2], gh < 0 ? c : c5inv(c)); e->on[2] = 1; }
}
// the low band as the circuit has it, a network with the sound going round it: three integrators in a row, each step solved for both at once. Its numbers follow the knob without a jump, which its poles and zeros would not
static NOINL void weqLow(CeqSt* e, float* L, float* R, i32 n) {
  const float g = e->lg, X = e->lx, n2 = e->ln[0], n1 = e->ln[1], d2 = e->ld[0], d1 = e->ld[1], d0 = e->ld[2], A = 1.f / (1.f + g * (d2 + g * (d1 + g * d0))), G0 = g * (n2 + g * (n1 + g * d0)) * A, K = 1.f / (1.f - G0 * X);
  const f2 sa = f2s(d2 + g * (d1 + g * d0)), sb = f2s(d1 + g * d0), sc = f2s(d0), ta = f2s(n2 + g * (n1 + g * d0)), tb = f2s(n1 + g * d0), x2 = f2s(2.f), vX = f2s(X), vA = f2s(A), vG = f2s(G0), vK = f2s(K), vg = f2s(g); f2 a = ld2(e->lz[0]), b = ld2(e->lz[1]), c = ld2(e->lz[2]);
  for (i32 i = 0; i < n; i++) { const f2 x = { L[i], R[i] }, xx = x2 * x, S = sa * a + sb * b + sc * c, v = (vG * (vX * xx - S) + ta * a + tb * b + sc * c) * vK, h = vA * (vX * (xx + v) - S), p = vg * h + a, q = vg * p + b, r = vg * q + c;
    a = x2 * p - a + 1e-18f; b = x2 * q - b; c = x2 * r - c; L[i] = x[0] + v[0]; R[i] = x[1] + v[1]; }
  st2(e->lz[0], a); st2(e->lz[1], b); st2(e->lz[2], c); }
static void peqCoef2(Fx* f, CeqSt* e) {
  peqCoef(f, e); const float* s = f->s; const float gh = PEQ_G[disc(s[1], 11)], gm = PEQ_G[disc(s[4], 11)], gl = PEQ_G[disc(s[6], 11)];
  const double fh = PEQ_F[0][disc(s[0], 5)], fl = PEQ_F[2][disc(s[5], 5)];
  if (e->on[2]) bqFrom(&e->q[2], s[2] < 0.5f ? mPeak(fh, peqQ2(gh), gh) : mShelf(1, 1, fh / db2lin(fabsf_(gh) * 0.25f), 0.7071, gh));
  if (e->on[3]) bqFrom(&e->q[3], mPeak(PEQ_F[1][disc(s[3], 5)], peqQ2(gm), gm));
  if (e->on[5]) bqFrom(&e->q[5], s[7] < 0.5f ? mPeak(fl, peqQ2(gl), gl) : mShelf(0, 1, fl * db2lin(fabsf_(gl) * 0.25f), 0.7071, gl));
}
static void keqCoef(Fx* f, CeqSt* e) {
  const float* s = f->s; for (i32 b = 0; b < 6; b++) e->on[b] = 0; const float gh = linmap(s[0], -15, 15), gm = linmap(s[1], -12, 12), gl = linmap(s[3], -15, 15);
  e->h1 = s[4] >= 0.5f; if (e->h1) { bq2Set(&e->q[0], BQ_HP, 75.f, 1.f, 0); e->on[0] = 1; e->ha = fexp(-6.28318531f * 75.f / SR); }
  if (fabsf_(gh) > 0.05f) { bqFrom(&e->q[2], mShelf(1, 0, 12000.0 / q40(gh), 1, gh)); e->on[2] = 1; }
  if (fabsf_(gm) > 0.05f) { bqFrom(&e->q[3], mPeak(expmap(s[2], 100.f, 8000.f), 0.38 / q40(gm), gm)); e->on[3] = 1; }
  if (fabsf_(gl) > 0.05f) { bqFrom(&e->q[5], mShelf(0, 0, 80.0 * q40(gl), 1, gl)); e->on[5] = 1; }
}

/* ---------- the compressors, second version ----------
   Clean: a feedback compressor all the way (the detector hears a second copy of the gain element's output), so the ratio is the loop's gain plus one. The loop also speeds
   the attack up: the times printed are what you get at 4:1; at 2:1 they are twice that, at 10:1 well under half. The knee is a fixed amount of control voltage, so it
   narrows as the ratio goes up. Auto is the circuit's two resistor and capacitor pairs, one on the other: a short hit charges only the small pair (43 ms), what's
   held goes over into the big one (5.1 s). */
struct Cbus2St { float v1, v2; SVF hp; };
static NOINL void fx_cbus2(Fx* f, float* L, float* R, i32 n) {
  Cbus2St* c = (Cbus2St*)f->st; const float* s = f->s;
  const float ratios[3] = { 2.f, 4.f, 10.f }, shift[3] = { 0.f, 1.f, 2.5f }, atks[6] = { 0.0001f, 0.0003f, 0.001f, 0.003f, 0.01f, 0.03f }, rels[4] = { 0.1f, 0.3f, 0.6f, 1.2f };
  const i32 ri = disc(s[1], 3), rl = disc(s[3], 5), aut = rl > 3; const float S = ratios[ri] - 1.f, thr = linmap(s[0], -40, 0) + shift[ri], kn = 4.f, mk = db2lin(linmap(s[4], 0, 20)), mix = s[5];
  const float aA = 1.f - fexp(-1.f / (4.f * atks[disc(s[2], 6)] * SR)), aB = aut ? aA * 0.0691176f : 0.f, d1 = 1.f - fexp(-1.f / ((aut ? 0.0428f : rels[rl]) * SR)), d2 = 1.f - fexp(-1.f / (5.1f * SR));   // 0.47 and 6.8 µF; 91k and 750k
  const i32 hpOn = s[6] > 0.001f; float a1 = 0, a2 = 0, a3 = 0, k = 0; if (hpOn) svf_coef(expmap(s[6], 20, 500), 0.7071f, &a1, &a2, &a3, &k);
  float v1 = c->v1, v2 = aut ? c->v2 : 0.f;
  for (i32 i = 0; i < n; i++) {
    float xl = L[i], xr = R[i]; const float v = v1 + v2;
    if (hpOn) { float lp, bp; svf_tick(&c->hp, 0, xl, a1, a2, a3, &lp, &bp); xl = xl - k * bp - lp; svf_tick(&c->hp, 1, xr, a1, a2, a3, &lp, &bp); xr = xr - k * bp - lp; }
    const float z = S * (lin2db(maxf(fabsf_(xl), fabsf_(xr)) + 1e-9f) - v - thr), t = z <= -kn ? 0.f : z < kn ? (z + kn) * (z + kn) / (4.f * kn) : z, q = t > v ? t - v : 0.f;
    v1 += q * aA - v1 * d1; v2 += q * aB - v2 * d2;
    const float g = db2lin(-(v1 + v2)) * mk, w = mix * g + (1.f - mix); L[i] *= w; R[i] *= w;
  }
  c->v1 = v1 + 1e-18f; c->v2 = v2 + 1e-18f; f->vis[0] = -(v1 + v2);
}
/* Crunchy's compressor (type 47), after the cheap rack unit half the world's dance records went through: one detector for both sides; RMS, where the signal sets the
   times (a mean over 36 ms: back at 120 dB a second), or Peak with its own attack and release; a hard or a very soft knee; and a gate.
   Params: 0 threshold -40..0, 1 ratio 1:1 to ∞, 2 attack 0.1–200 ms, 3 release 50 ms–3 s, 4 output ±20 dB, 5 gate (off, -80..-10 dB), 6 gate rate 20 ms–2 s, 7 mix, 8 RMS / Peak, 9 knee soft / hard. */
struct KbusSt { float ms, env, pk, gt; };
static NOINL void fx_kbus(Fx* f, float* L, float* R, i32 n) {
  KbusSt* c = (KbusSt*)f->st; const float* s = f->s; const i32 peak = s[8] >= 0.5f, gOn = s[5] > 0.001f;
  const float thr = linmap(s[0], -40, 0), sl = -s[1], kn = s[9] >= 0.5f ? 0.5f : 14.f, out = db2lin(linmap(s[4], -20, 20)), mix = s[7], gth = linmap(s[5], -80, -10);
  const float aM = 1.f - fexp(-1.f / (0.036f * SR)), aA = 1.f - fexp(-1.f / (expmap(s[2], 0.0001f, 0.2f) * SR)), aR = 1.f - fexp(-1.f / (expmap(s[3], 0.05f, 3.f) * SR)), dP = fexp(-1.f / (0.015f * SR)), gD = 90.f / (expmap(s[6], 0.02f, 2.f) * SR), gU = 1.f - fexp(-1.f / (0.0005f * SR));
  float ms = c->ms, env = c->env, pk = c->pk, gt = c->gt;
  for (i32 i = 0; i < n; i++) { const float a = maxf(fabsf_(L[i]), fabsf_(R[i])), e2 = (L[i] * L[i] + R[i] * R[i]) * 0.5f;
    ms += (e2 - ms) * aM; pk = maxf(a, pk * dP);
    const float lev = peak ? lin2db(a + 1e-9f) : 0.5f * lin2db(ms * 2.f + 1e-18f), o = lev - thr, gr = 2.f * fabsf_(o) <= kn ? sl * (o + kn * 0.5f) * (o + kn * 0.5f) / (2.f * kn) : o > 0.f ? sl * o : 0.f;
    if (peak) env += (gr - env) * (gr < env ? aA : aR); else env = gr;
    if (gOn) { const float pd = lin2db(pk + 1e-9f); if (pd > gth) gt += (0.f - gt) * gU; else if (pd < gth - 3.f) gt = maxf(-90.f, gt - gD); } else gt = 0.f;   // 3 dB between opening and closing, so it doesn't chatter
    const float g = db2lin(env + gt) * out, w = mix * g + (1.f - mix); L[i] *= w; R[i] *= w; }
  c->ms = ms + 1e-18f; c->env = env; c->pk = pk + 1e-18f; c->gt = gt; f->vis[0] = env; f->vis[1] = gt;
}
