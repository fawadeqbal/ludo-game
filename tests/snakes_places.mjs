// Snakes vs the computer (js/cpu.js) with 3 players and set dice: node tests/snakes_places.mjs
// 0058 rule: the first to 100 is 1st and the rest race on; each next to reach 100 takes the next place;
// when one player is left the game ends and they're last. With 2 players the first to 100 ends it.
import fs from 'node:fs';
import vm from 'node:vm';

const cpu = fs.readFileSync(new URL('../js/cpu.js', import.meta.url), 'utf8')
  .replace('const die = () => 1 + Math.floor(Math.random() * 6);', 'const die = () => window.__die();');
const snakes = fs.readFileSync(new URL('../js/games/snakes.js', import.meta.url), 'utf8');
let fails = 0;
const check = (c, m) => { console.log((c ? 'ok   ' : 'FAIL ') + m); if (!c) fails++; };

// start: squares to put each player on before the first roll. dice: the die faces in order.
function game(bots, start, dice) {
  return new Promise(res => {
    const q = [...dice], events = [];
    let ctx0 = null;
    const win = vm.createContext({__die: () => { if (!q.length) throw new Error('out of dice'); return q.shift(); }, GAMES: {},
      GN: {toast() {}, beep() {}, buzz() {}, ordinal: n => n + (['th', 'st', 'nd', 'rd'][n] || 'th')}, console,
      matchMedia: () => ({matches: true}), document: {}, setTimeout: f => { Promise.resolve().then(f); return 0; }});
    vm.runInContext('var window = globalThis;', win);
    vm.runInContext(snakes, win);
    vm.runInContext(cpu, win);
    const g = {...win.GAMES.snakes, mount(el, c) { ctx0 = c; }, update(c) { ctx0 = c; }, animate: async ev => { events.push(ev); },
      startTumble() {}, stopTumble() {}, unmount() {}};
    const el = {set innerHTML(v) {}, querySelector: () => ({dataset: {}})};
    win.CPU.start({game: g, rules: {exact: false, six: false, level: 'easy'}, me: {id: 'me', name: 'Me'}, bots, el, onFinish: r => res({events, result: r})});
    ctx0.players.forEach((p, i) => { p.state = {pos: start[i]}; p.score = start[i]; });
    const tick = () => { if (!win.CPU.active()) return; if (ctx0 && ctx0.myTurn) ctx0.onRoll(); setTimeout(tick, 5); };
    tick();
  });
}

// 3 players on 99, 50 and 99. Me (seat 0) reaches 100: 1st, the race goes on. Seat 1 moves 50 -> 51.
// Seat 2 reaches 100: 2nd, and that leaves one player, so the game ends with seat 1 3rd.
{
  const {events, result} = await game(2, [99, 50, 99], [1, 1, 1]);
  check(events[0].seat === 0 && events[0].data.won && events[0].data.place === 1 && events[0].data.end === false, '3 players: seat 0 is 1st and the race goes on');
  check(events[1].seat === 1 && !events[1].data.won, '3 players: seat 1 plays on');
  check(events[2].seat === 2 && events[2].data.place === 2 && events[2].data.end === true, '3 players: seat 2 is 2nd, which ends it');
  check(result.players.map(p => p.seat).join() === '0,2,1' && result.players.map(p => p.state.place).join() === '1,2,3', '3 players: ranked 1st seat 0, 2nd seat 2, 3rd seat 1');
}
// 4 players on 99, 10, 98 and 99: seat 0 is 1st, seat 3 2nd, then the turn skips them both; seat 2 is 3rd and seat 1 4th.
{
  const {events, result} = await game(3, [99, 10, 98, 99], [1, 1, 1, 1, 1, 1]);
  check(events.map(e => e.seat).join() === '0,1,2,3,1,2', `4 players: turns 0,1,2,3 then 1,2, skipping finished players (${events.map(e => e.seat).join()})`);
  check(result.players.map(p => p.seat + ':' + p.state.place).join() === '0:1,3:2,2:3,1:4', '4 players: places 1st seat 0, 2nd seat 3, 3rd seat 2, 4th seat 1');
}
// 2 players: unchanged.
{
  const {events, result} = await game(1, [99, 50], [1]);
  check(events.length === 1 && events[0].data.place === 1 && events[0].data.end === true && result.players[0].seat === 0, '2 players: first to 100 ends it');
}
if (fails) { console.log(fails + ' failed'); process.exit(1); }
console.log('snakes places (computer): ok');
