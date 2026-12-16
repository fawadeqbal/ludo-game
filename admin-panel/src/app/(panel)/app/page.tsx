import type { Metadata } from "next";

import { SettingsPage } from "@/features/app/settings-page";
import { RequirePermission } from "@/features/auth/gate";
import { P } from "@/lib/permissions";

export const metadata: Metadata = { title: "Switches and maintenance" };

export default function Page() {
  return (
    <RequirePermission permission={P.OpsSettings}>
      <SettingsPage />
    </RequirePermission>
  );
}
