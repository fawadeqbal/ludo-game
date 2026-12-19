# Watching tournament matches live, with the stand-in backend: run `python3 -m http.server 8765` in the repo root,
# then `python3 tests/e2e_watch.py`. Four players on phones: two play a semi-final while the other two watch it,
# see every roll, send cheers that float up on the players' screens, and see the result.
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
  await p.wait_for_selector('#af'); await p.wait_for_timeout(900); await p.fill('#ae', email); await p.click('#ab'); await p.fill('#ac', '123456'); await p.fill('#nmn', name); await p.click('#nmb')
async def shot(p, name, full=False, wait=500):
  await p.bring_to_front(); await p.wait_for_timeout(wait); await p.screenshot(path=OUT+name, full_page=full); print('shot', name)
async def main():
  os.makedirs(OUT, exist_ok=True)
  async with async_playwright() as pw:
    b=await pw.chromium.launch(**({'executable_path': os.environ['CHROME']} if os.environ.get('CHROME') else {}), args=['--no-sandbox'])
    ctx=await b.new_context(device_scale_factor=2, has_touch=True, is_mobile=True)
    await ctx.route('**/supabase.js', lambda r: r.fulfill(body=MOCK, content_type='application/javascript'))
    await ctx.route('**/js/config.js', lambda r: r.fulfill(body=CFG, content_type='application/javascript'))
    A=await page(ctx,'Ali')
    await A.goto(BASE); await signup(A,'Ali','ali@example.com'); await A.wait_for_selector('.menu')
    await A.click('.mbtn.cup'); await A.wait_for_selector('.tempty'); await A.click('.tempty a.btn'); await A.click('a[href="#/tnew/double_six"]'); await A.wait_for_selector('#tf')
    await A.fill('#tn','Watch Party Cup'); await A.click('#rcz'); await A.wait_for_selector('#rsx'); await A.click('#rsx [data-res="1"]'); await A.click('#rsv'); await A.click('[data-max="8"]')
    await A.click('#cb'); await A.wait_for_selector('.codebig'); code=(await A.inner_text('.codebig')).strip()
    P={'Ali':A}
    for nm in ['Sara','Omar','Dina']:
      p=await page(ctx,nm); P[nm]=p
      await p.goto(BASE+'#/t/'+code); await signup(p,nm,nm.lower()+'@example.com'); await p.wait_for_selector('#jb'); await p.click('#jb'); await p.wait_for_selector('.codebig')
    await A.wait_for_function("document.querySelectorAll('.plist li:not(.ghost)').length===4", timeout=8000)
    await A.evaluate("window.__order=['Ali','Sara','Omar','Dina']")
    await A.click('#ts'); await A.wait_for_selector('#pm', timeout=8000)
    opp=await A.evaluate("[...document.querySelectorAll('.mymatch .vsp b')].map(x=>x.textContent).find(t=>t!=='You')")
    X=P[opp]; W1n,W2n=[n for n in ['Sara','Omar','Dina'] if n!=opp]; W1,W2=P[W1n],P[W2n]
    print('match: Ali v', opp, '| watching:', W1n, W2n)
    # Ali opens the match room; a watcher finds it on the bracket and waits in the room
    await A.click('#pm'); await A.wait_for_selector('.mlobby')
    await W1.wait_for_selector('.bm.act:not(.mine)', timeout=8000)
    await W1.click('.bm.act:not(.mine) >> nth=0'); await W1.wait_for_selector('.watchb')
    await shot(W1,'w1-sheet-wait-phone.png', wait=600)
    await W1.click('.watchb'); await W1.wait_for_selector('.mlobby', timeout=8000)
    check(await W1.locator('#st').count()==0, 'watcher has no Start button')
    check('Waiting for' in await W1.inner_text('.mlobby .waiting'), 'watcher lobby says it is waiting for the players')
    await A.wait_for_function("document.querySelector('#wct') && !document.querySelector('#wct').hidden", timeout=8000)
    t=await A.inner_text('#wct'); check(W1n in t and 'watching' in t, f'Ali sees who is watching in the lobby: "{t}"')
    tt=await A.evaluate("document.querySelector('#toast').textContent"); print('toast:', tt)
    check(W1n+' is watching' in tt, 'Ali gets a toast when a watcher arrives')
    await shot(W1,'w2-watch-lobby-phone.png', wait=600)
    # The opponent starts; the watcher's screen turns into the live game
    await X.click('#pm'); await X.wait_for_selector('.mlobby'); await X.click('#st')
    await W1.wait_for_function("document.querySelector('.mlobby .waiting') && document.querySelector('.mlobby .waiting').textContent.includes('is ready')", timeout=8000)
    check(await W1.locator('.gs').count()==0, 'one player ready: the watcher still waits')
    await A.wait_for_selector('.mlobby #st', timeout=8000); await A.click('#st')
    await W1.wait_for_selector('.gs', timeout=8000); await W1.wait_for_timeout(2400)
    check(await W1.locator('#roll').count()==0, 'watcher has no Roll button')
    check(await W1.locator('.cheers button').count()==5, 'watcher has 5 cheer buttons')
    check('Watching live' in await W1.inner_text('.gt span'), 'watcher header says Watching live')
    # The other watcher sees the match on the tournament page and the home screen
    await W2.goto(BASE+'#/t/'+code); await W2.wait_for_selector('.livenow', timeout=8000)
    await shot(W2,'w3-live-now-phone.png', wait=900)
    await W2.goto(BASE+'#/'); await W2.wait_for_selector('.contc.livec', timeout=8000)
    await shot(W2,'w4-home-live-phone.png', wait=900)
    await W2.click('.contc.livec'); await W2.wait_for_selector('.gs', timeout=8000)
    # Play the match: each roll shows on the watchers' phones
    seq={"Ali":[[6,6],[4,3]], opp:[[2,1]]}
    saw_chain=False; cheered=False; n=0
    while n<12:
      n+=1
      who=None
      for nm,p in [('Ali',A),(opp,X)]:
        if await p.locator('#roll:not([disabled])').count(): who=nm; break
      if not who:
        if await A.locator('.podium').count(): break
        await A.wait_for_timeout(400); continue
      p=P[who]; d=seq[who].pop(0) if seq[who] else [1,2]
      await p.evaluate(f"window.__force.push(...{d})"); await p.click('#roll')
      await W1.wait_for_timeout(1700)
      if d==[6,6]:
        await W1.wait_for_function("document.querySelector('#chain') && document.querySelector('#chain').textContent.includes('6')", timeout=6000)
        saw_chain=True; await shot(W1,'w5-watching-double-six-phone.png', wait=0)
      if not cheered and who=='Ali' and d==[4,3]:
        for e in ['🔥','👏','😮']:
          await W1.click(f'[data-cheer="{e}"]'); await W1.wait_for_timeout(550)
        await W2.click('[data-cheer="🍀"]')
        await A.wait_for_selector('#rsfx .rsc.cheerc', timeout=5000); cheered=True
        await A.wait_for_timeout(600); await shot(A,'w6-player-sees-cheers-phone.png', wait=0)
        t=await A.inner_text('#wct'); check(W1n in t and W2n in t, f'Ali sees both watchers by name: "{t}"')
        await A.click('#wct'); await A.wait_for_selector('.wlist li')
        names=await A.eval_on_selector_all('.wlist li > span:last-child', 'els=>els.map(e=>e.textContent.trim())')
        check(sorted(names)==sorted([W1n,W2n]), f'tapping it lists who is watching: {names}')
        await shot(A,'w9-who-is-watching-phone.png', wait=300)
        await A.click('.sheetm .x'); await A.wait_for_timeout(300)
        await shot(W1,'w7-watcher-cheering-phone.png', wait=200)
      await W1.wait_for_timeout(600)
    check(saw_chain, 'watcher saw the double six chain')
    check(cheered, "cheers reached the player's screen")
    # Tapping the dice does nothing for a watcher
    await W1.wait_for_selector('.podium', timeout=10000)
    t=await W1.inner_text('.card.mid h2'); s=await W1.inner_text('.card.mid .lead')
    print('watcher result:', t, '|', s)
    check('goes through' in t and s.startswith('Beat'), 'watcher sees who went through and the score')
    check(await W1.locator('#rp').count()==0, 'watcher has no Replay button')
    await shot(W1,'w8-watcher-result-phone.png', wait=700)
    # The watched room is not "your" room
    await W1.goto(BASE+'#/rooms'); await W1.wait_for_selector('#rl .empty, #rl .room', timeout=8000)
    check('Watch Party Cup' not in await W1.inner_text('#rl'), "the match is not listed in the watcher's rooms")
    await W2.goto(BASE+'#/'); await W2.wait_for_selector('.menu'); await W2.wait_for_timeout(1200)
    check(await W2.locator('.contc:not(.livec):not(.cupc)').count()==0, 'no Continue card for a match you only watched')
    print('ERRORS:', errs or 'none'); print('FAILS:', fails or 'none')
    await b.close()
asyncio.run(main())
