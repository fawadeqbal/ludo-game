// Double six dice: the first game in Game Night.
// The dice are rolled on the server (public.dice_roll); this file only draws them.
window.GAMES = window.GAMES || {};
{
const PIPS = {1:[4],2:[0,8],3:[0,4,8],4:[0,2,6,8],5:[0,2,4,6,8],6:[0,2,3,5,6,8]};
const ORI = {1:[0,0],2:[-90,0],3:[0,-90],4:[0,90],5:[90,0],6:[0,180]};
const $ = (s, r = document) => r.querySelector(s);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const fast = () => matchMedia('(prefers-reduced-motion: reduce)').matches;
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
function rulesSummary(r) { return `${r.dice === 1 ? '1 die' : '2 dice'} · ${r.results} result${r.results === 1 ? '' : 's'} each${r.timer > 0 ? ` · ${r.timer}s timer` : ''}`; }

function rulesHtml(r = {dice: 2}) {
  return `<ul class="rules">
  <li><em>${r.dice === 1 ? '6' : '6 + 6'}</em><span>A ${pair(r.dice)} rolls again and keeps adding to the same result.</span></li>
  <li><em>${r.dice === 1 ? '6 ×3' : '6+6 ×3'}</em><span>Three ${pairs(r.dice)} in a row cancel that result. It scores 0 and still counts as used.</span></li>
  <li><em>${r.dice === 1 ? '6, 6, 4' : '6+3'}</em><span>Any other roll ends the result. Example: ${r.dice === 1 ? '6, 6, 4 = 16' : '6+6, 6+6, 6+3 = 33'}.</span></li>
  <li><em>Total</em><span>Your score is the sum of your results. Highest score wins.</span></li>
  <li><em>${clock}</em><span>Each roll has a countdown. When it runs out, the dice roll by themselves.</span></li></ul>`;
}

function rulesEditor(r) {
  return `<div class="field"><b>Dice</b><div class="seg" role="group" aria-label="Dice">${[1, 2].map(n => `<button type="button" data-dice="${n}" aria-pressed="${r.dice === n}">${dieIcon(n)}${n === 1 ? '1 die' : '2 dice'}</button>`).join('')}</div></div>
  <div class="field"><b>Results for each player</b><div style="display:flex;gap:14px;align-items:center;flex-wrap:wrap"><div class="stepper"><button type="button" data-step="-1" aria-label="Fewer results">−</button><input id="rres" type="number" inputmode="numeric" min="1" max="50" value="${r.results}" aria-label="Results for each player"><button type="button" data-step="1" aria-label="More results">+</button></div>
  <div class="chips">${[1, 3, 5, 6, 10].map(n => `<button type="button" data-res="${n}" aria-pressed="${r.results === n}">${n}</button>`).join('')}</div></div></div>
  <div class="field"><b>Time for each roll</b><div class="chips tmrs" role="group" aria-label="Time for each roll">${TIMERS.map(n => `<button type="button" data-timer="${n}" aria-pressed="${timerOf(r) === n}">${n ? n + 's' : 'Off'}</button>`).join('')}</div>
  <p class="small muted" style="margin:6px 0 0">${timerOf(r) ? `Every roll, chain rolls too, has ${timerOf(r)} seconds. When time runs out the dice roll by themselves.` : 'No countdown. Players can take as long as they like.'}</p></div>`;
}

// Re-renders itself on every change and reports the new rules.
function bindRulesEditor(root, rules, onChange) {
  let r = {...rules};
  const draw = () => { root.innerHTML = rulesEditor(r); };
  const set = (nr, redraw = true) => { r = nr; if (redraw) draw(); onChange({...r}); };
  draw();
  root.onclick = e => {
    const b = e.target.closest('button'); if (!b) return;
    if (b.dataset.dice) set({...r, dice: +b.dataset.dice});
    if (b.dataset.res) set({...r, results: +b.dataset.res});
    if (b.dataset.timer) set({...r, timer: +b.dataset.timer});
    if (b.dataset.step) set({...r, results: Math.min(50, Math.max(1, r.results + +b.dataset.step))});
  };
  root.oninput = e => {
    if (e.target.id !== 'rres') return;
    const v = parseInt(e.target.value, 10);
    if (v >= 1 && v <= 50) { set({...r, results: v}, false); root.querySelectorAll('[data-res]').forEach(c => c.setAttribute('aria-pressed', +c.dataset.res === v)); }
  };
}

function results(p) { return (p.state && p.state.results) || []; }

function resultChips(p) {
  const rs = results(p);
  if (!rs.length) return '';
  return `<div class="rs">${rs.map(r => `<span class="${r.cancelled ? 'zero' : r.rolls.length > 1 ? 'big6' : ''}" title="${esc(r.rolls.map(x => x.join('+')).join(', '))}">${r.cancelled ? esc(r.rolls.map(x => x.join('+')).join(' ')) : r.value}</span>`).join('')}</div>`;
}

function scoreboard(ctx) {
  const {room, players} = ctx, fin = room.status === 'finished';
  const max = Math.max(1, ...players.map(p => p.score)), top = Math.max(...players.map(p => p.score));
  return players.map((p, i) => {
    const on = !fin && p.seat === room.turn_seat, n = results(p).length;
    const st = fin ? `${n} of ${room.rules.results} results` : on ? `rolling · ${n} of ${room.rules.results}` : p.seat < room.turn_seat ? `done · ${n} of ${room.rules.results}` : 'waiting';
    return `<div class="pl${on ? ' on' : ''}${fin && p.score === top ? ' win' : ''}"><div class="tp">${GN.av(p.seat, p.name, p.user_id)}<span class="nm">${esc(p.name)}${p.user_id === ctx.me ? ' (you)' : ''}</span><span class="tot">${p.score}</span></div>
    <div class="sub">${st}</div><div class="bar"><i style="width:${p.score / max * 100}%"></i></div>${resultChips(p)}</div>`;
  }).join('');
}

function messageFor(ev, mine) {
  const d = ev.data;
  const tag = d.auto ? `<span class="autot">${clock}${mine ? "Time's up · rolled for you" : "Time's up · auto roll"}</span>` : '';
  return tag + messageText(ev, mine);
}
function messageText(ev, mine) {
  const d = ev.data, n = d.dice.length, who = mine ? 'You' : esc(d.name || 'They');
  if (d.outcome === 'cancel') return `<span class="bust">Three ${pairs(n)} in a row! That result is cancelled and scores 0.</span><small>It still counts as one of the ${d.target} results.</small>`;
  if (d.outcome === 'again') return d.chain.length === 1
    ? `<span class="warn">${mine ? `${n === 2 ? 'Double six' : 'Six'}! Roll again.` : `${who} rolled a ${pair(n)}! Rolling again.`}</span><small>Everything rolled now adds to this result.</small>`
    : `<span class="warn">Another ${pair(n)}! ${mine ? 'Roll again, carefully.' : 'Rolling again.'}</span><small>One more in a row cancels this whole result.</small>`;
  return d.chain.length > 1
    ? `<span class="warn">Chain finished: ${d.value} points!</span><small>${d.chain.map(x => x.join('+')).join(' then ')}</small>`
    : `${mine ? 'You' : who} scored ${d.value}`;
}

function chainHtml(chain, done) {
  if (!chain || !chain.length) return '';
  return chain.map(chip).join('<span class="op">→</span>') + (done == null ? `<span class="op">so far ${sum(chain)}</span>` : `<span class="op${done === 0 && chain.length >= 3 && isSix(chain[chain.length - 1]) ? ' bust' : ''}">= ${done}</span>`);
}

const SVG = {
  back: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round"><path d="M15 5l-7 7 7 7"/></svg>',
  trophy: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M8 21h8M12 17v4M7 4h10v5a5 5 0 0 1-10 0z"/><path d="M17 5h3v2a3 3 0 0 1-3 3M7 5H4v2a3 3 0 0 0 3 3"/></svg>',
  snd: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"><path d="M4 9h4l5-4v14l-5-4H4z"/><path class="sw" d="M17 9a4 4 0 0 1 0 6M19.5 6.5a8 8 0 0 1 0 11"/></svg>'
};

function strip(ctx) {
  const {room, players} = ctx, t = room.rules.results;
  return players.map(p => {
    const n = results(p).length, on = p.seat === room.turn_seat, done = n >= t && !on;
    return `<div class="sp${on ? ' on' : ''}${done ? ' done' : ''}${p.user_id === ctx.me ? ' me' : ''}" style="--p:${Math.min(100, n / t * 100)}"><div class="ring">${GN.av(p.seat, p.name, p.user_id)}${done ? '<i class="ck">✓</i>' : ''}</div><b>${p.user_id === ctx.me ? 'You' : esc(p.name)}</b><span>${p.score}</span></div>`;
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
  el.innerHTML = `<div class="gs">
    <header class="gbar"><a class="gb" href="${ctx.back || '#/'}" aria-label="${ctx.back ? 'Back to the tournament' : 'Back to the menu'}">${SVG.back}</a>
      <div class="gt"><b>${esc(room.name)}</b><span>${esc(rulesSummary(room.rules))}${room.match_id ? (ctx.watch ? ' · Watching live' : ' · Tournament match') : ' · Room ' + esc(room.code)}</span></div>
      <button class="gb sco" id="gsc" type="button" aria-label="Scores">${SVG.trophy}</button><button class="gb" id="gsnd" type="button" aria-label="Sound on or off">${SVG.snd}</button></header>
    <div class="strip" id="strip"></div>
    <section class="felt" id="tbl">
      <button class="wct" id="wct" type="button" hidden></button>
      <div class="trow"><div class="turn" id="who"></div><div class="tmr" id="tmr" role="timer" aria-live="off" hidden><svg viewBox="0 0 36 36" aria-hidden="true"><circle class="tk" cx="18" cy="18" r="15.5"/><circle class="tf" id="tmf" cx="18" cy="18" r="15.5"/></svg><b id="tms"></b></div></div>
      <div class="stage"><button class="hit" id="hit" type="button" aria-label="Roll the dice">${Array.from({length: n}, (_, i) => cube(i, lastDice[i])).join('')}</button></div>
      <div class="chain" id="chain"></div>
      <div class="msg" id="msg"></div>
      <div class="fx" id="fx" aria-hidden="true"></div>
    </section>
    <footer class="hud${ctx.watch ? ' watching' : ''}">${ctx.watch ? `<div class="cheers" role="group" aria-label="Cheer the players">${ctx.cheers.map(c => `<button type="button" data-cheer="${c}" aria-label="Send ${c}">${c}</button>`).join('')}</div>` : ''}<div class="hl"><div class="prog" id="prog" aria-label="Results"></div><span id="pl"></span></div><div class="hc" id="act"></div><div class="hr" id="hr"></div></footer>
    <aside class="side"><h3>Scoreboard</h3><div class="rl">${esc(rulesSummary(room.rules))}</div><div class="sb" id="sb"></div></aside>
  </div>`;
  view = {el, msgFor: null, msg: '', ctx, turnSeat: room.turn_seat, sheet: null, anim: false, beepAt: null};
  clearInterval(ticker); ticker = setInterval(tick, 200);
  spin = [[0, 0], [0, 0]];
  const sndSync = () => { const on = $('#snd')?.getAttribute('aria-pressed') !== 'false'; const s = $('#gsnd .sw', el); if (s) s.style.display = on ? '' : 'none'; };
  sndSync();
  el.onclick = e => {
    const b = e.target.closest('button'); if (!b) return;
    if (b.id === 'roll' || (b.id === 'hit' && view.ctx.myTurn)) view.ctx.onRoll();
    if (b.id === 'skip') view.ctx.onSkip();
    if (b.dataset.cheer) { view.ctx.onCheer(b.dataset.cheer); b.classList.remove('pop'); void b.offsetWidth; b.classList.add('pop'); }
    if (b.id === 'gsnd') { $('#snd')?.click(); sndSync(); }
    if (b.id === 'gsc' || b.id === 'gsc2') { view.sheet = GN.sheet(`<h2>Scores</h2><p class="lead">${esc(rulesSummary(view.ctx.room.rules))}</p><div class="sb" id="ssb">${scoreboard(view.ctx)}</div>`); }
  };
  update(ctx);
  const anyPlayed = ctx.players.some(p => results(p).length) || (room.state && room.state.chain);
  const cur = ctx.players.find(p => p.seat === room.turn_seat);
  if (!anyPlayed && cur) setTimeout(() => banner("Let's roll!", cur.user_id === ctx.me ? 'You go first' : esc(cur.name) + ' goes first', cur.user_id === ctx.me), 150);
}

function update(ctx) {
  if (!view) return;
  view.ctx = ctx;
  const {room, players} = ctx, cur = players.find(p => p.seat === room.turn_seat), el = view.el;
  if (!cur) return;
  const mine = cur.user_id === ctx.me, rs = results(cur), target = room.rules.results;
  const chain = room.state && room.state.chain;
  if (view.turnSeat !== room.turn_seat) { view.turnSeat = room.turn_seat; banner(mine ? 'Your turn!' : esc(cur.name) + "'s turn", `${target} result${target === 1 ? '' : 's'} to roll`, mine); }
  $('#strip', el).innerHTML = strip(ctx);
  $('#strip .sp.on', el)?.scrollIntoView({block: 'nearest', inline: 'center', behavior: 'smooth'});
  $('#who', el).className = 'turn' + (mine ? ' mine' : '');
  $('#who', el).innerHTML = mine ? 'Your turn' : `${GN.av(cur.seat, cur.name, cur.user_id)}<span>${esc(cur.name)} is rolling</span>`;
  $('#prog', el).innerHTML = Array.from({length: target}, (_, k) => { const r = rs[k]; return `<i class="${r ? (r.cancelled ? 'x' : 'd') : (k === rs.length ? 'c' : '')}"></i>`; }).join('');
  $('#pl', el).textContent = `Result ${Math.min(rs.length + 1, target)} of ${target}`;
  const last = ctx.last && ctx.last.round === room.round ? ctx.last : null;
  if (chain && chain.length) $('#chain', el).innerHTML = chainHtml(chain);
  else if (last && last.data.outcome !== 'again') $('#chain', el).innerHTML = (last.seat !== cur.seat ? `<span class="op">${esc(last.data.name || '')}</span>` : '') + chainHtml(last.data.chain, last.data.value);
  else $('#chain', el).innerHTML = '';
  let msg = view.msgFor === (last && last.id) && last && last.seat === cur.seat ? view.msg : '';
  if (!msg) msg = mine ? (chain && chain.length ? `<span class="warn">${room.rules.dice === 2 ? 'Double six' : 'Six'}! Roll again</span>` : 'Tap the dice or press Roll') : '';
  $('#msg', el).innerHTML = msg;
  $('#hit', el).setAttribute('aria-disabled', !mine);
  $('#tbl', el).classList.toggle('myturn', mine);
  $('#act', el).innerHTML = mine
    ? `<div class="rring" id="rring"><button class="rollb" id="roll" type="button"${ctx.rolling ? ' disabled' : ''}><span>Roll</span></button></div>`
    : `<div class="wait">${GN.av(cur.seat, cur.name, cur.user_id)}<span>${esc(cur.name)}'s turn</span><span class="dots"><i></i><i></i><i></i></span></div>`;
  $('#hr', el).innerHTML = (ctx.isHost && !mine && !ctx.room.match_id ? `<button class="gb wide" id="skip" type="button">Skip</button>` : '') + `<button class="gb wide sco" id="gsc2" type="button">${SVG.trophy}<span>Scores</span></button>`;
  $('#sb', el).innerHTML = scoreboard(ctx);
  const ss = document.getElementById('ssb'); if (ss) ss.innerHTML = scoreboard(ctx);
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

function startTumble() {
  if (!view) return;
  view.el.querySelectorAll('.cube').forEach(c => c.classList.add('tumble'));
  const r = $('#roll', view.el); if (r) r.disabled = true;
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
      $('#msg', el).innerHTML = view.msg;
      $('#chain', el).innerHTML = chainHtml(d.chain, d.outcome === 'again' ? null : d.value);
      const t = $('#tbl', el);
      if (d.outcome === 'cancel') { GN.beep('bust'); GN.buzz([80, 60, 80]); t.classList.add('shake'); fx('Cancelled', 'stamp', 1500); }
      else if (d.outcome === 'again') {
        GN.beep('six'); GN.buzz(60); t.classList.add('flash'); d.dice.forEach((_, i) => $('#w' + i, el)?.classList.add('six'));
        fx(`${n === 2 ? 'Double six!' : 'Six!'}<small>${d.chain.length === 1 ? 'Roll again' : 'Chain ×' + d.chain.length + ' · careful!'}</small>`, 'big6', 1400);
      } else { GN.beep(d.chain.length > 1 ? 'six' : 'ok'); fx('+' + d.value, d.chain.length > 1 ? 'plus gold' : 'plus', 1300); }
      setTimeout(() => { t.classList.remove('shake', 'flash'); if (view) view.anim = false; res(); }, d.outcome === 'again' ? 700 : 1000);
    }, fast() ? 200 : 1080);
  });
}

