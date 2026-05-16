import { useState, useEffect, useCallback } from "react";
import { useNavigate } from "react-router-dom";
import { AdminLayout } from "./AdminLayout";
import { apiGet, apiPost } from "@/api/client";
import { useUser } from "@/context/UserContext";
import { getSharedSocket } from "@/lib/socket";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { useToast } from "@/hooks/use-toast";
import {
  AreaChart, Area, XAxis, YAxis, CartesianGrid, Tooltip, ResponsiveContainer,
} from "recharts";
import {
  Users, UserCheck, UserPlus, Wifi, FileText, MessageSquare,
  Flag, ShieldAlert, Activity, AlertTriangle, CheckCircle2,
  RefreshCw, ExternalLink, Clock, Server, Database, Zap, Radio,
  Trash2, ShieldCheck, MemoryStick, Shield, UserSearch,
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

interface SuspiciousSignal {
  id: string;
  type: string;
  severity: "warning" | "critical";
  description: string;
  detail: string;
  count: number;
  detectedAt: string;
  userId?: string;
}

interface DashboardData {
  kpi: DashboardKpi;
  growth: GrowthPoint[];
  recentActivity: ActivityItem[];
  recentReports: ReportItem[];
  health: { database: "healthy" | "degraded"; uptime: number; redisEnabled: boolean };
}

interface HealthData {
  db:    { status: "healthy" | "degraded"; latencyMs: number };
  redis: { status: "healthy" | "offline" | "disabled"; latencyMs: number | null };
  ws: {
    onlineUsers: number;
    activeSockets: number;
    activeRooms: number;
    msgsPerMin: number;
  };
  uptime: number;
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
    banned: "banned", suspended: "suspended", active: "activated",
    force_logout: "force logged out", reset_password: "reset password for",
    mute_messaging: "muted messaging for", unmute_messaging: "unmuted messaging for",
    clear_cache: "cleared cache",
  };
  return map[action] ?? action;
}

function actionShort(action: string): string {
  const map: Record<string, string> = {
    banned: "BAN", suspended: "SUS", active: "ACT",
    force_logout: "FLO", reset_password: "PWD",
    mute_messaging: "MUT", unmute_messaging: "UNM",
    clear_cache: "CLR",
  };
  return map[action] ?? action.slice(0, 3).toUpperCase();
}

function actionColor(action: string): string {
  if (action === "banned")      return "bg-red-500/15 text-red-400";
  if (action === "suspended")   return "bg-amber-500/15 text-amber-400";
  if (action === "active")      return "bg-emerald-500/15 text-emerald-400";
  if (action === "clear_cache") return "bg-sky-500/15 text-sky-400";
  return "bg-muted text-muted-foreground";
}

function reportTypeColor(type: string): string {
  if (type === "user")    return "bg-red-500/10 text-red-400";
  if (type === "post")    return "bg-amber-500/10 text-amber-400";
  if (type === "comment") return "bg-orange-500/10 text-orange-400";
  return "bg-muted text-muted-foreground";
}

