# The champion moment with the stand-in backend: run `python3 -m http.server 8765` in the repo root, then
# `python3 tests/e2e_champion.py`. Two players finish a tournament with a pot: the winner sees the cup and every prize and
# collects them, the runner-up sees theirs from the home screen, and neither sees it twice.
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
SEED="""()=>{const db=JSON.parse(localStorage.mockdb),me=JSON.parse(sessionStorage.mockuser).id,now=new Date().toISOString();
const sara={id:'sara-1',email:'sara@example.com',password:'x',name:'Sara Malik'};db.users.push(sara);
const base={game:'double_six',rules:{dice:2,rolls:10,cancel:true,timer:20},host_id:me,max_players:2,rounds:1,format:'knockout',created_at:now,started_at:now,updated_at:now,finished_at:null,entry_fee:100,is_public:false,winner_club:null,starts_at:null};
const add=(id,code,name,win)=>{const t={...base,id,code,name,status:'finished',finished_at:now,champion_id:win.id,champion_name:win.name,pot:0};db.tours.push(t);
 const lose=win.id===me?sara:{id:me,name:'Ali'};
 for(const p of [win,lose])db.tplayers.push({tournament_id:id,user_id:p.id,name:p.name,out_round:p===lose?1:null,joined_at:now});
 db.tmatches.push({id:id+'m',tournament_id:id,round:1,slot:0,p1_id:me,p1_name:'Ali',p2_id:sara.id,p2_name:sara.name,p1_score:win.id===me?58:41,p2_score:win.id===me?41:58,winner_id:win.id,winner_name:win.name,status:'done',room_id:null,replays:0,walkover:false,updated_at:now})};
add('tw','WINNER','Friday Night Cup',{id:me,name:'Ali'});add('tl','SECOND','Weekend Cup',sara);
const p=db.prog[me];p.stash=(p.stash||[]).concat([{id:9001,at:now,source:'champion:WINNER',coins:0,gems:25,item:null,qty:0,claimed_at:null},{id:9002,at:now,source:'prize:WINNER',coins:1400,gems:0,item:null,qty:0,claimed_at:null}]);
localStorage.mockdb=JSON.stringify(db)}"""
SECOND="""()=>{const db=JSON.parse(localStorage.mockdb),me=JSON.parse(sessionStorage.mockuser).id;db.prog[me].stash.push({id:9003,at:new Date().toISOString(),source:'prize:SECOND',coins:600,gems:0,item:null,qty:0,claimed_at:null});localStorage.mockdb=JSON.stringify(db)}"""
WALLET="()=>{const db=JSON.parse(localStorage.mockdb),me=JSON.parse(sessionStorage.mockuser).id,p=db.prog[me];return [p.coins,p.gems,p.stash.filter(s=>!s.claimed_at&&/WINNER|SECOND/.test(s.source)).length]}"
async def main():
  os.makedirs(OUT, exist_ok=True)
  async with async_playwright() as pw:
    b=await pw.chromium.launch(**({'executable_path': os.environ['CHROME']} if os.environ.get('CHROME') else {}), args=['--no-sandbox'])
    ctx=await b.new_context(viewport={'width':390,'height':844}, device_scale_factor=2, has_touch=True, is_mobile=True, service_workers='block')
    await ctx.route('**/supabase.js', lambda r: r.fulfill(body=MOCK, content_type='application/javascript'))
    await ctx.route('**/js/config.js', lambda r: r.fulfill(body=CFG, content_type='application/javascript'))
    p=await ctx.new_page(); p.on('pageerror', lambda e: errs.append(str(e)))
    await p.goto(BASE); await p.wait_for_selector('#af'); await p.fill('#ae','ali@example.com'); await p.click('#ab'); await p.fill('#ac','123456'); await p.fill('#nmn','Ali'); await p.click('#nmb')
    await p.wait_for_selector('.menu'); await p.wait_for_timeout(800)
    await p.evaluate(SEED); c0,g0,_=await p.evaluate(WALLET)
    await p.goto(BASE+'#/t/WINNER'); await p.wait_for_selector('.pwin .cmcup', timeout=9000); await p.wait_for_timeout(2600)
    t=await p.inner_text('.pwin')
    check('Champion!' in t and 'Friday Night Cup' in t, 'the winner sees the champion moment')
    check('58 to 41' in t and 'Sara Malik' in t, "with the final's score")
    check('+1.4k' in t.lower() or '+1,400' in t, 'the coins they won'); check('+25' in t, 'and the gems')
    await p.screenshot(path=OUT+'champion-moment.png')
    await p.click('#pwgo', force=True); await p.wait_for_selector('.pwin', state='detached', timeout=9000)
    c,g,left=await p.evaluate(WALLET)
    check(c-c0==1400 and g-g0==25 and left==0, 'Collect pays every prize')
    await p.reload(); await p.wait_for_selector('.champban'); await p.wait_for_timeout(1200)
    check(await p.locator('.pwin').count()==0, 'it shows once')
    await p.evaluate(SECOND); await p.goto(BASE+'#/'); await p.reload(); await p.wait_for_selector('.pwin .cmcup.second', timeout=9000); await p.wait_for_timeout(2400)
    t=await p.inner_text('.pwin')
    check('Runner-up!' in t and '+600' in t and 'Champion\n' not in t, 'the runner-up sees their prize on the home screen')
    await p.screenshot(path=OUT+'runner-up-moment.png')
    await p.set_viewport_size({'width':375,'height':560}); await p.wait_for_timeout(300)
    r=await p.evaluate("(()=>{const c=document.querySelector('.pwcard').getBoundingClientRect();return [c.top,c.bottom,innerHeight]})()")
    check(r[0]>=0 and r[1]<=r[2], f'it fits a small phone {r}')
    await p.keyboard.press('Escape'); await p.wait_for_selector('.pwin', state='detached')
    _,_,left=await p.evaluate(WALLET); check(left==1, 'closing it leaves the prize in the stash')
    await b.close()
  print('errors', errs)
  if fails or errs: raise SystemExit(1)
asyncio.run(main())
