import { useEffect, useState } from "react";
import { useNetworkStatus } from "@/hooks/useNetworkStatus";
import { WifiOff, RefreshCw } from "lucide-react";

interface Props {
  isSocketConnected?: boolean;
}

export default function OfflineBanner({ isSocketConnected = true }: Props) {
  const { isOnline } = useNetworkStatus();
  const [show, setShow] = useState(false);

  const shouldShow = !isOnline || !isSocketConnected;

  // Delay showing the banner by 1.5s so normal page-load socket connect
  // doesn't flash "Reconnecting" before the socket has had time to connect.
  useEffect(() => {
    if (!shouldShow) { setShow(false); return; }
    const t = setTimeout(() => setShow(true), 1500);
    return () => clearTimeout(t);
  }, [shouldShow]);

  if (!show) return null;

  const reconnecting = isOnline && !isSocketConnected;

  return (
    <div
      style={{ position: "fixed", top: 0, left: 0, right: 0, zIndex: 9999 }}
      className={`flex items-center justify-center gap-2 py-2 px-4 text-sm font-medium ${
        reconnecting
          ? "bg-yellow-500/90 text-white"
          : "bg-destructive/90 text-destructive-foreground"
      }`}
    >
      {reconnecting
        ? <><RefreshCw className="h-4 w-4 animate-spin" /><span>Reconnecting…</span></>
        : <><WifiOff className="h-4 w-4" /><span>No internet connection</span></>
      }
    </div>
  );
}
