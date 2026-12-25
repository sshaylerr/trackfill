"""css/art.txt (the two systems' small pixel drawings, one character a pixel) → css/os-art.css: each an SVG of plain squares in a
CSS variable, --a-<name>. Run after changing art.txt:  python3 css/art.py"""
import pathlib
here = pathlib.Path(__file__).parent
WIN = dict(h='#FFFFFF', l='#DFDFDF', f='#C0C0C0', s='#808080', k='#000000', w='#FFFFFF', t='#000000', g='#808080')
DARK = dict(h='#6A6A6A', l='#4E4E4E', f='#3A3A3A', s='#222222', k='#000000', w='#1A1A1A', t='#E6E6E6', g='#808080')
ICO = dict(k='#000000', w='#FFFFFF', g='#C0C0C0', s='#808080', d='#404040', n='#000080', b='#1C3FD0', t='#008080', c='#00C0C0', r='#E02020', m='#800000', y='#FFE040', o='#E88000', e='#00A000', p='#A000A0')

# the d-pad panel's plastics, one set for each finish (Desktop light, dark, Classic light, dark): '' a key, m a modifier (Fine, Shift and the small ones), o OK, p a pad (the same faces as the pads on their page)
def key(f, h, s, w, x, k='#000000'): return dict(f=f, h=h, s=s, w=w, x=x, k=k)
KEYS = {'': [key('#DCDCDC', '#FFFFFF', '#B0B0B0', '#8C8C8C', '#6C6C6C'), key('#525252', '#828282', '#3C3C3C', '#2A2A2A', '#1C1C1C'), key('#EEEEEE', '#FFFFFF', '#BBBBBB', '#999999', '#777777'), key('#5A5A5A', '#8C8C8C', '#424242', '#2E2E2E', '#1E1E1E')],
        'm': [key('#A8A8A8', '#D8D8D8', '#808080', '#646464', '#4C4C4C'), key('#333333', '#5E5E5E', '#242424', '#1A1A1A', '#101010'), key('#BBBBBB', '#E4E4E4', '#8E8E8E', '#707070', '#555555'), key('#383838', '#646464', '#282828', '#1C1C1C', '#121212')],
        'p': [key('#C6C6C6', '#FFFFFF', '#8E8E8E', '#6E6E6E', '#545454'), key('#424242', '#707070', '#2C2C2C', '#202020', '#161616'), key('#D2D2D2', '#FFFFFF', '#9C9C9C', '#7C7C7C', '#5C5C5C'), key('#4C4C4C', '#7C7C7C', '#343434', '#262626', '#1A1A1A')],
        'o': [key('#1C3FA8', '#6F8FE8', '#102878', '#0A1A54', '#061038'), key('#2A4FB0', '#7C9CF0', '#1A3580', '#10235A', '#0A173C'), key('#6666CC', '#B4B4FF', '#4848A0', '#333377', '#222255'), key('#5A5AB8', '#A4A4F4', '#3E3E8C', '#2A2A66', '#1C1C46')]}
SLOT = [dict(a='#808080', b='#FFFFFF', k='#000000'), dict(a='#1E1E1E', b='#626262', k='#000000'), dict(a='#888888', b='#FFFFFF', k='#000000'), dict(a='#1E1E1E', b='#6A6A6A', k='#000000')]

