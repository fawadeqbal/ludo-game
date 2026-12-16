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

Fonts in `og-assets/` and `src/assets/fonts/` are under the SIL Open Font License (see the `OFL-*.txt` files).

## Shared links and previews

Vercel serves these from `api/link.js` and `api/og.js` (routes in `vercel.json`):

| Link | Opens in the game |
| --- | --- |
| `/join/CODE/` | a room |
| `/t/CODE/` | a tournament |
| `/club/CODE/` | a club |
| `/add/CODE/` | add a friend |
| `/invite/CODE/` | an invite with rewards |
| `/game/ID/` | a scorecard |
| `/u/ID/` | a profile |
| `/watch/ID/` | watch a game |

Each page shows who sent it and has one button into the game. Its share picture is `/og/l/<kind>/<code>.png`. The names come from `link_preview()` in `supabase/migrations/0049_link_previews.sql`, which returns only public fields. Run that file once in SQL Editor. Until then, links still work with a plain preview.
