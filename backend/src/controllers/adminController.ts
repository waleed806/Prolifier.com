import { Response } from "express";
import { z } from "zod";
import { supabaseAdmin } from "../lib/supabase";
import { AuthRequest } from "../lib/types";
import { invalidateRoleCache, clearTokenCacheAll, clearProfileCacheAll } from "../middleware/requireAuth";
import { getOnlineUserCount, getOnlineSocketCount, getActiveRoomCount, getMessagesPerMinute, clearDedupCache, broadcastFromDb, emitToUser } from "../lib/socketServer";
import { getRedis } from "../lib/redis";

// Supabase auth.admin.signOut incorrectly treats userId as JWT in some SDK versions.
// Call the GoTrue REST endpoint directly instead.
async function goTrueSignOut(userId: string): Promise<void> {
  const supabaseUrl = process.env.SUPABASE_URL!;
  const serviceKey  = process.env.SUPABASE_SERVICE_ROLE_KEY!;
  await fetch(`${supabaseUrl}/auth/v1/admin/users/${userId}/logout`, {
    method: "POST",
    headers: {
      "Authorization": `Bearer ${serviceKey}`,
      "apikey": serviceKey,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({ scope: "global" }),
  }).catch(() => {}); // best-effort — session expiry handles cleanup if this fails
}

export const updateUserStatusSchema = z.object({
  status: z.enum(["active", "suspended", "banned"]),
  reason: z.string().max(500).optional(),
  durationDays: z.number().int().positive().optional(), // for suspensions
});

export const resolveReportSchema = z.object({
  resolution: z.enum(["dismissed", "actioned", "escalated"]),
  resolution_action: z.enum(["banned", "suspended", "content_removed", "dismissed"]).optional(),
});

// ── User moderation ───────────────────────────────────────────────────────────

export async function updateUserStatus(req: AuthRequest, res: Response): Promise<void> {
  const { id: targetId } = req.params;
  const body = req.body as z.infer<typeof updateUserStatusSchema>;

  if (targetId === req.user.id) {
    res.status(400).json({ success: false, error: "Cannot moderate yourself" });
    return;
  }

  // Check target isn't also an admin, and get current status to handle unban cleanup
  const { data: targetProfile } = await supabaseAdmin
    .from("profiles")
    .select("role, account_status")
    .eq("id", targetId)
    .single();

  if (targetProfile?.role === "admin") {
    res.status(403).json({ success: false, error: "Cannot moderate an admin account" });
    return;
  }

  const updatePayload: Record<string, unknown> = { account_status: body.status };

  if (body.status === "banned") {
    // Do NOT set deleted_at — that is only for users who request their own account deletion.
    // Setting it here incorrectly triggers the "account scheduled for deletion" recovery flow.
    await supabaseAdmin.auth.admin.updateUserById(targetId, { ban_duration: "876600h" }).catch(() => {});
    await goTrueSignOut(targetId);
  }

  if (body.status === "suspended" && body.durationDays) {
    const until = new Date(Date.now() + body.durationDays * 86_400_000).toISOString();
    updatePayload.suspended_until = until;
    await goTrueSignOut(targetId);
  }

  if (body.status === "active") {
    updatePayload.suspended_until = null;
    // If the user was previously banned, older code may have incorrectly set deleted_at.
    // Clear it on unban so they aren't stuck on the recovery screen.
    if (targetProfile?.account_status === "banned") {
      updatePayload.deleted_at = null;
    }
    // Re-enable auth login
    await supabaseAdmin.auth.admin.updateUserById(targetId, { ban_duration: "none" }).catch(() => {});
  }

  const { data, error } = await supabaseAdmin
    .from("profiles")
    .update(updatePayload)
    .eq("id", targetId)
    .select("id, name, account_status")
    .single();

  if (error) { res.status(500).json({ success: false, error: error.message }); return; }

  // WHY: Invalidate the in-memory role cache for this user immediately.
  // Without this, a banned admin could still hit admin-only endpoints for up to
  // 5 minutes (the cache TTL), because requireAuth would return the cached "admin" role.
  invalidateRoleCache(targetId);

  // Log the action
  try {
    await supabaseAdmin.from("admin_actions").insert({
      admin_id: req.user.id,
      target_id: targetId,
      action: body.status,
      reason: body.reason ?? null,
    });
  } catch (logErr) {
    console.warn("[admin] Failed to log admin action:", logErr);
  }

  res.json({ success: true, data });
}

const CONTENT_TYPE_LABEL: Record<string, string> = {
  posts: "post", collabs: "collab", comments: "comment", group_messages: "message", messages: "direct message",
};

export async function deleteContent(req: AuthRequest, res: Response): Promise<void> {
  const { type, id } = req.params;
  const validTypes = ["posts", "collabs", "comments", "group_messages", "messages"];

  if (!validTypes.includes(type)) {
    res.status(400).json({ success: false, error: "Invalid content type" });
    return;
  }

  // Fetch owner + extra context before modifying
  let selectCols = "user_id";
  if (type === "group_messages") selectCols = "user_id, group_id";
  if (type === "messages")       selectCols = "sender_id, receiver_id";

  const { data: content } = await supabaseAdmin.from(type).select(selectCols).eq("id", id).single();
  const ownerId: string | null  = (content as any)?.user_id ?? (content as any)?.sender_id ?? null;
  const groupId: string | null  = (content as any)?.group_id ?? null;
  const receiverId: string | null = (content as any)?.receiver_id ?? null;
  const senderId: string | null   = (content as any)?.sender_id ?? null;

  // posts / collabs / comments: hard delete
  // group_messages / messages: soft delete — set removed_by_admin so frontends show a tombstone
  let error: any;
  if (type === "group_messages") {
    const result = await supabaseAdmin
      .from(type)
      .update({ removed_by_admin: true })
      .eq("id", id);
    error = result.error;
  } else if (type === "messages") {
    const result = await supabaseAdmin
      .from(type)
      .update({ removed_by_admin: true, text: null, media_url: null, media_type: null })
      .eq("id", id);
    error = result.error;
  } else {
    const result = await supabaseAdmin.from(type).delete().eq("id", id);
    error = result.error;
  }

  if (error) { res.status(500).json({ success: false, error: error.message }); return; }

  // Broadcast group message removal to all room members instantly
  if (type === "group_messages" && groupId) {
    broadcastFromDb(groupId, "message:updated", {
      id,
      group_id: groupId,
      text: null,
      edited: false,
      unsent: false,
      removed_by_admin: true,
    });
  }

  // Broadcast DM removal to both sender and receiver
  if (type === "messages" && senderId && receiverId) {
    const dmPayload = { id, new_id: id, removed_by_admin: true };
    emitToUser(senderId,   "dm:updated", dmPayload as any);
    emitToUser(receiverId, "dm:updated", dmPayload as any);
  }

  // Log the action in activity feed
  try {
    await supabaseAdmin.from("admin_actions").insert({
      admin_id: req.user.id,
      target_id: ownerId ?? req.user.id,
      action: "remove_content",
      reason: CONTENT_TYPE_LABEL[type] ?? type,
    });
  } catch { /* non-critical */ }

  // Notify the content owner via DB + socket push
  if (ownerId) {
    const label = CONTENT_TYPE_LABEL[type] ?? "content";
    try {
      const { data: notif } = await supabaseAdmin.from("notifications").insert({
        user_id: ownerId,
        type: "moderation",
        text: "Your content was removed",
        subtext: `Your ${label} was removed due to violation of community guidelines.`,
        action: null,
        actor_id: null,
        read: false,
      }).select().single();

      if (notif) emitToUser(ownerId, "notification:new", notif as any);
    } catch { /* non-critical */ }
  }

  res.json({ success: true, data: null });
}

export async function getReports(req: AuthRequest, res: Response): Promise<void> {
  const status = (req.query.status as string) ?? "pending";
  const page = Math.max(1, parseInt((req.query.page as string) ?? "1"));
  const limit = 25;
  const offset = (page - 1) * limit;

  // Real columns: id, reporter_id, target_id, target_type, reason, details, status, created_at
  let query = supabaseAdmin
    .from("reports")
    .select("id, reporter_id, target_id, target_type, reason, details, status, resolution_action, created_at", { count: "exact" })
    .order("created_at", { ascending: false })
    .range(offset, offset + limit - 1);

  if (status !== "all") query = (query as any).eq("status", status);

  const { data, error, count } = await query;
  if (error) { res.status(500).json({ success: false, error: error.message }); return; }

  // Collect all user IDs (reporters + users who are the target when target_type=user/profile)
  const reporterIds = (data || []).map((r: any) => r.reporter_id).filter(Boolean);
  const userTargetIds = (data || []).filter((r: any) => r.target_type === "user" || r.target_type === "profile").map((r: any) => r.target_id).filter(Boolean);
  const allUserIds = [...new Set([...reporterIds, ...userTargetIds])];

  const { data: profiles } = allUserIds.length
    ? await supabaseAdmin.from("profiles").select("id, name, avatar, account_status").in("id", allUserIds)
    : { data: [] };

  const supabasePublicUrl = process.env.SUPABASE_URL!;
  const toAvatarUrl = (avatar: string | null): string | null => {
    if (!avatar) return null;
    if (avatar.startsWith("http")) return avatar;
    return `${supabasePublicUrl}/storage/v1/object/public/avatars/${avatar}`;
  };

  const profileMap: Record<string, any> = {};
  for (const p of profiles || []) profileMap[p.id] = { ...p, avatar: toAvatarUrl(p.avatar) };

  // Fetch content (text + media) for non-user reports
  interface ContentEntry { text: string; images: string[]; video: string | null; authorId?: string; table?: string }
  const contentMap: Record<string, ContentEntry> = {};
  const contentReports = (data || []).filter((r: any) => r.target_type !== "user" && r.target_type !== "profile" && r.target_id);
  if (contentReports.length) {
    const byType: Record<string, string[]> = {};
    for (const r of contentReports) {
      if (!byType[r.target_type]) byType[r.target_type] = [];
      byType[r.target_type].push(r.target_id);
    }
    const supabaseUrl = process.env.SUPABASE_URL!;
    const toFullUrl = (path: string | null | undefined): string | null => {
      if (!path) return null;
      if (path.startsWith("http")) return path;
      return `${supabaseUrl}/storage/v1/object/public/posts/${path}`;
    };

    const tableMap: Record<string, string> = {
      post: "posts", collab: "collabs", message: "messages",
      group_message: "group_messages", comment: "comments",
    };

    const populateContent = (rows: any[], sourceTable?: string) => {
      for (const row of (rows || [])) {
        const text  = row.text ?? row.content ?? row.body ?? row.title ?? "";
        const images: string[] = [];
        if (Array.isArray(row.image_urls) && row.image_urls.length) {
          images.push(...(row.image_urls.map(toFullUrl).filter(Boolean) as string[]));
        } else if (Array.isArray(row.media_urls) && row.media_urls.length) {
          images.push(...(row.media_urls.map(toFullUrl).filter(Boolean) as string[]));
        } else if (row.media_url && (row.media_type ?? "").startsWith("image")) {
          const u = toFullUrl(row.media_url); if (u) images.push(u);
        }
        const video: string | null =
          row.video_url ??
          (row.media_url && (row.media_type ?? "").startsWith("video") ? toFullUrl(row.media_url) : null) ??
          null;
        const authorId = row.user_id ?? row.sender_id ?? null;
        contentMap[row.id] = { text, images, video, authorId, table: sourceTable };
      }
    };

    await Promise.all(
      Object.entries(byType).map(async ([type, ids]) => {
        const table = tableMap[type];
        if (!table) return;

        // Use minimal safe select per type — avoid columns that may not exist
        let sel = "id, user_id";
        if (type === "post")          sel = "id, content, image_urls, video_url, user_id";
        if (type === "collab")        sel = "id, title, description, user_id";
        if (type === "comment")       sel = "id, content, user_id";
        if (type === "message")       sel = "id, text, media_url, media_type, media_urls, sender_id";
        if (type === "group_message") sel = "id, text, media_url, media_type, media_urls, user_id";

        const { data: rows, error: rowErr } = await supabaseAdmin
          .from(table).select(sel).in("id", ids);

        if (rowErr) {
          console.error(`[admin] getReports content fetch error (${type}):`, rowErr.message);
          return;
        }

        populateContent(rows as any[], table);

        // "message" reports are used for BOTH DMs and group messages (Groups.tsx
        // calls createReport with targetType="message" for group chat messages too).
        // For any IDs not found in the messages (DM) table, retry in group_messages.
        if (type === "message") {
          const foundIds = new Set((rows as any[] || []).map((r: any) => r.id));
          const missing = ids.filter(id => !foundIds.has(id));
          if (missing.length) {
            const gmSel = "id, text, media_url, media_type, media_urls, user_id";
            const { data: gmRows } = await supabaseAdmin
              .from("group_messages").select(gmSel).in("id", missing);
            populateContent(gmRows as any[], "group_messages");
          }
        }
      })
    );

    // Fetch content authors
    const contentAuthorIds = Object.values(contentMap).map((c) => c.authorId).filter(Boolean) as string[];
    const missingIds = contentAuthorIds.filter((id) => !profileMap[id]);
    if (missingIds.length) {
      const { data: extra } = await supabaseAdmin.from("profiles").select("id, name, avatar, account_status").in("id", [...new Set(missingIds)]);
      for (const p of extra || []) profileMap[p.id] = { ...p, avatar: toAvatarUrl(p.avatar) };
    }
  }

  const reports = (data || []).map((r: any) => {
    const isUserReport = r.target_type === "user" || r.target_type === "profile";
    const cm = !isUserReport && r.target_id ? contentMap[r.target_id] : null;
    const targetProfile = isUserReport && r.target_id ? profileMap[r.target_id] : null;
    const contentAuthor = cm?.authorId ? profileMap[cm.authorId] : null;

    // subject_user_id = the user to ban/suspend:
    // user reports → the reported user; content reports → the content author
    const subjectUserId: string | null =
      isUserReport ? (r.target_id ?? null) : (cm?.authorId ?? null);
    const subjectProfile = subjectUserId ? profileMap[subjectUserId] : null;

    return {
      id: r.id,
      target_id: r.target_id,
      target_type: r.target_type,
      reason: r.reason,
      details: r.details ?? null,
      status: r.status ?? "pending",
      resolution_action: (() => {
        if (r.resolution_action) return r.resolution_action;
        if ((r.status ?? "pending") !== "actioned") return null;
        // Infer for old actioned reports that pre-date the resolution_action column
        if (isUserReport) {
          const subjStatus = subjectUserId ? profileMap[subjectUserId]?.account_status : null;
          if (subjStatus === "banned") return "banned";
          if (subjStatus === "suspended") return "suspended";
          return null;
        }
        // Content report actioned without stored action → assume content was removed
        return "content_removed";
      })(),
      created_at: r.created_at,
      subject_user_id: subjectUserId,
      subject_name: subjectProfile?.name ?? null,
      reporter: r.reporter_id ? { id: r.reporter_id, name: profileMap[r.reporter_id]?.name ?? "Unknown" } : null,
      content: cm ? {
        text:     cm.text,
        images:   cm.images,
        video:    cm.video,
        author:   contentAuthor?.name ?? "Unknown",
        avatar:   contentAuthor?.avatar ?? null,
        authorId: cm.authorId,
        _table:   cm.table,
      } : targetProfile ? {
        text:     `Reported user: ${targetProfile.name}`,
        images:   [],
        video:    null,
        author:   targetProfile.name,
        avatar:   targetProfile.avatar ?? null,
        authorId: r.target_id,
      } : null,
    };
  });

  res.json({ success: true, data: { items: reports, total: count ?? 0 } });
}

export async function getModerationFlags(req: AuthRequest, res: Response): Promise<void> {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const page = Math.max(1, parseInt(((req as any).query?.page as string) ?? "1"));
  const limit = 25;
  const offset = (page - 1) * limit;

  const { data, error, count } = await supabaseAdmin
    .from("moderation_flags")
    .select(`
      id, content_type, content_id, flagged_text, category, matched_pattern, created_at,
      user:user_id (id, name, avatar, color)
    `, { count: "exact" })
    .eq("reviewed", false)
    .order("created_at", { ascending: false })
    .range(offset, offset + limit - 1);

  if (error) { res.status(500).json({ success: false, error: error.message }); return; }
  res.json({ success: true, data, total: count });
}

export async function resolveModerationFlag(req: AuthRequest, res: Response): Promise<void> {
  const { id } = req.params;

  const { error } = await supabaseAdmin
    .from("moderation_flags")
    .update({ reviewed: true, reviewed_by: req.user.id, reviewed_at: new Date().toISOString() })
    .eq("id", id);

  if (error) { res.status(500).json({ success: false, error: error.message }); return; }
  res.json({ success: true, data: null });
}

export async function resolveReport(req: AuthRequest, res: Response): Promise<void> {
  const { id } = req.params;
  const body = req.body as z.infer<typeof resolveReportSchema>;

  const update: Record<string, any> = { status: body.resolution };
  if (body.resolution_action) update.resolution_action = body.resolution_action;
  const { error } = await supabaseAdmin
    .from("reports")
    .update(update)
    .eq("id", id);
  if (error) { res.status(500).json({ success: false, error: error.message }); return; }
  res.json({ success: true, data: { id, resolution: body.resolution } });
}

// ── User list ─────────────────────────────────────────────────────────────────

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;


function buildUsersQuery(
  search: string, status: string, offset: number, limit: number,
  fullSelect: boolean,
) {
  const cols = fullSelect
    ? "id, name, avatar, avatar_url, color, role, account_status, suspended_until, messaging_muted, last_active, profile_complete, created_at, deleted_at"
    : "id, name, avatar, avatar_url, color, role, account_status, last_active, profile_complete, created_at, deleted_at";

  let q = supabaseAdmin
    .from("profiles")
    .select(cols, { count: "exact" })
    .order("created_at", { ascending: false })
    .range(offset, offset + limit - 1);

  if (search) {
    q = UUID_RE.test(search) ? (q as any).eq("id", search) : (q as any).ilike("name", `%${search}%`);
  }
  if (status !== "all") q = (q as any).eq("account_status", status);
  return q;
}

export async function getUsers(req: AuthRequest, res: Response): Promise<void> {
  const search = ((req.query.search as string) || "").slice(0, 100);
  const status = (req.query.status  as string) || "all";
  const page   = Math.max(1, parseInt((req.query.page as string) || "1"));
  const limit  = 15;
  const offset = (page - 1) * limit;

  // Try with migration-063 columns first; fall back gracefully if not yet applied.
  let result = await buildUsersQuery(search, status, offset, limit, true);

  if (result.error?.code === "42703") {
    // Migration 063 not yet run — retry without the new optional columns.
    result = await buildUsersQuery(search, status, offset, limit, false);
  }

  const { data, error, count } = result;
  if (error) { res.status(500).json({ success: false, error: error.message }); return; }

  const userIds = (data || []).map((u: any) => u.id);

  const [postsRes, reportsRes] = await Promise.all([
    userIds.length
      ? supabaseAdmin.from("posts").select("user_id").in("user_id", userIds)
      : Promise.resolve({ data: [] }),
    userIds.length
      ? supabaseAdmin.from("reports").select("target_id").in("target_id", userIds)
      : Promise.resolve({ data: [] }),
  ]);

  const postCounts: Record<string, number> = {};
  const reportCounts: Record<string, number> = {};
  for (const p of (postsRes as any).data || []) {
    postCounts[p.user_id] = (postCounts[p.user_id] || 0) + 1;
  }
  for (const r of (reportsRes as any).data || []) {
    reportCounts[r.target_id] = (reportCounts[r.target_id] || 0) + 1;
  }

  const items = (data || []).map((u: any) => ({
    ...u,
    avatar_url:      u.avatar_url ?? null,
    suspended_until: u.suspended_until ?? null,
    messaging_muted: u.messaging_muted ?? false,
    postsCount:      postCounts[u.id]   || 0,
    reportsCount:    reportCounts[u.id] || 0,
  }));

  res.json({ success: true, data: { items, total: count ?? 0 } });
}

// ── User detail ───────────────────────────────────────────────────────────────

export async function getUserDetail(req: AuthRequest, res: Response): Promise<void> {
  const { id } = req.params;

  let profileResult = await supabaseAdmin
    .from("profiles")
    .select("id, name, avatar, avatar_url, color, role, account_status, suspended_until, messaging_muted, last_active, profile_complete, created_at")
    .eq("id", id)
    .single();

  // Fallback if migration 063 columns don't exist yet
  if (profileResult.error?.code === "42703") {
    profileResult = await supabaseAdmin
      .from("profiles")
      .select("id, name, avatar, avatar_url, color, role, account_status, last_active, profile_complete, created_at")
      .eq("id", id)
      .single();
  }

  const { data: profileRaw, error: profileErr } = profileResult;
  const profile = profileRaw ? { ...profileRaw, avatar_url: profileRaw.avatar_url ?? null, suspended_until: profileRaw.suspended_until ?? null, messaging_muted: profileRaw.messaging_muted ?? false } : null;

  if (profileErr || !profile) { res.status(404).json({ success: false, error: "User not found" }); return; }

  const [postsRes, reportsRes, connectionsRes, actionsRes, loginRes] = await Promise.all([
    supabaseAdmin.from("posts").select("*", { count: "exact", head: true }).eq("user_id", id),
    supabaseAdmin.from("reports").select("id, reason, status, created_at").eq("target_id", id).order("created_at", { ascending: false }).limit(15),
    supabaseAdmin.from("connections").select("*", { count: "exact", head: true }).or(`requester_id.eq.${id},receiver_id.eq.${id}`).eq("status", "accepted"),
    supabaseAdmin.from("admin_actions").select("id, action, reason, created_at, admin:admin_id(name)").eq("target_id", id).order("created_at", { ascending: false }).limit(25),
    supabaseAdmin.from("login_history").select("id, ip_address, country, city, browser, os, device_type, created_at").eq("user_id", id).order("created_at", { ascending: false }).limit(10),
  ]);

  res.json({
    success: true,
    data: {
      ...profile,
      postsCount:       postsRes.count       ?? 0,
      connectionsCount: connectionsRes.count  ?? 0,
      recentReports:    reportsRes.data       ?? [],
      adminActions:     actionsRes.data       ?? [],
      loginHistory:     loginRes.data         ?? [],
    },
  });
}

// ── Force logout ──────────────────────────────────────────────────────────────

export async function forceLogout(req: AuthRequest, res: Response): Promise<void> {
  const { id } = req.params;

  if (id === req.user.id) { res.status(400).json({ success: false, error: "Cannot force logout yourself" }); return; }

  // Attempt Supabase session invalidation via both the SDK and the GoTrue REST endpoint.
  // Failures are non-fatal — the socket emission below is what actually logs the user out
  // in realtime, and their Supabase tokens will expire on their own schedule.
  try {
    await supabaseAdmin.auth.admin.signOut(id, "global");
  } catch { /* SDK may reject userId in some versions — fall through */ }

  const supabaseUrl = process.env.SUPABASE_URL!;
  const serviceKey  = process.env.SUPABASE_SERVICE_ROLE_KEY!;
  try {
    await fetch(`${supabaseUrl}/auth/v1/admin/users/${id}/logout`, {
      method: "POST",
      headers: {
        "Authorization": `Bearer ${serviceKey}`,
        "apikey": serviceKey,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ scope: "global" }),
    });
  } catch { /* network / endpoint availability — non-fatal */ }

  invalidateRoleCache(id);

  // Push realtime logout to all of the user's connected sockets
  emitToUser(id, "force:logout", {});

  try {
    await supabaseAdmin.from("admin_actions").insert({
      admin_id: req.user.id, target_id: id, action: "force_logout",
      reason: (req.body.reason as string | undefined) ?? null,
    });
  } catch { /* non-critical log */ }

  res.json({ success: true, data: null });
}

