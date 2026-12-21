// Carrom: the third game in Game Night, played by the laws of the International Carrom Federation.
// 2 players face each other (singles), or 4 play as two teams of two, partners opposite (doubles). The breaker's
// side plays white, the other black; pocket your own to shoot again, cover the queen, avoid fouls, win the board.
// The rules live in js/games/carrom-rules.js (the server runs the same rules in private.carrom_rule, 0054).
//
// The shot runs on a fixed-step physics model (only + - * / and Math.sqrt, so every phone gets the same
// result from the same shot). The shooter's phone plays it straight away, applies the rules and sends the shot,
// what happened (pieces pocketed, striker pocketed, the first hit) and the board left to public.carrom_shot, which
// checks the turn, the striker's place and direction and the board, applies the same rules and keeps the score.
// Everyone else replays the same shot from the board the server stored.
window.GAMES = window.GAMES || {};
{
const RU = window.CARROM_RULES;
// ---------- the board (board units: the playing surface is 1000 x 1000) ----------
// These must match supabase/migrations/0054_carrom_rules.sql.
const DR = 26, SR = 33, PR = 44, BY = 860, BX0 = 200, BX1 = 800, VMAX = 2600;
const PK = [[40, 40], [960, 40], [40, 960], [960, 960]];
const DT = 1 / 240, FR = 520, EW = .72, ED = .92, MS = 1.6, STEPS = 240 * 14;
// A piece this far down your own side touches your baseline or sits behind it: you can't hit it directly.
const BACK = BY - 30 - DR;
// The red circles at the ends of each baseline: the striker covers one fully, or stays clear of it.
const CIRC = 30;
// Team colours (rings, the striker's band) and the old seat colours for anything else.
const TEAM = ['#2ec4b6', '#ffc94d'];
const COLORS = ['#2ec4b6', '#ffc94d', '#ff8fa3', '#8ecae6', '#b9e769', '#f4a261', '#cdb4db', '#ffd6a5'];
const $ = (s, r = document) => r.querySelector(s);
// Writes a part of the screen only when it changed. Rewriting it on every update (every few seconds, and on every
// move) restarted its animations, reloaded photos and could swallow a tap that landed at that moment.
const H = e => ({set innerHTML(v) { if (e && e.__h !== v) { e.__h = v; e.innerHTML = v; } }});
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({'&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'}[c]));
const fast = () => matchMedia('(prefers-reduced-motion: reduce)').matches;
// A replay can run the animations slower or faster (js/cpu.js); everything else plays at 1.
const pace = ms => ms * (window.CPU && CPU.pace ? CPU.pace() : 1);
const sleep = ms => new Promise(r => setTimeout(r, pace(ms)));
const r1 = n => Math.round(n * 10) / 10;
const r2 = n => Math.round(n * 100) / 100;

// The starting rack: the queen in the middle, six around her, twelve around them (js/games/carrom-rules.js).
const RACK = RU.RACK, COLOR = RU.COLOR, colorOf = RU.colorOf;
const NAMES = {w: 'white', b: 'black', q: 'the queen'};

// Which side of the board a player shoots from (0 bottom, 1 left, 2 top, 3 right), by their place at the table.
// Singles: opposite each other. Doubles: partners opposite, and the turn passes to the right.
function sideOf(players, seat) {
  const sd = RU.seating(players.map(p => p.seat)).sd;
  return +(sd[seat] ?? 0);
}
// A point on side 0 turned to side s (quarter turns about the middle of the board).
function rot(x, y, s) { return s === 1 ? [1000 - y, x] : s === 2 ? [1000 - x, 1000 - y] : s === 3 ? [y, 1000 - x] : [x, y]; }
function unrot(x, y, s) { return rot(x, y, (4 - s) % 4); }
// Where the striker sits for slider position t (0..1). It has to cover a red circle fully (sitting right on it)
// or stay clear of it, so the spots that would half cover one jump to the nearer allowed place.
function spotX(t) {
  let x = BX0 + (BX1 - BX0) * Math.min(1, Math.max(0, t));
  const clear = CIRC + SR;
  if (x < BX0 + clear) x = x < BX0 + clear / 2 ? BX0 : BX0 + clear;
  if (x > BX1 - clear) x = x > BX1 - clear / 2 ? BX1 : BX1 - clear;
  return r1(x);
}
const spotFor = (t, s) => rot(spotX(t), BY, s);
// A shot has to go up the board, away from the shooter.
function forward(vx, vy, side) {
  const [, oy] = unrot(500 + vx, 500 + vy, side), sp = Math.sqrt(vx * vx + vy * vy);
  return sp >= 1 && oy - 500 < -.02 * sp;
}
const ownY = (x, y, side) => unrot(x, y, side)[1];

// ---------- physics ----------
// board: [[id, x, y], ...]; shot: {x, y, vx, vy}. Returns the frames to draw (60 a second), what went in, the new
// board, and what the striker did first: the piece it hit first (first) and whether it met a cushion before that (cush).
function simulate(board, shot, record) {
  const all = [{i: -1, x: shot.x, y: shot.y, vx: shot.vx, vy: shot.vy, r: SR, im: 1 / MS, on: true}];
  for (const [i, x, y] of board) all.push({i, x, y, vx: 0, vy: 0, r: DR, im: 1, on: true});
  const n = all.length, frames = [], events = [];
  let lastHit = -99, step = 0, first = null, cush = false;
  for (; step < STEPS; step++) {
    let moving = false;
    for (let k = 0; k < n; k++) { const o = all[k]; if (o.on && (o.vx !== 0 || o.vy !== 0)) { o.x += o.vx * DT; o.y += o.vy * DT; } }
    for (let k = 0; k < n; k++) {
      const o = all[k]; if (!o.on) continue;
      let wall = false;
      if (o.x < o.r) { o.x = o.r; if (o.vx < 0) { o.vx = -o.vx * EW; wall = true; } }
      else if (o.x > 1000 - o.r) { o.x = 1000 - o.r; if (o.vx > 0) { o.vx = -o.vx * EW; wall = true; } }
      if (o.y < o.r) { o.y = o.r; if (o.vy < 0) { o.vy = -o.vy * EW; wall = true; } }
      else if (o.y > 1000 - o.r) { o.y = 1000 - o.r; if (o.vy > 0) { o.vy = -o.vy * EW; wall = true; } }
      if (wall && k === 0 && first === null) cush = true;
    }
    for (let a = 0; a < n; a++) {
      const A = all[a]; if (!A.on) continue;
      for (let b = a + 1; b < n; b++) {
        const B = all[b]; if (!B.on) continue;
        const dx = B.x - A.x, dy = B.y - A.y, R = A.r + B.r, d2 = dx * dx + dy * dy;
        if (d2 >= R * R || d2 === 0) continue;
        if (a === 0 && first === null) first = B.i;
        const d = Math.sqrt(d2), nx = dx / d, ny = dy / d, over = R - d, w = A.im + B.im;
        A.x -= nx * over * A.im / w; A.y -= ny * over * A.im / w; B.x += nx * over * B.im / w; B.y += ny * over * B.im / w;
        const rel = (B.vx - A.vx) * nx + (B.vy - A.vy) * ny;
        if (rel < 0) {
          const j = -(1 + ED) * rel / w;
          A.vx -= j * A.im * nx; A.vy -= j * A.im * ny; B.vx += j * B.im * nx; B.vy += j * B.im * ny;
          if (j > 120 && step - lastHit > 5) { lastHit = step; events.push({t: step, hit: Math.min(1, j / 1400)}); }
        }
      }
    }
    for (let k = 0; k < n; k++) {
      const o = all[k]; if (!o.on) continue;
      for (let p = 0; p < 4; p++) {
        const dx = o.x - PK[p][0], dy = o.y - PK[p][1];
        if (dx * dx + dy * dy < PR * PR) { o.on = false; o.vx = o.vy = 0; events.push({t: step, i: o.i, p}); break; }
      }
      if (!o.on) continue;
      const s2 = o.vx * o.vx + o.vy * o.vy;
      if (s2 > 0) {
        const sp = Math.sqrt(s2), ns = sp - FR * DT;
        if (ns <= 3) { o.vx = 0; o.vy = 0; } else { const f = ns / sp; o.vx *= f; o.vy *= f; moving = true; }
      }
    }
    if (record && step % 4 === 0) frames.push(all.map(o => o.on ? [o.x, o.y] : null));
    if (!moving) break;
  }
  if (record) frames.push(all.map(o => o.on ? [o.x, o.y] : null));
  const left = all.slice(1).filter(o => o.on).map(o => [o.i, r1(o.x), r1(o.y)]);
  return {frames, events, steps: step, board: left, potted: events.filter(e => e.i >= 0).map(e => e.i), foul: !all[0].on, first, cush};
}

// Pieces that come back go in the middle, or the nearest free spot in rings around it (private.carrom_place).
function placeBack(board, ids) {
  const out = board.map(b => b.slice());
  const free = (x, y) => out.every(([, bx, by]) => (bx - x) * (bx - x) + (by - y) * (by - y) >= (2 * DR + 1) * (2 * DR + 1));
  for (const id of ids) {
    let done = false;
    for (let ring = 0; ring < 9 && !done; ring++) {
      const n = ring ? ring * 6 : 1;
      for (let k = 0; k < n && !done; k++) {
        const a = k / n * Math.PI * 2, x = r1(500 + ring * 54 * Math.cos(a)), y = r1(500 + ring * 54 * Math.sin(a));
        if (free(x, y)) { out.push([id, x, y]); done = true; }
      }
    }
  }
  return out;
}

// What a shot did, for the rules: pocketed in order, striker pocketed, touched a piece, first hit behind the baseline.
function facts(before, res, side) {
  let bh = false;
  if (res.first != null && res.first >= 0 && !res.cush) {
    const p = before.find(b => b[0] === res.first);
    bh = !!p && ownY(p[1], p[2], side) >= BACK;
  }
  return {p: res.potted, sk: res.foul, t: res.first != null, bh};
}
// The rules applied to a shot: what stays down, what comes back (placed in the middle) and who shoots next.
function settle(S, seat, seats, before, res, side) {
  const st = facts(before, res, side), out = RU.stroke(S, seat, st, seats);
  let board = res.board.filter(b => out.left.includes(b[0]));
  board = placeBack(board, out.left.filter(id => !board.some(b => b[0] === id)));
  return {st, out, board};
}
const overlaps = (board, x, y) => board.some(([, bx, by]) => (bx - x) * (bx - x) + (by - y) * (by - y) < (SR + DR) * (SR + DR));

