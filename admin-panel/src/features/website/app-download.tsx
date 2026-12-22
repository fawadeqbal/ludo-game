"use client";

import { useQuery } from "@tanstack/react-query";
import { ExternalLink } from "lucide-react";
import * as React from "react";

import { Time } from "@/components/common/bits";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardHeader } from "@/components/ui/card";
import { Switch } from "@/components/ui/controls";
import { Field, Label } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Table, Td, Th, Tr } from "@/components/ui/table";
import { useCan } from "@/features/auth/session";
import { useAction } from "@/hooks/use-action";
import { ApiError, rpc } from "@/lib/api/client";
import type { SiteApp } from "@/lib/api/types";
import { format } from "@/lib/format";
import { P } from "@/lib/permissions";

import { SITE_URL } from "./site";

const LATEST = /^https:\/\/github\.com\/[\w.-]+\/[\w.-]+\/releases\/latest\/?$/;
/** A GitHub page that isn't a file and isn't "latest": visitors would land on GitHub instead of getting the app. */
const GITHUB_PAGE = /^https:\/\/github\.com\/[\w.-]+\/[\w.-]+(\/?|\/releases\/?|\/releases\/tag\/.*)$/;

/** What's wrong with the link, in words, or undefined. The database checks it again (admin_site_app_save). */
export function linkProblem(url: string, on: boolean): string | undefined {
  const u = url.trim();
  if (!u) return on ? "Add the download link before you switch it on." : undefined;
  if (!/^https:\/\/[^\s<>"]+$/.test(u)) return "The link must start with https:// and have no spaces.";
  if (GITHUB_PAGE.test(u) && !LATEST.test(u)) return "That opens a GitHub page, not the app. Use the link that ends in /releases/latest, or the link of the APK file.";
  return undefined;
}

interface Live {
  android: { version: string | null; size: number | null; date: string | null } | null;
}

const BUTTONS: Record<string, string> = {
  header: "Top bar",
  footer: "Footer",
  bar: "Bottom bar on phones",
  hero: "Top of the home page",
  download_page: "Download page",
  link: "Link in the text",
};
const buttonName = (b: string) => BUTTONS[b] ?? b.replace(/_band$/, " banner").replace(/_hero$/, ", top of the page").replaceAll("_", " ").replace(/^./, (c) => c.toUpperCase());

/** The Android app on the website: the link behind every download button, and how many people used it. */
export function AppDownloadCard({ days, downloads, visits }: { days: number; downloads?: number; visits?: number }) {
  const canEdit = useCan()(P.ContentEdit);
  const q = useQuery({ queryKey: ["website", "app", days], queryFn: ({ signal }) => rpc<SiteApp>("admin_site_app", { p_days: days }, { signal }), retry: false });
  const live = useQuery({
    queryKey: ["website", "app-live"],
    queryFn: async ({ signal }) => {
      const r = await fetch(`${SITE_URL}/api/app`, { signal });
      if (!r.ok) throw new Error(`The website answered ${r.status}`);
      return (await r.json()) as Live;
    },
    retry: false,
    refetchInterval: 60_000,
  });
  const [draft, setDraft] = React.useState<{ on: boolean; url: string; version: string } | null>(null);
  const save = useAction((p: { on: boolean; url: string; version: string }) => rpc<SiteApp>("admin_site_app_save", { p, p_reason: null }), {
    success: (r) => (r.on ? "Saved. The website follows within a few minutes." : "Saved. The website says the app is coming soon."),
    invalidate: [["website", "app"], ["website", "app-live"]],
    onSuccess: () => setDraft(null),
  });

  const s = q.data;
  if (q.error) {
    const missing = q.error instanceof ApiError && q.error.status === 404;
    return (
      <Card>
        <CardHeader title="Android app" description={missing ? "Run migration 0077_site_download.sql in Supabase to set the download link here." : `Couldn't load the download link: ${q.error.message}`} />
      </Card>
    );
  }
  const form = draft ?? { on: !!s?.on, url: s?.url ?? "", version: s?.version ?? "" };
  const edit = (part: Partial<typeof form>) => setDraft({ ...form, ...part });
  const changed = !!s && (form.on !== s.on || form.url.trim() !== (s.url ?? "") || form.version.trim() !== (s.version ?? ""));
  const problem = linkProblem(form.url, form.on);
  const follows = LATEST.test(form.url.trim());
  const now = live.data?.android;

  return (
    <Card>
      <CardHeader
        title={
          <span className="inline-flex items-center gap-2">
            Android app {s && <Badge tone={s.on ? "ok" : "neutral"}>{s.on ? "Download on" : "Coming soon"}</Badge>}
          </span>
        }
        description="The link behind every download button and QR code on the website."
        actions={
          <Button variant="secondary" size="sm" asChild>
            <a href={`${SITE_URL}/download/`} target="_blank" rel="noreferrer">
              <ExternalLink className="size-3.5" aria-hidden /> Download page
            </a>
          </Button>
        }
      />
      <div className="grid lg:grid-cols-2">
        <form
          className="grid content-start gap-4 p-4"
          onSubmit={(e) => {
            e.preventDefault();
            if (changed && !problem) save.mutate({ on: form.on, url: form.url.trim(), version: form.version.trim() });
          }}
        >
          <div className="flex items-start justify-between gap-4">
            <div>
              <Label htmlFor="app-on">Offer the download</Label>
              <p className="mt-0.5 text-xs text-muted">Off: the website says the app is coming soon and shows how to add the game to the home screen.</p>
            </div>
            <Switch id="app-on" checked={form.on} disabled={!canEdit || !s} onCheckedChange={(on) => edit({ on })} />
          </div>
          <Field
            label="Download link"
            error={changed ? problem : undefined}
            hint={follows ? "The website finds the newest release by itself. You don't need to change this for an update." : "A GitHub link that ends in /releases/latest always gives the newest APK. A link to one APK file works too."}
          >
            <Input type="url" inputMode="url" value={form.url} maxLength={500} disabled={!canEdit || !s} placeholder="https://github.com/fawadeqbal/game-night-app/releases/latest" onChange={(e) => edit({ url: e.target.value })} />
          </Field>
          <Field label="Version" optional hint={follows ? "Leave empty to show the version of the newest release." : "Shown next to the button, such as 1.2.0."}>
            <Input value={form.version} maxLength={30} disabled={!canEdit || !s} onChange={(e) => edit({ version: e.target.value })} />
          </Field>
          <div className="flex flex-wrap items-center gap-2">
            <Button type="submit" size="sm" disabled={!canEdit || !changed || !!problem} loading={save.isPending}>
              Save
            </Button>
            {changed && (
              <Button type="button" variant="ghost" size="sm" onClick={() => setDraft(null)}>
                Cancel
              </Button>
            )}
            {s?.updatedBy && (
              <span className="text-xs text-muted">
                Changed <Time iso={s.updatedAt} /> by {s.updatedBy}
              </span>
            )}
            {!canEdit && <span className="text-xs text-muted">Your role can see this but not change it.</span>}
          </div>
        </form>

        <div className="border-t border-line lg:border-t-0 lg:border-l">
          <dl className="grid grid-cols-2 gap-4 p-4 text-sm">
            <div>
              <dt className="text-xs text-muted">Downloads, {days === 1 ? "today" : `last ${days} days`}</dt>
              <dd className="mt-0.5 text-xl font-semibold tabular-nums">{format.number(downloads ?? 0)}</dd>
              <dd className="text-xs text-muted">from {format.number(visits ?? 0)} visits</dd>
            </div>
            <div>
              <dt className="text-xs text-muted">Visitors get now</dt>
              <dd className="mt-0.5 font-medium">
                {live.isLoading ? "Checking…" : live.error ? "Couldn't check the website" : now ? (now.version ? `Version ${now.version}` : "The app") : "Coming soon"}
              </dd>
              {now && (now.size || now.date) && (
                <dd className="text-xs text-muted">
                  {now.size ? `${(now.size / 1048576).toFixed(0)} MB` : null}
                  {now.size && now.date ? " · " : null}
                  {now.date ? <Time iso={now.date} mode="date" /> : null}
                </dd>
              )}
              {s?.on && live.data && !now && <dd className="text-xs text-warn">The link is on, but no APK was found there yet.</dd>}
            </div>
          </dl>
          {s?.buttons.length ? (
            <Table>
              <thead>
                <tr>
                  <Th>Button</Th>
                  <Th>Page</Th>
                  <Th className="text-right">Downloads</Th>
                </tr>
              </thead>
              <tbody>
                {s.buttons.slice(0, 6).map((b) => (
                  <Tr key={`${b.button}${b.path}`}>
                    <Td>{buttonName(b.button)}</Td>
                    <Td className="text-text-2">{b.path}</Td>
                    <Td className="text-right tabular-nums">{format.number(b.downloads)}</Td>
                  </Tr>
                ))}
              </tbody>
            </Table>
          ) : (
            <p className="px-4 pb-4 text-sm text-muted">Which buttons people download from shows here.</p>
          )}
        </div>
      </div>
    </Card>
  );
}
