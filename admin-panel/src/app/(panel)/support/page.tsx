import type { Metadata } from "next";

import { RequirePermission } from "@/features/auth/gate";
import { TicketsPage } from "@/features/support/tickets-page";
import { P } from "@/lib/permissions";

export const metadata: Metadata = { title: "Support tickets" };

export default function Page() {
  return (
    <RequirePermission permission={P.TicketsView}>
      <TicketsPage />
    </RequirePermission>
  );
}
