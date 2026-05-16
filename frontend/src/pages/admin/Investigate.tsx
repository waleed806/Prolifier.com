import { useState, useEffect } from "react";
import { useParams, useNavigate } from "react-router-dom";
import { AdminLayout } from "./AdminLayout";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { useToast } from "@/hooks/use-toast";
import { apiGet, apiPatch, apiPost } from "@/api/client";
import {
  ArrowLeft, User, Shield, Ban, ShieldOff, LogOut, Key,
  Clock, Monitor, Globe, Activity, Flag, MessageSquare,
  FileText, AlertTriangle, CheckCircle2, ExternalLink, RefreshCw,
} from "lucide-react";
import { cn } from "@/lib/utils";

interface UserDetail {
  id: string; name: string; avatar: string | null; avatar_url: string | null;
  color: string; role: string; account_status: string; suspended_until: string | null;
  messaging_muted: boolean; last_active: string | null; profile_complete: boolean;
  created_at: string; postsCount: number; connectionsCount: number;
  recentReports: Array<{ id: string; reason: string; status: string; created_at: string }>;
  adminActions: Array<{ id: string; action: string; reason: string | null; created_at: string; admin: { name: string } | null }>;
  loginHistory: Array<{ id: string; ip_address: string; country: string | null; city: string | null; browser: string; os: string; device_type: string; created_at: string }>;
}

