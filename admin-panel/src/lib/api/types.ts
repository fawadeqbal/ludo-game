import type { SiteBoard, SiteMode } from "@/features/website/theme";
import type { Permission } from "@/lib/permissions";

/**
 * Shapes returned by the database's admin_* functions, one section per area.
 * Keep in step with supabase/migrations/004x_admin_*.sql.
 */

export interface Page<T> {
  items: T[];
  nextCursor: string | null;
}

// ── auth & team ───────────────────────────────────────────────────────────

export interface RoleRef {
  id: string;
  key: string;
  name: string;
}

export interface Me {
  id: string;
  email: string;
  name: string;
  avatarPath: string | null;
  role: RoleRef;
  permissions: Permission[];
  twoFactorEnabled: boolean;
  /** The panel requires 2FA for every staff member. */
  twoFactorRequired: boolean;
  /** Required, but this account has no authenticator yet. */
  twoFactorSetupRequired: boolean;
  /** This account has an authenticator; this sign-in hasn't used it yet. */
  twoFactorChallengeRequired: boolean;
  lastLoginAt: string | null;
  createdAt: string;
}

export type StaffStatus = "ACTIVE" | "DISABLED";

export interface Staff {
  id: string;
  email: string;
  name: string;
  avatarPath: string | null;
  status: StaffStatus;
  role: RoleRef;
  twoFactorEnabled: boolean;
  /** Last time they opened the panel. */
  lastLoginAt: string | null;
  /** Last sign-in to their account (game or panel). */
  lastSignInAt: string | null;
  createdAt: string;
  addedBy: { id: string; name: string } | null;
}

export interface Role {
  id: string;
  key: string;
  name: string;
  description: string;
  permissions: Permission[];
  allPermissions: boolean;
  system: boolean;
  staffCount: number;
  updatedAt: string;
}

export interface PermissionGroup {
  key: string;
  label: string;
  permissions: { key: Permission; label: string; description: string; sensitive?: boolean }[];
}

export interface AuditEntry {
  id: string;
  at: string;
  actorId: string | null;
  actorName: string;
  action: string;
  targetType: string | null;
  targetId: string | null;
  summary: string;
  reason: string | null;
  details: unknown;
}

export interface SecuritySettings {
  require2fa: boolean;
  updatedAt: string;
}

// ── dashboard ─────────────────────────────────────────────────────────────

export interface DashboardKpis {
  /** Games finished. */
  games: number;
  /** Players who finished a game, per day on average. */
  active: number;
  /** Different players who finished a game in the window. */
  players: number;
  /** New Game Night accounts. */
  signups: number;
  /** New players who finished a game the day after they joined… */
  cameBack: number;
  /** …out of the new players whose next day has started. */
  cameBackEligible: number;
}

export interface Dashboard {
  generatedAt: string;
  days: number;
  current: DashboardKpis;
  previous: DashboardKpis;
  daily: { day: string; games: number; active: number; signups: number }[];
  live: { online: number; playingNow: number; lobbiesNow: number; staffOnline: number };
  totals: { players: number; guests: number; coins: number; gems: number; clubs: number; tournamentsOpen: number };
  errorsDay: number;
  byGame: { game: string; games: number }[];
  recentGames: { id: string; game: string; roomName: string | null; finishedAt: string; players: number; winners: string[] | null }[];
  newPlayers: { id: string; name: string; avatarPath: string | null; createdAt: string }[];
}

// ── players ───────────────────────────────────────────────────────────────

export interface PlayerRow {
  id: string;
  name: string;
  friendCode: string | null;
  avatarPath: string | null;
  /** Masked ("fa***@gmail.com") without the e-mail permission; null for guests. */
  email: string | null;
  guest: boolean;
  /** One of the game's bots. Missing until 0042 is run. */
  bot?: boolean;
  createdAt: string;
  lastSeenAt: string | null;
  online: boolean;
  /** null without the wallet permission. */
  coins: number | null;
  gems: number | null;
  level: number;
  games: number;
  wins: number;
  bannedUntil: string | null;
  mutedUntil: string | null;
}

export interface PlayerDetail extends PlayerRow {
  lastSignInAt: string | null;
  bannedReason: string | null;
  mute: { until: string; reason: string | null; at: string; by: string } | null;
  isStaff: boolean;
  xp: number;
  streak: number;
  bestStreak: number;
  lastClaim: string | null;
  watchable: boolean;
  equipped: { dice: string; theme: string; frame: string; title: string };
  /** "kind:id" looks bought or given. null without the wallet permission. */
  owned: string[] | null;
  items: Record<string, number> | null;
  boostGames: number | null;
  stash: { count: number; coins: number; gems: number } | null;
  season: { season: string; points: number; games: number; wins: number } | null;
  club: { id: string; name: string; tag: string; role: string; joinedAt: string } | null;
  invitedBy: { id: string; name: string; avatarPath: string | null } | null;
  counts: { friends: number; invited: number; tournaments: number; notes: number; chat: number; pushDevices: number; sessions: number };
}

