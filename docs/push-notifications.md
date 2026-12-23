# Push notifications

Players who switch on **Notifications** in their profile get:

- **Your turn**, when it's their roll in an online room and the game isn't open on screen.
- **Ali invited you**, when a friend invites them to a room or a tournament.
- **Your match is ready**, when their next tournament match can be played.
- **Cup starts in 10 minutes**, when the organiser has set a start time.

How it works: the phone gives the app a push address, and `push_subscribe` saves it. When something happens, the database (`0017_push.sql`) sends the message to the `send-push` Edge Function, which signs it with your VAPID keys and delivers it. Until the steps below are done, the game works as before and simply sends nothing.

You do these steps once. Nothing here costs money on Supabase's free plan.

## 1. Run the database file

In the Supabase **SQL Editor**, run [`supabase/migrations/0017_push.sql`](../supabase/migrations/0017_push.sql) (after 0016). It turns on the `pg_net` and `pg_cron` extensions when it can. If the output says either one isn't available, open **Database > Extensions**, switch on **pg_net** and **pg_cron**, and run the file again.

## 2. Make the VAPID keys

On your computer, with Node installed:

```
npx web-push generate-vapid-keys
```

It prints a **Public Key** and a **Private Key**. Keep the private one secret.

## 3. Deploy the sending function

With the [Supabase CLI](https://supabase.com/docs/guides/cli) installed, in this repository's folder:

```
supabase login
supabase link --project-ref idbnrpfrdznyaiggncnx
supabase secrets set VAPID_PUBLIC_KEY=<public key> VAPID_PRIVATE_KEY=<private key> VAPID_SUBJECT=mailto:<your email> PUSH_HOOK_SECRET=<a long random password>
supabase functions deploy send-push --no-verify-jwt
```

`--no-verify-jwt` is needed because the database calls the function, not a signed-in player. The function checks `PUSH_HOOK_SECRET` instead, so nobody else can use it.

## 4. Tell the database where the function is

In the SQL Editor, with the same secret as step 3:

```sql
insert into private.push_config (id, function_url, hook_secret)
values (1, 'https://idbnrpfrdznyaiggncnx.supabase.co/functions/v1/send-push', '<the same PUSH_HOOK_SECRET>')
on conflict (id) do update set function_url = excluded.function_url, hook_secret = excluded.hook_secret;
```

## 5. Put the public key in the app

In [`js/config.js`](../js/config.js), paste the **public** key into `vapidPublicKey` and push the change. Only the public key goes here.

## 6. The Android app (Firebase)

The app from the store or the APK can't use the browser's way. Google delivers its notifications through Firebase Cloud Messaging, which is free. Browsers don't need this step.

1. Open the [Firebase console](https://console.firebase.google.com), and make a project (or open the one you have).
2. **Add app > Android**, with the package name `dev.fawadiqbal.game_night`. Skip the steps after that: the app needs no `google-services.json`, only four values from it.
3. Put these in the env JSON the app is built with (`PROD_ENV_JSON` in game-night-app's GitHub secrets). They aren't secret, every installed app holds them. All are under **Project settings > General**, and the sender ID under **Cloud Messaging**:
   `FIREBASE_API_KEY`, `FIREBASE_PROJECT_ID`, `FIREBASE_SENDER_ID`, `FIREBASE_ANDROID_APP_ID`.
4. **Project settings > Service accounts > Generate new private key** downloads a JSON file. This one **is** secret: anyone who has it can send notifications to your players. Put it straight into Supabase, and nowhere else: **Edge Functions > Secrets**, name `FIREBASE_SERVICE_ACCOUNT`, value the whole content of the file. Then delete the file.
5. Deploy the function again: `supabase functions deploy send-push --no-verify-jwt`.

The app saves a phone in the same `push_subscriptions` table, with the address `https://fcm.googleapis.com/v1/phones/<Firebase installation id>` and empty keys. Without the secret, phones are skipped and browsers get theirs as before.

## Try it

Open the game, go to your profile, and set **Notifications** to **On**. Allow notifications when the phone asks. Then have a friend invite you while the game is closed.

- **iPhone:** notifications work only in the installed app (iOS 16.4 or later). Add Game Night to the Home Screen from Safari's Share menu, open it from there, then switch Notifications on.
- **Android:** works in Chrome, installed or not.
- If nothing arrives, open **Edge Functions > send-push > Logs** in Supabase, and in the SQL Editor run `select * from net._http_response order by created desc limit 5;` to see the database's calls.

## Limits

- "Your turn" is sent at most once every 2 minutes per room, and is not shown while the game is open in front of the player.
- "Your match is ready" is sent at most once every 10 minutes per tournament, so a league draw doesn't send a dozen at once.
- Each player keeps up to 10 devices. Phones that uninstall the app are forgotten automatically.
