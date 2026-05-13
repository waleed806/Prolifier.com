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

// ── Discover constants ────────────────────────────────────────────────────────

const DISCOVER_PAGE   = 24;
const CANDIDATE_LIMIT = 300;

// Activity — dominant signal, keeps Discover feeling alive
const ACTIVITY_TODAY  = 50; // updated_at < 24h
const ACTIVITY_D3     = 40; // updated_at < 3 days
const ACTIVITY_D7     = 25; // updated_at < 7 days
const ACTIVITY_D14    = 15; // updated_at < 14 days
const ACTIVITY_D30    =  5; // updated_at < 30 days
// > 30 days → +0

const COLLAB_BOOST    = 20; // open_to_collab = true
const PHOTO_BOOST     =  5; // has avatar_url
const BIO_BOOST       =  5; // has bio
const PROJECT_BOOST   =  5; // has project / currently building
const COUNTRY_BOOST   =  5; // same country as viewer

// Deterministic per-profile micro-randomness: 0.00–1.99
// Derived from profile ID hash so toggle ON/OFF never reshuffles.
const deterministicNoise = (id: string): number => {
  let h = 0;
  for (let i = 0; i < id.length; i++) h = (Math.imul(31, h) + id.charCodeAt(i)) | 0;
  return ((h >>> 0) % 200) / 100; // 0.00 to 1.99
};

const DISCOVER_SELECT =
  "id, name, username, avatar, color, avatar_url, location, bio, project, skills, open_to_collab, startup_stage, created_at, updated_at, role";

const MS = {
  h24: 86_400_000,
  d3:  3  * 86_400_000,
  d7:  7  * 86_400_000,
  d14: 14 * 86_400_000,
  d30: 30 * 86_400_000,
};

