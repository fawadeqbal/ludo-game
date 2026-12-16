"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { KeyRound, Monitor, Plus, ShieldCheck, Smartphone } from "lucide-react";
import * as React from "react";
import { toast } from "sonner";

import { Time } from "@/components/common/bits";
import { useConfirm } from "@/components/common/confirm";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/controls";
import { Field } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { meKey } from "@/features/auth/session";
import { rpc } from "@/lib/api/client";
import type { Me } from "@/lib/api/types";
import { supabase } from "@/lib/supabase";

const mfa = () => supabase().auth.mfa;
const factorsKey = ["auth", "factors"] as const;

const friendly = (e: { message?: string } | null | undefined, fallback: string) => {
  const m = e?.message ?? "";
  if (/invalid|expired/i.test(m)) return "That code didn't work. Wait for the next one in your app and try again.";
  if (/aal2/i.test(m)) return "Enter your authenticator code first (sign out and in again).";
  return m || fallback;
};

/** Scan → confirm with a code. Adds an authenticator app to this account. */
export function TwoFactorSetup({ onDone, backup = false }: { onDone?: () => void; backup?: boolean }) {
  const qc = useQueryClient();
  const [secret, setSecret] = React.useState<{ id: string; secret: string; qr: string } | null>(null);
  const [code, setCode] = React.useState("");

  const start = useMutation({
    mutationFn: async () => {
      // Drop any half-finished setup first: only one may wait for its code.
      const all = await mfa().listFactors();
      for (const f of all.data?.all ?? []) if (f.status === "unverified") await mfa().unenroll({ factorId: f.id });
      const r = await mfa().enroll({ factorType: "totp", friendlyName: `${backup ? "Backup" : "Authenticator"} ${new Date().toISOString().slice(0, 16).replace("T", " ")}`, issuer: "Game Night Admin" });
      if (r.error) throw new Error(friendly(r.error, "Couldn't start two-factor setup"));
      return { id: r.data.id, secret: r.data.totp.secret, qr: r.data.totp.qr_code };
    },
    onSuccess: setSecret,
  });
  const enable = useMutation({
    mutationFn: async () => {
      const r = await mfa().challengeAndVerify({ factorId: secret!.id, code: code.replace(/\s/g, "") });
      if (r.error) throw new Error(friendly(r.error, "Couldn't turn on two-factor"));
    },
    onSuccess: async () => {
      toast.success(backup ? "Backup authenticator added" : "Two-factor is on");
      await Promise.all([qc.invalidateQueries({ queryKey: meKey }), qc.invalidateQueries({ queryKey: factorsKey })]);
      setSecret(null);
      setCode("");
      onDone?.();
    },
  });

  if (!secret) {
    return (
      <div className="space-y-3">
        <p className="text-sm text-text-2">
          {backup
            ? "Add a second phone or app (a backup) so you can still sign in if you lose the first one."
            : "Use an authenticator app (Google Authenticator, 1Password, Authy…). You'll enter a code from it each time you sign in."}
        </p>
        <Button variant={backup ? "secondary" : "primary"} size={backup ? "sm" : "md"} onClick={() => start.mutate()} loading={start.isPending}>
          {backup ? <Plus /> : <ShieldCheck />}
          {backup ? "Add a backup authenticator" : "Set up two-factor"}
        </Button>
      </div>
    );
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-col gap-4 sm:flex-row sm:items-start">
        {/* eslint-disable-next-line @next/next/no-img-element -- generated data URL */}
        <img src={secret.qr} alt="QR code for your authenticator app" width={160} height={160} className="rounded-lg border border-line bg-white p-1" />
        <div className="space-y-2 text-sm">
          <p className="text-text-2">1. Scan this with your authenticator app.</p>
          <p className="text-text-2">Can&apos;t scan? Enter this key:</p>
          <code className="block rounded-md bg-surface-2 px-2 py-1.5 font-mono text-xs break-all text-text">{secret.secret.match(/.{1,4}/g)?.join(" ")}</code>
          <p className="text-text-2">2. Enter the 6-digit code it shows.</p>
        </div>
      </div>
      <form
        className="flex items-end gap-2"
        onSubmit={(e) => {
          e.preventDefault();
          enable.mutate();
        }}
      >
        <Field label="Code" className="w-40">
          <Input inputMode="numeric" autoComplete="one-time-code" value={code} onChange={(e) => setCode(e.target.value)} placeholder="123456" className="font-mono tracking-widest" autoFocus />
        </Field>
        <Button type="submit" variant="primary" loading={enable.isPending} disabled={code.replace(/\s/g, "").length !== 6}>
          Turn on
        </Button>
        <Button variant="ghost" onClick={() => setSecret(null)}>
          Cancel
        </Button>
      </form>
    </div>
  );
}

