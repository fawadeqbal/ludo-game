// Every match goes through the same start screens, and nobody rolls until every player's board is up (0073).
// jsdom + tests/mock-supabase.js. Run: npm i jsdom, then node tests/board_ready.mjs
import {JSDOM, ResourceLoader, VirtualConsole} from 'jsdom';
import fs from 'fs'; import path from 'path';
const ROOT = process.argv[2] || path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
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
    w.AudioContext = undefined; w.navigator.vibrate = () => true; w.HTMLMediaElement.prototype.play = () => Promise.resolve(); w.HTMLMediaElement.prototype.pause = () => {};
  }});
const w = dom.window, $ = s => w.document.querySelector(s), $$ = s => [...w.document.querySelectorAll(s)];
const sleep = ms => new Promise(r => setTimeout(r, ms));
let fails = 0; const ok = (c, m) => { console.log((c ? 'ok   ' : 'FAIL ') + m); if (!c) fails++; };
const until = async (f, ms = 8000) => { const t = Date.now(); while (Date.now() - t < ms) { try { const v = f(); if (v) return v; } catch (e) {} await sleep(40); } return null; };
const click = el => el.dispatchEvent(new w.MouseEvent('click', {bubbles: true, cancelable: true}));
const fill = (s, v) => { const e = $(s); e.value = v; e.dispatchEvent(new w.Event('input', {bubbles: true})); };
const db = () => JSON.parse(w.localStorage.getItem('mockdb'));
const setDb = f => { const d = db(); f(d); w.localStorage.setItem('mockdb', JSON.stringify(d)); };
const text = () => w.document.body.textContent.replace(/\s+/g, ' ');
const toasts = () => $$('.toast, #toast, .tst').map(t => t.textContent).join(' | ');
// Calls the stand-in server as someone else (the other player's phone).
const as = async (user, fn, args) => { const keep = w.sessionStorage.getItem('mockuser'); w.sessionStorage.setItem('mockuser', JSON.stringify(user));
  try { return await w.supabase.createClient('x', 'y').rpc(fn, args); } finally { w.sessionStorage.setItem('mockuser', keep); } };
const nudge = () => { const v = JSON.stringify({changes: [], n: Math.random()}); w.localStorage.setItem('mockchg', v); w.dispatchEvent(new w.StorageEvent('storage', {key: 'mockchg', newValue: v})); };
const calls = n => (w.__rpc || []).filter(x => x === n).length;

await until(() => $('#af'), 15000); await sleep(900);
fill('#ae', 'a@x.test'); click($('#ab')); await until(() => $('#ac')); fill('#ac', '123456'); await until(() => $('#nmn')); fill('#nmn', 'Ali'); click($('#nmb'));
await until(() => !$('#af') && w.location.hash !== '', 8000); await sleep(800);
const me = JSON.parse(w.sessionStorage.getItem('mockuser'));
const sara = {id: 'u-sara-0001', email: 's@x.test', user_metadata: {name: 'Sara'}};
setDb(d => { d.prog = d.prog || {}; d.prog[me.id] = {...(d.prog[me.id] || {}), coins: 5000}; d.prog[sara.id] = {...JSON.parse(JSON.stringify(d.prog[me.id])), coins: 5000}; });
const coins = id => db().prog[id].coins;
const sb = w.supabase.createClient('x', 'y');
// A friends' room with Sara in it, for this phone to host.
const friendsRoom = async (game, stake) => {
  const {data: code} = await sb.rpc('room_create', {p_game: game, p_name: 'Friday night', p_rules: {}});
  setDb(d => { const r = d.rooms.find(x => x.code === code); r.stake = stake; d.players.push({room_id: r.id, user_id: sara.id, name: 'Sara Khan', seat: 1, score: 0, state: {}, joined_at: new Date().toISOString()}); });
  w.location.hash = '#/'; await sleep(500); w.location.hash = '#/room/' + code; await until(() => $('#app .lobby, #st, .lobbyp, #app button'), 6000); await sleep(600);
  return code;
};
const room = code => db().rooms.find(r => r.code === code);