export async function discoverProfiles(req: AuthRequest, res: Response): Promise<void> {
  const userId     = req.user.id;
  const search     = req.query.search     as string | undefined;
  const collabOnly = req.query.collabOnly === "true";

  // ── Fetch relationship context in parallel ─────────────────────────────────
  const [[blockedRes, blockerRes], connectionsRes, viewerRes] = await Promise.all([
    Promise.all([
      supabaseAdmin.from("blocks").select("blocked_id").eq("blocker_id", userId),
      supabaseAdmin.from("blocks").select("blocker_id").eq("blocked_id", userId),
    ]),
    supabaseAdmin.from("connections")
      .select("requester_id, receiver_id")
      .eq("status", "accepted")
      .or(`requester_id.eq.${userId},receiver_id.eq.${userId}`)
      .limit(500),
    supabaseAdmin.from("profiles").select("location").eq("id", userId).single(),
  ]);

  // Exclude: self + blocks (both directions) + already connected
  const hiddenIds = new Set<string>([
    userId,
    ...(blockedRes.data   ?? []).map((r: any) => r.blocked_id),
    ...(blockerRes.data   ?? []).map((r: any) => r.blocker_id),
    ...(connectionsRes.data ?? []).map((r: any) =>
      r.requester_id === userId ? r.receiver_id : r.requester_id
    ),
  ]);

  const viewerCountry = (viewerRes.data?.location ?? "").toLowerCase().trim();
  const now = Date.now();

  // Score one profile — same formula for both ranked and search paths
  const scoreProfile = (p: any): number => {
    let score = 0;

    // 1. Activity — dominant signal (max +50)
    if (p.updated_at) {
      const ago = now - new Date(p.updated_at).getTime();
      if      (ago < MS.h24) score += ACTIVITY_TODAY;
      else if (ago < MS.d3)  score += ACTIVITY_D3;
      else if (ago < MS.d7)  score += ACTIVITY_D7;
      else if (ago < MS.d14) score += ACTIVITY_D14;
      else if (ago < MS.d30) score += ACTIVITY_D30;
      // > 30 days → +0
    }

    // 2. Open to collaborate (+20)
    if (p.open_to_collab) score += COLLAB_BOOST;

    // 3. Profile completeness — photo + bio + project (max +15)
    if (p.avatar_url)      score += PHOTO_BOOST;
    if (p.bio?.trim())     score += BIO_BOOST;
    if (p.project?.trim()) score += PROJECT_BOOST;

    // 4. Same country — small boost only (+5)
    if (viewerCountry && p.location &&
        p.location.toLowerCase().trim() === viewerCountry) {
      score += COUNTRY_BOOST;
    }

    // 5. Deterministic micro-noise (+0.00–1.99) — consistent per profile,
    //    never reshuffles when toggling filters
    score += deterministicNoise(p.id);

    return score;
  };

  // Stable sort: score DESC, then most-recently-active as tie-breaker
  const stableSort = (a: { profile: any; score: number }, b: { profile: any; score: number }) => {
    if (b.score !== a.score) return b.score - a.score;
    const aTime = a.profile.updated_at ? new Date(a.profile.updated_at).getTime() : 0;
    const bTime = b.profile.updated_at ? new Date(b.profile.updated_at).getTime() : 0;
    return bTime - aTime;
  };

  // ── Search path: relevance first, then score as tie-breaker ───────────────
  if (search) {
    const safe = search.replace(/[%_,.()"']/g, "").slice(0, 100);
    if (!safe) { res.json({ success: true, data: [] }); return; }
    const likeVal = `%${safe}%`;

    const applyBase = (q: any) => {
      q = q.eq("profile_complete", true).is("deleted_at", null).neq("permanently_deleted", true);
      if (collabOnly) q = q.eq("open_to_collab", true);
      return q.limit(DISCOVER_PAGE);
    };

    const [textRes, skillRes] = await Promise.all([
      applyBase(supabaseAdmin.from("profiles").select(DISCOVER_SELECT))
        .or(`name.ilike.${likeVal},username.ilike.${likeVal},bio.ilike.${likeVal},location.ilike.${likeVal},project.ilike.${likeVal}`),
      applyBase(supabaseAdmin.from("profiles").select(DISCOVER_SELECT))
        .overlaps("skills", [safe]),
    ]);

    // Merge text + skill results (text matches rank higher via insertion order)
    const merged: any[] = [...(textRes.data ?? [])];
    const seen = new Set(merged.map((p: any) => p.id));
    for (const p of (skillRes.data ?? [])) {
      if (!seen.has(p.id)) { merged.push(p); seen.add(p.id); }
    }

    // Score is secondary sort — relevance position (text match) wins first
    const results = merged
      .filter((p: any) => !hiddenIds.has(p.id))
      .map((p: any, idx: number) => ({ profile: p, relevance: idx, score: scoreProfile(p) }))
      .sort((a: any, b: any) => {
        if (a.relevance !== b.relevance) return a.relevance - b.relevance;
        if (b.score !== a.score) return b.score - a.score;
        const aTime = a.profile.updated_at ? new Date(a.profile.updated_at).getTime() : 0;
        const bTime = b.profile.updated_at ? new Date(b.profile.updated_at).getTime() : 0;
        return bTime - aTime;
      })
      .slice(0, DISCOVER_PAGE)
      .map((s: any) => s.profile);

    res.json({ success: true, data: results });
    return;
  }

  // ── Ranked discovery path ──────────────────────────────────────────────────
  let query = supabaseAdmin.from("profiles").select(DISCOVER_SELECT)
    .eq("profile_complete", true)
    .is("deleted_at", null)
    .neq("permanently_deleted", true)
    .limit(CANDIDATE_LIMIT);
  if (collabOnly) query = query.eq("open_to_collab", true);

  const { data: profileData, error: profileError } = await query;
  if (profileError) { res.status(500).json({ success: false, error: profileError.message }); return; }

  const ranked = (profileData ?? [])
    .filter((p: any) => !hiddenIds.has(p.id))
    .map((p: any) => ({ profile: p, score: scoreProfile(p) }))
    .sort(stableSort)
    .slice(0, DISCOVER_PAGE)
    .map((s: any) => s.profile);

  res.json({ success: true, data: ranked });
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
