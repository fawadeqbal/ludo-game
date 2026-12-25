// /team/, /team/<person>/, their photos (/team-photo/<person>.jpg) and /sitemap-team.xml. Routes are in vercel.json.
// Read from the admin panel's Website team on every request, kept for a minute by Vercel's cache.
import {page, playBtn} from '../lib/layout.mjs';
import {fetchTeam, fetchPhoto, cleanSlug, teamPage, personPage, teamSitemap} from '../lib/team.mjs';

const FRESH = 'public, max-age=0, s-maxage=60, stale-while-revalidate=60';
const say = (h1, p) => `<section class="sec"><div class="wrap center pad"><h1>${h1}</h1><p class="lead">${p}</p><div class="ctas center">${playBtn('Play now')}<a class="btn soft" href="/team/">The team</a></div></div></section>`;

export default async function handler(req, res) {
  const q = new URL(req.url, 'http://x').searchParams;
  const view = q.get('view');
  const send = (status, type, cache, body) => { res.statusCode = status; res.setHeader('Content-Type', type); res.setHeader('Cache-Control', cache); res.end(body); };
  const html = (status, cache, p) => send(status, 'text/html; charset=utf-8', cache, page(p));

  let team;
  try { team = await fetchTeam(); }
  catch (e) {
    console.error(e);
    if (view === 'photo' || view === 'sitemap') return send(503, 'text/plain; charset=utf-8', 'no-store', 'Try again in a minute.');
    return html(503, 'no-store', {path: '/team/', title: 'The team', description: 'The team behind Game Night.', noindex: true, body: say('The team page didn\'t load', 'Try again in a minute.')});
  }

  // PREVIEW ONLY: made-up people, to look at photos and odd lengths.
  const ph = '11111111-1111-4111-8111-111111111111.jpg', at = '2026-12-25T00:00:00Z';
  const demo = [{slug: 'sample-one', name: 'Sample One', role: 'Sample role', intro: 'A sample sentence about a sample person.', bio: 'Sample text.', links: [{label: 'Facebook', url: 'https://example.com'}, {label: 'YouTube', url: 'https://example.com'}], support: true, photo: ph, updatedAt: at},
    {slug: 'sample-two', name: 'Samplewithaverylongnamethatdoesnotbreak Personwithalongone', role: 'A much longer role that runs over a few lines, to see how it sits', intro: 'A long sentence about a sample person that goes on for the full two hundred characters the admin panel lets you type, so the card has to grow without looking odd next to a shorter one. End.', bio: 'Text', links: [], support: true, photo: null, updatedAt: at},
    {slug: 'sample-three', name: 'نمونہ شخص', role: 'نمونہ', intro: 'یہ ایک نمونہ ہے۔', bio: 'یہ ایک نمونہ ہے۔', links: [], support: false, photo: null, updatedAt: at}];
  if (view.startsWith('demo') || /^sample-/.test(q.get('slug') || '')) team = demo;
  if (view === 'demolist') return html(200, FRESH, teamPage(team));
  if (view === 'sitemap') return send(200, 'application/xml; charset=utf-8', 'public, max-age=0, s-maxage=3600', teamSitemap(team));
  if (view === 'list') return html(200, FRESH, teamPage(team));

  const slug = cleanSlug(String(q.get('slug') || '').replace(/\.jpg$/, ''));
  const p = slug && team.find(x => x.slug === slug);
  if (view === 'photo') {
    const file = p && await fetchPhoto(p).catch(() => null);
    return file ? send(200, 'image/jpeg', 'public, max-age=3600, s-maxage=60, stale-while-revalidate=60', file) : send(404, 'text/plain; charset=utf-8', 'public, max-age=0, s-maxage=30', 'No photo');
  }
  if (!p) return html(404, 'public, max-age=0, s-maxage=30', {path: '/team/', title: 'Page not found', description: 'This page doesn\'t exist.', noindex: true, body: say('That page isn\'t here', 'The link may be old. Meet the team instead.')});
  return html(200, FRESH, personPage(p, team));
}
