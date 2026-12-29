// The rules of Carrom as the server plays them since 0092 (private.carrom_rule), written a second time so that the
// tests can hold the server and the app (carrom_rulebook.dart) against something. No player's phone runs this file.
//
// js/games/carrom-rules.js is the retired web app's copy of the rules before 0092. It stays as it was.
//
// By the laws of the International Carrom Federation; the numbers are theirs.
// - 39, 49: a toss decides who breaks the first game, then the players take turns at it, also from game to game.
// - 41: the colours take turns round both rings of the rack.
// - 45: three tries to touch a piece with the break. After that the next player breaks.
// - 73, 75, 98, 99, 101: the striker in a pocket together with a piece of your own, or with the queen once you have a
//   piece down: they come back with one more, and you go on. The striker alone costs a piece and the turn (72, 74, 100).
// - 95, 97: the queen needs a piece of yours down first and nothing owed. Taken together with a single piece while all
//   nine were on the board, she still has to be covered.
// - 52, 102, 104: your last piece wins the board when the queen is covered, also when it is what covers her.
// - 103, 105 to 112: your last piece before the queen, or their last piece, loses you the board.
// - There is no foul for hitting a piece at your own baseline, and a shot may go any way: the laws have neither.
// Left out: the extra point that the other side may ask for when the striker goes in with a last piece (108 to 112).
(function (root) {
  // Same places as ever, but the outer ring's colours take turns: white on its six corners, black between them.
  const RACK = [[0, 500, 500], [1, 500, 447.4], [2, 545.6, 473.7], [3, 545.6, 526.3], [4, 500, 552.6], [5, 454.4, 526.3], [6, 454.4, 473.7],
    [7, 545.6, 421.1], [8, 591.1, 447.4], [9, 545.6, 578.9], [10, 500, 605.2], [11, 408.9, 500], [12, 408.9, 447.4],
    [13, 500, 394.8], [14, 591.1, 500], [15, 591.1, 552.6], [16, 454.4, 578.9], [17, 408.9, 552.6], [18, 454.4, 421.1]];
  const COLOR = 'qwbwbwbbwbwbwwbwbwb'.split('');
  const colorOf = i => COLOR[i];
  const IDS = {w: [], b: []};
  COLOR.forEach((c, i) => { if (c !== 'q') IDS[c].push(i); });
  const maxBoards = to => to === 25 ? 8 : to === 12 ? 4 : 1;
  const QUEEN = 3, QUEEN_CAP = 22;
  const num = a => [...a].map(Number).sort((x, y) => x - y);

  // round: 1 for the first game; the break goes round from there.
  function init(seats, rules, round = 1) {
    const order = num(seats), sd = {}, tm = {}, bk = order[(round - 1) % order.length];
    order.forEach((s, k) => { sd[s] = order.length === 2 ? [0, 2][k] : [0, 3, 2, 1][k]; tm[s] = k % 2; });
    return {v: 2, sd, tm, to: rules.to || 0, n: 1, bk, w: tm[bk], br: 0, tr: 0, b: RACK.map(p => p[0]), qp: -1, qc: -1,
      due: [0, 0], pk: [0, 0], gp: [0, 0], bs: [], again: 0, f: 0};
  }
  const nextSeat = (seats, seat) => num(seats).find(x => x > seat) ?? num(seats)[0];
  const teamOf = (S, seat) => S.tm[seat];
  const myColor = (S, team) => team === S.w ? 'w' : 'b';
  const count = (ids, c) => ids.filter(i => colorOf(i) === c).length;
  const fresh = () => ({ret: [], foul: '', ill: '', q: '', pen: -1, due: 0, paid: [], again: false, nobreak: false, win: -1, pts: 0, qpts: 0, over: false, newb: false});
  const copy = S => ({...S, b: S.b.slice(), due: S.due.slice(), pk: (S.pk || [0, 0]).slice(), gp: S.gp.slice(), bs: S.bs.slice()});

  // st: {p: ids pocketed in order, sk: striker pocketed, t: striker touched a piece}.
  function stroke(S, seat, st, seats) {
    const T = teamOf(S, seat), O = 1 - T, my = myColor(S, T), op = my === 'w' ? 'b' : 'w', out = fresh(), N = copy(S), sk = !!st.sk;
    if (sk) out.foul = 'striker';
    if (!S.br && !st.t) {
      out.nobreak = true;
      out.again = !sk && S.tr + 1 < 3;
      N.tr = out.again ? S.tr + 1 : 0;
      return finish(N, seat, seats, out, T);
    }
    N.br = 1;
    const P = [...new Set(st.p.map(Number))].filter(id => S.b.includes(id));
    const on = S.b.filter(id => !P.includes(id));
    const own = P.filter(id => colorOf(id) === my), opp = P.filter(id => colorOf(id) === op), qIn = P.includes(0);
    const down = 9 - count(S.b, my), took = down > 0 || !!N.pk[T], owes = S.due[T], covering = S.qp === T;
    if (own.length && !sk) N.pk[T] = 1;

    // A side has no pieces left: that ends the board, for one or the other.
    const myLast = own.length > 0 && count(on, my) === 0, opLast = opp.length > 0 && count(on, op) === 0;
    const isOpen = S.qc === -1 && !covering && !qIn;   // the queen is still on the board
    let win = -1;
    if (opLast && (sk || !myLast)) { win = O; out.ill = 'opp'; }
    else if (myLast && isOpen) { win = O; out.ill = 'last'; }
    else if (myLast && !sk) win = T;
    if (win >= 0) {
      if (!sk && (covering || qIn) && own.length && !(qIn && (owes || (down === 0 && own.length === 1)))) { N.qc = T; out.q = 'cover'; }
      N.qp = -1;
      N.b = num(on);
      const isQueen = (win === T ? N.qc === T : N.qc !== T) && S.gp[win] < QUEEN_CAP;
      out.win = win; out.qpts = isQueen ? QUEEN : 0;
      out.pts = Math.max(1, count(on, win === T ? op : my) + out.qpts);
      N.gp[win] += out.pts;
      N.bs.push({n: S.n, t: win, pts: out.pts, q: isQueen ? 1 : 0});
      out.over = !S.to || N.gp[win] >= S.to || (S.n >= maxBoards(S.to) && N.gp[0] !== N.gp[1]);
      return finish(N, seat, seats, out, T);
    }

    const ret = out.ret;
    if (sk) {
      if (qIn || (covering && !own.length)) { ret.push(0); out.q = 'back'; N.qp = -1; }
      else if (covering) out.q = 'pend';
      ret.push(...own);
      out.again = qIn ? !owes && (down > 0 || own.length > 0) : own.length > 0;
      const pen = IDS[my].find(id => !on.includes(id) && !ret.includes(id));
      if (pen != null) { ret.push(pen); out.pen = pen; } else { N.due[T]++; out.due = 1; }
    } else {
      out.paid = own.slice(0, owes); ret.push(...out.paid); N.due[T] -= out.paid.length;
      if (qIn && (owes || !(took || own.length))) { ret.push(0); out.q = 'early'; }
      else if (own.length && (covering || (qIn && (down > 0 || own.length > 1)))) { N.qc = T; N.qp = -1; out.q = 'cover'; }
      else if (qIn) { N.qp = T; out.q = 'pend'; }
      else if (covering) { ret.push(0); N.qp = -1; out.q = 'back'; }
      out.again = out.q === 'pend' || (own.length > 0 && !(qIn && owes > 0));
    }
    N.b = num([...on, ...ret]);
    return finish(N, seat, seats, out, T);
  }
  // Who shoots next, and a fresh board after one is won.
  function finish(N, seat, seats, out, T) {
    if (!out.again && N.qp === T) { N.qp = -1; if (!N.b.includes(0)) { N.b = num([...N.b, 0]); out.ret.push(0); } out.q = out.q || 'back'; }
    out.left = N.b.slice();
    if (out.win >= 0 && !out.over) {
      const bk = nextSeat(seats, N.bk);
      Object.assign(N, {n: N.n + 1, bk, w: teamOf(N, bk), br: 0, tr: 0, b: RACK.map(p => p[0]), qp: -1, qc: -1, due: [0, 0], pk: [0, 0]});
      out.newb = true; out.next = bk;
    } else out.next = out.over ? -1 : out.again ? seat : nextSeat(seats, seat);
    N.again = out.again ? N.again + 1 : 0;
    out.s = N;
    return out;
  }
  // The turn passes with no stroke. A queen waiting for cover goes back.
  function pass(S, seat, seats) {
    const N = copy(S), out = {...fresh(), pass: true};
    if (!S.br) N.tr = 0;
    return finish(N, seat, seats, out, teamOf(S, seat));
  }
  const api = {RACK, COLOR, colorOf, IDS, init, nextSeat, teamOf, myColor, stroke, pass};
  root.CARROM_LAWS = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof window !== 'undefined' ? window : globalThis);
