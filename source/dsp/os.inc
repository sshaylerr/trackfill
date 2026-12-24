/* ================= oversampling =================
   Bending a wave makes harmonics; the ones above half the sample rate fold back down as false notes. So the curves run at two, four or
   eight times the rate, between half-band filters: pairs of all-pass chains (the elliptic design published by Valenzuela and
   Constantinides in 1983), -96 dB or better. Going down uses the same pair the other way round, so whatever the curve leaves alone
   comes back exactly flat, three to five samples late. The dry side of a Mix goes through its own copy, so the two always line up. */
static const float OSK1[6] = { 0.044181909f, 0.164188860f, 0.330744162f, 0.515086943f, 0.702052852f, 0.894889642f };   // to twice the rate: flat to 20 kHz
static const float OSK2[3] = { 0.063787837f, 0.266780962f, 0.668548793f };                                              // to four times
static const float OSK3[2] = { 0.110301210f, 0.536772124f };                                                             // to eight times
template <int N> struct HalfB { float x[N], y[N]; };
template <int N> static inline void hbStep(const float (&a)[N], HalfB<N>* h, float* e, float* o) {
  for (i32 k = 0; k < N; k++) { float* v = k & 1 ? o : e; const float t = (*v - h->y[k]) * a[k] + h->x[k]; h->x[k] = *v; h->y[k] = t; *v = t; } }
template <int N> static inline void hbUp(const float (&a)[N], HalfB<N>* h, float x, float* u) { u[0] = u[1] = x; hbStep(a, h, &u[0], &u[1]); }
template <int N> static inline float hbDown(const float (&a)[N], HalfB<N>* h, const float* u) { float e = u[1], o = u[0]; hbStep(a, h, &e, &o); return 0.5f * (e + o); }
struct OvS { HalfB<6> u1, d1; HalfB<3> u2, d2; HalfB<2> u3, d3; };   // one channel, up and down
static inline void ovUp(OvS* o, i32 F, float x, float* u) {   // F: 2, 4 or 8
  float a[2]; if (F == 2) { hbUp(OSK1, &o->u1, x, u); return; } hbUp(OSK1, &o->u1, x, a);
  if (F == 4) { hbUp(OSK2, &o->u2, a[0], u); hbUp(OSK2, &o->u2, a[1], u + 2); return; }
  float b[4]; hbUp(OSK2, &o->u2, a[0], b); hbUp(OSK2, &o->u2, a[1], b + 2); for (i32 k = 0; k < 4; k++) hbUp(OSK3, &o->u3, b[k], u + 2 * k); }
static inline float ovDown(OvS* o, i32 F, const float* u) {
  if (F == 2) return hbDown(OSK1, &o->d1, u); float a[2];
  if (F == 4) { a[0] = hbDown(OSK2, &o->d2, u); a[1] = hbDown(OSK2, &o->d2, u + 2); return hbDown(OSK1, &o->d1, a); }
  float b[4]; for (i32 k = 0; k < 4; k++) b[k] = hbDown(OSK3, &o->d3, u + 2 * k); a[0] = hbDown(OSK2, &o->d2, b); a[1] = hbDown(OSK2, &o->d2, b + 2); return hbDown(OSK1, &o->d1, a); }
// the dry sound, just as late as the oversampled one
static inline float ovDry(OvS* o, i32 F, float x) { float u[8]; ovUp(o, F, x, u); return ovDown(o, F, u); }
// how much of the delay is used: w from 0 (none) to 1 (all of it), so a control that brings the oversampling in never jumps
static inline float ovLate(OvS* o, i32 F, float x, float w) { if (w <= 0.f) return x; const float d = ovDry(o, F, x); return w >= 1.f ? d : x + (d - x) * w; }
// Mix for an oversampled effect. Fully wet and fully dry skip the dry side's copy (at Mix 0 the sound passes untouched, not even late)
static inline float ovMix(OvS* o, i32 F, float dry, float wet, float mix) {
  if (mix >= 0.9995f) return wet; if (mix <= 0.f) return dry; const float d = ovLate(o, F, dry, mix * 200.f); return d + (wet - d) * mix; }
