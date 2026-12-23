// Sends Game Night's push notifications. The database calls this (see 0017_push.sql) with the
// message and the phones and browsers to send it to; this function hands it to Firebase (phones.ts).
//
// Deploy: supabase functions deploy send-push --no-verify-jwt
// Secrets: PUSH_HOOK_SECRET, and FIREBASE_SERVICE_ACCOUNT (the service account's JSON file)
// The database proves it's the caller with the x-hook-secret header, so the function needs no sign-in.
import { createClient } from 'npm:@supabase/supabase-js@2';
import { PHONES, phoneSender } from './phones.ts';

const secret = Deno.env.get('PUSH_HOOK_SECRET') ?? '';
const send = phoneSender(Deno.env.get('FIREBASE_SERVICE_ACCOUNT'));

type Sub = { endpoint: string };

Deno.serve(async (req) => {
  if (req.method !== 'POST') return new Response('Use POST', { status: 405 });
  if (!secret || req.headers.get('x-hook-secret') !== secret) return new Response('Not allowed', { status: 401 });
  let msg: { title?: string; body?: string; url?: string; tag?: string; subscriptions?: Sub[] };
  try { msg = await req.json(); } catch { return new Response('Bad JSON', { status: 400 }); }
  const subs = (msg.subscriptions ?? []).filter((s) => s?.endpoint?.startsWith('https://')).slice(0, 200);
  const message = { title: msg.title ?? 'Game Night', body: msg.body ?? '', url: msg.url ?? '#/', tag: msg.tag ?? 'gn' };

  const gone: string[] = [];
  let sent = 0;
  await Promise.all(subs.map(async (s) => {
    try {
      // Any other address is a browser from before Firebase. It gets a new one when the game is next opened there.
      const outcome = s.endpoint.startsWith(PHONES) ? await send?.(s.endpoint, message) : 'gone';
      if (outcome === 'sent') sent++;
      if (outcome === 'gone') gone.push(s.endpoint);
    } catch (e) {
      console.error('push failed', (e as Error).message);
    }
  }));

  // Forget phones that no longer take notifications.
  if (gone.length) {
    const url = Deno.env.get('SUPABASE_URL'), key = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY');
    if (url && key) await createClient(url, key).from('push_subscriptions').delete().in('endpoint', gone);
  }
  return Response.json({ sent, removed: gone.length });
});
