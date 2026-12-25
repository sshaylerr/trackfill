// Trackfill DSP engine. Freestanding C++ compiled to WebAssembly (no libc, no STL).
//
// Owns: sample store, voice pool, 83 mixer channels (64 pads, 8 groups, 8 buses, 2 returns, master),
// 8 insert slots per channel, the effects, the safety guard and the final hard clip at 0 dBFS.
// The host (host.js) owns the song, sequencing and automation and calls tf_render() every 16 samples.
//
// Signal flow per channel: voices → [pad filter] → inserts 1..8 → (+ frozen clip) → key tap → fader/pan/mute → destination + sends.
// Processing order is pads → groups → buses → returns → master, so routing can never loop.

typedef unsigned int u32;
typedef int i32;
typedef unsigned char u8;
typedef short i16;
typedef unsigned long long u64;

#define EX extern "C" __attribute__((visibility("default")))
// Each effect stays a function of its own. Left alone, the compiler folds them all into the one that picks them, and the phone's browser never fully
// optimizes a function that size (its limit is around 100 KB of code): everything in it then runs at a third of its speed (2026-12-24).
#define NOINL __attribute__((noinline))

enum { NCH = 83, SPEAKER = 83, NPAD = 64, G0 = 64, B0 = 72, R0 = 80, MASTER = 82, NSLOT = 8, MAXN = 128,
       NVOICE = 96, VOICECAP = 80, NSAMP = 1024, NPARAM = 40 };
// the console: every channel has a channel EQ in slot NSLOT and (groups, buses, master) a bus compressor in slot NSLOT + 1, outside the inserts
enum { SL_EQ = 8, SL_BUS = 9, NSLOTX = 10, FX_CEQ = 40, FX_CBUS = 41, FX_PEQ = 42, FX_WEQ = 43, FX_PBUS = 44, FX_WBUS = 45, FX_KEQ = 46, FX_KBUS = 47 };
enum { FX_EQ = 0, FX_COMP, FX_FILTER, FX_SAT, FX_DELAY, FX_REVERB, FX_DUCK, FX_UTIL, FX_CHORUS, FX_CLIP, FX_CRUSH, FX_TRANS, FX_PHASER,
       FX_LIMIT, FX_MBAND, FX_TAPE, FX_GATE, FX_DISP, FX_APAN, FX_LFOT, FX_VINYL, FX_STEP, FX_GRIN, FX_DIST, FX_INFL, FX_RESO, FX_PITCH, FX_FSHIFT, FX_RING, FX_IMAGER, FX_DEESS, FX_MBD, FX_AIR, FX_TAME, FX_HYPER, FX_COUNT };

static float SR = 48000.f, BPM = 120.f;

/* ================= math (no libc) ================= */
static inline float fabsf_(float x) { return __builtin_fabsf(x); }
static inline float sqrtf_(float x) { return __builtin_sqrtf(x); }
static inline float floorf_(float x) { return __builtin_floorf(x); }
static inline float minf(float a, float b) { return a < b ? a : b; }
static inline float maxf(float a, float b) { return a > b ? a : b; }
static inline float clampf(float x, float a, float b) { return x < a ? a : (x > b ? b : x); }
static inline double mind(double a, double b) { return a < b ? a : b; }
static inline double maxd(double a, double b) { return a > b ? a : b; }

static float fexp(float x) {
  if (x < -87.f) return 0.f;
  if (x > 88.f) x = 88.f;
  float n = floorf_(x * 1.44269504f + 0.5f), r = x - n * 0.693147181f;
  float p = 1.f + r * (1.f + r * (0.5f + r * (0.166666667f + r * (0.0416666667f + r * (0.00833333333f + r * 0.00138888889f)))));
  union { float f; i32 i; } u; u.i = ((i32)n + 127) << 23;
  return p * u.f;
}
static float flog(float x) {
  if (!(x > 1e-30f)) return -69.0776f;   // log(1e-30)
  union { float f; i32 i; } u; u.f = x;
  i32 e = ((u.i >> 23) & 255) - 127;
  u.i = (u.i & 0x007fffff) | 0x3f800000;
  float m = u.f;
  if (m > 1.41421356f) { m *= 0.5f; e++; }
  float t = (m - 1.f) / (m + 1.f), t2 = t * t;
  return 2.f * t * (1.f + t2 * (0.333333333f + t2 * (0.2f + t2 * (0.142857143f + t2 * 0.111111111f)))) + e * 0.693147181f;
}
static float fsin(float x) {
  float k = floorf_(x * 0.159154943f + 0.5f); x -= k * 6.28318531f;
  if (x > 1.57079633f) x = 3.14159265f - x; else if (x < -1.57079633f) x = -3.14159265f - x;
  float x2 = x * x;
  return x * (1.f + x2 * (-0.166666667f + x2 * (0.00833333333f + x2 * (-0.000198412698f + x2 * (2.75573192e-6f + x2 * -2.50521084e-8f)))));
}
static inline float fcos(float x) { return fsin(x + 1.57079633f); }
static float ftan(float x) { float c = fcos(x); return fsin(x) / (fabsf_(c) < 1e-9f ? 1e-9f : c); }
static float ftanh(float x) { if (x > 9.f) return 1.f; if (x < -9.f) return -1.f; float e = fexp(2.f * x); return (e - 1.f) / (e + 1.f); }
static inline float db2lin(float d) { return fexp(d * 0.115129255f); }
static inline float lin2db(float x) { return 8.68588964f * flog(x); }
static inline float expmap(float v, float a, float b) { return a * fexp(v * flog(b / a)); }
static inline float linmap(float v, float a, float b) { return a + (b - a) * v; }
static inline i32 disc(float v, i32 n) { i32 k = (i32)floorf_(v * (n - 1) + 0.5f); return k < 0 ? 0 : (k >= n ? n - 1 : k); }
static inline float sane(float v, float lo, float hi, float dflt) { return (v == v && v >= lo && v <= hi) ? v : (v == v ? clampf(v, lo, hi) : dflt); }
// equal-power dry/wet: a delayed or reverberant copy is uncorrelated with the dry signal, so plain crossfading dips 3 dB at 50%
static inline float epMix(float m) { return 1.f / sqrtf_((1.f - m) * (1.f - m) + m * m); }
static inline float onepole(float hz) { return 1.f - fexp(-6.28318531f * hz / SR); }   // smoothing coefficient for a cutoff
static float fatan(float x) { const float a = fabsf_(x), z = a > 1.f ? 1.f / a : a, q = z * z, r = z * (0.99997726f + q * (-0.33262347f + q * (0.19354346f + q * (-0.11643287f + q * (0.05265332f + q * -0.01172120f))))); const float y = a > 1.f ? 1.57079633f - r : r; return x < 0.f ? -y : y; }
// how many samples late a one-pole low-pass (coefficient a) makes a tone of hz: a tuned loop takes that off its length, or it plays flat
static float op1Late(float a, float hz) { const float w = 6.28318531f * minf(hz, 0.45f * SR) / SR, p = 1.f - a; return fatan(p * fsin(w) / (1.f - p * fcos(w))) / w; }
// reads a ring buffer d samples back, between samples. Four points (a cubic through them) keep the highs a straight line would dull;
// closer than two samples only a straight line will do. mask: the buffer's length - 1. Call it before or after writing b[w], d counted from w.
static inline float rdBack(const float* b, u32 mask, u32 w, float d) {
  const i32 k = (i32)d; const float x = d - (float)k, x0 = b[(w - (u32)k) & mask], x1 = b[(w - (u32)k - 1u) & mask]; if (k < 2) return x0 + (x1 - x0) * x;
  const float xm = b[(w - (u32)k + 1u) & mask], x2 = b[(w - (u32)k - 2u) & mask];
  return ((((x2 - xm) * 0.16666667f + (x0 - x1) * 0.5f) * x + (xm + x1) * 0.5f - x0) * x + x1 - xm * 0.33333333f - x0 * 0.5f - x2 * 0.16666667f) * x + x0; }

#include "vec.inc"
#include "os.inc"
#include "net.inc"

// Automation/ducker curve. Rational quadratic Bézier with the control point in a corner; c in [-0.97, 0.97].
// Must match curveFrac() in host.js exactly.
static float bez_fast(float x, float w) {
  float k = 2.f - 2.f * w, A = x * k - 1.f, B = -x * k, C = x, d = B * B - 4.f * A * C;
  if (d < 0.f) d = 0.f;
  float den = -B + sqrtf_(d), s;
  if (den > 1e-12f) s = 2.f * C / den; else if (fabsf_(A) > 1e-12f) s = (-B - sqrtf_(d)) / (2.f * A); else s = x;
  s = clampf(s, 0.f, 1.f);
  float D = (1.f - s) * (1.f - s) + 2.f * w * s * (1.f - s) + s * s;
  return (2.f * w * s * (1.f - s) + s * s) / D;
}
static float curve_frac(float x, float c) {
  if (c == 0.f || x <= 0.f || x >= 1.f) return x;
  float a = fabsf_(c); if (a > 0.97f) a = 0.97f;
  float w = a / (1.f - a);
  return c < 0.f ? bez_fast(x, w) : 1.f - bez_fast(1.f - x, w);
}

/* ================= memory: first-fit free list with coalescing ================= */
extern "C" unsigned char __heap_base;
struct Blk { u32 size; Blk* next; u32 pad[2]; };   // 16-byte header
static u32 heap_top = 0;
static Blk* freelist = 0;
static void zero(void* p, u32 n) { __builtin_memset(p, 0, n); }

EX void* tf_malloc(u32 n) {
  u32 need = ((n + 15u) & ~15u) + 16u;
  Blk *prev = 0, *b = freelist;
  while (b) {
    if (b->size >= need) {
      if (b->size - need >= 64u) {
        Blk* r = (Blk*)((u8*)b + need); r->size = b->size - need; r->next = b->next;
        if (prev) prev->next = r; else freelist = r;
        b->size = need;
      } else { if (prev) prev->next = b->next; else freelist = b->next; }
      return (u8*)b + 16;
    }
    prev = b; b = b->next;
  }
  if (!heap_top) heap_top = ((u32)&__heap_base + 15u) & ~15u;
  u32 end = heap_top + need, have = (u32)__builtin_wasm_memory_size(0) * 65536u;
  if (end > have) { u32 pages = (end - have + 65535u) / 65536u, more = have / 4u / 65536u;   // grow by a quarter at least: a few big steps, not one per sound (each grow can copy the whole heap)
    if (more > pages && __builtin_wasm_memory_grow(0, more) != (__SIZE_TYPE__)-1) {} else if (__builtin_wasm_memory_grow(0, pages) == (__SIZE_TYPE__)-1) return 0; }
  b = (Blk*)heap_top; b->size = need; heap_top = end;
  return (u8*)b + 16;
}
EX void tf_free(void* p) {
  if (!p) return;
  Blk* b = (Blk*)((u8*)p - 16);
  Blk *prev = 0, *cur = freelist;
  while (cur && cur < b) { prev = cur; cur = cur->next; }
  b->next = cur;
  if (prev) prev->next = b; else freelist = b;
  if (cur && (u8*)b + b->size == (u8*)cur) { b->size += cur->size; b->next = cur->next; }
  if (prev && (u8*)prev + prev->size == (u8*)b) { prev->size += b->size; prev->next = b->next; }
}

/* ================= samples & voices ================= */
struct Samp { i16* d; u32 frames, ch; float sr; };
static Samp samp[NSAMP];

struct Voice {
  i32 on, s, ch, post, tag, rev;
  double pos, inc, incT, first, last;     // pos counts frames from 'first'; inc glides toward incT (legato)
  float gl;                                // glide coefficient per sample, 0 = no glide
  float vel, relFrom;
  double t, atkN, relStart, relEnd, delay;
  double lpS, lpE, xfN; float xr;          // loop (frames from 'first'): lpE <= 0 means no loop; xfN: crossfade length; xr: how alike its two sides are, 0 to 1
  i32 shp; double fiN, foN, sA, sB;        // edits (sample frames): fade in from the region's start, fade out to its end, a silenced stretch [sA, sB]
  i32 ev; double dcT, dcN; float sus;      // ev: after its attack and hold (at dcN) the level falls to sus, dcT the time constant in samples
  float pl, pr;                            // its own pan (1 and 1: none)
  i32 fk; float fc, fq, fco[4]; f2 fz[2];  // its own filter (only while the channel's filter has an envelope): samples to the next step, the cutoff and resonance it has reached, what they come to, and its state
  u32 age;
};
static Voice vc[NVOICE];
static u32 vage = 0;

EX i32 tf_sample_add(i16* d, u32 frames, u32 ch, float sr) {
  if (!d || !frames || (ch != 1 && ch != 2) || !(sr > 1000.f)) return 0;
  for (i32 i = 1; i < NSAMP; i++) if (!samp[i].d) { samp[i].d = d; samp[i].frames = frames; samp[i].ch = ch; samp[i].sr = sr; return i; }
  return 0;
}
EX void tf_sample_remove(i32 id) {
  if (id <= 0 || id >= NSAMP || !samp[id].d) return;
  for (i32 v = 0; v < NVOICE; v++) if (vc[v].on && vc[v].s == id) vc[v].on = 0;
  tf_free(samp[id].d); samp[id].d = 0;
}
static inline float envAt(Voice* v, double t) { return t < v->atkN ? v->vel * (float)(t / v->atkN) : v->ev && t > v->dcN ? v->vel * (v->sus + (1.f - v->sus) * fexp((float)((v->dcN - t) / v->dcT))) : v->vel; }
static void voiceRelease(Voice* v, float rel) {
  if (v->t >= v->relStart) return;
  v->relFrom = envAt(v, v->t); v->relStart = v->t; v->relEnd = v->t + maxd(1.0, rel * SR);
}
// gate < 0: one-shot. post = 1: bypass pad filter and inserts (frozen clips, previews on master).
static i32 voiceStart(i32 ch, i32 sid, i32 delay, float rate, double first, double last, i32 rev, float vel, float atk, float rel, float gate, i32 tag, i32 post);
EX i32 tf_voice_start(i32 ch, i32 sid, i32 delay, float rate, float start, float end, i32 rev, float vel,
                      float atk, float rel, float gate, i32 tag, i32 post) {
  if (ch < 0 || ch >= NCH || sid <= 0 || sid >= NSAMP || !samp[sid].d) return -1;
  start = sane(start, 0.f, 1.f, 0.f); end = sane(end, 0.f, 1.f, 1.f);
  const double fr = samp[sid].frames; return voiceStart(ch, sid, delay, rate, start * fr, end * fr - 1.0, rev, vel, atk, rel, gate, tag, post); }
// an audio clip: a stretch of a long recording given in frames (a fraction can't place a frame exactly in a song-length file)
EX i32 tf_voice_frames(i32 ch, i32 sid, i32 delay, float rate, double first, double last, i32 rev, float vel, float atk, float rel, float gate, i32 tag) {
  if (ch < 0 || ch >= NCH || sid <= 0 || sid >= NSAMP || !samp[sid].d || !(first == first) || !(last == last)) return -1;
  const double fr = samp[sid].frames; if (first < 0) first = 0; if (last > fr - 1.0) last = fr - 1.0; return voiceStart(ch, sid, delay, rate, first, last, rev ? 1 : 0, vel, atk, rel, gate, tag, 0); }
/* A hit's front (2026-12-25): with no attack a sound starts at full level on its very first sample, so nothing of its edge is lost. That is
   right where a sound begins: at its own start, or at a cut with quiet before it. A cut in the middle of a sound still opens over half a
   millisecond, and so does a sound played backwards: there a hard start would only be a click. */
static i32 atFront(const Samp* S, double at) { const i32 p = (i32)at, c = (i32)S->ch, w = (i32)(0.003f * S->sr); if (p <= 1) return 1; i32 a = 0, b = 0;
  for (i32 i = (p - w > 0 ? p - w : 0) * c; i < p * c; i++) { const i32 x = S->d[i] < 0 ? -S->d[i] : S->d[i]; if (x > a) a = x; }
  const i32 e = p + w < (i32)S->frames ? p + w : (i32)S->frames; for (i32 i = p * c; i < e * c; i++) { const i32 x = S->d[i] < 0 ? -S->d[i] : S->d[i]; if (x > b) b = x; }
  return a * 5 < b; }
static i32 voiceStart(i32 ch, i32 sid, i32 delay, float rate, double first, double last, i32 rev, float vel, float atk, float rel, float gate, i32 tag, i32 post) {
  if (!(rate > 0.f) || rate > 64.f) return -1;
  Samp* S = &samp[sid]; const double fr = S->frames;
  first = (double)(i32)(first + 0.5); if (rev) last = (double)(i32)(last + 0.5);   // starting on a frame, a sound at its own speed plays exactly as recorded
  if (last < first + 1.0) last = first + 1.0;
  if (last > fr - 1.0) last = fr - 1.0;
  if (first >= last) return -1;
  double inc = (double)rate * S->sr / SR, segN = (last - first) / inc;
  const float at0 = sane(atk, 0.f, 10.f, 0.f); double atkN = at0 > 0.f ? maxd(1.0, at0 * SR) : !rev && atFront(S, first) ? 0.0 : 0.0005 * SR, relS = sane(rel, 0.f, 20.f, 0.05f) * SR, relStart, relEnd;
  if (gate >= 0.f) {
    double g = gate * SR;
    relStart = mind(maxd(g, atkN), segN - 0.005 * SR); if (relStart < atkN) relStart = atkN;
    relEnd = mind(relStart + maxd(0.008 * SR, relS), segN);
  } else {
    relEnd = segN;
    relStart = maxd(atkN, segN - maxd(0.005 * SR, mind(relS, segN * 0.5)));
  }
  if (relEnd < atkN + 0.005 * SR) relEnd = atkN + 0.005 * SR;
  if (relStart > relEnd) relStart = relEnd;
  // voice cap: force the oldest non-releasing voice into a 2 ms release
  i32 active = 0, oldest = -1; u32 oa = 0xffffffffu;
  for (i32 i = 0; i < NVOICE; i++) if (vc[i].on) { active++; if (vc[i].t < vc[i].relStart && vc[i].age < oa) { oa = vc[i].age; oldest = i; } }
  if (active >= VOICECAP && oldest >= 0) voiceRelease(&vc[oldest], 0.002f);
  for (i32 i = 0; i < NVOICE; i++) if (!vc[i].on) {
    Voice* v = &vc[i];
    v->on = 1; v->s = sid; v->ch = ch; v->post = post; v->tag = tag; v->rev = rev;
    v->pos = 0; v->inc = inc; v->incT = inc; v->gl = 0.f; v->first = first; v->last = last;
    v->ev = 0; v->pl = v->pr = 1.f; v->fk = -1; v->vel = sane(vel, 0.f, 16.f, 0.8f); v->t = 0; v->atkN = v->dcN = atkN; v->relStart = relStart; v->relEnd = relEnd;   // vel above 1: a pad's gain or normalising lifting a quiet sound
    v->relFrom = envAt(v, relStart); v->delay = delay < 0 ? 0 : delay; v->age = vage++; v->lpS = v->lpE = v->xfN = 0; v->shp = 0;
    return i;
  }
  return -1;
}
// a pad's non-destructive edits on a voice just started: fades by position within its region (so each chop slice gets them too)
// and a silenced stretch (fractions of the whole sample), each edge ramped over 2 ms so nothing clicks
EX void tf_voice_shape(i32 i, float fin, float fout, float sa, float sb) {
  if (i < 0 || i >= NVOICE || !vc[i].on) return; Voice* v = &vc[i]; const double sr = samp[v->s].sr, fr = samp[v->s].frames;
  v->fiN = sane(fin, 0.f, 30.f, 0.f) * sr; v->foN = sane(fout, 0.f, 30.f, 0.f) * sr; v->sA = sb > sa ? sane(sa, 0.f, 1.f, 0.f) * fr : -1.0; v->sB = sb > sa ? sane(sb, 0.f, 1.f, 0.f) * fr : -1.0;
  v->shp = v->fiN > 0.5 || v->foN > 0.5 || v->sA >= 0.0; }
// a voice just started stays at its attack's peak for hold seconds, then falls to sus (0 to 1) and is there, near enough, dec seconds later
EX void tf_voice_env(i32 i, float dec, float sus, float hold) {
  if (i < 0 || i >= NVOICE || !vc[i].on) return; Voice* v = &vc[i]; v->sus = sane(sus, 0.f, 1.f, 1.f); v->dcT = maxd(1.0, sane(dec, 0.001f, 20.f, 0.3f) * 0.25 * SR); v->dcN = v->atkN + sane(hold, 0.f, 10.f, 0.f) * SR; v->ev = v->sus < 0.9999f; v->relFrom = envAt(v, v->relStart); }
// a voice just started has a pan of its own, by the channel's law (-1 left, 0 as it is, 1 right)
EX void tf_voice_pan(i32 i, float pan) {
  if (i < 0 || i >= NVOICE || !vc[i].on) return; const float p = sane(pan, -1.f, 1.f, 0.f), th = (p + 1.f) * 0.785398163f; vc[i].pl = fabsf_(p) < 1e-4f ? 1.f : 1.41421356f * fcos(th); vc[i].pr = fabsf_(p) < 1e-4f ? 1.f : 1.41421356f * fsin(th); }
