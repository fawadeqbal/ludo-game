// Install support: registers the service worker and shows an "Install" button in the header
// when the browser allows installing (Chrome, Edge, Android). On iPhone it explains Add to Home Screen.
(() => {
  if ('serviceWorker' in navigator) addEventListener('load', () => navigator.serviceWorker.register('sw.js').catch(() => {}));
  const standalone = matchMedia('(display-mode: standalone)').matches || navigator.standalone;
  if (standalone) return;
  let deferred = null;
  const say = t => (window.GN && GN.toast ? GN.toast(t) : alert(t));
  function button() {
    let b = document.getElementById('inst');
    if (b) return b;
    b = document.createElement('button');
    b.id = 'inst'; b.type = 'button'; b.className = 'tbtn'; b.title = 'Install Game Night'; b.setAttribute('aria-label', 'Install app');
    b.innerHTML = '<svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 4v11M7 10l5 5 5-5M5 20h14"/></svg><span class="inst-t">Install</span>';
    b.onclick = async () => {
      if (deferred) { deferred.prompt(); const c = await deferred.userChoice; deferred = null; if (c.outcome === 'accepted') b.remove(); }
      else say('Tap the Share button, then "Add to Home Screen"');
    };
    const bar = document.querySelector('.topr'); if (bar) bar.prepend(b);
    return b;
  }
  addEventListener('beforeinstallprompt', e => { e.preventDefault(); deferred = e; button(); });
  addEventListener('appinstalled', () => { const b = document.getElementById('inst'); if (b) b.remove(); say('Game Night installed'); });
  const ios = /iphone|ipad|ipod/i.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  if (ios) addEventListener('load', button);
})();
