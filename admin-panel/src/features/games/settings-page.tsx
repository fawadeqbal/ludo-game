"use client";

import { Plus, Trash2 } from "lucide-react";
import * as React from "react";

import { Time } from "@/components/common/bits";
import { useConfirm } from "@/components/common/confirm";
import { ErrorState, PageHeader } from "@/components/common/page";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardBody, CardHeader } from "@/components/ui/card";
import { Skeleton, Switch, Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/controls";
import { Field } from "@/components/ui/field";
import { Input, NativeSelect } from "@/components/ui/input";
import { useCan } from "@/features/auth/session";
import { useAction } from "@/hooks/use-action";
import { rpc } from "@/lib/api/client";
import { P } from "@/lib/permissions";

import { gameKeys, lookFor, MODES, NO_MATCHMAKING, parseCoins, RULE_FIELDS, shortCoins, useGameSettings, useTableLooks, type GameSettings, type GameTable, type Mode, type Rules, type TableLook } from "./api";
import { TableLooksCard } from "./looks-card";

/**
 * Each game's ways to play, coin tables and quick match and ranked rules. The game reads them when it opens and
 * every few minutes, and the database refuses a hidden way to play or a closed table, so changes work at once.
 */
export function GamesPage() {
  const q = useGameSettings();
  const looks = useTableLooks().data ?? [];
  const can = useCan();
  return (
    <div>
      <PageHeader
        title="Games and tables"
        description="Name and colour the coin tables once for every game, then show or hide each game in Friends' rooms, Quick match, Ranked, Vs computer and Tournaments. Add, open or close coin tables and tournament entry fees, and set the rules of quick match and ranked. Changes reach players within a few minutes, and games already being played keep what they started with."
      />
      {q.error ? (
        <ErrorState error={q.error} onRetry={() => void q.refetch()} />
      ) : !q.data ? (
        <Skeleton className="h-96" />
      ) : (
        <div className="space-y-5">
        <TableLooksCard games={q.data} canEdit={can(P.OpsSettings)} />
        <Tabs defaultValue={q.data[0]?.game}>
          <TabsList>
            {q.data.map((g) => (
              <TabsTrigger key={g.game} value={g.game}>
                {g.title}
              </TabsTrigger>
            ))}
          </TabsList>
          <div className="pt-4">
            {q.data.map((g) => (
              <TabsContent key={g.game} value={g.game}>
                <GameForm key={g.updatedAt} g={g} canEdit={can(P.OpsSettings)} looks={looks} />
              </TabsContent>
            ))}
          </div>
        </Tabs>
        </div>
      )}
    </div>
  );
}

const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

function GameForm({ g, canEdit, looks }: { g: GameSettings; canEdit: boolean; looks: TableLook[] }) {
  const confirm = useConfirm();
  const [modes, setModes] = React.useState(g.modes);
  const [free, setFree] = React.useState(g.free);
  const [tables, setTables] = React.useState<GameTable[]>(g.tables);
  const [quick, setQuick] = React.useState<Rules>(g.quickRules);
  const [ranked, setRanked] = React.useState<Rules>(g.rankedRules);
  const [tfree, setTfree] = React.useState(g.tfree ?? true);
  const [tfees, setTfees] = React.useState<GameTable[]>(g.tfees ?? []);
  const noMatch = NO_MATCHMAKING.has(g.game);
  const dirty = !same(modes, g.modes) || free !== g.free || !same(tables, g.tables) || !same(quick, g.quickRules) || !same(ranked, g.rankedRules) || tfree !== (g.tfree ?? true) || !same(tfees, g.tfees ?? []);
  const reset = () => {
    setModes(g.modes);
    setFree(g.free);
    setTables(g.tables);
    setQuick(g.quickRules);
    setRanked(g.rankedRules);
    setTfree(g.tfree ?? true);
    setTfees(g.tfees ?? []);
  };
  const p = { modes, free, tables, quickRules: quick, rankedRules: ranked, tfree, tfees };
  const feesOpen = tfree || tfees.some((t) => t.on);
  const save = useAction((reason: string | null) => rpc<GameSettings[]>("admin_game_settings_save", { p_game: g.game, p, p_reason: reason }), {
    success: `${g.title} saved`,
    invalidate: [gameKeys.all],
  });
  // Hiding a way to play or closing a table stops players: ask why, for the audit log.
  const closes = MODES.some((m) => g.modes[m.key] && !modes[m.key]) || (g.free && !free) || g.tables.some((t) => t.on && !tables.find((x) => x.coins === t.coins)?.on)
    || ((g.tfree ?? true) && !tfree) || (g.tfees ?? []).some((t) => t.on && !tfees.find((x) => x.coins === t.coins)?.on);
  const onSave = () =>
    closes
      ? void confirm({
          title: `Save ${g.title}?`,
          description: "Players can't start what you hid or closed. Games already being played carry on.",
          confirmLabel: "Save",
          reason: { placeholder: "e.g. Too few players at the 5M table" },
          action: ({ reason }) => save.mutateAsync(reason || null),
        })
      : save.mutate(null);
  return (
    <div className="grid gap-5 xl:grid-cols-[1fr_360px]">
      <div className="space-y-5">
        <Card>
          <CardHeader title="Ways to play" description="A hidden way to play loses its button in the game, and the database refuses new games of it." />
          <ul className="divide-y divide-line">
            {MODES.map((m) => {
              const locked = noMatch && (m.key === "quick" || m.key === "ranked");
              return (
                <li key={m.key} className="flex items-start gap-3 px-4 py-3">
                  <span className="min-w-0 flex-1">
                    <span className="flex items-center gap-2 text-sm font-medium text-text">
                      {m.label}
                      {!modes[m.key] && <Badge tone="warn">{locked ? "Not yet" : "Hidden"}</Badge>}
                    </span>
                    <span className="mt-0.5 block text-xs text-muted">{locked ? `${g.title} has no ${m.label.toLowerCase()} yet.` : m.help}</span>
                  </span>
                  <Switch
                    checked={modes[m.key]}
                    disabled={!canEdit || locked}
                    aria-label={`${m.label} shown`}
                    onCheckedChange={(on) => setModes({ ...modes, [m.key]: on } as Record<Mode, boolean>)}
                  />
                </li>
              );
            })}
          </ul>
        </Card>
        {!noMatch && (
          <CoinListCard
            title="Tables"
            description={`${tables.filter((t) => t.on).length} coin table${tables.filter((t) => t.on).length === 1 ? "" : "s"} open${free ? ", and the free table" : ""}. The winner of a 2-player table takes twice the entry. Players only see tables that are open.`}
            freeLabel="Free table"
            freeHelp="No entry. A win pays 25 coins."
            free={free}
            setFree={setFree}
            list={tables}
            setList={setTables}
            use={g.tableUse}
            countLabel={(n) => `${n} room${n === 1 ? "" : "s"} now`}
            rowText={(c) => `Entry ${c.toLocaleString("en-US")} · Win ${(c * 2).toLocaleString("en-US")}`}
            noun="table"
            canEdit={canEdit}
            looks={looks}
          />
        )}
        <CoinListCard
          title="Tournament entry fees"
          description={`What an organiser can pick when they make a ${g.title} tournament. ${tfees.filter((t) => t.on).length} fee${tfees.filter((t) => t.on).length === 1 ? "" : "s"} open${tfree ? ", and free tournaments" : ""}. A tournament with a closed fee can't be drawn until the organiser picks another. The prize split is on the Seasons page.`}
          freeLabel="Free tournaments"
          freeHelp="No entry fee. The champion still gets the champion gems."
          free={tfree}
          setFree={setTfree}
          list={tfees}
          setList={setTfees}
          use={g.feeUse ?? {}}
          countLabel={(n) => `${n} tournament${n === 1 ? "" : "s"} now`}
          rowText={(c) => `Every player pays ${c.toLocaleString("en-US")} to join`}
          noun="entry fee"
          canEdit={canEdit}
          looks={looks}
          warning={feesOpen ? undefined : "Keep free tournaments or at least one entry fee open."}
        />
        {!noMatch && (
          <div className="grid gap-5 lg:grid-cols-2">
            <RulesCard title="Quick match rules" description="Everyone at the free and coin tables plays these." game={g.game} rules={quick} setRules={setQuick} canEdit={canEdit} />
            <RulesCard title="Ranked rules" description="Every ranked match plays these. Never gem re-rolls." game={g.game} rules={ranked} setRules={setRanked} canEdit={canEdit} ranked />
          </div>
        )}
      </div>
      <aside className="space-y-3">
        <Card className="xl:sticky xl:top-4">
          <CardHeader title={dirty ? "Unsaved changes" : "Saved"} description={dirty ? "Nothing reaches players until you save." : "This is what players have now."} />
          <CardBody className="space-y-3 text-sm text-text-2">
            {canEdit && (
              <div className="flex gap-2">
                <Button variant="primary" disabled={!dirty || !feesOpen} loading={save.isPending} onClick={onSave}>
                  Save {g.title}
                </Button>
                <Button variant="ghost" disabled={!dirty || save.isPending} onClick={reset}>
                  Undo changes
                </Button>
              </div>
            )}
            {g.game === "snakes" && <p>Players still pick the Easy, Medium or Hard board for quick match and ranked. These rules set everything else.</p>}
            {g.updatedBy && (
              <p className="text-xs text-muted">
                Last changed by {g.updatedBy}, <Time iso={g.updatedAt} />.
              </p>
            )}
          </CardBody>
        </Card>
      </aside>
    </div>
  );
}

function CoinListCard({
  title,
  description,
  freeLabel,
  freeHelp,
  free,
  setFree,
  list,
  setList,
  use,
  countLabel,
  rowText,
  noun,
  canEdit,
  warning,
  looks,
}: {
  title: string;
  description: string;
  freeLabel: string;
  freeHelp: string;
  free: boolean;
  setFree: (v: boolean) => void;
  list: GameTable[];
  setList: (t: GameTable[]) => void;
  use: Record<string, number>;
  countLabel: (n: number) => string;
  rowText: (coins: number) => string;
  noun: string;
  canEdit: boolean;
  warning?: string;
  looks: TableLook[];
}) {
  const [raw, setRaw] = React.useState("");
  const amount = parseCoins(raw);
  const twice = amount != null && list.some((t) => t.coins === amount);
  const add = () => {
    if (amount == null || twice) return;
    setList([...list, { coins: amount, on: true }].sort((a, b) => a.coins - b.coins));
    setRaw("");
  };
  return (
    <Card>
      <CardHeader title={title} description={description} />
      {warning && <p className="px-4 pb-2 text-sm font-medium text-bad">{warning}</p>}
      <ul className="divide-y divide-line">
        <li className="flex items-center gap-3 px-4 py-3">
          <span className="min-w-0 flex-1">
            <span className="flex items-center gap-2 text-sm font-medium text-text">
              {freeLabel} {!free && <Badge tone="warn">Closed</Badge>}
            </span>
            <span className="mt-0.5 block text-xs text-muted">{freeHelp}</span>
          </span>
          <Switch checked={free} disabled={!canEdit} aria-label={`${freeLabel} open`} onCheckedChange={setFree} />
        </li>
        {list.map((t) => {
          const busy = use[String(t.coins)] ?? 0;
          const look = lookFor(looks, t.coins);
          return (
            <li key={t.coins} className="flex items-center gap-3 px-4 py-3">
              <span className="w-16 font-mono text-sm font-semibold text-text tabular-nums">{shortCoins(t.coins)}</span>
              {look && (
                <span
                  className="inline-flex shrink-0 items-center gap-1 rounded-full px-2 py-0.5 text-xs font-semibold text-white"
                  style={{ background: `linear-gradient(160deg, ${look.c1}, ${look.c2})` }}
                  title="The named table this wears. Change it under Table names and looks."
                >
                  {look.icon} {look.name}
                </span>
              )}
              <span className="min-w-0 flex-1 text-xs text-muted">
                {rowText(t.coins)}
                {busy > 0 && (
                  <Badge tone="info" className="ml-2">
                    {countLabel(busy)}
                  </Badge>
                )}
                {!t.on && (
                  <Badge tone="warn" className="ml-2">
                    Closed
                  </Badge>
                )}
              </span>
              <Switch checked={t.on} disabled={!canEdit} aria-label={`${shortCoins(t.coins)} ${noun} open`} onCheckedChange={(on) => setList(list.map((x) => (x.coins === t.coins ? { ...x, on } : x)))} />
              {canEdit && (
                <Button variant="danger-ghost" size="icon-sm" aria-label={`Remove the ${shortCoins(t.coins)} ${noun}`} onClick={() => setList(list.filter((x) => x.coins !== t.coins))}>
                  <Trash2 />
                </Button>
              )}
            </li>
          );
        })}
      </ul>
      {canEdit && (
        <CardBody className="border-t border-line">
          <form
            className="flex items-end gap-2"
            onSubmit={(e) => {
              e.preventDefault();
              add();
            }}
          >
            <Field label={`Add ${noun === "entry fee" ? "an" : "a"} ${noun}`} className="flex-1" hint={raw && amount == null ? "Type a whole amount of 1 coin or more, like 2500, 50k, 2m or 5b." : twice ? `That ${noun} is already in the list.` : amount ? `${amount.toLocaleString("en-US")} coins` : "Type the amount, like 2500, 50k, 2m or 5b."}>
              <Input value={raw} onChange={(e) => setRaw(e.target.value)} placeholder="50k" inputMode="decimal" />
            </Field>
            <Button type="submit" disabled={amount == null || twice || list.length >= 20}>
              <Plus /> Add
            </Button>
          </form>
        </CardBody>
      )}
    </Card>
  );
}

function RulesCard({ title, description, game, rules, setRules, canEdit, ranked }: { title: string; description: string; game: string; rules: Rules; setRules: (r: Rules) => void; canEdit: boolean; ranked?: boolean }) {
  const fields = (RULE_FIELDS[game] ?? []).filter((f) => !(ranked && f.quickOnly));
  return (
    <Card>
      <CardHeader title={title} description={description} />
      <CardBody className="grid gap-3">
        {fields.map((f) => {
          const cur = rules[f.key] ?? (f.key === "reroll" ? 0 : undefined);
          const idx = f.options.findIndex((o) => o.value === cur);
          return (
            <Field key={f.key} label={f.label}>
              <NativeSelect
                value={idx < 0 ? "" : String(idx)}
                disabled={!canEdit}
                onChange={(e) => {
                  const o = f.options[Number(e.target.value)];
                  if (o) setRules({ ...rules, [f.key]: o.value });
                }}
              >
                {idx < 0 && <option value="">{String(cur ?? "—")}</option>}
                {f.options.map((o, i) => (
                  <option key={String(o.value)} value={String(i)}>
                    {o.label}
                  </option>
                ))}
              </NativeSelect>
            </Field>
          );
        })}
      </CardBody>
    </Card>
  );
}
