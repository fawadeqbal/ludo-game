"use client";

import { useQuery } from "@tanstack/react-query";

import { PageHeader } from "@/components/common/page";
import { DateRange, FilterBar, FilterSelect, ResetFilters, SearchInput } from "@/components/data-table/filters";
import { useCursorQuery } from "@/hooks/use-cursor-query";
import { useUrlState } from "@/hooks/use-url-state";
import { rpc } from "@/lib/api/client";
import type { AuditEntry, Page } from "@/lib/api/types";

import { AuditTable } from "./audit-table";

const DEFAULTS = { q: "", action: "", targetType: "", from: "", to: "" };

export function AuditPage() {
  const [f, setF, reset] = useUrlState(DEFAULTS);
  const actions = useQuery({ queryKey: ["audit", "actions"], queryFn: ({ signal }) => rpc<{ action: string; count: number }[]>("admin_audit_actions", undefined, { signal }), staleTime: 60_000 });
  const list = useCursorQuery<AuditEntry>(["audit", "list", f], (cursor, signal) => rpc<Page<AuditEntry>>("admin_audit_list", { p_cursor: cursor ?? null, p_limit: 40, p_q: f.q, p_action: f.action, p_target_type: f.targetType, p_from: f.from, p_to: f.to }, { signal }));
  const groups = [...new Set((actions.data ?? []).map((a) => a.action.split(".")[0]))];
  const filtered = Object.values(f).some(Boolean);

  return (
    <div>
      <PageHeader title="Audit log" description="Every change anyone made in this panel, with who, when and why. Click a row to see the details." />
      <AuditTable
        rows={list.rows}
        loading={list.isLoading}
        error={list.error}
        onRetry={list.refetch}
        hasMore={list.hasNextPage}
        loadingMore={list.isFetchingNextPage}
        onLoadMore={list.fetchNextPage}
        toolbar={
          <FilterBar>
            <SearchInput value={f.q} onChange={(q) => setF({ q })} placeholder="Staff name, details or target id" />
            <FilterSelect
              label="Action"
              value={f.action}
              onChange={(action) => setF({ action })}
              options={[...groups.map((g) => ({ value: `${g}.`, label: `${g}.* (all)` })), ...(actions.data ?? []).map((a) => ({ value: a.action, label: `${a.action} · ${a.count}` }))]}
            />
            <FilterSelect
              label="On"
              value={f.targetType}
              onChange={(targetType) => setF({ targetType })}
              options={["player", "staff", "role", "settings", "economy", "season", "tournament", "club", "content", "room", "push"].map((t) => ({ value: t, label: t }))}
            />
            <DateRange from={f.from} to={f.to} onChange={(r) => setF(r)} />
            <ResetFilters show={filtered} onReset={reset} />
          </FilterBar>
        }
      />
    </div>
  );
}
