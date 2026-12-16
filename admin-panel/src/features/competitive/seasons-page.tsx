"use client";

import { CalendarClock, Medal, Trophy, Users } from "lucide-react";
import Link from "next/link";
import * as React from "react";

import { Coins, Gems } from "@/components/common/bits";
import { EmptyState, ErrorState, PageHeader, Section } from "@/components/common/page";
import { StatCard } from "@/components/common/stat-card";
import { Badge, type Tone } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/controls";
import { Field } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Table, Td, Th, Tr } from "@/components/ui/table";
import { useCan } from "@/features/auth/session";
import { NumInput } from "@/features/economy/shared";
import { playerHref } from "@/features/players/api";
import { useAction } from "@/hooks/use-action";
import { rpc } from "@/lib/api/client";
import { format } from "@/lib/format";
import { P } from "@/lib/permissions";

import { compKeys, monthName, TIER_FROM, TIER_NAMES, TIERS, useSeasons, type SeasonSettings, type Seasons, type Tier } from "./api";

export const TIER_TONE: Record<Tier, Tone> = { bronze: "warn", silver: "neutral", gold: "money", diamond: "info" };

export function TierBadge({ tier }: { tier: Tier }) {
  return <Badge tone={TIER_TONE[tier]}>{TIER_NAMES[tier]}</Badge>;
}

/** The monthly ranked season: who's ahead, what the end of the month pays, and past winners. */
export function SeasonsPage() {
  const q = useSeasons();
  const can = useCan();
  return (
    <div>
      <PageHeader title="Seasons" description="Ranked play resets every month. At the end of the month each player gets their tier's reward and the top 3 get extra gems. Bots are left out." />
      {q.error ? (
        <ErrorState error={q.error} onRetry={() => void q.refetch()} />
      ) : !q.data ? (
        <Skeleton className="h-96" />
      ) : (
        <SeasonsView s={q.data} canEdit={can(P.SeasonsEdit)} />
      )}
    </div>
  );
}

function SeasonsView({ s, canEdit }: { s: Seasons; canEdit: boolean }) {
  const ranked = TIERS.reduce((a, t) => a + (s.tiers[t] ?? 0), 0);
  return (
    <div className="space-y-8">
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <StatCard label="This season" value={monthName(s.season)} hint={`Ends ${format.date(s.endsOn)}`} icon={CalendarClock} tone="primary" />
        <StatCard label="Days left" value={format.number(s.daysLeft)} hint="Rewards are paid when it ends" icon={Trophy} tone="money" />
        <StatCard label="Ranked players" value={format.short(s.players)} hint={`Rewards need ${s.settings.minGames} ranked game${s.settings.minGames === 1 ? "" : "s"}`} icon={Users} tone="trust" />
        <StatCard label="Ranked games" value={format.short(s.games)} hint="Counted per player" icon={Medal} tone="info" />
      </div>

      <Section title="Players by tier" description="Where this season's ranked players stand right now.">
        <Card className="p-4">
          {ranked ? (
            <>
              <div className="flex h-3 overflow-hidden rounded-full bg-surface-2">
                {TIERS.map((t) => (s.tiers[t] ? <div key={t} className={TIER_BAR[t]} style={{ width: `${((s.tiers[t] ?? 0) * 100) / ranked}%` }} title={`${TIER_NAMES[t]}: ${s.tiers[t]}`} /> : null))}
              </div>
              <div className="mt-3 grid grid-cols-2 gap-3 sm:grid-cols-4">
                {TIERS.map((t) => (
                  <div key={t} className="flex items-center gap-2 text-sm">
                    <span className={`size-2.5 rounded-full ${TIER_BAR[t]}`} />
                    <span className="text-text">{TIER_NAMES[t]}</span>
                    <span className="ml-auto tabular text-text-2">{format.number(s.tiers[t] ?? 0)}</span>
                  </div>
                ))}
              </div>
            </>
          ) : (
            <p className="text-sm text-muted">Nobody has played a ranked game this season yet.</p>
          )}
        </Card>
      </Section>

      <Standings s={s} />
      <SettingsForm key={JSON.stringify(s.settings)} settings={s.settings} canEdit={canEdit} />
      <History s={s} />
    </div>
  );
}

const TIER_BAR: Record<Tier, string> = { bronze: "bg-warn", silver: "bg-line-strong", gold: "bg-money", diamond: "bg-info" };

