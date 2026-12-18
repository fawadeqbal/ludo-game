// Plays random Kat games with the app's rules engine (js/games/kat.js) and checks that the server's engine
// (private.kat_play in supabase/migrations/0055_kat.sql) gives the same result for every move, legal or not.
// Run: node tests/kat-parity.js > /tmp/kat-cases.json, then load the cases with the SQL at the end of this file's output
// (see tests/sql/kat-parity.sql). Prints a JSON list of cases.
global.window = global;
require('../js/games/kat.js');
const E = window.GAMES.kat.engine;
let seed = 7; const rnd = () => (seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648;
const pick = a => a[Math.floor(rnd() * a.length)];
const cases = [];
const variants = [];
for (const v of [3, 6, 9, 12]) for (const take of ['protect', 'always', 'strict']) for (const dbl of [1, 2]) for (const fly of [true, false])
  variants.push(E.clean({v, take, dbl, fly, quiet: pick([0, 30, 50]), timer: 30}));
for (const r of variants) for (let gi = 0; gi < 3; gi++) {
  let p = E.start(r); const hist = {};
  for (let k = 0; k < 400; k++) {
    const list = E.moves(r, p);
    // Now and then, a move that isn't allowed: the server must refuse it with the same message.
    if (rnd() < 0.08) {
      const bad = {f: pick([-1, ...Array(24).keys()]), t: Math.floor(rnd() * 26) - 1, x: rnd() < 0.5 ? [] : [Math.floor(rnd() * 24)]};
      let err = null; try { E.play(r, p, bad, hist); } catch (e) { err = e.message; }
      if (err) cases.push({r, p, mv: bad, hist, err});
    }
    const m = pick(list);
    const o = E.play(r, p, m, hist);
    cases.push({r, p, mv: m, hist: {...hist}, out: {p: o.p, m: o.m, x: o.x, end: o.end, win: o.win, key: o.key}});
    if (o.end) break;
    if (o.key) hist[o.key] = (hist[o.key] || 0) + 1;
    p = o.p;
  }
}
process.stdout.write(JSON.stringify(cases));
