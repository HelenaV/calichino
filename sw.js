/* Calichino service worker.
   - App shell + all card packs are precached on install (cache-first afterwards).
   - data/index.json is network-first and cached once all its versioned packs are cached.
   - Bump CACHE_VERSION whenever app files (html/css/js/icons) change. */
const CACHE_VERSION = 'calichino-v1.12.45';
const SHELL = [
  './', './index.html', './styles.css', './js/main.mjs', './js/app.mjs', './js/version.mjs', './manifest.json',
  './js/data/catalog.mjs', './js/data/pack-codec.mjs', './js/data/localize.mjs',
  './js/i18n/index.mjs', './js/i18n/de.mjs', './js/i18n/en.mjs',
  './js/audio/speech.mjs',
  './js/storage/progress-codec.mjs', './js/storage/progress.mjs', './js/storage/profile.mjs',
  './js/storage/log-store.mjs', './js/storage/report-store.mjs',
  './js/network/delivery-state.mjs', './js/network/log-upload.mjs', './js/network/report-upload.mjs',
  './js/learning/card-kinds.mjs', './js/learning/day.mjs', './js/learning/progress.mjs', './js/learning/planner.mjs',
  './js/learning/daily-round.mjs', './js/learning/placement.mjs', './js/learning/study-time.mjs',
  './js/session/round.mjs', './js/session/controller.mjs',
  './js/learning/exercises/text.mjs', './js/learning/exercises/mc.mjs', './js/learning/exercises/konj.mjs', './js/learning/exercises/builder.mjs',
  './js/learning/exercises/syn.mjs', './js/learning/exercises/sig.mjs', './js/learning/exercises/flip.mjs',
  './js/ui/html.mjs', './js/ui/card-chrome.mjs', './js/ui/modes/mc.mjs', './js/ui/modes/builder.mjs',
  './js/ui/modes/syn.mjs', './js/ui/modes/sig.mjs', './js/ui/modes/flip.mjs',
  './js/ui/review.mjs', './js/ui/session-view.mjs',
  './icons/apple-touch-icon.png', './icons/icon-192.png', './icons/icon-512.png', './icons/icon-512-maskable.png'
];

function packUrls(index) {
  if (!Array.isArray(index?.packs)) throw new Error('Invalid pack index');
  return index.packs.map(pack => {
    if (typeof pack?.file !== 'string' || !pack.file) throw new Error('Invalid pack file');
    return './data/' + pack.file + '?v=' + (pack.rev || 1);
  });
}

self.addEventListener('install', event => {
  event.waitUntil((async () => {
    const cache = await caches.open(CACHE_VERSION);
    const res = await fetch('./data/index.json', { cache: 'no-cache' });
    if (!res.ok) throw new Error('Cannot load pack index');
    await cache.addAll(packUrls(await res.clone().json()));
    await cache.addAll(SHELL.map(u => new Request(u, { cache: 'reload' })));   // bypass the HTTP cache
    await cache.put('./data/index.json', res);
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
        const res = await fetch(req, { signal: ctrl.signal, cache: 'no-cache' }).finally(() => clearTimeout(t));
        if (!res.ok) throw new Error('bad status');
        try {
          const urls = packUrls(await res.clone().json());
          await Promise.all(urls.map(async url => {
            if ((await cache.match(url))?.ok) return;
            const pack = await fetch(url);
            if (!pack.ok) throw new Error('Cannot load ' + url);
            await cache.put(url, pack);
          }));
          await cache.put('./data/index.json', res.clone());
        } catch {
          // The page can still try the network index while the previous cached index stays available.
        }
        return res;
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
