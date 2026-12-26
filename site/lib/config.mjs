// Addresses the website needs. Set them as environment variables on Vercel to change them;
// the defaults are the live game and its Supabase project (the same public values as js/config.js).
const env = (typeof process !== 'undefined' && process.env) || {};

const trim = s => String(s || '').replace(/\/+$/, '');

// The game itself (the Flutter app's web build, on Vercel). Every Play now button goes here.
export const GAME_URL = trim(env.GAME_URL || 'https://gamenight.fawadiqbal.dev') + '/';

// This website's own address: SITE_URL if set; on Vercel, play.fawadiqbal.dev for production and the preview's own address otherwise.
export const SITE_URL = trim(env.SITE_URL || (env.VERCEL_ENV === 'production' ? 'https://play.fawadiqbal.dev'
  : env.VERCEL_URL ? 'https://' + env.VERCEL_URL : 'http://localhost:3000'));

// Read-only: the publishable key only lets the site call link_preview() (supabase/migrations/0050_link_previews.sql).
export const SUPABASE_URL = trim(env.SUPABASE_URL || 'https://idbnrpfrdznyaiggncnx.supabase.co');
export const SUPABASE_KEY = env.SUPABASE_KEY || 'sb_publishable_XWEDOcY4Pe3V3bwyf0hYlA_fxViGRjw';

// Search consoles: set these on Vercel to the code each one gives you, and the site carries the tag that proves it's yours.
export const VERIFY = {google: env.GOOGLE_SITE_VERIFICATION || '', bing: env.BING_SITE_VERIFICATION || ''};

export const BRAND = {
  name: 'Game Night',
  by: 'Fawad Iqbal',
  // Email shown on the privacy, terms and delete-account pages. Set CONTACT_EMAIL on Vercel or fill it in here.
  contact: process.env.CONTACT_EMAIL || 'fawadeqbal@gmail.com',
  red: '#9b1b2e',   // until the theme (lib/theme.mjs) has loaded
  redDeep: '#5c0d1a',
  gold: '#ffd35c',
  cream: '#fffaf0'
};

// Where a link in the game lives, by the kind of thing it opens.
export const gameLink = (hash = '') => GAME_URL + (hash ? '#/' + hash.replace(/^#?\/?/, '') : '');
