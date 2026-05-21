import { useState, useEffect, useCallback, useRef } from "react";
import { useNavigate } from "react-router-dom";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  Sun, Moon, Shield, Lock, UserX, ChevronRight, ArrowLeft,
  Eye, EyeOff, X, Mail, Monitor, LogOut, HelpCircle, FileText, Smartphone,
  RefreshCw, ImageIcon, Wifi, Signal, MessageSquare, HardDrive, Trash2, Users, Bell,
} from "lucide-react";
import { getAutoDownloadPrefs, setAutoDownloadPrefs, PREFS_EVENT, type AutoDownloadPrefs } from "@/lib/mediaPrefs";
import { DEFAULT_INTRO_MESSAGES, getSelectedIntroIdx, setSelectedIntroIdx } from "@/lib/introPrefs";
import { dbClear, dbClearByType, dbGetStorageStats, type StorageStats } from "@/lib/mediaDb";
import { downloadManager } from "@/lib/downloadManager";
import Layout from "@/components/Layout";
import { toast } from "@/hooks/use-toast";
import { useTheme } from "@/context/ThemeContext";
import { useUser } from "@/context/UserContext";
import { supabase } from "@/lib/supabase";
import { getSharedSocket } from "@/lib/socket";
import { getDevices, signOutDevice, signOutOthers } from "@/api/loginHistory";
import type { DeviceEntry } from "@/api/loginHistory";
import { getOrCreateDeviceId } from "@/lib/deviceId";
import { deleteMyAccount, unblockUser } from "@/api/users";
import { isAbortError } from "@/api/client";
import { usePushNotifications } from "@/hooks/usePushNotifications";

function fmtBytes(bytes: number): string {
  if (bytes === 0) return "0 B";
  if (bytes < 1_024) return `${bytes} B`;
  if (bytes < 1_048_576) return `${(bytes / 1_024).toFixed(1)} KB`;
  if (bytes < 1_073_741_824) return `${(bytes / 1_048_576).toFixed(1)} MB`;
  return `${(bytes / 1_073_741_824).toFixed(2)} GB`;
}



const DELETE_REASONS = [
  "I'm not getting value from Prolifier",
  "I found a better platform",
  "Privacy concerns",
  "Too many notifications",
  "Prefer not to say",
];

type BlockedUser = { id: string; name: string; avatar: string; color: string; avatarUrl?: string };

function fmtLoginTime(iso: string): string {
  const d = new Date(iso);
  const now = Date.now();
  const diff = now - d.getTime();
  const mins = Math.floor(diff / 60_000);
  if (mins < 1) return "Just now";
  if (mins < 60) return `${mins}m ago`;
  const hrs = Math.floor(mins / 60);
  if (hrs < 24) return `${hrs}h ago`;
  const days = Math.floor(hrs / 24);
  if (days < 7) return `${days}d ago`;
  return d.toLocaleDateString(undefined, { month: "short", day: "numeric", year: "numeric" });
}

