import type { Metadata } from "next";

import { RequirePermission } from "@/features/auth/gate";
import { PlayersPage } from "@/features/players/players-page";
import { P } from "@/lib/permissions";

export const metadata: Metadata = { title: "Players" };

export default function Page() {
  return (
    <RequirePermission permission={P.PlayersView}>
      <PlayersPage />
    </RequirePermission>
  );
}
