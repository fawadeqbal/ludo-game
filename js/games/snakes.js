// Snakes and ladders: the second game in Game Night.
// The die is rolled on the server (public.snakes_roll), which also moves the pawns.
// This file draws the board, the snakes and ladders, and animates every move.
window.GAMES = window.GAMES || {};
{
// The boards. These must match private.snakes_jump in supabase/migrations/0056_snakes_levels.sql.
// Every board has the same ladders. Hard is the classic board with 8 snakes; Medium has 5 and none on the
// last row; Easy has 3 short ones. A room without a level (every room before the levels) plays Hard.
const LADDERS = {2: 23, 8: 34, 20: 77, 32: 68, 41: 79, 74: 88, 82: 98};
const BOARDS = {
  easy: {17: 7, 56: 33, 95: 72},
  medium: {17: 7, 49: 11, 56: 33, 64: 42, 87: 24},
  hard: {17: 7, 49: 11, 56: 33, 62: 19, 64: 42, 87: 24, 95: 72, 99: 54}
};
const LEVELS = [['easy', 'Easy'], ['medium', 'Medium'], ['hard', 'Hard']];
const levelOf = r => r && BOARDS[r.level] ? r.level : 'hard';
const levelName = r => LEVELS.find(l => l[0] === levelOf(r))[1];
// Every square that sends you somewhere else on this board: ladders up, snakes down.
const jumps = level => ({...(BOARDS[level] || BOARDS.hard), ...LADDERS});
const COLORS = ['#2ec4b6', '#ffc94d', '#ff8fa3', '#8ecae6', '#b9e769', '#f4a261', '#cdb4db', '#ffd6a5', '#a0e7e5', '#ffadad', '#caffbf', '#bdb2ff'];
const PIPS = {1: [4], 2: [0, 8], 3: [0, 4, 8], 4: [0, 2, 6, 8], 5: [0, 2, 4, 6, 8], 6: [0, 2, 3, 5, 6, 8]};
const ORI = {1: [0, 0], 2: [-90, 0], 3: [0, -90], 4: [0, 90], 5: [90, 0], 6: [0, 180]};
// Realistic snake skins: [body, dark markings and outline, belly light, eye]
const SKINS = [
  ['#5b7f2e', '#22340d', '#c4d98a', '#f2d34a'],   // green tree python
  ['#b0612a', '#4a2008', '#f0bd86', '#ffd34d'],   // copperhead
  ['#8d7c2a', '#3b320a', '#e6d68a', '#f6e27a'],   // olive
  ['#a3392b', '#3d0f08', '#f0a184', '#ffd34d'],   // red rat snake
  ['#4b6a8c', '#182a3e', '#aac3dc', '#f2d34a'],   // slate
  ['#7a5232', '#2c1a0c', '#d6b48a', '#ffcf5a'],   // brown
  ['#3f7b62', '#10301f', '#a9dcc0', '#f2d34a'],   // emerald
  ['#6b4b7d', '#261530', '#cdb0dc', '#ffd34d']    // purple
];
const $ = (s, r = document) => r.querySelector(s);
const CQ = window.CSS && CSS.supports('width', '1cqw');
// Writes a part of the screen only when it changed. Rewriting it on every update (every few seconds, and on every
// move) restarted its animations, reloaded photos and could swallow a tap that landed at that moment.
const H = e => ({set innerHTML(v) { if (e && e.__h !== v) { e.__h = v; e.innerHTML = v; } }});
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({'&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'}[c]));
const fast = () => matchMedia('(prefers-reduced-motion: reduce)').matches;
// A replay can run the animations slower or faster (js/cpu.js); everything else plays at 1.
const pace = ms => ms * (window.CPU && CPU.pace ? CPU.pace() : 1);
const f1 = n => Math.round(n * 10) / 10;
const sleep = ms => new Promise(r => setTimeout(r, pace(ms)));

// Centre of square n (1-100) in board units (the board is 1000 x 1000). 0 is the start, just off square 1.
function sq(n) {
  if (n <= 0) return {x: 50, y: 968};
  const i = n - 1, row = Math.floor(i / 10), c = i % 10, col = row % 2 ? 9 - c : c;
  return {x: col * 100 + 50, y: (9 - row) * 100 + 50};
}

// ---------- snake geometry ----------
const GEO = {};
function snakeGeo(head, tail, k) {
  const H = sq(head), T = sq(tail);
  const dx = T.x - H.x, dy = T.y - H.y, len = Math.hypot(dx, dy);
  const nx = -dy / len, ny = dx / len;
  const waves = Math.max(1.5, Math.round(len / 190 * 2) / 2 + .5);
  const amp = Math.min(64, 22 + len * .07) * (k % 2 ? 1 : -1);
  const spine = t => {
    const env = Math.min(1, t / .14) * Math.min(1, (1 - t) / .1);
    const o = amp * Math.sin(Math.PI * waves * t) * env;
    return {x: H.x + dx * t + nx * o, y: H.y + dy * t + ny * o};
  };
  const N = 120, pts = [];
  for (let i = 0; i <= N; i++) pts.push(spine(i / N));
  const W = 38;
  // Thin neck, thickest in the middle, a long taper to a fine tail tip.
  const width = t => {
    const neck = t < .02 ? .78 - t / .02 * .16 : .62 + .38 * Math.min(1, Math.pow((t - .02) / .3, .8));
    const taper = t > .42 ? 1 - .93 * Math.pow((t - .42) / .58, 1.25) : 1;
    return W * neck * taper;
  };
  const frame = [];
  for (let i = 0; i <= N; i++) {
    const p = pts[i], a = pts[Math.max(0, i - 1)], b = pts[Math.min(N, i + 1)];
    let tx = b.x - a.x, ty = b.y - a.y; const tl = Math.hypot(tx, ty) || 1; tx /= tl; ty /= tl;
    frame.push({p, tx, ty, w: width(i / N) / 2});
  }
  // A strip between two offsets across the body (-1 is one edge, 1 the other).
  const strip = (a, b, from = 0) => {
    const L = [], R = [];
    for (let i = from; i <= N; i++) { const f = frame[i]; L.push([f.p.x - f.ty * f.w * a, f.p.y + f.tx * f.w * a]); R.push([f.p.x - f.ty * f.w * b, f.p.y + f.tx * f.w * b]); }
    const tip = frame[N].p;
    return 'M' + L.map(q => f1(q[0]) + ' ' + f1(q[1])).join('L') + `L${f1(tip.x)} ${f1(tip.y)}L` + R.reverse().map(q => f1(q[0]) + ' ' + f1(q[1])).join('L') + 'Z';
  };
  // Saddle blotches with a pale rim, like a python's pattern.
  const marks = [];
  for (let t = .07, j = 0; t < .93; t += .058, j++) {
    const i = Math.round(t * N), f = frame[i];
    marks.push({x: f.p.x - f.ty * f.w * (j % 2 ? .12 : -.12), y: f.p.y + f.tx * f.w * (j % 2 ? .12 : -.12), a: Math.atan2(f.ty, f.tx) * 180 / Math.PI, l: f.w * 1.05, w: f.w * .78});
  }
  const h0 = pts[0], h1 = pts[4];
  const ang = Math.atan2(h0.y - h1.y, h0.x - h1.x) * 180 / Math.PI;
  return {pts, body: strip(-1, 1, 1), shine: strip(-.78, -.18, 1), shade: strip(.3, 1.05, 1), belly: strip(.55, .95, 1), marks, head: {x: h0.x, y: h0.y, a: ang}, W};
}

