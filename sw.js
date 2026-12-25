// Marge : met l'app en cache pour qu'elle marche sans internet.
const VERSION = 'marge-v5';
const FILES = ['./', 'index.html', 'style.css', 'app.js', 'manifest.webmanifest',
  'pdf.min.js', 'pdf.worker.min.js', 'pdf-lib.min.js',
  'icon-192.png', 'icon-512.png', 'apple-touch-icon.png',
  'caveat-latin-500-normal.woff2', 'caveat-latin-ext-500-normal.woff2'];
self.addEventListener('install', e => {
  e.waitUntil(caches.open(VERSION).then(c => c.addAll(FILES)).then(() => self.skipWaiting()));
});
self.addEventListener('activate', e => {
  e.waitUntil(caches.keys().then(keys => Promise.all(keys.filter(k => k !== VERSION).map(k => caches.delete(k))))
    .then(() => self.clients.claim()));
});
self.addEventListener('fetch', e => {
  const req = e.request;
  if (req.method !== 'GET' || new URL(req.url).origin !== location.origin) return;
  e.respondWith(caches.match(req, { ignoreSearch: true }).then(hit => hit ||
    fetch(req).then(res => {
      if (res.ok) { const copy = res.clone(); caches.open(VERSION).then(c => c.put(req, copy)); }
      return res;
    }).catch(() => req.mode === 'navigate' ? caches.match('index.html') : Response.error())));
});
