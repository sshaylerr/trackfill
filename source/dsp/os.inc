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
