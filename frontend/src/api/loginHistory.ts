import { apiGet, apiPost } from "@/api/client";

export interface DeviceEntry {
  id: string;
  device_hash: string;
  browser: string;
  os: string;
  device_type: string;
  device_name: string | null;
  last_ip_address: string | null;
  is_trusted: boolean;
  signed_out: boolean;
  last_logout_at: string | null;
  first_seen: string;
  last_seen: string;
}

export interface LoginEntry {
  id: string;
  device_hash: string;
  browser: string;
  os: string;
  device_type: string;
  ip_address: string | null;
  is_new_device: boolean;
  created_at: string;
}

/**
 * Mask middle two octets of an IPv4 address for display.
 * 49.204.17.21 → 49.xxx.xxx.21
 * Returns empty string for unknown/missing IPs.
 */
export function maskIp(ip: string | null | undefined): string {
  if (!ip || ip === "unknown") return "";
  const parts = ip.split(".");
  if (parts.length === 4) return `${parts[0]}.xxx.xxx.${parts[3]}`;
  const seg = ip.split(":")[0];
  return seg ? `${seg}:…` : ip;
}

export const trackLogin      = (deviceId: string): Promise<{ deviceHash: string } | null> => apiPost("/api/login-history/track", { deviceId });
export const getDevices      = (): Promise<DeviceEntry[]>  => apiGet("/api/login-history/devices");
export const getLoginHistory = (): Promise<LoginEntry[]>   => apiGet("/api/login-history/history");
export const signOutDevice   = (targetDeviceId: string, socketId: string): Promise<void> => apiPost("/api/login-history/sign-out-device", { targetDeviceId, socketId });
export const signOutOthers   = (socketId: string, deviceId: string): Promise<void> => apiPost("/api/login-history/sign-out-others", { socketId, deviceId });
