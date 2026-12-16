"use client";

import { useQueryClient } from "@tanstack/react-query";
import { KeyRound, Mail } from "lucide-react";
import { useRouter, useSearchParams } from "next/navigation";
import * as React from "react";

import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Field } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { ApiError, rpc } from "@/lib/api/client";
import type { Me } from "@/lib/api/types";
import { supabase } from "@/lib/supabase";

import { meKey } from "./session";

/** Digits in Game Night's e-mail sign-in code (js/config.js → otpLength). */
const CODE_LENGTH = 6;

type Step = { kind: "email" } | { kind: "code" } | { kind: "mfa"; factorId: string };

/** The Game Night e-mail code, then (when it's set up) the authenticator code. */
export function LoginForm() {
  const router = useRouter();
  const params = useSearchParams();
  const qc = useQueryClient();
  const [step, setStep] = React.useState<Step>({ kind: "email" });
  const [email, setEmail] = React.useState("");
  const [code, setCode] = React.useState("");
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const [sentTo, setSentTo] = React.useState<string | null>(null);

  const done = async () => {
    // Only staff get in: check before leaving the sign-in screen.
    try {
      const me = await rpc<Me>("admin_me", undefined, { noRedirect: true });
      qc.setQueryData(meKey, me);
    } catch (err) {
      const e = err as ApiError;
      if (e.code === "NOT_STAFF") {
        await supabase().auth.signOut({ scope: "local" });
        setStep({ kind: "email" });
        setCode("");
        throw new Error("This account isn't on the Game Night staff. Ask an owner to add you under Team.");
      }
      throw e;
    }
    const next = params.get("next");
    // Only same-site paths, never an absolute URL.
    router.replace(next && next.startsWith("/") && !next.startsWith("//") ? next : "/");
  };

  const afterEmailCode = async () => {
    const { data, error: e } = await supabase().auth.mfa.getAuthenticatorAssuranceLevel();
    if (e) throw e;
    if (data.nextLevel === "aal2" && data.currentLevel !== "aal2") {
      const f = await supabase().auth.mfa.listFactors();
      const totp = f.data?.totp.find((x) => x.status === "verified");
      if (totp) {
        setStep({ kind: "mfa", factorId: totp.id });
        setCode("");
        return;
      }
    }
    await done();
  };

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      if (step.kind === "email") {
        const addr = email.trim().toLowerCase();
        const r = await supabase().auth.signInWithOtp({ email: addr, options: { shouldCreateUser: false } });
        if (r.error) throw /signups not allowed|not found/i.test(r.error.message) ? new Error("No Game Night account uses this e-mail.") : r.error;
        setSentTo(addr);
        setStep({ kind: "code" });
        setCode("");
      } else if (step.kind === "code") {
        const r = await supabase().auth.verifyOtp({ email: sentTo ?? email.trim().toLowerCase(), token: code.replace(/\s/g, ""), type: "email" });
        if (r.error) throw /expired|invalid/i.test(r.error.message) ? new Error("That code is wrong or has expired. Check the newest e-mail, or send a new code.") : r.error;
        await afterEmailCode();
      } else {
        const r = await supabase().auth.mfa.challengeAndVerify({ factorId: step.factorId, code: code.replace(/\s/g, "") });
        if (r.error) throw /invalid|expired/i.test(r.error.message) ? new Error("That code didn't work. Wait for the next one in your app and try again.") : r.error;
        await done();
      }
    } catch (err) {
      setError((err as Error).message || "Something went wrong");
    }
    setBusy(false);
  };

  const resend = async () => {
    if (!sentTo) return;
    setBusy(true);
    setError(null);
    const r = await supabase().auth.signInWithOtp({ email: sentTo, options: { shouldCreateUser: false } });
    setError(r.error ? r.error.message : null);
    setBusy(false);
  };

  const title = step.kind === "email" ? "Sign in" : step.kind === "code" ? "Check your e-mail" : "Two-factor code";
  const sub =
    step.kind === "email"
      ? "Use the e-mail of your Game Night account. We'll send you a sign-in code."
      : step.kind === "code"
        ? `We sent a ${CODE_LENGTH}-digit code to ${sentTo}. It works once.`
        : "Enter the 6-digit code from your authenticator app.";

  return (
    <Card className="p-6">
      <h1 className="text-lg font-semibold text-text">{title}</h1>
      <p className="mt-1 text-sm text-muted">{sub}</p>
      <form onSubmit={submit} className="mt-5 space-y-4">
        {step.kind === "email" ? (
          <Field label="E-mail">
            <Input leading={<Mail />} type="email" autoComplete="username" required value={email} onChange={(e) => setEmail(e.target.value)} autoFocus />
          </Field>
        ) : (
          <Field label="Code">
            <Input
              leading={<KeyRound />}
              inputMode="numeric"
              autoComplete="one-time-code"
              required
              value={code}
              onChange={(e) => setCode(e.target.value)}
              autoFocus
              placeholder={step.kind === "code" ? "123456" : "123 456"}
              className="font-mono tracking-widest"
            />
          </Field>
        )}
        {error && (
          <p role="alert" className="rounded-lg bg-bad-soft px-3 py-2 text-sm text-bad">
            {error}
          </p>
        )}
        <Button type="submit" variant="primary" size="lg" className="w-full" loading={busy}>
          {step.kind === "email" ? "Send code" : step.kind === "code" ? "Sign in" : "Verify and sign in"}
        </Button>
        {step.kind === "code" && (
          <div className="flex gap-2">
            <Button variant="ghost" size="sm" className="flex-1" onClick={() => void resend()} disabled={busy}>
              Send a new code
            </Button>
            <Button variant="ghost" size="sm" className="flex-1" onClick={() => setStep({ kind: "email" })}>
              Use a different e-mail
            </Button>
          </div>
        )}
        {step.kind === "mfa" && (
          <Button
            variant="ghost"
            size="sm"
            className="w-full"
            onClick={() => {
              void supabase().auth.signOut({ scope: "local" });
              setStep({ kind: "email" });
            }}
          >
            Use a different account
          </Button>
        )}
      </form>
    </Card>
  );
}
