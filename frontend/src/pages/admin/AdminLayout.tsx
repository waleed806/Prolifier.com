import { NavLink, useNavigate } from "react-router-dom";
import { useUser } from "@/context/UserContext";
import { useTheme } from "@/context/ThemeContext";
import { Button } from "@/components/ui/button";
import {
  LayoutDashboard, Users, Flag, Activity, ShieldCheck, MessageSquare, Wrench, ArrowLeft, Sun, Moon,
} from "lucide-react";
import { cn } from "@/lib/utils";

const NAV = [
  { to: "/admin",             label: "Dashboard",   icon: LayoutDashboard },
  { to: "/admin/users",       label: "Users",       icon: Users },
  { to: "/admin/reports",     label: "Reports",     icon: Flag },
  { to: "/admin/activity",    label: "Activity",    icon: Activity },
  { to: "/admin/feedbacks",   label: "Feedbacks",   icon: MessageSquare },
  { to: "/admin/maintenance", label: "Maintenance", icon: Wrench },
];

export function AdminLayout({ children }: { children: React.ReactNode }) {
  const { user } = useUser();
  const navigate = useNavigate();
  const { theme, toggleTheme } = useTheme();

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
        <nav className="flex-1 px-3 py-3 space-y-0.5 overflow-y-auto">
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
          <div className="flex items-center gap-1">
            <Button
              variant="ghost"
              size="sm"
              className="flex-1 justify-start text-muted-foreground"
              onClick={() => navigate("/feed")}
            >
              <ArrowLeft className="mr-2 h-4 w-4" /> Back to Site
            </Button>
            <Button
              variant="ghost"
              size="icon"
              className="h-8 w-8 shrink-0 text-muted-foreground"
              onClick={toggleTheme}
              title={theme === "dark" ? "Switch to light mode" : "Switch to dark mode"}
            >
              {theme === "dark" ? <Sun className="h-4 w-4" /> : <Moon className="h-4 w-4" />}
            </Button>
          </div>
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
    </div>
  );
}
