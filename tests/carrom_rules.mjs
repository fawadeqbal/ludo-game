// Carrom rules: the game (js/games/carrom-rules.js) and the server (private.carrom_rule in
// supabase/migrations/0054_carrom_rules.sql) must agree on every stroke.
//
// Plays thousands of random strokes through the JS rules, asks Postgres the same question for each one and
// compares the answers. Also checks a few hand-written situations from the rules (queen cover, dues, fouls).
//
// Needs a local Postgres with the migrations loaded (tests/sql/supabase-stub.sql, then supabase/migrations/*.sql):
//   PGHOST=/tmp PGPORT=5499 PGUSER=postgres PGDATABASE=t node tests/carrom_rules.mjs
// With SKIP_SQL=1 it only runs the hand-written checks against the JS rules.
import {createRequire} from 'node:module';
import {execFileSync} from 'node:child_process';
import {writeFileSync} from 'node:fs';
import assert from 'node:assert/strict';

const require = createRequire(import.meta.url);
const R = require('../js/games/carrom-rules.js');

// ---------- hand-written checks ----------
const seats2 = [0, 1], seats4 = [0, 1, 2, 3];
const at = (S, b, extra) => ({...S, br: 1, b: [...b].sort((x, y) => x - y), ...extra});
const all = R.RACK.map(p => p[0]);
const without = (...ids) => all.filter(i => !ids.includes(i));
const W = R.IDS.w, B = R.IDS.b;
let S0 = R.init(seats2, {});
assert.equal(S0.w, 0); assert.deepEqual(S0.sd, {0: 0, 1: 2}); assert.equal(S0.bk, 0);
const S4 = R.init(seats4, {to: 25});
assert.deepEqual(S4.tm, {0: 0, 1: 1, 2: 0, 3: 1}); assert.deepEqual(S4.sd, {0: 0, 1: 3, 2: 2, 3: 1});

// The break must touch a piece: three tries, then the turn passes.
let o = R.stroke(S0, 0, {p: [], t: false}, seats2);
assert.equal(o.nobreak, true); assert.equal(o.again, true); assert.equal(o.next, 0); assert.equal(o.s.tr, 1);
o = R.stroke({...S0, tr: 2}, 0, {p: [], t: false}, seats2);
assert.equal(o.again, false); assert.equal(o.next, 1); assert.equal(o.s.br, 1);
// Pocketing your own piece: shoot again. The other side's piece: turn ends, it stays down.
o = R.stroke(S0, 0, {p: [W[0]], t: true}, seats2);
assert.equal(o.again, true); assert.equal(o.next, 0); assert.ok(!o.s.b.includes(W[0]));
o = R.stroke(S0, 0, {p: [B[0]], t: true}, seats2);
assert.equal(o.again, false); assert.equal(o.next, 1); assert.ok(!o.s.b.includes(B[0]));
// Striker in a pocket: that stroke's own pieces come back, plus one penalty piece (or a due if none is down).
o = R.stroke(S0, 0, {p: [W[0]], t: true, sk: true}, seats2);
assert.equal(o.foul, 'striker'); assert.deepEqual(o.ret, [W[0]]); assert.equal(o.due, 1); assert.deepEqual(o.s.due, [1, 0]);
o = R.stroke(at(S0, without(W[0], W[1])), 0, {p: [], t: true, sk: true}, seats2);
assert.equal(o.pen, W[0]); assert.ok(o.s.b.includes(W[0]));
// A due is paid from the next own piece pocketed.
o = R.stroke(at(S0, all, {due: [1, 0]}), 0, {p: [W[2]], t: true}, seats2);
assert.deepEqual(o.paid, [W[2]]); assert.ok(o.s.b.includes(W[2])); assert.deepEqual(o.s.due, [0, 0]); assert.equal(o.again, true);
// The queen before any own piece goes back. After one, she waits for cover on the next stroke.
o = R.stroke(at(S0, all), 0, {p: [0], t: true}, seats2);
assert.equal(o.q, 'early'); assert.ok(o.s.b.includes(0)); assert.equal(o.next, 1);
o = R.stroke(at(S0, without(W[0])), 0, {p: [0], t: true}, seats2);
assert.equal(o.q, 'pend'); assert.equal(o.again, true); assert.equal(o.s.qp, 0);
let o2 = R.stroke(o.s, 0, {p: [W[1]], t: true}, seats2);
assert.equal(o2.q, 'cover'); assert.equal(o2.s.qc, 0); assert.equal(o2.s.qp, -1);
o2 = R.stroke(o.s, 0, {p: [], t: true}, seats2);
assert.equal(o2.q, 'back'); assert.ok(o2.s.b.includes(0)); assert.equal(o2.next, 1);
// Queen and an own piece together: covered at once.
o = R.stroke(at(S0, all), 0, {p: [0, W[0]], t: true}, seats2);
assert.equal(o.q, 'cover'); assert.equal(o.s.qc, 0);
// Last own piece before the queen is covered: it comes back with a penalty.
o = R.stroke(at(S0, [0, W[8], B[0], B[1]]), 0, {p: [W[8]], t: true}, seats2);
assert.equal(o.ill, 'last'); assert.ok(o.s.b.includes(W[8])); assert.equal(o.win, -1);
// Board won: one point for each of the other side's pieces left, plus 3 for a covered queen.
o = R.stroke(at(S0, [W[8], B[0], B[1]], {qc: 0}), 0, {p: [W[8]], t: true}, seats2);
assert.equal(o.win, 0); assert.equal(o.pts, 5); assert.equal(o.over, true);
// In a game to 25 the next board starts with the next breaker, playing white.
o = R.stroke(at(S4, [W[8], B[0]], {qc: 1}), 0, {p: [W[8]], t: true}, seats4);
assert.equal(o.win, 0); assert.equal(o.pts, 1); assert.equal(o.over, false); assert.equal(o.newb, true);
assert.equal(o.next, 1); assert.equal(o.s.bk, 1); assert.equal(o.s.w, 1); assert.equal(o.s.n, 2); assert.equal(o.s.b.length, 19);
// Back hit: like the striker in a pocket.
o = R.stroke(at(S0, all), 0, {p: [W[0]], t: true, bh: true}, seats2);
assert.equal(o.foul, 'back'); assert.ok(o.s.b.includes(W[0]));
// Pocketing the other side's last piece: it comes back with a penalty.
o = R.stroke(at(S0, [0, W[0], W[1], B[3]]), 0, {p: [B[3]], t: true}, seats2);
assert.equal(o.ill, 'opp'); assert.ok(o.s.b.includes(B[3]));
// No stroke: a queen waiting for cover goes back.
o = R.pass(at(S0, without(0, W[0]), {qp: 0}), 0, seats2);
assert.ok(o.s.b.includes(0)); assert.equal(o.s.qp, -1); assert.equal(o.next, 1);
console.log('hand-written checks: ok');

