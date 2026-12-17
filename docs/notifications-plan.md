# Notification center (the bell): plan

Status (17 Dec 2026): steps 1 to 3 are built (database file `supabase/migrations/0052_notifications.sql`, bell, inbox,
swipes, deep links, live sync, Urdu). Still to do: the inbox and phone checkboxes on the admin Push page (the database
already sends every admin push to inboxes by default) and per-category push switches. See `docs/notifications-handoff.md`.

## What players get

1. **Bell** in the top bar with a red unread count (up to 99, then 99+), a small shake when something new lands,
   and the same count on the installed app's icon.
2. **Inbox screen** (`#/notifications`): tabs All, Friends, Games, Rewards, News; grouped Today, Yesterday, Earlier;
   unread rows in bold with a dot; loading skeleton, empty state, "Load more" for older lines.
3. **Swipes** (reusing `js/swipe.js`): swipe right to mark read or unread, swipe left to delete with Undo.
   Header actions: Mark all read, Clear read.
4. **Deep links**: every line opens the right screen. Opening that screen any other way (a push, a link, the menu)
   marks the line read too.
5. **Sync**: read and deleted state is stored in the database, so every phone and computer shows the same inbox, live (Realtime).
6. **Settings**: per-category switches for phone pushes (Friends, Games, Rewards, News).
7. **Text** in English and Urdu (names in `.nm` spans, sentences added to `js/i18n.js`).

## What lands in the inbox

| Category | Event | Opens |
|---|---|---|
| Friends | Friend request received | `#/friends` |
| Friends | Your friend request was accepted | `#/u/<id>` |
| Games | Invite to a room or tournament | `#/join/<code>` or `#/t/<code>` |
| Games | Your tournament match is ready | `#/t/<code>` |
| Games | Tournament starts in 10 minutes | `#/t/<code>` |
| Games | A tournament you played in has finished | `#/t/<code>` |
| Rewards | Reward waiting in the stash (season, level, prize, champion, gift); challenges grouped to one line a day | `#/stash` |
| Rewards | Daily reward ready (10 AM Pakistan time, players seen this week who haven't claimed) | `#/activities/daily` |
| Rewards | Your place in a finished season | `#/season/past` |
| News | Every Push sent from the admin panel (also to players without phone notifications) | the screen chosen |
| News | New announcement that is live now | its button's screen |
| News | Removed from a club, made a club's owner | `#/clubs`, `#/club/<code>` |
| News | A report you made was reviewed; chat muted until a time | `#/` |

Bots get nothing. Claiming the stash or today's daily reward marks those lines read on every device.

## Database (0052_notifications.sql)

- Table `public.notifications`: `user_id, cat, kind, title, body, href, data, ref, created_at, read_at, hidden_at`.
  `ref` is unique per player, so the same thing again moves its line to the top as unread instead of adding another.
  RLS: players read only their own lines; all writes go through functions. Added to Realtime.
- `private.notify(users, cat, kind, title, body, href, data, ref)`: skips bots, never breaks the action that called it.
- Triggers on `friendships`, `game_invites`, `tournament_matches`, `tournaments`, `stash`, `season_awards`,
  `club_members`, `player_reports`, `player_mutes`, `app_announcements`, `player_progress` (daily claimed).
- Game functions: `notif_list(cat, before, limit)`, `notif_unread()`, `notif_read(ids, read)`, `notif_read_all(cat)`,
  `notif_seen_href(href)`, `notif_hide(ids, hide)`, `notif_clear_read()`.
- pg_cron: daily reminder at 05:00 UTC; nightly cleanup (older than 60 days, hidden more than 7 days).
- Admin Push: `admin_push_send` gains `p_inbox` and `p_phone` (both on by default); inbox works even without push set up.
  `admin_push_info` adds inbox counts.

## Shipping order (small PRs)

1. Database file 0052 (Fawad runs it in the SQL Editor; then checked read-only on the live database).
2. Bell with count, inbox screen, read and unread, deep links, live sync (`js/app.js`, `css/app.css`, `index.html`, `sw.js` gn-v39).
3. Swipe actions, Undo, Mark all read, Clear read, app icon badge, bell shake.
4. Admin panel: inbox and phone options on the Push page.
5. Push settings per category, Urdu lines.