// 1. Friends' coin room: coins step, Get ready, the board, then a wait for Sara's board; no roll until she's in.
let code = await friendsRoom('double_six', 100);
const id1 = room(code).id;
await sb.rpc('room_start', {p_room: id1}); nudge();
ok(await until(() => $('.qstep.qscoins'), 6000), "friends' coin room: the coins go into the pot on their own screen");
ok(coins(me.id) === 4900 && coins(sara.id) === 4900, 'entry taken from both: ' + coins(me.id) + ' ' + coins(sara.id));
ok(await until(() => $('.qstep.gsready'), 6000), 'then Get ready');
ok(/Friendly game|pot/.test($('.gswhat')?.textContent || '') && !/Ranked/.test($('.gswhat')?.textContent || ''), 'Get ready names the table, not Ranked: ' + $('.gswhat')?.textContent);
ok(!$('#gv'), 'no board under the start screens');
ok(await until(() => $('#gv') && $('.ldwait'), 6000), 'board up, with a waiting line');
ok(/Waiting for Sara/.test($('.ldwait')?.textContent || ''), 'the line says who: ' + $('.ldwait')?.textContent);
ok(await until(() => (room(code).loaded || []).includes(me.id) && room(code).load_until, 4000), 'this phone told the server its board is up');
const before = db().events.filter(e => e.room_id === id1 && e.kind === 'roll').length;
click($('#hit') || $('#roll') || w.document.body); await sleep(400);
ok(db().events.filter(e => e.room_id === id1 && e.kind === 'roll').length === before, 'a tap on the die does nothing while Sara loads');
let r = await sb.rpc('dice_roll', {p_room: id1, p_seen: null});
ok(r.error && /Wait a moment/.test(r.error.message), 'the server turns a roll down while the boards load');
await as(sara, 'room_loaded', {p_room: id1}); nudge();
ok(await until(() => !$('.ldwait'), 5000), 'waiting line goes when Sara is in');
ok(!room(code).load_until, 'the game is on');
click($('#hit')); await sleep(1500);
ok(db().events.filter(e => e.room_id === id1 && e.kind === 'roll').length === before + 1, 'the first roll goes through');

await sb.rpc('room_leave', {p_room: id1}); await sleep(300);
// 2. Sara's board never loads: after the wait the match is called off, coins back, everyone in the lobby.
code = await friendsRoom('snakes', 200);
const id2 = room(code).id, c0 = coins(me.id), s0 = coins(sara.id);
const st2 = await sb.rpc('room_start', {p_room: id2}); if (st2.error) console.log('start2', st2.error.message); nudge();
ok(await until(() => $('.ldwait'), 9000), 'snakes room: waiting for Sara');
setDb(d => { d.rooms.find(x => x.id === id2).load_until = new Date(Date.now() - 1000).toISOString(); });
ok(await until(() => room(code).status === 'lobby', 6000), 'too slow: the room goes back to the lobby');
ok(coins(me.id) === c0 && coins(sara.id) === s0, `coins back: ${coins(me.id)}/${c0} ${coins(sara.id)}/${s0}`);
ok(await until(() => !$('#gv') && /didn't load/.test(text()), 4000), 'this phone leaves the board and says why: ' + (text().match(/[^.]*didn't load[^.]*\./) || [''])[0]);

// 3. A room with a computer player: only this phone's board counts, the game starts at once.
const {data: code3} = await sb.rpc('room_create', {p_game: 'double_six', p_name: 'Me and the computer', p_rules: {}});
w.location.hash = '#/'; await sleep(500); w.location.hash = '#/room/' + code3; await sleep(1200);
const id3 = room(code3).id; await sb.rpc('room_add_bot', {p_room: id3}); await sb.rpc('room_start', {p_room: id3}); nudge();
ok(await until(() => $('.qstep.gsready'), 6000), 'computer room: Get ready too');
ok(await until(() => $('#gv') && !room(code3).load_until, 6000), 'board up and the game on, no wait for the computer');

// 3b. The game ends: Game over on its own screen, then the results (friends' rooms too, not only Quick match).
setDb(d => { const rr = d.rooms.find(x => x.id === id3); rr.status = 'finished'; rr.turn_seat = null; rr.turn_deadline = null;
  d.players.filter(p => p.room_id === id3).forEach((p, i) => { p.score = i ? 3 : 9; }); });
nudge();
ok(await until(() => $('.qstep.gsover'), 6000), 'friends room: Game over has its own screen');
ok(/You won/.test($('.gsover .gshead')?.textContent || ''), 'and says who won: ' + $('.gsover .gshead')?.textContent);
click($('.qstep.gsover'));
ok(await until(() => !$('.qstep') && $('.rsfoot'), 6000), 'then the results');
ok(/Close room|Leave room/.test($('.rsfoot')?.textContent || ''), "friends' room keeps its own buttons on the results: " + ($('.rsfoot')?.textContent || '').trim());

