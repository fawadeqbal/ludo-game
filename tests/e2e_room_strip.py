# The room strip and the room chat, with the stand-in backend: run `python3 -m http.server 8765` in the repo root,
# then `python3 tests/e2e_room_strip.py`. Ali and Sara play each game on phones. The strip with chat, voice and
# emotes sits between the players and the board (nothing floats over the board), emotes show up in the strip,
# and the chat is a short sheet that the pawns don't draw over.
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
async def shot(p, name, wait=300):
  await p.bring_to_front(); await p.wait_for_timeout(wait); await p.screenshot(path=OUT+name); print('shot', name)
RECT="s=>{const e=document.querySelector(s);if(!e)return null;const r=e.getBoundingClientRect();return {t:r.top,b:r.bottom,l:r.left,r:r.right}}"
async def rect(p, sel): return await p.evaluate(f"({RECT})({sel!r})")
async def layout(p, board, game):
  st=await rect(p,'#strip'); rs=await rect(p,'#rstrip'); bd=await rect(p,board)
  check(rs is not None and rs['b']-rs['t']>30, f'{game}: the room strip is on screen')
  if rs and st and bd: check(st['b']<=rs['t']+1 and rs['b']<=bd['t']+1, f'{game}: strip sits between the players and the board ({st["b"]:.0f} ≤ {rs["t"]:.0f}–{rs["b"]:.0f} ≤ {bd["t"]:.0f})')
  check(await p.locator('#rbar').count()==0, f'{game}: no floating pill')
  check(await p.locator(f'{board} #wct').count()==0, f'{game}: no watcher banner on the board')
async def room(A, S, game, name):
  await A.goto(BASE+'#/new/'+game); await A.wait_for_selector('#nf'); await A.fill('#rn', name)
  await A.click('#cb'); await A.wait_for_selector('.codebig'); code=(await A.inner_text('.codebig')).strip()
  await S.goto(BASE+'#/join/'+code); await S.wait_for_selector('#jb'); await S.click('#jb'); await S.wait_for_selector('.codebig')
  await A.wait_for_function("document.querySelectorAll('.plist li:not(.ghost)').length===2", timeout=8000)
