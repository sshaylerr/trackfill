"""css/art.txt (the two systems' small pixel drawings, one character a pixel) → css/os-art.css: each an SVG of plain squares in a
CSS variable, --a-<name>. Run after changing art.txt:  python3 css/art.py"""
import pathlib
here = pathlib.Path(__file__).parent
WIN = dict(h='#FFFFFF', l='#DFDFDF', f='#C0C0C0', s='#808080', k='#000000', w='#FFFFFF', t='#000000', g='#808080')
DARK = dict(h='#6A6A6A', l='#4E4E4E', f='#3A3A3A', s='#222222', k='#000000', w='#1A1A1A', t='#E6E6E6', g='#808080')
ICO = dict(k='#000000', w='#FFFFFF', g='#C0C0C0', s='#808080', d='#404040', n='#000080', b='#1C3FD0', t='#008080', c='#00C0C0', r='#E02020', m='#800000', y='#FFE040', o='#E88000', e='#00A000', p='#A000A0')

def svg(g, pal):   # squares of one colour joined into few rectangles, one path a colour
    H, W = len(g), max(map(len, g)); g = [r.ljust(W, '_') for r in g]; done = set(); by = {}
    for y in range(H):
        for x in range(W):
            c = g[y][x]
            if c == '_' or (x, y) in done: continue
            x1 = x
            while x1 < W and g[y][x1] == c and (x1, y) not in done: x1 += 1
            y1 = y + 1
            while y1 < H and all(g[y1][k] == c and (k, y1) not in done for k in range(x, x1)): y1 += 1
            done |= {(k, j) for j in range(y, y1) for k in range(x, x1)}
            by.setdefault(pal[c], []).append('M%d %dh%dv%dh-%dz' % (x, y, x1 - x, y1 - y, x1 - x))
    p = ''.join("<path fill='%s' d='%s'/>" % (c.replace('#', '%23'), ''.join(d)) for c, d in by.items())
    return "url(\"data:image/svg+xml,<svg xmlns='http://www.w3.org/2000/svg' width='%d' height='%d' shape-rendering='crispEdges'>%s</svg>\")" % (W, H, p)

art, name = {}, None
for line in (here / 'art.txt').read_text().split('\n'):
    if line.startswith('= '): name, *cols = line[2:].split(); assert name not in art, name; art[name] = (cols, [])
    elif line.strip() and not line.startswith('#') and name: art[name][1].append(line.strip())
light, dark, mac = [], [], []
for name, (cols, g) in art.items():
    if cols[0] == '@win': light.append('--a-%s:%s' % (name, svg(g, WIN))); dark.append('--a-%s:%s' % (name, svg(g, DARK)))
    elif cols[0] == '@mark': light.append('--a-%s:%s' % (name, svg(g, {'t': '#000000'})))
    elif cols[0] == '@ico': light.append('--a-%s:%s' % (name, svg(g, ICO)))
    else: mac.append('--a-%s:%s' % (name, svg(g, {c[0]: c[1:] for c in cols})))
out = '/* made by css/art.py from css/art.txt */\n:root{%s}\nhtml[data-dk]{%s}\nhtml[data-mac]{%s}\n' % (';'.join(light), ';'.join(dark), ';'.join(mac))
(here / 'os-art.css').write_text(out); print('css/os-art.css', len(out) // 1024, 'KB,', len(art), 'drawings')
