/* ---------- Sweep: one movement over time that every layer follows ----------
   Four lanes run from the note to the drop: pitch, filter, level and speed. A patch without drawn lanes takes them from Curve, Path and Fade.
   Its layers: noise, a tone (one note, a chord, or an endless climb), any sound of yours, and a hit. xCtl works everything out once a block;
   runFx, runHit and runXLate make the sound. */
struct FxB { i32 w, u, nf, mo, hold; float inc, tl, sub, nl, nlp, nhp, g0, g1, nw, nc, bg, bk, wg, dg, dn, q, dm[16], pl[16], pr[16]; const float* t[16];
  i32 nk, tf, sf, smode, srev, spin; float mf, nd, jt, jd, pn0, pn1, sg, sat; const Samp* S; double sr, sa, sb; };
struct XHit { i32 t; float f, tau, c, l; };
enum { XMO_N = 9, XHT_N = 6, XCH_N = 9, XNK_N = 5 };
static const signed char XCH[XCH_N][8] = { { 0 }, { 0, 12 }, { 0, 7, 12 }, { 0, 3, 7, 12 }, { 0, 4, 7, 12 }, { 0, 5, 7, 12 }, { 0, 3, 7, 10 }, { 0, 1, 6, 7 }, { 0, 1, 2, 3, 4, 5, 6, 7 } };   // the last: eight octaves, one of each
static const signed char XCN[XCH_N] = { 1, 2, 3, 4, 4, 4, 4, 4, 8 }, XSCR[11] = { 0, 3, 5, 7, 10, 12, 15, 17, 19, 22, 24 }, XARP[6] = { 0, 7, 12, 19, 24, 31 };
static const float XFAR[16] = { -0.83f, 0.61f, -0.37f, 0.92f, 0.18f, -0.68f, 0.45f, -0.12f, 0.77f, -0.95f, 0.29f, -0.54f, 0.98f, -0.24f, 0.07f, -0.41f };   // where each voice comes from under Gather

