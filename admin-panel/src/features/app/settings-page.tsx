"use client";

import { useQueryClient } from "@tanstack/react-query";
import { Construction, Power } from "lucide-react";
import * as React from "react";
import { toast } from "sonner";

import { Time } from "@/components/common/bits";
import { useConfirm } from "@/components/common/confirm";
import { ErrorState, PageHeader, Section } from "@/components/common/page";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardBody, CardHeader } from "@/components/ui/card";
import { Skeleton, Switch } from "@/components/ui/controls";
import { Field } from "@/components/ui/field";
import { Input, Textarea } from "@/components/ui/input";
import { useCan } from "@/features/auth/session";
import { useAction } from "@/hooks/use-action";
import { rpc } from "@/lib/api/client";
import { P } from "@/lib/permissions";

import { appKeys, FEATURE_HELP, fromLocalInput, toLocalInput, useAppControl, type AppControl } from "./api";

/** Feature switches and maintenance mode. The game checks them when it opens and every few minutes. */
export function SettingsPage() {
  const q = useAppControl();
  const can = useCan();
  const canEdit = can(P.OpsSettings);
  return (
    <div>
      <PageHeader
        title="Switches and maintenance"
        description="Turn parts of the game off and on, or close the whole game for a while. Players see the change within a few minutes, or at once when they open the game."
      />
      {q.error ? <ErrorState error={q.error} onRetry={() => void q.refetch()} /> : !q.data ? <Skeleton className="h-96" /> : <Body c={q.data} canEdit={canEdit} />}
    </div>
  );
}

function Body({ c, canEdit }: { c: AppControl; canEdit: boolean }) {
  const confirm = useConfirm();
  const save = (p: Record<string, unknown>, reason: string | null) => rpc<AppControl>("admin_app_control_save", { p, p_reason: reason });
  const qc = useQueryClient();
  const flip = useAction((f: { key: string; on: boolean }) => save({ features: { [f.key]: f.on } }, null), {
    success: "Switched on",
    invalidate: [appKeys.control],
  });
  const off = c.features.filter((f) => !f.on).length;
  return (
    <div className="grid gap-5 xl:grid-cols-[1fr_380px]">
      <div className="space-y-5">
        <MaintenanceCard c={c} canEdit={canEdit} />
        <Section title="Features" description={off ? `${off} switched off. Everything already under way carries on; only new things are stopped.` : "Everything is on."}>
          <Card>
            <ul className="divide-y divide-line">
              {c.features.map((f) => (
                <li key={f.key} className="flex items-start gap-3 px-4 py-3">
                  <span className="min-w-0 flex-1">
                    <span className="flex items-center gap-2 text-sm font-medium text-text">
                      {f.name}
                      {!f.on && <Badge tone="warn">Off</Badge>}
                    </span>
                    <span className="mt-0.5 block text-xs text-muted">{FEATURE_HELP[f.key] ?? ""}</span>
                  </span>
                  <Switch
                    checked={f.on}
                    disabled={!canEdit || flip.isPending}
                    aria-label={`${f.name} on`}
                    onCheckedChange={(on) =>
                      on
                        ? flip.mutate({ key: f.key, on })
                        : void confirm({
                            title: `Switch ${f.name} off?`,
                            description: FEATURE_HELP[f.key],
                            confirmLabel: "Switch off",
                            tone: "danger",
                            reason: { placeholder: "e.g. Fixing a bug in tournaments" },
                            action: async ({ reason }) => {
                              await save({ features: { [f.key]: false } }, reason || null);
                              toast.success(`${f.name} switched off`);
                              await qc.invalidateQueries({ queryKey: appKeys.control });
                            },
                          })
                    }
                  />
                </li>
              ))}
            </ul>
          </Card>
        </Section>
      </div>
      <aside className="space-y-3 text-sm text-text-2">
        <Card>
          <CardHeader title="How it works" />
          <CardBody className="space-y-2 text-sm text-text-2">
            <p>A switch that is off hides its buttons in the game, and the database refuses anything new for it, so an old copy of the app cannot get round it.</p>
            <p>Maintenance mode shows your message to every player. You and other staff still get in, so you can check things before you open it again.</p>
            {c.updatedBy && (
              <p className="text-xs text-muted">
                Last changed by {c.updatedBy}, <Time iso={c.updatedAt} />.
              </p>
            )}
          </CardBody>
        </Card>
      </aside>
    </div>
  );
}

