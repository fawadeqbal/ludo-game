# Carrom with the stand-in backend: run `python3 -m http.server 8765` in the repo root,
# then `python3 tests/e2e_carrom.py`. Two players on phones: the board, aiming, a shot that pockets,
# the other phone replaying it, a foul, the end of the game, the scorecard, tournaments and practice vs computer.
import asyncio, os
from playwright.async_api import async_playwright
OUT=os.environ.get('OUT','docs/screenshots/')
BASE='http://localhost:8765/index.html'
MOCK=open(os.path.join(os.path.dirname(__file__),'mock-supabase.js')).read()
CFG="window.GAME_NIGHT_CONFIG={supabaseUrl:'https://example.supabase.co',supabaseKey:'test'};"
errs=[]; fails=[]
JS_HIT="(()=>{const b=document.querySelector('#jb');const r=b.getBoundingClientRect();const e=document.elementFromPoint(r.left+r.width/2,r.top+r.height/2);return [typeof b.onclick, e&&e.outerHTML.slice(0,120), document.visibilityState]})()"
def check(ok, what):
  print(('ok   ' if ok else 'FAIL ')+what)
  if not ok: fails.append(what)
# Headless Chrome freezes a page that isn't in front (its timers stop), so each phone comes to the front
# before it does anything. Realtime changes from the other phone arrive as soon as it does.
class Phone:
  cur=None
  def __init__(s, p): s.p=p; s.mouse=p.mouse
  def __getattr__(s, name):
    f=getattr(s.p, name)
    if not callable(f): return f
    async def call(*a, **k):
      if Phone.cur is not s: Phone.cur=s; await s.p.bring_to_front(); await s.p.wait_for_timeout(250)
      return await f(*a, **k)
    return call
async def page(ctx, tag, w=390, h=844):
  p=await ctx.new_page(); await p.set_viewport_size({'width':w,'height':h})
  p.on('pageerror', lambda e: errs.append(f'{tag}: {e}'))
  p.on('console', lambda m: m.type=='error' and errs.append(f'{tag} console: {m.text}'))
  return Phone(p)
async def signup(p, name, email):
  await p.wait_for_selector('#af'); await p.wait_for_timeout(900); await p.fill('#ae', email); await p.click('#ab'); await p.fill('#ac', '123456'); await p.fill('#nmn', name); await p.click('#nmb')
# A second phone in the same test browser: make the account straight in the stand-in database.
async def login(p, name, email):
  await p.goto(BASE); await p.wait_for_selector('#af')
  await p.evaluate(f"(()=>{{const db=JSON.parse(localStorage.mockdb);const u={{id:crypto.randomUUID(),email:'{email}',password:'secret123',name:'{name}'}};db.users.push(u);localStorage.mockdb=JSON.stringify(db);sessionStorage.mockuser=JSON.stringify({{id:u.id,email:u.email,user_metadata:{{name:u.name}}}})}})()")
  await p.reload(); await p.wait_for_selector('.menu')
async def shot(p, name, wait=300):
  await p.wait_for_timeout(wait); await p.screenshot(path=OUT+name); print('shot', name)
async def my_turn(p, t=15000):
  await p.wait_for_function("window.GAMES.carrom._test.can()", timeout=t)
async def scores(p):
  return await p.evaluate("[...document.querySelectorAll('#strip .sp')].map(s=>[s.querySelector('b').textContent,parseInt(s.querySelector(':scope>span').textContent)])")
async def best_shot(p):
  return await p.evaluate("window.GAMES.carrom._test.best()")
