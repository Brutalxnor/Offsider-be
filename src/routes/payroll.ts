import { Router, type Request, type Response } from "express";
import { requireAuth } from "../middleware/auth.js";
import { jsPDF } from "jspdf";
import fs from "fs";
import path from "path";
import { hasAnyServerRole } from "../lib/serverRoleService.js";
import type { SupabaseClient } from "@supabase/supabase-js";

const router = Router();

// All payroll routes require an authenticated user.
router.use(requireAuth);

function hasProfilePermission(profile: { permissions?: string[] } | null, key: string): boolean {
  return (profile?.permissions || []).includes(key);
}

async function generatePayrollPDFToSupabase(
  supabase: SupabaseClient,
  employee: {
    id: string;
    full_name: string;
    position?: string | null;
    department?: string | null;
  },
  projects: Array<{
    project_name: string;
    project_description?: string | null;
  }>,
  payrollData: {
    base_salary: number;
    transportation_allowance?: number;
    bonus: number;
    deductions?: number;
    month: number;
    year: number;
    payDate?: string;
    pendingPayments?: number;
    bonusDescription?: string;
    performanceNotes?: string[];
  }
): Promise<string> {
  try {
    // ✅ Fix floating point precision issues
    const baseSalary = Math.round(payrollData.base_salary * 100) / 100;
    const transportation = Math.round((payrollData.transportation_allowance || 0) * 100) / 100;
    const bonus = Math.round(payrollData.bonus * 100) / 100;
    const deductions = Math.round((payrollData.deductions || 0) * 100) / 100;
    const pending = Math.round((payrollData.pendingPayments || 0) * 100) / 100;

    const grossSalary = Math.round((baseSalary + transportation + bonus) * 100) / 100;
    const totalSalary = Math.round((grossSalary - deductions) * 100) / 100;

    const monthNames = [
      "January", "February", "March", "April", "May", "June",
      "July", "August", "September", "October", "November", "December"
    ];
    const monthName = monthNames[payrollData.month - 1];
    const monthUpper = monthName.toUpperCase();
    const payDate = payrollData.payDate || new Date().toLocaleDateString("en-EG");
    const bonusDesc = payrollData.bonusDescription || "Performance Bonus";

    const pdfFilename = `payroll_${employee.id}_${payrollData.month}_${payrollData.year}_${Date.now()}.pdf`;

    const doc = new jsPDF({
      orientation: 'portrait',
      unit: 'mm',
      format: 'a4'
    });

    let y = 30;

    // HEADER
    doc.setFontSize(16);
    doc.setFont('helvetica', 'bold');
    doc.text('Monthly Salary Statement', 105, y, { align: 'center' });
    y += 10;

    // Employee Name
    doc.setFontSize(14);
    doc.text(employee.full_name.toUpperCase(), 105, y, { align: 'center' });
    y += 7;

    // Job Title
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(12);
    doc.text(`– ${employee.position?.toUpperCase() || 'EMPLOYEE'}`, 105, y, { align: 'center' });
    y += 15;

    // Pay Period
    doc.setFontSize(11);
    doc.setFont('helvetica', 'bold');
    doc.text('Pay Period: ', 20, y);
    doc.setFont('helvetica', 'normal');
    doc.text(`${monthName.toUpperCase()} ${payrollData.year}`, 50, y);
    y += 7;

    doc.setFont('helvetica', 'bold');
    doc.text('Pay Date: ', 20, y);
    doc.setFont('helvetica', 'normal');
    doc.text(payDate, 50, y);
    y += 12;

    // Basic Salary
    doc.setFont('helvetica', 'bold');
    doc.text('Basic Monthly Salary:', 20, y);
    y += 7;
    doc.setFont('helvetica', 'normal');
    doc.text(`${baseSalary.toFixed(2)} EGP`, 20, y);
    y += 10;

    // Allowances
    doc.setFont('helvetica', 'bold');
    doc.text('Additional Allowances & Performance Awards:', 20, y);
    y += 7;
    doc.setFont('helvetica', 'normal');

    if (transportation > 0) {
      doc.text(`• Transportation Allowance: ${transportation.toFixed(2)} EGP`, 20, y);
      y += 7;
    }

    if (bonus > 0) {
      doc.text(`• ${bonusDesc}: ${bonus.toFixed(2)} EGP`, 20, y);
      y += 7;
    }

    if (transportation === 0 && bonus === 0) {
      doc.text('• No additional allowances this period.', 20, y);
      y += 7;
    }

    y += 3;

    // TOTAL PAYABLE
    doc.setFont('helvetica', 'bold');
    doc.text(`TOTAL PAYABLE ON ${payDate.toUpperCase()}:`, 20, y);
    y += 7;

    doc.setFont('helvetica', 'normal');
    doc.text(`• ${baseSalary.toFixed(2)} EGP (basic monthly salary, as per contract)`, 20, y);
    y += 7;

    if (transportation > 0) {
      doc.text(`• ${transportation.toFixed(2)} EGP (transportation allowance)`, 20, y);
      y += 7;
    }

    if (bonus > 0) {
      doc.text(`• ${bonus.toFixed(2)} EGP (bonus/allowances)`, 20, y);
      y += 7;
    }

    if (deductions > 0) {
      doc.setTextColor(220, 38, 38);
      doc.text(`• Deductions: -${deductions.toFixed(2)} EGP`, 20, y);
      doc.setTextColor(0, 0, 0);
      y += 7;
    }

    doc.setFont('helvetica', 'bold');
    doc.text(`• Grand Total: ${totalSalary.toFixed(2)} EGP`, 20, y);
    doc.setFont('helvetica', 'normal');
    y += 7;
    doc.text(`• Pending Payments: ${pending.toFixed(2)} EGP`, 20, y);
    y += 12;

    // Projects Section
    doc.setFont('helvetica', 'bold');
    doc.text('PROJECTS / WORK COMPLETED:', 20, y);
    y += 8;

    doc.setFont('helvetica', 'normal');

    if (projects.length === 0) {
      doc.text('• No specific projects recorded this period.', 20, y);
      y += 7;
    } else {
      // ✅ IMPROVED: Simple List of Projects and counts
      if (projects.length === 1 && !projects[0].project_name && projects[0].project_description) {
        // This handles the "Regular" payroll where we auto-filled the description
        // It will be a string containing newlines like "Project A: Completed 5 tasks.\nProject B: Completed 3 tasks."
        const rawText = projects[0].project_description;
        const lines = rawText.split('\n');

        lines.forEach((line) => {
          // Clean up any extra blank lines
          if (!line.trim()) return;

          // Check Page Break
          if (y > 260) { doc.addPage(); y = 20; }

          // Render the line with a bullet
          doc.text(`• ${line.trim()}`, 20, y);
          y += 7;
        });

      } else {
        // Fallback for structured projects array (Manual Project Selection)
        projects.slice(0, 10).forEach((p) => {
          let projectText = "";
          if (p.project_name) {
            projectText = p.project_name;
            if (p.project_description) projectText += ` - ${p.project_description}`;
          } else if (p.project_description) {
            projectText = p.project_description;
          }

          if (!projectText.trim()) return;

          // Wrap text if it's somehow very long
          const lines = doc.splitTextToSize(projectText, 165);

          lines.forEach((line: string, index: number) => {
            if (y > 260) { doc.addPage(); y = 20; }

            if (index === 0) {
              doc.text(`• ${line}`, 20, y);
            } else {
              doc.text(`  ${line}`, 20, y);
            }
            y += 7;
          });
        });
      }
    }
    y += 10;

    // Performance Notes
    if (y > 250) { doc.addPage(); y = 20; } // Ensure header doesn't get orphaned

    doc.setFont('helvetica', 'bold');
    doc.text('PERFORMANCE NOTES:', 20, y);
    y += 7;

    doc.setFont('helvetica', 'normal');
    if (payrollData.performanceNotes && payrollData.performanceNotes.length > 0) {
      payrollData.performanceNotes.forEach(note => {
        const lines = doc.splitTextToSize(`• ${note}`, 170);
        lines.forEach((line: string) => {
          if (y > 260) {
            doc.addPage();
            y = 20;
          }
          doc.text(line, 20, y);
          y += 7;
        });
      });
    } else {
      doc.text('• Performance within expected standards.', 20, y);
      y += 7;
    }
    y += 10;

    // Payment Statement
    if (y > 240) { doc.addPage(); y = 20; }

    doc.setFont('helvetica', 'bold');
    doc.text(`FULL MONTHLY SALARY PAYMENT COMPLETED FOR ${monthUpper}`, 20, y);
    y += 7;
    doc.text('IN ACCORDANCE WITH EMPLOYMENT CONTRACT.', 20, y);
    y += 10;

    // Note
    doc.setFontSize(9);
    doc.setFont('helvetica', 'italic');
    const noteText = 'Note: Regular payroll for the following months will be processed between the 30th and the 5th of the succeeding month.';
    const splitNote = doc.splitTextToSize(noteText, 170);
    splitNote.forEach((line: string) => {
      if (y > 260) { doc.addPage(); y = 20; }
      doc.text(line, 20, y);
      y += 7;
    });

    // Dynamic footer
    y = Math.max(y + 10, 245);

    // Logo
    try {
      const logoPath = path.join(process.cwd(), 'public', 'assets', 'logo.png');

      if (fs.existsSync(logoPath)) {
        const logoData = fs.readFileSync(logoPath);
        const base64Logo = Buffer.from(logoData).toString('base64');
        const logoDataUrl = `data:image/png;base64,${base64Logo}`;

        doc.addImage(logoDataUrl, 'PNG', 90, y + 7, 31, 23);
        y += 20;
      }
    } catch (error) {
      console.error('❌ Logo loading error:', error);
    }

    // Company Name
    doc.setFontSize(10);
    doc.setFont('helvetica', 'bolditalic');
    doc.text('Top Egyptian Software Solutions Studio', 105, y + 17, { align: 'center' });
    y += 10;

    const pdfBuffer = Buffer.from(doc.output('arraybuffer'));

    const { error: uploadError } = await supabase.storage
      .from('payroll-documents')
      .upload(pdfFilename, pdfBuffer, {
        contentType: 'application/pdf',
        upsert: false
      });

    if (uploadError) {
      console.error("Storage upload error:", uploadError);
      throw new Error(`Failed to upload to storage: ${uploadError.message}`);
    }

    const { data: { publicUrl } } = supabase.storage
      .from('payroll-documents')
      .getPublicUrl(pdfFilename);

    return publicUrl;
  } catch (error) {
    console.error("PDF generation error:", error);
    throw error;
  }
}

