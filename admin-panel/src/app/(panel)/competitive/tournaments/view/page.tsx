"use client";

import { RequirePermission } from "@/features/auth/gate";
import { TournamentPage } from "@/features/competitive/tournament-page";
import { useIdParam } from "@/hooks/use-id-param";
import { P } from "@/lib/permissions";

export default function Page() {
  const id = useIdParam();
  return (
    <RequirePermission permission={P.CompetitiveView}>
      <TournamentPage id={id} />
    </RequirePermission>
  );
}
