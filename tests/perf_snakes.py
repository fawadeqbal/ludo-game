# How heavy a snakes game is for a slow phone. Run `python3 -m http.server 8765` in the repo root, then
# `python3 tests/perf_snakes.py`. Sara's phone runs 6x slower (like a cheap Android). While Ali and Sara
# play a few turns it counts slow frames and adds up the time spent on layout, painting and drawing pixels.
import asyncio, os, json, collections
from playwright.async_api import async_playwright
BASE='http://localhost:8765/index.html'
MOCK=open(os.path.join(os.path.dirname(__file__),'mock-supabase.js')).read()
CFG="window.GAME_NIGHT_CONFIG={supabaseUrl:'https://example.supabase.co',supabaseKey:'test'};"
SLOW=float(os.environ.get('SLOW','6'))
GFX=os.environ.get('GFX','')  # full or lite forces the drawing mode; empty leaves it automatic
async def page(ctx, w=390, h=844):
  p=await ctx.new_page(); await p.set_viewport_size({'width':w,'height':h}); return p
async def signup(p, name, email):
  await p.wait_for_selector('#af'); await p.wait_for_timeout(900); await p.fill('#ae', email); await p.click('#ab'); await p.fill('#ac', '123456'); await p.fill('#nmn', name); await p.click('#nmb')
async def roll(p, d):
  await p.evaluate(f"window.__snk=(window.__snk||[]).concat([{d}])")
  await p.wait_for_selector('#hit.go', timeout=20000); await p.click('#hit')
  await p.wait_for_timeout(1000 + 200*d + 3200)
FRAMES="""window.__fr=[];(function f(t){if(window.__last)window.__fr.push(t-window.__last);window.__last=t;requestAnimationFrame(f)})(performance.now())"""
async def main():
  async with async_playwright() as pw:
    b=await pw.chromium.launch(**({'executable_path': os.environ['CHROME']} if os.environ.get('CHROME') else {}), args=['--no-sandbox'])
    ctx=await b.new_context(device_scale_factor=2, has_touch=True, is_mobile=True)
    await ctx.route('**/supabase.js', lambda r: r.fulfill(body=MOCK, content_type='application/javascript'))
    await ctx.route('**/js/config.js', lambda r: r.fulfill(body=CFG, content_type='application/javascript'))
    A=await page(ctx)
    await A.goto(BASE); await signup(A,'Ali','ali@example.com'); await A.wait_for_selector('.menu')
    await A.goto(BASE+'#/new/snakes'); await A.wait_for_selector('#nf'); await A.fill('#rn','Perf')
    await A.click('#cb'); await A.wait_for_selector('.codebig'); code=(await A.inner_text('.codebig')).strip()
    S=await page(ctx)
    await S.goto(BASE+'#/join/'+code); await signup(S,'Sara','sara@example.com'); await S.wait_for_selector('#jb'); await S.click('#jb'); await S.wait_for_selector('.codebig')
    await A.wait_for_function("document.querySelectorAll('.plist li:not(.ghost)').length===2", timeout=8000)
    await A.click('#st'); await S.wait_for_selector('.skboard', timeout=8000); await S.wait_for_timeout(2500)
    if GFX: await S.evaluate("g=>{localStorage.setItem('gn_gfx',g);document.documentElement.classList.toggle('lite',g==='lite')}", GFX)
    cdp=await ctx.new_cdp_session(S)
    await cdp.send('Emulation.setCPUThrottlingRate', {'rate': SLOW})
    await cdp.send('Performance.enable')
    m0={x['name']:x['value'] for x in (await cdp.send('Performance.getMetrics'))['metrics']}
    await b.start_tracing(page=S, categories=['devtools.timeline','disabled-by-default-devtools.timeline'])
    await S.evaluate(FRAMES)
    for d in (2,4,3): await roll(A,d); await roll(S,d if d!=2 else 1)
    fr=await S.evaluate('window.__fr')
    raw=await b.stop_tracing()
    m1={x['name']:x['value'] for x in (await cdp.send('Performance.getMetrics'))['metrics']}
    ev=json.loads(raw)['traceEvents']; tot=collections.Counter(); cnt=collections.Counter()
    for e in ev:
      if e.get('ph')=='X' and e.get('name') in ('Paint','RasterTask','Layout','UpdateLayoutTree','PrePaint','Layerize','UpdateLayer','Commit','ImageDecodeTask','GPUTask'):
        tot[e['name']]+=e.get('dur',0)/1000; cnt[e['name']]+=1
    slow=sum(1 for x in fr if x>50)
    out={'gfx':GFX or 'auto','lite_on_at_end':await S.evaluate("document.documentElement.classList.contains('lite')"),'frames':len(fr),'slow_frames_over_50ms':slow,'worst_ms':round(max(fr)),'avg_ms':round(sum(fr)/len(fr),1),
      'main_thread_task_s':round(m1['TaskDuration']-m0['TaskDuration'],2),'layouts':int(m1['LayoutCount']-m0['LayoutCount']),'style_recalcs':int(m1['RecalcStyleCount']-m0['RecalcStyleCount']),
      **{k+'_ms':round(v) for k,v in tot.items()}, **{k+'_n':v for k,v in cnt.items()}}
    print(json.dumps(out, indent=1))
    await b.close()
asyncio.run(main())
