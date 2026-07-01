import { Router, type Request, type Response } from "express";
import { requireAuth } from "../middleware/auth.js";
import { supabaseAdmin } from "../lib/supabase.js";

const router = Router();

// All team routes require an authenticated user.
router.use(requireAuth);

// Admins always manage the team; anyone individually granted "team.manage"
// (e.g. a custom-role employee) can too, without needing the admin role.
function canManageTeam(user: Request["user"]): boolean {
  if (user?.user_metadata?.role === "admin") return true;
  const permissions: string[] = user?.user_metadata?.permissions || [];
  return permissions.includes("team.manage");
}

// GET /api/team  — list employees (optionally including deleted)
router.get("/", async (req: Request, res: Response) => {
  try {
    const supabase = req.supabase!;

    const includeDeleted = (req.query.includeDeleted as string | undefined) === "true";

    let query = supabase
      .from("profiles")
      .select("*")
      .order("created_at", { ascending: false });

    if (!includeDeleted) {
      query = query.or('is_active.eq.true,is_active.is.null');
    }

    const { data: employees, error } = await query;
    if (error) throw error;

    return res.json({ success: true, data: employees });
  } catch (error) {
    console.error("Error fetching employees:", error);
    return res.status(500).json({ error: "Failed to fetch employees" });
  }
});

// POST /api/team  — create an employee (admin only)
router.post("/", async (req: Request, res: Response) => {
  try {
    const user = req.user!;

    if (!canManageTeam(user)) {
      return res.status(403).json({
        error: "Forbidden. Only admin or team.manage can create employees.",
      });
    }

    const body = req.body || {};
    const {
      email,
      password,
      full_name,
      role,
      additional_roles,
      permissions,
      department,
      position,
      phone,
      hire_date,
      base_salary,
      gender,
      avatar_url,
    } = body;

    console.log("📝 Received data:", {
      email,
      full_name,
      role,
      department,
      position,
      phone,
      hire_date,
      base_salary,
    });

    if (!email || !password || !full_name || !role) {
      return res.status(400).json({
        error: "Email, password, full name, and role are required",
      });
    }

    const { data: authData, error: authError } =
      await supabaseAdmin.auth.admin.createUser({
        email,
        password,
        email_confirm: true,
        user_metadata: {
          full_name,
          role,
          additional_roles: additional_roles || [],
          permissions: permissions || [],
          avatar_url,
        },
      });

    if (authError) {
      console.error("❌ Auth error:", authError);
      return res.status(400).json({
        error: `Failed to create user: ${authError.message}`,
      });
    }

    console.log("✅ User created with ID:", authData.user.id);

    await new Promise((resolve) => setTimeout(resolve, 100));

    const { data: insertedProfile, error: profileError } = await supabaseAdmin
      .from("profiles")
      .upsert(
        {
          id: authData.user.id,
          email: email,
          full_name: full_name,
          role: role,
          additional_roles: additional_roles || [],
          permissions: permissions || [],
          department: department || null,
          position: position || null,
          phone: phone || null,
          hire_date: hire_date || null,
          base_salary: base_salary ? parseFloat(base_salary.toString()) : null,
          current_salary: base_salary
            ? parseFloat(base_salary.toString())
            : null,
          gender: gender || null,
          avatar_url: avatar_url || null,
          must_change_password: true,
          updated_at: new Date().toISOString(),
        },
        {
          onConflict: "id",
          ignoreDuplicates: false,
        }
      )
      .select()
      .single();

    if (profileError) {
      console.error("❌ Profile error:", profileError);
      return res.status(500).json({
        error: `User created but profile update failed: ${profileError.message}`,
      });
    }

    console.log("✅ Profile upserted successfully:", insertedProfile);

    return res.json({
      success: true,
      message: "Employee created successfully",
      data: insertedProfile,
    });
  } catch (error) {
    console.error("💥 Error creating employee:", error);
    return res.status(500).json({
      error:
        error instanceof Error ? error.message : "Failed to create employee",
    });
  }
});

