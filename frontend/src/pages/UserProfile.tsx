import { useParams, useNavigate } from "react-router-dom";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter, DialogDescription } from "@/components/ui/dialog";
import { Textarea } from "@/components/ui/textarea";
import {
  ArrowLeft, MapPin, Github, Globe, Twitter, MessageCircle, UserPlus, Check,
  UserX, ShieldOff, X, Flag, LayoutGrid, Users,
} from "lucide-react";
import Layout from "@/components/Layout";
import { toast } from "@/hooks/use-toast";
import { useState, useEffect, useCallback, useRef } from "react";
import { useUser } from "@/context/UserContext";
import { supabase } from "@/lib/supabase";
import { createNotification } from "@/api/notifications";
import { blockUser, unblockUser } from "@/api/users";
import { sendRequest, removeConnection, getUserConnections } from "@/api/connections";
import { createReport } from "@/api/reports";
import { getUserPosts, likePost, unlikePost, savePost, unsavePost } from "@/api/posts";
import { PostCard, FeedSkeleton, Post } from "@/components/PostCard";

const PROFILE_REPORT_REASONS = [
  "Fake or impersonation account",
  "Harassment or bullying",
  "Hate speech or discrimination",
  "Spam or self-promotion",
  "Inappropriate profile content",
  "Scam or fraudulent activity",
  "Underage user",
  "Other",
];

type ProfileData = {
  id: string;
  name: string;
  username?: string;
  avatar: string;
  avatarUrl?: string;
  color: string;
  location: string;
  bio: string;
  project: string;
  lookingFor: string[];
  github: string;
  website: string;
  twitter: string;
  openToCollab: boolean;
  role: string;
};

type UserConnection = {
  id: string;
  name: string;
  avatar: string;
  avatarUrl?: string;
  color: string;
  location: string;
};

type TabType = "posts" | "connections";

function mapApiPost(p: any): Post {
  const prof = p.profiles ?? {};
  return {
    id: p.id,
    user_id: p.user_id,
    author: prof.name ?? "Unknown",
    avatar: prof.avatar ?? "?",
    avatarUrl: prof.avatar_url ?? undefined,
    avatarColor: prof.color ?? "bg-primary",
    location: prof.location ?? "",
    authorDeleted: !!prof.deleted_at,
    authorRole: prof.role ?? "user",
    tag: p.tag,
    time: new Date(p.created_at).toLocaleDateString(),
    createdAt: p.created_at,
    content: p.content,
    images: p.image_urls ?? [],
    video: p.video_url ?? undefined,
    likes: p.likes ?? 0,
    commentCount: p.comment_count ?? 0,
    isOwn: p.isOwn ?? false,
    comments: [],
  };
}

function ProfileSkeleton() {
  return (
    <div className="space-y-4">
      <div className="rounded-xl border border-border bg-card p-6 animate-pulse">
        <div className="flex items-start gap-4 mb-5">
          <div className="h-20 w-20 rounded-2xl bg-muted shrink-0" />
          <div className="flex-1 space-y-2 pt-1">
            <div className="h-4 bg-muted rounded w-36" />
            <div className="h-3 bg-muted rounded w-24" />
            <div className="flex gap-2 mt-3">
              <div className="h-8 bg-muted rounded-lg w-24" />
              <div className="h-8 bg-muted rounded-lg w-24" />
            </div>
          </div>
        </div>
        <div className="space-y-2 mb-4">
          <div className="h-3 bg-muted rounded w-full" />
          <div className="h-3 bg-muted rounded w-4/5" />
        </div>
      </div>
    </div>
  );
}