// ── Reset password ────────────────────────────────────────────────────────────

export async function resetPassword(req: AuthRequest, res: Response): Promise<void> {
  const { id } = req.params;

  const { data: authData } = await supabaseAdmin.auth.admin.getUserById(id);
  const email = authData?.user?.email;
  if (!email) { res.status(404).json({ success: false, error: "User email not found" }); return; }

  const { error } = await supabaseAdmin.auth.resetPasswordForEmail(email);
  if (error) { res.status(500).json({ success: false, error: error.message }); return; }

  try {
    await supabaseAdmin.from("admin_actions").insert({
      admin_id: req.user.id, target_id: id, action: "reset_password", reason: null,
    });
  } catch { /* non-critical log */ }

  res.json({ success: true, data: null });
}

// ── Toggle messaging mute ─────────────────────────────────────────────────────

export async function toggleMessagingMute(req: AuthRequest, res: Response): Promise<void> {
  const { id } = req.params;
  const { muted } = req.body as { muted: boolean };

  const { error } = await supabaseAdmin.from("profiles").update({ messaging_muted: !!muted }).eq("id", id);
  if (error) { res.status(500).json({ success: false, error: error.message }); return; }

  try {
    await supabaseAdmin.from("admin_actions").insert({
      admin_id: req.user.id, target_id: id,
      action: muted ? "mute_messaging" : "unmute_messaging",
      reason: (req.body.reason as string | undefined) ?? null,
    });
  } catch { /* non-critical log */ }

  res.json({ success: true, data: { messaging_muted: !!muted } });
}

