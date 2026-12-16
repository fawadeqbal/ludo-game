"use client";

import { useQuery } from "@tanstack/react-query";

import { useCursorQuery } from "@/hooks/use-cursor-query";
import { rpc } from "@/lib/api/client";
import type { Page } from "@/lib/api/types";

// ---------- reports ----------
export type ReportReason = "cheating" | "abuse" | "name" | "photo" | "spam" | "other";
export type ReportStatus = "open" | "resolved" | "dismissed";

export const REASON_NAMES: Record<ReportReason, string> = {
  cheating: "Cheating",
  abuse: "Rude or abusive chat",
  name: "Bad name",
  photo: "Bad photo",
  spam: "Spam",
  other: "Something else",
};
export const REPORT_STATUS_NAMES: Record<ReportStatus, string> = { open: "Open", resolved: "Resolved", dismissed: "Dismissed" };
export const REPORT_STATUS_TONE = { open: "warn", resolved: "ok", dismissed: "neutral" } as const;

export interface Report {
  id: number;
  userId: string;
  name: string;
  reporterId: string | null;
  reporterName: string | null;
  reason: ReportReason;
  note: string | null;
  roomCode: string | null;
  status: ReportStatus;
  createdAt: string;
  handledBy: string | null;
  handledAt: string | null;
  handledNote: string | null;
  openOnPlayer: number;
  mutedUntil: string | null;
  bannedUntil: string | null;
}

export interface Reports {
  counts: { open: number; resolved: number; dismissed: number; today: number };
  rows: Report[];
}

// ---------- chat ----------
export interface ChatMessage {
  id: number;
  roomId: string;
  roomCode: string | null;
  roomName: string | null;
  game: string | null;
  userId: string;
  name: string;
  bot: boolean;
  kind: "text" | "emote" | "sticker";
  body: string;
  createdAt: string;
  mutedUntil: string | null;
}

// ---------- rooms ----------
export type RoomStatus = "lobby" | "playing" | "finished";
export type RoomKind = "casual" | "quick" | "ranked";

export const ROOM_STATUS_NAMES: Record<RoomStatus, string> = { lobby: "Waiting to start", playing: "Playing", finished: "Finished" };
export const ROOM_STATUS_TONE = { lobby: "primary", playing: "warn", finished: "ok" } as const;
export const ROOM_KIND_NAMES: Record<RoomKind | "tournament", string> = { casual: "Friends", quick: "Quick match", ranked: "Ranked", tournament: "Tournament match" };
export const roomKind = (r: { kind: RoomKind; tournament: boolean }) => ROOM_KIND_NAMES[r.tournament ? "tournament" : r.kind] ?? r.kind;

export interface RoomRow {
  id: string;
  code: string;
  name: string;
  game: string;
  kind: RoomKind;
  status: RoomStatus;
  isPublic: boolean;
  stake: number;
  pot: number;
  round: number;
  maxPlayers: number;
  players: number;
  bots: number;
  hostId: string;
  hostName: string;
  tournament: boolean;
  createdAt: string;
  updatedAt: string;
  turnDeadline: string | null;
}

export interface Rooms {
  counts: { lobby: number; playing: number; finished: number; staked: number; playersInGames: number };
  rows: RoomRow[];
}

export interface RoomDetail extends RoomRow {
  rules: Record<string, unknown>;
  turnSeat: number | null;
  players_list: { userId: string; name: string; seat: number; score: number; staked: number; bot: boolean; joinedAt: string }[];
  chat: { id: number; userId: string; name: string; kind: ChatMessage["kind"]; body: string; createdAt: string }[];
  events: { id: number; kind: string; round: number; name: string | null; at: string }[];
  eventCount: number;
}

// ---------- crash reports ----------
export interface ErrorGroup {
  key: string;
  message: string;
  source: string | null;
  line: number | null;
  count: number;
  players: number;
  first: string;
  last: string;
  versions: string[] | null;
}

export interface Errors {
  days: number;
  total: number;
  players: number;
  byDay: { day: string; count: number }[];
  versions: { version: string; count: number }[];
  groups: ErrorGroup[];
}

export interface ErrorGroupDetail extends Omit<ErrorGroup, "versions"> {
  occurrences: { id: number; at: string; userId: string | null; name: string | null; url: string | null; agent: string | null; version: string | null; col: number | null; stack: string | null }[];
}

export interface Badges {
  reportsOpen: number | null;
  errorsDay: number | null;
  roomsPlaying: number | null;
}

export const opsKeys = {
  reports: ["moderation", "reports"] as const,
  chat: ["moderation", "chat"] as const,
  rooms: ["ops", "rooms"] as const,
  room: (id: string) => ["ops", "rooms", id] as const,
  errors: ["ops", "errors"] as const,
  error: (key: string) => ["ops", "errors", key] as const,
  badges: ["ops", "badges"] as const,
};

export const roomHref = (id: string) => `/rooms/view/?id=${id}`;
export const errorHref = (key: string) => `/errors/view/?id=${key}`;

export const useReports = (f: { status: string; reason: string; q: string }) =>
  useQuery({
    queryKey: [...opsKeys.reports, f],
    queryFn: ({ signal }) => rpc<Reports>("admin_reports_list", { p_status: f.status || "open", p_reason: f.reason || null, p_q: f.q || null }, { signal }),
  });

export const useChat = (f: { q: string; room: string }) =>
  useCursorQuery<ChatMessage>([...opsKeys.chat, f], (cursor, signal) =>
    rpc<Page<ChatMessage>>("admin_chat_list", { p_q: f.q || null, p_room: f.room || null, p_cursor: cursor ?? null, p_limit: 100 }, { signal }),
  );

export const useRooms = (f: { status: string; game: string; kind: string; q: string }) =>
  useQuery({
    queryKey: [...opsKeys.rooms, f],
    queryFn: ({ signal }) => rpc<Rooms>("admin_rooms_list", { p_status: f.status || null, p_game: f.game || null, p_kind: f.kind || null, p_q: f.q || null }, { signal }),
    refetchInterval: 15_000,
  });

export const useRoom = (id: string) =>
  useQuery({ queryKey: opsKeys.room(id), queryFn: ({ signal }) => rpc<RoomDetail>("admin_room_get", { p_id: id }, { signal }), enabled: !!id, refetchInterval: 10_000, retry: false });

export const useErrors = (f: { days: number; q: string; version: string }) =>
  useQuery({ queryKey: [...opsKeys.errors, f], queryFn: ({ signal }) => rpc<Errors>("admin_errors", { p_days: f.days, p_q: f.q || null, p_version: f.version || null }, { signal }) });

export const useErrorGroup = (key: string) =>
  useQuery({ queryKey: opsKeys.error(key), queryFn: ({ signal }) => rpc<ErrorGroupDetail>("admin_error_group", { p_key: key }, { signal }), enabled: !!key });
