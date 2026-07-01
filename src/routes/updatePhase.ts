import { Router, type Request, type Response } from "express";
import { requireAuth } from "../middleware/auth.js";
import nodemailer from "nodemailer";

const router = Router();

// All update-phase routes require an authenticated user.
router.use(requireAuth);

router.post("/", async (req: Request, res: Response) => {
  try {
    const supabase = req.supabase!;
    const user = req.user!;

    const { clientId, newPhase, direction } = req.body;

    if (!clientId || !newPhase || !direction) {
      return res.status(400).json({ error: "Missing required fields" });
    }

    // Fetch the client details
    const { data: clientData, error: clientError } = await supabase
      .from("clients")
      .select("*")
      .eq("id", clientId)
      .single();

    if (clientError || !clientData) {
      return res.status(404).json({ error: "Client not found" });
    }

    const client = clientData;

    // Update client phase
    const { error: updateError } = await supabase
      .from("clients")
      .update({
        phase: newPhase,
        phase_updated_at: new Date().toISOString(),
        phase_updated_by: user.id,
      })
      .eq("id", clientId);

    if (updateError) {
      return res.status(500).json({ error: "Error updating client phase", updateError });
    }

    // Log phase change
    const { error: historyError } = await supabase
      .from("client_phase_history")
      .insert({
        client_id: clientId,
        from_phase: client.phase,
        to_phase: newPhase,
        changed_by: user.id,
        notes: `Moved ${direction}，整个
        by ${user.user_metadata.role || "user"}`,
      });

    if (historyError) {
      console.error("Error logging phase history:", historyError);
      // Continue even if history fails, as it's not critical
    }

    // Check if email needs to be sent
    if (newPhase === "c_level_pricing_timeline" || newPhase === "brd_review") {
      // Fetch admin emails
      const { data: admins, error: adminsError } = await supabase
        .from("profiles")
        .select("email")
        .eq("role", "admin");

      if (adminsError || !admins.length) {
        console.error("Error fetching admins or no admins found:", adminsError);
      } else {
        const adminEmails = admins.map((a) => a.email).join(",");

        // Set up Nodemailer transporter
        const transporter = nodemailer.createTransport({
          service: "gmail",
          auth: {
            user: process.env.SMTP_USER || "your-email@gmail.com",
            pass: process.env.SMTP_PASS || "your-smtp-password",
          },
        });

        // Email options
        const mailOptions = {
          from: process.env.SMTP_USER || "your-email@gmail.com",
          to: adminEmails,
          subject: `Client "${client.name}" Moved to "${newPhase
            .replace(/_/g, " ")
            .toUpperCase()}" Phase`,
          text: `The client "${client.name}" has been moved to the "${newPhase
            .replace(/_/g, " ")
            .toUpperCase()}" phase.\n\nDetails:\n- Client ID: ${client.id
            }\n- Type: ${client.type}\n- Updated by: ${user.user_metadata.full_name || user.email
            }\n- Direction: ${direction}\n\nPlease review in the CRM system.`,
          html: `<p>The client <strong>${client.name
            }</strong> has been moved to the <strong>${newPhase
              .replace(/_/g, " ")
              .toUpperCase()}</strong> phase.</p><p><strong>Details:</strong></p><ul><li>Client ID: ${client.id
            }</li><li>Type: ${client.type}</li><li>Updated by: ${user.user_metadata.full_name || user.email
            }</li><li>Direction: ${direction}</li></ul><p>Please review in the CRM system.</p>`,
        };

        // Send email
        await transporter.sendMail(mailOptions);
      }
    } else if (
      newPhase === "brd_creation_saving" ||
      newPhase === "brd_sent_to_client"
    ) {
      const { data: sales, error: salesError } = await supabase
        .from("profiles")
        .select("email")
        .in("id", client.assigned_to); // Assuming assigned_to is an array of sales user IDs

      if (salesError || !sales.length) {
        console.error(
          "Error fetching sales emails or no sales found:",
          salesError
        );
      } else {
        const salesEmails = sales.map((s) => s.email).join(",");

        const transporter = nodemailer.createTransport({
          service: "gmail",
          auth: {
            user: process.env.SMTP_USER || "your-email@gmail.com",
            pass: process.env.SMTP_PASS || "your-smtp-password",
          },
        });

        // Email options for sales users
        const mailOptionsSales = {
          from: process.env.SMTP_USER || "your-email@gmail.com",
          to: salesEmails,
          subject: `Client "${client.name}" Moved to "${newPhase
            .replace(/_/g, " ")
            .toUpperCase()}" Phase`,
          text: `The client "${client.name}" has been moved to the "${newPhase
            .replace(/_/g, " ")
            .toUpperCase()}" phase.\n\nDetails:\n- Client ID: ${client.id
            }\n- Type: ${client.type}\n- Updated by: ${user.user_metadata.full_name || user.email
            }\n- Direction: ${direction}\n\nPlease review in the CRM system.`,
          html: `<p>The client <strong>${client.name
            }</strong> has been moved to the <strong>${newPhase
              .replace(/_/g, " ")
              .toUpperCase()}</strong> phase.</p><p><strong>Details:</strong></p><ul><li>Client ID: ${client.id
            }</li><li>Type: ${client.type}</li><li>Updated by: ${user.user_metadata.full_name || user.email
            }</li><li>Direction: ${direction}</li></ul><p>Please review in the CRM system.</p>`,
        };

        // Send email to sales users
        await transporter.sendMail(mailOptionsSales);
      }
    } else if (newPhase === "client_discussion") {
      // Fetch admin emails
      const { data: admins, error: adminsError } = await supabase
        .from("profiles")
        .select("email")
        .eq("role", "admin");

      if (adminsError || !admins.length) {
        console.error("Error fetching admins or no admins found:", adminsError);
      } else {
        const adminEmails = admins.map((a) => a.email).join(",");

        // Set up Nodemailer transporter
        const transporter = nodemailer.createTransport({
          service: "gmail",
          auth: {
            user: process.env.SMTP_USER || "your-email@gmail.com",
            pass: process.env.SMTP_PASS || "your-smtp-password",
          },
        });

        // Email options for admins
        const mailOptionsAdmin = {
          from: process.env.SMTP_USER || "your-email@gmail.com",
          to: adminEmails,
          subject: `Client "${client.name}" Moved to "${newPhase
            .replace(/_/g, " ")
            .toUpperCase()}" Phase`,
          text: `The client "${client.name}" has been moved to the "${newPhase
            .replace(/_/g, " ")
            .toUpperCase()}" phase.\n\nDetails:\n- Client ID: ${client.id
            }\n- Type: ${client.type}\n- Updated by: ${user.user_metadata.full_name || user.email
            }\n- Direction: ${direction}\n\nPlease review in the CRM system.`,
          html: `<p>The client <strong>${client.name
            }</strong> has been moved to the <strong>${newPhase
              .replace(/_/g, " ")
              .toUpperCase()}</strong> phase.</p><p><strong>Details:</strong></p><ul><li>Client ID: ${client.id
            }</li><li>Type: ${client.type}</li><li>Updated by: ${user.user_metadata.full_name || user.email
            }</li><li>Direction: ${direction}</li></ul><p>Please review in the CRM system.</p>`,
        };

        // Send email to admins
        await transporter.sendMail(mailOptionsAdmin);
      }

      // Fetch the assigned sales user emails
      const { data: clientData, error: clientError } = await supabase
        .from("clients")
        .select("assigned_to")
        .eq("id", client.id)
        .single(); // Use the existing `client.id`

      const transporter = nodemailer.createTransport({
        service: "gmail",
        auth: {
          user: process.env.SMTP_USER || "your-email@gmail.com",
          pass: process.env.SMTP_PASS || "your-smtp-password",
        },
      });

      if (clientError) {
        console.error("Error fetching client or assigned sales:", clientError);
      } else {
        // Fetch sales user emails based on assigned_to
        const { data: sales, error: salesError } = await supabase
          .from("profiles")
          .select("email")
          .in("id", clientData.assigned_to); // Use `clientData` instead of redefining `client`

        if (salesError || !sales.length) {
          console.error(
            "Error fetching sales emails or no sales found:",
            salesError
          );
        } else {
          const salesEmails = sales.map((s) => s.email).join(",");

          // Email options for sales users
          const mailOptionsSales = {
            from: process.env.SMTP_USER || "your-email@gmail.com",
            to: salesEmails,
            subject: `Client "${client.name}" Moved to "${newPhase
              .replace(/_/g, " ")
              .toUpperCase()}" Phase`,
            text: `The client "${client.name}" has been moved to the "${newPhase
              .replace(/_/g, " ")
              .toUpperCase()}" phase.\n\nDetails:\n- Client ID: ${client.id
              }\n- Type: ${client.type}\n- Updated by: ${user.user_metadata.full_name || user.email
              }\n- Direction: ${direction}\n\nPlease review in the CRM system.`,
            html: `<p>The client <strong>${client.name
              }</strong> has been moved to the <strong>${newPhase
                .replace(/_/g, " ")
                .toUpperCase()}</strong> phase.</p><p><strong>Details:</strong></p><ul><li>Client ID: ${client.id
              }</li><li>Type: ${client.type}</li><li>Updated by: ${user.user_metadata.full_name || user.email
              }</li><li>Direction: ${direction}</li></ul><p>Please review in the CRM system.</p>`,
          };

          // Send email to sales users
          await transporter.sendMail(mailOptionsSales);
        }
      }
    }
    // Return updated client
    const { data: updatedClient } = await supabase
      .from("clients")
      .select("*")
      .eq("id", clientId)
      .single();

    return res.status(200).json({ client: updatedClient });
  } catch (error) {
    console.error("Unexpected error:", error);
    return res.status(500).json({ error: "Internal server error" });
  }
});

export default router;
