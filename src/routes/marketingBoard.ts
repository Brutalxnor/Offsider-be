import { Router, type Request, type Response } from "express";
import { requireAuth } from "../middleware/auth.js";
import { supabaseAdmin } from "../lib/supabase.js";
import { createNotifications } from "../lib/notificationService.js";

const router = Router();

// All marketing-board routes require an authenticated user.
router.use(requireAuth);

const BOARD_ROLES = ["engineer", "team_leader", "manager", "admin", "graphic_designer", "strategist", "media_buyer"];

function hasPermission(user: Request["user"], key: string): boolean {
    const permissions: string[] = user?.user_metadata?.permissions || [];
    return permissions.includes(key);
}

// GET /api/marketing-board  — list marketing board tasks
router.get("/", async (req: Request, res: Response) => {
    try {
        const supabase = req.supabase!;
        const user = req.user!;

        const userRole = user.user_metadata?.role;

        if (!BOARD_ROLES.includes(userRole) && !hasPermission(user, "tasks.manage")) {
            return res.status(403).json({ error: "Access denied" });
        }

        // We only want marketing board tasks
        const query = supabase
            .from("tasks")
            .select(`
        *,
        created_by_profile:profiles!tasks_created_by_fkey(id, full_name, role, avatar_url),
        comments:task_comments(count)
      `)
            .contains("tags", ["marketing_board"])
            .order("created_at", { ascending: false });

        const { data: tasks, error } = await query;

        if (error) {
            console.error("Error fetching marketing board tasks:", error);
            return res.status(500).json({ error: error.message });
        }

        // Bulk fetch assigned users optimization
        const allAssignedIds = Array.from(new Set(
            tasks
                .flatMap(t => t.assigned_to || [])
                .filter(id => id)
        ));

        const userMap = new Map();
        if (allAssignedIds.length > 0) {
            const { data: users } = await supabase
                .from("profiles")
                .select("id, full_name, role, avatar_url")
                .in("id", allAssignedIds);

            users?.forEach(u => userMap.set(u.id, u));
        }

        const tasksWithExtras = tasks.map((task) => {
            const assignedUsers = task.assigned_to
                ? task.assigned_to.map((id: string) => userMap.get(id)).filter(Boolean)
                : [];

            return {
                ...task,
                assigned_users: assignedUsers,
                comment_count: task.comments?.[0]?.count || 0
            };
        });

        return res.json({ success: true, tasks: tasksWithExtras });
    } catch (error) {
        console.error("Error in GET /api/marketing-board:", error);
        return res.status(500).json({ error: "Internal server error" });
    }
});

// POST /api/marketing-board  — create a marketing board task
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

        if (!BOARD_ROLES.includes(userRole) && !profilePermissions.includes("tasks.manage")) {
            return res.status(403).json({ error: "Access denied" });
        }

        const body = req.body;
        const {
            title,
            description,
            assigned_to,
            priority,
            due_date,
            tags = [],
            attachments = [],
        } = body;

        if (!title) {
            return res.status(400).json({ error: "Title is required" });
        }

        // Auto tag as marketing_board
        const finalTags = Array.from(new Set([...tags, "marketing_board"]));

        const { data: task, error } = await supabase
            .from("tasks")
            .insert({
                title,
                description,
                status: "todo",
                created_by: user.id,
                assigned_to: assigned_to || [],
                priority: priority || "medium",
                due_date: due_date || null,
                tags: finalTags,
                attachments: attachments,
                is_verified: true, // Auto-verify Marketing Board tasks initially
                verified_at: new Date().toISOString(),
                verified_by: user.id,
            })
            .select()
            .single();

        if (error) {
            console.error("Error creating marketing board task:", error);
            return res.status(500).json({ error: error.message });
        }

        // Log history
        await supabase.from("task_history").insert({
            task_id: task.id,
            changed_by: user.id,
            from_status: null,
            to_status: "todo",
            notes: `Marketing Board Task created`,
        });

        // Notify assigned users
        const creatorName = user.user_metadata?.full_name || user.email || "User";

        if (assigned_to && assigned_to.length > 0) {
            const notifiedUsers = assigned_to.filter((id: string) => id !== user.id);
            if (notifiedUsers.length > 0) {
                await createNotifications({
                    userIds: notifiedUsers,
                    type: "task_assigned",
                    title: "New Marketing Board Task",
                    message: `${creatorName} assigned you to a new task: "${title}"`,
                    link: `/dashboard/projects?tab=design`,
                    actorId: user.id
                });
            }
        }

        return res.json({ success: true, task });
    } catch (error) {
        console.error("Error in POST /api/marketing-board:", error);
        return res.status(500).json({ error: "Internal server error" });
    }
});