// ── Dashboard stats ───────────────────────────────────────────────────────────

export async function getStats(_req: AuthRequest, res: Response): Promise<void> {
  const yesterday = new Date(Date.now() - 86_400_000).toISOString();

  const [totalUsersRes, activeUsersRes, totalPostsRes, pendingReportsRes,
         bannedUsersRes, suspendedUsersRes, newUsersTodayRes] = await Promise.all([
    supabaseAdmin.from("profiles").select("*", { count: "exact", head: true }).is("deleted_at", null),
    supabaseAdmin.from("profiles").select("*", { count: "exact", head: true }).eq("account_status", "active").is("deleted_at", null),
    supabaseAdmin.from("posts").select("*", { count: "exact", head: true }),
    supabaseAdmin.from("reports").select("*", { count: "exact", head: true }).eq("status", "pending"),
    supabaseAdmin.from("profiles").select("*", { count: "exact", head: true }).eq("account_status", "banned"),
    supabaseAdmin.from("profiles").select("*", { count: "exact", head: true }).eq("account_status", "suspended"),
    supabaseAdmin.from("profiles").select("*", { count: "exact", head: true }).gte("created_at", yesterday),
  ]);

  const stats = {
    totalUsers:      totalUsersRes.count      ?? 0,
    activeUsers:     activeUsersRes.count     ?? 0,
    totalPosts:      totalPostsRes.count      ?? 0,
    pendingReports:  pendingReportsRes.count  ?? 0,
    bannedUsers:     bannedUsersRes.count     ?? 0,
    suspendedUsers:  suspendedUsersRes.count  ?? 0,
    newUsersToday:   newUsersTodayRes.count   ?? 0,
  };

  res.json({ success: true, data: stats });
}

