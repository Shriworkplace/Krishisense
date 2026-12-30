/* KrishiSense Service Worker (Option C) — caches versioned shell assets only.
 * Private API responses are NEVER placed in the static asset cache.
 */
const SHELL_CACHE = 'krishisense-shell-v9';
const SHELL_ASSETS = [
  '/',
  '/index.html',
  '/manifest.webmanifest',
  '/assets/favicon.png',
  '/assets/logo-icon.png',
  '/assets/logo-full.png',
  '/assets/icon-192.png',
  '/assets/icon-512.png',
  '/app.js',
  '/styles/base.css',
  '/styles/components.css',
  '/styles/layout.css',
  '/locales/index.js',
  '/locales/en.js',
  '/locales/mr.js',
  '/locales/hi.js',
  '/data/api.js',
  '/data/idb.js',
  '/data/store.js',
  '/data/sync.js',
  '/data/speech.js',
  '/data/format.js',
  '/data/diagrams.js',
  '/screens/auth.js',
  '/screens/hardware-connect.js',
  '/screens/today.js',
  '/screens/water.js',
  '/screens/crop.js',
  '/screens/sensors.js',
  '/screens/records.js',
  '/screens/fields-modal.js',
  '/screens/forms.js'
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(SHELL_CACHE).then((cache) => cache.addAll(SHELL_ASSETS)).then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== SHELL_CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  const url = new URL(req.url);
  if (req.method !== 'GET' || url.pathname.startsWith('/api/') || url.origin !== self.location.origin) {
    return;
  }
  event.respondWith(
    caches.match(req).then((cached) => {
      const networkFetch = fetch(req)
        .then((resp) => {
          if (resp && resp.ok && resp.type === 'basic') {
            const copy = resp.clone();
            caches.open(SHELL_CACHE).then((cache) => cache.put(req, copy));
          }
          return resp;
        })
        .catch(() => cached || caches.match('/index.html'));
      return cached || networkFetch;
    })
  );
});