// The computer's shot: try the striker at a few spots, aim at its own pieces (and the queen when it may take her)
// towards the nearer pockets, run each through the rules and keep the best. skill 0..1 adds a small wobble.
// g: {S (game state), seat, seats}.
async function bestShot(board, side, skill = .75, g = null) {
  let best = null;
  const S = g && g.S, T = S ? RU.teamOf(S, g.seat) : 0, my = S ? RU.myColor(S, T) : 'w';
  const value = res => {
    if (!S) return res.potted.length * 10 - (res.foul ? 25 : 0);
    const {st, out} = settle(S, g.seat, g.seats, board, res, side);
    const kept = c => st.p.filter(i => colorOf(i) === c && !out.ret.includes(i)).length;
    let v = kept(my) * 10 - kept(my === 'w' ? 'b' : 'w') * 6 + (out.again ? 6 : 0) + (st.t ? 1 : 0);
    v += out.q === 'cover' ? 25 : out.q === 'pend' ? 8 : out.q === 'early' || out.q === 'back' ? -4 : 0;
    if (out.foul || out.ill) v -= 30;
    if (out.nobreak) v -= 15;
    if (out.win >= 0) v += 60;
    return v;
  };
  const ownCount = S ? RU.IDS[my].filter(i => !S.b.includes(i)).length : 1;
  const targets = board.filter(([id, bx, by]) => (colorOf(id) === my || (id === 0 && ownCount > 0)) && ownY(bx, by, side) < BACK);
  for (const t of [.1, .3, .5, .7, .9]) {
    const [sx, sy] = spotFor(t, side);
    if (overlaps(board, sx, sy)) continue;
    const tries = [];
    // The break: straight at the middle, hard.
    if (S && !S.br) tries.push([500 - sx, 500 - sy, .95]);
    for (const [, bx, by] of (targets.length ? targets : board)) {
      const pk = [...PK].sort((a, b) => ((a[0] - bx) ** 2 + (a[1] - by) ** 2) - ((b[0] - bx) ** 2 + (b[1] - by) ** 2)).slice(0, 2);
      for (const [px, py] of pk) {
        const ux = px - bx, uy = py - by, ul = Math.sqrt(ux * ux + uy * uy) || 1;
        const gx = bx - ux / ul * (DR + SR), gy = by - uy / ul * (DR + SR);
        for (const pw of [.42, .62]) tries.push([gx - sx, gy - sy, pw]);
      }
    }
    for (const [ax, ay, pw] of tries) {
      const al = Math.sqrt(ax * ax + ay * ay) || 1, shot = {x: sx, y: sy, vx: r2(ax / al * VMAX * pw), vy: r2(ay / al * VMAX * pw)};
      if (!forward(shot.vx, shot.vy, side)) continue;
      const score = value(simulate(board, shot, false));
      if (!best || score > best.score) best = {score, shot};
    }
    await sleep(0);
  }
  if (!best) { const [sx, sy] = spotFor(.5, side), [tx, ty] = rot(500, 300, side), l = Math.sqrt((tx - sx) ** 2 + (ty - sy) ** 2); best = {shot: {x: sx, y: sy, vx: r2((tx - sx) / l * 1600), vy: r2((ty - sy) / l * 1600)}}; }
  const wob = (1 - skill) * .09 * (Math.random() - .5), c = Math.cos(wob), s = Math.sin(wob), {vx, vy} = best.shot;
  const out = {...best.shot, vx: r2(vx * c - vy * s), vy: r2(vx * s + vy * c)};
  return forward(out.vx, out.vy, side) ? out : best.shot;
}

// ---------- drawing ----------
const P = (x, y) => r1(x) + ' ' + r1(y);
function sideMarks() {
  // One side's markings: the double baseline with red circles at the ends, and the arrow towards the corner.
  const y1 = BY - 30, y2 = BY + 30;
  // Flat paint, so the circles never look like the red queen.
  const circ = x => `<circle cx="${x}" cy="${BY}" r="30" fill="none" stroke="#2a140a" stroke-width="3"/><circle cx="${x}" cy="${BY}" r="22" fill="rgba(165,45,30,.42)"/>`;
  return `<path d="M${BX0} ${y1}H${BX1}M${BX0} ${y2}H${BX1}" stroke="#2a140a" stroke-width="3.2"/>
    <path d="M${BX0} ${y1 + 6}H${BX1}M${BX0} ${y2 - 6}H${BX1}" stroke="#2a140a" stroke-width="1.2" opacity=".55"/>
    ${circ(BX0)}${circ(BX1)}
    <path d="M128 872L318 682" stroke="#2a140a" stroke-width="3" fill="none"/>
    <path d="M128 872l7 -27M128 872l27 -7" stroke="#2a140a" stroke-width="3" fill="none" stroke-linecap="round"/>
    <path d="M300 664a26 26 0 1 1 36 36" stroke="#2a140a" stroke-width="3" fill="none"/>`;
}
function centreRose() {
  // The middle: two rings and an eight-point star in thin lines with soft red petals.
  let star = '';
  for (let k = 0; k < 8; k++) {
    const a = k * Math.PI / 4, b = a + Math.PI / 8, c = a - Math.PI / 8;
    star += `<path d="M${P(500 + 150 * Math.cos(a), 500 + 150 * Math.sin(a))}L${P(500 + 62 * Math.cos(b), 500 + 62 * Math.sin(b))}L500 500L${P(500 + 62 * Math.cos(c), 500 + 62 * Math.sin(c))}Z" fill="${k % 2 ? 'rgba(160,30,30,.13)' : 'rgba(40,20,10,.08)'}" stroke="#2a140a" stroke-width="1.6" stroke-linejoin="round"/>`;
  }
  return `<circle cx="500" cy="500" r="172" fill="none" stroke="#2a140a" stroke-width="3"/>
    <circle cx="500" cy="500" r="164" fill="none" stroke="#2a140a" stroke-width="1.2" opacity=".6"/>
    ${star}<circle cx="500" cy="500" r="34" fill="none" stroke="#2a140a" stroke-width="3"/><circle cx="500" cy="500" r="25" fill="rgba(165,45,30,.42)"/>`;
}
function pieceDefs(color) {
  // A disc: a soft shadow, the turned face with two grooves, and a light catching the top left.
  const disc = (id, a, b, c, groove, hi) => `<g id="${id}">
    <circle cx="4" cy="6" r="${DR + 1}" fill="url(#cmShadow)"/>
    <circle r="${DR}" fill="url(#${id}g)"/>
    <circle r="${DR - 1.5}" fill="none" stroke="${c}" stroke-width="2"/>
    <circle r="${DR * .66}" fill="none" stroke="${groove}" stroke-width="1.6"/>
    <circle r="${DR * .4}" fill="none" stroke="${groove}" stroke-width="1.2" opacity=".8"/>
    <circle r="${DR * .14}" fill="${groove}" opacity=".7"/>
    <path d="M${P(-DR * .72, -DR * .28)}A${DR * .78} ${DR * .78} 0 0 1 ${P(-DR * .12, -DR * .76)}" stroke="${hi}" stroke-width="3" stroke-linecap="round" fill="none" opacity=".75"/>
    <defs><radialGradient id="${id}g" cx=".38" cy=".32" r=".8"><stop offset="0" stop-color="${a}"/><stop offset=".7" stop-color="${b}"/><stop offset="1" stop-color="${c}"/></radialGradient></defs></g>`;
  return disc('cmW', '#fffdf6', '#efe3c8', '#b9a47c', 'rgba(120,95,55,.55)', '#fff') +
    disc('cmB', '#5a5050', '#2a2424', '#0c0909', 'rgba(255,255,255,.16)', 'rgba(255,255,255,.55)') +
    disc('cmQ', '#ff7a6a', '#c81e24', '#6e0a0c', 'rgba(70,0,0,.5)', 'rgba(255,230,220,.9)') +
    `<g id="cmS"><circle cx="5" cy="8" r="${SR + 2}" fill="url(#cmShadow)"/>
      <circle r="${SR}" fill="url(#cmSg)"/><circle r="${SR - 2}" fill="none" stroke="rgba(90,110,130,.55)" stroke-width="2"/>
      <circle r="${SR * .72}" fill="none" stroke="var(--cmp,${color})" stroke-width="6"/>
      <circle r="${SR * .72}" fill="none" stroke="rgba(255,255,255,.35)" stroke-width="1.2"/>
      <path d="M0 ${-SR * .38}L${P(SR * .11, -SR * .11)}L${P(SR * .38, 0)}L${P(SR * .11, SR * .11)}L0 ${SR * .38}L${P(-SR * .11, SR * .11)}L${P(-SR * .38, 0)}L${P(-SR * .11, -SR * .11)}Z" fill="var(--cmp,${color})" opacity=".9"/>
      <path d="M${P(-SR * .74, -SR * .3)}A${SR * .8} ${SR * .8} 0 0 1 ${P(-SR * .1, -SR * .8)}" stroke="#fff" stroke-width="3.4" stroke-linecap="round" fill="none" opacity=".85"/></g>`;
}
function boardSvg(color) {
  const pockets = PK.map(([x, y]) => `<circle cx="${x}" cy="${y}" r="${PR + 5}" fill="#3a2414" opacity=".55"/><circle cx="${x}" cy="${y}" r="${PR}" fill="url(#cmPocket)"/>
    <circle cx="${x}" cy="${y}" r="${PR}" fill="none" stroke="#120804" stroke-width="2"/><path d="M${P(x - PR * .8, y + PR * .45)}A${PR * .92} ${PR * .92} 0 0 0 ${P(x + PR * .8, y + PR * .45)}" stroke="rgba(255,220,170,.16)" stroke-width="2" fill="none"/>`).join('');
  const marks = [0, 1, 2, 3].map(s => `<g transform="rotate(${s * 90} 500 500)">${sideMarks()}</g>`).join('');
  // Two stacked SVG layers with the same frame: the board art (drawn once) and the moving pieces. The aim guide is a
  // canvas on top (see aimGuide).
  return `<svg class="cmart" viewBox="-58 -58 1116 1116" aria-hidden="true">
    <defs>
      <linearGradient id="cmFrame" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#6e2f16"/><stop offset=".5" stop-color="#4a1d0c"/><stop offset="1" stop-color="#2e1206"/></linearGradient>
      <linearGradient id="cmSurf" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#f3dcaa"/><stop offset=".55" stop-color="#e7c488"/><stop offset="1" stop-color="#d6ad6c"/></linearGradient>
      <radialGradient id="cmLight" cx=".3" cy=".22" r="1"><stop offset="0" stop-color="#fff6e0" stop-opacity=".38"/><stop offset=".5" stop-color="#fff6e0" stop-opacity="0"/><stop offset="1" stop-color="#3a1c06" stop-opacity=".3"/></radialGradient>
      <radialGradient id="cmPocket" cx=".55" cy=".6" r=".6"><stop offset="0" stop-color="#000"/><stop offset=".75" stop-color="#0d0705"/><stop offset="1" stop-color="#24150c"/></radialGradient>
      <radialGradient id="cmRed" cx=".4" cy=".35" r=".7"><stop offset="0" stop-color="#e0473a"/><stop offset="1" stop-color="#9a1d16"/></radialGradient>
      <radialGradient id="cmShadow"><stop offset=".55" stop-color="#2a1404" stop-opacity=".45"/><stop offset="1" stop-color="#2a1404" stop-opacity="0"/></radialGradient>
      <radialGradient id="cmSg" cx=".38" cy=".32" r=".85"><stop offset="0" stop-color="#ffffff"/><stop offset=".6" stop-color="#e4eef4"/><stop offset="1" stop-color="#9fb2c0"/></radialGradient>
      <filter id="cmGrain" x="0" y="0" width="100%" height="100%"><feTurbulence type="fractalNoise" baseFrequency=".003 .06" numOctaves="4" seed="7"/><feColorMatrix values="0 0 0 0 .45  0 0 0 0 .27  0 0 0 0 .1  0 0 0 1.2 -.5"/><feComposite in2="SourceGraphic" operator="in"/></filter>
      <filter id="cmFrameGrain" x="0" y="0" width="100%" height="100%"><feTurbulence type="fractalNoise" baseFrequency=".09 .004" numOctaves="3" seed="3"/><feColorMatrix values="0 0 0 0 .1  0 0 0 0 .03  0 0 0 0 0  0 0 0 1.3 -.55"/><feComposite in2="SourceGraphic" operator="in"/></filter>
      <filter id="cmInset" x="-5%" y="-5%" width="110%" height="110%"><feGaussianBlur stdDeviation="6"/></filter>
      ${pieceDefs(color)}
    </defs>
    <g id="cmw0">
      <rect x="-58" y="-58" width="1116" height="1116" rx="38" fill="url(#cmFrame)"/>
      <rect class="grain" x="-58" y="-58" width="1116" height="1116" rx="38" fill="#000" filter="url(#cmFrameGrain)" opacity=".8"/>
      <rect x="-50" y="-50" width="1100" height="1100" rx="32" fill="none" stroke="rgba(255,200,150,.22)" stroke-width="3"/>
      <rect x="-8" y="-8" width="1016" height="1016" rx="4" fill="#1e0b04"/>
      <rect width="1000" height="1000" fill="url(#cmSurf)"/>
      <rect class="grain" width="1000" height="1000" fill="#000" filter="url(#cmGrain)" opacity=".9"/>
      <rect width="1000" height="1000" fill="none" stroke="rgba(30,12,4,.55)" stroke-width="16" filter="url(#cmInset)"/>
      ${marks}${centreRose()}${pockets}
      <rect width="1000" height="1000" fill="url(#cmLight)" pointer-events="none"/>
    </g>
  </svg>
  <svg class="cmsvg" viewBox="-58 -58 1116 1116" role="img" aria-label="Carrom board">
    <g id="cmw">
      <g id="cmtrail"></g>
      <g id="cmpcs"></g>
      <use id="cmst" href="#cmS" class="cmst"/>
      <circle id="cmbad" r="${SR + 5}" fill="none" stroke="#ff3b30" stroke-width="6" display="none" pointer-events="none"/>
    </g>
  </svg>
  <canvas class="cmaimc" id="cmaim" aria-hidden="true"></canvas>`;
}

