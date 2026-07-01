import { Router, type Request, type Response } from "express";
import { supabaseAdmin } from "../lib/supabase.js";

const router = Router();

router.get("/", async (req: Request, res: Response) => {
  try {
    const employeeId = req.query.employeeId as string | undefined;

    if (!employeeId) {
      return res.status(400).json({ error: "Missing employeeId" });
    }

    // ✅ Fetch from your table "employee_projects"
    const { data, error } = await supabaseAdmin
      .from("employee_projects")
      .select("*")
      .eq("employee_id", employeeId);

    if (error) {
      console.error("❌ Error fetching employee projects:", error);
      return res.status(500).json({ error: error.message });
    }

    return res.json(data);
  } catch (err) {
    console.error("💥 Unexpected error in /api/employee-projects:", err);
    return res.status(500).json({ error: "Internal server error" });
  }
});

export default router;
