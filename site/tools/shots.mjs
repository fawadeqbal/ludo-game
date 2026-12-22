// Takes the website's app photos from the real game, with the tests' stand-in backend and sample players.
// Run it again whenever the game's screens change, then rebuild the site:
//   node site/tools/shots.mjs [name ...]     (needs playwright and ffmpeg; no names = all of them)
import {createRequire} from 'node:module';
import {readFileSync, mkdirSync, existsSync} from 'node:fs';
import {execFileSync} from 'node:child_process';
import {dirname, extname, join} from 'node:path';
import {fileURLToPath} from 'node:url';

const {chromium} = createRequire(import.meta.url)('playwright');
const root = join(dirname(fileURLToPath(import.meta.url)), '../..');
const BASE = 'https://gamenight.fawadiqbal.dev/';   // answered from this folder below, so invite links read like the real ones
const OUT = process.env.OUT || join(root, 'site/src/assets/img/shots');
const OG = ['home', 'carrom', 'snakes', 'double-six-hit', 'kat', 'lobby', 'champion'];
const TMP = '/tmp/site-shots';
const MOCK = readFileSync(join(root, 'tests/mock-supabase.js'), 'utf8');
const CFG = "window.GAME_NIGHT_CONFIG={supabaseUrl:'https://example.supabase.co',supabaseKey:'test'};";
const TYPES = {'.html': 'text/html', '.js': 'application/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.png': 'image/png', '.ico': 'image/x-icon', '.webmanifest': 'application/manifest+json'};
const only = process.argv.slice(2);
mkdirSync(TMP, {recursive: true}); mkdirSync(OUT, {recursive: true});

// ---------- sample players and history (same every run) ----------
let s = 7; const rnd = () => (s = (s * 16807) % 2147483647) / 2147483647, int = (a, b) => a + Math.floor(rnd() * (b - a + 1));
const id = n => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const NAMES = ['Ali', 'Sara', 'Omar', 'Hina', 'Bilal', 'Zara', 'Usman', 'Ayesha'];
const users = NAMES.map((name, i) => ({id: id(i + 1), email: `${name.toLowerCase()}@example.com`, password: 'x', name}));
const ME = users[0], now = Date.now(), iso = ago => new Date(now - ago).toISOString(), day = 864e5;
const GAMES = ['carrom', 'double_six', 'snakes', 'kat', 'double_six', 'carrom'];
const ROOM = {carrom: 'Carrom evening', double_six: 'Friday dice night', snakes: 'Family race', kat: 'Kat after dinner'};
const results = Array.from({length: 46}, (_, g) => {
  const game = GAMES[g % GAMES.length], two = game === 'kat' || game === 'carrom';
  const others = users.slice(1).sort(() => rnd() - .5).slice(0, two ? 1 : int(1, 3));
  const ps = [ME, ...others].map((u, seat) => ({user_id: u.id, name: u.name, seat,
    score: game === 'kat' ? 0 : game === 'snakes' ? int(40, 97) : game === 'carrom' ? int(3, 9) : int(28, 62) + (u === ME ? 8 : 0), results: []}));
  const w = game === 'double_six' ? ps.slice().sort((a, b) => b.score - a.score)[0] : ps[rnd() < .64 ? 0 : 1];
  if (game === 'snakes') w.score = 100; if (game === 'kat') w.score = 2; if (game === 'carrom') w.score = 12;
  ps.sort((a, b) => b.score - a.score).forEach(p => p.rank = 1 + ps.filter(q => q.score > p.score).length);
  const coins = g % 3 === 0 && ps.length === 2;
  return {id: id(1000 + g), room_id: null, room_code: 'GN7K2P', room_name: ROOM[game], game, mode: coins ? 'coins' : 'friendly', stake: coins ? 5000 : 0, round: 1,
    rules: game === 'double_six' ? {dice: 2, results: 5} : {}, players: ps, player_ids: ps.map(p => p.user_id), winner_names: ps.filter(p => p.rank === 1).map(p => p.name),
    top_score: ps[0].score, started_at: null, finished_at: iso(g * .55 * day + 36e5)};
});
const today = new Date(now).toISOString().slice(0, 10), season = today.slice(0, 7);
const db = {
  users, rooms: [], players: [], events: [], seq: 5000, results, tours: [], tplayers: [], tmatches: [], invites: [],
  codes: Object.fromEntries(users.map((u, i) => [u.id, ['GAME24', 'SARA77', 'OMAR42', 'HINA88', 'BLAL33', 'ZARA55', 'USMN66', 'AYSH99'][i]])),
  friendships: users.slice(1).map((u, i) => ({id: id(2000 + i), requester_id: u.id, addressee_id: ME.id, status: 'accepted', created_at: iso(9 * day), responded_at: iso(8 * day)})),
  prog: Object.fromEntries(users.map((u, i) => [u.id, {coins: i ? 40000 : 128500, gems: i ? 40 : 340, items: {dice_reroll: 4, boost: 2, box_lucky: 2, box_gold: 1}, boost: 0, lucky: [],
    owned: ['dice:ruby', 'dice:gold', 'theme:ocean', 'theme:wood', 'frame:fire'], bonus_xp: i ? 200 : 460, streak: 4, best: 9, last: new Date(now - day).toISOString().slice(0, 10),
    eq: {dice: 'classic', theme: 'classic', frame: i ? 'none' : 'gold', title: 'none', sound: 'classic'}, ch: {}}])),
  rank: users.map((u, i) => ({season, user_id: u.id, name: u.name, points: [865, 940, 610, 1240, 330, 455, 215, 120][i], games: 40 - i * 3, wins: 24 - i * 2, at: now}))
};
// A knockout with the semi-finals played and the final ready, and one Ali has won.
const tour = (n, code, name, extra) => { const t = {id: id(n), code, name, game: 'carrom', rules: {players: 2, to: 0, timer: 20}, host_id: ME.id, max_players: 8, rounds: 3, format: 'knockout', created_at: iso(day), started_at: iso(day), updated_at: iso(36e5), finished_at: null,
  entry_fee: 0, pot: 0, is_public: true, winner_club: null, starts_at: null, champion_id: null, champion_name: null, status: 'playing', ...extra}; db.tours.push(t); return t; };