let TONGUES = [];
function snakeSvg(head, tail, k) {
  const g = GEO[head] = snakeGeo(head, tail, k), s = SKINS[k % SKINS.length], W = g.W * .9;
  const Lh = W * 1.95, Wh = W * 1.3;
  const P = (x, y) => f1(x) + ' ' + f1(y);
  const headPath = `M${P(0, -W * .34)}C${P(Lh * .15, -Wh * .55)} ${P(Lh * .35, -Wh * .62)} ${P(Lh * .55, -Wh * .56)}C${P(Lh * .8, -Wh * .46)} ${P(Lh * 1.0, -Wh * .26)} ${P(Lh * 1.03, 0)}C${P(Lh * 1.0, Wh * .26)} ${P(Lh * .8, Wh * .46)} ${P(Lh * .55, Wh * .56)}C${P(Lh * .35, Wh * .62)} ${P(Lh * .15, Wh * .55)} ${P(0, W * .34)}Z`;
  const eye = sgn => `<g transform="translate(${P(Lh * .64, sgn * Wh * .41)})">
      <ellipse rx="${f1(W * .2)}" ry="${f1(W * .17)}" fill="${s[1]}"/>
      <ellipse rx="${f1(W * .16)}" ry="${f1(W * .135)}" fill="url(#skEye${k})"/>
      <ellipse rx="${f1(W * .035)}" ry="${f1(W * .12)}" fill="#050505"/>
      <ellipse cx="${f1(-W * .06)}" cy="${f1(-sgn * W * .05)}" rx="${f1(W * .05)}" ry="${f1(W * .035)}" fill="#fff" opacity=".85"/></g>
    <path d="M${P(Lh * .5, sgn * Wh * .3)}Q${P(Lh * .64, sgn * Wh * .18)} ${P(Lh * .8, sgn * Wh * .3)}" stroke="${s[1]}" stroke-width="${f1(W * .07)}" fill="none" stroke-linecap="round" opacity=".7"/>`;
  const headAt = `translate(${P(g.head.x, g.head.y)}) rotate(${f1(g.head.a)}) translate(${f1(-W * .5)} 0)`;
  // The tongue lives in its own light layer under the snakes, so a flick redraws a few lines and not the whole board.
  TONGUES.push(`<g transform="${headAt}"><path class="tongue" d="M${P(Lh * 1.0, 0)}L${P(Lh * 1.34, 0)}M${P(Lh * 1.34, 0)}Q${P(Lh * 1.42, -W * .06)} ${P(Lh * 1.5, -W * .2)}M${P(Lh * 1.34, 0)}Q${P(Lh * 1.42, W * .06)} ${P(Lh * 1.5, W * .2)}" stroke="#b5122a" stroke-width="2.8" stroke-linecap="round" fill="none"/></g>`);
  return `<g class="snake">
    <defs><radialGradient id="skEye${k}" cx=".4" cy=".35" r=".7"><stop offset="0" stop-color="#fff6c0"/><stop offset=".45" stop-color="${s[3]}"/><stop offset="1" stop-color="#8a5a10"/></radialGradient></defs>
    <g filter="url(#skShadow)"><path d="${g.body}" fill="${s[0]}"/></g>
    <path d="${g.belly}" fill="${s[2]}" opacity=".45"/>
    <path d="${g.body}" fill="url(#skScales)"/>
    ${g.marks.map(m => `<path transform="translate(${P(m.x, m.y)}) rotate(${f1(m.a)})" d="M${P(-m.l, 0)}C${P(-m.l * .7, -m.w * 1.05)} ${P(m.l * .7, -m.w * 1.05)} ${P(m.l, 0)}C${P(m.l * .6, m.w * .95)} ${P(-m.l * .6, m.w * .95)} ${P(-m.l, 0)}Z" fill="${s[1]}" opacity=".7" stroke="${s[2]}" stroke-width="1.6" stroke-opacity=".55"/>`).join('')}
    <path d="${g.shade}" fill="#000" opacity=".32" filter="url(#skSoft)"/>
    <path d="${g.shine}" fill="#fff" opacity=".2" filter="url(#skSoft)"/>
    <path d="${g.body}" fill="none" stroke="${s[1]}" stroke-width="2.2" stroke-linejoin="round" opacity=".9"/>
    <g transform="${headAt}">
      <g filter="url(#skShadow)"><path d="${headPath}" fill="${s[0]}"/></g>
      <path d="${headPath}" fill="url(#skScales)" opacity=".8"/>
      <path d="M${P(Lh * .1, -Wh * .32)}Q${P(Lh * .45, -Wh * .05)} ${P(Lh * .82, -Wh * .06)}Q${P(Lh * .45, Wh * .05)} ${P(Lh * .1, Wh * .32)}Q${P(Lh * .3, 0)} ${P(Lh * .1, -Wh * .32)}Z" fill="${s[1]}" opacity=".55"/>
      <path d="${headPath}" fill="url(#skHeadShine)"/>
      <path d="${headPath}" fill="none" stroke="${s[1]}" stroke-width="2.2" stroke-linejoin="round"/>
      ${eye(-1)}${eye(1)}
      <ellipse cx="${f1(Lh * .93)}" cy="${f1(-Wh * .12)}" rx="2" ry="1.4" fill="#120a04"/><ellipse cx="${f1(Lh * .93)}" cy="${f1(Wh * .12)}" rx="2" ry="1.4" fill="#120a04"/>
    </g></g>`;
}

// ---------- ladders ----------
function ladderSvg(a, b) {
  const A = sq(a), B = sq(b), dx = B.x - A.x, dy = B.y - A.y, len = Math.hypot(dx, dy);
  const ux = dx / len, uy = dy / len, nx = -uy, ny = ux, r = 21, ext = 16;
  const p = (base, s, e) => [f1(base.x + nx * s + ux * e), f1(base.y + ny * s + uy * e)];
  const rail = s => { const [x1, y1] = p(A, s, -ext), [x2, y2] = p(B, s, ext); return {x1, y1, x2, y2}; };
  const l = rail(-r), rr = rail(r);
  const line = (q, w, c, extra = '') => `<line x1="${q.x1}" y1="${q.y1}" x2="${q.x2}" y2="${q.y2}" stroke="${c}" stroke-width="${w}" stroke-linecap="round"${extra}/>`;
  const n = Math.max(2, Math.floor((len + ext) / 34));
  let rungs = '';
  for (let i = 0; i <= n; i++) {
    const t = (i + .5) / (n + 1) * (len + 2 * ext) - ext;
    const [x1, y1] = [f1(A.x + ux * t + nx * -r), f1(A.y + uy * t + ny * -r)], [x2, y2] = [f1(A.x + ux * t + nx * r), f1(A.y + uy * t + ny * r)];
    rungs += `<line x1="${x1}" y1="${y1}" x2="${x2}" y2="${y2}" stroke="#5a3519" stroke-width="7.5" stroke-linecap="round"/><line x1="${x1}" y1="${f1(+y1 - 1.6)}" x2="${x2}" y2="${f1(+y2 - 1.6)}" stroke="#c8915a" stroke-width="2.4" stroke-linecap="round"/>`;
  }
  const hl = q => ({x1: f1(+q.x1 - nx * 2), y1: f1(+q.y1 - ny * 2 - 1), x2: f1(+q.x2 - nx * 2), y2: f1(+q.y2 - ny * 2 - 1)});
  return `<g class="ladder" filter="url(#skShadow)">${rungs}
    ${line(l, 12, '#4a2a12')}${line(l, 8.5, 'url(#skWood)')}${line(hl(l), 2.2, '#e2b07a', ' opacity=".8"')}
    ${line(rr, 12, '#4a2a12')}${line(rr, 8.5, 'url(#skWood)')}${line(hl(rr), 2.2, '#e2b07a', ' opacity=".8"')}</g>`;
}

