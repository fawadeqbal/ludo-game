"use client";

import { RequirePermission } from "@/features/auth/gate";
import { RoomPage } from "@/features/ops/room-page";
import { useIdParam } from "@/hooks/use-id-param";
import { P } from "@/lib/permissions";

export default function Page() {
  const id = useIdParam();
  return (
    <RequirePermission permission={P.OpsLive}>
      <RoomPage id={id} />
    </RequirePermission>
  );
}
