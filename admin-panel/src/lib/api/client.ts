import { supabase } from "@/lib/supabase";

/**
 * Every admin read and write is one database function (admin_*), called
 * with the staff member's own sign-in. The function checks their role and
 * permission on every call; the panel only hides what they can't use.
 */

export class ApiError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
    readonly details?: Record<string, unknown>,
    readonly requestId?: string,
  ) {
    super(message);
    this.name = "ApiError";
  }

  get isForbidden(): boolean {
    return this.status === 403 && this.code === "FORBIDDEN";
  }
}

export const BASE_PATH = process.env.NEXT_PUBLIC_BASE_PATH ?? "";

/** A full-page move inside the panel (adds /admin). */
export function goTo(path: string) {
  if (typeof window === "undefined") return;
  // Full reload on purpose (sign-in changes): basePath is added here by hand.
  // eslint-disable-next-line @next/next/no-location-assign-relative-destination
  window.location.assign(`${BASE_PATH}${path}`);
}

function redirect(to: string) {
  if (typeof window === "undefined") return;
  const here = window.location.pathname.replace(BASE_PATH, "") || "/";
  if (here.startsWith(to)) return;
  const next = encodeURIComponent(here + window.location.search);
  goTo(to === "/login" ? `/login/?next=${next}` : to);
}

interface PgError {
  message?: string;
  code?: string;
  details?: string | null;
  hint?: string | null;
}

/** Postgres / PostgREST error → ApiError with an HTTP-like status. */
export function toApiError(e: PgError, httpStatus?: number): ApiError {
  const code = e.code ?? "";
  const msg = e.message || "Something went wrong";
  if (code === "42501") {
    if (e.hint === "not_staff") return new ApiError(403, "NOT_STAFF", msg);
    if (e.hint === "two_factor") return new ApiError(403, "TWO_FACTOR_SETUP_REQUIRED", msg);
    return new ApiError(403, "FORBIDDEN", msg, e.hint ? { permission: e.hint } : undefined);
  }
  if (code === "28000" || code === "PGRST301" || code === "PGRST303" || httpStatus === 401) return new ApiError(401, "UNAUTHENTICATED", "Please sign in again.");
  if (code === "P0002") return new ApiError(404, "NOT_FOUND", msg);
  if (code === "22023" || code === "23514" || code === "22P02" || code === "P0001") return new ApiError(422, "INVALID", msg, e.hint ? { hint: e.hint } : undefined);
  if (code === "23505") return new ApiError(409, "CONFLICT", msg);
  if (!code && !httpStatus) return new ApiError(0, "NETWORK", "Can't reach the server. Check your connection.");
  return new ApiError(httpStatus && httpStatus >= 400 ? httpStatus : 500, "INTERNAL", msg, e.details ? { details: e.details } : undefined);
}

/** `rpc<Staff[]>("admin_staff_list", { p_q: "ali" })` */
export async function rpc<T>(fn: string, args?: Record<string, unknown>, opts: { signal?: AbortSignal; noRedirect?: boolean } = {}): Promise<T> {
  // Not signed in yet: go to the sign-in page. (Without a session the database answers
  // "permission denied", which would otherwise read as a missing permission.)
  const { data: auth } = await supabase().auth.getSession();
  if (!auth.session) {
    const err = new ApiError(401, "UNAUTHENTICATED", "Please sign in.");
    if (!opts.noRedirect) redirect("/login");
    throw err;
  }
  const clean = args ? Object.fromEntries(Object.entries(args).map(([k, v]) => [k, v === undefined || v === "" ? null : v])) : undefined;
  let q = supabase().rpc(fn, clean);
  if (opts.signal) q = q.abortSignal(opts.signal);
  const { data, error, status } = await q;
  if (error) {
    const err = toApiError(error, status);
    if (!opts.noRedirect) {
      if (err.status === 401 || err.code === "NOT_STAFF") redirect("/login");
      else if (err.code === "TWO_FACTOR_SETUP_REQUIRED") redirect("/setup");
    }
    throw err;
  }
  return data as T;
}

/** Hands a blob to the browser as a file download. */
export function saveFile(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

/** Rows → CSV text (for the export buttons). */
export function toCsv(rows: Record<string, unknown>[]): string {
  if (!rows.length) return "";
  const cols = Object.keys(rows[0]);
  const cell = (v: unknown) => {
    const s = v == null ? "" : typeof v === "object" ? JSON.stringify(v) : String(v);
    return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  return [cols.join(","), ...rows.map((r) => cols.map((c) => cell(r[c])).join(","))].join("\n");
}
