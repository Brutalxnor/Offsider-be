import { Router, type Request, type Response } from "express";
import { requireAuth } from "../middleware/auth.js";
import { supabaseAdmin } from "../lib/supabase.js";

const router = Router();
router.use(requireAuth);

// POST /api/push/register  { token }
// Stores the caller's Expo push token so the backend can deliver notifications
// even when the app is closed. Upsert on token (one row per device).
router.post("/register", async (req: Request, res: Response) => {
  const token = (req.body?.token as string | undefined)?.trim();
  if (!token) return res.status(400).json({ error: "token is required" });

  const { error } = await supabaseAdmin
    .from("push_tokens")
    .upsert(
      { user_id: req.user!.id, token, updated_at: new Date().toISOString() },
      { onConflict: "token" }
    );

  if (error) return res.status(500).json({ error: error.message });
  return res.json({ success: true });
});

// POST /api/push/unregister  { token }  — drop a device token (e.g. on logout).
router.post("/unregister", async (req: Request, res: Response) => {
  const token = (req.body?.token as string | undefined)?.trim();
  if (!token) return res.status(400).json({ error: "token is required" });
  await supabaseAdmin.from("push_tokens").delete().eq("token", token);
  return res.json({ success: true });
});

export default router;
