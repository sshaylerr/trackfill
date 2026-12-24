/* ================= synth: one shared frame, swappable engines (this pass: Analog) =================
   A pad becomes a synth when the host turns its patch on. Voices render into the pad's channel like sample voices,
   so every channel feature (filter, inserts, sends, freeze) works unchanged.

   Per voice: engine oscillators → sub split (key-tracked LR4 high-pass) → filter (with drive and feedback)
              + sub oscillator (through the matching all-pass, so the low end sums cleanly) + noise crunch → amp.
   Control rate: modulation, envelopes, LFOs and filter coefficients update once per render call (16 samples);
   the amp envelope is interpolated per sample so nothing zippers. Parameters are 0..1 inside the engine. */
#include "syn_params.h"

enum { NSV = 32, NROUTE = 32, LFOT = 256, MAXUNI = 7, CMB = 2048 };
struct Route { i32 src, dst, curve, via; float amt; };
struct FxRoute { i32 src, slot, prm, curve, via; float amt; };   // a synth source onto one of the pad's insert effects
enum { NFXR = 16 };
struct Grain { double pos; float inc, t, len, gl, gr; i32 on; };
enum { NGRAIN = 24, GRAIN_CAP = 128 };
struct Zone { float root, lo, hi, vlo, vhi, g; u32 st, en, ls, le; };
enum { NZONE = 48 };
// FX engine's Space: a small four-line feedback delay network per pad, shared by its voices (made only when a pad first uses it)
enum { XRV_N = 4, XRV_MAX = 4096, XAPL = 1024 };
struct XVerb { float d[XRV_N][XRV_MAX]; float ap[2][XAPL]; float lp[XRV_N], sL[MAXN], sR[MAXN]; i32 w, aw[2], quiet, live; };
struct Patch {
  float cn[NSP], cv[NSP];   // each setting as it was last worked out, and what it came to (spP)
  i32 isid, inz; Zone iz[NZONE];   // instrument: one sample, its zones
  i32 gsrc;    // granular source (an engine sample id; 0: none)
  i32 wt[2];   // wavetable ids for oscillators A and B (0: none)
  float p[NSP]; float lfo[4][LFOT]; Route r[NROUTE]; i32 nr, on, mode, poly; float glide;
  float gph[4], gval[4];            // free-running LFOs: one shared phase per pad
  FxRoute fr[NFXR]; i32 nfr, scOn; u32 scAge; float sc[NSRC];   // routes onto the pad's effects; the sources as the newest voice sees them
  i32 gen;   // which design of the synth the patch was made with (0: before 2026-12-24; those keep the sound they had)
  i32 alt; u32 rng; i32 used[NSP]; u32 srcUsed; XVerb* xr;   // srcUsed: bit per source that any route reads (unused LFOs and envelopes are skipped)  // used: which parameters have a modulation route
};
struct Jump { float r[4], i[4]; };   // jumps being smoothed (see jumpAdd)
struct SVoice {
  i32 on, pad, tag, held, mono, dly; u32 age; double relIn;   // dly: samples into its first block before the voice starts (sample-accurate starts)      // relIn: samples until the gate closes (< 0: held until released)
  float semi, semiT, vel, rnd, alt;                         // semi: current pitch (glides toward semiT)
  u32 ph[3][MAXUNI], sph, bph; float dr[3], drT[3];           // phases as whole numbers (see phU)
  i32 st[3]; float ev[3], et[3], ef[3], ampPrev;            // envelopes: stage, value, time in stage, value when the stage began
  float lph[4], lv[4], ls[4]; i32 ldone[4];                 // LFOs: phase, value, smoothed value, one-shot finished
  float m[NSP];                                             // this voice's parameters after modulation
  // DSP state (2 channels: unison spread makes a voice stereo)
  float fz[4][2], fhp[2], fs1[2], fs2[2];                   // filter (each: both sides)
  float hp1[2][2], hp2[2][2], ap[2];                        // sub split high-pass (two biquads, each both sides), sub all-pass
  float nzlp, nzhp[2], nzx1, fb[2], fmz;                    // crunch tone, crunch high-pass (svf), ADAA memory, feedback, FM smoothing
  // FM engine: operator phases, sample-and-hold noise, op 4 feedback memory, filter-mode state, operator envelopes
  u32 fph[4][MAXUNI]; float fnz[4][MAXUNI], ffm[MAXUNI][2], fsv[4][MAXUNI][2];
  u32 wph[2][MAXUNI]; float wlast[2][MAXUNI];
  Grain gr[NGRAIN]; double gph; float gtm; u32 grng;   // granular: grains, playhead (source frames), time to the next grain   // wavetable: phases, last outputs (for FM, AM and Ring between the oscillators)
  i32 ost[4]; float oev[4], oet[4], oef[4], oamp[4];
  // Sub engine: time since the note began (pitch drop), phase, crossover low-pass (clean sub, mono) and high-pass + tone (per channel), click
  u32 suph; float sut, slo[4], shi[2][4], sto[2][2], ckz; i32 ckn;
  i32 izn, idone, iwr[2]; double ipos[2]; float ilp[2];
  // FX engine: sweep clock and raw progress, motion phase, level, tone phases (unison) and sub, noise colour and band filters, wobble filter, grit hold, the hit
  u32 xop[4], xsub; float xt, xx, xwp, xg, xnl[2], xnh[2], xbz[2][2], xwz[2][2], xq[2], xht, xhp, xhz[2][2]; i32 xhc, xpend, xend, xhit;   // Instrument: zone, read positions (second one for Width), velocity tone filter
  i32 os; HP1 od; Jump syj[MAXUNI]; float flx[2], g0, oinc[4], ff2[MAXUNI][2];   // at twice the rate, and its way back down; jumps being smoothed (hard sync); the drive's last input; the filter's last cutoff; the FM operators' steps; two more samples of feedback
  float cmb[2][CMB]; i32 cw;
};
static Patch* pat[NPAD];
static SVoice sv[NSV];
static u32 svAge = 0, svRng = 0x2545f491u;

// a phase is a whole number, a full turn being 2^32: it wraps by itself, never drifts, and says where in a table it is
static inline u32 phU(float x) { return (u32)(long long)((double)x * 4294967296.0); }
static inline float phF(u32 p) { return (float)(i32)(p >> 8) * 5.9604645e-8f; }
static inline float spPhys(i32 i, float n) {   // must match tfSynPhys in host.js
  switch (spKind[i]) {
    case 1: return expmap(n, spA[i], spB[i]);
    case 2: case 3: return floorf_(spA[i] + (spB[i] - spA[i]) * n + 0.5f);
    case 5: return db2lin(linmap(n, spA[i], spB[i]));
    default: return linmap(n, spA[i], spB[i]);
  }
}
// the same, worked out again only when it has moved: most stand still from block to block
static inline float spP(Patch* P, i32 i, float n) { if (n == P->cn[i]) return P->cv[i]; const float v = spPhys(i, n); P->cn[i] = n; P->cv[i] = v; return v; }
static Patch* patch(i32 pad) {
  if (pad < 0 || pad >= NPAD) return 0;
  if (!pat[pad]) { pat[pad] = (Patch*)tf_malloc(sizeof(Patch)); if (!pat[pad]) return 0; zero(pat[pad], sizeof(Patch)); pat[pad]->rng = 0x9e3779b9u + pad; pat[pad]->poly = 8; for (i32 i = 0; i < NSP; i++) pat[pad]->cn[i] = -1.f; }
  return pat[pad];
}
EX void tf_syn_on(i32 pad, i32 on) { Patch* P = patch(pad); if (P) { P->on = on & 1; P->gen = (on >> 8) & 15; } if (!on) for (i32 v = 0; v < NSV; v++) if (sv[v].on && sv[v].pad == pad) sv[v].on = 0; }
EX void tf_syn_param(i32 pad, i32 i, float v) { Patch* P = patch(pad); if (P && i >= 0 && i < NSP) P->p[i] = sane(v, 0.f, 1.f, 0.f); }
EX float* tf_syn_lfo(i32 pad, i32 k) { Patch* P = patch(pad); return P && k >= 0 && k < 4 ? P->lfo[k] : 0; }
EX void tf_syn_ins(i32 pad, i32 sid, i32 nz) { Patch* P = patch(pad); if (!P) return; P->isid = sid > 0 && sid < NSAMP && samp[sid].d ? sid : 0; P->inz = nz < 0 ? 0 : (nz > NZONE ? NZONE : nz); }
EX void tf_syn_zone(i32 pad, i32 k, float root, float lo, float hi, float vlo, float vhi, u32 st, u32 en, u32 ls, u32 le, float g) { Patch* P = patch(pad); if (!P || k < 0 || k >= NZONE) return;
  Zone* z = &P->iz[k]; z->root = root; z->lo = lo; z->hi = hi; z->vlo = vlo; z->vhi = vhi; z->st = st; z->en = en; z->ls = ls; z->le = le; z->g = sane(g, 0.f, 8.f, 1.f); }
EX void tf_syn_voice(i32 pad, i32 mode, i32 poly, float glide) { Patch* P = patch(pad); if (!P) return; P->mode = mode < 0 || mode > 2 ? 0 : mode; P->poly = poly < 1 ? 1 : (poly > NSV ? NSV : poly); P->glide = sane(glide, 0.f, 10.f, 0.f); }
EX void tf_syn_routes(i32 pad, i32 n) { Patch* P = patch(pad); if (!P) return; P->nr = n < 0 ? 0 : (n > NROUTE ? NROUTE : n); for (i32 i = 0; i < NSP; i++) P->used[i] = 0; P->srcUsed = 0; }
EX void tf_syn_route(i32 pad, i32 k, i32 src, i32 dst, float amt, i32 curve, i32 via) {
  Patch* P = patch(pad); if (!P || k < 0 || k >= NROUTE || src < 0 || src >= NSRC || dst < 0 || dst >= NSP) return;
  Route* r = &P->r[k]; r->src = src; r->dst = dst; r->amt = sane(amt, -1.f, 1.f, 0.f); r->curve = curve < 0 || curve > 3 ? 0 : curve; r->via = via >= 0 && via < NSRC ? via : -1; P->used[dst] = 1; P->srcUsed |= 1u << src; if (r->via >= 0) P->srcUsed |= 1u << r->via;
}
// routes from the synth's sources onto the pad's own insert effects (sent after tf_syn_routes, which clears the used sources)
EX void tf_syn_fxroutes(i32 pad, i32 n) { Patch* P = patch(pad); if (!P) return; P->nfr = n < 0 ? 0 : (n > NFXR ? NFXR : n); }
EX void tf_syn_fxroute(i32 pad, i32 k, i32 src, i32 slot, i32 prm, float amt, i32 curve, i32 via) {
  Patch* P = patch(pad); if (!P || k < 0 || k >= NFXR || src < 0 || src >= NSRC || slot < 0 || slot >= NSLOT || prm < 0 || prm >= NPARAM) return;
  FxRoute* r = &P->fr[k]; r->src = src; r->slot = slot; r->prm = prm; r->amt = sane(amt, -1.f, 1.f, 0.f); r->curve = curve < 0 || curve > 3 ? 0 : curve; r->via = via >= 0 && via < NSRC ? via : -1;
  P->srcUsed |= 1u << src; if (r->via >= 0) P->srcUsed |= 1u << r->via; }
EX float tf_syn_map(i32 i, float n) { return i >= 0 && i < NSP ? spPhys(i, n) : 0.f; }   // for the tests

/* ---------- voices ---------- */
// a One-shot envelope ignores the release until its attack and decay are done
static const i32 envSync[3] = { SP_AY, SP_2Y, SP_3Y }, envMode[3] = { SP_AM, SP_2M, SP_3M }, envRate[3] = { SP_AL, SP_2L, SP_3L };
static void svRelease(SVoice* v) { if (!v->on || !v->held) return; v->held = 0; const Patch* P = pat[v->pad]; for (i32 e = 0; e < 3; e++) { if (P && v->st[e] < 2 && disc(P->p[envMode[e]], 3) == 2) continue; v->st[e] = 3; v->et[e] = 0; v->ef[e] = v->ev[e]; } for (i32 k = 0; k < 4; k++) { v->ost[k] = 3; v->oet[k] = 0; v->oef[k] = v->oev[k]; } }
static inline i32 isFxEng(const Patch* P) { return disc(P->p[SP_ENG], NENG) == 6; }
// the FX engine runs its own amp envelope: a 3 ms fade in, full while it plays, then Tail to fade out
static void xEnv(float* m) { m[SP_AA] = 0.181f; m[SP_AD] = 0.5f; m[SP_AS] = 1.f; m[SP_AR] = m[SP_XTT]; m[SP_AC] = 0.5f; m[SP_AK] = 0.25f; }
// a note let go: a one-shot sweep plays to its end first (then lets go itself)
static void svGate(SVoice* v) { const Patch* P = v->on ? pat[v->pad] : 0;
  if (P && v->held && isFxEng(P) && disc(P->p[SP_XPL], 2) && disc(P->p[SP_XSM], 3) != 2 && !v->xend) { v->xpend = 1; return; } svRelease(v); }
static void svKill(SVoice* v) { if (!v->on) return; svRelease(v); v->ef[0] = v->ev[0]; v->st[0] = 4; v->et[0] = 0; }   // stage 4: quick 3 ms fade (stolen or replaced)
/* The newer design runs a voice at twice the rate when something in it bends the wave (drive, a resonant ladder, FM, warps), so what lands above
   20 kHz is filtered off instead of folding back as false tones. The Sub and FX engines and the comb filter stay at the normal rate: they don't need it. */
static i32 synTwice(const Patch* P) {
  if (P->gen < 2) return 0; const float* p = P->p; const i32 eng = disc(p[SP_ENG], NENG), flt = disc(p[SP_FLT], 10); if (eng == 4 || eng == 6 || flt == 6) return 0;
  if (p[SP_DRV] > 0.02f || P->used[SP_DRV]) return 1; if (flt >= 2 && flt <= 4) return 1;
  if (eng == 0) return p[SP_O2M] > 0.001f || P->used[SP_O2M];
  if (eng == 1) return p[SP_FMD] > 0.001f || p[SP_FFB] > 0.001f || P->used[SP_FMD] || P->used[SP_FFB];
  if (eng == 2) for (i32 o = 0; o < 2; o++) { const i32 b = SP_WAP + o * WSTRIDE; if (disc(p[b + 5], NWARP) && (p[b + 6] > 0.001f || P->used[b + 6])) return 1; }
  return 0; }
EX i32 tf_syn_note(i32 pad, i32 delay, float semi, float vel, float gate, i32 tag, i32 chordN) {
  Patch* P = patch(pad); if (!P || !P->on) return -1;
  i32 mode = chordN > 0 ? 0 : P->mode;
  // legato: hand the held note the new pitch (it glides there) without restarting envelopes
  if (mode == 2) for (i32 i = 0; i < NSV; i++) { SVoice* v = &sv[i]; if (v->on && v->pad == pad && v->held) { v->semiT = semi; v->tag = tag; v->relIn = gate >= 0.f ? gate * SR + delay : -1.0; v->vel = sane(vel, 0.f, 1.f, .8f); return i; } }
  float from = semi; i32 hadPrev = 0;
  if (mode >= 1) for (i32 i = 0; i < NSV; i++) { SVoice* v = &sv[i]; if (v->on && v->pad == pad) { if (!hadPrev || v->age > 0) { from = v->semi; hadPrev = 1; } svKill(v); } }
  else { // poly: keep at most 'poly' (or the chord size) held voices on this pad
    i32 keep = P->poly > chordN ? P->poly : chordN; for (;;) { i32 n = 0, old = -1; u32 oa = 0xffffffffu;
      for (i32 i = 0; i < NSV; i++) { SVoice* v = &sv[i]; if (v->on && v->pad == pad && v->st[0] < 3) { n++; if (v->age < oa) { oa = v->age; old = i; } } }
      if (n < keep || old < 0) break; svKill(&sv[old]); } }
  // a free slot, or steal the quietest released voice, or the oldest
  i32 slot = -1; for (i32 i = 0; i < NSV; i++) if (!sv[i].on) { slot = i; break; }
  if (slot < 0) { float q = 9.f; for (i32 i = 0; i < NSV; i++) if (sv[i].st[0] >= 3 && sv[i].ev[0] < q) { q = sv[i].ev[0]; slot = i; } }
  if (slot < 0) { u32 oa = 0xffffffffu; for (i32 i = 0; i < NSV; i++) if (sv[i].age < oa) { oa = sv[i].age; slot = i; } }
  SVoice* v = &sv[slot];
  // reset everything but the comb buffers (cleared lazily when the comb filter is chosen)
  __builtin_memset(v, 0, (char*)&v->cmb - (char*)v); if (disc(P->p[SP_FLT], 7) == 6) zero(v->cmb, sizeof(v->cmb));
  v->on = 1; v->pad = pad; v->tag = tag; v->held = 1; v->age = ++svAge; v->relIn = gate >= 0.f ? gate * SR + delay : -1.0;
  v->semiT = semi; v->semi = (mode >= 1 && hadPrev && P->glide > 0.f) ? from : semi; v->vel = sane(vel, 0.f, 1.f, .8f);
  v->rnd = frnd(&P->rng); P->alt = !P->alt; v->alt = P->alt ? 1.f : -1.f;
  for (i32 i = 0; i < NSP; i++) v->m[i] = P->p[i];
  if (isFxEng(P)) { xEnv(v->m); for (i32 u = 0; u < 4; u++) v->xop[u] = phU((frnd(&svRng) + 1.f) * 0.5f); v->xsub = phU((frnd(&svRng) + 1.f) * 0.5f); }   // stacked voices start scattered, so they never add up in phase
  // start phases: each oscillator's own setting, scattered per note (and per unison voice) by Random
  const float rph = P->p[SP_RPH]; auto st = [&](float base, i32 fj) { const float r = P->p[fj] > 0.5f ? 1.f : rph; float x = base + (r > 0.f ? r * (frnd(&svRng) + 1.f) * 0.5f : 0.f); return x - floorf_(x); };   // Free (fj) starts that oscillator anywhere
  const i32 PHO[3] = { SP_O1H, SP_O2H, SP_O3H }, PHW[2] = { SP_WA9, SP_WB9 }, PHF[4] = { SP_F1H, SP_F2H, SP_F3H, SP_F4H };
  const i32 FJO[3] = { SP_O1J, SP_O2J, SP_O3J }, FJW[2] = { SP_WAJ, SP_WBJ }, FJF[4] = { SP_F1J, SP_F2J, SP_F3J, SP_F4J };
  // unison voices start at fixed offsets (every note starts the same), chosen so the stack sums like independent voices through the low harmonics:
  // all in phase they add up to a burst on each note; evenly spread they cancel the fundamental
  static const float UPH[8][7] = { { 0 }, { 0 }, { 0, 0.008f }, { 0, 0.5715f, 0.8571f }, { 0, 0.7692f, 0.9230f, 0.3076f }, { 0, 0.5541f, 0.3344f, 0.3304f, 0.4388f },
    { 0, 0.1751f, 0.4117f, 0.4709f, 0.1777f, 0.0586f }, { 0, 0.5706f, 0.8060f, 0.6183f, 0.9046f, 0.6195f, 0.1435f } };
  const i32 nU = (i32)spP(P, SP_UNI, P->p[SP_UNI]); const float* uph = UPH[nU < 1 ? 1 : nU > 7 ? 7 : nU];
  auto us = [&](i32 u) { return uph[u]; };
  for (i32 o = 0; o < 3; o++) { for (i32 u = 0; u < MAXUNI; u++) { float x = st(P->p[PHO[o]], FJO[o]) + us(u); v->ph[o][u] = phU(x - floorf_(x)); } v->dr[o] = v->drT[o] = 0.f; }
  for (i32 o = 0; o < 2; o++) for (i32 u = 0; u < MAXUNI; u++) { float x = st(P->p[PHW[o]], FJW[o]) + us(u); v->wph[o][u] = phU(x - floorf_(x)); }
  for (i32 k = 0; k < 4; k++) for (i32 u = 0; u < MAXUNI; u++) v->fph[k][u] = phU(st(P->p[PHF[k]], FJF[k]));
  { const i32 so = disc(P->p[SP_SBO], 3); v->sph = phU(st(P->p[SP_O1H] * (so == 2 ? 0.25f : so == 1 ? 0.5f : 1.f), SP_O1J)); }   // the sub runs 0, 1 or 2 octaves under osc 1: the same share of its phase keeps them lined up
  for (i32 k = 0; k < 4; k++) { v->lph[k] = P->p[SP_L1P + k * 6]; v->ldone[k] = 0; }
  if (disc(P->p[SP_SUP], 2)) v->suph = phU((frnd(&svRng) + 1.f) * 0.5f);
  v->izn = -1; if (P->isid && P->inz) {   // instrument: the zone for this key and velocity (or the nearest root), started at Start
    const Samp* S = &samp[P->isid]; float best = 1e9f; const float vv = sane(vel, 0.f, 1.f, .8f);
    for (i32 k = 0; k < P->inz; k++) { const Zone* z = &P->iz[k]; const i32 inV = vv >= z->vlo - 1e-4f && vv <= z->vhi + 1e-4f; if (!inV) continue;
      const float d = (semi >= z->lo && semi <= z->hi) ? -1.f : fabsf_(semi - z->root); if (d < best) { best = d; v->izn = k; } }
    if (v->izn >= 0 && S->d) { const Zone* z = &P->iz[v->izn]; const float off = P->p[SP_IST] * minf(0.5f * S->sr, (float)(z->en - z->st) * 0.5f); v->ipos[0] = v->ipos[1] = z->st + off; } }
  v->gtm = 0.f; v->grng = 0x9e3779b9u ^ (svAge * 2654435761u); v->gph = -1.0;
  v->ampPrev = 0.f; v->os = synTwice(P); v->dly = delay > 0 ? (delay < MAXN ? delay : MAXN - 1) : 0;   // it starts exactly where the sequencer put it within the block
  return slot;
}
static void synTagRelease(i32 tag) { for (i32 i = 0; i < NSV; i++) if (sv[i].on && sv[i].tag == tag) svGate(&sv[i]); }
static void synReset() { for (i32 i = 0; i < NSV; i++) sv[i].on = 0; }
static void synChRelease(i32 pad) { for (i32 i = 0; i < NSV; i++) if (sv[i].on && sv[i].pad == pad) svRelease(&sv[i]); }
static void synReleaseAll() { for (i32 i = 0; i < NSV; i++) svRelease(&sv[i]); }
static i32 synVoices() { i32 n = 0; for (i32 i = 0; i < NSV; i++) n += sv[i].on; return n; }

