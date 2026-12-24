/* ================= Distortion, Inflate, Resonator ================= */

/* ----- Distortion: six flavours, oversampled twice so the top end stays clean ----- */
// params (every flavour): Drive, Tone, Character (what it does depends on the flavour), Low cut (before the drive), Mix, Output
// flavours: Overdrive (pedal: a mid push into a soft, slightly lopsided clip; Character: asymmetry)
//           Distortion (op-amp into diodes; Character: how hard the clip is)
//           Amp (two preamp stages into a speaker cabinet; Character: how much cabinet)
//           Fold (a wavefolder: the louder it gets, the more it folds back; Character: symmetry)
//           Rectify (the wave flipped up: octave-up fuzz; Character: half-wave to full-wave)
//           Bass (the lows stay clean under a driven top, for basses; Character: where the split is)
#ifndef DISTF
#define DISTF 4
#endif
struct DistSt { OvP os, dry; StP ls[2]; f2 hp, mh, lo1, lo2, dc, dcy, tn, cabH, cabL, x1, x2, y1, y2; BQ2 cab; float autoG, lastDr, lastCh, lastSplit; };
static inline float distCurve(i32 m, float u, float ch) {
  switch (m) {
    case 1: { const float h = clampf(u, -1.f, 1.f), sf = fsat(u); return sf + (h - sf) * ch; }                                         // distortion
    case 2: { float a = fsat(u + 0.18f) - fsat(0.18f); a = fsat(a * 3.2f + 0.08f) - fsat(0.08f); return a; }                              // amp: two stages
    case 3: { const float v = u * 0.5f + ch * 0.5f, t = v - floorf_(v * 0.25f + 0.25f) * 4.f; const float tri = fabsf_(t) <= 1.f ? t : (t > 0 ? 2.f - t : -2.f - t); return fsin(tri * 1.57079633f); }   // fold
    case 4: { const float half = u > 0.f ? u : 0.f, full = fabsf_(u); return fsat((half * 2.f + (full - half * 2.f) * ch) * 1.2f); }     // rectify (its DC is blocked after)
    case 5: return fsat(u * 1.4f) * 0.9f + clampf(u, -1.f, 1.f) * 0.1f;                                                                    // bass: the driven top
    default: { const float b = ch * 0.45f; return fsat(u + b) - fsat(b); }                                                                     // overdrive
  }
}
// the same curves averaged over each step (opStep in os.inc), for the flavours that clip hard or flip the wave: c is the curve, i its integral
template <i32 M, class F> INL void distWith(float ch, F go) {
  if constexpr (M == 0) { const float b = ch * 0.45f, z = fsat(b); go([=](auto x) { return fsat(x + b) - z; }, [=](auto x) { return fsatI(x + b) - z * x; }); }
  else if constexpr (M == 1) go([=](auto x) { const auto h = clampf(x, -1.f, 1.f), v = fsat(x); return v + (h - v) * ch; }, [=](auto x) { const auto a = fsatI(x); return a + (clipI(x) - a) * ch; });
  else if constexpr (M == 2) { const float z = fsat(0.18f); go([=](auto x) { return fsat(x + 0.18f) - z; }, [=](auto x) { return fsatI(x + 0.18f) - z * x; }); }   // the first of two stages; the other is in distRun
  else if constexpr (M == 3) go([=](auto u) { const auto v = u * 0.5f + ch * 0.5f, t = v - floorf_(v * 0.25f + 0.25f) * 4.f; return fsin(pick(fabsf_(t) <= 1.f, t, pick(t > 0.f, 2.f - t, -2.f - t)) * 1.57079633f); }, 0);
  else if constexpr (M == 4) { const float p = 1.2f * (2.f - ch), q = 1.2f * maxf(ch, 1e-3f); go([=](auto u) { const auto half = pick(u > 0.f, u, u * 0.f), full = fabsf_(u); return fsat((half * 2.f + (full - half * 2.f) * ch) * 1.2f); },
    [=](auto x) { const auto up = x > 0.f; const auto k = pick(up, x * 0.f + p, x * 0.f + q), y = fsatI(k * x) / k; return pick(up, y, -y); }); }
  else go([=](auto x) { return fsat(x * 1.4f) * 0.9f + clampf(x, -1.f, 1.f) * 0.1f; }, [=](auto x) { return fsatI(x * 1.4f) * (0.9f / 1.4f) + clipI(x) * 0.1f; }); }
