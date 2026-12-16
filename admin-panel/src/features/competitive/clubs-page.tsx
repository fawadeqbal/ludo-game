"use client";

import { Shield } from "lucide-react";
import { useRouter } from "next/navigation";

import { Time } from "@/components/common/bits";
import { PageHeader } from "@/components/common/page";
import { DataTable, type Column } from "@/components/data-table/data-table";
import { FilterBar, FilterSelect, ResetFilters, SearchInput } from "@/components/data-table/filters";
import { useUrlState } from "@/hooks/use-url-state";
import { format } from "@/lib/format";

import { clubHref, useClubs, type ClubRow } from "./api";

const DEFAULTS = { q: "", sort: "" };

export const EMBLEMS: Record<string, string> = { shield: "🛡️", crown: "👑", star: "⭐", fire: "🔥", bolt: "⚡", rocket: "🚀", lion: "🦁", eagle: "🦅" };

export function ClubName({ c, size = "sm" }: { c: Pick<ClubRow, "name" | "tag" | "emblem">; size?: "sm" | "lg" }) {
  return (
    <span className="flex min-w-0 items-center gap-2.5">
      <span className={size === "lg" ? "flex size-11 items-center justify-center rounded-xl bg-surface-2 text-2xl" : "flex size-8 items-center justify-center rounded-lg bg-surface-2 text-base"} aria-hidden>
        {EMBLEMS[c.emblem] ?? "🛡️"}
      </span>
      <span className="min-w-0">
        <span className="block truncate font-medium text-text">{c.name}</span>
        <span className="block font-mono text-xs font-normal text-muted">[{c.tag}]</span>
      </span>
    </span>
  );
}

export function ClubsPage() {
  const router = useRouter();
  const [f, setF, reset] = useUrlState(DEFAULTS);
  const q = useClubs(f);
  const filtered = Object.entries(f).some(([k, v]) => v !== DEFAULTS[k as keyof typeof DEFAULTS]);

  const columns: Column<ClubRow>[] = [
    { id: "club", header: "Club", cell: (c) => <ClubName c={c} />, className: "min-w-52" },
    { id: "owner", header: "Owner", cell: (c) => c.ownerName ?? <span className="text-muted">—</span>, className: "hidden sm:table-cell" },
    { id: "members", header: "Members", cell: (c) => <span className="tabular">{format.number(c.members)}</span>, align: "right" },
    { id: "month", header: "Points this month", cell: (c) => <span className="tabular font-medium">{format.short(c.monthPoints)}</span>, align: "right" },
    { id: "total", header: "All time", cell: (c) => <span className="tabular text-text-2">{format.short(c.totalPoints)}</span>, align: "right", className: "hidden md:table-cell" },
    { id: "made", header: "Made", cell: (c) => <Time iso={c.createdAt} className="text-text-2" />, className: "hidden lg:table-cell" },
  ];

  return (
    <div>
      <PageHeader title="Clubs" description="Player clubs, with the points their members won this month. Search by name, tag or club code." />
      <DataTable
        columns={columns}
        rows={q.data ?? []}
        getRowId={(c) => c.id}
        loading={q.isLoading}
        error={q.error}
        onRetry={() => void q.refetch()}
        onRowClick={(c) => router.push(clubHref(c.id))}
        empty={{ icon: Shield, title: filtered ? "No clubs match this search" : "No clubs yet" }}
        toolbar={
          <FilterBar
            end={
              <FilterSelect
                label="Sort"
                value={f.sort}
                onChange={(sort) => setF({ sort })}
                allLabel="Most points this month"
                options={[
                  { value: "members", label: "Most members" },
                  { value: "newest", label: "Newest" },
                ]}
              />
            }
          >
            <SearchInput value={f.q} onChange={(q) => setF({ q })} placeholder="Name, tag or code" />
            <ResetFilters show={filtered} onReset={reset} />
          </FilterBar>
        }
      />
    </div>
  );
}
