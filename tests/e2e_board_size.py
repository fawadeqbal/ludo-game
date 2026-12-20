# The board keeps one size for the whole match, whoever's turn it is. Run `python3 -m http.server 8765` in the repo
# root, then `python3 tests/e2e_board_size.py`. For each game two players (host and guest) play with a short turn
# clock so turns pass by themselves; both phones measure the board many times. Any change in size fails the test.
# GAMES=kat,snakes picks games; SIZES=390x844,360x640 picks phone sizes; THEME=dark|light.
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
async def page(ctx, tag, w, h):
  p=await ctx.new_page(); await p.set_viewport_size({'width':w,'height':h})
  p.on('pageerror', lambda e: errs.append(f'{tag}: {e}'))
  return p
async def signup(p, name, email):
  await p.wait_for_selector('#af'); await p.wait_for_timeout(700); await p.fill('#ae', email); await p.click('#ab'); await p.fill('#ac', '123456'); await p.fill('#nmn', name); await p.click('#nmb')
async def size(p, sel):
  return await p.evaluate(f"(()=>{{const b=document.querySelector({sel!r});if(!b)return null;const r=b.getBoundingClientRect();return [Math.round(r.width),Math.round(r.height),Math.round(r.top)]}})()")
async def run(pw, game, w, h, theme):
  b=await pw.chromium.launch(**({'executable_path': os.environ['CHROME']} if os.environ.get('CHROME') else {}), args=['--no-sandbox'])
  ctx=await b.new_context(device_scale_factor=1, has_touch=True, is_mobile=True)
  await ctx.route('**/supabase.js', lambda r: r.fulfill(body=MOCK, content_type='application/javascript'))
  await ctx.route('**/js/config.js', lambda r: r.fulfill(body=CFG, content_type='application/javascript'))
  await ctx.add_init_script(f"localStorage.setItem('mocktimer','2');try{{localStorage.setItem('gn_mode',{theme!r})}}catch(e){{}}")
  A=await page(ctx,'Ali',w,h); await A.goto(BASE); await signup(A,'Ali','ali@example.com'); await A.wait_for_selector('.menu')
  await A.goto(BASE+f'#/new/{game}'); await A.wait_for_selector('#nf'); await A.click('#cb'); await A.wait_for_selector('.codebig')
  code=(await A.inner_text('.codebig')).strip()
  S=await page(ctx,'Sara',w,h); await S.goto(BASE+'#/join/'+code); await signup(S,'Sara','sara@example.com'); await S.wait_for_selector('#jb'); await S.click('#jb'); await S.wait_for_selector('.codebig')
  await A.wait_for_function("document.querySelectorAll('.plist li:not(.ghost)').length===2", timeout=8000)
  await A.click('#st'); sel=BOARD[game]
  await A.wait_for_selector(sel, timeout=8000); await S.wait_for_selector(sel, timeout=8000)
  await A.wait_for_timeout(1500)
  seen={'host':set(),'guest':set()}; turns=set()
  for i in range(int(os.environ.get('N','45'))):
    for tag,p in (('host',A),('guest',S)):
      s=await size(p, sel)
      if s: seen[tag].add((s[0],s[1],s[2]))
    t=await A.evaluate("document.querySelector('.sp.on b')?.textContent||''"); turns.add(t)
    if OUT and i in (5,20): await A.screenshot(path=f'{OUT}{game}-{w}-{theme}-host-{i}.png'); await S.screenshot(path=f'{OUT}{game}-{w}-{theme}-guest-{i}.png')
    await A.wait_for_timeout(330)
  for tag in seen:
    check(len(seen[tag])==1, f'{game} {w}x{h} {theme} {tag}: board stays {sorted(seen[tag])} over turns {sorted(turns)}')
  await b.close()
async def main():
  async with async_playwright() as pw:
    for theme in os.environ.get('THEME','dark,light').split(','):
      for (w,h) in SIZES:
        for g in GAMES: await run(pw, g, w, h, theme)
  print('errors:', errs); print('fails:', len(fails))
asyncio.run(main())
