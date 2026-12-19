# Tournament UI test with the stand-in backend: run `python3 -m http.server 8765` in the repo root, then `python3 tests/e2e_tournament.py`.
# Five players: Ali organises on a laptop, the others play on phones. Covers sign-up, the draw with byes,
# a tied match decided by a super over, an organiser walkover, the semi-final, the final and the champion.
import asyncio, os
from playwright.async_api import async_playwright
OUT=os.environ.get('OUT','docs/screenshots/')
BASE='http://localhost:8765/index.html'
MOCK=open(os.path.join(os.path.dirname(__file__),'mock-supabase.js')).read()
CFG="window.GAME_NIGHT_CONFIG={supabaseUrl:'https://example.supabase.co',supabaseKey:'test'};"
errs=[]
fails=[]
def check(c, m):
  print(('PASS ' if c else 'FAIL ')+m)
  if not c: fails.append(m)
async def page(ctx, w, h, tag):
  p=await ctx.new_page(); await p.set_viewport_size({'width':w,'height':h})
  p.on('pageerror', lambda e: errs.append(f'{tag}: {e}'))
  p.on('console', lambda m: m.type=='error' and errs.append(f'{tag} console: {m.text}'))
  return p
async def signup(p, name, email):
  await p.wait_for_selector('#af'); await p.fill('#ae', email); await p.click('#ab'); await p.fill('#ac', '123456'); await p.fill('#nmn', name); await p.click('#nmb')
async def roll(p, dice, wait=1800):
  await p.evaluate(f"window.__force.push(...{dice})")
  await p.wait_for_selector('#roll:not([disabled])', timeout=10000); await p.click('#roll'); await p.wait_for_timeout(wait)
async def shot(p, name, full=False, wait=500):
  await p.bring_to_front(); await p.wait_for_timeout(wait); await p.screenshot(path=OUT+name, full_page=full); print('shot', name)