export default function Settings() {
  const { theme, toggleTheme } = useTheme();
  const { user, updateUser, signOut } = useUser();
  const { permission, subscribed, loading: pushLoading, isSupported: pushSupported, enable: enablePush, disable: disablePush } = usePushNotifications();
  const navigate = useNavigate();

  // Auto-download prefs
  const [dlPrefs, setDlPrefsState] = useState<AutoDownloadPrefs>(getAutoDownloadPrefs);
  useEffect(() => {
    const handler = (e: Event) => setDlPrefsState((e as CustomEvent<AutoDownloadPrefs>).detail);
    window.addEventListener(PREFS_EVENT, handler);
    return () => window.removeEventListener(PREFS_EVENT, handler);
  }, []);
  const toggleDl = (key: keyof AutoDownloadPrefs) => {
    setAutoDownloadPrefs({ ...dlPrefs, [key]: !dlPrefs[key] });
  };

  // ── Default Intro Message ──────────────────────────────────────────────────
  const [showIntroPrefs, setShowIntroPrefs] = useState(false);
  const [selectedIntroIdx, setSelectedIntroIdxState] = useState<number | null>(getSelectedIntroIdx);

  const selectIntro = (idx: number | null) => {
    setSelectedIntroIdxState(idx);
    setSelectedIntroIdx(idx);
  };

  // ── Data & Storage ────────────────────────────────────────────────────────
  const [showDataStorage, setShowDataStorage] = useState(false);
  const [storageStats, setStorageStats] = useState<StorageStats | null>(null);
  const [statsLoading, setStatsLoading] = useState(false);
  const [clearingAll, setClearingAll] = useState(false);
  const [clearingImages, setClearingImages] = useState(false);
  const [clearingVideos, setClearingVideos] = useState(false);
  const [clearConfirm, setClearConfirm] = useState<"all" | "images" | "videos" | null>(null);

  const loadStorageStats = useCallback(async () => {
    setStatsLoading(true);
    const stats = await dbGetStorageStats();
    setStorageStats(stats);
    setStatsLoading(false);
  }, []);

  useEffect(() => {
    if (showDataStorage) loadStorageStats();
  }, [showDataStorage, loadStorageStats]);

  const handleClearAll = async () => {
    setClearingAll(true);
    setClearConfirm(null);
    await dbClear();
    downloadManager.clearAll();
    await loadStorageStats();
    setClearingAll(false);
    toast({ title: "Cache cleared", description: "All cached media has been removed." });
  };

  const handleClearImages = async () => {
    setClearingImages(true);
    setClearConfirm(null);
    const cleared = await dbClearByType("image/");
    downloadManager.clearFileIds(cleared);
    await loadStorageStats();
    setClearingImages(false);
    toast({ title: "Images cleared", description: `Removed ${cleared.length} cached image${cleared.length !== 1 ? "s" : ""}.` });
  };

  const handleClearVideos = async () => {
    setClearingVideos(true);
    setClearConfirm(null);
    const cleared = await dbClearByType("video/");
    downloadManager.clearFileIds(cleared);
    await loadStorageStats();
    setClearingVideos(false);
    toast({ title: "Videos cleared", description: `Removed ${cleared.length} cached video${cleared.length !== 1 ? "s" : ""}.` });
  };

  // Blocked users
  const [blockedList, setBlockedList] = useState<BlockedUser[]>([]);
  const [showBlocked, setShowBlocked] = useState(false);
  const [blockedLoading, setBlockedLoading] = useState(false);

  const loadBlocked = async () => {
    if (!user.id) return;
    setBlockedLoading(true);
    try {
      // Step 1: get blocked IDs
      const { data: blockRows, error: blockErr } = await (supabase as any)
        .from("blocks")
        .select("blocked_id")
        .eq("blocker_id", user.id);
      if (blockErr) throw blockErr;
      const ids: string[] = (blockRows || []).map((r: any) => r.blocked_id);
      if (ids.length === 0) { setBlockedList([]); return; }
      // Step 2: fetch profiles
      const { data: profiles, error: profErr } = await (supabase as any)
        .from("profiles")
        .select("id, name, avatar, color, avatar_url")
        .in("id", ids);
      if (profErr) throw profErr;
      setBlockedList((profiles || []).map((p: any) => ({
        id: p.id,
        name: p.name || "Unknown",
        avatar: p.avatar || "?",
        color: p.color || "bg-primary",
        avatarUrl: p.avatar_url || undefined,
      })));
    } catch {
      toast({ title: "Failed to load blocked users", variant: "destructive" });
    } finally {
      setBlockedLoading(false);
    }
  };

  useEffect(() => {
    if (showBlocked) loadBlocked();
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [showBlocked]);

  const handleUnblock = async (userId: string) => {
    setBlockedList(prev => prev.filter(u => u.id !== userId));
    await unblockUser(userId);
    toast({ title: "User unblocked" });
  };

  // Password
  const [showChangePw, setShowChangePw] = useState(false);
  const [currentPw, setCurrentPw] = useState("");
  const [newPw, setNewPw] = useState("");
  const [confirmPw, setConfirmPw] = useState("");
  const [showCurrentPw, setShowCurrentPw] = useState(false);
  const [showNewPw, setShowNewPw] = useState(false);
  const [pwLoading, setPwLoading] = useState(false);

  const handleChangePw = async () => {
    if (!currentPw) { toast({ title: "Enter your current password", variant: "destructive" }); return; }
    if (newPw.length < 6) { toast({ title: "New password must be at least 6 characters", variant: "destructive" }); return; }
    if (newPw !== confirmPw) { toast({ title: "Passwords don't match", variant: "destructive" }); return; }
    setPwLoading(true);
    try {
      const { error: signInError } = await supabase.auth.signInWithPassword({ email: user.email, password: currentPw });
      if (signInError) { toast({ title: "Current password is incorrect", variant: "destructive" }); setPwLoading(false); return; }
      const { error } = await supabase.auth.updateUser({ password: newPw });
      if (error) { toast({ title: "Failed to update password", description: error.message, variant: "destructive" }); setPwLoading(false); return; }
      setShowChangePw(false);
      setCurrentPw(""); setNewPw(""); setConfirmPw("");
      toast({ title: "Password updated successfully!" });
    } catch {
      toast({ title: "Something went wrong", variant: "destructive" });
    }
    setPwLoading(false);
  };

  // Login activity
  const [showLoginActivity, setShowLoginActivity] = useState(false);
  const [devices, setDevices] = useState<DeviceEntry[]>([]);
  const [activityLoading, setActivityLoading] = useState(false);
  const [loggingOutOthers, setLoggingOutOthers] = useState(false);
  const [loggingOutDevice, setLoggingOutDevice] = useState<string | null>(null);
  const [currentDeviceHash, setCurrentDeviceHash] = useState<string | null>(null);

  const loadActivity = useCallback(async () => {
    setActivityLoading(true);
    try {
      const devs = await getDevices();
      setDevices(devs);
      // The device ID is the stable localStorage UUID written by getOrCreateDeviceId().
      // Reading it here ensures we compare the same value used during tracking.
      setCurrentDeviceHash(getOrCreateDeviceId());
    } catch { /* ignore */ } finally { setActivityLoading(false); }
  }, []);

  useEffect(() => {
    if (!showLoginActivity) return;
    loadActivity();
  }, [showLoginActivity, loadActivity]);

  // Allow external navigation (e.g. from Notifications page) to open the login activity panel
  useEffect(() => {
    const handler = () => setShowLoginActivity(true);
    window.addEventListener("prolifier:open-login-activity", handler);
    return () => window.removeEventListener("prolifier:open-login-activity", handler);
  }, []);

  // Realtime: update device list on login or sign-out events
  useEffect(() => {
    if (!showLoginActivity || !user.id) return;
    let cleanup = () => {};
    supabase.auth.getSession().then(({ data: { session } }) => {
      if (!session) return;
      const socket = getSharedSocket(session.access_token);

      // New login: refresh list so last_seen and new device rows appear
      const onLogin = () => {
        getDevices().then(devs => setDevices(devs)).catch(() => {});
      };

      // Device signed out: mark it as signed_out in local state immediately (no refetch)
      const onSignedOut = (payload: { deviceHash: string }) => {
        setDevices(prev => prev.map(d =>
          d.device_hash === payload.deviceHash
            ? { ...d, signed_out: true, last_logout_at: new Date().toISOString() }
            : d
        ));
      };

      socket.on("login:new" as any, onLogin);
      socket.on("device:signed_out" as any, onSignedOut);
      cleanup = () => {
        socket.off("login:new" as any, onLogin);
        socket.off("device:signed_out" as any, onSignedOut);
      };
    });
    return () => cleanup();
  }, [showLoginActivity, user.id]);

  const handleSignOutOthers = async () => {
    setLoggingOutOthers(true);
    // Guard so the force:logout Socket.IO event is ignored on this device
    sessionStorage.setItem("prolifier_signing_out_others", "1");
    try {
      const { data: { session: s } } = await supabase.auth.getSession();
      const socketId = s ? (getSharedSocket(s.access_token).id ?? "") : "";
      const myDeviceId = getOrCreateDeviceId();
      await signOutOthers(socketId, myDeviceId);
      toast({ title: "Signed out from all other devices" });
      setShowLoginActivity(false);
    } catch {
      toast({ title: "Failed to sign out other devices", variant: "destructive" });
    } finally {
      setLoggingOutOthers(false);
      // Delay guard removal — the socket event arrives via WebSocket AFTER the HTTP
      // response resolves, so removing immediately in finally() creates a race where
      // the guard is gone before force:logout is processed on this socket.
      setTimeout(() => sessionStorage.removeItem("prolifier_signing_out_others"), 3000);
    }
  };

  const handleSignOutDevice = async (targetDeviceHash: string) => {
    setLoggingOutDevice(targetDeviceHash);
    try {
      const { data: { session: s } } = await supabase.auth.getSession();
      const socketId = s ? (getSharedSocket(s.access_token).id ?? "") : "";
      await signOutDevice(targetDeviceHash, socketId);
      // Remove that device from the local list immediately so the UI feels instant
      setDevices(prev => prev.filter(d => d.device_hash !== targetDeviceHash));
      toast({ title: "Device signed out" });
    } catch {
      toast({ title: "Failed to sign out device", variant: "destructive" });
    } finally {
      setLoggingOutDevice(null);
    }
  };

  // Delete account
  const [showDeleteModal, setShowDeleteModal] = useState(false);
  const [deleteReason, setDeleteReason] = useState("");
  const [deleteConfirm, setDeleteConfirm] = useState("");
  const [deleteLoading, setDeleteLoading] = useState(false);

  const handleDeleteAccount = async () => {
    if (deleteConfirm !== "delete" || !deleteReason) return;
    setDeleteLoading(true);
    try {
      await deleteMyAccount();
      toast({ title: "Account permanently deleted", description: "Your account and all associated data have been removed." });
      await signOut();
      navigate("/");
    } catch (err: any) {
      if (!isAbortError(err)) toast({ title: "Failed to delete account", description: err.message, variant: "destructive" });
      setDeleteLoading(false);
    }
  };


  // ── Default Intro Message sub-view ───────────────────────────────────────
  if (showIntroPrefs) {
    return (
      <Layout>
        <div className="max-w-2xl mx-auto px-4 py-6">
          <button onClick={() => setShowIntroPrefs(false)}
            className="flex items-center gap-1.5 text-sm text-muted-foreground hover:text-foreground transition-colors mb-5">
            <ArrowLeft className="h-4 w-4" /> Back to Settings
          </button>
          <h1 className="text-xl font-bold text-foreground mb-1">Default Intro Message</h1>
          <p className="text-sm text-muted-foreground mb-5">
            Pre-fills your message when you open a new match conversation.
            {selectedIntroIdx === null ? " Currently picking randomly." : ""}
          </p>

          <div className="rounded-xl border border-border bg-card overflow-hidden">
            <div className="px-4 py-3 border-b border-border flex items-center justify-between">
              <div>
                <p className="text-sm font-semibold text-foreground">Choose a message</p>
                <p className="text-xs text-muted-foreground mt-0.5">
                  {selectedIntroIdx === null ? "Random — one is picked each time" : `Message ${selectedIntroIdx + 1} selected`}
                </p>
              </div>
              {selectedIntroIdx !== null && (
                <button onClick={() => selectIntro(null)}
                  className="text-xs text-muted-foreground border border-border hover:bg-muted px-3 py-1.5 rounded-lg transition-colors">
                  Use random
                </button>
              )}
            </div>
            <div className="divide-y divide-border">
              {DEFAULT_INTRO_MESSAGES.map((msg, i) => {
                const selected = selectedIntroIdx === i;
                return (
                  <button key={i} onClick={() => selectIntro(i)}
                    className={`w-full flex items-start gap-3 px-4 py-4 text-left transition-colors ${selected ? "bg-primary/5" : "hover:bg-muted"}`}>
                    <span className={`mt-0.5 shrink-0 h-5 w-5 rounded-full border-2 flex items-center justify-center transition-colors ${
                      selected ? "border-primary bg-primary" : "border-muted-foreground/40"
                    }`}>
                      {selected && <span className="h-2 w-2 rounded-full bg-white" />}
                    </span>
                    <p className={`text-sm leading-relaxed ${selected ? "text-foreground font-medium" : "text-muted-foreground"}`}>
                      {msg}
                    </p>
                  </button>
                );
              })}
            </div>
          </div>

          <p className="text-xs text-muted-foreground mt-3 px-1">Selection saves automatically.</p>
        </div>
      </Layout>
    );
  }

  // ── Data & Storage sub-view ───────────────────────────────────────────────
  if (showDataStorage) {
    const anyClearing = clearingAll || clearingImages || clearingVideos;
    return (
      <Layout>
        <div className="max-w-2xl mx-auto px-4 py-6">
          <button onClick={() => { setShowDataStorage(false); setClearConfirm(null); }}
            className="flex items-center gap-1.5 text-sm text-muted-foreground hover:text-foreground transition-colors mb-5">
            <ArrowLeft className="h-4 w-4" /> Back to Settings
          </button>
          <h1 className="text-xl font-bold text-foreground mb-1">Data & Storage</h1>
          <p className="text-sm text-muted-foreground mb-5">Manage downloaded media cached on this device.</p>

          {/* Storage stats */}
          <div className="rounded-xl border border-border bg-card overflow-hidden mb-4">
            <div className="px-4 py-3 border-b border-border flex items-center justify-between">
              <p className="text-sm font-semibold text-foreground">Storage Usage</p>
              <button onClick={loadStorageStats} disabled={statsLoading}
                className="h-7 w-7 rounded-full flex items-center justify-center text-muted-foreground hover:bg-muted transition-colors">
                <RefreshCw className={`h-3.5 w-3.5 ${statsLoading ? "animate-spin" : ""}`} />
              </button>
            </div>
            {statsLoading && !storageStats ? (
              <div className="flex items-center justify-center py-8">
                <div className="h-5 w-5 border-2 border-primary border-t-transparent rounded-full animate-spin" />
              </div>
            ) : (
              <div className="divide-y divide-border">
                {[
                  { label: "Total cached", value: storageStats?.total ?? 0, sub: `${storageStats?.count ?? 0} files` },
                  { label: "Images", value: storageStats?.images ?? 0, sub: storageStats ? `${storageStats.imageCount} file${storageStats.imageCount !== 1 ? "s" : ""}` : undefined },
                  { label: "Videos", value: storageStats?.videos ?? 0, sub: storageStats ? `${storageStats.videoCount} file${storageStats.videoCount !== 1 ? "s" : ""}` : undefined },
                ].map(({ label, value, sub }) => (
                  <div key={label} className="flex items-center justify-between px-4 py-3.5">
                    <div>
                      <p className="text-sm font-medium text-foreground">{label}</p>
                      {sub && <p className="text-xs text-muted-foreground mt-0.5">{sub}</p>}
                    </div>
                    <p className="text-sm font-semibold text-foreground tabular-nums">{fmtBytes(value)}</p>
                  </div>
                ))}
              </div>
            )}
          </div>

          {/* Clear buttons */}
          <div className="rounded-xl border border-border bg-card overflow-hidden mb-4">
            <div className="px-4 py-3 border-b border-border">
              <p className="text-sm font-semibold text-foreground">Clear Cache</p>
              <p className="text-xs text-muted-foreground mt-0.5">Removes downloaded files — messages are not deleted</p>
            </div>
            <div className="divide-y divide-border">
              <div className="flex items-center justify-between px-4 py-3.5">
                <div>
                  <p className="text-sm font-medium text-foreground">Clear all media</p>
                  <p className="text-xs text-muted-foreground mt-0.5">{fmtBytes(storageStats?.total ?? 0)} · {storageStats?.count ?? 0} files</p>
                </div>
                <button onClick={() => setClearConfirm("all")} disabled={anyClearing || (storageStats?.total ?? 0) === 0}
                  className="text-xs font-medium text-destructive border border-destructive/30 bg-destructive/5 hover:bg-destructive/10 px-3 py-1.5 rounded-lg transition-colors disabled:opacity-40">
                  {clearingAll ? <span className="flex items-center gap-1.5"><span className="h-3 w-3 border border-current border-t-transparent rounded-full animate-spin inline-block" />Clearing…</span> : "Clear all"}
                </button>
              </div>
              <div className="flex items-center justify-between px-4 py-3.5">
                <div>
                  <p className="text-sm font-medium text-foreground">Images only</p>
                  <p className="text-xs text-muted-foreground mt-0.5">{fmtBytes(storageStats?.images ?? 0)}</p>
                </div>
                <button onClick={() => setClearConfirm("images")} disabled={anyClearing || (storageStats?.images ?? 0) === 0}
                  className="text-xs font-medium text-muted-foreground border border-border hover:bg-muted px-3 py-1.5 rounded-lg transition-colors disabled:opacity-40">
                  {clearingImages ? <span className="flex items-center gap-1.5"><span className="h-3 w-3 border border-current border-t-transparent rounded-full animate-spin inline-block" />Clearing…</span> : "Clear"}
                </button>
              </div>
              <div className="flex items-center justify-between px-4 py-3.5">
                <div>
                  <p className="text-sm font-medium text-foreground">Videos only</p>
                  <p className="text-xs text-muted-foreground mt-0.5">{fmtBytes(storageStats?.videos ?? 0)}</p>
                </div>
                <button onClick={() => setClearConfirm("videos")} disabled={anyClearing || (storageStats?.videos ?? 0) === 0}
                  className="text-xs font-medium text-muted-foreground border border-border hover:bg-muted px-3 py-1.5 rounded-lg transition-colors disabled:opacity-40">
                  {clearingVideos ? <span className="flex items-center gap-1.5"><span className="h-3 w-3 border border-current border-t-transparent rounded-full animate-spin inline-block" />Clearing…</span> : "Clear"}
                </button>
              </div>
            </div>
          </div>
        </div>

        {/* Confirmation modal */}
        {clearConfirm && (
          <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-sm"
            onClick={() => setClearConfirm(null)}>
            <div className="bg-card border border-border rounded-2xl shadow-2xl w-full max-w-sm mx-4 p-6 space-y-4"
              onClick={e => e.stopPropagation()}>
              <div>
                <h2 className="text-base font-bold text-foreground">Clear cached media?</h2>
                <p className="text-sm text-muted-foreground mt-1">
                  This will remove {clearConfirm === "all" ? "all downloaded media" : clearConfirm === "images" ? "all cached images" : "all cached videos"} from your device.
                  Messages will not be deleted.
                </p>
              </div>
              <div className="flex gap-3">
                <Button variant="outline" className="flex-1 h-10" onClick={() => setClearConfirm(null)}>Cancel</Button>
                <Button variant="destructive" className="flex-1 h-10"
                  onClick={() => {
                    if (clearConfirm === "all") handleClearAll();
                    else if (clearConfirm === "images") handleClearImages();
                    else handleClearVideos();
                  }}>
                  Clear
                </Button>
              </div>
            </div>
          </div>
        )}
      </Layout>
    );
  }

  // ── Blocked Users sub-view ────────────────────────────────────────────────
  if (showBlocked) {
    return (
      <Layout>
        <div className="max-w-2xl mx-auto px-4 py-6">
          <button onClick={() => setShowBlocked(false)}
            className="flex items-center gap-1.5 text-sm text-muted-foreground hover:text-foreground transition-colors mb-5">
            <ArrowLeft className="h-4 w-4" /> Back to Settings
          </button>
          <h1 className="text-xl font-bold text-foreground mb-1">Blocked Users</h1>
          <p className="text-sm text-muted-foreground mb-4">Blocked users cannot see your profile or contact you.</p>
          {blockedLoading ? (
            <div className="flex items-center justify-center py-12">
              <div className="h-6 w-6 rounded-full border-2 border-primary border-t-transparent animate-spin" />
            </div>
          ) : blockedList.length === 0 ? (
            <div className="text-center py-12 text-muted-foreground">
              <UserX className="h-10 w-10 mx-auto mb-3 opacity-30" />
              <p className="text-sm">No blocked users.</p>
            </div>
          ) : (
            <div className="rounded-xl border border-border bg-card divide-y divide-border overflow-hidden">
              {blockedList.map(u => (
                <div key={u.id} className="flex items-center gap-3 px-4 py-3.5">
                  <div className={`h-9 w-9 rounded-xl ${u.avatarUrl ? "" : u.color} flex items-center justify-center text-white font-bold text-sm shrink-0 overflow-hidden`}>
                    {u.avatarUrl
                      ? <img src={u.avatarUrl} alt={u.avatar} className="w-full h-full object-cover" />
                      : u.avatar}
                  </div>
                  <p className="flex-1 text-sm font-medium text-foreground">{u.name}</p>
                  <button onClick={() => handleUnblock(u.id)}
                    className="text-xs text-primary font-semibold border border-primary/30 bg-primary/5 hover:bg-primary/10 px-3 py-1.5 rounded-lg transition-colors">
                    Unblock
                  </button>
                </div>
              ))}
            </div>
          )}
        </div>
      </Layout>
    );
  }


  // ── Delete Account sub-view ───────────────────────────────────────────────
  if (showDeleteModal) {
    return (
      <Layout>
        <div className="max-w-lg mx-auto px-4 py-10">
          <button onClick={() => { setShowDeleteModal(false); setDeleteReason(""); setDeleteConfirm(""); }}
            className="flex items-center gap-1.5 text-sm text-muted-foreground hover:text-foreground transition-colors mb-6">
            <ArrowLeft className="h-4 w-4" /> Back to Settings
          </button>
          <div className="rounded-xl border border-destructive/30 bg-card p-6 space-y-5">
            <div>
              <h2 className="text-lg font-bold text-foreground">Delete your account</h2>
              <p className="text-sm text-muted-foreground mt-1">
                This is permanent and cannot be undone. Your profile, posts, and account data will be immediately and permanently deleted. Your messages will remain in conversations but show as "Deleted Account".
              </p>
            </div>
            <div>
              <p className="text-sm font-medium text-foreground mb-2.5">Why are you leaving?</p>
              <div className="space-y-2">
                {DELETE_REASONS.map(r => (
                  <button key={r} onClick={() => setDeleteReason(r)}
                    className={`w-full text-left px-4 py-2.5 rounded-lg border text-sm transition-colors ${
                      deleteReason === r
                        ? "border-destructive bg-destructive/5 text-foreground"
                        : "border-border text-muted-foreground hover:border-destructive/40 hover:text-foreground"
                    }`}>
                    <span className={`inline-block h-3.5 w-3.5 rounded-full border mr-2.5 align-middle transition-colors ${
                      deleteReason === r ? "bg-destructive border-destructive" : "border-muted-foreground"
                    }`} />
                    {r}
                  </button>
                ))}
              </div>
            </div>
            {deleteReason && (
              <div>
                <label className="text-sm font-medium text-foreground block mb-1.5">
                  Type <span className="font-mono bg-muted px-1 rounded text-xs">delete</span> to confirm
                </label>
                <Input value={deleteConfirm} onChange={e => setDeleteConfirm(e.target.value)} placeholder="delete" className="h-10 font-mono" />
              </div>
            )}
            <div className="flex gap-3 pt-1">
              <Button variant="outline" className="flex-1"
                onClick={() => { setShowDeleteModal(false); setDeleteReason(""); setDeleteConfirm(""); }}>
                Cancel
              </Button>
              <Button variant="destructive" className="flex-1"
                disabled={deleteConfirm !== "delete" || !deleteReason || deleteLoading}
                onClick={handleDeleteAccount}>
                {deleteLoading ? "Deleting…" : "Delete account"}
              </Button>
            </div>
          </div>
        </div>
      </Layout>
    );
  }

  // ── Main Settings view ────────────────────────────────────────────────────
  return (
    <Layout>
      <div className="max-w-2xl mx-auto px-4 py-6 space-y-4">
        <h1 className="font-display text-2xl font-bold text-foreground">Settings</h1>

        {/* Preferences */}
        <div className="rounded-xl border border-border bg-card overflow-hidden">
          <div className="px-5 py-4 border-b border-border flex items-center gap-2">
            <Sun className="h-4 w-4 text-primary" />
            <h2 className="text-sm font-semibold text-foreground">Preferences</h2>
          </div>
          <div className="divide-y divide-border">
            <div className="flex items-center justify-between px-5 py-4">
              <div>
                <p className="text-sm font-medium text-foreground">Appearance</p>
                <p className="text-xs text-muted-foreground mt-0.5">{theme === "dark" ? "Dark mode is on" : "Light mode is on"}</p>
              </div>
              <button
                onClick={() => { toggleTheme(); toast({ title: theme === "dark" ? "Switched to light mode" : "Switched to dark mode" }); }}
                className="flex items-center gap-2 h-9 px-3 rounded-lg border border-border bg-secondary text-sm font-medium text-foreground hover:bg-muted transition-colors">
                {theme === "dark" ? <><Sun className="h-4 w-4" /> Light</> : <><Moon className="h-4 w-4" /> Dark</>}
              </button>
            </div>
          </div>
        </div>

        {/* Notifications */}
        <div className="rounded-xl border border-border bg-card overflow-hidden">
          <div className="px-5 py-4 border-b border-border flex items-center gap-2">
            <Bell className="h-4 w-4 text-primary" />
            <h2 className="text-sm font-semibold text-foreground">Notifications</h2>
          </div>
          <div className="divide-y divide-border">
            <div className="flex items-center justify-between px-5 py-4">
              <div className="flex items-center gap-3">
                <div className="h-8 w-8 rounded-full bg-muted flex items-center justify-center shrink-0">
                  <Bell className="h-4 w-4 text-muted-foreground" />
                </div>
                <div>
                  <p className="text-sm font-medium text-foreground">Push Notifications</p>
                  <p className="text-xs text-muted-foreground mt-0.5">
                    {!pushSupported
                      ? "Not supported in this browser"
                      : permission === "denied"
                      ? "Blocked — allow in browser settings"
                      : subscribed
                      ? "You'll get notified even when the app is closed"
                      : "Get notified about follows, replies, and messages"}
                  </p>
                </div>
              </div>
              {pushSupported && permission !== "denied" && (
                <button
                  disabled={pushLoading}
                  onClick={async () => {
                    if (subscribed) {
                      await disablePush();
                      toast({ title: "Push notifications disabled" });
                    } else {
                      const ok = await enablePush();
                      if (ok) toast({ title: "Push notifications enabled" });
                      else if (Notification.permission === "denied") toast({ title: "Notifications blocked", description: "Allow notifications in your browser settings.", variant: "destructive" });
                    }
                  }}
                  className={`relative h-7 w-12 rounded-full transition-colors shrink-0 ${subscribed ? "bg-primary" : "bg-muted-foreground/30"} ${pushLoading ? "opacity-50 cursor-not-allowed" : ""}`}>
                  <span className={`absolute top-0.5 left-0.5 h-6 w-6 rounded-full bg-white shadow transition-transform ${subscribed ? "translate-x-5" : "translate-x-0"}`} />
                </button>
              )}
            </div>
          </div>
        </div>

        {/* Messages */}
        <div className="rounded-xl border border-border bg-card overflow-hidden">
          <div className="px-5 py-4 border-b border-border flex items-center gap-2">
            <MessageSquare className="h-4 w-4 text-primary" />
            <h2 className="text-sm font-semibold text-foreground">Messages</h2>
          </div>
          <div className="divide-y divide-border">
            <button onClick={() => setShowIntroPrefs(true)}
              className="w-full flex items-center justify-between px-5 py-4 hover:bg-muted transition-colors group">
              <div className="flex items-center gap-3">
                <div className="h-8 w-8 rounded-full bg-muted flex items-center justify-center shrink-0">
                  <MessageSquare className="h-4 w-4 text-muted-foreground" />
                </div>
                <div className="text-left">
                  <p className="text-sm font-medium text-foreground">Default Intro Message</p>
                  <p className="text-xs text-muted-foreground mt-0.5">Pre-fill your intro when starting a new conversation</p>
                </div>
              </div>
              <ChevronRight className="h-4 w-4 text-muted-foreground group-hover:text-foreground transition-colors" />
            </button>
          </div>
        </div>

        {/* Media */}
        <div className="rounded-xl border border-border bg-card overflow-hidden">
          <div className="px-5 py-4 border-b border-border flex items-center gap-2">
            <ImageIcon className="h-4 w-4 text-primary" />
            <h2 className="text-sm font-semibold text-foreground">Media</h2>
          </div>
          <div className="divide-y divide-border">
            {/* Wi-Fi */}
            <div className="flex items-center justify-between px-5 py-4">
              <div className="flex items-center gap-3">
                <div className="h-8 w-8 rounded-full bg-muted flex items-center justify-center shrink-0">
                  <Wifi className="h-4 w-4 text-muted-foreground" />
                </div>
                <div>
                  <p className="text-sm font-medium text-foreground">Auto-download on Wi-Fi</p>
                  <p className="text-xs text-muted-foreground mt-0.5">Load images & videos when scrolled into view</p>
                </div>
              </div>
              <button
                onClick={() => toggleDl("wifi")}
                className={`relative inline-flex h-6 w-11 items-center rounded-full transition-colors focus:outline-none ${dlPrefs.wifi ? "bg-primary" : "bg-muted"}`}
              >
                <span className={`inline-block h-4 w-4 transform rounded-full bg-white shadow transition-transform ${dlPrefs.wifi ? "translate-x-6" : "translate-x-1"}`} />
              </button>
            </div>
            {/* Mobile data */}
            <div className="flex items-center justify-between px-5 py-4">
              <div className="flex items-center gap-3">
                <div className="h-8 w-8 rounded-full bg-muted flex items-center justify-center shrink-0">
                  <Signal className="h-4 w-4 text-muted-foreground" />
                </div>
                <div>
                  <p className="text-sm font-medium text-foreground">Auto-download on Mobile Data</p>
                  <p className="text-xs text-muted-foreground mt-0.5">May use significant data</p>
                </div>
              </div>
              <button
                onClick={() => toggleDl("mobile")}
                className={`relative inline-flex h-6 w-11 items-center rounded-full transition-colors focus:outline-none ${dlPrefs.mobile ? "bg-primary" : "bg-muted"}`}
              >
                <span className={`inline-block h-4 w-4 transform rounded-full bg-white shadow transition-transform ${dlPrefs.mobile ? "translate-x-6" : "translate-x-1"}`} />
              </button>
            </div>
            {/* Data & Storage */}
            <button onClick={() => setShowDataStorage(true)}
              className="w-full flex items-center justify-between px-5 py-4 hover:bg-muted transition-colors group">
              <div className="flex items-center gap-3">
                <div className="h-8 w-8 rounded-full bg-muted flex items-center justify-center shrink-0">
                  <HardDrive className="h-4 w-4 text-muted-foreground" />
                </div>
                <div className="text-left">
                  <p className="text-sm font-medium text-foreground">Data & Storage</p>
                  <p className="text-xs text-muted-foreground mt-0.5">Manage downloaded media cached on this device</p>
                </div>
              </div>
              <ChevronRight className="h-4 w-4 text-muted-foreground group-hover:text-foreground transition-colors" />
            </button>
          </div>
        </div>

        {/* Privacy & Safety */}
        <div className="rounded-xl border border-border bg-card overflow-hidden">
          <div className="px-5 py-4 border-b border-border flex items-center gap-2">
            <Shield className="h-4 w-4 text-primary" />
            <h2 className="text-sm font-semibold text-foreground">Privacy & Safety</h2>
          </div>
          <div className="divide-y divide-border">
            <button onClick={() => setShowBlocked(true)}
              className="w-full flex items-center justify-between px-5 py-4 hover:bg-muted transition-colors group">
              <div className="flex items-center gap-3">
                <div className="h-8 w-8 rounded-full bg-muted flex items-center justify-center shrink-0">
                  <UserX className="h-4 w-4 text-muted-foreground" />
                </div>
                <div className="text-left">
                  <p className="text-sm font-medium text-foreground">Blocked Users</p>
                  <p className="text-xs text-muted-foreground mt-0.5">Manage users you've blocked</p>
                </div>
              </div>
              <ChevronRight className="h-4 w-4 text-muted-foreground group-hover:text-foreground transition-colors" />
            </button>

            <div className="flex items-center justify-between px-5 py-4">
              <div className="flex items-center gap-3">
                <div className="h-8 w-8 rounded-full bg-muted flex items-center justify-center shrink-0">
                  <Users className="h-4 w-4 text-muted-foreground" />
                </div>
                <div>
                  <p className="text-sm font-medium text-foreground">Allow others to see your Connections</p>
                  <p className="text-xs text-muted-foreground mt-0.5">When off, your connections list is hidden</p>
                </div>
              </div>
              <button
                onClick={() => updateUser({ showConnections: !user.showConnections })}
                className={`relative inline-flex h-6 w-11 items-center rounded-full transition-colors focus:outline-none ${user.showConnections ? "bg-primary" : "bg-muted"}`}
              >
                <span className={`inline-block h-4 w-4 transform rounded-full bg-white shadow transition-transform ${user.showConnections ? "translate-x-6" : "translate-x-1"}`} />
              </button>
            </div>

          </div>
        </div>

        {/* Account */}
        <div className="rounded-xl border border-border bg-card overflow-hidden">
          <div className="px-5 py-4 border-b border-border flex items-center gap-2">
            <Lock className="h-4 w-4 text-primary" />
            <h2 className="text-sm font-semibold text-foreground">Account</h2>
          </div>
          <div className="px-5 py-4 space-y-3">
            {user.email && (
              <div className="flex items-center gap-2.5 px-3 py-2.5 rounded-xl bg-secondary/50 border border-border">
                <div className="h-7 w-7 rounded-full bg-primary/10 flex items-center justify-center shrink-0">
                  <Mail className="h-3.5 w-3.5 text-primary" />
                </div>
                <div className="min-w-0">
                  <p className="text-xs text-muted-foreground">Email linked</p>
                  <p className="text-sm font-medium text-foreground truncate">{user.email}</p>
                </div>
              </div>
            )}

            <Button size="sm" variant="outline" className="gap-1.5 h-9 w-full justify-start text-sm font-normal"
              onClick={() => setShowLoginActivity(true)}>
              <Monitor className="h-4 w-4 text-muted-foreground" /> Login Activity
            </Button>

            <Button size="sm" variant="outline" className="gap-1.5 h-9 w-full justify-start text-sm font-normal"
              onClick={() => setShowChangePw(v => !v)}>
              <Lock className="h-4 w-4 text-muted-foreground" /> Change password
            </Button>
            {showChangePw && (
              <div className="rounded-xl border border-border bg-background p-4 space-y-3">
                <div className="relative">
                  <label className="text-xs font-medium text-muted-foreground block mb-1">Current password</label>
                  <input type={showCurrentPw ? "text" : "password"} value={currentPw} onChange={e => setCurrentPw(e.target.value)}
                    placeholder="Enter current password"
                    className="w-full h-9 rounded-lg border border-border bg-card px-3 pr-9 text-sm text-foreground placeholder:text-muted-foreground outline-none focus:ring-1 focus:ring-primary" />
                  <button type="button" onClick={() => setShowCurrentPw(v => !v)}
                    className="absolute right-3 top-7 text-muted-foreground hover:text-foreground">
                    {showCurrentPw ? <EyeOff className="h-3.5 w-3.5" /> : <Eye className="h-3.5 w-3.5" />}
                  </button>
                </div>
                <div className="relative">
                  <label className="text-xs font-medium text-muted-foreground block mb-1">New password</label>
                  <input type={showNewPw ? "text" : "password"} value={newPw} onChange={e => setNewPw(e.target.value)}
                    placeholder="Min. 6 characters"
                    className="w-full h-9 rounded-lg border border-border bg-card px-3 pr-9 text-sm text-foreground placeholder:text-muted-foreground outline-none focus:ring-1 focus:ring-primary" />
                  <button type="button" onClick={() => setShowNewPw(v => !v)}
                    className="absolute right-3 top-7 text-muted-foreground hover:text-foreground">
                    {showNewPw ? <EyeOff className="h-3.5 w-3.5" /> : <Eye className="h-3.5 w-3.5" />}
                  </button>
                </div>
                <div>
                  <label className="text-xs font-medium text-muted-foreground block mb-1">Confirm new password</label>
                  <input type="password" value={confirmPw} onChange={e => setConfirmPw(e.target.value)}
                    placeholder="Repeat new password"
                    className="w-full h-9 rounded-lg border border-border bg-card px-3 text-sm text-foreground placeholder:text-muted-foreground outline-none focus:ring-1 focus:ring-primary" />
                </div>
                <div className="flex gap-2 pt-1">
                  <Button size="sm" className="flex-1 h-8 text-xs" onClick={handleChangePw} disabled={pwLoading}>
                    {pwLoading ? "Updating…" : "Update password"}
                  </Button>
                  <Button size="sm" variant="outline" className="flex-1 h-8 text-xs"
                    onClick={() => { setShowChangePw(false); setCurrentPw(""); setNewPw(""); setConfirmPw(""); }}>
                    Cancel
                  </Button>
                </div>
                <button onClick={() => navigate("/forgot-password")}
                  className="w-full text-center text-xs text-primary hover:underline">
                  Forgot password
                </button>
              </div>
            )}

            <Button size="sm" variant="outline"
              onClick={() => setShowDeleteModal(true)}
              className="gap-1.5 h-9 w-full justify-start text-sm font-normal text-destructive border-destructive/30 hover:bg-destructive hover:text-white hover:border-destructive">
              <X className="h-4 w-4" /> Delete account
            </Button>
          </div>
        </div>

        {/* Help & Support */}
        <div className="rounded-xl border border-border bg-card overflow-hidden">
          <div className="px-5 py-4 border-b border-border flex items-center gap-2">
            <HelpCircle className="h-4 w-4 text-primary" />
            <h2 className="text-sm font-semibold text-foreground">Help & Support</h2>
          </div>
          <div className="divide-y divide-border">
            <div className="flex items-center justify-between px-5 py-4">
              <div className="flex items-center gap-3">
                <div className="h-8 w-8 rounded-full bg-muted flex items-center justify-center shrink-0">
                  <Mail className="h-4 w-4 text-muted-foreground" />
                </div>
                <div className="text-left">
                  <p className="text-sm font-medium text-foreground">Contact Us</p>
                  <p className="text-xs text-muted-foreground mt-0.5">prolifiersupport@gmail.com</p>
                </div>
              </div>
              <button
                onClick={() => { navigator.clipboard.writeText("prolifiersupport@gmail.com"); toast({ title: "Email copied!" }); }}
                className="flex items-center gap-1.5 text-xs font-medium text-primary border border-primary/30 bg-primary/5 hover:bg-primary/10 px-3 py-1.5 rounded-lg transition-colors">
                Copy
              </button>
            </div>
            <button onClick={() => navigate("/terms")}
              className="w-full flex items-center justify-between px-5 py-4 hover:bg-muted transition-colors group">
              <div className="flex items-center gap-3">
                <div className="h-8 w-8 rounded-full bg-muted flex items-center justify-center shrink-0">
                  <FileText className="h-4 w-4 text-muted-foreground" />
                </div>
                <div className="text-left">
                  <p className="text-sm font-medium text-foreground">Terms & Conditions</p>
                  <p className="text-xs text-muted-foreground mt-0.5">Read our terms of service</p>
                </div>
              </div>
              <ChevronRight className="h-4 w-4 text-muted-foreground group-hover:text-foreground transition-colors" />
            </button>
            <button onClick={() => navigate("/privacy")}
              className="w-full flex items-center justify-between px-5 py-4 hover:bg-muted transition-colors group">
              <div className="flex items-center gap-3">
                <div className="h-8 w-8 rounded-full bg-muted flex items-center justify-center shrink-0">
                  <FileText className="h-4 w-4 text-muted-foreground" />
                </div>
                <div className="text-left">
                  <p className="text-sm font-medium text-foreground">Privacy Policy</p>
                  <p className="text-xs text-muted-foreground mt-0.5">How we handle your data</p>
                </div>
              </div>
              <ChevronRight className="h-4 w-4 text-muted-foreground group-hover:text-foreground transition-colors" />
            </button>
          </div>
        </div>

        {/* Log Out */}
        <Button variant="outline" className="w-full gap-2 h-11 text-sm font-medium"
          onClick={async () => { await signOut(); navigate("/"); }}>
          <LogOut className="h-4 w-4" /> Log Out
        </Button>
      </div>

      {/* Login Activity Modal */}
      {showLoginActivity && (
        <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/60 backdrop-blur-sm animate-in fade-in duration-200"
          onClick={() => setShowLoginActivity(false)}>
          <div className="relative bg-card border border-border rounded-t-2xl sm:rounded-2xl shadow-2xl w-full sm:max-w-md mx-0 sm:mx-4 max-h-[85vh] flex flex-col animate-in slide-in-from-bottom-4 sm:zoom-in-95 duration-300"
            onClick={e => e.stopPropagation()}>

            {/* Header */}
            <div className="flex items-center justify-between px-5 py-4 border-b border-border shrink-0">
              <div>
                <h2 className="text-base font-bold text-foreground">Login Activity</h2>
                <p className="text-xs text-muted-foreground mt-0.5">Recent sign-ins to your account</p>
              </div>
              <div className="flex items-center gap-1">
                <button onClick={loadActivity}
                  className="h-7 w-7 rounded-full flex items-center justify-center text-muted-foreground hover:bg-secondary transition-colors">
                  <RefreshCw className={`h-3.5 w-3.5 ${activityLoading ? "animate-spin" : ""}`} />
                </button>
                <button onClick={() => setShowLoginActivity(false)}
                  className="h-7 w-7 rounded-full flex items-center justify-center text-muted-foreground hover:bg-secondary transition-colors">
                  <X className="h-4 w-4" />
                </button>
              </div>
            </div>

            {/* Body — one row per device */}
            <div className="overflow-y-auto flex-1 px-4 py-3 space-y-2">
              {activityLoading ? (
                <div className="flex items-center justify-center py-10">
                  <div className="h-6 w-6 rounded-full border-2 border-primary border-t-transparent animate-spin" />
                </div>
              ) : devices.length === 0 ? (
                <div className="text-center py-10 text-muted-foreground">
                  <Monitor className="h-8 w-8 mx-auto mb-2 opacity-30" />
                  <p className="text-sm">No devices yet.</p>
                  <p className="text-xs mt-1">Sign-in activity will appear here.</p>
                </div>
              ) : (
                devices.map((device) => {
                  const isCurrent    = !!currentDeviceHash && device.device_hash === currentDeviceHash;
                  const isMobile     = device.device_type === "mobile" || device.device_type === "tablet";
                  const isNew        = !isCurrent && (Date.now() - new Date(device.first_seen).getTime() < 24 * 60 * 60 * 1000);
                  const when         = fmtLoginTime(device.last_seen);
                  const isLoggingOut = loggingOutDevice === device.device_hash;
                  const osLabel      = device.os || "Unknown";
                  const browserLabel = device.browser || "";
                  const ip           = device.last_ip_address && device.last_ip_address !== "unknown" ? device.last_ip_address : "";
                  return (
                    <div key={device.id}
                      className={`flex items-center gap-3 px-3 py-3 rounded-xl border transition-colors ${
                        isCurrent
                          ? "border-primary/30 bg-primary/5"
                          : isNew
                            ? "border-amber-500/30 bg-amber-500/5"
                            : "border-border bg-card"
                      }`}>
                      <div className={`h-9 w-9 rounded-full flex items-center justify-center shrink-0 ${
                        isCurrent ? "bg-primary/10" : "bg-muted"
                      }`}>
                        {isMobile
                          ? <Smartphone className={`h-4 w-4 ${isCurrent ? "text-primary" : "text-muted-foreground"}`} />
                          : <Monitor    className={`h-4 w-4 ${isCurrent ? "text-primary" : "text-muted-foreground"}`} />
                        }
                      </div>
                      <div className="flex-1 min-w-0">
                        <div className="flex items-center gap-2 flex-wrap">
                          <p className="text-sm font-medium text-foreground truncate">{osLabel}</p>
                          {isCurrent && (
                            <span className="text-[10px] font-semibold text-primary bg-primary/10 px-2 py-0.5 rounded-full shrink-0">
                              This device
                            </span>
                          )}
                          {isNew && (
                            <span className="text-[10px] font-semibold text-amber-600 bg-amber-500/10 px-2 py-0.5 rounded-full shrink-0">
                              New device
                            </span>
                          )}
                        </div>
                        <p className="text-xs text-muted-foreground mt-0.5">
                          {browserLabel && <>{browserLabel} · </>}Last active {when}{ip ? <> · <span className="font-mono">{ip}</span></> : null}
                        </p>
                      </div>
                      {!isCurrent && (
                        <button
                          onClick={() => handleSignOutDevice(device.device_hash)}
                          disabled={isLoggingOut}
                          className="shrink-0 text-xs text-destructive hover:text-destructive/80 disabled:opacity-50 transition-colors px-2 py-1 rounded-lg hover:bg-destructive/10"
                        >
                          {isLoggingOut ? "…" : "Sign out"}
                        </button>
                      )}
                    </div>
                  );
                })
              )}
            </div>

            {/* Footer */}
            <div className="px-4 py-3 border-t border-border shrink-0">
              <p className="text-xs text-muted-foreground text-center mb-3">
                Don't recognise a sign-in? Sign out all other devices immediately.
              </p>
              <Button variant="outline" className="w-full h-10 text-sm gap-2"
                disabled={loggingOutOthers} onClick={handleSignOutOthers}>
                <LogOut className="h-4 w-4" />
                {loggingOutOthers ? "Signing out…" : "Sign out other devices"}
              </Button>
            </div>
          </div>
        </div>
      )}
    </Layout>
  );
}
