// Carrom: the third game in Game Night. Flick the striker from your baseline and pocket the discs.
// White 20, black 10, the red queen 50. Pocket one and you shoot again; pocket the striker and it's a foul (-10).
//
// The shot runs on a fixed-step physics model (only + - * / and Math.sqrt, so every phone gets the same
// result from the same shot). The shooter's phone plays it straight away and sends the shot and its outcome to
// public.carrom_shot (supabase/migrations/0028_carrom.sql), which checks the turn, the striker's place and the
// final board, and keeps the score. Everyone else replays the same shot from the board the server stored.
window.GAMES = window.GAMES || {};
{
// ---------- the board (board units: the playing surface is 1000 x 1000) ----------
// These must match supabase/migrations/0028_carrom.sql.
const DR = 26, SR = 33, PR = 44, BY = 860, BX0 = 200, BX1 = 800, VMAX = 2600;
const PK = [[40, 40], [960, 40], [40, 960], [960, 960]];
const DT = 1 / 240, FR = 520, EW = .72, ED = .92, MS = 1.6, STEPS = 240 * 14;
const PTS = {q: 50, w: 20, b: 10};
const COLORS = ['#2ec4b6', '#ffc94d', '#ff8fa3', '#8ecae6', '#b9e769', '#f4a261', '#cdb4db', '#ffd6a5'];
const $ = (s, r = document) => r.querySelector(s);
// Writes a part of the screen only when it changed. Rewriting it on every update (every few seconds, and on every
// move) restarted its animations, reloaded photos and could swallow a tap that landed at that moment.
const H = e => ({set innerHTML(v) { if (e && e.__h !== v) { e.__h = v; e.innerHTML = v; } }});
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({'&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'}[c]));
const fast = () => matchMedia('(prefers-reduced-motion: reduce)').matches;
const sleep = ms => new Promise(r => setTimeout(r, ms));
const r1 = n => Math.round(n * 10) / 10;
const r2 = n => Math.round(n * 100) / 100;

// The starting rack: the queen in the middle, six around her, twelve around them.
// Ids: 0 is the queen, the rest are white or black (COLOR).
// Written out (not worked out with cos and sin) so every phone and the server start from exactly the same spots.
const RACK = [[0, 500, 500], [1, 500, 447.4], [2, 545.6, 473.7], [3, 545.6, 526.3], [4, 500, 552.6], [5, 454.4, 526.3], [6, 454.4, 473.7],
  [7, 500, 394.8], [8, 591.1, 447.4], [9, 591.1, 552.6], [10, 500, 605.2], [11, 408.9, 552.6], [12, 408.9, 447.4],
  [13, 545.6, 421.1], [14, 591.1, 500], [15, 545.6, 578.9], [16, 454.4, 578.9], [17, 408.9, 500], [18, 454.4, 421.1]];
const COLOR = 'qwbwbwbbwbwbwwbwbwb'.split('');
const colorOf = i => COLOR[i] || 'b';

// Which side of the board a player shoots from (0 bottom, 1 left, 2 top, 3 right), by their place at the table.
function sideOf(players, seat) {
  const order = [...players].map(p => p.seat).sort((a, b) => a - b), k = Math.max(0, order.indexOf(seat));
  return order.length === 2 ? [0, 2][k] : k % 4;
}
// A point on side 0 turned to side s (quarter turns about the middle of the board).
function rot(x, y, s) { return s === 1 ? [1000 - y, x] : s === 2 ? [1000 - x, 1000 - y] : s === 3 ? [y, 1000 - x] : [x, y]; }
function unrot(x, y, s) { return rot(x, y, (4 - s) % 4); }
// The striker's spot for slider position t (0..1) on side s.
const spotFor = (t, s) => rot(r1(BX0 + (BX1 - BX0) * Math.min(1, Math.max(0, t))), BY, s);

