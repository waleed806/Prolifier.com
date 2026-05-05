import { useState, useEffect, useCallback, useRef } from "react";
import { useNavigate } from "react-router-dom";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Switch } from "@/components/ui/switch";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Search, MapPin, UserPlus, Check, X, UserCheck, ShieldOff } from "lucide-react";
import Layout from "@/components/Layout";
import { toast } from "@/hooks/use-toast";
import { useUser } from "@/context/UserContext";
import { supabase } from "@/lib/supabase";
import { createNotification } from "@/api/notifications";
import { isAbortError } from "@/api/client";
import {
  discoverProfiles,
  getProfile,
  blockUser,
  unblockUser,
} from "@/api/users";
import {
  getConnections,
  getPendingRequests,
  sendRequest,
  acceptRequest,
  declineRequest,
  removeConnection,
  markRequestsRead,
} from "@/api/connections";

type Profile = {
  id: string;
  name: string;
  username?: string;
  avatar: string;
  avatarUrl?: string;
  color: string;
  location: string;
  bio: string;
  project: string;
  skills: string[];
  openToCollab: boolean;
  role?: string;
  isRecommended?: boolean;
};

type Request = {
  requesterId: string;
  name: string;
  avatar: string;
  avatarUrl?: string;
  color: string;
  bio: string;
  project: string;
  location: string;
  createdAt: string;
};

function DiscoverSkeleton() {
  return (
    <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
      {[1,2,3,4].map(i => (
        <div key={i} className="p-5 rounded-xl border border-border bg-card animate-pulse flex flex-col">
          <div className="flex items-start gap-3 mb-3">
            <div className="h-12 w-12 rounded-full bg-muted shrink-0" />
            <div className="flex-1 space-y-2 pt-1">
              <div className="h-3 bg-muted rounded w-28" />
              <div className="h-2.5 bg-muted rounded w-20" />
            </div>
          </div>
          <div className="space-y-2 mb-3">
            <div className="h-2.5 bg-muted rounded w-full" />
            <div className="h-2.5 bg-muted rounded w-3/4" />
          </div>
          <div className="flex gap-2 mb-3">
            <div className="h-5 bg-muted rounded-full w-16" />
            <div className="h-5 bg-muted rounded-full w-14" />
            <div className="h-5 bg-muted rounded-full w-20" />
          </div>
          <div className="flex justify-end mt-auto gap-2">
            <div className="h-8 bg-muted rounded-lg w-24" />
            <div className="h-8 bg-muted rounded-lg w-20" />
          </div>
        </div>
      ))}
    </div>
  );
}

const PAGE_SIZE = 20;