async def main():
  os.makedirs(OUT, exist_ok=True)
  async with async_playwright() as pw:
    b=await pw.chromium.launch(**({'executable_path': os.environ['CHROME']} if os.environ.get('CHROME') else {}), args=['--no-sandbox'])
    ctx=await b.new_context(device_scale_factor=1)
    await ctx.route('**/supabase.js', lambda r: r.fulfill(body=MOCK, content_type='application/javascript'))
    await ctx.route('**/js/config.js', lambda r: r.fulfill(body=CFG, content_type='application/javascript'))
    A=await page(ctx,1200,860,'Ali')
    await A.goto(BASE); await signup(A,'Ali','ali@example.com'); await A.wait_for_selector('.menu')
    await shot(A,'t1-home-tournament-button.png', wait=900)
    await A.click('.mbtn.cup'); await A.wait_for_selector('.tempty'); await shot(A,'t2-tournaments-empty.png')
    await A.click('.tempty a.btn'); await A.click('a[href="#/tnew/double_six"]'); await A.wait_for_selector('#tf')
    await A.fill('#tn','Friday Night Cup'); await A.click('#rcz'); await A.wait_for_selector('#rsx'); await A.click('#rsx [data-res="1"]'); await A.click('#rsv'); await A.click('[data-max="8"]')
    await shot(A,'t3-create-tournament.png')
    await A.click('#cb'); await A.wait_for_selector('.codebig'); code=(await A.inner_text('.codebig')).strip(); print('code', code)
    # Sara opens the invite link on her phone
    S=await page(ctx,390,844,'Sara')
    await S.goto(BASE+'#/t/'+code); await signup(S,'Sara','sara@example.com'); await S.wait_for_selector('#jb')
    await shot(S,'t4-invite-phone.png', full=True)
    await S.click('#jb'); await S.wait_for_selector('.codebig')
    others={}
    for nm in ['Omar','Dina','Esa']:
      P=await page(ctx,390,844,nm); others[nm]=P
      await P.goto(BASE+'#/join/'+code); await signup(P,nm,nm.lower()+'@example.com'); await P.wait_for_selector('#jb'); await P.click('#jb'); await P.wait_for_selector('.codebig')
    O,D,E=others['Omar'],others['Dina'],others['Esa']
    await A.wait_for_function("document.querySelectorAll('.plist li:not(.ghost)').length===5", timeout=8000)
    await shot(A,'t5-registration-lobby.png', wait=2400)
    await S.wait_for_function("document.querySelectorAll('.plist li:not(.ghost)').length===5", timeout=8000)
    await shot(S,'t5b-registration-phone.png', full=True)
    # The draw: a fixed order so the screenshots are repeatable (Ali v Esa, three byes)
    await A.evaluate("window.__order=['Ali','Sara','Omar','Dina','Esa']")
    await A.click('#ts'); await A.wait_for_selector('.bracket')
    await shot(A,'t6-bracket-drawn.png', full=True, wait=900)
    await S.wait_for_selector('.bracket', timeout=8000); await shot(S,'t6b-bracket-phone.png', full=True, wait=900)
    await E.wait_for_selector('#pm', timeout=8000); await shot(E,'t6c-your-match-phone.png', wait=900)
    # Quarter-final: Ali v Esa, a tie and a super over
    await A.click('#pm'); await A.wait_for_selector('.mlobby'); await shot(A,'t7-match-lobby.png')
    await E.click('#pm'); await E.wait_for_selector('.mlobby')
    # Both players press Start: Esa first, then Ali sees that Esa is ready
    await E.click('#st'); await E.wait_for_selector('#stw', timeout=8000); await shot(E,'t7a-ready-waiting-phone.png', wait=300)
    await A.wait_for_function("document.querySelector('.rdyn') && document.querySelector('.rdyn').textContent.includes('Esa is ready')", timeout=8000)
    check(await A.locator('.vsp .rdy.on').count()==1, 'Ali sees one player ready')
    check(await A.locator('.gs').count()==0, 'the game does not start until both are ready')
    await shot(A,'t7c-opponent-ready.png', wait=300)
    await A.click('#st'); await A.wait_for_selector('#roll', timeout=8000); await A.wait_for_timeout(2300)
    await roll(A,'[3,2]'); await E.wait_for_selector('#roll', timeout=8000); await E.wait_for_timeout(2300)
    await shot(E,'t7b-match-game-phone.png', wait=0)
    await roll(E,'[4,1]',2400)
    # 5-5: a tie goes to a super over, one roll each, in the same game
    await A.wait_for_function("document.querySelector('#need') && document.querySelector('#need').textContent.includes('Super over')", timeout=8000)
    check(await A.locator('#roll').count()==1, 'Ali rolls first in the super over')
    await roll(A,'[5,4]'); await E.wait_for_selector('#roll', timeout=8000)
    await E.wait_for_function("document.querySelector('#need').textContent.includes('Need 10 from 1 roll')", timeout=8000)
    await shot(E,'t8-tie-super-over-phone.png', wait=1600)
    await roll(E,'[2,1]',2400)
    await A.wait_for_selector('a.btn.gold[href^="#/t/"]', timeout=8000); await shot(A,'t9-through.png', wait=1200)
    await E.wait_for_selector('a.btn.gold[href^="#/t/"]', timeout=8000); await shot(E,'t9b-knocked-out-phone.png', full=True)
    # Sara's semi-final is ready: the home screen says so
    await S.goto(BASE+'#/'); await S.wait_for_selector('.contc.cupc', timeout=8000); await shot(S,'t10-home-continue-phone.png', wait=900)
    # Organiser awards Omar v Dina to Dina (Omar can't play)
    await A.click('a.btn.gold[href^="#/t/"]'); await A.wait_for_selector('.bracket')
    await A.click('.bm.ready:not(.mine)'); await A.wait_for_selector('.award')
    await shot(A,'t10b-award-sheet.png')
    dina=await A.evaluate("[...document.querySelectorAll('[data-aw]')].find(b=>b.textContent.startsWith('Dina')).dataset.aw")
    await A.click(f'[data-aw="{dina}"]'); await A.click(f'[data-aw="{dina}"]'); await A.wait_for_selector('.award', state='detached')
    # Semi-final: Ali v Sara
    await S.click('.contc.cupc'); await S.wait_for_selector('#pm', timeout=8000); await S.click('#pm'); await S.wait_for_selector('.mlobby')
    await shot(S,'t11-semi-lobby-phone.png', full=True)
    await S.click('#st'); await A.wait_for_selector('.mymatch.ready #pm', timeout=8000); await A.click('#pm')
    await A.wait_for_selector('.mlobby #st', timeout=8000); await A.click('#st')
    await A.wait_for_selector('#roll', timeout=8000); await A.wait_for_timeout(2300)
    await roll(A,'[6,5]'); await S.wait_for_selector('#roll', timeout=8000); await S.wait_for_timeout(2300); await roll(S,'[3,3]',2400)
    # Final: Ali v Dina
    await D.goto(BASE+'#/t/'+code); await D.wait_for_selector('#pm', timeout=8000); await shot(D,'t12-final-ready-phone.png', full=True)
    await A.click('a.btn.gold[href^="#/t/"]'); await A.wait_for_selector('.bracket'); await shot(A,'t12b-bracket-final.png', full=True, wait=900)
    await D.click('#pm'); await D.wait_for_selector('.mlobby'); await D.click('#st')
    await A.wait_for_selector('.mymatch.ready #pm', timeout=8000); await A.click('#pm')
    await A.wait_for_selector('.mlobby #st', timeout=8000); await A.click('#st')
    await A.wait_for_selector('#roll', timeout=8000); await A.wait_for_timeout(2300)
    await roll(A,'[2,1]'); await D.wait_for_selector('#roll', timeout=8000); await D.wait_for_timeout(2300); await roll(D,'[5,5]',2600)
    await D.wait_for_selector('a.btn.gold[href^="#/t/"]', timeout=8000); await shot(D,'t13-champion-result-phone.png', full=True, wait=1500)
    await A.wait_for_selector('a.btn.gold[href^="#/t/"]', timeout=8000); await A.click('a.btn.gold[href^="#/t/"]'); await A.wait_for_selector('.champban')
    await shot(A,'t14-champion-tournament.png', full=True, wait=2500)
    await D.click('a.btn.gold[href^="#/t/"]'); await D.wait_for_selector('.champban'); await shot(D,'t14b-champion-phone.png', full=True, wait=2500)
    txt=await A.inner_text('.standings'); print('standings:', txt.replace('\n',' | '))
    assert 'Dina' in await A.inner_text('.champban')
    assert txt.index('Champion') < txt.index('Runner-up')
    await A.goto(BASE+'#/tournaments'); await A.wait_for_selector('.titem'); await shot(A,'t15-tournament-list.png', wait=800)
    assert 'Champion: Dina' in await A.inner_text('.titem')
    await b.close()
  print('ERRORS:', errs if errs else 'none'); print('FAILS:', fails or 'none')
asyncio.run(main())