/** This sign-in still needs the authenticator code (2FA is on for the account). */
export function TwoFactorChallenge({ onDone }: { onDone?: () => void }) {
  const qc = useQueryClient();
  const [code, setCode] = React.useState("");
  const verify = useMutation({
    mutationFn: async () => {
      const f = await mfa().listFactors();
      const totp = f.data?.totp.find((x) => x.status === "verified");
      if (!totp) throw new Error("No authenticator found on this account.");
      const r = await mfa().challengeAndVerify({ factorId: totp.id, code: code.replace(/\s/g, "") });
      if (r.error) throw new Error(friendly(r.error, "Couldn't check the code"));
    },
    onSuccess: async () => {
      await qc.invalidateQueries({ queryKey: meKey });
      onDone?.();
    },
  });
  return (
    <form
      className="flex items-end gap-2"
      onSubmit={(e) => {
        e.preventDefault();
        verify.mutate();
      }}
    >
      <Field label="Authenticator code" className="flex-1">
        <Input leading={<KeyRound />} inputMode="numeric" autoComplete="one-time-code" value={code} onChange={(e) => setCode(e.target.value)} placeholder="123 456" className="font-mono tracking-widest" autoFocus />
      </Field>
      <Button type="submit" variant="primary" loading={verify.isPending} disabled={code.replace(/\s/g, "").length !== 6}>
        Verify
      </Button>
    </form>
  );
}

interface Factor {
  id: string;
  friendly_name?: string;
  status: string;
  created_at: string;
}

/** The authenticators on this account: add a backup, remove one. */
export function TwoFactorManage({ me }: { me: Me }) {
  const qc = useQueryClient();
  const confirm = useConfirm();
  const q = useQuery({
    queryKey: factorsKey,
    queryFn: async () => {
      const r = await mfa().listFactors();
      if (r.error) throw r.error;
      return (r.data.totp as Factor[]).filter((f) => f.status === "verified");
    },
  });
  const factors = q.data ?? [];
  const lastOne = factors.length <= 1;

  return (
    <div className="space-y-4">
      <p className="text-sm text-text-2">
        Two-factor is <span className="font-medium text-ok">on</span>. Every sign-in asks for a code from {factors.length > 1 ? "one of these apps" : "this app"}. Lost your phone? Another owner or admin can reset it for you under Team.
      </p>
      {q.isLoading ? (
        <Skeleton className="h-12" />
      ) : (
        <ul className="divide-y divide-line rounded-lg border border-line">
          {factors.map((f) => (
            <li key={f.id} className="flex items-center gap-3 px-3 py-2.5">
              <Smartphone className="size-4 shrink-0 text-muted" />
              <div className="min-w-0 flex-1">
                <p className="truncate text-sm text-text">{f.friendly_name || "Authenticator app"}</p>
                <p className="text-xs text-muted">
                  Added <Time iso={f.created_at} />
                </p>
              </div>
              <Button
                size="xs"
                variant="danger-ghost"
                disabled={lastOne && me.twoFactorRequired}
                title={lastOne && me.twoFactorRequired ? "Two-factor is required for every staff member" : undefined}
                onClick={() =>
                  void confirm({
                    title: lastOne ? "Turn off two-factor?" : "Remove this authenticator?",
                    description: lastOne ? "Sign-ins will only need the e-mail code." : "Codes from that app won't work any more.",
                    confirmLabel: lastOne ? "Turn off" : "Remove",
                    tone: "danger",
                    action: async () => {
                      const r = await mfa().unenroll({ factorId: f.id });
                      if (r.error) throw new Error(friendly(r.error, "Couldn't remove it"));
                      await Promise.all([qc.invalidateQueries({ queryKey: factorsKey }), qc.invalidateQueries({ queryKey: meKey })]);
                      toast.success(lastOne ? "Two-factor turned off" : "Authenticator removed");
                    },
                  })
                }
              >
                {lastOne ? "Turn off" : "Remove"}
              </Button>
            </li>
          ))}
        </ul>
      )}
      {factors.length < 5 && <TwoFactorSetup backup />}
    </div>
  );
}