/* ---------- oscillators: band-limited with polyBLEP ---------- */
static inline float blep(float t, float dt) {
  if (t < dt) { t /= dt; return t + t - t * t - 1.f; }
  if (t > 1.f - dt) { t = (t - 1.f) / dt; return t * t + t + t + 1.f; }
  return 0.f;
}
static inline float oscWave(i32 w, float ph, float dt, float pw) {
  switch (w) {
    case 0: return fsin(6.28318531f * ph);
    case 1: { float x = ph < 0.5f ? 4.f * ph - 1.f : 3.f - 4.f * ph; return x; }
    case 2: return 2.f * ph - 1.f - blep(ph, dt);
    case 3: pw = 0.5f; /* fall through */
    default: { float y = ph < pw ? 1.f : -1.f; y += blep(ph, dt); float t2 = ph - pw; if (t2 < 0) t2 += 1.f; y -= blep(t2, dt); return y; }
  }
}

/* ---------- band-limited saw and triangle tables: one per half-octave, each holding the harmonics that stay below SR − 20 kHz (anything above
   Nyquist folds back above 20 kHz, out of hearing). Square and pulse are two saws a width apart, which also leaves them without DC. ---------- */
enum { BLL = 2048, BLN = 21 };
static float* blTab[2][BLN]; static i32 blReady = 0; static float blTop0 = 0.f, blSR = 0.f;
static void blInit() {
  if (blSR != SR) { blSR = SR; blTop0 = (1.f - 20000.f / SR) / 1023.f; }
  if (blReady) return;
  for (i32 w = 0; w < 2; w++) for (i32 b = 0; b < BLN; b++) { blTab[w][b] = (float*)tf_malloc((BLL + 1) * 4); if (!blTab[w][b]) return; }
  blReady = 1;
  i32 H[BLN]; for (i32 b = 0; b < BLN; b++) { double h = 1023.0; for (i32 k = 0; k < b; k++) h *= 0.70710678; H[b] = (i32)h < 1 ? 1 : (i32)h; }
  for (i32 i = 0; i < BLL; i++) { const double x = 6.283185307179586 * i / BLL; double c1, s1; { float cf, sf; sf = fsin((float)x); cf = fsin((float)x + 1.5707963f); s1 = sf; c1 = cf; const double nr = 1.0 / __builtin_sqrt(s1 * s1 + c1 * c1); s1 *= nr; c1 *= nr; }
    double sk = 0, ck = 1, saw = 0, tri = 0; i32 b = BLN - 1;
    for (i32 k = 1; k <= 1023; k++) { const double ns = sk * c1 + ck * s1, nc = ck * c1 - sk * s1; sk = ns; ck = nc;
      saw -= sk / k; if (k & 1) tri -= ck / ((double)k * k);
      while (b >= 0 && H[b] == k) { blTab[0][b][i] = (float)(saw * 0.63661977); blTab[1][b][i] = (float)(tri * 0.81056947); b--; } }
    while (b >= 0) { blTab[0][b][i] = (float)(saw * 0.63661977); blTab[1][b][i] = (float)(tri * 0.81056947); b--; } }
  for (i32 w = 0; w < 2; w++) for (i32 b = 0; b < BLN; b++) blTab[w][b][BLL] = blTab[w][b][0];
}
static inline i32 blBand(float inc) {   // the smallest band whose top reaches inc (2·log2 from the float's bits)
  float r = inc / blTop0; if (r <= 1.f) return 0; union { float f; u32 u; } q; q.f = r; const i32 e = (i32)((q.u >> 23) & 255) - 127; q.u = (q.u & 0x7fffff) | 0x3f800000u;
  const i32 b = 2 * e + (q.f == 1.f ? 0 : q.f <= 1.41421356f ? 1 : 2); return b < BLN ? b : BLN - 1; }
static inline float blRead(const float* t, float ph) { const float p = ph * BLL; const i32 i = (i32)p; const float f = p - i; return t[i] + (t[i + 1] - t[i]) * f; }
static inline const float* blFor(i32 w, float dt) { return blReady && w >= 1 ? blTab[w == 1][blBand(dt)] : 0; }   // once per block per oscillator
static inline float oscBL(i32 w, float ph, const float* t, float pw) {
  if (!t) return w == 0 ? fsin(6.28318531f * ph) : oscWave(w, ph, 0.01f, pw);
  if (w <= 2) return blRead(t, ph);
  if (w == 3) pw = 0.5f; float q = ph - pw; if (q < 0.f) q += 1.f; return blRead(t, q) - blRead(t, ph);
}

/* ---------- jumps and corners ----------
   A wave that starts again in the middle of its cycle (hard sync) jumps, and a plain jump folds back as false tones. So each one is drawn
   as a steep analog low-pass would let it through: what that filter's step response still has to go is added over the next samples. The filter is an
   eighth-order elliptic one (flat to 0.41 of the sample rate, -80 dB from 0.58, so what does fold lands above 20 kHz), split into its four ringing pairs. */
static const float JPR[4] = { -0.976512743f, -0.694831531f, -0.367164308f, -0.109964895f }, JPI[4] = { 0.658057592f, 1.73873919f, 2.37037954f, 2.63621261f };       // its poles, per sample
static const float JAR[4] = { -1.81589841f, 0.983545616f, -0.128168649f, -0.0393773984f }, JAI[4] = { 1.68518202f, 0.376654085f, -0.360991269f, 0.0885776308f };      // a jump of one
static const float JBR[4] = { 2.07858039f, -0.00812756624f, -0.140545082f, 0.0341639663f }, JBI[4] = { -0.324989523f, -0.562418062f, 0.0758409289f, 0.0135120215f };   // a corner of one per sample
static const float JER[4] = { 0.297976571f, -0.0834366008f, -0.49670838f, -0.783873916f }, JEI[4] = { 0.230335054f, 0.492135729f, 0.482812888f, 0.43372437f };         // one sample further on
static inline void jumpAdd(Jump* j, float d, float dv, float ds) {   // a jump of dv and a corner of ds, d samples before the next sample
  for (i32 k = 0; k < 4; k++) { const float e = fexp(JPR[k] * d), c = e * fcos(JPI[k] * d), s = e * fsin(JPI[k] * d), a = dv * JAR[k] + ds * JBR[k], b = dv * JAI[k] + ds * JBI[k]; j->r[k] += a * c - b * s; j->i[k] += a * s + b * c; } }
static inline float jumpNext(Jump* j) { const f4 r = ld4(j->r), i = ld4(j->i), a = ld4(JER), b = ld4(JEI); st4(j->r, r * a - i * b); st4(j->i, r * b + i * a); return ((r[0] + r[1]) + r[2]) + r[3]; }
// the analog waves drawn plainly, and the jumps and corners a stretch of the cycle passes: from p, len long, ending dEnd samples before the next sample
static inline float rawWave(i32 w, float p, float pw) { switch (w) { case 0: return fsin(6.28318531f * p); case 1: return p < 0.5f ? 4.f * p - 1.f : 3.f - 4.f * p; case 2: return 2.f * p - 1.f; case 3: pw = 0.5f; default: return p < pw ? 2.f - 2.f * pw : -2.f * pw; } }
static inline float rawSlope(i32 w, float p) { return w == 0 ? 6.28318531f * fcos(6.28318531f * p) : w == 1 ? (p < 0.5f ? 4.f : -4.f) : w == 2 ? 2.f : 0.f; }
static inline void rawMove(Jump* j, i32 w, float p, float len, float inc, float dEnd, float pw) {
  const float q = p + len, r = 1.f / inc; auto at = [&](float x) { return dEnd + (q - x) * r; };
  if (w == 2) { if (q >= 1.f) jumpAdd(j, at(1.f), -2.f, 0.f); }
  else if (w == 1) { if (p < 0.5f && q >= 0.5f) jumpAdd(j, at(0.5f), 0.f, -8.f * inc); if (q >= 1.f) jumpAdd(j, at(1.f), 0.f, 8.f * inc); }
  else if (w >= 3) { if (w == 3) pw = 0.5f; if (p < pw && q >= pw) jumpAdd(j, at(pw), -2.f, 0.f); if (q >= 1.f) { jumpAdd(j, at(1.f), 2.f, 0.f); if (q >= 1.f + pw) jumpAdd(j, at(1.f + pw), -2.f, 0.f); } } }

/* ---------- FM operator waves: tables (1024 points), band-limited ones mip-mapped by octave ---------- */
enum { FTL = 1024, FMIP = 8 };
static float* fmTab[NFMWAVE][FMIP]; static i32 fmReady = 0;
static void fmInit() {
  if (fmReady) return; fmReady = 1;
  for (i32 w = 0; w < NFMWAVE; w++) { const i32 mip = w >= 2 && w <= 4;   // triangle, saw, square: one table per octave of allowed harmonics
    for (i32 l = 0; l < (mip ? FMIP : 1); l++) { float* t = (float*)tf_malloc((FTL + 1) * 4); if (!t) return; i32 maxH = 256 >> l; float pk = 0;
      for (i32 i = 0; i <= FTL; i++) { const float ph = (float)(i % FTL) / FTL, a = 6.28318531f * ph; float y = 0;
        switch (w) {
          case 0: y = fsin(a); break;
          case 1: y = floorf_(fsin(a) * 7.f + 0.5f) / 7.f; break;                                            // digital: 4-bit steps (deliberately gritty)
          case 2: for (i32 h = 1; h <= maxH; h += 2) y += ((h >> 1) & 1 ? -1.f : 1.f) * fsin(a * h) / (float)(h * h); break;
          case 3: for (i32 h = 1; h <= maxH; h++) y += fsin(a * h) / (float)h; break;
          case 4: for (i32 h = 1; h <= maxH; h += 2) y += fsin(a * h) / (float)h; break;
          case 5: y = fsin(a) + 0.5f * fsin(2.f * a); break;
          case 6: y = fsin(a) + 0.5f * fsin(3.f * a); break;
          case 7: y = fsin(a) + fsin(2.f * a) / 2.f + fsin(3.f * a) / 3.f; break;
          case 8: y = fsin(a) + fsin(3.f * a) / 3.f + fsin(5.f * a) / 5.f; break;
          default: y = 0.f; }
        t[i] = y; if (fabsf_(y) > pk) pk = fabsf_(y); }
      if (pk > 0.f) for (i32 i = 0; i <= FTL; i++) t[i] /= pk;
      for (i32 l2 = l; l2 < FMIP; l2++) fmTab[w][l2] = t; } }   // single-table waves share one table for every level
}
static inline float fexp2Fast(float x) {   // 2^x, about 0.01% error: plenty for an audio-rate cutoff sweep
  x = clampf(x, -30.f, 30.f); float fl = floorf_(x), f = x - fl; float p = 1.f + f * (0.69606564f + f * (0.22449433f + f * 0.07944023f));
  union { float f; i32 i; } u; u.f = p; u.i += (i32)fl << 23; return u.f; }
static inline float fmLook(const float* t, float ph) { float x = ph * FTL; i32 i = (i32)x; float fr = x - i; return t[i] + (t[i + 1] - t[i]) * fr; }
static void opEnvStep(SVoice* v, i32 k, const float* m, i32 b, float dt) { Patch* P = pat[v->pad];
  float A = spP(P, b + 9, m[b + 9]), D = spP(P, b + 10, m[b + 10]), S = m[b + 11], R = spP(P, b + 12, m[b + 12]);
  float& x = v->oev[k]; float& t = v->oet[k]; i32& st = v->ost[k]; t += dt;
  switch (st) {
    case 0: if (t >= A) { st = 1; t -= A; x = 1.f; } else { x = v->oef[k] + (1.f - v->oef[k]) * (t / A); break; } /* fall through */
    case 1: if (t >= D) { st = 2; x = S; } else x = 1.f + (S - 1.f) * curve_frac(t / D, -0.6f); break;
    case 2: x = S; break;
    case 3: x = t >= R ? 0.f : v->oef[k] * (1.f - curve_frac(t / R, -0.6f)); if (t >= R) st = 5; break;
    default: x = 0.f;
  }
}

/* ---------- wavetables: prepared by the host (seventeen band limits, two per octave, plus each frame's fundamental) ---------- */
enum { NWT = 48, WTLV = 17, WTN = 2048 };
struct WTab { i32 F; float* lv[WTLV]; float* fund; };
static WTab wtab[NWT];
static inline i32 wtLenL(i32 l) { const i32 n = WTN >> (l >> 1); return n < 256 ? 256 : n; }   // samples per cycle at each band limit, and its harmonics (js/wavetables.js wtLen, wtHarm)
static inline i32 wtHarm(i32 l) { const i32 h = 512 >> (l >> 1); return l & 1 ? (h * 181) >> 8 : h; }
EX i32 tf_wt_new(i32 F) {
  if (F < 1 || F > 64) return 0; i32 id = 0; for (i32 i = 1; i < NWT; i++) if (!wtab[i].F) { id = i; break; } if (!id) return 0;
  WTab* t = &wtab[id]; for (i32 l = 0; l < WTLV; l++) { t->lv[l] = (float*)tf_malloc(F * wtLenL(l) * 4); if (!t->lv[l]) { for (i32 k = 0; k < l; k++) tf_free(t->lv[k]); return 0; } }
  t->fund = (float*)tf_malloc(F * 8); if (!t->fund) { for (i32 k = 0; k < WTLV; k++) tf_free(t->lv[k]); return 0; } t->F = F; return id; }
EX float* tf_wt_lv(i32 id, i32 l) { return id > 0 && id < NWT && wtab[id].F && l >= 0 && l < WTLV ? wtab[id].lv[l] : 0; }
EX float* tf_wt_fund(i32 id) { return id > 0 && id < NWT && wtab[id].F ? wtab[id].fund : 0; }
EX void tf_wt_free(i32 id) { if (id <= 0 || id >= NWT || !wtab[id].F) return; for (i32 p = 0; p < NPAD; p++) if (pat[p]) for (i32 o = 0; o < 2; o++) if (pat[p]->wt[o] == id) pat[p]->wt[o] = 0;
  for (i32 l = 0; l < WTLV; l++) tf_free(wtab[id].lv[l]); tf_free(wtab[id].fund); wtab[id].F = 0; }
EX void tf_syn_gr(i32 pad, i32 sid) { Patch* P = patch(pad); if (P) P->gsrc = sid > 0 && sid < NSAMP && samp[sid].d ? sid : 0; }
EX void tf_syn_wt(i32 pad, i32 osc, i32 id) { Patch* P = patch(pad); if (P && osc >= 0 && osc < 2) P->wt[osc] = id > 0 && id < NWT && wtab[id].F ? id : 0; }
// read between four points (a straight line between two would leave images of the top harmonics); fr: how far into the next frame
static inline float wtRead(const float* a, const float* b, i32 len, float ph, float fr) {
  const float p = ph * len; i32 i = (i32)p; const float x = p - i; const i32 M = len - 1, i0 = i & M, im = (i - 1) & M, i1 = (i + 1) & M, i2 = (i + 2) & M;
  const float xm = a[im] + (b[im] - a[im]) * fr, x0 = a[i0] + (b[i0] - a[i0]) * fr, x1 = a[i1] + (b[i1] - a[i1]) * fr, x2 = a[i2] + (b[i2] - a[i2]) * fr;
  return ((((x2 - xm) * 0.16666667f + (x0 - x1) * 0.5f) * x + (xm + x1) * 0.5f - x0) * x + x1 - xm * 0.33333333f - x0 * 0.5f - x2 * 0.16666667f) * x + x0; }
