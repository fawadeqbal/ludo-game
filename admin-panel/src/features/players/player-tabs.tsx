"use client";

import { Trash2 } from "lucide-react";
import * as React from "react";

import { Coins, Gems, Time, UserCell } from "@/components/common/bits";
import { useConfirm } from "@/components/common/confirm";
import { EmptyState } from "@/components/common/page";
import { DataTable, type Column } from "@/components/data-table/data-table";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Segmented, Skeleton } from "@/components/ui/controls";
import { Textarea } from "@/components/ui/input";
import { AuditTable } from "@/features/audit/audit-table";
import { useCan } from "@/features/auth/session";
import { useAction } from "@/hooks/use-action";
import { useCursorQuery } from "@/hooks/use-cursor-query";
import { rpc } from "@/lib/api/client";
import type { AuditEntry, ChatLine, Page, PlayerFriend, PlayerGame, WalletEntry } from "@/lib/api/types";
import { whyLabel } from "@/lib/catalog";
import { format } from "@/lib/format";
import { gameTitle } from "@/lib/games";
import { P } from "@/lib/permissions";
import { avatarUrl } from "@/lib/supabase";

import { playerKeys, usePlayerChat, usePlayerFriends, usePlayerGames, usePlayerNotes, usePlayerWallet } from "./api";

type Paged = { isLoading: boolean; error: unknown; refetch: () => void; hasNextPage: boolean; isFetchingNextPage: boolean; fetchNextPage: () => void };
const paging = (q: Paged) => ({ loading: q.isLoading, error: q.error, onRetry: q.refetch, hasMore: q.hasNextPage, loadingMore: q.isFetchingNextPage, onLoadMore: q.fetchNextPage });

const place = (rank: number) => (rank === 1 ? "1st" : rank === 2 ? "2nd" : rank === 3 ? "3rd" : `${rank}th`);

const gameColumns: Column<PlayerGame>[] = [
  { id: "game", header: "Game", cell: (g) => <span className="font-medium text-text">{gameTitle(g.game)}</span>, className: "min-w-36" },
  {
    id: "place",
    header: "Finished",
    cell: (g) =>
      g.forfeit ? (
        <Badge tone="warn">Left early</Badge>
      ) : (
        <Badge tone={g.rank === 1 ? "ok" : "neutral"}>
          {place(g.rank)} of {g.players}
        </Badge>
      ),
  },
  { id: "score", header: "Score", cell: (g) => <span className="tabular">{format.number(g.score)}</span>, align: "right", className: "hidden sm:table-cell" },
  {
    id: "with",
    header: "With",
    cell: (g) => (
      <span className="block max-w-72 truncate text-text-2">
        {g.others.length ? g.others.map((o) => o.name).join(", ") : <span className="text-muted">Alone</span>}
      </span>
    ),
    className: "hidden lg:table-cell",
  },
  { id: "room", header: "Room", cell: (g) => <span className="text-text-2">{g.roomName} <span className="font-mono text-xs text-muted">{g.roomCode}</span></span>, className: "hidden xl:table-cell" },
  { id: "at", header: "When", cell: (g) => <Time iso={g.finishedAt} className="text-text-2" /> },
];

export function GamesTab({ playerId }: { playerId: string }) {
  const q = usePlayerGames(playerId);
  return <DataTable columns={gameColumns} rows={q.rows} getRowId={(g) => g.id} {...paging(q)} empty={{ title: "No finished games yet" }} />;
}

const walletColumns: Column<WalletEntry>[] = [
  {
    id: "what",
    header: "What",
    cell: (e) => {
      const w = whyLabel(e.why);
      return (
        <span className="min-w-0">
          <span className="flex items-center gap-1.5">
            <span className="text-text">{w.label}</span>
            {w.kind === "admin" && <Badge tone="primary">Staff</Badge>}
            {e.why.startsWith("stash:") && <Badge>Stash</Badge>}
          </span>
          {w.detail && <span className="block truncate text-xs text-muted">{w.detail}</span>}
        </span>
      );
    },
    className: "min-w-48",
  },
  { id: "coins", header: "Coins", cell: (e) => (e.coins ? <Coins value={e.coins} signed /> : <span className="text-muted">—</span>), align: "right" },
  { id: "gems", header: "Gems", cell: (e) => (e.gems ? <Gems value={e.gems} signed /> : <span className="text-muted">—</span>), align: "right" },
  { id: "balance", header: "Balance after", cell: (e) => <span className="text-xs text-muted tabular">{format.number(e.coinsAfter)} c · {format.number(e.gemsAfter)} g</span>, align: "right", className: "hidden lg:table-cell" },
  { id: "at", header: "When", cell: (e) => <Time iso={e.at} className="text-text-2" /> },
];

export function WalletTab({ playerId }: { playerId: string }) {
  const q = usePlayerWallet(playerId);
  return <DataTable columns={walletColumns} rows={q.rows} getRowId={(e) => String(e.id)} {...paging(q)} empty={{ title: "No wallet activity" }} />;
}

