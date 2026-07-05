import { Router, type Request, type Response } from "express";
import { requireAuth } from "../middleware/auth.js";
import { supabaseAdmin } from "../lib/supabase.js";
import { timerService } from "../lib/timerService.js";
import { notifyAdmins, createNotifications } from "../lib/notificationService.js";
import { buildTaskUpdatePush } from "../lib/pushService.js";

const router = Router();

// All task routes require an authenticated user.
router.use(requireAuth);

function hasPermission(user: Request["user"], key: string): boolean {
  const permissions: string[] = user?.user_metadata?.permissions || [];
  return permissions.includes(key);
}

const TASK_ROLES = ["engineer", "team_leader", "manager", "admin", "graphic_designer", "strategist", "media_buyer"];
const TASK_PERMISSIONS = ["projects.view", "projects.manage", "tasks.manage"];

// GET /api/tasks  — list tasks (role-scoped, filtered)
router.get("/", async (req: Request, res: Response) => {
  try {
    const supabase = req.supabase!;
    const user = req.user!;

    const userRole = user.user_metadata?.role;

    if (!TASK_ROLES.includes(userRole) && !TASK_PERMISSIONS.some((p) => hasPermission(user, p))) {
      return res.status(403).json({ error: "Access denied" });
    }

    const projectId = req.query.projectId as string | undefined;
    const isGeneral = (req.query.isGeneral as string | undefined) === "true"; // ✅ New filter
    const createdByRole = req.query.createdByRole as string | undefined; // ✅ Filter by Creator Filter
    const limit = parseInt((req.query.limit as string) || "0", 10);
    const status = req.query.status as string | undefined; // 'todo', 'in_progress', etc.
    const priority = req.query.priority as string | undefined;
    const countOnly = (req.query.count as string | undefined) === "true";

    // Admin ops (isGeneral) bypass RLS — use service-role client so all tasks are visible.
    const queryClient = isGeneral ? supabaseAdmin : supabase;

    // Build Query
    let query;

    if (countOnly) {
      query = queryClient
        .from("tasks")
        .select("*", { count: 'exact', head: true });
    } else {
      query = queryClient
        .from("tasks")
        .select(`
            *,
            created_by_profile:profiles!tasks_created_by_fkey(id, full_name, role, avatar_url),
            project:projects(id, name, photo_url, project_type)
          `)
        .order("created_at", { ascending: false });
    }

    // Apply Filters
    if (projectId) {
      query = query.eq("project_id", projectId);
    } else if (isGeneral) {
      query = query.is("project_id", null);
    }

    // Filter by creator role: fetch all matching creator IDs first, then filter tasks
    if (createdByRole) {
      // "admin" on the frontend means admin-level users — includes both "admin" and "manager" roles
      const rolesToMatch = createdByRole === "admin"
        ? ["admin", "manager"]
        : [createdByRole];

      const { data: creators, error: creatorsError } = await supabaseAdmin
        .from("profiles")
        .select("id")
        .in("role", rolesToMatch);

      if (creatorsError) {
        console.error("Error fetching creators:", creatorsError);
        return res.status(500).json({ error: creatorsError.message });
      }

      const creatorIds = (creators || []).map((c: { id: string }) => c.id);

      if (creatorIds.length === 0) {
        return res.json({ success: true, tasks: [] });
      }

      query = query.in("created_by", creatorIds);
    }

    if (priority) query = query.eq("priority", priority);

    // Handle special status filter for "active" tasks
    if (status === 'active') {
      query = query.in('status', ['todo', 'in_progress']);
    } else if (status) {
      query = query.eq("status", status);
    }

    // Apply Limit
    if (limit > 0 && !countOnly) {
      query = query.limit(limit);
    }

    // Execute Query
    if (countOnly) {
      const { count, error } = await query;
      if (error) throw error;
      return res.json({ success: true, count });
    }

    const { data: tasks, error } = await query;

    if (error) {
      console.error("Error fetching tasks:", error);
      return res.status(500).json({ error: error.message });
    }

    // Bulk fetch assigned users optimization
    const allAssignedIds = Array.from(new Set(
      tasks
        .flatMap((t: any) => t.assigned_to || [])
        .filter((id: any) => id) // remove nulls
    ));

    const userMap = new Map();
    if (allAssignedIds.length > 0) {
      const { data: users } = await supabase
        .from("profiles")
        .select("id, full_name, role, avatar_url")
        .in("id", allAssignedIds);

      users?.forEach((u: any) => userMap.set(u.id, u));
    }

    const tasksWithAssignedUsers = tasks.map((task: any) => {
      const assignedUsers = task.assigned_to
        ? task.assigned_to.map((id: string) => userMap.get(id)).filter(Boolean)
        : [];

      return {
        ...task,
        assigned_users: assignedUsers
      };
    });

    return res.json({ success: true, tasks: tasksWithAssignedUsers });
  } catch (error) {
    console.error("Error in GET /api/tasks:", error);
    return res.status(500).json({ error: "Internal server error" });
  }
});

