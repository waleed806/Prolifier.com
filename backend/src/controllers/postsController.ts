import { Response } from "express";
import { z } from "zod";
import { supabaseAdmin } from "../lib/supabase";
import { AuthRequest } from "../lib/types";
import { checkFields, recordModerationFlag } from "../services/moderation";

const PAGE_SIZE = 15;

// ── Schemas ──────────────────────────────────────────────────────────────────

export const createPostSchema = z.object({
  content: z.string().min(1).max(2000),
  tag: z.string().min(1).max(50),
  image_urls: z.array(z.string().url()).max(4).optional(),
  video_url: z.string().url().optional(),
});

export const updatePostSchema = z.object({
  content: z.string().min(1).max(2000).optional(),
  tag: z.string().max(50).optional(),
  image_urls: z.array(z.string().url()).max(4).optional(),
});

export const createCollabSchema = z.object({
  title: z.string().min(1).max(200),
  description: z.string().min(1).max(2000),
  looking: z.string().min(1).max(200),
  skills: z.array(z.string()).min(1).max(10),
  image_url: z.string().url().optional(),
  video_url: z.string().url().optional(),
  candidate_location: z.string().max(100).optional(),
});

export const updateCollabSchema = createCollabSchema.partial();

export const createCommentSchema = z.object({
  text: z.string().min(1).max(1000),
  parentId: z.string().uuid().optional().nullable(),
});

// ── Feed constants ────────────────────────────────────────────────────────────

const FEED_WINDOW_MS     = 30 * 24 * 3_600_000; // ranked window: 30 days
const CANDIDATE_POOL     = PAGE_SIZE * 6;        // 90 candidates for ranking

const ENGAGEMENT_WEIGHT  = 10;
const ENGAGEMENT_CAP     = 50;  // engagement boosts but doesn't dominate
const CONNECTION_BOOST   = 40;  // your connections always surface higher
const FAMILIARITY_WEIGHT = 3;
const FAMILIARITY_CAP    = 20;
const FRESHNESS_MAX      = 80;  // max freshness for a brand-new post
const FRESHNESS_HALFLIFE = 6;   // hours until freshness halves (exponential decay)
const SEEN_PENALTY       = 5;

// ── Feed ─────────────────────────────────────────────────────────────────────

