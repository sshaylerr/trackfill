/* Turns a squeezed wave from a sound bank (.sf3: Ogg Vorbis) into 16-bit sound. A small program of its own, started when one is first needed.
   The decoder is stb_vorbis by Sean Barrett and others (public domain, or MIT: dsp/third/stb_vorbis.c); this gives it the little it needs to run without a system. */
typedef unsigned long size_t; typedef int i32; typedef unsigned int u32;
#define EX __attribute__((visibility("default"))) extern
#define NULL ((void*)0)
extern unsigned char __heap_base; static size_t top = 0;
/* memory is handed out in a row and given back all at once: one wave at a time */
static void* v_malloc(size_t n) { if (!top) top = (size_t)&__heap_base; const size_t a = (top + 15) & ~(size_t)15; top = a + n; const size_t have = __builtin_wasm_memory_size(0) * 65536; if (top > have && __builtin_wasm_memory_grow(0, (top - have + 65535) / 65536) == (size_t)-1) { top = a; return NULL; } return (void*)a; }
void* memcpy(void* d, const void* s, size_t n) { unsigned char* a = d; const unsigned char* b = s; while (n--) *a++ = *b++; return d; }
void* memset(void* d, int c, size_t n) { unsigned char* a = d; while (n--) *a++ = (unsigned char)c; return d; }
static int memcmp_(const void* x, const void* y, size_t n) { const unsigned char *a = x, *b = y; for (; n--; a++, b++) if (*a != *b) return *a - *b; return 0; }
static int abs_(int x) { return x < 0 ? -x : x; }
static double pow2i(int n) { union { double d; unsigned long long u; } z; if (n < -1022) return 0; if (n > 1023) n = 1023; z.u = (unsigned long long)(n + 1023) << 52; return z.d; }
static double ldexp_(double x, int n) { return x * pow2i(n); }
static double exp_(double x) { const double k = __builtin_floor(x * 1.4426950408889634 + .5), r = x - k * .6931471805599453; double t = 1, s = 1; for (int i = 1; i < 16; i++) { t *= r / i; s += t; } return s * pow2i((int)k); }
static double log_(double x) { union { double d; unsigned long long u; } z = { x }; int e = (int)((z.u >> 52) & 2047) - 1023; z.u = (z.u & 0xfffffffffffffull) | 0x3ff0000000000000ull; double m = z.d; if (m > 1.4142135623730951) { m *= .5; e++; } const double y = (m - 1) / (m + 1), w = y * y; double s = 0, t = y; for (int i = 1; i < 26; i += 2) { s += t / i; t *= w; } return 2 * s + e * .6931471805599453; }
static double pow_(double a, double b) { return a <= 0 ? 0 : exp_(b * log_(a)); }
static double sin_(double x) { const double k = __builtin_floor(x * .15915494309189535 + .5); x -= k * 6.283185307179586; const double q = x * x; double t = x, s = x; for (int i = 1; i < 14; i++) { t *= -q / ((2 * i) * (2 * i + 1)); s += t; } return s; }
static double cos_(double x) { return sin_(x + 1.5707963267948966); }
static void qsort_(void* b, size_t n, size_t w, int (*c)(const void*, const void*)) { unsigned char* a = b; for (size_t gap = n / 2; gap; gap /= 2) for (size_t i = gap; i < n; i++) for (size_t j = i; j >= gap && c(a + (j - gap) * w, a + j * w) > 0; j -= gap) for (size_t k = 0; k < w; k++) { const unsigned char t = a[(j - gap) * w + k]; a[(j - gap) * w + k] = a[j * w + k]; a[j * w + k] = t; } }
#define memcmp memcmp_
#define abs abs_
#define ldexp ldexp_
#define exp exp_
#define log log_
#define pow pow_
#define sin sin_
#define cos cos_
#define floor __builtin_floor
#define qsort qsort_
#define assert(x) ((void)0)
#define alloca __builtin_alloca
#define STB_VORBIS_NO_STDIO
#define STB_VORBIS_NO_PUSHDATA_API
#define STB_VORBIS_NO_CRT
#define STB_VORBIS_NO_INTEGER_CONVERSION
#define STB_VORBIS_MAX_CHANNELS 2
#include "third/stb_vorbis.c"
static stb_vorbis* vb; static i32 vch;
EX unsigned char* vb_in(i32 n) { top = 0; vb = 0; return n > 0 && n < 1 << 28 ? (unsigned char*)v_malloc((size_t)n + 16) : 0; }   /* room for a wave's bytes; what the last one used is free again */
EX i32 vb_open(const unsigned char* p, i32 n) { int err = 0; vb = 0; for (i32 k = 1; k <= 16 && !vb; k *= 4) { stb_vorbis_alloc a = { (char*)v_malloc((size_t)k << 20), k << 20 }; if (!a.alloc_buffer) return -1; vb = stb_vorbis_open_memory(p, n, &err, &a); if (err != VORBIS_outofmem) break; }   /* its working room: 1 MB does for ordinary files */
  if (!vb) return -1; vch = stb_vorbis_get_info(vb).channels; return (i32)stb_vorbis_stream_length_in_samples(vb); }
EX i32 vb_channels(void) { return vb ? vch : 0; }
EX i32 vb_rate(void) { return vb ? (i32)stb_vorbis_get_info(vb).sample_rate : 0; }
EX short* vb_out(i32 n) { return (short*)v_malloc((size_t)n * 2 + 64); }
EX i32 vb_read(short* o, i32 n) { i32 at = 0; if (!vb) return 0; while (at < n) { float** f; const int k = stb_vorbis_get_frame_float(vb, 0, &f); if (k <= 0) break; for (int i = 0; i < k && at < n; i++, at++) { float x = vch > 1 ? (f[0][i] + f[1][i]) * .5f : f[0][i]; x *= 32768.f; o[at] = x > 32767.f ? 32767 : x < -32768.f ? -32768 : (short)(x < 0 ? x - .5f : x + .5f); } } return at; }
