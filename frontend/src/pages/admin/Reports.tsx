import { useState, useEffect, useCallback } from "react";
import { AdminLayout } from "./AdminLayout";
import { Card, CardContent } from "@/components/ui/card";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter, DialogDescription } from "@/components/ui/dialog";
import { Skeleton } from "@/components/ui/skeleton";
import { Checkbox } from "@/components/ui/checkbox";
import { Eye, Ban, ShieldOff, ChevronLeft, ChevronRight, AlertTriangle, Trash2, XCircle, ExternalLink, MessageSquare, RefreshCw } from "lucide-react";
import { useToast } from "@/hooks/use-toast";
import { apiGet, apiPatch, apiDelete } from "@/api/client";

interface Report {
  id: string; target_id: string; target_type: string; reason: string;
  details: string | null; status: string; created_at: string;
  subject_user_id: string | null;
  subject_name: string | null;
  reporter: { id: string; name: string } | null;
  content: {
    text: string; author: string; authorId?: string;
    images?: string[]; video?: string | null; avatar?: string | null;
    _table?: string;
  } | null;
}

// A GroupedReport is a Report that may carry sibling message reports from the same user.
interface GroupedReport extends Report {
  _group?: Report[];    // deduplicated by target_id — one entry per unique message, for display
  _rawGroup?: Report[]; // all original reports including dups by target_id, for resolving
}

const typeLabels: Record<string, string> = {
  post: "Post", user: "Profile", profile: "Profile", comment: "Comment",
  message: "Message", group_message: "Community", group: "Community", community: "Community", collab: "Collab",
};
const typeColors: Record<string, string> = {
  post:          "bg-primary/10 text-primary",
  user:          "bg-amber-100 text-amber-700 dark:bg-amber-900/30 dark:text-amber-400",
  profile:       "bg-amber-100 text-amber-700 dark:bg-amber-900/30 dark:text-amber-400",
  comment:       "bg-muted text-muted-foreground",
  message:       "bg-blue-100 text-blue-700 dark:bg-blue-900/30 dark:text-blue-400",
  group_message: "bg-indigo-100 text-indigo-700 dark:bg-indigo-900/30 dark:text-indigo-400",
  group:         "bg-green-100 text-green-700 dark:bg-green-900/30 dark:text-green-400",
  community:     "bg-green-100 text-green-700 dark:bg-green-900/30 dark:text-green-400",
  collab:        "bg-violet-100 text-violet-700 dark:bg-violet-900/30 dark:text-violet-400",
};
const statusColors: Record<string, string> = {
  pending:   "bg-amber-100 text-amber-700",
  actioned:  "bg-emerald-100 text-emerald-700",
  dismissed: "bg-muted text-muted-foreground",
  escalated: "bg-red-100 text-red-700",
};

function contentByLabel(type: string, author: string): string {
  if (type === "user" || type === "profile") return `User: ${author}`;
  return `${typeLabels[type] || type} by ${author}`;
}

type SuspendDuration = "1h" | "24h" | "3d" | "7d" | "30d";
const durationLabels: Record<SuspendDuration, string> = { "1h": "1 Hour", "24h": "24 Hours", "3d": "3 Days", "7d": "7 Days", "30d": "30 Days" };
const durationMs: Record<SuspendDuration, number> = { "1h": 3600000, "24h": 86400000, "3d": 259200000, "7d": 604800000, "30d": 2592000000 };

const DETAILS_LIMIT = 160;
const MSG_TYPES = new Set(["message", "group_message"]);

function isMessageType(t: string) { return MSG_TYPES.has(t); }

/** Group message reports from the same subject user into one row. */
function groupReports(raw: Report[]): GroupedReport[] {
  const result: GroupedReport[] = [];
  // key = subject_user_id + ":" + target_type
  const buckets = new Map<string, Report[]>();

  for (const r of raw) {
    if (isMessageType(r.target_type) && r.subject_user_id) {
      // Use _table to separate DMs ("messages") from group chat ("group_messages")
      // so they are never mixed into the same grouped row
      const subtype = r.content?._table ?? r.target_type;
      const key = `${r.subject_user_id}:${subtype}`;
      const bucket = buckets.get(key);
      if (bucket) { bucket.push(r); }
      else { buckets.set(key, [r]); }
    } else {
      result.push(r);
    }
  }

  for (const [, group] of buckets) {
    group.sort((a, b) => new Date(b.created_at).getTime() - new Date(a.created_at).getTime());

    // Deduplicate by target_id — same message reported by multiple users shows once
    const seen = new Set<string>();
    const deduped = group.filter(r => { if (seen.has(r.target_id)) return false; seen.add(r.target_id); return true; });

    if (deduped.length === 1) {
      result.push({ ...deduped[0], _rawGroup: group.length > 1 ? group : undefined });
    } else {
      result.push({ ...deduped[0], _group: deduped, _rawGroup: group });
    }
  }

  result.sort((a, b) => new Date(b.created_at).getTime() - new Date(a.created_at).getTime());
  return result;
}

