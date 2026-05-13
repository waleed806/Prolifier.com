import { ReactNode, useEffect, useState, useRef } from "react";
import { Link, useLocation } from "react-router-dom";
import { useTheme } from "@/context/ThemeContext";
import { useUser } from "@/context/UserContext";
import { Home, Search, MessageCircle, Users, Bell, Settings, Sun, Moon, MessageSquarePlus, Plus, Handshake } from "lucide-react";
import { useNavigate } from "react-router-dom";
import { supabase } from "@/lib/supabase";
import { getSharedSocket } from "@/lib/socket";
import UploadStatusBar from "@/components/UploadStatusBar";

const NAV_PATHS = [
  { to: "/feed",          icon: Home,          label: "Feed"          },
  { to: "/discover",      icon: Search,        label: "Discover"      },
  { to: "/match",         icon: Handshake,     label: "Match"         },
  { to: "/messages",      icon: MessageCircle, label: "Messages"      },
  { to: "/groups",        icon: Users,         label: "Communities"   },
  { to: "/notifications", icon: Bell,          label: "Notifications" },
  { to: "/settings",      icon: Settings,      label: "Settings"      },
];


// ── DVD screensaver prank — activate by clicking the logo 5 times fast ───────
function DVDScreensaver({ onClose }: { onClose: () => void }) {
  const [pos, setPos] = useState({ x: 100, y: 100 });
  const velRef = useRef({ x: 3.5, y: 2.8 });
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    let animId: number;
    const step = () => {
      setPos(prev => {
        const el = ref.current;
        if (!el) return prev;
        const W = window.innerWidth  - el.offsetWidth;
        const H = window.innerHeight - el.offsetHeight;
        let nx = prev.x + velRef.current.x;
        let ny = prev.y + velRef.current.y;
        if (nx <= 0 || nx >= W) { velRef.current.x *= -1; nx = Math.max(0, Math.min(nx, W)); }
        if (ny <= 0 || ny >= H) { velRef.current.y *= -1; ny = Math.max(0, Math.min(ny, H)); }
        return { x: nx, y: ny };
      });
      animId = requestAnimationFrame(step);
    };
    animId = requestAnimationFrame(step);
    return () => cancelAnimationFrame(animId);
  }, []);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") onClose(); };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  return (
    <div className="fixed inset-0 z-[9999] bg-black cursor-pointer" onClick={onClose}>
      <div ref={ref} className="absolute select-none" style={{ left: pos.x, top: pos.y }}>
        <div className="flex items-center gap-4">
          <img src="/Prolifier-Logo.png" className="h-20 w-20 object-contain" alt="Prolifier" />
          <span className="font-display text-6xl font-bold text-white">Prolifier</span>
        </div>
      </div>
      <p className="absolute bottom-4 left-1/2 -translate-x-1/2 text-white/30 text-sm">Press Esc or click to exit</p>
    </div>
  );
}