if (process.env.SKIP_SQL) process.exit(0);

// ---------- random games, JS against SQL ----------
let seed = +(process.env.SEED || 7);
const rnd = () => ((seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648);
const pick = a => a[Math.floor(rnd() * a.length)];
const cases = [];
for (let g = 0; g < Number(process.env.GAMES || 150); g++) {
  const seats = rnd() < 0.5 ? [0, 1] : [0, 1, 2, 3];
  let S = R.init(seats, {to: pick([0, 12, 25])}), seat = S.bk;
  for (let k = 0; k < 400; k++) {
    const T = R.teamOf(S, seat), my = R.myColor(S, T), op = my === 'w' ? 'b' : 'w';
    let st, isPass = rnd() < 0.05;
    if (!isPass) {
      const on = S.b, mine = on.filter(i => R.colorOf(i) === my), theirs = on.filter(i => R.colorOf(i) === op);
      const p = [];
      const n = rnd() < 0.35 ? 0 : rnd() < 0.7 ? 1 : rnd() < 0.8 ? 2 : 3;
      for (let j = 0; j < n; j++) {
        const r = rnd(), from = r < 0.6 ? mine : r < 0.8 && on.includes(0) ? [0] : r < 0.9 ? theirs : on;
        if (from.length) p.push(pick(from));
      }
      st = {p, sk: rnd() < 0.07, bh: rnd() < 0.04, t: p.length > 0 || rnd() < 0.85};
    }
    const out = isPass ? R.pass(S, seat, seats) : R.stroke(S, seat, st, seats);
    cases.push({S, seat, st: st || {}, seats, pass: isPass, out});
    if (out.over) break;
    S = out.s; seat = out.next;
  }
}
const q = s => "'" + JSON.stringify(s).replace(/'/g, "''") + "'";
const sql = cases.map(c => `select private.carrom_rule(${q(c.S)}::jsonb, ${c.seat}, ${q(c.st)}::jsonb, '{${c.seats.join(',')}}'::int[], ${c.pass})::text;`).join('\n');
writeFileSync('/tmp/carrom_rules_cases.sql', sql);
const lines = execFileSync('psql', ['-X', '-At', '-v', 'ON_ERROR_STOP=1', '-f', '/tmp/carrom_rules_cases.sql'], {maxBuffer: 1 << 28}).toString().trim().split('\n');
assert.equal(lines.length, cases.length);
const norm = v => Array.isArray(v) ? v.map(norm) : v && typeof v === 'object'
  ? Object.fromEntries(Object.keys(v).sort().map(k => [k, norm(v[k])])) : v;
let bad = 0;
const kinds = {};
cases.forEach((c, i) => {
  const js = norm(JSON.parse(JSON.stringify(c.out))), db = norm(JSON.parse(lines[i]));
  for (const k of ['foul', 'ill', 'q']) if (js[k]) kinds[k + ':' + js[k]] = (kinds[k + ':' + js[k]] || 0) + 1;
  if (js.win >= 0) kinds.win = (kinds.win || 0) + 1;
  if (js.newb) kinds.newBoard = (kinds.newBoard || 0) + 1;
  if (js.due) kinds.due = (kinds.due || 0) + 1;
  if (js.paid.length) kinds.paid = (kinds.paid || 0) + 1;
  try { assert.deepEqual(db, js); } catch (e) {
    if (bad++ < 3) console.log('Mismatch', JSON.stringify({S: c.S, seat: c.seat, st: c.st, pass: c.pass}), '\nJS ', JSON.stringify(js), '\nSQL', JSON.stringify(db));
  }
});
console.log(`${cases.length} strokes, ${bad} differ`, kinds);
if (bad) process.exit(1);
