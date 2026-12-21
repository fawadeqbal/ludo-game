// Who won, tied or lost (js/outcome.js): node tests/outcome.mjs
import fs from 'node:fs';
import vm from 'node:vm';

const win = vm.createContext({});
vm.runInContext('var window = globalThis;', win);
vm.runInContext(fs.readFileSync(new URL('../js/outcome.js', import.meta.url), 'utf8'), win);
const {of} = win.OUTCOME;
let fails = 0;
const check = (c, m) => { console.log((c ? 'ok   ' : 'FAIL ') + m); if (!c) fails++; };
const p = (id, seat, score, rk, forfeit) => ({user_id: id, name: id.toUpperCase(), seat, score, rk, forfeit: !!forfeit});
const ids = ps => ps.map(x => x.user_id).join('');

// Doubles: a and c (seats 0 and 2) are partners.
const dbl = [p('a', 0, 12, 1), p('c', 2, 12, 1), p('b', 1, 5, 3), p('d', 3, 5, 3)];
check(of('carrom', dbl, 'a').result === 'win' && !of('carrom', dbl, 'a').tie, 'doubles: the winning team wins, it is not a tie');
check(of('carrom', dbl, 'c').result === 'win', 'doubles: so does the partner');
check(of('carrom', dbl, 'd').result === 'lose' && of('carrom', dbl, 'd').mine.rk === 2, 'doubles: the other team lost, in 2nd place');
check(of('carrom', dbl, 'zz').result === 'watch' && ids(of('carrom', dbl, 'zz').winners) === 'ac', 'doubles: a watcher sees both winners');
const level = dbl.map(x => ({...x, score: 7, rk: 1}));
check(of('carrom', level, 'a').result === 'tie', 'doubles: two level teams tie');
const gaps = [p('a', 0, 12, 1), p('d', 5, 12, 1), p('b', 2, 3, 3), p('c', 6, 3, 3)];
check(ids(of('carrom', gaps, 'a').winners) === 'ad', 'doubles: seats with gaps still pair up in seat order');
const oneLeft = [p('a', 0, 12, 1), p('b', 1, 5, 2), p('d', 3, 5, 2), p('c', 2, 12, 4, true)];
check(of('carrom', oneLeft, 'a').result === 'win' && of('carrom', oneLeft, 'c').result === 'left', 'doubles: a player whose partner left still wins');
const teamLeft = [p('b', 1, 2, 1), p('d', 3, 2, 1), p('a', 0, 9, 3, true), p('c', 2, 9, 3, true)];
check(of('carrom', teamLeft, 'b').result === 'win', 'doubles: when a whole team leaves, the other wins');
check(of('carrom', dbl.slice(0, 3), 'a').result === 'win', 'doubles: still a win when one loser is missing from the list');

// Everyone for themselves.
const duel = [p('a', 0, 9, 1), p('b', 1, 4, 2)];
check(of('carrom', duel, 'a').result === 'win' && of('carrom', duel, 'b').result === 'lose', 'singles');
const three = [p('a', 0, 9, 1), p('b', 1, 9, 1), p('c', 2, 4, 3)];
check(of('double_six', three, 'a').result === 'tie' && of('double_six', three, 'c').mine.rk === 3, 'double six: a shared top score is a tie');
const four = [p('a', 0, 9, 1), p('b', 1, 8, 2), p('c', 2, 4, 3), p('d', 3, 1, 4)];
check(of('snakes', four, 'c').result === 'lose' && !of('snakes', four, 'c').teams, 'snakes with 4 has no teams');
if (fails) { console.log(fails + ' failed'); process.exit(1); }
console.log('all good');