// warp the phase (Sync, Bend, PWM, Mirror, Quantize); FM, AM and Ring are applied by the caller with the other oscillator
static inline float wtWarp(i32 w, float a, float p) {
  switch (w) {
    case 1: { float q = p * (1.f + a * 7.f); return q - floorf_(q); }
    case 2: { float k = (a - 0.5f) * 2.6f; return p + k * p * (1.f - p); }
    case 3: { float d = 0.5f + a * 0.47f; return p < d ? p / d * 0.5f : 0.5f + (p - d) / (1.f - d) * 0.5f; }
    case 4: { float m = p < 0.5f ? p : 1.f - p; return p + (m - p) * a; }
    case 5: if (a > 0.001f) { float q = 4.f + (1.f - a) * (1.f - a) * 252.f; return floorf_(p * q) / q; } return p;
  }
  return p;
}

// a jump as a cubic spline draws it, over two samples either side: 0.5 at the jump, 1 two samples after it
static inline float softStep(float t) { if (t >= 2.f) return 1.f; if (t >= 1.f) { const float x = 2.f - t; return 1.f - x * x * x * x / 24.f; } const float x = t * t; return 0.5f + t * (0.66666667f - x * (0.33333333f - t * 0.125f)); }

/* ---------- envelopes ---------- */
// Sync: seconds at 120 BPM → the nearest note value at the song's tempo (matches tfEnvDiv in js/host.js)
static float envSyncT(float s) { if (s < 0.004f) return s; const float b = s * 2.f; i32 bi = 0; float bd = 1e9f;
  for (i32 i = 0; i < NENVDIV; i++) { const float r = b / envDivBeats[i], e = r > 1.f ? r : 1.f / r; if (e < bd) { bd = e; bi = i; } } return envDivBeats[bi] * 60.f / BPM; }
static void envStep(SVoice* v, i32 e, const float* m, float dt, i32 base) { Patch* P = pat[v->pad];
  float A = spP(P, base, m[base]), D = spP(P, base + 1, m[base + 1]), S = m[base + 2], R = spP(P, base + 3, m[base + 3]);
  if (disc(m[envSync[e]], 2)) { A = envSyncT(A); D = envSyncT(D); R = envSyncT(R); }
  const i32 mode = disc(m[envMode[e]], 3), rate = mode == 1 ? disc(m[envRate[e]], NENVDIV + 1) : 0;
  if (rate) { const float cyc = envDivBeats[rate - 1] * 60.f / BPM, s = A + D; if (s > 1e-6f) { A *= cyc / s; D *= cyc / s; } else { A = 0.f; D = cyc; } }   // Loop at a note value: one cycle is exactly that long, attack and decay keeping their share
  float ca = linmap(m[base + 4], -0.85f, 0.85f), ck = linmap(m[base + 5], -0.85f, 0.85f);   // negative = fast start (exponential feel), positive = slow start
  float& x = v->ev[e]; float& t = v->et[e]; i32& st = v->st[e]; t += dt;
  switch (st) {
    case 0: if (t >= A) { st = 1; t -= A; x = 1.f; } else { x = v->ef[e] + (1.f - v->ef[e]) * curve_frac(t / A, ca); break; } /* fall through */
    case 1: if (t >= D) { x = S;
        if (mode == 1 && v->held) { st = 0; t -= D; if (t > A) t = 0.f; v->ef[e] = S; break; }   // Loop: back to the attack, from where the decay left it
        if (mode == 2) { st = 3; t = 0.f; v->ef[e] = S; break; }   // One-shot: straight on to the release
        st = 2; } else { x = 1.f + (S - 1.f) * curve_frac(t / D, ck); } break;
    case 2: x = S; break;
    case 3: x = t >= R ? 0.f : v->ef[e] * (1.f - curve_frac(t / R, ck)); if (t >= R) st = 5; break;
    case 4: x = t >= 0.003f ? 0.f : v->ef[e] * (1.f - t / 0.003f); if (t >= 0.003f) st = 5; break;
    default: x = 0.f;
  }
}

/* ---------- four samples of a wave at a time ----------
   A voice runs in stages, each a block long: its waves, what joins them, the filter, the level. So a stage keeps what it needs in registers, and four samples
   (or both sides) go through it together. */
typedef u32 u4 __attribute__((vector_size(16)));
INL u4 u4s(u32 x) { return (u4){ x, x, x, x }; }
struct Ramp { u4 p, d; };      // a phase at four samples, and the way to the next four
INL Ramp ramp4(u32 p, u32 inc) { return { { p, p + inc, p + 2u * inc, p + 3u * inc }, u4s(4u * inc) }; }
INL f4 phF4(u4 p) { return __builtin_convertvector((i4)(p >> 8), f4) * f4s(5.9604645e-8f); }
INL u4 phU4(f4 x) { return (u4)__builtin_convertvector(x * f4s(16777216.f), i4) << 8; }   // turns (up to 128 of them either way) as a phase
// what stands at four places of a table (o: bytes from its start), and right after each
INL void tabPairs(const float* t, u4 o, f4& a, f4& b) {
#ifdef __wasm__
  o += u4s((u32)t); const f4 x = cat2(ld2((const float*)o[0]), ld2((const float*)o[1])), y = cat2(ld2((const float*)o[2]), ld2((const float*)o[3]));
#else
  const char* c = (const char*)t; const f4 x = cat2(ld2((const float*)(c + o[0])), ld2((const float*)(c + o[1]))), y = cat2(ld2((const float*)(c + o[2])), ld2((const float*)(c + o[3])));
#endif
  a = SHUF(x, y, 0, 2, 4, 6); b = SHUF(x, y, 1, 3, 5, 7); }
template <i32 B> INL f4 tabAt(const float* t, u4 p) {   // a table of 2^B points a turn and one more, straight lines between them
  f4 a, b; tabPairs(t, (p >> (30 - B)) & u4s(~3u), a, b); return a + (b - a) * (__builtin_convertvector((i4)(p & u4s((1u << (32 - B)) - 1u)), f4) * f4s(1.f / (float)(1u << (32 - B)))); }
INL f4 sinAt(u4 p) {   // a sine: the phase folded into the quarter turns around zero, then fsin's polynomial
  const u4 d = (u4)__builtin_elementwise_abs((i4)(p - u4s(0x40000000u))); const f4 a = __builtin_convertvector((i4)(u4s(0x40000000u) - d), f4) * f4s(1.4629180e-9f), x2 = a * a;
  return a * (f4s(1.f) + x2 * (f4s(-0.166666667f) + x2 * (f4s(0.00833333333f) + x2 * (f4s(-0.000198412698f) + x2 * (f4s(2.75573192e-6f) + x2 * f4s(-2.50521084e-8f)))))); }

enum { SBUF = MAXN + 4 };
// a voice on its way: its two sides (one: mono), what joins after the filter, what joins before it, and a wave that bends another
static float soL[SBUF], soR[SBUF], soX[SBUF], soP[SBUF], soM[SBUF];
template <i32 ST, class W> INL void addWave(W wave, u32 p, u32 inc, float gl, float gr, float* l, float* r, i32 n) {
  Ramp q = ramp4(p, inc); const f4 L = f4s(gl), R = f4s(gr);
  for (i32 i = 0; i < n; i += 4) { const f4 y = wave(q.p); q.p += q.d; st4(l + i, ld4(l + i) + y * L); if (ST) st4(r + i, ld4(r + i) + y * R); } }
static NOINL void addTab(const float* t, u32 p, u32 inc, float gl, float gr, float* l, float* r, i32 n, i32 st) { auto w = [=](u4 x) { return tabAt<11>(t, x); }; if (st) addWave<1>(w, p, inc, gl, gr, l, r, n); else addWave<0>(w, p, inc, gl, gr, l, r, n); }
static NOINL void addSin(u32 p, u32 inc, float gl, float gr, float* l, float* r, i32 n, i32 st) { auto w = [](u4 x) { return sinAt(x); }; if (st) addWave<1>(w, p, inc, gl, gr, l, r, n); else addWave<0>(w, p, inc, gl, gr, l, r, n); }
// one of the analog waves (sine, triangle, saw, square, pulse), added at its level; t: the table for its pitch
static void addOsc(i32 w, const float* t, u32 p, u32 inc, float pw, float gl, float gr, float* l, float* r, i32 n, i32 st) {
  if (w < 1 || !t) { addSin(p, inc, gl, gr, l, r, n, st); return; } if (w >= 3) { addTab(t, p - phU(w == 3 ? 0.5f : pw), inc, gl, gr, l, r, n, st); gl = -gl; gr = -gr; } addTab(t, p, inc, gl, gr, l, r, n, st); }
// the same, its phase pushed by another wave (k: turns for one of it)
template <class W> INL void addBent(W wave, u32 p, u32 inc, const float* by, float k, float gl, float gr, float* l, float* r, i32 n) {
  Ramp q = ramp4(p, inc); const f4 L = f4s(gl), R = f4s(gr), K = f4s(k); for (i32 i = 0; i < n; i += 4) { const f4 y = wave(q.p + phU4(ld4(by + i) * K)); q.p += q.d; st4(l + i, ld4(l + i) + y * L); st4(r + i, ld4(r + i) + y * R); } }
static NOINL void addOscBy(i32 w, const float* t, u32 p, u32 inc, float pw, const float* by, float k, float gl, float gr, float* l, float* r, i32 n) {
  if (w < 1 || !t) addBent([](u4 x) { return sinAt(x); }, p, inc, by, k, gl, gr, l, r, n); else if (w <= 2) addBent([=](u4 x) { return tabAt<11>(t, x); }, p, inc, by, k, gl, gr, l, r, n);
  else { const u4 d = u4s(phU(w == 3 ? 0.5f : pw)); addBent([=](u4 x) { return tabAt<11>(t, x - d) - tabAt<11>(t, x); }, p, inc, by, k, gl, gr, l, r, n); } }

/* ---------- the engines ---------- */
struct UniB { i32 U, st, n, i0; float dm[MAXUNI], gl[MAXUNI], gr[MAXUNI]; };   // the unison voices: how far each is detuned, its level on each side; how many samples, from which one of the block
struct AnaB { i32 W[3], sync; float inc[3], lvl[3], pw[3], fm; const float* t[MAXUNI][3]; };
// hard sync: osc 2 starts again with osc 1, between two samples. Its wave is drawn plainly and every jump and corner is smoothed
static NOINL void syncOsc(SVoice* v, const AnaB& b, i32 u, float i1, float i2, float* out, i32 n) {
  Jump* J = &v->syj[u]; const i32 w = b.W[1]; const float pw = b.pw[1]; const u32 d1 = phU(i1); u32 q1 = v->ph[0][u]; float p2 = phF(v->ph[1][u]);
  for (i32 i = 0; i < n; i++, q1 += d1) { out[i] = rawWave(w, p2, pw) + jumpNext(J); const float pp = phF(q1) + i1;
    if (pp >= 1.f) { const float d = (pp - 1.f) / i1, run = i2 * (1.f - d); rawMove(J, w, p2, run, i2, d, pw); float at = p2 + run; at -= floorf_(at);
      jumpAdd(J, d, rawWave(w, 0.f, pw) - rawWave(w, at, pw), (rawSlope(w, 0.f) - rawSlope(w, at)) * i2); rawMove(J, w, 0.f, d * i2, i2, 0.f, pw); p2 = d * i2; }
    else { rawMove(J, w, p2, i2, i2, 0.f, pw); p2 += i2; }
    p2 = phF(phU(p2 - floorf_(p2))); }
  v->ph[1][u] = phU(p2); }
static NOINL void runAnalog(SVoice* v, const AnaB& b, const UniB& B) {
  const i32 n = B.n, st = B.st, fm = b.fm > 0.0005f;
  for (i32 u = 0; u < B.U; u++) { const float i1 = b.inc[0] * B.dm[u], i2 = b.inc[1] * B.dm[u], gl = B.gl[u], gr = B.gr[u]; const u32 d1 = phU(i1), d2 = phU(i2), p1 = v->ph[0][u], p2 = v->ph[1][u];
    if (b.sync || fm) {   // osc 2 is needed by itself: it bends osc 1, or it follows it
      if (b.sync) syncOsc(v, b, u, i1, i2, soM, n); else { zero(soM, n * 4); addOsc(b.W[1], b.t[u][1], p2, d2, b.pw[1], 1.f, 0.f, soM, 0, n, 0); v->ph[1][u] = p2 + d2 * (u32)n; }
      const f4 a = f4s(b.lvl[1] * gl), c = f4s(b.lvl[1] * gr); if (b.lvl[1] > 0.f) for (i32 i = 0; i < n; i += 4) { const f4 y = ld4(soM + i); st4(soL + i, ld4(soL + i) + y * a); st4(soR + i, ld4(soR + i) + y * c); } }
    else if (b.lvl[1] > 0.0005f) { addOsc(b.W[1], b.t[u][1], p2, d2, b.pw[1], b.lvl[1] * gl, b.lvl[1] * gr, soL, soR, n, st); v->ph[1][u] = p2 + d2 * (u32)n; }
    if (b.lvl[0] > 0.0005f) { const float a = b.lvl[0] * gl, c = b.lvl[0] * gr; if (fm) addOscBy(b.W[0], b.t[u][0], p1, d1, b.pw[0], soM, b.fm * b.fm * 1.5f, a, c, soL, soR, n); else addOsc(b.W[0], b.t[u][0], p1, d1, b.pw[0], a, c, soL, soR, n, st); }
    v->ph[0][u] = p1 + d1 * (u32)n;
    if (b.lvl[2] > 0.0005f) { const u32 d3 = phU(b.inc[2] * B.dm[u]); addOsc(b.W[2], b.t[u][2], v->ph[2][u], d3, b.pw[2], b.lvl[2] * gl, b.lvl[2] * gr, soL, soR, n, st); v->ph[2][u] += d3 * (u32)n; } } }

// FM: four operators, top (op 4) down: each feeds the ones its algorithm lists, carriers are heard
struct FmB { i32 on, alg, mode[4], nz[4]; const float* t[4]; float inc[4], a0[4], da[4], amt[4], g[4], k[4], fc[4], s, fb; };
static float fmIn[4][SBUF], fmY[SBUF];   // what goes into operators 1 to 3 (the fourth: into the ear), and an operator that goes to several places
INL f4 fmAmp(float a, float d, i32 i) { const float k = (float)i; return f4s(a) + f4s(d) * (f4){ k + 1.f, k + 2.f, k + 3.f, k + 4.f }; }
static NOINL void fmHold(SVoice* v, i32 k, i32 u, u32 p, u32 inc, float* y, i32 n) {   // noise: a new value each turn
  float h = v->fnz[k][u]; for (i32 i = 0; i < n; i++) { y[i] = h; const u32 q = p + inc; if (q < p) h = frnd(&svRng); p = q; } v->fnz[k][u] = h; }
static NOINL void fmPlain(const float* t, u32 p, u32 inc, float a, float d, i32 i0, float* y, i32 n) { Ramp q = ramp4(p, inc); for (i32 i = 0; i < n; i += 4) { st4(y + i, tabAt<10>(t, q.p) * fmAmp(a, d, i0 + i)); q.p += q.d; } }
static NOINL void fmBent(const float* t, u32 p, u32 inc, const float* by, float k, float a, float d, i32 i0, float* y, i32 n) { Ramp q = ramp4(p, inc); const f4 K = f4s(k); for (i32 i = 0; i < n; i += 4) { st4(y + i, tabAt<10>(t, q.p + phU4(ld4(by + i) * K)) * fmAmp(a, d, i0 + i)); q.p += q.d; } }
static NOINL void fmSelf(SVoice* v, const FmB& b, i32 u, u32 p, u32 inc, i32 i0, float* y, i32 n) {   // op 4 bent by its own last two samples (two steps apart at twice the rate)
  const float *t = b.t[3], *sn = fmTab[0][0], a = b.a0[3], d = b.da[3], k = b.fb * 0.5f, dr = (1.f + b.amt[3] * 7.f) * 0.25f; const i32 fold = b.mode[3] == 4, os = v->os; float h1 = v->ffm[u][0], h2 = v->ffm[u][1], h3 = v->ff2[u][0], h4 = v->ff2[u][1];
  for (i32 i = 0; i < n; i++, p += inc) { float pp = phF(p) + k * (os ? h2 + h4 : h1 + h2); pp -= floorf_(pp); float o = fmLook(t, pp); if (fold) { o *= dr; o -= floorf_(o); o = fmLook(sn, o); }
    o *= a + d * (float)(i0 + i + 1); h4 = h3; h3 = h2; h2 = h1; h1 = o; y[i] = o; } }
static NOINL void fmFilter(SVoice* v, const FmB& b, i32 k, i32 u, const float* x, i32 i0, float* y, i32 n) {   // Filter: a resonant filter on whatever feeds it (Amount: low-pass → band-pass → high-pass). Filter FM: the operator's own wave (in y) sweeps a low-pass on its input
  const i32 fm = b.mode[k] == 3; float s0 = v->fsv[k][u][0], s1 = v->fsv[k][u][1]; const float kq = b.k[k], sh = b.amt[k], a = b.a0[k], d = b.da[k]; float g = b.g[k], a1 = 1.f / (1.f + g * (g + kq)), a2 = g * a1, a3 = g * a2;
  for (i32 i = 0; i < n; i++) { if (fm) { const float fc = minf(b.fc[k] * fexp2Fast(y[i] * sh * 3.f), 0.45f * SR), w = 3.14159265f * fc / SR; g = w * (1.f + w * w * 0.3333f); a1 = 1.f / (1.f + g * (g + kq)); a2 = g * a1; a3 = g * a2; }
    const float ik = x ? x[i] : 0.f, v3 = ik - s1, v1 = a1 * s0 + a2 * v3, v2 = s1 + a2 * s0 + a3 * v3; s0 = 2.f * v1 - s0; s1 = 2.f * v2 - s1; const float lp = v2, bp = v1, hp = ik - kq * bp - lp;
    y[i] = (fm ? v2 : sh < 0.5f ? lp + (bp - lp) * sh * 2.f : bp + (hp - bp) * (sh - 0.5f) * 2.f) * (a + d * (float)(i0 + i + 1)); }
  v->fsv[k][u][0] = s0; v->fsv[k][u][1] = s1; }
