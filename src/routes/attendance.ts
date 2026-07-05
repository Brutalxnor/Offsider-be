import { Router, type Request, type Response } from "express";
import { requireAuth } from "../middleware/auth.js";
import { formatInTimeZone } from "date-fns-tz";
import { timerService } from "../lib/timerService.js";
import { hasAnyServerRole, isServerAdmin } from "../lib/serverRoleService.js";
import { notifyAdmins } from "../lib/notificationService.js";

const router = Router();

// All attendance routes require an authenticated user.
router.use(requireAuth);

function hasProfilePermission(profile: { permissions?: string[] } | null, key: string): boolean {
  return (profile?.permissions || []).includes(key);
}

// Helper: Generate random 6-digit PIN
function generateRandomPIN(): string {
  return Math.floor(100000 + Math.random() * 900000).toString();
}

// Helper: Calculate total hours difference between clock-in and clock-out times
function calculateTotalHours(clockIn: string, clockOut: string): number {
  const parseTime = (t: string) => {
    const [h, m, s] = t.split(":").map(Number);
    return h * 3600 + m * 60 + s;
  };

  const inSeconds = parseTime(clockIn);   // no artificial offset
  const outSeconds = parseTime(clockOut);

  const diffHours = (outSeconds - inSeconds) / 3600;
  return Math.max(0, parseFloat(diffHours.toFixed(2)));
}

// Helper: Determine attendance status based on clock-in time
// Helper: Determine attendance status based on clock-in time
function determineStatus(clockIn: string, totalHours?: number): string {
  if (totalHours !== undefined && totalHours < 4) return "half_day";
  const [hours] = clockIn.split(":").map(Number);
  if (hours < 10) return "on_time";
  return "late";

}

function getCurrentDate(): string {
  return formatInTimeZone(new Date(), "Africa/Cairo", "yyyy-MM-dd");
}

function getCurrentTime(): string {
  return formatInTimeZone(new Date(), "Africa/Cairo", "HH:mm:ss");
}

function formatTo12Hour(time24: string): string {
  const [hours, minutes] = time24.split(":").map(Number);
  const period = hours >= 12 ? "PM" : "AM";
  const hours12 = hours % 12 || 12;
  return `${hours12}:${minutes.toString().padStart(2, "0")} ${period}`;
}

// // ✅ UPDATED: Mark incomplete records from previous days (after 6:00 PM cutoff)
// async function markIncompleteRecords(supabase: SupabaseClient) {
//   const today = getCurrentDate();
//   const currentTime = getCurrentTime();

//   // Parse current time to check if it's past 6:00 PM (18:00:00)
//   const [currentHour, currentMinute] = currentTime.split(':').map(Number);
//   const currentTimeMinutes = currentHour * 60 + currentMinute;
//   const cutoffTimeMinutes = 18 * 60; // 6:00 PM = 18:00 in 24hr format

//   // ✅ NEW: Also mark TODAY's records as incomplete if it's past 6 PM and no clock-out
//   if (currentTimeMinutes >= cutoffTimeMinutes) {
//     console.log('⏰ Past 6:00 PM - checking today\'s incomplete records');

//     const { data: todayIncomplete, error: todayError } = await supabase
//       .from('attendance_records')
//       .select('*')
//       .eq('date', today)
//       .not('clock_in', 'is', null)
//       .is('clock_out', null)
//       .neq('status', 'incomplete');

//     if (!todayError && todayIncomplete && todayIncomplete.length > 0) {
//       console.log(`⚠️ Marking ${todayIncomplete.length} TODAY's records as incomplete (past 6 PM)`);

//       for (const record of todayIncomplete) {
//         await supabase
//           .from('attendance_records')
//           .update({
//             status: 'incomplete',
//             notes: (record.notes || '') + `\n⚠️ WARNING: Did not clock out by 6:00 PM. Please contact HR to correct this record.`,
//             updated_at: new Date().toISOString(),
//           })
//           .eq('id', record.id);
//       }
//     }
//   }

//   // ✅ EXISTING: Find all records BEFORE today with clock_in but no clock_out
//   const { data: pastIncomplete, error: fetchError } = await supabase
//     .from('attendance_records')
//     .select('*')
//     .lt('date', today) // Before today
//     .not('clock_in', 'is', null)
//     .is('clock_out', null)
//     .neq('status', 'incomplete'); // Not already marked

//   if (fetchError) {
//     console.error('Error fetching incomplete records:', fetchError);
//     return;
//   }

