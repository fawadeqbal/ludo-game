// Game Night service worker: lets the app be installed and opens offline.
// Network first, so players always get the newest version when online;
// the cache is only a fallback when there is no connection.
const CACHE = 'gn-v4';
const CORE = ['./', './index.html', './css/app.css', './js/app.js', './js/cpu.js', './js/voice.js', './js/config.js', './js/games/double-six.js', './js/games/snakes.js', './css/snakes.css',
  './manifest.webmanifest', './img/brand/icon-192.png', './img/brand/mark.svg', './img/brand/favicon.svg'];

self.addEventListener('install', e => {
  e.waitUntil(caches.open(CACHE).then(c => c.addAll(CORE)).catch(() => {}).then(() => self.skipWaiting()));
});
self.addEventListener('activate', e => {
  e.waitUntil(caches.keys().then(ks => Promise.all(ks.filter(k => k !== CACHE).map(k => caches.delete(k))))
    .then(() => self.clients.claim()));
});
self.addEventListener('fetch', e => {
  const r = e.request, u = new URL(r.url);
  if (r.method !== 'GET' || u.origin !== location.origin) return;
  e.respondWith(fetch(r).then(res => {
    if (res.ok) { const copy = res.clone(); caches.open(CACHE).then(c => c.put(r, copy)); }
    return res;
  }).catch(() => caches.match(r, {ignoreSearch: true}).then(m => m || (r.mode === 'navigate' ? caches.match('./index.html') : Response.error()))));
});
