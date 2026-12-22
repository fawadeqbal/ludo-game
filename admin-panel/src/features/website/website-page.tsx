"use client";

import { useQuery } from "@tanstack/react-query";
import { EyeOff, Lightbulb, MousePointerClick, Radio, ThumbsDown, ThumbsUp } from "lucide-react";
import * as React from "react";

import { TimeSeriesChart } from "@/components/charts/time-series";
import { Time } from "@/components/common/bits";
import { ErrorState, PageHeader } from "@/components/common/page";
import { Button } from "@/components/ui/button";
import { Card, CardBody, CardHeader } from "@/components/ui/card";
import { Table, Td, Th, Tr } from "@/components/ui/table";
import { rpc } from "@/lib/api/client";
import type { SiteAnalytics } from "@/lib/api/types";
import { flag, format } from "@/lib/format";
import { cn } from "@/lib/utils";

import { DaysSwitch, Delta, KpiCard, pct, ratio } from "../dashboard/shared";
import { AppDownloadCard } from "./app-download";
import { SITE_URL } from "./site";

const share = (n: number, total: number) => (total > 0 ? format.percent(n / total) : "—");
const where = (v: { city: string | null; region?: string | null; country: string | null }) =>
  [v.city, v.region && v.region !== v.city && !/^[A-Z0-9]{1,3}$/.test(v.region) ? v.region : null].filter(Boolean).join(", ") || (v.country ? v.country : "Unknown");
const region = new Intl.DisplayNames(["en"], { type: "region" });
const countryName = (cc: string) => {
  if (!/^[A-Z]{2}$/.test(cc)) return "Unknown";
  try {
    return region.of(cc) ?? cc;
  } catch {
    return cc;
  }
};
const lang = new Intl.DisplayNames(["en"], { type: "language" });
const langName = (l: string) => {
  if (!/^[a-z]{2}$/.test(l)) return "Unknown";
  try {
    return lang.of(l) ?? l;
  } catch {
    return l;
  }
};
const SOURCE_NAMES: Record<string, string> = { direct: "Direct", "shared link": "Shared game links", google: "Google", bing: "Bing", facebook: "Facebook", instagram: "Instagram", whatsapp: "WhatsApp", youtube: "YouTube", tiktok: "TikTok", x: "X", chatgpt: "ChatGPT" };
const sourceName = (s: string) => SOURCE_NAMES[s] ?? s;
const PAGE_NAMES: Record<string, string> = {
  "/join/*": "Room invite links",
  "/t/*": "Tournament links",
  "/club/*": "Club links",
  "/add/*": "Add-friend links",
  "/invite/*": "Invite-a-friend links",
  "/game/*": "Scorecard links",
  "/u/*": "Profile links",
  "/watch/*": "Watch links",
};
const pageName = (p: string) => PAGE_NAMES[p] ?? p;

type Tone = "good" | "bad" | "info";
function notesFor(r: SiteAnalytics, vs: string): { tone: Tone; text: string }[] {
  const c = r.totals;
  const p = r.previous;
  const out: { tone: Tone; text: string }[] = [];
  if (!c.visits) return out;
  const change = (a: number, b: number) => (b ? (a - b) / b : null);
  const v = change(c.visitors, p.visitors);
  if (v != null && v >= 0.2) out.push({ tone: "good", text: `${format.percent(v)} more visitors than the ${vs}.` });
  if (v != null && v <= -0.2) out.push({ tone: "bad", text: `${format.percent(-v)} fewer visitors than the ${vs}.` });
  const play = ratio(c.clicked, c.visits);
  if (play != null && c.visits >= 10) out.push({ tone: play >= 0.3 ? "good" : play < 0.1 ? "bad" : "info", text: `${pct(play)} of visits pressed Play and went into the game.` });
  const bounce = ratio(c.bounced, c.visits);
  if (bounce != null && c.visits >= 10 && bounce >= 0.6) out.push({ tone: "bad", text: `${pct(bounce)} of visits saw one page and left without pressing Play.` });
  const top = r.sources[0];
  if (top && c.visits >= 5) out.push({ tone: "info", text: `Most visits come from ${sourceName(top.source)} (${share(top.visits, c.visits)}).` });
  const best = r.landing.filter((l) => l.visits >= 5).sort((a, b) => b.clicked / b.visits - a.clicked / a.visits)[0];
  if (best && best.clicked > 0) out.push({ tone: "good", text: `${pageName(best.path)} gets the most people into the game: ${share(best.clicked, best.visits)} of its visits press Play.` });
  return out;
}