// POST /api/tasks  — create a task
router.post("/", async (req: Request, res: Response) => {
  try {
    const supabase = req.supabase!;
    const user = req.user!;

    // ✅ Fetch User Role
    const { data: profile } = await supabase
      .from("profiles")
      .select("role, permissions")
      .eq("id", user.id)
      .single();

    const userRole = profile?.role || "engineer";
    const profilePermissions: string[] = profile?.permissions || [];

    if (
      !TASK_ROLES.includes(userRole) &&
      !TASK_PERMISSIONS.some((p) => profilePermissions.includes(p))
    ) {
      return res.status(403).json({ error: "Access denied" });
    }

    const body = req.body;
    const {
      title,
      description,
      assigned_to,
      priority,
      due_date,
      tags,
      project_id,
      story_points = 1, // Default to 1
      estimated_hours, // ✅ Added
      attachments, // ✅ Added
    } = body;

    if (!title) {
      return res.status(400).json({ error: "Title is required" });
    }

    // ✅ Verification Logic
    // Engineers: Auto-verify if <= 3 points. High points require verification.
    // Managers/Admins: Always verified.
    let is_verified = true;
    if ((userRole === "engineer" || userRole === "graphic_designer" || userRole === "strategist" || userRole === "media_buyer") && story_points > 3) {
      is_verified = false;
    }

    // Set verified metadata if auto-verified
    const verified_at = is_verified ? new Date().toISOString() : null;
    const verified_by = is_verified ? user.id : null;

    const { data: task, error } = await supabase
      .from("tasks")
      .insert({
        title,
        description,
        status: "todo",
        created_by: user.id,
        assigned_to: assigned_to || [],
        priority: priority || "medium",
        due_date: due_date || null,
        tags: tags || [],
        project_id: project_id || null,
        story_points,
        estimated_hours: estimated_hours || 0, // ✅ Save estimated hours
        attachments: attachments || [], // ✅ Save attachments
        is_verified,
        verified_at,
        verified_by,
      })
      .select()
      .single();

    if (error) {
      console.error("Error creating task:", error);
      return res.status(500).json({ error: error.message });
    }

    // Log history
    await supabase.from("task_history").insert({
      task_id: task.id,
      changed_by: user.id,
      from_status: null,
      to_status: "todo",
      notes: `Task created with ${story_points} points (${is_verified ? "Verified" : "Unverified"})`,
    });

    // Touch parent project updated_at
    let projectName = "";
    if (project_id) {
      const { data: proj } = await supabase.from("projects").select("name").eq("id", project_id).single();
      if (proj) {
        projectName = proj.name;
        await supabase.from("projects").update({ updated_at: new Date().toISOString() }).eq("id", project_id);
      }
    }

    // Notify Admins — title = task name for admin ops; generic for project tasks
    const creatorName = user.user_metadata?.full_name || user.email || "User";
    const projectContext = projectName ? ` in project "${projectName}"` : "";
    const isAdminOps = !project_id;

    await notifyAdmins({
      type: "task_update",
      title: title as string,                     // ✅ title = the task's own name (always)
      message: isAdminOps
        ? `Created by: ${creatorName}`
        : `${creatorName} created a new task: "${title}"${projectContext}`,
      link: `/(dashboard)/tasks`,
      actorId: user.id,
    });

    // Notify assigned users
    if (assigned_to && assigned_to.length > 0) {
      const notifiedUsers = assigned_to.filter((id: string) => id !== user.id);
      if (notifiedUsers.length > 0) {
          await createNotifications({
              userIds: notifiedUsers,
              type: "task_assigned",
              title: "New Task Assigned",
              message: `${creatorName} assigned you to a new task: "${title}"${projectContext}`,
              link: `/dashboard/tasks`,
              actorId: user.id
          });
      }
    }

    return res.json({ success: true, task });
  } catch (error) {
    console.error("Error in POST /api/tasks:", error);
    return res.status(500).json({ error: "Internal server error" });
  }
});

