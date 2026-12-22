// The app's downloads: where they are, and which version. Staff set the link in the admin panel (Website page);
// it comes from site_config() (supabase/migrations/0077_site_download.sql).
//
// The link is an APK file, or a GitHub "latest release" page (https://github.com/OWNER/REPO/releases/latest).
// For a release page the newest APK and iPhone file (.ipa) are looked up here, so the website follows every release by itself.
import {SUPABASE_URL, SUPABASE_KEY} from './config.mjs';

const LATEST = /^https:\/\/github\.com\/([\w.-]+)\/([\w.-]+)\/releases\/latest\/?$/;
const getJson = async (url, opts = {}, ms = 3000) => {
  const r = await fetch(url, {...opts, signal: AbortSignal.timeout(ms)});
  if (!r.ok) throw Object.assign(new Error(`${r.status} from ${new URL(url).host}`), {status: r.status});
  return r.json();
};

const file = (rel, kind) => (rel.assets || []).find(a => kind.test(a.name) && a.state !== 'starter');
const about = (rel, f) => ({url: f.browser_download_url, version: String(rel.tag_name || '').replace(/^v(?=\d)/, '') || null, size: f.size || null, date: rel.published_at || null});

/** The newest APK and the newest iPhone file, each null when no release has one. The iPhone file joins a release later
 *  than the APK, so the two can be from different releases. Throws when GitHub can't be reached. */
export async function latestFiles(owner, repo) {
  const headers = {Accept: 'application/vnd.github+json', 'User-Agent': 'game-night-site', ...(process.env.GITHUB_TOKEN ? {Authorization: `Bearer ${process.env.GITHUB_TOKEN}`} : {})};
  let all;
  try { all = await getJson(`https://api.github.com/repos/${owner}/${repo}/releases?per_page=30`, {headers}); }
  catch (e) { if (e.status === 404) return {android: null, iphone: null}; throw e; }
  const done = all.filter(r => !r.draft && !r.prerelease).sort((a, b) => String(b.published_at).localeCompare(String(a.published_at)));
  const newest = kind => { const rel = done.find(r => file(r, kind)); return rel ? about(rel, file(rel, kind)) : null; };
  return {android: newest(/\.apk$/i), iphone: newest(/\.ipa$/i)};
}

const NONE = {android: null, iphone: null};
let kept = null;   // the last good answer, for when GitHub is slow or limits us
/** {android, iphone}: each {url, version, size, date}, or null when there is nothing to download. `size` and `date` are
 *  null for a plain link. The iPhone file is only known when the link in the admin panel is a "latest release" page. */
export async function getApps() {
  if (kept && Date.now() - kept.at < 120e3) return kept.apps;
  let cfg;
  try {
    cfg = await getJson(`${SUPABASE_URL}/rest/v1/rpc/site_config`, {method: 'POST', body: '{}',
      headers: {apikey: SUPABASE_KEY, Authorization: `Bearer ${SUPABASE_KEY}`, 'Content-Type': 'application/json'}});
  } catch { return kept ? kept.apps : NONE; }
  const a = cfg && cfg.android;
  let apps = NONE;
  if (a && /^https:\/\//.test(a.url || '')) {
    const m = LATEST.exec(a.url), plain = {android: {url: a.url, version: a.version || null, size: null, date: null}, iphone: null};
    if (!m) apps = plain;
    else try { apps = await latestFiles(m[1], m[2]); if (apps.android && a.version) apps.android.version = a.version; }
    catch { apps = kept && kept.src === a.url && kept.apps.android ? kept.apps : plain; }
  }
  kept = {at: Date.now(), src: a && a.url, apps};
  return apps;
}
