"use client";

import { Pencil, Plus, X } from "lucide-react";
import * as React from "react";

import { Coins, Gems } from "@/components/common/bits";
import { PageHeader } from "@/components/common/page";
import { Button } from "@/components/ui/button";
import { Card, CardHeader } from "@/components/ui/card";
import { Input, NativeSelect } from "@/components/ui/input";
import { Table, Td, Th, Tr } from "@/components/ui/table";
import { useAction } from "@/hooks/use-action";
import { rpc } from "@/lib/api/client";
import { itemName } from "@/lib/catalog";
import { format } from "@/lib/format";

import { econKeys, toInt, type BoxPrize, type EconBox } from "./api";
import { EconomyGate, EditDialog, NumInput, pct } from "./shared";

/** What one prize gives, in words. */
function prizeText(p: BoxPrize) {
  if (p.prize === "look") return <span>A look they don&apos;t own yet <span className="text-muted">(or {format.number(p.coins)} coins if they own them all)</span></span>;
  if (p.item) return <span>{p.qty} × {itemName(p.item)}</span>;
  return (
    <span className="flex flex-wrap gap-2">
      {p.coins > 0 && <Coins value={p.coins} />}
      {p.gems > 0 && <Gems value={p.gems} />}
    </span>
  );
}

/** Lucky, Golden and Diamond boxes: each prize and its chance. The server picks the prize, so these odds are the real ones. */
export function BoxesPage() {
  const [edit, setEdit] = React.useState<EconBox | null>(null);
  return (
    <div>
      <PageHeader title="Lucky boxes" description="The prizes in each box and their chances. Players see the same odds in the game. A chance is the prize's weight out of the box's total." />
      <EconomyGate>
        {(e, canEdit) => (
          <>
            <div className="grid gap-4 xl:grid-cols-2">
              {e.boxes.map((b) => {
                const total = b.prizes.reduce((a, p) => a + p.weight, 0);
                return (
                  <Card key={b.box}>
                    <CardHeader
                      title={itemName(b.box)}
                      description={`${format.number(b.opened)} opened · ${format.number(b.held)} waiting in inventories`}
                      actions={
                        canEdit && (
                          <Button size="sm" onClick={() => setEdit(b)}>
                            <Pencil /> Edit prizes
                          </Button>
                        )
                      }
                    />
                    <Table>
                      <thead>
                        <tr>
                          <Th>Prize</Th>
                          <Th className="text-right">Weight</Th>
                          <Th className="text-right">Chance</Th>
                        </tr>
                      </thead>
                      <tbody>
                        {b.prizes.map((p) => (
                          <Tr key={p.prize}>
                            <Td>{prizeText(p)}</Td>
                            <Td className="text-right tabular text-text-2">{p.weight}</Td>
                            <Td className="text-right tabular font-medium">{pct(p.weight, total)}</Td>
                          </Tr>
                        ))}
                      </tbody>
                    </Table>
                  </Card>
                );
              })}
            </div>
            {edit && <BoxDialog box={edit} itemIds={e.itemIds.filter((i) => !i.startsWith("box_") || i !== edit.box)} onClose={() => setEdit(null)} />}
          </>
        )}
      </EconomyGate>
    </div>
  );
}

type Kind = "coins" | "gems" | "item" | "look";
interface Row {
  prize: string;
  kind: Kind;
  amount: string;
  item: string;
  weight: string;
}
const kindOf = (p: BoxPrize): Kind => (p.prize === "look" ? "look" : p.item ? "item" : p.gems && !p.coins ? "gems" : "coins");

