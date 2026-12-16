# Notification center: how to carry on

This branch (`notifications-plan`) holds the plan (`docs/notifications-plan.md`) and the finished database file
(`supabase/migrations/0049_notifications.sql`). Nothing on this branch is merged or live yet. Work on this branch,
or branch from it, and keep each step below as its own small pull request into `main`.

## Project basics

- Game: plain HTML, CSS and JavaScript, served by GitHub Pages from `main` (site `gamenight.fawadiqbal.dev`). No build step.
  Main files: `index.html`, `js/app.js` (router, screens, Supabase calls), `css/app.css`, `js/i18n.js` (Urdu), `js/swipe.js`, `sw.js`.
- Admin panel: source in `admin-panel/` (Next.js static export). Build with `npm run publish-build` inside `admin-panel/`;
  it writes the built site to `admin/`, which is committed.
- Database: Supabase (Postgres). Fawad runs each new file in `supabase/migrations/` himself in the Supabase SQL Editor, in order.
  Migrations here go up to 0048 on `main`; this branch adds 0049. `supabase/setup.sql` is old (stops at 0032); don't rely on it.
- Another branch may be building the marketing website in the same repository. Rebase on `main` before each merge.
- Every time the game's files change, raise `CACHE` in `sw.js` by one (it is `gn-v38` on `main`, so next is `gn-v39`).

## Step 1: database (done, needs running)

1. Open a pull request with `supabase/migrations/0049_notifications.sql` and merge it.
2. Fawad runs that file in the Supabase SQL Editor.
3. Check it on the live database (read-only): table `public.notifications` exists with RLS on; it is in the `supabase_realtime`
   publication; the 7 `notif_*` functions exist and are granted to `authenticated` but not `anon`; cron jobs
   `game-night-daily-note` and `game-night-notes-clean` exist; `admin_push_send` has the two new `p_inbox`, `p_phone` arguments.

Testing locally: start a plain Postgres 16, run `tests/sql/supabase-stub.sql`, then every file in `supabase/migrations/` in
order. A friend request, a stash insert and an announcement should each create a line in `public.notifications`.

## Step 2: bell, inbox, read and unread, deep links, live sync (game)

- `index.html`: add a bell button in `.topr` (beside `#me`), with a badge `<b class="badge">` hidden when 0, showing 1 to 99, then `99+`.
  The top bar only shows on the home screen; on other screens consider a bell in the slim `.sbar` (see `backLink` and `chrome()` in `js/app.js`).
- `js/app.js`:
  - Add a route `notifications` in `route()` and `SCREEN_TITLE`. Draw the list with `sb.rpc('notif_list', {p_cat, p_before, p_limit})`.
    It returns `{items: [{id, cat, kind, title, body, href, data, at, read}], unread: {cat: count}}`.
  - Tabs: All, Friends, Games, Rewards, News (`cat` values `friends`, `games`, `rewards`, `news`). Group by Today, Yesterday, Earlier.
  - Tapping a row: `notif_read([id])`, then go to its `href`.
  - In `onNav()` (runs on every screen change), call `notif_seen_href(location.hash)` so opening a screen by any route marks its lines read.
  - Unread count: `notif_unread()` on start; then live updates. In `startSocial()`, add to the `me:<uid>` channel:
    `.on('postgres_changes', {event: '*', schema: 'public', table: 'notifications', filter: 'user_id=eq.' + user.id}, ...)`
    and refresh the count and the open list. Read and hidden changes from another device arrive as UPDATE events.
  - Set the app icon count with `navigator.setAppBadge(n)` / `clearAppBadge()` where supported.
  - Use the existing helpers: `SK.li()` skeletons, `stateBox()` empty and error states, `errState()`, `slow()`, `toast()`,
    `esc()`, `parseTs()`, `shortDate()`.
  - Put player names inside `<span class="nm">` so `js/i18n.js` leaves them alone; add the fixed sentences to `UR` in `js/i18n.js`.
- `css/app.css`: rows with an icon bubble per category, bold title and dot when unread, time on the right.

## Step 3: swipes and bulk actions

- Use `SWIPE.bind(listEl, '.nrow', row => ({lead: [...], trail: [...]}))` from `js/swipe.js` (see `bindRoomSwipes` in `js/app.js` for an example,
  and the `SWI` icons).
  - Swipe right (lead): Read / Unread, calls `notif_read([id], true|false)`.
  - Swipe left (trail, red): Delete, calls `notif_hide([id])`, removes the row with `dropRow()`, and shows a toast with Undo,
    which calls `notif_hide([id], false)`.
- Header actions: Mark all read (`notif_read_all(cat or null)`), Clear read (`notif_clear_read()`).
- Small bell shake when a new line arrives live, unless `prefers-reduced-motion`.

## Step 4: admin panel Push page

- `admin_push_send` now takes `p_inbox` and `p_phone` (both default true). Add two checkboxes on the Push page
  ("Inbox", "Phones") in `admin-panel/`. `admin_push_info` now also returns `inboxAll` and `inboxActive7` counts to show.
- Rebuild with `npm run publish-build` and commit `admin/`.

## Step 5: push settings and Urdu

- Optional: per-category switches for phone pushes in Settings (`renderSettings` in `js/app.js`). This needs a small new
  migration (for example a `notification_prefs` table) and a check in `private.push` (in `0017_push.sql`).
- Add the Urdu lines for every new sentence to `js/i18n.js`.

## Rules to keep

- Bots never get lines (`private.notify` already skips them through `private.admin_is_bot`).
- Players can only read their own lines (RLS); every write goes through the `notif_*` functions.
- An `href` must look like `#/screen/...`; anything else becomes `#/`.
