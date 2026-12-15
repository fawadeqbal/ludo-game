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
const JUMPS = {17: 7, 49: 11, 56: 33, 62: 19, 64: 42, 87: 24, 95: 72, 99: 54, 2: 23, 8: 34, 20: 77, 32: 68, 41: 79, 74: 88, 82: 98};
const die = () => 1 + Math.floor(Math.random() * 6);
const sleep = ms => new Promise(r => setTimeout(r, ms));
const clone = o => JSON.parse(JSON.stringify(o));
const isBot = id => BOTS.some(b => b.id === id);

let G = null;   // the game being played: {room, players, last, seq, alive, rolling, busy, ...}

function ctx() {
  const room = G.room, players = G.players, me = G.me.id;
  const cur = players.find(p => p.seat === room.turn_seat), mine = players.find(p => p.user_id === me);
  return {room, players, me, last: G.last, isHost: false, mine, cur, rolling: G.rolling,
    myTurn: room.status === 'playing' && !!cur && cur.user_id === me && !G.rolling && !G.busy, back: '#/cpu',
    watch: false, cheers: [], onRoll: () => myRoll(), onSkip: () => {}, onCheer: () => {}, deadline: null, onTimeout: null,
    onShot: shot => myShot(shot)};
}

function event(kind, seat, data, uid) {
  return {id: ++G.seq, user_id: uid || null, seat, round: G.room.round, kind, data};
}

// Double six: one roll, a chase against the highest score so far, and a super over on a tie at the top.
function diceRoll(p) {
  const r = G.room, target = r.rules.results, so = r.state.so || 0;
  const dice = Array.from({length: r.rules.dice}, die), chain = [...(r.state.chain || []), dice], six = dice.every(v => v === 6);
  const results = (p.state.results || []).slice();
  const prior = G.players.filter(q => q.seat < p.seat && (!so || r.state.tied.includes(q.seat)));
  const chase = prior.length ? Math.max(...prior.map(q => q.score)) : null;
  let outcome, value = null, passed = false, end = false;
  if (six && chain.length >= 3) { outcome = 'cancel'; value = 0; } else if (six) outcome = 'again';
  else { outcome = 'result'; value = chain.flat().reduce((a, b) => a + b, 0); }
  if (outcome === 'again') r.state = {...r.state, chain};
  else {
    const {chain: _c, ...rest} = r.state;
    results.push({rolls: chain, value, cancelled: outcome === 'cancel', ...(so ? {so} : {})});
    p.state = {results}; p.score += value; r.state = rest;
    passed = chase != null && p.score > chase;
    end = so > 0 || passed || results.filter(x => !x.so).length >= target && !so;
  }
  const left = so ? (end ? 0 : 1) : Math.max(target - results.filter(x => !x.so).length, 0);
  const ev = event('roll', p.seat, {dice, outcome, value, chain, done: results.length, target, name: p.name, auto: false, chase, score: p.score, passed, left, so}, p.user_id);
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
  const r = G.room, d = die(), from = p.state.pos || 0;
  let land = from + d, over = false;
  if (land > 100) { if (r.rules.exact !== false) { land = from; over = true; } else land = 100; }
  const to = JUMPS[land] ?? land, via = JUMPS[land] == null ? null : (JUMPS[land] > land ? 'ladder' : 'snake');
  const sixes = d === 6 ? (r.state.sixes || 0) + 1 : 0, won = to === 100, again = !won && r.rules.six !== false && d === 6 && sixes < 3;
  p.state = {pos: to, results: [...(p.state.results || []), {d, from, land, to, via, over, auto: false}]}; p.score = to;
  const ev = event('roll', p.seat, {dice: [d], from, land, to, via, over, again, won, sixes, auto: false, name: p.name}, p.user_id);
  if (won) { r.status = 'finished'; r.turn_seat = null; r.state = {}; }
  else if (again) r.state = {sixes};
  else { const ss = G.players.map(x => x.seat).sort((a, b) => a - b); r.turn_seat = ss.find(x => x > r.turn_seat) ?? ss[0]; r.state = {}; }
  return ev;
}

