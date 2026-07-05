import { Router, type Request, type Response } from "express";
import { requireAuth } from "../middleware/auth.js";
import { createNotifications, notifyAdmins } from "../lib/notificationService.js";
import { Lead } from "../types/leads.js";

const slugify = (value: string) =>
  value
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");

const ALLOWED_LEADS_ROLES = ["admin", "sales", "sales_specialist", "media_buyer", "strategist"];

const router = Router();

// All lead routes require an authenticated user.
router.use(requireAuth);

function hasPermission(user: Request["user"], key: string): boolean {
  const permissions: string[] = user?.user_metadata?.permissions || [];
  return permissions.includes(key);
}

// GET /api/leads  — list leads (role-scoped, filtered, paginated)
router.get("/", async (req: Request, res: Response) => {
  const supabase = req.supabase!;
  const user = req.user!;
  const roles = req.roles!;

  const isAdmin = roles.includes("admin") || hasPermission(user, "leads.manage");
  const isSales = roles.some((r) => ["sales", "sales_specialist"].includes(r));
  const isMediaBuyer = roles.includes("media_buyer");
  const isStrategist = roles.includes("strategist");
  const canViewLeads = hasPermission(user, "leads.view") || hasPermission(user, "leads.manage");

  if (!isAdmin && !isSales && !isMediaBuyer && !isStrategist && !canViewLeads) {
    return res.status(403).json({ error: "Forbidden" });
  }

  const q = req.query;
  const status = q.status as string | undefined;
  const leadType = q.type as string | undefined;
  const assignedTo = q.assigned_to as string | undefined;
  const categoryId = q.category_id as string | undefined;
  const dateRange = q.date_range as string | undefined;
  const page = parseInt((q.page as string) || "1");
  const limit = parseInt((q.limit as string) || "50");
  const offset = (page - 1) * limit;

  const getDateRange = (range: string): { start: Date; end: Date } | null => {
    const now = new Date();
    const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
    switch (range) {
      case "today":
        return { start: today, end: new Date(today.getTime() + 24 * 60 * 60 * 1000) };
      case "yesterday": {
        const yesterday = new Date(today.getTime() - 24 * 60 * 60 * 1000);
        return { start: yesterday, end: today };
      }
      case "this_week": {
        const dayOfWeek = today.getDay();
        const startOfWeek = new Date(today.getTime() - dayOfWeek * 24 * 60 * 60 * 1000);
        return { start: startOfWeek, end: new Date(now.getTime() + 24 * 60 * 60 * 1000) };
      }
      case "last_week": {
        const dayOfWeek = today.getDay();
        const startOfThisWeek = new Date(today.getTime() - dayOfWeek * 24 * 60 * 60 * 1000);
        const startOfLastWeek = new Date(startOfThisWeek.getTime() - 7 * 24 * 60 * 60 * 1000);
        return { start: startOfLastWeek, end: startOfThisWeek };
      }
      case "this_month": {
        const startOfMonth = new Date(now.getFullYear(), now.getMonth(), 1);
        return { start: startOfMonth, end: new Date(now.getTime() + 24 * 60 * 60 * 1000) };
      }
      case "last_30_days": {
        const thirtyDaysAgo = new Date(now.getTime() - 30 * 24 * 60 * 60 * 1000);
        return { start: thirtyDaysAgo, end: new Date(now.getTime() + 24 * 60 * 60 * 1000) };
      }
      default:
        return null;
    }
  };

  try {
    let query = supabase
      .from("leads")
      .select(
        `
        *,
        category:lead_categories(id, name, slug, sort_order, is_default),
        assigned_user:profiles!leads_assigned_to_fkey(id, full_name, email, avatar_url),
        appointments:lead_appointments(id, appointment_date, status, title)
      `,
        { count: "exact" }
      )
      .order("created_at", { ascending: false })
      .range(offset, offset + limit - 1);

    if (!isAdmin && !isMediaBuyer && !isStrategist) {
      query = query.eq("assigned_to", user.id);
    } else if (assignedTo) {
      query = query.eq("assigned_to", assignedTo);
    }

    if (dateRange) {
      const range = getDateRange(dateRange);
      if (range) {
        query = query
          .gte("created_at", range.start.toISOString())
          .lt("created_at", range.end.toISOString());
      }
    }

    if (status) query = query.eq("status", status);
    if (leadType) query = query.eq("lead_type", leadType);
    if (categoryId) query = query.eq("category_id", categoryId);

    const search = q.search as string | undefined;
    if (search) {
      query = query.or(`lead_name.ilike.%${search}%,phone_number.ilike.%${search}%`);
    }

    const { data: leads, error, count } = await query;

    if (error) {
      console.error("Error fetching leads:", error);
      return res.status(500).json({ error: error.message });
    }

    return res.json({
      leads,
      pagination: {
        page,
        limit,
        total: count || 0,
        totalPages: Math.ceil((count || 0) / limit),
      },
    });
  } catch (error) {
    console.error("GET /api/leads error:", error);
    return res.status(500).json({ error: "Internal server error" });
  }
});

