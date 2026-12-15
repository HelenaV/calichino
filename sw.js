/* Calichino service worker.
   - App shell + all card packs are precached on install (cache-first afterwards).
   - data/index.json is network-first, so new packs are discovered when online;
     pack files are requested as data/packs/<file>?v=<rev> and cached on first fetch.
   - Bump CACHE_VERSION whenever app files (html/css/js/icons) change. */
const CACHE_VERSION = 'calichino-v1.12.26';
const SHELL = [
  './', './index.html', './styles.css', './js/main.mjs', './js/app.mjs', './js/version.mjs', './manifest.json',
  './js/storage/progress-codec.mjs', './js/storage/progress.mjs',
  './icons/apple-touch-icon.png', './icons/icon-192.png', './icons/icon-512.png', './icons/icon-512-maskable.png'
];

self.addEventListener('install', event => {
  event.waitUntil((async () => {
    const cache = await caches.open(CACHE_VERSION);
    await cache.addAll(SHELL.map(u => new Request(u, { cache: 'reload' })));   // bypass the HTTP cache
    const res = await fetch('./data/index.json', { cache: 'no-cache' });
    await cache.put('./data/index.json', res.clone());
    const idx = await res.json();
    await cache.addAll((idx.packs || []).map(p => './data/' + p.file + '?v=' + (p.rev || 1)));
    await self.skipWaiting();
  })());
});

self.addEventListener('activate', event => {
  event.waitUntil((async () => {
    const keys = await caches.keys();
    await Promise.all(keys.filter(k => k.startsWith('calichino-') && k !== CACHE_VERSION).map(k => caches.delete(k)));
    await self.clients.claim();
  })());
});

self.addEventListener('fetch', event => {
  const req = event.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;

  if (url.pathname.endsWith('/data/index.json')) {           // network-first
    event.respondWith((async () => {
      const cache = await caches.open(CACHE_VERSION);
      try {
        const ctrl = new AbortController();
        const t = setTimeout(() => ctrl.abort(), 4000);
        const res = await fetch(req, { signal: ctrl.signal, cache: 'no-cache' });
        clearTimeout(t);
        if (res.ok) { cache.put('./data/index.json', res.clone()); return res; }
        throw new Error('bad status');
      } catch (e) {
        return (await cache.match('./data/index.json')) || Response.error();
      }
    })());
    return;
  }

  event.respondWith((async () => {                            // cache-first
    const cache = await caches.open(CACHE_VERSION);
    const hit = await cache.match(req, { ignoreSearch: false }) ||
                (req.mode === 'navigate' ? await cache.match('./index.html') : null);
    if (hit) return hit;
    try {
      const res = await fetch(req);
      if (res.ok) cache.put(req, res.clone());
      return res;
    } catch (e) {
      return req.mode === 'navigate' ? (await cache.match('./index.html')) : Response.error();
    }
  })());
});