// ---------- the board ----------
const TILE = ['#b98a5e', '#7f9772', '#c8a466', '#6f8b98', '#ae7259'];
const rnd = n => { const x = Math.sin(n * 127.1 + 311.7) * 43758.5453; return x - Math.floor(x); };
function boardSvg(level) {
  const SNAKES = BOARDS[level] || BOARDS.hard;
  let tiles = '', nums = '';
  for (let n = 1; n <= 100; n++) {
    const {x, y} = sq(n), row = Math.floor((n - 1) / 10), col = Math.floor((x - 50) / 100);
    // Each tile takes its colour from the board theme you use (css: --sk0 to --sk4), and the wooden colours otherwise.
    const k = (row + col * 2) % TILE.length, c = n === 100 ? '#d6a43c' : TILE[k];
    tiles += `<rect x="${x - 50}" y="${y - 50}" width="100" height="100" fill="${c}" class="${n === 100 ? 'tw' : 't' + k}"/>`
      + `<rect x="${x - 50}" y="${y - 50}" width="100" height="100" fill="${rnd(n) > .5 ? '#fff' : '#000'}" opacity="${f1(rnd(n + 7) * .07 * 10) / 10}"/>`
      + `<path d="M${x - 48.5} ${y + 48.5}V${y - 48.5}H${x + 48.5}" stroke="rgba(255,240,210,.22)" stroke-width="3" fill="none"/><path d="M${x + 48.5} ${y - 48.5}V${y + 48.5}H${x - 48.5}" stroke="rgba(30,15,5,.28)" stroke-width="3" fill="none"/>`;
    nums += `<text x="${x - 40}" y="${y - 21}" class="num hi">${n}</text><text x="${x - 41}" y="${y - 22.5}" class="num">${n}</text>`;
  }
  const crown = (() => { const {x, y} = sq(100); return `<g transform="translate(${x} ${y + 10})"><path d="M-26 12L-30 -14L-13 0L0 -22L13 0L30 -14L26 12Z" fill="#f6dc8a" stroke="#6b4510" stroke-width="3" stroke-linejoin="round"/><rect x="-27" y="12" width="54" height="9" rx="3" fill="#e9c66a" stroke="#6b4510" stroke-width="3"/><circle cy="-4" r="4" fill="#b5122a"/></g>`; })();
  const start = (() => { const {x, y} = sq(1); return `<text x="${x}" y="${y + 37}" class="lbl">START</text>`; })();
  const ladders = Object.entries(LADDERS).map(([a, b]) => ladderSvg(+a, b)).join('');
  TONGUES = [];
  const snakes = Object.entries(SNAKES).sort((a, b) => b[0] - a[0]).map(([h, t], k) => snakeSvg(+h, t, k)).join('');
  // Three stacked layers: the tiles, then the trail and tongues (they change), then the ladders and snakes.
  // The heavy art (wood grain, shadows) sits in layers that never change, so the phone draws it once.
  return `<svg class="bsvg" viewBox="0 0 1000 1000" role="img" aria-label="Snakes and ladders board">
    <defs>
      <filter id="skShadow" x="-15%" y="-15%" width="130%" height="135%"><feDropShadow dx="5" dy="9" stdDeviation="5" flood-color="#120a04" flood-opacity=".5"/></filter>
      <filter id="skSoft" x="-10%" y="-10%" width="120%" height="120%"><feGaussianBlur stdDeviation="2.4"/></filter>
      <filter id="skGrain" x="0" y="0" width="100%" height="100%"><feTurbulence type="fractalNoise" baseFrequency=".85" numOctaves="2" seed="4"/><feColorMatrix values="0 0 0 0 0  0 0 0 0 0  0 0 0 0 0  0 0 0 .2 0"/><feComposite in2="SourceGraphic" operator="in"/></filter>
      <filter id="skWoodGrain" x="0" y="0" width="100%" height="100%"><feTurbulence type="fractalNoise" baseFrequency=".004 .09" numOctaves="4" seed="11"/><feColorMatrix values="0 0 0 0 .18  0 0 0 0 .1  0 0 0 0 .03  0 0 0 1.1 -.42"/><feComposite in2="SourceGraphic" operator="in"/></filter>
      <pattern id="skScales" width="11" height="8" patternUnits="userSpaceOnUse"><path d="M0 8a5.5 5.5 0 0 1 11 0M-5.5 4a5.5 5.5 0 0 1 11 0M5.5 4a5.5 5.5 0 0 1 11 0" fill="none" stroke="rgba(0,0,0,.3)" stroke-width="1"/><path d="M2.2 7a3.6 3.6 0 0 1 3.3-2.6M7.7 3a3.6 3.6 0 0 1 3.3-2.6" stroke="rgba(255,255,255,.2)" stroke-width=".9" fill="none"/></pattern>
      <radialGradient id="skHeadShine" cx=".5" cy=".35" r=".7"><stop offset="0" stop-color="#fff" stop-opacity=".35"/><stop offset=".55" stop-color="#fff" stop-opacity="0"/><stop offset="1" stop-color="#000" stop-opacity=".35"/></radialGradient>
      <linearGradient id="skWood" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#a8703c"/><stop offset=".5" stop-color="#8a5629"/><stop offset="1" stop-color="#a8703c"/></linearGradient>
      <radialGradient id="skLight" cx=".28" cy=".2" r=".95"><stop offset="0" stop-color="#fff4dc" stop-opacity=".2"/><stop offset=".55" stop-color="#fff4dc" stop-opacity="0"/><stop offset="1" stop-color="#000" stop-opacity=".38"/></radialGradient>
    </defs>
    <g class="tiles">${tiles}</g>
    <rect class="grain" width="1000" height="1000" fill="#000" filter="url(#skWoodGrain)" opacity=".55"/>
    <rect class="grain2" width="1000" height="1000" fill="#000" filter="url(#skGrain)" opacity=".8"/>
    <g class="nums">${nums}</g>
    ${crown}${start}
  </svg>
  <svg class="bsvg blay" viewBox="0 0 1000 1000" aria-hidden="true"><g class="trail" id="sktrail"></g><g class="tongues">${TONGUES.join('')}</g></svg>
  <svg class="bsvg blay" viewBox="0 0 1000 1000" aria-hidden="true">${ladders}${snakes}
    <rect width="1000" height="1000" fill="url(#skLight)" pointer-events="none"/>
  </svg>`;
}

