import { useState, useEffect, useCallback, useRef } from "react";
import { useNavigate } from "react-router-dom";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  Sun, Moon, Shield, Lock, UserX, ChevronRight, ArrowLeft,
  Eye, EyeOff, X, Mail, Monitor, LogOut, HelpCircle, FileText, Smartphone,
  MapPin, RefreshCw, ImageIcon, Wifi, Signal, MessageSquare, HardDrive,
  Plus, Pencil, Trash2, Check,
} from "lucide-react";
import { getAutoDownloadPrefs, setAutoDownloadPrefs, PREFS_EVENT, type AutoDownloadPrefs } from "@/lib/mediaPrefs";
import { getIntroPrefs, setIntroPrefs, type IntroPrefs } from "@/lib/introPrefs";
import { dbClear, dbClearByType, dbGetStorageStats, type StorageStats } from "@/lib/mediaDb";
import { downloadManager } from "@/lib/downloadManager";
import Layout from "@/components/Layout";
import { toast } from "@/hooks/use-toast";
import { useTheme } from "@/context/ThemeContext";
import { useUser } from "@/context/UserContext";
import { supabase } from "@/lib/supabase";
import { getSharedSocket } from "@/lib/socket";
import { getDevices, getLoginHistory, signOutOthers } from "@/api/loginHistory";
import type { DeviceEntry, LoginEntry } from "@/api/loginHistory";
import { deleteMyAccount, unblockUser } from "@/api/users";
import { isAbortError } from "@/api/client";

