# Game Night design tokens (source for the Flutter design system)

These values are taken from the web app's CSS (`css/theme.css`, `css/app.css`) as of 2026-12-21.
The Flutter `design_system` package must reproduce them exactly. If the CSS changes before parity, update this file in the same PR.

## How colour works (three layers, same as the web)

1. **Board palette (`--b-*`).** Each of the 12 boards sets only its base colours.
2. **Mode.** Light or dark: the user's choice, or the phone's setting when there's no choice.
3. **Semantic tokens.** These are worked out from the board + mode. Widgets use only these.

The web works them out with `color-mix(in oklab, …)`. Flutter must do the same maths in **OKLab** (not sRGB lerp), or the tints will be visibly off. Put one `oklabMix(a, b, t)` helper in `design_system`, and test it against colours sampled from the web reference shots.

## 1. Board palettes

| Board | felt | felt2 | rim | tint | accent / ink | dark felt / felt2 / rim |
|---|---|---|---|---|---|---|
| classic (default) | #9b1b2e | #c42a40 | #5a3420 | #b0283c | default | #5c0d1a / #7d1426 / #2c1a10 |
| emerald | #0f5a33 | #1d8a50 | #4a2e18 | = felt2 | default | derived |
| ocean | #0d3f6b | #1a6aa8 | #2c2a3a | = felt2 | default | derived |
| midnight | #12121f | #2a2a4a | #0a0a10 | #4a4a8a | default | #0c0c16 / #1e1e36 / derived |
| royal | #3d145e | #6a2a9a | #c8a13a | = felt2 | default | derived / derived / #9c7a24 |
| wood | #6b4220 | #a5703a | #3a2210 | = felt2 | default | derived |
| sunset | #6e1f3a | #b5483e | #3a1220 | = felt2 | default | derived |
| sakura | #6a1f45 | #a8406e | #3a1226 | = felt2 | default | derived |
| desert | #6e3c14 | #95581f | #3a200a | = felt2 | default | derived |
| arctic | #0f4458 | #22789a | #cfe8f0 | = felt2 | default | derived / derived / #7fa9b8 |
| galaxy | #140c30 | #3a2780 | #0a0618 | #5a40b0 | default | #0e0822 / #2a1c60 / derived |
| arcade | #080818 | #1c1c48 | #ff2bd6 | #5a2a9a | #3ff6ff / #04252a | #05050f / #141436 / derived |

- **Default accent:** #2ec4b6, with ink #06302c.
- **"Derived" dark values:** felt and felt2 are `mix(light, #000, 26%)` (74% of the colour kept), and rim is `mix(light, #000, 24%)`.
- **Special backgrounds:** galaxy has a star field (radial dots) over the felt gradient. Arcade has a 28 px cyan grid plus a magenta glow (`#ff2bd6`).
- **Snakes palette per board:** `sk0`–`sk4`, `sknum`, `sknumhi`, `skgrain`. Copy them from `css/theme.css` lines 36–58 into `BoardTheme.snakes`.

## 2. Semantic tokens (L = light mode, D = dark mode; `mix(a, b, p)` = p% of a in OKLab)

