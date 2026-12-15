# Live counts and open rooms with the stand-in backend: run `python3 -m http.server 8765` in the repo root, then `python3 tests/e2e_live.py`.
# Four players on phones: two make public rooms, one searches in quick match, and the fourth sees it all live on the home screen,
# on the game buttons and on the Open rooms page, then joins a room with one tap. A host switches a room to invite-only and it leaves the list.
import asyncio, os
from playwright.async_api import async_playwright
OUT=os.environ.get('OUT','docs/screenshots/')
BASE='http://localhost:8765/index.html'
MOCK=open(os.path.join(os.path.dirname(__file__),'mock-supabase.js')).read()
CFG="window.GAME_NIGHT_CONFIG={supabaseUrl:'https://example.supabase.co',supabaseKey:'test'};"
errs=[]
async def page(ctx, w, h, tag):
  p=await ctx.new_page(); await p.set_viewport_size({'width':w,'height':h})
  p.on('pageerror', lambda e: errs.append(f'{tag}: {e}'))
  p.on('console', lambda m: m.type=='error' and errs.append(f'{tag} console: {m.text}'))
  return p
async def signup(p, name, email):
  await p.wait_for_selector('#af'); await p.wait_for_timeout(900); await p.fill('#ae', email); await p.click('#ab'); await p.fill('#ac', '123456'); await p.fill('#nmn', name); await p.click('#nmb')
async def shot(p, name, full=False, wait=500):
  await p.bring_to_front(); await p.wait_for_timeout(wait); await p.screenshot(path=OUT+name, full_page=full); print('shot', name)
async def txt(p, sel): return (await p.text_content(sel) or '').strip()
async def wait_live(p, sel, want, timeout=10000):
  await p.wait_for_function(f"(document.querySelector({sel!r})?.textContent||'').trim()==={want!r}", timeout=timeout)
