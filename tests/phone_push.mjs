// Notifications for the Android app: what send-push asks Google for, with a made-up key and a stand-in for Google.
// Run: node --experimental-strip-types tests/phone_push.mjs
import assert from 'node:assert/strict';
import { createVerify, generateKeyPairSync } from 'node:crypto';
import { PHONES, phoneSender } from '../supabase/functions/send-push/phones.ts';

const { publicKey, privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
const account = { project_id: 'demo', client_email: 'push@demo.test', private_key: privateKey.export({ type: 'pkcs8', format: 'pem' }) };
const message = { title: 'Your turn', body: 'Roll the dice', url: '#/room/ABC', tag: 'turn:1' };

let answer = () => new Response('{}'), passes = 0;
const sent = [];
const google = async (url, options) => {
  if (url === 'https://oauth2.googleapis.com/token') {
    passes++;
    const [head, claims, signature] = options.body.get('assertion').split('.');
    assert(createVerify('RSA-SHA256').update(`${head}.${claims}`).verify(publicKey, signature, 'base64url'), 'signed with the key');
    const { iss, aud, scope, iat, exp } = JSON.parse(Buffer.from(claims, 'base64url'));
    assert.deepEqual({ iss, aud, scope, lasts: exp - iat }, {
      iss: account.client_email, aud: url, scope: 'https://www.googleapis.com/auth/firebase.messaging', lasts: 3600,
    });
    return Response.json({ access_token: 'pass' });
  }
  sent.push({ url, pass: options.headers.Authorization, ...JSON.parse(options.body) });
  return answer();
};

console.error = () => {};
assert.equal(phoneSender(undefined), null, 'no secret, no phones');
assert.equal(phoneSender('not json'), null);

const send = phoneSender(JSON.stringify(account), google);
assert.deepEqual(await Promise.all([send(PHONES + 'a', message), send(PHONES + 'b', message)]), ['sent', 'sent']);
assert.equal(passes, 1, 'one pass for all');
assert.deepEqual(sent[0], {
  url: 'https://fcm.googleapis.com/v1/projects/demo/messages:send',
  pass: 'Bearer pass',
  message: {
    token: 'a',
    notification: { title: 'Game Night', body: 'Your turn. Roll the dice' },
    data: { url: '#/room/ABC', tag: 'turn:1' },
    android: { priority: 'HIGH', ttl: '600s', notification: { channel_id: 'game', tag: 'turn:1' } },
    webpush: { headers: { TTL: '600', Urgency: 'high' } },
  },
});

const shown = async (title, body) => {
  await send(PHONES + 'a', { ...message, title, body });
  return sent.at(-1).message.notification.body;
};
assert.equal(await shown('Cup tonight!', 'Join now'), 'Cup tonight! Join now', 'no full stop after another mark');
assert.equal(await shown('Your turn', ''), 'Your turn');
assert.equal(await shown('Game Night', 'Hello'), 'Hello', 'the name only once');

answer = () => Response.json({ error: { code: 404, details: [{ errorCode: 'UNREGISTERED' }] } }, { status: 404 });
assert.equal(await send(PHONES + 'a', message), 'gone');
answer = () => Response.json({ error: { code: 404, message: 'No such project' } }, { status: 404 });
assert.equal(await send(PHONES + 'a', message), 'failed', 'a wrong project forgets nobody');
answer = () => new Response('busy', { status: 503 });
assert.equal(await send(PHONES + 'a', message), 'failed');

console.log('Phone notifications: all good');
