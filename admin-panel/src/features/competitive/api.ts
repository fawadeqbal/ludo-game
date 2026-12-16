"use client";

import { useQuery } from "@tanstack/react-query";

import { rpc } from "@/lib/api/client";

export type Tier = "bronze" | "silver" | "gold" | "diamond";
export const TIERS: Tier[] = ["bronze", "silver", "gold", "diamond"];
export const TIER_NAMES: Record<Tier, string> = { bronze: "Bronze", silver: "Silver", gold: "Gold", diamond: "Diamond" };
/** Points needed for each tier (private.tier_of in 0014). */
export const TIER_FROM: Record<Tier, number> = { bronze: 0, silver: 300, gold: 700, diamond: 1200 };

export interface SeasonSettings {
  minGames: number;
  carryPct: number;
  carryMax: number;
  topGems: [number, number, number];
  championGems: number;
  prizeFirstPct: number;
  rewards: Record<Tier, { coins: number; gems: number }>;
}

export interface Standing {
  place: number;
  userId: string;
  name: string;
  points: number;
  games: number;
  wins: number;
  best: number;
  tier: Tier;
}

export interface PastSeason {
  season: string;
  players: number;
  coins: number;
  gems: number;
  top: { place: number; userId: string; name: string; points: number }[];
}

export interface Seasons {
  season: string;
  endsOn: string;
  daysLeft: number;
  players: number;
  games: number;
  tiers: Partial<Record<Tier, number>>;
  standings: Standing[];
  settings: SeasonSettings;
  history: PastSeason[];
}

export type TournamentStatus = "registration" | "playing" | "finished";
export type TournamentFormat = "knockout" | "round_robin" | "league" | "clubs";

export interface TournamentRow {
  id: string;
  code: string;
  name: string;
  game: string;
  format: TournamentFormat | null;
  status: TournamentStatus;
  players: number;
  maxPlayers: number;
  fee: number;
  pot: number;
  rounds: number | null;
  hostId: string;
  hostName: string | null;
  championId: string | null;
  championName: string | null;
  clubA: string | null;
  clubB: string | null;
  createdAt: string;
  startsAt: string | null;
  startedAt: string | null;
  finishedAt: string | null;
}

export interface TournamentDetail extends TournamentRow {
  rules: Record<string, unknown>;
  entrants: { userId: string; name: string; outRound: number | null; paid: number; club: string | null; joinedAt: string }[];
  matches: {
    id: string;
    round: number;
    slot: number;
    p1Id: string | null;
    p1Name: string | null;
    p2Id: string | null;
    p2Name: string | null;
    p1Score: number | null;
    p2Score: number | null;
    winnerName: string | null;
    status: "waiting" | "ready" | "playing" | "done" | "bye";
    walkover: boolean | null;
    updatedAt: string;
  }[];
}

export interface ClubRow {
  id: string;
  code: string;
  name: string;
  tag: string;
  emblem: string;
  ownerId: string;
  ownerName: string | null;
  members: number;
  monthPoints: number;
  totalPoints: number;
  createdAt: string;
}

export interface ClubDetail extends ClubRow {
  members_list: { userId: string; name: string; role: "owner" | "member"; joinedAt: string; monthPoints: number; bot: boolean }[];
  months: { month: string; points: number; games: number }[];
  events: { id: string; code: string; name: string; status: TournamentStatus; createdAt: string }[];
}

export const compKeys = {
  seasons: ["competitive", "seasons"] as const,
  tournaments: ["competitive", "tournaments"] as const,
  tournament: (id: string) => ["competitive", "tournaments", id] as const,
  clubs: ["competitive", "clubs"] as const,
  club: (id: string) => ["competitive", "clubs", id] as const,
};

export const tournamentHref = (id: string) => `/competitive/tournaments/view/?id=${id}`;
export const clubHref = (id: string) => `/competitive/clubs/view/?id=${id}`;

export const useSeasons = () => useQuery({ queryKey: compKeys.seasons, queryFn: ({ signal }) => rpc<Seasons>("admin_seasons", undefined, { signal }) });

export const useTournaments = (f: { q: string; status: string; format: string }) =>
  useQuery({
    queryKey: [...compKeys.tournaments, f],
    queryFn: ({ signal }) => rpc<TournamentRow[]>("admin_tournaments_list", { p_q: f.q || null, p_status: f.status || null, p_format: f.format || null }, { signal }),
  });

export const useTournament = (id: string) => useQuery({ queryKey: compKeys.tournament(id), queryFn: ({ signal }) => rpc<TournamentDetail>("admin_tournament_get", { p_id: id }, { signal }), enabled: !!id });

export const useClubs = (f: { q: string; sort: string }) =>
  useQuery({ queryKey: [...compKeys.clubs, f], queryFn: ({ signal }) => rpc<ClubRow[]>("admin_clubs_list", { p_q: f.q || null, p_sort: f.sort || null }, { signal }) });

export const useClub = (id: string) => useQuery({ queryKey: compKeys.club(id), queryFn: ({ signal }) => rpc<ClubDetail>("admin_club_get", { p_id: id }, { signal }), enabled: !!id });

export const FORMAT_NAMES: Record<TournamentFormat, string> = { knockout: "Knockout", round_robin: "Everyone plays everyone", league: "League", clubs: "Club battle" };
export const formatName = (f: string | null) => FORMAT_NAMES[(f ?? "knockout") as TournamentFormat] ?? f ?? "Knockout";
export const STATUS_NAMES: Record<TournamentStatus, string> = { registration: "Open to join", playing: "Playing", finished: "Finished" };
export const STATUS_TONE = { registration: "primary", playing: "warn", finished: "ok" } as const;

/** "2026-12" → "December 2026". */
export const monthName = (m: string) => {
  const [y, mo] = m.split("-").map(Number);
  return y && mo ? new Date(Date.UTC(y, mo - 1, 1)).toLocaleString("en-US", { month: "long", year: "numeric", timeZone: "UTC" }) : m;
};
