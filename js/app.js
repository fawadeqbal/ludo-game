// Game Night: sign in, games hub, rooms, lobby and live play on Supabase.
{
const cfg = window.GAME_NIGHT_CONFIG || {};
const $ = (s, r = document) => r.querySelector(s);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const COLORS = ['#2ec4b6','#ffc94d','#ff8fa3','#8ecae6','#b9e769','#f4a261','#cdb4db','#ffd6a5','#a0e7e5','#ffadad','#caffbf','#bdb2ff'];
const app = $('#app');
const GAMES = window.GAMES || {};
let sb = null, user = null, sound = true, ac = null, R = null;

try {
  if (cfg.supabaseUrl && cfg.supabaseKey && window.supabase)
    sb = window.supabase.createClient(cfg.supabaseUrl, cfg.supabaseKey, {auth: {persistSession: true, autoRefreshToken: true, detectSessionInUrl: true}});
} catch (e) { console.error(e); }

/* ---------- small helpers ---------- */
const av = (i, n) => `<span class="av" style="background:${COLORS[(i || 0) % COLORS.length]}">${esc(((n || '?').trim()[0] || '?').toUpperCase())}</span>`;
const nameOf = u => (u?.user_metadata?.name || '').trim() || (u?.email || 'Player').split('@')[0];
const base = () => location.origin + location.pathname;
const inviteLink = code => base() + '#/join/' + code;
const backLink = (href = '#/', label = 'Home') => `<a class="back" href="${href}"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round"><path d="M15 5l-7 7 7 7"/></svg>${label}</a>`;
const crown = `<svg class="crown" viewBox="0 0 84 60" aria-hidden="true"><path d="M8 50 4 14l20 16L42 4l18 26 20-16-4 36z" fill="#ffc94d" stroke="#b8862a" stroke-width="3" stroke-linejoin="round"/><rect x="8" y="48" width="68" height="9" rx="3" fill="#e0a92c"/><circle cx="42" cy="34" r="6" fill="#c42a40"/><circle cx="22" cy="40" r="4" fill="#2ec4b6"/><circle cx="62" cy="40" r="4" fill="#2ec4b6"/></svg>`;
const waIcon = `<svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M12 2a10 10 0 0 0-8.6 15.1L2 22l5-1.3A10 10 0 1 0 12 2zm0 18.2a8.2 8.2 0 0 1-4.2-1.2l-.3-.2-3 .8.8-2.9-.2-.3A8.2 8.2 0 1 1 12 20.2zm4.5-6.1c-.2-.1-1.5-.7-1.7-.8s-.4-.1-.6.1-.7.8-.8 1-.3.2-.5.1a6.7 6.7 0 0 1-3.3-2.9c-.2-.4.2-.4.7-1.3.1-.2 0-.3 0-.4l-.8-1.8c-.2-.5-.4-.4-.6-.4h-.5a1 1 0 0 0-.7.3 3 3 0 0 0-.9 2.2 5.2 5.2 0 0 0 1.1 2.7 11.8 11.8 0 0 0 4.5 4c1.7.7 2.3.8 3.2.6a2.7 2.7 0 0 0 1.8-1.2 2.2 2.2 0 0 0 .2-1.3c-.1-.1-.3-.2-.5-.3z"/></svg>`;

function toast(t) { const el = $('#toast'); el.textContent = t; el.classList.add('on'); clearTimeout(toast.h); toast.h = setTimeout(() => el.classList.remove('on'), 2200); }
function buzz(p) { try { navigator.vibrate && navigator.vibrate(p); } catch (e) {} }
function beep(kind) {
  if (!sound) return;
  try {
    ac = ac || new AudioContext(); if (ac.state === 'suspended') ac.resume();
    const t = ac.currentTime;
    if (kind === 'roll') { for (let i = 0; i < 7; i++) { const o = ac.createOscillator(), g = ac.createGain(); o.type = 'square'; o.frequency.value = 180 + Math.random() * 260; g.gain.setValueAtTime(.05, t + i * .09); g.gain.exponentialRampToValueAtTime(.001, t + i * .09 + .05); o.connect(g).connect(ac.destination); o.start(t + i * .09); o.stop(t + i * .09 + .06); } return; }
    const notes = {six: [523, 659, 784, 1047], bust: [392, 330, 262, 196], ok: [523, 784], win: [523, 659, 784, 1047, 1319], turn: [659, 880], join: [784, 988]}[kind] || [600];
    notes.forEach((f, i) => { const o = ac.createOscillator(), g = ac.createGain(); o.type = kind === 'bust' ? 'sawtooth' : 'triangle'; o.frequency.value = f; g.gain.setValueAtTime(.08, t + i * .1); g.gain.exponentialRampToValueAtTime(.001, t + i * .1 + .25); o.connect(g).connect(ac.destination); o.start(t + i * .1); o.stop(t + i * .1 + .3); });
  } catch (e) {}
}
function confetti() {
  if (matchMedia('(prefers-reduced-motion: reduce)').matches) return;
  for (let i = 0; i < 80; i++) { const c = document.createElement('i'); c.className = 'cf'; c.style.left = Math.random() * 100 + 'vw'; c.style.background = COLORS[i % COLORS.length]; c.style.animationDuration = (1.8 + Math.random() * 1.6) + 's'; c.style.animationDelay = Math.random() * .6 + 's'; document.body.appendChild(c); setTimeout(() => c.remove(), 4300); }
}
function errMsg(e) {
  const m = (e && (e.message || e.error_description || e.msg)) || String(e || 'Something went wrong');
  if (/Invalid login credentials/i.test(m)) return 'Wrong email or password.';
  if (/Email not confirmed/i.test(m)) return 'Please confirm your email first. Check your inbox for the link.';
  if (/already registered/i.test(m)) return 'That email already has an account. Sign in instead.';
  if (/rate limit|too many/i.test(m)) return 'Too many tries. Please wait a minute and try again.';
  if (/Failed to fetch|NetworkError|Load failed/i.test(m)) return 'Could not reach the server. Check your internet connection.';
  return m;
}
function busy(btn, on, label) { if (!btn) return; if (on) { btn.dataset.l = btn.textContent; btn.textContent = label || 'Please wait…'; btn.disabled = true; } else { btn.textContent = btn.dataset.l || btn.textContent; btn.disabled = false; } }
// Two taps to confirm, so nothing important happens by accident.
function confirmTap(btn, label, fn) {
  if (btn.dataset.arm) { delete btn.dataset.arm; btn.classList.remove('arm'); clearTimeout(btn.t); fn(); return; }
  btn.dataset.arm = 1; btn.dataset.orig = btn.textContent; btn.textContent = label; btn.classList.add('arm');
  btn.t = setTimeout(() => { delete btn.dataset.arm; btn.classList.remove('arm'); btn.textContent = btn.dataset.orig; }, 3000);
}
async function copy(text) {
  try { await navigator.clipboard.writeText(text); toast('Link copied'); }
  catch (e) { const i = $('#inv'); if (i) { i.select(); try { document.execCommand('copy'); toast('Link copied'); } catch (_) { toast('Select the link and copy it'); } } }
}
const ordinal = n => { n = +n; const s = ['th', 'st', 'nd', 'rd'], v = n % 100; return n + (s[(v - 20) % 10] || s[v] || s[0]); };
const fmtDate = ts => { try { return new Date(ts).toLocaleString(undefined, {weekday: 'short', day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit'}); } catch (e) { return ''; } };
window.GN = {av, esc, toast, beep, buzz, confetti, ordinal};

/* ---------- routing ---------- */
const parse = () => { const [a, b] = location.hash.replace(/^#\/?/, '').split('/'); return {a: a || '', b: b ? decodeURIComponent(b) : ''}; };
function go(h) { if (location.hash === h) route(); else location.hash = h; }
function saveNext(h) { try { localStorage.setItem('gn_next', h); } catch (e) {} }
function takeNext() { try { const n = localStorage.getItem('gn_next'); localStorage.removeItem('gn_next'); return n && n.startsWith('#/') ? n : null; } catch (e) { return null; } }

function route() {
  const {a, b} = parse();
  if (!(a === 'room' && R && R.code === b.toUpperCase())) leaveRoomView();
  if (!sb) return renderNoBackend();
  if (a === 'reset') return user ? renderReset() : go('#/login');
  if (!user) { if (a !== 'login') { if (a) saveNext(location.hash); return go('#/login'); } return renderAuth('in'); }
  if (a === 'login') return go(takeNext() || '#/');
  if (a === 'new') return renderNew(b);
  if (a === 'join') return renderJoin(b.toUpperCase());
  if (a === 'room') return renderRoom(b.toUpperCase());
  if (a === 'history') return renderHistory();
  if (a === 'leaderboard') return renderLeaderboard();
  if (a === 'play') return renderPlay();
  if (a === 'rooms') return renderRooms();
  if (a === 'profile') return renderProfile();
  if (a === 'game') return renderScorecard(b);
  return renderHome();
}

function updateMe() {
  const me = $('#me');
  $('#lb').hidden = !user;
  if (user) { me.hidden = false; me.innerHTML = `${av(0, nameOf(user))}<span>${esc(nameOf(user))}</span>`; me.title = 'Your profile'; me.href = '#/profile'; }
  else me.hidden = true;
}

/* ---------- no backend yet ---------- */
function renderNoBackend() {
  app.innerHTML = `<div class="center"><div class="card mid"><h2>Almost ready</h2>
  <p class="lead">Online rooms need a Supabase project, and this site isn't connected to one yet.</p>
  <ul class="rules"><li><em>1</em><span>Create a Supabase project and run <b>supabase/migrations/0001_game_rooms.sql</b> in its SQL editor.</span></li>
  <li><em>2</em><span>Paste the project URL and publishable key into <b>js/config.js</b>.</span></li>
  <li><em>3</em><span>In Supabase Auth settings, set the Site URL to this page's address.</span></li></ul>
  <div class="actions"><a class="btn gold" style="display:grid;place-items:center;text-decoration:none;border-radius:14px" href="local.html">Play offline on one device</a></div></div></div>`;
}

/* ---------- sign in ---------- */
function renderAuth(mode = 'in', note = '', isErr = false) {
  const tabs = mode === 'forgot' ? '' : `<div class="tabs" role="tablist"><button type="button" role="tab" data-m="in" aria-selected="${mode === 'in'}">Sign in</button><button type="button" role="tab" data-m="up" aria-selected="${mode === 'up'}">Create account</button></div>`;
  const remembered = (() => { try { return localStorage.getItem('gn_email') || ''; } catch (e) { return ''; } })();
  const fields = mode === 'up'
    ? `<label class="f">Your name<input class="in" id="an" maxlength="24" autocomplete="nickname" required placeholder="What friends call you"></label>
       <label class="f">Email<input class="in" id="ae" type="email" autocomplete="email" required value="${esc(remembered)}"></label>
       <label class="f">Password<input class="in" id="ap" type="password" minlength="6" autocomplete="new-password" required placeholder="At least 6 characters"></label>`
    : mode === 'forgot'
    ? `<label class="f">Email<input class="in" id="ae" type="email" autocomplete="email" required value="${esc(remembered)}"></label>`
    : `<label class="f">Email<input class="in" id="ae" type="email" autocomplete="email" required value="${esc(remembered)}"></label>
       <label class="f">Password<input class="in" id="ap" type="password" autocomplete="current-password" required></label>`;
  const next = (() => { try { return localStorage.getItem('gn_next') || ''; } catch (e) { return ''; } })();
  app.innerHTML = `<div class="center authw"><div class="titlescr"><h1 class="logo sm"><span>Game</span><span>Night</span></h1><div class="dice2 sm" aria-hidden="true">${cubeHtml('ac0', 'l')}${cubeHtml('ac1', 'r')}</div><p>Dice games with friends, live on every phone.</p></div><form class="card narrow" id="af" novalidate>
    <h2>${mode === 'forgot' ? 'Reset password' : mode === 'up' ? 'Join Game Night' : 'Welcome back'}</h2>
    <p class="lead">${mode === 'forgot' ? "We'll email you a link to choose a new password." : next.startsWith('#/join/') ? 'Sign in or create an account to join your friend\'s room.' : 'Sign in to create rooms and play dice with friends online.'}</p>
    ${tabs}${note ? `<div class="${isErr ? 'err' : 'ok'}">${esc(note)}</div>` : ''}<div id="ax"></div>${fields}
    <button class="btn gold" id="ab" type="submit">${mode === 'forgot' ? 'Send reset link' : mode === 'up' ? 'Create account' : 'Sign in'}</button>
    <div style="display:flex;justify-content:space-between;flex-wrap:wrap;gap:4px;margin-top:8px">${mode === 'in' ? '<button class="link" type="button" data-m="forgot">Forgot password?</button>' : mode === 'forgot' ? '<button class="link" type="button" data-m="in">Back to sign in</button>' : '<span></span>'}<a class="link" href="local.html">Play offline</a></div>
  </form></div>`;
  const f = $('#af');
  f.onclick = e => { const m = e.target.closest('[data-m]'); if (m) renderAuth(m.dataset.m); };
  (mode === 'up' ? $('#an') : $('#ae').value && $('#ap') ? $('#ap') : $('#ae')).focus();
  f.onsubmit = async e => {
    e.preventDefault();
    const email = $('#ae').value.trim(), pass = $('#ap')?.value || '', name = $('#an')?.value.trim() || '';
    const showErr = m => { $('#ax').innerHTML = `<div class="err">${esc(m)}</div>`; };
    if (!/^\S+@\S+\.\S+$/.test(email)) return showErr('Enter a valid email address.');
    if (mode === 'up' && !name) return showErr('Enter your name.');
    if (mode !== 'forgot' && pass.length < 6) return showErr('The password needs at least 6 characters.');
    try { localStorage.setItem('gn_email', email); } catch (_) {}
    const btn = $('#ab'); busy(btn, true);
    try {
      if (mode === 'in') {
        const {data, error} = await sb.auth.signInWithPassword({email, password: pass});
        if (error) throw error;
        user = data.user; updateMe(); go(takeNext() || '#/');
      } else if (mode === 'up') {
        const {data, error} = await sb.auth.signUp({email, password: pass, options: {data: {name}, emailRedirectTo: base()}});
        if (error) throw error;
        if (data.user && Array.isArray(data.user.identities) && data.user.identities.length === 0) throw new Error('That email already has an account. Sign in instead.');
        if (data.session) { user = data.session.user; updateMe(); go(takeNext() || '#/'); }
        else renderAuth('in', `Account created! We sent a confirmation link to ${email}. Open it, then sign in here.`);
      } else {
        const {error} = await sb.auth.resetPasswordForEmail(email, {redirectTo: base()});
        if (error) throw error;
        renderAuth('in', `If ${email} has an account, a reset link is on its way.`);
      }
    } catch (err) { busy(btn, false); showErr(errMsg(err)); }
  };
}

function renderReset() {
  app.innerHTML = `<div class="center"><form class="card narrow" id="rf"><h2>New password</h2><p class="lead">Choose a new password for ${esc(user.email)}.</p><div id="rx"></div>
  <label class="f">New password<input class="in" id="rp" type="password" minlength="6" autocomplete="new-password" required></label>
  <button class="btn gold" id="rb">Save password</button></form></div>`;
  $('#rp').focus();
  $('#rf').onsubmit = async e => {
    e.preventDefault(); const p = $('#rp').value;
    if (p.length < 6) { $('#rx').innerHTML = '<div class="err">The password needs at least 6 characters.</div>'; return; }
    busy($('#rb'), true);
    const {error} = await sb.auth.updateUser({password: p});
    if (error) { busy($('#rb'), false); $('#rx').innerHTML = `<div class="err">${esc(errMsg(error))}</div>`; return; }
    toast('Password saved'); go('#/');
  };
}

/* ---------- home ---------- */
const statusLabel = s => ({lobby: 'Waiting', playing: 'Playing', finished: 'Finished'}[s] || s);

/* ---------- home: the game's main menu ---------- */
const PIPS = {1:[4],2:[0,8],3:[0,4,8],4:[0,2,6,8],5:[0,2,4,6,8],6:[0,2,3,5,6,8]};
const cubeHtml = (id, cls = '') => `<div class="dwrap ${cls}"><div class="cube idle" id="${id}">${[1,2,3,4,5,6].map(f => `<div class="face f${f}">${Array.from({length: 9}, (_, k) => PIPS[f].includes(k) ? '<b></b>' : '<span></span>').join('')}</div>`).join('')}</div></div>`;
const ICONS = {
  play: '<svg viewBox="0 0 24 24" fill="currentColor"><path d="M8 5.5v13a1 1 0 0 0 1.5.9l10.4-6.5a1 1 0 0 0 0-1.8L9.5 4.6A1 1 0 0 0 8 5.5z"/></svg>',
  join: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><path d="M15 3h4a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2h-4"/><path d="M10 17l5-5-5-5M15 12H3"/></svg>',
  table: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><circle cx="9" cy="8" r="3.2"/><circle cx="17" cy="9" r="2.4"/><path d="M3 20c.6-3.4 3-5.4 6-5.4s5.4 2 6 5.4M15.5 14.4c2.6-.3 4.7 1.4 5.5 4.6"/></svg>',
  trophy: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M8 21h8M12 17v4M7 4h10v5a5 5 0 0 1-10 0z"/><path d="M17 5h3v2a3 3 0 0 1-3 3M7 5H4v2a3 3 0 0 0 3 3"/></svg>',
  games: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M5 4h11l3 3v13H5z"/><path d="M9 10h7M9 14h7M9 18h4"/></svg>',
  rooms: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M4 21V5a2 2 0 0 1 2-2h8l6 3v15"/><path d="M2 21h20M14 12v.01"/></svg>',
  help: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="9"/><path d="M9.5 9.5a2.5 2.5 0 1 1 3.5 2.3c-.6.3-1 .9-1 1.6v.6M12 17.5v.01"/></svg>',
  star: '<svg viewBox="0 0 24 24" fill="currentColor"><path d="M12 2.8l2.8 5.8 6.3.9-4.6 4.4 1.1 6.3L12 17.2l-5.6 3 1.1-6.3L2.9 9.5l6.3-.9z"/></svg>'
};
// Simple progression: 20 XP per game played, 30 more for a win.
const levelOf = (games, wins) => { const xp = games * 20 + wins * 30; return {xp, level: 1 + Math.floor(xp / 100), into: xp % 100}; };

async function myStats() {
  const {data} = await sb.from('game_results').select('players,finished_at').order('finished_at', {ascending: false}).limit(500);
  const mine = (data || []).map(g => g.players.find(p => p.user_id === user.id)).filter(Boolean);
  return {games: mine.length, wins: mine.filter(p => p.rank === 1).length, best: mine.length ? Math.max(...mine.map(p => p.score)) : 0};
}

function renderHome() {
  const nm = nameOf(user);
  app.innerHTML = `<div class="menu">
    <a class="pbar" href="#/profile" aria-label="Your profile">${av(0, nm)}<span class="pinfo"><b>${esc(nm)}</b><span class="lvl" id="lvl">Level 1</span><span class="xp"><i id="xpb" style="width:0%"></i></span></span><span class="trophies" title="Wins">${ICONS.trophy}<b id="wins">0</b></span></a>
    <div class="scene" id="scene" role="img" aria-label="Two dice">
      <h1 class="logo"><span>Game</span><span>Night</span></h1>
      <button class="dice2" id="dice2" type="button" aria-label="Roll the dice for fun">${cubeHtml('hc0', 'l')}${cubeHtml('hc1', 'r')}</button>
    </div>
    <div class="cont" id="cont" hidden></div>
    <nav class="mbtns" aria-label="Main menu">
      <a class="mbtn play" href="#/play">${ICONS.play}<span><b>Play</b><small>Create a room and invite friends</small></span></a>
      <button class="mbtn join" id="joinb" type="button">${ICONS.join}<span><b>Join room</b><small>Enter a code or paste a link</small></span></button>
      <a class="mbtn off" href="local.html">${ICONS.table}<span><b>Play offline</b><small>One phone passed around the table</small></span></a>
    </nav>
    <nav class="tiles" aria-label="More">
      <a href="#/leaderboard">${ICONS.trophy}<span>Leaderboard</span></a>
      <a href="#/history">${ICONS.games}<span>My games</span></a>
      <a href="#/rooms">${ICONS.rooms}<span>Rooms</span></a>
      <button type="button" id="howb">${ICONS.help}<span>How to play</span></button>
    </nav>
  </div>`;
  $('#joinb').onclick = joinSheet;
  $('#howb').onclick = howSheet;
  let rot = [0, 0];
  $('#dice2').onclick = () => {
    beep('roll'); buzz(20);
    [0, 1].forEach(i => { const c = $('#hc' + i); if (!c) return; c.classList.remove('idle'); const v = 1 + Math.floor(Math.random() * 6), o = {1:[0,0],2:[-90,0],3:[0,-90],4:[0,90],5:[90,0],6:[0,180]}[v]; rot[i] += 720; c.style.transform = `rotateX(${o[0] + rot[i]}deg) rotateY(${o[1] + rot[i]}deg)`; c.parentElement.classList.remove('hop'); void c.offsetWidth; c.parentElement.classList.add('hop'); });
  };
  myStats().then(s => {
    if (!$('#lvl')) return;
    const L = levelOf(s.games, s.wins);
    $('#lvl').textContent = `Level ${L.level} · ${s.games} game${s.games === 1 ? '' : 's'}`;
    $('#xpb').style.width = L.into + '%'; $('#wins').textContent = s.wins;
  });
  sb.from('game_rooms').select('code,name,status,game,room_players(count)').in('status', ['lobby', 'playing']).order('updated_at', {ascending: false}).limit(1).then(({data}) => {
    const r = data && data[0], el = $('#cont'); if (!r || !el) return;
    el.hidden = false;
    el.innerHTML = `<a class="contc" href="#/room/${esc(r.code)}"><span class="pulse"></span><span><small>${r.status === 'playing' ? 'Game in progress' : 'Waiting in the lobby'}</small><b>${esc(r.name)}</b></span><span class="go">Continue</span></a>`;
  });
}

function sheet(html) {
  const d = document.createElement('div');
  d.className = 'overlay';
  d.innerHTML = `<div class="sheetm" role="dialog" aria-modal="true"><button class="x" type="button" aria-label="Close">×</button>${html}</div>`;
  document.body.appendChild(d);
  const close = () => { d.remove(); document.removeEventListener('keydown', esc_); };
  const esc_ = e => { if (e.key === 'Escape') close(); };
  d.onclick = e => { if (e.target === d || e.target.closest('.x')) close(); };
  document.addEventListener('keydown', esc_);
  window.addEventListener('hashchange', close, {once: true});
  return {el: d, close};
}

function joinSheet() {
  const s = sheet(`<h2>Join a room</h2><p class="lead">Type the 6-letter room code, or paste the invite link a friend sent you.</p>
    <form id="jf"><input class="in codein" id="jc" maxlength="80" placeholder="ABC123" autocomplete="off" autocapitalize="characters" spellcheck="false" aria-label="Room code or invite link">
    <div id="jx"></div><button class="btn gold" type="submit">Join</button></form>`);
  const inp = $('#jc', s.el); inp.focus();
  const codeOf = v => { const m = v.match(/#\/join\/([A-Za-z0-9]{6})/); return (m ? m[1] : v).toUpperCase().replace(/[^A-Z0-9]/g, ''); };
  inp.oninput = () => { if (!/#\/join\//.test(inp.value)) inp.value = inp.value.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 6); };
  $('#jf', s.el).onsubmit = e => {
    e.preventDefault(); const c = codeOf(inp.value);
    if (c.length !== 6) { $('#jx', s.el).innerHTML = '<div class="err">Room codes have 6 letters and numbers.</div>'; return; }
    s.close(); go('#/join/' + c);
  };
}

function howSheet() {
  const g = GAMES.double_six;
  sheet(`<h2>How to play</h2>
    <ol class="steps"><li><b>Play</b><span>Pick a game and set the rules: 1 or 2 dice, and how many results each player rolls.</span></li>
    <li><b>Invite</b><span>Send the room link or code to friends. They sign in and join the lobby.</span></li>
    <li><b>Roll</b><span>Players take turns. Everyone sees every roll live, on their own phone.</span></li>
    <li><b>Win</b><span>Highest total wins. Every game is saved to My games and the leaderboard.</span></li></ol>
    <h3 style="margin-top:18px">Double six dice</h3>${g.rulesHtml({dice: 2})}`);
}

function renderPlay() {
  app.innerHTML = `${backLink()}<h1 class="sech" style="margin:0 0 16px;font-size:clamp(34px,5vw,48px)">Choose a game</h1>
    <div class="games big">${Object.values(GAMES).map(g => `<a class="game" href="#/new/${g.id}"><div class="art">${g.art}</div><div class="body"><h3>${esc(g.title)}</h3><p>${esc(g.blurb)}</p><span class="btn gold" style="display:grid;place-items:center;border-radius:14px;font-size:18px;min-height:48px;margin-top:4px">Create room</span></div></a>`).join('')}
      <div class="game soon"><b>More games coming soon</b><span class="small">New games will appear here, with the same rooms, invite links and leaderboard.</span></div></div>`;
}

function renderRooms() {
  app.innerHTML = `${backLink()}<div style="display:flex;align-items:center;gap:12px;flex-wrap:wrap;margin-bottom:16px"><h1 class="sech" style="margin:0;font-size:clamp(34px,5vw,48px);flex:1">Rooms</h1><button class="tbtn" id="joinb" type="button" style="padding:8px 16px">Join with code</button><a class="tbtn" href="#/play" style="background:var(--gold);color:var(--gold-ink);padding:8px 16px">New room</a></div>
    <section class="card"><div class="rooms" id="rl"><div class="empty">Loading your rooms…</div></div></section>`;
  $('#joinb').onclick = joinSheet;
  loadRooms();
}

async function renderProfile() {
  const nm = nameOf(user);
  app.innerHTML = `${backLink()}<div class="center" style="min-height:auto"><section class="card mid" style="text-align:center">
    <div class="bigav">${av(0, nm)}</div><h2 id="pnm">${esc(nm)}</h2><p class="muted" style="margin:0 0 14px">${esc(user.email)}</p>
    <div class="kpis" id="pk" style="text-align:left"></div>
    <div class="lvlbar"><span id="plv">Level 1</span><span class="xp"><i id="pxb" style="width:0%"></i></span><small id="pnext" class="muted"></small></div>
    <form id="nf" style="display:flex;gap:8px;flex-wrap:wrap;margin-top:18px;text-align:left"><label class="f" style="flex:1 1 220px;margin:0">Your name<input class="in" id="nn" maxlength="24" value="${esc(nm)}"></label><button class="sec" type="submit" style="align-self:end;background:var(--accent);color:var(--accent-ink)">Save name</button></form>
    <div class="actions"><button class="sec" id="sndp" type="button">${sound ? 'Sound is on' : 'Sound is off'}</button><button class="danger" id="out" type="button">Sign out</button></div>
  </section></div>`;
  $('#nf').onsubmit = async e => {
    e.preventDefault(); const n = $('#nn').value.trim(); if (!n) return;
    const {data, error} = await sb.auth.updateUser({data: {name: n}});
    if (error) return toast(errMsg(error));
    user = data.user; updateMe(); $('#pnm').textContent = nameOf(user); toast('Name saved. New rooms will use it.');
  };
  $('#sndp').onclick = e => { $('#snd').click(); e.currentTarget.textContent = sound ? 'Sound is on' : 'Sound is off'; };
  $('#out').onclick = async () => { await sb.auth.signOut(); user = null; updateMe(); go('#/login'); };
  const s = await myStats(); if (!$('#pk')) return;
  const L = levelOf(s.games, s.wins);
  $('#pk').innerHTML = [['Games', s.games], ['Wins', s.wins, 1], ['Win rate', (s.games ? Math.round(s.wins / s.games * 100) : 0) + '%'], ['Best game', s.best]].map(([k, v, hi]) => `<div class="${hi ? 'hi' : ''}"><b>${v}</b><span>${k}</span></div>`).join('');
  $('#plv').textContent = 'Level ' + L.level; $('#pxb').style.width = L.into + '%';
  $('#pnext').textContent = `${100 - L.into} XP to level ${L.level + 1}. A game gives 20 XP, a win 30 more.`;
}

/* ---------- history and scorecards ---------- */
function gameItem(g) {
  const me = g.players.find(p => p.user_id === user.id) || {};
  const title = GAMES[g.game]?.title || g.game;
  const win = (g.winner_names || []).join(' & ');
  return `<a class="gitem" href="#/game/${esc(g.id)}"><span class="place${me.rank === 1 ? ' p1' : ''}">${me.rank ? ordinal(me.rank) : '–'}</span><b>${esc(g.room_name)}</b><small>${esc(fmtDate(g.finished_at))} · ${esc(title)} · ${g.players.length} players · ${me.rank === 1 ? (g.winner_names.length > 1 ? 'You tied for the win' : 'You won') : 'Won by ' + esc(win)}</small><span class="sc">${me.score ?? '–'}<span>points</span></span></a>`;
}

async function loadGames(el, shape, emptyText) {
  if (!el) return [];
  let q = sb.from('game_results').select('*').order('finished_at', {ascending: false});
  q = shape ? shape(q) : q;
  const {data, error} = await q;
  if (!el.isConnected) return [];
  if (error) { el.innerHTML = `<div class="err">${esc(errMsg(error))}</div>`; return []; }
  el.innerHTML = data.length ? data.map(gameItem).join('') : `<div class="empty">${esc(emptyText)}</div>`;
  return data;
}

async function renderHistory() {
  app.innerHTML = `${backLink()}<div class="page"><div style="display:flex;align-items:center;gap:12px;flex-wrap:wrap"><h1 class="sech" style="margin:0;font-size:clamp(34px,5vw,48px);flex:1">Your games</h1><a class="tbtn" href="#/leaderboard" style="background:var(--gold);color:var(--gold-ink);padding:8px 16px">Leaderboard</a></div><div class="kpis" id="kp"></div>
    <section class="card"><div class="filters" role="group" aria-label="Show"><button type="button" data-f="all" aria-pressed="true">All games</button><button type="button" data-f="wins" aria-pressed="false">Wins</button></div><div class="glist" id="gl"><div class="empty">Loading your games…</div></div></section></div>`;
  const data = await loadGames($('#gl'), q => q.limit(200), 'No finished games yet. Create a room, play a game, and it will be saved here.');
  if (parse().a !== 'history') return;
  const mine = data.map(g => g.players.find(p => p.user_id === user.id)).filter(Boolean);
  const wins = mine.filter(p => p.rank === 1).length;
  const best = mine.length ? Math.max(...mine.map(p => p.score)) : 0;
  const avg = mine.length ? Math.round(mine.reduce((a, p) => a + p.score, 0) / mine.length) : 0;
  $('#kp').innerHTML = [['Games played', data.length], ['Wins', wins, 1], ['Best score', best], ['Average score', avg]].map(([k, v, hi]) => `<div class="${hi ? 'hi' : ''}"><b>${v}</b><span>${k}</span></div>`).join('');
  $('.filters').onclick = e => {
    const b = e.target.closest('button'); if (!b) return;
    document.querySelectorAll('[data-f]').forEach(x => x.setAttribute('aria-pressed', x === b));
    const list = b.dataset.f === 'wins' ? data.filter(g => g.players.find(p => p.user_id === user.id)?.rank === 1) : data;
    $('#gl').innerHTML = list.length ? list.map(gameItem).join('') : '<div class="empty">No wins yet. Next game!</div>';
  };
}

async function renderScorecard(id) {
  app.innerHTML = `<div class="loading"><div class="spinner"></div><p>Loading scorecard…</p></div>`;
  const {data: g, error} = await sb.from('game_results').select('*').eq('id', id).maybeSingle();
  if (parse().a !== 'game') return;
  if (error || !g) { app.innerHTML = `${backLink('#/history', 'Your games')}<div class="center"><div class="card narrow"><h2>Scorecard not found</h2><p class="lead">${error ? esc(errMsg(error)) : "This game doesn't exist, or you didn't play in it."}</p></div></div>`; return; }
  const game = GAMES[g.game] || {title: g.game, rulesSummary: () => '', scorecard: () => ''};
  const me = g.players.find(p => p.user_id === user.id);
  const mins = g.started_at ? Math.max(1, Math.round((new Date(g.finished_at) - new Date(g.started_at)) / 60000)) : null;
  const win = g.winner_names || [];
  app.innerHTML = `${backLink('#/history', 'Your games')}<div class="page">
    <section class="card sch"><div><p class="muted" style="margin:0;font-weight:800">Scorecard · Game ${g.round} in this room</p><h2>${esc(g.room_name)}</h2>
      <div class="meta"><span>${esc(game.title)}</span><span>${esc(game.rulesSummary(g.rules))}</span><span>${esc(fmtDate(g.finished_at))}</span>${mins ? `<span>${mins} min</span>` : ''}<span>Room ${esc(g.room_code)}</span></div>
      <p style="margin:14px 0 0;font-size:18px;font-weight:800">${win.length > 1 ? esc(win.join(' and ')) + ' tied' : esc(win[0] || '') + ' won'} with ${g.top_score} points${me ? ` · you came ${ordinal(me.rank)} with ${me.score}` : ''}.</p></div>
      ${me && me.rank === 1 ? crown : ''}</section>
    ${game.scorecard(g)}
  </div>`;
}

const LB = {period: 'all', scope: 'all', sort: 'wins'};
const LB_SORTS = [['wins', 'Wins'], ['rate', 'Win rate'], ['avg', 'Average'], ['best', 'Best game'], ['points', 'Total points']];
const lbVal = (r, k) => k === 'rate' ? (r.games ? r.wins / r.games : 0) : k === 'avg' ? +r.avg_score : k === 'best' ? r.best : k === 'points' ? +r.points : r.wins;
const lbShow = (r, k) => k === 'rate' ? Math.round(lbVal(r, k) * 100) + '%' : k === 'avg' ? (+r.avg_score).toFixed(1) : lbVal(r, k);

async function renderLeaderboard() {
  const gid = 'double_six', g = GAMES[gid];
  app.innerHTML = `${backLink()}<div class="page">
    <div style="display:flex;align-items:end;gap:12px;flex-wrap:wrap"><div style="flex:1"><h1 class="sech" style="margin:0;font-size:clamp(34px,5vw,48px)">Leaderboard</h1><p style="color:#fff;margin:6px 0 0;opacity:.9">${esc(g.title)} · games with 2 or more players</p></div><a class="tbtn" href="#/history" style="padding:8px 16px">Your games</a></div>
    <section class="card lbf">
      <div class="seg" role="group" aria-label="Period">${[['all', 'All time'], ['month', 'Last 30 days'], ['week', 'Last 7 days']].map(([k, l]) => `<button type="button" data-p="${k}" aria-pressed="${LB.period === k}">${l}</button>`).join('')}</div>
      <div class="seg" role="group" aria-label="Players">${[['all', 'Everyone'], ['mine', 'Played with me']].map(([k, l]) => `<button type="button" data-s="${k}" aria-pressed="${LB.scope === k}">${l}</button>`).join('')}</div>
      <div class="chips" role="group" aria-label="Rank by"><span class="small muted" style="align-self:center;font-weight:800">Rank by</span>${LB_SORTS.map(([k, l]) => `<button type="button" data-o="${k}" aria-pressed="${LB.sort === k}">${l}</button>`).join('')}</div>
    </section>
    <div id="lbb"><div class="loading" style="min-height:30vh"><div class="spinner"></div></div></div></div>`;
  $('.lbf').onclick = e => {
    const b = e.target.closest('button'); if (!b) return;
    if (b.dataset.p) LB.period = b.dataset.p; if (b.dataset.s) LB.scope = b.dataset.s; if (b.dataset.o) LB.sort = b.dataset.o;
    renderLeaderboard();
  };
  const since = LB.period === 'all' ? null : new Date(Date.now() - (LB.period === 'week' ? 7 : 30) * 864e5).toISOString();
  const {data, error} = await sb.rpc('leaderboard', {p_game: gid, p_since: since, p_scope: LB.scope});
  const el = $('#lbb'); if (!el || parse().a !== 'leaderboard') return;
  if (error) { el.innerHTML = `<div class="card"><div class="err">${esc(errMsg(error))}</div></div>`; return; }
  if (!data.length) { el.innerHTML = `<div class="card"><div class="empty">No games in this period yet. Finish a game with friends and the leaderboard fills up.</div></div>`; return; }
  const k = LB.sort, label = LB_SORTS.find(x => x[0] === k)[1];
  const rows = [...data].sort((a, b) => lbVal(b, k) - lbVal(a, k) || b.wins - a.wins || b.avg_score - a.avg_score);
  let place = 0, prev = null;
  rows.forEach((r, i) => { const v = lbVal(r, k); if (v !== prev) { place = i + 1; prev = v; } r.place = place; });
  const me = rows.find(r => r.is_me);
  const podium = [rows[1], rows[0], rows[2]].map((r, i) => r ? `<div class="pd pd${[2, 1, 3][i]}${r.is_me ? ' me' : ''}">${av(rows.indexOf(r), r.name)}<b>${esc(r.name)}</b><span class="v">${lbShow(r, k)}</span><span class="l">${esc(label)}</span><div class="blk">${ordinal(r.place)}</div></div>` : '<div></div>').join('');
  el.innerHTML = `${me ? `<div class="kpis" style="margin-bottom:20px"><div class="hi"><b>${ordinal(me.place)}</b><span>Your place of ${rows.length}</span></div><div><b>${me.wins}</b><span>Your wins</span></div><div><b>${me.games ? Math.round(me.wins / me.games * 100) : 0}%</b><span>Your win rate</span></div><div><b>${me.best}</b><span>Your best game</span></div></div>` : ''}
    <section class="podium3">${podium}</section>
    <section class="card"><div class="lhead"><span>#</span><span>Player</span><span>Games</span><span>Wins</span><span>Win %</span><span>Best</span><span>Avg</span><span>Points</span></div>
    <ol class="lrows">${rows.map((r, i) => `<li class="${r.is_me ? 'me' : ''}${r.place <= 3 ? ' t' + r.place : ''}"><span class="rk">${r.place}</span><span class="who2">${av(i, r.name)}<b>${esc(r.name)}</b>${r.is_me ? '<span class="pill lobby">You</span>' : ''}</span>
      ${[['Games', r.games], ['Wins', r.wins], ['Win %', Math.round(r.wins / r.games * 100) + '%'], ['Best', r.best], ['Avg', (+r.avg_score).toFixed(1)], ['Points', r.points]].map(([l, v], j) => `<span class="st${['games', 'wins', 'rate', 'best', 'avg', 'points'][j] === k ? ' on' : ''}" data-l="${l}">${v}</span>`).join('')}</li>`).join('')}</ol></section>`;
}

async function earlierGames(el, room, skipRound) {
  if (!el) return;
  const key = room.id + ':' + room.round + ':' + room.status;
  if (R && R.earlierKey === key && R.earlierHtml != null) { el.innerHTML = R.earlierHtml; return; }
  const {data} = await sb.from('game_results').select('*').eq('room_id', room.id).order('finished_at', {ascending: false}).limit(6);
  const list = (data || []).filter(g => g.round !== skipRound);
  const html = list.length ? `<div class="earlier"><h3>Earlier games in this room</h3><div class="glist">${list.slice(0, 5).map(gameItem).join('')}</div></div>` : '';
  if (R) { R.earlierKey = key; R.earlierHtml = html; }
  if (el.isConnected) el.innerHTML = html;
}

async function loadRooms() {
  const {data, error} = await sb.from('game_rooms').select('id,code,name,game,status,rules,updated_at,host_id,room_players(count)').order('updated_at', {ascending: false}).limit(20);
  const el = $('#rl'); if (!el) return;
  if (error) { el.innerHTML = `<div class="err">${esc(errMsg(error))}</div>`; return; }
  if (!data.length) { el.innerHTML = '<div class="empty">No rooms yet. Create one and invite your friends.</div>'; return; }
  el.innerHTML = data.map(r => { const n = r.room_players?.[0]?.count ?? 0; return `<a class="room" href="#/room/${esc(r.code)}"><b>${esc(r.name)}</b><span class="pill ${esc(r.status)}">${statusLabel(r.status)}</span><small>${esc(GAMES[r.game]?.title || r.game)} · ${n} player${n === 1 ? '' : 's'} · ${esc(r.code)}${r.host_id === user.id ? ' · you host' : ''}</small></a>`; }).join('');
}

/* ---------- create a room ---------- */
function renderNew(gid) {
  const g = GAMES[gid]; if (!g) return go('#/');
  let rules = {...g.defaults};
  app.innerHTML = `${backLink()}<div class="center" style="min-height:auto"><form class="card mid" id="nf">
    <h2>New room</h2><p class="lead">${esc(g.title)}. Set the rules for everyone; you can still change them in the lobby.</p>
    <label class="f">Room name<input class="in" id="rn" maxlength="40" value="${esc(nameOf(user))}'s room"></label>
    <div id="re"></div><details style="margin:4px 0 16px"><summary style="cursor:pointer;font-weight:800;min-height:44px;display:flex;align-items:center">How scoring works</summary><div id="rh">${g.rulesHtml(rules)}</div></details>
    <div id="nx"></div><button class="btn gold" id="cb" type="submit">Create room</button></form></div>`;
  g.bindRulesEditor($('#re'), rules, r => { rules = r; $('#rh').innerHTML = g.rulesHtml(r); });
  $('#nf').onsubmit = async e => {
    e.preventDefault(); const btn = $('#cb'); busy(btn, true, 'Creating…');
    const {data, error} = await sb.rpc('room_create', {p_game: gid, p_name: $('#rn').value, p_rules: rules});
    if (error) { busy(btn, false); $('#nx').innerHTML = `<div class="err">${esc(errMsg(error))}</div>`; return; }
    go('#/room/' + data);
  };
}

/* ---------- join by link or code ---------- */
async function renderJoin(code) {
  app.innerHTML = `<div class="loading"><div class="spinner"></div><p>Finding room ${esc(code)}…</p></div>`;
  const {data, error} = await sb.rpc('room_preview', {p_code: code});
  if (parse().a !== 'join') return;
  if (error) { app.innerHTML = `${backLink()}<div class="center"><div class="card narrow"><h2>Something went wrong</h2><div class="err">${esc(errMsg(error))}</div><button class="btn" onclick="location.reload()">Try again</button></div></div>`; return; }
  if (!data) { app.innerHTML = `${backLink()}<div class="center"><div class="card narrow"><h2>Room not found</h2><p class="lead">There's no room with the code <b>${esc(code)}</b>. It may have been closed, or the code has a typo.</p><a class="btn" style="display:grid;place-items:center;text-decoration:none;border-radius:14px" href="#/">Back home</a></div></div>`; return; }
  if (data.member) { history.replaceState(null, '', '#/room/' + data.code); return route(); }
  const g = GAMES[data.game] || {title: data.game, rulesSummary: () => '', art: ''};
  const open = data.status === 'lobby', full = data.players >= data.max_players;
  app.innerHTML = `${backLink()}<div class="center" style="min-height:auto"><div class="card mid" style="text-align:center">
    <div style="display:grid;place-items:center;margin-bottom:6px" class="game"><div class="art" style="width:100%;border-radius:16px">${g.art}</div></div>
    <p class="muted" style="margin:10px 0 4px;font-weight:800">${esc(data.host || 'A friend')} invited you to</p><h2>${esc(data.name)}</h2>
    <p class="lead" style="margin-top:8px">${esc(g.title)} · ${esc(g.rulesSummary(data.rules))} · ${data.players} of ${data.max_players} players</p>
    <div id="jx"></div>
    ${open && !full ? `<button class="btn gold" id="jb" type="button">Join room</button>` : `<div class="waiting">${full ? 'This room is full.' : 'This game has already started. You can join when the host opens the lobby again.'}</div><div class="actions"><button class="sec" type="button" onclick="location.reload()">Check again</button></div>`}
    <div style="text-align:left;margin-top:18px">${g.rulesHtml ? g.rulesHtml(data.rules) : ''}</div></div></div>`;
  const jb = $('#jb');
  if (jb) jb.onclick = async () => {
    busy(jb, true, 'Joining…');
    const {data: c, error: e2} = await sb.rpc('room_join', {p_code: code});
    if (e2) { busy(jb, false); $('#jx').innerHTML = `<div class="err">${esc(errMsg(e2))}</div>`; return; }
    go('#/room/' + c);
  };
}

/* ---------- room: lobby, game, results ---------- */
function leaveRoomView() {
  if (!R) return;
  R.alive = false; clearInterval(R.poll); clearTimeout(R.rt); clearTimeout(R.tt);
  try { R.channel && sb.removeChannel(R.channel); } catch (e) {}
  if (R.game && R.mode === 'playing') R.game.unmount();
  R = null;
}

async function fetchRoom() {
  const {data: room, error} = await sb.from('game_rooms').select('*').eq('code', R.code).maybeSingle();
  if (error) throw error;
  if (!room) return null;
  const [pl, ev] = await Promise.all([
    sb.from('room_players').select('*').eq('room_id', room.id).order('seat'),
    sb.from('room_events').select('*').eq('room_id', room.id).eq('kind', 'roll').order('id', {ascending: false}).limit(1).maybeSingle()
  ]);
  if (pl.error) throw pl.error;
  R.fetched = Date.now();
  return {room, players: pl.data || [], last: ev.data || null};
}

async function renderRoom(code) {
  if (R && R.code === code) return refresh();
  R = {code, alive: true, mode: null, seen: new Set(), q: Promise.resolve(), busy: false, pending: false, live: false, rolling: false};
  const mine = R;
  app.innerHTML = `<div class="loading"><div class="spinner"></div><p>Opening room ${esc(code)}…</p></div>`;
  let d;
  try { d = await fetchRoom(); } catch (e) { app.innerHTML = `${backLink()}<div class="center"><div class="card narrow"><h2>Couldn't open the room</h2><div class="err">${esc(errMsg(e))}</div><button class="btn" onclick="location.reload()">Try again</button></div></div>`; return; }
  if (R !== mine) return;
  if (!d) {
    const {data: p} = await sb.rpc('room_preview', {p_code: code});
    if (R !== mine) return;
    if (p && !p.member) { history.replaceState(null, '', '#/join/' + code); leaveRoomView(); return route(); }
    return renderClosed();
  }
  R.game = GAMES[d.room.game];
  if (d.last) R.seen.add(d.last.id);
  apply(d);
  subscribe(d.room.id);
}

function renderClosed() {
  const code = R?.code; leaveRoomView();
  app.innerHTML = `${backLink()}<div class="center"><div class="card narrow"><h2>Room closed</h2><p class="lead">Room ${esc(code || '')} isn't open any more. The host may have closed it, or you left it.</p><a class="btn gold" style="display:grid;place-items:center;text-decoration:none;border-radius:14px" href="#/">Back home</a></div></div>`;
}

function subscribe(id) {
  const ch = sb.channel('room:' + id, {config: {broadcast: {self: false}}})
    .on('postgres_changes', {event: '*', schema: 'public', table: 'game_rooms', filter: 'id=eq.' + id}, () => refresh())
    .on('postgres_changes', {event: '*', schema: 'public', table: 'room_players', filter: 'room_id=eq.' + id}, () => refresh())
    .on('postgres_changes', {event: 'INSERT', schema: 'public', table: 'room_events', filter: 'room_id=eq.' + id}, p => onEvent(p.new))
    .on('broadcast', {event: 'rolling'}, () => { if (R && R.mode === 'playing' && !R.busy) { R.game.startTumble(); clearTimeout(R.tt); R.tt = setTimeout(() => { R && !R.busy && R.game.stopTumble(); }, 5000); } })
    .on('broadcast', {event: 'closed'}, () => { if (R) { toast('The host closed the room'); renderClosed(); } })
    .subscribe(s => { if (R) R.live = s === 'SUBSCRIBED'; });
  R.channel = ch;
  // A safety net: if live updates drop, keep the room fresh anyway.
  R.poll = setInterval(() => { if (!R || document.hidden) return; if (!R.live || Date.now() - (R.fetched || 0) > 20000) refresh(); }, 5000);
}

function refresh() {
  if (!R) return;
  clearTimeout(R.rt);
  R.rt = setTimeout(async () => {
    if (!R) return;
    if (R.busy) { R.pending = true; return; }
    const mine = R;
    try {
      const d = await fetchRoom(); if (R !== mine || !R.alive) return; if (!d) return renderClosed(); if (R.busy) { R.pending = true; return; }
      // A roll we haven't shown yet: animate it first, then show the new state.
      if (R.mode === 'playing' && d.last && !R.seen.has(d.last.id) && d.last.round === R.room.round) { R.seen.add(d.last.id); queue(() => R.game.animate(d.last, ctx())); return; }
      apply(d);
    }
    catch (e) { /* keep showing the last state; the next poll retries */ }
  }, 120);
}

function queue(fn) {
  R.q = R.q.then(async () => {
    if (!R) return; R.busy = true;
    try { await fn(); } catch (e) { console.error(e); }
    if (!R) return; R.busy = false; R.pending = false; refresh();
  });
}

function onEvent(ev) {
  if (!R) return;
  if (ev.kind === 'roll') {
    if (R.seen.has(ev.id)) return;
    R.seen.add(ev.id);
    if (R.mode === 'playing') { clearTimeout(R.tt); queue(() => R.game.animate(ev, ctx())); } else refresh();
    return;
  }
  if (ev.kind === 'leave') toast(`${ev.data?.name || 'A player'} left the room`);
  if (ev.kind === 'skip') { const p = R.players?.find(x => x.seat === ev.seat); toast(`${p ? p.name + "'s" : 'A'} turn was skipped`); }
  if (ev.kind === 'join' && ev.user_id !== user.id) beep('join');
  refresh();
}

function ctx() {
  const room = R.room, players = R.players, me = user.id;
  const mineP = players.find(p => p.user_id === me), cur = players.find(p => p.seat === room.turn_seat);
  return {room, players, me, last: R.last, isHost: room.host_id === me, mine: mineP, cur, rolling: R.rolling,
    myTurn: room.status === 'playing' && !!cur && cur.user_id === me && !R.rolling && !R.busy,
    onRoll: doRoll, onSkip: doSkip};
}

function apply(d) {
  const prev = R.room;
  const prevPlayers = R.players || [];
  const sig = JSON.stringify([d.room, d.players, d.last && d.last.id]);
  if (sig === R.sig && d.room.status === R.mode) return;
  R.sig = sig;
  Object.assign(R, d);
  if (!R.players.some(p => p.user_id === user.id)) return renderClosed();
  const st = d.room.status;
  if (st !== R.mode) {
    if (R.mode === 'playing') R.game.unmount();
    R.mode = st;
    if (st === 'lobby') drawLobby();
    else if (st === 'playing') { app.innerHTML = backLink() + '<div id="gv"></div>'; R.game.mount($('#gv'), ctx()); if (prev && prev.status !== 'playing') { toast('Game started!'); beep('turn'); } }
    else drawResults(prev && prev.status === 'playing');
  } else if (st === 'lobby') drawLobby();
  else if (st === 'playing') R.game.update(ctx());
  else drawResults(false);
  if (st === 'playing' && prev && prev.status === 'playing' && prev.turn_seat !== d.room.turn_seat) {
    const cur = d.players.find(p => p.seat === d.room.turn_seat);
    if (cur && cur.user_id === user.id) { toast('Your turn!'); beep('turn'); buzz([100, 50, 100]); }
    else if (cur) toast(`${cur.name}'s turn`);
  }
  if (st === 'lobby' && prev && prevPlayers.length && d.players.length > prevPlayers.length) {
    const nw = d.players.find(p => !prevPlayers.some(q => q.user_id === p.user_id));
    if (nw && nw.user_id !== user.id) toast(`${nw.name} joined`);
  }
}

async function rpc(fn, args, btn) {
  if (btn) busy(btn, true);
  const {data, error} = await sb.rpc(fn, args);
  if (btn && btn.isConnected) busy(btn, false);
  if (error) { toast(errMsg(error)); return {error}; }
  refresh();
  return {data};
}

async function doRoll() {
  if (!R || R.rolling || R.busy) return;
  const c = ctx(); if (!c.cur || c.cur.user_id !== user.id) return;
  R.rolling = true; R.game.startTumble(); beep('roll'); buzz(30);
  try { R.channel?.send({type: 'broadcast', event: 'rolling', payload: {seat: c.cur.seat}}); } catch (e) {}
  const {data, error} = await sb.rpc('dice_roll', {p_room: R.room.id});
  if (!R) return;
  R.rolling = false;
  if (error) { R.game.stopTumble(); toast(errMsg(error)); refresh(); return; }
  R.seen.add(data.id);
  const ev = {id: data.id, user_id: user.id, seat: c.cur.seat, round: R.room.round, kind: 'roll', data: {...data, name: c.cur.name}};
  queue(() => R.game.animate(ev, ctx()));
}

function doSkip() {
  const b = $('#skip'); if (!b) return;
  confirmTap(b, 'Tap again to skip', () => rpc('room_skip_turn', {p_room: R.room.id}));
}

function drawLobby() {
  const {room, players} = R, g = R.game, host = room.host_id === user.id;
  const hostP = players.find(p => p.user_id === room.host_id);
  const link = inviteLink(room.code);
  const msg = encodeURIComponent(`Join my ${g.title} room "${room.name}" on Game Night: ${link}`);
  const focusRes = document.activeElement && document.activeElement.id === 'rres';
  if (focusRes) return; // don't redraw under the host's typing
  app.innerHTML = `${backLink()}<div class="lobby">
    <section class="card"><p class="muted" style="margin:0;font-weight:800">${esc(g.title)} · Lobby</p><h2>${esc(room.name)}</h2>
      <p class="muted small" style="margin:10px 0 0">Room code</p><div class="codebig">${esc(room.code)}</div>
      <b>Invite friends with this link</b>
      <div class="invite"><input class="in" id="inv" readonly value="${esc(link)}" aria-label="Invite link"><button class="sec" id="cp" type="button">Copy link</button>
      ${navigator.share ? '<button class="sec" id="sh" type="button">Share</button>' : ''}<a class="wa" href="https://wa.me/?text=${msg}" target="_blank" rel="noopener">${waIcon}WhatsApp</a></div>
      <h3 style="margin-top:24px">Players <span class="muted" style="font-family:Nunito;font-size:16px;font-weight:800">${players.length} of ${room.max_players}</span></h3>
      <ul class="plist">${players.map(p => `<li>${av(p.seat, p.name)}<span class="nm">${esc(p.name)}${p.user_id === user.id ? ' (you)' : ''}</span>${p.user_id === room.host_id ? '<span class="pill playing">Host</span>' : ''}</li>`).join('')}
      ${players.length < 2 ? '<li class="ghost">Waiting for friends to join…</li>' : ''}</ul>
      <div id="eg"></div>
    </section>
    <section class="card"><h3>Rules</h3>
      ${host ? `<div id="re"></div>` : `<p style="font-weight:800;margin:0 0 10px">${esc(g.rulesSummary(room.rules))}</p>`}
      ${g.rulesHtml(room.rules)}
      <div class="actions">
        ${host ? `<button class="btn gold" id="st" type="button">${players.length < 2 ? 'Start game (just you)' : `Start game with ${players.length} players`}</button>`
               : `<div class="waiting"><span>Waiting for ${esc(hostP?.name || 'the host')} to start</span><span class="dots"><i></i><i></i><i></i></span></div>`}
        <button class="danger" id="lv" type="button">${host ? 'Close room' : 'Leave room'}</button>
      </div></section></div>`;
  earlierGames($('#eg'), room, null);
  if (host) g.bindRulesEditor($('#re'), room.rules, r => { clearTimeout(R.ru); R.ru = setTimeout(() => rpc('room_update_rules', {p_room: room.id, p_rules: r}), 400); });
  $('#cp').onclick = () => copy(link);
  if ($('#sh')) $('#sh').onclick = () => navigator.share({title: room.name, text: `Join my ${g.title} room on Game Night`, url: link}).catch(() => {});
  if ($('#st')) $('#st').onclick = e => rpc('room_start', {p_room: room.id}, e.currentTarget);
  $('#lv').onclick = e => confirmTap(e.currentTarget, host ? 'Tap again to close for everyone' : 'Tap again to leave', () => leave(host));
}

async function leave(host) {
  const id = R.room.id;
  if (host) { try { R.channel?.send({type: 'broadcast', event: 'closed', payload: {}}); } catch (e) {} }
  const {error} = await sb.rpc('room_leave', {p_room: id});
  if (error) return toast(errMsg(error));
  toast(host ? 'Room closed' : 'You left the room'); leaveRoomView(); go('#/');
}

function drawResults(celebrate) {
  const {room, players} = R, g = R.game, host = room.host_id === user.id;
  const ranked = [...players].sort((a, b) => b.score - a.score), top = ranked[0]?.score ?? 0, winners = ranked.filter(p => p.score === top);
  const hostP = players.find(p => p.user_id === room.host_id);
  const iWon = winners.some(w => w.user_id === user.id);
  app.innerHTML = `${backLink()}<div class="center" style="min-height:auto"><div class="card mid" style="text-align:center">${crown}
    <h2>${winners.length > 1 ? "It's a tie!" : iWon ? 'You win!' : esc(winners[0]?.name || '') + ' wins!'}</h2>
    <p class="lead">${winners.length > 1 ? esc(winners.map(w => w.name).join(' and ')) + ' share the top score of ' + top + '.' : 'Top score of ' + top + '.'} ${esc(room.name)} · ${esc(g.rulesSummary(room.rules))}</p>
    <div class="podium">${ranked.map(p => { const rs = p.state?.results || []; return `<div class="pod${p.score === top ? ' w' : ''}"><span class="rk">${ranked.findIndex(x => x.score === p.score) + 1}</span>${av(p.seat, p.name)}<span class="n">${esc(p.name)}${p.user_id === user.id ? ' (you)' : ''}<br><small>${rs.length} results · ${rs.filter(r => r.cancelled).length} cancelled</small>${g.resultChips(p)}</span><span class="t">${p.score}</span></div>`; }).join('')}</div>
    ${host ? `<div class="row2"><button class="btn gold" id="pa" type="button">Play again</button><button class="btn" id="bl" type="button">Back to lobby</button></div><p class="small muted">Back to lobby lets new friends join and the rules change.</p>`
           : `<div class="waiting"><span>Waiting for ${esc(hostP?.name || 'the host')} to start another game</span><span class="dots"><i></i><i></i><i></i></span></div>`}
    <div class="actions"><a class="btn" id="fsc" hidden style="display:grid;place-items:center;text-decoration:none;border-radius:14px" href="#/history">See full scorecard</a><button class="danger" id="lv" type="button">${host ? 'Close room' : 'Leave room'}</button></div>
    <div id="eg" style="text-align:left"></div></div></div>`;
  (async () => {
    const {data: gr} = await sb.from('game_results').select('id').eq('room_id', room.id).eq('round', room.round).maybeSingle();
    const a = $('#fsc'); if (gr && a) { a.href = '#/game/' + gr.id; a.hidden = false; }
  })();
  earlierGames($('#eg'), room, room.round);
  if ($('#pa')) $('#pa').onclick = e => rpc('room_start', {p_room: room.id}, e.currentTarget);
  if ($('#bl')) $('#bl').onclick = e => rpc('room_reopen', {p_room: room.id}, e.currentTarget);
  $('#lv').onclick = e => confirmTap(e.currentTarget, host ? 'Tap again to close for everyone' : 'Tap again to leave', () => leave(host));
  if (celebrate) { confetti(); beep('win'); }
}

/* ---------- global controls ---------- */
$('#snd').onclick = () => { sound = !sound; $('#snd').setAttribute('aria-pressed', sound); $('#sw').style.display = sound ? '' : 'none'; try { localStorage.setItem('gn_sound', sound ? '1' : '0'); } catch (e) {} toast(sound ? 'Sound on' : 'Sound off'); };
try { if (localStorage.getItem('gn_sound') === '0') { sound = false; $('#snd').setAttribute('aria-pressed', 'false'); $('#sw').style.display = 'none'; } } catch (e) {}
document.addEventListener('keydown', e => {
  if (!R || R.mode !== 'playing' || ['INPUT', 'TEXTAREA', 'BUTTON', 'A', 'SELECT'].includes(e.target.tagName)) return;
  if (e.key === ' ' || e.key === 'Enter') { const c = ctx(); if (R.game.canAct(c)) { e.preventDefault(); R.game.keyAction(c); } }
});
document.addEventListener('visibilitychange', () => { if (!document.hidden && R) refresh(); });

/* ---------- start ---------- */
async function boot() {
  if (!sb) { updateMe(); return route(); }
  const hp = new URLSearchParams(location.hash.replace(/^#\/?/, ''));
  const linkErr = hp.get('error_description');
  const fromLink = /access_token|error_description|type=recovery|type=signup/.test(location.hash);
  const isRecovery = /type=recovery/.test(location.hash);
  const {data: {session}} = await sb.auth.getSession();
  user = session?.user || null;
  sb.auth.onAuthStateChange((ev, s) => {
    user = s?.user || null; updateMe();
    if (ev === 'PASSWORD_RECOVERY') setTimeout(() => go('#/reset'), 0);
    if (ev === 'SIGNED_OUT') setTimeout(() => { leaveRoomView(); go('#/login'); }, 0);
  });
  updateMe();
  window.addEventListener('hashchange', route);
  if (fromLink) {
    history.replaceState(null, '', location.pathname + location.search + (isRecovery && user ? '#/reset' : user ? (takeNext() || '#/') : '#/login'));
    if (linkErr && !user) { route(); return renderAuth('in', linkErr.replace(/\+/g, ' ') + '. Please try again.', true); }
    if (user && !isRecovery) toast('Email confirmed. Welcome!');
  }
  route();
}
boot();
}