export async function getFeed(req: AuthRequest, res: Response): Promise<void> {
  const userId = req.user.id;
  const cursor = req.query.cursor as string | undefined;

  const [blockedRes, blockerRes] = await Promise.all([
    supabaseAdmin.from("blocks").select("blocked_id").eq("blocker_id", userId),
    supabaseAdmin.from("blocks").select("blocker_id").eq("blocked_id", userId),
  ]);

  const blockedIds = new Set([
    ...(blockedRes.data ?? []).map((r: any) => r.blocked_id),
    ...(blockerRes.data ?? []).map((r: any) => r.blocker_id),
  ]);

  const POST_SELECT = `
    id, user_id, content, tag, image_urls, video_url,
    created_at, likes, comment_count,
    profiles:user_id (id, name, avatar, color, avatar_url, location, skills, role, deleted_at)
  `;

  // ── LOAD MORE: cursor present — plain chronological ─────────────────────────
  if (cursor) {
    const [postsRes, likesRes, savedPostsRes] = await Promise.all([
      supabaseAdmin.from("posts").select(POST_SELECT)
        .lt("created_at", cursor)
        .order("created_at", { ascending: false })
        .limit(PAGE_SIZE + 1),
      supabaseAdmin.from("post_likes").select("post_id").eq("user_id", userId),
      supabaseAdmin.from("saved_posts").select("post_id").eq("user_id", userId),
    ]);

    if (postsRes.error) { res.status(500).json({ success: false, error: postsRes.error.message }); return; }

    const posts = (postsRes.data ?? []).filter((p: any) => !blockedIds.has(p.user_id));
    const hasMore = posts.length > PAGE_SIZE;
    const page = posts.slice(0, PAGE_SIZE);
    const pageIds = new Set(page.map((p: any) => p.id));
    const likedSet = new Set((likesRes.data ?? []).filter((r: any) => pageIds.has(r.post_id)).map((r: any) => r.post_id));
    const savedSet = new Set((savedPostsRes.data ?? []).filter((r: any) => pageIds.has(r.post_id)).map((r: any) => r.post_id));

    res.setHeader("Cache-Control", "no-store");
    res.json({
      success: true,
      data: {
        posts: page.map((p: any) => ({ ...p, isLiked: likedSet.has(p.id), isSaved: savedSet.has(p.id), isOwn: p.user_id === userId })),
        collabs: [],
        hasMore,
        nextCursor: page.length > 0 ? page[page.length - 1].created_at : null,
      },
    });
    return;
  }

  // ── INITIAL LOAD: single ranked pool (0–24 h) ───────────────────────────────
  const now = Date.now();
  const windowCutoff = new Date(now - FEED_WINDOW_MS).toISOString();

  const [candidatesRes, likesRes, savedPostsRes, seenRes, connectionsRes] = await Promise.all([
    // All posts in the last 24h, sorted newest-first as tie-breaker
    supabaseAdmin.from("posts").select(POST_SELECT)
      .gte("created_at", windowCutoff)
      .order("created_at", { ascending: false })
      .limit(CANDIDATE_POOL),
    supabaseAdmin.from("post_likes").select("post_id").eq("user_id", userId).limit(500),
    supabaseAdmin.from("saved_posts").select("post_id").eq("user_id", userId).limit(500),
    supabaseAdmin.from("feed_impressions").select("post_id")
      .eq("user_id", userId)
      .gte("shown_at", new Date(now - 7 * 24 * 3_600_000).toISOString())
      .limit(500),
    supabaseAdmin.from("connections")
      .select("requester_id, receiver_id")
      .eq("status", "accepted")
      .or(`requester_id.eq.${userId},receiver_id.eq.${userId}`)
      .limit(500),
  ]);

  if (candidatesRes.error) { res.status(500).json({ success: false, error: candidatesRes.error.message }); return; }

  let candidates = (candidatesRes.data ?? []).filter((p: any) => !blockedIds.has(p.user_id));

  // Fallback: if the time window returned nothing, fetch the most recent posts regardless of age
  if (candidates.length === 0) {
    const { data: fallbackData } = await supabaseAdmin
      .from("posts").select(POST_SELECT)
      .order("created_at", { ascending: false })
      .limit(CANDIDATE_POOL);
    candidates = (fallbackData ?? []).filter((p: any) => !blockedIds.has(p.user_id));
  }

  // Connected user IDs — strongest relationship signal
  const connectedIds = new Set<string>(
    (connectionsRes.data ?? []).map((r: any) =>
      r.requester_id === userId ? r.receiver_id : r.requester_id,
    ),
  );

  // Familiarity: count past likes per author across candidate pool
  const allLikedPostIds = new Set((likesRes.data ?? []).map((r: any) => r.post_id));
  const authorLikeCounts = new Map<string, number>();
  for (const p of candidates) {
    if (allLikedPostIds.has(p.id)) {
      authorLikeCounts.set(p.user_id, (authorLikeCounts.get(p.user_id) ?? 0) + 1);
    }
  }

  // Save counts — excluding self-saves to prevent abuse
  const candidateIds = candidates.map((p: any) => p.id);
  const saveCountMap = new Map<string, number>();
  if (candidateIds.length > 0) {
    const { data: savesData } = await supabaseAdmin
      .from("saved_posts").select("post_id, user_id").in("post_id", candidateIds);
    const postAuthorMap = new Map(candidates.map((p: any) => [p.id, p.user_id]));
    for (const r of savesData ?? []) {
      if ((r as any).user_id !== postAuthorMap.get((r as any).post_id)) {
        saveCountMap.set((r as any).post_id, (saveCountMap.get((r as any).post_id) ?? 0) + 1);
      }
    }
  }

  const seenPostIds = new Set<string>((seenRes.data ?? []).map((r: any) => r.post_id));

  // Rank all candidates in one pass
  const combined = candidates
    .map((p: any) => {
      const hoursOld = (now - new Date(p.created_at).getTime()) / 3_600_000;

      // Exponential decay: halves every FRESHNESS_HALFLIFE hours
      // 0h=80, 2h=66, 6h=40, 12h=20, 24h=5 — new posts always beat old ones
      const freshnessScore = FRESHNESS_MAX * Math.exp(-hoursOld / FRESHNESS_HALFLIFE * Math.LN2);
      const saves = saveCountMap.get(p.id) ?? 0;
      const rawEngagement = (p.comment_count ?? 0) * 3 + saves * 2 + (p.likes ?? 0) * 1;
      const engagementScore = Math.min(Math.log(1 + rawEngagement) * ENGAGEMENT_WEIGHT, ENGAGEMENT_CAP);
      // Own posts get the same boost as connection posts — otherwise own posts with
      // high engagement are beaten by any connected post regardless of engagement.
      const connectionScore = (connectedIds.has(p.user_id) || p.user_id === userId) ? CONNECTION_BOOST : 0;
      const familiarityScore = Math.min(
        (authorLikeCounts.get(p.user_id) ?? 0) * FAMILIARITY_WEIGHT,
        FAMILIARITY_CAP,
      );
      const seenPenalty = seenPostIds.has(p.id) ? SEEN_PENALTY : 0;
      const score = freshnessScore + engagementScore + connectionScore + familiarityScore - seenPenalty;
      return { ...p, _score: score };
    })
    .sort((a: any, b: any) => b._score - a._score)
    .map(({ _score, ...p }: any) => p);
  const page = combined.slice(0, PAGE_SIZE);
  const hasMore = combined.length > PAGE_SIZE;

  // nextCursor = min(created_at) in page so load-more never skips posts
  const nextCursor = page.length > 0
    ? page.reduce((min: string, p: any) => p.created_at < min ? p.created_at : min, page[0].created_at)
    : null;

  const pageIds = new Set(page.map((p: any) => p.id));
  const likedSet = new Set((likesRes.data ?? []).filter((r: any) => pageIds.has(r.post_id)).map((r: any) => r.post_id));
  const savedSet = new Set((savedPostsRes.data ?? []).filter((r: any) => pageIds.has(r.post_id)).map((r: any) => r.post_id));

  res.setHeader("Cache-Control", "no-store");
  res.json({
    success: true,
    data: {
      posts: page.map((p: any) => ({ ...p, isLiked: likedSet.has(p.id), isSaved: savedSet.has(p.id), isOwn: p.user_id === userId })),
      collabs: [],
      hasMore,
      nextCursor,
    },
  });
}

