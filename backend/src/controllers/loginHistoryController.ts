import { Response } from "express";
import { UAParser } from "ua-parser-js";
import { supabaseAdmin } from "../lib/supabase";
import { emitToUser, emitToUserExcept } from "../lib/socketServer";
import type { AuthRequest } from "../middleware/requireAuth";

function parseUA(uaString: string) {
  const parser = new UAParser(uaString);
  const browser    = parser.getBrowser().name ?? "Unknown";
  const os         = parser.getOS().name      ?? "Unknown";
  const rawDevice  = parser.getDevice().type;
  const deviceType = rawDevice === "mobile" ? "mobile" : rawDevice === "tablet" ? "tablet" : "desktop";
  return { browser, os, deviceType };
}

// ── POST /api/login-history/track ─────────────────────────────────────────────
// Called by frontend immediately after a successful Supabase sign-in.
// `deviceId` is a stable UUID generated once in localStorage on the client.
// Using a client-generated ID eliminates false "new device" events caused by
// IP/UA instability (DHCP reassignment, mobile networks, UA updates).
export async function trackLogin(req: AuthRequest, res: Response): Promise<void> {
  const userId   = req.user.id;
  const ua       = req.headers["user-agent"] ?? "";
  const deviceId: string = (req.body as any)?.deviceId ?? "";

  if (!deviceId) {
    res.status(400).json({ success: false, error: "deviceId required" });
    return;
  }

  const { browser, os, deviceType } = parseUA(ua);

  // Upsert device — one row per (user, deviceId) — update last_seen on revisit
  const { data: existing } = await supabaseAdmin
    .from("user_devices")
    .select("id")
    .eq("user_id", userId)
    .eq("device_hash", deviceId)
    .maybeSingle();

  const isNewDevice = !existing;

  let deviceDbId: string | null = null;
  if (existing) {
    await supabaseAdmin
      .from("user_devices")
      .update({ last_seen: new Date().toISOString(), browser, os, device_type: deviceType })
      .eq("id", existing.id);
    deviceDbId = existing.id;
  } else {
    const { data: inserted } = await supabaseAdmin
      .from("user_devices")
      .insert({ user_id: userId, device_hash: deviceId, browser, os, device_type: deviceType })
      .select("id")
      .single();
    deviceDbId = inserted?.id ?? null;
  }

  const { data: histRow } = await supabaseAdmin
    .from("login_history")
    .insert({
      user_id:       userId,
      device_id:     deviceDbId,
      device_hash:   deviceId,
      browser,
      os,
      device_type:   deviceType,
      is_new_device: isNewDevice,
    })
    .select("id, created_at")
    .single();

  // Push realtime event to every open session for this user
  emitToUser(userId, "login:new", {
    id:          histRow?.id ?? "",
    browser,
    os,
    deviceType,
    deviceHash:  deviceId,
    createdAt:   histRow?.created_at ?? new Date().toISOString(),
    isNewDevice,
  });

  res.json({ success: true, data: { deviceHash: deviceId } });
}

// ── GET /api/login-history/devices ────────────────────────────────────────────
export async function getDevices(req: AuthRequest, res: Response): Promise<void> {
  const userId = req.user.id;
  const { data, error } = await supabaseAdmin
    .from("user_devices")
    .select("id, device_hash, browser, os, device_type, first_seen, last_seen")
    .eq("user_id", userId)
    .order("last_seen", { ascending: false });

  if (error) { res.status(500).json({ success: false, error: error.message }); return; }
  res.json({ success: true, data: data ?? [] });
}

// ── GET /api/login-history/history ────────────────────────────────────────────
export async function getLoginHistory(req: AuthRequest, res: Response): Promise<void> {
  const userId = req.user.id;
  const limit  = Math.min(Number(req.query.limit ?? 50), 50);
  const offset = Number(req.query.offset ?? 0);

  const { data, error } = await supabaseAdmin
    .from("login_history")
    .select("id, device_hash, browser, os, device_type, is_new_device, created_at")
    .eq("user_id", userId)
    .order("created_at", { ascending: false })
    .range(offset, offset + limit - 1);

  if (error) { res.status(500).json({ success: false, error: error.message }); return; }
  res.json({ success: true, data: data ?? [] });
}

// ── POST /api/login-history/sign-out-device ───────────────────────────────────
// Signs out ONE specific device by emitting force:logout with its deviceId.
// The target device's handler checks its own localStorage deviceId and exits.
// Note: Supabase does not expose per-session JWT revocation, so this relies
// entirely on the real-time socket path. Offline devices cannot be force-logged
// out server-side (the session token remains valid until expiry).
export async function signOutDevice(req: AuthRequest, res: Response): Promise<void> {
  const userId         = req.user.id;
  const targetDeviceId: string = (req.body as any)?.targetDeviceId ?? "";
  const socketId: string       = (req.body as any)?.socketId       ?? "";

  if (!targetDeviceId) {
    res.status(400).json({ success: false, error: "targetDeviceId required" });
    return;
  }

  const payload = { targetDeviceId };
  if (socketId) {
    emitToUserExcept(userId, socketId, "force:logout", payload);
  } else {
    emitToUser(userId, "force:logout", payload);
  }

  res.json({ success: true, data: null });
}

// ── POST /api/login-history/sign-out-others ───────────────────────────────────
// Invalidates all other Supabase sessions then pushes force:logout (no targetDeviceId)
// so every other open tab/device signs out immediately.
export async function signOutOthers(req: AuthRequest, res: Response): Promise<void> {
  const userId    = req.user.id;
  const socketId: string = (req.body as any)?.socketId ?? "";
  const jwt = (req.headers.authorization as string)?.replace(/^Bearer\s+/i, "") ?? "";

  // Revoke all other Supabase sessions server-side
  if (jwt) {
    try { await supabaseAdmin.auth.admin.signOut(jwt, "others"); } catch { /* best-effort */ }
  }

  // No targetDeviceId → all devices (except caller) sign out
  if (socketId) {
    emitToUserExcept(userId, socketId, "force:logout", undefined);
  } else {
    emitToUser(userId, "force:logout", undefined);
  }

  res.json({ success: true, data: null });
}
