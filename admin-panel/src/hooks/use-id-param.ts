"use client";

import { useSearchParams } from "next/navigation";

/**
 * Detail pages are plain files (the panel has no server), so the id travels
 * as `?id=` instead of in the path: /team/member/?id=….
 */
export function useIdParam(name = "id"): string {
  return useSearchParams().get(name) ?? "";
}