// ---------- pawns ----------
// Lighter or darker shade of a #rrggbb colour (amt -1..1).
function shade(hex, amt) {
  const n = parseInt(hex.slice(1), 16), f = c => Math.round(amt < 0 ? c * (1 + amt) : c + (255 - c) * amt);
  return '#' + [n >> 16, n >> 8 & 255, n & 255].map(f).map(c => c.toString(16).padStart(2, '0')).join('');
}
// A glossy, turned-wood style pawn lit from the top left. Its shadow is a separate element so it stays on the board when the pawn hops.
function pawnSvg(color, i) {
  const d = shade(color, -.55), m = shade(color, -.25), l = shade(color, .45);
  return `<svg viewBox="0 0 40 60" aria-hidden="true"><defs>
    <linearGradient id="pc${i}" x1="0" x2="1"><stop offset="0" stop-color="${d}"/><stop offset=".22" stop-color="${color}"/><stop offset=".36" stop-color="${l}"/><stop offset=".55" stop-color="${color}"/><stop offset="1" stop-color="${d}"/></linearGradient>
    <radialGradient id="ph${i}" cx=".36" cy=".32" r=".75"><stop offset="0" stop-color="${l}"/><stop offset=".45" stop-color="${color}"/><stop offset=".85" stop-color="${m}"/><stop offset="1" stop-color="${d}"/></radialGradient>
    <linearGradient id="pt${i}" y1="0" y2="1"><stop offset="0" stop-color="${l}"/><stop offset="1" stop-color="${m}"/></linearGradient></defs>
    <path d="M5 52.5v-3.2c0-2.4 6.7-4.3 15-4.3s15 1.9 15 4.3v3.2c0 2.4-6.7 4.3-15 4.3S5 54.9 5 52.5z" fill="url(#pc${i})"/>
    <ellipse cx="20" cy="49.3" rx="15" ry="4.3" fill="url(#pt${i})"/>
    <path d="M10 49.6c1.6-7.5 5-11.5 6.1-19.2h7.8c1.1 7.7 4.5 11.7 6.1 19.2-2.4 1.5-6.1 2.4-10 2.4s-7.6-.9-10-2.4z" fill="url(#pc${i})"/>
    <path d="M11.3 30.6c0-1.7 3.9-3 8.7-3s8.7 1.3 8.7 3v.8c0 1.7-3.9 3-8.7 3s-8.7-1.3-8.7-3z" fill="url(#pc${i})"/>
    <ellipse cx="20" cy="30.4" rx="8.7" ry="2.6" fill="url(#pt${i})" opacity=".9"/>
    <circle cx="20" cy="17" r="11.3" fill="url(#ph${i})"/>
    <ellipse cx="15.8" cy="11.8" rx="4.3" ry="2.9" fill="#fff" opacity=".75" transform="rotate(-28 15.8 11.8)"/>
    <ellipse cx="25.5" cy="23.5" rx="4" ry="1.6" fill="#fff" opacity=".18" transform="rotate(-38 25.5 23.5)"/>
    <path d="M13 39.5c.6-2.6 1.6-5 2.3-7.6" stroke="#fff" stroke-width="1.4" stroke-linecap="round" opacity=".45" fill="none"/></svg>`;
}
// Every pawn carries a tag above its head and a ring under its base, both hidden until tag() shows them: your own
// pawn says "You" (with friends on one phone, every pawn shows its player's name instead), so nobody has to guess.
// The same pawn, flat, for the player cards: each card shows the pawn that player moves.
const PAWN_ICON = '<svg viewBox="0 0 40 60" aria-hidden="true"><circle cx="20" cy="17" r="11.3"/><path d="M11.3 30.6c0-1.7 3.9-3 8.7-3s8.7 1.3 8.7 3v.8c0 1.7-3.9 3-8.7 3s-8.7-1.3-8.7-3zM10 49.6c1.6-7.5 5-11.5 6.1-19.2h7.8c1.1 7.7 4.5 11.7 6.1 19.2-2.4 1.5-6.1 2.4-10 2.4s-7.6-.9-10-2.4zM5 52.5v-3.2c0-2.4 6.7-4.3 15-4.3s15 1.9 15 4.3v3.2c0 2.4-6.7 4.3-15 4.3S5 54.9 5 52.5z"/></svg>';
function makePawn(p, me) {
  const d = document.createElement('div'); d.className = 'pawn'; d.title = p.name; d.dataset.seat = p.seat;
  const c = COLORS[p.seat % COLORS.length];
  d.style.setProperty('--pc', c);
  d.innerHTML = `<i class="psh"></i><i class="pme"></i><div class="pbody">${pawnSvg(c, p.seat)}<b class="ptag"></b></div>`;
  return d;
}
// Marks your own pawn: "You" on a tag over it, a ring in your colour round its base, pulsing on your turn.
function tag(ctx) {
  if (!view) return;
  const hot = !!ctx.hotseat;
  ctx.players.forEach(p => {
    const d = view.pawns[p.user_id]; if (!d) return;
    const mine = !hot && p.user_id === ctx.me;
    const text = mine ? 'You' : hot ? short(p.name) : '';
    d.classList.toggle('me', mine);
    d.classList.toggle('named', !!text);
    const t = d.querySelector('.ptag'); if (t && t.textContent !== text) t.textContent = text;
    d.setAttribute('aria-label', mine ? 'Your pawn' : p.name + "'s pawn");
  });
}
// A name short enough for a tag over a pawn ("Player 2" stays whole, so two players never get the same tag).
function short(name) { const f = String(name || '').trim().replace(/\s+/g, ' ') || '?'; return f.length > 9 ? f.slice(0, 8).trim() + '…' : f; }

let view = null;
let spin = [0, 0];

function posOf(p) { return (p.state && +p.state.pos) || 0; }
// The place a player finished in (1st, 2nd...) once they reached 100; null while they're still racing.
function placeOf(p) { return p.state && p.state.place != null ? +p.state.place : null; }
function moves(p) { return (p.state && p.state.results) || []; }

