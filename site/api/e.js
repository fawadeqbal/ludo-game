// POST /api/e: the website's visit counter (assets/site.js sends small beacons here).
// Works out the source, device and location, drops bots, and saves the events with public.site_track()
// (supabase/migrations/0051_site_analytics.sql). Only the live site counts; preview deployments don't.
// SITE_TRACK_KEY (Vercel setting) must match the key in private.site_key, or nothing is saved.
import {SUPABASE_URL, SUPABASE_KEY, SITE_URL, GAME_URL} from '../lib/config.mjs';
import {classifySource, cleanPath, parseDevice, isBot, locationFrom, hostOf} from '../lib/track.mjs';

const KEY = process.env.SITE_TRACK_KEY || '';
const LIVE = process.env.VERCEL_ENV === 'production';
const OWN = [hostOf(SITE_URL), hostOf(GAME_URL)].filter(Boolean);

async function readBody(req) {
  if (typeof req.body === 'string') return req.body;
  if (req.body && typeof req.body === 'object' && !Buffer.isBuffer(req.body)) return JSON.stringify(req.body);
  if (Buffer.isBuffer(req.body)) return req.body.toString('utf8');
  let s = '';
  for await (const c of req) { s += c; if (s.length > 8000) break; }
  return s;
}

export default async function handler(req, res) {
  res.setHeader('Cache-Control', 'no-store');
  if (req.method !== 'POST') { res.statusCode = 405; return res.end(); }
  res.statusCode = 204;
  const ua = String(req.headers['user-agent'] || '');
  if (!LIVE || !KEY || isBot(ua)) return res.end();
  let body;
  try { body = JSON.parse(await readBody(req)); } catch { return res.end(); }
  const list = (Array.isArray(body) ? body : [body]).filter(e => e && typeof e === 'object').slice(0, 10);
  if (!list.length) return res.end();
  const first = list.find(e => e.k === 'view') || list[0];
  const info = {
    ...classifySource({url: String(first.p || '/'), referrer: first.r, userAgent: ua, ownHosts: OWN}),
    ...locationFrom(req.headers),
    ...parseDevice(ua),
    lang: typeof first.l === 'string' ? first.l.slice(0, 2).toLowerCase() : null
  };
  const events = list.map(e => ({k: e.k, v: e.v, u: e.u, p: cleanPath(e.p), b: e.b, t: e.t, s: e.s}));
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), 3000);
  try {
    await fetch(`${SUPABASE_URL}/rest/v1/rpc/site_track`, {
      method: 'POST', signal: ctl.signal,
      headers: {apikey: SUPABASE_KEY, Authorization: `Bearer ${SUPABASE_KEY}`, 'Content-Type': 'application/json'},
      body: JSON.stringify({p_key: KEY, p_events: events, p_info: info})
    });
  } catch {} finally { clearTimeout(timer); }
  res.end();
}
