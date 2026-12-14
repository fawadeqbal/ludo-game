# Double six dice

A pass-and-play dice game for friends sharing one phone or laptop.

**Play it:** https://fawadeqbal.github.io/ludo-game/

## Rules

- Add players by name. Each player picks 1 or 2 dice.
- On their turn, a player chooses how many results to roll. Their score is the sum of those results.
- **2 dice:** a double six (6+6) rolls again and keeps adding to the same result. Any other roll ends it. Example: 6+6, 6+6, 6+3 = 33.
- A **third double six in a row** cancels that result: it scores 0 and still uses up one result.
- **1 die:** same idea. A 6 rolls again, three 6s in a row cancel the result.
- When everyone has played, the highest total wins.

Tap the dice, press **Roll**, or use Space/Enter to roll.

## Screenshots

| Setup | Chained result | Cancelled result | Final scores |
|---|---|---|---|
| ![](screenshots/1-setup.png) | ![](screenshots/5-chained-result-33.png) | ![](screenshots/6-cancelled-result.png) | ![](screenshots/9-final-scoreboard.png) |

It is a single `index.html` with no build step.