export default function Discover() {
  const { user } = useUser();
  const navigate = useNavigate();
  const [activeTab, setActiveTab] = useState("discover");

  const [profiles, setProfiles] = useState<Profile[]>([]);
  const [connected, setConnected] = useState<Set<string>>(new Set());
  // Lazy-init: skip skeleton entirely if we already have cached profiles to show
  const [loading, setLoading] = useState(() => {
    try {
      return !localStorage.getItem(`prolifier:discover:${user.id}`);
    } catch { return true; }
  });
  const [loadingMore, setLoadingMore] = useState(false);
  const [searching, setSearching] = useState(false);
  const [hasMore, setHasMore] = useState(false);
  const [search, setSearch] = useState("");
  const [debouncedSearch, setDebouncedSearch] = useState("");
  const [collabOnly, setCollabOnly] = useState(false);
  const cursorRef = useRef<string | null>(null);
  const debounceRef = useRef<ReturnType<typeof setTimeout>>();

  const [pending, setPending] = useState<Set<string>>(new Set());
  const [blockedByMe, setBlockedByMe] = useState<Set<string>>(new Set());
  // Skills extracted from user's collab posts — used to recommend profiles
  const [collabSkills, setCollabSkills] = useState<string[]>([]);

  const [requests, setRequests] = useState<Request[]>([]);
  const [requestsLoading, setRequestsLoading] = useState(false);
  const [requestCount, setRequestCount] = useState(0);
  const [acceptingId, setAcceptingId] = useState<string | null>(null);
  const [decliningId, setDecliningId] = useState<string | null>(null);

  useEffect(() => {
    clearTimeout(debounceRef.current);
    debounceRef.current = setTimeout(() => setDebouncedSearch(search), 300);
    return () => clearTimeout(debounceRef.current);
  }, [search]);

  // Fetch user's own collab posts to extract required skills for recommendations.
  // We cache the result in localStorage so recommendations are applied on first paint
  // (prevents profiles reordering after the initial render).
  const SKILLS_CACHE_KEY = `prolifier:collab-skills:${user.id}`;
  useEffect(() => {
    if (!user.id) return;
    // Load cached skills immediately so sort order is stable on first paint
    try {
      const raw = localStorage.getItem(SKILLS_CACHE_KEY);
      if (raw) setCollabSkills(JSON.parse(raw));
    } catch { /* ignore */ }

    (supabase as any)
      .from("collabs")
      .select("skills")
      .eq("user_id", user.id)
      .limit(10)
      .then(({ data }: any) => {
        if (!data || data.length === 0) {
          setCollabSkills([]);
          try { localStorage.removeItem(SKILLS_CACHE_KEY); } catch { /* ignore */ }
          return;
        }
        const all: string[] = [];
        for (const c of data) {
          for (const s of (c.skills || [])) {
            const norm = s.toLowerCase().trim();
            if (norm && !all.some(x => x.toLowerCase().trim() === norm)) all.push(s);
          }
        }
        setCollabSkills(all);
        try { localStorage.setItem(SKILLS_CACHE_KEY, JSON.stringify(all)); } catch { /* quota */ }
      })
      .catch(() => setCollabSkills([]));
  }, [user.id]);

  const DISCOVER_CACHE_KEY = `prolifier:discover:${user.id}`;
  const DISCOVER_CACHE_TTL = 30 * 1000; // 30 seconds — short so name changes reflect quickly

  const mapProfiles = (data: any[]): Profile[] => data.map((p: any) => ({
    id: p.id,
    name: p.name || "Unknown",
    username: p.username || undefined,
    avatar: p.avatar || "?",
    avatarUrl: p.avatar_url || undefined,
    color: p.color || "bg-primary",
    location: p.location || "",
    bio: p.bio || "",
    project: p.project || "",
    skills: p.skills || [],
    openToCollab: p.open_to_collab ?? true,
    role: p.role || "user",
  }));

  const fetchProfiles = useCallback(async (cursor?: string) => {
    if (!user.id) return;

    // Show stale cache immediately on initial load (no cursor = first page)
    // WHY: Cache includes connected/pending/blocked so buttons render correctly
    // on first paint — no flash of wrong state while API loads.
    // Cache is keyed on collabSkills so a new collab post invalidates it.
    const cacheKey = `${DISCOVER_CACHE_KEY}:${collabSkills.slice().sort().join(",")}`;
    // Only use cache on plain initial load (no user-applied search/filters)
    const hasFilters = !!debouncedSearch || collabOnly;
    if (!cursor && !hasFilters) {
      try {
        const raw = localStorage.getItem(cacheKey);
        if (raw) {
          const { ts, profiles: cp, connected: cc, pending: cp2, blocked: cb } = JSON.parse(raw);
          // Filter out deleted accounts from cache before showing
          const alive = (cp as any[]).filter((p: any) => !p.deletedAt);
          setProfiles(alive);
          if (cc) setConnected(new Set(cc));
          if (cp2) setPending(new Set(cp2));
          if (cb) setBlockedByMe(new Set(cb));
          setLoading(false);
          if (Date.now() - ts < DISCOVER_CACHE_TTL) return;
        }
      } catch { /* ignore */ }
    }

    if (cursor) setLoadingMore(true);
    // Only show full skeleton on initial load with no existing profiles to display.
    // For search/filter changes, show a subtle spinner in the search bar instead.
    else if (profiles.length === 0) setLoading(true);
    else setSearching(true);
    try {
      const params: Record<string, string> = {};
      if (cursor) params.cursor = cursor;
      if (debouncedSearch) params.search = debouncedSearch;
      if (collabOnly) params.collabOnly = "true";
      // Only send rankSkills when there's no explicit text search — when searching,
      // the server already finds skill-matched profiles via the overlaps query.
      if (collabSkills.length > 0 && !cursor && !debouncedSearch) params.rankSkills = collabSkills.join(",");

      if (!cursor) {
        // Fetch profiles first — show them immediately, don't wait for connections
        const data = await discoverProfiles(params);
        const mapped = mapProfiles(data);
        setProfiles(mapped);
        setHasMore(data.length === PAGE_SIZE);
        if (data.length > 0) cursorRef.current = data[data.length - 1].created_at;
        setLoading(false);
        setSearching(false);

        // Fetch connections + blocks in background — buttons update after profiles are visible
        Promise.all([
          getConnections().catch(() => []),
          (supabase as any).from("blocks").select("blocked_id").eq("blocker_id", user.id),
        ]).then(([conns, blocksRes]) => {
          const acceptedIds = new Set<string>();
          const pendingIds = new Set<string>();
          for (const c of conns) {
            const otherId = c.requester_id === user.id ? c.receiver_id : c.requester_id;
            if (c.status === "accepted") acceptedIds.add(otherId);
            else if (c.status === "pending" && c.requester_id === user.id) pendingIds.add(c.receiver_id);
          }
          const blockedSet = new Set<string>((blocksRes.data || []).map((b: any) => b.blocked_id as string));
          setConnected(acceptedIds);
          setPending(pendingIds);
          setBlockedByMe(blockedSet);
          try {
            localStorage.setItem(cacheKey, JSON.stringify({
              ts: Date.now(), profiles: mapped,
              connected: [...acceptedIds], pending: [...pendingIds], blocked: [...blockedSet],
            }));
          } catch { /* quota */ }
        }).catch(() => {});
      } else {
        const data = await discoverProfiles(params);
        const mapped = mapProfiles(data);
        setProfiles(prev => [...prev, ...mapped]);
        setHasMore(data.length === PAGE_SIZE);
        if (data.length > 0) cursorRef.current = data[data.length - 1].created_at;
        setLoadingMore(false);
      }
    } catch (err: any) {
      if (isAbortError(err)) return;
      toast({ title: "Failed to load profiles", description: err.message, variant: "destructive" });
      setLoading(false);
      setLoadingMore(false);
      setSearching(false);
    }
  }, [user.id, debouncedSearch, collabOnly, collabSkills]);

  useEffect(() => {
    if (!user.id) return;
    cursorRef.current = null;
    fetchProfiles();
  }, [user.id, debouncedSearch, collabOnly, collabSkills, fetchProfiles]);

  // When current user's name changes, clear discover cache + re-fetch so their
  // updated name reflects immediately everywhere in the profiles list.
  const prevNameRef = useRef(user.name);
  useEffect(() => {
    if (prevNameRef.current === user.name) return;
    prevNameRef.current = user.name;
    try {
      Object.keys(localStorage)
        .filter(k => k.startsWith("prolifier:discover:"))
        .forEach(k => localStorage.removeItem(k));
    } catch {}
    cursorRef.current = null;
    fetchProfiles();
  }, [user.name, fetchProfiles]);

  const fetchRequests = useCallback(async () => {
    if (!user.id) return;
    setRequestsLoading(true);
    try {
      const data = await getPendingRequests();
      const mapped: Request[] = data.map((r: any) => ({
        requesterId: r.requester_id,
        name: r.profiles?.name || "Unknown",
        avatar: r.profiles?.avatar || "?",
        avatarUrl: r.profiles?.avatar_url || undefined,
        color: r.profiles?.color || "bg-primary",
        bio: r.profiles?.bio || "",
        project: r.profiles?.project || "",
        location: r.profiles?.location || "",
        createdAt: r.created_at,
      }));
      setRequests(mapped);
    } catch (err: any) {
      if (isAbortError(err)) return;
      toast({ title: "Failed to load requests", description: err.message, variant: "destructive" });
    } finally {
      setRequestsLoading(false);
    }
  }, [user.id]);

  useEffect(() => {
    if (activeTab === "requests" && user.id) {
      fetchRequests();
      setRequestCount(0);
      window.dispatchEvent(new Event("prolifier:requests-opened"));
      markRequestsRead().catch(() => {});
    }
  }, [activeTab, user.id, fetchRequests]);

  // Fetch unread request count on mount
  useEffect(() => {
    if (!user.id) return;
    (supabase as any)
      .from("connections")
      .select("id", { count: "exact", head: true })
      .eq("receiver_id", user.id)
      .eq("status", "pending")
      .eq("read", false)
      .then(({ count }: any) => setRequestCount(count ?? 0));
  }, [user.id]);

  const handleUnblock = async (id: string, name: string) => {
    try {
      await unblockUser(id);
      setBlockedByMe(prev => { const next = new Set(prev); next.delete(id); return next; });
      toast({ title: `${name} unblocked` });
    } catch (err: any) {
      if (!isAbortError(err)) toast({ title: "Failed to unblock", description: err.message, variant: "destructive" });
    }
  };

  const handleConnect = async (id: string, name: string) => {
    const isConnected = connected.has(id);
    const isPending = pending.has(id);

    if (isConnected) {
      setConnected(prev => { const n = new Set(prev); n.delete(id); return n; });
      try {
        await removeConnection(id);
        toast({ title: "Connection removed", description: `You disconnected from ${name}.` });
      } catch (err: any) {
        setConnected(prev => new Set([...prev, id]));
        if (!isAbortError(err)) toast({ title: "Failed to remove connection", description: err.message, variant: "destructive" });
      }
      return;
    }

    if (isPending) {
      setPending(prev => { const n = new Set(prev); n.delete(id); return n; });
      try {
        await removeConnection(id);
        toast({ title: "Request cancelled" });
      } catch (err: any) {
        setPending(prev => new Set([...prev, id]));
        if (!isAbortError(err)) toast({ title: "Failed to cancel request", description: err.message, variant: "destructive" });
      }
      return;
    }

    setPending(prev => new Set(prev).add(id));
    try {
      await sendRequest(id);
      toast({ title: "Connection request sent! 🤝", description: `${name} will be notified.` });
      createNotification({
        userId: id,
        type: "match",
        text: `${user.name} sent you a connection request`,
        subtext: user.bio?.slice(0, 60) || undefined,
        action: `profile:${user.id}`,
        actorId: user.id,
      });
    } catch (err: any) {
      setPending(prev => { const n = new Set(prev); n.delete(id); return n; });
      if (!isAbortError(err)) toast({ title: "Failed to send request", description: err.message, variant: "destructive" });
    }
  };

  const handleAccept = async (requesterId: string, name: string) => {
    setAcceptingId(requesterId);
    try {
      await acceptRequest(requesterId);
      setRequests(prev => prev.filter(r => r.requesterId !== requesterId));
      setRequestCount(prev => Math.max(0, prev - 1));
      setConnected(prev => new Set([...prev, requesterId]));
      setPending(prev => { const n = new Set(prev); n.delete(requesterId); return n; });
      toast({ title: `Connected with ${name}! 🎉` });
      createNotification({
        userId: requesterId,
        type: "match",
        text: `${user.name} accepted your connection request`,
        action: `profile:${user.id}`,
        actorId: user.id,
      });
    } catch (err: any) {
      if (!isAbortError(err)) toast({ title: "Failed to accept", description: err.message, variant: "destructive" });
    } finally {
      setAcceptingId(null);
    }
  };

  const handleDecline = async (requesterId: string, name: string) => {
    setDecliningId(requesterId);
    try {
      await declineRequest(requesterId);
      setRequests(prev => prev.filter(r => r.requesterId !== requesterId));
      setRequestCount(prev => Math.max(0, prev - 1));
      toast({ title: `Request from ${name} declined` });
    } catch (err: any) {
      if (!isAbortError(err)) toast({ title: "Failed to decline", description: err.message, variant: "destructive" });
    } finally {
      setDecliningId(null);
    }
  };

  // Skill match helper — case-insensitive, handles "React" / "react" / "React.js"
  const skillMatches = (profileSkills: string[], needed: string[]): boolean => {
    if (needed.length === 0) return false;
    return needed.some(need => {
      const n = need.toLowerCase().replace(/[.\s]/g, "");
      return profileSkills.some(ps => {
        const p = ps.toLowerCase().replace(/[.\s]/g, "");
        return p === n || p.includes(n) || n.includes(p);
      });
    });
  };

  // Apply recommendations: mark profiles whose skills match the user's collab needs
  const withRecommendations = profiles.map(p => ({
    ...p,
    isRecommended: collabSkills.length > 0 && skillMatches(p.skills, collabSkills),
  }));

  // Sort: recommended first → open to collab → rest (stable within each group)
  const filtered = [...withRecommendations].sort((a, b) => {
    if (a.isRecommended && !b.isRecommended) return -1;
    if (!a.isRecommended && b.isRecommended) return 1;
    if (a.openToCollab && !b.openToCollab) return -1;
    if (!a.openToCollab && b.openToCollab) return 1;
    return 0;
  });

  return (
    <Layout>
      <div className="max-w-6xl mx-auto px-4 py-6">
        <h1 className="font-display text-2xl font-bold mb-6">Discover</h1>

        <Tabs value={activeTab} onValueChange={setActiveTab}>
          <TabsList className="w-full mb-6">
            <TabsTrigger value="discover" className="flex-1">People</TabsTrigger>
            <TabsTrigger value="requests" className="flex-1">
              Requests
              {requestCount > 0 && (
                <span className="ml-1.5 h-4 min-w-4 px-1 rounded-full bg-rose-500 text-white text-[10px] font-bold inline-flex items-center justify-center">
                  {requestCount}
                </span>
              )}
            </TabsTrigger>
          </TabsList>

          {/* ── Discover People ── */}
          <TabsContent value="discover" className="space-y-4">
            <div className="flex gap-3 mb-4">
              <div className="relative flex-1">
                {searching
                  ? <div className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 rounded-full border-2 border-primary border-t-transparent animate-spin" />
                  : <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground" />
                }
                <Input
                  placeholder="Search by name, @username, skill, bio, project..."
                  value={search}
                  onChange={e => setSearch(e.target.value)}
                  className="pl-10 h-11"
                />
              </div>
            </div>

            <div className="flex items-center justify-between mb-6">
              <div className="flex items-center gap-2">
                <Switch checked={collabOnly} onCheckedChange={setCollabOnly} />
                <span className="text-sm text-muted-foreground">Open to collaborate only</span>
              </div>
              <span className="text-xs text-muted-foreground">
                {loading ? "Loading..." : `${filtered.length} builder${filtered.length !== 1 ? "s" : ""}${hasMore ? "+" : ""}`}
              </span>
            </div>

            {loading ? (
              <DiscoverSkeleton />
            ) : filtered.length === 0 ? (
              <div className="text-center py-14 text-muted-foreground">
                <p className="text-sm font-medium mb-1">
                  {profiles.length === 0 ? "No other builders yet" : "No builders found"}
                </p>
                <p className="text-xs mb-3">
                  {profiles.length === 0
                    ? "Invite friends to join Prolifier!"
                    : "Try adjusting your search or filters."}
                </p>
                {(debouncedSearch || collabOnly) && (
                  <button className="text-xs text-primary hover:underline"
                    onClick={() => { setSearch(""); setCollabOnly(false); }}>
                    Clear filters
                  </button>
                )}
              </div>
            ) : (
              <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
                {filtered.map((p) => {
                  const isConnected = connected.has(p.id);
                  const isPending = pending.has(p.id);
                  const isBlockedByMe = blockedByMe.has(p.id);
                  return (
                    <div
                      key={p.id}
                      className="p-5 rounded-xl border border-border bg-card hover:shadow-md transition-shadow flex flex-col animate-in fade-in slide-in-from-bottom-2 duration-300"
                    >
                      <div className="flex items-start gap-3 mb-3">
                        <button
                          onClick={() => navigate(`/profile/${p.id}`)}
                          className={`h-12 w-12 rounded-full ${p.color} flex items-center justify-center text-white font-semibold shrink-0 hover:opacity-80 transition-opacity overflow-hidden relative`}
                        >
                          {/* Always show initials as background — image fades in on top */}
                          <span className="absolute inset-0 flex items-center justify-center select-none">{p.avatar}</span>
                          {p.avatarUrl && (
                            <img
                              src={p.avatarUrl}
                              alt={p.name}
                              decoding="async"
                              className="absolute inset-0 w-full h-full object-cover transition-opacity duration-200 opacity-0"
                              onLoad={e => (e.currentTarget.style.opacity = "1")}
                            />
                          )}
                        </button>
                        <div className="flex-1 min-w-0">
                          <button
                            onClick={() => navigate(`/profile/${p.id}`)}
                            className="inline-flex items-center gap-1 font-semibold text-foreground hover:underline text-left text-sm"
                          >
                            {p.name}
                            {p.role === "admin" && (
                              <span title="Verified" className="shrink-0 h-4 w-4 rounded-full bg-blue-500 inline-flex items-center justify-center">
                                <Check className="h-2.5 w-2.5 text-white stroke-[3]" />
                              </span>
                            )}
                          </button>
                          {p.location && (
                            <p className="text-xs text-muted-foreground flex items-center gap-1">
                              <MapPin className="h-3 w-3 shrink-0" /> {p.location}
                            </p>
                          )}
                          <span className={`inline-flex items-center gap-1 text-xs font-semibold px-2 py-0.5 rounded-full border mt-1 ${
                            p.openToCollab
                              ? "bg-emerald-500 text-white border-emerald-500"
                              : "bg-secondary text-muted-foreground border-border"
                          }`}>
                            <span className={`h-1.5 w-1.5 rounded-full shrink-0 ${p.openToCollab ? "bg-white" : "bg-muted-foreground"}`}/>
                            {p.openToCollab ? "Open to collab" : "Not available"}
                          </span>
                        </div>
                      </div>

                      <div className="flex-1">
                        {p.bio && <p className="text-sm text-foreground mb-2 leading-relaxed line-clamp-2">{p.bio}</p>}
                        {p.project && (
                          <p className="text-xs text-muted-foreground mb-2">
                            Building: <span className="text-primary font-medium">{p.project}</span>
                          </p>
                        )}
                      </div>

                      <div className="flex items-center gap-2 mt-3 pt-3 border-t border-border/50">
                        {isBlockedByMe ? (
                          <>
                            <span className="flex-1 text-xs text-muted-foreground font-medium flex items-center gap-1.5">
                              <ShieldOff className="h-3.5 w-3.5" /> Blocked
                            </span>
                            <Button
                              size="sm"
                              variant="outline"
                              className="flex-1 gap-1.5 text-xs h-9"
                              onClick={() => handleUnblock(p.id, p.name)}
                            >
                              Unblock
                            </Button>
                          </>
                        ) : (
                          <>
                            <Button
                              size="sm"
                              variant="outline"
                              className="flex-1 gap-1.5 text-xs h-9"
                              onClick={() => navigate(`/profile/${p.id}`)}
                            >
                              View Profile
                            </Button>
                            <Button
                              size="sm"
                              variant={isConnected || isPending ? "outline" : "default"}
                              className={`flex-1 gap-1.5 text-xs h-9 ${isConnected ? "border-primary text-primary" : isPending ? "border-muted-foreground text-muted-foreground" : ""}`}
                              onClick={() => handleConnect(p.id, p.name)}
                            >
                              {isConnected
                                ? <><Check className="h-3.5 w-3.5" /> Connected</>
                                : isPending
                                  ? "Pending…"
                                  : <><UserPlus className="h-3.5 w-3.5" /> Connect</>}
                            </Button>
                          </>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            )}

            {hasMore && !loading && (
              <div className="flex justify-center pt-2">
                <Button
                  variant="outline"
                  onClick={() => fetchProfiles(cursorRef.current!)}
                  disabled={loadingMore}
                  className="gap-2"
                >
                  {loadingMore
                    ? <><div className="h-3.5 w-3.5 rounded-full border-2 border-primary border-t-transparent animate-spin" /> Loading…</>
                    : "Load more"}
                </Button>
              </div>
            )}
          </TabsContent>

          {/* ── Requests ── */}
          <TabsContent value="requests">
            {requestsLoading ? (
              <div className="flex items-center justify-center py-16">
                <div className="h-6 w-6 rounded-full border-2 border-primary border-t-transparent animate-spin" />
              </div>
            ) : requests.length === 0 ? (
              <div className="text-center py-14 text-muted-foreground">
                <UserCheck className="h-10 w-10 mx-auto mb-3 opacity-25" />
                <p className="text-sm font-medium mb-1">No pending requests</p>
                <p className="text-xs">When someone sends you a connection request, it will appear here.</p>
              </div>
            ) : (
              <div className="space-y-3">
                <p className="text-xs text-muted-foreground mb-2">{requests.length} pending request{requests.length !== 1 ? "s" : ""}</p>
                {requests.map((r) => (
                  <div
                    key={r.requesterId}
                    className="flex items-center gap-4 p-4 rounded-xl border border-border bg-card animate-in fade-in duration-200"
                  >
                    <button
                      onClick={() => navigate(`/profile/${r.requesterId}`)}
                      className={`h-12 w-12 rounded-full ${r.color} flex items-center justify-center text-white font-semibold shrink-0 hover:opacity-80 transition-opacity overflow-hidden relative`}
                    >
                      <span className="absolute inset-0 flex items-center justify-center select-none">{r.avatar}</span>
                      {r.avatarUrl && (
                        <img src={r.avatarUrl} alt={r.name} decoding="async" className="absolute inset-0 w-full h-full object-cover transition-opacity duration-200 opacity-0" onLoad={e => (e.currentTarget.style.opacity = "1")} />
                      )}
                    </button>

                    <div className="flex-1 min-w-0">
                      <div className="flex items-center justify-between gap-2">
                        <button
                          onClick={() => navigate(`/profile/${r.requesterId}`)}
                          className="font-semibold text-sm text-foreground hover:underline text-left"
                        >
                          {r.name}
                        </button>
                        {r.location && (
                          <p className="text-xs text-muted-foreground flex items-center gap-1 shrink-0">
                            <MapPin className="h-3 w-3 shrink-0" /> {r.location}
                          </p>
                        )}
                      </div>
                      {r.bio && <p className="text-xs text-muted-foreground mt-1 line-clamp-1">{r.bio}</p>}
                    </div>

                    <div className="flex flex-col gap-2 shrink-0">
                      <Button
                        size="sm"
                        className="h-8 px-4 text-xs gap-1.5"
                        disabled={acceptingId === r.requesterId}
                        onClick={() => handleAccept(r.requesterId, r.name)}
                      >
                        {acceptingId === r.requesterId
                          ? <div className="h-3 w-3 rounded-full border-2 border-primary-foreground border-t-transparent animate-spin" />
                          : <Check className="h-3.5 w-3.5" />}
                        Accept
                      </Button>
                      <Button
                        size="sm"
                        variant="outline"
                        className="h-8 px-4 text-xs gap-1.5"
                        disabled={decliningId === r.requesterId}
                        onClick={() => handleDecline(r.requesterId, r.name)}
                      >
                        {decliningId === r.requesterId
                          ? <div className="h-3 w-3 rounded-full border-2 border-muted-foreground border-t-transparent animate-spin" />
                          : <X className="h-3.5 w-3.5" />}
                        Decline
                      </Button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </TabsContent>
        </Tabs>
      </div>
    </Layout>
  );
}
