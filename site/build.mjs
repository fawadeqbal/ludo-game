// Builds the website into dist/: every page as HTML, its share picture, the sitemap and robots.txt.
// Run: node build.mjs   (Vercel runs it on every deploy; see vercel.json)
import {mkdir, writeFile, cp, rm} from 'node:fs/promises';
import {dirname, join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {page, abs} from './lib/layout.mjs';
import {renderCard} from './lib/og.mjs';
import {SITE_URL} from './lib/config.mjs';
import {PAGES} from './src/pages.mjs';

const root = dirname(fileURLToPath(import.meta.url));
const out = join(root, 'dist');
const skipOg = process.argv.includes('--no-og');

await rm(out, {recursive: true, force: true});
await mkdir(join(out, 'og'), {recursive: true});
await cp(join(root, 'src/assets'), join(out, 'assets'), {recursive: true});
await cp(join(root, 'src/assets/favicon.ico'), join(out, 'favicon.ico'));

const slug = p => p.path === '/' ? 'home' : p.path.replace(/^\/|\/$/g, '').replace(/\//g, '-');
for (const p of PAGES) {
  const og = `/og/${slug(p)}.png`;
  const html = page({...p, body: p.body(), ogImage: abs(og), ogTitle: p.og?.title ? `${p.og.title} | Game Night` : undefined});
  const file = p.out ? join(out, p.out) : join(out, p.path, 'index.html');
  await mkdir(dirname(file), {recursive: true});
  await writeFile(file, html);
  if (!skipOg && p.og) await writeFile(join(out, og), await renderCard({title: p.og.title, sub: p.og.sub}));
}

const today = new Date().toISOString().slice(0, 10);
const listed = PAGES.filter(p => !p.noindex);
await writeFile(join(out, 'sitemap.xml'), `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
${listed.map(p => `  <url><loc>${abs(p.path)}</loc><lastmod>${today}</lastmod><priority>${p.path === '/' ? '1.0' : p.path.split('/').length > 3 ? '0.8' : '0.7'}</priority></url>`).join('\n')}
</urlset>
`);
// Shared game links carry a noindex tag instead of a Disallow line, so link-preview bots can still read them.
await writeFile(join(out, 'robots.txt'), `User-agent: *
Allow: /
Disallow: /api/

Sitemap: ${SITE_URL}/sitemap.xml
`);
console.log(`Built ${PAGES.length} pages into dist/ for ${SITE_URL}`);
