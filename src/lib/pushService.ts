import { supabaseAdmin } from "./supabase.js";

interface PushMessage {
  title: string;
  subtitle?: string;
  body: string;
  data?: Record<string, unknown>;
  sound?: "default";
  badge?: number;
}

export async function sendPushToUsers(userIds: string[], message: PushMessage): Promise<void> {
  if (!userIds.length) return;

  const { data: rows } = await supabaseAdmin
    .from("push_tokens")
    .select("token")
    .in("user_id", userIds);

  if (!rows?.length) return;

  const messages = rows.map(({ token }: { token: string }) => ({
    to: token,
    title: message.title,
    ...(message.subtitle ? { subtitle: message.subtitle } : {}),
    body: message.body,
    data: message.data ?? {},
    sound: message.sound ?? "default",
    ...(message.badge !== undefined ? { badge: message.badge } : {}),
  }));

  try {
    await fetch("https://exp.host/--/api/v2/push/send", {
      method: "POST",
      headers: { "Content-Type": "application/json", Accept: "application/json" },
      body: JSON.stringify(messages),
    });
  } catch (err) {
    console.error("[pushService] Failed to send push:", err);
  }
}

const STATUS_LABELS: Record<string, string> = {
  todo: "To Do",
  in_progress: "In Progress",
  done: "Done",
  archived: "Archived",
};
const PRIORITY_EMOJI: Record<string, string> = {
  urgent: "🔴", high: "🟠", medium: "🔵", low: "⚪️",
};

export function buildTaskUpdatePush(opts: {
  taskTitle: string;
  changedBy: string;
  changes: {
    status?: { from: string; to: string };
    priority?: { from: string; to: string };
    due_date?: { from: string | null; to: string | null };
    assigned_to?: { added: string[]; removed: string[] };
    title?: { from: string; to: string };
    description?: boolean;
  };
  taskId: string;
}): PushMessage {
  const { taskTitle, changedBy, changes, taskId } = opts;

  const subtitle = changes.status
    ? `${STATUS_LABELS[changes.status.from] ?? changes.status.from}  →  ${STATUS_LABELS[changes.status.to] ?? changes.status.to}`
    : "Task updated";

  const lines: string[] = [`By: ${changedBy}`];

  if (changes.status)
    lines.push(`📋 Status: ${STATUS_LABELS[changes.status.from] ?? changes.status.from} → ${STATUS_LABELS[changes.status.to] ?? changes.status.to}`);
  if (changes.priority) {
    const pe = PRIORITY_EMOJI[changes.priority.to] ?? "";
    lines.push(`${pe} Priority: ${changes.priority.from} → ${changes.priority.to}`);
  }
  if (changes.title)
    lines.push(`✏️ Renamed: "${changes.title.from}" → "${changes.title.to}"`);
  if (changes.due_date) {
    const fmt = (d: string | null) =>
      d ? new Date(d).toLocaleString("en-GB", { day: "2-digit", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit", second: "2-digit" }) : "None";
    lines.push(`📅 Due: ${fmt(changes.due_date.from)} → ${fmt(changes.due_date.to)}`);
  }
  if (changes.assigned_to?.added.length)
    lines.push(`➕ Assigned: ${changes.assigned_to.added.join(", ")}`);
  if (changes.assigned_to?.removed.length)
    lines.push(`➖ Removed: ${changes.assigned_to.removed.join(", ")}`);
  if (changes.description)
    lines.push(`📝 Description updated`);

  return {
    title: taskTitle,
    subtitle,
    body: lines.join("\n"),
    data: { kind: "task_update", taskId, screen: "/(dashboard)/tasks", changes },
    sound: "default",
  };
}
