"use client";

import { Pencil } from "lucide-react";
import * as React from "react";

import { Coins, Gems } from "@/components/common/bits";
import { PageHeader, Section } from "@/components/common/page";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Switch } from "@/components/ui/controls";
import { Field } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Table, Td, Th, Tr } from "@/components/ui/table";
import { useAction } from "@/hooks/use-action";
import { rpc } from "@/lib/api/client";
import { challengeName, itemName } from "@/lib/catalog";
import { format } from "@/lib/format";

import { econKeys, str, toInt, type EconChallenge, type EconItem, type EconSettings } from "./api";
import { EconomyGate, EditDialog, NumInput } from "./shared";

/** What a game pays, the daily calendar, item prices and the daily challenges. */
export function RewardsPage() {
  return (
    <div>
      <PageHeader title="Rewards and prices" description="What players earn for playing and what items cost. Changes apply to the next game, claim or purchase; the game picks up new numbers within a few minutes." />
      <EconomyGate>
        {(e, canEdit) => (
          <div className="space-y-8">
            <SettingsForm key={JSON.stringify(e.settings)} settings={e.settings} canEdit={canEdit} />
            <ItemPrices items={e.items} canEdit={canEdit} />
            <Challenges challenges={e.challenges} canEdit={canEdit} />
          </div>
        )}
      </EconomyGate>
    </div>
  );
}

type SettingKey = Exclude<keyof EconSettings, "dailyCoins" | "trainingCoins" | "dailyShotCoins" | "dailyShotWeekCoins">;
type ShotKey = "dailyShotCoins" | "dailyShotWeekCoins";
const FIELDS: { key: SettingKey; label: string; hint: string; max: number; min?: number; unit?: string }[] = [
  { key: "gameCoins", label: "Coins per game", hint: "Every finished game with friends.", max: 1000 },
  { key: "winCoins", label: "Extra coins for a win", hint: "On top of the coins per game.", max: 1000 },
  { key: "allChallengesGems", label: "Gems for all 3 challenges", hint: "When the last daily challenge is done.", max: 100 },
  { key: "day7Gems", label: "Gems on day 7", hint: "With the day 7 coins of the daily calendar.", max: 1000 },
  { key: "giftCoins", label: "Free gift coins", hint: "The free gift in the store.", max: 1000 },
  { key: "giftHours", label: "Hours between gifts", hint: "How often the free gift comes back.", max: 48, min: 1 },
  { key: "dealOff", label: "Daily deal discount", hint: "Percent off the store's daily deal.", max: 90, unit: "%" },
  { key: "rerollGems", label: "Dice re-roll gems", hint: "Re-roll in Double six without the item.", max: 100 },
];

const SHOT_FIELDS: { key: ShotKey; label: string; hint: string }[] = [
  { key: "dailyShotCoins", label: "Coins for solving it", hint: "Once a day, for the first try that solves it." },
  { key: "dailyShotWeekCoins", label: "Extra coins for 7 days in a row", hint: "On top, on every seventh day in a row." },
];

const STAGES = ["Beginner", "Intermediate", "Advanced"];

