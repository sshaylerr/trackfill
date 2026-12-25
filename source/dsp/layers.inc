// Instruments read from a sound bank: every zone a key and a velocity call for plays at once (up to NIL of them), each with its own side, tuning,
// level shape and low-pass. The shapes are worked out from the time since the note began: a straight rise, a hold, then a fall of so many dB a second.

EX void tf_syn_insx(i32 pad, i32 on) { Patch* P = patch(pad); if (!P) return; if (on && !P->izx) { P->izx = (ZoneX*)tf_malloc(NZONE * sizeof(ZoneX)); if (P->izx) zero(P->izx, NZONE * sizeof(ZoneX)); } P->ilon = on && P->izx ? on : 0; }
EX void tf_syn_zonex(i32 pad, i32 k, float pl, float pr, float tn, float scl, float dl, float at, float ho, float de, float su, i32 lm, float so) { Patch* P = patch(pad); if (!P || !P->izx || k < 0 || k >= NZONE) return; ZoneX* x = &P->izx[k];
  x->pl = sane(pl, 0.f, 2.f, 1.f); x->pr = sane(pr, 0.f, 2.f, 1.f); x->tn = sane(tn, -120.f, 120.f, 0.f); x->scl = sane(scl, -12.f, 12.f, 1.f); x->dl = sane(dl, 0.f, 20.f, 0.f); x->at = sane(at, 0.0005f, 60.f, 0.001f); x->ho = sane(ho, 0.f, 60.f, 0.f); x->de = sane(de, 0.001f, 200.f, 1.f); x->su = sane(su, 0.f, 1.f, 1.f); x->lm = lm; x->nm = 0; x->so = sane(so, 0.f, 1e8f, 0.f); }
EX void tf_syn_zonef(i32 pad, i32 k, float fc, float q, float mf, float mp, float dl, float at, float ho, float de, float su) { Patch* P = patch(pad); if (!P || !P->izx || k < 0 || k >= NZONE) return; ZoneX* x = &P->izx[k];
  x->fc = sane(fc, 20.f, 20000.f, 20000.f); x->q = sane(q, 0.3f, 100.f, 0.7071f); x->mf = sane(mf, -12000.f, 12000.f, 0.f); x->mp = sane(mp, -12000.f, 12000.f, 0.f); x->mdl = sane(dl, 0.f, 20.f, 0.f); x->mat = sane(at, 0.0005f, 60.f, 0.001f); x->mho = sane(ho, 0.f, 60.f, 0.f); x->mde = sane(de, 0.001f, 200.f, 1.f); x->msu = sane(su, 0.f, 1.f, 1.f); }

EX void tf_syn_zonem(i32 pad, i32 k, i32 d, i32 a, i32 b, float amt) { Patch* P = patch(pad); if (!P || !P->izx || k < 0 || k >= NZONE) return; ZoneX* x = &P->izx[k]; if (x->nm < NZM) { x->m[x->nm].d = d; x->m[x->nm].a = a; x->m[x->nm].b = b; x->m[x->nm].k = sane(amt, -24000.f, 24000.f, 0.f); x->nm++; } }
// a rule's source: 1 velocity, 2 key (else always full); +4 falling, +8 both ways, then its bend: 0 straight, 16 slow first, 32 fast first, 48 a switch
static float laySrc(i32 c, float vel, float key) { if (!(c & 3)) return 1.f; float x = clampf((c & 3) == 1 ? vel : key, 0.f, 1.f); if (c & 4) x = 1.f - x; const i32 t = c >> 4 & 3; auto conc = [](float y) { return y >= 0.9999f ? 1.f : minf(1.f, -0.18094f * flog(1.f - y)); };   // 40/96 of a decade
  if (!(c & 8)) return t == 0 ? x : t == 1 ? conc(x) : t == 2 ? 1.f - conc(1.f - x) : x >= 0.5f ? 1.f : 0.f;
  const float y = x * 2.f - 1.f, m = fabsf_(y), s = y < 0.f ? -1.f : 1.f; return t == 0 ? y : t == 1 ? s * conc(m) : t == 2 ? s * (1.f - conc(1.f - m)) : s; }