//   if (!pastIncomplete || pastIncomplete.length === 0) {
//     return;
//   }

//   console.log(`⚠️ Marking ${pastIncomplete.length} PAST records as incomplete`);

//   // Update all past incomplete records
//   for (const record of pastIncomplete) {
//     await supabase
//       .from('attendance_records')
//       .update({
//         status: 'incomplete',
//         notes: (record.notes || '') + '\n⚠️ WARNING: Did not clock out. Please contact HR to correct this record.',
//         updated_at: new Date().toISOString(),
//       })
//       .eq('id', record.id);
//   }
// }

// GET handler
router.get("/", async (req: Request, res: Response) => {
  try {
    const supabase = req.supabase!;
    const user = req.user!;

    const { data: profile, error: profileError } = await supabase
      .from("profiles")
      .select("role, additional_roles, permissions")
      .eq("id", user.id)
      .single();
    if (profileError) {
      console.error("Profile error:", profileError);
      return res.status(500).json({ error: "Failed to fetch user profile" });
    }

    const action = req.query.action as string | undefined;

    if (action === "daily-pin") {
      // ✅ Multi-role check, or an individually granted attendance.manage permission
      if (!hasAnyServerRole(profile, ["admin", "hr"]) && !hasProfilePermission(profile, "attendance.manage")) {
        return res.status(403).json({ error: "Forbidden. Only admin and HR can view daily PIN." });
      }

      const today = getCurrentDate();
      const { data: existingPin } = await supabase
        .from("daily_attendance_pins")
        .select("*")
        .eq("date", today)
        .single();

      if (existingPin) {
        return res.json({ success: true, data: existingPin });
      }

      const newPin = generateRandomPIN();
      const expiresAt = today + "T23:59:59Z";

      const { data: createdPin, error: pinError } = await supabase
        .from("daily_attendance_pins")
        .insert({
          pin_code: newPin,
          date: today,
          expires_at: expiresAt,
          created_by: user.id,
        })
        .select()
        .single();

      if (pinError) {
        console.error("PIN creation error:", pinError);
        throw pinError;
      }

      return res.json({ success: true, data: createdPin, message: "New daily PIN generated" });
    }

    // ✅ NEW: Check and mark incomplete records before fetching
    // await markIncompleteRecords(supabase);

    // Attendance records fetch with pagination
    const employeeId = req.query.employeeId as string | undefined;
    const startDate = req.query.startDate as string | undefined;
    const endDate = req.query.endDate as string | undefined;
    const status = req.query.status as string | undefined; // ✅ NEW
    const page = Number((req.query.page as string) || "1");
    const pageSize = Number((req.query.pageSize as string) || "10");
    const from = (page - 1) * pageSize;
    const to = from + pageSize - 1;

    console.log(`GET /api/attendance params: startDate=${startDate}, endDate=${endDate}, status=${status}, page=${page}`);

    // ✅ Multi-role check: only filter to own records if NOT admin/HR (in any role),
    // or an individually granted attendance.manage permission
    const isPrivilegedUser = hasAnyServerRole(profile, ["admin", "hr"]) || hasProfilePermission(profile, "attendance.manage");

    // Determine if this is a "today only" query (same start and end date = today)
    const today = getCurrentDate();
    const isTodayOnly = startDate === today && endDate === today && isPrivilegedUser && !employeeId;

    let query = supabase
      .from("attendance_records")
      .select(
        `*, employee:profiles!attendance_records_employee_id_fkey(id, full_name, email, role, department, position, avatar_url, is_active, deleted_at)`,
        { count: "exact" }
      )
      .order("date", { ascending: false });

    if (!isPrivilegedUser) {
      // Non-privileged users only see their own records
      query = query.eq("employee_id", user.id);
    } else if (employeeId) {
      // Admin/HR can filter by specific employee if provided
      query = query.eq("employee_id", employeeId);
    }

    // ✅ Status Filter
    if (status && status !== "all") {
      query = query.eq("status", status);
    }

    if (startDate && endDate) {
      query = query.gte("date", startDate).lte("date", endDate);
    } else if (startDate) {
      query = query.gte("date", startDate);
    } else if (endDate) {
      query = query.lte("date", endDate);
    } else {
      // No date filters -> Fetch all (paginated)
      query = query.range(from, to);
    }

    const { data: records, count, error: fetchError } = await query;
    if (fetchError) {
      console.error("Fetch records error:", fetchError);
      throw fetchError;
    }

    // ✅ Filter out records for soft-deleted employees where record date > deleted_at
    let filteredRecords = (records || []).filter(record => {
      const employee = record.employee;
      if (!employee) return true; // Keep records without employee data

      // If employee is soft-deleted, only show records from before their deletion
      if (employee.deleted_at) {
        const recordDate = new Date(record.date);
        const deletedAt = new Date(employee.deleted_at);
        // Compare dates only (not time)
        const recordDateOnly = new Date(recordDate.getFullYear(), recordDate.getMonth(), recordDate.getDate());
        const deletedDateOnly = new Date(deletedAt.getFullYear(), deletedAt.getMonth(), deletedAt.getDate());
        return recordDateOnly <= deletedDateOnly;
      }

      return true;
    });

    // ✅ Exclude admin records from the list
    filteredRecords = filteredRecords.filter(record => {
      const employee = record.employee;
      if (!employee) return true;
      return employee.role !== 'admin';
    });

    // ✅ For "Today" view: Add absent entries for employees who haven't clocked in
    if (isTodayOnly && status !== 'absent') {
      // Only do this if not specifically filtering for a status

      // Fetch all active non-admin employees
      const { data: allEmployees } = await supabase
        .from("profiles")
        .select("id, full_name, email, role, department, position, avatar_url, is_active, deleted_at")
        .eq("is_active", true)
        .neq("role", "admin");

      if (allEmployees) {
        // Get IDs of employees who already have records today
        const employeesWithRecords = new Set(filteredRecords.map(r => r.employee_id));

        // Add absent entries for employees without records
        for (const emp of allEmployees) {
          if (!employeesWithRecords.has(emp.id)) {
            // Create a virtual "absent" record for display
            filteredRecords.push({
              id: `absent-${emp.id}-${today}`,
              employee_id: emp.id,
              date: today,
              clock_in: null,
              clock_out: null,
              total_hours: 0,
              status: 'absent',
              approved: false,
              notes: null,
              pin_verified: false,
              verified_at: null,
              reason: null,
              created_at: new Date().toISOString(),
              updated_at: new Date().toISOString(),
              employee: emp,
            });
          }
        }
      }
    }

    // ✅ If filtering specifically for "absent" status on today
    if (status === 'absent' && startDate === today && endDate === today && isPrivilegedUser) {
      // Fetch all active non-admin employees
      const { data: allEmployees } = await supabase
        .from("profiles")
        .select("id, full_name, email, role, department, position, avatar_url, is_active, deleted_at")
        .eq("is_active", true)
        .neq("role", "admin");

      if (allEmployees) {
        // Get IDs of employees who have records today (any status)
        const { data: todayRecords } = await supabase
          .from("attendance_records")
          .select("employee_id")
          .eq("date", today);

        const employeesWithRecords = new Set((todayRecords || []).map(r => r.employee_id));

        // Only show truly absent employees
        filteredRecords = allEmployees
          .filter(emp => !employeesWithRecords.has(emp.id))
          .map(emp => ({
            id: `absent-${emp.id}-${today}`,
            employee_id: emp.id,
            date: today,
            clock_in: null,
            clock_out: null,
            total_hours: 0,
            status: 'absent',
            approved: false,
            notes: null,
            pin_verified: false,
            verified_at: null,
            reason: null,
            created_at: new Date().toISOString(),
            updated_at: new Date().toISOString(),
            employee: emp,
          }));
      }
    }

    // ✅ NEW: Check if current user has incomplete records and warn them
    const hasIncomplete = filteredRecords?.some(
      r => r.employee_id === user.id && r.status === 'incomplete'
    );

    return res.json({
      success: true,
      data: filteredRecords || [],
      count: filteredRecords?.length ?? 0,
      page,
      pageSize,
      hasIncompleteRecords: hasIncomplete, // ✅ Flag for frontend
    });
  } catch (error) {
    console.error("Error fetching attendance:", error);
    return res.status(500).json({ error: "Failed to fetch attendance records" });
  }
});

