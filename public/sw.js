const CACHE = 'dawaleeb-v3';
const BASE = self.location.href.replace(/sw\.js$/, '');
const SHELL = [BASE, BASE + 'index.html', BASE + 'manifest.webmanifest', BASE + 'icons/icon-192.png', BASE + 'icons/icon-512.png'];

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(SHELL)));
  self.skipWaiting();
});

self.addEventListener('activate', (e) => {
  e.waitUntil(
    caches.keys().then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k))))
  );
  self.clients.claim();
});

/* A hashed bundle is content-addressed, so caching it forever is correct. Anything else
 * (icons, manifest, and the shell snapshot GitHub keeps for 10 minutes) has to be refreshed
 * behind the reply, otherwise an atelier keeps the app it installed weeks ago. */
function revalidate(req) {
  fetch(req, { cache: 'reload' })
    .then((res) => {
      if (res.ok) caches.open(CACHE).then((c) => c.put(req, res.clone()));
    })
    .catch(() => {});
}

self.addEventListener('fetch', (e) => {
  const req = e.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;

  if (req.mode === 'navigate') {
    e.respondWith(
      fetch(req, { cache: 'reload' })
        .then((res) => {
          caches.open(CACHE).then((c) => c.put(BASE + 'index.html', res.clone()));
          return res;
        })
        .catch(() => caches.match(BASE + 'index.html').then((m) => m || caches.match(BASE)))
    );
    return;
  }

  e.respondWith(
    caches.match(req).then(
      (hit) => {
        if (hit) {
          if (!url.pathname.includes('/assets/')) revalidate(req);
          return hit;
        }
        return fetch(req).then((res) => {
          if (res.ok) caches.open(CACHE).then((c) => c.put(req, res.clone()));
          return res;
        });
      }
    )
  );
});
