import { Router, type Request, type Response } from "express";
import { requireAuth } from "../middleware/auth.js";
import {
  eachDayOfInterval,
  isFriday,
  isSaturday,
  getYear,
  startOfMonth,
  endOfMonth,
} from "date-fns";
import { hasAnyServerRole } from "../lib/serverRoleService.js";

const router = Router();

// All leave routes require an authenticated user.
router.use(requireAuth);

function hasProfilePermission(profile: { permissions?: string[] } | null, key: string): boolean {
  return (profile?.permissions || []).includes(key);
}

// Helper: Calculate business days (excluding Fri/Sat)
function calculateBusinessDays(start: string, end: string): number {
  const days = eachDayOfInterval({
    start: new Date(start),
    end: new Date(end),
  });

  return days.filter((day) => !isFriday(day) && !isSaturday(day)).length;
}

// Helper: Calculate business days (excluding Fri/Sat) within a specific range
function calculateBusinessDaysInRange(start: Date, end: Date, rangeStart: Date, rangeEnd: Date): number {
  // Clamp the start/end to the range (e.g. month start/end)
  const activeStart = start < rangeStart ? rangeStart : start;
  const activeEnd = end > rangeEnd ? rangeEnd : end;

  if (activeStart > activeEnd) return 0;

  const days = eachDayOfInterval({
    start: activeStart,
    end: activeEnd,
  });

  return days.filter((day) => !isFriday(day) && !isSaturday(day)).length;
}

// GET /api/leaves
router.get("/", async (req: Request, res: Response) => {
  try {
    const supabase = req.supabase!;

    const userId = req.query.userId as string | undefined;
    const year = parseInt((req.query.year as string) || new Date().getFullYear().toString());

    // Fetch leaves
    let query = supabase
      .from("leaves")
      .select("*")
      .order("start_date", { ascending: false });

    if (userId) {
      query = query.eq("user_id", userId);
    }

    const { data: leaves, error } = await query;
    if (error) throw error;

    // Calculate Balance for the requested user (if specified)
    let balanceInfo = null;
    if (userId) {
      const annualLimit = 21; // Standard 21 days
      const currentYearLeaves = leaves?.filter((l) => {
        const leaveYear = getYear(new Date(l.start_date));
        return (
          l.type === "annual" &&
          l.status === "approved" &&
          leaveYear === year
        );
      }) || [];

      let usedDays = 0;
      currentYearLeaves.forEach((l) => {
        usedDays += calculateBusinessDays(l.start_date, l.end_date);
      });

      balanceInfo = {
        total: annualLimit,
        used: usedDays,
        remaining: Math.max(0, annualLimit - usedDays),
      };
    }

    return res.json({
      success: true,
      data: leaves,
      balance: balanceInfo,
    });
  } catch (error) {
    console.error("Error fetching leaves:", error);
    return res.status(500).json({ error: "Failed to fetch leaves" });
  }
});

// POST /api/leaves
router.post("/", async (req: Request, res: Response) => {
  try {
    const supabase = req.supabase!;
    const user = req.user!;

    const { data: profile } = await supabase
      .from("profiles")
      .select("role, additional_roles, permissions")
      .eq("id", user.id)
      .single();

    const isPrivileged = hasAnyServerRole(profile, ["admin", "hr"]) || hasProfilePermission(profile, "attendance.manage");

    const body = req.body;
    const { user_id, start_date, end_date, type, reason } = body;

    // Validation
    if (!user_id || !start_date || !end_date || !type) {
      return res.status(400).json({ error: "Missing required fields" });
    }

    // Authorization Check: Regular users can only request for themselves
    if (!isPrivileged && user_id !== user.id) {
      return res.status(403).json({ error: "Forbidden. You can only request leave for yourself." });
    }

    // Status Determination: Admins auto-approve, others are pending
    const initialStatus = isPrivileged ? "approved" : "pending";

    // Insert leave
    const { data: newLeave, error } = await supabase
      .from("leaves")
      .insert({
        user_id,
        start_date,
        end_date,
        type,
        status: initialStatus,
        reason,
        created_by: user.id,
      })
      .select()
      .single();

    if (error) throw error;

    return res.json({ success: true, data: newLeave });
  } catch (error) {
    console.error("Error creating leave:", error);
    return res.status(500).json({ error: "Failed to create leave" });
  }
});

