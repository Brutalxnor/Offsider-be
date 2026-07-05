import { Router, type Request, type Response } from "express";
import { requireAuth } from "../middleware/auth.js";

const router = Router();

// All project routes require an authenticated user.
router.use(requireAuth);

function hasPermission(user: Request["user"], key: string): boolean {
  const permissions: string[] = user?.user_metadata?.permissions || [];
  return permissions.includes(key);
}

const VIEW_ROLES = ["engineer", "team_leader", "manager", "admin", "graphic_designer", "strategist", "media_buyer"];
const VIEW_PERMISSIONS = ["projects.view", "projects.manage", "tasks.manage"];

router.get("/", async (req: Request, res: Response) => {
  try {
    const supabase = req.supabase!;
    const user = req.user!;

    const userRole = user.user_metadata?.role;

    if (
      !VIEW_ROLES.includes(userRole) &&
      !VIEW_PERMISSIONS.some((p) => hasPermission(user, p))
    ) {
      return res.status(403).json({ error: "Access denied" });
    }

    const limit = parseInt((req.query.limit as string) || "0", 10);
    const status = req.query.status as string | undefined;
    const countOnly = req.query.count === "true";

    let projectsQuery;

    if (countOnly) {
      projectsQuery = supabase
        .from("projects")
        .select("*", { count: "exact", head: true });
    } else {
      const selectString = (userRole === "engineer" || userRole === "graphic_designer" || userRole === "strategist" || userRole === "media_buyer")
        ? `*, client:clients(id, name), created_by_profile:profiles!projects_created_by_fkey(id, full_name, role), project_engineers!inner(engineer_id)`
        : `*, client:clients(id, name), created_by_profile:profiles!projects_created_by_fkey(id, full_name, role), project_engineers(engineer_id)`;

      projectsQuery = supabase
        .from("projects")
        .select(selectString)
        .order("updated_at", { ascending: false });
    }

    if (userRole === "engineer" || userRole === "graphic_designer" || userRole === "strategist" || userRole === "media_buyer") {
      projectsQuery = projectsQuery.eq("project_engineers.engineer_id", user.id);
    }

    if (status) {
      projectsQuery = projectsQuery.eq("status", status);
    }

    if (limit > 0 && !countOnly) {
      projectsQuery = projectsQuery.limit(limit);
    }

    if (countOnly) {
      const { count, error } = await projectsQuery;
      if (error) throw error;
      return res.json({ success: true, count });
    }

    const { data: rawProjects, error } = await projectsQuery;
    if (error) throw error;

    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const projects = rawProjects?.map((p: any) => ({
      ...p,
      assigned_engineers: p.project_engineers?.map((pe: { engineer_id: string }) => pe.engineer_id) || []
    }));

    return res.json({ success: true, projects });
  } catch (error) {
    console.error("Error in GET /api/projects:", error);
    return res.status(500).json({ error: "Internal server error" });
  }
});

router.post("/", async (req: Request, res: Response) => {
  try {
    const supabase = req.supabase!;
    const user = req.user!;

    const userRole = user.user_metadata?.role;
    if (!["manager", "admin", "team_leader"].includes(userRole) && !hasPermission(user, "projects.manage")) {
      return res.status(403).json({ error: "Access denied" });
    }

    const body = req.body;
    const {
      name,
      description,
      client_id,
      start_date,
      end_date,
      project_type,
      budget,
      status,
      photo_url,
      assigned_engineers = [],
      assigned_leaders,
    } = body;

    if (!name || !start_date || !project_type) {
      return res.status(400).json({ error: "Missing required fields" });
    }

    const { data: project, error } = await supabase
      .from("projects")
      .insert({
        name,
        description: description || null,
        client_id: client_id || null,
        start_date,
        end_date: end_date || null,
        project_type,
        budget: budget || null,
        status: status || "not_started",
        photo_url: photo_url || null,
        created_by: user.id,
        created_at: new Date().toISOString(),
      })
      .select()
      .single();

    if (error) throw error;

    if (project && assigned_engineers.length > 0) {
      const insertRows = assigned_engineers.map((engineer_id: string) => ({
        project_id: project.id,
        engineer_id,
        leader_id: assigned_leaders,
        assigned_at: new Date().toISOString(),
      }));

      const { error: joinErr } = await supabase
        .from("project_engineers")
        .insert(insertRows);

      if (joinErr) throw joinErr;
    }

    return res.json({ success: true, project });
  } catch (error) {
    console.error("Error in POST /api/projects:", error);
    return res.status(500).json({ error: "Internal server error" });
  }
});

router.patch("/", async (req: Request, res: Response) => {
  try {
    const supabase = req.supabase!;
    const user = req.user!;

    const userRole = user.user_metadata?.role;
    if (!["manager", "admin"].includes(userRole) && !hasPermission(user, "projects.manage")) {
      return res.status(403).json({ error: "Access denied" });
    }

    const body = req.body;
    const {
      projectId,
      name,
      description,
      client_id,
      start_date,
      end_date,
      project_type,
      budget,
      status,
      photo_url,
      assigned_engineers = [],
    } = body;

    if (!projectId) {
      return res.status(400).json({ error: "Project ID required" });
    }

    const updateData: Partial<
      Omit<typeof body, "projectId" | "assigned_engineers">
    > & { updated_at: string } = {
      updated_at: new Date().toISOString(),
    };

    if (name !== undefined) updateData.name = name;
    if (description !== undefined) updateData.description = description;
    if (client_id !== undefined) updateData.client_id = client_id;
    if (start_date !== undefined) updateData.start_date = start_date;
    if (end_date !== undefined) updateData.end_date = end_date;
    if (project_type !== undefined) updateData.project_type = project_type;
    if (budget !== undefined) updateData.budget = budget;
    if (status !== undefined) updateData.status = status;
    if (photo_url !== undefined) updateData.photo_url = photo_url;

    const { data: project, error } = await supabase
      .from("projects")
      .update(updateData)
      .eq("id", projectId)
      .select()
      .single();

    if (error) throw error;

    if (project) {
      const { error: delErr } = await supabase
        .from("project_engineers")
        .delete()
        .eq("project_id", projectId);
      if (delErr) throw delErr;

      if (assigned_engineers.length > 0) {
        const insertRows = assigned_engineers.map((engineer_id: string) => ({
          project_id: projectId,
          engineer_id,
          assigned_at: new Date().toISOString(),
        }));

        const { error: insertErr } = await supabase
          .from("project_engineers")
          .insert(insertRows);
        if (insertErr) throw insertErr;
      }
    }

    return res.json({ success: true, project });
  } catch (error) {
    console.error("Error in PATCH /api/projects:", error);
    const errorMessage = error instanceof Error ? error.message : "Unknown error";
    return res.status(500).json({ error: `Internal server error: ${errorMessage}` });
  }
});

router.delete("/", async (req: Request, res: Response) => {
  try {
    const supabase = req.supabase!;
    const user = req.user!;

    const userRole = user.user_metadata?.role;
    if (!["manager", "admin"].includes(userRole) && !hasPermission(user, "projects.manage")) {
      return res.status(403).json({ error: "Access denied" });
    }

    const projectId = req.query.projectId as string | undefined;
    if (!projectId) {
      return res.status(400).json({ error: "Project ID required" }) ;
    }

    const { error } = await supabase
      .from("projects")
      .delete()
      .eq("id", projectId);

    if (error) throw error;

    return res.json({ success: true, message: "Project deleted" });
  } catch (error) {
    console.error("Error in DELETE /api/projects:", error);
    return res.status(500).json({ error: "Internal server error" });
  }
});

export default router;
