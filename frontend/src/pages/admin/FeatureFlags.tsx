import { useState, useEffect } from "react";
import { AdminLayout } from "./AdminLayout";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Skeleton } from "@/components/ui/skeleton";
import { useToast } from "@/hooks/use-toast";
import { apiGet, apiPut } from "@/api/client";
import { ToggleLeft, ToggleRight, Shield, MessageSquare, FileText, Users, Image, Bell, Bot, Zap, Handshake, RefreshCw } from "lucide-react";
import { cn } from "@/lib/utils";
import { supabase } from "@/lib/supabase";

interface FlagDef {
  key: string;
  label: string;
  description: string;
  icon: any;
  danger?: boolean;
}

const FLAG_DEFS: FlagDef[] = [
  { key: "registrations",      label: "Registrations",       description: "Allow new users to create accounts",                  icon: Users },
  { key: "posts",              label: "Posts",                description: "Users can create and view posts in the feed",         icon: FileText },
  { key: "comments",           label: "Comments",             description: "Users can comment on posts and collabs",              icon: MessageSquare },
  { key: "direct_messages",    label: "Direct Messages",      description: "Private messaging between connected users",           icon: MessageSquare },
  { key: "group_chats",        label: "Group Chats",          description: "Group and community messaging",                       icon: MessageSquare },
  { key: "collabs",            label: "Collabs",              description: "Users can post and respond to collaboration requests", icon: Handshake },
  { key: "media_uploads",      label: "Media Uploads",        description: "Image and video uploads in posts and messages",       icon: Image },
  { key: "discover",           label: "Discover",             description: "User discovery and connection recommendations",       icon: Users },
  { key: "push_notifications", label: "Push Notifications",   description: "In-app and browser push notifications",              icon: Bell },
  { key: "ai_moderation",      label: "AI Moderation",        description: "Automated content moderation and flagging",           icon: Bot, danger: true },
];

export default function AdminFeatureFlags() {
  const [flags,   setFlags]   = useState<Record<string, boolean>>({});
  const [saving,  setSaving]  = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [lastUpdated, setLastUpdated] = useState<string | null>(null);
  const { toast } = useToast();

  const fetchFlags = async () => {
    try {
      const res = await apiGet<any>("/api/admin/feature-flags");
      setFlags(res.data ?? res);
      setLastUpdated(new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }));
    } catch (e: any) {
      toast({ title: "Failed to load feature flags", description: e.message, variant: "destructive" });
    } finally { setLoading(false); }
  };

  useEffect(() => { fetchFlags(); }, []);

  // Realtime sync via Supabase — other admins toggling flags propagate instantly
  useEffect(() => {
    const channel = supabase
      .channel("feature-flags-sync")
      .on("postgres_changes", {
        event: "UPDATE", schema: "public", table: "site_settings",
        filter: "key=eq.feature_flags",
      }, payload => {
        if (payload.new?.value) {
          setFlags(payload.new.value as Record<string, boolean>);
          setLastUpdated(new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }));
        }
      })
      .subscribe();
    return () => { supabase.removeChannel(channel); };
  }, []);

  const toggle = async (key: string) => {
    const newValue = !flags[key];
    setFlags(prev => ({ ...prev, [key]: newValue }));
    setSaving(key);
    try {
      await apiPut("/api/admin/feature-flags", { ...flags, [key]: newValue });
      toast({ title: `${FLAG_DEFS.find(f => f.key === key)?.label ?? key} ${newValue ? "enabled" : "disabled"}` });
    } catch (e: any) {
      setFlags(prev => ({ ...prev, [key]: !newValue }));
      toast({ title: "Failed to update flag", description: e.message, variant: "destructive" });
    } finally { setSaving(null); }
  };

  const enabledCount  = Object.values(flags).filter(Boolean).length;
  const disabledCount = FLAG_DEFS.length - enabledCount;

  return (
    <AdminLayout>
      <div className="space-y-6">
        <div className="flex items-center justify-between">
          <div>
            <h1 className="text-2xl font-semibold">Feature Flags</h1>
            <p className="text-muted-foreground text-sm mt-1">Toggle platform features in realtime — changes propagate instantly</p>
          </div>
          <div className="flex items-center gap-3">
            {lastUpdated && (
              <span className="text-xs text-muted-foreground flex items-center gap-1">
                <Zap className="h-3 w-3 text-emerald-500" /> Synced {lastUpdated}
              </span>
            )}
            <div className="flex gap-2">
              <Badge variant="outline" className="text-emerald-600 border-emerald-300 text-xs">{enabledCount} on</Badge>
              <Badge variant="outline" className="text-muted-foreground text-xs">{disabledCount} off</Badge>
            </div>
          </div>
        </div>

        <Card>
          <CardHeader className="pb-2 pt-4 px-5">
            <CardTitle className="text-sm font-medium flex items-center gap-2 text-muted-foreground">
              <Shield className="h-3.5 w-3.5" />
              Platform Features
            </CardTitle>
          </CardHeader>
          <CardContent className="px-5 pb-4">
            {loading ? (
              <div className="space-y-3">
                {[1,2,3,4,5,6].map(i => <Skeleton key={i} className="h-16 rounded-lg" />)}
              </div>
            ) : (
              <div className="space-y-2">
                {FLAG_DEFS.map(flag => {
                  const enabled = !!flags[flag.key];
                  const isSaving = saving === flag.key;
                  return (
                    <div
                      key={flag.key}
                      className={cn(
                        "flex items-center gap-4 p-3.5 rounded-lg border transition-colors",
                        enabled
                          ? "border-border bg-card"
                          : "border-border/50 bg-muted/20",
                        flag.danger && enabled && "border-amber-500/30 bg-amber-500/5",
                      )}
                    >
                      <div className={cn(
                        "p-2 rounded-md shrink-0",
                        enabled ? "bg-primary/10 text-primary" : "bg-muted text-muted-foreground",
                        flag.danger && enabled && "bg-amber-500/10 text-amber-500",
                      )}>
                        <flag.icon className="h-4 w-4" />
                      </div>
                      <div className="flex-1 min-w-0">
                        <div className="flex items-center gap-2">
                          <p className="text-sm font-medium">{flag.label}</p>
                          {flag.danger && (
                            <Badge variant="outline" className="text-[9px] px-1 h-3.5 border-amber-300 text-amber-600">BETA</Badge>
                          )}
                        </div>
                        <p className="text-xs text-muted-foreground mt-0.5">{flag.description}</p>
                      </div>
                      <button
                        onClick={() => toggle(flag.key)}
                        disabled={isSaving}
                        aria-label={`${enabled ? "Disable" : "Enable"} ${flag.label}`}
                        className={cn(
                          "shrink-0 transition-opacity",
                          isSaving && "opacity-50 cursor-not-allowed"
                        )}
                      >
                        {isSaving ? (
                          <RefreshCw className="h-5 w-5 animate-spin text-muted-foreground" />
                        ) : enabled ? (
                          <ToggleRight className="h-6 w-6 text-primary" />
                        ) : (
                          <ToggleLeft className="h-6 w-6 text-muted-foreground" />
                        )}
                      </button>
                    </div>
                  );
                })}
              </div>
            )}
          </CardContent>
        </Card>

        <p className="text-xs text-muted-foreground text-center">
          Feature flag changes are persisted and apply to all users immediately via realtime sync.
          Disabling a feature prevents access but does not delete any data.
        </p>
      </div>
    </AdminLayout>
  );
}
