"use client";

import { Bot, DoorOpen, Gamepad2, Hourglass, Users } from "lucide-react";
import { useRouter } from "next/navigation";

import { Coins, Time } from "@/components/common/bits";
import { PageHeader } from "@/components/common/page";
import { StatCard } from "@/components/common/stat-card";
import { DataTable, type Column } from "@/components/data-table/data-table";
import { FilterBar, FilterSelect, ResetFilters, SearchInput } from "@/components/data-table/filters";
import { Badge } from "@/components/ui/badge";
import { useUrlState } from "@/hooks/use-url-state";
import { format } from "@/lib/format";
import { GAME_TITLES, gameTitle } from "@/lib/games";

import { ROOM_KIND_NAMES, ROOM_STATUS_NAMES, ROOM_STATUS_TONE, roomHref, roomKind, useRooms, type RoomRow, type RoomStatus } from "./api";

const DEFAULTS = { status: "", game: "", kind: "", q: "" };

export function RoomStatusBadge({ status }: { status: RoomStatus }) {
  return (
    <Badge tone={ROOM_STATUS_TONE[status]} dot>
      {ROOM_STATUS_NAMES[status]}
    </Badge>
  );
}

export function RoomsPage() {
  const router = useRouter();
  const [f, setF, reset] = useUrlState(DEFAULTS);
  const q = useRooms(f);
  const c = q.data?.counts;
  const filtered = Object.entries(f).some(([k, v]) => v !== DEFAULTS[k as keyof typeof DEFAULTS]);

  const columns: Column<RoomRow>[] = [
    {
      id: "room",
      header: "Room",
      cell: (r) => (
        <span className="min-w-0">
          <span className="block font-medium text-text">
            {r.name} <span className="font-mono text-xs font-normal text-muted">{r.code}</span>
          </span>
          <span className="block text-xs text-muted">
            {gameTitle(r.game)} · {roomKind(r)}
            {r.isPublic && " · Open to anyone"}
          </span>
        </span>
      ),
      className: "min-w-56",
    },
    { id: "status", header: "Status", cell: (r) => <RoomStatusBadge status={r.status} /> },
    {
      id: "players",
      header: "Players",
      align: "right",
      cell: (r) => (
        <span className="inline-flex items-center gap-1.5 tabular">
          {r.players}
          <span className="text-muted">/{r.maxPlayers}</span>
          {r.bots > 0 && (
            <span className="inline-flex items-center gap-0.5 text-xs text-muted" title={`${r.bots} bot${r.bots === 1 ? "" : "s"}`}>
              <Bot className="size-3" />
              {r.bots}
            </span>
          )}
        </span>
      ),
    },
    { id: "stake", header: "Pot", cell: (r) => (r.pot ? <Coins value={r.pot} /> : r.stake ? <span className="text-text-2">{format.number(r.stake)} each</span> : <span className="text-muted">Free</span>), align: "right", className: "hidden sm:table-cell" },
    { id: "host", header: "Host", cell: (r) => <span className="text-text-2">{r.hostName}</span>, className: "hidden lg:table-cell" },
    { id: "round", header: "Game", cell: (r) => <span className="tabular text-text-2">{r.round ? `#${r.round}` : "—"}</span>, align: "right", className: "hidden lg:table-cell" },
    { id: "updated", header: "Last move", cell: (r) => <Time iso={r.updatedAt} className="text-text-2" /> },
  ];

  return (
    <div>
      <PageHeader title="Live rooms" description="Rooms open right now, playing first. Rooms close by themselves after a match, so finished ones leave this list within the hour. Refreshes every 15 seconds." />

      <div className="mb-5 grid grid-cols-2 gap-3 lg:grid-cols-4">
        <StatCard label="Playing now" value={c ? format.number(c.playing) : "—"} icon={Gamepad2} tone="warn" loading={q.isLoading} />
        <StatCard label="Players in a game" value={c ? format.number(c.playersInGames) : "—"} icon={Users} tone="primary" loading={q.isLoading} hint="Bots not counted" />
        <StatCard label="Waiting to start" value={c ? format.number(c.lobby) : "—"} icon={Hourglass} tone="info" loading={q.isLoading} />
        <StatCard label="Coins in pots" value={c ? <Coins value={c.staked} /> : "—"} icon={DoorOpen} tone="money" loading={q.isLoading} hint="Paid out when each game ends" />
      </div>

      <DataTable
        columns={columns}
        rows={q.data?.rows ?? []}
        getRowId={(r) => r.id}
        loading={q.isLoading}
        error={q.error}
        onRetry={() => void q.refetch()}
        onRowClick={(r) => router.push(roomHref(r.id))}
        empty={{ icon: DoorOpen, title: filtered ? "No rooms match these filters" : "No rooms open right now" }}
        toolbar={
          <FilterBar>
            <SearchInput value={f.q} onChange={(q) => setF({ q })} placeholder="Code, room or player name" />
            <FilterSelect label="Status" value={f.status} onChange={(status) => setF({ status })} options={Object.entries(ROOM_STATUS_NAMES).map(([value, label]) => ({ value, label }))} />
            <FilterSelect label="Game" value={f.game} onChange={(game) => setF({ game })} options={Object.entries(GAME_TITLES).map(([value, label]) => ({ value, label }))} />
            <FilterSelect label="Kind" value={f.kind} onChange={(kind) => setF({ kind })} options={Object.entries(ROOM_KIND_NAMES).map(([value, label]) => ({ value, label }))} />
            <ResetFilters show={filtered} onReset={reset} />
          </FilterBar>
        }
      />
    </div>
  );
}
