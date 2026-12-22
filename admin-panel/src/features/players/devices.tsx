"use client";

import { useQuery } from "@tanstack/react-query";
import { Smartphone, Tablet } from "lucide-react";
import * as React from "react";

import { IdChip, Time } from "@/components/common/bits";
import { EmptyState, ErrorState } from "@/components/common/page";
import { Badge } from "@/components/ui/badge";
import { Card, CardBody, CardHeader } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/controls";
import { describeAgent } from "@/features/account/security";
import { ApiError, rpc } from "@/lib/api/client";
import type { Device, PlayerDevices } from "@/lib/api/types";
import { langName } from "@/lib/format";

import { playerKeys } from "./api";

const PLATFORMS = { android: "Android", ios: "iOS" };

/** "samsung SM-A546E" → "Samsung SM-A546E", and no maker twice ("Redmi Redmi Note 12"). */
export function deviceName(d: Pick<Device, "brand" | "model" | "platform">): string {
  const brand = d.brand ? d.brand[0].toUpperCase() + d.brand.slice(1) : "";
  const model = d.model ?? "";
  if (!model) return brand || `${PLATFORMS[d.platform]} phone`;
  return model.toLowerCase().startsWith(brand.toLowerCase()) || brand === "Apple" ? model : `${brand} ${model}`;
}

export const deviceSystem = (d: Pick<Device, "platform" | "os">) => [PLATFORMS[d.platform], d.os].filter(Boolean).join(" ");
export const deviceMemory = (mb: number | null) => (mb ? `${(mb / 1024).toFixed(1).replace(/\.0$/, "")} GB` : "—");
export const deviceVersion = (d: Pick<Device, "version" | "build">) => (d.version ? `${d.version}${d.build ? ` (${d.build})` : ""}` : "—");

export function DeviceBadges({ device: d }: { device: Device }) {
  return (
    <span className="flex flex-wrap gap-1">
      {d.others > 0 && <Badge tone="warn">{d.others === 1 ? "1 other player" : `${d.others} other players`}</Badge>}
      {d.emulator && <Badge tone="bad">Emulator</Badge>}
    </span>
  );
}

/** The database is one step behind the panel until the migration has run. */
export function DevicesError({ error, onRetry }: { error: unknown; onRetry: () => void }) {
  if (error instanceof ApiError && error.status === 404) return <EmptyState icon={Smartphone} title="Not switched on yet" description="Run migration 0081_devices.sql in Supabase to see devices here." />;
  return <ErrorState error={error} onRetry={onRetry} />;
}

export function DevicesTab({ playerId }: { playerId: string }) {
  const q = useQuery({ queryKey: playerKeys.sub(playerId, "devices"), queryFn: ({ signal }) => rpc<PlayerDevices>("admin_player_devices", { p_id: playerId }, { signal }), retry: false });
  if (q.error) return <DevicesError error={q.error} onRetry={() => void q.refetch()} />;
  if (!q.data) return <Skeleton className="h-40" />;
  const { phones, browsers } = q.data;
  if (!phones.length && !browsers.length) return <EmptyState icon={Smartphone} title="No devices yet" description="Phones show here after the player opens version 1.4.1 of the app or later." />;
  return (
    <div className="space-y-3">
      {phones.map((d) => (
        <Card key={d.installId}>
          <CardHeader
            title={
              <span className="inline-flex flex-wrap items-center gap-2">
                {d.tablet ? <Tablet className="size-4 text-muted" aria-label="Tablet" /> : <Smartphone className="size-4 text-muted" aria-label="Phone" />}
                {deviceName(d)}
                <DeviceBadges device={d} />
              </span>
            }
            description={
              <>
                Last used <Time iso={d.lastSeen} /> · first seen <Time iso={d.firstSeen} mode="date" />
              </>
            }
          />
          <CardBody>
            <dl className="grid grid-cols-2 gap-x-4 gap-y-3 text-sm sm:grid-cols-3">
              <Fact label="System">{deviceSystem(d)}</Fact>
              <Fact label="App version">{deviceVersion(d)}</Fact>
              <Fact label="Memory">{deviceMemory(d.memory)}</Fact>
              <Fact label="Screen">{d.screen ?? "—"}</Fact>
              <Fact label="Language">{d.language ? `${langName(d.language.split("-")[0])} (${d.language})` : "—"}</Fact>
              <Fact label="Time zone">{d.zone ?? "—"}</Fact>
              <Fact label="Install">
                <IdChip id={d.installId} label="Install id" />
              </Fact>
            </dl>
          </CardBody>
        </Card>
      ))}
      {browsers.length > 0 && (
        <Card>
          <CardHeader title="Browsers" description="Where they are signed in on the web." />
          <ul className="divide-y divide-line">
            {browsers.map((b) => (
              <li key={b.userAgent} className="px-4 py-2.5 text-sm">
                <p>{describeAgent(b.userAgent)}</p>
                <p className="text-xs text-muted">
                  Last used <Time iso={b.lastUsedAt} /> · signed in <Time iso={b.signedInAt} mode="date" />
                </p>
              </li>
            ))}
          </ul>
        </Card>
      )}
    </div>
  );
}

function Fact({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="min-w-0">
      <dt className="text-xs text-muted">{label}</dt>
      <dd className="mt-0.5 break-words">{children}</dd>
    </div>
  );
}
