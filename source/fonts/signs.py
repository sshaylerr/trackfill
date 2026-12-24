#!/usr/bin/env python3
"""Builds the sign faces from signs.txt: python3 fonts/signs.py (needs fontTools and brotli). assemble.py adds them under the same family names as the
faces they complete, each for its own characters only (unicode-range), so nothing else in the app has to know about them."""
import pathlib, re

here = pathlib.Path(__file__).resolve().parent
# face: units per em, one pixel, left bearing of column 0, room after the last column, ascent, descent (the numbers of the face it completes)
FACES = {'px': (1000, 80, 50, 50, 770, 171), 'cs': (900, 100, 0, 100, 900, 200), 'cl': (1200, 100, 0, 100, 1100, 300)}


def read(text):
    faces, cur, name = {}, None, None
    for ln in text.splitlines():
        if ln.startswith('@'): cur = faces.setdefault(ln[1:3], {}); continue
        if not ln.strip() or cur is None or (ln.startswith('#') and ' ' in ln): continue
        if not re.fullmatch(r'[#.]+', ln):
            ch, a, b = ln.split()
            if a in '=|-' and not a.isdigit():
                row, left, rows = cur[b]
                cur[ch] = (row, left, rows if a == '=' else [r[::-1] for r in rows] if a == '|' else rows[::-1]); name = None
            else: cur[ch] = (int(a), int(b), []); name = ch
        else: cur[name][2].append(ln)
    return faces


def outline(cells):
    """the edges around the filled cells, as closed corners only, clockwise"""
    nxt = {}
    for c, r in cells:
        for (dc, dr), a, b in (((0, 1), (c, r + 1), (c + 1, r + 1)), ((1, 0), (c + 1, r + 1), (c + 1, r)), ((0, -1), (c + 1, r), (c, r)), ((-1, 0), (c, r), (c, r + 1))):
            if (c + dc, r + dr) not in cells: nxt.setdefault(a, []).append(b)
    loops = []
    while nxt:
        a = min(nxt); loop, d = [a], None
        while True:
            outs = nxt[loop[-1]]; here_ = loop[-1]
            if len(outs) > 1 and d:   # two cells touch at this corner: keep to the right, round the same cell
                outs.sort(key=lambda b: (d[0] * (b[1] - here_[1]) - d[1] * (b[0] - here_[0])))
            b = outs.pop(0)
            if not outs: del nxt[here_]
            d = (b[0] - here_[0], b[1] - here_[1])
            if b == a: break
            loop.append(b)
        n = len(loop); loops.append([p for i, p in enumerate(loop) if (loop[i - 1][0] - p[0]) * (loop[(i + 1) % n][1] - p[1]) != (loop[i - 1][1] - p[1]) * (loop[(i + 1) % n][0] - p[0])])
    return loops


def build(face, signs):
    from fontTools.fontBuilder import FontBuilder
    from fontTools.pens.ttGlyphPen import TTGlyphPen
    upm, px, lsb, rsb, asc, desc = FACES[face]
    names = {ch: 'uni%04X' % ord(ch) for ch in signs}; fb = FontBuilder(upm, isTTF=True)
    fb.setupGlyphOrder(['.notdef'] + list(names.values())); fb.setupCharacterMap({ord(c): n for c, n in names.items()})
    glyphs, adv = {'.notdef': TTGlyphPen(None).glyph()}, {'.notdef': (upm // 2, 0)}
    for ch, (row, left, rows) in signs.items():
        w = max(map(len, rows)); assert all(len(r) == w for r in rows), ch
        cells = {(c, row + len(rows) - 1 - i) for i, r in enumerate(rows) for c, v in enumerate(r) if v == '#'}; pen = TTGlyphPen(None)
        for lp in outline(cells):
            pts = [(lsb + (left + c) * px, r * px) for c, r in lp]; pen.moveTo(pts[0]); [pen.lineTo(p) for p in pts[1:]]; pen.closePath()
        g = pen.glyph(); glyphs[names[ch]] = g; adv[names[ch]] = (lsb + (left + w) * px + rsb, min(lsb + (left + c) * px for c, _ in cells))
    fb.setupGlyf(glyphs); fb.setupHorizontalMetrics(adv); fb.setupHorizontalHeader(ascent=asc, descent=-desc)
    fb.setupNameTable({'familyName': 'TurboTrack signs ' + face, 'styleName': 'Regular'})
    fb.setupOS2(sTypoAscender=asc, sTypoDescender=-desc, sTypoLineGap=0, usWinAscent=asc, usWinDescent=desc); fb.setupPost(keepGlyphNames=False)
    f = here / f'signs-{face}.woff2'; fb.font.flavor = 'woff2'; fb.font['head'].created = fb.font['head'].modified = 3849206400; fb.save(f); return f


if __name__ == '__main__':
    for face, signs in read((here / 'signs.txt').read_text()).items():
        f = build(face, signs); print(f.name, len(signs), 'signs', f.stat().st_size, 'bytes', ','.join('U+%X' % ord(c) for c in sorted(signs)))
