// Play against the computer: the same games and screens as online rooms, run on this phone.
// The rules here follow the server's (supabase/migrations 0009 and 0012), so practice feels like the real thing.
// Computer games don't pay coins or count on the leaderboard: there's nobody to check the dice.
{
const BOTS = [
  {id: '00000000-0000-4000-8000-00000000c001', name: 'Robo Raja'},
  {id: '00000000-0000-4000-8000-00000000c002', name: 'Chip'},
  {id: '00000000-0000-4000-8000-00000000c003', name: 'Bolt'},
  {id: '00000000-0000-4000-8000-00000000c004', name: 'Dice Bot'},
  {id: '00000000-0000-4000-8000-00000000c005', name: 'Lucky Lal'}
];
const die = () => 1 + Math.floor(Math.random() * 6);
const sleep = ms => new Promise(r => setTimeout(r, ms));
const clone = o => JSON.parse(JSON.stringify(o));
const isBot = id => BOTS.some(b => b.id === id);

let G = null;   // the game being played: {room, players, last, seq, alive, rolling, busy, ...}

function ctx() {
  const room = G.room, players = G.players;
  const cur = players.find(p => p.seat === room.turn_seat), hot = !!G.hotseat;
  const me = hot && cur ? cur.user_id : G.me.id, mine = players.find(p => p.user_id === me);
  return {room, players, me, hotseat: hot, last: G.last, isHost: false, mine, cur, rolling: G.rolling,
    myTurn: room.status === 'playing' && !!cur && cur.user_id === me && !G.rolling && !G.busy, back: G.back || '#/cpu',
    watch: false, cheers: [], onRoll: () => myRoll(), onSkip: () => {}, onCheer: () => {}, deadline: null, onTimeout: null,
    onShot: shot => myShot(shot), onMove: mv => myMove(mv), onDraw: null, onResign: room.game === 'kat' ? () => resign() : null};
}

function event(kind, seat, data, uid) {
  return {id: ++G.seq, user_id: uid || null, seat, round: G.room.round, kind, data};
}

// Double six: one roll, a chase against the highest score so far, and a super over on a tie at the top.
// Only the last player stops the moment they pass the top score (0057); anyone before them keeps rolling.
function diceRoll(p) {
  const r = G.room, target = r.rules.results, so = r.state.so || 0;
  const dice = Array.from({length: r.rules.dice}, die), chain = [...(r.state.chain || []), dice], six = dice.every(v => v === 6);
  const results = (p.state.results || []).slice();
  const prior = G.players.filter(q => q.seat < p.seat && (!so || r.state.tied.includes(q.seat)));
  const chase = prior.length ? Math.max(...prior.map(q => q.score)) : null, last = !G.players.some(q => q.seat > p.seat);
  let outcome, value = null, passed = false, end = false;
  if (six && chain.length >= 3) { outcome = 'cancel'; value = 0; } else if (six) outcome = 'again';
  else { outcome = 'result'; value = chain.flat().reduce((a, b) => a + b, 0); }
  if (outcome === 'again') r.state = {...r.state, chain};
  else {
    const {chain: _c, ...rest} = r.state;
    results.push({rolls: chain, value, cancelled: outcome === 'cancel', ...(so ? {so} : {})});
    p.state = {results}; p.score += value; r.state = rest;
    passed = chase != null && p.score > chase;
    end = so > 0 || (passed && last) || results.filter(x => !x.so).length >= target && !so;
  }
  const left = so ? (end ? 0 : 1) : Math.max(target - results.filter(x => !x.so).length, 0);
  const ev = event('roll', p.seat, {dice, outcome, value, chain, done: results.length, target, name: p.name, auto: false, chase, score: p.score, passed, last, left, so}, p.user_id);
  if (end) advanceDice();
  return ev;
}
function advanceDice() {
  const r = G.room, so = r.state.so || 0, tied = r.state.tied || [];
  const nx = G.players.filter(p => p.seat > r.turn_seat && (!so || tied.includes(p.seat))).map(p => p.seat).sort((a, b) => a - b)[0];
  const top = Math.max(...G.players.map(p => p.score)), tp = G.players.filter(p => p.score === top).sort((a, b) => a.seat - b.seat);
  if (nx != null) { r.turn_seat = nx; r.state = so ? {so, tied} : {}; return; }
  if (tp.length >= 2) {
    r.turn_seat = tp[0].seat; r.state = {so: so + 1, tied: tp.map(p => p.seat)};
    G.notes.push(`${so ? 'Tied again' : 'A tie'} on ${top}! Super over: ${tp.map(p => p.name).join(' and ')} roll once more`);
    return;
  }
  r.status = 'finished'; r.turn_seat = null; r.state = {};
}

// Snakes and ladders: one die, ladders up, snakes down, a 6 rolls again (three in a row ends the turn).
function snakesRoll(p) {
  const r = G.room, d = die(), from = p.state.pos || 0, JUMPS = window.GAMES.snakes.jumps(window.GAMES.snakes.levelOf(r.rules));
  let land = from + d, over = false;
  if (land > 100) { if (r.rules.exact !== false) { land = from; over = true; } else land = 100; }
  const to = JUMPS[land] ?? land, via = JUMPS[land] == null ? null : (JUMPS[land] > land ? 'ladder' : 'snake');
  const sixes = d === 6 ? (r.state.sixes || 0) + 1 : 0, won = to === 100, again = !won && r.rules.six !== false && d === 6 && sixes < 3;
  p.state = {pos: to, results: [...(p.state.results || []), {d, from, land, to, via, over, auto: false}]}; p.score = to;
  // Reaching 100 gives the next place; with 3 or more players the rest race on until one is left (0058).
  const racing = () => G.players.filter(q => q.state.place == null);
  let place = null, end = false;
  if (won) { place = 1 + G.players.filter(q => q.state.place != null).length; p.state.place = place; end = racing().length <= 1; }
  const ev = event('roll', p.seat, {dice: [d], from, land, to, via, over, again, won, sixes, auto: false, name: p.name, ...(won ? {place, end} : {})}, p.user_id);
  if (end) {
    racing().sort((a, b) => b.score - a.score || a.seat - b.seat).forEach((q, k) => { q.state.place = place + 1 + k; });
    r.status = 'finished'; r.turn_seat = null; r.state = {};
  } else if (again) r.state = {sixes};
  else { const ss = racing().map(x => x.seat).sort((a, b) => a - b); r.turn_seat = ss.find(x => x > r.turn_seat) ?? ss[0]; r.state = {}; }
  return ev;
}

// Carrom: the same rules as public.carrom_shot (0054), in js/games/carrom.js.
function carromShot(p, shot) {
  return window.GAMES.carrom.local.shot(G.room, G.players, p, shot, data => event('roll', p.seat, data, p.user_id));
}

// Kat: the same rules engine as the server (js/games/kat.js and 0054). Light (seat 0) moves first.
function katMove(p, mv) {
  const K = window.GAMES.kat, E = K.engine, r = K.clean(G.room.rules), room = G.room;
  const pos = K.posOf({room, last: G.last});
  const fly = pos.h[pos.t - 1] === 0 && E.flying(r, pos.b, pos.h, pos.t);
  const o = E.play(r, pos, mv, G.hist);
  if (o.key) G.hist[o.key] = (G.hist[o.key] || 0) + 1;
  const x = o.x, f = mv.f == null ? -1 : mv.f;
  p.state = {...p.state, results: [...(p.state.results || []), {f, t: mv.t, x, m: o.m, fly, auto: false}]};
  const ev = event('roll', p.seat, {...o.p, w: pos.w, mv: {f, t: mv.t, x}, m: o.m, end: o.end, win: o.win, k: o.key, fly, name: p.name, auto: false, score: p.score}, p.user_id);
  if (o.end) katEnd(o.win);
  else room.turn_seat = o.p.t === 1 ? pos.w : G.players.find(q => q.seat !== pos.w).seat;
  return ev;
}
function katEnd(win) {
  const room = G.room, wSeat = room.state.w ?? 0;
  G.players.forEach(q => { const c = q.seat === wSeat ? 1 : 2; q.score = !win ? 1 : c === win ? 2 : 0; });
  room.status = 'finished'; room.turn_seat = null; room.state = {};
}
async function myMove(mv) {
  if (!G || G.busy) return;
  const c = ctx(); if (!c.cur || isBot(c.cur.user_id)) return;
  try { await play(c.cur, mv); } catch (e) { G.busy = false; GN.toast(e.message || 'That move is not allowed', 'err'); G.game.stopTumble(); G.game.update(ctx()); }
}
async function resign() {
  if (!G || G.busy || G.room.status !== 'playing') return;
  const c = ctx(), K = window.GAMES.kat, pos = K.posOf({room: G.room, last: G.last});
  const me = G.hotseat ? c.cur : G.players.find(p => p.user_id === G.me.id);
  const lose = me.seat === pos.w ? 1 : 2;
  const ev = event('roll', me.seat, {...pos, end: 'resign', win: 3 - lose, mv: null, name: me.name, auto: false}, me.user_id);
  katEnd(3 - lose);
  G.last = ev; G.busy = true;
  await G.game.animate(ev, ctx());
  if (!G || !G.alive) return;
  G.busy = false; finish();
}
// The computer's Kat move: a short look-ahead, deeper on harder levels.
async function botMove(mine) {
  const K = window.GAMES.kat, r = K.clean(G.room.rules), pos = K.posOf({room: G.room, last: G.last});
  G.game.startTumble();
  await sleep(250);
  if (G !== mine || !G.alive) return;
  const mv = K.engine.bestMove(r, pos, G.hist, G.level || 2);
  G.game.stopTumble();
  if (!mv) return;
  play(ctx().cur, mv);
}

async function myShot(shot) {
  if (!G || G.busy) return;
  const c = ctx(); if (!c.cur || c.cur.user_id !== G.me.id) return;
  play(c.cur, shot);
}

async function play(p, shot) {
  const before = ctx();
  const snap = {...before, room: clone(before.room), players: clone(before.players)};
  const ev = G.room.game === 'kat' ? katMove(p, shot) : G.room.game === 'carrom' ? carromShot(p, shot) : G.room.game === 'snakes' ? snakesRoll(p) : diceRoll(p);
  G.last = ev; G.busy = true;
  await G.game.animate(ev, snap);
  if (!G || !G.alive) return;
  G.busy = false;
  while (G.notes.length) { GN.toast(G.notes.shift()); GN.beep('six'); GN.buzz([80, 40, 80]); }
  if (G.room.status === 'finished') return finish();
  G.game.update(ctx());
  next();
}

async function myRoll() {
  if (!G || G.rolling || G.busy) return;
  const c = ctx(); if (!c.myTurn) return;
  G.rolling = true; G.game.startTumble(); GN.beep('roll'); GN.buzz(30);
  await sleep(450);
  if (!G || !G.alive) return;
  G.rolling = false;
  play(c.cur);
}

// The computer takes its turn after a short think, so it feels like a person rolling.
function next() {
  const c = ctx();
  if (!c.cur || !isBot(c.cur.user_id)) return;
  const mine = G;
  setTimeout(async () => {
    if (G !== mine || !G.alive || G.busy) return;
    if (G.room.game === 'kat') return botMove(mine);
    if (G.room.game === 'carrom') return botShot(mine);
    G.game.startTumble(); GN.beep('roll');
    await sleep(650);
    if (G !== mine || !G.alive) return;
    play(ctx().cur);
  }, 700 + Math.random() * 700);
}

// The computer lines up a shot, shows its aim for a moment, then flicks.
async function botShot(mine) {
  const S = window.GAMES.carrom.sim, p = ctx().cur;
  const shot = await window.GAMES.carrom.local.botShot(G.room, G.players, p, .55 + Math.random() * .3);
  if (G !== mine || !G.alive) return;
  const sp = Math.sqrt(shot.vx * shot.vx + shot.vy * shot.vy) || 1;
  G.game.peerAim({seat: p.seat, x: shot.x, y: shot.y, dx: 0, dy: 0, p: 0});
  await sleep(500);
  if (G !== mine || !G.alive) return;
  G.game.peerAim({seat: p.seat, x: shot.x, y: shot.y, dx: shot.vx / sp, dy: shot.vy / sp, p: sp / S.VMAX});
  await sleep(700);
  if (G !== mine || !G.alive) return;
  play(ctx().cur, shot);
}

function finish() {
  const room = G.room, players = G.players, me = G.me.id, done = G.onFinish, hotseat = G.hotseat;
  window.CPU.lastData = G.last && G.last.data;
  G.alive = false; G.game.unmount(); G = null;
  const pl = p => p.state && p.state.place != null ? p.state.place : 999;   // Snakes: the place each player finished in
  const ranked = [...players].sort((a, b) => pl(a) - pl(b) || b.score - a.score), winners = ranked.filter(p => pl(p) === pl(ranked[0]) && p.score === ranked[0].score);
  const won = winners.some(w => w.user_id === me);   // with a friend on one phone, "me" is the first player
  done && done({won, players: ranked, room, hotseat});
}

window.CPU = {
  bots: BOTS,
  isBot,
  // opts: {game (a GAMES entry), rules, me: {id, name}, bots (how many), el, onFinish}
  // Kat: opts.level 1, 2 or 3 plays one computer player; opts.friend plays a friend on the same phone.
  // opts.friends: names of the other players on this phone (any game). No computer players then; the phone is passed round.
  start(opts) {
    CPU.stop();
    const kat = opts.game.id === 'kat';
    const n = kat ? 1 : opts.game.cpuBots ? opts.game.cpuBots(opts.rules) : Math.max(1, Math.min(3, opts.bots || 1));
    const picks = [...BOTS].sort(() => Math.random() - .5).slice(0, n);
    const friends = opts.friends && opts.friends.length ? opts.friends : kat && opts.friend ? [opts.friendName || 'Player 2'] : null;
    const people = [{user_id: opts.me.id, name: opts.me.name}, ...(friends ? friends.map((nm, i) => ({user_id: '00000000-0000-4000-8000-0000000f000' + (i + 2), name: nm}))
      : picks.map(b => ({user_id: b.id, name: b.name})))];
    G = {alive: true, seq: 0, last: null, rolling: false, busy: false, notes: [], me: opts.me, game: opts.game, onFinish: opts.onFinish,
      room: {id: 'cpu', code: 'CPU', name: friends ? 'One phone' : 'Vs computer', game: opts.game.id, rules: {...opts.rules, timer: 0}, status: 'playing', turn_seat: 0,
        state: kat ? {w: 0} : {}, round: 1, match_id: null, host_id: opts.me.id},
      players: people.map((p, i) => ({...p, seat: i, score: 0, state: {}})), hist: {}, level: opts.level || 2, hotseat: !!friends, back: opts.back || null};
    if (opts.game.local) G.room.state = opts.game.local.init(G.players, G.room.rules);
    opts.el.innerHTML = '<div id="gv"></div>';
    const gv = opts.el.querySelector('#gv');
    if (opts.dice) gv.dataset.dice = opts.dice;
    G.game.mount(gv, ctx());
    next();
  },
  stop() { if (!G) return; G.alive = false; try { G.game.unmount(); } catch (e) {} G = null; },
  active: () => !!G
};
}