function SettingsForm({ settings, canEdit }: { settings: EconSettings; canEdit: boolean }) {
  const initial = React.useMemo(() => ({ ...Object.fromEntries(FIELDS.map((f) => [f.key, String(settings[f.key])])), days: settings.dailyCoins.map(String), stages: (settings.trainingCoins ?? []).map(String) }) as Record<SettingKey, string> & { days: string[]; stages: string[] }, [settings]);
  const [v, setV] = React.useState(initial);
  // Only those the database has.
  const shotFields = SHOT_FIELDS.filter((f) => settings[f.key] !== undefined);
  const initialShot = React.useMemo(() => ({ dailyShotCoins: String(settings.dailyShotCoins ?? 0), dailyShotWeekCoins: String(settings.dailyShotWeekCoins ?? 0) }), [settings]);
  const [shot, setShot] = React.useState<Record<ShotKey, string>>(initialShot);
  const [reason, setReason] = React.useState("");

  const patch: Record<string, unknown> = {};
  for (const f of FIELDS) if (v[f.key] !== String(settings[f.key])) patch[f.key] = toInt(v[f.key]);
  if (v.days.some((d, i) => d !== String(settings.dailyCoins[i]))) patch.dailyCoins = v.days.map((d) => toInt(d));
  if (v.stages.some((c, i) => c !== String(settings.trainingCoins?.[i]))) patch.trainingCoins = v.stages.map((c) => toInt(c));
  for (const f of shotFields) if (shot[f.key] !== initialShot[f.key]) patch[f.key] = toInt(shot[f.key]);
  const changed = Object.keys(patch).length > 0;
  const blank = FIELDS.some((f) => v[f.key].trim() === "") || [...v.days, ...v.stages, ...shotFields.map((f) => shot[f.key])].some((x) => x.trim() === "");

  const save = useAction(() => rpc("admin_economy_settings_save", { p: patch, p_reason: reason || null }), {
    success: "Rewards saved",
    invalidate: [econKeys.all],
    onSuccess: () => setReason(""),
  });

  return (
    <>
      <Section title="Game rewards" description="Coins and gems paid out by the game itself.">
        <Card className="p-4">
          <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
            {FIELDS.map((f) => (
              <Field key={f.key} label={f.label} hint={f.hint}>
                <NumInput value={v[f.key]} onChange={(x) => setV((o) => ({ ...o, [f.key]: x }))} min={f.min ?? 0} max={f.max} placeholder="0" disabled={!canEdit} />
              </Field>
            ))}
          </div>
        </Card>
      </Section>
      <Section title="Daily reward calendar" description="Coins for each day of the 7-day streak. Day 7 also gives 100 XP and the day 7 gems.">
        <Card className="p-4">
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-4 lg:grid-cols-7">
            {v.days.map((d, i) => (
              <Field key={i} label={`Day ${i + 1}`}>
                <NumInput value={d} onChange={(x) => setV((o) => ({ ...o, days: o.days.map((y, j) => (j === i ? x : y)) }))} max={100000} placeholder="0" disabled={!canEdit} />
              </Field>
            ))}
          </div>
          <p className="mt-3 text-xs text-muted">A full week pays {format.number(v.days.reduce((a, d) => a + (toInt(d) ?? 0), 0))} coins.</p>
        </Card>
      </Section>
      {v.stages.length > 0 && (
        <Section title="Carrom training" description="Coins for finishing a training stage. Each player gets each prize once; who was paid already keeps what they got.">
          <Card className="p-4">
            <div className="grid gap-4 sm:grid-cols-3">
              {v.stages.map((c, i) => (
                <Field key={i} label={STAGES[i]}>
                  <NumInput value={c} onChange={(x) => setV((o) => ({ ...o, stages: o.stages.map((y, j) => (j === i ? x : y)) }))} max={100000} placeholder="0" disabled={!canEdit} />
                </Field>
              ))}
            </div>
          </Card>
        </Section>
      )}
      {shotFields.length > 0 && (
        <Section title="Daily Shot" description="Coins for the carrom shot of the day. Who solved it already today keeps what they got.">
          <Card className="p-4">
            <div className="grid gap-4 sm:grid-cols-2">
              {shotFields.map((f) => (
                <Field key={f.key} label={f.label} hint={f.hint}>
                  <NumInput value={shot[f.key]} onChange={(x) => setShot((o) => ({ ...o, [f.key]: x }))} max={100000} placeholder="0" disabled={!canEdit} />
                </Field>
              ))}
            </div>
          </Card>
        </Section>
      )}
      {canEdit && (
        <div className="sticky bottom-3 z-10 flex flex-wrap items-center justify-end gap-2 rounded-xl border border-line bg-surface/95 p-3 shadow-card backdrop-blur">
          <span className="mr-auto text-sm text-muted">{changed ? `${Object.keys(patch).length} change${Object.keys(patch).length === 1 ? "" : "s"} not saved yet` : "No changes"}</span>
          <Input value={reason} onChange={(e) => setReason(e.target.value)} maxLength={200} placeholder="Reason (optional)" className="w-56" aria-label="Reason for the audit log" />
          <Button variant="ghost" disabled={!changed} onClick={() => {
              setV(initial);
              setShot(initialShot);
            }}
          >
            Undo
          </Button>
          <Button variant="primary" disabled={!changed || blank} loading={save.isPending} onClick={() => save.mutate()}>
            Save rewards
          </Button>
        </div>
      )}
    </>
  );
}

function ItemPrices({ items, canEdit }: { items: EconItem[]; canEdit: boolean }) {
  const [edit, setEdit] = React.useState<EconItem | null>(null);
  return (
    <Section title="Item prices" description="Items players buy in the Locker. Leave a price empty to stop selling it for that currency. Boxes are priced in the store.">
      <Card>
        <Table>
          <thead>
            <tr>
              <Th>Item</Th>
              <Th className="text-right">Coins</Th>
              <Th className="text-right">Gems</Th>
              <Th className="text-right">Players hold</Th>
              {canEdit && <Th className="w-px" />}
            </tr>
          </thead>
          <tbody>
            {items.map((i) => (
              <Tr key={i.item}>
                <Td className="font-medium">{itemName(i.item)}</Td>
                <Td className="text-right">{i.coins ? <Coins value={i.coins} /> : <span className="text-muted">—</span>}</Td>
                <Td className="text-right">{i.gems ? <Gems value={i.gems} /> : <span className="text-muted">—</span>}</Td>
                <Td className="text-right tabular text-text-2">{format.short(i.held)}</Td>
                {canEdit && (
                  <Td>
                    <Button size="sm" variant="ghost" onClick={() => setEdit(i)} aria-label={`Edit ${itemName(i.item)}`}>
                      <Pencil /> Edit
                    </Button>
                  </Td>
                )}
              </Tr>
            ))}
          </tbody>
        </Table>
      </Card>
      {edit && <ItemDialog item={edit} onClose={() => setEdit(null)} />}
    </Section>
  );
}