// ── Dashboard (comprehensive single-call) ─────────────────────────────────────

export async function getDashboard(_req: AuthRequest, res: Response): Promise<void> {
  try {
    const now = new Date();
    const todayStart = new Date(now);
    todayStart.setHours(0, 0, 0, 0);
    const todayISO = todayStart.toISOString();

    const sevenDaysAgo = new Date(now);
    sevenDaysAgo.setDate(sevenDaysAgo.getDate() - 6);
    sevenDaysAgo.setHours(0, 0, 0, 0);

    const safe = (p: PromiseLike<any>): Promise<any> =>
      Promise.resolve(p).catch(() => ({ count: null, data: null, error: null }));

    const [
      totalUsersRes,
      newUsersTodayRes,
      activeUsersTodayRes,
      postsTodayRes,
      dmsTodayRes,
      groupMsgsTodayRes,
      pendingReportsRes,
      bannedRes,
      suspendedRes,
      activityRes,
      reportsRes,
      growthRes,
    ] = await Promise.all([
      safe(supabaseAdmin.from("profiles").select("*", { count: "exact", head: true }).is("deleted_at", null)),
      safe(supabaseAdmin.from("profiles").select("*", { count: "exact", head: true }).gte("created_at", new Date(Date.now() - 86_400_000).toISOString())),
      safe(supabaseAdmin.from("profiles").select("*", { count: "exact", head: true }).gte("last_active", todayISO)),
      safe(supabaseAdmin.from("posts").select("*", { count: "exact", head: true }).gte("created_at", todayISO)),
      safe(supabaseAdmin.from("messages").select("*", { count: "exact", head: true }).gte("created_at", todayISO)),
      safe(supabaseAdmin.from("group_messages").select("*", { count: "exact", head: true }).gte("created_at", todayISO)),
      safe(supabaseAdmin.from("reports").select("*", { count: "exact", head: true }).eq("status", "pending")),
      safe(supabaseAdmin.from("profiles").select("*", { count: "exact", head: true }).eq("account_status", "banned")),
      safe(supabaseAdmin.from("profiles").select("*", { count: "exact", head: true }).eq("account_status", "suspended")),
      supabaseAdmin
        .from("admin_actions")
        .select("id, action, created_at, admin:admin_id(name), target:target_id(name)")
        .order("created_at", { ascending: false })
        .limit(8),
      supabaseAdmin
        .from("reports")
        .select("id, reason, target_type, status, created_at, reporter:reporter_id(name)")
        .eq("status", "pending")
        .order("created_at", { ascending: false })
        .limit(6),
      supabaseAdmin
        .from("profiles")
        .select("created_at")
        .gte("created_at", sevenDaysAgo.toISOString()),
    ]);

    // Build 7-day growth chart
    const growthMap: Record<string, number> = {};
    for (const row of (growthRes.data || [])) {
      const key = (row.created_at as string).slice(0, 10);
      growthMap[key] = (growthMap[key] || 0) + 1;
    }
    const growth = Array.from({ length: 7 }, (_, i) => {
      const d = new Date(sevenDaysAgo);
      d.setDate(d.getDate() + i);
      const key = d.toISOString().slice(0, 10);
      return {
        date: d.toLocaleDateString("en-US", { weekday: "short" }),
        users: growthMap[key] || 0,
      };
    });

    res.json({
      success: true,
      data: {
        kpi: {
          totalUsers:       (totalUsersRes as any).count      ?? 0,
          newUsersToday:    (newUsersTodayRes as any).count   ?? 0,
          activeUsersToday: (activeUsersTodayRes as any).count ?? 0,
          postsToday:       (postsTodayRes as any).count      ?? 0,
          messagesToday:    ((dmsTodayRes as any).count ?? 0) + ((groupMsgsTodayRes as any).count ?? 0),
          pendingReports:   (pendingReportsRes as any).count  ?? 0,
          bannedUsers:      (bannedRes as any).count          ?? 0,
          suspendedUsers:   (suspendedRes as any).count       ?? 0,
          onlineUsers:      getOnlineUserCount(),
        },
        growth,
        recentActivity: activityRes.data ?? [],
        recentReports:  reportsRes.data  ?? [],
        health: {
          database:     !(totalUsersRes as any).error ? "healthy" : "degraded",
          uptime:       Math.floor(process.uptime()),
          redisEnabled: !!process.env.REDIS_URL,
        },
      },
    });
  } catch (err: any) {
    res.status(500).json({ success: false, error: err?.message ?? "Internal error" });
  }
}

