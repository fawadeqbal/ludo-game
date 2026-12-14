# Snakes and ladders with the stand-in backend: run `python3 -m http.server 8765` in the repo root,
# then `python3 tests/e2e_snakes.py`. Two players on phones race to 100: ladders, a snake bite,
# six rolls again, an overshoot that needs an exact roll, the win, the scorecard and the leaderboard.
import asyncio, os
from playwright.async_api import async_playwright
OUT=os.environ.get('OUT','docs/screenshots/')
BASE='http://localhost:8765/index.html'
MOCK=open(os.path.join(os.path.dirname(__file__),'mock-supabase.js')).read()
CFG="window.GAME_NIGHT_CONFIG={supabaseUrl:'https://example.supabase.co',supabaseKey:'test'};"
errs=[]; fails=[]
def check(ok, what):
  print(('ok   ' if ok else 'FAIL ')+what)
  if not ok: fails.append(what)
async def page(ctx, tag, w=390, h=844):
  p=await ctx.new_page(); await p.set_viewport_size({'width':w,'height':h})
  p.on('pageerror', lambda e: errs.append(f'{tag}: {e}'))
  p.on('console', lambda m: m.type=='error' and errs.append(f'{tag} console: {m.text}'))
  return p
async def signup(p, name, email):
  await p.wait_for_selector('#af'); await p.click('[data-m="up"]'); await p.fill('#an', name); await p.fill('#ae', email); await p.fill('#ap', 'secret123'); await p.click('#ab')
async def shot(p, name, wait=300):
  await p.wait_for_timeout(wait); await p.screenshot(path=OUT+name); print('shot', name)
async def roll(p, d, wait=None, snap=None, at=0, who=None):
  await p.evaluate(f"window.__snk=(window.__snk||[]).concat([{d}])")
  await p.wait_for_selector('#roll:not([disabled])', timeout=10000); await p.click('#roll')
  total = wait or (1000 + 200*d + 2600)
  if snap:
    await (who or p).wait_for_timeout(at); await (who or p).screenshot(path=OUT+snap); print('shot', snap); total -= at
  await p.wait_for_timeout(max(0,total))
async def pos(p, name):
  await p.wait_for_function("!document.querySelector('.pawn.lift')", timeout=8000)
  v = await p.evaluate(f"(()=>{{const s=[...document.querySelectorAll('#strip .sp')].find(x=>x.querySelector('b').textContent==={name!r});return s?s.querySelector(':scope>span').textContent:null}})()")
  print('  pos', name, v); return v
async def main():
  os.makedirs(OUT, exist_ok=True)
  async with async_playwright() as pw:
    b=await pw.chromium.launch(**({'executable_path': os.environ['CHROME']} if os.environ.get('CHROME') else {}), args=['--no-sandbox'])
    ctx=await b.new_context(device_scale_factor=2, has_touch=True, is_mobile=True)
    await ctx.route('**/supabase.js', lambda r: r.fulfill(body=MOCK, content_type='application/javascript'))
    await ctx.route('**/js/config.js', lambda r: r.fulfill(body=CFG, content_type='application/javascript'))
    A=await page(ctx,'Ali')
    await A.goto(BASE); await signup(A,'Ali','ali@example.com'); await A.wait_for_selector('.menu')
    await A.goto(BASE+'#/play'); await A.wait_for_selector('a[href="#/new/snakes"]'); await shot(A,'s1-choose-game-phone.png')
    await A.click('a[href="#/new/snakes"]'); await A.wait_for_selector('#nf'); await A.fill('#rn','Snakes night')
    await A.click('#cb'); await A.wait_for_selector('.codebig'); code=(await A.inner_text('.codebig')).strip()
    S=await page(ctx,'Sara')
    await S.goto(BASE+'#/join/'+code); await signup(S,'Sara','sara@example.com'); await S.wait_for_selector('#jb'); await S.click('#jb'); await S.wait_for_selector('.codebig')
    await A.wait_for_function("document.querySelectorAll('.plist li:not(.ghost)').length===2", timeout=8000)
    await A.evaluate("scrollTo(0, document.body.scrollHeight)"); await shot(A,'s2-lobby-rules-phone.png', 600)
    await A.click('#st'); await A.wait_for_selector('.skboard'); await S.wait_for_selector('.skboard', timeout=8000)
    await A.wait_for_timeout(2200); await shot(A,'s3-board-phone.png')
    await S.set_viewport_size({'width':360,'height':740}); await S.wait_for_timeout(500); await shot(S,'s3b-board-small-phone.png')
    w=await S.evaluate("(()=>{const b=document.querySelector('#skboard').getBoundingClientRect();return [b.left,b.right,innerWidth]})()")
    check(w[0]>=0 and w[1]<=w[2], f'board fits a 360px phone: {w}')
    await S.set_viewport_size({'width':390,'height':844})
    # Ali: 2 hits the ladder at 2 and climbs to 23
    await roll(A,2, snap='s4-ladder-climb-phone.png', at=1900, who=S)
    check(await pos(A,'You')=='23', 'Ali climbed the ladder from 2 to 23')
    # Sara: 6 rolls again, then 2 lands on 8 and climbs to 34
    await roll(S,6); check(await S.locator('#roll').count()==1, 'a six gives Sara another roll')
    await roll(S,2); check(await pos(S,'You')=='34', 'Sara climbed from 8 to 34')
    await roll(A,6); await roll(A,3); check(await pos(A,'You')=='68', 'Ali reached the ladder at 32 and climbed to 68')
    await roll(S,5)
    await roll(A,6); await roll(A,6)
    await roll(A,5, snap='s5-snake-bite-phone.png', at=2700)
    check(await pos(A,'You')=='54', 'Ali landed on the snake at 99 and slid to 54')
    await roll(S,2); await roll(A,4); await roll(S,3); check(await pos(S,'You')=='98', 'Sara climbed from 82 to 98')
    await shot(S,'s6-close-to-finish-phone.png', 200)
    await roll(A,1)
    await roll(S,5, snap='s7-exact-roll-phone.png', at=1500)
    check(await pos(S,'You')=='98', 'Sara overshot and stayed on 98')
    await roll(A,1)
    await roll(S,2, wait=5200)
    await S.wait_for_selector('.podium', timeout=8000); await S.wait_for_timeout(1200)
    check('You win' in await S.inner_text('h2'), 'Sara wins on square 100')
    await shot(S,'s8-results-phone.png', 1500)
    await S.wait_for_selector('#fsc:not([hidden])'); await S.click('#fsc'); await S.wait_for_selector('.pcards'); await shot(S,'s9-scorecard-phone.png')
    await S.goto(BASE+'#/leaderboard'); await S.wait_for_selector('[data-g="snakes"]'); await S.click('[data-g="snakes"]'); await S.wait_for_selector('.lrows', timeout=8000); await shot(S,'s10-leaderboard-phone.png', 600)
    await A.goto(BASE+'#/tnew'); await A.wait_for_selector('#tg'); await A.click('#tg [data-g="snakes"]'); await shot(A,'s11-tournament-snakes-phone.png')
    print('errors:', errs); print('fails:', fails)
    await b.close()
    if errs or fails: raise SystemExit(1)
asyncio.run(main())