| Token | Light | Dark |
|---|---|---|
| felt | board felt | dark felt |
| felt2 | board felt2 | dark felt2 |
| rim | board rim | dark rim |
| tint | board tint or felt2 | same |
| card | mix(tint, #fffbf0, 4%) | mix(tint, #121016, 24%) |
| soft | mix(tint, #f8efe2, 8%) | mix(tint, #18151b, 30%) |
| line | mix(tint, #eee0cf, 13%) | mix(tint, #221e26, 38%) |
| ink | mix(tint, #1c1315, 16%) | mix(tint, #f8f1ec, 6%) |
| muted | mix(tint, #6a5a5c, 30%) | mix(tint, #c2b5b7, 18%) |
| shade | mix(board felt, #07050a, 30%) | same |
| trophy | mix(board felt, #2c1a10, 30%) | same |
| trophy-hi | mix(board felt2, #5a3826, 28%) | same |
| accent | board accent or #2ec4b6 | same |
| accent-ink | board accent ink or #06302c | same |
| accent-text | mix(accent, #000, 52%) | mix(accent, #fff, 62%) |
| accent-soft | mix(accent, card, 16%) | mix(accent, card, 22%) |
| hero (gradient) | 140°: mix(felt2, #ff8a4c, 55%) → felt2 at 50% → mix(felt, #2a0b4a, 70%), plus a white radial glow at the top (22% → 0 at 60%) | same |

**Fixed colours (the same on every board):**

| Token | Value |
|---|---|
| gold | #ffc94d |
| gold-ink | #2a1418 |
| gold-edge | #b8862a |
| bad | #c0392b (light), #ff7a6b (dark) |
| on-felt | #ffffff |
| die | #fffaf0 |
| pip | #1d1416 |
| red dot | #ff4d5e with a 2 px felt ring |

**Home button hues (each mixed 78% with tint):** quick #f26b4a, ranked #4a9be0, cpu #9d84f2.
- **Button face:** a vertical gradient from mix(hue, #fff, 30%) to hue.
- **Button text:** mix(hue, #000, 78%).
- **Press shadow:** `0 6px 0 mix(hue, #000, 32%)` + `0 12px 22px rgba(0,0,0,.25)` + an inset `0 2px 0 rgba(255,255,255,.5)`.

## 3. Typography

| Role | Font | Weight | Notes |
|---|---|---|---|
| Display: titles, buttons, numbers | Lilita One | 400 | `.btn` is 20 px with 0.02em letter spacing |
| Body | Nunito | 500 / 700 / 800 / 900 | base 16 px, line height 1.5 |

**Sizes in use, most common first (px):** 13, 12, 14, 15, 22, 20, 18, 11, 17, 16, 26, 24. Menu title 30.
For Flutter, define a scale of `caption 11`, `small 12`, `label 13`, `body 14`, `bodyL 15`, `title 16/17/18`, `h3 20`, `h2 22/24`, `h1 26/30`, and keep the web size for each screen.

## 4. Shape, spacing, shadow, motion

| Group | Values |
|---|---|
| Radius | pill 99, card 22, sheet 24, home hero 20, button 14, small button 11, chip 12, input 14 |
| Spacing (most used) | 8, 6, 10, 4, 12, 2, 14, 3, then 16 / 18 / 22 for sections |
| Hit targets | button min height 44, main button 54, input 50 |
| Card | padding clamp(18, 3vw, 28); shadow `0 18 36 rgba(0,0,0,.28)` |
| Sheet | padding 26/22/22; max width 520; max height 88% of the screen; shadow `0 20 50 rgba(0,0,0,.4)`; opens with a slide up over 0.25 s ease-out |
| Input | 2 px `line` border, `accent` when focused |
| Gold button | `0 5 0 gold-edge`; on press it moves down 3 and the shadow becomes `0 2 0 gold-edge` |
| Shadows in use | `0 6 14 rgba(0,0,0,.2)`, `0 10 24 rgba(0,0,0,.22)`, `inset 0 0 0 2 accent` (selected) |
| Motion | press: transform 0.12 s; fade: opacity 0.2 s; glow: 0.25–0.3 s. Every animation honours reduced motion (24 CSS rules do today). |

## 5. Breakpoints used today

| Width or height | Used for |
|---|---|
| ≤ 340, ≤ 360, ≤ 380, ≤ 400, ≤ 420 | Phone squeezes: chip sizes, hidden labels |
| ≥ 900 | Wide screens and tablets |
| height ≤ 560 in landscape, height ≤ 700 | Short phones |

In Flutter, use one `Breakpoints` class with these values, and read it through `LayoutBuilder` or a `ScreenSize` provider. Don't use raw `MediaQuery` checks scattered through the screens.

## 6. Assets to bring over

- **Logo, app icons and maskable icons:** `docs/logo/final/` in the project files. The SVG and PNG files are already made.
- **Board art** is drawn in code today (SVG and CSS gradients). Port it to `CustomPainter` or Flame components, not bitmaps, so it stays sharp and follows the theme.
- **Fonts:** bundle Lilita One and Nunito (OFL licence) in `design_system/fonts`.

## 7. Game pieces

The same on every board theme, from the web's canvases. Written as in Dart, with the opacity first (`AARRGGBB`).

### Snakes and ladders (`snakes_colors.dart`)

| Name | Value |
|---|---|
| `light` | `FFFFFFFF` |
| `dark` | `FF000000` |
| `eyeLight` | `FFFFF6C0` |
| `eyeEdge` | `FF8A5A10` |
| `pupil` | `FF050505` |
| `nostril` | `FF120A04` |
| `tongue` | `FFB5122A` |
| `scaleDark` | `4D000000` |
| `scaleLight` | `33FFFFFF` |
| `shadow` | `80120A04` |
| `railEdge` | `FF4A2A12` |
| `wood` | `FFA8703C` `FF8A5629` `FFA8703C` |
| `railLight` | `CCE2B07A` |
| `rung` | `FF5A3519` |
| `rungLight` | `FFC8915A` |
| `goalTile` | `FFD6A43C` |
| `crown` | `FFF6DC8A` |
| `crownBand` | `FFE9C66A` |
| `crownEdge` | `FF6B4510` |
| `crownGem` | `FFB5122A` |
| `start` | `B32A180A` |
| `tileLight` | `38FFF0D2` |
| `tileDark` | `471E0F05` |
| `dust` | `14000000` |
| `lamp` | `33FFF4DC` `00FFF4DC` `61000000` |
| `trail` | `29FFFFFF` |
| `trailEnd` | `52FFFFFF` |
| `trailEdge` | `8CFFFFFF` |
| `frame` | `FF6B3F1F` `FF5A3319` `FF74461F` `FF5E361A` `FF6E4220` |
| `frameShine` | `47FFE6BE` `00FFE6BE` `00000000` `59000000` |
| `frameTop` | `59FFE1B4` |
| `frameBottom` | `66000000` |
| `frameDrop` | `99000000` |
| `frameNear` | `66000000` |
| `frameFoot` | `FF1A0E06` |
| `arcadeEdge` | `FFFF2BD6` |
| `arcadeGlow` | `99FF2BD6` |
| `groove` | `FF2C170A` |
| `grooveLight` | `1FFFDCAA` |
| `table` | `FF3D2616` `FF2B1A0F` `FF24150C` |
| `tableDark` | `FF2A1A10` |
| `none` | `00000000` |
| `boardGap` | `1F000000` |
| `boardLight` | `08FFDCAA` |
| `boardShade` | `14000000` |
| `tableGlow` | `29FFD6A0` |
| `tableEdge` | `8C000000` |
| `pawnShadow` | `9E0A0500` |
| `pawnGlow` | `BFFFF0BE` `59FFD678` `00FFD678` |
| `badge` | `FF1B120B` |
| `tagInk` | `FF17120B` |
| `tagShadow` | `59000000` |

### Kat (`kat_colors.dart`)

| Name | Value |
|---|---|
| `light` | `FFE9DCC2` `FFA8916A` `8CA8916A` `73FFFFFF` |
| `dark` | `FF241A17` `FF060403` `E65B4A44` `38FFFFFF` |
| `pieceFoot` | `59000000` |
| `pieceShadow` | `73000000` |
| `frame` | `FF8E5326` |
| `frameEdge` | `59000000` |
| `grain` | `2E5A2D0C` |
| `wood` | `FFE2B27A` |
| `woodEdge` | `33000000` |
| `line` | `FF3B1D0A` |
| `lineLight` | `38FFFFFF` |
| `open` | `FFFFE082` |
| `chosen` | `FFFFFFFF` |
| `taken` | `FFFF4D3D` |
| `takenBright` | `FFFF9A8A` |
| `mill` | `FFFFD34D` |
| `boardFoot` | `FF1A0A04` |
| `boardDrop` | `99000000` |
| `boardNear` | `66000000` |
| `table` | `FF1D130C` |
| `tableEnd` | `FF140C06` |
| `tableGlow` | `2EFFD696` |
| `tableEdge` | `99000000` |
| `thread` | `05FFFFFF` |
| `none` | `00000000` |

### Carrom (`carrom_colors.dart`)

| Name | Value |
|---|---|
| `white` | `FFFFFDF6` `FFEFE3C8` `FFB9A47C` `8C785F37` `FFFFFFFF` |
| `black` | `FF5A5050` `FF2A2424` `FF0C0909` `29FFFFFF` `8CFFFFFF` |
| `queen` | `FFFF7A6A` `FFC81E24` `FF6E0A0C` `80460000` `E6FFE6DC` |
| `teams` | `FF2EC4B6` `FFFFC94D` |
| `striker` | `FFFFFFFF` `FFE4EEF4` `FF9FB2C0` |
| `strikerEdge` | `8C5A6E82` |
| `strikerRing` | `59FFFFFF` |
| `discShadow` | `732A1404` |
| `blocked` | `FFFF3B30` |
| `frame` | `FF6E2F16` `FF4A1D0C` `FF2E1206` |
| `frameLine` | `38FFC896` |
| `frameInner` | `FF1E0B04` |
| `surface` | `FFF3DCAA` `FFE7C488` `FFD6AD6C` |
| `surfaceEdge` | `8C1E0C04` |
| `lampNear` | `61FFF6E0` |
| `lampNone` | `00FFF6E0` |
| `lampFar` | `4D3A1C06` |
| `line` | `FF2A140A` |
| `circle` | `6BA52D1E` |
| `starRed` | `21A01E1E` |
| `starDark` | `1428140A` |
| `pocketRim` | `8C3A2414` |
| `pocket` | `FF000000` `FF0D0705` `FF24150C` |
| `pocketLine` | `FF120804` |
| `pocketShine` | `29FFDCAA` |
| `aim` | `FFFFFFFF` |
| `aimEdge` | `52281204` |
| `aimGhost` | `29FFFFFF` |
| `foul` | `FFFF5A4A` |
| `foulGhost` | `2EFF5A4A` |
| `boardFoot` | `FF1A0A04` |
| `boardDrop` | `A6000000` |
| `boardNear` | `73000000` |
| `groove` | `FF24130A` `FF3B2011` `FF24130A` |
| `grooveShade` | `BF000000` |
| `grooveLine` | `33FFD6A0` |
| `grooveDrop` | `73000000` |
| `power` | `FF6FE07F` `FFFFD23F` `FFFF5A4A` |
| `knobInk` | `FF174A40` |
| `knobDrop` | `8C000000` |
| `wheel` | `FF161616` `FF4D4D4D` `FF161616` |
| `wheelNotch` | `47FFFFFF` |
| `rail` | `FF8A4A24` `FF5A2A10` |
| `railShade` | `8C000000` |
| `railLight` | `40FFDCB4` |
| `table` | `FF183A31` `FF10271F` `FF0B1B16` |
| `tableGap` | `FF10241F` |
| `tableGlow` | `33FFE2AA` |
| `tableEdge` | `99000000` |

## 8. Colours of single pieces

Each belongs to one widget, stays the same on every board, and is a constant next to where it is drawn. Written as `AARRGGBB`, with the opacity first.

| File in `design_system/lib/src` | Colours |
|---|---|
| `brand/brand_mark.dart` | moon `FFFFD35C`, face `FFFFFAF0`, edge `FFE9D8C0`, pip `FF2A1418`, one `FFC8283D`, shadow `38000000` |
| `brand/title_mark.dart` | black `FF000000` |
| `economy/balance_card.dart` | goldInk `FF3A2200`, goldEdge `FFC9962A`, iceInk `FF0B3C50`, iceEdge `FF3F9FBD` |
| `economy/calendar_parts.dart` | rareQuiet `FFF3DCFF` |
| `economy/corner_tag.dart` | fill `FFD42B3F`, ink `FFFFFFFF` |
| `economy/lucky_parts.dart` | tagFill `59000000` |
| `economy/offer_row.dart` | gold `FFFFD87A` |
| `economy/referral_parts.dart` | warm `FFFF8A4C` |
| `economy/reward_chips.dart` | onDark `29FFFFFF` |
| `game/board_pop.dart` | stampInk `FFFF6B5B`, stampFill `B3280509`, shade `FF7A4F0A`, liftInk `FFB9F0A0`, liftEdge `FF6BBF59`, liftShade `FF1F4A1A` |
| `game/board_shell.dart` | dash `1FFFFFFF`, arcadeGlow `8CFF2BD6`, dropColor `59000000` |
| `game/clip_parts.dart` | shade `73000000`, ground `F014080C` |
| `game/dice_table.dart` | chipInk `FF1D1416` |
| `game/die.dart` | shadow `59000000` |
| `game/die_button.dart` | edge `33FFDCAA` |
| `game/die_face.dart` | luckyFill `FFFFF4C9`, onePip `FFC42A40`, rim `1F000000`, gloss `E6FFFFFF`, softGloss `59FFFFFF`, luckyGloss `2EFFFFFF`, pipShade `99000000` |
| `game/game_art.dart` | ground `4D000000`, white `FFFFFAF0`, gold `FFFFC94D`, pip `FF1D1416`, goldPip `FF2A1418` |
| `game/game_bar.dart` | fill `42000000`, shine `1FFFFFFF` |
| `game/game_frame.dart` | shine `1AFFFFFF` |
| `game/goal_strip.dart` | fill `47000000` |
| `game/hint_pill.dart` | waiting `66000000` |
| `game/player_seat.dart` | fill `47000000`, edge `17FFFFFF`, activeGlow `40FFC94D` |
| `game/question_bar.dart` | fill `F0180E08` |
| `game/replay_bar.dart` | track `29FFFFFF`, plain `24FFFFFF`, plainEdge `2E000000` |
| `game/reroll_button.dart` | light `FFC9F3FF`, deep `FF5CC8EA`, ink `FF0B3C50` |
| `game/roll_button.dart` | edge `FFA8761F`, light `FFFFE7A3`, deep `FFE9A520`, gloss `99FFFFFF`, halo `33FFC94D` |
| `game/room_strip.dart` | fill `38000000`, fill `1FFFFFFF` |
| `game/round_card.dart` | veil `8C0A1410`, top `FF24463B`, bottom `FF13291F` |
| `game/seat_ring.dart` | track `2EFFFFFF`, halo `D9FFC94D`, tickEdge `FF7D1426` |
| `game/table_art.dart` | lamp `FFFFF6D8` |
| `game/table_card.dart` | ink `FF0D0A10`, deep `FF07050A`, grandRim `FFFFD36A`, clear `00000000`, emblemEdge `2EFFFFFF`, emblemTint `14FFFFFF`, fill `57000000`, edge `14FFFFFF`, divider `2EFFFFFF` |
| `game/table_card_parts.dart` | fill `B80A080E`, ring `59FFFFFF`, warm `29FFECBE` |
| `game/turn_clock.dart` | hurry `FFFF4D5E`, hurryFill `FFD32F3D`, track `33FFFFFF`, hurryTrack `59FFFFFF`, edgeTrack `26FFFFFF` |
| `game/turn_pill.dart` | fill `B3120C08`, hard `FFFFB3A8`, left `33FFFFFF`, halo `4DFFFFFF`, cancelled `FF2A0A10`, cancelledEdge `FFFF7A6B` |
| `history/game_row.dart` | winLight `FF157A3C`, winDark `FF5AD68C` |
| `home/continue_card.dart` | cupCaption `FFF7E2B5`, liveCaption `FFFFC2C9` |
| `looks/dice_skin.dart` | light `FFC9925A`, dark `FFB98049`, warm `FFD3A06A` |
| `match/coin_pile.dart` | gold `FFFFC94D`, edge `FFB8862A`, crown `FFFFE08A`, star `EBFFFFFF` |
| `match/lit_card.dart` | light `14FFFFFF`, unlit `00FFFFFF`, rim `24FFFFFF`, gold `FFFFE08A`, fill `42000000`, ring `1FFFFFFF`, goldRing `8CFFC94D` |
| `match/match_card.dart` | fill `38000000`, ring `40FFFFFF` |
| `match/match_face.dart` | fill `2EFFFFFF` |
| `match/ready_card.dart` | artFill `38000000`, track `2EFFFFFF`, from `FFFFE08A` |
| `match/searching.dart` | still `33FFFFFF` |
| `match/versus_badge.dart` | light `FFFFD977`, dark `FFE0A92C` |
| `profile/profile_tiles.dart` | goldLight `FF875C00` |
| `profile/trophies.dart` | shine `FFFFF3C4` |
| `rank/tier.dart` | shadow `4D000000`, gem `D9FFFFFF`, gemTop `FFE6FBFF` |
| `results/celebration_art.dart` | light `8CFFD666`, edge `00FFC94D`, stem `FFE0A92C`, foot `FF7A4A2A`, starInk `FFFFF6D8`, rim `FFE0A92C`, face `FFFFE08A` |
| `results/celebration_moment.dart` | light `E6522406`, dark `F5080302`, gold `FFFFD666`, goldDark `FF8A5A12`, drop `80000000` |
| `results/crown.dart` | band `FFE0A92C`, ruby `FFC42A40`, jade `FF2EC4B6` |
| `results/moment_parts.dart` | fill `73000000`, ring `80FFD666` |
| `results/podium.dart` | silver `FFDFE3EA`, bronze `FFE9A86C`, ring `40FFFFFF`, blockEdge `14000000`, mine `1FFFFFFF` |
| `results/pot_note.dart` | goldInk `FF3A2206`, glow `73FFC94D` |
| `results/result_hero.dart` | soft `4D000000`, hard `40000000`, black `FF000000`, rim `1AFFFFFF` |
| `results/result_tag.dart` | rim `24FFFFFF`, open `33FFFFFF`, rim `1AFFFFFF` |
| `results/rewards_card.dart` | upTrack `26000000` |
| `rooms/live_counts.dart` | fill `38000000` |
| `talk/talk_pop.dart` | fill `29FFFFFF` |
| `tournaments/bracket.dart` | light `FFFFE39A` |
| `tournaments/tournament_hero.dart` | ink `FFF7E2B5`, light `FFFFF3C4`, dark `FFE0A92C` |
| `widgets/action_dock.dart` | lockedFill `FFD8CFC4`, lockedInk `FF3A2A2C`, lockedEdge `FFA8998C` |
| `widgets/big_button.dart` | quickHue `FFF26B4A`, rankedHue `FF4A9BE0`, cpuHue `FF9D84F2` |
| `widgets/chips.dart` | onFelt `47000000`, gemFill `FFBFF0FF`, gemInk `FF0B3C50`, urgent `8CC81E24`, track `2EFFFFFF`, goldTrack `47000000`, mint `FF8FF0E6`, white `FFFFFFFF` |
| `widgets/connection_bar.dart` | off `FF3B2A2C`, back `FF17784F` |
| `widgets/count_badge.dart` | alertFill `FFFF3B4F`, liveFill `FF31C46C`, liveInk `FF06301A` |
| `widgets/felt_note.dart` | ink `D9FFFFFF`, fill `40000000` |
| `widgets/felt_pill.dart` | rim `24FFFFFF` |
| `widgets/game_avatar.dart` | online `FF2FBF62` |
| `widgets/menu_tiles.dart` | fill `38000000`, shine `1AFFFFFF` |
| `widgets/player_rows.dart` | goodLight `FF14703A`, goodDark `FF5AD68C` |
| `widgets/pulse_dot.dart` | online `FF31C46C`, off `FF9A8A8C` |
| `widgets/rolling_dice.dart` | edge `1F000000`, shadow `40000000` |
| `widgets/rule_steps.dart` | edge `FFFFFFFF`, ink `FFD32F3D` |
| `widgets/screen_bar.dart` | line `14FFFFFF`, pressed `24FFFFFF` |
| `widgets/team_table.dart` | first `FF2EC4B6`, second `FFFFC94D` |
| `widgets/toast.dart` | okGreen `FF1F9D6B` |
