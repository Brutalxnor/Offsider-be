import { Router, type Request, type Response } from "express";
import { supabaseAnon } from "../lib/supabase.js";
import { requireAuth } from "../middleware/auth.js";

const router = Router();

// Shape the frontend needs: enough to drive the token store + UI, nothing more.
function serializeSession(session: {
  access_token: string;
  refresh_token: string;
  expires_at?: number;
  expires_in?: number;
}) {
  return {
    access_token: session.access_token,
    refresh_token: session.refresh_token,
    expires_at: session.expires_at ?? null,
    expires_in: session.expires_in ?? null,
  };
}

function serializeUser(user: { id: string; email?: string; user_metadata?: unknown }) {
  return {
    id: user.id,
    email: user.email,
    user_metadata: user.user_metadata || {},
  };
}

/**
 * POST /api/auth/login  { email, password }
 * Credential exchange now happens server-side: the browser never calls
 * supabase.auth.signInWithPassword. We return the session tokens so the
 * frontend token store can attach them as `Authorization: Bearer` going forward.
 */
router.post("/login", async (req: Request, res: Response) => {
  const { email, password } = req.body || {};
  if (!email || !password) {
    return res.status(400).json({ error: "Email and password are required" });
  }

  const { data, error } = await supabaseAnon.auth.signInWithPassword({ email, password });

  if (error || !data.session || !data.user) {
    return res.status(401).json({ error: error?.message || "Invalid credentials" });
  }

  return res.json({
    user: serializeUser(data.user),
    session: serializeSession(data.session),
  });
});

/**
 * POST /api/auth/refresh  { refresh_token }
 * Mints a fresh access token. Called by the frontend fetch interceptor when a
 * request comes back 401, replacing supabase-js's built-in autoRefreshToken.
 */
router.post("/refresh", async (req: Request, res: Response) => {
  const { refresh_token } = req.body || {};
  if (!refresh_token) {
    return res.status(400).json({ error: "refresh_token is required" });
  }

  const { data, error } = await supabaseAnon.auth.refreshSession({ refresh_token });

  if (error || !data.session || !data.user) {
    return res.status(401).json({ error: error?.message || "Could not refresh session" });
  }

  return res.json({
    user: serializeUser(data.user),
    session: serializeSession(data.session),
  });
});

/**
 * GET /api/auth/me
 * Returns the authenticated user + resolved roles (validated from the Bearer
 * token by requireAuth). Lets the frontend hydrate auth state without ever
 * decoding the token itself.
 */
router.get("/me", requireAuth, async (req: Request, res: Response) => {
  if (!req.user) return res.status(401).json({ error: "Unauthorized" });
  return res.json({
    user: serializeUser(req.user),
    roles: req.roles || [],
  });
});

/**
 * POST /api/auth/signout
 * Token-based backend: nothing to clear server-side beyond acknowledging.
 * The frontend drops its stored tokens.
 */
router.post("/signout", async (_req: Request, res: Response) => {
  return res.json({ success: true });
});

export default router;
