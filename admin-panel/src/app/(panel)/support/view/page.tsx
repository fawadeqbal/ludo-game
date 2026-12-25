"use client";

import { RequirePermission } from "@/features/auth/gate";
import { TicketPage } from "@/features/support/ticket-page";
import { useIdParam } from "@/hooks/use-id-param";
import { P } from "@/lib/permissions";

export default function Page() {
  const id = Number(useIdParam());
  return (
    <RequirePermission permission={P.TicketsView}>
      <TicketPage key={id} id={id} />
    </RequirePermission>
  );
}