interface MySession {
  id: string;
  userAgent: string | null;
  ip: string | null;
  aal: string | null;
  signedInAt: string;
  lastUsedAt: string | null;
  current: boolean;
}

export function SessionsList() {
  const qc = useQueryClient();
  const confirm = useConfirm();
  const q = useQuery({ queryKey: ["auth", "sessions"], queryFn: ({ signal }) => rpc<MySession[]>("admin_my_sessions", undefined, { signal }) });
  if (q.isLoading) return <Skeleton className="my-2 h-24" />;
  const rows = q.data ?? [];
  const others = rows.filter((s) => !s.current).length;
  const end = (id: string | null) =>
    void confirm({
      title: id ? "End this session?" : "Sign out everywhere else?",
      description: id ? "That device will be signed out of Game Night and this panel." : `Signs out ${others} other session${others === 1 ? "" : "s"}, in the game too. This browser stays signed in.`,
      confirmLabel: id ? "End session" : "Sign out others",
      tone: "danger",
      action: async () => {
        await rpc("admin_my_session_end", { p_id: id });
        await qc.invalidateQueries({ queryKey: ["auth", "sessions"] });
      },
    });
  return (
    <>
      <ul className="divide-y divide-line">
        {rows.map((s) => (
          <li key={s.id} className="flex items-center gap-3 py-2.5">
            <Monitor className="size-4 shrink-0 text-muted" />
            <div className="min-w-0 flex-1">
              <p className="flex items-center gap-2 truncate text-sm text-text">
                {describeAgent(s.userAgent)}
                {s.current && <Badge tone="ok">This browser</Badge>}
                {s.aal === "aal2" && <Badge tone="trust">2FA</Badge>}
              </p>
              <p className="text-xs text-muted">
                {s.ip ?? "unknown IP"} · signed in <Time iso={s.signedInAt} /> · last used <Time iso={s.lastUsedAt} />
              </p>
            </div>
            {!s.current && (
              <Button size="xs" variant="ghost" onClick={() => end(s.id)}>
                End
              </Button>
            )}
          </li>
        ))}
      </ul>
      {others > 0 && (
        <div className="border-t border-line py-2.5">
          <Button size="sm" variant="danger-ghost" onClick={() => end(null)}>
            Sign out everywhere else
          </Button>
        </div>
      )}
    </>
  );
}

export function describeAgent(ua: string | null): string {
  if (!ua) return "Unknown device";
  const browser = /Edg\//.test(ua) ? "Edge" : /Chrome\//.test(ua) ? "Chrome" : /Firefox\//.test(ua) ? "Firefox" : /Safari\//.test(ua) ? "Safari" : "Browser";
  const os = /Windows/.test(ua) ? "Windows" : /Mac OS X/.test(ua) ? "macOS" : /Android/.test(ua) ? "Android" : /iPhone|iPad/.test(ua) ? "iOS" : /Linux/.test(ua) ? "Linux" : "";
  return os ? `${browser} on ${os}` : browser;
}
