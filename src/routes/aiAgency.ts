import { Router, type Request, type Response } from "express";
import { requireAuth } from "../middleware/auth.js";
import { supabaseAdmin } from "../lib/supabase.js";

const router = Router();

// All ai-agency routes require an authenticated user.
router.use(requireAuth);

// GET /api/ai-agency  — list AI agency tasks
router.get("/", async (req: Request, res: Response) => {
    try {
        const supabase = req.supabase!;

        const query = supabase
            .from("tasks")
            .select(`
                *,
                created_by_profile:profiles!tasks_created_by_fkey(id, full_name, role, avatar_url),
                comments:task_comments(count)
            `)
            .contains("tags", ["openclaw-ai"])
            .order("created_at", { ascending: false });

        const { data: tasks, error } = await query;

        if (error) {
            console.error("Error fetching AI agency tasks:", error);
            return res.status(500).json({ error: error.message });
        }

        // Bulk fetch assigned users
        const allAssignedIds = Array.from(new Set(
            (tasks || [])
                .flatMap(t => t.assigned_to || [])
                .filter((id: string) => id && id !== "openclaw-agent")
        ));

        const userMap = new Map();
        if (allAssignedIds.length > 0) {
            const { data: users } = await supabase
                .from("profiles")
                .select("id, full_name, role, avatar_url")
                .in("id", allAssignedIds);

            users?.forEach(u => userMap.set(u.id, u));
        }

        const tasksWithExtras = (tasks || []).map((task) => {
            const assignedUsers = task.assigned_to
                ? task.assigned_to
                    .filter((id: string) => id !== "openclaw-agent")
                    .map((id: string) => userMap.get(id))
                    .filter(Boolean)
                : [];

            return {
                ...task,
                assigned_users: assignedUsers,
                comment_count: task.comments?.[0]?.count || 0
            };
        });

        return res.json({ success: true, tasks: tasksWithExtras });
    } catch (error) {
        console.error("Error in GET /api/ai-agency:", error);
        return res.status(500).json({ error: "Internal server error" });
    }
});

// POST /api/ai-agency  — create an AI agency task
router.post("/", async (req: Request, res: Response) => {
    try {
        const supabase = req.supabase!;
        const user = req.user!;

        const body = req.body;
        const {
            title,
            description,
            assigned_to = [],
            priority = "medium",
            due_date,
        } = body;

        if (!title) {
            return res.status(400).json({ error: "Title is required" });
        }

        const { data: task, error } = await supabase
            .from("tasks")
            .insert({
                title,
                description,
                status: "todo",
                created_by: user.id,
                assigned_to,
                priority,
                due_date: due_date || null,
                tags: ["openclaw-ai"],
                is_verified: false,
                total_time_spent: 0,
            })
            .select()
            .single();

        if (error) {
            console.error("Error creating AI agency task:", error);
            return res.status(500).json({ error: error.message });
        }

        return res.json({ success: true, task });
    } catch (error) {
        console.error("Error in POST /api/ai-agency:", error);
        return res.status(500).json({ error: "Internal server error" });
    }
});

// PATCH /api/ai-agency  — update an AI agency task
router.patch("/", async (req: Request, res: Response) => {
    try {
        const supabase = req.supabase!;

        const body = req.body;
        const { taskId, status, assigned_to, priority, title, description, due_date } = body;

        if (!taskId) {
            return res.status(400).json({ error: "Task ID required" });
        }

        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        const updateData: any = {
            updated_at: new Date().toISOString(),
        };

        if (status) updateData.status = status;
        if (assigned_to !== undefined) updateData.assigned_to = assigned_to;
        if (priority) updateData.priority = priority;
        if (title) updateData.title = title;
        if (description !== undefined) updateData.description = description;
        if (due_date !== undefined) updateData.due_date = due_date;

        const { data: task, error } = await supabase
            .from("tasks")
            .update(updateData)
            .eq("id", taskId)
            .select()
            .single();

        if (error) {
            console.error("Error updating AI agency task:", error);
            return res.status(500).json({ error: error.message });
        }

        return res.json({ success: true, task });
    } catch (error) {
        console.error("Error in PATCH /api/ai-agency:", error);
        return res.status(500).json({ error: "Internal server error" });
    }
});

// DELETE /api/ai-agency  — delete an AI agency task
router.delete("/", async (req: Request, res: Response) => {
    try {
        const taskId = req.query.taskId as string | undefined;

        if (!taskId) {
            return res.status(404).json({ error: "TaskId is required" });
        }

        const { error } = await supabaseAdmin
            .from("tasks")
            .delete()
            .eq("id", taskId);

        if (error) {
            return res.status(500).json({ error: error.message });
        }

        return res.json({ success: true, message: "Deleted successfully" });
    } catch (error) {
        console.error("Error in DELETE /api/ai-agency:", error);
        return res.status(500).json({ error: "Internal server error" });
    }
});

export default router;
