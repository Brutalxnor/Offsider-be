import { Router, type Request, type Response } from "express";
import { requireAuth } from "../middleware/auth.js";
import { supabaseAdmin } from "../lib/supabase.js";

// NOTE: Notifications for admin_ops are fired by a DEDICATED DB trigger
// (notify_admin_op on public.admin_ops): one on INSERT (type 'admin_op')
// and one when status moves to 'done' (type 'admin_op_done'), with the
// notification title = the admin_op's own title. This route NEVER creates
// notifications itself — that logic is fully separate, in the database.

const router = Router();

const ALLOWED_ROLES = [
  "engineer",
  "team_leader",
  "manager",
  "admin",
  "graphic_designer",
  "strategist",
  "media_buyer",
];

function hasPermission(user: Request["user"], key: string): boolean {
  const permissions: string[] = user?.user_metadata?.permissions || [];
  return permissions.includes(key);
}

router.use(requireAuth);

// GET /api/admin-ops  — list admin operations
router.get("/", async (req: Request, res: Response) => {
  try {
    const supabase = req.supabase!;
    const user = req.user!;

    const userRole = user.user_metadata?.role;
    if (!ALLOWED_ROLES.includes(userRole) && !hasPermission(user, "tasks.manage")) {
      return res.status(403).json({ error: "Access denied" });
    }

    const limit = parseInt((req.query.limit as string) || "0", 10);
    const status = req.query.status as string | undefined;
    const priority = req.query.priority as string | undefined;
    const countOnly = (req.query.count as string | undefined) === "true";

    if (countOnly) {
      const { count, error } = await supabase
        .from("admin_ops")
        .select("*", { count: "exact", head: true });
      if (error) throw error;
      return res.json({ success: true, count });
    }

    let query = supabase
      .from("admin_ops")
      .select(
        `
          *,
          created_by_profile:profiles!admin_ops_created_by_fkey(id, full_name, role, avatar_url)
        `
      )
      .order("created_at", { ascending: false });

    if (priority) query = query.eq("priority", priority);

    if (status === "active") {
      query = query.in("status", ["todo", "in_progress"]);
    } else if (status) {
      query = query.eq("status", status);
    }

    if (limit > 0) query = query.limit(limit);

    const { data: ops, error } = await query;

    if (error) {
      console.error("Error fetching admin_ops:", error);
      return res.status(500).json({ error: error.message });
    }

    // Bulk fetch assigned users
    const allAssignedIds = Array.from(
      new Set(ops.flatMap((o: any) => o.assigned_to || []).filter((id: any) => id))
    );

    const userMap = new Map();
    if (allAssignedIds.length > 0) {
      const { data: users } = await supabase
        .from("profiles")
        .select("id, full_name, role, avatar_url")
        .in("id", allAssignedIds);
      users?.forEach((u: any) => userMap.set(u.id, u));
    }

    const opsWithUsers = ops.map((op: any) => ({
      ...op,
      assigned_users: op.assigned_to
        ? op.assigned_to.map((id: string) => userMap.get(id)).filter(Boolean)
        : [],
    }));

    return res.json({ success: true, adminOps: opsWithUsers });
  } catch (error) {
    console.error("Error in GET /api/admin-ops:", error);
    return res.status(500).json({ error: "Internal server error" });
  }
});

// POST /api/admin-ops  — create an admin operation
// The 'admin_op' notification is fired automatically by trg_notify_admin_op_insert.
router.post("/", async (req: Request, res: Response) => {
  try {
    const supabase = req.supabase!;
    const user = req.user!;

    const { data: profile } = await supabase
      .from("profiles")
      .select("role, permissions")
      .eq("id", user.id)
      .single();

    const userRole = profile?.role || "engineer";
    const profilePermissions: string[] = profile?.permissions || [];
    if (!ALLOWED_ROLES.includes(userRole) && !profilePermissions.includes("tasks.manage")) {
      return res.status(403).json({ error: "Access denied" });
    }

    const body = req.body;
    const {
      title,
      description,
      assigned_to,
      priority,
      due_date,
      tags,
      estimated_hours,
      attachments,
    } = body;

    if (!title) {
      return res.status(400).json({ error: "Title is required" });
    }

    const { data: adminOp, error } = await supabase
      .from("admin_ops")
      .insert({
        title,
        description,
        status: "todo",
        created_by: user.id,
        assigned_to: assigned_to || [],
        priority: priority || "medium",
        due_date: due_date || null,
        tags: tags || [],
        estimated_hours: estimated_hours || 0,
        attachments: attachments || [],
      })
      .select()
      .single();

    if (error) {
      console.error("Error creating admin_op:", error);
      return res.status(500).json({ error: error.message });
    }

    return res.json({ success: true, adminOp });
  } catch (error) {
    console.error("Error in POST /api/admin-ops:", error);
    return res.status(500).json({ error: "Internal server error" });
  }
});

// PATCH /api/admin-ops  — update an admin operation
// Moving status to 'done' fires the 'admin_op_done' notification via trg_notify_admin_op_done.
router.patch("/", async (req: Request, res: Response) => {
  try {
    const supabase = req.supabase!;

    const body = req.body;
    const {
      adminOpId,
      status,
      assigned_to,
      priority,
      title,
      description,
      due_date,
      estimated_hours,
      attachments,
    } = body;

    if (!adminOpId) {
      return res.status(400).json({ error: "adminOpId required" });
    }

    const updateData: {
      updated_at: string;
      status?: string;
      assigned_to?: string[];
      priority?: string;
      title?: string;
      description?: string | null;
      due_date?: string | null;
      estimated_hours?: number;
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      attachments?: any[];
    } = {
      updated_at: new Date().toISOString(),
    };

    if (status) updateData.status = status;
    if (assigned_to !== undefined) updateData.assigned_to = assigned_to;
    if (priority) updateData.priority = priority;
    if (title) updateData.title = title;
    if (description !== undefined) updateData.description = description;
    if (due_date !== undefined) updateData.due_date = due_date;
    if (estimated_hours !== undefined) updateData.estimated_hours = estimated_hours;
    if (attachments !== undefined) updateData.attachments = attachments;

    const { data: adminOp, error } = await supabase
      .from("admin_ops")
      .update(updateData)
      .eq("id", adminOpId)
      .select()
      .single();

    if (error) {
      console.error("Error updating admin_op:", error);
      return res.status(500).json({ error: error.message });
    }

    return res.json({ success: true, adminOp });
  } catch (error) {
    console.error("Error in PATCH /api/admin-ops:", error);
    return res.status(500).json({ error: "Internal server error" });
  }
});

// DELETE /api/admin-ops?adminOpId=...  — delete an admin operation
router.delete("/", async (req: Request, res: Response) => {
  try {
    const adminOpId = req.query.adminOpId as string | undefined;

    if (!adminOpId) {
      return res.status(400).json({ error: "adminOpId is required" });
    }

    const { error } = await supabaseAdmin
      .from("admin_ops")
      .delete()
      .eq("id", adminOpId);

    if (error) {
      return res.status(500).json({ error: error.message });
    }

    return res.json({ message: "Deleted successfully" });
  } catch (error) {
    console.error("Error in DELETE /api/admin-ops:", error);
    return res.status(500).json({ error: "Internal server error" });
  }
});

export default router;
