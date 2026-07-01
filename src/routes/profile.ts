import { Router, type Request, type Response } from "express";
import { requireAuth } from "../middleware/auth.js";

const router = Router();

// All profile routes require an authenticated user.
router.use(requireAuth);

// GET /api/profile  — fetch all profiles, or a single profile by userId
router.get("/", async (req: Request, res: Response) => {
  const userId = req.query.userId as string | undefined;

  const supabase = req.supabase!;

  // ✅ If no userId, return all profiles (for admin/HR)
  if (!userId) {
    const { data: profiles, error } = await supabase
      .from("profiles")
      .select("*")
      .order("created_at", { ascending: false });

    if (error) {
      return res.status(500).json({ error: error.message });
    }

    return res.status(200).json({ users: profiles });
  }

  // Otherwise fetch specific user...
  const { data: profile, error } = await supabase
    .from("profiles")
    .select("*")
    .eq("id", userId)
    .single();

  if (error) {
    return res.status(500).json({ error: error.message });
  }

  return res.status(200).json({ user: profile });
});

export default router;
