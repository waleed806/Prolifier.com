import { useState, useEffect, useCallback } from "react";
import { useNavigate } from "react-router-dom";
import { AdminLayout } from "./AdminLayout";
import { apiGet } from "@/api/client";
import { useUser } from "@/context/UserContext";
import { getSharedSocket } from "@/lib/socket";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import {
  AreaChart, Area, XAxis, YAxis, CartesianGrid, Tooltip, ResponsiveContainer,
} from "recharts";
import {
  Users, UserCheck, UserPlus, Wifi, FileText, MessageSquare,
  Flag, ShieldAlert, Activity, AlertTriangle, CheckCircle2,
  RefreshCw, ExternalLink, Megaphone, Settings, Clock,
  Server, Database, Zap, Radio, Wrench,
} from "lucide-react";
import { cn } from "@/lib/utils";

// ── Types ─────────────────────────────────────────────────────────────────────

interface DashboardKpi {
  totalUsers: number;
  newUsersToday: number;
  activeUsersToday: number;
  postsToday: number;
  messagesToday: number;
  pendingReports: number;
  bannedUsers: number;
  suspendedUsers: number;
  onlineUsers: number;
}

interface GrowthPoint { date: string; users: number; }

interface ActivityItem {
  id: string;
  action: string;
  created_at: string;
  admin: { name: string } | null;
  target: { name: string } | null;
}

interface ReportItem {
  id: string;
  reason: string;
  target_type: string;
  status: string;
  created_at: string;
  reporter: { name: string } | null;
}

interface DashboardHealth {
  database: "healthy" | "degraded";
  uptime: number;
  redisEnabled: boolean;
}

interface DashboardData {
  kpi: DashboardKpi;
  growth: GrowthPoint[];
  recentActivity: ActivityItem[];
  recentReports: ReportItem[];
  health: DashboardHealth;
}

// ── Helpers ───────────────────────────────────────────────────────────────────

function timeAgo(iso: string): string {
  const diff = Date.now() - new Date(iso).getTime();
  const mins = Math.floor(diff / 60000);
  if (mins < 1) return "just now";
  if (mins < 60) return `${mins}m ago`;
  const hrs = Math.floor(mins / 60);
  if (hrs < 24) return `${hrs}h ago`;
  return `${Math.floor(hrs / 24)}d ago`;
}

function formatUptime(seconds: number): string {
  const d = Math.floor(seconds / 86400);
  const h = Math.floor((seconds % 86400) / 3600);
  const m = Math.floor((seconds % 3600) / 60);
  if (d > 0) return `${d}d ${h}h`;
  if (h > 0) return `${h}h ${m}m`;
  return `${m}m`;
}

function actionLabel(action: string): string {
  const map: Record<string, string> = {
    banned: "banned",
    suspended: "suspended",
    active: "activated",
    force_logout: "force logged out",
    reset_password: "reset password for",
    mute_messaging: "muted messaging for",
    unmute_messaging: "unmuted messaging for",
  };
  return map[action] ?? action;
}

function actionShort(action: string): string {
  const map: Record<string, string> = {
    banned:           "BAN",
    suspended:        "SUS",
    active:           "ACT",
    force_logout:     "FLO",
    reset_password:   "PWD",
    mute_messaging:   "MUT",
    unmute_messaging: "UNM",
  };
  return map[action] ?? action.slice(0, 3).toUpperCase();
}

function actionColor(action: string): string {
  if (action === "banned")     return "bg-red-500/15 text-red-400";
  if (action === "suspended")  return "bg-amber-500/15 text-amber-400";
  if (action === "active")     return "bg-emerald-500/15 text-emerald-400";
  return "bg-muted text-muted-foreground";
}

function reportTypeColor(type: string): string {
  if (type === "user")    return "bg-red-500/10 text-red-400";
  if (type === "post")    return "bg-amber-500/10 text-amber-400";
  if (type === "comment") return "bg-orange-500/10 text-orange-400";
  return "bg-muted text-muted-foreground";
}

// ── KPI Card ──────────────────────────────────────────────────────────────────

function KpiCard({
  label, value, icon: Icon, color, urgent,
}: {
  label: string; value: number; icon: any; color: string; urgent?: boolean;
}) {
  return (
    <Card className={cn("transition-all hover:shadow-md", urgent && "border-red-500/40")}>
      <CardContent className="p-4">
        <div className="flex items-start justify-between mb-3">
          <div className={cn("p-1.5 rounded-md bg-muted", color)}>
            <Icon className="h-3.5 w-3.5" />
          </div>
          {urgent && <span className="h-1.5 w-1.5 rounded-full bg-red-500 mt-1" />}
        </div>
        <p className="text-2xl font-bold leading-none tabular-nums">{value.toLocaleString()}</p>
        <p className="text-xs text-muted-foreground mt-1 leading-tight">{label}</p>
      </CardContent>
    </Card>
  );
}