// ── Record feed impressions ───────────────────────────────────────────────────

export async function recordImpressions(req: AuthRequest, res: Response): Promise<void> {
  const userId = req.user.id;
  const { postIds } = req.body as { postIds?: string[] };

  if (!Array.isArray(postIds) || postIds.length === 0) {
    res.json({ success: true, data: null });
    return;
  }

  const rows = postIds.slice(0, 60).map(post_id => ({
    user_id: userId,
    post_id,
    shown_at: new Date().toISOString(),
  }));

  supabaseAdmin
    .from("feed_impressions")
    .upsert(rows, { onConflict: "user_id,post_id" })
    .then(() => {}, () => {});

  res.json({ success: true, data: null });
}

// ── Discover ─────────────────────────────────────────────────────────────────

export async function getDiscover(req: AuthRequest, res: Response): Promise<void> {
  const userId = req.user.id;
  const page = Math.max(0, parseInt(req.query.page as string ?? "0", 10));
  // Fetch PAGE_SIZE+1 rows starting at the correct DB offset so pagination is unbounded.
  // Previously .limit(POOL) always fetched rows 0..44, making pages 3+ return empty.
  const FETCH = PAGE_SIZE + 1;
  const OFFSET = page * PAGE_SIZE;

  const [blockedRes, blockerRes] = await Promise.all([
    supabaseAdmin.from("blocks").select("blocked_id").eq("blocker_id", userId),
    supabaseAdmin.from("blocks").select("blocker_id").eq("blocked_id", userId),
  ]);

  const blockedIds = new Set([
    ...(blockedRes.data ?? []).map((r: any) => r.blocked_id),
    ...(blockerRes.data ?? []).map((r: any) => r.blocker_id),
  ]);

  const [postsRes, collabsRes, likesRes, savedPostsRes, savedCollabsRes, collabInterestsRes] = await Promise.all([
    supabaseAdmin
      .from("posts")
      .select(`
        id, user_id, content, tag, image_urls, video_url,
        created_at, likes, comment_count,
        profiles:user_id (id, name, avatar, color, avatar_url, location, skills, role, deleted_at)
      `)
      .order("created_at", { ascending: false })
      .range(OFFSET, OFFSET + FETCH - 1),
    supabaseAdmin
      .from("collabs")
      .select(`
        id, user_id, title, description, looking, skills, image_url, video_url, created_at, candidate_location,
        profiles:user_id (id, name, avatar, color, avatar_url, location, skills, role, deleted_at)
      `)
      .order("created_at", { ascending: false })
      .range(OFFSET, OFFSET + FETCH - 1),
    supabaseAdmin.from("post_likes").select("post_id").eq("user_id", userId),
    supabaseAdmin.from("saved_posts").select("post_id").eq("user_id", userId),
    supabaseAdmin.from("saved_collabs").select("collab_id").eq("user_id", userId),
    supabaseAdmin.from("collab_interests").select("collab_id").eq("user_id", userId),
  ]);

  if (postsRes.error) { res.status(500).json({ success: false, error: postsRes.error.message }); return; }
  if (collabsRes.error) { res.status(500).json({ success: false, error: collabsRes.error.message }); return; }

  const allPosts = (postsRes.data ?? []).filter((p: any) => !blockedIds.has(p.user_id));
  const allCollabs = (collabsRes.data ?? []).filter((c: any) => !blockedIds.has(c.user_id));

  // hasMore: we fetched PAGE_SIZE+1 rows; if we got more than PAGE_SIZE the next page exists
  const hasMorePosts = allPosts.length > PAGE_SIZE;
  const hasMoreCollabs = allCollabs.length > PAGE_SIZE;
  const pagedPosts = allPosts.slice(0, PAGE_SIZE);
  const pagedCollabs = allCollabs.slice(0, PAGE_SIZE);

  const postIds = new Set(pagedPosts.map((p: any) => p.id));
  const collabIds = new Set(pagedCollabs.map((c: any) => c.id));

  const likedSet = new Set((likesRes.data ?? []).filter((r: any) => postIds.has(r.post_id)).map((r: any) => r.post_id));
  const savedPostSet = new Set((savedPostsRes.data ?? []).filter((r: any) => postIds.has(r.post_id)).map((r: any) => r.post_id));
  const savedCollabSet = new Set((savedCollabsRes.data ?? []).filter((r: any) => collabIds.has(r.collab_id)).map((r: any) => r.collab_id));
  const interestedSet = new Set((collabInterestsRes.data ?? []).filter((r: any) => collabIds.has(r.collab_id)).map((r: any) => r.collab_id));

  const enrichedPosts = pagedPosts.map((p: any) => ({
    ...p,
    isLiked: likedSet.has(p.id),
    isSaved: savedPostSet.has(p.id),
    isOwn: p.user_id === userId,
  }));

  const enrichedCollabs = pagedCollabs.map((c: any) => ({
    ...c,
    isInterested: interestedSet.has(c.id),
    isSaved: savedCollabSet.has(c.id),
    isOwn: c.user_id === userId,
  }));

  res.setHeader("Cache-Control", "private, max-age=60, stale-while-revalidate=120");
  res.json({ success: true, data: { posts: enrichedPosts, collabs: enrichedCollabs, page, hasMore: hasMorePosts || hasMoreCollabs } });
}

