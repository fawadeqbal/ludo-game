// Paste your Supabase project's URL and publishable (anon) key here.
// Find them in Supabase: Project Settings > API (or "Connect").
// Both are safe to publish: the database only allows what its row level security and functions allow.
window.GAME_NIGHT_CONFIG = {
  supabaseUrl: 'https://idbnrpfrdznyaiggncnx.supabase.co',
  supabaseKey: 'sb_publishable_XWEDOcY4Pe3V3bwyf0hYlA_fxViGRjw',
  // Digits in the sign-in code: match Supabase > Authentication > Sign In / Providers > Email > Email OTP Length.
  otpLength: 6,
  // Website for shared links (invites, tournaments, clubs, scorecards). Their previews show who sent them.
  // Leave empty to share links straight to the game instead.
  siteUrl: 'https://play.fawadiqbal.dev',
  // Push notifications, from the Firebase console (docs/push-notifications.md). All of it is safe to publish.
  // pushKey is the public key under Cloud Messaging > Web Push certificates.
  firebase: {
    apiKey: 'AIzaSyCO9bEBxecGNavM8mjiBE00mM_XQdBwtZo',
    projectId: 'game-night-fawad',
    messagingSenderId: '258256888342',
    appId: '1:258256888342:web:c4b8079d406ea9dfe70b37',
    pushKey: 'BK981n1-YopeoSjz3PU3Ss8Cbl21o8LAen-DFktx8yk7oq2M62wEsDi7VGFl25erLcLLabnORLpkFTFP0RpXv_Q'
  }
};
