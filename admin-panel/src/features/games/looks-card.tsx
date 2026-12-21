"use client";

import { Plus, Trash2 } from "lucide-react";
import * as React from "react";

import { Time } from "@/components/common/bits";
import { useConfirm } from "@/components/common/confirm";
import { ErrorState } from "@/components/common/page";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardBody, CardHeader } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/controls";
import { Field } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { useAction } from "@/hooks/use-action";
import { rpc } from "@/lib/api/client";

import { HEX, MAX_COINS, looksInUse, looksKeys, looksProblem, parseCoins, shortCoins, useTableLooks, type GameSettings, type TableLook } from "./api";

/** Emblems staff can pick with one tap. Any one emoji can be typed instead. */
const EMBLEMS = ["☕", "⚓", "🏮", "🏛️", "🌹", "🌆", "💎", "🏰", "🏆", "💠", "👑", "🐉", "🎲", "⭐", "🔥", "🦁", "🌙", "🚀"];
/** Colour pairs for a new table, in turn. */
const STARTS: [string, string][] = [["#ff7a59", "#9c2a10"], ["#5ad1c4", "#14605a"], ["#c08bff", "#4b1f8c"], ["#ffd35a", "#9a6408"], ["#6fa8ff", "#1f3f99"]];

type Row = TableLook & { key: string; raw: string };
const toRows = (l: TableLook[]): Row[] => [...l].sort((a, b) => a.coins - b.coins).map((x) => ({ ...x, key: String(x.coins), raw: String(x.coins) }));
const clean = (rows: Row[]): TableLook[] =>
  rows.map((r) => ({ coins: parseCoins(r.raw) ?? NaN, name: r.name.trim().replace(/\s+/g, " "), tagline: r.tagline.trim(), c1: r.c1.toLowerCase(), c2: r.c2.toLowerCase(), icon: r.icon.trim() }));
const same = (a: TableLook[], b: TableLook[]) => {
  const k = (l: TableLook[]) => JSON.stringify([...l].sort((x, y) => x.coins - y.coins).map((x) => [x.coins, x.name, x.tagline, x.c1, x.c2, x.icon]));
  return k(a) === k(b);
};

/**
 * One set of named tables for the whole game: Quick match, New room, the room lobby, tournament fees and the find-a-player screen.
 * Each name starts at an entry, and every coin table from there up to the next name wears it, in every game.
 */
export function TableLooksCard({ games, canEdit }: { games: GameSettings[]; canEdit: boolean }) {
  const q = useTableLooks();
  if (q.error) return <ErrorState error={q.error} onRetry={() => void q.refetch()} />;
  if (!q.data) return <Skeleton className="h-64" />;
  const last = q.data.reduce<TableLook | null>((a, l) => (l.updatedAt && (!a?.updatedAt || l.updatedAt > a.updatedAt) ? l : a), null);
  return <LooksForm key={last?.updatedAt ?? "x"} saved={q.data} games={games} canEdit={canEdit} last={last} />;
}

