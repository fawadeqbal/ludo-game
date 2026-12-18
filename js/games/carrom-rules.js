// Carrom rules: who shoots, what a stroke scores, fouls, the queen and the board points.
// The same rules run in three places: here (the shooter's phone and practice vs computer), the stand-in backend
// in the tests, and the server (supabase/migrations/0054_carrom_rules.sql, private.carrom_rule). tests/carrom_rules.mjs
// plays thousands of random strokes through this file and the SQL and checks that both give the same answer.
//
// The rules follow the laws of the International Carrom Federation, with the umpire's jobs done by the game:
// - 2 players (singles) sit opposite each other. 4 players (doubles) play as two teams, partners sitting opposite.
//   Play passes to the right.
// - The breaker's side plays white, the other side black. The break must touch a piece: three tries.
// - Pocket one of your own pieces and you shoot again. Pocket only the other side's and your turn ends (it stays down).
// - The queen can be pocketed once you have pocketed one of your own pieces. Cover her by pocketing one of yours on
//   the same stroke or the very next one. If you don't, she goes back to the centre.
// - Fouls end the turn: the striker in a pocket, or a direct hit on a piece that touches or sits behind your own
//   baseline (bank it off a cushion first). Your pieces that went in come back, the queen comes back, and one of
//   your pocketed pieces comes back as a penalty. With none pocketed yet you owe a due: your next pocketed piece
//   comes back.
// - You can't pocket your last piece while the queen is uncovered, or the other side's last piece: that piece comes
//   back with a penalty piece.
// - Pocket all your pieces to win the board: one point for each of the other side's pieces left, plus 3 for the queen
//   if you covered her (only while your score is below 22). Games are one board, or to 12 or 25 points
//   (at most 4 or 8 boards; a tie after the last board plays one more).
(function (root) {
  const RACK = [[0, 500, 500], [1, 500, 447.4], [2, 545.6, 473.7], [3, 545.6, 526.3], [4, 500, 552.6], [5, 454.4, 526.3], [6, 454.4, 473.7],
    [7, 500, 394.8], [8, 591.1, 447.4], [9, 591.1, 552.6], [10, 500, 605.2], [11, 408.9, 552.6], [12, 408.9, 447.4],
    [13, 545.6, 421.1], [14, 591.1, 500], [15, 545.6, 578.9], [16, 454.4, 578.9], [17, 408.9, 500], [18, 454.4, 421.1]];
  const COLOR = 'qwbwbwbbwbwbwwbwbwb'.split('');
  const colorOf = i => COLOR[i] || 'b';
  const IDS = {w: [], b: []};
  COLOR.forEach((c, i) => { if (c !== 'q') IDS[c].push(i); });
  const TARGETS = [0, 12, 25];
  const maxBoards = to => to === 25 ? 8 : to === 12 ? 4 : 1;
  const QUEEN_PTS = 3, QUEEN_CAP = 22;

  // Seats in order around the table. Order k sits on side SIDES[k]: 0 bottom, 1 left, 2 top, 3 right.
  // Turns go in seat order, which is to the right. Partners (k and k + 2) face each other.
  function seating(seats) {
    const order = [...seats].map(Number).sort((a, b) => a - b), sd = {}, tm = {};
    order.forEach((s, k) => { sd[s] = order.length === 2 ? [0, 2][k] : [0, 3, 2, 1][k % 4]; tm[s] = k % 2; });
    return {sd, tm};
  }
  const cleanTo = v => TARGETS.includes(+v) ? +v : 0;

  // A new game: board 1, the first seat breaks and plays white.
  function init(seats, rules) {
    const {sd, tm} = seating(seats), bk = Math.min(...seats.map(Number));
    return {v: 2, sd, tm, to: cleanTo(rules && rules.to), n: 1, bk, w: tm[bk], br: 0, tr: 0, b: RACK.map(p => p[0]),
      qp: -1, qc: -1, due: [0, 0], gp: [0, 0], bs: [], again: 0, f: 0};
  }
  // The next seat still playing after this one, to the right.
  function nextSeat(seats, seat) {
    const s = [...seats].map(Number).sort((a, b) => a - b);
    return s.find(x => x > seat) ?? s[0];
  }
  const teamOf = (S, seat) => S.tm[seat] ?? S.tm[String(seat)] ?? 0;
  const myColor = (S, team) => team === S.w ? 'w' : 'b';
  const other = c => c === 'w' ? 'b' : 'w';
  // One of your pocketed pieces (the lowest id not on the board), or null when you have none.
  function penaltyPiece(color, on, ret) {
    for (const id of IDS[color]) if (!on.includes(id) && !ret.includes(id)) return id;
    return null;
  }
  const sortIds = a => [...a].sort((x, y) => x - y);

  // One stroke. S: the state (S.b is the list of piece ids on the board), seat: who shot,
  // st: what happened on the board {p: ids pocketed in order, sk: striker pocketed, t: striker touched a piece,
  // bh: first hit was a piece on or behind the shooter's baseline, with no cushion first}, seats: seats still playing.
  // Returns the new state and what to tell the players.
  function stroke(S, seat, st, seats) {
    const T = teamOf(S, seat), my = myColor(S, T), op = other(my);
    const on0 = S.b.slice();
    const out = {ret: [], foul: '', ill: '', q: '', pen: -1, due: 0, paid: [], again: false, nobreak: false, win: -1, pts: 0, qpts: 0, over: false, newb: false};
    const N = {...S, due: S.due.slice(), gp: S.gp.slice(), bs: S.bs.slice()};
    const P = [];
    for (const id of (st.p || []).map(Number)) if (on0.includes(id) && !P.includes(id)) P.push(id);
    // The break: the first stroke of a board has to touch a piece. Three tries, then the turn passes.
    if (!S.br && !st.t) {
      N.tr = S.tr + 1; out.nobreak = true;
      if (st.sk) out.foul = 'striker';
      if (!st.sk && N.tr < 3) out.again = true; else N.br = 1;
      N.b = on0;
      return finishTurn(N, seat, seats, out, T);
    }
    N.br = 1;
    let on = on0.filter(id => !P.includes(id));
    const own = P.filter(id => colorOf(id) === my), opp = P.filter(id => colorOf(id) === op), qIn = P.includes(0);
    const ownBefore = IDS[my].filter(id => !on0.includes(id)).length;
    const pendBefore = S.qp === T;
    const ret = [];
    const addRet = id => { if (!ret.includes(id)) ret.push(id); };
    let penalty = false;
    if (st.sk || st.bh) {
      out.foul = st.sk ? 'striker' : 'back';
      if (qIn || pendBefore) { addRet(0); out.q = 'back'; N.qp = -1; }
      own.forEach(addRet);
      penalty = true;
    } else {
      if (S.due[T] > 0 && own.length) {
        const k = Math.min(S.due[T], own.length);
        out.paid = own.slice(0, k); out.paid.forEach(addRet); N.due[T] = S.due[T] - k;
      }
      if (qIn) {
        const ok = (ownBefore > 0 || own.length > 0) && S.due[T] === 0;
        if (!ok) { addRet(0); out.q = 'early'; }
        else if (own.length) { N.qc = T; N.qp = -1; out.q = 'cover'; }
        else { N.qp = T; out.q = 'pend'; }
      } else if (pendBefore) {
        if (own.length) { N.qc = T; N.qp = -1; out.q = 'cover'; }
        else { addRet(0); N.qp = -1; out.q = 'back'; }
      }
      out.again = own.length > 0 || out.q === 'pend';
    }
    let on2 = on.concat(ret.filter(id => !on.includes(id)));
    // Your last piece can't go in before the queen is covered, and the other side's last piece can't go in at all.
    const left = c => on2.filter(id => colorOf(id) === c).length;
    if (left(my) === 0 && S.qc === -1) {
      out.ill = 'last';
      if (own.length) addRet(own[own.length - 1]);
      if (out.q === 'cover' || out.q === 'pend') { addRet(0); N.qc = S.qc; N.qp = -1; out.q = 'back'; }
      penalty = true;
    }
    if (left(op) === 0) {
      out.ill = out.ill || 'opp';
      if (opp.length) addRet(opp[opp.length - 1]);
      penalty = true;
    }
    if (out.ill) out.again = false;
    on2 = on.concat(ret.filter(id => !on.includes(id)));
    if (penalty) {
      const pen = penaltyPiece(my, on2, ret);
      if (pen != null) { addRet(pen); out.pen = pen; } else { N.due[T] = (N.due[T] || 0) + 1; out.due = 1; }
      out.again = false;
    }
    on2 = on.concat(ret.filter(id => !on.includes(id)));
    out.ret = ret;
    N.b = sortIds(on2);
    // The board is won when the shooter's side has no pieces left (the queen was covered earlier).
    if (!out.foul && !out.ill && N.b.filter(id => colorOf(id) === my).length === 0) {
      const opLeft = N.b.filter(id => colorOf(id) === op).length;
      out.win = T; out.qpts = N.qc === T && S.gp[T] < QUEEN_CAP ? QUEEN_PTS : 0; out.pts = opLeft + out.qpts;
      N.gp[T] = S.gp[T] + out.pts;
      N.bs.push({n: S.n, t: T, pts: out.pts, q: out.qpts ? 1 : 0});
      const to = S.to || 0;
      out.over = to === 0 || N.gp[T] >= to || (S.n >= maxBoards(to) && N.gp[0] !== N.gp[1]);
      out.again = false;
    }
    return finishTurn(N, seat, seats, out, T);
  }
  // Who shoots next, and a fresh board after a board is won.
  function finishTurn(N, seat, seats, out, T) {
    if (!out.again && N.qp === T) { N.qp = -1; if (!N.b.includes(0)) { N.b = sortIds(N.b.concat([0])); out.ret = out.ret.concat([0]); } out.q = out.q || 'back'; }
    out.left = N.b.slice();
    if (out.win >= 0 && !out.over) {
      const bk = nextSeat(seats, N.bk);
      Object.assign(N, {n: N.n + 1, bk, w: teamOf(N, bk), br: 0, tr: 0, b: RACK.map(p => p[0]), qp: -1, qc: -1, due: [0, 0]});
      out.newb = true; out.next = bk;
    } else out.next = out.over ? -1 : out.again ? seat : nextSeat(seats, seat);
    N.again = out.again ? (N.again || 0) + 1 : 0;
    out.s = N;
    return out;
  }
  // The turn passes with no stroke (the timer ran out, a skip, or the player left). A queen waiting for cover goes back.
  function pass(S, seat, seats) {
    const T = teamOf(S, seat), N = {...S, due: S.due.slice(), gp: S.gp.slice(), bs: S.bs.slice(), b: S.b.slice()};
    const out = {ret: [], foul: '', ill: '', q: '', pen: -1, due: 0, paid: [], again: false, nobreak: false, win: -1, pts: 0, qpts: 0, over: false, newb: false, pass: true};
    if (!S.br) N.tr = 0;
    return finishTurn(N, seat, seats, out, T);
  }

  const api = {RACK, COLOR, colorOf, IDS, TARGETS, maxBoards, QUEEN_PTS, QUEEN_CAP, seating, init, nextSeat, teamOf, myColor, stroke, pass, cleanTo};
  root.CARROM_RULES = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof window !== 'undefined' ? window : globalThis);
