// The website's own visit counter, server side (api/e.js): where a visit came from, what device it is on,
// and whether it is a bot. The same rules as Vibe's marketing site. No I/O here, so it is easy to test.

// Referring sites we know, matched on the end of the host name.
const HOSTS = [
  [/(^|\.)google\.[a-z.]+$/, 'google', 'search'], [/(^|\.)bing\.com$/, 'bing', 'search'],
  [/(^|\.)duckduckgo\.com$/, 'duckduckgo', 'search'], [/(^|\.)yahoo\.[a-z.]+$/, 'yahoo', 'search'],
  [/(^|\.)yandex\.[a-z.]+$/, 'yandex', 'search'], [/(^|\.)ecosia\.org$/, 'ecosia', 'search'],
  [/(^|\.)(chatgpt\.com|openai\.com)$/, 'chatgpt', 'ai'], [/(^|\.)perplexity\.ai$/, 'perplexity', 'ai'],
  [/(^|\.)gemini\.google\.com$/, 'gemini', 'ai'], [/(^|\.)copilot\.microsoft\.com$/, 'copilot', 'ai'], [/(^|\.)claude\.ai$/, 'claude', 'ai'],
  [/(^|\.)(facebook\.com|fb\.com|fb\.me|messenger\.com)$/, 'facebook', 'social'], [/(^|\.)instagram\.com$/, 'instagram', 'social'],
  [/(^|\.)tiktok\.com$/, 'tiktok', 'social'], [/(^|\.)(youtube\.com|youtu\.be)$/, 'youtube', 'social'],
  [/(^|\.)(whatsapp\.com|wa\.me)$/, 'whatsapp', 'social'], [/(^|\.)(t\.co|twitter\.com|x\.com)$/, 'x', 'social'],
  [/(^|\.)(t\.me|telegram\.org)$/, 'telegram', 'social'], [/(^|\.)snapchat\.com$/, 'snapchat', 'social'],
  [/(^|\.)reddit\.com$/, 'reddit', 'social'], [/(^|\.)(linkedin\.com|lnkd\.in)$/, 'linkedin', 'social'],
  [/(^|\.)pinterest\.[a-z.]+$/, 'pinterest', 'social'], [/(^|\.)discord(app)?\.com$/, 'discord', 'social']
];
const ALIASES = {fb: 'facebook', ig: 'instagram', insta: 'instagram', tt: 'tiktok', yt: 'youtube', wa: 'whatsapp', twitter: 'x', 'google-ads': 'google', adwords: 'google'};
// Shared game links (/join/CODE/ and the rest): counted together per kind, without the code.
const LINK_KINDS = ['join', 't', 'club', 'add', 'invite', 'game', 'u', 'watch'];

const clean = (v, max = 60) => { const s = String(v ?? '').trim().toLowerCase().replace(/\s+/g, '-').slice(0, max); return s || null; };

export function hostOf(url) {
  if (!url) return null;
  try { return new URL(url).hostname.toLowerCase().replace(/^www\./, '').replace(/^(m|l|lm|mobile)\./, ''); } catch { return null; }
}

/** The page's path, with shared-link codes taken out: /join/ABC123/ -> /join/*. */
export function cleanPath(p) {
  let path = '/';
  try { path = new URL(String(p || '/'), 'https://site.invalid').pathname.slice(0, 200) || '/'; } catch {}
  const seg = path.split('/').filter(Boolean);
  if (seg.length >= 2 && LINK_KINDS.includes(seg[0])) return `/${seg[0]}/*`;
  return path;
}

export function inAppSource(ua) {
  if (!ua) return null;
  if (/Instagram/i.test(ua)) return 'instagram';
  if (/FBAN|FBAV|FB_IAB|FBIOS/.test(ua)) return 'facebook';
  if (/musical_ly|BytedanceWebview|TikTok/i.test(ua)) return 'tiktok';
  if (/Snapchat/i.test(ua)) return 'snapchat';
  if (/LinkedInApp/i.test(ua)) return 'linkedin';
  if (/Twitter/i.test(ua)) return 'x';
  return null;
}

