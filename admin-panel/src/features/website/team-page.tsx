"use client";

import { useQuery, useQueryClient } from "@tanstack/react-query";
import { ArrowDown, ArrowUp, ExternalLink, Pencil, Plus, Trash2, UsersRound, X } from "lucide-react";
import * as React from "react";

import { Time } from "@/components/common/bits";
import { useConfirm } from "@/components/common/confirm";
import { EmptyState, ErrorState, PageHeader } from "@/components/common/page";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Avatar, Skeleton, Switch } from "@/components/ui/controls";
import { Dialog, DialogContent } from "@/components/ui/dialog";
import { Field, Label } from "@/components/ui/field";
import { Input, Textarea } from "@/components/ui/input";
import { useAction } from "@/hooks/use-action";
import { ApiError, rpc } from "@/lib/api/client";
import type { SiteMember } from "@/lib/api/types";
import { supabase } from "@/lib/supabase";
import { cn } from "@/lib/utils";

import { PhotoField, toJpeg, type Picked } from "./photo-crop";
import { SITE_URL } from "./site";
import { LIMITS, linkProblem, moved, slugFrom, slugProblem } from "./team";

const KEY = ["site-team"];
const files = () => supabase().storage.from("team");

/** Short-lived links to the photos: the folder is private, so staff see them with their own sign-in. */
function usePhotoLinks(members: SiteMember[]) {
  const paths = members.flatMap((m) => (m.photo ? [m.photo] : []));
  const q = useQuery({
    queryKey: ["site-team-photos", paths],
    enabled: paths.length > 0,
    staleTime: 30 * 60_000,
    queryFn: async () => {
      const { data, error } = await files().createSignedUrls(paths, 3600);
      if (error) throw error;
      return Object.fromEntries(data.flatMap((d) => (d.path && d.signedUrl ? [[d.path, d.signedUrl]] : []))) as Record<string, string>;
    },
  });
  return (m: SiteMember | null) => (m?.photo ? (q.data?.[m.photo] ?? null) : null);
}

/**
 * Website team: who is on play.fawadiqbal.dev/team/, in which order, and what
 * each person's page says. The website reads it on every visit, so a change
 * shows there within about two minutes.
 */
export function TeamPage() {
  const q = useQuery({ queryKey: KEY, queryFn: ({ signal }) => rpc<SiteMember[]>("admin_site_team", undefined, { signal }), retry: false });
  const team = q.data ?? [];
  const photo = usePhotoLinks(team);
  const qc = useQueryClient();
  const confirm = useConfirm();
  const [edit, setEdit] = React.useState<SiteMember | "new" | null>(null);

  const show = useAction((m: SiteMember) => rpc<SiteMember[]>("admin_site_team_save", { p: { id: m.id, published: !m.published } }), { success: "Saved", onSuccess: (r) => qc.setQueryData(KEY, r) });
  const order = useAction((ids: string[]) => rpc<SiteMember[]>("admin_site_team_order", { p_ids: ids }), { invalidate: [KEY], onSuccess: (r) => qc.setQueryData(KEY, r) });
  const busy = show.isPending || order.isPending;
  const move = (m: SiteMember, by: -1 | 1) => order.mutate(moved(team.map((x) => x.id), m.id, by));

  const remove = (m: SiteMember) =>
    void confirm({
      title: `Remove ${m.name}?`,
      description: "Their page and photo are deleted for good. To take them off the website for now, switch them off instead.",
      confirmLabel: "Remove",
      tone: "danger",
      action: async () => {
        const next = await rpc<SiteMember[]>("admin_site_team_delete", { p_id: m.id });
        if (m.photo) await files().remove([m.photo]);
        qc.setQueryData(KEY, next);
      },
    });

  if (q.error) {
    const missing = q.error instanceof ApiError && q.error.status === 404;
    return missing ? <EmptyState icon={UsersRound} title="One step left" description="Run migration 0086_site_team.sql in Supabase to manage the team here." className="py-24" /> : <ErrorState error={q.error} onRetry={() => void q.refetch()} />;
  }

  return (
    <div>
      <PageHeader
        title="Website team"
        description="The people on the website's Team page, in this order. Each one has a page of their own. Changes show on the website within about two minutes."
        actions={
          <>
            <Button asChild>
              <a href={`${SITE_URL}/team/`} target="_blank" rel="noreferrer">
                <ExternalLink aria-hidden /> See the page
              </a>
            </Button>
            <Button variant="primary" onClick={() => setEdit("new")} disabled={!q.data}>
              <Plus /> Add person
            </Button>
          </>
        }
      />
      {!q.data ? (
        <Skeleton className="h-80" />
      ) : !team.length ? (
        <Card>
          <EmptyState icon={UsersRound} title="Nobody here yet" description="Add the first person. The Team page says it's being set up until someone is shown." />
        </Card>
      ) : (
        <ul className="grid gap-3">
          {team.map((m, i) => (
            <li key={m.id}>
              <Card className="flex flex-wrap items-center gap-x-4 gap-y-3 p-3 sm:flex-nowrap sm:p-4">
                <Avatar key={photo(m) ?? "none"} src={photo(m)} name={m.name} size={64} className={cn("rounded-xl", !m.published && "opacity-50")} />
                <div className="min-w-0 flex-1 basis-40">
                  <p className="flex flex-wrap items-center gap-x-2 gap-y-1">
                    <span className="font-medium break-words text-text">{m.name}</span>
                    {!m.published && <Badge>Hidden</Badge>}
                    {m.support && <Badge tone="info">Support</Badge>}
                    {!m.photo && <Badge tone="warn">No photo</Badge>}
                  </p>
                  <p className="text-sm break-words text-text-2">{m.role || <span className="text-muted">No role yet</span>}</p>
                  <p className="mt-0.5 text-xs text-muted">
                    Changed <Time iso={m.updatedAt} />
                    {m.updatedBy && ` by ${m.updatedBy}`}
                  </p>
                </div>
                <div className="flex w-full items-center gap-1 border-t border-line pt-3 sm:w-auto sm:border-0 sm:pt-0">
                  <label className="mr-auto flex items-center gap-2 text-xs text-muted sm:mr-3">
                    <Switch checked={m.published} disabled={busy} onCheckedChange={() => show.mutate(m)} aria-label={`Show ${m.name} on the website`} /> Shown
                  </label>
                  <Button size="icon-sm" variant="ghost" disabled={busy || i === 0} onClick={() => move(m, -1)} aria-label={`Move ${m.name} up`}>
                    <ArrowUp />
                  </Button>
                  <Button size="icon-sm" variant="ghost" disabled={busy || i === team.length - 1} onClick={() => move(m, 1)} aria-label={`Move ${m.name} down`}>
                    <ArrowDown />
                  </Button>
                  <Button size="sm" variant="ghost" onClick={() => setEdit(m)} aria-label={`Edit ${m.name}`}>
                    <Pencil /> Edit
                  </Button>
                  <Button size="icon-sm" variant="danger-ghost" onClick={() => remove(m)} aria-label={`Remove ${m.name}`}>
                    <Trash2 />
                  </Button>
                </div>
              </Card>
            </li>
          ))}
        </ul>
      )}
      {edit && (
        <MemberDialog
          member={edit === "new" ? null : edit}
          photoUrl={edit === "new" ? null : photo(edit)}
          others={team.filter((m) => edit === "new" || m.id !== edit.id).map((m) => m.slug)}
          onClose={() => setEdit(null)}
        />
      )}
    </div>
  );
}

