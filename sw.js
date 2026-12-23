// Game Night service worker: lets the app be installed and opens offline.
// Network first, so players always get the newest version when online;
// the cache is only a fallback when there is no connection.
const CACHE = 'gn-v102';
const CORE = ['./', './index.html', './css/theme.css', './css/app.css', './js/app.js', './js/cpu.js', './js/voice.js', './js/i18n.js', './js/swipe.js', './js/awake.js', './js/config.js', './js/crash.js', './js/outcome.js', './js/games/double-six.js', './js/games/snakes.js', './css/snakes.css', './js/games/carrom-rules.js', './js/games/carrom.js', './css/carrom.css', './js/games/kat.js', './css/kat.css', './css/economy.css', './css/frame.css', './css/profile.css',
  './manifest.webmanifest', './img/brand/icon-192.png', './img/brand/mark.svg', './img/brand/favicon.svg'];

const ADMIN = new URL('./admin/', self.location).pathname;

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
  if (u.pathname.startsWith(ADMIN)) return; // the admin panel (/admin/) has its own pages: never answer it with the game
  // no-cache: always ask the server (a cheap 304 when nothing changed), so a new version shows on the next open
  // instead of up to 10 minutes later from GitHub Pages' browser cache.
  e.respondWith(fetch(r, {cache: 'no-cache'}).then(res => {
    if (res.ok) { const copy = res.clone(); caches.open(CACHE).then(c => c.put(r, copy)); }
    return res;
  }).catch(() => caches.match(r, {ignoreSearch: true}).then(m => m || (r.mode === 'navigate' ? caches.match('./index.html') : Response.error()))));
});

// Push notifications (sent by supabase/functions/send-push).
self.addEventListener('push', e => {
  let m = {};
  try { const {notification, data} = e.data.json(); m = {...notification, ...data}; } catch (_) {} // something must show anyway
  const url = new URL(self.registration.scope).href + (m.url || '#/');
  e.waitUntil(self.clients.matchAll({type: 'window', includeUncontrolled: true}).then(list => {
    // "Your turn" is pointless while the game is open in front of them.
    if (String(m.tag || '').startsWith('turn:') && list.some(c => c.focused || c.visibilityState === 'visible')) return;
    // The badge is only an outline: Android colours it in, and a picture with a background would be a white square.
    return self.registration.showNotification(m.title || 'Game Night', {
      body: m.body || '', tag: m.tag || 'gn', renotify: true, data: {url},
      icon: './img/brand/icon-192.png', badge: './img/brand/badge-96.png', vibrate: [80, 40, 80]
    });
  }));
});
self.addEventListener('notificationclick', e => {
  e.notification.close();
  const url = (e.notification.data && e.notification.data.url) || self.registration.scope;
  e.waitUntil(self.clients.matchAll({type: 'window', includeUncontrolled: true}).then(list => {
    const c = list.find(w => w.url.startsWith(self.registration.scope));
    if (!c) return self.clients.openWindow(url);
    c.postMessage({go: url.slice(url.indexOf('#'))}); // the open app moves to the page itself
    return c.focus();
  }));
});
