/**
 * Posts + Collabs API
 * Replaces all direct supabase.from("posts"/"collabs"/"comments"/...) calls in Feed.tsx
 */
import { apiGet, apiPost, apiPatch, apiDelete } from "./client";

// ── Feed ─────────────────────────────────────────────────────────────────────

export const getFeed = (page = 0, refresh: "normal" | "quick" = "normal") =>
  apiGet<{ posts: any[]; collabs: any[]; hasMore: boolean; page: number }>(
    `/api/feed?page=${page}&refresh=${refresh}`,
  );

export const markPostsSeen = (postIds: string[]) =>
  apiPost<null>("/api/feed/seen", { postIds });

export const recordAffinity = (targetUserId: string, signal: "view_profile" | "comment" | "message") =>
  apiPost<null>("/api/feed/affinity", { targetUserId, signal });

// ── Posts ─────────────────────────────────────────────────────────────────────

export const createPost = (body: {
  content: string;
  tag: string;
  image_urls?: string[];
  video_url?: string;
}) => apiPost<any>("/api/feed/posts", body);

export const updatePost = (id: string, body: { content?: string; tag?: string; image_urls?: string[] }) =>
  apiPatch<any>(`/api/feed/posts/${id}`, body);

export const deletePost = (id: string) => apiDelete(`/api/feed/posts/${id}`);

// ── Likes ─────────────────────────────────────────────────────────────────────

export const likePost   = (id: string) => apiPost(`/api/feed/posts/${id}/like`);
export const unlikePost = (id: string) => apiDelete(`/api/feed/posts/${id}/like`);

// ── Saves ──────────────────────────────────────────────────────────────────────

export const savePost   = (id: string) => apiPost(`/api/feed/posts/${id}/save`);
export const unsavePost = (id: string) => apiDelete(`/api/feed/posts/${id}/save`);

// ── Comments ──────────────────────────────────────────────────────────────────

export const getComments = (postId: string) =>
  apiGet<any[]>(`/api/feed/posts/${postId}/comments`);

export const addComment = (postId: string, body: { text: string; parentId?: string | null }) =>
  apiPost<any>(`/api/feed/posts/${postId}/comments`, body);

export const deleteComment = (postId: string, commentId: string) =>
  apiDelete(`/api/feed/posts/${postId}/comments/${commentId}`);

// ── Collabs ────────────────────────────────────────────────────────────────────

export const createCollab = (body: {
  title: string;
  description: string;
  looking: string;
  skills: string[];
  image_url?: string;
  video_url?: string;
  candidate_location?: string;
}) => apiPost<any>("/api/feed/collabs", body);

export const updateCollab = (id: string, body: Partial<Parameters<typeof createCollab>[0]>) =>
  apiPatch<any>(`/api/feed/collabs/${id}`, body);

export const deleteCollab = (id: string) => apiDelete(`/api/feed/collabs/${id}`);

// ── Collab interactions ────────────────────────────────────────────────────────

export const expressInterest = (id: string) => apiPost(`/api/feed/collabs/${id}/interest`);
export const removeInterest  = (id: string) => apiDelete(`/api/feed/collabs/${id}/interest`);
export const saveCollab      = (id: string) => apiPost(`/api/feed/collabs/${id}/save`);
export const unsaveCollab    = (id: string) => apiDelete(`/api/feed/collabs/${id}/save`);
