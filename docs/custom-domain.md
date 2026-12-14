# Moving the game to gamenight.fawadiqbal.dev

The game is on GitHub Pages at https://fawadeqbal.github.io/ludo-game/. These steps put it at
https://gamenight.fawadiqbal.dev instead. The old address keeps working and sends people to the new one.

## 1. Namecheap: add the record

**Domain List > fawadiqbal.dev > Manage > Advanced DNS > Add new record:**

| Type | Host | Value | TTL |
|---|---|---|---|
| CNAME Record | `gamenight` | `fawadeqbal.github.io.` | Automatic |

Leave your portfolio's own records as they are. This record only adds the `gamenight` name.

For the voice relay, add a second record once you have the server (see `docs/voice-relay.md`):

| Type | Host | Value | TTL |
|---|---|---|---|
| A Record | `turn.gamenight` | the relay server's public IP | Automatic |

## 2. GitHub: point Pages at it

1. Open the repository's **Settings > Pages**.
2. Under **Custom domain**, type `gamenight.fawadiqbal.dev` and press **Save**. GitHub checks the DNS
   record, which can take a few minutes to an hour after you add it. It also adds a file called
   `CNAME` to the main branch; keep it.
3. When the check passes, tick **Enforce HTTPS**. `.dev` names only work over HTTPS, so the site
   opens once GitHub has made its certificate (usually within an hour).

## 3. Supabase: allow the new address for sign-in emails

**Authentication > URL Configuration:**

- **Site URL:** `https://gamenight.fawadiqbal.dev/`
- **Redirect URLs:** add `https://gamenight.fawadiqbal.dev/**`, and keep `https://fawadeqbal.github.io/ludo-game/**`
  so links in emails sent before the move still work.

## Good to know

- Players sign in once more on the new address, because the browser keeps sign-ins per address.
  Their games, coins and friends are in Supabase, so nothing is lost.
- People who added the game to their home screen from the old address should add it again from the new one.
