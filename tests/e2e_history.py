# Match history and rooms closing after a match, with the stand-in backend: run `python3 -m http.server 8765` in the
# repo root, then `python3 tests/e2e_history.py`. Seeds Ali's games across the three games, then checks the history
# cards (result tag, opponents, score, day headers, filters), the "room closes" clock after a game, and that the
# room closes by itself once its time is up (0033_rooms_close_after_match.sql).
import asyncio, json, os, uuid, base64, datetime, random
from playwright.async_api import async_playwright
OUT=os.environ.get('OUT','docs/screenshots/')
BASE='http://localhost:8765/index.html'
HERE=os.path.dirname(__file__)
MOCK=open(os.path.join(HERE,'mock-supabase.js')).read()
CFG="window.GAME_NIGHT_CONFIG={supabaseUrl:'https://example.supabase.co',supabaseKey:'test'};"
random.seed(7)
names=['Ali','Sara','Omar','Hina','Bilal','Zara']
users=[{'id':str(uuid.uuid4()),'email':n.lower()+'@example.com','password':'secret123','name':n} for n in names]
U={u['name']:u for u in users}
now=datetime.datetime.now(datetime.timezone.utc)
iso=lambda d: d.isoformat()
# (game, opponents, Ali's score, opponents' scores, hours ago)
plan=[('double_six',['Sara'],42,[38],0.4),('snakes',['Omar','Hina'],100,[87,64],1.2),('carrom',['Sara'],11,[16],3),
  ('double_six',['Bilal','Zara','Omar'],35,[51,30,22],26),('double_six',['Hina'],40,[40],28),('snakes',['Sara'],72,[100],30),
  ('carrom',['Zara','Omar'],19,[14,9],75),('double_six',['Sara'],29,[33],100),('snakes',['Bilal'],100,[91],130)]
results=[]
for i,(g,opp,me,os_,h) in enumerate(plan):
  ps=[('Ali',me)]+list(zip(opp,os_))
  pl=[{'user_id':U[n]['id'],'name':n,'seat':k,'score':s,'results':[]} for k,(n,s) in enumerate(ps)]
  for p in pl: p['rank']=1+sum(1 for q in pl if q['score']>p['score'])
  pl.sort(key=lambda p:p['rank'])
  # Days count from local midnight, so the day headers come out the same whatever the time of day: hours < 24 means
  # earlier today (squeezed into the time since midnight), more means that many hours before midnight.
  mid=datetime.datetime.now().astimezone().replace(hour=0,minute=0,second=0,microsecond=0)
  t=now-(now-mid)*(h/24) if h<24 else mid-datetime.timedelta(hours=h-24)
  results.append({'id':str(uuid.uuid4()),'room_id':None,'room_code':'FRI123','room_name':'Friday night','game':g,'round':i+1,'rules':{},'players':pl,
    'player_ids':[p['user_id'] for p in pl],'winner_names':[p['name'] for p in pl if p['rank']==1],'top_score':pl[0]['score'],'started_at':iso(t-datetime.timedelta(minutes=9)),'finished_at':iso(t)})
# A friends' room whose game just ended, 3 minutes ago: Ali hosts, Sara played.
rid=str(uuid.uuid4())
room={'id':rid,'code':'FRI123','match_id':None,'game':'double_six','name':'Friday night','host_id':U['Ali']['id'],'rules':{'dice':2,'results':5,'timer':15,'reroll':1},
  'kind':'casual','is_public':True,'status':'finished','turn_seat':None,'state':{},'round':1,'max_players':8,'created_at':iso(now-datetime.timedelta(minutes=20)),
  'updated_at':iso(now-datetime.timedelta(minutes=3))}
players=[{'room_id':rid,'user_id':U['Ali']['id'],'name':'Ali','seat':0,'score':42,'state':{'results':[]},'forfeit':False,'missed':0,'joined_at':room['created_at']},
  {'room_id':rid,'user_id':U['Sara']['id'],'name':'Sara','seat':1,'score':38,'state':{'results':[]},'forfeit':False,'missed':0,'joined_at':room['created_at']}]
