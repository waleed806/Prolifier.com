/**
 * Shared Socket.IO singleton — one connection for the entire app session.
 * Both useGroupSocket and useDmSocket import from here so Groups + Messages
 * share a single WebSocket connection (not two).
 *
 * Stored on globalThis so Vite HMR module re-evaluations never create
 * duplicate connections.
 */

import { io, Socket } from "socket.io-client";
import type {
  ClientToServerEvents,
  ServerToClientEvents,
} from "../../../backend/src/lib/socketEvents";

export type AppSocket = Socket<ServerToClientEvents, ClientToServerEvents>;

const G = globalThis as any;

export function getSharedSocket(token: string): AppSocket {
  const existing: AppSocket | undefined = G.__appSocket;

  // If the token changed (e.g. session refresh), tear down the old connection
  if (existing && G.__appSocketToken !== token) {
    existing.disconnect();
    G.__appSocket = undefined;
    G.__appSocketToken = undefined;
  }

  // Reuse existing socket — even while reconnecting.
  // Never call io() again on a live socket; Socket.IO handles reconnection internally.
  if (G.__appSocket) {
    return G.__appSocket as AppSocket;
  }

  const socket = io(import.meta.env.VITE_API_URL ?? "http://localhost:3001", {
    auth: { token },
    transports: ["websocket", "polling"],
    reconnection: true,
    reconnectionDelay: 1000,
    reconnectionDelayMax: 10_000,
    randomizationFactor: 0.5,
    reconnectionAttempts: Infinity,
  });

  G.__appSocket = socket;
  G.__appSocketToken = token;
  return socket;
}
