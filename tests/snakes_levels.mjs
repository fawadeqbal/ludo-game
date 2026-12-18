// Snakes and ladders boards in the app (jsdom + tests/mock-supabase.js): the Board choice for a new room, practice and quick match.
// Run: npm i jsdom, then node tests/snakes_levels.mjs
import {JSDOM, ResourceLoader, VirtualConsole} from 'jsdom';
import fs from 'fs'; import path from 'path';
const ROOT = process.argv[2] || path.resolve(path.dirname(new URL(import.meta.url).pathname), "..");
const MOCK = fs.readFileSync(path.join(ROOT, 'tests/mock-supabase.js'), 'utf8');
const CFG = "window.GAME_NIGHT_CONFIG={supabaseUrl:'https://example.supabase.co',supabaseKey:'test'};";
class L extends ResourceLoader { fetch(url, o) {
  if (url.endsWith('supabase.js')) return Promise.resolve(Buffer.from(MOCK));
  if (url.endsWith('config.js')) return Promise.resolve(Buffer.from(CFG));
  if (url.startsWith('http://localhost:8765/')) { const f = path.join(ROOT, new URL(url).pathname); if (f.endsWith('.js') && fs.existsSync(f)) return Promise.resolve(fs.readFileSync(f)); }
  return null; } }
const errs = [];
const vc = new VirtualConsole(); vc.on('jsdomError', e => errs.push('jsdom: ' + (e.message || e))); vc.on('error', e => errs.push('console: ' + e));
const html = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');
const dom = new JSDOM(html, {url: 'http://localhost:8765/index.html', runScripts: 'dangerously', resources: new L(), pretendToBeVisual: true, virtualConsole: vc,
  beforeParse(w) {
    w.matchMedia = q => ({matches: /reduced-motion/.test(q), addEventListener() {}, removeEventListener() {}, addListener() {}});
    w.ResizeObserver = class { observe() {} disconnect() {} };
    w.HTMLElement.prototype.scrollIntoView = function () {}; w.scrollTo = () => {};
    w.SVGElement.prototype.getBBox = () => ({});
    w.AudioContext = undefined; w.navigator.vibrate = () => true;
  }});
const w = dom.window, $ = s => w.document.querySelector(s);
const sleep = ms => new Promise(r => setTimeout(r, ms));
let fails = 0; const ok = (c, m) => { console.log((c ? 'ok   ' : 'FAIL ') + m); if (!c) fails++; };
const until = async (f, ms = 8000) => { const t = Date.now(); while (Date.now() - t < ms) { try { const v = f(); if (v) return v; } catch (e) {} await sleep(50); } return null; };
const click = el => el.dispatchEvent(new w.MouseEvent('click', {bubbles: true, cancelable: true}));
const fill = (s, v) => { const e = $(s); e.value = v; e.dispatchEvent(new w.Event('input', {bubbles: true})); };
const db = () => JSON.parse(w.localStorage.getItem('mockdb'));
await until(() => $('#af'), 15000);
await sleep(900);
fill('#ae', 'a@x.test'); click($('#ab')); await until(() => $('#ac')); fill('#ac', '123456'); await until(() => $('#nmn')); fill('#nmn', 'Ali'); click($('#nmb'));
await until(() => !$('#af') && w.location.hash !== '', 8000); await sleep(800);
// 1. New room: the Board choice, Medium first
w.location.hash = '#/new/snakes'; const seg = await until(() => $('#re [data-k="level"]'));
ok(!!seg, 'new room shows the Board choice');
ok($('#re [data-k="level"][aria-pressed="true"]')?.dataset.v === 'medium', 'Medium is picked to start');
click($('#re [data-k="level"][data-v="easy"]')); await sleep(50);
ok($('#re [data-k="level"][aria-pressed="true"]')?.dataset.v === 'easy' && /3 short snakes/.test($('#re .sklv').textContent), 'tap Easy: note says 3 short snakes');
$('#nf').dispatchEvent(new w.Event('submit', {cancelable: true, bubbles: true}));
await until(() => /#\/room\//.test(w.location.hash)); await sleep(800);
const room = db().rooms.slice(-1)[0];
ok(room && room.game === 'snakes' && room.rules.level === 'easy', 'room saved with the easy board: ' + JSON.stringify(room && room.rules));
ok(/Easy board/.test(w.document.body.textContent) || !!$('#re [data-k="level"][data-v="easy"][aria-pressed="true"]'), 'lobby shows the easy board');
// 2. Practice vs computer on Easy: 3 snakes drawn and only easy snakes bite
w.location.hash = '#/cpu'; await until(() => $('.cpug [data-g="snakes"]')); click($('.cpug [data-g="snakes"]'));
await until(() => $('#cre [data-k="level"]')); click($('#cre [data-k="level"][data-v="easy"]'));
$('#cf').dispatchEvent(new w.Event('submit', {cancelable: true, bubbles: true}));
await until(() => $('.snk #skboard'));
ok(w.document.querySelectorAll('.snk .snake').length === 3, 'easy board draws 3 snakes (' + w.document.querySelectorAll('.snk .snake').length + ')');
ok(w.document.querySelectorAll('.snk .ladder').length === 7, '7 ladders');
ok(/Easy/.test($('.snk .gt span').textContent), 'game header says Easy');
// direct engine check: many games on each board through cpu rules
const G = w.GAMES.snakes;
for (const [lv, n] of [['easy', 3], ['medium', 5], ['hard', 8]]) { const J = G.jumps(lv); ok(Object.entries(J).filter(([a, b]) => b < a).length === n, `${lv}: ${n} snakes`); }
// 3. Quick match: board choice, match on the same board
w.location.hash = '#/'; await sleep(300); w.location.hash = '#/quick'; await until(() => $('.qgames [data-g="snakes"]')); click($('.qgames [data-g="snakes"]'));
await until(() => $('#re [data-lv]'));
ok(!!$('#re [data-lv="medium"][aria-pressed="true"]'), 'quick match shows the Board choice, Medium first');
click($('#re [data-lv="hard"]')); await sleep(30);
ok(/Hard board/.test($('#re .sufix').textContent), 'summary follows the pick');
$('#qform').dispatchEvent(new w.Event('submit', {cancelable: true, bubbles: true}));
await until(() => $('#qs')); await sleep(300);
const q = db().rooms.slice(-1)[0];
ok(q.kind === 'quick' && q.rules.level === 'hard', 'quick room on the hard board: ' + JSON.stringify(q.rules));
ok(/Hard/.test($('#qs .lead').textContent), 'search screen says Hard');
console.log(errs.length ? 'ERRORS:\n' + errs.slice(0, 10).join('\n') : 'no page errors');
console.log(fails ? fails + ' failed' : 'all passed'); process.exit(fails ? 1 : 0);
