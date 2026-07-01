import { Router, type Request, type Response } from "express";
import { supabaseAdmin } from "../lib/supabase.js";

const router = Router();

const AGENT_SECRET = process.env.OPENCLAW_AGENT_SECRET!;

function checkAuth(req: Request): boolean {
    const auth = req.headers.authorization;
    return auth === `Bearer ${AGENT_SECRET}`;
}

// GET /api/openclaw/tasks  — list agent tasks by tag/status
router.get("/", async (req: Request, res: Response) => {
    if (!checkAuth(req)) return res.status(401).json({ error: "Unauthorized" });

    const tag = (req.query.tag as string | undefined) || "openclaw-ai";
    const status = req.query.status as string | undefined;

    // NOTE: tasks → profiles has multiple FKs (created_by, verified_by) so the
    // relationship must be named explicitly. `assigned_to` is a uuid[] column,
    // not a FK, so assignees are resolved manually below (same as /api/tasks).
    let query = supabaseAdmin
        .from("tasks")
        .select(`
      *,
      created_by_profile:profiles!tasks_created_by_fkey(id, full_name, avatar_url)
    `)
        .contains("tags", [tag])
        .order("created_at", { ascending: false });

    if (status) query = query.eq("status", status);

    const { data, error } = await query;
    if (error) {
        return res.status(500).json({ error: error.message });
    }

    const tasks = data || [];

    // Resolve assigned_to (uuid[]) → profile objects in a single lookup.
    const assigneeIds = [...new Set(tasks.flatMap((t) => t.assigned_to || []))];
    let userMap = new Map<string, { id: string; full_name: string; avatar_url: string | null; role: string | null }>();

    if (assigneeIds.length > 0) {
        const { data: users, error: usersError } = await supabaseAdmin
            .from("profiles")
            .select("id, full_name, avatar_url, role")
            .in("id", assigneeIds);

        if (usersError) return res.status(500).json({ error: usersError.message });
        userMap = new Map((users || []).map((u) => [u.id, u]));
    }

    const tasksWithUsers = tasks.map((t) => ({
        ...t,
        assigned_users: (t.assigned_to || [])
            .map((id: string) => userMap.get(id))
            .filter(Boolean),
    }));

    return res.json({ success: true, tasks: tasksWithUsers });
});

interface BulkTaskInput {
    url?: string;
    project_name: string;
    title: string;
    description?: string;
    assigned_to?: string[];
    created_by?: string;
    due_date?: string;
}

// POST /api/openclaw/tasks  — bulk or single task insert
router.post("/", async (req: Request, res: Response) => {
    if (!checkAuth(req)) return res.status(401).json({ error: "Unauthorized" });

    const body = req.body;

    // Bulk insert: tasks array
    if (Array.isArray(body.tasks)) {
        const tasks: BulkTaskInput[] = body.tasks;

        if (tasks.length === 0) {
            return res.status(400).json({ error: "tasks array is empty" });
        }

        for (let i = 0; i < tasks.length; i++) {
            const t = tasks[i];
            if (!t.title || !t.project_name) {
                return res.status(400).json({ error: `Task at index ${i} is missing required fields: project_name, title` });
            }
        }

        // Resolve project names → ids
        const uniqueNames = [...new Set(tasks.map((t) => t.project_name))];
        const { data: projects, error: projectsError } = await supabaseAdmin
            .from("projects")
            .select("id, name")
            .in("name", uniqueNames);

        if (projectsError) return res.status(500).json({ error: projectsError.message });

        const projectMap = new Map<string, string>();
        (projects || []).forEach((p) => projectMap.set(p.name, p.id));

        // Fallback deadline when a task doesn't specify its own due_date.
        const oneHourFromNow = new Date(Date.now() + 60 * 60 * 1000).toISOString();

        const inserts = tasks.map((t) => ({
            title: t.title,
            description: t.description && t.url
                ? `${t.description}\n\nSource: ${t.url}`
                : t.description || (t.url ? `Source: ${t.url}` : null),
            status: "todo",
            priority: "medium",
            created_by: t.created_by || null,
            assigned_to: t.assigned_to || [],
            tags: ["openclaw-ai"],
            project_id: projectMap.get(t.project_name) ?? null,
            story_points: 1,
            estimated_hours: 0,
            attachments: [],
            is_verified: true,
            verified_at: new Date().toISOString(),
            total_time_spent: 0,
            due_date: t.due_date || oneHourFromNow,
        }));

        const { data, error } = await supabaseAdmin
            .from("tasks")
            .insert(inserts)
            .select("id, title, project_id");

        if (error) return res.status(500).json({ error: error.message });

        return res.json({ success: true, created: data?.length ?? 0, tasks: data });
    }

    // Single task insert (original behaviour)
    const { title, description, assigned_to = [], priority = "medium", due_date, tags = [] } = body;

    const finalTags = [...new Set([...tags, "openclaw-ai"])];

    const { data, error } = await supabaseAdmin
        .from("tasks")
        .insert({
            title,
            description,
            status: "todo",
            assigned_to,
            priority,
            due_date,
            tags: finalTags,
            is_verified: false,
            total_time_spent: 0,
        })
        .select()
        .single();

    if (error) return res.status(500).json({ error: error.message });
    return res.json({ success: true, task: data });
});

// DELETE /api/openclaw/tasks  — delete agent-managed tasks by id/title/project_id
router.delete("/", async (req: Request, res: Response) => {
    if (!checkAuth(req)) return res.status(401).json({ error: "Unauthorized" });

    // Accept params from the query string (?id= / ?title= / ?project_id=) or a JSON body.
    let id = (req.query.id as string | undefined) || undefined;
    let title = (req.query.title as string | undefined) || undefined;
    let projectId = (req.query.project_id as string | undefined) || undefined;
    const tag = (req.query.tag as string | undefined) || "openclaw-ai";

    if (!id && !title && !projectId) {
        try {
            const body = req.body;
            id = body.id ?? id;
            title = body.title ?? title;
            projectId = body.project_id ?? projectId;
        } catch {
            // no JSON body — fall through to validation below
        }
    }

    if (!id && !title && !projectId) {
        return res.status(400).json({ error: "Provide one of 'id' (single task), 'title' (tasks matching title), or 'project_id' (all tasks of a project)" });
    }

    // Only ever delete agent-managed tasks (tagged) so manual CRM tasks are safe.
    let query = supabaseAdmin.from("tasks").delete().contains("tags", [tag]);

    if (id) {
        query = query.eq("id", id);
    } else if (title) {
        query = query.eq("title", title);
    } else if (projectId) {
        query = query.eq("project_id", projectId);
    }

    const { data, error } = await query.select("id");
    if (error) return res.status(500).json({ error: error.message });

    return res.json({ success: true, deleted: data?.length ?? 0, ids: data?.map((d) => d.id) ?? [] });
});

// PATCH /api/openclaw/tasks  — update a task
router.patch("/", async (req: Request, res: Response) => {
    if (!checkAuth(req)) return res.status(401).json({ error: "Unauthorized" });

    const body = req.body;
    const { id, status, notes, total_time_spent, ...rest } = body;

    const updateData: Record<string, unknown> = { updated_at: new Date().toISOString(), ...rest };
    if (status) updateData.status = status;
    if (notes !== undefined) updateData.notes = notes;
    if (total_time_spent !== undefined) updateData.total_time_spent = total_time_spent;

    const { data, error } = await supabaseAdmin
        .from("tasks")
        .update(updateData)
        .eq("id", id)
        .select()
        .single();

    if (error) return res.status(500).json({ error: error.message });
    return res.json({ success: true, task: data });
});

export default router;
