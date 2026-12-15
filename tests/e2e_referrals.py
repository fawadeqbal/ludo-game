# Invite friends (referrals) and lucky boxes, with the stand-in backend:
# run `python3 -m http.server 8765` in the repo root, then `python3 tests/e2e_referrals.py`.
import asyncio, os, json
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
async def shot(p, name, full=False, wait=500):
  await p.bring_to_front(); await p.wait_for_timeout(wait); await p.screenshot(path=OUT+name, full_page=full); print('shot', name)
async def seed(p, js):
  await p.evaluate("(()=>{const db=JSON.parse(localStorage.mockdb);const me=JSON.parse(sessionStorage.mockuser).id;db.prog=db.prog||{};" + js + ";localStorage.mockdb=JSON.stringify(db)})()")
async def main():
  os.makedirs(OUT, exist_ok=True)
  async with async_playwright() as pw:
    b=await pw.chromium.launch(**({'executable_path': os.environ['CHROME']} if os.environ.get('CHROME') else {}), args=['--no-sandbox'])
    ctx=await b.new_context(device_scale_factor=2, has_touch=True, is_mobile=True, service_workers='block')
    await ctx.route('**/supabase.js', lambda r: r.fulfill(body=MOCK, content_type='application/javascript'))
    await ctx.route('**/js/config.js', lambda r: r.fulfill(body=CFG, content_type='application/javascript'))
    A=await page(ctx,390,844,'Ali'); await A.goto(BASE); await signup(A,'Ali','ali@example.com'); await A.wait_for_selector('.menu'); await A.wait_for_timeout(900)
    check(await A.locator('.refban').count()==1, 'home shows the invite banner')
    await shot(A,'r1-home-invite-banner-phone.png')
    # 1. Ali's invite screen: code, link, the three steps, nobody yet
    await A.goto(BASE+'#/invite'); await A.wait_for_selector('#rfc'); await A.wait_for_timeout(500)
    code=(await A.inner_text('#rfc')).strip(); check(len(code)==6, f'Ali has an invite code ({code})')
    t=await A.inner_text('#rfb'); check('How it works' in t and 'You get' in t and 'They get' in t and 'Nobody yet' in t, 'the invite screen shows the steps and an empty list')
    await shot(A,'r2-invite-phone.png')
    await A.evaluate("document.querySelector('.rfsteps').scrollIntoView({block:'start'})"); await shot(A,'r3-invite-steps-phone.png')
    # 2. Zara opens Ali's link, signs up and gets her welcome gift
    Z=await page(ctx,390,844,'Zara'); await Z.goto(BASE+'#/r/'+code); await Z.wait_for_selector('#af'); await Z.wait_for_timeout(700)
    t=await Z.inner_text('#af'); check('A friend invited you' in t and '500 coins' in t, 'the sign-in screen says a friend invited you')
    await shot(Z,'r4-invited-sign-in-phone.png')
    await signup(Z,'Zara','zara@example.com'); await Z.wait_for_selector('.rfland', timeout=8000); await Z.wait_for_timeout(700)
    t=await Z.inner_text('.rfland'); check('Ali' in t and 'friends now' in t, f'Zara lands on the welcome screen ({t[:60]!r})')
    await shot(Z,'r5-welcome-phone.png')
    await Z.goto(BASE+'#/stash'); await Z.wait_for_selector('.stl'); await Z.wait_for_timeout(300)
    t=await Z.inner_text('.stl'); check('Welcome gift' in t, 'the welcome gift waits in Zara\'s stash')
    await shot(Z,'r6-welcome-in-stash-phone.png')
    await Z.click('#stall'); await Z.wait_for_selector('.rpop'); await Z.wait_for_timeout(2600)
    # 3. lucky boxes: inventory, what's inside, opening one
    await Z.goto(BASE+'#/inventory'); await Z.wait_for_selector('#invbox [data-open]'); await Z.wait_for_timeout(400)
    await shot(Z,'r7-inventory-boxes-phone.png')
    await Z.click('#invbox [data-odds]'); await Z.wait_for_selector('.odds'); n=await Z.locator('.odds li').count(); check(n==7, f'the Lucky box lists its 7 prizes and chances ({n})')
    await shot(Z,'r8-box-odds-phone.png'); await Z.click('.overlay .x')
    await Z.evaluate("window.__boxPrize='look'")
    await Z.click('#invbox [data-open="box_lucky"]'); await Z.wait_for_selector('.bxcard', timeout=6000); await Z.wait_for_timeout(700)
    t=await Z.inner_text('.bxres'); check('New' in t and 'Use it now' in t, f'opening the box shows the prize ({t[:50]!r})')
    await shot(Z,'r9-box-opened-phone.png', wait=0)
    owned=await Z.evaluate("JSON.parse(localStorage.mockdb).prog[JSON.parse(sessionStorage.mockuser).id].owned")
    check('theme:sunset' in owned, 'the look from the box is now owned')
    await Z.click('#bxdone')
    # a second friend: Omar types Ali's code on the invite screen
    O=await page(ctx,390,844,'Omar'); await O.goto(BASE); await signup(O,'Omar','omar@example.com'); await O.wait_for_selector('.menu')
    await O.goto(BASE+'#/invite'); await O.wait_for_selector('#rfi'); await O.fill('#rfi', code.lower()); await O.click('#rff button'); await O.wait_for_selector('.rfby', timeout=6000)
    check('Ali' in await O.inner_text('.rfby'), 'Omar used the code by typing it')
    check(await O.locator('#rfi').count()==0, 'the code box goes away once a code is used')
    await O.wait_for_timeout(2400)
    # 4. Zara plays 3 games with Ali: both get the second step, and Ali's first invite milestone unlocks
    await seed(A, """const z=db.users.find(x=>x.name==='Zara').id;db.results=db.results||[];for(let i=0;i<3;i++)db.results.push({id:'rg'+i,room_id:null,room_code:'REF00'+i,room_name:'Ref game',game:'double_six',round:1,rules:{dice:2,results:3},players:[{user_id:me,name:'Ali',seat:0,score:30,rank:1,results:[]},{user_id:z,name:'Zara',seat:1,score:10,rank:2,results:[]}],player_ids:[me,z],winner_names:['Ali'],top_score:30,started_at:null,finished_at:new Date().toISOString()});const p=db.prog[me];p.coins=900;p.gems=60""")
    await A.goto(BASE+'#/'); await A.wait_for_selector('.menu'); await A.goto(BASE+'#/invite'); await A.wait_for_selector('.rfl'); await A.wait_for_timeout(500)
    t=await A.inner_text('.rfl'); check('Zara' in t and 'Omar' in t and '3/3 games' in t, 'Ali sees both friends and Zara\'s 3 games')
    await A.evaluate("document.querySelector('.rfl').scrollIntoView({block:'center'})"); await shot(A,'r10-invite-friends-phone.png')
    await A.evaluate("document.querySelector('#rftiers').scrollIntoView({block:'center'})"); await shot(A,'r11-invite-milestones-phone.png')
    await A.click('#rftiers [data-claim]'); await A.wait_for_selector('.rpop'); await A.wait_for_timeout(2600)
    await A.goto(BASE+'#/stash'); await A.wait_for_selector('.stl'); await A.wait_for_timeout(300)
    t=await A.inner_text('.stl'); check('Invite reward' in t and 'played 3 games' in t, 'Ali\'s invite rewards wait in his stash')
    await shot(A,'r12-inviter-stash-phone.png')
    # 5. the shop sells boxes
    await A.goto(BASE+'#/store'); await A.wait_for_selector('#ss-boxes'); await A.evaluate("document.querySelector('#ss-boxes').scrollIntoView({block:'start'})"); await A.wait_for_timeout(400)
    await shot(A,'r13-shop-boxes-phone.png')
    await A.click('#ss-boxes [data-o="box_lc"]'); await A.wait_for_timeout(600); await A.click('#ss-boxes [data-o="box_lc"]'); await A.wait_for_timeout(900)
    nb=await A.evaluate("JSON.parse(localStorage.mockdb).prog[JSON.parse(sessionStorage.mockuser).id].items.box_lucky")
    check(nb and nb>=1, f'bought a Lucky box with coins ({nb})')
    # 6. Ali's own link, and a used code
    await A.goto(BASE+'#/r/'+code); await A.wait_for_selector('.rfland'); check('your invite link' in await A.inner_text('.rfland'), 'opening your own link explains it')
    await Z.goto(BASE+'#/r/'+code); await Z.wait_for_selector('.rfland'); check('already used' in await Z.inner_text('.rfland'), 'a second use is refused')
    print('\nFAILS', fails or 'none'); print('ERRORS', errs or 'none')
    await b.close()
asyncio.run(main())
