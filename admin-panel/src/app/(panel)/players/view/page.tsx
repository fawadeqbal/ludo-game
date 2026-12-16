"use client";

import { RequirePermission } from "@/features/auth/gate";
import { PlayerPage } from "@/features/players/player-page";
import { useIdParam } from "@/hooks/use-id-param";
import { P } from "@/lib/permissions";

export default function Page() {
  const id = useIdParam();
  return (
    <RequirePermission permission={P.PlayersView}>
      <PlayerPage id={id} />
    </RequirePermission>
  );
}
