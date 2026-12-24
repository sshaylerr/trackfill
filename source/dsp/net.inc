/* ================= delay networks, a block at a time =================
   A loop through a delay longer than a block never hears itself inside that block. So a reverb can take each of its steps for the whole block before
   the next one: four samples at once, or four lines at once where a filter has to remember the sample before.
   Buffers here have room for a few samples past the block; rings that are read between samples keep a copy of their first four after their end. */
enum { NB = MAXN + 4, RGUARD = 4 };
INL void flip4(f4& a, f4& b, f4& c, f4& d) {   // four lines of four samples <-> four samples of four lines
  const f4 p = SHUF(a, b, 0, 4, 1, 5), q = SHUF(a, b, 2, 6, 3, 7), r = SHUF(c, d, 0, 4, 1, 5), s = SHUF(c, d, 2, 6, 3, 7);
  a = SHUF(p, r, 0, 1, 4, 5); b = SHUF(p, r, 2, 3, 6, 7); c = SHUF(q, s, 0, 1, 4, 5); d = SHUF(q, s, 2, 3, 6, 7); }
INL f4 count4(i32 i) { return f4s((float)i) + (f4){ 0.f, 1.f, 2.f, 3.f }; }   // i, i + 1, i + 2, i + 3
INL void ringEnd(float* b, u32 M, u32 w, i32 n) { const u32 p = w & M; if (p < RGUARD || p + (u32)n > M + 1u) cpy(b + M + 1, b, RGUARD); }      // after writing n samples at w
// n samples of a ring from w on: where they are, or put together in t if the ring ends among them
INL const float* ringAt(const float* b, u32 M, u32 w, float* t, i32 n) { const u32 p = w & M; if (p + (u32)n <= M + 1u) return b + p; ringGet(b, M, w, t, n); return t; }
// an all-pass round a delay: x plus g times what was there goes in, what was there less g times that comes out
static NOINL void apRun(float* b, u32 M, u32 w, u32 late, float g, float* x, i32 n) {
  const u32 q = w & M, p = (w - late) & M; const f4 G = f4s(g);
  if (!(n & 3) && (i32)late >= n && q + (u32)n <= M + 1u && p + (u32)n <= M + 1u) { float* a = b + q; const float* d = b + p;
    for (i32 i = 0; i < n; i += 4) { const f4 v = ld4(d + i), u = ld4(x + i) + G * v; st4(a + i, u); st4(x + i, v - G * u); } return; }
  for (i32 i = 0; i < n; i++) { const float v = b[(w + (u32)i - late) & M], u = x[i] + g * v; b[(w + (u32)i) & M] = u; x[i] = v - g * u; } }
// a line read while its delay slides: d(i, count4(i)) gives samples i to i + 3 theirs. Between samples through four points, as rdBack does
template <class D> INL void slideRead(const float* b, u32 M, u32 w, D d, float* y, i32 n) {
  for (i32 i = 0; i < n;) { const i32 k = (i32)d(i, count4(i))[0]; const u32 p = (w + (u32)(i - k - 2)) & M; const i32 r = (i32)(M + 1u - p) & ~3; i32 m = (n - i + 3) & ~3; if (m > r) m = r;
    auto same = [&]() { return k >= 2 && (i32)d(i + m - 4, count4(i + m - 4))[3] == k; }; while (m > 4 && !same()) m = (m >> 1) & ~3;
    if (m >= 4 && same()) { const float* q = b + p; const f4 K = f4s((float)k); f4 t = count4(i); for (i32 j = 0; j < m; j += 4) { st4(y + i + j, cubic(ld4(q + j), ld4(q + j + 1), ld4(q + j + 2), ld4(q + j + 3), d(i + j, t) - K)); t += f4s(4.f); } }
    else { m = 4; const f4 e = d(i, count4(i)); for (i32 j = 0; j < 4; j++) y[i + j] = rdBack(b, M, w + (u32)(i + j), e[j]); }   // where the whole part changes, or the ring ends
    i += m; } }