// ── Status Row for Health Panel ───────────────────────────────────────────────

function HealthRow({
  icon: Icon, label, status, note,
}: {
  icon: any; label: string; status: "healthy" | "degraded" | "offline" | "disabled"; note?: string;
}) {
  const dotColor =
    status === "healthy"  ? "bg-emerald-500" :
    status === "degraded" ? "bg-amber-500"   : "bg-zinc-500";
  const textColor =
    status === "healthy"  ? "text-emerald-500" :
    status === "degraded" ? "text-amber-500"   : "text-muted-foreground";
  const displayLabel =
    status === "healthy"  ? "Healthy"  :
    status === "degraded" ? "Degraded" :
    status === "disabled" ? "Disabled" : "Offline";

  return (
    <div className="flex items-center justify-between text-sm py-0.5">
      <span className="flex items-center gap-2 text-muted-foreground">
        <Icon className="h-3.5 w-3.5" />
        {label}
      </span>
      <span className="flex items-center gap-1.5">
        {note && <span className="text-xs text-muted-foreground">{note}</span>}
        <span className={cn("h-1.5 w-1.5 rounded-full", dotColor)} />
        <span className={cn("text-xs font-medium", textColor)}>{displayLabel}</span>
      </span>
    </div>
  );
}

// ── Quick Action Button ───────────────────────────────────────────────────────

function QuickAction({
  icon: Icon, label, onClick, highlight,
}: {
  icon: any; label: string; onClick: () => void; highlight?: boolean;
}) {
  return (
    <button
      onClick={onClick}
      className={cn(
        "flex items-center gap-2 px-3 py-2 rounded-lg text-sm font-medium transition-colors border",
        highlight
          ? "border-red-500/30 bg-red-500/10 text-red-400 hover:bg-red-500/15"
          : "border-border bg-card text-muted-foreground hover:bg-accent hover:text-foreground",
      )}
    >
      <Icon className="h-3.5 w-3.5" />
      {label}
    </button>
  );
}

// ── Custom Tooltip for Chart ──────────────────────────────────────────────────

function ChartTooltip({ active, payload, label }: any) {
  if (!active || !payload?.length) return null;
  return (
    <div className="rounded-lg border border-border bg-popover px-3 py-2 text-xs shadow-md">
      <p className="text-muted-foreground mb-0.5">{label}</p>
      <p className="font-semibold">{payload[0].value} new users</p>
    </div>
  );
}

// ── Main Dashboard ────────────────────────────────────────────────────────────

