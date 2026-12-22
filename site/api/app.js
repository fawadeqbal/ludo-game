// GET /api/app: is there an app to download for Android and for iPhone, and which version? The website's buttons and the admin panel read it.
import {getApps} from '../lib/app.mjs';

export default async function handler(req, res) {
  const {android, iphone} = await getApps(), show = app => app && {version: app.version, size: app.size, date: app.date};
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Cache-Control', 'public, max-age=0, s-maxage=60, stale-while-revalidate=300');
  res.end(JSON.stringify({android: show(android), iphone: show(iphone)}));
}