export function FriendsTab({ playerId }: { playerId: string }) {
  const q = usePlayerFriends(playerId);
  const [show, setShow] = React.useState<"accepted" | "pending">("accepted");
  const rows = (q.data ?? []).filter((f) => f.status === show);
  const columns: Column<PlayerFriend>[] = [
    { id: "who", header: "Player", cell: (f) => <UserCell user={{ id: f.id, name: f.name, avatarUrl: avatarUrl(f.avatarPath) ?? undefined }} size={28} />, className: "min-w-48" },
    ...(show === "pending" ? [{ id: "dir", header: "Request", cell: (f: PlayerFriend) => <span className="text-text-2">{f.direction === "sent" ? "They asked" : "Asked them"}</span> }] : []),
    { id: "seen", header: "Last active", cell: (f) => <Time iso={f.lastSeenAt} className="text-text-2" />, className: "hidden md:table-cell" },
    { id: "since", header: show === "accepted" ? "Friends since" : "Sent", cell: (f) => <Time iso={f.since} mode="date" className="text-text-2" /> },
  ];
  const pending = (q.data ?? []).filter((f) => f.status === "pending").length;
  return (
    <div className="space-y-3">
      <Segmented
        value={show}
        onChange={setShow}
        options={[
          { value: "accepted", label: "Friends" },
          { value: "pending", label: `Requests${pending ? ` (${pending})` : ""}` },
        ]}
      />
      <DataTable columns={columns} rows={rows} getRowId={(f) => f.id} loading={q.isLoading} error={q.error} onRetry={() => void q.refetch()} empty={{ title: show === "accepted" ? "No friends yet" : "No open requests" }} />
    </div>
  );
}

const chatColumns: Column<ChatLine>[] = [
  {
    id: "said",
    header: "What they sent",
    cell: (m) => (
      <span className="block max-w-[28rem] min-w-48">
        {m.kind === "text" ? <span className="break-words text-text">{m.body}</span> : <Badge>{m.kind === "emote" ? m.body : `Sticker: ${m.body}`}</Badge>}
      </span>
    ),
  },
  { id: "room", header: "Room", cell: (m) => (m.roomCode ? <span className="text-text-2">{m.roomName} <span className="font-mono text-xs text-muted">{m.roomCode}</span></span> : <span className="text-muted">Closed room</span>), className: "hidden md:table-cell" },
  { id: "at", header: "When", cell: (m) => <Time iso={m.at} className="text-text-2" /> },
];

export function ChatTab({ playerId }: { playerId: string }) {
  const q = usePlayerChat(playerId);
  return (
    <div className="space-y-3">
      <p className="text-sm text-text-2">Room chat, emotes and stickers. The game keeps chat for 7 days.</p>
      <DataTable columns={chatColumns} rows={q.rows} getRowId={(m) => String(m.id)} {...paging(q)} empty={{ title: "Nothing in the last 7 days" }} />
    </div>
  );
}

export function NotesTab({ playerId }: { playerId: string }) {
  const notes = usePlayerNotes(playerId);
  const can = useCan();
  const confirm = useConfirm();
  const [text, setText] = React.useState("");
  const keys = [playerKeys.sub(playerId, "notes"), playerKeys.detail(playerId)];
  const add = useAction(() => rpc("admin_player_note_add", { p_id: playerId, p_body: text }), { success: "Note added", invalidate: keys, onSuccess: () => setText("") });
  const remove = useAction((id: number) => rpc("admin_player_note_delete", { p_note: id }), { success: "Note deleted", invalidate: keys });
  return (
    <div className="space-y-4">
      {can(P.PlayersEdit) && (
        <form
          className="space-y-2"
          onSubmit={(e) => {
            e.preventDefault();
            if (text.trim()) add.mutate();
          }}
        >
          <Textarea value={text} onChange={(e) => setText(e.target.value)} placeholder="Add an internal note. Only staff can see it." rows={3} maxLength={2000} aria-label="New note" />
          <div className="flex justify-end">
            <Button type="submit" variant="primary" size="sm" loading={add.isPending} disabled={!text.trim()}>
              Add note
            </Button>
          </div>
        </form>
      )}
      {notes.isLoading ? (
        <Skeleton className="h-20" />
      ) : !notes.data?.length ? (
        <EmptyState title="No notes yet" description="Notes help the next person who looks at this player." />
      ) : (
        <ul className="space-y-2">
          {notes.data.map((n) => (
            <li key={n.id} className="group rounded-xl border border-line bg-surface px-4 py-3 shadow-card">
              <p className="text-sm whitespace-pre-wrap text-text">{n.body}</p>
              <div className="mt-1.5 flex items-center gap-2 text-xs text-muted">
                <span>
                  {n.authorName} · <Time iso={n.createdAt} />
                </span>
                {n.mine && can(P.PlayersEdit) && (
                  <Button
                    size="xs"
                    variant="ghost"
                    className="ml-auto opacity-0 group-hover:opacity-100 focus-visible:opacity-100"
                    aria-label="Delete note"
                    onClick={() => void confirm({ title: "Delete this note?", confirmLabel: "Delete", tone: "danger", action: () => remove.mutateAsync(n.id) })}
                  >
                    <Trash2 />
                  </Button>
                )}
              </div>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

export function HistoryTab({ playerId }: { playerId: string }) {
  const q = useCursorQuery<AuditEntry>(playerKeys.sub(playerId, "audit"), (cursor, signal) =>
    rpc<Page<AuditEntry>>("admin_audit_list", { p_cursor: cursor ?? null, p_limit: 25, p_target_type: "player", p_target_id: playerId }, { signal }),
  );
  return <AuditTable rows={q.rows} {...paging(q)} showTarget={false} />;
}
