"use client";

import { useQuery, useQueryClient } from "@tanstack/react-query";
import { BellRing, Send, Smartphone, Users, X } from "lucide-react";
import * as React from "react";
import { toast } from "sonner";

import { Time, UserCell } from "@/components/common/bits";
import { useConfirm } from "@/components/common/confirm";
import { ErrorState, PageHeader, Section } from "@/components/common/page";
import { StatCard } from "@/components/common/stat-card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardBody, CardHeader } from "@/components/ui/card";
import { Segmented, Skeleton } from "@/components/ui/controls";
import { Field } from "@/components/ui/field";
import { Input, NativeSelect, Textarea } from "@/components/ui/input";
import { Table, Td, Th, Tr } from "@/components/ui/table";
import { useCan } from "@/features/auth/session";
import { useDebounced } from "@/hooks/use-url-state";
import { rpc } from "@/lib/api/client";
import type { Page, PlayerRow } from "@/lib/api/types";
import { format } from "@/lib/format";
import { P } from "@/lib/permissions";

import { appKeys, AUDIENCE_NAMES, SCREENS, screenName, usePushInfo, type Audience, type PushInfo } from "./api";

/** Push notifications to players' phones. Only players who turned notifications on get them; bots never do. */
export function PushPage() {
  const q = usePushInfo();
  return (
    <div>
      <PageHeader title="Push notifications" description="Send a message to players' phones, like a new event or an update. It reaches players who turned notifications on in the game. Tapping it opens the screen you pick." />
      {q.error ? <ErrorState error={q.error} onRetry={() => void q.refetch()} /> : !q.data ? <Skeleton className="h-96" /> : <Body info={q.data} />}
    </div>
  );
}

function Body({ info }: { info: PushInfo }) {
  const can = useCan();
  return (
    <div className="space-y-5">
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-3">
        <StatCard label="Players with notifications on" value={format.number(info.all)} icon={Users} tone="primary" />
        <StatCard label="Of them active this week" value={format.number(info.active7)} icon={BellRing} tone="ok" />
        <StatCard label="Phones and computers" value={format.number(info.devices)} icon={Smartphone} tone="info" />
      </div>
      {!info.ready && (
        <Card className="border-warn/50">
          <CardBody className="text-sm text-text-2">Push notifications are not set up on the server yet, so nothing can be sent. The steps are in docs/push-notifications.md in the game code.</CardBody>
        </Card>
      )}
      <div className="grid gap-5 xl:grid-cols-[1fr_420px]">
        {can(P.OpsPush) ? <Composer info={info} /> : <Card><CardBody className="text-sm text-muted">You can see what was sent, but sending needs the Send notifications permission.</CardBody></Card>}
        <Section title="Sent" description="The last 50 messages.">
          <Card>
            {info.history.length ? (
              <Table>
                <thead>
                  <tr>
                    <Th>Message</Th>
                    <Th className="text-right">Players</Th>
                  </tr>
                </thead>
                <tbody>
                  {info.history.map((h) => (
                    <Tr key={h.id}>
                      <Td>
                        <span className="block font-medium text-text">{h.title}</span>
                        <span className="block text-xs text-text-2">{h.body}</span>
                        <span className="mt-0.5 block text-xs text-muted">
                          <Time iso={h.at} mode="dateTime" /> · {AUDIENCE_NAMES[h.audience]} · opens {screenName(h.url)}
                          {h.by ? ` · ${h.by}` : ""}
                        </span>
                      </Td>
                      <Td className="text-right tabular">{format.number(h.players)}</Td>
                    </Tr>
                  ))}
                </tbody>
              </Table>
            ) : (
              <CardBody className="text-sm text-muted">Nothing sent yet.</CardBody>
            )}
          </Card>
        </Section>
      </div>
    </div>
  );
}

