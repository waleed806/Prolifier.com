import { Response } from "express";
import { z } from "zod";
import { supabaseAdmin } from "../lib/supabase";
import { AuthRequest } from "../lib/types";
import { checkFields, recordModerationFlag } from "../services/moderation";
import {
  computeScore,
  applyDiversityRules,
  injectFreshness,
  injectExploration,
  UserContext,
  ScoredPost,
  PostRow,
} from "../services/feedScorer";

const PAGE_SIZE = 15;

// ── User context in-memory cache (2-minute TTL) ───────────────────────────────

interface CachedContext { ctx: UserContext; expiresAt: number; }
const ctxCache = new Map<string, CachedContext>();
const CTX_TTL  = 2 * 60 * 1000;

function chunkArray<T>(arr: T[], size: number): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < arr.length; i += size) out.push(arr.slice(i, i + size));
  return out;
}

async function loadUserContext(userId: string): Promise<UserContext> {
  const hit = ctxCache.get(userId);
  if (hit && Date.now() < hit.expiresAt) return hit.ctx;

  const [blockedRes, blockerRes, connRes, groupRes, affinityRes] = await Promise.all([
    supabaseAdmin.from("blocks").select("blocked_id").eq("blocker_id", userId),
    supabaseAdmin.from("blocks").select("blocker_id").eq("blocked_id", userId),
    supabaseAdmin.from("connections").select("requester_id, receiver_id")
      .eq("status", "accepted").or(`requester_id.eq.${userId},receiver_id.eq.${userId}`),
    supabaseAdmin.from("group_members").select("group_id").eq("user_id", userId),
    supabaseAdmin.from("user_affinity").select("target_user_id, score").eq("user_id", userId),
  ]);

  const blockedIds = new Set<string>([
    ...(blockedRes.data ?? []).map((r: any) => r.blocked_id as string),
    ...(blockerRes.data ?? []).map((r: any) => r.blocker_id as string),
  ]);

  const connectedIds = new Set<string>();
  for (const c of connRes.data ?? []) {
    connectedIds.add((c.requester_id === userId ? c.receiver_id : c.requester_id) as string);
  }

  const groupIds = new Set<string>((groupRes.data ?? []).map((r: any) => r.group_id as string));

  const affinityMap = new Map<string, number>();
  for (const r of affinityRes.data ?? []) {
    affinityMap.set(r.target_user_id as string, r.score as number);
  }

  // Second-degree connections (friends-of-friends), batched in chunks of 100
  const secondDegreeIds = new Set<string>();
  const directArr = Array.from(connectedIds);
  if (directArr.length > 0) {
    for (const chunk of chunkArray(directArr, 100)) {
      const inList = chunk.join(",");
      const { data: sec } = await supabaseAdmin
        .from("connections")
        .select("requester_id, receiver_id")
        .eq("status", "accepted")
        .or(`requester_id.in.(${inList}),receiver_id.in.(${inList})`);
      for (const c of sec ?? []) {
        const cand = connectedIds.has(c.requester_id as string)
          ? (c.receiver_id as string)
          : (c.requester_id as string);
        if (cand !== userId && !connectedIds.has(cand)) secondDegreeIds.add(cand);
      }
    }
  }

  const ctx: UserContext = { connectedIds, secondDegreeIds, groupIds, blockedIds, affinityMap };
  ctxCache.set(userId, { ctx, expiresAt: Date.now() + CTX_TTL });
  return ctx;
}

// Affinity delta per signal type
const AFFINITY_DELTAS: Record<string, number> = {
  view_profile: 0.1,
  comment:      0.3,
  message:      0.5,
};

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

// ── GET /api/feed — scored feed algorithm ─────────────────────────────────────

const POOL_DAYS  = 14;
const POOL_LIMIT = 250;
const PAGE_ZERO_SIZE = 25;
const PAGE_MORE_SIZE = 20;