static float layLevel(const ZoneX* X, float t) { t -= X->dl; if (t < 0.f) return 0.f; if (t < X->at) return t / X->at; t -= X->at + X->ho; if (t <= 0.f) return 1.f; const float g = fexp(-11.0524f * t / X->de); return g > X->su ? g : X->su; }   // 96 dB down in the time given
static float layShape(const ZoneX* X, float t) { t -= X->mdl; if (t < 0.f) return 0.f; if (t < X->mat) return t / X->mat; t -= X->mat + X->mho; if (t <= 0.f) return 1.f; const float g = 1.f - t / X->mde; return g > X->msu ? g : X->msu; }

static void layRules(ZoneX* x, float& gain, float vel, float key) { for (i32 j = 0; j < x->nm; j++) { const float a = x->m[j].k * laySrc(x->m[j].a, vel, key) * laySrc(x->m[j].b, vel, key), t = fexp(clampf(a, -14400.f, 14400.f) * 5.7762265e-4f);
    switch (x->m[j].d) { case 0: x->so += a; break; case 8: x->fc = clampf(x->fc * t, 20.f, 20000.f); break; case 9: x->q = clampf(x->q * fexp(a * 0.0115129f), 0.5f, 100.f); break; case 48: gain *= fexp(clampf(-a, -1440.f, 480.f) * 0.0115129f); break; case 11: x->mf += a; break; case 7: x->mp += a; break;
      case 34: x->at = clampf(x->at * t, 0.0005f, 60.f); break; case 35: x->ho *= t; break; case 36: x->de = clampf(x->de * t, 0.001f, 200.f); break; case 37: x->su *= fexp(clampf(-a, -1440.f, 480.f) * 0.0115129f); break; case 26: x->mat = clampf(x->mat * t, 0.0005f, 60.f); break; case 27: x->mho *= t; break; case 28: x->mde = clampf(x->mde * t, 0.001f, 200.f); break;
      case 51: x->tn += a; break; case 52: x->tn += a * 0.01f; break; } } }
static void layStart(Patch* P, SVoice* v, const Samp* S, float semi) {   // the zones this note wakes
  const float vv = v->vel; v->iln = 0; v->ilt = 0.f;
  for (i32 k = 0; k < P->inz && v->iln < NIL; k++) { const Zone* z = &P->iz[k]; if (semi < z->lo - 0.5f || semi >= z->hi + 0.5f || vv < z->vlo || vv >= z->vhi || z->en <= z->st + 1) continue;
    ILay* L = &v->il[v->iln++]; if (P->izx) { L->x = P->izx[k]; layRules(&L->x, L->k = 1.f, vv, (semi + 48.f) / 127.f); } const float off = P->p[SP_IST] * minf(0.5f * S->sr, (float)(z->en - z->st) * 0.5f); const float so = P->izx ? clampf(L->x.so, 0.f, (float)(z->en - z->st) - 2.f) : 0.f; L->z = k; L->p = z->st + maxf(so, 0.f) + off; L->wr = 0; L->done = 0; L->s1 = L->s2 = 0.f; L->g = -1.f; } }

