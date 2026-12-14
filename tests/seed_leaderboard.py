# Leaderboard and history screenshots with seeded games: serve the repo on :8765, then run this.
import asyncio, json, random, uuid, datetime
from playwright.async_api import async_playwright
import os; OUT=os.environ.get('OUT','docs/screenshots/')
MOCK=open(os.path.join(os.path.dirname(__file__),'mock-supabase.js')).read()
CFG="window.GAME_NIGHT_CONFIG={supabaseUrl:'https://example.supabase.co',supabaseKey:'test'};"
random.seed(4)
names=['Ali','Sara','Omar','Hina','Bilal','Zara','Usman']
users=[{'id':str(uuid.uuid4()),'email':n.lower()+'@example.com','password':'secret123','name':n} for n in names]
skill={'Ali':1.2,'Sara':1.1,'Omar':0.9,'Hina':1.3,'Bilal':0.8,'Zara':1.0,'Usman':0.95}
results=[]; now=datetime.datetime.now(datetime.timezone.utc)
for gi in range(14):
  ps=random.sample(users, random.randint(2,5))
  pl=[{'user_id':u['id'],'name':u['name'],'seat':i,'score':int(random.randint(15,60)*skill[u['name']]),'results':[]} for i,u in enumerate(ps)]
  for p in pl: p['rank']=1+sum(1 for q in pl if q['score']>p['score'])
  pl.sort(key=lambda p:p['rank'])
  t=(now-datetime.timedelta(days=gi*3, hours=gi)).isoformat()
  results.append({'id':str(uuid.uuid4()),'room_id':None,'room_code':'ABC123','room_name':'Friday dice night','game':'double_six','round':gi+1,'rules':{'dice':2,'results':5},'players':pl,'player_ids':[p['user_id'] for p in pl],'winner_names':[p['name'] for p in pl if p['rank']==1],'top_score':pl[0]['score'],'started_at':None,'finished_at':t})
db={'users':users,'rooms':[],'players':[],'events':[],'seq':1,'results':results}
me={'id':users[0]['id'],'email':users[0]['email'],'user_metadata':{'name':'Ali'}}
INIT=f"localStorage.setItem('mockdb', {json.dumps(json.dumps(db))}); sessionStorage.setItem('mockuser', {json.dumps(json.dumps(me))});"
async def main():
  async with async_playwright() as pw:
    b=await pw.chromium.launch(**({'executable_path': os.environ['CHROME']} if os.environ.get('CHROME') else {}),args=['--no-sandbox'])
    errs=[]
    for w,h,tag,dpr in [(1200,900,'',1),(390,844,'-phone',2)]:
      ctx=await b.new_context(viewport={'width':w,'height':h},device_scale_factor=dpr)
      await ctx.route('**/supabase.js', lambda r: r.fulfill(body=MOCK, content_type='application/javascript'))
      await ctx.route('**/js/config.js', lambda r: r.fulfill(body=CFG, content_type='application/javascript'))
      await ctx.add_init_script(INIT)
      p=await ctx.new_page(); p.on('pageerror',lambda e:errs.append(str(e)))
      await p.goto('http://localhost:8765/index.html#/leaderboard'); await p.wait_for_selector('.lrows li'); await p.wait_for_timeout(600)
      await p.screenshot(path=OUT+f'16-leaderboard{tag}.png', full_page=True)
      if not tag:
        await p.click('[data-o="avg"]'); await p.wait_for_selector('.lrows li'); await p.wait_for_timeout(300)
        print('avg order', await p.eval_on_selector_all('.lrows li .who2 b','e=>e.map(x=>x.textContent)'))
        await p.click('[data-p="week"]'); await p.wait_for_timeout(500); print('week rows', await p.eval_on_selector_all('.lrows li','e=>e.length'))
        await p.click('[data-p="all"]'); await p.click('[data-o="wins"]'); await p.wait_for_timeout(400)
        await p.goto('http://localhost:8765/index.html#/history'); await p.wait_for_selector('.gitem'); await p.wait_for_timeout(300)
        await p.screenshot(path=OUT+'12-history.png', full_page=True)
      await ctx.close()
    print('errors',errs)
    await b.close()
asyncio.run(main())