// Spread pawns that share a square so all of them stay visible.
function spots(n) {
  if (n <= 1) return [[0, 0]];
  if (n <= 3) return Array.from({length: n}, (_, i) => [(i - (n - 1) / 2) * 27, (i % 2) * 6]);
  return Array.from({length: n}, (_, i) => { const a = -Math.PI / 2 + i / n * Math.PI * 2; return [Math.cos(a) * 20, Math.sin(a) * 16]; });
}
function placeAll(skip) {
  if (!view) return;
  const groups = {};
  view.ctx.players.forEach(p => { const at = view.shown[p.user_id] ?? posOf(p); (groups[at] = groups[at] || []).push(p.user_id); });
  for (const [at, ids] of Object.entries(groups)) {
    const s = spots(ids.length), c = sq(+at);
    ids.forEach((id, i) => { if (id !== skip) setPawn(id, c.x + s[i][0], c.y + s[i][1], 0); });
  }
}
function setPawn(id, x, y, lift, tilt = 0) {
  const el = view && view.pawns[id]; if (!el) return;
  // With container units the pawn moves by transform (smooth on phones); older browsers use left/top.
  if (CQ) { el.style.setProperty('--px', x / 10); el.style.setProperty('--py', y / 10); }
  else { el.style.left = x / 10 + '%'; el.style.top = y / 10 + '%'; }
  el.style.setProperty('--lift', -lift + '%'); el.style.setProperty('--tilt', tilt + 'deg'); el.style.setProperty('--sh', String(1 - Math.min(.55, lift / 120)));
  el.style.zIndex = String(10 + Math.round(y / 10) + (el.classList.contains('me') ? 1 : 0));
  el.classList.toggle('low', y < 130);
}
function tween(ms, fn) {
  return new Promise(res => {
    if (fast()) { fn(1); return res(); }
    const t0 = performance.now();
    const len = pace(ms), step = now => { const t = Math.min(1, (now - t0) / len); fn(t); if (t < 1 && view) requestAnimationFrame(step); else res(); };
    requestAnimationFrame(step);
  });
}
const ease = t => t < .5 ? 2 * t * t : 1 - Math.pow(-2 * t + 2, 2) / 2;

async function hop(id, from, to) {
  const dir = to >= from ? 1 : -1;
  for (let n = from; n !== to; n += dir) {
    const a = sq(n), b = sq(n + dir);
    await tween(n === from ? 210 : 175, t => setPawn(id, a.x + (b.x - a.x) * t, a.y + (b.y - a.y) * t, Math.sin(Math.PI * t) * 55));
    GN.beep && view && view.ctx && tick();
  }
}
let tickN = 0;
function tick() { tickN++; }

async function slide(id, head) {
  const pts = GEO[head].pts;
  await tween(1500, t => {
    const e = ease(t), f = e * (pts.length - 1), i = Math.floor(f), q = pts[i], r = pts[Math.min(pts.length - 1, i + 1)], k = f - i;
    setPawn(id, q.x + (r.x - q.x) * k, q.y + (r.y - q.y) * k, 10);
  });
}
async function climb(id, a, b) {
  const A = sq(a), B = sq(b);
  await tween(1100, t => { const e = ease(t); setPawn(id, A.x + (B.x - A.x) * e, A.y + (B.y - A.y) * e, 8); });
}

// ---------- rules ----------
const TIMERS = [0, 10, 15, 20, 30];
function rulesSummary(r) { return `${levelName(r)} board · ${r.exact === false ? 'Any roll finishes' : 'Exact roll to finish'} · ${r.six === false ? 'no bonus on 6' : '6 rolls again'}${r.timer ? ` · ${r.timer}s turns` : ''}`; }

function rulesHtml(r = {exact: true, six: true}) {
  const n = Object.keys(BOARDS[levelOf(r)]).length;
  return `<ul class="rules">
  <li><em>${levelName(r)}</em><span>This board has ${Object.keys(LADDERS).length} ladders and ${n} snakes.</span></li>
  <li><em>Race</em><span>Roll the die and move your pawn. First to square 100 wins.</span></li>
  <li><em>1st, 2nd</em><span>With 3 or more players, the rest race on after the winner: each player who reaches 100 takes the next place, until one player is left.</span></li>
  <li><em>🪜 Up</em><span>Land at the foot of a ladder and climb straight up it.</span></li>
  <li><em>🐍 Down</em><span>Land on a snake's head and slide down to its tail.</span></li>
  <li><em>6</em><span>${r.six === false ? 'A 6 is just a 6.' : 'A 6 gives you another roll. Three 6s in a row end your turn.'}</span></li>
  <li><em>100</em><span>${r.exact === false ? 'Any roll that reaches 100 wins.' : 'You need the exact number to land on 100. Roll too high and you stay put.'}</span></li></ul>`;
}

const levelNote = l => ({easy: 'Same ladders, only 3 short snakes', medium: 'Same ladders, 5 snakes', hard: 'Same ladders, 8 snakes'})[BOARDS[l] ? l : 'hard'];
function rulesEditor(r) {
  const seg = (k, opts) => `<div class="seg" role="group">${opts.map(([v, l]) => `<button type="button" data-k="${k}" data-v="${v}" aria-pressed="${String(r[k]) === String(v)}">${l}</button>`).join('')}</div>`;
  return `<div class="field"><b>Board</b>${seg('level', LEVELS.map(([v, l]) => [v, l]))}<small class="muted sklv" style="display:block;margin-top:6px">${levelNote(r.level)}</small></div>
  <div class="field"><b>Finishing on 100</b>${seg('exact', [[true, 'Exact roll'], [false, 'Any roll']])}</div>
  <div class="field"><b>Rolling a 6</b>${seg('six', [[true, 'Roll again'], [false, 'Just a 6']])}</div>
  <div class="field"><b>Turn timer</b><div class="chips">${TIMERS.map(t => `<button type="button" data-k="timer" data-v="${t}" aria-pressed="${(r.timer ?? 15) === t}">${t ? t + 's' : 'Off'}</button>`).join('')}</div></div>`;
}

function bindRulesEditor(root, rules, onChange) {
  let r = {exact: true, six: true, timer: 15, level: 'hard', ...rules};
  const draw = () => { root.innerHTML = rulesEditor(r); };
  draw();
  root.onclick = e => {
    const b = e.target.closest('button[data-k]'); if (!b) return;
    const k = b.dataset.k, v = b.dataset.v;
    r = {...r, [k]: k === 'timer' ? +v : k === 'level' ? v : v === 'true'};
    draw(); onChange({...r});
  };
}

function stats(list) {
  return {
    ladders: list.filter(m => m.via === 'ladder').length, snakes: list.filter(m => m.via === 'snake').length,
    sixes: list.filter(m => m.d === 6).length, rolls: list.length,
    climb: Math.max(0, ...list.filter(m => m.via === 'ladder').map(m => m.to - m.land)),
    fall: Math.max(0, ...list.filter(m => m.via === 'snake').map(m => m.land - m.to))
  };
}
function resultChips(p) {
  const s = stats(moves(p));
  return s.rolls ? `<div class="rs skrs"><span>🪜 ${s.ladders}</span><span class="sn">🐍 ${s.snakes}</span><span>🎲 ${s.rolls}</span></div>` : '';
}
function podiumNote(p) { return `On square ${posOf(p) || p.score || 0} · ${moves(p).length} rolls`; }

// ---------- the game screen ----------
const SVG = {
  smile: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="9"/><path d="M8.5 14.5a4.5 4.5 0 0 0 7 0"/><path d="M9 9.5h.01M15 9.5h.01"/></svg>',
  menu: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" aria-hidden="true"><path d="M4 7h16M4 12h16M4 17h16"/></svg>',
  back: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round"><path d="M15 5l-7 7 7 7"/></svg>',
  trophy: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M8 21h8M12 17v4M7 4h10v5a5 5 0 0 1-10 0z"/><path d="M17 5h3v2a3 3 0 0 1-3 3M7 5H4v2a3 3 0 0 0 3 3"/></svg>',
  snd: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"><path d="M4 9h4l5-4v14l-5-4H4z"/><path class="sw" d="M17 9a4 4 0 0 1 0 6M19.5 6.5a8 8 0 0 1 0 11"/></svg>'
};
const cube = v => { const o = ORI[v || 5]; return `<div class="dwrap" id="skw"><div class="cube" id="skc" style="transform:rotateX(${o[0]}deg) rotateY(${o[1]}deg)">${[1, 2, 3, 4, 5, 6].map(f => `<div class="face f${f}">${Array.from({length: 9}, (_, k) => PIPS[f].includes(k) ? '<b></b>' : '<span></span>').join('')}</div>`).join('')}</div></div>`; };

