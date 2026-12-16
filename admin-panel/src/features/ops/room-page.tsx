"use client";

import { useQueryClient } from "@tanstack/react-query";
import { Bot, DoorClosed } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { toast } from "sonner";

import { Coins, IdChip, Time } from "@/components/common/bits";
import { useConfirm } from "@/components/common/confirm";
import { DescriptionList, EmptyState, ErrorState, PageHeader, Section } from "@/components/common/page";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardBody, CardHeader } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/controls";
import { Table, Td, Th, Tr } from "@/components/ui/table";
import { Can } from "@/features/auth/session";
import { playerHref } from "@/features/players/api";
import { rpc } from "@/lib/api/client";
import { format } from "@/lib/format";
import { gameTitle } from "@/lib/games";
import { P } from "@/lib/permissions";

import { opsKeys, roomKind, useRoom, type RoomDetail } from "./api";
import { ChatBody } from "./chat-page";
import { RoomStatusBadge } from "./rooms-page";

export function RoomPage({ id }: { id: string }) {
  const q = useRoom(id);
  if (!id) return <ErrorState error={new Error("No room chosen. Open one from Live rooms.")} />;
  if (q.error)
    return (
      <div>
        <PageHeader back={{ href: "/rooms", label: "Live rooms" }} title="Room" />
        <ErrorState error={q.error} onRetry={() => void q.refetch()} />
      </div>
    );
  if (!q.data) return <Skeleton className="h-96" />;
  return <RoomView r={q.data} />;
}

const EVENT_NAMES: Record<string, string> = {
  join: "Joined",
  leave: "Left",
  start: "Started a game",
  roll: "Rolled",
  reroll: "Rolled again",
  score: "Scored",
  skip: "Missed a turn",
  tie: "Tie",
  pot: "Pot paid out",
  finish: "Game finished",
  stake: "Changed the stake",
  kick: "Removed a player",
  rematch: "Asked for a rematch",
  lobby: "Back to the lobby",
  gg: "Said good game",
};

