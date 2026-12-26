/**
 * Mirrors the database's permission keys (private.admin_catalog() in
 * newest in supabase/migrations/0087_support_tickets.sql). The panel uses them only to hide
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

  TicketsView: "tickets.view",
  TicketsReply: "tickets.reply",
  TicketsAssign: "tickets.assign",
  TicketsClose: "tickets.close",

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
