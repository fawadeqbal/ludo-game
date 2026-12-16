"use client";

import { useQuery } from "@tanstack/react-query";

import { rpc } from "@/lib/api/client";

// ---------- switches and maintenance ----------
export interface Feature {
  key: string;
  name: string;
  on: boolean;
}

export interface AppControl {
  maintenance: boolean;
  maintenanceTitle: string;
  maintenanceMessage: string;
  maintenanceUntil: string | null;
  features: Feature[];
  updatedAt: string;
  updatedBy: string | null;
}

/** What each switch hides in the game, shown under its name. */
export const FEATURE_HELP: Record<string, string> = {
  tournaments: "Hides Tournaments. No new tournaments can be made; ones already running carry on.",
  clubs: "Hides Clubs. Nobody can make or join a club.",
  ranked: "Hides Ranked and the season ladder's Play button. No new ranked games.",
  quick: "Hides Quick match. No new quick-match searches.",
  open_rooms: "Hides the list of open rooms, and nobody can make a room public.",
  chat: "Players can't send chat messages in rooms. Old messages stay.",
  store: "Hides the Store. Nothing can be bought with coins or gems.",
  lucky: "Hides Lucky dice. No new plays.",
  boxes: "Lucky boxes can't be opened. Players keep the boxes they have.",
  calendar: "Hides the monthly calendar. No claims until it's back on.",
  invite: "Hides Invite friends. Invite codes can't be used.",
};

// ---------- announcements ----------
export type Tone = "info" | "good" | "warn";
export type AnnState = "live" | "scheduled" | "ended" | "off";

export interface Announcement {
  id: string;
  title: string;
  body: string;
  tone: Tone;
  ctaLabel: string | null;
  ctaHref: string | null;
  startsAt: string;
  endsAt: string | null;
  active: boolean;
  state: AnnState;
  createdAt: string;
  createdBy: string | null;
  updatedAt: string;
}

export const TONE_NAMES: Record<Tone, string> = { info: "News", good: "Celebration", warn: "Warning" };
export const TONE_ICON: Record<Tone, string> = { info: "📣", good: "🎉", warn: "⚠️" };
export const STATE_NAMES: Record<AnnState, string> = { live: "Showing", scheduled: "Scheduled", ended: "Ended", off: "Off" };
export const STATE_TONE = { live: "ok", scheduled: "info", ended: "neutral", off: "neutral" } as const;

/** Screens a button or a notification can open. */
export const SCREENS: { value: string; label: string }[] = [
  { value: "#/", label: "Home" },
  { value: "#/play", label: "Create a room" },
  { value: "#/quick", label: "Quick match" },
  { value: "#/ranked", label: "Ranked" },
  { value: "#/season", label: "Season standings" },
  { value: "#/tournaments", label: "Tournaments" },
  { value: "#/clubs", label: "Clubs" },
  { value: "#/open", label: "Open rooms" },
  { value: "#/activities", label: "Activities" },
  { value: "#/calendar", label: "Monthly calendar" },
  { value: "#/store", label: "Store" },
  { value: "#/shop", label: "Shop looks" },
  { value: "#/lucky", label: "Lucky dice" },
  { value: "#/stash", label: "Stash" },
  { value: "#/invite", label: "Invite friends" },
  { value: "#/leaderboard", label: "Leaderboard" },
  { value: "#/friends", label: "Friends" },
  { value: "#/cpu", label: "Vs computer" },
];
export const screenName = (h: string | null) => SCREENS.find((s) => s.value === h)?.label ?? h ?? "Home";

// ---------- app text ----------
export interface TextOverride {
  key: string;
  en: string | null;
  ur: string | null;
  updatedAt: string;
  updatedBy: string | null;
}

// ---------- push ----------
export type Audience = "all" | "active7" | "player";
export const AUDIENCE_NAMES: Record<Audience, string> = { all: "Everyone", active7: "Active in the last 7 days", player: "One player" };

export interface PushInfo {
  ready: boolean;
  all: number;
  active7: number;
  devices: number;
  history: { id: number; at: string; by: string | null; audience: Audience; title: string; body: string; url: string | null; players: number; devices: number }[];
}

export const appKeys = {
  all: ["app"] as const,
  control: ["app", "control"] as const,
  announcements: ["app", "announcements"] as const,
  text: ["app", "text"] as const,
  builtIn: ["app", "text", "built-in"] as const,
  push: ["app", "push"] as const,
};

export const useAppControl = () => useQuery({ queryKey: appKeys.control, queryFn: ({ signal }) => rpc<AppControl>("admin_app_control", {}, { signal }) });
export const useAnnouncements = () => useQuery({ queryKey: appKeys.announcements, queryFn: ({ signal }) => rpc<Announcement[]>("admin_announcements", {}, { signal }) });
export const useAppText = () => useQuery({ queryKey: appKeys.text, queryFn: ({ signal }) => rpc<TextOverride[]>("admin_app_text", {}, { signal }) });
export const usePushInfo = () => useQuery({ queryKey: appKeys.push, queryFn: ({ signal }) => rpc<PushInfo>("admin_push_info", {}, { signal }) });

/** The game's own lines and their Urdu, read from the game's js/i18n.js (no code is run). */
export function parseBuiltIn(src: string): { en: string; ur: string }[] {
  const start = src.indexOf("const UR = {");
  const end = src.indexOf("\n  };", start);
  if (start < 0 || end < 0) return [];
  const block = src.slice(start, end);
  const q = "'((?:[^'\\\\]|\\\\.)*)'";
  const re = new RegExp(`${q}\\s*:\\s*${q}`, "g");
  const un = (s: string) => s.replace(/\\(.)/g, "$1");
  const out: { en: string; ur: string }[] = [];
  const seen = new Set<string>();
  for (const m of block.matchAll(re)) {
    const en = un(m[1]);
    if (!seen.has(en)) {
      seen.add(en);
      out.push({ en, ur: un(m[2]) });
    }
  }
  return out;
}

/** Where the game lives: the panel is served from <game>/admin/. */
export const gameRoot = () => {
  if (typeof window === "undefined") return "/";
  const i = window.location.pathname.indexOf("/admin");
  return i >= 0 ? window.location.pathname.slice(0, i + 1) : "/";
};

export const useBuiltInText = () =>
  useQuery({
    queryKey: appKeys.builtIn,
    staleTime: 60 * 60 * 1000,
    retry: false,
    queryFn: async ({ signal }) => {
      const r = await fetch(`${gameRoot()}js/i18n.js`, { signal, cache: "no-cache" });
      if (!r.ok) throw new Error("Couldn't read the game's words");
      return parseBuiltIn(await r.text());
    },
  });

// ---------- dates in the boxes ----------
const pad = (n: number) => String(n).padStart(2, "0");
/** ISO → the value a datetime-local box shows (the admin's own clock). */
export const toLocalInput = (iso: string | null | undefined) => {
  if (!iso) return "";
  const d = new Date(iso);
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
};
export const fromLocalInput = (v: string) => (v ? new Date(v).toISOString() : null);
