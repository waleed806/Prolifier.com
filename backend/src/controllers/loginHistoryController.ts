import { Response } from "express";
import { UAParser } from "ua-parser-js";
import { supabaseAdmin } from "../lib/supabase";
import { emitToUser, emitToUserExcept } from "../lib/socketServer";
import type { AuthRequest } from "../middleware/requireAuth";

// ── Helpers ───────────────────────────────────────────────────────────────────

function parseUA(uaString: string) {
  const parser = new UAParser(uaString);
  const browser    = parser.getBrowser().name ?? "Unknown";
  const os         = parser.getOS().name      ?? "Unknown";
  const rawDevice  = parser.getDevice().type;
  const deviceType = rawDevice === "mobile" ? "mobile" : rawDevice === "tablet" ? "tablet" : "desktop";
  return { browser, os, deviceType };
}

function extractIp(req: AuthRequest): string {
  const raw = (req.headers["x-forwarded-for"] as string)?.split(",")[0]?.trim()
    ?? req.ip
    ?? "unknown";
  return raw.replace(/^::ffff:/i, "");
}

function maskIp(ip: string): string {
  if (!ip || ip === "unknown") return "";
  const parts = ip.split(".");
  if (parts.length === 4) return `${parts[0]}.xxx.xxx.${parts[3]}`;
  const seg = ip.split(":")[0];
  return seg ? `${seg}:…` : ip;
}

function deviceLabel(browser: string, os: string): string {
  return `${browser} on ${os}`;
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

  const { browser, os, deviceType } = parseUA(ua);
  const deviceName = deviceLabel(browser, os);
  const masked     = maskIp(ip);
  const now        = new Date().toISOString();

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
    // Core update — ALWAYS works (no columns from migration 054).
    // Keep this separate so last_seen is reliable even before migration runs.
    await supabaseAdmin
      .from("user_devices")
      .update({ last_seen: now, browser, os, device_type: deviceType })
      .eq("id", exact.id);
    // Extended update — requires migration 054 (device_name, last_ip_address).
    // Fire-and-forget: silent fail before migration is applied.
    supabaseAdmin
      .from("user_devices")
      .update({ device_name: deviceName, last_ip_address: ip })
      .eq("id", exact.id)
      .then(() => {}).catch(() => {});

  } else {
    // ── Step 2: Soft match — same browser+OS, active within 7 days ───────────
    // Recovers from localStorage cleared, incognito, or different browser profile
    // on the same physical device. Prevents duplicate rows.
    const sevenDaysAgo = new Date(Date.now() - 7 * 24 * 60 * 60 * 1000).toISOString();
    const { data: soft } = await supabaseAdmin
      .from("user_devices")
      .select("id")
      .eq("user_id", userId)
      .eq("browser", browser)
      .eq("os", os)
      .gte("last_seen", sevenDaysAgo)
      .order("last_seen", { ascending: false })
      .limit(1)
      .maybeSingle();

    if (soft) {
      deviceDbId = soft.id;
      // Core update — adopt new UUID, update last_seen
      await supabaseAdmin
        .from("user_devices")
        .update({ device_hash: deviceId, last_seen: now, browser, os, device_type: deviceType })
        .eq("id", soft.id);
      // Extended — fire-and-forget
      supabaseAdmin
        .from("user_devices")
        .update({ device_name: deviceName, last_ip_address: ip })
        .eq("id", soft.id)
        .then(() => {}).catch(() => {});

    } else {
      // ── Step 3: Genuinely new device ───────────────────────────────────────
      isNewDevice = true;
      // Core insert — no new columns
      const { data: inserted } = await supabaseAdmin
        .from("user_devices")
        .insert({ user_id: userId, device_hash: deviceId, browser, os, device_type: deviceType })
        .select("id")
        .single();
      deviceDbId = inserted?.id ?? null;
      // Extended fields — fire-and-forget
      if (deviceDbId) {
        supabaseAdmin
          .from("user_devices")
          .update({ device_name: deviceName, last_ip_address: ip, is_trusted: false })
          .eq("id", deviceDbId)
          .then(() => {}).catch(() => {});
      }
    }
  }

  // ── Core login_history insert — no new columns ─────────────────────────────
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

  // Extended: store ip_address on the history row — fire-and-forget
  if (histRow?.id) {
    supabaseAdmin
      .from("login_history")
      .update({ ip_address: ip })
      .eq("id", histRow.id)
      .then(() => {}).catch(() => {});
  }

  const createdAt = histRow?.created_at ?? now;

  // ── Realtime events ────────────────────────────────────────────────────────
  emitToUser(userId, "login:new", {
    id:          histRow?.id ?? "",
    browser,
    os,
    deviceType,
    deviceHash:  deviceId,
    deviceName,
    maskedIp:    masked,
    createdAt,
    isNewDevice,
  });

  // Security alert — only for genuinely new devices, fires to all open sessions.
  // Each session checks if the deviceHash is its own and suppresses if so.
  if (isNewDevice) {
    emitToUser(userId, "security:login", {
      deviceName,
      maskedIp: masked,
      isNewDevice: true,
      createdAt,
    });
  }

  res.json({ success: true, data: { deviceHash: deviceId } });
}

// ── GET /api/login-history/devices ────────────────────────────────────────────
export async function getDevices(req: AuthRequest, res: Response): Promise<void> {
  const userId = req.user.id;

  // Try full select with migration-054 columns first
  let { data, error } = await supabaseAdmin
    .from("user_devices")
    .select("id, device_hash, browser, os, device_type, device_name, last_ip_address, is_trusted, first_seen, last_seen")
    .eq("user_id", userId)
    .order("last_seen", { ascending: false });

  if (error) {
    // Migration 054 not applied yet — fall back to base columns only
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

  let { data, error } = await supabaseAdmin
    .from("login_history")
    .select("id, device_hash, browser, os, device_type, ip_address, is_new_device, created_at")
    .eq("user_id", userId)
    .order("created_at", { ascending: false })
    .range(offset, offset + limit - 1);

  if (error) {
    // Fallback without ip_address (migration 054 not yet applied)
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
