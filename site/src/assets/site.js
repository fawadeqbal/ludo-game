// The theme. ?theme=midnight&mode=dark tries another one in this tab only, for the admin panel's Try it button.
// The browser's own bar takes the colour of the header.
(() => {
  const css = document.getElementById('theme'), bar = document.querySelector('meta[name=theme-color]'), q = new URLSearchParams(location.search);
  const paint = () => { const c = getComputedStyle(document.documentElement).getPropertyValue('--red').trim(); if (c && bar) bar.content = c; };
  let ask = null;
  try {
    if (q.has('theme')) sessionStorage.setItem('gn.theme', new URLSearchParams({board: q.get('theme'), mode: q.get('mode') || 'light'}));
    ask = sessionStorage.getItem('gn.theme');
  } catch {}
  if (css && ask) { css.addEventListener('load', paint); css.href = '/theme.css?' + ask; }
  paint();
  matchMedia('(prefers-color-scheme:dark)').addEventListener('change', paint);
})();

// Close the phone menu when a link in it is tapped or Escape is pressed.
(() => {
  const m = document.querySelector('.mnav');
  if (!m) return;
  m.addEventListener('click', e => { if (e.target.closest('a')) m.open = false; });
  document.addEventListener('keydown', e => { if (e.key === 'Escape') m.open = false; });
  document.addEventListener('click', e => { if (m.open && !m.contains(e.target)) m.open = false; });
})();

// The phone in the hero: tap a name to see that screen.
document.querySelectorAll('[data-tour]').forEach(t => t.addEventListener('click', e => {
  const b = e.target.closest('[data-show]'); if (!b) return;
  t.querySelectorAll('[data-show]').forEach(x => {
    const on = x === b; x.setAttribute('aria-pressed', on);
    const im = document.getElementById(x.dataset.show); im.hidden = !on;
  });
}));

// Two dice to try, by Double six's rule: 6+6 rolls again and adds up, and three in a row cancel the roll.
document.querySelectorAll('[data-try]').forEach(el => {
  const dice = el.querySelector('.dice'), say = el.querySelector('.trysay'), sum = el.querySelector('.trysum');
  let chain = [], busy = false;
  const one = () => { const b = new Uint8Array(1); do crypto.getRandomValues(b); while (b[0] > 251); return 1 + b[0] % 6; };
  dice.addEventListener('click', () => {
    if (busy) return; busy = true;
    const [a, b] = [one(), one()], still = matchMedia('(prefers-reduced-motion:reduce)').matches;
    dice.classList.add('rolling'); say.textContent = 'Rolling…';
    setTimeout(() => dice.querySelectorAll('.die').forEach((d, i) => { d.dataset.n = [a, b][i]; }), still ? 0 : 260);
    setTimeout(() => {
      dice.classList.remove('rolling'); busy = false; chain.push([a, b]);
      const total = chain.flat().reduce((x, y) => x + y, 0), line = chain.map(c => c.join(' + ')).join('  ·  ');
      if (a + b === 12 && chain.length === 3) { say.textContent = 'Three double sixes. Cancelled!'; sum.textContent = line + '  =  0'; chain = []; }
      else if (a + b === 12) { say.textContent = 'Double six! Roll again.'; sum.textContent = line + ' so far'; }
      else { say.textContent = `You rolled ${total}. Tap to go again.`; sum.textContent = chain.length > 1 ? line + '  =  ' + total : ''; chain = []; }
    }, still ? 0 : 560);
  });
});

// The bar with Play and Get the app shows on a phone when the page's first buttons are out of view, and leaves at the footer.
(() => {
  const bar = document.querySelector('.bar'), first = document.querySelector('main .ctas'), foot = document.querySelector('.foot .fcta');
  if (!bar || !('IntersectionObserver' in window)) return;
  document.body.classList.add('hasbar');
  const seen = new Map(), io = new IntersectionObserver(es => { es.forEach(e => seen.set(e.target, e.isIntersecting || (e.target === first && e.boundingClientRect.top > 0))); bar.classList.toggle('on', ![...seen.values()].some(Boolean)); });
  [first, foot].forEach(x => x && io.observe(x));
})();

