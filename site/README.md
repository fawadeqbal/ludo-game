# Game Night website

The public website for Game Night: what the games are, rewards, ranked, tournaments, clubs, FAQ, privacy and terms,
with Play now buttons that open the game at https://gamenight.fawadiqbal.dev. The game itself is the web build of
the Flutter app in the `game-night-app` repository. Both are on Vercel.

## Pages
All page text is in `src/pages.mjs`, the shared header, footer and `<head>` tags in `lib/layout.mjs`, and the styles in
`src/assets/site.css`. `node build.mjs` writes every page to `dist/`, plus a share picture for each page (`dist/og/*.png`,
drawn by `lib/og.mjs`), `sitemap.xml` and `robots.txt`. Only describe what the game really does: no made-up player counts or reviews.

## Photos
Every phone photo is taken from the real game with sample players, so nobody's data is in them:
`tools/shots/README.md` says how to take them, on GitHub or on your own machine.
They're saved in `src/assets/img/shots/`, with larger copies in `og-assets/` for the share pictures. Take them again after the
game's screens change, and raise `ASSET_V` in `lib/layout.mjs`: browsers keep each photo for a year otherwise.

## The Android app's download button
Every "Get the app" button leads to `/download/`, or straight to the APK on an Android phone. The link is set in the
admin panel under **Website > Android app** (saved by `supabase/migrations/0077_site_download.sql`).
- A link like `https://github.com/OWNER/REPO/releases/latest` always gives the newest release's APK: `lib/app.mjs` looks it up.
- While it's off, or no APK is there yet, the site says the app is coming soon and shows how to add the game to the home screen.
- `/get/android/` is the one address that sends people to the APK, for buttons and QR codes. `/api/app` says which version it is.
- Each download is counted on the Website page, by button and page.

`npm test` checks what visitors get for each kind of link.

## The theme
The colours are tokens at the top of `src/assets/site.css`, and nothing on the site names a board's colour by itself. Staff choose a
board of the game, in light, dark or like the visitor's phone, in the admin panel under **Website > Theme** (saved by
`supabase/migrations/0088_site_theme.sql`). `/theme.css` (`api/theme.js`) then sets the tokens on every page, within a few minutes and
with no deploy. `lib/theme.mjs` works them out from the board, and keeps text readable on each one; `npm test` checks that.
- To try a theme in one tab: `/?theme=midnight&mode=dark`.
- The logo (`src/assets/img/mark.svg`) has no background, so it is the same on every theme. The app icon stays red.
- Share pictures follow too: those of shared game links at once, those of the pages with the next deploy.

## The team
`/team/` lists the people behind the game, and each has a page: `/team/haroon-iqbal/`. Who is there, the words, the order and
the photos are set in the admin panel under **Website team** (saved by `supabase/migrations/0086_site_team.sql`), not in this folder.
- `api/team.js` reads them on each visit and Vercel keeps the answer for a minute, so an edit shows within about two minutes, with no deploy.
- Only people who are switched on can be read, and a photo opens only while its person is shown (`/team-photo/<name>.jpg`).
- Without a photo, the page shows the person's initials. Each person has a share picture (`/og/team/<name>.png`), and `/sitemap-team.xml` lists them.

## Search engines
Titles, descriptions, structured data, the sitemap with its pictures, and share pictures are made by `build.mjs`. To see how
the site does in search, add it to Google Search Console and Bing Webmaster Tools, set the codes they give you as
`GOOGLE_SITE_VERIFICATION` and `BING_SITE_VERIFICATION` on Vercel, redeploy, and submit `/sitemap.xml` there.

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
   The functions run in Singapore (`regions` in `vercel.json`), because the database is there.
3. Optional environment variables: `SITE_URL` (the site's final address, for links in the sitemap and share previews; without it the Vercel address is used),
   `GAME_URL` (default `https://gamenight.fawadiqbal.dev`), `GITHUB_TOKEN` (a read-only token, only needed if GitHub starts limiting how often the newest release is looked up),
   `GOOGLE_SITE_VERIFICATION` and `BING_SITE_VERIFICATION` (see Search engines).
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

Each page shows who sent it and has one button into the game. Its share picture is `/og/l/<kind>/<code>.png`. The names come from `link_preview()` in `supabase/migrations/0050_link_previews.sql`, which returns only public fields. Run that file once in SQL Editor. Until then, links still work with a plain preview.