// ── Posts list ────────────────────────────────────────────────────────────────

export async function getPosts(req: AuthRequest, res: Response): Promise<void> {
  const search = ((req.query.search as string) || "").slice(0, 100);
  const page = Math.max(1, parseInt((req.query.page as string) || "1"));
  const limit = 25;
  const offset = (page - 1) * limit;

  let query = supabaseAdmin
    .from("posts")
    .select("id, content, tag, created_at, user_id", { count: "exact" })
    .order("created_at", { ascending: false })
    .range(offset, offset + limit - 1);

  if (search) query = (query as any).ilike("content", `%${search}%`);

  const { data, error, count } = await query;
  if (error) { res.status(500).json({ success: false, error: error.message }); return; }

  const postIds = (data || []).map((p: any) => p.id);
  const userIds = [...new Set((data || []).map((p: any) => p.user_id).filter(Boolean))];

  const [reportRes, profileRes] = await Promise.all([
    postIds.length
      ? supabaseAdmin.from("reports").select("target_id").in("target_id", postIds)
      : Promise.resolve({ data: [] }),
    userIds.length
      ? supabaseAdmin.from("profiles").select("id, name, avatar").in("id", userIds)
      : Promise.resolve({ data: [] }),
  ]);

  const reportCounts: Record<string, number> = {};
  for (const r of (reportRes as any).data || []) reportCounts[r.target_id] = (reportCounts[r.target_id] || 0) + 1;

  const profileMap: Record<string, any> = {};
  for (const p of (profileRes as any).data || []) profileMap[p.id] = p;

  const posts = (data || []).map((p: any) => ({
    id: p.id,
    content: p.content,
    tag: p.tag,
    createdAt: p.created_at,
    userId: p.user_id,
    author: profileMap[p.user_id]?.name || "Unknown",
    authorAvatar: profileMap[p.user_id]?.avatar || "?",
    reportsCount: reportCounts[p.id] || 0,
    status: (reportCounts[p.id] || 0) > 0 ? "flagged" : "published",
  }));

  res.json({ success: true, data: posts, total: count });
}