// auto level: the same loudness in and out at about -12 dBFS whatever the drive (measured on a sine when the controls move, so nothing pumps)
static float distAuto(i32 m, float dg, float ch) {
  float si = 0, so = 0; for (i32 i = 0; i < 64; i++) { const float x = 0.25f * fsin(6.28318531f * (i + 0.5f) / 64.f); const float y = distCurve(m, x * dg, ch); si += x * x; so += y * y; }
  if (m == 4) { float mean = 0; for (i32 i = 0; i < 64; i++) mean += distCurve(m, 0.25f * fsin(6.28318531f * (i + 0.5f) / 64.f) * dg, ch); mean /= 64.f; so -= 64.f * mean * mean; }
  return so > 1e-9f ? sqrtf_(si / so) : 1.f; }
struct DistP { float dg, ch, hpA, spA, mhA, dcA, cabHA, cabLA, cab, tnA, og; };
template <i32 M> static NOINL void distRun(DistSt* t, const float* L, const float* R, i32 n, const DistP& P, float* loL, float* loR) {
  distWith<M>(P.ch, [&](auto cv, auto in) {
    Held<OvP> o = t->os; Held<f2> hp = t->hp, mh = t->mh, l1 = t->lo1, l2 = t->lo2, dc = t->dc, dcy = t->dcy, tn = t->tn, cH = t->cabH, cL = t->cabL, x1 = t->x1, x2 = t->x2, y1 = t->y1, y2 = t->y2; const BQ2 k = t->cab;
    const float z2 = fsat(0.08f); auto cv2 = [=](auto x) { return fsat(x * 3.2f + 0.08f) - z2; }; auto in2 = [=](auto x) { return fsatI(x * 3.2f + 0.08f) * 0.3125f - z2 * x; };
    StpP a = {}, b = {}; if constexpr (M != 3) a = opStart(t->ls[0], in); if constexpr (M == 2) b = opStart(t->ls[1], in2); const float ag = t->autoG;
    for (i32 i = 0; i < n; i++) { f2 v = (f2){ L[i], R[i] } + 1e-18f;   // a speck of DC keeps the filters out of denormal numbers (very slow) in silence
      if (P.hpA > 0.f) { hp += (v - hp) * P.hpA; v -= hp; }
      if constexpr (M == 5) { l1 += (v - l1) * P.spA; l2 += (l1 - l2) * P.spA; v -= l2; loL[i] = l2[0]; loR[i] = l2[1]; }   // bass: the lows go round the drive
      if constexpr (M == 0) { mh += (v - mh) * P.mhA; v += 1.4f * (v - mh); }   // overdrive: a mid push before the clip
      f4 u[DISTF / 2]; opUp<DISTF>(o, v * P.dg, u);
      for (i32 j = 0; j < DISTF / 2; j++) { if constexpr (M == 3) u[j] = cv(u[j]); else u[j] = opStep(u[j], a, cv, in); if constexpr (M == 2) u[j] = opStep(u[j], b, cv2, in2); }
      f2 y = opDown<DISTF>(o, u) * ag; dcy = y - dc + P.dcA * dcy; dc = y; y = dcy + 1e-18f;
      if constexpr (M == 2) if (P.cab > 0.001f) { cH += (y - cH) * P.cabHA; const f2 c = y - cH, q = k.b0 * c + k.b1 * x1 + k.b2 * x2 - k.a1 * y1 - k.a2 * y2; x2 = x1; x1 = c; y2 = y1; y1 = q; cL += (q - cL) * P.cabLA; y += (cL * 1.3f - y) * P.cab; }   // a speaker cabinet: no deep lows, no fizz
      tn += (y - tn) * P.tnA; y = tn * P.og; wetL[i] = y[0]; wetR[i] = y[1]; }
    t->os = o; t->hp = hp; t->mh = mh; t->lo1 = l1; t->lo2 = l2; t->dc = dc; t->dcy = dcy; t->tn = tn; t->cabH = cH; t->cabL = cL; t->x1 = x1; t->x2 = x2; t->y1 = y1; t->y2 = y2; if constexpr (M != 3) opStop(t->ls[0], a); if constexpr (M == 2) opStop(t->ls[1], b); }); }