// POST - Clock In or Clock Out
router.post("/", async (req: Request, res: Response) => {
  try {
    const supabase = req.supabase!;
    const user = req.user!;

    const body = req.body;
    const { action, pin_code } = body;

    const today = getCurrentDate();     // Africa/Cairo "yyyy-MM-dd"
    const currentTime = getCurrentTime(); // Africa/Cairo "HH:mm:ss"

    // Fetch user role once for bypass
    const { data: profile, error: profileErr } = await supabase
      .from("profiles")
      .select("role, full_name")
      .eq("id", user.id)
      .single();
    if (profileErr) {
      return res.status(500).json({ error: "Failed to fetch user profile" });
    }
    // ✅ Multi-role privilege check
    const isPrivileged = hasAnyServerRole(profile, ["admin", "hr"]);

    // ========== CLOCK IN ==========
    if (action === "clock-in") {
      // 1) Policy checks for non-privileged users (before PIN)
      if (!isPrivileged) {
        // prior-day incomplete
        const { data: incompletePrior, error: incErr } = await supabase
          .from("attendance_records")
          .select("date")
          .eq("employee_id", user.id)
          .eq("status", "incomplete")
          .lt("date", today)
          .limit(1);
        if (incErr) {
          return res.status(500).json({
            error: true,
            code: "CHECK_FAILED",
            title: "Please try again",
            message: "Couldn’t check your previous attendance right now. Please try again in a moment."
          });
        }
        if (incompletePrior?.length) {
          return res.status(403).json({
            error: true,
            code: "PRIOR_DAY_INCOMPLETE",
            date: incompletePrior[0].date,
            title: "Cannot clock in yet",
            message: "Yesterday’s attendance needs a quick fix before you can clock in.",
            next_step: "Please contact HR to close your previous day record.",
            i18n: {
              ar: "هناك حضور غير مكتمل لليوم السابق، يُرجى التواصل مع قسم الموارد البشرية لإغلاقه قبل تسجيل الدخول."
            }
          });
        }

        // prior-day open (no clock-out)
        // const { data: openPrior, error: openErr } = await supabase
        //   .from("attendance_records")
        //   .select("id,date")
        //   .lt("date", today)
        //   .not("clock_in","is",null)
        //   .is("clock_out",null)
        //   .eq("employee_id", user.id)
        //   .limit(1);
        // if (openErr) {
        //   return NextResponse.json({
        //     error: true,
        //     code: "CHECK_FAILED",
        //     title: "Please try again",
        //     message: "Couldn’t check your previous attendance right now. Please try again in a moment."
        //   }, { status: 500 });
        // }
        // if (openPrior?.length) {
        //   return NextResponse.json({
        //     error: true,
        //     code: "PRIOR_DAY_OPEN",
        //     date: openPrior[0].date,
        //     title: "Finish previous day first",
        //     message: "There’s an earlier day without a clock-out. Please contact HR to close it before clocking in.",
        //     i18n: {
        //       ar: "يوجد يوم سابق بدون وقت خروج. يُرجى التواصل مع قسم الموارد البشرية لإغلاقه قبل تسجيل الدخول."
        //     }
        //   }, { status: 403 });
        // }
      }

      // 2) PIN only after policy checks (or always required for all roles if that’s your policy)
      if (!pin_code) {
        return res.status(400).json({
          error: true,
          code: "PIN_REQUIRED",
          title: "PIN required",
          message: "Enter today’s PIN to clock in."
        });
      }

      const { data: dailyPin, error: pinError } = await supabase
        .from("daily_attendance_pins")
        .select("*")
        .eq("date", today)
        .single();
      if (pinError || !dailyPin) {
        return res.status(404).json({
          error: true,
          code: "PIN_MISSING",
          title: "PIN not available",
          message: "No PIN found for today. Please contact an admin."
        });
      }
      if (dailyPin.pin_code !== pin_code) {
        return res.status(403).json({
          error: true,
          code: "PIN_INVALID",
          title: "Invalid PIN",
          message: "The PIN you entered is incorrect. Please try again."
        });
      }

      // 3) Already clocked in today?
      const { data: existing } = await supabase
        .from("attendance_records")
        .select("*")
        .eq("employee_id", user.id)
        .eq("date", today)
        .single();
      if (existing) {
        return res.status(400).json({
          error: true,
          code: "ALREADY_CLOCKED_IN",
          title: "Already clocked in",
          message: "You have already clocked in today."
        });
      }

      // Determine initial status from clock-in time
      const status = determineStatus(currentTime);

      // Create attendance record
      const { data: newRecord, error: insertError } = await supabase
        .from("attendance_records")
        .insert({
          employee_id: user.id,
          date: today,
          clock_in: currentTime,
          status,
          pin_verified: true,
          verified_at: new Date().toISOString(),
          approved: true,
          total_hours: 0,
        })
        .select(`
          *,
          employee:profiles!attendance_records_employee_id_fkey(
            id, full_name, email
          )
        `)
        .single();
      if (insertError) {
        throw insertError;
      }

      // 4) Auto-Start Task Timers
      // If user has any task in 'in_progress', resume the timer automatically.
      const { data: activeTasks } = await supabase
        .from("tasks")
        .select("id")
        .eq("status", "in_progress")
        .contains("assigned_to", [user.id]); // Logic: If assigned to me and in progress

      if (activeTasks && activeTasks.length > 0) {
        // Technically they should probably only have one active task, but if multiple, start them.
        // Or maybe just the most recently updated one?
        // For simplicity and to ensure nothing is missed, we start all 'in_progress' tasks assigned to them.
        for (const task of activeTasks) {
          await timerService.startTimer(supabase, task.id, user.id);
        }
      }

      // Notify Admins
      // Run in background (don't await strictly if performance matters, but here await is safer for now)
      const employeeName = profile?.full_name || user.email || "Employee";
      await notifyAdmins({
        type: "attendance",
        title: "Clock In",
        message: `${employeeName} clocked in at ${formatTo12Hour(currentTime)}`,
        link: `/dashboard/attendance?employeeId=${user.id}&date=${today}`,
        actorId: user.id,
      });

      return res.json({
        success: true,
        message: "Clocked in successfully",
        data: newRecord,
      });
    }

    // ========== CLOCK OUT ==========
    if (action === "clock-out") {
      const { data: record, error: recordError } = await supabase
        .from("attendance_records")
        .select("*")
        .eq("employee_id", user.id)
        .eq("date", today)
        .single();
      if (recordError || !record) {
        return res.status(404).json({ error: "No clock-in record found for today. Please clock in first." });
      }
      if (record.clock_out) {
        return res.status(400).json({ error: "You have already clocked out today" });
      }

      const totalHours = calculateTotalHours(record.clock_in!, currentTime);
      const finalStatus = determineStatus(record.clock_in!, totalHours);

      const { data: updatedRecord, error: updateError } = await supabase
        .from("attendance_records")
        .update({
          clock_out: currentTime,
          total_hours: totalHours,
          status: finalStatus,
          updated_at: new Date().toISOString(),
        })
        .eq("id", record.id)
        .select(`
          *,
          employee:profiles!attendance_records_employee_id_fkey(
            id, full_name, email
          )
        `)
        .single();
      if (updateError) {
        throw updateError;
      }

      // ✅ Stop any active task timers for this user
      const { data: activeSessions } = await supabase
        .from("task_work_sessions")
        .select("id, task_id, start_time")
        .eq("user_id", user.id)
        .is("end_time", null);

      if (activeSessions && activeSessions.length > 0) {
        for (const session of activeSessions) {
          const now = new Date().toISOString();
          const startTime = new Date(session.start_time).getTime();
          const endTime = new Date(now).getTime();
          const durationSeconds = (endTime - startTime) / 1000;

          // 1. Close session
          await supabase
            .from("task_work_sessions")
            .update({ end_time: now, duration_seconds: durationSeconds })
            .eq("id", session.id);

          // 2. Update Task Total
          // We fetch task first ensuring we have latest total
          const { data: task } = await supabase.from("tasks").select("total_time_spent").eq("id", session.task_id).single();
          if (task) {
            const newTotal = (task.total_time_spent || 0) + durationSeconds;
            await supabase.from("tasks").update({ total_time_spent: newTotal }).eq("id", session.task_id);
          }
        }
      }

      // Notify Admins
      const employeeName = profile?.full_name || user.email || "Employee";
      await notifyAdmins({
        type: "attendance",
        title: "Clock Out",
        message: `${employeeName} clocked out at ${formatTo12Hour(currentTime)}`,
        link: `/dashboard/attendance?employeeId=${user.id}&date=${today}`,
        actorId: user.id,
      });

      return res.json({
        success: true,
        message: "Clocked out successfully",
        data: updatedRecord,
      });
    }

    return res.status(400).json({ error: "Invalid action. Use 'clock-in' or 'clock-out'" });
  } catch (error) {
    console.error("Error processing attendance:", error);
    return res.status(500).json({ error: "Failed to process attendance" });
  }
});

