"""Assemble dist/trackfill.html: inline the model, the engine host (twice: page + worklet) and the WASM binary."""
import base64, importlib.util, json, pathlib, sys, zlib; sys.dont_write_bytecode = True
root = pathlib.Path(__file__).parent
app = (root / 'app.html').read_text()
model = (root / 'js/model.js').read_text() + '\n' + (root / 'js/harmony.js').read_text().replace("'use strict';", '', 1) + '\n' + (root / 'js/synthpresets.js').read_text().replace("'use strict';", '', 1) + '\n' + (root / 'js/instdata.js').read_text() + '\n' + (root / 'js/instruments.js').read_text().replace("'use strict';", '', 1) + '\n' + (root / 'js/wavetables.js').read_text().replace("'use strict';", '', 1) + '\n' + (root / 'js/drumvoice.js').read_text().replace("'use strict';", '', 1) + '\n' + (root / 'js/drumpresets.js').read_text() + '\n' + (root / 'js/drums.js').read_text().replace("'use strict';", '', 1) + '\n' + (root / 'js/stretch.js').read_text().replace("'use strict';", '', 1)
host = (root / 'js/host.js').read_text()
controls = (root / 'ui/controls.js').read_text()
views = 'const TF_DRUMFIT_SRC = ' + json.dumps((root / 'js/drumvoice.js').read_text() + '\n' + (root / 'js/drumfit.js').read_text().replace("'use strict';", '', 1)) + ';   // Make from a sample: the drum voice and its fitter, run in a worker\n' + 'const lamejs = (() => {   // MP3 encoder: lamejs (LGPL-3.0, js/vendor/LAME-LICENSE.txt), kept whole in its own scope\n' + (root / 'js/vendor/lame.min.js').read_text() + '\nreturn lamejs; })();\n' + 'const SignalsmithStretch = (() => { const module = undefined, exports = undefined, define = undefined;\n' + (root / 'js/vendor/signalsmith-stretch.js').read_text() + '\nreturn SignalsmithStretch; })();\n' + (root / 'ui/views.js').read_text() + '\n' + (root / 'ui/chop.js').read_text() + '\n' + (root / 'ui/kits.js').read_text() + '\n' + (root / 'ui/pfx.js').read_text() + '\n' + (root / 'ui/scope.js').read_text() + '\n' + (root / 'ui/fxvis.js').read_text() + '\n' + (root / 'ui/fxdrag.js').read_text() + '\n' + (root / 'ui/devices.js').read_text() + '\n' + (root / 'ui/keys.js').read_text() + '\n' + (root / 'ui/edit.js').read_text() + '\n' + (root / 'ui/skins.js').read_text() + '\n' + (root / 'ui/fmap.js').read_text() + '\n' + (root / 'ui/console.js').read_text() + '\n' + (root / 'ui/synth.js').read_text() + '\n' + (root / 'ui/drums.js').read_text() + '\n' + (root / 'ui/stretch.js').read_text() + '\n' + (root / 'ui/midi.js').read_text() + '\n' + (root / 'ui/backup.js').read_text() + '\n' + (root / 'ui/os.js').read_text() + '\n' + (root / 'ui/dpad.js').read_text() + '\n' + (root / 'ui/audio.js').read_text() + '\n' + (root / 'ui/browser.js').read_text() + '\n' + (root / 'ui/panel.js').read_text() + '\n' + (root / 'ui/inst.js').read_text() + '\n' + (root / 'ui/sndpg.js').read_text() + '\n' + (root / 'js/sbwaves.js').read_text() + '\n' + (root / 'ui/sounds.js').read_text()
wasm = base64.b64encode((root / 'build/engine.wasm').read_bytes()).decode()
_z = zlib.compressobj(9, zlib.DEFLATED, -15); wasm_simd = base64.b64encode(_z.compress((root / 'build/engine-simd.wasm').read_bytes()) + _z.flush()).decode()   # packed: whatever can run it can unpack it
# the UI fonts (Nunito, the rounded default, fonts/OFL-nunito.txt; Barlow Semi Condensed, the narrow choice, fonts/OFL-barlow.txt; both SIL OFL 1.1) are built in, so the app asks no other site for anything.
# Both are told to sit in a line the way the app's line heights were set (ascent 95%, descent 25%), so switching never moves anything.
face = lambda fam, file: ''.join("@font-face{font-family:'%s';font-style:normal;font-display:swap;ascent-override:95%%;descent-override:25%%;line-gap-override:0%%;font-weight:%d;src:url(data:font/woff2;base64,%s) format('woff2')}\n" % (fam, w, base64.b64encode((root / ('fonts/%s-latin-%d-normal.woff2' % (file, w))).read_bytes()).decode()) for w in (300, 400, 500, 600, 700))
fonts = face('Nunito', 'nunito') + face('Barlow Semi Condensed', 'barlow-semi-condensed')
# the instrument's one typeface (fonts/OFL-instrument-sans.txt, SIL OFL 1.1): a variable font, weights 400-700 and widths 75-100% in one file
fonts += "@font-face{font-family:'Instrument Sans';font-style:normal;font-display:swap;ascent-override:95%%;descent-override:25%%;line-gap-override:0%%;font-weight:400 700;font-stretch:75%% 100%%;src:url(data:font/woff2;base64,%s) format('woff2')}\n" % base64.b64encode((root / 'fonts/instrument-sans-latin-var.woff2').read_bytes()).decode()
# the pixel faces (fonts/OFL-vt323.txt, fonts/OFL-silkscreen.txt, fonts/OFL-dotgothic16.txt, SIL OFL 1.1): one weight each, no smoothing wanted
fonts += ''.join("@font-face{font-family:'%s';font-style:normal;font-display:block;font-weight:400;src:url(data:font/woff2;base64,%s) format('woff2')}\n" % (fam, base64.b64encode((root / ('fonts/%s-latin-400-normal.woff2' % f)).read_bytes()).decode()) for fam, f in (('VT323', 'vt323'), ('Silkscreen', 'silkscreen'), ('PxText', 'pxsys'), ('PxSmall', 'pxsys')))
# the synth faceplates' own faces (one weight each where that's all they use; fonts/faces/LICENSES.txt, all SIL OFL 1.1). No metric overrides: they only label their devices.
face1 = lambda fam, file, w: "@font-face{font-family:'%s';font-style:normal;font-display:block;font-weight:%d;src:url(data:font/woff2;base64,%s) format('woff2')}\n" % (fam, w, base64.b64encode((root / ('fonts/faces/%s-latin-%d-normal.woff2' % (file, w))).read_bytes()).decode())
for fam, file, w in [('Archivo Narrow', 'archivo-narrow', 700), ('Archivo', 'archivo', 700), ('Archivo', 'archivo', 800), ('Work Sans', 'work-sans', 600), ('Work Sans', 'work-sans', 700)]:   # the synth faceplates' faces went with them (2026-11-28); these label the consoles
    fonts += face1(fam, file, w)
