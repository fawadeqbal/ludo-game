// Sends Game Night's push notifications. The database calls this (see 0017_push.sql) with the
// message and the phones to send it to; this function signs each one with the VAPID keys.
// Phones with the Android app get theirs through Firebase (phones.ts).
//
// Deploy: supabase functions deploy send-push --no-verify-jwt
// Secrets: VAPID_PUBLIC_KEY, VAPID_PRIVATE_KEY, VAPID_SUBJECT (mailto:you@example.com), PUSH_HOOK_SECRET,
//   and for the Android app FIREBASE_SERVICE_ACCOUNT (the service account's JSON file)
// The database proves it's the caller with the x-hook-secret header, so the function needs no sign-in.
import webpush from 'npm:web-push@3.6.7';
import { createClient } from 'npm:@supabase/supabase-js@2';
import { PHONES, phoneSender } from './phones.ts';

const pub = Deno.env.get('VAPID_PUBLIC_KEY') ?? '';
const priv = Deno.env.get('VAPID_PRIVATE_KEY') ?? '';
const subject = Deno.env.get('VAPID_SUBJECT') ?? 'mailto:admin@example.com';
const secret = Deno.env.get('PUSH_HOOK_SECRET') ?? '';
webpush.setVapidDetails(subject, pub, priv);
const sendToPhone = phoneSender(Deno.env.get('FIREBASE_SERVICE_ACCOUNT'));

type Sub = { endpoint: string; keys: { p256dh: string; auth: string } };

Deno.serve(async (req) => {
  if (req.method !== 'POST') return new Response('Use POST', { status: 405 });
  if (!secret || req.headers.get('x-hook-secret') !== secret) return new Response('Not allowed', { status: 401 });
  let msg: { title?: string; body?: string; url?: string; tag?: string; subscriptions?: Sub[] };
  try { msg = await req.json(); } catch { return new Response('Bad JSON', { status: 400 }); }
  const subs = (msg.subscriptions ?? []).filter((s) => s?.endpoint?.startsWith('https://')).slice(0, 200);
  const message = { title: msg.title ?? 'Game Night', body: msg.body ?? '', url: msg.url ?? '#/', tag: msg.tag ?? 'gn' };
  const payload = JSON.stringify(message);

  const gone: string[] = [];
  let sent = 0;
  await Promise.all(subs.map(async (s) => {
    try {
      if (s.endpoint.startsWith(PHONES)) {
        const outcome = await sendToPhone?.(s.endpoint, message);
        if (outcome === 'sent') sent++;
        if (outcome === 'gone') gone.push(s.endpoint);
        return;
      }
      await webpush.sendNotification(s, payload, { TTL: 600, urgency: 'high' });
      sent++;
    } catch (e) {
      const code = (e as { statusCode?: number }).statusCode;
      if (code === 404 || code === 410) gone.push(s.endpoint); // the phone unsubscribed or the app was removed
      else console.error('push failed', code, (e as Error).message);
    }
  }));

  // Forget phones that no longer take notifications.
  if (gone.length) {
    const url = Deno.env.get('SUPABASE_URL'), key = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY');
    if (url && key) await createClient(url, key).from('push_subscriptions').delete().in('endpoint', gone);
  }
  return Response.json({ sent, removed: gone.length });
});