function Composer({ info }: { info: PushInfo }) {
  const confirm = useConfirm();
  const qc = useQueryClient();
  const [aud, setAud] = React.useState<Audience>("all");
  const [player, setPlayer] = React.useState<PlayerRow | null>(null);
  const [title, setTitle] = React.useState("");
  const [body, setBody] = React.useState("");
  const [url, setUrl] = React.useState("#/");
  const count = aud === "all" ? info.all : aud === "active7" ? info.active7 : player ? 1 : 0;
  const ok = info.ready && title.trim().length > 0 && body.trim().length > 0 && (aud !== "player" || !!player);
  const send = () =>
    void confirm({
      title: aud === "player" ? `Send this to ${player?.name}?` : `Send this to ${format.number(count)} ${count === 1 ? "player" : "players"}?`,
      description: (
        <span className="block rounded-lg bg-surface-2 px-3 py-2">
          <b className="block text-text">{title.trim()}</b>
          <span className="block text-text-2">{body.trim()}</span>
        </span>
      ),
      confirmLabel: "Send now",
      tone: "primary",
      reason: { placeholder: "e.g. Weekend cup" },
      action: async ({ reason }) => {
        const r = await rpc<{ players: number }>("admin_push_send", { p_audience: aud, p_title: title.trim(), p_body: body.trim(), p_url: url, p_user: player?.id ?? null, p_reason: reason || null });
        toast.success(`Sent to ${format.number(r.players)} ${r.players === 1 ? "player" : "players"}`);
        setTitle("");
        setBody("");
        await qc.invalidateQueries({ queryKey: appKeys.push });
      },
    });
  return (
    <Card>
      <CardHeader title="New message" description="Messages to many players can go once every 10 minutes, so nobody's phone buzzes twice by mistake." />
      <CardBody className="grid gap-3">
        <Field label="Send to">
          <Segmented value={aud} onChange={setAud} options={(Object.keys(AUDIENCE_NAMES) as Audience[]).map((a) => ({ value: a, label: AUDIENCE_NAMES[a] }))} />
        </Field>
        {aud === "player" && <PlayerPick value={player} onChange={setPlayer} />}
        <Field label="Title" hint={`${title.length}/60`}>
          <Input value={title} onChange={(e) => setTitle(e.target.value)} maxLength={60} placeholder="e.g. Weekend cup starts at 8" />
        </Field>
        <Field label="Message" hint={`${body.length}/180`}>
          <Textarea value={body} onChange={(e) => setBody(e.target.value)} maxLength={180} rows={2} placeholder="e.g. 1,000 coins to the winner. Tap to sign up." />
        </Field>
        <Field label="Tapping it opens">
          <NativeSelect value={url} onChange={(e) => setUrl(e.target.value)}>
            {SCREENS.map((s) => (
              <option key={s.value} value={s.value}>
                {s.label}
              </option>
            ))}
          </NativeSelect>
        </Field>
        <div className="rounded-xl border border-line bg-surface-2 p-3">
          <p className="mb-1.5 text-xs font-medium text-muted">On a phone</p>
          <div className="flex gap-2.5 rounded-xl bg-surface p-2.5 shadow-card">
            <span className="grid size-8 shrink-0 place-items-center rounded-lg bg-money text-sm" aria-hidden>
              🎲
            </span>
            <span className="min-w-0">
              <b className="block text-sm text-text">{title || "Title"}</b>
              <span className="block text-xs text-text-2">{body || "Message"}</span>
            </span>
          </div>
        </div>
        <div className="flex items-center justify-end gap-3">
          <span className="text-xs text-muted">{aud === "player" ? (player ? `To ${player.name}` : "Pick a player") : `${format.number(count)} ${count === 1 ? "player" : "players"}`}</span>
          <Button variant="primary" disabled={!ok || count === 0} onClick={send}>
            <Send /> Send
          </Button>
        </div>
      </CardBody>
    </Card>
  );
}

function PlayerPick({ value, onChange }: { value: PlayerRow | null; onChange: (p: PlayerRow | null) => void }) {
  const [q, setQ] = React.useState("");
  const dq = useDebounced(q.trim(), 300);
  const r = useQuery({
    queryKey: ["app", "push", "pick", dq],
    enabled: dq.length >= 2,
    queryFn: ({ signal }) => rpc<Page<PlayerRow>>("admin_players_list", { p_q: dq, p_limit: 6, p_cursor: null, p_sort: "newest" }, { signal }),
  });
  if (value)
    return (
      <div className="flex items-center justify-between gap-2 rounded-lg border border-line px-3 py-2">
        <UserCell user={{ id: value.id, name: value.name }} sub={value.friendCode ?? undefined} link={false} />
        <Button size="icon-sm" variant="ghost" aria-label="Pick someone else" onClick={() => onChange(null)}>
          <X />
        </Button>
      </div>
    );
  return (
    <Field label="Player" hint="Name, friend code or e-mail">
      <div>
        <Input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search players" autoFocus />
        {dq.length >= 2 && (
          <ul className="mt-1.5 divide-y divide-line rounded-lg border border-line">
            {r.isLoading && <li className="px-3 py-2 text-sm text-muted">Searching…</li>}
            {r.data?.items.length === 0 && <li className="px-3 py-2 text-sm text-muted">No players match</li>}
            {r.data?.items.map((p) => (
              <li key={p.id}>
                <button type="button" className="flex w-full items-center justify-between gap-2 px-3 py-2 text-left hover:bg-surface-2" onClick={() => onChange(p)}>
                  <UserCell user={{ id: p.id, name: p.name }} sub={p.friendCode ?? undefined} link={false} size={28} />
                  {p.guest && <Badge>Guest</Badge>}
                </button>
              </li>
            ))}
          </ul>
        )}
      </div>
    </Field>
  );
}
