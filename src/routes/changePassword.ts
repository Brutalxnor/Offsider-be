import { Router, type Request, type Response } from "express";
import { requireAuth } from "../middleware/auth.js";
import { supabaseAdmin } from "../lib/supabase.js";

const router = Router();

// All change-password routes require an authenticated user.
router.use(requireAuth);

// POST /api/change-password  — change the current user's password
router.post("/", async (req: Request, res: Response) => {
  try {
    const supabase = req.supabase!;
    const user = req.user!;

    const body = req.body || {};
    const { newPassword } = body;

    if (!newPassword || newPassword.length < 6) {
      return res.status(400).json({
        error: "Password must be at least 6 characters",
      });
    }

    // Update password via the service-role admin API. supabase.auth.updateUser()
    // relies on the client's internal session state, which a per-request,
    // header-only client (supabaseForToken) never has — it throws "Auth
    // session missing!" even with a valid Bearer token.
    const { error: updateError } = await supabaseAdmin.auth.admin.updateUserById(
      user.id,
      { password: newPassword }
    );

    if (updateError) {
      console.error("Password update error:", updateError);
      return res.status(400).json({
        error: `Failed to update password: ${updateError.message}`,
      });
    }

    // Mark password as changed
    const { error: profileError } = await supabase
      .from("profiles")
      .update({
        must_change_password: false,
        updated_at: new Date().toISOString(),
      })
      .eq("id", user.id);

    if (profileError) {
      console.error("Profile update error:", profileError);
    }

    return res.json({
      success: true,
      message: "Password changed successfully",
    });
  } catch (error) {
    console.error("Error changing password:", error);
    return res.status(500).json({
      error: "Failed to change password",
    });
  }
});

export default router;
