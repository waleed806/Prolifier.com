import { supabaseAdmin } from "./supabase";
import { emitToUser } from "./socketServer";
import { sendPushToUser } from "./pushService";
import { sendEmail, buildNotificationEmail, buildSecurityEmail } from "./emailService";

// Notification types that warrant an email (not too spammy for MVP)
const EMAIL_TYPES = new Set(["match", "comment", "collab_interest", "collab", "login"]);

interface NotifyPayload {
  userId: string;
  type: string;
  text: string;
  subtext?: string;
  action?: string;
  actorId?: string;
}

export async function notifyUser(payload: NotifyPayload): Promise<void> {
  const { userId, type, text, subtext, action, actorId } = payload;

  // 1. Insert notification row
  const { data: inserted, error } = await supabaseAdmin
    .from("notifications")
    .insert({ user_id: userId, type, text, subtext: subtext ?? null, action: action ?? null, actor_id: actorId ?? null, read: false })
    .select("*")
    .single();

  if (error) {
    console.warn("[notifyUser] DB insert failed:", error.message);
    return;
  }

  // 2. Real-time socket (fires when tab is open)
  if (inserted) emitToUser(userId, "notification:new", inserted as any);

  // 3. Push notification (fires when app is closed/backgrounded) — fire-and-forget
  sendPushToUser(userId, { title: "Prolifier", body: text, url: action ?? "/notifications" })
    .catch(() => {});

  // 4. Email — only for high-value types; for login, only new device sign-ins
  if (EMAIL_TYPES.has(type) && (type !== "login" || text.startsWith("New device"))) {
    supabaseAdmin.auth.admin.getUserById(userId).then(({ data }) => {
      const email = data?.user?.email;
      if (!email) return;
      const isLogin = type === "login";
      sendEmail({
        to: email,
        subject: isLogin ? "New device sign-in to your Prolifier account" : `Prolifier — ${text}`,
        html: isLogin ? buildSecurityEmail(text, subtext) : buildNotificationEmail(text, action),
      });
    }).catch(() => {});
  }
}
