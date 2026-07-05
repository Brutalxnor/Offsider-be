import { Router, type Request, type Response } from "express";
import type { SupabaseClient } from "@supabase/supabase-js";
import { requireAuth } from "../middleware/auth.js";
import { jsPDF } from "jspdf";
import fs from "fs";
import path from "path";

const router = Router();

// All contract routes require an authenticated user.
router.use(requireAuth);

function hasPermission(user: Request["user"], key: string): boolean {
  const permissions: string[] = user?.user_metadata?.permissions || [];
  return permissions.includes(key);
}

async function generateContractPDFToSupabase(
  supabase: SupabaseClient,
  employee: {
    id: string;
    full_name: string;
    position?: string | null;
    department?: string | null;
    email: string;
  },
  contractData: {
    contract_type: "employment_contract" | "offer_letter";
    start_date: string;
    end_date?: string | null;
    salary: number;
    terms: string;
  }
): Promise<string> {
  try {
    const salary = Math.round(contractData.salary * 100) / 100;
    const contractType =
      contractData.contract_type === "employment_contract"
        ? "EMPLOYMENT CONTRACT"
        : "OFFER LETTER";

    const startDate = new Date(contractData.start_date).toLocaleDateString("en-EG");
    const endDate = contractData.end_date
      ? new Date(contractData.end_date).toLocaleDateString("en-EG")
      : "Indefinite";

    const pdfFilename = `contract_${employee.id}_${contractData.contract_type}_${Date.now()}.pdf`;

    const doc = new jsPDF({
      orientation: "portrait",
      unit: "mm",
      format: "a4",
    });

    let y = 30;

    // HEADER
    doc.setFontSize(18);
    doc.setFont("helvetica", "bold");
    doc.text(contractType, 105, y, { align: "center" });
    y += 15;

    // Employee Information
    doc.setFontSize(12);
    doc.setFont("helvetica", "bold");
    doc.text("EMPLOYEE INFORMATION", 20, y);
    y += 10;

    doc.setFont("helvetica", "normal");
    doc.setFontSize(11);
    doc.text(`Full Name: ${employee.full_name}`, 20, y);
    y += 7;
    doc.text(`Position: ${employee.position || "N/A"}`, 20, y);
    y += 7;
    doc.text(`Department: ${employee.department || "N/A"}`, 20, y);
    y += 7;
    doc.text(`Email: ${employee.email}`, 20, y);
    y += 12;

    // Contract Details
    doc.setFont("helvetica", "bold");
    doc.setFontSize(12);
    doc.text("CONTRACT DETAILS", 20, y);
    y += 10;

    doc.setFont("helvetica", "normal");
    doc.setFontSize(11);
    doc.text(`Start Date: ${startDate}`, 20, y);
    y += 7;
    doc.text(`End Date: ${endDate}`, 20, y);
    y += 7;
    doc.text(`Salary: ${salary.toFixed(2)} EGP/month`, 20, y);
    y += 12;

    // Terms & Conditions
    doc.setFont("helvetica", "bold");
    doc.setFontSize(12);
    doc.text("TERMS & CONDITIONS", 20, y);
    y += 10;

    doc.setFont("helvetica", "normal");
    doc.setFontSize(10);
    const termsLines = doc.splitTextToSize(contractData.terms, 170);
    termsLines.forEach((line: string) => {
      if (y > 260) {
        doc.addPage();
        y = 20;
      }
      doc.text(line, 20, y);
      y += 6;
    });

    y += 15;

    // Signature Section
    if (y > 240) {
      doc.addPage();
      y = 20;
    }

    doc.setFont("helvetica", "bold");
    doc.setFontSize(11);
    doc.text("SIGNATURES", 20, y);
    y += 15;

    doc.setFont("helvetica", "normal");
    doc.text("Employee Signature: _______________________", 20, y);
    doc.text("Date: ___________", 120, y);
    y += 20;

    doc.text("Employer Signature: _______________________", 20, y);
    doc.text("Date: ___________", 120, y);
    y += 20;

    // Dynamic footer
    y = Math.max(y + 10, 245);

    // Logo
    try {
      const logoPath = path.join(process.cwd(), "public", "assets", "logo.png");

      if (fs.existsSync(logoPath)) {
        const logoData = fs.readFileSync(logoPath);
        const base64Logo = Buffer.from(logoData).toString("base64");
        const logoDataUrl = `data:image/png;base64,${base64Logo}`;

        doc.addImage(logoDataUrl, "PNG", 90, y + 7, 31, 23);
        y += 20;
      }
    } catch (error) {
      console.error("❌ Logo loading error:", error);
    }

    // Company Name
    doc.setFontSize(10);
    doc.setFont("helvetica", "bolditalic");
    doc.text("Top Egyptian Software Solutions Studio", 107, y + 17, { align: "center" });
    y += 10;

    // // Page Number
    // doc.setFontSize(8);
    // doc.setFont('helvetica', 'normal');
    // doc.text('1', 105, y+10, { align: 'center' });

    const pdfBuffer = Buffer.from(doc.output("arraybuffer"));

    const { error: uploadError } = await supabase.storage
      .from("contract-documents")
      .upload(pdfFilename, pdfBuffer, {
        contentType: "application/pdf",
        upsert: false,
      });

    if (uploadError) {
      console.error("Storage upload error:", uploadError);
      throw new Error(`Failed to upload to storage: ${uploadError.message}`);
    }

    const {
      data: { publicUrl },
    } = supabase.storage.from("contract-documents").getPublicUrl(pdfFilename);

    return publicUrl;
  } catch (error) {
    console.error("PDF generation error:", error);
    throw error;
  }
}