function MaintenanceCard({ c, canEdit }: { c: AppControl; canEdit: boolean }) {
  const confirm = useConfirm();
  const qc = useQueryClient();
  const [title, setTitle] = React.useState(c.maintenanceTitle);
  const [msg, setMsg] = React.useState(c.maintenanceMessage);
  const [until, setUntil] = React.useState(toLocalInput(c.maintenanceUntil));
  const dirty = title !== c.maintenanceTitle || msg !== c.maintenanceMessage || (fromLocalInput(until) ?? null) !== (c.maintenanceUntil ? new Date(c.maintenanceUntil).toISOString() : null);
  const ok = title.trim().length > 0 && title.trim().length <= 60 && msg.trim().length > 0 && msg.trim().length <= 300;
  const p = { maintenanceTitle: title.trim(), maintenanceMessage: msg.trim(), maintenanceUntil: fromLocalInput(until) ?? "" };
  const saveText = useAction(() => rpc("admin_app_control_save", { p, p_reason: null }), { success: "Message saved", invalidate: [appKeys.control] });
  const ended = c.maintenance && c.maintenanceUntil && new Date(c.maintenanceUntil) <= new Date();
  const live = c.maintenance && !ended;
  return (
    <Card className={live ? "border-warn/50" : undefined}>
      <CardHeader
        title={
          <span className="flex items-center gap-2">
            <Construction className="size-4 text-warn" /> Maintenance mode
            {live ? <Badge tone="warn" dot>On: players see the message</Badge> : <Badge tone="ok">Off</Badge>}
          </span>
        }
        description="Closes the game for players while you fix or update something. Games in progress aren't stopped, but nobody can start a new one."
        actions={
          canEdit && (
            <Button
              variant={live ? "primary" : "danger"}
              disabled={!ok}
              onClick={() =>
                void confirm({
                  title: live ? "Open the game again?" : "Close the game for players?",
                  description: live ? "Players can play as usual within a few minutes." : `Every player sees "${title.trim()}" until you open it again${until ? " or the time you set passes" : ""}.`,
                  confirmLabel: live ? "Open the game" : "Start maintenance",
                  tone: live ? "primary" : "danger",
                  reason: { placeholder: live ? "e.g. Update finished" : "e.g. Database update" },
                  action: async ({ reason }) => {
                    await rpc("admin_app_control_save", { p: { ...p, maintenance: !live }, p_reason: reason || null });
                    toast.success(live ? "The game is open again" : "Maintenance started");
                    await qc.invalidateQueries({ queryKey: appKeys.control });
                  },
                })
              }
            >
              <Power /> {live ? "End maintenance" : "Start maintenance"}
            </Button>
          )
        }
      />
      <CardBody className="grid gap-3">
        <Field label="Heading" hint={`${title.trim().length}/60`}>
          <Input value={title} onChange={(e) => setTitle(e.target.value)} maxLength={60} disabled={!canEdit} />
        </Field>
        <Field label="Message" hint={`${msg.trim().length}/300`}>
          <Textarea value={msg} onChange={(e) => setMsg(e.target.value)} maxLength={300} rows={3} disabled={!canEdit} />
        </Field>
        <Field label="Back by" optional hint="Maintenance ends by itself at this time. Shown to players. Leave empty to end it yourself.">
          <Input type="datetime-local" value={until} onChange={(e) => setUntil(e.target.value)} disabled={!canEdit} className="w-64" />
        </Field>
        {canEdit && dirty && (
          <div className="flex justify-end">
            <Button variant="primary" disabled={!ok} loading={saveText.isPending} onClick={() => saveText.mutate()}>
              Save message
            </Button>
          </div>
        )}
      </CardBody>
    </Card>
  );
}
