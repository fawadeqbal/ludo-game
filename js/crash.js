// Game Night: crash reports. Catches errors on the page from the very start and hands them to app.js, which
// sends them to public.log_client_error once a player is signed in (see supabase/migrations/0022_client_errors.sql).
// At most 5 reports per page load, each one once, never while offline. Bump VERSION with CACHE in sw.js.
(() => {
  const VERSION = 'gn-v21';
  const MAX = 5;
  // Errors that say nothing useful: lost connections, cancelled requests, browser extensions, other sites' scripts.
  const NOISE = /^(Script error\.?|ResizeObserver loop.*)$|Failed to fetch|NetworkError|Load failed|network connection was lost|AbortError|The operation was aborted|chrome-extension:|moz-extension:|safari-extension:/i;
  const q = [], seen = new Set();
  let sent = 0, send = null, busy = false;
  const cut = (s, n) => s == null ? null : String(s).slice(0, n);
  function add(r) {
    if (!r || !r.message) return;
    const msg = String(r.message);
    if (NOISE.test(msg) || NOISE.test(r.source || '') || NOISE.test(r.stack || '')) return;
    const key = msg.slice(0, 200) + '|' + (r.source || '') + '|' + (r.line || 0);
    if (seen.has(key) || sent + q.length >= MAX) return;
    seen.add(key);
    q.push({message: cut(msg, 500), source: cut(r.source, 300), line: r.line | 0 || null, col: r.col | 0 || null, stack: cut(r.stack, 2000), at: Date.now()});
    flush();
  }
  async function flush() {
    if (!send || busy || !q.length || navigator.onLine === false) return;
    busy = true;
    try {
      while (q.length) {
        const ok = await send(q[0]).catch(() => false);
        if (!ok) break;                 // not signed in yet, or no connection: try again later
        q.shift(); sent++;
      }
    } finally { busy = false; }
  }
  window.addEventListener('error', e => {
    if (e.target && e.target !== window) return;   // a picture or file that failed to load, not a code error
    add({message: e.message || (e.error && e.error.message) || 'Error', source: e.filename, line: e.lineno, col: e.colno, stack: e.error && e.error.stack});
  });
  window.addEventListener('unhandledrejection', e => {
    const r = e.reason;
    add({message: 'Unhandled: ' + (r && r.message || (typeof r === 'string' ? r : 'promise rejected')), stack: r && r.stack});
  });
  window.addEventListener('online', flush);
  window.GN_CRASH = {
    version: VERSION,
    report: (err, where) => add({message: (where ? where + ': ' : '') + (err && err.message || String(err)), stack: err && err.stack}),
    setSender: fn => { send = fn; flush(); },
    flush,
  };
})();