function ItemDialog({ item, onClose }: { item: EconItem; onClose: () => void }) {
  const [coins, setCoins] = React.useState(str(item.coins));
  const [gems, setGems] = React.useState(str(item.gems));
  const [reason, setReason] = React.useState("");
  const save = useAction(() => rpc("admin_item_price_save", { p_item: item.item, p: { coins: toInt(coins), gems: toInt(gems) }, p_reason: reason || null }), {
    success: `${itemName(item.item)} price saved`,
    invalidate: [econKeys.all],
    onSuccess: onClose,
  });
  return (
    <EditDialog title={`${itemName(item.item)} price`} description="Empty means it can't be bought with that currency." onClose={onClose} onSave={() => save.mutate()} saving={save.isPending} reason={reason} onReason={setReason}>
      <div className="grid grid-cols-2 gap-3">
        <Field label="Coins">
          <NumInput value={coins} onChange={setCoins} min={1} max={100000} autoFocus />
        </Field>
        <Field label="Gems">
          <NumInput value={gems} onChange={setGems} min={1} max={10000} />
        </Field>
      </div>
    </EditDialog>
  );
}

function Challenges({ challenges, canEdit }: { challenges: EconChallenge[]; canEdit: boolean }) {
  const [edit, setEdit] = React.useState<EconChallenge | null>(null);
  const toggle = useAction((c: EconChallenge) => rpc("admin_challenge_save", { p_cid: c.cid, p: { active: !c.active } }), {
    success: "Challenge saved",
    invalidate: [econKeys.all],
  });
  const active = challenges.filter((c) => c.active).length;
  return (
    <Section title="Daily challenges" description={`Each player gets 3 a day, picked from the ones that are on (${active} now). At least 3 must stay on.`}>
      <Card>
        <Table>
          <thead>
            <tr>
              <Th>Challenge</Th>
              <Th className="text-right">Coins</Th>
              <Th className="text-right">XP</Th>
              <Th>On</Th>
              {canEdit && <Th className="w-px" />}
            </tr>
          </thead>
          <tbody>
            {challenges.map((c) => (
              <Tr key={c.cid} className={c.active ? undefined : "opacity-60"}>
                <Td className="font-medium">{challengeName(c.cid)}</Td>
                <Td className="text-right">
                  <Coins value={c.coins} />
                </Td>
                <Td className="text-right tabular">{format.number(c.xp)}</Td>
                <Td>
                  <Switch
                    checked={c.active}
                    disabled={!canEdit || toggle.isPending || (c.active && active <= 3)}
                    onCheckedChange={() => toggle.mutate(c)}
                    aria-label={`${challengeName(c.cid)} on`}
                  />
                </Td>
                {canEdit && (
                  <Td>
                    <Button size="sm" variant="ghost" onClick={() => setEdit(c)} aria-label={`Edit ${challengeName(c.cid)}`}>
                      <Pencil /> Edit
                    </Button>
                  </Td>
                )}
              </Tr>
            ))}
          </tbody>
        </Table>
      </Card>
      {edit && <ChallengeDialog challenge={edit} onClose={() => setEdit(null)} />}
    </Section>
  );
}

function ChallengeDialog({ challenge, onClose }: { challenge: EconChallenge; onClose: () => void }) {
  const [coins, setCoins] = React.useState(str(challenge.coins));
  const [xp, setXp] = React.useState(str(challenge.xp));
  const [reason, setReason] = React.useState("");
  const save = useAction(() => rpc("admin_challenge_save", { p_cid: challenge.cid, p: { coins: toInt(coins) ?? 0, xp: toInt(xp) ?? 0 }, p_reason: reason || null }), {
    success: "Challenge saved",
    invalidate: [econKeys.all],
    onSuccess: onClose,
  });
  return (
    <EditDialog title={challengeName(challenge.cid)} description="The goal is written into the game's text, so only the reward can change." onClose={onClose} onSave={() => save.mutate()} saving={save.isPending} reason={reason} onReason={setReason}>
      <div className="grid grid-cols-2 gap-3">
        <Field label="Coins">
          <NumInput value={coins} onChange={setCoins} max={100000} placeholder="0" autoFocus />
        </Field>
        <Field label="XP">
          <NumInput value={xp} onChange={setXp} max={10000} placeholder="0" />
        </Field>
      </div>
    </EditDialog>
  );
}
