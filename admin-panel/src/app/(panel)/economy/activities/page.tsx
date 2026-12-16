import type { Metadata } from "next";

import { RequirePermission } from "@/features/auth/gate";
import { ActivitiesPage } from "@/features/economy/activities-page";
import { P } from "@/lib/permissions";

export const metadata: Metadata = { title: "Activities" };

export default function Page() {
  return (
    <RequirePermission permission={P.EconomyView}>
      <ActivitiesPage />
    </RequirePermission>
  );
}