// --- API ROUTES ---

// GET /api/payroll
router.get("/", async (req: Request, res: Response) => {
  try {
    const supabase = req.supabase!;
    const user = req.user!;

    const { data: profile } = await supabase
      .from("profiles")
      .select("role, additional_roles, permissions")
      .eq("id", user.id)
      .single();

    let employeeId = req.query.employeeId as string | undefined | null;
    const month = req.query.month as string | undefined;
    const year = req.query.year as string | undefined;

    // ✅ Multi-role check: If not admin/hr (in any role) or granted payroll.manage,
    // force employeeId to current user
    if (!hasAnyServerRole(profile, ["admin", "hr"]) && !hasProfilePermission(profile, "payroll.manage")) {
      employeeId = user.id;
    }

    let query = supabase
      .from("payroll_documents")
      .select(`
        *,
        employee:profiles!payroll_documents_employee_id_fkey(id, full_name, email, role, position, department),
        creator:profiles!payroll_documents_created_by_fkey(id, full_name)
      `)
      .order("year", { ascending: false })
      .order("month", { ascending: false });

    if (employeeId) query = query.eq("employee_id", employeeId);
    if (month) query = query.eq("month", parseInt(month));
    if (year) query = query.eq("year", parseInt(year));

    const { data, error } = await query;

    if (error) throw error;

    return res.json({ success: true, data });
  } catch (error) {
    console.error("❌ Error fetching payroll:", error);
    return res.status(500).json({ error: "Failed to fetch payroll records" });
  }
});