// POST /api/leads  — create a lead
router.post("/", async (req: Request, res: Response) => {
  const supabase = req.supabase!;
  const user = req.user!;
  const roles = req.roles!;

  const isAdmin = roles.includes("admin") || hasPermission(user, "leads.manage");
  const isSales = roles.some((r) => ["sales", "sales_specialist"].includes(r));

  if (!isAdmin && !isSales) {
    return res.status(403).json({ error: "Forbidden" });
  }

  try {
    const { lead_name, phone_number, lead_type, category_id, status = "new", notes, assigned_to } =
      req.body || {};

    if (!lead_name || !phone_number || !lead_type) {
      return res
        .status(400)
        .json({ error: "Missing required fields: lead_name, phone_number, lead_type" });
    }

    const assignee = isAdmin && assigned_to ? assigned_to : user.id;

    let resolvedCategoryId = category_id as string | undefined;
    if (!resolvedCategoryId) {
      const { data: defaultCategory, error: categoryError } = await supabase
        .from("lead_categories")
        .select("id")
        .eq("is_default", true)
        .maybeSingle();

      if (categoryError || !defaultCategory) {
        return res
          .status(400)
          .json({ error: "Default lead category is missing. Please create one first." });
      }
      resolvedCategoryId = defaultCategory.id;
    }

    const { data: lead, error } = await supabase
      .from("leads")
      .insert([
        {
          lead_name,
          phone_number,
          lead_type,
          category_id: resolvedCategoryId,
          status,
          notes,
          assigned_to: assignee,
          created_at: new Date().toISOString(),
          updated_at: new Date().toISOString(),
        },
      ])
      .select()
      .single();

    if (error) {
      console.error("Error creating lead:", error);
      return res.status(500).json({ error: error.message });
    }

    await notifyAdmins({
      type: "lead_created",
      title: "New Lead Created",
      message: `${user.user_metadata.full_name || "A user"} created a new lead: ${lead_name}`,
      link: `/dashboard/leads`,
      actorId: user.id,
    });

    if (assignee && assignee !== user.id) {
      await createNotifications({
        userIds: [assignee],
        type: "lead_assigned",
        title: "New Lead Assigned",
        message: `You have been assigned a new lead: ${lead_name}`,
        link: `/dashboard/leads`,
        actorId: user.id,
      });
    }

    return res.status(201).json({ success: true, lead });
  } catch (error) {
    console.error("POST /api/leads error:", error);
    return res.status(500).json({ error: "Internal server error" });
  }
});

// ---------------------------------------------------------------------------
// STATIC / specific paths first (must be registered before "/:id")
// ---------------------------------------------------------------------------

// GET /api/leads/categories  — list lead categories
router.get("/categories", async (req: Request, res: Response) => {
  const supabase = req.supabase!;
  const user = req.user!;
  const roles = req.roles!;

  const canAccessLeads =
    roles.some((role: string) => ALLOWED_LEADS_ROLES.includes(role)) ||
    hasPermission(user, "leads.view") ||
    hasPermission(user, "leads.manage");

  if (!canAccessLeads) {
    return res.status(403).json({ error: "Forbidden" });
  }

  const { data, error } = await supabase
    .from("lead_categories")
    .select("id,name,slug,sort_order,is_default,created_at,updated_at")
    .order("sort_order", { ascending: true })
    .order("created_at", { ascending: true });

  if (error) {
    return res.status(500).json({ error: error.message });
  }

  return res.json({ categories: data ?? [] });
});

