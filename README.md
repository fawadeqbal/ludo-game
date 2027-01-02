# Game Night

Play dice games with friends online. Sign in with email, create a room, set its rules, share the invite link, and play live with everyone on their own phone.

**Site:** https://fawadeqbal.github.io/ludo-game/
**Offline version** (one device passed around the table): https://fawadeqbal.github.io/ludo-game/local.html
**Own domain:** to move the site to `gamenight.fawadiqbal.dev`, follow [docs/custom-domain.md](docs/custom-domain.md).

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

| Tournament bracket | Your match is ready | Sign-up lobby | Champion |
|---|---|---|---|
| ![](docs/screenshots/t6-bracket-drawn.png) | ![](docs/screenshots/t6c-your-match-phone.png) | ![](docs/screenshots/t5b-registration-phone.png) | ![](docs/screenshots/t14-champion-tournament.png) |

| Create a tournament | Match lobby | Tie, so super over | Organiser walkover |
|---|---|---|---|
| ![](docs/screenshots/t3-create-tournament.png) | ![](docs/screenshots/t11-semi-lobby-phone.png) | ![](docs/screenshots/t8-tie-super-over-phone.png) | ![](docs/screenshots/t10b-award-sheet.png) |

| Roll timer | Last 5 seconds | Time ran out: auto roll | Both players press Start |
|---|---|---|---|
| ![](docs/screenshots/tm2-countdown-your-turn-phone.png) | ![](docs/screenshots/tm4-hurry-phone.png) | ![](docs/screenshots/tm5-auto-rolled-phone.png) | ![](docs/screenshots/t7a-ready-waiting-phone.png) |

| One tap, one roll: the other player's die stays live | Your die locks after you roll | A 6 lands, then the die comes back | Double six: Roll stays enabled for the next player |
|---|---|---|---|
| ![](docs/screenshots/rl1-other-player-keeps-the-die-phone.png) | ![](docs/screenshots/rl2-die-locked-after-roll-phone.png) | ![](docs/screenshots/rl3-six-die-locked-while-landing-phone.png) | ![](docs/screenshots/rl6-double-six-your-turn-phone.png) |

| Chat and voice strip | In a voice call | Emote in the strip | Strip in the lobby |
|---|---|---|---|
| ![](docs/screenshots/r1-strip-snakes-phone.png) | ![](docs/screenshots/r2-strip-in-voice-phone.png) | ![](docs/screenshots/r3-emote-in-strip-phone.png) | ![](docs/screenshots/r0-lobby-strip-phone.png) |

| Room chat | Stickers | Dice game | Carrom |
|---|---|---|---|
| ![](docs/screenshots/r4-chat-sheet-phone.png) | ![](docs/screenshots/r5-chat-stickers-phone.png) | ![](docs/screenshots/r6-strip-dice-phone.png) | ![](docs/screenshots/r7-strip-carrom-phone.png) |

| Watch a match live | Cheers on the player's phone | Live now on the tournament | Live now on the home screen |
|---|---|---|---|
| ![](docs/screenshots/w5-watching-double-six-phone.png) | ![](docs/screenshots/w6-player-sees-cheers-phone.png) | ![](docs/screenshots/w3-live-now-phone.png) | ![](docs/screenshots/w4-home-live-phone.png) |

| Friends | Search players | Invite on the home screen | Profile photo |
|---|---|---|---|
| ![](docs/screenshots/f5-friends-list-phone.png) | ![](docs/screenshots/f2-search-phone.png) | ![](docs/screenshots/f7-home-invite-phone.png) | ![](docs/screenshots/f0-profile-photo-phone.png) |

| Player profile | Badges | Your achievements | Leaderboard by rolls each |
|---|---|---|---|
| ![](docs/screenshots/p2-player-profile-phone.png) | ![](docs/screenshots/p3-player-badges-phone.png) | ![](docs/screenshots/p4-my-achievements-phone.png) | ![](docs/screenshots/p1-leaderboard-results-filter-phone.png) |

| Tap a badge: which tournaments | Tournament summary | Tap a badge: which games |
|---|---|---|
| ![](docs/screenshots/p5-badge-which-tournaments-phone.png) | ![](docs/screenshots/p6-tournament-summary-phone.png) | ![](docs/screenshots/p7-badge-which-games-phone.png) |

| Your games: one card a game | Filter by game and result | After a game: the room waits 15 min | Nobody played on: the room closed |
|---|---|---|---|
| ![](docs/screenshots/h1-history-phone.png) | ![](docs/screenshots/h3-history-snakes-losses-phone.png) | ![](docs/screenshots/h4-results-room-closes-phone.png) | ![](docs/screenshots/h6-room-closed-after-game-phone.png) |

| Leaderboard | Your games | Scorecard | Scorecard on a phone |
|---|---|---|---|
| ![](docs/screenshots/16-leaderboard.png) | ![](docs/screenshots/12-history.png) | ![](docs/screenshots/13-scorecard.png) | ![](docs/screenshots/15-scorecard-phone.png) |

## Moving around

Back walks up a tree to home, like a phone game: the back arrow, the phone's Back button and a swipe all go one step up the path you took (Profile, then Locker, then Free coins daily, then Back, Back is Locker, then Profile, then home). The path never holds a screen twice: opening a screen that's already on it, home included, steps back to it, so going Profile, Locker, Profile, Locker leaves just Home, Profile, Locker and Back can't bounce between two screens. A link to a room you're already in, or a code that turns out to be a tournament, swaps itself for that screen too. `tests/nav_path.mjs` checks these paths in a simulated browser (`npm i jsdom`, then `node tests/nav_path.mjs`). A screen opened straight from a link has an arrow to its parent screen instead. Back closes an open sheet before it leaves the screen, and finishing a form (a new room, a tournament, joining) replaces the form, so Back doesn't take you into it again. Leaving a game or signing out starts again from home. Tabs are in the address, so `#/activities/weekly`, `#/shop/frame` and `#/store/gems` open that tab, and the old `#/daily` links open Activities on Daily. `tests/e2e_navigation.py` checks all of this and opens every link in the app to make sure each screen finishes loading.

| Locker: Free coins daily | Opens Activities on Daily | Back returns to the Locker | Back closes a sheet first |
|---|---|---|---|
| ![](docs/screenshots/n4-locker-free-coins-phone.png) | ![](docs/screenshots/n5-free-coins-daily-phone.png) | ![](docs/screenshots/n6-back-to-locker-phone.png) | ![](docs/screenshots/n2-join-sheet-phone.png) |

## Main menu

