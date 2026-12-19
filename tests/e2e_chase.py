# Double six chase with the stand-in backend: run `python3 -m http.server 8765` in the repo root, then `python3 tests/e2e_chase.py`.
# Three players, 3 rolls each. Ali sets 22. Sara chases it and passes it on her 2nd roll (34). She isn't the
# last player, so she keeps rolling (0057) and ends on 36. Omar, the last player, chases the highest total so
# far (36), ends level on 36, so Sara and Omar go to a super over (Ali is out of it). Sara rolls 4 (40),
# Omar needs 5 from 1 roll, rolls 6 and wins on 42.
import asyncio, os
from playwright.async_api import async_playwright
OUT=os.environ.get('OUT','docs/screenshots/')
BASE='http://localhost:8765/index.html'
MOCK=open(os.path.join(os.path.dirname(__file__),'mock-supabase.js')).read()
CFG="window.GAME_NIGHT_CONFIG={supabaseUrl:'https://example.supabase.co',supabaseKey:'test'};"
errs=[]; fails=[]
def check(c, m):
  print(('ok   ' if c else 'FAIL ')+m)
  if not c: fails.append(m)
async def page(ctx, w, h, tag):
  p=await ctx.new_page(); await p.set_viewport_size({'width':w,'height':h})
  p.on('pageerror', lambda e: errs.append(f'{tag}: {e}'))
  p.on('console', lambda m: m.type=='error' and errs.append(f'{tag} console: {m.text}'))
  return p
async def signup(p, name, email):
  await p.wait_for_selector('#af'); await p.fill('#ae', email); await p.click('#ab'); await p.fill('#ac', '123456'); await p.fill('#nmn', name); await p.click('#nmb')
async def roll(p, dice, wait=1900):
  await p.evaluate(f"window.__force.push(...{dice})")
  await p.wait_for_selector('#roll:not([disabled])', timeout=10000); await p.click('#roll'); await p.wait_for_timeout(wait)
async def shot(p, name, full=False, wait=500):
  await p.bring_to_front(); await p.wait_for_timeout(wait); await p.screenshot(path=OUT+name, full_page=full); print('shot', name)
async def need(p, want=None):
  # The line updates once the dice have landed, so wait for it (up to 6 s) before reading it.
  if want:
    try: await p.wait_for_function("w => document.querySelector('#need') && document.querySelector('#need').textContent.replace(/\\s+/g,' ').trim() === w", arg=want, timeout=6000)
    except Exception: pass
  return ' '.join((await p.text_content('#need')).split())