const cup = tour(3001, 'CUP247', 'Friday Night Cup');
users.forEach((u, i) => db.tplayers.push({tournament_id: cup.id, user_id: u.id, name: u.name, out_round: [null, null, 1, 2, 1, 2, 1, 1][i], joined_at: iso(day)}));
const m = (round, slot, a, b, sa, sb, st = 'done') => { const A = users[a], B = users[b], w = sa > sb ? A : B; db.tmatches.push({id: id(3100 + round * 10 + slot), tournament_id: cup.id, round, slot, p1_id: A.id, p1_name: A.name, p2_id: B.id, p2_name: B.name,
  p1_score: st === 'done' ? sa : null, p2_score: st === 'done' ? sb : null, winner_id: st === 'done' ? w.id : null, winner_name: st === 'done' ? w.name : null, status: st, room_id: null, replays: 0, walkover: false, updated_at: iso(36e5)}); };
m(1, 0, 0, 2, 12, 7); m(1, 1, 3, 4, 12, 9); m(1, 2, 1, 6, 12, 4); m(1, 3, 5, 7, 12, 10); m(2, 0, 0, 3, 12, 8); m(2, 1, 1, 5, 12, 6); m(3, 0, 0, 1, 0, 0, 'ready');

const me = u => JSON.stringify({id: u.id, email: u.email, user_metadata: {name: u.name}});
const RPC = async ([f, a]) => { const r = await supabase.createClient('x', 'y').rpc(f, a); if (r.error) throw new Error(r.error.message || r.error); return r.data; };

