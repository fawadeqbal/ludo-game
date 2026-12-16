/**
 * Mirrors the database's permission keys (private.admin_catalog() in
 * supabase/migrations/0040_admin_core.sql). The panel uses them only to hide
 * what someone can't do — every admin_* function checks them again.
 */
export const P = {
  DashboardView: "dashboard.view",

  PlayersView: "players.view",
  PlayersPii: "players.pii",
  PlayersEdit: "players.edit",
  PlayersBan: "players.ban",

  WalletView: "wallet.view",
  WalletAdjust: "wallet.adjust",

  ModerationView: "moderation.view",
  ModerationResolve: "moderation.resolve",

  EconomyView: "economy.view",
  EconomyEdit: "economy.edit",

  CompetitiveView: "competitive.view",
  SeasonsEdit: "seasons.edit",
  TournamentsManage: "tournaments.manage",
  ClubsManage: "clubs.manage",

  ContentEdit: "content.edit",

  OpsLive: "ops.live",
  OpsSettings: "ops.settings",
  OpsPush: "ops.push",
  OpsErrors: "ops.errors",

  StaffView: "staff.view",
  StaffManage: "staff.manage",
  RolesManage: "roles.manage",

  AuditView: "audit.view",
} as const;

export type Permission = (typeof P)[keyof typeof P];
