"use client";

import { useQuery } from "@tanstack/react-query";

import { useCursorQuery } from "@/hooks/use-cursor-query";
import { rpc } from "@/lib/api/client";
import type { ChatLine, ItemCatalog, Page, PlayerDetail, PlayerFriend, PlayerGame, PlayerNote, PlayerRow, WalletEntry } from "@/lib/api/types";

export interface PlayerFilter {
  q: string;
  kind: string;
  state: string;
  sort: string;
  /** "1" to include the game's bots, which are hidden by default. */
  bots: string;
}

/** Query keys for players. Invalidate `playerKeys.all` after a write you can't pin down. */
export const playerKeys = {
  all: ["players"] as const,
  lists: () => ["players", "list"] as const,
  list: (f: PlayerFilter) => ["players", "list", f] as const,
  detail: (id: string) => ["players", "detail", id] as const,
  sub: (id: string, what: string) => ["players", "detail", id, what] as const,
  catalog: ["players", "catalog"] as const,
};

export const playerHref = (id: string) => `/players/view/?id=${id}`;

export function usePlayers(f: PlayerFilter, limit = 30) {
  return useCursorQuery<PlayerRow>(playerKeys.list(f), (cursor, signal) =>
    rpc<Page<PlayerRow>>("admin_players_list", { p_cursor: cursor ?? null, p_limit: limit, p_q: f.q, p_kind: f.kind, p_state: f.state, p_sort: f.sort || "newest", ...(f.bots === "1" ? { p_bots: true } : {}) }, { signal }),
  );
}

export const usePlayer = (id: string) => useQuery({ queryKey: playerKeys.detail(id), queryFn: ({ signal }) => rpc<PlayerDetail>("admin_player_get", { p_id: id }, { signal }), enabled: !!id });

const paged =
  <T,>(fn: string, what: string, limit: number) =>
  (id: string, enabled = true) =>
    useCursorQuery<T>(playerKeys.sub(id, what), (cursor, signal) => rpc<Page<T>>(fn, { p_id: id, p_cursor: cursor ?? null, p_limit: limit }, { signal }), { enabled });

export const usePlayerGames = paged<PlayerGame>("admin_player_games", "games", 25);
export const usePlayerWallet = paged<WalletEntry>("admin_player_wallet", "wallet", 30);
export const usePlayerChat = paged<ChatLine>("admin_player_chat", "chat", 30);

export const usePlayerFriends = (id: string, enabled = true) =>
  useQuery({ queryKey: playerKeys.sub(id, "friends"), queryFn: ({ signal }) => rpc<PlayerFriend[]>("admin_player_friends", { p_id: id }, { signal }), enabled });

export const usePlayerNotes = (id: string, enabled = true) =>
  useQuery({ queryKey: playerKeys.sub(id, "notes"), queryFn: ({ signal }) => rpc<PlayerNote[]>("admin_player_notes", { p_id: id }, { signal }), enabled });

export const useItemCatalog = (enabled = true) =>
  useQuery({ queryKey: playerKeys.catalog, queryFn: ({ signal }) => rpc<ItemCatalog>("admin_item_catalog", undefined, { signal }), staleTime: 10 * 60_000, enabled });