// ---------- one browser per photo, so nothing carries over ----------
let browser; const done = [], bad = [];
async function phone(opts = {}) {
  const ctx = await browser.newContext({viewport: {width: 390, height: 844}, deviceScaleFactor: 2, hasTouch: true, isMobile: true, serviceWorkers: 'block', colorScheme: opts.dark ? 'dark' : 'light'});
  await ctx.route(BASE + '**', r => {
    const f = join(root, decodeURIComponent(new URL(r.request().url()).pathname).replace(/\/$/, '/index.html'));
    return existsSync(f) ? r.fulfill({body: readFileSync(f), contentType: TYPES[extname(f)] || 'application/octet-stream'}) : r.fulfill({status: 404});
  });
  await ctx.route('**/supabase.js', r => r.fulfill({body: MOCK, contentType: 'application/javascript'}));
  await ctx.route('**/js/config.js', r => r.fulfill({body: CFG, contentType: 'application/javascript'}));
  const d = structuredClone(db); if (opts.seed) opts.seed(d);
  await ctx.addInitScript(([d, u, dark]) => {
    if (!localStorage.mockdb) localStorage.mockdb = d;
    if (!sessionStorage.mockuser) sessionStorage.mockuser = u;
    localStorage.gn_mode = dark ? 'dark' : 'light';
  }, [JSON.stringify(d), me(opts.as || ME), !!opts.dark]);
  const p = await ctx.newPage();
  p.on('pageerror', e => bad.push(`page error: ${e.message}`));
  p.rpc = (f, a) => p.evaluate(RPC, [f, a]);
  p.go = async (hash, sel) => { await p.goto(BASE + hash); await p.waitForSelector(sel || '#app, .menu', {timeout: 9000}); };
  p.be = async (u, hash, sel) => { await p.evaluate(u => { sessionStorage.mockuser = u; }, me(u)); await p.goto('about:blank'); await p.goto(BASE + hash); await p.evaluate(u => { if (sessionStorage.mockuser !== u) { sessionStorage.mockuser = u; location.reload(); } }, me(u)); await p.waitForSelector(sel, {timeout: 9000}); };
  return p;
}
async function snap(p, name, wait = 900) {
  await p.waitForTimeout(wait);
  const png = `${TMP}/${name}.png`, webp = join(OUT, `${name}.webp`);
  await p.screenshot({path: png});
  execFileSync('ffmpeg', ['-v', 'error', '-y', '-i', png, '-vf', 'scale=520:-2:flags=lanczos', '-c:v', 'libwebp', '-quality', '84', webp]);
  // The same photo for the share cards (lib/og.mjs), as JPEG because the card maker can't read WebP.
  if (OG.includes(name)) execFileSync('ffmpeg', ['-v', 'error', '-y', '-i', png, '-vf', 'scale=440:-2:flags=lanczos', '-q:v', '4', join(process.env.OUT || join(root, 'site/og-assets'), `shot-${name}.jpg`)]);
  done.push(name);
}
const SHOTS = {};
const still = (name, hash, o = {}) => { SHOTS[name] = async () => { const p = await phone(o); await p.go(hash, o.sel); if (o.then) await o.then(p); await snap(p, name, o.wait); await p.context().close(); }; };

still('home', '#/', {sel: '.menu', wait: 1800});
still('home-dark', '#/', {sel: '.menu', wait: 1800, dark: true});
still('pick-game', '#/play', {wait: 1600});
still('tables', '#/quick/carrom', {wait: 1800});
still('tables-kat', '#/quick/kat', {wait: 1800});
still('bracket', '#/t/CUP247', {wait: 1600});
still('history', '#/history', {sel: '.gitem', wait: 1000});
still('friends', '#/friends', {wait: 1400});
still('shop', '#/store', {wait: 1400});
still('rewards', '#/activities', {wait: 1400});
still('season', '#/ranked', {wait: 1400});
still('invite', '#/invite', {wait: 1400});
still('tournaments', '#/tournaments', {wait: 1400});
still('standings', '#/season', {wait: 1400});
still('leaderboard', '#/leaderboard/double_six', {wait: 1600});
still('sign-up', '#/t/OPEN24', {wait: 1400, seed: d => {
  const t = {...d.tours[0], id: id(3800), code: 'OPEN24', name: 'Office Cup', status: 'registration', rounds: null, max_players: 16, started_at: null}; d.tours = [t]; d.tmatches = [];
  d.tplayers = d.users.slice(0, 7).map(u => ({tournament_id: t.id, user_id: u.id, name: u.name, out_round: null, joined_at: iso(day)}));
}});
still('profile', '#/profile', {wait: 1400});

