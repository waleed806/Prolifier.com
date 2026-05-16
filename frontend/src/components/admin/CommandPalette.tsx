import { useState, useEffect, useRef, useCallback } from "react";
import { useNavigate } from "react-router-dom";
import { apiGet } from "@/api/client";
import {
  LayoutDashboard, Users, Flag, Activity, MessageSquare, Wrench,
  Search, ArrowRight, ToggleLeft, UserSearch, Clock, Shield,
  BarChart2, Trash2, RefreshCw, Zap,
} from "lucide-react";
import { cn } from "@/lib/utils";

interface CommandItem {
  id: string;
  label: string;
  description?: string;
  icon: any;
  group: string;
  action: () => void;
  keywords?: string;
}

interface UserResult {
  id: string;
  name: string;
  account_status: string;
  avatar?: string;
}

const RECENT_KEY = "admin:cmd:recent";
const MAX_RECENT  = 5;

function saveRecent(label: string) {
  try {
    const prev: string[] = JSON.parse(localStorage.getItem(RECENT_KEY) || "[]");
    const next = [label, ...prev.filter(l => l !== label)].slice(0, MAX_RECENT);
    localStorage.setItem(RECENT_KEY, JSON.stringify(next));
  } catch { /* quota */ }
}
function getRecent(): string[] {
  try { return JSON.parse(localStorage.getItem(RECENT_KEY) || "[]"); }
  catch { return []; }
}

function fuzzyMatch(query: string, target: string): boolean {
  if (!query) return true;
  const q = query.toLowerCase();
  const t = target.toLowerCase();
  if (t.includes(q)) return true;
  let qi = 0;
  for (let ti = 0; ti < t.length && qi < q.length; ti++) {
    if (t[ti] === q[qi]) qi++;
  }
  return qi === q.length;
}

