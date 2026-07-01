import { Router, type Request, type Response } from "express";
import { requireAuth } from "../middleware/auth.js";
import { supabaseAdmin } from "../lib/supabase.js";

const router = Router();

// All timer routes require an authenticated user.
router.use(requireAuth);

// GET /api/timer  — list all timer records for a user (newest first)
router.get("/", async (req: Request, res: Response) => {
  try {
    // جيب الـ user_id من الـ query params
    const user_id = req.query.user_id as string | undefined;

    if (!user_id) {
      return res.status(400).json({ error: "User ID is required" });
    }

    // جيب جميع السجلات للـ user
    const { data, error } = await supabaseAdmin
      .from("timer")
      .select("*")
      .eq("user_id", user_id)
      .order("start_time", { ascending: false }); // ترتيب السجلات من الأحدث

    if (error) {
      console.error("❌ API: Error fetching timer:", error);
      return res.status(500).json({ error: `Error fetching timer: ${error.message}` });
    }

    return res.status(200).json({ success: true, data });
  } catch (error) {
    if (error instanceof Error) {
      console.error("💥 API: Unexpected error:", error.message);
      return res.status(500).json({ error: `Internal server error: ${error.message}` });
    }

    console.error("💥 API: Unexpected error:", error);
    return res.status(500).json({ error: "Internal server error" });
  }
});

// POST /api/timer  — start a timer for a user (if not already running)
router.post("/", async (req: Request, res: Response) => {
  try {
    const { user_id } = req.body || {};

    // ✅ تحقق إن الـ user_id موجود
    if (!user_id) {
      return res.status(400).json({ error: "User ID is required" });
    }

    // ✅ تحقق من وجود سجل فعال للمستخدم
    const { data: existingTimer, error: fetchError } = await supabaseAdmin
      .from("timer")
      .select("*")
      .eq("user_id", user_id)
      .eq("is_running", true)
      .single();

    // ✅ إذا كان هناك سجل فعال بالفعل، نمنع البدء مرة أخرى
    if (existingTimer) {
      return res.status(400).json({ error: "Timer is already running for this user" });
    }

    const PostData = {
      start_time: new Date().toISOString(), // ✅ غير هنا
      is_running: true,
      user_id,
    };

    const { data, error } = await supabaseAdmin.from("timer").insert([PostData]).select();

    if (error) {
      console.error("❌ API: Error inserting timer:", error);
      return res.status(500).json({ error: `Error inserting timer: ${error.message}` });
    }

    return res.status(201).json({ success: true, data });
  } catch (error) {
    if (error instanceof Error) {
      console.error("💥 API: Unexpected error:", error.message);
      return res.status(500).json({ error: `Internal server error: ${error.message}` });
    }

    console.error("💥 API: Unexpected error:", error);
    return res.status(500).json({ error: "Internal server error" });
  }
});

export default router;