function getPageNumbers(cur: number, total: number): (number | "…")[] {
  if (total <= 7) return Array.from({ length: total }, (_, i) => i + 1);
  const pages: (number | "…")[] = [1];
  if (cur > 3) pages.push("…");
  const start = Math.max(2, cur - 1);
  const end   = Math.min(total - 1, cur + 1);
  for (let i = start; i <= end; i++) pages.push(i);
  if (cur < total - 2) pages.push("…");
  if (total > 1) pages.push(total);
  return pages;
}

function AuthorAvatar({ avatar, name }: { avatar: string | null; name: string }) {
  const [failed, setFailed] = useState(false);
  const initials = name?.[0]?.toUpperCase() ?? "?";
  const fallback = (
    <div className="h-8 w-8 rounded-full bg-primary/10 text-primary flex items-center justify-center shrink-0 text-sm font-semibold select-none">
      {initials}
    </div>
  );
  if (!avatar) return fallback;
  if (failed) return fallback;
  return (
    <img src={avatar} alt={name}
      className="h-8 w-8 rounded-full object-cover shrink-0 bg-muted"
      onError={() => setFailed(true)} />
  );
}

function ImagePreview({ src }: { src: string }) {
  const [failed, setFailed] = useState(false);
  if (!src) return null;
  return (
    <div className="rounded-md overflow-hidden border border-border bg-muted">
      {failed ? (
        <a href={src} target="_blank" rel="noreferrer"
          className="flex items-center justify-center py-6 px-3 text-xs text-primary underline underline-offset-2 hover:bg-muted/80 text-center">
          Could not load inline — click to open ↗
        </a>
      ) : (
        <a href={src} target="_blank" rel="noreferrer" className="block">
          <img src={src} alt="reported media"
            className="w-full object-cover max-h-72 block hover:opacity-95 transition-opacity"
            onError={() => setFailed(true)} />
        </a>
      )}
      <div className="px-2 py-1 border-t border-border/50 bg-background/50">
        <a href={src} target="_blank" rel="noreferrer"
          className="text-[10px] text-muted-foreground hover:text-primary truncate block">
          Open full size ↗
        </a>
      </div>
    </div>
  );
}

/** Single message bubble — used for both single and grouped message reports. */
function MessageBubble({
  report, index, selectable, selected, onToggle,
}: {
  report: Report; index: number;
  selectable?: boolean; selected?: boolean; onToggle?: (id: string) => void;
}) {
  const msg = report.content;
  const showAuthor = !selectable; // grouped mode shows "Message N" header; single mode shows author
  return (
    <div
      className={`rounded-lg border bg-muted/40 overflow-hidden transition-colors ${
        selected ? "border-destructive/50 bg-destructive/5" : "border-border"
      }`}
    >
      {/* Header row */}
      <div className="flex items-center gap-2 px-3 pt-2.5 pb-1.5 border-b border-border/50">
        {selectable && (
          <Checkbox
            checked={!!selected}
            onCheckedChange={() => onToggle?.(report.id)}
            className="h-3.5 w-3.5"
            aria-label={`Select message ${index + 1}`}
          />
        )}
        {showAuthor && msg ? (
          <>
            <AuthorAvatar avatar={msg.avatar ?? null} name={msg.author} />
            <span className="text-sm font-semibold">{msg.author}</span>
          </>
        ) : (
          <span className="text-[10px] font-semibold text-muted-foreground uppercase tracking-wide">
            Message {index + 1}
          </span>
        )}
        {report.reason && (
          <Badge variant="outline" className="text-[10px] py-0 h-4 capitalize ml-auto">
            {report.reason.replace(/_/g, " ")}
          </Badge>
        )}
      </div>

      {/* Body */}
      {msg ? (
        <div className="pt-2">
          {msg.text && (
            <p className="text-sm px-3 pb-2 whitespace-pre-wrap break-words">{msg.text}</p>
          )}
          {Array.isArray(msg.images) && msg.images.length > 0 && (
            <div className={`grid gap-2 px-3 pb-3 ${msg.images.length > 1 ? "grid-cols-2" : "grid-cols-1"}`}>
              {msg.images.map((src, i) => <ImagePreview key={i} src={src} />)}
            </div>
          )}
          {msg.video && (
            <div className="px-3 pb-3">
              <video src={msg.video} controls className="w-full rounded-md max-h-48" />
            </div>
          )}
        </div>
      ) : (
        <p className="text-sm px-3 py-2 text-muted-foreground italic">Content unavailable</p>
      )}

      {/* Reporter note — only shown in grouped mode */}
      {selectable && report.details && (
        <p className="text-[11px] text-muted-foreground px-3 pb-2 border-t border-border/40 pt-1.5">
          Reporter note: {report.details}
        </p>
      )}
    </div>
  );
}

