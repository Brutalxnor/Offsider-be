import { Router, type Request, type Response } from "express";
import { requireAuth } from "../middleware/auth.js";

const router = Router();

// All project-engineer routes require an authenticated user.
router.use(requireAuth);

interface AssignRequestBody {
  projectId: string;
  engineerIds: string[];
}

router.get("/", async (req: Request, res: Response) => {
  try {
    const supabase = req.supabase!;

    const projectId = req.query.projectId as string | undefined;
    if (!projectId) {
      return res.status(400).json({ error: "Missing projectId" });
    }

    const { data: assignments, error } = await supabase
      .from("project_engineers")
      .select(
        `
        engineer_id,
        assigned_at,
        leader_id
      `
      )
      .eq("project_id", projectId);

    if (error) throw error;

    return res.json({ success: true, assignments });
  } catch (error) {
    console.error("GET /api/project-engineers error:", error);
    return res.status(500).json({ error: "Internal server error" });
  }
});

router.post("/", async (req: Request, res: Response) => {
  try {
    const supabase = req.supabase!;

    const body: AssignRequestBody = req.body;
    const { projectId, engineerIds } = body;

    if (!projectId || !engineerIds) {
      return res.status(400).json({ error: "Missing parameters" });
    }

    // Delete previous assignments
    const { error: delErr } = await supabase
      .from("project_engineers")
      .delete()
      .eq("project_id", projectId);
    if (delErr) throw delErr;

    // Insert new assignments
    const insertRows = engineerIds.map((engineer_id: string) => ({
      project_id: projectId,
      engineer_id,
      assigned_at: new Date().toISOString(),
    }));

    const { error: insertErr } = await supabase
      .from("project_engineers")
      .insert(insertRows);
    if (insertErr) throw insertErr;

    // Sync assigned_engineers column in projects table
    const { error: updateProjErr } = await supabase
      .from("projects")
      .update({ assigned_engineers: engineerIds })
      .eq("id", projectId);

    if (updateProjErr) throw updateProjErr;

    return res.json({
      success: true,
      message: "Engineer assignments updated",
    });
  } catch (error) {
    console.error("POST /api/project-engineers error:", error);
    return res.status(500).json({ error: "Internal server error" });
  }
});

router.delete("/", async (req: Request, res: Response) => {
  try {
    const supabase = req.supabase!;

    const projectId = req.query.projectId as string | undefined;
    if (!projectId) {
      return res.status(400).json({ error: "Missing projectId" });
    }

    const { error } = await supabase
      .from("project_engineers")
      .delete()
      .eq("project_id", projectId);

    if (error) throw error;

    return res.json({
      success: true,
      message: "Engineer assignments cleared",
    });
  } catch (error) {
    console.error("DELETE /api/project-engineers error:", error);
    return res.status(500).json({ error: "Internal server error" });
  }
});

export default router;
