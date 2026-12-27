// Lets the hosted page open with no network: serve the saved copy at once and
// refresh it in the background for next time.

const CACHE = 'ft';

self.addEventListener('install', (event) => {
  event.waitUntil(caches.open(CACHE).then((cache) => cache.add('./')));
  self.skipWaiting();
});
self.addEventListener('activate', (event) => event.waitUntil(self.clients.claim()));

self.addEventListener('fetch', (event) => {
  const page = new URL('./', self.location).href;
  const url = event.request.url.split(/[?#]/)[0];
  if (event.request.method !== 'GET' || (url !== page && url !== `${page}index.html`)) return;
  event.respondWith(
    caches.open(CACHE).then(async (cache) => {
      const fresh = fetch(page, { cache: 'no-cache' }).then((response) => {
        if (response.ok) cache.put(page, response.clone());
        return response;
      });
      const saved = await cache.match(page);
      if (!saved) return fresh;
      event.waitUntil(fresh.catch(() => {}));
      return saved;
    }),
  );
});