// ── Posts CRUD ───────────────────────────────────────────────────────────────

export async function createPost(req: AuthRequest, res: Response): Promise<void> {
  const userId = req.user.id;
  const body = req.body as z.infer<typeof createPostSchema>;

  const mod = checkFields({ content: body.content });
  if (!mod.allowed) {
    res.status(422).json({ success: false, error: "Content violates community guidelines", category: mod.category });
    return;
  }

  const { data, error } = await supabaseAdmin
    .from("posts")
    .insert({
      user_id: userId,
      content: body.content,
      tag: body.tag,
      image_urls: body.image_urls ?? [],
      video_url: body.video_url ?? null,
    })
    .select()
    .single();

  if (error) { res.status(500).json({ success: false, error: error.message }); return; }

  // Persist flag for admin review (fire-and-forget, never blocks response)
  if (mod.severity === "flag" && data) {
    recordModerationFlag({
      userId, contentType: "post", contentId: data.id,
      text: body.content, category: mod.category!, matched: mod.matched,
    });
  }

  res.status(201).json({ success: true, data });
}

export async function updatePost(req: AuthRequest, res: Response): Promise<void> {
  const userId = req.user.id;
  const { id } = req.params;
  const body = req.body as z.infer<typeof updatePostSchema>;

  if (body.content) {
    const mod = checkFields({ content: body.content });
    if (!mod.allowed) {
      res.status(422).json({ success: false, error: "Content violates community guidelines" });
      return;
    }
  }

  const { data, error } = await supabaseAdmin
    .from("posts")
    .update({ ...body })
    .eq("id", id)
    .eq("user_id", userId) // enforce ownership
    .select()
    .single();

  if (error) { res.status(500).json({ success: false, error: error.message }); return; }
  if (!data) { res.status(404).json({ success: false, error: "Post not found or not owned by you" }); return; }

  res.json({ success: true, data });
}