// ---------- physics ----------
// board: [[id, x, y], ...]; shot: {x, y, vx, vy}. Returns the frames to draw (60 a second), what went in, and the new board.
function simulate(board, shot, record) {
  const all = [{i: -1, x: shot.x, y: shot.y, vx: shot.vx, vy: shot.vy, r: SR, im: 1 / MS, on: true}];
  for (const [i, x, y] of board) all.push({i, x, y, vx: 0, vy: 0, r: DR, im: 1, on: true});
  const n = all.length, frames = [], events = [];
  let lastHit = -99, step = 0;
  for (; step < STEPS; step++) {
    let moving = false;
    for (let k = 0; k < n; k++) { const o = all[k]; if (o.on && (o.vx !== 0 || o.vy !== 0)) { o.x += o.vx * DT; o.y += o.vy * DT; } }
    for (let k = 0; k < n; k++) {
      const o = all[k]; if (!o.on) continue;
      if (o.x < o.r) { o.x = o.r; if (o.vx < 0) o.vx = -o.vx * EW; }
      else if (o.x > 1000 - o.r) { o.x = 1000 - o.r; if (o.vx > 0) o.vx = -o.vx * EW; }
      if (o.y < o.r) { o.y = o.r; if (o.vy < 0) o.vy = -o.vy * EW; }
      else if (o.y > 1000 - o.r) { o.y = 1000 - o.r; if (o.vy > 0) o.vy = -o.vy * EW; }
    }
    for (let a = 0; a < n; a++) {
      const A = all[a]; if (!A.on) continue;
      for (let b = a + 1; b < n; b++) {
        const B = all[b]; if (!B.on) continue;
        const dx = B.x - A.x, dy = B.y - A.y, R = A.r + B.r, d2 = dx * dx + dy * dy;
        if (d2 >= R * R || d2 === 0) continue;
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
  return {frames, events, steps: step, board: left, potted: events.filter(e => e.i >= 0).map(e => e.i), foul: !all[0].on};
}

// After a foul, the discs that went in come back: the middle first, then rings around it.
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

// The rules for one shot. The server does the same sum (private.carrom_points).
function outcome(res) {
  const potted = res.potted, foul = res.foul;
  const board = foul ? placeBack(res.board, potted) : res.board;
  const pts = foul ? -10 : potted.reduce((s, i) => s + PTS[colorOf(i)], 0);
  return {board, potted, foul, pts, again: !foul && potted.length > 0 && board.length > 0, clear: board.length === 0};
}
const overlaps = (board, x, y) => board.some(([, bx, by]) => (bx - x) * (bx - x) + (by - y) * (by - y) < (SR + DR) * (SR + DR));

// The computer's shot: try the striker at a few spots, aim each disc at the nearer pockets, keep the best.
// skill 0..1 adds a small wobble to the aim, so it misses sometimes, like a person.
async function bestShot(board, side, skill = .75) {
  let best = null;
  const spots = [.12, .3, .5, .7, .88];
  for (const t of spots) {
    const [sx, sy] = spotFor(t, side);
    if (overlaps(board, sx, sy)) continue;
    for (const [id, bx, by] of board) {
      const pk = [...PK].sort((a, b) => ((a[0] - bx) ** 2 + (a[1] - by) ** 2) - ((b[0] - bx) ** 2 + (b[1] - by) ** 2)).slice(0, 2);
      for (const [px, py] of pk) {
        const ux = px - bx, uy = py - by, ul = Math.sqrt(ux * ux + uy * uy) || 1;
        const gx = bx - ux / ul * (DR + SR), gy = by - uy / ul * (DR + SR);
        const ax = gx - sx, ay = gy - sy, al = Math.sqrt(ax * ax + ay * ay) || 1;
        for (const pw of [.42, .62]) {
          const shot = {x: sx, y: sy, vx: r2(ax / al * VMAX * pw), vy: r2(ay / al * VMAX * pw)};
          const o = outcome(simulate(board, shot, false));
          const score = o.pts + (o.again ? 8 : 0) - (o.foul ? 25 : 0) + (o.potted.includes(id) ? 2 : 0);
          if (!best || score > best.score) best = {score, shot};
        }
      }
    }
    await sleep(0);
  }
  if (!best) { const [sx, sy] = spotFor(.5, side); const [tx, ty] = [500, 500]; const l = Math.sqrt((tx - sx) ** 2 + (ty - sy) ** 2); best = {shot: {x: sx, y: sy, vx: r2((tx - sx) / l * 1600), vy: r2((ty - sy) / l * 1600)}}; }
  const wob = (1 - skill) * .09 * (Math.random() - .5), c = Math.cos(wob), s = Math.sin(wob), {vx, vy} = best.shot;
  return {...best.shot, vx: r2(vx * c - vy * s), vy: r2(vx * s + vy * c)};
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
  // Two stacked layers with the same frame: the board art below (drawn once), the moving pieces above.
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
      <g id="cmaim" pointer-events="none"></g>
      <use id="cmst" href="#cmS" class="cmst"/>
    </g>
  </svg>`;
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
function turnsOf(p) { return (p.state && +p.state.turns) || 0; }
function shots(p) { return (p.state && p.state.results) || []; }
function stats(list) {
  const all = list.map(s => s.c || '').join('');
  return {w: (all.match(/w/g) || []).length, b: (all.match(/b/g) || []).length, q: all.includes('q'), fouls: list.filter(s => s.f).length,
    shots: list.filter(s => !s.pass).length, best: Math.max(0, ...list.map(s => s.pts || 0))};
}
function boardOf(ctx) {
  const l = ctx.last;
  return l && l.round === ctx.room.round && l.data && Array.isArray(l.data.board) ? l.data.board : RACK;
}

function strip(ctx) {
  const {room, players} = ctx, n = room.rules.turns || 8;
  return players.map(p => {
    const on = p.seat === room.turn_seat;
    return `<div class="sp${on ? ' on' : ''}${p.user_id === ctx.me ? ' me' : ''}" style="--p:${Math.min(100, turnsOf(p) / n * 100)}"><div class="ring">${GN.av(p.seat, p.name, p.user_id)}<i class="pc" style="background:${COLORS[p.seat % COLORS.length]}"></i></div><b>${p.user_id === ctx.me ? 'You' : esc(p.name)}</b><span>${p.score}</span></div>`;
  }).join('');
}
function scoreboard(ctx) {
  const {room, players} = ctx, fin = room.status === 'finished', n = room.rules.turns || 8;
  const ranked = [...players].sort((a, b) => b.score - a.score || a.seat - b.seat);
  return ranked.map(p => {
    const on = !fin && p.seat === room.turn_seat, s = stats(shots(p));
    return `<div class="pl${on ? ' on' : ''}"><div class="tp">${GN.av(p.seat, p.name, p.user_id)}<span class="nm">${esc(p.name)}${p.user_id === ctx.me ? ' (you)' : ''}</span><span class="tot">${p.score}</span></div>
    <div class="sub">${on ? 'shooting · ' : ''}turn ${Math.min(n, turnsOf(p) + (on ? 1 : 0))} of ${n}</div><div class="bar"><i style="width:${Math.min(100, turnsOf(p) / n * 100)}%;background:${COLORS[p.seat % COLORS.length]}"></i></div>
    <div class="rs cmrs"><span>${chipDisc('w')} ${s.w}</span><span>${chipDisc('b')} ${s.b}</span>${s.q ? `<span>${chipDisc('q')} Queen</span>` : ''}${s.fouls ? `<span class="sn">Fouls ${s.fouls}</span>` : ''}</div></div>`;
  }).join('');
}
function say(html, cls = '') {
  if (!view) return;
  const m = $('#cmmsg', view.el); if (!m) return;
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
function fit() {
  if (!view) return;
  const w = $('#cmarea', view.el), b = $('#cmboard', view.el); if (!w || !b) return;
  const cs = getComputedStyle(w), m = $('#cmmsg', view.el), r = $('#cmrail', view.el);
  const s = Math.floor(Math.min(w.clientWidth - parseFloat(cs.paddingLeft) - parseFloat(cs.paddingRight), w.clientHeight - (m ? m.offsetHeight + 8 : 0) - (r ? r.offsetHeight + 8 : 0)));
  b.style.width = b.style.height = Math.max(220, s) + 'px';
  if (r) r.style.width = Math.max(220, s) * .62 + 'px';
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
    el.setAttribute('transform', `translate(${r1(x)} ${r1(y)})`);
  }
}
function placeStriker(x, y, bad) {
  const s = view && $('#cmst', view.el); if (!s) return;
  s.setAttribute('transform', `translate(${r1(x)} ${r1(y)})`);
  // A striker that went into a pocket (a foul) comes back for the next shot.
  s.classList.remove('sunk'); s.classList.toggle('bad', !!bad); s.style.display = '';
}
function curSide(ctx) { const c = ctx.cur; return c ? sideOf(ctx.players, c.seat) : 0; }
function strikerAt(ctx) {
  const side = curSide(ctx);
  if (view.peer && view.peer.seat === ctx.room.turn_seat) return [view.peer.x, view.peer.y];
  return spotFor(ctx.cur && ctx.cur.user_id === ctx.me ? view.t : .5, side);
}

// The aim guide: a dotted line to the first thing the striker meets, a ghost striker there, and where a disc would go.
function aimGuide(x, y, dx, dy, pow) {
  const g = view && $('#cmaim', view.el); if (!g) return;
  if (!pow) { g.innerHTML = ''; return; }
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
  const ex = x + dx * t, ey = y + dy * t;
  let extra = '';
  if (hit) {
    const nx = hit[0] - ex, ny = hit[1] - ey, nl = Math.sqrt(nx * nx + ny * ny) || 1;
    extra = `<path d="M${P(hit[0], hit[1])}L${P(hit[0] + nx / nl * 150, hit[1] + ny / nl * 150)}" stroke="#fff" stroke-width="4" stroke-dasharray="2 12" stroke-linecap="round" opacity=".85"/>`;
  } else {
    const rx = (walls[0] <= walls[1]) ? -dx : dx, ry = (walls[0] <= walls[1]) ? dy : -dy;
    extra = `<path d="M${P(ex, ey)}L${P(ex + rx * 110, ey + ry * 110)}" stroke="#fff" stroke-width="3" stroke-dasharray="2 12" stroke-linecap="round" opacity=".5"/>`;
  }
  const heat = pow < .45 ? '#7be08a' : pow < .78 ? '#ffd54d' : '#ff6b5b';
  const pull = 60 + pow * 150;
  g.innerHTML = `<path d="M${P(x, y)}L${P(ex, ey)}" stroke="rgba(0,0,0,.35)" stroke-width="7" stroke-linecap="round" stroke-dasharray="2 14" transform="translate(3 4)"/>
    <path d="M${P(x, y)}L${P(ex, ey)}" stroke="#fff" stroke-width="5" stroke-linecap="round" stroke-dasharray="2 14"/>
    <circle cx="${r1(ex)}" cy="${r1(ey)}" r="${SR}" fill="rgba(255,255,255,.18)" stroke="#fff" stroke-width="3" stroke-dasharray="6 6"/>${extra}
    <path d="M${P(x, y)}L${P(x - dx * pull, y - dy * pull)}" stroke="${heat}" stroke-width="${10 + pow * 8}" stroke-linecap="round" opacity=".9"/>
    <circle cx="${r1(x)}" cy="${r1(y)}" r="${SR + 9}" fill="none" stroke="rgba(0,0,0,.25)" stroke-width="7"/>
    <circle cx="${r1(x)}" cy="${r1(y)}" r="${SR + 9}" fill="none" stroke="${heat}" stroke-width="7" stroke-linecap="round" pathLength="100" stroke-dasharray="${r1(pow * 100)} 100" transform="rotate(-90 ${r1(x)} ${r1(y)})"/>`;
}

function mount(el, ctx) {
  const {room} = ctx;
  document.body.classList.add('ingame');
  const meSide = ctx.mine ? sideOf(ctx.players, ctx.mine.seat) : 0;
  el.innerHTML = `<div class="gs cmg">
    <header class="gbar"><a class="gb" href="${ctx.back || '#/'}" aria-label="${ctx.back ? 'Back to the tournament' : 'Back to the menu'}">${SVG.back}</a>
      <div class="gt"><b>${esc(room.name)}</b><span>Carrom (Beta)${ctx.watch ? ' · Watching live' : room.match_id ? ' · Tournament match' : room.id === 'cpu' ? ' · Practice vs computer' : ' · Room ' + esc(room.code)}</span></div>
      <button class="gb sco" id="gsc" type="button" aria-label="Scores">${SVG.trophy}</button><button class="gb" id="gmn" type="button" aria-label="Menu" aria-haspopup="dialog">${SVG.menu}</button></header>
    <div class="strip" id="strip"></div>
    ${GN.rstrip(ctx, SVG.smile)}
    <section class="skarea cmarea" id="cmarea">
      <div class="skmsg cmmsg" id="cmmsg"></div>
      <div class="cmboard" id="cmboard"><div class="cmin">${boardSvg(COLORS[(ctx.mine ? ctx.mine.seat : 0) % COLORS.length])}</div>
        <div class="fx" id="fx" aria-hidden="true"></div></div>
      <div class="cmrail" id="cmrail"><input type="range" id="cmpos" min="0" max="1000" value="500" aria-label="Move the striker along your line"><span class="cmlbl">Slide to place the striker</span></div>
    </section>
    <footer class="hud cmhud${ctx.watch ? ' watching' : ''}">${ctx.watch ? `<div class="cheers" role="group" aria-label="Cheer the players">${ctx.cheers.map(c => `<button type="button" data-cheer="${c}" aria-label="Send ${c}">${c}</button>`).join('')}</div>` : ''}
      <div class="hl skhl"><div class="cmicon" aria-hidden="true"><svg viewBox="-40 -40 80 80"><use href="#cmS"/></svg></div><div class="skme" id="cmme"></div></div>
      <div class="hc" id="act"></div><div class="hr" id="hr"></div></footer>
    <aside class="side"><h3>Carrom</h3><div class="rl">${esc(rulesSummary(room.rules))}</div><div class="sb" id="sb"></div></aside>
  </div>`;
  view = {el, ctx, side: meSide, turnSeat: room.turn_seat, board: boardOf(ctx), els: {}, anim: false, live: null, t: .5, aim: null, peer: null, timer: null, ro: null, aimSent: 0};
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
    if (b.id === 'gsc' || b.id === 'gsc2') view.sheet = GN.sheet(`<h2>Carrom</h2><p class="lead">${esc(rulesSummary(view.ctx.room.rules))}</p><div class="sb" id="ssb">${scoreboard(view.ctx)}</div>`);
  };
  if ('ResizeObserver' in window) { view.ro = new ResizeObserver(fit); view.ro.observe($('#cmarea', el)); }
  addEventListener('resize', fit);
  fit();
  view.timer = setInterval(clock, 250);
  update(ctx);
  const cur = ctx.players.find(p => p.seat === room.turn_seat);
  if (!ctx.players.some(p => shots(p).length) && cur) setTimeout(() => banner('Carrom!', cur.user_id === ctx.me ? 'You break' : esc(cur.name) + ' breaks', cur.user_id === ctx.me), 150);
}

function canShoot() {
  const c = view && view.ctx;
  return !!(c && c.myTurn && !view.anim && !view.lock && c.onShot);
}
function myStriker() { return spotFor(view.t, view.side); }
function bindInput() {
  const el = view.el, svg = $('.cmsvg', el), w = $('#cmw', el), rng = $('#cmpos', el);
  rng.oninput = () => {
    if (!canShoot()) return;
    view.t = +rng.value / 1000;
    const [x, y] = myStriker(); placeStriker(x, y, overlaps(view.board, x, y));
    sendAim(true);
  };
  const toWorld = e => { const m = w.getScreenCTM(); if (!m) return null; const p = new DOMPoint(e.clientX, e.clientY).matrixTransform(m.inverse()); return [p.x, p.y]; };
  svg.addEventListener('pointerdown', e => {
    if (!canShoot()) return;
    const [x, y] = myStriker();
    if (overlaps(view.board, x, y)) { say('Move the striker off the disc first', 'warn'); return; }
    const p = toWorld(e); if (!p) return;
    // Touching near your own line moves the striker there; anywhere else starts the aim.
    const [lx, ly] = unrot(p[0], p[1], view.side);
    if (Math.abs(ly - BY) < 45 && Math.abs(lx - (BX0 + (BX1 - BX0) * view.t)) > SR + 10 && lx > BX0 - 30 && lx < BX1 + 30) {
      view.t = Math.min(1, Math.max(0, (lx - BX0) / (BX1 - BX0))); rng.value = Math.round(view.t * 1000);
      const [sx, sy] = myStriker(); placeStriker(sx, sy, overlaps(view.board, sx, sy)); sendAim(true);
      view.aim = {drag: true, start: p, move: true}; svg.setPointerCapture(e.pointerId); return;
    }
    view.aim = {start: p, pow: 0}; svg.setPointerCapture(e.pointerId);
    aimFrom(p);
  });
  svg.addEventListener('pointermove', e => {
    if (!view || !view.aim || !canShoot()) return;
    const p = toWorld(e); if (!p) return;
    if (view.aim.move) {
      const [lx] = unrot(p[0], p[1], view.side);
      view.t = Math.min(1, Math.max(0, (lx - BX0) / (BX1 - BX0))); rng.value = Math.round(view.t * 1000);
      const [sx, sy] = myStriker(); placeStriker(sx, sy, overlaps(view.board, sx, sy)); sendAim(); return;
    }
    aimFrom(p);
  });
  const end = e => {
    if (!view || !view.aim) return;
    const a = view.aim; view.aim = null;
    if (a.move || !canShoot()) { aimGuide(0, 0, 0, 0, 0); return; }
    if (e.type === 'pointercancel' || !a.pow || a.pow < .06) { aimGuide(0, 0, 0, 0, 0); sendAim(true); if (a.pow) say('Pull back further to shoot', 'mine'); return; }
    shoot(a.dx, a.dy, a.pow);
  };
  svg.addEventListener('pointerup', end);
  svg.addEventListener('pointercancel', end);
}
// Pull back from the striker like a slingshot: the shot goes the other way, harder the further you pull.
function aimFrom(p) {
  const [x, y] = myStriker();
  let dx = x - p[0], dy = y - p[1];
  const len = Math.sqrt(dx * dx + dy * dy);
  if (len < 8) { view.aim.pow = 0; aimGuide(0, 0, 0, 0, 0); return; }
  dx /= len; dy /= len;
  const pow = Math.min(1, Math.max(0, (len - 25) / 330));
  Object.assign(view.aim, {dx, dy, pow});
  aimGuide(x, y, dx, dy, pow);
  sendAim();
}
// Others in the room see where you put the striker and where you're aiming (a few times a second).
function sendAim(now) {
  const c = view && view.ctx; if (!c || !c.onAim) return;
  const t = Date.now(); if (!now && t - view.aimSent < 120) return; view.aimSent = t;
  const [x, y] = myStriker(), a = view.aim;
  c.onAim({seat: c.mine && c.mine.seat, x: r1(x), y: r1(y), dx: a && a.dx ? r2(a.dx) : 0, dy: a && a.dy ? r2(a.dy) : 0, p: a && a.pow ? r2(a.pow) : 0});
}
// A direction on the shooter's own view of the board, as a direction on the real board.
function dirFor(deg) { const a = deg * Math.PI / 180, [x, y] = rot(500 + Math.cos(a) * 100, 500 + Math.sin(a) * 100, view.side); return [(x - 500) / 100, (y - 500) / 100]; }
function peerAim(m) {
  if (!view || !m || view.anim) return;
  const c = view.ctx; if (!c.cur || m.seat !== c.cur.seat || c.cur.user_id === c.me) return;
  const x = +m.x, y = +m.y; if (!(x >= 0 && x <= 1000 && y >= 0 && y <= 1000)) return;
  view.peer = {seat: m.seat, x, y};
  placeStriker(x, y);
  const dx = +m.dx || 0, dy = +m.dy || 0, p = Math.min(1, Math.max(0, +m.p || 0));
  aimGuide(x, y, dx, dy, p && Math.abs(dx * dx + dy * dy - 1) < .1 ? p : 0);
}

async function shoot(dx, dy, pow) {
  const c = view.ctx, [x, y] = myStriker();
  const shot = {x: r1(x), y: r1(y), vx: r2(dx * VMAX * pow), vy: r2(dy * VMAX * pow)};
  aimGuide(0, 0, 0, 0, 0);
  const before = view.board, res = simulate(before, shot, true), out = outcome(res);
  const key = JSON.stringify(shot);
  view.lock = true;
  view.live = {key, p: play(res, before, shot)};
  sendAim(true);
  c.onShot({...shot, from: c.last && c.last.round === c.room.round ? c.last.id : 0, potted: out.potted, foul: out.foul, board: out.board});
}

// Play a shot's frames: the striker and discs move, discs drop into pockets with a click.
function play(res, before, shot) {
  return new Promise(resolve => {
    if (!view) return resolve();
    view.anim = true;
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
        el.setAttribute('transform', `translate(${r1(pos[0])} ${r1(pos[1])})`);
      });
      while (evs.length && evs[0].t <= k * 4) {
        const e = evs.shift();
        if (e.hit != null) { if (e.hit > .25) GN.beep('tap'); continue; }
        const el = e.i < 0 ? st : view.els[e.i];
        if (el) { el.setAttribute('transform', `translate(${PK[e.p][0]} ${PK[e.p][1]})`); el.classList.add('sunk'); }
        if (e.i >= 0) { GN.beep(colorOf(e.i) === 'q' ? 'six' : 'ok'); GN.buzz(colorOf(e.i) === 'q' ? [40, 30, 40] : 25); }
        else { GN.beep('bust'); GN.buzz([60, 40, 60]); }
      }
    };
    if (fast()) { frameAt(res.frames.length - 1); return resolve(); }
    const t0 = performance.now();
    const step = now => {
      if (!view) return resolve();
      const k = Math.max(0, Math.floor((now - t0) / (1000 / 60)));
      frameAt(k);
      if (k < res.frames.length - 1) requestAnimationFrame(step); else resolve();
    };
    requestAnimationFrame(step);
  });
}

// The server's (or the computer game's) shot: replay it unless this phone already played it, then show what happened.
async function animate(ev, ctx) {
  if (!view) return;
  const d = ev.data || {}, mine = ev.user_id === ctx.me, who = mine ? 'You' : esc(d.name || 'They');
  view.anim = true;
  if (d.pass) {
    say(`${who} ran out of time`, 'warn'); GN.beep('bust');
    await sleep(fast() ? 100 : 900);
  } else {
    const key = JSON.stringify({x: d.shot.x, y: d.shot.y, vx: d.shot.vx, vy: d.shot.vy});
    if (view.live && view.live.key === key) await view.live.p;
    else { const res = simulate(d.before || view.board, d.shot, true); await play(res, d.before || view.board, d.shot); }
    if (!view) return;
    const pts = d.pts || 0, potted = d.potted || [];
    if (d.foul) {
      fx(`Foul!<small>Striker in the pocket · −10${potted.length ? ' · discs go back' : ''}</small>`, 'stamp', 1500);
      say(`${who} pocketed the striker. Foul, −10`, 'bad');
      await sleep(fast() ? 100 : 700);
    } else if (potted.length) {
      const q = potted.includes(0);
      fx(`+${pts}<small>${potted.map(i => chipDisc(colorOf(i))).join('')}</small>`, q ? 'big6 cmq' : 'plus gold', 1300);
      say(q ? `👑 ${who} pocketed the queen! <b>+${pts}</b>` : `${who} pocketed ${potted.length === 1 ? 'a disc' : potted.length + ' discs'} <b>+${pts}</b>`, 'good');
      await sleep(fast() ? 100 : 650);
    } else say(`${who} missed`, '');
    if (d.again) { await sleep(fast() ? 50 : 300); say(`${mine ? 'Shoot again!' : who + ' shoots again'}`, 'mine'); }
    if (d.clear) { fx('Board cleared!', 'big6', 1600); GN.beep('win'); await sleep(fast() ? 100 : 1200); }
  }
  if (!view) return;
  view.board = Array.isArray(d.board) ? d.board : view.board;
  view.live = null; view.lock = false; view.peer = null;
  drawBoard(view.board);
  view.anim = false;
  const m = $('#cmmsg', view.el); if (m) m.dataset.keep = '1';
  setTimeout(() => { if (view) { const mm = $('#cmmsg', view.el); if (mm) delete mm.dataset.keep; } }, 1500);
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

function update(ctx) {
  if (!view) return;
  view.ctx = ctx;
  const {room, players} = ctx, cur = players.find(p => p.seat === room.turn_seat), el = view.el, n = room.rules.turns || 8;
  if (!view.anim) { view.board = boardOf(ctx); drawBoard(view.board); }
  H($('#strip', el)).innerHTML = strip(ctx);
  H($('#sb', el)).innerHTML = scoreboard(ctx);
  const ss = document.getElementById('ssb'); if (ss) H(ss).innerHTML = scoreboard(ctx);
  if (!cur) return;
  const mine = cur.user_id === ctx.me;
  if (view.turnSeat !== room.turn_seat) { view.turnSeat = room.turn_seat; view.peer = null; if (mine) view.t = .5; banner(mine ? 'Your turn!' : esc(cur.name) + "'s turn", `Turn ${Math.min(n, turnsOf(cur) + 1)} of ${n}`, mine); }
  GN.stripTo?.($('#strip', el));
  const show = ctx.mine || cur;
  H($('#cmme', el)).innerHTML = `<span>${ctx.mine ? 'Points' : esc(cur.name)}</span><b>${show.score}</b><span>Turn ${Math.min(n, turnsOf(show) + (show.seat === room.turn_seat ? 1 : 0))}/${n}</span><span class="sktime" id="cmtime" hidden></span>`;
  $('.cmicon', el).style.setProperty('--cmp', COLORS[show.seat % COLORS.length]);
  $('#cmst', el).style.setProperty('--cmp', COLORS[cur.seat % COLORS.length]);
  $('#cmboard', el).classList.toggle('myturn', mine);
  const rail = $('#cmrail', el); rail.classList.toggle('off', !mine || !!ctx.watch);
  const rng = $('#cmpos', el); rng.disabled = !mine; if (mine) rng.value = Math.round(view.t * 1000);
  $('#act', el).innerHTML = mine
    ? `<div class="cmhint"><b>Pull back</b><span>and let go to shoot</span></div>`
    : `<div class="wait">${GN.av(cur.seat, cur.name, cur.user_id)}<span>${esc(cur.name)}'s turn</span><span class="dots"><i></i><i></i><i></i></span></div>`;
  $('#hr', el).innerHTML = (ctx.isHost && !mine && !room.match_id && room.id !== 'cpu' ? `<button class="gb wide" id="skip" type="button">Skip</button>` : '') + `<button class="gb wide sco" id="gsc2" type="button">${SVG.trophy}<span>Scores</span></button>`;
  if (!view.anim) {
    const [x, y] = strikerAt(ctx); placeStriker(x, y, mine && overlaps(view.board, x, y));
    if (!view.aim && !view.peer) aimGuide(0, 0, 0, 0, 0);
    if (!$('#cmmsg', el).dataset.keep) say(mine ? (room.state && room.state.again ? '<b>Pocketed!</b> Shoot again' : 'Your turn · place the striker, pull back and let go') : '', mine ? 'mine' : '');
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
  if (view) { clearInterval(view.timer); view.ro?.disconnect(); }
  removeEventListener('resize', fit);
  view = null; document.body.classList.remove('ingame');
}

// ---------- rules ----------
const TURNS = [5, 8, 12, 15], TIMERS = [0, 15, 20, 30];
function rulesSummary(r) { return `${r.turns || 8} turns each · white 20, black 10, queen 50${r.timer ? ` · ${r.timer}s shots` : ''}`; }
function rulesHtml(r = {turns: 8}) {
  return `<ul class="rules">
  <li><em>Flick</em><span>Slide the striker along your line, pull back on the board and let go. The further you pull, the harder the shot.</span></li>
  <li><em>${chipDisc('w')}${chipDisc('b')}</em><span>Pocket a white for 20 points, a black for 10. Any colour is yours to take.</span></li>
  <li><em>${chipDisc('q')}</em><span>The red queen is worth 50.</span></li>
  <li><em>Again</em><span>Pocket anything and you shoot again.</span></li>
  <li><em>Foul</em><span>Pocket the striker and you lose 10 points. Discs that went in on that shot go back to the middle.</span></li>
  <li><em>End</em><span>After ${r.turns || 8} turns each, or when the board is cleared. Most points wins.</span></li></ul>`;
}
function rulesEditor(r) {
  return `<div class="field"><b>Turns for each player</b><div class="chips" role="group" aria-label="Turns for each player">${TURNS.map(t => `<button type="button" data-k="turns" data-v="${t}" aria-pressed="${(r.turns || 8) === t}">${t}</button>`).join('')}</div>
    <p class="small muted" style="margin:6px 0 0">A turn lasts until you miss. The game also ends when every disc is pocketed.</p></div>
  <div class="field"><b>Time for each shot</b><div class="chips" role="group" aria-label="Time for each shot">${TIMERS.map(t => `<button type="button" data-k="timer" data-v="${t}" aria-pressed="${(r.timer ?? 20) === t}">${t ? t + 's' : 'Off'}</button>`).join('')}</div>
    <p class="small muted" style="margin:6px 0 0">${(r.timer ?? 20) ? 'When time runs out, that turn is over.' : 'No countdown. Players can take as long as they like.'}</p></div>`;
}
function bindRulesEditor(root, rules, onChange) {
  let r = {turns: 8, timer: 20, ...rules};
  const draw = () => { root.innerHTML = rulesEditor(r); };
  draw();
  root.onclick = e => {
    const b = e.target.closest('button[data-k]'); if (!b) return;
    r = {...r, [b.dataset.k]: +b.dataset.v};
    draw(); onChange({...r});
  };
}
function resultChips(p) {
  const s = stats(shots(p));
  return s.shots ? `<div class="rs cmrs"><span>${chipDisc('w')} ${s.w}</span><span>${chipDisc('b')} ${s.b}</span>${s.q ? `<span>${chipDisc('q')}</span>` : ''}</div>` : '';
}
function podiumNote(p) { const s = stats(shots(p)); return `${s.w} white · ${s.b} black${s.q ? ' · the queen' : ''}`; }

// ---------- saved games ----------
function scorecard(g) {
  const shot = s => `<li class="${s.f ? 'snake' : s.c ? 'ladder' : ''}"><span class="rn">${s.pass ? '⏱' : s.f ? '✕' : s.c ? '+' + s.pts : '·'}</span><span class="rr">${s.pass ? '<em>Out of time</em>' : s.f ? '<em>Foul: striker pocketed</em>' : s.c ? s.c.split('').map(chipDisc).join('') : '<em>Missed</em>'}</span>${s.f ? '<small>−10</small>' : ''}</li>`;
  const detail = g.players.map(p => {
    const list = p.results || [], s = stats(list);
    return `<section class="pcard${p.rank === 1 ? ' win' : ''}"><div class="ph">${GN.av(p.seat, p.name, p.user_id)}<div class="grow"><b>${esc(p.name)}</b><div class="small muted">${GN.ordinal(p.rank)} place · ${p.score} points</div></div><span class="tot">${p.score}</span></div>
    <div class="stats">${[['Shots', s.shots], ['White', s.w], ['Black', s.b], ['Queen', s.q ? 'Yes' : '–'], ['Fouls', s.fouls], ['Best shot', s.best]].map(([k, v]) => `<div><b>${v}</b><span>${k}</span></div>`).join('')}</div>
    <ol class="rlist skl cml">${list.map(shot).join('') || '<li class="na">No shots</li>'}</ol></section>`;
  }).join('');
  return `<h3 class="sech">Every shot</h3><div class="pcards">${detail}</div>`;
}

const art = `<svg viewBox="0 0 150 110" aria-hidden="true"><ellipse cx="75" cy="102" rx="60" ry="6" fill="rgba(0,0,0,.3)"/>
<g transform="translate(29 6) rotate(0)"><rect width="92" height="92" rx="9" fill="#5a2410"/><rect x="7" y="7" width="78" height="78" fill="#ecc98c"/>
<circle cx="12" cy="12" r="5" fill="#120804"/><circle cx="80" cy="12" r="5" fill="#120804"/><circle cx="12" cy="80" r="5" fill="#120804"/><circle cx="80" cy="80" r="5" fill="#120804"/>
<circle cx="46" cy="46" r="15" fill="none" stroke="#3a1c0a" stroke-width="1.3"/><path d="M24 70H68M24 74H68M24 18H68M24 22H68" stroke="#3a1c0a" stroke-width="1"/>
<circle cx="46" cy="46" r="4" fill="#c81e24"/><circle cx="40" cy="42" r="4" fill="#f6ead0" stroke="#9a8460" stroke-width=".8"/><circle cx="52" cy="42" r="4" fill="#2a2424"/><circle cx="40" cy="50" r="4" fill="#2a2424"/><circle cx="52" cy="50" r="4" fill="#f6ead0" stroke="#9a8460" stroke-width=".8"/><circle cx="46" cy="38" r="4" fill="#2a2424"/><circle cx="46" cy="54" r="4" fill="#f6ead0" stroke="#9a8460" stroke-width=".8"/>
<circle cx="58" cy="72" r="5.5" fill="#e4eef4" stroke="#2ec4b6" stroke-width="2"/><path d="M58 72L50 52" stroke="#fff" stroke-width="1.4" stroke-dasharray="1.5 3"/></g></svg>`;

window.GAMES.carrom = {
  id: 'carrom', title: 'Carrom',
  blurb: 'Flick the striker and pocket the discs. White 20, black 10, the red queen 50.',
  art, defaults: {turns: 8, timer: 20}, unit: 'points', casual: true, beta: true,
  rulesSummary, rulesHtml, rulesEditor, bindRulesEditor, resultChips, podiumNote, scorecard,
  mount, update, animate, startTumble, stopTumble, unmount, peerAim,
  canAct: () => false, keyAction: () => {},
  // Shared with the computer game (js/cpu.js) and the tests.
  sim: {RACK, COLOR, colorOf, sideOf, spotFor, simulate, outcome, placeBack, bestShot, overlaps, rot, VMAX, PTS},
  _test: {
    // Show the aim for a screenshot, or take a shot, without a finger: t is the slider (0..1), deg the direction
    // as the shooter sees it (-90 is straight up the board), pow 0..1.
    can: () => canShoot(),
    aim(t, deg, pow) { if (!canShoot()) return false; view.t = t; const [x, y] = myStriker(); placeStriker(x, y); const [dx, dy] = dirFor(deg); view.aim = null; aimGuide(x, y, dx, dy, pow); return true; },
    shoot(t, deg, pow) { if (!canShoot()) return false; view.t = t; view.aim = null; const [dx, dy] = dirFor(deg); shoot(dx, dy, pow); return true; },
    async best() { if (!canShoot()) return null; const s = await bestShot(view.board, view.side, 1); return s; },
    shootRaw(s) { if (!canShoot()) return false; const [lx] = unrot(s.x, s.y, view.side); view.t = (lx - BX0) / (BX1 - BX0); const sp = Math.sqrt(s.vx * s.vx + s.vy * s.vy); shoot(s.vx / sp, s.vy / sp, sp / VMAX); return true; },
    board: () => view && view.board
  }
};
}
