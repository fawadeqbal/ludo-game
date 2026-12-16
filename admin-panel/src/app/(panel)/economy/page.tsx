import type { Metadata } from "next";

import { RequirePermission } from "@/features/auth/gate";
import { RewardsPage } from "@/features/economy/rewards-page";
import { P } from "@/lib/permissions";

export const metadata: Metadata = { title: "Rewards and prices" };

export default function Page() {
  return (
    <RequirePermission permission={P.EconomyView}>
      <RewardsPage />
    </RequirePermission>
  );
}
