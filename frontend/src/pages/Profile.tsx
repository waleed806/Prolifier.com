import { useState, useRef, useEffect, useCallback } from "react";
import { useNavigate } from "react-router-dom";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import {
  MapPin, Github, Globe, Twitter, Edit, Check, X, Camera,
  MessageCircle, Bookmark, Users, LayoutGrid,
  AtSign, Loader2, ArrowLeft,
} from "lucide-react";
import {
  Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription, DialogFooter,
} from "@/components/ui/dialog";
import Layout from "@/components/Layout";
import CropModal from "@/components/CropModal";
import { toast } from "@/hooks/use-toast";
import { useUser } from "@/context/UserContext";
import { supabase } from "@/lib/supabase";
import { isAbortError } from "@/api/client";
import { uploadAvatar, removeAvatar } from "@/api/uploads";
import { checkUsername, setUsername as apiSetUsername } from "@/api/users";
import {
  updatePost, deletePost,
  likePost, unlikePost, savePost, unsavePost,
  getMyPosts, getMySaved,
} from "@/api/posts";
import { LOCATIONS } from "@/lib/locations";
import { PostCard, Post, FeedSkeleton, timeAgo } from "@/components/PostCard";

export const TERMS_AND_PRIVACY = `TERMS OF SERVICE

Last updated: March 2025

1. Acceptance of Terms
By using Prolifier ("the App"), you agree to be bound by these Terms of Service. If you do not agree, please discontinue use of the App immediately.

2. User Accounts
You are responsible for maintaining the confidentiality of your account credentials. You must be at least 18 years of age to use Prolifier. You agree to provide accurate information when creating your account.

3. User Content
You retain ownership of content you post. By posting content on Prolifier, you grant us a non-exclusive license to display and share it within the platform. You agree not to post content that is illegal, harmful, defamatory, or violates the rights of others.

4. Prohibited Conduct
You may not use Prolifier to spam, harass, impersonate others, or engage in any fraudulent activity. You may not attempt to gain unauthorized access to any part of the service.

5. Termination
We reserve the right to suspend or terminate your account at any time for violations of these terms or for any other reason at our discretion.

6. Disclaimer of Warranties
Prolifier is provided "as is" without warranties of any kind. We do not guarantee uninterrupted or error-free service.

7. Limitation of Liability
To the maximum extent permitted by law, Prolifier shall not be liable for any indirect, incidental, or consequential damages arising from your use of the App.

8. Changes to Terms
We may update these terms at any time. Continued use of the App after changes constitutes acceptance of the new terms.

9. Contact
For questions about these terms, contact us at prolifiersupport@gmail.com

─────────────────────────────────────────────────

PRIVACY POLICY

Last updated: March 2025

1. Information We Collect
We collect information you provide directly, including your name, email address, profile details (bio, skills, location, project), and any content you post. We also collect usage data such as login activity and features accessed.

2. How We Use Your Information
We use your information to operate and improve the App, to connect you with other users, and to send important service-related communications. We do not use your information for advertising purposes.

3. Sharing Your Information
We do not sell your personal data to third parties. We may share data with service providers (such as Supabase for database and authentication services) who assist in operating the App, under strict confidentiality agreements.

4. Data Storage and Security
Your data is stored securely using industry-standard encryption and security practices. We cannot guarantee absolute security of any internet-based service.

5. Your Rights
You may update or delete your account and associated data at any time from your profile settings. Upon account deletion, your data will be permanently removed within 7 days.

6. Cookies and Local Storage
We use essential session cookies for authentication purposes only. We do not use tracking or advertising cookies. Some preferences (such as theme and blocked users) are stored locally on your device.

7. Children's Privacy
Prolifier is not intended for users under the age of 18. We do not knowingly collect information from minors.

8. Changes to This Policy
We may update this Privacy Policy from time to time. We will notify you of significant changes via in-app notification.

9. Contact
For privacy-related questions or concerns, please contact us at prolifiersupport@gmail.com`;

type TabType = "posts" | "connections" | "saved";
type Connection = { id: string; name: string; avatar: string; color: string; avatarUrl?: string; location?: string };

function mapApiPost(p: any, currentUserId: string): Post {
  return {
    id: p.id,
    user_id: p.user_id,
    author: p.profiles?.deleted_at ? "Deleted Account" : (p.profiles?.name || "Unknown"),
    avatar: p.profiles?.deleted_at ? "?" : (p.profiles?.avatar || "?"),
    avatarUrl: p.profiles?.deleted_at ? undefined : (p.profiles?.avatar_url || undefined),
    avatarColor: p.profiles?.deleted_at ? "bg-muted-foreground" : (p.profiles?.color || "bg-primary"),
    location: p.profiles?.deleted_at ? "" : (p.profiles?.location || ""),
    authorDeleted: !!p.profiles?.deleted_at,
    authorRole: p.profiles?.role || "user",
    tag: p.tag,
    time: timeAgo(p.created_at),
    createdAt: p.created_at,
    content: p.content,
    images: p.image_urls?.length > 0 ? p.image_urls : (p.image_url ? [p.image_url] : []),
    video: p.video_url || undefined,
    likes: p.likes || 0,
    commentCount: p.comment_count || 0,
    isOwn: p.isOwn ?? (p.user_id === currentUserId),
    comments: [],
  };
}

// ── Terms full-page overlay ───────────────────────────────────────────────────
function TermsView({ onClose }: { onClose: () => void }) {
  return (
    <Layout>
      <div className="max-w-2xl mx-auto px-4 py-6">
        <button onClick={onClose}
          className="flex items-center gap-1.5 text-sm text-muted-foreground hover:text-foreground transition-colors mb-5">
          <ArrowLeft className="h-4 w-4" /> Back to Profile
        </button>
        <h1 className="text-xl font-bold text-foreground mb-4">Terms & Privacy Policy</h1>
        <div className="rounded-xl border border-border bg-card p-5">
          <pre className="text-sm text-foreground leading-relaxed whitespace-pre-wrap font-sans">
            {TERMS_AND_PRIVACY}
          </pre>
        </div>
      </div>
    </Layout>
  );
}