// ---------- the game view ----------
let view = null;
const SVG = {
  smile: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="9"/><path d="M8.5 14.5a4.5 4.5 0 0 0 7 0"/><path d="M9 9.5h.01M15 9.5h.01"/></svg>',
  menu: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" aria-hidden="true"><path d="M4 7h16M4 12h16M4 17h16"/></svg>',
  back: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round"><path d="M15 5l-7 7 7 7"/></svg>',
  trophy: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M8 21h8M12 17v4M7 4h10v5a5 5 0 0 1-10 0z"/><path d="M17 5h3v2a3 3 0 0 1-3 3M7 5H4v2a3 3 0 0 0 3 3"/></svg>'
};
const chipDisc = c => `<i class="cmc ${c}"></i>`;
function shots(p) { return (p.state && p.state.results) || []; }
function stats(list) {
  const strokes = list.filter(s => s.bw == null), all = strokes.map(s => s.c || '').join('');
  return {w: (all.match(/w/g) || []).length, b: (all.match(/b/g) || []).length, q: strokes.some(s => s.q === 'cover'),
    fouls: strokes.filter(s => s.f || s.i).length, shots: strokes.filter(s => !s.pass).length,
    boards: list.filter(s => s.bw != null).length, best: Math.max(0, ...list.filter(s => s.bw != null).map(s => s.pts || 0))};
}

// The game as the server keeps it (game_rooms.state), and what follows from it.
function stOf(ctx) { const s = ctx.room && ctx.room.state; return s && s.v === 2 ? s : null; }
const seatsOf = ctx => ctx.players.filter(p => !p.forfeit).map(p => p.seat);
function seatingOf(ctx) { const S = stOf(ctx); return S ? S : RU.seating(ctx.players.map(p => p.seat)); }
const teamOf = (ctx, seat) => +(seatingOf(ctx).tm[seat] ?? 0);
const sideFor = (ctx, seat) => +(seatingOf(ctx).sd[seat] ?? 0);
const colourOf = (ctx, t) => { const S = stOf(ctx); return (S ? S.w : 0) === t ? 'w' : 'b'; };
const boardOf = ctx => { const S = stOf(ctx); return S && Array.isArray(S.pos) ? S.pos : RACK; };
const teamPlayers = (ctx, t) => ctx.players.filter(p => teamOf(ctx, p.seat) === t).sort((a, b) => a.seat - b.seat);
const myTeam = ctx => ctx.mine ? teamOf(ctx, ctx.mine.seat) : -1;
const leftOf = (S, c) => S ? S.b.filter(i => colorOf(i) === c).length : 9;
// How a side is called on this phone: "You" (or "Your team"), the other player's name, or the two partners' names.
function sideName(ctx, t, short) {
  if (t === myTeam(ctx)) return ctx.players.length > 2 && !short ? 'Your team' : 'You';
  const ps = teamPlayers(ctx, t);
  return ps.length ? ps.map(p => esc(p.name)).join(' & ') : 'They';
}
const target = ctx => { const S = stOf(ctx); return S ? S.to || 0 : +(ctx.room.rules.to || 0); };

