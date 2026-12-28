"use client";

import { useQuery } from "@tanstack/react-query";

import { rpc } from "@/lib/api/client";

export interface EconSettings {
  gameCoins: number;
  winCoins: number;
  allChallengesGems: number;
  dailyCoins: number[];
  day7Gems: number;
  giftCoins: number;
  giftHours: number;
  dealOff: number;
  rerollGems: number;
  /** Coins for finishing each of the three training stages (0089). Missing until the database has it. */
  trainingCoins?: number[];
  /** Coins for solving the Daily Shot, and on top for each seven days in a row (0091). Missing until the database has them. */
  dailyShotCoins?: number;
  dailyShotWeekCoins?: number;
}

export interface EconLook {
  kind: string;
  id: string;
  price: number | null;
  gems: number | null;
  lvl: number | null;
  need: string | null;
  onSale: boolean;
  locked: boolean;
  sort: number;
  owners: number;
}

export interface EconItem {
  item: string;
  coins: number | null;
  gems: number | null;
  held: number;
}

export type OfferSection = "boxes" | "coins" | "gems" | "bundles" | "items";

export interface EconOffer {
  id: string;
  sect: OfferSection;
  title: string;
  icon: string;
  tag: string | null;
  costCoins: number;
  costGems: number;
  coins: number;
  gems: number;
  item: string | null;
  qty: number;
  items: Record<string, number> | null;
  perDay: number | null;
  once: boolean;
  sort: number;
  active: boolean;
  sold: number;
  soldToday: number;
}

export interface BoxPrize {
  prize: string;
  weight: number;
  coins: number;
  gems: number;
  item: string | null;
  qty: number;
}

export interface EconBox {
  box: string;
  opened: number;
  held: number;
  prizes: BoxPrize[];
}

export interface EconChallenge {
  cid: string;
  goal: number;
  xp: number;
  coins: number;
  active: boolean;
}

export type ActivityKind = "daily" | "weekly" | "milestone";

export interface EconActivity {
  id: string;
  kind: ActivityKind;
  metric: string;
  goal: number;
  tier: number;
  title: string;
  icon: string;
  coins: number;
  gems: number;
  item: string | null;
  qty: number;
  sort: number;
  active: boolean;
  claims: number;
}

export interface Economy {
  settings: EconSettings;
  looks: EconLook[];
  items: EconItem[];
  offers: EconOffer[];
  boxes: EconBox[];
  challenges: EconChallenge[];
  activities: EconActivity[];
  metrics: string[];
  itemIds: string[];
}

export const econKeys = { all: ["economy"] as const };

/** Everything on the economy screens comes from one read, so every page and every save shares it. */
export const useEconomy = () => useQuery({ queryKey: econKeys.all, queryFn: ({ signal }) => rpc<Economy>("admin_economy", undefined, { signal }) });

/** "" → null, anything else → a whole number. */
export const toInt = (s: string) => (s.trim() === "" ? null : Math.trunc(Number(s)));
export const str = (n: number | null | undefined) => (n == null ? "" : String(n));