// POST /api/leads/categories  — create a lead category (admin or leads.manage)
router.post("/categories", async (req: Request, res: Response) => {
  const supabase = req.supabase!;
  const user = req.user!;
  const roles = req.roles!;

  const isAdmin = roles.includes("admin") || hasPermission(user, "leads.manage");

  if (!isAdmin) {
    return res.status(403).json({ error: "Only admins can create categories" });
  }

  const body = req.body || {};
  const name = String(body?.name || "").trim();
  if (!name) {
    return res.status(400).json({ error: "Category name is required" });
  }

  const baseSlug = slugify(name);
  if (!baseSlug) {
    return res.status(400).json({ error: "Category name is invalid" });
  }

  const { data: latestCategory } = await supabase
    .from("lead_categories")
    .select("sort_order")
    .order("sort_order", { ascending: false })
    .limit(1)
    .maybeSingle();

  let slug = baseSlug;
  let suffix = 1;
  while (true) {
    const { data: exists } = await supabase
      .from("lead_categories")
      .select("id")
      .eq("slug", slug)
      .maybeSingle();
    if (!exists) break;
    suffix += 1;
    slug = `${baseSlug}-${suffix}`;
  }

  const { data, error } = await supabase
    .from("lead_categories")
    .insert({
      name,
      slug,
      sort_order: (latestCategory?.sort_order ?? 0) + 1,
      created_by: user.id,
      updated_by: user.id,
    })
    .select("id,name,slug,sort_order,is_default,created_at,updated_at")
    .single();

  if (error) {
    return res.status(500).json({ error: error.message });
  }

  return res.status(201).json({ category: data });
});

// PATCH /api/leads/categories/:id  — update a category (admin or leads.manage)
router.patch("/categories/:id", async (req: Request, res: Response) => {
  const supabase = req.supabase!;
  const user = req.user!;
  const roles = req.roles!;

  if (!roles.includes("admin") && !hasPermission(user, "leads.manage")) {
    return res.status(403).json({ error: "Only admins can manage categories" });
  }

  const { id } = req.params;
  const body = req.body || {};
  const updates: Record<string, unknown> = {
    updated_by: user.id,
    updated_at: new Date().toISOString(),
  };

  if (body.name !== undefined) {
    const name = String(body.name).trim();
    if (!name) {
      return res.status(400).json({ error: "Category name is required" });
    }
    updates.name = name;
    updates.slug = slugify(name);
  }

  if (body.sort_order !== undefined) {
    updates.sort_order = Number(body.sort_order) || 0;
  }

  const { data, error: updateError } = await supabase
    .from("lead_categories")
    .update(updates)
    .eq("id", id)
    .select("id,name,slug,sort_order,is_default,created_at,updated_at")
    .single();

  if (updateError) {
    return res.status(500).json({ error: updateError.message });
  }

  return res.json({ category: data });
});

// DELETE /api/leads/categories/:id  — delete a category (admin or leads.manage)
router.delete("/categories/:id", async (req: Request, res: Response) => {
  const supabase = req.supabase!;
  const user = req.user!;
  const roles = req.roles!;

  if (!roles.includes("admin") && !hasPermission(user, "leads.manage")) {
    return res.status(403).json({ error: "Only admins can manage categories" });
  }

  const { id } = req.params;
  const { data: category, error: categoryError } = await supabase
    .from("lead_categories")
    .select("id,is_default")
    .eq("id", id)
    .single();

  if (categoryError || !category) {
    return res.status(404).json({ error: "Category not found" });
  }

  if (category.is_default) {
    return res.status(400).json({ error: "Default category cannot be deleted" });
  }

  const { count, error: countError } = await supabase
    .from("leads")
    .select("id", { count: "exact", head: true })
    .eq("category_id", id);

  if (countError) {
    return res.status(500).json({ error: countError.message });
  }

  if ((count ?? 0) > 0) {
    return res.status(400).json({ error: "Cannot delete category with leads assigned to it" });
  }

  const { error: deleteError } = await supabase.from("lead_categories").delete().eq("id", id);
  if (deleteError) {
    return res.status(500).json({ error: deleteError.message });
  }

  return res.json({ success: true });
});

// PATCH /api/leads/appointments/:appointmentId  — update appointment status/details
router.patch("/appointments/:appointmentId", async (req: Request, res: Response) => {
  const supabase = req.supabase!;
  const { appointmentId } = req.params;

  try {
    const body = req.body || {};
    // Allow updating status, outcome, notes, title, appointment_date
    const { status, outcome, notes, title, appointment_date } = body;

    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const updateData: any = { updated_at: new Date().toISOString() };
    if (status) updateData.status = status;
    if (outcome !== undefined) updateData.outcome = outcome;
    if (notes !== undefined) updateData.notes = notes;
    if (title) updateData.title = title;
    if (appointment_date) updateData.appointment_date = appointment_date;

    const { data: appointment, error } = await supabase
      .from("lead_appointments")
      .update(updateData)
      .eq("id", appointmentId)
      .select()
      .single();

    if (error) {
      console.error("Error updating appointment:", error);
      return res.status(500).json({ error: error.message });
    }

    return res.json({ success: true, appointment });
  } catch (error) {
    console.error("PATCH appointment error:", error);
    return res.status(500).json({ error: "Internal server error" });
  }
});