function latencyColor(ms: number): string {
  if (ms < 100) return "text-emerald-500";
  if (ms < 300) return "text-amber-500";
  return "text-red-500";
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

// ── Health Row ────────────────────────────────────────────────────────────────

function HealthRow({
  label, icon: Icon, status, latencyMs, note,
}: {
  label: string;
  icon: any;
  status: "healthy" | "degraded" | "offline" | "disabled";
  latencyMs?: number | null;
  note?: string;
}) {
  const dot =
    status === "healthy"  ? "bg-emerald-500" :
    status === "degraded" ? "bg-amber-500"   :
    status === "offline"  ? "bg-red-500"     : "bg-zinc-400";

  const statusText =
    status === "healthy"  ? "Healthy" :
    status === "degraded" ? "Degraded" :
    status === "offline"  ? "Offline" : "Disabled";

  const statusColor =
    status === "healthy"  ? "text-emerald-500" :
    status === "degraded" ? "text-amber-500"   :
    status === "offline"  ? "text-red-500"     : "text-muted-foreground";

  return (
    <div className="flex items-center gap-3 py-2 border-b border-border/40 last:border-0">
      <div className="p-1.5 rounded-md bg-muted text-muted-foreground">
        <Icon className="h-3.5 w-3.5" />
      </div>
      <span className="text-sm flex-1">{label}</span>
      {latencyMs != null && (
        <span className={cn("text-xs font-mono tabular-nums", latencyColor(latencyMs))}>
          {latencyMs}ms
        </span>
      )}
      {note && <span className="text-xs text-muted-foreground">{note}</span>}
      <div className="flex items-center gap-1.5">
        <span className={cn("h-2 w-2 rounded-full flex-shrink-0", dot)} />
        <span className={cn("text-xs font-medium", statusColor)}>{statusText}</span>
      </div>
    </div>
  );
}

// ── Cache Button ──────────────────────────────────────────────────────────────

const CACHE_ITEMS = [
  {
    type: "profile" as const,
    label: "Profile Cache",
    desc: "In-memory role & account status cache. Clears after user moderation.",
  },
  {
    type: "token" as const,
    label: "Token Cache",
    desc: "In-memory JWT verification cache. Forces re-auth on next request.",
  },
  {
    type: "presence" as const,
    label: "Presence Cache",
    desc: "Redis presence & group membership data. Resets group online status.",
  },
  {
    type: "dedup" as const,
    label: "Dedup Cache",
    desc: "Message deduplication store. Safe to clear — no messages are deleted.",
  },
];

function CacheButton({
  type, label, desc, onClear,
}: {
  type: string; label: string; desc: string; onClear: (type: string) => Promise<void>;
}) {
  const [confirming, setConfirming] = useState(false);
  const [loading,    setLoading]    = useState(false);

  const handleConfirm = async () => {
    setLoading(true);
    try {
      await onClear(type);
    } finally {
      setLoading(false);
      setConfirming(false);
    }
  };

  return (
    <div className="p-3 rounded-lg border border-border bg-muted/20 space-y-2">
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <p className="text-sm font-medium leading-tight">{label}</p>
          <p className="text-xs text-muted-foreground mt-0.5 leading-snug">{desc}</p>
        </div>
        {!confirming && (
          <Button
            variant="outline" size="sm"
            className="h-7 text-xs px-2.5 flex-shrink-0 gap-1.5"
            onClick={() => setConfirming(true)}
          >
            <Trash2 className="h-3 w-3" />
            Clear
          </Button>
        )}
      </div>
      {confirming && (
        <div className="flex items-center gap-2 pt-0.5">
          <span className="text-xs text-amber-500 flex-1">Are you sure?</span>
          <Button
            variant="destructive" size="sm"
            className="h-6 text-xs px-2"
            onClick={handleConfirm}
            disabled={loading}
          >
            {loading ? "Clearing…" : "Confirm"}
          </Button>
          <Button
            variant="ghost" size="sm"
            className="h-6 text-xs px-2"
            onClick={() => setConfirming(false)}
            disabled={loading}
          >
            Cancel
          </Button>
        </div>
      )}
    </div>
  );
}

// ── Main Dashboard ────────────────────────────────────────────────────────────

export default function AdminDashboard() {
  const navigate  = useNavigate();
  const { session } = useUser();
  const { toast } = useToast();

  const [data,         setData]         = useState<DashboardData | null>(null);
  const [health,       setHealth]       = useState<HealthData | null>(null);
  const [signals,      setSignals]      = useState<SuspiciousSignal[]>([]);
  const [loading,      setLoading]      = useState(true);
  const [refreshing,   setRefreshing]   = useState(false);
  const [lastUpdated,  setLastUpdated]  = useState<Date | null>(null);
  const [wsStatus,     setWsStatus]     = useState<"healthy" | "offline">("healthy");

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
      const [dashRes, healthRes, suspRes] = await Promise.all([
        apiGet<DashboardData>("/api/admin/dashboard"),
        apiGet<HealthData>("/api/admin/health"),
        apiGet<any>("/api/admin/suspicious-activity").catch(() => ({ signals: [] })),
      ]);
      setData(dashRes);
      setHealth(healthRes);
      setSignals(suspRes.signals ?? suspRes.data?.signals ?? []);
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

  const handleClearCache = async (type: string) => {
    try {
      const result = await apiPost<{ cleared: number; type: string }>("/api/admin/cache/clear", { type });
      toast({
        title: "Cache cleared",
        description: `${result.cleared} entr${result.cleared === 1 ? "y" : "ies"} removed from ${type} cache.`,
      });
      fetchData();
    } catch (err: any) {
      toast({ title: "Failed to clear cache", description: err?.message ?? "Unknown error", variant: "destructive" });
    }
  };

  // Derived security alerts
  const alerts: { msg: string; level: "critical" | "warning" }[] = [];
  if (data) {
    if (data.kpi.pendingReports >= 20)
      alerts.push({ msg: `${data.kpi.pendingReports} pending reports require immediate review`, level: "critical" });
    else if (data.kpi.pendingReports >= 8)
      alerts.push({ msg: `${data.kpi.pendingReports} pending reports need attention`, level: "warning" });
    if (data.kpi.bannedUsers + data.kpi.suspendedUsers > 50)
      alerts.push({ msg: `${data.kpi.bannedUsers + data.kpi.suspendedUsers} total restricted accounts`, level: "warning" });
    if (health?.db.status === "degraded")
      alerts.push({ msg: "Database is reporting errors — monitor closely", level: "critical" });
  }

  const kpiCards = [
    { label: "Total Users",      value: data?.kpi.totalUsers       ?? 0, icon: Users,         color: "text-blue-500"    },
    { label: "Active Today",     value: data?.kpi.activeUsersToday ?? 0, icon: UserCheck,     color: "text-emerald-500" },
    { label: "New Today",        value: data?.kpi.newUsersToday    ?? 0, icon: UserPlus,      color: "text-violet-500"  },
    { label: "Online Now",       value: data?.kpi.onlineUsers      ?? 0, icon: Wifi,          color: "text-sky-500"     },
    { label: "Posts Today",      value: data?.kpi.postsToday       ?? 0, icon: FileText,      color: "text-amber-500"   },
    { label: "Messages Today",   value: data?.kpi.messagesToday    ?? 0, icon: MessageSquare, color: "text-teal-500"    },
    { label: "Pending Reports",  value: data?.kpi.pendingReports   ?? 0, icon: Flag,          color: "text-red-500",    urgent: (data?.kpi.pendingReports ?? 0) >= 8 },
    { label: "Restricted Users", value: (data?.kpi.bannedUsers ?? 0) + (data?.kpi.suspendedUsers ?? 0), icon: ShieldAlert, color: "text-rose-500" },
  ];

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

        {/* KPI Cards */}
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

        {/* Suspicious Activity */}
        {!loading && signals.length > 0 && (
          <Card className="border-amber-500/30">
            <CardHeader className="pb-1 pt-4 px-5">
              <div className="flex items-center justify-between">
                <CardTitle className="text-sm font-medium flex items-center gap-2 text-amber-500">
                  <Shield className="h-3.5 w-3.5" />
                  Suspicious Activity Detected
                  <Badge variant="outline" className="text-amber-600 border-amber-400 text-[10px] h-4 px-1.5">
                    {signals.length}
                  </Badge>
                </CardTitle>
                <Button
                  variant="ghost" size="sm"
                  className="h-6 text-xs px-2 gap-1 text-muted-foreground"
                  onClick={() => navigate("/admin/safety")}
                >
                  Safety <ExternalLink className="h-3 w-3" />
                </Button>
              </div>
            </CardHeader>
            <CardContent className="px-5 pb-4">
              <div className="space-y-2">
                {signals.slice(0, 5).map(sig => (
                  <div
                    key={sig.id}
                    className={cn(
                      "flex items-start gap-3 p-2.5 rounded-lg border text-sm",
                      sig.severity === "critical"
                        ? "border-red-500/30 bg-red-500/5"
                        : "border-amber-500/20 bg-amber-500/5"
                    )}
                  >
                    <AlertTriangle className={cn(
                      "h-3.5 w-3.5 mt-0.5 shrink-0",
                      sig.severity === "critical" ? "text-red-500" : "text-amber-500"
                    )} />
                    <div className="flex-1 min-w-0">
                      <p className="font-medium leading-tight">{sig.description}</p>
                      <p className="text-xs text-muted-foreground mt-0.5">{sig.detail}</p>
                    </div>
                    {sig.userId && (
                      <Button
                        variant="ghost" size="sm"
                        className="h-6 text-[10px] px-2 shrink-0 gap-1"
                        onClick={() => navigate(`/admin/investigate/${sig.userId}`)}
                      >
                        <UserSearch className="h-3 w-3" /> View
                      </Button>
                    )}
                    <span className="text-[10px] text-muted-foreground shrink-0 mt-0.5">
                      {timeAgo(sig.detectedAt)}
                    </span>
                  </div>
                ))}
              </div>
            </CardContent>
          </Card>
        )}

        {/* User Growth Chart */}
        <Card>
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
                  <CartesianGrid strokeDasharray="3 3" stroke="hsl(var(--border))" vertical={false} />
                  <XAxis dataKey="date" tick={{ fontSize: 11, fill: "hsl(var(--muted-foreground))" }} axisLine={false} tickLine={false} />
                  <YAxis tick={{ fontSize: 11, fill: "hsl(var(--muted-foreground))" }} axisLine={false} tickLine={false} allowDecimals={false} width={28} />
                  <Tooltip content={<ChartTooltip />} cursor={{ stroke: "hsl(var(--border))", strokeWidth: 1 }} />
                  <Area type="monotone" dataKey="users" stroke="#6366f1" strokeWidth={2} fill="url(#growthGrad)"
                    dot={{ r: 3, fill: "#6366f1", strokeWidth: 0 }}
                    activeDot={{ r: 4, fill: "#6366f1", stroke: "hsl(var(--background))", strokeWidth: 2 }}
                  />
                </AreaChart>
              </ResponsiveContainer>
            )}
          </CardContent>
        </Card>

        {/* System Health + Cache Management — 2 col */}
        <div className="grid lg:grid-cols-2 gap-5">

          {/* System Health */}
          <Card>
            <CardHeader className="pb-1 pt-4 px-5">
              <div className="flex items-center justify-between">
                <CardTitle className="text-sm font-medium flex items-center gap-2 text-muted-foreground">
                  <Server className="h-3.5 w-3.5" />
                  System Health
                </CardTitle>
                <span className="text-xs text-muted-foreground flex items-center gap-1">
                  <Clock className="h-3 w-3" />
                  {formatUptime(health?.uptime ?? data?.health.uptime ?? 0)}
                </span>
              </div>
            </CardHeader>
            <CardContent className="px-5 pb-4">
              {loading ? (
                <div className="space-y-2">
                  {Array.from({ length: 4 }).map((_, i) => <Skeleton key={i} className="h-10 rounded" />)}
                </div>
              ) : (
                <>
                  <HealthRow
                    label="API Server"
                    icon={Zap}
                    status="healthy"
                    note="this instance"
                  />
                  <HealthRow
                    label="Database"
                    icon={Database}
                    status={health?.db.status ?? "healthy"}
                    latencyMs={health?.db.latencyMs}
                  />
                  <HealthRow
                    label="Redis"
                    icon={MemoryStick}
                    status={health?.redis.status ?? (data?.health.redisEnabled ? "healthy" : "disabled")}
                    latencyMs={health?.redis.latencyMs}
                  />
                  <HealthRow
                    label="WebSocket"
                    icon={Radio}
                    status={wsStatus}
                  />

                  {/* Realtime connection stats */}
                  <div className="mt-3 pt-3 border-t border-border/40 grid grid-cols-2 gap-x-4 gap-y-1.5 text-xs">
                    <div className="flex justify-between">
                      <span className="text-muted-foreground">Online users</span>
                      <span className="font-mono font-medium tabular-nums">{health?.ws.onlineUsers ?? data?.kpi.onlineUsers ?? 0}</span>
                    </div>
                    <div className="flex justify-between">
                      <span className="text-muted-foreground">Active sockets</span>
                      <span className="font-mono font-medium tabular-nums">{health?.ws.activeSockets ?? 0}</span>
                    </div>
                    <div className="flex justify-between">
                      <span className="text-muted-foreground">Active rooms</span>
                      <span className="font-mono font-medium tabular-nums">{health?.ws.activeRooms ?? 0}</span>
                    </div>
                    <div className="flex justify-between">
                      <span className="text-muted-foreground">Msgs / min</span>
                      <span className="font-mono font-medium tabular-nums">{health?.ws.msgsPerMin ?? 0}</span>
                    </div>
                  </div>
                </>
              )}
            </CardContent>
          </Card>

          {/* Cache Management */}
          <Card>
            <CardHeader className="pb-1 pt-4 px-5">
              <CardTitle className="text-sm font-medium flex items-center gap-2 text-muted-foreground">
                <ShieldCheck className="h-3.5 w-3.5" />
                Cache Management
              </CardTitle>
            </CardHeader>
            <CardContent className="px-5 pb-4">
              {loading ? (
                <div className="space-y-2">
                  {Array.from({ length: 4 }).map((_, i) => <Skeleton key={i} className="h-16 rounded-lg" />)}
                </div>
              ) : (
                <div className="space-y-2">
                  {CACHE_ITEMS.map(item => (
                    <CacheButton
                      key={item.type}
                      {...item}
                      onClear={handleClearCache}
                    />
                  ))}
                </div>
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
                  Reports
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

      </div>
    </AdminLayout>
  );
}