static NOINL XVerb* xCtl(SVoice* v, Patch* P, float* m, FxB& X, XHit& H, float pitS, float beat, float dt) {
  static const float XB[7] = { 1, 2, 4, 8, 16, 32, 64 }; XVerb* xRv = 0; X.wg = 0; H.t = 0; H.f = 0; H.tau = 1; H.c = 0;
  const i32 mode = disc(m[SP_XSM], 3), lanes = P->xln ? P->xlk : 0; const float T = mode == 0 ? XB[disc(m[SP_XBL], 7)] * beat : spP(P, SP_XST, m[SP_XST]);
  const float raw = mode == 2 ? m[SP_XPO] : v->xt / maxf(T, .001f), was = v->xx; v->xx = raw;
  float x = clampf(raw, 0.f, 1.f); const float x01 = x; if (disc(m[SP_XDI], 2)) x = x < .5f ? x * 2.f : 2.f - x * 2.f;
  const float sw = curve_frac(x, linmap(m[SP_XSC], -0.85f, 0.85f));
  auto lane = [&](i32 k, float d) { if (!(lanes >> k & 1)) return d; const float *q = P->xln + k * XLN, a = x01 * (float)(XLN - 1); const i32 i = (i32)a; return i >= XLN - 1 ? q[XLN - 1] : q[i] + (q[i + 1] - q[i]) * (a - i); };
  const float swP = lane(0, sw), swF = lane(1, sw), swR = lane(3, sw);
  // the hit: at the very start, or the moment the sweep reaches its end. A swell is one played backwards: it starts early and peaks there
  const i32 hitAt = disc(m[SP_XHW], 2), ht = disc(m[SP_XHT], XHT_N); H.l = m[SP_XHL]; const i32 ends = raw >= 0.999f && (was < 0.999f || (v->xt == 0.f && mode == 2));
  if (H.l > 0.0005f) { const float dec = ht == 5 ? spP(P, SP_XHD, m[SP_XHD]) : 0.f, left = (1.f - raw) * T;
    if (ht == 5 && hitAt == 1 && mode != 2) { if (!v->xsw && left <= dec) { v->xsw = 1; v->xhit = 1; v->xht = maxf(0.f, dec - left); } }
    else if ((hitAt == 0 && v->xt == 0.f) || (hitAt == 1 && ends)) { v->xhit = 1; v->xht = 0.f; v->xhp = 0.f; } }
  if (mode != 2 && raw >= 1.f && !v->xend) { v->xend = 1; if (v->held && disc(m[SP_XPL], 2)) svRelease(v); }   // a one-shot lets go at the end (held or not)
  if (v->xpend && v->xend) { v->xpend = 0; svRelease(v); }
  v->xt += dt; if (v->st[0] >= 3) v->xta += dt;
  // motion: synced, and it can speed up (or slow down) along the sweep
  X.mo = disc(m[SP_XMO], XMO_N); const float amt = m[SP_XMA], spin = m[SP_XPN], pump = m[SP_XPU];
  const float hz = 1.f / (lfoDivBeats[disc(m[SP_XMR], NLFODIV)] * beat) * fexp(linmap(m[SP_XRU], -1.f, 1.f) * 3.f * swR * 0.693147181f);
  if (X.mo || spin > 0.0005f) { if (X.mo == 7 && v->xt <= dt * 1.5f) v->xwr = 0.5f + 0.5f * frnd(&svRng); v->xwp += hz * dt; if (v->xwp >= 1.f) { v->xwn += (i32)v->xwp; if (X.mo == 7) v->xwr = 0.5f + 0.5f * frnd(&svRng); } v->xwp -= floorf_(v->xwp); } const float ph = v->xwp;
  float pOff = 0.f, gate = 1.f;
  if (X.mo == 1) { pOff = amt * 36.f * fexp(-ph * 7.f); gate = maxf(0.05f, 1.f - amt * (1.f - fexp(-ph * 4.f))); }   // laser: a zap each cycle
  else if (X.mo == 5) { const float q = 1.f - ph; pOff = amt * 36.f * fexp(-q * 7.f); gate = maxf(0.05f, 1.f - amt * (1.f - fexp(-q * 4.f))); }   // woop: a laser played backwards, rising into the beat
  else if (X.mo == 3) pOff = amt * 12.f * fsin(6.28318531f * ph);                                                        // siren
  else if (X.mo == 4) gate = ph < 0.5f ? 1.f : 1.f - amt;                                                                 // stutter
  else if (X.mo == 2) X.wg = ftan(3.14159265f * clampf(18000.f * fexp(-amt * 8.f * (0.5f - 0.5f * fcos(6.28318531f * ph)) * 0.693147181f), 40.f, 0.42f * SR) / SR);   // wobble: a low-pass
  else if (X.mo == 6) gate = 1.f - amt * (0.5f - 0.5f * fcos(6.28318531f * ph));                                          // tremolo
  else if (X.mo == 7) { i32 k = (i32)(v->xwr * (1.f + amt * 10.f)); pOff = XSCR[k > 10 ? 10 : k]; }                        // scramble: a new note each time
  else if (X.mo == 8) pOff = XARP[v->xwn % (2 + (i32)(amt * 4.f + 0.5f))];                                                // climb: through the fifths and octaves
  if (pump > 0.0005f) { const float b = v->xt / beat, q = 1.f - (b - floorf_(b)); gate *= 1.f - pump * q * q * q; }        // ducks on every beat
  X.spin = spin > 0.0005f; X.pn0 = v->xpn; v->xpn = X.spin ? spin * fsin(3.14159265f * ((float)(v->xwn & 1) + ph)) : 0.f; X.pn1 = v->xpn;   // left and right, over two of its cycles
  // past the end: Tail bend carries pitch and filter on, down or up
  float bendS = 0.f, fm = 1.f; const float tb = linmap(m[SP_XTB], -1.f, 1.f); if (fabsf_(tb) > 0.002f && v->xta > 0.f) { const float k = tb * (1.f - fexp(-v->xta * 3.f / maxf(spP(P, SP_XTT, m[SP_XTT]), 0.02f))); bendS = 48.f * k; fm = fexp(5.f * k * 0.693147181f); }
  if (m[SP_XMF] > 0.0005f && pOff != 0.f) fm *= fexp(pOff * m[SP_XMF] * 0.0577622650f);
  // size: one thin voice up to four wide detuned ones with a sub an octave under; the noise opens out to full stereo
  const float size = m[SP_XSZ], pf = linmap(m[SP_XPF], -48.f, 48.f), pt = linmap(m[SP_XPT], -48.f, 48.f);
  X.tl = m[SP_XOL]; X.w = disc(m[SP_XWV], 5); X.u = 1 + (i32)(size * 3.f + 0.5f); if (X.u > 4) X.u = 4;
  const float semis = v->semi + pitS + chBendS[v->pad] + pf + (pt - pf) * swP + pOff + bendS;
  X.inc = clampf(130.8128f * fexp(semis * 0.0577622650f) / SR, 0.f, 0.45f); X.tf = disc(m[SP_XTF], 2);
  const i32 ch = disc(m[SP_XCH], XCH_N), stk = (i32)spP(P, SP_XUS, m[SP_XUS]); const float gath = m[SP_XGT];
  if (!ch && !stk && gath < 0.0005f) {
    for (i32 u = 0; u < X.u; u++) { const float q = X.u > 1 ? 2.f * u / (X.u - 1) - 1.f : 0.f; X.dm[u] = fexp(q * size * 0.3f * 0.0577622650f); const float pn = q * size;
      X.pl[u] = sqrtf_(0.5f * (1.f - pn)) * 1.41421356f / sqrtf_((float)X.u) * X.tl; X.pr[u] = sqrtf_(0.5f * (1.f + pn)) * 1.41421356f / sqrtf_((float)X.u) * X.tl; } }
  else if (X.tl > 0.0005f) {   // a chord, a stack, voices that gather from all over, or an octave ladder that never arrives
    const i32 nt = XCN[ch]; i32 per = stk ? stk : X.u; if (nt * per > 16) per = 16 / nt; const float far = 1.f - x01, sc = gath * 36.f * far * sqrtf_(far); i32 k = 0;
    const float climb = (pf + (pt - pf) * swP + pOff + bendS) / 12.f, inc0 = ch == 8 ? 130.8128f * fexp((v->semi + pitS + chBendS[v->pad]) * 0.0577622650f) / SR : X.inc; float pw = 0.f, lv[8];
    for (i32 a = 0; a < nt; a++) { float st = XCH[ch][a]; lv[a] = 1.f; if (ch == 8) { float o = st + climb; o -= 8.f * floorf_(o * 0.125f); st = (o - 4.f) * 12.f; const float s = fsin(3.14159265f * o * 0.125f); lv[a] = s * s; } pw += lv[a] * lv[a] * per;
      for (i32 u = 0; u < per; u++, k++) { const float q = per > 1 ? 2.f * u / (per - 1) - 1.f : 0.f, pn = per > 1 ? q * size : nt > 1 ? ((a & 1) ? 0.7f : -0.7f) * size * (a ? 1.f : 0.3f) : 0.f;
        X.dm[k] = minf(fexp((st + q * size * 0.3f + XFAR[k] * sc) * 0.0577622650f), 0.45f / maxf(inc0, 1e-9f)); X.pl[k] = sqrtf_(0.5f * (1.f - pn)) * lv[a]; X.pr[k] = sqrtf_(0.5f * (1.f + pn)) * lv[a]; } }
    X.u = k; X.inc = inc0; const float g = 1.41421356f / sqrtf_(maxf(pw, 1e-6f)) * X.tl; for (i32 u = 0; u < k; u++) { X.pl[u] *= g; X.pr[u] *= g; } }
  for (i32 u = 0; u < X.u; u++) X.t[u] = blFor(X.w, X.inc * X.dm[u]);
  X.sub = size > 0.45f && ch != 8 ? X.tl * (size - 0.45f) / 0.55f * 0.6f : 0.f;
  // noise: coloured, then a band (or low-pass / high-pass) that travels from From to To
  X.nl = m[SP_XNL]; X.nw = size; X.nc = 1.f / sqrtf_((1.f - size) * (1.f - size) + size * size); X.nf = disc(m[SP_XNF], 3); X.nk = disc(m[SP_XNK], XNK_N); float wind = 1.f;
  if (X.nk == 4) { v->xwc -= dt; if (v->xwc <= 0.f) { v->xwc = 0.25f + 0.35f * fabsf_(frnd(&svRng)); for (i32 k = 0; k < 2; k++) v->xwd[k] = frnd(&svRng); }   // gusts
    for (i32 k = 0; k < 2; k++) v->xws[k] += (v->xwd[k] - v->xws[k]) * minf(1.f, dt * 3.5f); wind = 0.7f + 0.55f * v->xws[1]; }
  const float col = linmap(m[SP_XNC], -1.f, 1.f); X.nlp = onepole(col < 0 ? expmap(1.f + col, 300.f, 20000.f) : 20000.f); X.nhp = onepole(col > 0 ? expmap(col, 20.f, 6000.f) : 20.f);
  const float f0n = spP(P, SP_XBF, m[SP_XBF]), f1n = spP(P, SP_XBT, m[SP_XBT]), fcn = clampf(f0n * fexp(flog(f1n / f0n) * swF) * fm * (X.nk == 4 ? fexp(v->xws[0] * 0.9f) : 1.f), 20.f, 0.42f * SR), wd = m[SP_XBQ];
  X.bg = ftan(3.14159265f * fcn / SR);
  if (X.nf == 0) { const float Q = expmap(1.f - wd, 0.6f, 14.f); X.bk = 1.f / Q; X.nl *= sqrtf_(Q) * 0.9f * fexp(flog(1000.f / fcn) * 0.25f); } else { X.bk = expmap(wd, 0.12f, 1.41421356f); X.nl *= sqrtf_(X.bk / 1.41421356f); }   // a resonant low/high-pass rings louder the narrower it gets: taken back   // a band's power grows with its frequency: half of that is taken back
  X.nl *= wind; X.nd = clampf(fcn * 4.f, 500.f, 0.45f * SR) / SR; X.mf = clampf(fexp(semis * 0.0577622650f), 0.05f, 8.f);   // digital noise is clocked above the band; metal rings with the tone's pitch
  X.jt = m[SP_XJT]; X.jd = SR * 0.001f * expmap(1.f - clampf(flog(fcn / 100.f) * 0.2171f, 0.f, 1.f), 0.45f, 11.f);   // the jet: its comb shortens as the filter opens
  // a sound of yours: stretched over the sweep, played once or round and round, or kept for the drop
  X.S = 0; X.sg = m[SP_XSL]; X.smode = disc(m[SP_XSK], 4); X.sf = 0;
  if (X.sg > 0.0005f && P->gsrc && samp[P->gsrc].d && samp[P->gsrc].frames > 256) { const Samp* S = X.S = &samp[P->gsrc]; const double fr = S->frames, sm = 256.0 / fr; double a = m[SP_XSA], b = m[SP_XSB]; if (b < a) { const double q = a; a = b; b = q; } if (a > 1.0 - sm) a = 1.0 - sm; if (b < a + sm) b = a + sm;
    const i32 fl = disc(m[SP_XSF], 4); X.srev = disc(m[SP_XSV], 2); X.sa = a * fr; X.sb = b * fr; X.sf = fl >> 1; X.sat = x01;
    X.sr = clampf(fexp((v->semi + pitS + chBendS[v->pad] + spP(P, SP_XSQ, m[SP_XSQ]) + ((fl & 1) && X.smode != 3 ? pf + (pt - pf) * swP + pOff + bendS : 0.f)) * 0.0577622650f), 0.02f, 16.f) * S->sr / SR;
    if (X.smode == 3 && ends && !v->xsd) { v->xsd = 1; v->xsp[0] = X.srev ? X.sb - 1.0 : X.sa; v->xsv = 0.f; } }
  if (P->p[SP_XSP] > 0.001f) { if (!P->xr) { P->xr = (XVerb*)tf_malloc(sizeof(XVerb)); if (P->xr) zero(P->xr, sizeof(XVerb)); } xRv = P->xr; if (xRv) { xRv->live = 1; xRv->quiet = 0; } }
  // level: its lane, or Fade following the sweep (+ fades in, − fades out), the motion's gate on top; ramped across the block
  const float fd = linmap(m[SP_XLV], -1.f, 1.f); float g = lanes & 4 ? lane(2, 1.f) : fd >= 0 ? 1.f - fd + fd * sw : 1.f + fd * sw;
  g *= gate; X.g0 = v->xg; X.g1 = g; v->xg = g;
  X.dg = 1.f + m[SP_XDR] * m[SP_XDR] * 12.f; X.dn = 1.f / fsat(X.dg * 0.5f) * 0.5f;
  X.hold = 1 + (i32)(m[SP_XGR] * m[SP_XGR] * 24.f); X.q = m[SP_XGR] > 0.01f ? fexp((16.f - m[SP_XGR] * 12.f) * 0.693147181f) : 0.f;
  // the hit's sound: a boom (a sine falling onto its note), a crack (a bright burst), a splash (a long airy wash), a drop (a sub that keeps falling), a zap, or a swell
  if (v->xhit) { H.t = ht; const float tn = m[SP_XHN], dec = spP(P, SP_XHD, m[SP_XHD]); H.tau = dec / 6.9f;
    H.f = ht == 0 || ht == 3 ? expmap(tn, 28.f, 110.f) : ht == 4 ? expmap(tn, 1200.f, 12000.f) : 0.f; H.c = ht == 1 ? ftan(3.14159265f * expmap(tn, 400.f, 5000.f) / SR) : ht == 2 || ht == 5 ? ftan(3.14159265f * expmap(tn, 1500.f, 9000.f) / SR) : 0.f;
    if (v->xht > dec * 1.2f + 0.01f) v->xhit = 0; }
  return xRv; }