export default function Profile() {
  const navigate = useNavigate();
  const { user, updateUser } = useUser();

  const USERNAME_RE = /^[a-z0-9_]{3,20}$/;

  // Terms overlay
  const [showTerms, setShowTerms] = useState(false);

  // ── Edit state ────────────────────────────────────────────────────────────
  const [editing, setEditing]             = useState(false);
  const [saving, setSaving]               = useState(false);
  const [draftName, setDraftName]         = useState("");
  const [draftUsername, setDraftUsername] = useState("");
  const [draftUsernameStatus, setDraftUsernameStatus] = useState<"idle" | "checking" | "available" | "taken" | "invalid" | "same">("idle");
  const usernameTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [draftLocation, setDraftLocation] = useState("");
  const [draftBio, setDraftBio]           = useState("");
  const [draftProject, setDraftProject]   = useState("");
  const [draftGithub, setDraftGithub]     = useState("");
  const [draftWebsite, setDraftWebsite]   = useState("");
  const [draftTwitter, setDraftTwitter]   = useState("");

  // Name change cooldown timer
  const [nameCountdown, setNameCountdown] = useState<string | null>(null);
  useEffect(() => {
    if (!user.nameChangedAt) { setNameCountdown(null); return; }
    const update = () => {
      const elapsed = Date.now() - new Date(user.nameChangedAt!).getTime();
      const remaining = 24 * 60 * 60 * 1000 - elapsed;
      if (remaining <= 0) { setNameCountdown(null); return; }
      const h = Math.floor(remaining / 3_600_000);
      const m = Math.floor((remaining % 3_600_000) / 60_000);
      const s = Math.floor((remaining % 60_000) / 1_000);
      setNameCountdown(`${h}h ${m}m ${s}s`);
    };
    update();
    const id = setInterval(update, 1000);
    return () => clearInterval(id);
  }, [user.nameChangedAt]);

  // Location autocomplete
  const [locationQuery, setLocationQuery]               = useState("");
  const [showLocationDropdown, setShowLocationDropdown] = useState(false);
  const locationRef = useRef<HTMLDivElement>(null);

  // Avatar
  const avatarRef = useRef<HTMLInputElement>(null);
  const [avatarUrl, setAvatarUrl]           = useState<string | null>(user.avatarUrl || null);
  const [avatarUploading, setAvatarUploading] = useState(false);
  const [cropSrc, setCropSrc]               = useState<string | null>(null);
  useEffect(() => { if (user.avatarUrl) setAvatarUrl(user.avatarUrl); }, [user.avatarUrl]);

  // Analytics counts
  const [analytics, setAnalytics] = useState({ postCount: 0, connectionCount: 0, savedCount: 0 });

  // ── Tab state ─────────────────────────────────────────────────────────────
  const [activeTab, setActiveTab] = useState<TabType>("posts");
  const loadedTabsRef = useRef<Set<TabType>>(new Set());

  // ── Posts tab state ───────────────────────────────────────────────────────
  const [userPosts, setUserPosts]         = useState<Post[]>([]);
  const [postsLoading, setPostsLoading]   = useState(false);
  const [postsHasMore, setPostsHasMore]   = useState(false);
  const [postsLoadingMore, setPostsLoadingMore] = useState(false);
  const postsCursorRef = useRef<string | null>(null);
  const postsEndRef    = useRef<HTMLDivElement | null>(null);

  // ── Connections tab state ─────────────────────────────────────────────────
  const [connections, setConnections]       = useState<Connection[]>([]);
  const [connectionsLoading, setConnectionsLoading] = useState(false);

  // ── Saved tab state ───────────────────────────────────────────────────────
  const [savedPosts, setSavedPosts]       = useState<Post[]>([]);
  const [savedLoading, setSavedLoading]   = useState(false);
  const [savedHasMore, setSavedHasMore]   = useState(false);
  const [savedLoadingMore, setSavedLoadingMore] = useState(false);
  const savedCursorRef = useRef<string | null>(null);
  const savedEndRef    = useRef<HTMLDivElement | null>(null);

  // ── Shared like/save sets ─────────────────────────────────────────────────
  const [likedPostsSet, setLikedPostsSet] = useState<Set<string>>(new Set());
  const [savedPostsSet, setSavedPostsSet] = useState<Set<string>>(new Set());

  // ── Edit/delete dialogs ───────────────────────────────────────────────────
  const [editingPost, setEditingPost]   = useState<Post | null>(null);
  const [editContent, setEditContent]   = useState("");
  const [editTag, setEditTag]           = useState("");
  const [deletePostId, setDeletePostId] = useState<string | null>(null);

  const initials = user.name.split(" ").filter(Boolean).map(w => w[0]).join("").slice(0, 2).toUpperCase() || "?";

  // ── Analytics ─────────────────────────────────────────────────────────────
  const loadAnalytics = useCallback(async () => {
    if (!user.id) return;
    try {
      const [postsRes, connSentRes, connRecvRes, savedRes] = await Promise.all([
        (supabase as any).from("posts").select("id", { count: "exact", head: true }).eq("user_id", user.id),
        (supabase as any).from("connections").select("id", { count: "exact", head: true }).eq("requester_id", user.id).eq("status", "accepted"),
        (supabase as any).from("connections").select("id", { count: "exact", head: true }).eq("receiver_id", user.id).eq("status", "accepted"),
        (supabase as any).from("saved_posts").select("post_id", { count: "exact", head: true }).eq("user_id", user.id),
      ]);
      setAnalytics({
        postCount: postsRes.count || 0,
        connectionCount: (connSentRes.count || 0) + (connRecvRes.count || 0),
        savedCount: savedRes.count || 0,
      });
    } catch { /* silent */ }
  }, [user.id]);

  useEffect(() => { if (user.id) loadAnalytics(); }, [user.id, loadAnalytics]);

  // Close location dropdown on outside click
  useEffect(() => {
    if (!showLocationDropdown) return;
    const handler = (e: MouseEvent) => {
      if (locationRef.current && !locationRef.current.contains(e.target as Node)) {
        setShowLocationDropdown(false);
      }
    };
    document.addEventListener("mousedown", handler);
    return () => document.removeEventListener("mousedown", handler);
  }, [showLocationDropdown]);

  // ── Data loaders ──────────────────────────────────────────────────────────

  const loadPosts = useCallback(async () => {
    if (loadedTabsRef.current.has("posts")) return;
    setPostsLoading(true);
    setUserPosts([]);
    postsCursorRef.current = null;
    try {
      const data = await getMyPosts();
      const mapped = (data.posts || []).map(p => mapApiPost(p, user.id));
      setUserPosts(mapped);
      setPostsHasMore(data.hasMore);
      postsCursorRef.current = data.nextCursor ?? null;
      setLikedPostsSet(prev => {
        const next = new Set(prev);
        (data.posts || []).forEach((p: any) => { if (p.isLiked) next.add(p.id); });
        return next;
      });
      setSavedPostsSet(prev => {
        const next = new Set(prev);
        (data.posts || []).forEach((p: any) => { if (p.isSaved) next.add(p.id); });
        return next;
      });
      loadedTabsRef.current.add("posts");
    } catch { /* silent */ }
    setPostsLoading(false);
  }, [user.id]);

  const loadConnections = useCallback(async () => {
    if (loadedTabsRef.current.has("connections")) return;
    setConnectionsLoading(true);
    try {
      const [reqRes, recRes] = await Promise.all([
        (supabase as any).from("connections").select("receiver_id").eq("requester_id", user.id).eq("status", "accepted"),
        (supabase as any).from("connections").select("requester_id").eq("receiver_id", user.id).eq("status", "accepted"),
      ]);
      const ids = [
        ...(reqRes.data || []).map((r: any) => r.receiver_id),
        ...(recRes.data || []).map((r: any) => r.requester_id),
      ];
      if (ids.length === 0) { setConnections([]); setConnectionsLoading(false); return; }
      const { data: profiles } = await (supabase as any).from("profiles")
        .select("id, name, avatar, color, avatar_url, location")
        .in("id", ids);
      setConnections((profiles || []).map((p: any) => ({
        id: p.id, name: p.name || "Unknown", avatar: p.avatar || "?",
        color: p.color || "bg-primary",
        avatarUrl: p.avatar_url || undefined,
        location: p.location || "",
      })));
      loadedTabsRef.current.add("connections");
    } catch { /* silent */ }
    setConnectionsLoading(false);
  }, [user.id]);

  const loadSaved = useCallback(async () => {
    if (loadedTabsRef.current.has("saved")) return;
    setSavedLoading(true);
    setSavedPosts([]);
    savedCursorRef.current = null;
    try {
      const data = await getMySaved();
      const mapped = (data.posts || []).map(p => mapApiPost(p, user.id));
      setSavedPosts(mapped);
      setSavedHasMore(data.hasMore);
      savedCursorRef.current = data.nextCursor ?? null;
      setLikedPostsSet(prev => {
        const next = new Set(prev);
        (data.posts || []).forEach((p: any) => { if (p.isLiked) next.add(p.id); });
        return next;
      });
      setSavedPostsSet(prev => {
        const next = new Set(prev);
        (data.posts || []).forEach((p: any) => { if (p.isSaved) next.add(p.id); });
        return next;
      });
      loadedTabsRef.current.add("saved");
    } catch { /* silent */ }
    setSavedLoading(false);
  }, [user.id]);

  // Load default tab on mount
  useEffect(() => {
    if (user.id) loadPosts();
  }, [user.id, loadPosts]);

  // Switch tabs — trigger data load if first visit
  const switchTab = useCallback((tab: TabType) => {
    setActiveTab(tab);
    if (tab === "posts") loadPosts();
    else if (tab === "connections") loadConnections();
    else if (tab === "saved") loadSaved();
  }, [loadPosts, loadConnections, loadSaved]);

  // ── Infinite scroll — Posts ───────────────────────────────────────────────
  useEffect(() => {
    if (!postsEndRef.current) return;
    const obs = new IntersectionObserver(entries => {
      if (entries[0].isIntersecting && postsHasMore && !postsLoadingMore && activeTab === "posts") {
        loadMorePosts();
      }
    }, { threshold: 0.1 });
    obs.observe(postsEndRef.current);
    return () => obs.disconnect();
  }, [postsHasMore, postsLoadingMore, activeTab]);

  // ── Infinite scroll — Saved ───────────────────────────────────────────────
  useEffect(() => {
    if (!savedEndRef.current) return;
    const obs = new IntersectionObserver(entries => {
      if (entries[0].isIntersecting && savedHasMore && !savedLoadingMore && activeTab === "saved") {
        loadMoreSaved();
      }
    }, { threshold: 0.1 });
    obs.observe(savedEndRef.current);
    return () => obs.disconnect();
  }, [savedHasMore, savedLoadingMore, activeTab]);

  const loadMorePosts = async () => {
    if (!postsHasMore || postsLoadingMore || !postsCursorRef.current) return;
    setPostsLoadingMore(true);
    try {
      const data = await getMyPosts(postsCursorRef.current);
      const mapped = (data.posts || []).map(p => mapApiPost(p, user.id));
      setUserPosts(prev => [...prev, ...mapped]);
      setPostsHasMore(data.hasMore);
      postsCursorRef.current = data.nextCursor ?? null;
    } catch { /* silent */ }
    setPostsLoadingMore(false);
  };

  const loadMoreSaved = async () => {
    if (!savedHasMore || savedLoadingMore || !savedCursorRef.current) return;
    setSavedLoadingMore(true);
    try {
      const data = await getMySaved(savedCursorRef.current);
      const mapped = (data.posts || []).map(p => mapApiPost(p, user.id));
      setSavedPosts(prev => [...prev, ...mapped]);
      setSavedHasMore(data.hasMore);
      savedCursorRef.current = data.nextCursor ?? null;
    } catch { /* silent */ }
    setSavedLoadingMore(false);
  };

  // ── Interaction handlers ──────────────────────────────────────────────────

  const handleLike = useCallback(async (postId: string) => {
    const wasLiked = likedPostsSet.has(postId);
    setLikedPostsSet(prev => {
      const next = new Set(prev);
      wasLiked ? next.delete(postId) : next.add(postId);
      return next;
    });
    const updateLikes = (posts: Post[]) =>
      posts.map(p => p.id === postId ? { ...p, likes: wasLiked ? p.likes - 1 : p.likes + 1 } : p);
    setUserPosts(prev => updateLikes(prev));
    setSavedPosts(prev => updateLikes(prev));
    try {
      if (wasLiked) await unlikePost(postId);
      else await likePost(postId);
    } catch {
      setLikedPostsSet(prev => {
        const next = new Set(prev);
        wasLiked ? next.add(postId) : next.delete(postId);
        return next;
      });
      const revert = (posts: Post[]) =>
        posts.map(p => p.id === postId ? { ...p, likes: wasLiked ? p.likes + 1 : p.likes - 1 } : p);
      setUserPosts(prev => revert(prev));
      setSavedPosts(prev => revert(prev));
    }
  }, [likedPostsSet]);

  const handleSave = useCallback(async (postId: string) => {
    const wasSaved = savedPostsSet.has(postId);
    setSavedPostsSet(prev => {
      const next = new Set(prev);
      wasSaved ? next.delete(postId) : next.add(postId);
      return next;
    });
    try {
      if (wasSaved) await unsavePost(postId);
      else await savePost(postId);
    } catch {
      setSavedPostsSet(prev => {
        const next = new Set(prev);
        wasSaved ? next.add(postId) : next.delete(postId);
        return next;
      });
    }
  }, [savedPostsSet]);

  const handleShare = useCallback((postId: string) => {
    const url = `${window.location.origin}/post/${postId}`;
    navigator.clipboard?.writeText(url).then(() => toast({ title: "Link copied!" })).catch(() => {});
  }, []);

  const handleEditPostSave = async () => {
    if (!editingPost || !editContent.trim()) return;
    await updatePost(editingPost.id, { content: editContent.trim(), tag: editTag });
    const updated = { ...editingPost, content: editContent.trim(), tag: editTag };
    setUserPosts(prev => prev.map(p => p.id === editingPost.id ? updated : p));
    setSavedPosts(prev => prev.map(p => p.id === editingPost.id ? updated : p));
    setEditingPost(null);
    toast({ title: "Post updated!" });
  };

  const handleDeletePost = async (postId: string) => {
    setUserPosts(prev => prev.filter(p => p.id !== postId));
    setSavedPosts(prev => prev.filter(p => p.id !== postId));
    setAnalytics(prev => ({ ...prev, postCount: Math.max(0, prev.postCount - 1) }));
    setDeletePostId(null);
    toast({ title: "Post deleted." });
    deletePost(postId).catch(() => {
      toast({ title: "Delete failed — reloading posts", variant: "destructive" });
      loadedTabsRef.current.delete("posts");
      loadPosts();
    });
  };

  // ── Profile edit helpers ──────────────────────────────────────────────────

  const handleDraftUsernameChange = (val: string) => {
    const clean = val.toLowerCase().replace(/[^a-z0-9_]/g, "");
    setDraftUsername(clean);
    if (usernameTimerRef.current) clearTimeout(usernameTimerRef.current);
    if (!clean) { setDraftUsernameStatus("idle"); return; }
    if (clean === user.username) { setDraftUsernameStatus("same"); return; }
    if (!USERNAME_RE.test(clean)) { setDraftUsernameStatus("invalid"); return; }
    setDraftUsernameStatus("checking");
    usernameTimerRef.current = setTimeout(async () => {
      try {
        const res = await checkUsername(clean);
        setDraftUsernameStatus(res?.available ? "available" : "taken");
      } catch { setDraftUsernameStatus("idle"); }
    }, 350);
  };

  const startEditing = () => {
    setDraftName(user.name);
    setDraftUsername(user.username || "");
    setDraftUsernameStatus("idle");
    setDraftLocation(user.location);
    setLocationQuery(user.location);
    setDraftBio(user.bio);
    setDraftProject(user.project);
    setDraftGithub(user.github);
    setDraftWebsite(user.website);
    setDraftTwitter(user.twitter);
    setEditing(true);
  };

  const saveEdits = async () => {
    if (!draftName.trim()) { toast({ title: "Name is required", variant: "destructive" }); return; }
    if (!draftUsername.trim()) { toast({ title: "Username is required", variant: "destructive" }); return; }
    if (!draftBio.trim()) { toast({ title: "Bio is required", variant: "destructive" }); return; }
    if (!draftLocation.trim()) { toast({ title: "Country is required", variant: "destructive" }); return; }
    if (draftLocation.trim() && !LOCATIONS.includes(draftLocation.trim())) {
      toast({ title: "Please select a valid location from the list", variant: "destructive" }); return;
    }
    if (draftName.trim() !== user.name && user.nameChangedAt && nameCountdown) {
      toast({ title: "Name change too soon", description: `You can change your name again in ${nameCountdown}.`, variant: "destructive" }); return;
    }
    if (draftUsername && draftUsernameStatus === "taken") { toast({ title: "Username already taken", variant: "destructive" }); return; }
    if (draftUsername && draftUsernameStatus === "checking") { toast({ title: "Please wait while we check username availability", variant: "destructive" }); return; }
    if (draftUsername && draftUsernameStatus === "invalid") { toast({ title: "Invalid username format", variant: "destructive" }); return; }
    setSaving(true);
    if (draftUsername.trim() && draftUsername.trim() !== user.username) {
      try {
        await apiSetUsername(draftUsername.trim());
        await updateUser({ username: draftUsername.trim() } as any);
      } catch (e: any) {
        toast({ title: e?.message || "Username unavailable", variant: "destructive" });
        setSaving(false); return;
      }
    }
    await updateUser({
      name: draftName.trim(), location: draftLocation.trim(), bio: draftBio.trim(),
      project: draftProject.trim(),
      github: draftGithub.trim(), website: draftWebsite.trim(), twitter: draftTwitter.trim(),
    });
    setSaving(false);
    setEditing(false);
    toast({ title: "Profile updated! ✓" });
  };

  const ALLOWED_AVATAR_TYPES = ["image/jpeg", "image/png", "image/webp", "image/gif"];

  const handleAvatarChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    e.target.value = "";
    if (!ALLOWED_AVATAR_TYPES.includes(file.type)) {
      toast({ title: "Unsupported format", description: "Please upload a JPG, PNG, WebP, or GIF image.", variant: "destructive" }); return;
    }
    setCropSrc(URL.createObjectURL(file));
  };

  const handleCropSave = async (croppedFile: File) => {
    setAvatarUploading(true);
    try {
      const rawUrl = await uploadAvatar(croppedFile);
      const url = rawUrl + "?t=" + Date.now();
      setAvatarUrl(url);
      await updateUser({ avatarUrl: url });
      toast({ title: "Profile photo updated! 📸" });
    } catch (err: any) {
      if (!isAbortError(err)) toast({ title: "Upload failed", description: err.message, variant: "destructive" });
    } finally {
      if (cropSrc) URL.revokeObjectURL(cropSrc);
      setCropSrc(null);
      setAvatarUploading(false);
    }
  };

  const handleRemoveAvatar = async () => {
    setAvatarUploading(true);
    try { await removeAvatar(); } catch { /* ignore */ }
    setAvatarUrl(null);
    await updateUser({ avatarUrl: "" });
    setAvatarUploading(false);
    toast({ title: "Profile photo removed" });
  };

  const locationSuggestions = locationQuery.length >= 1
    ? LOCATIONS.filter(l => l.toLowerCase().startsWith(locationQuery.toLowerCase())).slice(0, 6)
    : [];

  // ── Terms overlay ─────────────────────────────────────────────────────────
  if (showTerms) return <TermsView onClose={() => setShowTerms(false)} />;

  // ── Tab bar definition ────────────────────────────────────────────────────
  const TABS: { id: TabType; Icon: React.ElementType; label: string }[] = [
    { id: "posts",       Icon: LayoutGrid, label: "Posts"       },
    { id: "connections", Icon: Users,      label: "Connections" },
    { id: "saved",       Icon: Bookmark,   label: "Saved"       },
  ];

  // ── Main render ───────────────────────────────────────────────────────────
  return (
    <Layout>
      {cropSrc && (
        <CropModal
          imageSrc={cropSrc}
          saving={avatarUploading}
          onCancel={() => { URL.revokeObjectURL(cropSrc); setCropSrc(null); }}
          onSave={handleCropSave}
        />
      )}

      {/* Edit/Delete post dialogs */}
      {editingPost && (
        <Dialog open={!!editingPost} onOpenChange={(v) => !v && setEditingPost(null)}>
          <DialogContent className="sm:max-w-md">
            <DialogHeader><DialogTitle>Edit Post</DialogTitle></DialogHeader>
            <div className="space-y-3 py-2">
              <div className="flex flex-wrap gap-2">
                {["General","Launch","Progress","Question","Idea","Milestone","Feedback","Story","Resource"].map(t => (
                  <Badge key={t} variant={editTag === t ? "default" : "outline"} className="cursor-pointer text-xs" onClick={() => setEditTag(t)}>{t}</Badge>
                ))}
              </div>
              <Textarea value={editContent} onChange={e => setEditContent(e.target.value)} rows={4} placeholder="What's on your mind?" />
            </div>
            <DialogFooter className="gap-2">
              <Button variant="outline" onClick={() => setEditingPost(null)}>Cancel</Button>
              <Button onClick={handleEditPostSave} disabled={!editContent.trim()} className="gap-1.5">
                <Check className="h-4 w-4" /> Save
              </Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>
      )}
      {deletePostId && (
        <Dialog open={!!deletePostId} onOpenChange={(v) => !v && setDeletePostId(null)}>
          <DialogContent className="sm:max-w-sm">
            <DialogHeader>
              <DialogTitle>Delete Post?</DialogTitle>
              <DialogDescription>This action cannot be undone.</DialogDescription>
            </DialogHeader>
            <DialogFooter className="gap-2 pt-2">
              <Button variant="outline" onClick={() => setDeletePostId(null)}>Cancel</Button>
              <Button variant="destructive" onClick={() => handleDeletePost(deletePostId)}>Delete</Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>
      )}

      <div className="max-w-2xl mx-auto">

        {/* ── Profile card ──────────────────────────────────────────────────── */}
        <div className="px-4 pt-6 pb-4">
          <div className="rounded-xl border border-border bg-card p-6">
            <div className="flex items-start gap-4 mb-5">

              {/* Avatar */}
              <div className="relative shrink-0 group">
                <input ref={avatarRef} type="file" accept="image/*" className="hidden" onChange={handleAvatarChange} />
                <div
                  className={`h-20 w-20 rounded-2xl overflow-hidden ${user.color} flex items-center justify-center text-white text-2xl font-bold ${editing ? "cursor-pointer" : ""}`}
                  onClick={() => editing && !avatarUploading && avatarRef.current?.click()}
                >
                  {avatarUrl
                    ? <img src={avatarUrl} alt="avatar" className="w-full h-full object-cover" />
                    : initials}
                </div>
                {avatarUploading ? (
                  <div className="absolute inset-0 rounded-2xl bg-black/50 flex items-center justify-center">
                    <div className="h-5 w-5 rounded-full border-2 border-white border-t-transparent animate-spin" />
                  </div>
                ) : editing ? (
                  <button
                    onClick={() => avatarRef.current?.click()}
                    className="absolute inset-0 rounded-2xl bg-black/0 group-hover:bg-black/40 transition-colors flex items-center justify-center"
                  >
                    <Camera className="h-5 w-5 text-white opacity-0 group-hover:opacity-100 transition-opacity" />
                  </button>
                ) : null}
                {editing && avatarUrl && !avatarUploading && (
                  <button
                    onClick={handleRemoveAvatar}
                    className="absolute -top-1.5 -right-1.5 h-5 w-5 rounded-full bg-destructive flex items-center justify-center shadow-sm hover:opacity-90 transition-opacity z-10"
                  >
                    <X className="h-3 w-3 text-white" />
                  </button>
                )}
              </div>

              <div className="flex-1 min-w-0">
                {editing ? (
                  <div className="space-y-2">
                    <Input value={draftName} onChange={e => setDraftName(e.target.value)} className="h-9 font-semibold" placeholder="Your name" maxLength={20} disabled={!!nameCountdown} />
                    {nameCountdown && (
                      <p className="text-xs text-destructive flex items-center gap-1">
                        <span className="font-mono">{nameCountdown}</span> until you can change your name
                      </p>
                    )}
                    <div className="relative">
                      <span className="absolute left-3 top-1/2 -translate-y-1/2 text-muted-foreground select-none">
                        <AtSign className="h-3.5 w-3.5" />
                      </span>
                      <Input
                        value={draftUsername}
                        onChange={e => handleDraftUsernameChange(e.target.value)}
                        className="h-8 text-sm pl-7 pr-8"
                        placeholder="username"
                        maxLength={20}
                        autoCapitalize="none"
                        autoCorrect="off"
                        spellCheck={false}
                      />
                      <span className="absolute right-2.5 top-1/2 -translate-y-1/2">
                        {draftUsernameStatus === "checking" && <Loader2 className="h-3.5 w-3.5 animate-spin text-muted-foreground" />}
                        {(draftUsernameStatus === "available" || draftUsernameStatus === "same") && <Check className="h-3.5 w-3.5 text-emerald-500" />}
                        {draftUsernameStatus === "taken" && <X className="h-3.5 w-3.5 text-destructive" />}
                      </span>
                    </div>
                    {draftUsernameStatus === "taken" && <p className="text-xs text-destructive">@{draftUsername} is already taken</p>}
                    {draftUsernameStatus === "invalid" && draftUsername.length > 0 && (
                      <p className="text-xs text-destructive">3–20 chars: lowercase letters, numbers, underscores only</p>
                    )}
                    <div ref={locationRef} className="relative">
                      <Input
                        value={locationQuery}
                        onChange={e => { setLocationQuery(e.target.value); setDraftLocation(e.target.value); setShowLocationDropdown(true); }}
                        onFocus={() => setShowLocationDropdown(true)}
                        className="h-8 text-sm"
                        placeholder="Country / Location"
                      />
                      {showLocationDropdown && locationSuggestions.length > 0 && (
                        <div className="absolute z-50 top-full left-0 right-0 mt-1 bg-card border border-border rounded-lg shadow-lg overflow-hidden max-h-44 overflow-y-auto">
                          {locationSuggestions.map(loc => (
                            <button key={loc} type="button"
                              onMouseDown={e => { e.preventDefault(); setDraftLocation(loc); setLocationQuery(loc); setShowLocationDropdown(false); }}
                              className="w-full text-left px-3 py-2 text-sm hover:bg-muted transition-colors text-foreground">
                              {loc}
                            </button>
                          ))}
                        </div>
                      )}
                    </div>
                  </div>
                ) : (
                  <>
                    <div className="flex items-center justify-between gap-2 flex-wrap">
                      <div className="flex items-center gap-1.5 min-w-0">
                        <h1 className="text-xl font-bold text-foreground truncate">{user.name}</h1>
                        {user.role === "admin" && (
                          <span title="Verified" className="shrink-0 h-5 w-5 rounded-full bg-blue-500 flex items-center justify-center">
                            <Check className="h-3 w-3 text-white stroke-[3]" />
                          </span>
                        )}
                      </div>
                      <div className="flex items-center gap-2 shrink-0">
                        <button
                          onClick={() => { updateUser({ openToCollab: !user.openToCollab }); toast({ title: !user.openToCollab ? "You're open to collaborate 🤝" : "Status set to Not available" }); }}
                          className={`h-7 px-3 rounded-full text-xs font-semibold transition-all flex items-center gap-1.5 border ${
                            user.openToCollab
                              ? "bg-emerald-500 text-white border-emerald-500 hover:bg-emerald-600"
                              : "bg-secondary text-muted-foreground border-border hover:bg-muted"
                          }`}
                        >
                          <span className={`h-1.5 w-1.5 rounded-full flex-shrink-0 ${user.openToCollab ? "bg-white" : "bg-muted-foreground"}`} />
                          {user.openToCollab ? "Open to collab" : "Not available"}
                        </button>
                        <Button variant="outline" size="sm" onClick={startEditing} className="h-7 text-xs gap-1 px-2.5">
                          <Edit className="h-3 w-3" /> Edit
                        </Button>
                      </div>
                    </div>
                    {user.username && (
                      <p className="text-sm text-muted-foreground font-mono mt-0.5">@{user.username}</p>
                    )}
                    <p className="text-sm text-muted-foreground flex items-center gap-1 mt-1">
                      <MapPin className="h-3.5 w-3.5" /> {user.location || "No location set"}
                    </p>
                  </>
                )}
              </div>
            </div>

            {/* About */}
            <div className="mb-4">
              <p className="text-xs font-semibold text-muted-foreground uppercase tracking-wider mb-1.5">About</p>
              {editing ? (
                <>
                  <Textarea value={draftBio} onChange={e => setDraftBio(e.target.value)} maxLength={160} rows={3} placeholder="Tell people about yourself..." />
                  <p className="text-xs text-muted-foreground text-right mt-1">{draftBio.length}/160</p>
                </>
              ) : (
                <p className="text-sm text-foreground leading-relaxed">{user.bio || <span className="text-muted-foreground italic">No bio yet</span>}</p>
              )}
            </div>

            {/* Currently building */}
            <div className="mb-4">
              <p className="text-xs font-semibold text-muted-foreground uppercase tracking-wider mb-1.5">Currently building</p>
              {editing
                ? <Input value={draftProject} onChange={e => setDraftProject(e.target.value)} className="h-9" placeholder="Project name — short description" maxLength={25} />
                : <p className="text-sm text-primary font-medium">{user.project || <span className="text-muted-foreground italic font-normal">Nothing listed yet</span>}</p>}
            </div>

            {/* Links */}
            <div className="mb-5">
              <p className="text-xs font-semibold text-muted-foreground uppercase tracking-wider mb-2">Links</p>
              {editing ? (
                <div className="space-y-2">
                  {([
                    { Icon: Github,  val: draftGithub,  set: setDraftGithub,  ph: "github.com/username" },
                    { Icon: Globe,   val: draftWebsite, set: setDraftWebsite, ph: "yourwebsite.com" },
                    { Icon: Twitter, val: draftTwitter, set: setDraftTwitter, ph: "@handle" },
                  ] as const).map(({ Icon, val, set, ph }) => (
                    <div key={ph} className="flex items-center gap-2">
                      <Icon className="h-4 w-4 text-muted-foreground shrink-0" />
                      <Input value={val} onChange={e => (set as (v: string) => void)(e.target.value)} className="h-8 text-sm" placeholder={ph} />
                    </div>
                  ))}
                </div>
              ) : (
                <div className="flex flex-wrap gap-4">
                  {user.github  && <a href={`https://${user.github}`}  target="_blank" rel="noreferrer" className="flex items-center gap-1.5 text-sm text-muted-foreground hover:text-foreground transition-colors"><Github  className="h-4 w-4" />{user.github}</a>}
                  {user.website && <a href={`https://${user.website}`} target="_blank" rel="noreferrer" className="flex items-center gap-1.5 text-sm text-muted-foreground hover:text-foreground transition-colors"><Globe   className="h-4 w-4" />{user.website}</a>}
                  {user.twitter && <a href={`https://twitter.com/${user.twitter.replace("@", "")}`} target="_blank" rel="noreferrer" className="flex items-center gap-1.5 text-sm text-muted-foreground hover:text-foreground transition-colors"><Twitter className="h-4 w-4" />{user.twitter}</a>}
                  {!user.github && !user.website && !user.twitter && <span className="text-xs text-muted-foreground italic">No links added</span>}
                </div>
              )}
            </div>

            {/* Save / Cancel */}
            {editing && (
              <div className="flex gap-2 mb-5">
                <Button onClick={saveEdits} disabled={!draftName.trim() || saving} className="flex-1 gap-1.5">
                  <Check className="h-4 w-4" /> {saving ? "Saving…" : "Save changes"}
                </Button>
                <Button variant="outline" onClick={() => setEditing(false)} className="flex-1 gap-1.5">
                  <X className="h-4 w-4" /> Cancel
                </Button>
              </div>
            )}

            {/* Inline stats row */}
            <div className="pt-4 border-t border-border flex items-center gap-6">
              <span className="text-sm text-muted-foreground">
                <span className="font-bold text-foreground">{analytics.postCount}</span>{" "}Posts
              </span>
              <span className="text-sm text-muted-foreground">
                <span className="font-bold text-foreground">{analytics.connectionCount}</span>{" "}Connections
              </span>
              <span className="text-sm text-muted-foreground">
                <span className="font-bold text-foreground">{analytics.savedCount}</span>{" "}Saved
              </span>
            </div>
          </div>
        </div>

        {/* ── Tab bar — sticky ───────────────────────────────────────────────── */}
        {!editing && (
          <div className="sticky top-0 z-20 bg-background/95 backdrop-blur-sm border-b border-border">
            <div className="max-w-2xl mx-auto flex">
              {TABS.map(({ id, Icon }) => (
                <button
                  key={id}
                  onClick={() => switchTab(id)}
                  className={`flex-1 flex items-center justify-center py-3.5 relative transition-all duration-200 ${
                    activeTab === id
                      ? "text-foreground"
                      : "text-muted-foreground hover:text-foreground"
                  }`}
                >
                  <Icon
                    className={`h-[22px] w-[22px] transition-all duration-200 ${
                      activeTab === id ? "stroke-[2]" : "stroke-[1.75]"
                    }`}
                  />
                  {activeTab === id && (
                    <span className="absolute bottom-0 left-1/2 -translate-x-1/2 w-8 h-[2px] bg-foreground rounded-full" />
                  )}
                </button>
              ))}
            </div>
          </div>
        )}

        {/* ── Tab content ───────────────────────────────────────────────────── */}
        {!editing && (
          <div className="px-4 pt-4 pb-8">

            {/* Posts tab */}
            {activeTab === "posts" && (
              postsLoading ? (
                <FeedSkeleton count={3} />
              ) : userPosts.length === 0 ? (
                <div className="text-center py-16 text-muted-foreground">
                  <MessageCircle className="h-10 w-10 mx-auto mb-3 opacity-25" />
                  <p className="text-sm font-medium">No posts yet</p>
                  <p className="text-xs mt-1 opacity-70">Share something on the feed!</p>
                </div>
              ) : (
                <div className="space-y-4">
                  {userPosts.map(post => (
                    <PostCard
                      key={post.id}
                      post={post}
                      likedPosts={likedPostsSet}
                      savedPosts={savedPostsSet}
                      onLike={handleLike}
                      onSave={handleSave}
                      onComment={p => navigate(`/feed?highlight=${p.id}`)}
                      onEdit={p => { setEditingPost(p); setEditContent(p.content); setEditTag(p.tag); }}
                      onDelete={id => setDeletePostId(id)}
                      onHide={() => {}}
                      onReport={() => {}}
                      onShare={handleShare}
                    />
                  ))}
                  {postsLoadingMore && <FeedSkeleton count={2} />}
                  <div ref={postsEndRef} className="h-2" />
                  {!postsHasMore && userPosts.length >= 15 && (
                    <p className="text-center text-xs text-muted-foreground py-2">All posts loaded</p>
                  )}
                </div>
              )
            )}

            {/* Connections tab */}
            {activeTab === "connections" && (
              connectionsLoading ? (
                <div className="space-y-3">
                  {[1,2,3].map(i => (
                    <div key={i} className="rounded-xl border border-border bg-card px-4 py-3.5 flex items-center gap-3 animate-pulse">
                      <div className="h-10 w-10 rounded-xl bg-muted shrink-0" />
                      <div className="flex-1 space-y-2">
                        <div className="h-3 bg-muted rounded w-28" />
                        <div className="h-2.5 bg-muted rounded w-20" />
                      </div>
                    </div>
                  ))}
                </div>
              ) : connections.length === 0 ? (
                <div className="text-center py-16 text-muted-foreground">
                  <Users className="h-10 w-10 mx-auto mb-3 opacity-25" />
                  <p className="text-sm font-medium">No connections yet</p>
                  <p className="text-xs mt-1 opacity-70">Connect with makers in Discover.</p>
                </div>
              ) : (
                <div className="rounded-xl border border-border bg-card overflow-hidden divide-y divide-border">
                  {connections.map(c => (
                    <button key={c.id} onClick={() => navigate(`/profile/${c.id}`)}
                      className="w-full flex items-center gap-3 px-4 py-3.5 hover:bg-muted transition-colors text-left">
                      <div className={`h-10 w-10 rounded-xl ${c.avatarUrl ? "" : c.color} flex items-center justify-center text-white font-bold text-sm shrink-0 overflow-hidden`}>
                        {c.avatarUrl
                          ? <img src={c.avatarUrl} alt={c.avatar} className="w-full h-full object-cover" />
                          : c.avatar}
                      </div>
                      <div className="flex-1 min-w-0">
                        <p className="text-sm font-semibold text-foreground">{c.name}</p>
                        {c.location && (
                          <p className="text-xs text-muted-foreground flex items-center gap-1 mt-0.5">
                            <MapPin className="h-3 w-3" />{c.location}
                          </p>
                        )}
                      </div>
                      <svg className="h-4 w-4 text-muted-foreground shrink-0" fill="none" stroke="currentColor" strokeWidth={2} viewBox="0 0 24 24">
                        <path strokeLinecap="round" strokeLinejoin="round" d="M9 18l6-6-6-6" />
                      </svg>
                    </button>
                  ))}
                </div>
              )
            )}

            {/* Saved tab */}
            {activeTab === "saved" && (
              savedLoading ? (
                <FeedSkeleton count={3} />
              ) : savedPosts.length === 0 ? (
                <div className="text-center py-16 text-muted-foreground">
                  <Bookmark className="h-10 w-10 mx-auto mb-3 opacity-25" />
                  <p className="text-sm font-medium">No saved posts yet</p>
                  <p className="text-xs mt-1 opacity-70">Bookmark posts from the feed.</p>
                </div>
              ) : (
                <div className="space-y-4">
                  {savedPosts.map(post => (
                    <PostCard
                      key={post.id}
                      post={post}
                      likedPosts={likedPostsSet}
                      savedPosts={savedPostsSet}
                      onLike={handleLike}
                      onSave={handleSave}
                      onComment={p => navigate(`/feed?highlight=${p.id}`)}
                      onEdit={p => { setEditingPost(p); setEditContent(p.content); setEditTag(p.tag); }}
                      onDelete={id => setDeletePostId(id)}
                      onHide={() => {}}
                      onReport={() => {}}
                      onShare={handleShare}
                    />
                  ))}
                  {savedLoadingMore && <FeedSkeleton count={2} />}
                  <div ref={savedEndRef} className="h-2" />
                  {!savedHasMore && savedPosts.length >= 15 && (
                    <p className="text-center text-xs text-muted-foreground py-2">All saved posts loaded</p>
                  )}
                </div>
              )
            )}

          </div>
        )}

      </div>
    </Layout>
  );
}
