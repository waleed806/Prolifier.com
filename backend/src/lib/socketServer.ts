import { Server as HttpServer } from "http";
import { Server as SocketServer } from "socket.io";
import { createAdapter } from "@socket.io/redis-adapter";
import { supabaseAdmin } from "./supabase";
import { getRedis, waitForRedis } from "./redis";
import * as presence from "./presenceStore";
import type {
  ClientToServerEvents,
  ServerToClientEvents,
  MessageSendPayload,
  WsMessage,
  WsDmMessage,
  DmSendPayload,
  PresenceUser,
} from "./socketEvents";

// Augment socket data so we can access the authenticated user on every event
interface SocketData {
  userId: string;
  name: string;
  color: string;
  avatarUrl: string | null;
  role: string | null;
}

type AppSocket = import("socket.io").Socket<
  ClientToServerEvents,
  ServerToClientEvents,
  Record<string, never>,
  SocketData
>;

// ── Idempotency cache ─────────────────────────────────────────────────────────
// Primary: Redis SET dedup:{clientId} EX 600 (shared across instances).
// Fallback: in-memory Map (single-instance, 10 min TTL, 10 k entry cap).
const seen = new Map<string, { msgId: string; expiresAt: number }>();
const DEDUP_TTL = 10 * 60 * 1000;
const DEDUP_TTL_SECONDS = 600;

// ── Per-user message rate limit ───────────────────────────────────────────────
// Tracks message timestamps per user (last 60 s window).
// Max 30 messages/min — prevents spam without affecting normal conversation.
const userMsgTimes = new Map<string, number[]>();

function isUserRateLimited(userId: string): boolean {
  const now = Date.now();
  const times = (userMsgTimes.get(userId) ?? []).filter(t => now - t < 60_000);
  times.push(now);
  userMsgTimes.set(userId, times);
  return times.length > 30;
}

// ── Per-IP WebSocket connection limit ────────────────────────────────────────
// Prevents a single IP from opening hundreds of connections to exhaust memory.
const ipConnCount = new Map<string, number>();
const MAX_CONNS_PER_IP = 15;

// ── Realtime metrics ──────────────────────────────────────────────────────────
// Map userId → open socket count so we track unique connected users, not tabs.
const userConnections = new Map<string, number>();

let _messageTimes: number[] = [];

async function markSeen(clientId: string, msgId: string): Promise<void> {
  const redis = getRedis();
  if (redis) {
    await redis.setex(`dedup:${clientId}`, DEDUP_TTL_SECONDS, msgId);
    return;
  }
  seen.set(clientId, { msgId, expiresAt: Date.now() + DEDUP_TTL });
  if (seen.size > 10_000) {
    const now = Date.now();
    for (const [k, v] of seen) {
      if (now > v.expiresAt) seen.delete(k);
      if (seen.size <= 8_000) break;
    }
  }
}

async function alreadySeen(clientId: string): Promise<string | null> {
  const redis = getRedis();
  if (redis) {
    return redis.get(`dedup:${clientId}`);
  }
  const entry = seen.get(clientId);
  if (!entry) return null;
  if (Date.now() > entry.expiresAt) { seen.delete(clientId); return null; }
  return entry.msgId;
}

// ── Auth middleware ───────────────────────────────────────────────────────────

async function authenticate(socket: AppSocket, next: (err?: Error) => void) {
  const token = socket.handshake.auth?.token as string | undefined;
  if (!token) return next(new Error("Missing auth token"));

  const { data, error } = await supabaseAdmin.auth.getUser(token);
  if (error || !data.user) return next(new Error("Invalid token"));

  const { data: profile } = await supabaseAdmin
    .from("profiles")
    .select("name, color, avatar_url, role, account_status")
    .eq("id", data.user.id)
    .single();

  const status = (profile as any)?.account_status;
  if (status === "banned")    return next(new Error("Account banned"));
  if (status === "suspended") return next(new Error("Account suspended"));

  socket.data.userId   = data.user.id;
  socket.data.name     = profile?.name ?? "Unknown";
  socket.data.color    = profile?.color ?? "bg-primary";
  socket.data.avatarUrl = profile?.avatar_url ?? null;
  socket.data.role     = profile?.role ?? null;

  next();
}

// ── Helper — broadcast message:updated from Supabase Realtime fallback ────────
let _io: SocketServer<ClientToServerEvents, ServerToClientEvents, Record<string, never>, SocketData> | null = null;

export function broadcastFromDb(groupId: string, event: keyof ServerToClientEvents, payload: any) {
  _io?.to(`group:${groupId}`).emit(event as any, payload);
}

