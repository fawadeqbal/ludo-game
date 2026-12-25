// The team pages: what visitors get, with the database and Storage stood in for. Run: npm test
import test from 'node:test';
import assert from 'node:assert/strict';
import handler from '../api/team.js';
import {cleanSlug, initials, andList, teamCard} from '../lib/team.mjs';

const PH = '11111111-1111-4111-8111-111111111111.jpg';
const at = '2026-12-25T10:00:00+00:00';
const TEAM = [
  {slug: 'ali-raza', name: 'Ali Raza', role: 'Testing', intro: 'Tests <b>things</b>.', bio: 'One\nline\n\nTwo & "three"', links: [{label: 'Site', url: 'https://x.co/a?b=1&c=2'}, {label: 'Bad', url: 'javascript:alert(1)'}], support: true, photo: PH, updatedAt: at},
  {slug: 'sana', name: 'Sana', role: '', intro: '', bio: '', links: [], support: false, photo: null, updatedAt: at}
];
let asked = [];
const stand = (team, photo = true) => { asked = []; globalThis.fetch = async (url, o) => { asked.push([url, o]);
  if (url.endsWith('/rpc/site_team')) return team ? new Response(JSON.stringify(team), {headers: {'content-type': 'application/json'}}) : new Response('{}', {status: 404});
  if (url.endsWith('/object/team/' + PH) && photo) return new Response(new Uint8Array([255, 216, 255]), {headers: {'content-type': 'image/jpeg'}});
  return new Response('{}', {status: 400, headers: {'content-type': 'application/json'}}); }; };
const get = async url => { const r = {headers: {}, setHeader(k, v) { this.headers[k] = v; }, end(b) { this.body = b; }}; await handler({url}, r); r.text = String(r.body); return r; };
console.error = () => {};

test('the team page lists everyone in order, with support', async () => {
  stand(TEAM); const r = await get('/api/team?view=list');
  assert.equal(r.statusCode, 200); assert.match(r.headers['Cache-Control'], /s-maxage=60/);
  assert.ok(r.text.indexOf('Ali Raza') < r.text.indexOf('href="/team/sana/"'));
  assert.match(r.text, /<title>The team behind Game Night<\/title>/);
  assert.match(r.text, /\/team-photo\/ali-raza\.jpg\?v=\w+/); assert.match(r.text, />S<\/span><\/span>/);
  assert.match(r.text, /tphoto t0/); assert.match(r.text, /tphoto t1/);
  assert.match(r.text, /Ali Raza is also Game Night's support team/);
  assert.ok(!r.text.includes('<b>things')); assert.match(r.text, /rel="canonical" href="[^"]+\/team\/"/);
});
test('nobody on support: no support box', async () => { stand([TEAM[1]]); assert.ok(!(await get('/api/team?view=list')).text.includes('class="thelp"')); });
test('a person\'s page has their words, safely, and a share picture', async () => {
  stand(TEAM); const r = await get('/api/team?view=person&slug=ali-raza');
  assert.equal(r.statusCode, 200); assert.match(r.text, /<title>Ali Raza \| Game Night team<\/title>/);
  assert.match(r.text, /property="og:image" content="[^"]+\/og\/team\/ali-raza\.png\?v=\w+"/); assert.match(r.text, /property="og:type" content="profile"/);
  assert.match(r.text, /<p dir="auto">One<br>line<\/p><p dir="auto">Two &amp; &quot;three&quot;<\/p>/);
  assert.match(r.text, /href="https:\/\/x\.co\/a\?b=1&amp;c=2"/); assert.ok(!/href="javascript/.test(r.text));
  for (const m of r.text.matchAll(/<script type="application\/ld\+json">(.*?)<\/script>/g)) JSON.parse(m[1]);
});
test('no words and no photo still makes a tidy page', async () => { stand(TEAM); const r = await get('/api/team?view=person&slug=sana'); assert.equal(r.statusCode, 200); assert.ok(!r.text.includes('About Sana') && !r.text.includes('undefined')); });
test('someone hidden or unknown is not found', async () => { stand(TEAM); for (const s of ['nobody', '..%2Fx', '']) { const r = await get('/api/team?view=person&slug=' + s); assert.equal(r.statusCode, 404); assert.match(r.text, /noindex/); } });
test('photos come only from the person\'s own file', async () => {
  stand(TEAM); let r = await get('/api/team?view=photo&slug=ali-raza'); assert.equal(r.statusCode, 200); assert.equal(r.headers['Content-Type'], 'image/jpeg');
  assert.equal((await get('/api/team?view=photo&slug=sana')).statusCode, 404); assert.equal((await get('/api/team?view=photo&slug=nobody')).statusCode, 404);
  stand([{...TEAM[0], photo: '../avatars/x.jpg'}]); assert.equal((await get('/api/team?view=photo&slug=ali-raza')).statusCode, 404); assert.equal(asked.length, 1);
  stand(TEAM, false); assert.equal((await get('/api/team?view=photo&slug=ali-raza')).statusCode, 404);
});
test('the sitemap lists the page and everyone', async () => { stand(TEAM); const r = await get('/api/team?view=sitemap'); assert.equal((r.text.match(/<loc>/g) || []).length, 3); assert.match(r.text, /<lastmod>2026-12-25/); });
test('nobody shown yet: a short page that search engines skip', async () => { stand([]); const r = await get('/api/team?view=list'); assert.equal(r.statusCode, 200); assert.match(r.text, /noindex/); });
test('the database is out of reach: said plainly, and not kept', async () => { stand(null); const r = await get('/api/team?view=list'); assert.equal(r.statusCode, 503); assert.equal(r.headers['Cache-Control'], 'no-store'); assert.equal((await get('/api/team?view=photo&slug=sana')).statusCode, 503); });
test('small helpers', () => {
  assert.equal(cleanSlug('Haroon-Iqbal'), 'haroon-iqbal'); assert.equal(cleanSlug('a/b'), null); assert.equal(cleanSlug('x'.repeat(61)), null);
  assert.equal(initials('  haroon  iqbal khan'), 'HI'); assert.equal(initials('فواد'), 'ف'); assert.equal(andList(['A', 'B', 'C']), 'A, B and C'); assert.equal(teamCard(TEAM[0]).title, 'Ali Raza');
});
