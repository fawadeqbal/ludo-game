# Game Night

Play dice games with friends online. Sign in with email, create a room, set its rules, share the invite link, and play live with everyone on their own phone.

**Site:** https://fawadeqbal.github.io/ludo-game/
**Offline version** (one device passed around the table): https://fawadeqbal.github.io/ludo-game/local.html

## Screens

| Main menu | Main menu on a phone | Profile and level | Sign in |
|---|---|---|---|
| ![](docs/screenshots/2b-home-menu.png) | ![](docs/screenshots/2d-home-menu-phone.png) | ![](docs/screenshots/2g-profile-phone.png) | ![](docs/screenshots/1-sign-in.png) |

| Choose a game | Create room | Lobby and invite | Join with code or link |
|---|---|---|---|
| ![](docs/screenshots/2c-choose-game.png) | ![](docs/screenshots/3-create-room.png) | ![](docs/screenshots/4-lobby-invite.png) | ![](docs/screenshots/2e-join-sheet-phone.png) |

| Your turn | Double six | Cancelled | Watching a friend |
|---|---|---|---|
| ![](docs/screenshots/8-your-turn-phone.png) | ![](docs/screenshots/6d-double-six-phone.png) | ![](docs/screenshots/6f-cancel-stamp-phone.png) | ![](docs/screenshots/7-friend-watching-phone.png) |

| Invite on a phone | Results | Game on a wide screen |
|---|---|---|
| ![](docs/screenshots/5-join-invite-phone.png) | ![](docs/screenshots/9-results.png) | ![](docs/screenshots/6b-chain-33.png) |

| Leaderboard | Your games | Scorecard | Scorecard on a phone |
|---|---|---|---|
| ![](docs/screenshots/16-leaderboard.png) | ![](docs/screenshots/12-history.png) | ![](docs/screenshots/13-scorecard.png) | ![](docs/screenshots/15-scorecard-phone.png) |

## Main menu

The home screen works like a game's main menu: the Game Night logo with two floating 3D dice (tap them to roll), your player card with level, XP bar and trophies, and a Continue button when you have a room open. The big buttons are **Play** (choose a game and create a room), **Join room** (type a code or paste an invite link) and **Play offline**. Below them are Leaderboard, My games, Rooms and How to play. You earn 20 XP for each game and 30 more for a win, and every 100 XP is a new level.

## Double six dice rules

- The room's host picks **1 or 2 dice** and **how many results** each player rolls.
- Players take turns in the order they joined. Your score is the sum of your results.
- **2 dice:** a double six (6+6) rolls again and keeps adding to the same result. Any other roll ends it. Example: 6+6, 6+6, 6+3 = 33.
- A **third double six in a row** cancels that result: it scores 0 and still uses up one result.
- **1 die:** a 6 rolls again in the same way, and three 6s in a row cancel the result.
- Highest total wins. The host can play again with the same players, or go back to the lobby to change rules and let new friends join.

Dice are rolled on the server, so nobody can fake a roll.

## Game history and scorecards

Every finished game is saved, even after you leave the room or the host closes it.

- **Your games** (`#/history`): games played, wins, best and average score, and every past game with your place. Filter to just your wins.
- **Scorecard** (`#/game/<id>`): a result-by-result table for all players, and each player's every roll, chains, cancelled results and stats.
- The results screen links to the full scorecard, and the lobby lists earlier games in that room.
- **Leaderboard** (`#/leaderboard`, the trophy button): every player's games, wins, win rate, best game, average and total points, with a top-3 podium. Rank by any of those, pick all time, last 30 days or last 7 days, and show everyone or only people you've played with. Only games with 2 or more players count.

## Connect Supabase (one time)

1. Create a free project at [supabase.com](https://supabase.com/dashboard/projects).
2. Open **SQL Editor**, paste all of [`supabase/setup.sql`](supabase/setup.sql), and press **Run**. It holds the three files in `supabase/migrations`, in order.
3. Open **Authentication > URL Configuration**. Set **Site URL** to `https://fawadeqbal.github.io/ludo-game/` and add the same address under **Redirect URLs**. This makes confirmation and password reset emails come back to the game.
4. Optional, but easier for friends: in **Authentication > Sign In / Providers > Email**, turn off **Confirm email**. Supabase's built-in email only sends a few emails per hour, so confirmations can be slow or missing until you add your own SMTP.
5. Open **Project Settings > API** (or the **Connect** button). Copy the **Project URL** and the **publishable** (or anon) key into [`js/config.js`](js/config.js), then push to `main`. GitHub Pages redeploys by itself.

Until step 5 is done, the site shows an "Almost ready" page with a link to the offline version.

## How it's built

- Plain HTML, CSS and JavaScript, no build step. Hosted on GitHub Pages.
- [Supabase](https://supabase.com) for email sign-in, the database and live updates (Realtime).
- `supabase/migrations/` holds the database: `game_rooms`, `room_players`, `room_events`, `game_results` (saved games), row level security so players only see rooms they're in, and functions for every action (`room_create`, `room_join`, `room_start`, `dice_roll`, and so on).
- `js/app.js` runs sign-in, the games hub, rooms, the lobby and results for any game.
- `js/games/double-six.js` is the Double six dice game.

### Adding another game

1. Add `js/games/<game>.js` that registers `GAMES.<game_id>` with the same fields as `double-six.js` (title, rules editor, `mount`, `update`, `animate`).
2. Load it in `index.html`.
3. In a new migration, allow the id in `game_rooms.game`, validate its rules in `private.clean_rules`, and add its move function (like `dice_roll`).

The rooms, invite links, lobby and results screens work for every game.

## Testing

`tests/e2e.py` plays a full two-player game in a browser against `tests/mock-supabase.js`, a stand-in backend that follows the same rules as the SQL functions.
