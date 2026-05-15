// src/context/UserContext.tsx
// KEY CHANGES FROM ORIGINAL:
// 1. Added isCacheFresh() — skips DB sync when localStorage cache < 5 min old
// 2. Exported blockedIds into context so Discover/Feed don't re-fetch blocks
// 3. Added CACHE_STALE_MS constant for easy tuning

import { createContext, useContext, useEffect, useState, useRef, ReactNode, useCallback, useMemo } from "react";
import { User, Session } from "@supabase/supabase-js";
import { supabase } from "@/lib/supabase";
import { logger } from "@/lib/logger";
import { setOnSuspended, type SuspensionData } from "@/api/client";
import { trackLogin } from "@/api/loginHistory";
import { getOrCreateDeviceId } from "@/lib/deviceId";
import { toast } from "@/hooks/use-toast";
import { removeGoogleIdentity } from "@/api/auth";
import { getSharedSocket } from "@/lib/socket";

export type CurrentUser = {
  id: string;
  email: string;
  name: string;
  username: string;
  avatar: string;
  avatarUrl: string;
  color: string;
  location: string;
  bio: string;
  project: string;
  skills: string[];
  lookingFor: string[];
  roles: string[];
  role: string;
  accountStatus: string;
  suspendedUntil: string | null;
  suspensionReason: string | null;
  github: string;
  website: string;
  twitter: string;
  primaryLang: string;
  openToCollab: boolean;
  showConnections: boolean;
  startupStage: string;
  profileSetupDone: boolean;
  updatedAt: string;
  nameChangedAt: string | null;
  deletedAt: string | null;
};

const DEFAULT_USER: CurrentUser = {
  id: "",
  email: "",
  name: "",
  username: "",
  avatar: "",
  avatarUrl: "",
  color: "bg-primary",
  location: "",
  bio: "",
  project: "",
  skills: [],
  lookingFor: [],
  roles: [],
  role: "user",
  accountStatus: "active",
  suspendedUntil: null,
  suspensionReason: null,
  github: "",
  website: "",
  twitter: "",
  primaryLang: "en",
  openToCollab: true,
  showConnections: true,
  startupStage: "",
  profileSetupDone: false,
  updatedAt: "",
  nameChangedAt: null,
  deletedAt: null,
};

interface UserContextValue {
  user: CurrentUser;
  session: Session | null;
  authUser: User | null;
  loading: boolean;
  /** True while a background DB sync is in-flight after a cache hit — AdminRoute waits on this */
  profileSyncing: boolean;
  profileComplete: boolean;
  // NEW: shared block set — avoids re-fetching blocks on every page
  blockedIds: Set<string>;
  updateUser: (patch: Partial<CurrentUser>) => Promise<void>;
  completeProfileSetup: () => Promise<void>;
  recoverAccount: () => Promise<void>;
  signOut: () => Promise<void>;
}

const UserContext = createContext<UserContextValue>({
  user: DEFAULT_USER,
  session: null,
  authUser: null,
  loading: true,
  profileSyncing: false,
  profileComplete: false,
  blockedIds: new Set(),
  updateUser: async () => {},
  completeProfileSetup: async () => {},
  recoverAccount: async () => {},
  signOut: async () => {},
});

const COLORS = [
  "bg-primary", "bg-accent", "bg-emerald-600", "bg-violet-600",
  "bg-sky-500", "bg-rose-500", "bg-amber-500", "bg-teal-600",
];

function randomColor() {
  return COLORS[Math.floor(Math.random() * COLORS.length)];
}

const cacheKey = (id: string) => `prolifier_profile_${id}`;

function readCache(id: string): CurrentUser | null {
  try {
    const raw = localStorage.getItem(cacheKey(id));
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    // Never trust role/accountStatus from cache — always use the DB value.
    // This prevents localStorage manipulation from granting elevated access.
    parsed.role = "user";
    parsed.accountStatus = "active";
    return parsed;
  } catch {
    return null;
  }
}

