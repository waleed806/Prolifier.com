import { Response } from "express";
import { z } from "zod";
import { supabaseAdmin } from "../lib/supabase";
import { AuthRequest } from "../lib/types";
import { checkFields } from "../services/moderation";

const PAGE_SIZE = 24;

export const updateProfileSchema = z.object({
  name: z.string().min(2).max(50).optional(),
  bio: z.string().max(300).optional(),
  location: z.string().max(100).optional(),
  project: z.string().max(200).optional(),
  skills: z.array(z.string()).max(20).optional(),
  open_to_collab: z.boolean().optional(),
  role: z.string().max(50).optional(),
  avatar: z.string().max(10).optional(),
  color: z.string().max(50).optional(),
  startup_stage: z.enum(["Ideation", "MVP", "Traction", "Scaling", "None"]).optional(),
  username: z.string().regex(/^[a-z0-9_]{3,20}$/).optional(),
});

export const blockUserSchema = z.object({
  blockedId: z.string().uuid(),
});

export async function getProfile(req: AuthRequest, res: Response): Promise<void> {
  const { id } = req.params;

  const { data, error } = await supabaseAdmin
    .from("profiles")
    .select("id, name, username, avatar, color, avatar_url, location, bio, project, skills, open_to_collab, created_at, role, profile_complete")
    .eq("id", id)
    .single();

  if (error) { res.status(404).json({ success: false, error: "Profile not found" }); return; }
  res.json({ success: true, data });
}

export async function getMyProfile(req: AuthRequest, res: Response): Promise<void> {
  const { data, error } = await supabaseAdmin
    .from("profiles")
    .select("*")
    .eq("id", req.user.id)
    .single();

  if (error) { res.status(404).json({ success: false, error: "Profile not found" }); return; }
  res.json({ success: true, data });
}

export async function updateMyProfile(req: AuthRequest, res: Response): Promise<void> {
  const userId = req.user.id;
  const body = req.body as z.infer<typeof updateProfileSchema>;

  const fieldsToCheck: Record<string, string> = {};
  if (body.bio) fieldsToCheck.bio = body.bio;
  if (body.project) fieldsToCheck.project = body.project;

  if (Object.keys(fieldsToCheck).length > 0) {
    const mod = checkFields(fieldsToCheck);
    if (!mod.allowed) {
      res.status(422).json({ success: false, error: "Profile content violates community guidelines" });
      return;
    }
  }

  // Name change cooldown check
  if (body.name) {
    const { data: current } = await supabaseAdmin
      .from("profiles")
      .select("name, name_changed_at")
      .eq("id", userId)
      .single();

    if (current?.name_changed_at) {
      const hoursSince = (Date.now() - new Date(current.name_changed_at).getTime()) / 3_600_000;
      if (hoursSince < 24) {
        const hoursLeft = Math.ceil(24 - hoursSince);
        res.status(429).json({
          success: false,
          error: `Name can only be changed once every 24 hours. ${hoursLeft} hour${hoursLeft === 1 ? "" : "s"} remaining.`,
          hoursLeft,
          nameChangedAt: current.name_changed_at,
        });
        return;
      }
    }
  }

  const updatePayload: Record<string, unknown> = { ...body };
  if (body.name) updatePayload.name_changed_at = new Date().toISOString();

  const { data, error } = await supabaseAdmin
    .from("profiles")
    .update(updatePayload)
    .eq("id", userId)
    .select()
    .single();

  if (error) { res.status(500).json({ success: false, error: error.message }); return; }
  res.json({ success: true, data });
}