// ── Activity log ──────────────────────────────────────────────────────────────

export async function getActivity(req: AuthRequest, res: Response): Promise<void> {
  const page   = Math.max(1, parseInt((req.query.page   as string) || "1"));
  const action = (req.query.action as string) || "";
  const search = ((req.query.search as string) || "").slice(0, 100);
  const from   = (req.query.from   as string) || "";
  const to     = (req.query.to     as string) || "";
  const limit  = 50;
  const offset = (page - 1) * limit;

  // If searching by name, resolve matching profile IDs first
  let nameIds: string[] | null = null;
  if (search) {
    const { data: nameMatches } = await supabaseAdmin
      .from("profiles").select("id").ilike("name", `%${search}%`).limit(50);
    nameIds = (nameMatches || []).map((p: any) => p.id);
    if (nameIds.length === 0) {
      res.json({ success: true, data: { items: [], total: 0 } }); return;
    }
  }

  let q = supabaseAdmin
    .from("admin_actions")
    .select("id, action, reason, created_at, admin:admin_id(name), target:target_id(name)", { count: "exact" })
    .order("created_at", { ascending: false })
    .range(offset, offset + limit - 1) as any;

  if (action) q = q.eq("action", action);
  if (from)   q = q.gte("created_at", from);
  if (to)     q = q.lte("created_at", to + "T23:59:59Z");
  if (nameIds) q = q.or(`admin_id.in.(${nameIds.join(",")}),target_id.in.(${nameIds.join(",")})`);

  const { data, error, count } = await q;
  if (error) { res.status(500).json({ success: false, error: error.message }); return; }
  res.json({ success: true, data: { items: data ?? [], total: count ?? 0 } });
}

// ── Notices CRUD ──────────────────────────────────────────────────────────────

export const createNoticeSchema = z.object({
  title:    z.string().min(1).max(200),
  content:  z.string().min(1).max(2000),
  priority: z.enum(["low", "medium", "high", "urgent"]).default("medium"),
});

export const updateNoticeSchema = z.object({
  title:    z.string().min(1).max(200).optional(),
  content:  z.string().min(1).max(2000).optional(),
  priority: z.enum(["low", "medium", "high", "urgent"]).optional(),
  status:   z.enum(["draft", "published", "archived"]).optional(),
});

export async function getNotices(_req: AuthRequest, res: Response): Promise<void> {
  const { data, error } = await supabaseAdmin
    .from("notices")
    .select("*")
    .order("created_at", { ascending: false });
  if (error) { res.status(500).json({ success: false, error: error.message }); return; }
  res.json({ success: true, data });
}

export async function createNotice(req: AuthRequest, res: Response): Promise<void> {
  const body = req.body as z.infer<typeof createNoticeSchema>;
  const { data, error } = await supabaseAdmin
    .from("notices")
    .insert({ title: body.title, content: body.content, priority: body.priority, created_by: req.user.id })
    .select()
    .single();
  if (error) { res.status(500).json({ success: false, error: error.message }); return; }
  res.json({ success: true, data });
}

export async function updateNotice(req: AuthRequest, res: Response): Promise<void> {
  const { id } = req.params;
  const body = req.body as z.infer<typeof updateNoticeSchema>;

  if (req.user.role === "moderator") {
    const { data: existing } = await supabaseAdmin.from("notices").select("created_by").eq("id", id).single();
    if (!existing || existing.created_by !== req.user.id) {
      res.status(403).json({ success: false, error: "You can only edit your own notices." }); return;
    }
  }

  const updates: Record<string, unknown> = { ...body, updated_at: new Date().toISOString() };
  if (body.status === "published") updates.published_at = new Date().toISOString();
  const { data, error } = await supabaseAdmin
    .from("notices").update(updates).eq("id", id).select().single();
  if (error) { res.status(500).json({ success: false, error: error.message }); return; }
  res.json({ success: true, data });
}

export async function deleteNotice(req: AuthRequest, res: Response): Promise<void> {
  const { id } = req.params;

  if (req.user.role === "moderator") {
    const { data: existing } = await supabaseAdmin.from("notices").select("created_by").eq("id", id).single();
    if (!existing || existing.created_by !== req.user.id) {
      res.status(403).json({ success: false, error: "You can only delete your own notices." }); return;
    }
  }

  const { error } = await supabaseAdmin.from("notices").delete().eq("id", id);
  if (error) { res.status(500).json({ success: false, error: error.message }); return; }
  res.json({ success: true, data: null });
}

// ── Maintenance mode ──────────────────────────────────────────────────────────

