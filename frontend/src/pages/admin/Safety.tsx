import { useState, useEffect, useCallback } from "react";
import { useNavigate } from "react-router-dom";
import { AdminLayout } from "./AdminLayout";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { useToast } from "@/hooks/use-toast";
import { apiGet } from "@/api/client";
import {
  AreaChart, Area, BarChart, Bar, XAxis, YAxis, CartesianGrid,
  Tooltip, ResponsiveContainer,
} from "recharts";
import {
  Shield, AlertTriangle, RefreshCw, UserSearch, Flag, CheckCircle2,
  TrendingUp, BarChart2,
} from "lucide-react";
import { cn } from "@/lib/utils";

interface SafetyAnalytics {
  reportsPerDay: { date: string; count: number }[];
  actionsPerDay: { date: string; count: number }[];
  topReasons: { reason: string; count: number }[];
  totals: { reports: number; actioned: number; dismissed: number };
  actionRate: number;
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

function timeAgo(iso: string) {
  const diff = Date.now() - new Date(iso).getTime();
  const mins = Math.floor(diff / 60000);
  if (mins < 1) return "just now";
  if (mins < 60) return `${mins}m ago`;
  const hrs = Math.floor(mins / 60);
  if (hrs < 24) return `${hrs}h ago`;
  return `${Math.floor(hrs / 24)}d ago`;
}

function ChartTooltip({ active, payload, label }: any) {
  if (!active || !payload?.length) return null;
  return (
    <div className="rounded-lg border border-border bg-popover px-3 py-2 text-xs shadow-md">
      <p className="text-muted-foreground mb-0.5">{label}</p>
      <p className="font-semibold">{payload[0].value} {payload[0].name}</p>
    </div>
  );
}

export default function AdminSafety() {
  const navigate = useNavigate();
  const { toast } = useToast();

  const [analytics,  setAnalytics]  = useState<SafetyAnalytics | null>(null);
  const [signals,    setSignals]    = useState<SuspiciousSignal[]>([]);
  const [loading,    setLoading]    = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [days,       setDays]       = useState(7);

  const fetchData = useCallback(async (showSpinner = false) => {
    if (showSpinner) setRefreshing(true);
    try {
      const [analyticsRes, signalsRes] = await Promise.all([
        apiGet<any>(`/api/admin/safety-analytics?days=${days}`),
        apiGet<any>("/api/admin/suspicious-activity"),
      ]);
      setAnalytics(analyticsRes.data ?? analyticsRes);
      setSignals(signalsRes.signals ?? signalsRes.data?.signals ?? []);
    } catch (e: any) {
      toast({ title: "Failed to load safety data", description: e.message, variant: "destructive" });
    } finally {
      setLoading(false);
      if (showSpinner) setRefreshing(false);
    }
  }, [days]);

  useEffect(() => { fetchData(); }, [fetchData]);

  const criticalCount = signals.filter(s => s.severity === "critical").length;
  const warningCount  = signals.filter(s => s.severity === "warning").length;

  return (
    <AdminLayout>
      <div className="space-y-6">
        {/* Header */}
        <div className="flex items-center justify-between flex-wrap gap-3">
          <div>
            <h1 className="text-2xl font-semibold">Safety Analytics</h1>
            <p className="text-muted-foreground text-sm mt-1">Trust &amp; safety signals and moderation trends</p>
          </div>
          <div className="flex items-center gap-2">
            {/* Day range selector */}
            <div className="flex rounded-md border border-border overflow-hidden">
              {[7, 14, 30].map(d => (
                <button
                  key={d}
                  onClick={() => setDays(d)}
                  className={cn(
                    "px-3 py-1.5 text-xs transition-colors",
                    days === d
                      ? "bg-primary text-primary-foreground"
                      : "text-muted-foreground hover:bg-accent"
                  )}
                >
                  {d}d
                </button>
              ))}
            </div>
            <Button variant="ghost" size="icon" className="h-8 w-8" onClick={() => fetchData(true)} disabled={refreshing}>
              <RefreshCw className={cn("h-3.5 w-3.5", refreshing && "animate-spin")} />
            </Button>
          </div>
        </div>

        {/* Totals */}
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
          {loading ? (
            Array.from({ length: 4 }).map((_, i) => <Skeleton key={i} className="h-20 rounded-xl" />)
          ) : (
            <>
              <Card>
                <CardContent className="p-4">
                  <div className="flex items-start gap-2 mb-2">
                    <Flag className="h-3.5 w-3.5 text-red-500 mt-0.5" />
                    <p className="text-xs text-muted-foreground">Total Reports</p>
                  </div>
                  <p className="text-2xl font-bold tabular-nums">{analytics?.totals.reports ?? 0}</p>
                </CardContent>
              </Card>
              <Card>
                <CardContent className="p-4">
                  <div className="flex items-start gap-2 mb-2">
                    <CheckCircle2 className="h-3.5 w-3.5 text-emerald-500 mt-0.5" />
                    <p className="text-xs text-muted-foreground">Actioned</p>
                  </div>
                  <p className="text-2xl font-bold tabular-nums">{analytics?.totals.actioned ?? 0}</p>
                </CardContent>
              </Card>
              <Card>
                <CardContent className="p-4">
                  <div className="flex items-start gap-2 mb-2">
                    <Shield className="h-3.5 w-3.5 text-muted-foreground mt-0.5" />
                    <p className="text-xs text-muted-foreground">Dismissed</p>
                  </div>
                  <p className="text-2xl font-bold tabular-nums">{analytics?.totals.dismissed ?? 0}</p>
                </CardContent>
              </Card>
              <Card>
                <CardContent className="p-4">
                  <div className="flex items-start gap-2 mb-2">
                    <TrendingUp className="h-3.5 w-3.5 text-violet-500 mt-0.5" />
                    <p className="text-xs text-muted-foreground">Action Rate</p>
                  </div>
                  <p className="text-2xl font-bold tabular-nums">{analytics?.actionRate ?? 0}%</p>
                </CardContent>
              </Card>
            </>
          )}
        </div>

        {/* Suspicious Signals */}
        {!loading && signals.length > 0 && (
          <Card className="border-amber-500/30">
            <CardHeader className="pb-1 pt-4 px-5">
              <CardTitle className="text-sm font-medium flex items-center gap-2 text-amber-500">
                <AlertTriangle className="h-3.5 w-3.5" />
                Live Abuse Signals
                <div className="flex gap-1.5 ml-1">
                  {criticalCount > 0 && (
                    <Badge variant="outline" className="text-red-500 border-red-400 text-[10px] h-4 px-1.5">
                      {criticalCount} critical
                    </Badge>
                  )}
                  {warningCount > 0 && (
                    <Badge variant="outline" className="text-amber-600 border-amber-400 text-[10px] h-4 px-1.5">
                      {warningCount} warning
                    </Badge>
                  )}
                </div>
              </CardTitle>
            </CardHeader>
            <CardContent className="px-5 pb-4">
              <div className="space-y-2">
                {signals.map(sig => (
                  <div
                    key={sig.id}
                    className={cn(
                      "flex items-start gap-3 p-3 rounded-lg border text-sm",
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
                      <div className="flex items-center gap-2 flex-wrap">
                        <p className="font-medium">{sig.description}</p>
                        <Badge
                          variant="outline"
                          className={cn(
                            "text-[9px] h-4 px-1.5",
                            sig.severity === "critical"
                              ? "border-red-400 text-red-500"
                              : "border-amber-400 text-amber-600"
                          )}
                        >
                          {sig.severity.toUpperCase()}
                        </Badge>
                      </div>
                      <p className="text-xs text-muted-foreground mt-0.5">{sig.detail}</p>
                    </div>
                    <div className="flex items-center gap-2 shrink-0">
                      {sig.userId && (
                        <Button
                          variant="ghost" size="sm"
                          className="h-6 text-[10px] px-2 gap-1"
                          onClick={() => navigate(`/admin/investigate/${sig.userId}`)}
                        >
                          <UserSearch className="h-3 w-3" /> Investigate
                        </Button>
                      )}
                      <span className="text-[10px] text-muted-foreground">{timeAgo(sig.detectedAt)}</span>
                    </div>
                  </div>
                ))}
              </div>
            </CardContent>
          </Card>
        )}

        {/* Charts — 2 col */}
        <div className="grid lg:grid-cols-2 gap-5">
          {/* Reports per day */}
          <Card>
            <CardHeader className="pb-1 pt-4 px-5">
              <CardTitle className="text-sm font-medium flex items-center gap-2 text-muted-foreground">
                <Flag className="h-3.5 w-3.5" />
                Reports — Last {days} Days
              </CardTitle>
            </CardHeader>
            <CardContent className="px-2 pb-4">
              {loading ? (
                <Skeleton className="h-44 rounded-lg mx-3" />
              ) : (
                <ResponsiveContainer width="100%" height={176}>
                  <AreaChart data={analytics?.reportsPerDay ?? []} margin={{ top: 8, right: 8, left: -16, bottom: 0 }}>
                    <defs>
                      <linearGradient id="reportGrad" x1="0" y1="0" x2="0" y2="1">
                        <stop offset="5%"  stopColor="#ef4444" stopOpacity={0.25} />
                        <stop offset="95%" stopColor="#ef4444" stopOpacity={0}    />
                      </linearGradient>
                    </defs>
                    <CartesianGrid strokeDasharray="3 3" stroke="hsl(var(--border))" vertical={false} />
                    <XAxis dataKey="date" tick={{ fontSize: 10, fill: "hsl(var(--muted-foreground))" }} axisLine={false} tickLine={false} />
                    <YAxis tick={{ fontSize: 10, fill: "hsl(var(--muted-foreground))" }} axisLine={false} tickLine={false} allowDecimals={false} width={24} />
                    <Tooltip content={<ChartTooltip />} cursor={{ stroke: "hsl(var(--border))", strokeWidth: 1 }} />
                    <Area type="monotone" dataKey="count" name="reports" stroke="#ef4444" strokeWidth={2} fill="url(#reportGrad)"
                      dot={{ r: 3, fill: "#ef4444", strokeWidth: 0 }}
                      activeDot={{ r: 4, fill: "#ef4444", stroke: "hsl(var(--background))", strokeWidth: 2 }}
                    />
                  </AreaChart>
                </ResponsiveContainer>
              )}
            </CardContent>
          </Card>

          {/* Admin actions per day */}
          <Card>
            <CardHeader className="pb-1 pt-4 px-5">
              <CardTitle className="text-sm font-medium flex items-center gap-2 text-muted-foreground">
                <BarChart2 className="h-3.5 w-3.5" />
                Admin Actions — Last {days} Days
              </CardTitle>
            </CardHeader>
            <CardContent className="px-2 pb-4">
              {loading ? (
                <Skeleton className="h-44 rounded-lg mx-3" />
              ) : (
                <ResponsiveContainer width="100%" height={176}>
                  <BarChart data={analytics?.actionsPerDay ?? []} margin={{ top: 8, right: 8, left: -16, bottom: 0 }}>
                    <CartesianGrid strokeDasharray="3 3" stroke="hsl(var(--border))" vertical={false} />
                    <XAxis dataKey="date" tick={{ fontSize: 10, fill: "hsl(var(--muted-foreground))" }} axisLine={false} tickLine={false} />
                    <YAxis tick={{ fontSize: 10, fill: "hsl(var(--muted-foreground))" }} axisLine={false} tickLine={false} allowDecimals={false} width={24} />
                    <Tooltip content={<ChartTooltip />} cursor={{ fill: "hsl(var(--accent))" }} />
                    <Bar dataKey="count" name="actions" fill="#6366f1" radius={[3, 3, 0, 0]} maxBarSize={32} />
                  </BarChart>
                </ResponsiveContainer>
              )}
            </CardContent>
          </Card>
        </div>

        {/* Top report reasons */}
        {!loading && (analytics?.topReasons?.length ?? 0) > 0 && (
          <Card>
            <CardHeader className="pb-1 pt-4 px-5">
              <CardTitle className="text-sm font-medium flex items-center gap-2 text-muted-foreground">
                <Flag className="h-3.5 w-3.5" />
                Top Report Reasons
              </CardTitle>
            </CardHeader>
            <CardContent className="px-5 pb-4">
              <div className="space-y-2.5">
                {analytics!.topReasons.map((r, i) => {
                  const max = analytics!.topReasons[0].count;
                  const pct = Math.round((r.count / max) * 100);
                  return (
                    <div key={i} className="space-y-1">
                      <div className="flex items-center justify-between text-xs">
                        <span className="capitalize text-foreground">{r.reason}</span>
                        <span className="text-muted-foreground tabular-nums">{r.count}</span>
                      </div>
                      <div className="h-1.5 rounded-full bg-muted overflow-hidden">
                        <div
                          className="h-full rounded-full bg-primary transition-all"
                          style={{ width: `${pct}%` }}
                        />
                      </div>
                    </div>
                  );
                })}
              </div>
            </CardContent>
          </Card>
        )}

        {!loading && signals.length === 0 && (
          <Card>
            <CardContent className="py-12 flex flex-col items-center gap-3 text-muted-foreground">
              <CheckCircle2 className="h-10 w-10 text-emerald-500/50" />
              <p className="text-sm">No suspicious activity detected — platform looks healthy</p>
            </CardContent>
          </Card>
        )}
      </div>
    </AdminLayout>
  );
}
