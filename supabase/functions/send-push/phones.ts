// Notifications through Firebase Cloud Messaging (HTTP v1), for the Android app and for browsers.
// Each saves itself in push_subscriptions as PHONES + what Firebase knows it by: a browser its
// installation id, an Android phone its token.

export const PHONES = 'https://fcm.googleapis.com/v1/phones/';

export type Message = { title: string; body: string; url: string; tag: string };
export type Outcome = 'sent' | 'gone' | 'failed';
type Account = { project_id: string; client_email: string; private_key: string };

const TOKENS = 'https://oauth2.googleapis.com/token';
const PATIENCE = 8000;

const BRAND = 'Game Night';

/** Every notification is titled with the game's name, and says below it what happened. */
const branded = ({ title, body }: Message) => {
  const news = [title.trim(), body.trim()].filter((part) => part && part !== BRAND);
  return { title: BRAND, body: news.join(/[.!?:…۔؟]$/.test(news[0] ?? '') ? ' ' : '. ') };
};

const base64url = (bytes: Uint8Array) =>
  btoa(String.fromCharCode(...bytes)).replaceAll('+', '-').replaceAll('/', '_').replaceAll('=', '');

/** What sends to phones, from the service account's JSON file. Null without one, and then nothing is sent. */
export function phoneSender(json: string | undefined, call: typeof fetch = fetch) {
  if (!json) return null;
  let account: Account;
  try { account = JSON.parse(json); } catch { console.error('FIREBASE_SERVICE_ACCOUNT is not JSON'); return null; }

  let pass: Promise<string> | null = null, passEnds = 0;

  /** Google's pass for this account. It lasts an hour, and is asked for again five minutes before. */
  async function newPass() {
    const now = Math.floor(Date.now() / 1000), text = new TextEncoder();
    const part = (value: unknown) => base64url(text.encode(JSON.stringify(value)));
    const claims = `${part({ alg: 'RS256', typ: 'JWT' })}.${part({
      iss: account.client_email, scope: 'https://www.googleapis.com/auth/firebase.messaging', aud: TOKENS, iat: now, exp: now + 3600,
    })}`;
    const der = Uint8Array.from(atob(account.private_key.replace(/-----[^-]+-----|\s/g, '')), (c) => c.charCodeAt(0));
    const algorithm = { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' };
    const key = await crypto.subtle.importKey('pkcs8', der, algorithm, false, ['sign']);
    const signature = new Uint8Array(await crypto.subtle.sign(algorithm, key, text.encode(claims)));
    const res = await call(TOKENS, {
      method: 'POST',
      body: new URLSearchParams({ grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer', assertion: `${claims}.${base64url(signature)}` }),
      signal: AbortSignal.timeout(PATIENCE),
    });
    if (!res.ok) throw new Error(`Google refused the service account (${res.status})`);
    return (await res.json()).access_token as string;
  }

  function currentPass() {
    if (!pass || Date.now() > passEnds) {
      passEnds = Date.now() + 55 * 60_000;
      pass = newPass().catch((e) => { pass = null; throw e; });
    }
    return pass;
  }

  return async (endpoint: string, message: Message): Promise<Outcome> => {
    const { url, tag } = message;
    const res = await call(`https://fcm.googleapis.com/v1/projects/${account.project_id}/messages:send`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${await currentPass()}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        message: {
          // A browser's installation id, or an Android phone's token: `token` takes both, `fid` only the first.
          token: endpoint.slice(PHONES.length),
          notification: branded(message),
          data: { url, tag },
          // The channel is made by the app's MainActivity.
          android: { priority: 'HIGH', ttl: '600s', notification: { channel_id: 'game', tag } },
          // A browser's service worker shows it, with what is above.
          webpush: { headers: { TTL: '600', Urgency: 'high' } },
        },
      }),
      signal: AbortSignal.timeout(PATIENCE),
    });
    if (res.ok) { await res.body?.cancel(); return 'sent'; }
    const answer = await res.text();
    // The app was removed, or signed out. Any other 404 is a wrong project, and then no phone may be forgotten.
    if (res.status === 404 && answer.includes('UNREGISTERED')) return 'gone';
    console.error('phone push failed', res.status, answer.slice(0, 300));
    return 'failed';
  };
}
