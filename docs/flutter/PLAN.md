# Game Night in Flutter: the plan and tracker

We are rebuilding the Game Night app in Flutter. It keeps the **same design, pixel for pixel**, and the **same Supabase backend**, but gets a clean, layered, tested codebase that can grow.
This file is the single source of truth for that work. Every task has an id, a status and a "done when" line.
Tick a task only when its pull request is merged.

Status: `☐` not started · `◐` in progress · `☑` done · `✕` dropped (say why)

| Phase | Name | Status | Tasks done |
|---|---|---|---|
| F0 | Decisions and reference capture | ◐ | 5 / 6 |
| F1 | Foundation: repo, packages, CI | ☑ | 8 / 8 |
| F2 | Design system, pixel perfect | ☑ | 12 / 12 |
| F3 | Data layer, offline first | ☑ | 13 / 13 |
| F4 | App shell: sign-in, home, navigation | ☑ | 10 / 10 |
| F5 | First game end to end: Double six | ☑ | 13 / 13 |
| F6 | Snakes, Kat, Carrom, offline, nearby play and Bump to play | ◐ | 16 / 18 |
| F7 | Ways to play: quick match, coin tables, ranked, tournaments, clubs | ☑ | 10 / 10 |
| F8 | Social and economy | ☑ | 10 / 10 |
| F9 | Polish, performance, release | ◐ | 10 / 16 |
| F10 | A new game: Ludo | ◐ | 3 / 4 |
| F11 | Carrom training | ☑ | 3 / 3 |
| F12 | The Daily Shot | ☑ | 3 / 3 |
| F13 | Card games: Rung, Call Break, Bluff and Bazaar | ◐ | 2 / 3 |
| F14 | Archery | ☑ | 4 / 4 |

Last updated: 2027-01-02

---

## 1. What stays and what changes

**Stays:**
- **The Supabase backend** (project `game-night`), with its 65 migration files (numbered up to 0072) and about 130 RPCs the app calls. The server already decides every roll, turn, coin and result, so Flutter is a new client on the same API. New SQL still goes in `supabase/migrations/` in this repo.
- **The design:** colours, 12 board themes, fonts (Lilita One for display, Nunito for text), shapes and motion. The tokens are in [DESIGN_TOKENS.md](DESIGN_TOKENS.md).
- **The web app stays as it is, for good.** It keeps running at gamenight.fawadiqbal.dev, and the Flutter work never changes its code. Both apps live side by side on the same backend, so a web player and a Flutter player can sit at the same table.
- **The admin panel** stays in Next.js.

**Changes:**
- One 7,450-line `app.js` and 4,200 lines of CSS become small, layered packages with one owner each.
- Repeated UI (game frame, table cards, coin chips, result cards, sheets) becomes one shared widget each.
- Every layer gets tests, and CI blocks merges that break the rules in section 4.

## 1b. Two apps, one backend

The web app and the Flutter app are both permanent. These rules keep them working together:

- **The web app is frozen for this plan.** Its files (`index.html`, `js/`, `css/`, `sw.js`, `admin/`, `site/`) are not edited as part of Flutter work. Web bug fixes and features still happen, but as separate web PRs.
- **The backend changes only in ways that are safe for both apps.** An RPC is never renamed, removed, or given a different meaning. A change adds a new RPC or a new optional parameter (with a default), and the old one keeps working.
- **Every migration is tested against both apps.** CI runs the web app's Playwright tests (`tests/`) and the Flutter integration tests against the local Supabase before a migration is merged.
- **Cross-play.** Rooms, quick match, tournaments, friends and chat are shared, so a match can mix web and Flutter players. F5.9 and F7.1 each include a mixed web + Flutter test.
- **Coins, gems, progress and purchases are the same account in both apps.** They're all held on the server already.
- **Each app reports where it runs.** Flutter sends `platform: ios | android` with crash reports and analytics, so the two apps can be told apart.
- **New features after parity are built in both apps.** Each new feature gets a row in the parity table below, with a status per app.

### Feature parity

| Feature | Web | Flutter |
|---|---|---|
| Everything in the screen inventory as of 2026-12-21 | ☑ | ☐ (F4 to F8) |

## 1c. Offline first

The app opens and works without a connection, and fills in from the server when it can. The server still decides every roll, coin and result, so "offline first" means **read locally first, write safely later**. It never means letting the phone decide.

**What works with no connection**

| Area | Offline behaviour |
|---|---|
| Opening the app | Opens straight to home from the last session; no spinner waits on the network |
| Vs computer, pass the phone | Fully offline: the same `game_engines` code decides on the phone |
| Profile, level, badges, coins and gems | Last known values, marked "as of …" until the next sync |
| History, scorecards, replays | Cached games open and replay offline |
| Shop, store, locker, boards | Catalogue and owned items are cached; boards and themes apply offline |
| Friends, notifications, leaderboard | Last cached list, refreshed on reconnect |
| Settings, board, light/dark, language | Saved locally at once, synced later |
| Friends in the same place | Play each other on their own phones with no internet (section 1e) |
| Online play: rooms, quick match, ranked, tournaments, coin tables | Needs a connection. A clear offline banner shows, and the app offers Vs computer and Play nearby. A dropped match resumes from the server on reconnect (rejoin) |

**How it works**

1. **A local database (Drift on SQLite) in `packages/data`** holds a copy of everything the app reads. The UI only reads from it: repositories return `Stream`s from the local tables, never straight from the network.
2. **Sync engine.** On start, on reconnect and when the app comes to the front, each repository fetches what changed since its last sync (by `updated_at` or a version number) and writes it to the local tables. Realtime events write to the same tables. The UI updates by itself.
3. **Outbox for writes.** An action taken offline goes into an `outbox` table with a client-made `request_id` (UUID) and is sent in order when the connection is back. Only safe actions are queued: settings, board choice, equip item, mark notifications read, friend requests, chat drafts. Anything that spends or wins coins, or moves in a live game, is never queued. It needs a connection and says so.
4. **Idempotent server calls.** Queued RPCs get an optional `p_request_id` parameter (additive, so the web app is unaffected). The server ignores a request it has already applied, so a retry can never pay or charge twice.
5. **Conflict rule: the server wins.** After a sync, the server's copy replaces the local one. A queued action the server refuses is dropped, and the player sees a short note.
6. **Connectivity.** One `ConnectivityService` in `core` drives the offline banner, pauses the outbox and triggers a sync when the connection is back.
7. **Assets are in the app.** Fonts, board art, sounds and icons ship in the build, so nothing visual needs the network.
8. **Cache limits.** History is kept for the last 200 games and replays for the last 50. Older rows are trimmed on sync. Signing out wipes the local database.

## 1d. Better than the web

This is the app that goes to market, so the web look is the **starting point, not the limit**. Each piece is first matched to the web pixel by pixel, so nothing is lost by accident. Then, where the web is inconsistent or weaker than a good native game, Flutter fixes it. The web app itself is not changed.

**How a fix is made:** fix it in the shared `design_system` widget (once, for every screen), add a row to the Design changes log with the reason and before and after shots, and update its golden. A screen's diff is then measured with the logged changes left out.

**The bar every screen must pass**

| Area | Rule |
|---|---|
| Safe areas | Nothing sits under a notch, Dynamic Island, camera hole, rounded corner or gesture bar. Backgrounds still run edge to edge. Tested with real device insets, on small and large phones and tablets |
| Consistency | The same thing looks and behaves the same everywhere: one back button, one sheet, one toast, one empty, loading and error state, one result, rewards and celebration, one spacing scale. Each is written once as a base piece and reused, never copied into a screen (section 1f) |
| Instant UI | Every tap shows a response within 100 ms. Safe changes (settings, theme, equip, mark read) show at once and undo themselves if the server refuses. Rolls and moves start animating at once and settle on the server's result. Coins only change when the server confirms |
| Live updates | Balances, invites, friends, turns and scores update by themselves. No screen needs pull to refresh to be right |
| Performance | The budgets in section 5, measured on a low-end Android in every phase, not only at the end |
| Offline games | All four games are fully playable with no connection, Vs computer and pass the phone, with the same rules engine, scores, results and replays. A game closed half way can be resumed |
| Rules | Every game's rules are one tap away before and during a game, short, with pictures, in English and Urdu, and they work offline |
| Accessibility | Touch targets of at least 48 px, text scaling to 200% with nothing cut off, contrast of at least 4.5:1 for text (3:1 for large text) on every board, screen reader labels for every control and every game event, never colour alone, reduced motion respected |
| Feel | Haptics and sound on rolls, captures, wins and presses, each with its own switch |

Offline games never change coins, gems or ranked places, because the server didn't see them.

## 1e. Play nearby without internet

Friends in the same place can play each other on their own phones with no internet at all.

| Mode | Phones | How it connects | Setup for the players |
|---|---|---|---|
| **Same Wi-Fi or hotspot** (main) | iPhone and Android, mixed | One phone hosts. The others find it by mDNS (Bonjour) and connect over a socket | Join the same Wi-Fi, or one friend's hotspot |
| **Nearby, Android only** | Android to Android | Google Nearby Connections picks Bluetooth or Wi-Fi Direct itself | None, tap the friend's name |

**How it works**