// loop a voice just started (index from tf_voice_start): from ls (fraction of the whole sample) to the end of its region, crossfading
// xf seconds of the material before ls into the loop end so the seam is smooth. A looped voice is held until its gate or a release.
EX void tf_voice_loop(i32 i, float ls, float xf, float gate, float rel) {
  if (i < 0 || i >= NVOICE || !vc[i].on || vc[i].rev) return;
  Voice* v = &vc[i]; Samp* S = &samp[v->s]; const double span = v->last - v->first;
  double s = sane(ls, 0.f, 1.f, 0.f) * S->frames - v->first; if (s < 0) s = 0;
  const double len = span - s; if (len < 0.01 * S->sr) return;   // too short to loop
  double x = sane(xf, 0.f, 2.f, 0.05f) * S->sr; x = mind(x, mind(len * 0.5, s)); if (x < 0) x = 0;
  v->lpS = s; v->lpE = span; v->xfN = x;
  float ab = 0.f, aa = 1e-9f, bb = 1e-9f, j = 0.f; if (x > 1.0) for (i32 k = 0; k < 256; k++) {   // two sides that are alike add up to more than two that are not: 256 spots tell which
    const double f = v->first + span - x + x * (k + j) / 256.0; j += 0.618034f; if (j >= 1.f) j -= 1.f; const i32 p = (i32)f, q = (i32)(f - len); if (q < 0 || p >= (i32)S->frames) continue;
    for (i32 c = 0; c < (i32)S->ch; c++) { const float a = S->d[p * S->ch + c], b = S->d[q * S->ch + c]; ab += a * b; aa += a * a; bb += b * b; } }
  v->xr = clampf(ab / sqrtf_(aa * bb), 0.f, 1.f);
  const double relS = sane(rel, 0.f, 20.f, 0.05f) * SR, g = gate >= 0.f ? gate * SR : 1e12;
  v->relStart = maxd(v->atkN, g); v->relEnd = v->relStart + maxd(0.008 * SR, relS); v->relFrom = envAt(v, v->relStart);
}
static void synTagRelease(i32 tag); static void synChRelease(i32 pad); static void synReleaseAll(); static i32 synVoices(); static void synReset(); static void renderSynth(i32 n);
EX void tf_voice_release(i32 tag, float rel) { for (i32 i = 0; i < NVOICE; i++) if (vc[i].on && vc[i].tag == tag) voiceRelease(&vc[i], rel); synTagRelease(tag); }
// choke: release every playing pad voice on a channel (frozen clips and previews are left alone)
EX void tf_ch_release(i32 ch, float rel) { for (i32 i = 0; i < NVOICE; i++) if (vc[i].on && vc[i].ch == ch && !vc[i].post) voiceRelease(&vc[i], rel); synChRelease(ch); }
// voice limit per channel: release the oldest held voices so at most 'keep' remain
EX void tf_ch_limit(i32 ch, i32 keep, float rel) {
  for (;;) { i32 n = 0, old = -1; u32 oa = 0xffffffffu;
    for (i32 i = 0; i < NVOICE; i++) { Voice* v = &vc[i]; if (v->on && v->ch == ch && !v->post && v->t < v->relStart) { n++; if (v->age < oa) { oa = v->age; old = i; } } }
    if (n <= keep || old < 0) return; voiceRelease(&vc[old], rel); }
}
// legato: the newest held voice on the channel takes the new note without restarting (pitch glides, envelope carries on).
// Returns 0 when nothing is held, and the caller starts a fresh voice instead.
EX i32 tf_voice_legato(i32 ch, float rate, float glide, float gate, float rel, i32 tag) {
  if (ch < 0 || ch >= NCH || !(rate > 0.f) || rate > 64.f) return 0;
  Voice* b = 0; for (i32 i = 0; i < NVOICE; i++) { Voice* v = &vc[i]; if (v->on && v->ch == ch && !v->post && v->delay < 1.0 && v->t < v->relStart && (!b || v->age > b->age)) b = v; }
  if (!b) return 0;
  Samp* S = &samp[b->s]; const double incT = (double)rate * S->sr / SR, g = sane(glide, 0.f, 10.f, 0.f) * SR;
  b->incT = incT; if (g < 1.0) { b->inc = incT; b->gl = 0.f; } else b->gl = 1.f - fexp(-4.f / (float)g);   // ~98% there after the glide time
  const double remain = b->lpE > 0 ? 1e12 : maxd(1.0, (b->last - b->first - b->pos) / incT), relS = sane(rel, 0.f, 20.f, 0.05f) * SR, t = b->t;
  double rs, re;
  if (gate >= 0.f) { rs = mind(t + maxd(1.0, gate * SR), t + remain - 0.005 * SR); re = mind(rs + maxd(0.008 * SR, relS), t + remain); }
  else { re = t + remain; rs = maxd(t, re - maxd(0.005 * SR, mind(relS, remain * 0.5))); }
  if (rs < t) rs = t; if (re < rs + 1.0) re = rs + 1.0;
  b->relStart = rs; b->relEnd = re; b->relFrom = envAt(b, rs); b->tag = tag; return 1;
}
EX void tf_release_all(float rel) { for (i32 i = 0; i < NVOICE; i++) if (vc[i].on) voiceRelease(&vc[i], rel); synReleaseAll(); }
EX i32 tf_voices() { i32 n = 0; for (i32 i = 0; i < NVOICE; i++) n += vc[i].on; return n + synVoices(); }

/* ================= channels ================= */
struct Fx { i32 type, mode, gen, on, key, fresh, ntrig; float p[NPARAM], s[NPARAM], last[NPARAM]; i32 trig[8]; void* st; u32 stBytes; float vis[8]; float tab[256]; float mixS; i32 fresh2; };   // tab: a drawn shape or a step pattern   // vis: live gain changes in dB for the display
struct Chan {
  float vol, pan, sa, sb, mute, cut, res;      // targets
  float cv, cp, ca, cb, cm, ccut, cres;        // smoothed
  float fz1[2], fz2[2], fz3[2];                // pad filter state (fz3: always 0. The two of fz2 are loaded as four, and a whole number read as a sound is so small that desktop processors slow down on it)
  i32 fmode;                                   // pad filter: 0 lowpass, 1 highpass, 2 bandpass, 3 off
  i32 fon;                                     // the pad filter ran here in the last block
  float feA; double feT;                       // its envelope: how far it moves the cutoff (in octaves of e; 0: none, and the filter runs here), and the time constant of its fall in samples
  i32 out; u32 quiet, tail, oq, gap; Fx fx[NSLOTX];
  i32 eqPost; float drv, cdrv, cdx[2], cdy[2], cei, ceo, cmk, chx[2], chy[2], clp[2], cbx[2], cby[2], cbl[2]; OvP cos; i32 ckind; i32 parA, parB; float pdg, pwg, pds, pws; struct LateS* late; struct WaitS* wait; struct DeskSt* desk;   // the console: channel EQ before or after the inserts; the console's character (0 = none)   // quiet: samples of silent input; oq: of silent input and output; gap: the longest silence an effect can hold inside it
};
static Chan chs[NCH];
static float dirL[MAXN], dirR[MAXN]; static i32 dirMute = 0; static float parL[MAXN], parR[MAXN];   // the parallel section's untouched copy   // channels routed to the speaker; exports leave them out
EX void tf_direct_mute(i32 m) { dirMute = m ? 1 : 0; }
static float inL[NCH][MAXN], inR[NCH][MAXN], keyL[NCH][MAXN], keyR[NCH][MAXN], pstL[NPAD][MAXN], pstR[NPAD][MAXN];
// which input buffers hold anything this block: every other one is all zeros, so quiet channels cost nearly nothing
static u8 dIn[NCH], dPst[NPAD], keyZ[NCH]; static i32 prevN = MAXN;
static i32 pfArm = 0, pfXd = 0; static float pfXL[MAXN], pfXR[MAXN];   // the bank of played effects (perf.inc): in use; and what goes round the outside of it
static float oL[MAXN], oR[MAXN];
static float pkL = 0, pkR = 0;
static float chBend[NPAD], chBendS[NPAD], chBendN[NPAD];   // pitch bend per pad: target and smoothed semitones, and -1..1 for the synth's Bend source
EX void tf_ch_bend(i32 c, float semis, float norm) { if (c >= 0 && c < NPAD) { chBend[c] = sane(semis, -48.f, 48.f, 0.f); chBendN[c] = sane(norm, -1.f, 1.f, 0.f); } }
static float chPk[NCH * 2];   // post-fader peak per channel, left and right
static u32 awakeBits[3];   // diagnostics: bit c%32 of word c/32 = channel c was processed in the last block (asleep channels cost nothing)   // post-fader peak per channel since the host last read it (mixer meters)
static i32 tripCh = -1, tripWhy = 0;
static u32 runaway = 0;

static i32 defaultOut(i32 c) { return c == MASTER ? -1 : MASTER; }
static i32 validOut(i32 c, i32 o) {
  if (c == MASTER) return -1;
  if (o == SPEAKER && c < R0) return SPEAKER;   // straight to the speaker: past the master and its chain (still through the final guard)
  if (c < NPAD) return (o >= G0 && o < R0) || o == MASTER ? o : MASTER;
  if (c < B0) return (o >= B0 && o < R0) || o == MASTER ? o : MASTER;
  return MASTER;
}

EX void tf_init(float sr) {
  SR = sr > 8000.f ? sr : 48000.f;
  for (i32 c = 0; c < NCH; c++) {
    Chan* C = &chs[c];
    C->vol = C->cv = 0.98f; C->pan = C->cp = 0; C->sa = C->ca = 0; C->sb = C->cb = 0; C->mute = C->cm = 1;
    C->cut = C->ccut = 20000.f; C->res = C->cres = 0.707f; C->fmode = 0; C->feA = 0.f; C->feT = 1.0; C->out = defaultOut(c); C->tail = (u32)(0.3f * SR); C->gap = (u32)(0.1f * SR); C->quiet = 0; C->oq = 0;
    for (i32 s = 0; s < NSLOTX; s++) C->fx[s].type = -1; C->parA = C->parB = -1; C->pdg = C->pwg = C->pds = C->pws = 1.f; C->eqPost = 0; C->drv = C->cdrv = 0; C->cdx[0] = C->cdx[1] = C->cdy[0] = C->cdy[1] = 0; C->cei = C->ceo = 0; C->cmk = 1; C->chx[0] = C->chx[1] = C->chy[0] = C->chy[1] = 0; C->clp[0] = C->clp[1] = C->cbx[0] = C->cbx[1] = C->cby[0] = C->cby[1] = C->cbl[0] = C->cbl[1] = 0; C->ckind = 0;
  }
}
EX void tf_set_bpm(float b) { BPM = sane(b, 20.f, 400.f, 120.f); }
// what: 0 vol (linear gain), 1 pan (-1..1), 2 send A, 3 send B, 4 mute gain, 5 pad cutoff Hz, 6 pad Q
EX void tf_ch_set(i32 c, i32 what, float v) {
  if (c < 0 || c >= NCH) return;
  Chan* C = &chs[c];
  switch (what) {
    case 0: C->vol = sane(v, 0.f, 4.f, 0.f); break;
    case 1: C->pan = sane(v, -1.f, 1.f, 0.f); break;
    case 2: C->sa = sane(v, 0.f, 2.f, 0.f); break;
    case 3: C->sb = sane(v, 0.f, 2.f, 0.f); break;
    case 4: C->mute = sane(v, 0.f, 1.f, 0.f); break;
    case 5: C->cut = sane(v, 20.f, 20000.f, 20000.f); break;
    case 6: C->res = sane(v, 0.5f, 25.f, 0.707f); break;
    case 7: C->eqPost = v >= 0.5f ? 1 : 0; break;
    case 9: C->drv = sane(v, 0.f, 1.f, 0.f); break;
    case 10: C->ckind = v >= 3.5f ? (i32)(sane(v, 4.f, 7.f, 4.f) + 0.5f) : v >= 1.5f ? 2 : v >= 0.5f ? 1 : 0; break;   // which desk's Drive: 0 to 2 as it was at first, 4 to 7 its input stage (desk.inc)
    case 11: C->pdg = sane(v, 0.f, 4.f, 1.f); break;   // the parallel section: the untouched sound's level
    case 14: C->pwg = sane(v, 0.f, 4.f, 1.f); break;   // and the processed sound's
    case 12: C->parA = v >= 0.f && v < NSLOT ? (i32)v : -1; break;
    case 13: C->parB = v >= 0.f && v < NSLOT ? (i32)v : -1; break;
    case 15: C->fmode = v >= 2.5f ? 3 : v >= 1.5f ? 2 : v >= 0.5f ? 1 : 0; break;   // the pad filter's kind   // which console's character: 0 Clean, 1 Punchy, 2 Warm
  }
}
// the pad filter's envelope: amt (-1 to 1) moves the cutoff by that share of its whole range, 20 Hz to 20 kHz, and it has fallen away dec seconds after the attack
EX void tf_ch_fenv(i32 c, float amt, float dec) { if (c < 0 || c >= NPAD) return; chs[c].feA = sane(amt, -1.f, 1.f, 0.f) * 6.90775528f; chs[c].feT = maxd(1.0, sane(dec, 0.001f, 20.f, 0.3f) * 0.25 * SR); }
EX void tf_ch_route(i32 c, i32 o) { if (c >= 0 && c < NCH) chs[c].out = validOut(c, o); }

/* ================= effects ================= */
// discrete params snap instead of smoothing
// discrete params snap instead of smoothing (switches and stepped choices), per effect and mode; must match the opts in model.js
static u64 discMask(i32 t, i32 m) {
  const u64 B0 = 1u, B1 = 2u, B2 = 4u, B3 = 8u, B4 = 16u, B5 = 32u, B6 = 64u, B7 = 128u, B8 = 256u, B9 = 512u;
  switch (t) {
    case FX_EQ: return m == 1 ? B0 | B3 | B6 : m == 2 ? B0 | B2 | B4 | B6 | B7 | B8 : 0;
    case FX_COMP: return m == 1 ? B2 : m == 2 ? B4 : m == 3 ? B1 | B2 | B3 : 0;
    case FX_FILTER: return m == 0 ? B0 | B3 : m == 1 ? B3 | B9 : m == 3 ? B3 | B8 : m == 6 ? B7 : B8;   // (the last: LFO sync)
    case FX_SAT: return m == 0 ? B0 | B5 : B2 | B7;
    case FX_DELAY: return B0 | B1 | B5;
    case FX_REVERB: return m == 3 ? B4 : m == 4 ? B9 : 0;
    case FX_DUCK: return B0 | B8;
    case FX_CHORUS: return m == 1 || m == 2 ? B0 : 0;
    case FX_PHASER: return m == 1 ? B2 : 0;
    case FX_LIMIT: return B3 | B4;
    case FX_APAN: return B0 | B1 | B4; case FX_LFOT: return B0 | B1; case FX_VINYL: return B4; case FX_STEP: return B0 | B1; case FX_GRIN: return B1;
    case FX_CEQ: return B4 | (1u << 13) | (1u << 14); case FX_CBUS: return B1 | B2 | B3; case FX_PEQ: return B0 | B2 | B3 | B5 | B7 | B8; case FX_WEQ: return B0 | B1 | B3 | B5;
    case FX_PBUS: return B1 | B2 | B3 | B4 | B5 | B6; case FX_WBUS: return B1 | B2 | B3 | B5 | B7 | B8; case FX_KEQ: return B4; case FX_KBUS: return B8 | B9; case FX_INFL: return B3 | B4; case FX_RESO: return B0 | B1 | B2 | B6; case FX_PITCH: return m == 1 ? B0 | B1 : 0; case FX_RING: return B1; case FX_DEESS: return B3 | B4; case FX_MBD: return (u64)B5 | B6 | B7 | B8 | B9; case FX_AIR: return B2; case FX_TAME: return B7 | B8; case FX_HYPER: return B2;
    default: return 0;
  }
}
static const float DIVS[11] = { 0.125f, 0.16666667f, 0.25f, 0.33333333f, 0.375f, 0.5f, 0.66666667f, 0.75f, 1.f, 1.5f, 2.f };

struct BQ { float b0, b1, b2, a1, a2, z1[2], z2[2]; i32 on; };
enum { BQ_LP, BQ_HP, BQ_PEAK, BQ_LS, BQ_HS };
static void bq_set(BQ* q, i32 type, float f, float Q, float gdb) {
  float w = 6.28318531f * clampf(f, 10.f, 0.45f * SR) / SR, cw = fcos(w), sw = fsin(w), A = db2lin(gdb * 0.5f), al = sw / (2.f * Q);
  float b0, b1, b2, a0, a1, a2;
  switch (type) {
    case BQ_LP: b0 = (1 - cw) / 2; b1 = 1 - cw; b2 = b0; a0 = 1 + al; a1 = -2 * cw; a2 = 1 - al; break;
    case BQ_HP: b0 = (1 + cw) / 2; b1 = -(1 + cw); b2 = b0; a0 = 1 + al; a1 = -2 * cw; a2 = 1 - al; break;
    case BQ_PEAK: b0 = 1 + al * A; b1 = -2 * cw; b2 = 1 - al * A; a0 = 1 + al / A; a1 = -2 * cw; a2 = 1 - al / A; break;
    case BQ_LS: { float sq = 2 * sqrtf_(A) * al;
      b0 = A * ((A + 1) - (A - 1) * cw + sq); b1 = 2 * A * ((A - 1) - (A + 1) * cw); b2 = A * ((A + 1) - (A - 1) * cw - sq);
      a0 = (A + 1) + (A - 1) * cw + sq; a1 = -2 * ((A - 1) + (A + 1) * cw); a2 = (A + 1) + (A - 1) * cw - sq; break; }
    default: { float sq = 2 * sqrtf_(A) * al;
      b0 = A * ((A + 1) + (A - 1) * cw + sq); b1 = -2 * A * ((A - 1) + (A + 1) * cw); b2 = A * ((A + 1) + (A - 1) * cw - sq);
      a0 = (A + 1) - (A - 1) * cw + sq; a1 = 2 * ((A - 1) - (A + 1) * cw); a2 = (A + 1) - (A - 1) * cw - sq; break; }
  }
  q->b0 = b0 / a0; q->b1 = b1 / a0; q->b2 = b2 / a0; q->a1 = a1 / a0; q->a2 = a2 / a0;
}
// one band on both sides
static NOINL void bqRun1(BQ* q, float* L, float* R, i32 n) {
  f2 z1 = ld2(q->z1), z2 = ld2(q->z2); const f2 b0 = f2s(q->b0), b1 = f2s(q->b1), b2 = f2s(q->b2), a1 = f2s(q->a1), a2 = f2s(q->a2);
  for (i32 i = 0; i < n; i++) { const f2 x = { L[i], R[i] }, y = b0 * x + z1; z1 = b1 * x - a1 * y + z2; z2 = b2 * x - a2 * y; L[i] = y[0]; R[i] = y[1]; }
  st2(q->z1, z1); st2(q->z2, z2); }
// two bands one after the other, in step: the second works on the sample before, so all four filters run side by side
static NOINL void bqRun2(BQ* p, BQ* q, float* L, float* R, i32 n) {
  f4 z1 = cat2(ld2(p->z1), ld2(q->z1)), z2 = cat2(ld2(p->z2), ld2(q->z2)); const f4 b0 = { p->b0, p->b0, q->b0, q->b0 }, b1 = { p->b1, p->b1, q->b1, q->b1 }, b2 = { p->b2, p->b2, q->b2, q->b2 }, a1 = { p->a1, p->a1, q->a1, q->a1 }, a2 = { p->a2, p->a2, q->a2, q->a2 };
  f2 mid; { const f2 x = { L[0], R[0] }; mid = lo2(b0) * x + lo2(z1); const f2 n1 = lo2(b1) * x - lo2(a1) * mid + lo2(z2), n2 = lo2(b2) * x - lo2(a2) * mid; z1 = cat2(n1, hi2(z1)); z2 = cat2(n2, hi2(z2)); }
  for (i32 i = 1; i < n; i++) { const f4 x = { L[i], R[i], mid[0], mid[1] }, y = b0 * x + z1; z1 = b1 * x - a1 * y + z2; z2 = b2 * x - a2 * y; mid = lo2(y); L[i - 1] = y[2]; R[i - 1] = y[3]; }
  { const f2 y = hi2(b0) * mid + hi2(z1), n1 = hi2(b1) * mid - hi2(a1) * y + hi2(z2), n2 = hi2(b2) * mid - hi2(a2) * y; z1 = cat2(lo2(z1), n1); z2 = cat2(lo2(z2), n2); L[n - 1] = y[0]; R[n - 1] = y[1]; }
  st2(p->z1, lo2(z1)); st2(p->z2, lo2(z2)); st2(q->z1, hi2(z1)); st2(q->z2, hi2(z2)); }
static void bqRunAll(BQ* q, i32 nb, float* L, float* R, i32 n) {   // the ones that are on
  BQ* w = 0; for (i32 b = 0; b < nb; b++) if (q[b].on) { if (w) { bqRun2(w, &q[b], L, R, n); w = 0; } else w = &q[b]; } if (w) bqRun1(w, L, R, n); }
