"use client";

import { useQueryClient } from "@tanstack/react-query";
import { Pencil, Plus, Store, Trash2, X } from "lucide-react";
import * as React from "react";

import { Coins, Gems } from "@/components/common/bits";
import { useConfirm } from "@/components/common/confirm";
import { PageHeader } from "@/components/common/page";
import { DataTable, type Column } from "@/components/data-table/data-table";
import { FilterBar, FilterSelect } from "@/components/data-table/filters";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Segmented, Switch } from "@/components/ui/controls";
import { Field } from "@/components/ui/field";
import { Input, NativeSelect } from "@/components/ui/input";
import { useAction } from "@/hooks/use-action";
import { useUrlState } from "@/hooks/use-url-state";
import { rpc } from "@/lib/api/client";
import { itemName } from "@/lib/catalog";
import { format } from "@/lib/format";

import { econKeys, str, toInt, type EconOffer, type OfferSection } from "./api";
import { EconomyGate, EditDialog, NumInput } from "./shared";

const SECTIONS: { value: OfferSection; label: string }[] = [
  { value: "bundles", label: "Bundles" },
  { value: "boxes", label: "Boxes" },
  { value: "items", label: "Items" },
  { value: "coins", label: "Coins" },
  { value: "gems", label: "Gems" },
];
const sectName = (s: string) => SECTIONS.find((x) => x.value === s)?.label ?? s;

/** What an offer gives, in one line: "1,500 coins · 3 × Dice re-roll". */
function gives(o: Pick<EconOffer, "coins" | "gems" | "item" | "qty" | "items">) {
  const parts: React.ReactNode[] = [];
  if (o.coins) parts.push(<Coins key="c" value={o.coins} />);
  if (o.gems) parts.push(<Gems key="g" value={o.gems} />);
  if (o.item && o.qty) parts.push(<span key="i">{o.qty} × {itemName(o.item)}</span>);
  for (const [k, n] of Object.entries(o.items ?? {})) parts.push(<span key={k}>{n} × {itemName(k)}</span>);
  return <span className="flex flex-wrap items-center gap-x-2 gap-y-1">{parts.length ? parts : <span className="text-muted">Nothing</span>}</span>;
}

/** The store's offers: bundles, boxes, items, coin and gem packs. All play money; nothing here costs real money. */
export function StorePage() {
  const [f, setF] = useUrlState({ sect: "", show: "" });
  const [edit, setEdit] = React.useState<EconOffer | "new" | null>(null);
  return (
    <div>
      <EconomyGate>
        {(e, canEdit) => (
          <>
            <PageHeader
              title="Store offers"
              description="Everything in the game's Store. Offers are paid with coins or gems, which players earn by playing. Turning an offer off hides it at once."
              actions={
                canEdit && (
                  <Button variant="primary" onClick={() => setEdit("new")}>
                    <Plus /> New offer
                  </Button>
                )
              }
            />
            <OffersTable offers={e.offers} canEdit={canEdit} sect={f.sect} show={f.show} setF={setF} onEdit={setEdit} />
            {edit && <OfferDialog offer={edit === "new" ? null : edit} itemIds={e.itemIds} existing={e.offers.map((o) => o.id)} onClose={() => setEdit(null)} />}
          </>
        )}
      </EconomyGate>
    </div>
  );
}