// POST /api/payroll
router.post("/", async (req: Request, res: Response) => {
  try {
    const supabase = req.supabase!;
    const user = req.user!;

    const { data: profile } = await supabase
      .from("profiles")
      .select("role, additional_roles, permissions")
      .eq("id", user.id)
      .single();

    // ✅ Multi-role check, or an individually granted payroll.manage permission
    if (!hasAnyServerRole(profile, ["admin", "hr"]) && !hasProfilePermission(profile, "payroll.manage"))
      return res.status(403).json({ error: "Forbidden" });

    const body = req.body;
    const {
      employeeId,
      month,
      year,
      baseSalary,
      transportationAllowance = 0,
      bonus = 0,
      deductions = 0,
      projects = [],
      payDate,
      pendingPayments = 0,
      bonusDescription,
      performanceNotes,
    } = body;

    if (!employeeId || !month || !year || baseSalary === undefined)
      return res.status(400).json({ error: "Missing required fields" });

    const { data: employee, error: employeeError } = await supabase
      .from("profiles")
      .select("*")
      .eq("id", employeeId)
      .single();

    if (employeeError || !employee)
      return res.status(404).json({ error: "Employee not found" });

    console.log("🔵 Generating PDF...");

    const publicUrl = await generatePayrollPDFToSupabase(supabase, employee, projects, {
      base_salary: baseSalary,
      transportation_allowance: transportationAllowance,
      bonus,
      deductions,
      month,
      year,
      payDate,
      pendingPayments,
      bonusDescription,
      performanceNotes,
    });

    console.log("✅ PDF URL:", publicUrl);

    const totalAmount = baseSalary + transportationAllowance + bonus - deductions;

    const { data: existing } = await supabase
      .from("payroll_documents")
      .select("id")
      .eq("employee_id", employeeId)
      .eq("month", month)
      .eq("year", year)
      .maybeSingle();

    if (existing) {
      const { data: updated, error: updateError } = await supabase
        .from("payroll_documents")
        .update({
          base_salary: baseSalary,
          transportation_allowance: transportationAllowance,
          bonus,
          deductions,
          total_amount: totalAmount,
          file_url: publicUrl,
          updated_at: new Date().toISOString(),
        })
        .eq("id", existing.id)
        .select()
        .single();

      if (updateError) throw updateError;
      return res.json({ success: true, message: "Updated", data: updated });
    }

    const { data: newPayroll, error: insertError } = await supabase
      .from("payroll_documents")
      .insert({
        employee_id: employeeId,
        month,
        year,
        base_salary: baseSalary,
        transportation_allowance: transportationAllowance,
        bonus,
        deductions,
        total_amount: totalAmount,
        file_url: publicUrl,
        status: "draft",
        created_by: user.id,
      })
      .select()
      .single();

    if (insertError) throw insertError;
    return res.json({ success: true, message: "Created", data: newPayroll });
  } catch (error) {
    console.error("💥 Error:", error);
    return res.status(500).json({
      error: error instanceof Error ? error.message : "Failed to generate payroll"
    });
  }
});

