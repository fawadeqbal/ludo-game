import type { Metadata } from "next";

import { RequirePermission } from "@/features/auth/gate";
import { ClubsPage } from "@/features/competitive/clubs-page";
import { P } from "@/lib/permissions";

export const metadata: Metadata = { title: "Clubs" };

export default function Page() {
  return (
    <RequirePermission permission={P.CompetitiveView}>
      <ClubsPage />
    </RequirePermission>
  );
}
