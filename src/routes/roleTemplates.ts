import { Router, type Request, type Response } from "express";
import { requireAuth } from "../middleware/auth.js";
import { supabaseAdmin } from "../lib/supabase.js";

const router = Router();

router.use(requireAuth);

function isAdmin(req: Request): boolean {
  if (req.user?.user_metadata?.role === "admin") return true;
  const permissions: string[] = req.user?.user_metadata?.permissions || [];
  return permissions.includes("team.manage");
}

// GET /api/role-templates — list saved role templates
router.get("/", async (req: Request, res: Response) => {
  try {
    const { data, error } = await req.supabase!
      .from("role_templates")
      .select("*")
      .order("name", { ascending: true });

    if (error) throw error;

    return res.json({ success: true, data });
  } catch (error) {
    console.error("Error fetching role templates:", error);
    return res.status(500).json({ error: "Failed to fetch role templates" });
  }
});

// POST /api/role-templates  { name, permissions[] } — create a role template (admin only)
router.post("/", async (req: Request, res: Response) => {
  if (!isAdmin(req)) {
    return res.status(403).json({ error: "Forbidden. Only admin can create role templates." });
  }

  const { name, permissions } = req.body || {};
  if (!name || !Array.isArray(permissions)) {
    return res.status(400).json({ error: "name and permissions[] are required" });
  }

  const { data, error } = await supabaseAdmin
    .from("role_templates")
    .insert({ name, permissions, created_by: req.user!.id })
    .select()
    .single();

  if (error) {
    return res.status(500).json({ error: error.message });
  }

  return res.json({ success: true, data });
});

// PATCH /api/role-templates  { id, name?, permissions[]? } — update a role template (admin only)
router.patch("/", async (req: Request, res: Response) => {
  if (!isAdmin(req)) {
    return res.status(403).json({ error: "Forbidden. Only admin can update role templates." });
  }

  const { id, name, permissions } = req.body || {};
  if (!id) {
    return res.status(400).json({ error: "id is required" });
  }

  const updateData: { name?: string; permissions?: string[]; updated_at: string } = {
    updated_at: new Date().toISOString(),
  };
  if (name !== undefined) updateData.name = name;
  if (permissions !== undefined) updateData.permissions = permissions;

  const { data, error } = await supabaseAdmin
    .from("role_templates")
    .update(updateData)
    .eq("id", id)
    .select()
    .single();

  if (error) {
    return res.status(500).json({ error: error.message });
  }

  return res.json({ success: true, data });
});

// DELETE /api/role-templates?id=... — delete a role template (admin only)
router.delete("/", async (req: Request, res: Response) => {
  if (!isAdmin(req)) {
    return res.status(403).json({ error: "Forbidden. Only admin can delete role templates." });
  }

  const id = req.query.id as string | undefined;
  if (!id) {
    return res.status(400).json({ error: "id is required" });
  }

  const { error } = await supabaseAdmin.from("role_templates").delete().eq("id", id);

  if (error) {
    return res.status(500).json({ error: error.message });
  }

  return res.json({ success: true });
});

export default router;