// the travelling filter for the tone and the sound of yours: the same band the noise goes through
static NOINL void xBand(float z[2][2], const FxB& b, float* l, float* r, i32 n) { const float a1 = 1.f / (1.f + b.bg * (b.bg + b.bk)), a2 = b.bg * a1, a3 = b.bg * a2; f2 z0 = { z[0][0], z[1][0] }, z1 = { z[0][1], z[1][1] };
  for (i32 i = 0; i < n; i++) { const f2 x = { l[i], r[i] }, v3 = x - z1, v1 = a1 * z0 + a2 * v3, v2 = z1 + a2 * z0 + a3 * v3; z0 = 2.f * v1 - z0; z1 = 2.f * v2 - z1; const f2 y = b.nf == 0 ? v1 * b.bk : b.nf == 1 ? v2 : x - b.bk * v1 - v2; l[i] = y[0]; r[i] = y[1]; }
  z[0][0] = z0[0]; z[1][0] = z0[1]; z[0][1] = z1[0]; z[1][1] = z1[1]; }
// n samples of the sound from p on, both sides, into soM and soP
static void xRead(const FxB& b, double p, double step, i32 n) { static float t[SBUF]; if (b.S->ch == 2) readRun(&rdG[rdBand(step < 0 ? -step : step)], b.S, p, step, n, soM, soP, 0); else { readRun(&rdG[rdBand(step < 0 ? -step : step)], b.S, p, step, n, t, 0, 0); cpy(soM, t, n); cpy(soP, t, n); } }
static NOINL void runXSmp(SVoice* v, const FxB& b, i32 n) {
  static float aL[SBUF], aR[SBUF]; const double step = b.srev ? -b.sr : b.sr, len = b.sb - b.sa;
  if (b.smode == 0) {   // stretched: four grains, each a quarter behind the last, read where the sweep has got to
    zero(aL, n * 4); zero(aR, n * 4); const float gl = clampf(0.11f * SR, 256.f, 16000.f), dg = 1.f / gl; const i32 first = v->xsv == 0.f; v->xsv = 1.f;
    for (i32 g = 0; g < 4; g++) { if (first) { v->xst[g] = g * 0.25f; v->xsp[g] = b.srev ? b.sb - 1.0 : b.sa; } else if (v->xst[g] >= 1.f) { v->xst[g] -= 1.f; const double at = b.sa + len * (b.srev ? 1.0 - b.sat : b.sat), reach = step * gl * 0.5; double p = at - reach + 0.004 * frnd(&svRng) * b.S->sr; v->xsp[g] = p; }
      const float t0 = v->xst[g], w0 = 0.5f - 0.5f * fcos(6.28318531f * minf(t0, 1.f)), w1 = 0.5f - 0.5f * fcos(6.28318531f * minf(t0 + n * dg, 1.f)), dw = (w1 - w0) / n;
      xRead(b, v->xsp[g], step, n); float w = w0; for (i32 i = 0; i < n; i++) { w += dw; aL[i] += soM[i] * w; aR[i] += soP[i] * w; } v->xsp[g] += step * n; v->xst[g] = t0 + n * dg; }
    const float k = b.sg * 0.62f; for (i32 i = 0; i < n; i++) { soM[i] = aL[i] * k; soP[i] = aR[i] * k; } return; }
  double& p = v->xsp[0]; if (v->xsv == 0.f) { p = b.srev ? b.sb - 1.0 : b.sa; v->xsv = 1.f; }   // once, or round and round, with a short fade at each end
  if (b.smode == 1 && (p >= b.sb || p < b.sa)) { zero(soM, n * 4); zero(soP, n * 4); return; }
  if (b.smode == 2) { while (p >= b.sb) p -= len; while (p < b.sa) p += len; }
  xRead(b, p, step, n); const float ed = 0.004f * b.S->sr; for (i32 i = 0; i < n; i++) { const double q = p + step * i; const float d = (float)minf((float)(q - b.sa), (float)(b.sb - q)), w = b.sg * clampf(d / ed, 0.f, 1.f); const float s = b.srev || q > b.sa + ed || b.sa > 1.0 ? w : b.sg; soM[i] *= s; soP[i] *= s; }
  p += step * n; }