# Classic's text face and small face (fonts/MIT-clio-sans-97.txt, MIT; re-saved by tools/fonts/clean.py)
fonts += ''.join("@font-face{font-family:'%s';font-style:normal;font-display:block;font-weight:400;src:url(data:font/woff2;base64,%s) format('woff2')}\n" % (fam, base64.b64encode((root / ('fonts/%s.woff2' % f)).read_bytes()).decode()) for fam, f in [('ClText', 'clio-sans-97'), ('ClSmall', 'clio-text-84-9')])
# the signs those faces lack (minus, times, arrows, sharps and flats, the dot between two words), drawn on their own grids: fonts/signs.txt, built by fonts/signs.py. Same family names, each for its own characters only.
spec = importlib.util.spec_from_file_location('signs', root / 'fonts/signs.py'); signs = importlib.util.module_from_spec(spec); spec.loader.exec_module(signs); SIGNS = signs.read((root / 'fonts/signs.txt').read_text())
fonts += ''.join("@font-face{font-family:'%s';font-style:normal;font-display:block;font-weight:400;src:url(data:font/woff2;base64,%s) format('woff2');unicode-range:%s}\n" % (fam, base64.b64encode((root / ('fonts/signs-%s.woff2' % f)).read_bytes()).decode(), ','.join('U+%X' % ord(c) for c in sorted(SIGNS[f]))) for fam, f in [('PxText', 'px'), ('PxSmall', 'px'), ('ClText', 'cl'), ('ClSmall', 'cs')])
def oscss(src):
    """css/os.css → plain CSS in its own layer. In the source a rule inside @win{…}, @mac{…}, @dark{…}, @light{…}, @macdk{…}, @macday{…}, @night{…} or @day{…} is for that system only (dark and light: Desktop's two; macdk and macday: Classic's two; night and day: every dark or light one),
    ':root' is the page itself, $name; is a text snippet, and every declaration is made !important: in a layer that outranks the older rules in app.html."""
    import re
    src = re.sub(r'/\*.*?\*/', '', src, flags=re.S); macros = {}
    def keep(m): macros[m[1]] = m[2].strip(); return ''
    src = re.sub(r'^\$([\w-]+)\s*:\s*(.+?);;[ \t]*$', keep, src, flags=re.M)
    for _ in range(3): src = re.sub(r'\$([\w-]+)', lambda m: macros[m[1]], src)
    def split(t, sep):   # at this level only: not inside brackets or quotes
        out, d, q, a = [], 0, '', 0
        for i, c in enumerate(t):
            if q: q = '' if c == q else q
            elif c in '"\'': q = c
            elif c in '([': d += 1
            elif c in ')]': d -= 1
            elif c == sep and not d: out.append(t[a:i]); a = i + 1
        return [x.strip() for x in out + [t[a:]] if x.strip()]
    def blocks(t):
        i = 0
        while i < len(t):
            b = t.find('{', i)
            if b < 0: assert not t[i:].strip(), 'os.css: stray text ' + t[i:i + 60]; return
            d, e = 1, b + 1
            while d: d += {'{': 1, '}': -1}.get(t[e], 0); e += 1
            yield t[i:b].strip(), t[b + 1:e - 1]; i = e
    PRE = {'@win': 'html[data-os="win"]', '@mac': 'html[data-os="mac"]', '@dark': 'html[data-os="win"][data-dk]', '@light': 'html[data-os="win"]:not([data-dk])', '@day': 'html[data-os]:not([data-dk])', '@night': 'html[data-dk]', '@macday': 'html[data-os="mac"]:not([data-dk])', '@macdk': 'html[data-os="mac"][data-dk]'}
    def walk(t, pre):
        out = []
        for head, body in blocks(t):
            if head in PRE: out.append(walk(body, PRE[head]))
            elif head.startswith('@keyframes'): out.append(head + '{' + re.sub(r'\s+', ' ', body) + '}')
            elif head.startswith('@'): out.append(head + '{' + walk(body, pre) + '}')
            else:
                sel = ','.join(pre + re.sub(r'^:root', '', x) if x.startswith(':root') else pre + ' ' + x for x in split(re.sub(r'\s+', ' ', head), ','))
                dec = ';'.join(re.sub(r'\s+', ' ', x) + ('' if '!important' in x else '!important') for x in split(body, ';'))
                out.append(sel + '{' + dec + '}')
        return '\n'.join(out)
    return '@layer os{\n' + walk(src, 'html[data-os]') + '\n}\n'