function OffersTable({ offers, canEdit, sect, show, setF, onEdit }: { offers: EconOffer[]; canEdit: boolean; sect: string; show: string; setF: (p: { sect?: string; show?: string }) => void; onEdit: (o: EconOffer) => void }) {
  const confirm = useConfirm();
  const qc = useQueryClient();
  const toggle = useAction((o: EconOffer) => rpc("admin_offer_save", { p: { id: o.id, active: !o.active } }), { success: "Offer saved", invalidate: [econKeys.all] });
  const rows = offers
    .filter((o) => (!sect || o.sect === sect) && (show === "on" ? o.active : show === "off" ? !o.active : true))
    .sort((a, b) => SECTIONS.findIndex((s) => s.value === a.sect) - SECTIONS.findIndex((s) => s.value === b.sect) || a.sort - b.sort);
  const columns: Column<EconOffer>[] = [
    {
      id: "offer",
      header: "Offer",
      cell: (o) => (
        <span className="flex items-center gap-2.5">
          <span className="grid size-8 shrink-0 place-items-center rounded-lg bg-surface-2 text-base" aria-hidden>
            {o.icon}
          </span>
          <span className="min-w-0">
            <span className="flex items-center gap-1.5 font-medium text-text">
              {o.title}
              {o.tag && <Badge tone="primary">{o.tag}</Badge>}
            </span>
            <span className="block text-xs text-muted">{sectName(o.sect)}</span>
          </span>
        </span>
      ),
      className: "min-w-56",
    },
    { id: "price", header: "Price", cell: (o) => (o.costGems ? <Gems value={o.costGems} /> : o.costCoins ? <Coins value={o.costCoins} /> : <Badge tone="ok">Free</Badge>) },
    { id: "gives", header: "Gives", cell: (o) => gives(o), className: "hidden md:table-cell" },
    { id: "limit", header: "Limit", cell: (o) => <span className="text-text-2">{o.once ? "Once per player" : o.perDay ? `${o.perDay} a day` : "No limit"}</span>, className: "hidden lg:table-cell" },
    {
      id: "sold",
      header: "Sold",
      cell: (o) => (
        <span className="tabular">
          {format.short(o.sold)}
          {o.soldToday > 0 && <span className="text-muted"> · {format.short(o.soldToday)} today</span>}
        </span>
      ),
      align: "right",
    },
    { id: "on", header: "On", cell: (o) => <Switch checked={o.active} disabled={!canEdit || toggle.isPending} onCheckedChange={() => toggle.mutate(o)} aria-label={`${o.title} on`} /> },
    ...(canEdit
      ? [
          {
            id: "act",
            header: "",
            className: "w-px whitespace-nowrap",
            cell: (o: EconOffer) => (
              <span className="flex gap-1">
                <Button size="sm" variant="ghost" onClick={() => onEdit(o)} aria-label={`Edit ${o.title}`}>
                  <Pencil /> Edit
                </Button>
                <Button
                  size="sm"
                  variant="danger-ghost"
                  disabled={o.sold > 0}
                  title={o.sold > 0 ? "Bought before, so it stays for the records. Turn it off instead." : undefined}
                  aria-label={`Delete ${o.title}`}
                  onClick={() =>
                    void confirm({
                      title: `Delete ${o.title}?`,
                      description: "Nobody has bought it, so it's removed for good.",
                      confirmLabel: "Delete",
                      tone: "danger",
                      action: async () => {
                        await rpc("admin_offer_delete", { p_id: o.id });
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
      getRowId={(o) => o.id}
      rowClassName={(o) => (o.active ? undefined : "opacity-60")}
      empty={{ icon: Store, title: "No offers here", description: sect || show ? "Try another section." : undefined }}
      toolbar={
        <FilterBar>
          <FilterSelect label="Section" value={sect} onChange={(v) => setF({ sect: v })} options={SECTIONS} />
          <FilterSelect label="Showing" value={show} onChange={(v) => setF({ show: v })} options={[{ value: "on", label: "On" }, { value: "off", label: "Off" }]} />
        </FilterBar>
      }
    />
  );
}

function OfferDialog({ offer, itemIds, existing, onClose }: { offer: EconOffer | null; itemIds: string[]; existing: string[]; onClose: () => void }) {
  const [id, setId] = React.useState(offer?.id ?? "");
  const [sect, setSect] = React.useState<OfferSection>(offer?.sect ?? "bundles");
  const [title, setTitle] = React.useState(offer?.title ?? "");
  const [icon, setIcon] = React.useState(offer?.icon ?? "🎁");
  const [tag, setTag] = React.useState(offer?.tag ?? "");
  const [payWith, setPayWith] = React.useState<"coins" | "gems">(offer?.costGems ? "gems" : "coins");
  const [cost, setCost] = React.useState(str(offer ? offer.costGems || offer.costCoins : null));
  const [coins, setCoins] = React.useState(offer?.coins ? String(offer.coins) : "");
  const [gems, setGems] = React.useState(offer?.gems ? String(offer.gems) : "");
  const [item, setItem] = React.useState(offer?.item ?? "");
  const [qty, setQty] = React.useState(offer?.qty ? String(offer.qty) : "1");
  const [extra, setExtra] = React.useState<{ item: string; qty: string }[]>(Object.entries(offer?.items ?? {}).map(([k, n]) => ({ item: k, qty: String(n) })));
  const [limit, setLimit] = React.useState<"none" | "day" | "once">(offer?.once ? "once" : offer?.perDay ? "day" : "none");
  const [perDay, setPerDay] = React.useState(str(offer?.perDay ?? 1));
  const [sort, setSort] = React.useState(str(offer?.sort ?? 100));
  const [active, setActive] = React.useState(offer?.active ?? true);
  const [reason, setReason] = React.useState("");

  const cleanId = id.trim().toLowerCase();
  const idTaken = !offer && existing.includes(cleanId);
  const idBad = !offer && !/^[a-z0-9_]{2,24}$/.test(cleanId);
  const items = Object.fromEntries(extra.filter((x) => x.item && toInt(x.qty)).map((x) => [x.item, toInt(x.qty)]));
  const givesSomething = !!toInt(coins) || !!toInt(gems) || !!item || Object.keys(items).length > 0;
  const gemForGems = payWith === "gems" && !!toInt(gems);

  const save = useAction(
    () =>
      rpc("admin_offer_save", {
        p: {
          id: cleanId,
          sect,
          title: title.trim(),
          icon: icon.trim() || "🎁",
          tag: tag.trim() || null,
          costCoins: payWith === "coins" ? (toInt(cost) ?? 0) : 0,
          costGems: payWith === "gems" ? (toInt(cost) ?? 0) : 0,
          coins: toInt(coins) ?? 0,
          gems: toInt(gems) ?? 0,
          item: item || null,
          qty: item ? (toInt(qty) ?? 1) : 0,
          items: Object.keys(items).length ? items : null,
          perDay: limit === "day" ? toInt(perDay) : null,
          once: limit === "once",
          sort: toInt(sort) ?? 100,
          active,
        },
        p_reason: reason || null,
      }),
    { success: offer ? "Offer saved" : "Offer added", invalidate: [econKeys.all], onSuccess: onClose },
  );

  return (
    <EditDialog
      size="lg"
      title={offer ? `Edit ${offer.title}` : "New offer"}
      description={offer?.sold ? `Bought ${format.number(offer.sold)} times. Changes apply to the next purchase.` : "Shows in the game's Store as soon as it's saved and on."}
      onClose={onClose}
      onSave={() => save.mutate()}
      saving={save.isPending}
      canSave={!idBad && !idTaken && title.trim().length > 0 && givesSomething && !gemForGems}
      saveLabel={offer ? "Save offer" : "Add offer"}
      reason={reason}
      onReason={setReason}
    >
      <div className="grid gap-3 sm:grid-cols-[1fr_5rem]">
        <Field label="Name">
          <Input value={title} onChange={(e) => setTitle(e.target.value)} maxLength={40} placeholder="e.g. Winter pack" autoFocus />
        </Field>
        <Field label="Icon">
          <Input value={icon} onChange={(e) => setIcon(e.target.value)} maxLength={8} className="text-center" />
        </Field>
      </div>
      <div className="grid gap-3 sm:grid-cols-3">
        {!offer && (
          <Field label="Id" hint="Letters, numbers and _" error={idTaken ? "Already used" : undefined}>
            <Input value={id} onChange={(e) => setId(e.target.value)} maxLength={24} placeholder="winter_pack" className="font-mono" />
          </Field>
        )}
        <Field label="Section">
          <NativeSelect value={sect} onChange={(e) => setSect(e.target.value as OfferSection)}>
            {SECTIONS.map((s) => (
              <option key={s.value} value={s.value}>
                {s.label}
              </option>
            ))}
          </NativeSelect>
        </Field>
        <Field label="Label" optional hint="e.g. Best value">
          <Input value={tag} onChange={(e) => setTag(e.target.value)} maxLength={24} />
        </Field>
      </div>

      <fieldset className="space-y-3 rounded-xl border border-line p-3">
        <legend className="px-1 text-xs font-medium text-muted">Price</legend>
        <div className="flex flex-wrap items-end gap-3">
          <Segmented value={payWith} onChange={setPayWith} options={[{ value: "coins", label: "Coins" }, { value: "gems", label: "Gems" }]} />
          <Field label={payWith === "coins" ? "Coins" : "Gems"} className="w-36">
            <NumInput value={cost} onChange={setCost} max={payWith === "coins" ? 1000000 : 100000} placeholder="0 = free" />
          </Field>
        </div>
      </fieldset>

      <fieldset className="space-y-3 rounded-xl border border-line p-3">
        <legend className="px-1 text-xs font-medium text-muted">Gives</legend>
        <div className="grid grid-cols-2 gap-3">
          <Field label="Coins">
            <NumInput value={coins} onChange={setCoins} max={1000000} placeholder="0" />
          </Field>
          <Field label="Gems" error={gemForGems ? "A gem-priced offer can't give gems" : undefined}>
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
        {extra.map((x, i) => (
          <div key={i} className="grid grid-cols-[1fr_6rem_auto] items-end gap-3">
            <Field label="Also gives">
              <NativeSelect value={x.item} onChange={(e) => setExtra((l) => l.map((y, j) => (j === i ? { ...y, item: e.target.value } : y)))}>
                <option value="">Choose an item</option>
                {itemIds.map((id) => (
                  <option key={id} value={id}>
                    {itemName(id)}
                  </option>
                ))}
              </NativeSelect>
            </Field>
            <Field label="How many">
              <NumInput value={x.qty} onChange={(v) => setExtra((l) => l.map((y, j) => (j === i ? { ...y, qty: v } : y)))} min={1} max={20} />
            </Field>
            <Button variant="ghost" size="icon" aria-label="Remove" onClick={() => setExtra((l) => l.filter((_, j) => j !== i))}>
              <X />
            </Button>
          </div>
        ))}
        <Button size="sm" variant="ghost" onClick={() => setExtra((l) => [...l, { item: "", qty: "1" }])}>
          <Plus /> Add another item
        </Button>
        {!givesSomething && <p className="text-xs text-warn">Choose at least one thing it gives.</p>}
      </fieldset>

      <div className="grid gap-3 sm:grid-cols-[1fr_7rem_7rem]">
        <Field label="Limit">
          <NativeSelect value={limit} onChange={(e) => setLimit(e.target.value as typeof limit)}>
            <option value="none">No limit</option>
            <option value="day">A few times a day</option>
            <option value="once">Once per player</option>
          </NativeSelect>
        </Field>
        <Field label="Per day">
          <NumInput value={perDay} onChange={setPerDay} min={1} max={100} disabled={limit !== "day"} />
        </Field>
        <Field label="Order" hint="Lower first">
          <NumInput value={sort} onChange={setSort} max={10000} />
        </Field>
      </div>
      <label className="flex cursor-pointer items-center justify-between gap-3 rounded-lg border border-line px-3 py-2.5">
        <span className="text-sm font-medium text-text">Show in the Store</span>
        <Switch checked={active} onCheckedChange={setActive} />
      </label>
    </EditDialog>
  );
}
