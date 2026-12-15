# Player profiles, achievements and the leaderboard "results each" filter, with the stand-in backend.
# Run `python3 -m http.server 8765` in the repo root, then `python3 tests/e2e_profile.py`.
# Sara filters the leaderboard to games of 3 results (ranked by points), taps Ali, sees his trophies
# and badges, sends a friend request, goes back, then opens her own profile with her achievements.
import asyncio, os, json
from playwright.async_api import async_playwright
OUT=os.environ.get('OUT','docs/screenshots/')
BASE='http://localhost:8765/index.html'
MOCK=open(os.path.join(os.path.dirname(__file__),'mock-supabase.js')).read()
CFG="window.GAME_NIGHT_CONFIG={supabaseUrl:'https://example.supabase.co',supabaseKey:'test'};"
SEED = r"""async () => {
  localStorage.clear();
  const names = ['Ali', 'Sara', 'Omar', 'Dina'];
  const U = names.map(n => ({id: crypto.randomUUID(), email: n.toLowerCase() + '@example.com', user_metadata: {name: n}}));
  const [A, S, O, D] = U;
  const day = d => new Date(Date.UTC(2026, 11, d, 18)).toISOString();
  const res = (v, rolls) => ({rolls: rolls || [[Math.min(6, v - 1), 1]], value: v, cancelled: false});
  const game = (d, n, ps) => ({id: crypto.randomUUID(), room_id: null, room_code: 'ABCDEF', room_name: 'Dice night', game: 'double_six', round: 1,
    rules: {dice: 2, results: n, timer: 15}, players: ps.map((p, i) => ({user_id: p[0].id, name: p[0].user_metadata.name, seat: i, score: p[1], rank: p[2], results: p[3] || []})),
    player_ids: ps.map(p => p[0].id), winner_names: ps.filter(p => p[2] === 1).map(p => p[0].user_metadata.name), top_score: Math.max(...ps.map(p => p[1])), started_at: day(d), finished_at: day(d)});
  const results = [
    game(1, 3, [[A, 45, 1, [res(33, [[6, 6], [6, 6], [6, 3]]), res(7), res(5)]], [S, 20, 2, [{rolls: [[6, 6], [6, 6], [6, 6]], value: 0, cancelled: true}, res(12), res(8)]]]),
    game(2, 3, [[A, 30, 1], [O, 12, 2]]),
    {...game(3, 3, [[A, 25, 1], [S, 24, 2]]), room_id: 'room-final-1'},
    game(4, 3, [[S, 40, 1], [O, 10, 2], [D, 9, 3]]),
    game(5, 5, [[O, 70, 1], [A, 60, 2], [S, 20, 3]]),
    game(6, 5, [[S, 66, 1], [D, 50, 2]])
  ];
  const tour = (id, name, d, champ, ps) => ({t: {id, code: id.slice(0, 6).toUpperCase(), name, game: 'double_six', rules: {dice: 2, results: 1, timer: 15}, host_id: A.id, status: 'finished', max_players: 8, rounds: 2,
    champion_id: champ.id, champion_name: champ.user_metadata.name, created_at: day(d), started_at: day(d), finished_at: day(d), updated_at: day(d)},
    p: ps.map(([u, out]) => ({tournament_id: id, user_id: u.id, name: u.user_metadata.name, out_round: out, joined_at: day(d)}))});
  const t1 = tour('aaaaaaaa-0000-4000-8000-000000000001', 'Friday Night Cup', 7, A, [[A, null], [S, 2], [O, 1], [D, 1]]);
  const t2 = tour('aaaaaaaa-0000-4000-8000-000000000002', 'Eid Cup', 9, S, [[S, null], [A, 2], [O, 1], [D, 1]]);
  const t3 = tour('aaaaaaaa-0000-4000-8000-000000000003', 'Ramadan Cup', 11, A, [[A, null], [O, 2], [S, 1], [D, 1]]);
  const match = (t, round, slot, a, b, sa, sb, room) => ({id: crypto.randomUUID(), tournament_id: t.t.id, round, slot, p1_id: a.id, p1_name: a.user_metadata.name, p2_id: b.id, p2_name: b.user_metadata.name,
    p1_score: sa, p2_score: sb, winner_id: sa > sb ? a.id : b.id, winner_name: (sa > sb ? a : b).user_metadata.name, status: 'done', room_id: room || null, replays: 0, walkover: false, updated_at: day(7)});
  const tmatches = [match(t1, 1, 0, A, O, 9, 4), match(t1, 1, 1, S, D, 8, 3), match(t1, 2, 0, A, S, 25, 24, 'room-final-1')];
  localStorage.setItem('mockdb', JSON.stringify({users: U.map(u => ({id: u.id, email: u.email, password: 'secret123', name: u.user_metadata.name})),
    rooms: [], players: [], events: [], seq: 1, results, tours: [t1.t, t2.t, t3.t], tplayers: [...t1.p, ...t2.p, ...t3.p], tmatches, friendships: [], invites: [], codes: {}}));
  sessionStorage.setItem('mockuser', JSON.stringify(S));
  return {A: A.id, S: S.id, O: O.id};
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
    await p.goto(BASE+'#/'); await p.wait_for_timeout(400)
    ids=await p.evaluate(SEED); print('seed', json.dumps(ids))
    await p.goto(BASE+'#/leaderboard'); await p.reload(); await p.wait_for_selector('.lrows li', timeout=8000)
    await p.wait_for_selector('#lbr:not([hidden])', timeout=6000)
    chips=await p.eval_on_selector_all('#lbr button', 'els=>els.map(e=>e.textContent)')
    check(chips==['All','3','5'], f'the filter offers the settings that were played: {chips}')
    names=await p.eval_on_selector_all('.lrows li b', 'els=>els.map(e=>e.textContent)')
    check(len(names)==4, f'all games: 4 players {names}')
    await p.click('#lbr [data-r="3"]'); await p.wait_for_selector('#lbr [data-r="3"][aria-pressed=true]', timeout=6000); await p.wait_for_selector('.lrows li', timeout=6000)
    check(await p.get_attribute('[data-o="points"]','aria-pressed')=='true', 'picking 3 results ranks by points')
    sub=await p.inner_text('.page p'); check('3 rolls each' in sub, f'heading says which games count: "{sub}"')
    rows=await p.eval_on_selector_all('.lrows li', "els=>els.map(e=>[e.querySelector('b').textContent, e.querySelector('[data-l=Points]').textContent])")
    print('3-result board', rows)
    check(rows==[['Ali','100'],['Sara','84'],['Omar','22'],['Dina','9']], 'points count only games of 3 results')
    await shot(p,'p1-leaderboard-results-filter-phone.png', wait=600)
    await p.click('#lbr [data-r="5"]'); await p.wait_for_selector('#lbr [data-r="5"][aria-pressed=true]', timeout=6000); await p.wait_for_timeout(400)
    rows=await p.eval_on_selector_all('.lrows li', "els=>els.map(e=>[e.querySelector('b').textContent, e.querySelector('[data-l=Points]').textContent])")
    check(rows[0]==['Sara','86'] and len(rows)==4, f'5-result board: {rows}')
    # Tap Ali on the leaderboard -> his profile
    await p.click(f'.lrows li[data-prof="{ids["A"]}"]'); await p.wait_for_selector('.phero', timeout=8000)
    check(p.url.endswith('#/u/'+ids['A']), 'tapping a player opens their profile')
    check((await p.inner_text('.phero h2'))=='Ali', 'profile shows the name')
    cab=await p.eval_on_selector_all('.cab .cb', "els=>els.map(e=>e.querySelector('b').textContent+' '+e.querySelector('span:last-child').textContent)")
    check(cab==['2 Champion','1 Runner-up','0 Semi-finals'], f'trophy cabinet counts titles and finals: {cab}')
    tl=await p.inner_text('.trl'); check('Ramadan Cup' in tl and 'Friday Night Cup' in tl and 'Runner-up to Sara' in tl, 'trophy list names the tournaments')
    got=await p.eval_on_selector_all('.bd.got b', 'els=>els.map(e=>e.textContent)'); print('Ali badges', got)
    check('Champion ×2' in got and 'High roller' in got and 'Hat-trick' in got, 'badges: champion x2, high roller, hat-trick')
    check(await p.locator('#radd').count()==1, 'a stranger gets an Add friend button')
    await shot(p,'p2-player-profile-phone.png', wait=600)
    await shot(p,'p3-player-badges-phone.png', full=True, wait=200)
    await p.click('#radd'); await p.wait_for_selector('#relb .pill', timeout=6000)
    check('request sent' in (await p.inner_text('#relb')).lower(), 'Add friend sends a request')
    # Back returns to the leaderboard
    await p.click('a.back[data-hist]'); await p.wait_for_selector('.lrows li', timeout=8000)
    check('#/leaderboard' in p.url, 'Back returns to the leaderboard')
    # Everything on a profile opens its details
    await p.goto(BASE+'#/u/'+ids['A']); await p.wait_for_selector('.phero', timeout=8000)
    await p.click('.bd[data-b="champ"]'); await p.wait_for_selector('.sheetm .trl li', timeout=6000)
    tn=await p.eval_on_selector_all('.sheetm .trl li b', 'els=>els.map(e=>e.textContent)')
    check(sorted(tn)==['Friday Night Cup','Ramadan Cup'], f'the Champion badge lists the tournaments won: {tn}')
    await shot(p,'p5-badge-which-tournaments-phone.png', wait=400)
    await p.click('.sheetm .trl li:has-text("Friday Night Cup")'); await p.wait_for_selector('.tsum .mlist', timeout=6000)
    txt=await p.inner_text('.tsum')
    check('Champion' in txt and 'Runner-up' in txt and '25 – 24' in txt and 'Semi-final' in txt, 'the tournament opens with its champion, runner-up and every match')
    await shot(p,'p6-tournament-summary-phone.png', wait=400)
    await p.click('.tsum .mlist li.tap'); await p.wait_for_selector('.sch', timeout=8000)
    check('Friday Night Cup' in await p.inner_text('.sch .tlink'), "a match opens its scorecard, which links back to the tournament")
    await p.click('.sch .tlink'); await p.wait_for_selector('.tsum h2', timeout=6000)
    check((await p.inner_text('.tsum h2'))=='Friday Night Cup', 'the scorecard opens the tournament summary')
    await p.click('.sheetm .x'); await p.click('a.back[data-hist]'); await p.wait_for_selector('.phero', timeout=8000)
    check('#/u/' in p.url, 'Back returns to the profile')
    await p.click('.bd[data-b="high"]'); await p.wait_for_selector('.sheetm .pgl li', timeout=6000)
    gl=await p.eval_on_selector_all('.sheetm .pgl small', 'els=>els.map(e=>e.textContent)')
    check(len(gl)==1 and 'best roll 33' in gl[0], f'High roller lists the game with the 33: {gl}')
    await shot(p,'p7-badge-which-games-phone.png', wait=400)
    await p.click('.sheetm .x')
    await p.click('.phero .kp[data-gl="wins"]'); await p.wait_for_selector('.sheetm .pgl li', timeout=6000)
    check(await p.locator('.sheetm .pgl li').count()==3, 'Wins opens the 3 games Ali won')
    await p.click('.sheetm .x')
    await p.click('.cb[data-tl="finals"]'); await p.wait_for_selector('.sheetm .trl li', timeout=6000)
    check('Eid Cup' in await p.inner_text('.sheetm .trl'), 'the Runner-up trophy lists Eid Cup')
    await p.click('.sheetm .x')
    # A game Sara didn't play in still opens, without its room code
    other=await p.evaluate("JSON.parse(localStorage.getItem('mockdb')).results.find(g=>g.finished_at.startsWith('2026-12-02')).id")
    await p.click(f'.rf[data-g="{other}"]'); await p.wait_for_selector('.sch', timeout=8000)
    meta=await p.inner_text('.sch .meta'); check('Room' not in meta, f"another player's game opens without its room code: {meta}")
    check('Omar' in await p.inner_text('.page'), 'the scorecard shows both players')
    # Own profile shows achievements too
    await p.goto(BASE+'#/profile'); await p.wait_for_selector('#ach .trophies2', timeout=8000)
    cab=await p.eval_on_selector_all('#ach .cab .cb b', 'els=>els.map(e=>e.textContent)')
    check(cab==['1','1','1'], f"Sara's own cabinet: 1 title, 1 final, 1 semi {cab}")
    await p.wait_for_timeout(2200); await p.evaluate("document.querySelector('#ach').scrollIntoView()")
    await shot(p,'p4-my-achievements-phone.png', wait=400)
    # Opening your own id shows your own profile page
    await p.goto(BASE+'#/u/'+ids['S']); await p.wait_for_selector('#avb', timeout=8000)
    check(await p.locator('.phero').count()==0, 'your own id opens your own profile')
    await p.wait_for_selector('#ach .pstats', timeout=8000)
    check(await p.locator('#ach .sk-page').count()==0, 'your own id finishes loading (no skeleton left)')
    # A stalled request gives up with Try again instead of loading for ever
    await p.evaluate("sessionStorage.setItem('mockhang', '^player_profile$')")
    await p.goto(BASE+'#/profile'); await p.wait_for_selector('#ach [data-retry]', timeout=16000)
    check(await p.locator('#ach .sk-page').count()==0, 'a stalled profile shows an error, not a skeleton')
    await p.evaluate("sessionStorage.removeItem('mockhang')"); await p.click('#ach [data-retry]')
    await p.wait_for_selector('#ach .pstats', timeout=8000); check(True, 'Try again loads the profile')
    # In a room lobby, tap a player
    await p.evaluate("""async () => { const c = window.supabase.createClient(); const me = JSON.parse(sessionStorage.getItem('mockuser'));
      const code = (await c.rpc('room_create', {p_game: 'double_six', p_name: 'Tea break', p_rules: {dice: 2, results: 3}})).data;
      const db = JSON.parse(localStorage.getItem('mockdb')); const o = db.users.find(u => u.name === 'Omar');
      sessionStorage.setItem('mockuser', JSON.stringify({id: o.id, email: o.email, user_metadata: {name: 'Omar'}})); await c.rpc('room_join', {p_code: code});
      sessionStorage.setItem('mockuser', JSON.stringify(me)); location.hash = '#/room/' + code; }""")
    await p.wait_for_selector(f'.plist li[data-prof="{ids["O"]}"]', timeout=8000)
    await p.click(f'.plist li[data-prof="{ids["O"]}"] .nm'); await p.wait_for_selector('.phero', timeout=8000)
    check((await p.inner_text('.phero h2'))=='Omar', 'tapping a player in a room lobby opens their profile')
    print('ERRORS:', errs or 'none'); print('FAILS:', fails or 'none')
    await b.close()
asyncio.run(main())
