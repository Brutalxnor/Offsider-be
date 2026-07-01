import { Router, type Request, type Response } from "express";
import { supabaseAdmin } from "../lib/supabase.js";

const router = Router();

const AGENT_SECRET = process.env.OPENCLAW_AGENT_SECRET!;

function checkAuth(req: Request): boolean {
    const auth = req.headers.authorization;
    return auth === `Bearer ${AGENT_SECRET}`;
}

// Default deadline when an admin op doesn't specify its own due_date: +30 min.
const HALF_HOUR_MS = 30 * 60 * 1000;
const defaultDue = () => new Date(Date.now() + HALF_HOUR_MS).toISOString();

// GET /api/openclaw/admin-ops  — list agent admin ops by tag/status
router.get("/", async (req: Request, res: Response) => {
    if (!checkAuth(req)) return res.status(401).json({ error: "Unauthorized" });

    const tag = (req.query.tag as string | undefined) || "openclaw-ai";
    const status = req.query.status as string | undefined;

    let query = supabaseAdmin
        .from("admin_ops")
        .select(`
      *,
      created_by_profile:profiles!admin_ops_created_by_fkey(id, full_name, avatar_url)
    `)
        .contains("tags", [tag])
        .order("created_at", { ascending: false });

    if (status) query = query.eq("status", status);

    const { data, error } = await query;
    if (error) return res.status(500).json({ error: error.message });

    const ops = data || [];

    // Resolve assigned_to (uuid[]) → profile objects in a single lookup.
    const assigneeIds = [...new Set(ops.flatMap((o) => o.assigned_to || []))];
    let userMap = new Map<string, { id: string; full_name: string; avatar_url: string | null; role: string | null }>();

    if (assigneeIds.length > 0) {
        const { data: users, error: usersError } = await supabaseAdmin
            .from("profiles")
            .select("id, full_name, avatar_url, role")
            .in("id", assigneeIds);

        if (usersError) return res.status(500).json({ error: usersError.message });
        userMap = new Map((users || []).map((u) => [u.id, u]));
    }

    const opsWithUsers = ops.map((o) => ({
        ...o,
        assigned_users: (o.assigned_to || [])
            .map((id: string) => userMap.get(id))
            .filter(Boolean),
    }));

    return res.json({ success: true, adminOps: opsWithUsers });
});

interface BulkAdminOpInput {
    url?: string;
    title: string;
    description?: string;
    assigned_to?: string[];
    created_by?: string;
    priority?: string;
    due_date?: string;
}

// POST /api/openclaw/admin-ops  — bulk or single admin op insert
router.post("/", async (req: Request, res: Response) => {
    if (!checkAuth(req)) return res.status(401).json({ error: "Unauthorized" });

    const body = req.body;

    // Bulk insert: adminOps array (also accepts `tasks` for convenience)
    const bulk: BulkAdminOpInput[] | undefined = Array.isArray(body.adminOps)
        ? body.adminOps
        : Array.isArray(body.tasks)
        ? body.tasks
        : undefined;

    if (bulk) {
        if (bulk.length === 0) {
            return res.status(400).json({ error: "adminOps array is empty" });
        }

        for (let i = 0; i < bulk.length; i++) {
            if (!bulk[i].title) {
                return res.status(400).json({ error: `Admin op at index ${i} is missing required field: title` });
            }
        }

        const inserts = bulk.map((t) => ({
            title: t.title,
            description: t.description && t.url
                ? `${t.description}\n\nSource: ${t.url}`
                : t.description || (t.url ? `Source: ${t.url}` : null),
            status: "todo",
            priority: t.priority || "medium",
            created_by: t.created_by || null,
            assigned_to: t.assigned_to || [],
            tags: ["openclaw-ai"],
            story_points: 1,
            estimated_hours: 0,
            attachments: [],
            is_verified: true,
            verified_at: new Date().toISOString(),
            total_time_spent: 0,
            // ✅ default deadline = +30 min when none supplied
            due_date: t.due_date || defaultDue(),
        }));

        const { data, error } = await supabaseAdmin
            .from("admin_ops")
            .insert(inserts)
            .select("id, title, due_date");

        if (error) return res.status(500).json({ error: error.message });

        return res.json({ success: true, created: data?.length ?? 0, adminOps: data });
    }

    // Single insert
    const { title, description, assigned_to = [], created_by = null, priority = "medium", due_date, tags = [] } = body;

    if (!title) return res.status(400).json({ error: "title is required" });

    const finalTags = [...new Set([...tags, "openclaw-ai"])];

    const { data, error } = await supabaseAdmin
        .from("admin_ops")
        .insert({
            title,
            description,
            status: "todo",
            created_by,
            assigned_to,
            priority,
            // ✅ default deadline = +30 min when none supplied
            due_date: due_date || defaultDue(),
            tags: finalTags,
            is_verified: true,
            verified_at: new Date().toISOString(),
            total_time_spent: 0,
        })
        .select()
        .single();

    if (error) return res.status(500).json({ error: error.message });
    return res.json({ success: true, adminOp: data });
});

// DELETE /api/openclaw/admin-ops  — delete agent-managed admin ops by id/title
router.delete("/", async (req: Request, res: Response) => {
    if (!checkAuth(req)) return res.status(401).json({ error: "Unauthorized" });

    let id = (req.query.id as string | undefined) || undefined;
    let title = (req.query.title as string | undefined) || undefined;
    const tag = (req.query.tag as string | undefined) || "openclaw-ai";

    if (!id && !title) {
        try {
            const body = req.body;
            id = body.id ?? id;
            title = body.title ?? title;
        } catch {
            // no JSON body
        }
    }

    if (!id && !title) {
        return res.status(400).json({ error: "Provide 'id' (single op) or 'title' (ops matching title)" });
    }

    // Only ever delete agent-managed ops (tagged) so manual ones are safe.
    let query = supabaseAdmin.from("admin_ops").delete().contains("tags", [tag]);

    if (id) {
        query = query.eq("id", id);
    } else if (title) {
        query = query.eq("title", title);
    }

    const { data, error } = await query.select("id");
    if (error) return res.status(500).json({ error: error.message });

    return res.json({ success: true, deleted: data?.length ?? 0, ids: data?.map((d) => d.id) ?? [] });
});

// PATCH /api/openclaw/admin-ops  — update an admin op
router.patch("/", async (req: Request, res: Response) => {
    if (!checkAuth(req)) return res.status(401).json({ error: "Unauthorized" });

    const body = req.body;
    const { id, status, total_time_spent, ...rest } = body;

    if (!id) return res.status(400).json({ error: "id is required" });

    const updateData: Record<string, unknown> = { updated_at: new Date().toISOString(), ...rest };
    if (status) updateData.status = status;
    if (total_time_spent !== undefined) updateData.total_time_spent = total_time_spent;

    const { data, error } = await supabaseAdmin
        .from("admin_ops")
        .update(updateData)
        .eq("id", id)
        .select()
        .single();

    if (error) return res.status(500).json({ error: error.message });
    return res.json({ success: true, adminOp: data });
});

export default router;
