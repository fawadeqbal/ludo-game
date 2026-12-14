# Invites with the stand-in backend: run `python3 -m http.server 8765` in the repo root, then `python3 tests/e2e_invites.py`.
# Sara gets invites from Ali: each one pops up on her home screen once, then lives on the Tournaments or Rooms page
# with a count on the button. Joining or declining clears it, and a tournament that has started never shows up.
import asyncio, os, json
from playwright.async_api import async_playwright
OUT=os.environ.get('OUT','docs/screenshots/')
BASE='http://localhost:8765/index.html'
MOCK=open(os.path.join(os.path.dirname(__file__),'mock-supabase.js')).read()
CFG="window.GAME_NIGHT_CONFIG={supabaseUrl:'https://example.supabase.co',supabaseKey:'test'};"
SEED = r"""async () => {
  localStorage.clear();
  const c = window.supabase.createClient();
  const names = ['Ali', 'Sara', 'Omar', 'Dina'];
  const U = names.map(n => ({id: crypto.randomUUID(), email: n.toLowerCase() + '@example.com', user_metadata: {name: n}}));
  localStorage.setItem('mockdb', JSON.stringify({users: U.map(u => ({id: u.id, email: u.email, password: 'secret123', name: u.user_metadata.name})), rooms: [], players: [], events: [], seq: 1}));
  const as = u => sessionStorage.setItem('mockuser', JSON.stringify(u));
  const rpc = async (u, n, a) => { as(u); const r = await c.rpc(n, a); if (r.error) throw new Error(n + ': ' + r.error.message); return r.data; };
  const [A, S, O, D] = U;
  for (const f of [S, O]) { await rpc(A, 'friend_request', {p_user: f.id}); await rpc(f, 'friend_request', {p_user: A.id}); }
  const t1 = await rpc(A, 'tournament_create', {p_name: 'Friday Cup', p_game: 'double_six', p_rules: {dice: 2, results: 1}, p_max: 8});
  await rpc(A, 'invite_friend', {p_to: S.id, p_code: t1});
  const r1 = await rpc(A, 'room_create', {p_game: 'double_six', p_name: 'Saturday dice', p_rules: {dice: 2, results: 1}});
  await rpc(A, 'invite_friend', {p_to: S.id, p_code: r1});
  // A tournament Sara was invited to that has already started: its invite must never show.
  const t2 = await rpc(A, 'tournament_create', {p_name: 'Old Cup', p_game: 'double_six', p_rules: {dice: 2, results: 1}, p_max: 8});
  await rpc(A, 'invite_friend', {p_to: S.id, p_code: t2});
  await rpc(O, 'tournament_join', {p_code: t2});
  const t2id = JSON.parse(localStorage.getItem('mockdb')).tours.find(t => t.code === t2).id;
  await rpc(A, 'tournament_start', {p_t: t2id});
  as(S);
  return {t1, r1, t2, sara: S.id};
}"""
errs=[]; fails=[]
def check(ok, what):
  print(('ok   ' if ok else 'FAIL ')+what)
  if not ok: fails.append(what)
async def shot(p, name, full=False, wait=500):
  await p.bring_to_front(); await p.wait_for_timeout(wait); await p.screenshot(path=OUT+name, full_page=full); print('shot', name)
async def main():
  os.makedirs(OUT, exist_ok=True)
  async with async_playwright() as pw:
    b=await pw.chromium.launch(**({'executable_path': os.environ['CHROME']} if os.environ.get('CHROME') else {}), args=['--no-sandbox'])
    ctx=await b.new_context(device_scale_factor=2, has_touch=True, is_mobile=True)
    await ctx.route('**/supabase.js', lambda r: r.fulfill(body=MOCK, content_type='application/javascript'))
    await ctx.route('**/js/config.js', lambda r: r.fulfill(body=CFG, content_type='application/javascript'))
    p=await ctx.new_page(); await p.set_viewport_size({'width':390,'height':844})
    p.on('pageerror', lambda e: errs.append(str(e)))
    p.on('console', lambda m: m.type=='error' and errs.append('console: '+m.text))
    await p.goto(BASE+'#/'); await p.wait_for_timeout(500)
    S=await p.evaluate(SEED); print('seed', json.dumps(S))
    invites=lambda: p.evaluate(f"JSON.parse(localStorage.getItem('mockdb')).invites.filter(i=>i.to_id==='{S['sara']}')")
    check(len(await invites())==2, 'the invite to the started tournament was cleared')
    await p.reload(); await p.wait_for_selector('#invs .inv', timeout=8000)
    titles=await p.eval_on_selector_all('#invs .inv b', 'els=>els.map(e=>e.textContent)')
    check(sorted(titles)==['Friday Cup','Saturday dice'], 'home shows the two open invites: %s' % titles)
    await p.wait_for_timeout(800)
    check(await p.inner_text('.mbtn.cup .badge')=='1', 'Tournament button shows 1')
    check(await p.inner_text('[data-badge=rinv]')=='1', 'Rooms tile shows 1')
    await shot(p,'i1-home-invites-once-phone.png', wait=300)
    check(all(i.get('dismissed_at') for i in await invites()), 'shown invites are marked as seen on the server')
    # Second visit: no pop-ups, the counts stay
    await p.reload(); await p.wait_for_selector('.menu'); await p.wait_for_timeout(1500)
    check(await p.locator('#invs .inv').count()==0, 'invites do not pop up again')
    check(await p.inner_text('.mbtn.cup .badge')=='1', 'Tournament button still shows 1')
    # Tournaments page lists it
    await p.click('.mbtn.cup'); await p.wait_for_selector('#pinv:not([hidden]) li', timeout=8000)
    check('Friday Cup' in await p.inner_text('#pinv'), 'Tournaments page lists the invite')
    await shot(p,'i2-tournament-invitations-phone.png', wait=600)
    await p.click('#pinv a.fbtn'); await p.wait_for_selector('#jb', timeout=8000); await p.click('#jb'); await p.wait_for_selector('.codebig', timeout=8000)
    await p.goto(BASE+'#/tournaments'); await p.wait_for_selector('#tl .titem', timeout=8000); await p.wait_for_timeout(800)
    check(await p.locator('#pinv li').count()==0, 'joined: the invitation is gone')
    # Rooms page lists the room invite; decline it
    await p.goto(BASE+'#/rooms'); await p.wait_for_selector('#pinv:not([hidden]) li', timeout=8000)
    await p.click('#pinv [data-dec]'); await p.wait_for_timeout(800)
    check(len(await invites())==0, 'declined: no invites left for Sara')
    await p.goto(BASE+'#/'); await p.wait_for_selector('.menu'); await p.wait_for_timeout(1200)
    check(await p.locator('.mbtn.cup .badge').is_hidden() and await p.locator('[data-badge=rinv]').is_hidden(), 'badges are gone')
    # UI text can't be selected, inputs can
    us=await p.evaluate("[getComputedStyle(document.querySelector('.logo')).userSelect, getComputedStyle(document.body).webkitTouchCallout]")
    check(us[0]=='none', 'title text is not selectable (%s)' % us)
    await p.goto(BASE+'#/friends'); await p.wait_for_selector('#fq')
    check(await p.evaluate("getComputedStyle(document.querySelector('#fq')).userSelect")!='none', 'inputs can still be typed in and selected')
    print('ERRORS:', errs or 'none'); print('FAILS:', fails or 'none')
    await b.close()
asyncio.run(main())
