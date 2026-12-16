"use client";

import { Lock, Pencil } from "lucide-react";
import * as React from "react";

import { Coins, Gems } from "@/components/common/bits";
import { PageHeader } from "@/components/common/page";
import { DataTable, type Column } from "@/components/data-table/data-table";
import { FilterBar, SearchInput } from "@/components/data-table/filters";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Segmented, Switch } from "@/components/ui/controls";
import { Field } from "@/components/ui/field";
import { useAction } from "@/hooks/use-action";
import { useUrlState } from "@/hooks/use-url-state";
import { rpc } from "@/lib/api/client";
import { KIND_NAMES, lookName, needName } from "@/lib/catalog";
import { format } from "@/lib/format";

import { econKeys, str, toInt, type EconLook } from "./api";
import { EconomyGate, EditDialog, NumInput } from "./shared";

const KINDS = ["dice", "theme", "frame", "title", "sound", "stickers"] as const;
const TAB_NAMES: Record<string, string> = { dice: "Dice", theme: "Boards", frame: "Frames", title: "Titles", sound: "Sounds", stickers: "Stickers" };

/** Every look in the Locker: what it costs, how many players own it, and whether it's on sale. */
export function LooksPage() {
  const [f, setF] = useUrlState({ kind: "dice", q: "" });
  return (
    <div>
      <PageHeader title="Shop looks" description="Dice, boards, frames, titles, sounds and stickers in the Locker. Taking a look off sale hides it for new buyers; players who own it keep it." />
      <EconomyGate>{(e, canEdit) => <LooksTable looks={e.looks} canEdit={canEdit} kind={f.kind} q={f.q} setF={setF} />}</EconomyGate>
    </div>
  );
}

function howTo(l: EconLook) {
  if (l.locked) return <span className="text-muted">Free for everyone</span>;
  const parts: React.ReactNode[] = [];
  if (l.price) parts.push(<Coins key="c" value={l.price} />);
  if (l.gems) parts.push(<Gems key="g" value={l.gems} />);
  if (l.lvl) parts.push(<span key="l">Free at level {l.lvl}</span>);
  const need = needName(l.need);
  if (need) parts.push(<span key="n">{need}</span>);
  if (!parts.length) return <span className="text-muted">Not for sale</span>;
  return (
    <span className="flex flex-wrap items-center gap-x-2 gap-y-1">
      {parts.map((p, i) => (
        <React.Fragment key={i}>
          {i > 0 && <span className="text-muted">or</span>}
          {p}
        </React.Fragment>
      ))}
    </span>
  );
}