1. **The host's phone is the referee.** It runs the same offline `GameEngine` as Vs computer, checks every move, rolls the dice and sends the new state to everyone. The other phones only ask and show, the same way they do with the server.
2. **One move protocol, many transports.** `domain` has one `NearbyTransport` interface (find, join, send, receive, leave). Wi-Fi and Android Nearby are two implementations in `data`, so games and screens don't know which one is used. The messages are versioned, so an older app gets a clear "please update" and never a broken game.
3. **Dropped phones come back.** A player who loses the connection rejoins with a token and gets the full state again. If the host leaves, the game is saved on the host's phone and can be resumed there.
4. **Safe on shared Wi-Fi.** The host shows a short code that joiners type in, and accepts nobody else.
5. **Friendly games only.** They never change coins, gems or ranked places, because the server didn't see them. They do appear in the local history.
6. **Permissions are asked only when a player opens Play nearby**, with one line on why: Local Network on iPhone, Nearby devices on Android (plus Location on older Android versions).
7. **Voice chat works too.** The phones talk directly over WebRTC on the same local link, with no internet and no relay (local addresses only, no STUN or TURN). The call is set up over the game's own connection instead of the server. Android Nearby does the same over its Wi-Fi Direct link; if only Bluetooth is available, the voice button is off and says why.
8. **If phones can't see each other**, which some public Wi-Fi networks cause on purpose, the screen says so and suggests a hotspot.

## 1f. Teams, results and celebrations

Three things the web app gets wrong today, and how the Flutter app does them.

| Today on the web | Why it happens | In Flutter |
|---|---|---|
| In 4-player Carrom the teams are whoever happened to sit opposite | Seats are given in the order people join, and partners are seats 1 and 3, 2 and 4. Nobody can choose | Players pick their partner in the lobby (F6.14) |
| When a team wins, the result says it's a tie | The result screens call it a tie when more than one player has first place, and both partners do. The scorecard and history do the same | One shared outcome knows about sides, so it says "Your team wins!" or names both partners (F5.11). A tie is only a tie when two **sides** are level |
| Winning a tournament final feels like any other match | It shows a title and confetti. The prize (gems, and the pot when there was an entry fee) is paid but not shown as the player's prize | A champion moment with the trophy, both finalists, and the prizes counted up (F7.9) |

**One base, used everywhere.** Every way a game can end goes through the same three pieces:

1. **`GameOutcome`** in `game_engines` decides who won, once. A side is one player or a team. It covers win, team win, tie, place (3 or more sides), a player leaving, and a walkover.
2. **`ResultScaffold`, `RewardsCard` and `CelebrationMoment`** in `design_system` show it. They take an outcome and rewards and know nothing about which game or mode it was.
3. **Each mode only fills them in:** friends' rooms, quick match, coin tables, ranked, tournaments, clubs, Vs computer, pass the phone, nearby play, watching, history and replays.

So a new game or mode gets the right words, rewards and celebration for free, and a fix is made in one place.

**In the web app too.** Fawad chose to fix these three on the live web app as well. They are the one exception to "the web stays as it is", and each goes live only when he approves it:

- ☑ **W1** A team win reads as a win on the result, Game over screen, scorecard, history and shared text.
- ☑ **W2** Champion moment after a final, with the prizes shown.
- ☑ **W3** Choose teams in the lobby of a 4-player Carrom room, with the additive RPC that F6.14 also uses.

## 1g. Bump to play

Two friends open Game Night and bring their phones together. Both phones buzz, each friend's avatar slides in from the edge of the screen, both tap **Play**, and they are at the same table.

| Way | What it does | When |
|---|---|---|
| **Bluetooth** (main) | Each phone says "a Game Night player is here". A stronger signal means closer | First version |
| **Bump** | Both phones feel a knock at the same moment, so the right two pair in a full room | First version |
| **QR code** (backup) | One phone shows it, the other scans it. Works without Bluetooth | First version |
| **Precise distance (UWB)** | Knows the distance to a few centimetres, on phones that have the chip | Later extra |
| **Wi-Fi Aware** | Might connect an iPhone and an Android phone directly, without a hotspot | Tested first (F6.18), no promise |

**How it works**

1. **Bluetooth only makes the introduction.** The game then runs over the internet when both phones are online, and over Play nearby (section 1e) when they aren't. It is one more way to fill in the same join step, not a new way to play.
2. **Both players confirm.** Signal strength is only a rough guess at distance, and it changes with the phone, the case and the hand. It decides whose avatar to show, never who to connect.
3. **What a phone gives away:** a random code that changes often. The nickname and avatar are read only once the phones are close, and nothing is sent about where the player is. There is an off switch in Settings.
4. **Not friends yet?** After the game the result offers to add each other.

**Limits from the platforms**

