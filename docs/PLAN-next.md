# Game Night: next batch plan

Eight steps, in this order. Each one ships as its own pull request, so the app works after every step.
Tick a box when its pull request is merged. If you finish a step with Claude Code, follow its checklist.

Rules for every step:
- The app is plain HTML, CSS and JS (no build). Bump `CACHE` in `sw.js` on every release.
- New SQL goes in a new numbered file in `supabase/migrations/`, which is safe to run twice (`create or replace`, `if not exists`).
  Then regenerate `supabase/setup.sql` (all migrations in order, see its header) and list the file in `README.md`.
- The database is changed by Fawad only: say which file to run, never run it on the live project.
- Coins and gems are play money. Nothing is bought with real money.
- Guests (anonymous sign-in) keep their limits from `0020_guests.sql`.
- Checks before merging: `node --check` on every JS file, ESLint, `node tests/voice-sim.js`, and the SQL tests in a local Postgres
  (`supabase/migrations` applied on a fresh database, then the new file run twice).
- Add Urdu strings for new text to `js/i18n.js`.

---

## 1. Crash reports  ☑ (done: `js/crash.js`, `0022_client_errors.sql`)
Quietly record errors from real phones, so problems on browsers we can't test show up.
- Migration `0022_client_errors.sql`: table `public.client_errors` (id, at, user_id, message, source, line, col, stack, url, agent, app_version).
  RPC `log_client_error(...)` (security definer): trims every field, at most 20 rows per user per hour, inserts. No select for players.
  Cron job `game-night-errors` deletes rows older than 30 days.
- `js/app.js`: `window.onerror` and `unhandledrejection` send at most 5 reports per page load, de-duplicated, never while offline.
- README: how to read them (SQL Editor: `select * from client_errors order by at desc limit 50`).
- Checklist: rate limit tested, field lengths capped, no personal data beyond user id and browser name.

## 2. Fair dice check  ☑ (done: Fair dice page at `#/fair`, `0023_fair_play.sql`)
Every roll in online games is already decided on the server (`dice_roll`, `snakes_roll`, `room_auto_roll` use `random()` in SQL;
the page only asks to roll). This step audits and locks it down.
- Audit result: every public table has row level security and no write policies for players; every database function runs with
  an empty search path and none can be called signed out. `dice_roll`, `snakes_roll` and the automatic roll lock the room and
  check the turn, so nobody can roll out of turn or for someone else.
- Migration `0023_fair_play.sql`: `dice_tally` and `player_dice_tally` (filled by a trigger on rolls, so counts survive old rooms
  being cleared), `dice_stats(p_game, p_days)`, and the `emote_sets` table for step 4.
- `js/app.js`: Settings > Fair play > Fair dice check (`#/fair`): bars for faces 1-6 for everyone and for you, a plain verdict
  (chi-square test, 1 in 100), how online rolls are made. Before 0023 is run the page shows only the explanation.
- Practice games against the computer stay on the phone (nothing is at stake there).

## 3. Rejoin a running game  ☑ (done: `rejoinCheck()` in `js/app.js`)
If the phone locks or the app closes, you land back in your match.
- `js/app.js`: on start, on sign-in and when the app comes back to the screen, look up your running game (`my_rooms` with status `playing`).
  If you're on home: open it straight away once per session; on any other screen: show a top banner "Your game is still on · Go back".
- The room already resumes from the database (state, turn, timer). Away players are rolled for by the computer (0018).
- Games you forfeited are skipped (also on the home Continue card). Tournament matches keep their own home card.
- Also shipped here: the "Game Night by Fawad Iqbal" credit on the sign-in screen and at the bottom of Settings.
- No migration.

## 4. Rematch and quick emotes  ☑ (done: emote button in the game bar, GG row and rematch count on results)
- Rematch exists (`room_rematch`, 0013). Make it the main button on the results screen for everyone, show "Asked by N players".
- The emoji and phrase list comes from a small table `emote_sets` (read by everyone), with the built-in list as a fallback,
  so the admin panel can change it later. Migration `0023_fair_play.sql` creates that table too (it is tiny).
