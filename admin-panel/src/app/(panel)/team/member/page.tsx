"use client";

import { RequirePermission } from "@/features/auth/gate";
import { StaffMemberPage } from "@/features/team/staff-member-page";
import { useIdParam } from "@/hooks/use-id-param";
import { P } from "@/lib/permissions";

export default function Page() {
  const id = useIdParam();
  return (
    <RequirePermission permission={P.StaffView}>
      <StaffMemberPage id={id} />
    </RequirePermission>
  );
}