async def main():
  os.makedirs(OUT, exist_ok=True)
  async with async_playwright() as pw:
    b=await pw.chromium.launch(**({'executable_path': os.environ['CHROME']} if os.environ.get('CHROME') else {}), args=['--no-sandbox'])
    ctx=await b.new_context(device_scale_factor=2, has_touch=True, is_mobile=True)
    await ctx.route('**/supabase.js', lambda r: r.fulfill(body=MOCK, content_type='application/javascript'))
    await ctx.route('**/js/config.js', lambda r: r.fulfill(body=CFG, content_type='application/javascript'))
    A=await page(ctx,390,844,'Ali'); S=await page(ctx,390,844,'Sara'); Q=await page(ctx,390,844,'Saad'); N=await page(ctx,390,844,'Sana')
    for p,nm in [(A,'Ali'),(S,'Sara'),(Q,'Saad'),(N,'Sana')]:
      await p.goto(BASE); await signup(p,nm,nm.lower()+'@example.com'); await p.wait_for_selector('.menu')
    # Sana's home: four players online, nobody in a game yet
    await wait_live(N,'.livebar [data-live="online"]','4')
    # Ali makes a public Double six room (Public is the default on the new room form)
    await A.goto(BASE+'#/new/double_six'); await A.wait_for_selector('#npub')
    assert await A.get_attribute('#npub [data-pub="1"]','aria-pressed')=='true'
    await A.fill('#rn','Friday dice'); await shot(A,'lv5-new-room-public-phone.png', full=True)
    await A.click('#cb'); await A.wait_for_selector('#lpub')
    await shot(A,'lv6-lobby-public-phone.png', full=True)
    # Sara makes a public Snakes room, Saad looks for a quick match
    await S.goto(BASE+'#/new/snakes'); await S.wait_for_selector('#npub'); await S.fill('#rn','Snakes at night'); await S.click('#cb'); await S.wait_for_selector('#lpub')
    await Q.goto(BASE+'#/quick'); await Q.wait_for_selector('#qform'); await Q.click('#qf'); await Q.wait_for_selector('#qs')
    # Sana sees it all on her home screen, live
    await wait_live(N,'.livebar [data-live="open"]','2'); await wait_live(N,'.livebar [data-live="search"]','1')
    await N.wait_for_selector('.mbtn.quick small.lsub')
    print('home live bar:', ' '.join((await txt(N,'.livebar')).split()))
    await shot(N,'lv1-home-live-phone.png', wait=800)
    # The game buttons on the Play and Quick match screens
    await N.goto(BASE+'#/quick'); await N.wait_for_selector('.sg [data-lline]')
    await N.wait_for_function("document.querySelector('[data-lline=\"double_six\"]').textContent.includes('searching')", timeout=10000)
    print('quick double six:', await txt(N,'[data-lline="double_six"]'))
    await shot(N,'lv2-quick-game-counts-phone.png')
    await N.goto(BASE+'#/play'); await N.wait_for_function("document.querySelector('[data-lline=\"snakes\"]').textContent.includes('open room')", timeout=10000)
    print('play snakes:', await txt(N,'[data-lline="snakes"]'))
    # Open rooms: both rooms, fullest first, counts on the tabs
    await N.goto(BASE+'#/open'); await N.wait_for_selector('#orl .oroom')
    names=await N.eval_on_selector_all('#orl .oroom .oinfo b','els=>els.map(e=>e.textContent)'); print('open rooms:', names)
    assert set(names)=={'Friday dice','Snakes at night'}
    await wait_live(N,'.otabs [data-g=""] .ocount','2')
    await shot(N,'lv3-open-rooms-phone.png', wait=700)
    await N.click('.otabs [data-g="snakes"]'); await N.wait_for_function("document.querySelectorAll('#orl .oroom').length===1")
    assert N.url.endswith('#/open/snakes')
    # Realtime: Saad gives up searching and opens a public Carrom room; it shows up for Sana without a reload
    await Q.click('#qc'); await Q.wait_for_selector('.menu')
    await N.click('.otabs [data-g=""]'); await N.wait_for_function("document.querySelectorAll('#orl .oroom').length===2")
    await Q.goto(BASE+'#/new/carrom'); await Q.wait_for_selector('#npub'); await Q.fill('#rn','Carrom club'); await Q.click('#cb'); await Q.wait_for_selector('#lpub')
    await N.wait_for_function("document.querySelectorAll('#orl .oroom').length===3", timeout=12000)
    print('appeared live:', await N.eval_on_selector_all('#orl .oroom .oinfo b','els=>els.map(e=>e.textContent)'))
    # Ali switches to invite-only: his room leaves the list
    await A.bring_to_front(); await A.click('#lpub [data-pub="0"]'); await A.wait_for_timeout(600)
    await N.wait_for_function("![...document.querySelectorAll('#orl .oroom .oinfo b')].some(e=>e.textContent==='Friday dice')", timeout=12000)
    await A.click('#lpub [data-pub="1"]'); await A.wait_for_timeout(600)
    await N.wait_for_function("[...document.querySelectorAll('#orl .oroom .oinfo b')].some(e=>e.textContent==='Friday dice')", timeout=12000)
    # Sana joins Ali's room with one tap
    await N.click('#orl .oroom:has(.oinfo b:text-is("Friday dice")) [data-join]'); await N.wait_for_selector('.codebig')
    await A.wait_for_function("document.querySelectorAll('.plist li:not(.ghost)').length===2", timeout=8000)
    await shot(N,'lv4-joined-from-open-phone.png', full=True)
    # Ali starts: both now count as in a game for Saad
    await A.click('#st'); await Q.goto(BASE+'#/'); await Q.wait_for_selector('.livebar')
    await wait_live(Q,'.livebar [data-live="play"]','2', timeout=12000)
    print('Saad sees:', await txt(Q,'.livebar'))
    # Small phone: nothing wider than the screen
    for w in (320, 360):
      for p in (Q,):
        await p.set_viewport_size({'width':w,'height':700})
        for h in ('#/', '#/open', '#/play', '#/quick'):
          await p.goto(BASE+h); await p.wait_for_timeout(700)
          ov=await p.evaluate('document.documentElement.scrollWidth-innerWidth'); assert ov<=0, (w,h,ov)
    print('fits 320 and 360')
    await b.close()
  print('errors:', errs); assert not errs
asyncio.run(main())
