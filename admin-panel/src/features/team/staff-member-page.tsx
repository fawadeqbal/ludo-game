"use client";

import { useQueryClient } from "@tanstack/react-query";
import { LogOut, ShieldOff, Trash2, UserCheck, UserX } from "lucide-react";
import * as React from "react";
import { toast } from "sonner";

import { Time } from "@/components/common/bits";
import { useConfirm } from "@/components/common/confirm";
import { DescriptionList, ErrorState, PageHeader } from "@/components/common/page";
import { StatusBadge } from "@/components/common/status";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardBody, CardHeader } from "@/components/ui/card";
import { Avatar, Skeleton } from "@/components/ui/controls";
import { Dialog, DialogContent } from "@/components/ui/dialog";
import { Field } from "@/components/ui/field";
import { NativeSelect } from "@/components/ui/input";
import { describeAgent } from "@/features/account/security";
import { AuditTable } from "@/features/audit/audit-table";
import { useCan, useMe } from "@/features/auth/session";
import { useRouter } from "next/navigation";

import { useCursorQuery } from "@/hooks/use-cursor-query";
import { rpc } from "@/lib/api/client";
import type { AuditEntry, Page, Staff } from "@/lib/api/types";
import { P } from "@/lib/permissions";
import { avatarUrl } from "@/lib/supabase";

import { teamKeys, useRoles, useStaffMember } from "./api";

export function StaffMemberPage({ id }: { id: string }) {
  const q = useStaffMember(id);
  const can = useCan();
  const { data: me } = useMe();
  const actions = useCursorQuery<AuditEntry>(["team", "member", id, "actions"], (cursor, signal) => rpc<Page<AuditEntry>>("admin_audit_list", { p_actor: id, p_cursor: cursor ?? null, p_limit: 20 }, { signal }), { enabled: can(P.AuditView) });
  if (q.error) return <ErrorState error={q.error} onRetry={() => void q.refetch()} />;
  if (!q.data) return <Skeleton className="h-96" />;
  const s = q.data;
  const self = s.id === me?.id;

  return (
    <div>
      <PageHeader
        back={{ href: "/team", label: "Staff" }}
        title={
          <span className="flex items-center gap-3">
            <Avatar src={avatarUrl(s.avatarPath) ?? undefined} name={s.name} size={40} />
            <span>
              {s.name}
              <span className="block text-sm font-normal text-muted">{s.email}</span>
            </span>
          </span>
        }
        actions={can(P.StaffManage) && !self ? <MemberActions s={s} /> : undefined}
      />
      <div className="grid gap-5 xl:grid-cols-[1fr_360px]">
        <div className="min-w-0 space-y-3">
          <h2 className="text-sm font-semibold text-text">What they did</h2>
          {can(P.AuditView) ? (
            <AuditTable rows={actions.rows} loading={actions.isLoading} error={actions.error} onRetry={actions.refetch} hasMore={actions.hasNextPage} loadingMore={actions.isFetchingNextPage} onLoadMore={actions.fetchNextPage} />
          ) : (
            <p className="text-sm text-muted">Seeing someone&apos;s actions needs the audit log permission.</p>
          )}
        </div>
        <aside className="space-y-5">
          <Card>
            <CardHeader title="Access" />
            <CardBody>
              <DescriptionList
                columns={1}
                items={[
                  { label: "Role", value: <Badge tone="primary">{s.role.name}</Badge> },
                  { label: "Status", value: <StatusBadge status={s.status} /> },
                  { label: "Two-factor", value: s.twoFactorEnabled ? <Badge tone="ok">On</Badge> : <Badge tone="warn">Off</Badge> },
                  { label: "Last in the panel", value: <Time iso={s.lastLoginAt} /> },
                  { label: "Last sign-in", value: <Time iso={s.lastSignInAt} /> },
                  { label: "Added", value: <Time iso={s.createdAt} mode="date" /> },
                  { label: "Added by", value: s.addedBy?.name ?? "SQL editor" },
                ]}
              />
            </CardBody>
          </Card>
          <Card>
            <CardHeader title="Signed in on" />
            <CardBody className="py-1">
              {!s.sessions?.length ? (
                <p className="py-3 text-sm text-muted">No active sessions.</p>
              ) : (
                <ul className="divide-y divide-line">
                  {s.sessions.map((x) => (
                    <li key={x.id} className="py-2.5">
                      <p className="text-sm text-text">{describeAgent(x.userAgent)}</p>
                      <p className="text-xs text-muted">
                        {x.ip ?? "unknown IP"} · signed in <Time iso={x.signedInAt} /> · last used <Time iso={x.lastUsedAt} />
                      </p>
                    </li>
                  ))}
                </ul>
              )}
            </CardBody>
          </Card>
        </aside>
      </div>
    </div>
  );
}