function RoomView({ r }: { r: RoomDetail }) {
  const router = useRouter();
  const confirm = useConfirm();
  const qc = useQueryClient();

  const close = () =>
    confirm({
      title: `Close room ${r.code}?`,
      description: `Everyone in it is sent back to the home screen${r.pot ? ` and the ${format.number(r.pot)} coins in the pot go back to the players` : ""}. Games already finished stay in their history. This can't be undone.`,
      confirmLabel: "Close room",
      tone: "danger",
      reason: { required: true, minLength: 3, placeholder: "e.g. Game stuck after the update" },
      action: async ({ reason }) => {
        await rpc("admin_room_close", { p_id: r.id, p_reason: reason });
        toast.success(r.pot ? "Room closed and the pot refunded" : "Room closed");
        qc.removeQueries({ queryKey: opsKeys.room(r.id) });
        router.push("/rooms");
        await qc.invalidateQueries({ queryKey: opsKeys.rooms });
      },
    });

  const turn = r.players_list.find((p) => p.seat === r.turnSeat);
  return (
    <div>
      <PageHeader
        back={{ href: "/rooms", label: "Live rooms" }}
        title={
          <span className="flex flex-wrap items-center gap-2">
            {r.name} <span className="font-mono text-base font-normal text-muted">{r.code}</span> <RoomStatusBadge status={r.status} />
          </span>
        }
        description={`${gameTitle(r.game)} · ${roomKind(r)}${r.isPublic ? " · Open to anyone" : ""} · refreshes every 10 seconds`}
        actions={
          <Can permission={P.OpsLive}>
            <Button variant="danger-ghost" onClick={() => void close()}>
              <DoorClosed /> Close room
            </Button>
          </Can>
        }
      />

      <div className="grid gap-5 xl:grid-cols-[1fr_320px]">
        <div className="min-w-0 space-y-6">
          <Section title={`Players (${r.players_list.length} of ${r.maxPlayers})`} description={turn && r.status === "playing" ? `${turn.name}'s turn.` : undefined}>
            <Card>
              {r.players_list.length ? (
                <Table>
                  <thead>
                    <tr>
                      <Th>Seat</Th>
                      <Th>Player</Th>
                      <Th className="text-right">Score</Th>
                      <Th className="text-right">Stake</Th>
                      <Th className="hidden sm:table-cell">Joined</Th>
                    </tr>
                  </thead>
                  <tbody>
                    {r.players_list.map((p) => (
                      <Tr key={p.userId}>
                        <Td className="tabular text-text-2">{p.seat + 1}</Td>
                        <Td>
                          <span className="inline-flex items-center gap-1.5">
                            {p.bot ? (
                              <span className="text-text-2">{p.name}</span>
                            ) : (
                              <Link href={playerHref(p.userId)} className="font-medium hover:underline">
                                {p.name}
                              </Link>
                            )}
                            {p.bot && <Bot className="size-3.5 text-muted" aria-label="Bot" />}
                            {p.userId === r.hostId && <Badge>Host</Badge>}
                            {p.seat === r.turnSeat && r.status === "playing" && <Badge tone="warn">Turn</Badge>}
                          </span>
                        </Td>
                        <Td className="text-right tabular">{format.number(p.score)}</Td>
                        <Td className="text-right">{p.staked ? <Coins value={p.staked} /> : <span className="text-muted">—</span>}</Td>
                        <Td className="hidden sm:table-cell">
                          <Time iso={p.joinedAt} className="text-text-2" />
                        </Td>
                      </Tr>
                    ))}
                  </tbody>
                </Table>
              ) : (
                <EmptyState title="Nobody is in this room" />
              )}
            </Card>
          </Section>

          <Section title="Chat" description="The last 50 messages. Delete messages or mute players from Chat and the player's page.">
            <Card>
              {r.chat.length ? (
                <ul className="divide-y divide-line">
                  {r.chat.map((m) => (
                    <li key={m.id} className="flex items-start gap-3 px-4 py-2.5 text-sm">
                      <Link href={playerHref(m.userId)} className="shrink-0 font-medium hover:underline">
                        {m.name}
                      </Link>
                      <span className="min-w-0 flex-1">
                        <ChatBody kind={m.kind} body={m.body} />
                      </span>
                      <Time iso={m.createdAt} className="shrink-0 text-xs text-muted" />
                    </li>
                  ))}
                </ul>
              ) : (
                <EmptyState title="No chat in this room" />
              )}
            </Card>
          </Section>
        </div>

        <aside className="space-y-5">
          <Card>
            <CardHeader title="Details" />
            <CardBody>
              <DescriptionList
                columns={1}
                items={[
                  { label: "Code", value: <IdChip id={r.code} label="Code" /> },
                  { label: "Host", value: <Link href={playerHref(r.hostId)} className="hover:underline">{r.hostName}</Link> },
                  { label: "Stake", value: r.stake ? <Coins value={r.stake} /> : "Free table" },
                  { label: "In the pot", value: r.pot ? <Coins value={r.pot} /> : "—" },
                  { label: "Games in this room", value: r.round ? format.number(r.round) : "None yet" },
                  { label: "Made", value: <Time iso={r.createdAt} mode="dateTime" /> },
                  { label: "Last move", value: <Time iso={r.updatedAt} /> },
                  { label: "Turn ends", value: <Time iso={r.turnDeadline} />, hidden: !r.turnDeadline || r.status !== "playing" },
                ]}
              />
            </CardBody>
          </Card>
          <Card>
            <CardHeader title="What happened" description={`The last ${Math.min(r.events.length, 30)} of ${format.number(r.eventCount)} moves and changes.`} />
            {r.events.length ? (
              <ul className="divide-y divide-line">
                {r.events.map((e) => (
                  <li key={e.id} className="flex items-center justify-between gap-2 px-4 py-2 text-sm">
                    <span className="min-w-0 truncate">
                      {e.name && <span className="font-medium text-text">{e.name} </span>}
                      <span className="text-text-2">{EVENT_NAMES[e.kind] ?? format.enum(e.kind)}</span>
                    </span>
                    <Time iso={e.at} className="shrink-0 text-xs text-muted" />
                  </li>
                ))}
              </ul>
            ) : (
              <EmptyState title="Nothing yet" />
            )}
          </Card>
        </aside>
      </div>
    </div>
  );
}