// Zavalishin/Simper TPT state-variable filter
struct SVF { float ic1[2], ic2[2]; };
static inline void svf_tick(SVF* f, i32 c, float x, float a1, float a2, float a3, float* lp, float* bp) {
  float v3 = x - f->ic2[c], v1 = a1 * f->ic1[c] + a2 * v3, v2 = f->ic2[c] + a2 * f->ic1[c] + a3 * v3;
  f->ic1[c] = 2 * v1 - f->ic1[c]; f->ic2[c] = 2 * v2 - f->ic2[c]; *lp = v2; *bp = v1;
}
// both sides at once
struct SvP { f2 c1, c2; };
INL SvP svLoad(const SVF* f) { return { ld2(f->ic1), ld2(f->ic2) }; }
INL void svSave(SVF* f, const SvP& z) { st2(f->ic1, z.c1); st2(f->ic2, z.c2); }
INL void svfP(SvP& z, f2 x, float a1, float a2, float a3, f2& lp, f2& bp) { const f2 v3 = x - z.c2, v1 = a1 * z.c1 + a2 * v3, v2 = z.c2 + a2 * z.c1 + a3 * v3; z.c1 = 2.f * v1 - z.c1; z.c2 = 2.f * v2 - z.c2; lp = v2; bp = v1; }
static void svf_coef(float fc, float Q, float* a1, float* a2, float* a3, float* k) {
  float g = ftan(3.14159265f * clampf(fc, 10.f, 0.45f * SR) / SR); *k = 1.f / Q;
  *a1 = 1.f / (1.f + g * (g + *k)); *a2 = g * *a1; *a3 = g * *a2;
}

struct EQSt { BQ q[7]; float og; };
struct CompSt { float env; SVF hp; };
struct FiltSt { SVF f[2]; OvP os, dry; };
struct SatSt { f2 lp; StP ls; OvP os, dry; };
enum { DLEN = 131072 };   // 2.7 s at 48 kHz: covers 2 s delay time and 1/2 note at 40 BPM
struct DelaySt { float bL[DLEN + RGUARD], bR[DLEN + RGUARD]; u32 w; float d; f2 hp, lp; };
enum { RLEN = 8192, PLEN = 16384 };
struct RevSt { float line[8][RLEN]; float pre[PLEN]; float lp[8]; u32 len[8]; float g[8]; u32 w, pw; float hp; float sizeFor; };
struct DuckSt { float env, from, lvl; i32 stage; float t; i32 pend[8], npend; float z[2][8]; };
enum { CLEN = 4096 };
struct ChorusSt { float bL[CLEN + RGUARD], bR[CLEN + RGUARD]; u32 w; float ph; };
struct CrushSt { float hL, hR, cnt; };
struct TransSt { float fast, slow; };
struct PhaserSt { float z[2][6]; float fb[2]; float ph; };

static u32 fxStateBytes(i32 t, i32 m, i32 gen);
static u32 fxStateBytes0(i32 t) {
  switch (t) {
    case FX_EQ: return sizeof(EQSt); case FX_COMP: return sizeof(CompSt); case FX_FILTER: return sizeof(FiltSt);
    case FX_SAT: return sizeof(SatSt); case FX_DELAY: return sizeof(DelaySt); case FX_REVERB: return sizeof(RevSt);
    case FX_DUCK: return sizeof(DuckSt); case FX_CHORUS: return sizeof(ChorusSt); case FX_CRUSH: return sizeof(CrushSt);
    case FX_TRANS: return sizeof(TransSt); case FX_PHASER: return sizeof(PhaserSt); default: return 16;
  }
}
static u32 fxTail(const Fx* f) { if (f->type == FX_RESO) return (u32)(12.f * SR); if (f->type == FX_STEP || f->type == FX_VINYL || f->type == FX_GRIN) return (u32)(4.f * SR); if (f->type == FX_REVERB) return f->mode == 4 ? 0xf0000000u : (u32)(f->mode == 0 ? 30.f * SR : 60.f * SR); return f->type == FX_DELAY ? (u32)(30.f * SR) : (u32)(0.3f * SR); }
// the longest stretch an effect can stay silent at its output and still have sound to come (a delay between repeats, a pre-delay)
static u32 fxGap(const Fx* f) { switch (f->type) { case FX_DELAY: return (u32)DLEN + (u32)(0.1f * SR); case FX_STEP: case FX_VINYL: case FX_GRIN: return (u32)(4.2f * SR); case FX_REVERB: return (u32)(0.6f * SR); default: return (u32)(0.1f * SR); } }
static void chanTail(Chan* C) { u32 t = (u32)(0.3f * SR), g = (u32)(0.1f * SR); for (i32 s = 0; s < NSLOT; s++) if (C->fx[s].type >= 0) { u32 x = fxTail(&C->fx[s]); if (x > t) t = x; x = fxGap(&C->fx[s]); if (x > g) g = x; } C->tail = t; C->gap = g; }
static void fxReset(Fx* f) { for (i32 i = 0; i < 8; i++) f->vis[i] = 0.f; if (f->st) zero(f->st, f->stBytes); for (i32 i = 0; i < NPARAM; i++) f->last[i] = -1.f; }

static Fx* fxAt(i32 c, i32 s) { return (c >= 0 && c < NCH && s >= 0 && s < NSLOTX) ? &chs[c].fx[s] : 0; }
// type: which effect, and in the bits above the lowest eight which version of its sound. A saved effect without a version plays exactly as it
// always has (0); effects added since 2026-12-24 say 2 and get the newer designs: matched EQ curves, stereo reverbs, evenly ringing strings.
EX i32 tf_fx_type(i32 c, i32 s, i32 type) {
  Fx* f = fxAt(c, s); if (!f) return 0; const i32 gen = type < 0 ? 0 : (type >> 8) & 15; if (type >= 0) type &= 255;
  if (type < -1 || (type >= FX_COUNT && (type < FX_CEQ || type > FX_KBUS))) type = -1;
  if (f->st) { tf_free(f->st); f->st = 0; f->stBytes = 0; }
  f->type = type; f->mode = 0; f->gen = gen; f->on = 1; f->key = -1; f->fresh = 1; f->fresh2 = 1; f->ntrig = 0;
  if (type >= 0) { f->stBytes = fxStateBytes(type, 0, gen); f->st = tf_malloc(f->stBytes); if (!f->st) { f->type = -1; return 0; } fxReset(f); }
  chanTail(&chs[c]);
  return 1;
}
EX void tf_fx_param(i32 c, i32 s, i32 i, float v) {
  Fx* f = fxAt(c, s); if (!f || i < 0 || i >= NPARAM) return;
  v = sane(v, 0.f, 1.f, 0.f); f->p[i] = v;
  if (f->fresh || (f->type >= 0 && (discMask(f->type, f->mode) >> i) & 1ull)) f->s[i] = v;
}
// switch an effect to another mode: new state for that mode (sized for it), smoothing restarts
EX i32 tf_fx_mode(i32 c, i32 s, i32 mode) {
  Fx* f = fxAt(c, s); if (!f || f->type < 0) return 0; if (mode < 0 || mode > 15) mode = 0; if (mode == f->mode && f->st) return 1;
  u32 need = fxStateBytes(f->type, mode, f->gen); void* st = tf_malloc(need); if (!st) return 0;
  if (f->st) tf_free(f->st); f->st = st; f->stBytes = need; f->mode = mode; f->fresh = 1; f->fresh2 = 1; fxReset(f); chanTail(&chs[c]); return 1;
}
EX float tf_fx_vis(i32 c, i32 s, i32 i) { Fx* f = fxAt(c, s); if (!f || i < 0 || i > 7) return 0.f; float v = f->vis[i]; return v == v ? v : 0.f; }
EX void tf_fx_on(i32 c, i32 s, i32 on) { Fx* f = fxAt(c, s); if (f) f->on = on ? 1 : 0; }
EX void tf_fx_key(i32 c, i32 s, i32 k) { Fx* f = fxAt(c, s); if (f) f->key = (k >= 0 && k < NCH && k != c) ? k : -1; }
EX void tf_duck_trigger(i32 c, i32 s, i32 off) {
  Fx* f = fxAt(c, s); if (!f || f->type != FX_DUCK || !f->st) return;
  DuckSt* d = (DuckSt*)f->st; if (d->npend < 8) d->pend[d->npend++] = off < 0 ? 0 : off;
}

// double-precision helpers for the coefficient maths (run only when a control moves)
static double dexp_(double x) { if (x < -700) return 0; i32 k = (i32)(x * 1.4426950408889634 + (x < 0 ? -0.5 : 0.5)); double r = x - k * 0.6931471805599453, t = 1, sum = 1;
  for (i32 i = 1; i < 18; i++) { t *= r / i; sum += t; } double p2 = 1; if (k > 0) for (i32 i = 0; i < k; i++) p2 *= 2; else for (i32 i = 0; i < -k; i++) p2 *= 0.5; return sum * p2; }
static double dcos_(double x) { while (x > 3.141592653589793) x -= 6.283185307179586; while (x < -3.141592653589793) x += 6.283185307179586; double x2 = x * x, t = 1, sum = 1; for (i32 i = 1; i < 14; i++) { t *= -x2 / ((2 * i - 1) * (2 * i)); sum += t; } return sum; }
static inline double dsqrt_(double x) { return x > 0 ? __builtin_sqrt(x) : 0; }
static inline double dsin2h_(double w) { const double c = dcos_(w); return 0.5 * (1 - c); }   // sin²(w/2)
// the analogue curves, |H|² at f (5: the low-pass): 0 bell, 1 high shelf, 2 low shelf (second order, Q), 3 high shelf, 4 low shelf (first order)
static double anMag2(i32 t, double f, double f0, double Q, double gdb) {
  const double A = dexp_(gdb * 0.05756462732485115), w = f / f0, w2 = w * w;   // A = 10^(g/40)
  if (t == 5) { const double nr = 1 - w2, ni = w / Q; return 1 / (nr * nr + ni * ni); }   // 5: low-pass
  if (t == 0) { const double nr = 1 - w2, ni = w * A / Q, di = w / (A * Q); return (nr * nr + ni * ni) / (nr * nr + di * di); }
  if (t == 1 || t == 2) { const double sq = dsqrt_(A) / Q * w, nr = t == 1 ? 1 - A * w2 : A - w2, dr = t == 1 ? A - w2 : 1 - A * w2; return A * A * (nr * nr + sq * sq) / (dr * dr + sq * sq); }
  const double a = A, a2 = a * a; return t == 3 ? a2 * (a2 * w2 + 1) / (w2 + a2) : a2 * (w2 + a2) / (a2 * w2 + 1);
}
struct C5 { double b0, b1, b2, a1, a2; };
template <class Q> static void bqFrom(Q* q, C5 c) { q->b0 = (float)c.b0; q->b1 = (float)c.b1; q->b2 = (float)c.b2; q->a1 = (float)c.a1; q->a2 = (float)c.a2; }
static C5 c5inv(C5 c) { C5 r; r.b0 = 1 / c.b0; r.b1 = c.a1 / c.b0; r.b2 = c.a2 / c.b0; r.a1 = c.b1 / c.b0; r.a2 = c.b2 / c.b0; return r; }
// poles by impulse invariance (exact), the zeros chosen so the magnitude matches the analogue curve at DC, at Nyquist and at fm
static C5 m2fit(double fp, double Qp, i32 t, double f0, double Q, double gdb, double fm) {
  if (fp > 0.49 * SR) fp = 0.49 * SR; const double w0 = 6.283185307179586 * fp / SR, q = 1 / (2 * Qp); C5 c;
  if (q <= 1) c.a1 = -2 * dexp_(-q * w0) * dcos_(dsqrt_(1 - q * q) * w0); else { const double y = dsqrt_(q * q - 1) * w0; c.a1 = -dexp_(-q * w0) * (dexp_(y) + dexp_(-y)); }
  c.a2 = dexp_(-2 * q * w0);
  if (fm > 0.45 * SR) fm = 0.45 * SR; const double wm = 6.283185307179586 * fm / SR, p1 = dsin2h_(wm), p0 = 1 - p1, p2 = 4 * p0 * p1;
  const double A0 = (1 + c.a1 + c.a2) * (1 + c.a1 + c.a2), A1 = (1 - c.a1 + c.a2) * (1 - c.a1 + c.a2), A2 = -4 * c.a2;
  const double B0 = A0 * anMag2(t, 0, f0, Q, gdb), B1 = A1 * anMag2(t, 0.5 * SR, f0, Q, gdb), B2 = (anMag2(t, fm, f0, Q, gdb) * (A0 * p0 + A1 * p1 + A2 * p2) - B0 * p0 - B1 * p1) / p2;
  const double r0 = dsqrt_(B0), r1 = dsqrt_(B1), W = 0.5 * (r0 + r1); c.b1 = 0.5 * (r0 - r1); c.b0 = 0.5 * (W + dsqrt_(W * W + B2)); c.b2 = W - c.b0; return c;
}
static C5 m1fit(double fp, i32 t, double f0, double gdb) {   // first order: the pole matched, the gain at DC and Nyquist matched
  if (fp > 0.49 * SR) fp = 0.49 * SR; const double d1 = -dexp_(-6.283185307179586 * fp / SR), h0 = dsqrt_(anMag2(t, 0, f0, 1, gdb)) * (1 + d1), hn = dsqrt_(anMag2(t, 0.5 * SR, f0, 1, gdb)) * (1 - d1);
  C5 c; c.b0 = 0.5 * (h0 + hn); c.b1 = 0.5 * (h0 - hn); c.b2 = 0; c.a1 = d1; c.a2 = 0; return c;
}
// a matched bell (after Vicanek's matched second-order filters): the symmetric bell is s² + s·A/Q + 1 over s² + s/(A·Q) + 1
static C5 mPeak(double f0, double Q, double gdb) {
  const double A = dexp_(gdb * 0.05756462732485115), G = A * A, w0 = 6.283185307179586 * f0 / SR, q = 1 / (2 * A * Q); C5 c;
  if (q <= 1) c.a1 = -2 * dexp_(-q * w0) * dcos_(dsqrt_(1 - q * q) * w0); else { const double y = dsqrt_(q * q - 1) * w0; c.a1 = -dexp_(-q * w0) * (dexp_(y) + dexp_(-y)); }
  c.a2 = dexp_(-2 * q * w0);
  const double A0 = (1 + c.a1 + c.a2) * (1 + c.a1 + c.a2), A1 = (1 - c.a1 + c.a2) * (1 - c.a1 + c.a2), A2 = -4 * c.a2, p1 = dsin2h_(w0), p0 = 1 - p1, p2 = 4 * p0 * p1;
  const double R1 = (A0 * p0 + A1 * p1 + A2 * p2) * G * G, R2 = (-A0 + A1 + 4 * (p0 - p1) * A2) * G * G, B0 = A0, B2 = (R1 - R2 * p1 - B0) / (4 * p1 * p1), B1 = R2 + B0 + 4 * (p1 - p0) * B2;
  const double W = 0.5 * (dsqrt_(B0) + dsqrt_(B1)); c.b0 = 0.5 * (W + dsqrt_(W * W + B2)); c.b1 = 0.5 * (dsqrt_(B0) - dsqrt_(B1)); c.b2 = -B2 / (4 * c.b0); return c;
}
// shelves: designed as a cut (its poles sit below the turnover, safely under Nyquist) and turned over for a boost
static C5 mShelf(i32 hi, i32 order2, double f0, double Q, double gdb) {
  const double g = gdb < 0 ? gdb : -gdb, A = dexp_(g * 0.05756462732485115); C5 c;
  if (order2) c = hi ? m2fit(f0 * dsqrt_(A), Q, 1, f0, Q, g, f0) : m2fit(f0 / dsqrt_(A), Q, 2, f0, Q, g, f0);
  else c = hi ? m1fit(f0 * A, 3, f0, g) : m1fit(f0 / A, 4, f0, g);
  return gdb < 0 ? c : c5inv(c);
}
static NOINL void fx_eq(Fx* f, float* L, float* R, i32 n) {
  EQSt* e = (EQSt*)f->st; float* s = f->s; i32 dirty = 0;
  for (i32 i = 0; i < 17; i++) if (i != 10 && s[i] != f->last[i]) { dirty = 1; f->last[i] = s[i]; }   // 10 is the Mix, blended outside
  if (dirty) {
    const float lg = linmap(s[1], -18, 18), mg = linmap(s[3], -18, 18), hg = linmap(s[6], -18, 18), lmg = linmap(s[11], -18, 18), hmg = linmap(s[14], -18, 18);
    const float lf = expmap(s[2], 30.f, 1000.f), mf = expmap(s[4], 100.f, 10000.f), mq = expmap(s[5], 0.3f, 8.f), hf = expmap(s[7], 1000.f, 16000.f), lpf = expmap(s[8], 1000.f, 20000.f);
    const float lmf = expmap(s[12], 40.f, 2000.f), lmq = expmap(s[13], 0.3f, 8.f), hmf = expmap(s[15], 600.f, 16000.f), hmq = expmap(s[16], 0.3f, 8.f);   // the low-mid and high-mid bells (2026-12-20)
    e->q[0].on = s[0] > 0.001f; e->q[1].on = fabsf_(lg) > 0.05f; e->q[2].on = fabsf_(mg) > 0.05f; e->q[3].on = fabsf_(hg) > 0.05f; e->q[4].on = s[8] < 0.999f; e->q[5].on = fabsf_(lmg) > 0.05f; e->q[6].on = fabsf_(hmg) > 0.05f;
    if (e->q[0].on) bq_set(&e->q[0], BQ_HP, expmap(s[0], 20.f, 1000.f), 0.7071f, 0);
    if (f->gen >= 2) {   // matched to the analogue curves all the way up: a bell at 12 kHz is as wide on both sides as one at 1 kHz
      if (e->q[1].on) bqFrom(&e->q[1], mShelf(0, 1, lf, 0.7071, lg)); if (e->q[2].on) bqFrom(&e->q[2], mPeak(mf, mq, mg)); if (e->q[3].on) bqFrom(&e->q[3], mShelf(1, 1, hf, 0.7071, hg));
      if (e->q[4].on) bqFrom(&e->q[4], m2fit(lpf, 0.7071, 5, lpf, 0.7071, 0, lpf)); if (e->q[5].on) bqFrom(&e->q[5], mPeak(lmf, lmq, lmg)); if (e->q[6].on) bqFrom(&e->q[6], mPeak(hmf, hmq, hmg));
    } else {
      if (e->q[1].on) bq_set(&e->q[1], BQ_LS, lf, 0.7071f, lg); if (e->q[2].on) bq_set(&e->q[2], BQ_PEAK, mf, mq, mg); if (e->q[3].on) bq_set(&e->q[3], BQ_HS, hf, 0.7071f, hg);
      if (e->q[4].on) bq_set(&e->q[4], BQ_LP, lpf, 0.7071f, 0); if (e->q[5].on) bq_set(&e->q[5], BQ_PEAK, lmf, lmq, lmg); if (e->q[6].on) bq_set(&e->q[6], BQ_PEAK, hmf, hmq, hmg); }
    e->og = db2lin(linmap(s[9], -18, 18));
  }
  bqRunAll(e->q, 7, L, R, n);
  if (e->og != 1.f) { cpyG(L, L, n, e->og); cpyG(R, R, n, e->og); }
}
/* what the compressors share: how loud the louder side is, in dB, for a block (through a high-pass if the key has one) */
static float lvBuf[MAXN + 4], lvL[MAXN + 4], lvR[MAXN + 4];
static NOINL void detLevel(SVF* hp, i32 on, float a1, float a2, float a3, float k, const float* L, const float* R, float* o, i32 n) {
  if (on) { SvP z = svLoad(hp); for (i32 i = 0; i < n; i++) { const f2 x = { L[i], R[i] }; f2 lp, bp; svfP(z, x, a1, a2, a3, lp, bp); const f2 y = x - k * bp - lp; lvL[i] = y[0]; lvR[i] = y[1]; } svSave(hp, z); L = lvL; R = lvR; }
  else if (n & 3) { cpy(lvL, L, n); cpy(lvR, R, n); L = lvL; R = lvR; }   // four at a time reads past an odd end: from a copy, not from what comes next
  for (i32 i = 0; i < n; i += 4) st4(o + i, lin2db4(max4(abs4(ld4(L + i)), abs4(ld4(R + i))) + f4s(1e-9f))); }