static NOINL void runFM(SVoice* v, const FmB& b, const UniB& B) {
  const i32 n = B.n, i0 = B.i0;
  for (i32 u = 0; u < B.U; u++) { i32 got = 0;   // which operators (and the ear) have been given something
    for (i32 k = 3; k >= 0; k--) { const u32 inc = phU(b.inc[k] * B.dm[u]), p = v->fph[k][u]; v->fph[k][u] = p + inc * (u32)n; if (!((b.on >> k) & 1)) continue;
      const i32 md = b.mode[k], nz = b.nz[k], to = (algTgt[b.alg][k] & 7) | ((algCar[b.alg] >> k) & 1) << 3, one = to && !(to & (to - 1)) && !(got & to); const float *x = k < 3 && (got >> k) & 1 ? fmIn[k] : 0, *t = b.t[k]; float a = b.a0[k], d = b.da[k];
      float* y = one ? fmIn[__builtin_ctz(to)] : fmY;   // straight to where it goes if that is one place, and nothing is there yet
      const i32 raw = nz || (md >= 1 && md <= 4), self = k == 3 && b.fb > 0.f && (md == 0 || md == 4) && !nz; if (raw) { a = 1.f; d = 0.f; }
      if (nz) fmHold(v, k, u, p, inc, y, n); else if (md == 2) {} else if (self) fmSelf(v, b, u, p, inc, i0, y, n);
      else if (x && (md == 0 || md == 4)) fmBent(t, p, inc, x, b.s, a, d, i0, y, n); else fmPlain(t, p, inc, a, d, i0, y, n);
      if (raw && !self) { const float am = b.amt[k];
        if (md == 2 || md == 3) fmFilter(v, b, k, u, x, i0, y, n);
        else for (i32 i = 0; i < n; i += 4) { f4 o = ld4(y + i); if (md == 4) o = tabAt<10>(fmTab[0][0], phU4(o * f4s((1.f + am * 7.f) * 0.25f)));   // Fold: drive into a sine folder
          else if (md == 1) o *= f4s(1.f - am) + (x ? ld4(x + i) * f4s(am * 2.f) : f4s(0.f));                // Ring: multiply by the input (Amount: how much)
          st4(y + i, o * fmAmp(b.a0[k], b.da[k], i0 + i)); } }
      if (k == 3) for (i32 i = n < 4 ? 0 : n - 4; i < n; i++) { v->ff2[u][1] = v->ff2[u][0]; v->ff2[u][0] = v->ffm[u][1]; v->ffm[u][1] = v->ffm[u][0]; v->ffm[u][0] = y[i]; }
      if (one) got |= to; else for (i32 j = 0; j < 4; j++) if ((to >> j) & 1) { if ((got >> j) & 1) addTo(fmIn[j], y, n); else { cpy(fmIn[j], y, n); got |= 1 << j; } } }
    if (got & 8) { const f4 gl = f4s(B.gl[u]), gr = f4s(B.gr[u]); if (B.st) for (i32 i = 0; i < n; i += 4) { const f4 y = ld4(fmIn[3] + i); st4(soL + i, ld4(soL + i) + y * gl); st4(soR + i, ld4(soR + i) + y * gr); } else for (i32 i = 0; i < n; i += 4) st4(soL + i, ld4(soL + i) + ld4(fmIn[3] + i) * gl); } } }

// wavetables: B first (A can take it for FM, AM or Ring), then A; B's own cross-modulation uses A's last sample
struct WtB { i32 on, w[2], len[2], nof[2]; const float *a[2], *b[2], *fa[2], *fb[2]; float fr[2], inc[2], lvl[2], amt[2]; };
static float wtY[2][SBUF];
INL f4 wtWarp4(i32 w, float a, f4 p) {   // wtWarp, four at a time
  const f4 h = f4s(0.5f), one = f4s(1.f);
  switch (w) {
    case 1: { const f4 q = p * f4s(1.f + a * 7.f); return q - floor4(q); }
    case 2: return p + f4s((a - 0.5f) * 2.6f) * p * (one - p);
    case 3: { const float d = 0.5f + a * 0.47f; const f4 D = f4s(d); return p < D ? p / D * h : h + (p - D) / (one - D) * h; }
    case 4: { const f4 m = p < h ? p : one - p; return p + (m - p) * f4s(a); }
    case 5: if (a > 0.001f) { const f4 q = f4s(4.f + (1.f - a) * (1.f - a) * 252.f); return floor4(p * q) / q; } return p;
  }
  return p; }
static NOINL void wtRun(SVoice* v, const WtB& b, i32 o, i32 u, float dm, const float* by, i32 n) {
  const i32 w = b.w[o], len = b.len[o], M = len - 1, soft = w == 1 && v->os; const float a = b.amt[o], fr = b.fr[o], *A = b.a[o], *Bt = b.b[o], inc = b.inc[o] * dm; float* out = wtY[o];
  Ramp q = ramp4(v->wph[o][u], phU(inc)); const f4 F = f4s(fr); const f4 nA = f4s(-(b.nof[o] ? b.fa[o][0] + (b.fb[o][0] - b.fa[o][0]) * fr : 0.f)), nB = f4s(-(b.nof[o] ? b.fa[o][1] + (b.fb[o][1] - b.fa[o][1]) * fr : 0.f));
  for (i32 i = 0; i < n; i += 4) { const f4 ph = phF4(q.p), other = by ? ld4(by + i) : f4s(0.f); f4 p = ph;
    if (w >= 1 && w <= 5) p = wtWarp4(w, a, p); else if (w == 6) { p += other * f4s(a * a * 6.4f); p -= floor4(p); }   /* FM: depth grows with the square of the knob, up to an index of about 40 (as a popular wavetable synth's) */
    const f4 at = p * f4s((float)len); const i4 k = __builtin_convertvector(at, i4); const f4 x = at - __builtin_convertvector(k, f4); f4 r[4];
    for (i32 j = 0; j < 4; j++) { const i32 c = k[j]; f4 s, t; if (c >= 1 && c + 2 < len) { s = ld4(A + c - 1); t = ld4(Bt + c - 1); }
      else { const i32 e = (c - 1) & M, f = c & M, g = (c + 1) & M, h = (c + 2) & M; s = (f4){ A[e], A[f], A[g], A[h] }; t = (f4){ Bt[e], Bt[f], Bt[g], Bt[h] }; }
      r[j] = s + (t - s) * F; }
    const f4 s0 = SHUF(r[0], r[1], 0, 4, 1, 5), s1 = SHUF(r[2], r[3], 0, 4, 1, 5), s2 = SHUF(r[0], r[1], 2, 6, 3, 7), s3 = SHUF(r[2], r[3], 2, 6, 3, 7), xm = SHUF(s0, s1, 0, 1, 4, 5), x0 = SHUF(s0, s1, 2, 3, 6, 7), x1 = SHUF(s2, s3, 0, 1, 4, 5), x2 = SHUF(s2, s3, 2, 3, 6, 7);
    f4 z = ((((x2 - xm) * f4s(0.16666667f) + (x0 - x1) * f4s(0.5f)) * x + (xm + x1) * f4s(0.5f) - x0) * x + x1 - xm * f4s(0.33333333f) - x0 * f4s(0.5f) - x2 * f4s(0.16666667f)) * x + x0;   // wtRead
    if (b.nof[o]) { const u4 e = phU4(p); z += nA * tabAt<10>(fmTab[0][0], e) + nB * tabAt<10>(fmTab[0][0], e + u4s(0x40000000u)); }
    if (soft) {   // Sync starts the wave again once a cycle. For two samples either side the wave that ends and the one that starts are faded into each other
      const f4 d = __builtin_convertvector((i4)q.p, f4) * f4s(2.3283064e-10f / inc); const i4 near = abs4(d) < f4s(2.f); if (near[0] | near[1] | near[2] | near[3]) for (i32 j = 0; j < 4; j++) if (near[j]) {
        float e = (ph[j] < 0.5f ? ph[j] + 1.f : ph[j] - 1.f) * (1.f + a * 7.f); e -= floorf_(e); const float s = wtRead(A, Bt, len, e, fr); z[j] += (s - z[j]) * (1.f - softStep(fabsf_(d[j]))); } }
    if (w == 7) z *= f4s(1.f) + f4s(a) * other; else if (w == 8) z *= f4s(1.f - a) + f4s(a) * other;
    st4(out + i, z); q.p += q.d; }
  v->wph[o][u] += phU(inc) * (u32)n; v->wlast[o][u] = out[n - 1]; }
static NOINL void wtBoth(SVoice* v, const WtB& b, i32 u, float dm, i32 n) {   // B bent by A, which is bent by B: one sample at a time
  for (i32 i = 0; i < n; i++) for (i32 o = 1; o >= 0; o--) { if (!((b.on >> o) & 1)) { v->wlast[o][u] = 0.f; continue; } const i32 w = b.w[o]; const float ph = phF(v->wph[o][u]), other = v->wlast[1 - o][u], a = b.amt[o], inc = b.inc[o] * dm;
    float p = ph; if (w >= 1 && w <= 5) p = wtWarp(w, a, p); else if (w == 6) { p += other * a * a * 6.4f; p -= floorf_(p); }
    float y = wtRead(b.a[o], b.b[o], b.len[o], p, b.fr[o]);
    if (b.nof[o]) { const float* sn = fmTab[0][0]; float q = p + 0.25f; q -= floorf_(q); y -= (b.fa[o][0] + (b.fb[o][0] - b.fa[o][0]) * b.fr[o]) * fmLook(sn, p) + (b.fa[o][1] + (b.fb[o][1] - b.fa[o][1]) * b.fr[o]) * fmLook(sn, q); }
    if (w == 1 && v->os) { const float at = ph < 0.5f ? ph / inc : (ph - 1.f) / inc; if (fabsf_(at) < 2.f) { float q = (ph < 0.5f ? ph + 1.f : ph - 1.f) * (1.f + a * 7.f); q -= floorf_(q); const float z = wtRead(b.a[o], b.b[o], b.len[o], q, b.fr[o]); y += (z - y) * (1.f - softStep(fabsf_(at))); } }
    if (w == 7) y *= 1.f + a * other; else if (w == 8) y *= 1.f - a + a * other;
    v->wlast[o][u] = y; wtY[o][i] = y; v->wph[o][u] += phU(inc); } }
static void runWT(SVoice* v, const WtB& b, const UniB& B) {
  const i32 n = B.n; for (i32 u = 0; u < B.U; u++) {
    if ((b.on & 2) && b.w[1] >= 6) wtBoth(v, b, u, B.dm[u], n); else for (i32 o = 1; o >= 0; o--) { if ((b.on >> o) & 1) wtRun(v, b, o, u, B.dm[u], o == 0 && (b.on & 2) ? wtY[1] : 0, n); else v->wlast[o][u] = 0.f; }
    for (i32 o = 1; o >= 0; o--) if ((b.on >> o) & 1) { const f4 gl = f4s(b.lvl[o] * B.gl[u]), gr = f4s(b.lvl[o] * B.gr[u]); for (i32 i = 0; i < n; i += 4) { const f4 y = ld4(wtY[o] + i); st4(soL + i, ld4(soL + i) + y * gl); if (B.st) st4(soR + i, ld4(soR + i) + y * gr); } } } }

// Granular: windowed reads of the source, each with its own pitch, direction and pan
static NOINL void runGrains(SVoice* v, const Samp* S, float norm, float shape, const UniB& B) {
  static float y[SBUF]; const double fr = S->frames; const float* sn = fmTab[0][0]; const float is = 0.5f / shape; const i32 n = B.n;
  for (i32 g = 0; g < NGRAIN; g++) { Grain* G = &v->gr[g]; if (!G->on) continue; i32 i = 0;
    if (G->t < 0.f) { i32 k = (i32)-G->t; if ((float)k < -G->t) k++; if (k >= n) { G->t += (float)n; continue; } i = k; G->t += (float)k; G->pos += (double)(G->inc * G->t); }   // starting within this block, to the sample
    i32 k = n - i; const float left = G->len - G->t; if (left < (float)k) { k = (i32)left; if ((float)k < left) k++; } if (k < 1) { G->on = 0; continue; }
    readRun(&rdG[rdBand(fabsf_(G->inc))], S, G->pos, G->inc, k, y, 0, 1); const float gl = G->gl * norm, gr = G->gr * norm, il = 1.f / G->len;
    const f4 L = f4s(gl), R = f4s(gr), s = f4s(shape), one = f4s(1.f); for (i32 j = k; j < k + 3; j++) y[j] = 0.f;
    if (G->t * il >= shape && (G->t + k) * il <= 1.f - shape) for (i32 j = 0; j < k; j += 4) { const f4 x = ld4(y + j); st4(soL + i + j, ld4(soL + i + j) + x * L); st4(soR + i + j, ld4(soR + i + j) + x * R); }   // in the middle: as it is
    else for (i32 j = 0; j < k; j += 4) { const float q = G->t + (float)j; const f4 x = (f4){ q, q + 1.f, q + 2.f, q + 3.f } * f4s(il), e = x < s ? x : (x > one - s ? one - x : s);   // how far from the nearer end, as far as the window still moves
      const f4 w = f4s(0.5f) - f4s(0.5f) * tabAt<10>(sn, phU4(e * f4s(is) + f4s(0.25f))), z = ld4(y + j) * w; st4(soL + i + j, ld4(soL + i + j) + z * L); st4(soR + i + j, ld4(soR + i + j) + z * R); }
    G->pos += (double)G->inc * k; if (G->pos >= fr || G->pos < 0.0) { G->pos -= fr * (double)(i32)(G->pos / fr); if (G->pos < 0.0) G->pos += fr; }
    G->t += (float)k; if (G->t >= G->len) G->on = 0; } }

// both sides' state, or one side's alone where that is cheaper (SIMD does two for the price of one)
INL void ldS(const float* p, f2& z) { z = ld2(p); } INL void ldS(const float* p, float& z) { z = p[0]; } INL void stS(float* p, f2 z) { st2(p, z); } INL void stS(float* p, float z) { p[0] = p[1] = z; }
INL f2 lr(const float* l, const float* r, i32 i, f2) { return (f2){ l[i], r[i] }; } INL float lr(const float* l, const float*, i32 i, float) { return l[i]; }
INL void toLR(float* l, float* r, i32 i, f2 x) { l[i] = x[0]; r[i] = x[1]; } INL void toLR(float* l, float*, i32 i, float x) { l[i] = x; }

// Sub: the fundamental (pure, mono, exactly its level); harmonics and shape added exactly; drive adds only what it creates, high-passed at the crossover
INL float clampS(float x) { return clampf(x, -1.f, 1.f); } INL f2 clampS(f2 x) { return lo2(clamp4(cat2(x, x), f4s(-1.f), f4s(1.f))); }
INL float foldS(const float* sn, float y) { float q = y * 0.25f; q -= floorf_(q); return fmLook(sn, q); } INL f2 foldS(const float* sn, f2 y) { return (f2){ foldS(sn, y[0]), foldS(sn, y[1]) }; }
struct SubB { u32 inc; float lvl, h[14], off, xg, tg, dg, dn, cka, ckc; i32 hn, mode, wide; };
template <class T> static NOINL void subShape(SVoice* v, const SubB& b, i32 n) {   // soM: the fundamental; soL, soR: the harmonics, and out
  const float kq = 1.41421356f, xg = b.xg, a1 = 1.f / (1.f + xg * (xg + kq)), a2 = xg * a1, a3 = xg * a2, tg = b.tg, b1 = 1.f / (1.f + tg * (tg + kq)), b2 = tg * b1, b3 = tg * b2; const float* sn = fmTab[0][0];
  T z0, z1, z2, z3, t0, t1; float zt[4][2]; for (i32 k = 0; k < 4; k++) for (i32 c = 0; c < 2; c++) zt[k][c] = v->shi[c][k]; ldS(zt[0], z0); ldS(zt[1], z1); ldS(zt[2], z2); ldS(zt[3], z3); { const float a[2] = { v->sto[0][0], v->sto[1][0] }, c[2] = { v->sto[0][1], v->sto[1][1] }; ldS(a, t0); ldS(c, t1); }
  for (i32 i = 0; i < n; i++) { const T hx = lr(soL, soR, i, T()); T up = hx;
    if (b.mode >= 0) { const T full = soM[i] + hx; T y = full * b.dg;
      if (b.mode == 0) y = fsat(y) * b.dn; else if (b.mode == 1) y = clampS(y); else y = foldS(sn, y);
      y -= full; { const T v3 = y - z1, v1 = a1 * z0 + a2 * v3, v2 = z1 + a2 * z0 + a3 * v3; z0 = 2.f * v1 - z0; z1 = 2.f * v2 - z1; y = y - kq * v1 - v2; } { const T v3 = y - z3, v1 = a1 * z2 + a2 * v3, v2 = z3 + a2 * z2 + a3 * v3; z2 = 2.f * v1 - z2; z3 = 2.f * v2 - z3; y = y - kq * v1 - v2; }
      up += y; }
    const T w3 = up - t1, w1 = b1 * t0 + b2 * w3, w2 = t1 + b2 * t0 + b3 * w3; t0 = 2.f * w1 - t0; t1 = 2.f * w2 - t1; toLR(soL, soR, i, w2); }
  stS(zt[0], z0); stS(zt[1], z1); stS(zt[2], z2); stS(zt[3], z3); for (i32 k = 0; k < 4; k++) for (i32 c = 0; c < 2; c++) v->shi[c][k] = zt[k][c]; { float a[2], c[2]; stS(a, t0); stS(c, t1); v->sto[0][0] = a[0]; v->sto[1][0] = a[1]; v->sto[0][1] = c[0]; v->sto[1][1] = c[1]; } }
static NOINL void runSub(SVoice* v, const SubB& b, const UniB& B) {
  const i32 n = B.n; const float* sn = fmTab[0][0]; const u32 p = v->suph; v->suph = p + b.inc * (u32)n; zero(soM, n * 4);
  auto sine = [=](u4 x) { return tabAt<10>(sn, x); }; addWave<0>(sine, p, b.inc, 1.f, 0.f, soM, 0, n);
  for (i32 k = 2; k <= b.hn; k++) if (b.h[k] != 0.f) { const u32 q = p * (u32)k, d = b.inc * (u32)k; addWave<0>(sine, q, d, b.h[k], 0.f, soL, 0, n); if (b.wide) { const float o = b.off * (k - 1) / k; addWave<0>(sine, q + phU(o - floorf_(o)), d, b.h[k], 0.f, soR, 0, n); } }
  if (SIMD || b.wide) subShape<f2>(v, b, n); else subShape<float>(v, b, n);
  { const f4 g = f4s(b.lvl); for (i32 i = 0; i < n; i += 4) st4(soX + i, ld4(soX + i) + ld4(soM + i) * g); }
  if (b.cka > 0.0005f) for (i32 i = 0; i < n && v->ckn < 2400; i++, v->ckn++) { const float e = fexp(-(float)v->ckn * (1.f / (0.0035f * SR))); v->ckz += (((v->ckn < 12 ? 2.f : 0.f) + frnd(&svRng)) * e - v->ckz) * b.ckc; soX[i] += v->ckz * b.cka * 0.7f; } }   // click: a trigger pulse and a noise burst, low-passed by Click tone

