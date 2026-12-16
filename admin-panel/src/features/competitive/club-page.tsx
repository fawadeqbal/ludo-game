"use client";

import { useQueryClient } from "@tanstack/react-query";
import { Bot, Crown, Pencil, Trash2, UserMinus } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import * as React from "react";
import { toast } from "sonner";

import { IdChip, Time } from "@/components/common/bits";
import { useConfirm } from "@/components/common/confirm";
import { DescriptionList, EmptyState, ErrorState, PageHeader } from "@/components/common/page";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardBody, CardHeader } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/controls";
import { Field } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Table, Td, Th, Tr } from "@/components/ui/table";
import { Can } from "@/features/auth/session";
import { EditDialog } from "@/features/economy/shared";
import { playerHref } from "@/features/players/api";
import { useAction } from "@/hooks/use-action";
import { rpc } from "@/lib/api/client";
import { format } from "@/lib/format";
import { P } from "@/lib/permissions";

import { compKeys, monthName, STATUS_NAMES, tournamentHref, useClub, type ClubDetail } from "./api";
import { ClubName } from "./clubs-page";

export function ClubPage({ id }: { id: string }) {
  const q = useClub(id);
  if (!id) return <ErrorState error={new Error("No club chosen. Open one from the Clubs list.")} />;
  if (q.error) return <ErrorState error={q.error} onRetry={() => void q.refetch()} />;
  if (!q.data) return <Skeleton className="h-96" />;
  return <ClubView c={q.data} />;
}

function ClubView({ c }: { c: ClubDetail }) {
  const router = useRouter();
  const confirm = useConfirm();
  const qc = useQueryClient();
  const [edit, setEdit] = React.useState(false);
  const best = Math.max(1, ...c.months.map((m) => m.points));

  const disband = () =>
    confirm({
      title: `Disband ${c.name}?`,
      description: `All ${c.members} member${c.members === 1 ? "" : "s"} leave the club and its points are deleted. This can't be undone.`,
      confirmLabel: "Disband club",
      tone: "danger",
      typeToConfirm: c.tag,
      reason: { required: true, minLength: 3, placeholder: "e.g. Offensive name" },
      action: async ({ reason }) => {
        await rpc("admin_club_disband", { p_id: c.id, p_reason: reason });
        toast.success(`${c.name} disbanded`);
        qc.removeQueries({ queryKey: compKeys.club(c.id) });
        router.push("/competitive/clubs");
        await qc.invalidateQueries({ queryKey: compKeys.clubs });
      },
    });

  const remove = (m: ClubDetail["members_list"][number]) => {
    const last = c.members_list.length === 1;
    const next = c.members_list.filter((x) => x.userId !== m.userId).sort((a, b) => a.joinedAt.localeCompare(b.joinedAt))[0];
    return confirm({
      title: `Take ${m.name} out of ${c.name}?`,
      description: last ? "They're the only member, so the club is removed too." : m.role === "owner" ? `They own the club, so ${next?.name ?? "the longest-standing member"} becomes the owner.` : "They can join again or join another club.",
      confirmLabel: "Take out",
      tone: "danger",
      reason: { required: true, minLength: 3, placeholder: "e.g. Abusive in club chat" },
      action: async ({ reason }) => {
        await rpc("admin_club_remove_member", { p_id: c.id, p_user: m.userId, p_reason: reason });
        toast.success(`${m.name} taken out`);
        if (last) {
          qc.removeQueries({ queryKey: compKeys.club(c.id) });
          router.push("/competitive/clubs");
        }
        await qc.invalidateQueries({ queryKey: compKeys.clubs });
      },
    });
  };

  return (
    <div>
      <PageHeader
        back={{ href: "/competitive/clubs", label: "Clubs" }}
        title={<ClubName c={c} size="lg" />}
        actions={
          <Can permission={P.ClubsManage}>
            <Button variant="ghost" onClick={() => setEdit(true)}>
              <Pencil /> Edit name
            </Button>
            <Button variant="danger-ghost" onClick={() => void disband()}>
              <Trash2 /> Disband
            </Button>
          </Can>
        }
      />
      <div className="grid gap-5 xl:grid-cols-[1fr_320px]">
        <Card className="min-w-0">
          <CardHeader title={`Members (${c.members_list.length})`} description="Points are this month's, and add up to the club's total." />
          <Table>
            <thead>
              <tr>
                <Th>Player</Th>
                <Th className="text-right">Points</Th>
                <Th className="hidden sm:table-cell">Joined</Th>
                <Th className="w-px" />
              </tr>
            </thead>
            <tbody>
              {c.members_list.map((m) => (
                <Tr key={m.userId}>
                  <Td>
                    <span className="flex flex-wrap items-center gap-1.5">
                      <Link href={playerHref(m.userId)} className="font-medium hover:underline">
                        {m.name}
                      </Link>
                      {m.role === "owner" && (
                        <Badge tone="money">
                          <Crown /> Owner
                        </Badge>
                      )}
                      {m.bot && (
                        <Badge tone="primary">
                          <Bot /> Bot
                        </Badge>
                      )}
                    </span>
                  </Td>
                  <Td className="text-right tabular">{format.number(m.monthPoints)}</Td>
                  <Td className="hidden sm:table-cell">
                    <Time iso={m.joinedAt} className="text-text-2" />
                  </Td>
                  <Td>
                    <Can permission={P.ClubsManage}>
                      <Button size="icon-sm" variant="ghost" aria-label={`Take ${m.name} out`} onClick={() => void remove(m)}>
                        <UserMinus />
                      </Button>
                    </Can>
                  </Td>
                </Tr>
              ))}
            </tbody>
          </Table>
        </Card>

        <aside className="space-y-5">
          <Card>
            <CardHeader title="Details" />
            <CardBody>
              <DescriptionList
                columns={1}
                items={[
                  { label: "Club code", value: <IdChip id={c.code} label="Club code" /> },
                  { label: "Owner", value: c.ownerName ? <Link href={playerHref(c.ownerId)} className="hover:underline">{c.ownerName}</Link> : "—" },
                  { label: "Points this month", value: format.number(c.monthPoints) },
                  { label: "Points all time", value: format.number(c.totalPoints) },
                  { label: "Made", value: <Time iso={c.createdAt} mode="date" /> },
                ]}
              />
            </CardBody>
          </Card>
          <Card>
            <CardHeader title="Last 6 months" />
            <CardBody className="space-y-2">
              {c.months.length ? (
                c.months.map((m) => (
                  <div key={m.month} className="text-sm">
                    <div className="flex justify-between">
                      <span>{monthName(m.month)}</span>
                      <span className="tabular text-text-2">{format.number(m.points)}</span>
                    </div>
                    <div className="mt-1 h-1.5 overflow-hidden rounded-full bg-surface-2">
                      <div className="h-full rounded-full bg-primary" style={{ width: `${(m.points * 100) / best}%` }} />
                    </div>
                  </div>
                ))
              ) : (
                <p className="text-sm text-muted">No points yet.</p>
              )}
            </CardBody>
          </Card>
          <Card>
            <CardHeader title="Club battles" />
            {c.events.length ? (
              <Table>
                <tbody>
                  {c.events.map((t) => (
                    <Tr key={t.id}>
                      <Td>
                        <Link href={tournamentHref(t.id)} className="font-medium hover:underline">
                          {t.name}
                        </Link>
                        <span className="block text-xs text-muted">
                          {STATUS_NAMES[t.status]} · <Time iso={t.createdAt} />
                        </span>
                      </Td>
                    </Tr>
                  ))}
                </tbody>
              </Table>
            ) : (
              <EmptyState title="No club battles yet" />
            )}
          </Card>
        </aside>
      </div>
      {edit && <EditClubDialog c={c} onClose={() => setEdit(false)} />}
    </div>
  );
}

