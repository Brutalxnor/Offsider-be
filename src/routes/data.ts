import { Router, type Request, type Response } from "express";
import { requireAuth } from "../middleware/auth.js";

// Backend home for the handful of direct `supabase.from(...)` data operations
// that used to run in the browser. Each runs under the caller's RLS via the
// user-scoped client (req.supabase), preserving the original behavior.
const router = Router();
router.use(requireAuth);

// --- inserts (forward the row the client used to insert directly) ---

// POST /api/data/client-phase-history
router.post("/client-phase-history", async (req: Request, res: Response) => {
  const { error, data } = await req.supabase!.from("client_phase_history").insert(req.body).select();
  if (error) return res.status(500).json({ error: error.message });
  return res.json({ success: true, data });
});

// POST /api/data/client-documents
router.post("/client-documents", async (req: Request, res: Response) => {
  const { error, data } = await req.supabase!.from("client_documents").insert(req.body).select();
  if (error) return res.status(500).json({ error: error.message });
  return res.json({ success: true, data });
});

// POST /api/data/documents-history
router.post("/documents-history", async (req: Request, res: Response) => {
  const { error, data } = await req.supabase!.from("documents_history").insert(req.body).select();
  if (error) return res.status(500).json({ error: error.message });
  return res.json({ success: true, data });
});

// POST /api/data/messages
router.post("/messages", async (req: Request, res: Response) => {
  const { error, data } = await req.supabase!.from("messages").insert(req.body).select().single();
  if (error) return res.status(500).json({ error: error.message });
  return res.json({ success: true, data });
});

// --- reads ---

// GET /api/data/profiles?role=sales&id=...&select=...
router.get("/profiles", async (req: Request, res: Response) => {
  const select = (req.query.select as string) || "*";
  let query = req.supabase!.from("profiles").select(select);
  if (req.query.role) query = query.eq("role", req.query.role as string);
  if (req.query.id) {
    const { data, error } = await query.eq("id", req.query.id as string).single();
    if (error) return res.status(500).json({ error: error.message });
    return res.json({ data });
  }
  const { data, error } = await query;
  if (error) return res.status(500).json({ error: error.message });
  return res.json({ data });
});

// GET /api/data/conversations  — the caller's conversations (chat list).
// Mirrors the web ChatWebSocketClient.fetchConversations() RPC.
router.get("/conversations", async (req: Request, res: Response) => {
  const { data, error } = await req.supabase!.rpc("get_conversations_for_user", {
    p_user_id: req.user!.id,
  });
  if (error) return res.status(500).json({ error: error.message });
  return res.json({ data });
});

// GET /api/data/messages?conversation_id=...  — messages for a conversation.
// Mirrors ChatWebSocketClient.fetchMessages().
router.get("/messages", async (req: Request, res: Response) => {
  const conversationId = req.query.conversation_id as string | undefined;
  if (!conversationId) return res.status(400).json({ error: "conversation_id is required" });
  const { data, error } = await req.supabase!
    .from("messages")
    .select(
      `id, conversation_id, sender_id, content, created_at, is_system_message, sender:sender_id(full_name, avatar_url)`
    )
    .eq("conversation_id", conversationId)
    .order("created_at", { ascending: true });
  if (error) return res.status(500).json({ error: error.message });
  return res.json({ data });
});

// --- updates / deletes ---

// PATCH /api/data/clients/:id  body: fields to update
router.patch("/clients/:id", async (req: Request, res: Response) => {
  const { error, data } = await req.supabase!
    .from("clients")
    .update(req.body)
    .eq("id", req.params.id)
    .select();
  if (error) return res.status(500).json({ error: error.message });
  return res.json({ success: true, data });
});

// DELETE /api/data/conversations/:id
router.delete("/conversations/:id", async (req: Request, res: Response) => {
  const { error } = await req.supabase!.from("conversations").delete().eq("id", req.params.id);
  if (error) return res.status(500).json({ error: error.message });
  return res.json({ success: true });
});

export default router;
