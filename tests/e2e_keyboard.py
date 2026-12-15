# The room chat with a phone keyboard, with the stand-in backend: run `python3 -m http.server 8765` in the repo root,
# then `python3 tests/e2e_keyboard.py`. iPhone browsers (Safari, and Chrome, which is WebKit there) don't shrink the
# page for the keyboard: the visible part of the screen gets shorter and slides up in an animation, and only says
# where it ended. This stands in a visualViewport that behaves like that, and checks that the chat box stays put on
# screen while the keyboard opens and while you type (no bouncing), and stays above the keyboard.
import asyncio, os
from playwright.async_api import async_playwright
OUT=os.environ.get('OUT','docs/screenshots/')
BASE='http://localhost:8765/index.html'
MOCK=open(os.path.join(os.path.dirname(__file__),'mock-supabase.js')).read()
CFG="window.GAME_NIGHT_CONFIG={supabaseUrl:'https://example.supabase.co',supabaseKey:'test'};"
# An iPhone-like visual viewport. __kb(kbHeight, pan, ms): the height changes and 'resize' fires at once, then the
# screen slides by `pan` over `ms` with no events, and 'scroll' fires at the end. __shot() shows what the phone shows.
FAKE_VV="""(()=>{const vv=new EventTarget();let h=innerHeight,t=0;
Object.defineProperties(vv,{height:{get:()=>h},offsetTop:{get:()=>t},width:{get:()=>innerWidth},offsetLeft:{get:()=>0},pageTop:{get:()=>t+scrollY},pageLeft:{get:()=>0},scale:{get:()=>1}});
Object.defineProperty(window,'visualViewport',{get:()=>vv,configurable:true});
window.__kb=(kb,pan,ms)=>new Promise(res=>{h=innerHeight-kb;vv.dispatchEvent(new Event('resize'));const t0=t,s=performance.now();
  const f=n=>{const k=Math.min(1,(n-s)/ms);t=Math.round(t0+(pan-t0)*(1-Math.pow(1-k,3)));if(k<1)requestAnimationFrame(f);else{vv.dispatchEvent(new Event('scroll'));res();}};requestAnimationFrame(f);});
window.__bar=d=>{h+=d;vv.dispatchEvent(new Event('resize'));};
// Where an element is on the phone's glass: iPhone draws fixed things relative to the page, so the slide moves them.
window.__glass=sel=>{const r=document.querySelector(sel).getBoundingClientRect();return {t:r.top-t,b:r.bottom-t};};
window.__track=(sel,ms)=>new Promise(res=>{const out=[],s=performance.now();const f=n=>{out.push(__glass(sel).t);if(n-s<ms)requestAnimationFrame(f);else res(out);};requestAnimationFrame(f);});
window.__vvnow=()=>({h,t});
})();"""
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
def jumps(xs): return max([abs(b-a) for a,b in zip(xs,xs[1:])] or [0])
async def main():
  os.makedirs(OUT, exist_ok=True)
  async with async_playwright() as pw:
    b=await pw.chromium.launch(**({'executable_path': os.environ['CHROME']} if os.environ.get('CHROME') else {}), args=['--no-sandbox'])
    ctx=await b.new_context(device_scale_factor=2, has_touch=True, is_mobile=True)
    await ctx.route('**/supabase.js', lambda r: r.fulfill(body=MOCK, content_type='application/javascript'))
    await ctx.route('**/js/config.js', lambda r: r.fulfill(body=CFG, content_type='application/javascript'))
    A=await page(ctx,'Ali'); S=await page(ctx,'Sara')
    await A.add_init_script(FAKE_VV)
    # An installed app on iPhone: the status bar and home bar take room at the top and bottom (safe areas).
    await A.add_init_script("addEventListener('DOMContentLoaded',()=>{const s=document.createElement('style');s.textContent='.overlay{padding-top:47px!important}';document.head.append(s)})")
    await A.goto(BASE); await signup(A,'Ali','ali@example.com'); await A.wait_for_selector('.menu')
    await S.goto(BASE); await signup(S,'Sara Khan','sara@example.com'); await S.wait_for_selector('.menu')
    await A.goto(BASE+'#/new/snakes'); await A.wait_for_selector('#nf'); await A.fill('#rn', "Meray's room")
    await A.click('#cb'); await A.wait_for_selector('.codebig'); code=(await A.inner_text('.codebig')).strip()
    await S.goto(BASE+'#/join/'+code); await S.wait_for_selector('#jb'); await S.click('#jb'); await S.wait_for_selector('.codebig')
    await A.wait_for_function("document.querySelectorAll('.plist li:not(.ghost)').length===2", timeout=8000)
    await A.bring_to_front(); await A.click('#st'); await A.wait_for_selector('.skboard'); await A.wait_for_timeout(2200)
    await S.bring_to_front(); await S.click('#rsl [data-a=chat]'); await S.wait_for_selector('#chati')
    for t in ['Good luck!', 'That ladder though']:
      await S.fill('#chati', t); await S.click('#chatf .btn'); await S.wait_for_timeout(250)

    await A.bring_to_front(); await A.click('#rsl [data-a=chat]'); await A.wait_for_selector('#chatl li:not(.hint)'); await A.wait_for_timeout(500)
    before=await A.evaluate("__glass('#chati')")
    # Tap the box: the keyboard (336px with the suggestion bar) opens and the screen slides up 300px.
    await A.focus('#chati')
    track=asyncio.ensure_future(A.evaluate("__track('#chati',900)"))
    await A.evaluate("__kb(336,300,350)")
    ys=await track; await A.wait_for_timeout(200)
    vv=await A.evaluate("__vvnow()"); g=await A.evaluate("__glass('#chati')"); sh=await A.evaluate("__glass('.sheetm.chats')")
    check(g['b']<=vv['h']-6 and g['t']>0, f'the chat box is above the keyboard (box {g["t"]:.0f}–{g["b"]:.0f}, keyboard from {vv["h"]})')
    check(sh['t']>=0, f'the chat sheet top is on screen ({sh["t"]:.0f})')
    j=jumps(ys[2:])
    check(j<=40, f'the chat box doesn\'t jump while the keyboard slides in (biggest step {j:.0f}px)')
    settle=ys[-1]; dip=max(abs(y-settle) for y in ys[len(ys)//2:])
    check(dip<=2, f'no bounce after it lands (moves {dip:.0f}px after halfway)')
    await A.screenshot(path=OUT+'k1-chat-keyboard-open-phone.png', clip={'x':0,'y':vv['t'],'width':390,'height':vv['h']}); print('shot k1-chat-keyboard-open-phone.png')

    # Typing: the suggestion bar comes and goes, letters go in, a message arrives. The sheet mustn't replay its
    # slide-in or change size because of a new message.
    h0=(await A.evaluate("__glass('.sheetm.chats')"))
    track=asyncio.ensure_future(A.evaluate("__track('#chati',1400)"))
    for i,ch in enumerate('Hey Meray'):
      await A.keyboard.type(ch); await A.wait_for_timeout(60)
      if i in (2,6): await A.evaluate("__bar(-1)"); await A.wait_for_timeout(30); await A.evaluate("__bar(1)")
    await S.bring_to_front(); await S.fill('#chati','Your turn'); await S.click('#chatf .btn'); await A.bring_to_front()
    await A.wait_for_function("[...document.querySelectorAll('#chatl .cb')].some(e=>e.textContent.includes('Your turn'))", timeout=6000)
    ys=await track
    anim=await A.evaluate("document.querySelector('.sheetm.chats').getAnimations().length")
    check(anim==0, 'the sheet does not replay its slide-in while typing')
    j=jumps(ys)
    check(j<=2, f'the chat box stays still while typing and when a message arrives (biggest step {j:.0f}px)')
    h1=(await A.evaluate("__glass('.sheetm.chats')"))
    check(abs((h1['b']-h1['t'])-(h0['b']-h0['t']))<=1, 'a new message doesn\'t resize the sheet')
    check(await A.input_value('#chati')=='Hey Meray', 'what you typed is still there')
    vv=await A.evaluate("__vvnow()"); await A.screenshot(path=OUT+'k2-chat-typing-phone.png', clip={'x':0,'y':vv['t'],'width':390,'height':vv['h']}); print('shot k2-chat-typing-phone.png')

    # Send it: the box keeps the keyboard, the message shows.
    await A.click('#chatf .btn'); await A.wait_for_timeout(400)
    check(await A.evaluate("document.activeElement.id")=='chati', 'after Send the keyboard stays for the next message')
    # Keyboard closes: the sheet goes back to its short size at the bottom.
    await A.evaluate("document.activeElement.blur()"); await A.evaluate("__kb(0,0,300)"); await A.wait_for_timeout(300)
    check(not await A.evaluate("document.documentElement.classList.contains('kb')"), 'keyboard gone: the sheet is short again')
    sh=await A.evaluate("__glass('.sheetm.chats')")
    check(sh['b']>=800, f'the sheet sits at the bottom again ({sh["b"]:.0f})')
    cov=await A.evaluate("""(()=>{const s=document.querySelector('.sheetm.chats').getBoundingClientRect();let under=0,bad=0;
      for(const p of document.querySelectorAll('.pawn')){const r=p.getBoundingClientRect(),x=r.left+r.width/2,y=r.top+r.height/2;
        if(y>s.top&&y<s.bottom&&x>s.left&&x<s.right){under++;const e=document.elementFromPoint(x,y);if(!e||!e.closest('.overlay'))bad++;}}
      return [under,bad]})()""")
    check(cov[1]==0, f'no pawn draws over the chat sheet ({cov[0]} under it)')
    await A.screenshot(path=OUT+'k3-chat-keyboard-closed-phone.png'); print('shot k3-chat-keyboard-closed-phone.png')
    await A.click('.overlay .x'); await A.wait_for_timeout(300)
    check(await A.evaluate("scrollY")==0, 'closing the chat leaves the game where it was')

    # Android: Chrome there shrinks the page itself for the keyboard (interactive-widget=resizes-content).
    await S.bring_to_front(); await S.wait_for_selector('#chati'); await S.focus('#chati'); await S.set_viewport_size({'width':390,'height':500})
    await S.wait_for_timeout(500)
    r=await S.evaluate("(()=>{const r=document.querySelector('#chati').getBoundingClientRect(),s=document.querySelector('.sheetm.chats').getBoundingClientRect();return {b:r.bottom,st:s.top,kb:document.documentElement.classList.contains('kb'),h:innerHeight}})()")
    check(r['b']<=r['h']-6 and r['st']>=0 and r['kb'], f'Android: the chat box and sheet fit above the keyboard ({r})')
    await S.screenshot(path=OUT+'k4-chat-keyboard-android-phone.png'); print('shot k4-chat-keyboard-android-phone.png')
    await S.evaluate("document.activeElement.blur()"); await S.set_viewport_size({'width':390,'height':844}); await S.wait_for_timeout(400)
    check(not await S.evaluate("document.documentElement.classList.contains('kb')"), 'Android: keyboard gone, the sheet is short again')
    await b.close()
  print('errors:', errs); print('fails:', fails)
  if fails or errs: raise SystemExit(1)
asyncio.run(main())
