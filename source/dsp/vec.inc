/* ================= four at a time =================
   Plain compiler vectors: with SIMD on they are single instructions, without it the compiler writes the four steps out. Every step is the same
   IEEE operation either way, so both builds of the engine make exactly the same samples.
   Two channels ride in one vector as { left, right }, or at twice the rate as { left even, left odd, right even, right odd }. */
typedef float f4 __attribute__((vector_size(16)));
typedef float f2 __attribute__((vector_size(8)));
typedef i32 i4 __attribute__((vector_size(16)));
#define INL static inline __attribute__((always_inline))
#ifdef __wasm_simd128__
enum { SIMD = 1 };
#else
enum { SIMD = 0 };
#endif
#define SHUF(a, b, ...) __builtin_shufflevector(a, b, __VA_ARGS__)
#define INLAM __attribute__((always_inline))   // for a lambda
INL f4 f4s(float x) { return (f4){ x, x, x, x }; }
INL f2 f2s(float x) { return (f2){ x, x }; }
INL f4 ld4(const float* p) { f4 v; __builtin_memcpy(&v, p, 16); return v; }
INL void st4(float* p, f4 v) { __builtin_memcpy(p, &v, 16); }
INL f2 ld2(const float* p) { f2 v; __builtin_memcpy(&v, p, 8); return v; }
INL void st2(float* p, f2 v) { __builtin_memcpy(p, &v, 8); }
// for a loop over things that don't touch each other (strings of a resonator): four at a time with SIMD, one at a time without it (few enough numbers for the registers)
template <class T> struct Ways; template <> struct Ways<f4> { enum { N = 4 }; }; template <> struct Ways<float> { enum { N = 1 }; };
template <class T> INL T ldT(const float* p) { T v; __builtin_memcpy(&v, p, sizeof(T)); return v; }
template <class T> INL void stT(float* p, T v) { __builtin_memcpy(p, &v, sizeof(T)); }
#ifdef __wasm_simd128__
typedef f4 fN;
#else
typedef float fN;
#endif
INL f4 abs4(f4 x) { return __builtin_elementwise_abs(x); }
INL f4 floor4(f4 x) { return __builtin_elementwise_floor(x); }
INL f4 sqrt4(f4 x) { return __builtin_elementwise_sqrt(x); }
INL f4 min4(f4 a, f4 b) { return a < b ? a : b; }
INL f4 max4(f4 a, f4 b) { return a > b ? a : b; }
INL f4 clamp4(f4 x, f4 a, f4 b) { return x < a ? a : (x > b ? b : x); }
INL f2 abs2(f2 x) { return __builtin_elementwise_abs(x); }
INL f2 max2(f2 a, f2 b) { return a > b ? a : b; }
INL f2 lo2(f4 v) { return SHUF(v, v, 0, 1); }
INL f2 hi2(f4 v) { return SHUF(v, v, 2, 3); }
INL f4 cat2(f2 a, f2 b) { return SHUF(a, b, 0, 1, 2, 3); }
INL f4 dup2(f2 v) { return SHUF(v, v, 0, 0, 1, 1); }     // { l, r } -> { l, l, r, r }
INL float sum4(f4 v) { return (v[0] + v[2]) + (v[1] + v[3]); }
INL float sum4(float v) { return v; }
// the same polynomials as fexp, flog and fsin, four at a time and to the same bit
INL f4 fexp4(f4 x) {
  const i4 dead = x < f4s(-87.f); x = x > f4s(88.f) ? f4s(88.f) : x; x = x < f4s(-87.f) ? f4s(-87.f) : x;
  const f4 n = floor4(x * f4s(1.44269504f) + f4s(0.5f)), r = x - n * f4s(0.693147181f);
  const f4 p = f4s(1.f) + r * (f4s(1.f) + r * (f4s(0.5f) + r * (f4s(0.166666667f) + r * (f4s(0.0416666667f) + r * (f4s(0.00833333333f) + r * f4s(0.00138888889f))))));
  const i4 e = (__builtin_convertvector(n, i4) + 127) << 23; const f4 y = p * (f4)e; return dead ? f4s(0.f) : y; }
INL f4 flog4(f4 x) {
  const i4 low = ~(x > f4s(1e-30f)); const i4 u = (i4)x; i4 e = ((u >> 23) & 255) - 127; f4 m = (f4)((u & 0x007fffff) | 0x3f800000);
  const i4 big = m > f4s(1.41421356f); m = big ? m * f4s(0.5f) : m; e = e - big; const f4 t = (m - f4s(1.f)) / (m + f4s(1.f)), t2 = t * t;
  const f4 y = f4s(2.f) * t * (f4s(1.f) + t2 * (f4s(0.333333333f) + t2 * (f4s(0.2f) + t2 * (f4s(0.142857143f) + t2 * f4s(0.111111111f))))) + __builtin_convertvector(e, f4) * f4s(0.693147181f);
  return low ? f4s(-69.0776f) : y; }