/**
 * Website (play.fawadiqbal.dev) on one page, like Vibe's Marketing site:
 * how many came, from where, which pages, which buttons, what they use, and
 * who is on it now. Counted by the site itself (site/api/e.js), without
 * cookies; bots, preview deployments and ?notrack=1 browsers don't count.
 */
export function WebsitePage() {
  const [days, setDays] = React.useState(7);
  const q = useQuery({ queryKey: ["website", days], queryFn: ({ signal }) => rpc<SiteAnalytics>("admin_site_analytics", { p_days: days }, { signal }), refetchInterval: 60_000 });
  const r = q.data;
  if (q.error) return <ErrorState error={q.error} onRetry={() => void q.refetch()} />;
  const c = r?.totals;
  const p = r?.previous;
  const vs = days === 1 ? "yesterday" : `previous ${days} days`;
  const empty = r && !c?.visits && !r.live.recent.length;

  return (
    <div className="space-y-5">
      <PageHeader
        title="Website"
        description={
          <>
            Visits to{" "}
            <a href={SITE_URL} target="_blank" rel="noreferrer" className="text-primary hover:underline">
              play.fawadiqbal.dev
            </a>
            , {days === 1 ? "today" : `last ${days} days`} against the {vs}
            {r && (
              <>
                {" "}
                · updated <Time iso={r.generatedAt} />
              </>
            )}
          </>
        }
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <Button variant="secondary" size="sm" asChild>
              <a href={`${SITE_URL}/?notrack=1`} target="_blank" rel="noreferrer" title="Opens the website once with ?notrack=1. Visits from this browser stop counting.">
                <EyeOff className="size-3.5" aria-hidden /> Ignore my visits
              </a>
            </Button>
            <DaysSwitch value={days} onChange={setDays} />
          </div>
        }
      />

      {empty ? (
        <Card>
          <CardBody className="py-10 text-center">
            <p className="font-medium">No visits counted yet</p>
            <p className="mt-1 text-sm text-muted">Visits show here a few seconds after someone opens the website. Bots and your own ignored browsers don&apos;t count.</p>
          </CardBody>
        </Card>
      ) : null}

      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Kpi label="Visitors" help="Different browsers. One person on two devices counts twice." loading={q.isLoading} cur={c?.visitors} prev={p?.visitors} vs={vs} sub={c && `${format.number(c.visits)} visits · ${format.number(c.pageViews)} pages viewed`} />
        <KpiCard
          label="Pressed Play"
          help="Visits that pressed a Play button into the game."
          loading={q.isLoading}
          value={pct(c ? ratio(c.clicked, c.visits) : null)}
          sub={c && `${format.number(c.clicked)} of ${format.number(c.visits)} visits`}
          status={c && c.visits >= 10 ? (c.clicked / c.visits >= 0.3 ? "good" : c.clicked / c.visits >= 0.1 ? "warn" : "bad") : null}
          delta={c && p && <Delta cur={c.clicked} prev={p.clicked} label={vs} />}
        />
        <KpiCard
          label="Engaged visits"
          help="Read 2 or more pages, stayed 10 seconds or more, or pressed Play."
          loading={q.isLoading}
          value={pct(c ? ratio(c.engaged, c.visits) : null)}
          sub={c && `${format.number(c.bounced)} saw one page and left`}
          delta={c && p && <Delta cur={c.engaged} prev={p.engaged} label={vs} />}
        />
        <KpiCard
          label="Time on site"
          help="Middle value of time spent per visit, for visits that reported it."
          loading={q.isLoading}
          value={c?.medianSeconds ? format.duration(c.medianSeconds) : "—"}
          sub="per visit (median)"
          delta={c && p && c.medianSeconds > 0 && <Delta cur={c.medianSeconds} prev={p.medianSeconds} label={vs} />}
        />
      </div>

      <AppDownloadCard days={days} downloads={c?.downloads} visits={c?.downloaded} />

      <div className="grid gap-5 lg:grid-cols-3">
        <Card className="lg:col-span-2">
          <CardHeader title="Day by day" description="Visitors, visits and visits that pressed Play, by Pakistan date." />
          <CardBody>
            <TimeSeriesChart
              data={r?.daily}
              loading={q.isLoading}
              series={[
                { key: "visitors", label: "Visitors", color: 1 },
                { key: "visits", label: "Visits", color: 2 },
                { key: "clicked", label: "Pressed Play", color: 3 },
              ]}
            />
          </CardBody>
        </Card>
        <Card>
          <CardHeader title="What this tells you" description="Read from the numbers on this page." />
          <CardBody>
            <Notes items={r ? notesFor(r, vs) : []} loading={q.isLoading} />
          </CardBody>
        </Card>
      </div>

      <Card>
        <CardHeader
          title={
            <span className="inline-flex items-center gap-2">
              <Radio className={cn("size-4", r?.live.now ? "text-ok" : "text-muted")} aria-hidden /> On the site now: {format.number(r?.live.now)}
            </span>
          }
          description="The 15 newest visits. Active in the last 5 minutes counts as now. Refreshes every minute."
        />
        <Table>
          <thead>
            <tr>
              <Th>When</Th>
              <Th>From</Th>
              <Th>Came via</Th>
              <Th>First page</Th>
              <Th className="text-right">Pages</Th>
              <Th className="text-right">Time</Th>
              <Th>Device</Th>
              <Th>What they did</Th>
            </tr>
          </thead>
          <tbody>
            {(r?.live.recent ?? []).map((v, i) => (
              <Tr key={`${v.startedAt}-${i}`}>
                <Td className="whitespace-nowrap text-text-2">
                  <Time iso={v.at} />
                </Td>
                <Td className="whitespace-nowrap">
                  {flag(v.country)} {where(v)}
                </Td>
                <Td>{sourceName(v.source)}</Td>
                <Td className="max-w-[220px] truncate font-mono text-[12.5px]" title={v.path}>
                  {pageName(v.path)}
                </Td>
                <Td className="text-right tabular-nums">{v.pages}</Td>
                <Td className="text-right tabular-nums">{v.seconds ? format.duration(v.seconds) : "—"}</Td>
                <Td className="whitespace-nowrap text-text-2">
                  {v.device} · {v.os} · {v.browser}
                </Td>
                <Td className="whitespace-nowrap">
                  {v.did === "clicked" ? (
                    <span className="inline-flex items-center gap-1 text-ok">
                      <MousePointerClick className="size-3.5" aria-hidden /> Pressed Play
                    </span>
                  ) : v.did === "reading" ? (
                    <span className="text-info">Reading now</span>
                  ) : (
                    <span className="text-muted">Left</span>
                  )}
                </Td>
              </Tr>
            ))}
            {r && !r.live.recent.length && (
              <Tr>
                <Td colSpan={8} className="text-center text-muted">
                  No visits yet
                </Td>
              </Tr>
            )}
          </tbody>
        </Table>
      </Card>

      <Card>
        <CardHeader title="Where visits come from" description="From the link's ?utm_ tags, the site that sent them, or the app they opened the link in. Shared game links are invites people sent from the game." />
        <Table>
          <thead>
            <tr>
              <Th>Channel</Th>
              <Th className="text-right">Visitors</Th>
              <Th className="text-right">Visits</Th>
              <Th className="text-right">Engaged</Th>
              <Th className="text-right">Pressed Play</Th>
            </tr>
          </thead>
          <tbody>
            {(r?.sources ?? []).map((s) => (
              <Tr key={`${s.source}-${s.medium}`}>
                <Td>
                  {sourceName(s.source)} <span className="text-xs text-muted">{s.medium}</span>
                </Td>
                <Td className="text-right tabular-nums">{format.number(s.visitors)}</Td>
                <Td className="text-right tabular-nums">{format.number(s.visits)}</Td>
                <Td className="text-right tabular-nums">{share(s.engaged, s.visits)}</Td>
                <Td className="text-right tabular-nums">
                  {format.number(s.clicked)} <span className="text-xs text-muted">({share(s.clicked, s.visits)})</span>
                </Td>
              </Tr>
            ))}
            <EmptyRow show={!!r && !r.sources.length} cols={5} />
          </tbody>
        </Table>
      </Card>

      {r && r.campaigns.length > 0 && (
        <Card>
          <CardHeader title="Your campaigns" description="Links you tagged yourself, like play.fawadiqbal.dev/?utm_source=facebook&utm_campaign=eid-post. One per post, so you know which one worked." />
          <Table>
            <thead>
              <tr>
                <Th>Campaign</Th>
                <Th>Channel</Th>
                <Th className="text-right">Visits</Th>
                <Th className="text-right">Pressed Play</Th>
              </tr>
            </thead>
            <tbody>
              {r.campaigns.map((x) => (
                <Tr key={`${x.campaign}-${x.source}`}>
                  <Td className="font-mono text-[12.5px]">{x.campaign}</Td>
                  <Td>{sourceName(x.source)}</Td>
                  <Td className="text-right tabular-nums">{format.number(x.visits)}</Td>
                  <Td className="text-right tabular-nums">{share(x.clicked, x.visits)}</Td>
                </Tr>
              ))}
            </tbody>
          </Table>
        </Card>
      )}

      <div className="grid gap-5 lg:grid-cols-2">
        <Card>
          <CardHeader title="Pages people land on" description="The first page of each visit. Green: most of its visits press Play." />
          <Table>
            <thead>
              <tr>
                <Th>Page</Th>
                <Th className="text-right">Visits</Th>
                <Th className="text-right">Pressed Play</Th>
                <Th className="text-right">Left at once</Th>
              </tr>
            </thead>
            <tbody>
              {(r?.landing ?? []).map((l) => (
                <Tr key={l.path}>
                  <Td className="max-w-[240px] truncate font-mono text-[12.5px]" title={l.path}>
                    {pageName(l.path)}
                  </Td>
                  <Td className="text-right tabular-nums">{format.number(l.visits)}</Td>
                  <Td className={cn("text-right tabular-nums", l.visits >= 5 && l.clicked / l.visits >= 0.5 && "text-ok")}>{share(l.clicked, l.visits)}</Td>
                  <Td className="text-right tabular-nums">{share(l.bounced, l.visits)}</Td>
                </Tr>
              ))}
              <EmptyRow show={!!r && !r.landing.length} cols={4} />
            </tbody>
          </Table>
        </Card>
        <Card>
          <CardHeader title="Most viewed pages" description="Every page view, not just the first of a visit." />
          <Table>
            <thead>
              <tr>
                <Th>Page</Th>
                <Th className="text-right">Views</Th>
                <Th className="text-right">Visits</Th>
              </tr>
            </thead>
            <tbody>
              {(r?.pages ?? []).map((l) => (
                <Tr key={l.path}>
                  <Td className="max-w-[240px] truncate font-mono text-[12.5px]" title={l.path}>
                    {pageName(l.path)}
                  </Td>
                  <Td className="text-right tabular-nums">{format.number(l.views)}</Td>
                  <Td className="text-right tabular-nums">{format.number(l.visits)}</Td>
                </Tr>
              ))}
              <EmptyRow show={!!r && !r.pages.length} cols={3} />
            </tbody>
          </Table>
        </Card>
      </div>

      <Card>
        <CardHeader title="Buttons that get pressed" description="Every Play button into the game: in the top bar, on the page itself, or in the footer, and where in the game it went." />
        <Table>
          <thead>
            <tr>
              <Th>Button</Th>
              <Th>Goes to</Th>
              <Th className="text-right">Presses</Th>
              <Th className="text-right">Visits</Th>
            </tr>
          </thead>
          <tbody>
            {(r?.buttons ?? []).map((b) => (
              <Tr key={b.button}>
                <Td className="font-mono text-[12.5px]">{b.button}</Td>
                <Td className="font-mono text-[12.5px] text-text-2">{b.target ?? "—"}</Td>
                <Td className="text-right tabular-nums">{format.number(b.clicks)}</Td>
                <Td className="text-right tabular-nums">{format.number(b.visits)}</Td>
              </Tr>
            ))}
            <EmptyRow show={!!r && !r.buttons.length} cols={4} />
          </tbody>
        </Table>
      </Card>

      <div className="grid gap-5 lg:grid-cols-2">
        <Card>
          <CardHeader title="Where visitors are" description="Worked out from the visitor's network by Vercel; the address itself is never stored." />
          <CardBody className="grid gap-5 sm:grid-cols-2">
            <Bars title="Countries" items={(r?.countries ?? []).map((x) => ({ label: `${flag(x.country)} ${countryName(x.country)}`, value: x.visitors }))} />
            <Bars title="Cities" items={(r?.cities ?? []).map((x) => ({ label: `${flag(x.country)} ${where(x)}`, value: x.visitors }))} />
          </CardBody>
        </Card>
        <Card>
          <CardHeader title="What they use" description="Visitors by device, system, browser and language. Design and test for the biggest part of each." />
          <CardBody className="grid gap-5 sm:grid-cols-2">
            <Bars title="Device" items={(r?.devices.device ?? []).map((x) => ({ label: x.name[0].toUpperCase() + x.name.slice(1), value: x.visitors }))} />
            <Bars title="System" items={(r?.devices.os ?? []).map((x) => ({ label: x.name, value: x.visitors }))} />
            <Bars title="Browser" items={(r?.devices.browser ?? []).map((x) => ({ label: x.name, value: x.visitors }))} />
            <Bars title="Language" items={(r?.devices.lang ?? []).map((x) => ({ label: langName(x.name), value: x.visitors }))} />
          </CardBody>
        </Card>
      </div>
    </div>
  );
}

