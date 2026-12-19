"use client";

import { useQuery } from "@tanstack/react-query";

import { rpc } from "@/lib/api/client";

/** Ways to start a game: friends' rooms, quick match, ranked, practice against the computer and tournaments. */
export type Mode = "room" | "quick" | "ranked" | "cpu" | "tournament";
export type Rules = Record<string, number | string | boolean>;

export interface GameTable {
  coins: number;
  on: boolean;
}

export interface GameSettings {
  game: string;
  title: string;
  modes: Record<Mode, boolean>;
  free: boolean;
  tables: GameTable[];
  quickRules: Rules;
  rankedRules: Rules;
  updatedAt: string;
  updatedBy: string | null;
  /** Rooms waiting or playing at each table right now, by entry. */
  tableUse: Record<string, number>;
  /** Free tournaments allowed. */
  tfree: boolean;
  /** The entry fees an organiser can pick. */
  tfees: GameTable[];
  /** Tournaments in sign-up or playing at each entry fee right now. */
  feeUse: Record<string, number>;
}

export const MODES: { key: Mode; label: string; help: string }[] = [
  { key: "room", label: "Friends' rooms", help: "Shown under Play. Players make a room and invite friends." },
  { key: "quick", label: "Quick match", help: "The free table and the coin tables." },
  { key: "ranked", label: "Ranked", help: "Free ranked matches for season points." },
  { key: "cpu", label: "Vs computer", help: "Practice against the computer. No coins." },
  { key: "tournament", label: "Tournaments", help: "Players make knockouts, round robins and leagues. Club matches are not affected." },
];

/** Games without quick match or ranked yet. */
export const NO_MATCHMAKING = new Set(["carrom"]);

export interface RuleField {
  key: string;
  label: string;
  options: { value: number | string | boolean; label: string }[];
  /** Not offered for ranked. */
  quickOnly?: boolean;
}

const TIMER = (opts: number[]) => opts.map((n) => ({ value: n, label: n ? `${n} seconds` : "Off" }));

/** The rules each game takes, with the values the database accepts (private.clean_rules). */
export const RULE_FIELDS: Record<string, RuleField[]> = {
  double_six: [
    { key: "dice", label: "Dice", options: [{ value: 1, label: "1 die" }, { value: 2, label: "2 dice" }] },
    { key: "results", label: "Rolls for each player", options: [1, 2, 3, 4, 5, 6, 7, 8, 10, 12, 15, 20].map((n) => ({ value: n, label: String(n) })) },
    { key: "timer", label: "Time for each roll", options: TIMER([0, 10, 15, 20, 30]) },
    { key: "reroll", label: "Gem re-rolls", quickOnly: true, options: [{ value: 0, label: "Off" }, { value: 1, label: "1 each" }, { value: 3, label: "3 each" }] },
  ],
  snakes: [
    { key: "exact", label: "Finish on 100", options: [{ value: true, label: "Exact roll needed" }, { value: false, label: "Any roll finishes" }] },
    { key: "six", label: "A 6", options: [{ value: true, label: "Rolls again" }, { value: false, label: "Doesn't roll again" }] },
    { key: "timer", label: "Time for each turn", options: TIMER([0, 10, 15, 20, 30]) },
  ],
  kat: [
    { key: "v", label: "Board", options: [{ value: 3, label: "Three men's morris" }, { value: 6, label: "Six men's morris" }, { value: 9, label: "Nine men's morris" }, { value: 12, label: "Twelve men's morris" }] },
    { key: "fly", label: "Flying at 3 pieces", options: [{ value: true, label: "On" }, { value: false, label: "Off" }] },
    { key: "take", label: "A kat may take", options: [{ value: "protect", label: "Not from a mill" }, { value: "always", label: "Any piece" }, { value: "strict", label: "Never from a mill" }] },
    { key: "dbl", label: "Two mills closed at once", options: [{ value: 1, label: "Take 1 piece" }, { value: 2, label: "Take 2 pieces" }] },
    { key: "quiet", label: "Draw after moves without a take", options: [{ value: 30, label: "30" }, { value: 50, label: "50" }, { value: 100, label: "100" }, { value: 0, label: "Off" }] },
    { key: "timer", label: "Time for each move", options: TIMER([0, 20, 30, 45, 60]) },
  ],
  carrom: [],
};

/** 1,000 -> 1K, 5,000,000 -> 5M, like the game shows them. */
export function shortCoins(n: number): string {
  if (n >= 1_000_000 && n % 100_000 === 0) return `${n / 1_000_000}M`;
  if (n >= 1_000 && n % 100 === 0) return `${n / 1_000}K`;
  return n.toLocaleString("en-US");
}

/** "2,500", "2.5k", "1m", "5 million" -> coins. Null when it isn't an amount from 1 to 100 million. */
export function parseCoins(raw: string): number | null {
  const s = raw.trim().toLowerCase().replace(/,/g, "").replace(/\s+/g, "");
  const m = s.match(/^(\d+(?:\.\d+)?)(k|thousand|m|million)?$/);
  if (!m) return null;
  const mult = m[2] === "k" || m[2] === "thousand" ? 1_000 : m[2] === "m" || m[2] === "million" ? 1_000_000 : 1;
  const n = Math.round(Number(m[1]) * mult);
  return Number.isFinite(n) && n >= 1 && n <= 100_000_000 ? n : null;
}

export const gameKeys = { all: ["games", "settings"] as const };
export const useGameSettings = () => useQuery({ queryKey: gameKeys.all, queryFn: ({ signal }) => rpc<GameSettings[]>("admin_game_settings", {}, { signal }) });