// ---------- live games: Ali's phone is the photo, friends play from other tabs ----------
// friends: the others in the room. ui: they have the game open too (Carrom works its shots out on the phone).
async function room(game, rules, friends, {ui = false, start = true, dark, name, as} = {}) {
  const p = await phone({dark, as}), ctx = p.context(), F = {};
  await p.go('#/', '.menu');
  const code = await p.rpc('room_create', {p_game: game, p_name: name || ROOM[game], p_rules: rules});
  const rid = await p.evaluate(c => JSON.parse(localStorage.mockdb).rooms.find(r => r.code === c).id, code);
  for (const n of friends) {
    const u = users.find(u => u.name === n), f = await ctx.newPage(); F[n] = f;
    await f.addInitScript(u => { sessionStorage.mockuser = u; }, me(u));
    f.rpc = (fn, a) => f.evaluate(RPC, [fn, a]);
    await f.goto(BASE); await f.waitForSelector('.menu'); await f.rpc('room_join', {p_code: code});
    if (ui) { await f.goto(BASE + '#/room/' + code); await f.waitForTimeout(400); }
  }
  await p.bringToFront(); await p.goto(BASE + '#/room/' + code); await p.waitForSelector('.codebig, .plist');
  if (start) {
    await p.waitForTimeout(500); await p.rpc('room_start', {p_room: rid});
    for (const n of friends) if (!ui) await F[n].rpc('room_loaded', {p_room: rid});
    if (ui) for (const n of friends) { await F[n].bringToFront(); await F[n].waitForSelector({carrom: '.cmboard'}[game], {timeout: 20000}); await F[n].waitForTimeout(500); }
    await p.bringToFront();
    if (ui) {   // two tabs can write the mock database at the same moment and lose one phone's "loaded", so say it again
      await p.waitForSelector('.cmboard', {timeout: 20000}); await p.waitForTimeout(500);
      await p.rpc('room_loaded', {p_room: rid}); for (const n of friends) await F[n].rpc('room_loaded', {p_room: rid});
    }
    await p.waitForFunction(id => !JSON.parse(localStorage.mockdb).rooms.find(r => r.id === id).load_until, rid, {timeout: 25000});
    await p.waitForTimeout(1500);
  }
  return {p, F, rid, code, close: () => ctx.close()};
}
const say = (f, rid, body, kind = 'text') => f.rpc('room_say', {p_room: rid, p_kind: kind, p_body: body});

