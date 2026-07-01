import { Router, type Request, type Response } from "express";
import { requireAuth } from "../middleware/auth.js";
import { supabaseAdmin } from "../lib/supabase.js";

const router = Router();

// All sale routes require an authenticated user.
router.use(requireAuth);

// POST /api/sale  — sign up a new sales user
router.post("/", async (req: Request, res: Response) => {
  try {
    // Parse the JSON body of the request
    const { full_name, email, password } = req.body || {};

    // Ensure all necessary fields are present
    if (!email || !password || !full_name) {
      return res
        .status(400)
        .json({ error: "Missing required fields: email, password, or full_name" });
    }

    // Sign up the user via Supabase
    const { data, error } = await supabaseAdmin.auth.signUp({
      email,
      password,
      options: {
        data: {
          role: "sales",
          full_name: full_name,
        },
      },
    });

    // If there's an error with sign-up, return it
    if (error) {
      return res.status(400).json({ errors: error.message });
    }

    // Respond with success if sign-up is successful
    return res.status(200).json({ message: "User signed up successfully", data });
  } catch (err) {
    // Catch and log any other errors
    console.error("Error during signup:", err);
    return res.status(500).json({ error: "Internal Server Error" });
  }
});

export default router;
