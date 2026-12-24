/* ================= Pitch, Frequency shift, Ring mod, Imager, De-esser ================= */

/* ----- Pitch: a pitch-synchronous shifter (it finds the note's period, then lays copies of each cycle closer together or further apart)
   modes: Shift (Pitch ±12 st, Formant ±12 st, Drive, Mix, Output) · Robot (every note sung on one pitch: Note, Octave, Formant, Mix, Output)
          Octaves (layers an octave below and above: Down, Up, Dry, Formant, Mix)
   The voice's character (formant) can move on its own: a grain is read faster or slower than the copies are laid down.
   It needs a little look-ahead, so it runs about 45 ms behind (the dry part of Mix is delayed to match). ----- */
enum { PSL = 8192, PDL = 2048 };
struct PStream { double ts, ta; float gain, ratio; };
enum { PGUARD = 8 };   // the ring of what came in has its first few again at its end
struct PitchSt { float in[2][PSL + PGUARD], out[2][PSL]; u32 w; float dec[PDL]; u32 dw; i32 dph; float lp1, lp2; float P, Pv; i32 voiced; PStream st[2]; i32 init; float dz[2]; };
// period of the decimated signal (12 kHz): a short YIN search; returns 0 when there is no clear pitch
static float pitchDetect(PitchSt* p) {
  enum { W = 256, TMIN = 10, TMAX = 160 }; static float d[TMAX + 2]; const u32 e = p->dw;
  float run = 0.f; d[0] = 1.f; i32 best = -1; float bv = 1e9f; static float x[W + TMAX + 4]; ringGet(p->dec, PDL - 1, e - W - TMAX, x, W + TMAX); f4 four = f4s(0.f);
  for (i32 t = 1; t <= TMAX; t++) { const i32 q = (t - 1) & 3; if (!q) { f4 a = f4s(0.f), b = a, c = a, g = a;   // four lags at a time
      for (i32 j = 0; j < W; j += 4) { const f4 v = ld4(x + j), m = v - ld4(x + t + j), y = v - ld4(x + t + j + 1), z = v - ld4(x + t + j + 2), o = v - ld4(x + t + j + 3); a += m * m; b += y * y; c += z * z; g += o * o; }
      flip4(a, b, c, g); four = (a + c) + (b + g); }
    const float s = four[q];
    run += s; d[t] = run > 0.f ? s * t / run : 1.f;
    if (t >= TMIN) { if (best < 0 && d[t] < 0.18f) { best = t; } if (best >= 0 && t == best + 1 && d[t] < d[best]) best = t; if (best >= 0 && t > best + 1) break; if (d[t] < bv) bv = d[t]; } }
  if (best < 0) { if (bv > 0.35f) return 0.f; for (i32 t = TMIN; t <= TMAX; t++) if (d[t] == bv) { best = t; break; } if (best < 0) return 0.f; }
  float tt = (float)best; if (best > TMIN && best < TMAX) { const float a = d[best - 1], b = d[best], c = d[best + 1], den = a - 2.f * b + c; if (fabsf_(den) > 1e-9f) tt += clampf(0.5f * (a - c) / den, -0.5f, 0.5f); }
  return tt * 4.f;   // the decimator runs at a quarter of the rate: lag × 4 = input samples
}
// one grain: 2 * H + 1 samples of what came in round ta, read fr times as fast, under a round window as wide as Hg either way, added to what goes out from `to` on
static NOINL void pitchGrain(PitchSt* p, double ta, float fr, float Hg, float gain, u32 to) {
  const i32 H = (i32)Hg; const f4 step = f4s(fr) * count4(0), k = f4s(3.14159265f), h = f4s(0.5f), hg = f4s(Hg), top = f4s((float)H), g = f4s(gain);
  for (i32 j = -H; j <= H; j += 4) { const f4 J = count4(j); f4 w = h + h * fcos4(k * J / hg); w = J <= top ? w : f4s(0.f);
    const double rp = ta + (double)j * fr, fl = floor_dd(rp); const u32 i0 = (u32)(long long)fl; const float x0 = (float)(rp - fl); const u32 o = (to + (u32)j) & (PSL - 1); f4 y[2];
    if (fr == 1.f) { const u32 a = (i0 - 1u) & (PSL - 1); for (i32 c = 0; c < 2; c++) { const float* b = p->in[c] + a; y[c] = cubic(ld4(b + 3), ld4(b + 2), ld4(b + 1), ld4(b), f4s(x0)); } }
    else { const f4 at = f4s(x0) + step, whole = floor4(at), x = at - whole; for (i32 c = 0; c < 2; c++) { const float* b = p->in[c]; f4 q[4]; for (i32 e = 0; e < 4; e++) q[e] = ld4(b + ((i0 - 1u + (u32)(i32)whole[e]) & (PSL - 1))); flip4(q[0], q[1], q[2], q[3]); y[c] = cubic(q[3], q[2], q[1], q[0], x); } }
    for (i32 c = 0; c < 2; c++) { const f4 v = y[c] * w * g; float* b = p->out[c]; if (o + 4u <= PSL) st4(b + o, ld4(b + o) + v); else for (i32 e = 0; e < 4; e++) b[(o + (u32)e) & (PSL - 1)] += v[e]; } } }
