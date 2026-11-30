// Service worker: keeps the judge app loading on bad wifi.
// App files come from the network first (so updates show up straight away) and fall back to the
// cached copy when the network is slow or down. API calls are never cached here; the judge app keeps
// its own copy of scores on the device.
const CACHE = 'amj-shell-v2';
const SHELL = [
  '/',
  '/css/tokens.css',
  '/css/app.css',
  '/css/guide.css',
  '/js/guide.js',
  '/js/app.js',
  '/js/lib/ui.js',
  '/js/lib/api.js',
  '/js/lib/scoring.js',
  '/js/judge/store.js',
  '/js/judge/views.js',
  '/icons/icon.svg',
  '/manifest.webmanifest',
];

self.addEventListener('install', (e) => {
  e.waitUntil(
    caches
      .open(CACHE)
      .then((c) => c.addAll(SHELL))
      .catch(() => {})
      .then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', (e) => {
  e.waitUntil(
    caches
      .keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

function withTimeout(promise, ms) {
  return new Promise((resolve, reject) => {
    const t = setTimeout(() => reject(new Error('timeout')), ms);
    promise.then(
      (v) => {
        clearTimeout(t);
        resolve(v);
      },
      (err) => {
        clearTimeout(t);
        reject(err);
      }
    );
  });
}

self.addEventListener('fetch', (e) => {
  const req = e.request;
  const url = new URL(req.url);
  if (req.method !== 'GET' || url.origin !== self.location.origin || url.pathname.startsWith('/api/')) return;
  const isPage = req.mode === 'navigate';
  const key = isPage ? '/' : url.pathname;
  e.respondWith(
    (async () => {
      const cache = await caches.open(CACHE);
      try {
        const res = await withTimeout(fetch(req), isPage ? 4000 : 8000);
        if (res.ok && res.type === 'basic') cache.put(key, res.clone());
        return res;
      } catch {
        const hit = await cache.match(key);
        if (hit) return hit;
        return new Response('You are offline and this page has not been saved yet.', { status: 503, headers: { 'content-type': 'text/plain' } });
      }
    })()
  );
});