export default function Layout({ children }: { children: ReactNode }) {
  const { pathname } = useLocation();
  const navigate = useNavigate();
  const { theme, toggleTheme } = useTheme();
  const { user } = useUser();
  const [dvdMode, setDvdMode] = useState(false);
  const logoClicksRef = useRef<number[]>([]);

  const handleNewPost = () => {
    if (pathname === "/feed") {
      window.dispatchEvent(new CustomEvent("prolifier:new-post"));
    } else {
      navigate("/feed");
      // Give Feed time to mount before firing the event
      setTimeout(() => window.dispatchEvent(new CustomEvent("prolifier:new-post")), 300);
    }
  };
  const [notifCount, setNotifCount] = useState(0);
  const [msgCount, setMsgCount] = useState(0);
  const [discoverCount, setDiscoverCount] = useState(0);
  const [groupsCount, setGroupsCount] = useState(0);

  // Rate-limit visibility refreshes
  const lastFetchRef = useRef<number>(0);
  // Ref to the server-filtered group_messages channel — recreated when joined groups change
  const groupMsgChannelRef = useRef<any>(null);

  // Track badges cleared this session — fetchCounts must NEVER restore these.
  // Only a new incoming realtime event (not on that page) removes the flag.
  const sessionClearedRef = useRef<Set<string>>(new Set());
  // Muted senders — badge increments are skipped for these
  const mutedByMeRef = useRef<Set<string>>(new Set());
  // Joined group IDs — used by group_messages realtime handler
  const joinedGroupIdsRef = useRef<Set<string>>(new Set());
  // Deduplication: notification IDs already counted (prevents double-fire from
  // both Supabase postgres_changes and Socket.IO notification:new firing together)
  const seenNotifIdsRef = useRef<Set<string>>(new Set());

  useEffect(() => {
    if (!user.id) return;

    // --- Initial fetch (one-time on mount) ---
    // Mutes are included here so all badge-related queries fire in a single
    // Promise.all instead of 3 parallel + 1 separate fire-and-forget.
    const fetchCounts = async () => {
      lastFetchRef.current = Date.now();
      const [notifRes, msgRes, discoverRes, mutesRes] = await Promise.all([
        (supabase as any)
          .from("notifications")
          .select("id", { count: "exact", head: true })
          .eq("user_id", user.id)
          .eq("read", false)
          .not("type", "in", "(message,match)"),
        (supabase as any)
          .from("notifications")
          .select("id", { count: "exact", head: true })
          .eq("user_id", user.id)
          .eq("read", false)
          .eq("type", "message"),
        (supabase as any)
          .from("connections")
          .select("id", { count: "exact", head: true })
          .eq("receiver_id", user.id)
          .eq("status", "pending")
          .eq("read", false),
        (supabase as any)
          .from("mutes")
          .select("muted_id")
          .eq("muter_id", user.id),
      ]);

      mutedByMeRef.current = new Set((mutesRes.data || []).map((m: any) => m.muted_id));

      const path = window.location.pathname;
      const cleared = sessionClearedRef.current;

      // Only apply a count if:
      //   1. User is NOT currently on that page, AND
      //   2. User has NOT already cleared it this session
      if (!path.startsWith("/notifications") && !cleared.has("/notifications"))
        setNotifCount(notifRes.count ?? 0);
      if (!path.startsWith("/messages") && !cleared.has("/messages"))
        setMsgCount(msgRes.count ?? 0);
      if (!path.startsWith("/discover") && !cleared.has("/discover"))
        setDiscoverCount(discoverRes.count ?? 0);
    };

    fetchCounts();

    // --- Realtime: increment badges on new events ---
    const channel = supabase
      .channel(`layout-badges-${user.id}`)
      .on(
        "postgres_changes",
        {
          event: "INSERT",
          schema: "public",
          table: "notifications",
          filter: `user_id=eq.${user.id}`,
        },
        (payload) => {
          const n = payload.new as any;
          const t = n.type as string;
          // Dedup: skip if this notification was already counted via socket event
          if (n.id && seenNotifIdsRef.current.has(n.id)) return;
          if (n.id) seenNotifIdsRef.current.add(n.id);

          if (t === "message") {
            const actorId = n.actor_id as string | undefined;
            // Skip badge if sender is muted
            if (actorId && mutedByMeRef.current.has(actorId)) return;
            if (!window.location.pathname.startsWith("/messages")) {
              sessionClearedRef.current.delete("/messages");
              setMsgCount((c) => c + 1);
            }
          } else if (t !== "match") {
            if (!window.location.pathname.startsWith("/notifications")) {
              sessionClearedRef.current.delete("/notifications");
              setNotifCount((c) => c + 1);
            }
          }
        }
      )
      .on(
        "postgres_changes",
        {
          event: "INSERT",
          schema: "public",
          table: "connections",
          filter: `receiver_id=eq.${user.id}`,
        },
        (payload) => {
          if ((payload.new as any).status === "pending") {
            if (!window.location.pathname.startsWith("/discover")) {
              sessionClearedRef.current.delete("/discover");
              setDiscoverCount((c) => c + 1);
            }
          }
        }
      )
      // Connection accepted/declined → decrement badge (the pending request is now resolved)
      .on(
        "postgres_changes",
        {
          event: "UPDATE",
          schema: "public",
          table: "connections",
          filter: `receiver_id=eq.${user.id}`,
        },
        (payload) => {
          // Skip if user is on discover or cleared the badge themselves
          if (
            window.location.pathname.startsWith("/discover") ||
            sessionClearedRef.current.has("/discover")
          ) return;
          // If the status moved away from "pending", one request was resolved
          if ((payload.old as any)?.status === "pending" && (payload.new as any)?.status !== "pending") {
            setDiscoverCount(c => Math.max(0, c - 1));
          }
        }
      )
      .subscribe();

    // Visibility change: re-fetch ONLY if tab was away for 5+ minutes
    const onVisible = () => {
      if (
        document.visibilityState === "visible" &&
        Date.now() - lastFetchRef.current > 5 * 60_000
      ) {
        fetchCounts();
      }
    };
    document.addEventListener("visibilitychange", onVisible);

    return () => {
      supabase.removeChannel(channel);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [user.id]);

  // ── Socket-based real-time notification badge updates ─────────────────────
  // Supplements Supabase postgres_changes — fires instantly when server emits
  // "notification:new" directly to the user's socket room after DB insert.
  useEffect(() => {
    if (!user.id) return;
    let socket: ReturnType<typeof getSharedSocket> | null = null;

    supabase.auth.getSession().then(({ data: { session } }) => {
      if (!session?.access_token) return;
      socket = getSharedSocket(session.access_token);

      socket.on("notification:new", (notif: any) => {
        const t = notif.type as string;
        // Dedup: skip if already counted via Supabase postgres_changes
        if (notif.id && seenNotifIdsRef.current.has(notif.id)) return;
        if (notif.id) seenNotifIdsRef.current.add(notif.id);

        if (t === "message") {
          const actorId = notif.actor_id as string | undefined;
          if (actorId && mutedByMeRef.current.has(actorId)) return;
          if (!window.location.pathname.startsWith("/messages")) {
            sessionClearedRef.current.delete("/messages");
            setMsgCount(c => c + 1);
          }
        } else if (t !== "match") {
          if (!window.location.pathname.startsWith("/notifications")) {
            sessionClearedRef.current.delete("/notifications");
            setNotifCount(c => c + 1);
          }
        }
      });
    });

    return () => {
      socket?.off("notification:new");
    };
  }, [user.id]);

  // Clear badge + mark-as-read in DB + lock this badge for the session
  const clearBadge = (to: string) => {
    if (!user.id) return;
    if (to === "/notifications") {
      sessionClearedRef.current.add("/notifications");
      setNotifCount(0);
      (supabase as any)
        .from("notifications")
        .update({ read: true })
        .eq("user_id", user.id)
        .eq("read", false)
        .not("type", "in", "(message,match)")
        .then(() => {});
    } else if (to === "/messages") {
      sessionClearedRef.current.add("/messages");
      setMsgCount(0);
      (supabase as any)
        .from("notifications")
        .update({ read: true })
        .eq("user_id", user.id)
        .eq("type", "message")
        .eq("read", false)
        .then(() => {});
    } else if (to === "/discover") {
      sessionClearedRef.current.add("/discover");
      setDiscoverCount(0);
      (supabase as any)
        .from("connections")
        .update({ read: true })
        .eq("receiver_id", user.id)
        .eq("status", "pending")
        .eq("read", false)
        .then(() => {});
    }
  };

  // Also clear on pathname change (handles direct URL navigation / back-button)
  useEffect(() => {
    if (!user.id) return;
    if (pathname.startsWith("/notifications")) clearBadge("/notifications");
    else if (pathname.startsWith("/messages"))    clearBadge("/messages");
    else if (pathname.startsWith("/discover"))    clearBadge("/discover");
    else if (pathname.startsWith("/groups")) {
      setGroupsCount(0);
      try { localStorage.setItem(`prf_groups_unread_${user.id}`, "0"); } catch { /* ignore */ }
    }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pathname, user.id]);

  // Clear discover badge when Requests tab opens inside Discover page
  useEffect(() => {
    const handler = () => {
      sessionClearedRef.current.add("/discover");
      setDiscoverCount(0);
    };
    window.addEventListener("prolifier:requests-opened", handler);
    return () => window.removeEventListener("prolifier:requests-opened", handler);
  }, []);

  // Clear message badge when all conversations are read (fired by Messages page)
  useEffect(() => {
    const handler = () => {
      sessionClearedRef.current.add("/messages");
      setMsgCount(0);
    };
    window.addEventListener("prolifier:messages-all-read", handler);
    return () => window.removeEventListener("prolifier:messages-all-read", handler);
  }, []);

  // Clear notification badge when Notifications page mounts (handles direct URL)
  useEffect(() => {
    const handler = () => {
      sessionClearedRef.current.add("/notifications");
      setNotifCount(0);
    };
    window.addEventListener("prolifier:notifications-opened", handler);
    return () => window.removeEventListener("prolifier:notifications-opened", handler);
  }, []);

  // Groups unread count — fetch from DB on mount, keep in sync via custom event from Groups.tsx
  useEffect(() => {
    if (!user.id) return;

    const fetchGroupsUnread = async () => {
      if (window.location.pathname.startsWith("/groups")) return;
      try {
        // Step 1: get all groups the user is a member of
        const { data: membership } = await (supabase as any)
          .from("group_members")
          .select("group_id")
          .eq("user_id", user.id);
        const groupIds: string[] = (membership || []).map((r: any) => r.group_id);
        joinedGroupIdsRef.current = new Set(groupIds);

        // (Re)create a server-filtered realtime channel for group_messages.
        // This replaces the previous platform-wide subscription — only messages
        // for groups the user has joined are pushed to this browser.
        if (groupMsgChannelRef.current) {
          supabase.removeChannel(groupMsgChannelRef.current);
          groupMsgChannelRef.current = null;
        }
        if (groupIds.length > 0) {
          groupMsgChannelRef.current = (supabase as any)
            .channel(`layout-group-msgs-${user.id}`)
            .on(
              "postgres_changes",
              {
                event: "INSERT",
                schema: "public",
                table: "group_messages",
                filter: `group_id=in.(${groupIds.join(",")})`,
              },
              (payload: any) => {
                const msg = payload.new as any;
                if (msg.user_id === user.id) return; // own message
                if (msg.is_system) return;            // system event
                // Groups.tsx fires prolifier:groups-unread when mounted.
                // Increment here covers pages where Groups.tsx is not mounted.
                if (!window.location.pathname.startsWith("/groups")) {
                  setGroupsCount(c => c + 1);
                }
              }
            )
            .subscribe();
        }

        if (groupIds.length === 0) { setGroupsCount(0); return; }

        // Step 2: fetch last-read timestamps from DB — source of truth after logout/login or new device.
        // Seed localStorage so subsequent in-session reads (Groups.tsx) stay consistent.
        const { data: lrRows } = await (supabase as any)
          .from("group_last_read")
          .select("group_id, last_read_at")
          .eq("user_id", user.id)
          .in("group_id", groupIds);
        const dbLastRead: Record<string, string> = {};
        for (const row of (lrRows || [])) {
          dbLastRead[row.group_id] = row.last_read_at;
          try { localStorage.setItem(`prf_read_${user.id}_${row.group_id}`, row.last_read_at); } catch { /* ignore */ }
        }
        // DB wins; localStorage as fallback; no epoch default — groups with no history are skipped.
        const getLastRead = (gid: string) =>
          dbLastRead[gid] ?? localStorage.getItem(`prf_read_${user.id}_${gid}`);

        // Find oldest last-read to use as a lower bound so the messages query stays narrow
        const oldestLastRead = groupIds.reduce((oldest: string, gid: string) => {
          const ts = getLastRead(gid);
          if (!ts) return oldest;
          return !oldest || ts < oldest ? ts : oldest;
        }, "");
        if (!oldestLastRead) { setGroupsCount(0); return; }

        // Step 3: fetch messages since oldest last-read
        const { data: msgs } = await (supabase as any)
          .from("group_messages")
          .select("id, group_id, created_at")
          .in("group_id", groupIds)
          .neq("user_id", user.id)
          .eq("is_system", false)
          .gt("created_at", oldestLastRead);

        // Step 4: count per group (O(n) build + O(m) count)
        const msgsByGroup = new Map<string, string[]>();
        for (const m of (msgs || [])) {
          const arr = msgsByGroup.get(m.group_id) ?? [];
          arr.push(m.created_at);
          msgsByGroup.set(m.group_id, arr);
        }
        let total = 0;
        for (const gid of groupIds) {
          const lastRead = getLastRead(gid);
          if (!lastRead) continue; // no read history → skip, don't inflate badge
          total += (msgsByGroup.get(gid) ?? []).filter(t => t > lastRead).length;
        }
        setGroupsCount(total);
        try { localStorage.setItem(`prf_groups_unread_${user.id}`, String(total)); } catch { /* ignore */ }
      } catch { /* ignore */ }
    };

    // Delay 1.5s so this doesn't overlap with the badge-count Promise.all above.
    // The groups-unread badge is non-critical on first render.
    const groupsTimer = setTimeout(fetchGroupsUnread, 1500);

    // Keep in sync when Groups.tsx updates the count (always — including while on /groups
    // so that reading chats clears the badge before the user navigates away)
    const handler = (e: Event) => {
      const total = (e as CustomEvent<number>).detail;
      setGroupsCount(total);
    };
    window.addEventListener("prolifier:groups-unread", handler);
    return () => {
      clearTimeout(groupsTimer);
      window.removeEventListener("prolifier:groups-unread", handler);
      if (groupMsgChannelRef.current) {
        supabase.removeChannel(groupMsgChannelRef.current);
        groupMsgChannelRef.current = null;
      }
    };
  }, [user.id]);

  const getBadge = (to: string) => {
    if (to === "/notifications") return notifCount;
    if (to === "/messages") return msgCount;
    if (to === "/discover") return discoverCount;
    if (to === "/groups") return groupsCount;
    return 0;
  };

  return (
    <>
    <UploadStatusBar />
    <div className="min-h-screen flex bg-background">

      {dvdMode && <DVDScreensaver onClose={() => setDvdMode(false)} />}

      {/* ── Desktop Sidebar ── */}
      <aside className="hidden md:flex flex-col w-64 border-r border-border bg-card fixed h-screen z-30">
        <div className="flex items-center gap-1 px-6 py-5 border-b border-border">
          <Link to="/feed" className="flex items-center gap-1" onClick={(e) => {
            const now = Date.now();
            logoClicksRef.current = [...logoClicksRef.current.filter(t => now - t < 2000), now];
            if (logoClicksRef.current.length >= 5) { logoClicksRef.current = []; setDvdMode(true); e.preventDefault(); }
          }}>
            <img src="/Prolifier-Logo.png" className="h-9 w-9 object-contain shrink-0" alt="Prolifier" />
            <span className="font-display text-xl font-bold text-foreground -ml-0.5">Prolifier</span>
          </Link>
        </div>

        <nav className="flex-1 py-4 px-3 space-y-1 overflow-y-auto">
          {NAV_PATHS.map(({ to, icon: Icon, label }) => {
            const active = to === "/feed" ? pathname === "/feed" : pathname.startsWith(to);
            const badge = getBadge(to);
            return (
              <Link
                key={to}
                to={to}
                onClick={() => clearBadge(to)}
                className={`flex items-center gap-3 px-4 py-2.5 rounded-lg text-sm font-medium transition-all duration-150 ${
                  active
                    ? "bg-primary text-primary-foreground shadow-sm"
                    : "text-muted-foreground hover:bg-secondary hover:text-foreground"
                }`}
              >
                <div className="relative shrink-0">
                  <Icon className="h-4 w-4" />
                  {badge > 0 && (
                    <span className="absolute -top-1.5 -right-1.5 h-4 min-w-4 px-0.5 rounded-full bg-rose-500 text-white text-[10px] font-bold flex items-center justify-center leading-none">
                      {badge > 99 ? "99+" : badge}
                    </span>
                  )}
                </div>
                {label}
              </Link>
            );
          })}

          <Link
            to="/feedback"
            className={`flex items-center gap-3 px-4 py-2.5 rounded-lg text-sm font-medium transition-all duration-150 ${
              pathname === "/feedback"
                ? "bg-primary text-primary-foreground shadow-sm"
                : "text-muted-foreground hover:bg-secondary hover:text-foreground"
            }`}
          >
            <MessageSquarePlus className="h-4 w-4 shrink-0" />
            Feedback
          </Link>

          <button
            onClick={handleNewPost}
            className="w-full mt-1 flex items-center gap-3 px-4 py-2.5 rounded-xl text-sm font-semibold border-2 border-dashed border-primary/50 text-primary hover:border-primary hover:bg-primary/5 active:scale-[0.98] transition-all duration-150"
          >
            <span className="h-5 w-5 rounded-full border-2 border-primary/60 flex items-center justify-center shrink-0">
              <Plus className="h-3 w-3" />
            </span>
            New Post
          </button>
        </nav>

        <div className="p-3 border-t border-border space-y-1">
          <Link
            to="/profile"
            className={`flex items-center gap-3 px-4 py-2.5 rounded-lg text-sm font-medium transition-all duration-150 ${
              pathname === "/profile"
                ? "bg-primary text-primary-foreground shadow-sm"
                : "text-muted-foreground hover:bg-secondary hover:text-foreground"
            }`}
          >
            <div className={`h-6 w-6 rounded-full flex items-center justify-center text-xs font-semibold shrink-0 overflow-hidden ${
              !user.avatarUrl ? `text-white ${user.color}` : ""
            } ${pathname === "/profile" ? "opacity-90" : ""}`}>
              {user.avatarUrl
                ? <img src={user.avatarUrl} alt="avatar" className="w-full h-full object-cover" />
                : user.avatar}
            </div>
            My Profile
          </Link>



          <button
            onClick={toggleTheme}
            className="w-full flex items-center gap-3 px-4 py-2.5 rounded-lg text-sm font-medium text-muted-foreground hover:bg-secondary hover:text-foreground transition-all duration-150"
          >
            {theme === "dark"
              ? <Sun className="h-4 w-4 shrink-0" />
              : <Moon className="h-4 w-4 shrink-0" />}
            {theme === "dark" ? "Light mode" : "Dark mode"}
          </button>
        </div>
      </aside>

      {/* ── Main content ── */}
      <main className="flex-1 md:ml-64 pb-[calc(4rem+env(safe-area-inset-bottom))] md:pb-0">
        {/* Mobile header */}
        <header
          className="md:hidden sticky top-0 z-20 bg-background/90 backdrop-blur-md border-b border-border px-4 flex items-center justify-between"
          style={{ paddingTop: "max(0.75rem, env(safe-area-inset-top))", paddingBottom: "0.75rem" }}
        >
          <Link to="/feed" className="flex items-center gap-1">
            <img src="/Prolifier-Logo.png" className="h-8 w-8 object-contain shrink-0" alt="Prolifier" />
            <span className="font-display text-lg font-bold -ml-0.5">Prolifier</span>
          </Link>

          <div className="flex items-center gap-2">
            <button
              onClick={toggleTheme}
              className="h-8 w-8 rounded-full flex items-center justify-center text-muted-foreground hover:bg-secondary transition-colors"
              aria-label="Toggle theme"
            >
              {theme === "dark" ? <Sun className="h-4 w-4" /> : <Moon className="h-4 w-4" />}
            </button>
            <Link to="/notifications" className="relative">
              {notifCount > 0 && (
                <span className="absolute -top-1 -right-1 h-4 min-w-4 px-0.5 rounded-full bg-rose-500 text-white text-[10px] font-bold flex items-center justify-center z-10 leading-none">
                  {notifCount > 99 ? "99+" : notifCount}
                </span>
              )}
              <div className="h-8 w-8 rounded-full flex items-center justify-center text-muted-foreground hover:bg-secondary transition-colors">
                <Bell className="h-4 w-4" />
              </div>
            </Link>
            <Link to="/profile">
              <div className={`h-8 w-8 rounded-full overflow-hidden flex items-center justify-center text-white text-xs font-semibold ${!user.avatarUrl ? user.color : ""}`}>
                {user.avatarUrl
                  ? <img src={user.avatarUrl} alt="avatar" className="w-full h-full object-cover" />
                  : user.avatar}
              </div>
            </Link>
          </div>
        </header>

        {children}
      </main>

      {/* ── Mobile bottom nav ── */}
      <nav
        className="md:hidden fixed bottom-0 inset-x-0 z-20 bg-background/95 backdrop-blur-md border-t border-border flex justify-around items-center"
        style={{ paddingBottom: "max(0.5rem, env(safe-area-inset-bottom))", paddingTop: "0.5rem" }}
      >
        {(() => {
          const mobileNav = NAV_PATHS.filter(({ to }) => to !== "/notifications");
          const half = Math.floor(mobileNav.length / 2);
          const renderLink = ({ to, icon: Icon, label }: typeof mobileNav[0]) => {
            const active = pathname.startsWith(to);
            const badge = getBadge(to);
            return (
              <Link
                key={to}
                to={to}
                onClick={() => clearBadge(to)}
                className={`relative flex items-center justify-center px-4 py-2 transition-colors ${
                  active ? "text-primary" : "text-muted-foreground"
                }`}
              >
                <Icon className={`h-6 w-6 transition-transform duration-150 ${active ? "scale-110" : ""}`} />
                {badge > 0 && (
                  <span className="absolute top-0.5 right-1.5 h-4 min-w-4 px-0.5 rounded-full bg-rose-500 text-white text-[10px] font-bold flex items-center justify-center leading-none">
                    {badge > 99 ? "99+" : badge}
                  </span>
                )}
              </Link>
            );
          };
          return (
            <>
              {mobileNav.slice(0, half).map(renderLink)}
              <button
                onClick={handleNewPost}
                className="flex flex-col items-center justify-center -mt-4 h-12 w-12 rounded-full bg-primary text-primary-foreground shadow-lg active:scale-95 transition-transform shrink-0"
                aria-label="New post"
              >
                <Plus className="h-6 w-6" />
              </button>
              {mobileNav.slice(half).map(renderLink)}
            </>
          );
        })()}
      </nav>
    </div>
    </>
  );
}