// the sound kept for the drop: over everything else, like the hit
static NOINL void runXLate(SVoice* v, const FxB& b, i32 n) { zero(soM, n * 4); zero(soP, n * 4); if (!b.S || b.smode != 3) { v->xsd = 0; return; } double& p = v->xsp[0]; const double step = b.srev ? -b.sr : b.sr; if (p >= b.sb || p < b.sa) { v->xsd = 0; return; }
  xRead(b, p, step, n); const float ed = 0.004f * b.S->sr; for (i32 i = 0; i < n; i++) { const double q = p + step * i, left = b.srev ? q - b.sa : b.sb - q; const float s = b.sg * clampf((float)left / ed, 0.f, 1.f); soM[i] *= s; soP[i] *= s; } p += step * n; }

// what the noise is made of when it isn't plain white: into soM and soP
static NOINL void xNoise(SVoice* v, const FxB& b, i32 n) { u32 r = svRng;
  if (b.nk == 1) { const float pr = 1.f - 90.f / SR; for (i32 i = 0; i < n; i++) { const float a = frnd(&r), c = frnd(&r); soM[i] = fabsf_(a) > pr ? a * 5.f * c * c : 0.f; soP[i] = fabsf_(c) > pr ? c * 5.f * a * a : 0.f; } }   // crackle: a few sparks a second, each its own size
  else if (b.nk == 2) for (i32 i = 0; i < n; i++) { v->xnp += b.nd; if (v->xnp >= 1.f) { v->xnp -= 1.f; v->xns[0] = frnd(&r) > 0.f ? 0.36f : -0.36f; v->xns[1] = frnd(&r) > 0.f ? 0.36f : -0.36f; } soM[i] = v->xns[0]; soP[i] = v->xns[1]; }   // digital: one bit, clocked
  else { static const float MR[6] = { 205.3f, 304.4f, 369.6f, 522.7f, 540.f, 800.f }; u32 d[6]; for (i32 k = 0; k < 6; k++) d[k] = phU(minf(MR[k] * b.mf / SR, 0.45f));   // metal: six squares that never agree
    for (i32 i = 0; i < n; i++) { i32 a = 0, c = 0; for (i32 k = 0; k < 6; k++) { v->xmp[k] += d[k]; const i32 s = (v->xmp[k] >> 31) ? 1 : -1; if (k & 1) c += s; else a += s; } const float x = a * 0.13f, y = c * 0.13f; soM[i] = x + y; soP[i] = x - y; } }
  svRng = r; }
