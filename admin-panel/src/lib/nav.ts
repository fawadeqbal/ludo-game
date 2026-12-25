import { BellRing, Dices, Globe, Bug, CalendarDays, Languages, Megaphone, ToggleRight, DoorOpen, FileClock, Flag, Gift, MessagesSquare, HandCoins, LayoutDashboard, LifeBuoy, Medal, Palette, Shield, ShieldCheck, Smartphone, Store, Swords, Target, UserCog, UserRound, Users, UsersRound, type LucideIcon } from "lucide-react";

import { P, type Permission } from "./permissions";

export interface NavItem {
  href: string;
  label: string;
  icon: LucideIcon;
  /** Shown only with this permission. */
  permission: Permission;
  /** Key into the sidebar's badge counts. */
  badge?: "errorsDay" | "reportsOpen" | "roomsPlaying" | "ticketsWaiting";
  /** Also active for these path prefixes. */
  match?: string[];
}

export interface NavGroup {
  label: string;
  items: NavItem[];
}

/**
 * The menu, as data. A new screen = one entry here + its route; the sidebar,
 * command palette and permission filtering pick it up automatically.
 */
export const NAV: NavGroup[] = [
  {
    label: "Overview",
    items: [
      { href: "/", label: "Dashboard", icon: LayoutDashboard, permission: P.DashboardView },
      { href: "/website", label: "Website", icon: Globe, permission: P.DashboardView },
      { href: "/website/team", label: "Website team", icon: UsersRound, permission: P.ContentEdit },
    ],
  },
  {
    label: "Players",
    items: [
      { href: "/players", label: "Players", icon: Users, permission: P.PlayersView, match: ["/players/view"] },
      { href: "/players/devices", label: "Devices", icon: Smartphone, permission: P.PlayersView },
    ],
  },
  {
    label: "Support",
    items: [{ href: "/support", label: "Tickets", icon: LifeBuoy, permission: P.TicketsView, badge: "ticketsWaiting", match: ["/support/view"] }],
  },
  {
    label: "Moderation",
    items: [
      { href: "/moderation", label: "Reports", icon: Flag, permission: P.ModerationView, badge: "reportsOpen" },
      { href: "/moderation/chat", label: "Chat", icon: MessagesSquare, permission: P.ModerationView },
    ],
  },
  {
    label: "Economy",
    items: [
      { href: "/economy", label: "Rewards and prices", icon: HandCoins, permission: P.EconomyView },
      { href: "/economy/calendar", label: "Monthly calendar", icon: CalendarDays, permission: P.EconomyView },
      { href: "/economy/looks", label: "Shop looks", icon: Palette, permission: P.EconomyView },
      { href: "/economy/store", label: "Store offers", icon: Store, permission: P.EconomyView },
      { href: "/economy/boxes", label: "Lucky boxes", icon: Gift, permission: P.EconomyView },
      { href: "/economy/activities", label: "Activities", icon: Target, permission: P.EconomyView },
    ],
  },
  {
    label: "Competitive",
    items: [
      { href: "/competitive", label: "Seasons", icon: Medal, permission: P.CompetitiveView },
      { href: "/competitive/tournaments", label: "Tournaments", icon: Swords, permission: P.CompetitiveView, match: ["/competitive/tournaments/view"] },
      { href: "/competitive/clubs", label: "Clubs", icon: Shield, permission: P.CompetitiveView, match: ["/competitive/clubs/view"] },
    ],
  },
  {
    label: "App",
    items: [
      { href: "/app", label: "Switches and maintenance", icon: ToggleRight, permission: P.OpsSettings },
      { href: "/games", label: "Games and tables", icon: Dices, permission: P.OpsSettings },
      { href: "/app/announcements", label: "Announcements", icon: Megaphone, permission: P.ContentEdit },
      { href: "/app/push", label: "Push notifications", icon: BellRing, permission: P.OpsPush },
      { href: "/app/text", label: "App text", icon: Languages, permission: P.ContentEdit },
    ],
  },
  {
    label: "Operations",
    items: [
      { href: "/rooms", label: "Live rooms", icon: DoorOpen, permission: P.OpsLive, badge: "roomsPlaying", match: ["/rooms/view"] },
      { href: "/errors", label: "Crash reports", icon: Bug, permission: P.OpsErrors, badge: "errorsDay", match: ["/errors/view"] },
    ],
  },
  {
    label: "Team",
    items: [
      { href: "/team", label: "Staff", icon: UserCog, permission: P.StaffView, match: ["/team/member"] },
      { href: "/team/roles", label: "Roles", icon: ShieldCheck, permission: P.StaffView },
      { href: "/audit", label: "Audit log", icon: FileClock, permission: P.AuditView },
    ],
  },
];

export const ACCOUNT_ITEM = { href: "/account", label: "Your account", icon: UserRound };

/** Paths are compared without the trailing slash that the static build adds. */
export const normalize = (pathname: string) => (pathname.length > 1 ? pathname.replace(/\/+$/, "") : pathname);

export function isActive(rawPath: string, item: NavItem): boolean {
  const pathname = normalize(rawPath);
  if (item.href === "/") return pathname === "/";
  if (pathname === item.href) return true;
  // Most specific match wins: /team shouldn't light up on /team/roles.
  const deeper = NAV.flatMap((g) => g.items).some((o) => o.href !== item.href && o.href.startsWith(item.href) && pathname.startsWith(o.href));
  if (deeper && !(item.match ?? []).some((m) => pathname.startsWith(m))) return false;
  return pathname.startsWith(`${item.href}/`) || (item.match ?? []).some((m) => pathname.startsWith(m));
}
