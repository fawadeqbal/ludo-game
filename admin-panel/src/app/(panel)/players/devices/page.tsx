import type { Metadata } from "next";

import { RequirePermission } from "@/features/auth/gate";
import { DevicesPage } from "@/features/players/devices-page";
import { P } from "@/lib/permissions";

export const metadata: Metadata = { title: "Devices" };

export default function Page() {
  return (
    <RequirePermission permission={P.PlayersView}>
      <DevicesPage />
    </RequirePermission>
  );
}
