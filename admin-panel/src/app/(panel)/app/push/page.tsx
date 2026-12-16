import type { Metadata } from "next";

import { PushPage } from "@/features/app/push-page";
import { RequirePermission } from "@/features/auth/gate";
import { P } from "@/lib/permissions";

export const metadata: Metadata = { title: "Push notifications" };

export default function Page() {
  return (
    <RequirePermission permission={P.OpsPush}>
      <PushPage />
    </RequirePermission>
  );
}