- **Both phones need the app open on screen.** In the background an iPhone stops sending its name and moves its Bluetooth id to a place [only iOS devices can read](https://developer.apple.com/forums/thread/775252), so an Android phone can't recognise it.
- **An iPhone can only send an id and a short name**, [28 bytes in all](https://developer.apple.com/forums/thread/775252). So the avatar and nickname are read over a short Bluetooth connection, not from the signal itself.
- **Permissions:** Bluetooth on iPhone. [Nearby devices on Android 12 and later](https://developer.android.com/develop/connectivity/bluetooth/bt-permissions), and Location on Android 11 and older. They are asked when the player first turns on Bump to play, with one line on why. The QR code needs only the camera.
- **UWB between an iPhone and an Android phone** needs [Android 16 or later](https://developer.android.com/develop/connectivity/ranging) and extra work to match Apple's protocol, so it waits.
- **Wi-Fi Aware between iOS 26 and Android isn't proven.** Developers on [Apple's forum](https://developer.apple.com/forums/thread/790195) got as far as pairing but not a working connection, so nothing depends on it until it works on real phones.

## 1h. Every match invites someone

A match is the best moment to bring in a friend: before it there is an empty seat, after it there is something to show. So every match has one easy way to invite, in the same place in every game.

| Moment | What the player sees | Task |
|---|---|---|
| **An empty seat** | A WhatsApp button in the lobby. The friend taps the link and lands in that room | F5.12 |
| **After the match** | A win card with the result, ready to share | F5.13 |
| **Every week** | A cup for the family or the club that comes back by itself | F7.10 |

**How it works**

1. **One link for everyone.** With the app installed, the link opens the room in the app. Without it, the same link opens the room in the web app, so nobody has to install anything to join the first game.
2. **The link survives sign-in.** A new player who has to sign in or pick a name first still ends up in the room. If the room is full or over, they see why, with a button to start a new one with the same friend.
3. **The card shows only what the player chose to share:** the game, the score, the names and avatars at the table, and a link to play again. It is drawn on the phone, so it also works offline.
4. **Honest wins.** The card takes its words from the shared outcome (F5.11), so a team win is a team win and a tie is a tie. A player who lost can share the match too.
5. **Never pushy.** Sharing is one button. It never blocks a rematch, never sends anything by itself and never reads the contact list.

## 2. Architecture

### Layers (dependencies point down only)

```
presentation   screens, widgets, Riverpod controllers (UI state only)
     ↓
application    use cases: JoinRoom, Roll, StartQuickMatch, BuyItem ... (one flow, one class)
     ↓
domain         pure Dart: entities (Room, Player, Wallet, Tournament), value objects,
               repository interfaces, game engines. No Flutter, no Supabase imports.
     ↑ implements
data           local database (Drift) as the source the UI reads, sync engine, outbox,
               Supabase repositories, DTOs + mappers, realtime streams
```

- **Domain** depends on nothing. **Data** implements domain interfaces. **Presentation** only talks to **application** use cases and reads domain models.
- **Money and moves are decided by the server.** The client only asks (RPC) and shows what the server says (realtime). Offline vs computer games are the one exception: they run the domain engine locally.

### Repository layout (a Dart pub workspace in a new repo, `game-night-app`)

```
apps/
  game/                     the player app (iOS, Android, and web later)
    lib/
      bootstrap/            env, DI (Riverpod overrides), error zones, crash reporting
      router/               go_router config: one route tree, deep links, guards
      features/
        auth/  home/  rooms/  lobby/  play/  results/  quick_match/  ranked/
        tournaments/  clubs/  friends/  watch/  chat/  voice/  notifications/
        profile/  history/  replay/  leaderboard/  season/  shop/  store/
        stash/  activities/  calendar/  referrals/  wallet/  settings/  offline/
          <feature>/
            application/    use cases + controllers
            presentation/   screens + feature-only widgets
packages/
  design_system/            tokens, BoardTheme, typography, components, icons, Widgetbook
  domain/                   entities, value objects, repository interfaces, failures
  game_engines/             GameEngine interface + double_six, snakes, kat, carrom (pure Dart)
  game_render/              Flame boards: snakes board, carrom table and physics view, dice
  data/                     Supabase client wrapper, repositories, DTOs, realtime, cache
  core/                     Result type, logging, analytics, l10n (en, ur), clock, utils
tools/
  widgetbook/               the design-system gallery app
  ref_shots/                scripts that capture web reference screenshots
```

### Key choices

| Concern | Choice | Why |
|---|---|---|
| State | Riverpod (code generation) | Testable, no BuildContext in logic, easy overrides in tests |
| Navigation | go_router | One route tree, deep links (`/r/<code>`, `/t/<code>`), and "back walks up to home" as one rule |
| Models | freezed + json_serializable | Immutable models, unions for game states, no hand-written JSON |
| Offline store | Drift (SQLite) | Typed queries, reactive streams for the UI, migrations, works on iOS and Android |
| Connectivity | connectivity_plus + a real ping to Supabase | The radio being on doesn't mean the internet works |
| Backend | supabase (pure Dart) | Auth (email code, guests), RPC, realtime, storage |
| Boards | Flame for Snakes and Carrom; plain widgets for Double six and Kat | Smooth 60 fps animation and physics only where it's needed |
| Errors | One `Failure` sealed class + `Result<T>` | No raw exceptions crossing layers |
| Fonts | Bundled Lilita One + Nunito (500, 700, 800, 900) | Same look offline, no network font flash |
| Localization | Flutter gen-l10n, ARB files, English + Urdu (RTL) | Matches today's `i18n.js` |
| Voice | Same as web: WebRTC (`flutter_webrtc`) with the current Supabase signalling and TURN relay | Cross-play voice works between web and app with no new server (F0.4) |
| Push | Firebase Cloud Messaging + APNs | Store builds need native push |
| Crash reports | Firebase Crashlytics, plus the `log_client_error` RPC for the shared admin view | Free, native crash symbolication, and Firebase is already needed for push (F0.5) |

## 3. Pixel-perfect method

1. **Reference shots.** Every screen and state of the web app, in 6 variants (390×844 light and dark, 375×667, 412×915, Royal and Arcade boards), captured by `game-night-app/tools/ref_shots/capture.py` against the mock backend with a fixed clock. Shots are stored in `game-night-app/test/reference/`, listed in its `INDEX.md`. Re-capture whenever the web look changes.
2. **Tokens first.** Every colour, radius, size and shadow comes from [DESIGN_TOKENS.md](DESIGN_TOKENS.md) and is never typed inside a widget.
3. **Component by component.** Each shared widget is built in Widgetbook and locked with golden tests across the 12 boards × 2 modes.
4. **Screen diff.** Each Flutter screen's golden is compared with its web reference shot (pixel diff, ≤ 1% difference allowed outside logged design changes, and reviewed by eye). A screen is "done" only when it passes.
5. **Better, not different.** Match the web first, then fix what is inconsistent or weak there (section 1d). Every layout or look change needs an entry in the "Design changes" log at the end of this file.

## 4. Code rules (CI enforces what it can)

- No colour, size or text style literals outside `design_system` (a custom lint rule).
- No `supabase` import outside `packages/data` (an import lint rule).
- No business logic in widgets. A widget reads a controller and calls a use case.
- A file is at most 400 lines. A widget `build` is at most 80 lines, so split it into parts.
- One way to do each thing: one router, one state tool, one error type, one way to call an RPC.
- A new game = one new engine folder in `game_engines` + one renderer + one registry entry. Nothing else changes.
- Every PR runs `dart format`, `flutter analyze` (very_good_analysis or similar strict set), unit + widget + golden tests, and a debug build for iOS and Android.
- Tests per layer: engines 100% rule coverage, use cases with fake repositories, repositories against a local Supabase, goldens for components and screens, and a few integration tests for the main flows.
- Commits and PRs are small: one task id per PR, and the PR title starts with the id (for example `F2.3: Button component`).

## 5. Performance budgets

| Measure | Budget |
|---|---|
| Cold start to home (mid-range Android) | < 2.0 s, online or offline (home renders from the local database) |
| Frame time while a board animates | < 16 ms (60 fps), no jank on a 4 GB RAM Android phone |
| Roll tap to die animation start | < 50 ms (optimistic animation, server result settles it) |
| App size (Android, per ABI) | < 30 MB |
| Realtime: one channel per room, unsubscribed on leave | Verified by test |
| Rebuilds | Only widgets that read changed state (`select`), checked with DevTools in F9 |

---

## Tracker

### F0. Decisions and reference capture
- ☑ **F0.1** Review the current web app and backend. Done when: this plan exists. (2026-12-21)
- ☑ **F0.2** Create the `game-night-app` repo (private), with this plan linked from its README. Done when: the repo exists and CI is green on an empty app. (2026-12-21, [game-night-app](https://github.com/fawadeqbal/game-night-app), CI green)
- ☑ **F0.3** Capture reference shots for every screen (section 3). Done when: the shot set is committed and indexed by screen name. (2026-12-21: 168 states × 6 variants = 1,008 shots from web `77b6a2a`, [index](https://github.com/fawadeqbal/game-night-app/blob/main/test/reference/INDEX.md), re-run with `tools/ref_shots/capture.py`)
- ☐ **F0.3b** Fill the capture gaps listed in `tools/ref_shots/README.md`: tournament bracket and match screens, clubs with members, season standings, calendar, Carrom and Kat results.
- ☑ **F0.4** Voice decision: current relay or LiveKit. Done when: written below with the reason. (2026-12-21: same as web, WebRTC plus the current relay)
- ☑ **F0.5** Crash and analytics decision: Sentry or Firebase. Done when: written below. (2026-12-21: Firebase Crashlytics)
- ✕ **F0.6** Fix the web crash reporter version (`js/crash.js` still sends `gn-v21`). Dropped from this plan: the web app stays as it is. Flutter reports carry their own `platform` and version instead.

### F1. Foundation
- ☑ **F1.1** Pub workspace with `apps/game` and the 6 packages, plus the dependency rules. (2026-12-21: rules enforced by `tool/check_rules.dart` in CI, [PR 2](https://github.com/fawadeqbal/game-night-app/pull/2))
- ☑ **F1.2** Lint set + custom lints (no colour literals, no supabase import outside data). (2026-12-21: strict lints plus `check_rules`, with a fixture test per rule, [PR 2](https://github.com/fawadeqbal/game-night-app/pull/2))
- ☑ **F1.3** CI: format, analyze, test, goldens, iOS + Android debug builds. (2026-12-21: Android on every PR, iOS on main, [PR 3](https://github.com/fawadeqbal/game-night-app/pull/3))
- ☑ **F1.4** Flavors: dev (local Supabase) and prod (game-night), with keys from `--dart-define`, never committed. (2026-12-21: `env/*.json` via `--dart-define-from-file`, [PR 3](https://github.com/fawadeqbal/game-night-app/pull/3))
- ☑ **F1.5** Bootstrap: error zones, logging, crash reporting hook. (2026-12-21: Crashlytics when Firebase keys are set, [PR 4](https://github.com/fawadeqbal/game-night-app/pull/4))
- ☑ **F1.6** `core`: `Result`, `Failure`, clock, l10n setup (en + ur, RTL check). (2026-12-21: l10n lives in the app since core is pure Dart, [PR 5](https://github.com/fawadeqbal/game-night-app/pull/5))
- ☑ **F1.7** Local Supabase from `supabase/migrations` for tests (a script that applies all migration files in order). (2026-12-21: `tool/local_supabase.sh`, CI `backend` job, [PR 7](https://github.com/fawadeqbal/game-night-app/pull/7))
- ☑ **F1.8** Widgetbook app running with one sample component. (2026-12-21: `apps/widgetbook`, radii tokens, [PR 8](https://github.com/fawadeqbal/game-night-app/pull/8))

### F2. Design system (pixel perfect)
- ☑ **F2.1** Colour tokens: `GameColors` ThemeExtension, with every semantic token from DESIGN_TOKENS.md worked out from the board + mode (port the `color-mix` maths in oklab). (2026-12-22, [PR 9](https://github.com/fawadeqbal/game-night-app/pull/9))
- ☑ **F2.2** `BoardTheme` for all 12 boards (felt, felt2, rim, tint, accent, dark variants, snakes palette), plus the special backgrounds (galaxy stars, arcade grid). (2026-12-22, [PR 10](https://github.com/fawadeqbal/game-night-app/pull/10))
- ☑ **F2.3** Typography: Lilita One display + Nunito body, sizes from the token table. (2026-12-22, [PR 11](https://github.com/fawadeqbal/game-night-app/pull/11))
- ☑ **F2.4** Spacing, radius, shadow and motion tokens (including reduced motion). (2026-12-22, [PR 12](https://github.com/fawadeqbal/game-night-app/pull/12))
- ☑ **F2.5** Buttons: big game buttons (quick, ranked, cpu), primary, ghost, icon, with the 3D press shadow. (2026-12-22, [PR 13](https://github.com/fawadeqbal/game-night-app/pull/13))
- ☑ **F2.6** Chips and counters: coin, gem, level, XP bar, badge dot, avatar with frame. (2026-12-22, [PR 14](https://github.com/fawadeqbal/game-night-app/pull/14))
- ☑ **F2.7** Surfaces: card, sheet, dialog, toast, top bar, dock, menu grid tiles. (2026-12-22, [PR 15](https://github.com/fawadeqbal/game-night-app/pull/15))
- ☑ **F2.8** Game pieces: GameFrame, BoardShell, PlayerSeat, Die (with roll animation), TableCard, SwipePager. (2026-12-22, [PR 16](https://github.com/fawadeqbal/game-night-app/pull/16))
- ☑ **F2.9** Results pieces: ResultHero (victory, defeat), rewards card, result row. (2026-12-22, [PR 17](https://github.com/fawadeqbal/game-night-app/pull/17))
- ☑ **F2.10** Goldens: every component × 12 boards × light/dark. Done when: all pass in CI. (2026-12-22, [PR 18](https://github.com/fawadeqbal/game-night-app/pull/18))
- ☑ **F2.11** Better than the web, shared pieces: safe areas in the game frame, top bar, sheets and toasts; 48 px touch targets; 200% text without clipping; contrast on all 12 boards; one empty, loading and error state. Done when: tests check insets, target sizes, text scale and contrast for every component in the Widgetbook, and each look change is in the Design changes log. (2026-12-22, [PR 19](https://github.com/fawadeqbal/game-night-app/pull/19))
- ☑ **F2.12** Shared end-of-game pieces: `ResultScaffold`, `CelebrationMoment` (trophy, team and level-up versions) and rewards that count up, built on the F2.9 results pieces. Done when: goldens cover win, team win, tie, place, loss and champion on all 12 boards, and reduced motion shows the same facts without movement.

### F3. Data layer
- ☑ **F3.1** Supabase client wrapper + a typed RPC helper (`rpc<T>(name, params, decode)`) with mapped failures.
- ☑ **F3.2** Auth repository: email code, guest, guest upgrade, sign-out, session restore.
- ☑ **F3.3** Rooms repository: create, join, leave, start, rules, stake, bots, rematch, events stream.
- ☑ **F3.4** Realtime: one `RoomChannel` per room (state, rolls, chat, presence, emotes), with reconnect and resync from `room_events`.
- ☑ **F3.5** Profile, progress, wallet, history repositories.
- ☑ **F3.6** Economy repositories: shop, store, stash, activities, calendar, boxes, referrals.
- ☑ **F3.7** Social repositories: friends, invites, notifications, watch, clubs, tournaments, seasons, leaderboard.
- ☑ **F3.8** Contract tests: every RPC the app uses is called against the local Supabase in CI.
- ☑ **F3.9** Local database (Drift): tables for profile, wallet, history, replays, catalogue, owned items, friends, notifications, settings, plus the `outbox` and `sync_state` tables.
- ☑ **F3.10** Sync engine: delta sync per repository on start, reconnect and resume; realtime writes into the same tables; cache limits; wipe on sign-out.
- ☑ **F3.11** Outbox: queue safe actions with a `request_id`, send them in order on reconnect, drop and report refused ones. Never queue coin or game moves.
- ☑ **F3.12** Backend (additive): one `act_once` RPC that carries a request id, so a retry of a queued action is applied only once. A new migration file, tested against both apps.
- ☑ **F3.13** Offline tests: airplane-mode integration tests (open the app, browse, play Vs computer, change settings, reconnect, see the outbox flush). The screens of it came with F4.9 and F6.8.

### F4. App shell
- ☑ **F4.1** Router: full route tree (see the screen inventory), guards (signed in, guest limits), deep links.
- ☑ **F4.2** Back behaviour: back walks up the tree to home, and a path never holds a screen twice.
- ☑ **F4.3** Sign-in: email, code, wrong code, name, guest welcome.
- ☑ **F4.4** Home: top row, play buttons, live strip, invite banner, dock, rejoin banner.
- ☑ **F4.5** Menu sheet with groups, counts and red dots.
- ☑ **F4.6** Settings: board, light/dark, language, sound, notifications, fair play. Notifications come with F8.4 and the graphics choice with F9.2.
- ☑ **F4.7** Keep the screen awake in game and lobby, and handle app lifecycle (resume → resync).
- ☑ **F4.9** Offline banner and states: every screen shows cached data with an "as of" note, online-only buttons explain why they're off, and Vs computer is offered.
- ☑ **F4.8** Screen diffs pass for every F4 screen.
- ☑ **F4.10** Instant updates: one shared way to show a safe change at once and undo it if refused, used by every feature. Done when: tests cover success, refusal and offline.

### F5. Double six end to end
- ☑ **F5.1** `GameEngine` interface (state, legal actions, apply, outcome) + the registry. It answers `allows(move)` instead of listing every legal action, because Carrom has no end of them.
- ☑ **F5.2** Double six engine, tested against `tests/double_six_chase.mjs` cases.
- ☑ **F5.3** New room flow: choose game, short New room, rules sheet, table cards.
- ☑ **F5.4** Lobby: players, invite link and code, ready, add bot, chat strip.
- ☑ **F5.5** Play screen: roll lock, timer, double-six chase, cancel stamp, auto roll.
- ☑ **F5.6** Chat strip, emotes, stickers.
- ☑ **F5.7** Results: hero, rewards, rematch (only when everyone says yes), room closes after 15 min.
- ☑ **F5.8** Vs computer and offline (pass the phone) using the same engine.
- ☑ **F5.9** Screen diffs + an integration test of a full 2-player match on the local Supabase.
- ☑ **F5.10** Rules screen shared by all games: opens from the lobby and mid-game, pictures, English and Urdu, works offline. Double six's rules are the first.
- ☑ **F5.11** `GameOutcome`: one place that decides win, team win, tie, place, left and walkover, used by every result, scorecard, history row, replay and shared text. Done when: tests cover each outcome for every game with 2, 3 and 4 players, and a doubles win never reads as a tie.
- ☑ **F5.12** Invite straight into the room (section 1h): WhatsApp, share and copy buttons in the lobby and on an empty seat, one shared `InviteLink`, and the link kept through sign-in and the name step. Done when: tests cover a tap with the app closed, open and signed out, and a full, finished or unknown room, and a link sent from Flutter opens in the web app and the other way round.
- ☑ **F5.13** Win card: one shared picture of the result for every game, on the player's board, in English and Urdu, shared from the result and from history. Built from F5.11, with the play again link. Done when: goldens cover win, team win, tie, place and loss, and it works in airplane mode.

### F6. Other games, offline and nearby play
- ☑ **F6.1** Snakes engine (Easy, Medium, Hard boards, exact roll, places for 3+ players).
- ☑ **F6.2** Snakes board in Flame (ladder climb, snake bite, YOU marker, tap the die). Drawn in plain Flutter, not Flame: the board only moves for a second at a time.
- ☑ **F6.3** Kat engine + board (parity with `tests/kat-parity.js`).
- ☑ **F6.4** Carrom rules engine (singles, doubles) ported from `carrom-rules.js`.
- ☑ **F6.5** Carrom table in Flame: physics, 8-Ball-Pool aim (drag, power bar, fine-aim wheel), others' aim on their side. Drawn in plain Flutter, not Flame: the engine gives every frame, and one painter draws it.
- ☑ **F6.6** Replays on the game's own board (slow, medium, fast) and clip mode.
- ☐ **F6.7** Screen diffs + perf check on a low-end Android for Snakes and Carrom.
- ☑ **F6.8** All four games offline: Vs computer and pass the phone, resume a half-played game, results, replays and rules. Done when: airplane-mode tests play each game to its end. Leaving asks to save or end the game ([PR 95](https://github.com/fawadeqbal/game-night-app/pull/95)).
- ☑ **F6.9** Nearby play, the shared part: `NearbyTransport` interface, versioned move protocol, host as referee on the offline engine, rejoin and resume. Done when: a test plays every game to its end between fake phones, with drops and reconnects. The package is `gn_nearby`.
- ☑ **F6.10** Same Wi-Fi or hotspot: host, find by mDNS, join by code, sockets, Local Network permission. Done when: an iPhone and an Android phone finish a game in airplane mode with one phone's hotspot on. (2026-12-22, [PR 65](https://github.com/fawadeqbal/game-night-app/pull/65), [PR 71](https://github.com/fawadeqbal/game-night-app/pull/71). It worked between two real phones over a hotspot. Still to try: an iPhone with an Android phone, both without mobile data)
- ☑ **F6.11** Android Nearby Connections as a second transport. Done when: two Android phones finish a game with no Wi-Fi or mobile data and no setup. (2026-12-22, [PR 66](https://github.com/fawadeqbal/game-night-app/pull/66). Still to try: two real phones without any network)
- ☑ **F6.12** Play nearby screens: host or join, code, lobby, permission reasons, help when phones can't see each other. (2026-12-22, [PR 68](https://github.com/fawadeqbal/game-night-app/pull/68))
- ☑ **F6.13** Voice in nearby play: WebRTC directly between the phones, call setup over the game's connection, mute and speaker buttons, microphone permission asked on first use. The voice code is shared with F8.3, and only the call setup differs. Done when: an iPhone and an Android phone talk during a hotspot game in airplane mode. (2026-12-22, [PR 98](https://github.com/fawadeqbal/game-night-app/pull/98). In 1.3.0. Still to try on two real phones)
- ☑ **F6.14** Team up in 4-player games: the lobby shows two teams, players tap to pick a partner or a side, the host can shuffle or move people, and an invite can say "be my partner". Partners stay together on a rematch. Works online, offline and nearby. Needs one additive RPC to choose a team. Until it is on the live database, teams follow the seats as today. Done when: four phones pick teams and play a doubles game to a team win. (2026-12-22, [PR 69](https://github.com/fawadeqbal/game-night-app/pull/69))
- ☑ **F6.15** Bump to play, finding each other: a `ProximityFinder` interface in `domain`, Bluetooth in `data` (advertise, scan, read the player card over a short connection), a code that changes often, signal strength smoothed into near and far, and permissions. Done when: an iPhone and an Android phone, both with the app open, show each other within 3 seconds of being held together. (2026-12-22, [PR 106](https://github.com/fawadeqbal/game-night-app/pull/106). Still to do: try it on real phones and tune the distance)
- ☑ **F6.16** Bump to play, the moment: the knock from the motion sensor matched on both phones, buzz and sound, the avatars sliding in, Play and Not now, choosing a game, then the online room or the nearby one. Works with reduced motion and a screen reader, and has an off switch. Done when: two pairs bumping in the same room each get the right partner. (2026-12-22, [PR 107](https://github.com/fawadeqbal/game-night-app/pull/107). Still to do: try it on real phones and tune the knock)
- ☑ **F6.17** QR code as the backup: show and scan, for a room, a nearby game or a friend. Done when: it works with Bluetooth off, and in airplane mode over a hotspot. (2026-12-22, showing: [PR 103](https://github.com/fawadeqbal/game-night-app/pull/103), scanning: [PR 108](https://github.com/fawadeqbal/game-night-app/pull/108). Still to do: scan with real cameras)
- ☐ **F6.18** Try Wi-Fi Aware between an iPhone on iOS 26 and Android phones, and write down which ones work. If enough do, it becomes a third `NearbyTransport`. Needs real phones.

### F7. Ways to play
- ☑ **F7.1** Quick match: one step at a time, coin tables, searching screen, always meet. (2026-12-22, [PR 73](https://github.com/fawadeqbal/game-night-app/pull/73))
- ☑ **F7.2** Coin tables: 12 named tables, pot on the board, payout moment. (2026-12-22, [PR 75](https://github.com/fawadeqbal/game-night-app/pull/75))
- ☑ **F7.3** Ranked: tiers, season page. (2026-12-22, [PR 76](https://github.com/fawadeqbal/game-night-app/pull/76))
- ☑ **F7.4** Open rooms and live counts. (2026-12-22, [PR 77](https://github.com/fawadeqbal/game-night-app/pull/77))
- ☑ **F7.5** Tournaments: list tabs, create, sign-up lobby, bracket, match ready, super over, champion. (2026-12-22, [PR 78](https://github.com/fawadeqbal/game-night-app/pull/78), [PR 79](https://github.com/fawadeqbal/game-night-app/pull/79), [PR 80](https://github.com/fawadeqbal/game-night-app/pull/80))
- ☑ **F7.6** Public and invite-only tournaments, entry fees. (2026-12-22, [PR 78](https://github.com/fawadeqbal/game-night-app/pull/78), [PR 79](https://github.com/fawadeqbal/game-night-app/pull/79). Came with F7.5)
- ☑ **F7.7** Clubs: create, join, board, challenge. (2026-12-22, [PR 82](https://github.com/fawadeqbal/game-night-app/pull/82))
- ☑ **F7.8** Screen diffs for F7. (2026-12-22. Compared with the web app side by side by eye, and by an automatic picture comparison for clubs, tournaments, season, ranked, friends and chat)
- ☑ **F7.9** Champion moment: winning a final shows the trophy, the final's score, the runner-up and every prize (gems, share of the pot, title, badge) counting up, then share. The runner-up gets their own screen with their prize, and everyone in the tournament sees who won. Built only from F2.12 and F5.11. Done when: it shows once on each phone, also for a player who opens the app after the final ended. (2026-12-22, [PR 81](https://github.com/fawadeqbal/game-night-app/pull/81))
- ☑ **F7.10** Weekly cups for family and clubs (section 1h): pick the game, the day and the time once, and each week opens a new cup, invites the same people, reminds them before it starts and keeps a list of past champions. Needs an additive backend change. Done when: two weeks run by themselves on the local Supabase, a missed week does no harm, and the organiser can pause or stop it. (2026-12-22, [PR 94](https://github.com/fawadeqbal/game-night-app/pull/94). Migration 0079 is live since 2026-12-22)

### F8. Social and economy
- ☑ **F8.1** Friends: list, search, requests, suggestions, code. (2026-12-22, [PR 83](https://github.com/fawadeqbal/game-night-app/pull/83))
- ☑ **F8.2** Watch friends live, cheers, who's watching. (2026-12-22, [PR 84](https://github.com/fawadeqbal/game-night-app/pull/84))
- ☑ **F8.3** Voice in rooms. (2026-12-22, [PR 97](https://github.com/fawadeqbal/game-night-app/pull/97). In 1.3.0. Still to try on real phones)
- ☑ **F8.4** Notification center + native push. (2026-12-22, [PR 85](https://github.com/fawadeqbal/game-night-app/pull/85). The inbox and the cards. The bell on Home and push on Android through Firebase: [PR 121](https://github.com/fawadeqbal/game-night-app/pull/121) and [ludo-game PR 154](https://github.com/fawadeqbal/ludo-game/pull/154), in 1.6.0. Firebase installation ids on the web, and the browser's own push removed: [PR 127](https://github.com/fawadeqbal/game-night-app/pull/127) and [ludo-game PR 161](https://github.com/fawadeqbal/ludo-game/pull/161), in 1.7.1. Android uses Firebase tokens from 1.7.2: [PR 128](https://github.com/fawadeqbal/game-night-app/pull/128). Versions 1.6.0 to 1.7.1 could not turn notifications on, because they were built with a hidden API key. Works on a real phone since 1.7.2. Every notification is titled Game Night, with a clear logo from 1.7.3: [PR 129](https://github.com/fawadeqbal/game-night-app/pull/129) and [ludo-game PR 164](https://github.com/fawadeqbal/ludo-game/pull/164). Still to do: iPhones when Apple's key is there)
- ☑ **F8.5** Profile, player profile, badges, achievements, history, scorecard. (2026-12-22, [PR 86](https://github.com/fawadeqbal/game-night-app/pull/86), [PR 87](https://github.com/fawadeqbal/game-night-app/pull/87))
- ☑ **F8.6** Leaderboard with filters. (2026-12-22, [PR 88](https://github.com/fawadeqbal/game-night-app/pull/88))
- ☑ **F8.7** Shop, store, stash, inventory (locker), boards preview. (2026-12-22, [PR 89](https://github.com/fawadeqbal/game-night-app/pull/89), [PR 90](https://github.com/fawadeqbal/game-night-app/pull/90))
- ☑ **F8.8** Activities (daily, weekly, milestones), monthly calendar, lucky boxes, referrals. (2026-12-22, [PR 91](https://github.com/fawadeqbal/game-night-app/pull/91))
- ☑ **F8.10** Mute, report and block a player, and a way for the admin to see reports. Both stores ask for it in games with chat. Needs a new RPC. (2026-12-22, [PR 92](https://github.com/fawadeqbal/game-night-app/pull/92). Muting and reporting work. Blocking works since migration 0078 went live on 2026-12-22)
- ☑ **F8.9** Screen diffs for F8. (2026-12-22. Compared with the web app side by side by eye, and by an automatic picture comparison for rooms and open rooms)

### F9. Polish and release
- ☑ **F9.1** Sound and haptics. (2026-12-22, [PR 100](https://github.com/fawadeqbal/game-night-app/pull/100). In 1.3.0. Still to do: someone listens to them)
- ☑ **F9.2** Performance pass against the budgets in section 5. (2026-12-22, [PR 93](https://github.com/fawadeqbal/game-night-app/pull/93) for drawing and the Graphics setting, [PR 96](https://github.com/fawadeqbal/game-night-app/pull/96) for quick taps, screens and answers. Still to measure on real phones, F6.7) [PR 99](https://github.com/fawadeqbal/game-night-app/pull/99) made the locker, the inventory and trying looks light to draw, and a test keeps every screen under a limit.
- ☑ **F9.3** Accessibility audit of whole flows with TalkBack and VoiceOver (each piece is already checked in F2.11 and per screen). (2026-12-22, [PR 102](https://github.com/fawadeqbal/game-night-app/pull/102): every screen is tested for labels, large letters and touch areas. Still to do: a walk with TalkBack and VoiceOver on real phones)
- ☑ **F9.4** Urdu pass (RTL layouts). (2026-12-22, [PR 101](https://github.com/fawadeqbal/game-night-app/pull/101). Still to do: a first-language reader checks the Urdu)
- ☑ **F9.5** App icons and splash from `logo/final`. (2026-12-22, made by `tools/app_icons`, out since 1.0.0)
- ☐ **F9.6** Store listings, privacy labels, delete-account flow (links to the website page). (Deleting the account in the app, privacy, terms and the listing text: [PR 104](https://github.com/fawadeqbal/game-night-app/pull/104). Migration 0080 is live. APK of 37 MB instead of 115: [PR 110](https://github.com/fawadeqbal/game-night-app/pull/110). Left: the store accounts and pictures)
- ☐ **F9.7** Internal testing: TestFlight + Play internal track. (The release workflow can make an iPhone file for Sideloadly, behind its `iphone` switch: [PR 113](https://github.com/fawadeqbal/game-night-app/pull/113), [PR 116](https://github.com/fawadeqbal/game-night-app/pull/116). A new install starts signed out: [PR 114](https://github.com/fawadeqbal/game-night-app/pull/114). The iPhone release is on hold: Fawad, 2026-12-22. Left: the first iPhone file on a real phone, and the store accounts)
- ☐ **F9.8** Parity checklist against the web app signed off. (Every server call, table, screen and text of the web app was compared with the app on 2026-12-22. Found and fixed: active guests were not marked as seen, [PR 111](https://github.com/fawadeqbal/game-night-app/pull/111), and earlier games of a room, [PR 112](https://github.com/fawadeqbal/game-night-app/pull/112). Small fixes: [PR 105](https://github.com/fawadeqbal/game-night-app/pull/105), photos that stay on the phone: [PR 109](https://github.com/fawadeqbal/game-night-app/pull/109). Left out on purpose: "Looks owned" on other profiles, and Google sign-in, which nobody uses. Left: Fawad signs it off)
- ☐ **F9.9** Public release in the App Store and Play Store. The web app stays live next to it.
- ☐ **F9.10** Premium looks: Royal Onyx, Mughal Garden and Truck Art, each with dice, a board (dice table, carrom board and striker, snakes tiles) and an avatar frame. Drawn once as pictures by `tools/art/premium_looks`, about 1 MB. Only in the app: the web shows the classic look instead. Prices are 2 million coins for dice, 5 million for a board and 1 million for a frame, and they never come in a daily deal or a lucky box. Migration 0082 adds them switched off. Done when: the migration is live, a release with them is out, and Fawad has put them on sale in the admin panel.
- ☑ **F9.11** Devices in the admin panel. (2026-12-22. The app says which phone it runs on once per start: [PR 117](https://github.com/fawadeqbal/game-night-app/pull/117). Table, panel pages: [ludo-game PR 149](https://github.com/fawadeqbal/ludo-game/pull/149), migration 0081 is live. Privacy page is live)
- ☐ **F9.12** Home screen widgets. (Android: done on 2026-12-22, [PR 119](https://github.com/fawadeqbal/game-night-app/pull/119), in 1.5.0. Left: the iPhone widgets, in their own PR, and a try on real phones)
- ☑ **F9.13** Every timer runs out smoothly, from one element (`Countdown`, `RunDown`, `CountdownRing`). (2026-12-22, [PR 115](https://github.com/fawadeqbal/game-night-app/pull/115))
- ☑ **F9.14** The app in a browser, as a test on its own address, https://game-night-web-test.vercel.app, with notifications. The web app stays as it is. (2026-12-23, [PR 121](https://github.com/fawadeqbal/game-night-app/pull/121). Vercel builds it from `main`. Still to do: a try on an iPhone. Before players get the address: the privacy page tells what a browser keeps)
- ☑ **F9.15** The search time stays in sight on small phones: it is on the empty chair. (2026-12-23, [PR 122](https://github.com/fawadeqbal/game-night-app/pull/122), in 1.5.1)
- ☑ **F9.16** One page follows another smoothly, on every platform (`PageMotion`, `SteadyPage`). (2026-12-23, [PR 123](https://github.com/fawadeqbal/game-night-app/pull/123), in 1.5.1. Still to do: a look on real phones)
- ☑ **F9.17** The app stays clear of Android's navigation buttons, on every page, sheet and message, from one element around the whole app (`NavButtonGuard`). (2026-12-23, [PR 124](https://github.com/fawadeqbal/game-night-app/pull/124), in 1.6.1. Still to do: a look on real phones)
- ☑ **F9.18** Smoother: only what moves is drawn (`MovingPaint`), and long pages open in parts (`LongColumn.page`). (2026-12-23, [PR 131](https://github.com/fawadeqbal/game-night-app/pull/131), in 1.7.4. Still to do: a look on real phones, opening Play and the menu, and the faster engine for Safari, which `?engine=wasm` tries)
- ☑ **F9.19** Faster answers from the server: the slow reads do their work once (`0084_faster_reads.sql`, which only adds and gives the same answers), and the questions the app asks when it opens share one trip (`read_many`, `SharedTrip`). The website's functions run in Singapore, next to the database. (2026-12-23, [ludo-game PR 166](https://github.com/fawadeqbal/ludo-game/pull/166) and [PR 134](https://github.com/fawadeqbal/game-night-app/pull/134). 0084 is on the live database, where every player's answers stayed the same)
- ☑ **F9.20** The web opens pages without redrawing headers (`PageArrival`), what the browser keeps shows in the first picture (`Kept.atHand`), and it loads 2 MB less late. (2026-12-23, [PR 135](https://github.com/fawadeqbal/game-night-app/pull/135), titled F9.19 there, in 1.7.5. Still to do: a look on a real iPhone, and opening Play and Profile faster there)
- ☑ **F9.21** The web downloads its pictures and sounds (3 MB) before the game starts, with a bar on the first visit. After an update it downloads only what changed, a file that fails is tried again, and an open page moves to the new build when somebody comes back to it. (2026-12-24, [PR 137](https://github.com/fawadeqbal/game-night-app/pull/137). Still to do: a look on a real iPhone)

### F10. A new game: Ludo
Only in the app. The web app stays as it is.

- ☑ **F10.1** Ludo against the computer and on one phone: solo for 2 to 4 or teams of two, a full game with 4 pieces or a quick one with 2, easy, medium and hard computer players, and the board and pieces as pictures in all four looks (the die is the one the player chose in Looks) (`tools/art/ludo`). `GameKind.isOnline` keeps it out of everything that needs the server. (2026-12-23, [PR 125](https://github.com/fawadeqbal/game-night-app/pull/125), in 1.7.0. Still to do: a try on real phones)
- ☑ **F10.2** Ludo on nearby phones, without internet, with bots for free seats. Comes with F13.2.
- ☑ **F10.3** Ludo online: friends' rooms, solo and teams, with invites, voice, bots, a turn timer, coin tables, rematch, history and replays, and Quick match for 2. The server rolls and checks (`0083_ludo.sql`, which only adds; the web app and older apps are not shown Ludo, because only a new app sends `p_games`). On the live database since 23 December 2026, and in the app from version 1.7.5. Not in it: ranked, tournaments and clubs.
- ☐ **F10.4** The web app says that a Ludo room is played in the app. Changes the web app, so ask Fawad first.

### F11. Carrom training

Short challenges that teach one shot each, in three stages of ten: Beginner, Intermediate and Advanced. One to three stars for fewer shots, 20 of a stage's 30 stars open the next one, and finishing a stage pays coins once. Everything works without internet; stars and prizes are saved when the phone is back online. The phone sends the shots, and the server plays them again before it counts them (`0089_carrom_training.sql`).

- ☑ **F11.1** The training page, how a challenge plays, stars, "Show me", the stage prize with its admin setting, and the ten Beginner challenges.
- ☑ **F11.2** Intermediate (0090): thin cuts, cushion shots, two with one shot and keeping the striker out of the pockets, with a shorter aim line. Opens with 20 stars in Beginner.
- ☑ **F11.3** Advanced (0090): the queen and her cover, breaking clusters and clearing the board in few shots, with almost no aim line. Opens with 20 stars in Intermediate.

### F12. The Daily Shot

One carrom challenge a day, the same for everyone, at the top of Home: easy on Monday, hardest on Sunday. Three tries, and the best one counts. A board for friends and one for everyone, 20 coins for solving it and 50 more for each seven days in a row, a message for WhatsApp, and one reminder a day that can be switched off. The phone sends every try and the server plays it again (`0091_daily_shot.sql`). The shots and their answers are in no repository, because both are public: `private.daily_shots_add` loads them, and the answer of a day is only given out once it is over.

- ☑ **F12.1** The server: the days, tries, board, pay, the reminder, and the two rewards and the switch in the admin panel.
- ☑ **F12.2** The app: the card on Home, the page, how a try plays, yesterday's answer, sharing, and playing as a guest from the link.
- ☑ **F12.3** Live: 0091 is on the live database since 28 December 2026 with the shots until 3 May 2027, the first on 29 December. The web app and Android get it with 1.12.0.

### F13. Card games: Rung, Call Break, Bluff and Bazaar

Everyone holds cards that the others must not see. The server deals, keeps the hands (`private.card_hands`) and checks every card; a phone gets its own hand through `my_cards` and nobody else's.

- ☑ **F13.1** The three games against the computer, on one phone (it is covered until the right player has it) and in friends' rooms, with bots and coin tables. Rung: two against two, single or double sir, one hand or to 5 or 10 points. Call Break: 1, 3 or 5 hands. Bluff: 3 to 6 players, and anyone may call before the next card. Migration `0095_card_games.sql` only adds; older apps and the web app are not shown them. With coins a card table is by invitation, and two accounts of one phone can't start. Not in it: Quick match, ranked, tournaments, clubs, phones close by, and the website. The server is in [ludo-game #188](https://github.com/fawadeqbal/ludo-game/pull/188) and the app in [game-night-app #168](https://github.com/fawadeqbal/game-night-app/pull/168). Live since 2 January 2027; the web app and Android get it with 1.19.0.
- ☑ **F13.2** The new games everywhere. Quick match for Rung, Call Break and Bluff: two players, and the computer in the two other seats (in Rung each has a computer partner), for coins and ranked points as in any other game. Ludo, Tic tac toe, Rung, Call Break, Bluff and Archery in tournaments, weekly cups and club matches. Ludo and the card games with phones close by, where the phone that opens the table deals, shows every phone only its own cards and plays for the bots. Migration `0098_new_games_everywhere.sql`. Apps up to 1.23 can play Rung and Call Break in Quick match; the rest asks for 1.24.0. Not in it: the free ranked mode, which is off for every game, and the website.
- ☐ **F13.3** Bazaar: a game of matching ranks for 2 to 4. Everyone holds four cards and four lie open in the Bazaar. Each turn draws one and plays one, which takes the cards of its rank from the Bazaar or from the top of another player's pot, and four of a rank are locked for good. The most points win (2 to 9 are 5, the ten and the pictures 10, an ace 20), and the scores stay a secret until the end. It is everywhere the other card games are. Two can play it, so in Quick match, tournaments and clubs nobody needs a computer at the table. Migration `0099_bazaar.sql` only adds; older apps and the web app are not shown it.

- ☑ **F13.2** The new games everywhere. Quick match for Rung, Call Break and Bluff: two players, and the computer in the two other seats (in Rung each has a computer partner), for coins and ranked points as in any other game. Ludo, Tic tac toe, Rung, Call Break, Bluff and Archery in tournaments, weekly cups and club matches. Ludo and the card games with phones close by, where the phone that opens the table deals, shows every phone only its own cards and plays for the bots. Migration `0098_new_games_everywhere.sql`. Apps up to 1.23 can play Rung and Call Break in Quick match; the rest asks for 1.24.0. Not in it: the free ranked mode, which is off for every game, and the website. The server is in [ludo-game #194](https://github.com/fawadeqbal/ludo-game/pull/194) and the app in [game-night-app #173](https://github.com/fawadeqbal/game-night-app/pull/173). Live since 2 January 2027; the web app and Android get it with 1.24.0.

### F14. Archery

A realistic range: from behind the bow, in the light of a real afternoon, and the eye follows the arrow into the target. 2 to 4 players shoot three arrows a round, and the target moves further back with every round. Short distances (15, 25 and 35 m on the 60 cm face) or long ones (50, 70 and 90 m on the 122 cm face), in quick matches of 3 rounds or longer ones of 6. A phone sends only what the archer did with the bow; the wind, the sway, the way of the arrow and the points are the server's, and every player has the same wind and sway for the same arrow.

- ☑ **F14.1** The range, the bow and the shot against the computer, on one phone, with phones close by, in friends' rooms and in Quick match, with coin tables and replays. Migration `0096_archery.sql` only adds; older apps and the web app are not shown it. The pictures are made by `tools/art/archery` in the app's repository. Not in it: ranked, tournaments and the website. The server is in [ludo-game #191](https://github.com/fawadeqbal/ludo-game/pull/191) and the app in [game-night-app #169](https://github.com/fawadeqbal/game-night-app/pull/169). Live since 2 January 2027; the web app and Android get it with 1.20.0.
- ☑ **F14.2** Easier and lighter. Aiming and shooting are apart, as in carrom: a finger on the range or the two fine wheels move the sight, and the bar on the right draws the bow and shoots. The sight stays where it was for the next arrow, near targets show where the wind takes it, the hands are calmer and the wind is weaker (`0097_archery_calm_hands.sql`, which only adds: older apps and saved games keep the old hands). Browsers go through a whole shot behind a veil before the range shows, as they stood still in the middle of one when they met a new kind of drawing, and the flag, the feathers and the shadows are drawn without paths or blurs. Still to do: a look on real phones, where a simulated iPhone could still stop for up to a second as the arrow left. Live since 2 January 2027; the web app and Android get it with 1.21.0.
- ☑ **F14.3** One finger again. Players didn't like the tools of F14.2, so the wheels, the bar and the white ring are gone: a finger anywhere on the range pulls down to draw, moves to aim and lifts to shoot. The calm hands, the kept sight and the lighter drawing stay, a bow let go too early or held too long loses nothing, and the server doesn't change. The app is in [game-night-app #171](https://github.com/fawadeqbal/game-night-app/pull/171); the web app and Android get it with 1.22.0.
- ☑ **F14.4** Real distances. Every target is seen through the same view, so a far one looks far, and it moves back in front of the players between rounds. The shot has all its steps: the bow hangs low, comes up with a touch, the view moves in as the string is drawn, then hold, release, flight and landing. Far targets ask for a finer hand, which puts the scores between 1.20.0 and 1.22.0 in a model of players. The server doesn't change. The app is in [game-night-app #172](https://github.com/fawadeqbal/game-night-app/pull/172); the web app and Android get it with 1.23.0.

---

## Screen inventory (from the web routes)

Each screen needs a reference shot (F0.3) and a passing diff.

| Area | Web routes |
|---|---|
| Auth | `#/login`, `#/reset`, `#/save` (guest upgrade) |
| Home and menu | home, `#/settings`, `#/notifications`, `#/fair` |
| Play | `#/play`, `#/quick`, `#/ranked`, `#/cpu`, `#/offline`, `#/new`, `#/join`, `#/open`, `#/rooms`, `#/room`, `#/r/<code>`, `#/game` |
| After a game | results, `#/history`, `#/replay` |
| Competitive | `#/tournaments`, `#/tnew`, `#/t/<code>`, `#/season`, `#/leaderboard`, `#/clubs`, `#/cj` |
| Social | `#/friends`, `#/invite`, `#/u/<id>`, `#/profile` |
| Economy | `#/shop`, `#/store`, `#/stash`, `#/inventory`, `#/activities`, `#/calendar`, `#/lucky`, `#/wallet` |

## Decisions log

| Date | Decision | Why |
|---|---|---|
| 2026-12-21 | Keep the Supabase backend; Flutter is a new client | The server already owns all rules and money |
| 2026-12-21 | Same design, pixel perfect, tokens ported 1:1 | The look is already approved |
| 2026-12-21 | Web app stays as it is, permanently; both apps share one backend and cross-play | Fawad's call: keep the current app and add Flutter |
| 2026-12-21 | Offline first: the UI reads a local database, safe writes go through an outbox, the server stays the authority | Fawad's call: the app must open and work without a connection |
| 2026-12-21 | Flutter 3.50.3 (Dart 3.14.3), pub workspace | Latest stable; one `pub get` for all packages |
| 2026-12-21 | Separate repo `game-night-app`; SQL stays in `ludo-game` | Pages serves this repo's root; keeps one source for migrations |
| 2026-12-21 | Voice: same as web, WebRTC plus the current relay (F0.4) | Fawad's call: cross-play voice with no new server |
| 2026-12-21 | Crash reports: Firebase Crashlytics, keep `log_client_error` (F0.5) | Fawad's call: free, native symbols, shares Firebase with push |
| 2026-12-21 | The web look is the baseline, not the limit: fix inconsistencies and raise the bar in Flutter (section 1d) | Fawad's call: this is the version going to market against competitors |
| 2026-12-21 | Play nearby without internet: same Wi-Fi or hotspot as the main mode, plus Android Nearby Connections (section 1e) | Fawad's call: friends together can play with no connection, on iPhone and Android |
| 2026-12-21 | Voice chat works in nearby play, directly between the phones (F6.13) | Fawad's call: friends offline should be able to talk too |
| 2026-12-22 | Players choose their teams in 4-player games (F6.14) | Fawad's call: partners shouldn't be random |
| 2026-12-22 | Bump to play: Bluetooth and the knock first, QR code as backup, UWB later, Wi-Fi Aware tested first (section 1g) | Fawad's call: phones brought together should know each other |
| 2026-12-22 | W1 to W3 also fix teams, team wins and the champion moment in the web app | Fawad's call: its players see these problems today |
| 2026-12-22 | W1 to W3 are live, with migration 0075 on the live database | Approved by Fawad |
| 2026-12-22 | The data layer uses the `supabase` package, not `supabase_flutter` | It keeps `packages/data` pure Dart, so its tests run fast and without a phone. Saving the session is one small class of our own |
| 2026-12-22 | One shared outcome, result, rewards and celebration for every game and mode (section 1f) | Fawad's call: a team win read as a tie, a tournament win had no moment, and states must be consistent and written once |
| 2026-12-22 | Every match can invite someone: a link straight into the room, a win card and weekly cups (section 1h) | Fawad's call: each match should bring in the next player |
| 2026-12-22 | State in the app is Riverpod without code generation | One build step less, and the providers stay short |
| 2026-12-22 | F3.12 is one new `act_once` RPC instead of a new parameter on every RPC. Migration 0076 is live | The web app's RPCs stay untouched. Approved by Fawad |
| 2026-12-22 | `packages/testing` holds the shared test helpers, for tests only | Pixel and fake helpers were needed by several packages |
| 2026-12-22 | Boards are drawn in plain Flutter, not Flame | One painter per board is enough, starts faster and is easier to test. `game_render` stays the only place for it |
| 2026-12-22 | Nearby play uses our own Kotlin on Android, not a plugin | The plugins were old, and we need two small parts of it |
| 2026-12-22 | A hotspot is asked for directly, besides mDNS | Phones on a hotspot often block the search. The one that shares it is always at the same address |
| 2026-12-22 | A game on one phone or nearby waits when it is left | Nobody loses a game because of a phone call |
| 2026-12-22 | Mute, report and block get their own task (F8.10) | Neither app has it, and the stores ask for it |
| 2026-12-22 | The whole app must stay smooth, with quality that fits the phone (F9.2) | Fawad's call after rolling the dice on a real phone |
| 2026-12-22 | Releases for Android are built, signed and published by a workflow | Fawad's call: no manual upload for every release |
| 2026-12-23 | Three premium collections, for millions of coins each | Fawad's call: more elegant looks that give players something to play for |
| 2026-12-23 | Ludo comes to the app first, without internet | It can be played and tried before the live server changes |

## Design changes log

Any deliberate change from the web look goes here with a before and after shot. The exact values are in `game-night-app/tools/tokens/design_changes.css`, which the pixel tests add on top of the web's CSS.

| Date | Screen | Change | Why |
|---|---|---|---|
| 2026-12-22 | Everywhere on Emerald, Wood and Arctic | The bright middle of the felt is 12% darker ([shots](https://github.com/fawadeqbal/game-night-app/blob/main/docs/design_changes/f2-11-shared-pieces.png)) | White text was under 4.5:1 |
| 2026-12-22 | Results | The banner has a deeper top and a softer glow | The gold title was as low as 1.8:1 on the brightest board |
| 2026-12-22 | Game bar, seats, results | Second lines on the felt are 92% strong instead of 75 to 85% | Hard to read on lighter boards |
| 2026-12-22 | Top bar | Buttons on the felt use the game bar's dark glass | Two different looks for the same button |
| 2026-12-22 | Everywhere | Touch areas are at least 48 px. Secondary, felt, close and panel buttons are also drawn at that size | 40 to 44 px on the web |
| 2026-12-22 | Everywhere with coins | The coin's mark is a star | The web's mark looks like a cross |
| 2026-12-22 | Everywhere | The main button is always at the bottom of the screen | It was below the fold on small phones |
| 2026-12-22 | Everywhere | Large text wraps and scrolls instead of being cut. Columns become rows | The web cuts it |
| 2026-12-22 | Everywhere | The offline bar pushes the app down | It covered the top bar |
| 2026-12-22 | Everywhere | A change shows at once and goes back if the server says no | The web waits |
| 2026-12-22 | Settings | Even gaps, and one row for each choice | They were uneven |
| 2026-12-22 | Lobby | The link fits, a tap copies it, and empty seats offer WhatsApp | Inviting took three steps |
| 2026-12-22 | Chat | Messages show at once and carry the seat's colour. The sticker button is always there | Hard to tell who wrote what |
| 2026-12-22 | Play | Messages are never cut off, and points stay up a little longer | They were gone before they were read |
| 2026-12-22 | Play | Skip is only there without a timer | With one, the server already does it |
| 2026-12-22 | How to play | Pictures and rules only for what this room plays | Too much to read during a game |
| 2026-12-22 | Results | A new level has its own full screen. Tablets show two halves | It was a line in a list |
| 2026-12-22 | One phone | Everyone goes by their name, also teams. No timer and no re-rolls | "You" says nothing when two hold the phone |
| 2026-12-22 | Snakes | The line says who rolls, scores count to 100, and a screen reader hears the squares | Emoji and arrows carried the meaning |
| 2026-12-22 | Kat | The flag opens one sheet for a draw and giving up. A refused tap says why | Two small buttons, and silence |
| 2026-12-22 | Carrom | One light from the top left, full frame rate, and all controls work with a screen reader | Shadows pointed different ways |
| 2026-12-22 | Replays | Speed buttons are 48 px, and nothing asks to play | They were 44 px |
| 2026-12-22 | Offline | A game that is left can be gone on with, for each game and way to play | It ended |
| 2026-12-22 | Everywhere | Two rolling dice (one since 1.2.2) are the one sign of loading, and pages are pulled down to refresh | Spinners differed, and a page could not be asked again |
| 2026-12-22 | Quick match | Back cancels the search, the buttons are in the dock, one VS badge, more contrast | The way out was hard to find |
| 2026-12-22 | Coin tables | The pot fills coin by coin, and shows in the scores and in the leave sheet | Players should see what is at stake |
| 2026-12-22 | Rewards | Collect waits for a tap. Season news is a celebration, with a row of medals | It closed before it was read |
| 2026-12-22 | Rooms and tournaments | No Edit behind a swipe. Your rooms shows how many are open | Nobody finds a hidden swipe |
| 2026-12-22 | Tournaments | Tabs are pills, Start is in the dock, my match is on a lit card, and times are set with the phone's own pickers | The next step was lost in a long page |
| 2026-12-22 | Tournaments | Join shows the cost first, and removing a player asks | Coins and people are not lost by one tap |
| 2026-12-22 | Tournaments | The league table drops columns at large text, with rows of 48 px. The match lobby is on a trophy-coloured card | It scrolled sideways |
| 2026-12-22 | Watching | Who is watching and the cheers are in the room strip | They covered the board |
| 2026-12-22 | Champion | The coins won are the big number | The prize was not shown |
| 2026-12-22 | Clubs | Gaps between the cards, and a small sheet for a member instead of buttons in each row | Too much in a row |
| 2026-12-22 | Friends | The link box replaces Copy link, search takes a pasted link, and taking back a request asks | Fewer steps, no mistakes |
| 2026-12-22 | Notifications | Lines are on a card for each day, in the player's language. Clear read can be undone. Cards wait until a game is over | They came over the board |
| 2026-12-22 | Your games | Lines are on a card for each day, and the red of a loss is a little darker | White on it was under 4.5:1 |
| 2026-12-22 | Scorecard | The kind of game is in the hero, Share is in the bar, and lines of Snakes show die faces | The room code meant nothing any more |
| 2026-12-22 | Profile | The longest chain instead of the streak twice, and one pill for mute, block and report. The initial shows until the photo is there | Two numbers said the same |
| 2026-12-22 | Leaderboard | The games scroll in one row, and empty lists are shorter | Tabs broke into two lines |
| 2026-12-22 | Looks | Frames only move on large pictures | Lists flickered, and it cost battery |
| 2026-12-22 | Locker | Kinds are pills, and two prices stand under each other | They were cut off |
| 2026-12-22 | Wallet | The history is on a card for each day, and how to earn is a sheet | One long page |
| 2026-12-22 | Shop | Two boxes in a row, darker tags, a plain gold gift card | Text on them was hard to read |
| 2026-12-22 | Stash | A card on top with what is in it | It began with a list |
| 2026-12-22 | Activities | The daily claim shows the reward card, titles are translated, swap buttons are 48 px | It gave coins without a word |
| 2026-12-22 | Calendar | Taken days have a soft colour and a tick, and looks show their real picture | Colour alone said it |
| 2026-12-22 | Lucky dice | The buttons are in the dock, the pay table stands under the dice, and the dice are the player's own | They were below the screen |
| 2026-12-22 | Invites | The code is on a card with the link, and the page of an invited player has one button | Two buttons did the same |
| 2026-12-22 | Safety | A line of the chat can be tapped to mute, block or report | New: neither app had it |
| 2026-12-22 | Weekly cups | A Repeat row in the sign-up settings, and cards on the Tournaments page | New: section 1h |
| 2026-12-22 | Computer and one-phone games | Leaving asks: keep playing, save and leave, or end the game | Dice and Snakes had no way to end one |
| 2026-12-22 | Dice | They turn without a jump from the throw to the landing | They jumped at each step of the throw |
| 2026-12-22 | Settings | Graphics: Automatic, Smooth or Full detail | Older phones could not keep up |
| 2026-12-22 | Buttons | They look pressed at once and come back gently | They answered 0.1 s late in a page that scrolls |
| 2026-12-22 | Screens | They come in from the side in 0.22 s, and show what they had when opened again | They took 0.45 s and started empty |
| 2026-12-22 | Top bar | No frosted glass, nearly solid felt | Blurring it in every picture is dear and barely seen |
| 2026-12-22 | Everywhere | One rolling die is the sign of loading, in three sizes: button, card and page | Fawad's call: one die reads better than two |
| 2026-12-22 | Home, loader, Double six pictures | The dice wear the player's chosen look | Fawad's call: a look should show everywhere |
| 2026-12-22 | Invite links | A button beside each link shows it as a QR code | For a friend who sits right there |
| 2026-12-22 | Bump to play | Two phones that touch open a table together, with a switch in Settings | New: section 1g |
| 2026-12-22 | QR codes | The app scans them itself, also for a table nearby without the internet | The web app only has links |
| 2026-12-22 | Page bar | Solid, so nothing shows through under it | Words that scrolled under it could be read |
| 2026-12-22 | Results in large text | The tag goes under the name of the game | It cut the name |
| 2026-12-22 | Timers | They empty on every frame, all from one element | They stepped five times a second |
| 2026-12-23 | Page to page | The old page leaves before the new one shows | They showed through each other |
