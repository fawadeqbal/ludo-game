# Swipe actions on lists with the stand-in backend: run `python3 -m http.server 8765` in the repo root, then `python3 tests/e2e_swipe.py`.
# Ali swipes rows on a phone: in Rooms, left to delete his own room or leave Sara's, right to edit his room's name and
# rules; in Tournaments, left to delete his cup or leave Sara's, right to edit his cup. Real touch swipes and a mouse
# drag; a tap outside closes the row; scrolling up and down doesn't open anything; the server refuses a non-host.
import asyncio, os, json
from playwright.async_api import async_playwright
OUT=os.environ.get('OUT','docs/screenshots/')
BASE='http://localhost:8765/index.html'
MOCK=open(os.path.join(os.path.dirname(__file__),'mock-supabase.js')).read()
CFG="window.GAME_NIGHT_CONFIG={supabaseUrl:'https://example.supabase.co',supabaseKey:'test'};"
SEED = r"""async () => {
  localStorage.clear();
  const c = window.supabase.createClient();
  const names = ['Ali', 'Sara', 'Omar'];
  const U = names.map(n => ({id: crypto.randomUUID(), email: n.toLowerCase() + '@example.com', user_metadata: {name: n}}));
  localStorage.setItem('mockdb', JSON.stringify({users: U.map(u => ({id: u.id, email: u.email, password: 'secret123', name: u.user_metadata.name})), rooms: [], players: [], events: [], seq: 1}));
  const as = u => sessionStorage.setItem('mockuser', JSON.stringify(u));
  const rpc = async (u, n, a) => { as(u); const r = await c.rpc(n, a); if (r.error) throw new Error(n + ': ' + r.error.message); return r.data; };
  const [A, S, O] = U;
  const sr = await rpc(S, 'room_create', {p_game: 'snakes', p_name: "Sara's snakes", p_rules: {exact: true, six: true}});
  await rpc(A, 'room_join', {p_code: sr});
  const ar = await rpc(A, 'room_create', {p_game: 'double_six', p_name: 'Saturday dice', p_rules: {dice: 2, results: 1}});
  await rpc(O, 'room_join', {p_code: ar});
  const ar2 = await rpc(A, 'room_create', {p_game: 'double_six', p_name: 'Practice table', p_rules: {dice: 2, results: 1}});
  const st = await rpc(S, 'tournament_create', {p_name: "Sara's Cup", p_game: 'double_six', p_rules: {dice: 2, results: 1}, p_max: 8});
  await rpc(A, 'tournament_join', {p_code: st});
  const at = await rpc(A, 'tournament_create', {p_name: 'Friday Cup', p_game: 'double_six', p_rules: {dice: 2, results: 1}, p_max: 8});
  as(A);
  return {sr, ar, ar2, st, at, ali: A.id, sara: S.id, saraUser: S, aliUser: A};
}"""
errs=[]; fails=[]
def check(ok, what):
  print(('ok   ' if ok else 'FAIL ')+what)
  if not ok: fails.append(what)
async def shot(p, name, wait=450):
  await p.wait_for_timeout(wait); await p.screenshot(path=OUT+name); print('shot', name)

async def touch_swipe(cdp, x0, y0, dx, dy=0, steps=12, ms=14):
  await cdp.send('Input.dispatchTouchEvent', {'type': 'touchStart', 'touchPoints': [{'x': x0, 'y': y0}]})
  for i in range(1, steps + 1):
    await cdp.send('Input.dispatchTouchEvent', {'type': 'touchMove', 'touchPoints': [{'x': x0 + dx * i / steps, 'y': y0 + dy * i / steps}]})
    await asyncio.sleep(ms / 1000)
  await cdp.send('Input.dispatchTouchEvent', {'type': 'touchEnd', 'touchPoints': []})

async def row_box(p, sel):
  return await p.locator(sel).bounding_box()