static NOINL void fx_pitch(Fx* f, float* L, float* R, i32 n) {
  PitchSt* p = (PitchSt*)f->st; float* s = f->s; const i32 m = f->mode;
  const u32 lat = (u32)(0.045f * SR); const float Pmax = 0.0125f * SR, Pmin = 0.001f * SR;
  float ratio = 1.f, fr = 1.f, mix = 1.f, og = 1.f, drv = 0.f, robotHz = 0.f, g0 = 1.f, g1 = 0.f, dryL = 0.f;
  if (m == 0) { ratio = fexp(linmap(s[0], -12, 12) * 0.0577622650f); fr = fexp(linmap(s[1], -12, 12) * 0.0577622650f); drv = s[2]; mix = s[3]; og = db2lin(linmap(s[4], -24, 6)); }
  else if (m == 1) { const float midi = 36.f + disc(s[0], 12) + 12.f * disc(s[1], 4); robotHz = 440.f * fexp((midi - 69.f) * 0.0577622650f); fr = fexp(linmap(s[2], -12, 12) * 0.0577622650f); mix = s[3]; og = db2lin(linmap(s[4], -24, 6)); }
  else { g0 = s[0]; g1 = s[1]; dryL = s[2]; fr = fexp(linmap(s[3], -12, 12) * 0.0577622650f); mix = s[4]; }
  if (!p->init) { p->init = 1; p->P = 0.005f * SR; p->Pv = p->P; for (i32 k = 0; k < 2; k++) { p->st[k].ts = (double)lat; p->st[k].ta = 0.0; } }
  const i32 nst = m == 2 ? 2 : 1; p->st[0].ratio = m == 2 ? 0.5f : ratio; p->st[1].ratio = 2.f; p->st[0].gain = m == 2 ? g0 : 1.f; p->st[1].gain = g1;
  const float lpA = onepole(2600.f);
  for (i32 i = 0; i < n; i++) {
    const u32 w = p->w, wi = w & (PSL - 1); p->in[0][wi] = L[i]; p->in[1][wi] = R[i]; if (wi < PGUARD) { p->in[0][wi + PSL] = L[i]; p->in[1][wi + PSL] = R[i]; }
    // analysis: low-passed mono at a quarter rate, a pitch search every 64 decimated samples
    { const float mo = (L[i] + R[i]) * 0.5f + 1e-18f; p->lp1 += (mo - p->lp1) * lpA; p->lp2 += (p->lp1 - p->lp2) * lpA;
      if (++p->dph >= 4) { p->dph = 0; p->dec[p->dw & (PDL - 1)] = p->lp2; p->dw++;
        if ((p->dw & 63) == 0 && p->dw > 600) { const float per = pitchDetect(p); if (per > Pmin && per < Pmax) { p->Pv = per; p->voiced = 1; } else p->voiced = 0; p->P = p->voiced ? p->Pv : 0.005f * SR; } } }
    // synthesis: grains laid down just before they are due
    const double o = (double)w - (double)lat;
    for (i32 k = 0; k < nst; k++) { PStream* S = &p->st[k]; if (S->gain < 0.001f && m == 2) { S->ts = o + 1.0; continue; }
      const float P = p->P, Pout = robotHz > 0.f ? SR / robotHz : P / S->ratio, Hg = minf(P / fr, 2.f * P);
      while (S->ts <= o + Hg + 1.0) {
        double ta = S->ta + P * floor_dd((S->ts - S->ta) / P + 0.5); while (ta + P * fr * (Hg / P) + 2.0 > (double)w) ta -= P; if (ta < (double)w - PSL + 2.0 * Pmax) ta = S->ts;
        S->ta = ta; pitchGrain(p, ta, fr, Hg, minf(1.5f, Pout / Hg) * S->gain, (u32)(long long)S->ts);
        S->ts += maxf(Pout, 8.f); } }
    const u32 oi = (u32)(long long)o & (PSL - 1); float yl = p->out[0][oi], yr = p->out[1][oi]; p->out[0][oi] = p->out[1][oi] = 0.f;
    const float dl = p->in[0][oi], dr = p->in[1][oi];   // the dry sound, delayed to line up
    if (m == 2) { const float k = 0.78f / sqrtf_(maxf(1.f, dryL * dryL + g0 * g0 + g1 * g1)); yl = (yl + dl * dryL) * k; yr = (yr + dr * dryL) * k; }   // layers add up without getting louder
    if (drv > 0.001f) { const float dg = 1.f + drv * 8.f, dn = 1.f / fsat(dg); yl = fsat(yl * dg) * dn; yr = fsat(yr * dg) * dn; }
    L[i] = (dl + (yl - dl) * mix) * og; R[i] = (dr + (yr - dr) * mix) * og;
    p->w = w + 1; }
  f->vis[0] = p->voiced ? SR / maxf(1.f, p->Pv) : 0.f;
}

/* ----- Frequency shift: every frequency moved by the same number of Hz (not in tune: metallic, detuned, barber-pole) ----- */
// params: Shift (−2000 … +2000 Hz, finer near zero), Stereo (the right side shifts the other way), Feedback, Mix
// Niemitalo's 90° pair: two chains of all-passes in z⁻², one a sample behind the other
static const float HA[4] = { 0.6923878f, 0.9360654322959f, 0.9882295226860f, 0.9987488452737f }, HB_[4] = { 0.4021921162426f, 0.8561710882420f, 0.9722909545651f, 0.9952884791278f };
// both sides' two chains in one vector: { I left, I right, Q left, Q right }. h1, h2: what went into each stage one and two samples ago (and out of the one before it)
struct FSh2St { f4 h1[5], h2[5]; f2 d1, fb; double ph[2]; };
static NOINL void fx_fshift(Fx* f, float* L, float* R, i32 n) {
  FSh2St* t = (FSh2St*)f->st; float* s = f->s;
  const float v = linmap(s[0], -1, 1), hz = (v >= 0 ? 1.f : -1.f) * v * v * 2000.f, st = s[1], fbk = s[2] * 0.9f, mix = s[3];
  const double inc[2] = { (double)hz / SR, (double)hz * (1.0 - 2.0 * st) / SR };   // Stereo: the right side's shift goes from the same to the opposite
  double pl = t->ph[0], pr = t->ph[1]; for (i32 i = 0; i < n; i++) { pl += inc[0]; pl -= floor_dd(pl); pr += inc[1]; pr -= floor_dd(pr); dtL[i] = (float)pl; dtR[i] = (float)pr; } t->ph[0] = pl; t->ph[1] = pr;
  const f4 tau = f4s(6.28318531f); for (i32 i = 0; i < n; i += 4) { const f4 a = tau * ld4(dtL + i), b = tau * ld4(dtR + i); st4(nT[0] + i, fcos4(a)); st4(nT[1] + i, fcos4(b)); st4(nT[2] + i, fsin4(a)); st4(nT[3] + i, fsin4(b)); }
  f4 h1[5], h2[5], k[4]; for (i32 j = 0; j < 5; j++) { h1[j] = t->h1[j]; h2[j] = t->h2[j]; } for (i32 j = 0; j < 4; j++) { const float a = HA[j] * HA[j], b = HB_[j] * HB_[j]; k[j] = (f4){ a, a, b, b }; }
  f2 d1 = t->d1, fb = t->fb;
  for (i32 i = 0; i < n; i++) { const f2 x = { L[i], R[i] }, in = x + fb * fbk + 1e-18f; f4 u = cat2(in, in);
    for (i32 j = 0; j < 4; j++) { const f4 y = k[j] * (u + h2[j + 1]) - h2[j]; h2[j] = h1[j]; h1[j] = u; u = y; } h2[4] = h1[4]; h1[4] = u;
    const f2 y = d1 * (f2){ nT[0][i], nT[1][i] } + hi2(u) * (f2){ nT[2][i], nT[3][i] }; d1 = lo2(u);   // I one sample later: the two paths are 90° apart
    fb = fsat(y); const f2 o = x + (y - x) * mix; L[i] = o[0]; R[i] = o[1]; }   // the feedback is saturated: where the 90° pair drifts (very low and very high), the loop could otherwise grow
  for (i32 j = 0; j < 5; j++) { t->h1[j] = h1[j]; t->h2[j] = h2[j]; } t->d1 = d1; t->fb = fb;
  f->vis[0] = hz;
}