static NOINL void fx_comp(Fx* f, float* L, float* R, i32 n, const float* kL, const float* kR) {
  CompSt* c = (CompSt*)f->st; float* s = f->s;
  float thr = linmap(s[0], -60, 0), ratio = expmap(s[1], 1, 20), atk = expmap(s[2], 0.1f, 100) * 0.001f, rel = expmap(s[3], 10, 1000) * 0.001f;
  float knee = linmap(s[4], 0, 18), mk = linmap(s[5], 0, 24), mix = s[6];
  float aA = fexp(-1.f / (atk * SR)), aR = fexp(-1.f / (rel * SR)), slope = 1.f / ratio - 1.f;
  i32 hpOn = s[7] > 0.001f; float a1 = 0, a2 = 0, a3 = 0, k = 0;
  if (hpOn) svf_coef(expmap(s[7], 20, 500), 0.7071f, &a1, &a2, &a3, &k);
  float* g = lvBuf; detLevel(&c->hp, hpOn, a1, a2, a3, k, kL ? kL : L, kR ? kR : R, g, n);
  { const f4 T = f4s(thr), K = f4s(knee), sl = f4s(slope), ik = f4s(knee > 0.f ? 1.f / (2.f * knee) : 0.f), zz = f4s(0.f);
    for (i32 i = 0; i < n; i += 4) { const f4 over = ld4(g + i) - T, h = over + K * 0.5f, hard = over > zz ? sl * over : zz; st4(g + i, knee > 0.f ? (2.f * abs4(over) <= K ? sl * h * h * ik : hard) : hard); } }
  float env = c->env; for (i32 i = 0; i < n; i++) { const float gr = g[i]; env = gr + (env - gr) * (gr < env ? aA : aR); g[i] = env; } c->env = env;
  { const f4 M = f4s(mk), X = f4s(mix), D = f4s(1.f - mix); for (i32 i = 0; i < n; i += 4) st4(g + i, X * db2lin4(ld4(g + i) + M) + D); }
  mulG(L, g, n); mulG(R, g, n);
  f->vis[0] = c->env;
}
static NOINL void fx_filter(Fx* f, float* L, float* R, i32 n) {
  FiltSt* st = (FiltSt*)f->st; float* s = f->s;
  i32 type = disc(s[0], 4), slope24 = disc(s[3], 2);
  float a1, a2, a3, k; svf_coef(expmap(s[1], 20, 20000), 0.5f + s[2] * s[2] * 19.5f, &a1, &a2, &a3, &k);
  float drive = linmap(s[4], 0, 24), dg = db2lin(drive), mix = s[5]; const float dw = clampf((drive - 0.05f) * 2.f, 0.f, 1.f);   // the drive's oversampling comes in over its first half dB
  static float yl[MAXN], yr[MAXN]; cpy(yl, L, n); cpy(yr, R, n);
  if (dw > 0.f) { Held<OvP> o = st->os; for (i32 i = 0; i < n; i++) { const f2 in = { L[i], R[i] }; f4 u[2]; opUp<4>(o, in * dg + 1e-18f, u); u[0] = ftanh(u[0]); u[1] = ftanh(u[1]); f2 y = opDown<4>(o, u); if (dw < 1.f) y = in + (y - in) * dw; yl[i] = y[0]; yr[i] = y[1]; } st->os = o;
    if (mix > 0.f && mix < 0.9995f) opLate<4>(&st->dry, L, R, n, dw); }
  for (i32 st2 = 0; st2 <= slope24; st2++) { SvP z = svLoad(&st->f[st2]);
    for (i32 i = 0; i < n; i++) { const f2 y = { yl[i], yr[i] }; f2 lp, bp; svfP(z, y, a1, a2, a3, lp, bp); const f2 hp = y - k * bp - lp, w = type == 0 ? lp : type == 1 ? hp : type == 2 ? bp * k : lp + hp; yl[i] = w[0]; yr[i] = w[1]; }
    svSave(&st->f[st2], z); }
  if (mix > 0.f) for (i32 i = 0; i < n; i++) { L[i] += (yl[i] - L[i]) * mix; R[i] += (yr[i] - R[i]) * mix; }
}
static float satAuto(i32 m, float dg, i32 classic);
static float wetL[MAXN], wetR[MAXN];   // an effect's sound before its Mix
template <i32 T> static NOINL void satRun(SatSt* st, const float* L, const float* R, i32 n, float dg, float lc, float lo, float hi, float og, float th25) {
  Held<OvP> o = st->os; f2 z = st->lp; StpP ls = opStart(st->ls, CLIP1I);
  for (i32 i = 0; i < n; i++) { const f2 x = { L[i], R[i] }; f4 u[2]; opUp<4>(o, x * dg + 1e-18f, u);
    for (i32 j = 0; j < 2; j++) u[j] = T == 0 ? ftanh(u[j]) : T == 1 ? opStep(u[j], ls, CLIP1, CLIP1I) : T == 2 ? ftanh(u[j] + 0.25f) - th25 : fsin(u[j]);
    f2 y = opDown<4>(o, u); z += (y - z) * lc; y = (z * lo + (y - z) * hi) * og; wetL[i] = y[0]; wetR[i] = y[1]; }
  st->os = o; st->lp = z; if (T == 1) opStop(st->ls, ls); }
static NOINL void fx_sat(Fx* f, float* L, float* R, i32 n) {
  SatSt* st = (SatSt*)f->st; float* s = f->s;
  i32 type = disc(s[0], 4); float dg = db2lin(linmap(s[1], 0, 36)), tone = linmap(s[2], -1, 1), mix = s[3], og = db2lin(linmap(s[4], -24, 6)) * (s[5] > 0.5f ? satAuto(type, dg, 1) : 1.f);
  const float lc = onepole(1200.f), lo = tone > 0 ? 1.f - tone : 1.f, hi = tone < 0 ? 1.f + tone : 1.f, th25 = ftanh(0.25f);
  (type == 0 ? satRun<0> : type == 1 ? satRun<1> : type == 2 ? satRun<2> : satRun<3>)(st, L, R, n, dg, lc, lo, hi, og, th25);
  opMix<4>(&st->dry, L, R, wetL, wetR, n, mix);   // Output and auto gain belong to the wet part: Mix 0 is the dry sound
}
static NOINL void fx_delay(Fx* f, float* L, float* R, i32 n) {
  DelaySt* d = (DelaySt*)f->st; float* s = f->s;
  i32 sync = disc(s[0], 2), div = disc(s[1], 11), pp = disc(s[5], 2);
  float target = sync ? DIVS[div] * 60.f / BPM * SR : expmap(s[2], 1, 2000) * 0.001f * SR;
  target = floorf_(clampf(target, 2.f, (float)(DLEN - 4)) + 0.5f);   // a whole number of samples: once the time has settled, every repeat is an exact copy
  if (d->d < 1.f) d->d = target;
  float fb = linmap(s[3], 0, 0.95f), mix = s[4], nrm = epMix(mix), hc = onepole(expmap(s[7], 1000, 20000)), lc = onepole(expmap(s[6], 20, 2000));
  const float open = clampf(s[7] * 20.f - 19.f, 0.f, 1.f);   // High cut's last stretch opens it fully: no filter at all, however many repeats
  { float t = d->d; for (i32 i = 0; i < n; i++) { t += (target - t) * 0.0005f; if (fabsf_(target - t) < 0.02f) t = target; dtL[i] = t; } d->d = t; }
  f2 hp = d->hp, lp = d->lp; const f2 la = f2s(lc), ha = f2s(hc), op = f2s(open), k = f2s(fb), mx = f2s(mix), g = f2s(nrm);
  echoRun(d->bL, d->bR, DLEN - 1, d->w, dtL, dtL, n, [&](i32 i, i32 m) { for (const i32 e = i + m; i < e; i++) { f2 r = { nT[0][i], nT[1][i] }; hp += (r - hp) * la; r -= hp; lp += (r - lp) * ha; r = lp + (r - lp) * op;
    const f2 x = { L[i], R[i] }, in = pp ? (f2){ (x[0] + x[1]) * 0.5f + r[1] * fb, r[0] * fb } : x + r * k, y = (x + (r - x) * mx) * g; nE[0][i] = in[0]; nE[1][i] = in[1]; L[i] = y[0]; R[i] = y[1]; } });
  d->hp = hp; d->lp = lp; d->w = (d->w + (u32)n) & (DLEN - 1);
}
static const u32 RBASE[8] = { 1423, 1781, 1973, 2099, 2557, 2879, 3251, 3511 };
static NOINL void fx_reverb(Fx* f, float* L, float* R, i32 n) {
  RevSt* r = (RevSt*)f->st; float* s = f->s;
  float decay = expmap(s[1], 0.2f, 20), dampc = onepole(expmap(s[2], 1000, 20000)), pre = linmap(s[3], 0, 200) * 0.001f * SR;
  float mix = s[4], nrm = epMix(mix), width = s[5], lc = onepole(expmap(s[6], 20, 1000));
  if (r->sizeFor != s[0] + decay || r->len[0] == 0) {
    r->sizeFor = s[0] + decay; float sc = (0.35f + 1.3f * s[0]) * SR / 48000.f;
    for (i32 k = 0; k < 8; k++) { u32 l = (u32)(RBASE[k] * sc); if (l > RLEN - 2) l = RLEN - 2; if (l < 8) l = 8; r->len[k] = l; r->g[k] = db2lin(-60.f * (float)l / (decay * SR)); }
  }
  const u32 pd = (u32)clampf(pre, 0.f, (float)(PLEN - 2)), w = r->w; float* x = nV[0];
  { float hp = r->hp; for (i32 i = 0; i < n; i++) { const float v = (L[i] + R[i]) * 0.5f; hp += (v - hp) * lc; x[i] = v - hp; } r->hp = hp; }
  ringPut(r->pre, PLEN - 1, r->pw, x, n); ringGet(r->pre, PLEN - 1, r->pw - pd, x, n); r->pw = (r->pw + (u32)n) & (PLEN - 1);
  for (i32 k = 0; k < 8; k++) ringGet(r->line[k], RLEN - 1, w - r->len[k], nO[k], n);   // even the shortest line is longer than a block
  for (i32 k = 0; k < 8; k += 4) { f4 z = ld4(r->lp + k); const f4 a = f4s(dampc), a1 = f4s(1.f - dampc);
    for (i32 i = 0; i < n; i += 4) { f4 v[4]; for (i32 j = 0; j < 4; j++) v[j] = ld4(nO[k + j] + i); flip4(v[0], v[1], v[2], v[3]); for (i32 j = 0; j < 4 && i + j < n; j++) { z = z * a1 + v[j] * a; v[j] = z; } flip4(v[0], v[1], v[2], v[3]); for (i32 j = 0; j < 4; j++) st4(nO[k + j] + i, v[j]); }
    st4(r->lp + k, z); }
  for (i32 i = 0; i < n; i += 4) { f4 h[8]; for (i32 k = 0; k < 8; k++) h[k] = ld4(nO[k] + i); const f4 v = ld4(x + i) * f4s(0.5f);
    st4(nT[0] + i, (h[0] - h[2] + h[4] - h[6]) * f4s(0.5f)); st4(nT[1] + i, (h[1] - h[3] + h[5] - h[7]) * f4s(0.5f));
    for (i32 s = 1; s < 8; s <<= 1) for (i32 a = 0; a < 8; a += s << 1) for (i32 b = a; b < a + s; b++) { const f4 u = h[b], t = h[b + s]; h[b] = u + t; h[b + s] = u - t; }
    for (i32 k = 0; k < 8; k++) st4(nO[k] + i, h[k] * f4s(0.35355339f * r->g[k]) + ((k & 1) ? -v : v)); }
  for (i32 k = 0; k < 8; k++) ringPut(r->line[k], RLEN - 1, w, nO[k], n);
  r->w = (w + (u32)n) & (RLEN - 1); wetMix(L, R, nT[0], nT[1], n, width, mix, nrm);
}
// Band: duck only the lows (or only the highs), split at Split by a 24 dB crossover whose two halves add back up flat
static inline float duckSvf(float x, float* q, float a1, float a2, float a3, i32 hp) { const float v3 = x - q[1], v1 = a1 * q[0] + a2 * v3, v2 = q[1] + a2 * q[0] + a3 * v3; q[0] = 2.f * v1 - q[0]; q[1] = 2.f * v2 - q[1]; return hp ? x - 1.41421356f * v1 - v2 : v2; }
static inline float duckBand(float x, float* z, float a1, float a2, float a3, i32 band, float g) {
  const float lo = duckSvf(duckSvf(x, z, a1, a2, a3, 0), z + 2, a1, a2, a3, 0), hi = duckSvf(duckSvf(x, z + 4, a1, a2, a3, 1), z + 6, a1, a2, a3, 1);
  return band == 1 ? lo * g + hi : lo + hi * g; }
static NOINL void fx_duck(Fx* f, float* L, float* R, i32 n, const float* kL, const float* kR) {
  DuckSt* d = (DuckSt*)f->st; float* s = f->s;
  const i32 band = disc(s[8], 3); const float bg = ftan(3.14159265f * expmap(s[9], 40.f, 2000.f) / SR), ba1 = 1.f / (1.f + bg * (bg + 1.41421356f)), ba2 = bg * ba1, ba3 = bg * ba2;
#define DUCK_APPLY(i, g) do { if (!band) { L[i] *= g; R[i] *= g; } else { L[i] = duckBand(L[i], d->z[0], ba1, ba2, ba3, band, g); R[i] = duckBand(R[i], d->z[1], ba1, ba2, ba3, band, g); } } while (0)
  i32 audio = disc(s[0], 2); float floor = db2lin(-linmap(s[1], 0, 60)), atkN = linmap(s[2], 0, 50) * 0.001f * SR;
  float holdN = linmap(s[3], 0, 500) * 0.001f * SR, relN = expmap(s[4], 10, 1000) * 0.001f * SR, curve = linmap(s[5], -1, 1) * 0.97f, thr = linmap(s[7], -60, 0);
  if (audio) {
    if (!kL) { d->npend = 0; return; }   // audio mode needs a source; with none chosen the ducker passes audio through
    float aA = fexp(-1.f / (maxf(atkN, 1.f))), aR = fexp(-1.f / relN);
    for (i32 i = 0; i < n; i++) {
      float x = maxf(fabsf_(kL ? kL[i] : L[i]), fabsf_(kR ? kR[i] : R[i]));
      d->lvl = x > d->lvl ? x + (d->lvl - x) * aA : x + (d->lvl - x) * aR;
      d->env = clampf((lin2db(d->lvl + 1e-9f) - thr) / 6.f, 0.f, 1.f);
      float g = 1.f - (1.f - floor) * d->env; DUCK_APPLY(i, g);
    }
    d->npend = 0; f->vis[0] = lin2db(1.f - (1.f - floor) * d->env + 1e-6f);
    return;
  }
  for (i32 i = 0; i < n; i++) {
    for (i32 p = 0; p < d->npend; p++) if (d->pend[p] == i) { d->stage = 1; d->t = 0; d->from = d->env; }
    if (d->stage == 1) { if (atkN < 1.f) { d->env = 1.f; d->stage = 2; d->t = 0; } else { d->env = d->from + (1.f - d->from) * (d->t / atkN); if (++d->t >= atkN) { d->stage = 2; d->t = 0; } } }
    else if (d->stage == 2) { d->env = 1.f; if (++d->t >= holdN) { d->stage = 3; d->t = 0; } }
    else if (d->stage == 3) { d->env = 1.f - curve_frac(d->t / relN, curve); if (++d->t >= relN) { d->stage = 0; d->env = 0.f; } }
    float g = 1.f - (1.f - floor) * d->env; DUCK_APPLY(i, g);
  }
  d->npend = 0; f->vis[0] = lin2db(1.f - (1.f - floor) * d->env + 1e-6f);
#undef DUCK_APPLY
}
// Chorus: two modulated short delays, right channel LFO a quarter cycle behind for width
static NOINL void fx_chorus(Fx* f, float* L, float* R, i32 n) {
  ChorusSt* c = (ChorusSt*)f->st; float* s = f->s;
  float rate = expmap(s[0], 0.05f, 6.f), depth = s[1] * 0.006f * SR, base = linmap(s[2], 0.001f, 0.025f) * SR, fb = linmap(s[3], 0, 0.7f), mix = s[4];
  float inc = rate / SR, nrm = epMix(mix);   // the delayed copy is uncorrelated on average: an equal-power blend keeps the level
  phaseRun(&c->ph, inc, dtL, n); const f4 tau = f4s(6.28318531f), h = f4s(0.5f), b = f4s(base), D = f4s(depth);
  for (i32 i = 0; i < n; i += 4) { const f4 p = tau * ld4(dtL + i); st4(dtL + i, b + D * (h + h * fsin4(p))); st4(dtR + i, b + D * (h + h * fsin4(p + f4s(1.57079633f)))); }
  const f4 k = f4s(fb), m = f4s(mix), g = f4s(nrm);
  echoRun(c->bL, c->bR, CLEN - 1, c->w, dtL, dtR, n, [&](i32 i0, i32 q) { for (i32 i = i0; i < i0 + q; i += 4) { const f4 x = ld4(L + i), y = ld4(R + i), a = ld4(nT[0] + i), b = ld4(nT[1] + i); st4(nE[0] + i, x + a * k); st4(nE[1] + i, y + b * k); st4n(L + i, (x + (a - x) * m) * g, i0 + q - i); st4n(R + i, (y + (b - y) * m) * g, i0 + q - i); } });
  c->w = (c->w + (u32)n) & (CLEN - 1);
}
// Clipper: drive into a ceiling, from hard to soft knee; transparent below the knee
static NOINL void fx_clip(Fx* f, float* L, float* R, i32 n) {
  float* s = f->s; float dg = db2lin(linmap(s[0], 0, 24)), ceil = db2lin(linmap(s[1], -24, 0)), soft = s[2], mix = s[3], ic = 1.f / ceil, pin = 0.f, pout = 0.f;
  { const f4 a = f4s(dg), b = f4s(ic), so = f4s(soft), ce = f4s(ceil), m = f4s(mix); f4 top = f4s(0.f);
    for (i32 c = 0; c < 2; c++) { float* x = c ? R : L; for (i32 i = 0; i < n; i += 4) { const f4 d = ld4(x + i), v = d * a * b, h = clampf(v, -1.f, 1.f), y = soft > 0.001f ? h + (ftanh4(v) - h) * so : h; st4n(x + i, d + (y * ce - d) * m, n - i); if (i + 4 <= n) top = max4(abs4(v), top); else for (i32 k = i; k < n; k++) pin = maxf(pin, fabsf_(v[k - i])); } }
    pin = maxf(pin, maxf(maxf(top[0], top[1]), maxf(top[2], top[3]))); const float h = minf(pin, 1.f); pout = soft > 0.001f ? h + (ftanh(pin) - h) * soft : h; }
  f->vis[0] = pin > 1e-6f ? lin2db(pout / pin) : 0.f;   // how much the loudest moment was clipped
}
// Bitcrusher: sample-rate reduction by hold, then bit-depth quantization
static NOINL void fx_crush(Fx* f, float* L, float* R, i32 n) {
  CrushSt* c = (CrushSt*)f->st; float* s = f->s;
  float bits = linmap(s[0], 16, 2), steps = fexp(bits * 0.693147181f) * 0.5f, hold = expmap(s[1], 1, 50), mix = s[2];
  if (hold <= 1.f) {   // every sample on its own
    const f4 st = f4s(steps), is = f4s(1.f / steps), m = f4s(mix), half = f4s(0.5f); for (i32 c2 = 0; c2 < 2; c2++) { float *x = c2 ? R : L, last = 0.f; for (i32 i = 0; i < n; i += 4) { const f4 d = ld4(x + i), h = floor4(d * st + half) * is; last = h[(n - 1) & 3]; st4n(x + i, d + (h - d) * m, n - i); } (c2 ? c->hR : c->hL) = last; }
    return; }
  f2 h = { c->hL, c->hR }; float cnt = c->cnt; const f2 st = f2s(steps), is = f2s(1.f / steps), m = f2s(mix), half = f2s(0.5f);
  for (i32 i = 0; i < n; i++) { const f2 x = { L[i], R[i] }; cnt += 1.f; if (cnt >= hold) { cnt -= hold; h = __builtin_elementwise_floor(x * st + half) * is; } const f2 o = x + (h - x) * m; L[i] = o[0]; R[i] = o[1]; }
  c->hL = h[0]; c->hR = h[1]; c->cnt = cnt;
}
// Transient shaper: compares a fast and a slow envelope; boosts or cuts attacks and tails independently
static NOINL void fx_trans(Fx* f, float* L, float* R, i32 n) {
  TransSt* t = (TransSt*)f->st; float* s = f->s; float atk = linmap(s[0], -1, 1), sus = linmap(s[1], -1, 1), og = db2lin(linmap(s[2], -12, 12));
  const float fA = fexp(-1.f / (0.0005f * SR)), fR = fexp(-1.f / (0.02f * SR)), sA = fexp(-1.f / (0.02f * SR)), sR = fexp(-1.f / (0.25f * SR));
  float *a = lvBuf, *b = lvL; for (i32 i = 0; i < n; i += 4) st4(a + i, max4(abs4(ld4(L + i)), abs4(ld4(R + i))));
  { float q = t->fast, w = t->slow; for (i32 i = 0; i < n; i++) { const float x = a[i]; q = x + (q - x) * (x > q ? fA : fR); w = x + (w - x) * (x > w ? sA : sR); a[i] = q; b[i] = w; } t->fast = q; t->slow = w; }
  const f4 e = f4s(1e-6f), up = f4s(atk), dn = f4s(sus), h = f4s(1.5f), zz = f4s(0.f);
  for (i32 i = 0; i < n; i += 4) { const f4 d = lin2db4(ld4(a + i) + e) - lin2db4(ld4(b + i) + e), gdb = clampf(d > zz ? up * d * h : dn * (-d) * h, -24.f, 18.f); st4(b + i, gdb); st4(a + i, db2lin4(gdb) * f4s(og)); }
  mulG(L, a, n); mulG(R, a, n); f->vis[0] = b[n - 1];
}
template <i32 N> static NOINL void allPasses(PhaserSt* p, float* L, float* R, i32 n, f2 a, float fb, float dry, float wet) {   // both sides at once
  f2 z[N], back = ld2(p->fb); for (i32 k = 0; k < N; k++) z[k] = (f2){ p->z[0][k], p->z[1][k] };
  for (i32 i = 0; i < n; i++) { const f2 x = { L[i], R[i] }; f2 v = x + back * f2s(fb); for (i32 k = 0; k < N; k++) { const f2 y = a * v + z[k]; z[k] = v - a * y; v = y; } back = v; const f2 o = x * f2s(dry) + v * f2s(wet); L[i] = o[0]; R[i] = o[1]; }
  st2(p->fb, back); for (i32 k = 0; k < N; k++) { p->z[0][k] = z[k][0]; p->z[1][k] = z[k][1]; } }
