# The game start screen, activities, the stash, the shop and gem re-rolls, with the stand-in backend:
# run `python3 -m http.server 8765` in the repo root, then `python3 tests/e2e_economy.py`.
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
# Change the stand-in database straight away (coins, gems, games played, rewards waiting).
async def seed(p, js):
  await p.evaluate("(()=>{const db=JSON.parse(localStorage.mockdb);const me=JSON.parse(sessionStorage.mockuser).id;db.prog=db.prog||{};" + js + ";localStorage.mockdb=JSON.stringify(db)})()")
async def main():
  os.makedirs(OUT, exist_ok=True)
  async with async_playwright() as pw:
    b=await pw.chromium.launch(**({'executable_path': os.environ['CHROME']} if os.environ.get('CHROME') else {}), args=['--no-sandbox'])
    ctx=await b.new_context(device_scale_factor=2, has_touch=True, is_mobile=True, service_workers='block')
    await ctx.route('**/supabase.js', lambda r: r.fulfill(body=MOCK, content_type='application/javascript'))
    await ctx.route('**/js/config.js', lambda r: r.fulfill(body=CFG, content_type='application/javascript'))
    A=await page(ctx,390,844,'Ali'); await A.goto(BASE); await signup(A,'Ali','ali@example.com'); await A.wait_for_selector('.menu')
    await A.evaluate("window.__force=window.__force||[]")
    # Coins, gems, ten games already played (a milestone is done), a season reward and a level-up waiting in the stash.
    games=json.dumps([{'id':f'g{i}','room_id':None,'room_code':'OLD00'+str(i),'room_name':'Old game','game':'double_six','round':1,'rules':{'dice':2,'results':3},
      'players':[{'user_id':'ME','name':'Ali','seat':0,'score':30,'rank':1,'results':[{'rolls':[[6,6],[3,2]],'value':17}]},{'user_id':'x','name':'Zed','seat':1,'score':10,'rank':2,'results':[]}],
      'player_ids':['ME','x'],'winner_names':['Ali'],'top_score':30,'started_at':None,'finished_at':'2026-12-15T08:00:00.000Z'} for i in range(10)])
    await seed(A, f"""const p=db.prog[me]||(db.prog[me]={{coins:0,gems:0,items:{{}},boost:0,lucky:[],owned:[],bonus_xp:0,streak:0,best:0,last:null,eq:{{dice:'classic',theme:'classic',frame:'none',title:'none',sound:'classic'}},ch:{{}}}});
      p.coins=1240;p.gems=46;p.items={{dice_reroll:1}};
      p.stash=[{{id:9001,at:new Date(Date.now()-3600e3).toISOString(),source:'season:2026-11:gold',coins:400,gems:10,item:null,qty:0}},{{id:9002,at:new Date(Date.now()-600e3).toISOString(),source:'level:5',coins:0,gems:5,item:null,qty:0}},{{id:9003,at:new Date(Date.now()-120e3).toISOString(),source:'challenge:play3',coins:30,gems:0,item:null,qty:0}}];
      db.results=(db.results||[]).concat({games}.map(g=>({{...g,players:g.players.map(x=>x.user_id==='ME'?{{...x,user_id:me}}:x),player_ids:[me,'x'],finished_at:new Date(Date.now()-3600e3).toISOString()}})))""")
    await A.reload(); await A.wait_for_selector('.menu'); await A.wait_for_timeout(1200)
    st=await A.evaluate("document.querySelector('[data-badge=stash]').textContent"); check(st=='3', f'the Stash tile counts 3 rewards waiting ({st})')
    await shot(A,'e1-home-phone.png', wait=600)
    # 1. one start screen: game, rules, Friendly or coins
    await A.goto(BASE+'#/play'); await A.click('a[href="#/new/double_six"]'); await A.wait_for_selector('#nf .nrg'); await A.wait_for_timeout(400)
    t=await A.inner_text('#nf'); check('Friendly' in t and 'Coin table' in t and 're-roll' in t, 'the new room screen has the rules line, Friendly, Coin table and gem re-rolls')
    await shot(A,'e2-start-friendly-phone.png')
    await A.click('[data-m="coins"]'); await A.wait_for_selector('.tpo .tsl'); await A.click('.tpo .tsl[data-v="100"]'); await A.wait_for_timeout(500); await A.click('#tpgo'); await A.wait_for_timeout(300)
    go=await A.inner_text('#cb'); check('100' in go, f'the button shows the entry: "{go}"')
    await A.evaluate("document.querySelector('#sustake').scrollIntoView({block:'center'})"); await shot(A,'e3-start-coin-table-phone.png')
    await A.fill('#rn','Coin night'); await A.click('#cb'); await A.wait_for_selector('.codebig', timeout=8000); await A.wait_for_timeout(800)
    lob=await A.inner_text('body'); check('100 coins' in lob, 'the lobby shows the 100-coin entry')
    await shot(A,'e4-lobby-coin-table-phone.png')
    await A.goto(BASE+'#/new/carrom'); await A.wait_for_selector('#nf .nrg'); dis=await A.evaluate("document.querySelector('[data-m=coins]').disabled"); check(dis, 'no coin tables for Carrom yet')
    await A.goto(BASE+'#/quick'); await A.wait_for_selector('#qform .sg'); await A.wait_for_timeout(400)
    t=await A.inner_text('#qform'); check('Ranked' in t and 'Coin table' in t, 'quick match offers Friendly, Coin table and Ranked')
    await shot(A,'e5-quick-match-phone.png')
    await A.goto(BASE+'#/cpu'); await A.wait_for_selector('.cpug .sg'); t=await A.inner_text('#cf'); check('Gem re-rolls' not in t and 'Practice' in t, 'practice has no gem re-rolls or coins')
    # 2. activities
    await A.goto(BASE+'#/activities/daily'); await A.wait_for_selector('.acts'); await A.wait_for_timeout(500)
    await A.evaluate("document.querySelector('.actsec').scrollIntoView({block:'start'})"); await shot(A,'e6-activities-daily-phone.png')
    await A.click('[data-t="weekly"]'); await A.wait_for_selector('.acts'); await shot(A,'e7-activities-weekly-phone.png')
    await A.click('[data-t="milestones"]'); await A.wait_for_selector('.act.ready'); await shot(A,'e8-activities-milestones-phone.png')
    locked=await A.locator('.act.locked').count(); check(locked>0, f'unfinished milestones are locked ({locked})')
    await A.click('.act.ready [data-claim]'); await A.wait_for_selector('.rpop'); await A.wait_for_timeout(450); await shot(A,'e9-claimed-phone.png', wait=0)
    await A.wait_for_timeout(2400)
    # 3. the stash
    await A.goto(BASE+'#/stash'); await A.wait_for_selector('.stl'); await A.wait_for_timeout(300)
    n=await A.locator('.stl .sti').count(); check(n>=3, f'the stash lists the rewards waiting ({n})')
    await shot(A,'e10-stash-phone.png')
    before=await A.evaluate("JSON.parse(localStorage.mockdb).prog[JSON.parse(sessionStorage.mockuser).id].coins")
    await A.click('#stall'); await A.wait_for_selector('.rpop'); await A.wait_for_timeout(450); await shot(A,'e11-stash-claim-all-phone.png', wait=0)
    await A.wait_for_timeout(2400)
    after=await A.evaluate("JSON.parse(localStorage.mockdb).prog[JSON.parse(sessionStorage.mockuser).id].coins")
    check(after>before, f'Claim all paid into the wallet ({before} -> {after})')
    await shot(A,'e12-stash-empty-phone.png')
    # 4. the shop
    await A.goto(BASE+'#/store'); await A.wait_for_selector('.dealg'); await A.wait_for_timeout(500)
    await shot(A,'e13-shop-phone.png')
    await A.click('#sgift'); await A.wait_for_timeout(2600)
    await A.evaluate("document.querySelector('#ss-coins').scrollIntoView({block:'start'})"); await shot(A,'e14-shop-packs-phone.png')
    await A.evaluate("document.querySelector('#ss-bundles').scrollIntoView({block:'start'})"); await shot(A,'e15-shop-bundles-phone.png')
    g0=await A.evaluate("JSON.parse(localStorage.mockdb).prog[JSON.parse(sessionStorage.mockuser).id].gems")
    await A.click('[data-o="reroll_5"]'); await A.wait_for_timeout(600); await A.click('[data-o="reroll_5"]'); await A.wait_for_timeout(2600)
    g1=await A.evaluate("JSON.parse(localStorage.mockdb).prog[JSON.parse(sessionStorage.mockuser).id]")
    check(g1['gems']==g0-20 and g1['items'].get('dice_reroll')==6, f"5 re-rolls bought for 20 gems ({g0} -> {g1['gems']}, tokens {g1['items'].get('dice_reroll')})")
    # 5. a gem re-roll in a game
    await A.goto(BASE+'#/new/double_six'); await A.wait_for_selector('#nf'); await A.click('[data-m="friendly"]'); await A.click('#rcz'); await A.wait_for_selector('#rsx'); await A.click('#rsx [data-res="3"]'); await A.click('#rsv'); await A.fill('#rn','Re-roll test'); await A.click('#cb'); await A.wait_for_selector('.codebig'); code=(await A.inner_text('.codebig')).strip()
    Z=await page(ctx,390,844,'Zara'); await Z.goto(BASE+'#/join/'+code); await signup(Z,'Zara','zara@example.com'); await Z.wait_for_selector('#jb'); await Z.click('#jb'); await Z.wait_for_selector('.codebig')
    await A.bring_to_front(); await A.wait_for_function("document.querySelectorAll('.plist li:not(.ghost)').length===2", timeout=8000)
    await A.click('#st'); await A.wait_for_selector('#roll', timeout=8000); await A.wait_for_timeout(2300)
    check(await A.locator('#rer').count()==0, 'no re-roll before the first roll')
    await A.evaluate("window.__force.push(1,2)"); await A.click('#roll'); await A.wait_for_timeout(2400)
    await A.wait_for_selector('#rer', timeout=6000); await shot(A,'e16-reroll-button-phone.png', wait=200)
    await A.evaluate("window.__force.push(6,5)"); await A.click('#rer'); await A.wait_for_timeout(250); await shot(A,'e17-reroll-confirm-phone.png', wait=0)
    await A.wait_for_timeout(400); await A.click('#rer'); await A.wait_for_timeout(2200)
    db=await A.evaluate("JSON.parse(localStorage.mockdb)")
    me=[p for p in db['players'] if p['name']=='Ali' and p['state'].get('results')][-1]
    check(me['score']==11 and len(me['state']['results'])==1, f"the 3 was thrown away and the new roll counts ({me['score']}, {len(me['state']['results'])} roll)")
    check(await A.locator('#rer').count()==0, 'no second re-roll (1 a game)')
    await shot(A,'e18-rerolled-phone.png', wait=300)
    print('ERRORS:', errs or 'none'); print('FAILS:', fails or 'none')
    await b.close()
asyncio.run(main())
