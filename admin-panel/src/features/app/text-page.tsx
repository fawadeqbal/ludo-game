"use client";

import { Languages, Pencil, Plus, RotateCcw } from "lucide-react";
import * as React from "react";

import { Time } from "@/components/common/bits";
import { useConfirm } from "@/components/common/confirm";
import { PageHeader } from "@/components/common/page";
import { DataTable, type Column } from "@/components/data-table/data-table";
import { FilterBar, FilterSelect, ResetFilters, SearchInput } from "@/components/data-table/filters";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Field } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { useCan } from "@/features/auth/session";
import { EditDialog } from "@/features/economy/shared";
import { useAction } from "@/hooks/use-action";
import { useUrlState } from "@/hooks/use-url-state";
import { rpc } from "@/lib/api/client";
import { format } from "@/lib/format";
import { P } from "@/lib/permissions";

import { appKeys, useAppText, useBuiltInText, type TextOverride } from "./api";

interface Line {
  key: string;
  /** The game's own Urdu, if it has one. */
  baseUr: string | null;
  o: TextOverride | null;
}

const PAGE = 100;

/** Every line of the game with its Urdu, and the ones changed here. Changes reach players within a few minutes, without an app update. */
export function TextPage() {
  const built = useBuiltInText();
  const over = useAppText();
  const can = useCan();
  const canEdit = can(P.ContentEdit);
  const [f, setF, resetF] = useUrlState({ q: "", show: "" });
  const [edit, setEdit] = React.useState<Line | "new" | null>(null);
  const [shown, setShown] = React.useState({ k: "", n: PAGE });
  const confirm = useConfirm();
  const reset = useAction((l: Line) => rpc("admin_app_text_save", { p_key: l.key, p_en: null, p_ur: null }), { success: "Back to the game's own words", invalidate: [appKeys.text] });

  const lines = React.useMemo(() => {
    const map = new Map<string, Line>();
    for (const b of built.data ?? []) map.set(b.en, { key: b.en, baseUr: b.ur, o: null });
    for (const o of over.data ?? []) map.set(o.key, { key: o.key, baseUr: map.get(o.key)?.baseUr ?? null, o });
    return [...map.values()];
  }, [built.data, over.data]);
  const q = f.q.trim().toLowerCase();
  const rows = lines
    .filter((l) => (f.show === "changed" ? !!l.o : f.show === "noUrdu" ? !l.baseUr && !l.o?.ur : true))
    .filter((l) => !q || [l.key, l.baseUr, l.o?.en, l.o?.ur].some((s) => s?.toLowerCase().includes(q)))
    .sort((a, b) => Number(!!b.o) - Number(!!a.o) || (b.o?.updatedAt ?? "").localeCompare(a.o?.updatedAt ?? ""));
  const fkey = JSON.stringify(f);
  const n = shown.k === fkey ? shown.n : PAGE;
  const changed = (over.data ?? []).length;

  const columns: Column<Line>[] = [
    {
      id: "en",
      header: "English",
      className: "min-w-56",
      cell: (l) => (
        <span className="block max-w-md">
          {l.o?.en ? (
            <>
              <span className="block text-text">{l.o.en}</span>
              <span className="block text-xs text-muted line-through">{l.key}</span>
            </>
          ) : (
            <span className="text-text">{l.key}</span>
          )}
        </span>
      ),
    },
    {
      id: "ur",
      header: "Urdu",
      className: "min-w-48",
      cell: (l) => (
        <span dir="rtl" className="block max-w-md text-right">
          {l.o?.ur ? (
            <>
              <span className="block text-text">{l.o.ur}</span>
              {l.baseUr && <span className="block text-xs text-muted line-through">{l.baseUr}</span>}
            </>
          ) : l.baseUr ? (
            <span className="text-text-2">{l.baseUr}</span>
          ) : (
            <span dir="ltr" className="text-xs text-muted">
              Shows in English
            </span>
          )}
        </span>
      ),
    },
    { id: "state", header: "", className: "w-px", cell: (l) => (l.o ? <Badge tone="primary">Changed</Badge> : null) },
    {
      id: "when",
      header: "Changed",
      className: "hidden lg:table-cell whitespace-nowrap",
      cell: (l) => (l.o ? <span className="text-xs text-text-2"><Time iso={l.o.updatedAt} />{l.o.updatedBy ? ` by ${l.o.updatedBy}` : ""}</span> : null),
    },
    ...(canEdit
      ? [
          {
            id: "act",
            header: "",
            className: "w-px whitespace-nowrap",
            cell: (l: Line) => (
              <span className="flex gap-1">
                <Button size="sm" variant="ghost" onClick={() => setEdit(l)} aria-label={`Edit ${l.key}`}>
                  <Pencil /> Edit
                </Button>
                {l.o && (
                  <Button
                    size="sm"
                    variant="ghost"
                    aria-label={`Undo the change to ${l.key}`}
                    title="Put back the game's own words"
                    disabled={reset.isPending}
                    onClick={() =>
                      void confirm({ title: "Put back the game's own words?", description: `"${l.key}"${l.baseUr ? ` and "${l.baseUr}"` : ""} show again.`, confirmLabel: "Put back" }).then((ok) => ok && reset.mutate(l))
                    }
                  >
                    <RotateCcw />
                  </Button>
                )}
              </span>
            ),
          },
        ]
      : []),
  ];

  return (
    <div>
      <PageHeader
        title="App text"
        description={`Change any words in the game, in English or Urdu, without an app update. Players see the change within a few minutes. ${changed ? `${format.number(changed)} ${changed === 1 ? "line" : "lines"} changed.` : ""}`}
        actions={
          canEdit && (
            <Button variant="ghost" onClick={() => setEdit("new")}>
              <Plus /> Line not in the list
            </Button>
          )
        }
      />
      <DataTable
        columns={columns}
        rows={rows.slice(0, n)}
        getRowId={(l) => l.key}
        loading={built.isLoading || over.isLoading}
        error={over.error}
        onRetry={() => void over.refetch()}
        hasMore={rows.length > n}
        onLoadMore={() => setShown({ k: fkey, n: n + PAGE })}
        empty={{ icon: Languages, title: q || f.show ? "No lines match" : "No lines yet", description: built.error ? "The game's own words couldn't be read. Changed lines still show here." : undefined }}
        toolbar={
          <FilterBar end={<span className="text-xs text-muted tabular">{format.number(rows.length)} lines</span>}>
            <SearchInput value={f.q} onChange={(v) => setF({ q: v })} placeholder="English or Urdu words" />
            <FilterSelect
              label="Showing"
              value={f.show}
              onChange={(v) => setF({ show: v })}
              options={[
                { value: "changed", label: "Changed here" },
                { value: "noUrdu", label: "No Urdu yet" },
              ]}
            />
            <ResetFilters show={!!f.q || !!f.show} onReset={resetF} />
          </FilterBar>
        }
      />
      {edit && <TextDialog line={edit === "new" ? null : edit} known={lines} onClose={() => setEdit(null)} />}
    </div>
  );
}