static void layTune(const ZoneX* X, float t, float& g, float& k) { const float fc = X->fc * fexp(X->mf * layShape(X, t) * 5.7762265e-4f); g = ftan(3.14159265f * clampf(fc, 20.f, 0.45f * SR) / SR); k = 1.f / X->q; }
// key: where on the keyboard; mod: bends and pitch moves on top; w: Width (one zone: read twice, a little apart; several: the sides pushed out); lp: how much velocity darkens it; own: the pad's envelope alone shapes the level
static NOINL void runLayers(SVoice* v, const Patch* P, const Samp* S, float key, float mod, float w, float lp, i32 loopOn, i32 own, i32 n) {
  static float y[SBUF]; const i32 held = v->st[0] < 3, twin = v->iln == 1 && w > 0.001f; const float t0 = v->ilt, t1 = t0 + (float)n / SR, rn = 1.f / (float)n; v->ilt = t1; i32 live = 0;
  if (twin && !v->il[1].z) { v->il[1] = v->il[0]; v->il[1].z = -1 - v->il[0].z; }   // the second read starts where the first one is
  for (i32 q = 0; q < (twin ? 2 : v->iln); q++) { ILay* L = &v->il[q]; if (L->done) continue; const i32 zi = q && twin ? v->il[0].z : L->z; if (zi < 0 || zi >= P->inz) continue; const Zone* Z = &P->iz[zi]; const ZoneX* X = &L->x;
    const float det = twin ? (q ? 1.f : -1.f) * w * 0.12f : 0.f, semis = (key - Z->root) * X->scl + X->tn + mod + det + (X->mp != 0.f ? X->mp * 0.01f * layShape(X, t0) : 0.f);
    const double d = (double)(fexp(clampf(semis, -96.f, 84.f) * 0.0577622650f) * S->sr / SR); const i32 loop = loopOn && Z->le > Z->ls + 1 && (X->lm == 1 || (X->lm == 3 && held)); RdZone z = { (i32)Z->st, (i32)Z->en, (i32)Z->ls, (i32)Z->le, 0 }; i32 m = n;
    if (!loop) { const double left = ((double)Z->en - 1.0 - L->p) / d; if (left < (double)m) { m = left > 0.0 ? (i32)left : 0; L->done = 1; } } else z.wrap = L->wr ? 2 : 1;
    if (m > 0) readRun(&rdB[rdBand(d)], S, L->p, d, m, y, 0, 0, &z); for (i32 i = m; i < n; i++) y[i] = 0.f; L->p += d * m; if (loop) { const double len = (double)(Z->le - Z->ls); while (L->p >= Z->le) { L->p -= len; L->wr = 1; } }
    if (X->fc < 19000.f || X->mf != 0.f) { float g, k, g1, k1; layTune(X, t0, g, k); if (X->mf != 0.f) layTune(X, t1, g1, k1); else g1 = g; const float dg = (g1 - g) * rn; float a = L->s1, b = L->s2;
      for (i32 i = 0; i < n; i++) { g += dg; const float a1 = 1.f / (1.f + g * (g + k)), a2 = g * a1, x3 = y[i] - b, v1 = a1 * a + a2 * x3, v2 = b + a2 * a + g * a2 * x3; a = 2.f * v1 - a; b = 2.f * v2 - b; y[i] = v2; } L->s1 = a + 1e-18f; L->s2 = b; }
    const float e0 = own ? 1.f : L->g < 0.f ? layLevel(X, t0) : L->g, e1 = own ? 1.f : layLevel(X, t1); L->g = e1; if (e1 < 1e-5f && t1 > X->dl + X->at) { L->done = 1; }
    const float zg = Z->g * L->k, gl = zg * (twin ? (q ? 0.f : 1.f) : X->pl), gr = zg * (twin ? (q ? 1.f : 0.f) : X->pr); const f4 st = { 0.f, 1.f, 2.f, 3.f }; f4 e = f4s(e0) + st * f4s((e1 - e0) * rn); const f4 de = f4s((e1 - e0) * rn * 4.f), a = f4s(gl), b = f4s(gr);
    for (i32 i = 0; i < n; i += 4) { const f4 x = ld4(y + i) * e; st4(soL + i, ld4(soL + i) + x * a); st4(soR + i, ld4(soR + i) + x * b); e += de; }
    if (!L->done) live = 1; }
  if (!live) v->idone = 1;
  const float ws = twin ? 0.f : w; f2 zz = ld2(v->ilp); for (i32 i = 0; i < n; i++) { const float m = (soL[i] + soR[i]) * 0.5f, s = (soL[i] - soR[i]) * 0.5f * (1.f + ws); zz += ((f2){ m + s, m - s } - zz) * lp; soL[i] = zz[0]; soR[i] = zz[1]; } st2(v->ilp, zz);
}
