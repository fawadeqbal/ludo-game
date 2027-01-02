import {SITE_URL, GAME_URL, BRAND, VERIFY} from './config.mjs';

export const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({'&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'}[c]));
export const abs = path => SITE_URL + (path.startsWith('/') ? path : '/' + path);

// Bump when site.css, site.js or the photos change, so browsers fetch the new files: they keep them for a year.
export const ASSET_V = '11';

export const NAV = [
  {href: '/games/', label: 'Games', kids: [
    {href: '/games/ludo/', label: 'Ludo'},
    {href: '/games/carrom/', label: 'Carrom'},
    {href: '/games/snakes-and-ladders/', label: 'Snakes and ladders'},
    {href: '/games/double-six/', label: 'Double six dice'},
    {href: '/games/kat/', label: 'Kat'},
    {href: '/games/tic-tac-toe/', label: 'Tic tac toe'},
    {href: '/games/rung/', label: 'Rung'},
    {href: '/games/call-break/', label: 'Call break'},
    {href: '/games/bluff/', label: 'Bluff'}
  ]},
  {href: '/play-with-friends/', label: 'With friends'},
  {href: '/rewards/', label: 'Rewards'},
  {href: '/ranked/', label: 'Ranked'},
  {href: '/tournaments/', label: 'Tournaments'},
  {href: '/clubs/', label: 'Clubs'},
  {href: '/faq/', label: 'FAQ'}
];

const FOOT = [
  ['Games', [['/games/ludo/', 'Ludo'], ['/games/carrom/', 'Carrom'], ['/games/snakes-and-ladders/', 'Snakes and ladders'], ['/games/double-six/', 'Double six dice'], ['/games/kat/', 'Kat'], ['/games/tic-tac-toe/', 'Tic tac toe'], ['/games/rung/', 'Rung'], ['/games/call-break/', 'Call break'], ['/games/bluff/', 'Bluff'], ['/play-with-friends/', 'Play with friends']]],
  ['Compete', [['/ranked/', 'Ranked and seasons'], ['/tournaments/', 'Tournaments'], ['/clubs/', 'Clubs and leagues'], ['/rewards/', 'Rewards and calendar']]],
  ['Help', [['/download/', 'Get the app'], ['/about/', 'About us'], ['/team/', 'Our team'], ['/contact/', 'Contact us'], ['/faq/', 'FAQ'], ['/fair-play/', 'Fair play'], ['/privacy/', 'Privacy'], ['/terms/', 'Terms'], ['/delete-account/', 'Delete account']]]
];

const icon = {
  play: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M8 5.5v13a1 1 0 0 0 1.5.86l10.6-6.5a1 1 0 0 0 0-1.72L9.5 4.64A1 1 0 0 0 8 5.5z" fill="currentColor"/></svg>',
  get: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 4v11m0 0l-4.5-4.5M12 15l4.5-4.5M5 19.5h14" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round"/></svg>',
  menu: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 7h16M4 12h16M4 17h16" stroke="currentColor" stroke-width="2.4" stroke-linecap="round"/></svg>'
};
export {icon};

// The main call to action. `to` is a full game address (GAME_URL by default).
export const playBtn = (label = 'Play now', to = GAME_URL, cls = '', cta = '') =>
  `<a class="btn gold ${cls}" href="${esc(to)}"${cta ? ` data-cta="${cta}"` : ''}>${icon.play}<span>${esc(label)}</span></a>`;

// "Get the app": opens the download page. On an Android phone, once there is an app to download, site.js points it
// straight at the newest APK and names the version. `cta` names the button in the admin panel's download counts.
export const appBtn = (cta, cls = 'soft', label = 'Get the app') =>
  `<a class="btn ${cls}" href="/download/" data-app="${cta}">${icon.get}<span>${esc(label)}</span></a>`;

// The address of a photo of the game.
export const shotSrc = name => `/assets/img/shots/${name}.webp?v=${ASSET_V}`;

// A photo of the game in a phone. `first`: it's at the top of the page, so load it straight away.
export const shot = (name, alt, cls = '', first = false) =>
  `<figure class="phone ${cls}"><img src="${shotSrc(name)}" alt="${esc(alt)}" width="520" height="1126" ${first ? 'fetchpriority="high"' : 'loading="lazy"'} decoding="async"></figure>`;

function header(path) {
  const cur = h => path === h || (h !== '/' && path.startsWith(h)) ? ' aria-current="page"' : '';
  const links = NAV.map(n => `<li><a href="${n.href}"${cur(n.href)}>${esc(n.label)}</a></li>`).join('');
  return `<header class="top"><div class="wrap topin">
  <a class="brand" href="/" aria-label="${BRAND.name} home"><img src="/assets/img/mark.svg?v=${ASSET_V}" alt="" width="40" height="40"><span>${BRAND.name}</span></a>
  <nav class="nav" aria-label="Main"><ul>${links}</ul></nav>
  <div class="topr">${appBtn('header', 'glass sm')}${playBtn('Play now', GAME_URL, 'sm')}
    <details class="mnav"><summary aria-label="Menu">${icon.menu}</summary>
      <nav aria-label="Menu"><ul>${NAV.map(n => `<li><a href="${n.href}"${cur(n.href)}>${esc(n.label)}</a></li>${(n.kids || []).map(k => `<li class="kid"><a href="${k.href}"${cur(k.href)}>${esc(k.label)}</a></li>`).join('')}`).join('')}
        <li class="kid"><a href="/fair-play/">Fair play</a></li><li class="kid"><a href="/team/"${cur('/team/')}>Our team</a></li></ul></nav></details>
  </div></div></header>`;
}

