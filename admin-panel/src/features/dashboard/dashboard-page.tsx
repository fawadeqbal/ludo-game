"use client";

import { useQuery } from "@tanstack/react-query";
import { AlertTriangle, ArrowRight, CircleDollarSign, Info, Lightbulb, Radio, Shield, ThumbsDown, ThumbsUp, Users } from "lucide-react";
import Link from "next/link";
import * as React from "react";

import { ShareBars, TimeSeriesChart } from "@/components/charts/time-series";
import { Coins, Gems, Time, UserCell } from "@/components/common/bits";
import { ErrorState, PageHeader } from "@/components/common/page";
import { StatCard } from "@/components/common/stat-card";
import { Card, CardBody, CardHeader } from "@/components/ui/card";
import { rpc } from "@/lib/api/client";
import type { Dashboard } from "@/lib/api/types";
import { format } from "@/lib/format";
import { gameTitle } from "@/lib/games";
import { avatarUrl } from "@/lib/supabase";
import { cn } from "@/lib/utils";

import { DaysSwitch, Delta, KpiCard, pct, ratio } from "./shared";

/** Up, flat or a little down = green; down 5–20% = amber; down more = red. */
const trend = (cur: number, prev: number): "good" | "warn" | "bad" | null => {
  if (!prev) return null;
  const c = (cur - prev) / prev;
  return c >= -0.05 ? "good" : c >= -0.2 ? "warn" : "bad";
};

type Tone = "good" | "bad" | "info";

/** What the numbers say, in a sentence each. */
function notesFor(r: Dashboard, vs: string): { tone: Tone; text: string }[] {
  const c = r.current;
  const p = r.previous;
  const out: { tone: Tone; text: string }[] = [];
  const change = (a: number, b: number) => (b ? (a - b) / b : null);
  const g = change(c.games, p.games);
  if (g != null && g >= 0.15) out.push({ tone: "good", text: `${format.percent(g)} more games finished than the ${vs}.` });
  if (g != null && g <= -0.15) out.push({ tone: "bad", text: `${format.percent(-g)} fewer games finished than the ${vs}.` });
  const s = change(c.signups, p.signups);
  if (s != null && s >= 0.2) out.push({ tone: "good", text: `Sign-ups are up ${format.percent(s)} on the ${vs}.` });
  if (s != null && s <= -0.2) out.push({ tone: "bad", text: `Sign-ups are down ${format.percent(-s)} on the ${vs}.` });
  const d1 = ratio(c.cameBack, c.cameBackEligible);
  if (d1 != null && c.cameBackEligible >= 5 && d1 < 0.15) out.push({ tone: "bad", text: `Only ${pct(d1)} of new players finished a game the day after they joined.` });
  if (c.signups > 0 && c.games === 0) out.push({ tone: "info", text: "People are joining, but no games were finished in this window." });
  const top = r.byGame[0];
  if (top && c.games > 0) out.push({ tone: "info", text: `${gameTitle(top.game)} is the most played: ${format.percent(top.games / Math.max(1, c.games))} of games.` });
  return out;
}

/**
 * The Dashboard as one answer: is Game Night healthy? Four numbers against
 * the period before, what needs someone now, and what the numbers mean.
 */