The home screen works like a game's main menu: the Game Night logo with two floating 3D dice (tap them to roll), your player card with level, XP bar and trophies, and a Continue button when you have a room open. The big buttons are **Play** (choose a game and create a room), **Join** (type a room or tournament code, or paste an invite link), **Quick match**, **Ranked**, **Join**, **Tournament**, **Vs computer** and **Offline**. Below them are Leaderboard, Friends, My games, Rooms, the Locker, Clubs and How to play. You earn 20 XP for each game and 30 more for a win, and every 100 XP is a new level.

## Coins, daily rewards and the locker

- **Coins** (not real money): 10 for every game with friends and 15 more for a win. Your coins show on your player card.
- **Daily reward**: claim it once a day from the home screen. It grows over a 7-day streak (20, 25, 30, 35, 40, 50 coins) and day 7 pays 150 coins and 100 XP. Miss a day and the streak starts again.
- **Daily challenges**: three new ones every day (Pakistan time), like "Hit 2 double sixes", "Win a chase on your last roll" or "Climb 3 ladders". Each pays XP and coins when it's done.
- **Locker** (`#/shop`): dice skins (ruby, ocean, marble, midnight, neon, gold), board themes (green, blue, midnight, royal purple, wooden table), profile frames and titles. Some are bought with coins, some unlock by level, and some by achievements (Fire frame for 10 wins, Champion frame and title for a tournament win, Loyal for a 7-day streak). Titles like "3x Champion" show next to your name in lobbies, results, the leaderboard and profiles, and frames show around your photo for everyone.
- **Head to head**: a player's profile shows your record against them, like "You vs Ali: 7 to 4".
- **Quick rematch**: after a game anyone can tap Rematch. The host's tap starts the next game straight away with the same players; when the others tap it, the host sees who wants one.
- **Sound and feel** (your profile): Classic, Stadium crowd (a crowd cheers a double six or a win, and groans at a cancel) or Quiet sounds, and vibration on or off.
- Coins and challenges are worked out by the database when a game with 2 or more players is saved, so they can't be faked from the browser.

## Starting a game, activities, the stash and the shop

| Pick a game and rules | Friendly or a coin table | Quick match | Daily missions |
|---|---|---|---|
| ![](docs/screenshots/e2-start-friendly-phone.png) | ![](docs/screenshots/e3-start-coin-table-phone.png) | ![](docs/screenshots/e5-quick-match-phone.png) | ![](docs/screenshots/e6-activities-daily-phone.png) |

| Milestones | Reward claimed | Stash | Shop |
|---|---|---|---|
| ![](docs/screenshots/e8-activities-milestones-phone.png) | ![](docs/screenshots/e9-claimed-phone.png) | ![](docs/screenshots/e10-stash-phone.png) | ![](docs/screenshots/e13-shop-phone.png) |

| Coin and gem packs | Bundles and items | Re-roll button | Re-rolled |
|---|---|---|---|
| ![](docs/screenshots/e14-shop-packs-phone.png) | ![](docs/screenshots/e15-shop-bundles-phone.png) | ![](docs/screenshots/e16-reroll-button-phone.png) | ![](docs/screenshots/e18-rerolled-phone.png) |

