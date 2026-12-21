// Named tables (0066) and the find-a-player screen (jsdom + tests/mock-supabase.js).
// Run: npm i jsdom, then node tests/table_looks.mjs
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
await go('#/wallet', '.page, .wal, main'); await sleep(800);

// 1. Quick match (the table page): the built-in names, colours, taglines and emblems until the database sends its own
await go('#/quick/double_six', '#qtl .tsl');
await sleep(400);
let cards = $$('#qtl .tsl').filter(c => +c.dataset.v > 0);
const byEntry = v => cards.find(c => c.dataset.v === String(v));
ok(cards.length >= 5, `quick match shows ${cards.length} coin tables to swipe through`);
ok(!!$('#qtl .tsl[data-v="ranked"]') && !!$('#qtl .tsl[data-v="0"]'), 'Ranked and the free table are slides too');
ok($('#qtl .tsl.on')?.dataset.v === '0', 'the free table is in the middle at first');
ok(byEntry(100) && nameOf(byEntry(100)) === 'Harbour Club', '100 table is the Harbour Club: ' + (byEntry(100) && nameOf(byEntry(100))));
ok(byEntry(5000) && nameOf(byEntry(5000)) === 'Skyline Terrace', '5K table is the Skyline Terrace');
const tv = (el, k) => el.style.getPropertyValue(k).trim();
ok(tv(byEntry(100), '--t1') === '#3fc1a8', '100 table carries its own colours: ' + tv(byEntry(100), '--t1'));
ok(byEntry(100).querySelector('.tsnm small')?.textContent === 'Your first real stakes', '100 table shows its tagline');
ok(byEntry(100).querySelector('.tsem')?.textContent === '⚓', '100 table shows its emblem');
const top = cards[cards.length - 1];
ok(top.classList.contains('ttx'), `the biggest table (${top.dataset.v}) gets the gold rim`);
ok(!!byEntry(100).querySelector('.tart') && !!byEntry(100).querySelector('.tsga svg'), 'each table is drawn as a table with the game on it');
ok(!/Every coin table is open/.test(w.document.body.textContent), 'no "every coin table is open" line');
click(top); await sleep(80);
ok(top.classList.contains('tlk') && /Locked/.test($('#qgo').textContent), 'a table above your coins is locked and Play says so: ' + $('#qgo').textContent.trim());
click(byEntry(1000)); await sleep(100);
ok(byEntry(1000).classList.contains('on') && /Velvet Room/.test($('#qgo').textContent), 'tapping a table brings it to the middle; Play names the Velvet Room: ' + $('#qgo').textContent.trim());
$('#qtl .tdtrack').dispatchEvent(new w.KeyboardEvent('keydown', {key: 'ArrowLeft', bubbles: true})); await sleep(80);
ok(byEntry(500).classList.contains('on') && !$('#qtl .tdnav'), 'no arrow buttons; the left arrow key moves one table back');
click(byEntry(1000)); await sleep(80);

// 2. Looks from the admin panel (app_config -> looks) replace the built-in ones everywhere
const ADMIN = [{coins: 100, name: 'Copper Den', tagline: 'Tested look', c1: '#112233', c2: '#445566', icon: '🎲'},
  {coins: 1000, name: 'Grand Hall', tagline: '', c1: '#aa0000', c2: '#330000', icon: ''},
  {coins: 4000000, name: 'Sky Palace', tagline: 'Top', c1: '#ffffff', c2: '#000000', icon: '👑'},
  {coins: 99, name: 'Broken', c1: 'red', c2: '#000000'}];
