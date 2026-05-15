import { useState, useEffect, useCallback, useRef } from "react";
import { useNavigate } from "react-router-dom";
import { AdminLayout } from "./AdminLayout";
import { Card, CardContent, CardHeader } from "@/components/ui/card";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import { Badge } from "@/components/ui/badge";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Sheet, SheetContent, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { ScrollArea } from "@/components/ui/scroll-area";
import { Separator } from "@/components/ui/separator";
import { Skeleton } from "@/components/ui/skeleton";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import {
  Search, MoreHorizontal, Ban, ShieldOff, ShieldCheck, Clock, AlertTriangle,
  ChevronLeft, ChevronRight, BadgeCheck, VolumeX, Volume2, LogOut, KeyRound,
  ExternalLink, Flag, Shield, Wifi, WifiOff, User as UserIcon,
} from "lucide-react";
import { useToast } from "@/hooks/use-toast";
import { useUser } from "@/context/UserContext";
import { apiGet, apiPatch, apiPost } from "@/api/client";
import { cn } from "@/lib/utils";

// ── Types ────────────────────────────────────────────────────────────────────

interface User {
  id: string; name: string; avatar: string; color: string;
  role: string; account_status: string; suspended_until: string | null;
  verified: boolean; messaging_muted: boolean; last_active: string | null;
  created_at: string; postsCount: number; reportsCount: number;
}

interface UserDetail extends User {
  connectionsCount: number;
  recentReports: { id: string; reason: string; status: string; created_at: string }[];
  adminActions: { id: string; action: string; reason: string | null; created_at: string; admin: { name: string } | null }[];
  loginHistory: { id: string; ip_address: string | null; country: string | null; city: string | null; browser: string | null; os: string | null; device_type: string | null; created_at: string }[];
}

type SuspendDuration = "1h" | "24h" | "3d" | "7d" | "30d" | "custom";

// ── Helpers ───────────────────────────────────────────────────────────────────

const durationLabels: Record<SuspendDuration, string> = {
  "1h": "1 Hour", "24h": "24 Hours", "3d": "3 Days", "7d": "7 Days", "30d": "30 Days", custom: "Custom",
};
const durationDaysMap: Record<string, number> = {
  "1h": 1 / 24, "24h": 1, "3d": 3, "7d": 7, "30d": 30,
};

function timeAgo(iso: string): string {
  const diff = Date.now() - new Date(iso).getTime();
  const mins = Math.floor(diff / 60000);
  if (mins < 1) return "just now";
  if (mins < 60) return `${mins}m ago`;
  const hrs = Math.floor(mins / 60);
  if (hrs < 24) return `${hrs}h ago`;
  const days = Math.floor(hrs / 24);
  if (days < 7) return `${days}d ago`;
  return new Date(iso).toLocaleDateString();
}

function formatLastActive(iso: string | null): { label: string; online: boolean } {
  if (!iso) return { label: "Never", online: false };
  const diff = Date.now() - new Date(iso).getTime();
  const mins = Math.floor(diff / 60000);
  if (mins < 3) return { label: "Online now", online: true };
  if (mins < 60) return { label: `${mins}m ago`, online: false };
  const hrs = Math.floor(mins / 60);
  if (hrs < 24) return { label: `${hrs}h ago`, online: false };
  const days = Math.floor(hrs / 24);
  return { label: `${days}d ago`, online: false };
}

function getRiskFlags(user: User) {
  const flags: { label: string; cls: string }[] = [];
  if (user.reportsCount >= 5) flags.push({ label: "Spam risk", cls: "text-red-500 bg-red-500/10 border-red-500/20" });
  else if (user.reportsCount >= 3) flags.push({ label: "Many reports", cls: "text-orange-500 bg-orange-500/10 border-orange-500/20" });
  const ageDays = (Date.now() - new Date(user.created_at).getTime()) / 86400000;
  if (ageDays < 7) flags.push({ label: "New account", cls: "text-blue-500 bg-blue-500/10 border-blue-500/20" });
  if (user.messaging_muted) flags.push({ label: "Msg muted", cls: "text-yellow-600 bg-yellow-500/10 border-yellow-500/20" });
  return flags;
}

function getPageNumbers(cur: number, total: number): (number | "…")[] {
  if (total <= 7) return Array.from({ length: total }, (_, i) => i + 1);
  const pages: (number | "…")[] = [1];
  if (cur > 3) pages.push("…");
  const start = Math.max(2, cur - 1);
  const end = Math.min(total - 1, cur + 1);
  for (let i = start; i <= end; i++) pages.push(i);
  if (cur < total - 2) pages.push("…");
  if (total > 1) pages.push(total);
  return pages;
}

const ACTION_LABELS: Record<string, string> = {
  active: "reactivated", suspended: "suspended", banned: "banned",
  force_logout: "force logged out", reset_password: "sent password reset to",
  verified: "verified", unverified: "removed verification from",
  mute_messaging: "muted messaging for", unmute_messaging: "unmuted messaging for",
};