export async function getFeed(req: AuthRequest, res: Response): Promise<void> {
  const userId      = req.user.id;
  const page        = Math.max(0, parseInt((req.query.page as string) ?? "0", 10));
  const deepScroll  = page > 2;

  // ── 1. User context (cached 2 min) ──────────────────────────────────────────
  const ctx = await loadUserContext(userId);

  // ── 2. Post pool: last 14 days, exclude own posts ───────────────────────────
  const poolSince = new Date(Date.now() - POOL_DAYS * 86_400_000).toISOString();
  const { data: rawPool, error: poolErr } = await supabaseAdmin
    .from("posts")
    .select(`
      id, user_id, content, tag, image_urls, video_url,
      created_at, likes, comment_count,
      profiles:user_id (id, name, avatar, color, avatar_url, location, skills, role, deleted_at)
    `)
    .gt("created_at", poolSince)
    .neq("user_id", userId)
    .order("created_at", { ascending: false })
    .limit(POOL_LIMIT);

  if (poolErr) { res.status(500).json({ success: false, error: poolErr.message }); return; }

  // Filter blocked authors in JS (handles empty blocked set safely)
  const pool: PostRow[] = (rawPool ?? []).filter((p: any) => !ctx.blockedIds.has(p.user_id as string));

  // Cold-start: no posts — return empty feed rather than an error
  if (pool.length === 0) {
    res.setHeader("Cache-Control", "no-store");
    res.json({ success: true, data: { posts: [], collabs: [], hasMore: false, page } });
    return;
  }

  const poolIds        = pool.map(p => p.id);
  const poolAuthorIds  = [...new Set(pool.map(p => p.user_id))];
  const userGroupArr   = Array.from(ctx.groupIds);

  // ── 3. Parallel scoring data ─────────────────────────────────────────────────
  const [
    saveCountsRes,
    seenRes,
    authorGroupRes,
    likesRes,
    savedRes,
  ] = await Promise.all([
    // Total save count per post (for engagement boost)
    supabaseAdmin.from("saved_posts").select("post_id").in("post_id", poolIds),
    // Per-user seen state (feed_seen_posts may not exist until migration runs)
    supabaseAdmin.from("feed_seen_posts")
      .select("post_id, seen_count")
      .eq("user_id", userId)
      .in("post_id", poolIds)
      .then(r => r, () => ({ data: [] as any[] })), // graceful fallback if table absent
    // Author group memberships that overlap with viewer's groups
    poolAuthorIds.length > 0 && userGroupArr.length > 0
      ? supabaseAdmin.from("group_members")
          .select("user_id, group_id")
          .in("user_id", poolAuthorIds)
          .in("group_id", userGroupArr)
      : Promise.resolve({ data: [] as any[] }),
    // Viewer's own likes (for isLiked enrichment)
    supabaseAdmin.from("post_likes").select("post_id").eq("user_id", userId).in("post_id", poolIds),
    // Viewer's own saves (for isSaved enrichment)
    supabaseAdmin.from("saved_posts").select("post_id").eq("user_id", userId).in("post_id", poolIds),
  ]);

  // ── 4. Build scoring maps ────────────────────────────────────────────────────
  const saveCountMap = new Map<string, number>();
  for (const s of (saveCountsRes.data ?? [])) {
    saveCountMap.set(s.post_id as string, (saveCountMap.get(s.post_id as string) ?? 0) + 1);
  }

  const seenMap = new Map<string, number>();
  for (const r of (seenRes.data ?? [])) {
    seenMap.set(r.post_id as string, r.seen_count as number);
  }

  const sharedGroupCounts = new Map<string, number>();
  for (const m of (authorGroupRes.data ?? [])) {
    sharedGroupCounts.set(m.user_id as string, (sharedGroupCounts.get(m.user_id as string) ?? 0) + 1);
  }

  const likedSet = new Set((likesRes.data ?? []).map((r: any) => r.post_id as string));
  const savedSet = new Set((savedRes.data  ?? []).map((r: any) => r.post_id as string));

  // ── 5. Score all posts ───────────────────────────────────────────────────────
  const scored: ScoredPost[] = pool.map(post => ({
    post,
    score: computeScore(post, ctx, seenMap, sharedGroupCounts, saveCountMap),
    isNew: !seenMap.has(post.id),
  }));

  // Sort descending
  scored.sort((a, b) => b.score - a.score);

  // ── 6. Exploration pool: low-engagement posts (new/obscure users) ────────────
  const explorationPool = scored.filter(sp => (sp.post.likes ?? 0) + (sp.post.comment_count ?? 0) < 5);
  const unseenPool      = scored.filter(sp => sp.isNew);

  // ── 7. Apply diversity + freshness + exploration (first page only) ───────────
  let diverse = applyDiversityRules(scored, deepScroll);

  if (page === 0) {
    diverse = injectFreshness(diverse, unseenPool);
    diverse = injectExploration(diverse, explorationPool);
  }

  // ── 8. Paginate with 70/30 unseen/seen ratio on load-more pages ──────────────
  let pagePosts: ScoredPost[];
  let hasMore: boolean;

  if (page === 0) {
    pagePosts = diverse.slice(0, PAGE_ZERO_SIZE);
    hasMore   = diverse.length > PAGE_ZERO_SIZE;
  } else {
    // 70% unseen, 30% seen (relaxed to 50/50 on deep scroll)
    const unseenRatio = deepScroll ? 0.5 : 0.7;
    const unseenCount = Math.round(PAGE_MORE_SIZE * unseenRatio);
    const seenCount   = PAGE_MORE_SIZE - unseenCount;

    // Offset into the sorted lists by prior pages already consumed
    const priorOffset = PAGE_ZERO_SIZE + (page - 1) * PAGE_MORE_SIZE;

    const unseenBatch = diverse.filter(sp => sp.isNew)  .slice(priorOffset, priorOffset + unseenCount);
    const seenBatch   = diverse.filter(sp => !sp.isNew) .slice(priorOffset, priorOffset + seenCount);
    pagePosts         = [...unseenBatch, ...seenBatch].slice(0, PAGE_MORE_SIZE);
    hasMore           = diverse.length > priorOffset + PAGE_MORE_SIZE;
  }

  // ── 9. Enrich with viewer-specific flags ─────────────────────────────────────
  const enriched = pagePosts.map(sp => ({
    ...sp.post,
    isLiked: likedSet.has(sp.post.id),
    isSaved: savedSet.has(sp.post.id),
    isOwn:   sp.post.user_id === userId,
    _score:  Math.round(sp.score * 1000) / 1000, // debug field (strip in prod if desired)
  }));

  res.setHeader("Cache-Control", "no-store");
  res.json({ success: true, data: { posts: enriched, collabs: [], hasMore, page } });
}