const snakesTo = async (r, seq) => {   // seq: [who, die] in turn order
  for (const [n, d] of seq) { const q = n === 'Ali' ? r.p : r.F[n]; await q.evaluate(d => { window.__snk = [d]; }, d); await q.rpc('snakes_roll', {p_room: r.rid}); await r.p.waitForTimeout(1000 + 210 * d + 1500); }
};
SHOTS.snakes = async () => {
  const r = await room('snakes', {six: true, exact: true, level: 'hard', timer: 0}, ['Sara', 'Omar']);
  await snakesTo(r, [['Ali', 2], ['Sara', 6], ['Sara', 2], ['Omar', 5], ['Ali', 6], ['Ali', 3], ['Sara', 5], ['Omar', 4]]);
  await snap(r.p, 'snakes', 1200); await r.close();
};
SHOTS['snakes-ladder'] = async () => {
  const r = await room('snakes', {six: true, exact: true, level: 'medium', timer: 0}, ['Sara', 'Hina'], {dark: true});
  await snakesTo(r, [['Ali', 5], ['Sara', 6], ['Sara', 2], ['Hina', 4]]);
  await r.p.evaluate(() => { window.__snk = [3]; }); await r.p.rpc('snakes_roll', {p_room: r.rid});
  await snap(r.p, 'snakes-ladder', 2350); await r.close();
};
const rollDice = async (r, n, dice, wait = 2600) => { const q = n === 'Ali' ? r.p : r.F[n]; await q.evaluate(d => { window.__force = d; }, dice); await q.rpc('dice_roll', {p_room: r.rid}); await r.p.waitForTimeout(wait); };
SHOTS['double-six-hit'] = async () => {
  const r = await room('double_six', {dice: 2, results: 3, cancel: true, timer: 0, reroll: 3}, ['Bilal']);
  await rollDice(r, 'Ali', [5, 4]);
  await r.p.evaluate(() => { window.__force = [6, 6]; }); await r.p.rpc('dice_roll', {p_room: r.rid});
  await snap(r.p, 'double-six-hit', 3300); await r.close();
};
SHOTS.kat = async () => {
  const r = await room('kat', {v: 9, dbl: 1, fly: false, take: 'protect', quiet: 0, timer: 30}, ['Hina']);
  // Eight pieces placed, no three in a row yet, and it's Ali's move.
  const line = [0, 4, 9, 11, 18, 1, 22, 13];
  for (let k = 0; k < 8; k++) {
    const [turn, t] = await r.p.evaluate(([id, want]) => {
      const d = JSON.parse(localStorage.mockdb), x = d.rooms.find(r => r.id === id), K = GAMES.kat, last = d.events.filter(e => e.room_id === id && e.kind === 'roll').pop();
      const free = K.engine.moves(K.clean(x.rules), K.posOf({room: x, last: last || null})).filter(m => !m.x.length).map(m => m.t);
      return [d.players.find(q => q.room_id === id && q.seat === x.turn_seat).name, free.includes(want) ? want : free[free.length >> 1]];
    }, [r.rid, line[k]]);
    await (turn === 'Ali' ? r.p : r.F.Hina).rpc('kat_move', {p_room: r.rid, p_move: {t}}); await r.p.waitForTimeout(500);
  }
  await snap(r.p, 'kat', 3500); await r.close();
};
SHOTS.carrom = async () => {
  const r = await room('carrom', {players: 2, to: 0, timer: 0}, ['Sara'], {ui: true}), {p} = r;
  await p.bringToFront(); await snap(p, 'carrom-break', 2500);
  let who = p;
  for (let k = 0; k < 5; k++) {
    await who.bringToFront(); await who.waitForTimeout(500);
    if (!await who.evaluate(() => GAMES.carrom._test.can())) { who = who === p ? r.F.Sara : p; continue; }
    const s = await who.evaluate(() => GAMES.carrom._test.best());
    await who.evaluate(s => s ? GAMES.carrom._test.shootRaw(s) : GAMES.carrom._test.shoot(.42, -88, .95), s); await who.waitForTimeout(4300);
  }
  await p.bringToFront();
  for (let k = 0; k < 6 && !await p.evaluate(() => GAMES.carrom._test.can()); k++) { const S = r.F.Sara; await S.bringToFront(); await S.waitForTimeout(400); await S.evaluate(() => GAMES.carrom._test.shoot(.1, -60, .2)); await S.waitForTimeout(3500); await p.bringToFront(); await p.waitForTimeout(2500); }
  const s = await p.evaluate(() => GAMES.carrom._test.best());
  await p.evaluate(s => { const T = GAMES.carrom._test, S = GAMES.carrom.sim; if (!s) return T.aim(.42, -84, .7); const [lx] = S.unrot(s.x, s.y, T.side()); T.aim((lx - 200) / 600, Math.atan2(s.vy, s.vx) * 180 / Math.PI, .72); }, s);
  await snap(p, 'carrom', 250); await r.close();
};
SHOTS.teams = async () => {
  const r = await room('carrom', {players: 4, to: 0, timer: 20}, ['Bilal', 'Sara', 'Hina'], {start: false, name: 'Doubles night'});
  await r.p.waitForSelector('.teams'); await r.p.waitForTimeout(900); await r.p.evaluate(() => { const y = document.querySelector('.teams').getBoundingClientRect().top - 330; (document.scrollingElement).scrollBy(0, y); document.querySelectorAll('#app, main, .page').forEach(e => e.scrollBy(0, y)); });
  await snap(r.p, 'teams', 600); await r.close();
};
SHOTS.lobby = async () => {
  const r = await room('snakes', {six: true, exact: true, level: 'medium', timer: 15}, ['Sara', 'Omar', 'Zara'], {start: false});
  await snap(r.p, 'lobby', 1200); await r.close();
};
SHOTS.chat = async () => {
  const r = await room('snakes', {six: true, exact: true, level: 'medium', timer: 0}, ['Sara', 'Omar']);
  await snakesTo(r, [['Ali', 2], ['Sara', 6]]);
  await say(r.F.Sara, r.rid, 'A six! Rolling again 😎'); await say(r.F.Omar, r.rid, 'Save some ladders for me'); await say(r.F.Sara, r.rid, '🔥', 'emote');
  await r.p.waitForTimeout(500); await r.p.click('#rsl [data-a=chat]'); await r.p.waitForSelector('#chati');
  await say(r.p, r.rid, 'Loser makes the chai ☕'); await say(r.F.Omar, r.rid, 'Deal!');
  await snap(r.p, 'chat', 1500); await r.close();
};
SHOTS.results = async () => {
  const r = await room('double_six', {dice: 2, results: 1, cancel: true, timer: 0}, ['Bilal', 'Zara']);
  await rollDice(r, 'Ali', [6, 6], 2200); await rollDice(r, 'Ali', [6, 3]); await rollDice(r, 'Bilal', [5, 4]); await rollDice(r, 'Zara', [6, 5]);
  await r.p.getByText('Rewards', {exact: true}).waitFor({timeout: 20000}); await snap(r.p, 'results', 6500); await r.close();
};
SHOTS.champion = async () => {
  const p = await phone({seed: d => {
    const [A, S] = d.users, t = {...d.tours[0], id: id(3900), code: 'WINNER', name: 'Eid Family Cup', rounds: 1, status: 'finished', entry_fee: 100, finished_at: iso(6e4), champion_id: A.id, champion_name: A.name};
    d.tours = [t]; d.tmatches = [{...d.tmatches[0], id: id(3901), tournament_id: t.id, round: 1, slot: 0, p1_id: A.id, p1_name: A.name, p2_id: S.id, p2_name: S.name, p1_score: 12, p2_score: 9, winner_id: A.id, winner_name: A.name}];
    d.tplayers = [A, S].map(u => ({tournament_id: t.id, user_id: u.id, name: u.name, out_round: u === S ? 1 : null, joined_at: iso(day)}));
    d.prog[A.id].stash = [{id: 9001, at: iso(0), source: 'champion:WINNER', coins: 0, gems: 25, item: null, qty: 0, claimed_at: null}, {id: 9002, at: iso(0), source: 'prize:WINNER', coins: 1400, gems: 0, item: null, qty: 0, claimed_at: null}];
  }});
  await p.go('#/t/WINNER', '.pwin .cmcup'); await snap(p, 'champion', 2800); await p.context().close();
};

