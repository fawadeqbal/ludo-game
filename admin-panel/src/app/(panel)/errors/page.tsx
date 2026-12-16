import type { Metadata } from "next";

import { RequirePermission } from "@/features/auth/gate";
import { ErrorsPage } from "@/features/ops/errors-page";
import { P } from "@/lib/permissions";

export const metadata: Metadata = { title: "Crash reports" };

export default function Page() {
  return (
    <RequirePermission permission={P.OpsErrors}>
      <ErrorsPage />
    </RequirePermission>
  );
}
