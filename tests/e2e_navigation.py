# Navigation: Back goes to the previous screen (arrow, phone button or swipe), deep links open the right tab,
# sheets close on Back, and every link in the app opens a screen that finishes loading.
# Run `python3 -m http.server 8765` in the repo root, then `python3 tests/e2e_navigation.py`.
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
  await p.wait_for_selector('#af'); await p.wait_for_timeout(900); await p.fill('#ae', email); await p.click('#ab'); await p.fill('#ac', '123456'); await p.fill('#nmn', name); await p.click('#nmb')
async def shot(p, name, wait=500):
  await p.bring_to_front(); await p.wait_for_timeout(wait); await p.screenshot(path=OUT+name); print('shot', name)
hash_=lambda p: p.evaluate('location.hash')
async def settle(p, ms=700): await p.wait_for_timeout(ms)
async def back_arrow(p): await p.click('.sbar .back'); await settle(p)
async def loaded(p):
  # Nothing still showing a loading placeholder.
  return await p.evaluate("!document.querySelector('#app .skel, #app .loading')")
async def main():
  os.makedirs(OUT, exist_ok=True)
  async with async_playwright() as pw:
    b=await pw.chromium.launch(**({'executable_path': os.environ['CHROME']} if os.environ.get('CHROME') else {}), args=['--no-sandbox'])
    ctx=await b.new_context(device_scale_factor=2, has_touch=True, is_mobile=True, service_workers='block')
    await ctx.route('**/supabase.js', lambda r: r.fulfill(body=MOCK, content_type='application/javascript'))
    await ctx.route('**/js/config.js', lambda r: r.fulfill(body=CFG, content_type='application/javascript'))
    A=await page(ctx,390,844,'Ali'); await A.goto(BASE); await signup(A,'Ali','ali@example.com'); await A.wait_for_selector('.menu'); await settle(A,1200)

    # 1. Profile > Daily tile: opens Activities on Daily, and it finishes loading.
    await A.click('#me'); await A.wait_for_selector('.psn, .prof, .page'); await settle(A)
    check(await hash_(A)=='#/profile', 'the player card opens the profile')
    await A.click('a[href="#/activities/daily"]'); await A.wait_for_selector('#actb .acts, #actb .card', timeout=6000); await settle(A)
    check(await hash_(A)=='#/activities/daily', f'Daily opens #/activities/daily ({await hash_(A)})')
    check(await loaded(A), 'Activities finished loading (no stuck placeholder)')
    await shot(A,'n1-daily-from-profile-phone.png')
    await back_arrow(A); check(await hash_(A)=='#/profile', f'the back arrow goes back to the profile, not home ({await hash_(A)})')

    # 2. Profile > Locker > Free coins daily > back > back > back
    await A.click('a[href="#/shop"]'); await A.wait_for_selector('#shopg'); await settle(A)
    await A.click('#shopg ~ .actions a[href="#/activities/daily"]'); await A.wait_for_selector('#actb .acts, #actb .card', timeout=6000); await settle(A)
    check(await loaded(A), '"Free coins daily" in the Locker opens a screen that finishes loading')
    await A.click('[data-t="weekly"]'); await settle(A,400)
    check(await hash_(A)=='#/activities/weekly', 'a tab changes the address, so the link opens that tab')
    await A.go_back(); await settle(A)
    check(await hash_(A)=='#/shop', f"the phone's Back goes to the Locker ({await hash_(A)})")
    await back_arrow(A); check(await hash_(A)=='#/profile', f'then the arrow goes to the profile ({await hash_(A)})')
    await back_arrow(A); check(await hash_(A) in ('', '#/'), f'then home ({await hash_(A)})')
    await A.go_forward(); await settle(A); check(await hash_(A)=='#/profile', 'Forward works too')
    await A.go_back(); await settle(A)

    # 3. Old #/daily links still work.
    await A.evaluate("location.hash='#/daily'"); await A.wait_for_selector('#actb .acts, #actb .card', timeout=6000); await settle(A)
    check(await hash_(A)=='#/activities/daily' and await loaded(A), 'an old #/daily link opens Activities and loads')
    await A.go_back(); await settle(A)

    # 4. Deep links: Activities on Milestones, Locker on Frames, Shop at Gems.
    await A.goto(BASE+'#/activities/milestones'); await A.wait_for_selector('#actb .acts, #actb .card', timeout=6000); await settle(A)
    sel=await A.evaluate("document.querySelector('[data-t=milestones]').getAttribute('aria-selected')"); check(sel=='true', 'a link to Milestones opens that tab')
    await A.goto(BASE+'#/shop/frame'); await A.wait_for_selector('#shopg'); await settle(A)
    sel=await A.evaluate("document.querySelector('[data-k=frame]').getAttribute('aria-selected')"); check(sel=='true', 'a link to the Locker frames opens that tab')

    # 5. A screen opened straight from a link (a fresh tab): its back arrow goes to the parent screen.
    async def fresh(h, sel):
      # A new page load in the same tab (a fresh tab would be signed out with the stand-in backend).
      await A.goto('about:blank'); await A.goto(BASE+h); await A.wait_for_selector(sel); await settle(A); return A
    P=await fresh('#/stash', '.stashp')
    await back_arrow(P); check(await hash_(P) in ('', '#/'), f'with no earlier screen, the arrow goes home ({await hash_(P)})')
    P=await fresh('#/lucky', '.luckyp')
    await back_arrow(P); check(await hash_(P)=='#/activities/daily', f'Lucky dice opened from a link goes up to Activities ({await hash_(P)})')

    # 6. Sheets: Back closes the sheet and stays on the screen.
    P=await fresh('#/', '.menu')
    await P.click('a[href="#/tournaments"]'); await P.wait_for_selector('#joinb'); await settle(P)
    await P.click('#joinb'); await P.wait_for_selector('.overlay'); await shot(P,'n2-join-sheet-phone.png')
    await P.go_back(); await settle(P)
    check(await P.evaluate("!document.querySelector('.overlay')") and await hash_(P)=='#/tournaments', "the phone's Back closes the sheet and stays on Tournaments")
    await P.go_back(); await settle(P); check(await hash_(P) in ('', '#/'), f'the next Back goes to the screen before ({await hash_(P)})')
    await P.go_forward(); await P.wait_for_selector('#joinb'); await settle(P)
    await P.click('#joinb'); await P.wait_for_selector('.overlay'); await P.click('.overlay .x'); await settle(P)
    check(await hash_(P)=='#/tournaments' and await P.evaluate("!document.querySelector('.overlay')"), 'closing with × stays on Tournaments')
    await P.go_back(); await settle(P); check(await hash_(P) in ('', '#/'), f'and leaves no extra Back step behind ({await hash_(P)})')
    # A link inside a sheet: Back from the new screen lands on the screen under the sheet.
    await P.go_forward(); await P.wait_for_selector('#joinb'); await settle(P)
    await P.click('#joinb'); await P.wait_for_selector('.overlay'); await P.fill('#jc', 'ABC123'); await P.press('#jc', 'Enter'); await settle(P, 1200)
    check((await hash_(P)).startswith('#/join/'), f'joining from the sheet opens the join screen ({await hash_(P)})')
    await back_arrow(P); check(await hash_(P)=='#/tournaments' and await P.evaluate("!document.querySelector('.overlay')"), f'and Back returns to Tournaments with no sheet ({await hash_(P)})')

    # 7. Every link in the app: collect them from each screen, open each one and check it finishes loading.
    await A.goto(BASE+'#/'); await A.wait_for_selector('.menu'); await settle(A)
    seen=set(); queue=['#/']; bad=[]
    skip=('#/login','#/reset','#/save','#/cpu/play')
    while queue and len(seen)<80:
      h=queue.pop(0)
      if h in seen: continue
      seen.add(h)
      await A.evaluate(f"location.hash={h!r}"); await settle(A,1400)
      if not await loaded(A): await settle(A,1500)
      ok=await loaded(A)
      if not ok: bad.append(h)
      links=await A.evaluate("[...document.querySelectorAll('#app a[href^=\"#/\"]')].map(a=>a.getAttribute('href'))")
      for l in links:
        if l not in seen and not l.startswith(skip) and not l.startswith('#/room/') and not l.startswith('#/watch/'): queue.append(l)
    print('checked', len(seen), 'screens:', ' '.join(sorted(seen)))
    check(not bad, f'every linked screen finishes loading ({", ".join(bad) or "all good"})')

    # Screenshots for the pull request: Profile > Locker > Daily and back.
    await A.goto(BASE+'#/'); await A.wait_for_selector('.menu'); await settle(A)
    await A.click('#me'); await settle(A); await shot(A,'n3-profile-phone.png')
    await A.click('a[href="#/shop"]'); await A.wait_for_selector('#shopg'); await A.evaluate("document.querySelector('#shopg ~ .actions').scrollIntoView({block:'center'})"); await shot(A,'n4-locker-free-coins-phone.png')
    await A.click('#shopg ~ .actions a[href="#/activities/daily"]'); await A.wait_for_selector('#actb .acts, #actb .card'); await shot(A,'n5-free-coins-daily-phone.png', 900)
    await back_arrow(A); await A.evaluate("scrollTo(0,0)"); await shot(A,'n6-back-to-locker-phone.png')

    print('errors:', errs[:8])
    check(not errs, 'no script errors')
    await b.close()
  print('\nFAILED:' if fails else '\nall passed', fails)
  if fails: raise SystemExit(1)
asyncio.run(main())