// ── POST /api/feed/seen — mark posts as seen (called after ≥2s visibility) ───

export async function markPostsSeen(req: AuthRequest, res: Response): Promise<void> {
  const userId  = req.user.id;
  const postIds = ((req.body as any)?.postIds ?? []) as string[];
  if (!Array.isArray(postIds) || postIds.length === 0) {
    res.json({ success: true, data: null }); return;
  }
  const ids = postIds.slice(0, 50); // cap batch size
  // upsert_feed_seen increments seen_count on conflict
  await supabaseAdmin
    .rpc("upsert_feed_seen", { p_user_id: userId, p_post_ids: ids })
    .then(() => {}, () => {
      // Fallback if migration hasn't run yet
      const now = new Date().toISOString();
      supabaseAdmin.from("feed_seen_posts").upsert(
        ids.map(id => ({ user_id: userId, post_id: id, seen_count: 1, first_seen_at: now, last_seen_at: now })),
        { onConflict: "user_id,post_id" }
      ).then(() => {}, () => {});
    });
  res.json({ success: true, data: null });
}

// ── POST /api/feed/affinity — record an interaction signal for personalization ─

export async function recordAffinity(req: AuthRequest, res: Response): Promise<void> {
  const userId       = req.user.id;
  const { targetUserId, signal } = (req.body as any) ?? {};
  if (!targetUserId || !signal) { res.json({ success: true, data: null }); return; }

  const delta = AFFINITY_DELTAS[signal as string] ?? 0.1;
  await supabaseAdmin
    .rpc("upsert_user_affinity", { p_user_id: userId, p_target_id: targetUserId, p_delta: delta })
    .then(() => {}, () => {});

  // Invalidate context cache so the new affinity is reflected on next feed load
  ctxCache.delete(userId);
  res.json({ success: true, data: null });
}

