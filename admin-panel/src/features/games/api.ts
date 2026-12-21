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

/** Games without quick match or ranked yet. Every game has them now. */
export const NO_MATCHMAKING = new Set<string>([]);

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
  carrom: [
    { key: "to", label: "Game length", options: [{ value: 0, label: "One board" }, { value: 12, label: "First to 12 points" }, { value: 25, label: "First to 25 points" }] },
    { key: "timer", label: "Time for each shot", options: TIMER([0, 15, 20, 30]) },
  ],
};

/** 1,000 -> 1K, 5,000,000 -> 5M, like the game shows them. */
export function shortCoins(n: number): string {
  if (n >= 1_000_000_000_000 && n % 100_000_000_000 === 0) return `${n / 1_000_000_000_000}T`;
  if (n >= 1_000_000_000 && n % 100_000_000 === 0) return `${n / 1_000_000_000}B`;
  if (n >= 1_000_000 && n % 100_000 === 0) return `${n / 1_000_000}M`;
  if (n >= 1_000 && n % 100 === 0) return `${n / 1_000}K`;
  return n.toLocaleString("en-US");
}

/** The biggest amount of coins anywhere in the game (the same ceiling as balances, tables and entry fees in the database). */
export const MAX_COINS = Number.MAX_SAFE_INTEGER;

/** "2,500", "2.5k", "1m", "5 million", "2b", "1 trillion" -> coins. Null when it isn't a whole amount from 1 to MAX_COINS. */
export function parseCoins(raw: string): number | null {
  const s = raw.trim().toLowerCase().replace(/,/g, "").replace(/\s+/g, "");
  const m = s.match(/^(\d+(?:\.\d+)?)(k|thousand|m|million|b|bn|billion|t|trillion)?$/);
  if (!m) return null;
  const mult = { k: 1e3, thousand: 1e3, m: 1e6, million: 1e6, b: 1e9, bn: 1e9, billion: 1e9, t: 1e12, trillion: 1e12 }[m[2] ?? ""] ?? 1;
  const n = Math.round(Number(m[1]) * mult);
  return Number.isSafeInteger(n) && n >= 1 && n <= MAX_COINS ? n : null;
}

export const gameKeys = { all: ["games", "settings"] as const };
export const useGameSettings = () => useQuery({ queryKey: gameKeys.all, queryFn: ({ signal }) => rpc<GameSettings[]>("admin_game_settings", {}, { signal }) });

/** A named table (0066): every coin table from `coins` up to the next named one wears this name, tagline, colours and emblem. */
export interface TableLook {
  coins: number;
  name: string;
  tagline: string;
  c1: string;
  c2: string;
  icon: string;
  updatedAt?: string;
  updatedBy?: string | null;
}

export const looksKeys = { all: ["games", "looks"] as const };
export const useTableLooks = () => useQuery({ queryKey: looksKeys.all, queryFn: ({ signal }) => rpc<TableLook[]>("admin_table_looks", {}, { signal }) });

/** The look a table of `coins` wears: the named table with the biggest start at or below it, or the first one. */
export function lookFor(looks: TableLook[], coins: number): TableLook | undefined {
  const sorted = [...looks].sort((a, b) => a.coins - b.coins);
  let pick = sorted[0];
  for (const l of sorted) if (coins >= l.coins) pick = l;
  return pick;
}

export const HEX = /^#[0-9a-f]{6}$/i;

/** What's wrong with a list before it goes to the database (same checks as admin_table_looks_save), or null. */
export function looksProblem(looks: TableLook[]): string | null {
  if (looks.length < 1) return "Keep at least one named table.";
  if (looks.length > 40) return "Keep it to 40 named tables or fewer.";
  const starts = new Set<number>();
  const names = new Set<string>();
  for (const l of looks) {
    const name = l.name.trim().replace(/\s+/g, " ");
    if (!Number.isSafeInteger(l.coins) || l.coins < 1) return `Every table starts at 1 coin or more.`;
    if (starts.has(l.coins)) return `Two tables start at ${shortCoins(l.coins)}.`;
    starts.add(l.coins);
    if (name.length < 1 || name.length > 24) return `Give the ${shortCoins(l.coins)} table a name of 1 to 24 letters.`;
    if (names.has(name.toLowerCase())) return `Two tables are called ${name}.`;
    names.add(name.toLowerCase());
    if (l.tagline.trim().length > 60) return `Keep the ${name} tagline to 60 letters.`;
    if (!HEX.test(l.c1) || !HEX.test(l.c2)) return `Pick both colours for ${name}.`;
    if ([...l.icon.trim()].length > 8 || /[<>&"'\\]/.test(l.icon)) return `The emblem for ${name} is one emoji.`;
  }
  return null;
}

/**
 * Where each named table shows today: the coin tables and tournament fees of every game that wear it.
 * Also flags a game with two open tables (or two fees) under one name, which players would see as twins.
 */
export function looksInUse(looks: TableLook[], games: GameSettings[]) {
  const use = new Map<number, { game: string; what: "table" | "fee"; coins: number }[]>();
  const twins: string[] = [];
  for (const g of games) {
    for (const [what, list] of [["table", g.tables], ["fee", g.tfees ?? []]] as const) {
      const seen = new Map<number, number>();
      for (const t of list.filter((x) => x.on)) {
        const l = lookFor(looks, t.coins);
        if (!l) continue;
        use.set(l.coins, [...(use.get(l.coins) ?? []), { game: g.title, what, coins: t.coins }]);
        const before = seen.get(l.coins);
        if (before != null) twins.push(`${g.title}: the ${shortCoins(before)} and ${shortCoins(t.coins)} ${what === "table" ? "tables" : "entry fees"} are both ${l.name}.`);
        else seen.set(l.coins, t.coins);
      }
    }
  }
  return { use, twins };
}