w.localStorage.setItem('mockctl', JSON.stringify({features: {}, announcements: [], text: {}, looks: ADMIN}));
w.document.dispatchEvent(new w.Event('visibilitychange'));
await sleep(600);
await go('#/quick/double_six', '#qtl .tsl'); await sleep(300);
cards = $$('#qtl .tsl').filter(c => +c.dataset.v > 0);
ok(nameOf(byEntry(100)) === 'Copper Den' && tv(byEntry(100), '--t1') === '#112233' && tv(byEntry(100), '--t2') === '#445566', '100 table takes the admin name and colours');
ok(nameOf(byEntry(500)) === 'Copper Den', '500 table, with no look of its own, wears the look below it');
ok(nameOf(byEntry(5000)) === 'Grand Hall' && !byEntry(5000).querySelector('.tsnm small') && !byEntry(5000).querySelector('.tsem'), '5K wears Grand Hall, with no tagline or emblem');
ok(nameOf(byEntry(5000000)) === 'Sky Palace' && byEntry(5000000).classList.contains('ttx'), '5M wears Sky Palace with the gold rim');
ok(!cards.some(c => nameOf(c) === 'Broken'), 'a look with a bad colour is skipped');

// 3. New room coin tables use the same names
await go('#/new/double_six', '#sumodes [data-m="coins"]'); click($('#sumodes [data-m="coins"]'));
await until(() => $('.tpo .tsl'));
ok(nameOf($('.tpo .tsl[data-v="1000"]')) === 'Grand Hall', 'Coin table opens the table page; its 1K table is Grand Hall');
click($('.tpo .tsl[data-v="1000"]')); await sleep(60); click($('#tpgo')); await sleep(200);
ok(!$('.tpo') && $('#nrtg b')?.textContent === 'Grand Hall', 'Choose this table closes the page and the room row shows Grand Hall');
click($('#nrtg')); await until(() => $('.tpo .tsl.on')); ok($('.tpo .tsl.on')?.dataset.v === '1000', 'opening it again starts at the chosen table'); click($('.tpo .x')); await sleep(200);
// 4. Tournament entry fees too
await go('#/tnew/double_six', '#tf'); await sleep(600);
click($('#tfs')); await until(() => $('.tpo .tsl'));
const fees = $$('.tpo .tsl').filter(c => +c.dataset.v > 0);
ok(fees.length > 0 && fees.every(c => ['Copper Den', 'Grand Hall'].includes(nameOf(c)) || +c.dataset.v < 100), 'tournament fee tables use the admin names: ' + fees.map(c => c.dataset.v + '=' + nameOf(c)).join(', '));
click(fees[0]); await sleep(60); click($('#tpgo')); await sleep(200);
ok(!$('.tpo') && $('#tfs b')?.textContent === nameOf(fees[0]), 'the chosen fee shows on the form: ' + $('#tfs').textContent.trim());

