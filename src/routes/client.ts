import { Router, type Request, type Response } from "express";
import { requireAuth } from "../middleware/auth.js";

const router = Router();

// All client routes require an authenticated user.
router.use(requireAuth);

// GET /api/client  — stats + paginated clients list (role-scoped)
router.get("/", async (req: Request, res: Response) => {
  const supabase = req.supabase!;

  const userId = req.query.userId as string | undefined;
  const role = req.query.role as string | undefined;
  const page = parseInt((req.query.page as string) || "1", 10);
  const pageSize = parseInt((req.query.pageSize as string) || "20", 10);
  const search = req.query.search as string | undefined;

  console.log("📊 Stats API - userId:", userId, "role:", role);

  if (!userId || !role) {
    return res.status(400).json({ error: "Missing userId or role" });
  }

  try {
    // 1. Define Promises for Parallel Execution

    // A. Profile Promise
    const profilePromise = supabase
      .from("profiles")
      .select("*")
      .eq("id", userId)
      .single();

    // Helper for restriction
    const restrictedRoles = ["sales", "sales_specialist"];
    const shouldRestrict = restrictedRoles.includes(role);

    // B. Clients List & Total Count Promise
    let clientsQuery = supabase
      .from("clients")
      .select("id, name, price, status", { count: "exact" }); // Fixed: added status

    if (shouldRestrict) {
      clientsQuery = clientsQuery.contains("assigned_to", [userId]);
    }

    if (search && search.trim() !== "") {
      clientsQuery = clientsQuery.ilike("name", `%${search.trim()}%`);
    }

    // Apply pagination and ordering
    const clientsPromise = clientsQuery
      .order("created_at", { ascending: false })
      .range((page - 1) * pageSize, page * pageSize - 1);

    // C. Active Clients Count Promise
    let activeClientsQuery = supabase
      .from("clients")
      .select("*", { count: "exact", head: true })
      .eq("status", "active");

    if (shouldRestrict) {
      activeClientsQuery = activeClientsQuery.contains("assigned_to", [userId]);
    }
    const activeClientsPromise = activeClientsQuery;

    // D. Total Documents Count Promise
    // Note: Documents are not currently filtered by assignment due to complexity, can be added if requested.
    const docsPromise = supabase
      .from("client_documents")
      .select("*", { count: "exact", head: true });

    // E. Revenue Promise
    let revenueQuery = supabase.from("clients").select("price").not("price", "is", null);
    if (shouldRestrict) {
      revenueQuery = revenueQuery.contains("assigned_to", [userId]);
    }
    const revenuePromise = revenueQuery;

    // 2. Execute All in Parallel
    const [
      { data: profile, error: profileError },
      { data: clientsData, count: totalClientsCount, error: clientsError },
      { count: activeClientsCount, error: activeError },
      { count: totalDocumentsCount, error: docsError },
      { data: revenueData, error: revenueError },
    ] = await Promise.all([
      profilePromise,
      clientsPromise,
      activeClientsPromise,
      docsPromise,
      revenuePromise,
    ]);

    // 3. Error Handling
    if (profileError) {
      console.error("❌ Profile error:", profileError);
      return res.status(500).json({ error: "Error fetching user profile" });
    }
    if (clientsError) {
      console.error("❌ Clients list error:", clientsError);
      return res.status(500).json({ error: "Error fetching clients" });
    }

    // Log minor errors but don't fail request
    if (activeError) console.error("❌ Active clients error:", activeError);
    if (docsError) console.error("❌ Documents error:", docsError);
    if (revenueError) console.error("❌ Revenue error:", revenueError);

    // 4. Calculate Derived Stats
    const totalClients = totalClientsCount || 0;
    const clients = clientsData || [];

    const totalRevenue =
      revenueData?.reduce(
        (sum: number, client: { price: number | null }) => sum + (client.price || 0),
        0
      ) || 0;

    console.log("✅ Stats calculated:", {
      totalClients,
      activeClients: activeClientsCount || 0,
      totalDocuments: totalDocumentsCount || 0,
      totalRevenue,
    });

    // 5. Return Response
    return res.status(200).json({
      profile,
      stats: {
        totalClients,
        activeClients: activeClientsCount || 0,
        totalDocuments: totalDocumentsCount || 0,
        totalRevenue,
      },
      success: true,
      clients,
    });
  } catch (error) {
    console.error("❌ Error fetching data:", error);
    return res.status(500).json({ error: "Internal Server Error" });
  }
});

// DELETE /api/client  — delete a client (admin/owner only)
router.delete("/", async (req: Request, res: Response) => {
  const supabase = req.supabase!;

  const id = req.query.id as string | undefined;

  if (!id) {
    return res.status(400).json({ error: "Missing client ID" });
  }

  try {
    // Check user role - only admin can delete
    const user = req.user!;

    if (!user) {
      return res.status(401).json({ error: "Unauthorized" });
    }

    const { data: profile } = await supabase
      .from("profiles")
      .select("role, permissions")
      .eq("id", user.id)
      .single();

    if (
      profile?.role !== "admin" &&
      profile?.role !== "owner" &&
      !(profile?.permissions || []).includes("clients.manage")
    ) {
      return res.status(403).json({ error: "Forbidden: Only admins can delete clients" });
    }

    const { error } = await supabase.from("clients").delete().eq("id", id);

    if (error) {
      console.error("❌ Error deleting client:", error);
      return res.status(500).json({ error: error.message });
    }

    return res.status(200).json({ success: true, message: "Client deleted successfully" });
  } catch (error) {
    console.error("❌ Error deleting client:", error);
    return res.status(500).json({ error: "Internal Server Error" });
  }
});

export default router;
