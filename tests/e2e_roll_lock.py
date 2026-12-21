# One tap, one roll. Run `python3 -m http.server 8765` in the repo root, then `python3 tests/e2e_roll_lock.py`.
# Two players on phones. After every roll the roller hammers the die and the Roll button. The test checks that
# no tap gets through until it's really their turn again, that the other player's die and Roll button stay
# live the whole time, and that the server turns down a repeat roll and a roll from the wrong player.
# Covered: a normal roll, a chain on a 6, a ladder, a snake, the exact roll near 100, the turn timer rolling,
# a reload in the middle of a roll, and in Double six a chain, a cancelled chain and the turn passing on.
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
async def page(ctx, tag, w=390, h=844):
  p=await ctx.new_page(); await p.set_viewport_size({'width':w,'height':h})
  p.on('pageerror', lambda e: errs.append(f'{tag}: {e}'))
  p.on('console', lambda m: m.type=='error' and errs.append(f'{tag} console: {m.text}'))
  return p
async def signup(p, name, email):
  await p.wait_for_selector('#af'); await p.wait_for_timeout(900); await p.fill('#ae', email); await p.click('#ab'); await p.fill('#ac', '123456'); await p.fill('#nmn', name); await p.click('#nmb')
async def shot(p, name):
  await p.screenshot(path=OUT+name); print('shot', name)

# Every roll this phone sends (the stand-in backend logs each call), and every one the server turns down.
SPY="window.__rpc=[];window.__rpcErr=[]"
async def spy(p): await p.evaluate(SPY)
async def calls(p): return await p.evaluate("(window.__rpc||[]).filter(n=>/^(snakes_roll|dice_roll|carrom_shot)$/.test(n)).length")
async def rerrs(p): return await p.evaluate("(window.__rpcErr||[]).filter(e=>/^(snakes_roll|dice_roll|carrom_shot)/.test(e))")
# Tap the die and the Roll button n times, every `gap` ms, whatever state they're in (like an impatient thumb).
async def hammer(p, n=20, gap=100):
  if n <= 0: return
  await p.evaluate("([n,g])=>new Promise(r=>{let i=0;const t=setInterval(()=>{document.querySelector('#hit')?.click();document.querySelector('#roll')?.click();if(++i>=n){clearInterval(t);r()}},g)})", [n, gap])
# Hammer until the server has one more roll than now (the timer's roll), then 1.5 s more while it lands.
async def hammer_until_roll(p, gap=100):
  await p.evaluate("""g=>new Promise(r=>{const n=()=>JSON.parse(localStorage.getItem('mockdb')).events.filter(e=>e.kind==='roll').length,n0=n();let end=0;
    const t=setInterval(()=>{document.querySelector('#hit')?.click();document.querySelector('#roll')?.click();if(!end&&n()>n0)end=Date.now()+1500;if(end&&Date.now()>end){clearInterval(t);r()}},g)})""", gap)
def rolls_by(db, name, room):
  uid=[p for p in db['players'] if p['name']==name and p['room_id']==room][0]['user_id']
  return len([e for e in db['events'] if e['room_id']==room and e['kind']=='roll' and e['user_id']==uid])
async def db(p): return await p.evaluate("JSON.parse(localStorage.getItem('mockdb'))")
async def setpos(p, room, name, pos):
  await p.evaluate("""([room,name,pos])=>{const db=JSON.parse(localStorage.getItem('mockdb'));const x=db.players.find(q=>q.room_id===room&&q.name===name);
    x.state={...x.state,pos};x.score=pos;localStorage.setItem('mockdb',JSON.stringify(db));const v=JSON.stringify({changes:[{table:'room_players',event:'UPDATE',row:x}],n:Math.random()});localStorage.setItem('mockchg',v);dispatchEvent(new StorageEvent('storage',{key:'mockchg',newValue:v}))}""", [room, name, pos])
async def live_die(p):
  return await p.evaluate("(()=>{const h=document.querySelector('#hit');return !!h&&h.classList.contains('go')&&!document.querySelector('#skc.tumble')})()")
async def pos(p, name):
  await p.wait_for_function("!document.querySelector('.pawn.lift')", timeout=8000)
  return await p.evaluate(f"(()=>{{const s=[...document.querySelectorAll('#strip .sp')].find(x=>x.querySelector('b').textContent==={name!r});return s?s.querySelector(':scope>span').textContent.replace(/^Square /,''):null}})()")