static NOINL void fx_dist(Fx* f, float* L, float* R, i32 n) {
  DistSt* t = (DistSt*)f->st; float* s = f->s; const i32 m = f->mode;
  const float drDb = linmap(s[0], 0, 42), dg = db2lin(drDb), tone = s[1], ch = s[2], mix = s[4], og = db2lin(linmap(s[5], -24, 6));
  const float hpA = s[3] > 0.001f ? onepole(expmap(s[3], 20, 800)) : 0.f, split = expmap(ch, 60, 400), spA = onepole(split);
  if (fabsf_(drDb - t->lastDr) > 0.05f || fabsf_(ch - t->lastCh) > 0.002f || t->autoG == 0.f) { t->autoG = minf(distAuto(m, dg, m == 5 ? 0.f : ch), 4.f); t->lastDr = drDb; t->lastCh = ch; }
  if (m == 2 && t->lastSplit == 0.f) { bq2Set(&t->cab, BQ_PEAK, 1900.f, 1.1f, 4.f); t->lastSplit = 1.f; }
  const float tnA = onepole(expmap(tone, 1500.f, 16000.f)), mhA = onepole(700.f), dcA = 1.f - 6.28318531f * 12.f / SR, cabHA = onepole(90.f), cabLA = onepole(4800.f), cab = m == 2 ? ch : 0.f;
  static float loL[MAXN], loR[MAXN]; const DistP P = { dg, ch, hpA, spA, mhA, dcA, cabHA, cabLA, cab, tnA, og };
  (m == 0 ? distRun<0> : m == 1 ? distRun<1> : m == 2 ? distRun<2> : m == 3 ? distRun<3> : m == 4 ? distRun<4> : distRun<5>)(t, L, R, n, P, loL, loR);
  if (m != 5) { opMix<DISTF>(&t->dry, L, R, wetL, wetR, n, mix); return; } if (mix <= 0.f) return;
  for (i32 i = 0; i < n; i++) { L[i] = L[i] * (1.f - mix) + loL[i] * og * mix; R[i] = R[i] * (1.f - mix) + loR[i] * og * mix; } opLate<DISTF>(&t->dry, L, R, n, minf(1.f, mix * 200.f));   // the clean lows wait for the driven top, so the two stay in step
  for (i32 i = 0; i < n; i++) { L[i] += wetL[i] * mix; R[i] += wetR[i] * mix; }
}

/* ----- Inflate: louder and denser without sounding squashed (a fixed polynomial curve, no compression, nothing moves) ----- */
// params: Input, Effect (how much of the curve), Curve (−50 … +50: thinner to fuller), Clip 0 dB (off: peaks pass), Bands (split in three first), Output
struct InflSt { OvP os, dry; f4 b1, b2; };   // b1, b2: the band split, { left, right } of the low one and of the high one
struct InflP { float A, B, C, D, aL, aH, e; };
INL f4 inflCurve(f4 x, const InflP& P, i32 clip) { f4 a = abs4(x); const f4 one = f4s(1.f); if (clip) a = min4(a, one);
  const f4 a2 = a * a, a3 = a2 * a, y = a < one ? P.A * a + P.B * a2 + P.C * a3 - P.D * (a2 - 2.f * a3 + a2 * a2) : a; return x < 0.f ? -y : y; }
