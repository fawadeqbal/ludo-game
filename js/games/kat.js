// Kat (کاٹ), the game the world calls Nine Men's Morris (also Mill, Merels or Mühle). The fourth game in Game Night.
// Two players. Place your pieces, then move them along the lines. Three in a row is a mill (a "kat") and takes one of
// the other player's pieces. Bring them down to two pieces, or leave them with no move, to win.
//
// The rules engine below is the one the server runs too: supabase/migrations/0055_kat.sql checks every move with the
// same board, the same mills and the same win and draw checks. Change one and you must change the other
// (tests/kat-parity.js plays random games through both and fails on any difference).
window.GAMES = window.GAMES || {};
{
// ---------- the boards ----------
// Points are numbered ring by ring, from the outside in, clockwise from the top-left corner (8 to a ring):
// 0 top-left, 1 top-middle, 2 top-right, 3 right-middle, 4 bottom-right, 5 bottom-middle, 6 bottom-left, 7 left-middle.
// Three men's morris is a 3 x 3 grid instead, numbered row by row.
function ringBoard(rings, lo, step, corners) {
  const pts = [], adj = [], mills = [];
  for (let r = 0; r < rings; r++) {
    const a = lo + step * r, b = 1000 - a, m = 500;
    pts.push([a, a], [m, a], [b, a], [b, m], [b, b], [m, b], [a, b], [a, m]);
  }
  const n = rings * 8;
  for (let i = 0; i < n; i++) adj.push([]);
  const link = (i, j) => { adj[i].push(j); adj[j].push(i); };
  for (let r = 0; r < rings; r++) for (let k = 0; k < 8; k++) link(r * 8 + k, r * 8 + (k + 1) % 8);
  for (let r = 0; r + 1 < rings; r++) for (let k = 0; k < 8; k++) if (k % 2 || corners) link(r * 8 + k, (r + 1) * 8 + k);
  for (let r = 0; r < rings; r++) for (let k = 0; k < 8; k += 2) mills.push([r * 8 + k, r * 8 + k + 1, r * 8 + (k + 2) % 8]);
  if (rings === 3) for (let k = 0; k < 8; k++) if (k % 2 || corners) mills.push([k, 8 + k, 16 + k]);
  adj.forEach(a => a.sort((x, y) => x - y));
  return {pts, adj, mills};
}
function gridBoard() {
  const c = [150, 500, 850], pts = [];
  for (let r = 0; r < 3; r++) for (let k = 0; k < 3; k++) pts.push([c[k], c[r]]);
  const mills = [[0, 1, 2], [3, 4, 5], [6, 7, 8], [0, 3, 6], [1, 4, 7], [2, 5, 8], [0, 4, 8], [2, 4, 6]];
  const adj = pts.map(() => []);
  mills.forEach(([a, b, c2]) => { adj[a].push(b); adj[b].push(a, c2); adj[c2].push(b); });
  adj.forEach(a => a.sort((x, y) => x - y));
  return {pts, adj, mills};
}
const BOARDS = {
  3: {...gridBoard(), pieces: 3, name: 'Three men\'s morris', short: '3 pieces'},
  6: {...ringBoard(2, 110, 210, false), pieces: 6, name: 'Six men\'s morris', short: '6 pieces'},
  9: {...ringBoard(3, 90, 140, false), pieces: 9, name: 'Nine men\'s morris', short: '9 pieces'},
  12: {...ringBoard(3, 90, 140, true), pieces: 12, name: 'Twelve men\'s morris', short: '12 pieces'}
};
for (const g of Object.values(BOARDS)) {
  g.n = g.pts.length;
  g.at = g.pts.map((_, i) => g.mills.filter(m => m.includes(i)));   // the mills through each point
  g.lines = [];
  g.adj.forEach((a, i) => a.forEach(j => { if (j > i) g.lines.push([i, j]); }));
}

// ---------- rules ----------
// v: board (3, 6, 9 or 12 pieces). fly: with three pieces left you may jump anywhere. take: which pieces a mill may
// take (protect: not from a mill unless all are in mills; always: any piece; strict: never from a mill).
// dbl: 2 takes a piece for each mill closed at once. quiet: a draw after this many moves without a capture (0 off).
// timer: seconds a move (0 off).
const TIMERS = [0, 20, 30, 45, 60], QUIETS = [0, 30, 50, 100];
function clean(r = {}) {
  const v = [3, 6, 9, 12].includes(+r.v) ? +r.v : 9;
  const out = {v, fly: v === 3 ? false : r.fly == null ? v !== 6 : r.fly === true || r.fly === 'true',
    take: v === 3 ? 'protect' : ['protect', 'always', 'strict'].includes(r.take) ? r.take : 'protect',
    dbl: v === 3 ? 1 : +r.dbl === 2 ? 2 : 1,
    quiet: QUIETS.includes(+r.quiet) && r.quiet != null ? +r.quiet : 50,
    timer: TIMERS.includes(+r.timer) && r.timer != null ? +r.timer : 30};
  return out;
}

// ---------- the engine ----------
// A position: {b: one character a point ('0' empty, '1' light, '2' dark), h: [light in hand, dark in hand],
// t: 1 or 2 (whose move), q: moves in a row without a capture, n: moves made}. Light always moves first.
const E = {
  boards: BOARDS, clean,
  start(r) { const g = BOARDS[r.v]; return {b: '0'.repeat(g.n), h: [g.pieces, g.pieces], t: 1, q: 0, n: 0}; },
  count(b, c) { let k = 0; for (const x of b) if (x === String(c)) k++; return k; },
  millsAt(g, b, i, c) { c = String(c); return g.at[i].filter(m => m.every(j => b[j] === c)).length; },
  inMill(g, b, i) { return b[i] !== '0' && E.millsAt(g, b, i, b[i]) > 0; },
  // The pieces of colour c that a mill may take now.
  takeable(g, b, c, take) {
    const all = []; for (let i = 0; i < g.n; i++) if (b[i] === String(c)) all.push(i);
    if (take === 'always') return all;
    const free = all.filter(i => !E.inMill(g, b, i));
    return free.length || take === 'strict' ? free : all;
  },
  flying(r, b, h, c) { return r.v !== 3 && r.fly && h[c - 1] === 0 && E.count(b, c) === 3; },
  // Every legal step for the player to move, as {f: from (-1 when placing), t: to}. No takes yet.
  steps(r, p) {
    const g = BOARDS[r.v], c = String(p.t), out = [];
    if (p.h[p.t - 1] > 0) {
      for (let i = 0; i < g.n; i++) if (p.b[i] === '0' && !(r.v === 3 && p.n === 0 && i === 4)) out.push({f: -1, t: i});
      return out;
    }
    const fly = E.flying(r, p.b, p.h, p.t);
    for (let i = 0; i < g.n; i++) {
      if (p.b[i] !== c) continue;
      const to = fly ? [...Array(g.n).keys()] : g.adj[i];
      for (const j of to) if (p.b[j] === '0') out.push({f: i, t: j});
    }
    return out;
  },
  // Play move m ({f, t, x: [points taken]}) on position p. hist counts the positions seen so far this game (by key),
  // for the threefold repetition draw. Returns {p: the new position, m: mills closed, x: pieces taken, end, win, key}
  // or throws with a message when the move isn't legal. end: 'two' (down to two pieces), 'block' (no move),
  // 'mill3' (three men's morris: a mill wins), 'full' (twelve men: the board filled up), 'rep', 'quiet'.
  play(r, p, m, hist = {}) {
    const g = BOARDS[r.v], c = p.t, o = 3 - c, C = String(c), b = p.b.split(''), h = p.h.slice();
    const t = Number(m.t), f = m.f == null ? -1 : Number(m.f);
    if (!Number.isInteger(t) || t < 0 || t >= g.n || b[t] !== '0') throw new Error('Choose an empty point');
    if (h[c - 1] > 0) {
      if (f !== -1) throw new Error('Place all your pieces first');
      if (r.v === 3 && p.n === 0 && t === 4) throw new Error('The first piece can\'t go in the middle');
      h[c - 1]--;
    } else {
      if (!Number.isInteger(f) || f < 0 || f >= g.n || b[f] !== C) throw new Error('Choose one of your pieces');
      if (!E.flying(r, p.b, p.h, c) && !g.adj[f].includes(t)) throw new Error('Move along a line to the next point');
      b[f] = '0';
    }
    b[t] = C;
    const mills = E.millsAt(g, b, t, c), took = [];
    let end = null, win = 0;
    if (r.v === 3) { if (mills) { end = 'mill3'; win = c; } }
    else {
      const want = mills ? (r.dbl === 2 ? mills : 1) : 0, xs = (m.x || []).map(Number);
      for (let k = 0; k < want; k++) {
        const can = E.takeable(g, b.join(''), o, r.take);
        if (!can.length) break;
        if (!can.includes(xs[k])) throw new Error(k ? 'Choose another piece to take' : 'Choose a piece to take');
        b[xs[k]] = '0'; took.push(xs[k]);
      }
      if (xs.length !== took.length) throw new Error('That takes too many pieces');
    }
    const bs = b.join(''), moving = p.h[0] === 0 && p.h[1] === 0;
    const np = {b: bs, h, t: o, q: took.length ? 0 : moving ? p.q + 1 : 0, n: p.n + 1};
    const key = h[0] === 0 && h[1] === 0 ? bs + o : null;
    if (!end) {
      if (r.v !== 3 && E.count(bs, o) + h[o - 1] < 3) { end = 'two'; win = c; }
      else if (h[0] === 0 && h[1] === 0 && !bs.includes('0')) end = 'full';
      else if (!E.steps(r, np).length) { end = 'block'; win = c; }
      else if (key && (hist[key] || 0) + 1 >= 3) end = 'rep';
      else if (r.quiet && np.q >= r.quiet) end = 'quiet';
    }
    return {p: np, m: mills, x: took, end, win, key};
  },
  // Every full move (with its takes) from position p.
  moves(r, p) {
    const g = BOARDS[r.v], out = [];
    for (const s of E.steps(r, p)) {
      const b = p.b.split(''); if (s.f >= 0) b[s.f] = '0'; b[s.t] = String(p.t);
      const mills = r.v === 3 ? 0 : E.millsAt(g, b, s.t, p.t);
      const want = mills ? (r.dbl === 2 ? mills : 1) : 0;
      const go = (bb, xs) => {
        if (xs.length === want) return out.push({f: s.f, t: s.t, x: xs});
        const can = E.takeable(g, bb.join(''), 3 - p.t, r.take);
        if (!can.length) return out.push({f: s.f, t: s.t, x: xs});
        for (const i of can) { const nb = bb.slice(); nb[i] = '0'; go(nb, [...xs, i]); }
      };
      go(b, []);
    }
    return out;
  }
};

// ---------- the computer player ----------
// A short look-ahead (alpha-beta) with a simple score: pieces, open two-in-a-rows, mills ready to close and room to move.
function evalPos(r, p, me) {
  const g = BOARDS[r.v], op = 3 - me, M = String(me), O = String(op);
  const pc = E.count(p.b, me) + p.h[me - 1], po = E.count(p.b, op) + p.h[op - 1];
  let s = (pc - po) * 100;
  for (const m of g.mills) {
    let a = 0, z = 0, e = 0;
    for (const j of m) { if (p.b[j] === M) a++; else if (p.b[j] === O) z++; else e++; }
    if (a === 2 && e === 1) s += 14; if (z === 2 && e === 1) s -= 16;
    if (a === 3) s += 6; if (z === 3) s -= 6;
  }
  if (p.h[0] === 0 && p.h[1] === 0) {
    const mob = t => E.steps(r, {...p, t}).length;
    s += (mob(me) - mob(op)) * 3;
  }
  return s;
}
function search(r, p, depth, a, b, me, hist, budget) {
  budget.n++;
  const list = E.moves(r, p);
  if (!list.length) return p.t === me ? -9000 : 9000;
  if (depth === 0 || budget.n > budget.max) return evalPos(r, p, me);
  let best = p.t === me ? -Infinity : Infinity;
  for (const m of order(r, p, list)) {
    let o; try { o = E.play(r, p, m, hist); } catch (e) { continue; }
    let v;
    if (o.end) v = o.win === me ? 9000 + depth : o.win ? -9000 - depth : (evalPos(r, o.p, me) > 150 ? -50 : 0);
    else {
      const h2 = o.key ? {...hist, [o.key]: (hist[o.key] || 0) + 1} : hist;
      v = search(r, o.p, depth - 1, a, b, me, h2, budget);
    }
    if (p.t === me) { if (v > best) best = v; if (best > a) a = best; }
    else { if (v < best) best = v; if (best < b) b = best; }
    if (a >= b) break;
  }
  return best;
}
// Moves that close a mill first, then moves that block one, so the search cuts more.
function order(r, p, list) {
  const g = BOARDS[r.v], o = String(3 - p.t);
  const score = m => (m.x.length ? 100 : 0) + (g.at[m.t].some(ml => ml.filter(j => p.b[j] === o).length === 2) ? 40 : 0);
  return list.map(m => [score(m) + Math.random(), m]).sort((x, y) => y[0] - x[0]).map(x => x[1]);
}
// level: 1 easy, 2 medium, 3 hard.
function bestMove(r, p, hist = {}, level = 2) {
  const list = E.moves(r, p); if (!list.length) return null;
  if (level === 1 && Math.random() < .45) {
    const closing = list.filter(m => m.x.length || (r.v === 3 && BOARDS[3].at[m.t].length && E.play(r, p, m, hist).end === 'mill3'));
    return (closing.length && Math.random() < .6 ? closing : list)[Math.floor(Math.random() * (closing.length && Math.random() < .6 ? closing.length : list.length))] || list[0];
  }
  const depth = level === 1 ? 1 : level === 2 ? 2 : (r.v === 3 ? 6 : 4), budget = {n: 0, max: level === 3 ? 60000 : 8000};
  let best = null, bv = -Infinity;
  for (const m of order(r, p, list)) {
    let o; try { o = E.play(r, p, m, hist); } catch (e) { continue; }
    let v;
    if (o.end) v = o.win === p.t ? 99999 : o.win ? -99999 : (evalPos(r, o.p, p.t) > 150 ? -50 : 0);
    else v = search(r, o.p, depth - 1, -Infinity, Infinity, p.t, o.key ? {...hist, [o.key]: (hist[o.key] || 0) + 1} : hist, budget);
    if (level === 2) v += Math.random() * 12;
    if (v > bv) { bv = v; best = m; }
  }
  return best || list[0];
}
E.bestMove = bestMove;

// The position after the newest move this round, or the start. The server writes the same fields into every move.
function posOf(ctx) {
  const room = ctx.room, r = clean(room.rules), l = ctx.last;
  if (l && l.round === room.round && l.data && typeof l.data.b === 'string') {
    const d = l.data;
    return {b: d.b, h: d.h, t: d.t || 1, q: d.q || 0, n: d.n || 0, w: d.w ?? room.state?.w ?? room.turn_seat, end: d.end, win: d.win};
  }
  return {...E.start(r), w: room.state?.w ?? room.turn_seat};
}
const colorOf = (pos, seat) => seat === pos.w ? 1 : 2;

if (typeof document === 'undefined') { window.GAMES.kat = {id: 'kat', engine: E}; } else {
// ---------- the screen ----------
const $ = (s, r = document) => r.querySelector(s);
const H = e => ({set innerHTML(v) { if (e && e.__h !== v) { e.__h = v; e.innerHTML = v; } }});
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({'&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'}[c]));
const fast = () => matchMedia('(prefers-reduced-motion: reduce)').matches;
// A replay can run the animations slower or faster (js/cpu.js); everything else plays at 1.
const pace = ms => ms * (window.CPU && CPU.pace ? CPU.pace() : 1);
const sleep = ms => new Promise(r => setTimeout(r, fast() ? Math.min(ms, 60) : pace(ms)));
const ease = t => t < .5 ? 2 * t * t : 1 - Math.pow(-2 * t + 2, 2) / 2;
const NAMES = {1: 'Light', 2: 'Dark'};
const END_TEXT = {two: 'down to two pieces', block: 'no move left', mill3: 'three in a row', full: 'the board filled up',
  rep: 'the same position three times', quiet: 'too many moves without a capture', agree: 'agreed a draw', left: 'the other player left'};
let view = null;

const SVG = {
  smile: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="9"/><path d="M8.5 14.5a4.5 4.5 0 0 0 7 0"/><path d="M9 9.5h.01M15 9.5h.01"/></svg>',
  menu: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" aria-hidden="true"><path d="M4 7h16M4 12h16M4 17h16"/></svg>',
  back: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round"><path d="M15 5l-7 7 7 7"/></svg>',
  trophy: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M8 21h8M12 17v4M7 4h10v5a5 5 0 0 1-10 0z"/><path d="M17 5h3v2a3 3 0 0 1-3 3M7 5H4v2a3 3 0 0 0 3 3"/></svg>',
  flag: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M5 21V4M5 4h11l-2 4 2 4H5"/></svg>',
  hand: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M7 11V6.5a1.5 1.5 0 0 1 3 0V11M10 10V5a1.5 1.5 0 0 1 3 0v5M13 10.5V6a1.5 1.5 0 0 1 3 0v6.5"/><path d="M16 9.5a1.5 1.5 0 0 1 3 0V14a7 7 0 0 1-7 7h-.5a6 6 0 0 1-5-2.7L4 14.5a1.6 1.6 0 0 1 2.6-1.9L8 14"/></svg>'
};

// A piece, drawn at 0,0 (the board is 1000 x 1000). The colours come from the Kat set (css/kat.css).
const piece = (c, r) => `<circle r="${r}" class="kpb"/><circle r="${r}" class="kp${c}"/><circle r="${r * .62}" class="kpr kpr${c}"/><ellipse cx="${-r * .28}" cy="${-r * .34}" rx="${r * .36}" ry="${r * .22}" class="kpl"/>`;
const pieceSvg = (c, size = 1) => `<svg class="kpc" viewBox="-50 -50 100 100" aria-hidden="true" style="--s:${size}">${piece(c, 44)}</svg>`;
function boardSvg(r) {
  const g = BOARDS[r.v], pr = r.v === 3 ? 92 : r.v === 6 ? 54 : 44;
  const P = i => g.pts[i];
  const lines = g.lines.map(([a, b]) => `M${P(a)[0]} ${P(a)[1]}L${P(b)[0]} ${P(b)[1]}`).join('');
  return `<svg class="ksvg" viewBox="0 0 1000 1000" role="img" aria-label="${esc(g.name)} board">
    <defs><filter id="kSh" x="-30%" y="-30%" width="160%" height="170%"><feDropShadow dx="0" dy="7" stdDeviation="6" flood-opacity=".45"/></filter>
      <pattern id="kGrain" width="120" height="40" patternUnits="userSpaceOnUse"><path d="M0 10Q30 4 60 11T120 9M0 26Q40 20 80 28T120 25M0 36Q30 33 60 37T120 35" fill="none" class="kgr"/></pattern></defs>
    <rect x="8" y="8" width="984" height="984" rx="46" class="kbd"/><rect x="8" y="8" width="984" height="984" rx="46" fill="url(#kGrain)" class="kgrain"/>
    <rect x="22" y="22" width="956" height="956" rx="36" class="kin"/>
    <path d="${lines}" class="kln kls"/><path d="${lines}" class="kln"/>
    ${g.pts.map(([x, y]) => `<circle cx="${x}" cy="${y}" r="${pr * .3}" class="kdot"/>`).join('')}
    <g id="kmk"></g><g id="khi"></g><g id="kpcs"></g><g id="ktap">${g.pts.map(([x, y], i) => `<circle cx="${x}" cy="${y}" r="${Math.min(pr * 1.45, 80)}" data-i="${i}" class="ktap"/>`).join('')}</g></svg>`;
}

// ---------- rules text ----------
function rulesSummary(rr) {
  const r = clean(rr), g = BOARDS[r.v];
  const bits = [g.name];
  if (r.v !== 3) {
    bits.push(r.fly ? 'flying at 3' : 'no flying');
    if (r.take !== 'protect') bits.push(r.take === 'always' ? 'take any piece' : 'never from a mill');
    if (r.dbl === 2) bits.push('double mill takes 2');
  }
  if (r.timer) bits.push(r.timer + 's moves');
  return bits.join(' · ');
}
function rulesHtml(rr = {}) {
  const r = clean(rr), g = BOARDS[r.v];
  if (r.v === 3) return `<ul class="rules">
    <li><em>Goal</em><span>Get your 3 pieces in a row, across, down or corner to corner.</span></li>
    <li><em>Place</em><span>Take turns placing your 3 pieces on empty points. The very first piece can't go in the middle.</span></li>
    <li><em>Move</em><span>Then slide one piece along a line to the next empty point. No jumping.</span></li>
    <li><em>Stuck</em><span>If you can't move, you lose. The same position three times${r.quiet ? ` or ${r.quiet} moves with no winner` : ''} is a draw.</span></li></ul>`;
  return `<ul class="rules">
    <li><em>Goal</em><span>Take the other player's pieces until they have only 2, or leave them with no move.</span></li>
    <li><em>Place</em><span>Light goes first. Take turns placing your ${g.pieces} pieces on any empty point.</span></li>
    <li><em>Kat</em><span>Three of your pieces in a row along a line is a mill, a <b>kat</b>. Each new kat takes one of their pieces${r.dbl === 2 ? ', and closing two at once takes two' : ''}.</span></li>
    <li><em>Take</em><span>${r.take === 'always' ? 'You may take any of their pieces, even one in a mill.' : r.take === 'strict' ? 'You may never take a piece that sits in a mill. If all of theirs do, you take nothing.' : 'You may not take a piece that sits in a mill, unless all of their pieces do.'}</span></li>
    <li><em>Move</em><span>Once all pieces are placed, slide one piece along a line to the next empty point. Open a mill and close it again to take another piece.</span></li>
    ${r.fly ? '<li><em>Fly</em><span>With only 3 pieces left, your pieces may jump to any empty point.</span></li>' : ''}
    ${r.v === 12 ? '<li><em>Corners</em><span>The diagonal lines count too: you can move along them and make mills on them. If the board fills up while placing, the game is a draw.</span></li>' : ''}
    <li><em>Draw</em><span>The same position three times${r.quiet ? `, or ${r.quiet} moves in a row with no piece taken,` : ''} is a draw. You can also offer a draw.</span></li></ul>`;
}
function rulesEditor(rr) {
  const r = clean(rr);
  const seg = (k, opts) => `<div class="seg" role="group">${opts.map(([v, l]) => `<button type="button" data-k="${k}" data-v="${v}" aria-pressed="${String(r[k]) === String(v)}">${l}</button>`).join('')}</div>`;
  const chips = (k, opts) => `<div class="chips">${opts.map(([v, l]) => `<button type="button" data-k="${k}" data-v="${v}" aria-pressed="${String(r[k]) === String(v)}">${l}</button>`).join('')}</div>`;
  return `<div class="field"><b>Board</b>${chips('v', [[9, 'Nine (classic)'], [12, 'Twelve'], [6, 'Six'], [3, 'Three']])}<small class="muted">${esc(BOARDS[r.v].name)}: ${BOARDS[r.v].pieces} pieces each${r.v === 12 ? ', with diagonal lines' : ''}.</small></div>
  ${r.v === 3 ? '' : `<div class="field"><b>With 3 pieces left</b>${seg('fly', [[true, 'Fly anywhere'], [false, 'Keep sliding']])}</div>
  <div class="field"><b>A kat may take</b>${chips('take', [['protect', 'Not from a mill'], ['always', 'Any piece'], ['strict', 'Never from a mill']])}</div>
  <div class="field"><b>Two kats at once</b>${seg('dbl', [[1, 'Take 1'], [2, 'Take 2']])}</div>`}
  <div class="field"><b>Draw after moves with no capture</b>${chips('quiet', QUIETS.map(q => [q, q ? q : 'Off']))}</div>
  <div class="field"><b>Move timer</b>${chips('timer', TIMERS.map(t => [t, t ? t + 's' : 'Off']))}</div>`;
}
function bindRulesEditor(root, rules, onChange) {
  let r = clean(rules);
  const draw = () => { root.innerHTML = rulesEditor(r); };
  draw();
  root.onclick = e => {
    const b = e.target.closest('button[data-k]'); if (!b) return;
    const k = b.dataset.k, v = b.dataset.v;
    const n = {...r, [k]: k === 'fly' ? v === 'true' : k === 'take' ? v : +v};
    if (k === 'v') { n.fly = +v !== 6; }
    r = clean(n); draw(); onChange({...r});
  };
}

// ---------- results ----------
const listOf = p => (p.state && p.state.results) || p.results || [];
function stats(list) {
  return {moves: list.length, kats: list.filter(m => m.m).length, took: list.reduce((a, m) => a + (m.x ? m.x.length : 0), 0),
    fly: list.filter(m => m.fly).length};
}
function resultChips(p) {
  const s = stats(listOf(p));
  return s.moves ? `<div class="rs krs"><span>${pieceSvg(1, .9)} ${s.moves} moves</span><span>✂️ ${s.took} taken</span></div>` : '';
}
// A win scores 2. When the other player leaves, the game ends with no score and the one who stayed is first.
const won = p => p.score >= 2 || (p.rank === 1 && !p.score && !p.forfeit);
function podiumNote(p) {
  const s = stats(listOf(p));
  return won(p) ? `Won · took ${s.took}` : p.score === 1 ? `Draw · took ${s.took}` : `Took ${s.took} · ${s.moves} moves`;
}
const ptName = (v, i) => {
  if (v === 3) return 'abc'[i % 3] + (3 - Math.floor(i / 3));
  const g = BOARDS[v], [x, y] = g.pts[i], xs = [...new Set(g.pts.map(q => q[0]))].sort((a, b) => a - b), ys = [...new Set(g.pts.map(q => q[1]))].sort((a, b) => a - b);
  return 'abcdefg'[xs.indexOf(x)] + (ys.length - ys.indexOf(y));
};
function scorecard(gm) {
  const v = clean(gm.rules).v;
  return `<h3 class="sech">Every move</h3><div class="pcards">${gm.players.map(p => {
    const list = p.results || [], s = stats(list);
    return `<section class="pcard${p.rank === 1 ? ' win' : ''}"><div class="ph">${GN.av(p.seat, p.name, p.user_id)}<div class="grow"><b>${esc(p.name)}</b><div class="small muted">${p.forfeit ? 'Left the game' : won(p) ? 'Won' : p.score === 1 ? 'Draw' : 'Lost'}</div></div><span class="tot">${s.took}</span></div>
    <div class="stats">${[['Moves', s.moves], ['Kats', s.kats], ['Taken', s.took]].map(([k, x]) => `<div><b>${x}</b><span>${k}</span></div>`).join('')}</div>
    <ol class="rlist kml">${list.map(m => `<li class="${m.x && m.x.length ? 'kat' : ''}"><span class="rr">${m.f >= 0 ? ptName(v, m.f) + '<em>→</em>' : '<em>+</em>'}${ptName(v, m.t)}${m.x && m.x.length ? `<em>✂</em>${m.x.map(i => ptName(v, i)).join(', ')}` : ''}</span>${m.auto ? '<small>Timer</small>' : ''}</li>`).join('') || '<li class="na">No moves</li>'}</ol></section>`;
  }).join('')}</div>`;
}

// ---------- the game screen ----------
function say(html, cls = '') {
  if (!view) return;
  const m = $('#kmsg', view.el); if (!m) return;
  const c = 'skmsg kmsg ' + cls + (html ? '' : ' empty'), h = html || '&nbsp;';
  if (m.className !== c) m.className = c;
  if (m._h !== h) { m._h = h; m.innerHTML = h; }
}
function fx(html, cls, ms = 1500) {
  if (!view) return;
  const f = $('#kfx', view.el); if (!f) return;
  const d = document.createElement('div'); d.className = 'pop ' + cls; d.innerHTML = html; f.appendChild(d);
  setTimeout(() => d.remove(), ms);
}
function banner(title, sub, mine) {
  if (!view) return;
  const g = $('.gs', view.el); if (!g) return;
  g.querySelectorAll('.tb').forEach(x => x.remove());
  const d = document.createElement('div'); d.className = 'tb' + (mine ? ' mine' : '');
  d.innerHTML = `<div><b>${title}</b>${sub ? `<span>${sub}</span>` : ''}</div>`; g.appendChild(d);
  setTimeout(() => d.remove(), 1700);
}
function fit() {
  if (!view) return;
  const w = $('#karea', view.el), b = $('#kboard', view.el); if (!w || !b) return;
  const cs = getComputedStyle(w), extra = [...w.children].filter(x => x !== b).reduce((a, x) => a + x.offsetHeight + 8, 0);
  const s = Math.floor(Math.min(w.clientWidth - parseFloat(cs.paddingLeft) - parseFloat(cs.paddingRight), w.clientHeight - extra));
  b.style.width = b.style.height = Math.max(220, Math.min(720, s)) + 'px';
}

// Who sits where: the player at the bottom of the screen is you (or, watching, the light player).
function sides(ctx, pos) {
  const ps = [...ctx.players].sort((a, b) => a.seat - b.seat);
  const light = ps.find(p => p.seat === pos.w) || ps[0], dark = ps.find(p => p !== light) || null;
  const me = ctx.hotseat ? null : ctx.players.find(p => p.user_id === ctx.me);
  const bottom = me || (ctx.hotseat ? (ps.find(p => p.seat === ctx.room.turn_seat) || light) : light);
  return {light, dark, bottom, top: bottom === light ? dark : light};
}
const nameFor = (ctx, p) => !p ? 'Waiting' : (!ctx.hotseat && p.user_id === ctx.me) ? 'You' : esc(p.name);

function tray(ctx, pos, p, where) {
  if (!p) return '';
  const c = colorOf(pos, p.seat), g = BOARDS[clean(ctx.room.rules).v], on = !pos.end && ctx.room.status === 'playing' && p.seat === ctx.room.turn_seat;
  const hand = pos.h[c - 1], board = E.count(pos.b, c), lost = g.pieces - hand - board;
  const fly = E.flying(clean(ctx.room.rules), pos.b, pos.h, c);
  return `<div class="ktray ${where}${on ? ' on' : ''}" data-c="${c}">
    <div class="kwho">${GN.av(p.seat, p.name, p.user_id)}<div><b>${nameFor(ctx, p)}</b><span>${NAMES[c]}${fly ? ' · flying' : ''}</span></div>${where === 'bot' ? '<span class="sktime ktime" id="ktime" hidden></span>' : ''}</div>
    <div class="khand" aria-label="${hand} in hand">${Array.from({length: hand}, (_, i) => `<i style="--i:${i}">${pieceSvg(c)}</i>`).join('')}</div>
    <div class="klost" aria-label="${lost} taken">${lost ? `<span>✂ ${lost}</span>` : ''}</div></div>`;
}
function scoreboard(ctx) {
  const pos = posOf(ctx), s = sides(ctx, pos), r = clean(ctx.room.rules), g = BOARDS[r.v];
  return [s.light, s.dark].filter(Boolean).map(p => {
    const c = colorOf(pos, p.seat), on = ctx.room.status === 'playing' && p.seat === ctx.room.turn_seat, st = stats(listOf(p));
    return `<div class="pl${on ? ' on' : ''}"><div class="tp">${GN.av(p.seat, p.name, p.user_id)}<span class="nm">${esc(p.name)}${p.user_id === ctx.me && !ctx.hotseat ? ' (you)' : ''}</span><span class="tot">${E.count(pos.b, c) + pos.h[c - 1]}</span></div>
    <div class="sub">${pieceSvg(c, .9)} ${NAMES[c]} · ${pos.h[c - 1]} to place · ${E.count(pos.b, c)} on the board</div>
    <div class="bar"><i style="width:${Math.round((E.count(pos.b, c) + pos.h[c - 1]) / g.pieces * 100)}%"></i></div>
    <div class="rs krs"><span>Kats ${st.kats}</span><span>Taken ${st.took}</span><span>Moves ${st.moves}</span></div></div>`;
  }).join('');
}

function strip(ctx) {
  const pos = posOf(ctx), g = BOARDS[clean(ctx.room.rules).v];
  return [...ctx.players].sort((a, b) => colorOf(pos, a.seat) - colorOf(pos, b.seat)).map(p => {
    const c = colorOf(pos, p.seat), left = E.count(pos.b, c) + pos.h[c - 1];
    return `<div class="sp${p.seat === ctx.room.turn_seat ? ' on' : ''}${p.user_id === ctx.me ? ' me' : ''}" style="--p:${Math.round(left / g.pieces * 100)}"><div class="ring">${GN.av(p.seat, p.name, p.user_id)}<i class="pc kpcc">${pieceSvg(c)}</i></div><b>${nameFor(ctx, p)}</b><span>${left} left</span></div>`;
  }).join('');
}

function mount(el, ctx) {
  const {room} = ctx, r = clean(room.rules);
  document.body.classList.add('ingame');
  el.innerHTML = `<div class="gs kat">
    <header class="gbar"><a class="gb" href="${ctx.back || '#/'}" aria-label="${ctx.back ? 'Back' : 'Back to the menu'}">${SVG.back}</a>
      <div class="gt"><b>${esc(room.name)}</b><span>Kat · ${esc(BOARDS[r.v].name)}${ctx.replay ? ' · Replay' : ctx.watch ? ' · Watching live' : room.match_id ? ' · Tournament match' : room.id === 'cpu' ? (ctx.hotseat ? ' · Two players, one phone' : ' · Practice vs computer') : ' · Room ' + esc(room.code)}</span></div>
      <button class="gb sco" id="gsc" type="button" aria-label="Scores">${SVG.trophy}</button><button class="gb" id="gmn" type="button" aria-label="Menu" aria-haspopup="dialog">${SVG.menu}</button></header>
    <div class="strip" id="strip"></div>
    ${GN.rstrip ? GN.rstrip(ctx, SVG.smile) : ''}
    <section class="skarea karea" id="karea">
      <div id="ktop"></div>
      <div class="kboard" id="kboard"><div class="kin2">${boardSvg(r)}<div class="fx" id="kfx" aria-hidden="true"></div></div></div>
      <div id="kbot"></div>
      <div class="skmsg kmsg" id="kmsg"></div>
    </section>
    <footer class="hud khud${ctx.watch ? ' watching' : ''}">${ctx.replay ? '<div class="rpbar" id="rpbar"></div>' : ctx.watch ? `<div class="cheers" role="group" aria-label="Cheer the players">${ctx.cheers.map(c => `<button type="button" data-cheer="${c}" aria-label="Send ${c}">${c}</button>`).join('')}</div>` : ''}
      <div class="khint" id="khint"></div><div class="hr" id="hr"></div></footer>
    <aside class="side"><h3>Kat</h3><div class="rl">${esc(rulesSummary(room.rules))}</div><div class="sb" id="sb"></div>
      <details class="krules"><summary>How to play</summary>${rulesHtml(room.rules)}</details></aside>
  </div>`;
  const pos = posOf(ctx);
  view = {el, ctx, r, g: BOARDS[r.v], pos, shown: pos.b, sel: -1, pend: null, anim: false, timer: null, ro: null, turnSeat: room.turn_seat, lastId: ctx.last && ctx.last.round === room.round ? ctx.last.id : 0, drawSeen: null};
  drawPieces(pos.b);
  el.onclick = e => {
    const t = e.target.closest('[data-i]');
    if (t && t.closest('#ktap')) return tap(+t.dataset.i);
    const b = e.target.closest('button'); if (!b) return;
    if (b.id === 'skip') view.ctx.onSkip();
    if (b.id === 'kundo') return undo();
    if (b.id === 'kdraw') return offerDraw(b);
    if (b.id === 'kyes') return view.ctx.onDraw && view.ctx.onDraw('accept');
    if (b.id === 'kno') return view.ctx.onDraw && view.ctx.onDraw('decline');
    if (b.id === 'kresign') return resign(b);
    if (b.dataset.cheer) { view.ctx.onCheer(b.dataset.cheer); b.classList.remove('pop'); void b.offsetWidth; b.classList.add('pop'); }
    if (b.id === 'gmn') GN.gameOpts(view.ctx);
    if (b.id === 'gem' && view.ctx.onEmote) view.ctx.onEmote(b);
    if (b.id === 'gsc' || b.id === 'gsc2') view.sheet = GN.sheet(`<h2>Kat</h2><p class="lead">${esc(rulesSummary(view.ctx.room.rules))}</p><div class="sb" id="ssb">${scoreboard(view.ctx)}</div><h3>How to play</h3>${rulesHtml(view.ctx.room.rules)}`);
  };
  if ('ResizeObserver' in window) { view.ro = new ResizeObserver(fit); view.ro.observe($('#karea', el)); }
  addEventListener('resize', fit);
  view.timer = setInterval(clock, 250);
  update(ctx);
  fit();
  const cur = ctx.players.find(p => p.seat === room.turn_seat);
  if (!pos.n && cur) setTimeout(() => banner('Kat!', `${nameFor(ctx, cur) === 'You' ? 'You go' : nameFor(ctx, cur) + ' goes'} first with Light`, cur.user_id === ctx.me || ctx.hotseat), 150);
}

// Pieces on the board: one <g> a point, moved with a transform.
function drawPieces(b) {
  if (!view) return;
  const g = view.g, layer = $('#kpcs', view.el), pr = view.r.v === 3 ? 92 : view.r.v === 6 ? 54 : 44;
  layer.innerHTML = [...b].map((c, i) => c === '0' ? '' : `<g class="kpc kc${c}" data-p="${i}" transform="translate(${g.pts[i][0]} ${g.pts[i][1]})" filter="url(#kSh)">${piece(c, pr)}</g>`).join('');
  view.shown = b;
}
const pieceAt = i => view && $(`#kpcs [data-p="${i}"]`, view.el);
function tween(ms, fn) {
  return new Promise(res => {
    if (fast()) { fn(1); return res(); }
    const t0 = performance.now();
    const len = pace(ms), step = now => { const t = Math.min(1, (now - t0) / len); fn(t); if (t < 1 && view) requestAnimationFrame(step); else res(); };
    requestAnimationFrame(step);
  });
}
// Slide (or, flying and placing, arc) a piece from a to b. a may be a point on the board or a spot off it.
async function glide(node, a, b, arc, ms = 320) {
  await tween(ms, t => {
    const e = ease(t), lift = arc ? Math.sin(Math.PI * t) * arc : 0;
    node.setAttribute('transform', `translate(${(a[0] + (b[0] - a[0]) * e).toFixed(1)} ${(a[1] + (b[1] - a[1]) * e - lift).toFixed(1)}) scale(${(1 + lift / 900).toFixed(3)})`);
  });
}
// The spot just off the board where a player's tray is (to fly a piece in from, or take one off to).
const offSpot = (bottom) => [500, bottom ? 1130 : -130];

async function showPlace(c, t, fromBottom) {
  const g = view.g, pr = view.r.v === 3 ? 92 : view.r.v === 6 ? 54 : 44, layer = $('#kpcs', view.el);
  const n = document.createElementNS('http://www.w3.org/2000/svg', 'g');
  n.setAttribute('class', `kpc kc${c} land`); n.dataset.p = t; n.setAttribute('filter', 'url(#kSh)'); n.innerHTML = piece(String(c), pr);
  layer.appendChild(n);
  await glide(n, offSpot(fromBottom), g.pts[t], 160, 380);
  GN.beep && GN.beep('ok');
}
async function showStep(f, t, fly) {
  const n = pieceAt(f); if (!n) return;
  n.dataset.p = t; n.classList.remove('sel');
  await glide(n, view.g.pts[f], view.g.pts[t], fly ? 140 : 0, fly ? 420 : 260);
  GN.beep && GN.beep('ok');
}
async function showTake(i, toBottom) {
  const n = pieceAt(i); if (!n) return;
  n.removeAttribute('data-p'); n.classList.add('gone');
  GN.beep && GN.beep('bust'); GN.buzz && GN.buzz(40);
  await glide(n, view.g.pts[i], offSpot(toBottom), 90, 420);
  n.remove();
}
function flashMills(b, t) {
  const g = view.g, c = b[t];
  const ms = g.at[t].filter(m => m.every(j => b[j] === c));
  $('#kmk', view.el).innerHTML = ms.map(m => { const [a, , z] = m.map(j => g.pts[j]); return `<path d="M${a[0]} ${a[1]}L${z[0]} ${z[1]}" class="kmill"/>`; }).join('');
  setTimeout(() => { if (view) $('#kmk', view.el).innerHTML = ''; }, 1500);
}

// ---------- tapping ----------
// Your turn: tap a point to place, or a piece then a point to move. Close a kat and the pieces you may take light up;
// tap one (or two). The move goes to the server only once it's complete.
function canPlay() { const c = view && view.ctx; return !!c && c.myTurn && !view.anim && !c.watch && c.room.status === 'playing' && !posOf(c).end; }
function legal() { return E.steps(view.r, view.pos); }
function tap(i) {
  if (!canPlay()) { if (view && !view.anim && view.ctx.room.status === 'playing' && !view.ctx.myTurn && !view.ctx.watch) GN.toast && GN.toast("It's not your turn yet"); return; }
  const p = view.pos, c = p.t;
  if (view.pend) {   // choosing what to take
    const can = E.takeable(view.g, view.pend.b, 3 - c, view.r.take);
    if (view.pend.t === i && !view.pend.x.length) return undo();
    if (!can.includes(i)) { GN.buzz && GN.buzz(20); say(can.length ? 'Tap one of their <b>glowing</b> pieces to take it' : '', 'mine'); return; }
    view.pend.x.push(i);
    const b = view.pend.b.split(''); b[i] = '0'; view.pend.b = b.join('');
    showTake(i, !isBottom(3 - c));
    if (view.pend.x.length < view.pend.want && E.takeable(view.g, view.pend.b, 3 - c, view.r.take).length) { marks(); say('Two kats! Take <b>one more</b> piece', 'good'); return; }
    return send();
  }
  const steps = legal();
  if (p.h[c - 1] > 0) {
    if (!steps.some(s => s.t === i)) { GN.buzz && GN.buzz(20); if (p.b[i] !== '0') say('Place on an <b>empty</b> point', 'warn'); else if (view.r.v === 3 && p.n === 0 && i === 4) say("The first piece can't go in the middle", 'warn'); return; }
    return begin({f: -1, t: i});
  }
  if (p.b[i] === String(c)) {
    if (!steps.some(s => s.f === i)) { GN.buzz && GN.buzz(20); say("That piece can't move. Try another", 'warn'); view.sel = -1; marks(); return; }
    view.sel = view.sel === i ? -1 : i; marks(); GN.beep && GN.beep('roll'); return;
  }
  if (view.sel >= 0 && steps.some(s => s.f === view.sel && s.t === i)) return begin({f: view.sel, t: i});
  if (view.sel >= 0) { GN.buzz && GN.buzz(20); say(E.flying(view.r, p.b, p.h, c) ? 'Pick an <b>empty</b> point' : 'Move along a line to the <b>next</b> point', 'warn'); }
}
const isBottom = c => { const s = sides(view.ctx, view.pos); return s.bottom && colorOf(view.pos, s.bottom.seat) === c; };
async function begin(s) {
  const p = view.pos, c = p.t, b = p.b.split('');
  if (s.f >= 0) b[s.f] = '0'; b[s.t] = String(c);
  const nb = b.join(''), mills = view.r.v === 3 ? 0 : E.millsAt(view.g, nb, s.t, c), want = mills ? (view.r.dbl === 2 ? mills : 1) : 0;
  view.pend = {f: s.f, t: s.t, x: [], b: nb, want};
  view.sel = -1; marks(); view.anim = true;
  if (s.f < 0) await showPlace(c, s.t, isBottom(c)); else await showStep(s.f, s.t, E.flying(view.r, p.b, p.h, c));
  if (!view) return;
  view.anim = false;
  if (want && E.takeable(view.g, nb, 3 - c, view.r.take).length) {
    flashMills(nb, s.t); fx('Kat!<small>Take a piece</small>', 'big6 kkat', 1100); GN.beep && GN.beep('six'); GN.buzz && GN.buzz([40, 30, 60]);
    say(`<b>Kat!</b> Tap one of their glowing pieces to take it`, 'good'); marks(); hint(); return;
  }
  if (view.r.v === 3 && E.millsAt(view.g, nb, s.t, c)) flashMills(nb, s.t);
  send();
}
function undo() {
  if (!view || !view.pend || view.pend.x.length || view.anim) return;
  view.pend = null; drawPieces(view.pos.b); marks(); hint(); say('', '');
}
function send() {
  const m = view.pend; if (!m) return;
  view.anim = true; marks(); hint();
  say('', '');
  view.ctx.onMove({f: m.f, t: m.t, x: m.x, from: view.lastId || 0});
}
// The glow on points you can use, and on pieces you can take.
function marks() {
  if (!view) return;
  const hi = $('#khi', view.el), g = view.g, pr = view.r.v === 3 ? 92 : view.r.v === 6 ? 54 : 44;
  view.el.querySelectorAll('#kpcs .kpc').forEach(n => n.classList.remove('sel', 'can', 'mov'));
  if (!canPlay() && !view.pend) { hi.innerHTML = ''; return; }
  const p = view.pos, c = p.t;
  if (view.pend) {
    if (view.pend.x.length < view.pend.want) E.takeable(g, view.pend.b, 3 - c, view.r.take).forEach(i => pieceAt(i)?.classList.add('can'));
    hi.innerHTML = ''; return;
  }
  const steps = legal();
  let to = [];
  if (p.h[c - 1] > 0) to = steps.map(s => s.t);
  else {
    [...new Set(steps.map(s => s.f))].forEach(i => pieceAt(i)?.classList.add('mov'));
    if (view.sel >= 0) { pieceAt(view.sel)?.classList.add('sel'); to = steps.filter(s => s.f === view.sel).map(s => s.t); }
  }
  const flyAll = to.length > 8;
  hi.innerHTML = to.map(i => `<circle cx="${g.pts[i][0]}" cy="${g.pts[i][1]}" r="${pr * (flyAll ? .45 : .6)}" class="kto${flyAll ? ' sm' : ''}"/>`).join('');
}
function hint() {
  if (!view) return;
  const c = view.ctx, p = view.pos, el = $('#khint', view.el);
  if (c.room.status !== 'playing' || p.end) { H(el).innerHTML = ''; return; }
  const cur = c.players.find(x => x.seat === c.room.turn_seat), mine = c.myTurn, col = p.t;
  let big, small;
  if (!mine) { big = `${cur ? nameFor(c, cur) : 'They'}'s turn`; small = c.watch ? NAMES[col] + ' to move' : 'Waiting for their move'; if (cur && nameFor(c, cur) === 'You') big = 'Your turn'; }
  else if (view.pend && view.pend.want > view.pend.x.length) { big = 'Take a piece'; small = view.pend.x.length ? 'One more' : 'Tap a glowing piece'; }
  else if (view.pend) { big = 'Sending…'; small = ''; }
  else if (p.h[col - 1] > 0) { big = 'Place a piece'; small = `${p.h[col - 1]} left to place`; }
  else if (E.flying(view.r, p.b, p.h, col)) { big = 'Fly a piece'; small = 'Jump to any empty point'; }
  else { big = view.sel >= 0 ? 'Pick a point' : 'Move a piece'; small = view.sel >= 0 ? 'Tap a glowing point' : 'Tap one of yours'; }
  H(el).innerHTML = `<div class="cmhint khb${mine ? ' mine' : ''}">${pieceSvg(col)}<div><b>${big}</b>${small ? `<span>${small}</span>` : ''}</div></div>${view.pend && !view.pend.x.length && view.pend.want ? `<button class="gb wide" id="kundo" type="button">Undo</button>` : ''}`;
}

function offerDraw(b) {
  const c = view.ctx; if (!c.onDraw) return;
  if (b.dataset.sure !== '1') { b.dataset.sure = '1'; b.querySelector('span').textContent = 'Tap again to offer'; setTimeout(() => { if (b.isConnected) { b.dataset.sure = ''; b.querySelector('span').textContent = 'Offer draw'; } }, 2500); return; }
  c.onDraw('offer');
}
function resign(b) {
  const c = view.ctx; if (!c.onResign) return;
  if (b.dataset.sure !== '1') { b.dataset.sure = '1'; b.querySelector('span').textContent = 'Tap again'; setTimeout(() => { if (b.isConnected) { b.dataset.sure = ''; b.querySelector('span').textContent = 'Resign'; } }, 2500); return; }
  c.onResign();
}

function clock() {
  if (!view) return;
  const c = view.ctx, el = $('#ktime', view.el);
  if (!c.deadline || c.room.status !== 'playing') { if (el) el.hidden = true; return; }
  const left = Math.max(0, Math.ceil((c.deadline - Date.now()) / 1000));
  if (el) { el.hidden = !c.myTurn; el.textContent = left + 's'; el.classList.toggle('low', left <= 5); }
  if (left <= 0 && !view.anim && c.onTimeout) c.onTimeout();
}

function update(ctx) {
  if (!view) return;
  view.ctx = ctx;
  const {room} = ctx, el = view.el, pos = posOf(ctx);
  const id = ctx.last && ctx.last.round === room.round ? ctx.last.id : 0;
  // A new position from the server that hasn't been animated (a reload, or catching up): draw it as it is.
  // Never go back to an older position: a context made before the last move (practice games and replays pass one)
  // would otherwise put the old board back for a moment and show the wrong colour to move.
  const fresh = id >= view.lastId;
  if (!view.anim && fresh && (id !== view.lastId || pos.b !== view.pos.b)) { view.lastId = id; view.pos = pos; view.pend = null; view.sel = -1; drawPieces(pos.b); }
  if (!view.anim && !view.pend && fresh) view.pos = pos;
  const s = sides(ctx, view.pos), cur = ctx.players.find(p => p.seat === room.turn_seat);
  H($('#ktop', el)).innerHTML = tray(ctx, view.pos, s.top, 'top');
  H($('#kbot', el)).innerHTML = tray(ctx, view.pos, s.bottom, 'bot');
  H($('#strip', el)).innerHTML = strip(ctx);
  GN.stripTo && GN.stripTo($('#strip', el));
  $('#kboard', el).classList.toggle('myturn', !!ctx.myTurn);
  if (cur && view.turnSeat !== room.turn_seat && !view.anim) {
    view.turnSeat = room.turn_seat;
    const mine = ctx.myTurn, nm = nameFor(ctx, cur);
    banner(mine ? (ctx.hotseat ? esc(cur.name) + "'s turn" : 'Your turn!') : nm + "'s turn", `${NAMES[view.pos.t]} to ${view.pos.h[view.pos.t - 1] ? 'place' : 'move'}`, mine);
  }
  // A draw offer from the other player (room.state.draw is the seat that offered).
  const offer = room.state && room.state.draw != null ? room.state.draw : null, mineP = ctx.hotseat ? null : ctx.mine;
  const offerIn = offer != null && mineP && offer !== mineP.seat;
  if (offer !== view.drawSeen) { view.drawSeen = offer; if (offerIn) { GN.beep && GN.beep('join'); GN.buzz && GN.buzz([60, 40, 60]); } }
  const playing = room.status === 'playing' && !ctx.watch;
  H($('#hr', el)).innerHTML = (offerIn ? `<div class="koffer"><span>${esc(ctx.players.find(p => p.seat === offer)?.name || 'They')} offers a draw</span><button class="btn gold" id="kyes" type="button">Accept</button><button class="sec" id="kno" type="button">No</button></div>` : '')
    + (playing && ctx.onDraw && !offerIn && view.pos.n >= 10 ? `<button class="gb wide" id="kdraw" type="button"${offer != null ? ' disabled' : ''}>${SVG.hand}<span>${offer != null ? 'Draw offered' : 'Offer draw'}</span></button>` : '')
    + (playing && ctx.onResign ? `<button class="gb wide" id="kresign" type="button" aria-label="Resign">${SVG.flag}<span>Resign</span></button>` : '')
    + (ctx.isHost && !ctx.myTurn && !ctx.room.match_id && !ctx.hotseat && ctx.onSkip && room.id !== 'cpu' ? `<button class="gb wide" id="skip" type="button">Skip</button>` : '')
    + `<button class="gb wide sco" id="gsc2" type="button">${SVG.trophy}<span>Scores</span></button>`;
  H($('#sb', el)).innerHTML = scoreboard(ctx);
  const ss = document.getElementById('ssb'); if (ss) H(ss).innerHTML = scoreboard(ctx);
  if (!view.anim) {
    marks(); hint();
    if (!view.pend) {
      const p = view.pos;
      if (ctx.myTurn) say(p.n === 0 ? 'Place your first piece anywhere' + (view.r.v === 3 ? ' but the middle' : '') : E.flying(view.r, p.b, p.h, p.t) && p.h[p.t - 1] === 0 ? 'Only 3 left: your pieces can <b>fly</b>' : '', 'mine');
      else say('', '');
    }
  }
  clock();
}

function startTumble() { if (view) view.anim = true; }
function stopTumble() {
  if (!view) return;
  view.anim = false; view.pend = null; view.sel = -1;
  drawPieces(view.pos.b); marks(); hint();
}

// A move from the server (or the computer). Your own move was already shown as you made it.
async function animate(ev, ctx) {
  if (!view) return;
  const d = ev.data || {};
  if (typeof d.b !== 'string') return;
  const el = view.el, before = view.pos, mine = !!view.pend && view.pend.t === d.mv?.t && view.pend.f === d.mv?.f;
  const who = ev.user_id === ctx.me && !ctx.hotseat ? 'You' : esc(d.name || 'They'), c = before.t;
  view.anim = true;
  if (!mine) {
    if (view.shown !== before.b) drawPieces(before.b);
    const mv = d.mv || {};
    if (mv.f >= 0) await showStep(mv.f, mv.t, E.flying(view.r, before.b, before.h, c)); else if (mv.t >= 0) await showPlace(c, mv.t, isBottom(c));
    if (!view) return;
    const b = before.b.split(''); if (mv.f >= 0) b[mv.f] = '0'; if (mv.t >= 0) b[mv.t] = String(c);
    if (d.m) {
      flashMills(b.join(''), mv.t);
      if ((mv.x || []).length) { fx(`Kat!<small>${who} took ${mv.x.length > 1 ? 'two pieces' : 'a piece'}</small>`, 'big6 kkat', 1300); GN.beep && GN.beep('six'); await sleep(450); }
    }
    for (const x of mv.x || []) { if (!view) return; await showTake(x, !isBottom(3 - c)); }
  } else if (d.m && (d.mv.x || []).length === 0 && view.r.v !== 3) say('Kat! But none of their pieces can be taken', 'warn');
  if (!view) return;
  view.pend = null; view.sel = -1; view.lastId = ev.id;
  view.pos = {b: d.b, h: d.h, t: d.t, q: d.q || 0, n: d.n, w: d.w ?? before.w, end: d.end, win: d.win};
  drawPieces(d.b);
  if (d.auto && !mine) say(`${who === 'You' ? 'Your' : who + "'s"} time ran out, so a move was made for ${who === 'You' ? 'you' : 'them'}`, 'warn');
  if (d.end) {
    const winP = ctx.players.find(p => colorOf(view.pos, p.seat) === d.win);
    const wn = winP ? (winP.user_id === ctx.me && !ctx.hotseat ? 'You win!' : esc(winP.name) + ' wins!') : 'A draw';
    fx(`${wn}<small>${esc(END_TEXT[d.end] || '')}</small>`, 'big6', 2200);
    say(`<b>${wn}</b> ${esc(END_TEXT[d.end] || '')}`, d.win ? 'good' : '');
    GN.beep && GN.beep(d.win ? 'win' : 'ok'); if (d.win && GN.confetti && winP && winP.user_id === ctx.me) GN.confetti();
    await sleep(1600);
  } else await sleep(fast() ? 40 : 220);
  if (!view) return;
  view.anim = false;
  update(view.ctx);
}

function unmount() {
  if (view) { clearInterval(view.timer); view.ro && view.ro.disconnect(); }
  removeEventListener('resize', fit);
  view = null; document.body.classList.remove('ingame');
}

const art = `<svg viewBox="0 0 150 110" aria-hidden="true"><ellipse cx="75" cy="102" rx="60" ry="6" fill="rgba(0,0,0,.3)"/>
<g transform="translate(29 6)"><rect width="92" height="92" rx="9" fill="#8a5a2b"/><rect x="3" y="3" width="86" height="86" rx="7" fill="#c8955a"/>
<g fill="none" stroke="#3a2410" stroke-width="2.6" stroke-linecap="round"><rect x="10" y="10" width="72" height="72"/><rect x="23" y="23" width="46" height="46"/><rect x="36" y="36" width="20" height="20"/><path d="M46 10v26M46 56v26M10 46h26M56 46h26"/></g>
<g stroke="#111" stroke-width="1"><circle cx="10" cy="10" r="6.5" fill="#f6ecd6"/><circle cx="46" cy="10" r="6.5" fill="#f6ecd6"/><circle cx="82" cy="10" r="6.5" fill="#f6ecd6"/>
<circle cx="23" cy="46" r="6.5" fill="#2a2020"/><circle cx="69" cy="69" r="6.5" fill="#2a2020"/><circle cx="56" cy="46" r="6.5" fill="#2a2020"/><circle cx="36" cy="56" r="6.5" fill="#f6ecd6"/></g>
<path d="M4 10h84" stroke="#ffd34d" stroke-width="3" stroke-linecap="round" opacity=".85"/></g></svg>`;

GAMES.kat = {
  id: 'kat', title: 'Kat', also: 'Nine Men\'s Morris',
  blurb: 'Line up three to make a kat and take a piece. Nine Men\'s Morris, the way it\'s played in Pakistan.',
  art, defaults: {v: 9, fly: true, take: 'protect', dbl: 1, quiet: 50, timer: 30}, unit: 'win', max: 2, min: 2,
  engine: E, posOf, clean, BOARDS, pieceSvg,
  rulesSummary, rulesHtml, rulesEditor, bindRulesEditor, resultChips, podiumNote, scorecard,
  mount, update, animate, startTumble, stopTumble, unmount,
  canAct: ctx => ctx.myTurn, keyAction: () => {}
};
}
}
