// The page behind a shared game link, e.g. /join/ABC123 (see vercel.json for the routes).
// Link-preview bots read its tags; people see who invited them and one button into the game.
import {page, esc, abs, playBtn, appBtn} from '../lib/layout.mjs';
import {KINDS, cleanCode, fetchPreview, describe, avatarUrl} from '../lib/links.mjs';
import {GAME_URL} from '../lib/config.mjs';

export default async function handler(req, res) {
  const q = new URL(req.url, 'http://x').searchParams;
  const kind = q.get('kind');
  const code = cleanCode(kind, q.get('code'));
  if (!code) { res.statusCode = 302; res.setHeader('Location', '/'); return res.end(); }

  const d = describe(kind, code, await fetchPreview(kind, code));
  const av = avatarUrl(d.avatar);
  const path = `/${KINDS[kind].path}/${code}/`;
  const body = `<section class="sec"><div class="wrap invite">
    <div class="icard">
      ${av ? `<img class="av" src="${esc(av)}" alt="" width="84" height="84">` : `<div class="av" aria-hidden="true">${esc(d.initial || '🎲')}</div>`}
      ${d.kicker ? `<p class="kicker" style="background:var(--paper);color:var(--link)">${esc(d.kicker)}</p>` : ''}
      <h1>${esc(d.title)}</h1>
      <p>${esc(d.sub)}</p>
      ${d.chips ? `<div class="chips">${d.chips.map(c => `<span>${esc(c)}</span>`).join('')}</div>` : ''}
      ${d.rows ? `<ul class="scores">${d.rows.map(([a, b]) => `<li><span>${esc(a)}</span><b>${esc(b)}</b></li>`).join('')}</ul>` : ''}
      ${playBtn(d.cta, d.to)}
      <p class="small" style="margin:14px 0 0">Free to play in your browser. No download needed.</p>
      ${appBtn('link', 'soft')}
    </div>
    <h2>New to Game Night?</h2>
    <p>Play Ludo, Carrom, Snakes and ladders, Double six dice, Kat, Tic tac toe, Rung, Call break and Bluff with friends, live on every phone. <a href="/">See what's inside</a> or <a href="${esc(GAME_URL)}">open the game</a>.</p>
  </div></section>`;

  const html = page({path, title: d.title, fullTitle: `${d.title} | Game Night`, description: d.sub, body, noindex: true, noBar: true,
    ogImage: abs(`/og/l/${kind}/${code}.png`), ogTitle: d.title, ogDescription: d.sub});
  res.statusCode = 200;
  res.setHeader('Content-Type', 'text/html; charset=utf-8');
  res.setHeader('Cache-Control', 'public, s-maxage=60, stale-while-revalidate=600');
  res.end(html);
}
