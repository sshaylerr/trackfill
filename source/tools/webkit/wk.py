# real WebKit (GTK port) screenshots: xvfb-run … /usr/bin/python3 wk.py url out.png [W H scale] < js   (js runs after load; its value is printed)
import sys, json, gi
gi.require_version('Gtk', '3.0'); gi.require_version('WebKit2', '4.1')
from gi.repository import Gtk, WebKit2, GLib
url, out = sys.argv[1], sys.argv[2]; W, H = (int(a) for a in (sys.argv[3:5] or ('390', '844'))); steps = [s for s in sys.stdin.read().split('\n---\n')]
win = Gtk.Window(); win.set_default_size(W, H); win.set_decorated(False)
ctx = WebKit2.WebContext.new_ephemeral(); wv = WebKit2.WebView.new_with_context(ctx); st = wv.get_settings(); st.set_enable_developer_extras(False); st.set_enable_write_console_messages_to_stdout(True)
st.set_user_agent('Mozilla/5.0 (iPhone; CPU iPhone OS 18_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.5 Mobile/15E148 Safari/604.1'); st.set_hardware_acceleration_policy(WebKit2.HardwareAccelerationPolicy.NEVER)
NEW = hasattr(wv, 'evaluate_javascript'); win.add(wv); win.show_all(); state = {'i': 0}
def shot(name, then):
    def cb(w, r):
        s = wv.get_snapshot_finish(r); s.write_to_png(name); then()
    wv.get_snapshot(WebKit2.SnapshotRegion.VISIBLE, WebKit2.SnapshotOptions.NONE, None, cb)
def step():
    i = state['i']
    if i < len(steps) and steps[i].strip() == 'RELOAD': state['i'] += 1; state['re'] = 1; wv.reload(); return False
    if i >= len(steps): Gtk.main_quit(); return False
    def cb(w, r):
        try: v = wv.evaluate_javascript_finish(r) if NEW else wv.run_javascript_finish(r).get_js_value(); print(f'[{i}]', v.to_string(), flush=True)
        except Exception as e: print(f'[{i}] ERR', e, flush=True)
        state['i'] += 1; nm = out if len(steps) == 1 else out.replace('.png', f'-{i}.png'); GLib.timeout_add(int(__import__('os').environ.get('SW', '900')), lambda: (shot(nm, lambda: GLib.idle_add(step)), False)[1])
    wv.evaluate_javascript(steps[i], -1, None, None, None, cb) if NEW else wv.run_javascript(steps[i], None, cb); return False
def loaded(w, ev):
    if ev == WebKit2.LoadEvent.FINISHED and (state['i'] == 0 or state.get('re')): state['re'] = 0; GLib.timeout_add(int(__import__('os').environ.get('LW', '2500')), step)
wv.connect('load-changed', loaded); wv.load_uri(url); GLib.timeout_add(int(__import__('os').environ.get('TW', '55')) * 1000, Gtk.main_quit); Gtk.main()
