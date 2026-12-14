# Friends UI test with the stand-in backend: run `python3 -m http.server 8765` in the repo root, then `python3 tests/e2e_friends.py`.
# Ali and Sara on phones: search, request, accept, online dot, invite into a room from the lobby and from the friends list.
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
  await p.wait_for_selector('#af'); await p.click('[data-m="up"]'); await p.fill('#an', name); await p.fill('#ae', email); await p.fill('#ap', 'secret123'); await p.click('#ab')
async def shot(p, name, full=False, wait=500):
  await p.bring_to_front(); await p.wait_for_timeout(wait); await p.screenshot(path=OUT+name, full_page=full); print('shot', name)
async def main():
  os.makedirs(OUT, exist_ok=True)
  async with async_playwright() as pw:
    b=await pw.chromium.launch(**({'executable_path': os.environ['CHROME']} if os.environ.get('CHROME') else {}), args=['--no-sandbox'])
    ctx=await b.new_context(device_scale_factor=2, has_touch=True, is_mobile=True)
    await ctx.route('**/supabase.js', lambda r: r.fulfill(body=MOCK, content_type='application/javascript'))
    await ctx.route('**/js/config.js', lambda r: r.fulfill(body=CFG, content_type='application/javascript'))
    A=await page(ctx,390,844,'Ali'); S=await page(ctx,390,844,'Sara')
    await A.goto(BASE); await signup(A,'Ali','ali@example.com'); await A.wait_for_selector('.menu')
    await S.goto(BASE); await signup(S,'Sara Khan','sara@example.com'); await S.wait_for_selector('.menu')
    for nm, em in [('Saad','saad@example.com'),('Sana','sana@example.com')]:
      X=await page(ctx,390,844,nm); await X.goto(BASE); await signup(X,nm,em); await X.wait_for_selector('.menu'); await X.close()
    # Sara adds a profile photo (a generated picture), Ali keeps his initial
    img=os.path.join(os.path.dirname(os.path.abspath(__file__)),'photo-sample.png')
    await S.click('#me'); await S.wait_for_selector('#avf', state='attached')
    await S.set_input_files('#avf', img); await S.wait_for_selector('#avr:not([hidden])', timeout=8000); await shot(S,'f0-profile-photo-phone.png', wait=800)
    assert await S.query_selector('#me .av.ph img')
    await S.click('.brand'); await S.wait_for_selector('.menu')
    # Ali searches for Sara and sends a request
    await A.click('a[href="#/friends"]'); await A.wait_for_selector('#fq'); await A.wait_for_timeout(400)
    await shot(A,'f1-friends-empty-phone.png', full=True)
    await A.fill('#fq','sa'); await A.wait_for_selector('#fres .prow'); await shot(A,'f2-search-phone.png', wait=600)
    n=await A.eval_on_selector_all('#fres .prow', 'els=>els.map(e=>e.dataset.n)'); print('search sa:', n)
    assert set(n)=={'Sara Khan','Saad','Sana'}
    await A.click('#fres .prow[data-n="Sara Khan"] [data-act="add"]'); await A.wait_for_selector('#fres .prow[data-n="Sara Khan"] [data-act="cancel"]')
    # Sara sees the badge and the request
    await S.wait_for_selector('[data-badge="friends"]:not([hidden])', timeout=8000); await shot(S,'f3-home-badge-phone.png')
    await S.click('a[href="#/friends"]'); await S.wait_for_selector('#freq:not([hidden]) .prow'); await shot(S,'f4-request-phone.png', full=True)
    await S.click('#freq [data-act="accept"]'); await S.wait_for_selector('#ffr .prow[data-n="Ali"]')
    await A.wait_for_timeout(1200)
    # Ali's list: Sara is a friend and online
    await A.goto(BASE+'#/friends'); await A.reload(); await A.wait_for_selector('#ffr .prow[data-n="Sara Khan"]'); await A.wait_for_timeout(1500)
    on=await A.eval_on_selector('#ffr .prow[data-n="Sara Khan"] .odot', 'e=>e.classList.contains("on")'); print('sara online dot:', on)
    await shot(A,'f5-friends-list-phone.png', full=True)
    # Ali creates a room and invites Sara from the lobby
    await A.goto(BASE+'#/new/double_six'); await A.wait_for_selector('#nf'); await A.fill('#rn','Dice with Sara'); await A.click('#cb'); await A.wait_for_selector('#ivb')
    await A.click('#ivb'); await A.wait_for_selector('#ivf [data-to]'); await shot(A,'f6-invite-sheet-phone.png')
    await A.click('#ivf [data-to]'); await A.wait_for_selector('#ivf .fbtn.ghost')
    # Sara gets the invite on her home screen and joins
    await S.goto(BASE+'#/'); await S.wait_for_selector('#invs .inv', timeout=8000); await shot(S,'f7-home-invite-phone.png', wait=900)
    await S.click('#invs .inv .go'); await S.wait_for_selector('#jb', timeout=8000); await S.click('#jb'); await S.wait_for_selector('.codebig')
    await A.wait_for_function("document.querySelectorAll('.plist li:not(.ghost)').length===2", timeout=8000)
    left=await S.evaluate("JSON.parse(localStorage.getItem('mockdb')).invites.length"); print('invites left:', left); assert left==0
    # Add-me link
    code=await A.evaluate("(async()=>{const c=window.supabase.createClient();return (await c.rpc('my_profile')).data.friend_code})()")
    X=await page(ctx,390,844,'Saad2'); await X.goto(BASE+'#/login'); await X.wait_for_selector('#af'); await X.fill('#ae','saad@example.com'); await X.fill('#ap','secret123'); await X.click('#ab'); await X.wait_for_selector('.menu')
    await X.goto(BASE+'#/add/'+code); await X.wait_for_selector('#aa'); await shot(X,'f8-add-link-phone.png')
    await X.click('#aa'); await X.wait_for_selector('#fpage'); await X.wait_for_selector('#fsent:not([hidden])')
    # More menu: remove friend
    await A.goto(BASE+'#/friends'); await A.reload(); await A.wait_for_selector('#freq:not([hidden])'); await A.click('#ffr [data-act="more"]'); await A.wait_for_selector('#fr')
    await shot(A,'f9-friend-menu-phone.png')
    await A.click('#fr'); await A.click('#fr'); await A.wait_for_selector('#fr', state='detached'); await A.wait_for_timeout(600)
    assert await A.query_selector('#ffr .prow[data-n="Sara Khan"]') is None
    await b.close()
  print('ERRORS:', errs if errs else 'none')
asyncio.run(main())
