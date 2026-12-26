/* GBS UIMDES Production Service Worker (REQ-091, REQ-092)
 * Enables offline app-shell loading, cached OEM reference catalogs/guides,
 * and smooth recovery when workshop tablets/phones go offline and reconnect.
 */
const CACHE_NAME = 'gbs-uimdes-pwa-v3';
const APP_SHELL_URLS = [
  '/',
  '/login',
  '/index.html',
  '/manifest.webmanifest',
  '/assets/images/login-hero-headquarters.jpg',
  '/assets/images/login-engineer.png',
  '/assets/images/dashboard-automotive.png',
  '/assets/images/cable-obd2-connector.png'
];

const CACHEABLE_READ_API_PREFIXES = [
  '/api/v1/guides',
  '/api/v1/engineering/physical-tests/protocols',
  '/api/v1/engineering/fault-families',
  '/api/v1/engineering/knowledge',
  '/api/v1/engineering/coverage-matrix',
  '/api/v1/devices/cables',
  '/api/v1/devices/protocols'
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME).then((cache) => cache.addAll(APP_SHELL_URLS).catch(() => {})).then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys().then((keys) =>
      Promise.all(keys.filter((k) => k !== CACHE_NAME).map((k) => caches.delete(k)))
    ).then(() => self.clients.claim())
  );
});

self.addEventListener('message', (event) => {
  if (event.data && event.data.type === 'SKIP_WAITING') {
    self.skipWaiting();
  }
});

self.addEventListener('fetch', (event) => {
  const { request } = event;
  if (request.method !== 'GET') return;

  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;

  // Never cache hidden developer control center, auth, or live Central Engine health endpoints
  if (
    url.pathname.startsWith('/api/v1/dev-control') ||
    url.pathname.startsWith('/api/v1/auth') ||
    url.pathname.startsWith('/api/v1/health')
  ) {
    return;
  }

  // Network-first for safe read-only OEM engineering & guide APIs (falls back to cache when offline)
  if (CACHEABLE_READ_API_PREFIXES.some((prefix) => url.pathname.startsWith(prefix))) {
    event.respondWith(
      fetch(request)
        .then((res) => {
          if (res.ok) {
            const clone = res.clone();
            caches.open(CACHE_NAME).then((c) => c.put(request, clone));
          }
          return res;
        })
        .catch(() => caches.match(request))
    );
    return;
  }

  // SPA navigation requests: network-first with cached index.html fallback when offline
  if (request.mode === 'navigate') {
    event.respondWith(
      fetch(request).catch(() => caches.match('/index.html'))
    );
    return;
  }

  // Static bundle & photographic assets: cache-first with network refresh
  if (url.pathname.startsWith('/assets/')) {
    event.respondWith(
      caches.match(request).then((cached) => {
        const netFetch = fetch(request)
          .then((res) => {
            if (res.ok) {
              const clone = res.clone();
              caches.open(CACHE_NAME).then((c) => c.put(request, clone));
            }
            return res;
          })
          .catch(() => cached);
        return cached || netFetch;
      })
    );
  }
});