// GET - Fetch all contracts
router.get("/", async (req: Request, res: Response) => {
  try {
    const supabase = req.supabase!;
    const user = req.user!;

    const { data: profile } = await supabase
      .from("profiles")
      .select("role")
      .eq("id", user.id)
      .single();

    let employeeId = req.query.employeeId as string | undefined;
    const status = req.query.status as string | undefined;

    // Non-admin/hr can only see their own contracts
    if (!["admin", "hr"].includes(profile?.role || "")) {
      employeeId = user.id;
    }

    const query = supabase
      .from("contract_documents")
      .select(`
        *,
        employee:profiles!contract_documents_employee_id_fkey(id, full_name, email, role, position, department),
        creator:profiles!contract_documents_created_by_fkey(id, full_name)
      `)
      .order("created_at", { ascending: false });

    if (employeeId) query.eq("employee_id", employeeId);
    if (status) query.eq("status", status);

    const { data, error } = await query;
    if (error) throw error;

    return res.json({ success: true, data });
  } catch (error) {
    console.error("❌ Error fetching contracts:", error);
    return res.status(500).json({ error: "Failed to fetch contracts" });
  }
});

// POST - Create new contract
router.post("/", async (req: Request, res: Response) => {
  try {
    const supabase = req.supabase!;
    const user = req.user!;

    const { data: profile } = await supabase
      .from("profiles")
      .select("role, permissions")
      .eq("id", user.id)
      .single();

    if (!["admin", "hr"].includes(profile?.role) && !(profile?.permissions || []).includes("contracts.manage"))
      return res.status(403).json({ error: "Forbidden" });

    const body = req.body;
    const { employeeId, contract_type, start_date, end_date, salary, terms } = body;

    if (!employeeId || !contract_type || !start_date || salary === undefined || !terms)
      return res.status(400).json({ error: "Missing required fields" });

    const { data: employee, error: employeeError } = await supabase
      .from("profiles")
      .select("*")
      .eq("id", employeeId)
      .single();

    if (employeeError || !employee)
      return res.status(404).json({ error: "Employee not found" });

    console.log("🔵 Generating Contract PDF...");

    const publicUrl = await generateContractPDFToSupabase(supabase, employee, {
      contract_type,
      start_date,
      end_date,
      salary,
      terms,
    });

    console.log("✅ PDF URL:", publicUrl);

    const { data: newContract, error: insertError } = await supabase
      .from("contract_documents")
      .insert({
        employee_id: employeeId,
        contract_type,
        start_date,
        end_date: end_date || null,
        salary,
        terms,
        file_url: publicUrl,
        status: "draft",
        created_by: user.id,
      })
      .select()
      .single();

    if (insertError) throw insertError;
    return res.json({ success: true, message: "Contract created", data: newContract });
  } catch (error) {
    console.error("💥 Error:", error);
    return res.status(500).json({
      error: error instanceof Error ? error.message : "Failed to create contract",
    });
  }
});

// PATCH - Update contract status
router.patch("/", async (req: Request, res: Response) => {
  try {
    const supabase = req.supabase!;
    const user = req.user!;

    const { data: profile } = await supabase
      .from("profiles")
      .select("role, permissions")
      .eq("id", user.id)
      .single();

    if (!["admin", "hr"].includes(profile?.role) && !(profile?.permissions || []).includes("contracts.manage"))
      return res.status(403).json({ error: "Forbidden" });

    const { contractId, status } = req.body;
    if (!contractId || !status)
      return res.status(400).json({ error: "Missing contractId or status" });

    // ✅ ADD "archived" to valid statuses
    const validStatuses = ["draft", "pending", "signed", "active", "expired", "archived"];
    if (!validStatuses.includes(status))
      return res.status(400).json({ error: "Invalid status" });

    const { error } = await supabase
      .from("contract_documents")
      .update({ status, updated_at: new Date().toISOString() })
      .eq("id", contractId);

    if (error) throw error;
    return res.json({ success: true, message: "Status updated" });
  } catch (error) {
    console.error("❌ Error updating contract:", error);
    return res.status(500).json({ error: "Failed to update contract" });
  }
});

// DELETE - Delete contract
router.delete("/", async (req: Request, res: Response) => {
  try {
    const supabase = req.supabase!;
    const user = req.user!;

    const { data: profile } = await supabase
      .from("profiles")
      .select("role, permissions")
      .eq("id", user.id)
      .single();

    if (!["admin"].includes(profile?.role) && !(profile?.permissions || []).includes("contracts.manage"))
      return res.status(403).json({ error: "Forbidden - Admin only" });

    const contractId = req.query.contractId as string | undefined;
    if (!contractId)
      return res.status(400).json({ error: "Missing contractId" });

    const { error } = await supabase
      .from("contract_documents")
      .delete()
      .eq("id", contractId);

    if (error) throw error;
    return res.json({ success: true, message: "Deleted successfully" });
  } catch (error) {
    console.error("❌ Error deleting contract:", error);
    return res.status(500).json({ error: "Failed to delete contract" });
  }
});

export default router;
