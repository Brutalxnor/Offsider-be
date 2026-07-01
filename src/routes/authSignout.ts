import { Router, type Request, type Response } from "express";

const router = Router();

// GET /api/auth/signout
// In the Next.js app this performed a cookie-based Supabase signOut and
// redirected to /login. This backend is token-based (no cookies), so the
// frontend clears its own Supabase session — here we simply acknowledge.
router.get("/", async (_req: Request, res: Response) => {
  return res.json({ success: true });
});

export default router;
