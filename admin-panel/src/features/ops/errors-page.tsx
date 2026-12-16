"use client";

import { Bug, CalendarClock, Layers, Users } from "lucide-react";
import { useRouter } from "next/navigation";

import { TimeSeriesChart } from "@/components/charts/time-series";
import { Time } from "@/components/common/bits";
import { PageHeader } from "@/components/common/page";
import { StatCard } from "@/components/common/stat-card";
import { DataTable, type Column } from "@/components/data-table/data-table";
import { FilterBar, FilterSelect, ResetFilters, SearchInput } from "@/components/data-table/filters";
import { Badge } from "@/components/ui/badge";
import { Card, CardBody, CardHeader } from "@/components/ui/card";
import { Segmented } from "@/components/ui/controls";
import { useUrlState } from "@/hooks/use-url-state";
import { format } from "@/lib/format";

import { errorHref, useErrors, type ErrorGroup } from "./api";

const DEFAULTS = { days: "7", q: "", version: "" };

/** "https://…/js/app.js" → "app.js". */
export const fileName = (s: string | null) => (s ? (s.split("?")[0].split("/").pop() || s) : null);

export function ErrorsPage() {
  const router = useRouter();
  const [f, setF, reset] = useUrlState(DEFAULTS);
  const days = Number(f.days) || 7;
  const q = useErrors({ days, q: f.q, version: f.version });
  const d = q.data;
  const filtered = f.q !== "" || f.version !== "";

  const columns: Column<ErrorGroup>[] = [
    {
      id: "msg",
      header: "Error",
      cell: (g) => (
        <span className="block max-w-xl min-w-56">
          <span className="block font-mono text-[13px] break-words text-text">{g.message}</span>
          {g.source && (
            <span className="block font-mono text-xs text-muted">
              {fileName(g.source)}
              {g.line ? `:${g.line}` : ""}
            </span>
          )}
        </span>
      ),
    },
    { id: "count", header: "Times", cell: (g) => <span className="font-medium tabular">{format.number(g.count)}</span>, align: "right" },
    { id: "players", header: "Players", cell: (g) => <span className="tabular text-text-2">{format.number(g.players)}</span>, align: "right" },
    {
      id: "ver",
      header: "App version",
      cell: (g) => (
        <span className="flex flex-wrap gap-1">
          {(g.versions ?? []).slice(0, 3).map((v) => (
            <Badge key={v} tone="outline">
              {v}
            </Badge>
          ))}
          {(g.versions?.length ?? 0) > 3 && <span className="text-xs text-muted">+{g.versions!.length - 3}</span>}
        </span>
      ),
      className: "hidden lg:table-cell",
    },
    { id: "first", header: "First seen", cell: (g) => <Time iso={g.first} className="text-text-2" />, className: "hidden md:table-cell" },
    { id: "last", header: "Last seen", cell: (g) => <Time iso={g.last} className="text-text-2" /> },
  ];

  return (
    <div>
      <PageHeader
        title="Crash reports"
        description="Errors from players' phones, grouped by message and place in the code. Each phone sends at most 5 a visit; reports are kept for 30 days."
        actions={
          <Segmented
            value={String(days)}
            onChange={(days) => setF({ days })}
            options={[
              { value: "1", label: "Today" },
              { value: "7", label: "7 days" },
              { value: "30", label: "30 days" },
            ]}
          />
        }
      />

      <div className="mb-5 grid grid-cols-2 gap-3 lg:grid-cols-4">
        <StatCard label="Reports" value={d ? format.number(d.total) : "—"} icon={Bug} tone={d && d.total ? "bad" : "neutral"} loading={q.isLoading} />
        <StatCard label="Players affected" value={d ? format.number(d.players) : "—"} icon={Users} tone="warn" loading={q.isLoading} />
        <StatCard label="Different errors" value={d ? format.number(d.groups.length) : "—"} icon={Layers} tone="info" loading={q.isLoading} />
        <StatCard label="Newest" value={d?.groups[0] ? <Time iso={d.groups.reduce((a, g) => (g.last > a ? g.last : a), d.groups[0].last)} /> : "—"} icon={CalendarClock} loading={q.isLoading} />
      </div>

      {days > 1 && (
        <Card className="mb-5">
          <CardHeader title="Reports a day" />
          <CardBody>
            <TimeSeriesChart kind="bar" data={d?.byDay} loading={q.isLoading} height={160} series={[{ key: "count", label: "Reports", color: 5 }]} />
          </CardBody>
        </Card>
      )}

      <DataTable
        columns={columns}
        rows={d?.groups ?? []}
        getRowId={(g) => g.key}
        loading={q.isLoading}
        error={q.error}
        onRetry={() => void q.refetch()}
        onRowClick={(g) => router.push(errorHref(g.key))}
        empty={{ icon: Bug, title: filtered ? "No errors match" : "No crash reports", description: filtered ? undefined : "Nothing went wrong on players' phones in this time." }}
        toolbar={
          <FilterBar>
            <SearchInput value={f.q} onChange={(q) => setF({ q })} placeholder="Error text or file" />
            <FilterSelect
              label="App version"
              value={f.version}
              onChange={(version) => setF({ version })}
              options={(d?.versions ?? []).filter((v) => v.version).map((v) => ({ value: v.version, label: `${v.version} (${format.number(v.count)})` }))}
            />
            <ResetFilters show={filtered} onReset={() => { reset(); setF({ days: f.days }); }} />
          </FilterBar>
        }
      />
    </div>
  );
}
