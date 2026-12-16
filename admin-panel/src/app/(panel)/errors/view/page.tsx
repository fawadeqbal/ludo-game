"use client";

import { RequirePermission } from "@/features/auth/gate";
import { ErrorPage } from "@/features/ops/error-page";
import { useIdParam } from "@/hooks/use-id-param";
import { P } from "@/lib/permissions";

export default function Page() {
  const id = useIdParam();
  return (
    <RequirePermission permission={P.OpsErrors}>
      <ErrorPage id={id} />
    </RequirePermission>
  );
}