// 3c. A tournament match: both press Ready in the match lobby, then Get ready names the match, then the board waits for both.
setDb(d => { const t = {id: 't-1', code: 'TRTST1', name: 'Friday Cup', game: 'double_six', rules: {timer: 15, dice: 2, results: 3}, host_id: me.id, status: 'running', format: 'knockout', max_players: 2, rounds: 1, created_at: new Date().toISOString()};
  d.tours.push(t); d.tplayers.push({tournament_id: t.id, user_id: me.id, name: 'Ali'}, {tournament_id: t.id, user_id: sara.id, name: 'Sara Khan'});
  d.tmatches.push({id: 'm-1', tournament_id: t.id, round: 1, slot: 0, p1_id: me.id, p1_name: 'Ali', p2_id: sara.id, p2_name: 'Sara Khan', status: 'ready', room_id: 'mroom-1'});
  d.rooms.push({id: 'mroom-1', code: 'MTTST1', match_id: 'm-1', game: 'double_six', name: 'Friday Cup · Final', host_id: me.id, rules: t.rules, kind: 'casual', stake: 0, pot: 0, is_public: false, status: 'lobby', turn_seat: null, state: {}, round: 0, max_players: 2, created_at: new Date().toISOString(), updated_at: new Date().toISOString()});
  d.players.push({room_id: 'mroom-1', user_id: me.id, name: 'Ali', seat: 0, score: 0, state: {}, joined_at: new Date().toISOString()}, {room_id: 'mroom-1', user_id: sara.id, name: 'Sara Khan', seat: 1, score: 0, state: {}, joined_at: new Date().toISOString()}); });
w.location.hash = '#/'; await sleep(500); w.location.hash = '#/room/MTTST1'; await sleep(1500);
await as(sara, 'room_start', {p_room: 'mroom-1'}); await sb.rpc('room_start', {p_room: 'mroom-1'}); nudge();
ok(await until(() => $('.qstep.gsready'), 6000), 'tournament match: Get ready');
ok(/Friday Cup/.test($('.gswhat')?.textContent || ''), 'names the match: ' + $('.gswhat')?.textContent);
ok(await until(() => $('#gv') && /Waiting for Sara/.test($('.ldwait')?.textContent || ''), 6000), 'board up, waiting for Sara');
await as(sara, 'room_loaded', {p_room: 'mroom-1'}); nudge();
ok(await until(() => !$('.ldwait') && !room('MTTST1').load_until, 5000), 'match on once both boards are up');
await sb.rpc('room_leave', {p_room: 'mroom-1'});

// 4. Quick match still goes found, coins, Get ready, board, and waits for the other board.
w.location.hash = '#/'; await sleep(500); w.location.hash = '#/quick/double_six'; await until(() => $('#qtl .tsl, #qgo'), 6000); await sleep(400);
const qgo = $('#qgo') || $$('button').find(b => /^Play/.test(b.textContent)); click(qgo);
const seen = [];
const mine = await until(() => db().rooms.find(r => r.kind === 'quick' && r.status === 'lobby' && db().players.some(p => p.room_id === r.id && p.user_id === me.id)), 6000);
ok(await until(() => $('.mmwrap, .qsearch, #qs'), 4000) && !$('#gv'), 'quick match: looking for a player');
await sleep(1200); const sq = await as(sara, 'quick_match', {p_game: 'double_six', p_ranked: false, p_stake: mine.stake}); nudge();
ok(sq.data === mine.code, 'Sara finds this table');
await until(() => { for (const c of ['qsfound', 'qscoins', 'gsready']) if ($('.qstep.' + c) && !seen.includes(c)) seen.push(c); return $('#gv'); }, 12000);
ok(seen.join() === 'qsfound,qscoins,gsready', 'quick match: found, coins, Get ready, then the board: ' + seen.join());
ok(/Waiting for Sara/.test($('.ldwait')?.textContent || ''), 'and waits for Sara');
await as(sara, 'room_loaded', {p_room: mine.id}); nudge();
ok(await until(() => !$('.ldwait') && !room(mine.code).load_until, 5000), 'go once both boards are up');

ok(!errs.length, 'no page errors' + (errs.length ? ': ' + errs.slice(0, 3).join(' / ') : ''));
console.log(fails ? `${fails} failed` : 'all passed');
process.exit(fails ? 1 : 0);