function LooksForm({ saved, games, canEdit, last }: { saved: TableLook[]; games: GameSettings[]; canEdit: boolean; last: TableLook | null }) {
  const confirm = useConfirm();
  const [rows, setRows] = React.useState<Row[]>(() => toRows(saved));
  const list = clean(rows);
  const badAmount = rows.find((r) => parseCoins(r.raw) == null);
  const problem = badAmount ? `Type an entry of 1 coin or more for ${badAmount.name || "the new table"}, like 2500, 50k, 2m or 5b.` : looksProblem(list);
  const dirty = !same(list, saved);
  const { use, twins } = looksInUse(problem ? saved : list, games);
  const set = (key: string, patch: Partial<Row>) => setRows((rs) => rs.map((r) => (r.key === key ? { ...r, ...patch } : r)));
  const save = useAction((reason: string | null) => rpc<TableLook[]>("admin_table_looks_save", { p: list, p_reason: reason }), {
    success: "Table names and looks saved",
    invalidate: [looksKeys.all],
  });
  const removed = saved.filter((s) => !list.some((l) => l.coins === s.coins));
  const onSave = () =>
    removed.length
      ? void confirm({
          title: "Save the table names?",
          description: `${removed.map((r) => r.name).join(", ")} will be removed. Their tables take the name below them.`,
          confirmLabel: "Save",
          reason: { placeholder: "e.g. Merged two small tables" },
          action: ({ reason }) => save.mutateAsync(reason || null),
        })
      : save.mutate(null);
  const add = () => {
    const top = Math.max(0, ...list.map((l) => (Number.isFinite(l.coins) ? l.coins : 0)));
    const coins = Math.min(MAX_COINS, top ? top * 2 : 100);
    const [c1, c2] = STARTS[rows.length % STARTS.length];
    const key = `new-${Date.now()}`;
    setRows([...rows, { key, raw: String(coins), coins, name: "", tagline: "", c1, c2, icon: "⭐" }]);
  };
  return (
    <Card>
      <CardHeader
        title="Table names and looks"
        description="One set of named tables for every game: Quick match, New room, the room lobby, tournament entry fees and the find-a-player screen. Each name starts at an entry, and every coin table from there up to the next name wears it. Players see changes within a few minutes."
      />
      {twins.length > 0 && (
        <div className="space-y-1 px-4 pb-2 text-sm text-warn">
          {twins.slice(0, 4).map((t) => (
            <p key={t}>{t} Add a named table at the bigger one to tell them apart.</p>
          ))}
        </div>
      )}
      <ul className="divide-y divide-line">
        {rows.map((r) => {
          const shown = use.get(parseCoins(r.raw) ?? -1) ?? [];
          const amount = parseCoins(r.raw);
          return (
            <li key={r.key} className="grid gap-3 px-4 py-4 lg:grid-cols-[180px_1fr]">
              <Preview row={r} amount={amount} />
              <div className="grid gap-3">
                <div className="grid gap-3 sm:grid-cols-[110px_1fr_1.4fr]">
                  <Field label="Starts at" hint={amount ? `${amount.toLocaleString("en-US")} coins` : "Like 2500, 50k or 2m"}>
                    <Input value={r.raw} disabled={!canEdit} inputMode="decimal" onChange={(e) => set(r.key, { raw: e.target.value })} />
                  </Field>
                  <Field label="Name">
                    <Input value={r.name} disabled={!canEdit} maxLength={24} placeholder="e.g. Velvet Room" onChange={(e) => set(r.key, { name: e.target.value })} />
                  </Field>
                  <Field label="Tagline" optional>
                    <Input value={r.tagline} disabled={!canEdit} maxLength={60} placeholder="e.g. Where the regulars play" onChange={(e) => set(r.key, { tagline: e.target.value })} />
                  </Field>
                </div>
                <div className="flex flex-wrap items-end gap-3">
                  <ColourField label="Top colour" value={r.c1} disabled={!canEdit} onChange={(c1) => set(r.key, { c1 })} />
                  <ColourField label="Bottom colour" value={r.c2} disabled={!canEdit} onChange={(c2) => set(r.key, { c2 })} />
                  <Field label="Emblem" optional className="w-24">
                    <Input value={r.icon} disabled={!canEdit} maxLength={8} onChange={(e) => set(r.key, { icon: e.target.value })} />
                  </Field>
                  {canEdit && (
                    <div className="flex max-w-80 flex-wrap gap-1 pb-0.5" role="group" aria-label={`Emblems for ${r.name || "this table"}`}>
                      {EMBLEMS.map((e) => (
                        <button
                          key={e}
                          type="button"
                          aria-pressed={r.icon === e}
                          aria-label={`Emblem ${e}`}
                          className="grid size-7 place-items-center rounded-md border border-line text-base aria-pressed:border-primary aria-pressed:bg-primary-soft"
                          onClick={() => set(r.key, { icon: e })}
                        >
                          {e}
                        </button>
                      ))}
                    </div>
                  )}
                  {canEdit && (
                    <Button
                      variant="danger-ghost"
                      size="icon-sm"
                      className="ml-auto"
                      aria-label={`Remove ${r.name || "this table"}`}
                      disabled={rows.length <= 1}
                      onClick={() => setRows(rows.filter((x) => x.key !== r.key))}
                    >
                      <Trash2 />
                    </Button>
                  )}
                </div>
                <p className="text-xs text-muted">
                  {shown.length ? (
                    <>
                      Shows on:{" "}
                      {shown.map((s, i) => (
                        <Badge key={i} tone="neutral" className="mr-1">
                          {s.game} {shortCoins(s.coins)} {s.what === "fee" ? "entry fee" : "table"}
                        </Badge>
                      ))}
                    </>
                  ) : (
                    "No open table or entry fee wears this name yet. Add a table at this entry on a game below to use it."
                  )}
                </p>
              </div>
            </li>
          );
        })}
      </ul>
      <CardBody className="flex flex-wrap items-center gap-2 border-t border-line">
        {canEdit && (
          <>
            <Button variant="secondary" onClick={add} disabled={rows.length >= 40}>
              <Plus /> Add a named table
            </Button>
            <span className="flex-1" />
            <Button variant="ghost" disabled={!dirty || save.isPending} onClick={() => setRows(toRows(saved))}>
              Undo changes
            </Button>
            <Button variant="primary" disabled={!dirty || !!problem} loading={save.isPending} onClick={onSave}>
              Save table names
            </Button>
          </>
        )}
        {problem && dirty && <p className="w-full text-sm font-medium text-bad">{problem}</p>}
        {last?.updatedBy && (
          <p className="w-full text-xs text-muted">
            Last changed by {last.updatedBy}, <Time iso={last.updatedAt!} />.
          </p>
        )}
      </CardBody>
    </Card>
  );
}