// 5. Ranked search screen
await go('#/quick/double_six', '#qtl [data-v="ranked"]'); click($('#qtl [data-v="ranked"]')); await sleep(80);
$('#qf').dispatchEvent(new w.Event('submit', {cancelable: true, bubbles: true}));
await until(() => $('#qs .mm')); await sleep(200);
ok($('#qs .mm').classList.contains('mmrk') && /Ranked/.test($('#qs .mmtop').textContent) && /\+25/.test($('#qs .mmpz').textContent), 'ranked search shows Ranked and +25 points');
click($('#qc')); await until(() => !$('#qs'), 4000);
ok(!$('#qs') && !db().rooms.some(r => r.kind === 'ranked' && r.status === 'lobby' && r.host_id === me.id), 'Cancel leaves the search');
// 6. The find-a-player screen at a coin table
await go('#/quick/double_six', '#qtl .tsl'); await sleep(300);
click($('#qtl .tsl[data-v="1000"]')); await sleep(80);
$('#qf').dispatchEvent(new w.Event('submit', {cancelable: true, bubbles: true}));
await until(() => $('#qs .mm')); await sleep(300);
const mm = $('#qs .mm');
ok(!!mm, 'search screen shows the face-off card');
ok($('#qs .mmtop b')?.textContent === 'Grand Hall' && /--t1:#aa0000/.test(mm.getAttribute('style') || ''), 'it is in the Grand Hall colours with its name: ' + $('#qs .mmtop b')?.textContent);
ok(/2,000|2K/.test($('#qs .mmpz b').textContent) && /Entry/.test($('#qs .mmpz i').textContent), 'prize 2,000 and entry shown: ' + $('#qs .mmpz').textContent.trim());
ok(!!$('#qs .mmp.mine .av') && $('#qs .mmp.mine b').textContent === 'Ali', 'your card has your photo and name');
ok(!!(await until(() => $('#qs .mmp.mine .mmlv'), 3000)), 'your card shows your level');
ok(!!$('#qs .mmp.them .mmslot .mmreel') && /Searching/.test($('#qs .mmp.them').textContent), 'opponent card rolls while searching');
ok($('#qs .mmx')?.textContent === 'VS', 'VS between the cards');
ok(/Looking for a player/.test($('#qs .mmst').textContent) && !!$('#qt'), 'status and timer');
ok(!!$('#qc') && !!$('#qcpu'), 'Cancel and Play the computer are there');
ok(/Double six/i.test($('#qs .lead').textContent), 'game line: ' + $('#qs .lead').textContent);
// An opponent sits down: the found moment, then the board and the pot
const room = db().rooms.slice(-1)[0];
const B = {id: w.crypto.randomUUID(), email: 'b@x.test', password: 'x', name: 'Bilal'};
setDb(d => { d.users.push(B); d.prog[B.id] = {...JSON.parse(JSON.stringify(d.prog[me.id])), coins: 30000}; });
w.sessionStorage.setItem('mockuser', JSON.stringify({id: B.id, email: B.email, user_metadata: {name: 'Bilal'}}));
const other = w.supabase.createClient();
const r2 = await other.rpc('quick_match', {p_game: 'double_six', p_ranked: false, p_stake: 1000});
w.sessionStorage.setItem('mockuser', JSON.stringify(me));
ok(!r2.error && r2.data === room.code, 'second player joins the same room: ' + JSON.stringify(r2.error || r2.data));
const found = await until(() => $('.mmin .mm.found'), 6000);
ok(!!found, 'found moment shows');
ok(found && /Bilal/.test($('.mmin .them').textContent) && /Opponent found/.test($('.mmin .mmst').textContent), 'it shows Bilal and Opponent found');
ok(!!(await until(() => $('#gv'), 4000)), 'the board is underneath');
ok(!!(await until(() => !$('.mmin'), 4000)), 'found moment closes by itself');
ok(!!(await until(() => $('.ptin') || /in the pot/.test(w.document.body.textContent), 3000)), 'then the pot is shown');

// 7. Joining someone who is already waiting: the found moment shows for the joiner too
const asA = w.supabase.createClient();
await asA.rpc('room_leave', {p_room: room.id}); await sleep(800);
w.sessionStorage.setItem('mockuser', JSON.stringify({id: B.id, email: B.email, user_metadata: {name: 'Bilal'}}));
const wait = await other.rpc('quick_match', {p_game: 'double_six', p_ranked: false, p_stake: 500});
w.sessionStorage.setItem('mockuser', JSON.stringify(me));
ok(!wait.error, 'Bilal waits at the 500 table: ' + JSON.stringify(wait.error || wait.data));
await go('#/quick/double_six', '#qtl .tsl[data-v="500"]'); await sleep(200);
click($('#qtl .tsl[data-v="500"]')); await sleep(80);
$('#qf').dispatchEvent(new w.Event('submit', {cancelable: true, bubbles: true}));
const f2 = await until(() => $('.mmin .mm.found'), 6000);
ok(!!f2 && /Bilal/.test($('.mmin .them').textContent), 'the joiner sees the found moment with Bilal');
ok(!!(await until(() => $('#gv'), 4000)), 'and lands on the board');
console.log(errs.length ? 'ERRORS:\n' + errs.slice(0, 10).join('\n') : 'no page errors');
console.log(fails ? fails + ' failed' : 'all passed'); process.exit(fails ? 1 : 0);
