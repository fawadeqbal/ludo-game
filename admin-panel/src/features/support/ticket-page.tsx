"use client";

import { CheckCheck, CircleSlash, Hand, RotateCcw } from "lucide-react";
import Link from "next/link";
import { toast } from "sonner";

import { Time, UserCell } from "@/components/common/bits";
import { useConfirm } from "@/components/common/confirm";
import { DescriptionList, ErrorState, PageHeader } from "@/components/common/page";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardBody, CardHeader } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/controls";
import { Field } from "@/components/ui/field";
import { NativeSelect } from "@/components/ui/input";
import { useCan, useMe } from "@/features/auth/session";
import { useAction } from "@/hooks/use-action";
import { rpc } from "@/lib/api/client";
import { format } from "@/lib/format";
import { P } from "@/lib/permissions";
import { avatarUrl } from "@/lib/supabase";

import { ticketKeys, ticketsOfHref, useTicket, useTicketStaff, type TicketDetail } from "./api";
import { Composer } from "./composer";
import { TicketTalk } from "./ticket-talk";
import { isDone, nextSteps, PRIORITY_NAMES, PRIORITY_TONE, STATUS_NAMES, STATUS_TONE, TOPIC_NAMES, type NextStep, type TicketPriority } from "./tickets";

/** One ticket: the talk with the player, live, and what the team does with it. */
export function TicketPage({ id }: { id: number }) {
  const q = useTicket(id);
  if (!(id > 0)) return <ErrorState error={new Error("No ticket chosen. Open one from the list.")} />;
  if (q.error && !q.data) return <ErrorState error={q.error} onRetry={() => void q.refetch()} />;
  if (!q.data) return <Skeleton className="h-96" />;
  return <TicketView ticket={q.data} />;
}

function TicketView({ ticket: t }: { ticket: TicketDetail }) {
  const can = useCan();
  return (
    <div>
      <PageHeader
        back={{ href: "/support", label: "Tickets" }}
        title={
          <span dir="auto" className="break-words">
            {t.subject}
          </span>
        }
        description={`Ticket #${t.id} · ${TOPIC_NAMES[t.topic] ?? t.topic}`}
        actions={<Steps ticket={t} />}
      >
        <div className="mt-3 flex flex-wrap gap-1.5">
          <Badge tone={STATUS_TONE[t.status]} dot>
            {STATUS_NAMES[t.status]}
          </Badge>
          {t.priority !== "normal" && <Badge tone={PRIORITY_TONE[t.priority]}>{PRIORITY_NAMES[t.priority]} priority</Badge>}
          {t.needsReplySince && (
            <Badge tone="warn">
              <span>
                Player wrote <Time iso={t.needsReplySince} />, no answer yet
              </span>
            </Badge>
          )}
        </div>
      </PageHeader>

      <div className="grid gap-5 xl:grid-cols-[1fr_320px]">
        <Card className="min-w-0 overflow-hidden">
          <TicketTalk ticket={t} />
          {can(P.TicketsReply) ? <Composer ticket={t} /> : <p className="border-t border-line p-4 text-sm text-muted">Your role can read tickets. Ask an owner if you should answer them too.</p>}
        </Card>
        <aside className="space-y-5">
          <Handling ticket={t} />
          <Card>
            <CardHeader title="Player" />
            <CardBody className="space-y-4">
              <div>
                <UserCell user={{ id: t.userId, name: t.name, avatarUrl: avatarUrl(t.avatarPath) ?? undefined }} sub={t.guest ? "Guest" : (t.email ?? undefined)} size={40} link={can(P.PlayersView)} />
              </div>
              <DescriptionList
                columns={1}
                items={[
                  { label: "Written on", value: t.app ?? "Not known (the website, or an older app)" },
                  { label: "Joined", value: <Time iso={t.joinedAt} mode="date" /> },
                  { label: "Last active", value: <Time iso={t.lastSeenAt} /> },
                  {
                    label: "Other tickets",
                    value: t.otherTickets ? (
                      <Link href={ticketsOfHref(t.userId)} className="text-primary hover:underline">
                        {format.number(t.otherTickets)} more
                      </Link>
                    ) : (
                      "None"
                    ),
                  },
                ]}
              />
            </CardBody>
          </Card>
        </aside>
      </div>
    </div>
  );
}

