"""Home-screen icons in the app's pixel look (2026-12-21): a flat charcoal body and a 3x3 grid of square pads drawn on a 32-pixel grid,
each pad with a one-pixel bevel (light top and left, dark bottom and right), the first pad of the bank lit amber. Scaled up without smoothing."""
import sys
from PIL import Image, ImageDraw
BG, PAD, HI, LO, LIT, LITHI, LITLO = (0x1B, 0x1B, 0x19), (0x2E, 0x2E, 0x2B), (0x48, 0x47, 0x43), (0x0E, 0x0E, 0x0D), (0xF2, 0xB3, 0x3D), (0xFF, 0xD9, 0x8A), (0xA8, 0x74, 0x1C)
def icon(n, path):
    G = 32; im = Image.new('RGB', (G, G), BG); d = ImageDraw.Draw(im)
    cell, gap = 5, 2; x0 = (G - (3 * cell + 2 * gap)) // 2
    for r in range(3):
        for c in range(3):
            x = x0 + c * (cell + gap); y = x0 + r * (cell + gap); lit = (r, c) == (2, 0)
            d.rectangle([x, y, x + cell - 1, y + cell - 1], fill=LIT if lit else PAD)
            d.line([x, y, x + cell - 1, y], fill=LITHI if lit else HI); d.line([x, y, x, y + cell - 1], fill=LITHI if lit else HI)
            d.line([x, y + cell - 1, x + cell - 1, y + cell - 1], fill=LITLO if lit else LO); d.line([x + cell - 1, y, x + cell - 1, y + cell - 1], fill=LITLO if lit else LO)
    big = im.resize((G * 16, G * 16), Image.NEAREST)
    big.resize((n, n), Image.NEAREST if (G * 16) % n == 0 else Image.BOX).save(path)
for n in (180, 192, 512): icon(n, f'{sys.argv[1]}/icon-{n}.png')