export async function deletePost(req: AuthRequest, res: Response): Promise<void> {
  const userId = req.user.id;
  const { id } = req.params;

  // Fetch post to get media URLs for cleanup
  // WHY: was selecting "images"/"video" (wrong column names) — storage cleanup never ran.
  // Correct column names are "image_urls" (array) and "video_url" (text).
  const { data: post } = await supabaseAdmin
    .from("posts")
    .select("user_id, image_urls, video_url")
    .eq("id", id)
    .single();

  if (!post) { res.status(404).json({ success: false, error: "Post not found" }); return; }

  const isAdmin = ["admin", "moderator"].includes(req.user.role ?? "");
  if (post.user_id !== userId && !isAdmin) {
    res.status(403).json({ success: false, error: "Not authorized to delete this post" });
    return;
  }

  // Hard delete
  const { error } = await supabaseAdmin
    .from("posts")
    .delete()
    .eq("id", id);

  if (error) { res.status(500).json({ success: false, error: error.message }); return; }

  // Clean up storage (best-effort)
  const mediaUrls: string[] = [...((post.image_urls as string[] | null) ?? [])];
  if (post.video_url) mediaUrls.push(post.video_url as string);

  for (const url of mediaUrls) {
    const match = url.match(/\/storage\/v1\/object\/public\/posts\/(.+)/);
    if (match) {
      await supabaseAdmin.storage.from("posts").remove([match[1]]).catch(() => {});
    }
  }

  res.json({ success: true, data: null });
}

// ── Likes ────────────────────────────────────────────────────────────────────

export async function likePost(req: AuthRequest, res: Response): Promise<void> {
  const userId = req.user.id;
  const { id } = req.params;

  // Check if post exists and get owner
  const { data: post } = await supabaseAdmin.from("posts").select("user_id").eq("id", id).single();
  if (!post) { res.status(404).json({ success: false, error: "Post not found" }); return; }

  const { error } = await supabaseAdmin
    .from("post_likes")
    .insert({ user_id: userId, post_id: id });

  if (error?.code === "23505") { // duplicate — already liked
    const { data: existing } = await supabaseAdmin.from("posts").select("likes").eq("id", id).single();
    res.status(409).json({ success: false, error: "Already liked", likes: existing?.likes ?? null });
    return;
  }
  if (error) { res.status(500).json({ success: false, error: error.message }); return; }

  const { data: updated } = await supabaseAdmin.from("posts").select("likes").eq("id", id).single();

  if (post.user_id !== userId) {
    const { data: liker } = await supabaseAdmin.from("profiles").select("name").eq("id", userId).single();
    supabaseAdmin.from("notifications").insert({
      user_id: post.user_id,
      type: "like",
      actor_id: userId,
      text: `${liker?.name ?? "Someone"} liked your post`,
      action: `post:${id}`,
      read: false,
    }).then(() => {}, () => {});
  }

  res.json({ success: true, data: { likes: updated?.likes ?? null } });
}

export async function unlikePost(req: AuthRequest, res: Response): Promise<void> {
  const { id } = req.params;
  const userId = req.user.id;

  const { error } = await supabaseAdmin
    .from("post_likes")
    .delete()
    .eq("user_id", userId)
    .eq("post_id", id);

  if (error) { res.status(500).json({ success: false, error: error.message }); return; }

  const { data: updated } = await supabaseAdmin.from("posts").select("likes").eq("id", id).single();
  res.json({ success: true, data: { likes: updated?.likes ?? null } });
}

export async function savePost(req: AuthRequest, res: Response): Promise<void> {
  const { id } = req.params;
  const userId = req.user.id;
  const { error } = await supabaseAdmin.from("saved_posts").insert({ user_id: userId, post_id: id });
  if (error?.code === "23505") { res.status(409).json({ success: false, error: "Already saved" }); return; }
  if (error) { res.status(500).json({ success: false, error: error.message }); return; }
  res.json({ success: true, data: null });
}

export async function unsavePost(req: AuthRequest, res: Response): Promise<void> {
  const { id } = req.params;
  const userId = req.user.id;
  const { error } = await supabaseAdmin.from("saved_posts").delete().eq("user_id", userId).eq("post_id", id);
  if (error) { res.status(500).json({ success: false, error: error.message }); return; }
  res.json({ success: true, data: null });
}

// ── Comments ─────────────────────────────────────────────────────────────────