async def main():
  os.makedirs(OUT, exist_ok=True)
  async with async_playwright() as pw:
    b=await pw.chromium.launch(**({'executable_path': os.environ['CHROME']} if os.environ.get('CHROME') else {}), args=['--no-sandbox'])
    ctx=await b.new_context(device_scale_factor=2, has_touch=True, is_mobile=True, viewport={'width':390,'height':844})
    await ctx.route('**/supabase.js', lambda r: r.fulfill(body=MOCK, content_type='application/javascript'))
    await ctx.route('**/js/config.js', lambda r: r.fulfill(body=CFG, content_type='application/javascript'))
    p=await ctx.new_page()
    p.on('pageerror', lambda e: errs.append(str(e)))
    p.on('console', lambda m: m.type=='error' and errs.append('console: '+m.text))
    cdp=await ctx.new_cdp_session(p)
    await p.goto(BASE+'#/'); await p.wait_for_timeout(500)
    S=await p.evaluate(SEED); print('seed', json.dumps({k: v for k, v in S.items() if 'User' not in k}))
    db=lambda: p.evaluate("JSON.parse(localStorage.getItem('mockdb'))")

    # ---- Rooms ----
    await p.goto(BASE+'#/rooms'); await p.reload(); await p.wait_for_selector('#rl .sw', timeout=8000); await p.wait_for_timeout(400)
    check(await p.locator('#rl .sw').count()==3, 'every room row has swipe actions')
    check(await p.locator('.swhint').count()==1, 'a hint says rows can be swiped')
    mine=f'.room[data-code="{S["ar"]}"]'; hers=f'.room[data-code="{S["sr"]}"]'; solo=f'.room[data-code="{S["ar2"]}"]'
    bx=await row_box(p, mine)
    # A mostly vertical drag is a scroll, not a swipe
    await touch_swipe(cdp, bx['x']+bx['width']/2, bx['y']+bx['height']/2, -30, 120); await p.wait_for_timeout(350)
    check(await p.locator('.sw.open').count()==0, 'a vertical drag scrolls and opens nothing')
    # Swipe left on your own room with someone in it: Delete (red, at the edge) and Leave
    await touch_swipe(cdp, bx['x']+bx['width']-30, bx['y']+bx['height']/2, -150); await p.wait_for_timeout(400)
    labels=await p.locator(f'.sw:has({mine}) .swa.swtrail .swb').all_inner_texts()
    check(labels==['Leave','Delete'], 'host swipes left: Leave, then Delete at the edge (%s)' % labels)
    edge=await p.locator(f'.sw:has({mine}) .swa.swtrail .swb').last.evaluate("e => getComputedStyle(e).backgroundColor")
    check(edge=='rgb(255, 59, 48)', 'Delete is iPhone red (%s)' % edge)
    check(await p.locator('.swhint').count()==0, 'the hint goes once a row has been swiped')
    await shot(p, 'sw1-rooms-swipe-left-phone.png')
    # Tap outside closes it, and that tap doesn't open the room
    await p.touchscreen.tap(195, 120); await p.wait_for_timeout(450)
    check(await p.locator('.sw.open').count()==0 and '#/rooms' in p.url, 'a tap outside closes the row and stays on Rooms')
    # Open again, tap the row itself: it closes and doesn't navigate
    await touch_swipe(cdp, bx['x']+bx['width']-30, bx['y']+bx['height']/2, -150); await p.wait_for_timeout(400)
    await p.touchscreen.tap(bx['x']+60, bx['y']+bx['height']/2); await p.wait_for_timeout(450)
    check(await p.locator('.sw.open').count()==0 and '#/rooms' in p.url, 'tapping an open row closes it first, like iPhone')
    # Swipe right: Edit and Invite
    await touch_swipe(cdp, bx['x']+30, bx['y']+bx['height']/2, 150); await p.wait_for_timeout(400)
    labels=await p.locator(f'.sw:has({mine}) .swa.swlead .swb').all_inner_texts()
    check(labels==['Edit','Invite'], 'host swipes right: Edit, Invite (%s)' % labels)
    await shot(p, 'sw2-rooms-swipe-right-phone.png')
    await p.locator(f'.sw:has({mine}) .swb', has_text='Edit').tap(); await p.wait_for_selector('#erf', timeout=5000)
    await p.fill('#ern', 'Sunday dice'); await p.locator('#ere button', has_text='1 die').first.tap() if await p.locator('#ere button', has_text='1 die').count() else None
    await shot(p, 'sw3-edit-room-sheet-phone.png')
    await p.tap('#ers'); await p.wait_for_selector('#erf', state='detached', timeout=5000); await p.wait_for_timeout(600)
    r=[x for x in (await db())['rooms'] if x['code']==S['ar']][0]
    check(r['name']=='Sunday dice', 'Edit saved the new name on the server (%s)' % r['name'])
    check('Sunday dice' in await p.inner_text('#rl'), 'the list shows the new name')
    # Sara's room: only Leave, red
    bx=await row_box(p, hers)
    await touch_swipe(cdp, bx['x']+bx['width']-30, bx['y']+bx['height']/2, -150); await p.wait_for_timeout(400)
    labels=await p.locator(f'.sw:has({hers}) .swa.swtrail .swb').all_inner_texts()
    check(labels==['Leave'], "someone else's room: only Leave (%s)" % labels)
    check(await p.locator(f'.sw:has({hers}) .swa.swlead .swb', has_text='Edit').count()==0, "no Edit on someone else's room")
    await p.locator(f'.sw:has({hers}) .swb', has_text='Leave').tap(); await p.wait_for_selector('.swconf', timeout=5000)
    await shot(p, 'sw4-leave-confirm-phone.png')
    # Cancel first: nothing happens
    await p.tap('.swconf [data-x]'); await p.wait_for_timeout(500)
    d=await db(); check(any(x['user_id']==S['ali'] and x['room_id']==[r for r in d['rooms'] if r['code']==S['sr']][0]['id'] for x in d['players']), 'Cancel keeps you in the room')
    await touch_swipe(cdp, bx['x']+bx['width']-30, bx['y']+bx['height']/2, -150); await p.wait_for_timeout(400)
    await p.locator(f'.sw:has({hers}) .swb', has_text='Leave').tap(); await p.wait_for_selector('.swconf', timeout=5000)
    await p.tap('.swconf [data-ok]'); await p.wait_for_timeout(1200)
    d=await db(); sid=[r for r in d['rooms'] if r['code']==S['sr']][0]['id']
    check(not any(x['user_id']==S['ali'] and x['room_id']==sid for x in d['players']), 'Leave took Ali out of the room on the server')
    check(await p.locator(hers).count()==0, "the room is gone from Ali's list")
    # Mouse: drag the practice room all the way left to delete it (still asks first)
    await p.evaluate("document.querySelectorAll('.swhint').forEach(h=>h.remove())")
    bx=await row_box(p, solo)
    await p.mouse.move(bx['x']+bx['width']-20, bx['y']+bx['height']/2); await p.mouse.down()
    for i in range(1, 16): await p.mouse.move(bx['x']+bx['width']-20-i*20, bx['y']+bx['height']/2); await p.wait_for_timeout(12)
    await shot(p, 'sw5-full-swipe-delete-phone.png', wait=50)
    await p.mouse.up(); await p.wait_for_selector('.swconf', timeout=5000)
    check('Delete Practice table?' in await p.inner_text('.swconf h2'), 'a full swipe asks before deleting')
    await p.tap('.swconf [data-ok]'); await p.wait_for_timeout(1200)
    check(not any(r['code']==S['ar2'] for r in (await db())['rooms']), 'the room was deleted on the server')
    check('#/rooms' in p.url, 'a mouse drag did not open the room')
    # The server refuses a player who isn't the host
    res=await p.evaluate("""async (S) => { sessionStorage.setItem('mockuser', JSON.stringify(S.saraUser)); const c = window.supabase.createClient();
      const id = JSON.parse(localStorage.getItem('mockdb')).rooms.find(r => r.code === S.ar).id;
      const a = await c.rpc('room_close', {p_room: id}), b = await c.rpc('room_update_rules', {p_room: id, p_rules: {dice: 1, results: 3}});
      sessionStorage.setItem('mockuser', JSON.stringify(S.aliUser)); return [a.error && a.error.message, b.error && b.error.message]; }""", S)
    check(all(res), 'the server refuses delete and rule changes from a non-host: %s' % res)

    # ---- Tournaments ----
    await p.goto(BASE+'#/tournaments'); await p.wait_for_selector('#tl .sw', timeout=8000); await p.wait_for_timeout(400)
    mt=f'.titem[data-code="{S["at"]}"]'; ht=f'.titem[data-code="{S["st"]}"]'
    bx=await row_box(p, mt)
    await touch_swipe(cdp, bx['x']+bx['width']-30, bx['y']+bx['height']/2, -150); await p.wait_for_timeout(400)
    labels=await p.locator(f'.sw:has({mt}) .swa.swtrail .swb').all_inner_texts()
    check(labels==['Delete'], 'organiser swipes left: Delete (%s)' % labels)
    await shot(p, 'sw6-tournament-swipe-left-phone.png')
    await p.touchscreen.tap(195, 800); await p.wait_for_timeout(400)
    await touch_swipe(cdp, bx['x']+30, bx['y']+bx['height']/2, 150); await p.wait_for_timeout(400)
    labels=await p.locator(f'.sw:has({mt}) .swa.swlead .swb').all_inner_texts()
    check(labels==['Edit','Invite'], 'organiser swipes right before the draw: Edit, Invite (%s)' % labels)
    await p.locator(f'.sw:has({mt}) .swb', has_text='Edit').tap(); await p.wait_for_selector('#etf', timeout=5000)
    await p.fill('#etn', 'Friday Night Cup'); await p.locator('#etm [data-max="16"]').tap()
    await shot(p, 'sw7-edit-tournament-sheet-phone.png')
    await p.tap('#ets'); await p.wait_for_selector('#etf', state='detached', timeout=5000); await p.wait_for_timeout(800)
    t=[x for x in (await db())['tours'] if x['code']==S['at']][0]
    check(t['name']=='Friday Night Cup' and t['max_players']==16, 'Edit saved name and size on the server (%s, %s)' % (t['name'], t['max_players']))
    bx=await row_box(p, ht)
    await touch_swipe(cdp, bx['x']+bx['width']-30, bx['y']+bx['height']/2, -150); await p.wait_for_timeout(400)
    labels=await p.locator(f'.sw:has({ht}) .swa.swtrail .swb').all_inner_texts()
    check(labels==['Leave'], "someone else's tournament: Leave (%s)" % labels)
    check(await p.locator(f'.sw:has({ht}) .swa.swlead .swb', has_text='Edit').count()==0, "no Edit on someone else's tournament")
    await p.locator(f'.sw:has({ht}) .swb', has_text='Leave').tap(); await p.wait_for_selector('.swconf', timeout=5000)
    await p.tap('.swconf [data-ok]'); await p.wait_for_timeout(1200)
    d=await db(); tid=[x for x in d['tours'] if x['code']==S['st']][0]['id']
    check(not any(x['user_id']==S['ali'] and x['tournament_id']==tid for x in d['tplayers']), 'Leave took Ali out of the tournament on the server')
    bx=await row_box(p, mt)
    await touch_swipe(cdp, bx['x']+bx['width']-30, bx['y']+bx['height']/2, -150); await p.wait_for_timeout(400)
    await p.locator(f'.sw:has({mt}) .swb', has_text='Delete').tap(); await p.wait_for_selector('.swconf', timeout=5000)
    await shot(p, 'sw8-delete-tournament-confirm-phone.png')
    await p.tap('.swconf [data-ok]'); await p.wait_for_timeout(1200)
    check(not any(x['code']==S['at'] for x in (await db())['tours']), 'the tournament was deleted on the server')
    # No shaking: nothing on these screens uses a shake animation
    sh=await p.evaluate("[...document.getAnimations()].map(a => a.animationName || '').filter(n => /shake|wobble/i.test(n))")
    check(not sh, 'no shake animations (%s)' % sh)
    print('ERRORS:', errs or 'none'); print('FAILS:', fails or 'none')
    await b.close()
asyncio.run(main())