export interface PlayerGame {
  id: string;
  game: string;
  roomName: string;
  roomCode: string;
  finishedAt: string;
  startedAt: string | null;
  players: number;
  rank: number;
  score: number;
  forfeit: boolean;
  others: { id: string; name: string; rank: number }[];
}

export interface WalletEntry {
  id: number;
  at: string;
  coins: number;
  gems: number;
  coinsAfter: number;
  gemsAfter: number;
  why: string;
}

/** A phone the app told about itself (0081). */
export interface Device {
  installId: string;
  platform: "android" | "ios";
  brand: string | null;
  model: string | null;
  os: string | null;
  version: string | null;
  build: string | null;
  language: string | null;
  zone: string | null;
  screen: string | null;
  /** MB. */
  memory: number | null;
  tablet: boolean;
  emulator: boolean;
  firstSeen: string;
  lastSeen: string;
  /** Other players on the same phone. */
  others: number;
}

export interface DeviceRow extends Device {
  player: { id: string; name: string; avatarPath: string | null };
}

export interface PlayerDevices {
  phones: Device[];
  browsers: { userAgent: string; signedInAt: string; lastUsedAt: string }[];
}

export interface DevicesOverview {
  phones: number;
  players: number;
  new: number;
  today: number;
  splits: Partial<Record<"platforms" | "systems" | "versions" | "models" | "languages" | "memory", { name: string; phones: number }[]>>;
}

export interface PlayerFriend {
  id: string;
  name: string;
  avatarPath: string | null;
  status: "accepted" | "pending";
  direction: "sent" | "received";
  since: string;
  lastSeenAt: string | null;
}

export interface ChatLine {
  id: number;
  at: string;
  kind: "text" | "emote" | "sticker";
  body: string;
  roomId: string;
  roomCode: string | null;
  roomName: string | null;
}

export interface PlayerNote {
  id: number;
  body: string;
  authorId: string | null;
  authorName: string;
  createdAt: string;
  mine: boolean;
}

export interface ItemCatalog {
  items: string[];
  looks: { kind: string; id: string; price: number | null; level: number | null; need: string | null }[];
}

/** Website visits (admin_site_analytics, migration 0051). */
export interface SiteTotals {
  /** Different browsers (one person on two devices counts twice). */
  visitors: number;
  /** One browser, ending after 30 idle minutes. */
  visits: number;
  pageViews: number;
  /** Read 2+ pages, stayed 10+ seconds or pressed Play. */
  engaged: number;
  /** Visits that pressed a Play button into the game. */
  clicked: number;
  clicks: number;
  /** Saw one page and left without pressing Play. */
  bounced: number;
  /** App downloads, and the visits they came from. Missing until migration 0077 has run. */
  downloads?: number;
  downloaded?: number;
  medianSeconds: number;
}
type SiteNamed = { name: string; visitors: number };
/** The Android app on the website (admin_site_app, 0077). buttons: which download buttons got pressed, and on which page. */
export interface SiteApp {
  on: boolean;
  url: string | null;
  version: string | null;
  updatedAt: string;
  updatedBy: string | null;
  buttons: { button: string; path: string; downloads: number; visits: number }[];
}

/** The website's theme (admin_site_theme, 0088). Never changed yet: updatedAt is null. */
export interface SiteTheme {
  board: SiteBoard;
  mode: SiteMode;
  updatedAt: string | null;
  updatedBy: string | null;
}

/** Someone on the website's team page (admin_site_team, 0086). `photo` is a file in Storage > team. */
export interface SiteMember {
  id: string;
  slug: string;
  name: string;
  role: string;
  intro: string;
  bio: string;
  links: { label: string; url: string }[];
  support: boolean;
  photo: string | null;
  published: boolean;
  sort: number;
  updatedAt: string;
  updatedBy: string | null;
}

export interface SiteAnalytics {
  days: number;
  generatedAt: string;
  totals: SiteTotals;
  previous: SiteTotals;
  daily: { day: string; visitors: number; visits: number; clicked: number }[];
  sources: { source: string; medium: string; visitors: number; visits: number; engaged: number; clicked: number }[];
  campaigns: { campaign: string; source: string; visits: number; clicked: number }[];
  landing: { path: string; visits: number; clicked: number; bounced: number }[];
  pages: { path: string; views: number; visits: number }[];
  buttons: { button: string; target: string | null; clicks: number; visits: number }[];
  countries: { country: string; visitors: number; visits: number }[];
  cities: { city: string; region: string | null; country: string | null; visitors: number }[];
  devices: { device: SiteNamed[]; os: SiteNamed[]; browser: SiteNamed[]; lang: SiteNamed[] };
  live: {
    now: number;
    recent: { at: string; startedAt: string; country: string | null; region: string | null; city: string | null; source: string; path: string; device: string; os: string; browser: string; pages: number; seconds: number; button: string | null; did: "clicked" | "reading" | "left" }[];
  };
}
