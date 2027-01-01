// Keeps the app and its sounds on the phone, so it opens without internet.
const CACHE = 'infinite-mobile-4';
const APP = ['./', 'app.css', 'app.js', 'audio.js', 'effects.js', 'files.js', 'fl.js', 'fl-settings.js', 'kits.js', 'recorder.js', 'song.js', 'sounds.js', 'store.js', 'tune.js', 'tune-worker.js', 'FiraSans-Regular.ttf', 'img/mark.png', 'img/icon-256.png', 'manifest.webmanifest'];
addEventListener('install', (e) => {
  e.waitUntil((async () => {
    const cache = await caches.open(CACHE);
    await cache.addAll(APP.map((u) => new Request(u, { cache: 'reload' })));
    const { SOUNDS } = await fetch('sounds.js').then((r) => r.text()).then((t) => ({ SOUNDS: [...t.matchAll(/^ {2}"([\w-]+)": \{/gm)].map((m) => `sounds/${m[1]}.flac`) }));
    await cache.addAll(SOUNDS);
    skipWaiting();
  })());
});
addEventListener('activate', (e) => e.waitUntil((async () => {
  for (const k of await caches.keys()) if (k.startsWith('infinite-mobile-') && k !== CACHE) await caches.delete(k);
  await clients.claim();
})()));
// The app's own files come from the internet when there is some (so an update shows at once), and
// from the phone otherwise. Sounds never change under the same name: the phone's copy goes first.
addEventListener('fetch', (e) => {
  const url = new URL(e.request.url);
  if (e.request.method !== 'GET' || url.origin !== location.origin || !url.pathname.startsWith(new URL('./', location).pathname)) return;
  e.respondWith((async () => {
    const cache = await caches.open(CACHE);
    const saved = () => cache.match(e.request, { ignoreSearch: true });
    if (url.pathname.endsWith('.flac')) { const hit = await saved(); if (hit) return hit; }
    try {
      const fresh = await fetch(e.request);
      if (fresh.ok) cache.put(e.request, fresh.clone());
      return fresh;
    } catch (err) {
      const hit = await saved();
      if (hit) return hit;
      throw err;
    }
  })());
});
