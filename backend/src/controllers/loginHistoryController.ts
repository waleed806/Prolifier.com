import { Response } from "express";
import { UAParser } from "ua-parser-js";
import { supabaseAdmin } from "../lib/supabase";
import { emitToUser, emitToUserExcept } from "../lib/socketServer";
import type { AuthRequest } from "../lib/types";

// ── Helpers ───────────────────────────────────────────────────────────────────

function parseUA(uaString: string) {
  const parser     = new UAParser(uaString);
  const browser    = parser.getBrowser().name ?? "Unknown";
  const os         = parser.getOS().name      ?? "Unknown";
  const rawDevice  = parser.getDevice().type;
  const model      = parser.getDevice().model ?? null;
  const deviceType = rawDevice === "mobile" ? "mobile" : rawDevice === "tablet" ? "tablet" : "desktop";
  // Primary label: device model ("iPhone") for mobile/tablet, else OS name ("Windows", "macOS")
  const primaryLabel = model || os;
  return { browser, os, deviceType, primaryLabel };
}

function extractIp(req: AuthRequest): string {
  const raw = (req.headers["x-forwarded-for"] as string)?.split(",")[0]?.trim()
    ?? req.ip
    ?? "unknown";
  return raw.replace(/^::ffff:/i, "");
}

// ── POST /api/login-history/track ─────────────────────────────────────────────
export async function trackLogin(req: AuthRequest, res: Response): Promise<void> {
  const userId   = req.user.id;
  const ua       = req.headers["user-agent"] ?? "";
  const deviceId: string = (req.body as any)?.deviceId ?? "";
  const ip       = extractIp(req);

  if (!deviceId) {
    res.status(400).json({ success: false, error: "deviceId required" });
    return;
  }

  const { browser, os, deviceType, primaryLabel } = parseUA(ua);
  const now = new Date().toISOString();

  // ── Step 1: Exact match by stable localStorage UUID ────────────────────────
  const { data: exact } = await supabaseAdmin
    .from("user_devices")
    .select("id")
    .eq("user_id", userId)
    .eq("device_hash", deviceId)
    .maybeSingle();

  let deviceDbId: string | null = null;
  let isNewDevice = false;

  if (exact) {
    deviceDbId = exact.id;
    await supabaseAdmin
      .from("user_devices")
      .update({ last_seen: now, browser, os, device_type: deviceType })
      .eq("id", exact.id);
    supabaseAdmin
      .from("user_devices")
      .update({ device_name: primaryLabel, last_ip_address: ip })
      .eq("id", exact.id)
      .then(() => {}, () => {});

  } else {
    // ── Step 2: Genuinely new device — always insert, never steal another row ──
    // Soft-matching removed: it overwrote other users' device entries when two
    // people shared the same account on similar devices.
    isNewDevice = true;
    const { data: inserted } = await supabaseAdmin
      .from("user_devices")
      .insert({ user_id: userId, device_hash: deviceId, browser, os, device_type: deviceType })
      .select("id")
      .single();
    deviceDbId = inserted?.id ?? null;
    if (deviceDbId) {
      supabaseAdmin
        .from("user_devices")
        .update({ device_name: primaryLabel, last_ip_address: ip, is_trusted: false })
        .eq("id", deviceDbId)
        .then(() => {}, () => {});
    }
  }

  // ── Core login_history insert ──────────────────────────────────────────────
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

  if (histRow?.id) {
    supabaseAdmin
      .from("login_history")
      .update({ ip_address: ip })
      .eq("id", histRow.id)
      .then(() => {}, () => {});
  }

  const createdAt = histRow?.created_at ?? now;

  // ── Notification panel entry ───────────────────────────────────────────────
  // Insert a persistent notification so the user can review it in the notifications panel.
  const notifText    = isNewDevice ? `New device: ${primaryLabel}` : `Sign-in on ${primaryLabel}`;
  const notifSubtext = ip && ip !== "unknown" ? `${browser} · ${ip}` : browser;
  supabaseAdmin
    .from("notifications")
    .insert({ user_id: userId, type: "login", text: notifText, subtext: notifSubtext, read: false })
    .select("*")
    .single()
    .then(({ data: notif }) => {
      if (notif) emitToUser(userId, "notification:new", notif as any);
    }, () => {});

  // ── Realtime events ────────────────────────────────────────────────────────
  emitToUser(userId, "login:new", {
    id:           histRow?.id ?? "",
    browser,
    os,
    deviceType,
    deviceHash:   deviceId,
    deviceName:   primaryLabel,
    ip,
    createdAt,
    isNewDevice,
  });

  // Security alert — fires on every login to all open sessions.
  // The signing-in tab suppresses it via sessionStorage guard.
  emitToUser(userId, "security:login", {
    deviceName: primaryLabel,
    ip,
    isNewDevice,
    createdAt,
  });

  res.json({ success: true, data: { deviceHash: deviceId } });
}

// ── GET /api/login-history/devices ────────────────────────────────────────────
export async function getDevices(req: AuthRequest, res: Response): Promise<void> {
  const userId = req.user.id;

  let data: any[] | null;
  let error: any;
  ({ data, error } = await supabaseAdmin
    .from("user_devices")
    .select("id, device_hash, browser, os, device_type, device_name, last_ip_address, is_trusted, first_seen, last_seen")
    .eq("user_id", userId)
    .order("last_seen", { ascending: false }));

  if (error) {
    ({ data, error } = await supabaseAdmin
      .from("user_devices")
      .select("id, device_hash, browser, os, device_type, first_seen, last_seen")
      .eq("user_id", userId)
      .order("last_seen", { ascending: false }));
  }

  if (error) { res.status(500).json({ success: false, error: error.message }); return; }
  res.json({ success: true, data: data ?? [] });
}

// ── GET /api/login-history/history ────────────────────────────────────────────
export async function getLoginHistory(req: AuthRequest, res: Response): Promise<void> {
  const userId = req.user.id;
  const limit  = Math.min(Number(req.query.limit ?? 50), 50);
  const offset = Number(req.query.offset ?? 0);

  let data: any[] | null;
  let error: any;
  ({ data, error } = await supabaseAdmin
    .from("login_history")
    .select("id, device_hash, browser, os, device_type, ip_address, is_new_device, created_at")
    .eq("user_id", userId)
    .order("created_at", { ascending: false })
    .range(offset, offset + limit - 1));

  if (error) {
    ({ data, error } = await supabaseAdmin
      .from("login_history")
      .select("id, device_hash, browser, os, device_type, is_new_device, created_at")
      .eq("user_id", userId)
      .order("created_at", { ascending: false })
      .range(offset, offset + limit - 1));
  }

  if (error) { res.status(500).json({ success: false, error: error.message }); return; }
  res.json({ success: true, data: data ?? [] });
}

// ── POST /api/login-history/sign-out-device ───────────────────────────────────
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
export async function signOutOthers(req: AuthRequest, res: Response): Promise<void> {
  const userId    = req.user.id;
  const socketId: string = (req.body as any)?.socketId ?? "";
  const jwt = (req.headers.authorization as string)?.replace(/^Bearer\s+/i, "") ?? "";

  if (jwt) {
    try { await supabaseAdmin.auth.admin.signOut(jwt, "others"); } catch { /* best-effort */ }
  }

  if (socketId) {
    emitToUserExcept(userId, socketId, "force:logout", undefined);
  } else {
    emitToUser(userId, "force:logout", undefined);
  }

  res.json({ success: true, data: null });
}
