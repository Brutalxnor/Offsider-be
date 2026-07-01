import { SupabaseClient } from "@supabase/supabase-js";

export const timerService = {
    /**
     * Start a timer for a specific task and user.
     * If a timer is already running for this user+task, it does nothing.
     */
    async startTimer(supabase: SupabaseClient, taskId: string, userId: string) {
        const now = new Date().toISOString();

        // 1. Check if already running for this user & task
        const { data: activeSession } = await supabase
            .from("task_work_sessions")
            .select("id")
            .eq("task_id", taskId)
            .eq("user_id", userId)
            .is("end_time", null)
            .single();

        if (activeSession) {
            return { success: false, message: "Timer already running" };
        }

        // 2. Start new session
        const { data: newSession, error } = await supabase
            .from("task_work_sessions")
            .insert({
                task_id: taskId,
                user_id: userId,
                start_time: now,
            })
            .select()
            .single();

        if (error) throw error;
        return { success: true, session: newSession };
    },

    /**
     * Stop the active timer for a specific task and user.
     * Updates the session with end_time and increments the task's total_time_spent.
     */
    async stopTimer(supabase: SupabaseClient, taskId: string, userId: string) {
        const now = new Date().toISOString();

        // 1. Find active session
        const { data: activeSession } = await supabase
            .from("task_work_sessions")
            .select("id, start_time")
            .eq("task_id", taskId)
            .eq("user_id", userId)
            .is("end_time", null)
            .single();

        if (!activeSession) {
            return { success: false, message: "No active timer found to stop" };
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
                duration_seconds: durationSeconds,
            })
            .eq("id", activeSession.id);

        if (updateErr) throw updateErr;

        // 4. Update Task total time (increment)
        const { data: task, error: taskErr } = await supabase
            .from("tasks")
            .select("total_time_spent")
            .eq("id", taskId)
            .single();

        if (!taskErr) {
            const newTotal = (task.total_time_spent || 0) + durationSeconds;
            await supabase
                .from("tasks")
                .update({ total_time_spent: newTotal })
                .eq("id", taskId);
        }

        return { success: true, message: "Timer stopped", duration: durationSeconds };
    },
};
