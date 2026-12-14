# Phone layout audit: seeds the stand-in backend, then opens every screen at common phone sizes,
# reports anything wider than the screen or text spilling out of its box, and saves screenshots.
# Run `python3 -m http.server 8765` in the repo root, then `python3 tests/responsive.py`.
import asyncio, os, json
from playwright.async_api import async_playwright
OUT=os.environ.get('OUT','/tmp/rshots/')
BASE='http://localhost:8765/'
MOCK=open(os.path.join(os.path.dirname(__file__),'mock-supabase.js')).read()
CFG="window.GAME_NIGHT_CONFIG={supabaseUrl:'https://example.supabase.co',supabaseKey:'test'};"
SIZES=[(320,568),(360,640),(375,667),(390,844),(414,896),(430,932)]
if os.environ.get('SIZES'): SIZES=[tuple(map(int,s.split('x'))) for s in os.environ['SIZES'].split(',')]
SEED = r"""async () => {
  localStorage.clear();
  const c = window.supabase.createClient();
  const names = ['Ali', 'Abdullah Rehman Siddiqui', 'Omar', 'Dina', 'Esa', 'Fatima', 'Hamza', 'Zainab'];
  const db0 = {users: [], rooms: [], players: [], events: [], seq: 1};
  const U = names.map((n, i) => ({id: crypto.randomUUID(), email: n.split(' ')[0].toLowerCase() + '@example.com', user_metadata: {name: n}}));
  U.forEach(u => db0.users.push({id: u.id, email: u.email, password: 'secret123', name: u.user_metadata.name}));
  localStorage.setItem('mockdb', JSON.stringify(db0));
  // A long mock timer: the countdown shows (full) on game screens without auto rolls during the run.
  localStorage.setItem('mocktimer', '600');
  const as = u => sessionStorage.setItem('mockuser', JSON.stringify(u));
  const rpc = async (u, n, a) => { as(u); const r = await c.rpc(n, a); if (r.error) throw new Error(n + ': ' + r.error.message); return r.data; };
  const roomId = code => JSON.parse(localStorage.getItem('mockdb')).rooms.find(r => r.code === code).id;
  const tId = code => JSON.parse(localStorage.getItem('mockdb')).tours.find(t => t.code === code).id;
  const play = async (id, seq) => { for (const [u, d] of seq) { window.__force.push(...d); await rpc(u, 'dice_roll', {p_room: id}); } };
  const out = {};
  // finished games for history, scorecards and the leaderboard
  for (let g = 0; g < 3; g++) {
    const code = await rpc(U[0], 'room_create', {p_game: 'double_six', p_name: 'Saturday dice night ' + (g + 1), p_rules: {dice: 2, results: 3}});
    for (const k of [1, 2]) await rpc(U[k], 'room_join', {p_code: code});
    const id = roomId(code); await rpc(U[0], 'room_start', {p_room: id});
    await play(id, [[U[0], [6, 6]], [U[0], [6, 3]], [U[0], [4, 2]], [U[0], [5, 5]], [U[1], [2, 3]], [U[1], [6, 6]], [U[1], [6, 6]], [U[1], [6, 6]], [U[1], [1, 4]], [U[2], [5, 6]], [U[2], [2, 2]], [U[2], [6, 1]]]);
    out.finished = code;
  }
  // a lobby and a game in progress
  out.lobby = await rpc(U[0], 'room_create', {p_game: 'double_six', p_name: "Ali's very long room name for testing", p_rules: {dice: 2, results: 5}});
  for (const k of [1, 2, 3]) await rpc(U[k], 'room_join', {p_code: out.lobby});
  out.playing = await rpc(U[1], 'room_create', {p_game: 'double_six', p_name: 'Live game', p_rules: {dice: 2, results: 5}});
  for (const k of [0, 2, 3, 4]) await rpc(U[k], 'room_join', {p_code: out.playing});
  const pid = roomId(out.playing); await rpc(U[1], 'room_start', {p_room: pid});
  await play(pid, [[U[1], [6, 6]], [U[1], [6, 6]], [U[1], [6, 3]], [U[1], [2, 2]], [U[1], [1, 5]], [U[1], [6, 6]], [U[1], [3, 4]], [U[1], [4, 4]]]);
  // tournaments: sign-up, in play and finished
  out.treg = await rpc(U[0], 'tournament_create', {p_name: 'Ramadan Night Championship Cup', p_game: 'double_six', p_rules: {dice: 2, results: 3}, p_max: 16});
  for (const k of [1, 2, 3, 4]) await rpc(U[k], 'tournament_join', {p_code: out.treg});
  out.tplay = await rpc(U[0], 'tournament_create', {p_name: 'Friday Night Cup', p_game: 'double_six', p_rules: {dice: 2, results: 1}, p_max: 8});
  for (const k of [1, 2, 3, 4, 5, 6, 7]) await rpc(U[k], 'tournament_join', {p_code: out.tplay});
  window.__order = names; await rpc(U[0], 'tournament_start', {p_t: tId(out.tplay)});
  let db = JSON.parse(localStorage.getItem('mockdb'));
  const r1 = db.tmatches.filter(m => m.tournament_id === tId(out.tplay) && m.round === 1).sort((a, b) => a.slot - b.slot);
  for (const m of r1.slice(1, 3)) { const p1 = U.find(u => u.id === m.p1_id), p2 = U.find(u => u.id === m.p2_id); const code = await rpc(p1, 'tournament_match_room', {p_match: m.id}); const id = roomId(code); await rpc(p1, 'room_start', {p_room: id}); await rpc(p2, 'room_start', {p_room: id}); await play(id, [[p1, [5, 4]], [p2, [2, 1]]]); }
  out.match = await rpc(U[0], 'tournament_match_room', {p_match: r1[0].id});
  { const m = r1[3], p1 = U.find(u => u.id === m.p1_id), p2 = U.find(u => u.id === m.p2_id); const code = await rpc(p1, 'tournament_match_room', {p_match: m.id}); const id = roomId(code); await rpc(p1, 'room_start', {p_room: id}); await rpc(p2, 'room_start', {p_room: id}); await play(id, [[p1, [6, 6]]]); out.watch = m.id; }
  out.tdone = await rpc(U[0], 'tournament_create', {p_name: 'Eid Cup', p_game: 'double_six', p_rules: {dice: 1, results: 1}, p_max: 4});
  for (const k of [1, 2, 3]) await rpc(U[k], 'tournament_join', {p_code: out.tdone});
  await rpc(U[0], 'tournament_start', {p_t: tId(out.tdone)});
  for (let round = 1; round <= 2; round++) {
    db = JSON.parse(localStorage.getItem('mockdb'));
    for (const m of db.tmatches.filter(m => m.tournament_id === tId(out.tdone) && m.round === round && m.status === 'ready')) {
      const p1 = U.find(u => u.id === m.p1_id), p2 = U.find(u => u.id === m.p2_id); const code = await rpc(p1, 'tournament_match_room', {p_match: m.id}); const id = roomId(code); await rpc(p1, 'room_start', {p_room: id}); await rpc(p2, 'room_start', {p_room: id}); await play(id, [[p1, [5]], [p2, [2]]]);
    }
  }
  db = JSON.parse(localStorage.getItem('mockdb')); out.gameId = db.results[0].id;
  // friends, a request, an invite and a profile photo
  await rpc(U[1], 'friend_request', {p_user: U[0].id}); await rpc(U[0], 'friend_request', {p_user: U[1].id});
  await rpc(U[3], 'friend_request', {p_user: U[0].id}); await rpc(U[2], 'friend_request', {p_user: U[0].id}); await rpc(U[0], 'friend_request', {p_user: U[2].id});
  await rpc(U[0], 'friend_request', {p_user: U[5].id});
  const inv = await rpc(U[1], 'room_create', {p_game: 'double_six', p_name: 'Sunday ludo dice', p_rules: {dice: 2, results: 3}});
  await rpc(U[1], 'invite_friend', {p_to: U[0].id, p_code: inv});
  const cv = document.createElement('canvas'); cv.width = cv.height = 200; const g = cv.getContext('2d');
  const gr = g.createLinearGradient(0, 0, 200, 200); gr.addColorStop(0, '#2b6cb0'); gr.addColorStop(1, '#9f7aea'); g.fillStyle = gr; g.fillRect(0, 0, 200, 200);
  g.fillStyle = '#f2c9a0'; g.beginPath(); g.arc(100, 85, 45, 0, 7); g.fill(); g.fillStyle = '#e53e3e'; g.fillRect(40, 140, 120, 60);
  const blob = await new Promise(r => cv.toBlob(r, 'image/png'));
  as(U[1]); const path = U[1].id + '/1.png'; await c.storage.from('avatars').upload(path, blob); await rpc(U[1], 'profile_set_avatar', {p_path: path});
  out.addCode = (await rpc(U[4], 'my_profile', {})).friend_code;
  out.other = U[1].id;
  as(U[0]); window.__order = null;
  return out;
}"""
CHECK = r"""() => {
  const W = document.documentElement.clientWidth, bad = [], spill = [];
  const clipped = el => { for (let p = el.parentElement; p && p !== document.body; p = p.parentElement) { const s = getComputedStyle(p); if (/(auto|scroll|hidden|clip)/.test(s.overflowX)) return true; } return false; };
  const label = el => el.tagName.toLowerCase() + (el.id ? '#' + el.id : '') + (el.classList.length ? '.' + [...el.classList].join('.') : '');
  document.querySelectorAll('body *').forEach(el => {
    if (el.closest('.cf,#toast,.overlay:not(:last-of-type),[aria-hidden=true] .cube')) return;
    const cs = getComputedStyle(el); if (cs.display === 'none' || cs.visibility === 'hidden' || cs.position === 'fixed' && el.id === 'toast') return;
    const r = el.getBoundingClientRect(); if (!r.width || !r.height) return;
    if ((r.right > W + 1 || r.left < -1) && !clipped(el)) bad.push(label(el) + ' [' + Math.round(r.left) + ',' + Math.round(r.right) + ']');
    if (cs.overflowX === 'visible' && el.clientWidth > 0 && el.scrollWidth > el.clientWidth + 2 && !['svg', 'path'].includes(el.tagName.toLowerCase()) && !el.closest('.dwrap,.dice2,.hit,.stage') && !el.matches('.rring.on') && !el.querySelector(':scope > .rring.on'))
      spill.push(label(el) + ' (' + el.scrollWidth + '>' + el.clientWidth + ') "' + (el.innerText || '').trim().slice(0, 30).replace(/\n/g, ' ') + '"');
  });
  return {W, bad: [...new Set(bad)].slice(0, 12), spill: [...new Set(spill)].slice(0, 12)};
}"""
async def main():
  async with async_playwright() as pw:
    b=await pw.chromium.launch(**({'executable_path': os.environ['CHROME']} if os.environ.get('CHROME') else {}), args=['--no-sandbox'])
    ctx=await b.new_context(device_scale_factor=1, has_touch=True, is_mobile=True, **({'user_agent': os.environ['UA']} if os.environ.get('UA') else {}))
    await ctx.route('**/supabase.js', lambda r: r.fulfill(body=MOCK, content_type='application/javascript'))
    await ctx.route('**/js/config.js', lambda r: r.fulfill(body=CFG, content_type='application/javascript'))
    p=await ctx.new_page(); errs=[]
    p.on('pageerror', lambda e: errs.append(str(e)))
    await p.goto(BASE+'index.html#/'); await p.wait_for_timeout(600)
    S=await p.evaluate(SEED); print('seed', json.dumps(S))
    screens=[('home','#/'),('play','#/play'),('new-room','#/new/double_six'),('rooms','#/rooms'),('profile','#/profile'),
      ('lobby','#/room/'+S['lobby']),('game','#/room/'+S['playing']),('results','#/room/'+S['finished']),('history','#/history'),('scorecard','#/game/'+S['gameId']),
      ('leaderboard','#/leaderboard'),('tournaments','#/tournaments'),('t-new','#/tnew'),('t-signup','#/t/'+S['treg']),('t-live','#/t/'+S['tplay']),
      ('t-done','#/t/'+S['tdone']),('match-lobby','#/room/'+S['match']),('watch-game','#/watch/'+S['watch']),('friends','#/friends'),('player','#/u/'+S['other']),('add-friend','#/add/'+S['addCode'])]
    report={}
    for (w,h) in SIZES:
      await p.set_viewport_size({'width':w,'height':h}); d=f'{OUT}{w}/'; os.makedirs(d, exist_ok=True)
      for name, hsh in screens:
        await p.goto(BASE+'index.html'+hsh); await p.reload(); await p.wait_for_timeout(1500)
        r=await p.evaluate(CHECK); report[f'{w} {name}']=r
        await p.screenshot(path=f'{d}{name}.png', full_page=name!='game')
      # sheets
      for nm, hsh, sel in [('join-sheet','#/','#joinb'),('how-sheet','#/','#howb'),('match-sheet','#/t/'+S['tplay'],'.bm.ready'),('invite-sheet','#/room/'+S['lobby'],'#ivb'),('friend-invite-sheet','#/friends','#ffr [data-act="invite"]')]:
        try:
          await p.goto(BASE+'index.html'+hsh); await p.reload(); await p.wait_for_selector(sel, timeout=8000); await p.wait_for_timeout(700); await p.click(sel); await p.wait_for_timeout(900)
          report[f'{w} {nm}']=await p.evaluate(CHECK); await p.screenshot(path=f'{d}{nm}.png')
        except Exception as e: print('FAIL', w, nm, str(e)[:120])
      # signed out screens
      await p.evaluate("sessionStorage.removeItem('mockuser')"); await p.goto(BASE+'index.html#/login'); await p.reload(); await p.wait_for_timeout(900)
      report[f'{w} sign-in']=await p.evaluate(CHECK); await p.screenshot(path=f'{d}sign-in.png', full_page=True)
      await p.click('[data-m="up"]'); await p.wait_for_timeout(300)
      report[f'{w} sign-up']=await p.evaluate(CHECK); await p.screenshot(path=f'{d}sign-up.png', full_page=True)
      await p.fill('#ae','ali@example.com') if False else None
      await p.click('[data-m="in"]'); await p.fill('#ae','ali@example.com'); await p.fill('#ap','secret123'); await p.click('#ab'); await p.wait_for_timeout(900)
      # offline game
      await p.goto(BASE+'local.html'); await p.wait_for_timeout(900)
      report[f'{w} offline']=await p.evaluate(CHECK); await p.screenshot(path=f'{d}offline.png', full_page=True)
    n=0
    for k,v in report.items():
      if v['bad'] or v['spill']: n+=1; print(k, '| wider:', v['bad'], '| spill:', v['spill'])
    print('screens with problems:', n, 'of', len(report)); print('page errors:', errs or 'none')
    await b.close()
asyncio.run(main())