/** Who has it, and how much it presses. */
function Handling({ ticket: t }: { ticket: TicketDetail }) {
  const can = useCan();
  const { data: me } = useMe();
  const mayAssign = can(P.TicketsAssign);
  const staff = useTicketStaff(mayAssign);
  const assign = useAction((user: string | null) => rpc("admin_ticket_assign", { p_id: t.id, p_user: user }), { invalidate: [ticketKeys.all] });
  const press = useAction((priority: TicketPriority) => rpc("admin_ticket_priority", { p_id: t.id, p_priority: priority }), { invalidate: [ticketKeys.all] });
  const people = staff.data ?? [];
  const known = !t.assignedTo || people.some((s) => s.id === t.assignedTo);

  return (
    <Card>
      <CardHeader title="Handling" />
      <CardBody className="space-y-4">
        {mayAssign ? (
          <>
            <Field label="Assigned to">
              <NativeSelect value={t.assignedTo ?? ""} disabled={assign.isPending || !staff.data} onChange={(e) => assign.mutate(e.target.value || null)}>
                <option value="">Nobody yet</option>
                {!known && <option value={t.assignedTo!}>{t.assignedName}</option>}
                {people.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.name} ({s.role}){s.id === me?.id ? ", you" : ""}
                  </option>
                ))}
              </NativeSelect>
            </Field>
            <Field label="Priority">
              <NativeSelect value={t.priority} disabled={press.isPending} onChange={(e) => press.mutate(e.target.value as TicketPriority)}>
                {Object.entries(PRIORITY_NAMES).map(([value, label]) => (
                  <option key={value} value={value}>
                    {label}
                  </option>
                ))}
              </NativeSelect>
            </Field>
          </>
        ) : (
          <DescriptionList
            columns={1}
            items={[
              { label: "Assigned to", value: t.assignedName ?? "Nobody yet" },
              { label: "Priority", value: PRIORITY_NAMES[t.priority] },
            ]}
          />
        )}
        {!t.assignedTo && !isDone(t.status) && can(P.TicketsReply) && me && (
          <Button size="sm" className="w-full" loading={assign.isPending} onClick={() => assign.mutate(me.id)}>
            <Hand /> Take this ticket
          </Button>
        )}
        <DescriptionList
          columns={1}
          items={[
            { label: "Opened", value: <Time iso={t.createdAt} mode="dateTime" /> },
            { label: "Resolved", value: <Time iso={t.resolvedAt} mode="dateTime" />, hidden: !t.resolvedAt },
            { label: "Closed", value: <Time iso={t.closedAt} mode="dateTime" />, hidden: !t.closedAt },
          ]}
        />
      </CardBody>
    </Card>
  );
}

const STEP: Record<NextStep, { status: string; label: string; title: string; description: string; done: string; icon: typeof CheckCheck }> = {
  resolve: {
    status: "resolved",
    label: "Resolve",
    title: "Mark as resolved?",
    description: "The player hears that it's solved. If they write again within 7 days, it opens again by itself. After that it closes.",
    done: "Marked as resolved",
    icon: CheckCheck,
  },
  close: { status: "closed", label: "Close", title: "Close this ticket?", description: "The player can't write in it any more and isn't told by a notification. Use this for spam or double tickets.", done: "Closed", icon: CircleSlash },
  reopen: { status: "open", label: "Open again", title: "Open this ticket again?", description: "The player sees that it's open and can write in it.", done: "Opened again", icon: RotateCcw },
};

function Steps({ ticket: t }: { ticket: TicketDetail }) {
  const can = useCan();
  const confirm = useConfirm();
  const save = useAction((v: { status: string; reason: string }) => rpc("admin_ticket_status", { p_id: t.id, p_status: v.status, p_reason: v.reason || null }), { invalidate: [ticketKeys.all] });
  if (!can(P.TicketsClose)) return null;
  return nextSteps(t.status).map((step) => {
    const s = STEP[step];
    return (
      <Button
        key={step}
        variant={step === "resolve" ? "primary" : "secondary"}
        onClick={() =>
          void confirm({
            title: s.title,
            description: s.description,
            confirmLabel: s.label,
            reason: step === "close" ? { label: "Why", required: false } : undefined,
            action: async ({ reason }) => {
              await save.mutateAsync({ status: s.status, reason });
              toast.success(s.done);
            },
          })
        }
      >
        <s.icon /> {s.label}
      </Button>
    );
  });
}

