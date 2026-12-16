import type { Metadata } from "next";

import { RequirePermission } from "@/features/auth/gate";
import { StorePage } from "@/features/economy/store-page";
import { P } from "@/lib/permissions";

export const metadata: Metadata = { title: "Store offers" };

export default function Page() {
  return (
    <RequirePermission permission={P.EconomyView}>
      <StorePage />
    </RequirePermission>
  );
}