/* ----- Ring mod: the sound times a tone (sidebands above and below; bells, robots, clangs) ----- */
// params: Frequency (20 Hz … 5 kHz), Shape (sine, triangle, square), Amount (0: tremolo-like AM, 1: full ring), Stereo (the right tone's phase offset), Mix
struct RingSt { double ph; OvP os, dry; };
template <i32 SHAPE> static NOINL void ringRun(RingSt* t, const float* L, const float* R, i32 n, float hz, float off, float amt, float g) {
  Held<OvP> o = t->os; double ph = t->ph; const double step = (double)hz / SR; const float inc = hz / SR * 0.25f; const f4 a = { inc, inc * 2.f, inc, inc * 2.f }, b = { inc * 3.f, inc * 4.f, inc * 3.f, inc * 4.f };
  for (i32 i = 0; i < n; i++) { const float p = (float)ph, q = p + off; const f4 p0 = { p, p, q, q }; f4 u[2]; opUp<4>(o, (f2){ L[i], R[i] } + 1e-18f, u);   // at four times the rate: the sums above the top of the range are filtered out instead of folding back down
    for (i32 j = 0; j < 2; j++) { f4 x = p0 + (j ? b : a); x -= floor4(x); const f4 c = SHAPE == 0 ? fsin4(6.28318531f * x) : SHAPE == 1 ? (x < 0.5f ? 4.f * x - 1.f : 3.f - 4.f * x) : clampf(fsin4(6.28318531f * x) * 6.f, -1.f, 1.f);
      u[j] *= (1.f - amt) * (0.5f + 0.5f * c) + amt * c; }   // AM to ring
    const f2 y = opDown<4>(o, u) * g; wetL[i] = y[0]; wetR[i] = y[1]; ph += step; ph -= floor_dd(ph); }
  t->os = o; t->ph = ph; }
static NOINL void fx_ring(Fx* f, float* L, float* R, i32 n) {
  RingSt* t = (RingSt*)f->st; float* s = f->s; const float hz = expmap(s[0], 20.f, 5000.f), amt = s[2], off = s[3] * 0.5f, mix = s[4]; const i32 shape = disc(s[1], 3);
  (shape == 0 ? ringRun<0> : shape == 1 ? ringRun<1> : ringRun<2>)(t, L, R, n, hz, off, amt, 1.f + amt * 0.41f);
  opMix<4>(&t->dry, L, R, wetL, wetR, n, mix); if (mix > 0.f) { const float mg = epMix(mix * amt); for (i32 i = 0; i < n; i++) { L[i] *= mg; R[i] *= mg; } }
  f->vis[0] = hz;
}

/* ----- Imager: stereo width in four bands (the sides only: the middle, and so mono, never changes), plus Stereoize for mono sounds ----- */
// params: Low/Mid/High splits, Width ×4 (0–200%), Stereoize, Output
struct ImgSt { float lo[4], lo2[4]; float dl[2048 + 4]; u32 dw; float ap; float cor[3]; };
static NOINL void fx_imager(Fx* f, float* L, float* R, i32 n) {
  ImgSt* t = (ImgSt*)f->st; float* s = f->s;
  const float a1 = onepole(expmap(s[0], 60, 600)), a2 = onepole(expmap(s[1], 400, 4000)), a3 = onepole(expmap(s[2], 2000, 16000)), w0 = s[3] * 2.f, w1 = s[4] * 2.f, w2 = s[5] * 2.f, w3 = s[6] * 2.f, sz = s[7], og = db2lin(linmap(s[8], -12, 12));
  const u32 dly = (u32)(0.012f * SR); const float hpA = onepole(300.f);
  // the side split into four bands that add back up exactly: low, up to the second split, up to the third, and the rest
  float *mid = nT[0], *sd = nT[1]; const f4 h = f4s(0.5f); for (i32 i = 0; i < n; i += 4) { const f4 l = ld4(L + i), r = ld4(R + i); st4(mid + i, (l + r) * h); st4(sd + i, (l - r) * h + f4s(1e-18f)); }
  { f4 p = ld4(t->lo), q = ld4(t->lo2); const f4 a = { a1, a2, a3, 0.f }, w = { w0 - w1, w1 - w2, w2 - w3, 0.f }; for (i32 i = 0; i < n; i++) { p += (f4s(sd[i]) - p) * a; q += (p - q) * a; const f4 y = q * w; sd[i] = y[0] + y[1] + y[2] + sd[i] * w3; } st4(t->lo, p); st4(t->lo2, q); }
  if (sz > 0.001f) { float lp = t->ap; for (i32 i = 0; i < n; i++) { t->dl[t->dw & 2047] = mid[i]; const float d = t->dl[(t->dw - dly) & 2047]; t->dw++; lp += (d - lp) * hpA; sd[i] += (d - lp) * sz * 0.6f; } t->ap = lp; }   // stereoize: a short echo of the middle, high-passed, into the sides
  f4 ll = f4s(0.f), rr = ll, lr = ll; const f4 G = f4s(og); for (i32 i = 0; i < n; i += 4) { const f4 m = ld4(mid + i), d = ld4(sd + i); f4 l = (m + d) * G, r = (m - d) * G; st4n(L + i, l, n - i); st4n(R + i, r, n - i); if (i + 4 > n) for (i32 k = n - i; k < 4; k++) l[k] = r[k] = 0.f; ll += l * l; rr += r * r; lr += l * r; }
  const float sll = sum4(ll), srr = sum4(rr), slr = sum4(lr);
  t->cor[0] += (sll - t->cor[0]) * 0.2f; t->cor[1] += (srr - t->cor[1]) * 0.2f; t->cor[2] += (slr - t->cor[2]) * 0.2f;
  f->vis[0] = t->cor[0] * t->cor[1] > 1e-12f ? t->cor[2] / sqrtf_(t->cor[0] * t->cor[1]) : 1.f;   // correlation: +1 mono, 0 wide, below 0 out of phase
}