template <i32 CLIP, i32 BANDS> static NOINL PkP inflRun(InflSt* t, const float* L, const float* R, i32 n, float ig, float og, const InflP& P) {
  Held<OvP> o = t->os; Held<f4> b1 = t->b1, b2 = t->b2; PkP pk = { f4s(0.f), f4s(0.f) }; const f4 k = { P.aL, P.aL, P.aH, P.aH };
  for (i32 i = 0; i < n; i++) { f4 u[2]; opUp<4>(o, (f2){ L[i], R[i] } * ig + 1e-18f, u);   // at four times the rate, so the harmonics it adds don't fold back
    for (i32 j = 0; j < 2; j++) { const f4 v = u[j]; f4 w;
      if (BANDS) { auto split = [&](f4 x) { b1 += (x - b1) * k; b2 += (b1 - b2) * k; return b2; };   // three bands that add back up exactly: { low, low and mid } after each step
        const f4 p = split(SHUF(v, v, 0, 2, 0, 2)), q = split(SHUF(v, v, 1, 3, 1, 3)), lo = SHUF(p, q, 0, 4, 1, 5), lm = SHUF(p, q, 2, 6, 3, 7);
        w = inflCurve(lo, P, CLIP) + inflCurve(lm - lo, P, CLIP) + inflCurve(v - lm, P, CLIP); }
      else w = inflCurve(v, P, CLIP);
      f4 y = v + (w - v) * P.e; if (CLIP) y = clampf(y, -1.f, 1.f); u[j] = y; pkSee(pk, v, y); }
    const f2 y = opDown<4>(o, u) * og; wetL[i] = y[0]; wetR[i] = y[1]; }
  t->os = o; t->b1 = b1; t->b2 = b2; return pk; }
static NOINL void fx_inflate(Fx* f, float* L, float* R, i32 n) {
  InflSt* t = (InflSt*)f->st; float* s = f->s;
  const float ig = db2lin(linmap(s[0], -6, 12)), e = s[1], cp = linmap(s[2], -0.5f, 0.5f), og = db2lin(linmap(s[5], -12, 6)); const i32 clip = disc(s[3], 2), bands = disc(s[4], 2);
  const float fs = 4.f * SR, gm = s[6]; const InflP P = { 1.5f + cp, -2.f * cp, cp - 0.5f, 0.0625f - cp * 0.25f + cp * cp * 0.25f, 1.f - fexp(-6.28318531f * 240.f / fs), 1.f - fexp(-6.28318531f * 2400.f / fs), e };
  f->vis[0] = pkDb((clip ? bands ? inflRun<1, 1> : inflRun<1, 0> : bands ? inflRun<0, 1> : inflRun<0, 0>)(t, L, R, n, ig, og, P));
  const float w = minf(1.f, e * 50.f); if (w >= 1.f) { cpy(L, wetL, n); cpy(R, wetR, n); }
  else for (i32 c = 0; c < 2; c++) { float* x = c ? R : L; const float* wet = c ? wetR : wetL; for (i32 i = 0; i < n; i++) { float v = x[i] * ig; if (clip) v = clampf(v, -1.f, 1.f); x[i] = v * og + (wet[i] - v * og) * w; } }   // no Effect: the sound as it came, not even late
  if (gm < 0.9999f) opLate<4>(&t->dry, dryL, dryR, n, minf(1.f, gm * 200.f));   // the Mix's dry side waits for the curve
}

