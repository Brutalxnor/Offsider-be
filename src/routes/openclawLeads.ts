import { Router, type Request, type Response } from "express";
import { supabaseAdmin } from "../lib/supabase.js";

const router = Router();

const AGENT_SECRET = process.env.OPENCLAW_AGENT_SECRET!;

function checkAuth(req: Request): boolean {
  const auth = req.headers.authorization;
  return auth === `Bearer ${AGENT_SECRET}`;
}

// Resolve a category name → id (case-insensitive), else the default category.
async function resolveCategoryId(name?: string): Promise<string | null> {
  if (name) {
    const { data } = await supabaseAdmin
      .from("lead_categories")
      .select("id")
      .ilike("name", name)
      .maybeSingle();
    if (data?.id) return data.id;
  }
  const { data: def } = await supabaseAdmin
    .from("lead_categories")
    .select("id")
    .eq("is_default", true)
    .maybeSingle();
  return def?.id ?? null;
}

// GET /api/openclaw/leads — list agent-created leads (tagged in notes), optional status/type filter.
router.get("/", async (req: Request, res: Response) => {
  if (!checkAuth(req)) return res.status(401).json({ error: "Unauthorized" });

  const status = req.query.status as string | undefined;
  const leadType = req.query.type as string | undefined;

  let query = supabaseAdmin
    .from("leads")
    .select(
      `*, category:lead_categories(id, name, slug), assigned_user:profiles!leads_assigned_to_fkey(id, full_name, avatar_url)`
    )
    .order("created_at", { ascending: false });

  if (status) query = query.eq("status", status);
  if (leadType) query = query.eq("lead_type", leadType);

  const { data, error } = await query;
  if (error) return res.status(500).json({ error: error.message });
  return res.json({ success: true, leads: data || [] });
});

interface BulkLeadInput {
  lead_name: string;
  phone_number: string;
  lead_type?: string;
  status?: string;
  notes?: string;
  category_name?: string;
  category_id?: string;
  assigned_to?: string; // single uuid (leads.assigned_to is a FK, not an array)
  url?: string;
}

// POST /api/openclaw/leads — bulk or single lead insert (mirror of openclaw/tasks).
router.post("/", async (req: Request, res: Response) => {
  if (!checkAuth(req)) return res.status(401).json({ error: "Unauthorized" });

  const body = req.body;

  // ---- Bulk insert: { leads: [...] } ----
  if (Array.isArray(body.leads)) {
    const leads: BulkLeadInput[] = body.leads;
    if (leads.length === 0) return res.status(400).json({ error: "leads array is empty" });

    for (let i = 0; i < leads.length; i++) {
      const l = leads[i];
      if (!l.lead_name || !l.phone_number) {
        return res.status(400).json({ error: `Lead at index ${i} is missing required fields: lead_name, phone_number` });
      }
    }

    // Resolve category names → ids once (with default fallback).
    const defaultCategoryId = await resolveCategoryId();
    const uniqueNames = [...new Set(leads.map((l) => l.category_name).filter(Boolean) as string[])];
    const nameToId = new Map<string, string>();
    if (uniqueNames.length > 0) {
      const { data: cats } = await supabaseAdmin
        .from("lead_categories")
        .select("id, name")
        .in("name", uniqueNames);
      (cats || []).forEach((c) => nameToId.set(c.name, c.id));
    }

    const now = new Date().toISOString();
    const inserts = leads.map((l) => ({
      lead_name: l.lead_name,
      phone_number: l.phone_number,
      lead_type: l.lead_type || "online",
      category_id: l.category_id || (l.category_name ? nameToId.get(l.category_name) : null) || defaultCategoryId,
      status: l.status || "new",
      notes: l.notes && l.url ? `${l.notes}\n\nSource: ${l.url}` : l.notes || (l.url ? `Source: ${l.url}` : null),
      assigned_to: l.assigned_to || null,
      created_at: now,
      updated_at: now,
    }));

    const { data, error } = await supabaseAdmin
      .from("leads")
      .insert(inserts)
      .select("id, lead_name, phone_number");

    if (error) return res.status(500).json({ error: error.message });
    return res.json({ success: true, created: data?.length ?? 0, leads: data });
  }

  // ---- Single lead insert ----
  const { lead_name, phone_number, lead_type = "online", status = "new", notes, category_name, category_id, assigned_to } = body;
  if (!lead_name || !phone_number) {
    return res.status(400).json({ error: "Missing required fields: lead_name, phone_number" });
  }
  const resolvedCategory = category_id || (await resolveCategoryId(category_name));
  const now = new Date().toISOString();

  const { data, error } = await supabaseAdmin
    .from("leads")
    .insert({
      lead_name,
      phone_number,
      lead_type,
      category_id: resolvedCategory,
      status,
      notes: notes || null,
      assigned_to: assigned_to || null,
      created_at: now,
      updated_at: now,
    })
    .select()
    .single();

  if (error) return res.status(500).json({ error: error.message });
  return res.json({ success: true, lead: data });
});

// DELETE /api/openclaw/leads — delete by id or phone_number.
router.delete("/", async (req: Request, res: Response) => {
  if (!checkAuth(req)) return res.status(401).json({ error: "Unauthorized" });

  let id = (req.query.id as string | undefined) || undefined;
  let phone = (req.query.phone_number as string | undefined) || undefined;
  if (!id && !phone) {
    const b = req.body || {};
    id = b.id ?? id;
    phone = b.phone_number ?? phone;
  }
  if (!id && !phone) {
    return res.status(400).json({ error: "Provide 'id' or 'phone_number'" });
  }

  let query = supabaseAdmin.from("leads").delete();
  query = id ? query.eq("id", id) : query.eq("phone_number", phone!);

  const { data, error } = await query.select("id");
  if (error) return res.status(500).json({ error: error.message });
  return res.json({ success: true, deleted: data?.length ?? 0, ids: data?.map((d) => d.id) ?? [] });
});

export default router;
