// GET /get/android/: sends the visitor to the newest APK, or to the download page when there is no app yet.
// Every download button and QR code points here, so changing the link in the admin panel changes them all.
import {getApp} from '../lib/app.mjs';

export default async function handler(req, res) {
  const app = await getApp();
  res.statusCode = 302;
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('X-Robots-Tag', 'noindex');
  res.setHeader('Location', app ? app.url : '/download/');
  res.end();
}