/* ----- De-esser: turns down sibilance (the "s" and "t" sounds) when the band above Frequency gets loud ----- */
// params: Frequency (3–12 kHz), Threshold, Range (most it turns down), Mode (Split: only the highs; Wide: the whole sound), Listen (hear what it reacts to)
struct DeesSt { BQ2 hp; float env, gr, z[2]; i32 set; float lastF; };
static NOINL void fx_deess(Fx* f, float* L, float* R, i32 n) {
  DeesSt* t = (DeesSt*)f->st; float* s = f->s; const float fq = expmap(s[0], 3000.f, 12000.f), thr = linmap(s[1], -50.f, 0.f), range = linmap(s[2], 0.f, 24.f); const i32 wide = disc(s[3], 2), listen = disc(s[4], 2);
  if (!t->set || fabsf_(fq - t->lastF) > 1.f) { bq2Set(&t->hp, BQ_HP, fq, 0.707f, 0.f); t->lastF = fq; t->set = 1; }
  const float at = 1.f - fexp(-1.f / (0.0008f * SR)), rl = 1.f - fexp(-1.f / (0.06f * SR)), gs = 1.f - fexp(-1.f / (0.002f * SR)); float most = 0.f;
  float *g = lvBuf, *hl = nT[0], *hr = nT[1]; { BqP z = bqLoad(&t->hp); for (i32 i = 0; i < n; i++) { const f2 y = bqP(z, (f2){ L[i], R[i] } + 1e-18f); hl[i] = y[0]; hr[i] = y[1]; } bqSave(&t->hp, z); }
  for (i32 i = 0; i < n; i += 4) st4(g + i, max4(abs4(ld4(hl + i)), abs4(ld4(hr + i))));
  { float env = t->env; for (i32 i = 0; i < n; i++) { const float lv = g[i]; env += (lv - env) * (lv > env ? at : rl); g[i] = env; } t->env = env; }
  for (i32 i = 0; i < n; i += 4) st4(g + i, clampf((lin2db4(max4(ld4(g + i), f4s(1e-6f))) - f4s(thr)) * f4s(0.8f), 0.f, range));
  { float gr = t->gr; for (i32 i = 0; i < n; i++) { gr += (g[i] - gr) * gs; if (gr > most) most = gr; g[i] = gr; } t->gr = gr; }
  if (listen) { cpy(L, hl, n); cpy(R, hr, n); }
  else { for (i32 i = 0; i < n; i += 4) st4(g + i, db2lin4(-ld4(g + i)));
    if (wide) { mulG(L, g, n); mulG(R, g, n); } else for (i32 i = 0; i < n; i += 4) { const f4 w = ld4(g + i) - f4s(1.f); st4n(L + i, ld4(L + i) + ld4(hl + i) * w, n - i); st4n(R + i, ld4(R + i) + ld4(hr + i) * w, n - i); } }
  f->vis[0] = -most;
}

/* Air: brightness that lifts quiet detail more than loud peaks. After the classic trick of running a tape noise-reduction unit's
   encoder alone: two overlapping high bands (from about 3 kHz and from about 9 kHz), each turned up by a compressor that lifts its
   band a lot when it is quiet and less and less as it gets loud, added on top of the dry sound. Tails, breaths and shimmer come up;
   loud, harsh moments barely move. Params: 0 Mid air, 1 High air, 2 Link (the page's), 3 Trim (wet), 4 Mix. vis 0/1: lift now (dB). */
struct AirSt { BQ2 hm, hh; f4 x1, x2, y1, y2; float em, eh, gm, gh; i32 set; };   // both filters, both sides: { mid left, mid right, high left, high right }
static inline float airW(float lv) {   // how much of the lift a band gets at this level (dBFS): all of it when quiet, none when loud, none in silence
  const float up = clampf((lv + 6.f) / -40.f, 0.f, 1.f), fl = clampf((lv + 90.f) / 15.f, 0.f, 1.f); return up * up * (3.f - 2.f * up) * fl; }