// Phaser: six first-order allpasses swept by an LFO, with feedback
static NOINL void fx_phaser(Fx* f, float* L, float* R, i32 n) {
  PhaserSt* p = (PhaserSt*)f->st; float* s = f->s;
  float rate = expmap(s[0], 0.03f, 5.f), depth = s[1], fb = linmap(s[2], 0, 0.85f), mix = s[3], center = expmap(s[4], 200, 4000);
  p->ph += rate * n / SR; if (p->ph >= 1.f) p->ph -= floorf_(p->ph);
  f2 a; for (i32 c = 0; c < 2; c++) { const float lfo = fsin(6.28318531f * (p->ph + (c ? 0.25f : 0.f))), fc = clampf(center * fexp(lfo * depth * 1.6f), 40.f, 0.4f * SR), tn = ftan(3.14159265f * fc / SR); a[c] = (tn - 1.f) / (tn + 1.f); }
  allPasses<6>(p, L, R, n, a, fb, 1.f - mix * 0.5f, mix * 0.5f);   // half the way through, half round it: that makes the notches
}
static NOINL void fx_util(Fx* f, float* L, float* R, i32 n) {
  float* s = f->s; float g = db2lin(linmap(s[0], -24, 24)), w = linmap(s[1], 0, 2), p = linmap(s[2], -1, 1);
  float gl = g * (p > 0 ? 1.f - p : 1.f), gr = g * (p < 0 ? 1.f + p : 1.f);
  for (i32 i = 0; i < n; i++) { float m = (L[i] + R[i]) * 0.5f, sd = (L[i] - R[i]) * 0.5f * w; L[i] = (m + sd) * gl; R[i] = (m - sd) * gr; }
}
static double gBeat = 0.0; static i32 gPlay = 0;   // song position in beats and whether the transport runs (tf_set_pos, in fx_new.inc)
// noise an effect makes by itself (tape hiss, record crackle) plays while the song does or while sound comes in, and fades out
// 1.5 s after both stop: a stopped project is silent, and the channel can go to sleep
static float noiseGate(float* g, const float* L, const float* R, i32 n) {
  float pk = 0; for (i32 i = 0; i < n; i++) pk = maxf(pk, maxf(fabsf_(L[i]), fabsf_(R[i])));
  const float want = (gPlay || pk > 1e-5f) ? 1.f : 0.f, a = want > *g ? 1.f - fexp(-(float)n / (0.01f * SR)) : 1.f - fexp(-(float)n / (0.5f * SR));
  *g += (want - *g) * a; if (*g < 1e-4f) *g = 0.f; return *g;
}
static float dryL[MAXN], dryR[MAXN];   // the untouched sound an effect's Mix blends back in (see genMix)
#include "fx_modes.inc"
#include "fx_new.inc"
#include "fx_more.inc"
#include "fx_more2.inc"
#include "read.inc"
#include "synth.inc"
/* ================= the console: channel EQ and character =================
   Clean (a large-format British desk, the E/G channel): high-pass 16–350 Hz at 18 dB/oct and low-pass 3–22 kHz at 12 dB/oct (each off at its end),
   HF shelf 1.5–16 kHz and LF shelf 30–450 Hz (either a bell), HMF 600 Hz–7 kHz and LMF 200 Hz–2.5 kHz bells with Q 0.1–3.5. Shelves ±15 dB;
   the mids reach further as they narrow (±15 dB at Q 0.1 up to ±18, or ±20 on Modern, at Q 3.5), as on the desk.
   Classic: bells of constant width, gentle first-order (6 dB an octave) shelves. Modern: the bells narrow as they're pushed (proportional Q) and
   the shelves are second-order with the small dip and bump either side of the turnover (about 1.3 dB at full boost).
   The upper bands are "matched" filters: their curves keep the analogue shape right up to 20 kHz instead of squashing towards the top.
   Params: 0 HPF, 1 LPF, 2–4 HF gain/freq/bell, 5–7 HMF gain/freq/Q, 8–10 LMF gain/freq/Q, 11–13 LF gain/freq/bell, 14 curve. A flat band costs nothing. */
struct CeqSt { BQ2 q[6]; i32 on[6]; float hx[2], hy[2], ha; i32 h1; float lz[3][2], lx, lg, ln[2], ld[3]; };   // l…: the second Warm's low band (desk.inc)
static inline float ceqQ(float v) { return expmap(v, 0.1f, 3.5f); }
static inline float ceqMidMax(float v, i32 modern) { return 15.f + (modern ? 5.f : 3.f) * v; }   // v: the Q control, 0..1
static void ceqCoef(Fx* f, CeqSt* e) {
  const float* s = f->s; const i32 modern = s[14] >= 0.5f;
  for (i32 b = 0; b < 6; b++) e->on[b] = 0;
  e->h1 = s[0] > 0.001f; if (e->h1) { const float fc = expmap(s[0], 16.f, 350.f); bq2Set(&e->q[0], BQ_HP, fc, 1.f, 0); e->on[0] = 1; e->ha = fexp(-6.28318531f * fc / SR); }
  if (s[1] < 0.999f) { const double fc = expmap(s[1], 3000.f, 22000.f); bqFrom(&e->q[1], m2fit(fc, 0.7071, 5, fc, 0.7071, 0, fc)); e->on[1] = 1; }   // matched: the slope stays 12 dB an octave to the top
  const float gh = linmap(s[2], -15, 15), gb = linmap(s[11], -15, 15), mm = ceqMidMax(s[7], modern), ml = ceqMidMax(s[10], modern);
  const float gm = (s[5] * 2.f - 1.f) * mm, gl = (s[8] * 2.f - 1.f) * ml;
  const float qm = ceqQ(s[7]) * (modern ? 0.6f + 1.2f * fabsf_(gm) / mm : 1.f), ql = ceqQ(s[10]) * (modern ? 0.6f + 1.2f * fabsf_(gl) / ml : 1.f);
  if (fabsf_(gh) > 0.05f) { const double fr = expmap(s[3], 1500.f, 16000.f); bqFrom(&e->q[2], s[4] >= 0.5f ? mPeak(fr, modern ? 0.5 + fabsf_(gh) / 15.0 : 0.9, gh) : mShelf(1, modern, fr, 1.1, gh)); e->on[2] = 1; }
  if (fabsf_(gm) > 0.05f) { bqFrom(&e->q[3], mPeak(expmap(s[6], 600.f, 7000.f), qm, gm)); e->on[3] = 1; }
  if (fabsf_(gl) > 0.05f) { bq2Set(&e->q[4], BQ_PEAK, expmap(s[9], 200.f, 2500.f), ql, gl); e->on[4] = 1; }
  if (fabsf_(gb) > 0.05f) { const double fr = expmap(s[12], 30.f, 450.f); if (s[13] >= 0.5f) bq2Set(&e->q[5], BQ_PEAK, (float)fr, modern ? 0.5f + fabsf_(gb) / 15.f : 0.9f, gb); else bqFrom(&e->q[5], mShelf(0, modern, fr, 1.1, gb)); e->on[5] = 1; }
}
/* Punchy's EQ (type 42): params 0 HF freq, 1 HF gain, 2 HF shape (peak/shelf), 3 MF freq, 4 MF gain, 5 LF freq, 6 LF gain, 7 LF shape, 8 filter.
   Gains in steps; the bells narrow as they're pushed (Q 0.4 + 0.12 per dB); the band-pass filter is 50 Hz to 15 kHz, 12 dB an octave each side. */
static const float PEQ_G[11] = { -12, -9, -6, -4, -2, 0, 2, 4, 6, 9, 12 };
static const float PEQ_F[3][5] = { { 5000, 7000, 10000, 12500, 15000 }, { 400, 800, 1500, 3000, 5000 }, { 50, 100, 200, 300, 400 } };
static void peqCoef(Fx* f, CeqSt* e) {
  const float* s = f->s; for (i32 b = 0; b < 6; b++) e->on[b] = 0; e->h1 = 0;
  const float gh = PEQ_G[disc(s[1], 11)], gm = PEQ_G[disc(s[4], 11)], gl = PEQ_G[disc(s[6], 11)];
  const double fh = PEQ_F[0][disc(s[0], 5)], fm = PEQ_F[1][disc(s[3], 5)], fl = PEQ_F[2][disc(s[5], 5)];
  if (s[8] >= 0.5f) { bq2Set(&e->q[0], BQ_HP, 50.f, 0.7071f, 0); e->on[0] = 1; bqFrom(&e->q[1], m2fit(15000, 0.7071, 5, 15000, 0.7071, 0, 15000)); e->on[1] = 1; }
  if (gh != 0.f) { bqFrom(&e->q[2], s[2] >= 0.5f ? mShelf(1, 1, fh, 0.7071, gh) : mPeak(fh, 0.4 + 0.12 * fabsf_(gh), gh)); e->on[2] = 1; }
  if (gm != 0.f) { bqFrom(&e->q[3], mPeak(fm, 0.4 + 0.12 * fabsf_(gm), gm)); e->on[3] = 1; }
  if (gl != 0.f) { if (s[7] >= 0.5f) bqFrom(&e->q[5], mShelf(0, 1, fl, 0.7071, gl)); else bq2Set(&e->q[5], BQ_PEAK, (float)fl, 0.4f + 0.12f * fabsf_(gl), gl); e->on[5] = 1; }
}
/* Warm's EQ (type 43): params 0 high-pass (off, 50, 80, 160, 300 Hz: 18 dB an octave), 1 LF freq (off, 35, 60, 110, 220 Hz), 2 LF gain ±16,
   3 mid freq (360 Hz–7.2 kHz), 4 mid gain ±18, 5 Hi-Q, 6 HF gain ±16 (a gentle shelf at 12 kHz). The low shelf has the bump and dip of its
   inductor design (a second-order shelf with Q 1). */
static const float WEQ_HP[5] = { 0, 50, 80, 160, 300 }, WEQ_LF[5] = { 0, 35, 60, 110, 220 }, WEQ_MID[6] = { 360, 700, 1600, 3200, 4800, 7200 };
static void weqCoef(Fx* f, CeqSt* e) {
  const float* s = f->s; for (i32 b = 0; b < 6; b++) e->on[b] = 0;
  const float hp = WEQ_HP[disc(s[0], 5)], lf = WEQ_LF[disc(s[1], 5)], gl = linmap(s[2], -16, 16), gm = linmap(s[4], -18, 18), gh = linmap(s[6], -16, 16);
  e->h1 = hp > 0; if (e->h1) { bq2Set(&e->q[0], BQ_HP, hp, 1.f, 0); e->on[0] = 1; e->ha = fexp(-6.28318531f * hp / SR); }
  if (lf > 0 && fabsf_(gl) > 0.05f) { bqFrom(&e->q[5], mShelf(0, 1, lf, 1.0, gl)); e->on[5] = 1; }
  if (fabsf_(gm) > 0.05f) { bqFrom(&e->q[3], mPeak(WEQ_MID[disc(s[3], 6)], s[5] >= 0.5f ? 2.0 : 0.7, gm)); e->on[3] = 1; }
  if (fabsf_(gh) > 0.05f) { bqFrom(&e->q[2], mShelf(1, 0, 12000, 1, gh)); e->on[2] = 1; }
}
static void weqLow(CeqSt* e, float* L, float* R, i32 n); static void ceqCoef2(Fx* f, CeqSt* e); static void peqCoef2(Fx* f, CeqSt* e); static void weqCoef2(Fx* f, CeqSt* e); static void keqCoef(Fx* f, CeqSt* e); static void ceqPairs(CeqSt* e, float* L, float* R, i32 n);   // the second version (desk.inc)
static void ceqFilt(CeqSt* e, float* L, float* R, i32 n) {   // the filters alone
  if (e->h1) { const f2 ha = f2s(e->ha); f2 hx = ld2(e->hx), hy = ld2(e->hy); for (i32 i = 0; i < n; i++) { const f2 x = { L[i], R[i] }; hy = ha * (hy + x - hx); hx = x; L[i] = hy[0]; R[i] = hy[1]; } st2(e->hx, hx); st2(e->hy, hy); }
  for (i32 b = 0; b < 2; b++) if (e->on[b]) bq2Run1(&e->q[b], L, R, n); }
static NOINL void fx_ceq(Fx* f, float* L, float* R, i32 n) {
  CeqSt* e = (CeqSt*)f->st; i32 dirty = 0;
  for (i32 i = 0; i < 15; i++) if (f->s[i] != f->last[i]) { dirty = 1; f->last[i] = f->s[i]; }
  if (dirty) { if (f->type == FX_KEQ) keqCoef(f, e); else if (f->gen >= 2) { if (f->type == FX_PEQ) peqCoef2(f, e); else if (f->type == FX_WEQ) weqCoef2(f, e); else ceqCoef2(f, e); } else if (f->type == FX_PEQ) peqCoef(f, e); else if (f->type == FX_WEQ) weqCoef(f, e); else ceqCoef(f, e); }
  if (f->gen >= 2 && f->type == FX_WEQ && e->lx != 0.f) weqLow(e, L, R, n);
  i32 any = e->h1; for (i32 b = 1; b < 6; b++) any |= e->on[b]; if (!any) return;
  if (f->gen >= 2 && f->type == FX_CEQ) { ceqFilt(e, L, R, n); ceqPairs(e, L, R, n); return; }
  for (i32 c = 0; c < 2; c++) { float* x = c ? R : L;
    for (i32 i = 0; i < n; i++) { float y = x[i];
      if (e->h1) { const float o = e->ha * (e->hy[c] + y - e->hx[c]); e->hx[c] = y; e->hy[c] = o; y = o; }   // the third pole of the high-pass
      for (i32 b = 0; b < 6; b++) if (e->on[b]) y = bq2(&e->q[b], c, y);
      x[i] = y; } }
}
// the console's character: the desk pushed, after what's published about driving its inputs hot (and the "4K" colour switch on the maker's
// small interfaces: a very gentle high shelf from about 1.5 kHz, +3 dB by 15 kHz, and saturation that grows with level). So: a first-order
// lift above about 6 kHz (about +2.5 dB at 12 kHz, +3 by 15), then a slightly lopsided soft curve, which rounds the peaks and adds mostly second harmonic
// (some third as it's turned up). Unity for small signals; a slow level match (RMS in against RMS out, within ±3 dB) makes up what the
// rounding takes (and takes back what the lift adds), so turning it up adds colour, not loudness. Off at 0.
static void consoleChar(Chan* C, float* L, float* R, i32 n) {
  C->cdrv += (C->drv - C->cdrv) * 0.2f; if (C->cdrv < 1e-4f) { C->cdrv = C->drv < 1e-4f ? 0.f : C->cdrv; if (C->cdrv == 0.f) { C->cmk = 1.f; C->cei = C->ceo = 0.f; return; } }
  const float d = C->cdrv, k = 1.f + (C->ckind == 1 ? 5.f : C->ckind == 2 ? 4.5f : 4.f) * d, b = (C->ckind == 1 ? 0.15f : C->ckind == 2 ? 0.5f : 0.35f) * d, z = fsat(b), g0 = (fsat(b + 1e-3f) - fsat(b - 1e-3f)) * 500.f, ig = 1.f / (k * g0);
  const float rdc = 1.f - 6.28318531f * 8.f / SR, ae = 1.f - fexp(-1.f / (0.3f * SR));   // DC from the lopsided curve removed below 8 Hz; level match over 0.3 s
  // the colour before the curve, by console: Clean lifts the top (from 6 kHz); Punchy pushes the upper mids (1.2–5 kHz); Warm adds body below
  // about 120 Hz and softens the very top (above 9 kHz)
  const i32 kd = C->ckind; const float fH = kd == 2 ? 9000.f : 6000.f, gH = kd == 0 ? 4.2f : kd == 2 ? -2.5f : 0.f, gL = kd == 2 ? 3.f : 0.f, gB = kd == 1 ? 3.5f : 0.f;
  const float ah = 1.f / (1.f + 6.28318531f * fH / SR), lift = db2lin(gH * d) - 1.f, aL = 1.f - fexp(-6.28318531f * 120.f / SR), body = db2lin(gL * d) - 1.f;
  const float ab = 1.f / (1.f + 6.28318531f * 1200.f / SR), aB2 = 1.f - fexp(-6.28318531f * 5000.f / SR), push = db2lin(gB * d) - 1.f;
  float ei = C->cei, eo = C->ceo, mk = C->cmk; Held<OvP> o = C->cos; f2 hx = ld2(C->chx), hy = ld2(C->chy), lp = ld2(C->clp), bx = ld2(C->cbx), by = ld2(C->cby), bl = ld2(C->cbl), dx = ld2(C->cdx), dy = ld2(C->cdy);
  const f4 K = f4s(k), B = f4s(b), Z = f4s(z), G = f4s(ig);
  for (i32 i = 0; i < n; i++) { const f2 x0 = { L[i], R[i] };
    hy = ah * (hy + x0 - hx); hx = x0; lp += aL * (x0 - lp); by = ab * (by + x0 - bx); bx = x0; bl += aB2 * (by - bl);
    const f2 x = x0 + lift * hy + body * lp + push * bl; f4 u[1]; opUp<2>(o, x, u); u[0] = (fsat(u[0] * K + B) - Z) * G - u[0];   // what the curve adds, at twice the rate; the sound itself isn't delayed
    const f2 s = opDown<2>(o, u), y = s - dx + rdc * dy; dx = s; dy = y; const f2 w = x + y * d, xx = x0 * x0, ww = w * w, out = w * mk;
    ei += (xx[0] - ei) * ae; ei += (xx[1] - ei) * ae; eo += (ww[0] - eo) * ae; eo += (ww[1] - eo) * ae; L[i] = out[0]; R[i] = out[1];
    if ((i & 31) == 31) { const float t = eo > 1e-9f ? sqrtf_(ei / eo) : 1.f; mk += ((t < 0.7079f ? 0.7079f : t > 1.4125f ? 1.4125f : t) - mk) * 0.05f; } }
  C->cos = o; st2(C->chx, hx); st2(C->chy, hy); st2(C->clp, lp); st2(C->cbx, bx); st2(C->cby, by); st2(C->cbl, bl); st2(C->cdx, dx); st2(C->cdy, dy);
  C->cei = ei + 1e-18f; C->ceo = eo + 1e-18f; C->cmk = mk;
}
/* The console's bus compressor (slot 9; its controls are the VCA compressor's: Threshold, Ratio 2/4/10, Attack 0.1–30 ms, Release 0.1–1.2 s or
   Auto, Makeup, Mix, Key HPF). Modelled on what's published about the classic desk's design:
   - it works mostly as a feedback compressor (the detector hears the compressed signal), which is much of its glue;
   - one detector for both sides, so the stereo image holds still;
   - the ratio switch moves the threshold a little, so changing ratio doesn't jump the level;
   - Auto release has two time constants (the circuit's 750k·0.47µF and 91k·6.8µF, about 0.35 s and 0.62 s): a short peak recovers on the
     fast one, sustained compression charges the slow one and lets go more gently. */
struct CbusSt { float fast, slow; SVF hp; };
static NOINL void fx_cbus(Fx* f, float* L, float* R, i32 n) {
  CbusSt* c = (CbusSt*)f->st; float* s = f->s;
  const float ratios[3] = { 2.f, 4.f, 10.f }, shift[3] = { 0.f, 1.f, 2.5f }, atks[6] = { 0.0001f, 0.0003f, 0.001f, 0.003f, 0.01f, 0.03f }, rels[4] = { 0.1f, 0.3f, 0.6f, 1.2f };
  const i32 ri = disc(s[1], 3), rl = disc(s[3], 5); const float thr = linmap(s[0], -40, 0) + shift[ri], t = 1.f / ratios[ri] - 1.f, fb = 0.7f, sl = t / (1.f + t * fb), knee = 4.f;
  const float mk = db2lin(linmap(s[4], 0, 20)), mix = s[5], aA = fexp(-1.f / (atks[disc(s[2], 6)] * SR));
  const float aR = fexp(-1.f / ((rl < 4 ? rels[rl] : 0.1f) * SR)), aSc = fexp(-1.f / (0.35f * SR)), aSr = fexp(-1.f / (0.62f * SR));
  i32 hpOn = s[6] > 0.001f; float a1 = 0, a2 = 0, a3 = 0, k = 0; if (hpOn) svf_coef(expmap(s[6], 20, 500), 0.7071f, &a1, &a2, &a3, &k);
  float fa = c->fast, sw = c->slow;
  for (i32 i = 0; i < n; i++) {
    float xl = L[i], xr = R[i];
    if (hpOn) { float lp, bp; svf_tick(&c->hp, 0, xl, a1, a2, a3, &lp, &bp); xl = xl - k * bp - lp; svf_tick(&c->hp, 1, xr, a1, a2, a3, &lp, &bp); xr = xr - k * bp - lp; }
    const float env = rl < 4 ? fa : minf(fa, sw), lev = lin2db(maxf(fabsf_(xl), fabsf_(xr)) + 1e-9f) + fb * env, o = lev - thr;   // the detector hears 70% of the gain change already made
    const float gr = 2.f * fabsf_(o) <= knee ? sl * (o + knee * 0.5f) * (o + knee * 0.5f) / (2.f * knee) : o > 0.f ? sl * o : 0.f;
    fa = gr < fa ? gr + (fa - gr) * aA : gr + (fa - gr) * aR;
    sw = gr < sw ? gr + (sw - gr) * aSc : gr + (sw - gr) * aSr;   // the slow branch charges only from sustained compression
    const float e2 = rl < 4 ? fa : minf(fa, sw), g = db2lin(e2) * mk, w = mix * g + (1.f - mix); L[i] *= w; R[i] *= w;
  }
  c->fast = fa; c->slow = sw; f->vis[0] = rl < 4 ? fa : minf(fa, sw);
}
/* Punchy's bus compressor (type 44), after the classic American stereo bus compressor: an RMS detector, stepped ratio (1.5 to ∞), attack
   (0.03–30 ms) and release (0.05–2 s); Knee soft, medium or hard; Thrust puts a low cut before the detector (Med: half of it, Loud: all),
   so the low end pushes it less and the mix keeps its punch; Old is feedback (the detector hears the output; its strongest ratio comes out
   near 8:1, as a feedback design's does), New feed-forward. Params 0 threshold, 1 ratio, 2 attack, 3 release, 4 knee, 5 thrust, 6 type, 7 makeup, 8 mix. */