export default function UserProfile() {
  const { id } = useParams<{ id: string }>();
  const navigate = useNavigate();
  const { user } = useUser();

  const [profile, setProfile] = useState<ProfileData | null>(null);
  const [loading, setLoading] = useState(true);
  const [notFound, setNotFound] = useState(false);
  const [isDeleted, setIsDeleted] = useState(false);
  const [isBlocked, setIsBlocked] = useState(false);
  const [isBlockedByOwner, setIsBlockedByOwner] = useState(false);

  // Connection state
  const [connected, setConnected] = useState(false);
  const [pending, setPending] = useState(false);
  const [connectionLoading, setConnectionLoading] = useState(false);
  const [connectionCount, setConnectionCount] = useState(0);

  // Tab state
  const [activeTab, setActiveTab] = useState<TabType>("posts");
  const loadedTabsRef = useRef<Set<TabType>>(new Set());

  // Posts tab
  const [posts, setPosts] = useState<Post[]>([]);
  const [postsLoading, setPostsLoading] = useState(false);
  const [postsHasMore, setPostsHasMore] = useState(false);
  const [postsCursor, setPostsCursor] = useState<string | null>(null);
  const [likedPosts, setLikedPosts] = useState<Set<string>>(new Set());
  const [savedPosts, setSavedPosts] = useState<Set<string>>(new Set());
  const postsEndRef = useRef<HTMLDivElement>(null);

  // Connections tab
  const [userConnections, setUserConnections] = useState<UserConnection[]>([]);
  const [connectionsLoading, setConnectionsLoading] = useState(false);
  const [connectionsHidden, setConnectionsHidden] = useState(false);

  // Report + misc
  const [reportOpen, setReportOpen] = useState(false);
  const [reportReason, setReportReason] = useState("");
  const [reportDetails, setReportDetails] = useState("");
  const [reportSubmitted, setReportSubmitted] = useState(false);
  const [reportSubmitting, setReportSubmitting] = useState(false);
  const [avatarLightbox, setAvatarLightbox] = useState(false);

  // ── Load profile ─────────────────────────────────────────────────────────────
  useEffect(() => {
    if (!id) { setNotFound(true); setLoading(false); return; }
    if (id === user.id) { navigate("/profile", { replace: true }); return; }

    const load = async () => {
      setLoading(true);
      setNotFound(false);
      setPosts([]);
      setPostsCursor(null);
      loadedTabsRef.current.clear();
      setActiveTab("posts");

      try {
        const profileRes = await (supabase as any).from("profiles").select("*").eq("id", id).single();
        if (profileRes.error || !profileRes.data) { setNotFound(true); return; }
        const p = profileRes.data;
        if (p.deleted_at) { setIsDeleted(true); return; }

        setProfile({
          id: p.id, name: p.name || "Unknown", username: p.username || undefined,
          avatar: p.avatar || "?", avatarUrl: p.avatar_url || undefined,
          color: p.color || "bg-primary", location: p.location || "", bio: p.bio || "",
          project: p.project || "", lookingFor: p.looking_for || [],
          github: p.github || "", website: p.website || "", twitter: p.twitter || "",
          openToCollab: p.open_to_collab ?? true, role: p.role || "user",
        });

        let ownerHasBlockedMe = false;
        let iHaveBlockedOwner = false;
        try {
          const [blockedByOwnerRes, iBlockedRes] = await Promise.all([
            (supabase as any).from("blocks").select("id").eq("blocker_id", id).eq("blocked_id", user.id).maybeSingle(),
            (supabase as any).from("blocks").select("id").eq("blocker_id", user.id).eq("blocked_id", id).maybeSingle(),
          ]);
          ownerHasBlockedMe = !!blockedByOwnerRes.data;
          iHaveBlockedOwner = !!iBlockedRes.data;
        } catch { /* blocks table may not exist */ }

        setIsBlockedByOwner(ownerHasBlockedMe);
        setIsBlocked(iHaveBlockedOwner);
        if (ownerHasBlockedMe) return;

        const [[connSentRes, connRecvRes], theirConnsRes] = await Promise.all([
          Promise.all([
            (supabase as any).from("connections").select("id, status").eq("requester_id", user.id).eq("receiver_id", id).maybeSingle(),
            (supabase as any).from("connections").select("id, status").eq("requester_id", id).eq("receiver_id", user.id).maybeSingle(),
          ]),
          getUserConnections(id),
        ]);

        setConnectionCount(theirConnsRes?.count ?? (theirConnsRes?.list || []).length);
        const connSent = connSentRes.data;
        const connRecv = connRecvRes.data;
        const isAccepted = (connSent?.status === "accepted") || (connRecv?.status === "accepted");
        const isPending  = (connSent?.status === "pending")  || (connRecv?.status === "pending");
        setConnected(isAccepted);
        setPending(isPending && !isAccepted);
      } catch {
        setNotFound(true);
      } finally {
        setLoading(false);
      }
    };

    load();
  }, [id, user.id, navigate]);

  // ── Load posts on first visit to tab ─────────────────────────────────────────
  const loadPosts = useCallback(async (userId: string, cursor?: string | null) => {
    if (postsLoading) return;
    setPostsLoading(true);
    try {
      const result = await getUserPosts(userId, cursor ?? undefined);
      const mapped = (result.posts ?? []).map(mapApiPost);
      setPosts(prev => cursor ? [...prev, ...mapped] : mapped);
      setLikedPosts(prev => {
        const n = new Set(prev);
        (result.posts ?? []).forEach((p: any) => { if (p.isLiked) n.add(p.id); });
        return n;
      });
      setSavedPosts(prev => {
        const n = new Set(prev);
        (result.posts ?? []).forEach((p: any) => { if (p.isSaved) n.add(p.id); });
        return n;
      });
      setPostsHasMore(result.hasMore);
      setPostsCursor(result.nextCursor);
    } catch {
      toast({ title: "Couldn't load posts", variant: "destructive" });
    } finally {
      setPostsLoading(false);
    }
  }, [postsLoading]);

  const loadConnections = useCallback(async (userId: string) => {
    setConnectionsLoading(true);
    try {
      const result = await getUserConnections(userId);
      if (result?.count !== undefined) setConnectionCount(result.count);
      if (result?.hidden) {
        setConnectionsHidden(true);
        setUserConnections([]);
      } else {
        setConnectionsHidden(false);
        setUserConnections((result?.list || []).map((p: any) => ({
          id: p.id, name: p.name || "Unknown", avatar: p.avatar || "?",
          avatarUrl: p.avatar_url || undefined, color: p.color || "bg-primary", location: p.location || "",
        })));
      }
    } finally {
      setConnectionsLoading(false);
    }
  }, []);

  const switchTab = useCallback((tab: TabType) => {
    setActiveTab(tab);
    if (!id || loadedTabsRef.current.has(tab)) return;
    loadedTabsRef.current.add(tab);
    if (tab === "posts") loadPosts(id);
    if (tab === "connections") loadConnections(id);
  }, [id, loadPosts, loadConnections]);

  // Load posts on initial profile load
  useEffect(() => {
    if (!id || loading || isBlockedByOwner || notFound || isDeleted) return;
    if (!loadedTabsRef.current.has("posts")) {
      loadedTabsRef.current.add("posts");
      loadPosts(id);
    }
  }, [id, loading, isBlockedByOwner, notFound, isDeleted]); // eslint-disable-line

  // Infinite scroll sentinel
  useEffect(() => {
    if (!postsEndRef.current || !postsHasMore) return;
    const obs = new IntersectionObserver(entries => {
      if (entries[0].isIntersecting && postsHasMore && !postsLoading && id) {
        loadPosts(id, postsCursor);
      }
    }, { rootMargin: "200px" });
    obs.observe(postsEndRef.current);
    return () => obs.disconnect();
  }, [postsHasMore, postsLoading, postsCursor, id]); // eslint-disable-line

  // ── Actions ──────────────────────────────────────────────────────────────────
  const handleBlock = async () => {
    if (!profile) return;
    try {
      if (isBlocked) {
        await unblockUser(profile.id);
        setIsBlocked(false);
        toast({ title: "User unblocked" });
      } else {
        await blockUser(profile.id);
        setIsBlocked(true);
        setConnected(false);
        setPending(false);
        toast({ title: "User blocked" });
      }
    } catch { /* ignore */ }
  };

  const handleReport = async () => {
    if (!reportReason || !profile) return;
    setReportSubmitting(true);
    try {
      await createReport({ targetId: profile.id, targetType: "user", reason: reportReason, details: reportDetails.trim() || undefined });
    } catch { /* non-fatal */ }
    setReportSubmitting(false);
    setReportSubmitted(true);
  };

  const closeReport = () => {
    setReportOpen(false);
    setTimeout(() => { setReportReason(""); setReportDetails(""); setReportSubmitted(false); }, 300);
  };

  const handleConnect = async () => {
    if (!profile || connectionLoading) return;
    setConnectionLoading(true);
    if (connected) {
      await removeConnection(profile.id);
      setConnected(false);
      toast({ title: "Connection removed" });
    } else if (pending) {
      await removeConnection(profile.id).catch(() => {});
      setPending(false);
      toast({ title: "Request cancelled" });
      try {
        const cacheKey = `prolifier:discover:${user.id}`;
        const raw = localStorage.getItem(cacheKey);
        if (raw) {
          const cached = JSON.parse(raw);
          const pendingSet = new Set<string>(cached.pending ?? []);
          pendingSet.delete(profile.id);
          localStorage.setItem(cacheKey, JSON.stringify({ ...cached, pending: [...pendingSet] }));
        }
      } catch { /* non-fatal */ }
    } else {
      await sendRequest(profile.id);
      setPending(true);
      toast({ title: "Connection request sent! 🤝" });
      createNotification({
        userId: profile.id,
        type: "match",
        text: `${user.name} sent you a connection request`,
        subtext: user.bio?.slice(0, 60) || undefined,
        action: `profile:${user.id}`,
        actorId: user.id,
      });
      // Sync the Discover cache so the button shows Pending there too
      try {
        const cacheKey = `prolifier:discover:${user.id}`;
        const raw = localStorage.getItem(cacheKey);
        if (raw) {
          const cached = JSON.parse(raw);
          const pendingSet = new Set<string>(cached.pending ?? []);
          pendingSet.add(profile.id);
          localStorage.setItem(cacheKey, JSON.stringify({ ...cached, pending: [...pendingSet] }));
        }
      } catch { /* non-fatal */ }
    }
    setConnectionLoading(false);
  };

  const handleLike = useCallback(async (postId: string) => {
    const isLiked = likedPosts.has(postId);
    setLikedPosts(prev => { const n = new Set(prev); isLiked ? n.delete(postId) : n.add(postId); return n; });
    setPosts(prev => prev.map(p => p.id === postId ? { ...p, likes: isLiked ? p.likes - 1 : p.likes + 1 } : p));
    try {
      if (isLiked) await unlikePost(postId);
      else await likePost(postId);
    } catch {
      setLikedPosts(prev => { const n = new Set(prev); isLiked ? n.add(postId) : n.delete(postId); return n; });
      setPosts(prev => prev.map(p => p.id === postId ? { ...p, likes: isLiked ? p.likes + 1 : p.likes - 1 } : p));
    }
  }, [likedPosts]);

  const handleSave = useCallback(async (postId: string) => {
    const isSaved = savedPosts.has(postId);
    setSavedPosts(prev => { const n = new Set(prev); isSaved ? n.delete(postId) : n.add(postId); return n; });
    try {
      if (isSaved) await unsavePost(postId);
      else await savePost(postId);
      toast({ title: isSaved ? "Post unsaved" : "Post saved! 🔖" });
    } catch {
      setSavedPosts(prev => { const n = new Set(prev); isSaved ? n.add(postId) : n.delete(postId); return n; });
    }
  }, [savedPosts]);

  // ── Render guards ─────────────────────────────────────────────────────────────
  if (loading) {
    return (
      <Layout>
        <div className="max-w-2xl mx-auto px-4 py-6 space-y-4">
          <div className="h-5 w-12 bg-muted rounded animate-pulse" />
          <ProfileSkeleton />
        </div>
      </Layout>
    );
  }

  if (isDeleted) {
    return (
      <Layout>
        <div className="max-w-2xl mx-auto px-4 py-12 text-center text-muted-foreground">
          <UserX className="h-12 w-12 mx-auto mb-3 opacity-30" />
          <p className="text-sm font-medium text-foreground mb-1">Account Deleted</p>
          <p className="text-xs mb-4">This account has been deleted and is no longer available.</p>
          <Button variant="outline" size="sm" onClick={() => navigate(-1)}>
            <ArrowLeft className="h-4 w-4 mr-2" /> Go back
          </Button>
        </div>
      </Layout>
    );
  }

  if (notFound || !profile) {
    return (
      <Layout>
        <div className="max-w-2xl mx-auto px-4 py-12 text-center text-muted-foreground">
          <p className="text-sm font-medium mb-3">Profile not found</p>
          <Button variant="outline" size="sm" onClick={() => navigate(-1)}>
            <ArrowLeft className="h-4 w-4 mr-2" /> Go back
          </Button>
        </div>
      </Layout>
    );
  }

  if (isBlockedByOwner) {
    return (
      <Layout>
        <div className="max-w-2xl mx-auto px-4 py-6 space-y-4">
          <button onClick={() => navigate(-1)}
            className="flex items-center gap-1.5 text-sm text-muted-foreground hover:text-foreground transition-colors">
            <ArrowLeft className="h-4 w-4" /> Back
          </button>
          <div className="rounded-xl border border-border bg-card p-6">
            <div className="flex items-start gap-4 mb-5">
              <div className="h-20 w-20 rounded-2xl bg-muted flex items-center justify-center shrink-0">
                <UserX className="h-8 w-8 text-muted-foreground opacity-30" />
              </div>
              <div className="flex-1 min-w-0 pt-1">
                <h1 className="text-xl font-bold text-foreground">Prolifier User</h1>
                <p className="text-xs text-muted-foreground mt-1">@prolifier_user</p>
              </div>
            </div>
            <div className="border border-dashed border-border rounded-xl py-10 text-center">
              <UserX className="h-8 w-8 mx-auto mb-3 text-muted-foreground opacity-30" />
              <p className="text-sm font-medium text-foreground mb-1">This content is unavailable.</p>
              <p className="text-xs text-muted-foreground">You can't view this profile right now.</p>
            </div>
          </div>
        </div>
      </Layout>
    );
  }

  const TABS: { id: TabType; Icon: typeof LayoutGrid; label: string }[] = [
    { id: "posts", Icon: LayoutGrid, label: "Posts" },
    { id: "connections", Icon: Users, label: "Connections" },
  ];

  return (
    <Layout>
      <div className="max-w-2xl mx-auto px-4 py-6 space-y-4">

        <button onClick={() => navigate(-1)}
          className="flex items-center gap-1.5 text-sm text-muted-foreground hover:text-foreground transition-colors">
          <ArrowLeft className="h-4 w-4" /> Back
        </button>

        {isBlocked && (
          <div className="rounded-xl border border-border bg-muted/50 px-4 py-3 flex items-center justify-between gap-3">
            <p className="text-sm text-muted-foreground">You have blocked this user.</p>
            <button onClick={handleBlock} className="text-xs font-medium text-primary hover:underline shrink-0">Unblock</button>
          </div>
        )}

        {/* Profile card */}
        <div className="rounded-xl border border-border bg-card p-6">
          <div className="flex items-start gap-4 mb-5">
            <button
              onClick={() => setAvatarLightbox(true)}
              className={`h-20 w-20 rounded-2xl ${profile.avatarUrl ? "" : profile.color} flex items-center justify-center text-white text-2xl font-bold shrink-0 overflow-hidden cursor-pointer hover:opacity-90 transition-opacity`}>
              {profile.avatarUrl
                ? <img src={profile.avatarUrl} alt={profile.avatar} className="w-full h-full object-cover" />
                : profile.avatar}
            </button>
            <div className="flex-1 min-w-0">
              <div className="flex items-center gap-1.5">
                <h1 className="text-xl font-bold text-foreground">{profile.name}</h1>
                {profile.role === "admin" && (
                  <span title="Verified" className="shrink-0 h-5 w-5 rounded-full bg-blue-500 flex items-center justify-center">
                    <Check className="h-3 w-3 text-white stroke-[3]" />
                  </span>
                )}
              </div>
              {profile.username && (
                <p className="text-sm text-muted-foreground font-mono mt-0.5">@{profile.username}</p>
              )}
              {profile.location && (
                <p className="text-sm text-muted-foreground flex items-center gap-1 mt-0.5">
                  <MapPin className="h-3.5 w-3.5" /> {profile.location}
                </p>
              )}
              {profile.openToCollab && (
                <span className="inline-flex items-center gap-1 text-xs text-emerald-600 font-medium mt-1">
                  <span className="h-1.5 w-1.5 rounded-full bg-emerald-500 inline-block" />
                  Open to collab
                </span>
              )}
              {!isBlocked && (
                <div className="flex gap-2 mt-3 flex-wrap">
                  <Button
                    size="sm"
                    variant={connected ? "outline" : pending ? "secondary" : "default"}
                    className="gap-1.5 h-8 text-xs"
                    onClick={handleConnect}
                    disabled={connectionLoading}>
                    {connected
                      ? <><Check className="h-3.5 w-3.5" /> Connected</>
                      : pending
                        ? "Pending"
                        : <><UserPlus className="h-3.5 w-3.5" /> Connect</>}
                  </Button>
                  <Button size="sm" variant="outline" className="gap-1.5 h-8 text-xs"
                    onClick={() => { navigate(`/messages?with=${profile.id}`); }}>
                    <MessageCircle className="h-3.5 w-3.5" /> Message
                  </Button>
                  <Button size="sm" variant="outline" className="gap-1.5 h-8 text-xs text-muted-foreground"
                    onClick={handleBlock}>
                    <UserX className="h-3.5 w-3.5" /> Block
                  </Button>
                  <Button size="sm" variant="outline" className="gap-1.5 h-8 text-xs text-muted-foreground"
                    onClick={() => setReportOpen(true)}>
                    <Flag className="h-3.5 w-3.5" /> Report
                  </Button>
                </div>
              )}
              {isBlocked && (
                <div className="flex gap-2 mt-3">
                  <Button size="sm" variant="outline" className="gap-1.5 h-8 text-xs text-muted-foreground" onClick={handleBlock}>
                    <ShieldOff className="h-3.5 w-3.5" /> Unblock
                  </Button>
                </div>
              )}
            </div>
          </div>

          {profile.bio && (
            <div className="mb-4">
              <p className="text-xs font-semibold text-muted-foreground uppercase tracking-wider mb-1.5">About</p>
              <p className="text-sm text-foreground leading-relaxed">{profile.bio}</p>
            </div>
          )}

          {profile.project && (
            <div className="mb-4">
              <p className="text-xs font-semibold text-muted-foreground uppercase tracking-wider mb-1.5">Currently building</p>
              <p className="text-sm text-primary font-medium">{profile.project}</p>
            </div>
          )}

          {profile.lookingFor.length > 0 && (
            <div className="mb-4">
              <p className="text-xs font-semibold text-muted-foreground uppercase tracking-wider mb-1.5">Looking for</p>
              <div className="flex flex-wrap gap-1.5">
                {profile.lookingFor.map(s => <Badge key={s} variant="secondary" className="text-xs">{s}</Badge>)}
              </div>
            </div>
          )}

          {(profile.github || profile.website || profile.twitter) && (
            <div className="mb-5">
              <p className="text-xs font-semibold text-muted-foreground uppercase tracking-wider mb-2">Links</p>
              <div className="flex flex-wrap gap-4">
                {profile.github && <a href={`https://${profile.github}`} target="_blank" rel="noreferrer" className="flex items-center gap-1.5 text-sm text-muted-foreground hover:text-foreground transition-colors"><Github className="h-4 w-4"/>{profile.github}</a>}
                {profile.website && <a href={`https://${profile.website}`} target="_blank" rel="noreferrer" className="flex items-center gap-1.5 text-sm text-muted-foreground hover:text-foreground transition-colors"><Globe className="h-4 w-4"/>{profile.website}</a>}
                {profile.twitter && <a href={`https://twitter.com/${profile.twitter.replace("@","")}`} target="_blank" rel="noreferrer" className="flex items-center gap-1.5 text-sm text-muted-foreground hover:text-foreground transition-colors"><Twitter className="h-4 w-4"/>{profile.twitter}</a>}
              </div>
            </div>
          )}

          {/* Stats row */}
          <div className="pt-4 border-t border-border flex items-center gap-6">
            <div>
              <span className="text-lg font-bold text-foreground">{posts.length}</span>
              <span className="text-xs text-muted-foreground ml-1.5">Posts</span>
            </div>
            <div>
              <span className="text-lg font-bold text-foreground">{connectionCount}</span>
              <span className="text-xs text-muted-foreground ml-1.5">Connections</span>
            </div>
          </div>
        </div>

        {/* Sticky icon tab bar */}
        <div className="sticky top-0 z-20 bg-background/95 backdrop-blur-sm border-b border-border">
          <div className="max-w-2xl mx-auto flex">
            {TABS.map(({ id: tabId, Icon }) => (
              <button
                key={tabId}
                onClick={() => switchTab(tabId)}
                className={`flex-1 flex items-center justify-center py-3.5 relative transition-all duration-200 ${
                  activeTab === tabId ? "text-foreground" : "text-muted-foreground hover:text-foreground"
                }`}>
                <Icon className={`h-[22px] w-[22px] transition-all duration-200 ${activeTab === tabId ? "stroke-[2]" : "stroke-[1.75]"}`} />
                {activeTab === tabId && (
                  <span className="absolute bottom-0 left-1/2 -translate-x-1/2 w-8 h-[2px] bg-foreground rounded-full" />
                )}
              </button>
            ))}
          </div>
        </div>

        {/* Tab content */}
        <div className="px-4 pt-4 pb-8">

          {/* Posts tab */}
          {activeTab === "posts" && (
            postsLoading && posts.length === 0 ? (
              <FeedSkeleton count={3} />
            ) : posts.length === 0 ? (
              <div className="text-center py-16 text-muted-foreground">
                <LayoutGrid className="h-10 w-10 mx-auto mb-3 opacity-25" />
                <p className="text-sm font-medium">No posts yet</p>
              </div>
            ) : (
              <div className="space-y-4">
                {posts.map(post => (
                  <PostCard
                    key={post.id}
                    post={post}
                    likedPosts={likedPosts}
                    savedPosts={savedPosts}
                    onLike={handleLike}
                    onSave={handleSave}
                    onComment={() => {}}
                    onDelete={() => {}}
                    onEdit={() => {}}
                    onHide={() => {}}
                    onReport={() => {}}
                    onShare={() => {}}
                  />
                ))}
                {postsHasMore && (
                  <div ref={postsEndRef} className="py-2 flex justify-center">
                    {postsLoading && (
                      <div className="h-5 w-5 rounded-full border-2 border-primary border-t-transparent animate-spin" />
                    )}
                  </div>
                )}
              </div>
            )
          )}

          {/* Connections tab */}
          {activeTab === "connections" && (
            connectionsLoading ? (
              <div className="flex items-center justify-center py-16">
                <div className="h-5 w-5 rounded-full border-2 border-primary border-t-transparent animate-spin" />
              </div>
            ) : connectionsHidden ? (
              <div className="text-center py-16 text-muted-foreground">
                <Users className="h-10 w-10 mx-auto mb-3 opacity-25" />
                <p className="text-sm font-medium text-foreground">Connections are hidden</p>
                <p className="text-xs mt-1 opacity-70">This user has chosen to keep their connections private.</p>
              </div>
            ) : userConnections.length === 0 ? (
              <div className="text-center py-16 text-muted-foreground">
                <Users className="h-10 w-10 mx-auto mb-3 opacity-25" />
                <p className="text-sm font-medium">No connections yet</p>
              </div>
            ) : (
              <div className="rounded-xl border border-border bg-card overflow-hidden divide-y divide-border">
                {userConnections.map(c => (
                  <button
                    key={c.id}
                    onClick={() => navigate(`/profile/${c.id}`)}
                    className="w-full flex items-center gap-3 px-4 py-3.5 hover:bg-muted transition-colors text-left">
                    <div className={`h-10 w-10 rounded-xl shrink-0 flex items-center justify-center text-white font-bold text-sm overflow-hidden ${c.avatarUrl ? "" : c.color}`}>
                      {c.avatarUrl
                        ? <img src={c.avatarUrl} alt={c.avatar} className="w-full h-full object-cover" />
                        : c.avatar}
                    </div>
                    <div className="flex-1 min-w-0">
                      <p className="text-sm font-semibold text-foreground truncate">{c.name}</p>
                      {c.location && <p className="text-xs text-muted-foreground flex items-center gap-1 mt-0.5"><MapPin className="h-3 w-3 shrink-0" />{c.location}</p>}
                    </div>
                    <svg className="h-4 w-4 text-muted-foreground shrink-0" fill="none" stroke="currentColor" strokeWidth={2} viewBox="0 0 24 24">
                      <path strokeLinecap="round" strokeLinejoin="round" d="M9 18l6-6-6-6" />
                    </svg>
                  </button>
                ))}
              </div>
            )
          )}

        </div>

      </div>

      {/* Avatar lightbox */}
      {avatarLightbox && (
        <div className="fixed inset-0 z-[100] flex items-center justify-center bg-black/90 backdrop-blur-sm"
          onClick={() => setAvatarLightbox(false)}>
          <button className="absolute top-4 right-4 h-9 w-9 rounded-full bg-white/10 flex items-center justify-center text-white hover:bg-white/20 transition-colors"
            onClick={() => setAvatarLightbox(false)}>
            <X className="h-5 w-5" />
          </button>
          {profile.avatarUrl ? (
            <img src={profile.avatarUrl} alt={profile.name}
              className="max-w-[90vw] max-h-[90vh] rounded-2xl object-contain"
              onClick={e => e.stopPropagation()} />
          ) : (
            <div className={`h-48 w-48 rounded-2xl ${profile.color} flex items-center justify-center text-white text-6xl font-bold`}
              onClick={e => e.stopPropagation()}>
              {profile.avatar}
            </div>
          )}
        </div>
      )}

      {/* Report dialog */}
      <Dialog open={reportOpen} onOpenChange={v => !v && closeReport()}>
        <DialogContent className="sm:max-w-sm">
          <DialogHeader>
            <DialogTitle>{reportSubmitted ? "Report submitted" : `Report ${profile?.name ?? "this user"}`}</DialogTitle>
            {!reportSubmitted && <DialogDescription>Help us understand what's wrong. Your report is anonymous.</DialogDescription>}
          </DialogHeader>
          {reportSubmitted ? (
            <div className="py-6 text-center space-y-3">
              <div className="h-14 w-14 rounded-full bg-primary/10 flex items-center justify-center mx-auto">
                <Check className="h-7 w-7 text-primary" />
              </div>
              <p className="text-sm text-foreground font-medium">Thanks for letting us know</p>
              <p className="text-xs text-muted-foreground leading-relaxed">We review all reports carefully and will take action within 24 hours if the profile violates our guidelines.</p>
              <Button className="w-full mt-2" onClick={closeReport}>Done</Button>
            </div>
          ) : (
            <>
              <div className="space-y-2 py-2">
                {PROFILE_REPORT_REASONS.map(r => (
                  <button key={r} onClick={() => setReportReason(r)}
                    className={`w-full text-left px-4 py-3 rounded-xl text-sm transition-colors border ${reportReason === r ? "border-primary bg-primary/5 text-foreground font-medium" : "border-transparent hover:bg-muted text-foreground"}`}>
                    {r}
                  </button>
                ))}
                {reportReason && (
                  <Textarea
                    value={reportDetails}
                    onChange={e => setReportDetails(e.target.value)}
                    placeholder="Add more details (optional)"
                    rows={2}
                    className="mt-2 text-sm"
                  />
                )}
              </div>
              <DialogFooter>
                <Button variant="outline" onClick={closeReport}>Cancel</Button>
                <Button onClick={handleReport} disabled={!reportReason || reportSubmitting}>
                  {reportSubmitting ? "Submitting..." : "Submit Report"}
                </Button>
              </DialogFooter>
            </>
          )}
        </DialogContent>
      </Dialog>
    </Layout>
  );
}