export function CommandPalette({ open, onClose }: { open: boolean; onClose: () => void }) {
  const navigate   = useNavigate();
  const inputRef   = useRef<HTMLInputElement>(null);
  const listRef    = useRef<HTMLDivElement>(null);

  const [query,    setQuery]    = useState("");
  const [users,    setUsers]    = useState<UserResult[]>([]);
  const [loading,  setLoading]  = useState(false);
  const [cursor,   setCursor]   = useState(0);
  const [recent,   setRecent]   = useState<string[]>([]);

  const go = useCallback((path: string, label: string) => {
    saveRecent(label);
    setRecent(getRecent());
    navigate(path);
    onClose();
    setQuery("");
  }, [navigate, onClose]);

  const NAV_COMMANDS: CommandItem[] = [
    { id: "nav-dash",    label: "Dashboard",      description: "Overview & KPIs",     icon: LayoutDashboard, group: "Navigate", action: () => go("/admin",              "Dashboard"),      keywords: "overview kpi stats" },
    { id: "nav-users",   label: "Users",           description: "Manage users",         icon: Users,           group: "Navigate", action: () => go("/admin/users",         "Users"),          keywords: "manage accounts" },
    { id: "nav-reports", label: "Reports",         description: "Moderation queue",     icon: Flag,            group: "Navigate", action: () => go("/admin/reports",       "Reports"),        keywords: "moderation queue flags" },
    { id: "nav-activity",label: "Activity Log",    description: "Audit trail",          icon: Activity,        group: "Navigate", action: () => go("/admin/activity",      "Activity Log"),   keywords: "audit log actions history" },
    { id: "nav-flags",   label: "Feature Flags",   description: "Toggle platform features", icon: ToggleLeft,  group: "Navigate", action: () => go("/admin/feature-flags","Feature Flags"),  keywords: "toggle features enable disable" },
    { id: "nav-maint",   label: "Maintenance",     description: "Site maintenance mode",icon: Wrench,          group: "Navigate", action: () => go("/admin/maintenance",   "Maintenance"),    keywords: "maintenance mode down" },
    { id: "nav-feed",    label: "Feedbacks",       description: "User feedback",        icon: MessageSquare,   group: "Navigate", action: () => go("/admin/feedbacks",     "Feedbacks"),      keywords: "feedback suggestions" },
    { id: "nav-safety",  label: "Safety Analytics",description: "Trust & safety charts",icon: BarChart2,       group: "Navigate", action: () => go("/admin/safety",        "Safety Analytics"),keywords: "analytics charts safety trust" },
  ];

  const ACTION_COMMANDS: CommandItem[] = [
    {
      id: "action-reports", label: "Open pending reports", icon: Flag, group: "Actions",
      description: "Go to moderation queue",
      action: () => go("/admin/reports", "Open pending reports"),
      keywords: "pending reports review",
    },
    {
      id: "action-investigate", label: "Investigate a user", icon: UserSearch, group: "Actions",
      description: "Search by name to investigate",
      action: () => { setQuery(""); inputRef.current?.focus(); },
      keywords: "investigate search user profile",
    },
    {
      id: "action-suspicious", label: "View suspicious activity", icon: Shield, group: "Actions",
      description: "See live abuse signals on dashboard",
      action: () => go("/admin", "View suspicious activity"),
      keywords: "suspicious abuse signals heuristic",
    },
  ];

  const allCommands = [...NAV_COMMANDS, ...ACTION_COMMANDS];

  // Debounced user search
  useEffect(() => {
    if (!query || query.length < 2) { setUsers([]); return; }
    const timer = setTimeout(async () => {
      setLoading(true);
      try {
        const res = await apiGet<any>(`/api/admin/users?search=${encodeURIComponent(query)}&page=1`);
        setUsers((res.items ?? res.data?.items ?? []).slice(0, 5));
      } catch { setUsers([]); }
      finally { setLoading(false); }
    }, 250);
    return () => clearTimeout(timer);
  }, [query]);

  const filteredCommands = query
    ? allCommands.filter(c => fuzzyMatch(query, c.label + " " + (c.keywords || "") + " " + (c.description || "")))
    : allCommands;

  const userItems: CommandItem[] = users.map(u => ({
    id: `user:${u.id}`,
    label: u.name,
    description: `${u.account_status} · Investigate user`,
    icon: UserSearch,
    group: "Users",
    action: () => go(`/admin/investigate/${u.id}`, `Investigate ${u.name}`),
  }));

  const recentCommands: CommandItem[] = !query
    ? recent.flatMap(label => {
        const found = allCommands.find(c => c.label === label);
        return found ? [{ ...found, group: "Recent" }] : [];
      })
    : [];

  const allItems: CommandItem[] = [
    ...recentCommands,
    ...userItems,
    ...filteredCommands.filter(c => !recentCommands.find(r => r.id === c.id)),
  ];

  const groups = Array.from(new Set(allItems.map(i => i.group)));

  const flatItems = allItems;
  const total = flatItems.length;

  useEffect(() => { if (open) { setCursor(0); setQuery(""); setRecent(getRecent()); setTimeout(() => inputRef.current?.focus(), 50); } }, [open]);
  useEffect(() => { setCursor(0); }, [query]);

  const handleKey = (e: React.KeyboardEvent) => {
    if (e.key === "ArrowDown") { e.preventDefault(); setCursor(c => (c + 1) % total); }
    if (e.key === "ArrowUp")   { e.preventDefault(); setCursor(c => (c - 1 + total) % total); }
    if (e.key === "Enter" && flatItems[cursor]) { flatItems[cursor].action(); }
    if (e.key === "Escape") { onClose(); setQuery(""); }
  };

  useEffect(() => {
    const el = listRef.current?.querySelectorAll("[data-item]")[cursor] as HTMLElement;
    el?.scrollIntoView({ block: "nearest" });
  }, [cursor]);

  if (!open) return null;

  let itemIndex = 0;

  return (
    <div
      className="fixed inset-0 z-50 flex items-start justify-center pt-[15vh] px-4"
      onClick={e => { if (e.target === e.currentTarget) { onClose(); setQuery(""); } }}
    >
      {/* Backdrop */}
      <div className="absolute inset-0 bg-background/80 backdrop-blur-sm" />

      {/* Palette */}
      <div className="relative w-full max-w-lg bg-card border border-border rounded-xl shadow-2xl overflow-hidden">

        {/* Search input */}
        <div className="flex items-center gap-3 px-4 py-3 border-b border-border">
          <Search className="h-4 w-4 text-muted-foreground shrink-0" />
          <input
            ref={inputRef}
            value={query}
            onChange={e => setQuery(e.target.value)}
            onKeyDown={handleKey}
            placeholder="Search users, navigate, run commands…"
            className="flex-1 bg-transparent text-sm outline-none placeholder:text-muted-foreground"
          />
          {loading && <RefreshCw className="h-3.5 w-3.5 animate-spin text-muted-foreground shrink-0" />}
          <kbd className="text-[10px] text-muted-foreground border border-border rounded px-1.5 py-0.5 font-mono shrink-0">ESC</kbd>
        </div>

        {/* Results */}
        <div ref={listRef} className="max-h-80 overflow-y-auto py-2">
          {total === 0 ? (
            <p className="text-sm text-muted-foreground text-center py-8">No results for "{query}"</p>
          ) : (
            groups.map(group => {
              const groupItems = flatItems.filter(i => i.group === group);
              return (
                <div key={group}>
                  <p className="text-[10px] font-semibold uppercase tracking-wider text-muted-foreground px-4 pt-2 pb-1">
                    {group === "Recent" && <Clock className="inline h-3 w-3 mr-1" />}
                    {group}
                  </p>
                  {groupItems.map(item => {
                    const idx = itemIndex++;
                    const active = cursor === idx;
                    return (
                      <div
                        key={item.id}
                        data-item
                        onClick={() => item.action()}
                        className={cn(
                          "flex items-center gap-3 px-4 py-2.5 cursor-pointer transition-colors",
                          active ? "bg-accent text-foreground" : "text-muted-foreground hover:bg-accent/50 hover:text-foreground"
                        )}
                      >
                        <div className={cn("p-1 rounded shrink-0", active ? "bg-primary/10 text-primary" : "bg-muted")}>
                          <item.icon className="h-3.5 w-3.5" />
                        </div>
                        <div className="flex-1 min-w-0">
                          <p className="text-sm font-medium text-foreground leading-tight">{item.label}</p>
                          {item.description && (
                            <p className="text-[11px] text-muted-foreground leading-tight truncate">{item.description}</p>
                          )}
                        </div>
                        {active && <ArrowRight className="h-3.5 w-3.5 text-muted-foreground shrink-0" />}
                      </div>
                    );
                  })}
                </div>
              );
            })
          )}
        </div>

        {/* Footer hint */}
        <div className="border-t border-border px-4 py-2 flex items-center gap-4 text-[10px] text-muted-foreground">
          <span><kbd className="border border-border rounded px-1 font-mono">↑↓</kbd> navigate</span>
          <span><kbd className="border border-border rounded px-1 font-mono">↵</kbd> select</span>
          <span className="flex items-center gap-1"><Zap className="h-3 w-3" /> Type a name to find a user</span>
        </div>
      </div>
    </div>
  );
}