struct PbusSt { float env, rms, lp[2]; f2 t[3]; };
static NOINL void fx_pbus(Fx* f, float* L, float* R, i32 n) {
  PbusSt* c = (PbusSt*)f->st; float* s = f->s;
  const float rt[7] = { 1.5f, 2, 3, 4, 6, 10, 1e9f }, at[7] = { 0.00003f, 0.0001f, 0.0003f, 0.001f, 0.003f, 0.01f, 0.03f }, rl[6] = { 0.05f, 0.1f, 0.2f, 0.5f, 1.f, 2.f }, kn[3] = { 10.f, 5.f, 0.5f };
  const i32 old = s[6] < 0.5f, th = disc(s[5], 3); const float thr = linmap(s[0], -30, 0), t = 1.f / rt[disc(s[1], 7)] - 1.f;
  const float r = rt[disc(s[1], 7)], sl = old ? (1.f - r < -7.f ? -7.f : 1.f - r) : t, knee = kn[disc(s[4], 3)];   // feedback: the detector hears the output, so its slope is (1 - ratio)
  const float aA = fexp(-1.f / (maxf(at[disc(s[2], 7)], old ? 0.0001f : 0.f) * SR)), aR = fexp(-1.f / (rl[disc(s[3], 6)] * SR)), aRms = fexp(-1.f / (0.004f * SR)), aLp = 1.f - fexp(-6.28318531f * 200.f / SR);
  const float tw = th == 0 ? 0.f : th == 1 ? 0.5f : 1.f, mk = db2lin(linmap(s[7], 0, 20)), mix = s[8];
  float env = c->env, ms = c->rms;
  // Thrust, second version: the detector's weighing as it's published. Loud tilts it all the way across, 10 dB a decade (15 dB down at 20 Hz, 15 up at 20 kHz); Med takes 4 dB off the bottom and adds 4 at the top
  const i32 v2 = f->gen >= 2, nt = !v2 || !th ? 0 : th == 2 ? 3 : 2; const float tz[3] = { th == 2 ? 35.6f : 60.f, th == 2 ? 356.f : 4000.f, 3557.f }, tr = th == 2 ? 3.16227766f : 1.58489319f, tg = th == 2 ? 0.177827941f : 0.630957344f, ny = 0.5f * SR; f2 t0[3], t1[3], ta[3];
  for (i32 j = 0; j < nt; j++) { const float u = ny / tz[j], v = u / tr, a = fexp(-6.28318531f * minf(tz[j] * tr, 0.49f * SR) / SR), h0 = 1.f - a, hn = sqrtf_((1.f + u * u) / (1.f + v * v)) * (1.f + a); ta[j] = f2s(a); t0[j] = f2s(0.5f * (h0 + hn)); t1[j] = f2s(0.5f * (h0 - hn)); }   // each step of the tilt: right at the bottom and at the very top
  for (i32 i = 0; i < n; i++) {
    const float g0 = db2lin(env); float xl = old ? L[i] * g0 : L[i], xr = old ? R[i] * g0 : R[i];
    if (nt) { f2 x = { xl * tg, xr * tg }; for (i32 j = 0; j < nt; j++) { const f2 y = t0[j] * x + c->t[j]; c->t[j] = t1[j] * x + ta[j] * y; x = y; } xl = x[0]; xr = x[1]; }
    else if (!v2) { c->lp[0] += aLp * (xl - c->lp[0]); c->lp[1] += aLp * (xr - c->lp[1]); xl -= tw * c->lp[0]; xr -= tw * c->lp[1]; }   // Thrust
    ms = (xl * xl + xr * xr) * 0.5f + (ms - (xl * xl + xr * xr) * 0.5f) * aRms;
    const float lev = lin2db(sqrtf_(ms) * 1.4142f + 1e-9f), o = lev - thr;
    const float gr = 2.f * fabsf_(o) <= knee ? sl * (o + knee * 0.5f) * (o + knee * 0.5f) / (2.f * knee) : o > 0.f ? sl * o : 0.f;
    env = gr < env ? gr + (env - gr) * aA : gr + (env - gr) * aR;
    const float g = db2lin(env) * mk, w = mix * g + (1.f - mix); L[i] *= w; R[i] *= w;
  }
  c->env = env; c->rms = ms + 1e-18f; f->vis[0] = env;
}
/* Warm's bus compressor (type 45), after the classic British stereo compressor/limiter: a gentle knee (the ratio is only fully there 5 dB
   past the threshold), ratio 1.5–6, attack fast (about 3 ms) or slow (6 ms, and less moved by the lows); recovery 0.1–1.5 s or Auto: A1 (fast
   100 ms, slow 2 s) and A2 (50 ms, 5 s), fast for peaks and slow for sustained levels; a limiter beside it (attack 2 or 4 ms, near-flat above
   its level). Params 0 threshold, 1 ratio, 2 attack, 3 recovery, 4 gain, 5 limit on, 6 limit level, 7 limit attack, 8 limit recovery, 9 mix. */
struct WbusSt { float fa, sw, lf, lsw, lp[2]; };
static NOINL void fx_wbus(Fx* f, float* L, float* R, i32 n) {
  WbusSt* c = (WbusSt*)f->st; float* s = f->s;
  const float rt[5] = { 1.5f, 2, 3, 4, 6 }, rc[4] = { 0.1f, 0.4f, 0.8f, 1.5f }, lrc[4] = { 0.05f, 0.1f, 0.2f, 0.8f };
  const i32 ri = disc(s[3], 6), li = disc(s[8], 6), slow = s[2] >= 0.5f, lim = s[5] >= 0.5f;
  // the second version's numbers are the original's own test figures: 10 dB more in gives 6.5, 5, 3.5, 2.5 or 1.5 dB more out; attack 2 or 4 ms; the Autos 0.8 and 1.5 s (the limiter's 1.5 and 3 s)
  static const float SL2[5] = { -0.35f, -0.5f, -0.65f, -0.75f, -0.85f }; const i32 v2 = f->gen >= 2;
  const float thr = linmap(s[0], -30, 0), sl = v2 ? SL2[disc(s[1], 5)] : 1.f / rt[disc(s[1], 5)] - 1.f, lthr = linmap(s[6], -12, 0), mk = db2lin(linmap(s[4], 0, 20)), mix = s[9];
  const float aA = fexp(-1.f / ((v2 ? (slow ? 0.004f : 0.002f) : slow ? 0.006f : 0.003f) * SR)), aLA = fexp(-1.f / ((s[7] >= 0.5f ? 0.004f : 0.002f) * SR)), aHp = 1.f - fexp(-6.28318531f * 100.f / SR);
  // recovery: one time constant, or Auto's two (the slow branch charges only while compression is held)
  const float fR = ri < 4 ? rc[ri] : ri == 4 ? 0.1f : 0.05f, sR = v2 ? (ri == 4 ? 0.8f : 1.5f) : ri == 4 ? 2.f : 5.f, lfR = li < 4 ? lrc[li] : li == 4 ? 0.1f : 0.05f, lsR = v2 ? (li == 4 ? 1.5f : 3.f) : li == 4 ? 2.f : 5.f;
  const float aR = fexp(-1.f / (fR * SR)), aSr = fexp(-1.f / (sR * SR)), aSc = fexp(-1.f / (0.5f * SR)), aLR = fexp(-1.f / (lfR * SR)), aLSr = fexp(-1.f / (lsR * SR));
  float fa = c->fa, sw = c->sw, lf = c->lf, lsw = c->lsw;
  for (i32 i = 0; i < n; i++) {
    float xl = L[i], xr = R[i];
    if (slow) { c->lp[0] += aHp * (xl - c->lp[0]); c->lp[1] += aHp * (xr - c->lp[1]); xl -= 0.7f * c->lp[0]; xr -= 0.7f * c->lp[1]; }
    const float lev = lin2db(maxf(fabsf_(xl), fabsf_(xr)) + 1e-9f), o = lev - thr, kn = 10.f;
    const float gr = 2.f * fabsf_(o) <= kn ? sl * (o + kn * 0.5f) * (o + kn * 0.5f) / (2.f * kn) : o > 0.f ? sl * o : 0.f;
    fa = gr < fa ? gr + (fa - gr) * aA : gr + (fa - gr) * aR;
    if (ri >= 4) { sw = gr < sw ? gr + (sw - gr) * aSc : gr + (sw - gr) * aSr; }
    const float cg = ri >= 4 ? minf(fa, sw) : fa;
    float lg = 0.f;
    if (lim) { const float lv = lin2db(maxf(fabsf_(L[i]), fabsf_(R[i])) + 1e-9f) + cg - lthr, lr = lv > 0.f ? -0.97f * lv : 0.f;   // near-flat above its level
      lf = lr < lf ? lr + (lf - lr) * aLA : lr + (lf - lr) * aLR; if (li >= 4) lsw = lr < lsw ? lr + (lsw - lr) * aSc : lr + (lsw - lr) * aLSr; lg = li >= 4 ? minf(lf, lsw) : lf; }
    const float g = db2lin(cg + lg) * mk;
    if (v2) { const float k3 = minf(0.07f, -0.005f * (cg + lg)), a = clampf(L[i], -1.f, 1.f), b = clampf(R[i], -1.f, 1.f); L[i] += mix * ((L[i] - k3 * a * a * a) * g - L[i]); R[i] += mix * ((R[i] - k3 * b * b * b) * g - R[i]); }   // the diode bridge: third harmonic that comes with the work, 0.2% for a loud sound turned down 6 dB, 0.7% held down hard
    else { const float w = mix * g + (1.f - mix); L[i] *= w; R[i] *= w; }
    f->vis[0] = cg + lg;
  }
  c->fa = fa; c->sw = sw; c->lf = lf; c->lsw = lsw;
}
#include "desk.inc"
static u32 fxStateBytes(i32 t, i32 m, i32 gen) {
  if (t == FX_REVERB && gen >= 2) return m == 2 ? sizeof(Plate2St) : fdnBytes(m, gen);
  if (m == 0 && t < FX_LIMIT) return fxStateBytes0(t);
  switch (t) {
    case FX_EQ: return sizeof(EQ2St); case FX_COMP: return sizeof(Comp2St); case FX_FILTER: return sizeof(Filt2St); case FX_SAT: return sizeof(Sat2St);
    case FX_DELAY: return sizeof(Delay2St); case FX_REVERB: return m == 2 ? sizeof(PlateSt) : fdnBytes(m, 0); case FX_CHORUS: return sizeof(Chorus2St);
    case FX_CLIP: return sizeof(Clip2St); case FX_CRUSH: return sizeof(Crush2St); case FX_PHASER: return sizeof(PhaserSt);
    case FX_LIMIT: return sizeof(LimSt); case FX_MBAND: return sizeof(MbSt); case FX_TAPE: return sizeof(TapeSt); case FX_GATE: return sizeof(GateSt); case FX_DISP: return sizeof(DispSt);
    case FX_APAN: return sizeof(APSt); case FX_LFOT: return sizeof(LTSt); case FX_VINYL: return sizeof(VinSt); case FX_STEP: return sizeof(StepSt); case FX_GRIN: return sizeof(GrinSt);
    case FX_DIST: return sizeof(DistSt); case FX_INFL: return sizeof(InflSt); case FX_RESO: return sizeof(ResoSt); case FX_CEQ: return sizeof(CeqSt); case FX_CBUS: return gen >= 2 ? sizeof(Cbus2St) : sizeof(CbusSt); case FX_KBUS: return sizeof(KbusSt); case FX_PEQ: case FX_WEQ: case FX_KEQ: return sizeof(CeqSt); case FX_PBUS: return sizeof(PbusSt); case FX_WBUS: return sizeof(WbusSt);
    case FX_PITCH: return sizeof(PitchSt); case FX_FSHIFT: return sizeof(FSh2St); case FX_RING: return sizeof(RingSt); case FX_IMAGER: return sizeof(ImgSt); case FX_DEESS: return sizeof(DeesSt); case FX_MBD: return sizeof(MbdSt); case FX_AIR: return sizeof(AirSt); case FX_TAME: return sizeof(TameSt); case FX_HYPER: return sizeof(HyperSt);
    default: return fxStateBytes0(t);
  }
}
/* the dry/wet Mix that effects without their own get as their last control (js/model.js GEN_MIX): which control it is, or -1.
   None of these effects delays the sound, so the dry part needs no delay to line up. */
static i32 genMix(i32 type, i32 mode) {
  switch (type) { case FX_EQ: return mode == 0 || mode == 1 ? 10 : mode == 2 ? 11 : 12; case FX_DUCK: return 10; case FX_TRANS: return 3; case FX_GATE: return 6;
    case FX_APAN: return 6; case FX_LFOT: return 8; case FX_INFL: return 6; case FX_IMAGER: return 9; case FX_DEESS: return 5; default: return -1; } }
EX i32 tf_fx_genmix(i32 type, i32 mode) { return genMix(type, mode); }
static void fx_once(Fx* f, float* L, float* R, i32 n, const float* kL, const float* kR) {
  const i32 m = f->mode, gm = genMix(f->type, m); float m0 = 1.f, m1 = 1.f;
  if (gm >= 0) { m1 = f->s[gm]; m0 = f->fresh2 ? m1 : f->mixS; f->mixS = m1; f->fresh2 = 0; if (m0 < 0.9999f || m1 < 0.9999f) { cpy(dryL, L, n); cpy(dryR, R, n); } }
  switch (f->type) {
    case FX_EQ: if (m) fx_eq2(f, L, R, n); else fx_eq(f, L, R, n); break;
    case FX_COMP: if (m == 1) fx_opto(f, L, R, n); else if (m == 2) fx_fet(f, L, R, n); else if (m == 3) fx_vca(f, L, R, n, kL, kR); else fx_comp(f, L, R, n, kL, kR); break;
    case FX_FILTER: if (m) fx_filt2(f, L, R, n); else fx_filter(f, L, R, n); break;
    case FX_SAT: if (m) fx_sat2(f, L, R, n); else fx_sat(f, L, R, n); break;
    case FX_DELAY: if (m) fx_delay2(f, L, R, n); else fx_delay(f, L, R, n); break;
    case FX_REVERB: if (m == 2) fx_plate(f, L, R, n); else if (f->gen >= 2) fx_verb(f, L, R, n); else if (m) fx_fdn(f, L, R, n); else fx_reverb(f, L, R, n); break;
    case FX_DUCK: fx_duck(f, L, R, n, kL, kR); break;
    case FX_UTIL: fx_util(f, L, R, n); fx_util2(f, L, R, n); break;
    case FX_CHORUS: if (m) fx_chorus2(f, L, R, n); else fx_chorus(f, L, R, n); break;
    case FX_CLIP: if (m) fx_clip2(f, L, R, n); else fx_clip(f, L, R, n); break;
    case FX_CRUSH: if (m) fx_crush2(f, L, R, n); else fx_crush(f, L, R, n); break;
    case FX_TRANS: fx_trans(f, L, R, n); break;
    case FX_PHASER: if (m) fx_phase90(f, L, R, n); else fx_phaser(f, L, R, n); break;
    case FX_LIMIT: fx_limit(f, L, R, n); break; case FX_MBAND: fx_mband(f, L, R, n); break; case FX_TAPE: fx_tape(f, L, R, n); break;
    case FX_GATE: fx_gate(f, L, R, n, kL, kR); break; case FX_DISP: fx_disp(f, L, R, n); break;
    case FX_APAN: fx_autopan(f, L, R, n); break; case FX_LFOT: fx_lfotool(f, L, R, n); break; case FX_VINYL: fx_vinyl(f, L, R, n); break; case FX_STEP: fx_step(f, L, R, n); break; case FX_GRIN: fx_grin(f, L, R, n); break;
    case FX_DIST: fx_dist(f, L, R, n); break; case FX_INFL: fx_inflate(f, L, R, n); break; case FX_RESO: fx_reso(f, L, R, n); break;
    case FX_PITCH: fx_pitch(f, L, R, n); break; case FX_FSHIFT: fx_fshift(f, L, R, n); break; case FX_RING: fx_ring(f, L, R, n); break; case FX_IMAGER: fx_imager(f, L, R, n); break; case FX_DEESS: fx_deess(f, L, R, n); break; case FX_MBD: fx_mbd(f, L, R, n); break; case FX_AIR: fx_air(f, L, R, n); break; case FX_TAME: fx_tame(f, L, R, n); break; case FX_HYPER: fx_hyper(f, L, R, n); break; case FX_CBUS: if (f->gen >= 2) fx_cbus2(f, L, R, n); else fx_cbus(f, L, R, n); break; case FX_KBUS: fx_kbus(f, L, R, n); break; case FX_PBUS: fx_pbus(f, L, R, n); break; case FX_WBUS: fx_wbus(f, L, R, n); break; case FX_PEQ: case FX_WEQ: case FX_KEQ: case FX_CEQ: fx_ceq(f, L, R, n); break;
  }
  if (gm >= 0 && (m0 < 0.9999f || m1 < 0.9999f)) { const float d = (m1 - m0) / n; float w = m0;   // dry/wet, eased across the block
    if (d == 0.f) for (i32 i = 0; i < n; i += 4) { const f4 a = ld4(dryL + i), b = ld4(dryR + i); st4n(L + i, a + (ld4(L + i) - a) * w, n - i); st4n(R + i, b + (ld4(R + i) - b) * w, n - i); }
    else for (i32 i = 0; i < n; i++) { w += d; L[i] = dryL[i] + (L[i] - dryL[i]) * w; R[i] = dryR[i] + (R[i] - dryR[i]) * w; } }
}
static NOINL void fx_run(i32 c, Fx* f, float* L, float* R, i32 n) {
  if (!f->st) return;
  const u64 dm = discMask(f->type, f->mode); float tgt[NPARAM]; cpy(tgt, f->p, NPARAM);
  { const i32 slot = (i32)(f - chs[c].fx); if (slot >= 0 && slot < NSLOT) synFxMod(c, slot, tgt); }   // a synth pad's sources moving its own effects
  if (f->fresh) cpy(f->s, tgt, NPARAM); else for (u64 m = dm; m; m &= m - 1) { const i32 i = __builtin_ctzll(m); f->s[i] = tgt[i]; }
  i4 far = { 0, 0, 0, 0 }; for (i32 i = 0; i < NPARAM; i += 4) far |= abs4(ld4(tgt + i) - ld4(f->s + i)) > f4s(0.001f);
  const i32 parts = n < 8 || f->type == FX_DUCK || !(far[0] | far[1] | far[2] | far[3]) ? 1 : 4;   // a knob on the move: the block runs in quarters with a smaller step each, so a turn glides instead of ticking
  f->fresh = 0; const float *kL = f->key >= 0 ? keyL[f->key] : 0, *kR = f->key >= 0 ? keyR[f->key] : 0, k = parts == 4 ? 0.1021f : 0.35f; const double beat0 = gBeat;
  for (i32 q = 0; q < parts; q++) { const i32 a = n * q / parts, b = n * (q + 1) / parts; for (i32 i = 0; i < NPARAM; i += 4) { const f4 x = ld4(f->s + i); st4(f->s + i, x + (ld4(tgt + i) - x) * k); }
    gBeat = beat0 + (double)a * BPM / (60.0 * SR); fx_once(f, L + a, R + a, b - a, kL ? kL + a : 0, kR ? kR + a : 0); }
  gBeat = beat0;
}

/* ================= lining up a sound with its copy =================
   Oversampling takes a few samples. Where a copy of the sound goes round an effect and is added back (the parallel section, the mix under the two
   returns), the copy has to wait just as long, or the sum is hollow at the top. It waits in the same filters, so the two line up at every frequency. */
struct Late { i32 F; float w; };                 // the rate an effect runs its curve at (0: none), and how much of the delay its sound takes
struct LateS { OvP o; float w; i32 F; };      // one effect's worth of waiting, left and right
static Late fxLate(const Fx* f) {
  const float* s = f->s; const i32 m = f->mode; Late r = { 0, 0.f }; if (f->type < 0 || !f->on || !f->st) return r;
  i32 mix = 3; float w = 1.f; switch (f->type) {
    case FX_FILTER: if (m == 6) return r; r.F = m >= 1 && m <= 3 ? 2 : 4; mix = m == 0 ? 5 : m == 5 ? 3 : 4; if (r.F == 4) w = filtDw(s[m == 4 ? 2 : 4]); break;
    case FX_SAT: r.F = SATF; break;
    case FX_CLIP: if (m == 0) return r; r.F = SATF; break;
    case FX_DIST: r.F = DISTF; mix = 4; break;
    case FX_INFL: r.F = 4; mix = 6; w = minf(1.f, s[1] * 50.f); break;
    case FX_RING: r.F = 4; mix = 4; break;
    default: return r; }
  r.w = w * minf(1.f, s[mix] * 200.f); return r; }   // at Mix 0 an effect passes the sound untouched, not even late
