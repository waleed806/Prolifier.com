/**
 * useDmSocket — Socket.IO client for direct messages.
 *
 * Uses the same singleton socket as useGroupSocket (via @/lib/socket)
 * so Groups + Messages share one WebSocket connection.
 *
 * Lifecycle:
 *  - Joins/leaves the DM room as activeDmId changes.
 *  - Exposes send, typing, and read helpers.
 *  - Cleans up listeners on unmount.
 */

import { useEffect, useRef, useCallback, useState } from "react";
import { getSharedSocket, type AppSocket } from "@/lib/socket";
import type { WsDmMessage, DmSendPayload } from "../../../backend/src/lib/socketEvents";

export type { WsDmMessage };

export interface UseDmSocketOptions {
  /** Supabase JWT for authentication */
  token: string | null;
  /** Currently open conversation (the other user's id) */
  activeDmId: string | null;
  /** Called when a new DM arrives from the other user */
  onMessage: (msg: WsDmMessage) => void;
  /** Called when the server confirms our own sent message with the real DB id */
  onAck: (clientId: string, msg: WsDmMessage) => void;
  /** Called to replace a temp UUID with the real DB id on the receiver's side */
  onUpdated: (payload: { id: string; new_id: string }) => void;
  /** Called when the other user reads our messages */
  onRead: () => void;
  /** Called when the other user starts typing */
  onTypingStart: () => void;
  /** Called when the other user stops typing */
  onTypingStop: () => void;
}

export interface UseDmSocketReturn {
  sendDm: (payload: Omit<DmSendPayload, "clientId"> & { clientId: string }) => void;
  startTyping: (otherId: string) => void;
  stopTyping: (otherId: string) => void;
  markRead: (otherId: string) => void;
  connected: boolean;
}

export function useDmSocket(options: UseDmSocketOptions): UseDmSocketReturn {
  const { token, activeDmId } = options;

  const socketRef = useRef<AppSocket | null>(null);
  const prevDmRef = useRef<string | null>(null);
  // Lazy init: read the singleton's current connected state so the first render
  // is already correct and the banner never flickers on mount.
  const [connected, setConnected] = useState(() => !!(globalThis as any).__appSocket?.connected);

  // Always use latest callbacks without re-running effects
  const cbRef = useRef(options);
  cbRef.current = options;

  // ── Init socket + attach persistent listeners ──────────────────────────
  useEffect(() => {
    if (!token) return;

    const socket = getSharedSocket(token);
    socketRef.current = socket;

    const onConnect     = () => setConnected(true);
    const onDisconnect  = () => setConnected(false);
    const onDmNew       = (msg: any)                      => cbRef.current.onMessage(msg);
    const onDmAck       = ({ clientId, message }: any)    => cbRef.current.onAck(clientId, message);
    const onDmUpdated   = (payload: any)                  => cbRef.current.onUpdated(payload);
    const onDmRead      = ()                              => cbRef.current.onRead();
    const onTypingStart = ()                              => cbRef.current.onTypingStart();
    const onTypingStop  = ()                              => cbRef.current.onTypingStop();

    socket.on("connect",         onConnect);
    socket.on("disconnect",      onDisconnect);
    socket.on("dm:new",          onDmNew);
    socket.on("dm:ack",          onDmAck);
    socket.on("dm:updated",      onDmUpdated);
    socket.on("dm:read",         onDmRead);
    socket.on("dm:typing:start", onTypingStart);
    socket.on("dm:typing:stop",  onTypingStop);

    if (socket.connected) setConnected(true);
    else socket.connect();

    return () => {
      socket.off("connect",         onConnect);
      socket.off("disconnect",      onDisconnect);
      socket.off("dm:new",          onDmNew);
      socket.off("dm:ack",          onDmAck);
      socket.off("dm:updated",      onDmUpdated);
      socket.off("dm:read",         onDmRead);
      socket.off("dm:typing:start", onTypingStart);
      socket.off("dm:typing:stop",  onTypingStop);
    };
  }, [token]);

  // ── Join / leave DM room when activeDmId changes ──────────────────────
  useEffect(() => {
    const socket = socketRef.current;
    if (!socket) return;

    if (prevDmRef.current && prevDmRef.current !== activeDmId) {
      socket.emit("dm:leave", prevDmRef.current);
    }
    if (activeDmId) {
      socket.emit("dm:join", activeDmId);
    }
    prevDmRef.current = activeDmId;

    return () => {
      if (activeDmId) {
        socket?.emit("dm:leave", activeDmId);
      }
    };
  }, [activeDmId]);

  // ── Stable action callbacks ────────────────────────────────────────────
  const sendDm = useCallback((payload: Omit<DmSendPayload, "clientId"> & { clientId: string }) => {
    socketRef.current?.emit("dm:send", payload);
  }, []);

  const startTyping = useCallback((otherId: string) => {
    socketRef.current?.emit("dm:typing:start", otherId);
  }, []);

  const stopTyping = useCallback((otherId: string) => {
    socketRef.current?.emit("dm:typing:stop", otherId);
  }, []);

  const markRead = useCallback((otherId: string) => {
    socketRef.current?.emit("dm:read", otherId);
  }, []);

  return { sendDm, startTyping, stopTyping, markRead, connected };
}