results[0]['room_id']=rid
photo='data:image/png;base64,'+base64.b64encode(open(os.path.join(HERE,'photo-sample.png'),'rb').read()).decode()
db={'users':users,'rooms':[room],'players':players,'events':[],'seq':1,'results':results,'avatars':{U['Sara']['id']:'sara.png'}}
me={'id':U['Ali']['id'],'email':U['Ali']['email'],'user_metadata':{'name':'Ali'}}
INIT=f"if(!localStorage.getItem('mockdb'))localStorage.setItem('mockdb', {json.dumps(json.dumps(db))}); localStorage.setItem('mockfiles', JSON.stringify({{'sara.png': {json.dumps(photo)}}})); sessionStorage.setItem('mockuser', {json.dumps(json.dumps(me))});"
errs=[]
async def shot(p, name, full=False, wait=500):
  await p.wait_for_timeout(wait); await p.screenshot(path=OUT+name, full_page=full); print('shot', name)
async def main():
  os.makedirs(OUT, exist_ok=True)
  async with async_playwright() as pw:
    b=await pw.chromium.launch(**({'executable_path': os.environ['CHROME']} if os.environ.get('CHROME') else {}), args=['--no-sandbox'])
    ctx=await b.new_context(viewport={'width':390,'height':844},device_scale_factor=2,has_touch=True,is_mobile=True)
    await ctx.route('**/supabase.js', lambda r: r.fulfill(body=MOCK, content_type='application/javascript'))
    await ctx.route('**/js/config.js', lambda r: r.fulfill(body=CFG, content_type='application/javascript'))
    await ctx.add_init_script(INIT)
    p=await ctx.new_page(); p.on('pageerror',lambda e:errs.append(str(e))); p.on('console', lambda m: m.type=='error' and errs.append('console: '+m.text))
    # History: one card a game
    await p.goto(BASE+'#/history'); await p.wait_for_selector('.mh'); await p.wait_for_timeout(700)
    tags=await p.eval_on_selector_all('.mh .mhres b','e=>e.map(x=>x.textContent)'); print('tags', tags)
    assert tags==['Win','Win','Loss','Loss','Draw','Loss','Win','Loss','Win'], tags
    days=await p.eval_on_selector_all('.mhday','e=>e.map(x=>x.textContent)'); print('days', days)
    assert days[0]=='Today' and days[1]=='Yesterday'
    first=await p.text_content('.mh .mhn'); assert 'Sara' in first, first
    assert await p.text_content('#kp div:nth-child(3) b')=='44%'
    await shot(p,'h1-history-phone.png')
    await shot(p,'h2-history-full-phone.png', full=True)
    # Filters: a game, then losses
    await p.click('#mhg [data-g="snakes"]'); await p.wait_for_timeout(200)
    assert await p.eval_on_selector_all('.mh','e=>e.length')==3
    await p.click('.mhres3 [data-f="l"]'); await p.wait_for_timeout(200)
    assert await p.eval_on_selector_all('.mh','e=>e.length')==1
    await shot(p,'h3-history-snakes-losses-phone.png')
    await p.click('#mhg [data-g=""]'); await p.click('.mhres3 [data-f="all"]')
    # The results screen says when the room closes
    await p.goto(BASE+'#/room/FRI123'); await p.wait_for_selector('#rclose span')
    t=await p.text_content('#rclose'); print('clock:', t); assert 'closes in 12 min' in t, t
    await shot(p,'h4-results-room-closes-phone.png', full=True)
    # ...and Your rooms on the home screen too
    await p.goto(BASE+'#/rooms'); await p.wait_for_timeout(900)
    if await p.query_selector('.room[data-code="FRI123"]'):
      t=await p.text_content('.room[data-code="FRI123"] small'); print('room row:', t); assert 'Closes in' in t, t
      await shot(p,'h5-rooms-closes-phone.png')
    # Time's up: the room closes by itself and the player sees why
    await p.goto(BASE+'#/room/FRI123'); await p.wait_for_selector('#rclose span')
    await p.evaluate("""()=>{const d=JSON.parse(localStorage.getItem('mockdb'));d.rooms[0].updated_at=new Date(Date.now()-16*60000).toISOString();localStorage.setItem('mockdb',JSON.stringify(d))}""")
    await p.evaluate("window.supabase.createClient().rpc('my_rooms',{p_status:null,p_limit:5})")
    await p.wait_for_selector('text=Nobody started another game', timeout=8000)
    await shot(p,'h6-room-closed-after-game-phone.png')
    left=await p.evaluate("JSON.parse(localStorage.getItem('mockdb')).rooms.length"); assert left==0, left
    # The game is still in history
    await p.click('.card a.btn.gold[href="#/history"]'); await p.wait_for_selector('.mh'); assert await p.eval_on_selector_all('.mh','e=>e.length')==9
    await ctx.close(); await b.close()
  print('errors', errs); assert not errs
asyncio.run(main())
