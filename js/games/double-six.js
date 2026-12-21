// Double six dice: the first game in Game Night.
// The dice are rolled on the server (public.dice_roll); this file only draws them.
window.GAMES = window.GAMES || {};
{
const PIPS = {1:[4],2:[0,8],3:[0,4,8],4:[0,2,6,8],5:[0,2,4,6,8],6:[0,2,3,5,6,8]};
const ORI = {1:[0,0],2:[-90,0],3:[0,-90],4:[0,90],5:[90,0],6:[0,180]};
const $ = (s, r = document) => r.querySelector(s);
// Writes a part of the screen only when it changed. Rewriting it on every update (every few seconds, and on every
// move) restarted its animations, reloaded photos and could swallow a tap that landed at that moment.
const H = e => ({set innerHTML(v) { if (e && e.__h !== v) { e.__h = v; e.innerHTML = v; } }});
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const fast = () => matchMedia('(prefers-reduced-motion: reduce)').matches;
// A replay can run the animations slower or faster (js/cpu.js); everything else plays at 1.
const pace = ms => ms * (window.CPU && CPU.pace ? CPU.pace() : 1);
const sum = chain => chain.flat().reduce((a, b) => a + b, 0);
const isSix = r => r.every(v => v === 6);
const dieIcon = n => `<svg viewBox="0 0 16 16" fill="currentColor" aria-hidden="true"><rect x="1" y="1" width="14" height="14" rx="3.5" fill="none" stroke="currentColor" stroke-width="1.6"/>${n === 1 ? '<circle cx="8" cy="8" r="1.8"/>' : '<circle cx="5" cy="5" r="1.6"/><circle cx="11" cy="11" r="1.6"/>'}</svg>`;
const cube = (i, v) => { const o = ORI[v || (i ? 3 : 5)]; return `<div class="dwrap" id="w${i}"><div class="cube" id="c${i}" style="transform:rotateX(${o[0]}deg) rotateY(${o[1]}deg)">${[1,2,3,4,5,6].map(f => `<div class="face f${f}">${Array.from({length: 9}, (_, k) => PIPS[f].includes(k) ? '<b></b>' : '<span></span>').join('')}</div>`).join('')}</div></div>`; };
const chip = r => `<span class="chip${isSix(r) ? ' s6' : ''}">${r.join(' + ')}</span>`;
const pair = n => n === 2 ? 'double six' : 'six';
const pairs = n => n === 2 ? 'double sixes' : 'sixes';

let view = null;      // the mounted game view
let ticker = null;    // the countdown clock
let spin = [[0, 0], [0, 0]];

const TIMERS = [0, 10, 15, 20, 30];
const timerOf = r => r.timer ?? 15;
const clock = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" aria-hidden="true"><circle cx="12" cy="13" r="8"/><path d="M12 9v4l2.5 2M9 2h6"/></svg>';
function rulesSummary(r) { return `${r.dice === 1 ? '1 die' : '2 dice'} · ${r.results} roll${r.results === 1 ? '' : 's'} each${r.timer > 0 ? ` · ${r.timer}s timer` : ''}${r.reroll > 0 ? ` · ${r.reroll} re-roll${r.reroll === 1 ? '' : 's'}` : ''}`; }
const GEMI = '<svg class="gem" viewBox="0 0 24 24" aria-hidden="true"><path d="M7 3h10l4 6-9 12L3 9z" fill="#6fe3ff" stroke="#155f7d" stroke-width="1.7" stroke-linejoin="round"/><path d="M3 9h18M9 3l3 6 3-6M12 9v12" stroke="#155f7d" stroke-width="1.1" fill="none" opacity=".75"/></svg>';
const rollsN = n => `${n} roll${n === 1 ? '' : 's'}`;

function rulesHtml(r = {dice: 2}) {
  return `<ul class="rules">
  <li><em>${r.dice === 1 ? '6' : '6 + 6'}</em><span>A ${pair(r.dice)} rolls again and keeps adding to the same roll.</span></li>
  <li><em>${r.dice === 1 ? '6 ×3' : '6+6 ×3'}</em><span>Three ${pairs(r.dice)} in a row cancel that roll. It scores 0 and still counts as used.</span></li>
  <li><em>${r.dice === 1 ? '6, 6, 4' : '6+3'}</em><span>Anything else ends the roll. Example: ${r.dice === 1 ? '6, 6, 4 = 16' : '6+6, 6+6, 6+3 = 33'}.</span></li>
  <li><em>1st</em><span>The first player rolls all their rolls and sets the target.</span></li>
  <li><em>Chase</em><span>Each next player chases the highest total so far. The last player stops the moment they pass it. Anyone before them keeps rolling all their rolls to set a bigger score. Highest total wins.</span></li>
  <li><em>Tie</em><span>A tie at the top goes to a super over: one more roll each, again and again until someone is ahead.</span></li>
  <li><em>${clock}</em><span>Each roll has a countdown. When it runs out, the dice roll by themselves.</span></li></ul>`;
}

function rulesEditor(r, o = {}) {
  return `<div class="field"><b>Dice</b><div class="seg" role="group" aria-label="Dice">${[1, 2].map(n => `<button type="button" data-dice="${n}" aria-pressed="${r.dice === n}">${dieIcon(n)}${n === 1 ? '1 die' : '2 dice'}</button>`).join('')}</div></div>
  <div class="field"><b>Rolls for each player</b><div style="display:flex;gap:14px;align-items:center;flex-wrap:wrap"><div class="stepper"><button type="button" data-step="-1" aria-label="Fewer rolls">−</button><input id="rres" type="number" inputmode="numeric" min="1" max="50" value="${r.results}" aria-label="Rolls for each player"><button type="button" data-step="1" aria-label="More rolls">+</button></div>
  <div class="chips">${[1, 3, 5, 6, 10].map(n => `<button type="button" data-res="${n}" aria-pressed="${r.results === n}">${n}</button>`).join('')}</div></div></div>
  <div class="field"><b>Time for each roll</b><div class="chips tmrs" role="group" aria-label="Time for each roll">${TIMERS.map(n => `<button type="button" data-timer="${n}" aria-pressed="${timerOf(r) === n}">${n ? n + 's' : 'Off'}</button>`).join('')}</div>
  <p class="small muted" style="margin:6px 0 0">${timerOf(r) ? `Every roll, chain rolls too, has ${timerOf(r)} seconds. When time runs out the dice roll by themselves.` : 'No countdown. Players can take as long as they like.'}</p></div>${o.noReroll ? '' : `
  <div class="field"><b>Gem re-rolls</b><div class="chips" role="group" aria-label="Gem re-rolls for each player">${[[0, 'Off'], [1, '1 each'], [3, '3 each']].map(([n, l]) => `<button type="button" data-rer="${n}" aria-pressed="${(r.reroll || 0) === n}">${l}</button>`).join('')}</div>
  <p class="small muted" style="margin:6px 0 0">${r.reroll ? `Don't like a roll? Spend ${GEMI}5 gems, or a re-roll token, to throw it away and roll again while you still have rolls left. Never in ranked.` : 'Every roll stands.'}</p></div>`}`;
}

// Re-renders itself on every change and reports the new rules.
function bindRulesEditor(root, rules, onChange, opts = {}) {
  let r = {...rules};
  if (opts.noReroll) delete r.reroll;
  const draw = () => { root.innerHTML = rulesEditor(r, opts); };
  const set = (nr, redraw = true) => { r = nr; if (redraw) draw(); onChange({...r}); };
  draw();
  root.onclick = e => {
    const b = e.target.closest('button'); if (!b) return;
    if (b.dataset.dice) set({...r, dice: +b.dataset.dice});
    if (b.dataset.res) set({...r, results: +b.dataset.res});
    if (b.dataset.timer) set({...r, timer: +b.dataset.timer});
    if (b.dataset.rer) set({...r, reroll: +b.dataset.rer});
    if (b.dataset.step) set({...r, results: Math.min(50, Math.max(1, r.results + +b.dataset.step))});
  };
  root.oninput = e => {
    if (e.target.id !== 'rres') return;
    const v = parseInt(e.target.value, 10);
    if (v >= 1 && v <= 50) { set({...r, results: v}, false); root.querySelectorAll('[data-res]').forEach(c => c.setAttribute('aria-pressed', +c.dataset.res === v)); }
  };
}

function results(p) { return (p.state && p.state.results) || []; }
const mainRolls = rs => rs.filter(r => !r.so);

// The chase for player p (whose turn it is): the score to pass (null for the first player),
// how much they need, and how many rolls they have left. In a super over it's one roll each.
// Only the last player stops on passing; a player before them who has passed keeps rolling (need <= 0).
function chaseOf(room, players, p) {
  const so = (room.state && room.state.so) || 0, tied = (room.state && room.state.tied) || [];
  const prior = players.filter(q => q.seat < p.seat && (!so || tied.includes(q.seat)));
  const chase = prior.length ? Math.max(...prior.map(q => q.score)) : null;
  return {so, chase, need: chase == null ? null : chase - p.score + 1, left: so ? 1 : Math.max(room.rules.results - mainRolls(results(p)).length, 0),
    last: !players.some(q => q.seat > p.seat)};
}
function chaseText(c, html = true) {
  const b = x => html ? `<b>${x}</b>` : x;
  const lead = c.so ? `Super over${c.so > 1 ? ' ' + c.so : ''} · ` : '';
  if (c.chase == null) return c.so ? `${lead}one roll each` : `Setting the target · ${rollsN(c.left)} left`;
  if (!c.so && c.need <= 0) return `Passed ${c.chase} · ${b(1 - c.need)} ahead · ${rollsN(c.left)} left`;
  return c.so ? `${lead}Need ${b(c.need)} from 1 roll` : `Target ${c.chase} · Need ${b(c.need)} from ${rollsN(c.left)}`;
}

function resultChips(p) {
  const rs = results(p);
  if (!rs.length) return '';
  return `<div class="rs">${rs.map(r => `<span class="${r.cancelled ? 'zero' : r.rolls.length > 1 ? 'big6' : ''}${r.so ? ' so' : ''}" title="${esc((r.so ? 'Super over: ' : '') + r.rolls.map(x => x.join('+')).join(', '))}">${r.cancelled ? esc(r.rolls.map(x => x.join('+')).join(' ')) : r.value}</span>`).join('')}</div>`;
}

function scoreboard(ctx) {
  const {room, players} = ctx, fin = room.status === 'finished';
  const max = Math.max(1, ...players.map(p => p.score)), top = Math.max(...players.map(p => p.score));
  return players.map((p, i) => {
    const on = !fin && p.seat === room.turn_seat, rs = results(p), n = mainRolls(rs).length, N = room.rules.results, x = rs.length - n;
    const so = !fin && room.state && room.state.so, tied = so ? room.state.tied || [] : [];
    const st = fin ? `${n} of ${rollsN(N)}${x ? ' + super over' : ''}` : on ? chaseText(chaseOf(room, players, p), false).replace(/^Super over( \d+)? · /, 'super over · ').toLowerCase()
      : so ? (tied.includes(p.seat) ? (p.seat < room.turn_seat ? 'super over · rolled' : 'super over · waiting') : 'out of the super over') : p.seat < room.turn_seat ? `done · ${n} of ${N}` : 'waiting';
    return `<div class="pl${on ? ' on' : ''}${fin && p.score === top ? ' win' : ''}"><div class="tp">${GN.av(p.seat, p.name, p.user_id)}<span class="nm">${esc(p.name)}${p.user_id === ctx.me ? ' (you)' : ''}</span><span class="tot">${p.score}</span></div>
    <div class="sub">${st}</div><div class="bar"><i style="width:${p.score / max * 100}%"></i></div>${resultChips(p)}</div>`;
  }).join('');
}

function messageFor(ev, mine) {
  const d = ev.data;
  const tag = d.auto ? `<span class="autot">${clock}${mine ? "Time's up · rolled for you" : "Time's up · auto roll"}</span>` : '';
  return tag + messageText(ev, mine) + chaseNote(ev.data, mine);
}
function messageText(ev, mine) {
  const d = ev.data, n = d.dice.length, who = mine ? 'You' : esc(d.name || 'They');
  if (d.outcome === 'cancel') return `<span class="bust">Three ${pairs(n)} in a row! That roll is cancelled and scores 0.</span><small>${d.so ? 'It was the super over roll.' : `It still counts as one of the ${d.target} rolls.`}</small>`;
  if (d.outcome === 'again') return d.chain.length === 1
    ? `<span class="warn">${mine ? `${n === 2 ? 'Double six' : 'Six'}! Roll again.` : `${who} rolled a ${pair(n)}! Rolling again.`}</span><small>Everything rolled now adds to this roll.</small>`
    : `<span class="warn">Another ${pair(n)}! ${mine ? 'Roll again, carefully.' : 'Rolling again.'}</span><small>One more in a row cancels this whole roll.</small>`;
  return d.chain.length > 1
    ? `<span class="warn">Chain finished: ${d.value} points!</span><small>${d.chain.map(x => x.join('+')).join(' then ')}</small>`
    : `${mine ? 'You' : who} scored ${d.value}`;
}
// After a finished roll in a chase: passed it, still need some, or fell short.
// With 3 or more players, a player who isn't last keeps rolling after passing (d.last is false; older events have no d.last).
function chaseNote(d, mine) {
  if (d.outcome === 'again' || d.chase == null) return '';
  const who = mine ? 'You' : esc(d.name || 'They');
  if (d.passed && d.last === false && !d.so) {
    const was = d.score - (d.value || 0) > d.chase;
    if (!d.left) return `<small class="pass">${who} finished on ${d.score}, the new score to beat</small>`;
    if (was) return `<small>${d.score - d.chase} ahead of ${d.chase} · ${rollsN(d.left)} left</small>`;
    return `<small class="pass">${who} passed ${d.chase}! ${mine ? 'Keep rolling' : 'Still rolling'} to set a bigger score · ${rollsN(d.left)} left</small>`;
  }
  if (d.passed) return `<small class="pass">${who} passed ${d.chase}${d.left ? ` with ${rollsN(d.left)} to spare` : ''}!</small>`;
  if (d.left) return `<small>Need ${d.chase - d.score + 1} from ${rollsN(d.left)}</small>`;
  return `<small>${d.score === d.chase ? `Level on ${d.score}` : `Short by ${d.chase - d.score + 1}`}</small>`;
}

function chainHtml(chain, done) {
  if (!chain || !chain.length) return '';
  return chain.map(chip).join('<span class="op">→</span>') + (done == null ? `<span class="op">so far ${sum(chain)}</span>` : `<span class="op${done === 0 && chain.length >= 3 && isSix(chain[chain.length - 1]) ? ' bust' : ''}">= ${done}</span>`);
}

const SVG = {
  dice: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linejoin="round" aria-hidden="true"><rect x="3.5" y="3.5" width="17" height="17" rx="4.5"/><circle cx="8.5" cy="8.5" r="1.4" fill="currentColor"/><circle cx="15.5" cy="15.5" r="1.4" fill="currentColor"/><circle cx="12" cy="12" r="1.4" fill="currentColor"/></svg>',
  smile: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="9"/><path d="M8.5 14.5a4.5 4.5 0 0 0 7 0"/><path d="M9 9.5h.01M15 9.5h.01"/></svg>',
  menu: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" aria-hidden="true"><path d="M4 7h16M4 12h16M4 17h16"/></svg>',
  back: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round"><path d="M15 5l-7 7 7 7"/></svg>',
  trophy: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M8 21h8M12 17v4M7 4h10v5a5 5 0 0 1-10 0z"/><path d="M17 5h3v2a3 3 0 0 1-3 3M7 5H4v2a3 3 0 0 0 3 3"/></svg>',
  redo: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M20 12a8 8 0 1 1-2.4-5.7"/><path d="M20 4v5h-5"/></svg>',
  snd: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"><path d="M4 9h4l5-4v14l-5-4H4z"/><path class="sw" d="M17 9a4 4 0 0 1 0 6M19.5 6.5a8 8 0 0 1 0 11"/></svg>'
};

function strip(ctx) {
  const {room, players} = ctx, t = room.rules.results, so = room.state && room.state.so, tied = (so && room.state.tied) || [];
  return players.map(p => {
    const n = mainRolls(results(p)).length, on = p.seat === room.turn_seat, done = !on && (p.seat < room.turn_seat || !!so), out = so && !tied.includes(p.seat);
    return `<div class="sp${on ? ' on' : ''}${done ? ' done' : ''}${out ? ' out' : ''}${p.user_id === ctx.me ? ' me' : ''}" style="--p:${done ? 100 : Math.min(100, n / t * 100)}"><div class="ring">${GN.av(p.seat, p.name, p.user_id)}${done ? '<i class="ck">✓</i>' : ''}</div><b>${p.user_id === ctx.me ? 'You' : esc(p.name)}</b><span>${p.score}</span></div>`;
  }).join('');
}

function fx(html, cls, ms = 1400) {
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

function mount(el, ctx) {
  const {room} = ctx, n = room.rules.dice;
  document.body.classList.add('ingame');
  const lastDice = ctx.last && ctx.last.round === room.round ? ctx.last.data.dice : [];
  el.innerHTML = `<div class="gs gf dsx">
    ${GN.top(ctx, esc(rulesSummary(room.rules)), SVG.smile)}
    <section class="darea" id="darea">
    <section class="felt" id="tbl">
      <div class="trow"><div class="turn" id="who"></div><div class="tmr" id="tmr" role="timer" aria-live="off" hidden><svg viewBox="0 0 36 36" aria-hidden="true"><circle class="tk" cx="18" cy="18" r="15.5"/><circle class="tf" id="tmf" cx="18" cy="18" r="15.5"/></svg><b id="tms"></b></div></div>
      <div class="stage"><button class="hit" id="hit" type="button" aria-label="Roll the dice">${Array.from({length: n}, (_, i) => cube(i, lastDice[i])).join('')}</button></div>
      <div class="chain" id="chain"></div>
      <div class="msg" id="msg"></div>
      <div class="fx" id="fx" aria-hidden="true"></div>
    </section>
    <div class="need" id="need" aria-live="polite"></div>
    </section>
    <footer class="hud${ctx.watch ? ' watching' : ''}">${ctx.replay ? '<div class="rpbar" id="rpbar"></div>' : ctx.watch ? `<div class="cheers" role="group" aria-label="Cheer the players">${ctx.cheers.map(c => `<button type="button" data-cheer="${c}" aria-label="Send ${c}">${c}</button>`).join('')}</div>` : ''}<div class="hl"><div class="prog" id="prog" aria-label="Rolls"></div><span id="pl"></span></div><div class="hc" id="act"></div><div class="hr" id="hr"></div></footer>
    <aside class="side"><h3>Scoreboard</h3><div class="rl">${esc(rulesSummary(room.rules))}</div><div class="sb" id="sb"></div></aside>
  </div>`;
  view = {el, msgFor: null, msg: '', ctx, turnSeat: room.turn_seat + ':' + ((room.state && room.state.so) || 0), sheet: null, anim: false, beepAt: null};
  clearInterval(ticker); ticker = setInterval(tick, 200);
  spin = [[0, 0], [0, 0]];
  const sndSync = () => { const on = $('#snd')?.getAttribute('aria-pressed') !== 'false'; const s = $('#gsnd .sw', el); if (s) s.style.display = on ? '' : 'none'; };
  sndSync();
  el.onclick = e => {
    const b = e.target.closest('button'); if (!b) return;
    if (b.id === 'roll' || b.id === 'hit') view.ctx.onRoll();
    if (b.id === 'skip') view.ctx.onSkip();
    if (b.id === 'rer' && view.ctx.onReroll) view.ctx.onReroll(b);
    if (b.dataset.cheer) { view.ctx.onCheer(b.dataset.cheer); b.classList.remove('pop'); void b.offsetWidth; b.classList.add('pop'); }
    if (b.id === 'gsnd') { $('#snd')?.click(); sndSync(); }
    if (b.id === 'gmn') GN.gameOpts(view.ctx);
    if (b.id === 'gem' && view.ctx.onEmote) view.ctx.onEmote(b);
    if (b.id === 'gsc' || b.id === 'gsc2') { view.sheet = GN.sheet(`<h2>Scores</h2><p class="lead">${esc(rulesSummary(view.ctx.room.rules))}</p><div class="sb" id="ssb">${scoreboard(view.ctx)}</div>`); }
  };
  update(ctx);
  const anyPlayed = ctx.players.some(p => results(p).length) || (room.state && room.state.chain);
  const cur = ctx.players.find(p => p.seat === room.turn_seat);
  if (!anyPlayed && cur && !ctx.stepped) setTimeout(() => banner("Let's roll!", cur.user_id === ctx.me ? 'You go first' : esc(cur.name) + ' goes first', cur.user_id === ctx.me), 150);
}

function update(ctx) {
  if (!view) return;
  view.ctx = ctx;
  const {room, players} = ctx, cur = players.find(p => p.seat === room.turn_seat), el = view.el;
  if (!cur) return;
  const mine = cur.user_id === ctx.me, rs = mainRolls(results(cur)), target = room.rules.results;
  const chain = room.state && room.state.chain, c = chaseOf(room, players, cur);
  const turnKey = room.turn_seat + ':' + c.so;
  if (view.turnSeat !== turnKey) { view.turnSeat = turnKey; banner(c.so ? (c.so > 1 ? 'Super over ' + c.so + '!' : 'Super over!') : mine ? 'Your turn!' : esc(cur.name) + "'s turn", (c.so ? (mine ? 'You · ' : esc(cur.name) + ' · ') : '') + chaseText(c, false).replace(/^Super over( \d+)? · /, ''), mine); }
  const nd = $('#need', el); H(nd).innerHTML = chaseText(c); nd.className = 'need' + (c.so ? ' so' : c.chase == null ? ' set' : '') + (c.need != null && c.need > c.left * (room.rules.dice === 2 ? 12 : 6) ? ' hard' : '');
  H($('#strip', el)).innerHTML = strip(ctx);
  GN.stripTo?.($('#strip', el));
  $('#who', el).className = 'turn' + (mine ? ' mine' : '');
  H($('#who', el)).innerHTML = mine ? 'Your turn' : `${GN.av(cur.seat, cur.name, cur.user_id)}<span>${esc(cur.name)} is rolling</span>`;
  H($('#prog', el)).innerHTML = c.so ? '<i class="c"></i>' : Array.from({length: target}, (_, k) => { const r = rs[k]; return `<i class="${r ? (r.cancelled ? 'x' : 'd') : (k === rs.length ? 'c' : '')}"></i>`; }).join('');
  $('#pl', el).textContent = c.so ? 'Super over' : `Roll ${Math.min(rs.length + 1, target)} of ${target}`;
  const last = ctx.last && ctx.last.round === room.round ? ctx.last : null;
  if (chain && chain.length) H($('#chain', el)).innerHTML = chainHtml(chain);
  else if (last && last.data.outcome !== 'again') H($('#chain', el)).innerHTML = (last.seat !== cur.seat ? `<span class="op">${esc(last.data.name || '')}</span>` : '') + chainHtml(last.data.chain, last.data.value);
  else H($('#chain', el)).innerHTML = '';
  let msg = view.msgFor === (last && last.id) && last && last.seat === cur.seat ? view.msg : '';
  if (!msg) msg = mine ? (chain && chain.length ? `<span class="warn">${room.rules.dice === 2 ? 'Double six' : 'Six'}! Roll again</span>` : 'Tap the dice or press Roll') : '';
  H($('#msg', el)).innerHTML = msg;
  $('#hit', el).setAttribute('aria-disabled', !(mine && ctx.myTurn));
  $('#tbl', el).classList.toggle('myturn', mine);
  const rr = mine && ctx.reroll && !ctx.rolling ? ctx.reroll : null;
  // One control in the middle of the bar: a wide Roll button with the turn clock running round it. When a re-roll can
  // be used, a small round button with its price sits on the Roll button's right shoulder instead of a second big button.
  $('#act', el).innerHTML = mine
    ? `<div class="dctl${rr ? ' rr' : ''}"><div class="rring" id="rring"><button class="rollb" id="roll" type="button"${ctx.myTurn ? '' : ' disabled'}>${SVG.dice}<span>Roll</span></button></div>${rr ? `<button class="rerb2" id="rer" type="button" aria-label="Re-roll: throw away your last roll and roll again, ${rr.token ? 'one ticket' : rr.cost + ' gems'}" title="Throw away your last roll and roll again">${SVG.redo}<small>${rr.token ? `🎟️${rr.token}` : `${GEMI}${rr.cost}`}</small></button>` : ''}</div>`
    : `<div class="wait">${GN.av(cur.seat, cur.name, cur.user_id)}<span>${esc(cur.name)} is rolling</span><span class="dots"><i></i><i></i><i></i></span></div>`;
  $('#hr', el).innerHTML = (ctx.isHost && !mine && !ctx.room.match_id ? `<button class="gb wide" id="skip" type="button">Skip</button>` : '') + `<button class="gb wide sco" id="gsc2" type="button" aria-label="Scores">${SVG.trophy}<span>Scores</span></button>`;
  H($('#sb', el)).innerHTML = scoreboard(ctx);
  const ss = document.getElementById('ssb'); if (ss) H(ss).innerHTML = scoreboard(ctx);
  tick();
}

// The countdown for the current roll. Shows the full time while the last roll lands,
// then counts down to the server's deadline. At zero the server rolls (ctx.onTimeout asks it).
const RING = 2 * Math.PI * 15.5;
function tick() {
  if (!view) return;
  const c = view.ctx, el = view.el, box = $('#tmr', el), rr = $('#rring', el);
  if (!box) return;
  const T = timerOf(c.room.rules) * 1000, dl = c.deadline;
  if (!dl || !T || c.room.status !== 'playing') { box.hidden = true; if (rr) rr.classList.remove('on', 'low'); return; }
  const left = dl - Date.now(), shown = view.anim ? T : Math.max(0, Math.min(T, left));
  const secs = Math.ceil(shown / 1000), low = secs <= 5, cur = c.players.find(p => p.seat === c.room.turn_seat), mine = !!cur && cur.user_id === c.me;
  box.hidden = false;
  box.classList.toggle('low', low); box.classList.toggle('zero', !secs);
  $('#tms', el).textContent = secs;
  $('#tmf', el).style.strokeDashoffset = (RING * (1 - shown / T)).toFixed(2);
  box.setAttribute('aria-label', `${secs} seconds to roll`);
  if (rr) { rr.classList.add('on'); rr.classList.toggle('low', low); rr.style.setProperty('--f', (shown / T).toFixed(4)); }
  // A tick sound in the last 3 seconds, only on the phone of the player who has to roll.
  if (mine && !view.anim && secs >= 1 && secs <= 3 && view.beepAt !== dl + ':' + secs) { view.beepAt = dl + ':' + secs; GN.beep('tick'); if (secs === 3) GN.buzz(40); }
  if (left <= 0 && !view.anim && c.onTimeout) c.onTimeout();
}

// remote: another phone's player is rolling. That only spins the dice here; it never disables anything on this phone.
function startTumble(remote) {
  if (!view) return;
  view.el.querySelectorAll('.cube').forEach(c => c.classList.add('tumble'));
  if (remote) return;
  const r = $('#roll', view.el); if (r) r.disabled = true;
  $('#hit', view.el)?.setAttribute('aria-disabled', 'true');
}
function stopTumble() { if (view) view.el.querySelectorAll('.cube').forEach(c => c.classList.remove('tumble')); }

// Land the dice on the server's numbers, then show what the roll means.
function animate(ev, ctx) {
  return new Promise(res => {
    if (!view) return res();
    const el = view.el, d = ev.data, mine = ev.user_id === ctx.me, n = d.dice.length;
    view.anim = true;
    stopTumble();
    d.dice.forEach((v, i) => {
      const c = $('#c' + i, el), w = $('#w' + i, el); if (!c) return;
      const o = ORI[v];
      spin[i] = [spin[i][0] + 720 + (i ? 360 : 0), spin[i][1] + 720 + (i ? 0 : 360)];
      c.style.transform = `rotateX(${o[0] + spin[i][0]}deg) rotateY(${o[1] + spin[i][1]}deg)`;
      w.classList.remove('hop', 'six'); void w.offsetWidth; w.classList.add('hop');
    });
    if (!mine) GN.beep('roll');
    if (d.auto && mine) GN.buzz([60, 40, 60]);
    setTimeout(() => {
      view.msgFor = ev.id; view.msg = messageFor(ev, mine);
      H($('#msg', el)).innerHTML = view.msg;
      H($('#chain', el)).innerHTML = chainHtml(d.chain, d.outcome === 'again' ? null : d.value);
      const t = $('#tbl', el);
      if (d.outcome === 'cancel') { GN.beep('bust'); GN.buzz([80, 60, 80]); t.classList.add('shake'); fx('Cancelled', 'stamp', 1500); }
      else if (d.outcome === 'again') {
        GN.beep('six'); GN.buzz(60); t.classList.add('flash'); d.dice.forEach((_, i) => $('#w' + i, el)?.classList.add('six'));
        fx(`${n === 2 ? 'Double six!' : 'Six!'}<small>${d.chain.length === 1 ? 'Roll again' : 'Chain ×' + d.chain.length + ' · careful!'}</small>`, 'big6', 1400);
      } else if (d.passed && d.last === false && !d.so && d.score - d.value > d.chase) { GN.beep(d.chain.length > 1 ? 'six' : 'ok'); fx('+' + d.value, d.chain.length > 1 ? 'plus gold' : 'plus', 1300); }
      else if (d.passed && d.last === false && !d.so) { GN.beep('win'); GN.buzz([60, 40, 120]); fx(`Target passed!<small>Keep rolling · ${d.score} so far</small>`, 'big6 pass', 1600); }
      else if (d.passed) { GN.beep('win'); GN.buzz([60, 40, 120]); fx(`Target passed!<small>+${d.value} · ${d.score} in all</small>`, 'big6 pass', 1600); }
      else { GN.beep(d.chain.length > 1 ? 'six' : 'ok'); fx('+' + d.value, d.chain.length > 1 ? 'plus gold' : 'plus', 1300); }
      setTimeout(() => { t.classList.remove('shake', 'flash'); if (view) view.anim = false; res(); }, pace(d.outcome === 'again' ? 700 : 1000));
    }, fast() ? 200 : pace(1080));
  });
}

function unmount() { view = null; clearInterval(ticker); ticker = null; document.body.classList.remove('ingame'); }


// Detailed scorecard for a saved game (a row of public.game_results).
function scorecard(g) {
  const ps = g.players, main = p => mainRolls(p.results || []), sox = (p, k) => (p.results || []).find(r => r.so === k);
  const n = Math.max(g.rules.results || 0, ...ps.map(p => main(p).length)), nso = Math.max(0, ...ps.flatMap(p => (p.results || []).map(r => r.so || 0)));
  const cell = r => !r ? '<td class="na">–</td>' : `<td class="${r.cancelled ? 'zero' : r.rolls.length > 1 ? 'big6' : ''}" title="${esc(r.rolls.map(x => x.join('+')).join(' then '))}">${r.cancelled ? '0' : r.value}</td>`;
  const rows = Array.from({length: n}, (_, k) => `<tr><th>${k + 1}</th>${ps.map(p => cell(main(p)[k])).join('')}</tr>`).join('')
    + Array.from({length: nso}, (_, k) => `<tr class="sor"><th>Super over${nso > 1 ? ' ' + (k + 1) : ''}</th>${ps.map(p => cell(sox(p, k + 1))).join('')}</tr>`).join('');
  const matrix = `<div class="scroll"><table class="matrix"><thead><tr><th>Roll</th>${ps.map(p => `<th>${GN.av(p.seat, p.name, p.user_id)}<span>${esc(p.name)}</span></th>`).join('')}</tr></thead>
    <tbody>${rows}</tbody>
    <tfoot><tr><th>Total</th>${ps.map(p => `<td>${p.score}</td>`).join('')}</tr><tr><th>Place</th>${ps.map(p => `<td>${GN.ordinal(p.rank)}</td>`).join('')}</tr></tfoot></table></div>`;
  const stats = p => {
    const rs = p.results || [], ok = rs.filter(r => !r.cancelled), throws = rs.flatMap(r => r.rolls);
    const best = ok.length ? Math.max(...ok.map(r => r.value)) : 0;
    return [['Best roll', best], ['Average', rs.length ? (p.score / rs.length).toFixed(1) : '0'], ['Chains', rs.filter(r => r.rolls.length > 1).length],
      [g.rules.dice === 1 ? 'Sixes' : 'Double sixes', throws.filter(isSix).length], ['Cancelled', rs.filter(r => r.cancelled).length], ['Dice throws', throws.length]];
  };
  const rn = (r, k) => r.so ? `<span class="rn so" title="Super over">SO</span>` : `<span class="rn">${k + 1}</span>`;
  const detail = ps.map(p => `<section class="pcard${p.rank === 1 ? ' win' : ''}"><div class="ph" data-prof="${esc(p.user_id)}">${GN.av(p.seat, p.name, p.user_id)}<div class="grow"><b>${esc(p.name)}</b><div class="small muted">${GN.ordinal(p.rank)} place</div></div><span class="tot">${p.score}</span></div>
    <div class="stats">${stats(p).map(([k, v]) => `<div><b>${v}</b><span>${k}</span></div>`).join('')}</div>
    <ol class="rlist">${(p.results || []).map((r, k) => `<li class="${r.cancelled ? 'cx' : ''}">${rn(r, k)}<span class="rr">${r.rolls.map(x => `<i class="${isSix(x) ? 's6' : ''}">${x.join('+')}</i>`).join('<em>→</em>')}</span><b>${r.cancelled ? '0' : r.value}</b>${r.cancelled ? '<small>Cancelled: three ' + pairs(g.rules.dice) + '</small>' : r.rolls.length > 1 ? '<small>Chain of ' + r.rolls.length + ' throws</small>' : ''}</li>`).join('') || '<li class="na">No rolls</li>'}</ol></section>`).join('');
  const chased = ps.some(p => main(p).length < n);
  return `<section class="card sccard"><h3>Roll by roll</h3>${matrix}<div class="sclegend"><span><i class="lg6"></i>Six chain</span><span><i class="lgx">0</i>Cancelled</span>${chased ? '<span><i class="lgd">–</i>Reached target</span>' : ''}</div></section>
    <h3 class="sech">Every throw</h3><div class="pcards">${detail}</div>`;
}

// Under each name on the results podium.
function podiumNote(p) {
  const rs = results(p), n = mainRolls(rs).length, x = rs.length - n, c = rs.filter(r => r.cancelled).length;
  return `${rollsN(n)}${x ? ` + ${x} super over` : ''} · ${c} cancelled`;
}


const art = `<svg viewBox="0 0 150 110" aria-hidden="true"><ellipse cx="75" cy="98" rx="60" ry="8" fill="rgba(0,0,0,.3)"/>
<g transform="rotate(-10 45 58)"><rect x="12" y="25" width="64" height="64" rx="14" fill="#fffaf0"/><g fill="#1d1416"><circle cx="28" cy="41" r="6"/><circle cx="60" cy="41" r="6"/><circle cx="28" cy="57" r="6"/><circle cx="60" cy="57" r="6"/><circle cx="28" cy="73" r="6"/><circle cx="60" cy="73" r="6"/></g></g>
<g transform="rotate(12 105 52)"><rect x="74" y="20" width="64" height="64" rx="14" fill="#ffc94d"/><g fill="#2a1418"><circle cx="90" cy="36" r="6"/><circle cx="122" cy="36" r="6"/><circle cx="90" cy="52" r="6"/><circle cx="122" cy="52" r="6"/><circle cx="90" cy="68" r="6"/><circle cx="122" cy="68" r="6"/></g></g></svg>`;

GAMES.double_six = {
  id: 'double_six', title: 'Double six dice',
  blurb: 'Set a target, then chase it. A double six rolls again and adds up, but three in a row scores zero.',
  art, defaults: {dice: 2, results: 5, timer: 15, reroll: 1},
  rulesSummary, rulesHtml, rulesEditor, bindRulesEditor, resultChips, scorecard, podiumNote,
  mount, update, animate, startTumble, stopTumble, unmount,
  canAct: ctx => ctx.myTurn, keyAction: ctx => ctx.onRoll()
};
}
