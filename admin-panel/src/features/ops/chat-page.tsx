"use client";

import { useQueryClient } from "@tanstack/react-query";
import { MessagesSquare, Trash2 } from "lucide-react";
import Link from "next/link";
import * as React from "react";
import { toast } from "sonner";

import { Time, UserCell } from "@/components/common/bits";
import { useConfirm } from "@/components/common/confirm";
import { PageHeader } from "@/components/common/page";
import { DataTable, type Column } from "@/components/data-table/data-table";
import { BulkBar, FilterBar, ResetFilters, SearchInput } from "@/components/data-table/filters";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { useCan } from "@/features/auth/session";
import { useUrlState } from "@/hooks/use-url-state";
import { rpc } from "@/lib/api/client";
import { gameTitle } from "@/lib/games";
import { P } from "@/lib/permissions";

import { opsKeys, roomHref, useChat, type ChatMessage } from "./api";

const DEFAULTS = { q: "", room: "" };

export function ChatBody({ kind, body }: { kind: ChatMessage["kind"]; body: string }) {
  return kind === "text" ? <span className="break-words text-text">{body}</span> : <Badge>{kind === "emote" ? body : `Sticker: ${body}`}</Badge>;
}

export function ChatPage() {
  const [f, setF, reset] = useUrlState(DEFAULTS);
  const q = useChat(f);
  const can = useCan();
  const confirm = useConfirm();
  const qc = useQueryClient();
  // The selection belongs to one set of filters: changing a filter starts with nothing selected.
  const fkey = JSON.stringify(f);
  const [sel, setSel] = React.useState<{ k: string; s: Set<string> }>({ k: fkey, s: new Set() });
  const selected = sel.k === fkey ? sel.s : new Set<string>();
  const setSelected = (s: Set<string>) => setSel({ k: fkey, s });
  const filtered = f.q !== "" || f.room !== "";
  const canDelete = can(P.ModerationResolve);

  const remove = (ids: number[]) =>
    confirm({
      title: ids.length === 1 ? "Delete this message?" : `Delete ${ids.length} messages?`,
      description: "They're removed from the room chat for everyone. Players who have the room open see the change next time they open it. The words are kept in the audit log.",
      confirmLabel: "Delete",
      tone: "danger",
      reason: { placeholder: "e.g. Insult" },
      action: async ({ reason }) => {
        const n = await rpc<number>("admin_chat_delete", { p_ids: ids, p_reason: reason || null });
        toast.success(n === 1 ? "Message deleted" : `${n} messages deleted`);
        setSelected(new Set());
        await qc.invalidateQueries({ queryKey: opsKeys.chat });
      },
    });

  const columns: Column<ChatMessage>[] = [
    {
      id: "who",
      header: "Player",
      cell: (m) => <UserCell user={{ id: m.userId, name: m.name, isBot: m.bot }} size={28} sub={m.mutedUntil ? "Muted now" : undefined} />,
      className: "min-w-40",
    },
    { id: "said", header: "Message", cell: (m) => <span className="block max-w-[30rem] min-w-48"><ChatBody kind={m.kind} body={m.body} /></span> },
    {
      id: "room",
      header: "Room",
      cell: (m) =>
        m.roomCode ? (
          <Link href={roomHref(m.roomId)} className="text-text-2 hover:text-primary" onClick={(e) => e.stopPropagation()}>
            {m.roomName} <span className="font-mono text-xs text-muted">{m.roomCode}</span>
            {m.game && <span className="block text-xs text-muted">{gameTitle(m.game)}</span>}
          </Link>
        ) : (
          <span className="text-muted">Closed room</span>
        ),
      className: "hidden md:table-cell",
    },
    { id: "at", header: "When", cell: (m) => <Time iso={m.createdAt} className="text-text-2" /> },
    ...(canDelete
      ? [
          {
            id: "act",
            header: "",
            align: "right" as const,
            cell: (m: ChatMessage) => (
              <Button size="icon-sm" variant="danger-ghost" aria-label="Delete message" title="Delete message" onClick={() => void remove([m.id])}>
                <Trash2 />
              </Button>
            ),
          },
        ]
      : []),
  ];

  const ids = [...selected].map(Number);
  return (
    <div>
      <PageHeader title="Chat" description="Every room's chat, emotes and stickers, newest first. The game keeps chat for 7 days. To mute someone, open their player page." />
      <DataTable
        columns={columns}
        rows={q.rows}
        getRowId={(m) => String(m.id)}
        loading={q.isLoading}
        error={q.error}
        onRetry={q.refetch}
        hasMore={q.hasNextPage}
        loadingMore={q.isFetchingNextPage}
        onLoadMore={q.fetchNextPage}
        selection={canDelete ? { selected, onChange: setSelected } : undefined}
        empty={{ icon: MessagesSquare, title: filtered ? "No messages match" : "No chat in the last 7 days" }}
        toolbar={
          <>
            <FilterBar>
              <SearchInput value={f.q} onChange={(q) => setF({ q })} placeholder="Words or player name" />
              <SearchInput value={f.room} onChange={(room) => setF({ room })} placeholder="Room code" className="sm:w-36" />
              <ResetFilters show={filtered} onReset={reset} />
            </FilterBar>
            <BulkBar count={selected.size} onClear={() => setSelected(new Set())}>
              <Button size="sm" variant="danger" onClick={() => void remove(ids)}>
                <Trash2 /> Delete
              </Button>
            </BulkBar>
          </>
        }
      />
    </div>
  );
}
