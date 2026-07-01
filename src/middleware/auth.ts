import { createHmac } from "crypto";
import type { NextFunction, Request, Response } from "express";
import type { SupabaseClient, User } from "@supabase/supabase-js";
import { supabaseForToken } from "../lib/supabase.js";

// Augment Express Request with the authenticated user + a user-scoped client.
declare global {
  // eslint-disable-next-line @typescript-eslint/no-namespace
  namespace Express {
    interface Request {
      user?: User;
      supabase?: SupabaseClient;
      roles?: string[];
    }
  }
}

// ── Local JWT verification (fast path) ───────────────────────────────────────
// Supabase access tokens are HS256 JWTs signed with SUPABASE_JWT_SECRET.
// Verifying locally (< 1 ms CPU) eliminates a 100-300 ms network round-trip
// to supabase.auth.getUser() on every single request.

function base64urlDecode(s: string): string {
  const b64 = s.replace(/-/g, "+").replace(/_/g, "/");
  const padded = b64 + "=".repeat((4 - (b64.length % 4)) % 4);
  return Buffer.from(padded, "base64").toString("utf8");
}

function verifySupabaseJwt(token: string): User | null {
  const secret = process.env.SUPABASE_JWT_SECRET;
  if (!secret) return null;

  const parts = token.split(".");
  if (parts.length !== 3) return null;

  const [headerB64, payloadB64, sigB64] = parts;

  const expected = createHmac("sha256", secret)
    .update(`${headerB64}.${payloadB64}`)
    .digest("base64url");

  if (expected !== sigB64) return null;

  let payload: Record<string, unknown>;
  try {
    payload = JSON.parse(base64urlDecode(payloadB64));
  } catch {
    return null;
  }

  const exp = payload.exp as number | undefined;
  if (exp && Date.now() / 1000 > exp) return null;

  const userId = (payload.sub as string) || "";
  if (!userId) return null;

  const userMeta = (payload.user_metadata as Record<string, unknown>) || {};
  const appMeta = (payload.app_metadata as Record<string, unknown>) || {};

  return {
    id: userId,
    aud: (payload.aud as string) || "authenticated",
    role: (payload.role as string) || "authenticated",
    email: (payload.email as string) || "",
    email_confirmed_at: (payload.email_confirmed_at as string) || undefined,
    phone: (payload.phone as string) || undefined,
    confirmed_at: (payload.confirmed_at as string) || undefined,
    last_sign_in_at: (payload.last_sign_in_at as string) || undefined,
    app_metadata: appMeta,
    user_metadata: userMeta,
    identities: [],
    created_at: (payload.created_at as string) || "",
    updated_at: (payload.updated_at as string) || "",
  } as User;
}

// ── Token cache (fallback fast path) ─────────────────────────────────────────
// When SUPABASE_JWT_SECRET is not set, we cache the result of getUser() for
// up to 4 minutes per token. The dashboard refreshes every 1 s with the same
// token, so without caching every tab refresh fires a round-trip to Supabase.

interface CacheEntry {
  user: User;
  expiresAt: number;
}

const TOKEN_CACHE = new Map<string, CacheEntry>();
const CACHE_TTL_MS = 4 * 60 * 1000; // 4 minutes

// Prune stale entries every 5 minutes to avoid unbounded memory growth.
setInterval(() => {
  const now = Date.now();
  for (const [key, entry] of TOKEN_CACHE) {
    if (entry.expiresAt <= now) TOKEN_CACHE.delete(key);
  }
}, 5 * 60 * 1000);

// ─────────────────────────────────────────────────────────────────────────────

export async function requireAuth(req: Request, res: Response, next: NextFunction) {
  const header = req.headers.authorization || "";
  const token = header.startsWith("Bearer ") ? header.slice(7) : null;

  if (!token) {
    return res.status(401).json({ error: "Unauthorized" });
  }

  // ① Fastest: local JWT verification (no network, < 1 ms)
  const localUser = verifySupabaseJwt(token);
  if (localUser) {
    req.user = localUser;
    req.supabase = supabaseForToken(token);
    const meta = localUser.user_metadata || {};
    req.roles = [meta.role, ...(meta.additional_roles || [])].filter(Boolean) as string[];
    return next();
  }

  // ② Fast: in-memory cache hit (same token seen recently)
  const cached = TOKEN_CACHE.get(token);
  if (cached && cached.expiresAt > Date.now()) {
    req.user = cached.user;
    req.supabase = supabaseForToken(token);
    const meta = cached.user.user_metadata || {};
    req.roles = [meta.role, ...(meta.additional_roles || [])].filter(Boolean) as string[];
    return next();
  }

  // ③ Slow: network call to Supabase (first request for this token)
  const supabase = supabaseForToken(token);
  const {
    data: { user },
    error,
  } = await supabase.auth.getUser();

  if (error || !user) {
    return res.status(401).json({ error: "Unauthorized" });
  }

  // Store in cache so subsequent requests skip the network call.
  TOKEN_CACHE.set(token, { user, expiresAt: Date.now() + CACHE_TTL_MS });

  const meta = user.user_metadata || {};
  req.user = user;
  req.supabase = supabase;
  req.roles = [meta.role, ...(meta.additional_roles || [])].filter(Boolean) as string[];

  next();
}

/** Small helpers mirroring the role checks scattered across API routes. */
export const hasRole = (req: Request, role: string) => (req.roles || []).includes(role);
export const hasAnyRole = (req: Request, roles: string[]) =>
  (req.roles || []).some((r) => roles.includes(r));
