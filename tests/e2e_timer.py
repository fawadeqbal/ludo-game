# Roll timer with the stand-in backend: run `python3 -m http.server 8765` in the repo root, then `python3 tests/e2e_timer.py`.
# Ali and Sara play with a 10 second timer. Ali lets the clock run out and the dice roll for him.
# Then Sara closes the app on her turn, and Ali's phone gets the server to roll for her, so the game still ends.
import asyncio, os, json, time
from playwright.async_api import async_playwright
OUT=os.environ.get('OUT','docs/screenshots/')
BASE='http://localhost:8765/index.html'
MOCK=open(os.path.join(os.path.dirname(__file__),'mock-supabase.js')).read()
CFG="window.GAME_NIGHT_CONFIG={supabaseUrl:'https://example.supabase.co',supabaseKey:'test'};"
SEED = r"""async () => {
  localStorage.clear();
  localStorage.setItem('mocktimer', 'on');
  const c = window.supabase.createClient();
  const U = ['Ali', 'Sara'].map(n => ({id: crypto.randomUUID(), email: n.toLowerCase() + '@example.com', user_metadata: {name: n}}));
  localStorage.setItem('mockdb', JSON.stringify({users: U.map(u => ({id: u.id, email: u.email, password: 'secret123', name: u.user_metadata.name})), rooms: [], players: [], events: [], seq: 1}));
  const as = u => sessionStorage.setItem('mockuser', JSON.stringify(u));
  const rpc = async (u, n, a) => { as(u); const r = await c.rpc(n, a); if (r.error) throw new Error(n + ': ' + r.error.message); return r.data; };
  const [A, S] = U;
  const code = await rpc(A, 'room_create', {p_game: 'double_six', p_name: 'Quick dice', p_rules: {dice: 2, results: 1, timer: 10}});
  await rpc(S, 'room_join', {p_code: code});
  return {code, A, S};
}"""
errs=[]; fails=[]
def check(ok, what):
  print(('ok   ' if ok else 'FAIL ')+what)
  if not ok: fails.append(what)
async def shot(p, name, full=False, wait=0):
  await p.bring_to_front(); await p.wait_for_timeout(wait); await p.screenshot(path=OUT+name, full_page=full); print('shot', name)
async def page(ctx, tag):
  p=await ctx.new_page(); await p.set_viewport_size({'width':390,'height':844})
  p.on('pageerror', lambda e: errs.append(f'{tag}: {e}'))
  p.on('console', lambda m: m.type=='error' and errs.append(f'{tag} console: {m.text}'))
  return p
async def main():
  os.makedirs(OUT, exist_ok=True)
  async with async_playwright() as pw:
    b=await pw.chromium.launch(**({'executable_path': os.environ['CHROME']} if os.environ.get('CHROME') else {}), args=['--no-sandbox'])
    ctx=await b.new_context(device_scale_factor=2, has_touch=True, is_mobile=True)
    await ctx.route('**/supabase.js', lambda r: r.fulfill(body=MOCK, content_type='application/javascript'))
    await ctx.route('**/js/config.js', lambda r: r.fulfill(body=CFG, content_type='application/javascript'))
    A=await page(ctx,'Ali')
    await A.goto(BASE+'#/'); await A.wait_for_timeout(400)
    S0=await A.evaluate(SEED); code=S0['code']; print('room', code)
    await A.evaluate(f"sessionStorage.setItem('mockuser', JSON.stringify({json.dumps(S0['A'])}))")
    await A.goto(BASE+'#/room/'+code); await A.reload(); await A.wait_for_selector('#lrcz', timeout=8000); await A.click('#lrcz'); await A.wait_for_selector('#rsx [data-timer]')
    check(await A.get_attribute('#rsx [data-timer="10"]', 'aria-pressed')=='true', 'the room rules show the 10 second timer')
    await A.locator('[data-timer]').first.scroll_into_view_if_needed()
    await shot(A,'tm1-rules-timer-phone.png', wait=300)
    await A.keyboard.press('Escape')
    S=await page(ctx,'Sara')
    await S.goto(BASE+'#/'); await S.wait_for_timeout(300)
    await S.evaluate(f"sessionStorage.setItem('mockuser', JSON.stringify({json.dumps(S0['S'])}))")
    await S.goto(BASE+'#/room/'+code); await S.reload(); await S.wait_for_selector('.codebig', timeout=8000)
    check('10s timer' in await S.inner_text('body'), "Sara's lobby shows the timer in the rules")
    # Ali starts and does not roll
    await A.click('#st'); await A.wait_for_selector('#roll', timeout=8000); await S.wait_for_selector('.gs', timeout=8000)
    await A.wait_for_selector('#tmr:not([hidden])', timeout=4000); await S.wait_for_selector('#tmr:not([hidden])', timeout=4000)
    check(int(await A.inner_text('#tms')) in range(8,11), 'Ali sees the countdown')
    check(await A.locator('#rring.on').count()==1, "a ring runs around Ali's Roll button")
    await A.wait_for_timeout(2500)
    await shot(A,'tm2-countdown-your-turn-phone.png'); await shot(S,'tm3-countdown-waiting-phone.png')
    await A.wait_for_selector('#tmr.low', timeout=9000)
    check(await A.locator('#rring.low').count()==1, 'the last 5 seconds turn red')
    await shot(A,'tm4-hurry-phone.png', wait=400)
    await A.evaluate("window.__force.push(3,4)")
    t0=time.time()
    await A.wait_for_function("document.querySelector('#msg') && document.querySelector('#msg').textContent.includes('rolled for you')", timeout=12000)
    print('auto roll after the low warning: %.1fs' % (time.time()-t0))
    await shot(A,'tm5-auto-rolled-phone.png', wait=200)
    await S.wait_for_function("document.querySelector('#msg') && document.querySelector('#msg').textContent.includes('auto roll')", timeout=6000)
    check(True, 'Sara sees that Ali was auto rolled')
    ev=await A.evaluate("JSON.parse(localStorage.getItem('mockdb')).events.filter(e=>e.kind==='roll')")
    check(len(ev)==1 and ev[0]['data']['auto'] and ev[0]['data']['value']==7, 'one roll, marked auto, 3+4=7')
    # Sara's turn: she closes the game. Ali's phone gets the server to roll for her once time is up.
    await S.wait_for_selector('#roll', timeout=8000)
    await S.goto(BASE+'#/'); await S.wait_for_selector('.menu', timeout=8000)
    await A.evaluate("window.__force.push(2,2)")
    t0=time.time()
    await A.wait_for_selector('.podium', timeout=25000)
    print('game ended %.1fs after Sara left' % (time.time()-t0))
    ev=await A.evaluate("JSON.parse(localStorage.getItem('mockdb')).events.filter(e=>e.kind==='roll')")
    check(len(ev)==2 and ev[1]['data']['auto'] and ev[1]['data']['name']=='Sara' and ev[1]['data']['value']==4, "Sara's roll was made for her: 2+2=4")
    await shot(A,'tm6-result-after-auto-phone.png', wait=1500)
    check(await A.locator('.podium .pod').count()==2, 'the game finished with both players')
    print('ERRORS:', errs or 'none'); print('FAILS:', fails or 'none')
    await b.close()
asyncio.run(main())
