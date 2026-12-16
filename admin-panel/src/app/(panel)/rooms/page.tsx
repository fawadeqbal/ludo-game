import type { Metadata } from "next";

import { RequirePermission } from "@/features/auth/gate";
import { RoomsPage } from "@/features/ops/rooms-page";
import { P } from "@/lib/permissions";

export const metadata: Metadata = { title: "Live rooms" };

export default function Page() {
  return (
    <RequirePermission permission={P.OpsLive}>
      <RoomsPage />
    </RequirePermission>
  );
}
