"use client";

import { useQueryClient } from "@tanstack/react-query";
import { Ban, Crown, Pencil, UserMinus } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import * as React from "react";
import { toast } from "sonner";

import { Coins, IdChip, Time } from "@/components/common/bits";
import { useConfirm } from "@/components/common/confirm";
import { DescriptionList, EmptyState, ErrorState, PageHeader, Section } from "@/components/common/page";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardBody, CardHeader } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/controls";
import { Field } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Table, Td, Tr } from "@/components/ui/table";
import { Can } from "@/features/auth/session";
import { EditDialog } from "@/features/economy/shared";
import { playerHref } from "@/features/players/api";
import { useAction } from "@/hooks/use-action";
import { rpc } from "@/lib/api/client";
import { format } from "@/lib/format";
import { gameTitle } from "@/lib/games";
import { P } from "@/lib/permissions";
import { cn } from "@/lib/utils";

import { compKeys, formatName, useTournament, type TournamentDetail } from "./api";
import { TournamentStatusBadge } from "./tournaments-page";

export function TournamentPage({ id }: { id: string }) {
  const q = useTournament(id);
  if (!id) return <ErrorState error={new Error("No tournament chosen. Open one from the Tournaments list.")} />;
  if (q.error) return <ErrorState error={q.error} onRetry={() => void q.refetch()} />;
  if (!q.data) return <Skeleton className="h-96" />;
  return <TournamentView t={q.data} />;
}

const roundName = (r: number, rounds: number | null, knockout: boolean) => {
  if (!knockout || !rounds) return `Round ${r}`;
  const left = rounds - r;
  return left === 0 ? "Final" : left === 1 ? "Semi-finals" : left === 2 ? "Quarter-finals" : `Round ${r}`;
};