// PATCH /api/team  — update an employee (admin only)
router.patch("/", async (req: Request, res: Response) => {
  try {
    const user = req.user!;

    if (!canManageTeam(user)) {
      return res.status(403).json({
        error: "Forbidden. Only admin or team.manage can update employees.",
      });
    }

    const body = req.body || {};
    const {
      employeeId,
      full_name,
      role,
      additional_roles,
      permissions,
      department,
      position,
      phone,
      hire_date,
      base_salary,
      gender,
      avatar_url,
    } = body;

    if (!employeeId) {
      return res.status(400).json({ error: "Employee ID required" });
    }

    // Update profile
    const { error: profileError } = await supabaseAdmin
      .from("profiles")
      .update({
        full_name,
        role,
        additional_roles: additional_roles || [],
        permissions: permissions || [],
        department,
        position,
        phone,
        hire_date,
        base_salary: base_salary ? parseFloat(base_salary.toString()) : null,
        current_salary: base_salary ? parseFloat(base_salary.toString()) : null,
        gender,
        avatar_url,
        updated_at: new Date().toISOString(),
      })
      .eq("id", employeeId);

    if (profileError) throw profileError;

    // Update auth user metadata - include additional_roles and avatar_url
    await supabaseAdmin.auth.admin.updateUserById(employeeId, {
      user_metadata: {
        full_name,
        role,
        additional_roles: additional_roles || [],
        permissions: permissions || [],
        avatar_url,
      },
    });

    return res.json({
      success: true,
      message: "Employee updated successfully",
    });
  } catch (error: unknown) {
    console.error("Error updating employee:", error);
    return res.status(500).json({
      error:
        error instanceof Error ? error.message : "Failed to update employee",
    });
  }
});

