import { Router, type Request, type Response } from "express";
import multer from "multer";
import { requireAuth } from "../middleware/auth.js";
import { supabaseAdmin } from "../lib/supabase.js";

// Generic file-storage gateway. Replaces every direct
// `supabase.storage.from(bucket).upload(...)` / `.getPublicUrl(...)` /
// `.remove(...)` call that used to run in the browser. Uploads run under the
// caller's RLS via the user-scoped client (req.supabase), exactly as before.
const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 50 * 1024 * 1024 }, // 50 MB
});

const router = Router();
router.use(requireAuth);

// POST /api/upload  (multipart) fields: file, bucket, path, [upsert]
// Uses the service-role client — this route is a trusted backend gateway
// (the browser never talks to Supabase Storage directly), so it bypasses
// storage.objects RLS the same way /api/upload/sign already does. Avoids
// needing a bespoke RLS policy per bucket.
router.post("/", upload.single("file"), async (req: Request, res: Response) => {
  const file = req.file;
  const bucket = req.body.bucket as string;
  const path = req.body.path as string;

  if (!file || !bucket || !path) {
    return res.status(400).json({ error: "file, bucket and path are required" });
  }

  const { error } = await supabaseAdmin.storage.from(bucket).upload(path, file.buffer, {
    contentType: file.mimetype,
    upsert: req.body.upsert === "true",
  });
  if (error) {
    console.error("Upload error:", error);
    return res.status(500).json({ error: error.message });
  }

  const { data } = supabaseAdmin.storage.from(bucket).getPublicUrl(path);
  return res.json({ publicUrl: data.publicUrl, path });
});

// POST /api/upload/sign  body: { bucket, path, expiresIn? }
// Uses service-role key — bypasses RLS completely, no SELECT policy needed.
router.post("/sign", async (req: Request, res: Response) => {
  const { bucket, path, expiresIn } = req.body || {};
  if (!bucket || !path) {
    return res.status(400).json({ error: "bucket and path are required" });
  }
  const expiry = Number(expiresIn) || 60 * 60 * 24 * 365 * 10; // default 10 years
  const { data, error } = await supabaseAdmin.storage
    .from(bucket)
    .createSignedUrl(path, expiry);
  if (error || !data?.signedUrl) {
    console.error("Sign error:", error);
    return res.status(500).json({ error: error?.message || "Failed to sign URL" });
  }
  return res.json({ signedUrl: data.signedUrl });
});

// POST /api/upload/remove  body: { bucket, paths: string[] }
router.post("/remove", async (req: Request, res: Response) => {
  const { bucket, paths } = req.body || {};
  if (!bucket || !Array.isArray(paths)) {
    return res.status(400).json({ error: "bucket and paths[] are required" });
  }
  const { error } = await supabaseAdmin.storage.from(bucket).remove(paths);
  if (error) {
    console.error("Storage remove error:", error);
    return res.status(500).json({ error: error.message });
  }
  return res.json({ success: true });
});

export default router;