function strip(ctx) {
  const {room, players} = ctx;
  return players.map(p => {
    const on = p.seat === room.turn_seat, at = view && view.shown[p.user_id] != null ? view.shown[p.user_id] : posOf(p);
    return `<div class="sp${on ? ' on' : ''}${p.user_id === ctx.me ? ' me' : ''}" style="--p:${at}"><div class="ring">${GN.av(p.seat, p.name, p.user_id)}<i class="pc" style="--pc:${COLORS[p.seat % COLORS.length]}">${PAWN_ICON}</i></div><b>${p.user_id === ctx.me ? 'You' : esc(p.name)}</b><span>${placeOf(p) != null && at >= 100 ? GN.ordinal(placeOf(p)) + ' place' : at ? 'Square ' + at : 'Start'}</span></div>`;
  }).join('');
}

function scoreboard(ctx) {
  const {room, players} = ctx, fin = room.status === 'finished';
  const pk = p => placeOf(p) ?? 1000;
  const ranked = [...players].sort((a, b) => pk(a) - pk(b) || posOf(b) - posOf(a) || a.seat - b.seat);
  return ranked.map(p => {
    const on = !fin && p.seat === room.turn_seat, s = stats(moves(p)), at = posOf(p), pl = placeOf(p);
    return `<div class="pl${on ? ' on' : ''}${at >= 100 ? ' win' : ''}"><div class="tp">${GN.av(p.seat, p.name, p.user_id)}<span class="nm">${esc(p.name)}${p.user_id === ctx.me ? ' (you)' : ''}</span><span class="tot">${at}</span></div>
    <div class="sub">${pl != null && at >= 100 ? `finished ${GN.ordinal(pl)}` : `${on ? 'rolling · ' : ''}square ${at} of 100`}</div><div class="bar"><i style="width:${at}%;background:${COLORS[p.seat % COLORS.length]}"></i></div>
    <div class="rs skrs"><span>🪜 ${s.ladders}</span><span class="sn">🐍 ${s.snakes}</span><span>🎲 ${s.rolls}</span></div></div>`;
  }).join('');
}

function say(html, cls = '') {
  if (!view) return;
  const m = $('#skmsg', view.el); if (!m) return;
  const c = 'skmsg ' + cls + (html ? '' : ' empty'), h = html || '&nbsp;';
  if (m.className !== c) m.className = c;
  if (m._h !== h) { m._h = h; m.innerHTML = h; }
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
  const w = $('#skarea', view.el), b = $('#skboard', view.el); if (!w || !b) return;
  const cs = getComputedStyle(w), m = $('#skmsg', view.el);
  const s = Math.floor(Math.min(w.clientWidth - parseFloat(cs.paddingLeft) - parseFloat(cs.paddingRight), w.clientHeight - (m ? m.offsetHeight + 8 : 0)));
  b.style.width = b.style.height = Math.max(200, s) + 'px';
  lift();
}
// The die sits in the bottom bar and grows up out of it into the empty space under the status line, so it's big and
// easy to hit without taking any room from the board. With no space to spare (a short or wide screen) it stays the
// size the bar allows. --dlift is how far it may rise, in px.
function lift() {
  if (!view) return;
  const w = $('#skarea', view.el), m = $('#skmsg', view.el), g = $('.gs', view.el); if (!w || !m || !g) return;
  const free = w.getBoundingClientRect().bottom - m.getBoundingClientRect().bottom - 10;
  const v = Math.max(0, Math.min(30, Math.floor(free))) + 'px';
  if (g.style.getPropertyValue('--dlift') !== v) g.style.setProperty('--dlift', v);
}
function trail(from, to) {
  if (!view) return;
  const t = $('#sktrail', view.el); if (!t) return;
  t.innerHTML = from === to ? '' : Array.from({length: Math.abs(to - from)}, (_, i) => { const c = sq(from + (to > from ? i + 1 : -i - 1)); return `<circle cx="${c.x}" cy="${c.y}" r="${i === Math.abs(to - from) - 1 ? 40 : 30}" fill="rgba(255,255,255,${i === Math.abs(to - from) - 1 ? .32 : .16})" stroke="rgba(255,255,255,.55)" stroke-width="2"/>`; }).join('');
}

function mount(el, ctx) {
  const {room} = ctx;
  document.body.classList.add('ingame');
  el.innerHTML = `<div class="gs gf snk">
    ${GN.top(ctx, `Snakes and ladders · <i id="sklvl" style="font-style:normal">${levelName(room.rules)}</i>`, SVG.smile)}
    <section class="skarea" id="skarea">
      <div class="skmsg" id="skmsg"></div>
      <div class="skboard" id="skboard"><div class="skin">${boardSvg(levelOf(room.rules))}<div class="pawns" id="pawns"></div>
        <div class="fx" id="fx" aria-hidden="true"></div></div></div>
    </section>
    <footer class="hud skhud${ctx.watch ? ' watching' : ''}">${ctx.replay ? '<div class="rpbar" id="rpbar"></div>' : ctx.watch ? `<div class="cheers" role="group" aria-label="Cheer the players">${ctx.cheers.map(c => `<button type="button" data-cheer="${c}" aria-label="Send ${c}">${c}</button>`).join('')}</div>` : ''}
      <div class="hl skhl"><div class="skme" id="skme"></div></div>
      <div class="hc skhc" id="act"><button class="skdie" id="hit" type="button" aria-label="Roll the die">${cube(ctx.last && ctx.last.round === room.round ? ctx.last.data.dice[0] : 5)}</button><span class="sklbl" id="sklbl"></span></div><div class="hr" id="hr"></div></footer>
    <aside class="side"><h3>Race to 100</h3><div class="rl">${esc(rulesSummary(room.rules))}</div><div class="sb" id="sb"></div></aside>
  </div>`;
  view = {el, ctx, level: levelOf(room.rules), turnSeat: room.turn_seat, shown: {}, pawns: {}, sheet: null, anim: false, timer: null, ro: null, toFired: null};
  spin = [0, 0];
  const pw = $('#pawns', el);
  ctx.players.forEach(p => {
    const d = makePawn(p, ctx.me); pw.appendChild(d); view.pawns[p.user_id] = d; view.shown[p.user_id] = posOf(p);
  });
  const sndSync = () => { const on = $('#snd')?.getAttribute('aria-pressed') !== 'false'; const s = $('#gsnd .sw', el); if (s) s.style.display = on ? '' : 'none'; };
  sndSync();
  el.onclick = e => {
    const b = e.target.closest('button'); if (!b) return;
    if (b.id === 'roll' || b.id === 'hit') view.ctx.onRoll();
    if (b.id === 'skip') view.ctx.onSkip();
    if (b.dataset.cheer) { view.ctx.onCheer(b.dataset.cheer); b.classList.remove('pop'); void b.offsetWidth; b.classList.add('pop'); }
    if (b.id === 'gsnd') { $('#snd')?.click(); sndSync(); }
    if (b.id === 'gmn') GN.gameOpts(view.ctx);
    if (b.id === 'gem' && view.ctx.onEmote) view.ctx.onEmote(b);
    if (b.id === 'gsc' || b.id === 'gsc2') view.sheet = GN.sheet(`<h2>Race to 100</h2><p class="lead">${esc(rulesSummary(view.ctx.room.rules))}</p><div class="sb" id="ssb">${scoreboard(view.ctx)}</div>`);
  };
  if ('ResizeObserver' in window) { view.ro = new ResizeObserver(fit); view.ro.observe($('#skarea', el)); }
  addEventListener('resize', fit);
  fit();
  view.timer = setInterval(clock, 250);
  // Now and then one snake flicks its tongue. A short one-off animation instead of every snake, every frame.
  if (!matchMedia('(prefers-reduced-motion: reduce)').matches) view.flick = setInterval(() => {
    if (document.hidden || !view || GN.lite?.()) return;
    const ts = view.el.querySelectorAll('.bsvg .tongue'); if (!ts.length) return;
    const t = ts[Math.floor(Math.random() * ts.length)];
    t.classList.remove('flick'); void t.getBBox?.(); t.classList.add('flick');
    t.addEventListener('animationend', () => t.classList.remove('flick'), {once: true});
  }, 4000);
  update(ctx);
  const anyPlayed = ctx.players.some(p => moves(p).length);
  const cur = ctx.players.find(p => p.seat === room.turn_seat);
  if (!anyPlayed && cur && !ctx.stepped) setTimeout(() => banner('Race to 100!', cur.user_id === ctx.me ? 'You go first' : esc(cur.name) + ' goes first', cur.user_id === ctx.me), 150);
}

