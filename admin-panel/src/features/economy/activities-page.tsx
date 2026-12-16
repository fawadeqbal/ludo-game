"use client";

import { useQueryClient } from "@tanstack/react-query";
import { Pencil, Plus, Target, Trash2 } from "lucide-react";
import * as React from "react";

import { Coins, Gems } from "@/components/common/bits";
import { useConfirm } from "@/components/common/confirm";
import { PageHeader } from "@/components/common/page";
import { DataTable, type Column } from "@/components/data-table/data-table";
import { FilterBar } from "@/components/data-table/filters";
import { Button } from "@/components/ui/button";
import { Segmented, Switch } from "@/components/ui/controls";
import { Field } from "@/components/ui/field";
import { Input, NativeSelect } from "@/components/ui/input";
import { useAction } from "@/hooks/use-action";
import { useUrlState } from "@/hooks/use-url-state";
import { rpc } from "@/lib/api/client";
import { itemName, metricName } from "@/lib/catalog";
import { format } from "@/lib/format";

import { econKeys, str, toInt, type ActivityKind, type EconActivity } from "./api";
import { EconomyGate, EditDialog, NumInput } from "./shared";

const KINDS: { value: ActivityKind; label: string; hint: string }[] = [
  { value: "daily", label: "Daily", hint: "Counts from midnight, Pakistan time, and starts again every day." },
  { value: "weekly", label: "Weekly", hint: "Counts from Monday and starts again every week." },
  { value: "milestone", label: "Milestones", hint: "Counts all time. Each can be claimed once." },
];

function reward(a: Pick<EconActivity, "coins" | "gems" | "item" | "qty">) {
  return (
    <span className="flex flex-wrap items-center gap-x-2 gap-y-1">
      {a.coins > 0 && <Coins value={a.coins} />}
      {a.gems > 0 && <Gems value={a.gems} />}
      {a.item && a.qty > 0 && (
        <span>
          {a.qty} × {itemName(a.item)}
        </span>
      )}
    </span>
  );
}

/** The game's Activities page: daily and weekly goals and all-time milestones, with their rewards. */
export function ActivitiesPage() {
  const [f, setF] = useUrlState({ kind: "daily" });
  const [edit, setEdit] = React.useState<EconActivity | "new" | null>(null);
  const kind = (KINDS.find((k) => k.value === f.kind)?.value ?? "daily") as ActivityKind;
  return (
    <EconomyGate>
      {(e, canEdit) => (
        <div>
          <PageHeader
            title="Activities"
            description="Goals on the game's Activities page. Players claim the reward when the count reaches the goal."
            actions={
              canEdit && (
                <Button variant="primary" onClick={() => setEdit("new")}>
                  <Plus /> New activity
                </Button>
              )
            }
          />
          <ActivityTable acts={e.activities.filter((a) => a.kind === kind)} counts={Object.fromEntries(KINDS.map((k) => [k.value, e.activities.filter((a) => a.kind === k.value).length]))} kind={kind} setKind={(k) => setF({ kind: k })} canEdit={canEdit} onEdit={setEdit} />
          {edit && <ActivityDialog act={edit === "new" ? null : edit} kind={kind} metrics={e.metrics} itemIds={e.itemIds} existing={e.activities.map((a) => a.id)} onClose={() => setEdit(null)} />}
        </div>
      )}
    </EconomyGate>
  );
}

