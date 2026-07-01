import { Router, type Request, type Response } from "express";
import { supabaseAdmin } from "../lib/supabase.js";
import { createNotifications } from "../lib/notificationService.js";

const router = Router();

// GET /api/cron/appointments — CRON job: notify users of upcoming appointments.
// No user auth; protected by a CRON_SECRET bearer token.
router.get("/", async (req: Request, res: Response) => {
  if (req.headers.authorization !== `Bearer ${process.env.CRON_SECRET}`) {
    return res.status(401).json({ error: "Unauthorized" });
  }

  try {
    const now = new Date();
    // Look back 5 minutes to catch any that were just missed due to cold starts/latency
    const windowStart = new Date(now.getTime() - 5 * 60 * 1000);
    // Look ahead 10 minutes (slightly wider window for safety)
    const windowEnd = new Date(now.getTime() + 10 * 60 * 1000);

    // Find appointments:
    // 1. Status is 'scheduled'
    // 2. notification_sent is false (this is critical to avoid double sends)
    // 3. appointment_date is within the window [now - 5m, now + 10m]

    const { data: upcomingAppointments, error } = await supabaseAdmin
      .from("lead_appointments")
      .select(`
                *,
                lead:leads(id, lead_name, assigned_to)
            `)
      .eq("status", "scheduled")
      .eq("notification_sent", false)
      .gte("appointment_date", windowStart.toISOString())
      .lte("appointment_date", windowEnd.toISOString());

    if (error) {
      console.error("Error fetching upcoming appointments:", error);
      return res.status(500).json({ error: error.message });
    }

    // Send notifications
    if (upcomingAppointments && upcomingAppointments.length > 0) {
      for (const appt of upcomingAppointments) {
        const lead = appt.lead;
        if (!lead || !lead.assigned_to) continue;

        // Notify Assigned User
        await createNotifications({
          userIds: [lead.assigned_to],
          type: "appointment_reminder",
          title: "Upcoming Appointment",
          message: `Reminder: ${appt.title} with ${lead.lead_name} is starting soon.`,
          link: `/dashboard/leads`, // Ideally link to modal open, but page is fine
          actorId: undefined, // System notification
        });

        // Mark as notified
        await supabaseAdmin
          .from("lead_appointments")
          .update({ notification_sent: true })
          .eq("id", appt.id);
      }
    }

    return res.json({
      success: true,
      processed: upcomingAppointments?.length || 0,
    });
  } catch (error) {
    console.error("Cron appointments error:", error);
    return res.status(500).json({ error: "Internal server error" });
  }
});

export default router;