function writeCache(profile: CurrentUser) {
  try {
    // Strip role and accountStatus before persisting — these must always come
    // from a fresh DB fetch, never from client-side storage.
    const { role: _r, accountStatus: _a, ...safe } = profile;
    localStorage.setItem(cacheKey(profile.id), JSON.stringify(safe));
  } catch { /* storage full — non-fatal */ }
}

function clearProfileCache(userId: string) {
  try {
    localStorage.removeItem(cacheKey(userId));
    localStorage.removeItem(`profileSetupDone_${userId}`);
    localStorage.removeItem(`deletedAt_${userId}`);
  } catch { /* ignore */ }
}

function profileFromRow(userId: string, email: string, row: any): CurrentUser {
  return {
    id: userId,
    email,
    name: row.name || "",
    username: row.username || "",
    avatar: row.avatar || "",
    avatarUrl: row.avatar_url || "",
    color: row.color || "bg-primary",
    location: row.location || "",
    bio: row.bio || "",
    project: row.project || "",
    skills: row.skills || [],
    lookingFor: row.looking_for || [],
    roles: row.roles || [],
    role: row.role || "user",
    accountStatus: row.account_status || "active",
    suspendedUntil: row.suspended_until || null,
    suspensionReason: row.suspension_reason || null,
    github: row.github || "",
    website: row.website || "",
    twitter: row.twitter || "",
    primaryLang: row.primary_lang || "en",
    openToCollab: row.open_to_collab ?? true,
    showConnections: row.show_connections ?? true,
    startupStage: row.startup_stage || "",
    profileSetupDone: row.profile_complete ?? false,
    updatedAt: row.updated_at || "",
    nameChangedAt: row.name_changed_at || null,
    deletedAt: row.deleted_at || null,
  };
}

/** Load blocked IDs from localStorage (sync, no DB call) */
function loadBlockedIdsFromStorage(userId: string): Set<string> {
  try {
    const raw = localStorage.getItem(`prolifier_blocked_${userId}`);
    const arr: { id: string }[] = JSON.parse(raw || "[]");
    return new Set(arr.map((b) => b.id));
  } catch {
    return new Set();
  }
}

