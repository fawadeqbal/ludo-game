"use client";

import { Bot, Users } from "lucide-react";
import { useRouter } from "next/navigation";

import { Coins, Gems, Time, UserCell } from "@/components/common/bits";
import { PageHeader } from "@/components/common/page";
import { DataTable, type Column } from "@/components/data-table/data-table";
import { FilterBar, FilterSelect, ResetFilters, SearchInput } from "@/components/data-table/filters";
import { Badge } from "@/components/ui/badge";
import { Checkbox } from "@/components/ui/controls";
import { useCan } from "@/features/auth/session";
import { useUrlState } from "@/hooks/use-url-state";
import type { PlayerRow } from "@/lib/api/types";
import { format } from "@/lib/format";
import { P } from "@/lib/permissions";
import { avatarUrl } from "@/lib/supabase";

import { playerHref, usePlayers } from "./api";

const DEFAULTS = { q: "", kind: "", state: "", sort: "newest", bots: "" };

/** Banned, muted, guest, bot: the marks that change how you treat someone. */
export function playerStateBadges(p: Pick<PlayerRow, "guest" | "bot" | "bannedUntil" | "mutedUntil">) {
  return (
    <span className="flex flex-wrap gap-1">
      {p.bannedUntil && <Badge tone="bad">Banned</Badge>}
      {p.mutedUntil && <Badge tone="warn">Muted</Badge>}
      {p.guest && <Badge>Guest</Badge>}
      {p.bot && (
        <Badge tone="primary">
          <Bot /> Bot
        </Badge>
      )}
    </span>
  );
}

export const playerCell = (p: PlayerRow, sub?: React.ReactNode, size = 32) => (
  <UserCell user={{ id: p.id, name: p.name, avatarUrl: avatarUrl(p.avatarPath) ?? undefined, online: p.online }} size={size} sub={sub} />
);

export function PlayersPage() {
  const router = useRouter();
  const can = useCan();
  const [f, setF, reset] = useUrlState(DEFAULTS);
  const list = usePlayers(f);
  const filtered = Object.entries(f).some(([k, v]) => v !== DEFAULTS[k as keyof typeof DEFAULTS]);
  const wallet = can(P.WalletView);

  const columns: Column<PlayerRow>[] = [
    { id: "player", header: "Player", cell: (p) => playerCell(p, p.email ?? (p.friendCode ? `Code ${p.friendCode}` : p.guest ? "Guest account" : undefined)), className: "min-w-56" },
    { id: "state", header: "State", cell: playerStateBadges, className: "hidden md:table-cell" },
    { id: "level", header: "Level", cell: (p) => <span className="tabular">{p.level}</span>, align: "right", className: "hidden sm:table-cell" },
    { id: "games", header: "Games", cell: (p) => <span className="tabular">{format.number(p.games)}<span className="text-muted"> · {format.number(p.wins)} won</span></span>, align: "right", className: "hidden lg:table-cell" },
    ...(wallet
      ? [
          { id: "coins", header: "Coins", cell: (p: PlayerRow) => <Coins value={p.coins ?? 0} />, align: "right" as const, className: "hidden sm:table-cell" },
          { id: "gems", header: "Gems", cell: (p: PlayerRow) => <Gems value={p.gems ?? 0} />, align: "right" as const, className: "hidden lg:table-cell" },
        ]
      : []),
    { id: "seen", header: "Last active", cell: (p) => (p.online ? <Badge tone="ok" dot>Online</Badge> : <Time iso={p.lastSeenAt} className="text-text-2" />), className: "hidden xl:table-cell" },
    { id: "joined", header: "Joined", cell: (p) => <Time iso={p.createdAt} className="text-text-2" /> },
  ];

  return (
    <div>
      <PageHeader title="Players" description="Search by name, friend code, e-mail or player id. Click a row to open the profile." />
      <DataTable
        columns={columns}
        rows={list.rows}
        getRowId={(p) => p.id}
        loading={list.isLoading}
        error={list.error}
        onRetry={list.refetch}
        onRowClick={(p) => router.push(playerHref(p.id))}
        hasMore={list.hasNextPage}
        loadingMore={list.isFetchingNextPage}
        onLoadMore={list.fetchNextPage}
        rowClassName={(p) => (p.bannedUntil ? "opacity-70" : undefined)}
        empty={{ icon: Users, title: filtered ? "No players match these filters" : "No players yet", description: filtered ? "Try fewer filters or a different search." : undefined }}
        toolbar={
          <FilterBar
            end={
              <FilterSelect
                label="Sort"
                value={f.sort}
                onChange={(sort) => setF({ sort: sort || "newest" })}
                allLabel="Newest first"
                options={[
                  { value: "oldest", label: "Oldest first" },
                  { value: "seen", label: "Recently active" },
                  { value: "games", label: "Most games" },
                  ...(wallet ? [{ value: "coins", label: "Most coins" }] : []),
                ]}
              />
            }
          >
            <SearchInput value={f.q} onChange={(q) => setF({ q })} placeholder={can(P.PlayersPii) ? "Name, code, e-mail or id" : "Name, code, full e-mail or id"} />
            <FilterSelect label="Account" value={f.kind} onChange={(kind) => setF({ kind })} options={[{ value: "players", label: "Saved accounts" }, { value: "guests", label: "Guests" }]} />
            <FilterSelect
              label="State"
              value={f.state}
              onChange={(state) => setF({ state })}
              options={[
                { value: "online", label: "Online now" },
                { value: "banned", label: "Banned" },
                { value: "muted", label: "Muted in chat" },
              ]}
            />
            <label className="inline-flex h-8 cursor-pointer select-none items-center gap-2 rounded-lg px-2 text-xs font-medium text-text-2 hover:bg-surface-2">
              <Checkbox checked={f.bots === "1"} onCheckedChange={(on) => setF({ bots: on === true ? "1" : "" })} />
              Show bots
            </label>
            <ResetFilters show={filtered} onReset={reset} />
          </FilterBar>
        }
      />
    </div>
  );
}