function Standings({ s }: { s: Seasons }) {
  return (
    <Section title="Standings" description="The top 50 this season, as players see them in the game.">
      <Card>
        {s.standings.length ? (
          <Table>
            <thead>
              <tr>
                <Th className="w-12">#</Th>
                <Th>Player</Th>
                <Th>Tier</Th>
                <Th className="text-right">Points</Th>
                <Th className="hidden text-right sm:table-cell">Games</Th>
                <Th className="hidden text-right md:table-cell">Won</Th>
                <Th className="hidden text-right lg:table-cell">Best game</Th>
              </tr>
            </thead>
            <tbody>
              {s.standings.map((r) => (
                <Tr key={r.userId}>
                  <Td className="tabular font-medium">{r.place <= 3 ? ["🥇", "🥈", "🥉"][r.place - 1] : r.place}</Td>
                  <Td>
                    <Link href={playerHref(r.userId)} className="font-medium text-text hover:underline">
                      {r.name}
                    </Link>
                  </Td>
                  <Td>
                    <TierBadge tier={r.tier} />
                  </Td>
                  <Td className="text-right tabular font-medium">{format.number(r.points)}</Td>
                  <Td className="hidden text-right tabular text-text-2 sm:table-cell">{format.number(r.games)}</Td>
                  <Td className="hidden text-right tabular text-text-2 md:table-cell">{format.number(r.wins)}</Td>
                  <Td className="hidden text-right tabular text-text-2 lg:table-cell">{format.number(r.best)}</Td>
                </Tr>
              ))}
            </tbody>
          </Table>
        ) : (
          <EmptyState icon={Trophy} title="No ranked games yet this season" />
        )}
      </Card>
    </Section>
  );
}

type Form = { minGames: string; carryPct: string; carryMax: string; top: string[]; championGems: string; prizeFirstPct: string; rewards: Record<Tier, { coins: string; gems: string }> };

const toForm = (s: SeasonSettings): Form => ({
  minGames: String(s.minGames),
  carryPct: String(s.carryPct),
  carryMax: String(s.carryMax),
  top: s.topGems.map(String),
  championGems: String(s.championGems),
  prizeFirstPct: String(s.prizeFirstPct),
  rewards: Object.fromEntries(TIERS.map((t) => [t, { coins: String(s.rewards[t]?.coins ?? 0), gems: String(s.rewards[t]?.gems ?? 0) }])) as Form["rewards"],
});

const n = (v: string) => Math.trunc(Number(v || 0));

