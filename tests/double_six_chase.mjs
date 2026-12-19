// Double six chase vs the computer (js/cpu.js), with set dice: node tests/double_six_chase.mjs
// 0057 rule: only the last player stops the moment they pass the top score; anyone before them keeps rolling.
import fs from 'node:fs';
import vm from 'node:vm';

const src = fs.readFileSync(new URL('../js/cpu.js', import.meta.url), 'utf8')
  .replace('const die = () => 1 + Math.floor(Math.random() * 6);', 'const die = () => window.__die();');
let fails = 0;
const check = (c, m) => { console.log((c ? 'ok   ' : 'FAIL ') + m); if (!c) fails++; };

// Plays one game. dice: the faces in order (each die is one number). Returns {events, result}.
function game(bots, dice) {
  return new Promise(res => {
    const q = [...dice], events = [];
    let ctx0 = null;
    // The page's window is the global object, as in a browser. Timers run at once.
    const win = vm.createContext({__die: () => { if (!q.length) throw new Error('out of dice'); return q.shift(); }, GAMES: {},
      GN: {toast() {}, beep() {}, buzz() {}}, console, setTimeout: f => { Promise.resolve().then(f); return 0; }});
    vm.runInContext('var window = globalThis;', win);
    vm.runInContext(src, win);
    const g = {id: 'double_six', mount(el, c) { ctx0 = c; }, update(c) { ctx0 = c; }, animate: async ev => { events.push(ev); },
      startTumble() {}, stopTumble() {}, unmount() {}};
    const el = {set innerHTML(v) {}, querySelector: () => ({dataset: {}})};
    win.CPU.start({game: g, rules: {dice: 2, results: 3}, me: {id: 'me', name: 'Me'}, bots, el, onFinish: r => res({events, result: r})});
    // The human is seat 0: roll whenever it's their turn.
    const tick = () => { if (!win.CPU.active()) return; if (ctx0 && ctx0.myTurn) ctx0.onRoll(); setTimeout(tick, 5); };
    tick();
  });
}

// 3 players. Me: 1+2 three times = 9. Bot 1 passes 9 on its first roll (10) and keeps rolling: 10, 3, 3 = 16.
// Bot 2 chases 16: 11 then 6 = 17, passes on its 2nd roll as the last player and the game ends.
{
  const {events, result} = await game(2, [1, 2, 1, 2, 1, 2, 5, 5, 1, 2, 1, 2, 6, 5, 3, 3]);
  const rolls = s => events.filter(e => e.seat === s && e.data.outcome !== 'again');
  check(rolls(0).length === 3, '3 players: seat 0 rolls all 3');
  const b1 = rolls(1);
  check(b1.length === 3 && b1[0].data.passed && b1[0].data.last === false && b1[0].data.left === 2, '3 players: seat 1 passes on roll 1, is not last, keeps rolling');
  check(b1[2].data.score === 16, '3 players: seat 1 finishes on 16');
  const b2 = rolls(2);
  check(b2.length === 2 && b2[0].data.chase === 16 && b2[1].data.passed && b2[1].data.last === true, '3 players: seat 2 chases 16 and stops when it passes');
  check(result.room.status === 'finished' && result.players.map(p => p.seat).join() === '2,1,0' && result.players.map(p => p.score).join() === '17,16,9',
    '3 players: results rank 17, 16, 9');
}
// 2 players: unchanged. Me 9; the bot passes on its first roll and the game ends.
{
  const {events, result} = await game(1, [1, 2, 1, 2, 1, 2, 5, 5]);
  const b1 = events.filter(e => e.seat === 1);
  check(b1.length === 1 && b1[0].data.passed && b1[0].data.last === true, '2 players: chaser stops the moment they pass');
  check(result.players[0].seat === 1 && result.players[0].score === 10, '2 players: chaser wins on 10');
}
// 4 players: seat 2 falls short and uses all 3 rolls; seat 1 passed and kept rolling; seat 3 ties the top -> super over.
{
  const {events, result} = await game(3, [1, 2, 1, 2, 1, 2, 5, 5, 1, 2, 1, 2, 1, 1, 1, 1, 1, 1, 6, 5, 1, 2, 1, 1, 1, 2, 3, 4]);
  const rolls = s => events.filter(e => e.seat === s && e.data.outcome !== 'again');
  check(rolls(1).filter(e => !e.data.so).length === 3 && rolls(2).length === 3, '4 players: seat 1 (passed) and seat 2 (short) roll all 3');
  check(rolls(3).filter(e => !e.data.so).length === 3 && rolls(3)[2].data.score === 16, '4 players: seat 3 ends level on 16 after 3 rolls');
  check(result.players[0].seat === 3 && result.players[0].score === 23 && result.players[1].seat === 1, '4 players: super over between seats 1 and 3, seat 3 wins');
}
if (fails) { console.log(fails + ' failed'); process.exit(1); }
console.log('double six chase (computer): ok');
