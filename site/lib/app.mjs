// The Android app's download: where it is, and which version. Staff set the link in the admin panel (Website page);
// it comes from site_config() (supabase/migrations/0077_site_download.sql).
//
// The link is an APK file, or a GitHub "latest release" page (https://github.com/OWNER/REPO/releases/latest).
// For a release page the newest APK is looked up here, so the website follows every release by itself.
import {SUPABASE_URL, SUPABASE_KEY} from './config.mjs';

const LATEST = /^https:\/\/github\.com\/([\w.-]+)\/([\w.-]+)\/releases\/latest\/?$/;
const getJson = async (url, opts = {}, ms = 3000) => {
  const r = await fetch(url, {...opts, signal: AbortSignal.timeout(ms)});
  if (!r.ok) throw Object.assign(new Error(`${r.status} from ${new URL(url).host}`), {status: r.status});
  return r.json();
};

/** The newest release with an APK in it, or null when there isn't one. Throws when GitHub can't be reached. */
export async function latestApk(owner, repo) {
  const headers = {Accept: 'application/vnd.github+json', 'User-Agent': 'game-night-site', ...(process.env.GITHUB_TOKEN ? {Authorization: `Bearer ${process.env.GITHUB_TOKEN}`} : {})};
  let rel;
  try { rel = await getJson(`https://api.github.com/repos/${owner}/${repo}/releases/latest`, {headers}); }
  catch (e) { if (e.status === 404) return null; throw e; }
  const apk = (rel.assets || []).find(a => /\.apk$/i.test(a.name) && a.state !== 'starter');
  if (!apk) return null;
  return {url: apk.browser_download_url, version: String(rel.tag_name || '').replace(/^v(?=\d)/, '') || null, size: apk.size || null, date: rel.published_at || null};
}

let kept = null;   // the last good answer, for when GitHub is slow or limits us
/** {url, version, size, date}, or null when there is no app to download. `size` and `date` are null for a plain link. */
export async function getApp() {
  if (kept && Date.now() - kept.at < 120e3) return kept.app;
  let cfg;
  try {
    cfg = await getJson(`${SUPABASE_URL}/rest/v1/rpc/site_config`, {method: 'POST', body: '{}',
      headers: {apikey: SUPABASE_KEY, Authorization: `Bearer ${SUPABASE_KEY}`, 'Content-Type': 'application/json'}});
  } catch { return kept ? kept.app : null; }
  const a = cfg && cfg.android;
  let app = null;
  if (a && /^https:\/\//.test(a.url || '')) {
    const m = LATEST.exec(a.url);
    if (!m) app = {url: a.url, version: a.version || null, size: null, date: null};
    else try { app = await latestApk(m[1], m[2]); if (app && a.version) app.version = a.version; }
    catch { app = kept && kept.src === a.url && kept.app ? kept.app : {url: a.url, version: a.version || null, size: null, date: null}; }
  }
  kept = {at: Date.now(), src: a && a.url, app};
  return app;
}
