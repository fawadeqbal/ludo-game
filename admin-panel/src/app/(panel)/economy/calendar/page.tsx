import type { Metadata } from "next";

import { RequirePermission } from "@/features/auth/gate";
import { CalendarPage } from "@/features/economy/calendar-page";
import { P } from "@/lib/permissions";

export const metadata: Metadata = { title: "Monthly calendar" };

export default function Page() {
  return (
    <RequirePermission permission={P.EconomyView}>
      <CalendarPage />
    </RequirePermission>
  );
}