function TextDialog({ line, known, onClose }: { line: Line | null; known: Line[]; onClose: () => void }) {
  const [key, setKey] = React.useState(line?.key ?? "");
  const [en, setEn] = React.useState(line?.o?.en ?? "");
  const [ur, setUr] = React.useState(line?.o?.ur ?? "");
  const [reason, setReason] = React.useState("");
  const k = key.trim();
  const existing = !line ? known.find((l) => l.key === k) : null;
  const save = useAction(() => rpc("admin_app_text_save", { p_key: k, p_en: en.trim() || null, p_ur: ur.trim() || null, p_reason: reason || null }), {
    success: en.trim() || ur.trim() ? "Saved. Players see it within a few minutes." : "Back to the game's own words",
    invalidate: [appKeys.text],
    onSuccess: onClose,
  });
  return (
    <EditDialog
      size="lg"
      title={line ? "Change these words" : "Change a line not in the list"}
      description={line ? "Leave a box empty to keep the game's own words." : "For words the list doesn't have, like a message that pops up. Type them exactly as the game shows them in English."}
      onClose={onClose}
      onSave={() => save.mutate()}
      saving={save.isPending}
      canSave={k.length > 0 && (!!line?.o || !!en.trim() || !!ur.trim())}
      reason={reason}
      onReason={setReason}
    >
      {line ? (
        <div className="rounded-lg bg-surface-2 px-3 py-2">
          <p className="text-xs text-muted">The game says</p>
          <p className="text-sm text-text">{line.key}</p>
          {line.baseUr && (
            <p dir="rtl" className="mt-1 text-right text-sm text-text-2">
              {line.baseUr}
            </p>
          )}
        </div>
      ) : (
        <Field label="English words in the game, exactly" error={existing ? "This line is already in the list. Edit it there." : undefined}>
          <Input value={key} onChange={(e) => setKey(e.target.value)} maxLength={300} placeholder="e.g. Thanks. We'll look into it." autoFocus />
        </Field>
      )}
      <Field label="New English" optional hint="Players who use the game in English see this instead.">
        <Input value={en} onChange={(e) => setEn(e.target.value)} maxLength={300} placeholder={line?.key ?? ""} />
      </Field>
      <Field label="Urdu" optional hint={line?.baseUr ? "Replaces the game's own Urdu." : "The game has no Urdu for this yet, so Urdu players see it in English."}>
        <Input dir="rtl" value={ur} onChange={(e) => setUr(e.target.value)} maxLength={300} placeholder={line?.baseUr ?? ""} className="text-right" />
      </Field>
      <p className="text-xs text-muted">Words that show a number or a name, like a score or a player name, cannot be changed here.</p>
    </EditDialog>
  );
}
