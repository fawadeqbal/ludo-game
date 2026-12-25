"use client";

import { CheckCheck, Clock, Inbox, LifeBuoy, UserRound } from "lucide-react";
import { useRouter } from "next/navigation";

import { Time, UserCell } from "@/components/common/bits";
import { EmptyState, PageHeader } from "@/components/common/page";
import { StatCard } from "@/components/common/stat-card";
import { DataTable, type Column } from "@/components/data-table/data-table";
import { FilterBar, FilterSelect, ResetFilters, SearchInput } from "@/components/data-table/filters";
import { Badge } from "@/components/ui/badge";
import { Segmented } from "@/components/ui/controls";
import { useCan } from "@/features/auth/session";
import { useUrlState } from "@/hooks/use-url-state";
import { ApiError } from "@/lib/api/client";
import { format } from "@/lib/format";
import { P } from "@/lib/permissions";
import { avatarUrl } from "@/lib/supabase";

import { ticketHref, useTickets, type TicketRow } from "./api";
import { PRIORITY_NAMES, PRIORITY_TONE, STATUS_NAMES, STATUS_TONE, TOPIC_NAMES } from "./tickets";

const DEFAULTS = { status: "active", who: "", topic: "", q: "" };

/** Every support ticket. Who waits longest for an answer is on top, and new ones come in by themselves. */
export function TicketsPage() {
  const [f, setF, reset] = useUrlState(DEFAULTS);
  const q = useTickets(f);
  const router = useRouter();
  const can = useCan();
  const c = q.data?.counts;
  const filtered = f.who !== "" || f.topic !== "" || f.q !== "";

  if (q.error instanceof ApiError && q.error.status === 404)
    return <EmptyState icon={LifeBuoy} title="One step left" description="Run migration 0087_support_tickets.sql in Supabase to answer tickets here." className="py-24" />;

  const columns: Column<TicketRow>[] = [
    {
      id: "what",
      header: "Ticket",
      cell: (t) => (
        <span className="block max-w-md min-w-56 py-2.5">
          <span className="flex flex-wrap items-center gap-1.5">
            <span dir="auto" className="font-medium break-words text-text">
              {t.subject}
            </span>
            {t.priority !== "normal" && <Badge tone={PRIORITY_TONE[t.priority]}>{PRIORITY_NAMES[t.priority]}</Badge>}
          </span>
          {t.last && (
            <span className="mt-0.5 line-clamp-1 text-xs text-muted">
              {t.last.side === "staff" && "We answered: "}
              <bdi>{t.last.line}</bdi>
            </span>
          )}
          <span className="mt-0.5 block text-xs text-muted">
            #{t.id} · {TOPIC_NAMES[t.topic] ?? t.topic}
          </span>
        </span>
      ),
    },
    { id: "who", header: "Player", cell: (t) => <UserCell user={{ id: t.userId, name: t.name, avatarUrl: avatarUrl(t.avatarPath) ?? undefined }} sub={t.guest ? "Guest" : undefined} size={28} link={can(P.PlayersView)} />, className: "min-w-40" },
    {
      id: "status",
      header: "Status",
      cell: (t) => (
        <Badge tone={STATUS_TONE[t.status]} dot>
          {STATUS_NAMES[t.status]}
        </Badge>
      ),
    },
    { id: "assigned", header: "Assigned to", cell: (t) => t.assignedName ?? <span className="text-muted">Nobody</span>, className: "hidden md:table-cell" },
    {
      id: "wait",
      header: "Waiting",
      cell: (t) => (t.needsReplySince ? <span className="font-medium text-warn">{format.ago(t.needsReplySince).replace(" ago", "")}</span> : <span className="text-muted">No</span>),
      className: "hidden sm:table-cell",
    },
    { id: "at", header: "Last message", cell: (t) => <Time iso={t.lastAt} className="text-text-2" />, className: "hidden lg:table-cell" },
  ];

  return (
    <div>
      <PageHeader title="Support tickets" description="What players write from the app. New messages show here by themselves, and the longest wait is on top." />

      <div className="mb-5 grid grid-cols-2 gap-3 lg:grid-cols-4">
        <StatCard label="Waiting for an answer" value={c ? format.number(c.waitingForUs) : "—"} icon={Inbox} tone="warn" loading={q.isLoading} emphasis={!!c?.waitingForUs} hint="The player wrote last" />
        <StatCard label="Waiting for the player" value={c ? format.number(c.waitingForPlayer) : "—"} icon={Clock} tone="info" loading={q.isLoading} hint="We answered" />
        <StatCard label="Yours" value={c ? format.number(c.mine) : "—"} icon={UserRound} tone="primary" loading={q.isLoading} hint={c ? `${format.number(c.unassigned)} without anyone` : undefined} />
        <StatCard label="Resolved this week" value={c ? format.number(c.resolvedWeek) : "—"} icon={CheckCheck} tone="ok" loading={q.isLoading} />
      </div>

      <DataTable
        columns={columns}
        rows={q.data?.rows ?? []}
        getRowId={(t) => String(t.id)}
        loading={q.isLoading}
        error={q.error}
        onRetry={() => void q.refetch()}
        onRowClick={(t) => router.push(ticketHref(t.id))}
        empty={{
          icon: LifeBuoy,
          title: f.status === "active" && !filtered ? "No open tickets" : "No tickets match these filters",
          description: f.status === "active" && !filtered ? "When a player writes to support, it shows here at once." : undefined,
        }}
        toolbar={
          <FilterBar
            end={
              <Segmented
                value={f.status}
                onChange={(status) => setF({ status })}
                options={[
                  { value: "active", label: c ? `Active (${format.number(c.active)})` : "Active" },
                  { value: "resolved", label: "Resolved" },
                  { value: "closed", label: "Closed" },
                  { value: "all", label: "All" },
                ]}
              />
            }
          >
            <SearchInput value={f.q} onChange={(q) => setF({ q })} placeholder="Player, title or number" />
            <FilterSelect
              label="Assigned"
              value={f.who}
              onChange={(who) => setF({ who })}
              options={[
                { value: "me", label: "To you" },
                { value: "none", label: "To nobody" },
              ]}
            />
            <FilterSelect label="About" value={f.topic} onChange={(topic) => setF({ topic })} options={Object.entries(TOPIC_NAMES).map(([value, label]) => ({ value, label }))} />
            <ResetFilters show={filtered} onReset={() => { reset(); setF({ status: f.status }); }} />
          </FilterBar>
        }
      />
    </div>
  );
}