// PATCH /api/tasks  — update a task
router.patch("/", async (req: Request, res: Response) => {
  try {
    const supabase = req.supabase!;
    const user = req.user!;

    // ✅ Fetch User Role
    const { data: profile } = await supabase
      .from("profiles")
      .select("role, permissions")
      .eq("id", user.id)
      .single();

    const userRole = profile?.role || "engineer";
    const profilePermissions: string[] = profile?.permissions || [];

    const body = req.body;
    const {
      taskId,
      status,
      assigned_to,
      priority,
      title,
      description,
      due_date,
      estimated_hours, // ✅ Added
      attachments, // ✅ Added
      // ✅ Verification Update
      verifyTask
    } = body;

    if (!taskId) {
      return res.status(400).json({ error: "Task ID required" });
    }

    // Get current task to log history + build push diff
    const { data: currentTask } = await supabase
      .from("tasks")
      .select("status, is_verified, story_points, project_id, assigned_to, title, priority, due_date, description")
      .eq("id", taskId)
      .single();

    // ✅ Fixed type
    const updateData: {
      updated_at: string;
      status?: string;
      assigned_to?: string[];
      priority?: string;
      title?: string;
      description?: string | null;
      due_date?: string | null;
      estimated_hours?: number; // ✅ Added type
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      attachments?: any[]; // ✅ Added type
      is_verified?: boolean;
      verified_at?: string;
      verified_by?: string;
    } = {
      updated_at: new Date().toISOString(),
    };

    if (status) updateData.status = status;
    if (assigned_to !== undefined) updateData.assigned_to = assigned_to;
    if (priority) updateData.priority = priority;
    if (title) updateData.title = title;
    if (description !== undefined) updateData.description = description;
    if (due_date !== undefined) updateData.due_date = due_date;
    if (estimated_hours !== undefined) updateData.estimated_hours = estimated_hours; // ✅ Added update logic
    if (attachments !== undefined) updateData.attachments = attachments; // ✅ Added update logic

    // ✅ Handle Verification Request
    if (verifyTask) {
      // Only Admins/Managers/Leaders (or tasks.manage permission) can verify
      const canVerify = ["admin", "manager", "team_leader"].includes(userRole) || profilePermissions.includes("tasks.manage");
      if (!canVerify) {
        return res.status(403).json({ error: "Permission denied to verify tasks" });
      }

      updateData.is_verified = true;
      // Only set verified_at/by if not already set (or if we want to overwrite who verified it)
      updateData.verified_at = new Date().toISOString();
      updateData.verified_by = user.id;
    }

    const { data: task, error } = await supabase
      .from("tasks")
      .update(updateData)
      .eq("id", taskId)
      .select()
      .single();

    if (error) {
      console.error("Error updating task:", error);
      return res.status(500).json({ error: error.message });
    }

    // Log history if status changed
    if (status && currentTask && currentTask.status !== status) {
      await supabase.from("task_history").insert({
        task_id: taskId,
        changed_by: user.id,
        from_status: currentTask.status,
        to_status: status,
        notes: `Status changed from ${currentTask.status} to ${status}`,
      });

      // Auto-Timer: track time for ALL assigned users, not just the one who changes status
      const allAssigned: string[] = currentTask.assigned_to?.length
        ? currentTask.assigned_to
        : [user.id]; // fallback to actor if no assignees

      if (status === "in_progress") {
        await Promise.allSettled(allAssigned.map((uid) => timerService.startTimer(supabase, taskId, uid)));
      }
      if (status === "done" || status === "todo" || status === "in_review") {
        await Promise.allSettled(allAssigned.map((uid) => timerService.stopTimer(supabase, taskId, uid)));
      }

      // Notify Admins on completion (in-app bell + push)
      if (status === "done" || status === "completed") {
        const changerName = user.user_metadata?.full_name || user.email || "Someone";
        const taskTitle = task?.title || currentTask.title || "Untitled Task";
        await notifyAdmins({
          type: "task_completed",
          title: taskTitle,                       // ✅ title = the task's own name
          message: `${changerName} marked "${taskTitle}" as done.`,
          link: "/(dashboard)/tasks",
          actorId: user.id,
        });
      }
    }

    // Log history if verified
    if (verifyTask && currentTask && !currentTask.is_verified) {
      await supabase.from("task_history").insert({
        task_id: taskId,
        changed_by: user.id,
        from_status: currentTask.status,
        to_status: currentTask.status, // Status didn't change, but verification did
        notes: `Task verified by ${user.user_metadata?.full_name || "Manager"} (Points: ${currentTask.story_points})`,
      });

      // Notify Admins about Verification
      await notifyAdmins({
        type: "task",
        title: "Task Verified",
        message: `Task points verified by ${user.user_metadata?.full_name || "Manager"}`,
        link: `/dashboard/tasks`,
        actorId: user.id,
      });
    }

    // Checking if assignment changed
    if (assigned_to && currentTask) {
        const oldAssignees = currentTask.assigned_to || [];
        const newAssignees = assigned_to;

        // Find newly added assignees
        const addedAssignees = newAssignees.filter((id: string) => !oldAssignees.includes(id) && id !== user.id);

        if (addedAssignees.length > 0) {
            const creatorName = user.user_metadata?.full_name || user.email || "User";
            await createNotifications({
                userIds: addedAssignees,
                type: "task_assigned",
                title: "Task Assigned",
                message: `${creatorName} assigned you to task: "${task.title || title}"`,
                link: `/dashboard/tasks`,
                actorId: user.id
            });
        }
    }

    // ── Push + in-app notification on any meaningful change ──────────────────
    const anyChange = status || priority || title || description !== undefined || due_date !== undefined || assigned_to;
    if (anyChange && currentTask) {
      // Base recipients: task assignees (old + new), excluding the actor
      const assigneeIds: string[] = [
        ...new Set([
          ...(task.assigned_to || []),
          ...(currentTask.assigned_to || []),
        ]),
      ].filter((id: string) => id !== user.id);

      // Admin OPS task (no project) → notify ALL admins, not just assignees
      let recipientIds = assigneeIds;
      if (!currentTask.project_id) {
        const { data: adminRows } = await supabaseAdmin
          .from("profiles")
          .select("id")
          .in("role", ["admin", "manager", "team_leader"]);
        const adminIds = (adminRows || [])
          .map((a: any) => a.id as string)
          .filter((id: string) => id !== user.id);
        recipientIds = [...new Set([...assigneeIds, ...adminIds])];
      }

      if (recipientIds.length > 0) {
        const changerName = (user.user_metadata?.full_name as string) || user.email || "Someone";
        const taskTitle = (task.title || currentTask.title || "Untitled Task") as string;

        const changes: Parameters<typeof buildTaskUpdatePush>[0]["changes"] = {};
        if (status && currentTask.status !== status)
          changes.status = { from: currentTask.status, to: status };
        if (priority && currentTask.priority !== priority)
          changes.priority = { from: currentTask.priority, to: priority };
        if (title && currentTask.title !== title)
          changes.title = { from: currentTask.title, to: title };
        if (due_date !== undefined && currentTask.due_date !== due_date)
          changes.due_date = { from: currentTask.due_date, to: due_date };
        if (description !== undefined && currentTask.description !== description)
          changes.description = true;
        if (assigned_to) {
          const old: string[] = currentTask.assigned_to || [];
          const added = (assigned_to as string[]).filter((id) => !old.includes(id) && id !== user.id);
          const removed = old.filter((id) => !(assigned_to as string[]).includes(id));
          if (added.length || removed.length) {
            const allIds = [...added, ...removed];
            const { data: profiles } = await supabaseAdmin
              .from("profiles")
              .select("id, full_name")
              .in("id", allIds);
            const nameOf = (id: string) => (profiles as any[])?.find((p) => p.id === id)?.full_name || id;
            changes.assigned_to = { added: added.map(nameOf), removed: removed.map(nameOf) };
          }
        }

        if (Object.keys(changes).length > 0) {
          const push = buildTaskUpdatePush({ taskTitle, changedBy: changerName, changes, taskId });
          // Single push source: insert the notification row (title = task name,
          // message = full diff body). The `send_push_on_notification` DB trigger
          // sends the Expo push from this row. We must NOT also call
          // sendPushToUsers here, or the push arrives TWICE.
          createNotifications({
            userIds: recipientIds,
            type: "task_update",
            title: push.title,
            message: push.body,
            link: "/(dashboard)/tasks",
            actorId: user.id,
          }).catch(() => {});
        }
      }
    }

    // Touch parent project updated_at
    if (currentTask && currentTask.project_id) {
      await supabase.from("projects").update({ updated_at: new Date().toISOString() }).eq("id", currentTask.project_id);
    } else if (!currentTask && taskId) {
      const { data: t } = await supabase.from("tasks").select("project_id").eq("id", taskId).single();
      if (t?.project_id) {
        await supabase.from("projects").update({ updated_at: new Date().toISOString() }).eq("id", t.project_id);
      }
    }

    return res.json({ success: true, task });
  } catch (error) {
    console.error("Error in PATCH /api/tasks:", error);
    return res.status(500).json({ error: "Internal server error" });
  }
});