function Kpi({ label, help, loading, cur, prev, vs, sub }: { label: string; help: string; loading: boolean; cur?: number; prev?: number; vs: string; sub?: React.ReactNode }) {
  return <KpiCard label={label} help={help} loading={loading} value={format.number(cur)} sub={sub} delta={cur != null && prev != null && <Delta cur={cur} prev={prev} label={vs} />} />;
}

function Notes({ items, loading }: { items: { tone: Tone; text: string }[]; loading: boolean }) {
  if (loading) return <p className="text-sm text-muted">Reading the numbers…</p>;
  if (!items.length) return <p className="text-sm text-muted">Nothing to say yet. Notes show up once there are a few visits.</p>;
  return (
    <ul className="space-y-2">
      {items.map((n) => {
        const Icon = n.tone === "good" ? ThumbsUp : n.tone === "bad" ? ThumbsDown : Lightbulb;
        return (
          <li key={n.text} className="flex items-start gap-2.5 text-sm">
            <Icon className={cn("mt-0.5 size-4 shrink-0", n.tone === "good" ? "text-ok" : n.tone === "bad" ? "text-bad" : "text-info")} aria-hidden />
            <span>{n.text}</span>
          </li>
        );
      })}
    </ul>
  );
}

function Bars({ title, items }: { title: string; items: { label: string; value: number }[] }) {
  const total = items.reduce((a, b) => a + b.value, 0);
  const max = Math.max(1, ...items.map((i) => i.value));
  return (
    <div>
      <p className="mb-2 text-xs font-medium text-muted">{title}</p>
      {items.length ? (
        <ul className="space-y-2">
          {items.slice(0, 8).map((i) => (
            <li key={i.label}>
              <div className="mb-0.5 flex items-baseline justify-between gap-2 text-sm">
                <span className="truncate">{i.label}</span>
                <span className="shrink-0 text-xs text-text-2 tabular-nums">
                  {format.number(i.value)} · {share(i.value, total)}
                </span>
              </div>
              <div className="h-1.5 rounded-full bg-surface-2">
                <div className="h-full rounded-full bg-[var(--chart-1)]" style={{ width: `${(i.value / max) * 100}%` }} />
              </div>
            </li>
          ))}
        </ul>
      ) : (
        <p className="text-sm text-muted">No data yet</p>
      )}
    </div>
  );
}

function EmptyRow({ show, cols }: { show: boolean; cols: number }) {
  if (!show) return null;
  return (
    <Tr>
      <Td colSpan={cols} className="text-center text-muted">
        No visits in this window
      </Td>
    </Tr>
  );
}

