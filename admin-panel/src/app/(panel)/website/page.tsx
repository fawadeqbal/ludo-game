import type { Metadata } from "next";

import { RequirePermission } from "@/features/auth/gate";
import { WebsitePage } from "@/features/website/website-page";
import { P } from "@/lib/permissions";

export const metadata: Metadata = { title: "Website" };

export default function Page() {
  return (
    <RequirePermission permission={P.DashboardView}>
      <WebsitePage />
    </RequirePermission>
  );
}