static NOINL void fx_air(Fx* f, float* L, float* R, i32 n) {
  AirSt* t = (AirSt*)f->st; float* s = f->s; const float km = s[0] * 10.f, kh = s[1] * 12.f, trim = db2lin(linmap(s[3], -12.f, 12.f)), mix = s[4];
  if (!t->set) { bq2Set(&t->hm, BQ_HP, 3000.f, 0.6f, 0.f); bq2Set(&t->hh, BQ_HP, 9000.f, 0.6f, 0.f); t->gm = t->gh = 0.f; t->set = 1; }
  const float at = 1.f - fexp(-1.f / (0.001f * SR)), rl = 1.f - fexp(-1.f / (0.08f * SR)), gs = 1.f - fexp(-1.f / (0.003f * SR)); float mm = 0.f, mh = 0.f, wm = 0.f, wh = 0.f;
  { const BQ2 &p = t->hm, &q = t->hh; auto both = [](float a, float b) { return (f4){ a, a, b, b }; }; const f4 b0 = both(p.b0, q.b0), b1 = both(p.b1, q.b1), b2 = both(p.b2, q.b2), a1 = both(p.a1, q.a1), a2 = both(p.a2, q.a2);
    Held<f4> x1 = t->x1, x2 = t->x2, y1 = t->y1, y2 = t->y2; float em = t->em, eh = t->eh, gm = t->gm, gh = t->gh;
    for (i32 i = 0; i < n; i++) { const f2 x = (f2){ L[i], R[i] } + 1e-18f; const f4 v = cat2(x, x), y = b0 * v + b1 * x1 + b2 * x2 - a1 * y1 - a2 * y2; x2 = x1; x1 = v; y2 = y1; y1 = y; st4(nO[0] + 4 * i, y);
      const f4 a = abs4(y); const float am = maxf(a[0], a[1]), ah = maxf(a[2], a[3]); em += (am - em) * (am > em ? at : rl); eh += (ah - eh) * (ah > eh ? at : rl);
      if ((i & 7) == 0) { wm = km * airW(lin2db(maxf(em, 1e-7f))); wh = kh * airW(lin2db(maxf(eh, 1e-7f))); }   // the lift is worked out every 8 samples and eased in between
      gm += (wm - gm) * gs; gh += (wh - gh) * gs; if (gm > mm) mm = gm; if (gh > mh) mh = gh; dtL[i] = gm; dtR[i] = gh; }
    t->x1 = x1; t->x2 = x2; t->y1 = y1; t->y2 = y2; t->em = em; t->eh = eh; t->gm = gm; t->gh = gh;
    for (i32 i = 0; i < n; i += 4) { st4(dtL + i, db2lin4(ld4(dtL + i)) - 1.f); st4(dtR + i, db2lin4(ld4(dtR + i)) - 1.f); }
    for (i32 i = 0; i < n; i++) { const f4 y = ld4(nO[0] + 4 * i); const f2 x = { L[i], R[i] }, w = (x + lo2(y) * dtL[i] + hi2(y) * dtR[i]) * trim, o = x + (w - x) * mix; L[i] = o[0]; R[i] = o[1]; } }
  f->vis[0] = mm; f->vis[1] = mh;
}

/* Tame: finds the frequencies ringing out above their surroundings and dips just those. It listens with an FFT (2048 points, a new look
   every 512 samples) and cuts with up to eight moving peak filters, so the sound itself is never delayed: only the cuts arrive a little
   after the ringing starts (resonances ring on, so that is fine). Excess = how far a bin stands above the average of its neighbourhood
   (half an octave either side when soft, a sixth when sharp), less the threshold. The eight largest local peaks in the focus range each
   get a filter: one already near that frequency follows it (gliding), else a free one jumps there. Cut = excess × depth, at most 18 dB.
   Params: 0 Depth, 1 Threshold (0–12 dB), 2 Sharpness, 3 Focus low, 4 Focus high, 5 Attack, 6 Release, 7 Mode (Stereo, Mid, Side),
   8 Listen (what it takes away), 9 Mix. vis k: slot k's frequency (whole Hz) + its cut / 20 dB as the fraction. */
enum { TM_N = 2048, TM_HOP = 512, TM_SL = 8 };
struct TameSl { float lf, tlf, g, tg, sg, slf, sq; BQ q; };
struct TameSt { float ring[TM_N], P[TM_N / 2 + 4], A[TM_N / 2], C[TM_N / 2 + 1]; TameSl sl[TM_SL]; i32 pos, cnt, set; float m[256], sd[256], dl[256], dr[256]; };
// the window, the circle, and each step of the transform's own share of it (from h on: h of them, for butterflies h apart); shared by every instance
static float tmWin[TM_N], tmCs[TM_N / 2 + 4], tmSn[TM_N / 2 + 4], tmWr[TM_N / 2], tmWi[TM_N / 2], tmRe[TM_N / 2 + 4], tmIm[TM_N / 2 + 4]; static i32 tmSet = 0;
static void tm_init() { tmSet = 1; for (i32 i = 0; i < TM_N; i++) tmWin[i] = 0.5f - 0.5f * fcos(6.28318531f * i / TM_N); for (i32 k = 0; k < TM_N / 2; k++) { tmCs[k] = fcos(6.28318531f * k / TM_N); tmSn[k] = fsin(6.28318531f * k / TM_N); }
  for (i32 h = 1; h < TM_N / 2; h <<= 1) for (i32 k = 0; k < h; k++) { tmWr[h + k] = tmCs[k * (TM_N / 2 / h)]; tmWi[h + k] = -tmSn[k * (TM_N / 2 / h)]; } }
static NOINL void tm_fft(i32 N) {   // radix-2, in place, forward, N points
  float *re = tmRe, *im = tmIm;
  for (i32 i = 1, j = 0; i < N; i++) { i32 b = N >> 1; for (; j & b; b >>= 1) j ^= b; j ^= b; if (i < j) { float a = re[i]; re[i] = re[j]; re[j] = a; a = im[i]; im[i] = im[j]; im[j] = a; } }
  for (i32 i = 0; i < N; i += 4) {   // the first two steps in one go
    const float ar = re[i] + re[i + 1], br = re[i] - re[i + 1], cr = re[i + 2] + re[i + 3], dr = re[i + 2] - re[i + 3], ai = im[i] + im[i + 1], bi = im[i] - im[i + 1], ci = im[i + 2] + im[i + 3], di = im[i + 2] - im[i + 3];
    re[i] = ar + cr; im[i] = ai + ci; re[i + 2] = ar - cr; im[i + 2] = ai - ci; re[i + 1] = br + di; im[i + 1] = bi - dr; re[i + 3] = br - di; im[i + 3] = bi + dr; }
  for (i32 h = 4; h < N; h <<= 1) for (i32 i = 0; i < N; i += h << 1) { float *a = re + i, *b = im + i, *c = a + h, *d = b + h; const float *u = tmWr + h, *v = tmWi + h;
    for (i32 k = 0; k < h; k += 4) { const f4 wr = ld4(u + k), wi = ld4(v + k), p = ld4(c + k), q = ld4(d + k), xr = p * wr - q * wi, xi = p * wi + q * wr, ar = ld4(a + k), ai = ld4(b + k); st4(c + k, ar - xr); st4(d + k, ai - xi); st4(a + k, ar + xr); st4(b + k, ai + xi); } } }
