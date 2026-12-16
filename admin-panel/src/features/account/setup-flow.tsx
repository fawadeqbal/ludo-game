"use client";

import { useRouter } from "next/navigation";
import * as React from "react";

import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/controls";
import { useMe, useSignOut } from "@/features/auth/session";

import { TwoFactorChallenge, TwoFactorSetup } from "./security";

type Stage = "challenge" | "2fa" | "done";

/** Required steps before the panel opens: the authenticator code, or setting one up when the panel requires 2FA. */
export function SetupFlow() {
  const me = useMe();
  const router = useRouter();
  const signOut = useSignOut();
  const [finished, setFinished] = React.useState(false);

  const stage: Stage | null = !me.data ? null : me.data.twoFactorChallengeRequired ? "challenge" : !finished && me.data.twoFactorSetupRequired ? "2fa" : "done";

  React.useEffect(() => {
    // Nothing to do here (opened by hand, or the code was just entered): go to the panel.
    if (me.data && !me.data.twoFactorChallengeRequired && !me.data.twoFactorSetupRequired && !finished) router.replace("/");
  }, [me.data, finished, router]);

  if (!stage) return <Skeleton className="h-80 rounded-xl" />;

  return (
    <Card className="p-6">
      <p className="text-xs font-medium text-primary">Secure your account</p>
      {stage === "challenge" && (
        <>
          <h1 className="mt-1 text-lg font-semibold text-text">Enter your authenticator code</h1>
          <p className="mt-1 mb-5 text-sm text-muted">Two-factor is on for your account. Enter the 6-digit code from your app to open the panel.</p>
          <TwoFactorChallenge />
        </>
      )}
      {stage === "2fa" && (
        <>
          <h1 className="mt-1 text-lg font-semibold text-text">Turn on two-factor</h1>
          <p className="mt-1 mb-5 text-sm text-muted">Staff accounts here need a code from your phone at sign-in.</p>
          <TwoFactorSetup onDone={() => setFinished(true)} />
        </>
      )}
      {stage === "done" && (
        <>
          <h1 className="mt-1 text-lg font-semibold text-text">You&apos;re all set</h1>
          <p className="mt-1 mb-5 text-sm text-muted">Your account is secured.</p>
          <Button variant="primary" className="w-full" onClick={() => router.replace("/")}>
            Open the admin panel
          </Button>
        </>
      )}
      <Button variant="ghost" size="sm" className="mt-4 w-full" onClick={() => void signOut()}>
        Sign out
      </Button>
    </Card>
  );
}