- **One start screen for every game** (Play, Quick match and Vs computer): 1. pick the game, 2. set the rules, 3. choose what you play for: **Friendly** (no coins at stake) or a **Coin table** (an entry of 25, 50, 100, 250 or 500 coins; the winner takes the pot). Quick match also offers **Ranked**. Practice against the computer never uses coins. Carrom stays friendly-only during its beta.
- **Gems** are the premium currency. They come from activities, milestones, levels, Lucky dice and ranked seasons, and buy coin packs, re-rolls and gem-only looks.
- **Gem re-rolls** (Double six room rule: Off, 1 or 3 per player, on by default for new rooms, off for tournaments, never in ranked): don't like a roll? Tap Re-roll and spend 5 gems, or a re-roll token, to throw it away and roll again while you still have rolls left.
- **Activities** (`#/activities`): Daily (the daily reward, today's challenges, Lucky dice and daily missions), Weekly missions, and Milestones in tiers (games, wins, double sixes, level, friends, coin tables won, titles, streaks). A reward stays locked until the activity is done, then you tap Claim.
- **Stash** (`#/stash`): every reward waiting to be claimed lands here: season and tournament rewards, level-up gems, finished challenges and finished activities. Claim one by one or all at once.
- **Shop** (`#/store`): a free gift every 4 hours, 4 daily deals on looks at 30% off, coin packs (paid with gems), gem packs (paid with coins, a few a day), bundles (a one-time Starter pack and a daily Pro pack) and items. The Locker still has every look. Nothing costs real money.
- Prices, rewards, the re-roll cost, the gift and the deal discount live in `economy_config`; looks in `shop_looks`, item prices in `item_prices`, store offers in `shop_offers`, box prizes in `box_prizes`, challenges in `challenge_defs` and activities in `activity_defs` (0044). The admin panel's Economy pages edit them, and the game loads them with `game_prices()`.

## Invite friends and lucky boxes

| Invite banner | Invite friends | How it works | Invited sign-in |
|---|---|---|---|
| ![](docs/screenshots/r1-home-invite-banner-phone.png) | ![](docs/screenshots/r2-invite-phone.png) | ![](docs/screenshots/r3-invite-steps-phone.png) | ![](docs/screenshots/r4-invited-sign-in-phone.png) |

| Welcome | Your friends | Invite milestones | Lucky boxes |
|---|---|---|---|
| ![](docs/screenshots/r5-welcome-phone.png) | ![](docs/screenshots/r10-invite-friends-phone.png) | ![](docs/screenshots/r11-invite-milestones-phone.png) | ![](docs/screenshots/r7-inventory-boxes-phone.png) |

| What's inside | Box opened | Boxes in the shop |
|---|---|---|
| ![](docs/screenshots/r8-box-odds-phone.png) | ![](docs/screenshots/r9-box-opened-phone.png) | ![](docs/screenshots/r13-shop-boxes-phone.png) |

- **Invite friends** (`#/invite`, the banner on the home screen and a card on Friends): your friend code is your invite code. Share it as a link (`#/r/CODE`), on WhatsApp or by copying the code. A new player uses one code, in their first 14 days and not as a guest (a guest's code waits until they save their progress). The two of you become friends.
- **Rewards for both, in three steps**, all landing in the stash: when your friend joins (you: 200 coins and a Lucky box; them: 500 coins, 10 gems and a Lucky box), after their 3rd game (you: 500 coins, 10 gems and a Golden box; them: 300 coins and 5 gems), and when they reach level 5 (you: 1,000 coins, 25 gems and a Golden box; them: 500 coins, 10 gems and a Golden box).
- **Invite milestones** (also on Activities > Milestones): 1, 3, 5, 10 and 25 friends who have played their 3 games, up to 8,000 coins, 150 gems and 3 Diamond boxes. One code brings in at most 100 friends.
- **Lucky boxes**: Lucky, Golden and Diamond, kept in the inventory. Opening one picks a prize on the server: coins, gems, re-rolls, boosts, freezes or a look you don't own yet. "What's inside" shows every prize and its chance. Boxes come from invites, activities, milestones and bundles, and the shop sells them for gems (and 2 Lucky boxes a day for coins).

## Live counts and open rooms

- **Who's online, live**: the home screen shows how many players are online, in a game and searching right now, and how many public rooms are open. Quick match shows "N searching now" and Join shows "N open rooms" when there are any. On the Play, Quick match and Vs computer screens each game shows its own number (playing, searching or open rooms). Every number updates as it happens: each phone's Realtime presence says which game it's in and what it's doing, and open rooms come from the database (`live_counts`, 0032).
- **Public or invite-only rooms**: a new room is Public by default, so anyone can find it under **Open rooms** (`#/open`, also from the Join sheet and the Rooms page) and join with one tap. Pick Invite only on the new room form, or switch either way in the lobby (host only). Tournament matches, quick matches and ranked are never listed.
- **Open rooms** (`#/open/<game>`): filter by game, with a count on each tab. Fullest rooms come first. Each room shows its game, host, rules, seats and entry. The list changes live as rooms open, fill up, start or go invite-only.

| Live counts on home | Each game's number | Open rooms | Public or invite only |
|---|---|---|---|
| ![](docs/screenshots/lv1-home-live-phone.png) | ![](docs/screenshots/lv2-quick-game-counts-phone.png) | ![](docs/screenshots/lv3-open-rooms-phone.png) | ![](docs/screenshots/lv5-new-room-public-phone.png) |

## Quick match, ranked and seasons

- **Quick match** (`#/quick`): pick a game and get matched with a random player who's also looking, with the standard rules. If nobody is free within 30 seconds you can keep looking or play the computer instead. Leaving the search screen stops the search.
- **Ranked** (`#/ranked`): the same matchmaking, for ranked points. A win is +25, a loss −15 (never below 0) and a tie +5. Tiers: Bronze, Silver from 300, Gold from 700 and Diamond from 1200. Against the same player, only the first 5 ranked games each day count.
- **Monthly seasons**: every month (Pakistan time) starts a fresh ranked leaderboard from 0. When a month ends, its top 3 keep a 🥇 🥈 🥉 season badge on their profile. The Ranked screen shows this season and the last three.
- A player's profile shows their tier this season and their season badges.

## Chat, emotes, stickers and voice

- **Chat** in every room and tournament match: tap the chat button on the right edge. Players can chat, and so can tournament members watching a match. New messages show as a short note when the chat is closed, with a count on the button.
- **Quick emotes** (😂 🔥 👏 😮 😡 🎉 😭 🙏) and **stickers** (GG, Lucky!, Too good, Next time, Haha, Ouch, Hurry up, Wow) float up from the sender's avatar for everyone in the room.
- **Live voice chat**: tap Voice to join. Then the mic button mutes you, the speaker button turns everyone else off on your phone, and the red button leaves voice. Whoever is talking gets a glowing green ring on their avatar. Without a microphone you can still listen.
- Voice goes phone to phone (WebRTC), set up over the room's live channel. On mobile data it needs a relay server: see [docs/voice-relay.md](docs/voice-relay.md) for the coturn set-up in [`relay/`](relay). Until a relay is set up, voice uses STUN only, which works on most Wi-Fi.
- Voice copes with real phones: a player whose app is closed, screen locks or network dies is removed from the voice bar within about 20 seconds; anyone who comes back reconnects on their own; a broken connection restarts itself; a microphone that stops (or isn't allowed) leaves you listening, and tapping the mic asks for it again; joining on a second tab or phone moves voice there; and voice holds up to 8 people.

## Play vs computer

Pick a game, 1 to 3 computer players and the rules, and play on your own phone with the same dice, animations and scorecard as an online room. The computer follows the same rules as the server (chase, super over, snakes, ladders). Practice games don't pay coins or count on the leaderboard.

## Carrom (beta)

Slide the striker along your line, pull back on the board and let go. White 20, black 10, the red queen 50. Pocket anything and you shoot again; pocket the striker and it's a foul (−10, and that shot's discs go back to the middle). After 5, 8, 12 or 15 turns each, or once the board is cleared, most points wins. Friendly rooms, invites, watching (the others see your striker and aim move live), tournaments and practice against the computer. Not in quick match, ranked, clubs or coin tables yet.

| The board | Aiming | Pocketed, shoot again | Foul |
|---|---|---|---|
| ![](docs/screenshots/cr3-board-phone.png) | ![](docs/screenshots/cr4b-pull-back-phone.png) | ![](docs/screenshots/cr6-pocketed-phone.png) | ![](docs/screenshots/cr7-foul-phone.png) |

| The other player's side | Results | Scorecard | Practice: the computer aiming |
|---|---|---|---|
| ![](docs/screenshots/cr3b-board-other-side-phone.png) | ![](docs/screenshots/cr8-results-phone.png) | ![](docs/screenshots/cr9-scorecard-phone.png) | ![](docs/screenshots/cr12-computer-aiming-phone.png) |

## Snakes and ladders

| The board | Climbing a ladder | Snake bite | Needs an exact roll |
|---|---|---|---|
| ![](docs/screenshots/s3-board-phone.png) | ![](docs/screenshots/s4-ladder-climb-phone.png) | ![](docs/screenshots/s5-snake-bite-phone.png) | ![](docs/screenshots/s7-exact-roll-phone.png) |

| Room rules | Results | Scorecard | Snakes tournament |
|---|---|---|---|
| ![](docs/screenshots/s2-lobby-rules-phone.png) | ![](docs/screenshots/s8-results-phone.png) | ![](docs/screenshots/s9-scorecard-phone.png) | ![](docs/screenshots/s11-tournament-snakes-phone.png) |

A wooden board with 7 ladders and a choice of three boards. Everyone rolls one die in turn and races their pawn to square 100.

- **Board** (room rule, also picked for quick match, ranked, tournaments and practice): *Easy* has the same ladders and 3 short snakes, *Medium* (the default) has 5 snakes and none on the last row, *Hard* is the classic board with 8 snakes. Quick match and ranked only pair players who picked the same board. Rooms from before the boards play Hard. `supabase/migrations/0056_snakes_levels.sql` has the server's copy of the boards; `tests/sql/snakes_levels.sql` checks them on a local Postgres and `node tests/snakes_levels.mjs` (with `npm i jsdom`) checks the board choice in the app.
- Land at the foot of a ladder and climb it. Land on a snake's head and slide down to its tail.
- **Rolling a 6** (room rule, on by default): roll again. Three 6s in a row end your turn.
- **Finishing** (room rule): *exact roll* means a roll past 100 leaves you where you are; *any roll* lets any roll that reaches 100 win.
- **Places**: the first to reach 100 wins. With 3 or more players the rest race on: each player who reaches 100 takes the next place (2nd, 3rd...) and sits out, and when one player is left the game ends and they take the last place.
- The roll timer works the same as in Double six: when it runs out, the server rolls for you.
- Rooms, invite links, friends, tournaments (pick the game when you create one), watching live, history and the leaderboard (switch games at the top) all work the same. Your score is your square, so the winner always has 100.

The die is rolled and the pawns are moved on the server (`public.snakes_roll`), so nobody can fake a roll or a position.

## Double six dice rules

| Setting the target | Chasing: need 12 from 2 rolls | Target passed | Super over | Won in a super over | Scorecard with a super over |
|---|---|---|---|---|---|
| ![](docs/screenshots/c1-setting-the-target-phone.png) | ![](docs/screenshots/c2-chasing-need-phone.png) | ![](docs/screenshots/c3-target-passed-phone.png) | ![](docs/screenshots/c5-super-over-chase-phone.png) | ![](docs/screenshots/c6-super-over-winner-phone.png) | ![](docs/screenshots/c7-scorecard-super-over-phone.png) |


- The room's host picks **1 or 2 dice**, **how many rolls** each player gets, and the **time for each roll** (Off, 10, 15, 20 or 30 seconds; 15 by default).
- Every roll has its own countdown, chain rolls after a double six too. When it runs out, the server rolls for that player, so a game never gets stuck on someone who walked away. The last 5 seconds turn red and tick on the roller's phone.
- Players take turns in the order they joined. Your score is the sum of your rolls.
- **2 dice:** a double six (6+6) rolls again and keeps adding to the same roll. Anything else ends it. Example: 6+6, 6+6, 6+3 = 33.
- A **third double six in a row** cancels that roll: it scores 0 and still uses up one roll.
- **1 die:** a 6 rolls again in the same way, and three 6s in a row cancel the roll.
- **It's a chase, like cricket.** The first player rolls all their rolls and sets the target. Each next player chases the **highest total so far** and sees "Target 22 · Need 12 from 2 rolls". The last player's turn ends the moment their total passes it, without the rest of their rolls. With 3 or more players, anyone before the last player who passes it keeps rolling all their rolls to set a bigger score, and the next player chases whoever is highest at that point. Run out of rolls and they haven't passed it.
- **A tie at the top goes to a super over:** each tied player gets one more roll (a double six still rolls again, and three in a row still score 0), added to their total. Tied again? Another super over, until one player is ahead. So every game, and every tournament match, has one winner.
- Highest total wins. The host can play again with the same players, or go back to the lobby to change rules and let new friends join.

Dice are rolled on the server, so nobody can fake a roll.

## Clubs

Teams of up to 30 players (`#/clubs`, the Clubs tile). Start a club with a name, a 2 to 4 letter tag and an emblem, or join one with its code or invite link (the Join box takes club codes too). You can be in one club at a time. The club tag shows next to members' names everywhere.

- **Club points:** every game a member plays with at least one other person earns the club 3 points for a win and 1 for playing. Games where everyone is in the same club don't count, and each player counts at most 20 games a day.
- **Club board:** clubs are ranked by points every month (Pakistan time), and the board starts again each month. Find any club by name or tag and open its page.
- **Owners** can remove members, hand the club to another member, and **challenge another club**. If the owner leaves, the longest-standing member takes over; the last one out closes the club.
- **Club matches:** the challenge makes a tournament for the two clubs. Members of both clubs join with its code (up to 6 a side), every player meets every player of the other club, and each win is 3 points for the club (a draw 1 each). The club with more points wins.

## Tournaments

Knockout cups, round robins and leagues, with fixtures and stages (`#/tournaments`, the Tournament button).

- **Knockout:** the cup described below.
- **Round robin:** everyone plays everyone once (up to 12 players).
- **League:** everyone plays everyone twice, home and away (up to 12 players).

In a round robin or league, all fixtures are drawn at the start and listed by matchday, and players can play them in any order. A win is 3 points and a draw 1 (a tie is a draw, not a replay). The table sorts by points, then score difference, then score, and the top of the table is champion once every match is played.

How a knockout works:

1. **Create** a tournament: name it, set the dice rules for every match, and choose how many players can enter (up to 32).
2. **Invite** players with the code or link (copy, share or WhatsApp). They sign in and join. Before the start, the organiser can change the rules and remove players.
3. **Draw** the fixtures. Players are shuffled into a bracket with stages named Round 1, Quarter-final, Semi-final and Final. If the number of players isn't 4, 8, 16 or 32, some players get a bye straight into round 2.
4. **Play** each match in its own room. Either player can open it, and the game starts once **both players press Start** (a replay works the same way). The rules are fixed, and the higher total goes through. In Double six a tie goes to a super over in the same game. The winner moves into the next stage automatically, and everyone sees the bracket update live.
5. The organiser can **award a match** (a walkover) if a player can't play.
6. After the Final, the **champion** gets a banner and confetti, and the players list shows how far everyone got.

The home screen shows "Your Semi-final is ready" when you have a match to play. Match results also count in history and the leaderboard.

**Watch live.** Everyone in a tournament can watch any of its matches. A "Live now" card on the tournament page and the home screen, or a tap on a live match in the bracket, opens the match read-only: every roll lands on the watchers' phones as it happens, and the result shows at the end. Watchers can send quick cheers (👏 🔥 😮 🍀 😂) that float up on the players' and other watchers' screens, and the players see who is watching by name and photo (tap to see everyone). Watchers can't roll or change anything.

## Player profiles and achievements

- **Tap any player** on the leaderboard, in a room lobby, a tournament's player list or standings, a results podium, a scorecard or your Friends page to open their profile (`#/u/<id>`). It shows their photo, level, games, wins, win rate and tournament titles, with an Add friend (or Invite to a game) button. It never shows their email or friend code.
- **Trophy cabinet**: how many tournaments they won, how many finals they lost (runner-up) and how many semi-finals they reached, with each title and final listed by name and date.
- **Badges**: Champion, Finalist, First win, Hat-trick (3 wins in a row), Ten wins, Dice royalty (50 wins), Regular (25 games), Veteran (100 games), High roller (30+ in one roll), Living dangerously (a chain of 2 double sixes kept), Chain master (10 chains), So close (a result lost to three double sixes) and Ladder climber (a Snakes and ladders win). Locked badges show progress, like "3 of 10".
- **Records**: best game, average, best single result, longest win streak, and the last few games.
- **Everything opens.** Tap a badge to see which tournaments or games earned it (or what's left to unlock it). Tap a title, a final or "tournaments played" to open that tournament's summary: the champion and runner-up, every round with its scores, and each match opens its scorecard. Tap Games, Wins or Titles at the top, a record (best game, best result, win streak) or a recent game to open the games behind it. A scorecard from a tournament links back to that tournament. Anyone can open these for games with 2 or more players; a room code is shown only to the players.
- Your own profile shows the same achievements under your card. Stats and badges count games with 2 or more players, like the leaderboard.

## Friends and profile photos

- **Friends** (`#/friends`, the Friends tile): search players by name or friend code, send a request, and accept or decline requests sent to you. "People you've played with" suggests players from your past games. A green dot shows which friends are online right now.
- **Your friend code and link** (`#/add/<code>`): share it on WhatsApp or anywhere; opening it shows your card with an Add friend button.
- **Invite friends** from a room lobby or a tournament's sign-up page, or from a friend's Invite button. The invite pops up once on their home screen with a Join button. After that it's listed under Invitations on the Tournaments (or Rooms) page, with a count on the Tournament button (or Rooms tile), until they join or decline. Invites clear themselves when you join, when the tournament starts or ends, or when the room closes.
- **Profile photo**: tap your picture on the profile screen to upload one. It's cropped to a square, shrunk to a small file, stored in Supabase Storage, and shown as your avatar everywhere (lobbies, the game, results, scorecards, the leaderboard, tournaments and friends).

## Notifications, replays and Urdu

- **Notifications:** after a game (or when you join a tournament) the app asks once whether to turn them on, at most three times and three days apart, and never after you've said no on the phone or switched them off. The notifications inbox shows a small card with a Turn on button, and on iPhone it explains adding the app to the Home Screen first. Or switch them on in Settings to get "Your turn", friend invites, "Your match is ready" and "starts in 10 minutes" for tournaments with a start time. "Your turn" isn't sent while you have that game open on screen ([`0074_quiet_alerts.sql`](supabase/migrations/0074_quiet_alerts.sql)), and room chat shows in the game's strip with a count on the chat button, never as a pop-up. Setting up the sending side takes a few one-time steps: [docs/push-notifications.md](docs/push-notifications.md).
- **Replays and clips:** every scorecard has **Watch the replay**, which plays the game back roll by roll, and **Share a clip**, which records it as a short video to send on WhatsApp.
- **Urdu:** pick **اردو** under Language in your profile. Menus and buttons switch to Urdu; names, codes and the board stay as they are.

## Game history and scorecards

Every finished game is saved, even after you leave the room or the host closes it.

- **Your games** (`#/history`): games played, wins, best and average score, and every past game with your place. Filter to just your wins.
- **Scorecard** (`#/game/<id>`): a roll-by-roll table for all players (with any super over, and a dash where a player passed the target and stopped early), and each player's every throw, chains, cancelled rolls and stats.
- The results screen links to the full scorecard, and the lobby lists earlier games in that room.
- **Leaderboard** (`#/leaderboard`, the trophy button): every player's games, wins, win rate, best game, average and total points, with a top-3 podium. Rank by any of those, pick all time, last 30 days or last 7 days, and show everyone or only people you've played with. In Double six you can also pick **Rolls each** (for example only games of 3 rolls): a game of 10 rolls scores far more than a game of 3, so this ranks players by points among games with the same setting. Only games with 2 or more players count.

## Connect Supabase (one time)

1. Create a free project at [supabase.com](https://supabase.com/dashboard/projects).
2. Open **SQL Editor**, paste all of [`supabase/setup.sql`](supabase/setup.sql), and press **Run**. It holds the files in `supabase/migrations`, in order, and also creates the `avatars` Storage bucket for profile photos. Already set up? Run only the files you haven't run yet, in order: [`0008_roll_timer.sql`](supabase/migrations/0008_roll_timer.sql) (roll timer, automatic roll, both players press Start), [`0009_snakes_and_ladders.sql`](supabase/migrations/0009_snakes_and_ladders.sql) (Snakes and ladders), [`0010_achievements.sql`](supabase/migrations/0010_achievements.sql) (player profiles, achievements and the leaderboard's results filter), [`0011_profile_details.sql`](supabase/migrations/0011_profile_details.sql) (tap a badge, trophy, record or game to open its details), [`0012_double_six_chase.sql`](supabase/migrations/0012_double_six_chase.sql) (Double six chase and super over), [`0013_rewards.sql`](supabase/migrations/0013_rewards.sql) (coins, daily reward, challenges, the locker, titles, head to head and quick rematch), [`0014_ranked_seasons.sql`](supabase/migrations/0014_ranked_seasons.sql) (quick match, ranked tiers and monthly seasons), [`0015_chat_voice.sql`](supabase/migrations/0015_chat_voice.sql) (room chat, emotes, stickers and the voice relay settings), [`0016_clubs_leagues.sql`](supabase/migrations/0016_clubs_leagues.sql) (clubs, club matches, round robin and league), [`0017_push.sql`](supabase/migrations/0017_push.sql) (push notifications and tournament start times; see [docs/push-notifications.md](docs/push-notifications.md)), [`0018_game_actions.sql`](supabase/migrations/0018_game_actions.sql) (leave or forfeit a game, the host closes the room or removes a player, away players, and old lobbies cleared every minute), [`0019_economy.sql`](supabase/migrations/0019_economy.sql) (gems, the wallet and its history, table stakes and pots, tournament entry fees, the free daily top-up, items, challenge swaps, Lucky dice, sticker packs, sound packs, and more dice, boards, frames and titles), [`0020_guests.sql`](supabase/migrations/0020_guests.sql) (play as a guest, the limits on guests, saving a guest's progress to a full account, and guests idle for 30 days cleared every night), [`0021_guest_cleanup_guard.sql`](supabase/migrations/0021_guest_cleanup_guard.sql) (extra checks so the nightly guest clean-up can never remove a saved account), [`0022_client_errors.sql`](supabase/migrations/0022_client_errors.sql) (crash reports from players' phones, kept 30 days; read them in SQL Editor with `select at, message, source, line, url, agent from public.client_errors order by at desc limit 50;`), [`0023_fair_play.sql`](supabase/migrations/0023_fair_play.sql) (the Fair dice page in Settings: how often each face came up in online games, and the quick emotes list), [`0024_room_bots.sql`](supabase/migrations/0024_room_bots.sql) (the host can add up to 3 bots to a free friendly room, and a bot plays the seat of someone who leaves; games with bots are just for fun and aren't saved to history, the leaderboard, ranked or coins), [`0025_watch_friends.sql`](supabase/migrations/0025_watch_friends.sql) (watch a friend's friendly or quick game live from the Friends page or their profile; players can turn this off in Settings; ranked games, room chat and voice stay private), [`0026_tier_rewards.sql`](supabase/migrations/0026_tier_rewards.sql) (season standings with a friends filter, past seasons with final results, and coins and gems for every tier when a season ends; the next season starts with a quarter of your points; rewards and these numbers are in the `season_rewards` and `season_config` tables), [`0027_leaderboard_friends.sql`](supabase/migrations/0027_leaderboard_friends.sql) (the Friends view on the leaderboard lists every friend, not only friends in the top 200), [`0028_carrom.sql`](supabase/migrations/0028_carrom.sql) (Carrom, in beta: friendly rooms, invites, watching and tournaments; the shooter's phone works out each shot and the server checks it and keeps the score), [`0029_stash_activities_shop.sql`](supabase/migrations/0029_stash_activities_shop.sql) (the stash, activities and milestones, the shop with deals, packs, bundles and a free gift, gem re-rolls in Double six, and no coin tables for Carrom during the beta; rewards from seasons, tournaments, level-ups and challenges now wait in the stash), [`0030_referrals_lucky_boxes.sql`](supabase/migrations/0030_referrals_lucky_boxes.sql) (invite friends with rewards for both players in three steps, invite milestones, and Lucky, Golden and Diamond boxes in the inventory and the shop), [`0031_roll_lock.sql`](supabase/migrations/0031_roll_lock.sql) (one tap, one roll: the server turns down a repeat roll or gem re-roll sent from a screen that hasn't shown the last roll yet), [`0032_public_rooms.sql`](supabase/migrations/0032_public_rooms.sql) (public rooms anyone can find and join under Open rooms, and live counts of open rooms and players searching for each game).
3. Open **Authentication > URL Configuration**. Set **Site URL** to `https://fawadeqbal.github.io/ludo-game/` and add the same address under **Redirect URLs**. Older emails with links still come back to the game this way.
4. **Sign-in emails (required).** Players sign in with a 6-digit code from an email: type the email, get the code, type it (phones offer it above the keyboard, or tap **Paste code**) and you're in. There are no passwords and no links to open. New emails make a new account and then ask for a name. Supabase must put the code in its emails, so open **Authentication > Emails** (Email Templates) and change three templates, pressing **Save** on each:
   - **Magic Link** (players who already have an account). Subject `Your Game Night code: {{ .Token }}`, body `<h2>Your Game Night code</h2><p>Enter this code to sign in:</p><p style="font-size:32px;font-weight:bold;letter-spacing:6px">{{ .Token }}</p><p>It works for one hour. If you didn't ask for it, ignore this email.</p>`
   - **Confirm signup** (a new email). Same subject and body.
   - **Change Email Address** (a guest saving their progress). Same subject and body, with `to save your progress` in place of `to sign in`.
   For emails in the game's colors and logo, paste the matching file from [`supabase/templates`](supabase/templates) as the body instead (`magic-link.html`, `confirm-signup.html`, `change-email.html`).
   Put the code in the subject too: phones show it in the notification and offer it on the keyboard. In **Authentication > Sign In / Providers > Email**, set `otpLength` in `js/config.js` to the same number as **Email OTP Length** (this project uses 6; the code box accepts any 6 to 10 digit code from autofill or paste either way) and **Email OTP Expiration** at 3600 seconds. Supabase's built-in email only sends a few emails an hour for the whole project, so add your own SMTP under **Authentication > Emails > SMTP Settings** before inviting many players.
5. To let people play as a guest: in **Authentication > Sign In / Providers**, turn on **Allow anonymous sign-ins**, and press **Save**. Leave the limit on guest sign-ins under **Authentication > Rate Limits** as it is (30 an hour from one address). Don't turn on CAPTCHA protection unless the app is updated to send a CAPTCHA token, or every sign-in will fail. Guests can play the computer, join friends' rooms, play free quick matches, chat and talk; ranked, coin tables, tournaments, clubs, friends, photos and spending gems wait until they save their progress with an email.
   A guest saves their progress from the banner on the home screen, their profile, or the prompts after a first win, at level 3, after a few games, or when they tap something locked. They type an email, enter the 6-digit code it gets, and keep their name (or choose one), or link a Google account. Everything they earned stays.
   Optional, to offer **Continue with Google**: in Google Cloud Console, create an OAuth client ID of type **Web application**, with **Authorized JavaScript origins** set to the game's address and **Authorized redirect URIs** set to `https://<your-project>.supabase.co/auth/v1/callback`. In Supabase, open **Authentication > Sign In / Providers > Google**, turn it on, paste the client ID and secret, and save. Then, on the same page, turn on **Allow manual linking**, which lets a guest link Google to the account they already have. The button only appears once Google is on.
6. Open **Project Settings > API** (or the **Connect** button). Copy the **Project URL** and the **publishable** (or anon) key into [`js/config.js`](js/config.js), then push to `main`. GitHub Pages redeploys by itself.

Until step 5 is done, the site shows an "Almost ready" page with a link to the offline version.

## Admin panel

The back office lives at [gamenight.fawadiqbal.dev/admin/](https://gamenight.fawadiqbal.dev/admin/). Staff sign in with their own Game Night account (the same e-mail code), and what each person can do comes from their role. Every page and button is checked again in the database, so hiding a button is never the only protection.

**Turn it on (one time):**

1. In Supabase **SQL Editor**, run [`supabase/migrations/0040_admin_core.sql`](supabase/migrations/0040_admin_core.sql) (staff, roles, the audit log, the dashboard and two-factor sign-in).
2. Sign in to Game Night once with the e-mail you want to use, then run this in SQL Editor with that e-mail:
   ```sql
   select private.admin_make_owner('you@example.com');
   ```
3. Open `/admin/`, enter the e-mail, and type the code from the e-mail. Add more people under **Team → Staff**; they need a Game Night account first.
4. Then run each newer `supabase/migrations/004x_admin_*.sql` file in order, once: [`0041_admin_players.sql`](supabase/migrations/0041_admin_players.sql) adds Players, then [`0042_admin_hide_bots.sql`](supabase/migrations/0042_admin_hide_bots.sql) keeps the game's bots out of the players list (tick "Show bots" to see them) and the dashboard, then [`0043_admin_owner_wallet.sql`](supabase/migrations/0043_admin_owner_wallet.sql) lets an owner adjust their own coins, gems and items. Then [`0044_admin_economy.sql`](supabase/migrations/0044_admin_economy.sql) moves the game's prices and rewards into tables and adds the Economy pages: rewards and the daily calendar, item prices, daily challenges, shop looks, store offers, lucky box odds and activities. The game reads the new prices within a few minutes, with no app update. Then [`0045_admin_competitive.sql`](supabase/migrations/0045_admin_competitive.sql) adds the Competitive pages: season standings and end-of-month rewards (including the top 3 gems and the tournament champion's prize, which were fixed in the code before), tournaments (rename, take a player out with a refund, cancel with refunds) and clubs (rename, take a member out, disband). Then [`0046_monthly_calendar.sql`](supabase/migrations/0046_monthly_calendar.sql) adds the monthly rewards calendar: one reward for each day a player opens the game that month, with rare looks, gems and boxes on days 7, 14, 21, 28 and 31, all editable under Economy > Monthly calendar. Then [`0047_admin_moderation.sql`](supabase/migrations/0047_admin_moderation.sql) adds a Report button on players' profiles and the Reports, Chat, Live rooms and Crash reports pages (resolve reports, delete chat lines, close a stuck room with the stakes refunded, see errors grouped with every occurrence). Then [`0048_app_control.sql`](supabase/migrations/0048_app_control.sql) adds the App pages: feature switches (turn tournaments, clubs, ranked, the store and more off and on), maintenance mode, announcements on the home screen, push notifications to players and App text (change any English or Urdu words without an app update).

For the website's link previews (see [site/README.md](site/README.md)), run [`0050_link_previews.sql`](supabase/migrations/0050_link_previews.sql) once. It lets a shared invite, room, tournament, club, scorecard or profile link show the player's name and game, and nothing private.

For the admin panel's Website page (visits to the website, counted without cookies), run [`0051_site_analytics.sql`](supabase/migrations/0051_site_analytics.sql) once, then set `SITE_TRACK_KEY` on the Vercel project to the key it made (`select key from private.site_key;` in SQL Editor) and redeploy.

For the Android app's download button on the website, run [`0077_site_download.sql`](supabase/migrations/0077_site_download.sql) once. The link and its on/off switch are then in the admin panel under **Website**.

For the website's Team page, run [`0086_site_team.sql`](supabase/migrations/0086_site_team.sql) once, before the website's new version goes out. Staff who can edit app content then add, edit, reorder, hide and remove people, with a photo each, under **Website team**. `tests/sql/site_team.sql` checks it on a local Postgres.

For carrom training, run [`0089_carrom_training.sql`](supabase/migrations/0089_carrom_training.sql) once. The app's players work through short carrom challenges in stages, with up to three stars for each and a coin prize for finishing a stage. The phone sends the shots that solved a challenge, and the database plays them again with the game's own physics before it gives stars or pays. A prize is paid once for each player. Staff set the three prizes under **Economy > Rewards and prices**. `tests/sql/carrom_training.sql` checks it on a local Postgres. Then run [`0090_carrom_training_stages.sql`](supabase/migrations/0090_carrom_training_stages.sql) once for the Intermediate and Advanced stages and for the queen in a challenge.

For the Daily Shot, run [`0091_daily_shot.sql`](supabase/migrations/0091_daily_shot.sql) once. The app then has one carrom challenge a day, the same for everyone, with three tries, a board, coins and an evening reminder. The shots are not in this repository, because it is public and an upcoming shot is a secret: load whole weeks of them with `select private.daily_shots_add('<first day>', '<list>'::jsonb)`, which plays every answer first and refuses a list with one that doesn't work. A day without a shot shows nothing. Staff set the coins under **Economy > Rewards and prices** and can switch the whole feature off with **Daily Shot** among the features. `tests/sql/daily_shot.sql` checks it on a local Postgres.

For Carrom by the official laws, run [`0092_carrom_official_laws.sql`](supabase/migrations/0092_carrom_official_laws.sql) once. Its first lines say what changes and which laws they come from. Apps from before it keep working. `tests/carrom_rules.mjs` holds it against `tests/carrom-laws.js`, and `tests/sql/carrom_flow.sql` plays it through the real functions.

Then run [`0093_carrom_forward_shots.sql`](supabase/migrations/0093_carrom_forward_shots.sql) once. A shot goes up the board again, away from the player, and the striker lies right on a red circle or clear of it. The laws have no rule about the way of a shot; this one is ours.

For Tic tac toe online, run [`0094_tic_tac_toe.sql`](supabase/migrations/0094_tic_tac_toe.sql) once. Two players in friends' rooms, with a bot, or in a quick match at the coin tables, in the app only. A draw gives both their entry back, and the coins for a game are paid for the first 5 games a day against the same player; its first lines say why. Older copies never see it. `tests/sql/tic_tac_toe.sql` checks it on a local Postgres.

For Rung, Call Break and Bluff online, run [`0095_card_games.sql`](supabase/migrations/0095_card_games.sql) once. Friends' rooms only, with bots or for coins, in the app only. The hands are in `private.card_hands`, which the API can't read; a player gets their own through `game_rooms.my_cards`, and every act goes through `card_act`. Its first lines say what is done against players who show each other their cards. Older copies never see these games. `tests/sql/card_games.sql` checks it on a local Postgres.

For Archery online, run [`0096_archery.sql`](supabase/migrations/0096_archery.sql) once. Friends' rooms of 2 to 4, Quick match at the coin tables and bots, in the app only. A phone sends only what its player did with the bow through `archery_shoot`; the wind, the sway, the way of the arrow and the points are worked out in the database. Older copies never see it. `tests/sql/archery.sql` checks it on a local Postgres.

For every new game in every way to play, run [`0098_new_games_everywhere.sql`](supabase/migrations/0098_new_games_everywhere.sql) once. Rung, Call Break and Bluff get Quick match, and all six new games get tournaments, weekly cups and club matches, always one player against one other. At a card table the computer plays the two other seats, so nobody brings a friend who shows them cards, and two accounts that used one phone don't meet. Its first lines say how, and what older apps can play. `tests/sql/new_games_quick.sql`, `new_games_cups.sql` and `new_games_clubs.sql` check it on a local Postgres.

For the website's theme, run [`0088_site_theme.sql`](supabase/migrations/0088_site_theme.sql) once. Staff who can edit app content then choose one of the game's boards, in light or dark, under **Website > Theme**. `tests/sql/site_theme.sql` checks it on a local Postgres.

For support tickets, run [`0087_support_tickets.sql`](supabase/migrations/0087_support_tickets.sql) once. Players write to support in the app (**Help and support**), with pictures, and the answer shows there live. Staff answer under **Support > Tickets**. Four permissions decide what a role can do: see tickets, answer them, assign them and set how much they press, and resolve or close them. The built-in Support role has all four, Moderator sees and answers, Viewer only sees, and a role you made yourself has none until you tick them under **Team > Roles**. `tests/sql/support_tickets.sql` checks it on a local Postgres.

**What's in it:** Players (search by name, friend code, e-mail or id; a profile with games, wallet history, friends, chat and staff notes; change a name, remove a photo, give or take coins, gems, items and looks, ban, mute in chat, sign out everywhere), a dashboard (games, active players, new players, who came back the next day, against the period before), Team (staff, built-in and custom roles with a permission list, disable or remove, reset two-factor, sign someone out everywhere), the audit log (every change, who made it and why), and Your account (two-factor with an authenticator app, a backup authenticator, and where you're signed in). Owners can require two-factor for every staff member under Team → Staff.

**Changing it:** the source is in [`admin-panel/`](admin-panel) (Next.js, TypeScript, Tailwind; the same design system as the Vibe admin panel). Run `npm ci` once, `npm run dev` to work on it at localhost:3001/admin/, and `npm run publish-build` to rebuild the plain files in `admin/` that GitHub Pages serves. Commit both folders. Or push a branch called `admin-build/<name>` with your changes in `admin-panel/`: GitHub checks and builds it, and adds `admin/` to the branch, ready to merge ([`admin-build.yml`](.github/workflows/admin-build.yml)).

## How it's built

- Plain HTML, CSS and JavaScript, no build step. Hosted on GitHub Pages.
- [Supabase](https://supabase.com) for email sign-in, the database and live updates (Realtime).
- `supabase/migrations/` holds the database: `game_rooms`, `room_players`, `room_events`, `game_results` (saved games), `tournaments`, `tournament_players`, `tournament_matches`, `profiles`, `friendships`, `game_invites`, row level security so players only see rooms they're in, and functions for every action (`room_create`, `room_join`, `room_start`, `dice_roll`, `room_auto_roll`, and so on).
- `js/app.js` runs sign-in, the games hub, rooms, the lobby and results for any game.
- `js/games/double-six.js` is the Double six dice game.
- `js/voice.js` is the voice chat: one WebRTC connection to each other player in voice, a level meter for the talking ring, and the relay passwords from `voice_ice()`.
- `js/cpu.js` runs games against the computer on the phone, using the same game screens.
- `js/games/carrom.js` and `css/carrom.css` are Carrom: the board is SVG, and each shot runs on a fixed-step physics model that gives the same result on every phone, so the others replay the shot from the board the server stored.
- `js/games/kat.js` and `css/kat.css` are Kat (Nine Men's Morris, also called Mill or Mühle): Three, Six, Nine and Twelve men's boards with flying, capture and draw rules to choose, practice vs a computer at three levels or a friend on the same phone, and rooms and quick match. `supabase/migrations/0055_kat.sql` has the server's copy of the rules (`kat_move`, `kat_draw`, `kat_resign`); `node tests/kat-parity.js > /tmp/kat-cases.json` then `tests/sql/kat-parity.sql` checks that both copies agree move for move.
- `js/games/snakes.js` and `css/snakes.css` are Snakes and ladders: the board, snakes, ladders and pawns are drawn as SVG and animated in the browser.

### Adding another game

1. Add `js/games/<game>.js` that registers `GAMES.<game_id>` with the same fields as `double-six.js` (title, rules editor, `mount`, `update`, `animate`).
2. Load it in `index.html`.
3. In a new migration, allow the id in `game_rooms.game`, validate its rules in `private.clean_rules`, and add its move function (like `dice_roll`).

The rooms, invite links, lobby and results screens work for every game.

## Testing

`tests/e2e_chase.py` plays a three-player Double six chase: the first player sets the target, the second passes it early and keeps rolling (not the last player), the third chases the new highest total and ties, and a super over decides it (the scorecard shows the super over row). `tests/e2e_snakes.py` plays a full Snakes and ladders game on two phones (ladders, a snake bite, six again, an overshoot, the win, the scorecard and the leaderboard) and checks the board fits a 360 px phone. `tests/e2e_carrom.py` plays a Carrom game on a phone (both seats, switching who's signed in): aiming with a real drag, pocketing, a foul, the end of the game, the scorecard, a check that replaying every stored shot gives the stored board, tournaments and practice vs computer. `tests/e2e_profile.py` filters the leaderboard by results each, opens a player's profile from it, checks their trophy cabinet and badges, sends a friend request, opens the tournaments and games behind badges, a tournament summary and a match scorecard, and opens your own achievements. `tests/e2e_timer.py` plays with a 10 second timer: the countdown, the red last 5 seconds, an automatic roll when time runs out, and the other player's phone rolling for someone who closed the app (the stand-in backend runs the clock only when a test sets `localStorage.mocktimer`). `tests/e2e_roll_lock.py` hammers the die, the Roll button and the Re-roll button after every roll (a plain roll, a chain on a 6, a ladder, a snake, the exact roll near 100, the timer's roll, a reload mid-roll, and a Double six chain, cancel, gem re-roll and hand-over) and checks each tap gives one roll, the other player's die stays live, and the server turns down repeat and wrong-player rolls. `tests/e2e_live.py` has four players on phones: two open public rooms and one searches, and the fourth sees the counts live on the home screen, on each game and on Open rooms, sees a new room appear and an invite-only one leave without a reload, and joins with one tap. `tests/e2e_invites.py` checks that invites pop up once, stay listed with a count, and clear on join or decline. `tests/e2e_watch.py` has two players and two watchers on phones: the watchers wait in the match room, see every roll, cheer, and see the result, and can't roll. `tests/e2e_friends.py` covers search, requests, online dots, invites and a profile photo on two phones. `tests/responsive.py` opens every screen at 320, 360, 375, 390, 414 and 430 px wide and reports anything wider than the screen. `tests/e2e_tournament.py` runs a five-player tournament (byes, a tie decided by a super over, a walkover, the final and the champion). `tests/mock-supabase.js` also has stand-ins for the 0013 functions (`my_progress`, `claim_daily`, `shop_buy`, `shop_equip`, `profile_cosmetics`, `head_to_head`, `room_rematch`) and 0014 (`quick_match`, `quick_waiting`, `my_ranked`, `season_board`). `tests/voice-sim.js` (run with `node tests/voice-sim.js`) plays out voice chat between several phones on a fake network: joins, leaving, phones that vanish and come back, lost and late messages, a dropped room channel, a network outage, mic trouble, a full voice room and the same player on two tabs. `tests/e2e.py` plays a full two-player game in a browser against `tests/mock-supabase.js`, a stand-in backend that follows the same rules as the SQL functions.
