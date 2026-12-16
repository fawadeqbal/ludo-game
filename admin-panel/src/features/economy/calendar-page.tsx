"use client";

import { useQuery } from "@tanstack/react-query";
import { CalendarDays, CheckCircle2, Sparkles, Users } from "lucide-react";
import * as React from "react";

import { ErrorState, PageHeader, Section } from "@/components/common/page";
import { StatCard } from "@/components/common/stat-card";
import { Badge } from "@/components/ui/badge";
import { Skeleton, Switch } from "@/components/ui/controls";
import { Field } from "@/components/ui/field";
import { NativeSelect } from "@/components/ui/input";
import { useCan } from "@/features/auth/session";
import { useAction } from "@/hooks/use-action";
import { rpc } from "@/lib/api/client";
import { itemName, lookLabel } from "@/lib/catalog";
import { format } from "@/lib/format";
import { P } from "@/lib/permissions";
import { cn } from "@/lib/utils";

import { str, toInt } from "./api";
import { EditDialog, NumInput } from "./shared";

export interface CalendarDay {
  day: number;
  coins: number;
  gems: number;
  item: string | null;
  qty: number;
  look: string | null;
  dupeGems: number;
  rare: boolean;
  reached: number;
}

export interface Calendar {
  month: string;
  daysInMonth: number;
  today: number;
  players: number;
  claimedToday: number;
  days: CalendarDay[];
  items: string[];
  looks: string[];
}

const KEY = ["economy", "calendar"] as const;
const monthName = (m: string) => {
  const [y, mo] = m.split("-").map(Number);
  return y && mo ? new Date(Date.UTC(y, mo - 1, 1)).toLocaleString("en-US", { month: "long", year: "numeric", timeZone: "UTC" }) : m;
};

/** What a day gives, in words, for tiles and the audit-friendly dialog title. */
export function dayParts(d: Pick<CalendarDay, "coins" | "gems" | "item" | "qty" | "look">) {
  return [d.look && lookLabel(d.look), d.item && `${d.qty > 1 ? `${d.qty} × ` : ""}${itemName(d.item)}`, d.gems > 0 && `${format.number(d.gems)} gems`, d.coins > 0 && `${format.number(d.coins)} coins`].filter(Boolean) as string[];
}

export function CalendarPage() {
  const q = useQuery({ queryKey: KEY, queryFn: ({ signal }) => rpc<Calendar>("admin_calendar", undefined, { signal }) });
  const can = useCan();
  const [edit, setEdit] = React.useState<CalendarDay | null>(null);
  return (
    <div>
      <PageHeader
        title="Monthly calendar"
        description="Players claim one reward for each day they open the game this month, in order, so someone who plays 20 days gets the first 20. It starts over on the 1st. Changes apply to the next claim."
      />
      {q.error ? (
        <ErrorState error={q.error} onRetry={() => void q.refetch()} />
      ) : !q.data ? (
        <Skeleton className="h-96" />
      ) : (
        <View c={q.data} canEdit={can(P.EconomyEdit)} onEdit={setEdit} />
      )}
      {edit && q.data && <DayDialog day={edit} c={q.data} onClose={() => setEdit(null)} />}
    </div>
  );
}

function View({ c, canEdit, onEdit }: { c: Calendar; canEdit: boolean; onEdit: (d: CalendarDay) => void }) {
  const month = c.days.filter((d) => d.day <= c.daysInMonth);
  const totals = month.reduce((a, d) => ({ coins: a.coins + d.coins, gems: a.gems + d.gems, rare: a.rare + (d.rare ? 1 : 0) }), { coins: 0, gems: 0, rare: 0 });
  return (
    <div className="space-y-8">
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <StatCard label="This month" value={monthName(c.month)} hint={`${c.daysInMonth} days · today is day ${c.today}`} icon={CalendarDays} tone="primary" />
        <StatCard label="Players claiming" value={format.short(c.players)} hint="Claimed at least once this month" icon={Users} tone="trust" />
        <StatCard label="Claimed today" value={format.short(c.claimedToday)} icon={CheckCircle2} tone="ok" />
        <StatCard label="A full month pays" value={`${format.short(totals.coins)} coins`} hint={`${format.number(totals.gems)} gems and ${totals.rare} rare days, plus items and looks`} icon={Sparkles} tone="money" />
      </div>
      <Section title="Rewards by day" description={canEdit ? "Click a day to change it. Gold days are marked rare in the game. Players reach day 29, 30 and 31 only in months that long." : "Gold days are marked rare in the game."}>
        <ul className="grid grid-cols-2 gap-2 sm:grid-cols-4 md:grid-cols-5 xl:grid-cols-7">
          {c.days.map((d) => {
            const parts = dayParts(d);
            const off = d.day > c.daysInMonth;
            return (
              <li key={d.day}>
                <button
                  type="button"
                  disabled={!canEdit}
                  onClick={() => onEdit(d)}
                  className={cn(
                    "flex h-full min-h-28 w-full flex-col gap-1 rounded-xl border p-3 text-left transition-colors",
                    d.rare ? "border-money/50 bg-money-soft" : "border-line bg-surface",
                    canEdit && "hover:border-line-strong focus-visible:outline-2 focus-visible:outline-primary",
                    off && "opacity-60",
                  )}
                >
                  <span className="flex items-center justify-between gap-1">
                    <span className="text-xs font-semibold text-muted">Day {d.day}</span>
                    {d.rare && <Badge tone="money">Rare</Badge>}
                  </span>
                  <span className="text-sm font-medium text-text">{parts[0]}</span>
                  {parts.slice(1).map((p) => (
                    <span key={p} className="text-xs text-text-2">
                      + {p}
                    </span>
                  ))}
                  {d.look && <span className="text-xs text-muted">Owners get {format.number(d.dupeGems)} gems</span>}
                  <span className="mt-auto pt-1 text-xs text-muted tabular">{off ? `Not in ${monthName(c.month).split(" ")[0]}` : `${format.short(d.reached)} reached`}</span>
                </button>
              </li>
            );
          })}
        </ul>
      </Section>
    </div>
  );
}

