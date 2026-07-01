import { Router, type Request, type Response } from "express";
import { requireAuth } from "../middleware/auth.js";

const router = Router();

// All ad-spend routes require an authenticated user.
router.use(requireAuth);

router.get("/", async (req: Request, res: Response) => {
  try {
    const supabase = req.supabase!;
    const user = req.user!;

    const page = parseInt((req.query.page as string) || "1", 10);
    const pageSize = parseInt((req.query.pageSize as string) || "20", 10);
    const startDate = req.query.startDate as string | undefined;
    const endDate = req.query.endDate as string | undefined;

    // Check Role
    const { data: profile } = await supabase
      .from("profiles")
      .select("role")
      .eq("id", user.id)
      .single();

    const isAdmin = profile?.role === "admin";
    const isStrategist = profile?.role === "strategist";

    let query = supabase
      .from("ad_spends")
      .select(`
        *,
        created_by_profile:created_by (
          id,
          full_name,
          role,
          avatar_url
        )
      `, { count: "exact" });

    // Role-based Filtering
    if (!isAdmin && !isStrategist) {
      query = query.eq("created_by", user.id);
    }

    // Date Filters
    if (startDate) {
      query = query.gte("created_at", startDate);
    }
    if (endDate) {
      query = query.lte("created_at", endDate);
    }

    // Pagination
    query = query
      .order("created_at", { ascending: false })
      .range((page - 1) * pageSize, page * pageSize - 1);

    const { data, count, error } = await query;

    if (error) {
      console.error("Error fetching ad spends:", error);
      return res.status(500).json({ error: error.message });
    }

    return res.json({
      success: true,
      data,
      count,
      page,
      pageSize,
    });
  } catch (error) {
    console.error("Internal Error:", error);
    return res.status(500).json({ error: "Internal Server Error" });
  }
});

router.post("/", async (req: Request, res: Response) => {
  try {
    const supabase = req.supabase!;
    const user = req.user!;

    const body = req.body;
    const {
      ctr,
      cpr,
      roas,
      results,
      report_url,
      platform = "Facebook",
      start_date,
      end_date,
      campaign_name,
      target_audience,
      campaign_objective,
      amount_spent,
      daily_spent,
      total_spent,
    } = body;

    const { data, error } = await supabase
      .from("ad_spends")
      .insert({
        ctr,
        cpr,
        roas,
        results,
        report_url,
        platform,
        start_date,
        end_date,
        campaign_name,
        target_audience,
        campaign_objective,
        amount_spent,
        daily_spent,
        total_spent,
        created_by: user.id,
      })
      .select() // Select detailed returning data
      .single();

    if (error) {
      console.error("Error creating ad spend:", error);
      return res.status(500).json({ error: error.message });
    }

    return res.json({ success: true, data });
  } catch (error) {
    console.error("Internal Error:", error);
    return res.status(500).json({ error: "Internal Server Error" });
  }
});

router.patch("/", async (req: Request, res: Response) => {
  try {
    const supabase = req.supabase!;

    const body = req.body;
    const { id, ...updates } = body;

    if (!id) {
      return res.status(400).json({ error: "ID is required" });
    }

    const { data, error } = await supabase
      .from("ad_spends")
      .update(updates)
      .eq("id", id)
      .select()
      .single();

    if (error) {
      console.error("Error updating ad spend:", error);
      return res.status(500).json({ error: error.message });
    }

    return res.json({ success: true, data });
  } catch (error) {
    console.error("Internal Error:", error);
    return res.status(500).json({ error: "Internal Server Error" });
  }
});

router.delete("/", async (req: Request, res: Response) => {
  try {
    const supabase = req.supabase!;
    const id = req.query.id as string | undefined;

    if (!id) {
      return res.status(400).json({ error: "ID is required" });
    }

    const { error } = await supabase
      .from("ad_spends")
      .delete()
      .eq("id", id);

    if (error) {
      console.error("Error deleting ad spend:", error);
      return res.status(500).json({ error: error.message });
    }

    return res.json({ success: true, message: "Deleted successfully" });
  } catch (error) {
    console.error("Internal Error:", error);
    return res.status(500).json({ error: "Internal Server Error" });
  }
});

export default router;