// the jet: a comb whose length follows the filter, a touch different on each side
static NOINL void xJet(SVoice* v, const FxB& b, i32 n) { if (v->xjd <= 0.f) { zero(v->cmb, sizeof(v->cmb)); v->xjd = b.jd; } const float fb = b.jt * 0.74f, wet = b.jt * 0.9f, nm = 1.f / (1.f + 0.45f * b.jt), dd = (b.jd - v->xjd) / n; float d = v->xjd; i32 w = v->cw;
  for (i32 i = 0; i < n; i++) { d += dd; float* io[2] = { soL, soR }; for (i32 c = 0; c < 2; c++) { float* q = v->cmb[c]; const float e = c ? d * 1.09f : d; const i32 k = (i32)e; const float f = e - k, a = q[(w - k) & (CMB - 1)], y = a + (q[(w - k - 1) & (CMB - 1)] - a) * f, x = io[c][i]; q[w] = x + y * fb; io[c][i] = (x + y * wet) * nm; } w = (w + 1) & (CMB - 1); }
  v->cw = w; v->xjd = b.jd; if (!(v->cmb[0][w] == v->cmb[0][w])) zero(v->cmb, sizeof(v->cmb)); }

// tone (its voices, a sub), the sound of yours, noise through its travelling band, the wobble filter, the jet, level, drive and grit
static NOINL void runFx(SVoice* v, const FxB& b, i32 i0, i32 n, i32 N) {
  if (b.tl > 0.0005f) { for (i32 u = 0; u < b.u; u++) { const u32 d = phU(b.inc * b.dm[u]); addOsc(b.w, b.t[u], v->xop[u], d, 0.3f, b.pl[u], b.pr[u], soL, soR, n, 1); v->xop[u] += d * (u32)n; }
    if (b.sub > 0.f) { const u32 d = phU(b.inc * 0.5f); addSin(v->xsub, d, b.sub, b.sub, soL, soR, n, 1); v->xsub += d * (u32)n; } if (b.tf) xBand(v->xtz, b, soL, soR, n); }
  if (b.S && b.smode != 3) { runXSmp(v, b, n); if (b.sf) xBand(v->xsz, b, soM, soP, n); for (i32 i = 0; i < n; i++) { soL[i] += soM[i] * 1.6666667f; soR[i] += soP[i] * 1.6666667f; } }
  if (b.nl > 0.0005f) { f2 nl = ld2(v->xnl), nh = ld2(v->xnh), z0 = { v->xbz[0][0], v->xbz[1][0] }, z1 = { v->xbz[0][1], v->xbz[1][1] }; const float a1 = 1.f / (1.f + b.bg * (b.bg + b.bk)), a2 = b.bg * a1, a3 = b.bg * a2; const f2 ma = { 1.f, (1.f - b.nw) * b.nc }, mb = { 0.f, b.nw * b.nc };
    const i32 own = b.nk > 0 && b.nk < 4; if (own) xNoise(v, b, n); u32 r = svRng;
    for (i32 i = 0; i < n; i++) { const float w0 = own ? soM[i] : frnd(&r), w1 = own ? soP[i] : frnd(&r); f2 x = w0 * ma + w1 * mb; nl += (x - nl) * b.nlp; nh += (nl - nh) * b.nhp; x = nl - nh;
      const f2 v3 = x - z1, v1 = a1 * z0 + a2 * v3, v2 = z1 + a2 * z0 + a3 * v3; z0 = 2.f * v1 - z0; z1 = 2.f * v2 - z1; const f2 y = (b.nf == 0 ? v1 * b.bk : b.nf == 1 ? v2 : x - b.bk * v1 - v2) * b.nl * 3.6f; soL[i] += y[0]; soR[i] += y[1]; }
    svRng = r; st2(v->xnl, nl); st2(v->xnh, nh); v->xbz[0][0] = z0[0]; v->xbz[1][0] = z0[1]; v->xbz[0][1] = z1[0]; v->xbz[1][1] = z1[1]; }
  if (b.mo == 2) { const float kq = 1.2f, g = b.wg, a1 = 1.f / (1.f + g * (g + kq)), a2 = g * a1, a3 = g * a2; f2 z0 = { v->xwz[0][0], v->xwz[1][0] }, z1 = { v->xwz[0][1], v->xwz[1][1] };
    for (i32 i = 0; i < n; i++) { const f2 v3 = (f2){ soL[i], soR[i] } - z1, v1 = a1 * z0 + a2 * v3, v2 = z1 + a2 * z0 + a3 * v3; z0 = 2.f * v1 - z0; z1 = 2.f * v2 - z1; soL[i] = v2[0]; soR[i] = v2[1]; } v->xwz[0][0] = z0[0]; v->xwz[1][0] = z0[1]; v->xwz[0][1] = z1[0]; v->xwz[1][1] = z1[1]; }
  if (b.jt > 0.0005f) xJet(v, b, n);
  if (b.spin) { const float a = 0.785398163f, l0 = fcos(a * (1.f + b.pn0)) * 1.41421356f, l1 = fcos(a * (1.f + b.pn1)) * 1.41421356f, r0 = fsin(a * (1.f + b.pn0)) * 1.41421356f, r1 = fsin(a * (1.f + b.pn1)) * 1.41421356f, k = 1.f / n; for (i32 i = 0; i < n; i++) { const float t = (i + 1) * k; soL[i] *= l0 + (l1 - l0) * t; soR[i] *= r0 + (r1 - r0) * t; } }
  const float dl = b.g1 - b.g0; const i32 drive = b.dg > 1.01f; const f4 G0 = f4s(b.g0), D = f4s(dl), N1 = f4s((float)N), K = f4s(b.dg * 0.5f), M = f4s(b.dn * 2.f);
  for (i32 i = 0; i < n; i += 4) { const float k = (float)(i0 + i); const f4 g = G0 + D * (f4){ k + 1.f, k + 2.f, k + 3.f, k + 4.f } / N1; f4 a = ld4(soL + i) * g, c = ld4(soR + i) * g; if (drive) { a = fsat(a * K) * M; c = fsat(c * K) * M; } st4(soL + i, a); st4(soR + i, c); }
  if (b.hold > 1 || b.q > 0.f) for (i32 i = 0; i < n; i++) { if (v->xhc++ % b.hold == 0) { v->xq[0] = b.q > 0 ? floorf_(soL[i] * b.q + .5f) / b.q : soL[i]; v->xq[1] = b.q > 0 ? floorf_(soR[i] * b.q + .5f) / b.q : soR[i]; } soL[i] = v->xq[0]; soR[i] = v->xq[1]; }
  { const f4 g = f4s(0.6f); for (i32 i = 0; i < n; i += 4) { st4(soL + i, ld4(soL + i) * g); st4(soR + i, ld4(soR + i) * g); } } }
