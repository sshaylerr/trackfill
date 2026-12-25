/* Reading a sample between its frames: a windowed sinc, which draws the wave as it really runs between them (a curve through four frames dulls the highs
   and leaves ghosts of them above). 16 frames wide up to a semitone or two above the recording; pitched up further it gets wider and cuts lower, so what
   would fold back over the top is filtered out first. Grains, of which there can be over a hundred, use one half as wide.
   The weights are worked out once: per speed band (a quarter of an octave each) P steps between two frames, each step holding T weights and then the way
   from each to the next step's. */
enum { RDB = 13, RDN = 640 };
struct RdBank { i32 T, P; float* c; };
static RdBank rdB[RDB], rdG[RDB]; static float rdTop[RDB], rdC[2 * (65 * 16 + 4 * 65 * 24 + 4 * 33 * 48 + 4 * 17 * 96)], rdD[2 * (33 * 8 + 4 * 33 * 12 + 4 * 17 * 24 + 4 * 9 * 48)]; static i32 rdOk = 0;
static double dbes0(double x) { double s = 1, t = 1; x *= x * 0.25; for (i32 k = 1; k < 24; k++) { t *= x / (double)(k * k); s += t; } return s; }
static void rdBanks(RdBank* B, float* o, i32 T0, i32 P0, double beta0, double beta1) {
  for (i32 b = 0; b < RDB; b++) { const i32 g = b ? (b - 1) >> 2 : 0, T = (b ? T0 * 3 / 2 : T0) << g, P = P0 >> g; const double s = dexp_(b * 0.17328679513998632), beta = b ? beta1 : beta0, ib = 1 / dbes0(beta);
    B[b].T = T; B[b].P = P; B[b].c = o; rdTop[b] = (float)(s * 1.0905077326652577);
    for (i32 q = 0; q <= P; q++) { float* c = o + q * 2 * T; double w[96], sum = 0;
      for (i32 k = 0; k < T; k++) { const double x = (k - (T / 2 - 1)) - (double)q / P, u = x / (T / 2), px = 3.141592653589793 * x / s; w[k] = (x == 0 ? 1 : dcos_(px - 1.5707963267948966) / px) * (u * u < 1 ? dbes0(beta * dsqrt_(1 - u * u)) * ib : 0); sum += w[k]; }
      for (i32 k = 0; k < T; k++) c[k] = (float)(w[k] / sum); }
    for (i32 q = 0; q < P; q++) { float* c = o + q * 2 * T; for (i32 k = 0; k < T; k++) c[T + k] = c[2 * T + k] - c[k]; }
    o += 2 * T * (P + 1); } }
static void rdInit() { if (rdOk) return; rdBanks(rdB, rdC, 16, 64, 6.5, 7.0); rdBanks(rdG, rdD, 8, 32, 4.2, 5.0); rdOk = 1; }
static inline i32 rdBand(double speed) { i32 b = 0; while (b < RDB - 1 && speed > rdTop[b]) b++; return b; }

