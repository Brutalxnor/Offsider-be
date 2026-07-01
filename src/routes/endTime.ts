import { Router, type Request, type Response } from "express";
import { requireAuth } from "../middleware/auth.js";
import { supabaseAdmin } from "../lib/supabase.js";

const router = Router();

// All endTime routes require an authenticated user.
router.use(requireAuth);

// POST /api/endTime  — checkout the running timer for a user
router.post("/", async (req: Request, res: Response) => {
  try {
    const { user_id } = req.body || {};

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
      // ✅ تحديث الـ end_time عند الـ checkout
      const endTime = new Date().toISOString(); // الوقت الحالي

      const { data, error: updateError } = await supabaseAdmin
        .from("timer")
        .update({ end_time: endTime, is_running: false })
        .eq("id", existingTimer.id) // التحقق من السجل الحالي
        .select();

      if (updateError) {
        console.error("❌ API: Error updating timer:", updateError);
        return res.status(500).json({ error: `Error updating timer: ${updateError.message}` });
      }

      return res.status(200).json({ success: true, data });
    }

    // في حال عدم وجود سجل قيد التشغيل
    return res.status(400).json({ error: "No running timer found for this user" });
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