export async function getComments(req: AuthRequest, res: Response): Promise<void> {
  const { id } = req.params;

  const { data, error } = await supabaseAdmin
    .from("comments")
    .select("id, user_id, parent_id, text, created_at, profiles:user_id (name, username, avatar, color, avatar_url, role)")
    .eq("post_id", id)
    .order("created_at", { ascending: true });

  if (error) { res.status(500).json({ success: false, error: error.message }); return; }
  res.json({ success: true, data });
}

export async function addComment(req: AuthRequest, res: Response): Promise<void> {
  const userId = req.user.id;
  const { id: postId } = req.params;
  const body = req.body as z.infer<typeof createCommentSchema>;

  const mod = checkFields({ text: body.text });
  if (!mod.allowed) {
    res.status(422).json({ success: false, error: "Comment violates community guidelines" });
    return;
  }

  const { data: post } = await supabaseAdmin.from("posts").select("user_id, comment_count").eq("id", postId).single();
  if (!post) { res.status(404).json({ success: false, error: "Post not found" }); return; }

  const { data, error } = await supabaseAdmin
    .from("comments")
    .insert({ user_id: userId, post_id: postId, text: body.text })
    .select()
    .single();

  if (error) { res.status(500).json({ success: false, error: error.message }); return; }

  // Atomic increment — avoids race condition from read-then-write
  await supabaseAdmin.rpc("increment_comment_count", { p_post_id: postId });

  if (mod.severity === "flag" && data) {
    recordModerationFlag({
      userId, contentType: "comment", contentId: data.id,
      text: body.text, category: mod.category!, matched: mod.matched,
    });
  }

  if (post.user_id !== userId) {
    const { data: commenter } = await supabaseAdmin.from("profiles").select("name").eq("id", userId).single();
    supabaseAdmin.from("notifications").insert({
      user_id: post.user_id,
      type: "comment",
      actor_id: userId,
      text: `${commenter?.name ?? "Someone"} commented on your post`,
      subtext: body.text.slice(0, 80),
      action: `/feed?post=${postId}`,
      read: false,
    }).then(() => {}, () => {});
  }

  res.status(201).json({ success: true, data });
}

export async function deleteComment(req: AuthRequest, res: Response): Promise<void> {
  const userId = req.user.id;
  const { commentId } = req.params;
  const isAdmin = ["admin", "moderator"].includes(req.user.role ?? "");

  const { data: comment } = await supabaseAdmin
    .from("comments").select("user_id, post_id").eq("id", commentId).single();

  if (!comment) { res.status(404).json({ success: false, error: "Comment not found" }); return; }
  if (comment.user_id !== userId && !isAdmin) {
    res.status(403).json({ success: false, error: "Not authorized" }); return;
  }

  const { error } = await supabaseAdmin
    .from("comments")
    .delete()
    .eq("id", commentId);

  if (error) { res.status(500).json({ success: false, error: error.message }); return; }

  // Atomic decrement — avoids race condition from read-then-write
  if (comment.post_id) {
    await supabaseAdmin.rpc("decrement_comment_count", { p_post_id: comment.post_id });
  }

  res.json({ success: true, data: null });
}

// ── Collabs ───────────────────────────────────────────────────────────────────

export async function createCollab(req: AuthRequest, res: Response): Promise<void> {
  const userId = req.user.id;
  const body = req.body as z.infer<typeof createCollabSchema>;

  const mod = checkFields({ title: body.title, description: body.description });
  if (!mod.allowed) {
    res.status(422).json({ success: false, error: "Content violates community guidelines" }); return;
  }

  const { data, error } = await supabaseAdmin
    .from("collabs")
    .insert({ user_id: userId, ...body })
    .select()
    .single();

  if (error) { res.status(500).json({ success: false, error: error.message }); return; }
  res.status(201).json({ success: true, data });
}

export async function updateCollab(req: AuthRequest, res: Response): Promise<void> {
  const userId = req.user.id;
  const { id } = req.params;
  const body = req.body as z.infer<typeof updateCollabSchema>;

  if (body.title || body.description) {
    const mod = checkFields({ title: body.title ?? "", description: body.description ?? "" });
    if (!mod.allowed) { res.status(422).json({ success: false, error: "Content violates guidelines" }); return; }
  }

  const { data, error } = await supabaseAdmin
    .from("collabs")
    .update({ ...body })
    .eq("id", id)
    .eq("user_id", userId)
    .select()
    .single();

  if (error) { res.status(500).json({ success: false, error: error.message }); return; }
  if (!data) { res.status(404).json({ success: false, error: "Collab not found or not owned" }); return; }
  res.json({ success: true, data });
}