// the first designs' way: a straight line between two points, the place counted from the start of the ring; a: how far the delay is from len
template <class D> INL void slideLine(const float* b, u32 M, u32 w, float len, D a, float* y, i32 n) {
  const float RL = (float)(M + 1u);
  for (i32 i = 0; i < n;) { const u32 wi = (w + (u32)i) & M; const float W = (float)wi; auto at = [&](i32 j, f4 t) { return f4s(W) + t - f4s(len) - a(i + j, t + f4s((float)i)); };
    const i32 r = (i32)(M + 1u - wi) & ~3; i32 m = (n - i + 3) & ~3; if (m > r) m = r; const float f = at(0, count4(0))[0], off = f < 0.f ? RL : 0.f; const i32 k = (i32)(f + off);
    auto good = [&]() { const float l = at(m - 4, count4(m - 4))[3]; return (l < 0.f) == (f < 0.f) && (i32)(l + off) - k == m - 1 && (u32)(k + m) <= M + 1u; }; while (m > 4 && !good()) m = (m >> 1) & ~3;
    if (m >= 4 && good()) { const float* q = b + k; const f4 O = f4s(off), K = f4s((float)k); f4 t = count4(0); for (i32 j = 0; j < m; j += 4) { const f4 x = at(j, t) + O - (K + t), u = ld4(q + j), v = ld4(q + j + 1); t += f4s(4.f); st4(y + i + j, u + (v - u) * x); } }
    else { m = 4; const f4 e = a(i, count4(i)); for (i32 j = 0; j < 4; j++) { float rp = (float)((wi + (u32)j) & M) - len - e[j]; while (rp < 0.f) rp += RL; const u32 i0 = (u32)rp; const float fr = rp - (float)i0, u = b[i0 & M]; y[i + j] = u + (b[(i0 + 1u) & M] - u) * fr; } }
    i += m; } }
// four lines' damping: each split in three by two one-pole low-passes, the parts weighed by gl, gm and gh
static NOINL void fourDamp(float (*y)[NB], float* lz, float* hz, const float* gl, const float* gm, const float* gh, float lA, float hA, i32 n) {
  f4 l = ld4(lz), h = ld4(hz); const f4 a = f4s(lA), b = f4s(hA), a1 = f4s(1.f - lA), b1 = f4s(1.f - hA), cm = ld4(gm), ch = ld4(gh), kl = ld4(gl) - cm, kh = cm - ch;
  auto go = [&](f4 x) { l = l * a1 + x * a; h = h * b1 + x * b; return ch * x + kl * l + kh * h; };   // lows, and what lies between the two, as what they add to the highs' share
  for (i32 i = 0; i < n; i += 4) { f4 p = ld4(y[0] + i), q = ld4(y[1] + i), r = ld4(y[2] + i), s = ld4(y[3] + i); flip4(p, q, r, s); p = go(p); if (n - i > 1) q = go(q); if (n - i > 2) r = go(r); if (n - i > 3) s = go(s);
    flip4(p, q, r, s); st4(y[0] + i, p); st4(y[1] + i, q); st4(y[2] + i, r); st4(y[3] + i, s); }
  st4(lz, l); st4(hz, h); }