// DELETE /api/tasks  — delete a task (admin client)
router.delete("/", async (req: Request, res: Response) => {
  try {
    const taskId = req.query.taskId as string | undefined;

    if (!taskId) {
      return res.json({ error: "TaskId is required", status: 404 });
    }

    const { error } = await supabaseAdmin
      .from("tasks")
      .delete()
      .eq("id", taskId);

    if (error) {
      return res.json({ error: error });
    }

    return res.json({ message: "Deleted successfully" });
  } catch (error) {
    console.error("Error in PATCH /api/tasks:", error);
    return res.status(500).json({ error: "Internal server error" });
  }
});

// GET /api/tasks/time-report  — per-user per-project hours report (admin/manager only)
router.get("/time-report", async (req: Request, res: Response) => {
  try {
    const user = req.user!;
    const userRole = user.user_metadata?.role;
    if (!["admin", "manager", "team_leader"].includes(userRole) && !hasPermission(user, "tasks.manage")) {
      return res.status(403).json({ error: "Access denied" });
    }

    const projectId = req.query.projectId as string | undefined;
    const fromDate = req.query.from as string | undefined;
    const toDate = req.query.to as string | undefined;

    // 1. Fetch completed work sessions
    let sessionQuery = supabaseAdmin
      .from("task_work_sessions")
      .select("id, user_id, task_id, duration_seconds, start_time")
      .not("end_time", "is", null);

    if (fromDate) sessionQuery = sessionQuery.gte("start_time", fromDate);
    if (toDate) sessionQuery = sessionQuery.lte("start_time", `${toDate}T23:59:59Z`);

    const { data: sessions, error: sessErr } = await sessionQuery;
    if (sessErr) throw sessErr;
    if (!sessions?.length) return res.json({ success: true, report: [] });

    // 2. Collect unique IDs
    const userIds = [...new Set(sessions.map((s: any) => s.user_id as string))];
    const taskIds = [...new Set(sessions.map((s: any) => s.task_id as string))];

    // 3. Fetch profiles + tasks in parallel
    const [profilesRes, tasksRes] = await Promise.all([
      supabaseAdmin.from("profiles").select("id, full_name").in("id", userIds),
      supabaseAdmin.from("tasks").select("id, project_id, project:projects(id, name)").in("id", taskIds),
    ]);

    const profileMap = new Map((profilesRes.data || []).map((p: any) => [p.id as string, p]));
    const taskMap = new Map((tasksRes.data || []).map((t: any) => [t.id as string, t]));

    // 4. Filter by projectId if requested
    const filtered = projectId
      ? sessions.filter((s: any) => (taskMap.get(s.task_id) as any)?.project_id === projectId)
      : sessions;

    // 5. Group by user + project
    const reportMap = new Map<string, any>();
    for (const session of filtered) {
      const task = taskMap.get(session.task_id) as any;
      const pid = task?.project_id || "general";
      const pName = task?.project?.name || "General / No Project";
      const key = `${session.user_id}::${pid}`;

      if (!reportMap.has(key)) {
        const profile = profileMap.get(session.user_id) as any;
        reportMap.set(key, {
          user_id: session.user_id,
          user_name: profile?.full_name || "Unknown",
          project_id: pid,
          project_name: pName,
          task_ids: new Set<string>(),
          total_seconds: 0,
        });
      }

      const entry = reportMap.get(key)!;
      entry.task_ids.add(session.task_id);
      entry.total_seconds += session.duration_seconds || 0;
    }

    const report = Array.from(reportMap.values()).map((e) => ({
      user_id: e.user_id,
      user_name: e.user_name,
      project_id: e.project_id,
      project_name: e.project_name,
      task_count: e.task_ids.size,
      total_seconds: Math.round(e.total_seconds),
      total_hours: Math.round((e.total_seconds / 3600) * 100) / 100,
    }));

    return res.json({ success: true, report });
  } catch (error) {
    console.error("Error in GET /api/tasks/time-report:", error);
    return res.status(500).json({ error: "Internal server error" });
  }
});