// DELETE /api/leads/appointments/:appointmentId  — delete appointment
router.delete("/appointments/:appointmentId", async (req: Request, res: Response) => {
  const supabase = req.supabase!;
  const { appointmentId } = req.params;

  try {
    const { error } = await supabase
      .from("lead_appointments")
      .delete()
      .eq("id", appointmentId);

    if (error) {
      console.error("Error deleting appointment:", error);
      return res.status(500).json({ error: error.message });
    }

    return res.json({ success: true });
  } catch (error) {
    console.error("DELETE appointment error:", error);
    return res.status(500).json({ error: "Internal server error" });
  }
});

// ---------------------------------------------------------------------------
// Dynamic "/:id" sub-routes (registered AFTER static paths above)
// ---------------------------------------------------------------------------

// GET /api/leads/:id/appointments  — get all appointments for a lead
router.get("/:id/appointments", async (req: Request, res: Response) => {
  const { id } = req.params;
  const supabase = req.supabase!;

  try {
    const { data: appointments, error } = await supabase
      .from("lead_appointments")
      .select("*")
      .eq("lead_id", id)
      .order("appointment_date", { ascending: true });

    if (error) {
      console.error("Error fetching appointments:", error);
      return res.status(500).json({ error: error.message });
    }

    return res.json({ appointments });
  } catch (error) {
    console.error("GET appointments error:", error);
    return res.status(500).json({ error: "Internal server error" });
  }
});

// POST /api/leads/:id/appointments  — create a new appointment
router.post("/:id/appointments", async (req: Request, res: Response) => {
  const { id } = req.params;
  const supabase = req.supabase!;
  const user = req.user!;

  try {
    const body = req.body || {};
    const { title, appointment_date, notes } = body;

    if (!title || !appointment_date) {
      return res.status(400).json({ error: "Missing required fields: title, appointment_date" });
    }

    const { data: appointment, error } = await supabase
      .from("lead_appointments")
      .insert([
        {
          lead_id: id,
          title,
          appointment_date,
          notes,
          created_by: user.id,
          status: "scheduled",
        },
      ])
      .select()
      .single();

    if (error) {
      console.error("Error creating appointment:", error);
      return res.status(500).json({ error: error.message });
    }

    return res.status(201).json({ success: true, appointment });
  } catch (error) {
    console.error("POST appointment error:", error);
    return res.status(500).json({ error: "Internal server error" });
  }
});

// POST /api/leads/:id/convert  — convert a lead into a client
router.post("/:id/convert", async (req: Request, res: Response) => {
  try {
    const supabase = req.supabase!;
    const user = req.user!;

    const { id: leadId } = req.params;
    const body = req.body || {};
    const { client_name, phase, assigned_to, notes, phone_number, lead_type } = body;

    if (!client_name || !phase || !assigned_to) {
      return res.status(400).json({ error: "Client name, phase, and assigned_to are required" });
    }

    // Validate phase is one of the allowed initial phases
    const allowedPhases = ["new_client", "requirements_request"];
    if (!allowedPhases.includes(phase)) {
      return res
        .status(400)
        .json({ error: "Invalid phase. Must be 'new_client' or 'requirements_request'" });
    }

    // 1. Get the lead to verify it exists
    const { data: lead, error: leadError } = await supabase
      .from("leads")
      .select("*")
      .eq("id", leadId)
      .single();

    if (leadError || !lead) {
      return res.status(404).json({ error: "Lead not found" });
    }

    // 2. Check if lead is already won
    if (lead.status === "won") {
      return res.status(400).json({ error: "This lead has already been converted" });
    }

    // 3. Create the client
    const { data: newClient, error: clientError } = await supabase
      .from("clients")
      .insert({
        name: client_name,
        phase: phase,
        // status defaults to 'pending' in DB
        assigned_to: [assigned_to], // Array for multi-assign support
        created_by: user.id,
        type: "other", // Default type, can be changed later in pipeline
        goal: notes || `Converted from lead (${lead_type || "unknown"})`,
        project_description: `Lead Phone: ${phone_number || "N/A"}${notes ? `\n\nNotes: ${notes}` : ""}`,
      })
      .select()
      .single();

    if (clientError) {
      console.error("Error creating client:", clientError);
      return res.status(500).json({ error: `Failed to create client: ${clientError.message}` });
    }

    // 4. Update lead status to "won"
    const { error: updateError } = await supabase
      .from("leads")
      .update({
        status: "won",
        updated_at: new Date().toISOString(),
      })
      .eq("id", leadId);

    if (updateError) {
      console.error("Error updating lead status:", updateError);
      // Client was created, but lead update failed - log but don't fail
    }

    // 5. Add phase history for the new client
    await supabase.from("client_phase_history").insert({
      client_id: newClient.id,
      from_phase: null,
      to_phase: phase,
      changed_by: user.id,
      notes: `Converted from lead: ${lead.lead_name}`,
      action_type: "lead_conversion",
    });

    console.log(`✅ Lead ${leadId} converted to client ${newClient.id}`);

    return res.json({
      success: true,
      message: "Lead converted to client successfully",
      client: newClient,
    });
  } catch (error) {
    console.error("Error converting lead:", error);
    return res.status(500).json({ error: "Failed to convert lead" });
  }
});