async def main():
  os.makedirs(OUT, exist_ok=True)
  async with async_playwright() as pw:
    b=await pw.chromium.launch(**({'executable_path': os.environ['CHROME']} if os.environ.get('CHROME') else {}), args=['--no-sandbox'])
    ctx=await b.new_context(device_scale_factor=2)
    await ctx.route('**/supabase.js', lambda r: r.fulfill(body=MOCK, content_type='application/javascript'))
    await ctx.route('**/js/config.js', lambda r: r.fulfill(body=CFG, content_type='application/javascript'))
    A=await page(ctx,390,844,'Ali'); await A.goto(BASE); await signup(A,'Ali','ali@example.com'); await A.wait_for_selector('.menu')
    await A.goto(BASE+'#/new/double_six'); await A.wait_for_selector('#nf'); await A.click('#rcz'); await A.wait_for_selector('#rsx')
    rules=await A.inner_text('#rsx'); check('Rolls for each player' in rules, 'the rules pop-up says "Rolls for each player"')
    await A.click('#rsx [data-res="3"]'); await A.click('#rsv'); await A.fill('#rn','Chase night')
    await A.click('#cb'); await A.wait_for_selector('.codebig'); code=(await A.inner_text('.codebig')).strip()
    S=await page(ctx,390,844,'Sara'); await S.goto(BASE+'#/join/'+code); await signup(S,'Sara','sara@example.com'); await S.wait_for_selector('#jb'); await S.click('#jb'); await S.wait_for_selector('.codebig')
    O=await page(ctx,390,844,'Omar'); await O.goto(BASE+'#/join/'+code); await signup(O,'Omar','omar@example.com'); await O.wait_for_selector('#jb'); await O.click('#jb'); await O.wait_for_selector('.codebig')
    await A.wait_for_function("document.querySelectorAll('.plist li:not(.ghost)').length===3", timeout=8000)
    lobby=await S.inner_text('body'); check('3 rolls each' in lobby, 'the lobby says "3 rolls each"')
    await A.click('#st'); await A.wait_for_selector('#roll', timeout=8000); await A.wait_for_timeout(2300)
    n=await need(A, 'Setting the target · 3 rolls left'); check(n=='Setting the target · 3 rolls left', f'Ali sets the target: "{n}"')
    check((await A.inner_text('#pl'))=='Roll 1 of 3', 'the counter says "Roll 1 of 3"')
    await shot(A,'c1-setting-the-target-phone.png', wait=200)
    await roll(A,'[5,5]'); await roll(A,'[5,4]'); await roll(A,'[1,2]',2400)
    # Sara chases 22
    await S.bring_to_front(); await S.wait_for_selector('#roll', timeout=8000); await S.wait_for_timeout(2000)
    n=await need(S, 'Target 22 · Need 23 from 3 rolls'); check(n=='Target 22 · Need 23 from 3 rolls', f'Sara needs 23 from 3 rolls: "{n}"')
    await roll(S,'[6,5]',2300)
    n=await need(S, 'Target 22 · Need 12 from 2 rolls'); check(n=='Target 22 · Need 12 from 2 rolls', f'after 11, Sara needs 12 from 2 rolls: "{n}"')
    await shot(S,'c2-chasing-need-phone.png', wait=100)
    await roll(S,'[6,6]',1500); await S.evaluate("window.__force.push(6,5)"); await S.click('#roll'); await S.wait_for_timeout(1600)
    await shot(S,'c3-target-passed-phone.png', wait=0)
    msg=await S.inner_text('#msg'); check('passed 22! Keep rolling' in msg and '1 roll left' in msg, f'Sara is told she passed it and keeps rolling: "{msg}"')
    n=await need(S, 'Passed 22 · 13 ahead · 1 roll left'); check(n=='Passed 22 · 13 ahead · 1 roll left', f'Sara is 13 ahead with 1 roll left: "{n}"')
    await roll(S,'[1,1]',2400)
    db=await A.evaluate("JSON.parse(localStorage.getItem('mockdb'))")
    sara=[p for p in db['players'] if p['name']=='Sara'][0]
    check(len(sara['state']['results'])==3 and sara['score']==36, f"Sara rolled all 3 and ended on 36 ({len(sara['state']['results'])} rolls, {sara['score']})")
    # Omar chases the highest so far, 36
    await O.bring_to_front(); await O.wait_for_selector('#roll', timeout=8000); await O.wait_for_timeout(2000)
    n=await need(O, 'Target 36 · Need 37 from 3 rolls'); check(n=='Target 36 · Need 37 from 3 rolls', f'Omar chases the highest total so far: "{n}"')
    sb=await O.inner_text('#strip'); print('strip', sb.replace('\n',' | '))
    await roll(O,'[6,4]'); await roll(O,'[6,6]',1500); await roll(O,'[5,5]',2300)
    n=await need(O, 'Target 36 · Need 5 from 1 roll'); check(n=='Target 36 · Need 5 from 1 roll', f'Omar needs 5 from 1 roll: "{n}"')
    await roll(O,'[2,2]',2600)
    # Level on 36: super over for Sara and Omar
    msg=await O.inner_text('#msg'); print('Omar msg', msg.replace('\n',' | '))
    await S.bring_to_front(); await S.wait_for_selector('#roll', timeout=8000)
    toast=await S.evaluate("[...document.querySelectorAll('.toast')].map(t=>t.textContent).join(' / ')"); print('toast', toast)
    check('Super over' in toast and 'Sara and Omar' in toast, f'everyone is told about the super over: "{toast}"')
    n=await need(S, 'Super over · one roll each'); check(n=='Super over · one roll each', f'Sara rolls first in the super over: "{n}"')
    check((await S.inner_text('#pl'))=='Super over', 'the counter says "Super over"')
    await shot(S,'c4-super-over-phone.png', wait=600)
    check(await A.locator('#strip .sp.out').count()==1, 'Ali is shown out of the super over')
    await roll(S,'[2,2]',2400)
    await O.bring_to_front(); await O.wait_for_selector('#roll', timeout=8000); await O.wait_for_timeout(1500)
    n=await need(O, 'Super over · Need 5 from 1 roll'); check(n=='Super over · Need 5 from 1 roll', f'Omar needs 5 from 1 roll: "{n}"')
    await shot(O,'c5-super-over-chase-phone.png', wait=300)
    await roll(O,'[3,3]',1200)
    await O.wait_for_selector('.podium', timeout=8000); await O.wait_for_timeout(1500)
    h=await O.inner_text('.card.mid h2'); lead=await O.inner_text('.card.mid .lead')
    check(h=='You win!' and 'Won in a super over, 42 in all' in lead, f'Omar wins in the super over: "{h}" / "{lead}"')
    pods=await O.eval_on_selector_all('.pod', "els=>els.map(e=>e.innerText.replace(/\\n/g,' | '))"); print('podium', pods)
    check('Omar' in pods[0] and '42' in pods[0] and '3 rolls + 1 super over' in pods[0], 'Omar first with 42, 3 rolls + 1 super over')
    check('Sara' in pods[1] and '40' in pods[1] and '3 rolls + 1 super over' in pods[1], 'Sara second with 40, 3 rolls + 1 super over')
    check('Ali' in pods[2] and '22' in pods[2], 'Ali third with 22')
    await shot(O,'c6-super-over-winner-phone.png', wait=600)
    # The scorecard: every roll played (nobody stopped early), a Super over row
    await O.wait_for_selector('#fsc:not([hidden])', timeout=8000); await O.click('#fsc'); await O.wait_for_selector('.matrix'); await O.wait_for_timeout(600)
    rows=await O.eval_on_selector_all('.matrix tbody tr', "els=>els.map(e=>e.innerText.replace(/\\s+/g,' ').trim())"); print('rows', rows)
    check(len(rows)==4 and rows[3].startswith('Super over'), 'the scorecard has 3 rolls and a Super over row')
    check('–' not in ' '.join(rows), 'no dashes: Sara kept rolling after she passed')
    await shot(O,'c7-scorecard-super-over-phone.png', full=True)
    print('ERRORS:', errs or 'none'); print('FAILS:', fails or 'none')
    await b.close()
asyncio.run(main())
