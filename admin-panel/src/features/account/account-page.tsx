"use client";

import { Time } from "@/components/common/bits";
import { DescriptionList, PageHeader } from "@/components/common/page";
import { Badge } from "@/components/ui/badge";
import { Card, CardBody, CardHeader } from "@/components/ui/card";
import { Avatar } from "@/components/ui/controls";
import { useMe } from "@/features/auth/session";
import { avatarUrl } from "@/lib/supabase";

import { SessionsList, TwoFactorManage, TwoFactorSetup } from "./security";

export function AccountPage() {
  const { data: me } = useMe();
  if (!me) return null;

  return (
    <div className="mx-auto max-w-3xl">
      <PageHeader title="Your account" description="Your profile, two-factor and where you're signed in." />
      <div className="space-y-5">
        <Card>
          <CardHeader title="Profile" description="Your name and photo come from your Game Night profile. Change them in the game." />
          <CardBody className="space-y-4">
            <div className="flex items-center gap-3">
              <Avatar src={avatarUrl(me.avatarPath) ?? undefined} name={me.name} size={44} />
              <div>
                <p className="font-medium text-text">{me.name}</p>
                <p className="text-sm text-muted">{me.email}</p>
              </div>
            </div>
            <DescriptionList
              items={[
                { label: "Role", value: <Badge tone="primary">{me.role.name}</Badge> },
                { label: "On the staff since", value: <Time iso={me.createdAt} mode="date" /> },
                { label: "Last opened the panel", value: <Time iso={me.lastLoginAt} /> },
                { label: "Sign-in", value: "E-mail code" + (me.twoFactorEnabled ? " + authenticator" : "") },
              ]}
            />
          </CardBody>
        </Card>

        <Card>
          <CardHeader title="Two-factor authentication" description="A code from your phone at every sign-in." actions={me.twoFactorEnabled ? <Badge tone="ok">On</Badge> : <Badge tone="warn">Off</Badge>} />
          <CardBody>{me.twoFactorEnabled ? <TwoFactorManage me={me} /> : <TwoFactorSetup />}</CardBody>
        </Card>

        <Card>
          <CardHeader title="Where you're signed in" description="Your Game Night account's sign-ins, in the game and here." />
          <CardBody className="py-1">
            <SessionsList />
          </CardBody>
        </Card>
      </div>
    </div>
  );
}
