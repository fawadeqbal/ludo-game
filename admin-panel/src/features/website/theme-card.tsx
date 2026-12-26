"use client";

import { useQuery } from "@tanstack/react-query";
import { Check, ExternalLink } from "lucide-react";
import * as React from "react";

import { Time } from "@/components/common/bits";
import { Button } from "@/components/ui/button";
import { Card, CardHeader } from "@/components/ui/card";
import { Segmented } from "@/components/ui/controls";
import { useCan } from "@/features/auth/session";
import { useAction } from "@/hooks/use-action";
import { ApiError, rpc } from "@/lib/api/client";
import type { SiteTheme } from "@/lib/api/types";
import { P } from "@/lib/permissions";
import { cn } from "@/lib/utils";

import { SITE_URL } from "./site";
import { BOARDS, MODES, type SiteBoard, type SiteLook, tryUrl } from "./theme";

/** The website's colours: a board of the game, in light or dark. */
export function ThemeCard() {
  const canEdit = useCan()(P.ContentEdit);
  const q = useQuery({ queryKey: ["website", "theme"], queryFn: ({ signal }) => rpc<SiteTheme>("admin_site_theme", {}, { signal }), retry: false });
  const [draft, setDraft] = React.useState<SiteLook | null>(null);
  const save = useAction((p: SiteLook) => rpc<SiteTheme>("admin_site_theme_save", { p_board: p.board, p_mode: p.mode, p_reason: null }), {
    success: (r) => `Saved. The website turns to ${BOARDS[r.board][0]} within a few minutes.`,
    invalidate: [["website", "theme"]],
    onSuccess: () => setDraft(null),
  });

  if (q.error) {
    const missing = q.error instanceof ApiError && q.error.status === 404;
    return (
      <Card>
        <CardHeader title="Theme" description={missing ? "Run migration 0088_site_theme.sql in Supabase to choose the website's theme here." : `Couldn't load the theme: ${q.error.message}`} />
      </Card>
    );
  }
  const s = q.data;
  const look: SiteLook = draft ?? { board: s?.board ?? "classic", mode: s?.mode ?? "light" };
  const changed = !!s && (look.board !== s.board || look.mode !== s.mode);

  return (
    <Card>
      <CardHeader
        title="Theme"
        description="The website's colours, from the game's own boards. The logo stays the same on all of them."
        actions={
          <Button variant="secondary" size="sm" asChild>
            <a href={tryUrl(SITE_URL, look)} target="_blank" rel="noreferrer" title="Opens the website in this theme, only in that tab. Your visits from this browser stop counting.">
              <ExternalLink className="size-3.5" aria-hidden /> Try it
            </a>
          </Button>
        }
      />
      <div className="grid gap-4 p-4">
        <div role="radiogroup" aria-label="Board" className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-5">
          {(Object.keys(BOARDS) as SiteBoard[]).map((id) => {
            const [name, felt, felt2] = BOARDS[id];
            const on = look.board === id;
            return (
              <button
                key={id}
                type="button"
                role="radio"
                aria-checked={on}
                disabled={!canEdit || !s}
                onClick={() => setDraft({ ...look, board: id })}
                className={cn(
                  "overflow-hidden rounded-lg border border-line bg-surface text-left transition-shadow hover:shadow-card disabled:cursor-not-allowed disabled:opacity-60",
                  on && "border-primary ring-2 ring-primary",
                )}
              >
                <span aria-hidden className="flex h-14 items-end justify-between p-2" style={{ background: `radial-gradient(120px 60px at 85% 0%, ${felt2}, transparent), ${felt}` }}>
                  <span className="h-3.5 w-9 rounded-full" style={{ background: "#ffd35c" }} />
                  {on && (
                    <span className="grid size-5 place-items-center rounded-full bg-white">
                      <Check className="size-3.5" style={{ color: felt }} />
                    </span>
                  )}
                </span>
                <span className="block truncate px-2.5 py-2 text-xs font-medium">{name}</span>
              </button>
            );
          })}
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Segmented value={look.mode} onChange={(mode) => canEdit && s && setDraft({ ...look, mode })} options={MODES} />
          <Button type="button" size="sm" disabled={!canEdit || !changed} loading={save.isPending} onClick={() => save.mutate(look)}>
            Save
          </Button>
          {changed && (
            <Button type="button" variant="ghost" size="sm" onClick={() => setDraft(null)}>
              Cancel
            </Button>
          )}
          {s?.updatedAt && (
            <span className="text-xs text-muted">
              Changed <Time iso={s.updatedAt} /> {s.updatedBy ? `by ${s.updatedBy}` : null}
            </span>
          )}
          {!canEdit && <span className="text-xs text-muted">Your role can see this but not change it.</span>}
        </div>
      </div>
    </Card>
  );
}
