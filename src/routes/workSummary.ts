/* eslint-disable @typescript-eslint/no-explicit-any */
import { Router, type Request, type Response } from "express";
import { requireAuth } from "../middleware/auth.js";

const router = Router();

// All work-summary routes require an authenticated user.
router.use(requireAuth);

// GET /api/work-summary
router.get("/", async (req: Request, res: Response) => {
  try {
    const supabase = req.supabase!;
    const user = req.user!;

    const { data: profile } = await supabase
      .from("profiles")
      .select("role, additional_roles, permissions")
      .eq("id", user.id)
      .single();

    // ✅ Multi-role check: allow if user has admin or hr in primary OR additional_roles,
    // or an individually granted attendance.manage permission
    const primaryRole = profile?.role || "";
    const additionalRoles = (profile?.additional_roles as string[]) || [];
    const allRoles = [primaryRole, ...additionalRoles];
    const hasAccess = allRoles.some(role => ["admin", "hr"].includes(role)) || (profile?.permissions || []).includes("attendance.manage");

    if (!hasAccess) {
      return res.status(403).json({ error: "Forbidden" });
    }

    // 2. Get Params
    const employeeId = req.query.employeeId as string | undefined;
    const month = parseInt((req.query.month as string) || "");
    const year = parseInt((req.query.year as string) || "");

    if (!employeeId || !month || !year) {
      return res.status(400).json({ error: "Missing required params" });
    }

    // 3. Calculate Date Range for the Month
    const startDate = new Date(Date.UTC(year, month - 1, 1)).toISOString();
    const endDate = new Date(Date.UTC(year, month, 0, 23, 59, 59, 999)).toISOString();

    // 4. Query Tasks
    const { data: tasks, error } = await supabase
      .from("tasks")
      .select(`
        id,
        title,
        status,
        updated_at,
        created_at,
        story_points,
        is_verified,
        project:projects (
          id,
          name,
          description
        )
      `) // 👆 Added 'description' here
      .contains("assigned_to", [employeeId])
      .eq("status", "done")
      .gte("updated_at", startDate)
      .lte("updated_at", endDate)
      .order("updated_at", { ascending: false });

    if (error) throw error;

    // 5. Group by Project
    const groupedWork: Record<string, any> = {};

    tasks?.forEach((task: any) => {
      const projectId = task.project?.id || "no-project";
      const projectName = task.project?.name || "No Project";
      const projectDescription = task.project?.description || "";

      if (!groupedWork[projectId]) {
        groupedWork[projectId] = {
          project_id: projectId,
          project_name: projectName,
          project_description: projectDescription,
          tasks: [],
          // ✅ New Aggregation
          total_points: 0,
          unverified_points: 0,
        };
      }

      // ✅ Sum Points
      const points = task.story_points || 1; // Default to 1 if null
      groupedWork[projectId].total_points += points;
      if (!task.is_verified) {
        groupedWork[projectId].unverified_points += points;
      }

      groupedWork[projectId].tasks.push({
        id: task.id,
        title: task.title,
        status: task.status,
        updated_at: task.updated_at,
        story_points: task.story_points, // Pass through
        is_verified: task.is_verified,
      });
    });

    const result = Object.values(groupedWork);

    return res.json(result);
  } catch (error) {
    console.error("Error fetching work summary:", error);
    return res.status(500).json({ error: "Failed to fetch work summary" });
  }
});

export default router;
