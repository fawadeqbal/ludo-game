"use client";

import { Crown, Swords } from "lucide-react";
import { useRouter } from "next/navigation";

import { Coins, Time } from "@/components/common/bits";
import { PageHeader } from "@/components/common/page";
import { DataTable, type Column } from "@/components/data-table/data-table";
import { FilterBar, FilterSelect, ResetFilters, SearchInput } from "@/components/data-table/filters";
import { Badge } from "@/components/ui/badge";
import { useUrlState } from "@/hooks/use-url-state";
import { format } from "@/lib/format";
import { gameTitle } from "@/lib/games";

import { FORMAT_NAMES, formatName, STATUS_NAMES, STATUS_TONE, tournamentHref, useTournaments, type TournamentRow, type TournamentStatus } from "./api";

const DEFAULTS = { q: "", status: "", format: "" };

export function TournamentStatusBadge({ status }: { status: TournamentStatus }) {
  return (
    <Badge tone={STATUS_TONE[status]} dot>
      {STATUS_NAMES[status]}
    </Badge>
  );
}

export function TournamentsPage() {
  const router = useRouter();
  const [f, setF, reset] = useUrlState(DEFAULTS);
  const q = useTournaments(f);
  const filtered = Object.entries(f).some(([k, v]) => v !== DEFAULTS[k as keyof typeof DEFAULTS]);

  const columns: Column<TournamentRow>[] = [
    {
      id: "name",
      header: "Tournament",
      cell: (t) => (
        <span className="min-w-0">
          <span className="block font-medium text-text">{t.name}</span>
          <span className="block text-xs text-muted">
            {gameTitle(t.game)} · {formatName(t.format)}
            {t.format === "clubs" && t.clubA && ` · ${t.clubA} v ${t.clubB ?? "?"}`}
          </span>
        </span>
      ),
      className: "min-w-56",
    },
    { id: "status", header: "Status", cell: (t) => <TournamentStatusBadge status={t.status} /> },
    { id: "players", header: "Players", cell: (t) => <span className="tabular">{t.players}<span className="text-muted">/{t.maxPlayers}</span></span>, align: "right" },
    { id: "fee", header: "Entry", cell: (t) => (t.fee ? <Coins value={t.fee} /> : <span className="text-muted">Free</span>), align: "right", className: "hidden sm:table-cell" },
    { id: "pot", header: "Prize pot", cell: (t) => (t.pot ? <Coins value={t.pot} /> : <span className="text-muted">—</span>), align: "right", className: "hidden md:table-cell" },
    {
      id: "champion",
      header: "Champion",
      cell: (t) =>
        t.championName ? (
          <span className="inline-flex items-center gap-1">
            <Crown className="size-3.5 text-money" /> {t.championName}
          </span>
        ) : (
          <span className="text-muted">{t.hostName ? `Host: ${t.hostName}` : "—"}</span>
        ),
      className: "hidden lg:table-cell",
    },
    { id: "made", header: "Created", cell: (t) => <Time iso={t.createdAt} className="text-text-2" /> },
  ];

  return (
    <div>
      <PageHeader title="Tournaments" description={`Every tournament players have made, newest first. Search by name or the 6-letter code. ${q.data ? `${format.number(q.data.length)} shown.` : ""}`} />
      <DataTable
        columns={columns}
        rows={q.data ?? []}
        getRowId={(t) => t.id}
        loading={q.isLoading}
        error={q.error}
        onRetry={() => void q.refetch()}
        onRowClick={(t) => router.push(tournamentHref(t.id))}
        empty={{ icon: Swords, title: filtered ? "No tournaments match these filters" : "No tournaments yet", description: filtered ? "Try fewer filters or a different search." : "They show here as soon as a player makes one." }}
        toolbar={
          <FilterBar>
            <SearchInput value={f.q} onChange={(q) => setF({ q })} placeholder="Name or code" />
            <FilterSelect label="Status" value={f.status} onChange={(status) => setF({ status })} options={Object.entries(STATUS_NAMES).map(([value, label]) => ({ value, label }))} />
            <FilterSelect label="Format" value={f.format} onChange={(format) => setF({ format })} options={Object.entries(FORMAT_NAMES).map(([value, label]) => ({ value, label }))} />
            <ResetFilters show={filtered} onReset={reset} />
          </FilterBar>
        }
      />
    </div>
  );
}
