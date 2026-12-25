// The team: /team/ and a page for each person, /team/haroon-iqbal/. Who is on it, the words and the photos come from
// the admin panel (Website team), through site_team() in supabase/migrations/0086_site_team.sql, so a change there
// shows here within a minute or two, with no deploy. Only people who are shown ever reach this code.
import {esc, abs} from './layout.mjs';
import {SUPABASE_URL, SUPABASE_KEY, BRAND} from './config.mjs';

const auth = {apikey: SUPABASE_KEY, Authorization: `Bearer ${SUPABASE_KEY}`};
const SLUG = /^[a-z0-9]+(-[a-z0-9]+)*$/;
const PHOTO = /^[0-9a-f-]{36}\.jpg$/;
export const cleanSlug = s => { const v = String(s || '').trim().toLowerCase(); return v.length <= 60 && SLUG.test(v) ? v : null; };

/** Everyone shown on the website, in order. Throws when the database can't be reached. */
export async function fetchTeam(ms = 4000) {
  const r = await fetch(`${SUPABASE_URL}/rest/v1/rpc/site_team`, {method: 'POST', body: '{}', signal: AbortSignal.timeout(ms), headers: {...auth, 'Content-Type': 'application/json'}});
  if (!r.ok) throw new Error(`site_team answered ${r.status}`);
  const v = await r.json();
  if (!Array.isArray(v)) throw new Error('site_team gave no list');
  return v.filter(p => p && p.name && cleanSlug(p.slug));
}

/** A person's photo file, or null. Storage gives it out only while the person is shown. */
export async function fetchPhoto(p, ms = 4000) {
  if (!p || !PHOTO.test(p.photo || '')) return null;
  const r = await fetch(`${SUPABASE_URL}/storage/v1/object/team/${p.photo}`, {headers: auth, signal: AbortSignal.timeout(ms)});
  if (!r.ok || !/^image\/jpeg/.test(r.headers.get('content-type') || '')) return null;
  return Buffer.from(await r.arrayBuffer());
}

// Changes when the person is edited, so a new photo or share picture is fetched straight away.
const stamp = p => Math.floor((Date.parse(p.updatedAt) || 0) / 1000).toString(36);
export const photoUrl = p => PHOTO.test(p.photo || '') ? `/team-photo/${p.slug}.jpg?v=${stamp(p)}` : null;
export const pagePath = p => `/team/${p.slug}/`;
export const shareUrl = p => p ? `/og/team/${p.slug}.png?v=${stamp(p)}` : '/og/team.png';

export const initials = name => String(name || '').split(/\s+/).filter(Boolean).slice(0, 2).map(w => [...w][0].toUpperCase()).join('') || '?';
const first = p => String(p.name).split(' ')[0];
export const andList = a => a.length < 2 ? a.join('') : `${a.slice(0, -1).join(', ')} and ${a.at(-1)}`;

// Four looks for the initials that stand in for a missing photo. The same person always gets the same one.
const tone = p => [...p.slug].reduce((n, c) => (n * 31 + c.codePointAt(0)) % 9973, 7) % 4;

const photo = (p, {alt = '', eager = false, cls = ''} = {}) => {
  const src = photoUrl(p);
  // The initials stay underneath, so a photo that fails to load leaves them instead of a gap.
  return `<span class="tphoto t${tone(p)} ${cls}"><span aria-hidden="true">${esc(initials(p.name))}</span>${src
    ? `<img src="${esc(src)}" alt="${esc(alt)}" width="800" height="800" ${eager ? 'fetchpriority="high"' : 'loading="lazy"'} decoding="async" onerror="this.remove()">` : ''}</span>`;
};

const card = (p, h = 'h2') => `<li><a class="tcard" href="${pagePath(p)}">${photo(p)}
  <span class="tbody"><${h} class="tname" dir="auto">${esc(p.name)}</${h}>${p.role ? `<span class="trole" dir="auto">${esc(p.role)}</span>` : ''}${p.intro ? `<span class="tintro" dir="auto">${esc(p.intro)}</span>` : ''}
  <span class="more">More about ${esc(first(p))} <span aria-hidden="true">→</span></span></span></a></li>`;

const support = (helpers, everyone) => !helpers.length ? '' : `<section class="sec tteam"><div class="wrap"><div class="thelp">
  <div><h2>Stuck? The team is here to help</h2><p>${everyone ? 'The people on this page are' : `${esc(andList(helpers.map(p => p.name)))} ${helpers.length > 1 ? 'are' : 'is'}`} also Game Night's support team. Write to us about a game, your account or an idea.</p></div>
  <div class="ctas"><a class="btn gold" href="/contact/">Contact support</a><a class="btn soft" href="/faq/">Read the FAQ</a></div></div></div></section>`;

const org = {'@type': 'Organization', name: BRAND.name, url: abs('/')};
const person = p => ({'@type': 'Person', name: p.name, url: abs(pagePath(p)), ...(p.role ? {jobTitle: p.role} : {}), ...(p.intro ? {description: p.intro} : {}),
  ...(photoUrl(p) ? {image: abs(photoUrl(p))} : {}), ...(p.links?.length ? {sameAs: p.links.map(l => l.url)} : {}), worksFor: org});