export function emitToUser(userId: string, event: keyof ServerToClientEvents, payload: any) {
  _io?.to(`user:${userId}`).emit(event as any, payload);
}

export function emitToUserExcept(userId: string, exceptSocketId: string, event: keyof ServerToClientEvents, payload: any) {
  _io?.to(`user:${userId}`).except(exceptSocketId).emit(event as any, payload);
}

export function getOnlineSocketCount(): number {
  return _io?.sockets.sockets.size ?? 0;
}

export function getOnlineUserCount(): number {
  return userConnections.size;
}

export function isUserOnline(userId: string): boolean {
  return (userConnections.get(userId) ?? 0) > 0;
}

export function trackMessage(): void {
  _messageTimes.push(Date.now());
  if (_messageTimes.length > 10_000) _messageTimes = _messageTimes.slice(-5_000);
}

export function getMessagesPerMinute(): number {
  const cutoff = Date.now() - 60_000;
  _messageTimes = _messageTimes.filter(t => t > cutoff);
  return _messageTimes.length;
}

export function getActiveRoomCount(): number {
  if (!_io) return 0;
  let count = 0;
  for (const room of _io.sockets.adapter.rooms.keys()) {
    if (room.startsWith("group:") || room.startsWith("dm:")) count++;
  }
  return count;
}

export async function clearDedupCache(): Promise<number> {
  let cleared = 0;
  const redis = getRedis();
  if (redis) {
    try {
      const keys = await redis.keys("dedup:*");
      if (keys.length) {
        await redis.del(...keys as [string, ...string[]]);
        cleared += keys.length;
      }
    } catch { /* Redis unavailable */ }
  }
  cleared += seen.size;
  seen.clear();
  return cleared;
}

// ── Main init ─────────────────────────────────────────────────────────────────

