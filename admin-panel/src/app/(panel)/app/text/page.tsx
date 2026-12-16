import type { Metadata } from "next";

import { TextPage } from "@/features/app/text-page";
import { RequirePermission } from "@/features/auth/gate";
import { P } from "@/lib/permissions";

export const metadata: Metadata = { title: "App text" };

export default function Page() {
  return (
    <RequirePermission permission={P.ContentEdit}>
      <TextPage />
    </RequirePermission>
  );
}