function DayDialog({ day, c, onClose }: { day: CalendarDay; c: Calendar; onClose: () => void }) {
  const [coins, setCoins] = React.useState(str(day.coins));
  const [gems, setGems] = React.useState(str(day.gems));
  const [item, setItem] = React.useState(day.item ?? "");
  const [qty, setQty] = React.useState(str(day.qty || 1));
  const [look, setLook] = React.useState(day.look ?? "");
  const [dupe, setDupe] = React.useState(str(day.dupeGems));
  const [rare, setRare] = React.useState(day.rare);
  const [reason, setReason] = React.useState("");
  const empty = !(toInt(coins) ?? 0) && !(toInt(gems) ?? 0) && !item && !look;
  const save = useAction(
    () =>
      rpc("admin_calendar_day_save", {
        p_day: day.day,
        p: { coins: toInt(coins) ?? 0, gems: toInt(gems) ?? 0, item: item || null, qty: item ? (toInt(qty) ?? 1) : undefined, look: look || null, dupeGems: look ? (toInt(dupe) ?? 0) : 0, rare },
        p_reason: reason || null,
      }),
    { success: `Day ${day.day} saved`, invalidate: [KEY], onSuccess: onClose },
  );
  return (
    <EditDialog
      title={`Day ${day.day}`}
      description="Everything on this day is given together. Leave a box at 0 to give none."
      onClose={onClose}
      onSave={() => save.mutate()}
      saving={save.isPending}
      canSave={!empty}
      reason={reason}
      onReason={setReason}
    >
      <div className="grid grid-cols-2 gap-3">
        <Field label="Coins">
          <NumInput value={coins} onChange={setCoins} max={1000000} placeholder="0" autoFocus />
        </Field>
        <Field label="Gems">
          <NumInput value={gems} onChange={setGems} max={100000} placeholder="0" />
        </Field>
        <Field label="Item" optional>
          <NativeSelect value={item} onChange={(e) => setItem(e.target.value)}>
            <option value="">None</option>
            {c.items.map((i) => (
              <option key={i} value={i}>
                {itemName(i)}
              </option>
            ))}
          </NativeSelect>
        </Field>
        <Field label="How many">
          <NumInput value={qty} onChange={setQty} min={1} max={20} disabled={!item} />
        </Field>
        <Field label="Look" optional hint="Unlocks a shop look for free.">
          <NativeSelect value={look} onChange={(e) => setLook(e.target.value)}>
            <option value="">None</option>
            {c.looks.map((l) => (
              <option key={l} value={l}>
                {lookLabel(l)}
              </option>
            ))}
          </NativeSelect>
        </Field>
        <Field label="Gems if they own it" hint="Given instead of the look.">
          <NumInput value={dupe} onChange={setDupe} max={100000} placeholder="0" disabled={!look} />
        </Field>
      </div>
      <label className="flex items-center justify-between gap-3 rounded-lg border border-line px-3 py-2.5 text-sm">
        <span>
          <span className="font-medium text-text">Rare day</span>
          <span className="block text-xs text-muted">Shown in gold with a Rare tag in the game.</span>
        </span>
        <Switch checked={rare} onCheckedChange={setRare} />
      </label>
      {empty && <p className="text-sm text-bad">Each day needs a reward: coins, gems, an item or a look.</p>}
    </EditDialog>
  );
}
