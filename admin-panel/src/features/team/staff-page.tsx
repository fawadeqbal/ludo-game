"use client";

import { ShieldCheck, ShieldOff, UserCog, UserPlus } from "lucide-react";
import { useRouter } from "next/navigation";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import * as React from "react";
import { toast } from "sonner";

import { Time } from "@/components/common/bits";
import { PageHeader } from "@/components/common/page";
import { StatusBadge } from "@/components/common/status";
import { DataTable, type Column } from "@/components/data-table/data-table";
import { FilterBar, FilterSelect, SearchInput } from "@/components/data-table/filters";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Avatar, Switch } from "@/components/ui/controls";
import { Dialog, DialogContent } from "@/components/ui/dialog";
import { Field } from "@/components/ui/field";
import { Input, NativeSelect } from "@/components/ui/input";
import { Can, useMe } from "@/features/auth/session";
import { useAction } from "@/hooks/use-action";
import { useUrlState } from "@/hooks/use-url-state";
import { rpc } from "@/lib/api/client";
import type { SecuritySettings, Staff } from "@/lib/api/types";
import { P } from "@/lib/permissions";
import { avatarUrl } from "@/lib/supabase";

import { staffHref, teamKeys, useRoles, useStaff } from "./api";

export function StaffPage() {
  const router = useRouter();
  const { data: me } = useMe();
  const [f, setF] = useUrlState({ q: "", status: "", roleId: "" });
  const staff = useStaff(f);
  const roles = useRoles();
  const [inviting, setInviting] = React.useState(false);

  const columns: Column<Staff>[] = [
    {
      id: "who",
      header: "Person",
      cell: (s) => (
        <span className="flex items-center gap-2.5">
          <Avatar src={avatarUrl(s.avatarPath) ?? undefined} name={s.name} size={30} />
          <span className="min-w-0">
            <span className="block text-sm font-medium text-text">
              {s.name} {s.id === me?.id && <span className="text-xs font-normal text-muted">(you)</span>}
            </span>
            <span className="block truncate text-xs text-muted">{s.email}</span>
          </span>
        </span>
      ),
      className: "min-w-60",
    },
    { id: "role", header: "Role", cell: (s) => <Badge tone={s.role.key === "owner" ? "primary" : "neutral"}>{s.role.name}</Badge> },
    {
      id: "2fa",
      header: "2FA",
      cell: (s) =>
        s.twoFactorEnabled ? (
          <span className="inline-flex items-center gap-1 text-xs text-ok">
            <ShieldCheck className="size-3.5" /> On
          </span>
        ) : (
          <span className="inline-flex items-center gap-1 text-xs text-warn">
            <ShieldOff className="size-3.5" /> Off
          </span>
        ),
    },
    { id: "status", header: "Status", cell: (s) => <StatusBadge status={s.status} /> },
    { id: "seen", header: "Last in the panel", cell: (s) => <Time iso={s.lastLoginAt} className="text-text-2" />, className: "hidden md:table-cell" },
  ];

  return (
    <div>
      <PageHeader
        title="Staff"
        description="People who can use this panel. They sign in with their own Game Night account; what each person can do comes from their role."
        actions={
          <Can permission={P.StaffManage}>
            <Button variant="primary" onClick={() => setInviting(true)}>
              <UserPlus /> Add person
            </Button>
          </Can>
        }
      />
      <Can permission={P.StaffManage}>
        <SecurityCard />
      </Can>
      <DataTable
        columns={columns}
        rows={staff.data ?? []}
        getRowId={(s) => s.id}
        loading={staff.isLoading}
        error={staff.error}
        onRetry={() => void staff.refetch()}
        onRowClick={(s) => router.push(staffHref(s.id))}
        rowClassName={(s) => (s.status === "DISABLED" ? "opacity-60" : undefined)}
        empty={{ icon: UserCog, title: "No staff match" }}
        toolbar={
          <FilterBar>
            <SearchInput value={f.q} onChange={(q) => setF({ q })} placeholder="Name or e-mail" />
            <FilterSelect label="Role" value={f.roleId} onChange={(roleId) => setF({ roleId })} options={(roles.data ?? []).map((r) => ({ value: r.id, label: r.name }))} />
            <FilterSelect label="Status" value={f.status} onChange={(status) => setF({ status })} options={[{ value: "ACTIVE", label: "Active" }, { value: "DISABLED", label: "Disabled" }]} />
          </FilterBar>
        }
      />
      {inviting && <InviteDialog onClose={() => setInviting(false)} />}
    </div>
  );
}

