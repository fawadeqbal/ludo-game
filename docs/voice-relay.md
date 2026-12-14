# Voice relay (TURN) for mobile data

Voice chat goes straight from phone to phone when it can. On mobile data, and on many office and
hotel networks, phones often can't reach each other directly, so the audio has to go through a relay
server. Without one, voice works on most Wi-Fi but often fails on 4G.

The app asks Supabase for the relay's address with `public.voice_ice()`. It gets a user name and a
password that stop working after 6 hours, made from a shared secret that stays in the database and on
the relay. Nothing secret is in the app's code.

## What you need

- A small Linux server with a public IP address (1 CPU and 1 GB of memory is enough for a few dozen
  people talking at once). Any cloud provider works.
- A domain name pointing at it, for example `turn.yourdomain.com` (an A record to the server's IP).
- Docker on the server.

Voice is about 40 to 60 kbit/s per person, and only calls that can't connect directly use the relay,
so bandwidth stays small. The server's monthly price is the main cost.

## Steps

1. **Firewall:** open these ports to the internet:
   - 3478 UDP and TCP
   - 5349 TCP
   - 49160 to 49999 UDP
2. **Certificate** (for `turns:` on port 5349):
   `sudo apt install certbot && sudo certbot certonly --standalone -d turn.yourdomain.com`
3. **Settings:** copy the `relay` folder from this repository to the server. In `relay/turnserver.conf`:
   - Change `turn.example.com` to your domain (4 places).
   - Set `static-auth-secret` to a long random value from `openssl rand -hex 32`.
   - On a cloud server behind NAT, set `external-ip=PUBLIC_IP/PRIVATE_IP`.
4. **Start it:** in the `relay` folder, run `docker compose up -d`, then check the log with
   `docker compose logs -f`.
5. **Tell Supabase:** in the SQL Editor, run this with your domain and the same secret:

```sql
insert into private.voice_config (id, turn_urls, secret)
values (1, array[
  'turn:turn.yourdomain.com:3478?transport=udp',
  'turn:turn.yourdomain.com:3478?transport=tcp',
  'turns:turn.yourdomain.com:5349?transport=tcp'
], 'THE_SAME_SECRET_AS_IN_TURNSERVER_CONF')
on conflict (id) do update set turn_urls = excluded.turn_urls, secret = excluded.secret;
```

6. **Test it:** open https://webrtc.github.io/samples/src/content/peerconnection/trickle-ice/ and
   add `turn:turn.yourdomain.com:3478` with a user name and password. To get those, run
   `select public.voice_ice();` while signed in, or make them by hand: the user name is
   `<unix time 6 hours from now>:test` and the password is
   `echo -n "<user name>" | openssl dgst -binary -sha1 -hmac "<secret>" | base64`.
   A line of type `relay` means the relay works.

## Changing the secret

Change it in `turnserver.conf` and in `private.voice_config` at the same time, then run
`docker compose restart`. Calls in progress keep going, and new calls use the new secret.
