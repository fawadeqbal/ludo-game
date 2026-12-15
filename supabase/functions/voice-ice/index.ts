// Gives a signed-in player the connection servers for live voice: STUN, and Cloudflare's TURN relay
// with a short-lived user name and password. The relay is what makes voice work when one phone is on
// mobile data (carriers put phones behind NAT that blocks direct phone-to-phone audio).
//
// Deploy: supabase functions deploy voice-ice --no-verify-jwt   (the function checks the sign-in itself)
// Secrets: CF_TURN_KEY_ID, CF_TURN_KEY_API_TOKEN   (Cloudflare dashboard > Realtime > TURN Server > Create)
// See docs/voice-relay.md. Without the secrets it answers 503 and the app falls back to public.voice_ice().
import { createClient } from 'npm:@supabase/supabase-js@2';

const keyId = Deno.env.get('CF_TURN_KEY_ID') ?? '';
const keyToken = Deno.env.get('CF_TURN_KEY_API_TOKEN') ?? '';
const TTL = 6 * 3600;   // seconds; the app fetches new ones every 4 hours
const cors = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, GET, OPTIONS',
};
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...cors, 'Content-Type': 'application/json', 'Cache-Control': 'no-store' } });

const sb = createClient(Deno.env.get('SUPABASE_URL') ?? '', Deno.env.get('SUPABASE_ANON_KEY') ?? '', { auth: { persistSession: false } });

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: cors });
  const token = (req.headers.get('Authorization') ?? '').replace(/^Bearer\s+/i, '');
  if (!token) return json({ error: 'Sign in first' }, 401);
  const { data: u, error: uerr } = await sb.auth.getUser(token);
  if (uerr || !u?.user) return json({ error: 'Sign in first' }, 401);
  if (!keyId || !keyToken) return json({ error: 'Relay not set up' }, 503);

  try {
    const r = await fetch(`https://rtc.live.cloudflare.com/v1/turn/keys/${keyId}/credentials/generate-ice-servers`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${keyToken}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ ttl: TTL, customIdentifier: u.user.id.replace(/-/g, '').slice(0, 32) }),
      signal: AbortSignal.timeout(6000),
    });
    if (!r.ok) return json({ error: `Relay answered ${r.status}` }, 502);
    const out = await r.json();
    const list = Array.isArray(out?.iceServers) ? out.iceServers : out?.iceServers ? [out.iceServers] : [];
    // Browsers refuse port 53, and an entry they refuse can stall the whole connection: leave those out.
    const ice = list
      .map((s: { urls: string | string[]; username?: string; credential?: string }) => ({
        ...s, urls: (Array.isArray(s.urls) ? s.urls : [s.urls]).filter((x) => typeof x === 'string' && !/:53(\?|$)/.test(x)),
      }))
      .filter((s: { urls: string[] }) => s.urls.length);
    if (!ice.length) return json({ error: 'Relay gave no servers' }, 502);
    return json(ice);
  } catch (e) {
    return json({ error: 'Relay unreachable: ' + String(e) }, 502);
  }
});