export function initSocketServer(httpServer: HttpServer, allowedOrigins: Set<string>) {
  const io = new SocketServer<ClientToServerEvents, ServerToClientEvents, Record<string, never>, SocketData>(
    httpServer,
    {
      cors: {
        origin: (origin, cb) => {
          if (!origin || allowedOrigins.has(origin)) cb(null, true);
          else cb(new Error(`Socket.IO CORS blocked: ${origin}`));
        },
        credentials: true,
      },
      transports: ["websocket", "polling"],
      pingInterval: 25_000,
      pingTimeout: 20_000,
    }
  );

  _io = io;

  // Attach Redis adapter when REDIS_URL is configured so multiple Node instances
  // share rooms and events. Falls back to the default in-memory adapter silently.
  waitForRedis().then(async (redisClient) => {
    if (!redisClient) return;

    // subClient needs maxRetriesPerRequest:null — a persistent SUBSCRIBE must
    // never be abandoned after a single retry (unlike transient commands).
    const subClient = redisClient.duplicate({ maxRetriesPerRequest: null });
    subClient.on("error", (e) => console.error("[Redis] sub error:", e.message));

    // duplicate() starts a fresh TCP connection. createAdapter() issues SUBSCRIBE
    // immediately — if the stream isn't writeable yet ioredis throws even when
    // enableOfflineQueue:true is set on the pub client. Wait for sub to be ready.
    if (subClient.status !== "ready") {
      await new Promise<void>((resolve, reject) => {
        subClient.once("ready", resolve);
        subClient.once("close", () => reject(new Error("sub client closed before ready")));
      });
    }

    io.adapter(createAdapter(redisClient, subClient));
    console.log("[Socket.IO] Redis adapter enabled");
  }).catch((e) => console.error("[Socket.IO] Redis adapter failed:", e.message));

  // Per-IP connection limit — must run before auth so bots are rejected cheaply
  io.use((socket, next) => {
    const ip = (socket.handshake.headers["x-forwarded-for"] as string)?.split(",")[0].trim()
      ?? socket.handshake.address;
    const count = (ipConnCount.get(ip) ?? 0) + 1;
    ipConnCount.set(ip, count);
    if (count > MAX_CONNS_PER_IP) {
      ipConnCount.set(ip, count - 1); // don't inflate — connection is being rejected
      return next(new Error("Too many connections from this IP"));
    }
    // Clean up on disconnect
    socket.on("disconnect", () => {
      const c = (ipConnCount.get(ip) ?? 1) - 1;
      if (c <= 0) ipConnCount.delete(ip);
      else ipConnCount.set(ip, c);
    });
    next();
  });

  // Auth middleware applies to every connection
  io.use((socket, next) => authenticate(socket as AppSocket, next));

  io.on("connection", (rawSocket) => {
    const socket = rawSocket as AppSocket;
    const { userId, name, color, avatarUrl, role } = socket.data;

    // Auto-join personal room so server can push user-specific events
    socket.join(`user:${userId}`);

    // Track unique connected users (multiple tabs = multiple sockets, 1 user)
    userConnections.set(userId, (userConnections.get(userId) ?? 0) + 1);

    // ── group:join ─────────────────────────────────────────────────────────
    socket.on("group:join", async (groupId) => {
      // Verify membership before joining room — prevents non-members from
      // spying on private group messages or sending messages via socket
      const { data: group } = await supabaseAdmin
        .from("groups").select("owner_id, visibility").eq("id", groupId).maybeSingle();
      if (!group) return;
      if (group.visibility === "private" && group.owner_id !== userId) {
        const { data: member } = await supabaseAdmin
          .from("group_members").select("id").eq("group_id", groupId).eq("user_id", userId).maybeSingle();
        if (!member) { socket.emit("error", "Not a member of this private community"); return; }
      }

      socket.join(`group:${groupId}`);
      const user: PresenceUser = { userId, name, color, avatarUrl, role: role ?? null } as any;
      await presence.userJoined(groupId, user);

      socket.emit("presence:snapshot", {
        groupId,
        users: await presence.getGroupPresence(groupId),
      });

      socket.to(`group:${groupId}`).emit("presence:update", {
        groupId,
        user,
        online: true,
      });
    });

    // ── group:leave ────────────────────────────────────────────────────────
    socket.on("group:leave", async (groupId) => {
      socket.leave(`group:${groupId}`);
      await presence.userLeft(groupId, userId);
      io.to(`group:${groupId}`).emit("presence:update", {
        groupId,
        user: { userId, name, color, avatarUrl, role: role ?? null } as any,
        online: false,
      });
    });

    // ── message:send ───────────────────────────────────────────────────────
    socket.on("message:send", async (payload: MessageSendPayload) => {
      const { clientId, groupId, text, mediaUrl, mediaType, mediaUrls, replyToId, mediaWidth, mediaHeight } = payload;

      if (!socket.rooms.has(`group:${groupId}`)) {
        socket.emit("error", "Join the group before sending messages");
        return;
      }

      if (text && text.trim().length > 1500) {
        socket.emit("error", "Message exceeds maximum character limit");
        return;
      }

      if (isUserRateLimited(userId)) {
        socket.emit("error", "You're sending messages too fast. Please slow down.");
        return;
      }

      // Idempotency: re-ack without re-inserting if this clientId was already processed
      const existingId = await alreadySeen(clientId);
      if (existingId) {
        const { data: existing } = await supabaseAdmin
          .from("group_messages")
          .select("*")
          .eq("id", existingId)
          .single();
        if (existing) {
          socket.emit("message:ack", { clientId, message: dbRowToWsMsg(existing, socket.data) });
        }
        return;
      }

      // Broadcast optimistic to room peers before DB write so there's zero UI latency
      const optimisticMsg: WsMessage = {
        id: clientId,
        group_id: groupId,
        user_id: userId,
        text: text ?? null,
        media_url: mediaUrl ?? null,
        media_type: mediaType ?? null,
        media_urls: mediaUrls ?? null,
        media_width: mediaWidth ?? null,
        media_height: mediaHeight ?? null,
        created_at: new Date().toISOString(),
        edited: false,
        unsent: false,
        removed_by_admin: false,
        is_system: false,
        reply_to_id: replyToId ?? null,
        author_name: name,
        author_color: color,
        author_avatar_url: avatarUrl,
        author_role: role ?? null,
      };

      socket.to(`group:${groupId}`).emit("message:new", optimisticMsg);

      // Persist — include client_message_id for DB-level deduplication
      const { data: row, error } = await supabaseAdmin
        .from("group_messages")
        .insert({
          group_id: groupId,
          user_id: userId,
          text: text || null,
          media_url: mediaUrl || null,
          media_type: mediaType || null,
          media_urls: mediaUrls && mediaUrls.length > 0 ? mediaUrls : null,
          media_width: mediaWidth || null,
          media_height: mediaHeight || null,
          reply_to_id: replyToId || null,
          is_system: false,
          edited: false,
          unsent: false,
          removed_by_admin: false,
          client_message_id: clientId,
        })
        .select("*")
        .single();

      if (error) {
        // 23505 = unique_violation — duplicate clientId hit the DB constraint.
        // This happens when the in-memory/Redis dedup cache expired (>10 min offline)
        // but the DB already has the row. Re-ack the original row.
        if ((error as any).code === "23505") {
          const { data: dup } = await supabaseAdmin
            .from("group_messages")
            .select("*")
            .eq("client_message_id", clientId)
            .single();
          if (dup) {
            await markSeen(clientId, dup.id);
            socket.emit("message:ack", { clientId, message: dbRowToWsMsg(dup, socket.data) });
          }
          return;
        }
        socket.emit("error", "Failed to send message");
        return;
      }

      if (!row) { socket.emit("error", "Failed to send message"); return; }

      await markSeen(clientId, row.id);
      trackMessage();

      // Update group's last_message_at (fire-and-forget)
      supabaseAdmin
        .from("groups")
        .update({ last_message_at: row.created_at })
        .eq("id", groupId)
        .then(() => {});

      const confirmedMsg = dbRowToWsMsg(row, socket.data);

      socket.emit("message:ack", { clientId, message: confirmedMsg });

      // Tell receivers to swap temp UUID → real DB id so their state is consistent
      socket.to(`group:${groupId}`).emit("message:updated", {
        id: clientId,
        new_id: row.id,
        group_id: groupId,
        text: confirmedMsg.text,
        edited: false,
        unsent: false,
        removed_by_admin: false,
      });
    });

    // ── group:read ─────────────────────────────────────────────────────────
    socket.on("group:read", async (groupId) => {
      const now = new Date().toISOString();
      supabaseAdmin
        .from("group_last_read")
        .upsert({ user_id: userId, group_id: groupId, last_read_at: now }, { onConflict: "user_id,group_id" })
        .then(() => {});
      socket.emit("unread:update", { groupId, count: 0 });
    });

    // ── typing:start / typing:stop ─────────────────────────────────────────
    socket.on("typing:start", (groupId) => {
      socket.to(`group:${groupId}`).emit("typing:start", { groupId, userId, userName: name });
    });

    socket.on("typing:stop", (groupId) => {
      socket.to(`group:${groupId}`).emit("typing:stop", { groupId, userId });
    });

    // ── dm:join ────────────────────────────────────────────────────────────
    socket.on("dm:join", (otherId) => {
      socket.join(dmRoom(userId, otherId));
    });

    // ── dm:leave ───────────────────────────────────────────────────────────
    socket.on("dm:leave", (otherId) => {
      socket.leave(dmRoom(userId, otherId));
    });

    // ── dm:send ────────────────────────────────────────────────────────────
    socket.on("dm:send", async (payload: DmSendPayload) => {
      const { clientId, receiverId, text, mediaUrl, mediaType, mediaUrls, replyToId, replyToText, mediaWidth, mediaHeight } = payload;

      if (text && text.trim().length > 1500) {
        socket.emit("error", "Message exceeds maximum character limit");
        return;
      }

      if (isUserRateLimited(userId)) {
        socket.emit("error", "You're sending messages too fast. Please slow down.");
        return;
      }

      // Idempotency
      const existingId = await alreadySeen(clientId);
      if (existingId) {
        const { data: existing } = await supabaseAdmin
          .from("messages").select("*").eq("id", existingId).single();
        if (existing) socket.emit("dm:ack", { clientId, message: dbRowToDmMsg(existing) });
        return;
      }

      const room = dmRoom(userId, receiverId);

      const optimistic: WsDmMessage = {
        id: clientId,
        sender_id: userId,
        receiver_id: receiverId,
        text: text ?? null,
        media_url: mediaUrl ?? null,
        media_type: mediaType ?? null,
        media_urls: mediaUrls ?? null,
        created_at: new Date().toISOString(),
        read: false,
        reply_to_id: replyToId ?? null,
        reply_to_text: replyToText ?? null,
        media_width: mediaWidth ?? null,
        media_height: mediaHeight ?? null,
      };
      socket.to(room).emit("dm:new", optimistic);

      // Persist — include client_message_id for DB-level deduplication
      const { data: row, error } = await supabaseAdmin
        .from("messages")
        .insert({
          sender_id: userId,
          receiver_id: receiverId,
          text: text || null,
          media_url: mediaUrl || null,
          media_type: mediaType || "text",
          media_urls: mediaUrls && mediaUrls.length > 0 ? mediaUrls : null,
          reply_to_id: replyToId || null,
          media_width: mediaWidth || null,
          media_height: mediaHeight || null,
          client_message_id: clientId,
        })
        .select("*")
        .single();

      if (error) {
        if ((error as any).code === "23505") {
          const { data: dup } = await supabaseAdmin
            .from("messages")
            .select("*")
            .eq("client_message_id", clientId)
            .single();
          if (dup) {
            await markSeen(clientId, dup.id);
            socket.emit("dm:ack", { clientId, message: dbRowToDmMsg(dup) });
          }
          return;
        }
        socket.emit("error", "Failed to send message");
        return;
      }

      if (!row) { socket.emit("error", "Failed to send message"); return; }

      await markSeen(clientId, row.id);
      trackMessage();

      const confirmed = dbRowToDmMsg(row);

      socket.emit("dm:ack", { clientId, message: confirmed });
      socket.to(room).emit("dm:updated", { id: clientId, new_id: row.id });

      // Notification — fire-and-forget, skip if receiver muted the sender
      supabaseAdmin
        .from("mutes").select("id")
        .eq("muter_id", receiverId).eq("muted_id", userId)
        .maybeSingle()
        .then(
          ({ data: muteCheck }) => {
            if (!muteCheck) {
              supabaseAdmin.from("notifications").insert({
                user_id: receiverId,
                type: "message",
                text: `${name} sent you a message`,
                subtext: text?.slice(0, 60) || null,
                action: `message:${userId}`,
                actor_id: userId,
                read: false,
              }).then(() => {});
            }
          },
          () => {},
        );
    });

    // ── dm:read ────────────────────────────────────────────────────────────
    socket.on("dm:read", async (otherId) => {
      // Await DB update before notifying sender — prevents read status
      // desyncing when the update fails and the sender refreshes
      await Promise.all([
        supabaseAdmin
          .from("messages")
          .update({ read: true })
          .eq("sender_id", otherId)
          .eq("receiver_id", userId)
          .eq("read", false),
        supabaseAdmin
          .from("notifications")
          .update({ read: true })
          .eq("user_id", userId)
          .eq("type", "message")
          .eq("actor_id", otherId),
      ]).catch(() => {});
      socket.to(dmRoom(userId, otherId)).emit("dm:read", { fromId: userId });
    });

    // ── dm:typing:start / dm:typing:stop ────────────────────────────────────
    socket.on("dm:typing:start", (otherId) => {
      socket.to(dmRoom(userId, otherId)).emit("dm:typing:start", { fromId: userId });
    });

    socket.on("dm:typing:stop", (otherId) => {
      socket.to(dmRoom(userId, otherId)).emit("dm:typing:stop", { fromId: userId });
    });

    // ── disconnect ─────────────────────────────────────────────────────────
    socket.on("disconnect", async () => {
      // Clean up rate-limit bucket — prevents userMsgTimes growing forever
      userMsgTimes.delete(userId);

      // Decrement unique user counter
      const connCount = (userConnections.get(userId) ?? 1) - 1;
      if (connCount <= 0) userConnections.delete(userId);
      else userConnections.set(userId, connCount);

      const affectedGroups = await presence.userDisconnected(userId);
      for (const groupId of affectedGroups) {
        io.to(`group:${groupId}`).emit("presence:update", {
          groupId,
          user: { userId, name, color, avatarUrl, role: role ?? null } as any,
          online: false,
        });
      }
    });
  });

  return io;
}

