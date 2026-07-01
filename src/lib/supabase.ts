import WebSocket from "ws";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";

// Node < 22 has no global WebSocket. @supabase/supabase-js constructs a
// Realtime client at createClient() time, which requires one. This backend
// never uses Realtime, but the constructor still needs the global to exist.
if (typeof (globalThis as { WebSocket?: unknown }).WebSocket === "undefined") {
  (globalThis as { WebSocket?: unknown }).WebSocket = WebSocket;
}

const SUPABASE_URL = process.env.SUPABASE_URL!;
const SUPABASE_ANON_KEY = process.env.SUPABASE_ANON_KEY!;
const SUPABASE_SERVICE_ROLE_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY!;

/**
 * Service-role client. Bypasses RLS — use ONLY for trusted server operations
 * (mirror of the old `src/lib/supabase/supabaseAdmin.ts`).
 */
export const supabaseAdmin: SupabaseClient = createClient(
  SUPABASE_URL,
  SUPABASE_SERVICE_ROLE_KEY,
  { auth: { autoRefreshToken: false, persistSession: false } }
);

/**
 * Anonymous client used for credential operations (sign-in, token refresh).
 * These run server-side so the email/password never touch the browser's
 * Supabase client — the frontend only talks to our `/api/auth/*` endpoints.
 */
export const supabaseAnon: SupabaseClient = createClient(
  SUPABASE_URL,
  SUPABASE_ANON_KEY,
  { auth: { autoRefreshToken: false, persistSession: false } }
);

/**
 * Build a Supabase client scoped to a specific user's access token.
 * Every query then runs under that user's RLS policies — this is the
 * Express equivalent of the cookie-based server client in the Next.js app.
 */
export function supabaseForToken(accessToken: string): SupabaseClient {
  return createClient(SUPABASE_URL, SUPABASE_ANON_KEY, {
    global: { headers: { Authorization: `Bearer ${accessToken}` } },
    auth: { autoRefreshToken: false, persistSession: false },
  });
}