export default function AdminReports() {
  const [reports, setReports]           = useState<GroupedReport[]>([]);
  const [total, setTotal]               = useState(0);
  const [page, setPage]                 = useState(1);
  const [statusFilter, setStatusFilter] = useState("pending");
  const [loading, setLoading]           = useState(true);

  const [reviewing, setReviewing]             = useState<GroupedReport | null>(null);
  const [detailsExpanded, setDetailsExpanded] = useState(false);
  const [confirmRemove, setConfirmRemove]     = useState(false);
  const [removingContent, setRemovingContent] = useState(false);
  const [selectedGroupIds, setSelectedGroupIds] = useState<Set<string>>(new Set());

  const [banTarget, setBanTarget]   = useState<{ reportIds: string[]; userId: string; name: string } | null>(null);
  const [banReason, setBanReason]   = useState("");
  const [banning, setBanning]       = useState(false);

  const [suspendTarget, setSuspendTarget]     = useState<{ reportIds: string[]; userId: string; name: string } | null>(null);
  const [suspendDuration, setSuspendDuration] = useState<SuspendDuration>("24h");
  const [suspending, setSuspending]           = useState(false);

  const { toast } = useToast();

  const fetchReports = useCallback(async () => {
    setLoading(true);
    try {
      const res = await apiGet<any>(`/api/admin/reports?status=${statusFilter}&page=${page}`);
      const raw: Report[] = res.items ?? res.data ?? res ?? [];
      setReports(groupReports(raw));
      setTotal(res.total ?? 0);
    } catch (e: any) {
      toast({ title: "Failed to load reports", description: e.message, variant: "destructive" });
    } finally { setLoading(false); }
  }, [statusFilter, page]);

  useEffect(() => { fetchReports(); }, [fetchReports]);
  useEffect(() => { setPage(1); }, [statusFilter]);

  /** IDs of all individual reports represented by a GroupedReport row (includes dups). */
  const allIds = (r: GroupedReport) => r._rawGroup ? r._rawGroup.map(g => g.id) : r._group ? r._group.map(g => g.id) : [r.id];

  const markResolved = (repId: string, resolution: string) => {
    if (statusFilter !== "all") {
      setReports(prev => prev.filter(r => r.id !== repId));
      setTotal(t => Math.max(0, t - 1));
    } else {
      setReports(prev => prev.map(r => r.id === repId ? { ...r, status: resolution } : r));
    }
    setReviewing(null);
  };

  /** Resolve one or many report IDs, then mark the representative resolved. */
  const resolveAll = async (rep: GroupedReport, resolution: "dismissed" | "actioned") => {
    const ids = allIds(rep);
    try {
      await Promise.all(ids.map(id => apiPatch(`/api/admin/reports/${id}/resolve`, { resolution })));
      markResolved(rep.id, resolution);
      toast({ title: resolution === "actioned" ? "Report actioned" : "Report dismissed" });
    } catch (e: any) {
      toast({ title: "Failed", description: e.message, variant: "destructive" });
    }
  };

  const resolveTable = (report: Report) => {
    const fallback: Record<string, string> = {
      post: "posts", comment: "comments", collab: "collabs",
      group_message: "group_messages", message: "messages",
    };
    return report.content?._table ?? fallback[report.target_type];
  };

  const removeContent = async (report: GroupedReport) => {
    setRemovingContent(true);
    try {
      const table = resolveTable(report);
      if (table) await apiDelete(`/api/admin/content/${table}/${report.target_id}`);
      await apiPatch(`/api/admin/reports/${report.id}/resolve`, { resolution: "actioned" });
      markResolved(report.id, "actioned");
      toast({ title: "Content removed", description: "User has been notified." });
    } catch (e: any) {
      toast({ title: "Failed to remove content", description: e.message, variant: "destructive" });
    } finally {
      setRemovingContent(false);
      setConfirmRemove(false);
    }
  };

  const banUser = async () => {
    if (!banTarget || !banReason.trim()) return;
    setBanning(true);
    try {
      await apiPatch(`/api/admin/users/${banTarget.userId}/status`, { status: "banned", reason: banReason.trim() });
      await Promise.all(banTarget.reportIds.map(id => apiPatch(`/api/admin/reports/${id}/resolve`, { resolution: "actioned" })));
      // Remove from list — find by first id
      markResolved(banTarget.reportIds[0], "actioned");
      setBanTarget(null); setBanReason("");
      toast({ title: "User banned", variant: "destructive" });
    } catch (e: any) {
      toast({ title: "Failed to ban", description: e.message, variant: "destructive" });
    } finally { setBanning(false); }
  };

  const suspendUser = async () => {
    if (!suspendTarget) return;
    setSuspending(true);
    try {
      const durationDays = durationMs[suspendDuration] / 86400000;
      await apiPatch(`/api/admin/users/${suspendTarget.userId}/status`, { status: "suspended", durationDays });
      await Promise.all(suspendTarget.reportIds.map(id => apiPatch(`/api/admin/reports/${id}/resolve`, { resolution: "actioned" })));
      markResolved(suspendTarget.reportIds[0], "actioned");
      setSuspendTarget(null);
      toast({ title: "User suspended" });
    } catch (e: any) {
      toast({ title: "Failed to suspend", description: e.message, variant: "destructive" });
    } finally { setSuspending(false); }
  };

  const getSubjectName = (r: GroupedReport) => r.subject_name ?? r.content?.author ?? "User";

  const openReview = (r: GroupedReport) => {
    setDetailsExpanded(false);
    setConfirmRemove(false);
    setSelectedGroupIds(new Set());
    setReviewing(r);
  };

  const toggleGroupMsg = (reportId: string) => {
    setSelectedGroupIds(prev => {
      const next = new Set(prev);
      if (next.has(reportId)) next.delete(reportId); else next.add(reportId);
      return next;
    });
  };

  const toggleAllGroupMsgs = (group: Report[]) => {
    setSelectedGroupIds(prev =>
      prev.size === group.length ? new Set() : new Set(group.map(g => g.id))
    );
  };

  /** Remove only the selected messages from a grouped report. */
  const removeSelectedMessages = async (report: GroupedReport) => {
    if (selectedGroupIds.size === 0) return;
    setRemovingContent(true);
    const group = report._group ?? [report];
    const toRemove = group.filter(r => selectedGroupIds.has(r.id));
    // Collect target_ids being removed so we can resolve ALL raw reports for those targets
    const removedTargetIds = new Set(toRemove.map(r => r.target_id));
    const rawGroup = report._rawGroup ?? group;
    try {
      await Promise.all(toRemove.map(async r => {
        const table = resolveTable(r);
        if (table) await apiDelete(`/api/admin/content/${table}/${r.target_id}`);
      }));
      // Resolve all raw report records whose target was removed (incl. duplicate reports)
      const rawToResolve = rawGroup.filter(r => removedTargetIds.has(r.target_id));
      await Promise.all(rawToResolve.map(r => apiPatch(`/api/admin/reports/${r.id}/resolve`, { resolution: "actioned" })));

      const remaining = group.filter(r => !selectedGroupIds.has(r.id));
      if (remaining.length === 0) {
        markResolved(report.id, "actioned");
      } else {
        const rawRemaining = rawGroup.filter(r => !removedTargetIds.has(r.target_id));
        const next: GroupedReport = remaining.length === 1
          ? { ...remaining[0], _rawGroup: rawRemaining.length > 1 ? rawRemaining : undefined }
          : { ...remaining[0], _group: remaining, _rawGroup: rawRemaining };
        setReports(prev => prev.map(r => r.id === report.id ? next : r));
        setReviewing(next);
      }
      setSelectedGroupIds(new Set());
      setConfirmRemove(false);
      toast({
        title: `${toRemove.length} message${toRemove.length > 1 ? "s" : ""} removed`,
        description: "User has been notified.",
      });
    } catch (e: any) {
      toast({ title: "Failed to remove", description: e.message, variant: "destructive" });
    } finally {
      setRemovingContent(false);
    }
  };

  /** Profile URL: for user/profile reports use target_id, for content reports use subject_user_id. */
  const profileId = (r: GroupedReport) =>
    (r.target_type === "user" || r.target_type === "profile") ? r.target_id : r.subject_user_id;

  const totalPages = Math.ceil(total / 25);
  const isGrouped = (r: GroupedReport) => !!(r._group && r._group.length > 1);

  return (
    <AdminLayout>
      <div className="space-y-6">
        <div className="flex items-center justify-between flex-wrap gap-3">
          <div>
            <h1 className="text-2xl font-semibold">Reports</h1>
            <p className="text-muted-foreground text-sm mt-1">Review and resolve user reports</p>
          </div>
          <div className="flex items-center gap-2">
            <span className="text-xs text-muted-foreground whitespace-nowrap">{total} report{total !== 1 ? "s" : ""}</span>
            <Button variant="ghost" size="icon" className="h-8 w-8 shrink-0" onClick={fetchReports} title="Refresh">
              <RefreshCw className={`h-4 w-4 ${loading ? "animate-spin" : ""}`} />
            </Button>
            <Select value={statusFilter} onValueChange={setStatusFilter}>
              <SelectTrigger className="w-40"><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value="pending">Pending</SelectItem>
                <SelectItem value="actioned">Actioned</SelectItem>
                <SelectItem value="dismissed">Dismissed</SelectItem>
              </SelectContent>
            </Select>
          </div>
        </div>

        <Card>
          <CardContent className="pt-6">
            {loading ? (
              <div className="space-y-3">{[1,2,3,4].map(i => <Skeleton key={i} className="h-12 w-full rounded" />)}</div>
            ) : (
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Type</TableHead>
                    <TableHead>Subject</TableHead>
                    <TableHead>Reason</TableHead>
                    <TableHead>Reported By</TableHead>
                    <TableHead>Status</TableHead>
                    <TableHead>Date</TableHead>
                    <TableHead className="w-20 text-right">Action</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {reports.length === 0 ? (
                    <TableRow>
                      <TableCell colSpan={7} className="text-center text-muted-foreground py-8">No reports found</TableCell>
                    </TableRow>
                  ) : reports.map(r => (
                    <TableRow key={r.id}>
                      <TableCell>
                        <div className="flex items-center gap-1.5">
                          <Badge variant="outline" className={`capitalize text-xs ${typeColors[r.content?._table === "group_messages" ? "group_message" : r.target_type] || typeColors[r.target_type] || "bg-muted text-muted-foreground"}`}>
                            {r.content?._table === "group_messages" ? "Community" : typeLabels[r.target_type] || r.target_type || "—"}
                          </Badge>
                          {isGrouped(r) && (
                            <Badge variant="secondary" className="text-[10px] px-1.5 py-0 h-4 gap-0.5 flex items-center">
                              <MessageSquare className="h-2.5 w-2.5" />
                              {r._group!.length}
                            </Badge>
                          )}
                        </div>
                      </TableCell>
                      <TableCell className="text-sm text-muted-foreground max-w-[140px] truncate">
                        {r.subject_name ?? r.content?.author ?? "—"}
                      </TableCell>
                      <TableCell className="text-sm font-medium capitalize">
                        {isGrouped(r)
                          ? (() => {
                              const reasons = [...new Set((r._rawGroup ?? r._group!).map(g => g.reason?.replace(/_/g, " ")).filter(Boolean))];
                              return reasons.length ? reasons.join(", ") : "—";
                            })()
                          : r.reason?.replace(/_/g, " ") || "—"}
                      </TableCell>
                      <TableCell className="text-sm text-muted-foreground">
                        {isGrouped(r)
                          ? (() => {
                              const src = r._rawGroup ?? r._group!;
                              const unique = [...new Set(src.map(g => g.reporter?.name ?? "Unknown"))];
                              return unique.length === 1 ? unique[0] : `${unique.length} reporters`;
                            })()
                          : r.reporter?.name ?? "Unknown"}
                      </TableCell>
                      <TableCell>
                        <Badge variant="outline" className={`capitalize text-xs ${statusColors[r.status] || ""}`}>{r.status}</Badge>
                      </TableCell>
                      <TableCell className="text-sm text-muted-foreground">{new Date(r.created_at).toLocaleDateString()}</TableCell>
                      <TableCell className="text-right">
                        <Button variant="outline" size="sm" onClick={() => openReview(r)} className="h-7 text-xs px-3">
                          <Eye className="mr-1.5 h-3 w-3" /> Review
                        </Button>
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            )}
            {!loading && totalPages > 1 && (
              <div className="flex items-center justify-center gap-1 mt-4 pt-4 border-t border-border">
                <Button variant="outline" size="icon" className="h-8 w-8"
                  onClick={() => setPage(p => p - 1)} disabled={page === 1}>
                  <ChevronLeft className="h-4 w-4" />
                </Button>
                {getPageNumbers(page, totalPages).map((p, i) =>
                  p === "…" ? (
                    <span key={`e${i}`} className="text-muted-foreground px-1 text-sm select-none">…</span>
                  ) : (
                    <Button key={p} variant={page === p ? "default" : "outline"} size="icon"
                      className="h-8 w-8 text-xs" onClick={() => setPage(p as number)}>
                      {p}
                    </Button>
                  )
                )}
                <Button variant="outline" size="icon" className="h-8 w-8"
                  onClick={() => setPage(p => p + 1)} disabled={page >= totalPages}>
                  <ChevronRight className="h-4 w-4" />
                </Button>
              </div>
            )}
          </CardContent>
        </Card>
      </div>

      {/* ── Review Dialog ───────────────────────────────────────── */}
      <Dialog open={!!reviewing} onOpenChange={open => !open && setReviewing(null)}>
        <DialogContent className="max-w-xl max-h-[90vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <Eye className="h-4 w-4" />
              {reviewing && isGrouped(reviewing)
                ? `${reviewing._group!.length} Messages — ${getSubjectName(reviewing)}`
                : "Review Report"}
            </DialogTitle>
          </DialogHeader>
          {reviewing && (
            <div className="space-y-4 py-1">

              {/* Meta grid */}
              <div className="grid grid-cols-2 gap-3 text-sm">
                <div>
                  <p className="text-xs text-muted-foreground mb-1">Type</p>
                  <div className="flex items-center gap-1.5">
                    <Badge variant="outline" className={`capitalize text-xs ${typeColors[reviewing.content?._table === "group_messages" ? "group_message" : reviewing.target_type] || typeColors[reviewing.target_type] || ""}`}>
                      {reviewing.content?._table === "group_messages" ? "Community" : typeLabels[reviewing.target_type] || reviewing.target_type || "—"}
                    </Badge>
                    {isGrouped(reviewing) && (
                      <Badge variant="secondary" className="text-[10px]">
                        {reviewing._group!.length} msgs
                      </Badge>
                    )}
                  </div>
                </div>
                <div>
                  <p className="text-xs text-muted-foreground mb-1">
                    {isGrouped(reviewing)
                      ? ([...new Set((reviewing._rawGroup ?? reviewing._group!).map(g => g.reporter?.name))].length > 1 ? "Reporters" : "Reported By")
                      : "Reported By"}
                  </p>
                  {isGrouped(reviewing) ? (
                    <p className="text-sm">
                      {[...new Set((reviewing._rawGroup ?? reviewing._group!).map(g => g.reporter?.name ?? "Unknown"))].join(", ")}
                    </p>
                  ) : (
                    <p className="font-medium text-sm">{reviewing.reporter?.name ?? "Unknown"}</p>
                  )}
                </div>
                <div>
                  <p className="text-xs text-muted-foreground mb-1">Reason</p>
                  <p className="text-sm font-medium capitalize">
                    {isGrouped(reviewing)
                      ? [...new Set((reviewing._rawGroup ?? reviewing._group!).map(g => g.reason?.replace(/_/g, " ")).filter(Boolean))].join(", ") || "—"
                      : reviewing.reason?.replace(/_/g, " ") || "—"}
                  </p>
                </div>
                <div>
                  <p className="text-xs text-muted-foreground mb-1">Date</p>
                  <p className="text-sm">{new Date(reviewing.created_at).toLocaleDateString()}</p>
                </div>
              </div>

              {/* Details — only for non-grouped */}
              {!isGrouped(reviewing) && reviewing.details && (
                <div>
                  <p className="text-xs text-muted-foreground mb-1">Details</p>
                  <div className="text-sm bg-muted rounded-md p-3 overflow-hidden">
                    {detailsExpanded ? (
                      <div className="max-h-40 overflow-y-auto overflow-x-hidden">
                        <p className="break-all whitespace-pre-wrap">{reviewing.details}</p>
                      </div>
                    ) : (
                      <p className="break-all whitespace-pre-wrap">
                        {reviewing.details.length <= DETAILS_LIMIT
                          ? reviewing.details
                          : reviewing.details.slice(0, DETAILS_LIMIT) + "…"}
                      </p>
                    )}
                    {reviewing.details.length > DETAILS_LIMIT && (
                      <button className="mt-1.5 text-primary text-xs font-medium hover:underline flex items-center gap-1"
                        onClick={() => setDetailsExpanded(v => !v)}>
                        {detailsExpanded ? "▲ Show less" : "▼ Read more"}
                      </button>
                    )}
                  </div>
                </div>
              )}

              {/* Grouped message list with checkboxes */}
              {isGrouped(reviewing) && (
                <div className="space-y-2">
                  <div className="flex items-center justify-between">
                    <p className="text-xs text-muted-foreground font-medium uppercase tracking-wide">
                      Reported Messages ({reviewing._group!.length})
                    </p>
                    <button
                      className="text-xs text-primary hover:underline"
                      onClick={() => toggleAllGroupMsgs(reviewing._group!)}
                    >
                      {selectedGroupIds.size === reviewing._group!.length ? "Deselect all" : "Select all"}
                    </button>
                  </div>
                  <div className="space-y-2 max-h-72 overflow-y-auto pr-1">
                    {reviewing._group!.map((r, i) => (
                      <MessageBubble
                        key={r.id} report={r} index={i}
                        selectable selected={selectedGroupIds.has(r.id)}
                        onToggle={toggleGroupMsg}
                      />
                    ))}
                  </div>
                  {selectedGroupIds.size > 0 && (
                    <p className="text-xs text-muted-foreground">
                      {selectedGroupIds.size} message{selectedGroupIds.size > 1 ? "s" : ""} selected
                    </p>
                  )}
                </div>
              )}

              {/* Single content preview — for non-grouped non-user reports */}
              {!isGrouped(reviewing) && reviewing.content && (
                <div>
                  <p className="text-xs text-muted-foreground mb-2">
                    {contentByLabel(reviewing.target_type, reviewing.content.author)}
                  </p>

                  {/* Message types: reuse MessageBubble for consistent look */}
                  {(reviewing.target_type === "message" || reviewing.target_type === "group_message") ? (
                    <MessageBubble report={reviewing} index={0} />
                  ) : (
                    /* Other content types: generic card */
                    <div className="rounded-lg border border-border bg-muted/40 overflow-hidden">
                      <div className="flex items-center gap-2 p-3 pb-2">
                        <AuthorAvatar avatar={reviewing.content.avatar ?? null} name={reviewing.content.author} />
                        <span className="text-sm font-medium">{reviewing.content.author}</span>
                      </div>
                      {reviewing.content.text && !(reviewing.target_type === "user" || reviewing.target_type === "profile") && (
                        <p className="text-sm px-3 pb-3 whitespace-pre-wrap break-words">{reviewing.content.text}</p>
                      )}
                      {Array.isArray(reviewing.content.images) && reviewing.content.images.length > 0 && (
                        <div className={`grid gap-2 px-3 pb-3 ${reviewing.content.images.length > 1 ? "grid-cols-2" : "grid-cols-1"}`}>
                          {reviewing.content.images.map((src, i) => <ImagePreview key={i} src={src} />)}
                        </div>
                      )}
                      {reviewing.content.video && (
                        <div className="px-3 pb-3">
                          <video src={reviewing.content.video} controls className="w-full rounded-md max-h-64" />
                        </div>
                      )}
                    </div>
                  )}
                </div>
              )}

              {/* Action buttons */}
              <div className="border-t border-border pt-4">
                <p className="text-xs text-muted-foreground font-medium uppercase tracking-wide mb-3">Actions</p>

                {/* Inline confirm for single content remove */}
                {!isGrouped(reviewing) && confirmRemove && (
                  <div className="mb-3 flex items-center gap-2 rounded-md border border-destructive/30 bg-destructive/5 px-3 py-2 text-sm">
                    <span className="flex-1 text-destructive font-medium">Remove this content permanently?</span>
                    <Button size="sm" variant="destructive" className="h-7 px-3 text-xs"
                      disabled={removingContent}
                      onClick={() => removeContent(reviewing)}>
                      {removingContent ? "Removing…" : "Confirm"}
                    </Button>
                    <Button size="sm" variant="outline" className="h-7 px-3 text-xs"
                      disabled={removingContent}
                      onClick={() => setConfirmRemove(false)}>
                      Cancel
                    </Button>
                  </div>
                )}

                {/* Inline confirm for grouped message remove */}
                {isGrouped(reviewing) && confirmRemove && selectedGroupIds.size > 0 && (
                  <div className="mb-3 flex items-center gap-2 rounded-md border border-destructive/30 bg-destructive/5 px-3 py-2 text-sm">
                    <span className="flex-1 text-destructive font-medium">
                      Remove {selectedGroupIds.size} message{selectedGroupIds.size > 1 ? "s" : ""} permanently?
                    </span>
                    <Button size="sm" variant="destructive" className="h-7 px-3 text-xs"
                      disabled={removingContent}
                      onClick={() => removeSelectedMessages(reviewing)}>
                      {removingContent ? "Removing…" : "Confirm"}
                    </Button>
                    <Button size="sm" variant="outline" className="h-7 px-3 text-xs"
                      disabled={removingContent}
                      onClick={() => setConfirmRemove(false)}>
                      Cancel
                    </Button>
                  </div>
                )}

                <div className="flex flex-wrap gap-2">
                  {/* Remove content — single reports */}
                  {!isGrouped(reviewing) &&
                    (reviewing.target_type === "post" || reviewing.target_type === "comment" ||
                     reviewing.target_type === "collab" || reviewing.target_type === "group_message" ||
                     reviewing.target_type === "message") && !confirmRemove && (
                    <Button size="sm" variant="outline" className="text-destructive border-destructive/30 hover:bg-destructive/10"
                      onClick={() => setConfirmRemove(true)}>
                      <Trash2 className="mr-1.5 h-3.5 w-3.5" /> Remove Content
                    </Button>
                  )}

                  {/* Remove selected messages — grouped reports */}
                  {isGrouped(reviewing) && !confirmRemove && (
                    <Button
                      size="sm" variant="outline"
                      className={`border-destructive/30 hover:bg-destructive/10 ${
                        selectedGroupIds.size > 0 ? "text-destructive" : "text-muted-foreground opacity-60 cursor-not-allowed"
                      }`}
                      disabled={selectedGroupIds.size === 0}
                      onClick={() => setConfirmRemove(true)}
                    >
                      <Trash2 className="mr-1.5 h-3.5 w-3.5" />
                      {selectedGroupIds.size > 0
                        ? `Remove Selected (${selectedGroupIds.size})`
                        : "Select Messages to Remove"}
                    </Button>
                  )}

                  {/* Visit Profile — available for all report types */}
                  {profileId(reviewing) && (
                    <Button size="sm" variant="outline" className="text-primary border-primary/30 hover:bg-primary/10"
                      onClick={() => window.open(`/profile/${profileId(reviewing)}`, "_blank")}>
                      <ExternalLink className="mr-1.5 h-3.5 w-3.5" /> Visit Profile
                    </Button>
                  )}

                  {/* Suspend + Ban — always shown when there is a subject user */}
                  {reviewing.subject_user_id && (
                    <>
                      <Button size="sm" variant="outline" className="text-amber-600 border-amber-300 hover:bg-amber-50 dark:hover:bg-amber-950/30"
                        onClick={() => {
                          const ids = allIds(reviewing);
                          setReviewing(null);
                          setSuspendTarget({ reportIds: ids, userId: reviewing.subject_user_id!, name: getSubjectName(reviewing) });
                        }}>
                        <ShieldOff className="mr-1.5 h-3.5 w-3.5" /> Suspend User
                      </Button>
                      <Button size="sm" variant="outline" className="text-destructive border-destructive/30 hover:bg-destructive/10"
                        onClick={() => {
                          const ids = allIds(reviewing);
                          setReviewing(null);
                          setBanTarget({ reportIds: ids, userId: reviewing.subject_user_id!, name: getSubjectName(reviewing) });
                        }}>
                        <Ban className="mr-1.5 h-3.5 w-3.5" /> Ban User
                      </Button>
                    </>
                  )}

                  <Button size="sm" variant="outline" className="text-muted-foreground border-border hover:bg-muted"
                    onClick={() => resolveAll(reviewing, "dismissed")}>
                    <XCircle className="mr-1.5 h-3.5 w-3.5" /> Dismiss
                  </Button>
                </div>
              </div>
            </div>
          )}
        </DialogContent>
      </Dialog>

      {/* ── Suspend Dialog ──────────────────────────────────────── */}
      <Dialog open={!!suspendTarget} onOpenChange={open => !open && setSuspendTarget(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2"><ShieldOff className="h-5 w-5 text-amber-500" /> Suspend {suspendTarget?.name}</DialogTitle>
            <DialogDescription>Suspended users cannot post or interact with content.</DialogDescription>
          </DialogHeader>
          <div className="space-y-3 py-2">
            <Label>Duration</Label>
            <Select value={suspendDuration} onValueChange={v => setSuspendDuration(v as SuspendDuration)}>
              <SelectTrigger><SelectValue /></SelectTrigger>
              <SelectContent>{Object.entries(durationLabels).map(([k, v]) => <SelectItem key={k} value={k}>{v}</SelectItem>)}</SelectContent>
            </Select>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setSuspendTarget(null)}>Cancel</Button>
            <Button className="bg-amber-500 hover:bg-amber-600 text-white" onClick={suspendUser} disabled={suspending}>
              {suspending ? "Suspending…" : "Suspend"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* ── Ban Dialog ──────────────────────────────────────────── */}
      <Dialog open={!!banTarget} onOpenChange={open => !open && setBanTarget(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2"><Ban className="h-5 w-5 text-destructive" /> Ban {banTarget?.name}</DialogTitle>
            <DialogDescription>Banned users cannot log in. This can be reversed by an admin.</DialogDescription>
          </DialogHeader>
          <div className="space-y-3 py-2">
            <div className="space-y-2">
              <Label>Reason <span className="text-destructive">*</span></Label>
              <Textarea placeholder="Reason for banning..." value={banReason} onChange={e => setBanReason(e.target.value)} rows={3} />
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
    </AdminLayout>
  );
}