/* Curves with corners (a clip, a flipped wave) or driven almost to a square keep adding harmonics far past eight times the rate. For those the
   curve is averaged over each step instead of sampled at it: the difference of its integral over the step (first-order antiderivative
   anti-aliasing, Parker, Zavalishin and Le Bivic 2016). fsatI is the integral of fsat, clipI of a clip at one. */
static inline float fsatI(float x) { const float a = fabsf_(x), u = a * a; if (a >= 3.f) return a - 0.65160753f;   // u / 18 + 4/3 ln(1 + u / 3), as a ratio of polynomials (within 1.1e-7)
  return u * (0.499998242f + u * (0.15497151f + u * (0.010060472f + u * 0.00010183519f))) / (1.f + u * (0.458074356f + u * (0.0550916654f + u * 0.00148678165f))); }
static inline float clipI(float x) { const float a = fabsf_(x); return a >= 1.f ? a - 0.5f : 0.5f * a * a; }
struct Stp { float x, i; };   // the input before, and the integral there (kept, so each step works it out once; OVNEW: not known, as at the start of a block, when the curve may have changed)
static const float OVNEW = 1e30f;
template <class C, class I> static inline float overStep(float x, Stp* st, C curve, I integral) {
  const float p = st->x, d = x - p; st->x = x; if (fabsf_(d) < 0.02f) { st->i = OVNEW; return curve(0.5f * (x + p)); }
  const float a = st->i > 1e29f ? integral(p) : st->i, b = integral(x); st->i = b; return (b - a) / d; }
template <class C, class I> static inline float overStepV(float x, float* last, C curve, I integral) {   // for a curve that moves with every sample
  const float p = *last, d = x - p; *last = x; return fabsf_(d) < 0.02f ? curve(0.5f * (x + p)) : (integral(x) - integral(p)) / d; }

/* ---------- the same filters for both channels at once ----------
   One vector holds two steps of each side, { left, left next, right, right next }: u[0] the first two of a sample, u[1] the next two, and so on.
   The two chains of a half-band filter run side by side, each step's output being the next one's input (so what it last took in is what the
   one before last gave). Effects copy the state into locals for the length of a block: the phone checks every access to memory. */
struct HP1 { f4 x, a, b, c; };      // to twice the rate, three steps on each chain
#ifdef __wasm_simd128__
struct HP2 { f4 x, a, b; };         // to four times: two on the even chain, one on the odd (b's other half is not used)
#else
struct HP2 { f4 x, a; f2 b; };
#endif
struct HP3 { f4 x, a; };            // to eight times: one on each
struct OvP { HP1 u1, d1; HP2 u2, d2; HP3 u3, d3; };
// how an effect holds that state during a block. Without SIMD it is four times as many numbers, more than the phone has registers for: they stay in memory
#ifdef __wasm_simd128__
template <class T> using Held = T;
#else
template <class T> using Held = T&;
#endif
// D 0: up, the even chain in the first of each pair. D 1: down, where the later step of each pair goes down the even chain: the chains change places instead
template <i32 D = 0> INL f4 osk(float e, float o) { return D ? (f4){ o, e, o, e } : (f4){ e, o, e, o }; }
template <i32 D = 0> INL f4 hp1(HP1& h, f4 v) { const f4 k0 = osk<D>(OSK1[0], OSK1[1]), k1 = osk<D>(OSK1[2], OSK1[3]), k2 = osk<D>(OSK1[4], OSK1[5]);
  const f4 a = (v - h.a) * k0 + h.x, b = (a - h.b) * k1 + h.a, c = (b - h.c) * k2 + h.b; h.x = v; h.a = a; h.b = b; h.c = c; return c; }
#ifdef __wasm_simd128__
template <i32 D = 0> INL f4 hp2(HP2& h, f4 v) { const f4 a = (v - h.a) * osk<D>(OSK2[0], OSK2[1]) + h.x, b = (a - h.b) * osk<D>(OSK2[2], 0.f) + h.a; h.x = v; h.a = a; h.b = b;
  const i4 even = D ? (i4){ 0, -1, 0, -1 } : (i4){ -1, 0, -1, 0 }; return (f4)__builtin_wasm_bitselect((i4)b, (i4)a, even); }
