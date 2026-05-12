// Pure feed scoring functions — no DB calls, no side effects.

export interface PostRow {
  id: string;
  user_id: string;
  content: string;
  tag: string;
  image_urls: string[] | null;
  video_url: string | null;
  created_at: string;
  likes: number;
  comment_count: number;
  profiles: unknown;
}

export interface UserContext {
  connectedIds: Set<string>;        // direct (accepted) connections
  secondDegreeIds: Set<string>;     // friends-of-friends
  groupIds: Set<string>;            // groups the viewer is a member of
  blockedIds: Set<string>;          // blocked + blockers
  affinityMap: Map<string, number>; // target_user_id → affinity score
}

export interface ScoredPost {
  post: PostRow;
  score: number;
  isNew: boolean; // not yet seen
}

// ── Component functions ───────────────────────────────────────────────────────

export function computeRecency(createdAt: string): number {
  const ageHours = (Date.now() - new Date(createdAt).getTime()) / 3_600_000;
  if (ageHours < 2)  return 1.0;
  if (ageHours < 24) return 0.85;
  if (ageHours < 72) return 0.6;
  return 0.3;
}

export function computeEngagementBoost(likes: number, comments: number, saves: number): number {
  // Weights per interaction type
  const raw = likes * 0.04 + comments * 0.08 + saves * 0.12;
  // Logarithmic scaling prevents viral domination
  return Math.min(1.0, Math.log(1 + raw));
}

export function computeCommunityRelevance(sharedGroupCount: number): number {
  if (sharedGroupCount === 0) return 0.3;
  if (sharedGroupCount === 1) return 1.0;
  return 1.1; // multiple shared communities, capped
}

export function computeConnectionStrength(authorId: string, ctx: UserContext): number {
  if ((ctx.affinityMap.get(authorId) ?? 0) > 0) return 1.0; // direct interaction history
  if (ctx.connectedIds.has(authorId))            return 0.6; // mutual connection
  if (ctx.secondDegreeIds.has(authorId))         return 0.3; // second-degree
  return 0.1;
}

// ── Core score formula ────────────────────────────────────────────────────────

export function computeScore(
  post: PostRow,
  ctx: UserContext,
  seenMap: Map<string, number>,
  sharedGroupCounts: Map<string, number>,  // author_id → count of shared groups
  saveCounts: Map<string, number>,         // post_id → total save count
): number {
  const recency            = computeRecency(post.created_at);
  const engagementBoost    = computeEngagementBoost(post.likes ?? 0, post.comment_count ?? 0, saveCounts.get(post.id) ?? 0);
  const communityRelevance = computeCommunityRelevance(sharedGroupCounts.get(post.user_id) ?? 0);
  const connectionStrength = computeConnectionStrength(post.user_id, ctx);

  let score =
    recency            * 0.35 +
    engagementBoost    * 0.30 +
    communityRelevance * 0.20 +
    connectionStrength * 0.15;

  // Apply seen decay
  const seenCount = seenMap.get(post.id) ?? 0;
  if (seenCount === 1)    score *= 0.7;
  else if (seenCount > 1) score *= 0.5;

  return score;
}

// ── Diversity rules ───────────────────────────────────────────────────────────
// Max 3 posts per user in top 20, no consecutive same-user runs.

export function applyDiversityRules(sorted: ScoredPost[], deepScroll = false): ScoredPost[] {
  const DIVERSITY_WINDOW = deepScroll ? 40 : 20;
  const MAX_PER_USER     = 3;

  const authorCount = new Map<string, number>();
  const inWindow: ScoredPost[]  = [];
  const afterWindow: ScoredPost[] = [];

  for (const sp of sorted) {
    const count = authorCount.get(sp.post.user_id) ?? 0;
    if (inWindow.length < DIVERSITY_WINDOW && count < MAX_PER_USER) {
      authorCount.set(sp.post.user_id, count + 1);
      inWindow.push(sp);
    } else {
      afterWindow.push(sp);
    }
  }

  // Break up consecutive same-user posts within the diversity window
  const result: ScoredPost[] = [];
  const deferred: ScoredPost[] = [];

  for (const sp of inWindow) {
    const last = result[result.length - 1];
    if (last && last.post.user_id === sp.post.user_id) {
      deferred.push(sp);
    } else {
      // Try to insert a deferred post before this one
      const idx = deferred.findIndex(d => d.post.user_id !== sp.post.user_id);
      if (idx >= 0) result.push(deferred.splice(idx, 1)[0]);
      result.push(sp);
    }
  }
  result.push(...deferred, ...afterWindow);

  return result;
}

// ── Freshness injection ───────────────────────────────────────────────────────
// Guarantees at least 4 unseen posts in the top 10 (first page only).

export function injectFreshness(diverse: ScoredPost[], unseenPool: ScoredPost[]): ScoredPost[] {
  const TOP      = 10;
  const MIN_NEW  = 4;

  const unseenInTop = diverse.slice(0, TOP).filter(sp => sp.isNew).length;
  if (unseenInTop >= MIN_NEW) return diverse;

  const needed      = MIN_NEW - unseenInTop;
  const diverseIds  = new Set(diverse.map(sp => sp.post.id));
  const candidates  = unseenPool.filter(sp => !diverseIds.has(sp.post.id)).slice(0, needed);
  if (candidates.length === 0) return diverse;

  // Replace seen posts in positions 0–9 with the fresh candidates
  const result = [...diverse];
  let injected = 0;
  for (let i = 0; i < TOP && injected < candidates.length; i++) {
    if (result[i] && !result[i].isNew) {
      result.splice(i, 0, candidates[injected++]);
    }
  }
  return result;
}

// ── Exploration injection ─────────────────────────────────────────────────────
// 10–15% of the feed are posts from low-engagement / new users.

export function injectExploration(posts: ScoredPost[], explorationPool: ScoredPost[]): ScoredPost[] {
  const TARGET     = 25;
  const COUNT      = 3; // ~12% of 25

  const existingIds = new Set(posts.map(sp => sp.post.id));
  const candidates  = explorationPool.filter(sp => !existingIds.has(sp.post.id));
  // Shuffle candidates so it's not always the same exploration posts
  for (let i = candidates.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [candidates[i], candidates[j]] = [candidates[j], candidates[i]];
  }
  const toInject = candidates.slice(0, COUNT);
  if (toInject.length === 0) return posts;

  // Distribute evenly through the feed
  const result = [...posts];
  const step   = Math.max(5, Math.floor(TARGET / (toInject.length + 1)));
  for (let i = 0; i < toInject.length; i++) {
    const pos = Math.min(step * (i + 1), result.length);
    result.splice(pos, 0, toInject[i]);
  }
  return result;
}