// DELETE /api/leaves
router.delete("/", async (req: Request, res: Response) => {
  try {
    const supabase = req.supabase!;
    const user = req.user!;

    const { data: profile } = await supabase
      .from("profiles")
      .select("role, additional_roles, permissions")
      .eq("id", user.id)
      .single();

    if (!hasAnyServerRole(profile, ["admin", "hr"]) && !hasProfilePermission(profile, "attendance.manage")) {
      return res.status(403).json({ error: "Forbidden" });
    }

    const id = req.query.id as string | undefined;

    if (!id) return res.status(400).json({ error: "ID required" });

    const { error } = await supabase.from("leaves").delete().eq("id", id);
    if (error) throw error;

    return res.json({ success: true });
  } catch (error) {
    console.error("Error deleting leave:", error);
    return res.status(500).json({ error: "Failed to delete leave" });
  }
});

// PATCH /api/leaves
router.patch("/", async (req: Request, res: Response) => {
  try {
    const supabase = req.supabase!;
    const user = req.user!;

    const { data: profile } = await supabase
      .from("profiles")
      .select("role, additional_roles, permissions")
      .eq("id", user.id)
      .single();

    if (!hasAnyServerRole(profile, ["admin", "hr"]) && !hasProfilePermission(profile, "attendance.manage")) {
      return res.status(403).json({ error: "Forbidden" });
    }

    const body = req.body;
    const { id, status } = body;

    if (!id || !status) {
      return res.status(400).json({ error: "Missing required fields" });
    }

    if (!["approved", "rejected", "pending"].includes(status)) {
      return res.status(400).json({ error: "Invalid status" });
    }

    const { data: updatedLeave, error } = await supabase
      .from("leaves")
      .update({ status, updated_at: new Date().toISOString() })
      .eq("id", id)
      .select()
      .single();

    if (error) throw error;

    return res.json({ success: true, data: updatedLeave });
  } catch (error) {
    console.error("Error updating leave:", error);
    return res.status(500).json({ error: "Failed to update leave" });
  }
});

// GET /api/leaves/summary
router.get("/summary", async (req: Request, res: Response) => {
  try {
    const supabase = req.supabase!;
    const user = req.user!;

    const employeeId = req.query.employeeId as string | undefined;
    const month = parseInt((req.query.month as string) || "");
    const year = parseInt((req.query.year as string) || "");

    if (!employeeId || !month || !year) {
      return res.status(400).json({ error: "Missing required params" });
    }

    // Authorization: Admin/HR or self
    const { data: profile } = await supabase
      .from("profiles")
      .select("role, additional_roles, permissions")
      .eq("id", user.id)
      .single();

    const isPrivileged = hasAnyServerRole(profile, ["admin", "hr"]) || hasProfilePermission(profile, "attendance.manage");
    if (!isPrivileged && user.id !== employeeId) {
      return res.status(403).json({ error: "Forbidden" });
    }

    // Calculate Month Range
    // Note: month is 1-indexed (1=Jan)
    const rangeStart = startOfMonth(new Date(year, month - 1));
    const rangeEnd = endOfMonth(new Date(year, month - 1));

    // Fetch overlapping approved leaves
    // Overlap logic: (StartA <= EndB) and (EndA >= StartB)
    const { data: leaves, error } = await supabase
      .from("leaves")
      .select("*")
      .eq("user_id", employeeId)
      .eq("status", "approved")
      .lte("start_date", rangeEnd.toISOString())
      .gte("end_date", rangeStart.toISOString());

    if (error) throw error;

    let totalDays = 0;
    const records = leaves.map(leave => {
      const start = new Date(leave.start_date);
      const end = new Date(leave.end_date);

      const daysInMonth = calculateBusinessDaysInRange(start, end, rangeStart, rangeEnd);
      totalDays += daysInMonth;

      return {
        ...leave,
        days_in_month: daysInMonth
      };
    });

    return res.json({
      success: true,
      totalDays,
      data: records
    });

  } catch (error) {
    console.error("Error fetching leave summary:", error);
    return res.status(500).json({ error: "Failed to fetch leave summary" });
  }
});

export default router;