// POST /api/tasks/timer  — start/pause/stop a task work session
router.post("/timer", async (req: Request, res: Response) => {
    try {
        const supabase = req.supabase!;
        const user = req.user!;

        const { taskId, action, userId } = req.body; // userId optional, defaults to caller

        if (!taskId || !action) {
            return res.status(400).json({ error: "Missing taskId or action" });
        }

        // Identify target user (defaults to self)
        const targetUserId = userId || user.id;

        // Check Permissions if acting on another user's timer
        if (targetUserId !== user.id) {
            const userRole = user.user_metadata?.role;
            if (!["admin", "team_leader"].includes(userRole) && !hasPermission(user, "tasks.manage")) {
                return res.status(403).json({ error: "Permission denied. Only Admins or Team Leaders can control other users' timers." });
            }
        }

        const now = new Date().toISOString();

        if (action === "start") {
            // 1. Check if already running for this user & task
            const { data: activeSession } = await supabase
                .from("task_work_sessions")
                .select("id")
                .eq("task_id", taskId)
                .eq("user_id", targetUserId)
                .is("end_time", null)
                .single();

            if (activeSession) {
                return res.json({ message: "Timer already running" });
            }

            // 2. Start new session
            const { data: newSession, error } = await supabase
                .from("task_work_sessions")
                .insert({
                    task_id: taskId,
                    user_id: targetUserId,
                    start_time: now,
                })
                .select()
                .single();

            if (error) throw error;
            return res.json({ success: true, session: newSession });
        }

        if (action === "pause" || action === "stop") {
            // 1. Find active session
            const { data: activeSession } = await supabase
                .from("task_work_sessions")
                .select("id, start_time")
                .eq("task_id", taskId)
                .eq("user_id", targetUserId)
                .is("end_time", null)
                .single();

            if (!activeSession) {
                return res.json({ message: "No active timer found to stop" });
            }

            // 2. Calculate duration
            const startTime = new Date(activeSession.start_time).getTime();
            const endTime = new Date(now).getTime();
            const durationSeconds = (endTime - startTime) / 1000;

            // 3. Update session
            const { error: updateErr } = await supabase
                .from("task_work_sessions")
                .update({
                    end_time: now,
                    duration_seconds: durationSeconds
                })
                .eq("id", activeSession.id);

            if (updateErr) throw updateErr;

            // 4. Update Task total time (increment)
            // We need to fetch current total first or use an RPC.
            // For simplicity, we'll fetch-update here, but RPC is better for concurrency.
            // Let's rely on reliable fetch-update for now given low traffic.

            const { data: task, error: taskErr } = await supabase
                .from("tasks")
                .select("total_time_spent")
                .eq("id", taskId)
                .single();

            if (!taskErr) {
                const newTotal = (task.total_time_spent || 0) + durationSeconds;
                await supabase.from("tasks").update({ total_time_spent: newTotal }).eq("id", taskId);
            }

            return res.json({ success: true, message: "Timer stopped", duration: durationSeconds });
        }

        return res.status(400).json({ error: "Invalid action" });

    } catch (error) {
        console.error("Error in timer API:", error);
        return res.status(500).json({ error: "Internal server error" });
    }
});

export default router;