// ===========================================
// DELETE - Soft Delete Employee (Admin only)
// ===========================================
// Instead of hard-deleting (which breaks FK constraints and loses data),
// we mark the employee as inactive and ban them from auth.
// All historical data (attendance, tasks, contracts) is preserved.
// ===========================================
router.delete("/", async (req: Request, res: Response) => {
  try {
    const user = req.user!;

    if (!canManageTeam(user)) {
      return res.status(403).json({
        error: "Forbidden. Only admin or team.manage can deactivate employees.",
      });
    }

    const employeeId = req.query.employeeId as string | undefined;
    const action = req.query.action as string | undefined; // 'restore' to reactivate

    if (!employeeId) {
      return res.status(400).json({ error: "Employee ID required" });
    }

    // =========================================
    // RESTORE ACTION - Reactivate Employee
    // =========================================
    if (action === "restore") {
      console.log(`🔄 Restoring employee: ${employeeId}`);

      // 1. Update profile to active
      const { error: profileError } = await supabaseAdmin
        .from("profiles")
        .update({
          is_active: true,
          deleted_at: null,
          deleted_by: null,
          updated_at: new Date().toISOString(),
        })
        .eq("id", employeeId);

      if (profileError) {
        console.error("❌ Profile restore failed:", profileError);
        throw profileError;
      }

      // 2. Unban user from auth (set ban_duration to 'none' or 0)
      const { error: authError } = await supabaseAdmin.auth.admin.updateUserById(
        employeeId,
        { ban_duration: "none" }
      );

      if (authError) {
        console.error("❌ Auth unban failed:", authError);
        // Don't throw - profile is already restored
      }

      console.log("✅ Employee restored successfully");

      return res.json({
        success: true,
        message: "Employee restored successfully. They can now log in again.",
      });
    }

    // =========================================
    // SOFT DELETE - Deactivate Employee
    // =========================================
    console.log(`🔒 Starting SOFT DELETE for employee: ${employeeId}`);

    // 1. Get employee info for logging
    const { data: employee } = await supabaseAdmin
      .from("profiles")
      .select("full_name, email")
      .eq("id", employeeId)
      .single();

    // 2. Unassign from active tasks (remove from assigned_to arrays)
    const { data: assignedTasks } = await supabaseAdmin
      .from("tasks")
      .select("id, assigned_to")
      .contains("assigned_to", [employeeId]);

    if (assignedTasks && assignedTasks.length > 0) {
      for (const task of assignedTasks) {
        const newAssignedTo = (task.assigned_to || []).filter(
          (id: string) => id !== employeeId
        );
        await supabaseAdmin
          .from("tasks")
          .update({ assigned_to: newAssignedTo })
          .eq("id", task.id);
      }
      console.log(`📋 Unassigned from ${assignedTasks.length} tasks`);
    }

    // 3. Update profile to mark as deleted
    const { error: profileError } = await supabaseAdmin
      .from("profiles")
      .update({
        is_active: false,
        deleted_at: new Date().toISOString(),
        deleted_by: user.id,
        updated_at: new Date().toISOString(),
      })
      .eq("id", employeeId);

    if (profileError) {
      console.error("❌ Profile soft delete failed:", profileError);
      throw profileError;
    }

    // 4. Ban user from auth (prevents new logins)
    // Using 'infinite' or a very long duration like '876000h' (100 years)
    const { error: authError } = await supabaseAdmin.auth.admin.updateUserById(
      employeeId,
      { ban_duration: "876000h" } // ~100 years
    );

    if (authError) {
      console.error("❌ Auth ban failed:", authError);
      // Don't throw - the profile is already marked as deleted
    }

    // 5. Force logout - invalidate all existing sessions
    // This immediately kicks them out even if they're currently logged in
    try {
      await supabaseAdmin.auth.admin.signOut(employeeId, "global");
      console.log(`🚪 Force logged out user: ${employeeId}`);
    } catch (signOutError) {
      console.error("⚠️ Force logout failed (user may still have active session):", signOutError);
      // Don't throw - they're still banned and will be kicked on next token refresh
    }

    console.log(`✅ Employee ${employee?.full_name || employeeId} deactivated successfully`);

    return res.json({
      success: true,
      message: "Employee deactivated successfully. Their data has been preserved for historical records.",
    });
  } catch (error: unknown) {
    console.error("Error deactivating employee:", error);
    return res.status(500).json({
      error:
        error instanceof Error ? error.message : "Failed to deactivate employee",
    });
  }
});

// POST /api/team/reset-password  — reset an employee's password (admin only)
router.post("/reset-password", async (req: Request, res: Response) => {
  try {
    const user = req.user!;

    if (!canManageTeam(user)) {
      return res.status(403).json({ error: "Forbidden. Only admin or team.manage can reset passwords." });
    }

    const { employeeId } = req.body || {};

    if (!employeeId) {
      return res.status(400).json({ error: "Employee ID required" });
    }

    // Generate a temporary password
    const chars = "ABCDEFGHJKMNPQRSTUVWXYZabcdefghjkmnpqrstuvwxyz23456789";
    const randomPart = Array.from({ length: 8 }, () =>
      chars[Math.floor(Math.random() * chars.length)]
    ).join("");
    const tempPassword = `Temp@${randomPart}`;

    // Update password via admin API
    const { error: authError } = await supabaseAdmin.auth.admin.updateUserById(
      employeeId,
      { password: tempPassword }
    );

    if (authError) {
      return res.status(400).json({ error: `Failed to reset password: ${authError.message}` });
    }

    // Force the employee to change password on next login
    const { error: profileError } = await supabaseAdmin
      .from("profiles")
      .update({ must_change_password: true, updated_at: new Date().toISOString() })
      .eq("id", employeeId);

    if (profileError) {
      console.error("Profile update error:", profileError);
    }

    return res.json({
      success: true,
      tempPassword,
      message: "Password reset successfully. Share the temporary password with the employee.",
    });
  } catch (error) {
    console.error("Error resetting password:", error);
    return res.status(500).json({ error: "Failed to reset password" });
  }
});

export default router;