async def snakes_turn(roller, other, d, room, rname, label, spam=40, snap=None, at=1200, other_spam=False):
  """roller taps once (die d), then hammers the die while the roll lands and after. Returns nothing; checks counts."""
  before=rolls_by(await db(roller), rname, room); c0=await calls(roller); o0=await calls(other)
  await roller.evaluate(f"window.__snk=(window.__snk||[]).concat([{d}])")
  await roller.wait_for_selector('#hit.go', timeout=10000); await roller.click('#hit')
  h=asyncio.create_task(hammer(roller, spam, 100)); g=asyncio.create_task(hammer(other, spam if other_spam else 0, 100))
  if snap: await roller.wait_for_timeout(at); await shot(*snap)
  await h; await g; await roller.wait_for_timeout(900)
  after=rolls_by(await db(roller), rname, room)
  check(after-before==1, f'{label}: one tap, one roll ({after-before} rolls from {spam} extra taps)')
  check(await calls(roller)-c0==1, f'{label}: the extra taps sent nothing to the server ({await calls(roller)-c0} sent)')
  if other_spam: check(await calls(other)-o0==0, f"{label}: the other player's taps sent nothing ({await calls(other)-o0} sent)")

async def main():
  os.makedirs(OUT, exist_ok=True)
  async with async_playwright() as pw:
    b=await pw.chromium.launch(**({'executable_path': os.environ['CHROME']} if os.environ.get('CHROME') else {}), args=['--no-sandbox'])
    ctx=await b.new_context(device_scale_factor=2, has_touch=True, is_mobile=True)
    await ctx.route('**/supabase.js', lambda r: r.fulfill(body=MOCK, content_type='application/javascript'))
    await ctx.route('**/js/config.js', lambda r: r.fulfill(body=CFG, content_type='application/javascript'))
    A=await page(ctx,'Ali'); await A.goto(BASE); await signup(A,'Ali','ali@example.com'); await A.wait_for_selector('.menu')
    await A.goto(BASE+'#/new/snakes'); await A.wait_for_selector('#nf'); await A.fill('#rn','Snakes night')
    await A.click('#cb'); await A.wait_for_selector('.codebig'); code=(await A.inner_text('.codebig')).strip()
    S=await page(ctx,'Sara'); await S.goto(BASE+'#/join/'+code); await signup(S,'Sara','sara@example.com'); await S.wait_for_selector('#jb'); await S.click('#jb'); await S.wait_for_selector('.codebig')
    await A.wait_for_function("document.querySelectorAll('.plist li:not(.ghost)').length===2", timeout=8000)
    await A.click('#st'); await A.wait_for_selector('.skboard'); await S.wait_for_selector('.skboard', timeout=8000)
    await A.wait_for_timeout(2200); await spy(A); await spy(S)
    room=(await db(A))['rooms'][-1]['id']

    # 1. A plain roll that passes the turn. Ali hammers the die; Sara's die must stay live.
    await snakes_turn(A, S, 3, room, 'Ali', 'Snakes, plain roll', snap=(S, 'rl1-other-player-keeps-the-die-phone.png'), at=2600)
    check(await live_die(S), "Sara's die is still glowing and still, ready for her tap")
    check(not await A.evaluate("document.querySelector('#hit').classList.contains('go')"), "Ali's die is dead now it's Sara's turn")
    await shot(A, 'rl2-die-locked-after-roll-phone.png')

    # 2. A chain on a 6: Sara's die stays dead while the 6 lands, then comes back for the extra roll.
    await snakes_turn(S, A, 6, room, 'Sara', 'Snakes, six rolls again', snap=(S, 'rl3-six-die-locked-while-landing-phone.png'), at=700, other_spam=True, spam=15)
    await S.wait_for_selector('#hit.go', timeout=6000)
    check(await live_die(S), "after the 6 lands, Sara's die comes back for her extra roll")
    # ... and the second roll (2: from 6 to 8, up the ladder to 34), hammered all through the climb.
    await snakes_turn(S, A, 2, room, 'Sara', 'Snakes, ladder', spam=45, snap=(A, 'rl4-ladder-watching-phone.png'), at=1700)
    check(await pos(S,'You')=='34', 'Sara climbed from 8 to 34')

    # 3. A snake bite: Ali on 13 rolls 4, lands on 17 and slides to 7.
    await setpos(A, room, 'Ali', 13); await A.wait_for_timeout(600)
    await snakes_turn(A, S, 4, room, 'Ali', 'Snakes, snake bite', spam=45)
    check(await pos(A,'You')=='7', 'Ali slid down the snake from 17 to 7')

    # 4. Exact roll near 100: Sara on 98 rolls 5 and stays. Then the turn timer: 3 seconds a roll from here on.
    await setpos(S, room, 'Sara', 98); await S.wait_for_timeout(600)
    await A.evaluate("localStorage.setItem('mocktimer','3')")
    await snakes_turn(S, A, 5, room, 'Sara', 'Snakes, overshoot near 100')
    check(await pos(S,'You')=='98', 'Sara overshot and stayed on 98')

    # 5. Ali lets his timer run out; the server rolls for him. Sara hammers her die all the while.
    s0=await calls(S); r0=rolls_by(await db(A), 'Ali', room)
    await A.evaluate("window.__snk=(window.__snk||[]).concat([1])")
    await hammer_until_roll(S)
    r1=rolls_by(await db(A), 'Ali', room)
    check(r1-r0==1, f"the timer rolled once for Ali ({r1-r0})")
    check(await calls(S)-s0==0, f"Sara's taps during Ali's turn, and while the timer's roll landed, sent nothing ({await calls(S)-s0}) {await rerrs(S)}")
    await A.evaluate("localStorage.removeItem('mocktimer')")
    await S.wait_for_selector('#hit.go', timeout=8000)
    check(await live_die(S), "after the timer's roll, it's Sara's turn and her die is live")

    # 6. Reload in the middle of a roll: Sara rolls 1 and reloads straight away.
    await S.evaluate("window.__snk=(window.__snk||[]).concat([1])"); await S.click('#hit'); await S.wait_for_timeout(250)
    await S.reload(); await S.wait_for_selector('.skboard', timeout=10000); await S.wait_for_timeout(1500); await spy(S)
    await hammer(S, 20, 100)
    check(await calls(S)==0, f"after a reload on Ali's turn, Sara's taps send nothing ({await calls(S)})")
    try: await A.wait_for_function("(()=>{const h=document.querySelector('#hit');return !!h&&h.classList.contains('go')&&!document.querySelector('#skc.tumble')})()", timeout=4000)
    except Exception: print('  Ali state:', await A.evaluate("(()=>({hit:document.querySelector('#hit').className,cube:document.querySelector('#skc').className,lbl:document.querySelector('#sklbl').textContent}))()"))
    check(await live_die(A), "Ali's die is live after Sara reloaded")

    check(not await rerrs(A) and not await rerrs(S), f'no roll was ever turned down for a phone that played normally: {await rerrs(A)} {await rerrs(S)}')
    # 7. The server itself: a roll on an old screen, and a roll from the wrong player.
    old=await A.evaluate("([room])=>supabase.createClient().rpc('snakes_roll',{p_room:room,p_seen:1}).then(r=>r.error&&r.error.message)", [room])
    check(old=='Wait for the last roll to land', f'the server turns down a repeat roll from an old screen: "{old}"')
    wrong=await S.evaluate("([room])=>supabase.createClient().rpc('snakes_roll',{p_room:room,p_seen:1e9}).then(r=>r.error&&r.error.message)", [room])
    check(wrong=='It is not your turn', f'the server turns down a roll from the wrong player: "{wrong}"')
    check(rolls_by(await db(A),'Sara',room)==4 and rolls_by(await db(A),'Ali',room)==3, 'no extra rolls slipped in anywhere')

    # ---------- Double six ----------
    # A fresh pair of phones, so the snakes game above doesn't get in the way.
    ctx=await b.new_context(device_scale_factor=2, has_touch=True, is_mobile=True)
    await ctx.route('**/supabase.js', lambda r: r.fulfill(body=MOCK, content_type='application/javascript'))
    await ctx.route('**/js/config.js', lambda r: r.fulfill(body=CFG, content_type='application/javascript'))
    A=await page(ctx,'Ali'); await A.goto(BASE); await signup(A,'Ali','ali@example.com'); await A.wait_for_selector('.menu')
    # Ali has gems and re-roll tokens to spend (see tests/e2e_economy.py).
    await A.evaluate("""(()=>{const db=JSON.parse(localStorage.mockdb);const me=JSON.parse(sessionStorage.mockuser).id;db.prog=db.prog||{};
      const p=db.prog[me]||(db.prog[me]={coins:0,gems:0,items:{},boost:0,lucky:[],owned:[],bonus_xp:0,streak:0,best:0,last:null,eq:{dice:'classic',theme:'classic',frame:'none',title:'none',sound:'classic'},ch:{}});
      p.coins=1000;p.gems=50;p.items={dice_reroll:3};localStorage.mockdb=JSON.stringify(db)})()""")
    await A.reload(); await A.wait_for_selector('.menu'); await A.wait_for_timeout(1000)
    await A.goto(BASE+'#/new/double_six'); await A.wait_for_selector('#nf'); await A.click('#rcz'); await A.wait_for_selector('#rsx'); await A.click('#rsx [data-res="3"]'); await A.click('#rsv'); await A.fill('#rn','Lock night')
    await A.click('#cb'); await A.wait_for_selector('.codebig'); code=(await A.inner_text('.codebig')).strip()
    S=await page(ctx,'Sara'); await S.goto(BASE+'#/join/'+code); await signup(S,'Sara','sara@example.com'); await S.wait_for_selector('#jb'); await S.click('#jb'); await S.wait_for_selector('.codebig')
    await A.wait_for_function("document.querySelectorAll('.plist li:not(.ghost)').length===2", timeout=8000)
    await A.click('#st'); await A.wait_for_selector('#roll', timeout=8000); await S.wait_for_selector('#tbl', timeout=8000); await A.wait_for_timeout(2300)
    await spy(A); await spy(S)
    room=(await db(A))['rooms'][-1]['id']
    async def d6(dice, label, snap=None, at=600, other=True):
      c0=await calls(A); s0=await calls(S)
      await A.evaluate(f"window.__force.push(...{dice})")
      await A.wait_for_selector('#roll:not([disabled])', timeout=10000); await A.click('#roll')
      h=asyncio.create_task(hammer(A, 12, 100)); g=asyncio.create_task(hammer(S, 12 if other else 0, 100))
      if snap: await A.wait_for_timeout(at); await shot(*snap)
      await h; await g
      await A.wait_for_timeout(1200)
      check(await calls(A)-c0==1, f'{label}: one tap, one roll ({await calls(A)-c0} sent)')
      check(await calls(S)-s0==0, f"{label}: Sara's taps sent nothing ({await calls(S)-s0})")
    await d6('[6,6]', 'Double six, chain', snap=(A, 'rl5-double-six-roll-locked-phone.png'), at=400)
    await d6('[6,6]', 'Double six, chain x2')
    await d6('[6,6]', 'Double six, cancelled on the third double six')
    await d6('[2,3]', 'Double six, plain roll')
    # Gem re-roll: Ali hammers the Re-roll button (it asks for a second tap) and the Roll button. One re-roll, once.
    await A.wait_for_selector('#rer', timeout=6000); await A.evaluate("window.__force.push(4,4)")
    c0=await calls(A); rr0=await A.evaluate("(window.__rpc||[]).filter(n=>n==='dice_reroll').length")
    await A.evaluate("new Promise(r=>{let i=0;const t=setInterval(()=>{document.querySelector('#rer')?.click();if(++i>=25){clearInterval(t);r()}},60)})")
    await A.wait_for_timeout(2500)
    rr=await A.evaluate("(window.__rpc||[]).filter(n=>n==='dice_reroll').length")-rr0
    d=await db(A); ali=[p for p in d['players'] if p['room_id']==room and p['name']=='Ali'][0]
    nre=len([e for e in d['events'] if e['room_id']==room and e['kind']=='reroll'])
    check(rr==1 and nre==1, f'Double six, re-roll hammered 25 times: one re-roll sent and made ({rr} sent, {nre} made)')
    check(ali['score']==8, f"the 5 was thrown away and the new 8 counts (score {ali['score']})")
    await d6('[1,2]', 'Double six, last roll passes the turn', other=False)
    await S.wait_for_timeout(600)
    check(await S.locator('#roll:not([disabled])').count()==1, "Sara's Roll button is enabled after Ali's last roll, however much he tapped")
    await shot(S, 'rl6-double-six-your-turn-phone.png')
    check(rolls_by(await db(A),'Ali',room)==6, f"Ali has exactly 6 roll events, the re-roll included ({rolls_by(await db(A),'Ali',room)})")
    check(not await rerrs(A) and not await rerrs(S), f'no roll was turned down: {await rerrs(A)} {await rerrs(S)}')
    print('errors:', errs); print('fails:', fails)
    await b.close()
  if errs or fails: raise SystemExit(1)
asyncio.run(main())