oscode = (root / 'css/os-art.css').read_text() + oscss((root / 'css/os.css').read_text())
for marker, value in [('/*@FONTS@*/', fonts), ('/*@OSCSS@*/', oscode), ('/*@MODEL@*/', model), ('/*@HOST@*/', host), ('"@HOST_SRC@"', json.dumps(host)), ('"@WT_SRC@"', json.dumps((root / 'js/wavetables.js').read_text().replace("'use strict';", '', 1))), ('@WASM_B64@', wasm), ('@WASM_SIMD_B64@', wasm_simd), ('/*@CONTROLS@*/', controls), ('/*@VIEWS@*/', views)]:
    assert app.count(marker) == 1, marker
    app = app.replace(marker, value)
assert '</script' not in host and '</script' not in model
(root / 'dist').mkdir(exist_ok=True)
(root / 'dist/trackfill.html').write_text(app)
print('dist/trackfill.html', len(app) // 1024, 'KB')

# ---------- the self-hosted web app (GitHub Pages or any https host): a real page with a manifest, icons and an offline cache ----------
import hashlib, shutil, subprocess
web = root / 'dist/web'; web.mkdir(parents=True, exist_ok=True)
cut = app.index('</style>') + len('</style>')
head = """<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1, maximum-scale=1, user-scalable=no, viewport-fit=cover">
<meta name="apple-mobile-web-app-capable" content="yes">
<meta name="mobile-web-app-capable" content="yes">
<meta name="apple-mobile-web-app-status-bar-style" content="black-translucent">
<meta name="apple-mobile-web-app-title" content="TurboTrack">
<meta name="theme-color" content="#1B1B19">
<link rel="manifest" href="manifest.webmanifest">
<link rel="apple-touch-icon" href="icon-180.png">
<link rel="icon" href="icon-192.png">
"""
# Updates: on every launch the app asks for the newest version. When one arrives it switches over straight away if you haven't
# started working yet (first 20 s, nothing playing, work saved first); otherwise it says so and the next launch uses it.
sw = """<script>
if ('serviceWorker' in navigator && location.protocol === 'https:') {
  const had = !!navigator.serviceWorker.controller, t0 = Date.now();
  navigator.serviceWorker.register('sw.js').then(r => r.update()).catch(() => {});
  navigator.serviceWorker.addEventListener('controllerchange', () => {
    if (!had) return;
    if (Date.now() - t0 < 20000 && !T.playing && !UI.sheet) { try { saveNow(); } catch (e) {} toast('Updating TurboTrack 2000…'); setTimeout(() => location.reload(), 700); }
    else toast('An update is ready: close and reopen TurboTrack 2000 to use it');
  });
}
</script>"""
page = head + app[:cut] + '\n<style>html,body{margin:0;height:100%}</style>\n</head>\n<body>\n' + app[cut:] + '\n' + sw + '\n</body>\n</html>\n'
# a content security policy: only this page's own scripts run (by hash), and the page can reach nothing but its own site. If a name or a
# shared project ever slipped markup past the escaping, it could neither run nor send anything anywhere.
import re as _re
hashes = ' '.join("'sha256-%s'" % base64.b64encode(hashlib.sha256(m.encode()).digest()).decode() for m in _re.findall(r'<script>(.*?)</script>', page, _re.S))
csp = ("default-src 'self'; script-src 'self' %s 'unsafe-eval' 'wasm-unsafe-eval' blob:; worker-src 'self' blob:; style-src 'self' 'unsafe-inline'; font-src data:; "
       "img-src 'self' data: blob:; media-src 'self' data: blob:; connect-src 'self' data: blob:; manifest-src 'self'; object-src 'none'; base-uri 'none'; form-action 'none'") % hashes
page = page.replace('<meta charset="utf-8">', '<meta charset="utf-8">\n<meta http-equiv="Content-Security-Policy" content="%s">' % csp, 1)
build = hashlib.sha1(page.encode()).hexdigest()[:10]   # changes whenever the page does, so phones see sw.js change and update
(web / 'index.html').write_text(page)
shutil.copy(root / 'web/manifest.webmanifest', web)
(web / 'sw.js').write_text((root / 'web/sw.js').read_text().replace('@BUILD@', build))
if not (web / 'icon-512.png').exists() or (root / 'web/icons.py').stat().st_mtime > (web / 'icon-512.png').stat().st_mtime:
    subprocess.run(['python3', str(root / 'web/icons.py'), str(web)], check=True)
print('dist/web ready, build', build)
