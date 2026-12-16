"use client";

import { useQueryClient } from "@tanstack/react-query";
import { CheckCheck, CircleSlash, Flag, MessageSquareWarning, RotateCcw } from "lucide-react";
import * as React from "react";
import { toast } from "sonner";

import { Time, UserCell } from "@/components/common/bits";
import { useConfirm } from "@/components/common/confirm";
import { PageHeader } from "@/components/common/page";
import { StatCard } from "@/components/common/stat-card";
import { DataTable, type Column } from "@/components/data-table/data-table";
import { BulkBar, FilterBar, FilterSelect, ResetFilters, SearchInput } from "@/components/data-table/filters";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Segmented } from "@/components/ui/controls";
import { useCan } from "@/features/auth/session";
import { useUrlState } from "@/hooks/use-url-state";
import { rpc } from "@/lib/api/client";
import { format } from "@/lib/format";
import { P } from "@/lib/permissions";

import { opsKeys, REASON_NAMES, REPORT_STATUS_NAMES, REPORT_STATUS_TONE, useReports, type Report, type ReportStatus } from "./api";

const DEFAULTS = { status: "open", reason: "", q: "" };

export function ReportsPage() {
  const [f, setF, reset] = useUrlState(DEFAULTS);
  const q = useReports(f);
  const can = useCan();
  const confirm = useConfirm();
  const qc = useQueryClient();
  // The selection belongs to one set of filters: changing a filter starts with nothing selected.
  const fkey = JSON.stringify(f);
  const [sel, setSel] = React.useState<{ k: string; s: Set<string> }>({ k: fkey, s: new Set() });
  const selected = sel.k === fkey ? sel.s : new Set<string>();
  const setSelected = (s: Set<string>) => setSel({ k: fkey, s });
  const filtered = f.reason !== "" || f.q !== "";
  const canResolve = can(P.ModerationResolve);
  const c = q.data?.counts;

  const handle = (ids: number[], status: ReportStatus, who: string) =>
    confirm({
      title: status === "resolved" ? `Resolve ${who}?` : status === "dismissed" ? `Dismiss ${who}?` : `Open ${who} again?`,
      description:
        status === "resolved"
          ? "Use this once you've acted, for example muted or banned the player from their page."
          : status === "dismissed"
            ? "Use this when nothing was wrong. The player who reported isn't told either way."
            : "It goes back into the open queue.",
      confirmLabel: status === "resolved" ? "Resolve" : status === "dismissed" ? "Dismiss" : "Open again",
      reason: status === "open" ? undefined : { label: "Note for the team (optional)", placeholder: status === "resolved" ? "e.g. Muted for a day" : "e.g. Normal game chat" },
      action: async ({ reason }) => {
        const n = await rpc<number>("admin_reports_handle", { p_ids: ids, p_status: status, p_note: reason || null });
        toast.success(`${n} ${n === 1 ? "report" : "reports"} ${status === "open" ? "opened again" : status}`);
        setSelected(new Set());
        await qc.invalidateQueries({ queryKey: opsKeys.reports });
        await qc.invalidateQueries({ queryKey: opsKeys.badges });
      },
    });

  const columns: Column<Report>[] = [
    {
      id: "who",
      header: "Reported player",
      cell: (r) => (
        <span className="flex flex-col gap-1">
          <UserCell user={{ id: r.userId, name: r.name }} size={28} />
          <span className="flex flex-wrap gap-1">
            {r.openOnPlayer > 1 && <Badge tone="bad">{r.openOnPlayer} open reports</Badge>}
            {r.bannedUntil && <Badge tone="bad">Banned</Badge>}
            {r.mutedUntil && <Badge tone="warn">Muted</Badge>}
          </span>
        </span>
      ),
      className: "min-w-48",
    },
    {
      id: "why",
      header: "What happened",
      cell: (r) => (
        <span className="block max-w-md min-w-48">
          <Badge tone={r.reason === "cheating" || r.reason === "abuse" ? "bad" : "neutral"}>{REASON_NAMES[r.reason] ?? r.reason}</Badge>
          {r.note && <span className="mt-1 block text-sm break-words text-text">“{r.note}”</span>}
          {r.roomCode && <span className="mt-0.5 block font-mono text-xs text-muted">Room {r.roomCode}</span>}
        </span>
      ),
    },
    {
      id: "by",
      header: "Reported by",
      cell: (r) => (r.reporterId ? <UserCell user={{ id: r.reporterId, name: r.reporterName ?? "Unknown" }} size={24} /> : <span className="text-muted">Deleted account</span>),
      className: "hidden lg:table-cell",
    },
    { id: "at", header: "When", cell: (r) => <Time iso={r.createdAt} className="text-text-2" /> },
    {
      id: "status",
      header: "Status",
      cell: (r) => (
        <span className="block">
          <Badge tone={REPORT_STATUS_TONE[r.status]} dot>
            {REPORT_STATUS_NAMES[r.status]}
          </Badge>
          {r.handledBy && (
            <span className="mt-0.5 block text-xs text-muted">
              {r.handledBy}
              {r.handledNote ? `: ${r.handledNote}` : ""}
            </span>
          )}
        </span>
      ),
      className: "hidden md:table-cell",
    },
    ...(canResolve
      ? [
          {
            id: "act",
            header: "",
            align: "right" as const,
            cell: (r: Report) =>
              r.status === "open" ? (
                <span className="inline-flex gap-1">
                  <Button size="sm" variant="ghost" onClick={() => void handle([r.id], "resolved", "this report")}>
                    Resolve
                  </Button>
                  <Button size="sm" variant="ghost" onClick={() => void handle([r.id], "dismissed", "this report")}>
                    Dismiss
                  </Button>
                </span>
              ) : (
                <Button size="sm" variant="ghost" onClick={() => void handle([r.id], "open", "this report")}>
                  <RotateCcw /> Open again
                </Button>
              ),
          },
        ]
      : []),
  ];

  const ids = [...selected].map(Number);
  return (
    <div>
      <PageHeader title="Reports" description="Reports players sent from each other's profiles. Open a player to mute, ban or rename them, then resolve the report here." />

      <div className="mb-5 grid grid-cols-2 gap-3 lg:grid-cols-4">
        <StatCard label="Open" value={c ? format.number(c.open) : "—"} icon={Flag} tone="warn" loading={q.isLoading} emphasis={!!c?.open} hint="Waiting for someone to look" />
        <StatCard label="Last 24 hours" value={c ? format.number(c.today) : "—"} icon={MessageSquareWarning} tone="info" loading={q.isLoading} />
        <StatCard label="Resolved" value={c ? format.number(c.resolved) : "—"} icon={CheckCheck} tone="ok" loading={q.isLoading} />
        <StatCard label="Dismissed" value={c ? format.number(c.dismissed) : "—"} icon={CircleSlash} loading={q.isLoading} />
      </div>

      <DataTable
        columns={columns}
        rows={q.data?.rows ?? []}
        getRowId={(r) => String(r.id)}
        loading={q.isLoading}
        error={q.error}
        onRetry={() => void q.refetch()}
        selection={canResolve && f.status === "open" ? { selected, onChange: setSelected } : undefined}
        empty={{ icon: Flag, title: f.status === "open" && !filtered ? "No open reports" : "No reports match these filters", description: f.status === "open" && !filtered ? "New reports show here as players send them." : undefined }}
        toolbar={
          <>
            <FilterBar
              end={
                <Segmented
                  value={f.status}
                  onChange={(status) => setF({ status })}
                  options={[
                    { value: "open", label: c ? `Open (${format.number(c.open)})` : "Open" },
                    { value: "resolved", label: "Resolved" },
                    { value: "dismissed", label: "Dismissed" },
                    { value: "all", label: "All" },
                  ]}
                />
              }
            >
              <SearchInput value={f.q} onChange={(q) => setF({ q })} placeholder="Player name" />
              <FilterSelect label="Reason" value={f.reason} onChange={(reason) => setF({ reason })} options={Object.entries(REASON_NAMES).map(([value, label]) => ({ value, label }))} />
              <ResetFilters show={filtered} onReset={() => { reset(); setF({ status: f.status }); }} />
            </FilterBar>
            <BulkBar count={selected.size} onClear={() => setSelected(new Set())}>
              <Button size="sm" variant="ghost" onClick={() => void handle(ids, "dismissed", `${ids.length} reports`)}>
                Dismiss
              </Button>
              <Button size="sm" onClick={() => void handle(ids, "resolved", `${ids.length} reports`)}>
                Resolve
              </Button>
            </BulkBar>
          </>
        }
      />
    </div>
  );
}