const statusColors: Record<string, string> = {
  active:    "bg-emerald-100 text-emerald-700 dark:bg-emerald-900/30 dark:text-emerald-400",
  suspended: "bg-amber-100 text-amber-700 dark:bg-amber-900/30 dark:text-amber-400",
  banned:    "bg-red-100 text-red-700 dark:bg-red-900/30 dark:text-red-400",
};

const actionDotColors: Record<string, string> = {
  active: "bg-emerald-500", suspended: "bg-amber-500", banned: "bg-red-500",
  force_logout: "bg-blue-500", reset_password: "bg-violet-500",
  verified: "bg-primary", unverified: "bg-muted-foreground",
  mute_messaging: "bg-yellow-500", unmute_messaging: "bg-emerald-400",
};

// ── Sub-components ────────────────────────────────────────────────────────────

function ConfirmDialog({
  open, title, description, confirmLabel, confirmVariant, loading,
  showReason, reason, onReasonChange, onClose, onConfirm,
}: {
  open: boolean; title: string; description: string;
  confirmLabel: string; confirmVariant?: "destructive" | "default";
  loading: boolean; showReason?: boolean;
  reason?: string; onReasonChange?: (v: string) => void;
  onClose: () => void; onConfirm: () => void;
}) {
  return (
    <Dialog open={open} onOpenChange={o => !o && onClose()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
          <DialogDescription>{description}</DialogDescription>
        </DialogHeader>
        {showReason && (
          <div className="space-y-2 py-2">
            <Label>Reason <span className="text-muted-foreground text-xs">(optional)</span></Label>
            <Textarea
              value={reason ?? ""}
              onChange={e => onReasonChange?.(e.target.value)}
              placeholder="Reason for this action..."
              rows={2}
              className="resize-none text-sm"
            />
          </div>
        )}
        <DialogFooter>
          <Button variant="outline" onClick={onClose} disabled={loading}>Cancel</Button>
          <Button variant={confirmVariant ?? "default"} onClick={onConfirm} disabled={loading}>
            {loading ? "Processing…" : confirmLabel}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function UserDetailSheet({
  userId, open, onClose, onAction,
}: {
  userId: string | null; open: boolean; onClose: () => void;
  onAction: (user: User, action: string) => void;
}) {
  const [detail, setDetail] = useState<UserDetail | null>(null);
  const [loading, setLoading] = useState(false);
  const { toast } = useToast();

  useEffect(() => {
    if (!open || !userId) return;
    setDetail(null);
    setLoading(true);
    apiGet<any>(`/api/admin/users/${userId}`)
      .then(res => setDetail(res.data ?? res))
      .catch(e => toast({ title: "Failed to load user", description: e.message, variant: "destructive" }))
      .finally(() => setLoading(false));
  }, [open, userId]);

  return (
    <Sheet open={open} onOpenChange={o => !o && onClose()}>
      <SheetContent className="w-[480px] sm:max-w-[480px] p-0 flex flex-col">
        <SheetHeader className="px-5 pt-5 pb-4 border-b border-border">
          {loading || !detail ? (
            <div className="flex items-center gap-3">
              <Skeleton className="h-10 w-10 rounded-full" />
              <div className="space-y-1.5">
                <Skeleton className="h-4 w-32" />
                <Skeleton className="h-3 w-20" />
              </div>
            </div>
          ) : (
            <div className="flex items-start justify-between">
              <div className="flex items-center gap-3">
                <Avatar className="h-10 w-10">
                  <AvatarFallback className={cn("text-xs font-bold text-white", detail.color || "bg-primary")}>
                    {detail.avatar || "?"}
                  </AvatarFallback>
                </Avatar>
                <div>
                  <div className="flex items-center gap-1.5">
                    <SheetTitle className="text-base font-semibold leading-none">{detail.name}</SheetTitle>
                    {detail.verified && <BadgeCheck className="h-4 w-4 text-primary shrink-0" />}
                  </div>
                  <p className="text-xs text-muted-foreground mt-0.5 capitalize">{detail.role} · {detail.account_status}</p>
                </div>
              </div>
              <Badge variant="outline" className={cn("text-xs capitalize shrink-0", statusColors[detail.account_status])}>
                {detail.account_status}
              </Badge>
            </div>
          )}
        </SheetHeader>

        {loading ? (
          <div className="p-5 space-y-3">
            {[1,2,3,4].map(i => <Skeleton key={i} className="h-8 w-full" />)}
          </div>
        ) : detail ? (
          <Tabs defaultValue="overview" className="flex-1 flex flex-col min-h-0">
            <TabsList className="mx-5 mt-4 mb-0 w-[calc(100%-40px)] grid grid-cols-3 h-8">
              <TabsTrigger value="overview"  className="text-xs">Overview</TabsTrigger>
              <TabsTrigger value="moderation" className="text-xs">Moderation</TabsTrigger>
              <TabsTrigger value="security"  className="text-xs">Security</TabsTrigger>
            </TabsList>

            <ScrollArea className="flex-1 mt-3">
              {/* ── Overview ─────────────────────────────────────── */}
              <TabsContent value="overview" className="px-5 pb-5 mt-0 space-y-4">
                <div className="grid grid-cols-3 gap-3 pt-1">
                  {[
                    { label: "Posts", value: detail.postsCount },
                    { label: "Reports", value: detail.recentReports.length > 0 ? `${detail.recentReports.length}+` : 0 },
                    { label: "Connections", value: detail.connectionsCount },
                  ].map(s => (
                    <div key={s.label} className="bg-accent/50 rounded-lg p-3 text-center">
                      <p className="text-lg font-bold">{s.value}</p>
                      <p className="text-[10px] text-muted-foreground">{s.label}</p>
                    </div>
                  ))}
                </div>

                <div className="space-y-2.5 text-sm">
                  <DetailRow label="User ID" value={<span className="font-mono text-xs text-muted-foreground">{detail.id}</span>} />
                  <DetailRow label="Joined" value={new Date(detail.created_at).toLocaleDateString("en-US", { year: "numeric", month: "long", day: "numeric" })} />
                  <DetailRow label="Last Active" value={(() => {
                    const { label, online } = formatLastActive(detail.last_active);
                    return (
                      <span className={cn("flex items-center gap-1", online && "text-emerald-500")}>
                        {online ? <Wifi className="h-3 w-3" /> : <WifiOff className="h-3 w-3 text-muted-foreground" />}
                        {label}
                      </span>
                    );
                  })()} />
                  <DetailRow label="Verification" value={
                    detail.verified
                      ? <span className="flex items-center gap-1 text-primary"><BadgeCheck className="h-3.5 w-3.5" /> Verified</span>
                      : <span className="text-muted-foreground">Unverified</span>
                  } />
                  <DetailRow label="Messaging" value={
                    detail.messaging_muted
                      ? <span className="flex items-center gap-1 text-yellow-600"><VolumeX className="h-3.5 w-3.5" /> Muted</span>
                      : <span className="flex items-center gap-1 text-emerald-500"><Volume2 className="h-3.5 w-3.5" /> Active</span>
                  } />
                  {detail.account_status === "suspended" && detail.suspended_until && (
                    <DetailRow label="Suspended until" value={
                      <span className="text-amber-500">
                        {new Date(detail.suspended_until) < new Date() ? "Expired" : new Date(detail.suspended_until).toLocaleString()}
                      </span>
                    } />
                  )}
                </div>

                <Separator />

                <div className="flex flex-wrap gap-2">
                  <Button size="sm" variant="outline" className="text-xs gap-1.5" asChild>
                    <a href={`/profile/${detail.id}`} target="_blank" rel="noopener noreferrer">
                      <ExternalLink className="h-3 w-3" /> View Profile
                    </a>
                  </Button>
                  {detail.account_status !== "banned" && (
                    <Button size="sm" variant="outline" className="text-xs gap-1.5" onClick={() => onAction(detail, "suspend")}>
                      <ShieldOff className="h-3 w-3" /> {detail.account_status === "suspended" ? "Change Suspension" : "Suspend"}
                    </Button>
                  )}
                  {detail.account_status !== "active" && (
                    <Button size="sm" variant="outline" className="text-xs gap-1.5" onClick={() => onAction(detail, "activate")}>
                      <ShieldCheck className="h-3 w-3" /> Reactivate
                    </Button>
                  )}
                </div>
              </TabsContent>

              {/* ── Moderation ────────────────────────────────────── */}
              <TabsContent value="moderation" className="px-5 pb-5 mt-0 space-y-4">
                <div>
                  <p className="text-xs font-medium text-muted-foreground uppercase tracking-wide mb-2">Admin Action History</p>
                  {detail.adminActions.length === 0 ? (
                    <p className="text-sm text-muted-foreground py-4 text-center">No moderation actions recorded.</p>
                  ) : (
                    <div className="space-y-0.5">
                      {detail.adminActions.map(a => (
                        <div key={a.id} className="flex items-start gap-3 py-2.5 rounded-md hover:bg-accent/40 px-2 transition-colors">
                          <div className={cn("h-2 w-2 rounded-full mt-1.5 shrink-0", actionDotColors[a.action] || "bg-muted-foreground")} />
                          <div className="flex-1 min-w-0">
                            <p className="text-xs">
                              <span className="font-medium">{a.admin?.name ?? "Admin"}</span>{" "}
                              <span className="text-muted-foreground">{ACTION_LABELS[a.action] ?? a.action}</span>
                            </p>
                            {a.reason && <p className="text-xs text-muted-foreground truncate">{a.reason}</p>}
                          </div>
                          <span className="text-[10px] text-muted-foreground whitespace-nowrap">{timeAgo(a.created_at)}</span>
                        </div>
                      ))}
                    </div>
                  )}
                </div>

                <Separator />

                <div>
                  <p className="text-xs font-medium text-muted-foreground uppercase tracking-wide mb-2">Reports About This User</p>
                  {detail.recentReports.length === 0 ? (
                    <p className="text-sm text-muted-foreground py-4 text-center">No reports filed.</p>
                  ) : (
                    <div className="space-y-1">
                      {detail.recentReports.map(r => (
                        <div key={r.id} className="flex items-center justify-between py-2 px-2 rounded-md hover:bg-accent/40 transition-colors">
                          <div className="flex items-center gap-2 min-w-0">
                            <Flag className="h-3 w-3 text-muted-foreground shrink-0" />
                            <span className="text-xs truncate capitalize">{r.reason}</span>
                          </div>
                          <div className="flex items-center gap-2 shrink-0">
                            <Badge variant="outline" className={cn("text-[10px] px-1.5 py-0",
                              r.status === "pending" ? "text-amber-500" : "text-muted-foreground"
                            )}>{r.status}</Badge>
                            <span className="text-[10px] text-muted-foreground">{timeAgo(r.created_at)}</span>
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              </TabsContent>

              {/* ── Security ──────────────────────────────────────── */}
              <TabsContent value="security" className="px-5 pb-5 mt-0 space-y-4">
                <p className="text-xs font-medium text-muted-foreground uppercase tracking-wide">Recent Login Activity</p>
                {detail.loginHistory.length === 0 ? (
                  <p className="text-sm text-muted-foreground py-4 text-center">No login history available.</p>
                ) : (
                  <div className="space-y-1">
                    {detail.loginHistory.map((l, i) => (
                      <div key={l.id} className={cn("py-3 px-3 rounded-md text-xs space-y-1", i === 0 && "bg-accent/50 border border-border")}>
                        <div className="flex items-center justify-between">
                          <span className="font-medium">{l.browser ?? "Unknown browser"}{l.os ? ` · ${l.os}` : ""}</span>
                          <span className="text-muted-foreground">{timeAgo(l.created_at)}</span>
                        </div>
                        <div className="text-muted-foreground flex items-center gap-3 flex-wrap">
                          {l.ip_address && <span className="font-mono">{l.ip_address}</span>}
                          {(l.city || l.country) && <span>{[l.city, l.country].filter(Boolean).join(", ")}</span>}
                          {l.device_type && <span className="capitalize">{l.device_type}</span>}
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </TabsContent>
            </ScrollArea>
          </Tabs>
        ) : null}
      </SheetContent>
    </Sheet>
  );
}

function DetailRow({ label, value }: { label: string; value: React.ReactNode }) {
  return (
    <div className="flex items-center justify-between gap-4">
      <span className="text-muted-foreground shrink-0">{label}</span>
      <span className="text-right">{value}</span>
    </div>
  );
}

// ── Main component ─────────────────────────────────────────────────────────────

export default function AdminUsers() {
  const navigate = useNavigate();
  const { user: currentUser } = useUser();
  const { toast } = useToast();

  // List state
  const [users, setUsers]           = useState<User[]>([]);
  const [total, setTotal]           = useState(0);
  const [page, setPage]             = useState(1);
  const [searchInput, setSearchInput] = useState("");
  const [search, setSearch]         = useState("");
  const [statusFilter, setStatusFilter] = useState("all");
  const [loading, setLoading]       = useState(true);

  // Debounce search
  const debounceRef = useRef<ReturnType<typeof setTimeout>>();
  useEffect(() => {
    clearTimeout(debounceRef.current);
    debounceRef.current = setTimeout(() => setSearch(searchInput), 300);
    return () => clearTimeout(debounceRef.current);
  }, [searchInput]);

  // Reset page on filter change
  useEffect(() => { setPage(1); }, [search, statusFilter]);

  // User detail sheet
  const [drawerUserId, setDrawerUserId] = useState<string | null>(null);
  const [drawerOpen, setDrawerOpen]     = useState(false);

  // Suspend dialog
  const [suspendTarget, setSuspendTarget]     = useState<User | null>(null);
  const [suspendDuration, setSuspendDuration] = useState<SuspendDuration>("24h");
  const [customDate, setCustomDate]           = useState("");
  const [suspendReason, setSuspendReason]     = useState("");
  const [suspending, setSuspending]           = useState(false);

  // Ban dialog
  const [banTarget, setBanTarget] = useState<User | null>(null);
  const [banReason, setBanReason] = useState("");
  const [banning, setBanning]     = useState(false);

  // Generic confirm dialog
  const [confirm, setConfirm] = useState<{
    type: "force_logout" | "reset_password" | "verify" | "unverify" | "mute" | "unmute" | "activate";
    user: User;
  } | null>(null);
  const [confirmReason, setConfirmReason] = useState("");
  const [processing, setProcessing]       = useState(false);

  const fetchUsers = useCallback(async () => {
    setLoading(true);
    try {
      const res = await apiGet<any>(
        `/api/admin/users?page=${page}&search=${encodeURIComponent(search)}&status=${statusFilter}`
      );
      setUsers(res.data ?? res);
      setTotal(res.total ?? 0);
    } catch (e: any) {
      toast({ title: "Failed to load users", description: e.message, variant: "destructive" });
    } finally { setLoading(false); }
  }, [page, search, statusFilter]);

  useEffect(() => { fetchUsers(); }, [fetchUsers]);

  const openDrawer = (user: User) => {
    setDrawerUserId(user.id);
    setDrawerOpen(true);
  };

  // ── Actions ─────────────────────────────────────────────────────────────────

  const suspendUser = async () => {
    if (!suspendTarget) return;
    setSuspending(true);
    try {
      let durationDays: number;
      if (suspendDuration === "custom" && customDate) {
        durationDays = Math.max(0.001, (new Date(customDate).getTime() - Date.now()) / 86400000);
      } else {
        durationDays = durationDaysMap[suspendDuration];
      }
      await apiPatch(`/api/admin/users/${suspendTarget.id}/status`, {
        status: "suspended", durationDays, reason: suspendReason.trim() || undefined,
      });
      toast({ title: "User Suspended", description: `${suspendTarget.name} has been suspended.` });
      setSuspendTarget(null); setSuspendDuration("24h"); setCustomDate(""); setSuspendReason("");
      fetchUsers();
    } catch (e: any) {
      toast({ title: "Failed to suspend", description: e.message, variant: "destructive" });
    } finally { setSuspending(false); }
  };

  const banUser = async () => {
    if (!banTarget || !banReason.trim()) return;
    setBanning(true);
    try {
      await apiPatch(`/api/admin/users/${banTarget.id}/status`, { status: "banned", reason: banReason.trim() });
      toast({ title: "User Banned", description: `${banTarget.name} has been permanently banned.`, variant: "destructive" });
      setBanTarget(null); setBanReason("");
      fetchUsers();
    } catch (e: any) {
      toast({ title: "Failed to ban", description: e.message, variant: "destructive" });
    } finally { setBanning(false); }
  };

  const runConfirm = async () => {
    if (!confirm) return;
    const { type, user } = confirm;
    setProcessing(true);
    try {
      switch (type) {
        case "activate":
          await apiPatch(`/api/admin/users/${user.id}/status`, { status: "active" });
          toast({ title: user.account_status === "banned" ? "User Unbanned" : "Suspension Removed", description: `${user.name} reactivated.` });
          break;
        case "force_logout":
          await apiPost(`/api/admin/users/${user.id}/force-logout`, { reason: confirmReason.trim() || undefined });
          toast({ title: "Force Logout", description: `${user.name} has been logged out of all sessions.` });
          break;
        case "reset_password":
          await apiPost(`/api/admin/users/${user.id}/reset-password`, {});
          toast({ title: "Password Reset Sent", description: `Reset email sent to ${user.name}.` });
          break;
        case "verify":
          await apiPatch(`/api/admin/users/${user.id}/verify`, { verified: true });
          toast({ title: "User Verified", description: `${user.name} is now verified.` });
          break;
        case "unverify":
          await apiPatch(`/api/admin/users/${user.id}/verify`, { verified: false });
          toast({ title: "Verification Removed", description: `${user.name} is no longer verified.` });
          break;
        case "mute":
          await apiPatch(`/api/admin/users/${user.id}/messaging-mute`, { muted: true, reason: confirmReason.trim() || undefined });
          toast({ title: "Messaging Muted", description: `${user.name} can no longer send messages.` });
          break;
        case "unmute":
          await apiPatch(`/api/admin/users/${user.id}/messaging-mute`, { muted: false });
          toast({ title: "Messaging Unmuted", description: `${user.name} can now send messages.` });
          break;
      }
      setConfirm(null); setConfirmReason("");
      fetchUsers();
    } catch (e: any) {
      toast({ title: "Action failed", description: e.message, variant: "destructive" });
    } finally { setProcessing(false); }
  };

  const totalPages = Math.ceil(total / 25);

  // ── Render ───────────────────────────────────────────────────────────────────

  return (
    <AdminLayout>
      <div className="space-y-6">
        <div>
          <h1 className="text-2xl font-semibold">Users</h1>
          <p className="text-muted-foreground text-sm mt-1">
            Manage accounts, moderation, and verification
          </p>
        </div>

        <Card>
          <CardHeader className="pb-3">
            <div className="flex items-center gap-3 flex-wrap">
              <div className="relative flex-1 min-w-[180px] max-w-sm">
                <Search className="absolute left-2.5 top-2.5 h-4 w-4 text-muted-foreground" />
                <Input
                  placeholder="Search by name or user ID…"
                  className="pl-9"
                  value={searchInput}
                  onChange={e => setSearchInput(e.target.value)}
                />
              </div>
              <Select value={statusFilter} onValueChange={setStatusFilter}>
                <SelectTrigger className="w-36">
                  <SelectValue placeholder="Status" />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="all">All Status</SelectItem>
                  <SelectItem value="active">Active</SelectItem>
                  <SelectItem value="suspended">Suspended</SelectItem>
                  <SelectItem value="banned">Banned</SelectItem>
                </SelectContent>
              </Select>
              <span className="text-xs text-muted-foreground whitespace-nowrap ml-auto">
                {total} user{total !== 1 ? "s" : ""}
              </span>
            </div>
          </CardHeader>

          <CardContent className="pt-0">
            {loading ? (
              <div className="space-y-2.5">
                {[1,2,3,4,5].map(i => <Skeleton key={i} className="h-12 w-full rounded" />)}
              </div>
            ) : (
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>User</TableHead>
                    <TableHead>Role</TableHead>
                    <TableHead>Status</TableHead>
                    <TableHead>Last Active</TableHead>
                    <TableHead>Verified</TableHead>
                    <TableHead>Risk</TableHead>
                    <TableHead>Posts</TableHead>
                    <TableHead>Reports</TableHead>
                    <TableHead>Joined</TableHead>
                    <TableHead className="w-10" />
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {users.length === 0 ? (
                    <TableRow>
                      <TableCell colSpan={10} className="text-center text-muted-foreground py-12">
                        <UserIcon className="h-8 w-8 mx-auto mb-2 opacity-20" />
                        No users found
                      </TableCell>
                    </TableRow>
                  ) : users.map(user => {
                    const { label: activeLabel, online } = formatLastActive(user.last_active);
                    const flags = getRiskFlags(user);
                    const isSelf = user.id === currentUser.id;

                    return (
                      <TableRow
                        key={user.id}
                        className="cursor-pointer"
                        onClick={() => openDrawer(user)}
                      >
                        <TableCell onClick={e => e.stopPropagation()}>
                          <div
                            className="flex items-center gap-2.5 cursor-pointer"
                            onClick={() => openDrawer(user)}
                          >
                            <Avatar className="h-8 w-8 shrink-0">
                              <AvatarFallback className={cn("text-xs font-bold text-white", user.color || "bg-primary")}>
                                {user.avatar || "?"}
                              </AvatarFallback>
                            </Avatar>
                            <div className="min-w-0">
                              <div className="flex items-center gap-1">
                                <p className="font-medium text-sm truncate">{user.name}</p>
                                {user.verified && <BadgeCheck className="h-3.5 w-3.5 text-primary shrink-0" />}
                              </div>
                            </div>
                          </div>
                        </TableCell>

                        <TableCell>
                          <Badge variant="outline" className="capitalize text-xs">{user.role}</Badge>
                        </TableCell>

                        <TableCell>
                          <div>
                            <Badge variant="outline" className={cn("capitalize text-xs", statusColors[user.account_status])}>
                              {user.account_status}
                            </Badge>
                            {user.account_status === "suspended" && user.suspended_until && (
                              <p className="text-[10px] text-amber-500 mt-0.5 flex items-center gap-0.5">
                                <Clock className="h-2.5 w-2.5" />
                                {new Date(user.suspended_until) < new Date() ? "Expired" : timeAgo(user.suspended_until) + " left"}
                              </p>
                            )}
                          </div>
                        </TableCell>

                        <TableCell>
                          <span className={cn("text-xs flex items-center gap-1", online && "text-emerald-500")}>
                            {online
                              ? <span className="inline-block h-1.5 w-1.5 rounded-full bg-emerald-500" />
                              : null}
                            {activeLabel}
                          </span>
                        </TableCell>

                        <TableCell>
                          {user.verified
                            ? <BadgeCheck className="h-4 w-4 text-primary" />
                            : <span className="text-xs text-muted-foreground">—</span>}
                        </TableCell>

                        <TableCell>
                          <div className="flex flex-wrap gap-1">
                            {flags.length === 0
                              ? <span className="text-xs text-muted-foreground">—</span>
                              : flags.map(f => (
                                <span key={f.label} className={cn("text-[10px] px-1.5 py-0.5 rounded border font-medium", f.cls)}>
                                  {f.label}
                                </span>
                              ))}
                          </div>
                        </TableCell>

                        <TableCell className="text-sm">{user.postsCount}</TableCell>

                        <TableCell onClick={e => e.stopPropagation()}>
                          <button
                            onClick={() => navigate(`/admin/reports?userId=${user.id}`)}
                            className={cn(
                              "text-sm font-medium transition-colors",
                              user.reportsCount > 0 ? "text-red-500 hover:text-red-600 hover:underline" : "text-muted-foreground cursor-default"
                            )}
                          >
                            {user.reportsCount}
                          </button>
                        </TableCell>

                        <TableCell className="text-xs text-muted-foreground">
                          {new Date(user.created_at).toLocaleDateString()}
                        </TableCell>

                        <TableCell onClick={e => e.stopPropagation()}>
                          <DropdownMenu>
                            <DropdownMenuTrigger asChild>
                              <Button variant="ghost" size="icon" className="h-8 w-8">
                                <MoreHorizontal className="h-4 w-4" />
                              </Button>
                            </DropdownMenuTrigger>
                            <DropdownMenuContent align="end" className="w-48">
                              <DropdownMenuItem onClick={() => window.open(`/profile/${user.id}`, "_blank")}>
                                <ExternalLink className="mr-2 h-4 w-4" /> View Profile
                              </DropdownMenuItem>
                              <DropdownMenuItem onClick={() => openDrawer(user)}>
                                <UserIcon className="mr-2 h-4 w-4" /> View Detail
                              </DropdownMenuItem>

                              <DropdownMenuSeparator />

                              {user.verified ? (
                                <DropdownMenuItem onClick={() => { setConfirm({ type: "unverify", user }); setConfirmReason(""); }}>
                                  <BadgeCheck className="mr-2 h-4 w-4" /> Remove Verification
                                </DropdownMenuItem>
                              ) : (
                                <DropdownMenuItem onClick={() => { setConfirm({ type: "verify", user }); setConfirmReason(""); }}>
                                  <BadgeCheck className="mr-2 h-4 w-4" /> Verify User
                                </DropdownMenuItem>
                              )}

                              {user.messaging_muted ? (
                                <DropdownMenuItem onClick={() => { setConfirm({ type: "unmute", user }); setConfirmReason(""); }}>
                                  <Volume2 className="mr-2 h-4 w-4" /> Unmute Messaging
                                </DropdownMenuItem>
                              ) : (
                                <DropdownMenuItem onClick={() => { setConfirm({ type: "mute", user }); setConfirmReason(""); }} disabled={isSelf}>
                                  <VolumeX className="mr-2 h-4 w-4" /> Mute Messaging
                                </DropdownMenuItem>
                              )}

                              <DropdownMenuSeparator />

                              {user.account_status !== "active" && (
                                <DropdownMenuItem onClick={() => { setConfirm({ type: "activate", user }); setConfirmReason(""); }} disabled={isSelf}>
                                  <ShieldCheck className="mr-2 h-4 w-4" />
                                  {user.account_status === "banned" ? "Unban User" : "Remove Suspension"}
                                </DropdownMenuItem>
                              )}
                              {user.account_status !== "banned" && (
                                <DropdownMenuItem onClick={() => { setSuspendTarget(user); setSuspendDuration("24h"); setCustomDate(""); setSuspendReason(""); }} disabled={isSelf}>
                                  <ShieldOff className="mr-2 h-4 w-4" />
                                  {user.account_status === "suspended" ? "Change Suspension" : "Suspend User"}
                                </DropdownMenuItem>
                              )}

                              <DropdownMenuSeparator />

                              <DropdownMenuItem onClick={() => { setConfirm({ type: "force_logout", user }); setConfirmReason(""); }} disabled={isSelf}>
                                <LogOut className="mr-2 h-4 w-4" /> Force Logout
                              </DropdownMenuItem>
                              <DropdownMenuItem onClick={() => { setConfirm({ type: "reset_password", user }); setConfirmReason(""); }} disabled={isSelf}>
                                <KeyRound className="mr-2 h-4 w-4" /> Reset Password
                              </DropdownMenuItem>

                              <DropdownMenuSeparator />

                              {user.account_status !== "banned" && (
                                <DropdownMenuItem
                                  className="text-destructive focus:text-destructive"
                                  onClick={() => { setBanTarget(user); setBanReason(""); }}
                                  disabled={isSelf}
                                >
                                  <Ban className="mr-2 h-4 w-4" /> Ban Permanently
                                </DropdownMenuItem>
                              )}
                            </DropdownMenuContent>
                          </DropdownMenu>
                        </TableCell>
                      </TableRow>
                    );
                  })}
                </TableBody>
              </Table>
            )}

            {/* Pagination */}
            {totalPages > 1 && (
              <div className="flex items-center justify-center gap-1 mt-4 pt-4 border-t border-border">
                <Button
                  variant="outline" size="icon" className="h-8 w-8"
                  onClick={() => setPage(p => p - 1)} disabled={page === 1}
                >
                  <ChevronLeft className="h-4 w-4" />
                </Button>

                {getPageNumbers(page, totalPages).map((p, i) =>
                  p === "…" ? (
                    <span key={`dot-${i}`} className="text-muted-foreground px-1 text-sm">…</span>
                  ) : (
                    <Button
                      key={p}
                      variant={page === p ? "default" : "outline"}
                      size="icon"
                      className="h-8 w-8 text-xs"
                      onClick={() => setPage(p as number)}
                    >
                      {p}
                    </Button>
                  )
                )}

                <Button
                  variant="outline" size="icon" className="h-8 w-8"
                  onClick={() => setPage(p => p + 1)} disabled={page >= totalPages}
                >
                  <ChevronRight className="h-4 w-4" />
                </Button>
              </div>
            )}
          </CardContent>
        </Card>
      </div>

      {/* ── User Detail Sheet ─────────────────────────────────────────────────── */}
      <UserDetailSheet
        userId={drawerUserId}
        open={drawerOpen}
        onClose={() => setDrawerOpen(false)}
        onAction={(user, action) => {
          setDrawerOpen(false);
          if (action === "suspend") { setSuspendTarget(user); setSuspendDuration("24h"); setCustomDate(""); setSuspendReason(""); }
          if (action === "activate") { setConfirm({ type: "activate", user }); setConfirmReason(""); }
        }}
      />

      {/* ── Suspend Dialog ─────────────────────────────────────────────────────── */}
      <Dialog open={!!suspendTarget} onOpenChange={o => !o && setSuspendTarget(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <ShieldOff className="h-5 w-5 text-amber-500" /> Suspend {suspendTarget?.name}
            </DialogTitle>
            <DialogDescription>Suspended users cannot post, message, or interact.</DialogDescription>
          </DialogHeader>
          <div className="space-y-4 py-2">
            <div className="space-y-2">
              <Label>Duration</Label>
              <Select value={suspendDuration} onValueChange={v => setSuspendDuration(v as SuspendDuration)}>
                <SelectTrigger><SelectValue /></SelectTrigger>
                <SelectContent>
                  {Object.entries(durationLabels).map(([k, v]) => <SelectItem key={k} value={k}>{v}</SelectItem>)}
                </SelectContent>
              </Select>
            </div>
            {suspendDuration === "custom" && (
              <div className="space-y-2">
                <Label>Suspend Until</Label>
                <Input type="datetime-local" value={customDate} onChange={e => setCustomDate(e.target.value)} />
              </div>
            )}
            <div className="space-y-2">
              <Label>Reason <span className="text-muted-foreground text-xs">(optional)</span></Label>
              <Textarea
                value={suspendReason}
                onChange={e => setSuspendReason(e.target.value)}
                placeholder="Reason for suspension…"
                rows={2}
                className="resize-none text-sm"
              />
            </div>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setSuspendTarget(null)}>Cancel</Button>
            <Button
              className="bg-amber-500 hover:bg-amber-600 text-white"
              onClick={suspendUser}
              disabled={suspending || (suspendDuration === "custom" && !customDate)}
            >
              {suspending ? "Suspending…" : "Suspend"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* ── Ban Dialog ─────────────────────────────────────────────────────────── */}
      <Dialog open={!!banTarget} onOpenChange={o => !o && setBanTarget(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <Ban className="h-5 w-5 text-destructive" /> Ban {banTarget?.name}
            </DialogTitle>
            <DialogDescription>Banned users cannot log in. Reversible by an admin.</DialogDescription>
          </DialogHeader>
          <div className="space-y-4 py-2">
            <div className="space-y-2">
              <Label>Reason <span className="text-destructive">*</span></Label>
              <Textarea
                placeholder="Reason for banning this user…"
                value={banReason}
                onChange={e => setBanReason(e.target.value)}
                rows={3}
                className="resize-none"
              />
            </div>
            <div className="rounded-md border border-destructive/20 bg-destructive/5 p-3 text-sm text-destructive flex items-start gap-2">
              <AlertTriangle className="h-4 w-4 mt-0.5 shrink-0" />
              <p>User will be immediately logged out and cannot access the platform.</p>
            </div>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setBanTarget(null)}>Cancel</Button>
            <Button variant="destructive" onClick={banUser} disabled={banning || !banReason.trim()}>
              {banning ? "Banning…" : "Ban Permanently"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* ── Generic Confirm Dialog ─────────────────────────────────────────────── */}
      {confirm && (() => {
        const configs: Record<string, { title: string; description: string; confirmLabel: string; confirmVariant?: "destructive" | "default"; showReason?: boolean }> = {
          activate:       { title: `Reactivate ${confirm.user.name}`, description: "This will restore the user's access.", confirmLabel: "Reactivate" },
          force_logout:   { title: `Force Logout ${confirm.user.name}`, description: "All active sessions will be terminated immediately.", confirmLabel: "Force Logout", confirmVariant: "destructive", showReason: true },
          reset_password: { title: `Reset Password for ${confirm.user.name}`, description: "A password reset email will be sent to the user's registered email.", confirmLabel: "Send Reset Email" },
          verify:         { title: `Verify ${confirm.user.name}`, description: "This user will receive a verified badge visible to others.", confirmLabel: "Verify User" },
          unverify:       { title: `Remove Verification from ${confirm.user.name}`, description: "The verified badge will be removed from this user.", confirmLabel: "Remove Verification", confirmVariant: "destructive" },
          mute:           { title: `Mute Messaging for ${confirm.user.name}`, description: "This user will not be able to send messages.", confirmLabel: "Mute Messaging", showReason: true },
          unmute:         { title: `Unmute Messaging for ${confirm.user.name}`, description: "This user will be able to send messages again.", confirmLabel: "Unmute" },
        };
        const cfg = configs[confirm.type];
        return (
          <ConfirmDialog
            open={true}
            title={cfg.title}
            description={cfg.description}
            confirmLabel={cfg.confirmLabel}
            confirmVariant={cfg.confirmVariant}
            loading={processing}
            showReason={cfg.showReason}
            reason={confirmReason}
            onReasonChange={setConfirmReason}
            onClose={() => { setConfirm(null); setConfirmReason(""); }}
            onConfirm={runConfirm}
          />
        );
      })()}
    </AdminLayout>
  );
}