function EditClubDialog({ c, onClose }: { c: ClubDetail; onClose: () => void }) {
  const [name, setName] = React.useState(c.name);
  const [tag, setTag] = React.useState(c.tag);
  const [reason, setReason] = React.useState("");
  const okName = name.trim().length >= 2 && name.trim().length <= 24;
  const okTag = /^[A-Z0-9]{2,4}$/.test(tag);
  const save = useAction(() => rpc("admin_club_save", { p_id: c.id, p_name: name.trim(), p_tag: tag, p_reason: reason || null }), {
    success: "Club saved",
    invalidate: [compKeys.clubs],
    onSuccess: onClose,
  });
  return (
    <EditDialog title="Edit club" description="Use this for a name or tag that breaks the rules." onClose={onClose} onSave={() => save.mutate()} saving={save.isPending} canSave={okName && okTag && (name.trim() !== c.name || tag !== c.tag)} reason={reason} onReason={setReason}>
      <Field label="Name" hint="2 to 24 characters." error={okName ? undefined : "2 to 24 characters"}>
        <Input value={name} onChange={(e) => setName(e.target.value)} maxLength={24} autoFocus />
      </Field>
      <Field label="Tag" hint="2 to 4 letters or numbers, unique to this club." error={okTag ? undefined : "2 to 4 letters or numbers"}>
        <Input value={tag} onChange={(e) => setTag(e.target.value.toUpperCase().replace(/[^A-Z0-9]/g, ""))} maxLength={4} className="font-mono uppercase" />
      </Field>
    </EditDialog>
  );
}