// The turn timer, when the room has one (ctx.deadline is the local time the turn runs out).
function clock() {
  if (!view) return;
  const c = view.ctx, el = $('#sktime', view.el);
  if (!c.deadline || c.room.status !== 'playing') { if (el) el.hidden = true; return; }
  const left = Math.max(0, Math.ceil((c.deadline - Date.now()) / 1000));
  if (el) { el.hidden = false; el.textContent = left + 's'; el.classList.toggle('low', left <= 5); }
  // app.js decides when to ask the server (it waits a little longer on other phones) and asks only once.
  if (left <= 0 && !view.anim && c.onTimeout) c.onTimeout();
}

function update(ctx) {
  if (!view) return;
  view.ctx = ctx;
  // The host can change the board between games (a rematch with other rules): draw the new one.
  if (levelOf(ctx.room.rules) !== view.level) {
    view.level = levelOf(ctx.room.rules);
    const skin = $('.skin', view.el);
    if (skin) { skin.querySelectorAll(':scope > .bsvg').forEach(x => x.remove()); skin.insertAdjacentHTML('afterbegin', boardSvg(view.level)); }
    const lv = $('#sklvl', view.el); if (lv) lv.textContent = levelName(ctx.room.rules);
  }
  const {room, players} = ctx, cur = players.find(p => p.seat === room.turn_seat), el = view.el;
  // New players (or a replay) get pawns; pawns not mid-move go to where the server says.
  players.forEach(p => {
    if (!view.pawns[p.user_id]) {
      const d = makePawn(p, ctx.me); $('#pawns', el).appendChild(d); view.pawns[p.user_id] = d;
    }
    if (!view.anim) view.shown[p.user_id] = posOf(p);
  });
  Object.keys(view.pawns).forEach(id => { if (!players.some(p => p.user_id === id)) { view.pawns[id].remove(); delete view.pawns[id]; delete view.shown[id]; } });
  tag(ctx);
  if (!view.anim) placeAll();
  if (!cur) return;
  const mine = cur.user_id === ctx.me;
  if (view.turnSeat !== room.turn_seat) { view.turnSeat = room.turn_seat; banner(mine ? 'Your turn!' : esc(cur.name) + "'s turn", `On square ${posOf(cur) || 'start'}`, mine); }
  Object.entries(view.pawns).forEach(([id, d]) => d.classList.toggle('on', id === cur.user_id));
  H($('#strip', el)).innerHTML = strip(ctx);
  GN.stripTo?.($('#strip', el));
  const me = ctx.mine, at = me ? (view.shown[me.user_id] ?? posOf(me)) : null;
  const meAt = me ? at : posOf(cur);
  H($('#skme', el)).innerHTML = `<span>${me ? 'Square' : esc(cur.name)}</span><b>${meAt || 'Start'}</b><span class="sktime" id="sktime" hidden></span>`;
  const hit = $('#hit', el);
  // The die only glows (and only answers a tap) when it's truly your turn and the last roll has landed.
  const live = mine && ctx.myTurn && !view.anim;
  hit.setAttribute('aria-disabled', !live); hit.classList.toggle('go', live); hit.classList.toggle('dead', mine && !live);
  hit.setAttribute('aria-label', mine ? 'Roll the die' : esc(cur.name) + "'s turn");
  $('#skboard', el).classList.toggle('myturn', mine);
  H($('#sklbl', el)).innerHTML = mine ? (live ? 'Tap to roll' : 'Rolling…') : `${esc(cur.name)}'s turn`;
  $('#sklbl', el).classList.toggle('mine', mine);
  H($('#hr', el)).innerHTML = (ctx.isHost && !mine && !ctx.room.match_id ? `<button class="gb wide" id="skip" type="button">Skip</button>` : '') + `<button class="gb wide sco" id="gsc2" type="button" aria-label="Scores">${SVG.trophy}<span>Scores</span></button>`;
  H($('#sb', el)).innerHTML = scoreboard(ctx);
  const ss = document.getElementById('ssb'); if (ss) H(ss).innerHTML = scoreboard(ctx);
  if (!view.anim && !$('#skmsg', el).dataset.keep) say(mine ? (room.state && room.state.sixes ? '<b>Six!</b> Roll again' : 'Your turn · tap the die to roll') : '', mine ? 'mine' : '');
  clock();
}

// remote: another phone's player is rolling. That only spins the die here; it never changes what this phone can do.
function startTumble(remote) {
  if (!view) return;
  $('#skc', view.el)?.classList.add('tumble');
  if (remote) return;
  const h = $('#hit', view.el); if (h) { h.classList.remove('go'); h.classList.add('dead'); h.setAttribute('aria-disabled', 'true'); }
  const l = $('#sklbl', view.el); if (l) H(l).innerHTML = 'Rolling…';
}
function stopTumble() { if (view) $('#skc', view.el)?.classList.remove('tumble'); }