function MemberDialog({ member, photoUrl, others, onClose }: { member: SiteMember | null; photoUrl: string | null; others: string[]; onClose: () => void }) {
  const qc = useQueryClient();
  const [f, setF] = React.useState({
    name: member?.name ?? "",
    role: member?.role ?? "",
    intro: member?.intro ?? "",
    bio: member?.bio ?? "",
    slug: member?.slug ?? "",
    links: member?.links ?? [],
    support: member?.support ?? false,
    published: member?.published ?? false,
  });
  const [slugTouched, setSlugTouched] = React.useState(!!member);
  const [touched, setTouched] = React.useState(false);
  const [picked, setPicked] = React.useState<Picked | null>(null);
  const [dropped, setDropped] = React.useState(false);
  const set = (part: Partial<typeof f>) => {
    setTouched(true);
    setF((old) => ({ ...old, ...part }));
  };
  const slug = slugTouched ? f.slug.trim().toLowerCase() : slugFrom(f.name);
  const slugBad = f.name.trim() || slugTouched ? slugProblem(slug, others) : undefined;
  const linksBad = f.links.some((l) => linkProblem(l));
  const canSave = !!f.name.trim() && !slugBad && !linksBad;

  // Let go of the picture's memory when it's replaced or the dialog closes.
  const pickedUrl = picked?.url;
  React.useEffect(() => (pickedUrl ? () => URL.revokeObjectURL(pickedUrl) : undefined), [pickedUrl]);

  const save = useAction(
    async () => {
      let path: string | null | undefined;
      if (picked) {
        path = `${crypto.randomUUID()}.jpg`;
        const { error } = await files().upload(path, await toJpeg(picked), { contentType: "image/jpeg", cacheControl: "3600" });
        if (error) throw new Error(`The photo didn't upload: ${error.message}`);
      } else if (dropped) path = null;
      try {
        const next = await rpc<SiteMember[]>("admin_site_team_save", {
          p: { ...(member ? { id: member.id } : {}), ...f, slug, links: f.links.map((l) => ({ label: l.label.trim(), url: l.url.trim() })), ...(path === undefined ? {} : { photo: path }) },
        });
        if (path !== undefined && member?.photo) await files().remove([member.photo]);
        return next;
      } catch (e) {
        if (path) await files().remove([path]); // not used after all
        throw e;
      }
    },
    {
      success: member ? "Saved. The website follows within about two minutes." : "Added",
      onSuccess: (r) => {
        qc.setQueryData(KEY, r);
        onClose();
      },
    },
  );
  const submit = () => canSave && !save.isPending && save.mutate();
  const left = (n: number, max: number) => (n > max * 0.8 ? `${max - n} characters left.` : undefined);

  return (
    <Dialog open onOpenChange={(o) => !o && !save.isPending && onClose()}>
      <DialogContent
        size="lg"
        title={member ? `Edit ${member.name}` : "Add a person"}
        description="Only add people who are happy to be on a public page."
        // A stray tap beside the form shouldn't lose what was typed.
        onInteractOutside={(e) => (touched || picked || dropped) && e.preventDefault()}
        footer={
          <>
            <Button variant="ghost" onClick={onClose} disabled={save.isPending}>
              Cancel
            </Button>
            <Button variant="primary" onClick={submit} loading={save.isPending} disabled={!canSave}>
              {member ? "Save" : "Add person"}
            </Button>
          </>
        }
      >
        <form
          className="space-y-4"
          onSubmit={(e) => {
            e.preventDefault();
            submit();
          }}
        >
          <PhotoField
            name={f.name}
            current={dropped ? null : photoUrl}
            picked={picked}
            onPick={(p) => {
              setPicked(p);
              setDropped(false);
            }}
            onRemove={() => {
              if (picked) setPicked(null);
              else setDropped(true);
            }}
          />
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label="Name">
              <Input value={f.name} maxLength={LIMITS.name} onChange={(e) => set({ name: e.target.value })} autoFocus={!member} dir="auto" />
            </Field>
            <Field label="Role" optional hint={left(f.role.length, LIMITS.role) ?? "What they do, such as Features and testing."}>
              <Input value={f.role} maxLength={LIMITS.role} onChange={(e) => set({ role: e.target.value })} dir="auto" />
            </Field>
          </div>
          <Field label="Short line" optional hint={left(f.intro.length, LIMITS.intro) ?? "One sentence, under their name on the Team page."}>
            <Input value={f.intro} maxLength={LIMITS.intro} onChange={(e) => set({ intro: e.target.value })} dir="auto" />
          </Field>
          <Field label="About them" optional hint={left(f.bio.length, LIMITS.bio) ?? "The text on their own page. Leave an empty line to start a new paragraph."}>
            <Textarea value={f.bio} maxLength={LIMITS.bio} rows={6} onChange={(e) => set({ bio: e.target.value })} dir="auto" />
          </Field>
          <Field label="Page address" error={slugBad} hint={`${SITE_URL.replace("https://", "")}/team/${slug || "…"}/${member && slug !== member.slug ? ". Links people already shared to the old address will stop working." : ""}`}>
            <Input
              value={slug}
              maxLength={LIMITS.slug}
              className="font-mono"
              autoCapitalize="none"
              spellCheck={false}
              onChange={(e) => {
                setSlugTouched(true);
                set({ slug: e.target.value });
              }}
            />
          </Field>

          <fieldset className="space-y-3 rounded-xl border border-line p-3">
            <legend className="px-1 text-xs font-medium text-muted">Links on their page</legend>
            {f.links.map((l, i) => (
              <div key={i} className="grid grid-cols-[minmax(0,1fr)_auto] gap-2 sm:grid-cols-[10rem_minmax(0,1fr)_auto]">
                <Input aria-label="Name of the link" placeholder="Facebook" value={l.label} maxLength={LIMITS.linkLabel} onChange={(e) => set({ links: f.links.map((x, j) => (j === i ? { ...x, label: e.target.value } : x)) })} />
                <Input
                  aria-label="Address of the link"
                  type="url"
                  inputMode="url"
                  placeholder="https://"
                  value={l.url}
                  maxLength={300}
                  className="max-sm:col-span-2 max-sm:row-start-2"
                  onChange={(e) => set({ links: f.links.map((x, j) => (j === i ? { ...x, url: e.target.value } : x)) })}
                />
                <Button size="icon" variant="ghost" aria-label="Remove this link" onClick={() => set({ links: f.links.filter((_, j) => j !== i) })}>
                  <X />
                </Button>
                {(l.label || l.url) && linkProblem(l) && <p className="col-span-full text-xs text-bad">{linkProblem(l)}</p>}
              </div>
            ))}
            {f.links.length < LIMITS.links && (
              <Button size="sm" variant="ghost" onClick={() => set({ links: [...f.links, { label: "", url: "" }] })}>
                <Plus /> Add a link
              </Button>
            )}
          </fieldset>

          <Toggle id="team-support" label="On the support team" hint="Shows a Contact support button on their page." checked={f.support} onChange={(support) => set({ support })} />
          <Toggle id="team-shown" label="Show on the website" hint="Off: only staff see them here, and their page and photo are closed to visitors." checked={f.published} onChange={(published) => set({ published })} />
          <button type="submit" hidden />
        </form>
      </DialogContent>
    </Dialog>
  );
}

function Toggle({ id, label, hint, checked, onChange }: { id: string; label: string; hint: string; checked: boolean; onChange: (v: boolean) => void }) {
  return (
    <div className="flex items-start justify-between gap-4">
      <div>
        <Label htmlFor={id}>{label}</Label>
        <p className="mt-0.5 text-xs text-muted">{hint}</p>
      </div>
      <Switch id={id} checked={checked} onCheckedChange={onChange} />
    </div>
  );
}