/** Owners and admins: require an authenticator code from every staff member. */
function SecurityCard() {
  const qc = useQueryClient();
  const { data: me } = useMe();
  const q = useQuery({ queryKey: ["team", "security"], queryFn: ({ signal }) => rpc<SecuritySettings>("admin_security_get", undefined, { signal }) });
  const [busy, setBusy] = React.useState(false);
  const set = async (on: boolean) => {
    setBusy(true);
    try {
      await rpc("admin_security_set", { p_require_2fa: on });
      toast.success(on ? "Two-factor is now required for every staff member" : "Two-factor is now optional");
      await Promise.all([qc.invalidateQueries({ queryKey: ["team", "security"] }), qc.invalidateQueries({ queryKey: ["auth", "me"] })]);
    } catch (e) {
      toast.error((e as Error).message);
    }
    setBusy(false);
  };
  return (
    <div className="mb-4 flex items-center gap-3 rounded-xl border border-line bg-surface p-4 shadow-card">
      <span className="flex size-9 shrink-0 items-center justify-center rounded-lg bg-trust-soft text-trust">
        <ShieldCheck className="size-4" />
      </span>
      <div className="min-w-0 flex-1">
        <p className="text-sm font-medium text-text">Require two-factor for everyone</p>
        <p className="text-xs text-muted">
          {q.data?.require2fa
            ? "Every staff member needs an authenticator code to open the panel."
            : me?.twoFactorEnabled
              ? "Off: staff choose for themselves. People without an authenticator set one up at their next visit when you turn this on."
              : "Off. Turn on two-factor for your own account first (Your account), then you can require it."}
        </p>
      </div>
      <Switch checked={!!q.data?.require2fa} disabled={!q.data || busy || (!q.data.require2fa && !me?.twoFactorEnabled)} onCheckedChange={(v) => void set(v)} aria-label="Require two-factor for everyone" />
    </div>
  );
}

function InviteDialog({ onClose }: { onClose: () => void }) {
  const roles = useRoles();
  const router = useRouter();
  const [email, setEmail] = React.useState("");
  const [roleId, setRoleId] = React.useState("");
  const [result, setResult] = React.useState<Staff | null>(null);
  const defaultRole = roles.data?.find((r) => r.key === "viewer")?.id ?? roles.data?.[0]?.id ?? "";
  const role = roleId || defaultRole;
  const invite = useAction(() => rpc<Staff>("admin_staff_add", { p_email: email.trim(), p_role: role }), { invalidate: [teamKeys.all], onSuccess: (r) => setResult(r) });

  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      {result ? (
        <DialogContent
          title={`${result.name} is added`}
          description={`They can open ${typeof window === "undefined" ? "the panel" : window.location.origin + "/admin/"} and sign in with ${result.email}. Game Night e-mails them a sign-in code.`}
          footer={
            <>
              <Button variant="ghost" onClick={() => router.push(staffHref(result.id))}>
                Open their page
              </Button>
              <Button variant="primary" onClick={onClose}>
                Done
              </Button>
            </>
          }
        >
          <p className="text-sm text-text-2">
            Role: <Badge tone="primary">{result.role.name}</Badge>
          </p>
        </DialogContent>
      ) : (
        <DialogContent
          title="Add a person"
          description="They need a Game Night account first: they sign in to the game once with this e-mail. Then they use the same e-mail here."
          footer={
            <>
              <Button variant="ghost" onClick={onClose}>
                Cancel
              </Button>
              <Button variant="primary" loading={invite.isPending} disabled={!email.includes("@") || !role} onClick={() => invite.mutate()}>
                Add
              </Button>
            </>
          }
        >
          <div className="space-y-4">
            <Field label="Their Game Night e-mail">
              <Input type="email" value={email} onChange={(e) => setEmail(e.target.value)} autoFocus />
            </Field>
            <Field label="Role" hint={roles.data?.find((r) => r.id === role)?.description}>
              <NativeSelect value={role} onChange={(e) => setRoleId(e.target.value)}>
                {(roles.data ?? []).map((r) => (
                  <option key={r.id} value={r.id}>
                    {r.name}
                  </option>
                ))}
              </NativeSelect>
            </Field>
          </div>
        </DialogContent>
      )}
    </Dialog>
  );
}
