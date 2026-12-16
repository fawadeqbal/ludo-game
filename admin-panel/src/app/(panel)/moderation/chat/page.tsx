import type { Metadata } from "next";

import { RequirePermission } from "@/features/auth/gate";
import { ChatPage } from "@/features/ops/chat-page";
import { P } from "@/lib/permissions";

export const metadata: Metadata = { title: "Chat" };

export default function Page() {
  return (
    <RequirePermission permission={P.ModerationView}>
      <ChatPage />
    </RequirePermission>
  );
}