// The Android app. /api/app says whether there is one to download, and its version. On an Android phone every
// "Get the app" button then downloads the newest APK; everywhere else it opens the download page, which has a QR code.
(() => {
  const android = /Android/i.test(navigator.userAgent), page = document.querySelector('[data-get]');
  if (!android && !page) return;
  fetch('/api/app').then(r => r.ok ? r.json() : null).then(d => {
    const app = d && d.android; if (!app) return;
    if (page) {
      document.querySelectorAll('[data-get]').forEach(x => { x.hidden = x.dataset.get !== 'on'; });
      const mb = app.size ? `${(app.size / 1048576).toFixed(app.size < 10485760 ? 1 : 0)} MB` : '', day = app.date && new Date(app.date);
      document.querySelector('.getmeta').textContent = [app.version && `Version ${app.version}`, mb, day && !isNaN(day) && day.toLocaleDateString('en-GB', {day: 'numeric', month: 'long', year: 'numeric'})].filter(Boolean).join(' · ');
    }
    if (android) document.querySelectorAll('[data-app]').forEach(a => { a.href = '/get/android/'; a.dataset.apk = a.dataset.app; const s = a.querySelector('span'); if (s) s.textContent = 'Download app'; });
  }).catch(() => {});
})();

// Our own visit counter (admin panel → Website). No cookies and no third parties: a random visitor id and the
// current visit live in this browser's local storage. Page views, "Play" clicks, app downloads and time on the site go to
// /api/e as small beacons. ?notrack=1 stops counting this browser (for the team's own visits), ?notrack=0 starts it again.
(() => {
  const S = document.currentScript, GAME = (S && S.dataset.game) || 'https://gamenight.fawadiqbal.dev/';
  const ls = {get: k => { try { return localStorage.getItem(k); } catch { return null; } },
    set: (k, v) => { try { v === null ? localStorage.removeItem(k) : localStorage.setItem(k, v); } catch {} }};
  const flag = new URLSearchParams(location.search).get('notrack');
  if (flag === '1') ls.set('gn.notrack', '1');
  if (flag === '0') ls.set('gn.notrack', null);
  if (ls.get('gn.notrack') === '1' || navigator.webdriver) return;
  const rid = p => { const b = new Uint8Array(12); crypto.getRandomValues(b); return p + Array.from(b, x => (x % 36).toString(36)).join(''); };
  let u = ls.get('gn.visitor');
  if (!u || !/^[A-Za-z0-9_-]{8,40}$/.test(u)) { u = rid('u_'); ls.set('gn.visitor', u); }
  const now = Date.now();
  let v = null; try { v = JSON.parse(ls.get('gn.visit')); } catch {}
  const isNew = !v || typeof v.id !== 'string' || now - v.last > 30 * 60e3;   // a visit ends after 30 idle minutes
  v = isNew ? {id: rid('v_'), start: now, last: now} : {...v, last: now};
  ls.set('gn.visit', JSON.stringify(v));
  const send = e => {
    const body = JSON.stringify({...e, v: v.id, u});
    try { if (navigator.sendBeacon && navigator.sendBeacon('/api/e', new Blob([body], {type: 'text/plain'}))) return; } catch {}
    fetch('/api/e', {method: 'POST', body, keepalive: true, headers: {'content-type': 'text/plain'}}).catch(() => {});
  };
  send({k: 'view', p: location.pathname + (isNew ? location.search : ''), ...(isNew && document.referrer ? {r: document.referrer} : {}), l: navigator.language});
  const onClick = ev => {
    const a = ev.target.closest && ev.target.closest('a[href]');
    if (a && a.dataset.apk) {
      ls.set('gn.visit', JSON.stringify({...v, last: Date.now()}));
      return send({k: 'download', p: location.pathname, b: a.dataset.apk, t: 'android'});
    }
    if (!a || !a.href.startsWith(GAME)) return;
    const where = a.closest('header') ? 'header' : a.closest('footer') ? 'footer' : 'page';
    const b = /^[a-z0-9_]{1,40}$/.test(a.dataset.cta || '') ? a.dataset.cta : where + '_play';
    const hash = (a.hash || '').replace(/^#\/?/, '').split('/')[0];
    ls.set('gn.visit', JSON.stringify({...v, last: Date.now()}));
    send({k: 'click', p: location.pathname, b, t: hash ? '#/' + hash : '/'});
  };
  document.addEventListener('click', onClick, true);
  document.addEventListener('auxclick', e => { if (e.button === 1) onClick(e); }, true);
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') send({k: 'leave', p: location.pathname, s: Math.round((Date.now() - v.start) / 1000)});
  });
})();