export function DashboardPage() {
  const [days, setDays] = React.useState(7);
  const q = useQuery({ queryKey: ["dashboard", days], queryFn: ({ signal }) => rpc<Dashboard>("admin_dashboard", { p_days: days }, { signal }), refetchInterval: 60_000 });
  const r = q.data;
  if (q.error) return <ErrorState error={q.error} onRetry={() => void q.refetch()} />;
  const c = r?.current;
  const p = r?.previous;
  const vs = days === 1 ? "yesterday" : `previous ${days} days`;
  const d1 = c ? ratio(c.cameBack, c.cameBackEligible) : null;
  const d1Prev = p ? ratio(p.cameBack, p.cameBackEligible) : null;
  const notes = r ? notesFor(r, vs) : [];
  const attention = r
    ? [
        ...(r.errorsDay > 0 ? [{ key: "errors", text: `${format.number(r.errorsDay)} crash report${r.errorsDay === 1 ? "" : "s"} in the last day`, href: "/errors", tone: r.errorsDay >= 20 ? ("bad" as const) : ("warn" as const) }] : []),
        ...(r.totals.tournamentsOpen > 0 ? [{ key: "tournaments", text: `${r.totals.tournamentsOpen} tournament${r.totals.tournamentsOpen === 1 ? "" : "s"} open or being played`, href: "/tournaments", tone: "warn" as const }] : []),
      ]
    : [];

  return (
    <div className="space-y-5">
      <PageHeader
        title="Dashboard"
        description={
          r ? (
            <>
              Is Game Night healthy? {days === 1 ? "Today" : `Last ${days} days`} against the {vs} · updated <Time iso={r.generatedAt} />
            </>
          ) : (
            "Is Game Night healthy? Four numbers, what needs you, and what they mean."
          )
        }
        actions={<DaysSwitch value={days} onChange={setDays} />}
      />

      {attention.length ? (
        <div role="alert" className="rounded-xl border border-warn/40 bg-warn-soft/40 p-3">
          <p className="mb-2 flex items-center gap-1.5 text-sm font-semibold text-text">
            <AlertTriangle className="size-4 text-warn" aria-hidden /> Needs someone
          </p>
          <ul className="flex flex-wrap gap-2">
            {attention.map((a) => (
              <li key={a.key}>
                <Link
                  href={a.href}
                  className={cn(
                    "inline-flex items-center gap-1.5 rounded-lg border bg-surface px-2.5 py-1.5 text-xs font-medium hover:border-line-strong",
                    a.tone === "bad" ? "border-bad/40 text-bad" : "border-line text-text",
                  )}
                >
                  {a.text} <ArrowRight className="size-3" aria-hidden />
                </Link>
              </li>
            ))}
          </ul>
        </div>
      ) : null}

      <div className="grid grid-cols-2 gap-3 xl:grid-cols-4">
        <KpiCard
          label="Games finished"
          help="Games that reached the end, in every room and tournament."
          loading={q.isLoading}
          value={format.number(c?.games)}
          sub={c && `by ${format.number(c.players)} different players`}
          status={c && p ? trend(c.games, p.games) : null}
          delta={c && p && <Delta cur={c.games} prev={p.games} label={vs} />}
        />
        <KpiCard
          label="Active players per day"
          help="Players who finished at least one game on a day, averaged over the days."
          loading={q.isLoading}
          value={format.number(c?.active)}
          sub="finished a game that day"
          status={c && p ? trend(c.active, p.active) : null}
          delta={c && p && <Delta cur={c.active} prev={p.active} label={vs} />}
        />
        <KpiCard
          label="New players"
          help="New Game Night accounts, guests included."
          loading={q.isLoading}
          value={format.number(c?.signups)}
          sub="accounts made"
          status={c && p ? trend(c.signups, p.signups) : null}
          delta={c && p && <Delta cur={c.signups} prev={p.signups} label={vs} />}
        />
        <KpiCard
          label="Came back the next day"
          help="Of the new players whose next day has started, how many finished a game that day."
          loading={q.isLoading}
          value={pct(d1)}
          sub={c && (c.cameBackEligible ? `${format.number(c.cameBack)} of ${format.number(c.cameBackEligible)} new players` : "needs a full day first")}
          status={d1 == null ? null : d1 >= 0.3 ? "good" : d1 >= 0.15 ? "warn" : "bad"}
          delta={d1 != null && d1Prev != null && <Delta cur={Math.round(d1 * 1000)} prev={Math.round(d1Prev * 1000)} label={vs} />}
        />
      </div>

      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <StatCard icon={Radio} tone="ok" label="Online now" value={format.number(r?.live.online)} hint={r && `${r.live.playingNow} rooms playing · ${r.live.lobbiesNow} waiting`} loading={q.isLoading} />
        <StatCard icon={Users} tone="primary" label="Players" value={format.number(r?.totals.players)} hint={r && `+ ${format.number(r.totals.guests)} guests`} loading={q.isLoading} />
        <StatCard icon={CircleDollarSign} tone="money" label="Coins held" value={r ? <Coins value={r.totals.coins} /> : "—"} hint={r && <Gems value={r.totals.gems} />} loading={q.isLoading} />
        <StatCard icon={Shield} tone="trust" label="Clubs" value={format.number(r?.totals.clubs)} hint={r && `${r.live.staffOnline} staff in the panel now`} loading={q.isLoading} />
      </div>

      <Card>
        <CardHeader title="What this means" description="Read from the numbers on this page. Updated every minute." />
        <CardBody>
          {q.isLoading ? (
            <p className="text-sm text-muted">Reading the numbers…</p>
          ) : notes.length ? (
            <ul className="space-y-2">
              {notes.map((n) => {
                const Icon = n.tone === "good" ? ThumbsUp : n.tone === "bad" ? ThumbsDown : Lightbulb;
                return (
                  <li key={n.text} className="flex items-start gap-2.5 text-sm">
                    <Icon className={cn("mt-0.5 size-4 shrink-0", n.tone === "good" ? "text-ok" : n.tone === "bad" ? "text-bad" : "text-info")} aria-hidden />
                    <span>{n.text}</span>
                  </li>
                );
              })}
            </ul>
          ) : (
            <p className="flex items-center gap-2 text-sm text-text-2">
              <Info className="size-4 text-muted" aria-hidden /> Nothing stands out — the numbers are steady.
            </p>
          )}
        </CardBody>
      </Card>

      <div className="grid gap-5 lg:grid-cols-2">
        <Card>
          <CardHeader title="Games per day" />
          <CardBody>
            <TimeSeriesChart kind="bar" data={r?.daily} loading={q.isLoading} height={180} series={[{ key: "games", label: "Games", color: 1 }]} />
          </CardBody>
        </Card>
        <Card>
          <CardHeader title="Active players per day" />
          <CardBody>
            <TimeSeriesChart data={r?.daily} loading={q.isLoading} height={180} series={[{ key: "active", label: "Active players", color: 2 }]} />
          </CardBody>
        </Card>
        <Card>
          <CardHeader title="New players per day" />
          <CardBody>
            <TimeSeriesChart kind="bar" data={r?.daily} loading={q.isLoading} height={180} series={[{ key: "signups", label: "New players", color: 3 }]} />
          </CardBody>
        </Card>
        <Card>
          <CardHeader title="Games by type" description={days === 1 ? "Today" : `Last ${days} days`} />
          <CardBody>
            <ShareBars items={(r?.byGame ?? []).map((g) => ({ label: gameTitle(g.game), value: g.games }))} valueFormat={(n) => format.number(n)} />
          </CardBody>
        </Card>
        <Card>
          <CardHeader title="Latest games" />
          <CardBody className="py-1">
            {!r?.recentGames.length ? (
              <p className="py-6 text-center text-sm text-muted">{q.isLoading ? "Loading…" : "No games yet"}</p>
            ) : (
              <ul className="divide-y divide-line">
                {r.recentGames.map((g) => (
                  <li key={g.id} className="flex items-center gap-3 py-2.5 text-sm">
                    <div className="min-w-0 flex-1">
                      <p className="truncate font-medium text-text">{g.roomName || gameTitle(g.game)}</p>
                      <p className="truncate text-xs text-muted">
                        {gameTitle(g.game)} · {g.players} players · won by {(g.winners ?? []).join(", ") || "—"}
                      </p>
                    </div>
                    <Time iso={g.finishedAt} className="text-xs text-text-2" />
                  </li>
                ))}
              </ul>
            )}
          </CardBody>
        </Card>
        <Card>
          <CardHeader title="Newest players" />
          <CardBody className="py-1">
            {!r?.newPlayers.length ? (
              <p className="py-6 text-center text-sm text-muted">{q.isLoading ? "Loading…" : "No players yet"}</p>
            ) : (
              <ul className="divide-y divide-line">
                {r.newPlayers.map((u) => (
                  <li key={u.id} className="flex items-center gap-3 py-2">
                    <UserCell user={{ id: u.id, name: u.name, avatarUrl: avatarUrl(u.avatarPath) ?? undefined }} size={28} />
                    <Time iso={u.createdAt} className="ml-auto text-xs text-text-2" />
                  </li>
                ))}
              </ul>
            )}
          </CardBody>
        </Card>
      </div>
    </div>
  );
}
