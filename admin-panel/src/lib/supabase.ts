import { createClient, type SupabaseClient } from "@supabase/supabase-js";

/**
 * The same Supabase project and public key as the game (js/config.js). Both
 * are safe to publish: the database only lets staff call the admin_* functions.
 * Override with NEXT_PUBLIC_SUPABASE_URL / NEXT_PUBLIC_SUPABASE_KEY to point a
 * build at another project.
 */
export const SUPABASE_URL = process.env.NEXT_PUBLIC_SUPABASE_URL || "https://idbnrpfrdznyaiggncnx.supabase.co";
export const SUPABASE_KEY = process.env.NEXT_PUBLIC_SUPABASE_KEY || "sb_publishable_XWEDOcY4Pe3V3bwyf0hYlA_fxViGRjw";

/** Where player photos live (storage bucket "avatars"). */
export const avatarUrl = (path: string | null | undefined) => (path ? `${SUPABASE_URL}/storage/v1/object/public/avatars/${path}` : null);

let client: SupabaseClient | null = null;

/**
 * Its own storage key, so signing in or out here never touches a game
 * session on the same site.
 */
export function supabase(): SupabaseClient {
  client ??= createClient(SUPABASE_URL, SUPABASE_KEY, {
    auth: { storageKey: "gn-admin-auth", persistSession: true, autoRefreshToken: true, detectSessionInUrl: false },
  });
  return client;
}
