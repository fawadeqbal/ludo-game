"use client";

import * as React from "react";

import { Button } from "@/components/ui/button";
import { Segmented } from "@/components/ui/controls";
import { Dialog, DialogContent } from "@/components/ui/dialog";
import { Field, Label } from "@/components/ui/field";
import { Input, NativeSelect, Textarea } from "@/components/ui/input";
import { useAction } from "@/hooks/use-action";
import { rpc } from "@/lib/api/client";
import type { PlayerDetail } from "@/lib/api/types";
import { itemName, KIND_NAMES, lookName } from "@/lib/catalog";
import { format } from "@/lib/format";
import { newKey } from "@/lib/utils";

import { playerKeys, useItemCatalog } from "./api";

interface DialogProps {
  player: PlayerDetail;
  open: boolean;
  onOpenChange: (o: boolean) => void;
}

const invalidate = (id: string) => [playerKeys.detail(id), playerKeys.lists()];

const LENGTHS = [
  { hours: 1, label: "1 hour" },
  { hours: 24, label: "24 hours" },
  { hours: 72, label: "3 days" },
  { hours: 168, label: "7 days" },
  { hours: 720, label: "30 days" },
  { hours: 87_600, label: "For good" },
];

function LengthPicker({ value, onChange }: { value: number; onChange: (h: number) => void }) {
  return (
    <div className="grid gap-1.5">
      <Label>How long</Label>
      <div className="grid grid-cols-3 gap-1.5">
        {LENGTHS.map((o) => (
          <button
            key={o.hours}
            type="button"
            onClick={() => onChange(o.hours)}
            aria-pressed={value === o.hours}
            className="h-9 rounded-lg border border-line text-sm text-text-2 hover:border-line-strong aria-pressed:border-bad aria-pressed:bg-bad-soft aria-pressed:font-medium aria-pressed:text-bad"
          >
            {o.label}
          </button>
        ))}
      </div>
    </div>
  );
}

/** Ban (signed out, can't sign in, chat or play) or chat mute (can still play). */
export function RestrictDialog({ player, open, onOpenChange, kind }: DialogProps & { kind: "ban" | "mute" }) {
  const [hours, setHours] = React.useState(kind === "ban" ? 24 : 24);
  const [reason, setReason] = React.useState("");
  const name = player.name || "this player";
  const save = useAction(() => rpc(kind === "ban" ? "admin_player_ban" : "admin_player_mute", { p_id: player.id, p_hours: hours, p_reason: reason }), {
    success: kind === "ban" ? `${name} is banned` : `${name} is muted in chat`,
    invalidate: invalidate(player.id),
    onSuccess: () => onOpenChange(false),
  });
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        title={kind === "ban" ? `Ban ${name}` : `Mute ${name} in chat`}
        description={
          kind === "ban"
            ? "They're signed out on every device and can't sign in, chat or play until the ban ends. A game they're in carries on without them."
            : "They can still play, but can't send chat lines, emotes or stickers until the mute ends."
        }
        footer={
          <>
            <Button variant="ghost" onClick={() => onOpenChange(false)}>
              Cancel
            </Button>
            <Button variant="danger" loading={save.isPending} disabled={reason.trim().length < 3} onClick={() => save.mutate()}>
              {kind === "ban" ? "Ban" : "Mute"}
            </Button>
          </>
        }
      >
        <div className="space-y-4">
          <LengthPicker value={hours} onChange={setHours} />
          <Field label="Reason" hint="Saved in the audit log. The player doesn't see it.">
            <Textarea value={reason} onChange={(e) => setReason(e.target.value)} rows={2} maxLength={200} placeholder={kind === "ban" ? "e.g. Cheating, confirmed in two reports" : "e.g. Insults in room chat"} />
          </Field>
        </div>
      </DialogContent>
    </Dialog>
  );
}