function strip(ctx) {
  const {room, players} = ctx, to = target(ctx);
  return players.map(p => {
    const on = p.seat === room.turn_seat, t = teamOf(ctx, p.seat), c = colourOf(ctx, t), S = stOf(ctx);
    const prog = to ? p.score / to * 100 : (9 - leftOf(S, c)) / 9 * 100;
    return `<div class="sp${on ? ' on' : ''}${p.user_id === ctx.me ? ' me' : ''}" style="--p:${Math.min(100, prog)}"><div class="ring" style="--rc:${TEAM[t]}">${GN.av(p.seat, p.name, p.user_id)}<i class="pc cmpc ${c}" title="Plays ${NAMES[c]}"></i></div><b>${p.user_id === ctx.me ? 'You' : esc(p.name)}</b><span>${to ? p.score : leftOf(S, c) + ' left'}</span></div>`;
  }).join('');
}
// The line above the board: each side's colour and pieces left, the board, and where the queen is.
function tally(ctx) {
  const S = stOf(ctx); if (!S) return '';
  const to = S.to || 0, turnT = ctx.cur ? teamOf(ctx, ctx.cur.seat) : -1;
  const side = t => {
    const c = colourOf(ctx, t), due = S.due[t] || 0;
    return `<div class="tt${turnT === t ? ' on' : ''}" style="--tc:${TEAM[t]}">${chipDisc(c)}<span class="tn">${sideName(ctx, t, true)}</span><span class="tl"><b>${leftOf(S, c)}</b> left${due ? ` · owes ${due}` : ''}</span>${to ? `<em>${S.gp[t]}</em>` : ''}</div>`;
  };
  const q = S.qc >= 0 ? `Covered by ${sideName(ctx, S.qc, true)}` : S.qp >= 0 ? 'Waiting for cover' : 'On the board';
  return `${side(0)}<div class="tq${S.qp >= 0 ? ' pend' : S.qc >= 0 ? ' done' : ''}">${chipDisc('q')}<span>${q}</span><small>Board ${S.n}${to ? ` · to ${to}` : ''}</small></div>${side(1)}`;
}
// The queen in the chips row at the top: where it is and which board this is.
function queenChip(ctx) {
  const S = stOf(ctx); if (!S) return '';
  const q = S.qc >= 0 ? `Queen: ${sideName(ctx, S.qc, true)}` : S.qp >= 0 ? 'Queen: cover it' : 'Queen on board';
  return `<span class="gq${S.qp >= 0 ? ' pend' : S.qc >= 0 ? ' done' : ''}">${chipDisc('q')}<b>${q}</b></span>${S.n > 1 || S.to ? `<span class="gq"><b>Board ${S.n}${S.to ? ` · to ${S.to}` : ''}</b></span>` : ''}`;
}
function scoreboard(ctx) {
  const {room} = ctx, fin = room.status === 'finished', S = stOf(ctx), to = target(ctx);
  const teams = [0, 1].map(t => ({t, ps: teamPlayers(ctx, t), pts: S ? S.gp[t] : Math.max(0, ...teamPlayers(ctx, t).map(p => p.score))}))
    .filter(x => x.ps.length).sort((a, b) => b.pts - a.pts || a.t - b.t);
  const boards = S && S.bs.length ? `<div class="cmbs">${S.bs.map(b => `<span>Board ${b.n}: <b>${sideName(ctx, b.t, true)} +${b.pts}</b>${b.q ? ' (queen)' : ''}</span>`).join('')}</div>` : '';
  return teams.map(({t, ps, pts}) => {
    const c = colourOf(ctx, t), on = !fin && ps.some(p => p.seat === room.turn_seat);
    return `<div class="pl cmteam${on ? ' on' : ''}" style="--tc:${TEAM[t]}"><div class="tp">${chipDisc(c)}<span class="nm">${sideName(ctx, t)}</span><span class="tot">${pts}</span></div>
    <div class="sub">${S ? `Plays ${NAMES[c]} · ${leftOf(S, c)} left${S.due[t] ? ` · owes ${S.due[t]}` : ''}` : ''}${to ? ` · first to ${to}` : ''}</div>
    ${ps.map(p => { const s = stats(shots(p)); return `<div class="cmpl">${GN.av(p.seat, p.name, p.user_id)}<span>${esc(p.name)}${p.user_id === ctx.me ? ' (you)' : ''}${!fin && p.seat === room.turn_seat ? ' · shooting' : ''}</span><span class="rs cmrs"><span>${chipDisc('w')} ${s.w}</span><span>${chipDisc('b')} ${s.b}</span>${s.q ? `<span>${chipDisc('q')}</span>` : ''}${s.fouls ? `<span class="sn">Fouls ${s.fouls}</span>` : ''}</span></div>`; }).join('')}</div>`;
  }).join('') + boards;
}
function say(html, cls = '') {
  if (!view) return;
  const m = $('#cmmsg', view.el); if (!m) return;
  // Only when it changed: the aim calls this on every move.
  const k = cls + '|' + html; if (m.__say === k) return; m.__say = k;
  m.className = 'skmsg cmmsg ' + cls + (html ? '' : ' empty'); m.innerHTML = html || '&nbsp;';
}
function fx(html, cls, ms = 1500) {
  if (!view) return;
  const f = $('#fx', view.el); if (!f) return;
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
// The board won: who, the points and how they add up, over the board for a moment.
function boardWon(ctx, d) {
  if (!view) return Promise.resolve();
  const f = $('#fx', view.el); if (!f) return Promise.resolve();
  const mine = d.win === myTeam(ctx), opLeft = d.pts - (d.qpts || 0);
  const el = document.createElement('div'); el.className = 'cmwon' + (mine ? ' mine' : '');
  el.innerHTML = `<div><small>Board ${d.n}</small><b>${mine ? (ctx.players.length > 2 ? 'Your team wins it!' : 'You win the board!') : sideName(ctx, d.win) + ' win' + (ctx.players.length > 2 || sideName(ctx, d.win) === 'They' ? '' : 's') + ' the board'}</b>
    <span class="pts">+${d.pts}</span><span class="why">${opLeft} ${opLeft === 1 ? 'piece' : 'pieces'} left on the board${d.qpts ? ' + 3 for the queen' : ''}</span>
    ${d.over ? '' : `<span class="nx">Board ${d.n + 1} next</span>`}</div>`;
  f.appendChild(el);
  GN.beep(mine ? 'win' : 'six'); GN.buzz(mine ? [60, 40, 60, 40, 120] : 40);
  return sleep(fast() ? 300 : 2300).then(() => el.remove());
}
function fit() {
  if (!view) return;
  const w = $('#cmarea', view.el), b = $('#cmboard', view.el); if (!w || !b) return;
  const cs = getComputedStyle(w), m = $('#cmmsg', view.el), t = $('#cmtally', view.el);
  const s = Math.floor(Math.min(w.clientWidth - parseFloat(cs.paddingLeft) - parseFloat(cs.paddingRight),
    w.clientHeight - (m ? m.offsetHeight + 8 : 0) - (t && t.offsetHeight ? t.offsetHeight + 6 : 0)));
  b.style.width = b.style.height = Math.max(220, s) + 'px';
  if (t) t.style.width = Math.max(220, s) + 'px';
  // The power bar and the fine-aim wheel stand at the board's sides: in the space beside it when there is room, or
  // over its wooden frame on a narrow phone.
  const side = (w.clientWidth - Math.max(220, s)) / 2, rw = 30;
  const o = Math.round(side >= rw + 8 ? -(side / 2 + rw / 2) : -Math.max(0, side - 2)) + 'px';
  if (b.__ro !== o) { b.__ro = o; b.style.setProperty('--cmro', o); }
}

// Pieces on the board. Each disc is a <use> moved by its transform.
function drawBoard(board) {
  if (!view) return;
  const g = $('#cmpcs', view.el); if (!g) return;
  const ids = new Set(board.map(b => b[0]));
  for (const [id, el] of Object.entries(view.els)) if (!ids.has(+id)) { el.remove(); delete view.els[id]; }
  for (const [id, x, y] of board) {
    let el = view.els[id];
    if (!el) {
      el = document.createElementNS('http://www.w3.org/2000/svg', 'use');
      el.setAttribute('href', '#cm' + colorOf(id).toUpperCase()); el.setAttribute('class', 'cmd'); g.appendChild(el); view.els[id] = el;
    }
    el.classList.remove('sunk');
    el.__tr = `translate(${r1(x)} ${r1(y)})`; el.setAttribute('transform', el.__tr);
  }
}
function placeStriker(x, y, bad) {
  const s = view && $('#cmst', view.el); if (!s) return;
  // Only touch the striker when it moved or changed: rewriting it on every update made it flicker on phones.
  const tr = `translate(${r1(x)} ${r1(y)})`;
  if (s.__tr !== tr) { s.__tr = tr; s.setAttribute('transform', tr); }
  // A striker that went into a pocket (a foul) comes back for the next shot.
  if (s.classList.contains('sunk')) s.classList.remove('sunk');
  const ring = $('#cmbad', view.el);
  if (ring && ring.__on !== !!bad) { ring.__on = !!bad; ring.setAttribute('display', bad ? 'inline' : 'none'); }
  if (ring && bad && ring.__tr !== tr) { ring.__tr = tr; ring.setAttribute('transform', tr); }
}
function strikerAt(ctx) {
  const side = ctx.cur ? sideFor(ctx, ctx.cur.seat) : 0;
  if (view.peer && view.peer.seat === ctx.room.turn_seat) return [view.peer.x, view.peer.y];
  return spotFor(ctx.cur && ctx.cur.user_id === ctx.me ? view.t : .5, side);
}

// The aim guide, drawn like 8 Ball Pool's: one crisp line from the striker to the first thing it meets, a ghost
// striker where they touch, and two short guides: where that piece goes and where the striker goes after it. Off a
// cushion the line just ends at the ghost striker. A direct hit on a piece on or behind the shooter's baseline is a
// foul, so that aim shows red with a cross on the piece. Power isn't drawn on the board: it's the bar beside it.
// It's a canvas over the board, drawn again only when something in it changed (at most once a frame for a finger).
function aimGuide(x, y, dx, dy, pow, side = view ? view.side : 0, rest = false) {
  const cv = view && $('#cmaim', view.el); if (!cv || !cv.getContext) return null;
  const off = () => { if (cv.__key) { cv.__key = ''; cv.dataset.on = ''; cv.getContext('2d').clearRect(0, 0, cv.width, cv.height); } return null; };
  if ((!pow && !rest) || (!dx && !dy)) return off();
  let t = 2000, hit = null;
  for (const [, bx, by] of view.board) {
    const fx0 = x - bx, fy0 = y - by, b = fx0 * dx + fy0 * dy, c = fx0 * fx0 + fy0 * fy0 - (SR + DR) * (SR + DR), disc = b * b - c;
    if (disc < 0) continue;
    const tt = -b - Math.sqrt(disc);
    if (tt > 0 && tt < t) { t = tt; hit = [bx, by]; }
  }
  const walls = [dx < 0 ? (SR - x) / dx : dx > 0 ? (1000 - SR - x) / dx : 1e9, dy < 0 ? (SR - y) / dy : dy > 0 ? (1000 - SR - y) / dy : 1e9];
  const tw = Math.min(...walls.filter(v => v > 0));
  if (tw < t) { t = tw; hit = null; }
  const back = !!hit && ownY(hit[0], hit[1], side) >= BACK;
  // The canvas matches the board on screen, at the phone's pixel density.
  const css = cv.clientWidth; if (!css) return back ? 'back' : null;
  const dpr = Math.min(3, window.devicePixelRatio || 1), px = Math.round(css * dpr);
  // The board turns so the viewer's own line is at the bottom, whoever is aiming. (side is the shooter's, for fouls.)
  const turn = view.side;
  const key = [px, turn, side, r1(x), r1(y), Math.round(dx * 2000), Math.round(dy * 2000), hit ? hit.join() : '', back].join('|');
  if (cv.__key === key) return back ? 'back' : null;
  cv.__key = key; cv.dataset.on = '1';
  if (cv.width !== px || cv.height !== px) { cv.width = px; cv.height = px; }
  const g = cv.getContext('2d'), k = px / 1116;
  g.setTransform(1, 0, 0, 1, 0, 0); g.clearRect(0, 0, px, px);
  // Board units, turned like the board (the viewBox starts at -58, and the board turns about its centre).
  g.setTransform(k, 0, 0, k, 58 * k, 58 * k);
  g.translate(500, 500); g.rotate(-turn * Math.PI / 2); g.translate(-500, -500);
  g.lineCap = 'round'; g.lineJoin = 'round'; g.setLineDash([]);
  const ex = x + dx * t, ey = y + dy * t, line = back ? '#ff5a4a' : '#ffffff', edge = 'rgba(40,18,4,.32)';
  const seg = (ax, ay, bx, by, col, w, a = 1) => {
    g.globalAlpha = a; g.strokeStyle = col; g.lineWidth = w;
    g.beginPath(); g.moveTo(ax, ay); g.lineTo(bx, by); g.stroke();
  };
  // A thin soft edge under each line, so it reads on the light wood and on the dark pieces.
  const path = (ax, ay, bx, by, col, w, a = 1) => { seg(ax, ay, bx, by, edge, w + 4, a); seg(ax, ay, bx, by, col, w, a); };
  const ring = (cx, cy, r, col, w, fill) => {
    g.globalAlpha = 1; g.beginPath(); g.arc(cx, cy, r, 0, Math.PI * 2);
    if (fill) { g.fillStyle = fill; g.fill(); }
    g.strokeStyle = col; g.lineWidth = w; g.stroke();
  };
  if (t > SR) path(x + dx * SR, y + dy * SR, ex - dx * SR, ey - dy * SR, line, 6);
  ring(ex, ey, SR, edge, 8);
  ring(ex, ey, SR, line, 4, back ? 'rgba(255,90,74,.18)' : 'rgba(255,255,255,.16)');
  if (back) {
    ring(hit[0], hit[1], DR + 8, '#ff5a4a', 5);
    path(hit[0] - 14, hit[1] - 14, hit[0] + 14, hit[1] + 14, '#ff5a4a', 5);
    path(hit[0] + 14, hit[1] - 14, hit[0] - 14, hit[1] + 14, '#ff5a4a', 5);
  } else if (hit) {
    // The piece goes straight on from the point of contact. The striker is heavier, so it keeps some of its way.
    const nx = hit[0] - ex, ny = hit[1] - ey, nl = Math.sqrt(nx * nx + ny * ny) || 1, ux = nx / nl, uy = ny / nl;
    path(hit[0] + ux * DR, hit[1] + uy * DR, hit[0] + ux * (DR + 140), hit[1] + uy * (DR + 140), '#fff', 5);
    const vn = dx * ux + dy * uy, j = (1 + ED) * vn / (1 / MS + 1);
    let ax = dx - j / MS * ux, ay = dy - j / MS * uy;
    const al = Math.sqrt(ax * ax + ay * ay);
    if (al > .12) { ax /= al; ay /= al; path(ex + ax * SR, ey + ay * SR, ex + ax * (SR + 30 + 80 * al), ey + ay * (SR + 30 + 80 * al), '#fff', 4, .7); }
  }
  g.globalAlpha = 1;
  return back ? 'back' : null;
}

function mount(el, ctx) {
  const {room} = ctx;
  document.body.classList.add('ingame');
  const meSide = ctx.mine ? sideFor(ctx, ctx.mine.seat) : 0;
  const mode = ctx.players.length > 2 ? 'Doubles' : 'Singles';
  el.innerHTML = `<div class="gs gf cmg">
    ${GN.top(ctx, `Carrom ${mode}`, SVG.smile)}
    <section class="skarea cmarea" id="cmarea">
      <div class="skmsg cmmsg" id="cmmsg"></div>
      <div class="cmtally" id="cmtally"></div>
      <div class="cmboard" id="cmboard"><div class="cmin">${boardSvg(TEAM[ctx.mine ? teamOf(ctx, ctx.mine.seat) : 0])}</div>
        <div class="cmfine off" id="cmfine" role="slider" tabindex="0" aria-label="Fine aim: roll up or down to turn the line a little"><i></i></div>
        <div class="cmpow" id="cmpow" role="slider" aria-label="Power: pull down and let go to shoot" aria-valuemin="0" aria-valuemax="100" aria-valuenow="0"><div class="cmpt"><i class="cmpf"></i><b class="cmpk"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M7 9l5 5 5-5" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"/></svg></b></div></div>
        <div class="fx" id="fx" aria-hidden="true"></div></div>
    </section>
    <footer class="hud cmhud${ctx.watch ? ' watching' : ''}">${ctx.replay ? '<div class="rpbar" id="rpbar"></div>' : ctx.watch ? `<div class="cheers" role="group" aria-label="Cheer the players">${ctx.cheers.map(c => `<button type="button" data-cheer="${c}" aria-label="Send ${c}">${c}</button>`).join('')}</div>` : ''}
      <div class="hl skhl"><div class="cmicon" aria-hidden="true"><svg viewBox="-40 -40 80 80"><use href="#cmS"/></svg></div><div class="skme" id="cmme"></div></div>
      <div class="hc cmhc"><div class="cmrail off" id="cmrail"><input type="range" id="cmpos" min="0" max="1000" value="500" aria-label="Move the striker along your baseline"><span class="cmlbl">Slide to place · drag on the board to aim</span></div><div class="cmact" id="act"></div></div><div class="hr" id="hr"></div></footer>
    <aside class="side"><h3>Carrom</h3><div class="rl">${esc(rulesSummary(room.rules))}</div><div class="sb" id="sb"></div></aside>
  </div>`;
  view = {el, ctx, side: meSide, turnSeat: room.turn_seat, board: boardOf(ctx), els: {}, anim: false, live: null, t: .5, aim: null, rest: null, pull: null, fine: null, badAim: null, peer: null, pa: null, pt: null, praf: 0, timer: null, ro: null, aimSent: 0, boardN: stOf(ctx) ? stOf(ctx).n : 1};
  // Turn the board so your own line is at the bottom (watchers see it from side 0).
  ['#cmw0', '#cmw'].forEach(id => $(id, el)?.setAttribute('transform', `rotate(${-meSide * 90} 500 500)`));
  drawBoard(view.board);
  bindInput();
  el.onclick = e => {
    const b = e.target.closest('button'); if (!b) return;
    if (b.id === 'skip') view.ctx.onSkip();
    if (b.dataset.cheer) { view.ctx.onCheer(b.dataset.cheer); b.classList.remove('pop'); void b.offsetWidth; b.classList.add('pop'); }
    if (b.id === 'gmn') GN.gameOpts(view.ctx);
    if (b.id === 'gem' && view.ctx.onEmote) view.ctx.onEmote(b);
    if (b.id === 'gsc' || b.id === 'gsc2') view.sheet = GN.sheet(`<h2>Carrom</h2><p class="lead">${esc(rulesSummary(view.ctx.room.rules))}</p><div class="sb" id="ssb">${scoreboard(view.ctx)}</div><details class="cmrules"><summary>The rules</summary>${rulesHtml(view.ctx.room.rules)}</details>`);
  };
  if ('ResizeObserver' in window) { view.ro = new ResizeObserver(fit); view.ro.observe($('#cmarea', el)); }
  addEventListener('resize', fit);
  fit();
  view.timer = setInterval(clock, 250);
  update(ctx);
  const cur = ctx.players.find(p => p.seat === room.turn_seat), S = stOf(ctx);
  if (S && !S.br && S.n === 1 && !S.tr && cur && !ctx.stepped) {
    const me = cur.user_id === ctx.me;
    setTimeout(() => banner(`Carrom ${mode.toLowerCase()}!`, `${me ? 'You break' : esc(cur.name) + ' breaks'} · ${me ? 'you play' : 'plays'} white`, me), 150);
  }
}

function canShoot() {
  const c = view && view.ctx;
  return !!(c && c.myTurn && !view.anim && !view.lock && c.onShot);
}
function myStriker() { return spotFor(view.t, view.side); }
function bindInput() {
  const el = view.el, svg = $('.cmsvg', el), w = $('#cmw', el), rng = $('#cmpos', el);
  // The striker moves along the line and the aim line moves with it, keeping its direction.
  const moveTo = t => {
    view.t = Math.min(1, Math.max(0, t)); rng.value = Math.round(view.t * 1000);
    const [sx, sy] = myStriker(); placeStriker(sx, sy, overlaps(view.board, sx, sy)); showRest();
  };
  rng.oninput = () => { if (!canShoot()) return; moveTo(+rng.value / 1000); sendAim(true); };
  const toWorld = e => { const m = w.getScreenCTM(); if (!m) return null; const p = new DOMPoint(e.clientX, e.clientY).matrixTransform(m.inverse()); return [p.x, p.y]; };
  // On the board: touch the striker, or your line, and slide to move the striker; touch anywhere else and the line
  // turns to point at your finger. It stays where you leave it. Shooting is the power bar's job.
  svg.addEventListener('pointerdown', e => {
    if (!canShoot()) return;
    const p = toWorld(e); if (!p) return;
    const [lx, ly] = unrot(p[0], p[1], view.side), sx = spotX(view.t);
    const onStriker = Math.abs(ly - BY) < SR + 12 && Math.abs(lx - sx) < SR + 12;
    if (onStriker || (Math.abs(ly - BY) < 45 && lx > BX0 - 30 && lx < BX1 + 30)) {
      if (!onStriker) moveTo((lx - BX0) / (BX1 - BX0));
      sendAim(true);
      view.aim = {move: true, off: onStriker ? lx - sx : 0}; svg.setPointerCapture(e.pointerId); return;
    }
    view.aim = {}; svg.setPointerCapture(e.pointerId);
    aimAt(p);
  });
  svg.addEventListener('pointermove', e => {
    if (!view || !view.aim || !canShoot()) return;
    const p = toWorld(e); if (!p) return;
    // At most once a frame, with the newest finger position: phones send several moves a frame.
    view.aim.p = p;
    if (!view.aim.raf) view.aim.raf = requestAnimationFrame(() => {
      const a = view && view.aim; if (!a || !a.raf) return; a.raf = 0;
      if (!a.p) return;
      if (a.move) { const [lx] = unrot(a.p[0], a.p[1], view.side); moveTo((lx - a.off - BX0) / (BX1 - BX0)); sendAim(); } else aimAt(a.p);
    });
  });
  const end = () => {
    if (!view || !view.aim) return;
    const a = view.aim;
    if (a.raf) { cancelAnimationFrame(a.raf); a.raf = 0; if (a.p && canShoot()) { if (a.move) { const [lx] = unrot(a.p[0], a.p[1], view.side); moveTo((lx - a.off - BX0) / (BX1 - BX0)); } else aimAt(a.p); } }
    view.aim = null;
    if (canShoot()) { showRest(); sendAim(true); }
  };
  svg.addEventListener('pointerup', end);
  svg.addEventListener('pointercancel', end);
  bindPower(); bindFine();
}
// A direction on the real board as the shooter sees it (side 0 is the bottom), and back.
function ownDir(dx, dy, s) { const [x, y] = unrot(500 + dx * 100, 500 + dy * 100, s); return [(x - 500) / 100, (y - 500) / 100]; }
function boardDir(dx, dy, s) { const [x, y] = rot(500 + dx * 100, 500 + dy * 100, s); return [(x - 500) / 100, (y - 500) / 100]; }
// The flattest aim there is: a little above straight across the board.
const LIM = .06;
// Keeps an aim going up the board: one that would go back towards the shooter stops at the flattest allowed.
function upBoard(dx, dy) {
  let [ox, oy] = ownDir(dx, dy, view.side);
  if (oy > -LIM) { ox = (ox < 0 ? -1 : 1) * Math.sqrt(1 - LIM * LIM); oy = -LIM; }
  const l = Math.sqrt(ox * ox + oy * oy) || 1;
  return boardDir(ox / l, oy / l, view.side);
}
// The line: where you last aimed, or straight up the board at the start of your turn. It's up the whole turn.
function showRest() {
  if (!view || !canShoot()) return null;
  if (!view.rest) { const [dx, dy] = boardDir(0, -1, view.side); view.rest = {dx, dy}; }
  const [x, y] = myStriker(), r = view.rest;
  const bad = aimGuide(x, y, r.dx, r.dy, view.pull ? view.pull.pow : 0, view.side, true);
  if (bad !== view.badAim) {
    view.badAim = bad;
    say(bad ? 'Foul if you hit that piece directly: it sits on or behind your baseline. Bank off a cushion instead' : hintLine(view.ctx), bad ? 'bad' : 'mine');
  }
  return bad;
}
function setAim(dx, dy) {
  const l = Math.sqrt(dx * dx + dy * dy); if (!(l > 0)) return;
  [dx, dy] = upBoard(dx / l, dy / l);
  view.rest = {dx, dy}; showRest(); sendAim();
}
// The line points from the striker at the finger.
function aimAt(p) {
  const [x, y] = myStriker(), dx = p[0] - x, dy = p[1] - y;
  if (dx * dx + dy * dy < (SR + 6) * (SR + 6)) return;
  setAim(dx, dy);
}
// The power bar beside the board: pull the handle down for more power and let go to shoot. Push it back to the top
// to call the shot off. Other phones see it fill while you pull.
function bindPower() {
  const bar = $('#cmpow', view.el); if (!bar) return;
  const len = () => { const t = $('.cmpt', bar); return Math.max(60, (t ? t.clientHeight : bar.clientHeight) * .9); };
  bar.addEventListener('pointerdown', e => {
    if (!canShoot() || view.pull) return;
    e.preventDefault();
    const [x, y] = myStriker();
    if (overlaps(view.board, x, y)) { say('Move the striker off the piece first', 'warn'); return; }
    view.pull = {y0: e.clientY, pow: 0, id: e.pointerId}; bar.setPointerCapture(e.pointerId); bar.classList.add('pulling');
    paintPower(0);
  });
  bar.addEventListener('pointermove', e => {
    const u = view && view.pull; if (!u || e.pointerId !== u.id || !canShoot()) return;
    const pow = Math.min(1, Math.max(0, (e.clientY - u.y0) / len()));
    if (Math.abs(pow - u.pow) < .004) return;
    u.pow = pow; paintPower(pow); sendAim();
  });
  const end = e => {
    const u = view && view.pull; if (!u || e.pointerId !== u.id) return;
    view.pull = null; bar.classList.remove('pulling');
    if (e.type === 'pointerup' && canShoot() && u.pow >= .04 && view.rest) { shoot(view.rest.dx, view.rest.dy, u.pow); return; }
    paintPower(0); if (canShoot()) sendAim(true);
    if (e.type === 'pointerup' && u.pow > 0 && u.pow < .04) say('Pull the power bar further down to shoot', 'mine');
  };
  bar.addEventListener('pointerup', end);
  bar.addEventListener('pointercancel', end);
}
function paintPower(pow) {
  const bar = view && $('#cmpow', view.el); if (!bar) return;
  const v = r2(Math.min(1, Math.max(0, pow || 0)));
  if (bar.__p === v) return; bar.__p = v;
  bar.style.setProperty('--pw', v);
  bar.dataset.heat = v < .45 ? 'lo' : v < .78 ? 'mid' : 'hi';
  bar.setAttribute('aria-valuenow', Math.round(v * 100));
}
// The fine-aim wheel beside the board: roll it up or down to turn the line a tiny bit, for the last touch.
function bindFine() {
  const wh = $('#cmfine', view.el); if (!wh) return;
  const turn = deg => {
    if (!canShoot() || !view.rest) return;
    const a = deg * Math.PI / 180, c = Math.cos(a), s = Math.sin(a), {dx, dy} = view.rest;
    setAim(dx * c - dy * s, dx * s + dy * c);
  };
  wh.addEventListener('pointerdown', e => { if (!canShoot()) return; e.preventDefault(); view.fine = {y: e.clientY, id: e.pointerId}; wh.setPointerCapture(e.pointerId); wh.classList.add('rolling'); });
  wh.addEventListener('pointermove', e => {
    const f = view && view.fine; if (!f || e.pointerId !== f.id) return;
    const d = e.clientY - f.y; if (!d) return;
    f.y = e.clientY;
    // A tenth of a degree for each pixel: a whole finger's roll is only a few degrees.
    turn(d * .1);
    wh.__r = (wh.__r || 0) + d; wh.style.setProperty('--roll', (wh.__r % 8) + 'px');
  });
  const end = e => { const f = view && view.fine; if (!f || e.pointerId !== f.id) return; view.fine = null; wh.classList.remove('rolling'); if (canShoot()) sendAim(true); };
  wh.addEventListener('pointerup', end); wh.addEventListener('pointercancel', end);
  // Keyboard: the arrow keys roll it too.
  wh.addEventListener('keydown', e => { if (e.key === 'ArrowUp' || e.key === 'ArrowDown') { e.preventDefault(); turn(e.key === 'ArrowUp' ? -.25 : .25); sendAim(true); } });
}
// Others in the room see where you put the striker, where you're aiming and how hard you're pulling, a few times a
// second.
function sendAim(now) {
  const c = view && view.ctx; if (!c || !c.onAim) return;
  const t = Date.now(); if (!now && t - view.aimSent < 100) return; view.aimSent = t;
  const [x, y] = myStriker(), d = view.rest, u = view.pull;
  c.onAim({seat: c.mine && c.mine.seat, x: r1(x), y: r1(y), dx: d ? r2(d.dx) : 0, dy: d ? r2(d.dy) : 0, p: u ? r2(u.pow) : 0});
}
// A direction on the shooter's own view of the board, as a direction on the real board.
function dirFor(deg) { const a = deg * Math.PI / 180; return boardDir(Math.cos(a), Math.sin(a), view.side); }
// Someone else's aim (another phone, or the computer): it glides to each new place instead of jumping, since it comes
// only a few times a second. Their pull shows on the power bar.
function peerAim(m) {
  if (!view || !m || view.anim) return;
  const c = view.ctx; if (!c.cur || m.seat !== c.cur.seat || c.cur.user_id === c.me) return;
  const x = +m.x, y = +m.y; if (!(x >= 0 && x <= 1000 && y >= 0 && y <= 1000)) return;
  const side = sideFor(c, c.cur.seat);
  let dx = +m.dx || 0, dy = +m.dy || 0;
  const l = Math.sqrt(dx * dx + dy * dy);
  // (forward() takes a speed, so the direction is scaled up for it.)
  if (Math.abs(l - 1) < .1 && forward(dx * 100, dy * 100, side)) { dx /= l; dy /= l; } else dx = dy = 0;
  const tg = {seat: m.seat, x, y, dx, dy, p: dx ? Math.min(1, Math.max(0, +m.p || 0)) : 0, side};
  view.peer = {seat: m.seat, x, y};
  const a = view.pa;
  if (!a || a.seat !== tg.seat || !a.dx || !dx || fast()) { view.pt = null; view.pa = tg; drawPeer(); return; }
  view.pt = tg;
  if (!view.praf) view.praf = requestAnimationFrame(peerStep);
}
function drawPeer() {
  const a = view && view.pa; if (!a) return;
  placeStriker(a.x, a.y);
  aimGuide(a.x, a.y, a.dx, a.dy, a.p, a.side, !!a.dx);
  paintPower(a.p);
}
function peerStep() {
  if (!view) return;
  view.praf = 0;
  const a = view.pa, t = view.pt; if (!a || !t || view.anim) return;
  const k = .3, mix = (u, v) => u + (v - u) * k;
  a.x = mix(a.x, t.x); a.y = mix(a.y, t.y); a.p = mix(a.p, t.p);
  let dx = mix(a.dx, t.dx), dy = mix(a.dy, t.dy); const l = Math.sqrt(dx * dx + dy * dy) || 1; a.dx = dx / l; a.dy = dy / l;
  const near = Math.abs(a.x - t.x) < .5 && Math.abs(a.y - t.y) < .5 && Math.abs(a.p - t.p) < .01 && Math.abs(a.dx - t.dx) < .002 && Math.abs(a.dy - t.dy) < .002;
  if (near) { Object.assign(a, t); view.pt = null; }
  drawPeer();
  if (!near) view.praf = requestAnimationFrame(peerStep);
}
// Stop showing someone else's aim (their shot is starting, or the turn moved on).
function dropPeer() {
  if (!view) return;
  if (view.praf) cancelAnimationFrame(view.praf);
  view.praf = 0; view.pa = view.pt = view.peer = null;
}

async function shoot(dx, dy, pow) {
  const c = view.ctx, S = stOf(c), [x, y] = myStriker();
  if (!S) { say('This game started before the new Carrom rules. Start a new game to play on', 'bad'); return; }
  const shot = {x: r1(x), y: r1(y), vx: r2(dx * VMAX * pow), vy: r2(dy * VMAX * pow)};
  if (!forward(shot.vx, shot.vy, view.side)) { say('Shots go up the board, away from you', 'warn'); return; }
  aimGuide(0, 0, 0, 0, 0); view.rest = null; view.badAim = null;
  const before = view.board, res = simulate(before, shot, true), {st, board} = settle(S, c.mine.seat, seatsOf(c), before, res, view.side);
  const key = JSON.stringify(shot);
  view.lock = true;
  view.live = {key, p: play(res, before, shot)};
  sendAim(true);
  c.onShot({...shot, from: S.f || 0, p: st.p, sk: st.sk, t: st.t, bh: st.bh, board});
}

// Play a shot's frames: the striker and discs move, discs drop into pockets with a click.
function play(res, before, shot) {
  return new Promise(resolve => {
    if (!view) return resolve();
    view.anim = true;
    dropPeer(); aimGuide(0, 0, 0, 0, 0); paintPower(0);
    const ids = [-1, ...before.map(b => b[0])], st = $('#cmst', view.el);
    drawBoard(before);
    placeStriker(shot.x, shot.y);
    GN.beep('tap');
    const evs = res.events.slice();
    const frameAt = k => {
      const f = res.frames[Math.min(k, res.frames.length - 1)];
      f.forEach((pos, j) => {
        const el = j === 0 ? st : view.els[ids[j]];
        if (!el || !pos) return;
        const tr = `translate(${r1(pos[0])} ${r1(pos[1])})`;
        if (el.__tr !== tr) { el.__tr = tr; el.setAttribute('transform', tr); }
      });
      while (evs.length && evs[0].t <= k * 4) {
        const e = evs.shift();
        if (e.hit != null) { if (e.hit > .25) GN.beep('tap'); continue; }
        const el = e.i < 0 ? st : view.els[e.i];
        if (el) { el.__tr = `translate(${PK[e.p][0]} ${PK[e.p][1]})`; el.setAttribute('transform', el.__tr); el.classList.add('sunk'); }
        if (e.i >= 0) { GN.beep(colorOf(e.i) === 'q' ? 'six' : 'ok'); GN.buzz(colorOf(e.i) === 'q' ? [40, 30, 40] : 25); }
        else { GN.beep('bust'); GN.buzz([60, 40, 60]); }
      }
    };
    if (fast()) { frameAt(res.frames.length - 1); return resolve(); }
    const t0 = performance.now();
    const step = now => {
      if (!view) return resolve();
      const k = Math.min(res.frames.length - 1, Math.max(0, Math.floor((now - t0) / pace(1000 / 60))));
      frameAt(k);
      if (k < res.frames.length - 1) requestAnimationFrame(step); else resolve();
    };
    requestAnimationFrame(step);
  });
}

// What a stroke did, in words: the foul or the queen first, then what was pocketed and who shoots next.
function strokeNews(d, ctx, who, mine) {
  const potted = d.potted || [], kept = potted.filter(i => !(d.ret || []).includes(i));
  if (d.nobreak) return d.foul ? [`${who} pocketed the striker on the break. The turn passes`, 'bad']
    : d.again ? [`The break has to hit a piece. ${mine ? 'Try again' : who + ' tries again'}`, 'warn'] : ['No hit in three tries. The break passes', 'warn'];
  const pen = d.pen >= 0 ? ` and one ${NAMES[colorOf(d.pen)]} comes back as a penalty` : d.due ? `. ${mine ? 'You owe' : who + ' owes'} one piece, paid with the next one pocketed` : '';
  if (d.foul === 'striker') return [`Foul: the striker went in. ${potted.length ? 'Pieces from that shot come back' : 'Turn over'}${pen}`, 'bad'];
  if (d.foul === 'back') return [`Foul: a direct hit on a piece on or behind the baseline${pen}`, 'bad'];
  if (d.ill === 'last') return [`Foul: the last piece can't go before the queen is covered. It comes back${pen}`, 'bad'];
  if (d.ill === 'opp') return [`Foul: that was the other side's last piece. It comes back${pen}`, 'bad'];
  if (d.q === 'early') return [`The queen goes back: ${mine ? 'pocket one of yours' : who + ' needs one of their own pocketed'} first`, 'warn'];
  if (d.q === 'pend') return [mine ? '👑 Queen! Now cover her: pocket one of yours' : `👑 ${who} pocketed the queen. Next shot covers her`, 'good'];
  if (d.q === 'cover') return [mine ? '👑 Queen covered! Worth 3 when you win the board' : `👑 ${who} covered the queen`, 'good'];
  if (d.q === 'back') return [`No cover: the queen goes back to the middle`, 'warn'];
  const paid = (d.paid || []).length ? `Due paid. ` : '';
  if (d.again) return [`${paid}${mine ? 'Pocketed! Shoot again' : who + ' pocketed one and shoots again'}`, 'good'];
  if (kept.length) return [`${paid}${who} pocketed the other side's piece. Turn over`, ''];
  return [d.t === false ? `${who} missed everything` : `${who} missed`, ''];
}

// The server's (or the computer game's) shot: replay it unless this phone already played it, then show what happened.
async function animate(ev, ctx) {
  if (!view) return;
  const d = ev.data || {}, mine = ev.user_id === ctx.me, who = mine ? 'You' : esc(d.name || 'They');
  view.anim = true;
  if (d.pass) {
    say(`${who} ran out of time${d.q === 'back' ? '. The queen goes back' : ''}`, 'warn'); GN.beep('bust');
    await sleep(fast() ? 100 : 900);
  } else {
    const key = JSON.stringify({x: d.shot.x, y: d.shot.y, vx: d.shot.vx, vy: d.shot.vy});
    if (view.live && view.live.key === key) await view.live.p;
    else {
      // A replay shows the line the shooter took for a moment, then the shot.
      const sp = Math.sqrt(d.shot.vx * d.shot.vx + d.shot.vy * d.shot.vy);
      if (ctx.replay && sp && !fast() && ctx.cur) {
        if (Array.isArray(d.before)) { view.board = d.before; drawBoard(d.before); }
        placeStriker(d.shot.x, d.shot.y); aimGuide(d.shot.x, d.shot.y, d.shot.vx / sp, d.shot.vy / sp, sp / VMAX, sideFor(ctx, ctx.cur.seat), true); paintPower(sp / VMAX);
        await sleep(700); if (!view) return;
      }
      const res = simulate(d.before || view.board, d.shot, true); await play(res, d.before || view.board, d.shot);
    }
    if (!view) return;
    const [msg, cls] = strokeNews({...d, t: d.t ?? true}, ctx, who, mine);
    if (d.foul || d.ill) { fx(`Foul!<small>${d.pen >= 0 ? 'Penalty piece back' : d.due ? 'One piece owed' : 'Turn over'}</small>`, 'stamp', 1500); GN.beep('bust'); }
    else if (d.q === 'pend' || d.q === 'cover') fx(`${d.q === 'cover' ? 'Covered!' : 'Queen!'}<small>${chipDisc('q')}</small>`, 'big6 cmq', 1400);
    else if ((d.potted || []).length && !d.nobreak) fx(`${(d.potted || []).map(i => chipDisc(colorOf(i))).join('')}`, 'plus gold', 1100);
    say(msg, cls);
    await sleep(fast() ? 100 : d.foul || d.ill ? 900 : 650);
    if (d.win >= 0 && view) { view.board = Array.isArray(d.board) ? d.board : view.board; drawBoard(view.board); await boardWon(ctx, d); }
  }
  if (!view) return;
  view.board = d.newb ? RACK : Array.isArray(d.board) ? d.board : view.board;
  view.live = null; view.lock = false; dropPeer();
  drawBoard(view.board);
  view.anim = false;
  const m = $('#cmmsg', view.el); if (m) m.dataset.keep = '1';
  setTimeout(() => { if (view) { const mm = $('#cmmsg', view.el); if (mm) delete mm.dataset.keep; } }, 1800);
  await sleep(fast() ? 50 : 350);
}

function clock() {
  if (!view) return;
  const c = view.ctx, el = $('#cmtime', view.el);
  if (!c.deadline || c.room.status !== 'playing') { if (el) el.hidden = true; return; }
  const left = Math.max(0, Math.ceil((c.deadline - Date.now()) / 1000));
  if (el) { el.hidden = false; el.textContent = left + 's'; el.classList.toggle('low', left <= 5); }
  if (left <= 0 && !view.anim && c.onTimeout) c.onTimeout();
}

// The line that tells the shooter what this shot is for.
function hintLine(ctx) {
  const S = stOf(ctx); if (!S || !ctx.mine) return '';
  const t = teamOf(ctx, ctx.mine.seat), c = colourOf(ctx, t);
  if (!S.br) return `<b>Your break</b> · you play ${NAMES[c]}. Hit the pieces in the middle${S.tr ? ` (try ${S.tr + 1} of 3)` : ''}`;
  if (S.qp === t) return '<b>Cover the queen</b> · pocket one of yours on this shot';
  if (S.due[t]) return `<b>You owe ${S.due[t]}</b> · your next ${NAMES[c]} pocketed pays it`;
  if (S.again) return `<b>Shoot again</b> · you play ${NAMES[c]}`;
  return `<b>Your turn</b> · you play ${NAMES[c]}, ${leftOf(S, c)} left`;
}
function update(ctx) {
  if (!view) return;
  view.ctx = ctx;
  const {room, players} = ctx, cur = players.find(p => p.seat === room.turn_seat), el = view.el, S = stOf(ctx);
  if (!view.anim) { view.board = boardOf(ctx); drawBoard(view.board); }
  H($('#strip', el)).innerHTML = strip(ctx);
  H($('#sb', el)).innerHTML = scoreboard(ctx);
  H($('#cmtally', el)).innerHTML = tally(ctx);
  const gx = document.getElementById('gx'); if (gx) H(gx).innerHTML = queenChip(ctx);
  const ss = document.getElementById('ssb'); if (ss) H(ss).innerHTML = scoreboard(ctx);
  if (!cur) return;
  const mine = cur.user_id === ctx.me, partner = !mine && ctx.mine && teamOf(ctx, cur.seat) === myTeam(ctx);
  if (view.turnSeat !== room.turn_seat || (S && S.n !== view.boardN)) {
    const nb = S && S.n !== view.boardN;
    view.turnSeat = room.turn_seat; view.boardN = S ? S.n : 1; dropPeer(); view.rest = null; view.badAim = null; view.pull = null; if (mine) view.t = .5;
    banner(nb ? `Board ${S.n}` : mine ? 'Your turn!' : esc(cur.name) + "'s turn",
      nb ? `${mine ? 'You break' : esc(cur.name) + ' breaks'} · white` : S ? `${partner ? 'Your partner · ' : ''}${NAMES[colourOf(ctx, teamOf(ctx, cur.seat))]}` : '', mine);
  }
  GN.stripTo?.($('#strip', el));
  const show = ctx.mine || cur, st = teamOf(ctx, show.seat), sc = colourOf(ctx, st);
  H($('#cmme', el)).innerHTML = `<b>${S && S.to ? S.gp[st] : leftOf(S, sc)}</b><span>${S && S.to ? `of ${S.to} points` : `${NAMES[sc][0].toUpperCase() + NAMES[sc].slice(1)} left`}</span><span class="sktime" id="cmtime" hidden></span>`;
  const cmp = (e, v) => { if (e && e.__cmp !== v) { e.__cmp = v; e.style.setProperty('--cmp', v); } };
  cmp($('.cmicon', el), TEAM[st]); cmp($('#cmst', el), TEAM[teamOf(ctx, cur.seat)]);
  $('#cmboard', el).classList.toggle('myturn', mine);
  const rail = $('#cmrail', el); rail.classList.toggle('off', !mine || !!ctx.watch);
  // The power bar is always there (it fills while anyone pulls); the fine-aim wheel only on your shot.
  $('#cmpow', el).classList.toggle('mine', mine && !ctx.watch && !ctx.replay);
  $('#cmfine', el).classList.toggle('off', !mine || !!ctx.watch || !!ctx.replay);
  const rng = $('#cmpos', el); rng.disabled = !mine; if (mine) rng.value = Math.round(view.t * 1000);
  $('#act', el).innerHTML = mine
    ? ''
    : `<div class="wait">${GN.av(cur.seat, cur.name, cur.user_id)}<span>${partner ? 'Your partner, ' : ''}${esc(cur.name)}'s turn</span><span class="dots"><i></i><i></i><i></i></span></div>`;
  $('#hr', el).innerHTML = (ctx.isHost && !mine && !room.match_id && room.id !== 'cpu' ? `<button class="gb wide" id="skip" type="button">Skip</button>` : '') + `<button class="gb wide sco" id="gsc2" type="button" aria-label="Scores">${SVG.trophy}<span>Scores</span></button>`;
  if (!view.anim) {
    const [x, y] = strikerAt(ctx); placeStriker(x, y, mine && overlaps(view.board, x, y));
    // Your turn: the aim line is up the whole time (straight up the board until you aim). Someone else's: their line
    // while they aim.
    if (canShoot()) { if (!view.aim) showRest(); } else if (!view.peer) { aimGuide(0, 0, 0, 0, 0); paintPower(0); }
    if (!$('#cmmsg', el).dataset.keep && !(mine && view.badAim)) say(mine ? hintLine(ctx) : '', mine ? 'mine' : '');
  }
  fit();
  clock();
}

// remote: another phone's player is shooting. Never lock this phone for that.
function startTumble(remote) { if (view && !remote) view.lock = true; }
// The server turned the shot down (or the timer call failed): put the board back as the server has it.
function stopTumble(remote) {
  if (!view || remote) return;
  const l = view.live;
  if (!l) { view.lock = false; return; }
  l.p.then(() => { if (view && view.live === l) { view.live = null; view.anim = false; view.lock = false; update(view.ctx); } });
}

function unmount() {
  if (view) { clearInterval(view.timer); view.ro?.disconnect(); if (view.praf) cancelAnimationFrame(view.praf); }
  removeEventListener('resize', fit);
  view = null; document.body.classList.remove('ingame');
}

// ---------- rules ----------
const TIMERS = [0, 15, 20, 30];
const gameLen = to => +to === 25 ? 'first to 25 points' : +to === 12 ? 'first to 12 points' : 'one board';
function rulesSummary(r = {}) {
  return `${+r.players === 4 ? 'Doubles, 4 players' : 'Singles, 2 players'} · ${gameLen(r.to)}${r.timer ? ` · ${r.timer}s shots` : ''}`;
}
function rulesHtml(r = {}) {
  const to = +r.to || 0;
  return `<ul class="rules">
  <li><em>Players</em><span>Singles: 2 players sit opposite each other. Doubles: 4 players in two teams, partners opposite. The turn passes to the right.</span></li>
  <li><em>${chipDisc('w')}${chipDisc('b')}</em><span>Whoever breaks plays white, the other side black. Only your own colour counts for you.</span></li>
  <li><em>Break</em><span>The first shot of each board has to hit a piece. You get three tries, then the turn passes.</span></li>
  <li><em>Striker</em><span>Place it on your baseline, touching both lines. It either covers a red end circle fully or stays clear of it.</span></li>
  <li><em>Allowed</em><span>Shoot up the board: straight, cut at an angle, or banked off a cushion (a rebound). Pull back further for a harder shot.</span></li>
  <li><em>Not allowed</em><span>Shooting back towards yourself, and hitting a piece that touches or sits behind your own baseline directly. Bank off a cushion to reach it.</span></li>
  <li><em>Again</em><span>Pocket one of yours and you shoot again. Pocket only theirs and your turn ends; their piece stays down.</span></li>
  <li><em>${chipDisc('q')}</em><span>Once you've pocketed one of yours, you may take the queen. Cover her by pocketing one of yours on the same or the next shot, or she goes back to the middle.</span></li>
  <li><em>Fouls</em><span>Striker in a pocket, or a direct hit behind your baseline: your turn ends, pieces of yours from that shot come back, plus one more as a penalty. With none down yet, you owe one (a due) and pay it with your next piece.</span></li>
  <li><em>Last piece</em><span>Pocketing your last piece before the queen is covered, or the other side's last piece, is a foul too.</span></li>
  <li><em>Board</em><span>Pocket all of yours (once the queen is covered) to win the board: 1 point for each of their pieces left, plus 3 if you covered the queen, until you reach 22.</span></li>
  <li><em>Game</em><span>${to ? `First to ${to} points wins, or the leader after ${RU.maxBoards(to)} boards. The break moves round the table each board.` : 'One board: whoever wins it wins the game.'}</span></li></ul>`;
}
function rulesEditor(r) {
  const chips = (k, list, cur, label) => `<div class="chips" role="group" aria-label="${label}">${list.map(([v, t]) => `<button type="button" data-k="${k}" data-v="${v}" aria-pressed="${cur === v}">${t}</button>`).join('')}</div>`;
  const pl = +r.players === 4 ? 4 : 2, to = +r.to || 0;
  return `<div class="field"><b>Players</b>${chips('players', [[2, 'Singles · 2'], [4, 'Doubles · 4']], pl, 'Players')}
    <p class="small muted" style="margin:6px 0 0">${pl === 4 ? 'Two teams of two. Partners sit opposite and share the score.' : 'One against one, facing each other.'}</p></div>
  <div class="field"><b>Game length</b>${chips('to', [[0, 'One board'], [12, 'To 12'], [25, 'To 25']], to, 'Game length')}
    <p class="small muted" style="margin:6px 0 0">${to ? `First to ${to} points, or the leader after ${RU.maxBoards(to)} boards.` : 'Win the board, win the game.'}</p></div>
  <div class="field"><b>Time for each shot</b>${chips('timer', TIMERS.map(t => [t, t ? t + 's' : 'Off']), r.timer ?? 20, 'Time for each shot')}
    <p class="small muted" style="margin:6px 0 0">${(r.timer ?? 20) ? 'When time runs out, the turn passes.' : 'No countdown. Players can take as long as they like.'}</p></div>`;
}
function bindRulesEditor(root, rules, onChange) {
  let r = {players: 2, to: 0, timer: 20, ...rules};
  delete r.turns;
  const draw = () => { root.innerHTML = rulesEditor(r); };
  draw();
  root.onclick = e => {
    const b = e.target.closest('button[data-k]'); if (!b) return;
    r = {...r, [b.dataset.k]: +b.dataset.v};
    draw(); onChange({...r});
  };
}
// The lobby's start button: carrom is for 2 players, or 4 in doubles.
function startLabel(n, rules = {}) {
  const want = +rules.players === 4 ? 4 : 2;
  if (n === 4) return {label: 'Start doubles'};
  if (n === 2) return {label: want === 4 ? 'Start singles (2 players)' : 'Start singles'};
  if (n < 2) return {label: 'Waiting for another player', off: true};
  return {label: 'Doubles needs 4 players', off: true};
}
function resultChips(p) {
  const s = stats(shots(p));
  return s.shots ? `<div class="rs cmrs"><span>${chipDisc('w')} ${s.w}</span><span>${chipDisc('b')} ${s.b}</span>${s.q ? `<span>${chipDisc('q')}</span>` : ''}</div>` : '';
}
function podiumNote(p) {
  const s = stats(shots(p));
  return `${s.boards ? `Won ${s.boards} board${s.boards === 1 ? '' : 's'} · ` : ''}${s.w + s.b} pieces${s.q ? ' · covered the queen' : ''}`;
}

// ---------- saved games ----------
function shotLine(s) {
  if (s.bw != null) return `<li class="ladder cmbw"><span class="rn">+${s.pts}</span><span class="rr"><b>Won board ${s.bw}</b>${s.q ? ' with the queen' : ''}</span></li>`;
  const text = s.pass ? '<em>Out of time</em>' : s.nb ? '<em>Break missed</em>' : s.f === 'striker' ? '<em>Foul: striker pocketed</em>'
    : s.f === 'back' ? '<em>Foul: hit behind the baseline</em>' : s.i ? '<em>Foul: last piece</em>' : s.c ? s.c.split('').map(chipDisc).join('') : '<em>Missed</em>';
  const q = s.q === 'cover' ? '<small>Queen covered</small>' : s.q === 'pend' ? '<small>Queen in</small>' : s.q === 'back' || s.q === 'early' ? '<small>Queen back</small>' : '';
  return `<li class="${s.f || s.i ? 'snake' : s.c ? 'ladder' : ''}"><span class="rn">${s.pass ? '⏱' : s.f || s.i ? '✕' : s.c ? '+' : '·'}</span><span class="rr">${text}</span>${q}</li>`;
}
function scorecard(g) {
  const detail = g.players.map(p => {
    const list = p.results || [], s = stats(list);
    let lastB = null;
    const lines = list.map(x => {
      const b = x.bw ?? x.b, head = b != null && b !== lastB && list.some(y => (y.bw ?? y.b) !== b) ? `<li class="cmbh">Board ${b}</li>` : '';
      if (b != null) lastB = b;
      return head + shotLine(x);
    }).join('');
    return `<section class="pcard${p.rank === 1 ? ' win' : ''}"><div class="ph">${GN.av(p.seat, p.name, p.user_id)}<div class="grow"><b>${esc(p.name)}</b><div class="small muted">${GN.ordinal(p.rank)} place · ${p.score} points</div></div><span class="tot">${p.score}</span></div>
    <div class="stats">${[['Shots', s.shots], ['Boards won', s.boards], ['White', s.w], ['Black', s.b], ['Queen', s.q ? 'Covered' : '–'], ['Fouls', s.fouls]].map(([k, v]) => `<div><b>${v}</b><span>${k}</span></div>`).join('')}</div>
    <ol class="rlist skl cml">${lines || '<li class="na">No shots</li>'}</ol></section>`;
  }).join('');
  return `<h3 class="sech">Every shot</h3><div class="pcards">${detail}</div>`;
}

// ---------- the computer game (js/cpu.js) ----------
// The same rules as public.carrom_shot, on this phone.
const local = {
  init(players, rules) { const S = RU.init(players.map(p => p.seat), rules); return {...S, pos: RACK.map(b => b.slice())}; },
  // shot: what shoot() sends ({x, y, vx, vy, p, sk, t, bh, board}), or a bare {x, y, vx, vy} from the computer.
  shot(room, players, p, shot, mkEvent) {
    const S = room.state, seats = players.filter(q => !q.forfeit).map(q => q.seat), before = S.pos;
    let st, board;
    if (Array.isArray(shot.board)) { st = {p: shot.p, sk: shot.sk, t: shot.t, bh: shot.bh}; board = shot.board; }
    else ({st, board} = settle(S, p.seat, seats, before, simulate(before, shot, false), +S.sd[p.seat]));
    const out = RU.stroke(S, p.seat, st, seats), T = RU.teamOf(S, p.seat), N = out.s;
    const res = {c: st.p.map(colorOf).join(''), b: S.n};
    if (out.foul) res.f = out.foul; if (out.ill) res.i = out.ill; if (out.q) res.q = out.q; if (out.nobreak) res.nb = true;
    p.state = {...p.state, results: [...(p.state.results || []), res]};
    if (out.win >= 0) players.filter(q => RU.teamOf(N, q.seat) === T).forEach(q => { q.state = {...q.state, results: [...(q.state.results || []), {bw: S.n, pts: out.pts, q: out.qpts > 0}]}; });
    players.forEach(q => { q.score = N.gp[RU.teamOf(N, q.seat)] || 0; });
    const {s: _s, left: _l, ...o} = out;
    const ev = mkEvent({shot: {x: shot.x, y: shot.y, vx: shot.vx, vy: shot.vy}, before, board, potted: st.p, sk: st.sk, bh: st.bh, n: S.n, auto: false, name: p.name,
      ...o, gp: N.gp, bs: N.bs, qc: N.qc, qp: N.qp, due2: N.due, score: p.score});
    if (out.over) { room.status = 'finished'; room.turn_seat = null; room.state = {}; }
    else { room.state = {...N, pos: out.newb ? RACK.map(b => b.slice()) : board, f: ev.id}; room.turn_seat = out.next; }
    return ev;
  },
  // No stroke this turn (time ran out or a skip): the turn passes, as public.carrom_pass does. board: the board the
  // server wrote, when there is one (a replay); otherwise any piece that comes back goes to the middle.
  pass(room, players, p, mkEvent, board) {
    const S = room.state, seats = players.filter(q => !q.forfeit).map(q => q.seat), out = RU.pass(S, p.seat, seats), N = out.s;
    const after = Array.isArray(board) ? board : placeBack(S.pos, (out.ret || []).filter(id => !S.pos.some(b => b[0] === id)));
    p.state = {...p.state, results: [...(p.state.results || []), {pass: true, auto: true, q: out.q}]};
    players.forEach(q => { q.score = N.gp[RU.teamOf(N, q.seat)] || 0; });
    const {s: _s, left: _l, ...o} = out;
    const ev = mkEvent({pass: true, before: S.pos, board: after, potted: [], n: S.n, auto: true, name: p.name, ...o, gp: N.gp, bs: N.bs, qc: N.qc, qp: N.qp, due2: N.due, score: p.score});
    room.state = {...N, pos: after, f: ev.id}; room.turn_seat = out.next;
    return ev;
  },
  async botShot(room, players, p, skill) {
    const S = room.state, side = +S.sd[p.seat];
    return bestShot(S.pos, side, skill, {S, seat: p.seat, seats: players.filter(q => !q.forfeit).map(q => q.seat)});
  },
  side: (room, seat) => +room.state.sd[seat]
};

const art = `<svg viewBox="0 0 150 110" aria-hidden="true"><ellipse cx="75" cy="102" rx="60" ry="6" fill="rgba(0,0,0,.3)"/>
<g transform="translate(29 6) rotate(0)"><rect width="92" height="92" rx="9" fill="#5a2410"/><rect x="7" y="7" width="78" height="78" fill="#ecc98c"/>
<circle cx="12" cy="12" r="5" fill="#120804"/><circle cx="80" cy="12" r="5" fill="#120804"/><circle cx="12" cy="80" r="5" fill="#120804"/><circle cx="80" cy="80" r="5" fill="#120804"/>
<circle cx="46" cy="46" r="15" fill="none" stroke="#3a1c0a" stroke-width="1.3"/><path d="M24 70H68M24 74H68M24 18H68M24 22H68" stroke="#3a1c0a" stroke-width="1"/>
<circle cx="46" cy="46" r="4" fill="#c81e24"/><circle cx="40" cy="42" r="4" fill="#f6ead0" stroke="#9a8460" stroke-width=".8"/><circle cx="52" cy="42" r="4" fill="#2a2424"/><circle cx="40" cy="50" r="4" fill="#2a2424"/><circle cx="52" cy="50" r="4" fill="#f6ead0" stroke="#9a8460" stroke-width=".8"/><circle cx="46" cy="38" r="4" fill="#2a2424"/><circle cx="46" cy="54" r="4" fill="#f6ead0" stroke="#9a8460" stroke-width=".8"/>
<circle cx="58" cy="72" r="5.5" fill="#e4eef4" stroke="#2ec4b6" stroke-width="2"/><path d="M58 72L50 52" stroke="#fff" stroke-width="1.4" stroke-dasharray="1.5 3"/></g></svg>`;

window.GAMES.carrom = {
  id: 'carrom', title: 'Carrom',
  blurb: 'Real carrom for 2 or 4: pocket your colour, cover the queen, win the board.',
  art, defaults: {players: 2, to: 0, timer: 20}, unit: 'points',
  // The computer game: one computer opponent in singles, three (a partner and two opponents) in doubles.
  cpuBots: r => +r.players === 4 ? 3 : 1,
  rulesSummary, rulesHtml, rulesEditor, bindRulesEditor, startLabel, resultChips, podiumNote, scorecard,
  mount, update, animate, startTumble, stopTumble, unmount, peerAim,
  canAct: () => false, keyAction: () => {},
  local,
  // Shared with the computer game (js/cpu.js) and the tests.
  sim: {RACK, COLOR, colorOf, sideOf, spotFor, spotX, simulate, placeBack, settle, facts, forward, bestShot, overlaps, rot, unrot, VMAX, BACK},
  _test: {
    // Show the aim for a screenshot, or take a shot, without a finger: t is the slider (0..1), deg the direction
    // as the shooter sees it (-90 is straight up the board), pow 0..1.
    can: () => canShoot(),
    aim(t, deg, pow) { if (!canShoot()) return false; view.t = t; const [x, y] = myStriker(); placeStriker(x, y); const [dx, dy] = dirFor(deg); view.aim = null; view.rest = {dx, dy}; aimGuide(x, y, dx, dy, pow, view.side, true); return true; },
    shoot(t, deg, pow) { if (!canShoot()) return false; view.t = t; view.aim = null; const [dx, dy] = dirFor(deg); shoot(dx, dy, pow); return true; },
    async best() { if (!canShoot()) return null; const c = view.ctx, S = stOf(c); return bestShot(view.board, view.side, 1, S && {S, seat: c.mine.seat, seats: seatsOf(c)}); },
    shootRaw(s) { if (!canShoot()) return false; const [lx] = unrot(s.x, s.y, view.side); view.t = (lx - BX0) / (BX1 - BX0); const sp = Math.sqrt(s.vx * s.vx + s.vy * s.vy); shoot(s.vx / sp, s.vy / sp, sp / VMAX); return true; },
    rest: () => view && view.rest && [view.rest.dx, view.rest.dy],
    board: () => view && view.board,
    side: () => view && view.side
  }
};
}
