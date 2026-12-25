// Trackfill offline cache. The app is one file plus its icons: serve them from the cache (works with no signal),
// and quietly fetch the newest copy in the background so an update shows up the next time the app opens.
const CACHE = 'trackfill-5981dca204', SND = 'trackfill-snd', FILES = ['./', 'index.html', 'manifest.webmanifest', 'icon-180.png', 'icon-192.png', 'icon-512.png'];
self.addEventListener('install', e => { e.waitUntil(caches.open(CACHE).then(c => c.addAll(FILES)).then(() => self.skipWaiting())); });
self.addEventListener('activate', e => { e.waitUntil(caches.keys().then(ks => Promise.all(ks.filter(k => k !== CACHE && k !== SND).map(k => caches.delete(k)))).then(() => self.clients.claim())); });
self.addEventListener('fetch', e => {
  const r = e.request; if (r.method !== 'GET') return;
  if (new URL(r.url).origin !== location.origin) return;   // the app only ever asks its own site
  if (/\/snd\/[a-z0-9]+\.ins$/.test(new URL(r.url).pathname)) { e.respondWith(caches.open(SND).then(async c => { const hit = await c.match(r, { ignoreSearch: true }); if (hit) return hit; const res = await fetch(r); if (res && res.ok) e.waitUntil(c.put(r, res.clone())); return res; })); return; }   // an instrument never changes once it is out: kept across updates, from the first time it is picked
  e.respondWith(caches.open(CACHE).then(async c => {
    const hit = await c.match(r, { ignoreSearch: true }), net = fetch(r, { cache: 'no-cache' }).then(res => { if (res && res.ok) c.put(r, res.clone()); return res; }).catch(() => hit);
    return hit || net;
  }));
});
