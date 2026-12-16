"use client";

import { useQueryClient } from "@tanstack/react-query";
import { Megaphone, Pencil, Plus, Trash2 } from "lucide-react";
import * as React from "react";

import { Time } from "@/components/common/bits";
import { useConfirm } from "@/components/common/confirm";
import { PageHeader } from "@/components/common/page";
import { DataTable, type Column } from "@/components/data-table/data-table";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Segmented, Switch } from "@/components/ui/controls";
import { Field } from "@/components/ui/field";
import { Input, NativeSelect, Textarea } from "@/components/ui/input";
import { useCan } from "@/features/auth/session";
import { EditDialog } from "@/features/economy/shared";
import { useAction } from "@/hooks/use-action";
import { rpc } from "@/lib/api/client";
import { P } from "@/lib/permissions";
import { cn } from "@/lib/utils";

import { appKeys, fromLocalInput, SCREENS, screenName, STATE_NAMES, STATE_TONE, toLocalInput, TONE_ICON, TONE_NAMES, useAnnouncements, type Announcement, type Tone } from "./api";

/** Cards on the game's home screen. Up to 3 show at once, newest first; each player can hide one. */
export function AnnouncementsPage() {
  const q = useAnnouncements();
  const can = useCan();
  const canEdit = can(P.ContentEdit);
  const confirm = useConfirm();
  const qc = useQueryClient();
  const [edit, setEdit] = React.useState<Announcement | "new" | null>(null);
  const toggle = useAction((a: Announcement) => rpc("admin_announcement_save", { p_id: a.id, p: { ...a, active: !a.active } }), { success: "Saved", invalidate: [appKeys.announcements] });
  const rows = q.data ?? [];
  const showing = rows.filter((a) => a.state === "live").length;
  const columns: Column<Announcement>[] = [
    {
      id: "ann",
      header: "Announcement",
      className: "min-w-64",
      cell: (a) => (
        <span className="flex items-start gap-2.5">
          <span className="grid size-8 shrink-0 place-items-center rounded-lg bg-surface-2 text-base" aria-hidden>
            {TONE_ICON[a.tone]}
          </span>
          <span className="min-w-0">
            <span className="block font-medium text-text">{a.title}</span>
            {a.body && <span className="line-clamp-2 block text-xs text-muted">{a.body}</span>}
          </span>
        </span>
      ),
    },
    { id: "state", header: "Status", cell: (a) => <Badge tone={STATE_TONE[a.state]} dot={a.state === "live"}>{STATE_NAMES[a.state]}</Badge> },
    { id: "btn", header: "Button", className: "hidden lg:table-cell", cell: (a) => (a.ctaLabel ? <span className="text-text-2">{a.ctaLabel} → {screenName(a.ctaHref)}</span> : <span className="text-muted">None</span>) },
    {
      id: "when",
      header: "When",
      className: "hidden md:table-cell",
      cell: (a) => (
        <span className="text-xs text-text-2">
          From <Time iso={a.startsAt} mode="dateTime" />
          <br />
          {a.endsAt ? (
            <>
              to <Time iso={a.endsAt} mode="dateTime" />
            </>
          ) : (
            "until you turn it off"
          )}
        </span>
      ),
    },
    { id: "on", header: "On", cell: (a) => <Switch checked={a.active} disabled={!canEdit || toggle.isPending} onCheckedChange={() => toggle.mutate(a)} aria-label={`${a.title} on`} /> },
    ...(canEdit
      ? [
          {
            id: "act",
            header: "",
            className: "w-px whitespace-nowrap",
            cell: (a: Announcement) => (
              <span className="flex gap-1">
                <Button size="sm" variant="ghost" onClick={() => setEdit(a)} aria-label={`Edit ${a.title}`}>
                  <Pencil /> Edit
                </Button>
                <Button
                  size="sm"
                  variant="danger-ghost"
                  aria-label={`Delete ${a.title}`}
                  onClick={() =>
                    void confirm({
                      title: `Delete "${a.title}"?`,
                      description: "It disappears from the game at once. To bring it back later, turn it off instead.",
                      confirmLabel: "Delete",
                      tone: "danger",
                      action: async () => {
                        await rpc("admin_announcement_delete", { p_id: a.id });
                        await qc.invalidateQueries({ queryKey: appKeys.announcements });
                      },
                    })
                  }
                >
                  <Trash2 />
                </Button>
              </span>
            ),
          },
        ]
      : []),
  ];
  return (
    <div>
      <PageHeader
        title="Announcements"
        description={`Cards on the game's home screen: news, events, a fix you shipped. Up to 3 show at once, newest first, and each player can hide one they've read. ${showing ? `${showing} showing now.` : "None showing now."}`}
        actions={
          canEdit && (
            <Button variant="primary" onClick={() => setEdit("new")}>
              <Plus /> New announcement
            </Button>
          )
        }
      />
      <DataTable
        columns={columns}
        rows={rows}
        getRowId={(a) => a.id}
        loading={q.isLoading}
        error={q.error}
        onRetry={() => void q.refetch()}
        rowClassName={(a) => (a.state === "live" ? undefined : "opacity-70")}
        empty={{ icon: Megaphone, title: "No announcements yet", description: "Post one to tell every player about an event or an update." }}
      />
      {edit && <AnnouncementDialog a={edit === "new" ? null : edit} onClose={() => setEdit(null)} />}
    </div>
  );
}