export async function discoverProfiles(req: AuthRequest, res: Response): Promise<void> {
  const userId    = req.user.id;
  const cursor    = req.query.cursor    as string | undefined;
  const search    = req.query.search    as string | undefined;
  const collabOnly = req.query.collabOnly === "true";

  const MS = { h24: 86_400_000, h72: 259_200_000, d7: 604_800_000 };

  const BASE_SELECT = "id, name, username, avatar, color, avatar_url, location, bio, project, skills, open_to_collab, created_at, updated_at, role";

  const applyCommon = (q: any, limit: number) => {
    q = q
      .eq("profile_complete", true)
      .is("deleted_at", null)
      .neq("permanently_deleted", true)
      .order("created_at", { ascending: false })
      .limit(limit);
    if (cursor)     q = q.lt("created_at", cursor);
    if (collabOnly) q = q.eq("open_to_collab", true);
    return q;
  };

  const blocksPromise = Promise.all([
    supabaseAdmin.from("blocks").select("blocked_id").eq("blocker_id", userId),
    supabaseAdmin.from("blocks").select("blocker_id").eq("blocked_id", userId),
  ]);

  // ── Search path ────────────────────────────────────────────────────────────
  if (search) {
    const safe = search.replace(/[%_,.()"']/g, "").slice(0, 100);
    if (!safe) {
      await blocksPromise;
      res.json({ success: true, data: [] }); return;
    }
    const likeVal = `%${safe}%`;
    const [textRes, skillRes, [blockedRes, blockerRes]] = await Promise.all([
      applyCommon(supabaseAdmin.from("profiles").select(BASE_SELECT), PAGE_SIZE)
        .or(`name.ilike.${likeVal},username.ilike.${likeVal},bio.ilike.${likeVal},location.ilike.${likeVal},project.ilike.${likeVal}`),
      applyCommon(supabaseAdmin.from("profiles").select(BASE_SELECT), PAGE_SIZE)
        .overlaps("skills", [safe]),
      blocksPromise,
    ]);
    const merged = [...(textRes.data ?? [])];
    const seen = new Set(merged.map((p: any) => p.id));
    for (const p of (skillRes.data ?? [])) {
      if (!seen.has(p.id)) { merged.push(p); seen.add(p.id); }
    }
    const hiddenIds = new Set([
      userId,
      ...(blockedRes.data ?? []).map((r: any) => r.blocked_id),
      ...(blockerRes.data ?? []).map((r: any) => r.blocker_id),
    ]);
    res.json({ success: true, data: merged.filter((p: any) => !hiddenIds.has(p.id)).slice(0, PAGE_SIZE) }); return;
  }

  // ── Scored ranking path ────────────────────────────────────────────────────
  const [profileRes, userRes, [blockedRes, blockerRes]] = await Promise.all([
    applyCommon(supabaseAdmin.from("profiles").select(BASE_SELECT), 300),
    supabaseAdmin.from("profiles").select("location").eq("id", userId).single(),
    blocksPromise,
  ]);

  if (profileRes.error) {
    res.status(500).json({ success: false, error: profileRes.error.message });
    return;
  }

  const userLocation = (userRes.data?.location || "").toLowerCase().trim();

  const hiddenIds = new Set([
    userId,
    ...(blockedRes.data ?? []).map((r: any) => r.blocked_id),
    ...(blockerRes.data ?? []).map((r: any) => r.blocker_id),
  ]);
  const candidates = (profileRes.data ?? []).filter((p: any) => !hiddenIds.has(p.id));

  const now = Date.now();

  const scored = candidates.map((p: any) => {
    let score = 0;

    // A) Profile completeness — highest priority
    if (p.bio?.trim())     score += 3;
    if (p.project?.trim()) score += 3;

    // B) Recency / activity (updated_at as proxy)
    if (p.updated_at) {
      const ago = now - new Date(p.updated_at).getTime();
      if (ago < MS.d7) score += 2;
    }

    // C) New user boost
    if (p.created_at) {
      const ago = now - new Date(p.created_at).getTime();
      if      (ago < MS.h24) score += 4;
      else if (ago < MS.h72) score += 3;
      else if (ago < MS.d7)  score += 1;
    }

    // D) Location soft boost (very light — same country only)
    if (userLocation && p.location && p.location.toLowerCase().trim() === userLocation) {
      score += 1;
    }

    return { profile: p, score };
  });

  // Sort by score descending
  scored.sort((a: any, b: any) => b.score - a.score);

  // Shuffle within each score bucket so the order feels slightly fresh every refresh
  let i = 0;
  while (i < scored.length) {
    let j = i + 1;
    while (j < scored.length && scored[j].score === scored[i].score) j++;
    // Fisher-Yates within [i, j)
    for (let k = j - 1; k > i; k--) {
      const r = i + Math.floor(Math.random() * (k - i + 1));
      [scored[k], scored[r]] = [scored[r], scored[k]];
    }
    i = j;
  }

  res.json({ success: true, data: scored.slice(0, PAGE_SIZE).map((s: any) => s.profile) });
}

export async function blockUser(req: AuthRequest, res: Response): Promise<void> {
  const userId = req.user.id;
  const { blockedId } = req.body as z.infer<typeof blockUserSchema>;

  if (blockedId === userId) { res.status(400).json({ success: false, error: "Cannot block yourself" }); return; }

  const { error } = await supabaseAdmin
    .from("blocks")
    .insert({ blocker_id: userId, blocked_id: blockedId });

  if (error?.code === "23505") { res.json({ success: true, data: null }); return; }
  if (error) { res.status(500).json({ success: false, error: error.message }); return; }

  // Remove any existing connection
  try {
    await supabaseAdmin
      .from("connections")
      .delete()
      .or(`and(requester_id.eq.${userId},receiver_id.eq.${blockedId}),and(requester_id.eq.${blockedId},receiver_id.eq.${userId})`);
  } catch (connErr) {
    console.warn("[users] Failed to remove connection on block:", connErr);
  }

  res.json({ success: true, data: null });
}

export async function unblockUser(req: AuthRequest, res: Response): Promise<void> {
  const userId = req.user.id;
  const { id: blockedId } = req.params;

  const { error } = await supabaseAdmin
    .from("blocks")
    .delete()
    .eq("blocker_id", userId)
    .eq("blocked_id", blockedId);

  if (error) { res.status(500).json({ success: false, error: error.message }); return; }
  res.json({ success: true, data: null });
}

export async function deleteMyAccount(req: AuthRequest, res: Response): Promise<void> {
  const userId = req.user.id;
  console.log(`[deleteMyAccount] start uid=${userId}`);

  // Step 1: Delete all rows that FK-reference this user BEFORE deleting the auth
  // user. If we delete auth.users first, any table with a non-CASCADE FK to
  // profiles or auth.users will block the deletion with "Database error deleting user".
  // Messages are kept intentionally — orphaned sender_id renders as "Deleted Account".
  const results = await Promise.allSettled([
    supabaseAdmin.from("post_likes").delete().eq("user_id", userId),
    supabaseAdmin.from("comments").delete().eq("user_id", userId),
    supabaseAdmin.from("connections").delete().or(`requester_id.eq.${userId},receiver_id.eq.${userId}`),
    supabaseAdmin.from("notifications").delete().or(`user_id.eq.${userId},actor_id.eq.${userId}`),
    supabaseAdmin.from("blocks").delete().or(`blocker_id.eq.${userId},blocked_id.eq.${userId}`),
    supabaseAdmin.from("saved_posts").delete().eq("user_id", userId),
    supabaseAdmin.from("saved_collabs").delete().eq("user_id", userId),
    supabaseAdmin.from("collab_interests").delete().eq("user_id", userId),
    supabaseAdmin.from("group_members").delete().eq("user_id", userId),
    supabaseAdmin.from("group_join_requests").delete().eq("user_id", userId),
    supabaseAdmin.from("dm_message_reactions").delete().eq("user_id", userId),
    supabaseAdmin.from("group_message_reactions").delete().eq("user_id", userId),
    supabaseAdmin.from("hidden_conversations").delete().or(`user_id.eq.${userId},other_id.eq.${userId}`),
    supabaseAdmin.from("mutes").delete().or(`muter_id.eq.${userId},muted_id.eq.${userId}`),
    supabaseAdmin.from("posts").delete().eq("user_id", userId),
    supabaseAdmin.from("collabs").delete().eq("user_id", userId),
    supabaseAdmin.from("login_history").delete().eq("user_id", userId),
    supabaseAdmin.from("reports").delete().or(`reporter_id.eq.${userId},reported_user_id.eq.${userId}`),
    supabaseAdmin.from("feedback").delete().eq("user_id", userId),
  ]);

  const failed = results.filter(r => r.status === "rejected");
  if (failed.length > 0) {
    console.warn(`[deleteMyAccount] ${failed.length} cleanup step(s) failed uid=${userId}:`,
      failed.map(r => (r as PromiseRejectedResult).reason?.message ?? r));
  } else {
    console.log(`[deleteMyAccount] cleanup complete uid=${userId}`);
  }

  // Step 2: Delete the profile row explicitly (in case there's no CASCADE from auth.users)
  await supabaseAdmin.from("profiles").delete().eq("id", userId);

  // Step 3: Delete the auth user — all FK references are gone so this won't be blocked
  const { error: authDeleteError } = await supabaseAdmin.auth.admin.deleteUser(userId);
  if (authDeleteError) {
    console.error(`[deleteMyAccount] auth deletion failed uid=${userId}:`, authDeleteError.message);
    res.status(500).json({ success: false, error: "Could not delete your account. Please try again or contact support." });
    return;
  }

  console.log(`[deleteMyAccount] auth user deleted uid=${userId}`);
  res.json({ success: true, data: null });
}

// Kept as stubs for backward compatibility with older clients.
export async function recoverAccount(_req: AuthRequest, res: Response): Promise<void> {
  res.status(410).json({ success: false, error: "Account recovery is no longer supported. Deletion is immediate and permanent." });
}

export async function purgeExpiredAccount(_req: AuthRequest, res: Response): Promise<void> {
  res.json({ success: true, data: { purged: false } });
}

/** GET /api/users/search?q=xxx
 *  Searches profiles by username (primary) and name (fallback).
 *  Used by the @mention autocomplete and global search.
 *  Returns up to 15 results, blocked users excluded.
 */
export async function searchUsers(req: AuthRequest, res: Response): Promise<void> {
  const userId = req.user.id;
  const raw = (req.query.q as string ?? "").toLowerCase().trim().replace(/[%_,.()"']/g, "").slice(0, 50);

  if (!raw) { res.json({ success: true, data: [] }); return; }

  const like = `%${raw}%`;
  const LIMIT = 15;

  const [byUsername, byName, [blockedRes, blockerRes]] = await Promise.all([
    supabaseAdmin
      .from("profiles")
      .select("id, name, username, avatar, color, avatar_url, role")
      .ilike("username", like)
      .eq("profile_complete", true)
      .is("deleted_at", null)
      .neq("permanently_deleted", true)
      .neq("id", userId)
      .limit(LIMIT),
    supabaseAdmin
      .from("profiles")
      .select("id, name, username, avatar, color, avatar_url, role")
      .ilike("name", like)
      .eq("profile_complete", true)
      .is("deleted_at", null)
      .neq("permanently_deleted", true)
      .neq("id", userId)
      .limit(LIMIT),
    Promise.all([
      supabaseAdmin.from("blocks").select("blocked_id").eq("blocker_id", userId),
      supabaseAdmin.from("blocks").select("blocker_id").eq("blocked_id", userId),
    ]),
  ]);

  const hiddenIds = new Set([
    ...(blockedRes.data ?? []).map((r: any) => r.blocked_id),
    ...(blockerRes.data ?? []).map((r: any) => r.blocker_id),
  ]);

  // Username matches first, then name matches (deduplicated)
  const merged: any[] = [...(byUsername.data ?? [])];
  const seen = new Set(merged.map((p: any) => p.id));
  for (const p of (byName.data ?? [])) {
    if (!seen.has(p.id)) { merged.push(p); seen.add(p.id); }
  }

  const filtered = merged.filter((p: any) => !hiddenIds.has(p.id)).slice(0, LIMIT);
  res.json({ success: true, data: filtered });
}
