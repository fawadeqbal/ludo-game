import type { Metadata } from "next";

import { RequirePermission } from "@/features/auth/gate";
import { TournamentsPage } from "@/features/competitive/tournaments-page";
import { P } from "@/lib/permissions";

export const metadata: Metadata = { title: "Tournaments" };

export default function Page() {
  return (
    <RequirePermission permission={P.CompetitiveView}>
      <TournamentsPage />
    </RequirePermission>
  );
}