// PATCH and DELETE handlers remain the same...

// ===========================================
// PATCH - Update Attendance (Admin/HR only)
// ===========================================
router.patch("/", async (req: Request, res: Response) => {
  try {
    const supabase = req.supabase!;
    const user = req.user!;

    const { data: profile } = await supabase
      .from("profiles")
      .select("role, additional_roles, permissions")
      .eq("id", user.id)
      .single();

    // ✅ Multi-role check, or an individually granted attendance.manage permission
    if (!hasAnyServerRole(profile, ["admin", "hr"]) && !hasProfilePermission(profile, "attendance.manage")) {
      return res.status(403).json({ error: "Forbidden. Only admin/HR can update attendance." });
    }

    const body = req.body;
    const { attendanceId, clock_in, clock_out, status, notes, approved } = body;

    if (!attendanceId) {
      return res.status(400).json({ error: "Attendance ID is required" });
    }

    interface UpdateData {
      updated_at: string;
      clock_in?: string;
      clock_out?: string;
      status?: string;
      notes?: string | null;
      approved?: boolean;
      total_hours?: number;
    }

    const updateData: UpdateData = {
      updated_at: new Date().toISOString(),
    };

    if (clock_in) updateData.clock_in = clock_in;
    if (clock_out) updateData.clock_out = clock_out;
    if (status) updateData.status = status;
    if (notes !== undefined) updateData.notes = notes;
    if (approved !== undefined) updateData.approved = approved;

    if (clock_in && clock_out) {
      updateData.total_hours = calculateTotalHours(clock_in, clock_out);
    }

    const { data: updated, error: updateError } = await supabase
      .from("attendance_records")
      .update(updateData)
      .eq("id", attendanceId)
      .select(`
        *,
        employee:profiles!attendance_records_employee_id_fkey(
          id,
          full_name,
          email
        )
      `)
      .single();

    if (updateError) throw updateError;

    return res.json({
      success: true,
      message: "Attendance updated successfully",
      data: updated,
    });
  } catch (error) {
    console.error("Error updating attendance:", error);
    return res.status(500).json({ error: "Failed to update attendance" });
  }
});