static void tm_look(TameSt* t, const float* s) {
  const float thr = linmap(s[1], 0.f, 12.f), half = linmap(s[2], 0.5f, 1.f / 6.f), lo = expmap(s[3], 100.f, 8000.f), hi = expmap(s[4], 1000.f, 20000.f), dep = s[0], bw = SR / TM_N;
  const i32 H = TM_N / 2;   // a real 2048-point transform done as a 1024-point complex one: even samples real, odd imaginary, then pulled apart
  static float x[TM_N]; ringGet(t->ring, TM_N - 1, (u32)t->pos, x, TM_N); for (i32 i = 0; i < H; i += 4) { const f4 a = ld4(x + 2 * i) * ld4(tmWin + 2 * i), b = ld4(x + 2 * i + 4) * ld4(tmWin + 2 * i + 4); st4(tmRe + i, SHUF(a, b, 0, 2, 4, 6)); st4(tmIm + i, SHUF(a, b, 1, 3, 5, 7)); }
  tm_fft(H); tmRe[H] = tmRe[0]; tmIm[H] = tmIm[0];
  for (i32 k = 0; k < H; k += 4) { const f4 h = f4s(0.5f), zr = ld4(tmRe + k), zi = ld4(tmIm + k), pr = ld4(tmRe + H - k - 3), pi = ld4(tmIm + H - k - 3), cr = SHUF(pr, pr, 3, 2, 1, 0), ci = -SHUF(pi, pi, 3, 2, 1, 0);
    const f4 er = h * (zr + cr), ei = h * (zi + ci), orr = h * (zi - ci), oi = -h * (zr - cr), wr = ld4(tmCs + k), wi = -ld4(tmSn + k), xr = er + orr * wr - oi * wi, xi = ei + orr * wi + oi * wr; f4 A = ld4(t->A + k);
    A += (xr * xr + xi * xi - A) * f4s(0.3f); st4(t->A + k, A); st4(t->P + k, lin2db4(A + f4s(1e-20f)) * h); }   // power averaged over about 30 ms: a ringing frequency stays, noise's random peaks don't
  { float c = 0.f; t->C[0] = 0.f; for (i32 k = 0; k < H; k++) { c += t->P[k]; t->C[k + 1] = c; } }
  const float r = fexp(half * 0.693147181f); i32 pk[TM_SL]; float pe[TM_SL]; i32 np = 0;
  const i32 k0 = clampf(lo / bw, 2.f, H - 3.f), k1 = clampf(hi / bw, 3.f, H - 2.f);
  for (i32 k = k0; k <= k1; k++) { if (t->P[k] < t->P[k - 1] || t->P[k] < t->P[k + 1] || t->P[k] < -100.f) continue;
    i32 a = (i32)(k / r), b = (i32)(k * r + 1.f); if (a < 1) a = 1; if (b > H) b = H; if (b - a < 3) { a = k - 1; b = k + 2; }
    const float env = (t->C[b] - t->C[a]) / (b - a), e = t->P[k] - env - thr; if (e <= 0.f) continue;
    if (np < TM_SL) { pk[np] = k; pe[np++] = e; } else { i32 w = 0; for (i32 j = 1; j < TM_SL; j++) if (pe[j] < pe[w]) w = j; if (e > pe[w]) { pk[w] = k; pe[w] = e; } } }
  for (i32 j = 0; j < TM_SL; j++) t->sl[j].tg = 0.f; i32 used = 0;
  for (i32 n = 0; n < np; n++) { i32 bi = 0; for (i32 j = 1; j < np; j++) if (pe[j] > pe[bi]) bi = j; const i32 k = pk[bi]; const float e = pe[bi]; pe[bi] = -1.f;
    const float y0 = t->P[k - 1], y1 = t->P[k], y2 = t->P[k + 1], d = y0 - 2.f * y1 + y2, off = fabsf_(d) > 1e-6f ? clampf(0.5f * (y0 - y2) / d, -0.5f, 0.5f) : 0.f, lf = flog((k + off) * bw) * 1.44269504f, cut = -minf(18.f, e * dep * 1.5f);
    i32 sel = -1; float best = 1.f / 6.f; for (i32 j = 0; j < TM_SL; j++) if (!((used >> j) & 1) && fabsf_(t->sl[j].lf - lf) < best) { best = fabsf_(t->sl[j].lf - lf); sel = j; }
    if (sel < 0) { float q = -0.5f; for (i32 j = 0; j < TM_SL; j++) if (!((used >> j) & 1) && t->sl[j].g > q) { q = t->sl[j].g; sel = j; } if (sel >= 0) t->sl[sel].lf = lf; }
    if (sel < 0) continue; used |= 1 << sel; t->sl[sel].tlf = lf; t->sl[sel].tg = cut; } }
