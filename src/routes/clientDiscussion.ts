import { Router, type Request, type Response } from "express";
import { requireAuth } from "../middleware/auth.js";
import { supabaseAdmin } from "../lib/supabase.js";

const router = Router();

// All client-discussion routes require an authenticated user.
router.use(requireAuth);

// GET /api/ClientDiscussion  — clients in the client_discussion phase (role-scoped)
router.get("/", async (req: Request, res: Response) => {
  try {
    // جلب الـ user_id و role من الـ query params
    const user_id = req.query.user_id as string | undefined;
    const role = req.query.role as string | undefined;

    // ✅ ADD DEBUGGING
    console.log("🔍 ClientDiscussion API - Received user_id:", user_id);
    console.log("🔍 ClientDiscussion API - Received role:", role);
    console.log("🔍 ClientDiscussion API - Role type:", typeof role);

    if (!user_id || !role) {
      return res.status(400).json({ error: "User ID and Role are required" });
    }

    // ✅ FIXED: Check for admin OR sales_specialist OR strategist (must come BEFORE sales check)
    if (role === "admin" || role === "sales_specialist" || role === "strategist") {
      console.log("✅ Role is admin or sales_specialist - fetching ALL clients");

      const { data, error } = await supabaseAdmin
        .from("clients")
        .select("*")
        .eq("phase", "client_discussion");

      if (error) {
        console.error("Error fetching data:", error);
        return res.status(500).json({ error: `Error fetching data: ${error.message}` });
      }

      return res.status(200).json({ success: true, data });
    }

    // ✅ Check for regular sales role
    if (role === "sales") {
      console.log("✅ Role is sales - fetching ASSIGNED clients only");

      const { data, error } = await supabaseAdmin
        .from("clients")
        .select("*")
        .eq("phase", "client_discussion")
        .contains("assigned_to", [user_id]);

      if (error) {
        console.error("Error fetching data:", error);
        return res.status(500).json({ error: `Error fetching data: ${error.message}` });
      }

      return res.status(200).json({ success: true, data });
    }

    // If we reach here, the role is invalid
    console.error("❌ Invalid role received:", role);
    return res.status(400).json({ error: "Invalid role" });
  } catch (error) {
    if (error instanceof Error) {
      console.error("API: Unexpected error:", error.message);
      return res.status(500).json({ error: `Internal server error: ${error.message}` });
    }

    console.error("API: Unexpected error:", error);
    return res.status(500).json({ error: "Internal server error" });
  }
});

export default router;