function MemberActions({ s }: { s: Staff }) {
  const confirm = useConfirm();
  const qc = useQueryClient();
  const [roleOpen, setRoleOpen] = React.useState(false);
  const router = useRouter();
  const refresh = () => qc.invalidateQueries({ queryKey: teamKeys.all });
  const run = (title: string, description: string, call: () => Promise<unknown>, opts: { danger?: boolean; label: string }) =>
    void confirm({
      title,
      description,
      confirmLabel: opts.label,
      tone: opts.danger ? "danger" : "primary",
      action: async () => {
        await call();
        await refresh();
      },
    });

  return (
    <>
      <Button onClick={() => setRoleOpen(true)}>Change role</Button>
      {s.twoFactorEnabled && (
        <Button onClick={() => run(`Reset ${s.name}'s two-factor?`, "For a lost phone. They're signed out and set up 2FA again.", () => rpc("admin_staff_reset_2fa", { p_id: s.id }), { label: "Reset 2FA" })}>
          <ShieldOff /> Reset 2FA
        </Button>
      )}
      <Button variant="ghost" onClick={() => run(`Sign ${s.name} out everywhere?`, "Every device they use is signed out, in the game too.", () => rpc("admin_staff_sign_out", { p_id: s.id }), { label: "Sign out" })}>
        <LogOut /> Sign out
      </Button>
      {s.status === "ACTIVE" ? (
        <Button variant="danger-ghost" onClick={() => run(`Disable ${s.name}?`, "They can't open the panel any more. They can still play Game Night, and their history stays.", () => rpc("admin_staff_set_status", { p_id: s.id, p_active: false }), { danger: true, label: "Disable" })}>
          <UserX /> Disable
        </Button>
      ) : (
        <Button onClick={() => run(`Enable ${s.name}?`, "They can open the panel again.", () => rpc("admin_staff_set_status", { p_id: s.id, p_active: true }), { label: "Enable" })}>
          <UserCheck /> Enable
        </Button>
      )}
      <Button
        variant="danger-ghost"
        onClick={() =>
          void confirm({
            title: `Remove ${s.name} from the staff?`,
            description: "They lose access to this panel. Their Game Night account and the audit log stay.",
            confirmLabel: "Remove",
            tone: "danger",
            reason: { label: "Reason (optional)" },
            action: async ({ reason }) => {
              await rpc("admin_staff_remove", { p_id: s.id, p_reason: reason });
              await refresh();
              router.replace("/team");
            },
          })
        }
      >
        <Trash2 /> Remove
      </Button>
      {roleOpen && <RoleDialog s={s} onClose={() => setRoleOpen(false)} />}
    </>
  );
}

function RoleDialog({ s, onClose }: { s: Staff; onClose: () => void }) {
  const roles = useRoles();
  const qc = useQueryClient();
  const [roleId, setRoleId] = React.useState(s.role.id);
  const [busy, setBusy] = React.useState(false);
  const save = async () => {
    setBusy(true);
    try {
      await rpc("admin_staff_set_role", { p_id: s.id, p_role: roleId });
      toast.success("Role changed — it applies right away");
      await qc.invalidateQueries({ queryKey: teamKeys.all });
      onClose();
    } catch (e) {
      toast.error((e as Error).message);
      setBusy(false);
    }
  };
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent
        size="sm"
        title={`Change ${s.name}'s role`}
        footer={
          <>
            <Button variant="ghost" onClick={onClose}>
              Cancel
            </Button>
            <Button variant="primary" loading={busy} disabled={roleId === s.role.id} onClick={() => void save()}>
              Save
            </Button>
          </>
        }
      >
        <Field label="Role" hint={roles.data?.find((r) => r.id === roleId)?.description}>
          <NativeSelect value={roleId} onChange={(e) => setRoleId(e.target.value)}>
            {(roles.data ?? []).map((r) => (
              <option key={r.id} value={r.id}>
                {r.name}
              </option>
            ))}
          </NativeSelect>
        </Field>
      </DialogContent>
    </Dialog>
  );
}
