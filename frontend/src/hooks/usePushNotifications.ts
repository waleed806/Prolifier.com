import { useState, useEffect, useCallback } from "react";
import { useUser } from "@/context/UserContext";

const API = import.meta.env.VITE_API_URL as string;

function urlBase64ToUint8Array(base64String: string): Uint8Array {
  const padding = "=".repeat((4 - (base64String.length % 4)) % 4);
  const base64 = (base64String + padding).replace(/-/g, "+").replace(/_/g, "/");
  const raw = atob(base64);
  return Uint8Array.from([...raw].map((c) => c.charCodeAt(0)));
}

export type PushPermission = "default" | "granted" | "denied" | "unsupported";

export function usePushNotifications() {
  const { session } = useUser();
  const [permission, setPermission] = useState<PushPermission>("default");
  const [subscribed, setSubscribed] = useState(false);
  const [loading, setLoading] = useState(false);

  const isSupported =
    typeof window !== "undefined" &&
    "serviceWorker" in navigator &&
    "PushManager" in window &&
    "Notification" in window;

  useEffect(() => {
    if (!isSupported) { setPermission("unsupported"); return; }
    setPermission(Notification.permission as PushPermission);
  }, [isSupported]);

  // Check if already subscribed on mount
  useEffect(() => {
    if (!isSupported || !session) return;
    navigator.serviceWorker.ready.then((reg) => {
      reg.pushManager.getSubscription().then((sub) => {
        setSubscribed(!!sub);
      });
    });
  }, [isSupported, session]);

  const enable = useCallback(async (): Promise<boolean> => {
    if (!isSupported || !session) return false;
    setLoading(true);
    try {
      // Register service worker
      const reg = await navigator.serviceWorker.register("/sw.js");

      // Request permission
      const result = await Notification.requestPermission();
      setPermission(result as PushPermission);
      if (result !== "granted") return false;

      // Fetch VAPID public key
      const keyRes = await fetch(`${API}/api/push/vapid-public-key`, {
        headers: { Authorization: `Bearer ${session.access_token}` },
      });
      if (!keyRes.ok) return false;
      const { data } = await keyRes.json();

      // Subscribe
      const sub = await reg.pushManager.subscribe({
        userVisibleOnly: true,
        applicationServerKey: urlBase64ToUint8Array(data.publicKey),
      });

      const { endpoint, keys } = sub.toJSON() as any;

      // Send subscription to backend
      const res = await fetch(`${API}/api/push/subscribe`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${session.access_token}`,
        },
        body: JSON.stringify({ endpoint, p256dh: keys.p256dh, auth: keys.auth }),
      });

      if (res.ok) { setSubscribed(true); return true; }
      return false;
    } catch {
      return false;
    } finally {
      setLoading(false);
    }
  }, [isSupported, session]);

  const disable = useCallback(async (): Promise<void> => {
    if (!isSupported || !session) return;
    setLoading(true);
    try {
      const reg = await navigator.serviceWorker.ready;
      const sub = await reg.pushManager.getSubscription();
      if (!sub) return;

      await fetch(`${API}/api/push/unsubscribe`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${session.access_token}`,
        },
        body: JSON.stringify({ endpoint: sub.endpoint }),
      });

      await sub.unsubscribe();
      setSubscribed(false);
    } finally {
      setLoading(false);
    }
  }, [isSupported, session]);

  return { permission, subscribed, loading, isSupported, enable, disable };
}