async def main():
  os.makedirs(OUT, exist_ok=True)
  async with async_playwright() as pw:
    b=await pw.chromium.launch(**({'executable_path': os.environ['CHROME']} if os.environ.get('CHROME') else {}),
      args=['--no-sandbox','--use-fake-ui-for-media-stream','--use-fake-device-for-media-stream','--autoplay-policy=no-user-gesture-required'])
    ctx=await b.new_context(device_scale_factor=2, has_touch=True, is_mobile=True, permissions=['microphone'])
    await ctx.route('**/supabase.js', lambda r: r.fulfill(body=MOCK, content_type='application/javascript'))
    await ctx.route('**/js/config.js', lambda r: r.fulfill(body=CFG, content_type='application/javascript'))
    A=await page(ctx,'Ali'); S=await page(ctx,'Sara')
    await A.goto(BASE); await signup(A,'Ali','ali@example.com'); await A.wait_for_selector('.menu')
    await S.goto(BASE); await signup(S,'Sara Khan','sara@example.com'); await S.wait_for_selector('.menu')

    # Snakes and ladders: the strip, voice, an emote, the chat
    await room(A, S, 'snakes', 'Snakes night')
    await A.wait_for_selector('#rstrip.page [data-a=chat]'); check(True, 'lobby has the strip under the top bar')
    await shot(A,'r0-lobby-strip-phone.png', 500)
    await A.click('#st'); await A.wait_for_selector('.skboard'); await S.wait_for_selector('.skboard', timeout=8000)
    await A.wait_for_timeout(2200)
    await layout(A, '#skboard', 'snakes')
    check(await A.locator('#rstrip.page').count()==0, 'snakes: the lobby strip is gone in the game')
    check(await A.locator('.gbar #gem').count()==0 and await A.locator('#rstrip #gem').count()==1, 'snakes: the emote button moved from the top bar to the strip')
    await shot(A,'r1-strip-snakes-phone.png')
    for X in (A,S):
      await X.bring_to_front(); await X.click('#rsl [data-a=join]')
      try: await X.wait_for_selector('#rsl [data-a=mute]', timeout=10000)
      except Exception: pass
    in_call=await A.locator('#rsl [data-a=mute]').count()==1
    check(in_call, 'voice: mic, speaker and leave show in the strip')
    if in_call:
      try: await A.wait_for_function("document.querySelectorAll('#rsl .vp:not(.vwait)').length===2", timeout=12000)
      except Exception: pass
      rs=await rect(A,'#rstrip'); bd=await rect(A,'#skboard')
      check(rs['b']<=bd['t']+1, 'voice: the strip still sits above the board')
      w=await A.evaluate("document.querySelector('#rstrip').scrollWidth<=document.querySelector('#rstrip').clientWidth+1")
      check(w, 'voice: everything fits in the strip on a 390px phone')
      await shot(A,'r2-strip-in-voice-phone.png', 600)
    # Sara sends an emote: Ali sees it in the strip, not on the board
    await S.bring_to_front(); await S.click('#gem'); await S.wait_for_selector('.emoe button'); await S.click('.emoe button >> nth=1')
    await A.bring_to_front(); await A.wait_for_selector('#rsfx .rsc', timeout=6000)
    c=await rect(A,'#rsfx .rsc'); rs=await rect(A,'#rstrip'); bd=await rect(A,'#skboard')
    check(c['t']>=rs['t'] and c['b']<=rs['b'] and c['b']<=bd['t'], 'emote shows inside the strip, above the board')
    await shot(A,'r3-emote-in-strip-phone.png', 150)
    # Chat: a few messages from both, then the short sheet
    await S.bring_to_front(); await S.click('#rsl [data-a=chat]'); await S.wait_for_selector('#chati')
    for t in ['Good luck!', 'That ladder though', 'Your turn Ali']:
      await S.fill('#chati', t); await S.click('#chatf .btn'); await S.wait_for_timeout(250)
    await S.click('.chats .emotes [data-e]'); await S.wait_for_timeout(200)
    await S.click('.overlay .x')
    await A.bring_to_front(); await A.wait_for_selector('#rsl .badge', timeout=6000); check(True, 'unread count shows on the chat button')
    await A.click('#rsl [data-a=chat]'); await A.wait_for_selector('#chatl li:not(.hint)')
    await A.fill('#chati', 'Thanks, you too'); await A.click('#chatf .btn'); await A.wait_for_timeout(400)
    await A.evaluate("document.activeElement.blur()")
    sh=await rect(A,'.sheetm.chats'); bd=await rect(A,'#skboard')
    check(sh['t']>bd['t']+(bd['b']-bd['t'])*.3, f'chat sheet leaves most of the board in view (sheet top {sh["t"]:.0f}, board {bd["t"]:.0f}–{bd["b"]:.0f})')
    names=await A.eval_on_selector_all('#chatl .cb small', 'e=>e.map(x=>x.textContent)')
    check('Sara Khan' in names and 'You' in names, f'messages show who sent them: {names}')
    one=await A.evaluate("(()=>{const e=document.querySelector('.chats .emotes');return e.scrollHeight<=e.clientHeight+2&&e.scrollWidth>e.clientWidth})()")
    check(one, 'emojis are one row that scrolls sideways')
    last=await A.evaluate("document.querySelector('.chats .emotes').lastElementChild.textContent")
    check(last.strip()=='Stickers', 'Stickers is at the end of the emoji row')
    # Pawns under the sheet are covered by it
    cov=await A.evaluate("""(()=>{const s=document.querySelector('.sheetm.chats').getBoundingClientRect();let under=0,bad=0;
      for(const p of document.querySelectorAll('.pawn')){const r=p.getBoundingClientRect(),x=r.left+r.width/2,y=r.top+r.height/2;
        if(y>s.top&&y<s.bottom&&x>s.left&&x<s.right){under++;const e=document.elementFromPoint(x,y);if(!e||!e.closest('.overlay'))bad++;}}
      return [under,bad]})()""")
    check(cov[0]>0 and cov[1]==0, f'pawns under the chat sheet are hidden by it (under {cov[0]}, showing through {cov[1]})')
    await shot(A,'r4-chat-sheet-phone.png', 300)
    await A.click('#stkt'); await A.wait_for_selector('#stks:not([hidden])'); await shot(A,'r5-chat-stickers-phone.png', 300)
    await A.click('.overlay .x')
    for X in (A,S):
      await X.bring_to_front()
      if await X.locator('#rsl [data-a=leave]').count(): await X.click('#rsl [data-a=leave]')

    # Dice game and carrom, with two more players (Ali and Sara are still at the snakes table)
    A=await page(ctx,'Omar'); S=await page(ctx,'Hina')
    await A.goto(BASE); await signup(A,'Omar','omar@example.com'); await A.wait_for_selector('.menu')
    await S.goto(BASE); await signup(S,'Hina','hina@example.com'); await S.wait_for_selector('.menu')
    await room(A, S, 'double_six', 'Dice night')
    await A.click('#st'); await A.wait_for_selector('#tbl'); await A.wait_for_timeout(2300)
    await layout(A, '#tbl', 'dice')
    await shot(A,'r6-strip-dice-phone.png')

    # Carrom
    A=await page(ctx,'Zain'); S=await page(ctx,'Ayesha')
    await A.goto(BASE); await signup(A,'Zain','zain@example.com'); await A.wait_for_selector('.menu')
    await S.goto(BASE); await signup(S,'Ayesha','ayesha@example.com'); await S.wait_for_selector('.menu')
    await room(A, S, 'carrom', 'Carrom night')
    await A.click('#st'); await A.wait_for_selector('.cmboard'); await A.wait_for_timeout(2000)
    await layout(A, '#cmboard', 'carrom')
    await shot(A,'r7-strip-carrom-phone.png')

    # Practice against the computer: nothing to chat about, so no empty strip
    A=await page(ctx,'Bilal'); await A.goto(BASE); await signup(A,'Bilal','bilal@example.com'); await A.wait_for_selector('.menu')
    await A.goto(BASE+'#/cpu'); await A.wait_for_selector('.cpug'); await A.click('.cpug [data-g="snakes"]'); await A.click('#cs'); await A.wait_for_selector('.skboard')
    await A.wait_for_timeout(800)
    vis=await A.evaluate("(()=>{const e=document.querySelector('#rstrip');return !!e&&getComputedStyle(e).display!=='none'})()")
    check(not vis, 'practice game: the empty strip is hidden')
    print('errors:', errs[:8]); print('fails:', fails)
    await b.close()
  if fails or errs: raise SystemExit(1)
asyncio.run(main())