// ── Discover ─────────────────────────────────────────────────────────────────

export async function getDiscover(req: AuthRequest, res: Response): Promise<void> {
  const userId = req.user.id;
  const page = Math.max(0, parseInt(req.query.page as string ?? "0", 10));
  const POOL = PAGE_SIZE * 3;
  const OFFSET = page * PAGE_SIZE;

  // Fetch user's skills and connections to allow soft-relevance and network diversity
  const [blockedRes, blockerRes, profileRes, connectionsRes] = await Promise.all([
    supabaseAdmin.from("blocks").select("blocked_id").eq("blocker_id", userId),
    supabaseAdmin.from("blocks").select("blocker_id").eq("blocked_id", userId),
    supabaseAdmin.from("profiles").select("skills").eq("id", userId).single(),
    supabaseAdmin
      .from("connections")
      .select("requester_id, receiver_id")
      .eq("status", "accepted")
      .or(`requester_id.eq.${userId},receiver_id.eq.${userId}`),
  ]);

  const blockedIds = new Set([
    ...(blockedRes.data ?? []).map((r: any) => r.blocked_id),
    ...(blockerRes.data ?? []).map((r: any) => r.blocker_id),
  ]);

  const connectedIds = new Set(
    (connectionsRes.data ?? []).map((r: any) =>
      r.requester_id === userId ? r.receiver_id : r.requester_id,
    ),
  );

  const userSkills: string[] = (profileRes.data as any)?.skills ?? [];

  // Fetch a large pool sorted by engagement (trending)
  const [postsRes, collabsRes, likesRes, savedPostsRes, savedCollabsRes, collabInterestsRes] = await Promise.all([
    supabaseAdmin
      .from("posts")
      .select(`
        id, user_id, content, tag, image_urls, video_url,
        created_at, likes, comment_count,
        profiles:user_id (id, name, avatar, color, avatar_url, location, skills, role, deleted_at)
      `)
      .order("likes", { ascending: false })
      .order("comment_count", { ascending: false })
      .order("created_at", { ascending: false })
      .limit(POOL),
    supabaseAdmin
      .from("collabs")
      .select(`
        id, user_id, title, description, looking, skills, image_url, video_url, created_at, candidate_location,
        profiles:user_id (id, name, avatar, color, avatar_url, location, skills, role, deleted_at)
      `)
      .order("created_at", { ascending: false })
      .limit(POOL),
    supabaseAdmin.from("post_likes").select("post_id").eq("user_id", userId),
    supabaseAdmin.from("saved_posts").select("post_id").eq("user_id", userId),
    supabaseAdmin.from("saved_collabs").select("collab_id").eq("user_id", userId),
    supabaseAdmin.from("collab_interests").select("collab_id").eq("user_id", userId),
  ]);

  if (postsRes.error) { res.status(500).json({ success: false, error: postsRes.error.message }); return; }
  if (collabsRes.error) { res.status(500).json({ success: false, error: collabsRes.error.message }); return; }

  const allPosts = (postsRes.data ?? []).filter((p: any) => !blockedIds.has(p.user_id));
  const allCollabs = (collabsRes.data ?? []).filter((c: any) => !blockedIds.has(c.user_id));

  // Bucket posts: trending (high engagement) | relevant (skill match) | fresh (new creators)
  const seenAuthors = new Set<string>();

  type BucketedPost = { item: any; bucket: "trending" | "relevant" | "fresh" };

  const bucketPost = (p: any): BucketedPost => {
    const isTrending = (p.likes ?? 0) + (p.comment_count ?? 0) * 2 >= 5;
    const isRelevant = userSkills.some(us =>
      (p.tag ?? "").toLowerCase().includes(us.toLowerCase()),
    );
    if (isTrending) return { item: p, bucket: "trending" };
    if (isRelevant) return { item: p, bucket: "relevant" };
    return { item: p, bucket: "fresh" };
  };

  const bucketed = allPosts.map(bucketPost);
  const trending = bucketed.filter(b => b.bucket === "trending").map(b => b.item);
  const relevant = bucketed.filter(b => b.bucket === "relevant" && b.item.likes + (b.item.comment_count ?? 0) < 5).map(b => b.item);
  const fresh = bucketed.filter(b => b.bucket === "fresh").map(b => b.item);

  // Interleave buckets: 2 trending, 1 relevant, 1 fresh (repeating pattern)
  // then fill remainder from trending
  const interleaved: any[] = [];
  let ti = 0, ri = 0, fi = 0;
  while (interleaved.length < POOL) {
    if (ti < trending.length) interleaved.push(trending[ti++]);
    if (ti < trending.length) interleaved.push(trending[ti++]);
    if (ri < relevant.length) interleaved.push(relevant[ri++]);
    if (fi < fresh.length) interleaved.push(fresh[fi++]);
    if (ti >= trending.length && ri >= relevant.length && fi >= fresh.length) break;
  }

  // Inject light randomness: shuffle within windows of 8 to prevent strict determinism
  const shuffled: any[] = [];
  for (let i = 0; i < interleaved.length; i += 8) {
    const window = interleaved.slice(i, i + 8);
    // Fisher-Yates on the window
    for (let j = window.length - 1; j > 0; j--) {
      const k = Math.floor(Math.random() * (j + 1));
      [window[j], window[k]] = [window[k], window[j]];
    }
    shuffled.push(...window);
  }

  // Enforce author diversity: max 2 per author in the final page, prioritizing new creators
  const authorCount: Record<string, number> = {};
  const diversePosts = shuffled.filter((p: any) => {
    const isNew = !connectedIds.has(p.user_id) && !seenAuthors.has(p.user_id);
    const count = authorCount[p.user_id] ?? 0;
    const maxPerAuthor = isNew ? 1 : 2;
    if (count >= maxPerAuthor) return false;
    authorCount[p.user_id] = count + 1;
    seenAuthors.add(p.user_id);
    return true;
  });

  // Paginate
  const pagedPosts = diversePosts.slice(OFFSET, OFFSET + PAGE_SIZE);
  const pagedCollabs = allCollabs
    .sort((a: any, b: any) => (b.created_at > a.created_at ? 1 : b.created_at < a.created_at ? -1 : 0))
    .slice(OFFSET, OFFSET + PAGE_SIZE);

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
  res.json({ success: true, data: { posts: enrichedPosts, collabs: enrichedCollabs, page, hasMore: diversePosts.length > OFFSET + PAGE_SIZE } });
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
    res.status(409).json({ success: false, error: "Already liked" });
    return;
  }
  if (error) { res.status(500).json({ success: false, error: error.message }); return; }

  // posts.likes is updated atomically by the on_post_like DB trigger — no manual update needed.
  res.json({ success: true, data: null });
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

  // posts.likes is decremented atomically by the on_post_like DB trigger — no manual update needed.
  res.json({ success: true, data: null });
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

  // Keep comment_count in sync
  await supabaseAdmin.from("posts")
    .update({ comment_count: (post.comment_count ?? 0) + 1 })
    .eq("id", postId);

  if (mod.severity === "flag" && data) {
    recordModerationFlag({
      userId, contentType: "comment", contentId: data.id,
      text: body.text, category: mod.category!, matched: mod.matched,
    });
  }

  if (post.user_id !== userId) {
    try {
      await supabaseAdmin.from("notifications").insert({
        user_id: post.user_id,
        type: "comment",
        text: "commented on your post",
        subtext: body.text.slice(0, 80),
        action: `/feed?post=${postId}`,
        read: false,
      });
    } catch (notifErr) {
      console.warn("[posts] Failed to create comment notification:", notifErr);
    }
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

  // Keep comment_count in sync — decrement, floor at 0
  if (comment.post_id) {
    const { data: post } = await supabaseAdmin.from("posts").select("comment_count").eq("id", comment.post_id).single();
    if (post) {
      await supabaseAdmin.from("posts")
        .update({ comment_count: Math.max(0, (post.comment_count ?? 1) - 1) })
        .eq("id", comment.post_id);
    }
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
