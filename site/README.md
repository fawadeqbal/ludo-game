# Game Night website

The public website for Game Night: what the games are, rewards, ranked, tournaments, clubs, FAQ, privacy and terms,
with Play now buttons that open the game at https://gamenight.fawadiqbal.dev. The game itself stays on GitHub Pages;
this folder is deployed on Vercel.

## Pages
All page text is in `src/pages.mjs`, the shared header, footer and `<head>` tags in `lib/layout.mjs`, and the styles in
`src/assets/site.css`. `node build.mjs` writes every page to `dist/`, plus a share picture for each page (`dist/og/*.png`,
drawn by `lib/og.mjs`), `sitemap.xml` and `robots.txt`. Only describe what the game really does: no made-up player counts or reviews.

## Run it locally
```
cd site
npm install
SITE_URL=http://localhost:8080 node build.mjs
npx serve dist -l 8080      # or: cd dist && python3 -m http.server 8080
```

## Deploy on Vercel (one time)
1. In Vercel, **Add New > Project** and import the `ludo-game` repository.
2. Set **Root Directory** to `site`. Framework preset: **Other**. Vercel reads the build command and output folder from `vercel.json`.
3. Optional environment variables: `SITE_URL` (the site's final address, for links in the sitemap and share previews; without it the Vercel address is used),
   `GAME_URL` (default `https://gamenight.fawadiqbal.dev`).
4. Deploy. Then add the site's own domain under **Settings > Domains**, and set `SITE_URL` to it.

Fonts in `fonts/` and `src/assets/fonts/` are under the SIL Open Font License (see the `OFL-*.txt` files).
