import type { Metadata } from "next";

import { RequirePermission } from "@/features/auth/gate";
import { GamesPage } from "@/features/games/settings-page";
import { P } from "@/lib/permissions";

export const metadata: Metadata = { title: "Games and tables" };

export default function Page() {
  return (
    <RequirePermission permission={P.OpsSettings}>
      <GamesPage />
    </RequirePermission>
  );
}