#else
template <i32 D = 0> INL f4 hp2(HP2& h, f4 v) { const f4 a = (v - h.a) * osk<D>(OSK2[0], OSK2[1]) + h.x; const f2 b = ((f2){ a[D], a[2 + D] } - h.b) * f2s(OSK2[2]) + (f2){ h.a[D], h.a[2 + D] }; h.x = v; h.a = a; h.b = b;
  return D ? (f4){ a[0], b[0], a[2], b[1] } : (f4){ b[0], a[1], b[1], a[3] }; }
#endif
template <i32 D = 0> INL f4 hp3(HP3& h, f4 v) { const f4 a = (v - h.a) * osk<D>(OSK3[0], OSK3[1]) + h.x; h.x = v; h.a = a; return a; }
INL f4 opFold(f4 p, f4 q) { return (SHUF(p, q, 0, 4, 2, 6) + SHUF(p, q, 1, 5, 3, 7)) * f4s(0.5f); }      // each pair's mean: p's, then q's
INL f4 opSwap(f4 v) { return SHUF(v, v, 1, 0, 3, 2); }
template <i32 F> INL void opUp(OvP& o, f2 x, f4* u) {   // F: 2, 4 or 8; fills F / 2 vectors
  const f4 a = hp1(o.u1, dup2(x)); if (F == 2) { u[0] = a; return; }
  const f4 b0 = hp2(o.u2, SHUF(a, a, 0, 0, 2, 2)), b1 = hp2(o.u2, SHUF(a, a, 1, 1, 3, 3)); if (F == 4) { u[0] = b0; u[1] = b1; return; }
  u[0] = hp3(o.u3, SHUF(b0, b0, 0, 0, 2, 2)); u[1] = hp3(o.u3, SHUF(b0, b0, 1, 1, 3, 3)); u[2] = hp3(o.u3, SHUF(b1, b1, 0, 0, 2, 2)); u[3] = hp3(o.u3, SHUF(b1, b1, 1, 1, 3, 3)); }
template <i32 F> INL f2 opDown(OvP& o, const f4* u) {
  if (F == 2) { const f4 c = hp1<1>(o.d1, u[0]); return (SHUF(c, c, 0, 2) + SHUF(c, c, 1, 3)) * f2s(0.5f); }
  f4 p, q; if (F == 4) { p = hp2<1>(o.d2, u[0]); q = hp2<1>(o.d2, u[1]); }
  else { const f4 a = hp3<1>(o.d3, u[0]), b = hp3<1>(o.d3, u[1]), c = hp3<1>(o.d3, u[2]), d = hp3<1>(o.d3, u[3]); p = hp2<0>(o.d2, opFold(b, a)); q = hp2<0>(o.d2, opFold(d, c)); }
  const f4 c = hp1<0>(o.d1, opFold(q, p)); return (SHUF(c, c, 0, 2) + SHUF(c, c, 1, 3)) * f2s(0.5f); }   // each fold gives the later one first, ready for the even chain
template <i32 F> INL f2 opDry(OvP& o, f2 x) { f4 u[F / 2]; opUp<F>(o, x, u); return opDown<F>(o, u); }
// Mix for an oversampled effect, a block at a time (ovMix above): L, R come in as the dry sound and leave as the mix with wl, wr
template <i32 F> static NOINL void opMixF(OvP* st, float* L, float* R, const float* wl, const float* wr, i32 n, float w, float mix) {
  Held<OvP> o = *st; const f2 k = f2s(w), m = f2s(mix);
  for (i32 i = 0; i < n; i++) { const f2 x = { L[i], R[i] }, wet = { wl[i], wr[i] }; f2 d = opDry<F>(o, x); if (w < 1.f) d = x + (d - x) * k; const f2 y = d + (wet - d) * m; L[i] = y[0]; R[i] = y[1]; }
  *st = o; }
