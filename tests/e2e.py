# UI test with a stand-in backend: run `python3 -m http.server 8765` in the repo root, then `python3 tests/e2e.py`.
import asyncio, sys
from playwright.async_api import async_playwright
import os; OUT=os.environ.get('OUT','docs/screenshots/')
BASE='http://localhost:8765/index.html'
MOCK=open(os.path.join(os.path.dirname(__file__),'mock-supabase.js')).read()
CFG="window.GAME_NIGHT_CONFIG={supabaseUrl:'https://example.supabase.co',supabaseKey:'test'};"
errs=[]
async def setup(ctx):
  await ctx.route('**/supabase.js', lambda r: r.fulfill(body=MOCK, content_type='application/javascript'))
  await ctx.route('**/js/config.js', lambda r: r.fulfill(body=CFG, content_type='application/javascript'))
async def page(ctx, w, h, tag):
  p=await ctx.new_page(); await p.set_viewport_size({'width':w,'height':h})
  p.on('pageerror', lambda e: errs.append(f'{tag}: {e}'))
  p.on('console', lambda m: m.type=='error' and errs.append(f'{tag} console: {m.text}'))
  return p
async def signup(p, name, email):
  await p.click('[data-m="up"]'); await p.fill('#an', name); await p.fill('#ae', email); await p.fill('#ap', 'secret123'); await p.click('#ab')
async def roll(p, dice, wait=1700):
  await p.evaluate(f"window.__force.push(...{dice})")
  await p.wait_for_selector('#roll:not([disabled])', timeout=8000); await p.click('#roll'); await p.wait_for_timeout(wait)
async def main():
  import os; os.makedirs(OUT, exist_ok=True)
  async with async_playwright() as pw:
    b=await pw.chromium.launch(**({'executable_path': os.environ['CHROME']} if os.environ.get('CHROME') else {}), args=['--no-sandbox'])
    ctx=await b.new_context(device_scale_factor=1); await setup(ctx)
    A=await page(ctx,1200,860,'Ali')
    await A.goto(BASE); await A.wait_for_selector('#af'); await A.wait_for_timeout(600)
    await A.screenshot(path=OUT+'1-sign-in.png')
    await signup(A,'Ali','ali@example.com'); await A.wait_for_selector('.hello'); await A.wait_for_timeout(500)
    await A.screenshot(path=OUT+'2-home.png')
    await A.click('a[href="#/new/double_six"]'); await A.wait_for_selector('#nf'); await A.click('[data-res="3"]'); await A.fill('#rn','Friday dice night')
    await A.screenshot(path=OUT+'3-create-room.png')
    await A.click('#cb'); await A.wait_for_selector('.codebig'); code=(await A.inner_text('.codebig')).strip(); print('code',code)
    # Sara on a phone with the invite link
    m=await b.new_context(viewport={'width':390,'height':844}, device_scale_factor=2, has_touch=True, is_mobile=True)
    # share storage between contexts is not possible; use same context instead for realtime
    await m.close()
    S=await page(ctx,390,844,'Sara')
    await S.goto(BASE+'#/join/'+code); await S.wait_for_selector('#af'); await S.wait_for_timeout(300)
    await signup(S,'Sara','sara@example.com'); await S.wait_for_selector('#jb'); await S.wait_for_timeout(300)
    await S.screenshot(path=OUT+'5-join-invite-phone.png', full_page=True)
    await S.click('#jb'); await S.wait_for_selector('.codebig')
    await A.wait_for_function("document.querySelectorAll('.plist li:not(.ghost)').length===2", timeout=6000); await A.wait_for_timeout(2400)
    await A.screenshot(path=OUT+'4-lobby-invite.png')
    await S.screenshot(path=OUT+'4b-lobby-phone.png', full_page=True)
    await A.click('#st'); await A.wait_for_selector('#roll'); await S.wait_for_selector('.wait', timeout=6000); await A.wait_for_timeout(2300)
    await roll(A,'[6,6]',300); await A.screenshot(path=OUT+'6a-rolling.png'); await A.wait_for_timeout(1500)
    await S.wait_for_timeout(1500); await S.screenshot(path=OUT+'7-friend-watching-phone.png', full_page=True)
    await roll(A,'[6,6]'); await roll(A,'[6,3]')
    await A.screenshot(path=OUT+'6b-chain-33.png')
    await roll(A,'[6,6]'); await roll(A,'[6,6]'); await roll(A,'[6,6]')
    await A.screenshot(path=OUT+'6c-cancelled.png')
    await roll(A,'[2,1]')
    await S.wait_for_selector('#roll', timeout=8000); await S.wait_for_timeout(2500)
    await S.screenshot(path=OUT+'8-your-turn-phone.png', full_page=True)
    await roll(S,'[5,4]'); await roll(S,'[6,6]'); await roll(S,'[3,3]'); await roll(S,'[1,1]')
    await A.wait_for_selector('.podium', timeout=8000); await S.wait_for_selector('.podium', timeout=8000); await A.wait_for_timeout(2500)
    await A.screenshot(path=OUT+'9-results.png'); await S.screenshot(path=OUT+'9b-results-phone.png', full_page=True)
    print('Ali board', await A.eval_on_selector_all('.pod', "els=>els.map(e=>e.innerText.replace(/\\n/g,' | '))"))
    # play again -> back to game; then back to lobby
    await A.click('#bl'); await S.wait_for_selector('.codebig', timeout=8000); print('Sara back in lobby ok')
    await A.wait_for_selector('#eg .gitem', timeout=6000); await A.wait_for_timeout(2500); await A.screenshot(path=OUT+'10-lobby-earlier-games.png')
    # second, shorter game
    await A.click('[data-res="1"]'); await A.wait_for_timeout(900); await A.click('#st')
    await roll(A,'[4,4]'); await S.wait_for_selector('#roll', timeout=8000); await S.wait_for_timeout(600); await roll(S,'[2,1]')
    await A.wait_for_selector('#fsc:not([hidden])', timeout=8000); await A.wait_for_selector('#eg .gitem', timeout=6000); await A.wait_for_timeout(2500)
    await A.screenshot(path=OUT+'11-results-with-scorecard-link.png', full_page=True)
    # scorecard of the first game
    await A.goto(BASE+'#/history'); await A.wait_for_selector('#kp div'); await A.wait_for_timeout(500)
    await A.screenshot(path=OUT+'12-history.png', full_page=True)
    print('kpis', await A.inner_text('#kp'))
    await A.click('.gitem >> nth=1'); await A.wait_for_selector('.matrix'); await A.wait_for_timeout(500)
    await A.screenshot(path=OUT+'13-scorecard.png', full_page=True)
    print('matrix', (await A.inner_text('.matrix')).replace('\n',' | ')[:300])
    await S.goto(BASE+'#/history'); await S.wait_for_selector('#kp div'); await S.wait_for_timeout(400)
    await S.screenshot(path=OUT+'14-history-phone.png', full_page=True)
    await S.click('.gitem >> nth=1'); await S.wait_for_selector('.matrix'); await S.wait_for_timeout(400)
    await S.screenshot(path=OUT+'15-scorecard-phone.png', full_page=True)
    await A.goto(BASE+'#/'); await A.wait_for_selector('.room'); await A.wait_for_selector('#rg .gitem'); await A.wait_for_timeout(400); await A.screenshot(path=OUT+'2b-home-with-rooms.png', full_page=True)
    print('errors', errs)
    await b.close()
asyncio.run(main())
