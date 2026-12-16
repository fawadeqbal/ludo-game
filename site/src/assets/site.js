// Close the phone menu when a link in it is tapped or Escape is pressed.
(() => {
  const m = document.querySelector('.mnav');
  if (!m) return;
  m.addEventListener('click', e => { if (e.target.closest('a')) m.open = false; });
  document.addEventListener('keydown', e => { if (e.key === 'Escape') m.open = false; });
  document.addEventListener('click', e => { if (m.open && !m.contains(e.target)) m.open = false; });
})();

// Our own visit counter (admin panel → Website). No cookies and no third parties: a random visitor id and the
// current visit live in this browser's local storage. Page views, "Play" clicks and time on the site go to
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
    if (!a || !a.href.startsWith(GAME)) return;
    const where = a.closest('header') ? 'header' : a.closest('footer') ? 'footer' : 'page';
    const b = /^[a-z0-9_]{1,40}$/.test(a.dataset.cta || '') ? a.dataset.cta : where + '_play';
    const hash = (a.hash || '').replace(/^#\/?/, '').split('/')[0];
    ls.set('gn.visit', JSON.stringify({...v, last: Date.now()}));
    send({k: 'click', p: location.pathname, b, t: hash ? '#/' + hash : '/'});
  };
  document.addEventListener('click', onClick, true);
  document.addEventListener('auxclick', onClick, true);
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') send({k: 'leave', p: location.pathname, s: Math.round((Date.now() - v.start) / 1000)});
  });
})();