async def main():
  os.makedirs(OUT, exist_ok=True)
  async with async_playwright() as pw:
    b=await pw.chromium.launch(**({'executable_path': os.environ['CHROME']} if os.environ.get('CHROME') else {}), args=['--no-sandbox','--disable-renderer-backgrounding','--disable-background-timer-throttling','--disable-backgrounding-occluded-windows','--disable-features=CalculateNativeWinOcclusion,IntensiveWakeUpThrottling,BackgroundTabFreezing,FreezeUserAgentResources'])
    ctx=await b.new_context(device_scale_factor=2, has_touch=True, is_mobile=True, service_workers='block')
    await ctx.route('**/supabase.js', lambda r: r.fulfill(body=MOCK, content_type='application/javascript'))
    await ctx.route('**/js/config.js', lambda r: r.fulfill(body=CFG, content_type='application/javascript'))
    A=await page(ctx,'Ali')
    await A.goto(BASE); await signup(A,'Ali','ali@example.com'); await A.wait_for_selector('.menu')
    await A.goto(BASE+'#/play'); await A.wait_for_selector('a[href="#/new/carrom"]')
    await A.evaluate("document.querySelector('a[href=\"#/new/carrom\"]').scrollIntoView({block:'center'})"); await shot(A,'cr1-choose-game-phone.png')
    await A.click('a[href="#/new/carrom"]'); await A.wait_for_selector('#nf'); await A.fill('#rn','Carrom night')
    await A.click('#rcz'); await A.wait_for_selector('#rsx'); await A.click('#rsx [data-k="to"][data-v="0"]'); await A.click('#rsv')
    await A.click('#cb'); await A.wait_for_selector('.codebig'); code=(await A.inner_text('.codebig')).strip()
    # One phone plays both seats (headless Chrome here stops a second page's timers): switch who's signed in and reopen the room.
    uids={}
    async def be(email, url=None):
      await A.evaluate(f"(()=>{{const db=JSON.parse(localStorage.mockdb);let u=db.users.find(x=>x.email==='{email}');if(!u){{u={{id:crypto.randomUUID(),email:'{email}',password:'secret123',name:'{email.split('@')[0].title()}'}};db.users.push(u);localStorage.mockdb=JSON.stringify(db)}}sessionStorage.mockuser=JSON.stringify({{id:u.id,email:u.email,user_metadata:{{name:u.name}}}})}})()")
      await A.goto(BASE+'#/'); await A.reload(); await A.wait_for_selector('.menu, .cmboard, .codebig, .podium', timeout=10000)
      if url: await A.goto(BASE+url); await A.wait_for_timeout(900)
    room='#/room/'+code
    await be('sara@example.com', '#/join/'+code); await A.wait_for_selector('#jb'); await A.click('#jb'); await A.wait_for_selector('.codebig')
    await be('ali@example.com', room); await A.wait_for_selector('.codebig')
    await A.wait_for_function("document.querySelectorAll('.plist li:not(.ghost)').length===2", timeout=8000)
    await A.evaluate("scrollTo(0, document.body.scrollHeight)"); await shot(A,'cr2-lobby-rules-phone.png', 600)
    await A.click('#st'); await A.wait_for_selector('.cmboard')
    await A.wait_for_timeout(2000); await shot(A,'cr3-board-phone.png')
    w=await A.evaluate("(()=>{const b=document.querySelector('#cmboard').getBoundingClientRect();return [b.left,b.right,innerWidth,b.bottom,innerHeight]})()")
    check(w[0]>=0 and w[1]<=w[2] and w[3]<=w[4], f'board fits a 390px phone: {w}')
    # Ali lines up the break: the guide shows where the striker meets the discs
    await my_turn(A)
    await A.evaluate("document.querySelector('#cmpos').value=420; document.querySelector('#cmpos').dispatchEvent(new Event('input'))")
    await A.evaluate("window.GAMES.carrom._test.aim(.42,-88,.85)"); await shot(A,'cr4-aiming-phone.png', 200)
    # A real aim and shot, 8 Ball Pool style: drag on the board to point the line, then pull the power bar and let go
    box=await A.evaluate("(()=>{const b=document.querySelector('#cmboard').getBoundingClientRect();return [b.left,b.top,b.width]})()")
    u=box[2]/1116; sx=box[0]+(58+0.42*600+200)*u; sy=box[1]+(58+860)*u
    await A.mouse.move(sx, sy-300*u); await A.mouse.down(); await A.mouse.move(sx-4*u, sy-420*u, steps=6); await A.mouse.up()
    pw=await A.evaluate("(()=>{const r=document.querySelector('#cmpow').getBoundingClientRect();return [r.left+r.width/2,r.top+20,r.height]})()")
    await A.mouse.move(pw[0], pw[1]); await A.mouse.down(); await A.mouse.move(pw[0], pw[1]+pw[2]*.8, steps=6)
    await shot(A,'cr4b-pull-back-phone.png', 100)
    await A.mouse.up()
    await A.wait_for_timeout(600); await shot(A,'cr5-break-phone.png', 0)
    await A.wait_for_timeout(4500)
    ev=await A.evaluate("JSON.parse(localStorage.mockdb).events.filter(e=>e.kind==='roll').length")
    check(ev==1, 'the break was sent to the server once')
    # Sara's phone: the board turned so her line is at the bottom, same discs
    await be('sara@example.com', room); await A.wait_for_selector('.cmboard'); await shot(A,'cr3b-board-other-side-phone.png', 1800)
    potted_shot=False; foul_done=False; who='sara'
    for k in range(60):
      if await A.evaluate("!!document.querySelector('.podium')"): break
      if not await A.evaluate("!!(window.GAMES.carrom && window.GAMES.carrom._test.can())"):
        who='ali' if who=='sara' else 'sara'
        await be(who+'@example.com', room); await A.wait_for_timeout(600)
        if not await A.evaluate("!!(window.GAMES.carrom && window.GAMES.carrom._test.can())"): await A.wait_for_timeout(1500)
        continue
      if not foul_done and k>=4:
        await A.evaluate("window.GAMES.carrom._test.shoot(0,148,.9)"); foul_done=True
        await shot(A,'cr7-foul-phone.png',1700); await A.wait_for_timeout(2500)
        gone=await A.evaluate("(()=>{const s=document.querySelector('#cmst');return !s||s.classList.contains('sunk')||getComputedStyle(s).opacity==='0'})()")
        check(not gone, 'the striker comes back on the board after it went into a pocket')
        continue
      s=await best_shot(A)
      if not s: await A.wait_for_timeout(300); continue
      before=await scores(A)
      await A.evaluate("s=>window.GAMES.carrom._test.shootRaw(s)", s)
      await A.wait_for_timeout(2300)
      after=await scores(A)
      if not potted_shot and before!=after: potted_shot=True; await shot(A,'cr6-pocketed-phone.png',0)
      await A.wait_for_timeout(2000)
    check(potted_shot, 'a shot pocketed a disc and scored')
    await A.wait_for_selector('.podium', timeout=20000)
    await shot(A,'cr8-results-phone.png', 1500)
    sa=await A.evaluate("JSON.parse(localStorage.mockdb).results.slice(-1)[0].players.map(p=>[p.name,p.score,p.results.length])")
    print('  final', sa)
    check(len(sa)==2, 'the game was saved')
    # Every phone replays a shot from the stored board: the same shot must give the same board
    bad=await A.evaluate("""(()=>{const S=window.GAMES.carrom.sim;return JSON.parse(localStorage.mockdb).events.filter(e=>e.kind==='roll'&&e.data.shot).filter(e=>JSON.stringify(S.outcome(S.simulate(e.data.before,e.data.shot,false)).board)!==JSON.stringify(e.data.board)).length})()""")
    check(bad==0, f'replaying every stored shot gives the stored board ({bad} differ)')
    await A.wait_for_selector('#fsc:not([hidden])'); await A.click('#fsc'); await A.wait_for_selector('.pcards'); await shot(A,'cr9-scorecard-phone.png')
    await A.goto(BASE+'#/leaderboard'); await A.wait_for_selector('[data-g="carrom"]'); await A.click('[data-g="carrom"]'); await shot(A,'cr10-leaderboard-phone.png', 1500)
    await A.goto(BASE+'#/tnew/carrom'); await A.wait_for_selector('#tf'); await shot(A,'cr11-tournament-carrom-phone.png')
    # Practice vs computer: the bot shows its aim, then shoots
    await A.goto(BASE+'#/cpu'); await A.wait_for_selector('.cpug'); await A.click('.cpug [data-g="carrom"]'); await A.click('#cs'); await A.wait_for_selector('.cmboard')
    await A.wait_for_timeout(1000)
    s=await best_shot(A); await A.evaluate(f"window.GAMES.carrom._test.shootRaw({s})".replace('True','true'))
    await A.wait_for_function("document.querySelector('#cmaim').dataset.on==='1'", timeout=20000)
    await A.wait_for_timeout(500); await shot(A,'cr12-computer-aiming-phone.png',0)
    await A.wait_for_timeout(5000)
    print('errors:', errs); print('fails:', fails)
    await b.close()
    if errs or fails: raise SystemExit(1)
asyncio.run(main())
