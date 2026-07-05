import { Router, type Request, type Response } from "express";
import { requireAuth } from "../middleware/auth.js";

const router = Router();

// All portfolio-report routes require an authenticated user.
router.use(requireAuth);

router.get("/", async (req: Request, res: Response) => {
  try {
    const supabase = req.supabase!;
    const user = req.user!;

    // Check admin role, or an individually granted projects.view/projects.manage permission
    const { data: profile } = await supabase
      .from("profiles")
      .select("role, permissions")
      .eq("id", user.id)
      .single();

    const profilePermissions: string[] = profile?.permissions || [];
    if (profile?.role !== "admin" && !profilePermissions.some((p) => ["projects.view", "projects.manage"].includes(p))) {
      return res.status(403).json({ error: "Admin only" });
    }

    const days = req.query.days as string | undefined;
    const startDate = req.query.startDate as string | undefined;
    const endDate = req.query.endDate as string | undefined;

    // Build projects query — NO client field
    let projectsQuery = supabase
      .from("projects")
      .select(`
        id,
        name,
        description,
        status,
        start_date,
        end_date,
        photo_url
      `)
      .neq("status", "archived")
      .order("created_at", { ascending: false });

    // Restored time filter
    if (days) {
      const since = new Date();
      since.setDate(since.getDate() - parseInt(days));
      projectsQuery = projectsQuery.gte("created_at", since.toISOString());
    } else if (startDate && endDate) {
      projectsQuery = projectsQuery
        .gte("created_at", startDate)
        .lte("created_at", endDate);
    }

    const { data: projects, error: projectsError } = await projectsQuery;
    if (projectsError) throw projectsError;

    const projectIds = (projects || []).map((p) => p.id);

    // Fetch ALL tasks for these projects with full details
    type ResolvedUser = { id: string; full_name: string; avatar_url: string | null; role: string | null };
    type TaskExport = {
      id: string;
      project_id: string;
      status: string;
      total_time_spent: number;
      assigned_to: string[];
      assigned_users_resolved: ResolvedUser[];
      [key: string]: unknown;
    };
    const allProjectTasks: Record<string, TaskExport[]> = {};
    const taskStats: Record<string, { total: number; done: number; in_progress: number; todo: number; total_time: number }> = {};

    if (projectIds.length > 0) {
      const { data: tasks, error: tasksError } = await supabase
        .from("tasks")
        .select("id, title, description, status, priority, due_date, total_time_spent, assigned_to, project_id, created_at, updated_at")
        .in("project_id", projectIds)
        .order("created_at", { ascending: false });

      if (tasksError) {
        console.error("Tasks fetch error:", tasksError);
        throw tasksError;
      }

      if (tasks) {
        // Collect all user IDs from all tasks
        const allUserIds = new Set<string>();
        for (const task of tasks) {
          const users = task.assigned_to || [];
          for (const uid of users) {
            allUserIds.add(uid);
          }
        }

        // Bulk fetch user profiles
        const userMap: Record<string, { id: string; full_name: string; avatar_url: string | null; role: string | null }> = {};
        const userIdsArr = Array.from(allUserIds);
        if (userIdsArr.length > 0) {
          const { data: profiles } = await supabase
            .from("profiles")
            .select("id, full_name, avatar_url, role")
            .in("id", userIdsArr);

          if (profiles) {
            for (const p of profiles) {
              userMap[p.id] = p;
            }
          }
        }

        // Group tasks by project and compute stats
        for (const task of tasks) {
          if (!allProjectTasks[task.project_id]) {
            allProjectTasks[task.project_id] = [];
          }

          // Resolve user IDs to full user objects
          const resolvedUsers = (task.assigned_to || [])
            .map((uid: string) => userMap[uid])
            .filter(Boolean);

          allProjectTasks[task.project_id].push({
            ...task,
            assigned_users_resolved: resolvedUsers,
          });

          if (!taskStats[task.project_id]) {
            taskStats[task.project_id] = { total: 0, done: 0, in_progress: 0, todo: 0, total_time: 0 };
          }
          taskStats[task.project_id].total++;
          if (task.status === "done" || task.status === "completed") taskStats[task.project_id].done++;
          else if (task.status === "in_progress") taskStats[task.project_id].in_progress++;
          else taskStats[task.project_id].todo++;

          taskStats[task.project_id].total_time += task.total_time_spent || 0;
        }
      }
    }

    // Get unique assigned users per project
    const projectUsers: Record<string, { id: string; full_name: string; avatar_url: string | null; role: string | null }[]> = {};
    for (const [projectId, tasks] of Object.entries(allProjectTasks)) {
      const seenIds = new Set<string>();
      projectUsers[projectId] = [];
      for (const task of tasks) {
        for (const u of task.assigned_users_resolved) {
          if (!seenIds.has(u.id)) {
            seenIds.add(u.id);
            projectUsers[projectId].push(u);
          }
        }
      }
    }

    // Enriched projects
    const enriched = (projects || []).map((p) => ({
      ...p,
      taskStats: taskStats[p.id] || { total: 0, done: 0, in_progress: 0, todo: 0, total_time: 0 },
      assignedUsers: projectUsers[p.id] || [],
      tasks: allProjectTasks[p.id] || [],
    }));

    return res.json({
      success: true,
      projects: enriched,
      summary: {
        totalProjects: enriched.length,
        totalTasks: Object.values(taskStats).reduce((a, b) => a + b.total, 0),
        completedTasks: Object.values(taskStats).reduce((a, b) => a + b.done, 0),
        inProgressTasks: Object.values(taskStats).reduce((a, b) => a + b.in_progress, 0),
        todoTasks: Object.values(taskStats).reduce((a, b) => a + b.todo, 0),
        totalTimeSpent: Object.values(taskStats).reduce((a, b) => a + b.total_time, 0),
      },
    });
  } catch (error) {
    console.error("Portfolio report error:", error);
    return res.status(500).json({ error: "Failed to generate report data" });
  }
});

export default router;