// PUT /api/leads/:id  — update a lead
router.put("/:id", async (req: Request, res: Response) => {
  const supabase = req.supabase!;
  const user = req.user!;
  const roles = req.roles!;

  const isAdmin = roles.includes("admin") || hasPermission(user, "leads.manage");
  const isSales = roles.some((r: string) => ["sales", "sales_specialist"].includes(r));

  if (!isAdmin && !isSales) {
    return res.status(403).json({ error: "Forbidden" });
  }

  try {
    const { id: leadId } = req.params;

    // Get the existing lead
    const { data: existingLead, error: fetchError } = await supabase
      .from("leads")
      .select("*")
      .eq("id", leadId)
      .single();

    if (fetchError || !existingLead) {
      return res.status(404).json({ error: "Lead not found" });
    }

    // Check ownership for non-admin users
    if (!isAdmin && existingLead.assigned_to !== user.id) {
      return res.status(403).json({ error: "You can only edit your own leads" });
    }

    const body = req.body || {};
    const {
      lead_name,
      phone_number,
      lead_type,
      category_id,
      status,
      notes,
      assigned_to,
      last_contacted_at,
    } = body;

    // For non-admin, prevent changing assigned_to
    const updateData: Partial<Lead> = {
      updated_at: new Date().toISOString(),
    };

    if (lead_name !== undefined) updateData.lead_name = lead_name;
    if (phone_number !== undefined) updateData.phone_number = phone_number;
    if (lead_type !== undefined) updateData.lead_type = lead_type;
    if (category_id !== undefined) updateData.category_id = category_id;
    if (status !== undefined) updateData.status = status;
    if (notes !== undefined) updateData.notes = notes;
    if (last_contacted_at !== undefined) updateData.last_contacted_at = last_contacted_at;

    // Only allow admin to change assignment
    if (isAdmin && assigned_to !== undefined) {
      updateData.assigned_to = assigned_to;
    }

    const { data: lead, error } = await supabase
      .from("leads")
      .update(updateData)
      .eq("id", leadId)
      .select(`
        *,
        category:lead_categories(id, name, slug, sort_order, is_default),
        assigned_user:profiles!leads_assigned_to_fkey(id, full_name, email, avatar_url)
      `)
      .single();

    if (error) {
      console.error("Error updating lead:", error);
      return res.status(500).json({ error: error.message });
    }

    return res.json({ success: true, lead });
  } catch (error) {
    console.error("PUT /api/leads/[id] error:", error);
    return res.status(500).json({ error: "Internal server error" });
  }
});

// DELETE /api/leads/:id  — delete a lead (admin only)
router.delete("/:id", async (req: Request, res: Response) => {
  const supabase = req.supabase!;
  const user = req.user!;

  // Get user profile
  const { data: profile } = await supabase
    .from("profiles")
    .select("role, permissions")
    .eq("id", user.id)
    .single();

  if (!profile) {
    return res.status(404).json({ error: "Profile not found" });
  }

  const isAdmin = profile.role === "admin" || (profile.permissions || []).includes("leads.manage");

  // Only admin can delete leads (you can change this to allow sales to delete their own)
  if (!isAdmin) {
    return res.status(403).json({ error: "Only admins can delete leads" });
  }

  try {
    const { id: leadId } = req.params;

    const { error } = await supabase.from("leads").delete().eq("id", leadId);

    if (error) {
      console.error("Error deleting lead:", error);
      return res.status(500).json({ error: error.message });
    }

    return res.json({ success: true, message: "Lead deleted" });
  } catch (error) {
    console.error("DELETE /api/leads/[id] error:", error);
    return res.status(500).json({ error: "Internal server error" });
  }
});

export default router;
