import { supabaseAdmin } from "./supabase.js";

export interface NotificationPayload {
  userIds: string[];
  type: string;
  title: string;
  message: string;
  link?: string;
  actorId?: string; // ID of the person who triggered the notification
}

/**
 * Send an Expo push notification to a set of users (so notifications arrive
 * even when the mobile app is closed). Reads device tokens from `push_tokens`
 * and posts to Expo's push service. Best-effort: never throws.
 */
export async function sendExpoPush(
  userIds: string[],
  title: string,
  body: string,
  data?: Record<string, unknown>
) {
  try {
    if (!userIds.length) return;
    const { data: rows } = await supabaseAdmin
      .from("push_tokens")
      .select("token")
      .in("user_id", userIds);

    const tokens = [...new Set((rows || []).map((r) => r.token).filter(Boolean))];
    if (tokens.length === 0) return;

    const messages = tokens.map((to) => ({ to, title, body, sound: "default", data: data || {} }));
    // Expo accepts up to 100 messages per request.
    for (let i = 0; i < messages.length; i += 100) {
      await fetch("https://exp.host/--/api/v2/push/send", {
        method: "POST",
        headers: { "Content-Type": "application/json", Accept: "application/json" },
        body: JSON.stringify(messages.slice(i, i + 100)),
      }).catch((e) => console.error("Expo push error:", e));
    }
  } catch (e) {
    console.error("sendExpoPush failed:", e);
  }
}

export async function createNotifications({
  userIds,
  type,
  title,
  message,
  link,
  actorId,
  skipPush = false,
}: NotificationPayload & { skipPush?: boolean }) {
  if (!userIds.length) return;

  const notifications = userIds.map((userId) => ({
    user_id: userId,
    type,
    title,
    message,
    link,
    is_read: false,
    actor_id: actorId || null,
  }));

  const { error } = await supabaseAdmin.from("notifications").insert(notifications);

  if (error) {
    console.error("Error creating notifications:", error);
  }

  // NOTE: Do NOT push here. The `send_push_on_notification` DB trigger fires on
  // every notifications insert and sends the Expo push. Pushing here too made
  // every notification (clock-in/out, etc.) arrive TWICE. `skipPush` is kept for
  // caller compatibility but no longer changes behaviour.
  void skipPush;
}

export async function notifyAdmins({
  type,
  title,
  message,
  link,
  actorId,
}: Omit<NotificationPayload, "userIds">) {
  const { data: admins, error } = await supabaseAdmin
    .from("profiles")
    .select("id")
    .in("role", ["admin", "hr", "manager"]); // Notify Admin, HR, Managers

  if (error) {
    console.error("Error fetching admins for notification:", error);
    return;
  }

  if (!admins || admins.length === 0) return;

  const adminIds = admins.map((a) => a.id);

  await createNotifications({ userIds: adminIds, type, title, message, link, actorId });
}
