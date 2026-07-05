import { Router, type Request, type Response } from "express";
import multer from "multer";
import { requireAuth } from "../middleware/auth.js";

const router = Router();

// multipart/form-data parser for the document upload (Next.js used
// request.formData()). Files are held in memory so we can hand the buffer
// straight to Supabase storage.
const upload = multer({ storage: multer.memoryStorage() });

// All employee-document routes require an authenticated user.
router.use(requireAuth);

function hasPermission(user: Request["user"], key: string): boolean {
  const permissions: string[] = user?.user_metadata?.permissions || [];
  return permissions.includes(key);
}

// GET - Fetch employee documents
router.get("/", async (req: Request, res: Response) => {
  try {
    const supabase = req.supabase!;

    const employeeId = req.query.employeeId as string | undefined;

    if (!employeeId) {
      return res.status(400).json({ error: "Employee ID required" });
    }

    const { data: documents, error } = await supabase
      .from("employee_documents")
      .select(`
        *,
        employee:profiles!employee_documents_employee_id_fkey(id, full_name, email, role),
        uploader:profiles!employee_documents_uploaded_by_fkey(id, full_name)
      `)
      .eq("employee_id", employeeId)
      .order("uploaded_at", { ascending: false });

    if (error) throw error;

    return res.json({ success: true, data: documents });
  } catch (error) {
    console.error("Error fetching documents:", error);
    return res.status(500).json({ error: "Failed to fetch documents" });
  }
});

// POST - Upload document
router.post("/", upload.single("file"), async (req: Request, res: Response) => {
  try {
    const supabase = req.supabase!;
    const user = req.user!;

    const userRole = user.user_metadata?.role;

    if (!["admin", "hr"].includes(userRole) && !hasPermission(user, "team.manage")) {
      return res.status(403).json({
        error: "Only admin and HR can upload documents",
      });
    }

    const file = req.file;
    const employeeId = req.body.employeeId as string;
    const documentType = req.body.documentType as string;
    const notes = (req.body.notes as string | undefined) ?? null;

    if (!file || !employeeId || !documentType) {
      return res.status(400).json({
        error: "File, employee ID, and document type are required",
      });
    }

    // Check if document already exists
    const { data: existing } = await supabase
      .from("employee_documents")
      .select("id")
      .eq("employee_id", employeeId)
      .eq("document_type", documentType)
      .single();

    if (existing) {
      return res.status(400).json({
        error: "This document type already exists for this employee. Please delete the old one first.",
      });
    }

    // Upload file to storage
    const fileExt = file.originalname.split('.').pop();
    const fileName = `${employeeId}/${documentType}_${Date.now()}.${fileExt}`;

    const { error: uploadError } = await supabase.storage
      .from("employee-documents")
      .upload(fileName, file.buffer, { contentType: file.mimetype });

    if (uploadError) throw uploadError;

    // Get public URL
    const { data: { publicUrl } } = supabase.storage
      .from("employee-documents")
      .getPublicUrl(fileName);

    // Insert record
    const { data: document, error: dbError } = await supabase
      .from("employee_documents")
      .insert({
        employee_id: employeeId,
        document_type: documentType,
        file_name: file.originalname,
        file_url: publicUrl,
        uploaded_by: user.id,
        notes: notes || null,
      })
      .select()
      .single();

    if (dbError) throw dbError;

    return res.json({
      success: true,
      message: "Document uploaded successfully",
      data: document,
    });
  } catch (error: unknown) {
    console.error("Error uploading document:", error);
    return res.status(500).json({
      error: error instanceof Error ? error.message : "Failed to upload document",
    });
  }
});

// DELETE - Delete document
router.delete("/", async (req: Request, res: Response) => {
  try {
    const supabase = req.supabase!;
    const user = req.user!;

    const userRole = user.user_metadata?.role;

    if (userRole !== "admin" && !hasPermission(user, "team.manage")) {
      return res.status(403).json({
        error: "Only admin can delete documents",
      });
    }

    const documentId = req.query.documentId as string | undefined;

    if (!documentId) {
      return res.status(400).json({ error: "Document ID required" });
    }

    // Get document to find file path
    const { data: document } = await supabase
      .from("employee_documents")
      .select("file_url")
      .eq("id", documentId)
      .single();

    if (document) {
      // Extract file path from URL
      const urlParts = document.file_url.split('/');
      const fileName = urlParts[urlParts.length - 1];
      const employeeId = urlParts[urlParts.length - 2];
      const filePath = `${employeeId}/${fileName}`;

      // Delete from storage
      await supabase.storage
        .from("employee-documents")
        .remove([filePath]);
    }

    // Delete from database
    const { error: deleteError } = await supabase
      .from("employee_documents")
      .delete()
      .eq("id", documentId);

    if (deleteError) throw deleteError;

    return res.json({
      success: true,
      message: "Document deleted successfully",
    });
  } catch (error: unknown) {
    console.error("Error deleting document:", error);
    return res.status(500).json({
      error: error instanceof Error ? error.message : "Failed to delete document",
    });
  }
});

export default router;