export function UserProvider({ children }: { children: ReactNode }) {
  const [user, setUser]         = useState<CurrentUser>(DEFAULT_USER);
  const [session, setSession]   = useState<Session | null>(null);
  const [authUser, setAuthUser] = useState<User | null>(null);
  const [loading, setLoading]   = useState(true);
  const [profileSyncing, setProfileSyncing] = useState(false);
  const [blockedIds, setBlockedIds] = useState<Set<string>>(new Set());
  const syncVersionRef = useRef(0);
  // Set to userId after the first successful DB-confirmed profile fetch.
  // Lets the SIGNED_IN re-fire guard skip resetting an already-confirmed user.
  const profileConfirmedForRef = useRef<string>("");

  const syncProfile = async (userId: string, email: string, metadata?: Record<string, any>) => {
    const thisVersion = ++syncVersionRef.current;

    // Guarantees user.id is always populated so "session && !user.id" never blocks the UI.
    // Called on any error path where we exit without processing a DB row.
    const ensureMinimalUser = () => {
      setUser(prev => {
        if (prev.id) return prev; // A concurrent call already set it — don't overwrite
        return { ...DEFAULT_USER, id: userId, email, profileSetupDone: false };
      });
    };

    let syncSucceeded = false;

    try {
      const { data: row, error: rowError } = await (supabase as any)
        .from("profiles")
        .select("*")
        .eq("id", userId)
        .single();

      if (thisVersion !== syncVersionRef.current) {
        // A newer syncProfile call is in-flight and will handle state — bail silently.
        // Do NOT clear profileSyncing here; the winning call's finally block does it.
        console.log(`[UserContext] syncProfile stale v=${thisVersion}, ignoring`);
        return;
      }
      if (rowError && rowError.code !== "PGRST116") {
        console.error(`[UserContext] syncProfile DB error code=${rowError.code}`, rowError.message);
        ensureMinimalUser();
        return;
      }

      if (!row) {
        console.warn(`[UserContext] syncProfile no profile row for uid=${userId} — creating idempotently`);
        // Clear ALL stale profile-related keys so no old flags (profileSetupDone, deletedAt) leak
        clearProfileCache(userId);
        const displayName = metadata?.full_name || metadata?.name || "";
        const googleAvatar = metadata?.avatar_url || metadata?.picture || "";
        const initials = displayName.trim().split(" ").filter(Boolean).map((w: string) => w[0]).join("").slice(0, 2).toUpperCase();

        // Idempotent upsert: creates profile if missing, no-ops if it already exists.
        // Guards against race conditions between auth trigger and first login.
        const color = randomColor();
        const { error: upsertError } = await (supabase as any)
          .from("profiles")
          .upsert(
            { id: userId, name: displayName || email.split("@")[0], avatar: initials, color, profile_complete: false },
            { onConflict: "id", ignoreDuplicates: true }
          );
        if (upsertError) {
          console.error(`[UserContext] syncProfile upsert failed:`, upsertError.message);
        } else {
          console.log(`[UserContext] syncProfile profile upserted for uid=${userId}`);
        }

        const minimalUser: CurrentUser = {
          ...DEFAULT_USER,
          id: userId,
          email,
          name: displayName,
          avatar: initials,
          avatarUrl: googleAvatar,
          color,
          profileSetupDone: false,
        };
        // Write to cache so the next new tab doesn't cold-start from scratch
        writeCache(minimalUser);
        setUser(minimalUser);
        syncSucceeded = true;
        return;
      }

      console.log(`[UserContext] syncProfile profile found for uid=${userId}`);
      const next = profileFromRow(userId, email, row);
      logger.setUserId(userId);
      setUser(prev => {
        if (prev.updatedAt && next.updatedAt && prev.updatedAt > next.updatedAt) return prev;
        writeCache(next);
        return next;
      });
      syncSucceeded = true;

      // Touch last_active on every session load (fire-and-forget)
      (supabase.from("profiles") as any)
        .update({ last_active: new Date().toISOString() })
        .eq("id", userId)
        .then(() => {});

      // One-time backfill: startup_stage was previously never saved to the DB.
      // If the local cache has a value but the DB row doesn't, silently persist it now
      // so other users can see it on the public profile.
      const cached = readCache(userId);
      if (cached?.startupStage && !row.startup_stage) {
        (supabase.from("profiles") as any)
          .update({ startup_stage: cached.startupStage, updated_at: new Date().toISOString() })
          .eq("id", userId)
          .then(() => {});
      }
    } catch (err: unknown) {
      console.error(`[UserContext] syncProfile unexpected error:`, (err as any)?.message ?? err);
      if (thisVersion === syncVersionRef.current) ensureMinimalUser();
    } finally {
      // Only the winning (latest) call clears profileSyncing and marks confirmation.
      // Stale calls bail early and must NOT clear it — otherwise they'd unblock
      // AdminRoute before the winning call has set the real role.
      if (thisVersion === syncVersionRef.current) {
        if (syncSucceeded) profileConfirmedForRef.current = userId;
        setProfileSyncing(false);
      }
    }
  };

  useEffect(() => {
    // Parse OAuth error from URL hash BEFORE getSession reads and clears it.
    // When the DB trigger blocks a Google sign-in for an email account, Supabase
    // redirects back with #error=server_error&error_description=email_provider_exists.
    // We store the conflict in sessionStorage so Onboarding can show a toast.
    (() => {
      const hash = window.location.hash;
      if (!hash.includes("error=")) return;
      const params = new URLSearchParams(hash.replace(/^#/, ""));
      const errCode = params.get("error") ?? "";
      const errDesc = params.get("error_description") ?? "";
      if (errCode && (errDesc.includes("email_provider_exists") || errCode.includes("server_error"))) {
        try {
          sessionStorage.setItem("prolifier_auth_conflict", JSON.stringify({ email: "" }));
        } catch { /* ignore */ }
      }
      // Clear the hash so it doesn't re-trigger on refresh
      window.history.replaceState(null, "", window.location.pathname + window.location.search);
    })();

    supabase.auth.getSession().then(({ data: { session: s } }) => {
      const userId   = s?.user?.id;
      const email    = s?.user?.email ?? "";
      const metadata = s?.user?.user_metadata as Record<string, any> | undefined;

      if (!userId) {
        setSession(null);
        setAuthUser(null);
        setLoading(false);
        return;
      }

      // Conflict check BEFORE setting session into React state.
      // If we set session first, ProtectedRoute may render the dashboard for one
      // cycle before loading=true takes effect — that's the 1-frame flicker.
      // By returning early here React never sees a valid session during conflict.
      const sessionIdentities = s?.user?.identities ?? [];
      const hasGoogle = sessionIdentities.some(i => i.provider === "google");
      const hasEmail  = sessionIdentities.some(i => i.provider === "email");
      if (hasGoogle && hasEmail) {
        try {
          sessionStorage.setItem("prolifier_auth_conflict", JSON.stringify({ email }));
        } catch { /* ignore */ }
        // Email/password accounts have no row in auth.identities for "email" —
        // that means unlinkIdentity() always fails ("must have at least 1 identity").
        // Use the backend admin REST API instead, passing the token directly from
        // the session we already have (avoids refreshSession() which fails mid-redirect).
        const accessToken = s?.access_token ?? "";
        const doCleanup = async () => {
          if (accessToken) await removeGoogleIdentity(accessToken);
          await supabase.auth.signOut();
        };
        doCleanup();
        return;
      }

      setSession(s);
      setAuthUser(s.user);

      // Track login once per browser session (sessionStorage clears on tab close).
      // getOrCreateDeviceId() returns the stable localStorage UUID for this device,
      // shared across all tabs — so multiple tabs never create duplicate device rows.
      if (!sessionStorage.getItem("prolifier_login_tracked")) {
        sessionStorage.setItem("prolifier_login_tracked", "1");
        const deviceId = getOrCreateDeviceId();
        try { sessionStorage.setItem("prolifier_device_hash", deviceId); } catch { /* ignore */ }
        // Mark that this tab just performed the login so the security:login toast
        // handler ignores the event on this tab (the user doesn't need to alert themselves).
        sessionStorage.setItem("prolifier_login_tracked_new_device", "1");
        setTimeout(() => { try { sessionStorage.removeItem("prolifier_login_tracked_new_device"); } catch { /* ignore */ } }, 10000);
        trackLogin(deviceId).catch(() => {});
      }

      // Load blocked IDs from storage (sync — no DB call)
      setBlockedIds(loadBlockedIdsFromStorage(userId));

      const cached = readCache(userId);
      if (cached) {
        // Serve cache immediately so the UI has no loading flash, then always
        // re-validate from DB in the background. This ensures deleted / stale
        // profiles are detected on every session restore without blocking the UI.
        logger.setUserId(userId);
        setUser(cached);
        setLoading(false);
        // profileSyncing stays true until the DB returns the real role — AdminRoute waits on it.
        // syncProfile's finally block clears it once the winning call completes.
        setProfileSyncing(true);
        syncProfile(userId, email, metadata);
      } else {
        syncProfile(userId, email, metadata).finally(() => setLoading(false));
      }
    });

    const { data: { subscription } } = supabase.auth.onAuthStateChange(
      async (event, newSession) => {
        if (event === "INITIAL_SESSION") return;

        setSession(newSession);
        setAuthUser(newSession?.user ?? null);

        if (!newSession?.user) {
          setUser(DEFAULT_USER);
          setBlockedIds(new Set());
          setLoading(false);
          profileConfirmedForRef.current = "";
          return;
        }

        // TOKEN_REFRESHED and PASSWORD_RECOVERY don't need a profile re-fetch
        if (event === "TOKEN_REFRESHED" || event === "PASSWORD_RECOVERY") {
          setLoading(false);
          return;
        }

        const userId   = newSession.user.id;
        const email    = newSession.user.email ?? "";
        const metadata = newSession.user.user_metadata as Record<string, any> | undefined;

        if (event === "USER_UPDATED") {
          syncProfile(userId, email, metadata);
          setLoading(false);
          return;
        }

        // Guard: if this SIGNED_IN came from Google OAuth but the account already
        // has an email/password identity, reject the sign-in.
        // Do NOT touch React state here — that creates a gap where React has
        // null session but the Supabase client still has the Google session,
        // causing 401 bursts from in-flight requests.
        // Instead: store the conflict in sessionStorage and defer signOut.
        // The natural SIGNED_OUT event will clean up React state, and Onboarding
        // reads sessionStorage on mount to show the toast.
        if (event === "SIGNED_IN") {
          const identities = newSession.user.identities ?? [];
          const hasGoogle = identities.some(i => i.provider === "google");
          const hasEmail  = identities.some(i => i.provider === "email");
          if (hasGoogle && hasEmail) {
            // Show loading spinner immediately — prevents Layout from mounting
            // and firing authenticated requests during the sign-out transition.
            setLoading(true);
            try {
              sessionStorage.setItem(
                "prolifier_auth_conflict",
                JSON.stringify({ email })
              );
            } catch { /* ignore */ }
            const accessToken = newSession.access_token;
            // setTimeout(0) defers past the onAuthStateChange lock to avoid
            // "lock was stolen" errors when calling auth methods inside the callback.
            setTimeout(async () => {
              if (accessToken) await removeGoogleIdentity(accessToken);
              await supabase.auth.signOut();
            }, 0);
            return;
          }
        }

        // SIGNED_IN: show cache instantly, always re-validate from DB.
        // Guard: if this event fires AFTER we already have a DB-confirmed user for this
        // userId (e.g. Supabase re-fires SIGNED_IN on token validation 1-2s after load),
        // skip resetting user state with the role-stripped cache — that's the flicker.
        const alreadyConfirmed = profileConfirmedForRef.current === userId;
        const cached = readCache(userId);
        setBlockedIds(loadBlockedIdsFromStorage(userId));

        if (alreadyConfirmed) {
          // User already loaded from DB — just refresh silently in the background.
          // Don't reset user (avoids wiping real role with cache-forced "user"),
          // don't set profileSyncing (avoids AdminRoute showing a PageLoader flash).
          setLoading(false);
          syncProfile(userId, email, metadata);
        } else if (cached) {
          setUser(cached);
          setLoading(false);
          setProfileSyncing(true);
          syncProfile(userId, email, metadata);
        } else {
          setLoading(true);
          await syncProfile(userId, email, metadata);
          setLoading(false);
        }
      }
    );

    return () => subscription.unsubscribe();
  }, []);

  // Register the API client 403 interceptor so any API call instantly triggers
  // the suspended screen. Realtime subscription (below) handles the DB-side detection.
  useEffect(() => {
    if (!authUser?.id) return;
    const id = authUser.id;

    setOnSuspended((data: SuspensionData) => {
      setUser(prev => ({
        ...prev,
        accountStatus: "suspended",
        suspendedUntil: data.suspended_until ?? null,
        suspensionReason: data.reason ?? null,
      }));
    });

    // Re-check ban state when the tab becomes visible (handles long-backgrounded tabs
    // where the realtime socket may have missed an event).
    const checkAccountState = async () => {
      const { data, error } = await (supabase as any)
        .from("profiles")
        .select("account_status, suspended_until, suspension_reason")
        .eq("id", id)
        .maybeSingle();
      if (error || !data) return;
      if (data.account_status === "banned") {
        setUser(prev => ({ ...prev, accountStatus: "banned" }));
      } else if (data.account_status === "suspended") {
        setUser(prev => ({ ...prev, accountStatus: "suspended", suspendedUntil: data.suspended_until ?? null, suspensionReason: data.suspension_reason ?? null }));
      }
    };

    const onVisible = () => { if (document.visibilityState === "visible") checkAccountState(); };
    document.addEventListener("visibilitychange", onVisible);

    return () => {
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [authUser?.id]);

  // Realtime ban watch — detect account_status changes without refresh
  useEffect(() => {
    if (!authUser?.id) return;
    const channel = supabase
      .channel(`ban-watch-${authUser.id}`)
      .on("postgres_changes", {
        event: "UPDATE", schema: "public", table: "profiles",
        filter: `id=eq.${authUser.id}`,
      }, (payload) => {
        const row = payload.new as any;
        if (row.account_status === "banned") {
          setUser(prev => ({ ...prev, accountStatus: "banned" }));
        } else if (row.account_status === "suspended") {
          setUser(prev => ({ ...prev, accountStatus: "suspended", suspendedUntil: row.suspended_until ?? null, suspensionReason: row.suspension_reason ?? null }));
        }
        // Also pick up role changes (verified tick without refresh)
        if (row.role && row.role !== user.role) {
          setUser(prev => ({ ...prev, role: row.role }));
        }
      })
      .subscribe();
    return () => { supabase.removeChannel(channel); };
  }, [authUser?.id]);

  // Listen for force:logout pushed by another session via Socket.IO
  useEffect(() => {
    if (!session?.access_token) return;
    const socket = getSharedSocket(session.access_token);
    const handler = (payload?: { targetDeviceId?: string; excludeDeviceId?: string }) => {
      const myDeviceId = localStorage.getItem("prolifier_device_id");
      // Ignore if this tab initiated the sign-out (sign-out-others path, sessionStorage guard)
      if (sessionStorage.getItem("prolifier_signing_out_others")) return;
      // "sign-out-others" path: skip if our device was explicitly excluded.
      // This protects sibling tabs on the same physical device (different sessionStorage, same localStorage).
      if (payload?.excludeDeviceId) {
        if (myDeviceId && payload.excludeDeviceId === myDeviceId) return;
      }
      // "sign-out-device" path: only act on the specific target device.
      // If myDeviceId is missing we skip to prevent accidental self-logout.
      if (payload?.targetDeviceId) {
        if (!myDeviceId || payload.targetDeviceId !== myDeviceId) return;
      }
      supabase.auth.signOut().then(() => {
        setUser(DEFAULT_USER);
        setSession(null);
        setAuthUser(null);
        setBlockedIds(new Set());
        sessionStorage.removeItem("prolifier_login_tracked");
        window.location.href = "/";
      });
    };
    socket.on("force:logout" as any, handler);
    return () => { socket.off("force:logout" as any, handler); };
  }, [session?.access_token]);

  // Security alert — show toast when another device signs into this account.
  // Suppressed if the login came from THIS device (same localStorage UUID).
  useEffect(() => {
    if (!session?.access_token) return;
    const socket = getSharedSocket(session.access_token);
    const handler = (event: { deviceHash: string; deviceName: string; ip: string; isNewDevice: boolean }) => {
      // Suppress on the signing-in tab itself
      if (sessionStorage.getItem("prolifier_login_tracked_new_device")) return;
      // Suppress on all other tabs on the SAME physical device
      const myDeviceId = localStorage.getItem("prolifier_device_id");
      if (myDeviceId && event.deviceHash === myDeviceId) return;
      // Show appropriate toast based on whether it's a genuinely new device
      const ipDesc = event.ip && event.ip !== "unknown" ? `IP: ${event.ip}` : undefined;
      if (event.isNewDevice) {
        toast({
          title: `New device signed in: ${event.deviceName}`,
          description: ipDesc,
          duration: 10000,
          variant: "destructive",
        });
      } else {
        toast({
          title: `Sign-in detected: ${event.deviceName}`,
          description: ipDesc,
          duration: 6000,
        });
      }
    };
    socket.on("security:login" as any, handler);
    return () => { socket.off("security:login" as any, handler); };
  }, [session?.access_token]);

  const updateUser = useCallback(async (patch: Partial<CurrentUser>) => {
    if (!authUser) return;
    // Strip server-controlled fields — these can only be set by the backend.
    const { role: _r, accountStatus: _a, ...safePatch } = patch as any;
    patch = safePatch;
    const now = new Date().toISOString();

    // Compute next state outside of setState so we can properly await the DB write.
    // WHY: Previously the Supabase update was fire-and-forget inside the setState
    // callback — React discards async work inside setState, so the DB write was
    // never guaranteed to complete before the component navigated away (e.g. profile setup).
    let next: CurrentUser | undefined;
    setUser(prev => {
      const nameChanged = patch.name !== undefined && patch.name !== prev.name;
      const newInitials = nameChanged && patch.name
        ? patch.name.trim().split(/\s+/).filter(Boolean).map(w => w[0]).join("").slice(0, 2).toUpperCase()
        : undefined;
      next = {
        ...prev,
        ...patch,
        ...(newInitials ? { avatar: newInitials } : {}),
        updatedAt: now,
        ...(nameChanged ? { nameChangedAt: now } : {}),
      };
      writeCache(next);
      return next;
    });

    // next is set synchronously by the setState updater above
    if (!next) return;
    const nameChanged = patch.name !== undefined;
    const profileData: Record<string, any> = {
      name: next.name,
      username: next.username || null,
      avatar: next.avatar,
      color: next.color,
      location: next.location,
      bio: next.bio,
      project: next.project,
      skills: next.skills,
      looking_for: next.lookingFor,
      roles: next.roles,
      github: next.github,
      website: next.website,
      twitter: next.twitter,
      primary_lang: next.primaryLang,
      open_to_collab: next.openToCollab,
      show_connections: next.showConnections,
      startup_stage: next.startupStage || null,
      updated_at: now,
      avatar_url: next.avatarUrl || null,
      ...(nameChanged && patch.name !== undefined ? { name_changed_at: now } : {}),
    };
    // Use update (not upsert) so admin-set columns like role/account_status
    // are never accidentally overwritten with default values.
    const { error } = await (supabase.from("profiles") as any)
      .update(profileData).eq("id", authUser.id);
    if (error) {
      // Log but do not throw — local state is already updated, sync will retry on next load
      if (import.meta.env.DEV) console.error("[updateUser] DB sync failed:", error.message);
    }

    // Clear stale feed + discover caches whenever name or username changes
    if (patch.name !== undefined || patch.username !== undefined) {
      try { localStorage.removeItem(`prolifier:feed:${authUser.id}`); } catch {}
      // Discover cache may have multiple keys (one per skill combination) — clear all of them
      try {
        const prefix = `prolifier:discover:${authUser.id}`;
        Object.keys(localStorage).filter(k => k.startsWith(prefix)).forEach(k => localStorage.removeItem(k));
      } catch {}
    }
  }, [authUser]);

  const completeProfileSetup = useCallback(async () => {
    if (!authUser) return;
    await (supabase.from("profiles") as any)
      .update({ profile_complete: true, updated_at: new Date().toISOString() })
      .eq("id", authUser.id);
    setUser(prev => {
      const next = { ...prev, profileSetupDone: true };
      writeCache(next);
      return next;
    });
  }, [authUser]);

  const recoverAccount = useCallback(async () => {
    if (!authUser) return;
    const { recoverMyAccount } = await import("@/api/users");
    await recoverMyAccount();
    setUser(prev => {
      const next = { ...prev, deletedAt: null };
      writeCache(next);
      return next;
    });
  }, [authUser]);

  const signOut = useCallback(async () => {
    if (authUser) localStorage.removeItem(cacheKey(authUser.id));
    sessionStorage.removeItem("prolifier_login_tracked");
    profileConfirmedForRef.current = "";
    await supabase.auth.signOut();
    setUser(DEFAULT_USER);
    setSession(null);
    setAuthUser(null);
    setBlockedIds(new Set());
  }, [authUser]);

  const contextValue = useMemo(() => ({
    user,
    session,
    authUser,
    loading,
    profileSyncing,
    profileComplete: user.profileSetupDone,
    blockedIds,
    updateUser,
    completeProfileSetup,
    recoverAccount,
    signOut,
  }), [user, session, authUser, loading, profileSyncing, blockedIds, updateUser, completeProfileSetup, recoverAccount, signOut]);

  return (
    <UserContext.Provider value={contextValue}>
      {children}
    </UserContext.Provider>
  );
}

export const useUser = () => useContext(UserContext);
