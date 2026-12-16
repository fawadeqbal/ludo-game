// Paste your Supabase project's URL and publishable (anon) key here.
// Find them in Supabase: Project Settings > API (or "Connect").
// Both are safe to publish: the database only allows what its row level security and functions allow.
window.GAME_NIGHT_CONFIG = {
  supabaseUrl: 'https://idbnrpfrdznyaiggncnx.supabase.co',
  supabaseKey: 'sb_publishable_XWEDOcY4Pe3V3bwyf0hYlA_fxViGRjw',
  // Digits in the sign-in code: match Supabase > Authentication > Sign In / Providers > Email > Email OTP Length.
  otpLength: 6,
  // Push notifications: paste the PUBLIC VAPID key here (docs/push-notifications.md). Never the private one.
  // Website for shared links (invites, tournaments, clubs, scorecards). Their previews show who sent them.
  // Leave empty to share links straight to the game instead.
  siteUrl: 'https://play.fawadiqbal.dev',
  vapidPublicKey: 'BKRDMOuBifWC5Hk7OTTAvpdMCZ2cBMJ5-YHoIbOJ9iiQ0q4wiCKnRANUawOP4N81exlr5TY3K1MwhDW4f6LMslA'
};
