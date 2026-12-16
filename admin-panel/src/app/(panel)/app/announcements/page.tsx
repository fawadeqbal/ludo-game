import type { Metadata } from "next";

import { AnnouncementsPage } from "@/features/app/announcements-page";
import { RequirePermission } from "@/features/auth/gate";
import { P } from "@/lib/permissions";

export const metadata: Metadata = { title: "Announcements" };

export default function Page() {
  return (
    <RequirePermission permission={P.ContentEdit}>
      <AnnouncementsPage />
    </RequirePermission>
  );
}
