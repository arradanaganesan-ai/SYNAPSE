const CACHE_VERSION = 'synapse-shell-v1';
const APP_SHELL_URLS = ['/', '/index.html'];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE_VERSION).then((cache) => {
      return cache.addAll(APP_SHELL_URLS).catch(() => undefined);
    }),
  );
  self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(
          keys
            .filter((k) => k !== CACHE_VERSION)
            .map((oldKey) => caches.delete(oldKey)),
        ),
      )
      .then(() => self.clients.claim()),
  );
});

self.addEventListener('fetch', (event) => {
  const { request } = event;
  if (request.method !== 'GET') return;

  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;

  // Never intercept API or live health/HEAD probe requests with cached responses
  if (url.pathname.startsWith('/api/') || url.pathname === '/health') return;

  // App navigation: network first, fallback to cached app shell when offline
  if (request.mode === 'navigate') {
    event.respondWith(
      fetch(request)
        .then(async (response) => {
          if (response && response.ok) {
            const copy = response.clone();
            caches.open(CACHE_VERSION).then((c) => c.put('/index.html', copy));
            return response;
          }
          // A non-ok response is useless to a hash-routed SPA navigation:
          // proxies and dying origins answer 502/503 rather than rejecting the
          // fetch, so the rejection handler below would never run. Prefer the
          // cached shell over showing the upstream's error page.
          const cached = await caches.match('/index.html');
          return cached || response;
        })
        .catch(async () => {
          const cached = await caches.match('/index.html');
          if (cached) return cached;
          return new Response('Offline — FieldKit shell not yet cached.', {
            status: 503,
            headers: { 'Content-Type': 'text/plain' },
          });
        }),
    );
    return;
  }

  // Static Vite assets (/assets/*): cache-first with network population
  //
  // `.woff2` / `.woff` are included so the self-hosted webfonts under /fonts
  // survive an offline reload. This is additive: no extension that was cached
  // before changes behaviour, and CACHE_VERSION is deliberately left alone so
  // an offline service-worker update cannot discard a warm app-shell cache.
  if (
    url.pathname.startsWith('/assets/') ||
    url.pathname.startsWith('/fonts/') ||
    url.pathname.endsWith('.js') ||
    url.pathname.endsWith('.css') ||
    url.pathname.endsWith('.svg') ||
    url.pathname.endsWith('.png') ||
    url.pathname.endsWith('.woff2') ||
    url.pathname.endsWith('.woff')
  ) {
    event.respondWith(
      caches.match(request).then((cached) => {
        if (cached) return cached;
        return fetch(request).then((response) => {
          if (response && response.ok) {
            const copy = response.clone();
            caches.open(CACHE_VERSION).then((c) => c.put(request, copy));
          }
          return response;
        });
      }),
    );
  }
});
