// Install support: registers the service worker and offers "Install app" in the home menu
// when the browser allows installing (Chrome, Edge, Android). On iPhone it explains Add to Home Screen.
(() => {
  if ('serviceWorker' in navigator) addEventListener('load', () => navigator.serviceWorker.register('sw.js').catch(() => {}));
  const standalone = matchMedia('(display-mode: standalone)').matches || navigator.standalone;
  const ios = /iphone|ipad|ipod/i.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  let deferred = null, done = !!standalone;
  const say = t => (window.GN && GN.toast ? GN.toast(t) : alert(t));
  window.GN_PWA = {
    // The menu shows Install only when it can do something.
    can: () => !done && (!!deferred || ios),
    async install() {
      if (deferred) { deferred.prompt(); const c = await deferred.userChoice; deferred = null; if (c.outcome === 'accepted') done = true; }
      else say('Tap the Share button, then "Add to Home Screen"');
    }
  };
  if (standalone) return;
  addEventListener('beforeinstallprompt', e => { e.preventDefault(); deferred = e; });
  addEventListener('appinstalled', () => { done = true; say('Game Night installed'); });
})();
