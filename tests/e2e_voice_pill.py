# The voice pill in a room, with the stand-in backend: run `python3 -m http.server 8765` in the repo root,
# then `python3 tests/e2e_voice_pill.py`. Three players on phones join voice (Sara has a profile photo),
# and Ali folds the pill, opens it, sees who's in voice, and drags it to the other side.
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
async def page(ctx, tag):
  p=await ctx.new_page(); await p.set_viewport_size({'width':390,'height':844})
  p.on('pageerror', lambda e: errs.append(f'{tag}: {e}'))
  p.on('console', lambda m: m.type=='error' and errs.append(f'{tag} console: {m.text}'))
  return p
async def signup(p, name, email):
  await p.bring_to_front(); await p.wait_for_selector('#af'); await p.click('[data-m="up"]'); await p.fill('#an', name); await p.fill('#ae', email); await p.fill('#ap', 'secret123'); await p.eval_on_selector('#af', 'f=>f.requestSubmit()')
async def shot(p, name, wait=500):
  await p.bring_to_front(); await p.wait_for_timeout(wait); await p.screenshot(path=OUT+name); print('shot', name)
async def box(p): return await p.eval_on_selector('#rbar', 'e=>{const r=e.getBoundingClientRect();return {x:r.left,y:r.top,w:r.width,h:r.height}}')
async def main():
  os.makedirs(OUT, exist_ok=True)
  async with async_playwright() as pw:
    b=await pw.chromium.launch(**({'executable_path': os.environ['CHROME']} if os.environ.get('CHROME') else {}),
      args=['--no-sandbox','--use-fake-ui-for-media-stream','--use-fake-device-for-media-stream','--autoplay-policy=no-user-gesture-required'])
    ctx=await b.new_context(device_scale_factor=2, has_touch=True, is_mobile=True, permissions=['microphone'])
    await ctx.route('**/supabase.js', lambda r: r.fulfill(body=MOCK, content_type='application/javascript'))
    await ctx.route('**/js/config.js', lambda r: r.fulfill(body=CFG, content_type='application/javascript'))
    A=await page(ctx,'Ali'); S=await page(ctx,'Sara'); O=await page(ctx,'Omar')
    await A.goto(BASE); await signup(A,'Ali','ali@example.com'); await A.wait_for_selector('.menu')
    await S.goto(BASE); await signup(S,'Sara Khan','sara@example.com'); await S.wait_for_selector('.menu')
    img=os.path.join(os.path.dirname(os.path.abspath(__file__)),'photo-sample.png')
    await S.click('#me'); await S.wait_for_selector('#avf', state='attached')
    await S.set_input_files('#avf', img)
    await S.wait_for_timeout(2000)
    await A.goto(BASE+'#/new/double_six'); await A.wait_for_selector('#nf'); await A.click('#cb'); await A.wait_for_selector('.codebig')
    code=(await A.inner_text('.codebig')).strip()
    for X, nm, em in [(S,'',''),(O,'Omar','omar@example.com')]:
      await X.goto(BASE+'#/join/'+code)
      if nm: await signup(X,nm,em)
      await X.wait_for_selector('#jb'); await X.click('#jb'); await X.wait_for_selector('.codebig')
    await A.wait_for_function("document.querySelectorAll('.plist li:not(.ghost)').length===3", timeout=8000)
    await A.wait_for_selector('#rbar [data-a=join]'); await shot(A,'v1-pill-join-phone.png', 900)
    b0=await box(A); check(b0['h']<=46, f"pill is thin ({b0['h']}px tall)")
    for X in (A,S,O):
      await X.bring_to_front(); await X.click('#rbar [data-a=join]'); await X.wait_for_selector('#rbar [data-a=mute]', timeout=10000)
    await A.bring_to_front()
    try: await A.wait_for_function("document.querySelectorAll('#rbar .vp:not(.wait)').length===3", timeout=15000)
    except Exception: pass
    n=await A.eval_on_selector_all('#rbar .vp', 'e=>e.length'); check(n==3, f'three faces in the pill ({n})')
    ph=await A.query_selector('#rbar .vp .av.ph img'); check(bool(ph), "Sara's photo shows in the pill")
    await O.bring_to_front(); await O.click('#rbar [data-a=mute]'); await A.wait_for_selector('#rbar .vp.muted', timeout=8000)
    await A.evaluate("document.querySelector('#rbar .vp[data-vid] + .vp .av')?.classList.add('talking')")   # someone talking (the fake mic is a beep)
    await shot(A,'v2-pill-in-voice-phone.png', 900)
    await A.click('#rbar [data-a=who]'); await A.wait_for_selector('#vwho li'); await shot(A,'v3-who-in-voice-phone.png', 700)
    await A.click('.overlay .x'); await A.wait_for_timeout(300)
    wide=(await box(A))['w']
    await A.click('#rbar [data-a=fold]'); await A.wait_for_selector('#rbar.folded'); await A.wait_for_timeout(400)
    b1=await box(A); check(b1['w']<wide, f"folded pill is smaller ({b1['w']:.0f} < {wide:.0f})")
    check(abs(b1['x']+b1['w']-(390-8))<2, 'folded pill sits against the right edge')
    await shot(A,'v4-pill-folded-phone.png', 400)
    # drag it to the left side, higher up
    sx, sy = b1['x']+b1['w']/2, b1['y']+b1['h']/2
    await A.mouse.move(sx, sy); await A.mouse.down()
    for i in range(1, 13): await A.mouse.move(sx-(sx-90)*i/12, sy-(sy-260)*i/12); await A.wait_for_timeout(16)
    await A.mouse.up(); await A.wait_for_timeout(500)
    b2=await box(A); check(abs(b2['x']-8)<2 and b2['y']<300, f"dragged pill snapped to the left ({b2['x']:.0f},{b2['y']:.0f})")
    check(await A.query_selector('#rbar.folded') is not None, 'a drag is not a tap: still folded')
    await shot(A,'v5-pill-dragged-left-phone.png', 300)
    await A.click('#rbar [data-a=open]'); await A.wait_for_selector('#rbar:not(.folded) [data-a=hang], #rbar:not(.folded) [data-a=leave]'); await A.wait_for_timeout(400)
    b3=await box(A); check(abs(b3['x']-8)<2, 'opened pill stays on the left')
    await shot(A,'v6-pill-open-left-phone.png', 300)
    await A.reload(); await A.wait_for_selector('#rbar'); await A.wait_for_timeout(800)
    b4=await box(A); check(abs(b4['x']-8)<2 and abs(b4['y']-b3['y'])<30, 'position remembered after reload')
    print('errors:', errs[:8]); 
    await b.close()
  if fails or errs: raise SystemExit('failed: '+', '.join(fails)+(' errors' if errs else ''))
asyncio.run(main())