function SettingsForm({ settings, canEdit }: { settings: SeasonSettings; canEdit: boolean }) {
  const initial = React.useMemo(() => toForm(settings), [settings]);
  const [v, setV] = React.useState(initial);
  const [reason, setReason] = React.useState("");

  const patch: Record<string, unknown> = {};
  for (const k of ["minGames", "carryPct", "carryMax", "championGems", "prizeFirstPct"] as const) if (v[k] !== initial[k]) patch[k] = n(v[k]);
  if (v.top.some((x, i) => x !== initial.top[i])) patch.topGems = v.top.map(n);
  const rewards: Record<string, { coins: number; gems: number }> = {};
  for (const t of TIERS) if (v.rewards[t].coins !== initial.rewards[t].coins || v.rewards[t].gems !== initial.rewards[t].gems) rewards[t] = { coins: n(v.rewards[t].coins), gems: n(v.rewards[t].gems) };
  if (Object.keys(rewards).length) patch.rewards = rewards;
  const count = Object.keys(patch).length;
  const blank = [v.minGames, v.carryPct, v.carryMax, v.championGems, v.prizeFirstPct, ...v.top, ...TIERS.flatMap((t) => [v.rewards[t].coins, v.rewards[t].gems])].some((x) => x.trim() === "");

  const save = useAction(() => rpc("admin_season_settings_save", { p: patch, p_reason: reason || null }), { success: "Season rewards saved", invalidate: [compKeys.seasons], onSuccess: () => setReason("") });
  const set = (p: Partial<Form>) => setV((o) => ({ ...o, ...p }));
  const off = !canEdit;

  return (
    <>
      <Section title="End of season rewards" description="Paid into each player's stash when the month ends, by the tier they reached.">
        <Card>
          <Table>
            <thead>
              <tr>
                <Th>Tier</Th>
                <Th>Reached at</Th>
                <Th className="w-40">Coins</Th>
                <Th className="w-40">Gems</Th>
              </tr>
            </thead>
            <tbody>
              {TIERS.map((t) => (
                <Tr key={t}>
                  <Td>
                    <TierBadge tier={t} />
                  </Td>
                  <Td className="tabular text-text-2">{t === "bronze" ? "Any points" : `${format.number(TIER_FROM[t])} points`}</Td>
                  <Td>
                    <NumInput aria-label={`${TIER_NAMES[t]} coins`} value={v.rewards[t].coins} onChange={(x) => set({ rewards: { ...v.rewards, [t]: { ...v.rewards[t], coins: x } } })} max={1000000} placeholder="0" disabled={off} />
                  </Td>
                  <Td>
                    <NumInput aria-label={`${TIER_NAMES[t]} gems`} value={v.rewards[t].gems} onChange={(x) => set({ rewards: { ...v.rewards, [t]: { ...v.rewards[t], gems: x } } })} max={100000} placeholder="0" disabled={off} />
                  </Td>
                </Tr>
              ))}
            </tbody>
          </Table>
        </Card>
      </Section>

      <Section title="Season rules and prizes" description="Top 3 gems are on top of the tier reward. Tournament prizes apply to the next tournament that finishes.">
        <Card className="p-4">
          <div className="grid gap-4 sm:grid-cols-3">
            {(["1st place gems", "2nd place gems", "3rd place gems"] as const).map((label, i) => (
              <Field key={label} label={label}>
                <NumInput value={v.top[i]} onChange={(x) => set({ top: v.top.map((y, j) => (j === i ? x : y)) })} max={10000} placeholder="0" disabled={off} />
              </Field>
            ))}
            <Field label="Ranked games for a reward" hint="Players with fewer get nothing that month.">
              <NumInput value={v.minGames} onChange={(x) => set({ minGames: x })} max={1000} placeholder="0" disabled={off} />
            </Field>
            <Field label="Points carried over" hint="Percent of last month's points a player starts with.">
              <NumInput value={v.carryPct} onChange={(x) => set({ carryPct: x })} max={100} placeholder="0" disabled={off} />
            </Field>
            <Field label="Most points carried over">
              <NumInput value={v.carryMax} onChange={(x) => set({ carryMax: x })} max={100000} placeholder="0" disabled={off} />
            </Field>
            <Field label="Tournament champion gems" hint="Every tournament, with or without an entry fee.">
              <NumInput value={v.championGems} onChange={(x) => set({ championGems: x })} max={1000} placeholder="0" disabled={off} />
            </Field>
            <Field label="Champion's share of the prize" hint={`Knockout only. The runner-up gets the other ${Math.max(0, 100 - n(v.prizeFirstPct))}%.`}>
              <NumInput value={v.prizeFirstPct} onChange={(x) => set({ prizeFirstPct: x })} min={50} max={100} placeholder="70" disabled={off} />
            </Field>
          </div>
        </Card>
      </Section>

      {canEdit && (
        <div className="sticky bottom-3 z-10 flex flex-wrap items-center justify-end gap-2 rounded-xl border border-line bg-surface/95 p-3 shadow-card backdrop-blur">
          <span className="mr-auto text-sm text-muted">{count ? `${count} change${count === 1 ? "" : "s"} not saved yet` : "No changes"}</span>
          <Input value={reason} onChange={(e) => setReason(e.target.value)} maxLength={200} placeholder="Reason (optional)" className="w-56" aria-label="Reason for the audit log" />
          <Button variant="ghost" disabled={!count} onClick={() => setV(initial)}>
            Undo
          </Button>
          <Button variant="primary" disabled={!count || blank} loading={save.isPending} onClick={() => save.mutate()}>
            Save season rewards
          </Button>
        </div>
      )}
    </>
  );
}

function History({ s }: { s: Seasons }) {
  return (
    <Section title="Past seasons" description="Winners and what each month paid out.">
      <Card>
        {s.history.length ? (
          <Table>
            <thead>
              <tr>
                <Th>Season</Th>
                <Th>Top 3</Th>
                <Th className="hidden text-right sm:table-cell">Rewarded</Th>
                <Th className="text-right">Paid</Th>
              </tr>
            </thead>
            <tbody>
              {s.history.map((h) => (
                <Tr key={h.season}>
                  <Td className="font-medium whitespace-nowrap">{monthName(h.season)}</Td>
                  <Td>
                    <span className="flex flex-wrap gap-x-3 gap-y-1 text-sm">
                      {h.top.length
                        ? h.top.map((t) => (
                            <Link key={t.place} href={playerHref(t.userId)} className="hover:underline">
                              {["🥇", "🥈", "🥉"][t.place - 1]} {t.name} <span className="text-xs text-muted tabular">{format.number(t.points)}</span>
                            </Link>
                          ))
                        : <span className="text-muted">—</span>}
                    </span>
                  </Td>
                  <Td className="hidden text-right tabular text-text-2 sm:table-cell">{format.number(h.players)}</Td>
                  <Td className="text-right">
                    <span className="inline-flex flex-col items-end gap-0.5">
                      <Coins value={h.coins} />
                      {!!h.gems && <Gems value={h.gems} />}
                    </span>
                  </Td>
                </Tr>
              ))}
            </tbody>
          </Table>
        ) : (
          <EmptyState icon={CalendarClock} title="No season has ended yet" description="The first results show here after the month ends." />
        )}
      </Card>
    </Section>
  );
}
