// The game page: every place a game is picked is a strip of games you swipe through (jsdom + tests/mock-supabase.js).
// Run: npm i jsdom, then node tests/game_page.mjs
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
const MOTION = process.env.MOTION === '1';
const dom = new JSDOM(html, {url: 'http://localhost:8765/index.html', runScripts: 'dangerously', resources: new L(), pretendToBeVisual: true, virtualConsole: vc,
  beforeParse(w) {
    w.matchMedia = q => ({matches: !MOTION && /reduced-motion/.test(q), addEventListener() {}, removeEventListener() {}, addListener() {}});
    w.ResizeObserver = class { observe() {} disconnect() {} };
    w.HTMLElement.prototype.scrollIntoView = function () {}; w.scrollTo = () => {};
    w.SVGElement.prototype.getBBox = () => ({});
    w.AudioContext = undefined; w.navigator.vibrate = () => true;
  }});
const w = dom.window, $ = s => w.document.querySelector(s), $$ = s => [...w.document.querySelectorAll(s)];
const sleep = ms => new Promise(r => setTimeout(r, ms));
let fails = 0; const ok = (c, m) => { console.log((c ? 'ok   ' : 'FAIL ') + m); if (!c) fails++; };
const until = async (f, ms = 8000) => { const t = Date.now(); while (Date.now() - t < ms) { try { const v = f(); if (v) return v; } catch (e) {} await sleep(50); } return null; };
const click = el => el.dispatchEvent(new w.MouseEvent('click', {bubbles: true, cancelable: true}));
const fill = (s, v) => { const e = $(s); e.value = v; e.dispatchEvent(new w.Event('input', {bubbles: true})); };
const db = () => JSON.parse(w.localStorage.getItem('mockdb'));
const setDb = f => { const d = db(); f(d); w.localStorage.setItem('mockdb', JSON.stringify(d)); };
const nameOf = el => el.querySelector('.tsnm b').textContent;
const go = async (h, sel) => { w.location.hash = '#/'; await sleep(250); w.location.hash = h; return until(() => $(sel)); };

await until(() => $('#af'), 15000);
await sleep(900);
fill('#ae', 'a@x.test'); click($('#ab')); await until(() => $('#ac')); fill('#ac', '123456'); await until(() => $('#nmn')); fill('#nmn', 'Ali'); click($('#nmb'));
await until(() => !$('#af') && w.location.hash !== '', 8000); await sleep(800);
const me = JSON.parse(w.sessionStorage.getItem('mockuser'));
setDb(d => { d.prog = d.prog || {}; d.prog[me.id] = {...(d.prog[me.id] || {}), coins: 30000}; });
const titles = () => $$('#gpd .gsl').map(nameOf);
const centre = () => $('#gpd .gsl.on')?.dataset.v;

