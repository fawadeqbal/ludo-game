import type { Metadata } from "next";

import { RequirePermission } from "@/features/auth/gate";
import { LooksPage } from "@/features/economy/looks-page";
import { P } from "@/lib/permissions";

export const metadata: Metadata = { title: "Shop looks" };

export default function Page() {
  return (
    <RequirePermission permission={P.EconomyView}>
      <LooksPage />
    </RequirePermission>
  );
}