SHOTS['snake-bite'] = async () => {
  const r = await room('snakes', {six: true, exact: true, level: 'hard', timer: 0}, ['Sara']);
  await snakesTo(r, [['Ali', 6], ['Ali', 4], ['Sara', 2]]);
  await r.p.evaluate(() => { window.__snk = [6]; }); await r.p.rpc('snakes_roll', {p_room: r.rid}); await r.p.waitForTimeout(3300);
  await r.p.evaluate(() => { window.__snk = [1]; }); await r.p.rpc('snakes_roll', {p_room: r.rid});
  await snap(r.p, 'snake-bite', 1900); await r.close();
};
SHOTS.chase = async () => {
  const r = await room('double_six', {dice: 2, results: 3, cancel: true, timer: 0}, ['Bilal'], {as: ME});
  const b = r.F.Bilal; await b.goto(BASE + '#/room/' + r.code); await r.p.bringToFront(); await r.p.waitForTimeout(500);
  for (const d of [[5, 3], [6, 4], [4, 3]]) await rollDice(r, 'Ali', d, 3000);
  await b.bringToFront(); await b.waitForTimeout(3500); await rollDice(r, 'Bilal', [6, 5], 200); await snap(b, 'chase', 4200); await r.close();
};
browser = await chromium.launch({args: ['--no-sandbox', '--disable-renderer-backgrounding', '--disable-background-timer-throttling', '--disable-backgrounding-occluded-windows']});
const todo = Object.entries(SHOTS).filter(([n]) => !only.length || only.includes(n));
await Promise.all(Array.from({length: +(process.env.JOBS || 3)}, async () => {
  for (let x; (x = todo.shift());) try { await x[1](); } catch (e) { bad.push(`${x[0]}: ${e.message.split('\n')[0]}`); }
}));
await browser.close();
console.log('photos:', done.join(', ')); if (bad.length) { console.log('problems:\n ' + [...new Set(bad)].join('\n ')); process.exitCode = 1; }
