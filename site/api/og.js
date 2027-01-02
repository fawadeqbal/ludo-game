// The share picture for a shared game link, /og/l/<kind>/<code>.png, and for the team, /og/team.png and /og/team/<person>.png (see vercel.json).
import {renderCard} from '../lib/og.mjs';
import {fetchTeam, fetchPhoto, cleanSlug, teamCard} from '../lib/team.mjs';
import {cleanCode, fetchPreview, describe, avatarUrl} from '../lib/links.mjs';

// Fetch the player's photo ourselves, with a short timeout, so a slow photo never breaks the picture.
async function photo(url) {
  if (!url) return null;
  const ctl = new AbortController();
  const t = setTimeout(() => ctl.abort(), 1500);
  try {
    const r = await fetch(url, {signal: ctl.signal});
    const type = r.headers.get('content-type') || '';
    if (!r.ok || !/^image\/(png|jpe?g|webp)/.test(type)) return null;
    const buf = Buffer.from(await r.arrayBuffer());
    return buf.length < 2e6 ? `data:${type.split(';')[0]};base64,${buf.toString('base64')}` : null;
  } catch { return null; } finally { clearTimeout(t); }
}

// `keep`: how long an older picture may still go out while a new one is drawn.
function send(res, png, keep = 86400) {
  res.statusCode = 200;
  res.setHeader('Content-Type', 'image/png');
  res.setHeader('Cache-Control', 'public, s-maxage=300, stale-while-revalidate=' + keep);
  res.end(png);
}

export default async function handler(req, res) {
  const q = new URL(req.url, 'http://x').searchParams;
  const kind = q.get('kind');
  const code = cleanCode(kind, String(q.get('code') || '').replace(/\.png$/, ''));
  let png;
  try {
    if (kind === 'team') {
      const slug = cleanSlug(String(q.get('code') || '').replace(/\.png$/, ''));
      const p = slug && (await fetchTeam()).find(x => x.slug === slug);
      const file = p && await fetchPhoto(p).catch(() => null);
      return send(res, await renderCard({...teamCard(p), avatar: file ? `data:image/jpeg;base64,${file.toString('base64')}` : null}), 60);
    }
    const d = code ? describe(kind, code, await fetchPreview(kind, code)) : {title: 'Game Night', sub: 'Board, dice and card games with friends'};
    let avatar = await photo(avatarUrl(d.avatar));
    // satori can't draw WebP; fall back to the initial.
    if (avatar && avatar.startsWith('data:image/webp')) avatar = null;
    png = await renderCard({...d, avatar, initial: avatar ? null : d.initial && d.initial.length <= 4 && d.initial !== '🏆' ? d.initial : null});
  } catch (e) {
    console.error(e);
    png = await renderCard({title: 'Game Night', sub: 'Board, dice and card games with friends, live on every phone'});
  }
  send(res, png);
}
