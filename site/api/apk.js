// GET /get/android/ and /get/iphone/: sends the visitor to the newest APK or iPhone file, or to the download page when
// there is none yet. Every download button and QR code points here, so changing the link in the admin panel changes them all.
import {getApps} from '../lib/app.mjs';

export default async function handler(req, res) {
  const iphone = new URL(req.url, 'http://x').searchParams.get('os') === 'iphone';
  const apps = await getApps(), app = iphone ? apps.iphone : apps.android;
  res.statusCode = 302;
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('X-Robots-Tag', 'noindex');
  res.setHeader('Location', app ? app.url : iphone ? '/download/#home-screen' : '/download/');
  res.end();
}
