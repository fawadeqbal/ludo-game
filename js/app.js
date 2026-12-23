// Game Night: sign in, games hub, rooms, lobby and live play on Supabase.
{
const cfg = window.GAME_NIGHT_CONFIG || {};
const $ = (s, r = document) => r.querySelector(s);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const COLORS = ['#2ec4b6','#ffc94d','#ff8fa3','#8ecae6','#b9e769','#f4a261','#cdb4db','#ffd6a5','#a0e7e5','#ffadad','#caffbf','#bdb2ff'];
const app = $('#app');
const GAMES = window.GAMES || {};
let sb = null, user = null, sound = true, ac = null, R = null, RP = null, SEEN_ID = null;

try {
  if (cfg.supabaseUrl && cfg.supabaseKey && window.supabase)
    sb = window.supabase.createClient(cfg.supabaseUrl, cfg.supabaseKey, {auth: {persistSession: true, autoRefreshToken: true, detectSessionInUrl: true}});
} catch (e) { console.error(e); }

/* ---------- small helpers ---------- */
// Avatar: the player's photo when they have one, otherwise their initial on a colour.
const AVS = new Map();
// Frames, titles and dice skins of players (from public.profile_cosmetics), shown next to their names.
const COS = new Map(); let COS_OK = true;
const TITLES = {rookie: 'Rookie', regular: 'Regular', veteran: 'Veteran', winner: 'Winner', royalty: 'Dice royalty', loyal: 'Loyal', finalist: 'Finalist', champion: 'Champion', roller: 'High roller', collector: 'Collector', legend: 'Legend'};
const titleOf = uid => { const c = COS.get(uid); if (!c || !c.title || c.title === 'none') return ''; return c.title === 'champion' && c.champs > 1 ? `${c.champs}x Champion` : TITLES[c.title] || ''; };
const ttl = uid => uid ? `<small class="ptitle" data-tt="${esc(uid)}" hidden></small>` : '';
const avUrl = path => sb.storage.from('avatars').getPublicUrl(path).data.publicUrl;
const av = (i, n, uid) => { const ph = uid && AVS.get(uid); return `<span class="av${ph ? ' ph' : ''}" style="background:${COLORS[(i || 0) % COLORS.length]}"${uid ? ` data-uid="${esc(uid)}"` : ''}>${esc(((n || '?').trim()[0] || '?').toUpperCase())}${ph ? `<img src="${esc(avUrl(ph))}" data-p="${esc(ph)}" alt="" decoding="async" onerror="this.parentNode.classList.remove('ph');this.remove()">` : ''}</span>`; };
let avQ = new Set(), avT = null;
function paintAvatars(root = document) {
  root.querySelectorAll('.av[data-uid]').forEach(el => {
    const id = el.dataset.uid;
    if (!AVS.has(id)) { avQ.add(id); return; }
    const ph = AVS.get(id), img = el.querySelector('img');
    if (ph && (!img || img.dataset.p !== ph)) { el.classList.add('ph'); el.querySelector('img')?.remove(); const m = document.createElement('img'); m.alt = ''; m.decoding = 'async'; m.dataset.p = ph; m.src = avUrl(ph); m.onerror = () => { m.remove(); el.classList.remove('ph'); }; el.appendChild(m); }
    if (!ph && img) { img.remove(); el.classList.remove('ph'); }
    const c = COS.get(id), fr = c && c.frame && c.frame !== 'none' ? 'fr-' + c.frame : '';
    if (el.dataset.fr !== fr) { if (el.dataset.fr) el.classList.remove(el.dataset.fr); if (fr) el.classList.add(fr); el.dataset.fr = fr; }
  });
  root.querySelectorAll('[data-tt]').forEach(el => { const c = COS.get(el.dataset.tt), t = [c && c.club ? `[${c.club}]` : '', titleOf(el.dataset.tt)].filter(Boolean).join(' '); if (!COS.has(el.dataset.tt)) avQ.add(el.dataset.tt); if (el.textContent !== t) el.textContent = t; el.hidden = !t; });
  if (avQ.size && !avT) avT = setTimeout(async () => {
    const ids = [...avQ].slice(0, 300); ids.forEach(i => avQ.delete(i)); avT = null;
    if (!sb || !user) return;
    const real = ids.filter(i => !window.CPU?.isBot(i));
    const [{data, error}, cos] = await Promise.all([sb.rpc('profile_avatars', {p_ids: real}), COS_OK ? sb.rpc('profile_cosmetics', {p_ids: real}) : {data: null}]);
    if (cos.error) COS_OK = false;
    ids.forEach(i => { if (!COS.has(i)) COS.set(i, null); });
    (cos.data || []).forEach(r => COS.set(r.user_id, r));
    if (error) { ids.forEach(i => AVS.set(i, null)); paintAvatars(); return; }
    ids.forEach(i => AVS.set(i, null)); (data || []).forEach(r => AVS.set(r.user_id, r.avatar_path));
    paintAvatars();
  }, 40);
}
new MutationObserver(() => { clearTimeout(paintAvatars.t); paintAvatars.t = setTimeout(() => paintAvatars(), 30); }).observe(document.body, {childList: true, subtree: true});
const nameOf = u => (u?.user_metadata?.name || '').trim() || (u?.email || 'Player').split('@')[0];
// Tap a player (anything marked data-prof) to open their profile. Buttons and links inside keep their own job.
document.addEventListener('click', e => {
  const el = e.target.closest('[data-prof]'); if (!el || !user) return;
  const ctl = e.target.closest('button, a, input, label, select');
  if (ctl && ctl !== el && el.contains(ctl)) return;
  e.preventDefault(); go('#/u/' + el.dataset.prof);
});
document.addEventListener('keydown', e => { if ((e.key === 'Enter' || e.key === ' ') && e.target.matches?.('[data-prof]')) { e.preventDefault(); e.target.click(); } });
/* ---------- history: Back walks up a tree to home ---------- */
// Every history entry carries its depth in the app (n) and the address it came from (p). Back (the arrow, the phone's
// button or a swipe) steps one screen up the path you took from home. The path never holds the same screen twice:
// opening a screen that's already on it (home included) steps back to it instead of piling a new entry on top, so Back
// can't bounce between two screens and always reaches home in as many presses as the path is long.
// A screen opened straight from a link has nowhere earlier in the app to go, so its arrow goes to the screen's parent.
// Sheets get an entry of their own on top of their screen's, so Back closes the sheet first.
let NAV = 0, LASTHASH = location.hash, POP = null, ROUTED = '';
// PATH[n]: the address at depth n in this tab, kept for the tab so a reload keeps it.
let PATH = [];
try { const a = JSON.parse(sessionStorage.getItem('gn_path') || '[]'); if (Array.isArray(a)) PATH = a.map(x => typeof x === 'string' ? x : ''); } catch (e) {}
function keepPath(fresh) {
  if (fresh) PATH.length = NAV;
  while (PATH.length < NAV) PATH.push('');
  PATH[NAV] = location.hash;
  try { sessionStorage.setItem('gn_path', JSON.stringify(PATH.slice(0, 80))); } catch (e) {}
}
(() => { const s = history.state; if (s && s.n != null) { NAV = s.n; if (s.sh) history.replaceState({n: s.n, p: s.p}, ''); } else { history.replaceState({n: 0}, ''); PATH = []; } keepPath(); })();
const SHEETS = []; let SHEET_ID = 0;
// Screens whose tabs change the address: every tab is the same screen on the path.
const TABBED = ['activities', 'shop', 'store', 'notifications', 'open', 'season', 'quick', 'daily'];
function screenKey(h) {
  const [a, b] = String(h || '').replace(/^#\/?/, '').split('/');
  return !a ? '' : TABBED.includes(a) ? (a === 'daily' ? 'activities' : a) : a + '/' + (b || '').toLowerCase();
}
// Where a screen already sits on the path below this one (0 is the first screen), or -1.
function onPath(h) { const k = screenKey(h); for (let i = 0; i < NAV; i++) if (screenKey(PATH[i]) === k) return i; return -1; }
// Runs first on every move through history: new entries get their depth, old ones bring theirs back.
function stamp() {
  const s = history.state;
  if (s && s.n != null) { NAV = s.n; keepPath(); }
  else { NAV++; history.replaceState({n: NAV, p: LASTHASH}, ''); keepPath(true); }
  LASTHASH = location.hash;
}
window.addEventListener('hashchange', stamp);
window.addEventListener('popstate', () => {
  const was = NAV, s = history.state || {}; stamp();
  // Back from a sheet's entry closes the sheets above where we are now.
  for (let i = SHEETS.length - 1; i >= 0; i--) if (SHEETS[i].id > (s.sh || 0)) SHEETS[i].close(true);
  // Stepping back to a screen on the path (see go): keep going until we're there, then show it.
  if (POP) {
    if (NAV > POP.n) return history.go(POP.n - NAV);
    const h = POP.h; POP = null;
    if (h != null && location.hash !== h) { history.replaceState({n: NAV, p: s.p}, '', h); LASTHASH = location.hash; keepPath(); }
    ROUTED = ''; return onNav();
  }
  // An entry left behind by a sheet that's gone: step over it in the same direction.
  if (s.sh && !SHEETS.some(x => x.id === s.sh) && s.n < was) history.back();
});
// Routes once per entry: a real hashchange that follows one we already handled does nothing.
function onNav() {
  if (POP) return;
  const k = (history.state?.n ?? '') + location.hash; if (k === ROUTED) return;
  ROUTED = k; keepPath(); route(); setTimeout(liveTrack, 0); setTimeout(noteSeen, 300);
}
// Change the address without a new entry, and tell everything listening that the screen changed.
function replaceHash(h, n) {
  const s = history.state || {}, old = location.href;
  history.replaceState({n: n ?? s.n ?? NAV, p: n != null ? LASTHASH : s.p}, '', h); if (n != null) NAV = n;
  LASTHASH = location.hash; keepPath(n != null); ROUTED = '';
  window.dispatchEvent(new HashChangeEvent('hashchange', {oldURL: old, newURL: location.href}));
}
// Step back to depth n (and show h there), passing over an open sheet's entry too.
function popTo(n, h, extra = 0) {
  const steps = NAV - n + extra;
  if (steps <= 0) return replaceHash(h);
  const tok = POP = {n, h}; history.go(-steps);
  // If the browser never gets there (no such entry), show where we are rather than wait forever.
  setTimeout(() => { if (POP === tok) { POP = null; ROUTED = ''; onNav(); } }, 1500);
}
// go(h) opens a screen. how: 'replace' swaps the current entry (a redirect, or a form that's done), 'up' leaves a screen
// that's finished for its parent, 'root' starts again from the first screen (leaving a game, signing out).
function go(h, how) {
  const s = history.state || {}, onSheet = !!s.sh, live = onSheet && SHEETS.some(x => x.id === s.sh);
  // A sheet that's just been closed leaves its entry for a moment: whatever opens next takes it over.
  if (onSheet && !live) history.replaceState({n: s.n ?? NAV, p: s.p}, '');
  if (location.hash === h && !onSheet) return route();
  const extra = onSheet ? 1 : 0;
  if (how === 'root' || !screenKey(h)) return popTo(0, h, extra);
  // Already on the path: step back to it, so no screen is ever on the path twice.
  const i = onPath(h); if (i >= 0) return popTo(i, h, extra);
  // Another tab of this screen.
  if (screenKey(h) === screenKey(location.hash)) return extra ? popTo(NAV, h, 1) : replaceHash(h);
  if (how === 'replace' || how === 'up') return replaceHash(h, onSheet ? NAV + 1 : undefined);
  // From a sheet the new screen takes the sheet's entry, one level above the screen under it.
  if (onSheet) return replaceHash(h, NAV + 1);
  location.hash = h;
}
// A screen that turns out to be another one (a room you're already in, a code that's a tournament): swap this entry
// for it, or step back to it when it's already on the path.
function redirect(h) { const i = onPath(h); return i >= 0 ? popTo(i, h) : replaceHash(h); }
// The back arrow: the previous screen when there is one in the app, otherwise the screen's parent.
function goBack(fallback = '#/') { if (NAV > 0) history.back(); else replaceHash(fallback); }
document.addEventListener('click', e => {
  if (e.defaultPrevented || e.button > 0 || e.metaKey || e.ctrlKey || e.shiftKey) return;
  const a = e.target.closest('a[href^="#/"]'); if (!a || a.target || a.hasAttribute('download')) return;
  e.preventDefault();
  if (a.hasAttribute('data-hist')) return goBack(a.getAttribute('href'));
  go(a.getAttribute('href'));
});
// ---------- end of history
// full: the whole element acts as a link. Rows that hold their own buttons get the tap only.
const profAttr = (uid, full = true) => !uid || isBot(uid) ? '' : full ? ` data-prof="${esc(uid)}" tabindex="0" role="link"` : ` data-prof="${esc(uid)}"`;
const base = () => location.origin + location.pathname;
// Shared links go through the website, so their previews name the player and game (site/ in this repo).
const SITE = ((window.GAME_NIGHT_CONFIG || {}).siteUrl || '').replace(/\/+$/, '');
const shareUrl = (sitePath, hash) => SITE ? `${SITE}/${sitePath}/` : base() + '#/' + hash;
const inviteLink = code => shareUrl('join/' + code, 'join/' + code);
// The bar at the top of every screen but home: a back arrow, the screen's title and, where it matters, your coins.
const backLink = (href = '#/', label = 'Back') => `<header class="sbar"><a class="back" href="${href}" data-hist aria-label="Back"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M15 5l-7 7 7 7"/></svg><span class="bl">${label}</span></a><div class="sbt"></div><div class="sba"></div></header>`;
const crown = `<svg class="crown" viewBox="0 0 84 60" aria-hidden="true"><path d="M8 50 4 14l20 16L42 4l18 26 20-16-4 36z" fill="#ffc94d" stroke="#b8862a" stroke-width="3" stroke-linejoin="round"/><rect x="8" y="48" width="68" height="9" rx="3" fill="#e0a92c"/><circle cx="42" cy="34" r="6" fill="#c42a40"/><circle cx="22" cy="40" r="4" fill="#2ec4b6"/><circle cx="62" cy="40" r="4" fill="#2ec4b6"/></svg>`;
const waIcon = `<svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M12 2a10 10 0 0 0-8.6 15.1L2 22l5-1.3A10 10 0 1 0 12 2zm0 18.2a8.2 8.2 0 0 1-4.2-1.2l-.3-.2-3 .8.8-2.9-.2-.3A8.2 8.2 0 1 1 12 20.2zm4.5-6.1c-.2-.1-1.5-.7-1.7-.8s-.4-.1-.6.1-.7.8-.8 1-.3.2-.5.1a6.7 6.7 0 0 1-3.3-2.9c-.2-.4.2-.4.7-1.3.1-.2 0-.3 0-.4l-.8-1.8c-.2-.5-.4-.4-.6-.4h-.5a1 1 0 0 0-.7.3 3 3 0 0 0-.9 2.2 5.2 5.2 0 0 0 1.1 2.7 11.8 11.8 0 0 0 4.5 4c1.7.7 2.3.8 3.2.6a2.7 2.7 0 0 0 1.8-1.2 2.2 2.2 0 0 0 .2-1.3c-.1-.1-.3-.2-.5-.3z"/></svg>`;

// Titles for screens whose page has no big heading of its own.
const SCREEN_TITLE = {profile: 'Profile', new: 'New room', join: 'Join a game', room: 'Room', u: 'Player', game: 'Scorecard', replay: 'Replay', clip: 'Share a clip', tnew: 'New tournament',
  t: 'Tournament', cpu: 'Vs computer', quick: 'Quick match', add: 'Add friend', save: 'Your account', club: 'Club', cj: 'Join club', watch: 'Watching',
  play: 'Choose a game', leaderboard: 'Leaderboard', reset: 'New password', ranked: 'Ranked', season: 'Season', fair: 'Fair dice'};
// Runs after every screen draws: the full top bar shows on home only, and the page's heading and coins move up into the slim bar.
function chrome() {
  const {a} = parse();
  document.body.dataset.screen = !sb ? 'setup' : !user ? 'auth' : (a || 'home');
  document.body.classList.toggle('ingame', !!app.querySelector(':scope > #gv'));
  const bar = app.querySelector(':scope > .sbar'); if (!bar || bar.dataset.ok) return;
  bar.dataset.ok = '1';
  const slot = bar.querySelector('.sbt'), acts = bar.querySelector('.sba');
  const h = app.querySelector('h1.sech');
  if (h) {
    const box = h.parentElement; h.removeAttribute('style'); h.classList.add('sbt'); slot.replaceWith(h);
    const w = box && box.querySelector(':scope > .wallink'); if (w) acts.appendChild(w);
    if (box && box !== app && !box.children.length && !box.textContent.trim()) box.remove();
    // What's left beside the heading is the page's actions: one tidy row of equal buttons.
    else if (box && box !== app && !box.classList.contains('page') && [...box.children].every(x => x.matches('a,button'))) { box.removeAttribute('style'); box.classList.add('pacts'); }
  } else if (a === 'room' && R && quickOn(R.room)) slot.textContent = R.room.kind === 'ranked' ? 'Ranked' : 'Quick match';
  else if (SCREEN_TITLE[a]) slot.textContent = SCREEN_TITLE[a];
  app.querySelectorAll(':scope > [data-bar]').forEach(x => acts.appendChild(x));
  bar.classList.toggle('t', !!(h || SCREEN_TITLE[a]));
}
new MutationObserver(chrome).observe(app, {childList: true});
window.addEventListener('hashchange', () => setTimeout(chrome, 0));

/* ---------- feedback: one toast, busy buttons, loading placeholders, states, offline, taps ---------- */
// toast(text, kind): kind is 'ok', 'err' or 'info'. Without a kind, a few words tell success apart.
const TOAST_ICON = {ok: '✓', err: '!', info: 'i'};
const OK_WORDS = /\b(saved|copied|sent|added|removed|claimed|bought|joined|done|ready|updated|unlocked|equipped|welcome|confirmed|friends now)\b/i;
function toast(t, kind) {
  t = String(t ?? '');
  if (isGuest() && /^(Save your progress|Guests play at free tables)/.test(t)) return saveSheet(t);
  const k = kind || (OK_WORDS.test(t) ? 'ok' : 'info'), el = $('#toast');
  el.className = 'toast t-' + k; el.setAttribute('role', k === 'err' ? 'alert' : 'status');
  el.innerHTML = `<span class="ti" aria-hidden="true">${TOAST_ICON[k]}</span><span class="tt"></span>`; el.lastChild.textContent = t;
  void el.offsetWidth; el.classList.add('on');
  if (k === 'err') buzz(30);
  clearTimeout(toast.h); toast.h = setTimeout(() => el.classList.remove('on'), k === 'err' ? 3600 : 2400);
}
// Grey placeholder rows and tiles that shimmer while a list or page loads.
const SK = {
  row: () => '<div class="sk-row"><i class="sk-av"></i><span><i class="sk-l"></i><i class="sk-l s"></i></span></div>',
  rows: (n = 4) => `<div class="skel" aria-busy="true" role="status" aria-label="Loading">${Array.from({length: n}, SK.row).join('')}</div>`,
  li: (n = 4) => Array.from({length: n}, () => `<li class="skli" aria-hidden="true">${SK.row()}</li>`).join('') + '<li class="sr">Loading…</li>',
  tiles: (n = 6) => `<div class="skel sk-tiles" aria-busy="true" role="status" aria-label="Loading">${Array.from({length: n}, () => '<i class="sk-tile"></i>').join('')}</div>`,
  page: () => `<div class="skel sk-page" aria-busy="true" role="status" aria-label="Loading"><i class="sk-hero"></i>${Array.from({length: 3}, SK.row).join('')}</div>`
};
// The full-screen loader for opening a room, a match, a player: two dice and a line of text.
const opening = text => `<div class="loading" role="status"><div class="dload" aria-hidden="true"><i></i><i></i></div><p>${esc(text)}</p></div>`;
// Error and empty states. An error offers Try again, which draws the page again (or runs retry).
const RETRY = new Map(); let RETRY_N = 0;
function stateBox(kind, text, retry, tag = 'div') {
  const id = retry ? 'r' + (++RETRY_N) : ''; if (retry) { RETRY.set(id, retry); if (RETRY.size > 30) RETRY.delete(RETRY.keys().next().value); }
  const icon = {error: '⚠️', empty: '🎲', offline: '📡'}[kind] || 'ℹ️';
  return `<${tag} class="state st-${kind}" role="${kind === 'error' ? 'alert' : 'status'}"><span class="sti" aria-hidden="true">${icon}</span><p>${esc(text)}</p>${kind === 'error' || kind === 'offline' ? `<button class="btn soft" type="button" data-retry="${id}">Try again</button>` : ''}</${tag}>`;
}
// A request that takes too long (a stalled connection, a sign-in refresh that never ends) gives up with an error
// instead of leaving a screen on its loading skeleton for ever. Throws become errors too.
const slow = (p, ms = 12000) => Promise.race([Promise.resolve(p).catch(e => ({data: null, error: e || {message: 'Something went wrong'}})),
  new Promise(r => setTimeout(() => r({data: null, error: {message: 'This is taking too long. Check your connection and try again.', code: 'TIMEOUT'}}), ms))]);
const errState = (e, retry, tag) => stateBox(navigator.onLine === false ? 'offline' : 'error', navigator.onLine === false ? "You're offline. Connect and try again." : errMsg(e), retry, tag);
document.addEventListener('click', e => {
  const b = e.target.closest('[data-retry]'); if (!b) return;
  e.preventDefault(); const fn = RETRY.get(b.dataset.retry);
  busy(b, true, 'Trying again…'); setTimeout(() => { if (fn) fn(); else route(); }, 150);
});
// Settings kept on this phone: sound pack (classic, stadium or quiet) and haptics (vibration) on or off.
const PREF = {get: (k, d) => { try { return localStorage.getItem('gn_' + k) ?? d; } catch (e) { return d; } }, set: (k, v) => { try { localStorage.setItem('gn_' + k, v); } catch (e) {} }};
// Lighter drawing for slower phones (html.lite in the css): no looping glows, no wood grain or drop shadows, no blur behind bars.
// 'auto' (the default) switches it on for a phone with little memory, or after a game here stutters; Settings can force it on or off.
const LITE = (() => {
  const d = document.documentElement;
  const pick = () => { const v = PREF.get('gfx', 'auto'); return v === 'lite' || v === 'full' ? v : 'auto'; };
  const weak = () => (navigator.deviceMemory > 0 && navigator.deviceMemory <= 2) || PREF.get('gfxslow', '') === '1';
  const on = () => pick() === 'lite' || (pick() === 'auto' && weak());
  const apply = () => d.classList.toggle('lite', on());
  // Watch about 15 seconds of the first game on this page. Many late frames mean this phone can't keep up.
  let raf = 0, done = false;
  function watch() {
    if (done || raf || pick() !== 'auto' || on() || !window.requestAnimationFrame) return;
    let last = 0, seen = 0, frames = 0, slow = 0, skip = performance.now() + 1500;
    const step = now => {
      raf = 0;
      if (done || !document.body.classList.contains('ingame')) return;
      if (document.hidden || now < skip) last = 0;
      else {
        if (last) { const dt = now - last; if (dt < 700) { seen += dt; frames++; if (dt > 50) slow++; } }
        last = now;
      }
      if (seen >= 15000) {
        done = true;
        if (seen / frames > 26 || slow / frames > .06) { PREF.set('gfxslow', '1'); apply(); }
        return;
      }
      raf = requestAnimationFrame(step);
    };
    raf = requestAnimationFrame(step);
  }
  apply();
  return {on, pick, set(v) { PREF.set('gfx', v); if (v === 'full') PREF.set('gfxslow', ''); apply(); }, watch};
})();
// Bring the player whose turn it is into view in the strip of players, without moving the page itself.
function stripTo(s) {
  const o = s && s.querySelector('.sp.on'); if (!o || s.scrollWidth <= s.clientWidth + 2) return;
  const l = s.scrollLeft + o.getBoundingClientRect().left - s.getBoundingClientRect().left - (s.clientWidth - o.offsetWidth) / 2;
  const x = Math.max(0, Math.min(s.scrollWidth - s.clientWidth, Math.round(l)));
  if (Math.abs(x - s.scrollLeft) > 2) s.scrollTo({left: x, behavior: LITE.on() ? 'auto' : 'smooth'});
}
// Light or dark. 'system' follows the phone. The choice is kept on this phone, and the <head> of the
// page puts it on before anything draws, so there's no flash. Colours themselves come from css/theme.css.
const THEME = (() => {
  const d = document.documentElement, mq = window.matchMedia ? matchMedia('(prefers-color-scheme: dark)') : {matches: false};
  const SUN = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" aria-hidden="true"><circle cx="12" cy="12" r="4.2"/><path d="M12 2.5v2.2M12 19.3v2.2M2.5 12h2.2M19.3 12h2.2M5.3 5.3l1.6 1.6M17.1 17.1l1.6 1.6M5.3 18.7l1.6-1.6M17.1 6.9l1.6-1.6"/></svg>';
  const MOON = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M20 14.5A8.5 8.5 0 0 1 9.5 4a8.5 8.5 0 1 0 10.5 10.5z"/></svg>';
  const mode = () => { const m = PREF.get('mode', 'system'); return m === 'light' || m === 'dark' ? m : 'system'; };
  const dark = () => mode() === 'dark' || (mode() === 'system' && mq.matches);
  function paint() {
    const m = mode();
    if (m === 'system') delete d.dataset.mode; else d.dataset.mode = m;
    // The phone's status bar takes the colour of the page behind it, so it matches the board and the mode.
    requestAnimationFrame(() => { const c = getComputedStyle(document.body).backgroundColor; if (c) document.querySelectorAll('meta[name=theme-color]').forEach(x => { x.content = c; }); });
    const b = document.getElementById('thm');
    if (b) { const k = dark(); b.innerHTML = k ? SUN : MOON; b.setAttribute('aria-pressed', String(k)); b.title = k ? 'Switch to light mode' : 'Switch to dark mode'; b.setAttribute('aria-label', b.title); }
    document.querySelectorAll('#smd [data-m]').forEach(x => x.setAttribute('aria-pressed', String(x.dataset.m === m)));
  }
  if (mq.addEventListener) mq.addEventListener('change', paint);
  return {mode, dark, paint, set(m) { PREF.set('mode', m); paint(); }, toggle() { this.set(dark() ? 'light' : 'dark'); }};
})();
function buzz(p) { if (PREF.get('haptics', 'on') === 'off') return; try { navigator.vibrate && navigator.vibrate(p); } catch (e) {} }
// A crowd: shaped noise that swells and fades, like a stand cheering. Used by the Stadium pack.
function crowd(t, dur = 1.6, gain = .22) {
  const n = Math.floor(ac.sampleRate * dur), buf = ac.createBuffer(1, n, ac.sampleRate), d = buf.getChannelData(0);
  for (let i = 0; i < n; i++) d[i] = (Math.random() * 2 - 1) * (0.6 + 0.4 * Math.sin(i / ac.sampleRate * 2 * Math.PI * (3 + Math.random() * .2)));
  const src = ac.createBufferSource(), bp = ac.createBiquadFilter(), g = ac.createGain();
  src.buffer = buf; bp.type = 'bandpass'; bp.frequency.value = 1100; bp.Q.value = .6;
  g.gain.setValueAtTime(.001, t); g.gain.exponentialRampToValueAtTime(gain, t + .25); g.gain.setValueAtTime(gain, t + dur * .45); g.gain.exponentialRampToValueAtTime(.001, t + dur);
  src.connect(bp).connect(g).connect(ac.destination); src.start(t); src.stop(t + dur);
  // A few whistles on top.
  for (let k = 0; k < 2; k++) { const o = ac.createOscillator(), og = ac.createGain(), s = t + .2 + k * .35; o.type = 'sine'; o.frequency.setValueAtTime(1800, s); o.frequency.linearRampToValueAtTime(2600, s + .18); o.frequency.linearRampToValueAtTime(1900, s + .3); og.gain.setValueAtTime(.025, s); og.gain.exponentialRampToValueAtTime(.001, s + .32); o.connect(og).connect(ac.destination); o.start(s); o.stop(s + .34); }
}
// A crowd groaning "ohhh": low voices sliding down.
function groan(t, gain = .07) {
  [160, 200, 240, 130].forEach((f, i) => {
    const o = ac.createOscillator(), lp = ac.createBiquadFilter(), g = ac.createGain(), lfo = ac.createOscillator(), lg = ac.createGain();
    o.type = 'sawtooth'; o.frequency.setValueAtTime(f * 1.15, t); o.frequency.exponentialRampToValueAtTime(f * .7, t + 1.1);
    lfo.frequency.value = 5 + i; lg.gain.value = 4; lfo.connect(lg).connect(o.frequency);
    lp.type = 'lowpass'; lp.frequency.setValueAtTime(900, t); lp.frequency.exponentialRampToValueAtTime(380, t + 1.1);
    g.gain.setValueAtTime(.001, t); g.gain.exponentialRampToValueAtTime(gain, t + .12); g.gain.exponentialRampToValueAtTime(.001, t + 1.2);
    o.connect(lp).connect(g).connect(ac.destination); o.start(t); lfo.start(t); o.stop(t + 1.25); lfo.stop(t + 1.25);
  });
}
// The sound pack you put on in the locker (Arcade, Chimes), or else the one picked in Settings.
const soundPack = () => { const e = PG?.equipped?.sound; return e && e !== 'classic' ? e : PREF.get('pack', 'classic'); };
function beep(kind, force) {
  if (!sound) return;
  try {
    ac = ac || new AudioContext(); if (ac.state === 'suspended') ac.resume();
    const t = ac.currentTime, pack = force && force !== 'classic' ? force : soundPack();
    if (kind === 'tap') { const o = ac.createOscillator(), g = ac.createGain(); o.type = 'sine'; o.frequency.value = 880; g.gain.setValueAtTime(.035, t); g.gain.exponentialRampToValueAtTime(.001, t + .04); o.connect(g).connect(ac.destination); o.start(t); o.stop(t + .05); return; }
    if (pack === 'arcade' || pack === 'chimes') return packBeep(pack, kind, t);
    if (pack === 'stadium') {
      if (kind === 'six' || kind === 'win') crowd(t + .05, kind === 'win' ? 2.4 : 1.5, kind === 'win' ? .26 : .2);
      if (kind === 'bust') { groan(t); return; }
    }
    if (pack === 'quiet' && !['roll', 'tick', 'turn', 'ok'].includes(kind)) kind = 'ok';
    if (kind === 'roll') { for (let i = 0; i < 7; i++) { const o = ac.createOscillator(), g = ac.createGain(); o.type = 'square'; o.frequency.value = 180 + Math.random() * 260; g.gain.setValueAtTime(.05, t + i * .09); g.gain.exponentialRampToValueAtTime(.001, t + i * .09 + .05); o.connect(g).connect(ac.destination); o.start(t + i * .09); o.stop(t + i * .09 + .06); } return; }
    if (kind === 'tick') { const o = ac.createOscillator(), g = ac.createGain(); o.type = 'sine'; o.frequency.value = 1180; g.gain.setValueAtTime(.07, t); g.gain.exponentialRampToValueAtTime(.001, t + .09); o.connect(g).connect(ac.destination); o.start(t); o.stop(t + .1); return; }
    const notes = {six: [523, 659, 784, 1047], bust: [392, 330, 262, 196], ok: [523, 784], win: [523, 659, 784, 1047, 1319], turn: [659, 880], join: [784, 988]}[kind] || [600];
    notes.forEach((f, i) => { const o = ac.createOscillator(), g = ac.createGain(); o.type = kind === 'bust' ? 'sawtooth' : 'triangle'; o.frequency.value = f; g.gain.setValueAtTime(.08, t + i * .1); g.gain.exponentialRampToValueAtTime(.001, t + i * .1 + .25); o.connect(g).connect(ac.destination); o.start(t + i * .1); o.stop(t + i * .1 + .3); });
  } catch (e) {}
}
const PACK_NOTES = {six: [523, 659, 784, 1047], bust: [392, 330, 262, 196], ok: [523, 784], win: [523, 659, 784, 1047, 1319], turn: [659, 880], join: [784, 988], roll: [330, 392, 330, 440], tick: [1175]};
// Arcade: short 8-bit square notes, an octave up. Chimes: soft bells that ring out.
function packBeep(pack, kind, t) {
  const arc = pack === 'arcade', notes = PACK_NOTES[kind] || [600], step = arc ? .07 : .14;
  notes.forEach((f, i) => {
    const at = t + i * step, len = arc ? .09 : (kind === 'tick' ? .25 : .9);
    [[1, arc ? .05 : .07], ...(arc ? [] : [[2.76, .018]])].forEach(([m, v]) => {
      const o = ac.createOscillator(), g = ac.createGain();
      o.type = arc ? 'square' : 'sine'; o.frequency.value = f * (arc ? 2 : 1) * m;
      if (arc && kind === 'bust') o.frequency.exponentialRampToValueAtTime(f * .5, at + len);
      g.gain.setValueAtTime(v, at); g.gain.exponentialRampToValueAtTime(.0008, at + len);
      o.connect(g).connect(ac.destination); o.start(at); o.stop(at + len + .02);
    });
  });
}
function confetti() {
  if (matchMedia('(prefers-reduced-motion: reduce)').matches) return;
  // Fewer pieces on slower phones (Graphics: Smooth, or Automatic that found the phone slow).
  const n = LITE.on() ? 24 : 80;
  for (let i = 0; i < n; i++) { const c = document.createElement('i'); c.className = 'cf'; c.style.left = Math.random() * 100 + 'vw'; c.style.background = COLORS[i % COLORS.length]; c.style.animationDuration = (1.8 + Math.random() * 1.6) + 's'; c.style.animationDelay = Math.random() * .6 + 's'; document.body.appendChild(c); setTimeout(() => c.remove(), 4300); }
}
function errMsg(e) {
  const m = (e && (e.message || e.error_description || e.msg)) || String(e || 'Something went wrong');
  const t = ((e && e.code) || '') + ' ' + m;   // Supabase's error code helps tell the cases apart
  if (/Invalid login credentials/i.test(t)) return 'Wrong email or password.';
  if (/Email not confirmed/i.test(t)) return 'Please confirm your email first. Check your inbox for the link.';
  if (/already registered|already been registered|email_exists/i.test(t)) return 'That email already has an account. Sign in instead.';
  if (/identity_already_exists|already linked/i.test(t)) return 'That Google account already has a Game Night account.';
  if (/manual linking|manual_linking/i.test(t)) return "Saving with Google isn't switched on yet. Use your email instead.";
  if (/provider is not enabled|unsupported provider/i.test(t)) return "Google isn't switched on yet. Use your email instead.";
  if (/otp_expired|link is invalid or has expired|link has expired/i.test(t)) return 'That link has expired or was already used. Send a new one.';
  if (/weak_password|password is known|weak password|should contain|should be at least|pwned/i.test(t)) return 'That password is too easy to guess. Use 8 or more characters with letters and numbers.';
  if (/same_password|different from the old/i.test(t)) return 'Choose a different password from your old one.';
  if (/only request this after|security purposes/i.test(t)) return 'Please wait a minute before asking for another email.';
  if (/anonymous sign-ins are disabled/i.test(t)) return 'Guest play is switched off right now. Create a free account instead, it only takes a minute.';
  if (/rate limit|too many/i.test(t)) return 'Too many tries. Please wait a minute and try again.';
  if (/Failed to fetch|NetworkError|Load failed/i.test(t)) return 'Could not reach the server. Check your internet connection.';
  return m;
}
// Keeps the button's own HTML (an icon and a price) to put back afterwards.
// A button while its action runs: a small spinner and a label, and no second tap.
function busy(btn, on, label) {
  if (!btn) return;
  if (on) {
    if (btn._busy == null) btn._busy = btn.innerHTML;
    btn.innerHTML = `<span class="bspin" aria-hidden="true"></span><span></span>`; btn.lastChild.textContent = label || 'Please wait…';
    btn.disabled = true; btn.setAttribute('aria-busy', 'true'); btn.classList.add('isbusy');
  } else {
    if (btn._busy != null) btn.innerHTML = btn._busy; btn._busy = null;
    btn.disabled = false; btn.removeAttribute('aria-busy'); btn.classList.remove('isbusy');
  }
}
// One tap is one action: a second tap on the same main button within 400 ms is ignored.
const TAPPED = new WeakMap();
const MAIN_BTN = 'button.btn, button.sec, button.danger, button.fbtn, a.btn';
document.addEventListener('click', e => {
  const b = e.target.closest(MAIN_BTN); if (!b) return;
  if (b.getAttribute('aria-busy') === 'true') { e.preventDefault(); e.stopImmediatePropagation(); return; }
  const last = TAPPED.get(b) || 0; TAPPED.set(b, e.timeStamp);
  if (e.timeStamp - last < 400 && e.timeStamp > last) { e.preventDefault(); e.stopImmediatePropagation(); }
}, true);
// Tap feedback: a light vibration on main buttons when Vibration is on, and a soft click when Tap sound is on.
document.addEventListener('pointerdown', e => {
  const b = e.target.closest('button, a.btn, a.sec, .mbtn, [role="tab"]'); if (!b || b.disabled) return;
  if (b.closest(MAIN_BTN) || b.matches('.mbtn')) buzz(8);
  if (PREF.get('tapsound', 'off') === 'on') beep('tap');
}, {passive: true});
// Offline: a banner at the top, and actions that need the server wait. Practice and offline games still work.
const OFFLINE_OK = () => ['cpu', 'replay', 'clip'].includes(parse().a) || document.body.dataset.screen === 'cpu';
function netBanner() {
  let el = $('#net'); const off = navigator.onLine === false;
  if (!el) { el = document.createElement('div'); el.id = 'net'; el.className = 'net'; el.setAttribute('role', 'status'); document.body.append(el); }
  clearTimeout(netBanner.t);
  if (off) { el.className = 'net on off'; el.innerHTML = '<span class="bspin" aria-hidden="true"></span><span>You\'re offline. Reconnecting…</span>'; }
  else if (el.classList.contains('off')) { el.className = 'net on back'; el.textContent = '✓ Back online'; netBanner.t = setTimeout(() => el.classList.remove('on'), 2000); }
  document.body.classList.toggle('offline', off);
}
window.addEventListener('offline', netBanner);
window.addEventListener('online', () => { netBanner(); if (typeof R !== 'undefined' && R && R.alive && R.room) setTimeout(refresh, 300); });
if (navigator.onLine === false) setTimeout(netBanner, 0);
document.addEventListener('click', e => {
  if (navigator.onLine !== false || OFFLINE_OK()) return;
  const b = e.target.closest('button.btn, button.sec, button.danger, button.fbtn, #roll'); if (!b || b.matches('[data-retry], [data-k], [data-offline]') || b.closest('.overlay [data-x]')) return;
  e.preventDefault(); e.stopImmediatePropagation(); toast("You're offline. This needs the internet.", 'err');
}, true);
// Two taps to confirm, so nothing important happens by accident.
function confirmTap(btn, label, fn) {
  if (btn.dataset.arm) { delete btn.dataset.arm; btn.classList.remove('arm'); clearTimeout(btn.t); btn.innerHTML = btn._orig; fn(); return; }
  btn.dataset.arm = 1; btn._orig = btn.innerHTML; btn.textContent = label; btn.classList.add('arm');
  btn.t = setTimeout(() => { delete btn.dataset.arm; btn.classList.remove('arm'); btn.innerHTML = btn._orig; }, 3000);
}
async function copy(text) {
  try { await navigator.clipboard.writeText(text); toast('Link copied'); }
  catch (e) { const i = $('#inv'); if (i) { i.select(); try { document.execCommand('copy'); toast('Link copied'); } catch (_) { toast('Select the link and copy it'); } } }
}
const ordinal = n => { n = +n; const s = ['th', 'st', 'nd', 'rd'], v = n % 100; return n + (s[(v - 20) % 10] || s[v] || s[0]); };
const fmtDate = ts => { try { return new Date(ts).toLocaleString(undefined, {weekday: 'short', day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit'}); } catch (e) { return ''; } };
window.GN = {av, esc, toast, beep, buzz, confetti, ordinal, sheet, gameOpts, rstrip: rstripHtml, top: gameTopHtml, stripTo, lite: () => LITE.on()};

/* ---------- run from the admin panel (0048): switches, maintenance, announcements, app text ---------- */
// public.app_config() says what's switched off, whether the game is under maintenance, the home screen's
// announcements and any words changed in the panel. Kept in localStorage so the next start is right at once.
const FEAT = {tournaments: ['tournaments', 'tnew', 't'], clubs: ['clubs', 'club', 'cj'], ranked: ['ranked'], quick: ['quick'],
  open_rooms: ['open'], store: ['store'], lucky: ['lucky'], calendar: ['calendar'], invite: ['invite', 'r']};
const FEAT_NAME = {tournaments: 'Tournaments', clubs: 'Clubs', ranked: 'Ranked', quick: 'Quick match', open_rooms: 'Open rooms',
  store: 'The shop', lucky: 'Lucky dice', calendar: 'The monthly calendar', invite: 'Invites'};
const CTL = {c: (() => { try { return JSON.parse(localStorage.getItem('gn_ctl') || 'null'); } catch (e) { return null; } })(), at: 0, busy: false};
const featOff = k => CTL.c?.features?.[k] === false;
function featOf(a, b) {
  if (a === 'quick' && b === 'ranked') return 'ranked';
  for (const k in FEAT) if (FEAT[k].includes(a)) return k;
  return '';
}
const inMaint = () => !!(CTL.c?.maintenance && !CTL.c.staff && (!CTL.c.maintenance.until || new Date(CTL.c.maintenance.until) > new Date()));
function ctlApply() {
  let st = document.getElementById('ctl-off');
  if (!st) { st = document.createElement('style'); st.id = 'ctl-off'; document.head.appendChild(st); }
  const off = Object.keys(FEAT).filter(featOff), sel = [];
  off.forEach(k => FEAT[k].forEach(r => sel.push(`a[href="#/${r}"]`, `a[href^="#/${r}/"]`)));
  if (featOff('ranked')) sel.push('a[href="#/quick/ranked"]');
  if (featOff('lucky')) sel.push('a.luckyc', '[data-feat="lucky"]');
  if (featOff('calendar')) sel.push('a.calc', '[data-feat="calendar"]');
  if (featOff('open_rooms')) sel.push('.lopen');
  st.textContent = sel.length ? sel.join(',') + '{display:none!important}' : '';
  window.I18N?.patch(CTL.c?.text);
}
async function ctlLoad() {
  if (!sb || CTL.busy) return;
  CTL.busy = true;
  try {
    const {data, error} = await sb.rpc('app_config');
    if (error || !data) return;   // a database without 0048 yet: everything stays on
    const key = c => JSON.stringify([c?.maintenance, c?.staff, c?.features, c?.games, c?.looks]);
    const changed = key(CTL.c) !== key(data), annChanged = JSON.stringify(CTL.c?.announcements) !== JSON.stringify(data.announcements);
    CTL.c = data; CTL.at = Date.now();
    try { localStorage.setItem('gn_ctl', JSON.stringify(data)); } catch (e) {}
    ctlApply();
    if (annChanged) paintAnn();
    // Redraw only when what's on screen is now wrong, and never in the middle of your own game.
    const {a, b} = parse(), fk = featOf(a, b);
    if (changed && !inMyGame() && (document.querySelector('.maint') || inMaint() || (fk && featOff(fk)) || document.querySelector('.featoff') || (['play', 'new', 'quick', 'cpu'].includes(a) && b !== 'play' && !$('.overlay')))) route();
  } catch (e) {} finally { CTL.busy = false; }
}
function renderMaint() {
  const m = CTL.c.maintenance;
  app.innerHTML = `<div class="center"><div class="card narrow maint"><div class="mtart" aria-hidden="true">🛠️</div><h2>${esc(m.title || 'Back soon')}</h2>
    <p class="lead">${esc(m.message || '')}</p>${m.until ? `<p class="small muted">Expected back ${esc(fmtDate(m.until))}</p>` : ''}
    <div class="actions"><button class="btn gold" id="mtry" type="button">Try again</button><a class="btn soft" href="local.html">Play offline</a></div>
    ${user ? '' : '<p class="small muted"><a href="#/login">Staff sign in</a></p>'}</div></div>`;
  $('#mtry').onclick = () => { CTL.at = 0; ctlLoad().then(() => { if (!inMaint()) route(); else toast('Still working on it. Try again soon.'); }); };
}
function renderFeatOff(k) {
  app.innerHTML = `${backLink('#/', 'Home')}<div class="center"><div class="card narrow featoff"><h2>${esc(FEAT_NAME[k] || 'This')} is switched off for now</h2>
    <p class="lead">It'll be back soon. Everything else works as usual.</p><a class="btn gold" href="#/">Go home</a></div></div>`;
}
const ANN_HID = () => { try { return JSON.parse(localStorage.getItem('gn_ann_hid') || '[]'); } catch (e) { return []; } };
function annHtml() {
  const hid = ANN_HID(), list = (CTL.c?.announcements || []).filter(x => !hid.includes(x.id));
  return list.map(x => `<div class="annc ${x.tone === 'warn' ? 'warn' : x.tone === 'good' ? 'good' : ''}" data-ann="${esc(x.id)}">
    <span class="anni" aria-hidden="true">${x.tone === 'warn' ? '⚠️' : x.tone === 'good' ? '🎉' : '📣'}</span>
    <span class="annt"><b>${esc(x.title)}</b>${x.body ? `<small>${esc(x.body)}</small>` : ''}</span>
    ${x.ctaLabel && /^#\/[A-Za-z0-9/_-]*$/.test(x.ctaHref || '') ? `<a class="anng" href="${esc(x.ctaHref)}">${esc(x.ctaLabel)}</a>` : ''}
    <button class="annx" type="button" aria-label="Hide this">×</button></div>`).join('');
}
function paintAnn() {
  const box = document.getElementById('anns');
  if (!box) return;
  box.innerHTML = annHtml();
  box.querySelectorAll('.annx').forEach(btn => btn.onclick = () => {
    const id = btn.closest('[data-ann]').dataset.ann, hid = ANN_HID().filter(h => (CTL.c?.announcements || []).some(x => x.id === h));
    try { localStorage.setItem('gn_ann_hid', JSON.stringify([...hid, id])); } catch (e) {}
    paintAnn();
  });
}
ctlApply();
setInterval(() => { if (!document.hidden) ctlLoad(); }, 5 * 60 * 1000);
document.addEventListener('visibilitychange', () => { if (!document.hidden && Date.now() - CTL.at > 60 * 1000) ctlLoad(); });

/* ---------- routing ---------- */
const parse = () => { const [a, b] = location.hash.replace(/^#\/?/, '').split('/'); return {a: a || '', b: b ? decodeURIComponent(b) : ''}; };
function saveNext(h) { try { localStorage.setItem('gn_next', h); } catch (e) {} }
function takeNext() { try { const n = localStorage.getItem('gn_next'); localStorage.removeItem('gn_next'); return n && n.startsWith('#/') ? n : null; } catch (e) { return null; } }

function route() {
  const {a, b} = parse();
  if (!(a === 'room' && R && R.code === b.toUpperCase())) {
    // In the middle of your own game, Back (the phone's button, a swipe or the arrow) asks first.
    if (inMyGame() && !R.away) { const to = location.hash; NAV++; history.pushState({n: NAV, p: to}, '', '#/room/' + R.code); LASTHASH = location.hash; keepPath(true); ROUTED = NAV + LASTHASH; return gameMenu(to); }
    // Leaving the search screen of a quick match stops the search, so nobody gets matched with an empty seat.
    // (A Supabase call only runs once something waits for it.)
    if (R && R.room && R.room.status === 'lobby' && (R.room.kind === 'quick' || R.room.kind === 'ranked')) sb.rpc('room_leave', {p_room: R.room.id}).then(() => {}, () => {});
    leaveRoomView();
  }
  if (!(a === 't' && T && T.code === b.toUpperCase())) leaveTView();
  if (a !== 'cpu' || b !== 'play') window.CPU?.stop();
  if (a !== 'replay' && a !== 'clip' && RP) { RP.stop(); RP = null; }
  document.body.classList.remove('rpclip');
  if (!sb) return renderNoBackend();
  if (inMaint() && a !== 'login' && a !== 'reset' && !inMyGame()) return renderMaint();
  if (a === 'reset') return user ? renderReset() : go('#/login', 'replace');
  if (!user) { if (a !== 'login') { if (a === 'r' && b) PREF.set('ref', b.toUpperCase()); if (a) saveNext(location.hash); return go('#/login', 'replace'); } return renderAuth('in'); }
  if (a === 'login') return go(takeNext() || '#/', 'replace');
  if (a === 'save') return renderSave();
  if (upgradePending() && a !== 'reset') return finishUpgrade();
  if (needsName() && a !== 'reset') return renderNameStep();
  if (isGuest()) { const g = GUEST_GATES[a] || (a === 'quick' && b === 'ranked' ? GUEST_GATES.ranked : ''); if (g) return renderGuestGate(g); }
  { const fk = featOf(a, b); if (fk && featOff(fk)) return renderFeatOff(fk); }
  if (a === 'new') return renderNew(b);
  if (a === 'join') return renderJoin(b.toUpperCase());
  if (a === 'room') return renderRoom(b.toUpperCase());
  if (a === 'watch') return watchMatch(b);
  if (a === 'history') return renderHistory();
  if (a === 'leaderboard') return renderLeaderboard();
  if (a === 'play') return renderPickGame('room');
  if (a === 'rooms') return renderRooms();
  if (a === 'open') return renderOpen(b);
  if (a === 'profile') return renderProfile();
  if (a === 'settings') return renderSettings();
  if (a === 'fair') return renderFair();
  if (a === 'u') return renderPlayer(b);
  if (a === 'game') return renderScorecard(b);
  if (a === 'replay') return renderReplay(b);
  if (a === 'clip') return renderClip(b);
  if (a === 'tournaments') return renderTournaments();
  if (a === 'friends') return renderFriends();
  if (a === 'notifications') return renderNotes(b);
  if (a === 'add') return renderAdd(b.toUpperCase());
  if (a === 'tnew') return GAMES[b] && modeOn(b, 'tournament') ? renderTNew(b) : renderPickGame('tournament');
  if (a === 'shop') return renderShop();
  // Old address of the daily rewards: open Activities on its Daily tab.
  if (a === 'daily') return redirect('#/activities/daily');
  if (a === 'activities') return renderActivities(b);
  if (a === 'stash') return renderStash();
  if (a === 'calendar') return renderCalendar();
  if (a === 'invite') return renderInvite();
  if (a === 'r') return renderRefLanding(b);
  if (a === 'store') return renderStore();
  if (a === 'wallet') return renderWallet();
  if (a === 'inventory') return renderInventory();
  if (a === 'lucky') return renderLucky();
  if (a === 'quick') return b === 'ranked' ? redirect('#/ranked') : GAMES[b] && !GAMES[b].casual ? renderTables(b) : renderPickGame('quick');
  if (a === 'ranked') return renderRanked(b);
  if (a === 'season') return renderSeason(b);
  if (a === 'cpu') return b === 'play' ? startCpu() : GAMES[b] ? renderCpuSetup(b) : renderPickGame('cpu');
  if (a === 'offline') return GAMES[b] && modeOn(b, 'cpu') ? renderOfflineSetup(b) : renderPickGame('offline');
  if (a === 'clubs') return renderClubs();
  if (a === 'club') return renderClub(b);
  if (a === 'cj') return renderClubJoin(b.toUpperCase());
  if (a === 't') return renderTournament(b.toUpperCase());
  return renderHome();
}

// Keep the phone's screen on while a game or a lobby is open: your own room (lobby, game and results), a quick-match
// search, watching a game, a practice game against the computer, or a replay. Everywhere else the phone sleeps as usual.
function awakeCheck() { window.GN_AWAKE?.set(!!((R && R.alive) || window.CPU?.active?.() || RP)); }
window.addEventListener('hashchange', () => setTimeout(awakeCheck, 0));
setInterval(awakeCheck, 2000);

function updateMe() {
  const me = $('#me');
  $('#mnu').hidden = !user;
  document.documentElement.classList.toggle('guest', isGuest());
  if (user && SEEN_ID !== user.id) { SEEN_ID = user.id; sb.rpc('seen').then(() => {}, () => {}); }
  if (user) { me.hidden = false; me.innerHTML = `${av(0, nameOf(user), user.id)}<span class="pci"><b>${esc(nameOf(user))}</b><span class="plv"><em id="lvl">Lv 1</em><span class="xp"><i id="xpb" style="width:0%"></i></span></span></span>`; me.title = 'Your profile'; me.setAttribute('aria-label', 'Your profile'); startSocial(); paintLvl(); if (!PG) loadProgress(); }
  else { me.hidden = true; stopSocial(); PG = null; }
  paintWallet();
}

/* ---------- no backend yet ---------- */
function renderNoBackend() {
  app.innerHTML = `<div class="center"><div class="card mid"><h2>Almost ready</h2>
  <p class="lead">Online rooms need a Supabase project, and this site isn't connected to one yet.</p>
  <ul class="rules"><li><em>1</em><span>Create a Supabase project and run <b>supabase/migrations/0001_game_rooms.sql</b> in its SQL editor.</span></li>
  <li><em>2</em><span>Paste the project URL and publishable key into <b>js/config.js</b>.</span></li>
  <li><em>3</em><span>In Supabase Auth settings, set the Site URL to this page's address.</span></li></ul>
  <div class="actions"><a class="btn gold" style="display:grid;place-items:center;text-decoration:none;border-radius:14px" href="local.html">Play offline on one device</a></div></div></div>`;
}

/* ---------- sign in: email, then a code ---------- */
// No passwords and no links. Type your email, we email a short code, type it (the keyboard offers it, or paste it) and you're in.
// The same code step saves a guest (see renderSave). Supabase's email templates must show {{ .Token }} (README, "Sign-in emails").
const CODE_LEN = +((window.GAME_NIGHT_CONFIG || {}).otpLength) || 6;
// The code we're waiting for, so a reload or a trip to the mail app comes straight back to the code box.
const OTP = {
  get(kind) { try { const o = JSON.parse(localStorage.getItem('gn_otp') || 'null'); return o && o.kind === kind && Date.now() - o.at < 3600e3 ? o : null; } catch (e) { return null; } },
  put(kind, email, extra) { try { localStorage.setItem('gn_otp', JSON.stringify({kind, email, at: Date.now(), ...extra})); localStorage.setItem('gn_email', email); } catch (e) {} },
  clear() { try { localStorage.removeItem('gn_otp'); } catch (e) {} }
};
const codeErr = e => /otp_expired|expired or is invalid|invalid.*(otp|token|code)|token.*(invalid|expired)/i.test(((e && e.code) || '') + ' ' + ((e && e.message) || ''))
  ? 'That code is wrong or has expired. Check the newest email, or send a new code.' : errMsg(e);

// The code box: one field, so the keyboard's "From Mail" suggestion and a paste both fill it at once. It checks itself when full.
const codeBox = email => `<p class="lead">We sent a ${CODE_LEN}-digit code to <b>${esc(email)}</b>.</p><div id="cx"></div>
  <input class="in code" id="ac" type="text" inputmode="numeric" autocomplete="one-time-code" enterkeyhint="go" placeholder="${'•'.repeat(CODE_LEN)}" aria-label="${CODE_LEN}-digit code from the email">
  <button class="btn gold" id="acb" type="submit">Continue</button>
  ${navigator.clipboard && navigator.clipboard.readText ? '<button class="sec" id="acp" type="button" style="width:100%;margin-top:10px">Paste code</button>' : ''}
  <div class="crow"><button class="link" type="button" id="acr">Send a new code</button><button class="link" type="button" id="aco">Use another email</button></div>
  <p class="small muted" style="margin:4px 0 0;text-align:center">No email? Look in spam or promotions.</p>`;
function wireCode(form, {sentAt, verify, resend, back}) {
  const inp = $('#ac', form), btn = $('#acb', form), out = $('#cx', form);
  let checking = false;
  // Supabase codes are 6 to 10 digits (Email OTP Length). Take the whole code, never cut it to CODE_LEN.
  const digits = s => { const m = String(s || '').match(/\b\d{6,10}\b/); return m ? m[0] : String(s || '').replace(/\D/g, '').slice(0, 10); };
  const whole = t => t.length >= 6 && t.length <= 10;
  const check = async () => {
    const token = digits(inp.value);
    if (checking) return;
    if (!whole(token)) { errBox(out, `Enter the ${CODE_LEN}-digit code from the email.`); return inp.focus(); }
    if (offline(out)) return;
    checking = true; out.innerHTML = ''; busy(btn, true, 'Checking…'); inp.readOnly = true;
    try { await verify(token); }
    catch (err) { checking = false; busy(btn, false); inp.readOnly = false; inp.value = ''; last = 0; errBox(out, codeErr(err)); inp.focus(); }
  };
  // Checks itself when the code is full, or when the keyboard or a paste drops a whole code in at once.
  let last = 0;
  inp.oninput = () => { const v = digits(inp.value); if (v !== inp.value) inp.value = v; const jump = v.length - last >= 6; last = v.length; if (v.length === CODE_LEN || (jump && whole(v))) check(); };
  inp.onpaste = e => { const t = (e.clipboardData || window.clipboardData)?.getData('text'); if (t) { e.preventDefault(); inp.value = digits(t); inp.oninput(); } };
  form.onsubmit = e => { e.preventDefault(); check(); };
  const pb = $('#acp', form);
  if (pb) pb.onclick = async () => {
    try { const t = digits(await navigator.clipboard.readText()); if (whole(t)) { inp.value = t; return check(); } errBox(out, `Copy the ${CODE_LEN}-digit code from the email first.`); }
    catch (_) { inp.focus(); errBox(out, 'Long-press the box and choose Paste.'); }
  };
  // Supabase sends one email a minute, so the button counts down instead of failing.
  const rb = $('#acr', form);
  const tick = () => {
    if (!rb.isConnected) return;
    const left = Math.ceil((sentAt() + 60e3 - Date.now()) / 1000);
    if (left > 0) { rb.disabled = true; rb.textContent = `New code in ${left}s`; setTimeout(tick, 1000); } else { rb.disabled = false; rb.textContent = 'Send a new code'; }
  };
  tick();
  rb.onclick = async () => {
    if (offline(out)) return;
    busy(rb, true, 'Sending…');
    try { await resend(); busy(rb, false); out.innerHTML = '<div class="ok">A new code is on its way.</div>'; inp.value = ''; inp.focus(); }
    catch (err) { busy(rb, false); errBox(out, errMsg(err)); }
    tick();
  };
  $('#aco', form).onclick = back;
  inp.focus();
}

function renderAuth(mode = 'in', note = '', isErr = false) {
  const pend = OTP.get('in');
  if (mode === 'in' && pend && !isErr) mode = 'code';
  if (mode === 'code' && !pend) mode = 'in';
  const remembered = (() => { try { return localStorage.getItem('gn_email') || ''; } catch (e) { return ''; } })();
  const next = (() => { try { return localStorage.getItem('gn_next') || ''; } catch (e) { return ''; } })();
  const body = mode === 'code'
    ? `<h2>Check your email</h2>${note ? `<div class="${isErr ? 'err' : 'ok'}">${esc(note)}</div>` : ''}${codeBox(pend.email)}`
    : `<h2>${next.startsWith('#/join/') ? 'Join the game' : next.startsWith('#/r/') ? 'A friend invited you' : 'Welcome'}</h2>
    <p class="lead">${next.startsWith('#/join/') ? 'Enter your email or play as a guest to join your friend\'s room.' : next.startsWith('#/r/') ? 'Enter your email to make your account. Your welcome gift of 500 coins, 10 gems and a Lucky box is waiting.' : 'Enter your email. We\'ll send you a code to sign in. New here? This makes your account.'}</p>
    ${note ? `<div class="${isErr ? 'err' : 'ok'}">${esc(note)}</div>` : ''}<div id="ax"></div>
    <label class="f">Email<input class="in" id="ae" type="email" inputmode="email" autocomplete="email" autocapitalize="none" spellcheck="false" enterkeyhint="send" required value="${esc(remembered)}" placeholder="you@example.com"></label>
    <button class="btn gold" id="ab" type="submit">Send me a code</button>
    <div class="orl"><span>or</span></div><button class="sec guestb" id="gb" type="button">Play as guest</button><p class="small muted gnote">No email needed. You can save your progress any time.</p>
    <div style="display:flex;justify-content:flex-end;margin-top:8px"><a class="link" href="local.html">Play offline</a></div>`;
  app.innerHTML = `<div class="center authw"><div class="titlescr"><h1 class="logo sm"><span>Game</span><span>Night</span></h1><div class="dice2 sm" aria-hidden="true">${cubeHtml('ac0', 'l')}${cubeHtml('ac1', 'r')}</div><p>Dice games with friends, live on every phone.</p></div><form class="card narrow" id="af" novalidate>
    ${body}</form><p class="credit">Game Night by Fawad Iqbal</p></div>`;
  const f = $('#af');
  const send = email => sb.auth.signInWithOtp({email, options: {shouldCreateUser: true, emailRedirectTo: base()}}).then(({error}) => { if (error) throw error; });

  if (mode === 'code') return wireCode(f, {
    sentAt: () => (OTP.get('in') || {}).at || 0,
    resend: async () => { await send(pend.email); OTP.put('in', pend.email); },
    back: () => { OTP.clear(); renderAuth('in'); },
    verify: async token => {
      const {data, error} = await sb.auth.verifyOtp({email: pend.email, token, type: 'email'});
      if (error) throw error;
      OTP.clear();
      user = data.user || (data.session && data.session.user); updateMe();
      if (needsName()) return renderNameStep();
      go(takeNext() || '#/', 'replace');
    }
  });

  $('#gb').onclick = async e => {
    const btn = e.currentTarget, name = 'Guest ' + (1000 + Math.floor(Math.random() * 9000));
    busy(btn, true, 'Starting…');
    try {
      const {data, error} = await sb.auth.signInAnonymously({options: {data: {name}}});
      if (error) throw error;
      user = data.user; updateMe(); go(takeNext() || '#/', 'replace');
      toast(`You're playing as ${name}. Change the name in your profile.`);
    } catch (err) { busy(btn, false); $('#ax').innerHTML = `<div class="err">${esc(errMsg(err))}</div>`; }
  };
  $('#ae').focus();
  f.onsubmit = async e => {
    e.preventDefault();
    const email = $('#ae').value.trim().toLowerCase(), out = $('#ax');
    if (!/^\S+@\S+\.\S+$/.test(email)) return errBox(out, 'Enter a valid email address.');
    if (offline(out)) return;
    const btn = $('#ab'); busy(btn, true, 'Sending…');
    try { await send(email); OTP.put('in', email); renderAuth('code'); }
    catch (err) { busy(btn, false); errBox(out, errMsg(err)); }
  };
}

// A brand-new player signed in with a code: ask the one thing we need, the name friends will see.
const needsName = () => !!user && !isGuest() && !upMeta().name && !upMeta().full_name && !upMeta().bot;
function renderNameStep() {
  app.innerHTML = `<div class="center"><form class="card narrow" id="nmf" novalidate><div class="gicon">${ICONS.star}</div>
    <h2>Welcome to Game Night!</h2><p class="lead">What should friends call you?</p><div id="nmx"></div>
    <label class="f">Your name<input class="in" id="nmn" maxlength="24" autocomplete="nickname" enterkeyhint="done" required placeholder="What friends call you"></label>
    <button class="btn gold" id="nmb" type="submit">Let's play</button></form></div>`;
  $('#nmn').focus();
  $('#nmf').onsubmit = async e => {
    e.preventDefault();
    const out = $('#nmx'), name = $('#nmn').value.trim();
    if (!name) return errBox(out, 'Enter your name.');
    if (GUEST_NAME.test(name)) return errBox(out, 'Choose your own name, not a guest name.');
    if (offline(out)) return;
    busy($('#nmb'), true);
    const {data, error} = await sb.auth.updateUser({data: {name}});
    if (error) { busy($('#nmb'), false); return errBox(out, errMsg(error)); }
    user = data.user; updateMe(); go(takeNext() || '#/', 'replace');
  };
}

function renderReset() {
  app.innerHTML = `<div class="center"><form class="card narrow" id="rf"><h2>New password</h2><p class="lead">Choose a new password for ${esc(user.email)}.</p><div id="rx"></div>
  <label class="f">New password<input class="in" id="rp" type="password" minlength="6" autocomplete="new-password" required></label>
  <button class="btn gold" id="rb">Save password</button></form></div>`;
  $('#rp').focus();
  $('#rf').onsubmit = async e => {
    e.preventDefault(); const p = $('#rp').value;
    if (p.length < 6) { $('#rx').innerHTML = '<div class="err">The password needs at least 6 characters.</div>'; return; }
    busy($('#rb'), true);
    const {error} = await sb.auth.updateUser({password: p});
    if (error) { busy($('#rb'), false); $('#rx').innerHTML = `<div class="err">${esc(errMsg(error))}</div>`; return; }
    toast('Password saved'); go('#/', 'replace');
  };
}

/* ---------- guests ---------- */
// A guest signs in with no email. The server keeps guests out of ranked, coin tables, tournaments, clubs,
// friends, photos and gem spending. Saving progress links an email (confirmed with a code) or a Google account
// to the same player, so everything earned stays; the locks come off the moment the account is saved.
//
// The flow, in user_metadata so every phone sees the same step:
//   guest  -> (code emailed: user.new_email)  -> code entered: saved, upgrade: 'pending'  -> name -> upgrade: 'done'
function isGuest() { return !!(user && user.is_anonymous); }
const GUEST_NAME = /^Guest \d{4}$/;
const GUEST_GATES = {quick: 'play Quick match for coins', ranked: 'play ranked', season: 'join the ranked season', tournaments: 'play tournaments', tnew: 'make a tournament', t: 'play tournaments',
  clubs: 'join a club', club: 'join a club', cj: 'join a club', friends: 'add friends', add: 'add friends'};
const upMeta = () => (user && user.user_metadata) || {};
// Saved, but the name is still to choose.
const upgradePending = () => !!user && !isGuest() && upMeta().upgrade === 'pending';
let LINKERR = null;      // an error a link came back with: {code, text}
let GOOGLE = null;       // whether Google sign-in is switched on in Supabase (a promise)
const GICON = '<svg viewBox="0 0 24 24" aria-hidden="true"><path fill="#4285F4" d="M21.6 12.2c0-.7-.1-1.4-.2-2H12v3.8h5.4a4.6 4.6 0 0 1-2 3v2.5h3.2c1.9-1.7 3-4.3 3-7.3z"/><path fill="#34A853" d="M12 22c2.7 0 5-.9 6.6-2.4l-3.2-2.5c-.9.6-2 1-3.4 1-2.6 0-4.8-1.8-5.6-4.1H3.1v2.6A10 10 0 0 0 12 22z"/><path fill="#FBBC05" d="M6.4 14c-.2-.6-.3-1.3-.3-2s.1-1.4.3-2V7.4H3.1a10 10 0 0 0 0 9.2z"/><path fill="#EA4335" d="M12 6c1.5 0 2.8.5 3.8 1.5l2.9-2.9A10 10 0 0 0 3.1 7.4L6.4 10C7.2 7.8 9.4 6 12 6z"/></svg>';
const UNLOCKS = ['Ranked tiers and seasons', 'Tournaments and clubs', 'Friends and invites', 'Coin tables and spending gems', 'A profile photo', 'Sign in on any phone'];

function googleOn() {
  if (GOOGLE) return GOOGLE;
  const c = window.GAME_NIGHT_CONFIG || {};
  GOOGLE = !c.supabaseUrl ? Promise.resolve(false)
    : fetch(c.supabaseUrl + '/auth/v1/settings', {headers: {apikey: c.supabaseKey}})
      .then(r => r.ok ? r.json() : {}).then(j => !!(j.external && j.external.google)).catch(() => { GOOGLE = null; return false; });
  return GOOGLE;
}
const keepList = () => PG
  ? [`${fmtShort(PG.coins)} coins${PG.gems ? ` and ${fmtShort(PG.gems)} gems` : ''}`, `Level ${PG.level}`, 'Your dice, boards and looks', 'Every game you played']
  : ['Your coins and level', 'Your dice, boards and looks', 'Every game you played'];
const perks = (items, cls = '') => `<ul class="gperks ${cls}">${items.map(t => `<li>${esc(t)}</li>`).join('')}</ul>`;
const errBox = (el, m) => { if (el) el.innerHTML = `<div class="err">${esc(m)}</div>`; };
const offline = el => { if (navigator.onLine === false) { errBox(el, "You're offline. Connect to the internet and try again."); return true; } return false; };

// ----- nudges: at good moments, once each, never two within 6 hours, never during a game -----
const NUDGE = {
  key: () => 'gn_nudge_' + (user ? user.id : ''),
  st() { try { return JSON.parse(localStorage.getItem(this.key()) || '{}'); } catch (e) { return {}; } },
  put(s) { try { localStorage.setItem(this.key(), JSON.stringify(s)); } catch (e) {} },
  try(kind, text, delay = 1800) {
    if (!isGuest() || inMyGame()) return;
    const s = this.st(), now = Date.now();
    if (s[kind] || now - (s.last || 0) < 6 * 3600e3) return;
    s[kind] = now; s.last = now; this.put(s);
    setTimeout(() => { if (isGuest() && !inMyGame() && !document.querySelector('.overlay')) upgradeSheet(text); }, delay);
  },
  snooze() { const s = this.st(); s.last = Date.now(); this.put(s); },
  bannerHidden() { return Date.now() - (this.st().banner || 0) < 3 * 86400e3; },
  hideBanner() { const s = this.st(); s.banner = Date.now(); this.put(s); }
};
function guestAfterGame(won) {
  if (!isGuest()) return;
  let n = 0;
  try { n = (+localStorage.getItem('gn_gg_' + user.id) || 0) + 1; localStorage.setItem('gn_gg_' + user.id, n); } catch (e) {}
  if (won && !NUDGE.st().win) return NUDGE.try('win', 'Nice win! Save your progress so this win, your coins and your level stay yours.', 2600);
  if ([3, 10, 25].includes(n)) NUDGE.try('games' + n, `That's ${n} games played. Save your progress so nothing is lost if you change phones.`, 2600);
}
function guestLevel(level) { if (level >= 3) NUDGE.try('level', `Level ${level} already! Save your progress to keep it.`); }

// ----- the one Create account sheet -----
function saveSheet(text) { upgradeSheet(text); }
async function upgradeSheet(text) {
  if (!isGuest()) return;
  const g = await googleOn();
  const s = sheet(`<div class="upg"><div class="gicon">${ICONS.star}</div><h2>Save your progress</h2><p class="lead">${esc(text || 'Create your account in a minute. Everything you earned as a guest comes with you.')}</p>
    <div class="upcols"><div><h4>You keep</h4>${perks(keepList())}</div><div><h4>You unlock</h4>${perks(UNLOCKS, 'un')}</div></div>
    <div data-ex></div><div class="actions">${g ? `<button class="btn gbtn" type="button" data-g>${GICON}<span>Continue with Google</span></button>` : ''}
    <a class="btn gold" href="#/save">${g ? 'Use my email' : 'Save with my email'}</a><button class="sec" type="button" data-nx>Not now</button></div></div>`);
  $('[data-nx]', s.el).onclick = () => { NUDGE.snooze(); s.close(); };
  const gb = $('[data-g]', s.el); if (gb) gb.onclick = () => startGoogle(gb, $('[data-ex]', s.el));
}

function renderGuestGate(what) {
  app.innerHTML = `${backLink()}<div class="center" style="min-height:auto"><section class="card mid gate">
    <div class="gicon">${ICONS.star}</div><h2>Save your progress to ${esc(what)}</h2>
    <p class="lead">You're playing as a guest. Create your account to keep everything you've earned and unlock the rest of Game Night.</p>${perks(UNLOCKS, 'un')}
    <div class="actions"><a class="btn gold" href="#/save">Create my account</a><a class="sec" href="#/">Not now</a></div></section></div>`;
}

// ----- Google: links a Google account to this same player, then comes back here -----
async function startGoogle(btn, out) {
  if (offline(out)) return;
  busy(btn, true, 'Opening Google…');
  try {
    await sb.auth.updateUser({data: {upgrade: 'pending', upgrade_via: 'google'}});
    const {error} = await sb.auth.linkIdentity({provider: 'google', options: {redirectTo: base()}});
    if (error) throw error;
  } catch (err) {
    busy(btn, false);
    if (isExists(err)) return existsPanel(out, '', 'google');
    errBox(out, errMsg(err));
  }
}

// ----- email -----
// A link's error, in plain words where we know it.
const linkMsg = (code, text) => { const m = errMsg({message: (code ? code + ' ' : '') + text}); return code && m.startsWith(code + ' ') ? text : m; };
const isExists = e => /already (been )?registered|email_exists|identity_already_exists|already linked/i.test((e && (e.message || e.code)) || String(e || ''));
// Asks Supabase to email a code to this guest's new address. The guest stays a guest until the code is entered.
async function askCode(email, name) {
  const {data, error} = await sb.auth.updateUser({email, data: {...(name ? {name} : {}), upgrade: 'pending', upgrade_via: 'email'}}, {emailRedirectTo: base()});
  if (error) throw error;
  if (data && data.user) user = data.user;
  OTP.put('save', email);
}
async function sendUpgrade(email, name, btn, out) {
  if (offline(out)) return;
  busy(btn, true, 'Sending…');
  try {
    await askCode(email, name);
    LINKERR = null; updateMe();
    if (!isGuest()) return finishUpgrade();   // "Confirm email" is off in Supabase: saved straight away
    renderSave();
  } catch (err) {
    busy(btn, false);
    if (isExists(err)) return existsPanel(out, email, 'email');
    errBox(out, errMsg(err));
  }
}

// The email (or Google account) already belongs to a player. The two can't be joined, so say what happens.
function existsPanel(out, email, via) {
  if (!out) return;
  const what = PG ? `${fmtShort(PG.coins)} coins and level ${PG.level}` : 'coins and level';
  out.innerHTML = `<div class="exists"><b>${via === 'google' ? 'That Google account' : esc(email)} already has a Game Night account.</b>
    <p>You can sign in to it, but this guest's ${esc(what)} can't be moved into it. Signing in ends this guest for good.</p>
    <div class="row2"><button class="sec" type="button" data-other>${via === 'google' ? 'Use my email instead' : 'Use another email'}</button><button class="danger" type="button" data-signin>Sign in to it</button></div></div>`;
  out.querySelector('[data-other]').onclick = () => { out.innerHTML = ''; if (via === 'google') go('#/save'); else { const i = $('#sve'); if (i) { i.value = ''; i.focus(); } } };
  out.querySelector('[data-signin]').onclick = e => confirmTap(e.currentTarget, 'Tap again. This guest will be lost', async () => {
    try { if (email) localStorage.setItem('gn_email', email); } catch (_) {}
    OTP.clear(); await PUSH.forget(); await sb.auth.signOut(); user = null; updateMe();
    if (via === 'google') { const {error} = await sb.auth.signInWithOAuth({provider: 'google', options: {redirectTo: base()}}); if (error) toast(errMsg(error), 'err'); }
    else go('#/login', 'root');
  });
}

async function renderSave() {
  if (!isGuest()) return upgradePending() ? finishUpgrade() : go('#/profile', 'replace');
  const sent = OTP.get('save');
  const pending = user.new_email || (sent && sent.email) || '';
  const nm = nameOf(user), auto = GUEST_NAME.test(nm);
  const le = LINKERR;
  const form = async () => {
    OTP.clear();
    const g = await googleOn();
    if (parse().a !== 'save' || !isGuest()) return;
    app.innerHTML = `${backLink('#/profile', 'Profile')}<div class="center" style="min-height:auto"><form class="card narrow" id="svf" novalidate>
      <h2>Create your account</h2><p class="lead">Everything you earned as a guest stays with you.</p>
      <div class="upcols"><div><h4>You keep</h4>${perks(keepList())}</div><div><h4>You unlock</h4>${perks(UNLOCKS, 'un')}</div></div>
      <div id="svx">${le ? `<div class="err">${esc(le.text)}</div>` : ''}</div>
      ${g ? `<button class="btn gbtn" type="button" id="svg">${GICON}<span>Continue with Google</span></button><div class="orl"><span>or use your email</span></div>` : ''}
      <label class="f">Your name<input class="in" id="svn" maxlength="24" autocomplete="nickname" value="${auto ? '' : esc(nm)}" placeholder="What friends call you"></label>
      <label class="f">Email<input class="in" id="sve" type="email" inputmode="email" autocomplete="email" autocapitalize="none" spellcheck="false" enterkeyhint="send" required placeholder="you@example.com"></label>
      <button class="btn gold" id="svb" type="submit">Send me a code</button>
      <p class="small muted" style="margin:8px 0 0">We'll email you a ${CODE_LEN}-digit code. No password needed.</p></form></div>`;
    LINKERR = null;
    if (!g) $(auto ? '#svn' : '#sve').focus();
    if ($('#svg')) $('#svg').onclick = e => startGoogle(e.currentTarget, $('#svx'));
    if (le && isExists({message: le.code + ' ' + le.text})) existsPanel($('#svx'), '', 'google');
    $('#svf').onsubmit = e => {
      e.preventDefault();
      const email = $('#sve').value.trim().toLowerCase(), name = $('#svn').value.trim();
      if (!/^\S+@\S+\.\S+$/.test(email)) return errBox($('#svx'), 'Enter a valid email address.');
      if (!name && auto) return errBox($('#svx'), 'Enter your name.');
      if (GUEST_NAME.test(name)) return errBox($('#svx'), 'Choose your own name, not a guest name.');
      sendUpgrade(email, name && name !== nm ? name : '', $('#svb'), $('#svx'));
    };
  };
  if (!pending) return form();

  // Waiting for the code. Entering it turns this guest into a saved player, with everything they earned.
  app.innerHTML = `${backLink('#/profile', 'Profile')}<div class="center" style="min-height:auto"><form class="card narrow" id="svc" novalidate>
    <div class="gicon">${ICONS.star}</div><h2>Check your email</h2>${le ? `<div class="err">${esc(le.text)}</div>` : ''}${codeBox(pending)}</form></div>`;
  LINKERR = null;
  if (!sent) OTP.put('save', pending);
  wireCode($('#svc'), {
    sentAt: () => (OTP.get('save') || {}).at || 0,
    resend: () => askCode(pending, ''),
    back: form,
    verify: async token => {
      const {data, error} = await sb.auth.verifyOtp({email: pending, token, type: 'email_change'});
      if (error) throw error;
      OTP.clear();
      user = (data.session && data.session.user) || data.user || user; updateMe();
      if (isGuest()) throw new Error('Something went wrong. Send a new code and try again.');
      finishUpgrade();
    }
  });
}

// ----- saved: make sure there's a real name, then celebrate -----
let FINISHING = false;
function finishUpgrade() {
  if ($('#spf') || FINISHING) return;   // already on this step (a refresh and a tab update can both land here)
  OTP.clear();
  const m = upMeta(), nm = nameOf(user), guestNm = GUEST_NAME.test(nm);
  const save = async (name, btn, out) => {
    if (offline(out)) return;
    FINISHING = true; busy(btn, true);
    const {data, error} = await sb.auth.updateUser({data: {name, upgrade: 'done', upgraded_at: new Date().toISOString()}});
    FINISHING = false;
    if (error) { if (!btn) { form(); out = $('#spx'); } busy(btn, false); return errBox(out, errMsg(error)); }
    user = data.user; updateMe(); loadProgress();
    try { localStorage.setItem('gn_cel_' + user.id, '1'); } catch (_) {}
    go('#/', 'root'); setTimeout(() => welcomeSheet(name), 50);
  };
  const form = () => {
    const pre = guestNm ? (m.full_name || '').slice(0, 24) : nm;
    app.innerHTML = `<div class="center"><form class="card narrow" id="spf" novalidate><div class="gicon">${ICONS.star}</div>
      <h2>Your progress is saved!</h2><p class="lead">Last step: choose the name friends will see.</p><div id="spx"></div>
      <label class="f">Your name<input class="in" id="spn" maxlength="24" autocomplete="nickname" enterkeyhint="done" value="${esc(pre)}" placeholder="What friends call you" required></label>
      <button class="btn gold" id="spb">Done</button></form></div>`;
    $('#spn').focus();
    $('#spf').onsubmit = e => {
      e.preventDefault();
      const out = $('#spx'), name = $('#spn').value.trim();
      if (!name) return errBox(out, 'Enter your name.');
      if (GUEST_NAME.test(name)) return errBox(out, 'Choose your own name, not a guest name.');
      save(name, $('#spb'), out);
    };
  };
  // They already chose their name (before asking for the code): nothing left to ask.
  if (!guestNm && m.name) return save(nm, null, null);
  form(); confetti(); beep('win');
}
function welcomeSheet(name) {
  confetti(); beep('win'); buzz([60, 40, 120]);
  const s = sheet(`<div class="upg"><div class="gicon">${ICONS.trophy}</div><h2>Welcome, ${esc(name)}!</h2>
    <p class="lead">Your account is ready and everything is unlocked.</p>${perks(UNLOCKS, 'un')}
    <div class="actions"><a class="btn gold" href="#/ranked">Play ranked</a><a class="btn" href="#/friends">Find friends</a><button class="sec" type="button" data-nx>Back to the menu</button></div></div>`);
  $('[data-nx]', s.el).onclick = s.close;
}
// Saved on another phone a moment ago: celebrate here once too.
function welcomeHere() {
  const m = upMeta();
  if (!user || isGuest() || m.upgrade !== 'done' || !m.upgraded_at || Date.now() - Date.parse(m.upgraded_at) > 86400e3) return;
  try { if (localStorage.getItem('gn_cel_' + user.id)) return; localStorage.setItem('gn_cel_' + user.id, '1'); } catch (_) { return; }
  setTimeout(() => welcomeSheet(nameOf(user)), 300);
}

// Signing out a guest throws the guest away, so ask properly.
function guestSignOut(signOut) {
  const what = PG ? `${fmtShort(PG.coins)} coins, level ${PG.level}` : 'coins, level';
  const s = sheet(`<h2>Sign out of the guest?</h2><p class="lead">Your ${esc(what)} and every game you played aren't saved to an account, so signing out loses them for good.</p>
    <div class="actions"><a class="btn gold" href="#/save">Save my progress first</a><button class="danger" type="button" data-out>Sign out and lose it</button></div>`);
  $('[data-out]', s.el).onclick = () => { s.close(); signOut(); };
}

/* ---------- home ---------- */
const statusLabel = s => ({lobby: 'Waiting', playing: 'Playing', finished: 'Finished'}[s] || s);

/* ---------- home: the game's main menu ---------- */
const PIPS = {1:[4],2:[0,8],3:[0,4,8],4:[0,2,6,8],5:[0,2,4,6,8],6:[0,2,3,5,6,8]};
const cubeHtml = (id, cls = '') => `<div class="dwrap ${cls}"><div class="cube idle" id="${id}">${[1,2,3,4,5,6].map(f => `<div class="face f${f}">${Array.from({length: 9}, (_, k) => PIPS[f].includes(k) ? '<b></b>' : '<span></span>').join('')}</div>`).join('')}</div></div>`;
const ICONS = {
  play: '<svg viewBox="0 0 24 24" fill="currentColor"><path d="M8 5.5v13a1 1 0 0 0 1.5.9l10.4-6.5a1 1 0 0 0 0-1.8L9.5 4.6A1 1 0 0 0 8 5.5z"/></svg>',
  join: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><path d="M15 3h4a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2h-4"/><path d="M10 17l5-5-5-5M15 12H3"/></svg>',
  table: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><circle cx="9" cy="8" r="3.2"/><circle cx="17" cy="9" r="2.4"/><path d="M3 20c.6-3.4 3-5.4 6-5.4s5.4 2 6 5.4M15.5 14.4c2.6-.3 4.7 1.4 5.5 4.6"/></svg>',
  trophy: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M8 21h8M12 17v4M7 4h10v5a5 5 0 0 1-10 0z"/><path d="M17 5h3v2a3 3 0 0 1-3 3M7 5H4v2a3 3 0 0 0 3 3"/></svg>',
  games: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M5 4h11l3 3v13H5z"/><path d="M9 10h7M9 14h7M9 18h4"/></svg>',
  rooms: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M4 21V5a2 2 0 0 1 2-2h8l6 3v15"/><path d="M2 21h20M14 12v.01"/></svg>',
  help: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="9"/><path d="M9.5 9.5a2.5 2.5 0 1 1 3.5 2.3c-.6.3-1 .9-1 1.6v.6M12 17.5v.01"/></svg>',
  chev: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><path d="M9 6l6 6-6 6"/></svg>',
  chat: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M4 5h16v11H9l-5 4z"/><path d="M8 9.5h8M8 12.5h5"/></svg>',
  mic: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><rect x="9" y="3" width="6" height="11" rx="3"/><path d="M5.5 11a6.5 6.5 0 0 0 13 0M12 17.5V21"/></svg>',
  micoff: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M15 10V6a3 3 0 0 0-5.7-1.3M9 9v2a3 3 0 0 0 4.6 2.5M5.5 11a6.5 6.5 0 0 0 10.6 5M18.5 11c0 .6-.1 1.2-.2 1.7M12 17.5V21M3 3l18 18"/></svg>',
  spk: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M4 9h4l5-4v14l-5-4H4z"/><path d="M16.5 8.5a5 5 0 0 1 0 7M19 6a8.5 8.5 0 0 1 0 12"/></svg>',
  spkoff: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M4 9h4l5-4v14l-5-4H4z"/><path d="m17 9 5 6M22 9l-5 6"/></svg>',
  hang: '<svg viewBox="0 0 24 24" fill="currentColor"><path d="M12 9c-3.2 0-6.2 1-8.6 2.8-.6.5-.7 1.3-.3 1.9l1.4 2c.4.6 1.2.8 1.9.5l2.6-1.2c.5-.2.8-.8.7-1.4l-.3-1.8c1.6-.5 3.6-.5 5.2 0l-.3 1.8c-.1.6.2 1.2.7 1.4l2.6 1.2c.7.3 1.5.1 1.9-.5l1.4-2c.4-.6.3-1.4-.3-1.9C18.2 10 15.2 9 12 9z"/></svg>',
  bolt: '<svg viewBox="0 0 24 24" fill="currentColor"><path d="M13.5 2 4 13.5h6.5L9 22l10-12h-6.6z"/></svg>',
  podium: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M9 21V11h6v10M3 21v-6h6M15 21v-8h6v8M2 21h20"/><path d="m12 3 .9 1.8 2 .3-1.4 1.4.3 2L12 7.6l-1.8.9.3-2L9.1 5.1l2-.3z" fill="currentColor" stroke="none"/></svg>',
  medal: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M7 3h10l-3 6h-4z"/><circle cx="12" cy="15" r="6"/><path d="m12 12 1 2 2 .3-1.5 1.4.4 2.1-1.9-1-1.9 1 .4-2.1L9 14.3l2-.3z" fill="currentColor" stroke="none"/></svg>',
  bot: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><rect x="4" y="8" width="16" height="12" rx="3"/><path d="M12 4v4M9 13v1M15 13v1M9.5 17h5"/><circle cx="12" cy="3.5" r="1"/></svg>',
  locker: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><rect x="4" y="4" width="16" height="16" rx="4"/><circle cx="9" cy="9" r="1.3" fill="currentColor"/><circle cx="15" cy="15" r="1.3" fill="currentColor"/><circle cx="15" cy="9" r="1.3" fill="currentColor"/><circle cx="9" cy="15" r="1.3" fill="currentColor"/></svg>',
  gift: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><rect x="3.5" y="8" width="17" height="4.5" rx="1"/><path d="M5 12.5V20a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1v-7.5M12 8v13M12 8S10.6 3.5 8 3.5a2.2 2.2 0 0 0 0 4.5h4zM12 8s1.4-4.5 4-4.5a2.2 2.2 0 0 1 0 4.5h-4z"/></svg>',
  star: '<svg viewBox="0 0 24 24" fill="currentColor"><path d="M12 2.8l2.8 5.8 6.3.9-4.6 4.4 1.1 6.3L12 17.2l-5.6 3 1.1-6.3L2.9 9.5l6.3-.9z"/></svg>'
};
// Simple progression: 20 XP per game played, 30 more for a win.
const levelOf = (games, wins) => { const xp = games * 20 + wins * 30; return {xp, level: 1 + Math.floor(xp / 100), into: xp % 100}; };

async function myStats() {
  const {data} = await sb.from('game_results').select('players,finished_at').order('finished_at', {ascending: false}).limit(500);
  const mine = (data || []).map(g => g.players.find(p => p.user_id === user.id)).filter(Boolean);
  return {games: mine.length, wins: mine.filter(p => p.rank === 1).length, best: mine.length ? Math.max(...mine.map(p => p.score)) : 0};
}

function renderHome() {
  const nm = nameOf(user);
  // Once a season ends, the first visit home shows what the player got (needs 0026).
  setTimeout(() => { if (parse().a === '' || parse().a === 'home') { seasonNews(); champWaiting(); } }, 2500);
  setTimeout(paintAnn, 0);
  app.innerHTML = `<div class="menu home">
    <div class="scene" id="scene" role="img" aria-label="Two dice">
      <h1 class="logo"><span>Game</span><span>Night</span></h1>
      <button class="dice2" id="dice2" type="button" aria-label="Roll the dice for fun">${cubeHtml('hc0', 'l')}${cubeHtml('hc1', 'r')}</button>
    </div>
    ${isGuest() && !NUDGE.bannerHidden() ? `<div class="gsave"><button class="gsv" id="gsv" type="button">${ICONS.star}<span><b>Save your progress</b></span><i>Save</i></button><button class="gsx" id="gsx" type="button" aria-label="Hide for now">×</button></div>` : ''}
    <a class="livebar" href="#/open" aria-label="Players online and open rooms">
      <span class="lst"><b><i class="ldot"></i><span data-live="online">–</span></b><small>online</small></span>
      <span class="lst"><b data-live="play">–</b><small>in games</small></span>
      <span class="lst lopen" data-lopen><b data-live="open">–</b><small>open rooms</small></span>
      <span class="lgo">${ICONS.doors}<small>Rooms</small></span>
    </a>
    <div class="anns" id="anns">${annHtml()}</div>
    <div class="cont" id="cont" hidden></div>
    <nav class="mbtns" aria-label="Main menu">
      <a class="mbtn play" href="#/play">${ICONS.play}<span><b>Play</b></span></a>
      <div class="mrow"><a class="mbtn quick" href="#/quick">${ICONS.bolt}<span><b>Quick match</b></span></a>
      <a class="mbtn ranked${isGuest() ? ' lk' : ''}" href="#/ranked">${ICONS.medal}<span><b>Ranked</b></span></a></div>
      <div class="mrow"><button class="mbtn join" id="joinb" type="button">${ICONS.join}<span><b>Join</b></span></button>
      <a class="mbtn cup${isGuest() ? ' lk' : ''}" href="#/tournaments">${ICONS.cup}<span><b>Tournament</b></span><b class="badge" data-badge="tinv" hidden></b></a></div>
      <div class="mrow"><a class="mbtn cpu" href="#/cpu">${ICONS.bot}<span><b>Vs computer</b></span></a>
      <a class="mbtn off" href="#/offline">${ICONS.table}<span><b>Offline</b></span></a></div>
    </nav>
    <a class="refban" href="#/invite"><span class="rbi" aria-hidden="true">${boxSvg('box_gold')}</span><span><b>Invite friends, you both win</b></span><i>Invite</i></a>
    <nav class="tiles dock" aria-label="More">
      <a href="#/store" class="shopt">${ECO_IC.cart}<span>Shop</span></a>
      <a href="#/activities" class="actt">${ECO_IC.goals}<span>Activities</span><b class="badge" data-badge="acts" hidden></b></a>
      <a href="#/stash" class="stasht">${ECO_IC.chest}<span>Stash</span><b class="badge" data-badge="stash" hidden></b></a>
      <a href="#/friends" class="frt${isGuest() ? ' lk' : ''}">${ICONS.friends}<span>Friends</span><b class="badge" data-badge="friends" hidden></b></a>
    </nav>
  </div>`;
  $('#joinb').onclick = joinSheet;
  if ($('#gsv')) { $('#gsv').onclick = () => upgradeSheet(); $('#gsx').onclick = () => { NUDGE.hideBanner(); $('.gsave').remove(); toast('Hidden for 3 days. Save any time from your profile.'); }; }
  // Locked for guests: open the Create account sheet right here instead of a page.
  app.querySelectorAll('.home .lk').forEach(x => { x.onclick = e => { e.preventDefault(); upgradeSheet(`Save your progress to ${GUEST_GATES[x.getAttribute('href').replace('#/', '')]}.`); }; });
  welcomeHere();
  paintBadges(); loadSocial();
  if (PG) homeExtras();
  loadProgress().then(homeExtras);
  paintCounts(); loadCounts(); tryRef();
  paintLive(); liveLoad(true);
  loadRanked();
  let rot = [0, 0];
  $('#dice2').onclick = () => {
    beep('roll'); buzz(20);
    [0, 1].forEach(i => { const c = $('#hc' + i); if (!c) return; c.classList.remove('idle'); const v = 1 + Math.floor(Math.random() * 6), o = {1:[0,0],2:[-90,0],3:[0,-90],4:[0,90],5:[90,0],6:[0,180]}[v]; rot[i] += 720; c.style.transform = `rotateX(${o[0] + rot[i]}deg) rotateY(${o[1] + rot[i]}deg)`; c.parentElement.classList.remove('hop'); void c.offsetWidth; c.parentElement.classList.add('hop'); });
  };
  if (!PG) myStats().then(s => { if (!PG) paintLvl(levelOf(s.games, s.wins)); });
  Promise.all([
    myRooms(['lobby', 'playing'], 1),
    sb.from('tournament_matches').select('id,tournament_id,round,status,p1_id,p2_id,p1_name,p2_name,room_id').in('status', ['ready', 'playing'])
  ]).then(async ([{data}, {data: ms}]) => {
    const el = $('#cont'); if (!el) return;
    const me = user.id, m = (ms || []).find(x => x.p1_id === me || x.p2_id === me);
    // Matches in your tournaments being played right now, to watch.
    const lv = (ms || []).filter(x => x.status === 'playing' && x.room_id && x.p1_id !== me && x.p2_id !== me).slice(0, 2);
    const ids = [...new Set([m, ...lv].filter(Boolean).map(x => x.tournament_id))];
    const {data: ts} = ids.length ? await sb.from('tournaments').select('*').in('id', ids) : {data: []};
    const tOf = x => (ts || []).find(t => t.id === x.tournament_id);
    const cards = [];
    if (m && tOf(m)) { const t = tOf(m); cards.push(`<a class="contc cupc" href="#/t/${esc(t.code)}"><span class="pulse"></span><span><small>Your ${stageName(t.rounds, m.round, t.format)} is ${m.status === 'ready' ? 'ready' : 'on'}</small><b>${esc(t.name)}</b></span><span class="go">Play</span></a>`); }
    else {
      let r = data && data[0];
      // A game you forfeited goes on without you: no Continue card for it.
      if (r && r.status === 'playing' && await gaveUp(r.id)) r = null;
      // A quick or ranked search still open: show it as a search you can cancel, not a lobby to wait in.
      const k = r && r.status === 'lobby' ? (await sb.from('game_rooms').select('kind').eq('id', r.id).maybeSingle()).data?.kind : null;
      if (r && (k === 'quick' || k === 'ranked')) cards.push(`<div class="contc srch"><span class="pulse"></span><span><small>Looking for a player</small><b>${esc(r.name)}</b></span><a class="go" href="#/room/${esc(r.code)}">Open</a><button class="x" type="button" data-cancel="${esc(r.id)}" aria-label="Cancel the search">×</button></div>`);
      else if (r) cards.push(`<a class="contc" href="#/room/${esc(r.code)}"><span class="pulse"></span><span><small>${r.status === 'playing' ? 'Game in progress' : 'Waiting in the lobby'}</small><b>${esc(r.name)}</b></span><span class="go">Continue</span></a>`);
    }
    for (const x of lv) { const t = tOf(x); if (t) cards.push(`<a class="contc livec" href="#/watch/${esc(x.id)}"><span class="pulse live"></span><span><small>Live now · ${esc(t.name)} · ${stageName(t.rounds, x.round, t.format)}</small><b>${esc(x.p1_name)} vs ${esc(x.p2_name)}</b></span><span class="go">${ICONS.eye}Watch</span></a>`); }
    if (!cards.length || !$('#cont')) return;
    el.hidden = false; el.innerHTML = cards.join('');
    el.onclick = async e => {
      const x = e.target.closest('[data-cancel]'); if (!x) return;
      x.closest('.contc').remove(); if (!el.children.length) el.hidden = true;
      const {error} = await sb.rpc('room_leave', {p_room: x.dataset.cancel});
      toast(error ? errMsg(error) : 'Search cancelled');
    };
  });
}

// Phones: keep sheets, and the field you're typing in, above the keyboard. iPhone browsers (Safari and Chrome, both
// WebKit) don't shrink the page for the keyboard: they slide the visible part of the screen instead, in an animation
// that only reports where it ended. So while the keyboard moves we follow it every frame, and sheets sit on the
// visible part with a transform (no relayout). Nothing here scrolls a field that is inside a sheet: that panned the
// screen again on every keyboard change and made the chat box bounce while typing.
(() => {
  const vv = window.visualViewport, root = document.documentElement;
  const typing = el => el && el.matches && el.matches('input:not([type=checkbox]):not([type=radio]):not([type=file]):not([type=range]),textarea,select');
  let H = 0, T = -1, kb = false, until = 0, raf = 0, tall = innerHeight;
  const sync = () => {
    if (!vv) return;
    const h = Math.round(vv.height), t = Math.max(0, Math.round(vv.offsetTop));
    if (h !== H) { H = h; root.style.setProperty('--vvh', h + 'px'); }
    if (t !== T) { T = t; root.style.setProperty('--vvt', t + 'px'); }
    // Android shrinks the page itself (interactive-widget=resizes-content), so compare with the tallest height seen.
    if (!typing(document.activeElement)) tall = Math.max(innerHeight, h);
    const gap = Math.max(innerHeight, tall) - h, k = kb ? gap > 80 : gap > 150;
    if (k !== kb) { kb = k; root.classList.toggle('kb', k); }
  };
  // Follow every frame for a moment after anything that can move the keyboard.
  const follow = ms => { until = Math.max(until, performance.now() + ms); if (!raf) raf = requestAnimationFrame(tick); };
  const tick = now => { sync(); raf = now < until ? requestAnimationFrame(tick) : 0; };
  if (vv) {
    vv.addEventListener('resize', () => { sync(); follow(400); });
    vv.addEventListener('scroll', () => { sync(); follow(250); });
    sync();
  }
  let t = 0;
  // A field on a normal page (not in a sheet) that the keyboard covers: bring it into view, once, without a glide.
  const show = () => {
    const f = document.activeElement; if (!typing(f) || f.closest('.overlay')) return;
    const r = f.getBoundingClientRect(), top = vv ? vv.offsetTop : 0, bottom = top + (vv ? vv.height : innerHeight);
    if (r.top < top + 8 || r.bottom > bottom - 8) f.scrollIntoView({block: 'center'});
  };
  document.addEventListener('focusin', e => { if (!typing(e.target)) return; follow(900); clearTimeout(t); t = setTimeout(show, 450); });
  document.addEventListener('focusout', () => follow(900));
})();

function sheet(html) {
  const d = document.createElement('div');
  d.className = 'overlay';
  d.innerHTML = `<div class="sheetm" role="dialog" aria-modal="true"><button class="x" type="button" aria-label="Close">×</button>${html}</div>`;
  document.body.appendChild(d);
  document.documentElement.classList.add('lock');
  // The slide-in plays once. Without this, a style change while typing (keyboard up or down) could replay it.
  setTimeout(() => d.classList.add('in'), 320);
  // Its own history entry on the same address, so the phone's Back closes the sheet instead of leaving the screen.
  const id = ++SHEET_ID, st = history.state || {};
  if (st.sh && !SHEETS.some(x => x.id === st.sh)) history.replaceState({...st, sh: id}, '');
  else history.pushState({n: st.n ?? NAV, p: st.p, sh: id}, '');
  let open = true;
  const close = fromBack => {
    if (!open) return; open = false;
    d.remove(); document.removeEventListener('keydown', esc_); window.removeEventListener('hashchange', onHash);
    const i = SHEETS.findIndex(x => x.id === id); if (i >= 0) SHEETS.splice(i, 1);
    if (!$('.overlay')) { document.documentElement.classList.remove('lock'); if (scrollY && $('.gs')) scrollTo(0, 0); }
    // Closed with ×, a tap outside or a button: take its entry back off, unless the code goes on to open a screen
    // (go() then swaps the entry for that screen) or another sheet (which takes the entry over).
    if (fromBack !== true) setTimeout(() => { if (history.state?.sh === id) history.back(); }, 0);
  };
  const onHash = () => close(true);
  const esc_ = e => { if (e.key === 'Escape') close(); };
  d.onclick = e => { if (e.target === d || e.target.closest('.x')) close(); };
  document.addEventListener('keydown', esc_);
  window.addEventListener('hashchange', onHash);
  SHEETS.push({id, close});
  return {el: d, close};
}

function joinSheet() {
  const s = sheet(`<h2>Join a game</h2><p class="lead">Type the 6-letter code of a room or tournament, or paste the invite link a friend sent you.</p>
    <form id="jf"><input class="in codein" id="jc" maxlength="80" placeholder="ABC123" autocomplete="off" autocapitalize="characters" spellcheck="false" aria-label="Room or tournament code, or invite link">
    <div id="jx"></div><button class="btn gold" type="submit">Join</button></form>
    <button class="sec jopen" id="jop" type="button" data-lopen>${ICONS.globe}<span>Browse open rooms</span><b class="ocount" data-live="open" data-l0 hidden></b></button>`);
  $('#jop', s.el).onclick = () => { s.close(); go('#/open'); };
  paintLive(); liveLoad(true);
  const inp = $('#jc', s.el); inp.focus();
  const codeOf = v => { const m = v.match(/\/(?:join|t|room|cj|club)\/([A-Za-z0-9]{6})/); return (m ? m[1] : v).toUpperCase().replace(/[^A-Z0-9]/g, ''); };
  inp.oninput = () => { if (!/\/(join|t|room|cj|club)\//.test(inp.value)) inp.value = inp.value.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 6); };
  $('#jf', s.el).onsubmit = e => {
    e.preventDefault(); const c = codeOf(inp.value);
    if (c.length !== 6) { $('#jx', s.el).innerHTML = '<div class="err">Codes have 6 letters and numbers.</div>'; return; }
    s.close(); go('#/join/' + c);
  };
}

function howSheet() {
  const g = GAMES.double_six;
  sheet(`<h2>How to play</h2>
    <ol class="steps"><li><b>Play</b><span>Pick a game (Double six dice, Snakes and ladders, Carrom or Kat) and set its rules.</span></li>
    <li><b>Invite</b><span>Send the room link or code to friends. They sign in and join the lobby.</span></li>
    <li><b>Roll</b><span>Players take turns. Everyone sees every roll live, on their own phone.</span></li>
    <li><b>Win</b><span>Highest total wins. Every game is saved to My games and the leaderboard.</span></li>
    <li><b>Friends</b><span>Search players by name, add them as friends, and invite them straight into your rooms and tournaments.</span></li>
    <li><b>Tournaments</b><span>Make a knockout cup, a round robin or a league, invite players, draw the fixtures and play it out.</span></li><li><b>Clubs</b><span>Start or join a club. Every game you play earns it points on the monthly club board, and owners can challenge other clubs.</span></li></ol>
    <h3 style="margin-top:18px">Double six dice</h3>${g.rulesHtml({dice: 2})}${GAMES.snakes ? `<h3 style="margin-top:18px">Snakes and ladders</h3>${GAMES.snakes.rulesHtml({exact: true, six: true})}` : ''}${GAMES.carrom ? `<h3 style="margin-top:18px">Carrom</h3>${GAMES.carrom.rulesHtml({players: 2, to: 0})}` : ''}${GAMES.kat ? `<h3 style="margin-top:18px">Kat (Nine Men's Morris)</h3>${GAMES.kat.rulesHtml(GAMES.kat.defaults)}` : ''}`);
}

// New games carry a Beta tag until they've been played for a while.
const betaTag = g => g && g.beta ? ' <span class="beta">Beta</span>' : '';

function renderRooms() {
  app.innerHTML = `${backLink()}<div style="display:flex;align-items:center;gap:12px;flex-wrap:wrap;margin-bottom:16px"><h1 class="sech" style="margin:0;font-size:clamp(34px,5vw,48px);flex:1 1 auto">Rooms</h1><a class="tbtn" href="#/open" style="padding:8px 16px">${ICONS.globe}Open rooms<b class="ocount" data-live="open" data-l0 hidden></b></a><button class="tbtn" id="joinb" type="button" style="padding:8px 16px">Join with code</button><a class="tbtn" href="#/play" style="background:var(--gold);color:var(--gold-ink);padding:8px 16px">New room</a></div>
    <section class="card pinv" id="pinv" data-kind="room" hidden style="margin-bottom:16px"></section>
    <section class="card"><div class="rooms" id="rl"><div class="empty">Loading your rooms…</div></div></section>`;
  $('#joinb').onclick = joinSheet;
  drawPendingInvites(); loadSocial();
  paintLive(); liveLoad(true);
  loadRooms();
}

const CAM = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linejoin="round" aria-hidden="true"><path d="M4 8h3l2-3h6l2 3h3v11H4z"/><circle cx="12" cy="13" r="3.5"/></svg>';
const GEAR = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="3.2"/><path d="M19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z"/></svg>';
const PEN = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 20h4L19 9a2.8 2.8 0 0 0-4-4L4 16z"/><path d="M13.5 6.5l4 4"/></svg>';

// The top of every profile, yours or someone else's: photo, name, title, level, rank and club.
function heroHtml(p, me) {
  const uid = p.user_id || (me ? user.id : ''), titles = p.tournaments?.titles?.length || 0;
  const L = me && PG ? PG : levelOf(p.all?.games || 0, p.all?.wins || 0);
  const lvl = (!me && COS.get(uid)?.level) || L.level;
  const avatar = me ? `<button class="avup" id="avb" type="button" aria-label="Change your photo">${av(0, p.name, uid)}<span class="cam">${CAM}</span></button>` : av(colorIx(uid), p.name, uid);
  return `<section class="card hero">
    <div class="hrow"><div class="hav">${avatar}${titles ? `<span class="crownb" title="Tournament champion">🏆</span>` : ''}</div>
      <div class="hid"><div class="hnm"><h2 id="pnm">${esc(p.name)}</h2>${me ? `<button class="ib" id="pen" type="button" aria-label="Change your name">${PEN}</button>` : ''}</div>${ttl(uid)}
        <div class="htags" id="htags"><span class="lvchip">${ICONS.star}Level <b id="plv">${lvl}</b></span></div>
        ${!me && p.stats?.last_played ? `<small class="hlast">Last played ${esc(shortDate(p.stats.last_played))}</small>` : ''}</div></div>
    ${me ? `<div class="hxp"><span class="xp"><i id="pxb" style="width:${L.into || 0}%"></i></span><small id="pnext">${100 - (L.into || 0)} XP to level ${L.level + 1}</small></div>` : ''}
    ${me && isGuest() ? `<a class="gstrip" href="#/save"><b>Guest account</b><span>Your progress is only on this phone. Save it to keep it.</span><em>Save</em></a>` : ''}
    ${me ? '' : `<div class="relb" id="relb"></div><div class="h2h" id="h2h" hidden></div>`}
    <div class="hwal" id="hwal">${walletCells(me && PG ? {coins: PG.coins, gems: PG.gems} : null, me)}</div>
  </section>`;
}
// Coins, gems and wealth rank, on every profile (public.player_wallet in 0068). Yours link to the wallet.
const RANK_IC = '<svg class="rkic" viewBox="0 0 24 24" aria-hidden="true"><path d="M7 2h4l1 6-3 2zM17 2h-4l-1 6 3 2z" fill="#c8363f"/><circle cx="12" cy="15" r="7.2" fill="#ffc94d" stroke="#b8862a" stroke-width="1.6"/><path d="m12 10.6 1.4 2.8 3 .4-2.2 2.1.5 3-2.7-1.4-2.7 1.4.5-3-2.2-2.1 3-.4z" fill="#b8862a"/></svg>';
const topPct = (rank, n) => { if (!rank || !n) return null; if (rank <= 3) return '#' + rank; const x = rank / n * 100; return 'Top ' + (x < 1 ? Math.max(.1, Math.ceil(x * 10) / 10) : Math.ceil(x)) + '%'; };
function walletCells(w, me) {
  const cell = (cls, ic, v, l, t, href) => `<${href ? `a href="${href}"` : 'div'} class="hw ${cls}"${t ? ` title="${esc(t)}"` : ''}><span class="hwi">${ic}</span><span class="hwt"><b>${v}</b><small>${l}</small></span></${href ? 'a' : 'div'}>`;
  const has = w && w.coins != null, rk = w && +w.coins > 0 && topPct(w.rank, w.players);
  return cell('c', COIN, has ? fmtShort(w.coins) : '—', 'Coins', has ? amtTitle(w.coins, 'coins') : '', me ? '#/wallet' : '')
    + cell('g', GEM, has ? fmtShort(w.gems) : '—', 'Gems', has ? amtTitle(w.gems, 'gems') : '', me ? '#/wallet' : '')
    + cell('r', RANK_IC, rk || '—', 'Wealth rank', w && w.rank ? `Number ${w.rank} of ${w.players} players by coins` : '');
}
let WAL_OK = true;
async function paintProfWallet(uid, me) {
  if (!WAL_OK) return null;
  const {data, error} = await sb.rpc('player_wallet', {p_user: uid});
  if (error) { if (error.code === 'PGRST202' || /player_wallet/.test(error.message || '')) WAL_OK = false; return null; }
  const el = $('#hwal'); if (!data || !el || (PROF && PROF.user_id !== uid && !me)) return data;
  el.innerHTML = walletCells(data, me);
  return data;
}
// Rank, season medals and club: filled in once they load.
async function paintTags(uid) {
  if (!RK_OK) return;
  const {data} = await sb.rpc('profile_cosmetics', {p_ids: [uid]});
  const r = data && data[0], el = $('#htags'); if (!r || !el) return;
  if (r.level && $('#plv') && uid !== user.id) $('#plv').textContent = r.level;
  el.insertAdjacentHTML('beforeend', `${r.tier ? tierChip(r.tier) : ''}${r.club ? `<span class="ctag">🛡️ ${esc(r.club)}</span>` : ''}${(r.medals || []).slice(0, 3).map(a => `<span class="medal">${MEDAL[a.place]} ${esc(seasonName(a.season))}</span>`).join('')}`);
}
const PS_CROWN = '<svg viewBox="0 0 24 18"><path d="M2 15 1 4l6 5 5-8 5 8 6-5-1 11z" fill="currentColor"/></svg>';
// The stats grid. Each one opens the games behind it.
function statsHtml(p, extra) {
  const st = p.stats || {games: 0, wins: 0}, rate = st.games ? Math.round(st.wins / st.games * 100) : 0;
  const cells = [['Games', st.games, 'data-gl="all"'], ['Wins', st.wins, 'data-gl="wins"', 1], ['Win rate', rate + '%', 'data-gl="all"'], ['Best streak', p.streak || 0, p.streak ? 'data-gl="streak"' : ''],
    ['Titles', p.tournaments?.titles?.length || 0, 'data-tl="titles"'], ...(extra || [])];
  return `<section class="pstats">${cells.map(([k, v, at, hi]) => `<button type="button" class="ps${hi ? ' hi' : ''}${k === 'Win rate' ? ' wr' : ''}" ${at || 'disabled'}><b>${hi ? `<i class="psc" aria-hidden="true">${PS_CROWN}</i>` : ''}${v}</b><span>${k}</span></button>`).join('')}</section>`;
}

async function renderProfile() {
  const nm = nameOf(user);
  app.innerHTML = `${backLink()}<a class="ib gear" href="#/settings" data-bar aria-label="Settings">${GEAR}</a><div class="page achp prof" id="ach">${heroHtml({name: nm, user_id: user.id}, true)}
    ${SK.page()}</div><input type="file" id="avf" accept="image/*" hidden>`;
  bindMyHero();
  // Your own profile opens from #/profile and from #/u/<your id> (tapping your own name), so check the page is still there, not the route.
  const at = location.hash;
  const [{data, error}] = await Promise.all([slow(sb.rpc('player_profile', {p_user: user.id})), slow(loadProgress(), 8000)]);
  const el = $('#ach'); if (location.hash !== at || !el) return;
  if (error && error.code !== 'PGRST202' && !/player_profile/.test(error.message || '')) {
    const sk = el.querySelector('.sk-page'); if (sk) sk.outerHTML = errState(error, renderProfile);
    return;
  }
  const p = data || {name: nm, user_id: user.id, stats: {games: 0, wins: 0}, all: {games: 0, wins: 0}, tournaments: {titles: [], finals: [], semis: 0, played: 0}, streak: 0, dice: {}, me: true};
  p.name = nm; p.user_id = user.id;
  const short = `<nav class="pshort" aria-label="Your things">
    <a href="#/wallet"><span class="psi">${COIN}</span><b title="${PG ? amtTitle(PG.coins, 'coins') : ''}">${PG ? fmtShort(PG.coins) : '—'}</b><small>Wallet</small></a>
    <a href="#/shop">${KICON.dice}<b>Locker</b><small>Looks to try</small></a>
    <a href="#/inventory">${ICONS.locker}<b>Inventory</b><small>What you own</small></a>
    <a href="#/activities/daily">${ICONS.gift}<b>Daily</b><small>Rewards</small></a></nav>`;
  el.innerHTML = heroHtml(p, true) + statsHtml(p, [['Ranked', '—', 'data-rk']]) + short
    + (error ? `<div class="card"><p class="lead" style="margin:0">Trophies and badges need the latest database update (0010_achievements.sql).</p></div>` : achievementsHtml(p));
  bindMyHero(); bindProfile(el, p); paintTags(user.id); paintAvatars(); paintProfWallet(user.id, true);
  const rk = el.querySelector('[data-rk]'); if (rk) rk.onclick = () => go('#/ranked');
  loadRanked().then(() => { const b = $('#ach [data-rk] b'); if (b) b.textContent = RK ? RK.points : '0'; });
}
// Your own hero card: tap the photo to change it, the pencil to change your name.
function bindMyHero() {
  const pick = () => isGuest() ? saveSheet('Save your progress to add a photo.') : photoSheet();
  const avb = $('#avb'); if (avb) avb.onclick = pick;
  const pen = $('#pen'); if (pen) pen.onclick = nameSheet;
  const f = $('#avf'); if (f) f.onchange = async e => { const x = e.target.files[0]; e.target.value = ''; if (x) await setPhoto(x); };
}
function photoSheet() {
  const has = !!AVS.get(user.id);
  if (!has) return $('#avf').click();
  const s = sheet(`<h2>Your photo</h2><div class="actions"><button class="btn gold" type="button" id="avc">Change photo</button><button class="btn danger" type="button" id="avr">Remove photo</button></div>`);
  s.el.querySelector('#avc').onclick = () => { s.close(); $('#avf').click(); };
  s.el.querySelector('#avr').onclick = e => confirmTap(e.currentTarget, 'Tap again to remove', async () => { s.close(); await setPhoto(null); });
}
function nameSheet() {
  const s = sheet(`<h2>Your name</h2><p class="lead">Friends see it in rooms, on the leaderboard and on your profile.</p>
    <form id="nf"><input class="in" id="nn" maxlength="24" autocomplete="nickname" enterkeyhint="done" value="${esc(nameOf(user))}" aria-label="Your name"><div class="actions"><button class="btn gold" type="submit">Save name</button></div></form>`);
  const inp = s.el.querySelector('#nn'); inp.focus(); inp.select();
  s.el.querySelector('#nf').onsubmit = async e => {
    e.preventDefault(); const n = inp.value.trim(); if (!n) return;
    const btn = e.target.querySelector('button'); busy(btn, true, '…');
    const {data, error} = await sb.auth.updateUser({data: {name: n}});
    if (error) { busy(btn, false); return toast(errMsg(error), 'err'); }
    user = data.user; updateMe(); s.close(); if ($('#pnm')) $('#pnm').textContent = nameOf(user); toast('Name saved. New rooms will use it.');
  };
}

// Settings: sound, language, notifications and your account, on a page of their own.
function renderSettings() {
  const signOut = async () => { await PUSH.forget(); await sb.auth.signOut(); user = null; updateMe(); go('#/login', 'root'); };
  app.innerHTML = `${backLink('#/profile', 'Profile')}<div class="page setp"><h1 class="sech">Settings</h1>
    <section class="card"><h3>Account</h3>
      <div class="acct">${av(0, nameOf(user), user.id)}<span><b>${esc(nameOf(user))}</b><small>${isGuest() ? 'Guest account. Your progress is only on this phone.' : esc(user.email || '')}</small></span></div>
      <div class="actions">${isGuest() ? `<a class="btn gold" href="#/save">Save your progress</a>` : ''}<button class="sec" type="button" id="sname">${PEN}<span>Change your name</span></button><button class="danger" id="out" type="button">Sign out</button></div></section>
    <section class="card" id="sapp"><h3>Appearance</h3>
      <label class="f">Light or dark</label><div class="chips" id="smd" role="group" aria-label="Light or dark">${[['system', 'Same as phone'], ['light', 'Light'], ['dark', 'Dark']].map(([k, l]) => `<button type="button" class="chip2" data-m="${k}" aria-pressed="${k === THEME.mode()}">${l}</button>`).join('')}</div>
      <p class="small" style="margin:8px 0 0"><a href="#/shop/theme">Change your board</a></p></section>
    ${settingsHtml()}
    <section class="card"><h3>Fair play</h3>
      <div class="actions"><a class="btn soft" href="#/fair">🎲 Fair dice check</a></div></section>
    <section class="card" id="swat" hidden><h3>Watching</h3><label class="f">Friends can watch my games</label>
      <div class="chips" id="swo" role="group" aria-label="Friends can watch my games">${[['on', 'On'], ['off', 'Off']].map(([k, l]) => `<button type="button" class="chip2" data-w="${k}" aria-pressed="false">${l}</button>`).join('')}</div>
      <p class="small muted" style="margin:6px 0 0">Your friends can follow your friendly and quick games live. They can't see the room chat or hear voice. Ranked games are never shown.</p></section>
    <p class="credit">Game Night by Fawad Iqbal<small>${esc(window.GN_CRASH?.version || '')}</small></p></div>`;
  bindSettings($('.setc'));
  $('#smd').onclick = e => { const b = e.target.closest('[data-m]'); if (b) THEME.set(b.dataset.m); };
  $('#sname').onclick = nameSheet;
  bindWatchSetting();
  $('#out').onclick = () => isGuest() ? guestSignOut(signOut) : signOut();
}

/* ---------- fair dice check (0023_fair_play.sql) ---------- */
// How often each face came up in online games, for everyone and for you, with a plain verdict.
// Before 0023 is run the function is missing: the page then shows only how rolls are made.
const FAIR = {game: '', days: 30};
// Chi-square with 5 degrees of freedom: above 15.09 happens by chance about 1 time in 100.
const fairChi = c => { const n = c.reduce((a, b) => a + b, 0); if (!n) return 0; const e = n / 6; return c.reduce((a, o) => a + (o - e) ** 2 / e, 0); };
function fairBars(c, label) {
  const n = c.reduce((a, b) => a + b, 0);
  if (!n) return `<div class="fset"><h3>${esc(label)}</h3><p class="small muted">No online rolls here yet.</p></div>`;
  const top = Math.max(...c.map(x => x / n), 1 / 6) * 1.15;
  return `<div class="fset"><h3>${esc(label)} <small>${n.toLocaleString()} ${n === 1 ? 'die' : 'dice'}</small></h3>
    <div class="fbars" style="--even:${(100 / 6 / top / 100).toFixed(4)}">${c.map((x, i) => `<div class="fb"><span class="fp">${(x / n * 100).toFixed(1)}%</span>
      <span class="ft"><i style="height:${(x / n / top * 100).toFixed(1)}%"></i></span><b>${i + 1}</b></div>`).join('')}</div></div>`;
}
function fairVerdict(c) {
  const n = c.reduce((a, b) => a + b, 0);
  if (n < 120) return ['🕐', 'Not enough rolls yet to tell. Check again after a few more games.'];
  return fairChi(c) <= 15.09 ? ['✅', 'These rolls look fair. Each face comes up about 1 time in 6, as it should.']
    : ['🔎', 'These counts are a little further from even than usual. Chance alone does this about 1 time in 100.'];
}
async function renderFair() {
  app.innerHTML = `${backLink('#/settings', 'Settings')}<div class="page fairp"><h1 class="sech">Fair dice</h1>
    <section class="card fhow"><h3>How online rolls are made</h3>
      <p>When you tap Roll, the server picks the dice, saves them and only then shows them to everyone. No phone chooses a number or sees it first,
      the server checks it's your turn, and the computer's automatic rolls for away players use the same dice.</p>
      <p class="small muted">Games against the computer are played on your phone and aren't counted here.</p></section>
    <div class="tabs gtabs" role="tablist">${[['', 'All games'], ...Object.values(GAMES).filter(x => !x.casual).map(x => [x.id, x.title])].map(([k, l]) => `<button type="button" role="tab" data-g="${k}" aria-selected="${FAIR.game === k}">${esc(l)}</button>`).join('')}</div>
    <div class="pills3" role="group" aria-label="Period">${[[7, '7 days'], [30, '30 days'], [365, '1 year']].map(([k, l]) => `<button type="button" data-d="${k}" aria-pressed="${FAIR.days === k}">${l}</button>`).join('')}</div>
    <section class="card" id="fst"><p class="muted">Counting the dice…</p></section></div>`;
  app.querySelector('.gtabs').onclick = e => { const b = e.target.closest('[data-g]'); if (b && b.dataset.g !== FAIR.game) { FAIR.game = b.dataset.g; renderFair(); } };
  app.querySelector('.pills3').onclick = e => { const b = e.target.closest('[data-d]'); if (b && +b.dataset.d !== FAIR.days) { FAIR.days = +b.dataset.d; renderFair(); } };
  const {data, error} = await sb.rpc('dice_stats', {p_game: FAIR.game || null, p_days: FAIR.days});
  const box = $('#fst'); if (!box) return;
  if (error || !data) { box.innerHTML = `<p class="muted" style="margin:0">The dice counts aren't ready yet. They'll show here soon.</p>`; return; }
  const [ic, txt] = fairVerdict(data.all || []);
  box.innerHTML = `<div class="fver"><span>${ic}</span><p>${txt}</p></div>
    ${fairBars(data.all || [], `Everyone, last ${FAIR.days === 365 ? 'year' : FAIR.days + ' days'}`)}
    ${fairBars(data.mine || [], 'Your rolls, all time')}
    <p class="small muted" style="margin:4px 0 0">The dashed line is 1 in 6 (16.7%). Short runs are never perfectly even, just like real dice.</p>`;
}

/* ---------- player profiles and achievements ---------- */
// Badges come from the player's saved games (2 or more players) and tournaments.
const BADGES = [
  {id: 'champ', icon: '🏆', name: 'Champion', desc: 'Win a tournament', v: p => p.tournaments.titles.length, goal: 1, n: true},
  {id: 'final', icon: '🥈', name: 'Finalist', desc: 'Reach a tournament final', v: p => p.tournaments.titles.length + p.tournaments.finals.length, goal: 1, n: true},
  {id: 'first', icon: '🎲', name: 'First win', desc: 'Win a game against friends', v: p => p.stats.wins, goal: 1},
  {id: 'streak', icon: '🔥', name: 'Hat-trick', desc: 'Win 3 games in a row', v: p => p.streak, goal: 3},
  {id: 'w10', icon: '⭐', name: 'Ten wins', desc: 'Win 10 games', v: p => p.stats.wins, goal: 10},
  {id: 'w50', icon: '👑', name: 'Dice royalty', desc: 'Win 50 games', v: p => p.stats.wins, goal: 50},
  {id: 'g25', icon: '🎮', name: 'Regular', desc: 'Play 25 games', v: p => p.stats.games, goal: 25},
  {id: 'g100', icon: '💯', name: 'Veteran', desc: 'Play 100 games', v: p => p.stats.games, goal: 100},
  {id: 'high', icon: '🎰', name: 'High roller', desc: 'Score 30 or more in one roll', v: p => p.dice.best_result || 0, goal: 30},
  {id: 'chain3', icon: '⚡', name: 'Living dangerously', desc: 'Roll 2 double sixes in a row and keep the roll', v: p => p.dice.longest_chain || 0, goal: 3},
  {id: 'chains', icon: '🌋', name: 'Chain master', desc: 'Score 10 double six chains', v: p => p.dice.chains || 0, goal: 10},
  {id: 'bust', icon: '💥', name: 'So close', desc: 'Lose a roll to three double sixes', v: p => p.dice.cancels || 0, goal: 1},
  {id: 'snake', icon: '🪜', name: 'Ladder climber', desc: 'Win a game of Snakes and ladders', v: p => p.by_game?.snakes?.wins || 0, goal: 1, game: 'snakes'}
];
const shortDate = ts => { try { return new Date(ts).toLocaleDateString(undefined, {day: 'numeric', month: 'short', year: 'numeric'}); } catch (e) { return ''; } };

// Which badge lists which games or tournaments when tapped.
const BADGE_LIST = {champ: ['t', 'titles'], final: ['t', 'finals+'], first: ['g', 'wins'], streak: ['g', 'streak'], w10: ['g', 'wins'], w50: ['g', 'wins'],
  g25: ['g', 'all'], g100: ['g', 'all'], high: ['g', 'high'], chain3: ['g', 'chain3'], chains: ['g', 'chains'], bust: ['g', 'bust'], snake: ['g', 'snake']};
const GAME_FILTERS = {all: () => true, wins: g => g.rank === 1, high: g => g.best_result >= 30, chain3: g => g.longest_chain >= 3, chains: g => g.chains > 0,
  bust: g => g.cancels > 0, snake: g => g.game === 'snakes' && g.rank === 1};
let PROF = null;   // the profile on screen, so its parts can open their details

function achievementsHtml(p) {
  const t = p.tournaments, ds = p.by_game?.double_six || {}, mine = p.me;
  const badges = BADGES.filter(b => !b.game || GAMES[b.game]).map(b => { const v = b.v(p) || 0; return {...b, v, got: v >= b.goal}; })
    .sort((a, b) => b.got - a.got);
  const got = badges.filter(b => b.got).length;
  const cab = [['🏆', 'Champion', t.titles.length, 'gold', 'titles'], ['🥈', 'Runner-up', t.finals.length, 'silver', 'finals'], ['🥉', 'Semi-finals', t.semis, 'bronze', 'semis']];
  const trophy = (x, sub) => `<li class="tap" data-t="${esc(x.id || '')}" tabindex="0" role="button"><span class="ti">${x.ic}</span><span class="tn"><b>${esc(x.name)}</b><small>${sub}</small></span><span class="chev" aria-hidden="true">›</span></li>`;
  const list = [...t.titles.map(x => trophy({...x, ic: '🏆'}, `Champion · ${x.players} players · ${esc(shortDate(x.at))}`)),
    ...t.finals.map(x => trophy({...x, ic: '🥈'}, `Runner-up${x.champion ? ' to ' + esc(x.champion) : ''} · ${x.players} players · ${esc(shortDate(x.at))}`))].join('');
  const recent = (p.recent || []).map(r => `<button type="button" class="rf r${Math.min(r.rank, 3)}" data-g="${esc(r.id || '')}" title="${esc((GAMES[r.game]?.title || r.game) + ' · ' + shortDate(r.at))}" aria-label="${esc(`${r.rank === 1 ? 'Won' : ordinal(r.rank) + ' place'}, ${GAMES[r.game]?.title || r.game}, ${shortDate(r.at)}`)}">${r.rank === 1 ? 'W' : ordinal(r.rank)}</button>`).join('');
  const recs = [['Best game', ds.best ?? 0, ds.best_id ? `data-g="${esc(ds.best_id)}"` : ''], ['Average', ds.avg != null ? (+ds.avg).toFixed(1) : '0', 'data-gl="all"'],
    ['Best roll', p.dice.best_result || 0, p.dice.best_result_id ? `data-g="${esc(p.dice.best_result_id)}"` : ''], ['Longest win streak', p.streak, p.streak ? 'data-gl="streak"' : '']];
  return `<section class="card trophies2"><h3><span class="h3i" aria-hidden="true">🏆</span>Trophy cabinet</h3>
      <div class="cab">${cab.map(([ic, l, n, c, k]) => `<button type="button" class="cb ${c}${n ? '' : ' none'}" data-tl="${k}"><span class="ci">${ic}</span><b>${n}</b><span>${l}</span></button>`).join('')}</div>
      ${list ? `<ul class="trl">${list}</ul>` : `<p class="muted small" style="margin:10px 0 0">${mine ? 'No tournament titles yet. Win a tournament and it shows up here.' : 'No tournament titles yet.'}</p>`}
      ${t.played ? `<button type="button" class="tlink small" data-tl="list" style="display:inline-block;margin-top:12px">${t.played} tournament${t.played === 1 ? '' : 's'} played ›</button>` : `<p class="muted small" style="margin:10px 0 0">No tournaments played yet</p>`}</section>
    <section class="card"><h3>Badges <span class="muted cnt">${got} of ${badges.length}</span></h3>
      <ul class="badges">${badges.map(b => `<li class="bd${b.got ? ' got' : ''}" data-b="${b.id}" tabindex="0" role="button" aria-label="${esc(b.name + (b.got ? ', unlocked' : `, ${Math.min(b.v, b.goal)} of ${b.goal}`))}"><span class="bi">${b.icon}</span><b>${esc(b.name)}${b.n && b.v > 1 ? ` ×${b.v}` : ''}</b><small>${esc(b.desc)}</small>${b.got ? '' : `<span class="bdp"><i style="width:${Math.min(100, Math.round(b.v / b.goal * 100))}%"></i></span><small class="bv">${Math.min(b.v, b.goal)} of ${b.goal}</small>`}</li>`).join('')}</ul></section>
    <section class="card"><h3>Records</h3>
      <div class="kpis recs">${recs.map(([k, v, at]) => at ? `<button type="button" class="kp" ${at}><b>${v}</b><span>${k} ›</span></button>` : `<div><b>${v}</b><span>${k}</span></div>`).join('')}</div>
      ${recent ? `<div class="rform"><span class="small muted">Last games</span><span class="rfs">${recent}</span></div>` : ''}
      <p class="muted small" style="margin:10px 0 0">Double six records. Games with 2 or more players count. Tap anything to see the games.</p></section>`;
}

// Taps inside a profile: badges, trophies, tournaments, records and games all open their details.
function bindProfile(root, p) {
  PROF = p;
  root.onclick = e => {
    const el = e.target.closest('[data-b],[data-tl],[data-t],[data-g],[data-gl]'); if (!el || !root.contains(el)) return;
    if (el.dataset.b) return badgeSheet(p, el.dataset.b);
    if (el.dataset.tl) return tourListSheet(p, el.dataset.tl);
    if (el.dataset.t) return tournamentSheet(el.dataset.t);
    if (el.dataset.g) return go('#/game/' + el.dataset.g);
    if (el.dataset.gl) return gamesSheet(p, el.dataset.gl);
  };
  root.onkeydown = e => { if ((e.key === 'Enter' || e.key === ' ') && e.target.matches('[data-b],[data-t]')) { e.preventDefault(); e.target.click(); } };
}

const TL_TITLES = {titles: 'Tournaments won', finals: 'Finals', 'finals+': 'Finals reached', semis: 'Semi-finals', list: 'Tournaments played'};
function tourItems(p, kind) {
  const t = p.tournaments;
  if (kind === 'titles') return t.titles.map(x => ({...x, ic: '🏆', sub: 'Champion'}));
  if (kind === 'finals') return t.finals.map(x => ({...x, ic: '🥈', sub: `Runner-up${x.champion ? ' to ' + x.champion : ''}`}));
  if (kind === 'finals+') return [...tourItems(p, 'titles'), ...tourItems(p, 'finals')].sort((a, b) => (a.at < b.at) - (a.at > b.at));
  if (kind === 'semis') return (t.semi_list || []).map(x => ({...x, ic: '🥉', sub: `Semi-final${x.champion ? ' · ' + x.champion + ' won' : ''}`}));
  return (t.list || []).map(x => ({...x, ic: x.status !== 'finished' ? '🎯' : x.champion === p.name && !x.out_round ? '🏆' : x.out_round === x.rounds ? '🥈' : x.rounds >= 2 && x.out_round === x.rounds - 1 ? '🥉' : '🎲',
    sub: x.status !== 'finished' ? (x.out_round ? `Out in the ${stageName(x.rounds, x.out_round, x.format)}` : 'Still playing') : !x.out_round && (!x.champion || x.champion === p.name) ? 'Champion' : !x.out_round ? 'Played' : `Out in the ${stageName(x.rounds, x.out_round, x.format)}`}));
}
function tourListHtml(items) {
  return items.length ? `<ul class="trl">${items.map(x => `<li class="tap" data-t="${esc(x.id || '')}" tabindex="0" role="button"><span class="ti">${x.ic}</span><span class="tn"><b>${esc(x.name)}</b><small>${esc(x.sub)} · ${x.players} players${x.at ? ' · ' + esc(shortDate(x.at)) : ''}</small></span><span class="chev" aria-hidden="true">›</span></li>`).join('')}</ul>`
    : '<p class="muted">None yet.</p>';
}
function bindTourList(s) {
  s.el.querySelector('.sheetm').addEventListener('click', e => { const li = e.target.closest('[data-t]'); if (li && li.dataset.t) { s.close(); tournamentSheet(li.dataset.t); } });
}
function tourListSheet(p, kind) {
  const items = tourItems(p, kind);
  const s = sheet(`<h2>${esc(TL_TITLES[kind] || 'Tournaments')}</h2><p class="lead">${esc(p.me ? 'Yours' : p.name + "'s")} · tap one to see every match.</p>${tourListHtml(items)}`);
  bindTourList(s);
}

async function playerGames(p) {
  if (p._games) return p._games;
  // player_games2 (0070) adds how each game was played; before it, player_games.
  let {data, error} = await sb.rpc('player_games2', {p_user: p.user_id, p_limit: 200});
  if (error && error.code === 'PGRST202') ({data, error} = await sb.rpc('player_games', {p_user: p.user_id, p_limit: 200}));
  if (error) throw error;
  const list = data || [];
  // Who played in each game, for the "vs" part of the card. Your own games come straight from your history;
  // anyone else's need 0053. Without it the card still shows, just without the opponent.
  let people = new Map();
  try {
    if (p.me) {
      const r = await sb.from('game_results').select('id,players').order('finished_at', {ascending: false}).limit(200);
      if (!r.error) (r.data || []).forEach(g => people.set(g.id, g.players));
    } else {
      const r = await sb.rpc('player_game_people', {p_user: p.user_id, p_limit: 200});
      if (!r.error) (r.data || []).forEach(g => people.set(g.id, g.people));
    }
  } catch (e) {}
  p._games = list.map(g => ({...g, winner_names: g.winners || [], _n: g.players,
    players: people.get(g.id) || [{user_id: p.user_id, name: p.name, score: g.score, rank: g.rank, seat: 0}]}));
  return p._games;
}
function gameRows(list, uid) {
  return list.length ? `<div class="glist mhlist">${gameDays(list, uid)}</div>` : '<p class="muted">No games yet.</p>';
}
const GL_TITLES = {all: 'Games', wins: 'Wins', streak: 'Longest win streak', high: 'Rolls of 30 or more', chain3: 'Chains of 3 rolls', chains: 'Games with double six chains', bust: 'Rolls lost to three double sixes', snake: 'Snakes and ladders wins'};
async function gamesSheet(p, kind, s0) {
  const s = s0 || sheet(`<h2>${esc(GL_TITLES[kind] || 'Games')}</h2><div class="gl"><div class="spinner"></div></div>`);
  let list;
  try { list = await playerGames(p); } catch (e) { const el = $('.gl', s.el); if (el) el.innerHTML = errState(e); return; }
  const el = $('.gl', s.el); if (!el) return;
  const ids = new Set(p.streak_ids || []);
  el.innerHTML = gameRows(kind === 'streak' ? list.filter(g => ids.has(g.id)) : list.filter(GAME_FILTERS[kind] || GAME_FILTERS.all), p.user_id);
  paintAvatars(el);
}

function badgeSheet(p, id) {
  const b = BADGES.find(x => x.id === id); if (!b) return;
  const v = b.v(p) || 0, got = v >= b.goal, [type, kind] = BADGE_LIST[id] || ['g', 'all'];
  const s = sheet(`<div class="bhead${got ? ' got' : ''}"><span class="bi">${b.icon}</span><div><h2>${esc(b.name)}${b.n && v > 1 ? ` ×${v}` : ''}</h2><p class="muted" style="margin:0">${esc(b.desc)}</p></div></div>
    <p class="bstate">${got ? `<b class="ok">✓ Unlocked</b>` : `<span class="bdp"><i style="width:${Math.min(100, Math.round(v / b.goal * 100))}%"></i></span><b>${Math.min(v, b.goal)} of ${b.goal}</b>`}</p>
    <h3 class="small muted" style="margin:14px 0 6px">${type === 't' ? 'Which tournaments' : 'Which games'}</h3>
    ${type === 't' ? tourListHtml(tourItems(p, kind)) : `<div class="gl">${SK.rows(3)}</div>`}`);
  if (type === 't') bindTourList(s); else gamesSheet(p, kind, s);
}

// A tournament's summary: champion, every stage and match, and every player. Anyone signed in can open it.
async function tournamentSheet(id) {
  if (!id) return;
  const s = sheet(`<div class="tsum">${SK.rows(3)}</div>`);
  const {data: t, error} = await sb.rpc('tournament_card', {p_t: id});
  const el = $('.tsum', s.el); if (!el) return;
  if (error || !t) { el.innerHTML = `<h2>Tournament</h2><p class="lead">${error ? esc(errMsg(error)) : "This tournament isn't available."}</p>`; return; }
  const g = GAMES[t.game] || {title: t.game, rulesSummary: () => ''};
  const fin = isKO(t) && t.matches.find(m => m.round === t.rounds);
  const runner = fin && fin.winner_id ? (fin.winner_id === fin.p1_id ? {id: fin.p2_id, name: fin.p2_name} : {id: fin.p1_id, name: fin.p1_name}) : null;
  const pl = (id_, name, won) => id_ ? `<span class="mp${won ? ' w' : ''}" data-prof="${esc(id_)}">${av(colorIx(id_), name, id_)}<b>${esc(name || '?')}</b></span>` : `<span class="mp tbd"><b>${esc(name || 'Bye')}</b></span>`;
  const rounds = [...new Set(t.matches.map(m => m.round))].sort((a, b) => b - a);
  el.innerHTML = `<p class="kick">${esc(g.title)} · ${t.players.length} players${t.finished_at ? ' · ' + esc(shortDate(t.finished_at)) : ''}</p><h2>${esc(t.name)}${t.status === 'finished' ? ' <span class="tcup" aria-hidden="true">🏆</span>' : ''}</h2>
    ${t.status === 'finished' && t.format === 'clubs' ? `<div class="podt"><div class="c1">${crown}<b>${esc(t.champion_name || '?')}</b><small>${t.winner_club ? 'Winners' : 'Result'}</small></div></div>`
      : t.status === 'finished' ? `<div class="podt"><div class="c1" data-prof="${esc(t.champion_id || '')}">${crown}${av(colorIx(t.champion_id), t.champion_name, t.champion_id)}<b>${esc(t.champion_name || '?')}</b><small>🏆 Champion</small></div>${runner && runner.id ? `<div class="c2" data-prof="${esc(runner.id)}">${av(colorIx(runner.id), runner.name, runner.id)}<b>${esc(runner.name)}</b><small>🥈 Runner-up</small></div>` : ''}</div>`
      : `<p class="lead">In progress${t.rounds ? ` · ${stageName(t.rounds, Math.max(1, ...t.matches.filter(m => m.status !== 'waiting').map(m => m.round)), t.format)}` : ''}</p>`}
    ${rounds.map(r => `<h3 class="sth"><span>${esc(stageName(t.rounds, r, t.format))}</span></h3><ul class="mlist">${t.matches.filter(m => m.round === r && m.status !== 'waiting').map(m => `<li class="${m.game_id ? 'tap' : ''}"${m.game_id ? ` data-g="${esc(m.game_id)}" role="button" tabindex="0"` : ''}>${pl(m.p1_id, m.p1_name, m.winner_id && m.winner_id === m.p1_id)}<span class="sc${m.p1_score != null && m.status !== 'bye' && !m.walkover ? ' pill' : ''}">${m.status === 'bye' ? 'bye' : m.walkover ? 'w/o' : m.p1_score != null ? `${m.p1_score} – ${m.p2_score}` : m.status === 'playing' ? 'live' : 'vs'}</span>${pl(m.p2_id, m.p2_name, m.winner_id && m.winner_id === m.p2_id)}${m.game_id ? '<span class="chev" aria-hidden="true">›</span>' : ''}</li>`).join('') || '<li class="muted small">Not played yet</li>'}</ul>`).join('')}
    ${t.member && t.code ? `<a class="btn gold tgo" href="#/t/${esc(t.code)}">Open the tournament page <span aria-hidden="true">→</span></a>` : ''}`;
  el.onclick = e => { const m = e.target.closest('[data-g]'); if (m && !e.target.closest('[data-prof]')) go('#/game/' + m.dataset.g); };
}

async function loadAchievements(uid, el) {
  if (!el) return;
  el.innerHTML = SK.rows(3);
  const {data, error} = await slow(sb.rpc('player_profile', {p_user: uid}));
  if (!el.isConnected) return;
  if (error || !data) { el.innerHTML = error && error.code !== 'PGRST202' ? errState(error, () => loadAchievements(uid, el)) : ''; return; }
  el.innerHTML = achievementsHtml(data); bindProfile(el, data);
}

// Another player's profile: photo, level, stats, trophies and badges. Anyone signed in can open it.
async function renderPlayer(uid) {
  if (!/^[0-9a-f-]{36}$/i.test(uid || '')) return go('#/', 'replace');
  if (uid === user.id) return renderProfile();
  app.innerHTML = `${backLink('#/', 'Back')}<div class="loading" role="status"><div class="dload" aria-hidden="true"><i></i><i></i></div><p>Opening profile…</p></div>`;
  const {data: p, error} = await slow(sb.rpc('player_profile', {p_user: uid}));
  if (parse().a !== 'u' || parse().b !== uid) return;
  if (error || !p) {
    const old = error && (error.code === 'PGRST202' || /player_profile/.test(error.message || ''));
    if (error && !old) { app.innerHTML = `${backLink('#/', 'Back')}<div class="center">${errState(error, () => renderPlayer(uid))}</div>`; return; }
    app.innerHTML = `${backLink('#/', 'Back')}<div class="center"><div class="card narrow"><h2>${old ? 'Profiles are almost ready' : 'Player not found'}</h2><p class="lead">${old ? 'Player profiles need the latest database update (0010_achievements.sql).' : "This player doesn't exist any more."}</p></div></div>`;
    return;
  }
  AVS.set(uid, p.avatar_path || null);
  p.user_id = uid;
  const t = p.tournaments || {};
  const more = `<div class="pshort pmore" id="pmore">
    <div><span class="psi">${ICONS.star}</span><b id="pmlv">${COS.get(uid)?.level || levelOf(p.all?.games || 0, p.all?.wins || 0).level}</b><small>Level</small></div>
    <div><span class="psi">${ICONS.locker}</span><b id="pmown">—</b><small>Looks owned</small></div>
    <button type="button" data-tl="list"><span class="psi">${ICONS.trophy}</span><b>${t.played || 0}</b><small>Tournaments</small></button>
    <button type="button" data-gl="all"${p.games_together ? '' : ' disabled'}><span class="psi">${ICONS.friends}</span><b>${p.games_together || 0}</b><small>With you</small></button></div>`;
  app.innerHTML = `${backLink('#/', 'Back')}<div class="page achp prof">${heroHtml(p, false)}${statsHtml(p, [['Ranked', '—', 'disabled data-rko']])}${more}${achievementsHtml(p)}
    ${isGuest() ? '' : `<p class="rptl"><button type="button" class="tlink small" id="rpt">Report ${esc(p.name)}</button></p>`}</div>`;
  paintRel(p); bindProfile($('.achp'), p); loadH2H(uid); paintTags(uid);
  paintProfWallet(uid, false).then(w => { if (!w || parse().b !== uid) return;
    const o = $('#pmown'); if (o) o.textContent = w.owned ?? '—';
    const r = $('.achp [data-rko] b'); if (r) r.textContent = w.ranked ?? '0'; });
  const rb = $('#rpt'); if (rb) rb.onclick = () => reportSheet(p);
}

// Report a player to the Game Night team (public.report_player in 0047). One report a day about the same person.
const REPORT_WHY = [['cheating', 'Cheating'], ['abuse', 'Rude or abusive chat'], ['name', 'Bad name'], ['photo', 'Bad photo'], ['spam', 'Spam'], ['other', 'Something else']];
function reportSheet(p) {
  let room = null; try { room = (/^[A-Z0-9]{6}$/.exec(sessionStorage.getItem('gn-last-room') || '') || [null])[0]; } catch (e) {}
  const s = sheet(`<h2>Report ${esc(p.name)}</h2><p class="lead">The Game Night team looks at every report. ${esc(p.name)} isn't told who sent it.</p>
    <form id="rpf"><div class="chips" id="rpw" role="group" aria-label="What happened">${REPORT_WHY.map(([k, l]) => `<button type="button" class="chip2" data-r="${k}" aria-pressed="false">${l}</button>`).join('')}</div>
    <label class="f" style="margin-top:12px">What happened (optional)<input class="in" id="rpn" maxlength="300" enterkeyhint="send" placeholder="A few words help us check"></label>
    <div class="actions"><button class="btn gold" type="submit" id="rps" disabled>Send report</button></div></form>`);
  let why = null;
  s.el.querySelector('#rpw').onclick = e => {
    const b = e.target.closest('[data-r]'); if (!b) return;
    why = b.dataset.r; s.el.querySelectorAll('#rpw [data-r]').forEach(x => x.setAttribute('aria-pressed', String(x === b)));
    s.el.querySelector('#rps').disabled = false;
  };
  s.el.querySelector('#rpf').onsubmit = async e => {
    e.preventDefault(); if (!why) return;
    const btn = s.el.querySelector('#rps'); busy(btn, true, 'Sending…');
    const {error} = await sb.rpc('report_player', {p_user: p.user_id, p_reason: why, p_note: s.el.querySelector('#rpn').value.trim() || null, p_room: room});
    if (error) {
      busy(btn, false);
      if (error.code === 'PGRST202' || /report_player/.test(error.message || '')) return toast('Reports need the latest database update (0047_admin_moderation.sql).', 'err');
      return toast(errMsg(error), 'err');
    }
    s.close(); toast(`Thanks. We'll look into it.`);
  };
}

function paintRel(p) {
  const el = $('#relb'); if (!el) return;
  const r = p.relation;
  el.innerHTML = r === 'friend' ? `<span class="pill fr">✓ Friends</span><button class="fbtn gold" type="button" id="rinv">Invite to a game</button>`
    : r === 'sent' ? `<span class="pill">Friend request sent</span>`
    : r === 'received' ? `<button class="fbtn ok" type="button" id="radd">Accept friend request</button>`
    : `<button class="fbtn add" type="button" id="radd">${ICONS.friends}<span>Add friend</span></button>`;
  const inv = $('#rinv'); if (inv) inv.onclick = () => inviteSheet({user_id: p.user_id, name: p.name});
  if (r === 'friend') loadLive().then(() => { const g = liveOf(p.user_id), b = $('#relb'); if (!g || !b || $('#rwat') || parse().b !== p.user_id) return;
    b.insertAdjacentHTML('afterbegin', `<a class="fbtn gold" id="rwat" href="#/room/${esc(g.code)}">${ICONS.eye}<span>Watch live</span></a>`); });
  const add = $('#radd'); if (add) add.onclick = async () => {
    busy(add, true, '…');
    const {data, error} = await sb.rpc('friend_request', {p_user: p.user_id});
    if (error) { busy(add, false); return toast(errMsg(error), 'err'); }
    beep('join'); toast(data === 'friend' ? `You and ${p.name} are friends now` : `Friend request sent to ${p.name}`);
    p.relation = data; paintRel(p);
  };
}

function syncPhotoButtons() {
  const has = !!AVS.get(user.id);
  if ($('#avc')) $('#avc').textContent = has ? 'Change photo' : 'Add a photo';
  if ($('#avr')) $('#avr').hidden = !has;
}
// Crop to a centred square and shrink, so photos are small and look the same everywhere.
async function squarePhoto(file, size = 320) {
  let src;
  try { src = await createImageBitmap(file, {imageOrientation: 'from-image'}); }
  catch (e) { src = await new Promise((ok, no) => { const i = new Image(); i.onload = () => ok(i); i.onerror = () => no(new Error("That image couldn't be opened")); i.src = URL.createObjectURL(file); }); }
  const w = src.width, h = src.height, s = Math.min(w, h), c = document.createElement('canvas');
  c.width = c.height = size;
  const g = c.getContext('2d'); g.imageSmoothingQuality = 'high';
  g.drawImage(src, (w - s) / 2, (h - s) / 2, s, s, 0, 0, size, size);
  const blob = (type, q) => new Promise(r => c.toBlob(r, type, q));
  let b = await blob('image/webp', .86);
  if (!b || b.type !== 'image/webp') b = await blob('image/jpeg', .88);
  return b;
}
async function setPhoto(file) {
  const btn = $('#avc'); busy(btn, true, file ? 'Uploading…' : 'Removing…');
  try {
    const old = AVS.get(user.id);
    let path = null;
    if (file) {
      if (!/^image\//.test(file.type)) throw new Error('Choose a photo (JPG, PNG or similar)');
      const b = await squarePhoto(file);
      path = `${user.id}/${Date.now()}.${b.type === 'image/webp' ? 'webp' : 'jpg'}`;
      const {error} = await sb.storage.from('avatars').upload(path, b, {contentType: b.type, cacheControl: '31536000', upsert: false});
      if (error) throw error;
    }
    const {error: e2} = await sb.rpc('profile_set_avatar', {p_path: path});
    if (e2) { if (path) sb.storage.from('avatars').remove([path]); throw e2; }
    if (old) sb.storage.from('avatars').remove([old]);
    AVS.set(user.id, path); paintAvatars(); toast(file ? 'Photo saved. Friends see it everywhere.' : 'Photo removed');
  } catch (e) { toast(errMsg(e), 'err'); }
  busy(btn, false); syncPhotoButtons();
}

/* ---------- history and scorecards ---------- */
// One game result card, used wherever a game is listed: Your games, a profile's games, a badge's games.
// uid: whose side the card is told from (you, or the player whose profile it is).
// How a saved game was played, labelled like the big games do: Coin table with its entry, Friendly, Ranked or Tournament.
// Games saved since 0070 carry mode and stake; older ones are read from the room's name where it says.
function playedAs(g, short) {
  let m = g.mode, st = +g.stake || 0;
  const qn = /^Quick match · (\d+) coins$/.exec(g.room_name || '');
  if (!m) m = qn ? 'coins' : g.room_name === 'Ranked match' ? 'ranked' : g.room_name === 'Quick match' ? 'friendly'
    : / · (Final|Semi-final|Quarter-final|Round \d+|Matchday \d+)$/.test(g.room_name || '') ? 'tournament' : null;
  if (m === 'coins' && !st && qn) st = +qn[1];
  return m === 'coins' && st ? {m, st, html: `<span class="pltag pc" title="Coin table">${COIN}<b>${fmtShort(st)}</b>${short ? '' : '<span>Coin table</span>'}</span>`}
    : m === 'friendly' ? {m, html: '<span class="pltag pf">Friendly</span>'} : m === 'ranked' ? {m, html: '<span class="pltag pr">Ranked</span>'}
    : m === 'tournament' ? {m, html: '<span class="pltag pt">Tournament</span>'} : {m: null, html: ''};
}
// A quick match's saved name carries the raw entry ("Quick match · 100000000 coins"): the label shows it instead.
const gameName = g => /^Quick match · \d+ coins$/.test(g.room_name || '') ? 'Quick match' : g.room_name || '';
function gameItem(g, uid = user.id) {
  const me = g.players.find(p => p.user_id === uid) || {};
  const gm = GAMES[g.game] || {title: g.game};
  const all = Math.max(g._n || 0, g.players.length), teams = OUTCOME.isTeams(g.game, all);
  const mates = teams ? (gameEnd(g, uid).mine?.players || []).map(p => p.user_id) : [];
  const opp = g.players.filter(p => p.user_id !== uid && !mates.includes(p.user_id)).sort((a, b) => (a.rank || 9) - (b.rank || 9));
  const n = teams ? 2 : all;   // two teams: a win or a loss, never "3rd of 4"
  const res = gameRes(g, me), best = opp[0];
  const first = p => esc((p.name || '?').split(' ')[0]);
  const names = opp.length ? opp.slice(0, 2).map(first).join(', ') + (opp.length > 2 ? ` +${opp.length - 2}` : '') : n > 1 ? `${n - 1} player${n > 2 ? 's' : ''}` : 'Solo game';
  const tag = res === 'w' ? 'Win' : res === 'd' ? 'Draw' : 'Loss';
  const sq = gm.unit === 'square';
  const when = (() => { try { const d = new Date(g.finished_at); return d.toLocaleTimeString(undefined, {hour: 'numeric', minute: '2-digit'}); } catch (e) { return ''; } })();
  const label = `${tag}${n > 2 && me.rank ? `, ${ordinal(me.rank)} of ${n}` : ''}, ${gm.title}, against ${opp.map(p => p.name).join(', ') || 'nobody'}, ${me.score ?? 0}${best ? ' to ' + best.score : ''}`;
  const avs = opp.length ? `<span class="mhavs" aria-hidden="true">${opp.slice(0, 3).map(p => av(p.seat, p.name, p.user_id)).join('')}</span>` : '';
  return `<a class="gitem mh ${res}" href="#/game/${esc(g.id)}" aria-label="${esc(label)}">
    <span class="mhres" aria-hidden="true"><b>${tag}</b>${n > 2 && me.rank ? `<small>${ordinal(me.rank)} of ${n}</small>` : ''}</span>
    <span class="mhmid"><span class="mhg"><span class="mhart" aria-hidden="true">${gm.art || ''}</span><span>${esc(MH_SHORT[g.game] || gm.title)}</span><i>·</i><span>${esc(when)}</span></span>
      <span class="mhvs">${playedAs(g, true).html}<em class="mvs" aria-hidden="true">vs</em>${avs}<span class="mhn">${names}</span></span></span>
    <span class="mhsc" aria-hidden="true"><span><b class="me">${me.score ?? '–'}</b>${best ? `<i>–</i><b>${best.score}</b>` : ''}</span><small>${sq ? 'squares' : esc(gm.unit || 'points')}</small></span></a>`;
}
const MH_SHORT = {double_six: 'Double six', snakes: 'Snakes', carrom: 'Carrom', kat: 'Kat'};
// w win, d tie at the top, l anything else.
// A profile's list can come without the other players' rows, so the saved winners settle a tie there.
const gameEnd = (g, uid) => OUTCOME.of(g.game, g.players.map(p => ({...p, rk: p.rank})), uid);
const gameRes = (g, me) => {
  if (g.players.length > 1) return {win: 'w', tie: 'd'}[gameEnd(g, me.user_id).result] || 'l';
  return me.rank === 1 ? ((g.winner_names || []).length > 1 && !OUTCOME.isTeams(g.game, g._n || 0) ? 'd' : 'w') : 'l';
};
// "Today", "Yesterday", "Mon 14 Dec": headers between days, like a match history in a phone game.
function dayLabel(ts) {
  const d = new Date(ts), t = new Date(); t.setHours(0, 0, 0, 0);
  const d0 = new Date(d); d0.setHours(0, 0, 0, 0);
  const diff = Math.round((t - d0) / 864e5);
  if (diff === 0) return 'Today';
  if (diff === 1) return 'Yesterday';
  try { return d.toLocaleDateString(undefined, diff < 7 ? {weekday: 'long'} : {weekday: 'short', day: 'numeric', month: 'short', ...(d.getFullYear() !== t.getFullYear() ? {year: 'numeric'} : {})}); } catch (e) { return shortDate(ts); }
}
function gameDays(list, uid) {
  let last = '', out = '';
  for (const g of list) { const k = dayLabel(g.finished_at); if (k !== last) { out += `<h3 class="mhday">${esc(k)}</h3>`; last = k; } out += gameItem(g, uid); }
  return out;
}

async function loadGames(el, shape, emptyText) {
  if (!el) return [];
  let q = sb.from('game_results').select('*').order('finished_at', {ascending: false});
  q = shape ? shape(q) : q;
  const {data, error} = await q;
  if (!el.isConnected) return [];
  if (error) { el.innerHTML = errState(error); return []; }
  el.innerHTML = data.length ? data.map(g => gameItem(g)).join('') : `<div class="empty">${esc(emptyText)}</div>`;
  paintAvatars(el);
  return data;
}

const HIST = {res: 'all', game: ''};
async function renderHistory() {
  app.innerHTML = `${backLink()}<div class="page mhpage"><div style="display:flex;align-items:center;gap:12px;flex-wrap:wrap"><h1 class="sech" style="margin:0;font-size:clamp(34px,5vw,48px);flex:1 1 auto">Your games</h1><a class="tbtn" href="#/leaderboard" style="background:var(--gold);color:var(--gold-ink);padding:8px 16px">Leaderboard</a></div>
    <div class="kpis" id="kp"></div><div class="mhform" id="mhf" hidden></div>
    <div class="otabs mhtabs" role="tablist" aria-label="Game" id="mhg"></div>
    <div class="filters mhres3" role="group" aria-label="Show"><button type="button" data-f="all">All</button><button type="button" data-f="w">Wins</button><button type="button" data-f="l">Losses</button></div>
    <div class="glist mhlist" id="gl">${SK.rows(5)}</div></div>`;
  const el = $('#gl');
  const {data, error} = await sb.from('game_results').select('*').order('finished_at', {ascending: false}).limit(200);
  if (parse().a !== 'history' || !el.isConnected) return;
  if (error) { el.innerHTML = errState(error); return; }
  const mineOf = g => g.players.find(p => p.user_id === user.id) || {};
  const games = [...new Set(data.map(g => g.game))].filter(k => GAMES[k]);
  if (HIST.game && !games.includes(HIST.game)) HIST.game = '';
  $('#mhg').innerHTML = games.length > 1 ? [['', 'All games'], ...games.map(k => [k, MH_SHORT[k] || GAMES[k].title])].map(([k, l]) => `<button type="button" role="tab" data-g="${k}">${esc(l)}</button>`).join('') : '';
  $('#mhg').hidden = games.length < 2;
  const draw = () => {
    document.querySelectorAll('#mhg [data-g]').forEach(x => x.setAttribute('aria-selected', x.dataset.g === HIST.game));
    document.querySelectorAll('.mhres3 [data-f]').forEach(x => x.setAttribute('aria-pressed', x.dataset.f === HIST.res));
    const pool = HIST.game ? data.filter(g => g.game === HIST.game) : data;
    const res = pool.map(g => gameRes(g, mineOf(g)));
    const wins = res.filter(r => r === 'w').length;
    let streak = 0; for (const r of res) { if (r === 'w') streak++; else break; }
    let bestRun = 0, run = 0; for (const r of [...res].reverse()) { run = r === 'w' ? run + 1 : 0; bestRun = Math.max(bestRun, run); }
    $('#kp').innerHTML = [['Played', pool.length], ['Wins', wins, 1], ['Win rate', pool.length ? Math.round(wins * 100 / pool.length) + '%' : '–'], [streak > 1 ? 'Win streak now' : 'Best win streak', streak > 1 ? streak : bestRun]].map(([k, v, hi]) => `<div class="${hi ? 'hi' : ''}"><b>${v}</b><span>${k}</span></div>`).join('');
    const f = $('#mhf'); f.hidden = !res.length;
    f.innerHTML = `<span class="mhfl">Last ${Math.min(10, res.length)}</span><span class="mhdots">${res.slice(0, 10).map(r => `<i class="${r}" title="${r === 'w' ? 'Win' : r === 'd' ? 'Draw' : 'Loss'}">${r === 'w' ? 'W' : r === 'd' ? 'D' : 'L'}</i>`).join('')}</span>`;
    const list = HIST.res === 'all' ? pool : pool.filter((g, i) => HIST.res === 'w' ? res[i] === 'w' : res[i] !== 'w');
    el.innerHTML = list.length ? gameDays(list)
      : !data.length ? `<div class="empty light">No finished games yet. Create a room, play a game, and it will be saved here.</div>`
      : `<div class="empty light">${HIST.res === 'w' ? 'No wins here yet. Next game!' : HIST.res === 'l' ? 'No losses here. Nice!' : 'No games here yet.'}</div>`;
    paintAvatars(el); bindGameSwipes(el);
  };
  draw();
  $('#mhg').onclick = e => { const b = e.target.closest('[data-g]'); if (!b || b.dataset.g === HIST.game) return; HIST.game = b.dataset.g; draw(); };
  $('.mhres3').onclick = e => { const b = e.target.closest('[data-f]'); if (!b) return; HIST.res = b.dataset.f; draw(); };
}

const SC_IC = {
  cal: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.3" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="4" y="5" width="16" height="15" rx="3"/><path d="M4 10h16M9 3v4M15 3v4"/></svg>',
  clock: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.3" stroke-linecap="round" aria-hidden="true"><circle cx="12" cy="12" r="8.5"/><path d="M12 7.5V12l3 2"/></svg>',
  hash: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.3" stroke-linecap="round" aria-hidden="true"><path d="M5 9h15M4 15h15M10 4 8 20M16 4l-2 16"/></svg>',
  info: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.3" stroke-linecap="round" aria-hidden="true"><circle cx="12" cy="12" r="8.5"/><path d="M12 11v5.5M12 7.6v.2"/></svg>'
};
async function renderScorecard(id) {
  app.innerHTML = `<div class="loading" role="status"><div class="dload" aria-hidden="true"><i></i><i></i></div><p>Loading scorecard…</p></div>`;
  // game_card opens any game with 2 or more players (from a profile or a tournament) and says which tournament
  // match it was. Before 0011 is run, fall back to reading your own games directly.
  let g = null, error = null;
  const r = await sb.rpc('game_card', {p_id: id});
  if (!r.error) g = r.data;
  else { const q = await sb.from('game_results').select('*').eq('id', id).maybeSingle(); g = q.data; error = q.error; }
  if (parse().a !== 'game') return;
  const back = backLink('#/history', 'Your games');
  if (error || !g) { app.innerHTML = `${back}<div class="center"><div class="card narrow"><h2>Scorecard not found</h2><p class="lead">${error ? esc(errMsg(error)) : "This game doesn't exist any more."}</p></div></div>`; return; }
  const game = GAMES[g.game] || {title: g.game, rulesSummary: () => '', scorecard: () => ''};
  const me = g.players.find(p => p.user_id === user.id);
  const mins = g.started_at ? Math.max(1, Math.round((new Date(g.finished_at) - new Date(g.started_at)) / 60000)) : null;
  // A results screen the way games show one: the outcome in big letters, a podium with each score, the details below.
  const end = OUTCOME.of(g.game, [...g.players].sort((a, b) => a.rank - b.rank || b.score - a.score).map(p => ({...p, rk: p.rank})), user.id);
  const {tone, head} = rsHead(end);
  const chip = (ic, t) => `<span>${ic}${t}</span>`;
  const rules = game.rulesSummary(g.rules);
  app.innerHTML = `${back}<div class="page scp">
    <section class="schero sc-${tone}">
      <div class="shtop"><span class="shart">${game.art || ''}</span><span class="shnm"><b>${esc(game.title)}</b><span>${esc(gameName(g))}${g.round > 1 ? ` · Game ${g.round}` : ''}</span>${playedAs(g).html}</span>${rsModeTag(rsMode({match: g.match, tour: g.match ? {name: g.match.tournament, rounds: g.match.rounds, format: g.match.format} : null, roomName: g.room_name}))}</div>
      <h2 class="shres">${head}</h2>
      ${rsPodium(end, game.unit === 'square' ? 'square' : 'points')}
      <div class="shchips">${chip(SC_IC.cal, esc(fmtDate(g.finished_at)))}${mins ? chip(SC_IC.clock, mins + ' min') : ''}${g.room_code && !/^(Quick|Ranked) match/.test(g.room_name || '') ? chip(SC_IC.hash, esc(g.room_code)) : ''}${rules ? `<button type="button" class="shrl" aria-expanded="false">${SC_IC.info}Rules</button>` : ''}</div>
      ${rules ? `<p class="shrules" hidden>${esc(rules)}</p>` : ''}
      ${g.match ? `<button type="button" class="tlink" data-t="${esc(g.match.tournament_id)}">${ICONS.trophy}${esc(g.match.tournament)} · ${esc(stageName(g.match.rounds, g.match.round, g.match.format))} ›</button>` : ''}
    </section>
    ${canReplay(g) ? `<div class="row2 rpbtns"><a class="btn gold" href="#/replay/${esc(g.id || id)}">${ICONS.play} Watch the replay</a><a class="btn soft" href="#/clip/${esc(g.id || id)}">${waIcon} Share a clip</a></div>` : ''}
    ${game.scorecard(g)}
  </div>`;
  const tl = $('.schero .tlink'); if (tl) tl.onclick = () => tournamentSheet(tl.dataset.t);
  const rl = $('.shrl'); if (rl) rl.onclick = () => { const r = $('.shrules'), o = r.hidden; r.hidden = !o; rl.setAttribute('aria-expanded', o); };
  paintAvatars($('.scp'));
  scPlayerTabs(g, me);
}
// The per-player details (stats and every throw) show one player at a time, picked by avatar, so the page isn't a wall of lists.
function scPlayerTabs(g, me) {
  const pc = $('.scp .pcards'); if (!pc || pc.children.length < 2) return;
  const cards = [...pc.children], ps = g.players;
  let cur = Math.max(0, ps.findIndex(p => me ? p === me : p.rank === 1));
  pc.classList.add('tabbed');
  pc.insertAdjacentHTML('beforebegin', `<div class="pctabs" role="tablist">${ps.map((p, i) => `<button type="button" role="tab" data-i="${i}" aria-selected="${i === cur}">${av(p.seat, p.name, p.user_id)}<b>${esc(p.name)}</b><span>${p.score}</span></button>`).join('')}</div>`);
  const tabs = $('.pctabs');
  const show = i => { cur = i; cards.forEach((c, k) => { c.hidden = k !== i; }); [...tabs.children].forEach((b, k) => b.setAttribute('aria-selected', k === i)); };
  show(cur);
  tabs.onclick = e => { const b = e.target.closest('button[data-i]'); if (b) show(+b.dataset.i); };
  paintAvatars(tabs);
}

// Can this saved game be played back on its board? Games saved with their moves (0063) always can. Before that,
// Double six, Snakes and Kat can from each player's own rolls and moves; Carrom can't.
const canReplay = g => !!(g && window.CPU?.replay && GAMES[g.game] && ((Array.isArray(g.moves) && g.moves.some(m => m.k === 'roll'))
  || (g.game !== 'carrom' && (g.players || []).some(p => (p.results || []).length))));

const RP_SPEED = [['slow', 'Slow'], ['medium', 'Medium'], ['fast', 'Fast']];
const RP_IC = {play: '<svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M8 5v14l11-7z"/></svg>',
  pause: '<svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M7 5h4v14H7zM13 5h4v14h-4z"/></svg>',
  again: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 12a8 8 0 1 0 2.4-5.7"/><path d="M4 4v4h4"/></svg>'};
// A finished game played back on the same board as the live game, move by move, at slow, medium or fast speed.
async function renderReplay(id) {
  if (RP) { RP.stop(); RP = null; }
  window.CPU?.stop();
  app.innerHTML = `<div class="loading" role="status"><div class="dload" aria-hidden="true"><i></i><i></i></div><p>Loading the replay…</p></div>`;
  const r = await sb.rpc('game_card', {p_id: id});
  let g = r.data;
  if (r.error) { const q = await sb.from('game_results').select('*').eq('id', id).maybeSingle(); g = q.data; }
  if (parse().a !== 'replay' || parse().b !== id) return;
  const back = backLink('#/game/' + id, 'Scorecard');
  const none = why => { app.innerHTML = `${back}<div class="center"><div class="card narrow"><h2>Replay not available</h2><p class="lead">${why}</p></div></div>`; };
  if (!g || !canReplay(g)) return none(g && g.game === 'carrom' ? 'Carrom games can be played back from the games played after replays came in.' : "This game can't be played back.");
  // Each player's dice skin, fresh from the server, so the dice look the way they did.
  await Promise.race([loadCos((g.players || []).map(p => p.user_id)), new Promise(res => setTimeout(res, 1500))]);
  if (parse().a !== 'replay' || parse().b !== id) return;
  const winners = (g.winner_names || []).join(' and ');
  let st = {i: 0, n: 0, paused: false, over: false, speed: RP_SPEED.some(x => x[0] === PREF.get('rpspeed', '')) ? PREF.get('rpspeed', '') : 'medium'}, ctl = null;
  const bar = () => {
    const el = $('#rpbar'); if (!el) return;
    const pct = st.n ? Math.round(st.i / st.n * 100) : 0;
    el.innerHTML = st.over
      ? `<div class="rpend"><b>Replay over</b><span>${winners ? esc(winners) + ' won' : 'A draw'}</span></div>
        <div class="rprow"><button type="button" class="rpb wide" data-rp="again">${RP_IC.again}<span>Watch again</span></button><a class="rpb wide" href="#/clip/${esc(g.id || id)}">${waIcon}<span>Share a clip</span></a></div>`
      : `<div class="rpprog" role="progressbar" aria-label="Moves played" aria-valuemin="0" aria-valuemax="${st.n}" aria-valuenow="${st.i}"><i style="width:${pct}%"></i></div>
        <div class="rprow"><button type="button" class="rpb" data-rp="again" aria-label="From the start">${RP_IC.again}</button>
        <button type="button" class="rpb main" data-rp="toggle" aria-label="${st.paused ? 'Play' : 'Pause'}">${st.paused ? RP_IC.play : RP_IC.pause}</button>
        <div class="rpsp" role="group" aria-label="Speed">${RP_SPEED.map(([k, l]) => `<button type="button" data-sp="${k}" aria-pressed="${st.speed === k}"${st.speed === k ? ' class="on"' : ''}>${l}</button>`).join('')}</div>
        <span class="rpn">${st.i}/${st.n}</span></div>`;
  };
  const start = () => {
    st.over = false; st.paused = false;
    ctl = window.CPU.replay({game: g, me: {id: user.id}, el: app, back: '#/game/' + (g.id || id), speed: st.speed, skin: skinFor,
      onState: s => { st = {...st, ...s}; bar(); }});
    if (!ctl) return none("This game can't be played back.");
    const gv = $('#gv');
    if (gv) gv.addEventListener('click', e => {
      const b = e.target.closest('[data-rp],[data-sp]'); if (!b || !b.closest('#rpbar')) return;
      if (b.dataset.sp) { st.speed = b.dataset.sp; PREF.set('rpspeed', st.speed); ctl.speed(st.speed); bar(); return; }
      if (b.dataset.rp === 'toggle') { ctl.toggle(); return; }
      if (b.dataset.rp === 'again') start();
    });
    bar();
  };
  start();
}

// Share a clip: the replay on the game's real board, full screen at the speed you pick, with nothing to press on it,
// so the phone's own screen recorder makes the video. A phone's browser can't record its own screen.
async function renderClip(id) {
  if (RP) { RP.stop(); RP = null; }
  window.CPU?.stop();
  app.innerHTML = `<div class="loading" role="status"><div class="dload" aria-hidden="true"><i></i><i></i></div><p>Loading the replay…</p></div>`;
  const r = await sb.rpc('game_card', {p_id: id});
  let g = r.data;
  if (r.error) { const q = await sb.from('game_results').select('*').eq('id', id).maybeSingle(); g = q.data; }
  const here = () => parse().a === 'clip' && parse().b === id;
  if (!here()) return;
  const back = backLink('#/game/' + id, 'Scorecard');
  const none = why => { app.innerHTML = `${back}<div class="center"><div class="card narrow"><h2>Clip not available</h2><p class="lead">${why}</p></div></div>`; };
  if (!g || !canReplay(g)) return none(g && g.game === 'carrom' ? 'Carrom games can be played back from the games played after replays came in.' : "This game can't be played back.");
  await Promise.race([loadCos((g.players || []).map(p => p.user_id)), new Promise(res => setTimeout(res, 1500))]);
  if (!here()) return;
  const game = GAMES[g.game], winners = (g.winner_names || []).join(' and '), gid = g.id || id;
  let speed = RP_SPEED.some(x => x[0] === PREF.get('rpspeed', '')) ? PREF.get('rpspeed', '') : 'medium';
  const ios = /iP(hone|ad|od)/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  const setup = () => {
    document.body.classList.remove('rpclip');
    app.innerHTML = `${back}<div class="page rpage clipset">
      <section class="card"><p class="kick">${esc(game.title)} · ${esc(g.room_name)}</p><h2>Share a clip</h2>
        <p class="lead">The game plays again on its own board, full screen. Your phone's screen recorder makes the video.</p>
        <h3>Speed</h3><div class="chips rpspc" role="group" aria-label="Speed">${RP_SPEED.map(([k, l]) => `<button type="button" class="chip2" data-sp="${k}" aria-pressed="${k === speed}">${l}</button>`).join('')}</div>
        <ol class="clipsteps">
          <li><b>Start your screen recording.</b> ${ios ? 'Swipe down from the top-right corner and tap the record button.' : 'Swipe down from the top twice and tap Screen record.'}</li>
          <li><b>Tap Start below.</b> After 3, 2, 1 the game plays by itself.</li>
          <li><b>Stop the recording at the end.</b> The video is in your ${ios ? 'Photos' : 'Gallery'}, ready for WhatsApp.</li>
        </ol>
        <button class="btn gold" id="clgo" type="button">${RP_IC.play} Start</button></section></div>`;
    $('.rpspc').onclick = e => { const b = e.target.closest('[data-sp]'); if (!b) return; speed = b.dataset.sp; PREF.set('rpspeed', speed); $('.rpspc').querySelectorAll('button').forEach(x => x.setAttribute('aria-pressed', x === b)); };
    $('#clgo').onclick = play;
  };
  const mark = (s = {}) => {
    const el = $('#rpbar'); if (!el) return;
    const pct = s.n ? Math.round(s.i / s.n * 100) : 0;
    el.innerHTML = s.over
      ? `<div class="rpwm end"><b>${winners ? esc(winners) + ' won' : 'A draw'}</b><span>Game Night · ${esc(g.room_name)}</span></div>`
      : `<div class="rpprog" aria-hidden="true"><i style="width:${pct}%"></i></div><div class="rpwm"><b>Game Night</b><span>Replay · ${esc(g.room_name)}</span></div>`;
  };
  const play = () => {
    document.body.classList.add('rpclip');
    let shown = false;
    const ctl = window.CPU.replay({game: g, me: {id: user.id}, el: app, back: '#/game/' + gid, speed, skin: skinFor, onState: s => {
      mark(s);
      if (s.over && !shown) { shown = true; setTimeout(() => { if (here() && document.body.classList.contains('rpclip')) done(); }, 3500); }
    }});
    if (!ctl) { document.body.classList.remove('rpclip'); return none("This game can't be played back."); }
    ctl.toggle();   // hold still for the countdown
    mark({i: 0, n: 1});
    const cd = document.createElement('div'); cd.className = 'clipcd'; cd.setAttribute('aria-live', 'polite'); $('#gv').append(cd);
    let n = 3;
    const tick = () => { if (!here() || !cd.isConnected) return; if (!n) { cd.remove(); ctl.toggle(); return; } cd.innerHTML = `<b>${n}</b>`; beep('roll'); n--; setTimeout(tick, 1000); };
    tick();
  };
  const done = () => {
    const d = document.createElement('div'); d.className = 'clipdone';
    d.innerHTML = `<b>Stop the screen recording now</b><span>Then share the video from your ${ios ? 'Photos' : 'Gallery'}.</span>
      <div class="rprow"><button type="button" class="rpb wide" data-c="again">${RP_IC.again}<span>Record again</span></button><a class="rpb wide" href="#/game/${esc(gid)}"><span>Scorecard</span></a></div>`;
    d.onclick = e => { if (e.target.closest('[data-c="again"]')) { window.CPU.stop(); setup(); } };
    document.body.classList.remove('rpclip'); $('#gv')?.append(d);
  };
  setup();
}

const LB = {period: 'all', scope: 'all', sort: 'wins', game: 'double_six', results: null};
const LB_SORTS = [['wins', 'Wins'], ['rate', 'Win rate'], ['avg', 'Average'], ['best', 'Best game'], ['points', 'Total points']];
const lbVal = (r, k) => k === 'rate' ? (r.games ? r.wins / r.games : 0) : k === 'avg' ? +r.avg_score : k === 'best' ? r.best : k === 'points' ? +r.points : r.wins;
const lbShow = (r, k) => k === 'rate' ? Math.round(lbVal(r, k) * 100) + '%' : k === 'avg' ? (+r.avg_score).toFixed(1) : lbVal(r, k);

const FILTER_ICON = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.3" stroke-linecap="round" aria-hidden="true"><path d="M4 6h16M7 12h10M10 18h4"/></svg>';
// The leaderboard, the way games show it: pick the game and period, see the podium and the list, your own row stays at the bottom.
// Everything else (who, rolls, what to rank by) sits behind the filter button.
const LB_SHORT = {double_six: 'Double six', snakes: 'Snakes', carrom: 'Carrom', kat: 'Kat'};
// Friends' ids, for the Friends view of the leaderboard (kept for a minute).
async function friendIds() {
  if (friendIds.v && Date.now() - friendIds.at < 60000) return friendIds.v;
  const {data, error} = await sb.rpc('friends_list'); if (error) throw error;
  friendIds.v = new Set((data || []).filter(x => x.relation === 'friend').map(x => x.user_id)); friendIds.at = Date.now();
  return friendIds.v;
}
async function renderLeaderboard() {
  const ranked = LB.game === 'ranked', gid = ranked ? 'ranked' : GAMES[LB.game] ? LB.game : 'double_six', g = GAMES[gid];
  if (ranked && LB.scope === 'mine') LB.scope = 'all';
  const res = gid === 'double_six' ? LB.results : null;
  const label = LB_SORTS.find(x => x[0] === LB.sort)[1];
  const extra = (LB.sort !== 'wins') + !!res;
  const who = [['all', 'Everyone'], ['friends', 'Friends'], ...(ranked ? [] : [['mine', 'Played with me']])];
  const tabsN = Object.keys(GAMES).length + 1;
  app.innerHTML = `${backLink()}${ranked ? '' : `<button class="ib gear lbfb" type="button" id="lbfb" data-bar aria-label="Sort">${FILTER_ICON}${extra ? `<i class="dot">${extra}</i>` : ''}</button>`}
    <div class="page lbp"><h1 class="sech">Leaderboard</h1>
    <div class="tabs gtabs" role="tablist" style="grid-template-columns:repeat(${tabsN},1fr)">${Object.values(GAMES).map(x => `<button type="button" role="tab" data-g="${x.id}" aria-selected="${gid === x.id}">${esc(LB_SHORT[x.id] || x.title)}</button>`).join('')}<button type="button" role="tab" data-g="ranked" aria-selected="${ranked}">${ICONS.medal}Ranked</button></div>
    <div class="pills3 lbwho" role="group" aria-label="Players">${who.map(([k, l]) => `<button type="button" data-w="${k}" aria-pressed="${LB.scope === k}">${l}</button>`).join('')}</div>
    ${ranked ? '' : `<div class="pills3" role="group" aria-label="Period">${[['all', 'All time'], ['month', '30 days'], ['week', '7 days']].map(([k, l]) => `<button type="button" data-p="${k}" aria-pressed="${LB.period === k}">${l}</button>`).join('')}</div>`}
    <p class="lbcap">${ranked ? `Ranked points this season · <a href="#/season">Season page</a>` : `Ranked by <b>${esc(label)}</b> · ${LB.scope === 'mine' ? 'players you played with' : LB.scope === 'friends' ? 'you and your friends' : 'everyone'}${res ? ` · ${res} roll${res === 1 ? '' : 's'} each` : ''}`}</p>
    <div id="lbb">${SK.rows(6)}</div></div>`;
  $('.lbp').onclick = e => {
    const b = e.target.closest('button[data-g],button[data-p],button[data-w]'); if (!b) return;
    if (b.dataset.g) LB.game = b.dataset.g; if (b.dataset.p) LB.period = b.dataset.p; if (b.dataset.w) LB.scope = b.dataset.w;
    renderLeaderboard();
  };
  if ($('#lbfb')) $('#lbfb').onclick = () => lbFilters(gid, res);
  const key = [LB.game, LB.scope, LB.period, LB.sort, LB.results].join('|'), stale = () => parse().a !== 'leaderboard' || [LB.game, LB.scope, LB.period, LB.sort, LB.results].join('|') !== key;
  if (ranked) return rankedBoard(stale);
  const since = LB.period === 'all' ? null : new Date(Date.now() - (LB.period === 'week' ? 7 : 30) * 864e5).toISOString();
  const args = {p_game: gid, p_since: since, p_scope: LB.scope}; if (res) args.p_results = res;
  let data, error;
  try {
    const [r, fr] = await Promise.all([sb.rpc('leaderboard', args), LB.scope === 'friends' ? friendIds() : null]);
    ({data, error} = r);
    // Before 0027 the server ignores 'friends' and sends everyone, so keep only friends here.
    if (!error && fr) data = data.filter(x => x.is_me || fr.has(x.user_id));
  } catch (e) { error = e; }
  const el = $('#lbb'); if (!el || stale()) return;
  if (error) { el.innerHTML = `<div class="card">${errState(error)}</div>`; return; }
  if (!data.length || (LB.scope === 'friends' && data.every(x => x.is_me) && data.length < 2)) {
    el.innerHTML = LB.scope === 'friends' ? `<div class="card empty2"><span class="ei">👥</span><b>${data.length ? 'Only you so far' : 'No friends on the board yet'}</b><p>Add friends, then finish a game with them, and you'll see how you compare.</p><a class="btn gold" href="#/friends">Find friends</a></div>`
      : `<div class="card empty2"><span class="ei">🏆</span><b>No one here yet</b><p>${res ? `No games of ${res} roll${res === 1 ? '' : 's'} each in this period.` : 'Finish a game with friends and the leaderboard fills up.'}</p><a class="btn gold" href="#/play">Play a game</a></div>`;
    return;
  }
  const k = LB.sort;
  const rows = [...data].sort((a, b) => lbVal(b, k) - lbVal(a, k) || b.wins - a.wins || b.avg_score - a.avg_score);
  let place = 0, prev = null;
  rows.forEach((r, i) => { const v = lbVal(r, k); if (v !== prev) { place = i + 1; prev = v; } r.place = place; });
  const sub = r => `${r.games} game${r.games === 1 ? '' : 's'} · ${r.games ? Math.round(r.wins / r.games * 100) : 0}% wins`;
  lbDraw(el, rows, sub, r => lbShow(r, k), label, `You're not on this list yet. Finish a game with friends to join it.`);
}
// Draws a board: your row first, a podium for the top 3, then the rest.
function lbDraw(el, rows, sub, val, label, notOn, gaps) {
  const me = rows.find(r => r.is_me);
  const row = (r, cls = '') => `<li class="${cls}${r.is_me ? ' me' : ''}"${profAttr(r.user_id)}><span class="rk">${r.place}</span>${av(colorIx(r.user_id), r.name, r.user_id)}<span class="nm2"><b>${esc(r.name)}${r.is_me ? ' <small class="you">You</small>' : ''}</b><small>${sub(r)}</small></span><span class="val">${val(r)}</span></li>`;
  const top = rows.slice(0, 3);
  const podium = [top[1], top[0], top[2]].map((r, i) => r ? `<div class="pd pd${[2, 1, 3][i]}${r.is_me ? ' me' : ''}"${profAttr(r.user_id)}>${av(colorIx(r.user_id), r.name, r.user_id)}<b>${esc(r.name)}</b><span class="v">${val(r)}</span><div class="blk">${ordinal(r.place)}</div></div>` : '<div></div>').join('');
  const rest = rows.slice(3);
  el.innerHTML = `${me ? `<ol class="lbl2 mine" aria-label="Your place">${row(me)}</ol>` : `<p class="lbnote">${esc(notOn)}</p>`}
    <section class="podium3">${podium}</section>
    ${rest.length ? `<ol class="lbl2" aria-label="${esc(label)}">${rest.map((r, i) => `${gaps && i && r.place - rest[i - 1].place > 1 ? '<li class="gap" aria-hidden="true">⋯</li>' : ''}${row(r)}`).join('')}</ol>` : ''}`;
  paintAvatars();
}
// The Ranked tab: this season's ranked points (0026), or the older top-50 board before it.
async function rankedBoard(stale) {
  const friends = LB.scope === 'friends';
  let data, error;
  try {
    ({data, error} = SEA.ok ? await sb.rpc('season_standings', {p_season: null, p_friends: friends}) : {error: {code: 'PGRST202'}});
    if (error && (error.code === 'PGRST202' || error.code === '42883')) {
      SEA.ok = false; ({data, error} = await sb.rpc('season_board', {p_season: null}));
      if (!error && friends) { const fr = await friendIds(); data = data.filter(x => x.is_me || fr.has(x.user_id)); }
    }
  } catch (e) { error = e; }
  const el = $('#lbb'); if (!el || stale()) return;
  if (error) { el.innerHTML = `<div class="card">${errState(error)}</div>`; return; }
  if (!data.length) {
    el.innerHTML = `<div class="card empty2"><span class="ei">🏅</span><b>${friends ? 'None of your friends play ranked yet' : 'No ranked games yet this season'}</b><p>Ranked games earn points for this month's standings. Win for +25.</p><a class="btn gold" href="#/ranked">Play ranked</a></div>`;
    return;
  }
  const rows = data.map(r => ({...r, tier: r.tier || tierOf(r.points)}));
  lbDraw(el, rows, r => `${(TIERS[r.tier] || [''])[0]} · ${r.wins} win${r.wins === 1 ? '' : 's'} in ${r.games}`, r => `${r.points}`, 'Ranked points', `You haven't played ranked this season. Play a ranked game to get on the board.`, true);
}
function lbFilters(gid, res) {
  const s = sheet(`<h2>Sort</h2>
    <label class="f">Rank by</label><div class="chips" data-k="o">${LB_SORTS.map(([k, l]) => `<button type="button" data-v="${k}" aria-pressed="${LB.sort === k}">${l}</button>`).join('')}</div>
    ${gid === 'double_six' ? `<div id="lbr2" hidden><label class="f" style="margin-top:12px">Rolls for each player</label><div class="chips" data-k="r"></div><p class="small muted" style="margin:6px 0 0">Points only compare fairly between games with the same number of rolls.</p></div>` : ''}
    <div class="actions"><button class="btn gold" type="button" data-done>Show results</button><a class="btn soft" href="#/history">Your games</a><button class="lnk" type="button" data-reset>Reset filters</button></div>`);
  const pick = {o: LB.sort, r: res};
  s.el.querySelector('.sheetm').addEventListener('click', e => {
    const b = e.target.closest('[data-v]'); if (!b) return;
    const box = b.parentElement, k = box.dataset.k;
    pick[k] = k === 'r' ? (b.dataset.v ? +b.dataset.v : null) : b.dataset.v;
    if (k === 'r' && pick.r) { pick.o = 'points'; s.el.querySelectorAll('[data-k=o] button').forEach(x => x.setAttribute('aria-pressed', x.dataset.v === 'points')); }
    box.querySelectorAll('button').forEach(x => x.setAttribute('aria-pressed', x === b));
  });
  s.el.querySelector('[data-done]').onclick = () => { LB.sort = pick.o; LB.results = pick.r; s.close(); renderLeaderboard(); };
  s.el.querySelector('[data-reset]').onclick = () => { LB.sort = 'wins'; LB.results = null; s.close(); renderLeaderboard(); };
  if (gid === 'double_six') sb.rpc('leaderboard_results', {p_game: gid}).then(({data: rs, error: re}) => {
    const w = s.el.querySelector('#lbr2'); if (!w || re || !rs || (rs.length < 2 && !res)) return;
    w.querySelector('.chips').innerHTML = `<button type="button" data-v="" aria-pressed="${!res}">All</button>${rs.map(x => `<button type="button" data-v="${x.results}" aria-pressed="${res === x.results}">${x.results}</button>`).join('')}`;
    w.hidden = false;
  });
}

async function earlierGames(el, room, skipRound) {
  if (!el) return;
  const key = room.id + ':' + room.round + ':' + room.status;
  if (R && R.earlierKey === key && R.earlierHtml != null) { el.innerHTML = R.earlierHtml; return; }
  const {data} = await sb.from('game_results').select('*').eq('room_id', room.id).order('finished_at', {ascending: false}).limit(6);
  const list = (data || []).filter(g => g.round !== skipRound);
  const html = list.length ? `<div class="earlier"><h3>Earlier games in this room</h3><div class="glist">${list.slice(0, 5).map(gameItem).join('')}</div></div>` : '';
  if (R) { R.earlierKey = key; R.earlierHtml = html; }
  if (el.isConnected) el.innerHTML = html;
}

// When a finished room closes by itself (0033): friends' rooms 15 minutes after the last move, quick and ranked 5,
// tournament rooms an hour after the match. Keep these in step with private.tick_rooms().
const ROOM_TTL = {casual: 15, quick: 5, ranked: 5, match: 60};
function closesAt(r) {
  if (!r || r.status !== 'finished') return null;
  const t = parseTs(r.updated_at); if (!t) return null;
  return t - (CLOCK.off || 0) + (r.match_id ? ROOM_TTL.match : ROOM_TTL[r.kind] || ROOM_TTL.casual) * 60000;
}
const closesIn = at => { const m = Math.ceil((at - Date.now()) / 60000); return m <= 1 ? 'Closes in a minute' : `Closes in ${m} min`; };

// Rooms you play in, newest first. Tournament matches you can only watch are left out.
async function myRooms(statuses, limit) {
  const {data, error} = await sb.rpc('my_rooms', {p_status: statuses, p_limit: limit});
  if (!error) return {data: (data || []).map(r => ({...r, room_players: [{count: r.players}]})), error: null};
  if (error.code !== 'PGRST202') return {data: null, error};
  // Database not updated yet (before 0006): row security still only shows your own rooms.
  let q = sb.from('game_rooms').select('id,code,name,game,status,rules,updated_at,host_id,match_id,room_players(count)');
  if (statuses) q = q.in('status', statuses);
  return q.order('updated_at', {ascending: false}).limit(limit);
}

// Open a tournament match to watch it live.
async function watchMatch(id) {
  app.innerHTML = `<div class="loading" role="status"><div class="dload" aria-hidden="true"><i></i><i></i></div><p>Finding the match…</p></div>`;
  const {data: m} = await sb.from('tournament_matches').select('id,room_id,tournament_id').eq('id', id).maybeSingle();
  const {data: r} = m && m.room_id ? await sb.from('game_rooms').select('code').eq('id', m.room_id).maybeSingle() : {data: null};
  if (parse().a !== 'watch') return;
  if (r) return redirect('#/room/' + r.code);
  const {data: t} = m ? await sb.from('tournaments').select('code').eq('id', m.tournament_id).maybeSingle() : {data: null};
  toast(m ? "This match hasn't started yet" : 'Match not found');
  redirect(t ? '#/t/' + t.code : '#/tournaments');
}

async function loadRooms() {
  const {data, error} = await myRooms(null, 20);
  const el = $('#rl'); if (!el) return;
  if (error) { el.innerHTML = errState(error); return; }
  if (!data.length) { el.innerHTML = '<div class="empty">No rooms yet. Create one and invite your friends.</div>'; return; }
  ROOMS_SEEN.clear(); data.forEach(r => ROOMS_SEEN.set(r.code, r));
  el.innerHTML = data.map(r => { const n = r.room_players?.[0]?.count ?? 0; return `<a class="room" data-code="${esc(r.code)}" href="#/room/${esc(r.code)}"><b>${esc(r.name)}</b><span class="pill ${esc(r.status)}">${statusLabel(r.status)}</span><small>${esc(GAMES[r.game]?.title || r.game)} · ${n} player${n === 1 ? '' : 's'} · ${r.match_id ? 'Tournament match' : esc(r.code)}${r.host_id === user.id && !r.match_id ? ' · you host' : ''}${closesAt(r) && r.kind ? ' · ' + closesIn(closesAt(r)) : ''}</small></a>`; }).join('');
  bindRoomSwipes(el);
}

/* ---------- swipe actions on lists (js/swipe.js) ---------- */
const SWI = {
  trash: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 7h16M10 11v6M14 11v6M6 7l1 13h10l1-13M9 7V4h6v3"/></svg>',
  leave: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M14 4h5v16h-5M10 8l-4 4 4 4M6 12h10"/></svg>',
  share: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 15V3M7 8l5-5 5 5M5 12v8h14v-8"/></svg>',
  rules: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" aria-hidden="true"><path d="M4 6h9M17 6h3M4 12h3M11 12h9M4 18h11M19 18h1"/><circle cx="15" cy="6" r="2"/><circle cx="9" cy="12" r="2"/><circle cx="17" cy="18" r="2"/></svg>',
  replay: '<svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M8 5v14l11-7z"/></svg>'
};
const ROOMS_SEEN = new Map(), TOURS_SEEN = new Map();
const swOk = () => !!window.SWIPE;
// Share a link with the phone's share menu, or copy it.
function shareLink(url, title, text) {
  if (navigator.share) return navigator.share({title, text, url}).catch(() => {});
  return copy(url);
}
// A small hint under a list until the player has opened a row's actions once.
function swipeHint(list, what) {
  if (!list || PREF.get('swiped') || list.parentNode.querySelector('.swhint')) return;
  list.insertAdjacentHTML('afterend', `<p class="swhint">Swipe a ${what} left or right for more</p>`);
}
// Slide a row out of the list once it's gone (no shaking, just a quick fold), then redraw.
function dropRow(row, then) {
  const w = row.closest('.sw') || row;
  if (window.matchMedia && matchMedia('(prefers-reduced-motion: reduce)').matches) { w.remove(); return then && then(); }
  w.style.height = w.offsetHeight + 'px'; w.style.transition = 'height .22s ease, opacity .22s ease, margin .22s ease';
  requestAnimationFrame(() => { w.style.height = '0px'; w.style.opacity = '0'; });
  setTimeout(() => { w.remove(); then && then(); }, 240);
}

// Rooms: swipe left to leave or delete (host), right to edit the rules (host) or share the invite.
// The server checks every one of these again (host only, not during a game, not tournament rooms).
function bindRoomSwipes(el) {
  if (!swOk()) return;
  SWIPE.bind(el, '.room', row => {
    const r = ROOMS_SEEN.get(row.dataset.code); if (!r) return null;
    const host = r.host_id === user.id, match = !!r.match_id, playing = r.status === 'playing';
    const n = r.room_players?.[0]?.count ?? 0;
    const lead = [], trail = [];
    if (host && !match && !playing) lead.push({label: 'Edit', icon: SWI.rules, tone: 'orange', run: () => editRoomSheet(r)});
    if (!match && r.status === 'lobby') lead.push({label: 'Invite', icon: SWI.share, tone: 'blue', run: () => shareLink(inviteLink(r.code), r.name, `Join my ${GAMES[r.game]?.title || 'game'} room on Game Night`)});
    if (!match) {
      if (host && !playing) {
        trail.push({label: 'Delete', icon: SWI.trash, tone: 'red', run: () => swipeLeave(row, r, 'close')});
        if (n > 1) trail.push({label: 'Leave', icon: SWI.leave, tone: 'gray', run: () => swipeLeave(row, r, 'leave')});
      } else trail.push({label: 'Leave', icon: SWI.leave, tone: 'red', run: () => swipeLeave(row, r, 'leave')});
    }
    return {lead, trail};
  });
  swipeHint(el, 'room');
}

async function swipeLeave(row, r, how) {
  const host = r.host_id === user.id, playing = r.status === 'playing', n = r.room_players?.[0]?.count ?? 0;
  const ok = await SWIPE.confirm(how === 'close'
    ? {title: `Delete ${esc(r.name)}?`, text: n > 1 ? 'The room closes for everyone in it. Games already played stay in everyone\'s history.' : 'The room is closed. Games already played stay in your history.', ok: 'Delete room'}
    : {title: `Leave ${esc(r.name)}?`, text: playing ? 'The game goes on without you and it counts as a loss.' : host ? 'Someone else in the room becomes the host.' : 'You can join again with the code while the lobby is open.', ok: playing ? 'Leave the game' : 'Leave room'});
  if (!ok) return;
  let {error} = await sb.rpc(how === 'close' ? 'room_close' : 'room_leave', {p_room: r.id});
  if (error && error.code === 'PGRST202' && how === 'close') ({error} = await sb.rpc('room_leave', {p_room: r.id}));
  if (error) return toast(errMsg(error), 'err');
  toast(how === 'close' ? 'Room deleted' : 'You left the room');
  dropRow(row, () => { if (parse().a === 'rooms') loadRooms(); });
}

// The room's name and rules, from the Rooms list, for the host between games.
async function editRoomSheet(r0) {
  const {data: r, error} = await sb.from('game_rooms').select('id,name,game,rules,status,host_id,match_id').eq('id', r0.id).maybeSingle();
  if (error || !r) return toast(error ? errMsg(error) : 'This room has closed', 'err');
  if (r.status === 'playing') return toast('Rules can only change between games', 'err');
  const g = GAMES[r.game] || GAMES.double_six;
  let rules = {...g.defaults, ...r.rules};
  return new Promise(done => {
    const s = sheet(`<h2>Edit room</h2><p class="lead">${esc(g.title)}. Everyone in the room sees the new rules straight away.</p>
      <form id="erf"><label class="f">Room name<input class="in" id="ern" maxlength="40" value="${esc(r.name)}"></label><div id="ere"></div><div id="erx"></div>
      <button class="btn gold" id="ers" type="submit">Save</button></form>`);
    g.bindRulesEditor($('#ere', s.el), rules, x => { rules = x; });
    new MutationObserver((_, o) => { if (!s.el.isConnected) { o.disconnect(); done(); } }).observe(document.body, {childList: true});
    $('#erf', s.el).onsubmit = async e => {
      e.preventDefault(); const btn = $('#ers', s.el); busy(btn, true, 'Saving…');
      const name = $('#ern', s.el).value.trim();
      let {error: e1} = await sb.rpc('room_update_rules', {p_room: r.id, p_rules: rules});
      if (!e1 && name && name !== r.name) ({error: e1} = await sb.rpc('room_rename', {p_room: r.id, p_name: name}));
      if (e1) { busy(btn, false); $('#erx', s.el).innerHTML = `<div class="err">${esc(errMsg(e1))}</div>`; return; }
      s.close(); toast('Room updated');
      if (parse().a === 'rooms') loadRooms();
    };
  });
}

// Tournaments: the organiser swipes left to delete and right to edit before the draw; players swipe left to leave before the draw.
function bindTourSwipes(el) {
  if (!swOk()) return;
  SWIPE.bind(el, '.titem', row => {
    const t = TOURS_SEEN.get(row.dataset.code); if (!t) return null;
    const host = t.host_id === user.id, reg = t.status === 'registration';
    const lead = [], trail = [];
    if (host && reg) lead.push({label: 'Edit', icon: SWI.rules, tone: 'orange', run: () => editTourSheet(t)});
    lead.push({label: reg ? 'Invite' : 'Share', icon: SWI.share, tone: 'blue', run: () => shareLink(tLink(t.code), t.name, reg ? 'Join my tournament on Game Night' : `Follow ${t.name} on Game Night`)});
    if (host) trail.push({label: 'Delete', icon: SWI.trash, tone: 'red', run: () => swipeTourLeave(row, t)});
    else if (reg) trail.push({label: 'Leave', icon: SWI.leave, tone: 'red', run: () => swipeTourLeave(row, t)});
    return {lead, trail};
  });
  swipeHint(el, 'tournament');
}

async function swipeTourLeave(row, t) {
  const host = t.host_id === user.id;
  const ok = await SWIPE.confirm(host
    ? {title: `Delete ${esc(t.name)}?`, text: t.status === 'registration' ? 'It\'s removed for everyone who joined.' : t.status === 'playing' ? 'It\'s removed for every player, with its fixtures and results. Matches being played now stop.' : 'It\'s removed for every player, with its fixtures, results and the champion\'s title.', ok: 'Delete tournament'}
    : {title: `Leave ${esc(t.name)}?`, text: 'You can join again before the draw if there\'s still room.', ok: 'Leave tournament'});
  if (!ok) return;
  const {error} = await sb.rpc('tournament_leave', {p_t: t.id});
  if (error) return toast(errMsg(error), 'err');
  toast(host ? 'Tournament deleted' : 'You left the tournament');
  dropRow(row, () => { if (parse().a === 'tournaments') renderTournaments(); });
}

// The tournament's name, rules and size, from the list, before the draw.
async function editTourSheet(t0) {
  const [{data: t, error}, {count}] = await Promise.all([
    sb.from('tournaments').select('*').eq('id', t0.id).maybeSingle(),
    sb.from('tournament_players').select('user_id', {count: 'exact', head: true}).eq('tournament_id', t0.id)
  ]);
  if (error || !t) return toast(error ? errMsg(error) : 'This tournament is gone', 'err');
  if (t.status !== 'registration') return toast('Settings can only change before the start', 'err');
  const g = GAMES[t.game] || GAMES.double_six, joined = count || 1, clubs = t.format === 'clubs';
  let rules = {...g.defaults, ...t.rules}, max = t.max_players;
  return new Promise(done => {
    const s = sheet(`<h2>Edit tournament</h2><p class="lead">${esc(g.title)} · ${esc(FMT[t.format]?.[0] || 'Knockout')}. You can change these until you draw the fixtures.</p>
      <form id="etf"><label class="f">Tournament name<input class="in" id="etn" maxlength="40" value="${esc(t.name)}"></label><div id="ete"></div>
      ${clubs ? '' : `<div class="field"><b>Players</b><div class="chips" id="etm">${maxChips(max, Math.max(2, joined), fmtCap(t.format))}</div><small class="muted">${joined} joined so far.</small></div>`}
      <div id="etx"></div><button class="btn gold" id="ets" type="submit">Save</button></form>`);
    g.bindRulesEditor($('#ete', s.el), rules, x => { rules = x; });
    const mx = $('#etm', s.el);
    if (mx) mx.onclick = e => { const b = e.target.closest('[data-max]'); if (!b || b.disabled) return; max = +b.dataset.max; mx.querySelectorAll('button').forEach(x => x.setAttribute('aria-pressed', x === b)); };
    new MutationObserver((_, o) => { if (!s.el.isConnected) { o.disconnect(); done(); } }).observe(document.body, {childList: true});
    $('#etf', s.el).onsubmit = async e => {
      e.preventDefault(); const btn = $('#ets', s.el); busy(btn, true, 'Saving…');
      const {error: e1} = await sb.rpc('tournament_update', {p_t: t.id, p_name: $('#etn', s.el).value, p_rules: rules, p_max: max});
      if (e1) { busy(btn, false); $('#etx', s.el).innerHTML = `<div class="err">${esc(errMsg(e1))}</div>`; return; }
      s.close(); toast('Tournament updated');
      if (parse().a === 'tournaments') renderTournaments();
    };
  });
}

// Your games: swipe right to watch the replay, left to share the scorecard.
function bindGameSwipes(el) {
  if (!swOk() || !el) return;
  SWIPE.bind(el, '.gitem', row => {
    const id = row.getAttribute('href').split('/').pop();
    const lead = window.CPU?.replay ? [{label: 'Replay', icon: SWI.replay, tone: 'purple', run: () => go('#/replay/' + id)}] : [];
    return {lead, trail: [{label: 'Share', icon: SWI.share, tone: 'blue', run: () => shareLink(shareUrl('game/' + id, 'game/' + id), 'Game Night scorecard', 'See the scorecard on Game Night')}]};
  });
  swipeHint(el, 'game');
}

/* ---------- create a room ---------- */
function renderNew(gid) { return GAMES[gid] ? renderNewRoom(gid) : renderPickGame('room'); }

/* ---------- join by link or code ---------- */
async function renderJoin(code) {
  app.innerHTML = `<div class="loading" role="status"><div class="dload" aria-hidden="true"><i></i><i></i></div><p>Finding ${esc(code)}…</p></div>`;
  const {data, error} = await sb.rpc('room_preview', {p_code: code});
  if (parse().a !== 'join') return;
  if (!error && !data) {
    const {data: tp} = await sb.rpc('tournament_preview', {p_code: code});
    if (parse().a !== 'join') return;
    if (tp) return redirect('#/t/' + tp.code);
    const {data: cp} = await sb.rpc('club_preview', {p_code: code});
    if (parse().a !== 'join') return;
    if (cp) return redirect('#/cj/' + cp.code);
  }
  if (error) { app.innerHTML = `${backLink()}<div class="center"><div class="card narrow"><h2>Something went wrong</h2>${errState(error)}</div></div>`; return; }
  if (!data) { app.innerHTML = `${backLink()}<div class="center"><div class="card narrow"><h2>Not found</h2><p class="lead">There's no room, tournament or club with the code <b>${esc(code)}</b>. It may have been closed, or the code has a typo.</p><a class="btn" style="display:grid;place-items:center;text-decoration:none;border-radius:14px" href="#/">Back home</a></div></div>`; return; }
  if (data.member) return redirect('#/room/' + data.code);
  const g = GAMES[data.game] || {title: data.game, rulesSummary: () => '', art: ''};
  const open = data.status === 'lobby', full = data.players >= data.max_players;
  app.innerHTML = `${backLink()}<div class="center" style="min-height:auto"><div class="card mid" style="text-align:center">
    <div style="display:grid;place-items:center;margin-bottom:6px" class="game"><div class="art" style="width:100%;border-radius:16px">${g.art}</div></div>
    <p class="muted" style="margin:10px 0 4px;font-weight:800">${esc(data.host || 'A friend')} invited you to</p><h2>${esc(data.name)}</h2>
    <p class="lead" style="margin-top:8px">${esc(g.title)}${betaTag(g)} · ${esc(g.rulesSummary(data.rules))} · ${data.players} of ${data.max_players} players</p>
    <div id="jx"></div>
    ${open && !full ? `<button class="btn gold" id="jb" type="button">Join room</button>` : `<div class="waiting">${full ? 'This room is full.' : 'This game has already started. You can join when the host opens the lobby again.'}</div><div class="actions"><button class="sec" type="button" onclick="location.reload()">Check again</button></div>`}</div></div>`;
  const jb = $('#jb');
  if (jb) jb.onclick = async () => {
    busy(jb, true, 'Joining…');
    const {data: c, error: e2} = await sb.rpc('room_join', {p_code: code});
    if (e2) { busy(jb, false); $('#jx').innerHTML = `<div class="err">${esc(errMsg(e2))}</div>`; return; }
    go('#/room/' + c, 'replace');
  };
}

/* ---------- room: lobby, game, results ---------- */
// The server's clock, so every phone counts down to the same moment.
const CLOCK = {off: 0, at: 0};
const parseTs = v => v ? Date.parse(String(v).replace(' ', 'T').replace(/(\.\d{3})\d+/, '$1').replace(/([+-]\d\d)$/, '$1:00')) : NaN;
async function syncClock() {
  if (Date.now() - CLOCK.at < 300000) return;
  CLOCK.at = Date.now();
  const t0 = performance.now(), {data, error} = await sb.rpc('server_now'), t1 = performance.now();
  const sv = parseTs(data);
  if (!error && sv) CLOCK.off = sv - (Date.now() - (t1 - t0) / 2);
}

function leaveRoomView() {
  if (!R) return;
  window.VOICE?.leave(); $('#rstrip.page')?.remove();
  QS.look = null;
  hereBeat(true);
  R.alive = false; clearInterval(R.poll); clearInterval(R.cc); clearTimeout(R.tt); clearTimeout(R.rt); clearTimeout(R.botT);
  try { R.channel && sb.removeChannel(R.channel); } catch (e) {}
  if (R.game && R.mounted) R.game.unmount();
  document.body.classList.remove('ingame');
  $('#cheerfx')?.remove();
  R = null;
}

async function fetchRoom() {
  const lastRoll = id => sb.from('room_events').select('*').eq('room_id', id).eq('kind', 'roll').order('id', {ascending: false}).limit(1).maybeSingle();
  // While the die is locked, read the newest roll before the room, so a room read from before our roll
  // can never come back paired with our roll (that pair would unlock the die on an old turn).
  const early = R.lockEv && R.room ? await lastRoll(R.room.id) : null;
  const {data: room, error} = await sb.from('game_rooms').select('*').eq('code', R.code).maybeSingle();
  if (error) throw error;
  if (!room) return null;
  const [pl, ev] = await Promise.all([
    sb.from('room_players').select('*').eq('room_id', room.id).order('seat'),
    early && !early.error && R.room && R.room.id === room.id ? early : lastRoll(room.id)
  ]);
  if (pl.error) throw pl.error;
  let match = null;
  if (room.match_id) {
    const {data: m} = await sb.from('tournament_matches').select('*').eq('id', room.match_id).maybeSingle();
    match = m || null;
    if (m && (!R.tour || R.tour.id !== m.tournament_id)) {
      const {data: t} = await sb.from('tournaments').select('*').eq('id', m.tournament_id).maybeSingle();
      if (R) R.tour = t || null;
    }
  }
  // Gem re-rolls you've used this game (0029): counted once a round, then kept up to date from events.
  if (room.game === 'double_six' && room.rules && room.rules.reroll > 0 && room.status === 'playing' && R.rrRound !== room.round) {
    const {count} = await sb.from('room_events').select('id', {count: 'exact', head: true}).eq('room_id', room.id).eq('round', room.round).eq('kind', 'reroll').eq('user_id', user.id);
    if (R) { R.rrRound = room.round; R.rrUsed = count || 0; }
  }
  R.fetched = Date.now();
  return {room, players: pl.data || [], last: ev.data || null, match};
}

/* ---------- one tap, one roll ---------- */
// After any roll, the die stays dead until the room has been read again with that roll in it. Only then
// do we know for sure whose turn it is (a chain roll on a 6 keeps it yours, anything else may pass it on).
// The server checks this too: rolls send the newest roll this phone has shown (0031_roll_lock.sql).
function lockRoll(id) {
  if (!R || id == null) return;
  if (!R.lockEv || id > R.lockEv) R.lockEv = id;
  R.lockAt = Date.now();
}
const seenMax = () => { let m = 0; if (R) for (const id of R.seen) if (id > m) m = id; return m || null; };
// Can this phone roll right now? Every check uses what the server last told us, never an old screen.
function rollReady() {
  if (!R || R.mode !== 'playing' || R.watch || R.rolling || R.busy || R.autoBusy || R.lockEv || !R.room || R.room.load_until) return false;
  const cur = (R.players || []).find(p => p.seat === R.room.turn_seat);
  return !!cur && cur.user_id === user.id && R.room.status === 'playing';
}
// Before 0031 is run the server only knows the one-argument roll; fall back to it once and remember.
let ROLL_SEEN = true;
async function rollCall(fn, room) {
  if (ROLL_SEEN) {
    const r = await sb.rpc(fn, {p_room: room, p_seen: seenMax()});
    if (!(r.error && (r.error.code === 'PGRST202' || r.error.code === 'PGRST203'))) return r;
    ROLL_SEEN = false;
  }
  return sb.rpc(fn, {p_room: room});
}

async function renderRoom(code) {
  if (R && R.code === code) return refresh();
  R = {code, alive: true, mode: null, seen: new Set(), q: Promise.resolve(), busy: false, pending: false, live: false, rolling: false};
  try { sessionStorage.setItem('gn-last-room', code); } catch (e) {}   // a report sent from a profile says which room it was
  loadEmotes(); loadBots();
  const mine = R;
  // Straight from Play on a quick match, the search screen is already up: keep it, with no loading screen in between.
  if (!(QS.look && QS.found === code && $('#qs'))) app.innerHTML = `<div class="loading" role="status"><div class="dload" aria-hidden="true"><i></i><i></i></div><p>Opening room ${esc(code)}…</p></div>`;
  let d;
  try { d = await fetchRoom(); } catch (e) { app.innerHTML = `${backLink()}<div class="center"><div class="card narrow"><h2>Couldn't open the room</h2>${errState(e)}</div></div>`; return; }
  if (R !== mine) return;
  if (!d) {
    const {data: p} = await sb.rpc('room_preview', {p_code: code});
    if (R !== mine) return;
    if (p && !p.member) { leaveRoomView(); return redirect('#/join/' + code); }
    return renderClosed();
  }
  R.game = GAMES[d.room.game];
  syncClock();
  if (d.last) R.seen.add(d.last.id);
  apply(d);
  subscribe(d.room.id);
  hereBeat();
}

// "I'm looking at this room" (0074): while a player's room is on screen, the server sends them no "Your turn"
// phone alert for it. Every 15 seconds while it shows; off as soon as the app is hidden or they leave the room.
const HERE = {id: null, at: 0, ok: true};
function hereSend(room, on) {
  if (!HERE.ok || !sb || !room) return;
  sb.rpc('room_here', {p_room: room, p_on: on}).then(({error}) => { if (error && (error.code === 'PGRST202' || error.code === 'PGRST203')) HERE.ok = false; }, () => {});
}
function hereBeat(leaving) {
  const id = !leaving && R && R.alive && R.room && !R.watch && !document.hidden && user && (R.players || []).some(p => p.user_id === user.id) ? R.room.id : null;
  if (HERE.id && HERE.id !== id) hereSend(HERE.id, false);
  if (id && (id !== HERE.id || Date.now() - HERE.at > 15000)) { HERE.at = Date.now(); hereSend(id, true); }
  HERE.id = id;
}
setInterval(() => hereBeat(), 5000);
document.addEventListener('visibilitychange', () => hereBeat());
addEventListener('pagehide', () => hereBeat(true));

function renderClosed() {
  const code = R?.code, watched = !!(R && R.watch && !R.match), after = !!(R && R.room && R.room.status === 'finished' && !watched);
  leaveRoomView();
  const b = 'display:grid;place-items:center;text-decoration:none;border-radius:14px';
  app.innerHTML = `${backLink()}<div class="center"><div class="card narrow"><h2>${watched ? 'Game over' : 'Room closed'}</h2><p class="lead">${watched ? "This game has ended, so it can't be watched any more."
    : after ? `Nobody started another game, so room ${esc(code || '')} closed. Your game is saved in My games.` : `Room ${esc(code || '')} isn't open any more. The host may have closed it, or you left it.`}</p>
    ${after ? `<div class="actions"><a class="btn gold" style="${b}" href="#/history">My games</a><a class="btn soft" style="${b}" href="#/play">New room</a></div>` : `<a class="btn gold" style="${b}" href="#/">Back home</a>`}</div></div>`;
}

function subscribe(id) {
  const ch = sb.channel('room:' + id, {config: {broadcast: {self: false}, presence: {key: user.id}}})
    .on('postgres_changes', {event: '*', schema: 'public', table: 'game_rooms', filter: 'id=eq.' + id}, () => refresh())
    .on('postgres_changes', {event: '*', schema: 'public', table: 'room_players', filter: 'room_id=eq.' + id}, () => refresh())
    .on('postgres_changes', {event: 'INSERT', schema: 'public', table: 'room_events', filter: 'room_id=eq.' + id}, p => onEvent(p.new))
    .on('broadcast', {event: 'rolling'}, m => onRolling(m.payload))
    .on('broadcast', {event: 'aim'}, m => { if (R && R.mode === 'playing' && R.mounted && !R.busy && R.game.peerAim) R.game.peerAim(m.payload); })
    .on('broadcast', {event: 'closed'}, () => { if (R) { toast('The host closed the room'); renderClosed(); } })
    .on('broadcast', {event: 'cheer'}, m => showCheer(m.payload))
    .on('broadcast', {event: 'emote'}, m => showEmote(m.payload))
    .on('broadcast', {event: 'rtc'}, m => window.VOICE?.signal(m.payload))
    .on('postgres_changes', {event: 'INSERT', schema: 'public', table: 'room_messages', filter: 'room_id=eq.' + id}, p => onChat(p.new))
    .on('presence', {event: 'sync'}, () => paintWatchers())
    .subscribe(async s => {
      if (R && R.channel === ch) { R.live = s === 'SUBSCRIBED'; if (R.live) window.VOICE?.resync(); }
      if (s === 'SUBSCRIBED' && R && R.channel === ch && (R.match || R.watch)) { try { await ch.track({w: !!R.watch, n: nameOf(user)}); } catch (e) {} }
    });
  R.channel = ch;
  loadChat(id);
  // A safety net: if live updates drop, keep the room fresh anyway.
  R.poll = setInterval(() => { if (!R || document.hidden) return; if (!R.live || Date.now() - (R.fetched || 0) > 20000 || (R.lockEv && !R.busy && Date.now() - R.lockAt > 4000)) refresh(); }, 5000);
}

// Another phone says its player tapped Roll. Only a spin to watch, and only from the player whose turn it
// really is: it never locks this phone's own die, so taps from the wrong player can't get in anyone's way.
function onRolling(p) {
  if (!R || R.mode !== 'playing' || !R.mounted || R.busy || !R.room || !p) return;
  const cur = (R.players || []).find(x => x.seat === R.room.turn_seat);
  if (!cur || cur.user_id === user.id || p.seat !== cur.seat || (p.u && p.u !== cur.user_id)) return;
  R.game.startTumble(true); clearTimeout(R.tt);
  R.tt = setTimeout(() => { R && !R.busy && R.game.stopTumble(true); }, 5000);
}

// Who is watching a tournament match: everyone on the room channel who isn't playing.
function watchers() {
  let st = {};
  try { st = R.channel?.presenceState() || {}; } catch (e) {}
  const list = Object.entries(st).filter(([k]) => !(R.players || []).some(p => p.user_id === k))
    .map(([k, metas]) => ({id: k, name: k === user.id ? nameOf(user) : String((metas && metas[0] && metas[0].n) || 'A fan').slice(0, 24)}));
  if (R.watch && !list.some(w => w.id === user.id)) list.push({id: user.id, name: nameOf(user)});
  return list.sort((a, b) => (a.id === user.id) - (b.id === user.id) || a.name.localeCompare(b.name));
}
function paintWatchers() {
  const el = $('#wct'); if (!R || !el) return;
  const ws = watchers(), n = ws.length, others = ws.filter(w => w.id !== user.id);
  // Players hear about each new watcher by name.
  const ids = new Set(ws.map(w => w.id));
  if (R.wseen && !R.watch && R.mode !== 'finished') for (const w of ws) if (!R.wseen.has(w.id)) toast(`${w.name} is watching`);
  R.wseen = ids;
  el.hidden = !R.watch && !n;
  const first = s => s.split(' ')[0];
  const names = !n ? '' : R.watch ? (others.length ? `You and ${others.length === 1 ? first(others[0].name) : others.length + ' others'} watching` : 'You are watching')
    : n === 1 ? `${first(ws[0].name)} is watching` : n === 2 ? `${first(ws[0].name)} and ${first(ws[1].name)} watching` : `${first(ws[0].name)} and ${n - 1} others watching`;
  el.innerHTML = `<span class="ldot"></span>${R.watch ? '<b>Live</b>' : ''}${n ? `<span class="wav">${ws.slice(0, 3).map(w => av(colorIx(w.id), w.name, w.id)).join('')}</span><span class="wn">${esc(names)}</span>` : ''}`;
  el.setAttribute('aria-label', names || 'Live');
  el.onclick = () => {
    const list = watchers();
    sheet(`<h2>Watching now</h2><p class="lead">${list.length ? `${list.length} ${list.length === 1 ? 'person is' : 'people are'} following this match live.` : 'Nobody is watching yet.'}</p>
      <ul class="wlist">${list.map(w => `<li>${av(colorIx(w.id), w.name, w.id)}<span>${esc(w.name)}${w.id === user.id ? ' (you)' : ''}</span></li>`).join('')}</ul>`);
  };
}

const CHEERS = ['👏', '🔥', '😮', '🍀', '😂'];
function sendCheer(e) {
  if (!R || !R.watch || !CHEERS.includes(e)) return;
  const t = Date.now(); if (t - (R.cheerAt || 0) < 500) return; R.cheerAt = t;
  const p = {e, n: nameOf(user).split(' ')[0].slice(0, 14)};
  showCheer(p, true); buzz(12);
  try { R.channel?.send({type: 'broadcast', event: 'cheer', payload: p}); } catch (err) {}
}
/* ---------- watch friends' games (0025_watch_friends.sql) ---------- */
// Friends' games on right now. Before 0025 is run the function is missing and nothing shows.
const WATCH = {ok: true, live: [], at: 0, p: null};
async function loadLive(force) {
  if (!WATCH.ok || !sb || !user || isGuest()) return [];
  if (!force && Date.now() - WATCH.at < 15000) return WATCH.live;
  if (WATCH.p) return WATCH.p;
  WATCH.p = sb.rpc('room_watch_list').then(({data, error}) => {
    WATCH.p = null;
    if (error) { if (error.code === 'PGRST202' || error.code === '42883') WATCH.ok = false; return WATCH.live; }
    WATCH.live = data || []; WATCH.at = Date.now(); return WATCH.live;
  });
  return WATCH.p;
}
const liveOf = uid => WATCH.live.find(g => (g.friend_ids || []).includes(uid));
function liveRow(g) {
  const ps = (g.players || []).map(p => p.name), fr = new Set(g.friend_ids || []);
  const who = (g.players || []).filter(p => fr.has(p.user_id)).map(p => p.name);
  const others = ps.length - who.length;
  return `<li><a class="livew" href="#/room/${esc(g.code)}">${av(colorIx(g.players?.[0]?.user_id || g.code), who[0] || ps[0] || '?', (g.players || []).find(p => fr.has(p.user_id))?.user_id)}
    <span><b>${esc(who.join(', '))}${others ? ` <small>+${others}</small>` : ''}</b><small>${esc(GAMES[g.game]?.title || g.game)}${g.kind === 'quick' ? ' · Quick match' : ''} · ${esc(g.name)}</small></span>
    <span class="go">${ICONS.eye}Watch</span></a></li>`;
}
async function paintFriendsLive() {
  const el = $('#flive'); if (!el) return;
  const live = await loadLive(true);
  if (!$('#flive')) return;
  el.hidden = !live.length;
  $('#flive ul').innerHTML = live.map(liveRow).join('');
  paintAvatars();
}
function bindWatchSetting() {
  const card = $('#swat'); if (!card || isGuest()) return;
  const paint = on => card.querySelectorAll('[data-w]').forEach(x => x.setAttribute('aria-pressed', (x.dataset.w === 'on') === on));
  sb.rpc('watch_setting', {}).then(({data, error}) => { if (error || !$('#swat')) return; card.hidden = false; paint(data !== false); });
  card.querySelector('#swo').onclick = async e => {
    const b = e.target.closest('[data-w]'); if (!b || b.getAttribute('aria-pressed') === 'true') return;
    const on = b.dataset.w === 'on'; paint(on);
    const {data, error} = await sb.rpc('watch_setting', {p_on: on});
    if (error) { paint(!on); return toast(errMsg(error), 'err'); }
    paint(data !== false); toast(data !== false ? 'Friends can watch your games' : "Friends can't watch your games now");
  };
}

/* ---------- bots in friendly rooms (0024_room_bots.sql) ---------- */
// The host can add bots to a free friendly room. Before 0024 is run the tables are missing and nothing shows.
const BOT = {ids: new Set(), cfg: null, loaded: false};
const isBot = uid => !!uid && BOT.ids.has(uid);
async function loadBots() {
  if (BOT.loaded || !sb) return; BOT.loaded = true;
  try {
    const [{data: b, error}, {data: c}] = await Promise.all([sb.from('bot_settings').select('user_id,name'), sb.from('bot_config').select('*').maybeSingle()]);
    if (!error && b) b.forEach(x => BOT.ids.add(x.user_id));
    if (c) BOT.cfg = c;
  } catch (e) { /* bots stay off */ }
  if (R && R.mode === 'lobby' && !R.match && BOT.cfg) drawLobby();
}
const roomBots = () => (R?.players || []).filter(p => isBot(p.user_id)).length;
function canAddBot() {
  const room = R && R.room, c = BOT.cfg;
  return !!(room && c && c.enabled && room.host_id === user.id && room.kind === 'casual' && !room.match_id && !(room.stake > 0)
    && room.status === 'lobby' && (c.games || []).includes(room.game) && R.players.length < room.max_players && roomBots() < (c.max_per_room || 3));
}
// On a bot's turn, ask the server to roll for it once its short wait is over. The game's clock does this
// too, but not when the room has its turn timer off. The server checks the time and rolls only once.
function botKick() {
  const r = R; if (!r) return; clearTimeout(r.botT);
  if (r.mode !== 'playing' || !r.room?.turn_deadline) return;
  const cur = r.players.find(p => p.seat === r.room.turn_seat); if (!cur || !isBot(cur.user_id)) return;
  const wait = Math.max(0, parseTs(r.room.turn_deadline) - CLOCK.off - Date.now()) + 150 + (r.jit || 0) * .25;
  r.botT = setTimeout(() => { if (R !== r || !r.alive) return; autoRoll(); r.botT = setTimeout(() => { if (R === r && r.alive) botKick(); }, 1600); }, wait);
}
async function addBot(btn) {
  const r = await rpc('room_add_bot', {p_room: R.room.id}, btn);
  if (!r.error) { beep('join'); refresh(); }
}

/* ---------- quick emotes for players (step 4) ---------- */
// Players send an emoji or a short phrase over the room's live channel (nothing is saved). The list comes from
// public.emote_sets (0023) so it can be changed later; before that file is run, the built-in list is used.
const EMOTES_DEF = [['e_clap', 'emoji', '👏'], ['e_fire', 'emoji', '🔥'], ['e_wow', 'emoji', '😮'], ['e_luck', 'emoji', '🍀'], ['e_laugh', 'emoji', '😂'], ['e_cry', 'emoji', '😭'],
  ['p_nice', 'phrase', 'Nice roll!'], ['p_gg', 'phrase', 'Good game'], ['p_close', 'phrase', 'So close!'], ['p_turn', 'phrase', 'Your turn']];
const EMO = {list: EMOTES_DEF.map(([id, kind, value]) => ({id, kind, value})), loaded: false, last: new Map()};
async function loadEmotes() {
  if (EMO.loaded || !sb) return; EMO.loaded = true;
  try {
    const {data, error} = await sb.from('emote_sets').select('id,kind,value,sort').order('kind').order('sort');
    if (!error && data && data.length) EMO.list = data.filter(x => x && x.id && x.value && (x.kind === 'emoji' || x.kind === 'phrase')).map(x => ({id: String(x.id), kind: x.kind, value: String(x.value).slice(0, 40)}));
  } catch (e) { /* keep the built-in list */ }
}
const emoteOf = id => EMO.list.find(x => x.id === id) || EMOTES_DEF.map(([i, kind, value]) => ({id: i, kind, value})).find(x => x.id === id);
function canEmote() {
  return !!(R && R.room && R.room.id !== 'cpu' && !R.watch && R.players?.some(p => p.user_id === user.id && !p.forfeit) && R.players.length > 1);
}
function emotePicker() {
  if (!canEmote() || $('.overlay .emop')) return;
  loadEmotes();
  const em = EMO.list.filter(x => x.kind === 'emoji'), ph = EMO.list.filter(x => x.kind === 'phrase');
  const s = sheet(`<div class="emop"><h2>Quick emotes</h2>
    <div class="emoe">${em.map(x => `<button type="button" data-e="${esc(x.id)}" aria-label="Send ${esc(x.value)}">${esc(x.value)}</button>`).join('')}</div>
    <div class="emoph">${ph.map(x => `<button type="button" data-e="${esc(x.id)}">${esc(x.value)}</button>`).join('')}</div>
    <p class="small muted" style="margin:0">Everyone in the room sees it. Turn emotes off in the game menu.</p></div>`);
  s.el.querySelector('.emop').onclick = e => { const b = e.target.closest('[data-e]'); if (!b) return; if (sendEmote(b.dataset.e)) s.close(); };
}
function sendEmote(id) {
  if (!canEmote() || !emoteOf(id)) return false;
  const t = Date.now(); if (t - (R.emoteAt || 0) < 2000) { toast('One emote every 2 seconds'); return false; }
  R.emoteAt = t;
  const p = {id, u: user.id, n: nameOf(user).split(' ')[0].slice(0, 14)};
  showEmote(p, true); buzz(12);
  try { R.channel?.send({type: 'broadcast', event: 'emote', payload: p}); } catch (err) {}
  return true;
}
// A bubble with the sender's avatar slides in under the game bar. Only players of this room, only known emotes,
// at most one bubble per player every 1.5 seconds, so a changed app can't flood the screen.
function showEmote(p, mine) {
  if (!R || !p || typeof p.id !== 'string' || typeof p.u !== 'string') return;
  const x = emoteOf(p.id), pl = R.players?.find(q => q.user_id === p.u);
  if (!x || !pl) return;
  if (!mine && PREF.get('emotes', 'on') === 'off') return;
  const t = Date.now(); if (!mine && t - (EMO.last.get(p.u) || 0) < 1500) return; EMO.last.set(p.u, t);
  if (stripFx(`${av(pl.seat, pl.name, pl.user_id)}<small>${esc(mine ? 'You' : pl.name.split(' ')[0])}</small><b>${esc(x.value)}</b>`, (mine ? 'mine' : '') + (x.kind === 'emoji' ? '' : ' ph'))) { if (!mine) beep('join'); return; }
  let layer = $('#emofx');
  if (!layer) { layer = document.createElement('div'); layer.id = 'emofx'; layer.className = 'emofx'; layer.setAttribute('aria-live', 'polite'); document.body.append(layer); }
  while (layer.childElementCount > 2) layer.firstElementChild.remove();
  const c = document.createElement('div');
  c.className = 'emob' + (mine ? ' mine' : '') + (x.kind === 'emoji' ? ' big' : '');
  c.innerHTML = `${av(pl.seat, pl.name, pl.user_id)}<span><small>${esc(mine ? 'You' : pl.name.split(' ')[0])}</small><b>${esc(x.value)}</b></span>`;
  layer.append(c);
  if (!mine) beep('join');
  setTimeout(() => { c.classList.add('out'); setTimeout(() => c.remove(), 300); }, 2600);
}

// Cheers float up the screen for the players and everyone watching.
function showCheer(p, mine) {
  if (!R || !p || !CHEERS.includes(p.e)) return;
  if (stripFx(`<b>${p.e}</b><small>${esc(String(p.n || 'Fan').slice(0, 14))}</small>`, 'cheerc' + (mine ? ' mine' : ''))) return;
  let layer = $('#cheerfx');
  if (!layer) { layer = document.createElement('div'); layer.id = 'cheerfx'; layer.className = 'cheerfx'; layer.setAttribute('aria-hidden', 'true'); document.body.append(layer); }
  while (layer.childElementCount > 14) layer.firstElementChild.remove();
  const c = document.createElement('div');
  c.className = 'cheer' + (mine ? ' mine' : '');
  c.style.left = (10 + Math.random() * 74) + '%'; c.style.setProperty('--dx', Math.round(Math.random() * 70 - 35) + 'px');
  c.innerHTML = `<span>${p.e}</span><small>${esc(String(p.n || 'Fan').slice(0, 14))}</small>`;
  layer.append(c); setTimeout(() => c.remove(), 2700);
}

function refresh() {
  if (!R) return;
  clearTimeout(R.rt);
  R.rt = setTimeout(async () => {
    if (!R) return;
    if (R.busy) { R.pending = true; return; }
    const mine = R;
    try {
      const d = await fetchRoom(); if (R !== mine || !R.alive) return; if (!d) return renderClosed(); if (R.busy) { R.pending = true; return; }
      // A roll we haven't shown yet: animate it first, then show the new state.
      if (R.mode === 'playing' && d.last && !R.seen.has(d.last.id) && d.last.round === R.room.round) { R.seen.add(d.last.id); lockRoll(d.last.id); queue(() => R.mounted && R.game.animate(d.last, ctx())); return; }
      apply(d);
    }
    catch (e) { /* keep showing the last state; the next poll retries */ }
  }, 120);
}

function queue(fn) {
  R.q = R.q.then(async () => {
    if (!R) return; R.busy = true;
    try { await fn(); } catch (e) { console.error(e); }
    if (!R) return; R.busy = false; R.pending = false; refresh();
  });
}

// Who took a table's pot. Plain text for a toast, with the coin for the results screen.
const potText = d => { const nm = d.names || [], me = nameOf(user); return nm.length > 1 ? `${nm.join(' and ')} split the pot: ${d.each} coins each` : `${nm[0] === me ? 'You' : nm[0] || 'The winner'} won the pot: ${d.pot} coins!`; };
// The results card for the pot: what you won, or who took it.
const potWonBy = d => (d && d.names || []).includes(nameOf(user));
const potLine = d => {
  const nm = d.names || [], split = nm.length > 1;
  return potWonBy(d)
    ? `<span class="pwico">${COIN}</span><span class="pwtx"><b>+${fmtN(split ? d.each : d.pot)}</b><small>${split ? 'Your share of the pot' : 'You won the pot'}</small></span>`
    : `<span class="pwico">${COIN}</span><span class="pwtx"><b>${fmtN(d.pot)}</b><small>${esc(split ? `${nm.join(' and ')} split the pot` : `${nm[0] || 'The winner'} won the pot`)}</small></span>`;
};
function paintPot(d) {
  const w = $('#potw'); if (!w || !d) return;
  w.className = 'potw' + (potWonBy(d) ? ' won' : ''); w.innerHTML = potLine(d); w.hidden = false;
}

/* ---------- coin tables: the pot on the board, the entries going in, and the payout ---------- */
const potOn = room => !!room && room.id !== 'cpu' && !room.match_id && (room.pot || 0) > 0;
const noMotion = () => matchMedia('(prefers-reduced-motion: reduce)').matches;
const cpStack = (x, y, n) => Array.from({length: n}, (_, i) => { const cy = y - i * 7; return `<ellipse cx="${x}" cy="${cy + 2.6}" rx="20" ry="7" fill="#b8862a"/><ellipse cx="${x}" cy="${cy}" rx="20" ry="7" fill="#ffc94d" stroke="#e0a92c" stroke-width="1.4"/><path d="M${x - 9} ${cy - 1.5}h8" stroke="#fff3c4" stroke-width="1.6" stroke-linecap="round" opacity=".7"/>`; }).join('');
const COIN_PILE = `<svg class="cpile" viewBox="0 0 120 96" aria-hidden="true">${cpStack(33, 80, 5)}${cpStack(87, 82, 4)}${cpStack(60, 86, 8)}<g fill="#fff"><path d="M100 18l2 6 6 2-6 2-2 6-2-6-6-2 6-2z" class="spk"/><path d="M18 34l1.5 4.5 4.5 1.5-4.5 1.5-1.5 4.5-1.5-4.5-4.5-1.5 4.5-1.5z" class="spk s2"/></g></svg>`;
// A number that runs up to its new value, with a soft tick now and then.
function countUp(el, from, to, ms, fmt = fmtN, tick) {
  if (!el) return;
  if (noMotion() || ms <= 0) { el.textContent = fmt(to); return; }
  const t0 = performance.now(); let at = 0;
  const step = now => {
    if (!el.isConnected) return;
    const k = Math.min(1, (now - t0) / ms), v = Math.round(from + (to - from) * (1 - Math.pow(1 - k, 3)));
    el.textContent = fmt(v);
    if (tick && now - at > 85 && k < 1) { at = now; beep('tick'); }
    if (k < 1) requestAnimationFrame(step);
  };
  requestAnimationFrame(step);
}
// Coins that fly in an arc from one thing on screen to another. onHit runs as each one lands.
function flyCoins(from, to, n, gap, onHit) {
  if (!from || !to) return;
  const a = from.getBoundingClientRect(), b = to.getBoundingClientRect();
  const x0 = a.left + a.width / 2, y0 = a.top + a.height / 2;
  for (let i = 0; i < n; i++) {
    const c = document.createElement('i'); c.className = 'fcoin'; c.innerHTML = COIN;
    const x1 = b.left + b.width / 2 + (Math.random() - .5) * 14, y1 = b.top + b.height / 2 + (Math.random() - .5) * 8;
    c.style.cssText = `left:${x0 + (Math.random() - .5) * 18}px;top:${y0 + (Math.random() - .5) * 12}px;--dx:${x1 - x0}px;--dy:${y1 - y0}px;--arc:${-36 - Math.random() * 60}px;animation-delay:${i * gap}ms`;
    document.body.appendChild(c);
    let done = false; const hit = () => { if (done) return; done = true; c.remove(); if (onHit) onHit(i); };
    c.addEventListener('animationend', hit, {once: true}); setTimeout(hit, 1400 + i * gap);
  }
}
// The pot on the board while the game is played. Tap it to see the table.
const potPill = room => potOn(room) ? `<button class="rpot" id="rpot" type="button" aria-label="Pot: ${fmtN(room.pot)} coins. Tap to see the table">${COIN}<span><small>Pot</small><b>${fmtShort(room.pot)}</b></span></button>` : '';
function potSheet() {
  const room = R && R.room; if (!potOn(room)) return;
  const n = room.stake ? Math.round(room.pot / room.stake) : (R.players || []).length;
  sheet(`<div class="potsh"><div class="pwpile"><span class="ptglow"></span>${COIN_PILE}</div><span class="pttag">Coin table</span>
    <b class="potbig">${COIN}<span>${fmtN(room.pot)}</span></b><p class="muted">in the pot</p>
    <ul class="potfacts"><li><span>Entry</span><b>${COIN}${fmtN(room.stake)}</b></li><li><span>Players</span><b>${n}</b></li><li><span>Winner takes</span><b>${COIN}${fmtN(room.pot)}</b></li></ul>
    <p class="small muted">A tie splits the pot. If you leave during the game, your entry stays in the pot.</p></div>`);
}
document.addEventListener('click', e => { if (e.target.closest && e.target.closest('#rpot')) potSheet(); });
// The game starts: everyone's entry goes into the pot, and the board shows what's at stake.
function potIntro(room, players) {
  const ppl = [...(players || [])].sort((a, b) => a.seat - b.seat);
  if (noMotion() || !ppl.length) return toast(`${fmtN(room.pot)} coins in the pot. Winner takes it all!`);
  $('.ptin')?.remove();
  const first = n => esc(String(n || '').split(' ')[0]);
  const el = document.createElement('div'); el.className = 'ptin'; el.setAttribute('role', 'status'); el.setAttribute('aria-label', `Coin table. ${room.pot} coins in the pot. Winner takes it all.`);
  el.innerHTML = `<div class="ptcard"><span class="pttag">Coin table</span>
    <div class="ptpot"><span class="ptglow"></span>${COIN_PILE}<b><i class="ptc">${COIN}</i><span id="ptn">0</span></b><small>in the pot</small></div>
    <div class="ptppl">${ppl.map(p => `<span class="ptp">${av(p.seat, p.name, p.user_id)}<small>${p.user_id === user.id ? 'You' : first(p.name)}</small><i>${COIN}<span>${fmtShort(room.stake || Math.round(room.pot / ppl.length))}</span></i></span>`).join('')}</div>
    <p class="ptwin"><span>Winner takes</span> <b>${COIN}${fmtN(room.pot)}</b></p></div>`;
  document.body.appendChild(el); paintAvatars(el);
  let closed = false;
  const close = () => { if (closed) return; closed = true; el.classList.add('out'); setTimeout(() => el.remove(), 320); };
  el.onclick = close;
  const pot = $('.ptpot', el), n = $('#ptn', el), each = LITE.on() ? 2 : 4, total = ppl.length * each;
  let got = 0;
  setTimeout(() => {
    if (closed) return;
    el.querySelectorAll('.ptp i').forEach((chip, k) => setTimeout(() => {
      if (closed) return;
      chip.classList.add('gone');
      flyCoins(chip, pot, each, 70, () => { got++; n.textContent = fmtN(Math.round(room.pot * got / total)); pot.classList.remove('bump'); void pot.offsetWidth; pot.classList.add('bump'); if (got % 2) beep('tick'); if (got === total) { el.classList.add('full'); beep('ok'); } });
    }, k * 160));
  }, 420);
  setTimeout(close, 3000 + ppl.length * 160);
}
// You took the pot: the amount runs up, then Collect sends the coins into your wallet, like the big mobile games.
// The big moment behind a win: rays, a card, and a button that sends the coins to your balance. Used by the pot and by
// a tournament win. start: your balance before (null hides it), amt: the coins to add, from: what the coins fly out of.
// claim: runs on the button before the coins fly; when it answers false the card stays, so it can be tried again.
function moment({label, html, start = null, amt = 0, from, claim, done}) {
  $('.pwin')?.remove();
  const el = document.createElement('div'); el.className = 'pwin';
  el.setAttribute('role', 'dialog'); el.setAttribute('aria-modal', 'true'); el.setAttribute('aria-label', label);
  el.innerHTML = `<div class="pwrays" aria-hidden="true"></div>
    <div class="pwbal" id="pwbal"${start == null ? ' hidden' : ''}>${COIN}<b id="pwb">${start == null ? '' : fmtShort(start)}</b></div>
    <div class="pwcard">${html}</div>`;
  document.body.appendChild(el);
  const go = $('#pwgo', el), bal = $('#pwbal', el), wb = $('#pwb', el);
  setTimeout(() => go.focus({preventScroll: true}), 60);
  let closed = false, took = false;
  const close = () => { if (closed) return; closed = true; el.classList.add('out'); setTimeout(() => { el.remove(); if (done) done(); }, 380); };
  const collect = async () => {
    if (took) return close();
    took = true; go.disabled = true;
    if (claim && !(await claim(go))) { took = false; go.disabled = false; return; }
    if (closed) return;
    el.classList.add('took');
    if (noMotion() || start == null || !amt) { if (wb && start != null) wb.textContent = fmtShort(start + amt); setTimeout(close, 900); return; }
    const n = LITE.on() ? 8 : 16;
    flyCoins($(from, el), bal, n, 55, i => {
      wb.textContent = fmtShort(start + Math.round(amt * (i + 1) / n));
      bal.classList.remove('bump'); void bal.offsetWidth; bal.classList.add('bump');
      if (i % 2 === 0) beep('tick');
      if (i === n - 1) { beep('ok'); setTimeout(close, 750); }
    });
  };
  go.onclick = collect;
  el.addEventListener('keydown', e => { if (e.key === 'Escape') close(); });
  return {el, close, collect};
}
function potWin(d, done) {
  if (!d || !R || R.watch || !potWonBy(d)) return false;
  const key = rwKey(); if (R.potWon === key) return true; R.potWon = key;
  const nm = d.names || [], split = nm.length > 1, amt = split ? d.each : d.pot, me = nameOf(user);
  const start = R.coins0 != null ? R.coins0 : PG ? PG.coins : null;
  let auto;
  const {el, collect} = moment({label: split ? 'You split the pot' : 'You won the pot', start, amt, from: '.pwpile', done: () => { clearTimeout(auto); if (done) done(); },
    html: `<span class="pwtag">${split ? 'Pot split!' : 'You won the pot!'}</span>
      <div class="pwpile"><span class="ptglow"></span>${COIN_PILE}</div>
      <b class="pwamt">+<span id="pwa">0</span></b>
      <small class="pwsub">${split ? `Shared with ${esc(nm.filter(x => x !== me).join(' and '))}` : `${fmtN(amt)} coins`}</small>
      <button class="btn gold pwgo" id="pwgo" type="button">${COIN}<span>Collect</span></button>`});
  countUp($('#pwa', el), 0, amt, 1300, fmtN, true);
  setTimeout(() => { if (el.isConnected) { beep('six'); buzz([40, 30, 80]); } }, noMotion() ? 0 : 1300);
  auto = setTimeout(() => { if (!$('#pwgo', el).disabled) collect(); }, 5200);
  return true;
}
function onEvent(ev) {
  if (!R) return;
  if (ev.kind === 'roll') {
    if (R.seen.has(ev.id)) return;
    R.seen.add(ev.id);
    if (R.mode === 'playing') { clearTimeout(R.tt); lockRoll(ev.id); queue(() => R.mounted && R.game.animate(ev, ctx())); } else refresh();
    return;
  }
  if (ev.kind === 'reroll') {
    if (ev.user_id === user.id) { R.rrRound = ev.round; R.rrUsed = Math.max(R.rrUsed || 0, (R.room?.rules?.reroll || 0) - (ev.data?.left ?? 0)); }
    else toast(`${ev.data?.name || 'A player'} used a re-roll${ev.data?.old?.value != null ? ` on a ${ev.data.old.value}` : ''}`);
  }
  if (ev.kind === 'rematch' && ev.user_id !== user.id) { toast(`${ev.data?.name || 'A player'} wants a rematch!`); beep('join'); buzz(60); }
  if (ev.kind === 'leave') toast(ev.data?.bot ? `${ev.data.name} left the room` : `${ev.data?.name || 'A player'} left the room`);
  if (ev.kind === 'join' && ev.data?.bot && ev.data.for) { toast(`${ev.data.name} is playing for ${ev.data.for}`); beep('join'); }
  if (ev.kind === 'stake' && ev.user_id !== user.id) toast(ev.data?.stake ? `The host set the stake to ${ev.data.stake} coins each` : 'The host made this a free table');
  if (ev.kind === 'pot' && ev.data) { const mine = potWonBy(ev.data); R.pot = ev.data; paintPot(ev.data); if (!stepsOn(R.room) || R.mode === 'finished' && !R.ending) { if (!potWin(ev.data)) { toast(potText(ev.data)); beep('win'); } } if (mine) loadProgress(); }
  if (ev.kind === 'forfeit' && ev.user_id !== user.id && !(stepsOn(R.room) && (R.players || []).filter(p => !p.forfeit).length <= 2)) toast(ev.data?.why === 'away' ? `${ev.data?.name || 'A player'} was away too long` : ev.data?.why === 'removed' ? `The host removed ${ev.data?.name || 'a player'}` : `${ev.data?.name || 'A player'} left the game`);
  if (ev.kind === 'nostart') {
    const d = ev.data || {}, me = (d.users || []).includes(user.id), nm = (d.names || []).map(n => String(n).split(' ')[0]).join(' and ');
    const back = d.refund ? ' Your coins are back.' : '';
    if (!me) toast(d.why === 'left' ? `${nm || 'A player'} left before the start, so the match didn't start.${back}` : `${nm || 'The other player'}'s game didn't load, so the match didn't start.${back}`);
    else if (d.why !== 'left') toast(`Your game didn't load in time, so the match didn't start.${back}`);
    if (d.refund) loadProgress();
  }
  if (ev.kind === 'kick' && ev.user_id === user.id) { toast('The host removed you from this room'); renderClosed(); return; }
  if (ev.kind === 'kick' && ev.user_id !== user.id && ev.data?.name) toast(`${ev.data.name} was removed`);
  if (ev.kind === 'host') toast(ev.user_id === user.id ? "You're the host now" : `${ev.data?.name || 'Someone'} is the host now`);
  if (ev.kind === 'skip') { const p = R.players?.find(x => x.seat === ev.seat); toast(`${p ? p.name + "'s" : 'A'} turn was skipped`); }
  if (ev.kind === 'join' && ev.user_id !== user.id) beep('join');
  if (ev.kind === 'tie') { toast('A tie! Both players press Replay to decide who goes through'); buzz([80, 40, 80]); }
  if (ev.kind === 'superover') { const d = ev.data || {}; toast(`${d.so > 1 ? 'Tied again' : 'A tie'} on ${d.score}! Super over: ${(d.names || []).join(' and ')} roll once more`); beep('six'); buzz([80, 40, 80]); }
  if (ev.kind === 'ready' && ev.user_id !== user.id) { toast(`${ev.data?.name || 'Your opponent'} is ready`); if (!R.watch) { beep('join'); buzz(60); } }
  refresh();
}

function ctx() {
  const room = R.room, players = R.players, me = user.id;
  const mineP = players.find(p => p.user_id === me), cur = players.find(p => p.seat === room.turn_seat);
  return {room, players, me, last: R.last, isHost: room.host_id === me, mine: mineP, cur, rolling: R.rolling,
    myTurn: room.status === 'playing' && !!cur && cur.user_id === me && rollReady(), back: R.match ? matchBack() : null,
    watch: !!R.watch, cheers: CHEERS, onRoll: doRoll, onSkip: doSkip, onCheer: sendCheer, onEmote: canEmote() ? emotePicker : null,
    onShot: doShot, onAim: sendAim, onMove: doMove, onDraw: doDraw, onResign: doResign, reroll: rerollState(room, players), onReroll: doReroll,
    deadline: room.status === 'playing' && room.turn_deadline ? parseTs(room.turn_deadline) - CLOCK.off : null, onTimeout: autoRoll,
    stepped: !!R.stepped && R.stepped === room.id + ':' + room.round};
}

// Time ran out. The roller's phone asks the server to roll straight away; everyone else (the other
// players and anyone watching) asks a moment later, in case the roller has closed the app.
// The server checks the clock itself and rolls only once.
function autoRoll() {
  if (!R || R.mode !== 'playing' || R.busy || R.rolling || R.autoBusy || !R.room.turn_deadline) return;
  const c = ctx(); if (!c.deadline || !c.cur) return;
  const mine = c.cur.user_id === user.id, late = Date.now() - c.deadline;
  if (R.jit == null) R.jit = Math.random() * 1200;
  // A bot's turn: whoever is watching asks the server to roll for it right away (the server checks the time).
  if (late < (mine ? 150 : isBot(c.cur.user_id) ? 80 + R.jit * .25 : 1800 + R.jit)) return;
  if (R.autoKey === R.room.turn_deadline && Date.now() - R.autoAt < 2500) return;
  R.autoKey = R.room.turn_deadline; R.autoAt = Date.now(); R.autoBusy = true;
  if (mine) { R.rolling = true; R.game.startTumble(); }
  sb.rpc('room_auto_roll', {p_room: R.room.id}).then(({data, error}) => {
    if (!R) return;
    R.autoBusy = false; if (mine) R.rolling = false;
    if (error || !data) { if (mine) R.game.stopTumble(); if (error?.code === 'PGRST202') R.autoKey = R.room.turn_deadline, R.autoAt = Date.now() + 600000; refresh(); return; }
    if (R.seen.has(data.id)) return;
    R.seen.add(data.id); lockRoll(data.id);
    const ev = {id: data.id, user_id: data.user_id || c.cur.user_id, seat: data.seat ?? c.cur.seat, round: R.room.round, kind: 'roll', data: {...data, name: data.name || c.cur.name}};
    queue(() => R.mounted && R.game.animate(ev, ctx()));
  });
}

function apply(d) {
  const prev = R.room;
  const prevPlayers = R.players || [];
  const sig = JSON.stringify([d.room, d.players, d.last && d.last.id, d.match]);
  // The room now includes our last roll: the die can come back to life if it's really our turn.
  let unlocked = false;
  if (R.lockEv && (!d.last || d.last.id >= R.lockEv || d.room.status !== 'playing')) { R.lockEv = null; unlocked = true; }
  // Same room as last time, but redraw anyway if the die went from locked to free (or back) since then,
  // for example when a timer call or a turned-down roll finished without changing the room.
  if (sig === R.sig && d.room.status === R.mode && !unlocked && rollReady() === R.shownReady) return;
  R.sig = sig;
  Object.assign(R, d);
  // Fresh looks for everyone at the table once per room, so a dice skin someone just put on shows here.
  if (!R.cosFresh) { R.cosFresh = true; loadCos(d.players.map(p => p.user_id)); }
  const playing = R.players.some(p => p.user_id === user.id);
  // Tournament members who aren't playing watch the match read-only. So do friends of a player in a
  // friendly or quick game (0025): the server only shows them the room while it's being played.
  if (!playing && !R.match && d.room.status === 'lobby' && prev && prev.status === 'playing' && quickOn(d.room) && !R.watch) {
    toast(`Your game didn't load in time, so the match didn't start.${d.room.stake ? ' Your coins are back.' : ''}`);
    loadProgress(); const g = d.room.game; leaveRoomView(); return go(`#/quick/${g}`);
  }
  if (!playing && !R.match && d.room.status === 'lobby') return renderClosed();
  const wasWatch = R.watch; R.watch = !playing;
  if (R.watch && !wasWatch && R.channel && R.live) { try { R.channel.track({w: true, n: nameOf(user)}); } catch (e) {} }
  const st = d.room.status;
  if (st !== R.mode) {
    // A quick or ranked game that just ended keeps its last move on the board for a moment, then goes on to the end steps.
    const ending = st === 'finished' && R.mode === 'playing' && stepsOn(d.room) && !R.watch;
    if (R.mode === 'playing' && !ending) unmountBoard();
    R.mode = st;
    if (st === 'lobby') R.match ? drawMatchLobby() : drawLobby();
    else if (st === 'playing') { const matched = (d.room.kind === 'quick' || d.room.kind === 'ranked') && !R.watch && (prev ? prev.status === 'lobby' : QS.found && (QS.found === d.room.code || QS.found === d.room.id));
      if (!prev || prev.status !== 'playing') QS.found = null;
      QS.look = null;
      const fresh = (prev && prev.status !== 'playing') || matched;
      if (fresh) { R.pot = null; R.coins0 = null; if (potOn(d.room)) loadProgress().then(p => { if (R && p && R.mode === 'playing') R.coins0 = p.coins; }); }
      // Quick and ranked: player found, the coins into the pot, Get ready, each its own screen, and only then the board.
      if (fresh && stepsOn(d.room) && !R.watch) { const r = R; r.intro = true; r.introFound = matched; r.introAgain = !!(prev && prev.status === 'finished'); queue(() => introSteps(r)); }
      else { if (prev && prev.status === 'finished' && !d.room.match_id) rmSplash(d.room.round); mountBoard();
        if (fresh) { beep('turn'); const wait = matched ? vsFound(d.room, d.players) : 0; if (potOn(d.room)) setTimeout(() => { if (R && R.room?.id === d.room.id && R.mode === 'playing') potIntro(R.room, R.players); }, wait); } }
      if (!PG) loadProgress(); }
    else if (ending) { const r = R; r.ending = true; r.endPlayers = prevPlayers; queue(() => endSteps(r)); }
    else R.match ? drawMatchResults(prev && prev.status === 'playing') : drawResults(prev && prev.status === 'playing');
  } else if (st === 'lobby') R.match ? drawMatchLobby() : drawLobby();
  else if (st === 'playing') { if (R.mounted) R.game.update(ctx()); }
  else if (!R.ending) R.match ? drawMatchResults(false) : drawResults(false);
  botKick();
  const gv = $('#gv'), curP = st === 'playing' && d.players.find(p => p.seat === d.room.turn_seat);
  if (gv && curP) gv.dataset.dice = skinFor(curP.user_id);
  if (st === 'playing' && prev && prev.status === 'playing' && prev.turn_seat !== d.room.turn_seat) {
    const cur = d.players.find(p => p.seat === d.room.turn_seat);
    if (cur && cur.user_id === user.id) { beep('turn'); buzz([100, 50, 100]); }
  }
  if (st === 'playing' && prev && prev.id === d.room.id && prev.status === 'playing' && prev.load_until && !d.room.load_until && R.mounted) {
    const cur = d.players.find(p => p.seat === d.room.turn_seat);
    if (cur && cur.user_id === user.id) { beep('turn'); buzz([100, 50, 100]); }
  }
  paintLoadWait(); boardLoaded();
  R.shownReady = rollReady();
  paintWatchers(); roomBar(); awayCheck(prevPlayers);
  liveTrack();
  if (st === 'lobby' && prev && prevPlayers.length && d.players.length > prevPlayers.length) {
    const nw = d.players.find(p => !prevPlayers.some(q => q.user_id === p.user_id));
    if (nw && nw.user_id !== user.id) toast(`${nw.name} joined`);
  }
}

async function rpc(fn, args, btn) {
  if (btn) busy(btn, true);
  const {data, error} = await sb.rpc(fn, args);
  if (btn && btn.isConnected) busy(btn, false);
  if (error) { toast(errMsg(error), 'err'); return {error}; }
  refresh();
  return {data};
}

async function doRoll() {
  // A tap that isn't a real turn does nothing at all: no sound, no spin, nothing sent to the other phones.
  if (!rollReady()) return;
  const r = R, c = ctx();
  R.rolling = true; R.game.startTumble(); beep('roll'); buzz(30);
  try { R.channel?.send({type: 'broadcast', event: 'rolling', payload: {seat: c.cur.seat, u: user.id}}); } catch (e) {}
  const {data, error} = await rollCall(R.game.rollFn || 'dice_roll', R.room.id);
  if (R !== r) return;
  R.rolling = false;
  if (error) { R.game.stopTumble(); if (!/not your turn|last roll to land/i.test(error.message || '')) toast(errMsg(error), 'err'); refresh(); return; }
  R.seen.add(data.id); lockRoll(data.id);
  const ev = {id: data.id, user_id: user.id, seat: c.cur.seat, round: R.room.round, kind: 'roll', data: {...data, name: c.cur.name}};
  queue(() => R.mounted && R.game.animate(ev, ctx()));
}

// Carrom: the shot was already played on this phone; the server checks it, keeps the score and tells everyone.
async function doShot(shot) {
  if (!rollReady()) return R && R.game.stopTumble();
  const r = R, c = ctx();
  R.rolling = true;
  const {data, error} = await sb.rpc('carrom_shot', {p_room: R.room.id, p_shot: shot});
  if (R !== r) return;
  R.rolling = false;
  if (error) { R.game.stopTumble(); toast(errMsg(error), 'err'); refresh(); return; }
  R.seen.add(data.id); lockRoll(data.id);
  const ev = {id: data.id, user_id: user.id, seat: c.cur.seat, round: R.room.round, kind: 'roll', data: {...data, name: c.cur.name}};
  queue(() => R.mounted && R.game.animate(ev, ctx()));
}
// Kat: one complete move (with any pieces taken), a draw offer or answer, and resigning.
async function doMove(mv) {
  if (!rollReady()) return R && R.game.stopTumble();
  const r = R, c = ctx();
  R.rolling = true;
  const {data, error} = await sb.rpc('kat_move', {p_room: R.room.id, p_move: mv});
  if (R !== r) return;
  R.rolling = false;
  if (error) { R.game.stopTumble(); toast(errMsg(error), 'err'); refresh(); return; }
  R.seen.add(data.id); lockRoll(data.id);
  const ev = {id: data.id, user_id: user.id, seat: c.cur.seat, round: R.room.round, kind: 'roll', data: {...data, name: c.cur.name}};
  queue(() => R.mounted && R.game.animate(ev, ctx()));
}
function doDraw(act) {
  if (!R || R.watch) return;
  rpc('kat_draw', {p_room: R.room.id, p_act: act}).then(o => { if (!o.error && act === 'offer') toast('Draw offered'); });
}
function doResign() {
  if (!R || R.watch) return;
  rpc('kat_resign', {p_room: R.room.id});
}
// Where the shooter has the striker and is aiming, so the others can follow along (nothing is saved).
function sendAim(m) {
  if (!R || !R.channel || R.watch) return;
  try { R.channel.send({type: 'broadcast', event: 'aim', payload: m}); } catch (e) {}
}

function doSkip() {
  const b = $('#skip'); if (!b) return;
  confirmTap(b, 'Tap again to skip', () => rpc('room_skip_turn', {p_room: R.room.id}));
}

const plistHtml = (room, players, host) => `<ul class="plist">${players.map(p => `<li${profAttr(p.user_id, false)}${isBot(p.user_id) ? ' class="botl"' : ''}>${av(p.seat, p.name, p.user_id)}<span class="nm">${esc(p.name)}${p.user_id === user.id ? ' (you)' : ''}${isBot(p.user_id) ? '<span class="botb">Bot</span>' : ttl(p.user_id)}</span>${p.user_id === room.host_id ? '<span class="pill playing">Host</span>' : host ? `<button class="kickb" type="button" data-kick="${esc(p.user_id)}" data-n="${esc(p.name)}" aria-label="Remove ${esc(p.name)}">×</button>` : ''}</li>`).join('')}
      ${players.length < 2 ? '<li class="ghost">Waiting for friends to join…</li>' : ''}</ul>`;
/* ---------- choosing teams in 4-player Carrom (0075_choose_teams.sql) ---------- */
// Places 0 to 3 around the board: 0 and 2 are partners, 1 and 3 are partners. A player can move to a free place. The host
// taps a player and then a place to move or swap them, or shuffles everyone.
const teamRoom = room => OUTCOME.isTeams(room.game, +(room.rules || {}).players || 0) && room.kind === 'casual' && !room.match_id;
// Seats from before 0075 can have gaps: their order gives the place.
function teamPlaces(players) {
  const at = [null, null, null, null], gaps = players.some(p => p.seat > 3);
  [...players].sort((a, b) => a.seat - b.seat).slice(0, 4).forEach((p, i) => { at[gaps ? i : p.seat] = p; });
  return at;
}
function teamsHtml(room, players, host) {
  const at = teamPlaces(players), me = user.id, mine = at.findIndex(p => p && p.user_id === me) % 2, sel = R.teamSel && at.some(p => p && p.user_id === R.teamSel) ? R.teamSel : null;
  const slot = i => {
    const p = at[i];
    if (!p) return `<button class="tslot free" type="button" data-place="${i}"><i aria-hidden="true">+</i><span>${sel ? 'Move here' : i % 2 === mine ? 'Free place' : 'Sit here'}</span></button>`;
    const you = p.user_id === me, name = `${esc(p.name)}${you ? ' (you)' : ''}`;
    return `<div class="tslot${you ? ' me' : ''}${sel === p.user_id ? ' sel' : ''}"><button type="button" ${host ? `data-place="${i}" data-who="${esc(p.user_id)}" aria-pressed="${sel === p.user_id}" aria-label="${sel && sel !== p.user_id ? `Swap with ${esc(p.name)}` : `Move ${esc(p.name)}`}"` : profAttr(p.user_id, false)}>${av(p.seat, p.name, p.user_id)}<span class="nm">${name}</span>${p.user_id === room.host_id ? '<small>Host</small>' : ''}</button>${host && !you ? `<button class="kickb" type="button" data-kick="${esc(p.user_id)}" data-n="${esc(p.name)}" aria-label="Remove ${esc(p.name)}">×</button>` : ''}</div>`;
  };
  const team = t => `<section class="tteam t${t}" aria-label="Team ${t + 1}"><h4>${t === mine ? 'Your team' : `Team ${t + 1}`}</h4>${slot(t)}${slot(t + 2)}</section>`;
  return `<div class="teams" id="teams">${team(0)}<span class="vsx" aria-hidden="true">VS</span>${team(1)}</div>
    <div class="teamfoot"><p class="small muted">${sel ? 'Now tap where they should sit.' : host ? 'Partners share the score. Tap a player to move them.' : 'Partners share the score. Tap a free place to change team.'}</p>${host && players.length > 2 ? `<button class="sec" id="tshuf" type="button">${RS_IC.again}<span>Shuffle</span></button>` : ''}</div>`;
}
function bindTeams(room, host) {
  const el = $('#teams'); if (!el) return;
  const send = async (fn, args, btn) => {
    R.teamSel = null;
    const {error} = await sb.rpc(fn, {p_room: room.id, ...args});
    if (error) toast(missing(error) ? 'Choosing teams needs the latest database update (0075).' : errMsg(error), 'err');
    else { beep('tap'); buzz(12); }
    if (btn?.isConnected) busy(btn, false);
    refresh(); if (R && R.mode === 'lobby') drawLobby();
  };
  el.addEventListener('click', e => {
    const b = e.target.closest('[data-place]'); if (!b) return; e.stopPropagation();
    const place = +b.dataset.place, who = b.dataset.who || null, sel = R.teamSel;
    if (host && who && !sel) { R.teamSel = who; return drawLobby(); }
    if (who && who === sel) { R.teamSel = null; return drawLobby(); }
    send('room_take_seat', {p_seat: place, ...(sel ? {p_user: sel} : {})});
  });
  if ($('#tshuf')) $('#tshuf').onclick = e => { busy(e.currentTarget, true, 'Shuffling…'); send('room_shuffle_teams', {}, e.currentTarget); };
}

function drawLobby() {
  if (R.room.kind === 'quick' || R.room.kind === 'ranked') return drawSearch();
  const {room, players} = R, g = R.game, host = room.host_id === user.id;
  const hostP = players.find(p => p.user_id === room.host_id);
  const link = inviteLink(room.code);
  const msg = encodeURIComponent(`Join my ${g.title} room "${room.name}" on Game Night: ${link}`);
  const focusRes = document.activeElement && document.activeElement.id === 'rres';
  if (focusRes) return; // don't redraw under the host's typing
  app.innerHTML = `${backLink()}<div class="lobby">
    <section class="card"><p class="muted" style="margin:0;font-weight:800">${esc(g.title)} · Lobby</p><h2>${esc(room.name)}</h2>
      <p class="muted small" style="margin:10px 0 0">Room code</p><div class="codebig">${esc(room.code)}</div>
      <b>Invite friends with this link</b>
      <div class="invite"><input class="in" id="inv" readonly value="${esc(link)}" aria-label="Invite link"><button class="sec" id="cp" type="button">Copy link</button>
      ${navigator.share ? '<button class="sec" id="sh" type="button">Share</button>' : ''}<a class="wa" href="https://wa.me/?text=${msg}" target="_blank" rel="noopener">${waIcon}WhatsApp</a></div>
      <button class="invfb" id="ivb" type="button">${ICONS.friends}Invite friends</button>
      <h3 style="margin-top:24px">Players <span class="muted" style="font-family:Nunito;font-size:16px;font-weight:800">${players.length} of ${teamRoom(room) ? 4 : room.max_players}</span></h3>
      ${teamRoom(room) ? teamsHtml(room, players, host) : plistHtml(room, players, host)}
      ${canAddBot() ? `<button class="sec addbot" id="abot" type="button">${ICONS.bot}<span>Add a bot</span></button>` : ''}
      ${roomBots() ? `<p class="small botnote">Games with a bot are just for fun: they don't count for history, the leaderboard, ranked or coins. If someone leaves, a bot plays their seat.</p>` : ''}
      ${roomBots() && host && !isGuest() && room.stake != null && !room.match_id ? '<p class="small botnote">Remove the bots to play for coins</p>' : ''}
      <div id="eg"></div>
    </section>
    <section class="card lset">${rulesRow(g, room.rules, host ? 'lrcz' : '')}
      ${room.kind === 'casual' && !room.match_id && 'is_public' in room ? `<div class="field lpub"><b>Who can join?</b>${host ? pubChips(room.is_public, 'lpub') : `<p class="pubtag">${room.is_public ? ICONS.globe + 'Public room' : ICONS.lock + 'Invite only'}</p>`}</div>` : ''}
      ${room.stake != null && room.kind === 'casual' && !room.match_id ? (host && !isGuest() && !roomBots() ? `<label class="f" style="margin-top:12px">Table</label>${tableRow(room.stake || 0, {id: 'lst', big: v => ['Pot', v * Math.max(2, players.length)], plus: players.length < room.max_players})}` : '') + `<p class="small stnote">${room.stake ? `${COIN} Everyone puts in <b>${fmtN(room.stake)} coins</b> when the game starts. The winner takes the pot of ${fmtN(room.stake * players.length)}.` : 'Free table: no coins at stake.'}</p>` : ''}
      <div class="row2 lvrow">${host && players.length > 1 ? '<button class="sec" id="lvh" type="button">Leave room</button>' : ''}<button class="danger" id="lv" type="button">${host ? 'Close room' : 'Leave room'}</button></div></section>
    <div class="lcta">
        ${host ? (room.game === 'kat' && players.length < 2 ? `<div class="waiting"><span>Kat is for two players. Waiting for a second player</span><span class="dots"><i></i><i></i><i></i></span></div>` : (sl => `<button class="btn gold" id="st" type="button"${sl && sl.off ? ' disabled' : ''}>${sl ? esc(sl.label) : players.length < 2 ? 'Start game (just you)' : `Start game with ${players.length} players`}</button>`)(g.startLabel && g.startLabel(players.length, room.rules)))
               : `<div class="waiting"><span>Waiting for ${esc(hostP?.name || 'the host')} to start</span><span class="dots"><i></i><i></i><i></i></span></div>`}</div></div>`;
  earlierGames($('#eg'), room, null);
  if ($('#lrcz')) $('#lrcz').onclick = () => rulesSheet(g, room.rules, r => rpc('room_update_rules', {p_room: room.id, p_rules: r}).then(x => { if (x && !x.error) toast('Rules saved'); }));
  $('#cp').onclick = () => copy(link);
  $('#ivb').onclick = () => inviteFriendsSheet(room.code, room.name, players.map(p => p.user_id));
  if ($('#sh')) $('#sh').onclick = () => navigator.share({title: room.name, text: `Join my ${g.title} room on Game Night`, url: link}).catch(() => {});
  if ($('#st')) $('#st').onclick = e => rpc('room_start', {p_room: room.id}, e.currentTarget);
  if ($('#abot')) $('#abot').onclick = e => addBot(e.currentTarget);
  if ($('#lpub')) $('#lpub').onclick = async e => { const b = e.target.closest('[data-pub]'); if (!b || b.getAttribute('aria-pressed') === 'true') return; const on = b.dataset.pub === '1'; $('#lpub').querySelectorAll('[data-pub]').forEach(x => x.setAttribute('aria-pressed', x === b)); const r = await rpc('room_set_public', {p_room: room.id, p_public: on}); if (!r.error) { toast(on ? 'Your room is listed under Open rooms' : 'Only people with the link can join now'); } else if (R && R.mode === 'lobby') drawLobby(); };
  // The host changes the table on the table page. Everyone in the room sees the new table.
  if ($('#lst')) $('#lst').onclick = () => { const n = Math.max(2, players.length), more = players.length < room.max_players;
    pickTable({title: 'Change the table', gid: room.game, list: [...new Set([...ROOM_STAKES(room.game), room.stake || 0])].sort((x, y) => x - y), cur: room.stake || 0, lockAs: 'none',
      big: v => ['Pot', v * n], plus: more, freeWin: ['Prize', 'None'],
      cta: v => [v ? 'Use this table' : 'Use the free table', v ? `Entry ${COIN}${fmtShort(v)} each · Pot ${COIN}${fmtShort(v * n)}${more ? '+' : ''}` : 'No entry'],
      onPick: async v => { if (v === (room.stake || 0)) return; const r = await rpc('room_set_stake', {p_room: room.id, p_stake: v}); if (r.error && R && R.mode === 'lobby') drawLobby(); }}); };
  $('#lv').onclick = e => confirmTap(e.currentTarget, host ? 'Tap again to close for everyone' : 'Tap again to leave', () => leave(host));
  if ($('#lvh')) $('#lvh').onclick = e => confirmTap(e.currentTarget, 'Tap again: the next player becomes host', () => leave(false));
  bindTeams(room, host);
  $('.plist, .teams').addEventListener('click', e => {
    const b = e.target.closest('[data-kick]'); if (!b) return; e.stopPropagation();
    if (isBot(b.dataset.kick)) return rpc('room_remove_bot', {p_room: room.id, p_bot: b.dataset.kick}, b).then(r => { if (!r.error) refresh(); });
    kickPlayer(b.dataset.kick, b.dataset.n, b);
  }, true);
}

// Quick rematch: the host's tap starts the next game; anyone else's asks for one (0013). Older databases: the host starts it.
async function rematch(btn) {
  busy(btn, true);
  const {data, error} = await sb.rpc('room_rematch', {p_room: R.room.id});
  if (error && error.code === 'PGRST202' && R.room.host_id === user.id) { busy(btn, false); return rpc('room_start', {p_room: R.room.id}, btn); }
  if (btn.isConnected) busy(btn, false);
  if (error) return toast(errMsg(error), 'err');
  if (data === 'asked') { toast('Rematch asked. It starts when everyone says yes.'); btn.textContent = 'Rematch asked'; btn.disabled = true; }
  refresh();
}

// Close the room for everyone (host), or leave it. Before the 0018 database update, the host's leave closes it.
async function leave(close, msg) {
  const id = R.room.id;
  let {error} = await sb.rpc(close ? 'room_close' : 'room_leave', {p_room: id});
  if (error && error.code === 'PGRST202') ({error} = await sb.rpc('room_leave', {p_room: id}));
  if (error) return toast(errMsg(error), 'err');
  if (close) { try { R.channel?.send({type: 'broadcast', event: 'closed', payload: {}}); } catch (e) {} }
  toast(msg || (close ? 'Room closed' : 'You left the room')); leaveRoomView(); go('#/', 'root');
}

// The host removes a player: in the lobby, or during a game while they're away.
function kickPlayer(uid, name, btn) {
  const s = sheet(`<h2>Remove ${esc(name)}?</h2><p class="lead">${R.room.status === 'playing' ? `${esc(name)} has been away. They leave the game${R.players.filter(p => !p.forfeit).length <= 2 ? ' and it counts as their loss' : ''}, and` : 'They'} can't join this room again.</p>
    <div class="row2"><button class="btn soft" type="button" data-x>Keep them</button><button class="btn danger" type="button" id="kk">Remove</button></div>`);
  s.el.querySelector('[data-x]').onclick = s.close;
  s.el.querySelector('#kk').onclick = async e => {
    busy(e.currentTarget, true);
    const {error} = await sb.rpc('room_kick', {p_room: R.room.id, p_user: uid});
    s.close();
    if (error) return toast(error.code === 'PGRST202' ? 'Removing players needs the latest database update (0018_game_actions.sql).' : errMsg(error));
    toast(`${name} was removed`); refresh();
  };
}

// Am I playing a game that's on right now? (Not watching, not practice.)
function inMyGame() {
  return !!(R && R.room && R.room.status === 'playing' && R.mode === 'playing' && !R.watch && R.players?.some(p => p.user_id === user.id && !p.forfeit));
}
// The in-game menu: keep playing, step out to home (the game goes on), or leave the game.
function gameMenu(to) {
  if (!inMyGame() || $('.overlay .gmenu')) return;
  const room = R.room, active = R.players.filter(p => !p.forfeit), duel = active.length <= 2 || !!room.match_id;
  const opp = active.find(p => p.user_id !== user.id), comp = room.kind === 'ranked' || room.kind === 'quick' || !!room.match_id;
  const hostAway = room.host_id === user.id && room.kind === 'casual' && !room.match_id ? active.filter(p => p.user_id !== user.id && p.missed >= 3) : [];
  const what = duel ? `${opp ? esc(opp.name) + ' wins' : 'You lose'}${room.kind === 'ranked' ? ' and you lose 15 ranked points' : room.match_id ? ' the match' : ''}.` : 'You\'re out of this game, and the others play on.';
  const s = sheet(`<div class="gmenu"><h2>Leave the game?</h2>
    <p class="lead">${duel ? 'Leaving now is a forfeit: ' + what : what}</p>
    ${hostAway.map(p => `<button class="btn soft" type="button" data-kick="${esc(p.user_id)}" data-n="${esc(p.name)}">Remove ${esc(p.name)} (away)</button>`).join('')}
    <button class="btn gold" type="button" data-k>Keep playing</button>
    <button class="btn soft" type="button" data-h>Go home, game goes on</button>
    <p class="small muted" style="margin:0">${comp ? 'The computer rolls for you while you\'re away. Be back within about a minute or you lose the match.' : 'The computer rolls for you while you\'re away. Come back any time from home.'}</p>
    <button class="btn danger" type="button" data-f>${duel ? 'Forfeit' : 'Leave game'}</button></div>`);
  const q = sel => s.el.querySelector(sel);
  q('[data-k]').onclick = s.close;
  q('[data-h]').onclick = () => { s.close(); if (R) R.away = true; go(to && !/^#\/room\//.test(to) ? to : '#/'); };
  s.el.querySelectorAll('[data-kick]').forEach(b => b.onclick = () => { s.close(); kickPlayer(b.dataset.kick, b.dataset.n); });
  q('[data-f]').onclick = e => confirmTap(e.currentTarget, duel ? 'Tap again to forfeit' : 'Tap again to leave', async () => {
    const b = e.currentTarget; busy(b, true);
    let {error} = await sb.rpc('room_forfeit', {p_room: room.id});
    if (error && error.code === 'PGRST202') ({error} = await sb.rpc('room_leave', {p_room: room.id}));
    s.close();
    if (error) return toast(errMsg(error), 'err');
    toast(duel ? 'You forfeited' : 'You left the game');
    if (R) R.away = true;
    leaveRoomView(); go('#/', 'root');
  });
}

// The menu button in a game's top bar: sound, vibration and the way out, in one place.
const VIB = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="8" y="3" width="8" height="18" rx="2"/><path d="M4 8v8M20 8v8"/></svg>';
const NOTE = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M9 18V5l11-2v13"/><circle cx="6" cy="18" r="3"/><circle cx="17" cy="16" r="3"/></svg>';
const EMO_ICON = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="9"/><path d="M8.5 14.5a4.5 4.5 0 0 0 7 0"/><path d="M9 9.5h.01M15 9.5h.01"/></svg>';
function gameOpts(ctx) {
  if ($('.overlay .gopts')) return;
  const mine = inMyGame(), cpu = parse().a === 'cpu', watch = !!(R && R.watch) || !!(ctx && ctx.replay);
  const chips = (id, attr, cur, opts) => `<div class="chips" id="${id}" role="group">${opts.map(([k, l]) => `<button type="button" class="chip2" data-${attr}="${k}" aria-pressed="${k === cur}">${l}</button>`).join('')}</div>`;
  const s = sheet(`<div class="gopts"><h2>Settings</h2>
    <div class="gorow"><span>${ICONS.spk}Sound</span>${chips('gos', 's', sound ? 'on' : 'off', [['on', 'On'], ['off', 'Off']])}</div>
    <div class="gorow"><span>${NOTE}Sound pack</span>${chips('gop', 'p', PREF.get('pack', 'classic'), [['classic', 'Classic'], ['stadium', 'Stadium'], ['quiet', 'Quiet']])}</div>
    <div class="gorow"><span>${VIB}Vibration</span>${chips('goh', 'h', PREF.get('haptics', 'on'), [['on', 'On'], ['off', 'Off']])}</div>
    ${R && R.room && R.room.id !== 'cpu' ? `<div class="gorow"><span>${EMO_ICON}Emotes</span>${chips('goe', 'e', PREF.get('emotes', 'on'), [['on', 'On'], ['off', 'Off']])}</div>` : ''}
    <button class="btn gold" type="button" data-k>${watch ? 'Keep watching' : 'Keep playing'}</button>
    <button class="btn danger" type="button" data-l>${mine ? 'Leave game' : cpu ? 'Quit practice' : watch ? 'Stop watching' : 'Leave'}</button></div>`);
  const q = sel => s.el.querySelector(sel);
  const mark = (box, b) => box.querySelectorAll('button').forEach(x => x.setAttribute('aria-pressed', x === b));
  q('#gos').onclick = e => { const b = e.target.closest('[data-s]'); if (!b) return; if ((b.dataset.s === 'on') !== sound) $('#snd').click(); mark(e.currentTarget, b); document.querySelectorAll('#gsnd .sw').forEach(x => { x.style.display = sound ? '' : 'none'; }); paintSndChips(); };
  q('#gop').onclick = e => { const b = e.target.closest('[data-p]'); if (!b) return; PREF.set('pack', b.dataset.p); mark(e.currentTarget, b); beep('six'); };
  q('#goh').onclick = e => { const b = e.target.closest('[data-h]'); if (!b) return; PREF.set('haptics', b.dataset.h); mark(e.currentTarget, b); buzz([60, 40, 60]); paintSndChips(); };
  if (q('#goe')) q('#goe').onclick = e => { const b = e.target.closest('[data-e]'); if (!b) return; PREF.set('emotes', b.dataset.e); mark(e.currentTarget, b); };
  q('[data-k]').onclick = s.close;
  q('[data-l]').onclick = e => {
    if (mine) { s.close(); return gameMenu('#/'); }
    if (cpu) return confirmTap(e.currentTarget, 'Tap again to quit', () => { s.close(); go((ctx && ctx.back) || '#/cpu/' + CPUSET.game); });
    s.close(); go((ctx && ctx.back) || '#/');
  };
}

// Away players: tell everyone once, and when it's me, say I'm back as soon as the app is open again.
function awayCheck(prevPlayers) {
  if (!R || R.room.status !== 'playing' || R.watch) return;
  for (const p of R.players) {
    const was = prevPlayers.find(x => x.user_id === p.user_id);
    if (p.user_id !== user.id && p.missed >= 3 && (!was || was.missed < 3)) toast(`${p.name} is away. The computer is rolling for them.`);
  }
  const me = R.players.find(p => p.user_id === user.id);
  if (me && me.missed >= 3 && !document.hidden && Date.now() - (R.backAt || 0) > 4000) {
    R.backAt = Date.now();
    sb.rpc('room_back', {p_room: R.room.id}).then(({error}) => { if (!error) toast("Welcome back. You're rolling again."); }, () => {});
  }
}
document.addEventListener('visibilitychange', () => { if (!document.hidden && R && R.alive) refresh(); });

// Double six: did a tie at the top go to a super over? (Super over rolls are saved with "so".)
const superOver = players => players.some(p => (p.state?.results || p.results || []).some(r => r && r.so));

// After a game: how long the room waits for a rematch before it closes by itself. Rematch, Back to lobby or a
// rematch ask moves the room on, so the server's updated_at (and this clock) start again.
function closeClock() {
  if (!R) return;
  clearInterval(R.cc);
  const paint = () => {
    const el = $('#rclose'), at = R && closesAt(R.room);
    if (!el || !at) { clearInterval(R?.cc); return; }
    const left = at - Date.now();
    if (left <= -90000) { clearInterval(R.cc); refresh(); return; }
    const m = Math.max(1, Math.ceil(left / 60000));
    el.innerHTML = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" aria-hidden="true"><circle cx="12" cy="13" r="8"/><path d="M12 9v4l2.5 2M9 2h6"/></svg><span>${R.room.match_id ? `This match room closes in ${m} min. The result stays in the bracket.` : `No rematch? This room closes in <b>${m} min</b>. Your game stays in <a href="#/history">My games</a>.`}</span>`;
    el.classList.toggle('soon', left < 120000);
  };
  paint(); R.cc = setInterval(paint, 15000);
}

/* ---------- the results screen after a game ---------- */
// One look for every way a game ends: a friends' room, a quick or ranked match, a tournament match, practice against
// the computer, and the scorecard in your games. The hero sits on the board's colours, so it suits every board in
// light and dark. Movement is short and CSS only, and html.lite (Graphics: Smooth) or reduced motion switch it off.
const RS_IC = {
  again: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M20 11a8 8 0 0 0-14.6-4.5M4 4v4h4"/><path d="M4 13a8 8 0 0 0 14.6 4.5M20 20v-4h-4"/></svg>',
  home: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3.5 11 12 4l8.5 7"/><path d="M6 9.5V20h12V9.5"/><path d="M10 20v-5h4v5"/></svg>',
  share: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="18" cy="5" r="2.6"/><circle cx="6" cy="12" r="2.6"/><circle cx="18" cy="19" r="2.6"/><path d="m8.3 10.8 7.4-4.4M8.3 13.2l7.4 4.4"/></svg>',
  card: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="5" y="3.5" width="14" height="17" rx="2.5"/><path d="M9 8.5h6M9 12h6M9 15.5h4"/></svg>',
  check: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m5 12.5 4.5 4.5L19 7.5"/></svg>',
  lobby: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="9" cy="8" r="3.4"/><path d="M2.5 20c.7-3.6 3.3-5.6 6.5-5.6s5.8 2 6.5 5.6"/><path d="M19 8v6M16 11h6"/></svg>',
  globe: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="9"/><path d="M3 12h18M12 3c2.6 2.6 3.8 5.6 3.8 9s-1.2 6.4-3.8 9c-2.6-2.6-3.8-5.6-3.8-9S9.4 5.6 12 3z"/></svg>'
};
// What kind of game it was, for the label on the results screen: a tournament (with its stage), ranked, a quick match,
// a friends' room, practice or offline.
function rsMode({room, tour, match, cpu, local, roomName}) {
  if (local) return {k: 'local', ic: ICONS.table, t: 'Offline'};
  if (cpu) return {k: 'cpu', ic: ICONS.bot, t: 'Practice'};
  if (match || (room && room.match_id)) {
    const st = tour && match ? stageName(tour.rounds, match.round, tour.format) : '';
    return {k: 'tour', ic: ICONS.trophy, t: 'Tournament', s: [tour?.name, st].filter(Boolean).join(' · ')};
  }
  const kind = room?.kind || (/^Ranked match/.test(roomName || '') ? 'ranked' : /^Quick match/.test(roomName || '') ? 'quick' : 'casual');
  if (kind === 'ranked') return {k: 'ranked', ic: ICONS.medal, t: 'Ranked'};
  if (kind === 'quick') return {k: 'quick', ic: ICONS.bolt, t: 'Quick match'};
  return room && room.is_public ? {k: 'public', ic: RS_IC.globe, t: 'Public room'} : {k: 'friends', ic: RS_IC.lobby, t: 'Friends room'};
}
const rsModeTag = m => `<span class="rsmode m-${m.k}">${m.ic}<b>${esc(m.t)}</b>${m.s ? `<i>${esc(m.s)}</i>` : ''}</span>`;
// Places: equal scores share a place, and anyone who left mid-game comes last.
// In Snakes with 3 or more players, the places players finished in (state.place) come first, then squares.
function rsRank(players) {
  const live = players.filter(p => !p.forfeit), pl = p => p.state && p.state.place != null ? +p.state.place : null;
  const above = p => pl(p) != null ? live.filter(q => pl(q) != null && pl(q) < pl(p)).length : live.filter(q => pl(q) != null || q.score > p.score).length;
  return [...players].map(p => ({...p, rk: p.forfeit ? live.length + 1 : 1 + above(p)}))
    .sort((a, b) => a.rk - b.rk || b.score - a.score || (a.seat || 0) - (b.seat || 0));
}
const teamNames = ps => ps.map(p => String(p.name || '').split(' ')[0]).join(' & ');
// The podium for the top three (second, first, third) and a short list for everyone else.
// Teams stand on it together: the winners first, both partners on one block.
function rsPodium({teams, sides, ranked}, unit) {
  const me = user && user.id;
  if (teams) {
    const team = s => `<div class="pd pd${s.rk} team${s.players.some(p => p.user_id === me) ? ' me' : ''}${s.left ? ' ff' : ''}">${s.rk === 1 && !s.left ? crown : ''}<span class="tmav">${s.players.map(p => `<span${profAttr(p.user_id)}>${av(p.seat, p.name, p.user_id)}</span>`).join('')}</span><b>${esc(teamNames(s.players))}</b><span class="v">${s.score}</span><span class="l">${s.left ? 'left' : unit}</span><div class="blk">${ordinal(s.rk)}</div></div>`;
    return `<div class="podium3 scpod n2">${[...sides].reverse().map(team).join('')}</div>`;
  }
  const pd = p => `<div class="pd pd${Math.min(p.rk, 3)}${p.user_id === me ? ' me' : ''}${p.forfeit || p.gone ? ' ff' : ''}"${profAttr(p.user_id)}>${p.rk === 1 && !p.forfeit ? crown : ''}${av(p.seat, p.name, p.user_id)}<b>${esc(p.name)}</b><span class="v">${p.score}</span><span class="l">${p.forfeit ? 'left' : p.gone ? 'gone' : unit}</span><div class="blk">${p.forfeit ? '–' : ordinal(p.rk)}</div></div>`;
  const top = ranked.slice(0, 3), order = top.length === 3 ? [top[1], top[0], top[2]] : top.length === 2 ? [top[1], top[0]] : top;
  const rest = ranked.slice(3).map(p => `<li class="${p.user_id === me ? 'me' : ''}"${profAttr(p.user_id)}><span class="rk">${p.forfeit ? '–' : p.rk}</span>${av(p.seat, p.name, p.user_id)}<b>${esc(p.name)}</b><span class="v">${p.score}</span></li>`).join('');
  return `<div class="podium3 scpod n${top.length}">${order.map(pd).join('')}</div>${rest ? `<ol class="screst">${rest}</ol>` : ''}`;
}
// The big banner: art, game, what kind of game, the result in big letters, one line under it, the podium.
function rsHero({game, mode, place, tone, head, sub, end, chips = '', extra = '', enter}) {
  const unit = game.unit === 'square' ? 'square' : 'points';
  return `<section class="schero rsh sc-${tone}${enter ? ' enter' : ''}">
    <div class="shtop"><span class="shart">${game.art || ''}</span><span class="shnm"><b>${esc(game.title)}</b>${place ? `<span>${esc(place)}</span>` : ''}</span>${mode ? rsModeTag(mode) : ''}</div>
    <h2 class="shres">${head}</h2>${sub ? `<p class="rssub">${sub}</p>` : ''}
    ${rsPodium(end, unit)}
    ${chips ? `<div class="shchips">${chips}</div>` : ''}${extra}
  </section>`;
}
// Everyone's game in one card: what they did (the game's own note) and their chips.
function rsStats(ranked, g, noteFor) {
  const me = user && user.id;
  return `<section class="card rsst"><h3>How everyone played</h3><ol>${ranked.map(p => {
    const rs = p.state?.results || p.results || [];
    const note = p.forfeit ? 'Left during the game' : noteFor ? noteFor(p) : g.podiumNote ? g.podiumNote(p) : `${rs.length} rolls · ${rs.filter(r => r.cancelled).length} cancelled`;
    return `<li class="${p.rk === 1 && !p.forfeit ? 'w' : ''}${p.user_id === me ? ' me' : ''}"${profAttr(p.user_id)}><span class="rk">${p.forfeit ? '–' : p.rk}</span>${av(p.seat, p.name, p.user_id)}<span class="n"><b>${esc(p.name)}${p.user_id === me ? ' <i>you</i>' : isBot(p.user_id) || p.bot ? ' <i>bot</i>' : ''}</b>${ttl(p.user_id)}<small>${esc(note)}${p.gone ? ' · left the room' : ''}</small>${g.resultChips ? g.resultChips(p) : ''}</span><span class="t">${p.score}</span></li>`;
  }).join('')}</ol></section>`;
}
// Banner words from how the game ended (js/outcome.js).
function rsHead({teams, sides, winners, tie, mine, result}) {
  const two = sides.filter(x => !x.left).length <= 2, names = teams ? teamNames(winners) : winners[0]?.name || '';
  switch (result) {
    case 'watch': return {tone: 'watch', head: tie ? "It's a tie!" : `${esc(names)} ${teams && winners.length > 1 ? 'win' : 'wins'}!`};
    case 'left': return {tone: 'lose', head: 'You left'};
    case 'win': return {tone: 'win', head: teams ? 'Your team wins!' : 'Victory!'};
    case 'tie': return {tone: 'tie', head: two ? 'Draw!' : "It's a tie!"};
    default: return {tone: 'lose', head: teams ? 'Your team lost' : two ? 'Defeat' : `${ordinal(mine.rk)} place`};
  }
}
// The line under the banner when the game has no words of its own.
function rsWhy({teams, winners, tie}, g, top) {
  const names = esc(winners.map(w => w.name).join(' and '));
  return tie ? `${teams ? 'Both teams' : names} share the top score of ${top}.` : teams ? `${names} won with ${top} ${top === 1 ? 'point' : 'points'}.`
    : g.unit === 'square' ? `${names} reached square 100 first.` : `Top score of ${top}.`;
}

// What this game paid: coins, gems, XP toward the next level, ranked points, challenges, new rewards.
const rwKey = () => R && R.room ? R.room.id + ':' + R.room.round : '';
function rwHtml(rw) {
  if (rw === 'wait') return `<section class="card rwd ld" id="rwd" aria-live="polite"><h3>Rewards</h3><div class="rwt"><span class="sk"></span><span class="sk"></span><span class="sk"></span></div></section>`;
  if (!rw || (!rw.tiles.length && !rw.lines.length)) return '<div id="rwd" hidden></div>';
  return `<section class="card rwd" id="rwd" aria-live="polite"><h3>Rewards</h3>
    <div class="rwt">${rw.tiles.join('')}</div>
    ${rw.lines.length ? `<ul class="rwl">${rw.lines.map(l => `<li>${l}</li>`).join('')}</ul>` : ''}</section>`;
}
function rwPaint() {
  const el = $('#rwd'); if (!el || !R || R.rwKey !== rwKey()) return;
  el.outerHTML = rwHtml(R.rw || 'wait');
  const b = $('#rwd .rw.c b[data-n]');
  if (b && R.rw && R.rwAnim !== R.rwKey) { R.rwAnim = R.rwKey; countUp(b, 0, +b.dataset.n, 900, v => '+' + fmtShort(v)); }
}

// When a finished room goes back to playing because of a rematch: a quick "Rematch!" before the board.
function rmSplash(round) {
  if (matchMedia('(prefers-reduced-motion: reduce)').matches) return toast(`Rematch! Game ${round}`);
  $('.rmsplash')?.remove();
  const el = document.createElement('div'); el.className = 'rmsplash'; el.setAttribute('role', 'status');
  el.innerHTML = `<b>Rematch!</b><span>Game ${round}</span>`;
  document.body.appendChild(el); setTimeout(() => el.remove(), 1500);
}

// The rematch card, by state: nobody asked yet, someone asked you, you asked and wait, or everyone else left.
function rmPanel(room, gone, host) {
  const me = user.id, want = new Set((room.state && room.state.rematch) || []), asked = want.has(me);
  const here = R.players || [], others = here.filter(p => p.user_id !== me), humans = others.filter(p => !isBot(p.user_id));
  const hostP = here.find(p => p.user_id === room.host_id), hostName = esc(hostP?.name || 'the host');
  const comp = room.kind === 'quick' || room.kind === 'ranked';
  const first = n => esc(String(n || '').split(' ')[0]);
  const names = ps => ps.map(p => first(p.name)).join(' and ');
  const newMatch = cls => `<a class="btn ${cls}" href="${room.kind === 'ranked' ? '#/ranked' : '#/quick/' + room.game}">${ICONS.bolt}<span>New match</span></a>`;
  const home = cls => `<a class="btn ${cls}" href="#/">${RS_IC.home}<span>Home</span></a>`;
  const lobby = cls => `<button class="btn ${cls}" id="bl" type="button">${RS_IC.lobby}<span>Lobby</span></button>`;
  const second = comp ? newMatch('soft') : host ? lobby('soft') : home('soft');
  const goneLine = gone.length ? `<p class="rmgone">${names(gone)} left the room</p>` : '';
  // Nobody to play again with.
  if (!others.length) {
    return `<section class="card rmp alone" id="rmp"><h3>${gone.length ? `${names(gone)} left` : 'Everyone else left'}</h3>
      <p class="muted">No rematch this time. ${comp ? 'Find a new opponent in a few seconds.' : host ? 'Open the lobby to invite friends back to this room.' : ''}</p>
      <div class="row2">${comp ? newMatch('gold') : host ? lobby('gold').replace('<span>Lobby</span>', '<span>Invite friends</span>') : ''}${home('soft')}</div></section>`;
  }
  // Each player in the room with a tick once they're in. Bots always are.
  const ready = p => isBot(p.user_id) || want.has(p.user_id);
  const roster = `<div class="rmros">${[...here].sort((a, b) => (a.user_id !== me) - (b.user_id !== me)).map(p => `<span class="rmr${ready(p) ? ' in' : ''}">${av(p.seat, p.name, p.user_id)}<i>${ready(p) ? RS_IC.check : '<b></b><b></b><b></b>'}</i><small>${p.user_id === me ? 'You' : first(p.name)}</small></span>`).join('')}</div>`;
  const askers = others.filter(p => want.has(p.user_id));
  // Someone asked: accept or say no thanks.
  if (!asked && askers.length) {
    const pend = humans.filter(p => !want.has(p.user_id));
    return `<section class="card rmp inv" id="rmp" aria-live="polite">
      <div class="rmhd"><span class="rmav">${askers.map(p => av(p.seat, p.name, p.user_id)).join('')}</span><b>${names(askers)} ${askers.length === 1 ? 'wants' : 'want'} a rematch!</b></div>
      ${humans.length > 1 ? roster : ''}
      <div class="row2"><button class="btn gold pulseb" id="rmok" type="button">${RS_IC.check}<span>Accept</span></button><button class="btn soft" id="rmno" type="button">No thanks</button></div>
      <p class="small muted">${pend.length ? `It starts when ${names(pend)} ${pend.length === 1 ? 'says' : 'say'} yes too.` : 'It starts as soon as you accept.'} No thanks means no rematch.</p>
      ${goneLine}</section>`;
  }
  // I asked and wait for the others.
  // A rematch starts only when everyone has said yes (0069), the host included.
  if (asked) {
    const pend = humans.filter(p => !want.has(p.user_id));
    return `<section class="card rmp wait" id="rmp" aria-live="polite"><div class="rmhd"><b>Rematch asked</b></div>${roster}
      <div class="waiting"><span>${pend.length ? `Waiting for ${names(pend)} to say yes` : 'Starting…'}</span><span class="dots"><i></i><i></i><i></i></span></div>
      <div class="row2">${second}<button class="btn soft" id="rmlv" type="button">${comp ? 'Leave' : 'Leave room'}</button></div>${goneLine}</section>`;
  }
  // Nobody asked yet.
  return `<section class="card rmp" id="rmp">
    <button class="btn gold rmbig" id="rm" type="button">${RS_IC.again}<span>Rematch</span></button>
    <p class="small muted">Asks ${names(humans) || 'the others'} to play again. It starts when ${humans.length > 1 ? 'they all say' : 'they say'} yes.</p>
    ${want.size && humans.length > 1 ? roster : ''}
    <div class="row2">${second}${comp || !host ? '' : home('soft')}</div>${goneLine}</section>`;
}

function drawResults(celebrate) {
  const {room} = R, g = R.game, host = room.host_id === user.id, key = room.id + ':' + room.round;
  // Keep everyone who played this game on the podium, even after they leave the room.
  if (!R.fin || R.fin.key !== key) R.fin = {key, players: R.players.map(p => ({...p}))};
  for (const p of R.players) if (!R.fin.players.some(x => x.user_id === p.user_id)) R.fin.players.push({...p});
  const resPlayers = (R.fin.gr && R.fin.gr.players) || [];
  for (const p of resPlayers) if (!R.fin.players.some(x => x.user_id === p.user_id)) R.fin.players.push({...p, state: {results: p.results || [], ...(room.game === 'snakes' && p.rank && !p.forfeit ? {place: p.rank} : {})}});
  const all = R.fin.players.map(p => { const now = R.players.find(x => x.user_id === p.user_id); return now ? {...now} : {...p, gone: true}; });
  const end = OUTCOME.of(room.game, rsRank(all), R.watch ? null : user.id), {ranked, winners} = end, gone = ranked.filter(p => p.gone);
  const top = ranked[0]?.score ?? 0;
  const quit = ranked.find(p => p.forfeit), soWin = superOver(all);
  const iWon = winners.some(w => w.user_id === user.id);
  const {tone, head} = rsHead(end);
  const why = g.id === 'kat' ? katWhy(R.last && R.last.round === room.round ? R.last.data : null, winners) : soWin && !end.tie ? `Won in a super over, ${top} in all.` : rsWhy(end, g, top);
  const sub = (quit ? (quit.user_id === user.id ? 'You left the game. ' : `${esc(quit.name)} left the game. `) : '') + (quit && ranked.filter(p => !p.forfeit).length < 2 ? '' : why);
  const gr = R.fin.gr, mins = gr && gr.started_at ? Math.max(1, Math.round((parseTs(gr.finished_at) - parseTs(gr.started_at)) / 60000)) : null;
  const rules = g.rulesSummary(room.rules);
  const chips = `${mins ? `<span>${SC_IC.clock}${mins} min</span>` : ''}${room.code && !quickOn(room) ? `<span>${SC_IC.hash}${esc(room.code)}</span>` : ''}${rules ? `<button type="button" class="shrl" aria-expanded="false">${SC_IC.info}Rules</button>` : ''}`;
  const pot = `<p class="potw${R.pot && potWonBy(R.pot) ? ' won' : ''}" id="potw"${R.pot ? '' : ' hidden'}>${R.pot ? potLine(R.pot) : ''}</p>`;
  const place = `${room.name}${room.round > 1 ? ` · Game ${room.round}` : ''}`;
  const ggRow = canEmote() && !R.watch ? `<div class="ggrow" role="group" aria-label="Quick emotes">${['p_gg', 'e_clap', 'p_close', 'e_cry'].map(id => emoteOf(id)).filter(Boolean).map(x => `<button type="button" data-e="${esc(x.id)}">${esc(x.value)}</button>`).join('')}</div>` : '';
  if (celebrate && !R.watch) { R.rwKey = key; R.rw = null; R.rwWait = true; }
  const showRw = !R.watch && PG_OK && R.rwKey === key && (R.rw || R.rwWait);
  app.innerHTML = `${backLink()}<div class="page rsp">
    ${rsHero({game: g, mode: rsMode({room}), place, tone, head, sub, end, chips, enter: celebrate,
      extra: `${rules ? `<p class="shrules" hidden>${esc(rules)}</p>` : ''}${pot}`})}
    ${showRw ? rwHtml(R.rw || 'wait') : ''}
    ${R.watch ? `<section class="card rmp"><div class="row2"><button class="btn gold" id="lv" type="button">Back to friends</button></div></section>` : rmPanel(room, gone, host)}
    ${ggRow}
    <div class="rsacts"><a class="rsa" id="fsc" hidden href="#/history">${RS_IC.card}<span>Scorecard</span></a><a class="rsa" id="frp" hidden href="#/history">${ICONS.play}<span>Replay</span></a><button class="rsa" id="fsh" hidden type="button">${RS_IC.share}<span>Share</span></button></div>
    ${ranked.length > 1 ? rsStats(ranked, g) : ''}
    ${room.kind && !R.watch ? `<p class="small muted rclose" id="rclose"></p>` : ''}
    ${R.watch ? '' : quickOn(room) ? '<div class="actions rsfoot"><button class="danger" id="lv" type="button">Leave</button></div>' : `<div class="actions rsfoot">${host && R.players.length > 1 ? '<button class="sec" id="lvh" type="button">Leave room</button>' : ''}<button class="danger" id="lv" type="button">${host ? 'Close room' : 'Leave room'}</button></div>`}
    <div id="eg"></div></div>`;
  paintAvatars($('.rsp'));
  // The saved result: its scorecard, replay and share link, and the game's length. Read once per game.
  const links = gr => {
    if (!gr) return;
    const a = $('#fsc'); if (a) { a.href = '#/game/' + gr.id; a.hidden = false; }
    const r = $('#frp'); if (r && canReplay({game: room.game, ...gr})) { r.href = '#/replay/' + gr.id; r.hidden = false; }
    const s = $('#fsh'); if (s) { s.hidden = false; s.onclick = () => shareLink(shareUrl('game/' + gr.id, 'game/' + gr.id), 'Game Night scorecard', `${(winners.map(w => w.name)).join(' and ')} won "${room.name}" on Game Night`); }
  };
  if (gr) links(gr);
  else if (!R.fin.grAsk) {
    R.fin.grAsk = true;
    sb.from('game_results').select('*').eq('room_id', room.id).eq('round', room.round).maybeSingle().then(({data}) => {
      if (!R || !R.fin || R.fin.key !== key || !data) return;
      R.fin.gr = data;
      // Someone who left before this phone saw the result: draw once more with them on the podium.
      if (R.mode !== 'finished' || R.match) return;
      if ((data.players || []).some(p => !R.fin.players.some(x => x.user_id === p.user_id))) return drawResults(false);
      const m = data.started_at ? Math.max(1, Math.round((parseTs(data.finished_at) - parseTs(data.started_at)) / 60000)) : null;
      if (m) $('.rsh .shchips')?.insertAdjacentHTML('afterbegin', `<span>${SC_IC.clock}${m} min</span>`);
      links(data);
    }, () => {});
  }
  earlierGames($('#eg'), room, room.round);
  closeClock();
  const rl = $('.rsh .shrl'); if (rl) rl.onclick = () => { const r = $('.rsh .shrules'), o = r.hidden; r.hidden = !o; rl.setAttribute('aria-expanded', o); };
  // A friend who watched: just the result.
  if (R.watch) {
    $('#lv').onclick = () => go('#/friends', 'up');
    if (celebrate) beep('win');
    return;
  }
  for (const id of ['#rm', '#rmok']) if ($(id)) $(id).onclick = e => rematch(e.currentTarget);
  if ($('#rmno')) $('#rmno').onclick = e => confirmTap(e.currentTarget, 'Tap again to leave the room', () => leave(false, 'No rematch. You left the room'));
  if ($('#rmlv')) $('#rmlv').onclick = e => confirmTap(e.currentTarget, 'Tap again to leave', () => leave(false));
  if ($('.ggrow')) $('.ggrow').onclick = e => { const b = e.target.closest('[data-e]'); if (b) sendEmote(b.dataset.e); };
  if (celebrate && room.stake > 0 && !room.match_id) potLate(room, key);
  if (celebrate) { afterGame(); guestAfterGame(iWon); const code = room.code; setTimeout(() => { if (R && R.code === code && R.room?.status === 'finished') pushAsk(); }, 4500); }
  if ($('#bl')) $('#bl').onclick = e => rpc('room_reopen', {p_room: room.id}, e.currentTarget);
  $('#lv').onclick = e => confirmTap(e.currentTarget, host && !quickOn(room) ? 'Tap again to close for everyone' : 'Tap again to leave', () => leave(host && !quickOn(room)));
  if ($('#lvh')) $('#lvh').onclick = e => confirmTap(e.currentTarget, 'Tap again: the next player becomes host', () => leave(false));
  // After a quick or ranked game the Game over screen has already cheered.
  if (celebrate && !(quit && quit.user_id === user.id) && R.stepsDone !== key) { if (iWon) confetti(); beep(iWon ? 'win' : 'ok'); }
}

// The pot's message didn't come through live (a weak connection): read it once from the room's events.
function potLate(room, key) {
  setTimeout(() => {
    if (!R || R.pot || !R.room || R.room.id + ':' + R.room.round !== key) return;
    sb.from('room_events').select('data').eq('room_id', room.id).eq('round', room.round).eq('kind', 'pot').order('id', {ascending: false}).limit(1).maybeSingle().then(({data}) => {
      if (!R || R.pot || !data || !data.data || !R.room || R.room.id + ':' + R.room.round !== key) return;
      R.pot = data.data; paintPot(R.pot); potWin(R.pot);
    }, () => {});
  }, 1800);
}

/* ---------- tournaments: knockout cups with fixtures and stages ---------- */
const tLink = code => shareUrl('t/' + code, 't/' + code);
const stageName = (rounds, r, fmt) => fmt && fmt !== 'knockout' ? 'Matchday ' + r : ({0: 'Final', 1: 'Semi-final', 2: 'Quarter-final'})[rounds - r] || 'Round ' + r;
// Tournament formats (0016). Knockout is the cup; the others are decided by a points table.
const FMT = {knockout: ['Knockout', 'A cup. Players are drawn in pairs, the higher total goes through, until one champion is left.'],
  round_robin: ['Round robin', 'Everyone plays everyone once. A win is 3 points, a draw 1, and the top of the table is champion.'],
  league: ['League', 'Everyone plays everyone twice, home and away. A win is 3 points, a draw 1, and the top of the table is champion.'],
  clubs: ['Club match', 'Every player of one club plays every player of the other. Each win is 3 points for the club, a draw 1.']};
const isKO = t => !t || !t.format || t.format === 'knockout';
const bracketOf = n => { let size = 2, rounds = 1; while (size < n) { size *= 2; rounds++; } return {size, rounds, byes: size - n}; };
const CUP = `<svg class="cup" viewBox="0 0 64 64" aria-hidden="true"><path d="M18 8h28v12a14 14 0 0 1-28 0z" fill="#ffc94d" stroke="#b8862a" stroke-width="2.5" stroke-linejoin="round"/><path d="M18 12H9v4a9 9 0 0 0 9 9M46 12h9v4a9 9 0 0 1-9 9" fill="none" stroke="#b8862a" stroke-width="3" stroke-linecap="round"/><path d="M28 33h8v9h-8z" fill="#e0a92c"/><rect x="20" y="42" width="24" height="7" rx="2" fill="#e0a92c" stroke="#b8862a" stroke-width="2"/><rect x="16" y="49" width="32" height="8" rx="3" fill="#7a4a2a"/><path d="M27 15l2.4 4.8 5.3.8-3.8 3.7.9 5.2-4.8-2.5-4.7 2.5.9-5.2-3.8-3.7 5.3-.8z" fill="#fff6d8" transform="translate(5 -3)"/></svg>`;
ICONS.cup = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M7 4h10v5a5 5 0 0 1-10 0z"/><path d="M17 5h3v2a3 3 0 0 1-3 3M7 5H4v2a3 3 0 0 0 3 3M12 14v3M8 21h8l-1-4H9z"/></svg>';
ICONS.eye = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.3" stroke-linecap="round" stroke-linejoin="round"><path d="M2 12s3.6-6.5 10-6.5S22 12 22 12s-3.6 6.5-10 6.5S2 12 2 12z"/><circle cx="12" cy="12" r="3"/></svg>';
ICONS.bracket = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M3 5h5v5H3M3 14h5v5H3M8 7.5h3v9H8M11 12h4M15 9.5h6v5h-6z"/></svg>';
const tStatus = t => t.status === 'registration' ? 'Sign-up open' : t.status === 'playing' ? 'Live' : 'Finished';
let T = null;

function leaveTView() {
  if (!T) return;
  T.alive = false; clearInterval(T.poll); clearTimeout(T.rt); clearTimeout(T.ru);
  try { T.channel && sb.removeChannel(T.channel); } catch (e) {}
  T = null;
}

// The stage being played now: the lowest round that still has an undecided match.
function liveRound(t, matches) {
  if (t.status !== 'playing') return null;
  const open = matches.filter(m => m.status !== 'done' && m.status !== 'bye');
  return open.length ? Math.min(...open.map(m => m.round)) : t.rounds;
}

// Tournaments: a hero for your next match, then tabs (Active, Mine, History) of cards that show the game, the format,
// how full or how far along it is, your part in it, the pot and the champion.
let TLTAB = '';
const TL_IC = {
  crown: '<svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M3 7l4.5 4L12 4l4.5 7L21 7l-2 12H5z"/></svg>',
  users: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="9" cy="8" r="3.5"/><path d="M2.5 20c.8-3.5 3.4-5.5 6.5-5.5s5.7 2 6.5 5.5"/><path d="M16 4.6a3.5 3.5 0 0 1 0 6.8M18 14.8c1.9.7 3.1 2.5 3.5 5.2"/></svg>',
  bracket: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 5h5v6H3M3 13h5v6H3M8 8h4v8h-4M12 12h4M16 9h5v6h-5"/></svg>',
};
async function renderTournaments() {
  app.innerHTML = `${backLink()}<div class="thead"><h1 class="sech">Tournaments</h1><button class="tbtn" id="joinb" type="button">Join with code</button><a class="tbtn goldb" href="#/tnew">New tournament</a></div>
    <section class="card pinv" id="pinv" data-kind="tournament" hidden></section>
    <div class="tlwrap" id="tl"><div class="empty light">Loading your tournaments…</div></div>`;
  $('#joinb').onclick = joinSheet;
  drawPendingInvites(); loadSocial();
  const [{data, error}, {data: ms}, {data: mine}] = await Promise.all([
    sb.from('tournaments').select('*,tournament_players(count)').order('updated_at', {ascending: false}).limit(60),
    sb.from('tournament_matches').select('id,tournament_id,round,status,p1_id,p2_id').in('status', ['ready', 'playing', 'waiting']),
    sb.from('tournament_players').select('tournament_id,out_round').eq('user_id', user.id)
  ]);
  const el = $('#tl'); if (!el || parse().a !== 'tournaments') return;
  if (error) { el.innerHTML = errState(error); return; }
  if (!data.length) {
    el.innerHTML = `<section class="card tempty">${CUP}<h2>Run a cup or a league</h2><p class="lead">Invite friends, draw the fixtures and play a knockout cup, a round robin or a home and away league until one champion is left.</p>
      <ol class="steps"><li><b>Create</b><span>Pick the game, the format and how many players can enter.</span></li><li><b>Invite</b><span>Share the link. Friends sign in and join before you start.</span></li><li><b>Play the bracket</b><span>Each fixture gets its own room. Winners go through to the next stage.</span></li></ol>
      <a class="btn gold" href="#/tnew">Create a tournament</a></section>`;
    return;
  }
  const byT = {}, joined = new Map((mine || []).map(x => [x.tournament_id, x]));
  (ms || []).forEach(m => { (byT[m.tournament_id] = byT[m.tournament_id] || []).push(m); });
  const rows = data.map(t => {
    const n = t.tournament_players?.[0]?.count ?? 0, mm = byT[t.id] || [];
    const live = t.status === 'playing' ? Math.min(...mm.filter(m => m.status !== 'waiting').map(m => m.round).concat([t.rounds])) : null;
    const my = mm.find(m => (m.status === 'ready' || m.status === 'playing') && (m.p1_id === user.id || m.p2_id === user.id));
    TOURS_SEEN.set(t.code, t);
    return {t, n, live, my, host: t.host_id === user.id, in: joined.has(t.id), out: joined.get(t.id)?.out_round != null};
  });
  const active = rows.filter(r => r.t.status !== 'finished'), own = rows.filter(r => r.host), done = rows.filter(r => r.t.status === 'finished');
  // Public tournaments anyone can join (0061). Without it, no Open tab.
  const {data: pubs, error: pe} = await sb.rpc('public_tournaments', {p_limit: 40});
  const open = pe ? null : (pubs || []).filter(x => !x.joined);
  if (!$('#tl') || parse().a !== 'tournaments') return;
  const tabs = [...(open ? [['open', 'Open', open.length]] : []), ['active', 'Active', active.length], ['mine', 'Mine', own.length], ['history', 'History', done.length]];
  if (!TLTAB || (TLTAB === 'open' && !open)) TLTAB = active.length ? 'active' : open && open.length ? 'open' : own.length ? 'mine' : 'history';
  const next = rows.find(r => r.my);
  const card = r => {
    const {t, n} = r, g = GAMES[t.game] || GAMES.double_six, reg = t.status === 'registration', fin = t.status === 'finished', won = fin && t.champion_id === user.id;
    const fmt = isKO(t) ? 'Knockout' : FMT[t.format] ? FMT[t.format][0] : 'Cup';
    const role = (t.is_public && !fin ? '<span class="tcrole pub">Public</span>' : '') + (r.host ? '<span class="tcrole org">Organiser</span>' : r.in ? `<span class="tcrole">${r.out && !fin ? 'Knocked out' : 'Playing'}</span>` : '');
    const state = reg ? '<span class="tcst open">Sign-up open</span>' : fin ? '<span class="tcst fin">Finished</span>' : '<span class="tcst live"><i></i>Live</span>';
    const pot = t.entry_fee > 0 ? `<span class="tcpot">${COIN}${fmtN(t.pot || t.entry_fee * n)}</span>` : '';
    const body = reg ? `<div class="tcbar" role="img" aria-label="${n} of ${t.max_players} players"><i style="width:${Math.min(100, Math.round(n / Math.max(1, t.max_players) * 100))}%"></i></div><small class="tcline">${n} of ${t.max_players} players joined${t.starts_at ? '' : ' · waiting for the draw'}</small>`
      : fin ? `<small class="tcline tcchamp${won ? ' me' : ''}">${TL_IC.crown}${won ? 'You won it!' : esc(t.champion_name || 'No champion')}</small>`
      : `<small class="tcline">${esc(stageName(t.rounds, r.live, t.format))} · ${n} players</small>`;
    return `<a class="titem tcard ${t.status}${won ? ' won' : ''}" data-code="${esc(t.code)}" href="#/t/${esc(t.code)}">
      <span class="tcart">${g.art || ''}<span class="tccup">${CUP}</span></span>
      <span class="tcmain"><span class="tctop">${state}${role}${pot}</span><b class="tcname">${esc(t.name)}</b>
        <span class="tcmeta"><span>${esc(g.title)}</span><span>${TL_IC.bracket}${fmt}</span><span>${TL_IC.users}${reg ? `${n}/${t.max_players}` : n}</span></span>${body}</span>
      ${r.my ? '<span class="pill go">Your match</span>' : ''}</a>`;
  };
  const group = (title, list) => list.length ? `<h3 class="tlh">${title}<span>${list.length}</span></h3><div class="tlist">${list.map(card).join('')}</div>` : '';
  const empty = (msg, cta) => `<div class="card tlempty"><p>${msg}</p>${cta}</div>`;
  // An open tournament from someone else: what it is, how full, and a Join button.
  const ocard = x => { const g = GAMES[x.game] || GAMES.double_six, fmt = !x.format || x.format === 'knockout' ? 'Knockout' : FMT[x.format] ? FMT[x.format][0] : 'Cup';
    return `<div class="titem tcard registration tcopen"><span class="tcart">${g.art || ''}<span class="tccup">${CUP}</span></span>
      <span class="tcmain"><span class="tctop"><span class="tcst open">Sign-up open</span>${x.fee > 0 ? `<span class="tcpot">${COIN}${fmtN(x.fee)} entry</span>` : '<span class="tcrole">Free</span>'}</span><b class="tcname">${esc(x.name)}</b>
        <span class="tcmeta"><span>${esc(g.title)}</span><span>${TL_IC.bracket}${fmt}</span><span>${TL_IC.users}${x.players}/${x.max}</span></span>
        <div class="tcbar" role="img" aria-label="${x.players} of ${x.max} players"><i style="width:${Math.min(100, Math.round(x.players / Math.max(1, x.max) * 100))}%"></i></div><small class="tcline">By ${esc(x.host || 'a player')}</small></span>
      <button class="tcjoin" type="button" data-join="${esc(x.code)}">Join</button></div>`; };
  const draw = () => {
    const pane = TLTAB === 'open' ? (open.length ? `<div class="tlist">${open.map(ocard).join('')}</div>` : empty('No public tournaments are open right now. Make one and set it to Public.', '<a class="btn gold" href="#/tnew">New tournament</a>'))
      : TLTAB === 'active' ? (active.length ? group('Live now', active.filter(r => r.t.status === 'playing')) + group('Open for sign-up', active.filter(r => r.t.status === 'registration'))
        : empty('No tournaments are running right now.', '<a class="btn gold" href="#/tnew">Start one</a>'))
      : TLTAB === 'mine' ? (own.length ? group('Running', own.filter(r => r.t.status !== 'finished')) + group('Finished', own.filter(r => r.t.status === 'finished'))
        : empty('You haven\'t organised a tournament yet.', '<a class="btn gold" href="#/tnew">Create a tournament</a>'))
      : (done.length ? group('Won by you', done.filter(r => r.t.champion_id === user.id)) + group('Finished', done.filter(r => r.t.champion_id !== user.id)) : empty('Finished tournaments show here.', ''));
    el.innerHTML = `${next ? `<a class="tlhero" href="#/t/${esc(next.t.code)}"><span class="tlhc">${CUP}</span><span class="tlht"><small>Your match is ready</small><b>${esc(next.t.name)}</b><span>${esc(stageName(next.t.rounds, next.my.round, next.t.format))}</span></span><span class="tlhgo">Play</span></a>` : ''}
      <div class="seg tltabs" role="tablist" aria-label="Tournaments">${tabs.map(([k, l, c]) => `<button type="button" role="tab" data-tab="${k}" aria-selected="${k === TLTAB}" aria-pressed="${k === TLTAB}">${l}<span>${c}</span></button>`).join('')}</div>
      <div class="tlpane">${pane}</div>`;
    el.querySelector('.tltabs').onclick = e => { const b = e.target.closest('[data-tab]'); if (b && b.dataset.tab !== TLTAB) { TLTAB = b.dataset.tab; draw(); } };
    el.querySelectorAll('[data-join]').forEach(b => b.onclick = async () => {
      if (isGuest()) return upgradeSheet('Save your progress to play tournaments.');
      busy(b, true, 'Joining…');
      const {data: c, error: je} = await sb.rpc('tournament_join', {p_code: b.dataset.join});
      if (je) { busy(b, false); return toast(errMsg(je), 'err'); }
      go('#/t/' + (c || b.dataset.join));
    });
    bindTourSwipes(el);
  };
  draw();
}

function maxChips(cur, min = 2, cap = 32) {
  return [4, 6, 8, 12, 16, 24, 32].filter(n => n <= cap).map(n => `<button type="button" data-max="${n}" aria-pressed="${cur === n}" ${n < min ? 'disabled' : ''}>${n}</button>`).join('');
}
const fmtCap = f => f && f !== 'knockout' ? 12 : 32;
function planText(n, fmt) {
  if (n < 2) return 'Needs at least 2 players to start.';
  if (fmt === 'round_robin' || fmt === 'league') {
    const legs = fmt === 'league' ? 2 : 1, ms = n * (n - 1) / 2 * legs, days = (n % 2 ? n : n - 1) * legs;
    return `${n} players · ${ms} match${ms === 1 ? '' : 'es'} over ${days} matchday${days === 1 ? '' : 's'}${fmt === 'league' ? ', home and away' : ''}`;
  }
  const b = bracketOf(n), names = Array.from({length: b.rounds}, (_, i) => stageName(b.rounds, i + 1, b.format));
  return `${n} players · ${b.rounds} round${b.rounds === 1 ? '' : 's'}: ${names.join(', ')}${b.byes ? ` · ${b.byes} bye${b.byes === 1 ? '' : 's'} into round 2` : ''}`;
}

// A new tournament (#/tnew/<game>): the chosen game, then name, format, players and the rules in the pop-up.
const TSET = {game: 'double_six', rules: null, fmt: 'knockout', max: 8, name: '', pub: true, fee: 0};
const tPubNote = on => on ? 'Anyone can find it under Open tournaments and join until the draw.' : 'Only people with the code or link can join.';
function renderTNew(gid) {
  const g = GAMES[gid]; TSET.game = gid;
  // Tournaments start with gem re-rolls off; the organiser can turn them on.
  if (!TSET.rules || TSET.rules._g !== gid) TSET.rules = {...g.defaults, reroll: 0, _g: gid};
  const rules = () => { const {_g, ...r} = TSET.rules; return r; };
  app.innerHTML = `${backLink('#/tnew', 'Tournaments')}<form class="setup nr" id="tf" novalidate>
    <div class="suh"><h1 class="sech">New tournament</h1></div>
    <section class="sus"><div class="sush"><i>1</i><b>Selected game</b></div>
      <div class="nrg"><span class="nrart">${g.art || ''}</span><span class="nrt"><b>${esc(g.title)}${betaTag(g)}</b><small>${esc(g.blurb || '')}</small></span><a class="tbtn nrch" href="#/tnew">Change</a></div>
      <label class="nrname"><input class="in" id="tn" maxlength="40" aria-label="Tournament name" value="${esc(TSET.name || nameOf(user).slice(0, 30) + "'s Cup")}"><span class="nrpen">${PEN}</span></label></section>
    <section class="sus"><div class="sush"><i>2</i><b>Tournament settings</b></div>
      <div class="field"><b>Format</b><div class="seg fmts" id="tfm" role="group" aria-label="Format">${['knockout', 'round_robin', 'league'].map(f => `<button type="button" data-f="${f}" aria-pressed="${f === TSET.fmt}">${FMT[f][0]}</button>`).join('')}</div><small class="muted" id="fmd">${FMT[TSET.fmt][1]}</small></div>
      <div class="field"><b>Players</b><div class="chips" id="mx"></div><small class="muted" id="mxh"></small></div>
      <div class="field"><b>Who can join?</b>${pubChips(TSET.pub, 'tpub')}<small class="muted" id="tpubn">${tPubNote(TSET.pub)}</small></div>
      <div class="field"><b>Entry fee</b><div id="tfw"></div><small class="muted" id="tfn"></small></div>
      <div id="nrr"></div></section>
    <div class="sucta"><div id="nx"></div><button class="btn gold nrgo" id="cb" type="submit"><b>Create tournament</b><small>Invite players next</small></button><small class="muted">Club against club? Start it from your <a href="#/clubs">club page</a>.</small></div></form>`;
  const drawRules = () => { $('#nrr').innerHTML = rulesRow(g, rules(), 'rcz'); $('#rcz').onclick = () => rulesSheet(g, rules(), r => { TSET.rules = {...r, _g: gid}; drawRules(); }); };
  const drawMax = () => { TSET.max = Math.min(TSET.max, fmtCap(TSET.fmt)); $('#mx').innerHTML = maxChips(TSET.max, 2, fmtCap(TSET.fmt)); $('#mxh').textContent = `Up to ${TSET.max} players can join. ${planText(TSET.max, TSET.fmt)}`; };
  // Entry fee: guests and players without the coin update can only make free tournaments.
  const coinsOk = eco() && !isGuest();
  const drawFee = () => {
    const have = PG ? PG.coins : 0, list = [...(tfreeOn(gid) ? [0] : []), ...(coinsOk ? tfeesOf(gid) : [])];
    if (!list.includes(TSET.fee) || TSET.fee > have) TSET.fee = list.filter(v => v <= have)[0] ?? list[0] ?? 0;
    $('#tfw').innerHTML = coinsOk ? feeTiles(gid, TSET.fee, 'tfs') : '';
    $('#tfn').textContent = !list.length || (!coinsOk && !tfreeOn(gid)) ? (isGuest() ? 'Save your progress to make a tournament with an entry fee.' : 'Tournaments for this game need the latest update.')
      : TSET.fee ? `Everyone pays ${fmtN(TSET.fee)} coins to join. ${tSplitText(gid, TSET.fmt === 'knockout')}` : 'Free to enter.';
    const b = $('#cb'), cant = (!coinsOk && !tfreeOn(gid)) || (TSET.fee > 0 && (!PG || PG.coins < TSET.fee));
    b.innerHTML = `<b>Create tournament</b><small>${TSET.fee ? `${COIN}${fmtK(TSET.fee)} entry · Invite players next` : 'Free · Invite players next'}</small>`;
    b.disabled = cant;
  };
  drawRules(); drawMax(); drawFee();
  $('#tfw').onclick = e => { if (e.target.closest('[data-tpk]')) feePick(gid, TSET.fee, PG ? PG.coins : 0, v => { TSET.fee = v; drawFee(); }); };
  if (!PG && coinsOk) loadProgress().then(() => { if ($('#tf') && parse().a === 'tnew') drawFee(); });
  $('#tn').oninput = e => { TSET.name = e.target.value; };
  $('#tpub').onclick = e => { const b = e.target.closest('[data-pub]'); if (!b) return; TSET.pub = b.dataset.pub === '1'; $('#tpub').querySelectorAll('[data-pub]').forEach(x => x.setAttribute('aria-pressed', x === b)); $('#tpubn').textContent = tPubNote(TSET.pub); };
  $('#mx').onclick = e => { const b = e.target.closest('[data-max]'); if (!b) return; TSET.max = +b.dataset.max; drawMax(); };
  $('#tfm').onclick = e => { const b = e.target.closest('[data-f]'); if (!b) return; TSET.fmt = b.dataset.f;
    $('#tfm').querySelectorAll('[data-f]').forEach(x => x.setAttribute('aria-pressed', x === b)); $('#fmd').textContent = FMT[TSET.fmt][1]; drawMax(); drawFee(); };
  $('#tf').onsubmit = async e => {
    e.preventDefault(); const btn = $('#cb'); if (btn.disabled) return; busy(btn, true, 'Creating…');
    const args = {p_name: $('#tn').value, p_game: gid, p_rules: rules(), p_max: TSET.max};
    let {data, error} = TSET.fmt === 'knockout' ? await sb.rpc('tournament_create', args) : await sb.rpc('tournament_new', {...args, p_format: TSET.fmt});
    if (error && error.code === 'PGRST202') error = {message: 'Round robin and league need the latest database update (0016_clubs_leagues.sql).'};
    if (error) { busy(btn, false); drawFee(); $('#nx').innerHTML = `<div class="err">${esc(errMsg(error))}</div>`; return; }
    TSET.name = '';
    if (TSET.pub || TSET.fee) { const {data: tr} = await sb.from('tournaments').select('id').eq('code', data).maybeSingle();
      if (tr && TSET.fee) { const {error: e2} = await sb.rpc('tournament_set_fee', {p_t: tr.id, p_fee: TSET.fee}); if (e2) toast(`Tournament made free: ${errMsg(e2)}`, 'err'); else loadProgress(); }
      // Before 0061 every tournament stays invite only.
      if (tr && TSET.pub) { const {error: e3} = await sb.rpc('tournament_set_public', {p_t: tr.id, p_public: true}); if (e3 && !missing(e3)) toast(`Tournament made invite only: ${errMsg(e3)}`, 'err'); } }
    go('#/t/' + data, 'replace');
  };
}

async function fetchT() {
  const {data: t, error} = await sb.from('tournaments').select('*').eq('code', T.code).maybeSingle();
  if (error) throw error;
  if (!t) return null;
  const [pl, ms] = await Promise.all([
    sb.from('tournament_players').select('*').eq('tournament_id', t.id).order('joined_at'),
    sb.from('tournament_matches').select('*').eq('tournament_id', t.id).order('round')
  ]);
  if (pl.error) throw pl.error;
  if (ms.error) throw ms.error;
  T.fetched = Date.now();
  return {t, players: pl.data || [], matches: (ms.data || []).sort((a, b) => a.round - b.round || a.slot - b.slot)};
}

async function renderTournament(code) {
  if (T && T.code === code) return tRefresh();
  leaveTView();
  T = {code, alive: true};
  const mine = T;
  app.innerHTML = `<div class="loading" role="status"><div class="dload" aria-hidden="true"><i></i><i></i></div><p>Opening tournament ${esc(code)}…</p></div>`;
  let d;
  try { d = await fetchT(); } catch (e) { if (T === mine) app.innerHTML = `${backLink('#/tournaments', 'Tournaments')}<div class="center"><div class="card narrow"><h2>Couldn't open the tournament</h2>${errState(e)}</div></div>`; return; }
  if (T !== mine) return;
  if (!d) {
    const {data: p} = await sb.rpc('tournament_preview', {p_code: code});
    if (T !== mine) return;
    leaveTView();
    return p && !p.member ? drawTInvite(p) : drawTGone(code);
  }
  drawT(d);
  tSubscribe(d.t.id);
}

function drawTGone(code) {
  app.innerHTML = `${backLink('#/tournaments', 'Tournaments')}<div class="center"><div class="card narrow"><h2>Tournament not found</h2><p class="lead">There's no tournament with the code <b>${esc(code)}</b>. The organiser may have deleted it, or the code has a typo.</p><a class="btn gold" href="#/tournaments">My tournaments</a></div></div>`;
}

function drawTInvite(p) {
  const g = GAMES[p.game] || {title: p.game, rulesSummary: () => ''};
  const open = p.status === 'registration', full = p.players >= p.max_players;
  app.innerHTML = `${backLink('#/tournaments', 'Tournaments')}<div class="center" style="min-height:auto"><div class="card mid tinv">
    <div class="tinv-art">${CUP}</div>
    <p class="muted" style="margin:10px 0 4px;font-weight:800">${esc(p.host || 'A friend')} invited you to a tournament</p><h2>${esc(p.name)}</h2>
    <p class="lead" style="margin-top:8px">${esc(g.title)}${p.format && p.format !== 'knockout' && FMT[p.format] ? ' · ' + FMT[p.format][0] : ''} · ${esc(g.rulesSummary(p.rules))}</p>
    ${p.format === 'clubs' ? `<p class="small" style="font-weight:800">${esc(p.club_a)} vs ${esc(p.club_b)}</p>` : ''}
    <div class="kpis two"><div><b>${p.players}</b><span>joined</span></div><div><b>${Math.max(0, p.max_players - p.players)}</b><span>spots left</span></div></div>
    ${p.fee ? `<p class="small stnote">${COIN} Entry fee <b>${fmtN(p.fee)} coins</b> · pot so far <b>${p.pot || 0}</b>. ${tSplitText(p.game, p.format === 'knockout' || !p.format)}</p>` : ''}
    <div id="jx"></div>
    ${open && !full && p.can_join === false ? `<div class="waiting">Only members of the two clubs can join this match.</div>`
      : open && !full ? `<button class="btn gold" id="jb" type="button">${p.fee ? `Join · ${p.fee} coins` : 'Join tournament'}</button>`
      : `<div class="waiting">${full && open ? 'This tournament is full.' : p.status === 'finished' ? `This tournament is over. Champion: ${esc(p.champion || '—')}` : 'This tournament has already started.'}</div>`}</div></div>`;
  const jb = $('#jb');
  if (jb) jb.onclick = async () => {
    busy(jb, true, 'Joining…');
    const {data: c, error} = await sb.rpc('tournament_join', {p_code: p.code});
    if (error) { busy(jb, false); $('#jx').innerHTML = `<div class="err">${esc(errMsg(error))}</div>`; return; }
    beep('join'); toast(p.fee ? `You're in! ${p.fee} coins paid. Waiting for the draw` : "You're in! Waiting for the draw"); if (p.fee) loadProgress(); go('#/t/' + c, 'replace');
    setTimeout(() => pushAsk('Know when your match is ready'), 1500);
  };
}

function tSubscribe(id) {
  const f = 'tournament_id=eq.' + id;
  T.channel = sb.channel('t:' + id)
    .on('postgres_changes', {event: '*', schema: 'public', table: 'tournaments', filter: 'id=eq.' + id}, () => tRefresh())
    .on('postgres_changes', {event: '*', schema: 'public', table: 'tournament_players', filter: f}, () => tRefresh())
    .on('postgres_changes', {event: '*', schema: 'public', table: 'tournament_matches', filter: f}, () => tRefresh())
    .subscribe(s => { if (T) T.live = s === 'SUBSCRIBED'; });
  T.poll = setInterval(() => { if (!T || document.hidden) return; if (!T.live || Date.now() - (T.fetched || 0) > 20000) tRefresh(); }, 5000);
}

function tRefresh() {
  if (!T) return;
  clearTimeout(T.rt);
  T.rt = setTimeout(async () => {
    if (!T) return;
    const mine = T;
    try {
      const d = await fetchT(); if (T !== mine || !T.alive) return;
      if (!d) { leaveTView(); toast('The organiser deleted this tournament'); return drawTGone(mine.code); }
      if (!d.players.some(p => p.user_id === user.id)) { leaveTView(); toast('You are no longer in this tournament'); return go('#/tournaments', 'up'); }
      drawT(d);
    } catch (e) { /* keep the last state; the next poll retries */ }
  }, 150);
}

// Who can still come through to fill an empty spot in a match.
function feederText(d, m, side) {
  const src = d.matches.find(x => x.round === m.round - 1 && x.slot === m.slot * 2 + side);
  if (!src) return 'To be decided';
  if (src.p1_name && src.p2_name) return `${src.p1_name} or ${src.p2_name}`;
  return 'Winner of ' + stageName(d.t.rounds, src.round, d.t.format);
}

// A match someone else is playing that you can open and watch.
const canWatch = m => !!m.room_id && (m.status === 'playing' || m.status === 'ready') && m.p1_id !== user.id && m.p2_id !== user.id;

// Matches being played right now, with a Watch button.
function liveHtml(d) {
  const t = d.t, ms = d.matches.filter(m => canWatch(m) && m.status === 'playing');
  if (t.status !== 'playing' || !ms.length) return '';
  const pi = id => d.players.findIndex(p => p.user_id === id);
  return `<section class="card livenow"><div class="lhead"><span class="ldot"></span><h3>Live now</h3><span class="muted small">Tap to watch every roll</span></div><ul class="lives">${ms.map(m => `<li><a href="#/watch/${esc(m.id)}">
    <span class="lp">${av(pi(m.p1_id), m.p1_name, m.p1_id)}<b>${esc(m.p1_name)}</b></span><span class="lvs">vs</span><span class="lp r"><b>${esc(m.p2_name)}</b>${av(pi(m.p2_id), m.p2_name, m.p2_id)}</span>
    <small>${stageName(t.rounds, m.round, t.format)}${m.replays ? ' · replay' : ''}</small><span class="fbtn gold">${ICONS.eye}Watch</span></a></li>`).join('')}</ul></section>`;
}

function matchCard(d, m) {
  const me = user.id, t = d.t, host = t.host_id === me;
  const mine = m.p1_id === me || m.p2_id === me;
  const decided = m.status === 'done' || m.status === 'bye';
  const row = (id, name, score, side) => {
    const w = decided && m.winner_id && id === m.winner_id, l = decided && m.status === 'done' && id && m.winner_id && id !== m.winner_id;
    const ix = d.players.findIndex(p => p.user_id === id);
    if (!id) return `<div class="bp tbd"><span class="av ghost">?</span><span class="nm">${m.status === 'bye' && side === 1 ? 'Bye' : esc(feederText(d, m, side))}</span></div>`;
    return `<div class="bp${w ? ' w' : ''}${l ? ' l' : ''}${id === me ? ' me' : ''}">${av(ix, name, id)}<span class="nm">${esc(name)}${id === me ? ' <i>you</i>' : ''}</span><b>${m.status === 'done' && score != null && !m.walkover ? score : w ? '✓' : ''}</b></div>`;
  };
  const chip = {waiting: ['Waiting', ''], ready: [mine ? 'Your match' : 'Ready', mine ? 'go' : 'rd'], playing: [canWatch(m) ? 'Watch live' : m.replays ? 'Replay' : 'Live', 'live'], done: [m.walkover ? 'Walkover' : !m.winner_id ? 'Draw' : 'Done', 'dn'], bye: ['Bye', 'dn']}[m.status];
  const act = (mine && (m.status === 'ready' || m.status === 'playing')) || (host && (m.status === 'ready' || m.status === 'playing')) || canWatch(m);
  return `<button class="bm ${m.status}${mine ? ' mine' : ''}${act ? ' act' : ''}" type="button" data-m="${m.id}">
    ${row(m.p1_id, m.p1_name, m.p1_score, 0)}${row(m.p2_id, m.p2_name, m.p2_score, 1)}<span class="bs ${chip[1]}">${chip[0]}</span></button>`;
}

function myMatchHtml(d) {
  const me = user.id, t = d.t;
  if (t.status !== 'playing') return '';
  const meP = d.players.find(p => p.user_id === me);
  const mine = d.matches.filter(m => m.p1_id === me || m.p2_id === me);
  const now = mine.find(m => m.status === 'ready' || m.status === 'playing');
  const vs = (m, waitingSide) => {
    const opp = m.p1_id === me ? [m.p2_id, m.p2_name, 1] : [m.p1_id, m.p1_name, 0];
    const oi = d.players.findIndex(p => p.user_id === opp[0]), mi = d.players.findIndex(p => p.user_id === me);
    return `<div class="vs"><div class="vsp">${av(mi, meP.name, me)}<b>You</b></div><span class="vsx">VS</span><div class="vsp">${opp[0] ? av(oi, opp[1], opp[0]) : '<span class="av ghost">?</span>'}<b>${opp[0] ? esc(opp[1]) : esc(feederText(d, m, opp[2]))}</b></div></div>`;
  };
  if (now && !isKO(t)) {
    const left = mine.filter(m => m.status !== 'done').length;
    return `<section class="card mymatch ready"><p class="kick">${now.status === 'playing' ? 'Match in progress' : 'Your match is ready'} · ${left} to play</p><h2>${stageName(t.rounds, now.round, t.format)}</h2>
      ${vs(now)}<button class="btn gold pulseb" id="pm" data-m="${now.id}" type="button">${now.room_id ? 'Go to match' : 'Play match'}</button>
      <p class="small muted" style="margin:8px 0 0">Rules: ${esc((GAMES[t.game] || GAMES.double_six).rulesSummary(t.rules))}. The higher total wins: 3 points for a win, 1 each for a draw. You can play your matches in any order.</p></section>`;
  }
  if (!isKO(t)) return mine.length ? `<section class="card mymatch later"><p class="kick">All played</p><h2>Your matches are done</h2><div class="waiting"><span>Waiting for the other matches to finish</span><span class="dots"><i></i><i></i><i></i></span></div></section>` : '';
  if (now) {
    return `<section class="card mymatch ready"><p class="kick">${now.status === 'playing' ? (now.replays ? 'Replay after a tie' : 'Match in progress') : 'Your match is ready'}</p><h2>${stageName(t.rounds, now.round, t.format)}</h2>
      ${vs(now)}<button class="btn gold pulseb" id="pm" data-m="${now.id}" type="button">${now.room_id ? 'Go to match' : 'Play match'}</button>
      <p class="small muted" style="margin:8px 0 0">Rules: ${esc((GAMES[t.game] || GAMES.double_six).rulesSummary(t.rules))}. Higher total goes through${t.game === 'double_six' ? '; a tie goes to a super over' : now.status === 'playing' && now.replays ? '; a tie is replayed' : ''}.</p></section>`;
  }
  if (meP && meP.out_round) {
    const lost = mine.find(m => m.round === meP.out_round);
    return `<section class="card mymatch out"><p class="kick">Knocked out</p><h2>${stageName(t.rounds, meP.out_round, t.format)}</h2><p class="lead" style="margin:4px 0 0">${lost ? `${esc(lost.winner_name)} went through${lost.walkover ? ' on a walkover' : ` ${Math.max(lost.p1_score, lost.p2_score)} to ${Math.min(lost.p1_score, lost.p2_score)}`}.` : ''} You can still follow every match below.</p></section>`;
  }
  const next = mine.find(m => m.status === 'waiting');
  if (next) return `<section class="card mymatch later"><p class="kick">You're through</p><h2>Next: ${stageName(t.rounds, next.round, t.format)}</h2>${vs(next)}<div class="waiting"><span>Waiting for the other match to finish</span><span class="dots"><i></i><i></i><i></i></span></div></section>`;
  return '';
}

function stagesHtml(d) {
  const t = d.t, reg = t.status === 'registration';
  if (!isKO(t)) {
    const live = liveRound(t, d.matches), fin = t.status === 'finished';
    const items = [['Sign-up', reg ? 'now' : 'done'], [reg ? 'Fixtures' : `Matchday ${fin ? t.rounds : live} of ${t.rounds}`, reg ? '' : fin ? 'done' : 'now'], [t.format === 'clubs' ? 'Result' : 'Champion', fin ? 'now champ' : '']];
    return `<ol class="stages" aria-label="Stages">${items.map(([n, c]) => `<li class="${c}"><i></i><span class="lf">${esc(n)}</span><span class="ls" aria-hidden="true">${esc(n.replace(/^Matchday /, 'Day '))}</span></li>`).join('')}</ol>`;
  }
  const rounds = reg ? bracketOf(Math.max(2, d.players.length)).rounds : t.rounds, live = liveRound(t, d.matches);
  const short = n => ({'Quarter-final': 'Quarters', 'Semi-final': 'Semis', Champion: 'Winner'})[n] || n.replace(/^Round /, 'R');
  const items = [['Sign-up', reg ? 'now' : 'done']];
  for (let r = 1; r <= rounds; r++) items.push([stageName(rounds, r), reg ? '' : t.status === 'finished' || r < live ? 'done' : r === live ? 'now' : '']);
  items.push(['Champion', t.status === 'finished' ? 'now champ' : '']);
  return `<ol class="stages" aria-label="Stages">${items.map(([n, c]) => `<li class="${c}"><i></i><span class="lf">${esc(n)}</span><span class="ls" aria-hidden="true">${esc(short(n))}</span></li>`).join('')}</ol>`;
}

// Entry fee (0019): the organiser picks it before anyone else joins. The winner takes 70% of the pot and the runner-up 30%.
function feeHtml(t, host, n, clubs) {
  if (clubs || t.entry_fee == null) return '';
  const fee = t.entry_fee || 0, closed = fee ? !tfeesOf(t.game).includes(fee) : !tfreeOn(t.game);
  const note = `<p class="small stnote">${fee ? `${COIN} Entry fee <b>${fmtN(fee)} coins</b>. Pot so far: <b>${fmtN(t.pot || 0)}</b>. ${tSplitText(t.game, isKO(t))} Leaving before the draw gives the fee back.` : 'Free to enter.'}</p>`
    + (host && closed ? `<p class="small err tfeec">${fee ? 'This entry fee is closed now. Pick another one before the draw.' : 'Free tournaments are closed for this game. Pick an entry fee before the draw.'}</p>` : '');
  if (!host || n > 1) return `<div class="field"><b>Entry fee</b>${note}${host ? '<p class="small muted">The fee can only change before anyone else joins.</p>' : ''}</div>`;
  return `<div class="field"><b>Entry fee</b>${feeTiles(t.game, fee, 'tfee')}${note}</div>`;
}
function regHtml(d) {
  const t = d.t, host = t.host_id === user.id, n = d.players.length, g = GAMES[t.game] || GAMES.double_six;
  const link = tLink(t.code), msg = encodeURIComponent(`Join my tournament "${t.name}" on Game Night: ${link}`);
  const hostP = d.players.find(p => p.user_id === t.host_id), clubs = t.format === 'clubs';
  const sideN = c => d.players.filter(p => p.club_id === c).length;
  const plan = clubs ? `${sideN(t.club_a)} vs ${sideN(t.club_b)} players · ${sideN(t.club_a) * sideN(t.club_b)} matches. Up to 6 a side.` : planText(n, t.format);
  return `<div class="tgrid">
    <section class="card"><h3>Invite players</h3>${clubs ? `<p class="small" style="margin:0 0 8px;font-weight:800">${esc(t.club_a_name)} vs ${esc(t.club_b_name)}. Members of both clubs join with this code.</p>` : ''}<p class="muted small" style="margin:0">Tournament code</p><div class="codebig">${esc(t.code)}</div>
      <div class="invite"><input class="in" id="inv" readonly value="${esc(link)}" aria-label="Invite link"><button class="sec" id="cp" type="button">Copy link</button>
      ${navigator.share ? '<button class="sec" id="sh" type="button">Share</button>' : ''}<a class="wa" href="https://wa.me/?text=${msg}" target="_blank" rel="noopener">${waIcon}WhatsApp</a></div>
      <button class="invfb" id="ivb" type="button">${ICONS.friends}Invite friends</button>
      <h3 style="margin-top:22px">Players <span class="muted cnt">${n} of ${t.max_players}</span></h3>
      <div class="fill"><i style="width:${Math.min(100, n / t.max_players * 100)}%"></i></div>
      <ul class="plist">${d.players.map((p, i) => `<li${profAttr(p.user_id, false)}>${av(i, p.name, p.user_id)}<span class="nm">${esc(p.name)}${p.user_id === user.id ? ' (you)' : ''}${clubs ? ` <i class="ctag">${esc(clubTag(t, p.club_id))}</i>` : ''}</span>${p.user_id === t.host_id ? '<span class="pill playing">Organiser</span>' : host ? `<button class="rm" type="button" data-kick="${p.user_id}" aria-label="Remove ${esc(p.name)}">Remove</button>` : ''}</li>`).join('')}
      ${n < t.max_players ? `<li class="ghost">${n < 2 ? 'Waiting for players to join…' : 'More players can still join'}</li>` : ''}</ul></section>
    <section class="card lset tset"><h3>Settings</h3>${rulesRow(g, t.rules, host ? 'trcz' : '')}
      ${host ? (clubs ? '' : `<div class="field"><b>Players</b><div class="chips" id="mx">${maxChips(t.max_players, Math.max(2, n), fmtCap(t.format))}</div></div>`) : `<p class="small muted" style="font-weight:800;margin:0 0 10px">Up to ${t.max_players} players</p>`}
      <div class="plan">${ICONS.bracket}<span><b>${isKO(t) ? 'The draw' : FMT[t.format]?.[0] || 'Format'}</b>${esc(plan)}${isKO(t) ? '' : '. ' + esc(FMT[t.format]?.[1] || '')}</span></div>
      ${!clubs && 'is_public' in t ? `<div class="field tpubf"><b>Who can join?</b>${host ? pubChips(t.is_public, 'tpubc') : `<p class="pubtag">${t.is_public ? ICONS.globe + 'Public tournament' : ICONS.lock + 'Invite only'}</p>`}${host ? `<small class="muted">${tPubNote(t.is_public)}</small>` : ''}</div>` : ''}
      ${feeHtml(t, host, n, clubs)}
      ${startHtml(t, host)}
      <div class="actions">
        ${host && clubs && (!sideN(t.club_a) || !sideN(t.club_b)) ? `<button class="btn gold" id="ts" type="button" disabled>Start (each club needs a player)</button>`
          : host ? `<button class="btn gold" id="ts" type="button" ${n < 2 ? 'disabled' : ''}>${n < 2 ? 'Start (needs 2 players)' : `Draw fixtures and start`}</button>`
          : `<div class="waiting"><span>Waiting for ${esc(hostP?.name || 'the organiser')} to make the draw</span><span class="dots"><i></i><i></i><i></i></span></div>`}
        <button class="danger" id="tl2" type="button">${host ? 'Delete tournament' : 'Leave tournament'}</button>
      </div></section></div>`;
}

// Start time (0017): everyone in the tournament gets a "starts in 10 minutes" notification.
const whenText = iso => new Date(iso).toLocaleString(undefined, {weekday: 'short', day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit'});
function startHtml(t, host) {
  if (!host) return t.starts_at ? `<p class="tstart">Starts ${esc(whenText(t.starts_at))}</p>` : '';
  const pad = n => String(n).padStart(2, '0'), v = t.starts_at ? new Date(t.starts_at) : null;
  const val = v ? `${v.getFullYear()}-${pad(v.getMonth() + 1)}-${pad(v.getDate())}T${pad(v.getHours())}:${pad(v.getMinutes())}` : '';
  return `<div class="field tstartf"><b>Start time</b><div class="row2"><input class="in" type="datetime-local" id="tat" value="${val}" aria-label="Start time"><button class="sec" id="tats" type="button">${v ? 'Change' : 'Set'}</button></div>
    <p class="small muted" style="margin:6px 0 0">${v ? `Starts ${esc(whenText(t.starts_at))}. Players with notifications on get a reminder 10 minutes before. <button class="lnk" id="tatc" type="button">Clear</button>` : 'Players with notifications on get a reminder 10 minutes before.'}</p></div>`;
}

function playHtml(d) {
  const t = d.t, rounds = t.rounds, me = user.id;
  const champ = t.status === 'finished' ? d.players.find(p => p.user_id === t.champion_id) : null;
  const cols = [];
  for (let r = 1; r <= rounds; r++) {
    const ms = d.matches.filter(m => m.round === r);
    const pairs = [];
    for (let i = 0; i < ms.length; i += 2) pairs.push(`<div class="pair${ms.length === 1 ? ' one' : ''}">${ms.slice(i, i + 2).map(m => matchCard(d, m)).join('')}</div>`);
    cols.push(`<div class="bcol${r === liveRound(t, d.matches) ? ' now' : ''}"><h4>${stageName(rounds, r)}</h4><div class="bms">${pairs.join('')}</div></div>`);
  }
  cols.push(`<div class="bcol champ"><h4>Champion</h4><div class="bms"><div class="pair one"><div class="bchamp${champ ? ' on' : ''}">${crown}<b>${champ ? esc(t.champion_name) : '?'}</b></div></div></div></div>`);
  const wins = id => d.matches.filter(m => m.winner_id === id && m.status === 'done').length;
  const standing = p => p.user_id === t.champion_id && t.status === 'finished' ? 'Champion' : p.out_round ? (p.out_round === rounds ? 'Runner-up' : 'Out in ' + stageName(rounds, p.out_round)) : 'Still in';
  const ord = [...d.players].sort((a, b) => (b.user_id === t.champion_id) - (a.user_id === t.champion_id) || (b.out_round || 99) - (a.out_round || 99) || wins(b.user_id) - wins(a.user_id));
  return `${champ ? `<section class="champban">${crown}<p class="kick">Champion</p><h2>${esc(t.champion_name)}${t.champion_id === me ? ' (you!)' : ''}</h2><p>Won ${esc(t.name)} · ${d.players.length} players</p></section>` : ''}
    ${myMatchHtml(d)}
    ${liveHtml(d)}
    <section class="card bcard"><div class="bhead"><h3>Fixtures</h3><small class="muted">${rounds > 2 ? 'Swipe to see every stage' : ''}</small></div>
      <div class="bracket">${cols.join('')}</div></section>
    <section class="card"><h3>Players</h3><ul class="standings">${ord.map(p => { const i = d.players.indexOf(p), s = standing(p); return `<li class="${s === 'Champion' ? 'ch' : s === 'Still in' ? 'in' : 'out'}"${profAttr(p.user_id)}>${av(i, p.name, p.user_id)}<span class="nm">${esc(p.name)}${p.user_id === me ? ' (you)' : ''}</span><span class="w">${wins(p.user_id)} win${wins(p.user_id) === 1 ? '' : 's'}</span><span class="st">${s}</span></li>`; }).join('')}</ul></section>
    ${t.host_id === me ? `<div class="actions" style="max-width:420px;margin:0 auto"><button class="danger" id="tl2" type="button">Delete tournament</button></div>` : ''}`;
}

// Round robin, league and club matches: a points table and fixtures by matchday (0016).
const clubTag = (t, cid) => ((cid === t.club_a ? t.club_a_name : cid === t.club_b ? t.club_b_name : '') || '').replace(/^.*\[(\w+)\]$/, '$1');
function tableRows(d) {
  const rows = new Map(d.players.map(p => [p.user_id, {p, pl: 0, w: 0, dr: 0, l: 0, f: 0, a: 0, pts: 0}]));
  d.matches.filter(m => m.status === 'done').forEach(m => [[m.p1_id, m.p1_score, m.p2_score], [m.p2_id, m.p2_score, m.p1_score]].forEach(([id, f, a]) => {
    const r = rows.get(id); if (!r) return;
    r.pl++; r.f += f || 0; r.a += a || 0;
    if (!m.winner_id) { r.dr++; r.pts += 1; } else if (m.winner_id === id) { r.w++; r.pts += 3; } else r.l++;
  }));
  return [...rows.values()].sort((x, y) => y.pts - x.pts || (y.f - y.a) - (x.f - x.a) || y.f - x.f);
}
function clubScore(d) {
  const t = d.t, club = id => d.players.find(p => p.user_id === id)?.club_id; let a = 0, b = 0;
  d.matches.filter(m => m.status === 'done').forEach(m => { if (!m.winner_id) { a++; b++; } else if (club(m.winner_id) === t.club_a) a += 3; else b += 3; });
  return [a, b];
}
function tablePlayHtml(d) {
  const t = d.t, me = user.id, rows = tableRows(d), clubs = t.format === 'clubs', live = liveRound(t, d.matches);
  const done = d.matches.filter(m => m.status === 'done').length, cs = clubs ? clubScore(d) : null;
  const ban = t.status !== 'finished' ? '' : clubs
    ? `<section class="champban">${crown}<p class="kick">${t.winner_club ? 'Winners' : 'Full time'}</p><h2>${t.winner_club ? esc(t.champion_name) : "It's a draw"}</h2><p>${esc(t.club_a_name)} ${cs[0]} to ${cs[1]} ${esc(t.club_b_name)}</p></section>`
    : `<section class="champban">${crown}<p class="kick">Champion</p><h2>${esc(t.champion_name)}${t.champion_id === me ? ' (you!)' : ''}</h2><p>Top of the table in ${esc(t.name)} · ${d.players.length} players</p></section>`;
  const score = clubs ? `<section class="card clubvs"><div class="cv"><b>${esc(t.club_a_name)}</b><span class="cvs">${cs[0]}</span></div><span class="vsx">VS</span><div class="cv"><b>${esc(t.club_b_name)}</b><span class="cvs">${cs[1]}</span></div></section>` : '';
  const table = `<section class="card"><h3>${clubs ? 'Players' : 'Table'} <span class="muted cnt">${done} of ${d.matches.length} played</span></h3><div class="ltw"><table class="ltab"><thead><tr><th>#</th><th class="pn">Player</th><th>P</th><th>W</th><th>D</th><th>L</th><th>+/−</th><th>Pts</th></tr></thead><tbody>${rows.map((r, i) =>
    `<tr class="${r.p.user_id === me ? 'me' : ''}${t.status === 'finished' && !clubs && i === 0 ? ' ch' : ''}"${profAttr(r.p.user_id)}><td>${i + 1}</td><td class="pn">${av(d.players.indexOf(r.p), r.p.name, r.p.user_id)}<span>${esc(r.p.name)}${clubs ? ` <i class="ctag">${esc(clubTag(t, r.p.club_id))}</i>` : ''}</span></td><td>${r.pl}</td><td>${r.w}</td><td>${r.dr}</td><td>${r.l}</td><td>${r.f - r.a > 0 ? '+' : ''}${r.f - r.a}</td><td><b>${r.pts}</b></td></tr>`).join('')}</tbody></table></div></section>`;
  const days = [...new Set(d.matches.map(m => m.round))].sort((a, b) => a - b);
  const fixtures = `<section class="card"><div class="bhead"><h3>Fixtures</h3><small class="muted">Matches can be played in any order</small></div>${days.map(r => `<h4 class="mdh${r === live ? ' now' : ''}">Matchday ${r}</h4><div class="mdl">${d.matches.filter(m => m.round === r).map(m => matchCard(d, m)).join('')}</div>`).join('')}</section>`;
  return `${ban}${score}${myMatchHtml(d)}${liveHtml(d)}${table}${fixtures}
    ${t.host_id === me ? `<div class="actions" style="max-width:420px;margin:0 auto"><button class="danger" id="tl2" type="button">Delete tournament</button></div>` : ''}`;
}

function drawT(d) {
  const prev = T.d, t = d.t;
  // Don't redraw under the organiser's typing.
  if (document.activeElement && document.activeElement.id === 'rres') { T.d = d; return; }
  const sig = JSON.stringify(d);
  if (sig === T.sig) return;
  T.sig = sig; T.d = d;
  const host = t.host_id === user.id, g = GAMES[t.game] || GAMES.double_six;
  const sx = window.scrollX, sy = window.scrollY, bx = $('.bracket')?.scrollLeft;
  app.innerHTML = `${backLink('#/tournaments', 'Tournaments')}<div class="tpage">
    <section class="thero ${t.status}"><div class="thc">${CUP}</div><div class="thi"><small>${esc(g.title)}${isKO(t) ? '' : ' · ' + esc(FMT[t.format]?.[0] || '')} · ${esc(g.rulesSummary(t.rules))}</small><h1>${esc(t.name)}</h1>
      <span class="pill ${t.status === 'registration' ? 'lobby' : t.status}">${tStatus(t)}</span><span class="thm">${d.players.length} player${d.players.length === 1 ? '' : 's'}${host ? ' · you organise' : ''}</span></div></section>
    ${stagesHtml(d)}
    ${t.status === 'registration' ? regHtml(d) : isKO(t) ? playHtml(d) : tablePlayHtml(d)}</div>`;
  if (bx != null && $('.bracket')) $('.bracket').scrollLeft = bx;
  if (prev && prev.t.id === t.id) window.scrollTo(sx, sy);
  else if ($('.bracket') && t.status === 'playing') {
    // Open the bracket at the stage being played.
    const r = liveRound(t, d.matches), col = app.querySelectorAll('.bcol')[r - 1]; if (col && r > 1) $('.bracket').scrollLeft = col.offsetLeft - 12;
  }
  bindT(d);
  // Moments worth a sound.
  if (prev && prev.t.id === t.id) {
    if (prev.t.status === 'registration' && t.status === 'playing') { beep('turn'); toast('The draw is made. Good luck!'); }
    if (prev.t.status !== 'finished' && t.status === 'finished') { if (t.champion_id !== user.id) { confetti(); beep('win'); } champMoment(t.code); }
    const was = new Set(prev.matches.filter(m => m.status === 'ready').map(m => m.id));
    const now = d.matches.find(m => m.status === 'ready' && !was.has(m.id) && (m.p1_id === user.id || m.p2_id === user.id));
    if (now && prev.t.status === 'playing') { beep('turn'); buzz([100, 50, 100]); toast(`Your ${stageName(t.rounds, now.round, t.format)} is ready`); }
    const wasLive = new Set(prev.matches.filter(m => m.status === 'playing').map(m => m.id));
    const went = d.matches.find(m => m.status === 'playing' && !wasLive.has(m.id) && canWatch(m));
    if (went && !now) toast(`${went.p1_name} vs ${went.p2_name} is live. Tap Watch to follow it`);
    if (t.status === 'registration' && d.players.length > prev.players.length) { const nw = d.players.find(p => !prev.players.some(q => q.user_id === p.user_id)); if (nw && nw.user_id !== user.id) { beep('join'); toast(`${nw.name} joined`); } }
  } else if (t.status === 'finished') {
    try { const k = 'gn_champ_' + t.id; if (!sessionStorage.getItem(k)) { sessionStorage.setItem(k, '1'); confetti(); } } catch (e) {}
    if (d.players.some(p => p.user_id === user.id)) champMoment(t.code);
  }
}

// Winning a tournament: the cup, the final's score, and everything it paid, then Collect. The runner-up gets their own.
// The prizes wait in the stash (0029), so what is shown is what the server gave. Shown once on each phone; if it's
// closed without collecting, the prizes stay in the stash.
const CHAMP = {busy: false};
async function champMoment(code) {
  if (CHAMP.busy || !sb || !user || $('.pwin')) return;
  const seen = `gn_cup_${code}_${user.id}`;
  try { if (localStorage.getItem(seen)) return; } catch (e) {}
  CHAMP.busy = true;
  try {
    const [{data: t}, stash] = await Promise.all([sb.from('tournaments').select('*').eq('code', code).maybeSingle(), loadStash()]);
    if (!t || t.status !== 'finished' || t.format === 'clubs') return;
    const won = t.champion_id === user.id, prizes = (stash?.pending || []).filter(p => [`champion:${code}`, `prize:${code}`].includes(p.source));
    // An old win whose prizes were claimed long ago isn't news, and second place is a moment only when it paid.
    if (!prizes.length && !(won && Date.now() - parseTs(t.finished_at) < 864e5)) return;
    const {data: f} = isKO(t) ? await sb.from('tournament_matches').select('*').eq('tournament_id', t.id).eq('round', t.rounds).maybeSingle() : {data: null};
    if ($('.pwin')) return;
    try { localStorage.setItem(seen, '1'); } catch (e) {}
    champShow(t, f, prizes, won);
  } finally { CHAMP.busy = false; }
}
function champShow(t, f, prizes, won) {
  const sum = k => prizes.reduce((n, p) => n + (p[k] || 0), 0), coins = sum('coins'), gems = sum('gems');
  const other = f && (f.p1_id === user.id ? f.p2_name : f.p1_name), sc = f ? [f.p1_score, f.p2_score].map(x => +x || 0).sort((a, b) => b - a) : null;
  const line = !f ? 'Top of the table' : f.walkover || !sc[0] ? (won ? `You beat ${other}` : `${t.champion_name} won the final`)
    : won ? `You beat ${other} ${sc[0]} to ${sc[1]} in the final` : `${t.champion_name} won the final ${sc[0]} to ${sc[1]}`;
  const tiles = [coins ? `<span class="rw c">${COIN}<b id="cmc">+${fmtShort(coins)}</b><small>coins</small></span>` : '', gems ? `<span class="rw g">${GEM}<b id="cmg">+${fmtN(gems)}</b><small>gems</small></span>` : '',
    won ? `<span class="rw t"><i aria-hidden="true">👑</i><b>Champion</b><small>title</small></span>` : ''].join('');
  const {el} = moment({label: won ? 'You are the champion' : 'You are the runner-up', start: coins && PG ? PG.coins : null, amt: coins, from: '.cmcup',
    html: `<span class="pwtag">${won ? 'Champion!' : 'Runner-up!'}</span>
      <div class="cmcup${won ? '' : ' second'}"><span class="ptglow"></span>${CUP}<span class="cmav">${av(colorIx(user.id), nameOf(user), user.id)}</span></div>
      <b class="cmname">${esc(t.name)}</b><small class="pwsub">${esc(line)}</small>
      ${tiles ? `<div class="rwt cmt">${tiles}</div>` : ''}
      <button class="btn gold pwgo" id="pwgo" type="button"><span>${prizes.length ? 'Collect' : 'Done'}</span></button>
      ${won ? '<button class="cmsh" type="button">Share your win</button>' : ''}`,
    claim: async btn => {
      if (!prizes.length) return true;
      busy(btn, true, 'Collecting…');
      for (const p of [...prizes]) {
        const {error} = await sb.rpc('stash_claim', {p_id: p.id});
        // Collected already, on another phone or in the stash: nothing left to do for this one.
        if (error && !/already claimed/i.test(error.message || '')) { busy(btn, false); btn.disabled = false; toast(errMsg(error), 'err'); return false; }
        prizes.splice(prizes.indexOf(p), 1);
      }
      busy(btn, false); btn.disabled = true;
      Promise.all([loadProgress(), loadStash(), loadCounts()]);
      return true;
    }});
  paintAvatars(el);
  if (coins) countUp($('#cmc', el), 0, coins, 1300, v => '+' + fmtShort(v), true);
  if (gems) countUp($('#cmg', el), 0, gems, 1300, v => '+' + fmtN(v));
  if ($('.cmsh', el)) $('.cmsh', el).onclick = () => shareLink(tLink(t.code), t.name, `I won ${t.name} on Game Night!`);
  confetti(); beep('win'); buzz([60, 40, 60, 40, 160]);
}
// Opened the app after the final: a prize still waiting from a tournament brings its moment up on the home screen.
async function champWaiting() {
  if (!ECO.ok || !user || !ECO.counts?.stash) return;
  const S = await loadStash(), p = (S?.pending || []).find(x => /^(champion|prize):/.test(x.source) && !$('.pwin'));
  if (p && ['', 'home'].includes(parse().a)) champMoment(p.source.split(':')[1]);
}

function bindT(d) {
  const t = d.t, host = t.host_id === user.id;
  if ($('#cp')) $('#cp').onclick = () => copy(tLink(t.code));
  if ($('#ivb')) $('#ivb').onclick = () => inviteFriendsSheet(t.code, t.name, d.players.map(p => p.user_id));
  if ($('#sh')) $('#sh').onclick = () => navigator.share({title: t.name, text: `Join my tournament on Game Night`, url: tLink(t.code)}).catch(() => {});
  if (host && $('#trcz')) {
    let rules = t.rules, max = t.max_players;
    const save = (msg) => { clearTimeout(T.ru); T.ru = setTimeout(async () => { const {error} = await sb.rpc('tournament_update', {p_t: t.id, p_name: t.name, p_rules: rules, p_max: max}); if (error) toast(errMsg(error), 'err'); else if (msg) toast(msg); tRefresh(); }, msg ? 0 : 400); };
    $('#trcz').onclick = () => rulesSheet(GAMES[t.game] || GAMES.double_six, rules, r => { rules = r; save('Rules saved'); });
    if ($('#mx')) $('#mx').onclick = e => { const b = e.target.closest('[data-max]'); if (!b || b.disabled) return; max = +b.dataset.max; $('#mx').querySelectorAll('button').forEach(x => x.setAttribute('aria-pressed', x === b)); save(); };
  }
  app.querySelectorAll('[data-kick]').forEach(b => b.onclick = () => confirmTap(b, 'Tap to confirm', async () => { const {error} = await sb.rpc('tournament_kick', {p_t: t.id, p_user: b.dataset.kick}); if (error) toast(errMsg(error), 'err'); tRefresh(); }));
  const sched = async at => {
    const {error} = await sb.rpc('tournament_schedule', {p_t: t.id, p_at: at});
    if (error) return toast(error.code === 'PGRST202' ? 'Start times need the latest database update (0017_push.sql).' : errMsg(error));
    toast(at ? 'Start time saved' : 'Start time cleared'); tRefresh();
  };
  if ($('#tats')) $('#tats').onclick = () => { const v = $('#tat').value; if (!v) return toast('Pick a date and time'); sched(new Date(v).toISOString()); };
  if ($('#tatc')) $('#tatc').onclick = () => sched(null);
  if ($('#tpubc')) $('#tpubc').onclick = async e => {
    const b = e.target.closest('[data-pub]'); if (!b || b.getAttribute('aria-pressed') === 'true') return;
    const on = b.dataset.pub === '1';
    const {error} = await sb.rpc('tournament_set_public', {p_t: t.id, p_public: on});
    if (error) return toast(errMsg(error), 'err');
    toast(on ? 'Your tournament is public. Anyone can find it under Open.' : 'Only people with the code or link can join now.'); tRefresh();
  };
  if ($('#tfee')) $('#tfee').onclick = () => { const fee = t.entry_fee || 0;
    feePick(t.game, fee, PG ? PG.coins + fee : fee, async v => {
      if (v === fee) return;
      const {error} = await sb.rpc('tournament_set_fee', {p_t: t.id, p_fee: v});
      if (error) return toast(errMsg(error), 'err');
      toast(v ? `Entry fee set to ${fmtN(v)} coins. Yours is paid.` : 'Free to enter'); loadProgress(); tRefresh();
    }); };
  if ($('#ts')) $('#ts').onclick = async e => {
    const btn = e.currentTarget; busy(btn, true, 'Drawing fixtures…');
    const {error} = await sb.rpc('tournament_start', {p_t: t.id});
    if (error) { busy(btn, false); toast(errMsg(error), 'err'); return; }
    tRefresh();
  };
  if ($('#tl2')) $('#tl2').onclick = e => confirmTap(e.currentTarget, host ? 'Tap again to delete for everyone' : 'Tap again to leave', async () => {
    const {error} = await sb.rpc('tournament_leave', {p_t: t.id});
    if (error) return toast(errMsg(error), 'err');
    leaveTView(); toast(host ? 'Tournament deleted' : 'You left the tournament'); go('#/tournaments', 'up');
  });
  if ($('#pm')) $('#pm').onclick = e => openMatch(e.currentTarget.dataset.m, e.currentTarget);
  app.querySelectorAll('.bm').forEach(b => b.onclick = () => matchSheet(d, b.dataset.m));
}

async function openMatch(id, btn) {
  busy(btn, true, 'Opening…');
  const {data, error} = await sb.rpc('tournament_match_room', {p_match: id});
  if (btn && btn.isConnected) busy(btn, false);
  if (error) return toast(errMsg(error), 'err');
  go('#/room/' + data);
}

function matchSheet(d, id) {
  const m = d.matches.find(x => x.id === id); if (!m) return;
  const t = d.t, me = user.id, host = t.host_id === me, mine = m.p1_id === me || m.p2_id === me, open = m.status === 'ready' || m.status === 'playing';
  const side = (pid, name, score, s) => { const i = d.players.findIndex(p => p.user_id === pid); return `<div class="vsp${m.winner_id && pid === m.winner_id ? ' w' : ''}">${pid ? av(i, name, pid) : '<span class="av ghost">?</span>'}<b>${pid ? esc(name) : m.status === 'bye' && s ? 'Bye' : esc(feederText(d, m, s))}</b>${m.status === 'done' && !m.walkover && score != null ? `<span class="sc">${score}</span>` : ''}</div>`; };
  const note = {waiting: 'Waiting for the players from the previous stage.', ready: m.room_id && !mine ? 'The players are in the match room. Wait there and watch when they start.' : 'Ready to play. Either player can open the match.', playing: m.replays ? `Tied ${m.p1_score} to ${m.p2_score}, so it's being replayed.` : canWatch(m) ? 'Being played right now. Watch every roll as it lands.' : 'Being played right now.',
    done: !m.winner_id ? `A draw, ${m.p1_score} each. A point each.` : isKO(t) ? (m.walkover ? `${esc(m.winner_name)} went through on a walkover.` : `${esc(m.winner_name)} went through.`) : m.walkover ? `Awarded to ${esc(m.winner_name)}.` : `${esc(m.winner_name)} won.`, bye: `${esc(m.p1_name)} goes straight through to the next stage.`}[m.status];
  const s = sheet(`<p class="kick">${esc(t.name)}</p><h2>${stageName(t.rounds, m.round, t.format)}</h2>
    <div class="vs">${side(m.p1_id, m.p1_name, m.p1_score, 0)}<span class="vsx">VS</span>${side(m.p2_id, m.p2_name, m.p2_score, 1)}</div>
    <p class="lead" style="text-align:center">${note}</p>
    ${mine && open ? `<button class="btn gold" id="sm" type="button">${m.room_id ? 'Go to match' : 'Play match'}</button>` : ''}
    ${canWatch(m) ? `<a class="btn gold watchb" href="#/watch/${esc(m.id)}">${ICONS.eye}${m.status === 'playing' ? 'Watch live' : 'Wait in the match room'}</a>` : ''}
    ${host && open ? `<div class="award"><b>Organiser: award this match</b><span class="small muted">Use this if a player can't play. The other player ${isKO(t) ? 'goes through' : 'gets the win'} without a game.</span>
      <div class="row2">${[[m.p1_id, m.p1_name], [m.p2_id, m.p2_name]].map(([pid, nm]) => `<button class="sec" type="button" data-aw="${pid}">${esc(nm)} ${isKO(t) ? 'goes through' : 'wins'}</button>`).join('')}</div></div>` : ''}`);
  const sm = $('#sm', s.el); if (sm) sm.onclick = () => { s.close(); openMatch(m.id, null); };
  s.el.querySelectorAll('[data-aw]').forEach(b => b.onclick = () => confirmTap(b, 'Tap again to confirm', async () => {
    const {error} = await sb.rpc('tournament_award', {p_match: m.id, p_winner: b.dataset.aw});
    if (error) return toast(errMsg(error), 'err');
    s.close(); toast('Match awarded'); tRefresh();
  }));
}

/* ---------- tournament match rooms ---------- */
const matchBack = () => R && R.tour ? '#/t/' + R.tour.code : '#/tournaments';

function drawMatchLobby() {
  const {room, players, match, tour} = R, g = R.game;
  const st = tour ? stageName(tour.rounds, match.round, tour.format) : 'Tournament match';
  const p = s => players.find(x => x.seat === s);
  const opp = players.find(x => x.user_id !== user.id);
  const rd = readySet(room);
  const sideR = s => { const x = p(s), on = !!x && rd.has(x.user_id); return `<span class="rdy${on ? ' on' : ''}">${on ? '✓ Ready' : 'Not ready'}</span>`; };
  const side = s => { const x = p(s); return `<div class="vsp">${av(s, x?.name, x?.user_id)}<b>${esc(x?.name || '?')}${x && x.user_id === user.id ? ' (you)' : ''}</b>${sideR(s)}</div>`; };
  const readyOne = players.find(x => rd.has(x.user_id)), notReady = players.find(x => !rd.has(x.user_id));
  app.innerHTML = `${backLink(matchBack(), 'Tournament')}<div class="center" style="min-height:auto"><section class="card mid mlobby">
    <button class="wct lob" id="wct" type="button" hidden></button>
    <p class="kick">${esc(tour?.name || 'Tournament')} · ${st}</p><h2>${match.replays ? 'Replay' : 'Match day'}</h2>
    <div class="vs big">${side(0)}<span class="vsx">VS</span>${side(1)}</div>
    <p class="lead">${esc(g.rulesSummary(room.rules))}. ${!isKO(tour) ? 'The higher total wins: 3 points for a win, 1 each for a draw.' : `The higher total goes through to ${tour && match.round >= tour.rounds ? 'become champion' : 'the next stage'}.`}</p>
    ${R.watch ? `<div class="waiting"><span>${readyOne ? `${esc(readyOne.name)} is ready. Waiting for ${esc(notReady?.name || '?')}` : `Waiting for ${esc(p(0)?.name || '?')} and ${esc(p(1)?.name || '?')} to press Start`}</span><span class="dots"><i></i><i></i><i></i></span></div>
    <p class="small muted" style="margin:10px 0 0">You're watching. Every roll shows up here as it happens.</p>`
    : readyBtn('st', 'Start match', rd, opp)}
    <div class="actions"><a class="btn soft" href="${matchBack()}">Back to tournament</a></div></section></div>`;
  if ($('#st')) $('#st').onclick = e => rpc('room_start', {p_room: room.id}, e.currentTarget);
}

const readySet = room => new Set((room.state && room.state.ready) || []);
// Both players press Start (or Replay). The game begins when both are ready.
function readyBtn(id, label, rd, opp) {
  const oppName = esc(opp?.name || 'your opponent'), oppReady = !!opp && rd.has(opp.user_id);
  if (rd.has(user.id)) return `<div class="waiting rdyw" id="${id}w"><span>You're ready. Waiting for ${oppName} to press ${label.split(' ')[0]}</span><span class="dots"><i></i><i></i><i></i></span></div>
    <p class="small muted" style="margin:10px 0 0">The game begins on both phones as soon as ${oppName} is ready.</p>`;
  return `<button class="btn gold pulseb" id="${id}" type="button">${label}</button>
    <p class="small muted" style="margin:10px 0 0">${oppReady ? `<b class="rdyn">${oppName} is ready.</b> Press ${label.split(' ')[0]} and the game begins.` : `Both players press ${label.split(' ')[0]}. The game begins when you're both ready.`}</p>`;
}

function drawMatchResults(celebrate) {
  const {room, players, match, tour} = R, g = R.game, me = user.id;
  const ranked = rsRank(players), top = ranked[0]?.score ?? 0;
  const quit = players.find(p => p.forfeit);
  const tie = !quit && match.status !== 'done' && ranked.length > 1 && ranked[1].score === top;
  const ko = isKO(tour), draw = !ko && match.status === 'done' && !match.winner_id;
  const final = ko && tour && match.round >= tour.rounds;
  const iWon = match.status === 'done' && match.winner_id === me, winP = players.find(x => x.user_id === match.winner_id);
  const w = R.watch, loseP = players.find(x => x.user_id !== match.winner_id), wn = esc(winP?.name || match.winner_name || '');
  const mine = players.some(p => p.user_id === me) && !w;
  const title = draw ? 'Draw!' : !ko && match.status === 'done' ? (iWon ? 'Victory!' : mine ? 'Defeat' : `${wn} wins`)
    : tie ? "It's a tie!" : match.status !== 'done' ? 'Deciding…' : iWon ? (final ? 'Champion!' : "You're through!")
    : !mine ? (final ? `${wn} is champion!` : `${wn} goes through`) : final ? 'Runner-up' : 'Knocked out';
  const tone = draw || tie ? 'tie' : match.status !== 'done' || !mine ? 'watch' : iWon ? 'win' : 'lose';
  const sub = draw ? `Both scored ${top}. A point each.` : !ko && match.status === 'done' && !match.walkover ? `${wn} beat ${esc(loseP?.name || '')} ${Math.max(match.p1_score, match.p2_score)} to ${Math.min(match.p1_score, match.p2_score)}. 3 points.`
    : tie ? (w ? `Both scored ${top}. They replay the match to decide who goes through.` : `Both scored ${top}. Replay the match to decide who goes through.`) : match.walkover ? 'The organiser awarded this match.'
    : match.status !== 'done' ? '' : !mine ? `Beat ${esc(loseP?.name || '')} ${Math.max(match.p1_score, match.p2_score)} to ${Math.min(match.p1_score, match.p2_score)}.`
    : iWon ? (final ? `You won ${esc(tour?.name || 'the tournament')}.` : `On to the ${stageName(tour.rounds, match.round + 1, tour.format)}.`) : final ? 'What a final! Good game.' : 'Out of the tournament. Good game!';
  const sub2 = (quit && match.status === 'done' ? (quit.user_id === me ? 'You left the match. ' : `${esc(quit.name)} left the match. `) : '') + sub + (match.status === 'done' && !match.walkover && superOver(players) ? ' Decided in a super over.' : '');
  const key = room.id + ':' + room.round;
  if (celebrate && mine) { R.rwKey = key; R.rw = null; R.rwWait = true; }
  const showRw = mine && PG_OK && R.rwKey === key && (R.rw || R.rwWait);
  app.innerHTML = `${backLink(matchBack(), 'Tournament')}<div class="page rsp">
    ${rsHero({game: g, mode: rsMode({room, tour, match}), place: tour?.name ? '' : room.name, tone, head: title, sub: sub2, end: OUTCOME.of(room.game, ranked, me), enter: celebrate})}
    ${showRw ? rwHtml(R.rw || 'wait') : ''}
    <section class="card rmp">${tie && !w ? readyBtn('rp', 'Replay match', readySet(room), players.find(x => x.user_id !== me)) : `<a class="btn gold" href="${matchBack()}">${ICONS.trophy}<span>Back to tournament</span></a>`}</section>
    <div class="rsacts"><a class="rsa" id="fsc" hidden href="#/history">${RS_IC.card}<span>Scorecard</span></a>${tie && !w ? `<a class="rsa" href="${matchBack()}">${ICONS.trophy}<span>Tournament</span></a>` : ''}</div>
    ${rsStats(ranked, g)}</div>`;
  paintAvatars($('.rsp'));
  (async () => {
    const {data: gr} = await sb.from('game_results').select('id').eq('room_id', room.id).eq('round', room.round).maybeSingle();
    const a = $('#fsc'); if (gr && a) { a.href = '#/game/' + gr.id; a.hidden = false; }
  })();
  if ($('#rp')) $('#rp').onclick = e => rpc('room_start', {p_room: room.id}, e.currentTarget);
  if (celebrate && (iWon || (w && final && match.status === 'done'))) { confetti(); beep('win'); }
  if (celebrate && mine) afterGame();
  if (celebrate && mine && final && match.status === 'done') setTimeout(() => champMoment(tour.code), noMotion() ? 0 : 1400);
}

/* ---------- notification center: the bell and the inbox (0052_notifications.sql) ---------- */
// The bell in the top bar shows how many lines are unread; #/notifications lists them. Read, unread and deleted live in
// the database, so every phone and computer shows the same inbox, and Realtime keeps them in step.
// Swipe a line right to mark it read or unread, left to delete it (with Undo). Opening a screen any way marks its lines read.
const INBOX = {ok: false, n: 0, ch: null, cat: '', items: [], more: false, t: 0, gone: null};
ICONS.bell = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M6 16V11a6 6 0 0 1 12 0v5l1.5 2h-15z"/><path d="M10 20.5a2.2 2.2 0 0 0 4 0"/></svg>';
const NCAT = {
  friends: ['Friends', '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="9" cy="8" r="3.4"/><path d="M2.5 20c.7-3.6 3.3-5.6 6.5-5.6s5.8 2 6.5 5.6"/><path d="M19 8v6M16 11h6"/></svg>'],
  games: ['Games', '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linejoin="round" aria-hidden="true"><rect x="4" y="4" width="16" height="16" rx="4"/><circle cx="9" cy="9" r="1.4" fill="currentColor"/><circle cx="15" cy="15" r="1.4" fill="currentColor"/><circle cx="15" cy="9" r="1.4" fill="currentColor"/><circle cx="9" cy="15" r="1.4" fill="currentColor"/></svg>'],
  rewards: ['Rewards', '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="3.5" y="9" width="17" height="11" rx="2"/><path d="M3.5 13h17M12 9v11M12 9c-2-4-6-4-6-1.5S9 9 12 9zm0 0c2-4 6-4 6-1.5S15 9 12 9z"/></svg>'],
  news: ['News', '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 10v4h3l7 4V6L7 10z"/><path d="M17.5 9a4 4 0 0 1 0 6"/></svg>']
};
const noteBadge = n => n > 99 ? '99+' : String(n);
function noteCount(n) {
  INBOX.n = Math.max(0, n | 0);
  document.querySelectorAll('[data-nbadge]').forEach(b => { b.textContent = noteBadge(INBOX.n); b.hidden = !INBOX.n; });
  const bell = $('#bell');
  if (bell) { bell.hidden = !user || !INBOX.ok; bell.setAttribute('aria-label', INBOX.n ? `Notifications, ${INBOX.n} unread` : 'Notifications'); }
  try { if (navigator.setAppBadge) INBOX.n ? navigator.setAppBadge(INBOX.n) : navigator.clearAppBadge(); } catch (e) {}
}
async function noteStart() {
  if (!sb || !user) return;
  const uid = user.id;
  const {data, error} = await sb.rpc('notif_unread');
  if (!user || user.id !== uid) return;
  if (error) { INBOX.ok = false; noteCount(0); return; }   // 0052 not run yet: no bell
  INBOX.ok = true; noteCount(data);
  if (INBOX.ch && INBOX.ch.uid === uid) return;
  noteStop(true);
  INBOX.ch = sb.channel('notes:' + uid)
    .on('postgres_changes', {event: '*', schema: 'public', table: 'notifications', filter: 'user_id=eq.' + uid}, onNote).subscribe();
  INBOX.ch.uid = uid;
}
function noteStop(keep) {
  try { INBOX.ch && sb.removeChannel(INBOX.ch); } catch (e) {}
  INBOX.ch = null; if (!keep) { INBOX.ok = false; noteCount(0); }
}
// A line came in, or one changed here or on another phone.
function onNote(p) {
  const r = p.new || {};
  if (p.eventType === 'INSERT' || (p.eventType === 'UPDATE' && !r.read_at && !r.hidden_at && Date.now() - parseTs(r.created_at) < 15000)) {
    const bell = $('#bell');
    if (bell && !matchMedia('(prefers-reduced-motion: reduce)').matches) { bell.classList.remove('ring'); void bell.offsetWidth; bell.classList.add('ring'); }
  }
  clearTimeout(INBOX.t);
  INBOX.t = setTimeout(async () => {
    const {data} = await sb.rpc('notif_unread'); if (typeof data === 'number') noteCount(data);
    if (parse().a === 'notifications' && !INBOX.gone && !document.querySelector('.sw.open,.sw.drag')) drawNotes(true);
  }, 400);
}
// Opening a screen marks the lines that point at it as read.
function noteSeen() {
  if (!INBOX.ok || !INBOX.n || !user) return;
  const h = location.hash; if (!h.startsWith('#/') || h === '#/' || h.startsWith('#/notifications')) return;
  sb.rpc('notif_seen_href', {p_href: h.split('?')[0]}).then(() => {}, () => {});
}
const noteAgo = ts => { const t = parseTs(ts), m = Math.round((Date.now() - t) / 6e4);
  return m < 1 ? 'Just now' : m < 60 ? `${m} min ago` : m < 1440 ? `${Math.round(m / 60)} h ago` : m < 2880 ? 'Yesterday' : new Date(t).toLocaleDateString(undefined, {day: 'numeric', month: 'short'}); };
const noteDay = ts => { const d = new Date(parseTs(ts)), now = new Date(), y = new Date(now); y.setDate(now.getDate() - 1);
  return d.toDateString() === now.toDateString() ? 'Today' : d.toDateString() === y.toDateString() ? 'Yesterday' : 'Earlier'; };
function noteRow(x) {
  const c = NCAT[x.cat] || NCAT.news;
  return `<a class="nrow${x.read ? '' : ' unread'}" data-id="${x.id}" href="${esc(x.href || '#/')}">
    <span class="nic n-${esc(x.cat)}">${c[1]}</span>
    <span class="ntx"><b>${esc(x.title)}</b>${x.body ? `<small>${esc(x.body)}</small>` : ''}</span>
    <span class="nmeta"><time datetime="${esc(x.at)}">${noteAgo(x.at)}</time><i class="ndot" aria-label="${x.read ? '' : 'Unread'}"></i></span></a>`;
}
function renderNotes(cat) {
  INBOX.cat = NCAT[cat] ? cat : '';
  const tab = (k, l) => `<button type="button" role="tab" data-c="${k}" aria-selected="${INBOX.cat === k}">${l}<b class="ntc" data-ntc="${k || 'all'}" hidden></b></button>`;
  app.innerHTML = `${backLink()}<div class="thead"><h1 class="sech">Notifications</h1></div>
    <div class="npage">${pushCard()}<div class="ntabs" role="tablist" aria-label="Show">${tab('', 'All')}${Object.entries(NCAT).map(([k, v]) => tab(k, v[0])).join('')}</div>
    <div class="nacts"><button class="link" type="button" id="nra">Mark all read</button><button class="link" type="button" id="ncr">Clear read</button></div>
    <div id="nl" class="nlist">${SK.rows(5)}</div></div>`;
  $('.ntabs').onclick = e => { const b = e.target.closest('[data-c]'); if (!b || b.dataset.c === INBOX.cat) return;
    history.replaceState(history.state, '', '#/notifications' + (b.dataset.c ? '/' + b.dataset.c : '')); LASTHASH = location.hash; ROUTED = (history.state?.n ?? '') + location.hash; renderNotes(b.dataset.c); };
  $('#nra').onclick = async e => { const b = e.currentTarget; busy(b, true);
    const {error} = await sb.rpc('notif_read_all', {p_cat: INBOX.cat || null}); busy(b, false);
    if (error) return toast(errMsg(error), 'err'); INBOX.items.forEach(x => { if (!INBOX.cat || x.cat === INBOX.cat) x.read = true; }); paintNotes(); toast('All marked as read', 'ok'); };
  $('#ncr').onclick = async e => {
    if (!INBOX.items.some(x => x.read)) return toast('Nothing read to clear');
    const ok = await SWIPE.confirm({title: 'Clear read notifications?', text: 'Everything you\'ve read goes from this list on all your devices.', ok: 'Clear read'}); if (!ok) return;
    const {error} = await sb.rpc('notif_clear_read'); if (error) return toast(errMsg(error), 'err');
    INBOX.items = INBOX.items.filter(x => !x.read); paintNotes(); toast('Cleared', 'ok'); };
  $('#nl').addEventListener('click', e => {
    const a = e.target.closest('a.nrow'); if (!a || e.defaultPrevented) return;
    const x = INBOX.items.find(i => String(i.id) === a.dataset.id);
    if (x && !x.read) { x.read = true; sb.rpc('notif_read', {p_ids: [x.id]}).then(() => {}, () => {}); noteCount(INBOX.n - 1); }
  });
  bindPushCard();
  drawNotes();
}
async function drawNotes(soft, older) {
  const el = $('#nl'); if (!el) return;
  const cat = INBOX.cat;
  const {data, error} = await slow(sb.rpc('notif_list', {p_cat: cat || null, p_before: older ? INBOX.items[INBOX.items.length - 1]?.id : null, p_limit: 30}));
  if (cat !== INBOX.cat || !$('#nl')) return;
  if (error) { if (!soft) el.innerHTML = errState(error, () => drawNotes()); return; }
  const got = data.items || [];
  INBOX.items = older ? INBOX.items.concat(got) : got; INBOX.more = got.length === 30;
  const u = data.unread || {}, all = Object.values(u).reduce((a, b) => a + b, 0);
  document.querySelectorAll('[data-ntc]').forEach(b => { const v = b.dataset.ntc === 'all' ? all : (u[b.dataset.ntc] || 0); b.textContent = noteBadge(v); b.hidden = !v; });
  noteCount(all);
  paintNotes();
}
function paintNotes() {
  const el = $('#nl'); if (!el) return;
  if (!INBOX.items.length) { el.innerHTML = `<div class="nempty">${ICONS.bell}<b>You're all caught up</b><small>Friend requests, invites, rewards and news show up here.</small></div>`; return; }
  let day = '', h = '';
  for (const x of INBOX.items) { const d = noteDay(x.at); if (d !== day) { day = d; h += `<h3 class="nday">${d}</h3>`; } h += noteRow(x); }
  if (INBOX.more) h += '<button class="btn soft nmore" type="button" id="nmo">Load more</button>';
  el.innerHTML = h;
  if ($('#nmo')) $('#nmo').onclick = e => { busy(e.currentTarget, true, 'Loading…'); drawNotes(true, true); };
  if (!swOk()) return;
  SWIPE.bind(el, '.nrow', row => {
    const x = INBOX.items.find(i => String(i.id) === row.dataset.id); if (!x) return null;
    return {
      lead: [{label: x.read ? 'Unread' : 'Read', icon: ICONS.bell, tone: 'blue', run: () => noteMark(x, !x.read)}],
      trail: [{label: 'Delete', icon: SWI.trash, tone: 'red', run: () => noteHide(row, x)}]
    };
  });
  swipeHint(el, 'notification');
}
async function noteMark(x, read) {
  const {error} = await sb.rpc('notif_read', {p_ids: [x.id], p_read: read});
  if (error) return toast(errMsg(error), 'err');
  x.read = read; noteCount(INBOX.n + (read ? -1 : 1)); SWIPE.close(true); paintNotes();
}
async function noteHide(row, x) {
  const {error} = await sb.rpc('notif_hide', {p_ids: [x.id]});
  if (error) return toast(errMsg(error), 'err');
  if (!x.read) noteCount(INBOX.n - 1);
  INBOX.gone = x; const i = INBOX.items.indexOf(x);
  dropRow(row, () => { INBOX.items = INBOX.items.filter(y => y !== x); paintNotes(); });
  undoToast('Notification deleted', async () => {
    const {error: e2} = await sb.rpc('notif_hide', {p_ids: [x.id], p_hide: false});
    if (e2) return toast(errMsg(e2), 'err');
    INBOX.items.splice(Math.min(i, INBOX.items.length), 0, x); INBOX.gone = null; paintNotes();
  }, () => { if (INBOX.gone === x) INBOX.gone = null; });
}
// A toast with an Undo button, shown for 5 seconds.
function undoToast(text, undo, done) {
  const el = $('#toast');
  el.className = 'toast t-info'; el.setAttribute('role', 'status');
  el.innerHTML = `<span class="ti" aria-hidden="true">i</span><span class="tt"></span><button class="tundo" type="button">Undo</button>`;
  el.querySelector('.tt').textContent = text;
  void el.offsetWidth; el.classList.add('on');
  let used = false;
  el.querySelector('.tundo').onclick = () => { used = true; el.classList.remove('on'); undo(); };
  clearTimeout(toast.h); toast.h = setTimeout(() => { el.classList.remove('on'); if (!used && done) done(); }, 5000);
}

/* ---------- friends: search, requests, presence and invites ---------- */
let ME = null;            // {uid, channel, online:Set, requests, invites, code}
const SEEN = new Set();   // invites already popped up on the home screen in this visit
const addLink = code => shareUrl('add/' + code, 'add/' + code);
ICONS.friends = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><circle cx="9" cy="8" r="3.4"/><path d="M2.5 20c.7-3.6 3.3-5.6 6.5-5.6s5.8 2 6.5 5.6"/><path d="M19 8v6M16 11h6"/></svg>';
ICONS.globe = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" aria-hidden="true"><circle cx="12" cy="12" r="9"/><path d="M3 12h18M12 3c2.6 2.6 3.8 5.6 3.8 9s-1.2 6.4-3.8 9c-2.6-2.6-3.8-5.6-3.8-9S9.4 5.6 12 3z"/></svg>';
ICONS.lock = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="5" y="10.5" width="14" height="10" rx="2.5"/><path d="M8 10.5V8a4 4 0 0 1 8 0v2.5"/></svg>';
ICONS.doors = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 21V5l7-2v18M11 5h5v16M2 21h20"/><circle cx="8.5" cy="12.5" r=".9" fill="currentColor"/></svg>';
ICONS.search = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round"><circle cx="11" cy="11" r="6.5"/><path d="M16 16l4.5 4.5"/></svg>';
const isOn = id => !!(ME && ME.online.has(id));
const dot = id => `<i class="odot${isOn(id) ? ' on' : ''}" data-on="${esc(id)}" aria-hidden="true"></i>`;
const fav = (id, name, live = true) => `<span class="fav">${av(colorIx(id), name, id)}${live ? dot(id) : ''}</span>`;
function colorIx(id) { let h = 0; for (const c of String(id || '')) h = (h * 31 + c.charCodeAt(0)) >>> 0; return h % COLORS.length; }

function startSocial() {
  if (!sb || !user) return;
  if (ME && ME.uid === user.id) return;
  stopSocial();
  ME = {uid: user.id, online: new Set(), requests: 0, invites: []};
  const me = ME, f = id => `${id}=eq.${user.id}`;
  ME.channel = sb.channel('me:' + user.id)
    .on('postgres_changes', {event: '*', schema: 'public', table: 'friendships', filter: f('addressee_id')}, p => onSocial('req', p))
    .on('postgres_changes', {event: '*', schema: 'public', table: 'friendships', filter: f('requester_id')}, p => onSocial('mine', p))
    .on('postgres_changes', {event: '*', schema: 'public', table: 'game_invites', filter: f('to_id')}, p => onSocial('inv', p))
    .subscribe();
  noteStart();
  try {
    ME.presence = sb.channel('online', {config: {presence: {key: user.id}}})
      .on('presence', {event: 'sync'}, () => { if (ME !== me) return; const st = ME.presence.presenceState(); ME.online = new Set(Object.keys(st)); paintOnline(); liveSync(st); })
      .subscribe(s => { if (s === 'SUBSCRIBED' && ME === me) { ME.live = true; LIVE.key = ''; liveTrack(); } });
  } catch (e) {}
  loadSocial();
}
function stopSocial() {
  if (!ME) return;
  try { ME.channel && sb.removeChannel(ME.channel); ME.presence && sb.removeChannel(ME.presence); } catch (e) {}
  ME = null; noteStop();
}
function paintOnline() { document.querySelectorAll('[data-on]').forEach(el => el.classList.toggle('on', isOn(el.dataset.on))); document.querySelectorAll('[data-onl]').forEach(el => { el.hidden = !isOn(el.dataset.onl); }); }

// Counts for badges, and the invites shown on the home screen.
async function loadSocial() {
  if (!ME) return;
  const me = ME;
  const [fr, inv] = await Promise.all([
    sb.from('friendships').select('id,requester_id,addressee_id,status').eq('addressee_id', user.id).eq('status', 'pending'),
    sb.from('game_invites').select('*').eq('to_id', user.id).order('created_at', {ascending: false}).limit(20)
  ]);
  if (ME !== me) return;
  const fresh = Date.now() - 2 * 864e5, all = (inv.data || []).filter(i => i.kind === 'tournament' || new Date(i.created_at).getTime() > fresh);
  ME.requests = (fr.data || []).length;
  ME.all = all;
  // New invites pop up on the home screen once; after that they're listed on the Tournaments or Rooms page.
  ME.invites = all.filter(i => !i.dismissed_at && !SEEN.has(i.id));
  paintBadges();
  drawInvites();
  if ($('#pinv')) drawPendingInvites();
}
function paintBadges() {
  const n = ME ? ME.requests : 0, all = (ME && ME.all) || [];
  const set = (k, v) => document.querySelectorAll(`[data-badge=${k}]`).forEach(b => { b.textContent = v; b.hidden = !v; });
  set('friends', n); set('tinv', all.filter(i => i.kind === 'tournament').length); set('rinv', all.filter(i => i.kind === 'room').length);
  menuDot();
}
function onSocial(kind, p) {
  const row = p.new || {};
  if (kind === 'req' && p.eventType === 'INSERT') { beep('join'); toast('New friend request'); }
  if (kind === 'mine' && p.eventType === 'UPDATE' && row.status === 'accepted') { beep('join'); toast('Your friend request was accepted'); }
  if (kind === 'inv' && p.eventType === 'INSERT') { beep('turn'); buzz([80, 40, 80]); }
  loadSocial();
  if (parse().a === 'friends') renderFriends(true);
}

function markSeen(id) {
  if (SEEN.has(id)) return; SEEN.add(id);
  sb.rpc('invite_dismiss', {p_id: id}).then(() => {}, () => {});
}

/* ---------- live: players online and open public rooms (presence, and 0032_public_rooms.sql) ---------- */
// Every signed-in phone is on the 'online' presence channel (it also lights the friends' green dots). Each phone's
// presence says which game it's in and what it's doing, so every phone counts players online, in a game and
// searching, for each game, as it happens. Open public rooms (and searches from older copies of the app) come
// from the database, fetched again whenever presence changes: opening, joining, starting a room or making it
// public or invite-only always changes someone's presence too.
const LIVE = {key: '', pres: null, db: null, ok: true, t: 0, at: 0, ot: 0};
const LIVE_PLAY = ['play', 'cpu'];
// What this phone is doing right now.
function liveMeta() {
  if (R && R.room) {
    const r = R.room, g = r.game;
    if (!(R.players || []).some(p => p.user_id === user.id)) return {g, s: 'watch'};
    if (r.status === 'playing') return {g, s: 'play'};
    if (r.status === 'lobby') return r.kind === 'quick' || r.kind === 'ranked' ? {g, s: 'search'} : {g, s: 'lobby', pub: !!r.is_public};
    return {g, s: 'room'};
  }
  const {a, b} = parse();
  if (a === 'cpu' && b === 'play') return {g: CPUSET.game, s: 'cpu'};
  return {s: 'menu'};
}
// Send it when it changes (checked on every screen change and every couple of seconds).
function liveTrack() {
  if (!ME || !ME.live || !ME.presence || !user) return;
  const m = liveMeta(), k = (m.g || '') + '|' + m.s + '|' + (m.pub ? 1 : 0);
  if (k === LIVE.key) return;
  LIVE.key = k;
  try { Promise.resolve(ME.presence.track({at: Date.now(), ...m})).catch(() => { LIVE.key = ''; }); } catch (e) { LIVE.key = ''; }
}
setInterval(liveTrack, 2000);
// Count everyone on the channel. A player on two tabs counts once, by their most recent tab.
function liveSync(st) {
  const blank = () => ({online: 0, play: 0, search: 0}), all = blank(), games = {};
  for (const k in st) {
    const metas = st[k] || []; if (!metas.length) continue;
    const m = metas.reduce((x, y) => ((y.at || 0) > (x.at || 0) ? y : x));
    const add = c => { c.online++; if (LIVE_PLAY.includes(m.s)) c.play++; if (m.s === 'search') c.search++; };
    add(all);
    if (m.g) add(games[m.g] || (games[m.g] = blank()));
  }
  LIVE.pres = {all, games};
  paintLive();
  liveLoad();
  if (parse().a === 'open') { clearTimeout(LIVE.ot); LIVE.ot = setTimeout(loadOpen, 900); }
}
// Open rooms and searches from the database, at most every 4 seconds.
function liveLoad(force) {
  if (!LIVE.ok || !sb || !user) return;
  clearTimeout(LIVE.t);
  const wait = force ? 0 : Math.max(600, 4000 - (Date.now() - LIVE.at));
  LIVE.t = setTimeout(async () => {
    LIVE.at = Date.now();
    const {data, error} = await sb.rpc('live_counts');
    if (error) { if (missing(error)) LIVE.ok = false; return; }
    LIVE.db = {}; for (const r of data || []) LIVE.db[r.game] = {open: r.open_rooms || 0, search: r.searching || 0};
    paintLive();
  }, wait);
}
// Every 15 seconds while a screen shows live numbers, in case nobody's presence changed.
setInterval(() => { if (document.hidden) return; if (document.querySelector('[data-live],[data-lline]')) liveLoad(); if (parse().a === 'open') loadOpen(); }, 15000);
// The numbers for one game, or for all games. Searching takes the larger of presence and the database, so
// players on an older copy of the app still count.
function liveStat(g) {
  const p = LIVE.pres, d = LIVE.db || {}, pc = p ? (g ? p.games[g] : p.all) : null;
  const dbs = k => g ? (d[g]?.[k] || 0) : Object.values(d).reduce((n, x) => n + (x[k] || 0), 0);
  return {ready: !!p, online: pc?.online || 0, play: pc?.play || 0, search: Math.max(pc?.search || 0, dbs('search')), open: dbs('open'), hasOpen: LIVE.ok && !!LIVE.db};
}
const plural = (n, one, many = one + 's') => `${fmtN(n)} ${n === 1 ? one : many}`;
// The line under a game on the Play, Quick match and Vs computer screens.
// One short line: what matters most on that screen, then how many are playing.
function liveLine(g, kind) {
  const s = liveStat(g); if (!s.ready) return '';
  const t = kind === 'quick' && s.search ? `${fmtN(s.search)} searching` : kind === 'room' && s.hasOpen && s.open ? plural(s.open, 'open room') : `${fmtN(s.online)} playing`;
  return `<i class="ldot${s.online || s.search || s.open ? '' : ' off'}"></i>${t}`;
}
function paintLive() {
  document.querySelectorAll('[data-live]').forEach(el => {
    const s = liveStat(el.dataset.lg || null); if (!s.ready) return;
    const n = s[el.dataset.live] || 0;
    el.textContent = fmtN(n) + (el.dataset.lsuf || '');
    const box = el.closest('[data-l0]'); if (box) box.hidden = !n;
  });
  document.querySelectorAll('[data-lline]').forEach(el => { el.innerHTML = liveLine(el.dataset.lline, el.dataset.lk); });
  // A button's subtitle shows its live number when there is one, and its usual words otherwise.
  document.querySelectorAll('[data-lsub]').forEach(el => {
    const s = liveStat(null), n = s.ready ? s[el.dataset.lsub] || 0 : 0;
    el.classList.toggle('lsub', !!n);
    el.innerHTML = n ? `<i class="ldot"></i>${fmtN(n)}${esc(el.dataset.lsuf)}` : esc(el.dataset.lzero);
  });
  document.querySelectorAll('[data-lopen]').forEach(el => { el.hidden = !LIVE.ok; });
  const pop = popularGame(); document.querySelectorAll('[data-pop]').forEach(el => { el.hidden = el.dataset.pop !== pop; });
}

/* ---------- open rooms: public rooms anyone can join (0032_public_rooms.sql) ---------- */
const OPEN = {game: '', rows: null, busy: false};
const OPEN_SHORT = {double_six: 'Double six', snakes: 'Snakes', carrom: 'Carrom', kat: 'Kat'};
function renderOpen(gid) {
  OPEN.game = GAMES[gid] ? gid : '';
  const tabs = [['', 'All'], ...Object.values(GAMES).map(x => [x.id, OPEN_SHORT[x.id] || x.title])];
  app.innerHTML = `${backLink()}<div class="openp">
    <h1 class="sech">Open rooms</h1>
    <div class="oph"><p class="olive" aria-live="polite"><span><i class="ldot"></i><b data-live="online">–</b> online</span><span><b data-live="play">–</b> in games</span></p><a class="tbtn goldb" href="${OPEN.game ? '#/new/' + OPEN.game : '#/play'}">${ICONS.play}New room</a></div>
    <div class="otabs" role="tablist" aria-label="Game">${tabs.map(([k, l]) => `<button type="button" role="tab" data-g="${k}" aria-selected="${OPEN.game === k}">${esc(l)}<b class="ocount" data-live="open"${k ? ` data-lg="${k}"` : ''} data-l0 hidden></b></button>`).join('')}</div>
    <section class="orooms" id="orl"><div class="empty light">Finding open rooms…</div></section>
  </div>`;
  app.querySelector('.otabs').onclick = e => { const b = e.target.closest('[data-g]'); if (b && b.dataset.g !== OPEN.game) { history.replaceState(history.state, '', '#/open' + (b.dataset.g ? '/' + b.dataset.g : '')); LASTHASH = location.hash; renderOpen(b.dataset.g); } };
  $('#orl').onclick = openClick;
  OPEN.rows = null;
  paintLive(); liveLoad(true); loadOpen();
}
async function loadOpen() {
  const el = $('#orl'); if (!el || parse().a !== 'open') return;
  const game = OPEN.game;
  const {data, error} = await slow(sb.rpc('public_rooms', {p_game: game || null, p_limit: 50}));
  if (!$('#orl') || OPEN.game !== game) return;
  if (error) { el.innerHTML = missing(error) ? '<div class="empty light">Open rooms need the latest database update (0032_public_rooms.sql).</div>' : errState(error, loadOpen); return; }
  OPEN.rows = data || [];
  drawOpen();
}
function openRow(r) {
  const g = GAMES[r.game] || {title: r.game, rulesSummary: () => '', art: ''};
  return `<article class="oroom" data-code="${esc(r.code)}">
    <a class="oart" href="#/join/${esc(r.code)}" aria-hidden="true" tabindex="-1">${g.art || ''}</a>
    <a class="oinfo" href="#/join/${esc(r.code)}"><b>${esc(r.name)}</b><small>${esc(g.title)} · ${esc(r.host || 'Host')}</small><small class="orules">${esc(g.rulesSummary(r.rules || g.defaults || {}))}</small></a>
    <div class="oside"><span class="oseats" aria-label="${r.players} of ${r.max_players} players">${ICONS.friends}${r.players}/${r.max_players}</span>
      ${r.stake ? `<span class="ostake">${COIN}${fmtN(r.stake)}</span>` : '<span class="ostake free">Free</span>'}
      ${r.mine ? `<a class="ojoin in" href="#/room/${esc(r.code)}">Open</a>` : `<button class="ojoin" type="button" data-join="${esc(r.code)}">Join</button>`}</div>
  </article>`;
}
function drawOpen() {
  const el = $('#orl'); if (!el || !OPEN.rows) return;
  if (!OPEN.rows.length) {
    const g = GAMES[OPEN.game];
    el.innerHTML = `<div class="card oempty"><div class="radar small" aria-hidden="true"><i></i><i></i></div><h3>No open ${g ? esc(g.title) + ' ' : ''}rooms right now</h3>
      <p class="muted">Make a public room and players will find it here, or get matched with someone straight away.</p>
      <div class="row2"><a class="btn gold" href="#/new/${esc(OPEN.game || SETUP.game || 'double_six')}">Create a public room</a>${g && g.casual ? '' : `<a class="btn soft" href="#/quick">${ICONS.bolt} Quick match</a>`}</div></div>`;
    return;
  }
  el.innerHTML = OPEN.rows.map(openRow).join('');
}
async function openClick(e) {
  const b = e.target.closest('[data-join]'); if (!b || OPEN.busy) return;
  const code = b.dataset.join, r = (OPEN.rows || []).find(x => x.code === code);
  if (r && r.stake && PG && PG.coins < r.stake) return toast(`This table needs ${r.stake} coins. Get a free top-up in your wallet.`, 'err');
  OPEN.busy = true; busy(b, true, 'Joining…');
  const {data, error} = await sb.rpc('room_join', {p_code: code});
  OPEN.busy = false;
  if (error) { if (b.isConnected) busy(b, false); toast(errMsg(error), 'err'); return loadOpen(); }
  go('#/room/' + data);
}
// Who can join a friends' room: anyone (listed under Open rooms) or only people with the link.
const pubChips = (on, id, dis) => `<div class="chips pubc" id="${id}" role="group" aria-label="Who can join">
  <button type="button" data-pub="1" aria-pressed="${!!on}"${dis ? ' disabled' : ''}>${ICONS.globe}Public</button><button type="button" data-pub="0" aria-pressed="${!on}"${dis ? ' disabled' : ''}>${ICONS.lock}Invite only</button></div>`;
const pubNote = on => on ? 'Anyone can find this room under Open rooms and join it.' : 'Only people with the code or link can join.';

/* ---------- rejoin a running game ---------- */
// When the app opens, or comes back after the phone was locked or another app was used, look for a game you're still in.
// Just opened on the home screen: go straight back to it (once per room per visit). Anywhere else: a banner from the top.
const REJOIN = {at: 0, seen: new Map()};
const gaveUp = async id => { const {data} = await sb.from('room_players').select('forfeit').eq('room_id', id).eq('user_id', user.id).maybeSingle(); return !data || !!data.forfeit; };
async function rejoinCheck(launch) {
  if (!sb || !user || document.hidden || Date.now() - REJOIN.at < 8000) return;
  REJOIN.at = Date.now();
  const busyHere = () => document.body.classList.contains('ingame') || ['room', 'watch', 'cpu', 'replay', 'reset', 'save', 'login'].includes(parse().a) || !!$('.overlay');
  if (busyHere()) return;
  const {data, error} = await myRooms(['playing'], 3);
  if (error || !data) return;
  for (const r of data) {
    if (r.match_id) continue;                 // tournament matches have their own card on the home screen
    if (await gaveUp(r.id)) continue;
    if (busyHere() || !user) return;
    let opened = false; try { opened = sessionStorage.getItem('gn_rejoin') === r.id; } catch (e) {}
    if (launch && !opened && parse().a === '') {
      try { sessionStorage.setItem('gn_rejoin', r.id); } catch (e) {}
      toast('Back to your game');
      return go('#/room/' + r.code);
    }
    if (Date.now() - (REJOIN.seen.get(r.id) || 0) < 120000) return;
    REJOIN.seen.set(r.id, Date.now());
    return rejoinBanner(r);
  }
}
function rejoinBanner(r) {
  let box = $('#invt');
  if (!box) { box = document.createElement('div'); box.id = 'invt'; box.className = 'invt'; box.setAttribute('aria-live', 'polite'); document.body.append(box); }
  box.querySelector('.inv.rej')?.remove();
  const c = document.createElement('div');
  c.className = 'inv rej'; c.setAttribute('role', 'alert');
  c.innerHTML = `<span class="rejd" aria-hidden="true">${ICONS.play}</span><span class="it"><small>Your game is still on</small><b>${esc(r.name)}</b></span>
    <button class="go" type="button">Go back</button><button class="x" type="button" aria-label="Dismiss">×</button>`;
  const close = () => { if (!c.isConnected || c.classList.contains('out')) return; clearTimeout(c.h); c.classList.add('out'); setTimeout(() => c.remove(), 260); };
  c.querySelector('.go').onclick = () => { close(); go('#/room/' + r.code); };
  c.querySelector('.x').onclick = close;
  c.h = setTimeout(close, 15000);
  box.prepend(c); beep('turn'); buzz([60, 40, 60]);
}
document.addEventListener('visibilitychange', () => { if (!document.hidden) setTimeout(() => rejoinCheck(false), 700); });
window.addEventListener('online', () => setTimeout(() => rejoinCheck(false), 1500));

// New invites slide down from the top of the screen, on any page, with Join and dismiss.
// Each one shows once; after that it's listed on the Tournaments or Rooms page until it's answered.
const INVT = {on: [], q: []};
function drawInvites() {
  if (!ME) return;
  const here = R && R.code;
  for (const i of ME.invites || []) {
    if (INVT.on.some(x => x.id === i.id) || INVT.q.some(x => x.id === i.id)) continue;
    if (here && i.code === here) { markSeen(i.id); continue; }
    INVT.q.push(i);
  }
  pumpInvites();
}
function pumpInvites() {
  let box = $('#invt');
  if (!box) { box = document.createElement('div'); box.id = 'invt'; box.className = 'invt'; box.setAttribute('aria-live', 'polite'); document.body.append(box); }
  while (INVT.on.length < 2 && INVT.q.length) {
    const i = INVT.q.shift(); INVT.on.push(i); markSeen(i.id);
    const c = document.createElement('div');
    c.className = 'inv'; c.dataset.i = i.id; c.setAttribute('role', 'alert');
    c.innerHTML = `${fav(i.from_id, i.from_name)}<span class="it"><small>${esc(i.from_name)} invited you to ${i.kind === 'tournament' ? 'a tournament' : 'play'}</small><b>${esc(i.title)}</b></span>
      <button class="go" type="button">Join</button><button class="x" type="button" aria-label="Dismiss">×</button>`;
    const close = () => { if (!c.isConnected || c.classList.contains('out')) return; clearTimeout(c.h); c.classList.add('out'); INVT.on = INVT.on.filter(x => x.id !== i.id); setTimeout(() => { c.remove(); pumpInvites(); }, 260); };
    c.querySelector('.go').onclick = () => { close(); go((i.kind === 'tournament' ? '#/t/' : '#/join/') + i.code); };
    c.querySelector('.x').onclick = close;
    // Swipe it up to put it away.
    let y0 = null;
    c.onpointerdown = e => { if (!e.target.closest('button')) y0 = e.clientY; };
    c.onpointermove = e => { if (y0 !== null && e.clientY - y0 < -30) { y0 = null; close(); } };
    c.onpointerup = c.onpointercancel = () => { y0 = null; };
    // It goes away by itself after a while; it stays on the Tournaments or Rooms page.
    const arm = () => { clearTimeout(c.h); c.h = setTimeout(close, 15000); };
    c.onpointerenter = () => clearTimeout(c.h); c.onpointerleave = arm; c.onfocusin = () => clearTimeout(c.h); c.onfocusout = arm;
    arm();
    box.append(c);
  }
}

// Invites waiting for an answer, listed on the Tournaments page (tournaments) and the Rooms page (rooms).
function drawPendingInvites() {
  const el = $('#pinv'); if (!el || !ME) return;
  const kind = el.dataset.kind, list = (ME.all || []).filter(i => i.kind === kind);
  el.hidden = !list.length;
  el.innerHTML = `<h3>Invitations <span class="muted cnt">${list.length}</span></h3><ul class="plist2">${list.map(i => `<li class="prow two" data-i="${esc(i.id)}">${fav(i.from_id, i.from_name)}<span class="pn"><b>${esc(i.title)}</b><small>${esc(i.from_name)} invited you</small></span>
    <span class="pa"><a class="fbtn ok" href="${kind === 'tournament' ? '#/t/' : '#/join/'}${esc(i.code)}">${kind === 'tournament' ? 'See and join' : 'Join'}</a><button class="fbtn ghost" type="button" data-dec="${esc(i.id)}">Decline</button></span></li>`).join('')}</ul>`;
  el.onclick = async e => {
    const b = e.target.closest('[data-dec]'); if (!b) return;
    const id = b.dataset.dec; b.closest('li')?.remove();
    ME.all = (ME.all || []).filter(i => i.id !== id); paintBadges();
    if (!el.querySelector('li')) el.hidden = true; else el.querySelector('.cnt').textContent = el.querySelectorAll('li').length;
    const {error} = await sb.rpc('invite_decline', {p_id: id});
    // Before the 0007 database update there is no decline yet; the old dismiss removes it instead.
    if (error && error.code === 'PGRST202') sb.rpc('invite_dismiss', {p_id: id}).then(() => {}, () => {});
  };
}

// One row for a player, with the right button for where you stand with them.
function personRow(p, opts = {}) {
  const rel = p.relation, sub = [];
  if (opts.sub) sub.push(opts.sub);
  else {
    if (rel === 'friend') sub.push(`<span data-onl="${esc(p.user_id)}" ${isOn(p.user_id) ? '' : 'hidden'} class="onl">Online now · </span>`);
    if (p.games_together) sub.push(`${p.games_together} game${p.games_together === 1 ? '' : 's'} together`);
    else if (rel !== 'friend') sub.push('No games together yet');
    else sub.push('Friends');
  }
  const btn = rel === 'friend' ? `<button class="fbtn gold" type="button" data-act="invite">Invite</button><button class="fbtn more" type="button" data-act="more" aria-label="More for ${esc(p.name)}">⋯</button>`
    : rel === 'sent' ? `<button class="fbtn ghost" type="button" data-act="cancel">Requested</button>`
    : rel === 'received' ? `<button class="fbtn ok" type="button" data-act="accept">Accept</button>${p.friendship_id ? `<button class="fbtn ghost" type="button" data-act="decline">Decline</button>` : ''}`
    : `<button class="fbtn add" type="button" data-act="add">${ICONS.friends}<span>Add</span></button>`;
  return `<li class="prow${rel === 'received' && p.friendship_id ? ' two' : ''}"${profAttr(p.user_id, false)} data-u="${esc(p.user_id)}" data-n="${esc(p.name)}"${p.friendship_id ? ` data-f="${esc(p.friendship_id)}"` : ''}>${fav(p.user_id, p.name, rel === 'friend')}<span class="pn"><b>${esc(p.name)}</b><small>${sub.join('')}</small></span><span class="pa">${btn}</span></li>`;
}

async function renderFriends(soft) {
  if (!soft || !$('#fpage')) {
    app.innerHTML = `${backLink()}<div class="thead"><h1 class="sech">Friends</h1></div>
      <div class="fgrid" id="fpage"><div class="fcol">
        <section class="card"><form class="sbox" id="fs" role="search">${ICONS.search}<input class="in" id="fq" type="search" placeholder="Name or friend code" autocomplete="off" enterkeyhint="search" aria-label="Search players"></form><ul class="plist2" id="fres"></ul></section>
        <section class="card livenow" id="flive" hidden><div class="lhead"><span class="ldot"></span><h3>Live now</h3><span class="muted small">Your friends' games</span></div><ul class="lives"></ul></section>
        <section class="card" id="freq" hidden><h3>Friend requests</h3><ul class="plist2"></ul></section>
        <section class="card" id="ffr"><h3>Your friends <span class="muted cnt" id="fcnt"></span></h3><ul class="plist2">${SK.li(4)}</ul></section>
      </div><div class="fcol">
        <section class="card mycode"><h3>Your friend code</h3><p class="muted small" style="margin:0">Friends can type it in search, or open your link.</p><div class="codebig" id="fcode">······</div>
          <div class="invite"><button class="sec" id="fcp" type="button">Copy link</button>${navigator.share ? '<button class="sec" id="fsh" type="button">Share</button>' : ''}<a class="wa" id="fwa" href="#" target="_blank" rel="noopener">${waIcon}WhatsApp</a></div></section>
        <a class="rfpromo" href="#/invite"><span aria-hidden="true">💌</span><span><b>Invite friends, get rewards</b></span>${ICONS.chev}</a>
        <section class="card" id="fsug" hidden><h3>People you've played with</h3><ul class="plist2"></ul></section>
        <section class="card" id="fsent" hidden><h3>Requests you sent</h3><ul class="plist2"></ul></section>
      </div></div>`;
    bindFriends();
    sb.rpc('my_profile').then(({data}) => { if (!data || !$('#fcode')) return; $('#fcode').textContent = data.friend_code; const l = addLink(data.friend_code);
      $('#fcp').onclick = () => copy(l); if ($('#fsh')) $('#fsh').onclick = () => navigator.share({title: 'Add me on Game Night', url: l}).catch(() => {});
      $('#fwa').href = 'https://wa.me/?text=' + encodeURIComponent(`Add me as a friend on Game Night: ${l}`); });
  }
  paintFriendsLive();
  const [{data: list, error}, {data: sug}] = await Promise.all([sb.rpc('friends_list'), sb.rpc('friend_suggestions')]);
  if (parse().a !== 'friends' || !$('#fpage')) return;
  if (error) { $('#ffr ul').innerHTML = errState(error, null, 'li'); return; }
  const fr = list.filter(x => x.relation === 'friend').sort((a, b) => isOn(b.user_id) - isOn(a.user_id) || a.name.localeCompare(b.name));
  const rq = list.filter(x => x.relation === 'received'), sent = list.filter(x => x.relation === 'sent');
  $('#fcnt').textContent = fr.length || '';
  $('#ffr ul').innerHTML = fr.length ? fr.map(p => personRow(p, liveOf(p.user_id) ? {sub: 'Playing now'} : undefined)).join('') : `<li class="empty">No friends yet. Search for players above, or share your friend code.</li>`;
  $('#freq').hidden = !rq.length; $('#freq ul').innerHTML = rq.map(p => personRow(p, {sub: 'Wants to be your friend'})).join('');
  $('#fsent').hidden = !sent.length; $('#fsent ul').innerHTML = sent.map(p => personRow(p, {sub: 'Waiting for an answer'})).join('');
  $('#fsug').hidden = !(sug && sug.length); $('#fsug ul').innerHTML = (sug || []).map(p => personRow(p)).join('');
  if (ME) { ME.requests = rq.length; paintBadges(); }
}

function bindFriends() {
  let t = null, last = '';
  const search = async () => {
    const q = $('#fq').value.trim(), el = $('#fres'); if (!el) return;
    if (q.length < 2) { el.innerHTML = q ? '<li class="hint">Type at least 2 letters</li>' : ''; last = ''; return; }
    if (q === last) return; last = q;
    el.innerHTML = '<li class="hint">Searching…</li>';
    const {data, error} = await sb.rpc('player_search', {p_q: q});
    if (!$('#fres') || $('#fq').value.trim() !== q) return;
    if (error) { el.innerHTML = errState(error, null, 'li'); return; }
    el.innerHTML = data.length ? data.map(p => personRow(p)).join('') : `<li class="hint">No players called "${esc(q)}". Check the spelling, or ask them for their friend code.</li>`;
  };
  $('#fq').oninput = () => { clearTimeout(t); t = setTimeout(search, 280); };
  $('#fs').onsubmit = e => { e.preventDefault(); clearTimeout(t); last = ''; search(); };
  $('#fpage').onclick = async e => {
    const b = e.target.closest('[data-act]'); if (!b) return;
    const row = b.closest('.prow'), uid = row.dataset.u, name = row.dataset.n, act = b.dataset.act;
    if (act === 'invite') return inviteSheet({user_id: uid, name});
    if (act === 'more') return friendMore(uid, name);
    if (act === 'cancel') return confirmTap(b, 'Cancel request?', async () => { const {error} = await sb.rpc('friend_remove', {p_user: uid}); if (error) return toast(errMsg(error), 'err'); toast('Request cancelled'); renderFriends(true); refreshSearchRow(uid, 'none'); });
    busy(b, true, '…');
    if (act === 'decline') { const {error} = await sb.rpc('friend_respond', {p_id: row.dataset.f, p_accept: false}); if (error) { busy(b, false); return toast(errMsg(error), 'err'); } toast('Request declined'); return renderFriends(true); }
    const {data, error} = await sb.rpc('friend_request', {p_user: uid});
    if (error) { busy(b, false); return toast(errMsg(error), 'err'); }
    beep('join');
    toast(data === 'friend' ? `You and ${name} are friends now` : `Friend request sent to ${name}`);
    refreshSearchRow(uid, data); renderFriends(true);
  };
}
function refreshSearchRow(uid, rel) {
  const r = $(`#fres .prow[data-u="${CSS.escape(uid)}"]`); if (!r) return;
  r.outerHTML = personRow({user_id: uid, name: r.dataset.n, relation: rel});
}
function friendMore(uid, name) {
  const g = liveOf(uid);
  const s = sheet(`<div class="fhead">${fav(uid, name)}<div><h2>${esc(name)}</h2><p class="muted" style="margin:0">${g ? 'Playing now' : isOn(uid) ? 'Online now' : 'Your friend'}</p></div></div>
    <div class="actions">${g ? `<a class="btn gold" href="#/room/${esc(g.code)}">${ICONS.eye}Watch live</a>` : ''}<button class="btn ${g ? 'soft' : 'gold'}" id="fi" type="button">Invite to a game</button><a class="btn soft" href="#/u/${esc(uid)}">View profile</a><button class="danger" id="fr" type="button">Remove friend</button></div>`);
  $('#fi', s.el).onclick = () => { s.close(); inviteSheet({user_id: uid, name}); };
  $('#fr', s.el).onclick = e => confirmTap(e.currentTarget, `Tap again to remove ${name}`, async () => { const {error} = await sb.rpc('friend_remove', {p_user: uid}); if (error) return toast(errMsg(error), 'err'); s.close(); toast('Friend removed'); renderFriends(true); });
}

// Invite one friend: pick one of your open rooms or tournaments, or start a new room.
async function inviteSheet(fr) {
  const s = sheet(`<div class="fhead">${fav(fr.user_id, fr.name)}<div><h2>Invite ${esc(fr.name)}</h2><p class="muted" style="margin:0">They get it on their home screen${isOn(fr.user_id) ? ' right away' : ''}.</p></div></div><ul class="plist2" id="ivl"><li class="hint">Loading your games…</li></ul>
    <div class="actions"><a class="btn gold" href="#/play">Create a new room</a><a class="btn soft" href="#/tnew">New tournament</a></div>`);
  const [{data: rooms}, {data: tours}] = await Promise.all([
    myRooms(['lobby', 'finished'], 10),
    sb.from('tournaments').select('id,code,name,status').eq('status', 'registration').order('updated_at', {ascending: false}).limit(10)
  ]);
  const items = [...(rooms || []).filter(r => !r.match_id).map(r => ({code: r.code, name: r.name, sub: `Room · ${r.room_players?.[0]?.count ?? 1} in ${r.status === 'lobby' ? 'the lobby' : 'the room'}`, icon: ICONS.play})),
    ...(tours || []).map(t => ({code: t.code, name: t.name, sub: 'Tournament · sign-up open', icon: ICONS.cup}))];
  const el = $('#ivl', s.el); if (!el) return;
  el.innerHTML = items.length ? items.map(i => `<li class="prow"><span class="gi">${i.icon}</span><span class="pn"><b>${esc(i.name)}</b><small>${esc(i.sub)}</small></span><span class="pa"><button class="fbtn gold" type="button" data-code="${esc(i.code)}">Invite</button></span></li>`).join('')
    : '<li class="hint">You have no open rooms or tournaments. Create one, then invite from its lobby.</li>';
  el.onclick = async e => {
    const b = e.target.closest('[data-code]'); if (!b || b.disabled) return;
    busy(b, true, '…');
    const {error} = await sb.rpc('invite_friend', {p_to: fr.user_id, p_code: b.dataset.code});
    if (error) { busy(b, false); return toast(errMsg(error), 'err'); }
    b.textContent = 'Invited ✓'; b.disabled = true; b.className = 'fbtn ghost'; beep('join');
  };
}

// From a lobby: invite any of your friends into this room or tournament.
async function inviteFriendsSheet(code, title, memberIds) {
  const s = sheet(`<h2>Invite friends</h2><p class="lead">To ${esc(title)}. They get the invite on their home screen.</p><ul class="plist2" id="ivf"><li class="hint">Loading your friends…</li></ul>
    <div class="actions"><a class="btn soft" href="#/friends">Find more friends</a></div>`);
  const {data, error} = await sb.rpc('friends_list');
  const el = $('#ivf', s.el); if (!el) return;
  if (error) { el.innerHTML = errState(error, null, 'li'); return; }
  const fr = data.filter(x => x.relation === 'friend').sort((a, b) => isOn(b.user_id) - isOn(a.user_id) || a.name.localeCompare(b.name));
  el.innerHTML = fr.length ? fr.map(p => { const inIt = memberIds.includes(p.user_id); return `<li class="prow">${fav(p.user_id, p.name)}<span class="pn"><b>${esc(p.name)}</b><small>${isOn(p.user_id) ? 'Online now' : p.games_together ? `${p.games_together} games together` : 'Friend'}</small></span><span class="pa">${inIt ? '<button class="fbtn ghost" type="button" disabled>Joined</button>' : `<button class="fbtn gold" type="button" data-to="${esc(p.user_id)}">Invite</button>`}</span></li>`; }).join('')
    : '<li class="hint">No friends yet. Add players from the Friends screen, or send the invite link instead.</li>';
  el.onclick = async e => {
    const b = e.target.closest('[data-to]'); if (!b || b.disabled) return;
    busy(b, true, '…');
    const {error: e2} = await sb.rpc('invite_friend', {p_to: b.dataset.to, p_code: code});
    if (e2) { busy(b, false); return toast(errMsg(e2), 'err'); }
    b.textContent = 'Invited ✓'; b.disabled = true; b.className = 'fbtn ghost'; beep('join');
  };
}

// A shared "add me" link.
async function renderAdd(code) {
  app.innerHTML = `<div class="loading" role="status"><div class="dload" aria-hidden="true"><i></i><i></i></div><p>Finding player…</p></div>`;
  const {data: p, error} = await sb.rpc('friend_code_preview', {p_code: code});
  if (parse().a !== 'add') return;
  if (error || !p) { app.innerHTML = `${backLink('#/friends', 'Friends')}<div class="center"><div class="card narrow"><h2>Player not found</h2><p class="lead">No player has the friend code <b>${esc(code)}</b>.</p><a class="btn gold" href="#/friends">Search for friends</a></div></div>`; return; }
  const btn = p.relation === 'me' ? `<p class="lead">This is your own friend code. Share the link so friends can add you.</p><a class="btn gold" href="#/friends">Go to Friends</a>`
    : p.relation === 'friend' ? `<div class="waiting">You're already friends</div><div class="actions"><button class="btn gold" id="ai" type="button">Invite to a game</button></div>`
    : p.relation === 'sent' ? `<div class="waiting">Request sent. Waiting for ${esc(p.name)}.</div>`
    : `<button class="btn gold" id="aa" type="button">${p.relation === 'received' ? 'Accept friend request' : 'Add friend'}</button>`;
  app.innerHTML = `${backLink('#/friends', 'Friends')}<div class="center" style="min-height:auto"><div class="card narrow addc"><div class="bigav">${fav(p.user_id, p.name, p.relation === 'friend')}</div><h2>${esc(p.name)}</h2>
    <p class="muted" style="margin:0 0 16px">${p.games_together ? `${p.games_together} games together` : 'Game Night player'}</p><div id="ax"></div>${btn}</div></div>`;
  if ($('#ai')) $('#ai').onclick = () => inviteSheet({user_id: p.user_id, name: p.name});
  if ($('#aa')) $('#aa').onclick = async e => {
    busy(e.currentTarget, true, 'Sending…');
    const {data, error: e2} = await sb.rpc('friend_request', {p_user: p.user_id});
    if (e2) { busy(e.currentTarget, false); $('#ax').innerHTML = `<div class="err">${esc(errMsg(e2))}</div>`; return; }
    beep('join'); toast(data === 'friend' ? `You and ${p.name} are friends now` : `Friend request sent to ${p.name}`); go('#/friends', 'replace');
  };
}

/* ---------- global controls ---------- */
$('#thm').onclick = () => { THEME.toggle(); beep('tap'); };
THEME.paint();
$('#snd').onclick = () => { sound = !sound; $('#snd').setAttribute('aria-pressed', sound); $('#sw').style.display = sound ? '' : 'none'; try { localStorage.setItem('gn_sound', sound ? '1' : '0'); } catch (e) {} toast(sound ? 'Sound on' : 'Sound off'); };
try { if (localStorage.getItem('gn_sound') === '0') { sound = false; $('#snd').setAttribute('aria-pressed', 'false'); $('#sw').style.display = 'none'; } } catch (e) {}
document.addEventListener('keydown', e => {
  if (!R || R.mode !== 'playing' || !R.mounted || ['INPUT', 'TEXTAREA', 'BUTTON', 'A', 'SELECT'].includes(e.target.tagName)) return;
  if (e.key === ' ' || e.key === 'Enter') { const c = ctx(); if (R.game.canAct(c)) { e.preventDefault(); R.game.keyAction(c); } }
});
document.addEventListener('visibilitychange', () => { if (document.hidden) return; if (R) refresh(); if (T) tRefresh(); });

/* ---------- start ---------- */
/* ---------- wallet, gems, daily reward, challenges, the locker, inventory and Lucky dice ---------- */
// Everything here comes from the server (0013_rewards.sql and 0019_economy.sql). Before those updates, these parts stay hidden.
// Coins and gems are play money: they're earned by playing, never bought, and can't be cashed out.
let PG = null, PG_OK = true;
const COIN = '<svg class="coin" viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="10" fill="#ffc94d" stroke="#b8862a" stroke-width="2"/><circle cx="12" cy="12" r="6.2" fill="none" stroke="#e0a92c" stroke-width="1.6"/><path d="M12 8.2v7.6M9.8 10.2h4.4" stroke="#8a5a12" stroke-width="1.8" stroke-linecap="round"/></svg>';
const GEM = '<svg class="gem" viewBox="0 0 24 24" aria-hidden="true"><path d="M7 3h10l4 6-9 12L3 9z" fill="#6fe3ff" stroke="#155f7d" stroke-width="1.7" stroke-linejoin="round"/><path d="M3 9h18M9 3l3 6 3-6M12 9v12" stroke="#155f7d" stroke-width="1.1" fill="none" opacity=".75"/><path d="M8 5l-2 3" stroke="#fff" stroke-width="1.4" stroke-linecap="round" opacity=".8"/></svg>';
const CH = {
  play3: ['🎲', 'Play 3 games'], win2: ['🏅', 'Win 2 games'], dsix2: ['🎯', 'Hit 2 double sixes'],
  lastroll: ['😮', 'Win a chase on your last roll'], chain1: ['⚡', 'Roll a double six and keep the chain'],
  score20: ['🎰', 'Score 20 or more in one roll'], ladders3: ['🪜', 'Climb 3 ladders in Snakes and ladders'], snakewin: ['🐍', 'Win a game of Snakes and ladders']
};
const DAILY = [20, 25, 30, 35, 40, 50, 150];
// Each look: [id, name, coins, free at level, how to earn it, gems].
const SHOP = {
  dice: [['classic', 'Classic'], ['ruby', 'Ruby', 150], ['ocean', 'Ocean', 150], ['emerald', 'Emerald', 150], ['marble', 'Marble', 200], ['ice', 'Ice', 250], ['midnight', 'Midnight', 250],
    ['candy', 'Candy', 250], ['neon', 'Neon', 300], ['wood', 'Oak', 350], ['gold', 'Gold', 600, 10], ['galaxy', 'Galaxy', null, null, null, 40], ['lava', 'Lava', null, null, null, 60]],
  theme: [['classic', 'Red felt'], ['emerald', 'Green felt', 100], ['ocean', 'Blue felt', 100], ['midnight', 'Midnight', 200], ['sunset', 'Sunset', 200], ['royal', 'Royal purple', 250],
    ['sakura', 'Sakura', 250], ['desert', 'Desert', 250], ['arctic', 'Arctic', 300], ['wood', 'Wooden table', 300, 5], ['galaxy', 'Galaxy', null, null, null, 40], ['arcade', 'Arcade', null, null, null, 60]],
  frame: [['none', 'No frame'], ['silver', 'Silver', 150, 3], ['ice', 'Ice', 250], ['neon', 'Neon', 300], ['gold', 'Gold', 500, 10], ['rainbow', 'Rainbow', null, null, null, 50],
    ['fire', 'Fire', null, null, 'Win 10 games'], ['loyal', 'Loyal', null, null, 'Claim the daily reward 7 days in a row'], ['champion', 'Champion', null, null, 'Win a tournament']],
  title: [['none', 'No title'], ['rookie', 'Rookie'], ['regular', 'Regular', null, null, 'Play 25 games'], ['veteran', 'Veteran', null, null, 'Play 100 games'], ['winner', 'Winner', null, null, 'Win 10 games'],
    ['royalty', 'Dice royalty', null, null, 'Win 50 games'], ['loyal', 'Loyal', null, null, 'Claim the daily reward 7 days in a row'], ['finalist', 'Finalist', null, null, 'Reach a tournament final'],
    ['champion', 'Champion', null, null, 'Win a tournament. After 3 titles it reads "3x Champion"'], ['collector', 'Collector', null, null, 'Own 12 looks you bought'], ['roller', 'High roller', 400],
    ['legend', 'Legend', null, null, null, 80]],
  sound: [['classic', 'Settings pack'], ['arcade', 'Arcade', 150], ['chimes', 'Chimes', 200]],
  stickers: [['party', 'Party pack', 200], ['royal', 'Royal pack', null, null, null, 25]]
};
const SOUND_NOTE = {classic: 'Uses Classic, Stadium or Quiet from Settings', arcade: '8-bit beeps', chimes: 'Soft bells'};
const PACKS = {party: ['party', 'clutch', 'gl', 'oops'], royal: ['crown', 'bow', 'boss', 'gem']};
// Items you use up: [icon, name, what it does, coins, gems].
const ITEMS = {
  boost: ['🚀', 'Coin boost', 'Your next 3 games with friends pay double coins.', 150, 8],
  reroll: ['🔄', 'Challenge swap', 'Swaps a daily challenge after your free swap. Used for you when you swap.', 100, 5],
  freeze: ['🧊', 'Streak freeze', 'Keeps your daily streak when you miss a day. Used for you, up to 3 days in a row.', null, 10],
  dice_reroll: ['🎲', 'Dice re-roll', 'Throw away your last roll in Double six and roll again. Used before gems.', null, 5],
  box_lucky: ['🎁', 'Lucky box', 'Coins, gems, an item or, now and then, a new look.', null, null],
  box_gold: ['🎁', 'Golden box', 'Bigger coin and gem prizes, 3 re-rolls or a new look.', null, null],
  box_diamond: ['🎁', 'Diamond box', 'The biggest prizes, with the best chance of a rare look.', null, null]
};
const SHOP_TABS = [['dice', 'Dice'], ['theme', 'Boards'], ['frame', 'Frames'], ['title', 'Titles'], ['sound', 'Sounds'], ['stickers', 'Stickers'], ['items', 'Items']];
// One small picture for each kind of thing in the locker, used on tabs, headings and buttons.
const SV = d => `<svg class="ki" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${d}</svg>`;
const KICON = {
  dice: SV('<rect x="3.5" y="3.5" width="17" height="17" rx="4"/><circle cx="8.5" cy="8.5" r="1.2" fill="currentColor"/><circle cx="15.5" cy="15.5" r="1.2" fill="currentColor"/><circle cx="12" cy="12" r="1.2" fill="currentColor"/>'),
  theme: SV('<rect x="3.5" y="3.5" width="17" height="17" rx="2.5"/><path d="M3.5 9.2h17M3.5 14.8h17M9.2 3.5v17M14.8 3.5v17"/>'),
  frame: SV('<circle cx="12" cy="12" r="8.5"/><circle cx="12" cy="10" r="3"/><path d="M6.6 18.2a6.5 6.5 0 0 1 10.8 0"/>'),
  title: SV('<path d="M3.5 12.5V5a1.5 1.5 0 0 1 1.5-1.5h7.5l8 8a1.5 1.5 0 0 1 0 2.1l-6.4 6.4a1.5 1.5 0 0 1-2.1 0z"/><circle cx="8" cy="8" r="1.4" fill="currentColor"/>'),
  sound: SV('<path d="M4 9h4l5-4v14l-5-4H4z"/><path d="M17 9a4 4 0 0 1 0 6"/>'),
  stickers: SV('<path d="M20.5 12A8.5 8.5 0 1 1 12 3.5h3.5l5 5z"/><path d="M15.5 3.5v5h5"/><path d="M8.5 13.5a4 4 0 0 0 7 0"/><circle cx="9" cy="10" r=".9" fill="currentColor"/>'),
  items: SV('<path d="M6 8h12l-1.2 11.5a1.5 1.5 0 0 1-1.5 1.5H8.7a1.5 1.5 0 0 1-1.5-1.5z"/><path d="M9 8V6.5a3 3 0 0 1 6 0V8"/>'),
  plus: SV('<path d="M12 5v14M5 12h14"/>')
};
// A small picture for each line of the wallet's history.
const WHY_ICON = {game: '🎲', game_boost: '🚀', challenge: '✅', all_challenges: '🏅', daily: '🎁', buy: '🛍️', item: '🧰', swap: '🔄', stake: '🪙', pot: '💰',
  refund: '↩️', fee: '🎟️', prize: '🏆', champion: '👑', season: '🏆', level: '⭐', topup: '➕', exchange: '💎', lucky: '🍀', other: '⚙️',
  stash: '🧰', activity: '🎯', shop: '🛒', gift: '🎁', reroll: '🎲', referral: '💌', invited: '🎉', box: '🎁', admin: '🎁', calendar: '📅'};
const KIND_NAME = {dice: 'Dice', theme: 'Boards', frame: 'Frames', title: 'Titles', sound: 'Sounds', stickers: 'Sticker packs'};
const owns = (k, id) => !!PG && (PG.unlocked || []).includes(k + ':' + id);
const skinFor = uid => uid === user?.id ? (PG?.equipped?.dice || 'classic') : (COS.get(uid)?.dice || 'classic');
const itemOf = (k, id) => (SHOP[k] || []).find(x => x[0] === id);
// Big balances stay short so they fit: 9,999 as it is, then 10.2K, 106K, 1.2M, 12.3M, 1.2B. Rounded down, never up,
// so it never looks like more than you have. The exact number is in the tooltip.
const fmtShort = v => {
  const n = Math.trunc(Number(v) || 0), a = Math.abs(n);
  if (a < 10000) return n.toLocaleString('en-US');
  const [d, u] = a >= 1e12 ? [1e12, 'T'] : a >= 1e9 ? [1e9, 'B'] : a >= 1e6 ? [1e6, 'M'] : [1e3, 'K'];
  const x = a / d, t = x >= 100 ? Math.floor(x) : Math.floor(x * 10) / 10;
  return (n < 0 ? '-' : '') + t + u;
};
const amtTitle = (n, what) => `${(Math.trunc(Number(n) || 0)).toLocaleString('en-US')} ${what}`;
const coinsHtml = n => `<span class="coins" title="${amtTitle(n, 'coins')}">${COIN}<b>${fmtShort(n)}</b></span>`;
const gemsHtml = n => `<span class="coins gems" title="${amtTitle(n, 'gems')}">${GEM}<b>${fmtShort(n)}</b></span>`;
const priceHtml = (c, g) => c ? `${COIN}${c}` : `${GEM}${g}`;

// Prices and rewards come from the server, so the admin panel can change them without an app update.
// The numbers in SHOP, ITEMS and DAILY above are only the fallback for a database without 0044.
const REW = {gameCoins: 10, winCoins: 15, allGems: 5, day7Gems: 10};
let PRICES_AT = 0;
async function loadPrices() {
  if (!sb || Date.now() - PRICES_AT < 300000) return;
  PRICES_AT = Date.now();
  const {data, error} = await sb.rpc('game_prices').then(r => r, () => ({error: true}));
  if (error || !data) return;
  for (const l of data.looks || []) {
    const x = itemOf(l.kind, l.id); if (!x) continue;
    x[2] = l.price || null; x[3] = l.lvl || null; x[5] = l.gems || null; x[6] = !!l.off;
  }
  for (const [id, v] of Object.entries(data.items || {})) if (ITEMS[id]) { ITEMS[id][3] = v.coins || null; ITEMS[id][4] = v.gems || null; }
  if (Array.isArray(data.daily) && data.daily.length === 7) DAILY.splice(0, 7, ...data.daily);
  for (const [k, v] of [['gameCoins', data.gameCoins], ['winCoins', data.winCoins], ['allGems', data.allChallengesGems], ['day7Gems', data.day7Gems]]) if (Number.isFinite(v)) REW[k] = v;
}
async function loadProgress() {
  if (!PG_OK || !sb || !user) return null;
  const [{data, error}] = await Promise.all([sb.rpc('my_progress'), loadPrices(), loadCal()]);
  if (error) { if (error.code === 'PGRST202' || /my_progress/.test(error.message || '')) PG_OK = false; return null; }
  PG = data; applyLooks(); if (isGuest()) guestLevel(data.level); return data;
}
// Your board, your dice, your frame and title, and the balance in the top bar, everywhere on this phone.
function applyLooks() {
  if (!PG) return;
  const e = PG.equipped || {}, d = document.documentElement;
  d.dataset.board = e.theme || 'classic';
  PREF.set('board', d.dataset.board); THEME.paint();
  d.dataset.dice = e.dice || 'classic';
  const c = COS.get(user.id) || {};
  COS.set(user.id, {...c, frame: e.frame, title: e.title, dice: e.dice, champs: c.champs || 0});
  paintWallet(); paintAvatars();
}
// Level and XP on the profile chip at the top of home.
function paintLvl(L = PG) {
  const l = $('#lvl'), x = $('#xpb'); if (!l || !L) return;
  l.textContent = 'Lv ' + L.level; x.style.width = (L.into || 0) + '%';
}
function paintWallet() {
  paintLvl();
  const gw = $('#gwal'); if (gw) gw.innerHTML = walChips();
  const w = $('#wal'); if (!w) return;
  w.hidden = !PG || !user;
  if (!PG) return;
  w.innerHTML = `${coinsHtml(PG.coins)}${PG.gems != null ? gemsHtml(PG.gems) : ''}`;
  w.setAttribute('aria-label', `Wallet: ${amtTitle(PG.coins, 'coins')}${PG.gems != null ? `, ${amtTitle(PG.gems, 'gems')}` : ''}`);
}
// Players' looks, fresh from the server (when someone joins a room, before a replay).
async function loadCos(ids) {
  const real = [...new Set(ids)].filter(i => i && i !== user?.id && !window.CPU?.isBot(i));
  if (!real.length || !COS_OK) return;
  const {data, error} = await sb.rpc('profile_cosmetics', {p_ids: real});
  if (error) return;
  real.forEach(i => COS.set(i, null)); (data || []).forEach(r => COS.set(r.user_id, r));
  paintAvatars();
}

// After a game: what it paid, challenges finished, gems and any new level. Shown on the results screen when it's
// open (the Rewards card), as toasts otherwise.
async function afterGame() {
  const key = rwKey();
  if (R) { R.rwKey = key; R.rw = null; R.rwWait = true; rwPaint(); }
  const before = PG; const now = await loadProgress();
  const mine = () => R && R.rwKey === key && key === rwKey();
  if (!before || !now) { if (mine()) { R.rwWait = false; R.rw = {tiles: [], lines: []}; rwPaint(); } return; }
  // On a coin table the pot can land (and the balance be read again) before this runs: count from the balance
  // during the game, after the entry went in.
  const base = R && R.coins0 != null && R.rwKey === key ? R.coins0 : before.coins;
  const msgs = [], tiles = [], lines = [], dc = now.coins - base, dg = (now.gems || 0) - (before.gems || 0), up = now.level > before.level;
  if (dc > 0) { msgs.push(`+${dc} coins${before.boost_games > 0 ? ' (boosted)' : ''}`); tiles.push(`<span class="rw c">${COIN}<b data-n="${dc}">+${fmtShort(dc)}</b><small>coins${before.boost_games > 0 ? ' · boosted' : ''}</small></span>`); }
  if (dg > 0) { msgs.push(`+${dg} gems`); tiles.push(`<span class="rw g">${GEM}<b>+${dg}</b><small>gems</small></span>`); }
  tiles.push(`<span class="rw lv${up ? ' up' : ''}"><b>Lv ${now.level}</b><i class="xpb" style="--f:${up ? 0 : before.into || 0}%;--w:${now.into || 0}%"><i></i></i><small>${up ? 'Level up!' : `${Math.round(now.into || 0)}% to Lv ${now.level + 1}`}</small></span>`);
  for (const c of now.challenges || []) if (c.done && !(before.challenges || []).some(b => b.id === c.id && b.done)) { const t = `Challenge done: ${CH[c.id]?.[1] || c.id} · +${c.xp} XP`; msgs.push(t); lines.push(esc(t)); }
  if (up) msgs.push(`Level up! You're level ${now.level}`);
  if (R && R.room && (R.room.kind === 'ranked' || (R.room.kind === 'quick' && R.room.stake > 0))) {
    const was = RK; await loadRanked();
    if (RK) {
      const d = was ? RK.points - was.points : 0;
      msgs.unshift(`Ranked: ${d > 0 ? '+' : ''}${d} points · ${RK.points} total`);
      tiles.unshift(`<span class="rw rp${d < 0 ? ' down' : ''}">${ICONS.medal}<b>${d > 0 ? '+' : ''}${d}</b><small>ranked · ${RK.points} total</small></span>`);
      if (was && RK.tier !== was.tier) { const t = `${TIERS[RK.tier][0]} tier ${RK.points > was.points ? 'reached' : ''}`.trim() + '!'; msgs.push(t); lines.push(esc(t)); }
    }
  }
  const was = ECO.counts?.stash || 0, cn = await loadCounts();
  if (cn && cn.stash > was) { const t = `${cn.stash - was} new reward${cn.stash - was === 1 ? '' : 's'} in your stash`; msgs.push(t); lines.push(`<a href="#/stash">${esc(t)}</a>`); }
  if (cn && cn.activities > 0) { const t = `${cn.activities} activit${cn.activities === 1 ? 'y' : 'ies'} ready to claim`; msgs.push(t); lines.push(`<a href="#/activities">${esc(t)}</a>`); }
  if (mine() && $('#rwd')) {
    R.rwWait = false; R.rw = {tiles, lines}; rwPaint();
    if (up) { beep('six'); buzz([60, 40, 60]); toast(`Level up! You're level ${now.level}`); }
    return;
  }
  if (mine()) { R.rwWait = false; R.rw = {tiles, lines}; }
  msgs.forEach((m, i) => setTimeout(() => { toast(m); if (i) { beep('ok'); buzz(40); } }, i * 2400));
}

// Home: level and a dot on the gift icon while today's reward or a free Lucky dice play is waiting.
function homeExtras() {
  paintLvl(); menuDot();
}

/* ---------- the home menu: every place in the game, in groups, behind one button ---------- */
const MENU_IC = {
  cal: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="3.5" y="5" width="17" height="15.5" rx="2.5"/><path d="M3.5 10h17M8 3v4M16 3v4"/><path d="M8 14h2M14 14h2M8 17h2" /></svg>',
  wallet: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 7.5A2.5 2.5 0 0 1 6.5 5H18v3"/><rect x="4" y="8" width="16.5" height="11.5" rx="2.5"/><path d="M15.5 13.8h2"/></svg>',
  bag: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M5 8h14l-1 12.5H6z"/><path d="M9 8V6.5a3 3 0 0 1 6 0V8"/></svg>',
  user: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="8.5" r="4"/><path d="M4.5 20.5c.8-4 3.8-6.3 7.5-6.3s6.7 2.3 7.5 6.3"/></svg>',
  gear: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z"/></svg>',
  dice: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="4" y="4" width="16" height="16" rx="3.5"/><circle cx="8.5" cy="8.5" r="1.2" fill="currentColor"/><circle cx="12" cy="12" r="1.2" fill="currentColor"/><circle cx="15.5" cy="15.5" r="1.2" fill="currentColor"/></svg>',
  luck: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 3l2.4 4.9 5.4.8-3.9 3.8.9 5.4L12 15.4l-4.8 2.5.9-5.4-3.9-3.8 5.4-.8z"/><path d="M5 20.5h14"/></svg>',
  club: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 3l7 3v5.5c0 4.4-3 7.8-7 9.5-4-1.7-7-5.1-7-9.5V6z"/><path d="M9 12l2 2 4-4"/></svg>',
  sun: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" aria-hidden="true"><circle cx="12" cy="12" r="4"/><path d="M12 2.5v2M12 19.5v2M2.5 12h2M19.5 12h2M5.3 5.3l1.4 1.4M17.3 17.3l1.4 1.4M5.3 18.7l1.4-1.4M17.3 6.7l1.4-1.4"/></svg>',
  moon: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M20 14.5A8 8 0 1 1 9.5 4a6.5 6.5 0 0 0 10.5 10.5z"/></svg>',
  dl: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 4v11M7 10l5 5 5-5M5 20h14"/></svg>'
};
// Places that change every day (the shop's deals): a red dot until you open them that day.
const dayKey = () => { const d = new Date(); return `${d.getFullYear()}-${d.getMonth() + 1}-${d.getDate()}`; };
const seenToday = k => { try { return localStorage.getItem('gn_seen_' + k) === dayKey(); } catch (e) { return true; } };
const markSeenToday = k => { try { localStorage.setItem('gn_seen_' + k, dayKey()); } catch (e) {} menuDot(); };
const shopNew = () => !!PG && (!seenToday('store') || !!(ECO.store?.gift && parseTs(ECO.store.gift.ready_at) <= Date.now() - CLOCK.off));
// Something to claim or answer somewhere in the menu: a dot on its button.
function menuDot() {
  const c = ECO.counts || {}, all = (ME && ME.all) || [];
  const daily = PG && (!PG.claimed_today || calReady() || (PG.lucky_left || 0) > 0);
  const on = !!(c.stash || c.activities || daily || (ME && ME.requests) || all.length || shopNew());
  const d = $('#mnu .dot'); if (d) d.hidden = !on;
  const t = $('.home .actt'); if (t) t.classList.toggle('can', !!(daily || c.activities));
}
function menuSheet() {
  const g = isGuest(), lk = k => g && GUEST_GATES[k] ? ' lk' : '';
  const it = (href, ic, label, badge = '', cls = '', feat = '') => `<a class="mi${cls}" href="${href}"${feat ? ` data-feat="${feat}"` : ''}><span class="mic">${ic}</span><span class="mil">${label}</span>${badge ? `<b class="badge" data-badge="${badge}" hidden></b>` : ''}</a>`;
  const bt = (id, ic, label, cls = '') => `<button class="mi${cls}" type="button" data-mb="${id}"><span class="mic">${ic}</span><span class="mil">${label}</span></button>`;
  const grp = (key, title, items) => `<section class="mgrp g-${key}"><h3>${title}</h3><div class="mgrid">${items.join('')}</div></section>`;
  const dark = THEME.dark();
  const tg = (id, on, ic, label) => `<button type="button" class="mt${on ? ' on' : ''}" data-mb="${id}" aria-pressed="${on}">${ic}<span>${label}</span></button>`;
  // The player card on top: the chip from the header and the coins, ids dropped so they stay unique.
  const meH = ($('#me')?.innerHTML || '').replace(/ id="[^"]*"/g, ''), walH = ($('#wal')?.innerHTML || '').replace(/ id="[^"]*"/g, '');
  const s = sheet(`<div class="gmenu">
    <div class="mhead"><h2>Menu</h2></div>
    ${meH ? `<a class="mhero" href="#/profile" data-mh="1"><span class="mhme">${meH}</span>${walH ? `<span class="mhw">${walH}</span>` : ''}</a>` : ''}
    ${grp('play', 'Play', [it('#/play', ICONS.play, 'Play'), it('#/quick', ICONS.bolt, 'Quick match'), it('#/ranked', ICONS.medal, 'Ranked', '', lk('ranked')), it('#/season', ICONS.podium, 'Season', '', lk('season')),
      it('#/tournaments', ICONS.cup, 'Tournaments', 'tinv', lk('tournaments')), it('#/cpu', ICONS.bot, 'Vs computer'), it('#/offline', ICONS.table, 'Offline'), bt('join', ICONS.join, 'Join'),
      it('#/rooms', ICONS.rooms, 'Rooms', 'rinv'), it('#/open', ICONS.globe, 'Open rooms', '', ' lopen')])}
    ${grp('rew', 'Rewards', [it('#/activities', ECO_IC.goals, 'Activities', 'acts'), it('#/calendar', MENU_IC.cal, 'Calendar', '', '', 'calendar'), it('#/stash', ECO_IC.chest, 'Stash', 'stash'), it('#/lucky', MENU_IC.luck, 'Lucky dice', '', '', 'lucky'), it('#/invite', ICONS.gift, 'Invite')])}
    ${grp('shop', 'Shop', [it('#/store', ECO_IC.cart, 'Shop'), it('#/shop', ICONS.locker, 'Locker'), it('#/inventory', MENU_IC.bag, 'Inventory'), it('#/wallet', MENU_IC.wallet, 'Wallet')])}
    ${grp('soc', 'Friends', [it('#/friends', ICONS.friends, 'Friends', 'friends', lk('friends')), it('#/clubs', MENU_IC.club, 'Clubs', '', lk('clubs')), it('#/leaderboard', ICONS.trophy, 'Leaderboard'), it('#/history', ICONS.games, 'My games'), it('#/notifications', ICONS.bell, 'Inbox')])}
    ${grp('you', 'You', [it('#/profile', MENU_IC.user, 'Profile'), it('#/settings', MENU_IC.gear, 'Settings'), bt('how', ICONS.help, 'How to play'), it('#/fair', MENU_IC.dice, 'Fair dice')])}
    <div class="mtog">
      ${tg('thm', dark, dark ? MENU_IC.moon : MENU_IC.sun, dark ? 'Light mode' : 'Dark mode')}
      ${tg('snd', sound, sound ? ICONS.spk : ICONS.spkoff, sound ? 'Sound on' : 'Sound off')}
      ${window.GN_PWA?.can() ? `<button type="button" class="mt" data-mb="inst">${MENU_IC.dl}<span>Install app</span></button>` : ''}
    </div></div>`);
  s.el.classList.add('menuov');
  paintBadges(); paintCounts();
  // The badge in the bell, copied onto Inbox.
  const ib = s.el.querySelector('a[href="#/notifications"]'); if (ib && INBOX.n) ib.insertAdjacentHTML('beforeend', `<b class="badge">${noteBadge(INBOX.n)}</b>`);
  // Counts where there is a number, a red dot where something new waits.
  const q = sel => s.el.querySelector(sel);
  const num = (sel, n) => { const a = q(sel); if (a && n > 0) a.insertAdjacentHTML('beforeend', `<b class="badge">${n > 99 ? '99+' : n}</b>`); };
  const dot = (sel, on) => { const a = q(sel); if (a && on) a.classList.add('can'); };
  num('[data-feat="lucky"]', PG?.lucky_left || 0);
  dot('[data-feat="calendar"]', PG && calReady());
  dot('a[href="#/activities"]', PG && !PG.claimed_today);
  dot('a[href="#/store"]', shopNew());
  s.el.querySelector('.gmenu').onclick = e => {
    const a = e.target.closest('a.mi, a.mhero'), b = e.target.closest('[data-mb]');
    if (a) {
      const h = a.getAttribute('href'); if (!h.startsWith('#/')) return;
      e.preventDefault();
      const k = h.slice(2).split('/')[0];
      if (a.classList.contains('lk')) { s.close(); return upgradeSheet(`Save your progress to ${GUEST_GATES[k]}.`); }
      beep('tap'); s.close(); go(h); return;
    }
    if (!b) return;
    const m = b.dataset.mb;
    if (m === 'join') { s.close(); return joinSheet(); }
    if (m === 'how') { s.close(); return howSheet(); }
    if (m === 'inst') { window.GN_PWA?.install(); return; }
    if (m === 'thm') { $('#thm').click(); const k = THEME.dark(); b.outerHTML = tg('thm', k, k ? MENU_IC.moon : MENU_IC.sun, k ? 'Light mode' : 'Dark mode'); }
    if (m === 'snd') { $('#snd').click(); b.outerHTML = tg('snd', sound, sound ? ICONS.spk : ICONS.spkoff, sound ? 'Sound on' : 'Sound off'); }
  };
}
$('#mnu').onclick = () => { beep('tap'); menuSheet(); };

// Its own page: the daily reward with the streak, today's challenges and Lucky dice.
function drawDaily() {
  const el = $('#progc'); if (!el || !PG) return;
  $('#dcoins') && ($('#dcoins').innerHTML = coinsHtml(PG.coins) + (PG.gems != null ? gemsHtml(PG.gems) : ''));
  const can = !PG.claimed_today, day = PG.next_day || ((PG.streak % 7) || 7), eco = PG.gems != null;
  const dots = DAILY.map((c, i) => { const n = i + 1, done = can ? n < day : n <= (((PG.streak - 1) % 7) + 1); return `<i class="${done ? 'd' : ''}${can && n === day ? ' c' : ''}${n === 7 ? ' big' : ''}" title="Day ${n}: ${c} coins${n === 7 && eco && REW.day7Gems ? ` and ${REW.day7Gems} gems` : ''}">${n === 7 ? '🎁' : ''}</i>`; }).join('');
  const used = PG.swaps_used || 0, cost = PG.swap_cost === 'free' ? 'Free swap' : PG.swap_cost === 'item' ? 'Swap (uses 🔄)' : `Swap · ${GEM}5`;
  const ch = (PG.challenges || []).map(c => { const [ic, t] = CH[c.id] || ['🎲', c.id]; return `<li class="${c.done ? 'done' : ''}"><span class="ci">${c.done ? '✅' : ic}</span><span class="ct"><b>${esc(t)}</b><span class="cbar"><i style="width:${Math.round(c.progress / c.goal * 100)}%"></i></span>${eco && !c.done && used < 3 ? `<button class="swapb" type="button" data-swap="${esc(c.id)}">${cost}</button>` : ''}</span><span class="cr">${c.done ? 'Done' : `${c.progress}/${c.goal}`}<small>+${c.xp} XP</small></span></li>`; }).join('');
  const frz = PG.freeze_needed > 0 ? `<p class="small fnote">🧊 You missed ${PG.freeze_needed === 1 ? 'a day' : PG.freeze_needed + ' days'}. ${PG.freeze_needed === 1 ? 'A streak freeze keeps' : `${PG.freeze_needed} streak freezes keep`} your streak when you claim.</p>` : '';
  const lk = PG.lucky_left ?? null;
  el.innerHTML = `<div class="daily${can ? ' can' : ''}"><div class="dh"><b>${can ? `Daily reward · day ${day}` : `${PG.streak}-day streak 🔥`}</b><span class="small">${can ? `${DAILY[day - 1]} coins${day === 7 ? ` and 100 XP${eco && REW.day7Gems ? ` and ${REW.day7Gems} gems` : ''}` : ''}` : 'Come back tomorrow for the next reward'}</span></div><div class="ddots" aria-hidden="true">${dots}</div>${frz}${can ? `<button class="btn gold claim" id="claim" type="button">Claim</button>` : ''}</div>
    ${calCard()}
    ${lk != null ? `<a class="luckyc" href="#/lucky"><span class="lki">🎲</span><span class="lkt"><b>Lucky dice</b><small>${lk ? `${lk} free play${lk === 1 ? '' : 's'} left today` : PG.lucky ? 'Finish your play' : 'New plays tomorrow'}</small></span><span class="lkgo">${lk || PG.lucky ? 'Play' : 'Open'}</span></a>` : ''}
    <div class="chal"><div class="chh"><b>Today's challenges</b><span class="small">${eco ? (used >= 3 ? 'No swaps left today' : `${3 - used} swap${3 - used === 1 ? '' : 's'} left today`) : 'New ones every day'}</span></div><ul>${ch}</ul>${eco ? '<p class="small muted" style="margin:8px 0 0">Finish all 3 for 5 gems.</p>' : ''}</div>`;
  const b = $('#claim'); if (b) b.onclick = async () => {
    busy(b, true, '…');
    const {data, error} = await sb.rpc('claim_daily');
    if (error) { busy(b, false); return toast(errMsg(error), 'err'); }
    confetti(); beep('win'); buzz([60, 40, 120]);
    toast(`Day ${data.day}: +${data.coins} coins${data.gems ? ` and +${data.gems} gems` : ''}${data.xp >= 100 ? ' and +100 XP' : ''}!${data.freezes_used ? ' Streak saved by a freeze.' : ''}`);
    await loadProgress(); drawDaily();
  };
  el.querySelector('.chal').onclick = e => {
    const s = e.target.closest('[data-swap]'); if (!s) return;
    const go1 = async () => {
      busy(s, true, '…');
      const {data, error} = await sb.rpc('challenge_reroll', {p_cid: s.dataset.swap});
      if (error) { if (s.isConnected) busy(s, false); return toast(errMsg(error), 'err'); }
      PG = data; applyLooks(); beep('ok'); drawDaily(); toast('New challenge');
    };
    if (PG.swap_cost === 'gems') return confirmTap(s, 'Tap to spend 5 gems', go1);
    go1();
  };
}

/* the locker: buy and preview every look and item */
let SHOP_TAB = 'dice';
const pipsOf = n => Array.from({length: 9}, (_, k) => PIPS[n].includes(k) ? '<b></b>' : '<span></span>').join('');
const skTiles = () => `<span class="sktiles">${Array.from({length: 8}, (_, i) => `<i class="t${(i + (i > 3 ? 1 : 0)) % 5}">${i + 1}</i>`).join('')}</span>`;
function previewOf(k, id, name) {
  if (k === 'dice') return `<span class="mdie" data-dice="${id}"><span class="mface">${pipsOf(5)}</span><span class="mface">${pipsOf(6)}</span></span>`;
  if (k === 'theme') return `<span class="bprev" data-board="${id}"><span class="mface">${pipsOf(3)}</span>${skTiles()}</span>`;
  if (k === 'frame') return `<span class="fprev">${av(0, nameOf(user), null).replace('class="av', `class="av${id !== 'none' ? ' fr-' + id : ''}`)}</span>`;
  if (k === 'sound') return `<span class="tprev sprev">${id === 'arcade' ? '👾' : id === 'chimes' ? '🔔' : '🔊'}</span>`;
  if (k === 'stickers') return `<span class="stprev">${PACKS[id].slice(0, 2).map(stickerHtml).join('')}</span>`;
  return `<span class="tprev">${id === 'none' ? '—' : esc(name)}</span>`;
}
// What you'd need to get it, in words.
function howTo(k, id) {
  const [, , price, lvl, need, gems] = itemOf(k, id) || [];
  return [price ? `${price} coins` : '', gems ? `${gems} gems` : '', lvl ? `free at level ${lvl}` : '', need || ''].filter(Boolean).join(' or ');
}
async function renderShop() {
  const t = parse().b; if (t && SHOP_TABS.some(x => x[0] === t)) SHOP_TAB = t;
  app.innerHTML = `${backLink()}<div class="page"><div class="shoph"><h1 class="sech" style="margin:0">Locker</h1><a class="wallink" href="#/wallet" id="scoins" aria-label="Wallet"></a></div>
    <div class="tabs shopt" role="tablist">${SHOP_TABS.map(([k, l]) => `<button type="button" role="tab" data-k="${k}" aria-selected="${k === SHOP_TAB}">${KICON[k] || ''}<span>${l}</span></button>`).join('')}</div>
    <div class="shopg" id="shopg">${SK.tiles(6)}</div>
    <div class="actions inl"><a class="sec" href="#/inventory">${ICONS.locker}<span>Your inventory</span></a><a class="sec" href="#/activities/daily">${ICONS.gift}<span>Free coins daily</span></a></div>
    <p class="intro small">Tap a look to try it on. Coins and gems come from playing, daily rewards, challenges and Lucky dice. They're play money: nothing here costs real money.</p></div>`;
  $('.shopt').onclick = e => { const b = e.target.closest('[data-k]'); if (!b) return; SHOP_TAB = b.dataset.k; history.replaceState(history.state, '', '#/shop/' + SHOP_TAB); LASTHASH = location.hash; $('.shopt').querySelectorAll('[data-k]').forEach(x => x.setAttribute('aria-selected', x === b)); drawShop(); };
  await (PG ? loadPrices() : loadProgress());
  if (parse().a !== 'shop') return;
  if (!PG) { $('#shopg').innerHTML = `<div class="card"><p class="lead" style="margin:0">The locker needs the latest database update (0013_rewards.sql).</p></div>`; return; }
  drawShop();
}
const eco = () => PG && PG.gems != null;
function actHtml(k, id) {
  const [, , price, , , gems] = itemOf(k, id) || [], has = owns(k, id), on = (PG.equipped || {})[k] === id;
  if (k === 'stickers') return has ? `<span class="pill playing">Yours</span>` : buyBtns(price, gems, id);
  if (on) return `<span class="pill playing">In use</span>`;
  if (has) return `<button class="sec use" type="button" data-use="${id}">Use</button>`;
  return buyBtns(price, gems, id) || `<span class="lock">🔒</span>`;
}
function buyBtns(price, gems, id) {
  const b = [];
  if (price) b.push(`<button class="btn gold buy" type="button" data-buy="${id}" data-with="coins"${PG.coins < price ? ' disabled' : ''}>${COIN}${price}</button>`);
  if (gems && eco()) b.push(`<button class="btn buy gemb" type="button" data-buy="${id}" data-with="gems"${PG.gems < gems ? ' disabled' : ''}>${GEM}${gems}</button>`);
  return b.join('');
}
function drawShop() {
  const g = $('#shopg'); if (!g || !PG) return;
  $('#scoins').innerHTML = coinsHtml(PG.coins) + (eco() ? gemsHtml(PG.gems) : '');
  const k = SHOP_TAB;
  if (k === 'items') {
    g.innerHTML = eco() ? Object.entries(ITEMS).filter(([id, it]) => !id.startsWith('box_') && (it[3] || it[4] || PG.items?.[id])).map(([id, [ic, name, what, c, gm]]) => `<div class="item cons"><span class="tprev ip">${ic}<small>×${PG.items?.[id] || 0}</small></span><b>${esc(name)}</b><small>${esc(what)}</small>
      <span class="bb">${c ? `<button class="btn gold buy" type="button" data-item="${id}" data-with="coins"${PG.coins < c ? ' disabled' : ''}>${COIN}${c}</button>` : ''}${gm ? `<button class="btn buy gemb" type="button" data-item="${id}" data-with="gems"${PG.gems < gm ? ' disabled' : ''}>${GEM}${gm}</button>` : ''}</span></div>`).join('')
      : `<div class="card"><p class="lead" style="margin:0">Items need the latest database update (0019_economy.sql).</p></div>`;
  } else {
    const list = SHOP[k].filter(x => !x[6] || x[4] || owns(k, x[0])).filter(x => eco() || !x[5] || x[2] || x[4]).filter(x => eco() || !['sound', 'stickers'].includes(k));
    g.innerHTML = list.length ? list.map(([id, name]) => {
      const has = owns(k, id), on = (PG.equipped || {})[k] === id, how = has ? '' : howTo(k, id);
      return `<div class="item${on ? ' on' : ''}${has ? '' : ' locked'}"><button class="pvb" type="button" data-pv="${id}" aria-label="Try ${esc(name)}">${previewOf(k, id, name)}</button><b>${esc(name)}</b><small>${esc(k === 'sound' && has ? SOUND_NOTE[id] : how || (on ? 'Yours' : 'Unlocked'))}</small><span class="bb">${actHtml(k, id)}</span></div>`;
    }).join('') : `<div class="card"><p class="lead" style="margin:0">These need the latest database update (0019_economy.sql).</p></div>`;
  }
  g.onclick = e => {
    const pv = e.target.closest('[data-pv]'); if (pv) return previewSheet(k, pv.dataset.pv);
    const b = e.target.closest('[data-use],[data-buy],[data-item]'); if (!b || b.disabled) return;
    if (b.dataset.item) return confirmTap(b, `Buy 1 ${ITEMS[b.dataset.item][1].toLowerCase()}?`, () => buyItem(b, b.dataset.item, b.dataset.with));
    const id = b.dataset.use || b.dataset.buy;
    if (b.dataset.buy) return confirmTap(b, `Buy for ${b.dataset.with === 'gems' ? itemOf(k, id)[5] + ' gems' : itemOf(k, id)[2]}?`, () => takeItem(b, k, id, b.dataset.with));
    takeItem(b, k, id, false);
  };
}
async function takeItem(b, k, id, buy) {
  if (b) busy(b, true, '…');
  if (buy) {
    const {data, error} = await sb.rpc(buy === 'gems' ? 'shop_buy_gems' : 'shop_buy', {p_kind: k, p_id: id});
    if (error) { if (b && b.isConnected) busy(b, false); return toast(errMsg(error), 'err'); }
    PG = data; beep('win'); confetti();
  }
  if (k === 'stickers') { applyLooks(); redrawEco(); return toast('Sticker pack unlocked. Find it in the room chat.'); }
  const {data, error} = await sb.rpc('shop_equip', {p_kind: k, p_id: id});
  if (error) { if (b && b.isConnected) busy(b, false); return toast(errMsg(error), 'err'); }
  PG = {...PG, ...data}; applyLooks(); redrawEco(); toast(buy ? 'Bought and in use' : 'In use');
  if (k === 'sound') setTimeout(() => beep('six'), 200);
}
async function buyItem(b, id, w) {
  busy(b, true, '…');
  const {data, error} = await sb.rpc('item_buy', {p_item: id, p_with: w, p_qty: 1});
  if (error) { if (b.isConnected) busy(b, false); return toast(errMsg(error), 'err'); }
  PG = data; applyLooks(); beep('ok'); redrawEco(); toast(`${ITEMS[id][1]} added to your inventory`);
}
function redrawEco() { if ($('#shopg')) drawShop(); if ($('#invg')) drawInventory(); if ($('#walg')) drawWallet(); if (document.querySelector('.pvsheet')) document.querySelector('.pvsheet').dispatchEvent(new Event('redraw')); }

// Try a look on before buying: big dice to roll, a board with sample text, your frame, a sound to hear.
function previewSheet(k, id) {
  const it = itemOf(k, id); if (!it) return;
  const name = it[1], me = nameOf(user);
  let body = '';
  if (k === 'dice') body = `<div class="pvdice" data-dice="${id}">${cubeHtml('pv0', 'l')}${cubeHtml('pv1', 'r')}</div><p class="small muted">Tap the dice to roll them.</p>`;
  else if (k === 'theme') body = `<div class="pvboard" data-board="${id}"><div class="pvfelt"><b>Your turn</b><small>Double six: roll again</small><span class="pvd">${cubeHtml('pv0', 'l')}${cubeHtml('pv1', 'r')}</span></div><div class="pvsk">${Array.from({length: 10}, (_, i) => `<i class="t${(i + (i > 4 ? 1 : 0)) % 5}">${100 - i}</i>`).join('')}</div></div><p class="small muted">The felt for dice games and the board for Snakes and ladders. Only you see your board.</p>`;
  else if (k === 'frame') body = `<div class="pvframe">${av(0, me, null).replace('class="av', `class="av big${id !== 'none' ? ' fr-' + id : ''}`)}<b>${esc(me)}</b></div><p class="small muted">Everyone sees your frame next to your name.</p>`;
  else if (k === 'title') body = `<div class="pvframe"><b>${esc(me)}</b>${id === 'none' ? '' : `<small class="ptitle">${esc(id === 'champion' ? 'Champion' : name)}</small>`}</div><p class="small muted">Everyone sees your title next to your name.</p>`;
  else if (k === 'sound') body = `<div class="pvsound"><button class="sec" type="button" data-snd="six">🎲 Double six</button><button class="sec" type="button" data-snd="win">🏆 Win</button><button class="sec" type="button" data-snd="bust">💥 Bust</button></div><p class="small muted">${esc(SOUND_NOTE[id])}. Only you hear your sounds.</p>`;
  else if (k === 'stickers') body = `<div class="pvstk">${PACKS[id].map(stickerHtml).join('')}</div><p class="small muted">Send them in any room chat. Everyone sees them.</p>`;
  const s = sheet(`<div class="pvsheet"><h2>${esc(name)}</h2>${body}<p class="small" id="pvhow"></p><div class="actions" id="pva"></div></div>`);
  const el = s.el, box = el.querySelector('.pvsheet');
  const draw = () => {
    const has = owns(k, id), on = (PG.equipped || {})[k] === id;
    el.querySelector('#pvhow').textContent = has ? (on ? 'In use' : k === 'stickers' ? 'Yours' : 'You have this') : howTo(k, id);
    el.querySelector('#pva').innerHTML = `<span class="bb">${actHtml(k, id)}</span>`;
  };
  draw(); box.addEventListener('redraw', draw);
  el.querySelector('#pva').onclick = e => {
    const b = e.target.closest('[data-use],[data-buy]'); if (!b || b.disabled) return;
    if (b.dataset.buy) return confirmTap(b, `Buy for ${b.dataset.with === 'gems' ? it[5] + ' gems' : it[2]}?`, () => takeItem(b, k, id, b.dataset.with));
    takeItem(b, k, id, false);
  };
  const rot = [0, 0];
  const roll = () => { beep('roll'); ['pv0', 'pv1'].forEach((cid, i) => { const c = el.querySelector('#' + cid); if (c) spinCube(c, 1 + Math.floor(Math.random() * 6), rot, i); }); };
  el.querySelector('.pvdice, .pvd')?.addEventListener('click', roll);
  if (k === 'dice' || k === 'theme') setTimeout(roll, 250);
  el.querySelector('.pvsound')?.addEventListener('click', e => { const b = e.target.closest('[data-snd]'); if (b) beep(b.dataset.snd, id); });
}
// Turns a cube to show v, spinning a couple of times on the way.
function spinCube(c, v, rot, i) {
  c.classList.remove('idle');
  const o = {1: [0, 0], 2: [-90, 0], 3: [0, -90], 4: [0, 90], 5: [90, 0], 6: [0, 180]}[v];
  rot[i] = (rot[i] || 0) + 720;
  c.style.transform = `rotateX(${o[0] + rot[i]}deg) rotateY(${o[1] + rot[i]}deg)`;
  c.parentElement.classList.remove('hop'); void c.offsetWidth; c.parentElement.classList.add('hop');
}

/* inventory: everything you own, to use or put on */
async function renderInventory() {
  app.innerHTML = `${backLink()}<div class="page"><div class="shoph"><h1 class="sech" style="margin:0">Inventory</h1><a class="wallink" href="#/wallet" id="icoins" aria-label="Wallet"></a></div>
    <div id="invg" class="invg">${SK.tiles(6)}</div></div>`;
  if (!PG) await loadProgress();
  if (parse().a !== 'inventory') return;
  if (!PG) { $('#invg').innerHTML = `<div class="card"><p class="lead" style="margin:0">The inventory needs the latest database update (0013_rewards.sql).</p></div>`; return; }
  drawInventory();
}
function drawInventory() {
  const g = $('#invg'); if (!g || !PG) return;
  $('#icoins').innerHTML = coinsHtml(PG.coins) + (eco() ? gemsHtml(PG.gems) : '');
  // Only what you own. Items you have none of are one link to the shop, not rows of ×0.
  const owned = eco() ? Object.entries(ITEMS).filter(([id]) => !id.startsWith('box_') && (PG.items?.[id] || 0) > 0) : [];
  const items = owned.map(([id, [ic, name, what]]) => {
    const n = PG.items[id];
    return `<li class="invr"><span class="ii">${ic}<i class="qty">×${n}</i></span><span class="itx"><b>${esc(name)}</b><small>${esc(what)}</small></span>${id === 'boost' ? `<button class="btn gold" type="button" data-useitem="boost">Use</button>` : ''}</li>`;
  }).join('');
  const boost = PG.boost_games > 0 ? `<p class="bnote">🚀 Your next ${PG.boost_games} game${PG.boost_games === 1 ? '' : 's'} with friends pay${PG.boost_games === 1 ? 's' : ''} double coins.</p>` : '';
  const head = (ic, title, count, href) => `<div class="invh"><h3>${ic}${title}${count ? ` <span class="muted">${count}</span>` : ''}</h3><a class="invmore" href="${href}">Shop ›</a></div>`;
  const looks = Object.keys(KIND_NAME).filter(k => eco() || !['sound', 'stickers'].includes(k)).map(k => {
    const mine = SHOP[k].filter(([id]) => owns(k, id));
    return `<section class="invk">${head(KICON[k], KIND_NAME[k], `${mine.length} of ${SHOP[k].length}`, '#/shop/' + k)}<div class="shopg mini">${mine.map(([id, name]) => {
      const on = (PG.equipped || {})[k] === id;
      return `<div class="item${on ? ' on' : ''}"><button class="pvb" type="button" data-pv="${id}" data-k="${k}" aria-label="Look at ${esc(name)}">${previewOf(k, id, name)}</button><b>${esc(name)}</b><span class="bb">${k === 'stickers' ? '<span class="pill playing">Yours</span>' : on ? '<span class="pill playing">In use</span>' : `<button class="sec use" type="button" data-use="${id}" data-k="${k}">Use</button>`}</span></div>`;
    }).join('')}</div></section>`;
  }).join('');
  const itemsSec = eco() ? `<section class="invk">${head(KICON.items, 'Items', '', '#/shop/items')}${boost}${items ? `<ul class="invl">${items}</ul><p class="invnote">Challenge swaps and streak freezes are used for you when you need them.</p>`
    : `<a class="invempty" href="#/shop/items"><span>🧰</span><b>No items yet</b><small>Coin boosts, challenge swaps and streak freezes are in the shop.</small></a>`}</section>` : '';
  const boxSec = eco() ? `<section class="invk" id="invbox">${head('🎁 ', 'Lucky boxes', '', '#/store')}${boxesHtml()}</section>` : '';
  g.innerHTML = boxSec + itemsSec + looks;
  g.onclick = async e => {
    const ob = e.target.closest('[data-open]'); if (ob) return openBox(ob.dataset.open);
    const od = e.target.closest('[data-odds]'); if (od) return oddsSheet(od.dataset.odds);
    const pv = e.target.closest('[data-pv]'); if (pv) return previewSheet(pv.dataset.k, pv.dataset.pv);
    const u = e.target.closest('[data-use]'); if (u) return takeItem(u, u.dataset.k, u.dataset.use, false);
    const b = e.target.closest('[data-useitem]'); if (!b || b.disabled) return;
    busy(b, true, '…');
    const {data, error} = await sb.rpc('item_use', {p_item: b.dataset.useitem});
    if (error) { if (b.isConnected) busy(b, false); return toast(errMsg(error), 'err'); }
    PG = data; applyLooks(); beep('six'); buzz(60); toast(`Boost on: your next ${PG.boost_games} games pay double`); drawInventory();
  };
}

/* the wallet: balances, ways to get more, and every coin and gem in and out */
const WHY = {game: 'Game', game_boost: 'Game, boosted', challenge: 'Challenge done', all_challenges: 'All 3 challenges', daily: 'Daily reward', buy: 'Bought', item: 'Bought an item',
  swap: 'Swapped a challenge', stake: 'Table stake', pot: 'Won the pot', refund: 'Stake or fee back', fee: 'Tournament entry', prize: 'Tournament prize', champion: 'Tournament champion',
  season: 'Season reward', level: 'Level up', topup: 'Free top-up', exchange: 'Gems to coins', lucky: 'Lucky dice', other: 'Adjustment',
  activity: 'Activity reward', shop: 'Shop', gift: 'Free gift', reroll: 'Dice re-roll', gift_box: 'Gift', referral: 'Invite reward', invited: 'Welcome gift', box: 'Lucky box', calendar: 'Monthly calendar'};
const OFFER_NAME = {coins_s: 'Pile of coins', coins_m: 'Bag of coins', coins_l: 'Chest of coins', gems_s: 'Handful of gems', gems_m: 'Pouch of gems', gems_l: 'Crate of gems',
  reroll_1: 'Dice re-roll', reroll_5: '5 dice re-rolls', boost_1: 'Coin boost', swap_1: 'Challenge swap', freeze_1: 'Streak freeze', starter: 'Starter pack', pro: 'Pro pack',
  box_lc: 'Lucky box', box_l1: 'Lucky box', box_l5: '5 Lucky boxes', box_g1: 'Golden box', box_d1: 'Diamond box'};
function whyText(w) {
  if (String(w || '').startsWith('stash:')) return whyText(String(w).slice(6));
  const [k, a, b] = String(w || 'other').split(':');
  if (k === 'activity') { const x = (ECO.acts?.items || []).find(i => i.id === a); return x ? `Activity: ${x.title}` : WHY.activity; }
  if (k === 'shop') return `Shop: ${OFFER_NAME[a] || a}`;
  if (k === 'reroll') return `${WHY.reroll}${a ? ' · ' + a : ''}`;
  if (k === 'referral') return `Invite reward · your friend ${REF_STEP[a] || 'joined'}`;
  if (k === 'invited') return a === 'join' ? 'Welcome gift from your invite' : `Invite gift · you ${REF_STEP[a] || ''}`;
  if (k === 'box') return `Opened a ${(ITEMS[a]?.[1] || 'box').toLowerCase()}`;
  if (k === 'buy' && a) { const it = itemOf(a, b); return `Bought ${it ? it[1] : b}${KIND_NAME[a] ? ` (${KIND_NAME[a].toLowerCase().replace(/s$/, '')})` : ''}`; }
  if (k === 'item' && ITEMS[a]) return `Bought ${ITEMS[a][1].toLowerCase()}`;
  if (k === 'admin') return String(w).slice(6).trim() || 'From the Game Night team';
  if (k === 'level') return `Reached level ${a}`;
  if (k === 'challenge') return `Challenge: ${CH[a]?.[1] || a}`;
  if (['stake', 'pot', 'refund', 'fee', 'prize', 'game', 'game_boost', 'champion'].includes(k) && a) return `${WHY[k]} · ${a}`;
  if (k === 'season') return `${WHY.season} · ${/^\d{4}-\d{2}$/.test(a || '') ? seasonName(a) : a}${b && TIERS[b] ? ' · ' + TIERS[b][0] : ''}`;
  return WHY[k] || 'Adjustment';
}
let WAL = [];
async function renderWallet() {
  app.innerHTML = `${backLink()}<div class="page walp"><h1 class="sech">Wallet</h1><div id="walg">${SK.rows(3)}</div>
    <h3 class="pgh">History</h3><ol class="whist" id="whist">${SK.li(4)}</ol><button class="sec" id="wmore" type="button" hidden>Show older</button></div>`;
  await loadProgress();
  if (parse().a !== 'wallet') return;
  if (!PG) { $('#walg').innerHTML = `<div class="card"><p class="lead" style="margin:0">The wallet needs the latest database update (0013_rewards.sql).</p></div>`; return; }
  drawWallet(); WAL = []; loadWallet();
  $('#wmore').onclick = e => loadWallet(e.currentTarget);
}
async function loadWallet(btn) {
  if (btn) busy(btn, true, '…');
  const {data, error} = await sb.rpc('wallet_history', {p_before: WAL.length ? WAL[WAL.length - 1].id : null});
  if (btn && btn.isConnected) busy(btn, false);
  const el = $('#whist'); if (!el) return;
  if (error) { el.innerHTML = `<li class="hint">${error.code === 'PGRST202' ? 'History needs the latest database update (0019_economy.sql).' : esc(errMsg(error))}</li>`; return; }
  WAL = WAL.concat(data || []);
  const day = d => new Date(d).toLocaleDateString([], {day: 'numeric', month: 'short'}), tm = d => new Date(d).toLocaleTimeString([], {hour: 'numeric', minute: '2-digit'});
  const amt = (n, ic) => n ? `<span class="${n > 0 ? 'up' : 'dn'}">${n > 0 ? '+' : '−'}${Math.abs(n)}${ic}</span>` : '';
  el.innerHTML = WAL.length ? WAL.map(w => `<li><span class="wi" aria-hidden="true">${WHY_ICON[String(w.why || 'other').split(':')[0]] || WHY_ICON.other}</span><span class="wt"><b>${esc(whyText(w.why))}</b><small>${day(w.at)} · ${tm(w.at)}</small></span><span class="wamt">${amt(w.coins, COIN)}${amt(w.gems, GEM)}</span></li>`).join('')
    : '<li class="hint">Nothing yet. Play a game or claim the daily reward to get started.</li>';
  $('#wmore').hidden = (data || []).length < 50;
}
function drawWallet() {
  const g = $('#walg'); if (!g || !PG) return;
  const e = eco();
  g.innerHTML = `<div class="wbal"><div class="wb">${COIN}<b title="${amtTitle(PG.coins, 'coins')}">${fmtShort(PG.coins)}</b><small>Coins</small></div>${e ? `<div class="wb g">${GEM}<b title="${amtTitle(PG.gems, 'gems')}">${fmtShort(PG.gems)}</b><small>Gems</small></div>` : ''}</div>
    <div class="wacts">${e && PG.topup ? `<button class="btn gold" id="wtop" type="button">Free top-up to 200 coins</button>` : ''}
      ${e ? `<button class="btn" id="wex" type="button"${PG.gems < 10 ? ' disabled' : ''}>Swap ${GEM}10 for ${COIN}300</button>` : ''}
      <div class="row2"><a class="sec" href="#/inventory">${ICONS.locker}<span>Inventory</span></a><a class="sec" href="#/shop">${KICON.dice}<span>Locker</span></a></div></div>
    <details class="whow"><summary>How to earn coins and gems</summary><ul class="small">
      <li>${COIN} ${REW.gameCoins} for each game with friends, ${REW.winCoins} more for a win. A coin boost doubles it.</li>
      <li>${COIN} The daily reward, today's challenges and Lucky dice.</li>
      <li>${COIN} Win the pot at a table with a stake, or the prize in a tournament with an entry fee.</li>
      ${e ? `<li>${GEM} 5 for each new level${REW.allGems ? `, ${REW.allGems} for finishing all 3 challenges` : ''}${REW.day7Gems ? `, ${REW.day7Gems} on day 7 of your streak` : ''}.</li>
      <li>${GEM} 25 for winning a tournament, and 50, 30 or 20 for the season's top 3 in ranked.</li>
      <li>${GEM} Triples and sixes in Lucky dice.</li>
      <li>Under 100 coins? Take a free top-up to 200, once a day.</li>` : ''}
      <li>${GEM} Activities and milestones, and the stash. Coin and gem packs are in the shop.</li>
      <li>Coins and gems are play money. Nobody can buy them or cash them out.</li></ul></details>
    <div class="row2" style="margin-top:10px"><a class="sec" href="#/store">${ECO_IC.cart}<span>Shop</span></a><a class="sec" href="#/stash">${ECO_IC.chest}<span>Stash</span></a></div>`;
  const t = $('#wtop'); if (t) t.onclick = async () => {
    busy(t, true, '…'); const {data, error} = await sb.rpc('claim_topup');
    if (error) { busy(t, false); return toast(errMsg(error), 'err'); }
    PG = data; applyLooks(); beep('win'); toast('Topped up to 200 coins'); drawWallet(); WAL = []; loadWallet();
  };
  const x = $('#wex'); if (x) x.onclick = () => confirmTap(x, 'Tap again to swap 10 gems', async () => {
    busy(x, true, '…'); const {data, error} = await sb.rpc('gems_to_coins', {p_packs: 1});
    if (error) { busy(x, false); return toast(errMsg(error), 'err'); }
    PG = data; applyLooks(); beep('ok'); toast('+300 coins'); drawWallet(); WAL = []; loadWallet();
  });
}

/* Lucky dice: a free mini-game, 3 plays a day. The server rolls every die. */
const LUCKY = {sixes: ['Three sixes!', '150 coins and 3 gems'], triple: ['Triple!', '80 coins and 2 gems'], straight: ['Straight!', '60 coins and a free item'], pair: ['Pair', '30 coins'], none: ['No match', 'Coins equal to your dice total']};
let LK = null;
async function renderLucky() {
  app.innerHTML = `${backLink('#/activities/daily', 'Activities')}<div class="page luckyp"><div class="shoph"><h1 class="sech" style="margin:0">Lucky dice</h1><a class="wallink" href="#/wallet" id="lcoins" aria-label="Wallet"></a></div>
    <p class="muted" style="margin:4px 0 10px">Roll 3 dice. Tap any dice to keep them, roll the rest up to 2 more times, then cash in. 3 free plays a day.</p>
    <div class="ltable" id="ltable"></div>
    <div class="lboard" id="lboard">${[0, 1, 2].map(i => `<button class="ld" type="button" data-i="${i}" aria-pressed="false" aria-label="Die ${i + 1}">${cubeHtml('lk' + i)}<span class="keep">Keep</span></button>`).join('')}</div>
    <div class="lres" id="lres" aria-live="polite"></div>
    <div class="actions" id="lact"></div></div>`;
  $('#ltable').innerHTML = Object.entries(LUCKY).map(([k, [a, b]]) => `<span data-k="${k}"><b>${a}</b>${b}</span>`).join('');
  if (!PG) await loadProgress();
  if (parse().a !== 'lucky') return;
  if (!eco()) { $('#lact').innerHTML = `<div class="card"><p class="lead" style="margin:0">Lucky dice needs the latest database update (0019_economy.sql).</p></div>`; return; }
  LK = PG.lucky || null; LK && (LK.keep = [false, false, false]);
  drawLucky(true);
  $('#lboard').onclick = e => {
    const b = e.target.closest('[data-i]'); if (!b || !LK || LK.done || !LK.rerolls) return;
    LK.keep[+b.dataset.i] = !LK.keep[+b.dataset.i]; buzz(15); drawLucky();
  };
}
const LROT = [0, 0, 0];
function drawLucky(spin) {
  $('#lcoins') && ($('#lcoins').innerHTML = coinsHtml(PG.coins) + gemsHtml(PG.gems));
  const left = LK ? LK.plays_left : PG.lucky_left, act = $('#lact'), res = $('#lres');
  if (!act) return;
  document.querySelectorAll('#lboard .ld').forEach((b, i) => {
    const kept = !!(LK && LK.keep && LK.keep[i] && !LK.done);
    b.setAttribute('aria-pressed', kept); b.classList.toggle('kept', kept);
    b.disabled = !LK || LK.done || !LK.rerolls;
    if (spin && LK && !(LK.keep && LK.keep[i])) spinCube($('#lk' + i), LK.dice[i], LROT, i);
  });
  document.querySelectorAll('#ltable [data-k]').forEach(x => x.classList.toggle('on', !!LK && (LK.done ? LK.prize?.kind : LK.preview?.kind) === x.dataset.k));
  if (!LK) {
    res.innerHTML = '';
    act.innerHTML = left > 0 ? `<button class="btn gold" id="lgo" type="button">Roll · ${left} free play${left === 1 ? '' : 's'} left</button>` : `<p class="lead" style="margin:0">That's your 3 plays today. Come back tomorrow!</p>`;
  } else if (LK.done) {
    const p = LK.prize || {}, it = p.item && ITEMS[p.item];
    res.innerHTML = `<b>${esc(LUCKY[p.kind]?.[0] || '')}</b> +${p.coins} coins${p.gems ? ` and +${p.gems} gems` : ''}${it ? ` and a ${esc(it[1].toLowerCase())} ${it[0]}` : ''}`;
    act.innerHTML = left > 0 ? `<button class="btn gold" id="lgo" type="button">Play again · ${left} left</button>` : `<p class="lead" style="margin:0">That's your 3 plays today. Come back tomorrow!</p><a class="sec" href="#/inventory">Your inventory</a>`;
  } else {
    const pv = LK.preview || {};
    res.innerHTML = `<b>${esc(LUCKY[pv.kind]?.[0] || '')}</b> ${pv.kind === 'none' ? `${pv.coins} coins` : esc(LUCKY[pv.kind]?.[1] || '')}${LK.rerolls ? '<small>Tap dice to keep them, then roll the rest.</small>' : ''}`;
    act.innerHTML = `${LK.rerolls ? `<button class="btn" id="lre" type="button">Roll again · ${LK.rerolls} left</button>` : ''}<button class="btn gold" id="lcash" type="button">Cash in</button>`;
  }
  const go1 = $('#lgo'); if (go1) go1.onclick = () => luckyCall(go1, 'lucky_start', {});
  const re = $('#lre'); if (re) re.onclick = () => { if (LK.keep.every(Boolean)) return toast('Let go of at least one die to roll'); luckyCall(re, 'lucky_reroll', {p_id: LK.id, p_keep: LK.keep}); };
  const ca = $('#lcash'); if (ca) ca.onclick = () => luckyCall(ca, 'lucky_cash', {p_id: LK.id});
}
async function luckyCall(btn, fn, args) {
  busy(btn, true, '…');
  if (fn !== 'lucky_cash') beep('roll');
  const {data, error} = await sb.rpc(fn, args);
  if (error) { if (btn.isConnected) busy(btn, false); return toast(errMsg(error), 'err'); }
  // Dice you kept stay kept for the next roll; a new play starts with none kept.
  LK = {...data, keep: fn === 'lucky_start' ? [false, false, false] : LK.keep};
  if (fn === 'lucky_cash') {
    await loadProgress();
    const k = data.prize?.kind;
    if (k === 'sixes' || k === 'triple') { confetti(); beep('win'); buzz([60, 40, 120]); } else { beep(k === 'none' ? 'ok' : 'six'); buzz(40); }
    drawLucky(false);
  } else {
    if (fn === 'lucky_start') { PG.lucky_left = data.plays_left; homeExtras(); }
    drawLucky(true);
  }
}

/* ---------- play against the computer ---------- */
const CPUSET = {game: 'double_six', bots: 1, rules: null, lvl: '2'};
const KAT_LV = {1: 'Easy', 2: 'Medium', 3: 'Hard', friend: 'A friend on this phone'};
function renderCpu() { return renderSetup('cpu'); }
function startCpu() {
  if (!window.CPU || !CPUSET.rules) return go('#/cpu', 'replace');
  const g = GAMES[CPUSET.game], {_g, ...rules} = CPUSET.rules;
  if (g.cpuBots) CPUSET.bots = g.cpuBots(rules);
  const hot = CPUSET.hot ? CPUSET.hot.slice(0, offlineSeats(g, rules) - 1) : null;
  CPU.start({game: g, rules, bots: CPUSET.bots, level: +CPUSET.lvl || 2, friend: !hot && CPUSET.lvl === 'friend', friends: hot, back: hot ? '#/offline/' + g.id : null, me: {id: user.id, name: hot ? CPUSET.me || nameOf(user) : nameOf(user)}, el: app, dice: skinFor(user.id), onFinish: cpuResults});
}
// Kat: how the game was won (or drawn), from the last move.
function katWhy(d, winners) {
  const e = d && d.end, w = winners.length === 1 ? esc(winners[0].name) : '';
  const why = {two: `${w} took them down to two pieces.`, block: `${w} left them with no move.`, mill3: `${w} made three in a row.`,
    resign: `${esc(d && d.name || 'They')} resigned.`, full: 'The board filled up: a draw.', rep: 'The same position came up three times: a draw.',
    quiet: 'Too many moves without a capture: a draw.', agree: 'Both players agreed a draw.'};
  return why[e] || (w ? `${w} wins.` : 'A draw.');
}
function cpuResults({won, players, room, hotseat}) {
  const g = GAMES[room.game], end = OUTCOME.of(room.game, rsRank(players.map(p => ({...p, bot: !hotseat && p.user_id !== user.id}))), hotseat ? null : user.id);
  const {ranked, winners} = end, {tone, head} = rsHead(end), top = ranked[0].score;
  const sub = g.id === 'kat' ? katWhy(CPU.lastData, winners) : rsWhy(end, g, top);
  const off = !!CPUSET.hot, home = (off ? '#/offline/' : '#/cpu/') + CPUSET.game;
  app.innerHTML = `${backLink(home, off ? 'One phone' : 'Vs computer')}<div class="page rsp">
    ${rsHero({game: g, mode: rsMode({cpu: true}), place: hotseat ? `${players.length} players, one phone` : room.game === 'kat' ? `Computer: ${KAT_LV[CPUSET.lvl] || 'Medium'}` : `${CPUSET.bots} computer player${CPUSET.bots === 1 ? '' : 's'}`, tone: hotseat ? 'win' : tone, head: hotseat && end.tie ? 'Draw!' : head, sub, end, enter: true,
      chips: `<button type="button" class="shrl" aria-expanded="false">${SC_IC.info}Rules</button>`, extra: `<p class="shrules" hidden>${esc(g.rulesSummary(room.rules))}</p>`})}
    <section class="card rmp"><button class="btn gold rmbig" id="rm" type="button">${RS_IC.again}<span>Rematch</span></button>
      <p class="small muted">${off ? 'Games on one phone' : 'Practice games'} don't change your coins, level or ranking.</p>
      <div class="row2"><a class="btn soft" href="${home}">${SC_IC.info}<span>Change rules</span></a><a class="btn soft" href="#/play">${RS_IC.lobby}<span>Play friends</span></a></div></section>
    ${rsStats(ranked, g)}</div>`;
  paintAvatars($('.rsp'));
  const rl = $('.rsh .shrl'); if (rl) rl.onclick = () => { const r = $('.rsh .shrules'), o = r.hidden; r.hidden = !o; rl.setAttribute('aria-expanded', o); };
  if (won || hotseat) { confetti(); beep('win'); } else beep('bust');
  guestAfterGame(won);
  $('#rm').onclick = () => startCpu();
}

/* ---------- settings: sound pack and haptics ---------- */
function settingsHtml() {
  const pack = PREF.get('pack', 'classic'), hap = PREF.get('haptics', 'on');
  return `<section class="card setc" style="text-align:left"><h3>Sound and feel</h3>
    <label class="f">Sound</label><div class="chips" id="sso" role="group" aria-label="Sound">${[['on', 'On'], ['off', 'Off']].map(([k, l]) => `<button type="button" class="chip2" data-o="${k}" aria-pressed="${(k === 'on') === sound}">${l}</button>`).join('')}</div>
    <label class="f">Sound pack</label><div class="chips" id="spk" role="group" aria-label="Sound pack">${[['classic', 'Classic'], ['stadium', 'Stadium crowd'], ['quiet', 'Quiet']].map(([k, l]) => `<button type="button" class="chip2" data-p="${k}" aria-pressed="${k === pack}">${l}</button>`).join('')}</div>
    <p class="small muted" style="margin:6px 0 12px">Stadium crowd cheers a double six or a ladder and groans at a cancel or a snake.${PG?.equipped?.sound && PG.equipped.sound !== 'classic' ? ` Right now the ${esc(itemOf('sound', PG.equipped.sound)?.[1] || '')} sounds from your locker are on. Pick "Settings pack" in the locker to use these again.` : ''}</p>
    <label class="f">Vibration</label><div class="chips" id="shp" role="group" aria-label="Vibration">${[['on', 'On'], ['off', 'Off']].map(([k, l]) => `<button type="button" class="chip2" data-h="${k}" aria-pressed="${k === hap}">${l}</button>`).join('')}</div>
    <label class="f" style="margin-top:12px">Tap sound</label><div class="chips" id="stp" role="group" aria-label="Tap sound">${[['on', 'On'], ['off', 'Off']].map(([k, l]) => `<button type="button" class="chip2" data-t="${k}" aria-pressed="${k === PREF.get('tapsound', 'off')}">${l}</button>`).join('')}</div>
    <label class="f" style="margin-top:12px">Notifications</label><div class="chips" id="snt" role="group" aria-label="Notifications">${[['on', 'On'], ['off', 'Off']].map(([k, l]) => `<button type="button" class="chip2" data-n="${k}" aria-pressed="${k === (PUSH.on() ? 'on' : 'off')}">${l}</button>`).join('')}</div>
    <p class="small muted" id="snm" style="margin:6px 0 12px">${PUSH.note()}</p>
    <label class="f">Graphics</label><div class="chips" id="sgx" role="group" aria-label="Graphics">${[['auto', 'Automatic'], ['lite', 'Smooth'], ['full', 'Full detail']].map(([k, l]) => `<button type="button" class="chip2" data-g="${k}" aria-pressed="${k === LITE.pick()}">${l}</button>`).join('')}</div>
    <p class="small muted" style="margin:6px 0 12px">Smooth draws the boards more simply so games run well on older phones. Automatic picks it when this phone needs it${LITE.on() && LITE.pick() === 'auto' ? ', and it is on now' : ''}.</p>
    <label class="f">Language</label><div class="chips" id="slg" role="group" aria-label="Language">${[['en', 'English'], ['ur', 'اردو']].map(([k, l]) => `<button type="button" class="chip2" data-l="${k}" aria-pressed="${k === PREF.get('lang', 'en')}" lang="${k}">${l}</button>`).join('')}</div>
    <div class="actions" style="margin-top:14px"><a class="btn soft" href="#/shop/sound">Open the locker: dice, boards, frames, titles and sounds</a></div></section>`;
}
function bindSettings(root) {
  if (!root) return;
  root.querySelector('#sso').onclick = e => { const b = e.target.closest('[data-o]'); if (!b) return; if ((b.dataset.o === 'on') !== sound) $('#snd').click(); root.querySelectorAll('#sso [data-o]').forEach(x => x.setAttribute('aria-pressed', x === b)); };
  root.querySelector('#spk').onclick = e => { const b = e.target.closest('[data-p]'); if (!b) return; PREF.set('pack', b.dataset.p); root.querySelectorAll('#spk [data-p]').forEach(x => x.setAttribute('aria-pressed', x === b)); beep('six'); setTimeout(() => beep('bust'), 1600); };
  root.querySelector('#shp').onclick = e => { const b = e.target.closest('[data-h]'); if (!b) return; PREF.set('haptics', b.dataset.h); root.querySelectorAll('#shp [data-h]').forEach(x => x.setAttribute('aria-pressed', x === b)); buzz([60, 40, 60]); };
  root.querySelector('#stp').onclick = e => { const b = e.target.closest('[data-t]'); if (!b) return; PREF.set('tapsound', b.dataset.t); root.querySelectorAll('#stp [data-t]').forEach(x => x.setAttribute('aria-pressed', x === b)); };
  root.querySelector('#snt').onclick = async e => {
    const b = e.target.closest('[data-n]'); if (!b || b.disabled) return;
    b.disabled = true;
    const r = b.dataset.n === 'on' ? await PUSH.enable() : await PUSH.disable();
    b.disabled = false;
    if (r) toast(r);
    root.querySelectorAll('#snt [data-n]').forEach(x => x.setAttribute('aria-pressed', x.dataset.n === (PUSH.on() ? 'on' : 'off')));
    const m = root.querySelector('#snm'); if (m) m.textContent = PUSH.note();
  };
  root.querySelector('#sgx').onclick = e => { const b = e.target.closest('[data-g]'); if (!b) return; LITE.set(b.dataset.g); root.querySelectorAll('#sgx [data-g]').forEach(x => x.setAttribute('aria-pressed', x === b)); };
  root.querySelector('#slg').onclick = e => {
    const b = e.target.closest('[data-l]'); if (!b) return;
    PREF.set('lang', b.dataset.l); root.querySelectorAll('#slg [data-l]').forEach(x => x.setAttribute('aria-pressed', x === b));
    if (window.I18N) I18N.set(b.dataset.l);
  };
}

/* ---------- push notifications, through Firebase (0017 and supabase/functions/send-push) ---------- */
const PUSH = (() => {
  const {pushKey: key = '', ...fire} = cfg.firebase || {};
  const SDK = 'https://www.gstatic.com/firebasejs/13.4.0/firebase-';
  const PHONES = 'https://fcm.googleapis.com/v1/phones/'; // how send-push knows an address of Firebase
  const can = () => 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;
  const ios = /iphone|ipad|ipod/i.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  const standalone = () => matchMedia('(display-mode: standalone)').matches || navigator.standalone;
  const reg = () => navigator.serviceWorker.ready;
  const on = () => PREF.get('push', 'off') === 'on' && can() && Notification.permission === 'granted';
  const id = () => PREF.get('pushid', ''); // the Firebase installation id the server has for this browser
  let sdk = null;
  // Firebase is loaded only for players who want notifications.
  const messaging = () => sdk ||= (async () => {
    const [{initializeApp}, m] = await Promise.all([import(SDK + 'app.js'), import(SDK + 'messaging.js')]);
    return {m, at: m.getMessaging(initializeApp(fire))};
  })().catch(e => { sdk = null; throw e; });
  function note() {
    if (!key) return 'Notifications switch on once the game\'s push keys are set up.';
    if (ios && !standalone()) return 'On iPhone, add Game Night to your Home Screen first (Share, then Add to Home Screen), then open it from there.';
    if (!can()) return 'This browser does not support notifications.';
    if (Notification.permission === 'denied') return 'Notifications are blocked for this site. Allow them in your browser settings.';
    return on() ? 'You get "Your turn", invites, match-ready and tournament reminders.' : 'Get "Your turn", invites, match-ready and "starts in 10 minutes" alerts.';
  }
  async function save() {
    const {error} = await sb.rpc('push_subscribe', {p_endpoint: PHONES + id(), p_p256dh: '', p_auth: ''});
    if (error) return error.code === 'PGRST202' ? 'Notifications need the latest database update (0017_push.sql).' : errMsg(error);
    return '';
  }
  async function register() {
    const r = await reg(), {m, at} = await messaging();
    const sub = await r.pushManager.getSubscription();
    if (sub && !id()) {
      // From before Firebase. It has another key, and Firebase would take it for its own.
      await sb.rpc('push_unsubscribe', {p_endpoint: sub.endpoint});
      await sub.unsubscribe();
    }
    // Firebase remembers for days that it registered, also when the browser has dropped it since.
    if (!sub || !id()) await m.unregister(at).catch(() => {});
    const got = await new Promise((ok, no) => {
      setTimeout(no, 15000, new Error('Firebase gave no answer'));
      m.onRegistered(at, ok);
      m.register(at, {vapidKey: key, serviceWorkerRegistration: r}).catch(no);
    });
    PREF.set('pushid', got);
  }
  async function enable() {
    if (!sb || !user) return 'Sign in first';
    if (!key || !can() || (ios && !standalone())) return note();
    try {
      const perm = await Notification.requestPermission();
      if (perm !== 'granted') return 'Notifications were not allowed';
      await register();
      const err = await save(); if (err) return err;
      PREF.set('push', 'on'); return 'Notifications are on';
    } catch (e) { return 'Could not switch on notifications: ' + (e.message || e); }
  }
  async function forget() {
    try {
      if (!can()) return;
      const sub = await (await reg()).pushManager.getSubscription();
      const address = id() ? PHONES + id() : sub && sub.endpoint;
      if (address && sb && user) await sb.rpc('push_unsubscribe', {p_endpoint: address});
      if (sub) await sub.unsubscribe(); // nothing comes in from here on
      if (id()) { PREF.set('pushid', ''); messaging().then(({m, at}) => m.unregister(at)).catch(() => {}); } // signing out doesn't wait for it
    } catch (e) {}
  }
  async function disable() { await forget(); PREF.set('push', 'off'); PREF.set('pushask', 'off'); return 'Notifications are off'; }
  // Should the game offer notifications on this phone? 'ask' (the phone can ask), 'ios' (iPhone: install the app first),
  // 'blocked' (said no to the phone before) or '' (already on, switched off in Settings, or not possible here).
  function offer() {
    if (!key || !sb || !user || on() || PREF.get('pushask', '') === 'off') return '';
    if (ios && !standalone()) return 'ios';
    if (!can()) return '';
    return Notification.permission === 'denied' ? 'blocked' : 'ask';
  }
  // After sign-in, make sure this phone is still saved for this player (phones renew their push address now and then),
  // and move one from before Firebase over to it.
  async function sync() {
    if (!on() || !key || !sb || !user) return;
    enable();
  }
  return {on, note, enable, disable, forget, sync, offer};
})();
// Asking players to turn on notifications. Never on the first launch: only after a game they've just played or when
// they join a tournament, at most once a session and three times in all, three days apart, and never once they've said
// no to the phone or switched notifications off in Settings. The inbox shows a quieter card for the same thing.
const PUSHASK = {
  shown: false,
  st() { try { return JSON.parse(PREF.get('pushask_st', '{}')) || {}; } catch (e) { return {}; } },
  due() {
    const k = PUSH.offer(), s = this.st();
    if ((k !== 'ask' && k !== 'ios') || this.shown || isGuest() || (s.n || 0) >= 3 || Date.now() - (s.at || 0) < 3 * 864e5) return '';
    return k;
  },
};
const PUSH_WHAT = "when it's your turn, when a friend invites you, and when your tournament match is ready";
function pushAsk(lead) {
  const k = PUSHASK.due(); if (!k || $('.overlay')) return;
  PUSHASK.shown = true; const st = PUSHASK.st(); PREF.set('pushask_st', JSON.stringify({n: (st.n || 0) + 1, at: Date.now()}));
  const later = '<p class="small muted" style="margin:10px 0 0">You can change this any time in <a href="#/settings">Settings</a>.</p>';
  const s = sheet(k === 'ios'
    ? `<div class="upg"><div class="gicon">${ICONS.bell}</div><h2>Get notifications on your iPhone</h2>
      <p class="lead">iPhone sends game notifications to the installed app only. Tap <b>Share</b>, then <b>Add to Home Screen</b>, open Game Night from your Home Screen and turn on notifications in Settings.</p>
      <div class="actions"><button class="btn gold" type="button" data-ok>Got it</button></div></div>`
    : `<div class="upg"><div class="gicon">${ICONS.bell}</div><h2>${esc(lead || 'Never miss your turn')}</h2>
      <p class="lead">Turn on notifications and your phone tells you ${PUSH_WHAT}, even when the game is closed.</p>
      <div class="actions"><button class="btn gold" type="button" data-on>Turn on notifications</button><button class="sec" type="button" data-ok>Not now</button></div>${later}</div>`);
  $('[data-ok]', s.el).onclick = () => s.close();
  const b = $('[data-on]', s.el);
  if (b) b.onclick = async () => {
    busy(b, true, 'Turning on…');
    const r = await PUSH.enable();
    s.close();
    if (PUSH.on()) toast("Notifications are on. We'll tell you when it's your turn.", 'ok');
    else if (typeof Notification !== 'undefined' && Notification.permission === 'denied') toast('Notifications stay off. You can allow them later in your phone settings.');
    else if (r) toast(r);
  };
}
// The card at the top of the inbox: the same offer, for players who open the bell.
function pushCard() {
  const k = PUSH.offer(); if (!k || isGuest()) return '';
  if (Date.now() - (+PREF.get('pushcard_x', 0) || 0) < 14 * 864e5) return '';
  const t = k === 'ios' ? 'To get these on your iPhone, add Game Night to your Home Screen (Share, then Add to Home Screen) and open it from there.'
    : k === 'blocked' ? 'Notifications are blocked for Game Night. Allow them in your phone or browser settings to get these on your phone too.'
    : 'Get these on your phone too, even when the game is closed.';
  return `<div class="npush" id="npush"><span class="nic n-news">${ICONS.bell}</span><p>${t}</p>${k === 'ask' ? '<button class="btn gold" type="button" id="npon">Turn on</button>' : ''}<button class="x" type="button" id="npx" aria-label="Hide this">×</button></div>`;
}
function bindPushCard() {
  const c = $('#npush'); if (!c) return;
  $('#npx').onclick = () => { PREF.set('pushcard_x', Date.now()); c.remove(); };
  const b = $('#npon');
  if (b) b.onclick = async () => {
    busy(b, true, '…');
    const r = await PUSH.enable();
    if (PUSH.on()) { c.remove(); toast('Notifications are on', 'ok'); return; }
    busy(b, false);
    const n = pushCard(); if (n) { c.outerHTML = n; bindPushCard(); } else c.remove();
    if (r) toast(r);
  };
}
if ('serviceWorker' in navigator) navigator.serviceWorker.addEventListener('message', e => { if (e.data && typeof e.data.go === 'string' && e.data.go.startsWith('#/')) go(e.data.go); });

/* ---------- one way to start every game: pick the game, set the rules, then play Friendly or for coins ---------- */
// The same screen for a new room (#/new/<game>, #/play), quick match and ranked (#/quick, #/quick/ranked) and practice (#/cpu).
const SETUP = {game: 'double_six', rules: null, mode: 'friendly', stake: 50, name: ''};
// Coin tables, from 100 up to 5 million coins (0059). Before 0059 only the old ones up to 500 exist.
const TABLES = [100, 500, 1000, 5000, 25000, 100000, 500000, 1000000, 5000000];
let ENTRY = TABLES;
// Game settings from the admin panel (0060, app_config -> games): which ways to play each game shows, its open coin
// tables, the free table, and its quick match and ranked rules. Without them, everything is open with the standard rules.
const GSET = g => CTL.c?.games?.[g] || null;
const modeOn = (g, m) => { const s = GSET(g); return !s || !s.modes || s.modes[m] !== false; };
const tablesOf = g => { const s = GSET(g); return s && Array.isArray(s.tables) ? s.tables : ENTRY; };
const freeOn = g => { const s = GSET(g); return !s || s.free !== false; };
// Tournament entry fees from the admin panel (0062). Before it: the old fixed fees, free allowed, 70% to the champion.
const tfeesOf = g => { const s = GSET(g); return s && Array.isArray(s.tfees) ? s.tfees : STAKES.filter(v => v > 0); };
const tfreeOn = g => { const s = GSET(g); return !s || s.tfree !== false; };
const tSplit = g => { const s = GSET(g); return s && s.tsplit > 0 ? s.tsplit : 70; };
const tSplitText = (g, ko) => ko ? (tSplit(g) >= 100 ? 'The champion takes the whole pot.' : `The champion takes ${tSplit(g)}% of the pot and the runner-up ${100 - tSplit(g)}%.`) : 'The winner takes the whole pot.';
// Entry fee: one row with the fee picked, which opens the table page with Free (when open) and each open fee.
// Fees above the wallet are locked there. onPick(v) runs with the fee chosen.
const feeList = (g, cur) => { const list = [...(tfreeOn(g) ? [0] : []), ...tfeesOf(g)]; if (cur != null && !list.includes(cur)) list.push(cur); return list.sort((a, b) => a - b); };
const feeSub = v => v ? `Entry fee ${COIN}${fmtK(v)}<i>·</i>Pot grows` : 'Free to enter';
function feeTiles(g, cur, id) { return tableRow(cur || 0, {id, sub: feeSub, freeName: 'Free tournament'}); }
function feePick(g, cur, have, onPick) {
  return pickTable({title: 'Entry fee', note: 'Everyone pays this to join. The pot grows with every player.', gid: g, list: feeList(g, cur), cur, have, lockAs: 'dis',
    big: () => ['Pot', null], entryLabel: 'Entry fee', freeWin: ['Pot', 'None'],
    cta: v => [v ? 'Use this entry fee' : 'Make it free', v ? `${tableName(v)} · ${COIN}${fmtShort(v)} each` : 'Free to enter'], onPick});
}
// The server cleans these rules, so they're complete. Without settings: the standard rules, which have no gem re-rolls.
const matchRules = (g, kind) => { const s = GSET(g), r = s && s[kind]; if (r && Object.keys(r).length) return r; const {reroll, ...d} = GAMES[g].defaults; return d; };
const fmtK = n => n >= 1e12 ? (n / 1e12) + 'T' : n >= 1e9 ? (n / 1e9) + 'B' : n >= 1e6 ? (n / 1e6) + 'M' : n >= 1e3 ? (n / 1e3) + 'K' : String(n);
const ECO_IC = {
  chest: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3.5 10.5h17V19a1.5 1.5 0 0 1-1.5 1.5H5A1.5 1.5 0 0 1 3.5 19z"/><path d="M3.5 10.5V8a4.5 4.5 0 0 1 4.5-4.5h8A4.5 4.5 0 0 1 20.5 8v2.5"/><rect x="10" y="9" width="4" height="4.5" rx="1"/><path d="M8 3.8v6.7M16 3.8v6.7"/></svg>',
  cart: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 4h2.5l2.2 10.5a1.5 1.5 0 0 0 1.5 1.2h8.3a1.5 1.5 0 0 0 1.5-1.1L21 8H6.3"/><circle cx="9.5" cy="19.5" r="1.5"/><circle cx="17.5" cy="19.5" r="1.5"/></svg>',
  goals: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="4" y="3.5" width="16" height="17" rx="2.5"/><path d="M8 8.5l1.4 1.4L12 7.3M8 14.5l1.4 1.4 2.6-2.6M14.5 9h2.5M14.5 15h2.5"/></svg>',
  mail: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="3" y="9" width="18" height="12" rx="2"/><path d="M12 9v12M3 13h18"/><path d="M12 9c-2-4-7-5-7-2 0 1.5 3 2 7 2zM12 9c2-4 7-5 7-2 0 1.5-3 2-7 2z"/></svg>',
  lock: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="5" y="10.5" width="14" height="10" rx="2.2"/><path d="M8.5 10.5V8a3.5 3.5 0 0 1 7 0v2.5"/></svg>'
};
function renderSetup(kind, arg) {
  const cpu = kind === 'cpu', quick = kind === 'quick', room = kind === 'room';
  const list = Object.values(GAMES).filter(x => !quick || !x.casual);
  let gid = room ? (GAMES[arg] ? arg : SETUP.game) : quick ? QS.game : CPUSET.game;
  if (!GAMES[gid] || !list.some(x => x.id === gid)) gid = list[0].id;
  const g = GAMES[gid];
  if (room) { if (!SETUP.rules || SETUP.rules._g !== gid) SETUP.rules = {...g.defaults, _g: gid}; SETUP.game = gid; }
  if (quick) { QS.game = gid; if (arg === true) SETUP.qmode = 'ranked'; else if (arg === false && SETUP.qmode === 'ranked') SETUP.qmode = 'friendly'; }
  if (cpu) { CPUSET.game = gid; if (!CPUSET.rules || CPUSET.rules._g !== gid) CPUSET.rules = {...g.defaults, _g: gid}; delete CPUSET.rules.reroll; }
  const title = room ? 'New room' : quick ? (SETUP.qmode === 'ranked' ? 'Ranked match' : 'Quick match') : 'Practice';
  const ids = room ? {form: 'nf', go: 'cb', games: ''} : quick ? {form: 'qform', go: 'qf', games: ' qgames'} : {form: 'cf', go: 'cs', games: ' cpug'};
  const card = x => { const on = x.id === gid; const inner = `<span class="sgart">${x.art || ''}</span><b>${esc(x.title)}${betaTag(x)}</b><small class="sgl" data-lline="${x.id}" data-lk="${kind}">${liveLine(x.id, kind)}</small>`;
    return room ? `<a class="sg" href="#/new/${x.id}" data-g="${x.id}" aria-current="${on}">${inner}</a>` : `<button type="button" class="sg" data-g="${x.id}" aria-pressed="${on}">${inner}</button>`; };
  app.innerHTML = `${backLink()}<form class="setup" id="${ids.form}" novalidate>
    <div class="suh"><h1 class="sech">${title}</h1><a class="wallink" href="#/wallet" id="suw" aria-label="Wallet"></a></div>
    <section class="sus"><div class="sush"><i>1</i><b>Game</b></div><div class="sugames${ids.games}" role="group" aria-label="Game">${list.map(card).join('')}</div>${room ? `<label class="f sunm">Room name<input class="in" id="rn" maxlength="40" value="${esc(SETUP.name || nameOf(user) + "'s room")}"></label>
      <div class="field supub"><b>Who can join</b>${pubChips(SETUP.pub !== false, 'npub')}<small class="muted" id="npubn">${pubNote(SETUP.pub !== false)}</small></div>` : ''}</section>
    <section class="sus"><div class="sush"><i>2</i><b>Rules</b></div><div id="re" class="sure"></div></section>
    <section class="sus"><div class="sush"><i>3</i><b>${cpu ? 'Who you play' : 'Play for'}</b></div><div class="sumodes" id="sumodes"></div><div id="sustake"></div></section>
    <div class="sucta"><div id="nx"></div><button class="btn gold" id="${ids.go}" type="submit"></button><small class="muted" id="sunote"></small></div></form>`;
  const wal = () => { const w = $('#suw'); if (w) w.innerHTML = PG ? coinsHtml(PG.coins) + (eco() ? gemsHtml(PG.gems) : '') : ''; };
  wal();
  // 1. game: rooms change the address, the others redraw in place.
  if (!room) $('.sugames').onclick = e => { const b = e.target.closest('[data-g]'); if (!b) return; if (quick) QS.game = b.dataset.g; else CPUSET.game = b.dataset.g; renderSetup(kind, quick ? (SETUP.qmode === 'ranked') : null); };
  if (room) $('#npub').onclick = e => { const b = e.target.closest('[data-pub]'); if (!b) return; SETUP.pub = b.dataset.pub === '1'; $('#npub').querySelectorAll('[data-pub]').forEach(x => x.setAttribute('aria-pressed', x === b)); $('#npubn').textContent = pubNote(SETUP.pub); };
  // 2. rules
  const re = $('#re');
  if (quick && g.levels) {
    // Snakes and ladders: pick the board. Quick match only pairs players on the same board.
    if (!g.levels.some(l => l[0] === QS.level)) QS.level = g.defaults.level;
    const lv = () => { re.innerHTML = `<div class="field"><b>Board</b><div class="seg" role="group" aria-label="Board">${g.levels.map(([v, l]) => `<button type="button" data-lv="${v}" aria-pressed="${v === QS.level}">${l}</button>`).join('')}</div><small class="muted" style="display:block;margin-top:6px">${esc(g.levelNote(QS.level))}</small></div><p class="sufix">${esc(g.rulesSummary({...g.defaults, level: QS.level}))}</p><p class="small muted" style="margin:6px 0 0">You only meet players who picked the same board, so the match is fair.</p>`; };
    lv(); re.onclick = e => { const b = e.target.closest('[data-lv]'); if (b) { QS.level = b.dataset.lv; lv(); } };
  } else if (quick) { re.innerHTML = `<p class="sufix">${esc(g.rulesSummary(g.defaults).replace(/ · \d re-rolls?/, ''))}</p><p class="small muted" style="margin:6px 0 0">Everyone in quick match and ranked plays the standard rules, so the match is fair.</p>`; }
  else if (cpu) {
    re.innerHTML = gid === 'kat' ? `<div class="field"><b>Play against</b><div class="chips cpul" role="group" aria-label="Play against">${Object.entries(KAT_LV).map(([k, t]) => `<button type="button" data-l="${k}" aria-pressed="${k === CPUSET.lvl}">${k === 'friend' ? 'A friend' : t}</button>`).join('')}</div><small class="muted">${CPUSET.lvl === 'friend' ? 'Pass the phone: you play Light, your friend plays Dark.' : 'The computer plays Dark. You go first with Light.'}</small></div><div id="cre"></div>`
      : g.cpuBots ? '<div id="cre"></div>' : `<div class="field"><b>Computer players</b><div class="chips cpub" role="group" aria-label="Computer players">${[1, 2, 3].map(n => `<button type="button" data-b="${n}" aria-pressed="${n === CPUSET.bots}">${n}</button>`).join('')}</div></div><div id="cre"></div>`;
    if (gid === 'kat') $('.cpul').onclick = e => { const b = e.target.closest('[data-l]'); if (b) { CPUSET.lvl = b.dataset.l; renderSetup(kind); } };
    else if ($('.cpub')) $('.cpub').onclick = e => { const b = e.target.closest('[data-b]'); if (b) { CPUSET.bots = +b.dataset.b; $('.cpub').querySelectorAll('[data-b]').forEach(x => x.setAttribute('aria-pressed', x === b)); } };
    const {_g, ...r} = CPUSET.rules;
    g.bindRulesEditor($('#cre'), r, nr => { CPUSET.rules = {...nr, _g: gid}; }, {noReroll: true});
  } else {
    const {_g, ...r} = SETUP.rules;
    g.bindRulesEditor(re, r, nr => { SETUP.rules = {...nr, _g: gid}; });
  }
  // 3. Friendly, coins or ranked.
  const noCoins = !eco() ? 'Needs the latest update' : isGuest() ? 'Save your progress first' : '';
  const modes = cpu ? [['practice', gid === 'kat' && CPUSET.lvl === 'friend' ? '🤝' : '🤖', 'Practice', gid === 'kat' && CPUSET.lvl === 'friend' ? 'No coins, no leaderboard. Two players, one phone.' : 'No coins, no leaderboard. Just you and the computer.']]
    : [['friendly', '🤝', 'Friendly', quick ? 'No coins at stake. A win still pays 25 coins.' : 'No coins at stake. Every game still pays coins and XP.'],
       ['coins', '🪙', 'Coin table', noCoins || 'Everyone puts in an entry. The winner takes the pot.'],
       ...(quick ? [['ranked', '🏅', 'Ranked', 'Win +25 points, lose −15. Climb the tiers.']] : [])];
  let mode = cpu ? 'practice' : quick ? (SETUP.qmode || 'friendly') : SETUP.mode;
  if (mode === 'coins' && noCoins) mode = 'friendly';
  const drawModes = () => {
    $('#sumodes').innerHTML = modes.map(([k, ic, t, d]) => { const off = k === 'coins' && noCoins, lk = (k === 'ranked' && isGuest()) || (k === 'coins' && isGuest() && eco());
      return `<button type="button" class="sum${lk ? ' lk' : ''}" data-m="${k}" aria-pressed="${k === mode}"${off && !lk ? ' disabled' : ''}><span class="smi">${lk ? ECO_IC.lock : ic}</span><b>${t}</b><small>${esc(d)}</small></button>`; }).join('');
    const st = $('#sustake');
    if (mode === 'coins') {
      const have = PG ? PG.coins : 0, n = quick ? 2 : 0;
      if (!ENTRY.includes(SETUP.stake) || SETUP.stake > have) SETUP.stake = ENTRY.filter(v => v <= have).pop() || ENTRY[0];
      st.innerHTML = `<div class="field"><b>Entry</b><div class="entries" role="group" aria-label="Coins each player puts in">${ENTRY.map(v => `<button type="button" class="ent" data-st="${v}" aria-pressed="${v === SETUP.stake}"${v > have ? ' disabled' : ''}><span>${COIN}<b>${v}</b></span><small>${n ? `Win ${v * n}` : `Win ${v * 2}+`}</small></button>`).join('')}</div>
        <p class="small muted" style="margin:8px 0 0">${n ? `You and your opponent each put in ${SETUP.stake} coins. The winner takes ${SETUP.stake * 2}. You only meet players at the same entry.` : `Everyone puts in ${SETUP.stake} coins when the game starts. With 2 players the winner takes ${SETUP.stake * 2}, with 4 it's ${SETUP.stake * 4}. A tie splits the pot.`}${have < ENTRY[0] ? ' You need more coins: get a free top-up in your wallet, or claim rewards in Activities.' : ''}</p></div>`;
    } else st.innerHTML = '';
    const go = $('#' + ids.go);
    go.innerHTML = cpu ? `${ICONS.play} Start practice` : quick ? (mode === 'ranked' ? `${ICONS.medal} Find a ranked match` : `${ICONS.bolt} Find a player${mode === 'coins' ? ` · ${COIN}${SETUP.stake}` : ''}`)
      : `Create room${mode === 'coins' ? ` · ${COIN}${SETUP.stake} entry` : ' · Friendly'}`;
    go.disabled = mode === 'coins' && (!PG || PG.coins < SETUP.stake);
    $('#sunote').textContent = quick ? (mode === 'ranked' ? 'Ranked is always free to play.' : 'If nobody is free in 30 seconds, you can play the computer instead.') : room ? 'You can still change the rules and the entry in the lobby.' : '';
  };
  drawModes();
  $('#sumodes').onclick = e => {
    const b = e.target.closest('[data-m]'); if (!b) return;
    if (b.classList.contains('lk')) return upgradeSheet(b.dataset.m === 'ranked' ? 'Save your progress to play ranked.' : 'Save your progress to play for coins.');
    if (b.disabled) return;
    mode = b.dataset.m; if (quick) SETUP.qmode = mode; else if (room) SETUP.mode = mode;
    if (quick) history.replaceState(history.state, '', mode === 'ranked' ? '#/quick/ranked' : '#/quick');
    if (quick) document.querySelectorAll('.sbt, .suh .sech').forEach(h => { if (h.textContent.trim()) h.textContent = mode === 'ranked' ? 'Ranked match' : 'Quick match'; });
    drawModes();
  };
  $('#sustake').onclick = e => { const b = e.target.closest('[data-st]'); if (!b || b.disabled) return; SETUP.stake = +b.dataset.st; drawModes(); };
  $('#' + ids.form).onsubmit = async e => {
    e.preventDefault(); const btn = $('#' + ids.go); if (btn.disabled) return;
    if (cpu) return go('#/cpu/play');
    if (quick) { QS.stake = mode === 'coins' ? SETUP.stake : 0; return findMatch(gid, mode === 'ranked', btn); }
    busy(btn, true, 'Creating…');
    SETUP.name = $('#rn').value;
    const {_g, ...rules} = SETUP.rules;
    const {data, error} = await sb.rpc('room_create', {p_game: gid, p_name: $('#rn').value, p_rules: rules});
    if (error) { busy(btn, false); $('#nx').innerHTML = `<div class="err">${esc(errMsg(error))}</div>`; return; }
    const pub = SETUP.pub !== false;
    if (mode === 'coins' || pub) {
      const {data: r} = await sb.from('game_rooms').select('id').eq('code', data).maybeSingle();
      if (mode === 'coins') {
        const {error: e2} = r ? await sb.rpc('room_set_stake', {p_room: r.id, p_stake: SETUP.stake}) : {error: {message: 'Room not found'}};
        if (e2) toast(`Room made as a friendly table: ${errMsg(e2)}`, 'err');
      }
      // Before 0032 is run, every room stays invite-only.
      if (pub && r) { const {error: e3} = await sb.rpc('room_set_public', {p_room: r.id, p_public: true}); if (e3 && !missing(e3)) toast(`Room made invite-only: ${errMsg(e3)}`, 'err'); }
    }
    go('#/room/' + data, 'replace');
  };
  if (!PG) loadProgress().then(() => { if ($('#' + ids.form)) { wal(); if (!cpu) renderSetup(kind, quick ? SETUP.qmode === 'ranked' : arg); } });
  liveLoad(true);
}

/* ---------- a new room: Play -> Choose a game -> New room -> (Customize rules) -> lobby ---------- */

// The game most people are playing right now gets the Popular tag. Nobody online: no tag.
function popularGame() {
  let best = '', n = 0;
  for (const x of Object.values(GAMES)) { const s = liveStat(x.id); if (s.ready && s.online > n) { n = s.online; best = x.id; } }
  return best;
}
/* ---------- the game page: every game on its own table, side by side, that you swipe through like the tables ----------
   One page for every place a game is picked: Play (a new room), Quick match, Vs computer, Offline and New tournament,
   and over the club challenge form. The game in the middle is the choice; its button opens the next screen. */
// Each game's felt, a few words that say what it is, and whether its board lies flat on the table (dice stand up).
const GAME_LOOK = {
  double_six: {c1: '#e0564b', c2: '#5c1119', tag: 'Roll doubles, chase the target', flat: false},
  snakes: {c1: '#5cbf74', c2: '#164a2a', tag: 'Race to square 100', flat: true},
  carrom: {c1: '#e2ad62', c2: '#6a3a12', tag: 'Pocket your colour, cover the queen', flat: true},
  kat: {c1: '#6f9be0', c2: '#1b2c63', tag: 'Line up three, take a piece', flat: true}
};
const gameLook = g => GAME_LOOK[g.id] || {c1: '#9b7bff', c2: '#3a1f8f', tag: '', flat: false};
// A wooden table seen from the front with the game's felt on top and a lamp's light on it. The game sits on the felt.
let GS_N = 0;
function gameScene(L) {
  const n = ++GS_N, id = s => `gs${n}${s}`;
  return `<svg class="gart" viewBox="0 0 240 150" aria-hidden="true"><defs>
    <radialGradient id="${id('f')}" cx="50%" cy="30%" r="80%"><stop offset="0" stop-color="${L.c1}"/><stop offset=".7" stop-color="${L.c2}"/><stop offset="1" stop-color="#000" stop-opacity=".6"/></radialGradient>
    <linearGradient id="${id('r')}" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#d9a066"/><stop offset=".55" stop-color="#8e5527"/><stop offset="1" stop-color="#4a250f"/></linearGradient>
    <linearGradient id="${id('e')}" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#6b3815"/><stop offset="1" stop-color="#2c1408"/></linearGradient>
    <radialGradient id="${id('l')}" cx="50%" cy="45%" r="50%"><stop offset="0" stop-color="#fff6d8" stop-opacity=".34"/><stop offset="1" stop-color="#fff6d8" stop-opacity="0"/></radialGradient></defs>
    <ellipse cx="120" cy="140" rx="116" ry="9" fill="#000" opacity=".4"/>
    <path d="M30 128v10M210 128v10" stroke="#2c1408" stroke-width="7" stroke-linecap="round"/>
    <path d="M40 30H200L236 116H4Z" fill="url(#${id('r')})"/><path d="M4 116H236V128H4Z" fill="url(#${id('e')})"/>
    <path d="M4 116H236" stroke="#f2c58e" stroke-opacity=".5" stroke-width="1.2"/>
    <path d="M50 37H190L220 110H20Z" fill="url(#${id('f')})" stroke="rgba(0,0,0,.45)" stroke-width="2"/>
    <path d="M57 42H183L210 105H30Z" fill="none" stroke="#fff" stroke-opacity=".14" stroke-width="1.1" stroke-dasharray="3 4"/>
    <ellipse cx="120" cy="72" rx="92" ry="34" fill="url(#${id('l')})"/></svg>`;
}
// What the strip under each game says, by the screen the page is for. Live numbers fill in as they come.
const gameNums = (g, kind) => {
  const live = (lbl, k) => `<span><small>${lbl}</small><b data-live="${k}" data-lg="${g.id}">–</b></span>`;
  const fact = (lbl, v) => `<span><small>${lbl}</small><b>${v}</b></span>`;
  return kind === 'cpu' ? [fact('Against', 'Computer'), fact('Coins', 'None')]
    : kind === 'offline' ? [fact('Players', 'One phone'), fact('Internet', 'Not needed')]
    : [live('Online', 'online'), kind === 'quick' ? live('Searching', 'search') : kind === 'room' ? live('Open rooms', 'open') : live('In games', 'play')];
};
function gameSlide(g, kind, on, pos) {
  const L = gameLook(g), [a, b] = gameNums(g, kind);
  return `<button type="button" class="tsl gsl${on ? ' on' : ''}${pos ? ' ' + pos : ''}" style="--t1:${L.c1};--t2:${L.c2}" data-v="${g.id}" aria-pressed="${on}" aria-label="${esc(g.title)}">
    <span class="tshd"><span class="tsnm"><b>${esc(g.title)}</b><small>${esc(L.tag)}</small></span>${g.beta ? '<span class="gsbeta">Beta</span>' : ''}</span>
    <span class="tstb gstb">${gameScene(L)}<span class="gsga${L.flat ? ' flat' : ''}">${g.art || ''}</span></span>
    <span class="tsnums">${a}<i aria-hidden="true"></i>${b}</span><span class="tspop" data-pop="${g.id}" hidden>Popular</span></button>`;
}
// The games each screen offers.
const PICK = {room: ['#/new/', 'Pick a game to start'], quick: ['#/quick/', 'Pick a game, then a table'], cpu: ['#/cpu/', 'Pick a game to practise'],
  offline: ['#/offline/', 'Pass one phone around. No internet needed once a game starts.'], tournament: ['#/tnew/', 'Pick the game for your tournament']};
const PICK_TITLE = {room: 'Choose a game', quick: 'Quick match', cpu: 'Vs computer', offline: 'Play on one phone', tournament: 'New tournament'};
const PICK_GO = {room: ['Next', 'Set up your room'], quick: ['Next', 'Choose your table'], cpu: ['Next', 'Pick who you play'],
  offline: ['Next', 'Add the players'], tournament: ['Next', 'Set up your tournament'], club: ['Choose this game', 'For the club match']};
const pickList = kind => Object.values(GAMES).filter(x => kind === 'quick' || kind === 'club' ? !x.casual && (kind === 'club' || modeOn(x.id, 'quick') || modeOn(x.id, 'ranked'))
  : kind === 'offline' ? modeOn(x.id, 'cpu') : kind === 'tournament' ? modeOn(x.id, 'tournament') : modeOn(x.id, kind));
// Draws the games into el. o: kind, cur, onMove(g), onTap(g). Returns the deck ({get, redraw}).
function gameDeck(el, o) {
  const list = pickList(o.kind);
  return tableDeck(el, {list: list.map(x => x.id), cur: o.cur, noun: 'game', slide: (v, on, pos) => gameSlide(GAMES[v], o.kind, on, pos), onMove: o.onMove, onTap: o.onTap});
}
const goBtn = (kind, g) => { const [a, b] = PICK_GO[kind]; return `<b>${esc(a)}</b><small>${esc(g ? `${g.title} · ${b}` : b)}</small>`; };
function renderPickGame(kind = 'room') {
  const cur = kind === 'quick' ? QS.game : kind === 'cpu' || kind === 'offline' ? CPUSET.game : kind === 'tournament' ? TSET.game : SETUP.game, [to, sub] = PICK[kind];
  const list = pickList(kind);
  app.innerHTML = `${backLink()}<div class="tpage tpgp" id="gp">
    <div class="tph"><h1 class="sech">${PICK_TITLE[kind]}</h1>${kind === 'quick' || kind === 'room' ? '<a class="wallink" href="#/wallet" id="suw" aria-label="Wallet"></a>' : ''}</div>
    <p class="tpnote">${list.length ? sub : 'No games are open for this right now. Check back soon.'}</p>
    <div class="tpd" id="gpd"></div>
    ${list.length ? '<div class="sucta tpcta"><button class="btn gold nrgo" id="gpgo" type="button"></button></div>' : ''}</div>`;
  if ($('#suw') && PG) $('#suw').innerHTML = coinsHtml(PG.coins) + (eco() ? gemsHtml(PG.gems) : '');
  if (!list.length) return;
  const paint = v => { $('#gpgo').innerHTML = goBtn(kind, GAMES[v]); };
  const deck = gameDeck($('#gpd'), {kind, cur, onMove: paint, onTap: () => $('#gpgo').click()});
  paint(deck.get());
  $('#gpgo').onclick = () => go(to + deck.get());
  paintLive(); liveLoad(true);
}
// The game page over a form (the club challenge). o: cur, title, onPick(gid).
function pickGame(o) {
  const s = sheet(`<div class="tpage tpov tpgp"><div class="tph"><h2 class="sech">${esc(o.title || 'Choose a game')}</h2></div><div class="tpd" id="gpd"></div>
    <div class="sucta tpcta"><button class="btn gold nrgo" id="gpgo" type="button"></button></div></div>`);
  s.el.classList.add('tpo');
  const btn = s.el.querySelector('#gpgo'), paint = v => { btn.innerHTML = goBtn('club', GAMES[v]); };
  const deck = gameDeck(s.el.querySelector('#gpd'), {kind: 'club', cur: o.cur, onMove: paint, onTap: () => btn.click()});
  paint(deck.get()); paintLive();
  btn.onclick = () => { s.close(); o.onPick(deck.get()); };
  return s;
}
// The row on a form that shows the game you picked and opens the game page.
const gameRow = (g, id) => { const L = gameLook(g);
  return `<button type="button" class="tpk gpk" id="${id}" style="--t1:${L.c1};--t2:${L.c2}"><span class="nrart">${g.art || ''}</span>
    <span class="tpkt"><b>${esc(g.title)}</b><small>${esc(L.tag)}</small></span><span class="tpkch" aria-label="Change the game">${DECK_ARROW(1)}</span></button>`; };
// The rules of a game in a pop-up, for the New room screen and the lobby. Nothing changes until Save rules.
function rulesSheet(g, rules, onSave, opts = {}) {
  let r = {...rules};
  const s = sheet(`<div class="rsh"><h2>Customize rules</h2><p class="rshg"><span class="rsha">${g.art || ''}</span>${esc(g.title)}</p><div class="rsx" id="rsx"></div><button class="btn gold" id="rsv" type="button">Save rules</button></div>`);
  g.bindRulesEditor(s.el.querySelector('#rsx'), r, nr => { r = nr; }, opts);
  s.el.querySelector('#rsv').onclick = () => { s.close(); onSave({...r}); };
  return s;
}
const rulesRow = (g, rules, btnId) => `<div class="rrow"><span class="rri">${SWI.rules}</span><span class="rrs"><small>Rules</small><b>${esc(g.rulesSummary(rules))}</b></span>${btnId ? `<button class="tbtn rrb" id="${btnId}" type="button">Customize</button>` : ''}</div>`;
// Step 3: the chosen game, who can join, what you play for, and the rules in one line.
function renderNewRoom(gid) {
  if (!modeOn(gid, 'room')) return renderPickGame('room');
  const g = GAMES[gid], ENTRY = tablesOf(gid);
  if (!SETUP.rules || SETUP.rules._g !== gid) SETUP.rules = {...g.defaults, _g: gid};
  SETUP.game = gid;
  const noCoins = !eco() ? 'Needs the latest update' : isGuest() ? 'Save your progress first' : !ENTRY.length ? 'No coin tables right now' : '';
  let mode = SETUP.mode === 'coins' && !noCoins ? 'coins' : 'friendly';
  const rules = () => { const {_g, ...r} = SETUP.rules; return r; };
  app.innerHTML = `${backLink('#/play')}<form class="setup nr" id="nf" novalidate>
    <div class="suh"><h1 class="sech">New room</h1><a class="wallink" href="#/wallet" id="suw" aria-label="Wallet"></a></div>
    <section class="sus"><div class="sush"><i>1</i><b>Selected game</b></div>
      <div class="nrg"><span class="nrart">${g.art || ''}</span><span class="nrt"><b>${esc(g.title)}${betaTag(g)}</b><small>${esc(g.blurb || '')}</small></span><a class="tbtn nrch" href="#/play">Change</a></div>
      <label class="nrname"><input class="in" id="rn" maxlength="40" aria-label="Room name" value="${esc(SETUP.name || nameOf(user) + "'s room")}"><span class="nrpen">${PEN}</span></label></section>
    <section class="sus"><div class="sush"><i>2</i><b>Fast play settings</b></div>
      <div class="field"><b>Who can join?</b>${pubChips(SETUP.pub !== false, 'npub')}</div>
      <div class="field"><b>Play for</b><div class="nrmodes" id="sumodes" role="group" aria-label="Play for"></div><div id="sustake"></div></div>
      <div id="nrr"></div></section>
    <div class="sucta"><div id="nx"></div><button class="btn gold nrgo" id="cb" type="submit"></button><small class="muted">You can change the rules in the lobby later.</small></div></form>`;
  const wal = () => { const w = $('#suw'); if (w) w.innerHTML = PG ? coinsHtml(PG.coins) + (eco() ? gemsHtml(PG.gems) : '') : ''; };
  wal();
  const drawRules = () => { $('#nrr').innerHTML = rulesRow(g, rules(), 'rcz'); $('#rcz').onclick = () => rulesSheet(g, rules(), r => { SETUP.rules = {...r, _g: gid}; drawRules(); }); };
  drawRules();
  $('#npub').onclick = e => { const b = e.target.closest('[data-pub]'); if (!b) return; SETUP.pub = b.dataset.pub === '1'; $('#npub').querySelectorAll('[data-pub]').forEach(x => x.setAttribute('aria-pressed', x === b)); };
  const modes = [['friendly', '🤝', 'Friendly', 'No coins at stake'], ['coins', '🪙', 'Coin table', noCoins || 'Winner takes the pot']];
  const draw = () => {
    $('#sumodes').innerHTML = modes.map(([k, ic, t, d]) => { const lk = k === 'coins' && isGuest() && eco(), off = k === 'coins' && noCoins && !lk;
      return `<button type="button" class="nrm${lk ? ' lk' : ''}" data-m="${k}" aria-pressed="${k === mode}"${off ? ' disabled' : ''}><span class="smi">${lk ? ECO_IC.lock : ic}</span><b>${t}</b><small>${esc(d)}</small></button>`; }).join('');
    const st = $('#sustake');
    if (mode === 'coins') {
      const have = PG ? PG.coins : 0;
      if (!ENTRY.includes(SETUP.stake) || SETUP.stake > have) SETUP.stake = ENTRY.filter(v => v <= have).pop() || ENTRY[0];
      st.innerHTML = `${tableRow(SETUP.stake, {id: 'nrtg', plus: gid !== 'kat'})}
        <p class="small muted nrnote">Everyone puts in ${fmtN(SETUP.stake)} coins when the game starts. The winner takes the pot.${have < ENTRY[0] ? ' Get a free top-up in your wallet first.' : ''}</p>`;
    } else st.innerHTML = '';
    const b = $('#cb');
    b.innerHTML = `<b>Create room</b><small>${mode === 'coins' ? `Coin table · ${COIN}${fmtK(SETUP.stake)} entry` : 'Friendly · Play now'}</small>`;
    b.disabled = mode === 'coins' && (!PG || PG.coins < SETUP.stake);
  };
  draw();
  $('#sumodes').onclick = e => {
    const b = e.target.closest('[data-m]'); if (!b) return;
    if (b.classList.contains('lk')) return upgradeSheet('Save your progress to play for coins.');
    if (b.disabled) return;
    const was = mode; mode = SETUP.mode = b.dataset.m; draw();
    if (mode === 'coins' && was !== 'coins') tables();
  };
  // The table page, over this screen. The table in the middle when you tap Choose is the room's entry.
  const tables = () => pickTable({title: 'Choose a table', gid, list: ENTRY, cur: SETUP.stake, have: PG ? PG.coins : 0, guest: isGuest(), lockAs: 'lk', plus: gid !== 'kat',
    cta: v => ['Choose this table', `Entry ${COIN}${fmtShort(v)} · Win ${COIN}${fmtShort(v * 2)}${gid !== 'kat' ? '+' : ''}`], onPick: v => { SETUP.stake = v; draw(); }});
  $('#sustake').onclick = e => { if (e.target.closest('[data-tpk]')) tables(); };
  $('#nf').onsubmit = async e => {
    e.preventDefault(); const btn = $('#cb'); if (btn.disabled) return;
    busy(btn, true, 'Creating…');
    SETUP.name = $('#rn').value;
    const {data, error} = await sb.rpc('room_create', {p_game: gid, p_name: $('#rn').value, p_rules: rules()});
    if (error) { busy(btn, false); draw(); $('#nx').innerHTML = `<div class="err">${esc(errMsg(error))}</div>`; return; }
    const pub = SETUP.pub !== false;
    if (mode === 'coins' || pub) {
      const {data: r} = await sb.from('game_rooms').select('id').eq('code', data).maybeSingle();
      if (mode === 'coins') {
        const {error: e2} = r ? await sb.rpc('room_set_stake', {p_room: r.id, p_stake: SETUP.stake}) : {error: {message: 'Room not found'}};
        if (e2) toast(`Room made as a friendly table: ${errMsg(e2)}`, 'err');
      }
      // Before 0032 is run, every room stays invite-only.
      if (pub && r) { const {error: e3} = await sb.rpc('room_set_public', {p_room: r.id, p_public: true}); if (e3 && !missing(e3)) toast(`Room made invite-only: ${errMsg(e3)}`, 'err'); }
    }
    go('#/room/' + data, 'replace');
  };
  if (!PG) loadProgress().then(() => { if ($('#nf') && parse().a === 'new') { wal(); draw(); } });
}

/* ---------- quick match tables (#/quick/<game>): the same steps as a new room, with Ranked, a free table and coin tables ---------- */
const QT = {counts: {}, ok: true};
const MEDAL_RK = '🏅';
// Named tables (0066, app_config -> looks, set on Games and tables in the admin panel). Each one starts at an entry, and every
// table from there up to the next named one wears its name, tagline, colours and emblem, in every game, the lobby and tournament fees.
// LOOKS0 is the starting set, used until the database sends its own (same as the 0066 seed).
const LOOKS0 = [[50, 'Garden Café', 'Easy start, quick wins', '#4cc27a', '#1d7444', '☕'], [100, 'Harbour Club', 'Your first real stakes', '#3fc1a8', '#146e66', '⚓'],
  [250, 'Lantern Lounge', 'A cosy table, a warm pot', '#f0a04b', '#9a4a12', '🏮'], [500, 'Marble Hall', 'Smooth tables, bigger pots', '#9fb0c8', '#4a5873', '🏛️'],
  [1e3, 'Velvet Room', 'Where the regulars play', '#e2546f', '#85173a', '🌹'], [5e3, 'Skyline Terrace', 'High above the city', '#6f8cff', '#2f3fbd', '🌆'],
  [25e3, 'Sapphire Suite', 'Only sharp players', '#3fa9f5', '#123e8c', '💎'], [1e5, 'Emerald Palace', 'A palace-sized pot', '#2fd69a', '#0b6b4f', '🏰'],
  [5e5, 'Golden Arena', 'Champions only', '#ffc94d', '#a8620c', '🏆'], [1e6, 'Diamond Club', "The millionaires' table", '#7fdcff', '#1f6f99', '💠'],
  [5e6, 'Royal Court', 'For kings and queens', '#b26cff', '#4a1d8f', '👑'], [5e7, "Emperor's Throne", 'The biggest table there is', '#ffcc55', '#b8233f', '🐉']]
  .map(([coins, name, tagline, c1, c2, icon]) => ({coins, name, tagline, c1, c2, icon}));
const HEX6 = /^#[0-9a-f]{6}$/i;
const LKS = {src: undefined, list: LOOKS0};
function LOOKS() {
  const c = CTL.c?.looks;
  if (c !== LKS.src) {
    LKS.src = c;
    const ok = Array.isArray(c) ? c.filter(l => l && +l.coins > 0 && typeof l.name === 'string' && l.name.trim() && HEX6.test(l.c1) && HEX6.test(l.c2))
      .map(l => ({coins: +l.coins, name: l.name.trim(), tagline: String(l.tagline || ''), c1: l.c1, c2: l.c2, icon: String(l.icon || '').slice(0, 8)})).sort((a, b) => a.coins - b.coins) : [];
    LKS.list = ok.length ? ok : LOOKS0;
  }
  return LKS.list;
}
const lookIx = v => LOOKS().reduce((i, l, k) => v >= l.coins ? k : i, 0);
const lookOf = v => LOOKS()[lookIx(v)];
// Where a table sits on the ladder, 0 (the first named table) to 12 (the last), for the size of its coin pile and the gold rim.
const tierIx = v => { const n = LOOKS().length; return n < 2 ? 0 : Math.round(lookIx(v) * 12 / (n - 1)); };
const tableName = v => lookOf(v).name;
// The colours of a table, for a style attribute, and the class that gives the grandest tables their gold rim.
const lookVars = v => { const l = lookOf(v); return `--t1:${l.c1};--t2:${l.c2}`; };
const lookCls = v => tierIx(v) >= 11 ? 'ttx' : '';
// A pile of coins that grows with the table: one stack for the small tables, a star from Diamond, four stacks and a crown for Royal and up.
function coinPile(ix) {
  const n = Math.min(4, 1 + Math.floor(ix / 3)), stacks = [[], [[32, 5]], [[22, 4], [42, 5]], [[14, 3], [32, 6], [50, 4]], [[10, 3], [26, 5], [42, 6], [56, 3]]][n];
  const coin = (x, y) => `<ellipse cx="${x}" cy="${y + 2}" rx="9" ry="3.6" fill="#b8862a"/><ellipse cx="${x}" cy="${y}" rx="9" ry="3.6" fill="#ffc94d" stroke="#b8862a" stroke-width="1.2"/>`;
  const body = stacks.map(([x, h]) => Array.from({length: h}, (_, k) => coin(x, 50 - k * 5)).join('')).join('');
  const crown = ix >= 11 ? '<path d="M24 12l5 5 3-8 3 8 5-5-2 11H26z" fill="#ffe08a" stroke="#b8862a" stroke-width="1.4" stroke-linejoin="round"/>' : ix >= 7 ? '<path d="M32 6l2.2 5 5.3.4-4 3.4 1.3 5.2L32 17.2 27.2 20l1.3-5.2-4-3.4 5.3-.4z" fill="#fff" opacity=".92"/>' : '';
  return `<svg viewBox="0 0 64 58" aria-hidden="true">${crown}${body}</svg>`;
}
/* ---------- the table page: big tables side by side that you swipe through, like a real card table lobby ----------
   One page for every place a coin table is picked: Quick match (the screen itself), and New room, the room lobby and
   tournament entry fees (it opens over them from the table row). A slide is 'ranked', 0 (the free table) or an entry. */
// o: list, cur, have, guest, gid (the game, drawn on the table), lockAs ('lk' locked by coins, 'dis' greyed: tournament
// fees, 'none' never locked), big(v) -> [label, coins or null] (the second number; default Prize 2x), entryLabel,
// plus (the pot can grow), live(v) (status html), pop (the busiest table), freeWin ([label, text] for the free table),
// onMove(v) (the slide in the middle changed).
const tLocked = (v, o) => v === 'ranked' ? !!o.guest : v > 0 && o.lockAs !== 'none' && (o.guest || v > o.have);
// The colours of a slide: a named table's own, green for the free table and purple for Ranked.
const slideLook = v => v === 'ranked' ? {c1: '#9b7bff', c2: '#3a1f8f', icon: MEDAL_RK, name: 'Ranked', tagline: 'Climb the tiers'}
  : !v ? {c1: '#56a57c', c2: '#1f5239', icon: '🤝', name: 'Free table', tagline: 'Just for fun'} : lookOf(v);
// A real table seen from the front: chairs, a wooden (then mahogany, then gold) rim, the table's felt, a lamp's light
// and coins on the felt that grow with the table. The game's own picture sits on the felt (see tableSlide).
let TA_N = 0;
function tableArt(v, mini) {
  const L = slideLook(v), n = ++TA_N, id = s => `ta${n}${s}`, ix = v > 0 ? tierIx(v) : 0;
  const rim = ix >= 8 ? ['#ffe7a3', '#d9a432', '#7d5210'] : ix >= 4 ? ['#b2654a', '#6e2b1b', '#33120a'] : ['#d39a62', '#8e5527', '#4a250f'];
  const chair = (x, y, s, r) => `<g transform="translate(${x} ${y}) scale(${s}) rotate(${r})"><rect x="-17" y="-24" width="34" height="30" rx="9" fill="url(#${id('ch')})"/><rect x="-14" y="-21" width="28" height="7" rx="3.5" fill="#fff" opacity=".12"/></g>`;
  const coin = (x, y) => `<ellipse cx="${x}" cy="${y + 1.6}" rx="7.5" ry="3" fill="#8a5a12"/><ellipse cx="${x}" cy="${y}" rx="7.5" ry="3" fill="#ffd25e" stroke="#b8862a" stroke-width="1"/>`;
  const stacks = v > 0 ? [[176, 88, 3], [190, 80, 2], [162, 80, 2], [186, 96, 4], [200, 89, 3], [170, 98, 5]].slice(0, Math.min(6, 1 + Math.floor(ix / 2)))
    .map(([x, y, h]) => Array.from({length: h + Math.floor(ix / 4)}, (_, k) => coin(x, y - k * 3.2)).join('')).join('') : '';
  return `<svg class="tart" viewBox="0 0 240 ${mini ? 120 : 150}" aria-hidden="true"><defs>
    <radialGradient id="${id('f')}" cx="50%" cy="38%" r="70%"><stop offset="0" stop-color="${L.c1}"/><stop offset=".75" stop-color="${L.c2}"/><stop offset="1" stop-color="#000" stop-opacity=".55"/></radialGradient>
    <linearGradient id="${id('r')}" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="${rim[0]}"/><stop offset=".5" stop-color="${rim[1]}"/><stop offset="1" stop-color="${rim[2]}"/></linearGradient>
    <linearGradient id="${id('ch')}" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="${L.c2}"/><stop offset="1" stop-color="#0d0a12"/></linearGradient></defs>
    ${mini ? '' : `<ellipse cx="120" cy="${mini ? 104 : 132}" rx="112" ry="13" fill="#000" opacity=".38"/>${chair(52, 50, 1, -14)}${chair(188, 50, 1, 14)}`}
    <g transform="translate(0 ${mini ? -18 : 0})"><ellipse cx="120" cy="96" rx="108" ry="46" fill="${rim[2]}"/>
    <ellipse cx="120" cy="88" rx="108" ry="46" fill="url(#${id('r')})"/>
    <ellipse cx="120" cy="86" rx="92" ry="36" fill="url(#${id('f')})" stroke="rgba(0,0,0,.45)" stroke-width="2.5"/>
    <ellipse cx="120" cy="86" rx="85" ry="31" fill="none" stroke="#fff" stroke-opacity=".14" stroke-width="1.2" stroke-dasharray="3 4"/>
    <ellipse cx="112" cy="74" rx="58" ry="14" fill="#fff" opacity=".09"/>${stacks}</g>
    ${mini ? '' : `${chair(14, 104, .9, -70)}${chair(226, 104, .9, 70)}`}</svg>`;
}
function tableSlide(v, o, on, pos) {
  const lk = tLocked(v, o), L = slideLook(v), g = GAMES[o.gid];
  const num = (lbl, val) => `<span><small>${esc(lbl)}</small><b>${val}</b></span>`;
  let a, b;
  if (v === 'ranked') { a = num('Entry', 'Free'); b = num('Win', '+25 <i>pts</i>'); }
  else if (!v) { const [fl, ft] = o.freeWin || ['Prize', 'None']; a = num('Entry', 'Free'); b = num(fl, esc(ft)); }
  else { const [bl, bv] = o.big ? o.big(v) : ['Prize', v * 2];
    a = num(o.entryLabel || 'Entry', `${COIN}${fmtShort(v)}`); b = num(bl, bv == null ? 'Grows' : `${COIN}${fmtShort(bv)}${o.plus ? '+' : ''}`); }
  const st = lk ? `<span class="tsneed">${ECO_IC.lock}${v === 'ranked' || o.guest ? 'Save your progress first' : `Win ${fmtN(v - o.have)} more coins`}</span>`
    : (o.live && o.live(v)) || '';
  return `<button type="button" class="tsl${v > 0 ? ' ' + lookCls(v) : ''}${lk ? ' tlk' : ''}${on ? ' on' : ''}${pos ? ' ' + pos : ''}" style="--t1:${L.c1};--t2:${L.c2}" data-v="${v}" aria-pressed="${on}" aria-label="${esc(L.name)}${lk ? ', locked' : ''}">
    <span class="tshd">${L.icon ? `<span class="tsem" aria-hidden="true">${esc(L.icon)}</span>` : ''}<span class="tsnm"><b>${esc(L.name)}</b>${L.tagline ? `<small>${esc(L.tagline)}</small>` : ''}</span></span>
    <span class="tstb">${tableArt(v)}${g && g.art ? `<span class="tsga">${g.art}</span>` : ''}${lk ? `<span class="tslock" aria-hidden="true">${ECO_IC.lock}</span>` : ''}</span>
    <span class="tsnums">${a}<i aria-hidden="true"></i>${b}</span><span class="tsst">${st}</span>${o.pop === v && !lk ? '<span class="tspop">Popular</span>' : ''}</button>`;
}
// How close you are to the next locked table, with a bar. Nothing when every table is open.
function tableGoal(o) {
  if (o.guest) return `<div class="qtgoal tdgoal">${ECO_IC.lock}<span>Save your progress to play for coins.</span></div>`;
  if (o.lockAs === 'none') return '';
  const next = o.list.find(v => typeof v === 'number' && v > o.have);
  return next ? `<div class="qtgoal tdgoal"><span class="qtgt">Win <b>${fmtN(next - o.have)}</b> more coins to open the ${esc(tableName(next))}</span><span class="qtbar"><i style="width:${Math.max(4, Math.min(100, Math.round(o.have / next * 100)))}%"></i></span></div>` : '';
}
const DECK_ARROW = d => `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="${d ? 'M9 5l7 7-7 7' : 'M15 5l-7 7 7 7'}"/></svg>`;
// Draws the tables into el and keeps the one in the middle as the choice. Returns {get, redraw(o)}.
function tableDeck(el, o) {
  let cur = o.list.includes(o.cur) ? o.cur : o.list[0], raf = 0, settle = 0, dragAt = 0;
  // o.slide(v, on, pos) draws something else than a table (the game page), o.noun names it.
  // No arrow buttons: you swipe, the phone's own scrolling carries it on and snaps to the nearest one.
  const html = () => `<div class="tdeck">
    <div class="tdtrack" role="group" aria-label="${o.noun ? esc(o.noun) + 's' : 'Tables'}" tabindex="0">${o.list.map((v, k) => o.slide ? o.slide(v, v === cur, posOf(k)) : tableSlide(v, o, v === cur, posOf(k))).join('')}</div></div>
    <div class="tddots" aria-hidden="true">${o.list.map(v => `<i${v === cur ? ' class="on"' : ''}></i>`).join('')}</div>${o.slide ? '' : tableGoal(o)}`;
  const posOf = k => { const d = k - o.list.indexOf(cur); return d === -1 ? 'pv' : d === 1 ? 'nv' : d < 0 ? 'fl' : d > 1 ? 'fr' : ''; };
  const track = () => el.querySelector('.tdtrack');
  const slideOf = v => [...track().children].find(s => s.dataset.v === String(v));
  const toV = s => o.list.find(v => String(v) === s.dataset.v);
  const center = (v, smooth) => { const t = track(), s = slideOf(v); if (!t || !s) return;
    const left = s.offsetLeft - (t.clientWidth - s.offsetWidth) / 2;
    if (t.scrollTo) t.scrollTo({left, behavior: smooth && !noMotion() ? 'smooth' : 'auto'}); else t.scrollLeft = left; };
  // Every card follows the finger: the closer to the middle, the straighter, bigger and brighter it is.
  // Worked out from where the strip is on every frame, so nothing jumps when the card in the middle changes.
  const look = () => { const t = track(); if (!t) return; const mid = t.scrollLeft + t.clientWidth / 2;
    for (const s of t.children) {
      const w = s.offsetWidth || 1, d = Math.max(-2, Math.min(2, (s.offsetLeft + w / 2 - mid) / w)), a = Math.min(1, Math.abs(d));
      s.style.transformOrigin = d < 0 ? 'right center' : 'left center';
      s.style.transform = `rotateY(${(-d * 20).toFixed(2)}deg) scale(${(1 - a * 0.14).toFixed(3)})`;
      s.style.opacity = (1 - a * 0.42).toFixed(3);
    } };
  const mark = v => {
    if (v === cur) return; cur = v;
    const i = o.list.indexOf(v);
    [...track().children].forEach((s, k) => { const p = posOf(k); s.classList.toggle('on', k === i); s.setAttribute('aria-pressed', k === i);
      for (const c of ['pv', 'nv', 'fl', 'fr']) s.classList.toggle(c, c === p); });
    el.querySelectorAll('.tddots i').forEach((d, k) => d.classList.toggle('on', k === i));
    o.onMove && o.onMove(v);
  };
  // The slide nearest the middle of the strip is the one you're on.
  const near = () => { const t = track(); if (!t) return; const mid = t.scrollLeft + t.clientWidth / 2; let best = null, d = Infinity;
    for (const s of t.children) { const x = Math.abs(s.offsetLeft + s.offsetWidth / 2 - mid); if (x < d) { d = x; best = s; } }
    if (best) mark(toV(best)); };
  const bind = () => {
    const t = track();
    t.onscroll = () => { if (!raf) raf = requestAnimationFrame(() => { raf = 0; look(); near(); }); clearTimeout(settle); settle = setTimeout(() => { look(); near(); }, 120); };
    t.onclick = e => { if (Date.now() - dragAt < 300) return; const s = e.target.closest('.tsl'); if (!s) return; const v = toV(s); if (v !== cur) { mark(v); center(v, true); } else if (o.onTap) o.onTap(v); };
    t.onkeydown = e => { const k = {ArrowLeft: -1, ArrowRight: 1}[e.key]; if (!k) return; e.preventDefault(); step(k); };
    // With a mouse (big screens), drag the strip like a finger; a quick drag carries on to the next card.
    t.onpointerdown = e => {
      if (e.pointerType !== 'mouse' || e.button !== 0) return;
      const x0 = e.clientX, s0 = t.scrollLeft; let moved = false, lx = x0, lt = performance.now(), vx = 0;
      const mv = ev => { const dx = ev.clientX - x0; if (!moved && Math.abs(dx) < 6) return;
        if (!moved) { moved = true; t.classList.add('drag'); }
        const now = performance.now(); vx = (ev.clientX - lx) / Math.max(1, now - lt); lx = ev.clientX; lt = now;
        t.scrollLeft = s0 - dx; };
      const up = () => { removeEventListener('pointermove', mv); removeEventListener('pointerup', up);
        if (!moved) return; t.classList.remove('drag');
        const i = o.list.indexOf(cur), k = vx < -0.4 ? 1 : vx > 0.4 ? -1 : 0;
        const v = o.list[Math.max(0, Math.min(o.list.length - 1, i + k))]; mark(v); center(v, true);
        dragAt = Date.now(); };
      addEventListener('pointermove', mv); addEventListener('pointerup', up);
    };
  };
  const step = k => { const i = o.list.indexOf(cur) + k; if (i < 0 || i >= o.list.length) return; const v = o.list[i]; mark(v); center(v, true); };
  const draw = () => { el.innerHTML = html(); bind(); center(cur, false); look(); requestAnimationFrame(() => { center(cur, false); look(); }); };
  draw();
  return {get: () => cur, redraw(n) { o = {...o, ...n}; if (!o.list.includes(cur)) cur = o.list.includes(o.cur) ? o.cur : o.list[0];
    const t = track(), keep = t ? t.scrollLeft : 0; el.innerHTML = html(); bind(); if (t) track().scrollLeft = keep; center(cur, false); look(); }};
}
// The table page over another screen. o as tableDeck, plus title, cta(v) -> [label, small] and onPick(v).
// A locked table can't be chosen: its button says what's missing.
function pickTable(o) {
  const s = sheet(`<div class="tpage tpov"><div class="tph"><h2 class="sech">${esc(o.title || 'Choose a table')}</h2><span class="tpw">${PG ? coinsHtml(PG.coins) : ''}</span></div>
    ${o.note ? `<p class="tpnote">${esc(o.note)}</p>` : ''}<div class="tpd" id="tpd"></div>
    <div class="sucta tpcta"><button class="btn gold nrgo" id="tpgo" type="button"></button></div></div>`);
  s.el.classList.add('tpo');
  const btn = s.el.querySelector('#tpgo');
  const paint = v => { const lk = tLocked(v, o), [a, b] = lk ? ['Locked', v === 'ranked' || o.guest ? 'Save your progress first' : `You need ${fmtN(v)} coins`] : (o.cta ? o.cta(v) : ['Choose this table', '']);
    btn.innerHTML = `<b>${a}</b>${b ? `<small>${b}</small>` : ''}`; btn.classList.toggle('tlk', lk); };
  const deck = tableDeck(s.el.querySelector('#tpd'), {...o, onMove: paint, onTap: v => btn.click()});
  paint(deck.get());
  btn.onclick = () => { const v = deck.get();
    if (tLocked(v, o)) return o.guest ? upgradeSheet('Save your progress to play for coins.') : toast(`You need ${fmtN(v)} coins for this table. Win games, open your stash or get a top-up in your wallet.`);
    s.close(); o.onPick(v); };
  return s;
}
// The row on a form that shows the table you picked, as a small table, and opens the table page.
function tableRow(v, o = {}) {
  const L = slideLook(v), [bl, bv] = v > 0 && o.big ? o.big(v) : ['Prize', v * 2];
  const sub = o.sub ? o.sub(v) : v > 0 ? `Entry ${COIN}${fmtK(v)}<i>·</i>${esc(bl)} ${bv == null ? 'grows' : COIN + fmtK(bv) + (o.plus ? '+' : '')}` : esc(o.freeLine || 'No entry · no coins at stake');
  return `<button type="button" class="tpk${v > 0 ? ' ' + lookCls(v) : ''}" style="--t1:${L.c1};--t2:${L.c2}"${o.id ? ` id="${o.id}"` : ''} data-tpk="${v}"${o.dis ? ' disabled' : ''}>
    <span class="tpkart">${tableArt(v, true)}</span><span class="tpkt"><b>${esc(v > 0 ? L.name : o.freeName || 'Free table')}</b><small>${sub}</small></span>
    ${o.dis ? '' : `<span class="tpkch" aria-label="${esc(o.change || 'Change')}">${DECK_ARROW(1)}</span>`}</button>`;
}
function renderTables(gid) {
  // Quick match is coin tables only, and every table is ranked (0070): no free table, no separate free Ranked.
  const qOn = modeOn(gid, 'quick');
  if (!qOn) return renderPickGame('quick');
  const g = GAMES[gid]; QS.game = gid;
  if (g.levels && !g.levels.some(l => l[0] === QS.level)) QS.level = g.defaults.level;
  // The whole screen is the table page: the game on top, the tables to swipe through, and Play.
  app.innerHTML = `${backLink('#/quick')}<form class="tpage tpq" id="qf" novalidate>
    <div class="tph"><h1 class="sech">Quick match</h1><a class="wallink" href="#/wallet" id="suw" aria-label="Wallet"></a></div>
    <div class="tpgame"><span class="nrart">${g.art || ''}</span><span class="nrt"><b>${esc(g.title)}${betaTag(g)}</b><small>${esc(g.rulesSummary({...matchRules(gid, 'quick'), ...(g.levels ? {level: QS.level} : {})}))}</small></span><a class="tbtn nrch" href="#/quick">Change</a></div>
    ${g.levels ? `<div class="seg qtlv" role="group" aria-label="Board">${g.levels.map(([v, l]) => `<button type="button" data-lv="${v}" aria-pressed="${v === QS.level}">${l}</button>`).join('')}</div>` : ''}
    <div class="tpd" id="qtl"></div>
    <div class="sucta tpcta"><button class="btn gold nrgo" id="qgo" type="submit"></button><small class="muted" id="qtn">Every table is ranked: a win is +25 points. You only meet players at the same table${g.levels ? ' and board' : ''}.</small></div></form>`;
  const wal = () => { const w = $('#suw'); if (w) w.innerHTML = PG ? coinsHtml(PG.coins) + (eco() ? gemsHtml(PG.gems) : '') : ''; };
  const busyAt = v => { const c = QT.counts[gid + ':' + v]; return c ? (c.playing || 0) + (c.waiting || 0) : 0; };
  const live = v => { const c = QT.counts[gid + ':' + (v === 'ranked' ? 'r' : v)]; if (!c) return ''; const t = [c.playing ? `${fmtN(c.playing)} playing` : '', c.waiting ? `${fmtN(c.waiting)} waiting` : ''].filter(Boolean).join(' · ');
    return t ? `<span class="qtlive"><i class="ldot"></i>${t}</span>` : ''; };
  // What can be played here right now: 'ranked', 0 for the free table, or the entry of a coin table.
  const opts = () => {
    const have = PG ? PG.coins : 0, guest = isGuest(), quickOn = qOn && !featOff('quick');
    const coins = quickOn && eco() ? [...tablesOf(gid)].sort((a, b) => a - b) : [];
    const pop = coins.reduce((b, v) => busyAt(v) > busyAt(b) ? v : b, coins[0]);
    return {have, guest, gid, lockAs: 'lk', list: coins, pop: pop != null && busyAt(pop) > 0 ? pop : undefined, live,
      freeWin: ['Win', '25 coins']};
  };
  // The table chosen last stays chosen while it's open; otherwise the biggest table you can afford.
  const pickOf = o => { const want = QS.pick ?? QS.stake ?? 0; if (o.list.includes(want) && !tLocked(want, o)) return want;
    return o.list.filter(v => v > 0 && !tLocked(v, o)).pop() ?? o.list[0] ?? null; };
  let o = opts(), deck = null;
  const paint = p => {
    const b = $('#qgo'); if (!b) return; const lk = p != null && tLocked(p, o);
    b.innerHTML = p == null ? '<b>Play</b><small>No tables open</small>' : lk ? `<b>Locked</b><small>${o.guest ? 'Save your progress first' : `Win ${fmtN(p - o.have)} more coins to play here`}</small>`
      : p === 'ranked' ? '<b>Play ranked</b><small>Free · Win +25 points, lose −15</small>'
      : !p ? '<b>Play</b><small>Free table · No entry</small>' : `<b>Play</b><small>${esc(tableName(p))} · Entry ${COIN}${fmtShort(p)} · Ranked</small>`;
    b.classList.toggle('tlk', lk); b.disabled = p == null;
    if (p != null && !lk) QS.pick = p;
  };
  const draw = () => {
    wal(); o = opts();
    if (!o.list.length) { $('#qtl').innerHTML = '<p class="muted tpnone">No tables are open for this game right now. Check back soon.</p>'; deck = null; return paint(null); }
    const cur = deck && o.list.includes(deck.get()) ? deck.get() : pickOf(o);
    if (deck) deck.redraw({...o, cur}); else deck = tableDeck($('#qtl'), {...o, cur, onMove: paint, onTap: () => $('#qgo').click()});
    paint(deck.get());
  };
  draw();
  $('#qf').onsubmit = e => {
    e.preventDefault(); const btn = $('#qgo'), cur = deck && deck.get(); if (btn.disabled || cur == null) return;
    if (tLocked(cur, o)) {
      if (o.guest) return upgradeSheet(cur === 'ranked' ? 'Save your progress to play ranked.' : 'Save your progress to play for coins.');
      return toast(`You need ${fmtN(cur)} coins for this table. Win games, open your stash or get a top-up in your wallet.`);
    }
    if (cur === 'ranked') return findMatch(gid, true, btn);
    QS.stake = cur; findMatch(gid, false, btn);
  };
  if ($('.qtlv')) $('.qtlv').onclick = e => { const b = e.target.closest('[data-lv]'); if (b) { QS.level = b.dataset.lv; renderTables(gid); } };
  if (!PG) loadProgress().then(() => { if ($('#qtl') && parse().b === gid) draw(); });
  // How many are waiting and playing at each table (0059). Without it, only the old tables up to 500 work.
  if (QT.ok) sb.rpc('quick_tables', {p_game: gid}).then(({data, error}) => {
    if (error) { if (missing(error)) { QT.ok = false; ENTRY = [100, 250, 500]; if (CTL.c?.games) CTL.c = {...CTL.c, games: null}; if ($('#qtl') && parse().b === gid) draw(); } return; }
    for (const k of Object.keys(QT.counts)) if (k.startsWith(gid + ':')) delete QT.counts[k];
    for (const r of data || []) QT.counts[gid + ':' + r.stake] = r;
    if ($('#qtl') && parse().b === gid) draw();
  });
}

/* ---------- practice against the computer (#/cpu/<game>): the same short screen as a new room ---------- */
function renderCpuSetup(gid) {
  if (!modeOn(gid, 'cpu')) return renderPickGame('cpu');
  const g = GAMES[gid]; CPUSET.game = gid; CPUSET.hot = null;
  if (!CPUSET.rules || CPUSET.rules._g !== gid) CPUSET.rules = {...g.defaults, _g: gid};
  delete CPUSET.rules.reroll;
  const rules = () => { const {_g, ...r} = CPUSET.rules; return r; };
  const who = () => gid === 'kat' ? `<div class="field"><b>Play against</b><div class="chips cpul" role="group" aria-label="Play against">${Object.entries(KAT_LV).map(([k, t]) => `<button type="button" data-l="${k}" aria-pressed="${k === CPUSET.lvl}">${k === 'friend' ? 'A friend' : t}</button>`).join('')}</div></div>`
    : g.cpuBots ? '' : `<div class="field"><b>Computer players</b><div class="chips cpub" role="group" aria-label="Computer players">${[1, 2, 3].map(n => `<button type="button" data-b="${n}" aria-pressed="${n === CPUSET.bots}">${n}</button>`).join('')}</div></div>`;
  if (gid === 'kat' && !KAT_LV[CPUSET.lvl]) CPUSET.lvl = '2';
  app.innerHTML = `${backLink('#/cpu')}<form class="setup nr" id="cf" novalidate>
    <div class="suh"><h1 class="sech">Vs computer</h1></div>
    <section class="sus"><div class="sush"><i>1</i><b>Selected game</b></div>
      <div class="nrg"><span class="nrart">${g.art || ''}</span><span class="nrt"><b>${esc(g.title)}${betaTag(g)}</b><small>${esc(g.blurb || '')}</small></span><a class="tbtn nrch" href="#/cpu">Change</a></div></section>
    <section class="sus"><div class="sush"><i>2</i><b>Fast play settings</b></div><div id="cwho">${who()}</div><div id="nrr"></div></section>
    <div class="sucta"><button class="btn gold nrgo" id="cs" type="submit"><b>Start practice</b><small>No coins · just for fun</small></button></div></form>`;
  const drawRules = () => { $('#nrr').innerHTML = rulesRow(g, rules(), 'rcz'); $('#rcz').onclick = () => rulesSheet(g, rules(), r => { CPUSET.rules = {...r, _g: gid}; drawRules(); }, {noReroll: true}); };
  drawRules();
  $('#cwho').onclick = e => {
    const l = e.target.closest('[data-l]'), b = e.target.closest('[data-b]');
    if (l) CPUSET.lvl = l.dataset.l; else if (b) CPUSET.bots = +b.dataset.b; else return;
    $('#cwho').innerHTML = who();
  };
  $('#cf').onsubmit = e => { e.preventDefault(); go('#/cpu/play'); };
}

/* ---------- play on one phone (#/offline/<game>): pass the phone round, no computer players ---------- */
// Seats on one phone: Kat is for two, Carrom for 2 or 4 (its rules say which), the dice games for 2 to 4.
const offlineSeats = (g, rules) => g.id === 'kat' ? 2 : g.cpuBots ? g.cpuBots(rules) + 1 : Math.max(2, Math.min(4, (CPUSET.hot || []).length + 1));
function renderOfflineSetup(gid) {
  const g = GAMES[gid]; CPUSET.game = gid;
  if (!CPUSET.rules || CPUSET.rules._g !== gid) CPUSET.rules = {...g.defaults, _g: gid};
  delete CPUSET.rules.reroll;
  if (!CPUSET.hot) CPUSET.hot = ['Player 2'];
  const rules = () => { const {_g, ...r} = CPUSET.rules; return r; };
  const fixed = gid === 'kat' || !!g.cpuBots, want = () => fixed ? offlineSeats(g, rules()) : CPUSET.hot.length + 1;
  const fit = () => { const n = want() - 1; while (CPUSET.hot.length < n) CPUSET.hot.push('Player ' + (CPUSET.hot.length + 2)); CPUSET.hot.length = n; };
  fit();
  app.innerHTML = `${backLink('#/offline')}<form class="setup nr" id="of" novalidate>
    <div class="suh"><h1 class="sech">Play on one phone</h1></div>
    <section class="sus"><div class="sush"><i>1</i><b>Selected game</b></div>
      <div class="nrg"><span class="nrart">${g.art || ''}</span><span class="nrt"><b>${esc(g.title)}${betaTag(g)}</b><small>${esc(g.blurb || '')}</small></span><a class="tbtn nrch" href="#/offline">Change</a></div></section>
    <section class="sus"><div class="sush"><i>2</i><b>Players</b></div><div id="ofp"></div><div id="nrr"></div></section>
    <div class="sucta"><button class="btn gold nrgo" id="os" type="submit"><b>Start game</b><small>Pass the phone on each turn</small></button></div></form>`;
  const drawPlayers = () => {
    fit();
    $('#ofp').innerHTML = `${fixed ? '' : `<div class="field"><b>How many players?</b><div class="chips ofn" role="group" aria-label="Players">${[2, 3, 4].map(n => `<button type="button" data-n="${n}" aria-pressed="${n === want()}">${n}</button>`).join('')}</div></div>`}
      <div class="field ofnames"><b>Names</b>${[CPUSET.me || nameOf(user), ...CPUSET.hot].map((nm, i) => `<label class="ofname"><span class="ofav">${i + 1}</span><input class="in" data-i="${i}" maxlength="20" aria-label="Player ${i + 1}" value="${esc(nm)}"></label>`).join('')}</div>`;
  };
  const drawRules = () => { $('#nrr').innerHTML = rulesRow(g, rules(), 'rcz'); $('#rcz').onclick = () => rulesSheet(g, rules(), r => { CPUSET.rules = {...r, _g: gid}; drawRules(); drawPlayers(); }, {noReroll: true}); };
  drawPlayers(); drawRules();
  $('#ofp').onclick = e => { const b = e.target.closest('[data-n]'); if (!b) return; const n = +b.dataset.n; while (CPUSET.hot.length < n - 1) CPUSET.hot.push('Player ' + (CPUSET.hot.length + 2)); CPUSET.hot.length = n - 1; drawPlayers(); };
  $('#ofp').oninput = e => { const i = e.target.dataset.i; if (i == null) return; const v = e.target.value.slice(0, 20); if (+i === 0) CPUSET.me = v; else CPUSET.hot[+i - 1] = v; };
  $('#of').onsubmit = e => {
    e.preventDefault();
    CPUSET.me = (CPUSET.me || '').trim() || nameOf(user);
    CPUSET.hot = CPUSET.hot.map((n, i) => n.trim() || 'Player ' + (i + 2));
    go('#/cpu/play');
  };
}

/* ---------- rewards: shared bits for activities, the stash and the shop (0029_stash_activities_shop.sql) ---------- */
const ECO = {ok: true, acts: null, actTab: 'daily', stash: null, store: null, counts: null};
const missing = e => e && (e.code === 'PGRST202' || /Could not find the function/.test(e.message || ''));
const fmtN = n => Number(n || 0).toLocaleString('en-US');
const itemName = (id, q) => { const it = ITEMS[id]; return `${q > 1 ? q + ' × ' : ''}${it ? it[1] : id}`; };
// The little reward chips: coins, gems and items.
const rewardChips = r => [r.coins ? `<span class="rc">${COIN}<b>${fmtN(r.coins)}</b></span>` : '', r.gems ? `<span class="rc g">${GEM}<b>${fmtN(r.gems)}</b></span>` : '',
  r.item && r.qty ? `<span class="rc i">${ITEMS[r.item]?.[0] || '🎁'}<b>×${r.qty}</b></span>` : '',
  ...Object.entries(r.items || {}).map(([k, q]) => `<span class="rc i">${ITEMS[k]?.[0] || '🎁'}<b>×${q}</b></span>`)].join('');
const leftText = ts => { const ms = Math.max(0, parseTs(ts) - Date.now() + CLOCK.off), h = Math.floor(ms / 36e5), m = Math.floor(ms % 36e5 / 6e4), d = Math.floor(h / 24);
  return d >= 1 ? `${d}d ${h % 24}h` : h ? `${h}h ${m}m` : `${Math.max(1, m)}m`; };
// A short reward card in the middle of the screen. It grows in and fades out: no shaking.
function rewardPop(title, r) {
  document.querySelectorAll('.rpop').forEach(x => x.remove());
  const d = document.createElement('div'); d.className = 'rpop'; d.setAttribute('role', 'status');
  d.innerHTML = `<div class="rpc"><span class="rpi">🎉</span><b>${esc(title)}</b><div class="rpr">${rewardChips(r) || 'Done'}</div></div>`;
  document.body.appendChild(d); confetti(); beep('win'); buzz([40, 30, 80]);
  d.onclick = () => d.remove(); setTimeout(() => d.classList.add('out'), 1700); setTimeout(() => d.remove(), 2100);
}
// Dots and counts on the home screen: rewards waiting in the stash and finished activities.
async function loadCounts() {
  if (!ECO.ok || !sb || !user) return null;
  const {data, error} = await sb.rpc('inbox_counts');
  if (error) { if (missing(error)) ECO.ok = false; return null; }
  ECO.counts = data; paintCounts(); return data;
}
function paintCounts() {
  const c = ECO.counts || {stash: 0, activities: 0};
  document.querySelectorAll('[data-badge=stash]').forEach(b => { b.textContent = c.stash; b.hidden = !c.stash; });
  document.querySelectorAll('[data-badge=acts]').forEach(b => { b.textContent = c.activities; b.hidden = !c.activities; });
  menuDot();
}
const ecoNote = what => `<div class="card"><p class="lead" style="margin:0">${what} needs the latest database update (0029_stash_activities_shop.sql).</p></div>`;

/* ---------- activities: daily and weekly missions and milestones ---------- */
async function renderActivities(tab) {
  if (['daily', 'weekly', 'milestones'].includes(tab)) ECO.actTab = tab;
  const t = ECO.actTab, n = k => (ECO.acts?.items || []).filter(a => tabOf(a) === k && a.progress >= a.goal && !a.claimed).length;
  app.innerHTML = `${backLink()}<div class="page actp"><div class="shoph"><h1 class="sech" style="margin:0">Activities</h1><a class="wallink" href="#/wallet" id="dcoins" aria-label="Wallet"></a></div>
    <div class="tabs t3 acttabs" role="tablist">${[['daily', 'Daily'], ['weekly', 'Weekly'], ['milestones', 'Milestones']].map(([k, l]) => `<button type="button" role="tab" data-t="${k}" aria-selected="${k === t}">${l}<b class="tcount" data-tc="${k}"${n(k) ? '' : ' hidden'}>${n(k)}</b></button>`).join('')}</div>
    <div id="actb">${SK.rows(4)}</div></div>`;
  $('.acttabs').onclick = e => { const b = e.target.closest('[data-t]'); if (!b) return; ECO.actTab = b.dataset.t; history.replaceState(history.state, '', '#/activities/' + b.dataset.t); LASTHASH = location.hash; $('.acttabs').querySelectorAll('[data-t]').forEach(x => x.setAttribute('aria-selected', x === b)); drawActs(); };
  await Promise.all([PG ? null : loadProgress(), loadActs()]);
  if (parse().a !== 'activities') return;
  drawActs();
}
const tabOf = a => a.kind === 'milestone' ? 'milestones' : a.kind;
async function loadActs() {
  if (!ECO.ok) return null;
  const {data, error} = await sb.rpc('activity_list');
  if (error) { if (missing(error)) ECO.ok = false; ECO.actErr = missing(error) ? null : error; return null; }
  ECO.acts = data; ECO.actErr = null; return data;
}
function actRow(a, extra = '') {
  const ready = a.progress >= a.goal && !a.claimed, st = a.claimed ? 'claimed' : ready ? 'ready' : 'locked', pc = Math.round(Math.min(1, a.progress / a.goal) * 100);
  const btn = a.claimed ? `<span class="aclaimed">✓ Claimed</span>` : ready ? `<button class="btn gold aclaim" type="button" data-claim="${esc(a.id)}">Claim</button>` : `<span class="alock">${ECO_IC.lock}<small>${fmtN(a.progress)}/${fmtN(a.goal)}</small></span>`;
  return `<li class="act ${st}"><span class="ai" aria-hidden="true">${esc(a.icon)}</span><span class="at"><b>${esc(a.title)}</b>${extra}<span class="abar" role="progressbar" aria-valuemin="0" aria-valuemax="${a.goal}" aria-valuenow="${a.progress}"><i style="width:${pc}%"></i></span><span class="arw">${rewardChips(a)}</span></span><span class="ab">${btn}</span></li>`;
}
function drawActs() {
  const el = $('#actb'); if (!el) return;
  $('#dcoins') && ($('#dcoins').innerHTML = PG ? coinsHtml(PG.coins) + (eco() ? gemsHtml(PG.gems) : '') : '');
  const t = ECO.actTab, A = ECO.acts, items = (A?.items || []).filter(a => tabOf(a) === t);
  document.querySelectorAll('[data-tc]').forEach(b => { const k = (A?.items || []).filter(a => tabOf(a) === b.dataset.tc && a.progress >= a.goal && !a.claimed).length; b.textContent = k; b.hidden = !k; });
  const head = (title, sub) => `<div class="acth"><h3>${title}</h3>${sub ? `<span class="pill">${sub}</span>` : ''}</div>`;
  if (t === 'daily') {
    el.innerHTML = `<div class="progc" id="progc"></div>${A ? `<section class="actsec">${head('Daily missions', `Resets in ${leftText(A.day_ends)}`)}<ul class="acts">${items.map(a => actRow(a)).join('')}</ul></section>` : ECO.actErr ? errState(ECO.actErr, () => renderActivities()) : ECO.ok ? '' : ecoNote('Missions')}`;
    if (PG) drawDaily(); else $('#progc').innerHTML = `<div class="card"><p class="lead" style="margin:0">Daily rewards need the latest database update (0013_rewards.sql).</p></div>`;
  } else if (!A) el.innerHTML = ECO.actErr ? errState(ECO.actErr, () => renderActivities()) : ecoNote('Activities');
  else if (t === 'weekly') el.innerHTML = `<section class="actsec">${head('This week', `Resets in ${leftText(A.week_ends)}`)}<ul class="acts">${items.map(a => actRow(a)).join('')}</ul></section>`;
  else {
    // One row per milestone: the first tier not claimed yet, with dots for all its tiers.
    const by = {}; items.forEach(a => (by[a.metric] = by[a.metric] || []).push(a));
    const rows = Object.values(by).sort((x, y) => x[0].sort - y[0].sort).map(ts => {
      ts.sort((x, y) => x.tier - y.tier); const cur = ts.find(a => !a.claimed) || ts[ts.length - 1], all = ts.every(a => a.claimed);
      const dots = `<span class="tiers" aria-label="Tier ${cur.tier} of ${ts.length}">${ts.map(a => `<i class="${a.claimed ? 'd' : a === cur ? 'c' : ''}"></i>`).join('')}<small>${all ? 'All tiers done' : `Tier ${cur.tier} of ${ts.length}`}</small></span>`;
      return actRow(all ? {...cur, claimed: true} : cur, dots);
    });
    el.innerHTML = `<section class="actsec">${head('Milestones', 'For good')}<ul class="acts">${rows.join('')}</ul></section>`;
  }
  el.onclick = async e => {
    const b = e.target.closest('[data-claim]'); if (!b || b.disabled) return;
    busy(b, true, '…');
    const {data, error} = await sb.rpc('activity_claim', {p_id: b.dataset.claim});
    if (error) { if (b.isConnected) busy(b, false); return toast(errMsg(error), 'err'); }
    const a = (ECO.acts?.items || []).find(x => x.id === b.dataset.claim);
    rewardPop(a ? a.title : 'Reward claimed', data);
    await Promise.all([loadProgress(), loadActs(), loadCounts()]);
    if (parse().a === 'activities') drawActs();
  };
}

/* ---------- the monthly calendar: one reward for each day you play this month ---------- */
let CAL = null, CAL_OK = true;
async function loadCal() {
  if (!CAL_OK || !sb || !user) return null;
  const {data, error} = await sb.rpc('my_calendar');
  if (error) { if (missing(error)) CAL_OK = false; return null; }
  CAL = data; return data;
}
const calReady = () => !!CAL && !CAL.claimedToday && CAL.claims < CAL.daysInMonth;
const LOOK_IC = {dice: '🎲', theme: '🎨', frame: '🖼️', title: '🏷️', sound: '🔊', stickers: '💬'};
const lookTitle = key => { const [k, id] = key.split(':'), x = itemOf(k, id), n = x ? x[1] : id; return k === 'stickers' ? `${n.replace(/ pack$/, '')} sticker pack` : `${n} ${(KIND_NAME[k] || k).toLowerCase().replace(/s$/, '')}`; };
const calMonth = m => { const [y, mo] = m.split('-').map(Number); return new Date(y, mo - 1, 1).toLocaleString('en-US', {month: 'long'}); };
// The day's main picture and its short label, for the tiles.
function calFace(d) {
  if (d.look) return [LOOK_IC[d.look.split(':')[0]] || '✨', esc(lookTitle(d.look))];
  if (d.item) return [ITEMS[d.item]?.[0] || '🎁', `${d.qty > 1 ? d.qty + ' × ' : ''}${esc(ITEMS[d.item]?.[1] || d.item)}`];
  if (d.gems) return [GEM, `${fmtN(d.gems)} gems`];
  return [COIN, `${fmtN(d.coins)} coins`];
}
const calChips = d => rewardChips({coins: d.coins, gems: d.gems, item: d.item, qty: d.qty}) + (d.look ? `<span class="rc i">${LOOK_IC[d.look.split(':')[0]] || '✨'}<b>${esc(lookTitle(d.look))}</b></span>` : '');
// The card on the Daily tab that leads to the calendar.
function calCard() {
  if (!CAL) return '';
  const next = CAL.days[CAL.claims], ready = calReady(), rare = CAL.days.slice(CAL.claims).find(d => d.rare);
  const sub = ready && next ? `Day ${next.day} is ready${next.rare ? ' · rare reward!' : ''}` : CAL.claims >= CAL.daysInMonth ? 'You collected every reward this month' : rare ? `Next rare reward on day ${rare.day}` : 'Come back tomorrow';
  return `<a class="calc${ready ? ' can' : ''}" href="#/calendar"><span class="lki">📅</span><span class="lkt"><b>${esc(calMonth(CAL.month))} calendar</b><small>${sub}</small></span><span class="lkgo">${ready ? 'Claim' : `${CAL.claims}/${CAL.daysInMonth}`}</span></a>`;
}
async function renderCalendar() {
  app.innerHTML = `${backLink()}<div class="page calp"><div class="shoph"><h1 class="sech" style="margin:0">Monthly calendar</h1><a class="wallink" href="#/wallet" id="calw" aria-label="Wallet"></a></div><div id="calb">${SK.rows(4)}</div></div>`;
  await Promise.all([PG ? null : loadProgress(), loadCal()]);
  if (parse().a === 'calendar') drawCalendar();
}
function drawCalendar() {
  const el = $('#calb'); if (!el) return;
  $('#calw') && ($('#calw').innerHTML = PG ? coinsHtml(PG.coins) + (eco() ? gemsHtml(PG.gems) : '') : '');
  if (!CAL) { el.innerHTML = `<div class="card"><p class="lead" style="margin:0">The monthly calendar needs the latest database update (0046_monthly_calendar.sql).</p></div>`; return; }
  const ready = calReady(), next = CAL.days[CAL.claims], left = CAL.daysInMonth - CAL.today;
  const tiles = CAL.days.map((d, i) => {
    const done = i < CAL.claims, now = ready && i === CAL.claims, [ic, lb] = calFace(d);
    const own = d.look && d.owned && !done ? `<small class="cown">Owned: +${fmtN(d.dupeGems)} gems instead</small>` : '';
    return `<li class="cday${done ? ' done' : ''}${now ? ' now' : ''}${d.rare ? ' rare' : ''}" title="Day ${d.day}: ${esc([d.coins ? fmtN(d.coins) + ' coins' : '', d.gems ? fmtN(d.gems) + ' gems' : '', d.item ? itemName(d.item, d.qty) : '', d.look ? lookTitle(d.look) : ''].filter(Boolean).join(', '))}"><span class="cn">${d.day}</span><span class="ci">${ic}</span><span class="cl">${lb}</span>${own}${done ? '<span class="cck" aria-label="Claimed">✓</span>' : ''}</li>`;
  }).join('');
  el.innerHTML = `<div class="calhero${ready ? ' can' : ''}${next?.rare ? ' rare' : ''}">
      <div class="cht"><b>${ready && next ? `Day ${next.day}` : CAL.claims >= CAL.daysInMonth ? 'All done!' : 'See you tomorrow'}</b><small>${ready && next ? (next.rare ? 'A rare reward is waiting' : 'Your reward for today') : `${CAL.claims} of ${CAL.daysInMonth} collected · ${left > 0 ? `${left} day${left === 1 ? '' : 's'} left this month` : 'last day of the month'}`}</small></div>
      ${ready && next ? `<div class="chr">${calChips(next)}</div><button class="btn gold" id="calclaim" type="button">Claim</button>` : ''}
    </div>
    <p class="small muted calnote">Claim one reward each day you play. Missed days aren't lost: you always get the next one. A new calendar starts on the 1st.</p>
    <ul class="calg">${tiles}</ul>`;
  const b = $('#calclaim'); if (b) b.onclick = async () => {
    busy(b, true, '…');
    const {data, error} = await sb.rpc('calendar_claim');
    if (error) { if (b.isConnected) busy(b, false); return toast(errMsg(error), 'err'); }
    rewardPop(data.look ? `${lookTitle(data.look)} unlocked!` : `Day ${data.day} claimed${data.rare ? '!' : ''}`, data);
    if (data.dupe) setTimeout(() => toast(`You already had that look, so you got ${fmtN(next.dupeGems)} gems instead`), 2200);
    await Promise.all([loadProgress(), loadCounts()]);
    homeExtras();
    if (parse().a === 'calendar') drawCalendar();
  };
}

/* ---------- the stash: every reward waiting to be claimed ---------- */
const SRC_IC = {season: '🏆', level: '⭐', challenge: '✅', all_challenges: '🏅', champion: '👑', prize: '🏆', gift_box: '🎁', referral: '💌', invited: '🎉'};
async function renderStash() {
  app.innerHTML = `${backLink()}<div class="page stashp"><div class="shoph"><h1 class="sech" style="margin:0">Stash</h1><a class="wallink" href="#/wallet" id="stw" aria-label="Wallet"></a></div><div id="stb">${SK.rows(3)}</div></div>`;
  await Promise.all([PG ? null : loadProgress(), loadStash()]);
  if (parse().a === 'stash') drawStash();
}
async function loadStash() {
  if (!ECO.ok) return null;
  const {data, error} = await sb.rpc('stash_list');
  if (error) { if (missing(error)) ECO.ok = false; ECO.stErr = missing(error) ? null : error; return null; }
  ECO.stash = data; ECO.stErr = null; return data;
}
function drawStash() {
  const el = $('#stb'); if (!el) return;
  $('#stw') && ($('#stw').innerHTML = PG ? coinsHtml(PG.coins) + (eco() ? gemsHtml(PG.gems) : '') : '');
  const S = ECO.stash;
  if (!S) { el.innerHTML = ECO.stErr ? errState(ECO.stErr, () => renderStash()) : ecoNote('The stash'); return; }
  const rows = [...S.pending.map(s => ({...s, k: 's'})), ...S.ready.map(a => ({...a, k: 'a'}))];
  const tot = rows.reduce((t, r) => ({coins: t.coins + (r.coins || 0), gems: t.gems + (r.gems || 0)}), {coins: 0, gems: 0});
  const ago = ts => { const m = Math.round((Date.now() - parseTs(ts)) / 6e4); return m < 1 ? 'just now' : m < 60 ? `${m} min ago` : m < 1440 ? `${Math.round(m / 60)} h ago` : shortDate(ts); };
  const row = r => r.k === 's'
    ? `<li class="sti"><span class="ai" aria-hidden="true">${SRC_IC[String(r.source).split(':')[0]] || '🎁'}</span><span class="at"><b>${esc(whyText(r.source))}</b><small>${ago(r.at)}</small><span class="arw">${rewardChips(r)}</span></span><button class="btn gold aclaim" type="button" data-s="${r.id}">Claim</button></li>`
    : `<li class="sti"><span class="ai" aria-hidden="true">${esc(r.icon)}</span><span class="at"><b>${esc(r.title)}</b><small>${r.kind === 'milestone' ? `Milestone · tier ${r.tier}` : r.kind === 'weekly' ? 'Weekly mission' : 'Daily mission'} · done</small><span class="arw">${rewardChips(r)}</span></span><button class="btn gold aclaim" type="button" data-a="${esc(r.id)}">Claim</button></li>`;
  el.innerHTML = `<section class="stsum${rows.length ? ' full' : ''}"><span class="chestart" aria-hidden="true">${rows.length ? '🧰' : '📦'}</span>
      <div><b>${rows.length ? `${rows.length} reward${rows.length === 1 ? '' : 's'} waiting` : 'Nothing waiting'}</b>${rows.length ? '' : '<small>Rewards from seasons, tournaments, levels, challenges and activities land here.</small>'}${rows.length ? `<span class="arw">${rewardChips(tot)}</span>` : ''}</div>
      ${rows.length > 1 ? `<button class="btn gold" id="stall" type="button">Claim all</button>` : ''}</section>
    ${rows.length ? `<ul class="acts stl">${rows.map(row).join('')}</ul>` : `<div class="actions inl"><a class="sec" href="#/activities">${ECO_IC.goals}<span>See activities</span></a><a class="sec" href="#/store">${ECO_IC.cart}<span>Open the shop</span></a></div>`}
    ${S.recent.length ? `<details class="strec"><summary>Claimed lately</summary><ul class="whist">${S.recent.map(r => `<li><span class="wi" aria-hidden="true">${SRC_IC[String(r.source).split(':')[0]] || '🎁'}</span><span class="wt"><b>${esc(whyText(r.source))}</b><small>${shortDate(r.claimed_at)}</small></span><span class="wamt">${rewardChips(r)}</span></li>`).join('')}</ul></details>` : ''}`;
  el.onclick = async e => {
    const b = e.target.closest('[data-s],[data-a],#stall'); if (!b || b.disabled) return;
    busy(b, true, '…');
    const {data, error} = b.id === 'stall' ? await sb.rpc('stash_claim_all') : b.dataset.s ? await sb.rpc('stash_claim', {p_id: +b.dataset.s}) : await sb.rpc('activity_claim', {p_id: b.dataset.a});
    if (error) { if (b.isConnected) busy(b, false); return toast(errMsg(error), 'err'); }
    rewardPop(b.id === 'stall' ? `${data.claimed} rewards claimed` : 'Claimed!', data);
    await Promise.all([loadProgress(), loadStash(), loadCounts()]);
    if (parse().a === 'stash') drawStash();
  };
}

/* ---------- the shop: deals, coins, gems, bundles and items. Paid with coins and gems only. ---------- */
const STORE_SECT = [['deals', 'Deals'], ['boxes', 'Boxes'], ['coins', 'Coins'], ['gems', 'Gems'], ['bundles', 'Bundles'], ['items', 'Items']];
async function renderStore() {
  markSeenToday('store');
  app.innerHTML = `${backLink()}<div class="page storep"><div class="shoph"><h1 class="sech" style="margin:0">Shop</h1><a class="wallink" href="#/wallet" id="stow" aria-label="Wallet"></a></div>
    <nav class="stnav" aria-label="Shop sections">${STORE_SECT.map(([k, l]) => `<a href="#/store" data-go="${k}">${l}</a>`).join('')}<a href="#/shop">Looks</a></nav>
    <div id="storeb">${SK.tiles(6)}</div></div>`;
  $('.stnav').onclick = e => { const a = e.target.closest('[data-go]'); if (!a) return; e.preventDefault(); document.getElementById('ss-' + a.dataset.go)?.scrollIntoView({behavior: 'smooth', block: 'start'}); };
  await Promise.all([PG ? null : loadProgress(), loadStore()]);
  if (parse().a !== 'store') return;
  drawStore();
  // #/store/coins and the like open the shop at that section.
  const sec = parse().b; if (sec) document.getElementById('ss-' + sec)?.scrollIntoView({block: 'start'});
}
async function loadStore() {
  if (!ECO.ok) return null;
  const {data, error} = await sb.rpc('store');
  if (error) { if (missing(error)) ECO.ok = false; ECO.soErr = missing(error) ? null : error; return null; }
  ECO.store = data; ECO.soErr = null; return data;
}
function drawStore() {
  const el = $('#storeb'); if (!el) return;
  $('#stow') && ($('#stow').innerHTML = PG ? coinsHtml(PG.coins) + (eco() ? gemsHtml(PG.gems) : '') : '');
  const S = ECO.store;
  if (!S) { el.innerHTML = ECO.soErr ? errState(ECO.soErr, () => renderStore()) : ecoNote('The shop') + `<div class="actions inl"><a class="sec" href="#/shop">${KICON.dice}<span>Open the locker</span></a></div>`; return; }
  const coins = PG?.coins || 0, gems = PG?.gems || 0;
  const price = o => o.cost_gems ? `${GEM}${fmtN(o.cost_gems)}` : `${COIN}${fmtN(o.cost_coins)}`;
  const can = o => o.left !== 0 && (o.cost_gems ? gems >= o.cost_gems : coins >= o.cost_coins);
  const buyBtn = (o, cls = '') => `<button class="btn ${o.cost_gems ? 'gemb' : 'gold'} sbuy${cls}" type="button" data-o="${esc(o.id)}"${can(o) ? '' : ' disabled'}>${o.left === 0 ? (o.once ? 'Bought' : 'Tomorrow') : price(o)}</button>`;
  const left = o => o.per_day ? `<small class="sleft">${o.left} of ${o.per_day} left today</small>` : '';
  const by = k => S.offers.filter(o => o.sect === k);
  const gift = S.gift, ready = parseTs(gift.ready_at) <= Date.now() - CLOCK.off;
  const pack = o => `<div class="pack${o.tag ? ' tagd' : ''}">${o.tag ? `<span class="ptag">${esc(o.tag)}</span>` : ''}<span class="pki" aria-hidden="true">${esc(o.icon)}</span><b class="pamt">${o.coins ? `${COIN}${fmtN(o.coins)}` : o.gems ? `${GEM}${fmtN(o.gems)}` : `${ITEMS[o.item]?.[0] || ''} ×${o.qty}`}</b><small>${esc(o.title)}</small>${left(o)}${buyBtn(o)}</div>`;
  const deal = d => { const it = itemOf(d.kind, d.id), nm = it ? it[1] : d.id, off = Math.round((1 - d.price / d.was) * 100);
    return `<div class="deal${d.owned ? ' own' : ''}"><span class="ptag">−${off}%</span><button class="pvb" type="button" data-pv="${esc(d.id)}" data-k="${esc(d.kind)}" aria-label="Try ${esc(nm)}">${previewOf(d.kind, d.id, nm)}</button><b>${esc(nm)}</b><small>${esc(KIND_NAME[d.kind]?.replace(/s$/, '') || d.kind)}</small><span class="was">${COIN}${d.was}</span>${d.owned ? '<span class="pill playing">Yours</span>' : `<button class="btn gold sbuy" type="button" data-d="${esc(d.kind)}:${esc(d.id)}"${coins < d.price ? ' disabled' : ''}>${COIN}${d.price}</button>`}</div>`; };
  const bundle = o => `<div class="bundle${o.left === 0 ? ' done' : ''}"><span class="ptag">${esc(o.tag || '')}</span><span class="bki" aria-hidden="true">${esc(o.icon)}</span><div class="bkt"><b>${esc(o.title)}</b><span class="arw">${rewardChips(o)}</span></div>${buyBtn(o)}</div>`;
  const boxOffer = o => `<div class="bxo ${esc(o.item)}">${o.tag ? `<span class="ptag">${esc(o.tag)}</span>` : ''}<span class="bxart">${boxSvg(o.item)}${o.qty > 1 ? `<i class="qty">×${o.qty}</i>` : ''}</span><b>${esc(o.title)}</b>${left(o)}${buyBtn(o)}<button class="lnk" type="button" data-odds="${esc(o.item)}">What's inside</button></div>`;
  const item = o => `<div class="sitem"><span class="ii" aria-hidden="true">${esc(o.icon)}<i class="qty">×${PG?.items?.[o.item] || 0}</i></span><span class="itx"><b>${esc(o.title)}${o.tag ? ` <em class="ptag in">${esc(o.tag)}</em>` : ''}</b><small>${esc(ITEMS[o.item]?.[2] || '')}</small></span>${buyBtn(o)}</div>`;
  el.innerHTML = `<section class="gift${ready ? ' ready' : ''}"><span class="gki" aria-hidden="true">🎁</span><div><b>Free gift</b><small>${ready ? `${gift.coins} coins, free every few hours` : `Next gift in ${leftText(gift.ready_at)}`}</small></div><button class="btn gold" id="sgift" type="button"${ready ? '' : ' disabled'}>${ready ? 'Claim' : leftText(gift.ready_at)}</button></section>
    <section class="ssec" id="ss-deals"><div class="acth"><h3>Daily deals</h3><span class="pill">Ends in ${leftText(S.deals_end)}</span></div><div class="dealg">${S.deals.map(deal).join('')}</div></section>
    ${by('boxes').length ? `<section class="ssec" id="ss-boxes"><div class="acth"><h3>Lucky boxes</h3><a class="invmore" href="#/inventory">Open yours ›</a></div><div class="boxshop">${by('boxes').map(boxOffer).join('')}</div><p class="small muted" style="margin:8px 0 0">Tap "What's inside" to see every prize and its chance.</p></section>` : ''}
    <section class="ssec" id="ss-coins"><div class="acth"><h3>Coins</h3><span class="pill">Paid with gems</span></div><div class="packg">${by('coins').map(pack).join('')}</div></section>
    <section class="ssec" id="ss-gems"><div class="acth"><h3>Gems</h3><span class="pill">Paid with coins</span></div><div class="packg">${by('gems').map(pack).join('')}</div><p class="small muted" style="margin:8px 0 0">Gems also come from activities, milestones, levels, Lucky dice and ranked seasons.</p></section>
    <section class="ssec" id="ss-bundles"><div class="acth"><h3>Bundles</h3></div><div class="bundg">${by('bundles').map(bundle).join('')}</div></section>
    <section class="ssec" id="ss-items"><div class="acth"><h3>Items</h3><a class="invmore" href="#/inventory">Inventory ›</a></div><div class="sitems">${by('items').map(item).join('')}</div></section>
    <a class="lockl" href="#/shop">${KICON.dice}<span><b>Looks</b></span>${ICONS.chev}</a>
    <p class="intro small">Coins and gems are play money. Nothing in the shop costs real money, and nothing can be cashed out.</p>`;
  el.onclick = async e => {
    const pv = e.target.closest('[data-pv]'); if (pv) return previewSheet(pv.dataset.k, pv.dataset.pv);
    const od = e.target.closest('[data-odds]'); if (od) return oddsSheet(od.dataset.odds);
    const g = e.target.closest('#sgift');
    if (g && !g.disabled) {
      busy(g, true, '…'); const {data, error} = await sb.rpc('store_gift');
      if (error) { if (g.isConnected) busy(g, false); return toast(errMsg(error), 'err'); }
      PG = data; applyLooks(); rewardPop('Free gift', {coins: S.gift.coins}); await loadStore(); return drawStore();
    }
    const b = e.target.closest('[data-o],[data-d]'); if (!b || b.disabled) return;
    const o = b.dataset.o ? S.offers.find(x => x.id === b.dataset.o) : null;
    const what = o ? o.title : itemOf(...b.dataset.d.split(':'))?.[1] || 'this';
    confirmTap(b, 'Tap to buy', async () => {
      busy(b, true, '…');
      const {data, error} = await sb.rpc('store_buy', {p_offer: o ? o.id : 'deal:' + b.dataset.d});
      if (error) { if (b.isConnected) busy(b, false); return toast(errMsg(error), 'err'); }
      PG = data; applyLooks();
      rewardPop(`${what}`, o ? o : {});
      if (!o) toast('Bought. Put it on in the locker.');
      await loadStore(); if (parse().a === 'store') drawStore();
    });
  };
}

/* ---------- invite friends (referrals) ---------- */
// Your friend code is your invite code. A new player uses it once, in their first 14 days, and both of you
// get rewards in three steps. Everything is checked and paid on the server (0030_referrals_lucky_boxes.sql).
const REF = {info: null, err: null};
const refLink = code => shareUrl('invite/' + code, 'r/' + code);
const REF_STEP = {join: 'joined', play: 'played 3 games', level: 'reached level 5'};
async function loadRef() {
  const {data, error} = await sb.rpc('referral_info');
  if (error) { REF.err = missing(error) ? 'missing' : error; return null; }
  REF.info = data; REF.err = null; return data;
}
// A code from an invite link waits on this phone until it can be used (after signing in or saving a guest's progress).
async function tryRef() {
  const code = PREF.get('ref', ''); if (!code || !user || isGuest() || !ECO.ok) return;
  const {error} = await sb.rpc('referral_redeem', {p_code: code});
  if (error) { if (!missing(error) && !/network|fetch/i.test(error.message || '')) PREF.set('ref', ''); return; }
  PREF.set('ref', ''); REF.info = null;
  rewardPop('Welcome gift', {coins: 500, gems: 10, item: 'box_lucky', qty: 1});
  toast('Your welcome gift is in the stash'); loadCounts();
}
const stepChips = (s, who) => rewardChips({coins: s[who + '_coins'], gems: s[who + '_gems'], item: s[who + '_box'], qty: s[who + '_box'] ? 1 : 0});
function stepTotal(steps, who) {
  const t = {coins: 0, gems: 0, items: {}};
  steps.forEach(s => { t.coins += s[who + '_coins']; t.gems += s[who + '_gems']; const b = s[who + '_box']; if (b) t.items[b] = (t.items[b] || 0) + 1; });
  return t;
}
async function renderInvite() {
  app.innerHTML = `${backLink()}<div class="page refp"><div class="shoph"><h1 class="sech" style="margin:0">Invite friends</h1><a class="wallink" href="#/wallet" id="rfw" aria-label="Wallet"></a></div><div id="rfb">${SK.rows(3)}</div></div>`;
  // The referral check runs first, so a friend who just finished their games already counts for the milestones.
  await Promise.all([PG ? null : loadProgress(), loadRef().then(loadActs)]);
  if (parse().a === 'invite') drawInvite();
}
function drawInvite() {
  const el = $('#rfb'); if (!el) return;
  $('#rfw') && ($('#rfw').innerHTML = PG ? coinsHtml(PG.coins) + (eco() ? gemsHtml(PG.gems) : '') : '');
  if (REF.err === 'missing') { el.innerHTML = `<div class="card"><p class="lead" style="margin:0">Inviting friends needs the latest database update (0030_referrals_lucky_boxes.sql).</p></div>`; return; }
  if (REF.err || !REF.info) { el.innerHTML = errState(REF.err, () => renderInvite()); return; }
  const I = REF.info, steps = I.steps || [], link = I.code ? refLink(I.code) : '';
  const msg = encodeURIComponent(`Play dice games with me on Game Night! Use my invite code ${I.code} and we both get coins, gems and lucky boxes: ${link}`);
  const share = I.guest
    ? `<button class="btn gold" id="rfsave" type="button">Save your progress to get your invite code</button>`
    : `<div class="rfcode"><span><small>Your invite code</small><b id="rfc">${esc(I.code || '')}</b></span><button class="sec" id="rfcc" type="button">Copy code</button></div>
      <div class="invite"><button class="sec" id="rfcp" type="button">Copy link</button>${navigator.share ? '<button class="sec" id="rfsh" type="button">Share</button>' : ''}<a class="wa" href="https://wa.me/?text=${msg}" target="_blank" rel="noopener">${waIcon}WhatsApp</a></div>`;
  const dots = f => `<span class="rfdots">${[['Joined', true], [`${f.games}/3 games`, f.played], [`Level ${Math.min(f.level, 5)}/5`, f.leveled]].map(([l, d]) => `<i class="${d ? 'd' : ''}">${d ? '✓ ' : ''}${esc(l)}</i>`).join('')}</span>`;
  const friends = (I.friends || []).map(f => `<li class="rff">${fav(f.user_id, f.name, false)}<span class="at"><b>${esc(f.name)}</b>${dots(f)}</span></li>`).join('');
  const tiers = (ECO.acts?.items || []).filter(a => a.metric === 'referrals').sort((a, b) => a.tier - b.tier);
  const cur = tiers.find(a => !a.claimed);
  el.innerHTML = `<section class="rfhero"><div class="rfart" aria-hidden="true">${boxSvg('box_gold')}<span class="rfenv">💌</span>${boxSvg('box_lucky')}</div>
      <h2>Invite friends. You both win.</h2>
      <p>For every friend who joins with your code and plays, you get up to</p><div class="arw rfbig">${rewardChips(stepTotal(steps, 'inviter'))}</div>
      <p>and your friend gets</p><div class="arw rfbig">${rewardChips(stepTotal(steps, 'invitee'))}</div>
      ${share}</section>
    ${I.invited_by ? `<section class="rfby">${fav(I.invited_by.user_id, I.invited_by.name, false)}<span><small>You were invited by</small><b>${esc(I.invited_by.name)}</b></span></section>` : ''}
    <section class="actsec"><div class="acth"><h3>How it works</h3><span class="pill">Rewards go to your stash</span></div>
      <ol class="rfsteps">${steps.map((s, i) => `<li><span class="rfn">${i + 1}</span><div class="rfst"><b>Your friend ${esc(s.title.charAt(0).toLowerCase() + s.title.slice(1))}</b>
        <div class="rfwho"><span><small>You get</small><span class="arw">${stepChips(s, 'inviter')}</span></span><span><small>They get</small><span class="arw">${stepChips(s, 'invitee')}</span></span></div></div></li>`).join('')}</ol></section>
    <section class="actsec"><div class="acth"><h3>Your friends</h3><span class="pill">${I.joined} joined · ${I.qualified} played</span></div>
      ${friends ? `<ul class="acts rfl">${friends}</ul>` : `<div class="rfempty">Nobody yet. Send your link to a friend. When they join, you both get your first rewards straight away.</div>`}</section>
    ${tiers.length ? `<section class="actsec"><div class="acth"><h3>Invite milestones</h3><span class="pill">${cur ? `Next: ${cur.goal} friend${cur.goal === 1 ? '' : 's'}` : 'All done'}</span></div>
      <p class="small muted" style="margin:0 0 10px">A friend counts once they've played 3 games. Claim each tier to unlock the next.</p>
      <ul class="acts" id="rftiers">${tiers.map(a => actRow({...a, claimed: a.claimed}, '')).join('')}</ul></section>` : ''}
    ${I.can_redeem ? `<section class="card rfredeem"><h3>Got an invite code?</h3><p class="small muted" style="margin:0 0 10px">New players can use a friend's code until ${shortDate(I.redeem_until)}. You both get rewards.</p>
      <form id="rff" class="rfform"><input class="in codein" id="rfi" maxlength="6" placeholder="ABC123" autocomplete="off" autocapitalize="characters" spellcheck="false" aria-label="Invite code"><button class="btn gold" type="submit">Use code</button></form><div id="rfx"></div></section>` : ''}
    <p class="intro small">Up to ${I.max} friends can use one code. Coins, gems and boxes are play money.</p>`;
  if ($('#rfsave')) $('#rfsave').onclick = () => upgradeSheet('Save your progress to get your invite code and rewards for every friend you bring in.');
  if ($('#rfcc')) $('#rfcc').onclick = async () => { try { await navigator.clipboard.writeText(I.code); toast('Code copied'); } catch (e) { toast(I.code); } };
  if ($('#rfcp')) $('#rfcp').onclick = () => copy(link);
  if ($('#rfsh')) $('#rfsh').onclick = () => navigator.share({title: 'Play with me on Game Night', text: `Use my invite code ${I.code} and we both get rewards`, url: link}).catch(() => {});
  const inp = $('#rfi'); if (inp) inp.oninput = () => { inp.value = inp.value.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 6); };
  if ($('#rff')) $('#rff').onsubmit = async e => {
    e.preventDefault(); const b = e.target.querySelector('button'); if (inp.value.length !== 6) return $('#rfx').innerHTML = `<div class="err">Invite codes have 6 letters and numbers.</div>`;
    busy(b, true, '…');
    const {data, error} = await sb.rpc('referral_redeem', {p_code: inp.value});
    if (error) { busy(b, false); $('#rfx').innerHTML = `<div class="err">${esc(errMsg(error))}</div>`; return; }
    REF.info = data; rewardPop(`Invited by ${data.invited_by?.name || 'a friend'}`, {coins: 500, gems: 10, item: 'box_lucky', qty: 1});
    toast('Your welcome gift is in the stash'); loadCounts(); drawInvite();
  };
  const tl = $('#rftiers'); if (tl) tl.onclick = async e => {
    const b = e.target.closest('[data-claim]'); if (!b || b.disabled) return;
    busy(b, true, '…');
    const {data, error} = await sb.rpc('activity_claim', {p_id: b.dataset.claim});
    if (error) { if (b.isConnected) busy(b, false); return toast(errMsg(error), 'err'); }
    rewardPop('Invite milestone', data);
    await Promise.all([loadProgress(), loadActs(), loadCounts()]);
    if (parse().a === 'invite') drawInvite();
  };
}
// Someone opened an invite link.
async function renderRefLanding(code) {
  code = String(code || '').toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 6);
  app.innerHTML = `<div class="loading" role="status"><div class="dload" aria-hidden="true"><i></i><i></i></div><p>Opening your invite…</p></div>`;
  const {data: p} = await sb.rpc('friend_code_preview', {p_code: code});
  if (parse().a !== 'r') return;
  const page = inner => { app.innerHTML = `${backLink('#/', 'Home')}<div class="center" style="min-height:auto"><div class="card narrow rfland"><div class="rfart" aria-hidden="true">${boxSvg('box_lucky')}<span class="rfenv">💌</span></div>${inner}</div></div>`; };
  if (!p) return page(`<h2>Invite not found</h2><p class="lead">No player has the invite code <b>${esc(code)}</b>. Check it with your friend.</p><a class="btn gold" href="#/">Go home</a>`);
  if (p.relation === 'me') return page(`<h2>This is your invite link</h2><p class="lead">Send it to friends. When they join, you both get rewards.</p><a class="btn gold" href="#/invite">See your invites</a>`);
  const gift = `<div class="arw rfbig">${rewardChips({coins: 500, gems: 10, item: 'box_lucky', qty: 1})}</div>`;
  if (isGuest()) {
    PREF.set('ref', code);
    page(`<h2>${esc(p.name)} invited you</h2><p class="lead">Save your progress to get your welcome gift. You're playing as a guest right now.</p>${gift}<button class="btn gold" id="rfsv" type="button">Save progress and claim</button>`);
    $('#rfsv').onclick = () => upgradeSheet(`Save your progress to get ${p.name}'s welcome gift.`);
    return;
  }
  const {data, error} = await sb.rpc('referral_redeem', {p_code: code});
  PREF.set('ref', '');
  if (parse().a !== 'r') return;
  if (error) return page(`<h2>${esc(p.name)} invited you</h2><div class="err">${esc(errMsg(error))}</div><div class="actions"><a class="btn gold" href="#/invite">Invite your own friends</a></div>`);
  REF.info = data; loadCounts(); confetti(); beep('win');
  page(`<h2>Welcome! You and ${esc(p.name)} are friends now</h2><p class="lead">Your welcome gift is waiting in the stash.</p>${gift}<div class="actions"><a class="btn gold" href="#/stash">Claim it</a><a class="btn soft" href="#/invite">Invite your own friends</a></div>`);
}

/* ---------- lucky boxes ---------- */
const BOX_IDS = ['box_lucky', 'box_gold', 'box_diamond'];
const BOX_COL = {box_lucky: ['#34d399', '#059669', '#fde047'], box_gold: ['#fcd34d', '#d97706', '#ef4444'], box_diamond: ['#7dd3fc', '#7c3aed', '#f9a8d4']};
setTimeout(() => BOX_IDS.forEach(id => { ITEMS[id][0] = boxSvg(id, 'bxi'); }));
// A gift box drawn in the box's colours. The lid is its own group so it can lift off when the box opens.
function boxSvg(id, cls = '') {
  const [a, b, r] = BOX_COL[id] || BOX_COL.box_lucky, g = 'bg' + id;
  return `<svg class="bxsvg ${cls}" viewBox="0 0 64 64" aria-hidden="true"><defs><linearGradient id="${g}" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="${a}"/><stop offset="1" stop-color="${b}"/></linearGradient></defs>
    <rect x="10" y="28" width="44" height="30" rx="4" fill="url(#${g})"/><rect x="29" y="28" width="6" height="30" fill="${r}"/>${id === 'box_diamond' ? '<path d="M18 40l4-4 4 4-4 6z" fill="#fff" opacity=".7"/>' : ''}
    <g class="bxlid"><rect x="7" y="20" width="50" height="11" rx="3" fill="url(#${g})" stroke="rgba(0,0,0,.12)"/><rect x="29" y="20" width="6" height="11" fill="${r}"/>
    <path d="M32 20c-4-9-15-9-13-2 1 3 8 3 13 2zM32 20c4-9 15-9 13-2-1 3-8 3-13 2z" fill="${r}" stroke="rgba(0,0,0,.15)"/></g></svg>`;
}
let BOX_ODDS = null;
async function oddsSheet(id) {
  if (!BOX_ODDS) { const {data, error} = await sb.rpc('box_odds'); if (error) return toast(errMsg(error), 'err'); BOX_ODDS = data; }
  const rows = (BOX_ODDS[id] || []).map(o => `<li><span>${o.prize === 'look' ? '✨ A look you don\'t own yet' : o.item ? `${ITEMS[o.item]?.[0] || ''} ${o.qty} × ${esc(ITEMS[o.item]?.[1] || o.item)}` : o.coins ? `${COIN} ${fmtN(o.coins)} coins` : `${GEM} ${fmtN(o.gems)} gems`}</span><b>${o.pct}%</b></li>`).join('');
  sheet(`<div class="oddh">${boxSvg(id)}<h2>${esc(ITEMS[id][1])}</h2></div><p class="lead">${esc(ITEMS[id][2])} Every box gives one of these, picked on the server:</p><ul class="odds">${rows}</ul>`);
}
// Opens one box: the lid lifts, light comes out, and the prize card grows in. No shaking.
async function openBox(id) {
  const s = sheet(`<div class="bxstage"><div class="bxglow"></div>${boxSvg(id, 'big')}</div><div class="bxres" id="bxres"><p class="muted">Opening your ${esc(ITEMS[id][1].toLowerCase())}…</p></div>`);
  s.el.classList.add('bxsheet'); beep('roll'); buzz(30);
  const [{data, error}] = await Promise.all([sb.rpc('box_open', {p_box: id}), new Promise(r => setTimeout(r, 900))]);
  if (!s.el.isConnected) { if (data) { PG = data.progress; redrawEco(); } return; }
  if (error) { $('#bxres', s.el).innerHTML = `<div class="err">${esc(errMsg(error))}</div>`; return; }
  PG = data.progress; applyLooks();
  const p = data.prize, left = PG.items?.[id] || 0;
  s.el.querySelector('.bxstage').classList.add('open'); confetti(); beep('win'); buzz([40, 30, 80]);
  let what;
  if (p.prize === 'look') { const it = itemOf(p.kind, p.id), nm = it ? it[1] : p.id; what = `<div class="bxlook">${previewOf(p.kind, p.id, nm)}</div><b class="bxname">New ${esc((KIND_NAME[p.kind] || '').toLowerCase().replace(/s$/, ''))}: ${esc(nm)}</b>`; }
  else if (p.item) what = `<span class="bxbig">${ITEMS[p.item]?.[0] || '🎁'}</span><b class="bxname">${p.qty} × ${esc(ITEMS[p.item]?.[1] || p.item)}</b>`;
  else what = `<div class="arw rfbig">${rewardChips(p)}</div><b class="bxname">${p.gems ? `${fmtN(p.gems)} gems` : `${fmtN(p.coins)} coins`}</b>`;
  $('#bxres', s.el).innerHTML = `<div class="bxcard">${what}${p.note ? `<small>${esc(p.note)}</small>` : ''}</div>
    <div class="actions">${p.prize === 'look' ? `<button class="btn gold" id="bxuse" type="button">Use it now</button>` : ''}${left ? `<button class="${p.prize === 'look' ? 'sec' : 'btn gold'}" id="bxmore" type="button">Open another (${left} left)</button>` : ''}<button class="sec" id="bxdone" type="button">Done</button></div>`;
  $('#bxdone', s.el).onclick = () => s.close();
  if ($('#bxmore', s.el)) $('#bxmore', s.el).onclick = () => { s.close(); openBox(id); };
  if ($('#bxuse', s.el)) $('#bxuse', s.el).onclick = () => { s.close(); takeItem(null, p.kind, p.id, false); };
  redrawEco();
}
function boxesHtml(where) {
  const have = BOX_IDS.filter(id => (PG?.items?.[id] || 0) > 0);
  if (!have.length) return `<a class="invempty" href="#/store"><span>🎁</span><b>No boxes yet</b><small>Get them by inviting friends, finishing activities and milestones, or in the shop.</small></a>`;
  return `<div class="boxg">${have.map(id => `<div class="boxc ${id}"><span class="bxart">${boxSvg(id)}<i class="qty">×${PG.items[id]}</i></span><b>${esc(ITEMS[id][1])}</b><button class="btn gold" type="button" data-open="${id}">Open</button><button class="lnk" type="button" data-odds="${id}">What's inside</button></div>`).join('')}</div>`;
}

/* ---------- gem re-rolls in Double six ---------- */
// What the re-roll button needs, or null when there's no re-roll to offer right now.
function rerollState(room, players) {
  // Same lock as the die: no re-roll button until the last roll has landed and the room is read again.
  if (!room || room.game !== 'double_six' || room.status !== 'playing' || !(room.rules.reroll > 0) || room.kind === 'ranked' || R.watch || !rollReady() || !ECO.ok) return null;
  const cur = players.find(p => p.seat === room.turn_seat); if (!cur || cur.user_id !== user.id) return null;
  if ((room.state && room.state.chain || []).length || (room.state && room.state.so)) return null;
  const main = ((cur.state && cur.state.results) || []).filter(r => !r.so).length;
  if (main < 1 || main >= room.rules.results) return null;
  const used = R.rrRound === room.round ? R.rrUsed || 0 : 0; if (used >= room.rules.reroll) return null;
  return {left: room.rules.reroll - used, cost: ECO.store?.reroll_gems || 5, token: PG?.items?.dice_reroll || 0};
}
function doReroll(b) {
  if (!rollReady()) return;
  const c = ctx(), rr = c.reroll; if (!rr) return;
  if (!rr.token && PG && PG.gems < rr.cost) return toast(`A re-roll costs ${rr.cost} gems. Earn gems in Activities or get them in the Shop.`, 'err');
  confirmTap(b, 'Tap again', async () => {
    if (!rollReady() || !ctx().reroll) return;
    const r = R; b.remove();
    R.rolling = true; R.game.startTumble(); beep('roll'); buzz(30);
    const {data, error} = await rollCall('dice_reroll', R.room.id);
    if (R !== r) return;
    R.rolling = false;
    if (error) { R.game.stopTumble(); toast(missing(error) ? 'Re-rolls need the latest database update (0029).' : errMsg(error), 'err'); refresh(); return; }
    R.rrRound = R.room.round; R.rrUsed = (R.room.rules.reroll || 0) - (data.reroll_left ?? 0);
    if (PG) { if (data.token) PG.items = {...(PG.items || {}), dice_reroll: Math.max(0, (PG.items?.dice_reroll || 1) - 1)}; else PG.gems = Math.max(0, PG.gems - rr.cost); paintWallet(); }
    toast(`Your ${data.rerolled} is gone. Here's the new roll!`);
    R.seen.add(data.id); lockRoll(data.id);
    const ev = {id: data.id, user_id: user.id, seat: c.cur.seat, round: R.room.round, kind: 'roll', data: {...data, name: c.cur.name}};
    queue(() => R.mounted && R.game.animate(ev, ctx()));
  });
}

/* ---------- head-to-head on a player's profile ---------- */
async function loadH2H(uid) {
  const el = $('#h2h'); if (!el) return;
  const {data, error} = await sb.rpc('head_to_head', {p_user: uid});
  if (error || !data || !data.games || !$('#h2h')) return;
  const p = PROF && PROF.user_id === uid ? PROF.name.split(' ')[0] : 'them';
  el.hidden = false;
  // A slim bar like the XP bar on your own profile: your wins in gold from the left, theirs from the right.
  const won = data.me + data.them, mine = won ? Math.round(data.me / won * 100) : 50;
  el.innerHTML = `<div class="h2t"><span class="hl">You vs ${esc(p)}</span><small>${data.games} game${data.games === 1 ? '' : 's'} together</small></div>
    <div class="h2s" role="img" aria-label="You won ${data.me}, ${esc(p)} won ${data.them}"><b class="h2me">${data.me}</b><span class="h2bar"><i style="width:${mine}%"></i></span><b>${data.them}</b></div>`;
}


/* ---------- quick match, ranked tiers and monthly seasons (0014) ---------- */
let RK = null, RK_OK = true;
const TIERS = {bronze: ['Bronze', 0, 300], silver: ['Silver', 300, 700], gold: ['Gold', 700, 1200], diamond: ['Diamond', 1200, null]};
const tierChip = t => t ? `<span class="tier t-${t}">${TIERS[t][0]}</span>` : '';
const MEDAL = ['', '🥇', '🥈', '🥉'];
const tierOf = pts => Object.keys(TIERS).filter(k => pts >= TIERS[k][1]).pop() || 'bronze';
const seasonName = s => { const [y, m] = s.split('-').map(Number); return new Date(y, m - 1, 1).toLocaleDateString(undefined, {month: 'long', year: 'numeric'}); };
async function loadRanked() {
  if (!RK_OK || !sb || !user) return null;
  const {data, error} = await sb.rpc('my_ranked');
  if (error) { if (error.code === 'PGRST202' || /my_ranked/.test(error.message || '')) RK_OK = false; return null; }
  RK = data; return data;
}
async function findMatch(game, ranked, btn) {
  if (QS.look && $('#qs')) return;   // a second tap on Play
  const stake = ranked || isGuest() ? 0 : QS.stake;
  const args = stake ? {p_game: game, p_ranked: ranked, p_stake: stake} : {p_game: game, p_ranked: ranked};
  if (GAMES[game] && GAMES[game].levels) args.p_level = QS.level || GAMES[game].defaults.level;
  // Play goes straight to the search screen. The seat is taken behind it.
  const from = location.hash, look = QS.look = {at: Date.now(), cancel: false};
  drawSearch({kind: ranked ? 'ranked' : 'quick', game, stake, rules: args.p_level ? {level: args.p_level} : {}});
  let {data, error} = await sb.rpc('quick_match', args);
  // A database without the boards (before 0056) doesn't know p_level: match on the classic board instead.
  if (error && error.code === 'PGRST202' && args.p_level) { delete args.p_level; ({data, error} = await sb.rpc('quick_match', args)); }
  // Cancelled (or the page left) while the seat was being taken: give the seat back.
  if (QS.look !== look || look.cancel || location.hash !== from) {
    if (QS.look === look) QS.look = null;
    if (!error && data) sb.from('game_rooms').select('id,status').eq('code', data).maybeSingle().then(({data: r}) => { if (r && r.status === 'lobby') sb.rpc('room_leave', {p_room: r.id}).then(() => {}, () => {}); }, () => {});
    return;
  }
  if (error) { QS.look = null; route(); return toast(error.code === 'PGRST202' ? 'Quick match needs the latest database update (0014_ranked_seasons.sql).' : errMsg(error)); }
  QS.found = data;
  go('#/room/' + data, parse().a === 'quick' ? 'replace' : undefined);
}
const QS = {game: 'double_six', stake: 0, level: null, look: null};
const STAKES = [0, 25, 50, 100, 250, 500];
const ROOM_STAKES = g => [0, ...tablesOf(g)];
const stakeChips = (cur, id, max, list = STAKES) => `<div class="chips stakes" id="${id}" role="group" aria-label="Coins each player puts in">${list.map(v => `<button type="button" class="chip2" data-st="${v}" aria-pressed="${v === cur}"${max != null && v > max ? ' disabled' : ''}>${v ? `${COIN}${fmtK(v)}` : 'Free'}</button>`).join('')}</div>`;
function renderQuick(ranked) { return renderSetup('quick', !!ranked); }
// A quick or ranked room before the second player arrives, like the big mobile games' matchmaking: your card and a rolling
// opponent card facing off, the table's name and colours, the prize in the middle, a timer and a way out.
// mmHtml draws it; drawSearch shows it while looking, and vsFound shows it again with the opponent once they sit down.
function mmLevel(uid) { const l = uid === user.id ? PG?.level : COS.get(uid)?.level; return l ? `<span class="mmlv">${ICONS.star}Level ${l}</span>` : ''; }
function mmHtml(room, opp) {
  const ranked = room.kind === 'ranked', g = GAMES[room.game] || R?.game || {}, stake = !ranked && room.stake ? room.stake : 0, L = stake ? lookOf(stake) : null;
  const head = ranked ? `<span class="mmem" aria-hidden="true">${MEDAL_RK}</span><b>Ranked</b><small>${RK ? esc(TIERS[RK.tier]?.[0] || '') + ' · ' : ''}Win +25 points</small>`
    : L ? `${L.icon ? `<span class="mmem" aria-hidden="true">${esc(L.icon)}</span>` : ''}<b>${esc(L.name)}</b>${L.tagline ? `<small>${esc(L.tagline)}</small>` : ''}`
    : '<span class="mmem" aria-hidden="true">🤝</span><b>Free table</b><small>No entry · A win pays 25 coins</small>';
  const prize = ranked ? `<span class="mmpz"><small>Win</small><b>+25</b><i>points</i></span>`
    : stake ? `<span class="mmpz">${coinPile(tierIx(stake))}<small>Prize</small><b>${COIN}${fmtShort(stake * 2)}</b><i>Entry ${COIN}${fmtShort(stake)} each · Ranked</i></span>`
    : `<span class="mmpz"><small>Win</small><b>${COIN}25</b><i>Free table</i></span>`;
  const me = `<div class="mmp mine">${av(0, nameOf(user), user.id)}<b>${esc(nameOf(user))}</b>${mmLevel(user.id)}</div>`;
  // While looking, the opponent's photo spins through faces like a slot machine.
  const faces = 'ADKMRSZBHNTJ'.split('').map((c, k) => `<span class="av" style="background:${COLORS[(k * 5) % COLORS.length]}">${c}</span>`).join('');
  const them = opp ? `<div class="mmp them got">${av(opp.seat, opp.name, opp.user_id)}<b>${esc(opp.name || 'Player')}</b>${mmLevel(opp.user_id)}</div>`
    : `<div class="mmp them"><span class="mmslot" aria-hidden="true"><span class="mmreel">${faces}${faces}</span><span class="av mmq">?</span></span><b class="mmwait">Searching…</b></div>`;
  const where = `${esc(g.title || '')}${g.levelName ? ' · ' + esc(g.levelName(room.rules)) : ''} · ${ranked ? 'Ranked' : stake ? `${fmtK(stake)} coins each` : 'Casual'}`;
  return `<div class="mm${opp ? ' found' : ''}${ranked ? ' mmrk' : stake ? '' : ' mmfree'}${stake ? ' ' + lookCls(stake) : ''}"${stake ? ` style="${lookVars(stake)}"` : ''}>
    <div class="mmtop">${head}</div>
    <div class="mmvs">${me}<span class="mmx" aria-hidden="true">VS</span>${them}</div>
    <div class="mmpot">${prize}</div>
    <p class="mmst">${opp ? '<b>Opponent found!</b>' : `<span class="mmlook">Looking for a player</span> · <b id="qt">0:00</b>`}</p>
    <p class="lead mmg">${where}</p></div>`;
}
// The search screen. Play draws it at once with what was picked (draft), before the seat is even taken; the room fills it in.
function drawSearch(draft) {
  const room = draft || R.room, ranked = room.kind === 'ranked';
  if (!draft) { if (!R.searchAt) R.searchAt = QS.look?.at || Date.now(); QS.look = null; }
  const since = () => (R && R.searchAt) || QS.look?.at || Date.now();
  if (ranked && !RK) loadRanked();
  if (!PG) loadProgress().then(() => { const lv = $('#qs .mine'); if (lv && PG && !$('.mmlv', lv)) lv.insertAdjacentHTML('beforeend', mmLevel(user.id)); });
  let el = $('#qs');
  if (!el) {
    app.innerHTML = `<div class="qstep qssearch" id="qs" role="status" aria-label="Looking for a player"><div class="mmwrap">${mmHtml(room, null)}
      <p class="small mmnet" id="qnet" hidden>Waiting for your internet to come back…</p>
      <div id="qfb" hidden><p class="small mmfb">Nobody's free right now. You can keep looking or play the computer.</p>
        <button class="btn gold" id="qcpu" type="button">${ICONS.bot} Play the computer</button></div>
      <div class="actions"><button class="btn soft mmcancel" id="qc" type="button">Cancel</button></div></div></div>`;
    el = $('#qs'); paintAvatars(el);
    const tick = () => {
      if (!$('#qs')) return clearInterval(t);
      const s = Math.floor((Date.now() - since()) / 1000);
      $('#qt').textContent = `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
      $('#qnet').hidden = navigator.onLine !== false;
      if (s >= 30) $('#qfb').hidden = false;
    };
    const t = setInterval(tick, 1000); tick();
  }
  if (draft) {
    // Cancel before the seat is taken: findMatch gives it back when the answer comes.
    $('#qc').onclick = () => { if (QS.look) QS.look.cancel = true; QS.look = null; route(); };
    $('#qcpu').onclick = () => { if (QS.look) QS.look.cancel = true; QS.look = null; playCpu(room); };
    return;
  }
  if (el.dataset.wired) return;
  el.dataset.wired = '1';
  $('#qc').onclick = async e => {
    const b = e.currentTarget; busy(b, true, 'Cancelling…');
    const id = room.id; leaveRoomView();
    const {error} = await sb.rpc('room_leave', {p_room: id});
    if (error) toast(errMsg(error), 'err');
    replaceHash(room.kind === 'ranked' ? '#/ranked' : '#/quick/' + room.game);   // back to the tables
  };
  // Playing the computer gives up the seat first, so nobody is matched with an empty chair.
  $('#qcpu').onclick = () => { const id = room.id; leaveRoomView(); sb.rpc('room_leave', {p_room: id}).then(() => {}, () => {}); playCpu(room); };
  // "Still here" every 20 seconds, so the table stays findable however long the search lasts (0072). If the table was
  // cleared meanwhile, look again at the same table; if a game started, the room moves on by itself.
  const beat = setInterval(async () => {
    const on = () => $('#qs') && R && R.room?.id === room.id && R.mode === 'lobby';
    if (!on()) return clearInterval(beat);
    const {data, error} = await sb.rpc('quick_alive', {p_room: room.id});
    if (error) { if (error.code === 'PGRST202') clearInterval(beat); return; }
    if (data !== false || !on()) return;
    const {data: row} = await sb.from('game_rooms').select('status').eq('id', room.id).maybeSingle();
    if (!on()) return;
    if (row) return refresh();
    clearInterval(beat); leaveRoomView();
    QS.stake = room.stake || 0; if (room.rules && room.rules.level) QS.level = room.rules.level;
    findMatch(room.game, room.kind === 'ranked');
  }, 20000);
}
function playCpu(room) { CPUSET.game = room.game; CPUSET.bots = 1; CPUSET.rules = {...GAMES[room.game].defaults, ...(room.rules && room.rules.level ? {level: room.rules.level} : {}), _g: room.game}; go('#/cpu/play'); }

/* ---------- quick and ranked matches, one screen at a time ----------
   Play → Looking for a player → Player found → Coins into the pot (coin tables) → Get ready → the board
   → Game over → You won the pot (coin tables, the winner) → Results.
   Each step is its own full screen, shown in turn, so nothing is ever drawn over the board. A tap moves on. */
// Every match a player starts, whatever the room, goes through the same screens (0073).
const stepsOn = room => !!room && room.id !== 'cpu';
// Quick match and Ranked only: no room code, a Leave button instead of Close room, the screen's title.
const quickOn = room => !!room && (room.kind === 'quick' || room.kind === 'ranked') && !room.match_id;
const pause = ms => new Promise(r => setTimeout(r, ms));
function mountBoard() { app.innerHTML = '<div id="gv"></div>'; R.game.mount($('#gv'), ctx()); R.mounted = true; LITE.watch(); }
function unmountBoard() { if (R && R.mounted) { R.game.unmount(); R.mounted = false; } $('.ldwait')?.remove(); }
// The board is on this phone's screen: tell the server (0073). Nobody rolls and no turn clock runs until every
// player's board is up. Asks again every 2.5 s while others are still loading; the server calls the match off
// (coins back) if a board isn't up within 30 seconds.
function boardLoaded() {
  const r = R;
  if (!r || r.watch || r.mode !== 'playing' || !r.mounted || !r.room?.load_until || r.loadOn) return;
  r.loadOn = true;
  const ping = async () => {
    if (R !== r || !r.alive || r.mode !== 'playing' || !r.room?.load_until) { r.loadOn = false; return; }
    const {data, error} = await sb.rpc('room_loaded', {p_room: r.room.id});
    if (R !== r || !r.alive) return;
    if (error?.code === 'PGRST202') { r.loadOn = false; return; }
    if (data === 'go' || data === 'cancelled' || error) refresh();
    if (data === 'wait' || error) setTimeout(ping, 2500); else r.loadOn = false;
  };
  ping();
}
// While the boards load: who we're waiting for, over the board.
function paintLoadWait() {
  let el = $('.ldwait');
  const on = R && R.mode === 'playing' && R.mounted && R.room?.load_until;
  if (!on) { el?.remove(); return; }
  const miss = (R.players || []).filter(p => !p.forfeit && !isBot(p.user_id) && p.user_id !== user.id && !(R.room.loaded || []).includes(p.user_id));
  const names = miss.map(p => esc(String(p.name || 'Player').split(' ')[0]));
  const txt = R.watch ? 'The game is about to start' : names.length ? `Waiting for ${names.join(' and ')} to load the game` : 'Starting the game';
  if (!el) { el = document.createElement('div'); el.className = 'ldwait'; el.setAttribute('role', 'status'); app.appendChild(el); }
  const html = `<span class="ldspin" aria-hidden="true"></span><b>${txt}…</b>`;
  if (el.innerHTML !== html) el.innerHTML = html;
}
function stepShow(cls, html, label) {
  app.innerHTML = `<div class="qstep ${cls}" role="status" aria-label="${esc(label)}">${html}</div>`;
  const el = app.firstElementChild; paintAvatars(el); return el;
}
// Waits ms, or less if the screen is tapped.
const stepWait = (el, ms) => new Promise(res => { let t; const end = () => { clearTimeout(t); el.removeEventListener('click', end); res(); }; t = setTimeout(end, ms); el.addEventListener('click', end); });
async function introSteps(r) {
  const alive = () => R === r && r.alive && r.mode === 'playing';
  const room = r.room, players = [...r.players].sort((a, b) => a.seat - b.seat), opp = players.find(p => p.user_id !== user.id);
  if (r.introFound && opp) {
    const el = stepShow('qsfound', `<div class="mmwrap">${mmHtml(room, opp)}</div>`, `Opponent found: ${opp.name || 'a player'}`);
    beep('ok'); buzz([60, 40, 60]);
    if (!COS.has(opp.user_id)) loadCos([opp.user_id]).then(() => { const c = $('.them', el); if (c && !$('.mmlv', c)) c.insertAdjacentHTML('beforeend', mmLevel(opp.user_id)); }, () => {});
    await stepWait(el, noMotion() ? 1100 : 1600);
    if (!alive()) return;
  }
  if (potOn(room)) { await coinStep(room, players); if (!alive()) return; }
  await readyStep(room, players, r.introAgain);
  if (!alive()) return;
  r.intro = false; r.stepped = room.id + ':' + room.round; mountBoard(); roomBar(); paintWatchers(); paintLoadWait(); boardLoaded();
  if (!r.room.load_until) beep('turn');
}
// Everyone's entry goes into the pot, on a screen of its own.
function coinStep(room, players) {
  const first = n => esc(String(n || '').split(' ')[0]), each = room.stake || Math.round(room.pot / players.length);
  const el = stepShow('ptin qscoins', `<div class="ptcard"><span class="pttag">${esc(lookOf(room.stake)?.name || 'Coin table')}</span>
    <div class="ptpot"><span class="ptglow"></span>${COIN_PILE}<b><i class="ptc">${COIN}</i><span id="ptn">0</span></b><small>in the pot</small></div>
    <div class="ptppl">${players.map(p => `<span class="ptp">${av(p.seat, p.name, p.user_id)}<small>${p.user_id === user.id ? 'You' : first(p.name)}</small><i>${COIN}<span>${fmtShort(each)}</span></i></span>`).join('')}</div>
    <p class="ptwin"><span>Winner takes</span> <b>${COIN}${fmtN(room.pot)}</b></p></div>`, `Entry fees go into the pot. Winner takes ${room.pot} coins.`);
  if (noMotion()) { $('#ptn', el).textContent = fmtN(room.pot); el.classList.add('full'); return stepWait(el, 1600); }
  const pot = $('.ptpot', el), n = $('#ptn', el), k = LITE.on() ? 2 : 4, total = players.length * k;
  let got = 0;
  setTimeout(() => el.querySelectorAll('.ptp i').forEach((chip, i) => setTimeout(() => {
    if (!el.isConnected) return;
    chip.classList.add('gone');
    flyCoins(chip, pot, k, 70, () => { got++; n.textContent = fmtN(Math.round(room.pot * got / total)); pot.classList.remove('bump'); void pot.offsetWidth; pot.classList.add('bump'); if (got % 2) beep('tick'); if (got === total) { el.classList.add('full'); beep('ok'); } });
  }, i * 160)), 380);
  return stepWait(el, 2700 + players.length * 160);
}
// Get ready: the game, the two of you, and who goes first.
function readyStep(room, players, again) {
  const g = GAMES[room.game] || R.game, firstP = players.find(p => p.seat === room.turn_seat), first = n => esc(String(n || '').split(' ')[0]);
  const ranked = room.kind === 'ranked', L = !ranked && room.stake && !room.match_id ? lookOf(room.stake) : null, quick = quickOn(room);
  const what = room.match_id ? esc(room.name || 'Tournament match') : ranked ? 'Ranked' : L ? `${esc(L.name)} · ${COIN}${fmtShort(room.pot)} pot${quick ? ' · Ranked' : ''}` : quick ? 'Free table' : 'Friendly game';
  const me = firstP && firstP.user_id === user.id, nm = firstP ? first(firstP.name) : '';
  const who = !firstP ? '' : room.game === 'carrom' ? `${me ? 'You break' : nm + ' breaks'} · ${me ? 'you play' : 'plays'} white` : room.game === 'kat' ? `${me ? 'You go' : nm + ' goes'} first with Light` : me ? 'You go first' : `${nm} goes first`;
  const card = p => `<div class="gsp${p.user_id === user.id ? ' mine' : ''}${firstP && p.seat === firstP.seat ? ' first' : ''}">${av(p.seat, p.name, p.user_id)}<b>${p.user_id === user.id ? 'You' : esc(p.name || 'Player')}</b></div>`;
  const look = ranked || room.match_id ? ' gsrk' : L ? ' ' + lookCls(room.stake) : ' gsfree';
  const el = stepShow('gsready', `<div class="gscard${look}"${L ? ` style="${lookVars(room.stake)}"` : ''}>
    <span class="gsart">${g.art || ''}</span><b class="gsgame">${esc(g.title || '')}</b><small class="gswhat">${what}${g.levelName ? ' · ' + esc(g.levelName(room.rules)) : ''}</small>
    <div class="gsvs">${players.map(card).join('<span class="mmx" aria-hidden="true">VS</span>')}</div>
    <b class="gsgo">${again ? 'Rematch!' : 'Get ready!'}</b><p class="gsfirst">${who}</p>
    <span class="gsbar" aria-hidden="true"><i></i></span></div>`, `${again ? 'Rematch' : 'Get ready'}. ${who}`);
  return stepWait(el, noMotion() ? 1500 : 2000);
}
// The game is over: the board shows the last move for a moment, then who won, then the pot, then the results.
async function endSteps(r) {
  const alive = () => R === r && r.alive && r.mode === 'finished';
  if (r.mounted) { await pause(noMotion() ? 500 : 1000); if (!alive()) { r.ending = false; return; } unmountBoard(); }
  r.intro = false;
  if (!alive()) { r.ending = false; return; }
  await overStep(r);
  if (alive() && r.room.stake > 0) await potStep(r);
  r.ending = false; r.stepsDone = r.room.id + ':' + r.room.round;
  if (alive()) { r.match ? drawMatchResults(true) : drawResults(true); roomBar(); paintWatchers(); }
}
function overStep(r) {
  const room = r.room, g = r.game, all = [...r.players.map(p => ({...p}))];
  for (const p of r.endPlayers || []) if (!all.some(x => x.user_id === p.user_id)) all.push({...p, forfeit: true});
  const end = OUTCOME.of(room.game, rsRank(all), user.id), {ranked, winners: win, teams} = end;
  const quit = ranked.find(p => p.forfeit && p.user_id !== user.id), first = n => esc(String(n || '').split(' ')[0]);
  const tone = ['win', 'tie'].includes(end.result) ? end.result : 'lose';
  const head = end.result === 'left' ? 'You left the game' : tone === 'tie' ? "It's a draw!" : tone === 'win' ? (teams ? 'Your team won!' : 'You won!') : teams ? 'Your team lost' : 'You lost';
  const sub = quit && tone === 'win' ? `${first(quit.name)} left the game` : tone === 'lose' && win[0] ? `${teams ? esc(teamNames(win)) : first(win[0].name)} won this one` : tone === 'tie' ? 'Same score, nobody loses' : 'Well played!';
  const unit = g.unit === 'square' ? '' : esc(g.unit || 'points');
  const card = p => `<div class="gsp${p.user_id === user.id ? ' mine' : ''}${p.rk === 1 && !p.forfeit ? ' first' : ''}${p.forfeit ? ' left' : ''}">${p.rk === 1 && !p.forfeit ? `<span class="govcr" aria-hidden="true">${crown}</span>` : ''}${av(p.seat, p.name, p.user_id)}<b>${p.user_id === user.id ? 'You' : esc(p.name || 'Player')}</b>${p.forfeit ? '<small>Left</small>' : unit ? `<small>${p.score} ${unit}</small>` : ''}</div>`;
  const el = stepShow(`gsover t-${tone}`, `<div class="gscard">
    <span class="gsart">${g.art || ''}</span><small class="gswhat">${esc(g.title || '')} · Game over</small>
    <b class="gshead">${head}</b><p class="gsfirst">${sub}</p>
    <div class="gsvs">${ranked.map(card).join('<span class="mmx" aria-hidden="true">VS</span>')}</div>
    <span class="gstap">Tap to continue</span></div>`, `${head}. ${sub}`);
  if (tone === 'win') { confetti(); beep('win'); buzz([60, 40, 120]); } else beep('ok');
  return stepWait(el, noMotion() ? 2000 : 2600);
}
// On a coin table the winner sees the pot paid out before the results. The pot's message may come a moment late.
async function potStep(r) {
  const key = r.room.id + ':' + r.room.round;
  for (let i = 0; i < 14 && !r.pot && R === r; i++) {
    if (i === 6) sb.from('room_events').select('data').eq('room_id', r.room.id).eq('round', r.room.round).eq('kind', 'pot').order('id', {ascending: false}).limit(1).maybeSingle().then(({data}) => { if (R === r && !r.pot && data && data.data && r.room.id + ':' + r.room.round === key) r.pot = data.data; }, () => {});
    await pause(200);
  }
  if (R !== r || !r.pot || !potWonBy(r.pot) || r.potWon === key) return;
  app.innerHTML = '<div class="qstep gsblank"></div>';
  await new Promise(res => { if (!potWin(r.pot, res)) res(); });
}
// The opponent sat down: the same screen with their card filled in, for a moment over the board, then the pot (if any) fills.
// Returns how long it shows, so the pot can wait for it.
function vsFound(room, players) {
  const opp = (players || []).find(p => p.user_id !== user.id);
  if (!opp || R?.watch) return 0;
  $('.mmin')?.remove();
  const el = document.createElement('div'); el.className = 'mmin'; el.setAttribute('role', 'status');
  el.setAttribute('aria-label', `Opponent found: ${opp.name || 'a player'}`);
  el.innerHTML = `<div class="mmwrap">${mmHtml(room, opp)}</div>`;
  document.body.appendChild(el); paintAvatars(el); beep('ok'); buzz([60, 40, 60]);
  if (!COS.has(opp.user_id)) loadCos([opp.user_id]).then(() => { const c = $('.them', el); if (c && !$('.mmlv', c)) c.insertAdjacentHTML('beforeend', mmLevel(opp.user_id)); }, () => {});
  const ms = noMotion() ? 1200 : 1700;
  let closed = false;
  const close = () => { if (closed) return; closed = true; el.classList.add('out'); setTimeout(() => el.remove(), 300); };
  el.onclick = close; setTimeout(close, ms);
  return ms;
}
/* ---------- ranked: season standings, rewards and past seasons (0026_tier_rewards.sql) ---------- */
// Before 0026 is run, the page shows the old top-50 board and no rewards or past seasons.
const SEA = {ok: true, tab: 'board', friends: false, rewards: null, cfg: null, newsAt: 0};
// A season ends at midnight Pakistan time on the 1st of the next month.
const seasonEnd = s => { const [y, m] = s.split('-').map(Number); return Date.UTC(y, m, 1) - 5 * 3600e3; };
function seasonLeft(s) {
  const ms = Math.max(0, seasonEnd(s) - Date.now() + CLOCK.off), d = Math.floor(ms / 864e5), h = Math.floor(ms % 864e5 / 36e5), mi = Math.floor(ms % 36e5 / 6e4);
  return d >= 2 ? `${d} days left` : d === 1 ? `1 day ${h} h left` : h ? `${h} h ${mi} min left` : `${mi} min left`;
}
async function loadSeasonRules() {
  if (SEA.rewards || !SEA.ok) return;
  const [{data: r, error}, {data: c}] = await Promise.all([sb.from('season_rewards').select('*').order('sort'), sb.from('season_config').select('min_games,carry_pct,carry_max').maybeSingle()]);
  if (error) { SEA.ok = false; return; }
  SEA.rewards = r || []; SEA.cfg = c || {min_games: 5, carry_pct: 25, carry_max: 300};
}
const rewardText = r => [r.coins ? `${r.coins} ${COIN}` : '', r.gems ? `${r.gems} ${GEM}` : ''].filter(Boolean).join(' + ') || 'A badge';
// The Ranked page: your tier, the play buttons and a way into the Season page.
async function renderRanked(arg) {
  // Older links (#/ranked/past, #/ranked/2026-11) now open the Season page.
  if (['board', 'rewards', 'past'].includes(arg) || /^\d{4}-\d{2}$/.test(arg || '')) return redirect('#/season/' + arg);
  if (!$('#rkc')) app.innerHTML = `${backLink()}<div class="page"><h1 class="sech" style="margin:0 0 12px">Ranked</h1><div id="rkc">${SK.page()}</div></div>`;
  await Promise.all([loadRanked(), loadSeasonRules()]);
  if (parse().a !== 'ranked') return;
  if (!RK) { $('#rkc').innerHTML = `<div class="card"><p class="lead" style="margin:0">Ranked needs the latest database update (0014_ranked_seasons.sql).</p></div>`; return; }
  const t = TIERS[RK.tier], into = t[2] ? Math.round((RK.points - t[1]) / (t[2] - t[1]) * 100) : 100;
  const nextT = Object.keys(TIERS).find(k => TIERS[k][1] === t[2]);
  const myRew = SEA.rewards?.find(r => r.tier === RK.tier), need = SEA.cfg?.min_games || 0;
  $('#rkc').innerHTML = `<section class="card rkcard t-${RK.tier}">
      <div class="rkem">${tierEmblem(RK.tier)}</div>
      <div class="rkinfo"><span class="rksea"><span>${esc(seasonName(RK.season))} season</span><span class="rkleft" data-left>${seasonLeft(RK.season)}</span></span>
        <b class="rktier">${t[0]}</b><span class="rkpts">${RK.points} points${RK.place ? ` · #${RK.place} of ${RK.players}` : ''}</span>
        <span class="xp"><i style="width:${into}%"></i></span>
        <small>${nextT ? `${t[2] - RK.points} points to ${TIERS[nextT][0]}` : 'Top tier. Stay in the top 3 for a season badge.'}</small>
        ${myRew ? `<small class="rkrew">${RK.games >= need ? `Season reward so far: ${rewardText(myRew)}` : `Play ${need - RK.games} more ranked game${need - RK.games === 1 ? '' : 's'} to earn this season's reward`}</small>` : ''}</div>
    </section>
    <div class="rkplay"><a class="btn gold" href="#/quick">${ICONS.bolt} Play ranked</a></div>
    <p class="small muted rkhow">Every Quick match coin table is ranked. A win is +25 points, a loss −15, a tie +5. Silver at 300, Gold at 700 and Diamond at 1200.</p>
    ${RK.awards.length ? `<div class="medals">${RK.awards.map(a => `<span class="medal">${MEDAL[a.place]} ${esc(seasonName(a.season))}</span>`).join('')}</div>` : ''}
    <a class="seanav" href="#/season">${ICONS.podium}<span><b>Season standings</b><small>${RK.place ? `You're #${RK.place} of ${RK.players} in ${esc(seasonName(RK.season).split(' ')[0])}` : 'See who leads this month'}</small></span><span class="chev" aria-hidden="true">›</span></a>`;
  seasonTimer();
  seasonNews();
}
// Keeps every "16 days left" on the page up to date.
function seasonTimer() {
  clearInterval(SEA.timer);
  SEA.timer = setInterval(() => { const els = document.querySelectorAll('[data-left]'); if (!els.length || !RK) return clearInterval(SEA.timer); els.forEach(el => { el.textContent = seasonLeft(RK.season); }); }, 30000);
}
// The Season page: standings of this month's ranked games, the rewards for each tier, and past seasons.
async function renderSeason(arg) {
  if (['board', 'rewards', 'past'].includes(arg)) { SEA.tab = arg; arg = null; } else SEA.tab = 'board';
  if (!$('#sec')) app.innerHTML = `${backLink()}<div class="page seap"><h1 class="sech" style="margin:0 0 12px">Season</h1><div id="sec">${SK.page()}</div></div>`;
  await Promise.all([loadRanked(), loadSeasonRules()]);
  if (parse().a !== 'season') return;
  if (!RK) { $('#sec').innerHTML = `<div class="card"><p class="lead" style="margin:0">Seasons need the latest database update (0014_ranked_seasons.sql).</p></div>`; return; }
  const seasons = [RK.season]; { const [y, m] = RK.season.split('-').map(Number); for (let i = 1; i <= 5; i++) { const d = new Date(y, m - 1 - i, 1); seasons.push(`${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`); } }
  const sel = seasons.includes(arg) ? arg : RK.season;
  if (!SEA.ok) SEA.tab = 'board';
  const t = TIERS[RK.tier];
  const tabs = SEA.ok ? `<div class="tabs seatab" role="tablist">${[['board', 'Standings'], ['rewards', 'Rewards'], ['past', 'Past seasons']].map(([k, l]) => `<button type="button" role="tab" data-t="${k}" aria-selected="${SEA.tab === k}">${l}</button>`).join('')}</div>` : '';
  $('#sec').innerHTML = `<section class="card seah t-${RK.tier}">
      <div class="seat1"><span class="seam">${esc(seasonName(RK.season))}</span><span class="rkleft" data-left>${seasonLeft(RK.season)}</span></div>
      <div class="seame"><span class="seaem">${tierEmblem(RK.tier)}</span><span><b>${t[0]}</b><small>${RK.games ? `${RK.points} points${RK.place ? ` · #${RK.place} of ${RK.players}` : ''}` : 'Not ranked yet this season'}</small></span><a class="btn gold" href="#/ranked">Play ranked</a></div>
      <p class="small muted seanote">Only ranked games count. Win for +25 points, lose for −15, tie for +5.</p>
    </section>
    ${tabs}<div id="rkp"></div>`;
  if ($('.seatab')) $('.seatab').onclick = e => { const b = e.target.closest('[data-t]'); if (!b || b.dataset.t === SEA.tab) return; SEA.tab = b.dataset.t; $('.seatab').querySelectorAll('[data-t]').forEach(x => x.setAttribute('aria-selected', x === b)); rankedPane(sel, seasons); };
  seasonTimer();
  rankedPane(sel, seasons);
  seasonNews();
}
const monthShort = s => { const [y, m] = s.split('-').map(Number), d = new Date(y, m - 1, 1); return d.toLocaleDateString(undefined, y === new Date().getFullYear() ? {month: 'short'} : {month: 'short', year: '2-digit'}); };
function rankedPane(sel, seasons) {
  const el = $('#rkp'); if (!el) return;
  if (SEA.tab === 'rewards') return rewardsPane(el);
  if (SEA.tab === 'past') return pastPane(el);
  el.innerHTML = `<div class="seamo" role="tablist" aria-label="Month">${seasons.map(s => `<button type="button" role="tab" class="chip2" data-s="${s}" aria-selected="${s === sel}" aria-pressed="${s === sel}" title="${esc(seasonName(s))}">${esc(monthShort(s))}</button>`).join('')}</div>
    ${SEA.ok ? `<div class="pills3 rkf" role="group" aria-label="Who to show">${[[false, 'Everyone'], [true, 'Friends']].map(([k, l]) => `<button type="button" data-f="${k}" aria-pressed="${k === SEA.friends}">${l}</button>`).join('')}</div>` : ''}
    <ol class="lb rkb" id="rkb">${SK.li(5)}</ol>`;
  $('.seamo', el).onclick = e => { const b = e.target.closest('[data-s]'); if (b && b.dataset.s !== sel) go('#/season/' + b.dataset.s, 'replace'); };
  const on = $('.seamo [aria-selected=true]', el); if (on && on.scrollIntoView) on.scrollIntoView({block: 'nearest', inline: 'center'});
  if ($('.rkf', el)) $('.rkf', el).onclick = e => { const b = e.target.closest('[data-f]'); if (!b) return; SEA.friends = b.dataset.f === 'true'; rankedPane(sel, seasons); };
  loadStandings(sel);
}
async function loadStandings(sel) {
  const friends = SEA.friends;
  let {data, error} = SEA.ok ? await sb.rpc('season_standings', {p_season: sel, p_friends: friends}) : {error: {code: 'PGRST202'}};
  if (error && (error.code === 'PGRST202' || error.code === '42883')) ({data, error} = await sb.rpc('season_board', {p_season: sel}));
  const el = $('#rkb'); if (!el || SEA.friends !== friends || SEA.tab !== 'board') return;
  if (error) { el.innerHTML = errState(error, null, 'li'); return; }
  const done = sel !== RK.season;
  el.innerHTML = data.length ? data.map((r, i) => `${i && r.place - data[i - 1].place > 1 ? '<li class="gap" aria-hidden="true">⋯</li>' : ''}<li class="lbr${r.is_me ? ' me' : ''}"${profAttr(r.user_id)}><span class="rk">${r.place <= 3 && done ? MEDAL[r.place] : r.place}</span>${av(colorIx(r.user_id), r.name, r.user_id)}<span class="nm"><b>${esc(r.name)}</b>${ttl(r.user_id)}<small>${r.wins} win${r.wins === 1 ? '' : 's'} in ${r.games}</small></span>${tierChip(r.tier)}<span class="pts">${r.points}</span></li>`).join('')
    : `<li class="hint">${friends ? 'None of your friends played ranked then.' : sel === RK.season ? 'No ranked games yet this season. Be the first!' : 'No ranked games that month.'}</li>`;
  paintAvatars();
}
function rewardsPane(el) {
  const c = SEA.cfg || {}, rs = SEA.rewards || [];
  el.innerHTML = `<section class="card rwl"><h3>Season rewards</h3>
    <p class="small muted" style="margin:0 0 10px">When the season ends, everyone who played at least ${c.min_games} ranked games gets the reward for the best tier they reached. The top 3 also get gems and a badge.</p>
    <ul class="rwlad">${rs.slice().reverse().map(r => { const T = TIERS[r.tier] || [r.tier, 0], mine = r.tier === RK.tier; return `<li class="${mine ? 'me' : ''}"><span class="rwem">${tierEmblem(r.tier)}</span><span><b>${esc(T[0])}</b><small>${T[1] ? `From ${T[1]} points` : 'Everyone starts here'}${mine ? ' · you are here' : ''}</small></span><span class="rwamt">${rewardText(r)}</span></li>`; }).join('')}</ul>
    <p class="small muted" style="margin:10px 0 0">You've played ${RK.games} ranked game${RK.games === 1 ? '' : 's'} this season. A new season starts with ${c.carry_pct}% of your points (up to ${c.carry_max}), so you don't start from zero.</p></section>`;
}
async function pastPane(el) {
  el.innerHTML = SK.rows(3);
  const {data, error} = await sb.rpc('season_history');
  if (!$('#rkp') || SEA.tab !== 'past') return;
  if (error) { el.innerHTML = errState(error); return; }
  el.innerHTML = data.length ? `<ul class="pastl">${data.map(s => { const m = s.mine, me = s.me; return `<li class="card"><div class="pasth"><b>${esc(seasonName(s.season))}</b><small>${s.players} player${s.players === 1 ? '' : 's'}</small></div>
      <p class="pastme">${m ? `You finished <b>#${m.place}</b> · ${tierChip(m.tier)} · ${m.points} points${m.coins || m.gems ? ` · got ${rewardText(m)}` : ''}` : me ? `You played ${me.games} game${me.games === 1 ? '' : 's'} · ${tierChip(me.tier)} · ${me.points} points` : 'You didn\'t play ranked that season.'}</p>
      ${s.top.length ? `<ol class="pastt">${s.top.map(p => `<li${profAttr(p.user_id)}>${MEDAL[p.place]} ${av(colorIx(p.user_id), p.name, p.user_id)}<b>${esc(p.name)}</b><small>${p.points}</small></li>`).join('')}</ol>` : ''}</li>`; }).join('')}</ul>`
    : `<div class="card"><p class="lead" style="margin:0">No finished seasons yet. Final results show here after the season ends.</p></div>`;
  paintAvatars();
}
// The season just ended: show what you got, once.
async function seasonNews() {
  if (!SEA.ok || !sb || !user || isGuest() || Date.now() - SEA.newsAt < 60000) return;
  SEA.newsAt = Date.now();
  const {data, error} = await sb.rpc('season_news');
  if (error) { if (error.code === 'PGRST202' || error.code === '42883') SEA.ok = false; return; }
  if (!data || !data.length || $('.overlay') || document.body.classList.contains('ingame')) return;
  const n = data[0], T = TIERS[n.tier] || [n.tier];
  sheet(`<div class="seanews"><div class="rkem">${tierEmblem(n.tier)}</div><h2>${esc(seasonName(n.season))} is over</h2>
    <p class="lead">You finished <b>#${n.place}</b> in <b>${esc(T[0])}</b> with ${n.points} points.</p>
    ${n.coins || n.gems ? `<p class="seagot">${rewardText(n)}</p><p class="small muted">Added to your wallet.</p>` : `<p class="small muted">Play at least ${SEA.cfg?.min_games || 5} ranked games in a season to earn its reward.</p>`}
    <div class="actions"><a class="btn gold" href="#/season/past">See final standings</a></div></div>`);
  if (n.coins || n.gems) { confetti(); beep('win'); loadProgress(); }
}
function tierEmblem(t) {
  const c = {bronze: ['#e0a070', '#9a5a2a'], silver: ['#eef2f6', '#8a96a3'], gold: ['#ffe07a', '#c08a1a'], diamond: ['#a8f0ff', '#2a8ab8']}[t];
  return `<svg viewBox="0 0 64 64" aria-hidden="true"><path d="M32 4 56 14v18c0 14-10 24-24 28C18 56 8 46 8 32V14z" fill="${c[0]}" stroke="${c[1]}" stroke-width="3"/>${t === 'diamond' ? '<path d="M22 26h20l-10 16z" fill="#fff" opacity=".85"/><path d="M22 26l5-6h10l5 6" fill="#e6fbff"/>' : `<path d="m32 18 4 9 10 1-7.5 6.5 2.5 10L32 39l-9 5.5 2.5-10L18 28l10-1z" fill="${c[1]}"/>`}</svg>`;
}
// On a player's profile: their tier this season and their season badges.


/* ---------- clubs (0016) ---------- */
const EMBLEMS = {shield: '🛡️', crown: '👑', star: '⭐', fire: '🔥', bolt: '⚡', rocket: '🚀', lion: '🦁', eagle: '🦅'};
const clubLink = code => shareUrl('club/' + code, 'cj/' + code);
const monthName = m => { const [y, n] = m.split('-').map(Number); return new Date(y, n - 1, 1).toLocaleDateString(undefined, {month: 'long', year: 'numeric'}); };
const needs16 = e => e && (e.code === 'PGRST202' || e.code === '42883');
const clubMissing = `<div class="card"><p class="lead" style="margin:0">Clubs need the latest database update (0016_clubs_leagues.sql).</p></div>`;

async function renderClubs() {
  app.innerHTML = `${backLink()}<div class="page"><h1 class="sech" style="margin:0 0 12px">Clubs</h1><div id="clc">${SK.page()}</div></div>`;
  const {data: c, error} = await sb.rpc('club_card');
  const el = $('#clc'); if (!el || parse().a !== 'clubs') return;
  if (error) { el.innerHTML = needs16(error) ? clubMissing : errState(error); return; }
  el.innerHTML = c ? clubHtml(c) : `<section class="card clubnew"><h2>Join a club or start one</h2>
      <p class="lead">Every game you and your clubmates play earns the club points: 3 for a win, 1 for playing. Clubs are ranked each month, and owners can challenge other clubs.</p>
      <div class="row2"><button class="btn gold" id="ccb" type="button">Start a club</button><button class="sec" id="cjb" type="button">Join with code</button></div></section>`;
  el.insertAdjacentHTML('beforeend', `<section class="card"><h3>Find a club</h3><input class="in" id="csq" placeholder="Club name or tag" maxlength="24" aria-label="Find a club"><ul class="lb clubl" id="csr"></ul></section>
    <section class="card"><h3>Top clubs · ${esc(monthName(c?.month || new Date().toISOString().slice(0, 7)))}</h3><ol class="lb clubl" id="clb">${SK.li(4)}</ol></section>`);
  if (c) bindClub(c); else { $('#ccb').onclick = clubCreateSheet; $('#cjb').onclick = joinSheet; }
  let qt; $('#csq').oninput = e => { clearTimeout(qt); qt = setTimeout(async () => {
    const q = e.target.value.trim(), r = $('#csr'); if (!r) return;
    if (q.length < 2) { r.innerHTML = ''; return; }
    const {data} = await sb.rpc('club_search', {p_q: q});
    if ($('#csq')?.value.trim() !== q) return;
    r.innerHTML = (data || []).map(x => clubRow(x)).join('') || '<li class="hint">No clubs found.</li>';
  }, 250); };
  const {data: b, error: be} = await sb.rpc('club_board');
  const lb = $('#clb'); if (!lb) return;
  lb.innerHTML = be ? errState(be, null, 'li') : b.length ? b.map(x => clubRow(x, x.place, c && x.club_id === c.id)).join('') : '<li class="hint">No club points yet this month. Play a game to put your club on the board.</li>';
}
const clubRow = (x, place, me) => `<li class="lbr${me ? ' me' : ''}"><a class="clr" href="#/club/${esc(x.club_id)}">${place ? `<span class="rk">${place <= 3 ? MEDAL[place] : place}</span>` : ''}<span class="cem">${EMBLEMS[x.emblem] || '🛡️'}</span><span class="nm"><b>${esc(x.name)} <i class="ctag">${esc(x.tag)}</i></b><small>${x.members} member${x.members === 1 ? '' : 's'}${x.games != null ? ` · ${x.wins} win${x.wins === 1 ? '' : 's'} in ${x.games} games` : ''}</small></span>${x.points != null ? `<span class="pts">${x.points}</span>` : '<span class="chev">›</span>'}</a></li>`;

function clubHtml(c) {
  const me = user.id, owner = c.owner_id === me, mine = c.member;
  const link = mine ? clubLink(c.code) : '', msg = encodeURIComponent(`Join my club ${c.name} [${c.tag}] on Game Night: ${link}`);
  return `<section class="card clubhero"><span class="cembig">${EMBLEMS[c.emblem] || '🛡️'}</span><div><h2>${esc(c.name)} <i class="ctag">${esc(c.tag)}</i></h2>
      <p class="small">${c.members.length} member${c.members.length === 1 ? '' : 's'} · ${c.points} point${c.points === 1 ? '' : 's'} in ${esc(monthName(c.month))}${c.place ? ` · #${c.place} this month` : ''}${c.trophies ? ` · ${c.trophies} club win${c.trophies === 1 ? '' : 's'}` : ''}</p></div></section>
    ${mine ? `<section class="card"><h3>Invite members</h3><p class="muted small" style="margin:0">Club code</p><div class="codebig">${esc(c.code)}</div>
      <div class="invite"><input class="in" id="cinv" readonly value="${esc(link)}" aria-label="Club invite link"><button class="sec" id="ccp" type="button">Copy link</button><a class="wa" href="https://wa.me/?text=${msg}" target="_blank" rel="noopener">${waIcon}WhatsApp</a></div></section>` : ''}
    ${c.viewer_owner && !mine ? `<button class="btn gold" id="chb" type="button">Challenge ${esc(c.name)}</button>` : ''}
    <section class="card"><h3>Members <span class="muted cnt">points this month</span></h3><ul class="plist cmem">${c.members.map(m => `<li${profAttr(m.user_id, false)}>${av(colorIx(m.user_id), m.name, m.user_id)}<span class="nm">${esc(m.name)}${m.user_id === me ? ' (you)' : ''}${m.role === 'owner' ? ' <span class="pill playing">Owner</span>' : ''}<small>${m.wins} win${m.wins === 1 ? '' : 's'} in ${m.games} game${m.games === 1 ? '' : 's'}</small></span><b class="cpts">${m.points}</b>${owner && m.user_id !== me ? `<button class="rm" type="button" data-own="${esc(m.user_id)}">Make owner</button><button class="rm" type="button" data-ck="${esc(m.user_id)}">Remove</button>` : ''}</li>`).join('')}</ul></section>
    ${mine ? `<section class="card"><h3>Club matches</h3>${c.events.length ? `<ul class="trl">${c.events.map(e => `<li><a class="tap" href="#/t/${esc(e.code)}"><span class="ti">${e.status === 'finished' ? (e.winner_club === c.id ? '🏆' : e.winner_club ? '🎲' : '🤝') : '⚔️'}</span><span class="tn"><b>${esc(e.club_a)} vs ${esc(e.club_b)}</b><small>${e.status === 'registration' ? 'Sign-up open · tap to join' : e.status === 'playing' ? 'Being played' : e.winner_club === c.id ? 'Won' : e.winner_club ? 'Lost' : 'Draw'} · ${esc((GAMES[e.game] || {title: e.game}).title)}</small></span><span class="chev">›</span></a></li>`).join('')}</ul>` : `<p class="muted">No club matches yet.${owner ? ' Find a club below and challenge it.' : ''}</p>`}</section>
      <div class="actions" style="max-width:420px;margin:0 auto"><button class="danger" id="clv" type="button">Leave club</button></div>` : ''}`;
}

function bindClub(c) {
  if ($('#ccp')) $('#ccp').onclick = () => copy(clubLink(c.code));
  if ($('#chb')) $('#chb').onclick = () => challengeSheet(c);
  app.querySelectorAll('[data-ck]').forEach(b => b.onclick = () => confirmTap(b, 'Tap to confirm', async () => { const {error} = await sb.rpc('club_kick', {p_user: b.dataset.ck}); if (error) return toast(errMsg(error), 'err'); route(); }));
  app.querySelectorAll('[data-own]').forEach(b => b.onclick = () => confirmTap(b, 'Tap to confirm', async () => { const {error} = await sb.rpc('club_transfer', {p_user: b.dataset.own}); if (error) return toast(errMsg(error), 'err'); toast('Ownership handed over'); route(); }));
  if ($('#clv')) $('#clv').onclick = e => confirmTap(e.currentTarget, c.members.length === 1 ? 'Tap again to close the club' : 'Tap again to leave', async () => {
    const {error} = await sb.rpc('club_leave'); if (error) return toast(errMsg(error), 'err');
    toast(c.members.length === 1 ? 'Club closed' : 'You left the club'); go('#/clubs', 'up');
  });
}

async function renderClub(id) {
  app.innerHTML = `${backLink('#/clubs', 'Clubs')}<div class="page" id="clc">${SK.page()}</div>`;
  const {data: c, error} = await sb.rpc('club_card', {p_club: id});
  const el = $('#clc'); if (!el || parse().a !== 'club') return;
  if (error) { el.innerHTML = needs16(error) ? clubMissing : errState(error); return; }
  if (!c) { el.innerHTML = `<div class="card"><h2>Club not found</h2><p class="lead">It may have closed.</p></div>`; return; }
  if (c.my_club && c.my_club !== c.id) {
    const {data: mineC} = await sb.rpc('club_card'); c.viewer_owner = !!mineC && mineC.owner_id === user.id;
  }
  if (!$('#clc')) return;
  el.innerHTML = clubHtml(c); bindClub(c);
}

async function renderClubJoin(code) {
  app.innerHTML = `${backLink('#/clubs', 'Clubs')}<div class="loading" role="status"><div class="dload" aria-hidden="true"><i></i><i></i></div><p>Finding club ${esc(code)}…</p></div>`;
  const {data: p, error} = await sb.rpc('club_preview', {p_code: code});
  if (parse().a !== 'cj') return;
  if (error) { app.innerHTML = `${backLink('#/clubs', 'Clubs')}<div class="center"><div class="card narrow">${needs16(error) ? '<p class="lead">Clubs need the latest database update.</p>' : `<div class="err">${esc(errMsg(error))}</div>`}</div></div>`; return; }
  if (!p) { app.innerHTML = `${backLink('#/clubs', 'Clubs')}<div class="center"><div class="card narrow"><h2>Club not found</h2><p class="lead">There's no club with the code <b>${esc(code)}</b>.</p></div></div>`; return; }
  if (p.member) return go('#/clubs', 'replace');
  app.innerHTML = `${backLink('#/clubs', 'Clubs')}<div class="center" style="min-height:auto"><div class="card mid" style="text-align:center"><span class="cembig">${EMBLEMS[p.emblem] || '🛡️'}</span>
    <p class="muted" style="margin:10px 0 4px;font-weight:800">You're invited to join</p><h2>${esc(p.name)} <i class="ctag">${esc(p.tag)}</i></h2>
    <p class="lead">${p.members} member${p.members === 1 ? '' : 's'}. Your games earn the club points every month.</p><div id="jx"></div>
    ${p.in_club ? `<div class="waiting">You're already in a club. Leave it first to join this one.</div><a class="btn soft" href="#/clubs">My club</a>` : `<button class="btn gold" id="jb" type="button">Join club</button>`}</div></div>`;
  const jb = $('#jb'); if (jb) jb.onclick = async () => {
    busy(jb, true, 'Joining…');
    const {error: e2} = await sb.rpc('club_join', {p_code: code});
    if (e2) { busy(jb, false); $('#jx').innerHTML = `<div class="err">${esc(errMsg(e2))}</div>`; return; }
    beep('join'); toast(`Welcome to ${p.name}!`); go('#/clubs', 'replace');
  };
}

function clubCreateSheet() {
  let em = 'shield';
  const s = sheet(`<h2>Start a club</h2><form id="cf"><label class="f">Club name<input class="in" id="cn" maxlength="24" required placeholder="Lahore Lions"></label>
    <label class="f">Tag (2 to 4 letters, shown next to members' names)<input class="in codein" id="ctg" maxlength="4" required placeholder="LHR" autocapitalize="characters"></label>
    <div class="field"><b>Emblem</b><div class="chips emb" id="cem">${Object.entries(EMBLEMS).map(([k, v]) => `<button type="button" data-em="${k}" aria-pressed="${k === em}" aria-label="${k}">${v}</button>`).join('')}</div></div>
    <div id="cx"></div><button class="btn gold" id="cfb" type="submit">Create club</button></form>`);
  $('#ctg', s.el).oninput = e => { e.target.value = e.target.value.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 4); };
  $('#cem', s.el).onclick = e => { const b = e.target.closest('[data-em]'); if (!b) return; em = b.dataset.em; $('#cem', s.el).querySelectorAll('button').forEach(x => x.setAttribute('aria-pressed', x === b)); };
  $('#cf', s.el).onsubmit = async e => {
    e.preventDefault(); const btn = $('#cfb', s.el); busy(btn, true, 'Creating…');
    const {error} = await sb.rpc('club_create', {p_name: $('#cn', s.el).value, p_tag: $('#ctg', s.el).value, p_emblem: em});
    if (error) { busy(btn, false); $('#cx', s.el).innerHTML = `<div class="err">${esc(errMsg(error))}</div>`; return; }
    s.close(); confetti(); toast('Your club is ready. Invite your friends!'); route();
  };
}

function challengeSheet(c) {
  let gid = 'double_six', rules = {...GAMES[gid].defaults};
  const s = sheet(`<p class="kick">Club match</p><h2>Challenge ${esc(c.name)}</h2>
    <p class="lead">Members of both clubs join with the code, up to 6 a side. Every player meets every player of the other club, and each win is 3 points for the club.</p>
    <div class="field"><b>Game</b><div id="cg">${gameRow(GAMES[gid], 'cgr')}</div></div>
    <div id="cre"></div><div id="cx"></div><button class="btn gold" id="cgo" type="button">Create the match</button>`);
  const bindR = () => GAMES[gid].bindRulesEditor($('#cre', s.el), rules, r => { rules = r; });
  bindR();
  // The game opens the game page over the form; the rules start again for a new game.
  $('#cg', s.el).onclick = () => pickGame({cur: gid, title: 'Game for the match', onPick: v => { if (v === gid) return; gid = v; rules = {...GAMES[gid].defaults}; $('#cg', s.el).innerHTML = gameRow(GAMES[gid], 'cgr'); bindR(); }});
  $('#cgo', s.el).onclick = async e => {
    const btn = e.currentTarget; busy(btn, true, 'Creating…');
    const {data, error} = await sb.rpc('club_challenge', {p_club: c.id, p_name: null, p_game: gid, p_rules: rules});
    if (error) { busy(btn, false); $('#cx', s.el).innerHTML = `<div class="err">${esc(errMsg(error))}</div>`; return; }
    s.close(); toast('Club match created. Share the code with both clubs'); go('#/t/' + data);
  };
}

/* ---------- chat, emotes, stickers and voice in rooms (0015) ---------- */
let CHAT_OK = true;
const EMOTES = ['😂', '🔥', '👏', '😮', '😡', '🎉', '😭', '🙏'];
const STICKERS = {gg: ['🤝', 'GG'], lucky: ['🍀', 'Lucky!'], toogood: ['😎', 'Too good'], nexttime: ['😤', 'Next time'], haha: ['🤣', 'Haha'], ouch: ['💥', 'Ouch'], hurry: ['⏰', 'Hurry up'], wow: ['🤩', 'Wow'],
  party: ['🎉', 'Party time'], clutch: ['🔥', 'Clutch!'], gl: ['🙏', 'Good luck'], oops: ['🙈', 'Oops'],
  crown: ['👑', 'Crown me'], bow: ['🙇', 'Bow down'], boss: ['🦁', 'Like a boss'], gem: ['💎', 'Flawless']};
const BASE_STICKERS = ['gg', 'lucky', 'toogood', 'nexttime', 'haha', 'ouch', 'hurry', 'wow'];
// The stickers you can send: the free ones, then every pack you own. Locked packs show with a lock that opens the locker.
function stickerPicker() {
  const packs = Object.entries(PACKS).map(([p, ids]) => {
    const has = owns('stickers', p), nm = itemOf('stickers', p)?.[1] || p;
    return `<div class="stkp${has ? '' : ' locked'}"><small>${esc(nm)}${has ? '' : ' · 🔒'}</small>${has ? ids.map(k => `<button type="button" data-s="${k}">${stickerHtml(k)}</button>`).join('') : `<span class="stkget">${ids.slice(0, 2).map(stickerHtml).join('')}<span>Unlock it in the locker</span></span>`}</div>`;
  }).join('');
  return `${BASE_STICKERS.map(k => `<button type="button" data-s="${k}">${stickerHtml(k)}</button>`).join('')}${PG && PG.gems != null ? packs : ''}`;
}
const stickerHtml = id => { const s = STICKERS[id]; return s ? `<span class="stk stk-${id}"><i>${s[0]}</i>${esc(s[1])}</span>` : ''; };
async function loadChat(id) {
  if (!R || !CHAT_OK) return;
  const room = id || R.room?.id; if (!room) return;
  const {data, error} = await sb.from('room_messages').select('*').eq('room_id', room).order('id', {ascending: false}).limit(60);
  if (error) { if (error.code === '42P01' || error.code === 'PGRST205' || /room_messages/.test(error.message || '')) CHAT_OK = false; roomBar(); return; }
  if (!R) return;
  R.msgs = (data || []).reverse(); R.unread = 0; drawChat(); roomBar();
}
function onChat(m) {
  if (!R || !m) return;
  R.msgs = R.msgs || [];
  if (R.msgs.some(x => x.id === m.id)) return;
  R.msgs.push(m); if (R.msgs.length > 120) R.msgs.shift();
  const open = !!$('#chatl'), mine = m.user_id === user.id;
  if (!open && !mine) R.unread = (R.unread || 0) + 1;
  drawChat(); roomBar();
  if (mine && open) return;
  if (m.kind === 'emote') floatFx(m.body, m.name, m.user_id);
  else if (m.kind === 'sticker') floatFx(stickerHtml(m.body), m.name, m.user_id, true);
  // A text shows in the game itself, as a bubble in the room strip, with the count on the chat button. Never as a
  // pop-up over the board: that looked like a phone alert.
  else if (!open && !mine) { stripFx(`${av(colorIx(m.user_id), m.name, m.user_id)}<small>${esc(m.name.split(' ')[0])}</small><b>${esc(m.body.slice(0, 80))}</b>`, 'ph ct', 4200); beep('ok'); }
}
// An emote or sticker floats up from the sender's avatar, or across the screen if their avatar isn't showing.
function floatFx(content, name, uid, big) {
  const first = esc(uid === user.id ? 'You' : String(name || '').split(' ')[0]);
  if (stripFx(`${av(colorIx(uid), name, uid)}<small>${first}</small>${big ? content : `<b>${esc(content)}</b>`}`, big ? 'stkc' : '')) return;
  let layer = $('#chatfx');
  if (!layer) { layer = document.createElement('div'); layer.id = 'chatfx'; layer.className = 'chatfx'; layer.setAttribute('aria-hidden', 'true'); document.body.append(layer); }
  while (layer.childElementCount > 10) layer.firstElementChild.remove();
  const at = [...document.querySelectorAll(`.av[data-uid="${CSS.escape(uid)}"]`)].map(e => e.getBoundingClientRect()).find(r => r.width && r.bottom > 0 && r.top < innerHeight);
  const c = document.createElement('div');
  c.className = 'fx' + (big ? ' big' : '');
  c.style.left = at ? (at.left + at.width / 2) + 'px' : (15 + Math.random() * 70) + '%';
  c.style.top = at ? at.top + 'px' : '70%';
  c.innerHTML = `${big ? content : `<span>${esc(content)}</span>`}<small>${esc(String(name || '').split(' ')[0])}</small>`;
  layer.append(c); setTimeout(() => c.remove(), 2600);
}
async function say(kind, body, btn) {
  if (!R || !R.room) return;
  if (btn) btn.disabled = true;
  const {error} = await sb.rpc('room_say', {p_room: R.room.id, p_kind: kind, p_body: body});
  if (btn) btn.disabled = false;
  if (error) { toast(errMsg(error), 'err'); return false; }
  buzz(15); return true;
}
function chatSheet() {
  if (!R) return;
  const s = sheet(`<div class="chath"><h2>Chat</h2><span>${esc(R.room?.name || '')}</span></div>
    <ol class="chatl" id="chatl" aria-live="polite"></ol>
    <div class="emotes" role="group" aria-label="Quick emotes">${EMOTES.map(e => `<button type="button" data-e="${e}" aria-label="Send ${e}">${e}</button>`).join('')}<button type="button" class="stkt" id="stkt" aria-expanded="false">Stickers</button></div>
    <div class="stks" id="stks" hidden>${stickerPicker()}</div>
    <form class="chatf" id="chatf"><input id="chati" maxlength="200" autocomplete="off" placeholder="Say something…" aria-label="Message"><button class="btn gold" type="submit">Send</button></form>`);
  s.el.classList.add('chato'); s.el.firstElementChild.classList.add('chats');
  R.unread = 0; roomBar(); drawChat();
  const el = s.el;
  el.querySelector('.emotes').onclick = e => { const b = e.target.closest('[data-e]'); if (b) { say('emote', b.dataset.e, b); floatFx(b.dataset.e, nameOf(user), user.id); } };
  el.querySelector('#stkt').onclick = e => { const p = el.querySelector('#stks'); p.hidden = !p.hidden; e.currentTarget.setAttribute('aria-expanded', !p.hidden); e.currentTarget.classList.toggle('on', !p.hidden); };
  el.querySelector('#stks').onclick = e => { const b = e.target.closest('[data-s]'); if (b) { say('sticker', b.dataset.s, b); floatFx(stickerHtml(b.dataset.s), nameOf(user), user.id, true); } };
  el.querySelector('#chatf').onsubmit = async e => {
    e.preventDefault(); const i = el.querySelector('#chati'), t = i.value.trim(); if (!t) return;
    i.value = ''; if (!(await say('text', t))) i.value = t; i.focus();
  };
  // Only a computer gets the keyboard straight away; on a phone it would cover the chat.
  if (matchMedia('(hover: hover) and (pointer: fine)').matches) setTimeout(() => el.querySelector('#chati')?.focus({preventScroll: true}), 50);
}
function drawChat() {
  const el = $('#chatl'); if (!el || !R) return;
  const ms = R.msgs || [];
  // A name over each run of messages from the same person, so it reads like a group chat.
  el.innerHTML = ms.length ? ms.map((m, i) => {
    const me = m.user_id === user.id, same = i > 0 && ms[i - 1].user_id === m.user_id;
    const body = m.kind === 'sticker' ? stickerHtml(m.body) : m.kind === 'emote' ? `<span class="ce">${esc(m.body)}</span>` : esc(m.body);
    return `<li class="${me ? 'me' : ''}${same ? ' same' : ''} k-${m.kind}">${me ? '' : same ? '<span class="avsp"></span>' : av(colorIx(m.user_id), m.name, m.user_id)}<span class="cb">${same ? '' : `<small>${me ? 'You' : esc(m.name)}</small>`}${body}</span></li>`;
  }).join('')
    : `<li class="hint">No messages yet. Say hi, or send an emoji.</li>`;
  el.scrollTop = el.scrollHeight; paintAvatars();
}
// The room strip: a slim row between the players and the board with chat, voice, the mic and quick emotes.
// It is part of the layout, so it never floats over the board. Emotes, stickers and cheers show up in its
// middle for a moment instead of flying across the board. Outside a game (the lobby) it sits under the top bar.
function rstripHtml(c, smile) {
  const online = c && c.room && c.room.id !== 'cpu' && !c.replay;
  return `<div class="rstrip keep${online ? ' online' : ' solo'}" id="rstrip"><div class="rsl" id="rsl"></div><div class="rsm"><div class="rsfx" id="rsfx" aria-live="polite"></div></div>${sndChips(online)}${c && c.onEmote ? `<button class="rb rsemo" id="gem" type="button" aria-label="Send an emote" aria-haspopup="dialog">${smile || '☺'}</button>` : ''}</div>`;
}
// Game sound (and, with nobody to talk to, vibration) in the room strip, so the row is the same in every kind of game.
function sndChips(online) {
  const hap = PREF.get('haptics', 'on') === 'on';
  return `<button type="button" class="rb wide rsnd${sound ? '' : ' off'}" id="gsn" aria-pressed="${sound}" aria-label="Game sound ${sound ? 'on' : 'off'}">${NOTE}<span>${sound ? 'Sound on' : 'Sound off'}</span></button>`
    + (online ? '' : `<button type="button" class="rb wide rsnd${hap ? '' : ' off'}" id="ghp" aria-pressed="${hap}" aria-label="Vibration ${hap ? 'on' : 'off'}">${VIB}<span>${hap ? 'Vibration on' : 'Vibration off'}</span></button>`);
}
function paintSndChips() {
  const r = $('#rstrip:not(.page)'); if (!r) return;
  r.querySelectorAll('.rsnd').forEach(b => b.remove());
  const at = r.querySelector('.rsemo');
  const box = document.createElement('div'); box.innerHTML = sndChips(r.classList.contains('online'));
  [...box.children].forEach(b => at ? at.before(b) : r.append(b));
}
document.addEventListener('click', e => {
  const b = e.target.closest && e.target.closest('#gsn,#ghp'); if (!b) return;
  if (b.id === 'gsn') { $('#snd').click(); document.querySelectorAll('#gsnd .sw').forEach(x => { x.style.display = sound ? '' : 'none'; }); }
  else { const on = PREF.get('haptics', 'on') !== 'on'; PREF.set('haptics', on ? 'on' : 'off'); if (on) buzz([60, 40, 60]); toast(on ? 'Vibration on' : 'Vibration off'); }
  paintSndChips();
});
// The top of every game screen, the same for all games: the bar (back, table name, settings), a row of chips
// (your coins and gems, the pot on a coin table, who's watching, and one line the game may add), the players and the
// room strip. Only the board and the bottom bar under it belong to the game.
const GBACK = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M15 5l-7 7 7 7"/></svg>';
function gameTopHtml(c, sub, smile) {
  const room = c.room;
  const mode = c.replay ? 'Replay' : c.watch ? 'Watching live' : room.match_id ? 'Tournament match' : room.id === 'cpu' ? (c.hotseat ? 'Two players, one phone' : 'Practice vs computer') : room.kind === 'ranked' ? 'Ranked' : room.kind === 'quick' ? (room.stake ? esc(lookOf(room.stake)?.name || 'Coin table') : 'Free table') : 'Room ' + esc(room.code || '');
  return `<header class="gbar"><a class="gb" href="${c.back || '#/'}" aria-label="${c.back ? 'Back' : 'Back to the menu'}">${GBACK}</a>
      <div class="gt"><b>${esc(room.name)}</b><span>${sub} · ${mode}</span></div>
      <button class="gb" id="gmn" type="button" aria-label="Settings" aria-haspopup="dialog">${GEAR}</button></header>
    <div class="gchips" id="gchips"><span class="gwal" id="gwal">${walChips()}</span>${!c.replay ? potPill(room) : ''}<span class="gx" id="gx"></span><button class="wct" id="wct" type="button" hidden></button></div>
    <div class="strip" id="strip"></div>
    ${rstripHtml(c, smile)}`;
}
const walChips = () => PG && user ? `${coinsHtml(PG.coins)}${PG.gems != null ? gemsHtml(PG.gems) : ''}` : '';
// Show an emote, sticker or cheer in the strip for a moment. False when there's no strip on screen.
function stripFx(html, cls, ms) {
  const box = $('#rsfx'); if (!box) return false;
  while (box.childElementCount > 2) box.firstElementChild.remove();
  const c = document.createElement('span');
  c.className = 'rsc' + (cls ? ' ' + cls : ''); c.innerHTML = html;
  box.append(c); paintAvatars();
  setTimeout(() => { c.classList.add('out'); setTimeout(() => c.remove(), 260); }, ms || 2600);
  return true;
}
function roomBar() {
  let host = $('#rsl');
  const clear = () => { $('#rstrip.page')?.remove(); const h = $('#rsl'); if (h) h.innerHTML = ''; };
  // Friends watching a friendly game don't get the room chat or voice; tournament watchers do.
  if (!R || !R.room || (!R.players?.some(p => p.user_id === user.id) && !(R.watch && R.match))) return clear();
  // Not while searching for a quick or ranked opponent: there's nobody to talk to yet.
  if (R.room.status === 'lobby' && (R.room.kind === 'quick' || R.room.kind === 'ranked')) { window.VOICE?.leave(); return clear(); }
  // Not on the step screens before and after a quick or ranked game either: each of those has the whole screen.
  if (R.intro || R.ending) return clear();
  if (!host) {
    // Lobby and results pages: put the strip under the page's top bar.
    const st = document.createElement('div'); st.id = 'rstrip'; st.className = 'rstrip page';
    st.innerHTML = '<div class="rsl" id="rsl"></div><div class="rsm"><div class="rsfx" id="rsfx" aria-live="polite"></div></div>';
    const top = app.querySelector('.sbar'); top ? top.after(st) : app.prepend(st);
    host = $('#rsl', st);
  }
  host.onclick = roomBarClick;
  const v = window.VOICE ? VOICE.state() : {on: false, peers: []}, n = R.unread || 0;
  const inCall = v.on && !v.joining, canVoice = window.VOICE && VOICE.supported();
  const ppl = inCall ? [{id: user.id, name: nameOf(user), muted: v.muted, live: true, me: true}, ...v.peers] : [];
  const stName = {connecting: 'connecting', reconnecting: 'reconnecting'};
  const face = p => `<span class="vp${p.muted ? ' muted' : ''}${!p.me && !p.live ? ' vwait' : ''}" data-vid="${esc(p.id)}" title="${esc(p.me ? 'You' : p.name)}${p.muted ? ' (muted)' : ''}${!p.me && !p.live ? ` (${stName[p.state] || 'connecting'})` : ''}">${av(colorIx(p.id), p.name, p.id)}${p.muted ? `<i class="vm">${ICONS.micoff}</i>` : ''}</span>`;
  // Three faces fit; with four or more, two faces and a +n chip, so the row is never wider than with three.
  const SHOW = ppl.length > 3 ? 2 : 3;
  const faces = ppl.length ? `<button type="button" class="vfaces" data-a="who" aria-label="In voice: ${esc(ppl.map(p => p.me ? 'you' : p.name).join(', '))}. Tap to see everyone">${ppl.slice(0, SHOW).map(face).join('')}${ppl.length > SHOW ? `<b class="vmore">+${ppl.length - SHOW}</b>` : ''}</button>` : '';
  const chat = CHAT_OK ? `<button type="button" class="rb rschat" data-a="chat" aria-label="Chat${n ? `, ${n} new` : ''}">${ICONS.chat}${n ? `<b class="badge">${n > 9 ? '9+' : n}</b>` : ''}</button>` : '';
  const mic = `<button type="button" class="rb${v.muted ? ' off' : ' live'}" data-a="mute" aria-label="${v.listenOnly ? 'Turn the microphone on' : v.muted ? 'Unmute' : 'Mute'}" aria-pressed="${!v.muted}">${v.muted ? ICONS.micoff : ICONS.mic}</button>`;
  host.classList.toggle('call', inCall);
  host.innerHTML = inCall
    ? `${chat}<span class="vgrp">${faces}${mic}<button type="button" class="rb${v.deaf ? ' off' : ''}" data-a="spk" aria-label="${v.deaf ? 'Turn the speaker on' : 'Turn the speaker off'}" aria-pressed="${!v.deaf}">${v.deaf ? ICONS.spkoff : ICONS.spk}</button><button type="button" class="rb hang" data-a="leave" aria-label="Leave voice">${ICONS.hang}</button></span>`
    : `${chat}${canVoice ? (v.on && v.joining ? `<button type="button" class="rb wide wait" data-a="leave" aria-label="Joining voice. Tap to cancel">${ICONS.mic}<span>Joining…</span></button>`
      : `<button type="button" class="rb wide" data-a="join" aria-label="Join voice chat">${ICONS.mic}<span>Voice</span></button>`) : ''}`;
  window.VOICE?.repaint();
  drawWho(ppl);
}
// Everyone in voice, with their photo and whether they're muted or still connecting.
function whoSheet() {
  const s = sheet(`<h2>In voice</h2><ul class="vwho" id="vwho"></ul>`);
  const v = VOICE.state();
  drawWho(v.on && !v.joining ? [{id: user.id, name: nameOf(user), muted: v.muted, live: true, me: true}, ...v.peers] : []);
  return s;
}
function drawWho(ppl) {
  const el = $('#vwho'); if (!el) return;
  el.innerHTML = ppl.length ? ppl.map(p => `<li data-vid="${esc(p.id)}">${av(colorIx(p.id), p.name, p.id)}<span>${esc(p.me ? `${p.name} (you)` : p.name)}<small>${!p.me && !p.live ? (p.state === 'reconnecting' ? 'Reconnecting…' : 'Connecting…') : p.muted ? 'Muted' : 'Mic on'}</small></span>${p.muted ? ICONS.micoff : ICONS.mic}</li>`).join('')
    : '<li class="hint">Nobody is in voice.</li>';
  window.VOICE?.repaint();
}
// Voice connection servers. Cloudflare's relay (the voice-ice function) first, because it also works
// over TCP and TLS on port 443, which gets through mobile data and strict networks. If that isn't set
// up or doesn't answer, the database's own list (public.voice_ice) is used.
async function voiceIce() {
  try {
    const {data, error} = await sb.functions.invoke('voice-ice', {method: 'POST', body: {}});
    if (!error && Array.isArray(data) && data.some(s => s && s.username)) return data;
  } catch (e) {}
  const {data, error} = await sb.rpc('voice_ice'); if (error || !data) throw error || new Error('no ice'); return data;
}
async function roomBarClick(e) {
  const b = e.target.closest('[data-a]'); if (!b || !R) return;
  const a = b.dataset.a;
  if (a === 'chat') return chatSheet();
  if (a === 'who') return whoSheet();
  if (a === 'join') {
    if (!R.channel || b.disabled) return;
    b.disabled = true; toast('Joining voice…');
    const st = await VOICE.join({channel: () => R && R.channel, me: user.id, name: nameOf(user), onChange: voiceChanged,
      getIce: voiceIce});
    if (!st.on) { roomBar(); return; }   // cancelled while joining
    if (st.listenOnly) toast(st.micError === 'NotAllowedError' ? "The microphone isn't allowed for Game Night, so you can listen but not talk. Allow it in your browser's settings, then tap the mic."
      : st.micError === 'NotFoundError' ? 'No microphone found, so you can listen but not talk.'
      : 'The microphone didn\'t start, so you can listen for now. Tap the mic to try again.');
    else { toast('You are in voice. Tap the mic to mute.'); beep('join'); }
    roomBar(); return;
  }
  if (a === 'mute') { const st = VOICE.mute(); buzz(20); toast(st.asking ? 'Turning the microphone on…' : st.muted ? 'Muted' : 'Mic on'); }
  if (a === 'spk') { const st = VOICE.speaker(); toast(st.deaf ? 'Speaker off' : 'Speaker on'); }
  if (a === 'leave') { const was = VOICE.state(); VOICE.leave(); toast(was.joining ? 'Voice cancelled' : 'You left voice'); }
  roomBar();
}
// Voice tells the room bar about every change, and why it ended when it did.
let VNOTE = {};
function voiceChanged(st) {
  if (!st.on && st.reason === 'full') toast(`Voice is full (${VOICE.MAX} people). Try again when someone leaves.`);
  if (!st.on && st.reason === 'elsewhere') toast('You joined voice on another tab or phone, so it ended here.');
  if (st.on && st.needTap && !VNOTE.tap) { VNOTE.tap = 1; toast('Tap anywhere to hear voice'); }
  if (st.on && st.micLost && !VNOTE.mic) { VNOTE.mic = 1; toast('Your microphone stopped. You can still listen. Tap the mic to try again.'); }
  if (!st.on) VNOTE = {};
  roomBar();
}

async function boot() {
  if (!sb) { updateMe(); return route(); }
  const hp = new URLSearchParams(location.hash.replace(/^#\/?/, ''));
  const qp = new URLSearchParams(location.search);
  const linkErr = hp.get('error_description') || qp.get('error_description');
  const linkCode = hp.get('error_code') || qp.get('error_code') || '';
  const fromLink = /access_token|error_description|type=recovery|type=signup|type=email_change/.test(location.hash) || !!linkErr;
  const isRecovery = /type=recovery/.test(location.hash);
  const {data: {session}} = await sb.auth.getSession();
  user = session?.user || null;
  sb.auth.onAuthStateChange((ev, s) => {
    const was = isGuest();
    user = s?.user || null; updateMe();
    // Saved from another tab or phone: drop the locks and move to the last step without a reload.
    if (was && user && !isGuest()) setTimeout(route, 0);
    if (ev === 'PASSWORD_RECOVERY') setTimeout(() => go('#/reset'), 0);
    if (ev === 'SIGNED_IN') setTimeout(() => PUSH.sync(), 0);
    if (ev === 'SIGNED_OUT') setTimeout(() => { leaveRoomView(); go('#/login', 'root'); }, 0);
  });
  // Crash reports (js/crash.js): sent only while someone is signed in; the rest wait in the queue.
  const CRASH = window.GN_CRASH;
  if (CRASH) {
    CRASH.setSender(async r => {
      if (!user) return false;
      const page = location.origin + location.pathname + (location.hash.startsWith('#/') ? location.hash.split('?')[0] : '');
      const {error} = await sb.rpc('log_client_error', {p_message: r.message, p_source: r.source, p_line: r.line, p_col: r.col,
        p_stack: r.stack, p_url: page, p_agent: navigator.userAgent.slice(0, 300), p_version: CRASH.version});
      // A database without 0022 yet answers "function not found": drop the report rather than retrying for ever.
      return !error || /log_client_error|PGRST202|42883/.test(error.message + ' ' + error.code);
    });
    sb.auth.onAuthStateChange(() => setTimeout(CRASH.flush, 0));
  }
  updateMe();
  // Fresh switches before the first screen when the saved copy is missing; otherwise in the background.
  if (!CTL.c) await Promise.race([ctlLoad(), new Promise(r => setTimeout(r, 2500))]); else ctlLoad();
  sb.auth.onAuthStateChange(ev => { if (ev === 'SIGNED_IN' || ev === 'SIGNED_OUT') setTimeout(() => { CTL.at = 0; ctlLoad(); }, 0); });
  window.addEventListener('hashchange', onNav);
  if (fromLink) {
    if (linkErr) { ['error', 'error_code', 'error_description'].forEach(k => qp.delete(k)); }
    const search = qp.toString() ? '?' + qp.toString() : '';
    history.replaceState(history.state, '', location.pathname + search + (isRecovery && user ? '#/reset' : linkErr && isGuest() ? '#/save' : user ? (takeNext() || '#/') : '#/login'));
    const lm = linkErr ? linkMsg(linkCode, linkErr.replace(/\+/g, ' ')) : '';
    if (linkErr && !user) { route(); return renderAuth('in', lm + ' Please try again.', true); }
    if (linkErr && isGuest()) LINKERR = {code: linkCode, text: lm};
    else if (linkErr) toast(lm);
    else if (user && !isRecovery && !upgradePending()) toast('Email confirmed. Welcome!');
  }
  if (isGuest()) googleOn();
  keepPath(); ROUTED = (history.state?.n ?? '') + location.hash;
  route();
  if (user) PUSH.sync();
  if (user) setTimeout(() => rejoinCheck(true), 400);
}
boot();
}