function ActivityTable({ acts, counts, kind, setKind, canEdit, onEdit }: { acts: EconActivity[]; counts: Record<string, number>; kind: ActivityKind; setKind: (k: ActivityKind) => void; canEdit: boolean; onEdit: (a: EconActivity) => void }) {
  const confirm = useConfirm();
  const qc = useQueryClient();
  const toggle = useAction((a: EconActivity) => rpc("admin_activity_save", { p: { id: a.id, active: !a.active } }), { success: "Activity saved", invalidate: [econKeys.all] });
  const rows = [...acts].sort((a, b) => a.sort - b.sort || a.goal - b.goal);
  const columns: Column<EconActivity>[] = [
    {
      id: "title",
      header: "Activity",
      cell: (a) => (
        <span className="flex items-center gap-2.5">
          <span className="grid size-8 shrink-0 place-items-center rounded-lg bg-surface-2 text-base" aria-hidden>
            {a.icon}
          </span>
          <span className="min-w-0">
            <span className="block font-medium text-text">{a.title}</span>
            <span className="block text-xs text-muted">
              {metricName(a.metric)}: {format.number(a.goal)}
            </span>
          </span>
        </span>
      ),
      className: "min-w-60",
    },
    { id: "reward", header: "Reward", cell: reward },
    { id: "claims", header: "Claimed", cell: (a) => <span className="tabular text-text-2">{format.short(a.claims)}</span>, align: "right" },
    { id: "on", header: "On", cell: (a) => <Switch checked={a.active} disabled={!canEdit || toggle.isPending} onCheckedChange={() => toggle.mutate(a)} aria-label={`${a.title} on`} /> },
    ...(canEdit
      ? [
          {
            id: "act",
            header: "",
            className: "w-px whitespace-nowrap",
            cell: (a: EconActivity) => (
              <span className="flex gap-1">
                <Button size="sm" variant="ghost" onClick={() => onEdit(a)} aria-label={`Edit ${a.title}`}>
                  <Pencil /> Edit
                </Button>
                <Button
                  size="sm"
                  variant="danger-ghost"
                  disabled={a.claims > 0}
                  title={a.claims > 0 ? "Players have claimed it, so it stays for the records. Turn it off instead." : undefined}
                  aria-label={`Delete ${a.title}`}
                  onClick={() =>
                    void confirm({
                      title: `Delete ${a.title}?`,
                      description: "Nobody has claimed it, so it's removed for good.",
                      confirmLabel: "Delete",
                      tone: "danger",
                      action: async () => {
                        await rpc("admin_activity_delete", { p_id: a.id });
                        await qc.invalidateQueries({ queryKey: econKeys.all });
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
    <DataTable
      columns={columns}
      rows={rows}
      getRowId={(a) => a.id}
      rowClassName={(a) => (a.active ? undefined : "opacity-60")}
      empty={{ icon: Target, title: "No activities here yet" }}
      toolbar={
        <FilterBar>
          <Segmented
            value={kind}
            onChange={setKind}
            options={KINDS.map((k) => ({
              value: k.value,
              label: (
                <>
                  {k.label} <span className="tabular text-muted">{counts[k.value] ?? 0}</span>
                </>
              ),
            }))}
          />
          <span className="text-xs text-muted">{KINDS.find((k) => k.value === kind)?.hint}</span>
        </FilterBar>
      }
    />
  );
}

function ActivityDialog({ act, kind: defaultKind, metrics, itemIds, existing, onClose }: { act: EconActivity | null; kind: ActivityKind; metrics: string[]; itemIds: string[]; existing: string[]; onClose: () => void }) {
  const [id, setId] = React.useState(act?.id ?? "");
  const [kind, setKind] = React.useState<ActivityKind>(act?.kind ?? defaultKind);
  const [title, setTitle] = React.useState(act?.title ?? "");
  const [icon, setIcon] = React.useState(act?.icon ?? "🎯");
  const [metric, setMetric] = React.useState(act?.metric ?? "games");
  const [goal, setGoal] = React.useState(str(act?.goal ?? 1));
  const [coins, setCoins] = React.useState(act?.coins ? String(act.coins) : "");
  const [gems, setGems] = React.useState(act?.gems ? String(act.gems) : "");
  const [item, setItem] = React.useState(act?.item ?? "");
  const [qty, setQty] = React.useState(act?.qty ? String(act.qty) : "1");
  const [sort, setSort] = React.useState(str(act?.sort ?? 100));
  const [active, setActive] = React.useState(act?.active ?? true);
  const [reason, setReason] = React.useState("");
  const cleanId = id.trim().toLowerCase();
  const idTaken = !act && existing.includes(cleanId);
  const idBad = !act && !/^[a-z0-9_]{2,30}$/.test(cleanId);
  const givesSomething = !!toInt(coins) || !!toInt(gems) || !!item;

  const save = useAction(
    () =>
      rpc("admin_activity_save", {
        p: { id: cleanId, kind, title: title.trim(), icon: icon.trim() || "🎯", metric, goal: toInt(goal), coins: toInt(coins) ?? 0, gems: toInt(gems) ?? 0, item: item || null, qty: item ? (toInt(qty) ?? 1) : 0, sort: toInt(sort) ?? 100, active },
        p_reason: reason || null,
      }),
    { success: act ? "Activity saved" : "Activity added", invalidate: [econKeys.all], onSuccess: onClose },
  );

  return (
    <EditDialog
      size="lg"
      title={act ? `Edit ${act.title}` : "New activity"}
      description={act?.claims ? `Claimed ${format.number(act.claims)} times. A new goal or reward applies to the next claim.` : "Shows on the game's Activities page as soon as it's saved and on."}
      onClose={onClose}
      onSave={() => save.mutate()}
      saving={save.isPending}
      canSave={!idBad && !idTaken && title.trim().length > 0 && !!toInt(goal) && givesSomething}
      saveLabel={act ? "Save activity" : "Add activity"}
      reason={reason}
      onReason={setReason}
    >
      <div className="grid gap-3 sm:grid-cols-[1fr_5rem]">
        <Field label="Name" hint="What players read, e.g. Win 5 games this week">
          <Input value={title} onChange={(e) => setTitle(e.target.value)} maxLength={60} autoFocus />
        </Field>
        <Field label="Icon">
          <Input value={icon} onChange={(e) => setIcon(e.target.value)} maxLength={8} className="text-center" />
        </Field>
      </div>
      <div className="grid gap-3 sm:grid-cols-3">
        {!act && (
          <Field label="Id" hint="Letters, numbers and _" error={idTaken ? "Already used" : undefined}>
            <Input value={id} onChange={(e) => setId(e.target.value)} maxLength={30} placeholder="w_win5" className="font-mono" />
          </Field>
        )}
        <Field label="Resets">
          <NativeSelect value={kind} onChange={(e) => setKind(e.target.value as ActivityKind)}>
            {KINDS.map((k) => (
              <option key={k.value} value={k.value}>
                {k.label === "Milestones" ? "Never (milestone)" : k.label}
              </option>
            ))}
          </NativeSelect>
        </Field>
        <Field label="Order" hint="Lower first">
          <NumInput value={sort} onChange={setSort} max={10000} />
        </Field>
      </div>
      <div className="grid grid-cols-[1fr_8rem] gap-3">
        <Field label="Counts">
          <NativeSelect value={metric} onChange={(e) => setMetric(e.target.value)}>
            {metrics.map((m) => (
              <option key={m} value={m}>
                {metricName(m)}
              </option>
            ))}
          </NativeSelect>
        </Field>
        <Field label="Goal">
          <NumInput value={goal} onChange={setGoal} min={1} max={10000000} />
        </Field>
      </div>
      <fieldset className="space-y-3 rounded-xl border border-line p-3">
        <legend className="px-1 text-xs font-medium text-muted">Reward</legend>
        <div className="grid grid-cols-2 gap-3">
          <Field label="Coins">
            <NumInput value={coins} onChange={setCoins} max={1000000} placeholder="0" />
          </Field>
          <Field label="Gems">
            <NumInput value={gems} onChange={setGems} max={100000} placeholder="0" />
          </Field>
        </div>
        <div className="grid grid-cols-[1fr_6rem] gap-3">
          <Field label="Item" optional>
            <NativeSelect value={item} onChange={(e) => setItem(e.target.value)}>
              <option value="">None</option>
              {itemIds.map((i) => (
                <option key={i} value={i}>
                  {itemName(i)}
                </option>
              ))}
            </NativeSelect>
          </Field>
          <Field label="How many">
            <NumInput value={qty} onChange={setQty} min={1} max={20} disabled={!item} />
          </Field>
        </div>
        {!givesSomething && <p className="text-xs text-warn">Choose at least one reward.</p>}
      </fieldset>
      <label className="flex cursor-pointer items-center justify-between gap-3 rounded-lg border border-line px-3 py-2.5">
        <span className="text-sm font-medium text-text">Show in the game</span>
        <Switch checked={active} onCheckedChange={setActive} />
      </label>
    </EditDialog>
  );
}