export async function getMaintenance(_req: AuthRequest, res: Response): Promise<void> {
  const { data, error } = await supabaseAdmin
    .from("site_settings")
    .select("value")
    .eq("key", "maintenance")
    .single();
  if (error && error.code !== "PGRST116") {
    res.status(500).json({ success: false, error: error.message }); return;
  }
  const value = data?.value ?? { enabled: false, description: "" };
  res.json({ success: true, data: value });
}

export async function setMaintenance(req: AuthRequest, res: Response): Promise<void> {
  const { enabled, description } = req.body as { enabled: boolean; description: string };
  const value = { enabled: !!enabled, description: (description ?? "").slice(0, 200) };
  const { error } = await supabaseAdmin
    .from("site_settings")
    .upsert({ key: "maintenance", value, updated_at: new Date().toISOString() }, { onConflict: "key" });
  if (error) { res.status(500).json({ success: false, error: error.message }); return; }
  res.json({ success: true, data: value });
}

// ── System health ─────────────────────────────────────────────────────────────

export async function getHealth(_req: AuthRequest, res: Response): Promise<void> {
  // DB latency
  const dbStart = Date.now();
  let dbOk = true;
  try { await supabaseAdmin.from("profiles").select("id").limit(1); } catch { dbOk = false; }
  const dbLatencyMs = Date.now() - dbStart;

  // Redis latency
  let redisLatencyMs: number | null = null;
  let redisStatus: "healthy" | "offline" | "disabled" = "disabled";
  const redis = getRedis();
  if (redis) {
    const rStart = Date.now();
    try {
      await redis.ping();
      redisLatencyMs = Date.now() - rStart;
      redisStatus = "healthy";
    } catch { redisStatus = "offline"; }
  }

  res.json({
    success: true,
    data: {
      db:    { status: dbOk ? "healthy" : "degraded", latencyMs: dbLatencyMs },
      redis: { status: redisStatus, latencyMs: redisLatencyMs },
      ws: {
        onlineUsers:  getOnlineUserCount(),
        activeSockets: getOnlineSocketCount(),
        activeRooms:  getActiveRoomCount(),
        msgsPerMin:   getMessagesPerMinute(),
      },
      uptime: Math.floor(process.uptime()),
    },
  });
}

// ── Cache management ──────────────────────────────────────────────────────────

export const clearCacheSchema = z.object({
  type: z.enum(["profile", "token", "presence", "dedup"]),
});

export async function clearCache(req: AuthRequest, res: Response): Promise<void> {
  const { type } = req.body as z.infer<typeof clearCacheSchema>;
  let cleared = 0;

  if (type === "profile") {
    cleared = clearProfileCacheAll();
  } else if (type === "token") {
    cleared = clearTokenCacheAll();
  } else if (type === "presence") {
    const redis = getRedis();
    if (redis) {
      try {
        const [presenceKeys, userGroupKeys] = await Promise.all([
          redis.keys("presence:*"),
          redis.keys("user_groups:*"),
        ]);
        const allKeys = [...presenceKeys, ...userGroupKeys];
        if (allKeys.length) {
          await redis.del(...allKeys as [string, ...string[]]);
          cleared = allKeys.length;
        }
      } catch { /* Redis unavailable */ }
    }
  } else if (type === "dedup") {
    cleared = await clearDedupCache();
  }

  try {
    await supabaseAdmin.from("admin_actions").insert({
      admin_id: req.user.id,
      target_id: req.user.id,
      action: "clear_cache",
      reason: type,
    });
  } catch { /* non-critical */ }

  res.json({ success: true, data: { cleared, type } });
}

// ── Suspicious activity detection ─────────────────────────────────────────────

export async function getSuspiciousActivity(_req: AuthRequest, res: Response): Promise<void> {
  try {
    const signals: any[] = [];
    const fourHoursAgo   = new Date(Date.now() - 4   * 3600 * 1000).toISOString();
    const tenMinutesAgo  = new Date(Date.now() - 10  * 60   * 1000).toISOString();
    const thirtyMinsAgo  = new Date(Date.now() - 30  * 60   * 1000).toISOString();

    const [loginRes, msgRes, groupMsgRes, signupRes, deviceRes] = await Promise.all([
      supabaseAdmin
        .from("login_history")
        .select("user_id, ip_address, device_hash, created_at")
        .gte("created_at", fourHoursAgo)
        .limit(2000),
      supabaseAdmin
        .from("messages")
        .select("sender_id, created_at")
        .gte("created_at", tenMinutesAgo)
        .limit(5000),
      supabaseAdmin
        .from("group_messages")
        .select("user_id, created_at")
        .gte("created_at", tenMinutesAgo)
        .limit(5000),
      supabaseAdmin
        .from("profiles")
        .select("id, created_at")
        .gte("created_at", thirtyMinsAgo),
      supabaseAdmin
        .from("login_history")
        .select("user_id, device_hash")
        .gte("created_at", fourHoursAgo)
        .not("device_hash", "is", null)
        .limit(2000),
    ]);

    // 1. Multiple accounts from same IP in last 4 hours
    const ipMap: Record<string, Set<string>> = {};
    for (const row of (loginRes.data || [])) {
      if (!row.ip_address || row.ip_address === "unknown" || row.ip_address === "::1") continue;
      if (!ipMap[row.ip_address]) ipMap[row.ip_address] = new Set();
      ipMap[row.ip_address].add(row.user_id);
    }
    for (const [ip, userIds] of Object.entries(ipMap)) {
      if (userIds.size >= 3) {
        signals.push({
          id: `ip:${ip}`,
          type: "ip_abuse",
          severity: userIds.size >= 6 ? "critical" : "warning",
          description: `${userIds.size} accounts from same IP`,
          detail: `IP ${ip} — ${userIds.size} distinct accounts logged in within 4 hours`,
          count: userIds.size,
          ip,
          detectedAt: new Date().toISOString(),
        });
      }
    }

    // 2. Device fingerprint reuse (multiple accounts same device)
    const deviceMap: Record<string, Set<string>> = {};
    for (const row of (deviceRes.data || [])) {
      if (!row.device_hash) continue;
      if (!deviceMap[row.device_hash]) deviceMap[row.device_hash] = new Set();
      deviceMap[row.device_hash].add(row.user_id);
    }
    for (const [hash, userIds] of Object.entries(deviceMap)) {
      if (userIds.size >= 3) {
        signals.push({
          id: `device:${hash.slice(0, 12)}`,
          type: "device_reuse",
          severity: userIds.size >= 5 ? "critical" : "warning",
          description: `${userIds.size} accounts share a device`,
          detail: `Device fingerprint ${hash.slice(0, 8)}… used by ${userIds.size} accounts — possible multi-account abuse`,
          count: userIds.size,
          deviceHash: hash.slice(0, 8) + "…",
          detectedAt: new Date().toISOString(),
        });
      }
    }

    // 3. Mass messaging — >15 messages in last 10 minutes
    const msgVelocity: Record<string, number> = {};
    for (const m of (msgRes.data    || [])) if (m.sender_id) msgVelocity[m.sender_id] = (msgVelocity[m.sender_id] || 0) + 1;
    for (const m of (groupMsgRes.data || [])) if (m.user_id)   msgVelocity[m.user_id]   = (msgVelocity[m.user_id]   || 0) + 1;

    const massMessagers = Object.entries(msgVelocity).filter(([, c]) => c >= 15);
    if (massMessagers.length) {
      const { data: profiles } = await supabaseAdmin
        .from("profiles").select("id, name").in("id", massMessagers.map(([id]) => id));
      const nameMap: Record<string, string> = {};
      for (const p of (profiles || [])) nameMap[p.id] = p.name;
      for (const [userId, count] of massMessagers) {
        signals.push({
          id: `msg:${userId}`,
          type: "mass_messaging",
          severity: count >= 40 ? "critical" : "warning",
          description: `${count} messages in 10 min`,
          detail: `${nameMap[userId] || "Unknown"} sent ${count} messages in the last 10 minutes`,
          count,
          userId,
          userName: nameMap[userId] || "Unknown",
          detectedAt: new Date().toISOString(),
        });
      }
    }

    // 4. Signup spike in last 30 minutes
    const recentSignups = (signupRes.data || []).length;
    if (recentSignups >= 8) {
      signals.push({
        id: "signups:spike",
        type: "rapid_accounts",
        severity: recentSignups >= 20 ? "critical" : "warning",
        description: `${recentSignups} signups in 30 min`,
        detail: `Unusual signup spike — ${recentSignups} new accounts created in the last 30 minutes`,
        count: recentSignups,
        detectedAt: new Date().toISOString(),
      });
    }

    signals.sort((a, b) => {
      if (a.severity === "critical" && b.severity !== "critical") return -1;
      if (b.severity === "critical" && a.severity !== "critical") return 1;
      return b.count - a.count;
    });

    res.json({ success: true, data: signals.slice(0, 20) });
  } catch (err: any) {
    res.status(500).json({ success: false, error: err?.message ?? "Internal error" });
  }
}