export async function deleteCollab(req: AuthRequest, res: Response): Promise<void> {
  const userId = req.user.id;
  const { id } = req.params;
  const isAdmin = ["admin", "moderator"].includes(req.user.role ?? "");

  const { data: collab } = await supabaseAdmin.from("collabs").select("user_id").eq("id", id).single();
  if (!collab) { res.status(404).json({ success: false, error: "Collab not found" }); return; }
  if (collab.user_id !== userId && !isAdmin) { res.status(403).json({ success: false, error: "Not authorized" }); return; }

  const { error } = await supabaseAdmin
    .from("collabs")
    .delete()
    .eq("id", id);

  if (error) { res.status(500).json({ success: false, error: error.message }); return; }
  res.json({ success: true, data: null });
}

export async function expressInterest(req: AuthRequest, res: Response): Promise<void> {
  const userId = req.user.id;
  const { id } = req.params;

  const { data: collab } = await supabaseAdmin.from("collabs").select("user_id").eq("id", id).single();
  if (!collab) { res.status(404).json({ success: false, error: "Collab not found" }); return; }

  const { error } = await supabaseAdmin
    .from("collab_interests")
    .insert({ user_id: userId, collab_id: id });

  if (error?.code === "23505") { res.status(409).json({ success: false, error: "Already expressed interest" }); return; }
  if (error) { res.status(500).json({ success: false, error: error.message }); return; }

  if (collab.user_id !== userId) {
    try {
      await supabaseAdmin.from("notifications").insert({
        user_id: collab.user_id,
        actor_id: userId,
        type: "collab_interest",
        text: "is interested in your collab",
        action: `/feed?collab=${id}`,
        read: false,
      });
    } catch (notifErr) {
      console.warn("[posts] Failed to create collab interest notification:", notifErr);
    }
  }

  res.json({ success: true, data: null });
}

export async function removeInterest(req: AuthRequest, res: Response): Promise<void> {
  const { id } = req.params;
  const userId = req.user.id;
  const { error } = await supabaseAdmin.from("collab_interests").delete().eq("user_id", userId).eq("collab_id", id);
  if (error) { res.status(500).json({ success: false, error: error.message }); return; }
  res.json({ success: true, data: null });
}

export async function saveCollab(req: AuthRequest, res: Response): Promise<void> {
  const { id } = req.params;
  const userId = req.user.id;
  const { error } = await supabaseAdmin.from("saved_collabs").insert({ user_id: userId, collab_id: id });
  if (error?.code === "23505") { res.status(409).json({ success: false, error: "Already saved" }); return; }
  if (error) { res.status(500).json({ success: false, error: error.message }); return; }
  res.json({ success: true, data: null });
}

export async function unsaveCollab(req: AuthRequest, res: Response): Promise<void> {
  const { id } = req.params;
  const userId = req.user.id;
  const { error } = await supabaseAdmin.from("saved_collabs").delete().eq("user_id", userId).eq("collab_id", id);
  if (error) { res.status(500).json({ success: false, error: error.message }); return; }
  res.json({ success: true, data: null });
}

// ── Profile: own posts with full data ────────────────────────────────────────

export async function getMyPosts(req: AuthRequest, res: Response): Promise<void> {
  const userId = req.user.id;
  const cursor = req.query.cursor as string | undefined;

  const POST_SELECT = `
    id, user_id, content, tag, image_urls, video_url,
    created_at, likes, comment_count,
    profiles:user_id (id, name, avatar, color, avatar_url, location, role, deleted_at)
  `;

  let q = supabaseAdmin
    .from("posts")
    .select(POST_SELECT)
    .eq("user_id", userId);

  if (cursor) q = q.lt("created_at", cursor);

  q = q.order("created_at", { ascending: false }).limit(PAGE_SIZE + 1);

  const [postsRes, likesRes, savedRes] = await Promise.all([
    q,
    supabaseAdmin.from("post_likes").select("post_id").eq("user_id", userId),
    supabaseAdmin.from("saved_posts").select("post_id").eq("user_id", userId),
  ]);

  if (postsRes.error) { res.status(500).json({ success: false, error: postsRes.error.message }); return; }

  const posts = postsRes.data ?? [];
  const hasMore = posts.length > PAGE_SIZE;
  const page = posts.slice(0, PAGE_SIZE);
  const pageIds = new Set(page.map((p: any) => p.id));
  const likedSet = new Set((likesRes.data ?? []).filter((r: any) => pageIds.has(r.post_id)).map((r: any) => r.post_id));
  const savedSet = new Set((savedRes.data ?? []).filter((r: any) => pageIds.has(r.post_id)).map((r: any) => r.post_id));

  res.setHeader("Cache-Control", "no-store");
  res.json({
    success: true,
    data: {
      posts: page.map((p: any) => ({
        ...p,
        isLiked: likedSet.has(p.id),
        isSaved: savedSet.has(p.id),
        isOwn: true,
      })),
      hasMore,
      nextCursor: page.length > 0 ? page[page.length - 1].created_at : null,
    },
  });
}