function AnnouncementDialog({ a, onClose }: { a: Announcement | null; onClose: () => void }) {
  const [title, setTitle] = React.useState(a?.title ?? "");
  const [body, setBody] = React.useState(a?.body ?? "");
  const [tone, setTone] = React.useState<Tone>(a?.tone ?? "info");
  const [href, setHref] = React.useState(a?.ctaHref ?? "");
  const [label, setLabel] = React.useState(a?.ctaLabel ?? "");
  const [starts, setStarts] = React.useState(toLocalInput(a?.startsAt));
  const [ends, setEnds] = React.useState(toLocalInput(a?.endsAt));
  const [active, setActive] = React.useState(a?.active ?? true);
  const [reason, setReason] = React.useState("");
  const badTime = !!starts && !!ends && new Date(ends) <= new Date(starts);
  const save = useAction(
    () =>
      rpc("admin_announcement_save", {
        p_id: a?.id ?? null,
        p: { title: title.trim(), body: body.trim(), tone, ctaHref: href || null, ctaLabel: href ? label.trim() || "Open" : null, startsAt: fromLocalInput(starts), endsAt: fromLocalInput(ends), active },
        p_reason: reason || null,
      }),
    { success: a ? "Announcement saved" : "Announcement posted", invalidate: [appKeys.announcements], onSuccess: onClose },
  );
  return (
    <EditDialog
      size="lg"
      title={a ? "Edit announcement" : "New announcement"}
      description="Shows on every player's home screen between the times you set."
      onClose={onClose}
      onSave={() => save.mutate()}
      saving={save.isPending}
      canSave={title.trim().length > 0 && !badTime}
      saveLabel={a ? "Save" : "Post"}
      reason={reason}
      onReason={setReason}
    >
      <Field label="Title" hint={`${title.length}/80`}>
        <Input value={title} onChange={(e) => setTitle(e.target.value)} maxLength={80} placeholder="e.g. Weekend cup on Saturday" autoFocus />
      </Field>
      <Field label="Text" optional hint={`${body.length}/400`}>
        <Textarea value={body} onChange={(e) => setBody(e.target.value)} maxLength={400} rows={3} placeholder="e.g. 1,000 coins to the winner. Sign up in Tournaments." />
      </Field>
      <Field label="Style">
        <Segmented value={tone} onChange={setTone} options={(Object.keys(TONE_NAMES) as Tone[]).map((t) => ({ value: t, label: `${TONE_ICON[t]} ${TONE_NAMES[t]}` }))} />
      </Field>
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label="Button opens" optional>
          <NativeSelect value={href} onChange={(e) => setHref(e.target.value)}>
            <option value="">No button</option>
            {SCREENS.map((s) => (
              <option key={s.value} value={s.value}>
                {s.label}
              </option>
            ))}
          </NativeSelect>
        </Field>
        <Field label="Button text" hint="Up to 30 letters">
          <Input value={label} onChange={(e) => setLabel(e.target.value)} maxLength={30} disabled={!href} placeholder="Open" />
        </Field>
      </div>
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label="Show from" hint="Empty: right away">
          <Input type="datetime-local" value={starts} onChange={(e) => setStarts(e.target.value)} />
        </Field>
        <Field label="Until" optional hint="Empty: until you turn it off" error={badTime ? "Has to be after the start" : undefined}>
          <Input type="datetime-local" value={ends} onChange={(e) => setEnds(e.target.value)} />
        </Field>
      </div>
      <label className="flex cursor-pointer items-center justify-between gap-3 rounded-lg border border-line px-3 py-2.5">
        <span className="text-sm font-medium text-text">On</span>
        <Switch checked={active} onCheckedChange={setActive} />
      </label>
      <Preview title={title} body={body} tone={tone} label={href ? label.trim() || "Open" : ""} />
    </EditDialog>
  );
}

/** Roughly how the card looks in the game. */
function Preview({ title, body, tone, label }: { title: string; body: string; tone: Tone; label: string }) {
  return (
    <div>
      <p className="mb-1.5 text-xs font-medium text-muted">Preview</p>
      <div className={cn("flex items-center gap-2.5 rounded-2xl border-2 bg-surface-2 px-3 py-2", tone === "good" ? "border-money/60" : tone === "warn" ? "border-warn/60" : "border-line")}>
        <span className="text-xl" aria-hidden>
          {TONE_ICON[tone]}
        </span>
        <span className="min-w-0 flex-1">
          <span className="block text-sm font-bold text-text">{title || "Title"}</span>
          {body && <span className="block text-xs text-muted">{body}</span>}
        </span>
        {label && <span className="rounded-lg bg-money px-2.5 py-1 text-xs font-bold text-white">{label}</span>}
        <span className="text-lg text-muted">×</span>
      </div>
    </div>
  );
}