// ── Feature flags ─────────────────────────────────────────────────────────────

const DEFAULT_FLAGS: Record<string, boolean> = {
  registrations:      true,
  media_uploads:      true,
  direct_messages:    true,
  group_chats:        true,
  posts:              true,
  comments:           true,
  collabs:            true,
  push_notifications: true,
  ai_moderation:      false,
  discover:           true,
};

export async function getFeatureFlags(_req: AuthRequest, res: Response): Promise<void> {
  const { data } = await supabaseAdmin
    .from("site_settings").select("value").eq("key", "feature_flags").single();
  res.json({ success: true, data: { ...DEFAULT_FLAGS, ...(data?.value ?? {}) } });
}

export async function setFeatureFlags(req: AuthRequest, res: Response): Promise<void> {
  const flags = req.body as Record<string, boolean>;
  const merged = { ...DEFAULT_FLAGS, ...flags };

  const { error } = await supabaseAdmin
    .from("site_settings")
    .upsert({ key: "feature_flags", value: merged, updated_at: new Date().toISOString() }, { onConflict: "key" });
  if (error) { res.status(500).json({ success: false, error: error.message }); return; }

  try {
    await supabaseAdmin.from("admin_actions").insert({
      admin_id: req.user.id, target_id: req.user.id, action: "update_feature_flags",
      reason: Object.entries(flags).map(([k, v]) => `${k}=${v}`).join(", "),
    });
  } catch { /* non-critical */ }

  res.json({ success: true, data: merged });
}

// ── Safety analytics ──────────────────────────────────────────────────────────

export async function getSafetyAnalytics(req: AuthRequest, res: Response): Promise<void> {
  const days = Math.min(30, Math.max(7, parseInt((req.query.days as string) || "7")));
  const startDate = new Date(Date.now() - days * 86_400_000);
  startDate.setHours(0, 0, 0, 0);
  const startISO = startDate.toISOString();

  const [reportsRes, actionsRes] = await Promise.all([
    supabaseAdmin.from("reports").select("created_at, status, reason").gte("created_at", startISO),
    supabaseAdmin.from("admin_actions").select("created_at, action").gte("created_at", startISO),
  ]);

  // Build day-keyed maps
  const reportsByDay:  Record<string, number> = {};
  const actionsByDay:  Record<string, number> = {};
  const reasonCounts:  Record<string, number> = {};

  for (let i = 0; i < days; i++) {
    const d = new Date(startDate);
    d.setDate(d.getDate() + i);
    const key = d.toISOString().slice(0, 10);
    reportsByDay[key] = 0;
    actionsByDay[key] = 0;
  }
  for (const r of (reportsRes.data || [])) {
    const key = (r.created_at as string).slice(0, 10);
    if (key in reportsByDay) reportsByDay[key]++;
    if (r.reason) reasonCounts[r.reason] = (reasonCounts[r.reason] || 0) + 1;
  }
  for (const a of (actionsRes.data || [])) {
    const key = (a.created_at as string).slice(0, 10);
    if (key in actionsByDay) actionsByDay[key]++;
  }

  const chartData = Object.keys(reportsByDay).map(date => ({
    date: new Date(date + "T00:00:00").toLocaleDateString("en-US", { month: "short", day: "numeric" }),
    reports: reportsByDay[date],
    actions: actionsByDay[date],
  }));

  const topReasons = Object.entries(reasonCounts)
    .sort(([, a], [, b]) => b - a).slice(0, 6)
    .map(([reason, count]) => ({ reason: reason.replace(/_/g, " "), count }));

  const totalReports = (reportsRes.data || []).length;
  const totalActions = (actionsRes.data || []).length;
  const actionRate   = totalReports > 0 ? Math.round((totalActions / totalReports) * 100) : 0;

  res.json({ success: true, data: { chartData, topReasons, totalReports, totalActions, actionRate, days } });
}
