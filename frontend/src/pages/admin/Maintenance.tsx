import { useState, useEffect } from "react";
import { AdminLayout } from "./AdminLayout";
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { Skeleton } from "@/components/ui/skeleton";
import { apiGet, apiPut } from "@/api/client";
import { toast } from "@/hooks/use-toast";
import { Wrench, ShieldAlert, CheckCircle2 } from "lucide-react";
import { cn } from "@/lib/utils";

interface MaintenanceSettings {
  enabled: boolean;
  description: string;
}

export default function AdminMaintenance() {
  const [settings, setSettings] = useState<MaintenanceSettings | null>(null);
  const [enabled, setEnabled]   = useState(false);
  const [description, setDescription] = useState("");
  const [loading, setLoading]   = useState(true);
  const [saving, setSaving]     = useState(false);
  const [dirty, setDirty]       = useState(false);

  useEffect(() => {
    apiGet<MaintenanceSettings>("/api/admin/maintenance")
      .then((data) => {
        setSettings(data);
        setEnabled(data.enabled);
        setDescription(data.description);
      })
      .finally(() => setLoading(false));
  }, []);

  const handleToggle = (next: boolean) => {
    setEnabled(next);
    setDirty(true);
  };

  const handleDescriptionChange = (val: string) => {
    setDescription(val);
    setDirty(true);
  };

  const handleSave = async () => {
    setSaving(true);
    try {
      const data = await apiPut<MaintenanceSettings>("/api/admin/maintenance", { enabled, description });
      setSettings(data);
      setDirty(false);
      toast({
        title: enabled ? "Maintenance mode enabled" : "Maintenance mode disabled",
        description: enabled
          ? "Users will see the maintenance overlay immediately."
          : "The site is back online for all users.",
      });
    } catch (err: any) {
      toast({ title: "Failed to save", description: err.message, variant: "destructive" });
    } finally {
      setSaving(false);
    }
  };

  return (
    <AdminLayout>
      <div className="space-y-6 max-w-2xl">
        <div>
          <h1 className="text-2xl font-semibold">Maintenance</h1>
          <p className="text-muted-foreground text-sm mt-1">
            Control site-wide maintenance mode. When enabled, all users (except admins) see a blocking overlay.
          </p>
        </div>

        {loading ? (
          <div className="space-y-4">
            <Skeleton className="h-36 rounded-xl" />
            <Skeleton className="h-28 rounded-xl" />
          </div>
        ) : (
          <div className="space-y-4">
            {/* Status card */}
            <Card className={cn(
              "border-2 transition-colors duration-300",
              enabled ? "border-amber-500/60 bg-amber-500/5" : "border-emerald-500/40 bg-emerald-500/5"
            )}>
              <CardContent className="p-5">
                <div className="flex items-center justify-between gap-4">
                  <div className="flex items-center gap-3">
                    <div className={cn(
                      "h-10 w-10 rounded-full flex items-center justify-center shrink-0",
                      enabled ? "bg-amber-500/20" : "bg-emerald-500/20"
                    )}>
                      {enabled
                        ? <Wrench className="h-5 w-5 text-amber-500" />
                        : <CheckCircle2 className="h-5 w-5 text-emerald-500" />}
                    </div>
                    <div>
                      <p className="font-semibold text-sm">
                        {enabled ? "Maintenance mode is ON" : "Site is live"}
                      </p>
                      <p className="text-xs text-muted-foreground mt-0.5">
                        {enabled
                          ? "Users see the maintenance overlay right now."
                          : "All users can access the site normally."}
                      </p>
                    </div>
                  </div>

                  {/* Toggle */}
                  <button
                    type="button"
                    role="switch"
                    aria-checked={enabled}
                    onClick={() => handleToggle(!enabled)}
                    className={cn(
                      "relative inline-flex h-7 w-12 shrink-0 cursor-pointer rounded-full border-2 border-transparent",
                      "transition-colors duration-200 ease-in-out focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                      enabled ? "bg-amber-500" : "bg-muted-foreground/30"
                    )}
                  >
                    <span className={cn(
                      "pointer-events-none inline-block h-6 w-6 transform rounded-full bg-white shadow-lg ring-0",
                      "transition duration-200 ease-in-out",
                      enabled ? "translate-x-5" : "translate-x-0"
                    )} />
                  </button>
                </div>
              </CardContent>
            </Card>

            {/* Description */}
            <Card>
              <CardHeader className="pb-3">
                <CardTitle className="text-sm font-medium flex items-center gap-2">
                  <ShieldAlert className="h-4 w-4 text-muted-foreground" />
                  Maintenance Message
                </CardTitle>
                <CardDescription className="text-xs">
                  Shown to users inside the maintenance overlay. Keep it friendly and informative.
                </CardDescription>
              </CardHeader>
              <CardContent className="space-y-4">
                <Textarea
                  value={description}
                  onChange={(e) => handleDescriptionChange(e.target.value)}
                  placeholder="e.g. We are performing scheduled maintenance. We will be back in about 30 minutes!"
                  className="resize-none min-h-[100px] text-sm"
                  maxLength={500}
                />
                <div className="flex items-center justify-between">
                  <span className="text-xs text-muted-foreground">{description.length}/500</span>
                  <Button
                    onClick={handleSave}
                    disabled={saving || !dirty}
                    size="sm"
                  >
                    {saving ? "Saving…" : "Save Changes"}
                  </Button>
                </div>
              </CardContent>
            </Card>

            {/* Info note */}
            <p className="text-xs text-muted-foreground px-1">
              Changes take effect immediately via realtime. Admins and moderators bypass the overlay and can always access the site.
            </p>
          </div>
        )}
      </div>
    </AdminLayout>
  );
}
