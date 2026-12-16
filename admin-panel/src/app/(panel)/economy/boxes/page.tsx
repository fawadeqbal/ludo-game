import type { Metadata } from "next";

import { RequirePermission } from "@/features/auth/gate";
import { BoxesPage } from "@/features/economy/boxes-page";
import { P } from "@/lib/permissions";

export const metadata: Metadata = { title: "Lucky boxes" };

export default function Page() {
  return (
    <RequirePermission permission={P.EconomyView}>
      <BoxesPage />
    </RequirePermission>
  );
}
