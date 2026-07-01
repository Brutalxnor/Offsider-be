import { Router, type Request, type Response } from "express";
import { requireAuth } from "../middleware/auth.js";

const router = Router();

// All revenue routes require an authenticated user.
router.use(requireAuth);

// GET /api/Revenue  — total revenue + client list (role-scoped)
router.get("/", async (req: Request, res: Response) => {
  const supabase = req.supabase!;

  // جلب الـ id و role من الـ query params
  const id = req.query.id as string | undefined; // لو مش موجد id في الـ URL هيبقى null
  const role = req.query.role as string | undefined; // Get the user's role

  if (!id) {
    return res.status(400).json({ message: "ID is required" });
  }

  try {
    let data;
    let error;

    // ✅ UPDATED: Admin, sales_specialist, and strategist can see all revenue
    if (role === "admin" || role === "sales_specialist" || role === "strategist") {
      // Fetch all clients for admin and sales_specialist
      const response = await supabase
        .from("clients")
        .select("*")
        .not("price", "is", null);

      data = response.data;
      error = response.error;
    } else {
      // ✅ Regular sales can only see revenue from their assigned clients
      const response = await supabase
        .from("clients")
        .select("*")
        .overlaps("assigned_to", [id])
        .not("price", "is", null);

      data = response.data;
      error = response.error;
    }

    if (error) {
      return res.status(500).json({ message: "Error fetching clients", error: error.message });
    }

    // ✅ FIXED: Add null check before using reduce
    const totalPrice =
      data?.reduce((total, project) => {
        if (project.price !== null) {
          return total + project.price;
        }
        return total;
      }, 0) || 0;

    // إضافة الـ totalPrice في الاستجابة
    return res.json({ data: data || [], totalPrice });
  } catch (err) {
    console.error("Error in revenue API:", err);
    return res.status(500).json({ message: "Internal server error" });
  }
});

export default router;