// PATCH /api/marketing-board  — update a marketing board task
router.patch("/", async (req: Request, res: Response) => {
    try {
        const supabase = req.supabase!;
        const user = req.user!;

        const body = req.body;
        const {
            taskId,
            status,
            assigned_to,
            priority,
            title,
            description,
            due_date,
            attachments
        } = body;

        if (!taskId) {
            return res.status(400).json({ error: "Task ID required" });
        }

        // Get current task to check assignees and status
        const { data: currentTask } = await supabase
            .from("tasks")
            .select("status, assigned_to")
            .eq("id", taskId)
            .single();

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
        if (attachments !== undefined) updateData.attachments = attachments;

        const { data: task, error } = await supabase
            .from("tasks")
            .update(updateData)
            .eq("id", taskId)
            .select()
            .single();

        if (error) {
            console.error("Error updating marketing board task:", error);
            return res.status(500).json({ error: error.message });
        }

        // Log history if status changed
        if (status && currentTask && currentTask.status !== status) {
            await supabase.from("task_history").insert({
                task_id: taskId,
                changed_by: user.id,
                from_status: currentTask.status,
                to_status: status,
                notes: `Status changed from ${currentTask.status} to ${status}`,
            });
        }

        // Checking if assignment changed
        if (assigned_to && currentTask) {
            const oldAssignees = currentTask.assigned_to || [];
            const newAssignees = assigned_to;

            // Find newly added assignees
            const addedAssignees = newAssignees.filter((id: string) => !oldAssignees.includes(id) && id !== user.id);

            if (addedAssignees.length > 0) {
                const creatorName = user.user_metadata?.full_name || user.email || "User";
                await createNotifications({
                    userIds: addedAssignees,
                    type: "task_assigned",
                    title: "Task Assigned",
                    message: `${creatorName} assigned you to task: "${task.title || title}"`,
                    link: `/dashboard/projects?tab=design`,
                    actorId: user.id
                });
            }
        }

        return res.json({ success: true, task });
    } catch (error) {
        console.error("Error in PATCH /api/marketing-board:", error);
        return res.status(500).json({ error: "Internal server error" });
    }
});

// DELETE /api/marketing-board  — delete a marketing board task
router.delete("/", async (req: Request, res: Response) => {
    try {
        const taskId = req.query.taskId as string | undefined;

        if (!taskId) {
            return res.json({ error: "TaskId is required", status: 404 });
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
        console.error("Error in DELETE /api/marketing-board:", error);
        return res.status(500).json({ error: "Internal server error" });
    }
});

// GET /api/marketing-board/comments  — list comments for a task
router.get("/comments", async (req: Request, res: Response) => {
    try {
        const supabase = req.supabase!;

        const taskId = req.query.taskId as string | undefined;

        if (!taskId) {
            return res.status(400).json({ error: "taskId is required" });
        }

        const { data: comments, error } = await supabase
            .from("task_comments")
            .select(`
        *,
        user:profiles!task_comments_user_id_fkey(id, full_name, avatar_url, role)
      `)
            .eq("task_id", taskId)
            .order("created_at", { ascending: true });

        if (error) {
            console.error("Error fetching comments:", error);
            return res.status(500).json({ error: error.message });
        }

        return res.json({ success: true, comments });
    } catch (error) {
        console.error("Error in GET /api/marketing-board/comments:", error);
        return res.status(500).json({ error: "Internal server error" });
    }
});

// POST /api/marketing-board/comments  — create a comment on a task
router.post("/comments", async (req: Request, res: Response) => {
    try {
        const supabase = req.supabase!;
        const user = req.user!;

        const body = req.body;
        const { taskId, comment, mentionedUserIds = [] } = body;

        if (!taskId || !comment) {
            return res.status(400).json({ error: "taskId and comment are required" });
        }

        // 1. Insert comment
        const { data: newComment, error } = await supabase
            .from("task_comments")
            .insert({
                task_id: taskId,
                user_id: user.id,
                comment,
            })
            .select(`
        *,
        user:profiles!task_comments_user_id_fkey(id, full_name, avatar_url, role)
      `)
            .single();

        if (error) {
            console.error("Error creating comment:", error);
            return res.status(500).json({ error: error.message });
        }

        // 2. Handle Notifications
        // Fetch task info to get title and assignees
        const { data: task } = await supabase
            .from("tasks")
            .select("title, assigned_to")
            .eq("id", taskId)
            .single();

        const taskTitle = task?.title || "a task";
        const creatorName = user.user_metadata?.full_name || user.email || "Someone";

        const mentionedUsers = new Set<string>();
        const notifyAssignees = new Set<string>();

        // Add mentioned users
        if (Array.isArray(mentionedUserIds)) {
            mentionedUserIds.forEach((id: string) => {
                if (id !== user.id) mentionedUsers.add(id);
            });
        }

        // Add assignees if they weren't explicitly mentioned
        if (task && Array.isArray(task.assigned_to)) {
            task.assigned_to.forEach((id: string) => {
                if (id !== user.id && !mentionedUsers.has(id)) {
                    notifyAssignees.add(id);
                }
            });
        }

        // Send Mention Notifications
        if (mentionedUsers.size > 0) {
            const mentionedArray = Array.from(mentionedUsers);
            await createNotifications({
                userIds: mentionedArray,
                type: "mention",
                title: "You were mentioned",
                message: `${creatorName} mentioned you on "${taskTitle}"`,
                link: `/dashboard/projects?tab=design`,
                actorId: user.id
            });
        }

        // Send Comment Notifications
        if (notifyAssignees.size > 0) {
            const assigneesArray = Array.from(notifyAssignees);
            await createNotifications({
                userIds: assigneesArray,
                type: "comment",
                title: "New Comment",
                message: `${creatorName} commented on "${taskTitle}"`,
                link: `/dashboard/projects?tab=design`,
                actorId: user.id
            });
        }

        return res.json({ success: true, comment: newComment });
    } catch (error) {
        console.error("Error in POST /api/marketing-board/comments:", error);
        return res.status(500).json({ error: "Internal server error" });
    }
});

export default router;