export function RenameDialog({ player, open, onOpenChange }: DialogProps) {
  const [name, setName] = React.useState(player.name);
  const [reason, setReason] = React.useState("");
  const save = useAction(() => rpc("admin_player_rename", { p_id: player.id, p_name: name, p_reason: reason }), {
    success: "Name changed",
    invalidate: invalidate(player.id),
    onSuccess: () => onOpenChange(false),
  });
  const clean = name.trim();
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        title="Change name"
        description="Changes it everywhere: profile, friends, club, season board and tournaments. The player isn't told."
        footer={
          <>
            <Button variant="ghost" onClick={() => onOpenChange(false)}>
              Cancel
            </Button>
            <Button variant="primary" loading={save.isPending} disabled={!clean || clean.length > 24 || clean === player.name || reason.trim().length < 3} onClick={() => save.mutate()}>
              Save
            </Button>
          </>
        }
      >
        <div className="space-y-4">
          <Field label="Name" hint={`${clean.length}/24`}>
            <Input value={name} onChange={(e) => setName(e.target.value)} maxLength={24} autoFocus />
          </Field>
          <Field label="Reason" hint="Saved in the audit log.">
            <Input value={reason} onChange={(e) => setReason(e.target.value)} maxLength={200} placeholder="e.g. Offensive name reported" />
          </Field>
        </div>
      </DialogContent>
    </Dialog>
  );
}

export function WalletDialog({ player, open, onOpenChange }: DialogProps) {
  const [direction, setDirection] = React.useState<"credit" | "debit">("credit");
  const [coins, setCoins] = React.useState("");
  const [gems, setGems] = React.useState("");
  const [note, setNote] = React.useState("From the Game Night team");
  const [reason, setReason] = React.useState("");
  // One key per dialog: a double click or a retry can never pay twice.
  const [key] = React.useState(newKey);
  const sign = direction === "credit" ? 1 : -1;
  const c = Math.abs(Math.trunc(Number(coins) || 0));
  const g = Math.abs(Math.trunc(Number(gems) || 0));
  const adjust = useAction(() => rpc<{ coins: number; gems: number }>("admin_player_wallet_adjust", { p_id: player.id, p_coins: sign * c, p_gems: sign * g, p_note: note, p_reason: reason, p_key: key }), {
    success: (r) => `Balance now ${format.number(r.coins)} coins · ${format.number(r.gems)} gems`,
    invalidate: [...invalidate(player.id), playerKeys.sub(player.id, "wallet")],
    onSuccess: () => onOpenChange(false),
  });
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        title="Adjust balance"
        description={`Now ${format.number(player.coins ?? 0)} coins and ${format.number(player.gems ?? 0)} gems. Every change shows in their wallet history.`}
        footer={
          <>
            <Button variant="ghost" onClick={() => onOpenChange(false)}>
              Cancel
            </Button>
            <Button variant={direction === "debit" ? "danger" : "primary"} loading={adjust.isPending} disabled={(!c && !g) || reason.trim().length < 3} onClick={() => adjust.mutate()}>
              {direction === "credit" ? "Add" : "Take away"}
            </Button>
          </>
        }
      >
        <div className="space-y-4">
          <Segmented
            value={direction}
            onChange={setDirection}
            options={[
              { value: "credit", label: "Add" },
              { value: "debit", label: "Take away" },
            ]}
          />
          <div className="grid grid-cols-2 gap-3">
            <Field label="Coins">
              <Input type="number" min={0} max={1_000_000} inputMode="numeric" value={coins} onChange={(e) => setCoins(e.target.value)} placeholder="0" />
            </Field>
            <Field label="Gems">
              <Input type="number" min={0} max={100_000} inputMode="numeric" value={gems} onChange={(e) => setGems(e.target.value)} placeholder="0" />
            </Field>
          </div>
          <Field label="What the player sees" hint="Shown in their wallet history. Leave it empty for “From the Game Night team”.">
            <Input value={note} onChange={(e) => setNote(e.target.value)} maxLength={80} />
          </Field>
          <Field label="Internal reason" hint="Saved in the audit log, not shown to the player.">
            <Input value={reason} onChange={(e) => setReason(e.target.value)} maxLength={200} placeholder="e.g. Lost coins in a game that crashed" />
          </Field>
        </div>
      </DialogContent>
    </Dialog>
  );
}

