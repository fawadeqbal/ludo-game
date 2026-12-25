import type { Metadata } from "next";

import { RequirePermission } from "@/features/auth/gate";
import { TeamPage } from "@/features/website/team-page";
import { P } from "@/lib/permissions";

export const metadata: Metadata = { title: "Website team" };

export default function Page() {
  return (
    <RequirePermission permission={P.ContentEdit}>
      <TeamPage />
    </RequirePermission>
  );
}