/* ----- Resonator: eight tuned strings (comb filters) ringing in the song's key; the sound going in plays them ----- */
// params: Notes (root, root and fifth, chord, seventh chord, the whole scale), Range (1–4 octaves), Octave, Decay, Bright, Motion, Arp (off, 1/4, 1/8, 1/16), Mix
// the key comes from the host in the table: tab[0] root (0–11), tab[1] how many scale notes, tab[2…] the scale's steps in semitones
enum { RNV = 8, RSL = 4096 };
struct ResoSt { float b[RSL][RNV]; u32 w; float lp[RNV], hp, inLp, eg[RNV], ph[RNV]; float hz[RNV]; i32 nv; float key[16]; float x1[RNV], y1[RNV], dcb[RNV]; };
static void resoTune(ResoSt* r, const Fx* f) {
  const float* T = f->tab; const i32 root = (i32)(T[0] + .5f) % 12, nsc = clampf(T[1], 0, 12) >= 1 ? (i32)T[1] : 7; i32 sc[12]; for (i32 i = 0; i < nsc; i++) sc[i] = (i32)(T[2 + i] + .5f);
  if (T[1] < 1) { const i32 minor[7] = { 0, 2, 3, 5, 7, 8, 10 }; for (i32 i = 0; i < 7; i++) sc[i] = minor[i]; }
  const i32 notes = disc(f->s[0], 5), range = 1 + disc(f->s[1], 4), oct = disc(f->s[2], 4) - 1;
  i32 pc[12], np = 0;
  if (notes == 0) pc[np++] = 0; else if (notes == 1) { pc[np++] = 0; pc[np++] = 7; }
  else if (notes == 2 || notes == 3) { for (i32 d = 0; d < (notes == 2 ? 3 : 4); d++) { const i32 k = d * 2; pc[np++] = sc[k % nsc] + 12 * (k / nsc); } }
  else for (i32 d = 0; d < nsc; d++) pc[np++] = sc[d];
  const i32 had = r->nv; r->nv = 0; for (i32 o = 0; o < range && r->nv < RNV; o++) for (i32 k = 0; k < np && r->nv < RNV; k++) { const float midi = 48.f + 12.f * oct + root + pc[k] + 12.f * o; r->hz[r->nv++] = 440.f * fexp((midi - 69.f) * 0.0577622650f); }
  for (i32 v = had; v < r->nv; v++) { for (i32 i = 0; i < RSL; i++) r->b[i][v] = 0.f; r->eg[v] = r->lp[v] = r->dcb[v] = r->x1[v] = r->y1[v] = 0.f; }   // a string that joins in starts silent, not with what it last played
}
static NOINL void fx_reso(Fx* f, float* L, float* R, i32 n) {
  ResoSt* r = (ResoSt*)f->st; float* s = f->s;
  { i32 changed = 0; for (i32 i = 0; i < 14; i++) if (r->key[i] != f->tab[i]) { r->key[i] = f->tab[i]; changed = 1; }
    const float sig = s[0] * 7.f + s[1] * 13.f + s[2] * 17.f; if (sig != r->key[15]) { r->key[15] = sig; changed = 1; } if (changed || !r->nv) resoTune(r, f); }
  const float t60 = expmap(s[3], 0.1f, 10.f), damp = onepole(expmap(s[4], 600.f, 18000.f)), motion = s[5], mix = s[7]; const i32 arp = disc(s[6], 4), nv = r->nv > 0 ? r->nv : 1;
  static const float ARPD[4] = { 0, 1.f, 0.5f, 0.25f };
  // each string's loop is one period long: the damping filter's own delay comes off it, and the part between samples is an all-pass, which
  // tunes the string without dulling it
  // The newer design (even) also gives back what the damping takes from the string's own note, so a high string rings as long as Decay says and Bright
  // only shapes its overtones; a filter an eighth of the way up to the note keeps the loop from storing anything below it.
  const i32 even = f->gen >= 2; float g[RNV] = {}, gl[RNV] = {}, gr[RNV] = {}, ex[RNV] = {}, ap[RNV] = {}, hb[RNV] = {}; i32 D[RNV]; for (i32 v = 0; v < RNV; v++) D[v] = 8;
  for (i32 v = 0; v < nv; v++) { const float hz = r->hz[v], per = clampf(SR / hz, 2.f, (float)(RSL - 4)), w = 6.28318531f / per, a = onepole(hz * 0.125f), p = 1.f - a, q = 1.f - damp;
    hb[v] = even ? a : 0.f; const float early = even ? (1.57079633f - w * 0.5f - fatan(p * fsin(w) / (1.f - p * fcos(w)))) / w : 0.f;   // how far ahead that filter puts the note
    const float len = maxf(per - op1Late(damp, hz) + early, 1.6f); D[v] = (i32)(len - 0.5f); const float fr = len - D[v]; ap[v] = (1.f - fr) / (1.f + fr);
    g[v] = fexp(-6.90775528f * per / (t60 * SR)); ex[v] = sqrtf_(maxf(1e-4f, 1.f - g[v] * g[v])); if (even) g[v] = minf(g[v] * sqrtf_(1.f + q * q - 2.f * q * fcos(w)) / damp * sqrtf_(1.f + p * p - 2.f * p * fcos(w)) / (p * 2.f * fsin(w * 0.5f)), 1.3f);
    const float pan = nv > 1 ? ((v & 1) ? 0.5f + 0.35f * v / (nv - 1) : 0.5f - 0.35f * v / (nv - 1)) : 0.5f; gl[v] = fcos(pan * 1.57079633f); gr[v] = fsin(pan * 1.57079633f); }
  const float mg = epMix(mix), norm = 2.8f / sqrtf_((float)nv), hpA = onepole(70.f), inA = onepole(9000.f), egA = onepole(30.f);
  i32 lastAct = -1; float lvl = 0.f, hp = r->hp, ilp = r->inLp; const u32 w0 = r->w; r->w += (u32)n; float* in = nV[0]; f2 *o = (f2*)nO[0]; for (i32 i = 0; i < n; i++) o[i] = f2s(0.f);
  static const float COUNT[RNV] = { 0, 1, 2, 3, 4, 5, 6, 7 }; float rate[RNV]; for (i32 v = 0; v < RNV; v++) rate[v] = v < nv ? (0.35f + 0.21f * v) / SR : 0.f;   // each string's own slow motion
  i32 acts[MAXN]; if (arp) for (i32 i = 0; i < n; i++) { const double b = beatAt(i) / ARPD[arp]; i32 a = (i32)((long long)floor_dd(b) % nv); if (a < 0) a += nv; acts[i] = lastAct = a; }
  for (i32 i = 0; i < n; i++) { float x = (L[i] + R[i]) * 0.5f + 1e-18f; hp += (x - hp) * hpA; x -= hp; ilp += (x - ilp) * inA; in[i] = ilp; } r->hp = hp; r->inLp = ilp;
  const i32 W = Ways<fN>::N;
  for (i32 k = 0; k < nv; k += W) {   // four strings at a time, or one
    const fN G = ldT<fN>(g + k), Gl = ldT<fN>(gl + k), Gr = ldT<fN>(gr + k), E = ldT<fN>(ex + k), A = ldT<fN>(ap + k), H = ldT<fN>(hb + k), lane = ldT<fN>(COUNT + k), dp = ldT<fN>(rate + k); const float mo = motion * 0.5f;
    fN eg = ldT<fN>(r->eg + k), x1 = ldT<fN>(r->x1 + k), y1 = ldT<fN>(r->y1 + k), lp = ldT<fN>(r->lp + k), dc = ldT<fN>(r->dcb + k), ph = ldT<fN>(r->ph + k);
    for (i32 i = 0; i < n; i++) { const u32 w = w0 + (u32)i; fN to = eg * 0.f + 1.f;
      if (arp) { to = lane == (float)acts[i] ? eg * 0.f + 1.f : eg * 0.f; }
      eg += (to - eg) * egA;
      fN x0; { float q[4]; for (i32 e = 0; e < W; e++) q[e] = r->b[(w - (u32)D[k + e]) & (RSL - 1)][k + e]; x0 = ldT<fN>(q); }
      fN d = A * (x0 - y1) + x1; x1 = x0; y1 = d; lp += (d - lp) * damp; fN fb = lp * G; if (even) { dc += (fb - dc) * H; fb -= dc; }
      stT<fN>(&r->b[w & (RSL - 1)][k], fsat(in[i] * E * eg + fb));   // excitation scaled so each string rings about as loud as what plays it
      if (motion > 0.001f) { ph += dp; ph = ph >= 1.f ? ph - 1.f : ph; d *= 1.f - mo * (1.f + fsin(6.28318531f * ph)); }
      o[i] += (f2){ sum4(d * Gl), sum4(d * Gr) }; }
    stT<fN>(r->eg + k, eg); stT<fN>(r->x1 + k, x1); stT<fN>(r->y1 + k, y1); stT<fN>(r->lp + k, lp); stT<fN>(r->dcb + k, dc); stT<fN>(r->ph + k, ph); }
  for (i32 i = 0; i < n; i++) { const f2 y = o[i] * norm, x = { L[i], R[i] }, a = abs2(y), z = (x + (y - x) * mix) * mg; lvl = maxf(lvl, a[0] + a[1]); L[i] = z[0]; R[i] = z[1]; }   // mg: the strings and the sound don't add in step, so the blend keeps its loudness
  f->vis[0] = (float)lastAct; f->vis[1] = lvl; f->vis[2] = (float)nv;
}