// FX: tone (unison, sub), noise through its travelling band, the wobble filter, level, drive and grit
struct FxB { i32 w, u, nf, mo, hold; float inc, tl, sub, nl, nlp, nhp, g0, g1, nw, nc, bg, bk, wg, dg, dn, q, dm[4], pl[4], pr[4]; const float* t[4]; };
static NOINL void runFx(SVoice* v, const FxB& b, i32 i0, i32 n, i32 N) {
  if (b.tl > 0.0005f) { for (i32 u = 0; u < b.u; u++) { const u32 d = phU(b.inc * b.dm[u]); addOsc(b.w, b.t[u], v->xop[u], d, 0.3f, b.pl[u], b.pr[u], soL, soR, n, 1); v->xop[u] += d * (u32)n; }
    if (b.sub > 0.f) { const u32 d = phU(b.inc * 0.5f); addSin(v->xsub, d, b.sub, b.sub, soL, soR, n, 1); v->xsub += d * (u32)n; } }
  if (b.nl > 0.0005f) { f2 nl = ld2(v->xnl), nh = ld2(v->xnh), z0 = { v->xbz[0][0], v->xbz[1][0] }, z1 = { v->xbz[0][1], v->xbz[1][1] }; const float a1 = 1.f / (1.f + b.bg * (b.bg + b.bk)), a2 = b.bg * a1, a3 = b.bg * a2; u32 r = svRng; const f2 ma = { 1.f, (1.f - b.nw) * b.nc }, mb = { 0.f, b.nw * b.nc };
    for (i32 i = 0; i < n; i++) { const float w0 = frnd(&r), w1 = frnd(&r); f2 x = w0 * ma + w1 * mb; nl += (x - nl) * b.nlp; nh += (nl - nh) * b.nhp; x = nl - nh;
      const f2 v3 = x - z1, v1 = a1 * z0 + a2 * v3, v2 = z1 + a2 * z0 + a3 * v3; z0 = 2.f * v1 - z0; z1 = 2.f * v2 - z1; const f2 y = (b.nf == 0 ? v1 * b.bk : b.nf == 1 ? v2 : x - b.bk * v1 - v2) * b.nl * 3.6f; soL[i] += y[0]; soR[i] += y[1]; }
    svRng = r; st2(v->xnl, nl); st2(v->xnh, nh); v->xbz[0][0] = z0[0]; v->xbz[1][0] = z0[1]; v->xbz[0][1] = z1[0]; v->xbz[1][1] = z1[1]; }
  if (b.mo == 2) { const float kq = 1.2f, g = b.wg, a1 = 1.f / (1.f + g * (g + kq)), a2 = g * a1, a3 = g * a2; f2 z0 = { v->xwz[0][0], v->xwz[1][0] }, z1 = { v->xwz[0][1], v->xwz[1][1] };
    for (i32 i = 0; i < n; i++) { const f2 v3 = (f2){ soL[i], soR[i] } - z1, v1 = a1 * z0 + a2 * v3, v2 = z1 + a2 * z0 + a3 * v3; z0 = 2.f * v1 - z0; z1 = 2.f * v2 - z1; soL[i] = v2[0]; soR[i] = v2[1]; } v->xwz[0][0] = z0[0]; v->xwz[1][0] = z0[1]; v->xwz[0][1] = z1[0]; v->xwz[1][1] = z1[1]; }
  const float dl = b.g1 - b.g0; const i32 drive = b.dg > 1.01f; const f4 G0 = f4s(b.g0), D = f4s(dl), N1 = f4s((float)N), K = f4s(b.dg * 0.5f), M = f4s(b.dn * 2.f);
  for (i32 i = 0; i < n; i += 4) { const float k = (float)(i0 + i); const f4 g = G0 + D * (f4){ k + 1.f, k + 2.f, k + 3.f, k + 4.f } / N1; f4 a = ld4(soL + i) * g, c = ld4(soR + i) * g; if (drive) { a = fsat(a * K) * M; c = fsat(c * K) * M; } st4(soL + i, a); st4(soR + i, c); }
  if (b.hold > 1 || b.q > 0.f) for (i32 i = 0; i < n; i++) { if (v->xhc++ % b.hold == 0) { v->xq[0] = b.q > 0 ? floorf_(soL[i] * b.q + .5f) / b.q : soL[i]; v->xq[1] = b.q > 0 ? floorf_(soR[i] * b.q + .5f) / b.q : soR[i]; } soL[i] = v->xq[0]; soR[i] = v->xq[1]; }
  { const f4 g = f4s(0.6f); for (i32 i = 0; i < n; i += 4) { st4(soL + i, ld4(soL + i) * g); st4(soR + i, ld4(soR + i) * g); } } }
// its hit: a boom, a crack or a splash, over everything else. Left in soM and soP
static NOINL void runHit(SVoice* v, i32 kind, float hf, float tau, float hc, i32 n) {
  zero(soM, n * 4); zero(soP, n * 4); if (!v->xhit) return; const float wdh = kind == 2 ? 0.9f : 0.4f, kq = kind == 1 ? 1.1f : 0.8f, a1 = 1.f / (1.f + hc * (hc + kq)), a2 = hc * a1, a3 = hc * a2;
  for (i32 i = 0; i < n; i++) { const float t = v->xht, e = fexp(-t / tau) * minf(1.f, t * (kind == 2 ? 300.f : 3000.f));
    if (kind == 0) { const float f = hf * (1.f + 3.f * fexp(-t * 33.f)); v->xhp += f / SR; v->xhp -= floorf_(v->xhp);   // boom: falls onto its note, a soft thump on top
      float* th = &v->xhz[0][0]; *th += (frnd(&svRng) - *th) * 0.03f; soM[i] = soP[i] = fsat(fsin(6.28318531f * v->xhp) * e * 1.4f) * 0.75f + *th * fexp(-t * 70.f) * 1.5f; }
    else { const float n0 = frnd(&svRng), n1 = frnd(&svRng);   // crack and splash: noise high-passed by Tone
      for (i32 c = 0; c < 2; c++) { float* z = v->xhz[c]; const float x = c ? n0 * (1.f - wdh) + n1 * wdh : n0, v3 = x - z[1], v1 = a1 * z[0] + a2 * v3, v2 = z[1] + a2 * z[0] + a3 * v3;
        z[0] = 2.f * v1 - z[0]; z[1] = 2.f * v2 - z[1]; float y = (x - kq * v1 - v2) * e * (kind == 2 ? 0.55f : 0.8f); if (kind == 1 && t < 0.0004f) y += 0.35f;   // the crack starts with a click
        (c ? soP : soM)[i] = y; } }
    v->xht += 1.f / SR; } }

// instruments. In new patches: the wave as it was recorded. Older patches keep the straight-line reads they were made with (stored at a low rate, like the old ROM players)
static NOINL void runInst(SVoice* v, const Samp* S, const Zone* Z, i32 fine, i32 loop, i32 wide, float inc, float inc2, float g, float lp, i32 n) {
  const i32 up = wide ? 2 : 1; i32 done = 0; const double len = (double)(Z->le - Z->ls);
  for (i32 r = 0; r < up; r++) { double& p = v->ipos[r]; const double d = r ? inc2 : inc; float* o = r ? soR : soL;
    if (fine) { RdZone z = { (i32)Z->st, (i32)Z->en, (i32)Z->ls, (i32)Z->le, 0 }; i32 k = n;
      if (!loop) { const double left = ((double)Z->en - 1.0 - p) / d; if (left < (double)k) { k = left > 0.0 ? (i32)left : 0; done++; } } else z.wrap = v->iwr[r] ? 2 : 1;
      if (k > 0) readRun(&rdB[rdBand(d)], S, p, d, k, o, 0, 0, &z); for (i32 i = k; i < n; i++) o[i] = 0.f; p += d * k; if (loop) while (p >= Z->le) { p -= len; v->iwr[r] = 1; } }
    else { const i16* s = S->d; const i32 ch = S->ch; i32 i = 0; const double end = (double)Z->en - 1.0;
      for (; i < n; i++) { if (!loop && p >= end) { done++; break; }   // looped zones end where their loop ends: they wrap, never finish
        const i32 a = (i32)p; const float f = (float)(p - a); i32 b = a + 1; if (loop && (u32)b >= Z->le) b = Z->ls;
        float x, y; if (ch == 2) { x = ((float)s[a * 2] + s[a * 2 + 1]) * 0.5f; y = ((float)s[b * 2] + s[b * 2 + 1]) * 0.5f; } else { x = s[a]; y = s[b]; }
        o[i] = (x + (y - x) * f) * 3.0517578e-5f; p += d; if (loop) while (p >= Z->le) p -= len; }
      for (; i < n; i++) o[i] = 0.f; } }
  if (loop) v->idone = 0; else if (done == up) v->idone = 1;
  if (wide) { f2 z = ld2(v->ilp); for (i32 i = 0; i < n; i++) { z += ((f2){ soL[i], soR[i] } * g - z) * lp; soL[i] = z[0]; soR[i] = z[1]; } st2(v->ilp, z); }
  else { float z = v->ilp[0]; for (i32 i = 0; i < n; i++) { z += (soL[i] * g - z) * lp; soL[i] = z; } v->ilp[0] = v->ilp[1] = z; } }

/* ---------- the sub oscillator and the noise ---------- */
static inline float adaaClip(float x, float* x1) {   // soft clip with first-order anti-derivative anti-aliasing
  auto F = [](float u) { u = clampf(u, -1.5f, 1.5f); return u * u * 0.5f - u * u * u * u / 13.5f; };   // ∫(u - 4u³/27)
  auto f = [](float u) { u = clampf(u, -1.5f, 1.5f); return u - 4.f * u * u * u / 27.f; };
  float d = x - *x1, y = fabsf_(d) < 1e-4f ? f((x + *x1) * 0.5f) : (F(x) - F(*x1)) / d; *x1 = x; return y;
}
static NOINL void runSubOsc(SVoice* v, i32 w, u32 inc, float finc, float lv, i32 split, float apc, float* out, i32 n) {
  const u32 p = v->sph; v->sph = p + inc * (u32)n; float* o = split ? soM : out; if (split) { zero(soM, n * 4); }
  const float g = split ? 1.f : lv;
  if (w == 0) addSin(p, inc, g, 0.f, o, 0, n, 0);
  else if (w == 1) addWave<0>([](u4 x) { return f4s(1.f) - abs4(__builtin_convertvector((i4)(x - u4s(0x80000000u)), f4)) * f4s(9.3132257e-10f); }, p, inc, g, 0.f, o, 0, n);
  else { const float ii = 1.f / finc; const f4 K = f4s(2.3283064e-10f * ii), one = f4s(1.f), z = f4s(0.f); auto edge = [=](u4 x) { const f4 t = __builtin_convertvector((i4)x, f4) * K, a = max4(one - abs4(t), z), y = a * a; return t < z ? y : -y; };   // a square with its edges rounded over one step (blep)
    addWave<0>([=](u4 x) { return ((i4)x >= 0 ? one : -one) + edge(x) - edge(x - u4s(0x80000000u)); }, p, inc, g, 0.f, o, 0, n); }
  if (split) { float a = v->ap[0], b = v->ap[1]; const float k = lv; for (i32 i = 0; i < n; i++) { const float s = soM[i], y = apc * s + a, y2 = apc * y + b; a = s - apc * y; b = y - apc * y2; out[i] += y2 * k; } v->ap[0] = a; v->ap[1] = b; } }   // matches the high-pass's phase
static NOINL void runNoise(SVoice* v, float lv, float na, float nb, float drive, float mk, float tone, float hg, u32 binc, float* out, i32 n) {
  const u32 p = v->bph; v->bph = p + binc * (u32)n; zero(soM, n * 4); if (nb > 0.f) addSin(p + binc, binc, nb, 0.f, soM, 0, n, 0);
  const float k = 1.41421356f, a1 = 1.f / (1.f + hg * (hg + k)), a2 = hg * a1, a3 = hg * a2; float lp = v->nzlp, x1 = v->nzx1, z0 = v->nzhp[0], z1 = v->nzhp[1]; u32 r = svRng;
  for (i32 i = 0; i < n; i++) { const float w = frnd(&r); lp += (w - lp) * tone; const float y = adaaClip((lp * na * 0.8f + soM[i]) * drive * 0.5f, &x1) * mk;
    const float v3 = y - z1, v1 = a1 * z0 + a2 * v3, v2 = z1 + a2 * z0 + a3 * v3; z0 = 2.f * v1 - z0; z1 = 2.f * v2 - z1; out[i] += (y - k * v1 - v2) * lv; }
  svRng = r; v->nzlp = lp; v->nzx1 = x1; v->nzhp[0] = z0; v->nzhp[1] = z1; }

/* ---------- per-voice filter ---------- */
// ladder resonance: knob → feedback (4 rings on its own); a curve so the knob's middle sounds like the middle
#define LADDER_K(r) (3.8f * __builtin_sqrtf(r) * __builtin_sqrtf(__builtin_sqrtf(r)))   // 3.8 · r^0.75
// type 0: none. i0: where in the block the voice starts; g0, gd: the cutoff and its step per sample; ga, gb: the second notch, or the phaser's lower and upper stages; hb: the sub split
struct FltB { i32 type, os, split, i0; const float* pre; float res, shp, dg, mk, fc, g0, gd, ga, gb, fb, hb[5]; };
struct FltC { float a1, a2, a3, k, b1, b2, b3, q, G, B, w, m; };      // what a cutoff comes to
template <class T> struct FltS { T z0, z1, z2, z3, hp, lx, s1, s2, fb, h0, h1, h2, h3; };
template <class T> INL void fltLoad(FltS<T>& s, SVoice* v) { ldS(v->fz[0], s.z0); ldS(v->fz[1], s.z1); ldS(v->fz[2], s.z2); ldS(v->fz[3], s.z3); ldS(v->fhp, s.hp); ldS(v->flx, s.lx); ldS(v->fs1, s.s1); ldS(v->fs2, s.s2); ldS(v->fb, s.fb); ldS(v->hp1[0], s.h0); ldS(v->hp1[1], s.h1); ldS(v->hp2[0], s.h2); ldS(v->hp2[1], s.h3); }
template <class T> INL void fltSave(const FltS<T>& s, SVoice* v) { stS(v->fz[0], s.z0); stS(v->fz[1], s.z1); stS(v->fz[2], s.z2); stS(v->fz[3], s.z3); stS(v->fhp, s.hp); stS(v->flx, s.lx); stS(v->fs1, s.s1); stS(v->fs2, s.s2); stS(v->fb, s.fb); stS(v->hp1[0], s.h0); stS(v->hp1[1], s.h1); stS(v->hp2[0], s.h2); stS(v->hp2[1], s.h3); }
// the drive's curve, averaged over each step at twice the rate (overStepV); c: what is taken off first (a filter's feedback)
INL float satBy(float x, float& last, float c, i32 os) { return os ? overStepV(x, &last, [=](float a) { return fsat(a - c); }, [=](float a) { return fsatI(a - c); }) : fsat(x - c); }
INL f2 satBy(f2 x, f2& last, f2 c, i32 os) { if (!os) return fsat(x - c); const f2 p = last, d = x - p; last = x;
#ifdef __wasm_simd128__
  const f4 q = fsatI(cat2(x - c, p - c)); const f2 y = (lo2(q) - hi2(q)) / d, m = fsat(f2s(0.5f) * (x + p) - c); return abs2(d) < f2s(0.02f) ? m : y; }
#else
  f2 y; for (i32 k = 0; k < 2; k++) y[k] = fabsf_(d[k]) < 0.02f ? fsat(0.5f * (x[k] + p[k]) - c[k]) : (fsatI(x[k] - c[k]) - fsatI(p[k] - c[k])) / d[k]; return y; }
#endif
template <class T> INL T satBy(T x, T& last, i32 os) { return satBy(x, last, T() * 0.f, os); }
template <class T> INL T svStep(T x, float a1, float a2, float a3, T& s1, T& s2, T& bp) { const T v3 = x - s2, v1 = a1 * s1 + a2 * v3, v2 = s2 + a2 * s1 + a3 * v3; s1 = 2.f * v1 - s1; s2 = 2.f * v2 - s2; bp = v1; return v2; }   // one state-variable step: returns low-pass, band-pass through bp
template <class T> INL T morph3(T lp, T bp, T hp, float shp) { return shp < 0.5f ? lp + (bp - lp) * shp * 2.f : bp + (hp - bp) * (shp - 0.5f) * 2.f; }
INL void svCoef(float g, float k, float& a1, float& a2, float& a3) { a1 = 1.f / (1.f + g * (g + k)); a2 = g * a1; a3 = g * a2; }
template <i32 TYPE> INL void fltCoef(FltC& c, const FltB& b, float g) {
  const float res = b.res;
  if (TYPE == 1) { c.k = 2.f - 1.96f * res; svCoef(g, c.k, c.a1, c.a2, c.a3); }
  if (TYPE == 7) { c.k = 1.848f; c.q = 0.765f - 0.755f * __builtin_sqrtf(res) * __builtin_sqrtf(__builtin_sqrtf(res)); svCoef(g, c.k, c.a1, c.a2, c.a3); svCoef(g, c.q, c.b1, c.b2, c.b3); }
  if (TYPE == 8) { c.k = 1.6f * (1.f - 0.9f * res); const i32 two = b.shp > 0.001f; svCoef(two ? b.ga : g, c.k, c.a1, c.a2, c.a3); svCoef(two ? b.gb : g, c.k, c.b1, c.b2, c.b3); }
  if (TYPE == 9) { svCoef(b.ga, 1.2f, c.a1, c.a2, c.a3); svCoef(b.gb, 1.2f, c.b1, c.b2, c.b3); }
  if (TYPE == 2) { c.B = 1.f / (1.f + g); c.G = g * c.B; c.a1 = c.G * c.G; c.a2 = c.a1 * c.a1; c.k = LADDER_K(res); c.w = 1.f / (1.f + c.k * c.a2); c.m = 1.f + c.k * 0.35f; c.a3 = c.a1 * c.G * c.B; c.b1 = c.a1 * c.B; c.b2 = c.G * c.B; }
  if (TYPE == 3) { c.G = g / (1.f + g); c.k = res * minf(4.2f, 3.9f + 2.f * c.G) * 2.7f; c.m = 1.6f + c.k * 0.2f; c.w = 0.01f + 0.2f * b.shp; }
  if (TYPE == 4) { c.k = 2.f - 1.99f * __builtin_sqrtf(res) * __builtin_sqrtf(__builtin_sqrtf(res)); svCoef(g, c.k, c.a1, c.a2, c.a3); } }
