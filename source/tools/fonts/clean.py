"""Re-save a pixel font with only what every browser needs: the mapped glyphs' plain outlines and the standard tables.
Usage: python3 tools/fonts/clean.py in.woff2 out.woff2 "Family name"
The Classic finish's faces came with a colour table (grey edge pixels, COLR version 1) and unusual header fields, which some phones' font code
doesn't accept. This keeps the outlines, widths and line metrics as they are and writes everything else fresh."""
import sys, time
from fontTools.fontBuilder import FontBuilder
from fontTools.pens.recordingPen import DecomposingRecordingPen
from fontTools.pens.ttGlyphPen import TTGlyphPen
from fontTools.ttLib import TTFont

src, dst, family = sys.argv[1:4]
f = TTFont(src); cmap = f.getBestCmap(); gs = f.getGlyphSet(); order = ['.notdef'] + sorted(set(cmap.values()), key=lambda n: min(c for c, g in cmap.items() if g == n))
glyphs, metrics = {}, {}
for n in order:
    pen = TTGlyphPen(None); rec = DecomposingRecordingPen(gs); gs[n].draw(rec); rec.replay(pen); glyphs[n] = pen.glyph(); metrics[n] = [f['hmtx'][n][0], 0]
# characters drawn again: the small face's own per cent sign joins its two rings with a bar, which next to a digit reads as another digit
REDRAW = {('clio-text-84-9', '%'): (100, 8, ['.#...#.', '#.#..#.', '#.#.#..', '.#.#.#.', '..#.#.#', '.#..#.#', '.#...#.']),
          ('clio-sans-97', '%'): (100, 12, ['.###....#..', '##.##..##..', '##.##.##...', '.###..#....', '.....##....', '....##.###.', '...##.##.##', '..##..##.##', '..#....###.'])}   # (the heading face lost its slash)
for (face, ch), (u, adv, rows) in REDRAW.items():
    if face in src and ord(ch) in cmap:
        pen = TTGlyphPen(None)
        for r, row in enumerate(rows):
            y = (len(rows) - r) * u; x = 0
            while x < len(row):
                if row[x] != '#': x += 1; continue
                e = x
                while e < len(row) and row[e] == '#': e += 1
                pen.moveTo((x * u, y - u)); pen.lineTo((x * u, y)); pen.lineTo((e * u, y)); pen.lineTo((e * u, y - u)); pen.closePath(); x = e
        glyphs[cmap[ord(ch)]] = pen.glyph(); metrics[cmap[ord(ch)]] = [adv * u, 0]
fb = FontBuilder(f['head'].unitsPerEm, isTTF=True)
fb.setupGlyphOrder(order); fb.setupCharacterMap(cmap); fb.setupGlyf(glyphs)
for n in order: metrics[n][1] = getattr(fb.font['glyf'][n], 'xMin', 0) or 0
fb.setupHorizontalMetrics({n: tuple(m) for n, m in metrics.items()})
h, o = f['hhea'], f['OS/2']
fb.setupHorizontalHeader(ascent=h.ascent, descent=h.descent, lineGap=h.lineGap)
ps = family.replace(' ', '')
lic = next((n.toUnicode() for n in f['name'].names if n.nameID == 13), '')
fb.setupNameTable({'copyright': next((n.toUnicode() for n in f['name'].names if n.nameID == 0), ''), 'familyName': family, 'styleName': 'Regular', 'uniqueFontIdentifier': '1.001;%s-Regular' % ps, 'fullName': family + ' Regular', 'version': 'Version 1.001', 'psName': ps + '-Regular', 'licenseDescription': lic}, mac=False)
fb.setupOS2(version=4, sTypoAscender=o.sTypoAscender, sTypoDescender=o.sTypoDescender, sTypoLineGap=o.sTypoLineGap, usWinAscent=o.usWinAscent, usWinDescent=o.usWinDescent, fsType=0, achVendID='NONE', usWeightClass=400, usWidthClass=5, fsSelection=0b11000000,
            sxHeight=getattr(o, 'sxHeight', 0), sCapHeight=getattr(o, 'sCapHeight', 0), ulCodePageRange1=1)
fb.setupPost(keepGlyphNames=False)
hd = fb.font['head']; hd.flags = 0b1011; hd.lowestRecPPEM = 6; hd.fontRevision = 1.001
from fontTools.misc.timeTools import epoch_diff
hd.created = hd.modified = 1766534400 - epoch_diff   # seconds since 1904: a plain recent date
fb.font.recalcTimestamp = False
fb.font.flavor = 'woff2'; fb.save(dst)
print(dst, len(order), 'glyphs', len(open(dst, 'rb').read()), 'bytes')