function ColourField({ label, value, onChange, disabled }: { label: string; value: string; onChange: (v: string) => void; disabled: boolean }) {
  // What's typed in the code box; shown only while it isn't a full colour code yet.
  const [draft, setDraft] = React.useState<string | null>(null);
  const text = draft ?? value;
  return (
    <Field label={label} className="w-36">
      <span className="flex items-center gap-1.5">
        <input
          type="color"
          aria-label={`${label} picker`}
          value={HEX.test(value) ? value.toLowerCase() : "#000000"}
          disabled={disabled}
          onChange={(e) => onChange(e.target.value)}
          className="h-9 w-10 shrink-0 cursor-pointer rounded-md border border-line bg-transparent p-0.5 disabled:cursor-not-allowed"
        />
        <Input
          value={text}
          disabled={disabled}
          maxLength={7}
          className="font-mono"
          aria-label={`${label} code`}
          onChange={(e) => {
            const v = e.target.value.trim();
            if (HEX.test(v)) {
              setDraft(null);
              onChange(v.toLowerCase());
            } else setDraft(v);
          }}
        />
      </span>
    </Field>
  );
}

/** The card as players see it in the game: the table's colours, emblem, name, tagline and prize. */
function Preview({ row, amount }: { row: Row; amount: number | null }) {
  const ok = HEX.test(row.c1) && HEX.test(row.c2);
  return (
    <div
      className="relative grid h-fit min-h-36 justify-items-center gap-1 overflow-hidden rounded-2xl px-3 pt-3 pb-3 text-center text-white shadow-md"
      style={{ background: ok ? `linear-gradient(160deg, ${row.c1}, ${row.c2})` : "#555" }}
      aria-label={`Preview of ${row.name || "the new table"}`}
    >
      {row.icon && <span className="absolute top-2 left-2 grid size-7 place-items-center rounded-full bg-black/25 text-sm">{row.icon}</span>}
      <b className="px-6 text-base leading-tight [text-shadow:0_2px_0_rgba(0,0,0,.25)]">{row.name || "Name"}</b>
      {row.tagline && <span className="max-w-full truncate text-[11px] font-semibold opacity-90">{row.tagline}</span>}
      <span className="mt-1 text-[10px] font-bold tracking-wider uppercase opacity-90">Win</span>
      <span className="text-2xl leading-none font-bold [text-shadow:0_2px_0_rgba(0,0,0,.28)]">🪙{amount ? shortCoins(amount * 2) : "?"}</span>
      <span className="rounded-full bg-black/25 px-2.5 py-0.5 text-xs font-bold">Entry 🪙{amount ? shortCoins(amount) : "?"}</span>
    </div>
  );
}
