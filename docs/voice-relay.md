# Voice relay (TURN) for mobile data

Voice chat goes straight from phone to phone when it can. On mobile data, and on many office and
hotel networks, phones often can't reach each other directly, so the audio has to go through a relay
server. Without one, voice works on most Wi-Fi but often fails on 4G.

The app asks Supabase for the relay's address with `public.voice_ice()`. It gets a user name and a
password that stop working after 6 hours, made from a shared secret that stays in the database and on
the relay. Nothing secret is in the app's code.

## Easiest: Cloudflare's free relay (recommended)

Cloudflare runs TURN relays all over the world, including on port 443 over TCP and TLS, which gets
through mobile data and strict Wi-Fi. The first 1,000 GB a month are free, and voice uses about
20 MB per person per hour through the relay, so a game night costs nothing.

1. Sign in at https://dash.cloudflare.com (a free account is fine).
2. Go to **Realtime > TURN Server** and click **Create**. Give it a name like `game-night`.
3. Copy the two values it shows: the **Turn Token ID** and the **API Token**.
4. In Supabase: **Edge Functions > Secrets**, add:
   - `CF_TURN_KEY_ID` = the Turn Token ID
   - `CF_TURN_KEY_API_TOKEN` = the API Token
5. Deploy the function (already done once from this repository): `supabase functions deploy voice-ice --no-verify-jwt`

The app asks the `voice-ice` function for a relay password that lasts 6 hours (the function checks the
player is signed in). The API Token stays in Supabase and is never in the app. If the function isn't
set up or doesn't answer, the app falls back to `public.voice_ice()` below.

To check it works: join voice with one phone on Wi-Fi and one on mobile data. In Supabase,
**Edge Functions > voice-ice > Logs** should show calls answered with 200.

## Your own relay server (instead of Cloudflare)

## What you need

- A small Linux server with a public IP address (1 CPU and 1 GB of memory is enough for a few dozen
  people talking at once). Any cloud provider works.
- The name `turn.gamenight.fawadiqbal.dev` pointing at it. At Namecheap: **Domain List > fawadiqbal.dev >
  Manage > Advanced DNS > Add new record**, type **A Record**, host `turn.gamenight`, value the server's
  public IP address, TTL Automatic. Use an A record, not a CNAME, and don't turn on any proxy for it:
  the relay needs the server's real address.
- Docker on the server.

Voice is about 40 to 60 kbit/s per person, and only calls that can't connect directly use the relay,
so bandwidth stays small. The server's monthly price is the main cost.

## Steps

1. **Firewall:** open these ports to the internet:
   - 3478 UDP and TCP
   - 5349 TCP
   - 49160 to 49999 UDP
2. **Certificate** (for `turns:` on port 5349). Wait until the DNS record works (`ping turn.gamenight.fawadiqbal.dev`
   shows the server's IP), make sure port 80 TCP is open for a moment, then:
   `sudo apt install certbot && sudo certbot certonly --standalone -d turn.gamenight.fawadiqbal.dev`
   Certbot renews it by itself. After a renewal, run `docker compose restart` so the relay loads the new one.
3. **Settings:** copy the `relay` folder from this repository to the server. In `relay/turnserver.conf`:
   - The domain is already set to `turn.gamenight.fawadiqbal.dev`.
   - Set `static-auth-secret` to a long random value from `openssl rand -hex 32`.
   - On a cloud server behind NAT, set `external-ip=PUBLIC_IP/PRIVATE_IP`.
4. **Start it:** in the `relay` folder, run `docker compose up -d`, then check the log with
   `docker compose logs -f`.
5. **Tell Supabase:** in the SQL Editor, run this with your domain and the same secret:

```sql
insert into private.voice_config (id, turn_urls, secret)
values (1, array[
  'turn:turn.gamenight.fawadiqbal.dev:3478?transport=udp',
  'turn:turn.gamenight.fawadiqbal.dev:3478?transport=tcp',
  'turns:turn.gamenight.fawadiqbal.dev:5349?transport=tcp'
], 'THE_SAME_SECRET_AS_IN_TURNSERVER_CONF')
on conflict (id) do update set turn_urls = excluded.turn_urls, secret = excluded.secret;
```

6. **Test it:** open https://webrtc.github.io/samples/src/content/peerconnection/trickle-ice/ and
   add `turn:turn.gamenight.fawadiqbal.dev:3478` with a user name and password. To get those, run
   `select public.voice_ice();` while signed in, or make them by hand: the user name is
   `<unix time 6 hours from now>:test` and the password is
   `echo -n "<user name>" | openssl dgst -binary -sha1 -hmac "<secret>" | base64`.
   A line of type `relay` means the relay works.

## Changing the secret

Change it in `turnserver.conf` and in `private.voice_config` at the same time, then run
`docker compose restart`. Calls in progress keep going, and new calls use the new secret.
