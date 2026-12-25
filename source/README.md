# TurboTrack 2000

A pad sampler and synth workstation for the phone: one self-contained web page with a WebAssembly audio engine.

- Build: `./build.sh` (needs clang with the wasm32 target, python3 and node)
- Test: `node tests/run.cjs`, or `node tests/par.cjs 3` for the same tests in three processes
- Checks before a release: `notes/safety-pass.md`, and the tools in `tools/audit` (each says how to run it at its top)

## How it's put together

- `app.html` is the page and the core of the interface. `assemble.py` puts everything into one file.
- `dsp/` is the audio engine in C++, built without a runtime: `engine.cpp` (voices, mixer, effects), `synth.inc` (the synths), `fx_*.inc` (the newer effects), `perf.inc` (the FX bank), `os.inc` (oversampling), `read.inc` (the sample reader).
- `js/` holds the project model, the audio worklet host, the presets and the drum voices.
- `ui/` holds the pages. `panel.js` is the one table that lays out every device's controls, `fxvis.js` draws the effect screens, `fxdrag.js` makes them draggable, `dpad.js` is the controller, `os.js` the windows, menus and dialogs, `fmap.js` the light and dark colors of the screens.
- `css/os.css` holds the look of both systems (`assemble.py` expands its shorthand), `css/art.txt` the small pixel drawings as text, `fonts/signs.txt` the signs the pixel fonts lack.
- `tools/sweep` renders every page and looks for faults. `tools/webkit` runs the app in older and newer versions of Safari's engine.

Rules worth knowing:

- Parameters are stored by index in people's songs: add new ones at the end and never renumber. Only the table in `ui/panel.js` decides the order on screen.
- Effects and synth patches carry a sound version (`v`). A fix that only removes a fault may go into every version. Anything that changes the character goes behind a new version, so that saved songs keep their sound.