// a stretch of a sample as floats, refilled when the read position leaves it
struct RdWin { i32 a, b; float l[RDN], r[RDN]; };
static RdWin rdW[2];
static void rdFill(RdWin* w, const Samp* S, i32 a, i32 n) {   // frames a..a+n-1; past the sample's ends the first or last frame holds
  if (n > RDN) n = RDN; w->a = a; w->b = a + n; const i16* d = S->d; const i32 fr = (i32)S->frames;
  float *l = w->l, *r = w->r; i32 i = 0; const i32 st = S->ch, in = a < 0 ? 0 : a + n > fr ? fr - a : n;   // how many of them need no holding
  if (st == 2) for (const i16* q = d + a * 2; i < in; i++) { l[i] = q[i * 2] * 3.0517578e-5f; r[i] = q[i * 2 + 1] * 3.0517578e-5f; }
  else for (const i16* q = d + a; i < in; i++) l[i] = q[i] * 3.0517578e-5f;
  for (; i < n; i++) { i32 k = a + i; k = k < 0 ? 0 : k >= fr ? fr - 1 : k; l[i] = d[k * st] * 3.0517578e-5f; r[i] = d[k * st + st - 1] * 3.0517578e-5f; }
}
static void rdFillRound(RdWin* w, const Samp* S, i32 a, i32 n) {   // the same for grains: both channels in one, and the sample's end runs on into its start
  if (n > RDN) n = RDN; const i32 fr = (i32)S->frames, st = S->ch; const i16* d = S->d; i32 k = a % fr; if (k < 0) k += fr;
  for (i32 i = 0; i < n; i++) { w->l[i] = st == 2 ? ((float)d[k * 2] + (float)d[k * 2 + 1]) * 1.5258789e-5f : d[k] * 3.0517578e-5f; if (++k == fr) k = 0; }
}
struct RdZone { i32 st, en, ls, le, wrap; };   // a stretch of a sample with nothing past its ends; wrap: 1 it loops ls..le, 2 it has gone round at least once
static void rdFillZone(RdWin* w, const Samp* S, i32 a, i32 n, const RdZone* z) {   // the same for instruments: a loop's end runs on into its start
  if (n > RDN) n = RDN; const i32 st = S->ch, L = z->le - z->ls; const i16* d = S->d;
  if (st == 1 && a >= (z->wrap == 2 ? z->ls : z->st) && a + n <= (z->wrap ? z->le : z->en)) { const i16* q = d + a; for (i32 i = 0; i < n; i++) w->l[i] = q[i] * 3.0517578e-5f; return; }   // clear of both ends
  for (i32 i = 0; i < n; i++) { i32 k = a + i; if (z->wrap) { while (k >= z->le) k -= L; if (z->wrap == 2) while (k < z->ls) k += L; } k = k < z->st ? z->st : k >= z->en ? z->en - 1 : k; w->l[i] = st == 2 ? ((float)d[k * 2] + (float)d[k * 2 + 1]) * 1.5258789e-5f : d[k] * 3.0517578e-5f; }
}
// the sample at frame f; ahead: how many more frames this block will want in the direction of play
static inline void readAt(RdWin* w, const RdBank* B, const Samp* S, double f, i32 ahead, float& yl, float& yr) {
  const i32 T = B->T; i32 i1 = (i32)f; if ((double)i1 > f) i1--; const i32 a = i1 - T / 2 + 1;
  if (a < w->a || a + T > w->b) rdFill(w, S, ahead < 0 ? a + (ahead < T - RDN ? T - RDN : ahead) : a, T + (ahead < 0 ? -ahead : ahead));
  const float x = (float)(f - i1) * B->P; const i32 q = (i32)x; const float t = x - q; const float *c = B->c + q * 2 * T, *e = c + T, *l = w->l + (a - w->a), *r = l + RDN; float sl = 0.f, sr = 0.f;
  if (S->ch == 2) { for (i32 k = 0; k < T; k++) { const float h = c[k] + e[k] * t; sl += h * l[k]; sr += h * r[k]; } yl = sl; yr = sr; }
  else { for (i32 k = 0; k < T; k++) sl += (c[k] + e[k] * t) * l[k]; yl = yr = sl; }
}
// T taps, four at a time (TT: how many when it is known beforehand); w: the window, p: where in it, 32 bits of it between two frames
template <i32 TT, i32 TWO> static NOINL void rdTaps(const RdBank* B, const float* w, long long p, long long dp, i32 k, float* yl, float* yr) {
  const i32 T = TT ? TT : B->T; i32 sh = 32; for (i32 q = B->P; q > 1; q >>= 1) sh--; const u32 low = (1u << sh) - 1u; const float it = 1.f / (float)(1u << sh), *bank = B->c; w += 1 - T / 2;
  for (i32 i = 0; i < k; i++, p += dp) { const u32 fr = (u32)p; const float *c = bank + (fr >> sh) * 2 * T, *l = w + (i32)(p >> 32); const f4 t = f4s((float)(i32)(fr & low) * it); f4 a = f4s(0.f), b = a;
    for (i32 q = 0; q < T; q += 4) { const f4 h = ld4(c + q) + ld4(c + T + q) * t; a += h * ld4(l + q); if (TWO) b += h * ld4(l + RDN + q); }
    a += SHUF(a, a, 1, 0, 3, 2); yl[i] = a[0] + a[2]; if (TWO) { b += SHUF(b, b, 1, 0, 3, 2); yr[i] = b[0] + b[2]; } } }
// m samples in a row at a steady speed, the read position kept in whole numbers. For grains (round) and instruments (z) one channel comes out
static NOINL void readRun(const RdBank* B, const Samp* S, double f, double step, i32 m, float* yl, float* yr, i32 round, const RdZone* z = 0) {
  RdWin* w = &rdW[0]; const i32 T = B->T, two = S->ch == 2 && !round && !z;
  for (i32 o = 0; o < m;) {
    const double f0 = f + step * o, room = (RDN - T - 3) / (step < 0 ? -step : step); const i32 k = room < (double)(m - o) ? (room < 1.0 ? 1 : (i32)room) : m - o; const double f1 = f0 + step * (k - 1);   // as many as one window holds
    const double lo = f0 < f1 ? f0 : f1, hi = f0 < f1 ? f1 : f0; i32 a = (i32)lo; if ((double)a > lo) a--; a -= T / 2; const i32 len = (i32)(hi - a) + T / 2 + 3; if (z) rdFillZone(w, S, a, len, z); else if (round) rdFillRound(w, S, a, len); else rdFill(w, S, a, len);
    const long long p = (long long)((f0 - a) * 4294967296.0), dp = (long long)(step * 4294967296.0); float* l = yl + o;
    if (two) { float* r = yr + o; if (T == 16) rdTaps<16, 1>(B, w->l, p, dp, k, l, r); else if (T == 24) rdTaps<24, 1>(B, w->l, p, dp, k, l, r); else rdTaps<0, 1>(B, w->l, p, dp, k, l, r); }
    else { if (T == 16) rdTaps<16, 0>(B, w->l, p, dp, k, l, 0); else if (T == 24) rdTaps<24, 0>(B, w->l, p, dp, k, l, 0); else if (T == 8) rdTaps<8, 0>(B, w->l, p, dp, k, l, 0); else rdTaps<0, 0>(B, w->l, p, dp, k, l, 0); if (yr) cpy(yr + o, l, k); }
    o += k; }
}
