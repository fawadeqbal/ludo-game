// Back walks up a tree to home: runs the history code from js/app.js in a simulated browser (jsdom).
// Run: npm i jsdom, then node tests/nav_path.mjs
import {JSDOM} from 'jsdom';
import fs from 'fs';
const src = fs.readFileSync(new URL("../js/app.js", import.meta.url), "utf8");
const nav = src.slice(src.indexOf('/* ---------- history'), src.indexOf('// ---------- end of history'));
const sh = src.slice(src.indexOf('function sheet(html) {'), src.indexOf('function joinSheet()'));
async function boot(hash = '', opts = {}) {
  const d = new JSDOM('<body><div id="app"></div></body>', {url: 'https://x.test/index.html' + hash, runScripts: 'outside-only'});
  const w = d.window;
  w.eval(`var routes = []; var redirects = ${JSON.stringify(opts.redirects || {})};
    const $ = (s, r = document) => r.querySelector(s);
    function liveTrack() {} function noteSeen() {}
    function route() { const h = location.hash; routes.push(h); document.getElementById('app').textContent = h; if (redirects[h]) redirect(redirects[h]); }
    ${nav}\n${sh}
    window.T = {go, goBack, sheet, redirect, path: () => PATH.slice(0, NAV + 1), nav: () => NAV, SHEETS};
    window.addEventListener('hashchange', onNav); keepPath(); route();`);
  return w;
}
const wait = (ms = 30) => new Promise(r => setTimeout(r, ms));
let fails = 0;
const ok = (c, m) => { console.log((c ? 'ok   ' : 'FAIL ') + m); if (!c) fails++; };
async function backToStart(w, max = 12) { const seen = [w.location.hash]; for (let i = 0; i < max; i++) { const n = w.T.nav(); if (n === 0) break; w.history.back(); await wait(); seen.push(w.location.hash); } return seen; }
// click a link like the app does
async function click(w, href, inSheet) { const a = w.document.createElement('a'); a.href = href; (inSheet || w.document.getElementById('app')).appendChild(a); a.dispatchEvent(new w.MouseEvent('click', {bubbles: true, cancelable: true})); await wait(); }
async function arrow(w, fb = '#/') { const a = w.document.createElement('a'); a.href = fb; a.setAttribute('data-hist', ''); w.document.body.appendChild(a); a.dispatchEvent(new w.MouseEvent('click', {bubbles: true, cancelable: true})); await wait(); }
{ // 1. back and forth between two screens, then Back
  const w = await boot('', {}); 
  for (const h of ['#/profile', '#/shop', '#/profile', '#/shop', '#/profile', '#/shop', '#/activities/daily', '#/shop']) await click(w, h);
  ok(w.location.hash === '#/shop', 'ends on the Locker');
  const seen = await backToStart(w);
  ok(JSON.stringify(seen) === JSON.stringify(['#/shop', '#/profile', '']), 'Back: Locker > Profile > Home, no bouncing: ' + seen.join(' > '));
}
{ // 2. a link home from deep: Home is the first entry again
  const w = await boot('', {});
  for (const h of ['#/profile', '#/friends', '#/u/abc', '#/']) await click(w, h);
  ok(w.location.hash === '#/' && w.T.nav() === 0, 'a link home steps back to the first entry (' + w.T.nav() + ')');
}
{ // 3. tabs of one screen are one step
  const w = await boot('', {});
  for (const h of ['#/activities/daily', '#/activities/weekly', '#/shop', '#/activities/daily']) await click(w, h);
  ok(w.location.hash === '#/activities/daily' && w.T.nav() === 1, 'Activities from the Locker steps back to Activities, on the asked tab (' + w.T.nav() + ')');
}
{ // 4. sheets: Back closes the sheet; a link in a sheet opens a screen above the screen under it
  const w = await boot('', {});
  await click(w, '#/play');
  w.T.sheet('<a href="#/join/ABC" id="l">x</a>'); await wait();
  ok(w.T.SHEETS.length === 1, 'sheet open');
  w.history.back(); await wait();
  ok(w.T.SHEETS.length === 0 && w.location.hash === '#/play', 'Back closes the sheet and stays on the screen');
  const s = w.T.sheet('<p>hi</p>'); await wait();
  await click(w, '#/join/ABC', s.el);
  ok(w.location.hash === '#/join/ABC' && w.T.SHEETS.length === 0, 'link in a sheet opens the screen');
  const seen = await backToStart(w);
  ok(JSON.stringify(seen) === JSON.stringify(['#/join/ABC', '#/play', '']), 'Back from it: Play > Home: ' + seen.join(' > '));
}
{ // 5. sheet closed by its button, then code opens a screen (s.close(); go(x))
  const w = await boot('', {});
  await click(w, '#/rooms');
  const s = w.T.sheet('<p>x</p>'); await wait(); s.close(); w.T.go('#/open'); await wait(60);
  ok(w.location.hash === '#/open', 'screen opened after the sheet closed');
  const seen = await backToStart(w);
  ok(JSON.stringify(seen) === JSON.stringify(['#/open', '#/rooms', '']), 'Back: Rooms > Home: ' + seen.join(' > '));
}
{ // 6. sheet closed, then go home from a sheet button
  const w = await boot('', {});
  for (const h of ['#/rooms', '#/room/AAA']) await click(w, h);
  const s = w.T.sheet('<p>x</p>'); await wait(); s.close(); w.T.go('#/', 'root'); await wait(80);
  ok(w.location.hash === '#/' && w.T.nav() === 0, 'leaving a game goes to the first entry: ' + w.T.nav());
}
{ // 7. a screen that redirects to one already on the path (join -> room you're in)
  const w = await boot('', {redirects: {'#/join/AAA': '#/room/AAA'}});
  for (const h of ['#/rooms', '#/room/AAA', '#/join/AAA']) await click(w, h);
  await wait(60);
  ok(w.location.hash === '#/room/AAA' && w.T.nav() === 2, 'the join link for your own room steps back to the room (' + w.T.nav() + ')');
  const seen = await backToStart(w);
  ok(JSON.stringify(seen) === JSON.stringify(['#/room/AAA', '#/rooms', '']), 'Back: Rooms > Home: ' + seen.join(' > '));
}
{ // 8. a redirect to a new screen replaces the entry
  const w = await boot('', {redirects: {'#/watch/1': '#/room/BBB'}});
  for (const h of ['#/tournaments', '#/watch/1']) await click(w, h);
  ok(w.location.hash === '#/room/BBB' && w.T.nav() === 2, 'watch opens the room in its place');
  const seen = await backToStart(w);
  ok(JSON.stringify(seen) === JSON.stringify(['#/room/BBB', '#/tournaments', '']), 'Back: Tournaments > Home: ' + seen.join(' > '));
}
{ // 9. opened from a link: the arrow goes to the parent
  const w = await boot('#/u/abc', {});
  ok(w.T.nav() === 0, 'link opens at the first entry');
  await arrow(w, '#/friends');
  ok(w.location.hash === '#/friends', 'arrow goes to the parent');
  await arrow(w, '#/');
  ok(w.location.hash === '#/', 'then home');
}
{ // 10. the back arrow on a normal path
  const w = await boot('', {});
  for (const h of ['#/profile', '#/friends', '#/u/x', '#/u/y']) await click(w, h);
  await arrow(w); ok(w.location.hash === '#/u/x', 'arrow: previous player');
  await arrow(w); ok(w.location.hash === '#/friends', 'arrow: friends');
  await click(w, '#/u/y'); await click(w, '#/profile');
  ok(w.location.hash === '#/profile' && w.T.nav() === 1, 'profile link from a player steps back to Profile');
}
{ // 11. reload keeps the path
  const w = await boot('', {});
  for (const h of ['#/profile', '#/shop']) await click(w, h);
  ok(JSON.stringify(w.T.path()) === JSON.stringify(['', '#/profile', '#/shop']), 'path: ' + JSON.stringify(w.T.path()));
}
{ // 12. go(x, 'up') from a finished screen
  const w = await boot('', {});
  for (const h of ['#/clubs', '#/club/z']) await click(w, h);
  w.T.go('#/clubs', 'up'); await wait(60);
  ok(w.location.hash === '#/clubs' && w.T.nav() === 1, 'up steps back to Clubs');
  w.T.go('#/tournaments', 'up'); await wait(60);
  ok(w.location.hash === '#/tournaments' && w.T.nav() === 1, 'up to a screen not on the path replaces');
}
console.log(fails ? `${fails} failed` : 'all passed'); process.exit(fails ? 1 : 0);