// fresh: the sound was silent until now, so the wait can start whole. In the middle of a sound (an effect just added) the filters run for a
// millisecond unheard, then the wait is eased in over 5 ms, and out again when the effect goes.
template <i32 F> static NOINL float lateRun(OvP* st, float* L, float* R, i32 n, float w, float d) {
  Held<OvP> o = *st; for (i32 i = 0; i < n; i++) { w += d; const float k = clampf(w, 0.f, 1.f); const f2 x = { L[i], R[i] }; f2 y = opDry<F>(o, x); if (k <= 0.9999f) y = x + (y - x) * k; L[i] = y[0]; R[i] = y[1]; } *st = o; return w; }
static void lateBy(LateS* S, Late t, float* L, float* R, i32 n, i32 fresh) {
  if (t.w > 0.f && t.F != S->F) { zero(S, sizeof(*S)); S->F = t.F; S->w = fresh ? t.w : -0.2f; }
  const float step = n / (0.005f * SR), d = clampf(t.w - S->w, -step, step) / n; float w = S->w; if (w <= 0.f && d <= 0.f) return;
  w = (S->F == 2 ? lateRun<2> : S->F == 4 ? lateRun<4> : lateRun<8>)(&S->o, L, R, n, w, d);
  S->w = w; if (w <= 0.f && t.w <= 0.f) S->F = 0; }   // out again: the next time starts clean
/* The limiter's look-ahead and the way between a tape's heads are longer than any filter. In a parallel section the untouched copy waits those out in
   a ring. Under the returns nothing does: a tape there would hold the whole mix back. */
enum { WTLEN = 8192 };
struct WaitS { float b[2][WTLEN]; u32 w; float d0, d1, x; };     // from one distance to the other, and how far that crossfade is
static float fxWait(const Fx* f) {
  if (f->type < 0 || !f->on || !f->st) return 0.f;
  return f->type == FX_LIMIT ? limLate(f) : f->type == FX_TAPE && f->s[6] > 0.f ? tapeLate(f) + 3.6f : 0.f; }   // the tape's drive runs at four times the rate (see os.inc)
static void waitBy(WaitS* S, float d, float* L, float* R, i32 n, i32 fresh) {
  d = minf(d, (float)(WTLEN - 8)); if (!S->w) { S->d1 = fresh ? d : 0.f; S->x = 1.f; }
  float dd = 0.f; if (S->x >= 1.f) { if (fabsf_(d - S->d1) > 2.f) { S->d0 = S->d1; S->d1 = d; S->x = 0.f; } else dd = (d - S->d1) / n; }   // a knob's small steps glide, anything more fades across in 5 ms
  const float dx = 1.f / (0.005f * SR);
  for (i32 i = 0; i < n; i++, S->w++) { S->d1 += dd; if (S->x < 1.f && S->w > (u32)S->d1 + 8u) S->x = minf(1.f, S->x + dx);   // not before there is sound that far back
    const float x = S->x;
    for (i32 c = 0; c < 2; c++) { float* io = c ? R : L, *b = S->b[c]; const float in = b[S->w & (WTLEN - 1)] = io[i]; float y = S->d1 > 0.f ? rdBack(b, WTLEN - 1, S->w, S->d1) : in;
      if (x < 1.f) { const float o = S->d0 > 0.f ? rdBack(b, WTLEN - 1, S->w, S->d0) : in; y = o + (y - o) * x; }
      io[i] = y; } } }
static LateS lateMix[2][NSLOT], lateRet[2][NSLOT];   // [whose effects][which]: the mix, and the other return, waiting for a return's effects

/* ================= render ================= */
static float rvL[MAXN], rvR[MAXN], rvG[MAXN], rvX[2][MAXN]; static double rvP[MAXN]; static u8 rvW[MAXN + 1];
INL i32 upTo(double x, i32 k) { if (!(x > 0.0)) return 0; if (x >= (double)k) return k; const i32 i = (i32)x; return i + ((double)i < x ? 1 : 0); }   // how many of k steps of one stay below x
// k samples from frame f on, at sp frames each (st: which way)
static void voiceRead(const Samp* S, const RdBank* B, double f, double step, i32 k, float* yl, float* yr) {
  const i32 fi = (i32)f, d1 = step < 0.0 ? -1 : 1, fe = fi + d1 * (k - 1), fr = (i32)S->frames;
  if ((step == 1.0 || step == -1.0) && (double)fi == f && fi >= 0 && fi < fr && fe >= 0 && fe < fr) {   // at its own speed and on a frame: nothing to work out
    const i16* d = S->d; if (S->ch == 2) { if (d1 > 0) for (i32 i = 0; i < k; i++) { yl[i] = d[(fi + i) * 2] * 3.0517578e-5f; yr[i] = d[(fi + i) * 2 + 1] * 3.0517578e-5f; } else for (i32 i = 0; i < k; i++) { yl[i] = d[(fi - i) * 2] * 3.0517578e-5f; yr[i] = d[(fi - i) * 2 + 1] * 3.0517578e-5f; } }
    else if (d1 > 0) for (i32 i = 0; i < k; i++) yl[i] = d[fi + i] * 3.0517578e-5f; else for (i32 i = 0; i < k; i++) yl[i] = d[fi - i] * 3.0517578e-5f;
    return; }
  readRun(B, S, f, step, k, yl, S->ch == 2 ? yr : 0, 0); }
/* A pad filter with an envelope runs in each of its voices instead of on the channel, so every hit opens or closes it from its own start: up with the level's
   attack, then falling away. The cutoff moves in steps of 8 samples while the envelope does, of 32 once it rests; the knob's own turns are eased as on a channel. */
static NOINL void vfStep(Voice* v, const Chan* C, double t) {
  const float lc = flog(C->cut), e = t < v->atkN ? (float)(t / v->atkN) : fexp((float)((v->atkN - t) / C->feT)), mv = fabsf_(e * C->feA);
  if (v->fk < 0) { v->fc = lc; v->fq = C->res; v->fz[0] = v->fz[1] = (f2){ 0.f, 0.f }; } else { v->fc += (lc - v->fc) * 0.022f; v->fq += (C->res - v->fq) * 0.022f; }
  v->fk = mv > 0.002f || t < v->atkN || fabsf_(lc - v->fc) > 0.001f || fabsf_(C->res - v->fq) > 0.001f ? 8 : 32;
  svf_coef(minf(fexp(v->fc + C->feA * e), 20000.f), v->fq, &v->fco[0], &v->fco[1], &v->fco[2], &v->fco[3]); }
INL f2 vfRun(Voice* v, const Chan* C, double t, f2 x) {
  if (v->fk <= 0) vfStep(v, C, t); v->fk--;
  SvP z = { v->fz[0], v->fz[1] }; f2 lp, bp; svfP(z, x, v->fco[0], v->fco[1], v->fco[2], lp, bp); v->fz[0] = z.c1; v->fz[1] = z.c2;
  return C->fmode == 0 ? lp : C->fmode == 1 ? x - v->fco[3] * bp - lp : v->fco[3] * bp; }
INL i32 vfOn(const Voice* v) { return v->ch < NPAD && !v->post && chs[v->ch].feA != 0.f && chs[v->ch].fmode < 3; }
// a voice at a steady speed, a block at a time
static NOINL void voiceRun(Voice* v, const Samp* S, float* L, float* R, i32 n, double sp) {
  const double first = v->first, span = v->last - v->first, sd = v->rev ? -sp : sp; const RdBank* B = &rdB[rdBand(sp)]; const i32 loop = v->lpE > 0, two = S->ch == 2;
  i32 o = 0; while (o < n && v->delay >= 1.0) { v->delay -= 1.0; o++; } L += o; R += o; n -= o; if (!n) return;
  // how many samples are left, and where each one reads
  const i32 m = upTo(v->relEnd - v->t, n); i32 k = 0; double p = v->pos; const double at = v->rev ? v->last : first;
  if (!loop && !v->shp) for (; k < m && p < span; k++) p += sp; else for (; k < m && p < span; k++) { rvP[k] = p; p += sp; rvW[k + 1] = loop && p >= v->lpE; if (rvW[k + 1]) p -= v->lpE - v->lpS; }
  if (!loop) { if (k) voiceRead(S, B, v->rev ? at - v->pos : at + v->pos, sd, k, rvL, rvR); }
  else for (i32 a = 0; a < k;) { i32 b = a + 1; while (b < k && !rvW[b]) b++;   // up to where it goes round
    voiceRead(S, B, v->rev ? at - rvP[a] : at + rvP[a], sd, b - a, rvL + a, rvR + a);
    if (v->xfN > 0) { const double from = v->lpE - v->xfN; i32 c = a; while (c < b && !(rvP[c] > from)) c++;   // loop seam: blend in the same spot one loop earlier (equal power)
      if (c < b) { voiceRead(S, B, (v->rev ? at - rvP[c] : at + rvP[c]) - (v->lpE - v->lpS), sd, b - c, rvX[0] + c, rvX[1] + c);
        for (i32 i = c; i < b; i++) { const float w = (float)((rvP[i] - from) / v->xfN); float ga = sqrtf_(1.f - w), gb = sqrtf_(w); const float ev = 1.f / sqrtf_(1.f + 2.f * v->xr * ga * gb); ga *= ev; gb *= ev; rvL[i] = rvL[i] * ga + rvX[0][i] * gb; if (two) rvR[i] = rvR[i] * ga + rvX[1][i] * gb; } } }
    a = b; }
  if (vfOn(v)) { const Chan* C = &chs[v->ch]; for (i32 i = 0; i < k; i++) { const f2 y = vfRun(v, C, v->t + i, (f2){ rvL[i], two ? rvR[i] : rvL[i] }); rvL[i] = y[0]; if (two) rvR[i] = y[1]; } }
  // the level: attack, then held or falling to its sustain, release
  const float *yl = rvL, *yr = two ? rvR : rvL, vel = v->vel; const double t = v->t; const i32 r = upTo(v->relStart - t, k), a = upTo(v->atkN - t, r);
  const f4 pl = f4s(v->pl), pr = f4s(v->pr);
  if (!a && r == k && !v->shp && !v->ev) { const f4 g = f4s(vel); for (i32 i = 0; i < k; i += 4) { st4n(L + i, ld4(L + i) + ld4(yl + i) * g * pl, k - i); st4n(R + i, ld4(R + i) + ld4(yr + i) * g * pr, k - i); } }
  else { for (i32 i = 0; i < a; i++) rvG[i] = vel * (float)((t + i) / v->atkN);
    if (!v->ev) for (i32 i = a; i < r; i++) rvG[i] = vel;
    else if (a < r) { const i32 h = a + upTo(v->dcN - t - a, r - a); for (i32 i = a; i < h; i++) rvG[i] = vel; const double q = 1.0 / v->dcT, m = 1.0 - q * (1.0 - q * (0.5 - q * (1.0 / 6.0 - q / 24.0))); const float s = vel * v->sus; double x = vel * (1.f - v->sus) * fexp((float)((v->dcN - t - h) / v->dcT)); for (i32 i = h; i < r; i++) { rvG[i] = s + (float)x; x *= m; } }
    { const double rl = v->relEnd - v->relStart; for (i32 i = r; i < k; i++) rvG[i] = v->relFrom * (float)(1.0 - (t + i - v->relStart) / rl); }
    if (v->shp) for (i32 i = 0; i < k; i++) { const double f = v->rev ? at - rvP[i] : at + rvP[i]; float g = 1.f; if (v->fiN > 0.5) g *= (float)mind(1.0, (f - first) / v->fiN); if (v->foN > 0.5) g *= (float)mind(1.0, (v->last - f) / v->foN);
      if (v->sA >= 0.0) { const double rN = 0.002 * S->sr, d = f < v->sA ? v->sA - f : f > v->sB ? f - v->sB : 0.0; g *= (float)mind(1.0, d / rN); }
      rvG[i] *= g < 0.f ? 0.f : g; }
    for (i32 i = 0; i < k; i += 4) { const f4 g = ld4(rvG + i); st4n(L + i, ld4(L + i) + ld4(yl + i) * g * pl, k - i); st4n(R + i, ld4(R + i) + ld4(yr + i) * g * pr, k - i); } }
  v->pos = p; v->t += k; if (k < n || (v->ev && v->sus < 1e-4f && v->t - v->dcN > v->dcT * 14.0)) v->on = 0; }   // (fallen to nothing: 120 dB down)
// a voice gliding to another pitch: its speed changes with every sample
static NOINL void voiceGlide(Voice* v, const Samp* S, float* L, float* R, i32 n, double bm) {
  const double first = v->first, span = v->last - v->first, sp = v->inc * bm, sd = v->rev ? -sp : sp; const RdBank* B = &rdB[rdBand(sp)]; rdW[0].a = rdW[0].b = rdW[1].a = rdW[1].b = 0; const i32 vf = vfOn(v);
  for (i32 i = 0; i < n; i++) {
    if (v->delay >= 1.0) { v->delay -= 1.0; continue; }
    if (v->t >= v->relEnd || v->pos >= span) { v->on = 0; break; }
    float e = v->t < v->relStart ? envAt(v, v->t) : v->relFrom * (float)(1.0 - (v->t - v->relStart) / (v->relEnd - v->relStart));
    double f = v->rev ? v->last - v->pos : first + v->pos;
    float yl, yr; const i32 ah = (i32)mind(maxd(sd * (n - i), -4096.0), 4096.0) + (v->rev ? -2 : 2); readAt(&rdW[0], B, S, f, ah, yl, yr);
    if (v->lpE > 0 && v->xfN > 0 && v->pos > v->lpE - v->xfN) {   // loop seam, as above
      float w = (float)((v->pos - (v->lpE - v->xfN)) / v->xfN), al, ar; readAt(&rdW[1], B, S, f - (v->lpE - v->lpS), ah, al, ar);
      float ga = sqrtf_(1.f - w), gb = sqrtf_(w); const float ev = 1.f / sqrtf_(1.f + 2.f * v->xr * ga * gb); ga *= ev; gb *= ev; yl = yl * ga + al * gb; yr = yr * ga + ar * gb; }
    if (v->shp) { float g = 1.f; if (v->fiN > 0.5) g *= (float)mind(1.0, (f - first) / v->fiN); if (v->foN > 0.5) g *= (float)mind(1.0, (v->last - f) / v->foN);
      if (v->sA >= 0.0) { const double rN = 0.002 * S->sr, d = f < v->sA ? v->sA - f : f > v->sB ? f - v->sB : 0.0; g *= (float)mind(1.0, d / rN); }
      e *= g < 0.f ? 0.f : g; }
    if (vf) { const f2 y = vfRun(v, &chs[v->ch], v->t, (f2){ yl, yr }); yl = y[0]; yr = y[1]; }
    L[i] += yl * e * v->pl; R[i] += yr * e * v->pr;
    v->pos += v->inc * bm; v->t += 1.0; if (v->lpE > 0 && v->pos >= v->lpE) v->pos -= v->lpE - v->lpS;
    v->inc += (v->incT - v->inc) * v->gl;
    if (v->lpE <= 0 && v->t < v->relStart && span - v->pos < v->inc * 0.004 * SR) voiceRelease(v, 0.003f); }   // a glide sped it up: fade before the sample runs out
}
static void renderVoices(i32 n) {
  if (!rdOk) rdInit();
  for (i32 vi = 0; vi < NVOICE; vi++) {
    Voice* v = &vc[vi]; if (!v->on) continue;
    const Samp* S = &samp[v->s]; if (!S->d) { v->on = 0; continue; }
    float *L, *R;
    if (v->post && v->ch < NPAD) { L = pstL[v->ch]; R = pstR[v->ch]; dPst[v->ch] = 1; } else if (v->ch == MASTER && pfArm) { L = pfXL; R = pfXR; pfXd = 1; } else { L = inL[v->ch]; R = inR[v->ch]; dIn[v->ch] = 1; }
    const double bm = (v->ch < NPAD && !v->post && chBendS[v->ch] != 0.f) ? (double)fexp(chBendS[v->ch] * 0.0577622650f) : 1.0;   // pitch bend
    if (v->gl > 0.f) voiceGlide(v, S, L, R, n, bm); else voiceRun(v, S, L, R, n, v->inc * bm);
  }
}
static void resetChan(i32 c) {
  Chan* C = &chs[c]; C->fz1[0] = C->fz1[1] = C->fz2[0] = C->fz2[1] = 0;
  for (i32 s = 0; s < NSLOTX; s++) fxReset(&C->fx[s]);
  if (C->late) zero(C->late, NSLOT * sizeof(LateS)); if (C->wait) zero(C->wait, sizeof(WaitS)); if (C->desk) C->desk->kind = 0; if (c == MASTER) { zero(lateMix, sizeof(lateMix)); zero(lateRet, sizeof(lateRet)); }
}
static void pfClear();
EX void tf_reset_all() { pfClear(); for (i32 c = 0; c < NCH; c++) { resetChan(c); chs[c].quiet = 0; chs[c].oq = 0; } for (i32 v = 0; v < NVOICE; v++) vc[v].on = 0; synReset(); runaway = 0; }

// a ducker with a trigger waiting or its envelope still moving keeps its channel awake: a note-triggered duck must start on time
// (lookahead included) even when the channel was silent just before the note
static i32 duckBusy(Chan* C) { for (i32 s = 0; s < NSLOT; s++) { Fx* f = &C->fx[s]; if (f->type == FX_DUCK && f->on && f->st) { DuckSt* d = (DuckSt*)f->st; if (d->npend || d->stage) return 1; } } return 0; }
// device meters: for the one channel on screen, each insert's peak going in and coming out (left, right), held until the host reads them; its own EQ and compressor have the last two rows (the compressor's is read even while it is out)
static i32 ioCh = -1; static float fxio[NSLOTX][4];
EX void tf_fxio_ch(i32 c) { ioCh = c >= 0 && c < NCH ? c : -1; zero(fxio, sizeof(fxio)); }
EX float* tf_fxio() { return &fxio[0][0]; }
INL void ioPeak(float* o, const float* L, const float* R, i32 n) { f4 a = f4s(o[0]), b = f4s(o[1]); i32 i = 0; for (; i + 4 <= n; i += 4) { a = max4(abs4(ld4(L + i)), a); b = max4(abs4(ld4(R + i)), b); }
  for (i32 k = 0; k < 4; k++) { if (a[k] > o[0]) o[0] = a[k]; if (b[k] > o[1]) o[1] = b[k]; } for (; i < n; i++) { const float x = fabsf_(L[i]), y = fabsf_(R[i]); if (x > o[0]) o[0] = x; if (y > o[1]) o[1] = y; } }