INL f4 fsin4(f4 x) {
  const f4 k = floor4(x * f4s(0.159154943f) + f4s(0.5f)); x = x - k * f4s(6.28318531f);
  const f4 a = x > f4s(1.57079633f) ? f4s(3.14159265f) - x : (x < f4s(-1.57079633f) ? f4s(-3.14159265f) - x : x), x2 = a * a;
  return a * (f4s(1.f) + x2 * (f4s(-0.166666667f) + x2 * (f4s(0.00833333333f) + x2 * (f4s(-0.000198412698f) + x2 * (f4s(2.75573192e-6f) + x2 * f4s(-2.50521084e-8f)))))); }
INL f4 fcos4(f4 x) { return fsin4(x + f4s(1.57079633f)); }
INL f4 ftanh4(f4 x) { const f4 e = fexp4(f4s(2.f) * x), y = (e - f4s(1.f)) / (e + f4s(1.f)); return x > f4s(9.f) ? f4s(1.f) : (x < f4s(-9.f) ? f4s(-1.f) : y); }
INL f4 db2lin4(f4 d) { return fexp4(d * f4s(0.115129255f)); }
INL f4 lin2db4(f4 x) { return f4s(8.68588964f) * flog4(x); }
// a block of samples: copied, or put into and taken out of a ring (M: its length - 1) in at most two pieces. Only n samples are written, never past them
INL void st4n(float* p, f4 v, i32 k) { if (k >= 4) st4(p, v); else for (i32 j = 0; j < k; j++) p[j] = v[j]; }
INL void cpy(float* d, const float* s, i32 n) { i32 i = 0; for (; i + 4 <= n; i += 4) st4(d + i, ld4(s + i)); for (; i < n; i++) d[i] = s[i]; }
INL void cpyG(float* d, const float* s, i32 n, float g) { const f4 G = f4s(g); i32 i = 0; for (; i + 4 <= n; i += 4) st4(d + i, ld4(s + i) * G); for (; i < n; i++) d[i] = s[i] * g; }
INL void mulG(float* d, const float* g, i32 n) { i32 i = 0; for (; i + 4 <= n; i += 4) st4(d + i, ld4(d + i) * ld4(g + i)); for (; i < n; i++) d[i] *= g[i]; }
INL void addTo(float* d, const float* s, i32 n) { i32 i = 0; for (; i + 4 <= n; i += 4) st4(d + i, ld4(d + i) + ld4(s + i)); for (; i < n; i++) d[i] += s[i]; }
INL void ringPut(float* b, u32 M, u32 w, const float* s, i32 n) { const u32 p = w & M; const i32 r = (i32)(M + 1u - p), k = n < r ? n : r; cpy(b + p, s, k); if (k < n) cpy(b, s + k, n - k); }
INL void ringGet(const float* b, u32 M, u32 w, float* d, i32 n) { const u32 p = w & M; const i32 r = (i32)(M + 1u - p), k = n < r ? n : r; cpy(d, b + p, k); if (k < n) cpy(d + k, b, n - k); }
INL float loudest(const float* L, const float* R, i32 n, float mx, float* sum) {   // of |left| + |right|; an invalid number shows only in the sum
  f4 m = f4s(mx), s = f4s(0.f); float t = 0.f; i32 i = 0; for (; i + 4 <= n; i += 4) { const f4 a = abs4(ld4(L + i)) + abs4(ld4(R + i)); m = max4(a, m); if (sum) s += a; }
  for (i32 k = 0; k < 4; k++) if (m[k] > mx) mx = m[k]; for (; i < n; i++) { const float a = fabsf_(L[i]) + fabsf_(R[i]); if (a > mx) mx = a; t += a; } if (sum) *sum = t + sum4(s); return mx; }
// rdBack's cubic, for any number at once: between x0 (now) and x1 (one step before), x of the way
template <class T> INL T cubic(T x2, T x1, T x0, T xm, T x) { return ((((x2 - xm) * 0.16666667f + (x0 - x1) * 0.5f) * x + (xm + x1) * 0.5f - x0) * x + x1 - xm * 0.33333333f - x0 * 0.5f - x2 * 0.16666667f) * x + x0; }