// Land the die on the server's number, then walk the pawn, then climb or slide.
async function animate(ev, ctx) {
  if (!view) return;
  const el = view.el, d = ev.data, mine = ev.user_id === ctx.me, v = d.dice[0], id = ev.user_id;
  const who = mine ? 'You' : esc(d.name || 'They');
  view.anim = true;
  stopTumble();
  const c = $('#skc', el), w = $('#skw', el);
  if (c) {
    const o = ORI[v]; spin = [spin[0] + 720, spin[1] + 1080];
    c.style.transform = `rotateX(${o[0] + spin[0]}deg) rotateY(${o[1] + spin[1]}deg)`;
    w.classList.remove('hop'); void w.offsetWidth; w.classList.add('hop');
  }
  if (!mine) GN.beep('roll');
  await sleep(fast() ? 150 : 1000);
  if (!view) return;
  say(`${who} rolled <b>${v}</b>`, mine ? 'mine' : '');
  if (view.shown[id] == null) view.shown[id] = d.from;
  if (d.over) {
    GN.beep('bust');
    say(`${who} rolled ${v}. ${mine ? 'You need' : 'Needs'} exactly <b>${100 - d.from}</b> to finish`, 'warn');
    await sleep(900);
  } else {
    trail(d.from, d.land);
    view.pawns[id]?.classList.add('lift');
    await hop(id, d.from, d.land);
    if (!view) return;
    view.shown[id] = d.land;
    if (d.via === 'ladder') {
      GN.beep('six');
      fx(`Ladder!<small>${d.land} → ${d.to}</small>`, 'big6 skl', 1500);
      say(`🪜 ${who} climbed from <b>${d.land}</b> to <b>${d.to}</b>`, 'good');
      await sleep(250); await climb(id, d.land, d.to);
    } else if (d.via === 'snake') {
      GN.beep('bust');
      fx(`Snake bite!<small>${d.land} → ${d.to}</small>`, 'stamp sks', 1600);
      say(`🐍 ${who} slid from <b>${d.land}</b> down to <b>${d.to}</b>`, 'bad');
      await sleep(300); await slide(id, d.land);
    } else GN.beep('ok');
    if (!view) return;
    view.shown[id] = d.to; trail(0, 0);
  }
  if (d.won) {
    // With 3 or more players the race goes on after a player reaches 100 (d.end is false); d.place is their place.
    if (d.place > 1) { fx(`${GN.ordinal(d.place)} place!<small>${mine ? 'You' : who} reached 100</small>`, 'big6', 1800); GN.beep('ok'); }
    else { fx(`${mine ? 'You win!' : who + ' wins!'}<small>Square 100</small>`, 'big6', 1800); GN.beep('win'); }
    if (d.end === false) say(`${who} finished ${GN.ordinal(d.place)}! The others race on for ${GN.ordinal(d.place + 1)} place`, 'good');
    await sleep(1300);
  }
  else if (d.again) { fx('Six!<small>Roll again</small>', 'plus gold', 1100); say(`<b>Six!</b> ${mine ? 'Roll again' : who + ' rolls again'}`, 'mine'); }
  else if (d.sixes >= 3) say(`Three 6s in a row. ${mine ? 'Your' : 'Their'} turn is over`, 'warn');
  if (!view) return;
  view.anim = false;
  view.pawns[id]?.classList.remove('lift');
  placeAll();
  H($('#strip', el)).innerHTML = strip(view.ctx);
  await sleep(fast() ? 50 : 450);
}

function unmount() {
  if (view) { clearInterval(view.timer); clearInterval(view.flick); view.ro?.disconnect(); }
  removeEventListener('resize', fit);
  view = null; document.body.classList.remove('ingame');
}

// ---------- saved games ----------
function scorecard(g) {
  const ps = g.players;
  const mv = m => `<li class="${m.via || ''}"><span class="rn">${m.d}</span><span class="rr">${m.over ? `${m.from} <em>stays</em>` : `${m.from}<em>→</em>${m.land}${m.via ? `<em>${m.via === 'ladder' ? '🪜' : '🐍'}</em>${m.to}` : ''}`}</span>${m.via ? `<small>${m.via === 'ladder' ? 'Climbed ' + (m.to - m.land) : 'Fell ' + (m.land - m.to)}</small>` : ''}</li>`;
  const detail = ps.map(p => {
    const list = p.results || [], s = stats(list);
    return `<section class="pcard${p.rank === 1 ? ' win' : ''}"><div class="ph">${GN.av(p.seat, p.name, p.user_id)}<div class="grow"><b>${esc(p.name)}</b><div class="small muted">${GN.ordinal(p.rank)} place · square ${p.score}</div></div><span class="tot">${p.score}</span></div>
    <div class="stats">${[['Rolls', s.rolls], ['Ladders', s.ladders], ['Snakes', s.snakes], ['Sixes', s.sixes], ['Best climb', s.climb], ['Worst fall', s.fall]].map(([k, v]) => `<div><b>${v}</b><span>${k}</span></div>`).join('')}</div>
    <ol class="rlist skl">${list.map(mv).join('') || '<li class="na">No rolls</li>'}</ol></section>`;
  }).join('');
  return `<h3 class="sech">Every roll</h3><div class="pcards">${detail}</div>`;
}

const art = `<svg viewBox="0 0 150 110" aria-hidden="true"><ellipse cx="75" cy="100" rx="62" ry="7" fill="rgba(0,0,0,.3)"/>
<g transform="translate(20 8)"><rect width="110" height="88" rx="8" fill="#5a3820"/><g transform="translate(5 5)">${Array.from({length: 30}, (_, i) => { const r = Math.floor(i / 6), c = i % 6; return `<rect x="${c * 16.7}" y="${r * 15.6}" width="16.7" height="15.6" fill="${TILE[(r + c * 2) % 5]}"/>`; }).join('')}</g>
<g stroke="#4a2a12" stroke-width="3.5" stroke-linecap="round"><path d="M20 80L48 22M32 84L60 26"/></g><g stroke="#c8915a" stroke-width="2.5" stroke-linecap="round"><path d="M22 76L34 80M27 66L39 70M32 56L44 60M37 46L49 50M42 36L54 40M46 27L58 31"/></g>
<path d="M92 18c18 8-14 20 4 32s-16 18 0 30" fill="none" stroke="#22340d" stroke-width="11" stroke-linecap="round"/><path d="M92 18c18 8-14 20 4 32s-16 18 0 30" fill="none" stroke="#6b9438" stroke-width="8" stroke-linecap="round"/>
<ellipse cx="90" cy="16" rx="9" ry="7" fill="#6b9438" stroke="#22340d" stroke-width="2"/><circle cx="87" cy="14" r="2" fill="#f2d34a"/><circle cx="93" cy="14" r="2" fill="#f2d34a"/><path d="M90 22v5l-2 2M90 27l2 2" stroke="#c4162a" stroke-width="1.4" fill="none"/></g></svg>`;

GAMES.snakes = {
  id: 'snakes', title: 'Snakes and ladders',
  blurb: 'Roll the die and race to square 100. Climb the ladders, dodge the snakes.',
  art, defaults: {level: 'medium', exact: true, six: true, timer: 15}, rollFn: 'snakes_roll', unit: 'square',
  levels: LEVELS, levelOf, levelName, levelNote, jumps,
  rulesSummary, rulesHtml, rulesEditor, bindRulesEditor, resultChips, podiumNote, scorecard,
  mount, update, animate, startTumble, stopTumble, unmount,
  canAct: ctx => ctx.myTurn, keyAction: ctx => ctx.onRoll()
};
}