// ===========================================
// DELETE - Delete Attendance OR Regenerate PIN (Admin only)
// ===========================================
router.delete("/", async (req: Request, res: Response) => {
  try {
    const supabase = req.supabase!;
    const user = req.user!;

    const { data: profile } = await supabase
      .from("profiles")
      .select("role, additional_roles, permissions")
      .eq("id", user.id)
      .single();

    // ✅ Multi-role check for admin, or an individually granted attendance.manage permission
    if (!isServerAdmin(profile) && !hasProfilePermission(profile, "attendance.manage")) {
      return res.status(403).json({ error: "Forbidden. Only admin can perform this action." });
    }

    const action = req.query.action as string | undefined;
    const attendanceId = req.query.attendanceId as string | undefined;

    // ===== REGENERATE PIN =====
    if (action === "regenerate-pin") {
      const today = getCurrentDate();
      const newPin = generateRandomPIN();
      const expiresAt = today + "T23:59:59Z";


      console.log("Regenerating PIN for date:", today);
      console.log("New PIN:", newPin);

      const { data: updatedPin, error: upsertError } = await supabase
        .from("daily_attendance_pins")
        .upsert(
          {
            pin_code: newPin,
            date: today,
            expires_at: expiresAt,
            created_by: user.id,
          },
          {
            onConflict: "date",
          }
        )
        .select()
        .single();

      if (upsertError) {
        console.error("PIN upsert error:", upsertError);
        return res.status(500).json({ error: `Failed to regenerate PIN: ${upsertError.message}` });
      }

      console.log("PIN regenerated successfully:", updatedPin);

      return res.json({
        success: true,
        data: updatedPin,
        message: "PIN regenerated successfully",
      });
    }

    // ===== DELETE ATTENDANCE RECORD =====
    if (!attendanceId) {
      return res.status(400).json({ error: "Attendance ID or action required" });
    }

    const { error: deleteError } = await supabase
      .from("attendance_records")
      .delete()
      .eq("id", attendanceId);

    if (deleteError) {
      console.error("Delete attendance error:", deleteError);
      throw deleteError;
    }

    return res.json({
      success: true,
      message: "Attendance record deleted successfully",
    });
  } catch (error) {
    console.error("Error in DELETE handler:", error);
    const errorMessage = error instanceof Error ? error.message : "Failed to process request";
    return res.status(500).json({ error: errorMessage });
  }
});

export default router;
