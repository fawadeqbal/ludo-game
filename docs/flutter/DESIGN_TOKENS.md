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