export default function AdminDashboard() {
  const navigate  = useNavigate();
  const { session } = useUser();

  const [data,        setData]        = useState<DashboardData | null>(null);
  const [loading,     setLoading]     = useState(true);
  const [refreshing,  setRefreshing]  = useState(false);
  const [lastUpdated, setLastUpdated] = useState<Date | null>(null);
  const [wsStatus,    setWsStatus]    = useState<"healthy" | "offline">("healthy");

  // Track WebSocket connection status from shared socket
  useEffect(() => {
    if (!session?.access_token) return;
    const socket = getSharedSocket(session.access_token);
    setWsStatus(socket.connected ? "healthy" : "offline");
    const onConnect    = () => setWsStatus("healthy");
    const onDisconnect = () => setWsStatus("offline");
    socket.on("connect",    onConnect);
    socket.on("disconnect", onDisconnect);
    return () => { socket.off("connect", onConnect); socket.off("disconnect", onDisconnect); };
  }, [session?.access_token]);

  const fetchData = useCallback(async (showSpinner = false) => {
    if (showSpinner) setRefreshing(true);
    try {
      const res = await apiGet<DashboardData>("/api/admin/dashboard");
      setData(res);
      setLastUpdated(new Date());
    } finally {
      if (showSpinner) setRefreshing(false);
    }
  }, []);

  useEffect(() => {
    fetchData().finally(() => setLoading(false));
    const iv = setInterval(() => fetchData(), 30_000);
    return () => clearInterval(iv);
  }, [fetchData]);

  // Derived security alerts
  const alerts: { msg: string; level: "critical" | "warning" }[] = [];
  if (data) {
    if (data.kpi.pendingReports >= 20)
      alerts.push({ msg: `${data.kpi.pendingReports} pending reports require immediate review`, level: "critical" });
    else if (data.kpi.pendingReports >= 8)
      alerts.push({ msg: `${data.kpi.pendingReports} pending reports need attention`, level: "warning" });
    if (data.kpi.bannedUsers + data.kpi.suspendedUsers > 50)
      alerts.push({ msg: `${data.kpi.bannedUsers + data.kpi.suspendedUsers} total restricted accounts`, level: "warning" });
    if (data.health.database === "degraded")
      alerts.push({ msg: "Database is reporting errors — monitor closely", level: "critical" });
  }

  const kpiCards = data ? [
    { label: "Total Users",       value: data.kpi.totalUsers,                                     icon: Users,         color: "text-blue-500"   },
    { label: "Active Today",      value: data.kpi.activeUsersToday,                               icon: UserCheck,     color: "text-emerald-500" },
    { label: "New Today",         value: data.kpi.newUsersToday,                                  icon: UserPlus,      color: "text-violet-500"  },
    { label: "Online Now",        value: data.kpi.onlineUsers,                                    icon: Wifi,          color: "text-sky-500"    },
    { label: "Posts Today",       value: data.kpi.postsToday,                                     icon: FileText,      color: "text-amber-500"  },
    { label: "Messages Today",    value: data.kpi.messagesToday,                                  icon: MessageSquare, color: "text-teal-500"   },
    { label: "Pending Reports",   value: data.kpi.pendingReports,                                 icon: Flag,          color: "text-red-500",    urgent: data.kpi.pendingReports >= 8 },
    { label: "Restricted Users",  value: data.kpi.bannedUsers + data.kpi.suspendedUsers,          icon: ShieldAlert,   color: "text-rose-500"   },
  ] : [];

  return (
    <AdminLayout>
      <div className="space-y-6">

        {/* Header */}
        <div className="flex items-center justify-between">
          <div>
            <h1 className="text-xl font-semibold tracking-tight">Dashboard</h1>
            <p className="text-muted-foreground text-xs mt-0.5 flex items-center gap-1.5">
              <Radio className="h-3 w-3 text-emerald-500" />
              {lastUpdated
                ? `Live · updated ${lastUpdated.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}`
                : "Loading…"}
            </p>
          </div>
          <Button
            variant="ghost" size="sm"
            onClick={() => fetchData(true)}
            disabled={refreshing}
            className="gap-1.5 h-8 text-xs"
          >
            <RefreshCw className={cn("h-3.5 w-3.5", refreshing && "animate-spin")} />
            Refresh
          </Button>
        </div>

        {/* KPI Cards — 4 per row */}
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
          {loading
            ? Array.from({ length: 8 }).map((_, i) => <Skeleton key={i} className="h-[88px] rounded-xl" />)
            : kpiCards.map(c => <KpiCard key={c.label} {...c} />)
          }
        </div>

        {/* Security Alerts */}
        {!loading && alerts.length > 0 && (
          <div className="space-y-1.5">
            {alerts.map((a, i) => (
              <div
                key={i}
                className={cn(
                  "flex items-center gap-2.5 px-3.5 py-2.5 rounded-lg text-sm border",
                  a.level === "critical" && "border-red-500/30 bg-red-500/8 text-red-400",
                  a.level === "warning"  && "border-amber-500/30 bg-amber-500/8 text-amber-400",
                )}
              >
                <AlertTriangle className="h-3.5 w-3.5 flex-shrink-0" />
                <span className="flex-1">{a.msg}</span>
                {a.msg.includes("reports") && (
                  <button
                    onClick={() => navigate("/admin/reports")}
                    className="text-xs underline opacity-70 hover:opacity-100 flex-shrink-0"
                  >
                    View
                  </button>
                )}
              </div>
            ))}
          </div>
        )}

        {/* Growth + Health Row */}
        <div className="grid lg:grid-cols-3 gap-5">

          {/* User Growth Chart */}
          <Card className="lg:col-span-2">
            <CardHeader className="pb-1 pt-4 px-5">
              <CardTitle className="text-sm font-medium flex items-center gap-2 text-muted-foreground">
                <Activity className="h-3.5 w-3.5" />
                New Users — Last 7 Days
              </CardTitle>
            </CardHeader>
            <CardContent className="px-2 pb-4">
              {loading ? (
                <Skeleton className="h-44 rounded-lg mx-3" />
              ) : (
                <ResponsiveContainer width="100%" height={176}>
                  <AreaChart data={data?.growth ?? []} margin={{ top: 8, right: 8, left: -16, bottom: 0 }}>
                    <defs>
                      <linearGradient id="growthGrad" x1="0" y1="0" x2="0" y2="1">
                        <stop offset="5%"  stopColor="#6366f1" stopOpacity={0.25} />
                        <stop offset="95%" stopColor="#6366f1" stopOpacity={0}    />
                      </linearGradient>
                    </defs>
                    <CartesianGrid
                      strokeDasharray="3 3"
                      stroke="hsl(var(--border))"
                      vertical={false}
                    />
                    <XAxis
                      dataKey="date"
                      tick={{ fontSize: 11, fill: "hsl(var(--muted-foreground))" }}
                      axisLine={false}
                      tickLine={false}
                    />
                    <YAxis
                      tick={{ fontSize: 11, fill: "hsl(var(--muted-foreground))" }}
                      axisLine={false}
                      tickLine={false}
                      allowDecimals={false}
                      width={28}
                    />
                    <Tooltip content={<ChartTooltip />} cursor={{ stroke: "hsl(var(--border))", strokeWidth: 1 }} />
                    <Area
                      type="monotone"
                      dataKey="users"
                      stroke="#6366f1"
                      strokeWidth={2}
                      fill="url(#growthGrad)"
                      dot={{ r: 3, fill: "#6366f1", strokeWidth: 0 }}
                      activeDot={{ r: 4, fill: "#6366f1", stroke: "hsl(var(--background))", strokeWidth: 2 }}
                    />
                  </AreaChart>
                </ResponsiveContainer>
              )}
            </CardContent>
          </Card>

          {/* Platform Health */}
          <Card>
            <CardHeader className="pb-1 pt-4 px-5">
              <CardTitle className="text-sm font-medium flex items-center gap-2 text-muted-foreground">
                <Server className="h-3.5 w-3.5" />
                Platform Health
              </CardTitle>
            </CardHeader>
            <CardContent className="px-5 pb-4 space-y-2.5">
              {loading ? (
                <div className="space-y-2.5">
                  {Array.from({ length: 5 }).map((_, i) => (
                    <Skeleton key={i} className="h-5 rounded" />
                  ))}
                </div>
              ) : (
                <>
                  <HealthRow icon={Server}   label="API Server" status="healthy" />
                  <HealthRow icon={Database} label="Database"   status={data?.health.database ?? "healthy"} />
                  <HealthRow icon={Zap}      label="WebSocket"  status={wsStatus} />
                  <HealthRow
                    icon={Activity}
                    label="Redis Cache"
                    status={data?.health.redisEnabled ? "healthy" : "disabled"}
                    note={data?.health.redisEnabled ? undefined : "off"}
                  />
                  <div className="pt-1 border-t border-border">
                    <div className="flex items-center justify-between text-xs py-0.5">
                      <span className="flex items-center gap-1.5 text-muted-foreground">
                        <Clock className="h-3 w-3" />
                        Uptime
                      </span>
                      <span className="font-mono text-foreground">
                        {formatUptime(data?.health.uptime ?? 0)}
                      </span>
                    </div>
                    <div className="flex items-center justify-between text-xs py-0.5">
                      <span className="flex items-center gap-1.5 text-muted-foreground">
                        <Wifi className="h-3 w-3" />
                        Online
                      </span>
                      <span className="font-mono text-foreground">
                        {(data?.kpi.onlineUsers ?? 0).toLocaleString()} sockets
                      </span>
                    </div>
                  </div>
                </>
              )}
            </CardContent>
          </Card>
        </div>

        {/* Activity Feed + Moderation Queue */}
        <div className="grid lg:grid-cols-2 gap-5">

          {/* Activity Feed */}
          <Card>
            <CardHeader className="pb-1 pt-4 px-5">
              <div className="flex items-center justify-between">
                <CardTitle className="text-sm font-medium flex items-center gap-2 text-muted-foreground">
                  <Activity className="h-3.5 w-3.5" />
                  Recent Admin Activity
                </CardTitle>
                <Button
                  variant="ghost" size="sm"
                  className="h-6 text-xs px-2 gap-1 text-muted-foreground"
                  onClick={() => navigate("/admin/activity")}
                >
                  All <ExternalLink className="h-3 w-3" />
                </Button>
              </div>
            </CardHeader>
            <CardContent className="px-5 pb-4">
              {loading ? (
                <div className="space-y-2.5">
                  {Array.from({ length: 5 }).map((_, i) => <Skeleton key={i} className="h-8 rounded" />)}
                </div>
              ) : !data?.recentActivity.length ? (
                <p className="text-sm text-muted-foreground text-center py-8">No admin actions yet</p>
              ) : (
                <div className="space-y-0">
                  {data.recentActivity.map(a => (
                    <div
                      key={a.id}
                      className="flex items-center gap-2.5 py-2 border-b border-border/40 last:border-0 text-sm"
                    >
                      <span className={cn(
                        "text-[10px] font-mono font-bold px-1.5 py-0.5 rounded flex-shrink-0 uppercase tracking-wide",
                        actionColor(a.action),
                      )}>
                        {actionShort(a.action)}
                      </span>
                      <span className="min-w-0 flex-1 truncate">
                        <span className="font-medium">{a.admin?.name ?? "Admin"}</span>
                        {" "}
                        <span className="text-muted-foreground">{actionLabel(a.action)}</span>
                        {" "}
                        <span className="font-medium">{a.target?.name ?? "user"}</span>
                      </span>
                      <span className="text-[11px] text-muted-foreground whitespace-nowrap flex-shrink-0">
                        {timeAgo(a.created_at)}
                      </span>
                    </div>
                  ))}
                </div>
              )}
            </CardContent>
          </Card>

          {/* Moderation Queue */}
          <Card>
            <CardHeader className="pb-1 pt-4 px-5">
              <div className="flex items-center justify-between">
                <CardTitle className="text-sm font-medium flex items-center gap-2 text-muted-foreground">
                  <Flag className="h-3.5 w-3.5" />
                  Moderation Queue
                  {data && data.kpi.pendingReports > 0 && (
                    <Badge variant="destructive" className="text-[10px] px-1.5 h-4 font-mono">
                      {data.kpi.pendingReports}
                    </Badge>
                  )}
                </CardTitle>
                <Button
                  variant="ghost" size="sm"
                  className="h-6 text-xs px-2 gap-1 text-muted-foreground"
                  onClick={() => navigate("/admin/reports")}
                >
                  Open <ExternalLink className="h-3 w-3" />
                </Button>
              </div>
            </CardHeader>
            <CardContent className="px-5 pb-4">
              {loading ? (
                <div className="space-y-2.5">
                  {Array.from({ length: 5 }).map((_, i) => <Skeleton key={i} className="h-8 rounded" />)}
                </div>
              ) : !data?.recentReports.length ? (
                <div className="flex flex-col items-center py-8 gap-2 text-muted-foreground">
                  <CheckCircle2 className="h-8 w-8 text-emerald-500/50" />
                  <p className="text-sm">Queue is clear</p>
                </div>
              ) : (
                <div className="space-y-0">
                  {data.recentReports.map(r => (
                    <div
                      key={r.id}
                      className="flex items-center gap-2.5 py-2 border-b border-border/40 last:border-0 text-sm"
                    >
                      <span className={cn(
                        "text-[10px] px-1.5 py-0.5 rounded font-medium flex-shrink-0 capitalize",
                        reportTypeColor(r.target_type),
                      )}>
                        {r.target_type}
                      </span>
                      <span className="flex-1 min-w-0">
                        <span className="text-foreground truncate block">{r.reason}</span>
                        {r.reporter && (
                          <span className="text-[11px] text-muted-foreground">
                            by {r.reporter.name}
                          </span>
                        )}
                      </span>
                      <span className="text-[11px] text-muted-foreground whitespace-nowrap flex-shrink-0">
                        {timeAgo(r.created_at)}
                      </span>
                    </div>
                  ))}
                </div>
              )}
            </CardContent>
          </Card>
        </div>

        {/* Quick Actions */}
        <Card>
          <CardHeader className="pb-1 pt-4 px-5">
            <CardTitle className="text-sm font-medium text-muted-foreground">Quick Actions</CardTitle>
          </CardHeader>
          <CardContent className="px-5 pb-4">
            <div className="flex flex-wrap gap-2">
              <QuickAction
                icon={Flag}
                label="Open Reports"
                onClick={() => navigate("/admin/reports")}
                highlight={!!data && data.kpi.pendingReports >= 8}
              />
              <QuickAction
                icon={Users}
                label="Manage Users"
                onClick={() => navigate("/admin/users")}
              />
              <QuickAction
                icon={Megaphone}
                label="Post Notice"
                onClick={() => navigate("/admin/notices")}
              />
              <QuickAction
                icon={Activity}
                label="View Activity"
                onClick={() => navigate("/admin/activity")}
              />
              <QuickAction
                icon={Wrench}
                label="Maintenance"
                onClick={() => navigate("/admin/maintenance")}
              />
              <QuickAction
                icon={Settings}
                label="Feedbacks"
                onClick={() => navigate("/admin/feedbacks")}
              />
            </div>
          </CardContent>
        </Card>

      </div>
    </AdminLayout>
  );
}