template <i32 TYPE, class T> INL T fltStep(FltS<T>& s, const FltB& b, const FltC& c, T x) {
  const float shp = b.shp, dg = b.dg;
  if ((TYPE == 1 || TYPE >= 5) && dg > 1.01f) x = satBy(x * dg, s.lx, b.os);   // clean, formant, comb, notch, phaser: drive is a soft clip before the filter (none at 0)
  if (TYPE == 1) { T bp; const T lp = svStep(x, c.a1, c.a2, c.a3, s.z0, s.z1, bp), hp = x - c.k * bp - lp;   // Clean: 12 dB state-variable, Shape morphs low-pass → band-pass → high-pass
    return shp < 0.5f ? lp + (bp * 2.f - lp) * shp * 2.f : bp * 2.f * (1.f - (shp - .5f) * 2.f) + hp * (shp - .5f) * 2.f; }
  if (TYPE == 7) { T b1, b2; const T l1 = svStep(x, c.a1, c.a2, c.a3, s.z0, s.z1, b1), y1 = morph3(l1, b1 * 1.848f, x - 1.848f * b1 - l1, shp);   // Clean 24: two state-variable stages (Butterworth at no resonance, the peak on the second); Shape as above
    const T l2 = svStep(y1, c.b1, c.b2, c.b3, s.z2, s.z3, b2); return morph3(l2, b2 * 0.765f, y1 - c.q * b2 - l2, shp); }
  if (TYPE == 8) { T b1, b2; svStep(x, c.a1, c.a2, c.a3, s.z0, s.z1, b1); const T y1 = x - c.k * b1; svStep(y1, c.b1, c.b2, c.b3, s.z2, s.z3, b2); return y1 - c.k * b2; }   // Notch: two notches, Shape pulls them apart (up to an octave either side), Resonance narrows them
  if (TYPE == 9) { T y = x + fsat(s.hp) * b.res * 0.9f, p; svStep(y, c.a1, c.a2, c.a3, s.z0, s.z1, p); y -= 2.4f * p; svStep(y, c.b1, c.b2, c.b3, s.z2, s.z3, p); y -= 2.4f * p; s.hp = y; return (x + y) * 0.5f; }   // Phaser: two all-pass stages either side of the cutoff mixed with the dry signal: a peak at the cutoff with a notch each side; Resonance feeds back, Shape spreads them
  if (TYPE == 2) {   // Ladder (transistor ladder), solved without a one-sample delay in its feedback (so resonance rings as a real ladder's does); Shape: 24→12 dB. One saturator where the feedback meets the input: the ladder's character, cheaply
    const T in = x * dg, y4 = (c.a2 * in + c.a3 * s.z0 + c.b1 * s.z1 + c.b2 * s.z2 + c.B * s.z3) * c.w; const T u = satBy(in + 1e-18f, s.lx, c.k * y4, b.os);
    const T v0 = (u - s.z0) * c.G, y0 = v0 + s.z0, v1 = (y0 - s.z1) * c.G, y1 = v1 + s.z1, v2 = (y1 - s.z2) * c.G, y2 = v2 + s.z2, v3 = (y2 - s.z3) * c.G, y3 = v3 + s.z3; s.z0 = y0 + v0; s.z1 = y1 + v1; s.z2 = y2 + v2; s.z3 = y3 + v3;
    return (y3 + (y1 - y3) * shp) * c.m; }
  if (TYPE == 3) { s.hp += (s.z3 - s.hp) * c.w; const T in = satBy(x * dg, s.lx, c.k * (s.z3 - s.hp), b.os); const float gg = c.G;   // Diode (303-like); Shape: squelch. Each stage loads the next (a coupled ladder, unity gain at DC)
    s.z0 += gg * (in - 1.4f * s.z0 + 0.4f * s.z1); s.z1 += gg * (s.z0 - 1.4f * s.z1 + 0.4f * s.z2); s.z2 += gg * (s.z1 - 1.4f * s.z2 + 0.4f * s.z3); s.z3 += gg * (s.z2 - s.z3); s.z0 = fsat(s.z0); return (0.65f * s.z2 + 0.55f * s.z3) * c.m; }
  if (TYPE == 4) { const T in = dg > 1.01f ? satBy(x * dg, s.lx, b.os) : x, v3 = in - s.z1, v1 = c.a1 * s.z0 + c.a2 * v3, v2 = s.z1 + c.a2 * s.z0 + c.a3 * v3; s.z0 = 3.5f * fsat((2.f * v1 - s.z0) * 0.2857f); s.z1 = 2.f * v2 - s.z1;   // Screamer (a screaming semi-modular filter): resonance through a clipper; Shape: low-pass ↔ high-pass
    const T hp = in - c.k * v1 - v2; return (v2 + (hp - v2) * shp) * 0.8f; }
  return x; }
// Formant: three vowel resonances; Shape picks the vowel (a e i o u), cutoff shifts them
template <class T> INL T vowStep(FltS<T>& s, const FltB& b, const float (*a)[3], float m, T x) {
  if (b.dg > 1.01f) x = satBy(x * b.dg, s.lx, b.os); T p, y; svStep(x, a[0][0], a[0][1], a[0][2], s.z0, s.z1, p); y = p; svStep(x, a[1][0], a[1][1], a[1][2], s.s1, s.z2, p); y += p * 0.5f; svStep(x, a[2][0], a[2][1], a[2][2], s.s2, s.z3, p); return (y + p * 0.25f) * m; }
static float vowCoef(const FltB& b, float (*a)[3]) {
  static const float FT[5][3] = { { 800, 1150, 2900 }, { 350, 2000, 2800 }, { 270, 2140, 2950 }, { 450, 800, 2830 }, { 325, 700, 2700 } };
  const float vv = b.shp * 3.999f, sh = b.fc / 1000.f, Q = 3.f + b.res * 15.f; const i32 vi = (i32)vv; const float vf = vv - vi;
  for (i32 k = 0; k < 3; k++) svCoef(ftan(3.14159265f * clampf((FT[vi][k] + (FT[vi + 1][k] - FT[vi][k]) * vf) * sh, 40.f, 0.42f * SR) / SR), 1.f / Q, a[k][0], a[k][1], a[k][2]);
  return 0.95f * 1.7320508f / __builtin_sqrtf(Q); }   // a resonance's peak grows with Q: only by its square root here, so sharp vowels don't jump out
// Comb: tuned to the cutoff, Resonance = feedback (Shape flips it negative for hollow tones)
struct CombC { i32 a; float f, k; };
INL float combStep(SVoice* v, i32 c, i32 cw, const CombC& q, float x) { const i32 i0 = (cw - q.a) & (CMB - 1); const float* b = v->cmb[c], s = b[i0], d = s + (b[(i0 + 1) & (CMB - 1)] - s) * q.f; v->cmb[c][cw] = fsat(x + d * q.k); return (x + d) * 0.6f; }
INL float combBoth(SVoice* v, i32 w, const CombC& q, float x) { return combStep(v, 0, w, q, x); } INL f2 combBoth(SVoice* v, i32 w, const CombC& q, f2 x) { return (f2){ combStep(v, 0, w, q, x[0]), combStep(v, 1, w, q, x[1]) }; }
static CombC combCoef(const FltB& b) { const float dl = clampf(SR / b.fc, 2.f, (float)(CMB - 4)); const i32 w = (i32)dl; const float f = dl - w; return { f > 0.f ? w + 1 : w, f > 0.f ? 1.f - f : 0.f, b.res * 0.97f * (b.shp > 0.5f ? -1.f : 1.f) }; }
template <class T> INL T splitStep(FltS<T>& s, const float* hb, T x) { const T y = hb[0] * x + s.h0; s.h0 = hb[1] * x - hb[3] * y + s.h1; s.h1 = hb[2] * x - hb[4] * y; const T z = hb[0] * y + s.h2; s.h2 = hb[1] * y - hb[3] * z + s.h3; s.h3 = hb[2] * y - hb[4] * z; return z; }
// a block through one filter, nothing fed back from its end
template <i32 TYPE, class T> static NOINL void fltRun(SVoice* v, const FltB& b, float* l, float* r, i32 n) {
  FltS<T> s; fltLoad(s, v); FltC c; T x = T(); fltCoef<TYPE>(c, b, b.g0 + b.gd * (float)(b.i0 + 1)); const i32 mv = b.gd != 0.f && TYPE != 9 && !(TYPE == 8 && b.shp > 0.001f); const float mk = b.mk;
  for (i32 i = 0; i < n; i++) { if (mv) fltCoef<TYPE>(c, b, b.g0 + b.gd * (float)(b.i0 + i + 1)); x = fltStep<TYPE>(s, b, c, lr(l, r, i, T())) * mk; toLR(l, r, i, x); }
  s.fb = x; fltSave(s, v); }
template <class T> static NOINL void fltVow(SVoice* v, const FltB& b, float* l, float* r, i32 n) { FltS<T> s; fltLoad(s, v); float a[3][3]; const float m = vowCoef(b, a) * b.mk; T x = T(); for (i32 i = 0; i < n; i++) { x = vowStep(s, b, a, m, lr(l, r, i, T())); toLR(l, r, i, x); } s.fb = x; fltSave(s, v); }
template <class T> static NOINL void fltComb(SVoice* v, const FltB& b, float* l, float* r, i32 n) { FltS<T> s; fltLoad(s, v); const CombC q = combCoef(b); T x = T(); i32 w = v->cw;
  for (i32 i = 0; i < n; i++, w = (w + 1) & (CMB - 1)) { x = lr(l, r, i, T()); if (b.dg > 1.01f) x = satBy(x * b.dg, s.lx, b.os); x = combBoth(v, w, q, x) * b.mk; toLR(l, r, i, x); } v->cw = w; s.fb = x; fltSave(s, v); }
template <class T> static NOINL void fltDrive(SVoice* v, const FltB& b, float* l, float* r, i32 n) { FltS<T> s; fltLoad(s, v); T x = T(); for (i32 i = 0; i < n; i++) { x = satBy(lr(l, r, i, T()) * b.dg, s.lx, b.os) * b.mk; toLR(l, r, i, x); } s.fb = x; fltSave(s, v); }
template <class T> static NOINL void fltSplit(SVoice* v, const FltB& b, float* l, float* r, i32 n) { FltS<T> s; fltLoad(s, v); for (i32 i = 0; i < n; i++) toLR(l, r, i, splitStep(s, b.hb, lr(l, r, i, T()))); fltSave(s, v); }
// with feedback from the filter's end to its start: everything in between goes one sample at a time
template <class T> static NOINL void fltLoop(SVoice* v, const FltB& b, float* l, float* r, i32 n) {
  FltS<T> s; fltLoad(s, v); FltC c; float a[3][3], m = b.mk; CombC q = { 0, 0.f, 0.f }; i32 w = v->cw; if (b.type == 5) m *= vowCoef(b, a); if (b.type == 6) q = combCoef(b);
  for (i32 i = 0; i < n; i++) { T x = lr(l, r, i, T()) + b.fb * fsat(s.fb * 1.5f); if (b.split) x = splitStep(s, b.hb, x); if (b.pre) x += b.pre[i]; const float g = b.g0 + b.gd * (float)(b.i0 + i + 1);
    switch (b.type) {
#define FLT(k) case k: fltCoef<k>(c, b, g); x = fltStep<k>(s, b, c, x) * m; break;
      FLT(1) FLT(2) FLT(3) FLT(4) FLT(7) FLT(8) FLT(9)
#undef FLT
      case 5: x = vowStep(s, b, a, m, x); break; case 6: if (b.dg > 1.01f) x = satBy(x * b.dg, s.lx, b.os); x = combBoth(v, w, q, x) * m; w = (w + 1) & (CMB - 1); break;
      default: if (b.dg > 1.01f) x = satBy(x * b.dg, s.lx, b.os) * m; }
    s.fb = x; toLR(l, r, i, x); }
  v->cw = w; fltSave(s, v); }
template <class T> static void fltAll(SVoice* v, const FltB& b, float* l, float* r, i32 n) {
  if (b.fb > 0.f) { fltLoop<T>(v, b, l, r, n); return; }
  if (b.split) fltSplit<T>(v, b, l, r, n); if (b.pre) { addTo(l, b.pre, n); if (r != l) addTo(r, b.pre, n); }
  switch (b.type) { case 1: fltRun<1, T>(v, b, l, r, n); break; case 2: fltRun<2, T>(v, b, l, r, n); break; case 3: fltRun<3, T>(v, b, l, r, n); break; case 4: fltRun<4, T>(v, b, l, r, n); break; case 5: fltVow<T>(v, b, l, r, n); break; case 6: fltComb<T>(v, b, l, r, n); break;
    case 7: fltRun<7, T>(v, b, l, r, n); break; case 8: fltRun<8, T>(v, b, l, r, n); break; case 9: fltRun<9, T>(v, b, l, r, n); break; default: if (b.dg > 1.01f) fltDrive<T>(v, b, l, r, n); else { v->fb[0] = l[n - 1]; v->fb[1] = r[n - 1]; } } }