function BoxDialog({ box, itemIds, onClose }: { box: EconBox; itemIds: string[]; onClose: () => void }) {
  const [rows, setRows] = React.useState<Row[]>(
    box.prizes.map((p) => {
      const kind = kindOf(p);
      return { prize: p.prize, kind, amount: String(kind === "item" ? p.qty : kind === "gems" ? p.gems : p.coins), item: p.item ?? "", weight: String(p.weight) };
    }),
  );
  const [reason, setReason] = React.useState("");
  const set = (i: number, patch: Partial<Row>) => setRows((l) => l.map((r, j) => (j === i ? { ...r, ...patch } : r)));
  const total = rows.reduce((a, r) => a + (toInt(r.weight) ?? 0), 0);
  const names = rows.map((r) => r.prize.trim());
  const dupes = names.filter((n, i) => names.indexOf(n) !== i);
  const looks = rows.filter((r) => r.kind === "look").length;
  const bad = rows.some((r) => !/^[a-z0-9_]{1,20}$/.test(r.prize.trim()) || !toInt(r.weight) || !toInt(r.amount) || (r.kind === "item" && !r.item)) || dupes.length > 0 || looks > 1 || rows.length === 0;

  const save = useAction(
    () =>
      rpc("admin_box_save", {
        p_box: box.box,
        p_prizes: rows.map((r) => {
          const n = toInt(r.amount) ?? 0;
          return {
            prize: r.kind === "look" ? "look" : r.prize.trim(),
            weight: toInt(r.weight),
            coins: r.kind === "coins" || r.kind === "look" ? n : 0,
            gems: r.kind === "gems" ? n : 0,
            item: r.kind === "item" ? r.item : null,
            qty: r.kind === "item" ? n : 0,
          };
        }),
        p_reason: reason || null,
      }),
    { success: `${itemName(box.box)} prizes saved`, invalidate: [econKeys.all], onSuccess: onClose },
  );

  return (
    <EditDialog
      size="lg"
      title={`${itemName(box.box)} prizes`}
      description="Each prize's chance is its weight out of the total. The game shows players the same chances."
      onClose={onClose}
      onSave={() => save.mutate()}
      saving={save.isPending}
      canSave={!bad}
      saveLabel="Save prizes"
      reason={reason}
      onReason={setReason}
    >
      <div className="space-y-2">
        <div className="hidden grid-cols-[7rem_6rem_1fr_5rem_3.5rem_2.25rem] gap-2 px-1 text-xs font-medium text-muted sm:grid">
          <span>Name</span>
          <span>Gives</span>
          <span>Amount</span>
          <span>Weight</span>
          <span className="text-right">Chance</span>
          <span />
        </div>
        {rows.map((r, i) => (
          <div key={i} className="grid grid-cols-2 items-center gap-2 rounded-lg border border-line p-2 sm:grid-cols-[7rem_6rem_1fr_5rem_3.5rem_2.25rem] sm:border-0 sm:p-0">
            <Input value={r.kind === "look" ? "look" : r.prize} disabled={r.kind === "look"} onChange={(e) => set(i, { prize: e.target.value.toLowerCase() })} maxLength={20} aria-label="Prize name" className="font-mono text-xs" />
            <NativeSelect value={r.kind} onChange={(e) => set(i, { kind: e.target.value as Kind, prize: e.target.value === "look" ? "look" : r.prize === "look" ? "" : r.prize })} aria-label="Gives">
              <option value="coins">Coins</option>
              <option value="gems">Gems</option>
              <option value="item">Item</option>
              <option value="look">A new look</option>
            </NativeSelect>
            <div className="col-span-2 flex gap-2 sm:col-span-1">
              {r.kind === "item" && (
                <NativeSelect value={r.item} onChange={(e) => set(i, { item: e.target.value })} aria-label="Item" className="min-w-0 flex-1">
                  <option value="">Item…</option>
                  {itemIds.map((id) => (
                    <option key={id} value={id}>
                      {itemName(id)}
                    </option>
                  ))}
                </NativeSelect>
              )}
              <NumInput value={r.amount} onChange={(v) => set(i, { amount: v })} min={1} max={r.kind === "item" ? 20 : r.kind === "gems" ? 100000 : 1000000} placeholder={r.kind === "item" ? "How many" : r.kind === "look" ? "Coins if all owned" : "Amount"} aria-label="Amount" className={r.kind === "item" ? "w-20" : undefined} />
            </div>
            <NumInput value={r.weight} onChange={(v) => set(i, { weight: v })} min={1} max={1000} placeholder="1" aria-label="Weight" />
            <span className="text-right text-sm font-medium tabular">{pct(toInt(r.weight) ?? 0, total)}</span>
            <Button variant="ghost" size="icon-sm" aria-label="Remove prize" disabled={rows.length <= 1} onClick={() => setRows((l) => l.filter((_, j) => j !== i))}>
              <X />
            </Button>
          </div>
        ))}
        <Button size="sm" variant="ghost" disabled={rows.length >= 20} onClick={() => setRows((l) => [...l, { prize: `prize${l.length + 1}`, kind: "coins", amount: "", item: "", weight: "10" }])}>
          <Plus /> Add prize
        </Button>
        {dupes.length > 0 && <p className="text-xs text-bad">Each prize needs its own name: {[...new Set(dupes)].join(", ")}.</p>}
        {looks > 1 && <p className="text-xs text-bad">Only one “new look” prize per box.</p>}
      </div>
    </EditDialog>
  );
}
