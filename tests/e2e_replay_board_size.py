# Replays keep the board one size: plays a whole game of each kind through the stand-in backend, opens its replay on
# the board, and measures the board while it plays at fast speed and when it ends.
# Run `python3 -m http.server 8765` in the repo root, then `python3 tests/e2e_replay_board_size.py`. GAMES=kat,carrom picks games.
import asyncio, os
from playwright.async_api import async_playwright
BASE='http://localhost:8765/index.html'
MOCK=open(os.path.join(os.path.dirname(__file__),'mock-supabase.js')).read()
CFG="window.GAME_NIGHT_CONFIG={supabaseUrl:'https://example.supabase.co',supabaseKey:'test'};"
BOARD={'kat':'#kboard','snakes':'#skboard','carrom':'#cmboard','double_six':'#tbl .stage'}
GAMES=os.environ.get('GAMES','kat,snakes,carrom,double_six').split(',')
SIZES=[tuple(map(int,s.split('x'))) for s in os.environ.get('SIZES','390x844,360x640').split(',')]
OUT=os.environ.get('OUT','')
errs=[]; fails=[]
def check(ok, what):
  print(('ok   ' if ok else 'FAIL ')+what)
  if not ok: fails.append(what)
PLAY = r"""async (game) => {
  const c = window.supabase.createClient(), db = () => JSON.parse(localStorage.getItem('mockdb'));
  const me = JSON.parse(sessionStorage.getItem('mockuser'));
  const ali = db().users.find(u => u.name === 'Ali'), sara = db().users.find(u => u.name === 'Sara');
  const U = [ali, sara].map(u => ({id: u.id, email: u.email, user_metadata: {name: u.name}}));
  const as = u => sessionStorage.setItem('mockuser', JSON.stringify(u));
  const rpc = async (u, n, a) => { as(u); const r = await c.rpc(n, a); if (r.error) throw new Error(n + ': ' + r.error.message); return r.data; };
  const rules = {double_six: {dice: 2, results: 3, timer: 0}, snakes: {level: 'easy', timer: 0}, carrom: {players: 2, to: 0, timer: 0}, kat: {v: 6, timer: 0}}[game];
  const code = await rpc(U[0], 'room_create', {p_game: game, p_name: 'Replay ' + game, p_rules: rules});
  await rpc(U[1], 'room_join', {p_code: code});
  const id = db().rooms.find(r => r.code === code).id;
  await rpc(U[0], 'room_start', {p_room: id});
  const room = () => db().rooms.find(r => r.id === id), who = () => U.find(u => u.id === db().players.find(p => p.room_id === id && p.seat === room().turn_seat).user_id);
  for (let n = 0; n < 900 && room().status === 'playing'; n++) {
    const u = who(), r = room();
    if (game === 'kat') {
      const K = GAMES.kat, last = db().events.filter(e => e.room_id === id && e.round === r.round && e.kind === 'roll').pop();
      const pos = K.posOf({room: r, last: last || null}), ms = K.engine.moves(K.clean(r.rules), pos);
      await rpc(u, 'kat_move', {p_room: id, p_move: ms[Math.floor(Math.random() * ms.length)]});
    } else if (game === 'carrom') {
      const C = GAMES.carrom, S = C.sim, st = r.state, seats = db().players.filter(p => p.room_id === id).map(p => p.seat), seat = r.turn_seat;
      const shot = await C.local.botShot(r, db().players.filter(p => p.room_id === id), {seat}, .8);
      const res = S.simulate(st.pos, shot, false), out = S.settle(st, seat, seats, st.pos, res, +st.sd[seat]);
      await rpc(u, 'carrom_shot', {p_room: id, p_shot: {...shot, from: st.f || 0, p: out.st.p, sk: out.st.sk, t: out.st.t, bh: out.st.bh, board: out.board}});
    } else await rpc(u, game === 'snakes' ? 'snakes_roll' : 'dice_roll', {p_room: id});
  }
  as(me);
  if (room().status !== 'finished') throw new Error('the game did not finish');
  return db().results.filter(g => g.room_id === id).pop().id;
}"""
async def main():
  async with async_playwright() as pw:
    b=await pw.chromium.launch(**({'executable_path': os.environ['CHROME']} if os.environ.get('CHROME') else {}), args=['--no-sandbox'])
    ctx=await b.new_context(device_scale_factor=1, has_touch=True, is_mobile=True, viewport={'width':390,'height':844})
    await ctx.route('**/supabase.js', lambda r: r.fulfill(body=MOCK, content_type='application/javascript'))
    await ctx.route('**/js/config.js', lambda r: r.fulfill(body=CFG, content_type='application/javascript'))
    p=await ctx.new_page(); p.on('pageerror', lambda e: errs.append(str(e)))
    async def signup(name, email):
      await p.wait_for_selector('#af'); await p.wait_for_timeout(700); await p.fill('#ae', email); await p.click('#ab'); await p.fill('#ac', '123456'); await p.fill('#nmn', name); await p.click('#nmb'); await p.wait_for_selector('.menu')
    await p.goto(BASE); await signup('Sara','sara@example.com')
    await p.evaluate("sessionStorage.removeItem('mockuser')"); await p.goto(BASE+'#/'); await p.reload(); await signup('Ali','ali@example.com')
    for game in GAMES:
      gid=await p.evaluate(PLAY, game)
      for (w,h) in SIZES:
        await p.set_viewport_size({'width':w,'height':h})
        await p.goto(BASE+'#/game/'+gid); await p.goto(BASE+'#/replay/'+gid)
        sel=BOARD[game]; await p.wait_for_selector(sel, timeout=8000); await p.wait_for_selector('#rpbar [data-sp="fast"]', timeout=8000)
        await p.click('#rpbar [data-sp="fast"]')
        sizes=set()
        for _ in range(3000):
          r=await p.evaluate(f"(()=>{{const r=document.querySelector({sel!r}).getBoundingClientRect();return [Math.round(r.width),Math.round(r.height),Math.round(r.top)]}})()"); sizes.add(tuple(r))
          if await p.locator('#rpbar .rpend').count(): break
          await p.wait_for_timeout(200)
        await p.wait_for_timeout(400)
        r=await p.evaluate(f"(()=>{{const r=document.querySelector({sel!r}).getBoundingClientRect();return [Math.round(r.width),Math.round(r.height),Math.round(r.top)]}})()"); sizes.add(tuple(r))
        if OUT: await p.screenshot(path=f'{OUT}rpsize-{game}-{w}.png')
        check(await p.locator('#rpbar .rpend').count()==1, f'{game} {w}x{h}: the replay reached the end')
        check(len(sizes)==1, f'{game} {w}x{h}: the board stays one size through the replay and its end {sorted(sizes)}')
    print('errors:', errs); print('fails:', len(fails))
    await b.close()
asyncio.run(main())