static NOINL void fx_tame(Fx* f, float* L, float* R, i32 n) {
  TameSt* t = (TameSt*)f->st; float* s = f->s; const i32 mode = disc(s[7], 3), lis = disc(s[8], 2); const float mix = s[9], Q = linmap(s[2], 2.5f, 12.f);
  if (!tmSet) tm_init(); if (!t->set) {
    for (i32 j = 0; j < TM_SL; j++) { t->sl[j].lf = t->sl[j].tlf = 10.f; t->sl[j].g = t->sl[j].tg = 0.f; } t->cnt = (i32)(((u32)(__SIZE_TYPE__)f >> 4) % TM_HOP); t->set = 1; }   // instances look at different moments, so their transforms never pile into one block
  const float at = 1.f - fexp(-32.f / (expmap(s[5], 1.f, 100.f) * 0.001f * SR)), rl = 1.f - fexp(-32.f / (expmap(s[6], 10.f, 500.f) * 0.001f * SR));
  for (i32 o = 0; o < n; o += 32) { const i32 m = n - o < 32 ? n - o : 32; float* l = L + o; float* r = R + o;
    for (i32 i = 0; i < m; i++) { const float a = mode == 2 ? (l[i] - r[i]) * 0.5f : (l[i] + r[i]) * 0.5f; t->ring[t->pos] = a; t->pos = (t->pos + 1) & (TM_N - 1); t->dl[i] = l[i]; t->dr[i] = r[i]; }
    t->cnt += m; if (t->cnt >= TM_HOP) { t->cnt -= TM_HOP; tm_look(t, s); }
    float* x0 = l; float* x1 = r; if (mode) { for (i32 i = 0; i < m; i++) { t->m[i] = (l[i] + r[i]) * 0.5f; t->sd[i] = (l[i] - r[i]) * 0.5f; } x0 = x1 = mode == 1 ? t->m : t->sd; }
    for (i32 j = 0; j < TM_SL; j++) { TameSl* q = &t->sl[j]; q->g += (q->tg - q->g) * (q->tg < q->g ? at : rl); q->lf += (q->tlf - q->lf) * 0.25f;
      if (q->g < -0.05f) { if (fabsf_(q->g - q->sg) > 0.03f || fabsf_(q->lf - q->slf) > 0.001f || q->sq != Q) { bq_set(&q->q, BQ_PEAK, fexp(q->lf * 0.693147181f), Q, q->g); q->sg = q->g; q->slf = q->lf; q->sq = Q; } q->q.on = 1; /* new coefficients only when the cut has moved */ if (mode) { float* a = x0; for (i32 i = 0; i < m; i++) { float z1 = q->q.z1[0], z2 = q->q.z2[0], y = q->q.b0 * a[i] + z1; q->q.z1[0] = q->q.b1 * a[i] - q->q.a1 * y + z2; q->q.z2[0] = q->q.b2 * a[i] - q->q.a2 * y; a[i] = y; } } else bqRun1(&q->q, x0, x1, m); }
      else { q->q.z1[0] = q->q.z1[1] = q->q.z2[0] = q->q.z2[1] = 0.f; q->sg = 1.f; } }
    if (mode) for (i32 i = 0; i < m; i++) { l[i] = t->m[i] + t->sd[i]; r[i] = t->m[i] - t->sd[i]; }
    for (i32 i = 0; i < m; i++) { float wl = l[i], wr = r[i]; if (lis) { wl = t->dl[i] - wl; wr = t->dr[i] - wr; } l[i] = t->dl[i] + (wl - t->dl[i]) * mix; r[i] = t->dr[i] + (wr - t->dr[i]) * mix; } }
  for (i32 j = 0; j < TM_SL; j++) f->vis[j] = floorf_(clampf(fexp(t->sl[j].lf * 0.693147181f), 0.f, 30000.f)) + minf(0.99f, -t->sl[j].g / 20.f);
}

/* Hyper: a stack of 2 to 8 detuned copies of the sound, spread across the stereo field, then Dimension, a widener. Our own design.
   Hyper: each voice is a short delay (7 to 16 ms, a different one per voice) swept by its own sine, at its own multiple of Rate and its
   own starting phase, so the voices never line up. The sweep depth is worked out so the pitch moves by Detune (up to 35 cents) either
   way; at very slow rates it is capped by the voice's delay, so the detune gets a little gentler there. Voices take the middle of the
   sound and are panned evenly from left to right by Spread (equal power, scaled by sqrt(2/N) so the level holds); the input's own
   sides pass through as they were. Low cut keeps everything below it dry and untouched, so the bass stays solid and in mono.
   Dimension: four short echoes of the middle (4 to 16 ms × Size), alternately added and taken away, band-limited to 200 Hz to 8 kHz,
   added to the left and taken from the right: the sound gets wider and roomier, and L + R (mono) is exactly what came in.
   Params: 0 Rate, 1 Detune, 2 Voices (2–8), 3 Spread, 4 Mix, 5 Low cut, 6 Size, 7 Dimension. */
enum { HY_LEN = 8192, HY_V = 8 };
struct HyperSt { float bm[HY_LEN + RGUARD], dm[HY_LEN + RGUARD]; float ph[HY_V], dph[4]; BQ2 lc, dhp, dlp; f4 x1, x2, y1, y2; float lcF; u32 w, dw; i32 set; };   // the low cut of { dry left, dry right, voices left, voices right }
static const float HY_RM[HY_V] = { 1.f, .83f, 1.19f, .71f, 1.31f, .91f, 1.09f, .77f };
static const float HY_MS[HY_V] = { 7.1f, 12.3f, 9.7f, 14.9f, 8.4f, 16.2f, 10.8f, 11.6f };
static const float HY_P0[HY_V] = { 0.f, .37f, .71f, .13f, .53f, .89f, .29f, .61f };
static const float DM_MS[4] = { 4.3f, 7.9f, 11.7f, 16.1f }, DM_G[4] = { .5f, -.42f, .36f, -.3f }, DM_R[4] = { .23f, .31f, .19f, .27f };
// four slow sines side by side, each at its own speed: the block's values in y[0] to y[3]
static NOINL void slowSines(float* ph, const float* inc, float (*y)[NB], i32 n) { f4 p = ld4(ph); const f4 d = ld4(inc), one = f4s(1.f), tau = f4s(6.28318531f); auto go = [&]() { p += d; p = p >= one ? p - one : p; return p; };
  for (i32 i = 0; i < n; i += 4) { f4 a = go(), b = a, c = a, e = a; if (n - i > 1) b = go(); if (n - i > 2) c = go(); if (n - i > 3) e = go(); flip4(a, b, c, e); st4(y[0] + i, fsin4(tau * a)); st4(y[1] + i, fsin4(tau * b)); st4(y[2] + i, fsin4(tau * c)); st4(y[3] + i, fsin4(tau * e)); }
  st4(ph, p); }
