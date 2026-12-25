"use client";

import { ChevronRight, FileClock } from "lucide-react";
import Link from "next/link";
import * as React from "react";

import { Time } from "@/components/common/bits";
import { DataTable, type Column } from "@/components/data-table/data-table";
import { Badge } from "@/components/ui/badge";
import type { AuditEntry } from "@/lib/api/types";
import { cn } from "@/lib/utils";

const TARGET_HREF: Record<string, (id: string) => string> = {
  player: (id) => `/players/view/?id=${id}`,
  staff: (id) => `/team/member/?id=${id}`,
  ticket: (id) => `/support/view/?id=${id}`,
};

const tone = (action: string) =>
  /ban|delete|remove|disable|reset|close|cancel|mute|sign_out/.test(action) ? "bad" : /adjust|grant|role|settings|edit|update|wallet|price/.test(action) ? "warn" : /add|create|enable|publish|send|unban|unmute|owner/.test(action) ? "ok" : "neutral";

/** Audit entries with expandable request data. Used on the audit page and user history. */
export function AuditTable({ rows, loading, error, onRetry, hasMore, loadingMore, onLoadMore, showTarget = true, toolbar }: {
  rows: AuditEntry[];
  loading?: boolean;
  error?: unknown;
  onRetry?: () => void;
  hasMore?: boolean;
  loadingMore?: boolean;
  onLoadMore?: () => void;
  showTarget?: boolean;
  toolbar?: React.ReactNode;
}) {
  const [open, setOpen] = React.useState<string | null>(null);
  const columns: Column<AuditEntry>[] = [
    {
      id: "action",
      header: "Action",
      cell: (e) => (
        <span className="flex items-center gap-2">
          <ChevronRight className={cn("size-3.5 text-muted transition-transform", open === e.id && "rotate-90")} />
          <Badge tone={tone(e.action)} className="font-mono">
            {e.action}
          </Badge>
        </span>
      ),
    },
    { id: "summary", header: "Details", cell: (e) => <span className="text-text-2">
          {e.summary}
          {e.reason && <span className="block text-xs text-muted">Reason: {e.reason}</span>}
        </span>, className: "min-w-48" },
    { id: "actor", header: "By", cell: (e) => <span className="text-text">{e.actorName}</span>, className: "hidden md:table-cell" },
    ...(showTarget
      ? [
          {
            id: "target",
            header: "On",
            cell: (e: AuditEntry) =>
              e.targetType && e.targetId ? (
                TARGET_HREF[e.targetType] ? (
                  <Link href={TARGET_HREF[e.targetType](e.targetId)} onClick={(ev) => ev.stopPropagation()} className="font-mono text-xs text-primary hover:underline">
                    {e.targetType}:{e.targetId.slice(-8)}
                  </Link>
                ) : (
                  <span className="font-mono text-xs text-muted">
                    {e.targetType}:{e.targetId.slice(-8)}
                  </span>
                )
              ) : (
                <span className="text-muted">—</span>
              ),
            className: "hidden lg:table-cell",
          } satisfies Column<AuditEntry>,
        ]
      : []),
    { id: "at", header: "When", cell: (e) => <Time iso={e.at} className="text-text-2" /> },
  ];

  const expanded = rows.find((r) => r.id === open);
  return (
    <>
      <DataTable
        columns={columns}
        rows={rows}
        getRowId={(e) => e.id}
        loading={loading}
        error={error}
        onRetry={onRetry}
        hasMore={hasMore}
        loadingMore={loadingMore}
        onLoadMore={onLoadMore}
        onRowClick={(e) => setOpen((o) => (o === e.id ? null : e.id))}
        empty={{ icon: FileClock, title: "No actions recorded" }}
        toolbar={toolbar}
      />
      {expanded && (
        <div className="mt-3 rounded-xl border border-line bg-surface p-4 text-sm shadow-card">
          <div className="mb-2 flex flex-wrap gap-x-6 gap-y-1 text-xs text-muted">
            <span>#{expanded.id}</span>
            <span>{expanded.actorName}</span>
            {expanded.targetType && (
              <span className="font-mono">
                {expanded.targetType}:{expanded.targetId}
              </span>
            )}
            {expanded.reason && <span>Reason: {expanded.reason}</span>}
          </div>
          <pre className="max-h-72 overflow-auto rounded-lg bg-surface-2 p-3 font-mono text-xs text-text-2">{expanded.details ? JSON.stringify(expanded.details, null, 2) : "No details"}</pre>
        </div>
      )}
    </>
  );
}
