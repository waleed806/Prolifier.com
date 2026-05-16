import { useState, useEffect, useCallback } from "react";
import { AdminLayout } from "./AdminLayout";
import { Card, CardContent } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Skeleton } from "@/components/ui/skeleton";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Input } from "@/components/ui/input";
import { ChevronLeft, ChevronRight, Search, X, Download, RefreshCw } from "lucide-react";
import { useToast } from "@/hooks/use-toast";
import { apiGet } from "@/api/client";
import { cn } from "@/lib/utils";

interface Activity {
  id: string; action: string; reason: string | null; created_at: string;
  admin: { name: string } | null;
  target: { name: string } | null;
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

const actionColors: Record<string, string> = {
  banned:               "bg-red-500/15 text-red-500 border-red-500/20",
  suspended:            "bg-amber-500/15 text-amber-600 border-amber-500/20",
  active:               "bg-emerald-500/15 text-emerald-600 border-emerald-500/20",
  force_logout:         "bg-blue-500/15 text-blue-500 border-blue-500/20",
  reset_password:       "bg-violet-500/15 text-violet-500 border-violet-500/20",
  mute_messaging:       "bg-yellow-500/15 text-yellow-600 border-yellow-500/20",
  unmute_messaging:     "bg-emerald-400/15 text-emerald-500 border-emerald-400/20",
  remove_content:       "bg-orange-500/15 text-orange-500 border-orange-500/20",
  clear_cache:          "bg-slate-500/15 text-slate-500 border-slate-500/20",
  update_feature_flags: "bg-purple-500/15 text-purple-500 border-purple-500/20",
};

const actionLabels: Record<string, string> = {
  banned:               "Banned",
  suspended:            "Suspended",
  active:               "Reactivated",
  force_logout:         "Force Logout",
  reset_password:       "Password Reset",
  mute_messaging:       "Muted Messaging",
  unmute_messaging:     "Unmuted Messaging",
  remove_content:       "Removed Content",
  clear_cache:          "Cleared Cache",
  update_feature_flags: "Updated Flags",
};

const ACTION_TYPES = [
  { value: "banned",               label: "Ban" },
  { value: "suspended",            label: "Suspend" },
  { value: "active",               label: "Reactivate" },
  { value: "force_logout",         label: "Force Logout" },
  { value: "reset_password",       label: "Password Reset" },
  { value: "mute_messaging",       label: "Mute" },
  { value: "remove_content",       label: "Remove Content" },
  { value: "clear_cache",          label: "Clear Cache" },
  { value: "update_feature_flags", label: "Feature Flags" },
];

function exportCSV(logs: Activity[]) {
  const rows = [
    ["Date", "Admin", "Action", "Target", "Reason"].join(","),
    ...logs.map(l => [
      new Date(l.created_at).toISOString(),
      l.admin?.name ?? "Admin",
      actionLabels[l.action] ?? l.action,
      l.target?.name ?? "",
      (l.reason ?? "").replace(/,/g, ";"),
    ].join(",")),
  ];
  const blob = new Blob([rows.join("\n")], { type: "text/csv" });
  const url  = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url; a.download = `admin-activity-${new Date().toISOString().slice(0, 10)}.csv`;
  a.click(); URL.revokeObjectURL(url);
}

export default function AdminActivity() {
  const [logs,    setLogs]    = useState<Activity[]>([]);
  const [total,   setTotal]   = useState(0);
  const [page,    setPage]    = useState(1);
  const [loading, setLoading] = useState(true);

  const [action,  setAction]  = useState("all");
  const [search,  setSearch]  = useState("");
  const [from,    setFrom]    = useState("");
  const [to,      setTo]      = useState("");
  const [searchInput, setSearchInput] = useState("");

  const { toast } = useToast();

  const hasFilters = action !== "all" || search || from || to;

  const fetchActivity = useCallback(async () => {
    setLoading(true);
    try {
      const params = new URLSearchParams({ page: String(page) });
      if (action !== "all") params.set("action", action);
      if (search) params.set("search", search);
      if (from)   params.set("from", from);
      if (to)     params.set("to", to);
      const res = await apiGet<any>(`/api/admin/activity?${params}`);
      setLogs(res.items ?? res.data?.items ?? res.data ?? res);
      setTotal(res.total ?? res.data?.total ?? 0);
    } catch (e: any) {
      toast({ title: "Failed to load activity", description: e.message, variant: "destructive" });
    } finally { setLoading(false); }
  }, [page, action, search, from, to]);

  useEffect(() => { fetchActivity(); }, [fetchActivity]);
  useEffect(() => { setPage(1); }, [action, search, from, to]);

  const clearFilters = () => {
    setAction("all"); setSearch(""); setSearchInput(""); setFrom(""); setTo("");
  };

  const applySearch = () => setSearch(searchInput.trim());

  const totalPages = Math.ceil(total / 50);

  return (
    <AdminLayout>
      <div className="space-y-6">
        <div className="flex items-center justify-between flex-wrap gap-3">
          <div>
            <h1 className="text-2xl font-semibold">Activity Log</h1>
            <p className="text-muted-foreground text-sm mt-1">
              Immutable audit trail of all admin actions
              {total > 0 && <span className="ml-2 text-xs font-mono">({total} records)</span>}
            </p>
          </div>
          <div className="flex items-center gap-2">
            <Button variant="outline" size="sm" className="h-8 gap-1.5 text-xs"
              onClick={() => exportCSV(logs)} disabled={logs.length === 0}>
              <Download className="h-3.5 w-3.5" /> Export CSV
            </Button>
            <Button variant="ghost" size="icon" className="h-8 w-8" onClick={fetchActivity}>
              <RefreshCw className={cn("h-3.5 w-3.5", loading && "animate-spin")} />
            </Button>
          </div>
        </div>

        {/* Filters */}
        <Card>
          <CardContent className="pt-4 pb-3 px-4">
            <div className="flex flex-wrap gap-2 items-end">
              {/* Search */}
              <div className="flex items-center gap-1.5 flex-1 min-w-36">
                <div className="relative flex-1">
                  <Search className="absolute left-2.5 top-1/2 -translate-y-1/2 h-3.5 w-3.5 text-muted-foreground" />
                  <Input
                    value={searchInput}
                    onChange={e => setSearchInput(e.target.value)}
                    onKeyDown={e => e.key === "Enter" && applySearch()}
                    placeholder="Admin or user name…"
                    className="pl-8 h-8 text-xs"
                  />
                </div>
                <Button variant="outline" size="sm" className="h-8 text-xs px-3" onClick={applySearch}>
                  Search
                </Button>
              </div>

              {/* Action type */}
              <Select value={action} onValueChange={setAction}>
                <SelectTrigger className="w-36 h-8 text-xs"><SelectValue placeholder="All actions" /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="all">All actions</SelectItem>
                  {ACTION_TYPES.map(a => <SelectItem key={a.value} value={a.value}>{a.label}</SelectItem>)}
                </SelectContent>
              </Select>

              {/* Date range */}
              <div className="flex items-center gap-1.5">
                <Input type="date" value={from} onChange={e => setFrom(e.target.value)} className="h-8 text-xs w-36" />
                <span className="text-xs text-muted-foreground">to</span>
                <Input type="date" value={to}   onChange={e => setTo(e.target.value)}   className="h-8 text-xs w-36" />
              </div>

              {hasFilters && (
                <Button variant="ghost" size="sm" className="h-8 text-xs gap-1.5 text-muted-foreground" onClick={clearFilters}>
                  <X className="h-3.5 w-3.5" /> Clear
                </Button>
              )}
            </div>

            {hasFilters && (
              <div className="flex flex-wrap gap-1.5 mt-2 pt-2 border-t border-border/40">
                {action !== "all" && <Badge variant="secondary" className="text-xs h-5">{ACTION_TYPES.find(a => a.value === action)?.label}</Badge>}
                {search && <Badge variant="secondary" className="text-xs h-5">Name: {search}</Badge>}
                {from && <Badge variant="secondary" className="text-xs h-5">From: {from}</Badge>}
                {to && <Badge variant="secondary" className="text-xs h-5">To: {to}</Badge>}
              </div>
            )}
          </CardContent>
        </Card>

        {/* Log table */}
        <Card>
          <CardContent className="pt-4">
            {loading ? (
              <div className="space-y-3">{[1,2,3,4,5].map(i => <Skeleton key={i} className="h-12 w-full rounded" />)}</div>
            ) : logs.length === 0 ? (
              <div className="text-center py-12">
                <p className="text-sm text-muted-foreground">
                  {hasFilters ? "No results match your filters" : "No admin activity recorded yet"}
                </p>
                {hasFilters && (
                  <Button variant="outline" size="sm" className="mt-3 text-xs" onClick={clearFilters}>
                    Clear filters
                  </Button>
                )}
              </div>
            ) : (
              <div className="space-y-0">
                {logs.map(log => (
                  <div key={log.id} className="flex items-center gap-3 py-3 px-1 rounded-md hover:bg-accent/40 transition-colors border-b border-border/30 last:border-0">
                    <Badge
                      variant="outline"
                      className={cn("text-[10px] px-1.5 py-0.5 h-5 shrink-0 capitalize border", actionColors[log.action] || "bg-muted text-muted-foreground border-border")}
                    >
                      {actionLabels[log.action] ?? log.action}
                    </Badge>
                    <div className="flex-1 min-w-0">
                      <p className="text-sm">
                        <span className="font-medium">{log.admin?.name ?? "Admin"}</span>{" "}
                        <span className="text-muted-foreground text-xs">{actionLabels[log.action]?.toLowerCase() ?? log.action}</span>{" "}
                        {log.target && <span className="font-medium">{log.target.name}</span>}
                      </p>
                      {log.reason && <p className="text-[11px] text-muted-foreground truncate max-w-xs">{log.reason}</p>}
                    </div>
                    <div className="text-right shrink-0">
                      <p className="text-xs text-muted-foreground">{timeAgo(log.created_at)}</p>
                      <p className="text-[10px] text-muted-foreground/60">{new Date(log.created_at).toLocaleDateString()}</p>
                    </div>
                  </div>
                ))}
              </div>
            )}

            {totalPages > 1 && (
              <div className="flex items-center justify-between mt-4 pt-4 border-t border-border">
                <span className="text-xs text-muted-foreground">Page {page} of {totalPages} · {total} records</span>
                <div className="flex gap-2">
                  <Button variant="outline" size="sm" onClick={() => setPage(p => p - 1)} disabled={page === 1}>
                    <ChevronLeft className="h-4 w-4" />
                  </Button>
                  <Button variant="outline" size="sm" onClick={() => setPage(p => p + 1)} disabled={page >= totalPages}>
                    <ChevronRight className="h-4 w-4" />
                  </Button>
                </div>
              </div>
            )}
          </CardContent>
        </Card>
      </div>
    </AdminLayout>
  );
}