function unmount() { view = null; clearInterval(ticker); ticker = null; document.body.classList.remove('ingame'); }


// Detailed scorecard for a saved game (a row of public.game_results).
function scorecard(g) {
  const ps = g.players, n = Math.max(g.rules.results || 0, ...ps.map(p => (p.results || []).length));
  const cell = r => !r ? '<td class="na">–</td>' : `<td class="${r.cancelled ? 'zero' : r.rolls.length > 1 ? 'big6' : ''}" title="${esc(r.rolls.map(x => x.join('+')).join(' then '))}">${r.cancelled ? '0' : r.value}</td>`;
  const matrix = `<div class="scroll"><table class="matrix"><thead><tr><th>Result</th>${ps.map(p => `<th>${GN.av(p.seat, p.name, p.user_id)}<span>${esc(p.name)}</span></th>`).join('')}</tr></thead>
    <tbody>${Array.from({length: n}, (_, k) => `<tr><th>${k + 1}</th>${ps.map(p => cell((p.results || [])[k])).join('')}</tr>`).join('')}</tbody>
    <tfoot><tr><th>Total</th>${ps.map(p => `<td>${p.score}</td>`).join('')}</tr><tr><th>Place</th>${ps.map(p => `<td>${GN.ordinal(p.rank)}</td>`).join('')}</tr></tfoot></table></div>`;
  const stats = p => {
    const rs = p.results || [], ok = rs.filter(r => !r.cancelled), rolls = rs.flatMap(r => r.rolls);
    const best = ok.length ? Math.max(...ok.map(r => r.value)) : 0;
    return [['Best result', best], ['Average', rs.length ? (p.score / rs.length).toFixed(1) : '0'], ['Chains', rs.filter(r => r.rolls.length > 1).length],
      [g.rules.dice === 1 ? 'Sixes' : 'Double sixes', rolls.filter(isSix).length], ['Cancelled', rs.filter(r => r.cancelled).length], ['Rolls', rolls.length]];
  };
  const detail = ps.map(p => `<section class="pcard${p.rank === 1 ? ' win' : ''}"><div class="ph" data-prof="${esc(p.user_id)}">${GN.av(p.seat, p.name, p.user_id)}<div class="grow"><b>${esc(p.name)}</b><div class="small muted">${GN.ordinal(p.rank)} place</div></div><span class="tot">${p.score}</span></div>
    <div class="stats">${stats(p).map(([k, v]) => `<div><b>${v}</b><span>${k}</span></div>`).join('')}</div>
    <ol class="rlist">${(p.results || []).map((r, k) => `<li class="${r.cancelled ? 'cx' : ''}"><span class="rn">${k + 1}</span><span class="rr">${r.rolls.map(x => `<i class="${isSix(x) ? 's6' : ''}">${x.join('+')}</i>`).join('<em>→</em>')}</span><b>${r.cancelled ? '0' : r.value}</b>${r.cancelled ? '<small>Cancelled: three ' + pairs(g.rules.dice) + '</small>' : r.rolls.length > 1 ? '<small>Chain of ' + r.rolls.length + ' rolls</small>' : ''}</li>`).join('') || '<li class="na">No results rolled</li>'}</ol></section>`).join('');
  return `<section class="card"><h3>Result by result</h3>${matrix}<p class="small muted" style="margin:10px 0 0">Gold cells are double six chains. Struck cells were cancelled. Hover or long-press a cell to see its rolls.</p></section>
    <h3 class="sech">Every roll</h3><div class="pcards">${detail}</div>`;
}


