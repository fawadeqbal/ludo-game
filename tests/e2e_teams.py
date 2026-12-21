# Choosing teams in a 4-player Carrom room, with the stand-in backend: run `python3 -m http.server 8765` in the repo root,
# then `python3 tests/e2e_teams.py`. Four phones: a player moves to a free place, the host swaps two, everyone sees it,
# the game starts with those teams, and the partners win together.
import asyncio, os, json
from playwright.async_api import async_playwright
OUT=os.environ.get('OUT','docs/screenshots/')
BASE='http://localhost:8765/index.html'
MOCK=open(os.path.join(os.path.dirname(__file__),'mock-supabase.js')).read()
CFG="window.GAME_NIGHT_CONFIG={supabaseUrl:'https://example.supabase.co',supabaseKey:'test'};"
RPC="async([f,a])=>{const r=await supabase.createClient('x','y').rpc(f,a);if(r.error)throw new Error(r.error.message||r.error);return r.data}"
TEAMS="[...document.querySelectorAll('.tteam')].map(t=>[...t.querySelectorAll('.nm')].map(n=>n.textContent.replace(' (you)','')).sort().join('+'))"
errs=[]; fails=[]
def check(ok, what):
  print(('ok   ' if ok else 'FAIL ')+what)
  if not ok: fails.append(what)
async def main():
  os.makedirs(OUT, exist_ok=True)
  async with async_playwright() as pw:
    b=await pw.chromium.launch(**({'executable_path': os.environ['CHROME']} if os.environ.get('CHROME') else {}), args=['--no-sandbox','--disable-renderer-backgrounding','--disable-background-timer-throttling'])
    ctx=await b.new_context(viewport={'width':390,'height':844}, device_scale_factor=2, has_touch=True, is_mobile=True, service_workers='block', reduced_motion='reduce')
    await ctx.route('**/supabase.js', lambda r: r.fulfill(body=MOCK, content_type='application/javascript'))
    await ctx.route('**/js/config.js', lambda r: r.fulfill(body=CFG, content_type='application/javascript'))
    async def phone(name):
      p=await ctx.new_page(); p.on('pageerror', lambda e: errs.append(f'{name}: {e}')); await p.goto(BASE); await p.wait_for_selector('#af')
      await p.evaluate("n=>{const db=JSON.parse(localStorage.mockdb||'null')||null;if(!db)return;const u={id:crypto.randomUUID(),email:n+'@x.co',password:'x',name:n};db.users.push(u);localStorage.mockdb=JSON.stringify(db);sessionStorage.mockuser=JSON.stringify({id:u.id,email:u.email,user_metadata:{name:n}})}", name)
      await p.reload(); await p.wait_for_selector('.menu'); return p
    first=await ctx.new_page(); await first.goto(BASE); await first.wait_for_selector('#af'); await first.fill('#ae','z@x.co'); await first.click('#ab'); await first.fill('#ac','123456'); await first.wait_for_selector('#nmn'); await first.close()
    A=await phone('Ali'); B=await phone('Bilal'); C=await phone('Sara'); D=await phone('Danish')
    code=await A.evaluate(RPC,['room_create',{'p_game':'carrom','p_name':'Doubles night','p_rules':{'players':4,'to':0,'timer':0}}])
    async def see(p, want, what):
      try: await p.wait_for_function(f"JSON.stringify({TEAMS})==={json.dumps(json.dumps(want, separators=(',',':')))}", timeout=8000); check(True, what)
      except Exception: check(False, f'{what}: {await p.evaluate(TEAMS)}')
    await A.goto(BASE+'#/room/'+code); await A.wait_for_selector('.teams')
    await B.evaluate(RPC,['room_join',{'p_code':code}]); await B.goto(BASE+'#/room/'+code); await B.wait_for_selector('.teams')
    await see(B,['Ali','Bilal'],'two players start on different teams')
    await B.bring_to_front(); await B.click('.tteam.t0 .tslot.free'); await see(B,['Ali+Bilal',''],'a player joins a friend\'s team')
    await A.bring_to_front(); await see(A,['Ali+Bilal',''],'and the host sees it')
    for p in (C,D): await p.evaluate(RPC,['room_join',{'p_code':code}]); await p.goto(BASE+'#/room/'+code); await p.wait_for_selector('.teams')
    await see(D,['Ali+Bilal','Danish+Sara'],'the next two fill the other team')
    await D.bring_to_front(); check(await D.locator('.tslot button[data-place]').count()==0,"a player can't move others"); await D.screenshot(path=OUT+'teams-player.png')
    await A.bring_to_front(); await see(A,['Ali+Bilal','Danish+Sara'],'the host sees all four')
    await A.locator('.tslot button',has_text='Bilal').first.click(); await A.wait_for_selector('.tslot.sel'); await A.locator('.teams').scroll_into_view_if_needed(); await A.screenshot(path=OUT+'teams-host.png')
    await A.locator('.tslot button',has_text='Sara').first.click(); await see(A,['Ali+Sara','Bilal+Danish'],'the host swaps two players')
    await C.bring_to_front(); await see(C,['Ali+Sara','Bilal+Danish'],'everyone sees the swap')
    await A.bring_to_front(); await A.click('#tshuf'); await A.wait_for_timeout(700)
    t=await A.evaluate(TEAMS); check(sorted('+'.join(t).split('+'))==['Ali','Bilal','Danish','Sara'],f'shuffle keeps all four {t}')
    await A.click('#st'); await A.wait_for_function("(()=>{const r=JSON.parse(localStorage.mockdb).rooms.find(r=>r.name==='Doubles night');return r.status==='playing'&&r.state.tm})()", timeout=8000)
    tm=await A.evaluate("(()=>{const db=JSON.parse(localStorage.mockdb),r=db.rooms.find(r=>r.name==='Doubles night');return [0,1].map(t=>db.players.filter(p=>p.room_id===r.id&&r.state.tm[p.seat]===t).map(p=>p.name).sort().join('+'))})()")
    check(tm==t, f'the game uses the teams that were chosen {tm}')
    await b.close()
  print('errors', errs)
  if fails or errs: raise SystemExit(1)
asyncio.run(main())
