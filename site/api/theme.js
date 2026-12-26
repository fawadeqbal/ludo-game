// GET /theme.css: the colours staff chose in the admin panel, for every page. ?board=midnight&mode=dark shows another one,
// which the admin panel uses to try a theme before it is saved (site.js passes it on).
import {getTheme, cleanTheme, themeCss} from '../lib/theme.mjs';

export default async function handler(req, res) {
  const q = new URL(req.url, 'http://x').searchParams, asked = {board: q.get('board'), mode: q.get('mode')};
  res.setHeader('Content-Type', 'text/css; charset=utf-8');
  try {
    const css = themeCss(cleanTheme(asked, asked.board && asked.mode ? undefined : await getTheme()));
    res.setHeader('Cache-Control', 'public, max-age=60, s-maxage=60, stale-while-revalidate=600');
    res.end(css);
  } catch (e) {
    console.error(e);
    // site.css has the first look, so the page is fine without this.
    res.setHeader('Cache-Control', 'public, max-age=0, s-maxage=10');
    res.end('/* the first look */\n');
  }
}