static NOINL void fx_hyper(Fx* f, float* L, float* R, i32 n) {
  HyperSt* t = (HyperSt*)f->st; float* s = f->s;
  const float rate = expmap(s[0], 0.05f, 5.f), cents = s[1] * 35.f, spread = s[3], mix = s[4], lcf = expmap(s[5], 20.f, 800.f), size = linmap(s[6], 0.3f, 2.f), dim = s[7], nrm = epMix(mix);
  const i32 N = 2 + disc(s[2], 7);
  if (!t->set) { for (i32 k = 0; k < HY_V; k++) t->ph[k] = HY_P0[k]; for (i32 j = 0; j < 4; j++) t->dph[j] = 0.25f * (float)j; bq2Set(&t->dhp, BQ_HP, 200.f, 0.707f, 0.f); bq2Set(&t->dlp, BQ_LP, 8000.f, 0.707f, 0.f); t->lcF = -1.f; t->set = 1; }
  if (fabsf_(lcf - t->lcF) > 0.01f * lcf) { bq2Set(&t->lc, BQ_HP, lcf, 0.707f, 0.f); t->lcF = lcf; }
  float gl[HY_V] = {}, gr[HY_V] = {}, base[HY_V] = {}, dep[HY_V] = {}, inc[HY_V] = {}; const float sc = sqrtf_(2.f / (float)N);
  for (i32 k = 0; k < N; k++) {
    const float pos = spread * (-1.f + 2.f * (float)k / (float)(N - 1)), a = (pos + 1.f) * 0.78539816f; gl[k] = fcos(a) * sc; gr[k] = fsin(a) * sc;
    const float fr = rate * HY_RM[k]; base[k] = HY_MS[k] * 0.001f * SR; inc[k] = fr / SR;
    dep[k] = mind(cents / 1731.234f * SR / (6.28318531f * fr), mind(base[k] - 0.002f * SR, 0.006f * SR)); }
  float dd[4]; for (i32 j = 0; j < 4; j++) dd[j] = DM_MS[j] * size * 0.001f * SR; const float dinc = 1.f / SR;
  // the voices: each reads the middle of the sound where its own slow sine puts it
  float *wl = nE[0], *wr = nE[1]; const f4 h = f4s(0.5f); for (i32 i = 0; i < n; i += 4) { const f4 x = ld4(L + i), y = ld4(R + i), sd = h * (x - y); st4(nV[0] + i, h * (x + y)); st4(wl + i, sd); st4(wr + i, -sd); }   // the input's own sides come through
  ringPut(t->bm, HY_LEN - 1, t->w, nV[0], n); ringEnd(t->bm, HY_LEN - 1, t->w, n);
  for (i32 k = 0; k < N; k += 4) { slowSines(t->ph + k, inc + k, nO, n);
    for (i32 j = 0; j < 4 && k + j < N; j++) { const f4 b = f4s(base[k + j]), d = f4s(dep[k + j]), a = f4s(gl[k + j]), c = f4s(gr[k + j]); for (i32 i = 0; i < n; i += 4) st4(dtL + i, b + d * ld4(nO[j] + i));
      slideArr(t->bm, HY_LEN - 1, t->w, dtL, nT[0], n); for (i32 i = 0; i < n; i += 4) { const f4 v = ld4(nT[0] + i); st4(wl + i, ld4(wl + i) + v * a); st4(wr + i, ld4(wr + i) + v * c); } } }
  t->w = (t->w + (u32)n) & (HY_LEN - 1);
  { const f4 b0 = f4s(t->lc.b0), b1 = f4s(t->lc.b1), b2 = f4s(t->lc.b2), a1 = f4s(t->lc.a1), a2 = f4s(t->lc.a2); f4 x1 = t->x1, x2 = t->x2, y1 = t->y1, y2 = t->y2;
    for (i32 i = 0; i < n; i++) { const f2 x = { L[i], R[i] }; const f4 v = cat2(x, (f2){ wl[i], wr[i] }) + 1e-18f, y = b0 * v + b1 * x1 + b2 * x2 - a1 * y1 - a2 * y2; x2 = x1; x1 = v; y2 = y1; y1 = y;
      const f2 d = lo2(y), o = (x - d) + (d + (hi2(y) - d) * mix) * nrm; L[i] = o[0]; R[i] = o[1]; nV[0][i] = 0.5f * (o[0] + o[1]); }
    t->x1 = x1; t->x2 = x2; t->y1 = y1; t->y2 = y2; }
  ringPut(t->dm, HY_LEN - 1, t->dw, nV[0], n); ringEnd(t->dm, HY_LEN - 1, t->dw, n);
  if (dim > 0.0005f) { float *e = nV[1], di[4]; for (i32 j = 0; j < 4; j++) di[j] = DM_R[j] * dinc; zero(e, n * 4); slowSines(t->dph, di, nO, n);
    for (i32 j = 0; j < 4; j++) { const f4 d = f4s(dd[j]), g = f4s(DM_G[j]); for (i32 i = 0; i < n; i += 4) st4(dtL + i, d * (f4s(1.f) + f4s(0.015f) * ld4(nO[j] + i)));
      slideArr(t->dm, HY_LEN - 1, t->dw, dtL, nT[0], n); for (i32 i = 0; i < n; i += 4) st4(e + i, ld4(e + i) + g * ld4(nT[0] + i)); }
    BQ2 p = t->dhp, q = t->dlp; for (i32 i = 0; i < n; i++) { const float x = bq2(&q, 0, bq2(&p, 0, e[i] + 1e-18f)) * dim * 0.85f; L[i] += x; R[i] -= x; } t->dhp = p; t->dlp = q; }
  t->dw = (t->dw + (u32)n) & (HY_LEN - 1);
}