// its hit, over everything else. Left in soM and soP
static NOINL void runHit(SVoice* v, i32 kind, float hf, float tau, float hc, i32 n) {
  zero(soM, n * 4); zero(soP, n * 4); if (!v->xhit) return; const i32 air = kind == 2 || kind == 5; auto fall = [](float u) { const float q = maxf(0.f, 1.f - u * u); return q * sqrtf_(q); }; const float wdh = air ? 0.9f : 0.4f, kq = kind == 1 ? 1.1f : 0.8f, a1 = 1.f / (1.f + hc * (hc + kq)), a2 = hc * a1, a3 = hc * a2, dec = tau * 6.9f;
  for (i32 i = 0; i < n; i++) { const float t = v->xht, e = kind == 5 ? (t < dec ? fexp((t / dec - 1.f) * 5.f) * minf(1.f, t * 40.f) : maxf(0.f, 1.f - (t - dec) * 400.f)) : kind == 3 ? minf(1.f, t * 400.f) * fall(t / (dec * 1.2f)) : fexp(-t / tau) * minf(1.f, t * (kind == 2 ? 300.f : 3000.f));
    if (kind == 0) { const float f = hf * (1.f + 3.f * fexp(-t * 33.f)); v->xhp += f / SR; v->xhp -= floorf_(v->xhp);   // boom: falls onto its note, a soft thump on top
      float* th = &v->xhz[0][0]; *th += (frnd(&svRng) - *th) * 0.03f; soM[i] = soP[i] = fsat(fsin(6.28318531f * v->xhp) * e * 1.4f) * 0.75f + *th * fexp(-t * 70.f) * 1.5f; }
    else if (kind == 3 || kind == 4) { const float f = kind == 3 ? hf * (0.45f + 3.55f * fexp(-t * 3.2f / dec)) : 60.f + hf * fexp(-t * 14.f / dec); v->xhp += f / SR; v->xhp -= floorf_(v->xhp);   // drop: a sub that falls all the way; zap: a sine thrown down from the top
      soM[i] = soP[i] = fsat(fsin(6.28318531f * v->xhp) * e * (kind == 3 ? 1.3f : 1.8f)) * (kind == 3 ? 0.8f : 0.6f); }
    else { const float n0 = frnd(&svRng), n1 = frnd(&svRng);   // crack, splash and swell: noise high-passed by Tone
      for (i32 c = 0; c < 2; c++) { float* z = v->xhz[c]; const float x = c ? n0 * (1.f - wdh) + n1 * wdh : n0, v3 = x - z[1], v1 = a1 * z[0] + a2 * v3, v2 = z[1] + a2 * z[0] + a3 * v3;
        z[0] = 2.f * v1 - z[0]; z[1] = 2.f * v2 - z[1]; float y = (x - kq * v1 - v2) * e * (air ? 0.55f : 0.8f); if (kind == 1 && t < 0.0004f) y += 0.35f;   // the crack starts with a click
        (c ? soP : soM)[i] = y; } }
    v->xht += 1.f / SR; } }
