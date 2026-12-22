// The download link: what visitors get for each kind of link, and when GitHub or the database is down.
import assert from 'node:assert/strict';
import {beforeEach, test} from 'node:test';

const LATEST = 'https://github.com/o/r/releases/latest', APK = 'https://github.com/o/r/releases/download/v1.2.0/app-release.apk';
const release = {tag_name: 'v1.2.0', published_at: '2026-12-20T10:00:00Z', assets: [{name: 'notes.txt', browser_download_url: 'x'}, {name: 'app-release.apk', size: 31457280, state: 'uploaded', browser_download_url: APK}]};
const NONE = {android: null, iphone: null};
let n = 0, github, config;
const fresh = () => import(`../lib/app.mjs?${++n}`);   // a new copy, so nothing is kept from the test before
const answer = v => { if (v instanceof Error) throw v; return typeof v === 'number' ? new Response('{}', {status: v}) : Response.json(v); };
globalThis.fetch = async url => answer(String(url).includes('api.github.com') ? github : config);
beforeEach(() => { github = [release]; config = {android: {url: LATEST, version: null, updatedAt: ''}}; });

test('switched off: no app', async () => { config = {android: null}; assert.deepEqual(await (await fresh()).getApps(), NONE); });
test('database down or not set up yet: no app', async () => { config = 404; assert.deepEqual(await (await fresh()).getApps(), NONE); });
test('a plain link is given as it is', async () => {
  config = {android: {url: 'https://example.com/a.apk', version: '1.0'}};
  assert.deepEqual((await (await fresh()).getApps()).android, {url: 'https://example.com/a.apk', version: '1.0', size: null, date: null});
});
test('a latest-release link gives the newest APK', async () => {
  assert.deepEqual((await (await fresh()).getApps()).android, {url: APK, version: '1.2.0', size: 31457280, date: '2026-12-20T10:00:00Z'});
});
test('no release yet, or one without an APK: no app', async () => {
  github = 404; assert.deepEqual(await (await fresh()).getApps(), NONE);
  github = [{...release, assets: []}]; assert.deepEqual(await (await fresh()).getApps(), NONE);
});
test('GitHub down: the release page itself, so the button still works', async () => {
  github = new Error('timeout'); assert.equal((await (await fresh()).getApps()).android.url, LATEST);
  github = 403; assert.equal((await (await fresh()).getApps()).android.url, LATEST);
});
test('the APK link redirects, or goes to the download page when there is no app', async () => {
  const go = async () => { const h = {}, res = {setHeader: (k, v) => { h[k] = v; }, end() {}}; await (await import(`../api/apk.js?${++n}`)).default({url: '/get/android/'}, res); return [res.statusCode, h.Location]; };
  config = 500; assert.deepEqual(await go(), [302, '/download/']);
});
test('the iPhone file: the newest one, also when a newer release has only the APK so far', async () => {
  const ipa = v => ({name: `game-night-${v}-1.ipa`, size: 9, state: 'uploaded', browser_download_url: `ipa-${v}`});
  assert.equal((await (await fresh()).getApps()).iphone, null);
  const old = {tag_name: 'v1.1.0', published_at: '2026-12-19T10:00:00Z', assets: [ipa('v1.1.0')]};
  github = [old, release, {...release, tag_name: 'v1.3.0', published_at: '2026-12-21T10:00:00Z', prerelease: true, assets: [ipa('v1.3.0')]}];
  const apps = await (await fresh()).getApps();
  assert.equal(apps.android.version, '1.2.0'); assert.equal(apps.iphone.version, '1.1.0'); assert.equal(apps.iphone.url, 'ipa-v1.1.0');
});
test('the iPhone link redirects to the file, or to the home screen steps', async () => {
  const go = async () => { const h = {}, res = {setHeader: (k, v) => { h[k] = v; }, end() {}}; await (await import(`../api/apk.js?${++n}`)).default({url: '/get/iphone/?os=iphone'}, res); return h.Location; };
  config = 500; assert.equal(await go(), '/download/#home-screen');
});