function TournamentView({ t }: { t: TournamentDetail }) {
  const router = useRouter();
  const confirm = useConfirm();
  const qc = useQueryClient();
  const [rename, setRename] = React.useState(false);
  const knockout = (t.format ?? "knockout") === "knockout";
  const rounds = [...new Set(t.matches.map((m) => m.round))].sort((a, b) => a - b);

  const cancel = () =>
    confirm({
      title: `Cancel ${t.name}?`,
      description: `It's removed for everyone${t.pot ? ` and the ${format.number(t.pot)} coins in entry fees go back to the players who paid` : ""}. This can't be undone.`,
      confirmLabel: "Cancel tournament",
      tone: "danger",
      reason: { required: true, minLength: 3, placeholder: "e.g. Broken bracket after the server issue" },
      action: async ({ reason }) => {
        await rpc("admin_tournament_cancel", { p_id: t.id, p_reason: reason });
        toast.success(t.pot ? "Tournament cancelled and fees refunded" : "Tournament cancelled");
        qc.removeQueries({ queryKey: compKeys.tournament(t.id) });
        router.push("/competitive/tournaments");
        await qc.invalidateQueries({ queryKey: compKeys.tournaments });
      },
    });

  const remove = (e: TournamentDetail["entrants"][number]) =>
    confirm({
      title: `Take ${e.name} out?`,
      description: e.paid ? `Their ${format.number(e.paid)} coin entry fee goes back to them.` : "They can join again while it's open.",
      confirmLabel: "Take out",
      tone: "danger",
      reason: { placeholder: "e.g. Asked to leave" },
      action: async ({ reason }) => {
        await rpc("admin_tournament_remove_player", { p_id: t.id, p_user: e.userId, p_reason: reason || null });
        toast.success(`${e.name} taken out`);
        await qc.invalidateQueries({ queryKey: compKeys.tournaments });
      },
    });

  return (
    <div>
      <PageHeader
        back={{ href: "/competitive/tournaments", label: "Tournaments" }}
        title={
          <span className="flex flex-wrap items-center gap-2">
            {t.name} <TournamentStatusBadge status={t.status} />
          </span>
        }
        description={`${gameTitle(t.game)} · ${formatName(t.format)}${t.format === "clubs" && t.clubA ? ` · ${t.clubA} v ${t.clubB ?? "?"}` : ""}`}
        actions={
          <Can permission={P.TournamentsManage}>
            <Button variant="ghost" onClick={() => setRename(true)}>
              <Pencil /> Rename
            </Button>
            {t.status !== "finished" && (
              <Button variant="danger-ghost" onClick={() => void cancel()}>
                <Ban /> Cancel tournament
              </Button>
            )}
          </Can>
        }
      />

      <div className="grid gap-5 xl:grid-cols-[1fr_320px]">
        <div className="min-w-0 space-y-6">
          {t.championName && (
            <div className="flex items-center gap-3 rounded-xl border border-money/30 bg-money-soft px-4 py-3">
              <Crown className="size-5 text-money" />
              <p className="text-sm text-text">
                <span className="font-semibold">{t.championName}</span> won {t.finishedAt && <Time iso={t.finishedAt} />}.
              </p>
            </div>
          )}

          <Section title="Matches" description={t.status === "registration" ? "The draw is made when the organiser starts it." : undefined}>
            {rounds.length ? (
              <div className="space-y-4">
                {rounds.map((r) => (
                  <Card key={r}>
                    <CardHeader title={roundName(r, t.rounds, knockout)} />
                    <div className="grid gap-2 p-3 pt-0 sm:grid-cols-2">
                      {t.matches
                        .filter((m) => m.round === r)
                        .map((m) => (
                          <div key={m.id} className="rounded-lg border border-line bg-surface-2/50 px-3 py-2 text-sm">
                            {[
                              [m.p1Id, m.p1Name, m.p1Score],
                              [m.p2Id, m.p2Name, m.p2Score],
                            ].map(([pid, name, score], i) => (
                              <div key={i} className={cn("flex items-center justify-between gap-2 py-0.5", m.status === "done" && m.winnerName && m.winnerName !== name && "text-muted")}>
                                <span className="truncate">
                                  {name ? (pid ? <Link href={playerHref(pid as string)} className="hover:underline">{name as string}</Link> : (name as string)) : <span className="text-muted">{m.status === "bye" ? "Bye" : "To be decided"}</span>}
                                  {m.status === "done" && m.winnerName === name && <Crown className="ml-1 inline size-3 text-money" />}
                                </span>
                                <span className="tabular font-medium">{score ?? ""}</span>
                              </div>
                            ))}
                            <div className="mt-1 flex items-center gap-1.5 text-xs text-muted">
                              <Badge tone={m.status === "done" ? "ok" : m.status === "playing" ? "warn" : "neutral"}>{format.enum(m.status)}</Badge>
                              {m.walkover && <span>Walkover</span>}
                            </div>
                          </div>
                        ))}
                    </div>
                  </Card>
                ))}
              </div>
            ) : (
              <Card>
                <EmptyState title="No matches yet" />
              </Card>
            )}
          </Section>
        </div>

        <aside className="space-y-5">
          <Card>
            <CardHeader title="Details" />
            <CardBody>
              <DescriptionList
                columns={1}
                items={[
                  { label: "Code", value: <IdChip id={t.code} label="Code" /> },
                  { label: "Organiser", value: t.hostName ? <Link href={playerHref(t.hostId)} className="hover:underline">{t.hostName}</Link> : "—" },
                  { label: "Players", value: `${t.players} of ${t.maxPlayers}` },
                  { label: "Entry fee", value: t.fee ? <Coins value={t.fee} /> : "Free" },
                  { label: "Prize pot", value: t.pot ? <Coins value={t.pot} /> : "—" },
                  { label: "Made", value: <Time iso={t.createdAt} mode="dateTime" /> },
                  { label: "Starts", value: t.startsAt ? <Time iso={t.startsAt} mode="dateTime" /> : "When the organiser starts it", hidden: t.status !== "registration" },
                  { label: "Started", value: <Time iso={t.startedAt} mode="dateTime" />, hidden: !t.startedAt },
                  { label: "Finished", value: <Time iso={t.finishedAt} mode="dateTime" />, hidden: !t.finishedAt },
                ]}
              />
            </CardBody>
          </Card>
          <Card>
            <CardHeader title={`Entrants (${t.entrants.length})`} description={t.status === "registration" ? "You can take players out until it starts." : undefined} />
            {t.entrants.length ? (
              <Table>
                <tbody>
                  {t.entrants.map((e) => (
                    <Tr key={e.userId}>
                      <Td>
                        <Link href={playerHref(e.userId)} className="font-medium hover:underline">
                          {e.name}
                        </Link>
                        {e.club && <span className="ml-1 text-xs text-muted">[{e.club}]</span>}
                        <span className="block text-xs text-muted">
                          {e.userId === t.hostId ? "Organiser" : e.outRound ? `Out in round ${e.outRound}` : t.status === "finished" ? "" : "Still in"}
                        </span>
                      </Td>
                      <Td className="w-px">
                        {t.status === "registration" && e.userId !== t.hostId && (
                          <Can permission={P.TournamentsManage}>
                            <Button size="icon-sm" variant="ghost" aria-label={`Take ${e.name} out`} onClick={() => void remove(e)}>
                              <UserMinus />
                            </Button>
                          </Can>
                        )}
                      </Td>
                    </Tr>
                  ))}
                </tbody>
              </Table>
            ) : (
              <EmptyState title="Nobody has joined" />
            )}
          </Card>
        </aside>
      </div>
      {rename && <RenameDialog t={t} onClose={() => setRename(false)} />}
    </div>
  );
}

function RenameDialog({ t, onClose }: { t: TournamentDetail; onClose: () => void }) {
  const [name, setName] = React.useState(t.name);
  const [reason, setReason] = React.useState("");
  const save = useAction(() => rpc("admin_tournament_rename", { p_id: t.id, p_name: name.trim(), p_reason: reason || null }), {
    success: "Tournament renamed",
    invalidate: [compKeys.tournaments],
    onSuccess: onClose,
  });
  return (
    <EditDialog title="Rename tournament" onClose={onClose} onSave={() => save.mutate()} saving={save.isPending} canSave={name.trim().length > 0 && name.trim() !== t.name} reason={reason} onReason={setReason}>
      <Field label="Name" hint="1 to 40 characters. Players see the new name straight away.">
        <Input value={name} onChange={(e) => setName(e.target.value)} maxLength={40} autoFocus />
      </Field>
    </EditDialog>
  );
}
