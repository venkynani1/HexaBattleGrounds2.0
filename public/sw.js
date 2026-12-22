/*
 * Keeps the app itself on the phone, so that a dropped connection shows the game and not a browser error page.
 * Match data is never cached: it always comes live from the server.
 */
const CACHE = 'shadows-v1';

self.addEventListener('install', (event) => {
  event.waitUntil(caches.open(CACHE).then((c) => c.addAll(['/', '/icon.svg'])).then(() => self.skipWaiting()));
});
self.addEventListener('activate', (event) => {
  event.waitUntil(caches.keys().then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k)))).then(() => self.clients.claim()));
});
self.addEventListener('fetch', (event) => {
  const { request } = event;
  const url = new URL(request.url);
  if (request.method !== 'GET' || url.origin !== location.origin) return;
  if (url.pathname.startsWith('/assets/')) {
    // The file name changes whenever the content does, so a cached copy is always right.
    event.respondWith(caches.match(request).then((hit) => hit ?? fetch(request).then((response) => {
      if (response.ok) { const copy = response.clone(); event.waitUntil(caches.open(CACHE).then((c) => c.put(request, copy))); }
      return response;
    })));
  } else if (request.mode === 'navigate' && !url.pathname.startsWith('/host')) {
    event.respondWith(fetch(request).then((response) => {
      if (response.ok) { const copy = response.clone(); event.waitUntil(caches.open(CACHE).then((c) => c.put('/', copy))); }
      return response;
    }).catch(() => caches.match('/')));
  }
});