/* ---------- render ---------- */
static float srcVal(const SVoice* v, const Patch* P, i32 s, float o3) {
  switch (s) { case 0: return v->ev[0]; case 1: return v->ev[1]; case 2: return v->ev[2]; case 3: case 4: case 5: case 6: return v->ls[s - 3];
    case 7: return v->vel; case 8: return clampf(v->semi / 48.f, -1.f, 1.f); case 9: return v->rnd; case 10: return v->alt; case 11: return o3; case 16: return chBendN[v->pad];
    default: return P->p[SP_M1 + (s - 12)]; }
}
static void xVerbRun(i32 pi, Patch* P, i32 n);
// one voice, one block. n: samples at the voice's own rate (twice nb when it runs at twice the rate, with SR doubled around the call)
static void synVoice(SVoice* v, i32 vi, Patch* P, float* L, float* R, i32 n, i32 nb, float dt, float beat) {
  float* m = v->m;
  // gate
  if (v->held && v->relIn >= 0.0) { v->relIn -= nb; if (v->relIn <= 0.0) { v->relIn = -1.0; svGate(v); } }
  // LFOs (rates from last block's modulated values: sources can modulate sources)
  float o3 = 0.f;
  for (i32 k = 0; k < 4; k++) { if (!(P->srcUsed & (8u << k))) continue; i32 b = SP_L1Y + k * 6, mode = disc(m[b + 3], 3); float hz = disc(m[b], 2) ? 1.f / (lfoDivBeats[disc(m[b + 2], NLFODIV)] * beat) : spP(P, b + 1, m[b + 1]);
    float ph; if (mode == 1) ph = P->gph[k] + m[b + 5]; else { if (!v->ldone[k]) { v->lph[k] += hz * dt; if (mode == 0) v->lph[k] -= floorf_(v->lph[k]); if (mode == 2 && v->lph[k] >= 1.f + m[b + 5]) { v->ldone[k] = 1; v->lph[k] = 0.9999f + m[b + 5]; } } ph = v->lph[k]; }
    ph -= floorf_(ph); float fi = ph * LFOT; i32 i0 = (i32)fi; float fr = fi - i0; const float* T = P->lfo[k]; float x = T[i0 & (LFOT - 1)] + (T[(i0 + 1) & (LFOT - 1)] - T[i0 & (LFOT - 1)]) * fr;
    v->lv[k] = x; float sm = m[b + 4]; v->ls[k] = sm > 0.001f ? v->ls[k] + (x - v->ls[k]) * (1.f - fexp(-dt / (0.0005f + sm * sm * 0.5f))) : x; }
  if (disc(m[SP_O3X], 2)) { const float s = spP(P, SP_O3R, m[SP_O3R]) * dt; v->ph[2][0] += phU(s - floorf_(s)); o3 = oscWave(disc(m[SP_O3W], 5), phF(v->ph[2][0]), 0.001f, m[SP_O3P] * .9f + .05f); }
  // envelopes
  float eK[4]; { const float dq = (float)(n - v->dly) / SR * 0.25f; for (i32 k = 0; k < 4; k++) { envStep(v, 0, m, dq, SP_AA); eK[k] = v->ev[0]; } }   // the amp envelope in quarter blocks (fast attacks stay fast)
  if ((P->srcUsed & 2u) || fabsf_(m[SP_FEN] - 0.5f) > 0.001f) envStep(v, 1, m, dt, SP_2A); if (P->srcUsed & 4u) envStep(v, 2, m, dt, SP_3A);
  if (v->st[0] == 5 && v->ev[0] <= 0.f && !v->xhit) { v->on = 0; return; }   // (a ringing hit keeps an FX voice alive)
  // modulation: base parameters plus every route (curve, via), clamped to range
  if (P->nr) for (i32 i = 0; i < NSP; i++) m[i] = P->p[i]; else __builtin_memcpy(m, P->p, sizeof(float) * NSP);
  for (i32 r = 0; r < P->nr; r++) { const Route* q = &P->r[r]; float x = srcVal(v, P, q->src, o3);
    switch (q->curve) { case 1: x = x * fabsf_(x); break; case 2: x = (x < 0 ? -1.f : 1.f) * sqrtf_(fabsf_(x)); break; case 3: { float a = fabsf_(x); a = a * a * (3.f - 2.f * a); x = x < 0 ? -a : a; } }
    if (q->via >= 0) { float w = srcVal(v, P, q->via, o3); x *= q->via >= 3 && q->via <= 6 ? (w + 1.f) * 0.5f : w; }
    m[q->dst] += x * q->amt; }
  for (i32 i = 0; i < NSP; i++) if (P->used[i]) m[i] = clampf(m[i], 0.f, 1.f);
  if (P->nfr && (!P->scOn || v->age >= P->scAge)) { for (i32 k = 0; k < NSRC; k++) P->sc[k] = srcVal(v, P, k, o3); P->scOn = 1; P->scAge = v->age; }   // the pad's effects follow its newest note
  // pitch (glide in semitones), drift
  if (v->semi != v->semiT) { float g = P->glide; if (g < 0.001f) v->semi = v->semiT; else { v->semi = v->semiT + (v->semi - v->semiT) * fexp(-dt * 4.f / g); if (fabsf_(v->semi - v->semiT) < 0.002f) v->semi = v->semiT; } }
  const float drift = m[SP_DRI];
  for (i32 o = 0; o < 3; o++) { if ((svAge + vi * 7 + o) % 23 == 0) v->drT[o] = frnd(&svRng); v->dr[o] += (v->drT[o] - v->dr[o]) * 0.02f; }
  const float pitS = spP(P, SP_PIT, m[SP_PIT]);   // Pitch: the whole voice up or down (and where pitch modulation lands)
  const float f0 = 130.8128f * fexp((v->semi + pitS + chBendS[v->pad] + v->dr[0] * drift * 0.12f) * 0.0577622650f);
  // oscillators
  AnaB A; i32 nOn = 0;
  blInit();
  for (i32 o = 0; o < 3; o++) { i32 b = o == 0 ? SP_O1W : o == 1 ? SP_O2W : SP_O3W; A.W[o] = disc(m[b], 5);
    float semis = spP(P, b + 1, m[b + 1]) * 12.f + spP(P, b + 2, m[b + 2]) + spP(P, b + 3, m[b + 3]) * 0.01f + v->dr[o] * drift * 0.1f;
    A.inc[o] = clampf(f0 * fexp(semis * 0.0577622650f) / SR, 0.f, 0.45f); A.lvl[o] = m[b + 4]; A.pw[o] = spP(P, b + 5, m[b + 5]);
    if (o == 2 && disc(m[SP_O3X], 2)) A.lvl[o] = 0.f; if (A.lvl[o] > 0.0005f) nOn++; }
  // FM engine: per-block operator setup (frequency, table, envelope → amplitude ramp, filter coefficients)
  const i32 isFM = disc(m[SP_ENG], NENG) == 1;
  FmB F; F.on = 0;
  if (isFM) { fmInit(); nOn = 1; F.alg = disc(m[SP_ALG], NALG); F.s = m[SP_FMD] * 2.f; F.fb = m[SP_FFB] * m[SP_FFB] * 0.9f;
    for (i32 k = 0; k < 4; k++) { const i32 b = SP_F1M + k * FSTRIDE; const float lv = m[b + 6], l2 = lv * lv;
      F.mode[k] = disc(m[b], NOPMODE); i32 w = disc(m[b + 1], NFMWAVE); F.nz[k] = w == 9;
      float c = spP(P, b + 2, m[b + 2]), ratio = (c < 0.5f ? 0.5f : c) * (1.f + m[b + 3]);
      float hz = disc(m[b + 4], 2) ? spP(P, b + 5, m[b + 5]) : f0 * ratio; F.inc[k] = clampf(hz / SR, 0.f, 0.49f);
      i32 lvl = 0; { float top = hz; if (v->os && F.mode[k] != 1) for (i32 j = k + 1; j < 4; j++) if ((algTgt[F.alg][j] >> k) & 1) top += 6.28318531f * F.s * fabsf_(v->oamp[j]) * v->oinc[j] * SR;   // the operators above it, as they were a block ago
      const float H = (v->os ? 0.3f : 0.45f) * SR / maxf(top, 1.f); while (lvl < FMIP - 1 && (256 >> lvl) > H) lvl++; } F.t[k] = fmTab[w][lvl] ? fmTab[w][lvl] : fmTab[0][0];
      float e = 0.f; if (l2 > 1e-7f) { opEnvStep(v, k, m, b, dt); e = v->oev[k]; } else v->oev[k] = 0.f;
      const float a1o = e * l2; F.a0[k] = v->oamp[k]; F.da[k] = (a1o - F.a0[k]) / n; v->oamp[k] = a1o; if (a1o > 1e-7f || F.a0[k] > 1e-7f) F.on |= 1 << k;
      v->oinc[k] = F.inc[k]; F.amt[k] = m[b + 7]; F.fc[k] = clampf(hz, 20.f, 0.45f * SR); F.g[k] = ftan(3.14159265f * F.fc[k] / SR); F.k[k] = 2.f - 1.96f * m[b + 8]; } }
  // Wavetable engine: per-block setup for oscillators A and B
  const i32 isWT = disc(m[SP_ENG], NENG) == 2; WtB T2; T2.on = 0;
  if (isWT) { fmInit(); nOn = 1;
    for (i32 o = 0; o < 2; o++) { const i32 b = SP_WAP + o * WSTRIDE, id = P->wt[o]; T2.lvl[o] = m[b + 4]; const i32 bo = SP_WAP + (1 - o) * WSTRIDE, xmod = disc(m[bo + 5], NWARP) >= 6 && m[bo + 6] > 0.0005f;   // the other oscillator takes this one for FM, AM or Ring: run it even when it's silent
      if (!id || (T2.lvl[o] < 0.0005f && !xmod)) continue; const WTab* T = &wtab[id];
      float semis = spP(P, b + 1, m[b + 1]) * 12.f + spP(P, b + 2, m[b + 2]) + spP(P, b + 3, m[b + 3]) * 0.01f + v->dr[o] * drift * 0.1f, hz = f0 * fexp(semis * 0.0577622650f);
      T2.inc[o] = clampf(hz / SR, 0.f, 0.45f); i32 l = 0; T2.w[o] = disc(m[b + 5], NWARP); T2.amt[o] = m[b + 6];
      if (P->gen >= 2) { const float a = T2.amt[o], fast = T2.w[o] == 1 ? 1.f + a * 7.f : T2.w[o] == 2 ? 1.f + fabsf_(a - 0.5f) * 2.6f : T2.w[o] == 3 ? 0.5f / (0.5f - a * 0.47f) : 1.f, far = T2.w[o] == 6 ? 6.28318531f * a * a * 6.4f * T2.inc[1 - o] * SR : 0.f, H = (v->os ? 0.3f * SR : SR - 20000.f) / maxf(hz * fast + far, 1.f);
        while (l < WTLV - 1 && wtHarm(l) > H) l++; }   // the harmonics that stay below the top even where the warp reads fastest
      else { const float H = 0.45f * SR / maxf(hz, 1.f); while (l < WTLV - 1 && wtHarm(l) > H) l += 2; }
      const float fi = clampf(m[b], 0.f, 1.f) * (T->F - 1); i32 i0 = (i32)fi; if (i0 > T->F - 2) i0 = T->F > 1 ? T->F - 2 : 0; T2.fr[o] = T->F > 1 ? fi - i0 : 0.f; const i32 i1 = T->F > 1 ? i0 + 1 : 0;
      T2.len[o] = wtLenL(l); T2.a[o] = T->lv[l] + i0 * T2.len[o]; T2.b[o] = T->lv[l] + i1 * T2.len[o]; T2.fa[o] = T->fund + i0 * 2; T2.fb[o] = T->fund + i1 * 2;
      T2.nof[o] = disc(m[b + 7], 2); T2.on |= 1 << o; } }
  // Granular engine: spawn grains for this block (density or tempo lock; Stretch keeps them evenly overlapped)
  const i32 isGR = disc(m[SP_ENG], NENG) == 3; const Samp* GS = 0; float gNorm = 0, gShape = 0; if (isGR) nOn = 0;   // no source yet: silent, never the analog oscillators
  if (isGR && P->gsrc && samp[P->gsrc].d) { GS = &samp[P->gsrc]; nOn = 1; fmInit();
    const i32 stretch = disc(m[SP_GMO], 2), lock = disc(m[SP_GTL], 4); const float size = spP(P, SP_GSZ, m[SP_GSZ]), dens = spP(P, SP_GDE, m[SP_GDE]), scan = spP(P, SP_GSC, m[SP_GSC]);
    const float fr = (float)GS->frames, ssr = GS->sr, keyR = disc(m[SP_GKT], 2) ? f0 / 130.8128f : f0 / 130.8128f / fexp(v->semi * 0.0577622650f);
    if (v->gph < 0.0) v->gph = m[SP_GPO] * fr;                                     // the playhead starts at Position, then scans
    v->gph += scan * dt * ssr; if (v->gph >= fr) v->gph -= fr * (i32)(v->gph / fr); if (v->gph < 0.0) v->gph += fr * (1 + (i32)(-v->gph / fr));
    const float interval = stretch ? size * 0.25f : lock ? (lock == 1 ? 0.5f : lock == 2 ? 0.25f : 0.125f) * 60.f / BPM : 1.f / dens;
    i32 live = 0; for (i32 k = 0; k < NSV; k++) if (sv[k].on) for (i32 g = 0; g < NGRAIN; g++) live += sv[k].gr[g].on;
    v->gtm -= dt;
    while (v->gtm <= 0.f) { const float due = maxf(0.f, v->gtm + dt) * SR; v->gtm += interval * (stretch || lock ? 1.f : 0.8f + 0.4f * (frnd(&v->grng) * 0.5f + 0.5f));
      if (live >= GRAIN_CAP) continue;   // past the shared ceiling the cloud thins instead of overloading
      i32 slot = -1; for (i32 g = 0; g < NGRAIN; g++) if (!v->gr[g].on) { slot = g; break; } if (slot < 0) continue;
      Grain* G = &v->gr[slot]; const float rp = frnd(&v->grng), rs = frnd(&v->grng), rr = frnd(&v->grng) * 0.5f + 0.5f, rpn = frnd(&v->grng);
      float inc = keyR * ssr / SR; if (m[SP_GPS] > 0.001f && !stretch) inc *= fexp(rs * spP(P, SP_GPS, m[SP_GPS]) * 0.0577622650f);
      const float len = size * SR; double pos = v->gph + (stretch ? 0.0 : (double)(rp * m[SP_GSP] * 0.5f * ssr));
      if (rr < m[SP_GRV]) { inc = -inc; pos += (double)(len * -inc); }
      while (pos < 0.0) pos += fr; while (pos >= fr) pos -= fr;
      const float pn = rpn * m[SP_GST]; G->gl = sqrtf_(0.5f * (1.f - pn)); G->gr = sqrtf_(0.5f * (1.f + pn)); G->pos = pos; G->inc = inc; G->t = -due; G->len = len; G->on = 1; live++; }
    gNorm = 1.4f / sqrtf_(maxf(1.f, (stretch ? 4.f : (lock ? size / interval : dens * size)))); gShape = 0.5f * (1.f - m[SP_GSH]) + 0.01f; }
  // Sub engine: per-block pitch (with the 808 drop), harmonic amplitudes, crossover and tone filters, drive
  const i32 isSU = disc(m[SP_ENG], NENG) == 4; float suInc = 0; SubB S; S.hn = 0; S.wide = 0;
  if (isSU) { nOn = 0; fmInit();
    float drop = 0; if (m[SP_SPA] > 0.0005f) { const float T = spP(P, SP_SPT, m[SP_SPT]), x = clampf(v->sut / T, 0.f, 1.f); drop = spP(P, SP_SPA, m[SP_SPA]) * (1.f - curve_frac(x, linmap(m[SP_SPC], -0.85f, 0.85f))); }
    v->sut += dt;
    const float fS = 130.8128f * fexp((v->semi + pitS + chBendS[v->pad] + drop + spP(P, SP_SUO, m[SP_SUO]) * 12.f) * 0.0577622650f); suInc = clampf(fS / SR, 0.f, 0.45f); S.lvl = m[SP_SUL];
    const float sh = m[SP_SUS], amt = m[SP_SHM], oe = linmap(m[SP_SHO], -1.f, 1.f), tilt = linmap(m[SP_SHT], -1.f, 1.f);
    for (i32 k = 2; k <= 13; k++) { float a = 0;
      if (k & 1) { const float tri = ((k >> 1) & 1 ? -1.f : 1.f) / (float)(k * k), sq = 1.f / k; a = sh <= 0.5f ? tri * sh * 2.f : tri * (2.f - sh * 2.f) + sq * (sh * 2.f - 1.f); }
      if (k <= 5) a += m[SP_SH2 + k - 2] * 0.6f;
      a *= amt * ((k & 1) ? 1.f - oe : 1.f + oe) * fexp(tilt * 1.5f * flog((float)k * 0.5f));
      if (k * suInc >= 0.45f) a = 0.f; S.h[k] = a; if (a != 0.f) S.hn = k; }
    S.wide = m[SP_SHW] > 0.001f; S.off = m[SP_SHW] * 0.55f;
    S.xg = ftan(3.14159265f * clampf(spP(P, SP_SXO, m[SP_SXO]), 20.f, 0.4f * SR) / SR); S.tg = ftan(3.14159265f * clampf(spP(P, SP_STO, m[SP_STO]), 40.f, 0.42f * SR) / SR);
    S.mode = disc(m[SP_SDM], 3); S.dg = 1.f + m[SP_SDR] * m[SP_SDR] * 24.f; S.dn = 1.f / fsat(S.dg); if (m[SP_SDR] < 0.001f) S.mode = -1;
    S.cka = m[SP_CKL]; S.ckc = onepole(spP(P, SP_CKT, m[SP_CKT])); }
  // Instrument engine: the zone's sample, repitched from its root; loops between its loop points (or plays once); Width adds a detuned second read
  const i32 isIN = disc(m[SP_ENG], NENG) == 5; const Samp* IS = 0; const Zone* IZ = 0; float iInc = 0, iInc2 = 0, iG = 0, iLp = 0; i32 iLoop = 0, iW = 0;
  if (isIN) { nOn = 0; if (v->idone) { v->on = 0; return; }
    if (P->isid && v->izn >= 0 && v->izn < P->inz && samp[P->isid].d) { IS = &samp[P->isid]; IZ = &P->iz[v->izn];
      const float semis = v->semi + pitS + chBendS[v->pad] + spP(P, SP_IOC, m[SP_IOC]) * 12.f + spP(P, SP_ISE, m[SP_ISE]) + spP(P, SP_IFI, m[SP_IFI]) * 0.01f - IZ->root;
      iInc = fexp(semis * 0.0577622650f) * IS->sr / SR; iW = m[SP_IWD] > 0.001f; iInc2 = iInc * fexp(m[SP_IWD] * 0.12f * 0.0577622650f); iInc *= fexp(-m[SP_IWD] * 0.12f * 0.0577622650f);
      iLoop = !disc(m[SP_ILO], 2) && IZ->le > IZ->ls + 8; iG = IZ->g;
      iLp = onepole(minf(0.45f * SR, 20000.f * fexp(-m[SP_IVT] * (1.f - v->vel) * 4.f * 0.693147181f))); } }
  // FX engine: the sweep (bars, free time or by hand) sets everything once per block: tone pitch, noise band, level; the motion rides on it
  const i32 isX = disc(m[SP_ENG], NENG) == 6; XVerb* xRv = 0;
  FxB X; X.wg = 0; i32 xHt = 0; float xHf = 0, xHtau = 1, xHc = 0, xHl = 0;
  if (isX) { nOn = 0; xEnv(m);
    static const float XB[7] = { 1, 2, 4, 8, 16, 32, 64 };
    const i32 mode = disc(m[SP_XSM], 3); const float T = mode == 0 ? XB[disc(m[SP_XBL], 7)] * beat : spP(P, SP_XST, m[SP_XST]);
    const float raw = mode == 2 ? m[SP_XPO] : v->xt / maxf(T, .001f), was = v->xx; v->xx = raw;
    float x = clampf(raw, 0.f, 1.f); if (disc(m[SP_XDI], 2)) x = x < .5f ? x * 2.f : 2.f - x * 2.f;
    const float sw = curve_frac(x, linmap(m[SP_XSC], -0.85f, 0.85f));
    // the hit: at the very start, or the moment the sweep reaches its end
    const i32 hitAt = disc(m[SP_XHW], 2); xHl = m[SP_XHL];
    if (xHl > 0.0005f && ((hitAt == 0 && v->xt == 0.f) || (hitAt == 1 && raw >= 0.999f && (was < 0.999f || (v->xt == 0.f && mode == 2))))) { v->xhit = 1; v->xht = 0.f; v->xhp = 0.f; }
    if (mode != 2 && raw >= 1.f && !v->xend) { v->xend = 1; if (v->held && disc(m[SP_XPL], 2)) svRelease(v); }   // a one-shot lets go at the end (held or not)
    if (v->xpend && v->xend) { v->xpend = 0; svRelease(v); }
    v->xt += dt;
    // motion: synced, and it can speed up (or slow down) along the sweep
    X.mo = disc(m[SP_XMO], 6); const float amt = m[SP_XMA];
    const float hz = 1.f / (lfoDivBeats[disc(m[SP_XMR], NLFODIV)] * beat) * fexp(linmap(m[SP_XRU], -1.f, 1.f) * 3.f * sw * 0.693147181f);
    if (X.mo) { v->xwp += hz * dt; v->xwp -= floorf_(v->xwp); } const float ph = v->xwp;
    float pOff = 0.f, gate = 1.f;
    if (X.mo == 1) { pOff = amt * 36.f * fexp(-ph * 7.f); gate = maxf(0.05f, 1.f - amt * (1.f - fexp(-ph * 4.f))); }   // laser: a zap each cycle
    else if (X.mo == 5) { const float q = 1.f - ph; pOff = amt * 36.f * fexp(-q * 7.f); gate = maxf(0.05f, 1.f - amt * (1.f - fexp(-q * 4.f))); }   // woop: a laser played backwards, rising into the beat
    else if (X.mo == 3) pOff = amt * 12.f * fsin(6.28318531f * ph);                                                        // siren
    else if (X.mo == 4) gate = ph < 0.5f ? 1.f : 1.f - amt;                                                                 // stutter
    else if (X.mo == 2) X.wg = ftan(3.14159265f * clampf(18000.f * fexp(-amt * 8.f * (0.5f - 0.5f * fcos(6.28318531f * ph)) * 0.693147181f), 40.f, 0.42f * SR) / SR);   // wobble: a low-pass
    // size: one thin voice up to four wide detuned ones with a sub an octave under; the noise opens out to full stereo
    const float size = m[SP_XSZ];
    X.tl = m[SP_XOL]; X.w = disc(m[SP_XWV], 5); X.u = 1 + (i32)(size * 3.f + 0.5f); if (X.u > 4) X.u = 4;
    const float semis = v->semi + pitS + chBendS[v->pad] + linmap(m[SP_XPF], -48.f, 48.f) + (linmap(m[SP_XPT], -48.f, 48.f) - linmap(m[SP_XPF], -48.f, 48.f)) * sw + pOff;
    X.inc = clampf(130.8128f * fexp(semis * 0.0577622650f) / SR, 0.f, 0.45f);
    for (i32 u = 0; u < X.u; u++) { const float q = X.u > 1 ? 2.f * u / (X.u - 1) - 1.f : 0.f; X.dm[u] = fexp(q * size * 0.3f * 0.0577622650f); const float pn = q * size;
      X.pl[u] = sqrtf_(0.5f * (1.f - pn)) * 1.41421356f / sqrtf_((float)X.u) * X.tl; X.pr[u] = sqrtf_(0.5f * (1.f + pn)) * 1.41421356f / sqrtf_((float)X.u) * X.tl; }
    for (i32 u = 0; u < X.u; u++) X.t[u] = blFor(X.w, X.inc * X.dm[u]);
    X.sub = size > 0.45f ? X.tl * (size - 0.45f) / 0.55f * 0.6f : 0.f;
    // noise: coloured, then a band (or low-pass / high-pass) that travels from From to To
    X.nl = m[SP_XNL]; X.nw = size; X.nc = 1.f / sqrtf_((1.f - size) * (1.f - size) + size * size); X.nf = disc(m[SP_XNF], 3);
    const float col = linmap(m[SP_XNC], -1.f, 1.f); X.nlp = onepole(col < 0 ? expmap(1.f + col, 300.f, 20000.f) : 20000.f); X.nhp = onepole(col > 0 ? expmap(col, 20.f, 6000.f) : 20.f);
    const float f0n = spP(P, SP_XBF, m[SP_XBF]), f1n = spP(P, SP_XBT, m[SP_XBT]), fcn = clampf(f0n * fexp(flog(f1n / f0n) * sw), 20.f, 0.42f * SR), wd = m[SP_XBQ];
    X.bg = ftan(3.14159265f * fcn / SR);
    if (X.nf == 0) { const float Q = expmap(1.f - wd, 0.6f, 14.f); X.bk = 1.f / Q; X.nl *= sqrtf_(Q) * 0.9f * fexp(flog(1000.f / fcn) * 0.25f); } else { X.bk = expmap(wd, 0.12f, 1.41421356f); X.nl *= sqrtf_(X.bk / 1.41421356f); }   // a resonant low/high-pass rings louder the narrower it gets: taken back   // a band's power grows with its frequency: half of that is taken back
    if (P->p[SP_XSP] > 0.001f) { if (!P->xr) { P->xr = (XVerb*)tf_malloc(sizeof(XVerb)); if (P->xr) zero(P->xr, sizeof(XVerb)); } xRv = P->xr; if (xRv) { xRv->live = 1; xRv->quiet = 0; } }
    // level: Fade follows the sweep (+ fades in, − fades out), the motion's gate on top; ramped across the block
    const float fd = linmap(m[SP_XLV], -1.f, 1.f); float g = fd >= 0 ? 1.f - fd + fd * sw : 1.f + fd * sw;
    g *= gate; X.g0 = v->xg; X.g1 = g; v->xg = g;
    X.dg = 1.f + m[SP_XDR] * m[SP_XDR] * 12.f; X.dn = 1.f / fsat(X.dg * 0.5f) * 0.5f;
    X.hold = 1 + (i32)(m[SP_XGR] * m[SP_XGR] * 24.f); X.q = m[SP_XGR] > 0.01f ? fexp((16.f - m[SP_XGR] * 12.f) * 0.693147181f) : 0.f;
    // the hit's sound: a boom (a sine falling onto its note), a crack (a bright burst) or a splash (a long airy wash)
    if (v->xhit) { xHt = disc(m[SP_XHT], 3); const float tn = m[SP_XHN], dec = spP(P, SP_XHD, m[SP_XHD]); xHtau = dec / 6.9f;
      xHf = xHt == 0 ? expmap(tn, 28.f, 110.f) : 0.f; xHc = xHt == 1 ? ftan(3.14159265f * expmap(tn, 400.f, 5000.f) / SR) : xHt == 2 ? ftan(3.14159265f * expmap(tn, 1500.f, 9000.f) / SR) : 0.f;
      if (v->xht > dec * 1.2f + 0.01f) v->xhit = 0; } }
  const float fm = m[SP_O2M]; A.sync = disc(m[SP_O2Y], 2); A.fm = fm;
  const i32 U = (i32)spP(P, SP_UNI, m[SP_UNI]); const float det = m[SP_DET], spr = U > 1 ? m[SP_SPR] : 0.f, ug = 1.f / sqrtf_((float)U);
  UniB B; float *dm = B.dm, *panL = B.gl, *panR = B.gr;
  for (i32 u = 0; u < U; u++) { float x = U > 1 ? (2.f * u / (U - 1) - 1.f) : 0.f; dm[u] = fexp(x * det * det * 0.6f * 0.0577622650f * (1.f + 0.4f * fabsf_(x)));   // JP-style: outer voices spread further. The inner ones sit on the side away from their detune, so neither ear hears the sound flat or sharp
    float pn = (P->gen >= 2 && u > 0 && u < U - 1 ? -x : x) * spr; panL[u] = sqrtf_(0.5f * (1.f - pn)) * 1.41421356f * ug; panR[u] = sqrtf_(0.5f * (1.f + pn)) * 1.41421356f * ug; }
  const float osTop = v->os ? (1.f - 20000.f / SR) / 0.3f : 1.f; if (nOn)   // at twice the rate the waves still stop near 24 kHz: what bends them needs the room above
    for (i32 u = 0; u < U; u++) for (i32 o = 0; o < 3; o++) A.t[u][o] = blFor(A.W[o], minf(0.45f, (A.inc[o] + (v->os && o == 0 ? 9.42477796f * fm * fm * A.inc[1] : 0.f)) * dm[u] * osTop));   // a wave under FM leaves out the harmonics that the FM would throw past the top
  const i32 stereo = (spr > 0.001f && !isSU && !isIN && !isX) || isGR || (isSU && S.wide) || (isIN && iW) || isX;
  // filter
  const i32 ftype = isX ? 0 : disc(m[SP_FLT], 10);   // the FX engine has its own filters
  float fc = spP(P, SP_CUT, m[SP_CUT]) * fexp((m[SP_KEY] * v->semi / 12.f + linmap(m[SP_FEN], -1, 1) * 5.f * v->ev[1]) * 0.693147181f);
  fc = clampf(fc, 20.f, 0.42f * SR);
  const i32 fOpen = ftype == 1 && fc >= 18000.f && m[SP_RES] < 0.05f && m[SP_DRV] < 0.001f;   // a clean filter wide open does nothing you can hear: skipped
  if (fOpen && v->fz[0][0] != 0.f) zero(v->fz, sizeof(v->fz)); const float fg = ftan(3.14159265f * fc / SR), res = m[SP_RES], shp = m[SP_SHP], fdg = isX ? 1.f : 1.f + m[SP_DRV] * m[SP_DRV] * 15.f, fmk = 1.f / (1.f + m[SP_DRV] * 1.5f);
  const float fg0 = P->gen >= 2 && v->g0 > 0.f ? v->g0 : fg, fgd = (fg - fg0) / n; v->g0 = fg;   // the cutoff glides across the block instead of stepping
  const float fmkT = 1.f / (1.f + m[SP_DRV] * 1.5f * (ftype == 2 ? 2.2f : ftype == 3 ? 1.8f : ftype == 5 ? 0.4f : 1.f));   // each model's own loudness as it is driven
  float ga = 0.f, gb = 0.f;
  if (ftype == 8 && shp > 0.001f) { const float r = fexp(shp * 0.69314718f); ga = ftan(3.14159265f * minf(fc / r, 0.45f * SR) / SR); gb = ftan(3.14159265f * minf(fc * r, 0.45f * SR) / SR); }
  if (ftype == 9) { const float r = fexp((0.35f + shp * 1.2f) * 0.69314718f); ga = ftan(3.14159265f * minf(fc / r, 0.45f * SR) / SR); gb = ftan(3.14159265f * minf(fc * r, 0.45f * SR) / SR); }
  const float fbk = isX ? 0.f : m[SP_FBK] * 0.9f;
  // sub split (key-tracked LR4 high-pass on the engine) and the sub's matching all-pass
  const float spl = m[SP_SPL]; const i32 splitOn = !isX && spl > 0.001f && (spP(P, SP_SPN, m[SP_SPN]) >= 96.f || 48.f + v->semi < spP(P, SP_SPN, m[SP_SPN]));
  FltB C; float *hb = C.hb, apc = 0;
  if (splitOn) { float sfc = clampf(f0 * (0.6f + spl * 2.4f), 30.f, 300.f), w = ftan(3.14159265f * sfc / SR), w2 = w * w, k = 1.41421356f, a0 = 1.f / (1.f + k * w + w2);
    hb[0] = a0; hb[1] = -2.f * a0; hb[2] = a0; hb[3] = 2.f * (w2 - 1.f) * a0; hb[4] = (1.f - k * w + w2) * a0; apc = (w - 1.f) / (w + 1.f); }
  // sub oscillator
  const i32 sbF = disc(m[SP_SBF], 2), nzF = disc(m[SP_NZF], 2);   // sub and noise through the filter (else they join after it)
  const float subL = isX ? 0.f : m[SP_SBL]; const i32 subW = disc(m[SP_SBW], 3); const i32 subO = disc(m[SP_SBO], 3); const float subInc = f0 * (subO == 2 ? 0.25f : subO == 1 ? 0.5f : 1.f) / SR;   // 0, −1 or −2 octaves under osc 1
  // noise crunch
  const float nzL = isX ? 0.f : m[SP_NZL]; float nzA = 0, nzB = 0, nzDrive = 0, nzMk = 0, nzTone = 0, nzhg = 0, bodyInc = 0;
  if (nzL > 0.0005f) { nzA = m[SP_NZN]; nzB = m[SP_NZB]; nzDrive = 1.f + m[SP_NZD] * m[SP_NZD] * 24.f; nzMk = 1.f / (0.35f + 0.65f * fsat(nzDrive * 0.3f)); nzTone = onepole(expmap(m[SP_NZT], 400.f, 18000.f));
    float hpf = spP(P, SP_NZH, m[SP_NZH]); if (disc(m[SP_NZK], 2)) hpf *= f0 / 261.63f; nzhg = ftan(3.14159265f * clampf(hpf, 20.f, 0.42f * SR) / SR);
    bodyInc = f0 * (disc(m[SP_NZO], 3) == 0 ? 1.f : disc(m[SP_NZO], 3) == 1 ? 0.5f : 0.25f) / SR; }
  // amp
  const float velA = 1.f - m[SP_VEL] + m[SP_VEL] * v->vel, gain = spP(P, SP_GAN, m[SP_GAN]) * velA * 0.5f;
  const i32 i0 = v->dly; v->dly = 0;
  float ampS[SBUF]; { float a = v->ampPrev; i32 p = i0;
    for (i32 k = 0; k < 4; k++) { const i32 q = i0 + (n - i0) * (k + 1) / 4; const float b = eK[k] * eK[k] * gain, d = q > p ? (b - a) / (q - p) : 0.f;
      for (i32 j = p; j < q; j++) ampS[j] = a + d * (j - p + 1); a = b; p = q; }
    v->ampPrev = a; }
  // the stages, from the sample it starts on
  const i32 c = n - i0; B.U = U; B.st = stereo; B.n = c; B.i0 = i0; if (!stereo) for (i32 u = 0; u < U; u++) B.gl[u] = B.gr[u] = (B.gl[u] + B.gr[u]) * 0.5f;
  const i32 subOn = subL > 0.0005f, nzOn = nzL > 0.0005f, late = isSU || (subOn && !sbF) || (nzOn && !nzF), pre = (subOn && sbF) || (nzOn && nzF);   // sub and noise routed into the filter join after the split
  zero(soL, c * 4); zero(soR, c * 4); if (late) zero(soX, c * 4); if (pre) zero(soP, c * 4);
  if (GS) runGrains(v, GS, gNorm, gShape, B); else if (isSU) { S.inc = phU(suInc); runSub(v, S, B); } else if (isX) runFx(v, X, i0, c, n);
  else if (IS) runInst(v, IS, IZ, P->gen >= 2, iLoop, iW, iInc, iInc2, iG, iLp, c); else if (isWT) runWT(v, T2, B); else if (isFM) runFM(v, F, B); else if (nOn) runAnalog(v, A, B);
  if (subOn) runSubOsc(v, subW, phU(subInc), subInc, subL * 0.7f, splitOn, apc, sbF ? soP : soX, c);
  if (nzOn) runNoise(v, nzL, nzA, nzB, nzDrive, nzMk, nzTone, nzhg, phU(bodyInc), nzF ? soP : soX, c);
  C.type = fOpen ? 0 : ftype; C.os = v->os; C.split = splitOn; C.i0 = i0; C.pre = pre ? soP : 0; C.res = res; C.shp = shp; C.dg = fdg; C.mk = C.type ? fmkT : fmk; C.fc = fc; C.g0 = fg0; C.gd = fgd; C.ga = ga; C.gb = gb; C.fb = fbk;
  float* sr = stereo ? soR : soL; if (SIMD || stereo) fltAll<f2>(v, C, soL, sr, c); else fltAll<float>(v, C, soL, soL, c);
  float *oL = L + i0, *oR = R + i0; const float* am = ampS + i0;
  for (i32 i = 0; i < c; i += 4) { const f4 a = ld4(am + i); f4 x = ld4(soL + i), y = ld4(sr + i); if (late) { const f4 e = ld4(soX + i); x += e; y += e; } st4n(oL + i, ld4(oL + i) + x * a, c - i); st4n(oR + i, ld4(oR + i) + y * a, c - i); }
  if (isX) { runHit(v, xHt, xHf, xHtau, xHc, c); const float hk = (v->st[0] == 4 ? v->ev[0] : 1.f) * gain * xHl;
    for (i32 i = 0; i < c; i++) { const float h0 = soM[i] * hk, h1 = soP[i] * hk; oL[i] += h0; oR[i] += h1; if (xRv) { xRv->sL[i0 + i] += soL[i] * am[i] + h0; xRv->sR[i0 + i] += soR[i] * am[i] + h1; } } }
  if (!(v->fb[0] == v->fb[0]) || !(v->ampPrev == v->ampPrev) || !(v->xg == v->xg)) v->on = 0;   // never let a broken voice keep running
}
static float svT[2][MAXN];
static void renderSynth(i32 n) {
  const float dt = n / SR, beat = 60.f / BPM;
  for (i32 pi = 0; pi < NPAD; pi++) { Patch* P = pat[pi]; if (P && P->xr) { zero(P->xr->sL, n * 4); zero(P->xr->sR, n * 4); } }
  for (i32 pi = 0; pi < NPAD; pi++) { Patch* P = pat[pi]; if (P) P->scOn = 0; }
  for (i32 pi = 0; pi < NPAD; pi++) { Patch* P = pat[pi]; if (!P || !P->on) continue;   // free-running LFOs advance once per pad
    for (i32 k = 0; k < 4; k++) { const float* p = P->p; i32 b = SP_L1Y + k * 6; float hz = disc(p[b], 2) ? 1.f / (lfoDivBeats[disc(p[b + 2], NLFODIV)] * beat) : spP(P, b + 1, p[b + 1]);
      if (disc(p[b], 2) && gPlay) { const double q = gBeat / lfoDivBeats[disc(p[b + 2], NLFODIV)]; P->gph[k] = (float)(q - (double)(long long)q); }   // synced and playing: locked to the song position, so it never drifts off the bars
      else { P->gph[k] += hz * dt; P->gph[k] -= floorf_(P->gph[k]); } } }
  for (i32 vi = 0; vi < NSV; vi++) {
    SVoice* v = &sv[vi]; if (!v->on) continue; Patch* P = pat[v->pad]; if (!P || !P->on) { v->on = 0; continue; } float *L = inL[v->pad], *R = inR[v->pad]; dIn[v->pad] = 1;
    if (!v->os || n * 2 > MAXN) { synVoice(v, vi, P, L, R, n, n, dt, beat); continue; }
    const float sr = SR; zero(svT[0], n * 8); zero(svT[1], n * 8); SR = sr * 2.f; v->dly <<= 1; synVoice(v, vi, P, svT[0], svT[1], n * 2, n, dt, beat); SR = sr;
    { HP1 h = v->od; for (i32 i = 0; i < n; i++) { const f4 y = hp1<0>(h, opSwap(cat2(ld2(svT[0] + 2 * i), ld2(svT[1] + 2 * i)))); L[i] += 0.5f * (y[0] + y[1]); R[i] += 0.5f * (y[2] + y[3]); } v->od = h; }
  }
  for (i32 pi = 0; pi < NPAD; pi++) { Patch* P = pat[pi]; if (P && P->on && P->xr && P->xr->live) xVerbRun(pi, P, n); }
  // no note playing: the envelopes rest at zero, macros and bend still move the effects; LFOs, velocity and note hold their last value
  for (i32 pi = 0; pi < NPAD; pi++) { Patch* P = pat[pi]; if (!P || !P->nfr || P->scOn) continue; P->sc[0] = P->sc[1] = P->sc[2] = 0.f; for (i32 k = 12; k < 16; k++) P->sc[k] = P->p[SP_M1 + (k - 12)]; P->sc[16] = chBendN[pi]; }
}
// the offset a pad's synth routes add to one of its effect's settings this block
static void synFxMod(i32 c, i32 slot, float* tgt) {
  if (c < 0 || c >= NPAD) return; const Patch* P = pat[c]; if (!P || !P->on || !P->nfr) return;
  for (i32 r = 0; r < P->nfr; r++) { const FxRoute* q = &P->fr[r]; if (q->slot != slot) continue; float x = P->sc[q->src];
    switch (q->curve) { case 1: x = x * fabsf_(x); break; case 2: x = (x < 0 ? -1.f : 1.f) * sqrtf_(fabsf_(x)); break; case 3: { float a = fabsf_(x); a = a * a * (3.f - 2.f * a); x = x < 0 ? -a : a; } }
    if (q->via >= 0) { float w = P->sc[q->via]; x *= q->via >= 3 && q->via <= 6 ? (w + 1.f) * 0.5f : w; }
    tgt[q->prm] = clampf(tgt[q->prm] + x * q->amt, 0.f, 1.f); }
}
// Space: diffused by two all-passes, then four delay lines mixed by a Householder matrix, damped and decayed to the RT60 Space asks for.
// Size scales the room; the tail keeps running after the voices end and stops itself once silent.
static void xVerbRun(i32 pi, Patch* P, i32 n) {
  XVerb* X = P->xr; const float sp = P->p[SP_XSP], sc = 0.6f + P->p[SP_XSZ] * 0.9f, rt = 0.4f + 7.f * sp * sp, wet = sp * 0.8f / sqrtf_(0.6f + 0.4f * rt), dmp = onepole(6500.f), sr = SR / 48000.f;
  static const float BL[XRV_N] = { 1123, 1559, 1907, 2381 }, AL[2] = { 142, 379 };
  i32 len[XRV_N], al[2]; float gk[XRV_N];
  for (i32 k = 0; k < XRV_N; k++) { len[k] = (i32)(BL[k] * sc * sr); if (len[k] > XRV_MAX - 1) len[k] = XRV_MAX - 1; gk[k] = fexp(-6.9077553f * len[k] / (rt * SR)); }
  for (i32 a = 0; a < 2; a++) { al[a] = (i32)(AL[a] * sc * sr); if (al[a] > XAPL - 1) al[a] = XAPL - 1; }
  float* L = inL[pi], *R = inR[pi]; float pk = 0.f, in = 0.f;
  for (i32 i = 0; i < n; i++) {
    float x = (X->sL[i] + X->sR[i]) * 0.5f; in = maxf(in, fabsf_(x));
    for (i32 a = 0; a < 2; a++) { float* b = X->ap[a]; const float d = b[(X->aw[a] - al[a]) & (XAPL - 1)], y = -0.6f * x + d; b[X->aw[a]] = x + 0.6f * y; X->aw[a] = (X->aw[a] + 1) & (XAPL - 1); x = y; }
    float y[XRV_N], sum = 0.f;
    for (i32 k = 0; k < XRV_N; k++) { const float o = X->d[k][(X->w - len[k]) & (XRV_MAX - 1)]; X->lp[k] += (o - X->lp[k]) * dmp; y[k] = X->lp[k]; sum += y[k]; }
    sum *= 0.5f; for (i32 k = 0; k < XRV_N; k++) X->d[k][X->w] = x * 0.5f + (y[k] - sum) * gk[k];
    X->w = (X->w + 1) & (XRV_MAX - 1);
    const float oL = (y[0] + y[2]) * wet, oR = (y[1] + y[3]) * wet; L[i] += oL; R[i] += oR; pk = maxf(pk, fabsf_(oL) + fabsf_(oR)); }
  dIn[pi] = 1;
  if (pk < 1e-6f && in < 1e-7f) { X->quiet += n; if (X->quiet > (i32)(SR * 0.25f)) X->live = 0; } else X->quiet = 0;
  if (!(X->lp[0] == X->lp[0])) { zero(X, sizeof(XVerb)); }   // never let a broken tail keep running
}

// the oscillator tables, built when the engine starts rather than on its first note (building them mid-note dropped the first hit after every audio restart)
EX void tf_warm() { fmInit(); blInit(); rdInit(); }