/** Where a visit came from: the link's UTM tags, ad click ids, a shared game link, the referring site, an in-app browser, else direct. */
export function classifySource({url, referrer, userAgent, ownHosts = []}) {
  let params = new URLSearchParams(), path = '/';
  try { const u = new URL(url || '/', 'https://site.invalid'); params = u.searchParams; path = u.pathname; } catch {}
  const own = ownHosts.map(h => h.replace(/^www\./, ''));
  const ref = hostOf(referrer);
  const referrer_host = ref && !own.includes(ref) ? ref : null;
  const campaign = clean(params.get('utm_campaign'));
  const utm = clean(params.get('utm_source'));
  if (utm) {
    const source = ALIASES[utm] || utm;
    const known = HOSTS.find(([, n]) => n === source);
    return {source, medium: clean(params.get('utm_medium'), 30) || known?.[2] || 'referral', campaign, referrer_host};
  }
  if (params.has('gclid') || params.has('gbraid') || params.has('wbraid')) return {source: 'google', medium: 'paid', campaign, referrer_host};
  if (params.has('msclkid')) return {source: 'bing', medium: 'paid', campaign, referrer_host};
  if (params.has('ttclid')) return {source: 'tiktok', medium: 'paid', campaign, referrer_host};
  if (referrer_host) {
    const hit = HOSTS.find(([re]) => re.test(referrer_host));
    if (hit) return {source: hit[1], medium: hit[2], campaign, referrer_host};
    return {source: referrer_host, medium: 'referral', campaign, referrer_host};
  }
  if (params.has('fbclid')) return {source: inAppSource(userAgent) || 'facebook', medium: 'social', campaign, referrer_host};
  const app = inAppSource(userAgent);
  if (app) return {source: app, medium: 'social', campaign, referrer_host};
  const seg = path.split('/').filter(Boolean);
  if (seg.length >= 2 && LINK_KINDS.includes(seg[0])) return {source: 'shared link', medium: 'invite', campaign, referrer_host};
  return {source: 'direct', medium: 'direct', campaign, referrer_host};
}

export function parseDevice(ua) {
  const s = ua || '';
  const tablet = /iPad|Tablet|PlayBook|Silk/i.test(s) || (/Android/i.test(s) && !/Mobile/i.test(s));
  const phone = !tablet && /Mobi|iPhone|iPod|Android|Windows Phone/i.test(s);
  const os = /Android/i.test(s) ? 'Android' : /iPhone|iPad|iPod/i.test(s) ? 'iOS' : /Windows/i.test(s) ? 'Windows'
    : /CrOS/.test(s) ? 'ChromeOS' : /Mac OS X|Macintosh/i.test(s) ? 'macOS' : /Linux/i.test(s) ? 'Linux' : 'Other';
  const app = inAppSource(s);
  const browser = app ? `${app} app` : /Edg\//.test(s) ? 'Edge' : /SamsungBrowser/i.test(s) ? 'Samsung Internet' : /OPR\/|Opera/.test(s) ? 'Opera'
    : /Firefox|FxiOS/.test(s) ? 'Firefox' : /Chrome|CriOS/.test(s) ? 'Chrome' : /Safari/.test(s) ? 'Safari' : 'Other';
  return {device: tablet ? 'tablet' : phone ? 'phone' : 'computer', os, browser};
}

/** Crawlers, link previews, monitors and headless browsers: not people. */
export function isBot(ua) {
  if (!ua) return true;
  return /bot|crawl|spider|slurp|facebookexternalhit|facebookcatalog|WhatsApp\/|TelegramBot|Discordbot|preview|HeadlessChrome|Lighthouse|PageSpeed|Chrome-Lighthouse|vercel|uptime|monitor|curl|wget|python|axios|node-fetch|undici|Go-http|okhttp|Java\//i.test(ua);
}

/** Country, region and city from Vercel's headers (worked out from the visitor's network; the address isn't kept). */
export function locationFrom(h) {
  const get = k => { const v = h[k]; const s = (Array.isArray(v) ? v[0] : v); if (!s) return null; try { return decodeURIComponent(s).trim().slice(0, 80) || null; } catch { return null; } };
  const cc = get('x-vercel-ip-country')?.toUpperCase() || null;
  return {country: cc && /^[A-Z]{2}$/.test(cc) ? cc : null, region: get('x-vercel-ip-country-region'), city: get('x-vercel-ip-city')};
}