template <i32 F> static void opMix(OvP* st, float* L, float* R, const float* wl, const float* wr, i32 n, float mix) {
  if (mix >= 0.9995f) for (i32 i = 0; i < n; i++) { L[i] = wl[i]; R[i] = wr[i]; } else if (mix > 0.f) opMixF<F>(st, L, R, wl, wr, n, minf(1.f, mix * 200.f), mix); }
// a sound that waits as long as an oversampled effect takes (w: how much of that wait, 0 to 1)
template <i32 F> static NOINL void opLate(OvP* st, float* L, float* R, i32 n, float w) {
  if (w <= 0.f) return; Held<OvP> o = *st; const f2 k = f2s(w); for (i32 i = 0; i < n; i++) { const f2 x = { L[i], R[i] }; f2 d = opDry<F>(o, x); if (w < 1.f) d = x + (d - x) * k; L[i] = d[0]; R[i] = d[1]; } *st = o; }
/* the curves with corners, averaged over each step (overStep above). SIMD works out the integral and the curve for all four and picks; without it
   only the one that is needed. Both give the same bits. */
struct StP { f2 x; };                                   // what each side's last step was, from one block to the next
#ifdef __wasm_simd128__
struct StpP { f4 x, i; };                               // and with the curve's integral there, during a block
template <class I> INL StpP opStart(const StP& s, I integral) { StpP r; r.x = SHUF(s.x, s.x, 0, 0, 1, 1); r.i = integral(r.x); return r; }
INL void opStop(StP& s, const StpP& r) { s.x = SHUF(r.x, r.x, 1, 3); }
template <class C, class I> INL f4 opStep(f4 x, StpP& s, C curve, I integral) {
  const f4 p = SHUF(s.x, x, 1, 4, 3, 6), d = x - p, b = integral(x), a = SHUF(s.i, b, 1, 4, 3, 6), y = (b - a) / d; s.x = x; s.i = b;
  return abs4(d) < f4s(0.02f) ? curve((x + p) * f4s(0.5f)) : y; }
#else
struct StpP { Stp l, r; };
template <class I> INL StpP opStart(const StP& s, I) { return { { s.x[0], OVNEW }, { s.x[1], OVNEW } }; }
INL void opStop(StP& s, const StpP& r) { s.x = (f2){ r.l.x, r.r.x }; }
template <class C, class I> INL f4 opStep(f4 x, StpP& s, C curve, I integral) {
  const float a = overStep(x[0], &s.l, curve, integral), b = overStep(x[1], &s.l, curve, integral), c = overStep(x[2], &s.r, curve, integral), d = overStep(x[3], &s.r, curve, integral); return (f4){ a, b, c, d }; }
#endif
INL f4 clampf(f4 x, float a, float b) { return clamp4(x, f4s(a), f4s(b)); }
INL f4 fsatI(f4 x) { const f4 a = abs4(x), u = a * a;
  const f4 y = u * (f4s(0.499998242f) + u * (f4s(0.15497151f) + u * (f4s(0.010060472f) + u * f4s(0.00010183519f)))) / (f4s(1.f) + u * (f4s(0.458074356f) + u * (f4s(0.0550916654f) + u * f4s(0.00148678165f))));
  return a >= f4s(3.f) ? a - f4s(0.65160753f) : y; }
INL f4 clipI(f4 x) { const f4 a = abs4(x); return a >= f4s(1.f) ? a - f4s(0.5f) : f4s(0.5f) * a * a; }
INL f4 pick(i4 c, f4 a, f4 b) { return c ? a : b; }
INL float pick(bool c, float a, float b) { return c ? a : b; }
INL f4 fabsf_(f4 x) { return abs4(x); }
INL f4 floorf_(f4 x) { return floor4(x); }
INL f4 ftanh(f4 x) { return ftanh4(x); }
INL f4 fsin(f4 x) { return fsin4(x); }
// the common curves as things that can be handed over, one sample or four
static const auto CLIP1 = [](auto x) { return clampf(x, -1.f, 1.f); }; static const auto CLIP1I = [](auto x) { return clipI(x); };
