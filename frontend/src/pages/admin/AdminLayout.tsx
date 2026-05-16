import { useState, useEffect } from "react";
import { NavLink, useNavigate } from "react-router-dom";
import { useUser } from "@/context/UserContext";
import { Button } from "@/components/ui/button";
import {
  LayoutDashboard, Users, Flag, Activity, ShieldCheck, MessageSquare,
  Wrench, ArrowLeft, ToggleLeft, BarChart2, Search,
} from "lucide-react";
import { cn } from "@/lib/utils";
import { CommandPalette } from "@/components/admin/CommandPalette";

const NAV = [
  { to: "/admin",               label: "Dashboard",      icon: LayoutDashboard },
  { to: "/admin/users",         label: "Users",          icon: Users },
  { to: "/admin/reports",       label: "Reports",        icon: Flag },
  { to: "/admin/activity",      label: "Activity",       icon: Activity },
  { to: "/admin/safety",        label: "Safety",         icon: BarChart2 },
  { to: "/admin/feature-flags", label: "Feature Flags",  icon: ToggleLeft },
  { to: "/admin/feedbacks",     label: "Feedbacks",      icon: MessageSquare },
  { to: "/admin/maintenance",   label: "Maintenance",    icon: Wrench },
];

export function AdminLayout({ children }: { children: React.ReactNode }) {
  const { user } = useUser();
  const navigate = useNavigate();
  const [cmdOpen, setCmdOpen] = useState(false);

  useEffect(() => {
    const handler = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key === "k") {
        e.preventDefault();
        setCmdOpen(prev => !prev);
      }
    };
    window.addEventListener("keydown", handler);
    return () => window.removeEventListener("keydown", handler);
  }, []);

  return (
    <div className="min-h-screen flex bg-background">
      {/* Sidebar */}
      <aside className="w-56 shrink-0 border-r border-border flex flex-col bg-card h-screen fixed top-0 left-0 z-30">
        <div className="px-5 py-4 border-b border-border">
          <div className="flex items-center gap-2">
            <ShieldCheck className="h-5 w-5 text-primary" />
            <span className="font-semibold text-sm">Admin Panel</span>
          </div>
        </div>

        {/* Command palette trigger */}
        <div className="px-3 pt-3 pb-1">
          <button
            onClick={() => setCmdOpen(true)}
            className="w-full flex items-center gap-2 px-3 py-1.5 rounded-md text-xs text-muted-foreground bg-muted/50 hover:bg-muted border border-border/60 transition-colors"
          >
            <Search className="h-3 w-3" />
            <span className="flex-1 text-left">Search…</span>
            <kbd className="text-[9px] border border-border rounded px-1 font-mono">⌘K</kbd>
          </button>
        </div>

        <nav className="flex-1 px-3 py-2 space-y-0.5 overflow-y-auto">
          {NAV.map(({ to, label, icon: Icon }) => (
            <NavLink
              key={to}
              to={to}
              end={to === "/admin"}
              className={({ isActive }) =>
                cn(
                  "flex items-center gap-2.5 px-3 py-2 rounded-md text-sm transition-colors",
                  isActive
                    ? "bg-primary/10 text-primary font-medium"
                    : "text-muted-foreground hover:bg-accent hover:text-foreground"
                )
              }
            >
              <Icon className="h-4 w-4 shrink-0" />
              {label}
            </NavLink>
          ))}
        </nav>
        <div className="px-3 py-3 border-t border-border space-y-1">
          <Button
            variant="ghost"
            size="sm"
            className="w-full justify-start text-muted-foreground"
            onClick={() => navigate("/feed")}
          >
            <ArrowLeft className="mr-2 h-4 w-4" /> Back to Site
          </Button>
          <div className="flex items-center gap-2 px-3 py-1">
            <div className={`h-5 w-5 rounded-full shrink-0 flex items-center justify-center text-[9px] font-bold text-white ${user.color}`}>
              {user.avatarUrl
                ? <img src={user.avatarUrl} alt="" className="w-full h-full object-cover rounded-full" />
                : user.avatar}
            </div>
            <div className="min-w-0">
              <p className="text-xs font-medium truncate leading-tight">{user.name}</p>
              <p className="text-[10px] text-muted-foreground capitalize leading-tight">{user.role}</p>
            </div>
          </div>
        </div>
      </aside>

      {/* Main — offset by sidebar width */}
      <main className="flex-1 min-w-0 overflow-auto ml-56">
        <div className="p-6 max-w-7xl mx-auto">
          {children}
        </div>
      </main>

      <CommandPalette open={cmdOpen} onClose={() => setCmdOpen(false)} />
    </div>
  );
}