// PATCH /api/payroll
router.patch("/", async (req: Request, res: Response) => {
  try {
    const supabase = req.supabase!;
    const user = req.user!;

    const { data: profile } = await supabase
      .from("profiles")
      .select("role, additional_roles, permissions")
      .eq("id", user.id)
      .single();

    // ✅ Multi-role check, or an individually granted payroll.manage permission
    if (!hasAnyServerRole(profile, ["admin", "hr"]) && !hasProfilePermission(profile, "payroll.manage"))
      return res.status(403).json({ error: "Forbidden" });

    const { payrollId, status } = req.body;
    if (!payrollId || !status)
      return res.status(400).json({ error: "Missing payrollId or status" });

    const validStatuses = ["draft", "pending", "approved", "paid", "archived"];
    if (!validStatuses.includes(status))
      return res.status(400).json({ error: "Invalid status" });

    const { error } = await supabase
      .from("payroll_documents")
      .update({ status, updated_at: new Date().toISOString() })
      .eq("id", payrollId);

    if (error) throw error;
    return res.json({ success: true, message: "Status updated" });
  } catch (error) {
    console.error("❌ Error updating payroll:", error);
    return res.status(500).json({ error: "Failed to update payroll" });
  }
});

// DELETE /api/payroll
router.delete("/", async (req: Request, res: Response) => {
  try {
    const supabase = req.supabase!;
    const user = req.user!;

    const { data: profile } = await supabase
      .from("profiles")
      .select("role, additional_roles, permissions")
      .eq("id", user.id)
      .single();

    // ✅ Multi-role check, or an individually granted payroll.manage permission
    if (!hasAnyServerRole(profile, ["admin", "hr"]) && !hasProfilePermission(profile, "payroll.manage"))
      return res.status(403).json({ error: "Forbidden" });

    const payrollId = req.query.payrollId as string | undefined;
    if (!payrollId)
      return res.status(400).json({ error: "Missing payrollId" });

    const { error } = await supabase
      .from("payroll_documents")
      .delete()
      .eq("id", payrollId);

    if (error) throw error;
    return res.json({ success: true, message: "Deleted successfully" });
  } catch (error) {
    console.error("❌ Error deleting payroll:", error);
    return res.status(400).json({ error: "Failed to delete payroll" });
  }
});

export default router;