/** Items (boxes, boosts, re-rolls) by count, or looks (dice, boards, frames, titles) on or off. */
export function ItemsDialog({ player, open, onOpenChange }: DialogProps) {
  const catalog = useItemCatalog(open);
  const [mode, setMode] = React.useState<"item" | "look">("item");
  const [direction, setDirection] = React.useState<"give" | "take">("give");
  const [item, setItem] = React.useState("");
  const [look, setLook] = React.useState("");
  const [qty, setQty] = React.useState("1");
  const [reason, setReason] = React.useState("");
  const n = Math.max(1, Math.min(99, Math.trunc(Number(qty) || 1)));
  const owned = new Set(player.owned ?? []);
  const looks = (catalog.data?.looks ?? []).filter((l) => (direction === "give" ? !owned.has(`${l.kind}:${l.id}`) : owned.has(`${l.kind}:${l.id}`)));
  const target = mode === "item" ? item : look;
  const save = useAction(() => rpc("admin_player_item", { p_id: player.id, p_item: target, p_qty: mode === "look" ? (direction === "give" ? 1 : -1) : direction === "give" ? n : -n, p_reason: reason }), {
    success: direction === "give" ? "Given" : "Taken away",
    invalidate: invalidate(player.id),
    onSuccess: () => onOpenChange(false),
  });
  const have = mode === "item" && item ? (player.items?.[item] ?? 0) : null;

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        title="Give or take items"
        description="Items go straight into their locker. A look you take away is unequipped if they're using it."
        footer={
          <>
            <Button variant="ghost" onClick={() => onOpenChange(false)}>
              Cancel
            </Button>
            <Button variant={direction === "take" ? "danger" : "primary"} loading={save.isPending} disabled={!target || reason.trim().length < 3} onClick={() => save.mutate()}>
              {direction === "give" ? "Give" : "Take away"}
            </Button>
          </>
        }
      >
        <div className="space-y-4">
          <div className="flex flex-wrap gap-2">
            <Segmented
              value={mode}
              onChange={setMode}
              options={[
                { value: "item", label: "Items" },
                { value: "look", label: "Looks" },
              ]}
            />
            <Segmented
              value={direction}
              onChange={(d) => {
                setDirection(d);
                setLook("");
              }}
              options={[
                { value: "give", label: "Give" },
                { value: "take", label: "Take away" },
              ]}
            />
          </div>
          {mode === "item" ? (
            <div className="grid grid-cols-[1fr_96px] gap-3">
              <Field label="Item" hint={have != null ? `They have ${have}.` : undefined}>
                <NativeSelect value={item} onChange={(e) => setItem(e.target.value)}>
                  <option value="">Choose…</option>
                  {(catalog.data?.items ?? []).map((i) => (
                    <option key={i} value={i}>
                      {itemName(i)} ({player.items?.[i] ?? 0})
                    </option>
                  ))}
                </NativeSelect>
              </Field>
              <Field label="How many">
                <Input type="number" min={1} max={99} value={qty} onChange={(e) => setQty(e.target.value)} />
              </Field>
            </div>
          ) : (
            <Field label="Look" hint={direction === "take" && !looks.length ? "They don't own any bought or given looks. Looks from levels and badges can't be taken away." : undefined}>
              <NativeSelect value={look} onChange={(e) => setLook(e.target.value)}>
                <option value="">Choose…</option>
                {Object.entries(KIND_NAMES).map(([kind, label]) => {
                  const inKind = looks.filter((l) => l.kind === kind);
                  return inKind.length ? (
                    <optgroup key={kind} label={label}>
                      {inKind.map((l) => (
                        <option key={l.id} value={`${l.kind}:${l.id}`}>
                          {lookName(l.kind, l.id)}
                          {l.price ? ` · ${l.price} coins` : l.level ? ` · level ${l.level}` : l.need ? " · badge" : " · gems only"}
                        </option>
                      ))}
                    </optgroup>
                  ) : null;
                })}
              </NativeSelect>
            </Field>
          )}
          <Field label="Reason" hint="Saved in the audit log, not shown to the player.">
            <Input value={reason} onChange={(e) => setReason(e.target.value)} maxLength={200} placeholder="e.g. Prize for the weekend event" />
          </Field>
        </div>
      </DialogContent>
    </Dialog>
  );
}