// Carrom: the same rules as public.carrom_shot (0028). The shot itself is worked out by js/games/carrom.js.
function carromShot(p, shot) {
  const S = window.GAMES.carrom.sim, r = G.room, before = (G.last && G.last.data && G.last.data.board) || S.RACK;
  const o = S.outcome(S.simulate(before, shot, false)), n = r.rules.turns || 8;
  p.score = Math.max(0, p.score + o.pts);
  const results = [...(p.state.results || []), {c: o.foul ? '' : o.potted.map(S.colorOf).join(''), f: o.foul, pts: o.pts}];
  let turns = p.state.turns || 0;
  if (!o.again && !o.clear) turns++;
  p.state = {...p.state, results, turns};
  const ev = event('roll', p.seat, {shot: {x: shot.x, y: shot.y, vx: shot.vx, vy: shot.vy}, before, board: o.board, potted: o.potted, foul: o.foul, pts: o.pts,
    again: o.again, clear: o.clear, score: p.score, turns, name: p.name}, p.user_id);
  if (o.clear || (!o.again && G.players.every(q => (q.state.turns || 0) >= n))) { r.status = 'finished'; r.turn_seat = null; r.state = {}; }
  else if (o.again) r.state = {again: (r.state.again || 0) + 1};
  else { const ss = G.players.map(x => x.seat).sort((a, b) => a - b); r.turn_seat = ss.find(x => x > r.turn_seat) ?? ss[0]; r.state = {}; }
  return ev;
}

async function myShot(shot) {
  if (!G || G.busy) return;
  const c = ctx(); if (!c.cur || c.cur.user_id !== G.me.id) return;
  play(c.cur, shot);
}

async function play(p, shot) {
  const before = ctx();
  const snap = {...before, room: clone(before.room), players: clone(before.players)};
  const ev = G.room.game === 'carrom' ? carromShot(p, shot) : G.room.game === 'snakes' ? snakesRoll(p) : diceRoll(p);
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
    if (G.room.game === 'carrom') return botShot(mine);
    G.game.startTumble(); GN.beep('roll');
    await sleep(650);
    if (G !== mine || !G.alive) return;
    play(ctx().cur);
  }, 700 + Math.random() * 700);
}

// The computer lines up a shot, shows its aim for a moment, then flicks.
async function botShot(mine) {
  const S = window.GAMES.carrom.sim, p = ctx().cur, board = (G.last && G.last.data && G.last.data.board) || S.RACK;
  const side = S.sideOf(G.players, p.seat), shot = await S.bestShot(board, side, .55 + Math.random() * .3);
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
  const room = G.room, players = G.players, me = G.me.id, done = G.onFinish;
  G.alive = false; G.game.unmount(); G = null;
  const ranked = [...players].sort((a, b) => b.score - a.score), top = ranked[0].score, winners = ranked.filter(p => p.score === top);
  const won = winners.some(w => w.user_id === me);
  done && done({won, players: ranked, room});
}

window.CPU = {
  bots: BOTS,
  isBot,
  // opts: {game (a GAMES entry), rules, me: {id, name}, bots (how many), el, onFinish}
  start(opts) {
    CPU.stop();
    const n = Math.max(1, Math.min(3, opts.bots || 1));
    const picks = [...BOTS].sort(() => Math.random() - .5).slice(0, n);
    const people = [{user_id: opts.me.id, name: opts.me.name}, ...picks.map(b => ({user_id: b.id, name: b.name}))];
    G = {alive: true, seq: 0, last: null, rolling: false, busy: false, notes: [], me: opts.me, game: opts.game, onFinish: opts.onFinish,
      room: {id: 'cpu', code: 'CPU', name: 'Vs computer', game: opts.game.id, rules: {...opts.rules, timer: 0}, status: 'playing', turn_seat: 0,
        state: {}, round: 1, match_id: null, host_id: opts.me.id},
      players: people.map((p, i) => ({...p, seat: i, score: 0, state: {}}))};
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
