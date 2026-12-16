"use client";

import { useQueryClient } from "@tanstack/react-query";
import { CheckCheck } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import * as React from "react";
import { toast } from "sonner";

import { CopyButton, JsonBlock, Time } from "@/components/common/bits";
import { useConfirm } from "@/components/common/confirm";
import { DescriptionList, ErrorState, PageHeader, Section } from "@/components/common/page";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardBody, CardHeader } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/controls";
import { Can } from "@/features/auth/session";
import { playerHref } from "@/features/players/api";
import { rpc } from "@/lib/api/client";
import { format } from "@/lib/format";
import { P } from "@/lib/permissions";
import { cn } from "@/lib/utils";

import { opsKeys, useErrorGroup, type ErrorGroupDetail } from "./api";
import { fileName } from "./errors-page";

export function ErrorPage({ id }: { id: string }) {
  const q = useErrorGroup(id);
  if (!id) return <ErrorState error={new Error("No error chosen. Open one from Crash reports.")} />;
  if (q.error)
    return (
      <div>
        <PageHeader back={{ href: "/errors", label: "Crash reports" }} title="Crash report" />
        <ErrorState error={q.error} onRetry={() => void q.refetch()} />
      </div>
    );
  if (!q.data) return <Skeleton className="h-96" />;
  return <ErrorView g={q.data} />;
}

/** "Mozilla/5.0 (iPhone; CPU iPhone OS 17_4 …) … Safari/…" → "iPhone, Safari". */
function device(agent: string | null) {
  if (!agent) return "Unknown device";
  const os = /iPhone|iPad/.test(agent) ? (agent.includes("iPad") ? "iPad" : "iPhone") : /Android/.test(agent) ? "Android" : /Windows/.test(agent) ? "Windows" : /Mac OS X/.test(agent) ? "Mac" : /Linux/.test(agent) ? "Linux" : "Other";
  const br = /SamsungBrowser/.test(agent) ? "Samsung Internet" : /EdgA?\//.test(agent) ? "Edge" : /CriOS|Chrome\//.test(agent) ? "Chrome" : /FxiOS|Firefox\//.test(agent) ? "Firefox" : /Safari\//.test(agent) ? "Safari" : "Browser";
  return `${os}, ${br}`;
}

function ErrorView({ g }: { g: ErrorGroupDetail }) {
  const router = useRouter();
  const confirm = useConfirm();
  const qc = useQueryClient();
  const [open, setOpen] = React.useState<number | null>(g.occurrences[0]?.id ?? null);

  const clear = () =>
    confirm({
      title: "Mark this error as fixed?",
      description: `Its ${format.number(g.count)} ${g.count === 1 ? "report is" : "reports are"} removed. If players hit it again, it comes back as a new group, so you can tell the fix didn't work.`,
      confirmLabel: "Mark fixed",
      reason: { placeholder: "e.g. Fixed in gn-v37" },
      action: async ({ reason }) => {
        await rpc("admin_errors_clear", { p_key: g.key, p_reason: reason || null });
        toast.success("Marked as fixed");
        qc.removeQueries({ queryKey: opsKeys.error(g.key) });
        router.push("/errors");
        await qc.invalidateQueries({ queryKey: opsKeys.errors });
      },
    });

  return (
    <div>
      <PageHeader
        back={{ href: "/errors", label: "Crash reports" }}
        title={<span className="font-mono text-lg break-words">{g.message}</span>}
        description={g.source ? `${fileName(g.source)}${g.line ? `, line ${g.line}` : ""}` : "No file given"}
        actions={
          <Can permission={P.OpsErrors}>
            <Button variant="ghost" onClick={() => void clear()}>
              <CheckCheck /> Mark fixed
            </Button>
          </Can>
        }
      />

      <div className="grid gap-5 xl:grid-cols-[1fr_320px]">
        <Section title={`Latest ${g.occurrences.length} of ${format.number(g.count)}`} description="Tap one to see where in the code it happened.">
          <Card>
            <ul className="divide-y divide-line">
              {g.occurrences.map((o) => (
                <li key={o.id}>
                  <button type="button" className="flex w-full items-center gap-3 px-4 py-2.5 text-left text-sm hover:bg-surface-2/60" onClick={() => setOpen(open === o.id ? null : o.id)} aria-expanded={open === o.id}>
                    <span className="min-w-0 flex-1">
                      <span className="block font-medium text-text">
                        {o.userId ? (
                          <Link href={playerHref(o.userId)} className="hover:underline" onClick={(e) => e.stopPropagation()}>
                            {o.name ?? "Player"}
                          </Link>
                        ) : (
                          "Deleted account"
                        )}
                        <span className="ml-2 font-normal text-text-2">{device(o.agent)}</span>
                      </span>
                      <span className="block truncate font-mono text-xs text-muted">{o.url ?? "No page"}</span>
                    </span>
                    {o.version && <Badge tone="outline">{o.version}</Badge>}
                    <Time iso={o.at} className="shrink-0 text-xs text-muted" />
                  </button>
                  {open === o.id && (
                    <div className={cn("space-y-2 px-4 pb-3")}>
                      {o.stack ? (
                        <>
                          <div className="flex justify-end">
                            <CopyButton value={o.stack}>Copy</CopyButton>
                          </div>
                          <JsonBlock value={o.stack} />
                        </>
                      ) : (
                        <p className="text-sm text-muted">The phone sent no stack for this one.</p>
                      )}
                      {o.agent && <p className="font-mono text-[11px] break-all text-muted">{o.agent}</p>}
                    </div>
                  )}
                </li>
              ))}
            </ul>
          </Card>
        </Section>

        <aside>
          <Card>
            <CardHeader title="Summary" />
            <CardBody>
              <DescriptionList
                columns={1}
                items={[
                  { label: "Times", value: format.number(g.count) },
                  { label: "Players", value: format.number(g.players) },
                  { label: "First seen", value: <Time iso={g.first} mode="dateTime" /> },
                  { label: "Last seen", value: <Time iso={g.last} mode="dateTime" /> },
                  { label: "File", value: <span className="font-mono text-xs break-all">{g.source ?? "—"}</span> },
                ]}
              />
            </CardBody>
          </Card>
        </aside>
      </div>
    </div>
  );
}
