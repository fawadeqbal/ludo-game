import type { Metadata } from "next";

import { RequirePermission } from "@/features/auth/gate";
import { SeasonsPage } from "@/features/competitive/seasons-page";
import { P } from "@/lib/permissions";

export const metadata: Metadata = { title: "Seasons" };

export default function Page() {
  return (
    <RequirePermission permission={P.CompetitiveView}>
      <SeasonsPage />
    </RequirePermission>
  );
}
