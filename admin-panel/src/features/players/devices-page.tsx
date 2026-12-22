"use client";

import { useQuery } from "@tanstack/react-query";
import { Smartphone } from "lucide-react";
import { useRouter } from "next/navigation";
import * as React from "react";

import { Bars } from "@/components/common/bars";
import { Time, UserCell } from "@/components/common/bits";
import { PageHeader } from "@/components/common/page";
import { DataTable, type Column } from "@/components/data-table/data-table";
import { FilterBar, FilterSelect, ResetFilters, SearchInput } from "@/components/data-table/filters";
import { Card, CardBody, CardHeader } from "@/components/ui/card";
import { DaysSwitch, KpiCard } from "@/features/dashboard/shared";
import { useCursorQuery } from "@/hooks/use-cursor-query";
import { useUrlState } from "@/hooks/use-url-state";
import { rpc } from "@/lib/api/client";
import type { DeviceRow, DevicesOverview, Page } from "@/lib/api/types";
import { format, langName } from "@/lib/format";
import { avatarUrl } from "@/lib/supabase";

import { playerHref } from "./api";
import { DeviceBadges, deviceMemory, deviceName, DevicesError, deviceSystem, deviceVersion } from "./devices";

const DEFAULTS = { q: "", platform: "", version: "" };
const PLATFORMS: Record<string, string> = { android: "Android", ios: "iPhone and iPad" };

const columns: Column<DeviceRow>[] = [
  { id: "device", header: "Device", cell: (d) => <span className="font-medium text-text">{deviceName(d)}</span>, className: "min-w-40" },
  { id: "player", header: "Player", cell: (d) => <UserCell user={{ id: d.player.id, name: d.player.name, avatarUrl: avatarUrl(d.player.avatarPath) ?? undefined }} size={28} />, className: "min-w-40" },
  { id: "system", header: "System", cell: (d) => <span className="text-text-2">{deviceSystem(d)}</span>, className: "hidden sm:table-cell" },
  { id: "version", header: "App", cell: (d) => <span className="text-text-2 tabular">{deviceVersion(d)}</span>, className: "hidden sm:table-cell" },
  { id: "memory", header: "Memory", cell: (d) => <span className="text-text-2 tabular">{deviceMemory(d.memory)}</span>, align: "right", className: "hidden lg:table-cell" },
  { id: "screen", header: "Screen", cell: (d) => <span className="text-text-2 tabular">{d.screen ?? "—"}</span>, className: "hidden xl:table-cell" },
  { id: "marks", header: "", cell: (d) => <DeviceBadges device={d} />, className: "hidden md:table-cell" },
  { id: "seen", header: "Last used", cell: (d) => <Time iso={d.lastSeen} className="text-text-2" /> },
];

/** Which phones play: the numbers to test and decide by, and every phone with its player. */
export function DevicesPage() {
  const router = useRouter();
  const [days, setDays] = React.useState(30);
  const [f, setF, reset] = useUrlState(DEFAULTS);
  const sum = useQuery({ queryKey: ["devices", "overview", days], queryFn: ({ signal }) => rpc<DevicesOverview>("admin_devices_overview", { p_days: days }, { signal }), retry: false });
  const list = useCursorQuery<DeviceRow>(["devices", "list", f], (cursor, signal) =>
    rpc<Page<DeviceRow>>("admin_devices_list", { p_cursor: cursor ?? null, p_limit: 30, p_q: f.q, p_platform: f.platform, p_version: f.version }, { signal }),
  );
  const r = sum.data;
  const filtered = !!(f.q || f.platform || f.version);
  const header = <PageHeader title="Devices" description="The phones and tablets that open the app. Each one tells what it is when the app starts." actions={<DaysSwitch value={days} onChange={setDays} />} />;
  if (sum.error)
    return (
      <div>
        {header}
        <DevicesError error={sum.error} onRetry={() => void sum.refetch()} />
      </div>
    );
  const bars = (part: keyof DevicesOverview["splits"], name: (n: string) => string = (n) => n) => (r?.splits[part] ?? []).map((x) => ({ label: x.name === "?" ? "Unknown" : name(x.name), value: x.phones }));

  return (
    <div className="space-y-5">
      {header}
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <KpiCard label="Devices" help="Different installs. The same phone counts again after the app was deleted and installed." loading={sum.isLoading} value={format.number(r?.phones)} />
        <KpiCard label="Used today" help="Opened the app in the last 24 hours." loading={sum.isLoading} value={format.number(r?.today)} />
        <KpiCard label="New" help="Seen for the first time in this period." loading={sum.isLoading} value={format.number(r?.new)} />
        <KpiCard label="Players" help="Players on these devices. Two can share a phone." loading={sum.isLoading} value={format.number(r?.players)} />
      </div>
      <Card>
        <CardHeader title="What they use" description="Test on the biggest part of each, and look here before dropping an old system or a small phone." />
        <CardBody className="grid gap-5 sm:grid-cols-2 xl:grid-cols-3">
          <Bars title="Platform" items={bars("platforms", (n) => PLATFORMS[n] ?? n)} />
          <Bars title="System" items={bars("systems")} />
          <Bars title="App version" items={bars("versions")} />
          <Bars title="Model" items={bars("models")} />
          <Bars title="Memory" items={bars("memory")} />
          <Bars title="Language" items={bars("languages", langName)} />
        </CardBody>
      </Card>
      <DataTable
        columns={columns}
        rows={list.rows}
        getRowId={(d) => `${d.player.id}${d.installId}`}
        loading={list.isLoading}
        error={list.error}
        onRetry={list.refetch}
        onRowClick={(d) => router.push(playerHref(d.player.id))}
        hasMore={list.hasNextPage}
        loadingMore={list.isFetchingNextPage}
        onLoadMore={list.fetchNextPage}
        empty={{ icon: Smartphone, title: filtered ? "No devices match these filters" : "No devices yet", description: filtered ? "Try fewer filters or a different search." : "They show here when players open version 1.4.1 of the app or later." }}
        toolbar={
          <FilterBar>
            <SearchInput value={f.q} onChange={(q) => setF({ q })} placeholder="Maker, model or player" />
            <FilterSelect label="Platform" value={f.platform} onChange={(platform) => setF({ platform })} options={Object.entries(PLATFORMS).map(([value, label]) => ({ value, label }))} />
            <FilterSelect label="App version" value={f.version} onChange={(version) => setF({ version })} options={(r?.splits.versions ?? []).filter((v) => v.name !== "?").map((v) => ({ value: v.name, label: v.name }))} />
            <ResetFilters show={filtered} onReset={reset} />
          </FilterBar>
        }
      />
    </div>
  );
}