- Quick emotes for players (not just watchers): a smiley button in the game bar opens 6 emojis and 4 phrases
  ("Nice roll!", "Good game", "So close!", "Your turn"). Sent over the room's realtime channel (nothing saved), max 1 every 2 s,
  shown as a bubble with the sender's avatar under the game bar. Receivers accept only known emotes from players in the room,
  one per player every 1.5 s. An Emotes on/off switch in the game menu. The results screen has a quick GG row and shows
  "N of M want a rematch" with avatars.
- No migration.

## 5. Bots for empty seats and leavers  ☑ (done)
- Migration `0024_room_bots.sql`: six bot players (Bot Ali, Bot Zara, Bot Raza, Bot Hina, Bot Faiz, Bot Mehr) in `bot_settings`,
  and `bot_config` (on/off, how fast bots roll, which games allow them, most bots per room: 3), both ready for the admin panel.
- `room_add_bot(p_room)` / `room_remove_bot(p_room, p_bot)`: host only, free friendly rooms, lobby only. A room with bots can't
  have a coin stake. Bots can't be friended or found in search.
- On a bot's turn the server's deadline is about 1.4 s, and any phone in the room asks the server to roll for it, even with the turn timer off.
- When a player leaves a free friendly game that already has a bot, a bot takes their seat and score (automatic, no host step),
  as long as another person is still playing. A game or lobby left with only bots closes.
- Games with bots are not saved: no history, leaderboard, ranked, coins, gems, clubs or badges.
- Quick match fallback: the search screen already offers "Play the computer" after 30 s, so no online bot was added there.
- `js/app.js`: "Add a bot" in the lobby, Bot tag and × on bot rows, a note that bot games are just for fun, a toast when a bot takes a seat.
  Hidden until 0024 is run.

## 6. Watch friends' games live  ☑ (done)
- Migration `0025_watch_friends.sql`: `private.can_friend_watch(room)` lets a player read a friendly or quick game (rooms, players,
  rolls) while a friend of theirs plays it or just finished it. Lobbies, ranked games and tournament rules are unchanged.
  Room chat and voice stay with the players. `room_watch_list()` lists friends' games on now; `watch_setting(p_on)` is the
  "Friends can watch my games" switch (stored as `player_progress.watchable`, default on). Friends watching can also ask
  for a timed-out roll, like players do.
- `js/app.js`: "Live now" card on the Friends page, "Playing now" on a friend's row, "Watch live" in the friend sheet and on their
  profile, the switch in Settings, and a results screen for watchers with just "Back to friends". Players see who's watching.
  All hidden until 0025 is run.

## 7. Ranked seasons: standings, tiers and rewards  ☑ (done)
- Migration `0026_tier_rewards.sql`: when a season ends, everyone who played at least 5 ranked games gets the reward for the best
  tier they reached that season: Bronze 100 coins, Silver 200 + 5 gems, Gold 400 + 10, Diamond 1000 + 30 (on top of the top-3 gems
  from 0019). The game has four tiers (Bronze, Silver, Gold, Diamond), so no Platinum was added. Paid once, shown in the wallet as
  "Season reward · month · tier". The new season starts with 25% of last season's points (at most 300).
- Tables for the admin panel later: `season_rewards` (tier, coins, gems, badge), `season_config` (games needed, carry-over share and cap,
  first season to pay). `season_results` keeps each player's final place, tier and reward; `season_closed` stops repeats.
  Seasons that ended before 0026 was run are not paid; the first payout is for the season running when it is run.
- Seasons close at midnight Pakistan time on the 1st (pg_cron job `game-night-seasons`), or the first time anyone opens Ranked.
- `season_standings(p_season, p_friends)`, `season_history()`, `season_news()`.
- `js/app.js`: the Ranked page now has Standings (every player's place, tier, points, wins; Everyone or Friends; this month and the
  last 3), Rewards (the ladder, your tier, games still needed) and Past seasons (your final place, tier and reward, and the top 3),
  plus time left in the season and a "season is over" sheet with your reward. Before 0026 is run, the page shows the old board.

## 8. One loading and feedback system  ☑ (done: `#splash` in `index.html`; `toast`, `SK`, `stateBox`, `busy`, `netBanner` in `js/app.js`)
Fawad asked for this after step 7. One standard way, like real games, used on every screen:
- A branded launch screen (logo and dice) until the first screen is ready, instead of the plain "Loading…".
- Skeleton placeholders (grey shimmering rows and tiles) for lists and pages while data loads, replacing the 19 spinners.
- Busy buttons: a small spinner in the button, `aria-busy`, and a global guard so a second tap within 400 ms is ignored.
- One toast with three looks (success, error, info), with an icon, from the top; `toast(text, kind)`.
- Error states with a Try again button (`stateBox('error', text, retry)`), and empty states (`stateBox('empty', …)`) everywhere a list can be empty.
- An offline banner ("You're offline. Reconnecting…") that turns into "Back online", and pauses actions that need the server.
- Tap feedback: a press animation on every button and link, a light vibration when Vibration is on, and an optional tap sound.
- No database change.