# Classic's greys after dark: raised plates and wells (UP) keep their light from the top left; what is pressed or picked (DOWN) goes light, as it goes dark by day
UP = [(0, 0), (0x22, 6), (0x44, 0x10), (0x77, 0x20), (0xAA, 0x34), (0xCC, 0x4A), (0xDD, 0x54), (0xEE, 0x60), (0xFF, 0x72)]
DOWN = [(0, 0), (0x22, 0), (0x44, 0x70), (0x77, 0xA8), (0x88, 0xBC), (0xBB, 0xDA), (0xFF, 0xF0)]
BOX = {'#FFFFFF': '#565656', '#DDDDDD': '#2C2C2C', '#777777': '#1A1A1A', '#AAAAAA': '#242424', '#555555': '#101010', '#888888': '#1A1A1A'}
PAGE = {'#EEEEEE': '#333333', '#DDDDDD': '#2A2A2A'}   # a tab in front is part of the page under it, and the ones behind are darker than it, as by day
BACK = {'#CCCCCC': '#252525', '#DDDDDD': '#3E3E3E', '#BBBBBB': '#2E2E2E', '#888888': '#181818', '#AAAAAA': '#1C1C1C', '#999999': '#161616'}
LIT = {'0': '#0B0B0B', '1': '#141414', '2': '#202020', '3': '#3A3A3A', '4': '#2E2E2E', '5': '#5A5A5A', '6': '#727272', '7': '#4E4E4E'}   # the edge of a lit pad: a raised one's greys, lit from below
def ramp(c, pts):
    if c[1:3] != c[3:5] or c[3:5] != c[5:7]: return c   # colours stay
    v = int(c[1:3], 16); k = next(i for i in range(1, len(pts)) if v <= pts[i][0]); (a, x), (b, y) = pts[k - 1], pts[k]
    return '#%02X%02X%02X' % ((round(x + (y - x) * (v - a) / (b - a)),) * 3)
def night(name, cols):   # a Classic drawing's colours after dark
    out = {}
    for c in cols:
        k, v = c[0], c[1:]
        if k == 'T': out[k] = '#F2F2F2'
        elif name.startswith(('m-check', 'm-chks')): out[k] = BOX.get(v, v)
        elif name in ('m-tab-on', 'm-south-on'): out[k] = PAGE.get(v) or ramp(v, UP)
        elif name in ('m-tab', 'm-south'): out[k] = BACK.get(v) or ramp(v, UP)
        elif name in ('m-btn-dn', 'm-bev-dn', 'm-radio-dn', 'm-close-dn', 'm-zoom-dn', 'm-shade-dn'): out[k] = ramp(v, DOWN)
        elif name == 'm-bev-lit': out[k] = LIT[k]
        elif name == 'm-hot-dn': out[k] = ramp(v, DOWN if k in '689a' else UP)
        elif name == 'm-btn-off': out[k] = {'#888888': '#222222', '#DDDDDD': '#3C3C3C'}[v]   # nothing to press: it sinks towards the window, as it does by day
        elif name == 'm-track': out[k] = {'0': '#202020', '1': '#000000', '2': '#5E5E5E'}[k]
        elif name in ('m-pole', 'm-warn'): out[k] = v
        else: out[k] = ramp(v, UP)
    return out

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
light, dark, mac, macdk = [], [], [], []
for name, (cols, g) in art.items():
    if cols[0] == '@win': light.append('--a-%s:%s' % (name, svg(g, WIN))); dark.append('--a-%s:%s' % (name, svg(g, DARK)))
    elif cols[0] == '@mark': light.append('--a-%s:%s' % (name, svg(g, {'t': '#000000'})))
    elif cols[0] == '@key':
        for t, sets in KEYS.items():
            for to, c in zip((light, dark, mac, macdk), sets): to.append('--a-%s%s:%s' % (name, t, svg(g, c)))
    elif cols[0] == '@key1':
        for to, c in zip((light, dark, mac, macdk), SLOT): to.append('--a-%s:%s' % (name, svg(g, c)))
    elif cols[0] == '@ico': light.append('--a-%s:%s' % (name, svg(g, ICO)))
    else:
        day = '--a-%s:%s' % (name, svg(g, {c[0]: c[1:] for c in cols})); dk = '--a-%s:%s' % (name, svg(g, night(name, cols))); mac.append(day)
        if dk != day: macdk.append(dk)
macdk.append('--a-mtick:%s' % svg(art['mtick'][1], {'t': '#F2F2F2'}))   # the one mark that is drawn as it is, not used as a stencil
out = '/* made by css/art.py from css/art.txt */\n:root{%s}\nhtml[data-dk]{%s}\nhtml[data-mac]{%s}\nhtml[data-mac][data-dk]{%s}\n' % (';'.join(light), ';'.join(dark), ';'.join(mac), ';'.join(macdk))
(here / 'os-art.css').write_text(out); print('css/os-art.css', len(out) // 1024, 'KB,', len(art), 'drawings')