// 1. Play: every game on the page, one in the middle, the button names it
await go('#/play', '#gpd .gsl'); await sleep(300);
ok(titles().length === 4 && ['Double six dice', 'Snakes and ladders', 'Carrom', 'Kat'].every(t => titles().includes(t)), 'Play shows the four games to swipe through: ' + titles().join(', '));
ok($$('#gpd .gsl.on').length === 1, 'one game is the choice');
ok($$('#gpd .gsl').every(s => s.querySelector('.gart') && s.querySelector('.gsga svg') && s.querySelector('.tsnums')), 'each game sits on its own table with a number strip');
ok(/Next/.test($('#gpgo').textContent) && $('#gpgo').textContent.includes(w.GAMES[centre()].title), 'the button names the game: ' + $('#gpgo').textContent);
ok(/Online/.test($('#gpd .gsl.on .tsnums').textContent) && /Open rooms/.test($('#gpd .gsl.on .tsnums').textContent), 'Play shows Online and Open rooms');
ok(!/[a-z]+_[a-z]+|undefined|null|NaN/.test($('#gp').textContent), 'nothing technical on the page');
click($('#gpd .tsl[data-v="carrom"]')); await sleep(80);
ok(centre() === 'carrom' && /Carrom/.test($('#gpgo').textContent), 'tapping a game brings it to the middle');
ok(!$('#gpd .tdnav'), 'no arrow buttons: you swipe');
$('#gpd .tdtrack').dispatchEvent(new w.KeyboardEvent('keydown', {key: 'ArrowRight', bubbles: true})); await sleep(80);
ok(centre() === 'kat', 'the right arrow key moves to the next game');
$('#gpd .tdtrack').dispatchEvent(new w.KeyboardEvent('keydown', {key: 'ArrowLeft', bubbles: true})); await sleep(80);
ok(centre() === 'carrom', 'the left arrow key moves back');
ok($$('#gpd .gsl').every(c => /rotateY\(.*\) scale\(/.test(c.style.transform) && c.style.opacity !== ''), 'every card leans and fades by where it is, worked out as it moves');
click($('#gpgo')); await until(() => $('#nf .nrg'));
ok(w.location.hash === '#/new/carrom' && /Carrom/.test($('#nf .nrg').textContent), 'Next opens New room for Carrom');
await go('#/play', '#gpd .gsl'); await sleep(200);
ok(centre() === 'carrom', 'coming back starts at the game picked last');
click($('#gpd .tsl.on')); await until(() => $('#nf .nrg'));
ok(w.location.hash === '#/new/carrom', 'tapping the game in the middle goes on too');

// 2. Quick match, Vs computer, Offline and New tournament use the same page
const kinds = [['#/quick', 'Quick match', /Searching/, '#/quick/', '#qtl'], ['#/cpu', 'Vs computer', /Computer/, '#/cpu/', '#cf'],
  ['#/offline', 'Play on one phone', /One phone/, '#/offline/', 'form'], ['#/tnew', 'New tournament', /In games/, '#/tnew/', '#tf']];
for (const [h, t, nums, to, sel] of kinds) {
  await go(h, '#gpd .gsl'); await sleep(200);
  const strip = $('#gpd .gsl.on .tsnums').textContent.trim().replace(/\s+/g, ' ');
  ok($('h1')?.textContent === t && titles().length >= 3 && nums.test(strip), `${t}: ${titles().length} games, strip "${strip}"`);
  const sl = $$('#gpd .gsl:not(.on)')[0], pick = sl.dataset.v; click(sl); await sleep(60); click($('#gpgo')); await until(() => $(sel));
  ok(w.location.hash === to + pick, `${t}: Next opens ${to + pick}`);
}
// The table page's Change goes back to the game page, at the same game
await go('#/quick/snakes', '#qtl .tsl'); click($('.tpgame .nrch')); await until(() => $('#gpd .gsl')); await sleep(200);
ok(w.location.hash === '#/quick' && centre() === 'snakes', 'Change on the table page opens the game page at Snakes and ladders');

// 3. Ranked: one Play ranked button to the game page
await go('#/ranked', '.rkplay a');
ok($$('.rkplay a').length === 1 && $('.rkplay a').getAttribute('href') === '#/quick', 'Ranked has one Play ranked button to the game page');

// 4. The game page over a form (the club challenge): opens at the game, picks another
let picked = null; w.pickGame({cur: 'kat', title: 'Game for the match', onPick: v => { picked = v; }}); await sleep(200);
ok(!!$('.tpo #gpd .gsl.on') && $('.tpo #gpd .gsl.on').dataset.v === 'kat' && /Choose this game/.test($('.tpo #gpgo').textContent), 'over a form the game page opens at Kat with Choose this game');
click($('.tpo #gpd .tsl[data-v="snakes"]')); await sleep(60); click($('.tpo #gpgo')); await sleep(400);
ok(picked === 'snakes' && !$('.tpo'), 'Choose this game closes it and hands back Snakes and ladders');

// 5. Light mode keeps the same page
w.document.documentElement.dataset.mode = 'light';
await go('#/play', '#gpd .gsl');
ok($$('#gpd .gsl').length === 4, 'light mode shows the same games');
w.document.documentElement.dataset.mode = 'dark';
const bad = errs.filter(e => !/Could not load|not implemented|scrollTo|getContext|Canvas/.test(e));
ok(!bad.length, 'no errors' + (bad.length ? ': ' + bad.slice(0, 3).join(' | ') : ''));
console.log(fails ? `${fails} failed` : 'all passed'); process.exit(fails ? 1 : 0);
