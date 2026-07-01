import { Router, type Request, type Response } from "express";
import { supabaseAdmin } from "../lib/supabase.js";

const router = Router();

// ✅ Egypt timezone helper (UTC+2)
function getEgyptTime(): Date {
  const now = new Date();
  const utc = now.getTime() + (now.getTimezoneOffset() * 60000);
  const egyptTime = new Date(utc + (3600000 * 2)); // UTC+2
  return egyptTime;
}

function getEgyptDate(): string {
  return getEgyptTime().toISOString().split("T")[0];
}

function getEgyptTimeString(): string {
  const egypt = getEgyptTime();
  return egypt.toTimeString().split(" ")[0];
}

// ✅ Main cleanup function
router.get("/", async (req: Request, res: Response) => {
  try {
    // ✅ Verify cron secret for security
    const authHeader = req.headers.authorization;
    if (authHeader !== `Bearer ${process.env.CRON_SECRET}`) {
      return res.status(401).json({ error: "Unauthorized" });
    }

    const supabase = supabaseAdmin;
    const today = getEgyptDate();
    const currentTime = getEgyptTimeString();
    const [currentHour] = currentTime.split(':').map(Number);

    console.log(`🕐 Running attendance cleanup at ${currentTime} Egypt time`);

    let markedIncomplete = 0;
    let markedAbsent = 0;

    // ✅ 1. Mark incomplete (clocked in but didn't clock out) - runs after 6 PM
    if (currentHour >= 18) {
      const { data: incompleteRecords } = await supabase
        .from('attendance_records')
        .select('*')
        .lt('date', today) // Past days only
        .not('clock_in', 'is', null)
        .is('clock_out', null)
        .neq('status', 'incomplete');

      if (incompleteRecords && incompleteRecords.length > 0) {
        for (const record of incompleteRecords) {
          await supabase
            .from('attendance_records')
            .update({
              status: 'incomplete',
              notes: (record.notes || '') + '\n⚠️ Auto-marked incomplete: Did not clock out by end of day. Contact HR.',
              updated_at: new Date().toISOString(),
            })
            .eq('id', record.id);

          markedIncomplete++;
        }
      }
    }

    // ✅ 2. Mark absent (no clock-in at all) - runs at end of day (11:59 PM)
    if (currentHour === 23) {
      const yesterday = new Date(getEgyptTime().getTime() - 86400000).toISOString().split("T")[0];

      // Get all employees
      const { data: allEmployees } = await supabase
        .from('profiles')
        .select('id')
        .in('role', ['engineer', 'manager', 'sales', 'hr']);

      if (allEmployees) {
        for (const employee of allEmployees) {
          // Check if they have any attendance record for yesterday
          const { data: existingRecord } = await supabase
            .from('attendance_records')
            .select('id')
            .eq('employee_id', employee.id)
            .eq('date', yesterday)
            .single();

          // If no record exists, mark absent
          if (!existingRecord) {
            await supabase
              .from('attendance_records')
              .insert({
                employee_id: employee.id,
                date: yesterday,
                clock_in: null,
                clock_out: null,
                total_hours: 0,
                status: 'absent',
                approved: false,
                pin_verified: false,
                notes: '⚠️ Auto-marked absent: No attendance recorded for this day.',
              });

            markedAbsent++;
          }
        }
      }
    }

    return res.json({
      success: true,
      message: "Attendance cleanup completed",
      markedIncomplete,
      markedAbsent,
      egyptTime: `${getEgyptDate()} ${getEgyptTimeString()}`,
    });
  } catch (error) {
    console.error("❌ Cron job error:", error);
    return res.status(500).json({
      error: error instanceof Error ? error.message : "Cleanup failed"
    });
  }
});

export default router;