function footer() {
  return `<footer class="foot"><div class="wrap">
  <div class="fcta"><div><h2>Your table is waiting</h2><p>Free, in your browser or on your home screen.</p></div><div class="ctas">${playBtn('Play Game Night')}${appBtn('footer', 'glass')}</div></div>
  <div class="fgrid">
    <div class="fbrand"><a class="brand" href="/"><img src="/assets/img/mark.svg?v=${ASSET_V}" alt="" width="36" height="36"><span>${BRAND.name}</span></a>
      <p>Board, dice and card games with friends, live on every phone.</p><p class="by">Game Night by ${BRAND.by}</p></div>
    ${FOOT.map(([h, ls]) => `<div><h3>${h}</h3><ul>${ls.map(([u, t]) => `<li><a href="${u}">${esc(t)}</a></li>`).join('')}</ul></div>`).join('')}
  </div>
  <p class="legal">© ${new Date().getUTCFullYear()} ${BRAND.by}. Coins and gems are play money: nothing in Game Night costs real money.</p>
</div></footer>`;
}

function breadcrumbs(crumbs) {
  if (!crumbs || !crumbs.length) return {html: '', ld: null};
  const all = [{name: 'Home', path: '/'}, ...crumbs];
  return {
    html: `<nav class="crumbs wrap" aria-label="Breadcrumb"><ol>${all.map((c, i) => i < all.length - 1 ? `<li><a href="${c.path}">${esc(c.name)}</a></li>` : `<li aria-current="page">${esc(c.name)}</li>`).join('')}</ol></nav>`,
    ld: {'@context': 'https://schema.org', '@type': 'BreadcrumbList', itemListElement: all.map((c, i) => ({'@type': 'ListItem', position: i + 1, name: c.name, item: abs(c.path)}))}
  };
}

/**
 * A whole page.
 * p: {path, title, description, body, ogImage, crumbs, ld (array), noindex, bodyClass, fullTitle}
 */
export function page(p) {
  const title = p.fullTitle || `${p.title} | ${BRAND.name}`;
  const url = abs(p.path);
  const og = p.ogImage || abs('/og/home.png');
  const bc = breadcrumbs(p.crumbs);
  const ld = [...(p.ld || []), bc.ld].filter(Boolean);
  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
<title>${esc(title)}</title>
<meta name="description" content="${esc(p.description)}">
${p.noindex ? '<meta name="robots" content="noindex">' : `<meta name="robots" content="index, follow, max-image-preview:large">\n<link rel="canonical" href="${esc(url)}">`}${VERIFY.google ? `\n<meta name="google-site-verification" content="${esc(VERIFY.google)}">` : ''}${VERIFY.bing ? `\n<meta name="msvalidate.01" content="${esc(VERIFY.bing)}">` : ''}
<meta name="theme-color" content="${BRAND.red}">
<link rel="icon" href="/assets/img/favicon.svg" type="image/svg+xml">
<link rel="icon" href="/favicon.ico" sizes="48x48">
<link rel="apple-touch-icon" href="/assets/img/apple-touch-icon.png">
<link rel="preload" href="/assets/fonts/lilita-one-latin-400-normal.woff2" as="font" type="font/woff2" crossorigin>
<link rel="preload" href="/assets/fonts/nunito-latin-800-normal.woff2" as="font" type="font/woff2" crossorigin>
<link rel="stylesheet" href="/assets/site.css?v=${ASSET_V}">
<link rel="stylesheet" href="/theme.css" id="theme">
<meta property="og:site_name" content="${BRAND.name}">
<meta property="og:type" content="${p.ogType || 'website'}">
<meta property="og:title" content="${esc(p.ogTitle || p.title)}">
<meta property="og:description" content="${esc(p.ogDescription || p.description)}">
<meta property="og:url" content="${esc(url)}">
<meta property="og:image" content="${esc(og)}">
<meta property="og:image:width" content="1200">
<meta property="og:image:height" content="630">
<meta property="og:image:alt" content="${esc(p.ogTitle || p.title)}">
<meta property="og:locale" content="en_US">
<meta name="twitter:card" content="summary_large_image">
<meta name="twitter:title" content="${esc(p.ogTitle || p.title)}">
<meta name="twitter:description" content="${esc(p.ogDescription || p.description)}">
<meta name="twitter:image" content="${esc(og)}">
${ld.map(x => `<script type="application/ld+json">${JSON.stringify(x).replace(/</g, '\\u003c')}</script>`).join('\n')}
</head>
<body class="${p.bodyClass || ''}">
<a class="skip" href="#main">Skip to content</a>
${header(p.path)}
${bc.html}
<main id="main">
${p.body}
</main>
${footer()}
${p.noBar ? '' : `<div class="bar" aria-label="Play or get the app" role="region">${appBtn('bar', 'soft')}${playBtn('Play now', GAME_URL, '', 'bar_play')}</div>`}
<script src="/assets/site.js?v=${ASSET_V}" data-game="${esc(GAME_URL)}" defer></script>
</body>
</html>
`;
}