// ── Helpers ───────────────────────────────────────────────────────────────────

function dmRoom(a: string, b: string): string {
  return `dm:${[a, b].sort().join(":")}`;
}

function dbRowToDmMsg(row: any): WsDmMessage {
  return {
    id: row.id,
    sender_id: row.sender_id,
    receiver_id: row.receiver_id,
    text: row.text ?? null,
    media_url: row.media_url ?? null,
    media_type: row.media_type ?? null,
    media_urls: row.media_urls ?? null,
    created_at: row.created_at,
    read: row.read ?? false,
    reply_to_id: row.reply_to_id ?? null,
    reply_to_text: row.reply_to_text ?? null,
  };
}

function dbRowToWsMsg(row: any, author: Pick<SocketData, "name" | "color" | "avatarUrl" | "role">): WsMessage {
  return {
    id: row.id,
    group_id: row.group_id,
    user_id: row.user_id,
    text: row.text ?? null,
    media_url: row.media_url ?? null,
    media_type: row.media_type ?? null,
    media_urls: row.media_urls ?? null,
    created_at: row.created_at,
    edited: row.edited ?? false,
    unsent: row.unsent ?? false,
    removed_by_admin: row.removed_by_admin ?? false,
    is_system: row.is_system ?? false,
    reply_to_id: row.reply_to_id ?? null,
    author_name: author.name,
    author_color: author.color,
    author_avatar_url: author.avatarUrl,
    author_role: author.role ?? null,
  };
}
