// Carrom rules: the server (private.carrom_rule, 0092) and tests/carrom-laws.js must agree on every stroke.
//
// Checks a list of situations from the Laws of Carrom, then plays thousands of random strokes through the JS rules, asks
// Postgres the same question for each one and compares the answers.
//
// Needs a local Postgres with the migrations loaded (tests/sql/supabase-stub.sql, then supabase/migrations/*.sql):
//   PGHOST=/tmp PGPORT=5499 PGUSER=postgres PGDATABASE=t node tests/carrom_rules.mjs
// With SKIP_SQL=1 it only runs the situations against the JS rules.
import {createRequire} from 'node:module';
import {execFileSync} from 'node:child_process';
import {writeFileSync} from 'node:fs';
import assert from 'node:assert/strict';

const require = createRequire(import.meta.url);
const R = require('./carrom-laws.js');

// ---------- situations from the laws ----------
const two = [0, 1], four = [0, 1, 2, 3], W = R.IDS.w, B = R.IDS.b, ALL = R.RACK.map(p => p[0]);
const without = (...ids) => ALL.filter(i => !ids.includes(i));
const at = (b, more) => ({...R.init(two, {to: 25}), br: 1, b: [...b].sort((x, y) => x - y), ...more});
let laws = 0;
// Seat 0 plays white. want: what has to be in the answer.
const law = (name, S, st, want, seats = two) => {
  const o = R.stroke(S, 0, {t: true, ...st}, seats), got = {...o, ...Object.fromEntries(Object.entries(o.s).map(([k, v]) => ['s_' + k, v]))};
  for (const [k, v] of Object.entries(want)) assert.deepEqual(got[k], v, `${name}: ${k}`);
  laws++;
};
{
  // 41: the colours take turns round both rings.
  const ring = (from, to) => R.RACK.map(([i, x, y]) => ({c: R.colorOf(i), d: Math.hypot(x - 500, y - 500), a: Math.atan2(y - 500, x - 500)}))
    .filter(p => p.d > from && p.d < to).sort((p, q) => p.a - q.a).map(p => p.c).join('');
  assert.match(ring(10, 60), /^(wb){3}$|^(bw){3}$/); assert.match(ring(60, 200), /^(wb){6}$|^(bw){6}$/);
  // 39, 49: the break goes round, and the breaker plays white.
  assert.deepEqual([1, 2, 3].map(n => R.init(two, {}, n).bk), [0, 1, 0]); assert.deepEqual([1, 2, 3, 4, 5].map(n => R.init(four, {}, n).bk), [0, 1, 2, 3, 0]);
  assert.equal(R.init(four, {}, 2).w, 1);
}
const S0 = R.init(two, {});
law('45 a miss', S0, {p: [], t: false}, {nobreak: true, again: true, next: 0, s_tr: 1, s_br: 0});
law('45b the third miss', {...S0, tr: 2}, {p: [], t: false}, {again: false, next: 1, s_br: 0, s_tr: 0});
law('45c striker in on the break', S0, {p: [], t: false, sk: true}, {foul: 'striker', next: 1, ret: [], due: 0, s_br: 0});
law('48 own piece', S0, {p: [W[0]]}, {again: true, next: 0});
law('their piece', S0, {p: [B[0]]}, {again: false, next: 1, ret: []});
law('own and their piece', S0, {p: [W[0], B[0]]}, {again: true, ret: []});
law('72a striker alone', at(without(W[0], W[1])), {p: [], sk: true}, {foul: 'striker', ret: [W[0]], pen: W[0], next: 1});
law('72c nothing to give', at(ALL), {p: [], sk: true}, {due: 1, s_due: [1, 0], next: 1});
law('73 striker and own', at(without(W[0])), {p: [W[1]], sk: true}, {ret: [W[1], W[0]], again: true, next: 0});
law('74 striker and theirs', at(without(W[0])), {p: [B[1]], sk: true}, {ret: [W[0]], next: 1});
law('75 striker, own and theirs', at(without(W[0])), {p: [B[1], W[1]], sk: true}, {ret: [W[1], W[0]], again: true});
law('78 a due is paid', at(ALL, {due: [1, 0]}), {p: [W[2]]}, {paid: [W[2]], ret: [W[2]], s_due: [0, 0], again: true});
law('no foul at the baseline', at(ALL), {p: [W[0]], bh: true}, {foul: '', again: true, ret: []});
law('95a queen first', at(ALL), {p: [0]}, {q: 'early', ret: [0], next: 1});
law('95b queen while owing', at(ALL, {due: [1, 0]}), {p: [0, W[0], W[1]]}, {q: 'early', ret: [W[0], 0], next: 1, s_qp: -1});
law('95c nine back, one was down before', at(ALL, {pk: [1, 0]}), {p: [0]}, {q: 'pend', again: true, s_qp: 0});
law('95d queen and striker, nine on', at(ALL), {p: [0], sk: true}, {q: 'back', ret: [0], due: 1, next: 1});
law('96 queen, then cover', at(without(W[0])), {p: [0]}, {q: 'pend', again: true, s_qp: 0});
law('96 covered', at(without(0, W[0]), {qp: 0}), {p: [W[1]]}, {q: 'cover', s_qc: 0, s_qp: -1});
law('96 not covered', at(without(0, W[0]), {qp: 0}), {p: []}, {q: 'back', ret: [0], next: 1});
law('97a queen and own', at(without(W[0])), {p: [W[1], 0]}, {q: 'cover', s_qc: 0});
law('97b queen and one, nine on', at(ALL), {p: [W[0], 0]}, {q: 'pend', again: true, s_qp: 0, s_qc: -1});
law('97b queen and two, nine on', at(ALL), {p: [W[0], 0, W[1]]}, {q: 'cover', s_qc: 0});
law('98a queen, own and striker', at(without(W[0])), {p: [0, W[1]], sk: true}, {q: 'back', ret: [0, W[1], W[0]], again: true});
law('99a queen and striker', at(without(W[0])), {p: [0], sk: true}, {q: 'back', ret: [0, W[0]], again: true, next: 0});
law('100a covering, striker alone', at(without(0, W[0]), {qp: 0}), {p: [], sk: true}, {q: 'back', ret: [0, W[0]], next: 1});
law('101a covering, striker and own', at(without(0, W[0]), {qp: 0}), {p: [W[1]], sk: true}, {q: 'pend', ret: [W[1], W[0]], again: true, s_qp: 0});
// The last pieces.
const few = [B[0], B[1], B[2]];
law('52 cover with the last piece', at([W[0], ...few], {qp: 0}), {p: [W[0]]}, {win: 0, pts: 6, qpts: 3, q: 'cover', ill: '', foul: '', ret: []});
law('52 queen and last piece at once', at([0, W[0], ...few]), {p: [W[0], 0]}, {win: 0, pts: 6, qpts: 3});
law('53 queen of the winner', at([W[0], ...few], {qc: 0}), {p: [W[0]]}, {win: 0, pts: 6});
law('53c queen of the loser', at([W[0], ...few], {qc: 1}), {p: [W[0]]}, {win: 0, pts: 3, qpts: 0});
law('54 at 21', at([W[0], B[0]], {qc: 0, gp: [21, 0]}), {p: [W[0]]}, {pts: 4, over: true});
law('54 at 22', at([W[0], B[0]], {qc: 0, gp: [22, 0]}), {p: [W[0]]}, {pts: 1, over: false, newb: true, next: 1});
law('102a covering, both last', at([W[0], B[0]], {qp: 0}), {p: [B[0], W[0]]}, {win: 0, pts: 3});
law('103a covering, their last', at([W[0], W[1], B[0]], {qp: 0}), {p: [B[0]]}, {win: 1, pts: 5, qpts: 3, ill: 'opp'});
law('104a queen and both last', at([0, W[0], B[0]]), {p: [0, W[0], B[0]]}, {win: 0, pts: 3});
law('105a both last, queen on', at([0, W[0], B[0]]), {p: [W[0], B[0]]}, {win: 1, pts: 3, ill: 'last'});
law('106a their last, queen on', at([0, W[0], W[1], B[0]]), {p: [B[0]]}, {win: 1, pts: 5, ill: 'opp', next: -1 + 2});
law('106a at 22', at([0, W[0], W[1], B[0]], {gp: [0, 22]}), {p: [B[0]]}, {win: 1, pts: 2, qpts: 0});
law('their last, queen covered by me', at([W[0], W[1], B[0]], {qc: 0}), {p: [B[0]]}, {win: 1, pts: 2, qpts: 0});
law('107a my last, queen on', at([0, W[0], ...few]), {p: [W[0]]}, {win: 1, pts: 3, qpts: 3, ill: 'last'});
law('107a at 22', at([0, W[0], ...few], {gp: [0, 22]}), {p: [W[0]]}, {win: 1, pts: 1, qpts: 0});
law('108a my last and striker, queen on', at([0, W[0], ...few]), {p: [W[0]], sk: true}, {win: 1, pts: 3});
law('my last and striker, queen covered', at([W[0], ...few], {qc: 0}), {p: [W[0]], sk: true}, {win: -1, ret: [W[0], W[1]], again: true});
law('109a queen, both last and striker', at([0, W[0], B[0]]), {p: [0, W[0], B[0]], sk: true}, {win: 1, pts: 3});
law('110a both last and striker, queen mine', at([W[0], B[0]], {qc: 0}), {p: [W[0], B[0]], sk: true}, {win: 1, pts: 1, qpts: 0});
law('111a their last and striker, queen on', at([0, W[0], B[0]]), {p: [B[0]], sk: true}, {win: 1, pts: 4});
law('112a both last and striker, queen theirs', at([W[0], B[0]], {qc: 1}), {p: [W[0], B[0]], sk: true}, {win: 1, pts: 3});
law('56 level after eight boards', at([W[0], B[0]], {qc: 0, n: 8, gp: [10, 14]}), {p: [W[0]]}, {over: false, newb: true});
law('56 eight boards', at([W[0], B[0]], {qc: 0, n: 8, gp: [10, 9]}), {p: [W[0]]}, {over: true, next: -1});
law('one board', at([W[0], B[0]], {qc: 0, to: 0}), {p: [W[0]]}, {over: true});
{
  const o = R.pass(at(without(0, W[0]), {qp: 0}), 0, two);
  assert.ok(o.s.b.includes(0)); assert.equal(o.s.qp, -1); assert.equal(o.next, 1);
}
console.log(`laws: ${laws} situations ok`);

if (process.env.SKIP_SQL) process.exit(0);

// ---------- random games, JS against SQL ----------
let seed = +(process.env.SEED || 7);
const rnd = () => ((seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648);
const pick = a => a[Math.floor(rnd() * a.length)];
const cases = [];
for (let g = 0; g < Number(process.env.GAMES || 150); g++) {
  const seats = rnd() < 0.5 ? [0, 1] : [0, 1, 2, 3];
  let S = R.init(seats, {to: pick([0, 12, 25])}, 1 + Math.floor(rnd() * 4)), seat = S.bk;
  if (rnd() < 0.2) delete S.pk;   // a game from before 0092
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
      st = {p, sk: rnd() < 0.15, t: p.length > 0 || rnd() < 0.85};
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