// every line feeds every other (a 16-point Hadamard) and takes in a (the even ones) or b (the odd ones), which is the same as (a + b) / 2 into the first
// line and (a - b) / 2 into the second before the mix. to: the 16 lines, `gap` apart, written from w on; q: the oldest colour's coarse steps (0: none)
static NOINL void sixteenMix(const float (*o)[NB], const float* a, const float* b, float* to, u32 gap, u32 M, u32 w, float q, i32 n) {
  static float t[16][NB]; const u32 p = w & M; const i32 fits = !(n & 3) && p + (u32)n <= M + 1u; float* d = fits ? to + p : t[0]; const u32 g = fits ? gap : (u32)NB; const f4 h = f4s(0.5f);
  for (i32 i = 0; i < n; i += 4) { f4 v[16]; for (i32 k = 0; k < 16; k++) v[k] = ld4(o[k] + i); const f4 x = ld4(a + i), y = ld4(b + i); v[0] += (x + y) * h; v[1] += (x - y) * h;
    for (i32 s = 1; s < 16; s <<= 1) for (i32 e = 0; e < 16; e += s << 1) for (i32 k = e; k < e + s; k++) { const f4 u = v[k], z = v[k + s]; v[k] = u + z; v[k + s] = u - z; }
    if (q > 0.f) for (i32 k = 0; k < 16; k++) v[k] = floor4(v[k] * f4s(q) + h) / f4s(q);
    for (i32 k = 0; k < 16; k++) st4(d + (u32)k * g + i, v[k]); }
  for (i32 k = 0; k < 16; k++) { float* r = to + (u32)k * gap; if (!fits) ringPut(r, M, w, t[k], n); ringEnd(r, M, w, n); } }
// four taps of rings added to d, each with its own weight
static NOINL void fourTaps(float* d, const float* const* p, const float* g, i32 n) { const float *a = p[0], *b = p[1], *c = p[2], *e = p[3]; const f4 ga = f4s(g[0]), gb = f4s(g[1]), gc = f4s(g[2]), ge = f4s(g[3]);
  for (i32 i = 0; i < n; i += 4) st4(d + i, ld4(d + i) + ga * ld4(a + i) + gb * ld4(b + i) + gc * ld4(c + i) + ge * ld4(e + i)); }
// the wet sound, made wider or narrower, into the mix. Writes n samples and no more
static NOINL void wetMix(float* L, float* R, const float* wl, const float* wr, i32 n, float width, float mix, float nrm) {
  const f4 h = f4s(0.5f), w = f4s(0.5f * width), m = f4s(mix), g = f4s(nrm);
  for (i32 i = 0; i < n; i += 4) { const f4 a = ld4(wl + i), b = ld4(wr + i), mm = (a + b) * h, sd = (a - b) * w, x = ld4(L + i), y = ld4(R + i); st4n(L + i, (x + (mm + sd - x) * m) * g, n - i); st4n(R + i, (y + (mm - sd - y) * m) * g, n - i); } }
static NOINL void slideArr(const float* b, u32 M, u32 w, const float* d, float* y, i32 n) { slideRead(b, M, w, [=](i32 i, f4) { return ld4(d + i); }, y, n); }   // every sample's delay from a list
static float nO[16][NB], nV[2][NB], nE[2][NB], nT[8][NB];   // the lines' outputs, what goes into them, the reflections, and room to work in
// a pair of echoes that feed themselves: a block in pieces no longer than the shortest delay, so nothing a piece reads was written in it. dl, dr: every
// sample's delay. go(i, m) finds the echoes in nT[0] and nT[1] and leaves what goes into the two rings in nE[0] and nE[1], for m samples from i on
template <class F> INL void echoRun(float* bL, float* bR, u32 M, u32 w, const float* dl, const float* dr, i32 n, F go) {
  float lo = 1e9f; for (i32 i = 0; i < n; i++) lo = minf(lo, minf(dl[i], dr[i])); i32 m = (i32)lo - 1; if (m < 1) m = 1; if (m > 4) m &= ~3;
  for (i32 i = 0; i < n; i += m) { const i32 k = n - i < m ? n - i : m; const u32 p = w + (u32)i; slideArr(bL, M, p, dl + i, nT[0] + i, k); slideArr(bR, M, p, dr + i, nT[1] + i, k); go(i, k);
    ringPut(bL, M, p, nE[0] + i, k); ringEnd(bL, M, p, k); ringPut(bR, M, p, nE[1] + i, k); ringEnd(bR, M, p, k); } }
static float dtL[NB], dtR[NB];
// a phase going round once every 1 / inc samples, the block's values in p
INL void phaseRun(float* ph, float inc, float* p, i32 n) { float x = *ph; for (i32 i = 0; i < n; i++) { x += inc; if (x >= 1.f) x -= 1.f; p[i] = x; } *ph = x; }