function fmtBytes(bytes: number): string {
  if (bytes === 0) return "0 B";
  if (bytes < 1_024) return `${bytes} B`;
  if (bytes < 1_048_576) return `${(bytes / 1_024).toFixed(1)} KB`;
  if (bytes < 1_073_741_824) return `${(bytes / 1_048_576).toFixed(1)} MB`;
  return `${(bytes / 1_073_741_824).toFixed(2)} GB`;
}
import { TERMS_AND_PRIVACY } from "@/pages/Profile";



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
  const { user, signOut } = useUser();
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
  const [introPrefs, setIntroPrefsState] = useState<IntroPrefs>(getIntroPrefs);
  const [editingVariationIdx, setEditingVariationIdx] = useState<number | null>(null);
  const [editingVariationText, setEditingVariationText] = useState("");
  const [addingVariation, setAddingVariation] = useState(false);
  const [newVariationText, setNewVariationText] = useState("");
  const editVariationRef = useRef<HTMLInputElement>(null);

  const saveIntroPrefs = (next: IntroPrefs) => {
    setIntroPrefsState(next);
    setIntroPrefs(next);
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
  const [loginHistory, setLoginHistory] = useState<LoginEntry[]>([]);
  const [devices, setDevices] = useState<DeviceEntry[]>([]);
  const [activityLoading, setActivityLoading] = useState(false);
  const [loggingOutOthers, setLoggingOutOthers] = useState(false);
  const [currentDeviceHash, setCurrentDeviceHash] = useState<string | null>(null);

  const loadActivity = useCallback(async () => {
    setActivityLoading(true);
    try {
      const [hist, devs] = await Promise.all([getLoginHistory(), getDevices()]);
      setLoginHistory(hist);
      setDevices(devs);
      // Most recent login = current session's device hash
      if (hist.length > 0) setCurrentDeviceHash(hist[0].device_hash);
    } catch { /* ignore */ } finally { setActivityLoading(false); }
  }, []);

  useEffect(() => {
    if (!showLoginActivity) return;
    loadActivity();
  }, [showLoginActivity, loadActivity]);

  // Realtime: new login pushed via Socket.IO
  useEffect(() => {
    if (!showLoginActivity || !user.id) return;
    let cleanup = () => {};
    supabase.auth.getSession().then(({ data: { session } }) => {
      if (!session) return;
      const socket = getSharedSocket(session.access_token);
      const handler = (event: LoginEntry) => {
        setLoginHistory(prev => [event as any, ...prev].slice(0, 50));
      };
      socket.on("login:new" as any, handler);
      cleanup = () => socket.off("login:new" as any, handler);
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
      await signOutOthers(socketId);
      toast({ title: "Signed out from all other devices" });
      setShowLoginActivity(false);
    } catch {
      toast({ title: "Failed to sign out other devices", variant: "destructive" });
    } finally {
      sessionStorage.removeItem("prolifier_signing_out_others");
      setLoggingOutOthers(false);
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

  // Terms sub-view
  const [showTerms, setShowTerms] = useState(false);

  // ── Default Intro Message sub-view ───────────────────────────────────────
  if (showIntroPrefs) {
    return (
      <Layout>
        <div className="max-w-2xl mx-auto px-4 py-6">
          <button onClick={() => { setShowIntroPrefs(false); setAddingVariation(false); setEditingVariationIdx(null); }}
            className="flex items-center gap-1.5 text-sm text-muted-foreground hover:text-foreground transition-colors mb-5">
            <ArrowLeft className="h-4 w-4" /> Back to Settings
          </button>
          <h1 className="text-xl font-bold text-foreground mb-1">Default Intro Message</h1>
          <p className="text-sm text-muted-foreground mb-5">Pre-fills your message input when you open a new empty conversation.</p>

          {/* Primary message */}
          <div className="rounded-xl border border-border bg-card overflow-hidden mb-4">
            <div className="px-4 py-3 border-b border-border">
              <p className="text-sm font-semibold text-foreground">Primary Message</p>
              <p className="text-xs text-muted-foreground mt-0.5">Used when no variations are set</p>
            </div>
            <div className="p-4">
              <textarea
                value={introPrefs.primary}
                onChange={e => saveIntroPrefs({ ...introPrefs, primary: e.target.value })}
                placeholder="e.g. Hey! I came across your profile and I'd love to connect…"
                rows={3}
                className="w-full px-3 py-2.5 rounded-xl bg-secondary border border-border text-sm text-foreground placeholder:text-muted-foreground outline-none focus:border-primary resize-none transition-colors"
              />
            </div>
          </div>

          {/* Variations */}
          <div className="rounded-xl border border-border bg-card overflow-hidden">
            <div className="px-4 py-3 border-b border-border flex items-center justify-between">
              <div>
                <p className="text-sm font-semibold text-foreground">Variations</p>
                <p className="text-xs text-muted-foreground mt-0.5">One is picked at random each time</p>
              </div>
              <button
                onClick={() => { setAddingVariation(true); setNewVariationText(""); setTimeout(() => editVariationRef.current?.focus(), 50); }}
                className="flex items-center gap-1 text-xs font-medium text-primary border border-primary/30 bg-primary/5 hover:bg-primary/10 px-3 py-1.5 rounded-lg transition-colors">
                <Plus className="h-3.5 w-3.5" /> Add
              </button>
            </div>

            {/* Add new variation inline */}
            {addingVariation && (
              <div className="px-4 py-3 border-b border-border flex items-center gap-2">
                <input
                  ref={editVariationRef}
                  value={newVariationText}
                  onChange={e => setNewVariationText(e.target.value)}
                  onKeyDown={e => {
                    if (e.key === "Enter" && newVariationText.trim()) {
                      saveIntroPrefs({ ...introPrefs, variations: [...introPrefs.variations, newVariationText.trim()] });
                      setNewVariationText(""); setAddingVariation(false);
                    }
                    if (e.key === "Escape") { setAddingVariation(false); setNewVariationText(""); }
                  }}
                  placeholder="Type a variation…"
                  className="flex-1 h-9 px-3 rounded-lg border border-primary bg-card text-sm text-foreground placeholder:text-muted-foreground outline-none"
                />
                <button onClick={() => {
                  if (newVariationText.trim()) {
                    saveIntroPrefs({ ...introPrefs, variations: [...introPrefs.variations, newVariationText.trim()] });
                  }
                  setNewVariationText(""); setAddingVariation(false);
                }} className="h-8 w-8 rounded-lg bg-primary text-primary-foreground flex items-center justify-center shrink-0">
                  <Check className="h-4 w-4" />
                </button>
                <button onClick={() => { setAddingVariation(false); setNewVariationText(""); }}
                  className="h-8 w-8 rounded-lg border border-border text-muted-foreground flex items-center justify-center shrink-0 hover:bg-muted">
                  <X className="h-4 w-4" />
                </button>
              </div>
            )}

            {introPrefs.variations.length === 0 && !addingVariation ? (
              <div className="px-4 py-8 text-center text-muted-foreground text-sm">
                No variations yet. Click <strong>Add</strong> to create one.
              </div>
            ) : (
              <div className="divide-y divide-border">
                {introPrefs.variations.map((v, i) => (
                  <div key={i} className="px-4 py-3 flex items-center gap-3">
                    {editingVariationIdx === i ? (
                      <>
                        <input
                          ref={editVariationRef}
                          value={editingVariationText}
                          onChange={e => setEditingVariationText(e.target.value)}
                          onKeyDown={e => {
                            if (e.key === "Enter") {
                              const next = [...introPrefs.variations];
                              next[i] = editingVariationText.trim() || v;
                              saveIntroPrefs({ ...introPrefs, variations: next });
                              setEditingVariationIdx(null);
                            }
                            if (e.key === "Escape") setEditingVariationIdx(null);
                          }}
                          className="flex-1 h-9 px-3 rounded-lg border border-primary bg-card text-sm text-foreground outline-none"
                          autoFocus
                        />
                        <button onClick={() => {
                          const next = [...introPrefs.variations];
                          next[i] = editingVariationText.trim() || v;
                          saveIntroPrefs({ ...introPrefs, variations: next });
                          setEditingVariationIdx(null);
                        }} className="h-8 w-8 rounded-lg bg-primary text-primary-foreground flex items-center justify-center shrink-0">
                          <Check className="h-4 w-4" />
                        </button>
                        <button onClick={() => setEditingVariationIdx(null)}
                          className="h-8 w-8 rounded-lg border border-border text-muted-foreground flex items-center justify-center shrink-0 hover:bg-muted">
                          <X className="h-4 w-4" />
                        </button>
                      </>
                    ) : (
                      <>
                        <p className="flex-1 text-sm text-foreground">{v}</p>
                        <button onClick={() => { setEditingVariationIdx(i); setEditingVariationText(v); setTimeout(() => editVariationRef.current?.focus(), 50); }}
                          className="h-7 w-7 rounded-lg border border-border text-muted-foreground flex items-center justify-center hover:bg-muted transition-colors">
                          <Pencil className="h-3.5 w-3.5" />
                        </button>
                        <button onClick={() => {
                          const next = introPrefs.variations.filter((_, j) => j !== i);
                          saveIntroPrefs({ ...introPrefs, variations: next });
                        }} className="h-7 w-7 rounded-lg border border-destructive/30 text-destructive flex items-center justify-center hover:bg-destructive/5 transition-colors">
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      </>
                    )}
                  </div>
                ))}
              </div>
            )}
          </div>

          <p className="text-xs text-muted-foreground mt-3 px-1">Changes save automatically.</p>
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
                  { label: "Images", value: storageStats?.images ?? 0 },
                  { label: "Videos", value: storageStats?.videos ?? 0 },
                  { label: "Other", value: Math.max(0, (storageStats?.total ?? 0) - (storageStats?.images ?? 0) - (storageStats?.videos ?? 0)) },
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

  // ── Terms sub-view ────────────────────────────────────────────────────────
  if (showTerms) {
    return (
      <Layout>
        <div className="max-w-2xl mx-auto px-4 py-6">
          <button onClick={() => setShowTerms(false)}
            className="flex items-center gap-1.5 text-sm text-muted-foreground hover:text-foreground transition-colors mb-5">
            <ArrowLeft className="h-4 w-4" /> Back to Settings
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
              className="gap-1.5 h-9 w-full justify-start text-sm font-normal text-destructive border-destructive/30 hover:bg-destructive/5 hover:border-destructive/60">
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
            <button onClick={() => setShowTerms(true)}
              className="w-full flex items-center justify-between px-5 py-4 hover:bg-muted transition-colors group">
              <div className="flex items-center gap-3">
                <div className="h-8 w-8 rounded-full bg-muted flex items-center justify-center shrink-0">
                  <FileText className="h-4 w-4 text-muted-foreground" />
                </div>
                <div className="text-left">
                  <p className="text-sm font-medium text-foreground">Terms & Privacy Policy</p>
                  <p className="text-xs text-muted-foreground mt-0.5">Read our terms and privacy policy</p>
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

            {/* Body */}
            <div className="overflow-y-auto flex-1 px-4 py-3 space-y-2">
              {activityLoading ? (
                <div className="flex items-center justify-center py-10">
                  <div className="h-6 w-6 rounded-full border-2 border-primary border-t-transparent animate-spin" />
                </div>
              ) : loginHistory.length === 0 ? (
                <div className="text-center py-10 text-muted-foreground">
                  <Monitor className="h-8 w-8 mx-auto mb-2 opacity-30" />
                  <p className="text-sm">No login history yet.</p>
                  <p className="text-xs mt-1">Sign in activity will appear here.</p>
                </div>
              ) : (
                loginHistory.map((entry, idx) => {
                  const isCurrent = idx === 0 || entry.device_hash === currentDeviceHash;
                  const isMobile  = entry.device_type === "mobile" || entry.device_type === "tablet";
                  const location  = [entry.city, entry.country].filter(Boolean).join(", ");
                  const when      = fmtLoginTime(entry.created_at);
                  return (
                    <div key={entry.id}
                      className={`flex items-start gap-3 px-3 py-3 rounded-xl border transition-colors ${
                        isCurrent
                          ? "border-primary/30 bg-primary/5"
                          : entry.is_new_device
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
                          <p className="text-sm font-medium text-foreground">
                            {entry.browser} on {entry.os}
                          </p>
                          {isCurrent && (
                            <span className="text-[10px] font-semibold text-primary bg-primary/10 px-2 py-0.5 rounded-full">
                              This device
                            </span>
                          )}
                          {entry.is_new_device && !isCurrent && (
                            <span className="text-[10px] font-semibold text-amber-600 bg-amber-500/10 px-2 py-0.5 rounded-full">
                              New device
                            </span>
                          )}
                        </div>
                        <div className="flex items-center gap-3 mt-0.5 flex-wrap">
                          {location && (
                            <span className="text-xs text-muted-foreground flex items-center gap-0.5">
                              <MapPin className="h-3 w-3" />{location}
                            </span>
                          )}
                          <span className="text-xs text-muted-foreground">{when}</span>
                        </div>
                        <p className="text-[11px] text-muted-foreground/60 mt-0.5 font-mono">
                          {entry.ip_address !== "unknown" ? entry.ip_address : ""}
                        </p>
                      </div>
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