function timeAgo(iso: string) {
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

function riskScore(user: UserDetail): { score: number; label: string; color: string } {
  let score = 0;
  const reports = user.recentReports.length;
  const actions = user.adminActions.length;
  const daysSinceJoin = Math.floor((Date.now() - new Date(user.created_at).getTime()) / 86_400_000);

  if (reports >= 5)   score += 35;
  else if (reports >= 2) score += 15;
  if (actions >= 3)   score += 30;
  else if (actions >= 1) score += 15;
  if (user.account_status === "banned")    score += 40;
  if (user.account_status === "suspended") score += 20;
  if (daysSinceJoin < 7 && reports >= 1) score += 10;
  if (user.messaging_muted) score += 10;

  score = Math.min(100, score);
  if (score >= 70) return { score, label: "High Risk",    color: "text-red-500" };
  if (score >= 40) return { score, label: "Medium Risk",  color: "text-amber-500" };
  if (score >= 15) return { score, label: "Low Risk",     color: "text-yellow-500" };
  return              { score, label: "Minimal Risk", color: "text-emerald-500" };
}

const actionColors: Record<string, string> = {
  banned:        "bg-red-500/10 text-red-500 border-red-500/20",
  suspended:     "bg-amber-500/10 text-amber-500 border-amber-500/20",
  active:        "bg-emerald-500/10 text-emerald-500 border-emerald-500/20",
  force_logout:  "bg-blue-500/10 text-blue-500 border-blue-500/20",
  mute_messaging:"bg-yellow-500/10 text-yellow-600 border-yellow-500/20",
  remove_content:"bg-orange-500/10 text-orange-500 border-orange-500/20",
};
const actionLabels: Record<string, string> = {
  banned: "Banned", suspended: "Suspended", active: "Reactivated",
  force_logout: "Force Logout", reset_password: "Password Reset",
  mute_messaging: "Muted", unmute_messaging: "Unmuted",
  remove_content: "Content Removed",
};

export default function AdminInvestigate() {
  const { id }    = useParams<{ id: string }>();
  const navigate  = useNavigate();
  const { toast } = useToast();

  const [user,    setUser]    = useState<UserDetail | null>(null);
  const [loading, setLoading] = useState(true);
  const [acting,  setActing]  = useState<string | null>(null);

  const fetch = async () => {
    if (!id) return;
    setLoading(true);
    try {
      const res = await apiGet<any>(`/api/admin/users/${id}`);
      setUser(res.data ?? res);
    } catch (e: any) {
      toast({ title: "Failed to load user", description: e.message, variant: "destructive" });
    } finally { setLoading(false); }
  };

  useEffect(() => { fetch(); }, [id]);

  const act = async (action: string, fn: () => Promise<any>) => {
    setActing(action);
    try {
      await fn();
      await fetch();
    } catch (e: any) {
      toast({ title: "Action failed", description: e.message, variant: "destructive" });
    } finally { setActing(null); }
  };

  const statusColor = (s: string) =>
    s === "active" ? "bg-emerald-500/10 text-emerald-600 border-emerald-500/20" :
    s === "banned" ? "bg-red-500/10 text-red-600 border-red-500/20" :
    "bg-amber-500/10 text-amber-600 border-amber-500/20";

  if (loading) {
    return (
      <AdminLayout>
        <div className="space-y-6">
          <Skeleton className="h-8 w-48" />
          <div className="grid lg:grid-cols-3 gap-5">
            <Skeleton className="h-64" />
            <Skeleton className="col-span-2 h-64" />
          </div>
        </div>
      </AdminLayout>
    );
  }

  if (!user) {
    return (
      <AdminLayout>
        <div className="text-center py-20">
          <p className="text-muted-foreground">User not found</p>
          <Button variant="outline" size="sm" className="mt-4" onClick={() => navigate("/admin/users")}>
            <ArrowLeft className="mr-2 h-4 w-4" /> Back to Users
          </Button>
        </div>
      </AdminLayout>
    );
  }

  const risk = riskScore(user);
  const daysSinceJoin = Math.floor((Date.now() - new Date(user.created_at).getTime()) / 86_400_000);

  return (
    <AdminLayout>
      <div className="space-y-5">

        {/* Header */}
        <div className="flex items-center gap-3">
          <Button variant="ghost" size="icon" className="h-8 w-8" onClick={() => navigate(-1)}>
            <ArrowLeft className="h-4 w-4" />
          </Button>
          <div>
            <h1 className="text-xl font-semibold">Investigate: {user.name}</h1>
            <p className="text-xs text-muted-foreground mt-0.5">Full moderation context for this account</p>
          </div>
          <Button variant="ghost" size="icon" className="h-7 w-7 ml-auto" onClick={fetch} title="Refresh">
            <RefreshCw className={cn("h-3.5 w-3.5", loading && "animate-spin")} />
          </Button>
        </div>

        {/* Top row: Profile + Risk + Quick Actions */}
        <div className="grid lg:grid-cols-3 gap-4">

          {/* Profile card */}
          <Card>
            <CardContent className="p-4 space-y-3">
              <div className="flex items-center gap-3">
                <div className={cn("h-12 w-12 rounded-full shrink-0 flex items-center justify-center text-lg font-bold text-white", user.color)}>
                  {user.avatar_url
                    ? <img src={user.avatar_url} alt="" className="h-12 w-12 rounded-full object-cover" />
                    : user.avatar}
                </div>
                <div className="min-w-0">
                  <p className="font-semibold truncate">{user.name}</p>
                  <div className="flex items-center gap-1.5 mt-0.5">
                    <Badge variant="outline" className={cn("text-[10px] px-1.5 h-4 capitalize", statusColor(user.account_status))}>
                      {user.account_status}
                    </Badge>
                    {user.role !== "user" && (
                      <Badge variant="outline" className="text-[10px] px-1.5 h-4 capitalize text-primary border-primary/30">
                        {user.role}
                      </Badge>
                    )}
                  </div>
                </div>
              </div>

              <div className="space-y-1.5 text-xs">
                <div className="flex justify-between">
                  <span className="text-muted-foreground">Member for</span>
                  <span className="font-medium">{daysSinceJoin}d</span>
                </div>
                <div className="flex justify-between">
                  <span className="text-muted-foreground">Last active</span>
                  <span className="font-medium">{user.last_active ? timeAgo(user.last_active) : "Never"}</span>
                </div>
                <div className="flex justify-between">
                  <span className="text-muted-foreground">Posts</span>
                  <span className="font-medium">{user.postsCount}</span>
                </div>
                <div className="flex justify-between">
                  <span className="text-muted-foreground">Connections</span>
                  <span className="font-medium">{user.connectionsCount}</span>
                </div>
                <div className="flex justify-between">
                  <span className="text-muted-foreground">Reports against</span>
                  <span className={cn("font-medium", user.recentReports.length >= 3 && "text-red-500")}>
                    {user.recentReports.length}
                  </span>
                </div>
                <div className="flex justify-between">
                  <span className="text-muted-foreground">Messaging</span>
                  <span className={cn("font-medium", user.messaging_muted && "text-amber-500")}>
                    {user.messaging_muted ? "Muted" : "Active"}
                  </span>
                </div>
              </div>

              <Button
                variant="outline" size="sm" className="w-full h-7 text-xs gap-1.5 text-primary border-primary/30"
                onClick={() => window.open(`/profile/${user.id}`, "_blank")}
              >
                <ExternalLink className="h-3.5 w-3.5" /> View public profile
              </Button>
            </CardContent>
          </Card>

          {/* Risk score + flags */}
          <Card>
            <CardHeader className="pb-1 pt-4 px-4">
              <CardTitle className="text-sm font-medium text-muted-foreground flex items-center gap-2">
                <Shield className="h-3.5 w-3.5" /> Risk Assessment
              </CardTitle>
            </CardHeader>
            <CardContent className="px-4 pb-4">
              <div className="flex items-end gap-2 mb-3">
                <span className={cn("text-4xl font-bold tabular-nums", risk.color)}>{risk.score}</span>
                <span className="text-muted-foreground text-sm mb-1">/100</span>
                <Badge variant="outline" className={cn("ml-auto text-xs border", risk.color.replace("text-", "border-").replace("-500", "-500/30"), risk.color)}>
                  {risk.label}
                </Badge>
              </div>
              <div className="w-full h-1.5 rounded-full bg-muted overflow-hidden mb-3">
                <div
                  className={cn("h-full rounded-full transition-all", risk.score >= 70 ? "bg-red-500" : risk.score >= 40 ? "bg-amber-500" : risk.score >= 15 ? "bg-yellow-500" : "bg-emerald-500")}
                  style={{ width: `${risk.score}%` }}
                />
              </div>
              <div className="space-y-1.5 text-xs">
                {user.recentReports.length >= 3 && (
                  <div className="flex items-center gap-2 text-red-500">
                    <AlertTriangle className="h-3 w-3 shrink-0" />
                    <span>{user.recentReports.length} reports received</span>
                  </div>
                )}
                {user.adminActions.length >= 2 && (
                  <div className="flex items-center gap-2 text-amber-500">
                    <AlertTriangle className="h-3 w-3 shrink-0" />
                    <span>{user.adminActions.length} moderation actions on record</span>
                  </div>
                )}
                {user.account_status === "banned" && (
                  <div className="flex items-center gap-2 text-red-500">
                    <Ban className="h-3 w-3 shrink-0" />
                    <span>Account is permanently banned</span>
                  </div>
                )}
                {user.account_status === "suspended" && (
                  <div className="flex items-center gap-2 text-amber-500">
                    <ShieldOff className="h-3 w-3 shrink-0" />
                    <span>Account suspended{user.suspended_until ? ` until ${new Date(user.suspended_until).toLocaleDateString()}` : ""}</span>
                  </div>
                )}
                {daysSinceJoin < 7 && (
                  <div className="flex items-center gap-2 text-muted-foreground">
                    <Clock className="h-3 w-3 shrink-0" />
                    <span>New account ({daysSinceJoin}d old)</span>
                  </div>
                )}
                {risk.score < 15 && (
                  <div className="flex items-center gap-2 text-emerald-500">
                    <CheckCircle2 className="h-3 w-3 shrink-0" />
                    <span>No significant risk indicators</span>
                  </div>
                )}
              </div>
            </CardContent>
          </Card>

          {/* Quick actions */}
          <Card>
            <CardHeader className="pb-1 pt-4 px-4">
              <CardTitle className="text-sm font-medium text-muted-foreground flex items-center gap-2">
                <Activity className="h-3.5 w-3.5" /> Quick Actions
              </CardTitle>
            </CardHeader>
            <CardContent className="px-4 pb-4 space-y-2">
              {user.account_status !== "active" && (
                <Button variant="outline" size="sm" className="w-full justify-start h-8 text-xs gap-2 text-emerald-600 border-emerald-300"
                  disabled={acting === "activate"}
                  onClick={() => act("activate", () => apiPatch(`/api/admin/users/${user.id}/status`, { status: "active" }).then(() => toast({ title: "User activated" })))}>
                  <CheckCircle2 className="h-3.5 w-3.5" />
                  {acting === "activate" ? "Activating…" : "Reactivate account"}
                </Button>
              )}
              {user.account_status === "active" && (
                <Button variant="outline" size="sm" className="w-full justify-start h-8 text-xs gap-2 text-amber-600 border-amber-300"
                  disabled={acting === "suspend"}
                  onClick={() => act("suspend", () => apiPatch(`/api/admin/users/${user.id}/status`, { status: "suspended", durationDays: 1 }).then(() => toast({ title: "User suspended for 24h" })))}>
                  <ShieldOff className="h-3.5 w-3.5" />
                  {acting === "suspend" ? "Suspending…" : "Suspend 24h"}
                </Button>
              )}
              {user.account_status !== "banned" && (
                <Button variant="outline" size="sm" className="w-full justify-start h-8 text-xs gap-2 text-destructive border-destructive/30"
                  disabled={acting === "ban"}
                  onClick={() => act("ban", () => apiPatch(`/api/admin/users/${user.id}/status`, { status: "banned", reason: "Admin investigation action" }).then(() => toast({ title: "User banned", variant: "destructive" })))}>
                  <Ban className="h-3.5 w-3.5" />
                  {acting === "ban" ? "Banning…" : "Permanent ban"}
                </Button>
              )}
              <Button variant="outline" size="sm" className="w-full justify-start h-8 text-xs gap-2 text-blue-500 border-blue-300"
                disabled={acting === "logout"}
                onClick={() => act("logout", () => apiPost(`/api/admin/users/${user.id}/force-logout`, {}).then(() => toast({ title: "User force logged out" })))}>
                <LogOut className="h-3.5 w-3.5" />
                {acting === "logout" ? "Logging out…" : "Force logout"}
              </Button>
              <Button variant="outline" size="sm" className="w-full justify-start h-8 text-xs gap-2"
                disabled={acting === "mute"}
                onClick={() => act("mute", () => apiPatch(`/api/admin/users/${user.id}/status`, { messaging_muted: !user.messaging_muted } as any).then(() => toast({ title: `Messaging ${user.messaging_muted ? "unmuted" : "muted"}` })))}>
                <MessageSquare className="h-3.5 w-3.5" />
                {user.messaging_muted ? "Unmute messaging" : "Mute messaging"}
              </Button>
              <Button variant="outline" size="sm" className="w-full justify-start h-8 text-xs gap-2 text-violet-500 border-violet-300"
                disabled={acting === "reset"}
                onClick={() => act("reset", () => apiPost(`/api/admin/users/${user.id}/reset-password`, {}).then(() => toast({ title: "Password reset email sent" })))}>
                <Key className="h-3.5 w-3.5" />
                {acting === "reset" ? "Sending…" : "Send password reset"}
              </Button>
            </CardContent>
          </Card>
        </div>

        {/* Bottom row: Reports + Actions + Logins */}
        <div className="grid lg:grid-cols-3 gap-4">

          {/* Reports received */}
          <Card>
            <CardHeader className="pb-1 pt-4 px-4">
              <CardTitle className="text-sm font-medium text-muted-foreground flex items-center gap-2">
                <Flag className="h-3.5 w-3.5" />
                Reports Received
                {user.recentReports.length > 0 && (
                  <Badge variant="destructive" className="text-[10px] px-1.5 h-4 font-mono ml-auto">{user.recentReports.length}</Badge>
                )}
              </CardTitle>
            </CardHeader>
            <CardContent className="px-4 pb-4">
              {user.recentReports.length === 0 ? (
                <div className="flex flex-col items-center py-6 gap-2 text-muted-foreground">
                  <CheckCircle2 className="h-6 w-6 text-emerald-500/50" />
                  <p className="text-xs">No reports received</p>
                </div>
              ) : (
                <div className="space-y-0">
                  {user.recentReports.map(r => (
                    <div key={r.id} className="flex items-center gap-2 py-2 border-b border-border/40 last:border-0 text-xs">
                      <span className={cn(
                        "px-1.5 py-0.5 rounded text-[10px] font-medium border capitalize",
                        r.status === "pending" ? "bg-amber-500/10 text-amber-600 border-amber-500/20" :
                        r.status === "actioned" ? "bg-emerald-500/10 text-emerald-600 border-emerald-500/20" :
                        "bg-muted text-muted-foreground border-border"
                      )}>
                        {r.status}
                      </span>
                      <span className="flex-1 capitalize text-foreground">{r.reason?.replace(/_/g, " ")}</span>
                      <span className="text-muted-foreground whitespace-nowrap">{timeAgo(r.created_at)}</span>
                    </div>
                  ))}
                </div>
              )}
            </CardContent>
          </Card>

          {/* Moderation history */}
          <Card>
            <CardHeader className="pb-1 pt-4 px-4">
              <CardTitle className="text-sm font-medium text-muted-foreground flex items-center gap-2">
                <Shield className="h-3.5 w-3.5" />
                Moderation History
              </CardTitle>
            </CardHeader>
            <CardContent className="px-4 pb-4">
              {user.adminActions.length === 0 ? (
                <div className="flex flex-col items-center py-6 gap-2 text-muted-foreground">
                  <CheckCircle2 className="h-6 w-6 text-emerald-500/50" />
                  <p className="text-xs">No moderation actions</p>
                </div>
              ) : (
                <div className="space-y-0 max-h-56 overflow-y-auto">
                  {user.adminActions.map(a => (
                    <div key={a.id} className="flex items-start gap-2 py-2 border-b border-border/40 last:border-0 text-xs">
                      <span className={cn(
                        "px-1.5 py-0.5 rounded text-[10px] font-medium border capitalize shrink-0",
                        actionColors[a.action] || "bg-muted text-muted-foreground border-border"
                      )}>
                        {actionLabels[a.action] ?? a.action}
                      </span>
                      <div className="flex-1 min-w-0">
                        <p className="text-foreground truncate">by {a.admin?.name ?? "Admin"}</p>
                        {a.reason && <p className="text-muted-foreground truncate">{a.reason}</p>}
                      </div>
                      <span className="text-muted-foreground whitespace-nowrap shrink-0">{timeAgo(a.created_at)}</span>
                    </div>
                  ))}
                </div>
              )}
            </CardContent>
          </Card>

          {/* Login / device history */}
          <Card>
            <CardHeader className="pb-1 pt-4 px-4">
              <CardTitle className="text-sm font-medium text-muted-foreground flex items-center gap-2">
                <Monitor className="h-3.5 w-3.5" />
                Login History
              </CardTitle>
            </CardHeader>
            <CardContent className="px-4 pb-4">
              {user.loginHistory.length === 0 ? (
                <div className="flex flex-col items-center py-6 gap-2 text-muted-foreground">
                  <Monitor className="h-6 w-6 opacity-30" />
                  <p className="text-xs">No login history</p>
                </div>
              ) : (
                <div className="space-y-0 max-h-56 overflow-y-auto">
                  {user.loginHistory.map(l => (
                    <div key={l.id} className="py-2 border-b border-border/40 last:border-0 text-xs">
                      <div className="flex items-center gap-2">
                        <Monitor className="h-3 w-3 text-muted-foreground shrink-0" />
                        <span className="text-foreground">{l.browser} · {l.os}</span>
                        <span className="ml-auto text-muted-foreground whitespace-nowrap">{timeAgo(l.created_at)}</span>
                      </div>
                      <div className="flex items-center gap-2 mt-0.5 pl-5">
                        <Globe className="h-3 w-3 text-muted-foreground shrink-0" />
                        <span className="text-muted-foreground font-mono">{l.ip_address || "—"}</span>
                        {(l.city || l.country) && (
                          <span className="text-muted-foreground">· {[l.city, l.country].filter(Boolean).join(", ")}</span>
                        )}
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </CardContent>
          </Card>
        </div>

      </div>
    </AdminLayout>
  );
}