/** What page() in layout.mjs needs for /team/. */
export function teamPage(team) {
  const helpers = team.filter(p => p.support), names = andList(team.map(p => p.name));
  const all = helpers.length === team.length;
  return {
    path: '/team/', title: 'The team', fullTitle: 'The team behind Game Night',
    description: team.length && names.length <= 110 ? `Meet the people behind Game Night: ${names}.` : 'Meet the people behind Game Night.',
    crumbs: [{name: 'Our team', path: '/team/'}], ogImage: abs(shareUrl(null)), ogTitle: 'The team behind Game Night', noindex: !team.length,
    ld: [{'@context': 'https://schema.org', '@type': 'AboutPage', name: 'The team behind Game Night', url: abs('/team/'), mainEntity: {...org, member: team.map(person)}}],
    body: `<section class="hero thero"><div class="wrap"><p class="kicker">Our team</p><h1>The people behind Game Night</h1>
      <p class="lead">${team.length ? `Meet the ${team.length > 1 ? 'team' : 'person'} who dreamed it up, built it and ${team.length > 1 ? 'keep' : 'keeps'} making it better.` : 'This page is being set up. Come back soon.'}</p></div></section>`
      + (team.length ? `<section class="sec tlist"><div class="wrap"><ul class="tgrid n${Math.min(team.length, 5)}">${team.map(p => card(p)).join('')}</ul></div></section>` : '')
      + support(helpers, all)
  };
}

const prose = text => String(text || '').split(/\n\s*\n/).map(s => s.trim()).filter(Boolean).map(s => `<p dir="auto">${esc(s).replace(/\n/g, '<br>')}</p>`).join('');

/** What page() needs for one person's page. */
export function personPage(p, team) {
  const rest = team.filter(x => x.slug !== p.slug), bio = prose(p.bio), links = (p.links || []).filter(l => /^https:\/\//.test(l.url || ''));
  const about = p.intro || (p.role ? `${p.role} at Game Night.` : `${p.name} is part of the team behind Game Night.`);
  return {
    path: pagePath(p), title: p.name, fullTitle: `${p.name} | Game Night team`, description: about,
    crumbs: [{name: 'Our team', path: '/team/'}, {name: p.name, path: pagePath(p)}], ogType: 'profile', ogImage: abs(shareUrl(p)), ogTitle: `${p.name} | Game Night team`,
    ld: [{'@context': 'https://schema.org', '@type': 'ProfilePage', url: abs(pagePath(p)), ...(p.updatedAt ? {dateModified: p.updatedAt} : {}), mainEntity: person(p)}],
    body: `<section class="hero thero"><div class="wrap tone">${photo(p, {alt: `Photo of ${p.name}`, eager: true, cls: 'big'})}
      <div class="copy">${p.role ? `<p class="kicker" dir="auto">${esc(p.role)}</p>` : ''}<h1 dir="auto">${esc(p.name)}</h1>${p.intro ? `<p class="lead" dir="auto">${esc(p.intro)}</p>` : ''}
      ${p.support ? '<p class="tsup"><span aria-hidden="true">💬</span> On the support team</p>' : ''}
      ${p.support || links.length ? `<div class="ctas">${p.support ? '<a class="btn gold" href="/contact/">Contact support</a>' : ''}${links.map(l => `<a class="btn glass" href="${esc(l.url)}" rel="noopener" target="_blank">${esc(l.label)}</a>`).join('')}</div>` : ''}</div></div></section>`
      + (bio ? `<section class="sec tbio"><div class="wrap"><article class="prose"><h2>About ${esc(first(p))}</h2>${bio}</article></div></section>` : '')
      + (rest.length ? `<section class="sec tint"><div class="wrap"><h2 class="center">The rest of the team</h2><ul class="tgrid small-cards n${Math.min(rest.length, 5)}">${rest.map(x => card(x, 'h3')).join('')}</ul><p class="center tall"><a class="btn soft" href="/team/">See everyone</a></p></div></section>` : '')
  };
}

/** The share picture's words (lib/og.mjs draws it). */
export const teamCard = p => p
  ? {kicker: 'The Game Night team', title: p.name, sub: p.role || p.intro, initial: initials(p.name), footer: 'Free board games with friends'}
  : {kicker: 'Our team', title: 'The team behind Game Night', sub: 'Meet the people who make it', footer: 'Free board games with friends'};

/** /sitemap-team.xml: the team page and everyone on it. */
export const teamSitemap = team => `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
${team.length ? [['/team/', team.map(p => p.updatedAt).filter(Boolean).sort().at(-1)], ...team.map(p => [pagePath(p), p.updatedAt])]
    .map(([path, at]) => `  <url><loc>${esc(abs(path))}</loc>${at ? `<lastmod>${esc(String(at).slice(0, 10))}</lastmod>` : ''}</url>`).join('\n') : ''}
</urlset>
`;