---

## 9. Season page and leaderboard views  ☑ (done: `renderSeason`, `rankedBoard` in `js/app.js`, `0027_leaderboard_friends.sql`)
Fawad asked for this after seeing the Ranked page on his phone:
- The season standings, rewards and past seasons get their own Season page (`#/season`) with its own icon on home. The Ranked page keeps the tier card and the play buttons, and links to it.
- Month chips scroll sideways instead of being cut off; the countdown is a small pill; tab labels stay on one line.
- The leaderboard gets a Ranked tab (this season's ranked points) and an Everyone / Friends / Played with me choice. `0027` makes the Friends list complete on the server.

---

## 10. Game economy: one start screen, stash, activities, shop and gem re-rolls  ☑ (done: `renderSetup`, `renderActivities`, `renderStash`, `renderStore` in `js/app.js`, `css/economy.css`, `0029_stash_activities_shop.sql`)
Fawad asked for this after step 9: every game starts the same way (game, rules, then Friendly or a coin entry), gems pay for dice re-rolls,
rewards wait in a stash until claimed, an Activities screen with missions and milestones that stay locked until done, and a proper shop.
- Migration `0029`: `stash`, `activity_defs` (seeded) and `activity_claims`, `store_buys`, `economy_config`; `private.pay` sends season,
  tournament, level-up and challenge rewards to the stash; `activity_list/claim`, `stash_list/claim/claim_all`, `inbox_counts`, `store`,
  `store_buy`, `store_gift`, `dice_reroll`; `clean_rules` accepts `reroll` (0, 1, 3); `room_set_stake` refuses Carrom.
- Tested on a local Postgres: all 29 files on a fresh database, 0029 run twice, and a played game with a stake, a re-roll, claims and shop buys.
- Screens hide or explain themselves until 0029 is run.


---

## 11. Invite friends and lucky boxes  ☑ (done: `renderInvite`, `renderRefLanding`, `openBox` in `js/app.js`, `0030_referrals_lucky_boxes.sql`)
Fawad asked for referral rewards for both players, referral milestones, and lucky boxes in the inventory.
- Migration `0030`: `referrals` (one per new player) with three paid steps (joined, 3 games, level 5) checked by a trigger on
  `game_results` and on the invite screen; `referral_redeem`, `referral_info`; referral milestones in `activity_defs` (metric `referrals`);
  `box_opens`, `box_loot`, `box_odds`, `box_open`; boxes added to `store_offers` and a few activity rewards.
- Tested on a local Postgres: all 30 files on a fresh database, 0030 run twice, and invites, steps, refusals, box opens and box buys.
---

## Later: admin panel (not in this batch)
Fawad wants everything above managed from an admin panel later. Not built now; this batch keeps the values in tables so it can be added without rewriting the games.
The panel will:
- Start and end seasons, set their dates, and edit the rewards per tier (`season_rewards`).
- See and correct players' standings and points for a season; see past seasons' results.
- Edit the emote list (`emote_sets`) and bot settings (`bot_settings`).
- Read crash reports (`client_errors`) with filters by version, browser and screen.
- Manage players: rename, reset a photo, mute in chat, ban.
It needs an admin role (a table of admin user ids checked by every admin function) and its own screen at `#/admin`, visible only to admins.

---

Fawad runs all the database files together at the end. Until then the live app must keep working: every new feature checks
for its function or table and hides or skips itself quietly when it's missing.

Database files to run, in order, once all steps ship: `0022_client_errors.sql`, `0023_fair_play.sql`, `0024_room_bots.sql`,
`0025_watch_friends.sql`, `0026_tier_rewards.sql`, `0027_leaderboard_friends.sql`, `0028_carrom.sql`, `0029_stash_activities_shop.sql`, `0030_referrals_lucky_boxes.sql`. (Steps 3 and 4 need no database change.)