function LooksTable({ looks, canEdit, kind, q, setF }: { looks: EconLook[]; canEdit: boolean; kind: string; q: string; setF: (p: { kind?: string; q?: string }) => void }) {
  const [edit, setEdit] = React.useState<EconLook | null>(null);
  const toggle = useAction((l: EconLook) => rpc("admin_look_save", { p_kind: l.kind, p_id: l.id, p: { onSale: !l.onSale } }), {
    success: "Look saved",
    invalidate: [econKeys.all],
  });
  const needle = q.trim().toLowerCase();
  const rows = looks.filter((l) => l.kind === kind && (!needle || lookName(l.kind, l.id).toLowerCase().includes(needle) || l.id.includes(needle)));
  const columns: Column<EconLook>[] = [
    {
      id: "look",
      header: "Look",
      cell: (l) => (
        <span className="flex items-center gap-2">
          <span className="font-medium text-text">{lookName(l.kind, l.id)}</span>
          {l.locked && <Lock className="size-3 text-muted" aria-label="Starter look" />}
          {!l.onSale && !l.locked && <Badge tone="warn">Off sale</Badge>}
        </span>
      ),
      className: "min-w-40",
    },
    { id: "how", header: "How to get it", cell: howTo },
    { id: "owners", header: "Owners", cell: (l) => <span className="tabular text-text-2">{format.short(l.owners)}</span>, align: "right" },
    {
      id: "sale",
      header: "On sale",
      cell: (l) => (l.locked ? <span className="text-muted">—</span> : <Switch checked={l.onSale} disabled={!canEdit || toggle.isPending} onCheckedChange={() => toggle.mutate(l)} aria-label={`${lookName(l.kind, l.id)} on sale`} />),
    },
    ...(canEdit
      ? [
          {
            id: "edit",
            header: "",
            cell: (l: EconLook) =>
              l.locked ? null : (
                <Button size="sm" variant="ghost" onClick={() => setEdit(l)} aria-label={`Edit ${lookName(l.kind, l.id)}`}>
                  <Pencil /> Edit
                </Button>
              ),
            className: "w-px",
          },
        ]
      : []),
  ];
  const counts = Object.fromEntries(KINDS.map((k) => [k, looks.filter((l) => l.kind === k).length]));
  return (
    <>
      <DataTable
        columns={columns}
        rows={rows}
        getRowId={(l) => `${l.kind}:${l.id}`}
        rowClassName={(l) => (!l.onSale && !l.locked ? "opacity-70" : undefined)}
        empty={{ title: needle ? "No looks match" : "No looks here" }}
        toolbar={
          <FilterBar>
            <Segmented value={kind} onChange={(k) => setF({ kind: k })} options={KINDS.map((k) => ({
                value: k,
                label: (
                  <>
                    {TAB_NAMES[k]} <span className="tabular text-muted">{counts[k] ?? 0}</span>
                  </>
                ),
              }))} className="max-w-full overflow-x-auto" />
            <SearchInput value={q} onChange={(v) => setF({ q: v })} placeholder="Find a look" />
          </FilterBar>
        }
      />
      {edit && <LookDialog look={edit} onClose={() => setEdit(null)} />}
    </>
  );
}

function LookDialog({ look, onClose }: { look: EconLook; onClose: () => void }) {
  const [price, setPrice] = React.useState(str(look.price));
  const [gems, setGems] = React.useState(str(look.gems));
  const [lvl, setLvl] = React.useState(str(look.lvl));
  const [onSale, setOnSale] = React.useState(look.onSale);
  const [reason, setReason] = React.useState("");
  const need = needName(look.need);
  const save = useAction(() => rpc("admin_look_save", { p_kind: look.kind, p_id: look.id, p: { price: toInt(price), gems: toInt(gems), lvl: toInt(lvl), onSale }, p_reason: reason || null }), {
    success: `${lookName(look.kind, look.id)} saved`,
    invalidate: [econKeys.all],
    onSuccess: onClose,
  });
  const nothing = !toInt(price) && !toInt(gems) && !toInt(lvl) && !need;
  return (
    <EditDialog
      title={`${lookName(look.kind, look.id)} ${(KIND_NAMES[look.kind] ?? look.kind).toLowerCase()}`}
      description={need ? `Also earned by: ${need}.` : "Empty means it can't be bought that way."}
      onClose={onClose}
      onSave={() => save.mutate()}
      saving={save.isPending}
      reason={reason}
      onReason={setReason}
    >
      <div className="grid grid-cols-3 gap-3">
        <Field label="Coins">
          <NumInput value={price} onChange={setPrice} min={1} max={1000000} autoFocus />
        </Field>
        <Field label="Gems">
          <NumInput value={gems} onChange={setGems} min={1} max={100000} />
        </Field>
        <Field label="Free at level">
          <NumInput value={lvl} onChange={setLvl} min={1} max={1000} />
        </Field>
      </div>
      <label className="flex cursor-pointer items-center justify-between gap-3 rounded-lg border border-line px-3 py-2.5">
        <span>
          <span className="block text-sm font-medium text-text">On sale</span>
          <span className="block text-xs text-muted">Off hides it from players who don&apos;t own it.</span>
        </span>
        <Switch checked={onSale} onCheckedChange={setOnSale} />
      </label>
      {nothing && onSale && <p className="rounded-lg bg-warn-soft px-3 py-2 text-xs text-warn">With no price and no level, nobody can get this look.</p>}
    </EditDialog>
  );
}