// ── Profile: saved posts with full data ──────────────────────────────────────

export async function getMySaved(req: AuthRequest, res: Response): Promise<void> {
  const userId = req.user.id;
  const cursor = req.query.cursor as string | undefined;

  const POST_SELECT = `
    id, user_id, content, tag, image_urls, video_url,
    created_at, likes, comment_count,
    profiles:user_id (id, name, avatar, color, avatar_url, location, role, deleted_at)
  `;

  let savedQuery = supabaseAdmin
    .from("saved_posts")
    .select(`created_at, posts:post_id (${POST_SELECT})`)
    .eq("user_id", userId);

  if (cursor) savedQuery = savedQuery.lt("created_at", cursor);

  savedQuery = savedQuery.order("created_at", { ascending: false }).limit(PAGE_SIZE + 1);

  const [savedRes, likesRes, mySavedRes] = await Promise.all([
    savedQuery,
    supabaseAdmin.from("post_likes").select("post_id").eq("user_id", userId),
    supabaseAdmin.from("saved_posts").select("post_id").eq("user_id", userId),
  ]);

  if (savedRes.error) { res.status(500).json({ success: false, error: savedRes.error.message }); return; }

  const rows = (savedRes.data ?? []).filter((r: any) => r.posts);
  const hasMore = rows.length > PAGE_SIZE;
  const page = rows.slice(0, PAGE_SIZE);
  const likedSet = new Set((likesRes.data ?? []).map((r: any) => r.post_id));
  const savedSet = new Set((mySavedRes.data ?? []).map((r: any) => r.post_id));

  res.setHeader("Cache-Control", "no-store");
  res.json({
    success: true,
    data: {
      posts: page.map((r: any) => ({
        ...r.posts,
        isLiked: likedSet.has(r.posts.id),
        isSaved: savedSet.has(r.posts.id),
        isOwn: r.posts.user_id === userId,
      })),
      hasMore,
      nextCursor: page.length > 0 ? page[page.length - 1].created_at : null,
    },
  });
}

// ── Public: posts for a specific user (viewed by someone else) ───────────────

export async function getUserPosts(req: AuthRequest, res: Response): Promise<void> {
  const viewerId = req.user.id;
  const { userId } = req.params;
  const cursor = req.query.cursor as string | undefined;

  const POST_SELECT = `
    id, user_id, content, tag, image_urls, video_url,
    created_at, likes, comment_count,
    profiles:user_id (id, name, avatar, color, avatar_url, location, role, deleted_at)
  `;

  let q = supabaseAdmin
    .from("posts")
    .select(POST_SELECT)
    .eq("user_id", userId);

  if (cursor) q = q.lt("created_at", cursor);

  q = q.order("created_at", { ascending: false }).limit(PAGE_SIZE + 1);

  const [postsRes, likesRes, savedRes] = await Promise.all([
    q,
    supabaseAdmin.from("post_likes").select("post_id").eq("user_id", viewerId),
    supabaseAdmin.from("saved_posts").select("post_id").eq("user_id", viewerId),
  ]);

  if (postsRes.error) { res.status(500).json({ success: false, error: postsRes.error.message }); return; }

  const posts = postsRes.data ?? [];
  const hasMore = posts.length > PAGE_SIZE;
  const page = posts.slice(0, PAGE_SIZE);
  const pageIds = new Set(page.map((p: any) => p.id));
  const likedSet = new Set((likesRes.data ?? []).filter((r: any) => pageIds.has(r.post_id)).map((r: any) => r.post_id));
  const savedSet = new Set((savedRes.data ?? []).filter((r: any) => pageIds.has(r.post_id)).map((r: any) => r.post_id));

  res.setHeader("Cache-Control", "no-store");
  res.json({
    success: true,
    data: {
      posts: page.map((p: any) => ({
        ...p,
        isLiked: likedSet.has(p.id),
        isSaved: savedSet.has(p.id),
        isOwn: false,
      })),
      hasMore,
      nextCursor: page.length > 0 ? page[page.length - 1].created_at : null,
    },
  });
}