const art = `<svg viewBox="0 0 150 110" aria-hidden="true"><ellipse cx="75" cy="98" rx="60" ry="8" fill="rgba(0,0,0,.3)"/>
<g transform="rotate(-10 45 58)"><rect x="12" y="25" width="64" height="64" rx="14" fill="#fffaf0"/><g fill="#1d1416"><circle cx="28" cy="41" r="6"/><circle cx="60" cy="41" r="6"/><circle cx="28" cy="57" r="6"/><circle cx="60" cy="57" r="6"/><circle cx="28" cy="73" r="6"/><circle cx="60" cy="73" r="6"/></g></g>
<g transform="rotate(12 105 52)"><rect x="74" y="20" width="64" height="64" rx="14" fill="#ffc94d"/><g fill="#2a1418"><circle cx="90" cy="36" r="6"/><circle cx="122" cy="36" r="6"/><circle cx="90" cy="52" r="6"/><circle cx="122" cy="52" r="6"/><circle cx="90" cy="68" r="6"/><circle cx="122" cy="68" r="6"/></g></g></svg>`;

GAMES.double_six = {
  id: 'double_six', title: 'Double six dice',
  blurb: 'Roll 1 or 2 dice. A double six rolls again and adds up, but three in a row scores zero.',
  art, defaults: {dice: 2, results: 5, timer: 15},
  rulesSummary, rulesHtml, rulesEditor, bindRulesEditor, resultChips, scorecard,
  mount, update, animate, startTumble, stopTumble, unmount,
  canAct: ctx => ctx.myTurn, keyAction: ctx => ctx.onRoll()
};
}