static i32 stemSrc = -1; static float fdL[MAXN], fdR[MAXN];   // a channel after its fader
EX void tf_stem(i32 c) { stemSrc = c >= 0 && c < NCH ? c : -1; }
static void processChan(i32 c, i32 n) {
  Chan* C = &chs[c]; float *L = inL[c], *R = inR[c]; const i32 hasPst = c < NPAD && dPst[c];
  float mx = 0; if (dIn[c]) mx = loudest(L, R, n, mx, 0); if (hasPst) mx = loudest(pstL[c], pstR[c], n, mx, 0);
  if (mx < 1e-7f) { if (C->quiet < 0xf0000000u) C->quiet += n; } else C->quiet = 0;
  // asleep: nothing in and nothing to hear: either the longest tail has passed, or the effects have gone silent (below -120 dB) for
  // longer than any of them can hold sound back. Long reverbs stop costing anything once they've faded, not a minute later.
  if ((C->quiet > C->tail || (C->quiet > 0 && C->oq > C->gap)) && !duckBusy(C)) {
    if (!keyZ[c]) { zero(keyL[c], MAXN * 4); zero(keyR[c], MAXN * 4); keyZ[c] = 1; for (i32 s = 0; s < NSLOTX; s++) for (i32 v = 0; v < 8; v++) C->fx[s].vis[v] = 0.f; }
    C->cv = C->vol; C->cp = C->pan; C->ca = C->sa; C->cb = C->sb; C->cm = C->mute; awakeBits[c >> 5] &= ~(1u << (c & 31)); return;
  }
  const i32 woke = !(awakeBits[c >> 5] >> (c & 31) & 1u); awakeBits[c >> 5] |= 1u << (c & 31); dIn[c] = 1; keyZ[c] = 0;   // the effects write into the buffer from here on
  if (c < NPAD) {   // pad filter: lowpass (off when fully open), highpass, bandpass, or off
    C->ccut += (C->cut - C->ccut) * 0.3f; C->cres += (C->res - C->cres) * 0.3f; const i32 fm = C->feA != 0.f ? 3 : C->fmode;   // (with an envelope it has run in the voices)

    if (fm == 1 || fm == 2 || (fm == 0 && (C->ccut < 19000.f || C->cres > 0.75f))) {
      if (fm == 0 && !C->fon && !woke) { C->fz1[0] = C->fz1[1] = 0.f; C->fz2[0] = L[0]; C->fz2[1] = R[0]; }   // a sweep down from fully open, mid-sound: it comes in settled on the sound as it is, so nothing ticks
      C->fon = 1; float a1, a2, a3, k; svf_coef(C->ccut, C->cres, &a1, &a2, &a3, &k);
      SvP z = { ld2(C->fz1), ld2(C->fz2) }; f2 lp, bp;
      if (fm == 0) for (i32 i = 0; i < n; i++) { svfP(z, (f2){ L[i], R[i] }, a1, a2, a3, lp, bp); L[i] = lp[0]; R[i] = lp[1]; }
      else if (fm == 1) for (i32 i = 0; i < n; i++) { const f2 x = { L[i], R[i] }; svfP(z, x, a1, a2, a3, lp, bp); const f2 y = x - k * bp - lp; L[i] = y[0]; R[i] = y[1]; }
      else for (i32 i = 0; i < n; i++) { svfP(z, (f2){ L[i], R[i] }, a1, a2, a3, lp, bp); const f2 y = k * bp; L[i] = y[0]; R[i] = y[1]; }
      st2(C->fz1, z.c1); st2(C->fz2, z.c2);
    } else C->fon = 0;
  }
  const i32 io = c == ioCh;
  if (C->ckind >= DK_CLEAN) deskIn(C, L, R, n);   // the desk's input stage: the first thing the sound meets
  { Fx* e = &C->fx[SL_EQ]; if (!C->eqPost && e->type >= 0 && e->on) fx_run(c, e, L, R, n); }
  { Fx* b = &C->fx[SL_BUS]; if (io) ioPeak(fxio[SL_BUS], L, R, n); if (b->type >= 0 && b->on) fx_run(c, b, L, R, n); if (io) ioPeak(fxio[SL_BUS] + 2, L, R, n); }
  /* the parallel section: slots parA..parB work on the sound while an untouched copy waits, then the two are summed, each at its own
     level (eased across each block). */
  const i32 pa = C->parA, pb = C->parB, par = pa >= 0 && pb >= pa;
  if (!par && C->wait && C->wait->w) zero(C->wait, sizeof(WaitS));   // no section any more: nothing old may come out of the ring when there is one again
  for (i32 s = 0; s < NSLOT; s++) { Fx* f = &C->fx[s]; if (io && f->type >= 0) ioPeak(fxio[s], L, R, n);
    if (par && s == pa) { cpy(parL, L, n); cpy(parR, R, n); }
    if (f->type >= 0 && f->on) fx_run(c, f, L, R, n); else if (f->type == FX_DUCK && f->st) ((DuckSt*)f->st)->npend = 0;
    if (par && s == pb) { const float d0 = C->pds, d1 = C->pdg, w0 = C->pws, w1 = C->pwg; C->pds = d1; C->pws = w1;
      for (i32 k = pa; k <= pb; k++) { const Late t = fxLate(&C->fx[k]); if (t.w <= 0.f && !(C->late && C->late[k].w > 0.f)) continue;   // the untouched copy waits for the section's effects
        if (!C->late) { C->late = (LateS*)tf_malloc(NSLOT * sizeof(LateS)); if (!C->late) break; zero(C->late, NSLOT * sizeof(LateS)); } lateBy(&C->late[k], t, parL, parR, n, woke); }
      { float d = 0.f; for (i32 k = pa; k <= pb; k++) d += fxWait(&C->fx[k]); if (d > 0.f && !C->wait) { C->wait = (WaitS*)tf_malloc(sizeof(WaitS)); if (C->wait) zero(C->wait, sizeof(WaitS)); }
        if (C->wait) waitBy(C->wait, d, parL, parR, n, woke); }
      for (i32 i = 0; i < n; i++) { const float k = (i + 1.f) / n, dg = d0 + (d1 - d0) * k, wg = w0 + (w1 - w0) * k; L[i] = parL[i] * dg + L[i] * wg; R[i] = parR[i] * dg + R[i] * wg; } }
    if (io && f->type >= 0) ioPeak(fxio[s] + 2, L, R, n); }
  { Fx* e = &C->fx[SL_EQ]; if (C->eqPost && e->type >= 0 && e->on) fx_run(c, e, L, R, n); }
  if (C->ckind < DK_CLEAN) consoleChar(C, L, R, n);
  if (hasPst) { addTo(L, pstL[c], n); addTo(R, pstR[c], n); }
  // isolate broken channels: invalid numbers or absurd levels never leave the channel
  float sum = 0.f; const float om = loudest(L, R, n, 0.f, &sum);
  if (!(sum == sum) || sum > 1e9f) { zero(L, n * 4); zero(R, n * 4); resetChan(c); tripCh = c; tripWhy = 1; }
  if (mx < 1e-7f && om < 1e-6f) { if (C->oq < 0xf0000000u) C->oq += n; } else C->oq = 0;
  cpy(keyL[c], L, n); cpy(keyR[c], R, n);
  const float a = onepole(160.f);   // ~1 ms smoothing on fader, pan, sends, mute
  float *dL, *dR; if (c == MASTER) { dL = oL; dR = oR; } else if (C->out == SPEAKER) { dL = dirL; dR = dirR; } else { dL = inL[C->out]; dR = inR[C->out]; dIn[C->out] = 1; }
  const i32 stemOff = stemSrc >= 0 && C->out == MASTER && c != MASTER && c != stemSrc;   // stem export: only one source reaches the master (everything else still runs: sends, groups, returns)
  // pan: constant power on sine/cosine curves, 0 dB at the centre, +3 dB on the near side when hard over (as Live's mixer)
  i32 still = fabsf_(C->pan - C->cp) < 1e-6f; if (still) C->cp = C->pan;
  float pl = 1.f, pr = 1.f; if (still) { const float th = (C->cp + 1.f) * 0.785398163f; pl = 1.41421356f * fcos(th); pr = 1.41421356f * fsin(th); }
  i32 ns = c < R0 && (C->sa > 0.f || C->ca > 1e-7f || C->sb > 0.f || C->cb > 1e-7f) ? n : 0;   // how much of the block still reaches the returns
  if (ns) { dIn[R0] = dIn[R0 + 1] = 1; if (C->ca + (C->sa - C->ca) * a != C->ca || C->cb + (C->sb - C->cb) * a != C->cb) still = 0; }
  if (C->cv + (C->vol - C->cv) * a != C->cv || C->cm + (C->mute - C->cm) * a != C->cm) still = 0;
  float *sL = inL[R0], *sR = inR[R0], *tL = inL[R0 + 1], *tR = inR[R0 + 1]; f4 kl = f4s(chPk[c * 2]), kr = f4s(chPk[c * 2 + 1]);
  // at rest a fader is one number for the whole block; while one moves, every sample has its own
  auto mix = [&](auto gl, auto gr, auto ga, auto gb) {
    for (i32 i = 0; i < n; i += 4) { f4 l = ld4(L + i) * gl(i), r = ld4(R + i) * gr(i); if (i + 4 > n) for (i32 k = n - i; k < 4; k++) l[k] = r[k] = 0.f; st4(fdL + i, l); st4(fdR + i, r); kl = max4(abs4(l), kl); kr = max4(abs4(r), kr); }
    if (!stemOff) { addTo(dL, fdL, n); addTo(dR, fdR, n); }
    for (i32 i = 0; i < ns; i += 4) { const f4 l = ld4(fdL + i), r = ld4(fdR + i), x = ga(i), y = gb(i); const i32 k = ns - i;
      st4n(sL + i, ld4(sL + i) + l * x, k); st4n(sR + i, ld4(sR + i) + r * x, k); st4n(tL + i, ld4(tL + i) + l * y, k); st4n(tR + i, ld4(tR + i) + r * y, k); } };
  if (still) { const float g = C->cv * C->cm; const f4 gl = f4s(g * pl), gr = f4s(g * pr), ga = f4s(C->ca), gb = f4s(C->cb); mix([=](i32) { return gl; }, [=](i32) { return gr; }, [=](i32) { return ga; }, [=](i32) { return gb; }); }
  else { static float gn[4][MAXN]; const i32 turn = C->pan != C->cp; float cv = C->cv, cm = C->cm, cp = C->cp, ca = C->ca, cb = C->cb; i32 m = 0;
    for (i32 i = 0; i < n; i++) { cv += (C->vol - cv) * a; cm += (C->mute - cm) * a; if (turn) { cp += (C->pan - cp) * a; const float th = (cp + 1.f) * 0.785398163f; pl = 1.41421356f * fcos(th); pr = 1.41421356f * fsin(th); }
      const float g = cv * cm; gn[0][i] = g * pl; gn[1][i] = g * pr; if (m == i && ns && (C->sa > 0.f || ca > 1e-7f || C->sb > 0.f || cb > 1e-7f)) { ca += (C->sa - ca) * a; cb += (C->sb - cb) * a; gn[2][i] = ca; gn[3][i] = cb; m = i + 1; } }
    C->cv = cv; C->cm = cm; C->cp = cp; C->ca = ca; C->cb = cb; ns = m; mix([&](i32 i) { return ld4(gn[0] + i); }, [&](i32 i) { return ld4(gn[1] + i); }, [&](i32 i) { return ld4(gn[2] + i); }, [&](i32 i) { return ld4(gn[3] + i); }); }
  for (i32 k = 0; k < 4; k++) { if (kl[k] > chPk[c * 2]) chPk[c * 2] = kl[k]; if (kr[k] > chPk[c * 2 + 1]) chPk[c * 2 + 1] = kr[k]; }
}

/* ---------- monitoring: only what this device plays (exports, bounces and freezes run their own engine, which never has it on) ----------
   Crossfeed: Bauer stereo-to-binaural (each ear hears the other side low-passed at 700 Hz, 4.5 dB down), the bs2b design.
   Speakers: a pair at ±30° heard through a spherical head (Brown & Duda): the far ear gets the sound later and shadowed, the near ear slightly
   brighter, plus a few early reflections from a small treated room. Correction: up to 8 biquads (a headphone's measured EQ) with headroom taken first.
   Everything here is skipped when off. */
enum { MDL = 1024 };
static float mixL[MAXN], mixR[MAXN];   // the mix before monitoring (only written while monitoring is on; otherwise the output is the mix)
static i32 monMode = 0, monNB = 0; static float monBq[8][5], monZ[8][2][2], monPre = 1.f;
static float xfLo[2], xfHi[2], xfIn[2];
static float spD[2][MDL]; static i32 spW = 0; static float spSh[2][2][2], spRl[2];   // per speaker: a delay line; head-shadow filter state [speaker][ear]; reflection tone per ear
EX void tf_mon(i32 mode) { monMode = mode < 0 || mode > 2 ? 0 : mode; zero(xfLo, 8); zero(xfHi, 8); zero(xfIn, 8); zero(spD, sizeof(spD)); zero(spSh, sizeof(spSh)); zero(spRl, 8); spW = 0; }
EX void tf_mon_band(i32 k, float b0, float b1, float b2, float a1, float a2) { if (k < 0 || k >= 8) return; monBq[k][0] = b0; monBq[k][1] = b1; monBq[k][2] = b2; monBq[k][3] = a1; monBq[k][4] = a2; }
EX void tf_mon_eq(i32 nb, float pre) { monNB = nb < 0 ? 0 : nb > 8 ? 8 : nb; monPre = sane(pre, 0.f, 2.f, 1.f); zero(monZ, sizeof(monZ)); }
static inline float spRead(i32 s, float d) { float r = (float)spW - d; while (r < 0) r += MDL; const i32 i0 = (i32)r; const float f = r - i0; const float a = spD[s][i0 & (MDL - 1)], b = spD[s][(i0 + 1) & (MDL - 1)]; return a + (b - a) * f; }
static void monitor(i32 n) {
  if (monMode == 1) {   // crossfeed
    const float lv = 4.5f, gbLo = lv * -5.f / 6.f - 3.f, gbHi = lv / 6.f - 3.f, gLo = db2lin(gbLo), gHi = 1.f - db2lin(gbHi), fLo = 700.f, fHi = fLo * fexp((gbLo - lin2db(gHi)) / 12.f * 0.693147181f);
    const float xl = fexp(-6.28318531f * fLo / SR), a0l = gLo * (1.f - xl), xh = fexp(-6.28318531f * fHi / SR), a0h = 1.f - gHi * (1.f - xh), a1h = -xh, g = 1.f / (1.f - gHi + gLo);
    for (i32 i = 0; i < n; i++) { const float in[2] = { oL[i], oR[i] };
      for (i32 c = 0; c < 2; c++) { xfLo[c] = a0l * in[c] + xl * xfLo[c]; xfHi[c] = a0h * in[c] + a1h * xfIn[c] + xh * xfHi[c]; xfIn[c] = in[c]; }
      oL[i] = (xfHi[0] + xfLo[1]) * g; oR[i] = (xfHi[1] + xfLo[0]) * g; } }
  else if (monMode == 2) {   // speakers
    const float a = 0.0875f, cs = 343.f, w0 = cs / a, T = 1.f / (2.f * w0), K = 2.f * SR, th = 30.f * 0.0174532925f;
    const float itd = a / cs * (th + fsin(th)) * SR;   // the far ear hears each speaker this many samples later (Woodworth)
    auto alpha = [](float deg) { const float am = 0.1f, tm = 150.f; return (1.f + am * 0.5f) + (1.f - am * 0.5f) * fcos(deg / tm * 3.14159265f); };
    float sh[2][3]; const float ang[2] = { 60.f, 120.f };   // near ear, far ear: angle from the ear's axis
    for (i32 e = 0; e < 2; e++) { const float al = alpha(ang[e]), b0 = 1.f + al * T * K, b1 = 1.f - al * T * K, a0 = 1.f + T * K, a1 = 1.f - T * K; sh[e][0] = b0 / a0; sh[e][1] = b1 / a0; sh[e][2] = a1 / a0; }
    // early reflections (ms, gain): same-side and opposite-side paths, mirrored for the other ear
    static const float RS[3][2] = { { 2.1f, 0.17f }, { 4.4f, 0.12f }, { 6.9f, 0.08f } }, RO[3][2] = { { 2.9f, 0.15f }, { 5.3f, 0.11f }, { 7.8f, 0.07f } };
    const float sumR = 0.17f + 0.12f + 0.08f + 0.15f + 0.11f + 0.07f, g = 1.41f / (2.f + sumR), rlp = onepole(5000.f), ms = 0.001f * SR;
    for (i32 i = 0; i < n; i++) { spD[0][spW] = oL[i]; spD[1][spW] = oR[i]; float ear[2];
      for (i32 e = 0; e < 2; e++) {   // ear e: its own speaker (near) and the other one (far, later)
        const i32 sn = e, sf = 1 - e; float y = 0.f;
        { float* z = spSh[sn][e]; const float x = spD[sn][spW], o = sh[0][0] * x + sh[0][1] * z[0] - sh[0][2] * z[1]; z[0] = x; z[1] = o; y += o; }
        { float* z = spSh[sf][e]; const float x = spRead(sf, itd), o = sh[1][0] * x + sh[1][1] * z[0] - sh[1][2] * z[1]; z[0] = x; z[1] = o; y += o; }
        float r = 0.f; for (i32 k = 0; k < 3; k++) r += spRead(sn, RS[k][0] * ms) * RS[k][1] + spRead(sf, RO[k][0] * ms + itd) * RO[k][1];
        spRl[e] += (r - spRl[e]) * rlp; ear[e] = (y + spRl[e]) * g; }
      oL[i] = ear[0]; oR[i] = ear[1]; spW = (spW + 1) & (MDL - 1); } }
  if (monNB) for (i32 i = 0; i < n; i++) { float x[2] = { oL[i] * monPre, oR[i] * monPre };   // headphone correction (direct form II transposed)
    for (i32 k = 0; k < monNB; k++) { const float* b = monBq[k]; for (i32 c = 0; c < 2; c++) { float* z = monZ[k][c]; const float y = b[0] * x[c] + z[0]; z[0] = b[1] * x[c] - b[3] * y + z[1]; z[1] = b[2] * x[c] - b[4] * y; x[c] = y; } }
    oL[i] = x[0]; oR[i] = x[1]; }
  for (i32 i = 0; i < n; i++) { if (!(oL[i] == oL[i]) || !(oR[i] == oR[i])) { zero(oL, n * 4); zero(oR, n * 4); tf_mon(monMode); zero(monZ, sizeof(monZ)); return; } oL[i] = clampf(oL[i], -1.f, 1.f); oR[i] = clampf(oR[i], -1.f, 1.f); }
}
#include "perf.inc"
EX void tf_render(i32 n) {
  if (n <= 0) return; if (n > MAXN) n = MAXN;
  const u32 zb = (u32)prevN * 4u; prevN = n;   // only what the last block wrote
  for (i32 c = 0; c < NCH; c++) if (dIn[c]) { zero(inL[c], zb); zero(inR[c], zb); dIn[c] = 0; }
  for (i32 c = 0; c < NPAD; c++) if (dPst[c]) { zero(pstL[c], zb); zero(pstR[c], zb); dPst[c] = 0; }
  zero(oL, n * 4); zero(oR, n * 4); zero(dirL, n * 4); zero(dirR, n * 4);
  for (i32 c = 0; c < NPAD; c++) { float d = chBend[c] - chBendS[c]; chBendS[c] = fabsf_(d) < 1e-4f ? chBend[c] : chBendS[c] + d * 0.3f; }   // ~1 ms smoothing
  renderVoices(n); renderSynth(n);
  for (i32 c = 0; c < NCH; c++) {
    if (c == R0) for (i32 r = 0; r < 2; r++) for (i32 k = 0; k < NSLOT; k++) { const Late t = fxLate(&chs[R0 + r].fx[k]); if (t.w <= 0.f && lateMix[r][k].w <= 0.f) continue;   // everything but the returns is in the mix by now
      const i32 o = R0 + 1 - r, fm = !(awakeBits[MASTER >> 5] >> (MASTER & 31) & 1u), fo = !(awakeBits[o >> 5] >> (o & 31) & 1u); lateBy(&lateMix[r][k], t, inL[MASTER], inR[MASTER], n, fm); lateBy(&lateRet[r][k], t, inL[o], inR[o], n, fo); dIn[MASTER] = dIn[o] = 1; }
    if (c == MASTER && pfArm) pfRun(n);
    processChan(c, n); }
  if (!dirMute) { addTo(oL, dirL, n); addTo(oR, dirR, n); }
  // master safety guard + hard clip. Transparent below 0 dBFS.
  f4 kl = f4s(0.f), kr = kl, sm = kl; i4 over = { 0, 0, 0, 0 }; i32 i = 0, big = 0, bad = 0;
  for (; i + 4 <= n; i += 4) { const f4 l = abs4(ld4(oL + i)), r = abs4(ld4(oR + i)); sm += l + r; kl = max4(l, kl); kr = max4(r, kr); over -= (l > f4s(16.f)) | (r > f4s(16.f)); }
  for (; i < n; i++) { const float l = fabsf_(oL[i]), r = fabsf_(oR[i]); sm[0] += l + r; if (l > kl[0]) kl[0] = l; if (r > kr[0]) kr[0] = r; if (l > 16.f || r > 16.f) big++; }
  big += over[0] + over[1] + over[2] + over[3]; { const float t = sum4(sm); if (!(t - t == 0.f)) for (i32 j = 0; j < n; j++) if (!(oL[j] == oL[j]) || !(oR[j] == oR[j])) { bad = 1; break; } }
  if (big > n / 2) runaway += n; else if (runaway >= (u32)n) runaway -= n; else runaway = 0;
  if (bad || runaway > (u32)(0.03f * SR)) { zero(oL, n * 4); zero(oR, n * 4); tf_reset_all(); tripCh = MASTER; tripWhy = bad ? 1 : 2; return; }
  for (i32 k = 0; k < 4; k++) { if (kl[k] > pkL) pkL = kl[k]; if (kr[k] > pkR) pkR = kr[k]; }
  { const f4 lo = f4s(-1.f), hi = f4s(1.f); for (i = 0; i < n; i += 4) { st4n(oL + i, clamp4(ld4(oL + i), lo, hi), n - i); st4n(oR + i, clamp4(ld4(oR + i), lo, hi), n - i); } }
  if (monMode || monNB) { __builtin_memcpy(mixL, oL, n * 4); __builtin_memcpy(mixR, oR, n * 4); monitor(n); }   // after the meters: they read the mix itself (and so does the analyzer, from mixL/R)
}
EX float* tf_out_l() { return oL; }
EX float* tf_mix_l() { return monMode || monNB ? mixL : oL; }
EX float* tf_mix_r() { return monMode || monNB ? mixR : oR; }
EX float* tf_ch_peaks() { return chPk; }
EX float* tf_out_r() { return oR; }
EX float* tf_key_l(i32 c) { return keyL[c < 0 || c >= NCH ? 0 : c]; }
EX float* tf_key_r(i32 c) { return keyR[c < 0 || c >= NCH ? 0 : c]; }
EX float tf_peak(i32 side) { float p; if (side) { p = pkR; pkR = 0; } else { p = pkL; pkL = 0; } return p; }
EX i32 tf_trip() { i32 t = tripCh; tripCh = -1; return t; }
EX i32 tf_trip_why() { return tripWhy; }
EX float tf_curve(float x, float c) { return curve_frac(x, c); }
EX u32 tf_awake(i32 w) { return w >= 0 && w < 3 ? awakeBits[w] : 0u; }
